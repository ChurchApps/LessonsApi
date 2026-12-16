import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { once } from "node:events";
import { spawn, execFileSync } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import { randomBytes, createHmac } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { upgrade } from "./schema.mjs";
import { verify, forward } from "./relay.cjs";
import { sqliteDb } from "../../src/db/sqlite.ts";

test("mTLS relay, signing, load and independent worker restart", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "lessons-tls-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const db = new DatabaseSync(join(dir, "lessons.sqlite"));
  upgrade(db, { initialize: true });
  db.close();
  execFileSync("bash", ["deploy/sqlite/certs.sh", dir]);
  const pem = (name) => readFileSync(join(dir, name), "utf8");
  const tls = { cert: pem("client.pem"), key: pem("client.key"), ca: pem("server.pem") };
  const key = randomBytes(32).toString("hex");
  const sign = (input, until = Date.now() + 15000) => {
    const body = JSON.stringify({ input, until });
    return { body, mac: createHmac("sha256", key).update(body).digest("hex") };
  };
  const health = { op: "health", module: "lessons" };
  assert.throws(() => verify(sign(health), randomBytes(32).toString("hex")));
  assert.throws(() => verify(sign(health, Date.now() - 1), key));
  assert.throws(() => verify(sign({ ...health, module: "membership" }), key));
  const send = async (input) => JSON.parse(await forward("127.0.0.1", JSON.stringify(verify(sign(input), key)), tls));
  let child;
  async function stop() {
    if (child && child.exitCode === null && !child.signalCode) {
      const exit = once(child, "exit");
      child.kill();
      await exit;
    }
  }
  t.after(stop);
  async function start() {
    child = spawn(process.execPath, [join(process.cwd(), "deploy/sqlite/worker.mjs")], {
      cwd: dir,
      env: { LESSONS_TLS_DIR: dir },
      stdio: "inherit",
    });
    for (let n = 0; n < 60; n++) {
      await sleep(50);
      if (child.exitCode !== null) throw Error("Worker failed to start");
      try {
        if ((await send(health)).ok) return;
      } catch (e) {
        if (n === 59) throw e;
      }
    }
    throw Error("No healthy worker");
  }
  await start();
  await assert.rejects(forward("127.0.0.1", JSON.stringify(health), { ca: tls.ca }));
  const lessons = sqliteDb(send);
  t.after(() => lessons.destroy());
  await lessons
    .transaction()
    .execute((tr) => tr.insertInto("lessons").values({ id: "lesson", name: "한국어", live: true }).execute());
  await stop();
  await start();
  const times = [];
  const startTime = performance.now();
  await Promise.all(
    Array.from({ length: 12 }, async () => {
      for (let i = 0; i < 40; i++) {
        const begin = performance.now();
        const lesson = await lessons.selectFrom("lessons").selectAll().where("id", "=", "lesson").executeTakeFirst();
        assert.equal(lesson.name, "한국어");
        assert.equal(lesson.live, true);
        times.push(performance.now() - begin);
      }
    })
  );
  console.log("Local TLS read test", {
    requests: times.length,
    rps: Math.round((times.length * 1000) / (performance.now() - startTime)),
    p95ms: Math.round(times.sort((a, b) => a - b)[455]),
  });
});
