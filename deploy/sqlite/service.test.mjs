import "reflect-metadata";
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync, copyFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { upgrade, validate, service, version } from "./schema.mjs";
import { checkpoints, source } from "./gateway-host.mjs";
import { sqliteDb, checkSchema } from "../../src/db/sqlite.ts";

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), "lessons-db-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "lessons.sqlite");
  const db = new DatabaseSync(file);
  upgrade(db, { initialize: true });
  db.close();
  return { dir, file };
}

test("fails closed for missing, foreign or newer databases", (t) => {
  const { file, dir } = fixture(t);
  assert.throws(() => service(join(dir, "missing.sqlite")));
  const db = new DatabaseSync(file);
  assert.deepEqual(upgrade(db), []);
  db.exec("PRAGMA user_version=999");
  assert.throws(() => upgrade(db));
  db.exec("PRAGMA application_id=0;PRAGMA user_version=1");
  assert.throws(() => upgrade(db));
  db.close();
  assert.throws(() => service(file));
});

test("serialized gateway denies other modules, schema changes, and stale transactions", async (t) => {
  const { file } = fixture(t);
  const worker = service(file, { ttl: 50 });
  t.after(() => worker.close());
  const db = sqliteDb((q) => worker.execute(JSON.parse(JSON.stringify(q))).then((r) => JSON.parse(JSON.stringify(r))));
  t.after(() => db.destroy());
  const query = (sql, extra = {}) => worker.execute({ module: "lessons", op: "query", sql, args: [], ...extra });
  assert(!(await query("SELECT 1", { module: "membership" })).ok);
  for (const sql of [
    "ATTACH ':memory:' AS x",
    "PRAGMA user_version=7",
    "SELECT * FROM sqlite_master",
    "DELETE FROM lessons; DROP TABLE programs",
  ])
    assert(!(await query(sql)).ok);
  await assert.rejects(
    db.transaction().execute(async (tr) => {
      await tr.insertInto("lessons").values({ id: "LessonOne", live: true, name: "多言語" }).execute();
      assert.equal((await tr.selectFrom("lessons").selectAll().executeTakeFirst()).live, true);
      throw Error("rollback");
    }),
    /rollback/
  );
  assert.equal((await db.selectFrom("lessons").selectAll().execute()).length, 0);
  const session = randomUUID();
  assert((await worker.execute({ module: "lessons", op: "begin", session })).ok);
  assert((await query("INSERT INTO lessons(id) VALUES('trial')", { session })).ok);
  assert.equal((await query("SELECT * FROM lessons")).rows.length, 0);
  assert(!(await query("SELECT 1", { session })).ok);
});

