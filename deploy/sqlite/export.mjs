// Temporary Lambda in the same network as LessonsApi. Only the one-time,
// signed upload form whose digest was configured by the runner can be used.
import { GetParameterCommand, SSMClient } from "@aws-sdk/client-ssm";
import { createHash, randomUUID } from "node:crypto";
import { readFileSync, rmSync } from "node:fs";
import { transfer } from "./transfer.mjs";
import assert from "node:assert/strict";

export async function handler(form) {
  const file = "/tmp/" + randomUUID() + ".sqlite";
  try {
    assert.equal(createHash("sha256").update(JSON.stringify(form)).digest("hex"), process.env.CHALLENGE);
    const result = await new SSMClient().send(
      new GetParameterCommand({
        Name: "/prod/lessonsApi/connectionString",
        WithDecryption: true,
      })
    );
    const uri = result.Parameter.Value;
    assert(!/demo|staging|localhost/i.test(new URL(uri).hostname + new URL(uri).pathname));
    const stats = await transfer(uri, file);
    assert(stats.rows > 0 && stats.bytes < 512 * 1024 * 1024);
    const buf = readFileSync(file);
    const body = new FormData();
    for (const [k, v] of Object.entries(form.fields)) body.append(k, v);
    body.append("file", new Blob([buf]), "lessons.sqlite");
    const res = await fetch(form.url, { method: "POST", body, redirect: "error" });
    assert(res.ok);
    return { ...stats, digest: createHash("sha256").update(buf).digest("hex") };
  } catch (e) {
    return { error: String(e.code || "EXPORT_FAILED").slice(0, 48) };
  } finally {
    rmSync(file, { force: true });
  }
}
