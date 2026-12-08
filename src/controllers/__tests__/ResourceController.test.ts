import "reflect-metadata";
import { describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import { callArgs } from "../../__tests__/assertHelpers";
import { asRepositories, setActionWrapper } from "./controllerTestUtils";

const FileStorageHelper = { move: mock.fn(async (..._args: unknown[]) => {}) };
mock.module("../LessonsBaseController", { exports: { LessonsBaseController: class { repositories: unknown; json(obj: unknown, status?: number) { return { obj, status: status ?? 200 }; } } } });
mock.module("@churchapps/apihelper", { exports: { FileStorageHelper, ArrayHelper: { getIds: (items: { fileId?: string }[]) => items.map(i => i.fileId).filter(Boolean) } } });
mock.module("../../helpers", { exports: { Environment: { contentRoot: "https://content.example" }, FilesHelper: {}, ZipHelper: {} } });

const { ResourceController } = await import("../ResourceController");

type MoveFiles = (churchId: string, resourceId: string, oldType: string, oldId: string, newType: string, newId: string) => Promise<void>;

describe("ResourceController.moveFiles", () => {
  it("moves each lesson file as public so its public content URL keeps working", async () => {
    const controller = new ResourceController();
    setActionWrapper(controller, { churchId: "c1", checkAccess: () => true });
    const save = mock.fn(async (f: unknown) => f);
    controller.repositories = asRepositories({
      asset: { loadByResourceId: mock.fn(async () => [{ fileId: "f1" }]) },
      variant: { loadByResourceId: mock.fn(async () => [{ fileId: "f2" }]) },
      file: { loadByIds: mock.fn(async () => [{ id: "f1", fileName: "deck.pptx" }, { id: "f2", fileName: "notes.docx" }]), save }
    });

    await (controller as unknown as { moveFiles: MoveFiles }).moveFiles("c1", "r1", "lesson", "l1", "lesson", "l2");

    assert.deepStrictEqual(callArgs(FileStorageHelper.move), [
      ["files/lesson/l1/r1/deck.pptx", "files/lesson/l2/r1/deck.pptx", { public: true }],
      ["files/lesson/l1/r1/notes.docx", "files/lesson/l2/r1/notes.docx", { public: true }]
    ]);
    assert.strictEqual(save.mock.callCount(), 2);
  });
});
