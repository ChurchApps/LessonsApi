import "reflect-metadata";
import { describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import type { LessonsBaseController } from "../LessonsBaseController";
import { asRepositories, asRequest, noResponse, RepoMocks, setActionWrapperAnon } from "./controllerTestUtils";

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
    ArrayHelper: { getAll: (items: Record<string, unknown>[], key: string, value: unknown) => items.filter(i => i[key] === value) },
    EnvironmentBase: class {},
    AwsHelper: {},
    FileStorageHelper: { store: mock.fn(), remove: mock.fn() }
  }
});
mock.module("../../helpers", { exports: { Environment: { contentRoot: "" }, FileStorageHelper: { store: mock.fn(), remove: mock.fn() } } });
mock.module("../../helpers/LessonFeedHelper", { exports: { LessonFeedHelper: { getExpandedLessonData: mock.fn() } } });
mock.module("../../helpers/VimeoHelper", { exports: { VimeoHelper: {} } });
mock.module("../../helpers/LibraryHelper", { exports: { LibraryHelper: {} } });
mock.module("../../helpers/Permissions", { exports: { Permissions: { lessons: { edit: "lessons.edit" } } } });

const { ProgramController } = await import("../ProgramController");
const { StudyController } = await import("../StudyController");
const { LessonController } = await import("../LessonController");

// A handler that resolves to undefined never writes a response, so the request hangs until the gateway times out.
const NOT_FOUND = {};

function make<T extends LessonsBaseController>(Ctor: new () => T, repos: RepoMocks): T {
  const controller = new Ctor();
  setActionWrapperAnon(controller);
  controller.repositories = asRepositories(repos);
  return controller;
}

const missing = mock.fn(async (): Promise<undefined> => undefined);

describe("public slug lookups answer when nothing matches", () => {
  it("program by slug", async () => {
    const controller = make(ProgramController, { program: { loadPublicBySlug: missing } });
    assert.deepStrictEqual(await controller.getPublicBySlug("no-such-program", asRequest(), noResponse), NOT_FOUND);
  });

  it("study by slug", async () => {
    const controller = make(StudyController, { study: { loadPublicBySlug: missing } });
    assert.deepStrictEqual(await controller.getPublicBySlug("PGM1", "no-such-study", asRequest(), noResponse), NOT_FOUND);
  });

  it("lesson by slugs when the program is missing", async () => {
    const repos = { program: { loadPublicBySlug: missing }, study: { loadPublicBySlug: missing }, lesson: { loadPublicBySlug: missing } };
    const controller = make(LessonController, repos);
    assert.deepStrictEqual(await controller.getPublicBySlugAlt("no-such-program", "s", "l", asRequest(), noResponse), NOT_FOUND);
    assert.deepStrictEqual(await controller.getPublicBySlug("no-such-program", "s", "l", asRequest(), noResponse), NOT_FOUND);
  });

  it("lesson by slugs when only the lesson is missing", async () => {
    const repos = {
      program: { loadPublicBySlug: mock.fn(async () => ({ id: "PGM1" })) },
      study: { loadPublicBySlug: mock.fn(async () => ({ id: "STU1" })) },
      lesson: { loadPublicBySlug: missing }
    };
    const controller = make(LessonController, repos);
    assert.deepStrictEqual(await controller.getPublicBySlugAlt("p", "s", "no-such-lesson", asRequest(), noResponse), NOT_FOUND);
    assert.deepStrictEqual(await controller.getPublicBySlug("p", "s", "no-such-lesson", asRequest(), noResponse), NOT_FOUND);
  });
});
