import { sqliteDb, checkSchema } from "../../dist/db/sqlite.js";
import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import assert from "node:assert/strict";
import { validate } from "./schema.mjs";
const db = sqliteDb();
assert.equal(await checkSchema(), 2);
const seed = new DatabaseSync(process.argv[2], { readOnly: true });
validate(seed);
function digest(db, table) {
  const hash = createHash("sha256");
  for (const item of db.prepare('SELECT * FROM "' + table + '" ORDER BY id').iterate())
    hash.update(JSON.stringify(item) + "\n");
  return hash.digest("hex");
}
for (const file of process.argv.slice(3)) {
  const restored = new DatabaseSync(file, { readOnly: true });
  validate(restored);
  for (const { name } of seed.prepare("SELECT name FROM sqlite_schema WHERE type='table'").all())
    assert.equal(digest(seed, name), digest(restored, name), "Backup mismatch in " + name);
  restored.close();
}
const expected = seed.prepare("SELECT count(*) n FROM lessons").get().n;
assert(expected > 0);
seed.close();
for (const concurrent of [1, 8, 20]) {
  const ms = [];
  await Promise.all(
    Array.from({ length: concurrent }, async () => {
      for (let n = 0; n < 10; n++) {
        const start = performance.now();
        const row = await db
          .selectFrom("lessons")
          .select((eb) => eb.fn.countAll().as("n"))
          .executeTakeFirst();
        assert.equal(row.n, expected);
        ms.push(performance.now() - start);
      }
    })
  );
  const p95 = ms.sort((a, b) => a - b)[Math.ceil(ms.length * 0.95) - 1];
  console.log("Lessons signed reads", { concurrent, requests: ms.length, p95: Math.ceil(p95) });
  assert(p95 < 2000, "Slow relay");
}
await assert.rejects(
  db.transaction().execute(async (tr) => {
    await tr.insertInto("lessons").values({ id: "probe-only1", name: "اختبار" }).execute();
    throw Error("revert probe");
  }),
  /revert probe/
);
assert(!(await db.selectFrom("lessons").select("id").where("id", "=", "probe-only1").executeTakeFirst()));
await db.destroy();
