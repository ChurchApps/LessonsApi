const getMigrations = jest.fn();
const migrateToLatest = jest.fn();

const executed: string[] = [];
let schemaRows: { tables: { t: string }[]; columns: { t: string; c: string }[] } = { tables: [], columns: [] };
jest.mock("kysely", () => ({
  Migrator: jest.fn().mockImplementation(() => ({ getMigrations, migrateToLatest })),
  sql: (strings: TemplateStringsArray, ...values: unknown[]) => ({
    execute: async () => {
      const text = strings.join("?");
      if (text.includes("information_schema.TABLES")) return { rows: schemaRows.tables };
      if (text.includes("information_schema.COLUMNS")) return { rows: schemaRows.columns };
      if (text.startsWith("INSERT")) executed.push(String(values[0]));
      return { rows: [] };
    }
  })
}));
jest.mock("../../db", () => ({ getDb: () => ({}) }));

import { MigrationRunner, planBaseline } from "../MigrationRunner";

const done = (name: string) => ({ name, executedAt: new Date("2026-09-14") });
const pending = (name: string) => ({ name, executedAt: undefined });

describe("MigrationRunner.run", () => {
  beforeEach(() => {
    getMigrations.mockReset();
    migrateToLatest.mockReset();
    executed.length = 0;
    schemaRows = { tables: [], columns: [] };
  });

  it("applies pending migrations and reports ok", async () => {
    getMigrations
      .mockResolvedValueOnce([done("2026-03-21_initial_schema"), pending("2026-10-01_new")])
      .mockResolvedValueOnce([done("2026-03-21_initial_schema"), done("2026-10-01_new")]);
    migrateToLatest.mockResolvedValue({ results: [{ migrationName: "2026-10-01_new", status: "Success" }] });
    const result = await MigrationRunner.run();
    expect(result).toMatchObject({ ok: true, applied: ["2026-10-01_new"], pending: [] });
  });

  it("reports the failed migration and is not ok", async () => {
    getMigrations.mockResolvedValue([done("2026-03-21_initial_schema"), pending("2026-10-01_bad")]);
    migrateToLatest.mockResolvedValue({ error: new Error("Duplicate column"), results: [{ migrationName: "2026-10-01_bad", status: "Error" }] });
    const result = await MigrationRunner.run();
    expect(result).toMatchObject({ ok: false, failed: "2026-10-01_bad", error: "Duplicate column" });
  });

  it("baselines a database with no history, then runs what is left", async () => {
    schemaRows = { tables: INITIAL.concat(["yearPlans", "yearPlanWeeks"]).map((t) => ({ t })), columns: [] };
    getMigrations
      .mockResolvedValueOnce([pending("2026-03-21_initial_schema"), pending("2026-08-19_year_plans"), pending("2026-08-20_parent_take_home")])
      .mockResolvedValueOnce([done("2026-03-21_initial_schema"), done("2026-08-19_year_plans"), done("2026-08-20_parent_take_home")]);
    migrateToLatest.mockResolvedValue({ results: [{ migrationName: "2026-08-20_parent_take_home", status: "Success" }] });
    const result = await MigrationRunner.run();
    expect(executed).toEqual(["2026-03-21_initial_schema", "2026-08-19_year_plans"]);
    expect(result).toMatchObject({ ok: true, baselined: ["2026-03-21_initial_schema", "2026-08-19_year_plans"], applied: ["2026-08-20_parent_take_home"] });
  });

  it("refuses a history-less database whose schema is half applied", async () => {
    schemaRows = { tables: INITIAL.map((t) => ({ t })), columns: [{ t: "lessons", c: "bottomLine" }] };
    getMigrations.mockResolvedValue([pending("2026-03-21_initial_schema"), pending("2026-08-19_year_plans"), pending("2026-08-20_parent_take_home")]);
    const result = await MigrationRunner.run();
    expect(result.ok).toBe(false);
    expect(executed).toEqual([]);
    expect(migrateToLatest).not.toHaveBeenCalled();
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
    expect(planBaseline(NAMES, tables, columns)).toEqual({ record: NAMES.slice(0, 4) });
  });

  it("baselines production, which lacks the add-on playlist tables, and leaves the new migration to create them", () => {
    const tables = new Set([...INITIAL.filter((t) => !t.startsWith("addOnPlaylist")), "yearPlans", "yearPlanWeeks"]);
    const columns = cols("lessons.bottomLine", "lessons.verse", "lessons.parentQuestion", "lessons.parentNote", "yearPlans.startMonth", "yearPlanWeeks.anchor");
    expect(planBaseline([...NAMES.slice(0, 4), "2026-12-06_add_on_playlist_tables"], tables, columns)).toEqual({ record: NAMES.slice(0, 4) });
  });

  it("records nothing for an empty database so everything runs", () => {
    expect(planBaseline(NAMES, new Set(), new Set())).toEqual({ record: [] });
  });

  it("stops at the first migration that is missing", () => {
    expect(planBaseline(NAMES, new Set(INITIAL), new Set())).toEqual({ record: ["2026-03-21_initial_schema"] });
  });

  it("refuses a partly present initial schema", () => {
    expect(planBaseline(NAMES, new Set(["lessons", "programs"]), new Set()).error).toMatch(/initial_schema is only partly applied.*missing: providers, studies/);
  });

  it("refuses a later migration present over a missing earlier one", () => {
    expect(planBaseline(NAMES, new Set(INITIAL), cols("yearPlans.startMonth", "yearPlanWeeks.anchor")).error).toMatch(/year_plan_anchors looks applied/);
  });
});
