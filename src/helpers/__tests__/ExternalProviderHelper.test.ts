import { describe, it, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";

type FetchJson = (url: string, allowedHosts?: string[]) => Promise<unknown>;
// Recreated before each test (Jest mockReset), so queued one-shot results never leak between tests.
let fetchJson = mock.fn<FetchJson>();
const getCurrent = mock.fn((): unknown => undefined);
mock.module("../../repositories", { exports: { Repositories: { getCurrent } } });
mock.module("../ProviderUrlHelper", {
  exports: {
    fetchProviderJson: (...args: Parameters<FetchJson>) => fetchJson(...args),
    providerHostname: (url: string) => new URL(url).hostname
  }
});
mock.module("@churchapps/apihelper", { exports: { ArrayHelper: { getOne: (items: Record<string, unknown>[], key: string, value: unknown) => (items || []).find(i => i[key] === value) } } });

const { ExternalProviderHelper } = await import("../ExternalProviderHelper");

// Queues one result per upcoming call, in order (Jest mockResolvedValueOnce chains).
function resolveOnce(...values: unknown[]) {
  const start = fetchJson.mock.callCount();
  values.forEach((v, i) => fetchJson.mock.mockImplementationOnce(async () => v, start + i));
}

const tree = {
  programs: [
    {
      id: "p1",
      studies: [
        {
          id: "s1",
          lessons: [
            {
              id: "l1",
              venues: [{ id: "v1", name: "Kids", apiUrl: "https://api.lessons.church/venues/public/feed/v1" }]
            }
          ]
        }
      ]
    }
  ]
};

describe("ExternalProviderHelper.loadExternalData", () => {
  beforeEach(() => {
    fetchJson = mock.fn<FetchJson>();
    getCurrent.mock.mockImplementation(() => ({ externalProvider: { loadPublic: mock.fn(async () => ({ id: "ep1", apiUrl: "https://api.lessons.church/lessons/public/tree" })) } }));
  });

  it("loads the tree then the venue feed on the provider host", async () => {
    resolveOnce(tree, { lessonName: "Creation" });
    const result = await ExternalProviderHelper.loadExternalData("ep1", "p1", "s1", "l1", "v1");
    assert.strictEqual(result.lessonName, "Creation");
    assert.deepStrictEqual(fetchJson.mock.calls[0].arguments, ["https://api.lessons.church/lessons/public/tree"]);
    assert.deepStrictEqual(fetchJson.mock.calls[1].arguments, ["https://api.lessons.church/venues/public/feed/v1", ["api.lessons.church"]]);
  });

  it("does not fetch a venue URL when the tree request is rejected", async () => {
    fetchJson.mock.mockImplementationOnce(async () => { throw new Error("Provider URL host is not allowed"); });
    await assert.rejects(ExternalProviderHelper.loadExternalData("ep1", "p1", "s1", "l1", "v1"), /not allowed/);
    assert.strictEqual(fetchJson.mock.callCount(), 1);
  });

  it("maps take-home from the venue feed when present", async () => {
    resolveOnce(tree, {
      lessonName: "Creation",
      lessonDescription: "Catalog copy",
      bottomLine: "God keeps His promises.",
      verse: "Genesis 9:13",
      parentQuestion: "What promise did God keep?",
      parentNote: "Pray together."
    });
    const result = await ExternalProviderHelper.loadExternalData("ep1", "p1", "s1", "l1", "v1");
    assert.strictEqual(result.bottomLine, "God keeps His promises.");
    assert.strictEqual(result.verse, "Genesis 9:13");
    assert.strictEqual(result.parentQuestion, "What promise did God keep?");
    assert.strictEqual(result.parentNote, "Pray together.");
    assert.strictEqual(result.lessonDescription, "Catalog copy");
  });

  it("maps take-home from the tree lesson when the feed omits them", async () => {
    const treeWithTakeHome = {
      programs: [
        {
          id: "p1",
          studies: [
            {
              id: "s1",
              lessons: [
                {
                  id: "l1",
                  description: "Catalog copy",
                  bottomLine: "From the tree.",
                  verse: "John 3:16",
                  venues: [{ id: "v1", name: "Kids", apiUrl: "https://api.lessons.church/venues/public/feed/v1" }]
                }
              ]
            }
          ]
        }
      ]
    };
    resolveOnce(treeWithTakeHome, { lessonName: "Creation", lessonDescription: "Catalog copy" });
    const result = await ExternalProviderHelper.loadExternalData("ep1", "p1", "s1", "l1", "v1");
    assert.strictEqual(result.bottomLine, "From the tree.");
    assert.strictEqual(result.verse, "John 3:16");
    assert.strictEqual(result.parentQuestion, undefined);
    assert.strictEqual(result.parentNote, undefined);
  });

  it("does not invent take-home from description", async () => {
    const treeWithDescription = {
      programs: [
        {
          id: "p1",
          studies: [
            {
              id: "s1",
              lessons: [
                {
                  id: "l1",
                  description: "An introduction to Jesus' ministry.",
                  venues: [{ id: "v1", name: "Kids", apiUrl: "https://api.lessons.church/venues/public/feed/v1" }]
                }
              ]
            }
          ]
        }
      ]
    };
    resolveOnce(treeWithDescription, { lessonName: "Creation", lessonDescription: "An introduction to Jesus' ministry." });
    const result = await ExternalProviderHelper.loadExternalData("ep1", "p1", "s1", "l1", "v1");
    assert.strictEqual(result.bottomLine, undefined);
    assert.strictEqual(result.verse, undefined);
    assert.strictEqual(result.parentQuestion, undefined);
    assert.strictEqual(result.parentNote, undefined);
    assert.strictEqual(result.lessonDescription, "An introduction to Jesus' ministry.");
  });
});

describe("ExternalProviderHelper.convertToMessages", () => {
  it("passes take-home through and does not copy description", () => {
    const result = ExternalProviderHelper.convertToMessages({
      lessonName: "Creation",
      lessonDescription: "Catalog copy",
      bottomLine: "God keeps His promises.",
      verse: "Genesis 9:13",
      parentQuestion: "Q?",
      parentNote: "Pray.",
      sections: []
    });
    assert.strictEqual(result.bottomLine, "God keeps His promises.");
    assert.strictEqual(result.verse, "Genesis 9:13");
    assert.strictEqual(result.parentQuestion, "Q?");
    assert.strictEqual(result.parentNote, "Pray.");
    assert.strictEqual(result.lessonDescription, "Catalog copy");
  });
});

describe("ExternalProviderHelper.mergeTakeHome", () => {
  it("prefers feed fields over the tree lesson", () => {
    const merged = ExternalProviderHelper.mergeTakeHome(
      { bottomLine: "From feed", description: "catalog" },
      { bottomLine: "From tree", verse: "John 3:16", description: "catalog" }
    );
    assert.strictEqual(merged.bottomLine, "From feed");
    assert.strictEqual(merged.verse, "John 3:16");
  });
});
