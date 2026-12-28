import { describe, it, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";
import { assertObjectContains } from "../../__tests__/assertHelpers";
import type { IpDetail } from "../../models";

const save = mock.fn(async (d: IpDetail) => d);
const loadPendingLookup = mock.fn(async () => ["10.63.25.57", "127.0.0.1", "8.8.8.8"]);
const get = mock.method(globalThis, "fetch", async (url: string) => {
  if (url.endsWith("ip=8.8.8.8")) return Response.json({ ip: "8.8.8.8", city: "Mountain View", state_prov: "California", country_name: "United States", isp: "Google", latitude: "37.4", longitude: "-122.1" });
  // ipgeolocation.io answers 423 for private / bogon addresses.
  return new Response(null, { status: 423 });
});
mock.module("../../repositories", { exports: { Repositories: { getCurrent: () => ({ ipDetails: { loadPendingLookup, save } }) } } });
mock.module("../Environment", { exports: { Environment: { ipGeoKey: "test-key" } } });

const { GeoHelper } = await import("../GeoHelper");

// zipBundles timer, prod: 9,404 "GeoHelper.lookupMissing failed ... 423" lines in 7 days, all for the same
// five private addresses (10.x, 127.0.0.1) retried every 5 minutes. Those can never resolve; skip them quietly.
describe("GeoHelper.lookupMissing", () => {
  beforeEach(() => { save.mock.resetCalls(); loadPendingLookup.mock.resetCalls(); get.mock.resetCalls(); });

  it("looks up only public addresses and logs no error for private ones", async () => {
    const error = mock.method(console, "error", () => undefined);
    await GeoHelper.lookupMissing();
    const urls = get.mock.calls.map(c => c.arguments[0] as string);
    assert.strictEqual(urls.length, 1);
    assert.match(urls[0], /ip=8\.8\.8\.8$/);
    assert.strictEqual(save.mock.callCount(), 1);
    assertObjectContains(save.mock.calls[0].arguments[0], { ipAddress: "8.8.8.8", city: "Mountain View", lat: 37.4, lon: -122.1 });
    assert.strictEqual(error.mock.callCount(), 0);
    error.mock.restore();
  });

  it("stops at the first rate-limited lookup", async () => {
    loadPendingLookup.mock.mockImplementationOnce(async () => ["8.8.4.4", "8.8.8.8"]);
    get.mock.mockImplementationOnce(async () => new Response(null, { status: 429 }));
    const warn = mock.method(console, "warn", () => undefined);
    await GeoHelper.lookupMissing();
    assert.strictEqual(get.mock.callCount(), 1);
    assert.strictEqual(save.mock.callCount(), 0);
    warn.mock.restore();
  });
});
