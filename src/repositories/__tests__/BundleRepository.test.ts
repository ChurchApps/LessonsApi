import { describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import { assertContainsEqual } from "../../__tests__/assertHelpers";

const mockedGetDb = mock.fn<() => unknown>();
mock.module("../../db", { exports: { getDb: mockedGetDb } });
mock.module("../../helpers", { exports: { UniqueIdHelper: { shortId: () => "bundle_gen", isMissing: (id?: string) => !id } } });

const { BundleRepository } = await import("../BundleRepository");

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

const pendingChain = (wheres: unknown[][]) => {
  const chain: QueryChain = {
    selectAll: () => chain,
    where: (...args: unknown[]) => { wheres.push(args); return chain; },
    limit: () => chain,
    execute: () => Promise.resolve([])
  };
  return chain;
};

describe("BundleRepository.loadPendingUpdate", () => {
  it("filters by churchId when provided", async () => {
    const wheres: unknown[][] = [];
    mockedGetDb.mock.mockImplementation(() => ({ selectFrom: () => pendingChain(wheres) }));

    await new BundleRepository().loadPendingUpdate(5, "c1");

    assertContainsEqual(wheres, ["pendingUpdate", "=", true]);
    assertContainsEqual(wheres, ["churchId", "=", "c1"]);
  });

  it("loads all churches when churchId is omitted", async () => {
    const wheres: unknown[][] = [];
    mockedGetDb.mock.mockImplementation(() => ({ selectFrom: () => pendingChain(wheres) }));

    await new BundleRepository().loadPendingUpdate(5);

    assertContainsEqual(wheres, ["pendingUpdate", "=", true]);
    assert.strictEqual(wheres.some((w: unknown[]) => w[0] === "churchId"), false);
  });
});
