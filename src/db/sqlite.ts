import { createHmac, randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { InvokeCommand, LambdaClient } from "@aws-sdk/client-lambda";
import { AwsHelper } from "@churchapps/apihelper";
import { Kysely, SqliteDialect, type Driver, type DatabaseConnection, type CompiledQuery, type QueryResult } from "kysely";
import type { Database } from "./DatabaseTypes";

type Request = { op: "query" | "begin" | "commit" | "rollback" | "health"; session?: string; sql?: string; args?: unknown[] };
type Reply = {
  ok: boolean; code?: string; version?: number; changes?: number; lastInsertRowid?: number;
  rows?: Record<string, unknown>[]; fields?: { name: string; type: string | null }[];
};
export type Transport = (input: Request & { module: "lessons" }) => Promise<Reply>;
type Service = { execute: Transport; close: () => Promise<void> };

export function storage() {
  const mode = process.env.LESSONS_STORAGE || "sqlite";
  if (mode !== "sqlite" && mode !== "relay") throw new Error("Unknown Lessons storage");
  if (mode !== "relay" && (process.env.APP_ENV === "prod" || process.env.AWS_LAMBDA_FUNCTION_NAME)) throw new Error("Production requires the SQLite relay");
  if (mode === "relay" && process.env.APP_ENV !== "prod") throw new Error("Lessons relay disabled");
  return mode;
}

let local: Promise<Service>;
let signer: Promise<string>;
let lambda: LambdaClient;
async function connectLocal(): Promise<Service> {
  const file = process.env.LESSONS_SQLITE_FILE;
  if (!file) throw new Error("Missing LESSONS_SQLITE_FILE");
  const worker = await import(pathToFileURL(resolve("deploy/sqlite/schema.mjs")).href);
  return worker.service(resolve(file));
}

const transport: Transport = async input => {
  if (storage() === "sqlite") {
    local ??= connectLocal().catch(err => { local = undefined; throw err; });
    return (await local).execute(input);
  }
  if (storage() !== "relay" || process.env.APP_ENV !== "prod") throw new Error("Lessons relay disabled");
  // Concurrent catalogue queries share a single in-flight SSM lookup on cold start.
  signer ??= AwsHelper.readParameter("/prod/lessonsApi/sqliteSigningKey").then(secret => {
    if (!/^[a-f0-9]{64}$/.test(secret)) throw new Error("Missing Lessons relay credential");
    return secret;
  }).catch(error => {
    signer = undefined;
    throw error;
  });
  const key = await signer;
  lambda ??= new LambdaClient({ region: "us-east-2", maxAttempts: 1 });
  const body = JSON.stringify({ input, until: Date.now() + 15000 });
  const mac = createHmac("sha256", key).update(body).digest("hex");
  const reply = await lambda.send(new InvokeCommand({ FunctionName: "lessons-api-Prod-sqlite", Payload: Buffer.from(JSON.stringify({ body, mac })) }), { abortSignal: AbortSignal.timeout(12000) });
  if (reply.FunctionError || !reply.Payload) throw new Error("Lessons relay unavailable");
  return JSON.parse(Buffer.from(reply.Payload).toString());
};

export async function schemaHistory(): Promise<{ file: string; digest: string }[]> {
  if (process.env.AWS_LAMBDA_FUNCTION_NAME) {
    return JSON.parse(readFileSync(new URL("../lessons-schema.json", import.meta.url), "utf8"));
  }
  return (await import(pathToFileURL(resolve("deploy/sqlite/schema.mjs")).href)).history;
}

export async function workerVersion() {
  const status = await transport({ module: "lessons", op: "health" });
  if (!status.ok || !Number.isSafeInteger(status.version) || status.version < 1) throw new Error("Invalid Lessons worker schema");
  return status.version;
}

export async function checkSchema() {
  const version = await workerVersion();
  if (version !== (await schemaHistory()).length) throw new Error("Incompatible Lessons worker schema");
  return version;
}

function bind(v: unknown) {
  if (v instanceof Date) return v.toISOString().slice(0, 19).replace("T", " ");
  if (typeof v === "boolean") return Number(v);
  if (typeof v === "bigint") return v.toString();
  return v ?? null;
}

class Connection implements DatabaseConnection {
  session?: string;
  constructor(private send: Transport) {}
  async request(input: Request) {
    const result = await this.send({ module: "lessons", session: this.session, ...input });
    if (!result.ok) throw Object.assign(new Error("Lessons database request failed: " + result.code), { code: result.code });
    return result;
  }
  async executeQuery<R>(query: CompiledQuery): Promise<QueryResult<R>> {
    const result = await this.request({ op: "query", sql: query.sql, args: query.parameters.map(bind) });
    if (!result.rows) {
      return {
        rows: [],
        numAffectedRows: BigInt(result.changes ?? 0),
        insertId: result.lastInsertRowid === undefined ? undefined : BigInt(result.lastInsertRowid)
      };
    }
    for (const row of result.rows) {
      for (const { name, type } of result.fields || []) {
        const value = row[name];
        // The previous BIT(1) decoder returned false for NULL. Preserve that API contract.
        if (type === "BIT") row[name] = Boolean(value);
        if (value == null) continue;
        if ((type === "DATE" || type === "DATETIME" || name === "lastDownload") && typeof value === "string") {
          const iso = value.length === 10 ? value + "T00:00:00" : value.replace(" ", "T");
          row[name] = new Date(/Z$|[+-]\d\d:\d\d$/.test(iso) ? iso : iso + "Z");
        }
      }
    }
    return { rows: result.rows as R[] };
  }
  async *streamQuery<R>(_query: CompiledQuery): AsyncIterableIterator<QueryResult<R>> {
    throw new Error("Lessons gateway does not support streaming");
  }
}

class GatewayDialect extends SqliteDialect {
  constructor(private send: Transport) {
    super({ database: async () => { throw new Error("Use the gateway driver"); } });
  }
  override createDriver(): Driver {
    const send = this.send;
    return {
      async init() {},
      async acquireConnection() { return new Connection(send); },
      async beginTransaction(c: Connection) {
        c.session = randomUUID();
        await c.request({ op: "begin" });
      },
      async commitTransaction(c: Connection) { await c.request({ op: "commit" }); c.session = undefined; },
      async rollbackTransaction(c: Connection) { await c.request({ op: "rollback" }); c.session = undefined; },
      async releaseConnection() {},
      async destroy() {
        if (send === transport && local) { await (await local).close(); local = undefined; }
      }
    };
  }
}

export function sqliteDb(send: Transport = transport) {
  return new Kysely<Database>({ dialect: new GatewayDialect(send) });
}
