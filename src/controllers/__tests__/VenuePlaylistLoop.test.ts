import "reflect-metadata";
import { describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import type { PlaylistMessage } from "../../models";
import { asRepositories, asRequest, noResponse, setActionWrapperAnon } from "./controllerTestUtils";

mock.module("../LessonsBaseController", {
  exports: {
    LessonsBaseController: class {
      repositories: unknown;
      json(obj: unknown, status?: number) { return { obj, status: status ?? 200 }; }
      authUser() { return { churchId: "" }; }
    }
  }
});
mock.module("@churchapps/apihelper", {
  exports: {
    ArrayHelper: {
      getAll: (items: Record<string, unknown>[], key: string, value: unknown) => items.filter(i => i[key] === value),
      getOne: (items: Record<string, unknown>[], key: string, value: unknown) => items.find(i => i[key] === value)
    }
  }
});
mock.module("../../helpers", { exports: { Environment: { contentRoot: "" }, DurationHelper: {} } });
mock.module("../../helpers/LessonFeedHelper", { exports: { LessonFeedHelper: {} } });
mock.module("../../helpers/LibraryHelper", { exports: { LibraryHelper: {} } });
mock.module("../../helpers/Permissions", { exports: { Permissions: {} } });
mock.module("../../helpers/PlaylistHelper", {
  exports: {
    PlaylistHelper: {
      loadPlaylistFiles: mock.fn(async () => []),
      loadPlaylistVideos: mock.fn(async () => [
        { id: "loop", name: "Title", videoProvider: "Vimeo", videoId: "1", play720: "https://x/title.mp4", seconds: 50, loopVideo: true },
        { id: "once", name: "Story", videoProvider: "Vimeo", videoId: "2", play720: "https://x/story.mp4", seconds: 300, loopVideo: false }
      ])
    }
  }
});

const { VenueController } = await import("../VenueController");

// #1430: browse mode advanced off a looping title clip after one pass because this feed sent its real length.
const playlistFiles = async (query: Record<string, string>) => {
  const controller = new VenueController();
  setActionWrapperAnon(controller);
  controller.logDownload = mock.fn();
  controller.repositories = asRepositories({
    venue: { loadPublic: async () => ({ id: "v1", churchId: "c1", lessonId: "l1", name: "Venue" }) },
    lesson: { loadPublic: async () => ({ id: "l1" }) },
    section: { loadForPlaylist: async () => [{ id: "s1", name: "Section" }] },
    action: { loadPlaylistActions: async () => [{ sectionId: "s1", externalVideoId: "loop" }, { sectionId: "s1", externalVideoId: "once" }] }
  });
  const req = asRequest({ query, headers: {}, socket: { remoteAddress: "127.0.0.1" } });
  return (await controller.getPlaylist("v1", req, noResponse) as { messages: PlaylistMessage[] }).messages[0].files;
};

for (const [name, query] of [["download", {}], ["web", { mode: "web" }]] as [string, Record<string, string>][]) {
  describe(`venue playlist external videos, ${name} mode`, () => {
    it("holds a looping video for an hour, like the classroom feed", async () => {
      const [loop] = await playlistFiles(query);
      assert.strictEqual(loop.seconds, 3600);
      assert.strictEqual(loop.loopVideo, true);
    });

    it("keeps the real length of a video that does not loop", async () => {
      const [, once] = await playlistFiles(query);
      assert.strictEqual(once.seconds, 300);
    });
  });
}
