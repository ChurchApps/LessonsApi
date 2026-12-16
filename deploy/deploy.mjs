// Deploys LessonsApi with plain CloudFormation (replaces the Serverless Framework: same stack, same logical IDs).
// Needs only Node built-ins and the AWS CLI (preinstalled on GitHub-hosted runners).
//
//   node deploy/deploy.mjs package   --stage Prod   zip the code and render the template into .deploy/ (no AWS)
//   node deploy/deploy.mjs plan      --stage Prod   package, create a change set, print it, run the gate, check env, delete it
//   node deploy/deploy.mjs deploy    --stage Prod   package, upload, change set, gate, execute, wait, check env, record release
//   node deploy/deploy.mjs rollback  --stage Prod (--release <id> | --back <n>) [--plan]   redeploy a recorded release
//   node deploy/deploy.mjs releases  --stage Prod   list recorded releases (newest first)
//   node deploy/deploy.mjs check-env --stage Prod   compare the live functions' config with this build (names + hashes only)
//
//   --allow-changes "<entry>,<entry>"   let the gate pass these exact changes too (intentional infra changes):
//                                       [Add|Modify|Remove:]<ResourceType>:<LogicalId>, e.g.
//                                       Add:AWS::Events::Rule:FooEventsRuleSchedule1
//
// Run `yarn build && yarn build-runtime` first (the CI workflow does). Prod is the only stage: stack lessons-api-Prod
// in us-east-2. Zips, templates and release records go to the stack's own ServerlessDeploymentBucket under
// cfn/lessons-api/Prod/. There are no SSM values to pass: the functions read their secrets from Parameter Store at
// runtime (src/helpers/Environment.ts), and the only environment variables are APP_ENV and DOTENV_CONFIG_QUIET.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { crc32, deflateRawSync } from "node:zlib";

const SERVICE = "lessons-api";
const STAGES = ["Prod"]; // the Serverless stage name: stack lessons-api-Prod
const REGION = process.env.AWS_REGION || "us-east-2";
const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const OUT = join(ROOT, ".deploy");
// Function package: the compiled app plus the files it reads at runtime. config/ is read by apihelper's
// EnvironmentBase (cwd/config), dist/_migrations by MigrationRunner. There is no layer: node_modules (production
// dependencies only, from `yarn build-runtime`) go into the function zip, as they did under Serverless.
const CODE_FILES = ["lambda.js", "package.json", "config", "dist"];
const RUNTIME_DIR = ".deploy/runtime";
const RUNTIME_SKIP = new Set(["node_modules/.yarn-state.yml"]); // Yarn install state: not needed at runtime

// Change-set gate. Anything not listed here (or in --allow-changes) fails the plan/deploy before it is executed.
// Lambda versions and the API Gateway deployment are immutable and rotate on code/API changes, as they did under
// Serverless.
const ALLOWED = {
  "AWS::Lambda::Function": ["Modify"], // code and config; never a replacement (checked below)
  "AWS::Lambda::Version": ["Add", "Remove"], // DeletionPolicy Retain: removed versions stay published
  "AWS::ApiGateway::Deployment": ["Add", "Remove"]
};
const MAY_REPLACE = new Set(["AWS::Lambda::Version", "AWS::ApiGateway::Deployment"]);

const fail = (msg) => {
  console.error(`\n[deploy] ERROR: ${msg}`);
  process.exit(1);
};
const log = (msg) => console.log(`[deploy] ${msg}`);
const sha256 = (buf, enc = "hex") => createHash("sha256").update(buf).digest(enc);

function aws(args, { json = true, allowFail = false } = {}) {
  try {
    const out = execFileSync("aws", [...args, "--region", REGION, ...(json ? ["--output", "json"] : [])], {
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
      stdio: ["ignore", "pipe", "pipe"]
    });
    return json && out.trim() ? JSON.parse(out) : out;
  } catch (e) {
    if (allowFail) return null;
    fail(`aws ${args.slice(0, 2).join(" ")} failed:\n${(e.stderr || e.message).toString().trim()}`);
  }
}

// ---------- packaging (deterministic: sorted entries, fixed timestamps and modes, so equal input = equal zip) ----------

