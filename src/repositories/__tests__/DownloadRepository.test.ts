import { describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import type { Download } from "../../models";
import { assertContainsEqual, assertCalledWithMatching } from "../../__tests__/assertHelpers";

const mockedGetDb = mock.fn<() => unknown>();
mock.module("../../db", { exports: { getDb: mockedGetDb } });
mock.module("../../helpers", { exports: { UniqueIdHelper: { shortId: () => "dl_gen", isMissing: (id?: string) => !id } } });

const { DownloadRepository } = await import("../DownloadRepository");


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

describe("DownloadRepository.save", () => {
  it("creates with a generated id and churchId", async () => {
    const values = mock.fn(() => ({ execute: () => Promise.resolve() }));
    mockedGetDb.mock.mockImplementation(() => ({ insertInto: () => ({ values }) }));

    const download = await new DownloadRepository().save({ churchId: "c1", lessonId: "l1", userId: "u1" } as Download);

    assert.strictEqual(download.id, "dl_gen");
    assertCalledWithMatching(values, { id: "dl_gen", churchId: "c1", lessonId: "l1", userId: "u1" });
  });

  it("updates scoped to id and churchId", async () => {
    const wheres: unknown[][] = [];
    const chain: QueryChain = { where: (...args: unknown[]) => { wheres.push(args); return chain; }, execute: () => Promise.resolve() };
    const set = mock.fn(() => chain);
    mockedGetDb.mock.mockImplementation(() => ({ updateTable: () => ({ set }) }));

    await new DownloadRepository().save({ id: "d1", churchId: "c1", lessonId: "l1", userId: "u1" } as Download);

    // expect.not.objectContaining({ churchId: expect.anything() }): some call's single argument has no non-null churchId.
    assert.ok(set.mock.calls.some(c => c.arguments.length === 1 && (c.arguments[0] as { churchId?: unknown }).churchId == null), "update must not set churchId");
    assertContainsEqual(wheres, ["id", "=", "d1"]);
    assertContainsEqual(wheres, ["churchId", "=", "c1"]);
  });
});

describe("DownloadRepository.delete", () => {
  it("deletes scoped to id and churchId", async () => {
    const wheres: unknown[][] = [];
    const chain: QueryChain = { where: (...args: unknown[]) => { wheres.push(args); return chain; }, execute: () => Promise.resolve([]) };
    mockedGetDb.mock.mockImplementation(() => ({ deleteFrom: () => chain }));

    await new DownloadRepository().delete("c1", "d1");

    assertContainsEqual(wheres, ["id", "=", "d1"]);
    assertContainsEqual(wheres, ["churchId", "=", "c1"]);
  });
});
