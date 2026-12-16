// Keep the web handler serving reads even if a CloudFormation update rolls back.
// Only allow writes on SQLite after checking every handler and probing the API.
import assert from "node:assert/strict";

const writers = new Set(["VideoPingbackLambdaFunction", "ZipBundlesLambdaFunction", "MigrateLambdaFunction"]);
const web = "ApiLambdaFunction";

export function configureStorage(source, phase, inspect) {
  const handlers = Object.entries(source.Resources).filter(([, resource]) => resource.Type === "AWS::Lambda::Function");
  assert.deepEqual(new Set(handlers.map(([id]) => id)), new Set([web, "MauticSyncLambdaFunction", ...writers]));
  const modes = new Set();
  let guarded = false;
  for (const [id, { Properties: fn }] of handlers) {
    if (!inspect) continue; // offline package
    const { variables, reservation } = inspect(fn.FunctionName);
    modes.add(variables.LESSONS_STORAGE ?? "mysql");
    if (id === web) guarded = variables.LESSONS_READ_ONLY === "1";
    if (phase) {
      if (writers.has(id)) assert.equal(reservation, 0, "Pause background writers first");
      else assert.equal(reservation, undefined, "Unexpected public or analytics concurrency reservation");
    }
  }
  const backend = inspect ? [...modes][0] : ["open", "fallback"].includes(phase) ? "relay" : "mysql";
  assert(modes.size <= 1 && ["mysql", "relay"].includes(backend), "Inconsistent Lessons backend");
  const allowed = { freeze: "mysql", relay: "mysql", abort: "mysql", open: "relay", fallback: "relay" };
  if (phase) assert.equal(allowed[phase], backend, "Invalid Lessons transition");
  if (inspect)
    assert.equal(
      guarded,
      !!phase && phase !== "freeze",
      "Unexpected read-only state. Inspect the cutover before proceeding."
    );
  const target = phase === "fallback" ? "mysql" : phase === "relay" ? "relay" : backend;
  for (const [id, { Properties: fn }] of handlers) {
    if (target === "relay") fn.Environment.Variables.LESSONS_STORAGE = target;
    if (id === web && ["freeze", "relay", "fallback"].includes(phase)) fn.Environment.Variables.LESSONS_READ_ONLY = "1";
  }
  return target;
}