function listFiles(base, rel, skip, out) {
  const abs = join(base, rel);
  const st = statSync(abs); // follows symlinks (node_modules/.bin), as Serverless did
  if (st.isDirectory()) {
    for (const name of readdirSync(abs).sort()) {
      const child = rel ? `${rel}/${name}` : name;
      if (!skip.has(child)) listFiles(base, child, skip, out);
    }
  } else if (st.isFile()) out.push({ name: rel, mode: st.mode & 0o111 ? 0o755 : 0o644 });
  return out;
}

function zip(base, entries) {
  const locals = [];
  const central = [];
  let offset = 0;
  const DOS_DATE = (0 << 9) | (1 << 5) | 1; // 1980-01-01 00:00
  for (const e of [...entries].sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const data = readFileSync(join(base, e.from || "", e.name));
    const comp = deflateRawSync(data, { level: 9 });
    const name = Buffer.from(e.name, "utf8");
    const crc = crc32(data);
    const hdr = Buffer.alloc(30);
    hdr.writeUInt32LE(0x04034b50, 0);
    hdr.writeUInt16LE(20, 4);
    hdr.writeUInt16LE(0x0800, 6); // UTF-8 names
    hdr.writeUInt16LE(8, 8); // deflate
    hdr.writeUInt16LE(0, 10);
    hdr.writeUInt16LE(DOS_DATE, 12);
    hdr.writeUInt32LE(crc, 14);
    hdr.writeUInt32LE(comp.length, 18);
    hdr.writeUInt32LE(data.length, 22);
    hdr.writeUInt16LE(name.length, 26);
    hdr.writeUInt16LE(0, 28);
    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(0x02014b50, 0);
    cen.writeUInt16LE(0x0314, 4); // made by Unix, so the external attributes carry the file mode
    cen.writeUInt16LE(20, 6);
    cen.writeUInt16LE(0x0800, 8);
    cen.writeUInt16LE(8, 10);
    cen.writeUInt16LE(0, 12);
    cen.writeUInt16LE(DOS_DATE, 14);
    cen.writeUInt32LE(crc, 16);
    cen.writeUInt32LE(comp.length, 20);
    cen.writeUInt32LE(data.length, 24);
    cen.writeUInt16LE(name.length, 28);
    cen.writeUInt32LE(((0o100000 | e.mode) << 16) >>> 0, 38);
    cen.writeUInt32LE(offset, 42);
    locals.push(hdr, name, comp);
    central.push(cen, name);
    offset += hdr.length + name.length + comp.length;
  }
  const cenSize = central.reduce((n, b) => n + b.length, 0);
  const count = entries.length;
  if (count > 0xffff || offset > 0xffffffff) fail("zip too large for a non-Zip64 archive");
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(count, 8);
  end.writeUInt16LE(count, 10);
  end.writeUInt32LE(cenSize, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, ...central, end]);
}

function packageArtifacts() {
  for (const f of ["dist/App.js", "dist/_migrations", "lambda.js", `${RUNTIME_DIR}/node_modules`]) {
    try {
      statSync(join(ROOT, f));
    } catch {
      fail(`${f} is missing: run yarn build && yarn build-runtime first`);
    }
  }
  // Two roots, one zip: the app files from the repo, node_modules from the production install.
  const app = CODE_FILES.flatMap((f) => listFiles(ROOT, f, new Set(), []));
  const deps = listFiles(join(ROOT, RUNTIME_DIR), "node_modules", RUNTIME_SKIP, []).map((e) => ({ ...e, from: RUNTIME_DIR }));
  const code = zip(ROOT, [...app, ...deps]);
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, "lessons-api.zip"), code);
  log(`lessons-api.zip ${(code.length / 1e6).toFixed(1)} MB (${app.length} app files, ${deps.length} node_modules files)`);
  return { code };
}

// ---------- template ----------

const loadSource = () => JSON.parse(readFileSync(join(ROOT, "deploy/template.json"), "utf8"));

