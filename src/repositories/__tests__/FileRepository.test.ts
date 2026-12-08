import { describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import { assertContainsEqual } from "../../__tests__/assertHelpers";

const mockedGetDb = mock.fn<() => unknown>();
mock.module("../../db", { exports: { getDb: mockedGetDb } });
mock.module("../../helpers", { exports: { UniqueIdHelper: { shortId: () => "file_gen", isMissing: (id?: string) => !id } } });

const { FileRepository } = await import("../FileRepository");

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

describe("FileRepository.cleanUp", () => {
  it("deletes unreferenced files only for the given churchId", async () => {
    const wheres: unknown[][] = [];
    const sub: QueryChain = { select: () => sub, where: () => sub, unionAll: () => sub };
    const chain: QueryChain = { where: (...args: unknown[]) => { wheres.push(args); return chain; }, execute: () => Promise.resolve([]) };
    mockedGetDb.mock.mockImplementation(() => ({ deleteFrom: () => chain, selectFrom: () => sub }));

    await new FileRepository().cleanUp("c1");

    assertContainsEqual(wheres, ["churchId", "=", "c1"]);
    assert.strictEqual(wheres.some((w: unknown[]) => w[0] === "id" && w[1] === "not in"), true);
  });
});
