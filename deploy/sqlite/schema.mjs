import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { gateway } from "./gateway.mjs";

const migrations = new URL("./migrations/", import.meta.url);
const files = readdirSync(migrations)
  .filter((f) => f.endsWith(".sql"))
  .sort();
files.forEach((file, i) => assert(file.startsWith(String(i + 1).padStart(3, "0") + "-"), "Invalid migration order"));
export const version = files.length;
export const history = files.map(file => ({
  file, digest: createHash("sha256").update(readFileSync(new URL(file, migrations))).digest("hex")
}));
assert(version > 0, "Missing Lessons migrations");
const appId = 0x4c534e53;
export function validate(db) {
  assert.equal(db.prepare("PRAGMA application_id").get().application_id, appId, "Not a Lessons database");
  assert.equal(db.prepare("PRAGMA user_version").get().user_version, version, "Lessons migration required");
  assert.equal(db.prepare("PRAGMA integrity_check(1)").get().integrity_check, "ok", "Lessons integrity check failed");
  db.prepare("SELECT * FROM labelledBundles LIMIT 0").all();
}
export function upgrade(db, { initialize = false } = {}) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const current = db.prepare("PRAGMA user_version").get().user_version;
    if (initialize) {
      assert.equal(current, 0);
      assert.equal(db.prepare("SELECT count(*) AS n FROM sqlite_schema").get().n, 0);
      db.exec("PRAGMA application_id=" + appId);
    } else {
      assert.equal(db.prepare("PRAGMA application_id").get().application_id, appId, "Not a Lessons database");
      assert(current > 0 && current <= version, "Unsupported Lessons schema");
    }
    for (const file of files.slice(current)) db.exec(readFileSync(new URL(file, migrations), "utf8"));
    if (current !== version) db.exec("PRAGMA user_version=" + version);
    validate(db);
    db.exec("COMMIT");
    return files.slice(current);
  } catch (error) {
    if (db.isTransaction) db.exec("ROLLBACK");
    throw error;
  }
}

export function service(file, options = {}) {
  assert(statSync(file).size > 0, "Missing Lessons database");
  const db = new DatabaseSync(file);
  try {
    db.exec("PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA trusted_schema=OFF");
    upgrade(db);
    const allowed = new Set(
      db
        .prepare("SELECT name FROM sqlite_schema WHERE type IN ('table','view')")
        .all()
        .map((r) => r.name)
    );
    db.function("now", () => new Date().toISOString().slice(0, 19).replace("T", " "));
    return gateway(db, {
      modes: new Set(["lessons"]),
      version,
      log: options.log,
      ttl: options.ttl,
      permitted: (name) => allowed.has(name),
    });
  } catch (error) {
    db.close();
    throw error;
  }
}
