import fs from "node:fs";
import path from "node:path";
import { AwsHelper } from "./AwsHelper";
import { EnvironmentBase } from "./EnvironmentBase";
import type { S3ObjectOptions } from "./S3UploadPolicy";

const onS3 = () => EnvironmentBase.fileStore === "S3";
const rootPath = path.resolve("./content") + path.sep;

// Keys name a location inside ./content, never on the wider filesystem. Anything that could
// escape is rejected up front, then whatever survives is resolved and must still sit under
// rootPath (which keeps its trailing separator, so a sibling like ./content-evil never matches).
function safePath(key: string) {
  const invalid = !key ||
    key.includes("\0") ||
    /^[a-zA-Z]:/.test(key) || // C:\x, C:/x, and drive-relative C:x
    /^[/\\]{2}/.test(key) || // //host/share, \\host\share, \\?\C:\x, ///x
    key.split(/[/\\]+/).includes("..");
  if (invalid) throw new Error("Invalid storage key");
  // A leading slash is the shape callers already use ("/churchId/..."); it is root-relative here.
  const resolved = path.resolve(rootPath, key.replace(/^[/\\]+/, ""));
  if (!resolved.startsWith(rootPath)) throw new Error("Invalid storage key");
  return resolved;
}

export class FileStorageHelper {
  static async list(prefix: string): Promise<string[]> {
    if (onS3()) return await AwsHelper.S3List(prefix);
    const folder = safePath(prefix);
    return fs.existsSync(folder) ? fs.readdirSync(folder) : [];
  }

  // options.public: see S3ObjectOptions. Unset, the object's ACL follows its content type.
  static async move(oldKey: string, newKey: string, options?: S3ObjectOptions) {
    if (onS3()) await AwsHelper.S3Rename(oldKey, newKey, options);
    else fs.renameSync(safePath(oldKey), safePath(newKey));
  }

  static async store(key: string, contentType: string, contents: Buffer, options?: S3ObjectOptions) {
    if (onS3()) {
      await AwsHelper.S3Upload(key, contentType, contents, options);
      return;
    }
    const fileName = safePath(key);
    fs.mkdirSync(path.dirname(fileName), { recursive: true });
    fs.writeFileSync(fileName, contents);
  }

  static async remove(key: string) {
    if (onS3()) await AwsHelper.S3Remove(key);
    else fs.unlinkSync(safePath(key));
  }

  static async removeFolder(key: string) {
    if (!onS3()) fs.rmdirSync(safePath(key));
  }
}
