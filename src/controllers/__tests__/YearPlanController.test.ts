import "reflect-metadata";
import { describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import { assertCalledWith } from "../../__tests__/assertHelpers";
import type { YearPlan, YearPlanWeek } from "../../models";
import { asRepositories, asRequest, JsonResult, noResponse, RepoMocks, setActionWrapper, setActionWrapperAnon, TestUser } from "./controllerTestUtils";

mock.module("../LessonsBaseController", {
  exports: {
    LessonsBaseController: class {
      repositories: unknown;
      json(obj: unknown, status?: number) { return { obj, status: status ?? 200 }; }
    }
  }
});

const { YearPlanController } = await import("../YearPlanController");

function makeController(au: TestUser, repos: RepoMocks) {
  const controller = new YearPlanController();
  setActionWrapper(controller, au);
  setActionWrapperAnon(controller);
  controller.repositories = asRepositories(repos);
  return controller;
}

describe("YearPlanController.save", () => {
  it("stamps churchId and replaces weeks", async () => {
    const savedPlans: YearPlan[] = [];
    const repos = {
      yearPlan: { save: mock.fn(async (p: YearPlan) => { savedPlans.push({ ...p }); return { ...p, id: p.id || "yp1" }; }) },
      yearPlanWeek: { replaceForPlan: mock.fn(async (_churchId: string, planId: string, weeks: YearPlanWeek[]) => weeks.map((w, i) => ({ ...w, id: "w" + i, yearPlanId: planId }))) }
    };
    const controller = makeController({ churchId: "c1", checkAccess: () => true }, repos);

    const res = await controller.save(asRequest({ body: [{ churchId: "SPOOFED", name: "Ark Year", startMonth: 1, weeks: [{ week: 1, lessonId: "l1", anchor: "easter" }] }] }), noResponse) as YearPlan[];

    assert.strictEqual(savedPlans[0].churchId, "c1");
    assert.strictEqual(savedPlans[0].startMonth, 1);
    assertCalledWith(repos.yearPlanWeek.replaceForPlan, "c1", "yp1", [{ week: 1, lessonId: "l1", anchor: "easter" }]);
    assert.strictEqual(res[0].weeks.length, 1);
    assert.strictEqual(res[0].weeks[0].anchor, "easter");
  });

  it("404s when saving a plan id owned by another church", async () => {
    const repos = {
      yearPlan: { load: mock.fn(async () => undefined), save: mock.fn() },
      yearPlanWeek: { replaceForPlan: mock.fn() }
    };
    const controller = makeController({ churchId: "c1", checkAccess: () => true }, repos);

    const res = await controller.save(asRequest({ body: [{ id: "other", weeks: [{ week: 1 }] }] }), noResponse) as JsonResult;

    assert.strictEqual(res.status, 404);
    assert.strictEqual(repos.yearPlan.save.mock.callCount(), 0);
    assert.strictEqual(repos.yearPlanWeek.replaceForPlan.mock.callCount(), 0);
  });

  it("rejects without lessons-edit permission", async () => {
    const repos = { yearPlan: { save: mock.fn() } };
    const controller = makeController({ churchId: "c1", checkAccess: () => false }, repos);

    const res = await controller.save(asRequest({ body: [{}] }), noResponse) as JsonResult;

    assert.strictEqual(res.status, 401);
    assert.strictEqual(repos.yearPlan.save.mock.callCount(), 0);
  });
});

describe("YearPlanController.get", () => {
  it("404s when the plan belongs to another church", async () => {
    const repos = { yearPlan: { load: mock.fn(async () => undefined) } };
    const controller = makeController({ churchId: "c1", checkAccess: () => true }, repos);

    const res = await controller.get("yp1", asRequest(), noResponse) as JsonResult;

    assert.strictEqual(res.status, 404);
  });
});

describe("YearPlanController.hydratePlans", () => {
  it("passes startMonth and week anchors through public hydrate", async () => {
    const repos = {
      yearPlan: { loadPublicAll: mock.fn(async () => [{ id: "yp1", name: "Ark Year", startMonth: 1, live: true }]) },
      yearPlanWeek: {
        loadByPlanIds: mock.fn(async () => [
          {
            yearPlanId: "yp1",
            week: 15,
            lessonId: "l1",
            studyId: "s1",
            studyName: "Power Up",
            lessonName: "Wise Choices",
            anchor: "easter"
          }
        ])
      },
      lesson: { loadPublicByIds: mock.fn(async () => [{ id: "l1", studyId: "s1", name: "Wise Choices" }]) },
      study: { loadPublicByIds: mock.fn(async () => [{ id: "s1", programId: "p1", name: "Power Up" }]) },
      venue: { loadPublicByLessonIds: mock.fn(async () => [{ id: "v1", lessonId: "l1", name: "Elementary" }]) }
    };
    const controller = makeController({ churchId: "c1", checkAccess: () => true }, repos);

    const res = await controller.getPublicAll(asRequest(), noResponse) as YearPlan[];

    assert.strictEqual(res[0].startMonth, 1);
    assert.strictEqual(res[0].weeks[0].anchor, "easter");
    assert.strictEqual(res[0].weeks[0].lessonName, "Wise Choices");
  });
});
