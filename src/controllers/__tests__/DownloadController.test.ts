import "reflect-metadata";
import { describe, it, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";
import type { Download } from "../../models";
import { assertCalledWith, callArgs } from "../../__tests__/assertHelpers";
import { asRepositories, asRequest, noResponse, RepoMocks, setActionWrapper, TestUser } from "./controllerTestUtils";

mock.module("../LessonsBaseController", {
  exports: {
    LessonsBaseController: class {
      repositories: unknown;
      json(obj: unknown, status?: number) { return { obj, status: status ?? 200 }; }
    }
  }
});
const queueLessonDownload = mock.fn(async (..._args: unknown[]) => {});
mock.module("../../helpers", {
  exports: {
    Environment: { hubspotKey: "" },
    MauticHelper: { queueLessonDownload: (...args: unknown[]) => queueLessonDownload(...args) }
  }
});
mock.module("../../helpers/HubspotHelper", { exports: { HubspotHelper: { lookupCompanByChurchId: mock.fn(), setProperties: mock.fn() } } });

const { DownloadController } = await import("../DownloadController");
type DownloadControllerT = InstanceType<typeof DownloadController>;

// Like expect.anything(): any value but null or undefined.
const isAnything = (v: unknown) => v !== null && v !== undefined;

function makeController(au: TestUser, repos: RepoMocks) {
  const controller = new DownloadController();
  setActionWrapper(controller, au);
  controller.repositories = asRepositories(repos);
  return controller;
}

function req(body: Download[]) {
  return asRequest({ body, headers: {}, socket: { remoteAddress: "1.2.3.4" } });
}

describe("DownloadController.save", () => {
  beforeEach(() => queueLessonDownload.mock.resetCalls());

  it("ignores a body churchId for another tenant", async () => {
    const saved: Download[] = [];
    const repos = { download: { save: mock.fn(async (d: Download) => { saved.push({ ...d }); return d; }), getDownloadCount: mock.fn() } };
    const au = { churchId: "c1", id: "u1" };
    const controller = makeController(au, repos);

    await controller.save(req([{ churchId: "OTHER", userId: "SPOOFED", lessonId: "l1" }]), noResponse);

    assert.strictEqual(saved[0].churchId, "c1");
    assert.strictEqual(saved[0].userId, "u1");
    assertCalledWith(queueLessonDownload, "c1", "l1", au);
    assert.ok(!callArgs(queueLessonDownload).some(a => a.length === 3 && a[0] === "OTHER" && isAnything(a[1]) && isAnything(a[2])));
  });
});

// Prod 2026-11-30: GET /downloads/:programId/{geo,studies,churches} without startDate/endDate called .toString() on
// undefined and answered 500.
describe("DownloadController program stats date range", () => {
  const makeStats = () => {
    const download = { geo: mock.fn(async () => []), countsByStudy: mock.fn(async (..._args: unknown[]) => []), uniqueChurches: mock.fn(async () => []) };
    const repos = { program: { load: mock.fn(async () => ({ id: "prog1" })) }, download };
    return { controller: makeController({ churchId: "c1", id: "u1" }, repos), download };
  };
  const calls = (c: DownloadControllerT) => [
    (q: Record<string, string>) => c.geoData("prog1", asRequest({ query: q }), noResponse),
    (q: Record<string, string>) => c.programStudies("prog1", asRequest({ query: q }), noResponse),
    (q: Record<string, string>) => c.programChurches("prog1", asRequest({ query: q }), noResponse)
  ];

  it("answers 400 when the dates are missing or not dates", async () => {
    const { controller, download } = makeStats();
    for (const call of calls(controller)) {
      assert.strictEqual(((await call({})) as { status: number }).status, 400);
      assert.strictEqual(((await call({ startDate: "2026-11-01" })) as { status: number }).status, 400);
      assert.strictEqual(((await call({ startDate: "nope", endDate: "2026-11-30" })) as { status: number }).status, 400);
    }
    assert.strictEqual(download.geo.mock.callCount(), 0);
    assert.strictEqual(download.countsByStudy.mock.callCount(), 0);
    assert.strictEqual(download.uniqueChurches.mock.callCount(), 0);
  });

  it("queries through the end of endDate", async () => {
    const { controller, download } = makeStats();
    await controller.programStudies("prog1", asRequest({ query: { startDate: "2026-11-01", endDate: "2026-11-30" } }), noResponse);
    const [, start, end] = download.countsByStudy.mock.calls[0].arguments as unknown as [string, Date, Date];
    assert.strictEqual(start.toISOString().slice(0, 10), "2026-11-01");
    assert.strictEqual(end.getTime() - new Date("2026-11-30").getTime(), 86399000);
  });
});
