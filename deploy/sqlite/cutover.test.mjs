import "reflect-metadata";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { once } from "node:events";
import { join } from "node:path";
import { sql } from "kysely";
import { configureStorage } from "./cutover.mjs";
import { initializeDemo } from "./demo.mjs";

const fresh = () => JSON.parse(readFileSync(new URL("../template.json", import.meta.url), "utf8"));
const handlers = (template) =>
  Object.values(template.Resources)
    .filter((r) => r.Type === "AWS::Lambda::Function")
    .map((r) => r.Properties);
function transition(live, phase, options = {}) {
  const next = fresh();
  configureStorage(next, phase, (name) => {
    const variables = handlers(live).find((fn) => fn.FunctionName === name).Environment.Variables;
    const paused = /-(videoPingback|zipBundles|migrate)$/.test(name);
    return { variables, reservation: options[name] ?? (paused ? 0 : undefined) };
  });
  return next;
}

test("migration serves reads throughout and cannot open a mixed deployment", () => {
  const mysql = fresh();
  const locked = transition(mysql, "freeze");
  const promoted = transition(locked, "relay");
  const live = transition(promoted, "open");
  for (const state of [locked, promoted]) {
    assert.equal(state.Resources.ApiLambdaFunction.Properties.Environment.Variables.LESSONS_READ_ONLY, "1");
    assert.throws(() => transition(state, undefined));
  }
  assert.equal(live.Resources.ApiLambdaFunction.Properties.Environment.Variables.LESSONS_READ_ONLY, undefined);
  assert(handlers(live).every((fn) => fn.Environment.Variables.LESSONS_STORAGE === "relay"));
  assert.deepEqual(transition(locked, "abort"), mysql);
  assert.deepEqual(transition(promoted, "fallback"), locked);
  assert.throws(() => transition(live, "fallback"));
  assert.throws(() => transition(mysql, "relay"));
  assert.throws(() => transition(promoted, "abort"));
  assert.throws(() => transition(locked, "relay", { "lessons-api-Prod-api": 0 }));
  assert.throws(() => transition(locked, "relay", { "lessons-api-Prod-zipBundles": 1 }));
  delete promoted.Resources.VideoPingbackLambdaFunction.Properties.Environment.Variables.LESSONS_STORAGE;
  assert.throws(() => transition(promoted, "open"));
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
