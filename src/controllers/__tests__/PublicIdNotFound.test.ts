import "reflect-metadata";
import { describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import type { LessonsBaseController } from "../LessonsBaseController";
import { asRepositories, asRequest, JsonResult, noResponse, RepoMocks, setActionWrapperAnon } from "./controllerTestUtils";

mock.module("../LessonsBaseController", {
  exports: {
    LessonsBaseController: class {
      repositories: unknown;
      json(obj: unknown, status?: number) { return { obj, status: status ?? 200 }; }
    }
  }
});
mock.module("@churchapps/apihelper", {
  exports: {
    ArrayHelper: { getAll: (items: Record<string, unknown>[], key: string, value: unknown) => items.filter(i => i[key] === value), getOne: () => null },
    EnvironmentBase: class {},
    AwsHelper: {},
    FileStorageHelper: { store: mock.fn(), remove: mock.fn() }
  }
});
mock.module("../../helpers", { exports: { Environment: { contentRoot: "" }, FileStorageHelper: { store: mock.fn(), remove: mock.fn() }, DurationHelper: {}, MauticHelper: {} } });
mock.module("../../helpers/LessonFeedHelper", { exports: { LessonFeedHelper: { getExpandedLessonData: mock.fn() } } });
mock.module("../../helpers/VimeoHelper", { exports: { VimeoHelper: {} } });
mock.module("../../helpers/LibraryHelper", { exports: { LibraryHelper: {} } });
mock.module("../../helpers/PlaylistHelper", { exports: { PlaylistHelper: {} } });
mock.module("../../helpers/ExternalProviderHelper", { exports: { ExternalProviderHelper: {} } });
mock.module("../../helpers/Permissions", { exports: { Permissions: { lessons: { edit: "lessons.edit" } } } });

const { VenueController } = await import("../VenueController");
const { LessonController } = await import("../LessonController");
const { ClassroomController } = await import("../ClassroomController");
const { ExternalVideoController } = await import("../ExternalVideoController");

// Prod 2026-10-15: 164 "Cannot read properties of undefined (reading 'lessonId' | 'studyId')" 500s from
// /venues/public/* and /lessons/public/:id when the id matched nothing. An unknown id is a 404.
function make<T extends LessonsBaseController>(Ctor: new () => T, repos: RepoMocks): T {
  const controller = new Ctor();
  setActionWrapperAnon(controller);
  controller.repositories = asRepositories(repos);
  return controller;
}

const missing = mock.fn(async (): Promise<undefined> => undefined);
const req = asRequest({ query: {}, headers: {}, socket: { remoteAddress: "127.0.0.1" } });

describe("public id lookups answer 404 when nothing matches", () => {
  it("venue by id", async () => {
    const controller = make(VenueController, { venue: { loadPublic: missing } });
    assert.strictEqual((await controller.getPublic("no-such-venue", req, noResponse) as JsonResult).status, 404);
  });

  it("venue feed by id", async () => {
    const controller = make(VenueController, { venue: { loadPublic: missing } });
    assert.strictEqual((await controller.getPublicFeed("no-such-venue", req, noResponse) as JsonResult).status, 404);
  });

  it("venue actions by id", async () => {
    const controller = make(VenueController, { venue: { loadPublic: missing }, section: { loadByVenueIdPublic: mock.fn(async () => []) } });
    assert.strictEqual((await controller.getPublicActions("no-such-venue", req, noResponse) as JsonResult).status, 404);
  });

  // Prod 2026-10-29: "reading 'downloadsExpire'" 500 from /externalVideos when the id matched nothing.
  it("external video by id", async () => {
    const controller = make(ExternalVideoController, { externalVideo: { loadPublic: missing } });
    assert.strictEqual((await controller.getPublic("no-such-video", req, noResponse) as JsonResult).status, 404);
  });

  it("external video download by id", async () => {
    const controller = make(ExternalVideoController, { externalVideo: { loadPublic: missing } });
    assert.strictEqual((await controller.downloadRedirect("no-such-video", req, noResponse) as JsonResult).status, 404);
  });

  it("lesson by id", async () => {
    const controller = make(LessonController, { lesson: { loadPublic: missing } });
    assert.strictEqual((await controller.getPublic("no-such-lesson", req, noResponse) as JsonResult).status, 404);
  });

  it("lesson whose study is gone", async () => {
    const repos = { lesson: { loadPublic: mock.fn(async () => ({ id: "L1", studyId: "gone" })) }, study: { loadPublic: missing } };
    const controller = make(LessonController, repos);
    assert.strictEqual((await controller.getPublic("L1", req, noResponse) as JsonResult).status, 404);
  });
});

// ~40/day "Could not load schedule" 500s: a classroom player polling with nothing scheduled is a 404, not an error.
describe("classroom playlist with no current schedule", () => {
  it("getPlaylist answers 404", async () => {
    const controller = make(ClassroomController, { schedule: { loadCurrent: mock.fn(async () => null) } });
    assert.strictEqual((await controller.getPlaylist("room1", req, noResponse) as JsonResult).status, 404);
  });

  it("getPlaylistNew answers 404", async () => {
    const controller = make(ClassroomController, { schedule: { loadCurrent: mock.fn(async () => null) } });
    assert.strictEqual((await controller.getPlaylistNew("room1", req, noResponse) as JsonResult).status, 404);
  });
});

// Prod 2026-10-23/24: 135 "reading 'lessonId'" 500s from VenueController's playlist routes when the venue id matched nothing.
describe("venue playlist with an unknown venue id", () => {
  it("getPlaylist answers 404", async () => {
    const controller = make(VenueController, { venue: { loadPublic: missing }, lesson: { loadPublic: missing } });
    assert.strictEqual((await controller.getPlaylist("no-such-venue", req, noResponse) as JsonResult).status, 404);
  });

  it("getPlaylistNew answers 404", async () => {
    const controller = make(VenueController, { venue: { loadPublic: missing }, lesson: { loadPublic: missing } });
    assert.strictEqual((await controller.getPlaylistNew("no-such-venue", req, noResponse) as JsonResult).status, 404);
  });

  it("getPlaylist answers 404 when the venue's lesson is gone", async () => {
    const controller = make(VenueController, { venue: { loadPublic: mock.fn(async () => ({ id: "v1", lessonId: "gone", churchId: "c1" })) }, lesson: { loadPublic: missing } });
    assert.strictEqual((await controller.getPlaylist("v1", req, noResponse) as JsonResult).status, 404);
  });
});
