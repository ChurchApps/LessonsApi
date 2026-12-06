import { type Kysely, sql } from "kysely";

// Production predates migration history and never got these two tables from the initial
// schema, so the add-on playlist routes failed there. Same definitions as the initial schema;
// IF NOT EXISTS makes this a no-op on every database that already has them.
export async function up(db: Kysely<any>): Promise<void> {
  await db.schema
    .createTable("addOnPlaylists")
    .ifNotExists()
    .addColumn("id", sql`char(11)`, (col) => col.notNull().primaryKey())
    .addColumn("churchId", sql`char(11)`)
    .addColumn("providerId", sql`char(11)`)
    .addColumn("name", sql`varchar(45)`)
    .modifyEnd(sql`ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`)
    .execute();

  await db.schema
    .createTable("addOnPlaylistItems")
    .ifNotExists()
    .addColumn("id", sql`char(11)`, (col) => col.notNull().primaryKey())
    .addColumn("churchId", sql`char(11)`)
    .addColumn("playlistId", sql`char(11)`)
    .addColumn("addOnId", sql`char(11)`)
    .addColumn("sort", sql`float`)
    .modifyEnd(sql`ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`)
    .execute();
}

// The tables belong to the initial schema everywhere else; its down() drops them.
export async function down(): Promise<void> {}