// Evaluates the intrinsics that only depend on parameters (Ref <param>, Fn::Sub, Fn::FindInMap, Fn::If, Fn::Equals)
// and leaves resource references alone. Used for hashing, the env check and the offline review copy, never for the
// template CloudFormation receives.
function resolve(v, t, params) {
  const NO_VALUE = resolve.NO_VALUE;
  const r = (x) => resolve(x, t, params);
  if (Array.isArray(v)) return v.map(r).filter((x) => x !== NO_VALUE);
  if (!v || typeof v !== "object") return v;
  if (typeof v.Ref === "string") {
    if (v.Ref === "AWS::NoValue") return NO_VALUE;
    return v.Ref in params ? params[v.Ref] : v;
  }
  if (v["Fn::FindInMap"]) {
    const [m, k1, k2] = v["Fn::FindInMap"].map(r);
    return typeof k1 === "string" ? t.Mappings[m][k1][k2] : v;
  }
  if (v["Fn::Equals"]) {
    const [a, b] = v["Fn::Equals"].map(r);
    return a === b;
  }
  if (v["Fn::If"]) {
    const [cond, yes, no] = v["Fn::If"];
    return r(resolve(t.Conditions[cond], t, params) === true ? yes : no);
  }
  if (v["Fn::Sub"] !== undefined) {
    const [str, vars] = Array.isArray(v["Fn::Sub"]) ? v["Fn::Sub"] : [v["Fn::Sub"], {}];
    const scope = { ...params, ...Object.fromEntries(Object.entries(vars).map(([k, x]) => [k, r(x)])) };
    const s = str.replace(/\$\{([\w:.]+)\}/g, (m, k) => (typeof scope[k] === "string" ? scope[k] : m));
    return s.includes("${") ? { "Fn::Sub": s } : s;
  }
  const out = {};
  for (const [k, x] of Object.entries(v)) {
    const y = r(x);
    if (y !== NO_VALUE) out[k] = y;
  }
  return out;
}
resolve.NO_VALUE = Symbol("AWS::NoValue");

// Logical IDs: the source template uses plain names for the resources Serverless gave hashed or timestamped IDs.
//  - <Fn>LambdaVersion           -> <Fn>LambdaVersion<hash of function config + parameters> (new code/config = new version)
//  - ApiGatewayDeployment        -> ApiGatewayDeployment<hash of the REST API resources> (redeploys the stage when they
//                                   change; Serverless used a timestamp, so it rotated on every deploy)
function renderTemplate(source, stage, params) {
  const t = JSON.parse(JSON.stringify(source));
  const rename = {};
  const renamed = (id) => rename[id] || id;
  const resolved = (x) => resolve(x, t, params);
  for (const [id, r] of Object.entries(t.Resources)) {
    if (r.Type === "AWS::Lambda::Version") {
      const fnId = r.Properties.FunctionName.Ref;
      const fn = { ...t.Resources[fnId].Properties, Code: undefined };
      const hash = sha256(JSON.stringify({ fn: resolved(fn), params }), "base64").replace(/[^A-Za-z0-9]/g, "");
      rename[id] = `${id}${hash}`;
    }
  }
  const restParts = Object.fromEntries(
    Object.entries(t.Resources).filter(([, r]) => r.Type.startsWith("AWS::ApiGateway::") && r.Type !== "AWS::ApiGateway::Deployment")
  );
  rename.ApiGatewayDeployment = `ApiGatewayDeployment${sha256(JSON.stringify(resolved(restParts))).slice(0, 16)}`;

  const swapRefs = (v) => {
    if (Array.isArray(v)) return v.map(swapRefs);
    if (v && typeof v === "object") {
      if (typeof v.Ref === "string" && rename[v.Ref]) return { Ref: rename[v.Ref] };
      if (Array.isArray(v["Fn::GetAtt"]) && rename[v["Fn::GetAtt"][0]]) return { "Fn::GetAtt": [rename[v["Fn::GetAtt"][0]], v["Fn::GetAtt"][1]] };
      return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, swapRefs(x)]));
    }
    return v;
  };
  const resources = {};
  for (const [id, r] of Object.entries(t.Resources)) {
    const out = swapRefs(r);
    if (out.DependsOn) out.DependsOn = (Array.isArray(out.DependsOn) ? out.DependsOn : [out.DependsOn]).map(renamed);
    resources[renamed(id)] = out;
  }
  return { ...t, Resources: resources, Outputs: swapRefs(t.Outputs) };
}

