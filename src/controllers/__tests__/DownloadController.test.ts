import "reflect-metadata";
jest.mock("../LessonsBaseController", () => ({
  LessonsBaseController: class {
    repositories: unknown;
    json(obj: unknown, status?: number) { return { obj, status: status ?? 200 }; }
  }
}));
const queueLessonDownload = jest.fn(async (..._args: unknown[]) => {});
jest.mock("../../helpers", () => ({
  __esModule: true,
  Environment: { hubspotKey: "" },
  MauticHelper: { queueLessonDownload: (...args: unknown[]) => queueLessonDownload(...args) }
}));
jest.mock("../../helpers/HubspotHelper", () => ({ HubspotHelper: { lookupCompanByChurchId: jest.fn(), setProperties: jest.fn() } }));

import { DownloadController } from "../DownloadController";
import { Download } from "../../models";
import { asRepositories, asRequest, noResponse, RepoMocks, setActionWrapper, TestUser } from "./controllerTestUtils";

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
  beforeEach(() => queueLessonDownload.mockClear());

  it("ignores a body churchId for another tenant", async () => {
    const saved: Download[] = [];
    const repos = { download: { save: jest.fn(async (d: Download) => { saved.push({ ...d }); return d; }), getDownloadCount: jest.fn() } };
    const au = { churchId: "c1", id: "u1" };
    const controller = makeController(au, repos);

    await controller.save(req([{ churchId: "OTHER", userId: "SPOOFED", lessonId: "l1" }]), noResponse);

    expect(saved[0].churchId).toBe("c1");
    expect(saved[0].userId).toBe("u1");
    expect(queueLessonDownload).toHaveBeenCalledWith("c1", "l1", au);
    expect(queueLessonDownload).not.toHaveBeenCalledWith("OTHER", expect.anything(), expect.anything());
  });
});

// Prod 2026-11-30: GET /downloads/:programId/{geo,studies,churches} without startDate/endDate called .toString() on
// undefined and answered 500.
describe("DownloadController program stats date range", () => {
  const makeStats = () => {
    const download = { geo: jest.fn(async () => []), countsByStudy: jest.fn(async () => []), uniqueChurches: jest.fn(async () => []) };
    const repos = { program: { load: jest.fn(async () => ({ id: "prog1" })) }, download };
    return { controller: makeController({ churchId: "c1", id: "u1" }, repos), download };
  };
  const calls = (c: DownloadController) => [
    (q: Record<string, string>) => c.geoData("prog1", asRequest({ query: q }), noResponse),
    (q: Record<string, string>) => c.programStudies("prog1", asRequest({ query: q }), noResponse),
    (q: Record<string, string>) => c.programChurches("prog1", asRequest({ query: q }), noResponse)
  ];

  it("answers 400 when the dates are missing or not dates", async () => {
    const { controller, download } = makeStats();
    for (const call of calls(controller)) {
      expect(((await call({})) as { status: number }).status).toBe(400);
      expect(((await call({ startDate: "2026-11-01" })) as { status: number }).status).toBe(400);
      expect(((await call({ startDate: "nope", endDate: "2026-11-30" })) as { status: number }).status).toBe(400);
    }
    expect(download.geo).not.toHaveBeenCalled();
    expect(download.countsByStudy).not.toHaveBeenCalled();
    expect(download.uniqueChurches).not.toHaveBeenCalled();
  });

  it("queries through the end of endDate", async () => {
    const { controller, download } = makeStats();
    await controller.programStudies("prog1", asRequest({ query: { startDate: "2026-11-01", endDate: "2026-11-30" } }), noResponse);
    const [, start, end] = download.countsByStudy.mock.calls[0] as unknown as [string, Date, Date];
    expect(start.toISOString().slice(0, 10)).toBe("2026-11-01");
    expect(end.getTime() - new Date("2026-11-30").getTime()).toBe(86399000);
  });
});
