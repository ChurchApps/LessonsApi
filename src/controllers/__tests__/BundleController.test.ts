import "reflect-metadata";
import { describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import type { Bundle } from "../../models";
import { assertCalledWith, assertCalledWithMatching } from "../../__tests__/assertHelpers";
import { asRepositories, asRequest, JsonResult, noResponse, RepoMocks, setActionWrapper, TestUser } from "./controllerTestUtils";

const ZipHelper = { zipPendingBundles: mock.fn(async (_churchId?: string) => {}), setBundlePending: mock.fn(async () => {}) };
mock.module("../LessonsBaseController", {
  exports: {
    LessonsBaseController: class {
      repositories: unknown;
      json(obj: unknown, status?: number) { return { obj, status: status ?? 200 }; }
    }
  }
});
mock.module("../../helpers", {
  exports: {
    Permissions: { lessons: { edit: "lessons.edit" } },
    FilesHelper: { deleteBundleFolder: mock.fn(), deleteFile: mock.fn(), deleteResourceFolder: mock.fn() }
  }
});
mock.module("../../helpers/ZipHelper", { exports: { ZipHelper } });

const { BundleController } = await import("../BundleController");


function makeController(au: TestUser, repos: RepoMocks) {
  const controller = new BundleController();
  setActionWrapper(controller, au);
  controller.repositories = asRepositories(repos);
  return controller;
}

describe("BundleController.zipAll", () => {
  it("rejects users without lessons-edit permission", async () => {
    const controller = makeController({ churchId: "c1", checkAccess: () => false }, {});

    const res = await controller.zipAll(asRequest(), noResponse) as JsonResult;

    assert.strictEqual(res.status, 401);
    assert.strictEqual(ZipHelper.zipPendingBundles.mock.callCount(), 0);
  });

  it("zips only the caller's church pending bundles", async () => {
    const controller = makeController({ churchId: "c1", checkAccess: () => true }, {});

    await controller.zipAll(asRequest(), noResponse);

    assertCalledWith(ZipHelper.zipPendingBundles, "c1");
  });
});

describe("BundleController.clearStuckBundles", () => {
  it("clears only the caller's church stuck bundles", async () => {
    const hourAgo = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
    const ownStuck = { id: "b1", churchId: "c1", pendingUpdate: true, dateModified: hourAgo };
    const save = mock.fn(async (b: Bundle) => b);
    const loadPendingUpdate = mock.fn(async (_limit: number, _churchId?: string) => [ownStuck]);
    const controller = makeController({ churchId: "c1", checkAccess: () => true }, { bundle: { loadPendingUpdate, save } });

    const res = await controller.clearStuckBundles(asRequest(), noResponse) as { clearedBundleIds: string[] };

    assertCalledWith(loadPendingUpdate, 100, "c1");
    assertCalledWithMatching(save, { id: "b1", churchId: "c1", pendingUpdate: false });
    assert.deepStrictEqual(res.clearedBundleIds, ["b1"]);
  });

  it("does not load or clear another church's zip jobs", async () => {
    const loadPendingUpdate = mock.fn(async (_limit: number, churchId?: string) => {
      assert.strictEqual(churchId, "c1");
      return [];
    });
    const save = mock.fn();
    const controller = makeController({ churchId: "c1", checkAccess: () => true }, { bundle: { loadPendingUpdate, save } });

    const res = await controller.clearStuckBundles(asRequest(), noResponse) as { clearedCount: number };

    assertCalledWith(loadPendingUpdate, 100, "c1");
    assert.strictEqual(save.mock.callCount(), 0);
    assert.strictEqual(res.clearedCount, 0);
  });
});
