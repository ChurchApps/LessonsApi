// Production node_modules for the Lambda zip (there is no layer: the function zip carries its own node_modules,
// as it did under Serverless). Installs only package.json "dependencies", at the versions the root yarn.lock pins,
// into .deploy/runtime/node_modules without touching the working tree's node_modules.
//
//   node tools/build-runtime-deps.mjs     (yarn build-runtime)
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const out = join(root, ".deploy/runtime");
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
for (const f of ["package.json", "yarn.lock", ".yarnrc.yml"]) copyFileSync(join(root, f), join(out, f));

// Immutable: fails instead of re-resolving if the lockfile doesn't already cover the dependencies.
execFileSync("yarn", ["workspaces", "focus", "--production"], {
  cwd: out,
  stdio: "inherit",
  shell: process.platform === "win32",
  env: { ...process.env, YARN_ENABLE_IMMUTABLE_INSTALLS: "true" }
});
if (readFileSync(join(out, "yarn.lock"), "utf8") !== readFileSync(join(root, "yarn.lock"), "utf8")) {
  console.error("[build-runtime] ERROR: the production install changed yarn.lock");
  process.exit(1);
}
console.log("[build-runtime] .deploy/runtime/node_modules: production dependencies from the root yarn.lock");
