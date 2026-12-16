import { readFileSync } from "node:fs";
import { join } from "node:path";
import assert from "node:assert/strict";
import { secureServer } from "./gateway-host.mjs";
import { service } from "./schema.mjs";

process.umask(0o077);
const dir = process.env.LESSONS_TLS_DIR;
assert(dir, "Missing Lessons TLS directory");
const worker = service("lessons.sqlite", { log: (event) => console.error(JSON.stringify(event)) });
const server = secureServer((file) => readFileSync(join(dir, file)), worker.execute);
server.listen(8081, process.env.LESSONS_BIND || "127.0.0.1");
process.once("SIGTERM", () =>
  server.close(async () => {
    await worker.close();
    process.exit(0);
  })
);
