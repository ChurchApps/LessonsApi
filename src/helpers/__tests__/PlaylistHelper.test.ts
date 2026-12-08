import { describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import type { Action, ExternalVideo } from "../../models";
import { assertCalledWith } from "../../__tests__/assertHelpers";

const getCurrent = mock.fn((): unknown => undefined);
const updateVimeoLinks = mock.fn(async (ev: ExternalVideo) => ev);
mock.module("../../repositories", { exports: { Repositories: { getCurrent } } });
mock.module("../VimeoHelper", { exports: { VimeoHelper: { updateVimeoLinks } } });
mock.module("@churchapps/apihelper", {
  exports: {
    ArrayHelper: {
      getIds: (items: Record<string, unknown>[], key: string) => Array.from(new Set(items.filter(i => i[key]).map(i => i[key]))),
      getAll: (items: Record<string, unknown>[], key: string, value: unknown) => items.filter(i => i[key] === value)
    }
  }
});

const { PlaylistHelper } = await import("../PlaylistHelper");

describe("PlaylistHelper.getBestFiles", () => {
  it("prefers webm over mp4 over images", () => {
    const action: Action = { assetId: "a1" };
    const files = [
      { assetId: "a1", fileType: "image/jpeg" },
      { assetId: "a1", fileType: "video/mp4" },
      { assetId: "a1", fileType: "video/webm" }
    ];
    const best = PlaylistHelper.getBestFiles(action, files);
    assert.strictEqual(best.length, 1);
    assert.strictEqual(best[0].fileType, "video/webm");
  });

  it("falls back to resource files when the action has no asset", () => {
    const action: Action = { resourceId: "r1" };
    const files = [{ resourceId: "r1", fileType: "video/mp4" }];
    assert.strictEqual(PlaylistHelper.getBestFiles(action, files).length, 1);
  });

  it("returns all asset files of a resource when no assetId and asset files exist", () => {
    const action: Action = { resourceId: "r1" };
    const files = [
      { resourceId: "r1", assetId: "a1", fileType: "video/mp4" },
      { resourceId: "r1", assetId: "a2", fileType: "video/mp4" }
    ];
    assert.strictEqual(PlaylistHelper.getBestFiles(action, files).length, 2);
  });

  it("returns [] when no file has a preferred type", () => {
    const action: Action = { assetId: "a1" };
    assert.deepStrictEqual(PlaylistHelper.getBestFiles(action, [{ assetId: "a1", fileType: "application/pdf" }]), []);
  });
});

describe("PlaylistHelper.loadPlaylistVideos", () => {
  it("merges lesson videos with add-on videos", async () => {
    const repo = {
      externalVideo: {
        loadByIds: mock.fn(async () => [{ id: "v1" }]),
        loadByContentTypeIds: mock.fn(async () => [{ id: "v2" }])
      }
    };
    getCurrent.mock.mockImplementation(() => repo);

    const actions: Action[] = [{ externalVideoId: "v1" }, { addOnId: "ao1" }];
    const videos = await PlaylistHelper.loadPlaylistVideos(actions);

    assert.deepStrictEqual(videos.map(v => v.id), ["v1", "v2"]);
    assertCalledWith(repo.externalVideo.loadByContentTypeIds, "addOn", ["ao1"]);
  });

  it("refreshes expired Vimeo links and leaves fresh ones alone", async () => {
    const future = new Date(Date.now() + 3600000);
    const past = new Date(Date.now() - 3600000);
    const repo = {
      externalVideo: {
        loadByIds: mock.fn(async () => [
          { id: "expired", videoProvider: "Vimeo", downloadsExpire: past },
          { id: "fresh", videoProvider: "Vimeo", downloadsExpire: future },
          { id: "noDate", videoProvider: "Vimeo" },
          { id: "youtube", videoProvider: "YouTube", downloadsExpire: past }
        ]),
        loadByContentTypeIds: mock.fn(async () => [])
      }
    };
    getCurrent.mock.mockImplementation(() => repo);
    updateVimeoLinks.mock.resetCalls();

    const actions: Action[] = [{ externalVideoId: "any" }];
    await PlaylistHelper.loadPlaylistVideos(actions);

    const refreshed = updateVimeoLinks.mock.calls.map(c => c.arguments[0].id).sort();
    assert.deepStrictEqual(refreshed, ["expired", "noDate"]);
  });

  it("serves stale links when a Vimeo refresh fails", async () => {
    const past = new Date(Date.now() - 3600000);
    const repo = {
      externalVideo: {
        loadByIds: mock.fn(async () => [{ id: "expired", videoProvider: "vimeo", downloadsExpire: past, play720: "stale" }]),
        loadByContentTypeIds: mock.fn(async () => [])
      }
    };
    getCurrent.mock.mockImplementation(() => repo);
    updateVimeoLinks.mock.mockImplementationOnce(async () => { throw new Error("vimeo down"); });

    const videos = await PlaylistHelper.loadPlaylistVideos([{ externalVideoId: "any" }]);
    assert.strictEqual(videos[0].play720, "stale");
  });
});
