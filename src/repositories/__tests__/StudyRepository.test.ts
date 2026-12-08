import { describe, it, afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import type { Study } from "../../models";
import { assertContainsEqual, assertCalledWithMatching } from "../../__tests__/assertHelpers";

const mockedGetDb = mock.fn<() => unknown>();
mock.module("../../db", { exports: { getDb: mockedGetDb } });
mock.module("../../helpers", { exports: { UniqueIdHelper: { shortId: () => "study_gen", isMissing: (id?: string) => !id } } });

const { StudyRepository } = await import("../StudyRepository");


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

describe("StudyRepository.save", () => {
  afterEach(() => mock.restoreAll());

  it("creates with a generated id and includes churchId", async () => {
    const values = mock.fn(() => ({ execute: () => Promise.resolve() }));
    mockedGetDb.mock.mockImplementation(() => ({ insertInto: () => ({ values }) }));

    const study = await new StudyRepository().save({ churchId: "c1", name: "Genesis" } as Study);

    assert.strictEqual(study.id, "study_gen");
    assertCalledWithMatching(values, { id: "study_gen", churchId: "c1", name: "Genesis" });
  });

  it("updates scoped to id and churchId", async () => {
    const wheres: unknown[][] = [];
    const chain: QueryChain = { where: (...args: unknown[]) => { wheres.push(args); return chain; }, execute: () => Promise.resolve() };
    const set = mock.fn(() => chain);
    mockedGetDb.mock.mockImplementation(() => ({ updateTable: () => ({ set }) }));

    await new StudyRepository().save({ id: "s1", churchId: "c1", name: "Genesis" } as Study);

    assertCalledWithMatching(set, { name: "Genesis" });
    assertContainsEqual(wheres, ["id", "=", "s1"]);
    assertContainsEqual(wheres, ["churchId", "=", "c1"]);
  });
});

describe("StudyRepository.delete", () => {
  it("deletes scoped to id and churchId", async () => {
    const wheres: unknown[][] = [];
    const chain: QueryChain = { where: (...args: unknown[]) => { wheres.push(args); return chain; }, execute: () => Promise.resolve([]) };
    mockedGetDb.mock.mockImplementation(() => ({ deleteFrom: () => chain }));

    await new StudyRepository().delete("c1", "s1");

    assertContainsEqual(wheres, ["id", "=", "s1"]);
    assertContainsEqual(wheres, ["churchId", "=", "c1"]);
  });
});

describe("StudyRepository id-list loads", () => {
  it("returns [] without querying when the id list is empty", async () => {
    mockedGetDb.mock.mockImplementation(() => { throw new Error("should not query"); });
    const repo = new StudyRepository();
    assert.deepStrictEqual(await repo.loadPublicByIds([]), []);
    assert.deepStrictEqual(await repo.loadPublicByProgramIds([]), []);
  });
});
