import { crc32 } from "node:zlib";

export interface ZipEntry {
  name: string;
  date?: Date;
  // Called when the archive reaches this entry, so a long list doesn't hold every source open at once.
  open: () => Promise<AsyncIterable<Buffer>>;
}

interface WrittenEntry {
  name: Buffer;
  flags: number;
  time: number;
  date: number;
  crc: number;
  size: number;
  offset: number;
}

const MAX32 = 0xffffffff;
const MAX16 = 0xffff;

// Zip timestamps have a two second resolution and start in 1980.
function dosDate(value: Date) {
  const year = Math.min(Math.max(value.getUTCFullYear(), 1980), 2107);
  return {
    date: ((year - 1980) << 9) | ((value.getUTCMonth() + 1) << 5) | value.getUTCDate(),
    time: (value.getUTCHours() << 11) | (value.getUTCMinutes() << 5) | (value.getUTCSeconds() >> 1)
  };
}

function record(length: number, fill: (put: { u16: (v: number) => void; u32: (v: number) => void; u64: (v: number) => void }) => void) {
  const buffer = Buffer.alloc(length);
  let at = 0;
  fill({
    u16: v => { at = buffer.writeUInt16LE(v, at); },
    u32: v => { at = buffer.writeUInt32LE(v, at); },
    u64: v => { at = buffer.writeBigUInt64LE(BigInt(v), at); }
  });
  return buffer;
}

function localHeader(e: WrittenEntry) {
  return record(30, ({ u16, u32 }) => {
    u32(0x04034b50);
    u16(20);
    u16(e.flags);
    u16(0); // stored
    u16(e.time);
    u16(e.date);
    u32(0); // crc and sizes follow the data
    u32(0);
    u32(0);
    u16(e.name.length);
    u16(0);
  });
}

function dataDescriptor(e: WrittenEntry) {
  const big = e.size >= MAX32;
  return record(big ? 24 : 16, ({ u32, u64 }) => {
    const size = big ? u64 : u32;
    u32(0x08074b50);
    u32(e.crc);
    size(e.size);
    size(e.size);
  });
}

function centralHeader(e: WrittenEntry) {
  const big = e.size >= MAX32 || e.offset >= MAX32;
  const header = record(46, ({ u16, u32 }) => {
    u32(0x02014b50);
    u16((3 << 8) | (big ? 45 : 20)); // made on Unix, so the mode below applies
    u16(big ? 45 : 20);
    u16(e.flags);
    u16(0);
    u16(e.time);
    u16(e.date);
    u32(e.crc);
    u32(big ? MAX32 : e.size);
    u32(big ? MAX32 : e.size);
    u16(e.name.length);
    u16(big ? 28 : 0);
    u16(0);
    u16(0);
    u16(0);
    u32((0o100644 << 16) >>> 0);
    u32(big ? MAX32 : e.offset);
  });
  const zip64 = record(big ? 28 : 0, ({ u16, u64 }) => {
    if (!big) return;
    u16(1);
    u16(24);
    u64(e.size);
    u64(e.size);
    u64(e.offset);
  });
  return Buffer.concat([header, e.name, zip64]);
}

function endOfArchive(count: number, size: number, offset: number) {
  const big = count >= MAX16 || size >= MAX32 || offset >= MAX32;
  return record(big ? 98 : 22, ({ u16, u32, u64 }) => {
    if (big) {
      u32(0x06064b50);
      u64(44);
      u16((3 << 8) | 45);
      u16(45);
      u32(0);
      u32(0);
      u64(count);
      u64(count);
      u64(size);
      u64(offset);
      u32(0x07064b50);
      u32(0);
      u64(offset + size);
      u32(1);
    }
    u32(0x06054b50);
    u16(0);
    u16(0);
    u16(Math.min(count, MAX16));
    u16(Math.min(count, MAX16));
    u32(big ? MAX32 : size);
    u32(big ? MAX32 : offset);
    u16(0);
  });
}

// No drive, leading slash or parent folder: an entry always unpacks under the folder the user chose.
function entryName(name: string) {
  return name.replace(/[\\/]+/g, "/").replace(/^\w+:/, "").replace(/^(\.\.\/|\/)+/, "");
}

/**
 * An uncompressed zip of the entries. Lesson files are already-compressed media, so deflating them only costs time.
 * Sizes over 4 GB and more than 65,534 entries use the zip64 records.
 */
export async function* zipStream(entries: ZipEntry[]): AsyncGenerator<Buffer> {
  const written: WrittenEntry[] = [];
  let position = 0;
  for (const { name, date = new Date(), open } of entries) {
    const clean = entryName(name);
    // Bit 3: sizes come after the data. Bit 11: the name is UTF-8.
    const flags = 0x0008 | (/^[\x20-\x7e]*$/.test(clean) ? 0 : 0x0800);
    const entry: WrittenEntry = { name: Buffer.from(clean), flags, ...dosDate(date), crc: 0, size: 0, offset: position };
    const source = await open();
    yield Buffer.concat([localHeader(entry), entry.name]);
    for await (const chunk of source) {
      entry.crc = crc32(chunk, entry.crc);
      entry.size += chunk.length;
      yield chunk;
    }
    const descriptor = dataDescriptor(entry);
    yield descriptor;
    written.push(entry);
    position += 30 + entry.name.length + entry.size + descriptor.length;
  }
  let size = 0;
  for (const entry of written) {
    const header = centralHeader(entry);
    size += header.length;
    yield header;
  }
  yield endOfArchive(written.length, size, position);
}
