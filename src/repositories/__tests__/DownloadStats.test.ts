import { describe, it, mock, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { DatabaseSync } from "node:sqlite";

mock.module("../../helpers", { exports: { UniqueIdHelper: { shortId: () => "gen", isMissing: (id?: string) => !id } } });

const dir = mkdtempSync(join(tmpdir(), "lessons-stats-"));
process.env.LESSONS_STORAGE = "sqlite";
process.env.LESSONS_SQLITE_FILE = join(dir, "test.sqlite");

const { DownloadRepository } = await import("../DownloadRepository");

describe("DownloadRepository.uniqueChurches", () => {
  before(async () => {
    const { upgrade } = await import(pathToFileURL(join(process.cwd(), "deploy/sqlite/schema.mjs")).href);
    const db = new DatabaseSync(process.env.LESSONS_SQLITE_FILE);
    upgrade(db, { initialize: true });
    db.exec(`
      INSERT INTO programs (id, churchId) VALUES ('p1', 'provider');
      INSERT INTO studies (id, churchId, programId) VALUES ('s1', 'provider', 'p1');
      INSERT INTO lessons (id, churchId, studyId) VALUES ('l1', 'provider', 's1');
    `);
    const insert = db.prepare("INSERT INTO downloads (id, lessonId, churchId, downloadDate) VALUES (?, 'l1', ?, '2026-01-02 10:00:00')");
    ["provider", "viewer", "", null].forEach((churchId, i) => insert.run("d" + i, churchId));
    db.close();
  });
  after(() => rmSync(dir, { recursive: true, force: true }));

  it("lists churches that used the program, not its own provider or signed-out plays", async () => {
    const rows = await new DownloadRepository().uniqueChurches("p1", new Date("2026-01-01T00:00:00Z"), new Date("2026-01-31T00:00:00Z"));
    assert.deepEqual(rows, [{ churchId: "viewer" }]);
  });
});
