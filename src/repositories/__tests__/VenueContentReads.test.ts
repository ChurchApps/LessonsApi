import { describe, it, afterEach, mock } from "node:test";
import { assertContainsEqual } from "../../__tests__/assertHelpers";

const mockedGetDb = mock.fn<() => unknown>();
mock.module("../../db", { exports: { getDb: mockedGetDb } });
mock.module("../../helpers", { exports: { UniqueIdHelper: { shortId: () => "gen", isMissing: (id?: string) => !id } } });

const { RoleRepository } = await import("../RoleRepository");
const { ActionRepository } = await import("../ActionRepository");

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

const selectChain = (wheres: unknown[][]) => {
  const chain: QueryChain = {
    selectAll: () => chain,
    where: (...args: unknown[]) => { wheres.push(args); return chain; },
    orderBy: () => chain,
    execute: () => Promise.resolve([])
  };
  return chain;
};

describe("venue content reads scope by churchId", () => {
  afterEach(() => mock.restoreAll());

  it("loadBySectionId filters on churchId and sectionId", async () => {
    const wheres: unknown[][] = [];
    mockedGetDb.mock.mockImplementation(() => ({ selectFrom: () => selectChain(wheres) }));

    await new RoleRepository().loadBySectionId("c1", "sec1");

    assertContainsEqual(wheres, ["churchId", "=", "c1"]);
    assertContainsEqual(wheres, ["sectionId", "=", "sec1"]);
  });

  it("loadByRoleId filters on churchId and roleId", async () => {
    const wheres: unknown[][] = [];
    mockedGetDb.mock.mockImplementation(() => ({ selectFrom: () => selectChain(wheres) }));

    await new ActionRepository().loadByRoleId("c1", "r1");

    assertContainsEqual(wheres, ["churchId", "=", "c1"]);
    assertContainsEqual(wheres, ["roleId", "=", "r1"]);
  });
});
