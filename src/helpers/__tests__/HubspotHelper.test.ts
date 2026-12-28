import { describe, it, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";

mock.module("../index", { exports: { Environment: { hubspotKey: "key" } } });
const request = mock.method(globalThis, "fetch");
const { HubspotHelper } = await import("../HubspotHelper");

const sent = () => {
  const [url, init] = request.mock.calls[0].arguments as [string, RequestInit & { headers: Record<string, string> }];
  return { url, method: init.method, auth: init.headers.Authorization, body: JSON.parse(init.body as string) };
};

describe("HubspotHelper", () => {
  beforeEach(() => request.mock.resetCalls());

  it("finds the company by church id", async () => {
    request.mock.mockImplementation(async () => Response.json({ total: 1, results: [{ id: "42" }] }));
    assert.deepEqual(await HubspotHelper.lookupCompanByChurchId("c1"), { id: "42" });
    assert.deepEqual(sent(), { url: "https://api.hubapi.com/crm/v3/objects/companies/search", method: "POST", auth: "Bearer key", body: { filterGroups: [{ filters: [{ propertyName: "church_id", operator: "EQ", value: "c1" }] }], limit: 1 } });
  });

  it("updates the company, reporting a refusal without throwing", async () => {
    const log = mock.method(console, "log", () => undefined);
    request.mock.mockImplementation(async () => Response.json({ id: "42" }));
    assert.deepEqual(await HubspotHelper.setProperties("42", { lessons_downloaded: 3 }), { id: "42" });
    assert.deepEqual(sent(), { url: "https://api.hubapi.com/crm/v3/objects/companies/42", method: "PATCH", auth: "Bearer key", body: { properties: { lessons_downloaded: 3 } } });
    request.mock.mockImplementation(async () => new Response("no such property", { status: 400 }));
    assert.match(String((await HubspotHelper.setProperties("42", {}) as { error: Error }).error), /status 400: no such property/);
    log.mock.restore();
  });
});
