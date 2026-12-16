// Exercise the production JS distribution in an isolated directory. No .env, AWS credentials or demo seed.
import test from "node:test";
import { cpSync, mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync, renameSync, statSync } from "node:fs";
import { createServer } from "node:net";
import { once } from "node:events";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { join, resolve, dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import assert from "node:assert/strict";

test("self-host without credentials from AWS, serve local content and preserve database across restarts", {timeout:30000}, async t => {
  const cwd = mkdtempSync(join(tmpdir(), "lessons-server-"));
  const dir = join(cwd, "data");
  const file = join(dir, "lessons.sqlite");
  const jwt = join(cwd, "jwt");
  const key = join(cwd, "key");
  let child;
  t.after(() => {
    if (child?.exitCode === null) child.kill("SIGKILL");
    rmSync(cwd, { recursive:true, force:true });
  });
  for (const src of ["dist", "config/selfhost.json", "deploy/sqlite/local.mjs", "deploy/sqlite/schema.mjs",
    "deploy/sqlite/gateway.mjs", "deploy/sqlite/migrations", "package.json"]) {
    mkdirSync(dirname(join(cwd, src)), {recursive:true});
    cpSync(src, join(cwd, src), {recursive:true});
  }
  symlinkSync(resolve(".deploy/runtime/node_modules"), join(cwd, "node_modules"));
  symlinkSync(join(dir, "content"), join(cwd, "content"));
  writeFileSync(jwt, randomBytes(32).toString("hex"));
  writeFileSync(key, randomBytes(16).toString("hex"));
  const listener = createServer().listen(0, "127.0.0.1");
  await once(listener,"listening");
  const port = listener.address().port;
  listener.close();
  await once(listener, "close");
  const url = "http://127.0.0.1:" + port;
  const env = { PORT:String(port), APP_ENV:"selfhost", LESSONS_STORAGE:"sqlite", LESSONS_SQLITE_FILE:file,
    ENCRYPTION_KEY_FILE:key, JWT_SECRET_FILE:jwt, CONTENT_ROOT:url+"/content", AWS_EC2_METADATA_DISABLED:"true" };
  const start = () => {
    child = spawn(process.execPath, ["deploy/sqlite/local.mjs"], {cwd, env});
    return new Promise((resolve, reject) => {
      let err = "";
      child.stderr.on("data", x => err += x);
      child.once("exit", () => reject(Error(err)));
      child.stdout.on("data", x => { if (String(x).includes("Server running")) resolve(); });
    });
  };
  const stop = async () => {
    const exited = once(child, "exit");
    child.kill("SIGTERM");
    assert.equal((await exited)[0],0);
  };
  for (const n of [0,1]) {
    await start();
    assert.equal((await (await fetch(url + "/health")).json()).status,"healthy");
    const items = await (await fetch(url + "/programs/public")).json();
    assert.equal(items.length, n);
    assert.equal((await fetch(url + "/content/lessons.sqlite")).status,404);
    writeFileSync(join(dir,"content","test.txt"), "local");
    assert.equal(await (await fetch(url + "/content/test.txt")).text(),"local");
    await stop();
    if (!n) {
      assert.equal(statSync(file).mode & 0o777,0o600);
      const db = new DatabaseSync(file);
      db.exec("INSERT INTO providers(id,churchId,live) VALUES('p','c',1); INSERT INTO programs(id,churchId,providerId,name,live) VALUES('a','c','p','東京',1)");
      db.close();
    }
  }
  renameSync(file,file+".moved");
  await assert.rejects(start(), /Lessons database missing/);
});
