import { describe, it, beforeEach, after, mock } from "node:test";
import assert from "node:assert/strict";

const readParameter = mock.fn(async (_name: string): Promise<string> => undefined);
class EnvironmentBaseMock {
  static connectionString: string;
  static jwtSecret: string;
  static encryptionKey: string;
  static contentRoot: string;
  // apihelper 0.7.1: populateBase reads each secret once and turns any SSM error (throttling included) into "".
  static async initBase(env: string, options: { appName: string }) {
    EnvironmentBaseMock.connectionString = await readParameter(`/${env}/${options.appName}/connectionString`);
    EnvironmentBaseMock.encryptionKey = await readParameter(`/${env}/encryptionKey`);
    EnvironmentBaseMock.jwtSecret = await readParameter(`/${env}/jwtSecret`);
    return {};
  }
}
mock.module("@churchapps/apihelper", {
  exports: {
    AwsHelper: { readParameter: (name: string) => readParameter(name) },
    EnvironmentBase: EnvironmentBaseMock
  }
});

const { EnvironmentBase } = await import("@churchapps/apihelper");
const { Environment } = await import("../Environment");

// Prod 2026-10-23 19:42Z and 2026-10-24 05:10Z: ~600 cold starts in a minute throttled SSM; 130 requests then
// died with "Cannot read properties of undefined (reading 'split')" in parseConnectionString("").
describe("Environment.init when SSM is throttled", () => {
  const saved = { ...process.env };
  beforeEach(() => {
    readParameter.mock.resetCalls();
    delete process.env.CONNECTION_STRING;
    delete process.env.JWT_SECRET;
    delete process.env.ENCRYPTION_KEY;
    Environment.retryDelayMs = 0;
  });
  after(() => { process.env = saved; });

  it("retries a secret that came back empty until SSM answers", async () => {
    let connectionCalls = 0;
    readParameter.mock.mockImplementation(async (name: string) => {
      if (name.endsWith("/connectionString")) return ++connectionCalls < 3 ? "" : "mysql://u:p@host:3306/lessons";
      return "value";
    });
    await Environment.init("prod");
    // getDb() and the auth provider read EnvironmentBase, not the subclass.
    assert.strictEqual(EnvironmentBase.connectionString, "mysql://u:p@host:3306/lessons");
    assert.strictEqual(EnvironmentBase.jwtSecret, "value");
    assert.strictEqual(connectionCalls, 3);
  });

  it("gives up after a few tries and names the parameter", async () => {
    const error = mock.method(console, "error", () => undefined);
    readParameter.mock.mockImplementation(async (name: string) => (name.endsWith("/jwtSecret") ? "" : "value"));
    await Environment.init("prod");
    assert.strictEqual(EnvironmentBase.jwtSecret, "");
    assert.strictEqual(readParameter.mock.calls.filter(c => c.arguments[0] === "/prod/jwtSecret").length, 5);
    assert.strictEqual(error.mock.callCount(), 1);
    assert.ok(String(error.mock.calls[0].arguments[0]).includes("/prod/jwtSecret"));
    error.mock.restore();
  });

  it("does not re-read a secret supplied by the environment", async () => {
    process.env.JWT_SECRET = "from-env";
    readParameter.mock.mockImplementation(async (name: string) => (name.endsWith("/jwtSecret") ? "" : "value"));
    await Environment.init("prod");
    assert.strictEqual(readParameter.mock.calls.filter(c => c.arguments[0] === "/prod/jwtSecret").length, 1);
  });
});
