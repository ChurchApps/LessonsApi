import { describe, it, mock } from "node:test";
import assert from "node:assert/strict";

mock.module("../../repositories", { exports: { Repositories: {} } });
mock.module("../Environment", { exports: { Environment: {} } });

const { MauticHelper } = await import("../MauticHelper");

const working = {
  ark: "ark_last_download",
  "next-level": "next_level_last_download",
  "west-ridge": "west_ridge_last_download",
  "faith-kidz": "faith_kidz_last_download"
};

const overLength = ["high-voltage", "ark-preschool", "forministryresources", "following-jesus-together"];

describe("MauticHelper.fieldAlias", () => {
  it("leaves already-working aliases unchanged", () => {
    Object.entries(working).forEach(([slug, alias]) => assert.strictEqual(MauticHelper.fieldAlias(slug), alias));
  });

  it("keeps long slugs within Mautic's 25-char alias limit", () => {
    overLength.forEach((slug) => assert.ok(MauticHelper.fieldAlias(slug).length <= 25));
  });

  it("produces a distinct alias per program", () => {
    const slugs = [...Object.keys(working), ...overLength];
    assert.strictEqual(new Set(slugs.map(MauticHelper.fieldAlias)).size, slugs.length);
  });
});
