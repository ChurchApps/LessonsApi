import { readOnly, guardQueries } from "./readOnly";
import { sqliteDb } from "./sqlite";
import type { Kysely } from "kysely";
import type { Database } from "./DatabaseTypes";

let db: Kysely<Database> | undefined;

export function getDb(): Kysely<Database> {
  if (!db) {
    db = sqliteDb();
    if (readOnly()) db = db.withPlugin(guardQueries);
  }
  return db;
}
