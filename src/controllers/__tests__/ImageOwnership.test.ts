import "reflect-metadata";
import { describe, it, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";
import type express from "express";
import type { LessonsBaseController } from "../LessonsBaseController";
import { assertCalledWith, callArgs } from "../../__tests__/assertHelpers";
import { asRepositories, asRequest, JsonResult, noResponse, RepoMocks, setActionWrapper } from "./controllerTestUtils";

const FileStorageHelper = { store: mock.fn(async (..._args: unknown[]) => {}), remove: mock.fn(async (..._args: unknown[]) => {}) };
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
    ArrayHelper: {},
    EnvironmentBase: class {},
    AwsHelper: {},
    FileStorageHelper
  }
});
mock.module("../../helpers", { exports: { Environment: { contentRoot: "" }, FileStorageHelper } });
mock.module("../../helpers/LessonFeedHelper", { exports: { LessonFeedHelper: {} } });
mock.module("../../helpers/LibraryHelper", { exports: { LibraryHelper: {} } });
mock.module("../../helpers/VimeoHelper", { exports: { VimeoHelper: {} } });
mock.module("../../helpers/Permissions", { exports: { Permissions: { lessons: { edit: "lessons.edit" } } } });

const { LessonController } = await import("../LessonController");
const { StudyController } = await import("../StudyController");
const { ProgramController } = await import("../ProgramController");
const { AddOnController } = await import("../AddOnController");

// Like expect.anything(): any value but null or undefined.
const isAnything = (v: unknown) => v !== null && v !== undefined;

// The controllers under test all save and delete records that carry an image.
type ImageController = LessonsBaseController & {
  save: (req: express.Request, res: express.Response) => Promise<unknown>;
  delete: (id: string, req: express.Request, res: express.Response) => Promise<unknown>;
};

const image = "data:image/png;base64,AAAA";

function makeController(ControllerClass: new () => ImageController, repos: RepoMocks) {
  const controller = new ControllerClass();
  setActionWrapper(controller, { churchId: "c1", checkAccess: () => true });
  controller.repositories = asRepositories(repos);
  return controller;
}

// Repos where "own" belongs to church c1 and "victim" belongs to another church.
function churchScopedRepo() {
  return {
    load: mock.fn(async (churchId: string, id: string) => (churchId === "c1" && id === "own" ? { id, churchId } : undefined)),
    save: mock.fn(async <T>(x: T) => x),
    delete: mock.fn(async () => {}),
    loadByStudyId: mock.fn(async () => []),
    loadByProgramId: mock.fn(async () => [])
  };
}

function addOnRepo() {
  return {
    load: mock.fn(async (id: string) => ({ own: { id, churchId: "c1" }, victim: { id, churchId: "c2" } } as Record<string, { id: string; churchId: string }>)[id]),
    save: mock.fn(async <T>(x: T) => x),
    delete: mock.fn(async () => {})
  };
}

function makeRepos() {
  return {
    lesson: churchScopedRepo(),
    study: churchScopedRepo(),
    program: churchScopedRepo(),
    addOn: addOnRepo(),
    resource: { loadByContentTypeId: mock.fn(async () => []) }
  };
}

const cases = [
  { name: "lesson", Controller: LessonController, folder: "lessons" },
  { name: "study", Controller: StudyController, folder: "studies" },
  { name: "program", Controller: ProgramController, folder: "programs" },
  { name: "addOn", Controller: AddOnController, folder: "addOns" }
];

describe("image writes only touch the church's own content", () => {
  beforeEach(() => {
    FileStorageHelper.store.mock.resetCalls();
    FileStorageHelper.remove.mock.resetCalls();
  });

  for (const { name, Controller, folder } of cases) {
    it(`${name} save refuses to replace another church's image`, async () => {
      const controller = makeController(Controller, makeRepos());

      const res = await controller.save(asRequest({ body: [{ id: "victim", image }] }), noResponse) as JsonResult;

      assert.strictEqual(res.status, 404);
      assert.ok(!callArgs(FileStorageHelper.store).some(a => a.length === 3 && a[0] === "/" + folder + "/victim.png" && isAnything(a[1]) && isAnything(a[2])));
    });
  }

  for (const { name, Controller, folder } of cases) {
    it(`${name} save still replaces the church's own image`, async () => {
      const controller = makeController(Controller, makeRepos());

      await controller.save(asRequest({ body: [{ id: "own", image }] }), noResponse);

      assert.ok(callArgs(FileStorageHelper.store).some(a => a.length === 3 && a[0] === "/" + folder + "/own.png" && a[1] === "image/png" && Buffer.isBuffer(a[2])));
    });
  }

  for (const { name, Controller, folder } of cases.filter((c) => c.name !== "addOn")) {
    it(`${name} delete leaves another church's image alone`, async () => {
      const controller = makeController(Controller, makeRepos());

      const res = await controller.delete("victim", asRequest(), noResponse) as JsonResult;

      assert.strictEqual(res.status, 404);
      assert.ok(!callArgs(FileStorageHelper.remove).some(a => a.length === 1 && a[0] === "/" + folder + "/victim.png"));
    });
  }

  for (const { name, Controller, folder } of cases.filter((c) => c.name !== "addOn")) {
    it(`${name} delete still removes the church's own image`, async () => {
      const controller = makeController(Controller, makeRepos());

      await controller.delete("own", asRequest(), noResponse);

      assertCalledWith(FileStorageHelper.remove, "/" + folder + "/own.png");
    });
  }
});
