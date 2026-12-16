import { ElasticTranscoderClient, CreateJobCommand, CreateJobCommandOutput } from "@aws-sdk/client-elastic-transcoder";
import { Repositories } from "../repositories/Repositories";
import { File, Variant, Resource } from "../models";
import { Environment, FilesHelper } from ".";
import { AwsHelper } from "@churchapps/apihelper";

// The SNS event lambda.js passes in, and the Elastic Transcoder job message inside it (only the fields we read).
interface TranscodePingbackEvent {
  Records: { Sns: { Message: string } }[];
}

interface TranscodeJobMessage {
  outputKeyPrefix: string;
  outputs: { key: string; duration: number }[];
}

export class TranscodeHelper {
  static zeroPad(num: number, places: number) {
    return String(num).padStart(places, "0");
  }

  static async deleteThumbs(s3Path: string) {
    const files = await AwsHelper.S3List(s3Path);
    const toDelete: string[] = [];
    files.forEach(f => {
      if (f.indexOf("thumb-") > -1) toDelete.push(f);
    });
    const promises: Promise<void>[] = [];
    toDelete.forEach(d => promises.push(AwsHelper.S3Remove(d)));
    await Promise.all(promises);
  }

  static async updateAllVariantThumbs(churchId: string, resourceId: string, thumbPath: string) {
    const variants = await Repositories.getCurrent().variant.loadByResourceId(churchId, resourceId);
    for (const v of variants) {
      if (v.fileId && !v.hidden) {
        const f = await Repositories.getCurrent().file.load(churchId, v.fileId);
        f.thumbPath = thumbPath;
        await Repositories.getCurrent().file.save(f);
      }
    }
  }

  static async handlePingback(data: TranscodePingbackEvent): Promise<void> {
    try {
      const messageString = data.Records[0].Sns.Message;
      const message: TranscodeJobMessage = JSON.parse(messageString);
      const webmPath = message.outputKeyPrefix;
      const parts = webmPath.split("/");
      const resourceId = parts[3];
      const webmName = message.outputs[0].key;
      const seconds = message.outputs[0].duration;
      const dateModified = new Date();
      const contentPath = Environment.contentRoot + "/" + webmPath + webmName + "?dt=" + dateModified.getTime().toString();
      const size = 0;

      let thumbMid = Math.floor(seconds / 15);
      if (thumbMid !== 1) thumbMid = Math.floor(thumbMid / 2);
      const thumbName = thumbMid === 0 ? "" : webmName.replace(".webm", "thumb-" + String(thumbMid).padStart(5, "0") + ".png");

      const finalThumbName = thumbName ? webmName.replace(".webm", "-thumb.png") : "";

      if (thumbName) await AwsHelper.S3Rename(webmPath + thumbName, webmPath + finalThumbName, { public: true });
      await this.deleteThumbs(webmPath);
      const repo = Repositories.getCurrent();
      const resource: Resource = await repo.resource.loadWithoutChurchId(resourceId);

      const thumbPath = finalThumbName ? Environment.contentRoot + "/" + webmPath + finalThumbName : "";
      let file: File = {
        churchId: resource.churchId,
        fileName: webmName,
        contentPath,
        fileType: "video/webm",
        size,
        dateModified,
        seconds,
        thumbPath
      };
      file = await repo.file.save(file);

      const variant: Variant = {
        churchId: resource.churchId,
        resourceId,
        fileId: file.id,
        name: "WEBM",
        downloadDefault: false,
        playerDefault: true,
        hidden: true
      };
      await repo.variant.save(variant);

      await FilesHelper.updateSize(file);
      await this.updateAllVariantThumbs(variant.churchId, variant.id, file.thumbPath);
    } catch (e) {
      console.log(e);
    }
  }

  private static getEncoder() {
    return new ElasticTranscoderClient({ region: "us-east-1" });
  }

  static async encodeWebm(sourcePath: string, destPath: string, destFile: string) {
    try {
      await AwsHelper.S3Remove(destPath + destFile);
      await this.deleteThumbs(destPath);
    } catch (ex) {
      console.log(ex);
    }

    const thumbPattern = destFile.replace(".webm", "thumb-{count}");

    const params = { PipelineId: Environment.transcodePipeline, OutputKeyPrefix: destPath, Input: { Key: sourcePath }, Outputs: [{ Key: destFile, PresetId: Environment.transcodePreset, ThumbnailPattern: thumbPattern }] };

    const encoder = this.getEncoder();
    const command = new CreateJobCommand(params);
    const result: CreateJobCommandOutput = await encoder.send(command);
    return result.Job;
  }

  static async createWebms(resourceId: string) {
    if (Environment.fileStore === "disk") return; // Self-hosted sites upload ready-to-play files.
    const items = await Repositories.getCurrent().resource.loadNeedingWebm();
    for (const item of items) {
      const encode = !resourceId || resourceId === item.id;
      if (encode) await TranscodeHelper.createWebm(item.name, item.contentPath);
    }
  }

  static async createWebm(resourceName: string, mp4Path: string) {
    const webmName =
      resourceName
        .toLowerCase()
        .replace(" ", "-")
        .replace(/[^0-9a-z\-]/gi, "")
        .replace("--", "-")
        .replace("--", "-") + ".webm";

    let mp4 = mp4Path.replace(Environment.contentRoot, "");
    mp4 = mp4.split("?")[0];
    mp4 = mp4.substr(1, mp4.length);
    const idx = mp4.lastIndexOf("/");
    const path = mp4.substr(0, idx + 1);

    await TranscodeHelper.encodeWebm(mp4, path, webmName);
  }
}
