import { describe, it, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";
import { assertObjectContains } from "../../__tests__/assertHelpers";

type MigrationInfo = { name: string; executedAt: Date | undefined };
// Recreated before each test (Jest mockReset), so queued one-shot results never leak between tests.
let getMigrations = mock.fn(async (): Promise<MigrationInfo[]> => undefined);
let migrateToLatest = mock.fn(async (): Promise<unknown> => undefined);

const executed: string[] = [];
let schemaRows: { tables: { t: string }[]; columns: { t: string; c: string }[] } = { tables: [], columns: [] };
mock.module("kysely", {
  exports: {
    Migrator: class { getMigrations = () => getMigrations(); migrateToLatest = () => migrateToLatest(); },
    sql: (strings: TemplateStringsArray, ...values: unknown[]) => ({
      execute: async () => {
        const text = strings.join("?");
        if (text.includes("information_schema.TABLES")) return { rows: schemaRows.tables };
        if (text.includes("information_schema.COLUMNS")) return { rows: schemaRows.columns };
        if (text.startsWith("INSERT")) executed.push(String(values[0]));
        return { rows: [] };
      }
    })
  }
});
mock.module("../../db", { exports: { getDb: () => ({}) } });

const { MigrationRunner, planBaseline } = await import("../MigrationRunner");


// Queues getMigrations results for the next calls, in order (Jest mockResolvedValueOnce chains).
function migrationsOnce(...lists: MigrationInfo[][]) {
  const start = getMigrations.mock.callCount();
  lists.forEach((list, i) => getMigrations.mock.mockImplementationOnce(async () => list, start + i));
}

const done = (name: string) => ({ name, executedAt: new Date("2026-09-14") });
const pending = (name: string) => ({ name, executedAt: undefined });

describe("MigrationRunner.run", () => {
  beforeEach(() => {
    getMigrations = mock.fn(async (): Promise<MigrationInfo[]> => undefined);
    migrateToLatest = mock.fn(async (): Promise<unknown> => undefined);
    executed.length = 0;
    schemaRows = { tables: [], columns: [] };
  });

  it("applies pending migrations and reports ok", async () => {
    migrationsOnce([done("2026-03-21_initial_schema"), pending("2026-10-01_new")], [done("2026-03-21_initial_schema"), done("2026-10-01_new")]);
    migrateToLatest.mock.mockImplementation(async () => ({ results: [{ migrationName: "2026-10-01_new", status: "Success" }] }));
    const result = await MigrationRunner.run();
    assertObjectContains(result, { ok: true, applied: ["2026-10-01_new"], pending: [] });
  });

  it("reports the failed migration and is not ok", async () => {
    getMigrations.mock.mockImplementation(async () => ([done("2026-03-21_initial_schema"), pending("2026-10-01_bad")]));
    migrateToLatest.mock.mockImplementation(async () => ({ error: new Error("Duplicate column"), results: [{ migrationName: "2026-10-01_bad", status: "Error" }] }));
    const result = await MigrationRunner.run();
    assertObjectContains(result, { ok: false, failed: "2026-10-01_bad", error: "Duplicate column" });
  });

  it("baselines a database with no history, then runs what is left", async () => {
    schemaRows = { tables: INITIAL.concat(["yearPlans", "yearPlanWeeks"]).map((t) => ({ t })), columns: [] };
    migrationsOnce([pending("2026-03-21_initial_schema"), pending("2026-08-19_year_plans"), pending("2026-08-20_parent_take_home")], [done("2026-03-21_initial_schema"), done("2026-08-19_year_plans"), done("2026-08-20_parent_take_home")]);
    migrateToLatest.mock.mockImplementation(async () => ({ results: [{ migrationName: "2026-08-20_parent_take_home", status: "Success" }] }));
    const result = await MigrationRunner.run();
    assert.deepStrictEqual(executed, ["2026-03-21_initial_schema", "2026-08-19_year_plans"]);
    assertObjectContains(result, { ok: true, baselined: ["2026-03-21_initial_schema", "2026-08-19_year_plans"], applied: ["2026-08-20_parent_take_home"] });
  });

  it("refuses a history-less database whose schema is half applied", async () => {
    schemaRows = { tables: INITIAL.map((t) => ({ t })), columns: [{ t: "lessons", c: "bottomLine" }] };
    getMigrations.mock.mockImplementation(async () => ([pending("2026-03-21_initial_schema"), pending("2026-08-19_year_plans"), pending("2026-08-20_parent_take_home")]));
    const result = await MigrationRunner.run();
    assert.strictEqual(result.ok, false);
    assert.deepStrictEqual(executed, []);
    assert.strictEqual(migrateToLatest.mock.callCount(), 0);
  });
});

const INITIAL = [
  "providers", "programs", "studies", "studyCategories", "lessons", "venues", "sections", "roles", "actions", "files", "bundles", "resources", "variants", "assets", "externalProviders", "externalVideos", "classrooms", "customizations", "schedules", "downloads", "addOns", "addOnPlaylists", "addOnPlaylistItems", "ipDetails"
];
const NAMES = ["2026-03-21_initial_schema", "2026-08-19_year_plans", "2026-08-20_parent_take_home", "2026-09-13_year_plan_anchors", "2026-12-01_future"];
const cols = (...c: string[]) => new Set(c);

describe("planBaseline", () => {
  it("records every migration whose schema is in place", () => {
    const tables = new Set([...INITIAL, "yearPlans", "yearPlanWeeks"]);
    const columns = cols("lessons.bottomLine", "lessons.verse", "lessons.parentQuestion", "lessons.parentNote", "yearPlans.startMonth", "yearPlanWeeks.anchor");
    assert.deepStrictEqual(planBaseline(NAMES, tables, columns), { record: NAMES.slice(0, 4) });
  });

  it("baselines production, which lacks the add-on playlist tables, and leaves the new migration to create them", () => {
    const tables = new Set([...INITIAL.filter((t) => !t.startsWith("addOnPlaylist")), "yearPlans", "yearPlanWeeks"]);
    const columns = cols("lessons.bottomLine", "lessons.verse", "lessons.parentQuestion", "lessons.parentNote", "yearPlans.startMonth", "yearPlanWeeks.anchor");
    assert.deepStrictEqual(planBaseline([...NAMES.slice(0, 4), "2026-12-06_add_on_playlist_tables"], tables, columns), { record: NAMES.slice(0, 4) });
  });

  it("records nothing for an empty database so everything runs", () => {
    assert.deepStrictEqual(planBaseline(NAMES, new Set(), new Set()), { record: [] });
  });

  it("stops at the first migration that is missing", () => {
    assert.deepStrictEqual(planBaseline(NAMES, new Set(INITIAL), new Set()), { record: ["2026-03-21_initial_schema"] });
  });

  it("refuses a partly present initial schema", () => {
    assert.match(planBaseline(NAMES, new Set(["lessons", "programs"]), new Set()).error, /initial_schema is only partly applied.*missing: providers, studies/);
  });

  it("refuses a later migration present over a missing earlier one", () => {
    assert.match(planBaseline(NAMES, new Set(INITIAL), cols("yearPlans.startMonth", "yearPlanWeeks.anchor")).error, /year_plan_anchors looks applied/);
  });
});
