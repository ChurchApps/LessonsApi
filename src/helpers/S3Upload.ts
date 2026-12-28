import { AbortMultipartUploadCommand, CompleteMultipartUploadCommand, CreateMultipartUploadCommand, PutObjectCommand, UploadPartCommand, type CompletedPart, type PutObjectCommandInput } from "@aws-sdk/client-s3";
import { AwsHelper } from "../shared";

const PART_SIZE = 5 * 1024 * 1024; // the smallest part S3 accepts
const CONCURRENCY = 4;

type Part = { number: number; body: Buffer; last: boolean };

async function* split(source: AsyncIterable<Buffer>): AsyncGenerator<Part> {
  let chunks: Buffer[] = [];
  let size = 0;
  let number = 1;
  for await (const chunk of source) {
    chunks.push(chunk);
    size += chunk.length;
    if (size <= PART_SIZE) continue;
    const joined = Buffer.concat(chunks);
    let at = 0;
    // Always keep something back, so the final part is never empty.
    for (; joined.length - at > PART_SIZE; at += PART_SIZE) yield { number: number++, body: joined.subarray(at, at + PART_SIZE), last: false };
    chunks = [joined.subarray(at)];
    size = joined.length - at;
  }
  yield { number, body: Buffer.concat(chunks), last: true };
}

/** Uploads a stream of unknown length: one PUT when it fits in a part, otherwise a multipart upload that is aborted on failure. */
export async function uploadStream(target: Pick<PutObjectCommandInput, "Bucket" | "Key" | "ContentType" | "ACL">, source: AsyncIterable<Buffer>, abortSignal?: AbortSignal) {
  const client = AwsHelper.getClient();
  const { Bucket, Key } = target;
  const parts = split(source);
  const first = (await parts.next()).value as Part;
  if (first.last) {
    await client.send(new PutObjectCommand({ ...target, Body: first.body }), { abortSignal });
    return;
  }

  const completed: CompletedPart[] = [];
  let UploadId: string;
  let failed = false;
  const uploadPart = async ({ number: PartNumber, body: Body }: Part) => {
    const { ETag, ChecksumCRC32 } = await client.send(new UploadPartCommand({ Bucket, Key, UploadId, PartNumber, Body, ChecksumAlgorithm: "CRC32" }), { abortSignal });
    completed.push({ PartNumber, ETag, ChecksumCRC32 });
  };
  const worker = async (part?: Part) => {
    try {
      if (part) await uploadPart(part);
      while (!failed) {
        const next = await parts.next();
        if (next.done) return;
        await uploadPart(next.value);
      }
    } catch (error) {
      failed = true;
      throw error;
    }
  };

  try {
    ({ UploadId } = await client.send(new CreateMultipartUploadCommand({ ...target, ChecksumAlgorithm: "CRC32" }), { abortSignal }));
    // Every worker has stopped before the upload is completed or aborted.
    const results = await Promise.allSettled(Array.from({ length: CONCURRENCY }, (_, i) => worker(i ? undefined : first)));
    const failure = results.find(r => r.status === "rejected");
    if (failure) throw failure.reason;
    completed.sort((a, b) => a.PartNumber - b.PartNumber);
    await client.send(new CompleteMultipartUploadCommand({ Bucket, Key, UploadId, MultipartUpload: { Parts: completed } }), { abortSignal });
  } catch (error) {
    await parts.return(undefined);
    // Unfinished parts are invisible but billed.
    if (UploadId) await client.send(new AbortMultipartUploadCommand({ Bucket, Key, UploadId })).catch(e => console.error("Could not abort the upload of " + Key, e));
    throw error;
  }
}
