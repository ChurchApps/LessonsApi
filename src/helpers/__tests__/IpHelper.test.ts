import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { IpHelper } from "../IpHelper";

describe("IpHelper.isPublic", () => {
  it("rejects loopback, private, link-local and unspecified IPv4", () => {
    [
      "127.0.0.1", "10.63.25.57", "10.255.221.218", "172.16.0.1", "172.31.255.254", "192.168.1.1", "169.254.169.254", "0.0.0.0", "100.64.0.1"
    ].forEach(ip => assert.strictEqual(IpHelper.isPublic(ip), false));
  });

  it("accepts routable IPv4", () => {
    ["8.8.8.8", "172.32.0.1", "172.15.255.255", "11.0.0.1", "203.0.113.9"].forEach(ip => assert.strictEqual(IpHelper.isPublic(ip), true));
  });

  it("handles IPv6 and garbage", () => {
    assert.strictEqual(IpHelper.isPublic("::1"), false);
    assert.strictEqual(IpHelper.isPublic("fe80::1"), false);
    assert.strictEqual(IpHelper.isPublic("fd12::1"), false);
    assert.strictEqual(IpHelper.isPublic("::ffff:10.0.0.1"), false);
    assert.strictEqual(IpHelper.isPublic("::ffff:8.8.8.8"), true);
    assert.strictEqual(IpHelper.isPublic("2001:4860:4860::8888"), true);
    assert.strictEqual(IpHelper.isPublic(""), false);
    assert.strictEqual(IpHelper.isPublic("not-an-ip"), false);
    assert.strictEqual(IpHelper.isPublic(undefined), false);
  });
});
