import { Environment } from "./Environment";
import { stat } from "node:fs/promises";
import { resolve, sep } from "node:path";
import { Repositories } from "../repositories";
import { FileStorageHelper } from "../shared";
import { File } from "../models";

export class FilesHelper {
  static async deleteFile(churchId: string, id: string, resourceId: string) {
    const file = await Repositories.getCurrent().file.load(churchId, id);
    const resource = await Repositories.getCurrent().resource.load(file.churchId, resourceId);
    const bundle = await Repositories.getCurrent().bundle.load(file.churchId, resource.bundleId);
    const oldKey = "files/" + bundle.contentType + "/" + bundle.contentId + "/" + resource.id + "/" + file.fileName;
    await FileStorageHelper.remove(oldKey);
    await Repositories.getCurrent().file.delete(churchId, id);
  }

  static async updateSize(file: File) {
    if (Environment.fileStore === "disk") {
      const key = file.contentPath.split("?")[0].replace(Environment.contentRoot + "/", "");
      const root = resolve("content");
      const local = resolve(root, key);
      if (!local.startsWith(root + sep)) throw Error("Invalid content key");
      file.size = (await stat(local)).size;
    } else {
      const resp = await fetch(file.contentPath, { method: "HEAD", headers: { "Accept-Encoding": "identity" }, signal: AbortSignal.timeout(15000) });
      if (!resp.ok) throw new Error("Could not read the size of " + file.contentPath + ": status code " + resp.status);
      file.size = parseInt(resp.headers.get("content-length"), 10);
    }
    await Repositories.getCurrent().file.save(file);
  }

  static async deleteResourceFolder(churchId: string, resourceId: string) {
    const resource = await Repositories.getCurrent().resource.load(churchId, resourceId);
    const bundle = await Repositories.getCurrent().bundle.load(churchId, resource.bundleId);
    const oldKey = "files/" + bundle.contentType + "/" + bundle.contentId + "/" + resource.id;
    // fs.rmdirSync throws ENOENT if folder doesn't exist
    try { await FileStorageHelper.removeFolder(oldKey); } catch { /* folder absent */ }
  }

  static async deleteBundleFolder(churchId: string, bundleId: string) {
    const bundle = await Repositories.getCurrent().bundle.load(churchId, bundleId);
    const oldKey = "bundles/" + bundle.contentType + "/" + bundle.contentId + "/" + bundle.id;
    try { await FileStorageHelper.removeFolder(oldKey); } catch { /* folder absent */ }
  }
}
