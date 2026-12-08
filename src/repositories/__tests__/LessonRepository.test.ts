import { describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import type { Lesson } from "../../models";
import { assertContainsEqual, assertCalledWithMatching } from "../../__tests__/assertHelpers";

const mockedGetDb = mock.fn<() => unknown>();
mock.module("../../db", { exports: { getDb: mockedGetDb } });
mock.module("../../helpers", { exports: { UniqueIdHelper: { shortId: () => "lesson_gen", isMissing: (id?: string) => !id } } });

const { LessonRepository } = await import("../LessonRepository");


// The slice of Kysely's query builder these mocks stand in for.
interface QueryChain {
  where?: (...args: unknown[]) => QueryChain;
  selectAll?: () => QueryChain;
  select?: () => QueryChain;
  orderBy?: () => QueryChain;
  limit?: () => QueryChain;
  unionAll?: () => QueryChain;
  execute?: () => Promise<unknown>;
}

describe("LessonRepository.save", () => {
  it("creates with a generated id and churchId", async () => {
    const values = mock.fn(() => ({ execute: () => Promise.resolve() }));
    mockedGetDb.mock.mockImplementation(() => ({ insertInto: () => ({ values }) }));

    const lesson = await new LessonRepository().save({ churchId: "c1", studyId: "st1", name: "Creation" } as Lesson);

    assert.strictEqual(lesson.id, "lesson_gen");
    assertCalledWithMatching(values, { id: "lesson_gen", churchId: "c1", studyId: "st1" });
  });

  it("updates scoped to id and churchId", async () => {
    const wheres: unknown[][] = [];
    const chain: QueryChain = { where: (...args: unknown[]) => { wheres.push(args); return chain; }, execute: () => Promise.resolve() };
    const set = mock.fn(() => chain);
    mockedGetDb.mock.mockImplementation(() => ({ updateTable: () => ({ set }) }));

    await new LessonRepository().save({ id: "l1", churchId: "c1", name: "Creation" } as Lesson);

    assertContainsEqual(wheres, ["id", "=", "l1"]);
    assertContainsEqual(wheres, ["churchId", "=", "c1"]);
  });

  it("creates with parent take-home fields", async () => {
    const values = mock.fn(() => ({ execute: () => Promise.resolve() }));
    mockedGetDb.mock.mockImplementation(() => ({ insertInto: () => ({ values }) }));

    const takeHome = { bottomLine: "God keeps His promises.", verse: "Genesis 9:13", parentQuestion: "What promise did God keep?", parentNote: "Pray together." };
    await new LessonRepository().save({ churchId: "c1", studyId: "st1", name: "Creation", ...takeHome } as Lesson);

    assertCalledWithMatching(values, takeHome);
  });

  it("updates parent take-home fields", async () => {
    const chain: QueryChain = { where: () => chain, execute: () => Promise.resolve() };
    const set = mock.fn(() => chain);
    mockedGetDb.mock.mockImplementation(() => ({ updateTable: () => ({ set }) }));

    const takeHome = { bottomLine: "God keeps His promises.", verse: "Genesis 9:13", parentQuestion: "What promise did God keep?", parentNote: "Pray together." };
    await new LessonRepository().save({ id: "l1", churchId: "c1", ...takeHome } as Lesson);

    assertCalledWithMatching(set, takeHome);
  });
});

describe("LessonRepository.loadPublicByIds", () => {
  it("returns selectAll rows including take-home fields", async () => {
    const rows = [{ id: "l1", bottomLine: "God keeps His promises.", verse: "Gen 9:13", parentQuestion: "Q?", parentNote: "N" }];
    mockedGetDb.mock.mockImplementation(() => ({ selectFrom: () => ({ selectAll: () => ({ where: () => ({ where: () => ({ execute: () => Promise.resolve(rows) }) }) }) }) }));

    assert.deepStrictEqual(await new LessonRepository().loadPublicByIds(["l1"]), rows);
  });

  it("returns [] without querying when the id list is empty", async () => {
    mockedGetDb.mock.mockImplementation(() => { throw new Error("should not query"); });
    assert.deepStrictEqual(await new LessonRepository().loadPublicByIds([]), []);
  });
});
