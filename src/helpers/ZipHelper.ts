import { HeadObjectCommand, GetObjectCommand } from "@aws-sdk/client-s3";
import { Repositories } from "../repositories/Repositories";
import { File, Variant, Bundle, Asset } from "../models";
import { Environment, FilesHelper } from ".";
import { addAbortSignal, type Readable } from "node:stream";
import { uploadStream } from "./S3Upload";
import { zipStream } from "./ZipStream";
import { localArchive } from "./LocalArchive";
import { ArrayHelper, AwsHelper, FileStorageHelper } from "../shared";

export class ZipHelper {
  static async checkFileExists(key: string) {
    try {
      const command = new HeadObjectCommand({ Bucket: Environment.s3Bucket, Key: key });
      await Promise.race([AwsHelper.getClient().send(command), new Promise((_, reject) => setTimeout(() => reject(new Error("S3 HeadObject timeout")), 10000))]);
      return true;
    } catch (e) {
      const err = e as Error;
      if (err.name === "NotFound") return false;
      // A single unreadable file shouldn't block the entire bundle zip — log and skip.
      console.warn(`Skipping file ${key} due to S3 error:`, err.message);
      return false;
    }
  }

  private static async openFile(key: string) {
    let timer: NodeJS.Timeout;
    const timeout = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("S3 GetObject timeout")), 30000); });
    try {
      const response = await Promise.race([AwsHelper.getClient().send(new GetObjectCommand({ Bucket: Environment.s3Bucket, Key: key })), timeout]);
      return response.Body as Readable;
    } catch (error) {
      console.error(`Failed to fetch file ${key} for zip:`, error);
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  static async zipFiles(zipKey: string, files: { name: string; key: string }[]) {
    if (Environment.fileStore === "disk") return localArchive(zipKey, files);
    const verifiedFiles: { name: string; key: string }[] = [];
    for (const f of files) {
      if (await this.checkFileExists(f.key)) verifiedFiles.push(f);
    }

    const signal = AbortSignal.timeout(300000); // 5 minutes
    const entries = verifiedFiles.map(f => ({ name: f.name, open: async () => addAbortSignal(signal, await ZipHelper.openFile(f.key)) }));
    console.debug(`Starting upload for: ${zipKey} (${verifiedFiles.length} files)`);
    try {
      await uploadStream({ Bucket: Environment.s3Bucket, Key: zipKey, ContentType: "application/zip", ACL: "public-read" }, zipStream(entries), signal);
    } catch (error) {
      if (signal.aborted) throw new Error(`Upload timeout for ${zipKey} after 5 minutes`);
      throw error;
    }
    console.debug(`Upload completed for: ${zipKey}`);
  }

  static async setBundlePendingResource(churchId: string, resourceId: string) {
    const r = await Repositories.getCurrent().resource.load(churchId, resourceId);
    await ZipHelper.setBundlePending(churchId, r.bundleId);
  }

  static async setBundlePending(churchId: string, bundleId: string) {
    const bundle = await Repositories.getCurrent().bundle.load(churchId, bundleId);
    bundle.pendingUpdate = true;
    await Repositories.getCurrent().bundle.save(bundle);
  }

  static async zipPendingBundles(churchId?: string) {
    const startTime = Date.now();
    console.debug("Starting zipPendingBundles process");

    const bundles = await Repositories.getCurrent().bundle.loadPendingUpdate(5, churchId);
    console.debug(`Found ${bundles.length} bundles pending zip update`);

    let processed = 0;
    let successful = 0;
    let failed = 0;

    for (const bundle of bundles) {
      const bundleStartTime = Date.now();
      console.log(`Processing bundle ${bundle.id} (${bundle.name}) for church ${bundle.churchId}`);

      try {
        await ZipHelper.zipBundle(bundle);
        successful++;
        console.log(`Successfully processed bundle ${bundle.id} in ${Date.now() - bundleStartTime}ms`);
      } catch (error) {
        failed++;
        console.error(`Failed to process bundle ${bundle.id} (${bundle.name}):`, {
          bundleId: bundle.id,
          churchId: bundle.churchId,
          error: (error as Error).message,
          stack: (error as Error).stack,
          processingTime: Date.now() - bundleStartTime
        });
        // Leave pendingUpdate=true so the next cron run retries.
      }
      processed++;
    }

    const totalTime = Date.now() - startTime;
    (processed > 0 ? console.info : console.debug)(`Completed zipPendingBundles process: ${processed} processed, ${successful} successful, ${failed} failed in ${totalTime}ms`);

    // Log metrics for monitoring
    if (failed > 0) {
      console.warn(`Bundle zipping failures detected`, {
        totalProcessed: processed,
        successful,
        failed,
        failureRate: ((failed / processed) * 100).toFixed(1) + "%"
      });
    }
  }

  static async zipBundle(bundle: Bundle) {
    console.log(`Starting zip process for bundle ${bundle.id} (${bundle.name})`);

    try {
      // Load resources and guard against nulls
      let resources = await Repositories.getCurrent().resource.loadByBundleId(bundle.churchId, bundle.id);
      if (!Array.isArray(resources)) resources = [];
      console.log(`Found ${resources.length} resources for bundle ${bundle.id}`);

      // Load variants only if there are resources
      const resourceIds = ArrayHelper.getIds(resources, "id");
      let variants: Variant[] = [];
      if ((resourceIds?.length || 0) > 0) {
        variants = await Repositories.getCurrent().variant.loadByResourceIds(bundle.churchId, resourceIds);
      }
      if (!Array.isArray(variants)) variants = [];
      console.log(`Found ${variants.length} variants for bundle ${bundle.id}`);

      // Load assets and include their files as well
      let assets: Asset[] = [];
      if ((resourceIds?.length || 0) > 0) {
        assets = await Repositories.getCurrent().asset.loadByResourceIds(bundle.churchId, resourceIds);
      }
      if (!Array.isArray(assets)) assets = [];
      console.log(`Found ${assets.length} assets for bundle ${bundle.id}`);

      // Build combined file id list from variants + assets
      const fileIds = (ArrayHelper.getIds(variants, "fileId") || []).concat(ArrayHelper.getIds(assets, "fileId") || []).filter((id: string) => !!id);
      let files: File[] = [];
      if (fileIds.length > 0) {
        files = await Repositories.getCurrent().file.loadByIds(bundle.churchId, fileIds);
      }
      if (!Array.isArray(files)) files = [];
      console.log(`Found ${files.length} files for bundle ${bundle.id}`);

      const zipFiles: { name: string; key: string }[] = [];
      const usedFileIds = new Set<string>();
      files.forEach(f => {
        const hasVariant: Variant = ArrayHelper.getOne(variants, "fileId", f.id);
        const hasAsset: Asset = ArrayHelper.getOne(assets, "fileId", f.id);
        const include = ((hasVariant && !hasVariant.hidden) || !!hasAsset) && f?.contentPath && f?.fileName;
        if (include && !usedFileIds.has(f.id)) {
          usedFileIds.add(f.id);
          let filePath = f.contentPath.split("?")[0];
          filePath = filePath.replace(Environment.contentRoot + "/", "").replace(/^\/content\//, "");
          zipFiles.push({ name: f.fileName, key: filePath });
        }
      });

      console.log(`Prepared ${zipFiles.length} files for zipping in bundle ${bundle.id}`);

      if (zipFiles.length === 0) {
        console.warn(`Bundle ${bundle.id} has no files to zip, marking as completed`);
        bundle.pendingUpdate = false;
        await Repositories.getCurrent().bundle.save(bundle);
        return;
      }

      const zipName = "files/bundles/" + bundle.id + "/" + bundle.name + ".zip";
      console.log(`Creating zip file: ${zipName}`);

      // Create the zip file
      await ZipHelper.zipFiles(zipName, zipFiles);
      console.log(`Successfully created zip file for bundle ${bundle.id}`);

      // Update file record and mark as complete
      let file: File = null;
      if (bundle.fileId) {
        file = await Repositories.getCurrent().file.load(bundle.churchId, bundle.fileId);
        const oldKey = file.contentPath.split("?")[0].replace(Environment.contentRoot + "/", "");
        if (oldKey !== zipName) {
          await FileStorageHelper.remove(oldKey);
          await Repositories.getCurrent().file.delete(bundle.churchId, file.id);
          file = null;
        }
      }
      const now = new Date();
      if (file === null) {
        file = { id: "", dateModified: now, contentPath: Environment.contentRoot + "/" + zipName + "?dt=" + now.getTime().toString(), churchId: bundle.churchId, fileName: bundle.name + ".zip", fileType: "application/zip" };
      } else {
        file.dateModified = now;
        file.contentPath = Environment.contentRoot + "/" + zipName + "?dt=" + now.getTime().toString();
      }
      file = await Repositories.getCurrent().file.save(file);
      bundle.fileId = file.id;

      // Only mark as not pending after all operations succeed
      bundle.pendingUpdate = false;
      await Repositories.getCurrent().bundle.save(bundle);
      await FilesHelper.updateSize(file);

      console.log(`Completed zip process for bundle ${bundle.id}`);
    } catch (error) {
      console.error(`Critical error in zipBundle for bundle ${bundle.id}:`, {
        bundleId: bundle.id,
        bundleName: bundle.name,
        churchId: bundle.churchId,
        error: (error as Error).message,
        stack: (error as Error).stack
      });
      throw error; // Re-throw to be handled by zipPendingBundles
    }
  }
}
