import "reflect-metadata";
import { describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import { asRepositories, asRequest, noResponse, setActionWrapperAnon } from "./controllerTestUtils";

mock.module("../LessonsBaseController", { exports: { LessonsBaseController: class { repositories: unknown; } } });

const { SearchController } = await import("../SearchController");

describe("SearchController.export", () => {
  const load = async () => {
    const controller = new SearchController();
    setActionWrapperAnon(controller);
    controller.repositories = asRepositories({
      program: { loadPublicAll: async () => [{ id: "p1", name: "Kids", slug: "kids" }] },
      study: { loadPublicAll: async () => [{ id: "s1", programId: "p1", name: "Parables", slug: "parables" }, { id: "s2", programId: "hidden", name: "Orphan", slug: "orphan" }] },
      studyCategory: { loadPublicByProgram: async () => [] },
      lesson: { loadPublicByStudyId: async (id: string) => [{ id: "l-" + id, name: "Lesson", slug: "lesson", verse: "Luke 15:11-32", bottomLine: "God welcomes us home." }] }
    });
    return await controller.export(asRequest() as never, noResponse) as { id: string; programSlug: string; verse?: string; bottomLine?: string }[];
  };

  it("leaves out studies and lessons whose program is not public", async () => {
    const docs = await load();
    assert.deepEqual(docs.map(d => d.id), ["program-p1", "study-s1", "lesson-l-s1"]);
    assert.ok(docs.every(d => d.programSlug));
  });

  it("includes each lesson's verse and bottom line", async () => {
    const lesson = (await load()).find(d => d.id === "lesson-l-s1");
    assert.equal(lesson.verse, "Luke 15:11-32");
    assert.equal(lesson.bottomLine, "God welcomes us home.");
  });
});