// A regular release inherits the current backend. An old release must never
// silently redirect traffic to the stale source after the SQLite transition.
function currentStorage(source, cutover = false) {
  const functions = Object.values(source.Resources).filter(r => r.Type === "AWS::Lambda::Function");
  if (functions.length !== 5) fail("Review Lessons writers before changing the storage deployment");
  const modes = new Set(functions.map(({ Properties: fn }) => {
    const config = aws(["lambda", "get-function-configuration", "--function-name", fn.FunctionName]);
    if (cutover && aws(["lambda", "get-function-concurrency", "--function-name", fn.FunctionName]).ReservedConcurrentExecutions !== 0)
      fail("All Lessons functions must be paused for cutover");
    return config.Environment?.Variables?.LESSONS_STORAGE ?? "mysql";
  }));
  if (modes.size !== 1 || (!modes.has("mysql") && !modes.has("relay"))) fail("Inconsistent Lessons backend");
  return [...modes][0];
}

function buildRelease(stage, { offline = false } = {}) {
  const source = loadSource();
  const cutover = process.env.LESSONS_CUTOVER === "relay";
  if (cutover && !offline && (process.env.GITHUB_REF !== "refs/heads/main" || process.env.GITHUB_REPOSITORY !== "ChurchApps/LessonsApi"))
    fail("Use the guarded storage workflow");
  const current = offline ? "mysql" : currentStorage(source, cutover);
  if (current === "relay" || cutover) {
    for (const r of Object.values(source.Resources)) {
      if (r.Type === "AWS::Lambda::Function") r.Properties.Environment.Variables.LESSONS_STORAGE = "relay";
    }
  }
  const { code } = packageArtifacts();
  const params = {
    CodeS3Key: `cfn/${SERVICE}/${stage}/lessons-api-${sha256(code)}.zip`,
    CodeSha256: sha256(code, "base64")
  };
  const template = renderTemplate(source, stage, params);
  writeFileSync(join(OUT, "template.json"), JSON.stringify(template, null, 2) + "\n");
  writeFileSync(join(OUT, "parameters.json"), JSON.stringify(params, null, 2) + "\n");
  if (offline) {
    // Parameters filled in: what the stack gets, for review.
    const r = resolve(template, source, params);
    writeFileSync(join(OUT, "resolved-template.json"), JSON.stringify(r, null, 2) + "\n");
  }
  log(`rendered .deploy/template.json for ${stackName(stage)}`);
  return { template, params, source };
}

// ---------- CloudFormation ----------

const stackName = (stage) => `${SERVICE}-${stage}`;

function deploymentBucket(stage) {
  const r = aws(["cloudformation", "describe-stack-resource", "--stack-name", stackName(stage), "--logical-resource-id", "ServerlessDeploymentBucket"]);
  return r.StackResourceDetail.PhysicalResourceId;
}

function createChangeSet(stage, bucket, template, params) {
  const stack = stackName(stage);
  const name = `${stack}-cfn-${Date.now()}`;
  // The template goes through the deployment bucket, as with Serverless. It is about 17 KB, under the 51,200-byte
  // TemplateBody limit, but the bucket has no such limit as functions are added.
  const body = JSON.stringify(template);
  const tplKey = `cfn/${SERVICE}/${stage}/templates/${sha256(body)}.json`;
  const tplFile = join(OUT, "changeset-template.json");
  writeFileSync(tplFile, body);
  upload(bucket, tplKey, tplFile, "application/json");
  const paramFile = join(OUT, "changeset-parameters.json"); // written to a file for the CLI, deleted right after use
  writeFileSync(paramFile, JSON.stringify(Object.entries(params).map(([ParameterKey, ParameterValue]) => ({ ParameterKey, ParameterValue }))), { mode: 0o600 });
  try {
    aws([
      "cloudformation", "create-change-set",
      "--stack-name", stack,
      "--change-set-name", name,
      "--change-set-type", "UPDATE", // never creates a stack: fails if lessons-api-<Stage> doesn't exist
      "--template-url", `https://${bucket}.s3.${REGION}.amazonaws.com/${tplKey}`,
      "--parameters", `file://${paramFile}`,
      "--capabilities", "CAPABILITY_IAM", "CAPABILITY_NAMED_IAM",
      "--tags", `Key=STAGE,Value=${stage}` // the tag Serverless set
    ]);
  } finally {
    rmSync(paramFile, { force: true });
  }
  log(`created change set ${name}, waiting for it`);
  aws(["cloudformation", "wait", "change-set-create-complete", "--stack-name", stack, "--change-set-name", name], { json: false, allowFail: true });
  let cs = aws(["cloudformation", "describe-change-set", "--stack-name", stack, "--change-set-name", name]);
  const changes = [...cs.Changes];
  while (cs.NextToken) {
    cs = aws(["cloudformation", "describe-change-set", "--stack-name", stack, "--change-set-name", name, "--next-token", cs.NextToken]);
    changes.push(...cs.Changes);
  }
  return { name, status: cs.Status, reason: cs.StatusReason || "", changes };
}

