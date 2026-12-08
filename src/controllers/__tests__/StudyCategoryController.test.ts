import "reflect-metadata";
import { describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import { assertCalledWith } from "../../__tests__/assertHelpers";
import type { StudyCategory } from "../../models";
import { asRepositories, asRequest, JsonResult, noResponse, RepoMocks, setActionWrapper, TestUser } from "./controllerTestUtils";

mock.module("../LessonsBaseController", {
  exports: {
    LessonsBaseController: class {
      repositories: unknown;
      json(obj: unknown, status?: number) { return { obj, status: status ?? 200 }; }
    }
  }
});

const { StudyCategoryController } = await import("../StudyCategoryController");

function makeController(au: TestUser, repos: RepoMocks) {
  const controller = new StudyCategoryController();
  setActionWrapper(controller, au);
  controller.repositories = asRepositories(repos);
  return controller;
}

describe("StudyCategoryController.save", () => {
  it("404s when the program belongs to another church", async () => {
    const repos = {
      program: { load: mock.fn(async () => undefined) },
      studyCategory: { save: mock.fn(), loadByCategoryName: mock.fn(async () => []) }
    };
    const controller = makeController({ churchId: "c1", checkAccess: () => true }, repos);

    const res = await controller.save(asRequest({ body: [{ programId: "pOther", categoryName: "Kids" }] }), noResponse) as JsonResult;

    assertCalledWith(repos.program.load, "c1", "pOther");
    assert.strictEqual(res.status, 404);
    assert.strictEqual(repos.studyCategory.save.mock.callCount(), 0);
  });

  it("saves and resorts categories for an owned program", async () => {
    const saved: StudyCategory[] = [];
    const repos = {
      program: { load: mock.fn(async () => ({ id: "p1", churchId: "c1" })) },
      studyCategory: {
        save: mock.fn(async (sc: StudyCategory) => { saved.push({ ...sc }); return sc; }),
        loadByCategoryName: mock.fn(async () => [{ id: "a", sort: 5 }, { id: "b", sort: 9 }])
      }
    };
    const controller = makeController({ churchId: "c1", checkAccess: () => true }, repos);

    await controller.save(asRequest({ body: [{ programId: "p1", categoryName: "Kids" }] }), noResponse);

    const resorted = saved.slice(1);
    assert.deepStrictEqual(resorted.map(sc => sc.sort), [0, 1]);
  });
});

describe("StudyCategoryController ownership", () => {
  const ownedProgram = mock.fn(async (churchId: string, id: string) => (churchId === "c1" && id === "p1" ? { id: "p1", churchId: "c1" } : undefined));

  it("refuses to update a category that sits in another church's program", async () => {
    const repos = {
      program: { load: ownedProgram },
      study: { load: mock.fn(async () => ({ id: "s1", churchId: "c1" })) },
      studyCategory: {
        load: mock.fn(async () => ({ id: "scOther", programId: "pOther", categoryName: "Adults" })),
        save: mock.fn(),
        loadByCategoryName: mock.fn(async () => [])
      }
    };
    const controller = makeController({ churchId: "c1", checkAccess: () => true }, repos);

    const res = await controller.save(asRequest({ body: [{ id: "scOther", programId: "p1", categoryName: "Kids" }] }), noResponse) as JsonResult;

    assert.strictEqual(res.status, 404);
    assert.strictEqual(repos.studyCategory.save.mock.callCount(), 0);
  });

  it("refuses to file another church's study under a category", async () => {
    const repos = {
      program: { load: ownedProgram },
      study: { load: mock.fn(async () => undefined) },
      studyCategory: { load: mock.fn(), save: mock.fn(), loadByCategoryName: mock.fn(async () => []) }
    };
    const controller = makeController({ churchId: "c1", checkAccess: () => true }, repos);

    const res = await controller.save(asRequest({ body: [{ programId: "p1", studyId: "sOther", categoryName: "Kids" }] }), noResponse) as JsonResult;

    assertCalledWith(repos.study.load, "c1", "sOther");
    assert.strictEqual(res.status, 404);
    assert.strictEqual(repos.studyCategory.save.mock.callCount(), 0);
  });

  it("updates a category in the caller's own program", async () => {
    const repos = {
      program: { load: ownedProgram },
      study: { load: mock.fn(async () => ({ id: "s1", churchId: "c1" })) },
      studyCategory: {
        load: mock.fn(async () => ({ id: "sc1", programId: "p1", categoryName: "Kids" })),
        save: mock.fn(async (sc: StudyCategory) => sc),
        loadByCategoryName: mock.fn(async () => [])
      }
    };
    const controller = makeController({ churchId: "c1", checkAccess: () => true }, repos);

    const res = await controller.save(asRequest({ body: [{ id: "sc1", programId: "p1", studyId: "s1", categoryName: "Kids" }] }), noResponse) as JsonResult;

    assert.strictEqual(res.status, undefined);
    assert.strictEqual(repos.studyCategory.save.mock.callCount(), 1);
  });

  it("refuses to delete a category in another church's program", async () => {
    const repos = {
      program: { load: ownedProgram },
      studyCategory: { load: mock.fn(async () => ({ id: "scOther", programId: "pOther" })), delete: mock.fn() }
    };
    const controller = makeController({ churchId: "c1", checkAccess: () => true }, repos);

    const res = await controller.delete("scOther", asRequest(), noResponse) as JsonResult;

    assert.strictEqual(res.status, 404);
    assert.strictEqual(repos.studyCategory.delete.mock.callCount(), 0);
  });

  it("deletes a category in the caller's own program", async () => {
    const repos = {
      program: { load: ownedProgram },
      studyCategory: { load: mock.fn(async () => ({ id: "sc1", programId: "p1" })), delete: mock.fn(async () => ({})) }
    };
    const controller = makeController({ churchId: "c1", checkAccess: () => true }, repos);

    await controller.delete("sc1", asRequest(), noResponse);

    assertCalledWith(repos.studyCategory.delete, "c1", "sc1");
  });
});
