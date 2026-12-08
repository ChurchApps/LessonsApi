import { describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import { callArgs } from "../../__tests__/assertHelpers";

const AwsHelper = { S3Rename: mock.fn(async (..._args: unknown[]) => {}), S3List: mock.fn(async () => []), S3Remove: mock.fn(async () => {}) };
const repo = {
  resource: { loadWithoutChurchId: mock.fn(async () => ({ id: "r1", churchId: "c1" })) },
  file: { save: mock.fn(async (f: object) => ({ ...f, id: "f1" })) },
  variant: { save: mock.fn(async (v: object) => ({ ...v, id: "v1" })), loadByFileId: mock.fn(async () => []) },
  asset: { loadByFileId: mock.fn(async () => []) }
};
mock.module("@churchapps/apihelper", { exports: { AwsHelper } });
mock.module("@aws-sdk/client-elastic-transcoder", { exports: { ElasticTranscoderClient: class {}, CreateJobCommand: class {} } });
mock.module("../../repositories/Repositories", { exports: { Repositories: { getCurrent: () => repo } } });
mock.module("../index", { exports: { Environment: { contentRoot: "https://content.example" }, FilesHelper: { updateSize: async () => {} } } });

const { TranscodeHelper } = await import("../TranscodeHelper");

describe("TranscodeHelper.handlePingback", () => {
  it("renames the chosen webm thumbnail as public, since thumbPath is a public URL", async () => {
    const message = { outputKeyPrefix: "files/lesson/l1/r1/webm/", outputs: [{ key: "video.webm", duration: 90 }] };
    const log = console.log;
    console.log = () => {};
    try {
      await TranscodeHelper.handlePingback({ Records: [{ Sns: { Message: JSON.stringify(message) } }] });
    } finally { console.log = log; }

    assert.deepStrictEqual(callArgs(AwsHelper.S3Rename), [["files/lesson/l1/r1/webm/videothumb-00003.png", "files/lesson/l1/r1/webm/video-thumb.png", { public: true }]]);
  });
});
