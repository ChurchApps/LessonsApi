import "reflect-metadata";
import { describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import { assertCalledWithMatching } from "../../__tests__/assertHelpers";
import type { Section } from "../../models";
import { asRepositories, asRequest, JsonResult, noResponse, RepoMocks, setActionWrapper, TestUser } from "./controllerTestUtils";

mock.module("../LessonsBaseController", {
  exports: {
    LessonsBaseController: class {
      repositories: unknown;
      json(obj: unknown, status?: number) { return { obj, status: status ?? 200 }; }
      denyAccess(errors: string[]) { return { errors, status: 401 }; }
    }
  }
});
mock.module("@churchapps/apihelper", { exports: { ArrayHelper: { getAll: (items: Record<string, unknown>[], key: string, value: unknown) => items.filter(i => i[key] === value) } } });
mock.module("../../helpers/LessonFeedHelper", { exports: { LessonFeedHelper: {} } });

const { SectionController } = await import("../SectionController");

function makeController(au: TestUser, repos: RepoMocks) {
  const controller = new SectionController();
  setActionWrapper(controller, au);
  controller.repositories = asRepositories(repos);
  return controller;
}

describe("SectionController.copy", () => {
  const baseRepos = () => ({
    section: { load: mock.fn(), save: mock.fn(async (s: Section) => ({ ...s, id: "new" })) },
    venue: { load: mock.fn() },
    role: { loadByLessonId: mock.fn(async () => []) },
    action: { loadByLessonId: mock.fn(async () => []) }
  });

  it("rejects users without lessons-edit permission", async () => {
    const repos = baseRepos();
    const controller = makeController({ churchId: "c1", checkAccess: () => false }, repos);

    const res = await controller.copy("s1", "v1", asRequest(), noResponse) as JsonResult;

    assert.strictEqual(res.status, 401);
    assert.strictEqual(repos.section.save.mock.callCount(), 0);
  });

  it("denies copying another church's section", async () => {
    const repos = baseRepos();
    repos.section.load.mock.mockImplementation(async () => ({ id: "s1", churchId: "OTHER", lessonId: "l1" }));
    repos.venue.load.mock.mockImplementation(async () => ({ id: "v1", churchId: "c1", lessonId: "l2" }));
    const controller = makeController({ churchId: "c1", checkAccess: () => true }, repos);

    const res = await controller.copy("s1", "v1", asRequest(), noResponse) as JsonResult;

    assert.strictEqual(res.status, 401);
    assert.strictEqual(repos.section.save.mock.callCount(), 0);
  });

  it("copies a same-church section into the destination venue", async () => {
    const repos = baseRepos();
    repos.section.load.mock.mockImplementation(async () => ({ id: "s1", churchId: "c1", lessonId: "l1" }));
    repos.venue.load.mock.mockImplementation(async () => ({ id: "v1", churchId: "c1", lessonId: "l2" }));
    const controller = makeController({ churchId: "c1", checkAccess: () => true }, repos);

    const res = await controller.copy("s1", "v1", asRequest(), noResponse);

    assert.deepStrictEqual(res, []);
    assertCalledWithMatching(repos.section.save, { venueId: "v1", lessonId: "l2", id: null });
  });
});
