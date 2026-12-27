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

  it("keeps an expiry that is still ahead and leaves out one that has passed", () => {
    const expiry = (downloadsExpire: Date) => LessonFeedHelper.convertToFeed({ id: "l1" } as Lesson, {} as Study, {} as Program, venue, [], [], [{ ...video, downloadsExpire }] as never[], []).sections[0].actions[0].files[0].expires;
    const ahead = new Date(Date.now() + 3600000);
    assert.strictEqual(expiry(ahead), ahead);
    assert.strictEqual(expiry(new Date(Date.now() - 3600000)), undefined);
  });

  it("still marks the downloads entry as video/mp4", () => {
    assert.strictEqual(convertWithVideo().downloads[0].files[0].fileType, "video/mp4");
  });
});

// slugAlt (the public lesson feed) sat at a 1.3 s p50 for weeks. Its venue and resource reads are independent,
// so they must all be in flight together, and the nested result must not change.
const { Repositories } = await import("../../repositories");

describe("LessonFeedHelper.getExpandedLessonData reads", () => {
  const getCurrent = Repositories.getCurrent as unknown as ReturnType<typeof mock.fn>;

  // Reads named in `held` wait until open() is called; the rest answer at once.
  function gatedRepos(held: string[] = []) {
    const started: string[] = [];
    let open: () => void = () => {};
    const gate = new Promise<void>(r => { open = r; });
    const read = <T>(name: string, rows: T) => async (..._args: unknown[]) => { started.push(name); if (held.includes(name)) await gate; return rows; };
    const repos = {
      venue: { loadPublicByLessonId: read("venues", [{ id: "v1", name: "Kids" }, { id: "v2", name: "Adults" }]) },
      section: { loadByLessonId: read("sections", [{ id: "s1", venueId: "v1" }, { id: "s2", venueId: "v2" }, { id: "s3", venueId: "v1" }]) },
      role: { loadByLessonId: read("roles", [{ id: "r1", sectionId: "s1" }, { id: "r2", sectionId: "s2" }]) },
      action: { loadByLessonId: read("actions", [{ id: "a1", roleId: "r1" }, { id: "a2", roleId: "r1" }, { id: "a3", roleId: "r2" }]) },
      bundle: { loadPublicForLesson: read("bundles", []) },
      resource: { loadPublicForLesson: read("resources", [{ id: "res1", churchId: "c1" }, { id: "res2", churchId: "c1" }]) },
      variant: { loadByResourceIds: read("variants", [{ id: "var1", resourceId: "res1", fileId: "f1" }]) },
      asset: { loadByResourceIds: read("assets", [{ id: "as1", resourceId: "res2", fileId: "f2" }]) },
      file: { loadByIds: read("files", [{ id: "f1" }, { id: "f2" }]) },
      addOn: { loadPublicForLesson: read("addOns", []) },
      externalVideo: { loadPublicForLesson: read("externalVideos", []) }
    };
    getCurrent.mock.mockImplementation(() => repos);
    return { started, open };
  }

  const settle = () => new Promise(r => setImmediate(r));

  it("starts the venue, section, role and action reads together", async () => {
    const { started, open } = gatedRepos(["venues", "sections", "roles", "actions"]);
    const pending = LessonFeedHelper.getExpandedLessonData({} as Program, {} as Study, { id: "l1" } as Lesson);
    await settle();
    for (const name of ["venues", "sections", "roles", "actions"]) assert.ok(started.includes(name), name + " not started while the first read was pending");
    open();
    await pending;
  });

  it("starts the variant and asset reads together", async () => {
    const { started, open } = gatedRepos(["variants", "assets"]);
    const pending = LessonFeedHelper.getExpandedLessonData({} as Program, {} as Study, { id: "l1" } as Lesson);
    await settle();
    assert.ok(started.includes("variants") && started.includes("assets"), "variants and assets did not start together: " + started.join(","));
    open();
    await pending;
  });

  it("nests sections, roles and actions under the right venue, and files under variants and assets", async () => {
    gatedRepos();
    const data = await LessonFeedHelper.getExpandedLessonData({} as Program, {} as Study, { id: "l1" } as Lesson);
    const shape = data.venues.map(v => ({ id: v.id, sections: v.sections.map(s => ({ id: s.id, roles: s.roles.map(r => ({ id: r.id, actions: r.actions.map(a => a.id) })) })) }));
    assert.deepStrictEqual(shape, [
      { id: "v1", sections: [{ id: "s1", roles: [{ id: "r1", actions: ["a1", "a2"] }] }, { id: "s3", roles: [] }] },
      { id: "v2", sections: [{ id: "s2", roles: [{ id: "r2", actions: ["a3"] }] }] }
    ]);
    assert.deepStrictEqual(data.resources.map(r => ({ id: r.id, variants: r.variants.map(v => v.file?.id), assets: r.assets.map(a => a.file?.id) })), [
      { id: "res1", variants: ["f1"], assets: [] },
      { id: "res2", variants: [], assets: ["f2"] }
    ]);
  });
});
