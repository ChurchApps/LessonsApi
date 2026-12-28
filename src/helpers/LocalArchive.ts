import { randomUUID } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, realpath, rename, rm, stat } from "node:fs/promises";
import { resolve, dirname, sep } from "node:path";
import { pipeline } from "node:stream/promises";
import { zipStream, type ZipEntry } from "./ZipStream";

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
  const entries: ZipEntry[] = [];
  try {
    for (const { name, key } of files) {
      if (!name || /[\\/]/.test(name) || name === ".." || name === ".") throw Error("Invalid archive entry");
      const file = contentFile(root, key);
      const info = await stat(file);
      if (await realpath(file) !== file || file === target || !info.isFile()) throw Error("Invalid archive source");
      entries.push({ name, date: info.mtime, open: async () => createReadStream(file) });
    }
    await pipeline(zipStream(entries), createWriteStream(tmp, { mode: 0o600, flags: "wx" }));
    await rename(tmp, target);
  } catch (error) {
    await rm(tmp, { force: true });
    throw error;
  }
}
