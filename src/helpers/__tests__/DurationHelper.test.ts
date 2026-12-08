import { describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import type { Action, ExternalVideo, Asset, File } from "../../models";

mock.module("../../repositories", { exports: { Repositories: {} } });

const { DurationHelper } = await import("../DurationHelper");

const action = (overrides: Partial<Action>): Action => ({ ...overrides });

describe("DurationHelper.calculateSeconds", () => {
  it("uses the external video length for Play actions", () => {
    const videos: ExternalVideo[] = [{ id: "v1", seconds: 95 } as ExternalVideo];
    assert.strictEqual(DurationHelper.calculateSeconds(action({ actionType: "Play", externalVideoId: "v1" }), videos, [], []), 95);
  });

  it("returns 10 seconds for image assets", () => {
    const assets = [{ id: "a1", fileId: "f1" } as Asset];
    const files = [{ id: "f1", fileType: "image/png" } as File];
    assert.strictEqual(DurationHelper.calculateSeconds(action({ actionType: "Play", assetId: "a1" }), [], assets, files), 10);
  });

  it("uses file seconds for non-image assets", () => {
    const assets = [{ id: "a1", fileId: "f1" } as Asset];
    const files = [{ id: "f1", fileType: "video/mp4", seconds: 42 } as File];
    assert.strictEqual(DurationHelper.calculateSeconds(action({ assetId: "a1" }), [], assets, files), 42);
  });

  it("estimates Say actions at 120 words per minute", () => {
    const content = Array(240).fill("word").join(" ");
    assert.strictEqual(DurationHelper.calculateSeconds(action({ actionType: "Say", content }), [], [], []), 120);
  });

  it("returns 60 for Do actions and 0 when nothing matches", () => {
    assert.strictEqual(DurationHelper.calculateSeconds(action({ actionType: "Do" }), [], [], []), 60);
    assert.strictEqual(DurationHelper.calculateSeconds(action({ actionType: "Play" }), [], [], []), 0);
  });
});

describe("DurationHelper.calculateSectionSeconds", () => {
  it("sums the durations of all actions", () => {
    const actions = [action({ actionType: "Do" }), action({ actionType: "Do" })];
    assert.strictEqual(DurationHelper.calculateSectionSeconds(actions, [], [], []), 120);
  });
});
