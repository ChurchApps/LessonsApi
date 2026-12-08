import { describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import type { Lesson, Program, Study, Venue } from "../../models";

mock.module("../../repositories", { exports: { Repositories: { getCurrent: mock.fn() } } });
mock.module("@churchapps/apihelper", {
  exports: {
    ArrayHelper: {
      getIds: (items: Record<string, unknown>[], key: string) => Array.from(new Set(items.filter(i => i[key]).map(i => i[key]))),
      getAll: (items: Record<string, unknown>[], key: string, value: unknown) => items.filter(i => i[key] === value),
      getOne: (items: Record<string, unknown>[], key: string, value: unknown) => (items || []).find(i => i[key] === value)
    }
  }
});

const { LessonFeedHelper } = await import("../LessonFeedHelper");

const takeHome = {
  bottomLine: "God keeps His promises.",
  verse: "Genesis 9:13 — I have set my rainbow in the clouds…",
  parentQuestion: "What is one promise God has kept?",
  parentNote: "Pray together."
};

function convert(lessonOverrides: Record<string, unknown> = {}) {
  return LessonFeedHelper.convertToFeed(
    { id: "l1", title: "The Rainbow", description: "Catalog copy about Noah.", image: "https://img", ...lessonOverrides } as Lesson,
    { name: "The Beginning", slug: "the-beginning" } as Study,
    { name: "Gospel of Mark", slug: "gospel-of-mark", aboutSection: "A study." } as Program,
    { id: "v1", name: "Kids", sections: [] } as Venue,
    [],
    [],
    [],
    []
  );
}

describe("LessonFeedHelper.convertToFeed take-home", () => {
  it("copies the four parent take-home fields onto FeedVenue", () => {
    const feed = convert(takeHome);
    assert.strictEqual(feed.bottomLine, takeHome.bottomLine);
    assert.strictEqual(feed.verse, takeHome.verse);
    assert.strictEqual(feed.parentQuestion, takeHome.parentQuestion);
    assert.strictEqual(feed.parentNote, takeHome.parentNote);
    assert.strictEqual(feed.lessonDescription, "Catalog copy about Noah.");
  });

  it("leaves take-home empty when missing and does not copy description", () => {
    const feed = convert();
    assert.strictEqual(feed.bottomLine, undefined);
    assert.strictEqual(feed.verse, undefined);
    assert.strictEqual(feed.parentQuestion, undefined);
    assert.strictEqual(feed.parentNote, undefined);
    assert.strictEqual(feed.lessonDescription, "Catalog copy about Noah.");
  });
});

describe("LessonFeedHelper.convertToFeed external video files", () => {
  const video = { id: "ev1", name: "Countdown Video", videoId: "833687046", seconds: 37 };
  const venue = {
    id: "v1",
    name: "Kids",
    sections: [{ id: "s1", name: "Large Group", sort: 1, roles: [{ name: "Leader", actions: [{ id: "a1", actionType: "Play", externalVideoId: "ev1", sort: 1, roleId: "r1" }] }] }]
  } as unknown as Venue;

  function convertWithVideo() {
    return LessonFeedHelper.convertToFeed({ id: "l1", title: "The Rainbow" } as Lesson, { name: "S" } as Study, { name: "P" } as Program, venue, [], [], [video] as never[], []);
  }

  it("marks a script play action's external video as video/mp4", () => {
    const file = convertWithVideo().sections[0].actions[0].files[0];
    assert.strictEqual(file.fileType, "video/mp4");
    assert.strictEqual(file.streamUrl, "https://vimeo.com/833687046");
  });

  it("still marks the downloads entry as video/mp4", () => {
    assert.strictEqual(convertWithVideo().downloads[0].files[0].fileType, "video/mp4");
  });
});
