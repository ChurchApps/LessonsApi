import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, symlinkSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import test from "node:test";
import { localArchive } from "../LocalArchive";

test("offline ZIPs stay under content and never include database files", async t => {
  const cwd = process.cwd();
  const dir = mkdtempSync(join(tmpdir(), "lessons-archive-"));
  process.chdir(dir);
  t.after(() => {
    process.chdir(cwd);
    rmSync(dir, { recursive: true, force: true });
  });
  mkdirSync("content");
  writeFileSync("content/image.png", "test image");
  writeFileSync("lessons.sqlite", "private data");
  symlinkSync(join(dir, "lessons.sqlite"), "content/private");
  const files = [{ name: "image.png", key: "image.png" }];
  const archive = "files/bundles/test.zip";
  await localArchive(archive, files);
  const zip = readFileSync("content/" + archive);
  assert(zip.includes("test image"));
  assert(!zip.includes("private data"));
  await assert.rejects(localArchive("../escape", files));
  await assert.rejects(localArchive(archive, [{ name: "../secret", key: "image.png" }]));
  await assert.rejects(localArchive(archive, [{ name: "secret", key: "../lessons.sqlite" }]));
  await assert.rejects(localArchive(archive, [{ name: "secret", key: "private" }]));
  assert.deepEqual(readFileSync("content/" + archive), zip);
});
