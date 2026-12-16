// The release role can ask the existing verification Lambda for its version.
// It cannot replace a private worker or receive the relay's signing secret.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { dedicated } from "./runtime.mjs";
import { history } from "./schema.mjs";

const fn = "lessons-api-Prod-migrate";
const account = "428019619026";
// The original verification Lambda reported v2 without hashes.
const original = [
  { file: "001-initial.sql", digest: "0e75d780dd96b9aa79097aed7549c1d61df18e04ea49ccdbd95c24754f50b9ef" },
  { file: "002-feed.sql", digest: "e8fa985c7d0b3b780094f5bd18d82812ae1c0038c56167cd9f1b21996d60e343" },
];

export function pending(reply, expected = history) {
  assert(reply?.ok === true && Number.isSafeInteger(reply.version) && reply.version > 0 && reply.version <= expected.length,
    "Unavailable or newer Lessons database");
  const previous = reply.history ?? (reply.version === original.length ? original : null);
  assert(Array.isArray(previous) && previous.length >= original.length && previous.length <= reply.version,
    "Unknown Lessons schema history");
  assert.deepEqual(previous, expected.slice(0, previous.length), "Released Lessons migrations must remain unchanged");
  return reply.version < expected.length;
}

export function checkTarget(config) {
  assert(config.FunctionArn === "arn:aws:lambda:us-east-2:" + account + ":function:" + fn
    && config.Role === dedicated && config.Handler === "lambda.migrate" && config.State === "Active"
    && config.LastUpdateStatus === "Successful" && config.Stage === "prod" && config.Storage === "relay" && config.Guard == null,
  "Expected the active production Lessons SQLite verification function and dedicated runtime role");
}

function aws(...args) {
  try {
    return JSON.parse(execFileSync("aws", [...args, "--region", "us-east-2", "--output", "json", "--no-cli-pager"],
      { stdio: ["ignore", "pipe", "pipe"], encoding: "utf8" }));
  } catch {
    throw Error("Lessons release probe failed: " + args.slice(0, 2).join(" "));
  }
}

export function probe(env, invoke, git) {
  assert(env.GITHUB_ACTIONS === "true" && env.GITHUB_REPOSITORY === "ChurchApps/LessonsApi" && env.AWS_REGION === "us-east-2");
  assert(git("rev-parse", "HEAD") === env.GITHUB_SHA);
  if (env.GITHUB_REF !== "refs/heads/main") {
    assert(env.GITHUB_EVENT_NAME === "release" && env.GITHUB_REF.startsWith("refs/tags/"));
    git("merge-base", "--is-ancestor", "HEAD", "refs/remotes/origin/main");
  }
  const caller = invoke("sts", "get-caller-identity");
  assert(caller.Account === account && caller.Arn === "arn:aws:sts::" + account
    + ":assumed-role/github-lessons-api-Prod-release/release-" + env.GITHUB_RUN_ID, "Unexpected release identity");
  checkTarget(invoke("lambda", "get-function-configuration", "--function-name", fn, "--query",
    "{FunctionArn:FunctionArn,Role:Role,Handler:Handler,State:State,LastUpdateStatus:LastUpdateStatus,"
    + "Stage:Environment.Variables.APP_ENV,Storage:Environment.Variables.LESSONS_STORAGE,Guard:Environment.Variables.LESSONS_READ_ONLY}"));
  const dir = mkdtempSync(join(tmpdir(), "lessons-version-"));
  try {
    const file = join(dir, "response");
    const result = invoke("lambda", "invoke", "--function-name", fn, "--cli-binary-format", "raw-in-base64-out",
      "--payload", '{"op":"workerVersion"}', file);
    assert(result.StatusCode === 200 && !result.FunctionError, "Lessons worker health failed");
    const response = JSON.parse(readFileSync(file));
    const required = pending(response);
    console.log("Lessons SQLite version", response.version, "target", history.length, "upgrade required", required);
    return required;
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();
  const required = probe(process.env, aws, git);
  appendFileSync(process.env.GITHUB_OUTPUT, "required=" + required + "\n");
}