function deleteChangeSet(stage, name) {
  aws(["cloudformation", "delete-change-set", "--stack-name", stackName(stage), "--change-set-name", name], { json: false });
  log(`deleted change set ${name}`);
}

// "--allow-changes" entries: [Action:]<ResourceType>:<LogicalId>
function parseAllowChanges(spec) {
  return (spec || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((entry) => {
      const m = entry.match(/^(?:(Add|Modify|Remove):)?(AWS::\w+::\w+):(\w+)$/);
      if (!m) fail(`--allow-changes entry "${entry}" is not [Add|Modify|Remove:]<ResourceType>:<LogicalId>`);
      return { entry, action: m[1] || null, type: m[2], id: m[3], used: false };
    });
}

// Prints every change (attribute names only, never property values, so no environment values reach the log)
// and returns the list of gate violations.
function reviewChanges(changes, allowList) {
  const problems = [];
  // CloudFormation flags everything that reads a modified resource's attributes as a possible ("Dynamic") change.
  // A Lambda function updated in place keeps its ARN, so changes caused only by <Function>.Arn are no-ops.
  // The same holds one step further: a resource (e.g. a timer's Events rule) whose only change is such a no-op is
  // updated in place too, so its ARN is stable as well (its Lambda permission re-reads <Rule>.Arn).
  const all = changes.map((x) => x.ResourceChange);
  const stableArn = new Set(all.filter((c) => c.ResourceType === "AWS::Lambda::Function" && c.Action === "Modify" && c.Replacement === "False").map((c) => c.LogicalResourceId));
  const onlyStableArnKnockOn = (c) =>
    c.Action === "Modify" &&
    c.Details?.length > 0 &&
    c.Details.every((d) => d.Evaluation === "Dynamic" && d.ChangeSource === "ResourceAttribute" && /^(\w+)\.Arn$/.test(d.CausingEntity || "") && stableArn.has(d.CausingEntity.split(".")[0]));
  for (let grew = true; grew; ) {
    grew = false;
    for (const c of all) {
      if (!stableArn.has(c.LogicalResourceId) && c.Replacement === "False" && onlyStableArnKnockOn(c)) {
        stableArn.add(c.LogicalResourceId);
        grew = true;
      }
    }
  }
  console.log("\n=== Change set ===");
  for (const { ResourceChange: c } of changes) {
    const details = (c.Details || []).map((d) => {
      const t = d.Target || {};
      return `${t.Attribute}${t.Name ? `.${t.Name}` : ""}${t.RequiresRecreation && t.RequiresRecreation !== "Never" ? ` (recreate: ${t.RequiresRecreation})` : ""} <- ${d.ChangeSource || "?"}${d.CausingEntity ? `:${d.CausingEntity}` : ""} [${d.Evaluation}]`;
    });
    console.log(`${c.Action.padEnd(7)} ${c.ResourceType.padEnd(32)} ${c.LogicalResourceId}${c.Replacement ? `  Replacement=${c.Replacement}` : ""}`);
    for (const d of details) console.log(`          ${d}`);
    if (onlyStableArnKnockOn(c)) {
      console.log("          (no-op: only re-reads an ARN that stays the same: updated in place)");
      continue;
    }
    const allowed = ALLOWED[c.ResourceType] || [];
    if (allowed.includes(c.Action) && !(c.Replacement && c.Replacement !== "False" && !MAY_REPLACE.has(c.ResourceType))) continue;
    const override = allowList.find((a) => a.type === c.ResourceType && a.id === c.LogicalResourceId && (!a.action || a.action === c.Action));
    if (override) {
      override.used = true;
      console.log(`          (allowed by --allow-changes ${override.entry})`);
      continue;
    }
    if (!allowed.includes(c.Action)) problems.push(`${c.Action} ${c.ResourceType} ${c.LogicalResourceId} is not an expected change`);
    else problems.push(`${c.LogicalResourceId} would be replaced (Replacement=${c.Replacement})`);
  }
  console.log(`=== ${changes.length} change(s) ===\n`);
  for (const a of allowList) if (!a.used) problems.push(`--allow-changes entry ${a.entry} matched no change in this change set`);
  return problems;
}

function stackEvents(stage, since) {
  const ev = aws(["cloudformation", "describe-stack-events", "--stack-name", stackName(stage), "--max-items", "150"]).StackEvents || [];
  return ev.filter((e) => new Date(e.Timestamp) >= since).reverse();
}

// ---------- live function check (names and sha256 prefixes only) ----------

// Compares every function in the rendered template with what Lambda is running: each environment variable by
// name and value hash, plus the rest of the configuration. Returns the number of differences.
function checkFunctions(stage, { template, params, source }) {
  const r = resolve(template, source, params);
  const physicalIds = {};
  const physical = (id) =>
    (physicalIds[id] ??= aws(["cloudformation", "describe-stack-resource", "--stack-name", stackName(stage), "--logical-resource-id", id]).StackResourceDetail.PhysicalResourceId);
  const h = (v) => (v === undefined ? "(unset)" : sha256(String(v)).slice(0, 12));
  const value = (v) => (v && typeof v === "object" && typeof v.Ref === "string" ? physical(v.Ref) : v);
  let diffs = 0;
  let vars = 0;
  console.log("\n=== Live functions vs this build (environment: name + sha256 prefix, never values) ===");
  for (const [id, res] of Object.entries(r.Resources)) {
    if (res.Type !== "AWS::Lambda::Function") continue;
    const want = res.Properties;
    const live = aws(["lambda", "get-function-configuration", "--function-name", want.FunctionName]);
    const lines = [];
    const wantEnv = Object.fromEntries(Object.entries(want.Environment?.Variables || {}).map(([k, v]) => [k, value(v)]));
    const liveEnv = live.Environment?.Variables || {};
    for (const k of [...new Set([...Object.keys(wantEnv), ...Object.keys(liveEnv)])].sort()) {
      vars++;
      const same = wantEnv[k] === liveEnv[k];
      if (!same) diffs++;
      lines.push(`  ${same ? "same" : "DIFF"}  ${k.padEnd(32)} live ${h(liveEnv[k])}  build ${h(wantEnv[k])}`);
    }
    // A function without LoggingConfig (migrate) gets Lambda's default, plain-text logs.
    const logging = (c) => JSON.stringify({ LogFormat: c.LogFormat, ApplicationLogLevel: c.ApplicationLogLevel, SystemLogLevel: c.SystemLogLevel });
    const cfg = [
      ["Handler", live.Handler, want.Handler],
      ["Runtime", live.Runtime, want.Runtime],
      ["MemorySize", live.MemorySize, want.MemorySize],
      ["Timeout", live.Timeout, want.Timeout],
      ["Role", live.Role, want.Role],
      ["Subnets", (live.VpcConfig?.SubnetIds || []).join(" "), (want.VpcConfig?.SubnetIds || []).join(" ")],
      ["SecurityGroups", (live.VpcConfig?.SecurityGroupIds || []).join(" "), (want.VpcConfig?.SecurityGroupIds || []).join(" ")],
      ["LoggingConfig", logging(live.LoggingConfig || { LogFormat: "Text" }), logging(want.LoggingConfig || { LogFormat: "Text" })],
      ["Layers", (live.Layers || []).map((l) => l.Arn).join(" "), ""]
    ];
    for (const [k, a, b] of cfg) {
      const same = String(a) === String(b);
      if (!same) diffs++;
      lines.push(`  ${same ? "same" : "DIFF"}  ${k.padEnd(32)} live ${a}${same ? "" : `  build ${b}`}`);
    }
    console.log(`${id} (${want.FunctionName})`);
    for (const l of lines) console.log(l);
  }
  console.log(`=== ${vars} environment variables compared, ${diffs} difference(s) ===\n`);
  return diffs;
}

// ---------- S3 ----------

function upload(bucket, key, file, contentType) {
  aws(["s3api", "put-object", "--bucket", bucket, "--key", key, "--body", file, "--server-side-encryption", "AES256", "--content-type", contentType]);
}

const releasesPrefix = (stage) => `cfn/${SERVICE}/${stage}/releases/`;

function listReleases(stage, bucket) {
  const ids = [];
  let token;
  do {
    const r = aws(["s3api", "list-objects-v2", "--bucket", bucket, "--prefix", releasesPrefix(stage), ...(token ? ["--continuation-token", token] : [])]);
    ids.push(...(r?.Contents || []).filter((o) => o.Key.endsWith("/release.json")).map((o) => o.Key.slice(releasesPrefix(stage).length, -"/release.json".length)));
    token = r?.NextContinuationToken;
  } while (token);
  return ids.sort().reverse();
}

// Keeps the artifacts of the newest KEEP releases (the rollback window) and deletes older cfn/ objects.
// Objects Serverless left under serverless/lessons-api/ are not touched.
const KEEP = 10;
function prune(stage, bucket) {
  const releases = listReleases(stage, bucket);
  const keepReleases = new Set(releases.slice(0, KEEP));
  const keepKeys = new Set();
  for (const id of keepReleases) {
    const tmp = join(OUT, "release-read.json");
    aws(["s3api", "get-object", "--bucket", bucket, "--key", `${releasesPrefix(stage)}${id}/release.json`, tmp]);
    const { params } = JSON.parse(readFileSync(tmp, "utf8"));
    keepKeys.add(params.CodeS3Key);
  }
  const all = [];
  let token;
  do {
    const r = aws(["s3api", "list-objects-v2", "--bucket", bucket, "--prefix", `cfn/${SERVICE}/${stage}/`, ...(token ? ["--continuation-token", token] : [])]);
    all.push(...(r?.Contents || []).map((o) => o.Key));
    token = r?.NextContinuationToken;
  } while (token);
  const stale = all.filter((k) => {
    if (k.startsWith(releasesPrefix(stage))) return !keepReleases.has(k.slice(releasesPrefix(stage).length).split("/")[0]);
    return !keepKeys.has(k); // also clears templates/ (only needed while a change set is created)
  });
  for (let i = 0; i < stale.length; i += 500) {
    const file = join(OUT, "delete.json");
    writeFileSync(file, JSON.stringify({ Objects: stale.slice(i, i + 500).map((Key) => ({ Key })), Quiet: true }));
    aws(["s3api", "delete-objects", "--bucket", bucket, "--delete", `file://${file}`]);
  }
  if (stale.length) log(`pruned ${stale.length} old object(s) beyond the newest ${KEEP} releases`);
}

// ---------- commands ----------

function planOrDeploy(stage, release, { execute, record, allowList }) {
  const { template, params } = release;
  const stack = stackName(stage);
  const bucket = deploymentBucket(stage);
  log(`stack ${stack}, deployment bucket ${bucket}`);
  if (execute && record) {
    upload(bucket, params.CodeS3Key, join(OUT, "lessons-api.zip"), "application/zip");
    log(`uploaded ${params.CodeS3Key}`);
  }
  const cs = createChangeSet(stage, bucket, template, params);
  if (cs.status === "FAILED") {
    deleteChangeSet(stage, cs.name);
    if (/didn't contain changes|No updates are to be performed/i.test(cs.reason)) {
      log("no changes: the stack already matches this build");
      if (checkFunctions(stage, release)) fail("live function configuration differs from this build although the stack has no changes");
      return;
    }
    fail(`change set failed: ${cs.reason}`);
  }
  const problems = reviewChanges(cs.changes, allowList);
  if (problems.length) {
    deleteChangeSet(stage, cs.name);
    fail(`change set gate failed, nothing was executed:\n  ${problems.join("\n  ")}`);
  }
  log("change set gate passed");
  if (!execute) {
    deleteChangeSet(stage, cs.name);
    const diffs = checkFunctions(stage, release);
    log(`plan only: change set not executed${diffs ? ` (${diffs} live difference(s) above would be applied)` : ""}`);
    return;
  }
  const started = new Date(Date.now() - 5000);
  aws(["cloudformation", "execute-change-set", "--stack-name", stack, "--change-set-name", cs.name], { json: false });
  log("executing change set, waiting for the stack update");
  const waited = aws(["cloudformation", "wait", "stack-update-complete", "--stack-name", stack], { json: false, allowFail: true });
  const status = aws(["cloudformation", "describe-stacks", "--stack-name", stack]).Stacks[0];
  for (const e of stackEvents(stage, started)) {
    console.log(`  ${e.Timestamp} ${e.LogicalResourceId} ${e.ResourceStatus}${e.ResourceStatusReason ? ` (${e.ResourceStatusReason})` : ""}`);
  }
  if (waited === null || status.StackStatus !== "UPDATE_COMPLETE") fail(`stack ended in ${status.StackStatus}`);
  if (record) {
    // Record the release (template + parameters; the zip is content-addressed) so it can be redeployed.
    const id = `${new Date().toISOString().replace(/[:.]/g, "-")}-${(process.env.GITHUB_SHA || "local").slice(0, 12)}`;
    const file = join(OUT, "release.json");
    writeFileSync(file, JSON.stringify({ id, commit: process.env.GITHUB_SHA || null, template, params }));
    upload(bucket, `${releasesPrefix(stage)}${id}/release.json`, file, "application/json");
    log(`recorded release ${id}`);
    prune(stage, bucket);
  }
  for (const o of status.Outputs || []) if (/^ServiceEndpoint/.test(o.OutputKey)) log(`${o.OutputKey} ${o.OutputValue}`);
  if (checkFunctions(stage, release)) fail("live function configuration differs from the deployed template");
  log(`${stack} updated`);
}

const [cmd, ...rest] = process.argv.slice(2);
const opt = (name) => {
  const i = rest.indexOf(`--${name}`);
  return i >= 0 ? rest[i + 1] : undefined;
};
const stage = opt("stage");
if (!STAGES.includes(stage)) fail(`--stage must be one of ${STAGES.join(", ")}`);
const allowList = parseAllowChanges(opt("allow-changes"));
if (allowList.length) log(`--allow-changes: ${allowList.map((a) => a.entry).join(", ")}`);
mkdirSync(OUT, { recursive: true });

switch (cmd) {
  case "package":
    buildRelease(stage, { offline: true });
    log("wrote .deploy/lessons-api.zip, .deploy/template.json and .deploy/resolved-template.json");
    break;
  case "plan":
    planOrDeploy(stage, buildRelease(stage), { execute: false, allowList });
    break;
  case "deploy":
    planOrDeploy(stage, buildRelease(stage), { execute: true, record: true, allowList });
    break;
  case "check-env":
    if (checkFunctions(stage, buildRelease(stage))) fail("live function configuration differs from this build");
    break;
  case "releases":
    for (const id of listReleases(stage, deploymentBucket(stage))) console.log(id);
    break;
  case "rollback": {
    const bucket = deploymentBucket(stage);
    let id = opt("release");
    if (!id) {
      const back = Number(opt("back"));
      if (!Number.isInteger(back) || back < 1) fail("--release <id> or --back <n> (n >= 1) is required");
      const releases = listReleases(stage, bucket);
      log(`newest releases: ${releases.slice(0, back + 1).join(", ") || "(none)"}`);
      id = releases[back];
      if (!id) fail(`only ${releases.length} release(s) recorded for ${stage}; can't go back ${back}`);
    }
    const file = join(OUT, "release.json");
    aws(["s3api", "get-object", "--bucket", bucket, "--key", `${releasesPrefix(stage)}${id}/release.json`, file]);
    const release = JSON.parse(readFileSync(file, "utf8"));
    const source = release.template;
    const current = currentStorage(loadSource());
    const handlers = Object.values(source.Resources).filter(r => r.Type === "AWS::Lambda::Function");
    if (handlers.length !== 5 || handlers.some(r => (r.Properties.Environment?.Variables?.LESSONS_STORAGE ?? "mysql") !== current))
      fail("This rollback would change the Lessons database. Use a compatible release.");
    const params = release.params;
    log(`rolling ${stackName(stage)} back to release ${id} (commit ${release.commit})`);
    planOrDeploy(stage, { template: release.template, params, source }, { execute: !rest.includes("--plan"), record: false, allowList });
    break;
  }
  default:
    fail("usage: node deploy/deploy.mjs <package|plan|deploy|check-env|releases|rollback> --stage Prod [--release <id> | --back <n>] [--plan] [--allow-changes <list>]");
}
