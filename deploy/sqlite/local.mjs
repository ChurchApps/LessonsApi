// First-start initialization for an empty self-host volume. Never seed demo
// data or silently replace an existing database after a file disappears.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, realpathSync, openSync, closeSync, writeFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { upgrade } from "./schema.mjs";

process.umask(0o077);
const env = process.env;
assert(env.APP_ENV === "selfhost" && env.LESSONS_STORAGE === "sqlite" && !env.AWS_LAMBDA_FUNCTION_NAME);
const file = resolve(env.LESSONS_SQLITE_FILE);
const marker = file + ".initialized";
const root = resolve("content");
mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
mkdirSync(resolve(dirname(file), "content"), { recursive: true, mode: 0o700 });
const publicPath = realpathSync(root);
const databasePath = existsSync(file) ? realpathSync(file) : realpathSync(dirname(file)) + "/" + file.split("/").at(-1);
assert(!databasePath.startsWith(publicPath + "/"), "Never store the database under public content");
if (!existsSync(file)) {
  assert(![marker, file + "-wal", file + "-shm", file + "-journal"].some(existsSync), "Lessons database missing, restore before starting");
  closeSync(openSync(file, "wx", 0o600));
  const db = new DatabaseSync(file);
  try {
    upgrade(db, { initialize: true });
  } finally {
    db.close();
  }
}
if (!existsSync(marker)) writeFileSync(marker, "", { mode: 0o600, flag: "wx" });
await import("../../dist/index.js");
