import { describe, it, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";
import { assertObjectContains } from "../../__tests__/assertHelpers";
import type { LookupAddress, LookupOptions } from "dns";
import type { LookupFunction } from "net";

type Lookup = (hostname: string, options?: unknown) => Promise<unknown>;
type AxiosGet = (url: string, config?: unknown) => Promise<unknown>;
// Recreated in beforeEach (Jest mockReset), so default and one-shot implementations never leak between tests.
let lookup = mock.fn<Lookup>();
let axiosGet = mock.fn<AxiosGet>();
const lookupProxy = (...a: Parameters<Lookup>) => lookup(...a);
const axiosGetProxy = (...a: Parameters<AxiosGet>) => axiosGet(...a);
mock.module("axios", { exports: { default: { get: axiosGetProxy }, get: axiosGetProxy } });
mock.module("dns/promises", { exports: { default: { lookup: lookupProxy }, lookup: lookupProxy } });

const { assertSafeProviderUrl, fetchProviderJson, providerHostname, safeProviderLookup } = await import("../ProviderUrlHelper");

const resetLookup = () => { lookup = mock.fn<Lookup>(); };
const resetAxiosGet = () => { axiosGet = mock.fn<AxiosGet>(); };

function publicLookup(hostname: string) {
  lookup.mock.mockImplementation(async () => [{ address: "203.0.113.10", family: 4 }]);
  return hostname;
}

describe("assertSafeProviderUrl", () => {
  beforeEach(() => {
    resetLookup();
    resetAxiosGet();
  });

  it("allows https lesson provider hosts that resolve publicly", async () => {
    publicLookup("api.lessons.church");
    assert.strictEqual(await assertSafeProviderUrl("https://api.lessons.church/lessons/public/tree"), undefined);
    publicLookup("api.staging.lessons.church");
    assert.strictEqual(await assertSafeProviderUrl("https://api.staging.lessons.church/lessons/public/tree"), undefined);
    publicLookup("curriculum.example.org");
    assert.strictEqual(await assertSafeProviderUrl("https://curriculum.example.org/feed.json"), undefined);
  });

  it("rejects http, credentials, and invalid URLs", async () => {
    await assert.rejects(assertSafeProviderUrl("http://api.lessons.church/feed"), /https/);
    await assert.rejects(assertSafeProviderUrl("https://user:pass@api.lessons.church/feed"), /Invalid provider URL/);
    await assert.rejects(assertSafeProviderUrl("not-a-url"), /Invalid provider URL/);
    await assert.rejects(assertSafeProviderUrl(""), /Invalid provider URL/);
    assert.strictEqual(lookup.mock.callCount(), 0);
  });

  it("rejects private, link-local, and metadata targets", async () => {
    await assert.rejects(assertSafeProviderUrl("https://127.0.0.1/latest"), /not allowed/);
    await assert.rejects(assertSafeProviderUrl("https://169.254.169.254/latest/meta-data"), /not allowed/);
    await assert.rejects(assertSafeProviderUrl("https://10.0.0.8/admin"), /not allowed/);
    await assert.rejects(assertSafeProviderUrl("https://192.168.1.1/"), /not allowed/);
    await assert.rejects(assertSafeProviderUrl("https://[::1]/"), /not allowed/);
    await assert.rejects(assertSafeProviderUrl("https://localhost/feed"), /not allowed/);
    await assert.rejects(assertSafeProviderUrl("https://metadata.google.internal/"), /not allowed/);
    assert.strictEqual(lookup.mock.callCount(), 0);
  });

  it("rejects hosts that resolve to private or link-local addresses", async () => {
    lookup.mock.mockImplementation(async () => [{ address: "127.0.0.1", family: 4 }]);
    await assert.rejects(assertSafeProviderUrl("https://rebind.example/feed"), /not allowed/);
    lookup.mock.mockImplementation(async () => [{ address: "169.254.169.254", family: 4 }]);
    await assert.rejects(assertSafeProviderUrl("https://meta.example/feed"), /not allowed/);
    lookup.mock.mockImplementation(async () => [{ address: "203.0.113.10", family: 4 }, { address: "10.1.2.3", family: 4 }]);
    await assert.rejects(assertSafeProviderUrl("https://mixed.example/feed"), /not allowed/);
    assert.strictEqual(axiosGet.mock.callCount(), 0);
  });

  it("rejects venue hosts outside the provider host and lessons.church", async () => {
    publicLookup("evil.example");
    await assert.rejects(assertSafeProviderUrl("https://evil.example/venue", ["curriculum.example.org"]), /not allowed/);
    publicLookup("api.lessons.church");
    assert.strictEqual(await assertSafeProviderUrl("https://api.lessons.church/venues/public/feed/v1", ["curriculum.example.org"]), undefined);
    publicLookup("curriculum.example.org");
    assert.strictEqual(await assertSafeProviderUrl("https://curriculum.example.org/venues/v1", ["curriculum.example.org"]), undefined);
  });
});

describe("fetchProviderJson", () => {
  beforeEach(() => {
    resetLookup();
    resetAxiosGet();
  });

  it("fetches allowlisted https URLs with redirects disabled", async () => {
    publicLookup("api.lessons.church");
    axiosGet.mock.mockImplementation(async () => ({ data: { programs: [] } }));
    assert.deepStrictEqual(await fetchProviderJson("https://api.lessons.church/lessons/public/tree"), { programs: [] });
    const fetchCall = axiosGet.mock.calls.find(c => c.arguments.length === 2 && c.arguments[0] === "https://api.lessons.church/lessons/public/tree");
    assert.ok(fetchCall, "expected axios.get for the tree URL");
    assertObjectContains(fetchCall.arguments[1], { maxRedirects: 0, maxContentLength: 25 * 1024 * 1024 });
  });

  it("does not fetch private or internal URLs", async () => {
    await assert.rejects(fetchProviderJson("https://169.254.169.254/latest/meta-data"), /not allowed/);
    await assert.rejects(fetchProviderJson("http://127.0.0.1/"));
    assert.strictEqual(axiosGet.mock.callCount(), 0);
  });

  it("connects through an agent that re-checks the address it dials", async () => {
    publicLookup("api.lessons.church");
    axiosGet.mock.mockImplementation(async () => ({ data: {} }));
    await fetchProviderJson("https://api.lessons.church/lessons/public/tree");
    assert.strictEqual((axiosGet.mock.calls[0].arguments[1] as { httpsAgent: { options: { lookup: unknown } } }).httpsAgent.options.lookup, safeProviderLookup);
  });

  it("blocks a rebind that flips to a private address after validation", async () => {
    lookup.mock.mockImplementationOnce(async () => [{ address: "203.0.113.10", family: 4 }]);
    lookup.mock.mockImplementation(async () => [{ address: "169.254.169.254", family: 4 }]);
    // Stand in for the socket: dial using the agent's lookup rather than a second bare resolve.
    axiosGet.mock.mockImplementation((url: string, config: { httpsAgent: { options: { lookup: LookupFunction } } }) => new Promise((resolve, reject) => {
      config.httpsAgent.options.lookup(new URL(url).hostname, { all: true, family: 0 }, (err: Error) => (err ? reject(err) : resolve({ data: {} })));
    }));
    await assert.rejects(fetchProviderJson("https://rebind.example/feed"), /not allowed/);
  });
});

describe("safeProviderLookup", () => {
  beforeEach(() => resetLookup());

  function callLookup(hostname: string, options: LookupOptions) {
    return new Promise<{ address: string | LookupAddress[]; family?: number }>((resolve, reject) => {
      safeProviderLookup(hostname, options, (err, address, family) => (err ? reject(err) : resolve({ address, family })));
    });
  }

  it("returns the checked addresses in both single and all forms", async () => {
    lookup.mock.mockImplementation(async () => [{ address: "203.0.113.10", family: 4 }, { address: "2001:db8::1", family: 6 }]);
    assert.deepStrictEqual(await callLookup("curriculum.example.org", { family: 0 }), { address: "203.0.113.10", family: 4 });
    assert.deepStrictEqual(await callLookup("curriculum.example.org", { all: true, family: 0 }), { address: [{ address: "203.0.113.10", family: 4 }, { address: "2001:db8::1", family: 6 }], family: undefined });
    assert.deepStrictEqual(await callLookup("curriculum.example.org", { family: 6 }), { address: "2001:db8::1", family: 6 });
  });

  it("errors instead of dialing private, link-local, or unresolvable hosts", async () => {
    lookup.mock.mockImplementation(async () => [{ address: "203.0.113.10", family: 4 }, { address: "127.0.0.1", family: 4 }]);
    await assert.rejects(callLookup("mixed.example", { family: 0 }), /not allowed/);
    lookup.mock.mockImplementation(async () => [{ address: "::ffff:169.254.169.254", family: 6 }]);
    await assert.rejects(callLookup("meta.example", { family: 0 }), /not allowed/);
    lookup.mock.mockImplementation(async () => []);
    await assert.rejects(callLookup("nxdomain.example", { family: 0 }), /not allowed/);
    lookup.mock.mockImplementation(async () => { throw new Error("ENOTFOUND"); });
    await assert.rejects(callLookup("nxdomain.example", { family: 0 }), /not allowed/);
  });

  it("errors when no checked address matches the requested family", async () => {
    lookup.mock.mockImplementation(async () => [{ address: "203.0.113.10", family: 4 }]);
    await assert.rejects(callLookup("curriculum.example.org", { family: 6 }), /not allowed/);
  });
});

describe("providerHostname", () => {
  it("returns the normalized host", () => {
    assert.strictEqual(providerHostname("https://API.Lessons.Church/lessons/public/tree"), "api.lessons.church");
  });
});
