import "reflect-metadata";
import { describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import { assertObjectContains } from "../../__tests__/assertHelpers";
import type { Lesson, Venue } from "../../models";
import { asRepositories, asRequest, noResponse, RepoMocks, setActionWrapper, setActionWrapperAnon } from "./controllerTestUtils";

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
mock.module("../../helpers/LessonFeedHelper", { exports: { LessonFeedHelper: {} } });
mock.module("../../helpers/VimeoHelper", { exports: { VimeoHelper: {} } });
mock.module("../../helpers/Permissions", { exports: { Permissions: { lessons: { edit: "lessons.edit" } } } });

const { LessonController } = await import("../LessonController");

// The slice of the public program tree this test reads.
interface PublicProgramTree {
  programs: { studies: { lessons: (Lesson & { venues: Venue[] })[] }[] }[];
}

const takeHome = {
  bottomLine: "God keeps His promises.",
  verse: "Genesis 9:13",
  parentQuestion: "What promise did God keep?",
  parentNote: "Pray together."
};

function makeController(repos: RepoMocks) {
  const controller = new LessonController();
  setActionWrapper(controller, { churchId: "c1", checkAccess: () => true });
  setActionWrapperAnon(controller);
  controller.repositories = asRepositories(repos);
  return controller;
}

describe("LessonController.save", () => {
  it("persists parent take-home fields on the lesson", async () => {
    const saved: Lesson[] = [];
    const controller = makeController({ lesson: { save: mock.fn(async (l: Lesson) => { saved.push(l); return l; }) } });

    await controller.save(asRequest({ body: [{ churchId: "SPOOFED", name: "Creation", ...takeHome }] }), noResponse);

    assert.strictEqual(saved[0].churchId, "c1");
    assertObjectContains(saved[0], takeHome);
  });
});

describe("LessonController.getPublicForProgram", () => {
  it("includes take-home fields on each lesson in the public tree", async () => {
    const controller = makeController({
      program: { loadPublicAll: mock.fn(async () => [{ id: "p1", name: "P", shortDescription: "about" }]) },
      study: { loadPublicAll: mock.fn(async () => [{ id: "s1", programId: "p1", name: "S", shortDescription: "s" }]) },
      lesson: { loadPublicAll: mock.fn(async () => [{ id: "l1", studyId: "s1", name: "Week 1", title: "The Rainbow", description: "Catalog copy", image: "img", ...takeHome }]) },
      venue: { loadPublicAll: mock.fn(async () => [{ id: "v1", lessonId: "l1", name: "Kids" }]) }
    });

    const result = await controller.getPublicForProgram(asRequest({ query: {} }), noResponse) as PublicProgramTree;
    const lesson = result.programs[0].studies[0].lessons[0];

    assertObjectContains(lesson, { id: "l1", description: "Catalog copy", ...takeHome });
    assert.strictEqual(lesson.venues[0].id, "v1");
  });
});
