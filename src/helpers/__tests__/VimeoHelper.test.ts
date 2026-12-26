import { describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import type { ExternalVideo } from "../../models";

const axiosGet = mock.fn(async (_url: string, _config?: unknown): Promise<unknown> => undefined);
const save = mock.fn(async (ev: ExternalVideo) => ev);
mock.module("axios", { exports: { default: { get: (url: string, config?: unknown) => axiosGet(url, config) } } });
mock.module("../Environment", { exports: { Environment: { vimeoToken: "token" } } });
mock.module("../../repositories", { exports: { Repositories: { getCurrent: () => ({ externalVideo: { save } }) } } });

const { VimeoHelper } = await import("../VimeoHelper");

const vimeoResponse = (download: { rendition: string; link?: string; expires?: string }[]) => ({ data: { duration: 60, download, files: [], pictures: { sizes: [] } } });
const soon = "2026-11-02T10:00:00+00:00";
const later = "2026-11-02T12:00:00+00:00";

describe("VimeoHelper.getVideoDetails", () => {
  const before = Date.now();

  it("never sends our token to an address outside /videos/", async () => {
    axiosGet.mock.resetCalls();
    for (const id of ["../me/videos", "%2e%2e/me", "x/../../me"]) {
      await assert.rejects(() => VimeoHelper.getVideoDetails(id), /Invalid Vimeo video id/);
    }
    assert.strictEqual(axiosGet.mock.callCount(), 0);
  });

  it("uses the 720p expiry when 720p is the only link we keep", async () => {
    axiosGet.mock.mockImplementation(async () => vimeoResponse([{ rendition: "720p", link: "l720", expires: later }]));
    const details = await VimeoHelper.getVideoDetails("v1");
    assert.deepStrictEqual(details.downloadsExpire, new Date(later));
    assert.strictEqual(details.download720p, "l720");
  });

  it("uses the 1080p expiry for a video with no 720p, so its links are not refreshed on every request", async () => {
    axiosGet.mock.mockImplementation(async () => vimeoResponse([{ rendition: "1080p", link: "l1080", expires: later }]));
    const details = await VimeoHelper.getVideoDetails("v1");
    assert.deepStrictEqual(details.downloadsExpire, new Date(later));
  });

  it("uses the earliest expiry of the links we keep and ignores renditions we do not store", async () => {
    axiosGet.mock.mockImplementation(async () => vimeoResponse([
      { rendition: "source", link: "s", expires: "2026-11-02T01:00:00+00:00" },
      { rendition: "720p", link: "l720", expires: later },
      { rendition: "1080p", link: "l1080", expires: soon }
    ]));
    const details = await VimeoHelper.getVideoDetails("v1");
    assert.deepStrictEqual(details.downloadsExpire, new Date(soon));
  });

  it("stays expired when Vimeo offers no link we keep, so the next request tries again", async () => {
    for (const download of [[], [{ rendition: "540p", link: "l", expires: later }]]) {
      axiosGet.mock.mockImplementation(async () => vimeoResponse(download));
      const details = await VimeoHelper.getVideoDetails("v1");
      assert.ok(details.downloadsExpire.getTime() >= before);
      assert.ok(details.downloadsExpire.getTime() <= Date.now());
    }
  });
});

describe("VimeoHelper.updateVimeoLinks", () => {
  it("logs one refresh line with only the video id and minutes until the links expire", async () => {
    const log = mock.method(console, "log", () => undefined);
    const expires = new Date(Date.now() + 90 * 60000).toISOString();
    axiosGet.mock.mockImplementation(async () => vimeoResponse([{ rendition: "1080p", link: "https://secret.example/l", expires }]));

    await VimeoHelper.updateVimeoLinks({ id: "ev1", videoId: "v1" } as ExternalVideo);

    assert.strictEqual(log.mock.callCount(), 1);
    assert.match(log.mock.calls[0].arguments[0], /^VIMEO_REFRESH ev1 (89|90)m$/);
    log.mock.restore();
  });
});
