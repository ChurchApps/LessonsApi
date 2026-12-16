import { DatabaseSync } from "node:sqlite";
import { readFileSync, existsSync, openSync, closeSync } from "node:fs";
import assert from "node:assert/strict";
import { upgrade } from "./schema.mjs";

// Use the same fixtures as the MySQL setup, without its stored procedure.
export function initializeDemo({ schemaOnly = false } = {}) {
  const file = process.env.LESSONS_SQLITE_FILE;
  assert(file && process.env.LESSONS_STORAGE === "sqlite" && !process.env.AWS_LAMBDA_FUNCTION_NAME);
  assert(["demo", "dev", "test"].includes(process.env.APP_ENV), "SQLite demo reset requires dev, demo or test");
  const initialize = !existsSync(file);
  if (initialize) closeSync(openSync(file, "wx", 0o600));
  const db = new DatabaseSync(file);
  try {
    upgrade(db, { initialize });
    if (schemaOnly) return;
    const script = readFileSync(new URL("../../tools/dbScripts/demo.sql", import.meta.url), "utf8");
    const start = script.indexOf("INSERT INTO providers ");
    const end = script.indexOf("END $$", start);
    assert(start > 0 && end > start);
    db.exec("BEGIN IMMEDIATE");
    for (const { name } of db
      .prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%'")
      .all()) {
      assert(/^[a-zA-Z0-9_]+$/.test(name));
      db.exec('DELETE FROM "' + name + '"');
    }
    db.exec(script.slice(start, end));
    db.exec("COMMIT");
  } finally {
    if (db.isTransaction) db.exec("ROLLBACK");
    db.close();
  }
}
