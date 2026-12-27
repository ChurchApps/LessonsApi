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
      studyCategory: { loadPublicAll: async () => [] },
      lesson: { loadPublicAll: async () => ["s1", "s2"].map(studyId => ({ id: "l-" + studyId, studyId, name: "Lesson", slug: "lesson", verse: "Luke 15:11-32", bottomLine: "God welcomes us home." })) }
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

  // Production: p50 3.6 s, one storage call per program plus one per study (about 210).
  it("reads each table once and keeps every lesson and category with its own study, in order", async () => {
    const programs = [{ id: "p1", name: "Kids" }, { id: "p2", name: "Youth" }];
    const studies = [{ id: "s1", programId: "p1", name: "A" }, { id: "s2", programId: "p2", name: "B" }, { id: "s3", programId: "p1", name: "C" }];
    // Rows arrive sorted across all studies and programs, so they are interleaved.
    const lessons = [{ id: "l1", studyId: "s2" }, { id: "l2", studyId: "s1" }, { id: "l3", studyId: "s2" }, { id: "l4", studyId: "gone" }, { id: "l5", studyId: "s1" }];
    const categories = [{ studyId: "s2", programId: "p2", categoryName: "Hope" }, { studyId: "s1", programId: "p1", categoryName: "Faith" }, { studyId: "s1", programId: "hidden", categoryName: "No" }, { studyId: "s1", programId: "p1", categoryName: "Love" }];
    let reads = 0;
    const read = <T>(rows: T) => async () => { reads++; return rows; };
    const controller = new SearchController();
    setActionWrapperAnon(controller);
    controller.repositories = asRepositories({
      program: { loadPublicAll: read(programs) },
      study: { loadPublicAll: read(studies) },
      studyCategory: { loadPublicAll: read(categories), loadPublicByProgram: async (id: string) => { reads++; return categories.filter(c => c.programId === id); } },
      lesson: { loadPublicAll: read(lessons), loadPublicByStudyId: async (id: string) => { reads++; return lessons.filter(l => l.studyId === id); } }
    });
    const docs = await controller.export(asRequest() as never, noResponse) as { id: string; categories: string; programName: string }[];
    assert.deepEqual(docs.map(d => [d.id, d.programName, d.categories]), [
      ["program-p1", "Kids", ""],
      ["program-p2", "Youth", ""],
      ["study-s1", "Kids", "Faith, Love"],
      ["study-s2", "Youth", "Hope"],
      ["study-s3", "Kids", ""],
      ["lesson-l2", "Kids", "Faith, Love"],
      ["lesson-l5", "Kids", "Faith, Love"],
      ["lesson-l1", "Youth", "Hope"],
      ["lesson-l3", "Youth", "Hope"]
    ]);
    assert.equal(reads, 4);
  });
});
