import { DatabaseSync } from "node:sqlite";
import { openSync, closeSync, statSync } from "node:fs";
import assert from "node:assert/strict";
import { validate, upgrade, version } from "./schema.mjs";
import { initializeDemo } from "./demo.mjs";

process.umask(0o077);
assert(!process.env.AWS_LAMBDA_FUNCTION_NAME, "Run locally on an offline copy");
const [op, file] = process.argv.slice(2);
if (op === "demo") {
  initializeDemo({ schemaOnly: file === "--schema-only" });
} else {
  assert(["init", "upgrade", "verify"].includes(op) && file, "Expected init|upgrade|verify file.sqlite");
  if (op === "init") closeSync(openSync(file, "wx", 0o600));
  else assert(statSync(file).size > 0, "Missing Lessons database");
  const db = new DatabaseSync(file, { readOnly: op === "verify" });
  try {
    if (op !== "verify") console.log("Applied", upgrade(db, { initialize: op === "init" }));
    validate(db);
    console.log("Verified Lessons schema", version);
  } finally {
    db.close();
  }
}
