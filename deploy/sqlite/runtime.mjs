import assert from "node:assert/strict";

const role = "arn:aws:iam::428019619026:role/";
export const dedicated = role + "lessons-api-Prod-sqlite-runtime";
export const legacy = role + "ChurchAppsRole";
const handlers = ["api", "mauticSync", "videoPingback", "zipBundles", "migrate"].map(name => "lessons-api-Prod-" + name);

function validate(fn) {
  const env = fn.Environment?.Variables;
  assert(env?.LESSONS_STORAGE === "relay" && env.APP_ENV === "prod" && env.LESSONS_READ_ONLY == null &&
    !("CONNECTION_STRING" in env) && !Object.values(env).some(value => /^mysql:|\.rds\.amazonaws\.com/i.test(String(value))),
    "Unexpected Lessons storage configuration. Only live SQLite releases are supported.");
  assert([legacy, dedicated].includes(fn.Role), "Unexpected Lessons execution role");
}

// Read the live role even for rollbacks. A release from before the role transition
// can restore compatible code but must never bring back the shared permissions.
export function configureRuntime(template, inspect, adopt = false) {
  const functions = Object.values(template.Resources).filter(r => r.Type === "AWS::Lambda::Function").map(r => r.Properties);
  assert.deepEqual(functions.map(fn => fn.FunctionName).sort(), [...handlers].sort(), "Unexpected Lessons function list");
  const roles = new Set();
  for (const fn of functions) {
    validate(fn);
    if (inspect) {
      const live = inspect(fn.FunctionName);
      validate(live);
      roles.add(live.Role);
    }
  }
  assert(roles.size <= 1, "Mixed Lessons execution roles");
  for (const fn of functions) {
    if (adopt || roles.has(dedicated)) fn.Role = dedicated;
    else if (inspect) fn.Role = legacy;
  }
}
