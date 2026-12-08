import "reflect-metadata";
import { describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import { assertCalledWith } from "../../__tests__/assertHelpers";
import type { Variant } from "../../models";
import { asRepositories, asRequest, JsonResult, noResponse, RepoMocks, setActionWrapper, TestUser } from "./controllerTestUtils";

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
    FilesHelper: { deleteFile: mock.fn() },
    ZipHelper: { setBundlePendingResource: mock.fn(async () => {}) }
  }
});
mock.module("../../helpers/TranscodeHelper", { exports: { TranscodeHelper: { createWebms: mock.fn(async () => {}) } } });

const { VariantController } = await import("../VariantController");
const { TranscodeHelper } = await import("../../helpers/TranscodeHelper");

function makeController(au: TestUser, repos: RepoMocks) {
  const controller = new VariantController();
  setActionWrapper(controller, au);
  controller.repositories = asRepositories(repos);
  return controller;
}

describe("VariantController.createWebms", () => {
  it("rejects users without lessons-edit permission", async () => {
    const repos = { resource: { loadNeedingWebm: mock.fn() } };
    const controller = makeController({ churchId: "c1", checkAccess: () => false }, repos);

    const res = await controller.createWebms(asRequest(), noResponse) as JsonResult;

    assert.strictEqual(res.status, 401);
    assert.strictEqual(repos.resource.loadNeedingWebm.mock.callCount(), 0);
  });
});

describe("VariantController.save", () => {
  it("stamps churchId and awaits transcoding for each variant", async () => {
    const repos = { variant: { save: mock.fn(async (v: Variant) => v) }, resource: { load: mock.fn(async (churchId: string, id: string) => ({ id, churchId })) } };
    const controller = makeController({ churchId: "c1", checkAccess: () => true }, repos);

    const body = [{ churchId: "SPOOFED", resourceId: "r1" }];
    const result = await controller.save(asRequest({ body }), noResponse) as Variant[];

    assert.strictEqual(result[0].churchId, "c1");
    assertCalledWith(TranscodeHelper.createWebms, "r1");
  });
});
