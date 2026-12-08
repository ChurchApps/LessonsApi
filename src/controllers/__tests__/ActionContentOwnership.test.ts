import "reflect-metadata";
import { describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import type { Action } from "../../models";
import { assertCalledWithMatching } from "../../__tests__/assertHelpers";
import { asRepositories, asRequest, JsonResult, noResponse, RepoMocks, setActionWrapper } from "./controllerTestUtils";

mock.module("../LessonsBaseController", {
  exports: {
    LessonsBaseController: class {
      repositories: unknown;
      json(obj: unknown, status?: number) { return { obj, status: status ?? 200 }; }
    }
  }
});
mock.module("@churchapps/apihelper", { exports: { ArrayHelper: {} } });
mock.module("../../helpers/LessonFeedHelper", { exports: { LessonFeedHelper: {} } });
mock.module("../../helpers/Permissions", { exports: { Permissions: { lessons: { edit: "lessons.edit" } } } });

const { ActionController } = await import("../ActionController");


const au = { churchId: "c1", checkAccess: () => true };

// c1 owns role r1, lesson l1, resource res1, asset as1 and external video ev1; ids ending in "Other" belong to c2.
function makeRepos() {
  const owned = (id: string) => mock.fn(async (churchId: string, x: string) => (churchId === "c1" && x === id ? { id: x, churchId } : null));
  return {
    role: { load: mock.fn(async (id: string) => (id === "r1" ? { id, churchId: "c1" } : null)) },
    lesson: { load: owned("l1") },
    resource: { load: owned("res1") },
    asset: { load: owned("as1") },
    externalVideo: { load: owned("ev1") },
    action: { save: mock.fn(async (x: Action) => x) }
  };
}

function make(repos: RepoMocks) {
  const controller = new ActionController();
  setActionWrapper(controller, au);
  controller.repositories = asRepositories(repos);
  return controller;
}

const base = { roleId: "r1", lessonId: "l1", actionType: "Play" };
const cases: [string, Action, Action][] = [
  ["another church's resource", { resourceId: "resOther" }, { resourceId: "res1" }],
  ["another church's asset", { resourceId: "res1", assetId: "asOther" }, { resourceId: "res1", assetId: "as1" }],
  ["another church's external video", { externalVideoId: "evOther" }, { externalVideoId: "ev1" }]
];

describe("actions may only point at the caller's own content", () => {
  for (const [name, foreign] of cases) {
    it(`refuses an action that plays ${name}`, async () => {
      const repos = makeRepos();
      const res = await make(repos).save(asRequest({ body: [{ ...base, ...foreign }] }), noResponse) as JsonResult;
      assert.strictEqual(res.status, 404);
      assert.strictEqual(repos.action.save.mock.callCount(), 0);
    });
  }

  for (const [name, , owned] of cases) {
    it(`still saves when ${name} is replaced by an owned one`, async () => {
      const repos = makeRepos();
      await make(repos).save(asRequest({ body: [{ ...base, ...owned }] }), noResponse);
      assertCalledWithMatching(repos.action.save, { ...owned, churchId: "c1" });
    });
  }

  it("leaves add-on ids alone, since add-ons are a shared catalog", async () => {
    const repos = makeRepos();
    await make(repos).save(asRequest({ body: [{ ...base, actionType: "Add-on", addOnId: "addOnFromAnotherChurch" }] }), noResponse);
    assert.ok(repos.action.save.mock.callCount() > 0);
  });
});
