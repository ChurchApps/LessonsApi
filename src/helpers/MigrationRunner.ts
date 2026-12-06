import * as fs from "fs";
import * as path from "path";
import { pathToFileURL } from "url";
import { Migrator, sql, type Kysely, type Migration, type MigrationProvider } from "kysely";
import { getDb } from "../db";

export interface MigrationStatus {
  applied: number;
  pending: string[];
  /** kysely_migration is empty although migrations exist - nothing may run. */
  noHistory: boolean;
}

export interface MigrateResult {
  ok: boolean;
  /** Migrations recorded as already applied because their schema was found in place. */
  baselined?: string[];
  applied: string[];
  pending: string[];
  failed?: string;
  error?: string;
}

/**
 * What each migration that predates kysely_migration history leaves in the schema.
 * Production was built before history was recorded, so a database with no history is
 * baselined from these: every migration whose tables and columns are all present is
 * recorded as applied. Migrations added after history existed never need an entry.
 */
const SCHEMA_MARKERS: Record<string, { tables?: string[]; columns?: [string, string][] }> = {
  // addOnPlaylists / addOnPlaylistItems are left out: production never had them, and
  // 2026-12-06_add_on_playlist_tables creates them where they are missing.
  "2026-03-21_initial_schema": {
    tables: [
      "providers", "programs", "studies", "studyCategories", "lessons", "venues", "sections", "roles", "actions", "files", "bundles", "resources", "variants", "assets", "externalProviders", "externalVideos", "classrooms", "customizations", "schedules", "downloads", "addOns", "ipDetails"
    ]
  },
  "2026-08-19_year_plans": { tables: ["yearPlans", "yearPlanWeeks"] },
  "2026-08-20_parent_take_home": { columns: [["lessons", "bottomLine"], ["lessons", "verse"], ["lessons", "parentQuestion"], ["lessons", "parentNote"]] },
  "2026-09-13_year_plan_anchors": { columns: [["yearPlans", "startMonth"], ["yearPlanWeeks", "anchor"]] }
};

export interface BaselinePlan {
  /** Migrations to record as applied, oldest first. */
  record: string[];
  /** Set when the schema is in a state baselining cannot explain; nothing should run. */
  error?: string;
}

/**
 * Decide which migrations a history-less database already has. Applied migrations must
 * form a prefix of the list; a migration whose markers are only partly present stops it.
 * An empty database (none of the initial tables) records nothing so every migration runs.
 */
export function planBaseline(names: string[], tables: Set<string>, columns: Set<string>): BaselinePlan {
  const record: string[] = [];
  let gap = false;
  for (const name of names) {
    const markers = SCHEMA_MARKERS[name];
    const checks = markers ? [...(markers.tables || []).map((t) => [t, tables.has(t)] as const), ...(markers.columns || []).map(([t, c]) => [`${t}.${c}`, columns.has(`${t}.${c}`)] as const)] : [];
    const present = checks.filter(([, found]) => found).length;
    if (present === 0) { gap = true; continue; }
    if (present < checks.length) {
      const missing = checks.filter(([, found]) => !found).map(([what]) => what).join(", ");
      return { record: [], error: `Migration ${name} is only partly applied (${present} of ${checks.length} schema checks found; missing: ${missing}), so nothing was run.` };
    }
    if (gap) return { record: [], error: `Migration ${name} looks applied but an earlier one is missing, so nothing was run.` };
    record.push(name);
  }
  return { record };
}

/**
 * Runs tools/migrations from inside the Lambda - for production, whose database only
 * accepts connections from the VPC the Lambda runs in. Same Kysely migrator and the same
 * kysely_migration table as `yarn migrate`, so the two never disagree.
 *
 * Deployed: the build compiles tools/migrations to dist/_migrations (tsconfig.migrations.json).
 * Local dev (tsx): the .ts sources in tools/migrations.
 */
export class MigrationRunner {
  static root(): string | null {
    const base = process.env.LAMBDA_TASK_ROOT || process.cwd();
    for (const candidate of [path.join(base, "dist/_migrations/tools/migrations"), path.join(base, "tools/migrations")]) {
      if (fs.existsSync(candidate)) return candidate;
    }
    return null;
  }

  private static migrator(): Migrator {
    const folder = this.root();
    if (!folder) throw new Error("Migration files are not in this build");
    const provider: MigrationProvider = {
      async getMigrations() {
        const out: Record<string, Migration> = {};
        for (const file of fs.readdirSync(folder).filter((f) => /\.(js|ts)$/.test(f) && !f.endsWith(".d.ts")).sort()) {
          out[file.replace(/\.(js|ts)$/, "")] = (await import(pathToFileURL(path.join(folder, file)).href)) as Migration;
        }
        return out;
      }
    };
    return new Migrator({ db: getDb(), provider });
  }

  static async status(): Promise<MigrationStatus> {
    const all = await this.migrator().getMigrations();
    const done = all.filter((m) => m.executedAt);
    return { applied: done.length, pending: all.filter((m) => !m.executedAt).map((m) => m.name), noHistory: all.length > 0 && done.length === 0 };
  }

  /**
   * Apply every pending migration, oldest first; stops at the first failure.
   * A database with no migration history is baselined first (see planBaseline), so the
   * initial schema is never replayed over live tables.
   */
  static async run(): Promise<MigrateResult> {
    try {
      const before = await this.status();
      let baselined: string[] | undefined;
      if (before.noHistory) {
        const plan = await this.baseline(before.pending);
        if (plan.error) return { ok: false, applied: [], pending: before.pending, error: plan.error };
        baselined = plan.record;
      }
      const { error, results } = await this.migrator().migrateToLatest();
      const applied = (results || []).filter((r) => r.status === "Success").map((r) => r.migrationName);
      const failed = (results || []).find((r) => r.status === "Error")?.migrationName;
      const after = await this.status();
      return { ok: !error, baselined, applied, pending: after.pending, failed, error: error ? (error as Error)?.message || String(error) : undefined };
    } catch (e) {
      return { ok: false, applied: [], pending: [], error: (e as Error)?.message || String(e) };
    }
  }

  /** Record the migrations a history-less database already has (see planBaseline). */
  private static async baseline(names: string[]): Promise<BaselinePlan> {
    const db = getDb() as unknown as Kysely<Record<string, never>>;
    const tableRows = await sql<{ t: string }>`SELECT TABLE_NAME AS t FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_TYPE = 'BASE TABLE'`.execute(db);
    const columnRows = await sql<{ t: string; c: string }>`SELECT TABLE_NAME AS t, COLUMN_NAME AS c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE()`.execute(db);
    const plan = planBaseline(names, new Set(tableRows.rows.map((r) => r.t)), new Set(columnRows.rows.map((r) => `${r.t}.${r.c}`)));
    if (plan.error) return plan;
    if (plan.record.length === 0) return plan;
    // Same shape Kysely's Migrator creates, so migrateToLatest picks up these rows.
    await sql`CREATE TABLE IF NOT EXISTS kysely_migration (name varchar(255) NOT NULL PRIMARY KEY, timestamp varchar(255) NOT NULL)`.execute(db);
    const timestamp = new Date().toISOString();
    for (const name of plan.record) await sql`INSERT INTO kysely_migration (name, timestamp) VALUES (${name}, ${timestamp})`.execute(db);
    return plan;
  }
}
