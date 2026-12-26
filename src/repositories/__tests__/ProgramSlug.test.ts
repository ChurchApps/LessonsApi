import { describe, it, mock, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { DatabaseSync } from "node:sqlite";

mock.module("../../helpers", { exports: { UniqueIdHelper: { shortId: () => "gen", isMissing: (id?: string) => !id } } });

const dir = mkdtempSync(join(tmpdir(), "lessons-slug-"));
process.env.LESSONS_STORAGE = "sqlite";
process.env.LESSONS_SQLITE_FILE = join(dir, "test.sqlite");

const { ProgramRepository } = await import("../ProgramRepository");

describe("ProgramRepository.loadPublicBySlug", () => {
  before(async () => {
    const { upgrade } = await import(pathToFileURL(join(process.cwd(), "deploy/sqlite/schema.mjs")).href);
    const db = new DatabaseSync(process.env.LESSONS_SQLITE_FILE);
    upgrade(db, { initialize: true });
    db.exec(`
      INSERT INTO providers (id, churchId, name, live) VALUES ('listed', 'c1', 'Listed', 1), ('other', 'c2', 'Other', 0);
      INSERT INTO programs (id, churchId, providerId, name, slug, live) VALUES
        ('a-copy', 'c2', 'other', 'Copy', 'kids', 1),
        ('b-real', 'c1', 'listed', 'Kids', 'kids', 1),
        ('c-orphan', 'c3', NULL, 'Orphan', 'kids', 1),
        ('d-alone', 'c2', 'other', 'Alone', 'alone', 1),
        ('e-draft', 'c1', 'listed', 'Draft', 'draft', 0);
    `);
    db.close();
  });
  after(() => rmSync(dir, { recursive: true, force: true }));

  it("serves the listed provider's program when another church uses the same slug", async () => {
    const program = await new ProgramRepository().loadPublicBySlug("kids");
    assert.strictEqual(program.id, "b-real");
    assert.strictEqual(program.name, "Kids");
  });

  it("still opens an unlisted provider's program by its own address, and never a draft", async () => {
    assert.strictEqual((await new ProgramRepository().loadPublicBySlug("alone")).id, "d-alone");
    assert.strictEqual(await new ProgramRepository().loadPublicBySlug("draft"), undefined);
  });
});
