// The query process has no access to instance credentials. This independent
// process has read-only access to the live file and writes snapshots elsewhere.
import { checkpoints, source } from "./gateway-host.mjs";
import { DatabaseSync } from "node:sqlite";
import assert from "node:assert/strict";
import { validate } from "./schema.mjs";
import { writeFileSync } from "node:fs";

process.umask(0o077);
const bucket = process.env.BUCKET;
assert.equal(bucket, "api-prod-directory-428019619026-us-east-2");
const prefix = process.env.BACKUP_PREFIX;
assert(["production", "bootstrap/lessons/test"].includes(prefix));
const src = source("lessons", "/var/lib/lessons/lessons.sqlite");
validate(src.read);
const job = checkpoints({
  sources: [src],
  service: {
    get writes() {
      return src.version();
    },
  },
  bucket,
  prefix,
  verify(file) {
    const db = new DatabaseSync(file, { readOnly: true });
    try {
      validate(db);
    } finally {
      db.close();
    }
  },
});
async function checkpoint() {
  await job.save();
  writeFileSync("checkpoint.json", JSON.stringify({ ...job.status(), checked: Date.now() }), { flush: true });
}
await checkpoint();
setInterval(
  () =>
    checkpoint().catch(() => {
      console.error("Lessons backup failed");
      process.exit(1);
    }),
  900000
);
