import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { crc32 } from "node:zlib";
import { zipStream, type ZipEntry } from "../ZipStream";

async function* chunks(...parts: string[]) { for (const part of parts) yield Buffer.from(part); }
const entry = (name: string, ...parts: string[]): ZipEntry => ({ name, date: new Date("2026-03-04T05:06:08Z"), open: async () => chunks(...parts) });
async function build(entries: ZipEntry[]) {
  const out: Buffer[] = [];
  for await (const chunk of zipStream(entries)) out.push(chunk);
  return Buffer.concat(out);
}

// Reads an archive the way unzip tools do: from the central directory at its end.
function read(zip: Buffer) {
  const end = zip.length - 22;
  assert.equal(zip.readUInt32LE(end), 0x06054b50);
  let at = zip.readUInt32LE(end + 16);
  assert.equal(at + zip.readUInt32LE(end + 12), end);
  return Array.from({ length: zip.readUInt16LE(end + 10) }, () => {
    assert.equal(zip.readUInt32LE(at), 0x02014b50);
    const [flags, crc, size, nameLength, offset] = [zip.readUInt16LE(at + 8), zip.readUInt32LE(at + 16), zip.readUInt32LE(at + 24), zip.readUInt16LE(at + 28), zip.readUInt32LE(at + 42)];
    const name = zip.toString("utf8", at + 46, at + 46 + nameLength);
    assert.equal(zip.readUInt32LE(offset), 0x04034b50);
    const start = offset + 30 + nameLength;
    const data = zip.subarray(start, start + size);
    assert.equal(crc32(data), crc);
    at += 46 + nameLength;
    return { name, data: data.toString(), utf8: (flags & 0x0800) !== 0 };
  });
}

describe("zipStream", () => {
  it("stores every entry with its name and content", async () => {
    assert.deepEqual(read(await build([entry("a.txt", "hello ", "world"), entry("東京.mp4", "video"), entry("empty.txt")])), [
      { name: "a.txt", data: "hello world", utf8: false },
      { name: "東京.mp4", data: "video", utf8: true },
      { name: "empty.txt", data: "", utf8: false }
    ]);
    assert.deepEqual(read(await build([])), []);
  });

  it("keeps entry names inside the folder they are unpacked to", async () => {
    const names = ["../../etc/passwd", "/abs.txt", "C:\\dir\\file.txt", "..\\up.txt"];
    assert.deepEqual(read(await build(names.map(n => entry(n, "x")))).map(e => e.name), ["etc/passwd", "abs.txt", "dir/file.txt", "up.txt"]);
  });

  it("opens each source only when the archive reaches it", async () => {
    const opened: string[] = [];
    const watch = (name: string): ZipEntry => ({ name, open: async () => { opened.push(name); return chunks("x"); } });
    const stream = zipStream([watch("a"), watch("b")]);
    await stream.next();
    assert.deepEqual(opened, ["a"]);
    await stream.return(undefined);
    assert.deepEqual(opened, ["a"]);
  });

  it("fails when a source fails", async () => {
    async function* broken() { yield Buffer.from("x"); throw new Error("connection lost"); }
    await assert.rejects(build([{ name: "a", open: async () => broken() }]), /connection lost/);
  });
});
