import "reflect-metadata";
import { describe, it, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";
import type { File } from "../../models";
import { assertCalledWith, callArgs } from "../../__tests__/assertHelpers";
import { asRepositories, asRequest, JsonResult, noResponse, RepoMocks, setActionWrapper, TestUser } from "./controllerTestUtils";

const AwsHelper = { S3PresignedUrl: mock.fn(async (..._args: unknown[]) => ({ url: "presigned" })) };
const FileStorageHelper = { list: mock.fn(async (_prefix: string): Promise<string[]> => []), remove: mock.fn((..._args: unknown[]) => {}), store: mock.fn((..._args: unknown[]) => {}) };
mock.module("../LessonsBaseController", {
  exports: {
    LessonsBaseController: class {
      repositories: unknown;
      json(obj: unknown, status?: number) { return { obj, status: status ?? 200 }; }
    }
  }
});
mock.module("@churchapps/apihelper", { exports: { AwsHelper, FileStorageHelper } });
const Environment = { fileStore: "disk", contentRoot: "" };
mock.module("../../helpers", { exports: { Environment } });

const { FileController } = await import("../FileController");

// Like jest's mockReset(): forget the calls and go back to the mock's original implementation.
const reset = (fn: { mock: { resetCalls(): void; restore(): void } }) => { fn.mock.resetCalls(); fn.mock.restore(); };

// getCleanup answers 401 through json() or with the removed storage paths.
type CleanupResult = Partial<JsonResult> & { paths?: string[] };

function makeController(au: TestUser) {
  const controller = new FileController();
  setActionWrapper(controller, au);
  return controller;
}

describe("FileController.getCleanup", () => {
  beforeEach(() => {
    reset(FileStorageHelper.list);
    FileStorageHelper.list.mock.mockImplementation(async () => []);
    reset(FileStorageHelper.remove);
  });

  it("rejects users without lessons-edit permission", async () => {
    const controller = makeController({ churchId: "c1", checkAccess: () => false });
    const fileRepo = { cleanUp: mock.fn(), loadForChurch: mock.fn() };
    controller.repositories = asRepositories({ file: fileRepo });

    const res = await controller.getCleanup(asRequest(), noResponse) as JsonResult;

    assert.strictEqual(res.status, 401);
    assert.strictEqual(fileRepo.cleanUp.mock.callCount(), 0);
    assert.strictEqual(fileRepo.loadForChurch.mock.callCount(), 0);
  });

  it("awaits cleanUp and removes orphans for permitted users", async () => {
    const controller = makeController({ churchId: "c1", checkAccess: () => true });
    const cleanUp = mock.fn(async () => {});
    const loadForChurch = mock.fn(async () => []);
    controller.repositories = asRepositories({ file: { cleanUp, loadForChurch } });

    const res = await controller.getCleanup(asRequest(), noResponse) as CleanupResult;

    assertCalledWith(cleanUp, "c1");
    assert.deepStrictEqual(res.paths, []);
  });

  it("does not clean another church's files or storage objects", async () => {
    FileStorageHelper.list.mock.mockImplementation(async (prefix: string) => {
      if (prefix === "files/") return ["files/other/secret.pdf", "files/lesson/abc/keep.pdf", "files/lesson/abc/orphan.pdf"];
      if (prefix === "files/lesson/abc/") return ["files/lesson/abc/keep.pdf", "files/lesson/abc/orphan.pdf"];
      return [];
    });

    const controller = makeController({ churchId: "c1", checkAccess: () => true });
    const cleanUp = mock.fn(async () => {});
    const loadAll = mock.fn(async () => { throw new Error("must not load all churches"); });
    const ownFiles = [{ id: "f1", churchId: "c1", contentPath: "https://cdn/content/files/lesson/abc/keep.pdf" }];
    const loadForChurch = mock.fn(async (churchId: string) => {
      assert.strictEqual(churchId, "c1");
      return ownFiles;
    });
    const lessonLoad = mock.fn(async (churchId: string, id: string) => (churchId === "c1" && id === "abc" ? { id: "abc", churchId: "c1" } : undefined));
    controller.repositories = asRepositories({ file: { cleanUp, loadForChurch, loadAll }, lesson: { load: lessonLoad } });

    const res = await controller.getCleanup(asRequest(), noResponse) as CleanupResult;

    assertCalledWith(cleanUp, "c1");
    assert.strictEqual(cleanUp.mock.callCount(), 1);
    assert.strictEqual(loadAll.mock.callCount(), 0);
    assert.ok(!callArgs(FileStorageHelper.list).some(a => a.length === 1 && a[0] === "files/"));
    assert.ok(!callArgs(FileStorageHelper.remove).some(a => a.length === 1 && a[0] === "files/other/secret.pdf"));
    assertCalledWith(FileStorageHelper.remove, "files/lesson/abc/orphan.pdf");
    assert.deepStrictEqual(res.paths, ["files/lesson/abc/orphan.pdf"]);
  });
});

describe("FileController content ownership", () => {
  const otherChurchAddOn = { id: "victimAddOn", churchId: "c2" };
  const ownAddOn = { id: "ownAddOn", churchId: "c1" };
  const repos = (extra: RepoMocks = {}) => asRepositories({
    addOn: { load: mock.fn(async (id: string) => [otherChurchAddOn, ownAddOn].find((a) => a.id === id)) },
    lesson: { load: mock.fn(async () => undefined) },
    study: { load: mock.fn(async () => undefined) },
    program: { load: mock.fn(async () => undefined) },
    ...extra
  });

  beforeEach(() => {
    reset(FileStorageHelper.list);
    FileStorageHelper.list.mock.mockImplementation(async () => []);
    reset(FileStorageHelper.remove);
    reset(FileStorageHelper.store);
    AwsHelper.S3PresignedUrl.mock.resetCalls();
  });

  it("cleanup never lists or removes storage under content owned by another church", async () => {
    FileStorageHelper.list.mock.mockImplementation(async (prefix: string) => {
      if (prefix === "files/addOn/victimAddOn/") return ["files/addOn/victimAddOn/x.png", "files/addOn/victimAddOn/res1/video.mp4"];
      return [];
    });
    const controller = makeController({ churchId: "c1", checkAccess: () => true });
    const ownFiles = [{ id: "f1", churchId: "c1", contentPath: "https://cdn/content/files/addOn/victimAddOn/x.png" }];
    controller.repositories = repos({ file: { cleanUp: mock.fn(), loadForChurch: mock.fn(async () => ownFiles) } });

    const res = await controller.getCleanup(asRequest(), noResponse) as CleanupResult;

    assert.ok(!callArgs(FileStorageHelper.list).some(a => a.length === 1 && a[0] === "files/addOn/victimAddOn/"));
    assert.strictEqual(FileStorageHelper.remove.mock.callCount(), 0);
    assert.deepStrictEqual(res.paths, []);
  });

  it("cleanup still removes orphans under a resource folder the church uploaded to", async () => {
    FileStorageHelper.list.mock.mockImplementation(async (prefix: string) => {
      if (prefix === "files/lesson/l1/r1/") return ["files/lesson/l1/r1/keep.mp4", "files/lesson/l1/r1/orphan.mp4"];
      return [];
    });
    const controller = makeController({ churchId: "c1", checkAccess: () => true });
    const ownFiles = [{ id: "f1", churchId: "c1", contentPath: "https://cdn/content/files/lesson/l1/r1/keep.mp4" }];
    controller.repositories = repos({ file: { cleanUp: mock.fn(), loadForChurch: mock.fn(async () => ownFiles) } });

    const res = await controller.getCleanup(asRequest(), noResponse) as CleanupResult;

    assert.deepStrictEqual(res.paths, ["files/lesson/l1/r1/orphan.mp4"]);
  });

  it("refuses to save a file into another church's add-on folder", async () => {
    const controller = makeController({ churchId: "c1", checkAccess: () => true });
    const save = mock.fn(async (f: File) => f);
    controller.repositories = repos({ file: { save } });

    const res = await controller.save(asRequest({ body: [{ contentType: "addOn", contentId: "victimAddOn", fileName: "x.png", fileType: "image/png", fileContents: "data:image/png;base64,AAAA" }] }), noResponse) as JsonResult;

    assert.strictEqual(res.status, 401);
    assert.strictEqual(FileStorageHelper.store.mock.callCount(), 0);
    assert.strictEqual(save.mock.callCount(), 0);
  });

  it("saves a file into the church's own add-on folder", async () => {
    const controller = makeController({ churchId: "c1", checkAccess: () => true });
    const save = mock.fn(async (f: File) => f);
    controller.repositories = repos({ file: { save } });

    const res = await controller.save(asRequest({ body: [{ contentType: "addOn", contentId: "ownAddOn", fileName: "x.png", fileType: "image/png", fileContents: "data:image/png;base64,AAAA" }] }), noResponse) as File[];

    assert.ok(callArgs(FileStorageHelper.store).some(a => a.length === 4 && a[0] === "/files/addOn/ownAddOn/x.png" && a[1] === "image/png" && Buffer.isBuffer(a[2])));
    assert.strictEqual(res[0].churchId, "c1");
  });

  it("replacing a file only removes the old object from the folder being saved to", async () => {
    const controller = makeController({ churchId: "c1", checkAccess: () => true });
    const existing = { id: "f1", churchId: "c1", contentPath: "https://cdn/content/files/addOn/victimAddOn/logo.png?dt=1" };
    controller.repositories = repos({ file: { save: mock.fn(async (f: File) => f), load: mock.fn(async () => existing) } });

    await controller.save(asRequest({ body: [{ id: "f1", contentType: "addOn", contentId: "ownAddOn", fileName: "new.png", fileType: "image/png", fileContents: "data:image/png;base64,AAAA" }] }), noResponse);

    assert.strictEqual(FileStorageHelper.remove.mock.callCount(), 0);
    assert.ok(callArgs(FileStorageHelper.store).some(a => a.length === 4 && a[0] === "/files/addOn/ownAddOn/new.png" && a[1] === "image/png" && Buffer.isBuffer(a[2])));
  });

  it("replacing a file removes the church's old object in the same folder", async () => {
    const controller = makeController({ churchId: "c1", checkAccess: () => true });
    const existing = { id: "f1", churchId: "c1", contentPath: "https://cdn/content/files/addOn/ownAddOn/old.png?dt=1" };
    controller.repositories = repos({ file: { save: mock.fn(async (f: File) => f), load: mock.fn(async () => existing) } });

    await controller.save(asRequest({ body: [{ id: "f1", contentType: "addOn", contentId: "ownAddOn", fileName: "new.png", fileType: "image/png", fileContents: "data:image/png;base64,AAAA" }] }), noResponse);

    assertCalledWith(FileStorageHelper.remove, "/files/addOn/ownAddOn/old.png");
  });

  it("refuses an upload url for another church's add-on folder", async () => {
    const controller = makeController({ churchId: "c1", checkAccess: () => true });
    controller.repositories = repos();

    const res = await controller.getUploadUrManual("addOn", "victimAddOn", asRequest({ body: { fileName: "x.png" } }), noResponse) as JsonResult;

    assert.strictEqual(res.status, 401);
    assert.strictEqual(AwsHelper.S3PresignedUrl.mock.callCount(), 0);
  });
});

// Lesson files are served by public URL, so every write path asks apihelper for public-read (apihelper >= 1.2
// keeps non-media types such as .pptx private unless the caller opts in).
describe("FileController keeps lesson files public", () => {
  const PPTX = "application/vnd.openxmlformats-officedocument.presentationml.presentation";
  const repos = () => asRepositories({
    addOn: { load: mock.fn(async () => ({ id: "ownAddOn", churchId: "c1" })) },
    lesson: { load: mock.fn(async () => undefined) },
    study: { load: mock.fn(async () => undefined) },
    program: { load: mock.fn(async () => undefined) },
    resource: { load: mock.fn(async () => ({ id: "r1", bundleId: "b1" })) },
    bundle: { load: mock.fn(async () => ({ id: "b1", contentType: "lesson", contentId: "l1" })) },
    file: { save: mock.fn(async (f: File) => f) }
  });

  beforeEach(() => {
    reset(FileStorageHelper.store);
    AwsHelper.S3PresignedUrl.mock.resetCalls();
    Environment.fileStore = "S3";
  });

  it("presigns a resource upload (postUrl) as public", async () => {
    const controller = makeController({ churchId: "c1", checkAccess: () => true });
    controller.repositories = repos();
    try {
      await controller.getUploadUrl(asRequest({ body: { resourceId: "r1", fileName: "deck.pptx" } }), noResponse);
    } finally { Environment.fileStore = "disk"; }

    assert.deepStrictEqual(callArgs(AwsHelper.S3PresignedUrl), [["/files/lesson/l1/r1/deck.pptx", undefined, undefined, { public: true }]]);
  });

  it("presigns a content upload (postUrl/content) as public", async () => {
    const controller = makeController({ churchId: "c1", checkAccess: () => true });
    controller.repositories = repos();
    try {
      await controller.getUploadUrManual("addOn", "ownAddOn", asRequest({ body: { fileName: "notes.docx" } }), noResponse);
    } finally { Environment.fileStore = "disk"; }

    assert.deepStrictEqual(callArgs(AwsHelper.S3PresignedUrl), [["/files/addOn/ownAddOn/notes.docx", undefined, undefined, { public: true }]]);
  });

  it("stores a base64 upload as public", async () => {
    Environment.fileStore = "disk";
    const controller = makeController({ churchId: "c1", checkAccess: () => true });
    controller.repositories = repos();

    await controller.save(asRequest({ body: [{ resourceId: "r1", fileName: "deck.pptx", fileType: PPTX, fileContents: "data:" + PPTX + ";base64,AAAA" }] }), noResponse);

    const args = callArgs(FileStorageHelper.store);
    assert.strictEqual(args.length, 1);
    assert.strictEqual(args[0][0], "/files/lesson/l1/r1/deck.pptx");
    assert.strictEqual(args[0][1], PPTX);
    assert.deepStrictEqual(args[0][3], { public: true });
  });
});

describe("FileController.getAll", () => {
  it("only returns the caller's church files", async () => {
    const controller = makeController({ churchId: "c1", checkAccess: () => true });
    const loadForChurch = mock.fn(async () => [{ id: "f1" }]);
    controller.repositories = asRepositories({ file: { loadForChurch } });

    const result = await controller.getAll(asRequest(), noResponse);

    assertCalledWith(loadForChurch, "c1");
    assert.deepStrictEqual(result, [{ id: "f1" }]);
  });
});
