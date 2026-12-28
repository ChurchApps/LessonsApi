import { describe, it, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import https from "node:https";
import { PassThrough } from "node:stream";
import { brotliCompressSync, gzipSync } from "node:zlib";
import type { LookupAddress, LookupOptions } from "dns";
import type { LookupFunction } from "net";

type Lookup = (hostname: string, options?: unknown) => Promise<unknown>;
type Reply = { status?: number; headers?: Record<string, string>; body?: string | Buffer };
type GetOptions = { agent: https.Agent };
// Recreated in beforeEach (Jest mockReset), so default and one-shot implementations never leak between tests.
let lookup = mock.fn<Lookup>();
const lookupProxy = (...a: Parameters<Lookup>) => lookup(...a);
mock.module("dns/promises", { exports: { default: { lookup: lookupProxy }, lookup: lookupProxy } });

const { assertSafeProviderUrl, fetchProviderJson, providerHostname, safeProviderLookup } = await import("../ProviderUrlHelper");

const resetLookup = () => { lookup = mock.fn<Lookup>(); };

// Stands in for the network. beforeConnect plays the part of the socket, which dials through the agent's lookup.
let reply: Reply;
let beforeConnect: (url: string, options: GetOptions) => Promise<void>;
const request = Object.assign(new EventEmitter(), { destroy: mock.fn() });
const get = mock.method(https, "get", ((url: string, options: GetOptions, onResponse: (r: unknown) => void) => {
  const { status = 200, headers = {}, body = "{}" } = reply;
  beforeConnect(url, options).then(() => {
    onResponse(Object.assign(new PassThrough().end(body), { statusCode: status, headers }));
  }, err => request.emit("error", err));
  return request;
}) as never);
const resetGet = () => {
  get.mock.resetCalls();
  request.destroy.mock.resetCalls();
  request.removeAllListeners();
  reply = {};
  beforeConnect = async () => {};
};

function publicLookup(hostname: string) {
  lookup.mock.mockImplementation(async () => [{ address: "203.0.113.10", family: 4 }]);
  return hostname;
}

describe("assertSafeProviderUrl", () => {
  beforeEach(() => {
    resetLookup();
    resetGet();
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
    assert.strictEqual(get.mock.callCount(), 0);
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
    resetGet();
  });

  it("returns the parsed feed, compressed or not", async () => {
    publicLookup("api.lessons.church");
    const feed = JSON.stringify({ programs: ["東京"] });
    for (const r of [
      { body: feed },
      { body: "\ufeff" + feed },
      { body: gzipSync(feed), headers: { "content-encoding": "gzip" } },
      { body: brotliCompressSync(feed), headers: { "content-encoding": "br" } }
    ]) {
      reply = r;
      assert.deepStrictEqual(await fetchProviderJson("https://api.lessons.church/lessons/public/tree"), { programs: ["東京"] });
    }
    assert.strictEqual(get.mock.calls[0].arguments[0], "https://api.lessons.church/lessons/public/tree");
  });

  it("does not follow redirects or accept error pages", async () => {
    publicLookup("api.lessons.church");
    for (const status of [302, 404, 500]) {
      get.mock.resetCalls();
      reply = { status, headers: { location: "https://169.254.169.254/" } };
      await assert.rejects(fetchProviderJson("https://api.lessons.church/lessons/public/tree"), new RegExp("status code " + status));
      assert.strictEqual(get.mock.callCount(), 1);
    }
  });

  it("stops reading an oversized reply, including one that only expands when decompressed", async () => {
    publicLookup("api.lessons.church");
    const huge = Buffer.alloc(26 * 1024 * 1024, " ");
    for (const r of [{ body: huge }, { body: gzipSync(huge), headers: { "content-encoding": "gzip" } }]) {
      request.destroy.mock.resetCalls();
      reply = r;
      await assert.rejects(fetchProviderJson("https://api.lessons.church/lessons/public/tree"), /too large/);
      assert.ok(request.destroy.mock.callCount() > 0);
    }
  });

  it("rejects a corrupt or non-JSON reply", async () => {
    publicLookup("api.lessons.church");
    reply = { body: "not gzip", headers: { "content-encoding": "gzip" } };
    await assert.rejects(fetchProviderJson("https://api.lessons.church/lessons/public/tree"), /incorrect header/);
    reply = { body: "<html>" };
    await assert.rejects(fetchProviderJson("https://api.lessons.church/lessons/public/tree"), SyntaxError);
  });

  it("does not fetch private or internal URLs", async () => {
    await assert.rejects(fetchProviderJson("https://169.254.169.254/latest/meta-data"), /not allowed/);
    await assert.rejects(fetchProviderJson("http://127.0.0.1/"));
    assert.strictEqual(get.mock.callCount(), 0);
  });

  it("connects through an agent that re-checks the address it dials", async () => {
    publicLookup("api.lessons.church");
    await fetchProviderJson("https://api.lessons.church/lessons/public/tree");
    assert.strictEqual((get.mock.calls[0].arguments as unknown as [string, GetOptions])[1].agent.options.lookup, safeProviderLookup);
  });

  it("blocks a rebind that flips to a private address after validation", async () => {
    lookup.mock.mockImplementationOnce(async () => [{ address: "203.0.113.10", family: 4 }]);
    lookup.mock.mockImplementation(async () => [{ address: "169.254.169.254", family: 4 }]);
    // Dial using the agent's lookup rather than a second bare resolve.
    beforeConnect = (url, { agent }) => new Promise((resolve, reject) => {
      (agent.options.lookup as LookupFunction)(new URL(url).hostname, { all: true, family: 0 }, err => (err ? reject(err) : resolve()));
    });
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
