import "reflect-metadata";
import { describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import type { Download } from "../../models";
import { asRepositories, asRequest, noResponse, setActionWrapperAnon } from "./controllerTestUtils";

mock.module("../LessonsBaseController", { exports: { LessonsBaseController: class { repositories: unknown; } } });
mock.module("@churchapps/apihelper", { exports: { ArrayHelper: { getAll: (): unknown[] => [] } } });
mock.module("../../helpers", { exports: { Environment: { contentRoot: "" }, DurationHelper: {} } });
mock.module("../../helpers/LessonFeedHelper", { exports: { LessonFeedHelper: {} } });
mock.module("../../helpers/LibraryHelper", { exports: { LibraryHelper: { getPlaylist: async () => ({}) } } });
mock.module("../../helpers/Permissions", { exports: { Permissions: {} } });
mock.module("../../helpers/PlaylistHelper", { exports: { PlaylistHelper: { loadPlaylistFiles: async (): Promise<unknown[]> => [], loadPlaylistVideos: async (): Promise<unknown[]> => [] } } });

const { VenueController } = await import("../VenueController");

// Every venue play was logged under the provider's church, so providers saw themselves in their own church list.
const loggedChurch = async (route: "getPlaylist" | "getPlaylistNew", churchId: string) => {
  const save = mock.fn(async (d: Download) => d);
  const controller = new VenueController();
  setActionWrapperAnon(controller);
  Object.assign(controller, { authUser: () => ({ churchId }) });
  controller.repositories = asRepositories({
    venue: { loadPublic: async () => ({ id: "v1", churchId: "provider", lessonId: "l1", name: "Venue" }) },
    lesson: { loadPublic: async () => ({ id: "l1" }) },
    section: { loadForPlaylist: async () => [] },
    action: { loadPlaylistActions: async () => [] },
    download: { loadExisting: async () => undefined, save }
  });
  await controller[route]("v1", asRequest({ query: {}, headers: {}, socket: { remoteAddress: "127.0.0.1" } }) as never, noResponse);
  return save.mock.calls[0].arguments[0].churchId;
};

for (const route of ["getPlaylist", "getPlaylistNew"] as const) {
  describe(`${route} download log`, () => {
    it("records the signed-in church", async () => assert.equal(await loggedChurch(route, "viewer"), "viewer"));
    it("records a blank church when signed out", async () => assert.equal(await loggedChurch(route, ""), ""));
  });
}
