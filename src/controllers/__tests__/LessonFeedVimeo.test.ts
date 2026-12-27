import "reflect-metadata";
import { describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import { asRepositories, asRequest, noResponse, setActionWrapperAnon } from "./controllerTestUtils";

mock.module("../LessonsBaseController", { exports: { LessonsBaseController: class { repositories: unknown; } } });
const updateVimeoLinks = mock.fn(async (ev: unknown) => ev);
mock.module("../../helpers/VimeoHelper", { exports: { VimeoHelper: { updateVimeoLinks } } });
const { Repositories } = await import("../../repositories");
const { LessonController } = await import("../LessonController");

// Production: 656 of 657 slow lesson feeds in a week were waiting for Vimeo to renew download links the feed never shows.
describe("LessonController.getPublicBySlugAlt", () => {
  it("serves a lesson whose video links have expired without calling Vimeo", async () => {
    const none = async (): Promise<unknown[]> => [];
    const video = { id: "ev1", name: "Bumper", videoId: "123", seconds: 30, thumbnail: "t.jpg", downloadsExpire: new Date(Date.now() - 60000) };
    const repos = asRepositories({
      program: { loadPublicBySlug: async () => ({ id: "p1", name: "Kids", slug: "kids" }) },
      study: { loadPublicBySlug: async () => ({ id: "s1", name: "Parables", slug: "parables" }) },
      lesson: { loadPublicBySlug: async () => ({ id: "l1", title: "Lost" }) },
      venue: { loadPublicByLessonId: async () => [{ id: "v1", name: "Large Group" }] },
      section: { loadByLessonId: none },
      role: { loadByLessonId: none },
      action: { loadByLessonId: none },
      bundle: { loadPublicForLesson: none },
      resource: { loadPublicForLesson: none },
      addOn: { loadPublicForLesson: none },
      externalVideo: { loadPublicForLesson: async () => [video] }
    });
    mock.method(Repositories, "getCurrent", () => repos);
    const controller = new LessonController();
    setActionWrapperAnon(controller);
    controller.repositories = repos;

    const feed = await controller.getPublicBySlugAlt("kids", "parables", "lost", asRequest() as never, noResponse) as { venues: { downloads: { files: Record<string, unknown>[] }[] }[] };

    assert.equal(updateVimeoLinks.mock.callCount(), 0);
    const file = feed.venues[0].downloads[0].files[0];
    assert.match(String(file.url), /\/externalVideos\/download\/ev1$/);
    assert.deepEqual([file.name, file.id, file.seconds, file.thumbnail, "expires" in file], ["Bumper", "ev1", 30, "t.jpg", false]);
  });
});
