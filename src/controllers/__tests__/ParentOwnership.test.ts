import "reflect-metadata";
import { describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import type express from "express";
import type { LessonsBaseController } from "../LessonsBaseController";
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
mock.module("@churchapps/apihelper", {
  exports: {
    ArrayHelper: {},
    EnvironmentBase: class {},
    AwsHelper: {},
    FileStorageHelper: { store: mock.fn(async () => {}), remove: mock.fn(async () => {}) }
  }
});
mock.module("../../helpers", {
  exports: {
    Environment: { contentRoot: "" },
    FilesHelper: {},
    DurationHelper: {},
    UniqueIdHelper: {},
    FileStorageHelper: {},
    ZipHelper: { setBundlePendingResource: mock.fn(async () => {}), setBundlePending: mock.fn(async () => {}) }
  }
});
mock.module("../../helpers/LessonFeedHelper", { exports: { LessonFeedHelper: {} } });
mock.module("../../helpers/LibraryHelper", { exports: { LibraryHelper: {} } });
mock.module("../../helpers/VimeoHelper", { exports: { VimeoHelper: {} } });
mock.module("../../helpers/TranscodeHelper", { exports: { TranscodeHelper: { createWebms: mock.fn(async () => {}) } } });
mock.module("../../helpers/Permissions", { exports: { Permissions: { lessons: { edit: "lessons.edit" }, schedules: { edit: "schedules.edit" } } } });

const { ActionController } = await import("../ActionController");
const { AssetController } = await import("../AssetController");
const { LessonController } = await import("../LessonController");
const { StudyController } = await import("../StudyController");
const { RoleController } = await import("../RoleController");
const { ResourceController } = await import("../ResourceController");
const { ScheduleController } = await import("../ScheduleController");
const { SectionController } = await import("../SectionController");
const { VariantController } = await import("../VariantController");
const { VenueController } = await import("../VenueController");


// Every controller under test saves an array of child records.
type SavingController = LessonsBaseController & { save: (req: express.Request, res: express.Response) => Promise<unknown> };
type SaveRepoName = "action" | "role" | "section" | "venue" | "lesson" | "study" | "asset" | "resource" | "variant" | "schedule";

const au = { churchId: "c1", checkAccess: () => true };

// c1 owns program p1, study st1, lesson l1, venue v1, section s1, role r1, resource res1, bundle b1, classroom cl1; everything ending in "Other" belongs to c2.
function makeRepos() {
  const save = mock.fn(async <T>(x: T) => x);
  return {
    program: { load: mock.fn(async (churchId: string, id: string) => (churchId === "c1" && id === "p1" ? { id, churchId } : undefined)) },
    study: { load: mock.fn(async (churchId: string, id: string) => (churchId === "c1" && id === "st1" ? { id, churchId } : undefined)), save },
    lesson: { load: mock.fn(async (churchId: string, id: string) => (churchId === "c1" && id === "l1" ? { id, churchId } : undefined)), save },
    resource: { load: mock.fn(async (churchId: string, id: string) => (churchId === "c1" && id === "res1" ? { id, churchId } : undefined)), save },
    bundle: { load: mock.fn(async (churchId: string, id: string) => (churchId === "c1" && id === "b1" ? { id, churchId } : undefined)) },
    asset: { save },
    variant: { save },
    classroom: { load: mock.fn(async (id: string) => (id === "cl1" ? { id, churchId: "c1" } : id === "clOther" ? { id, churchId: "c2" } : undefined)) },
    schedule: { save },
    venue: { load: mock.fn(async (churchId: string, id: string) => (churchId === "c1" && id === "v1" ? { id, churchId } : undefined)), save },
    section: { load: mock.fn(async (id: string) => (id === "s1" ? { id, churchId: "c1" } : id === "sOther" ? { id, churchId: "c2" } : undefined)), save },
    role: { load: mock.fn(async (id: string) => (id === "r1" ? { id, churchId: "c1" } : id === "rOther" ? { id, churchId: "c2" } : undefined)), save },
    action: { save }
  };
}

function make<T extends SavingController>(Ctor: new () => T, repos: RepoMocks): T {
  const controller = new Ctor();
  setActionWrapper(controller, au);
  controller.repositories = asRepositories(repos);
  return controller;
}

const cases: [string, new () => SavingController, SaveRepoName, Record<string, string>, Record<string, string>][] = [
  ["action under another church's role", ActionController, "action", { roleId: "rOther", lessonId: "l1" }, { roleId: "r1", lessonId: "l1" }],
  ["action under another church's lesson", ActionController, "action", { roleId: "r1", lessonId: "lOther" }, { roleId: "r1", lessonId: "l1" }],
  ["role under another church's section", RoleController, "role", { sectionId: "sOther", lessonId: "l1" }, { sectionId: "s1", lessonId: "l1" }],
  ["role under another church's lesson", RoleController, "role", { sectionId: "s1", lessonId: "lOther" }, { sectionId: "s1", lessonId: "l1" }],
  ["section under another church's venue", SectionController, "section", { venueId: "vOther", lessonId: "l1" }, { venueId: "v1", lessonId: "l1" }],
  ["section under another church's lesson", SectionController, "section", { venueId: "v1", lessonId: "lOther" }, { venueId: "v1", lessonId: "l1" }],
  ["venue under another church's lesson", VenueController, "venue", { lessonId: "lOther" }, { lessonId: "l1" }],
  ["lesson under another church's study", LessonController, "lesson", { studyId: "stOther" }, { studyId: "st1" }],
  ["study under another church's program", StudyController, "study", { programId: "pOther" }, { programId: "p1" }],
  ["asset under another church's resource", AssetController, "asset", { resourceId: "resOther" }, { resourceId: "res1" }],
  ["resource in another church's bundle", ResourceController, "resource", { bundleId: "bOther" }, { bundleId: "b1" }],
  ["variant under another church's resource", VariantController, "variant", { resourceId: "resOther" }, { resourceId: "res1" }],
  ["schedule for another church's classroom", ScheduleController, "schedule", { classroomId: "clOther", venueId: "vOther" }, { classroomId: "cl1", venueId: "vOther" }]
];

describe("lesson children must hang off the caller's own parents", () => {
  for (const [name, Ctor, repoName, foreign] of cases) {
    it(`refuses a save of an ${name}`, async () => {
      const repos = makeRepos();
      const res = await make(Ctor, repos).save(asRequest({ body: [{ ...foreign }] }), noResponse) as JsonResult;
      assert.strictEqual(res.status, 404);
      assert.strictEqual(repos[repoName].save.mock.callCount(), 0);
    });
  }

  for (const [name, Ctor, repoName, , owned] of cases) {
    it(`still saves when the ${name} is replaced by an owned parent`, async () => {
      const repos = makeRepos();
      await make(Ctor, repos).save(asRequest({ body: [{ ...owned }] }), noResponse);
      assertCalledWithMatching(repos[repoName].save, { ...owned, churchId: "c1" });
    });
  }
});
