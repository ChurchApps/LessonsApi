import Archiver from "archiver";
import { randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdir, realpath, rename, rm, stat } from "node:fs/promises";
import { resolve, dirname, sep } from "node:path";
import { pipeline } from "node:stream/promises";

function contentFile(root: string, key: string) {
  if (!key || key.includes("\\") || key.split("/").includes("..")) throw Error("Invalid content key");
  const file = resolve(root, key.replace(/^\/+/, ""));
  if (!file.startsWith(root + sep)) throw Error("Invalid content key");
  return file;
}

export async function localArchive(zipKey: string, files: { name: string; key: string }[]) {
  const root = await realpath("content");
  const target = contentFile(root, zipKey);
  const parent = dirname(target);
  await mkdir(parent, { recursive: true });
  if (await realpath(parent) !== parent) throw Error("Invalid archive folder");
  const tmp = resolve(parent, "." + randomUUID() + ".tmp");
  const archive = Archiver("zip", { zlib: { level: 0 } });
  try {
    for (const { name, key } of files) {
      if (!name || /[\\/]/.test(name) || name === ".." || name === ".") throw Error("Invalid archive entry");
      const file = contentFile(root, key);
      if (await realpath(file) !== file || file === target || !(await stat(file)).isFile()) throw Error("Invalid archive source");
      archive.file(file, { name });
    }
    await Promise.all([pipeline(archive, createWriteStream(tmp, { mode: 0o600, flags: "wx" })), archive.finalize()]);
    await rename(tmp, target);
  } catch (error) {
    archive.destroy();
    await rm(tmp, { force: true });
    throw error;
  }
}
