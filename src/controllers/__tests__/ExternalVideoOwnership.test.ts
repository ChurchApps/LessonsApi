import "reflect-metadata";
import { describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import type { ExternalVideo } from "../../models";
import { asRepositories, asRequest, JsonResult, noResponse, setActionWrapper } from "./controllerTestUtils";

mock.module("../LessonsBaseController", {
  exports: {
    LessonsBaseController: class {
      repositories: unknown;
      json(obj: unknown, status?: number) { return { obj, status: status ?? 200 }; }
    }
  }
});
mock.module("@churchapps/apihelper", { exports: {} });
mock.module("../../helpers/VimeoHelper", { exports: { VimeoHelper: {} } });
mock.module("../../helpers/Permissions", { exports: { Permissions: { lessons: { edit: "lessons.edit" } } } });

const { ExternalVideoController } = await import("../ExternalVideoController");

const au = { churchId: "c1", checkAccess: () => true };

function make() {
  const save = mock.fn(async (x: ExternalVideo) => x);
  const controller = new ExternalVideoController();
  setActionWrapper(controller, au);
  controller.repositories = asRepositories({
    lesson: { load: mock.fn(async (churchId: string, id: string) => (churchId === "c1" && id === "l1" ? { id, churchId } : undefined)) },
    addOn: { load: mock.fn(async (id: string) => (id === "a1" ? { id, churchId: "c1" } : id === "aOther" ? { id, churchId: "c2" } : undefined)) },
    externalVideo: { save }
  });
  return { controller, save };
}

describe("ExternalVideoController.save ownership", () => {
  it("rejects a video attached to another church's add-on", async () => {
    const { controller, save } = make();
    const result = await controller.save(asRequest({ body: [{ contentType: "addOn", contentId: "aOther" }] }), noResponse) as JsonResult;
    assert.strictEqual(result.status, 404);
    assert.strictEqual(save.mock.callCount(), 0);
  });

  it("saves videos attached to the caller's own content", async () => {
    const { controller, save } = make();
    await controller.save(asRequest({ body: [{ contentType: "addOn", contentId: "a1" }, { contentType: "lesson", contentId: "l1" }] }), noResponse);
    assert.strictEqual(save.mock.callCount(), 2);
  });
});