test("real repositories, request routing, writes, UTF-8, view and public feed", async (t) => {
  const { file } = fixture(t);
  process.env.LESSONS_STORAGE = "sqlite";
  process.env.LESSONS_SQLITE_FILE = file;
  const { getDb } = await import("../../src/db/index.ts");
  const { Repositories } = await import("../../src/repositories/Repositories.ts");
  const db = getDb();
  t.after(() => db.destroy());
  assert.equal(await checkSchema(), version);
  const repos = Repositories.getCurrent();
  await db.insertInto("variants").values({ id: "legacy", playerDefault: null, hidden: true }).execute();
  const variant = await db.selectFrom("variants").selectAll().executeTakeFirstOrThrow();
  assert.equal(variant.playerDefault, false);
  assert.equal(variant.downloadDefault, false);
  assert.equal(variant.hidden, true);
  assert.equal(variant.fileId, null);
  await db.insertInto("externalVideos").values({ id: "video", pendingUpdate: true }).execute();
  await db.insertInto("actions").values([
    { id: "a", lessonId: "legacy", roleId: "r", churchId: "a", sort: 1, actionType: "Play", externalVideoId: "video" },
    { id: "c", lessonId: "legacy", roleId: "r", churchId: "a", sort: 1, actionType: "Add-on" },
    { id: "z", lessonId: "legacy", roleId: "r", churchId: "a", sort: 1, actionType: "Note" },
    { id: "b", lessonId: "legacy", roleId: "r", churchId: "a", sort: 0, actionType: "Play" },
  ]).execute();
  for (const actions of [await repos.action.loadByLessonId("legacy"), await repos.action.loadByRoleId("a", "r")]) {
    assert.deepEqual(actions.map((action) => action.id), ["b", "z", "c", "a"]);
  }
  assert.equal((await repos.externalVideo.loadPublicForLesson("legacy"))[0].pendingUpdate, undefined);
  assert.equal((await repos.externalVideo.loadPendingUpdate(1))[0].pendingUpdate, true);
  await db.insertInto("providers").values({ id: "pr", churchId: "a", live: true }).execute();
  await db
    .insertInto("programs")
    .values({ id: "p", providerId: "pr", churchId: "a", name: "東京 — École", live: true, slug: "test" })
    .execute();
  await db
    .insertInto("studies")
    .values({ id: "s", programId: "p", churchId: "a", live: true, slug: "study" })
    .execute();
  await db.insertInto("lessons").values({ id: "l", churchId: "a", studyId: "s", live: true, slug: "lesson" }).execute();
  await db.insertInto("programs").values({ id: "hidden", providerId: "pr", churchId: "a", live: false }).execute();
  await db.insertInto("venues").values({ id: "v", churchId: "a", lessonId: "l" }).execute();
  assert.equal((await repos.venue.loadTimeline(["v"]))[0].slug, "/test/study/lesson");
  await db
    .insertInto("bundles")
    .values({ id: "b", churchId: "a", contentType: "program", contentId: "p", pendingUpdate: false })
    .execute();
  assert.equal((await db.selectFrom("labelledBundles").selectAll().executeTakeFirst()).contentName, "東京 — École");
  await repos.section.loadForPlaylist("a", "v", "room");
  await repos.action.loadPlaylistActions("v", "a");
  await repos.asset.loadPlaylist(["r"]);
  await repos.variant.loadPlaylist(["r"]);
  await repos.provider.loadStats();
  await repos.externalVideo.loadPendingUpdate(1);
  await repos.bundle.loadPendingUpdate(1);
  const schedule = await repos.schedule.save({
    churchId: "a",
    classroomId: "room",
    scheduledDate: new Date("2026-12-31T00:00:00Z"),
  });
  const current = await repos.schedule.loadCurrent("room", new Date("2026-12-31T15:00:00Z"));
  assert.equal(current.id, schedule.id);
  assert.equal(current.scheduledDate.toISOString(), "2026-12-31T00:00:00.000Z");
  await repos.schedule.delete("b", schedule.id);
  assert(await repos.schedule.load(schedule.id));
  await repos.schedule.delete("a", schedule.id);
  assert(!(await repos.schedule.load(schedule.id)));
  const { init } = await import("../../src/App.ts");
  const server = (await init()).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  for (const path of ["/health", "/programs/public", "/programs/public/tree", "/lessons/public/tree?providerId=pr", "/lessons/public/actionTree?providerId=pr"]) {
    const res = await fetch("http://127.0.0.1:" + server.address().port + path);
    assert.equal(res.status, 200, path);
    const data = await res.json();
    if (path === "/health") assert.equal(data.status, "healthy");
    if (path.startsWith("/lessons/public")) {
      assert(!JSON.stringify(data).includes("hidden"));
      if (path.startsWith("/lessons/public/tree")) assert.equal(data.programs[0].studies[0].lessons[0].venues[0].id, "v");
    }
    if (path === "/programs/public") assert(JSON.stringify(data).includes("東京"));
  }
});

test("checkpoint changes only, one weekly copy, retry failed upload and restore", async (t) => {
  const { dir, file } = fixture(t);
  const previous = process.cwd();
  process.chdir(dir);
  t.after(() => process.chdir(previous));
  const worker = service(file);
  const src = source("lessons", file);
  t.after(async () => {
    src.read.close();
    await worker.close();
  });
  const puts = [];
  let fail = false;
  const job = checkpoints({
    service: worker,
    sources: [src],
    bucket: "local",
    prefix: "production",
    verify(tmp) {
      const check = new DatabaseSync(tmp, { readOnly: true });
      validate(check);
      check.close();
    },
    async upload(_, key, tmp) {
      if (fail) throw Error("simulated outage");
      puts.push(key);
      copyFileSync(tmp, key.replaceAll("/", "-"));
    },
  });
  await job.save();
  await job.save();
  assert.deepEqual(puts, ["production/lessons.sqlite", "production/weekly/lessons.sqlite"]);
  worker.db.exec("INSERT INTO lessons(id) VALUES ('first')");
  fail = true;
  await assert.rejects(job.save(), /simulated/);
  assert(!job.status().clean);
  fail = false;
  await job.save();
  await job.save();
  assert.equal(puts.length, 3);
  const restored = new DatabaseSync("production-lessons.sqlite", { readOnly: true });
  validate(restored);
  assert.equal(restored.prepare("SELECT id FROM lessons").get().id, "first");
  restored.close();
  src.weekly -= 7 * 86400000;
  await job.save();
  assert.equal(puts.at(-1), "production/weekly/lessons.sqlite");
  assert.equal(new Set(puts).size, 2);
});

test("an older Lessons file upgrades in place and retains existing records", async (t) => {
  const { file } = fixture(t);
  const db = new DatabaseSync(file);
  db.exec(`INSERT INTO externalVideos(id, name) VALUES ('video1', 'Música');
    DROP INDEX external_video_pending;
    DROP INDEX schedule_current;
    DROP INDEX downloads_summary;
    ALTER TABLE externalVideos DROP COLUMN pendingUpdate;
    PRAGMA user_version=1;`);
  db.close();
  const worker = service(file);
  try {
    assert.equal((await worker.execute({ op: "health" })).version, version);
    const row = worker.db.prepare("SELECT name, pendingUpdate FROM externalVideos WHERE id='video1'").get();
    assert.equal(row.name, "Música");
    assert.equal(row.pendingUpdate, 0);
    assert.deepEqual(upgrade(worker.db), []);
  } finally {
    await worker.close();
  }
});
