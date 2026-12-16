import test from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { checkTarget, pending, probe } from "./release.mjs";
import { dedicated, legacy } from "./runtime.mjs";
import { history, upgrade, version } from "./schema.mjs";

test("only a verified older deployment needs a private worker update", () => {
  const old = { ok: true, version: 2, applied: [], pending: [] };
  assert.equal(pending(old, history.slice(0, 2)), false);
  const active = { ok: true, version, history };
  assert.equal(pending(active), false);
  const next = [...history, { file: "new migration", digest: "changed" }];
  assert.equal(pending(active, next), true);
  // A retried deployment can observe a new worker and the older verification Lambda.
  assert.equal(pending({ ...active, version: next.length }, next), false);
  assert.throws(() => pending(active, [{ file: "tampered" }, ...history.slice(1)]), /unchanged/);
  for (const bad of [{}, { ok: false }, { version: 0 }, { version: version + 1 }, { version: "2" }, { history: [] }]) {
    assert.throws(() => pending(Object.keys(bad).length ? { ...active, ...bad } : bad));
  }
});

test("worker checks reject unrelated, guarded, unavailable or legacy targets", () => {
  const valid = {
    FunctionArn: "arn:aws:lambda:us-east-2:428019619026:function:lessons-api-Prod-migrate",
    Role: dedicated, Handler: "lambda.migrate", State: "Active", LastUpdateStatus: "Successful", Stage: "prod", Storage: "relay"
  };
  checkTarget(valid);
  for (const bad of [{ FunctionArn: "other" }, { Role: legacy }, { Stage: "demo" }, { Storage: "sqlite" },
    { Guard: "1" }, { LastUpdateStatus: "InProgress" }, { Handler: "lambda.universal" }, { State: "Failed" }]) {
    assert.throws(() => checkTarget({ ...valid, ...bad }));
  }
});

function future(t, changes) {
  const dir = mkdtempSync(join(tmpdir(), "lessons-release-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const file of ["migrations", "schema.mjs", "gateway.mjs"]) {
    cpSync(new URL(file, import.meta.url), join(dir, file), { recursive: true });
  }
  for (const [offset, sql] of changes.entries()) {
    writeFileSync(join(dir, "migrations", String(version + offset + 1).padStart(3, "0") + "-test.sql"), sql);
  }
  const path = join(dir, "existing.sqlite");
  const db = new DatabaseSync(path);
  upgrade(db, { initialize: true });
  db.close();
  return { module: import(pathToFileURL(join(dir, "schema.mjs")).href), path };
}

const seed = "CREATE TABLE fixture(id TEXT PRIMARY KEY, amount TEXT); INSERT INTO fixture VALUES ('one', '42');";
test("a normal service open applies skipped migrations, renames, type conversions and indexes once", async t => {
  const { module, path } = future(t, [
    seed,
    "ALTER TABLE fixture RENAME COLUMN amount TO total;",
    "CREATE TABLE revised(id TEXT PRIMARY KEY, total INTEGER); INSERT INTO revised SELECT id, CAST(total AS INTEGER) FROM fixture; "
      + "DROP TABLE fixture; ALTER TABLE revised RENAME TO fixture; CREATE INDEX fixture_total ON fixture(total);"
  ]);
  const candidate = await module;
  assert.equal(pending({ ok: true, version, history }, candidate.history), true);
  const worker = candidate.service(path);
  try {
    assert.equal((await worker.execute({ op: "health" })).version, version + 3);
  } finally {
    await worker.close();
  }
  const db = new DatabaseSync(path);
  try {
    assert.deepEqual(candidate.upgrade(db), []);
    assert.equal(db.prepare("SELECT total FROM fixture WHERE id='one'").get().total, 42);
    assert(db.prepare("SELECT 1 FROM sqlite_schema WHERE name='fixture_total'").get());
  } finally {
    db.close();
  }
});

test("a failed migration rolls prior pending steps back", async t => {
  const { module, path } = future(t, [seed, "INSERT INTO fixture VALUES ('one','duplicate');"]);
  const candidate = await module;
  assert.throws(() => candidate.service(path), /unique/i);
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    assert.equal(db.prepare("PRAGMA user_version").get().user_version, version);
    assert(!db.prepare("SELECT 1 FROM sqlite_schema WHERE name='fixture'").get());
  } finally {
    db.close();
  }
});

test("the production probe only reads Lambda metadata and schema health for the verified release", () => {
  const env = {
    GITHUB_ACTIONS: "true", GITHUB_REPOSITORY: "ChurchApps/LessonsApi", AWS_REGION: "us-east-2",
    GITHUB_RUN_ID: "7", GITHUB_SHA: "commit1", GITHUB_EVENT_NAME: "release", GITHUB_REF: "refs/tags/v1"
  };
  const calls = [];
  const git = (...args) => {
    calls.push(args);
    return env.GITHUB_SHA;
  };
  const invoke = (service, operation, ...args) => {
    calls.push([service, operation]);
    if (service === "sts") return { Account: "428019619026", Arn: "arn:aws:sts::428019619026:assumed-role/github-lessons-api-Prod-release/release-7" };
    assert.equal(args[args.indexOf("--function-name") + 1], "lessons-api-Prod-migrate");
    if (operation === "get-function-configuration") return {
      FunctionArn: "arn:aws:lambda:us-east-2:428019619026:function:lessons-api-Prod-migrate",
      Role: dedicated, Handler: "lambda.migrate", State: "Active", LastUpdateStatus: "Successful", Stage: "prod", Storage: "relay"
    };
    assert.deepEqual(JSON.parse(args[args.indexOf("--payload") + 1]), { op: "workerVersion" });
    writeFileSync(args.at(-1), JSON.stringify({ ok: true, version, history }));
    return { StatusCode: 200 };
  };
  assert.equal(probe(env, invoke, git), false);
  assert.deepEqual(calls, [
    ["rev-parse", "HEAD"], ["merge-base", "--is-ancestor", "HEAD", "refs/remotes/origin/main"],
    ["sts", "get-caller-identity"], ["lambda", "get-function-configuration"], ["lambda", "invoke"]
  ]);
  assert.throws(() => probe({ ...env, GITHUB_REF: "refs/heads/other" }, invoke, git));
  assert.throws(() => probe({ ...env, GITHUB_SHA: "other" }, invoke, git));
  assert.throws(() => probe(env, () => ({ Account: "428019619026", Arn: "other" }), git), /release identity/);
});
