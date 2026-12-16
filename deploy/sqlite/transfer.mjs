// Export a consistent, read-only MySQL snapshot into a NEW file. No source mutations.
import { DatabaseSync } from "node:sqlite";
import { closeSync, openSync, rmSync, linkSync, statSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import mysql from "mysql2/promise";
import profiles from "aws-ssl-profiles";
import { upgrade, validate, version } from "./schema.mjs";

function normalize(value) {
  if (Buffer.isBuffer(value)) {
    assert.equal(value.length, 1);
    return value[0];
  }
  return value;
}

export async function transfer(uri, file, compare = false) {
  const opts = new URL(uri);
  assert.equal(opts.protocol, "mysql:");
  const database = opts.pathname.slice(1);
  assert(/^lessons[a-z0-9_]*$/i.test(database), "Unexpected MySQL schema");
  const src = await mysql.createConnection({
    host: opts.hostname,
    port: Number(opts.port || 3306),
    database,
    user: decodeURIComponent(opts.username),
    password: decodeURIComponent(opts.password),
    dateStrings: true,
    charset: "utf8mb4",
    timezone: "Z",
    ...(["localhost", "127.0.0.1", "[::1]"].includes(opts.hostname)
      ? {}
      : { ssl: { ca: profiles.ca, rejectUnauthorized: true, verifyIdentity: true } }),
  });
  const tmp = file + "." + randomUUID();
  let db,
    count = 0;
  try {
    if (!compare) closeSync(openSync(tmp, "wx", 0o600));
    db = new DatabaseSync(compare ? file : tmp, { readOnly: compare });
    if (compare) validate(db);
    else upgrade(db, { initialize: true });
    const tables = db
      .prepare("SELECT name FROM sqlite_schema WHERE type='table' ORDER BY name")
      .all()
      .map((r) => r.name);
    await src.query("SET SESSION TRANSACTION ISOLATION LEVEL REPEATABLE READ");
    await src.query("START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY");
    const [live] = await src.query(
      "SELECT table_name AS t, engine AS e FROM information_schema.tables WHERE table_schema=database() AND table_type='BASE TABLE'"
    );
    const business = live.filter(({ t }) => !["kysely_migration", "kysely_migration_lock"].includes(t));
    assert(
      business.every(({ e }) => e === "InnoDB"),
      "Non-transactional table"
    );
    assert.deepEqual(business.map((r) => r.t).sort(), tables.sort(), "Unexpected Lessons schema");
    if (!compare) db.exec("BEGIN IMMEDIATE");
    for (const table of [...tables, "labelledBundles"]) {
      const [columns] = await src.query("SHOW COLUMNS FROM ??", [table]);
      const names = columns.map((c) => c.Field);
      const expected = db
        .prepare("PRAGMA table_info(" + JSON.stringify(table) + ")")
        .all()
        .map((c) => c.name);
      if (table === "externalVideos" && !names.includes("pendingUpdate"))
        expected.splice(expected.indexOf("pendingUpdate"), 1);
      assert.deepEqual([...names].sort(), expected.sort(), "Column mismatch in " + table);
      const cols = names.map((n) => JSON.stringify(n)).join(",");
      const insert =
        compare || table === "labelledBundles"
          ? null
          : db.prepare('INSERT INTO "' + table + '" (' + cols + ") VALUES (" + names.map(() => "?").join(",") + ")");
      const read = db.prepare("SELECT " + cols + ' FROM "' + table + '" WHERE id=?');
      let rows = 0,
        last;
      while (true) {
        const [batch] = await src.query(
          "SELECT * FROM ?? " + (last === undefined ? "" : "WHERE id > ? ") + "ORDER BY id LIMIT 500",
          last === undefined ? [table] : [table, last]
        );
        for (const row of batch) {
          const values = names.map((n) => normalize(row[n]));
          insert?.run(...values);
          const actual = read.get(row.id);
          // Never include private column values in an error or CI log.
          assert(actual && names.every((key, i) => actual[key] === values[i]), "Row mismatch in " + table);
          last = row.id;
          rows++;
        }
        if (batch.length < 500) break;
      }
      const [total] = await src.query("SELECT count(*) AS n FROM ??", [table]);
      assert.equal(rows, total[0].n, "Source count mismatch in " + table);
      assert.equal(rows, db.prepare('SELECT count(*) AS n FROM "' + table + '"').get().n, "Count mismatch in " + table);
      if (table !== "labelledBundles") count += rows;
    }
    if (!compare) db.exec("COMMIT");
    validate(db);
    db.close();
    db = null;
    if (!compare) linkSync(tmp, file);
    return { tables: tables.length, rows: count, version, bytes: statSync(file).size };
  } finally {
    db?.close();
    await src.end();
    if (!compare) rmSync(tmp, { force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.umask(0o077);
  const [op, file] = process.argv.slice(2);
  assert(
    ["export", "compare", "verify", "init", "upgrade"].includes(op) && file,
    "Expected export|compare|verify|init|upgrade file.sqlite"
  );
  try {
    if (op === "export" || op === "compare")
      console.log(await transfer(process.env.CONNECTION_STRING, file, op === "compare"));
    else {
      if (op === "init") closeSync(openSync(file, "wx", 0o600));
      else assert(statSync(file).size > 0);
      const db = new DatabaseSync(file, { readOnly: op === "verify" });
      try {
        if (op !== "verify") console.log("Applied", upgrade(db, { initialize: op === "init" }));
        validate(db);
        console.log("Verified Lessons schema", version);
      } finally {
        db.close();
      }
    }
  } catch (error) {
    console.error(
      "Lessons transfer failed",
      error.code,
      error.code === "ERR_ASSERTION" ? error.message.split("\n")[0] : ""
    );
    process.exitCode = 1;
  }
}
