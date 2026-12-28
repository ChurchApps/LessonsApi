import { describe, it, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";

const MB = 1024 * 1024;
type Command = { constructor: { name: string }; input: Record<string, unknown> & { Body?: Buffer; PartNumber?: number } };
const send = mock.fn(async (_command: Command, _options?: unknown): Promise<object> => ({}));
mock.module("../../shared", { exports: { AwsHelper: { getClient: () => ({ send }) } } });

const { uploadStream } = await import("../S3Upload");

const target = { Bucket: "b", Key: "k.zip", ContentType: "application/zip", ACL: "public-read" as const };
const respond = async ({ constructor: { name }, input }: Command) => {
  if (name === "CreateMultipartUploadCommand") return { UploadId: "u1" };
  if (name === "UploadPartCommand") {
    // Finish out of order.
    await new Promise(resolve => setTimeout(resolve, input.PartNumber === 1 ? 20 : 1));
    return { ETag: "e" + input.PartNumber, ChecksumCRC32: "c" + input.PartNumber };
  }
  return {};
};
async function* bytes(total: number, chunk = MB + 7) {
  for (let at = 0; at < total; at += chunk) yield Buffer.alloc(Math.min(chunk, total - at), (at / chunk) % 251);
}
const collect = async (source: AsyncIterable<Buffer>) => Buffer.concat(await Array.fromAsync(source));
const sent = (name: string) => send.mock.calls.map(c => c.arguments[0]).filter(c => c.constructor.name === name + "Command");

describe("uploadStream", () => {
  beforeEach(() => {
    send.mock.resetCalls();
    send.mock.mockImplementation(respond);
  });

  it("sends a small file, or one of exactly a part, in a single request", async () => {
    for (const size of [0, 10, 5 * MB]) {
      send.mock.resetCalls();
      await uploadStream(target, bytes(size));
      assert.equal(send.mock.callCount(), 1);
      const [{ input }] = sent("PutObject");
      assert.equal(input.ACL, "public-read");
      assert.equal(input.Body.length, size);
    }
  });

  it("splits a large file into ordered parts that add up to the source", async () => {
    await uploadStream(target, bytes(23 * MB));
    const parts = sent("UploadPart").map(c => c.input).sort((a, b) => a.PartNumber - b.PartNumber);
    assert.deepEqual(parts.map(p => p.Body.length), [5 * MB, 5 * MB, 5 * MB, 5 * MB, 3 * MB]);
    assert.ok(Buffer.concat(parts.map(p => p.Body)).equals(await collect(bytes(23 * MB))));
    assert.equal(sent("CreateMultipartUpload")[0].input.ACL, "public-read");
    assert.deepEqual(sent("CompleteMultipartUpload")[0].input.MultipartUpload, { Parts: [1, 2, 3, 4, 5].map(n => ({ PartNumber: n, ETag: "e" + n, ChecksumCRC32: "c" + n })) });
    assert.equal(sent("AbortMultipartUpload").length, 0);
  });

  it("aborts instead of completing when a part or the source fails", async () => {
    send.mock.mockImplementation(async command => {
      if (command.input.PartNumber === 2) throw new Error("part failed");
      return respond(command);
    });
    await assert.rejects(uploadStream(target, bytes(23 * MB)), /part failed/);
    async function* broken() { yield* bytes(12 * MB); throw new Error("source failed"); }
    send.mock.mockImplementation(respond);
    await assert.rejects(uploadStream(target, broken()), /source failed/);
    assert.equal(sent("CompleteMultipartUpload").length, 0);
    assert.equal(sent("AbortMultipartUpload").length, 2);
  });
});
