import { copyFileSync } from "node:fs";
import { resolve } from "node:path";
import assert from "node:assert/strict";
const root = process.argv[2];
assert(root, "Pass the local path to the Api checkout");
for (const file of ["gateway.mjs", "gateway-host.mjs"]) {
  copyFileSync(resolve(root, "deploy/demo-directory", file), new URL(file, import.meta.url));
}
