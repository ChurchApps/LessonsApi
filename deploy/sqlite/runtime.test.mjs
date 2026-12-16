import "reflect-metadata";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { once } from "node:events";
import { join } from "node:path";
import { sql } from "kysely";
import { configureRuntime, dedicated, legacy } from "./runtime.mjs";
import { initializeDemo } from "./demo.mjs";

const fresh = () => JSON.parse(readFileSync(new URL("../template.json", import.meta.url), "utf8"));
const handlers = (template) =>
  Object.values(template.Resources)
    .filter((r) => r.Type === "AWS::Lambda::Function")
    .map((r) => r.Properties);
test("only SQLite releases can deploy and roll back, always preserving the dedicated role", () => {
  const live = fresh();
  const inspect = name => handlers(live).find(fn => fn.FunctionName === name);
  for (const adopt of [false, true]) {
    const template = fresh();
    configureRuntime(template, inspect, adopt);
    assert(handlers(template).every(fn => fn.Role === (adopt ? dedicated : legacy)));
  }
  const old = fresh();
  delete handlers(old)[0].Environment.Variables.LESSONS_STORAGE;
  assert.throws(() => configureRuntime(old, inspect), /storage/);
  handlers(live)[0].Role = dedicated;
  assert.throws(() => configureRuntime(fresh(), inspect), /Mixed/);
  handlers(live).forEach(fn => fn.Role = dedicated);
  const release = fresh();
  configureRuntime(release, inspect);
  assert(handlers(release).every(fn => fn.Role === dedicated));
  handlers(live)[1].Environment.Variables.CONNECTION_STRING = "stale";
  assert.throws(() => configureRuntime(fresh(), inspect), /storage/);
});

test("read-only mode serves real playlists, prevents logging and rejects both web and repository writes", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "lessons-guard-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  Object.assign(process.env, {
    APP_ENV: "test",
    LESSONS_STORAGE: "sqlite",
    LESSONS_SQLITE_FILE: join(dir, "lessons.sqlite"),
    LESSONS_READ_ONLY: "1",
  });
  initializeDemo();
  const { getDb } = await import("../../src/db/index.ts");
  const { init } = await import("../../src/App.ts");
  const db = getDb();
  t.after(() => db.destroy());
  const server = (await init()).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const url = "http://127.0.0.1:" + server.address().port;
  for (const path of [
    "/health",
    "/lessons/public/tree",
    "/venues/playlist/VEN00000002",
    "/venues/playlistNew/VEN00000002",
    "/classrooms/playlist/CLS00000001?date=2026-12-06",
  ]) {
    const res = await fetch(url + path, { signal: AbortSignal.timeout(4000) });
    assert.equal(res.status, 200, path);
    const body = await res.json();
    if (path === "/health") assert.equal(body.status, "healthy");
  }
  for (const [method, path] of [
    ["PUT", "/lessons"],
    ["POST", "/downloads"],
    ["DELETE", "/resources/a"],
    ["GET", "/bundles/zip"],
    ["GET", "/variants/createWebms/"],
  ]) {
    const res = await fetch(url + path, { method });
    assert.equal(res.status, 503, path);
    assert.equal(res.headers.get("retry-after"), "60");
  }
  assert.deepEqual(await db.selectFrom("downloads").selectAll().execute(), []);
  await assert.rejects(async () => db.deleteFrom("lessons").execute(), /writes are disabled/);
  await assert.rejects(async () => sql`UPDATE lessons SET live=0`.execute(db), /writes are disabled/);
});
