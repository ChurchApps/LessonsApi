import "reflect-metadata";
import { describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import type { Customization } from "../../models";
import { assertCalledWith } from "../../__tests__/assertHelpers";
import { AnonControllerAction, asRepositories, asRequest, noResponse } from "./controllerTestUtils";

mock.module("../LessonsBaseController", {
  exports: {
    LessonsBaseController: class {
      repositories: unknown;
      json(obj: unknown, status?: number) { return { obj, status: status ?? 200 }; }
    }
  }
});
mock.module("@churchapps/apihelper", { exports: { ArrayHelper: { getAll: (items: Record<string, unknown>[], key: string, value: unknown) => items.filter(i => i[key] === value) } } });

const { CustomizationController } = await import("../CustomizationController");

describe("CustomizationController.getPublicForVenue", () => {
  it("serves anonymously and filters classroom-specific rows", async () => {
    const controller = new CustomizationController();
    let ranAnon = false;
    controller.actionWrapperAnon = (_req, _res, action: AnonControllerAction) => { ranAnon = true; return action() as Promise<unknown>; };
    const loadByVenueId = mock.fn(async (_churchId: string, _venueId: string) => [
      { id: "all", classroomId: null },
      { id: "mine", classroomId: "cls1" },
      { id: "theirs", classroomId: "cls2" }
    ]);
    controller.repositories = asRepositories({ customization: { loadByVenueId } });

    const result = await controller.getPublicForVenue("v1", "church1", asRequest({ query: { classroomId: "cls1" } }), noResponse) as Customization[];

    assert.strictEqual(ranAnon, true);
    assertCalledWith(loadByVenueId, "church1", "v1");
    assert.deepStrictEqual(result.map(c => c.id), ["all", "mine"]);
  });
});
