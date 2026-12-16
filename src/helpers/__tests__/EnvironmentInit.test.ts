import { describe, it, beforeEach, after, mock } from "node:test";
import assert from "node:assert/strict";
import { AwsHelper, EnvironmentBase } from "@churchapps/apihelper";
import { Environment } from "../Environment";

describe("Lessons secrets", () => {
  const saved = { ...process.env };
  const read = mock.method(AwsHelper, "readParameter", async (_name: string) => "value");
  beforeEach(() => {
    read.mock.resetCalls();
    delete process.env.JWT_SECRET;
    delete process.env.ENCRYPTION_KEY;
    delete process.env.JWT_SECRET_FILE;
    delete process.env.ENCRYPTION_KEY_FILE;
    Environment.retryDelayMs = 0;
  });
  after(() => {
    read.mock.restore();
    process.env = saved;
  });

  it("retries only required keys after SSM throttling", async () => {
    let attempts = 0;
    read.mock.mockImplementation(async (name: string) => {
      if (name.endsWith("/jwtSecret") && ++attempts < 3) return "";
      return "value";
    });
    await Environment.init("prod");
    assert.equal(EnvironmentBase.jwtSecret, "value");
    assert.equal(attempts, 3);
    assert(!read.mock.calls.some(c => c.arguments[0].includes("connectionString")));
  });

  it("fails closed after five attempts", async () => {
    read.mock.mockImplementation(async (name: string) => name.endsWith("/jwtSecret") ? "" : "value");
    await assert.rejects(Environment.init("prod"), /jwtSecret/);
    assert.equal(read.mock.calls.filter(c => c.arguments[0] === "/prod/jwtSecret").length, 5);
  });

  it("local mode never requests AWS secrets, even when required keys are missing", async () => {
    await assert.rejects(Environment.init("selfhost"), /ENCRYPTION_KEY/);
    process.env.ENCRYPTION_KEY = "test";
    process.env.JWT_SECRET = "test";
    await Environment.init("selfhost");
    assert.equal(EnvironmentBase.jwtSecret, "test");
    assert.equal(EnvironmentBase.fileStore, "disk");
    assert.equal(read.mock.callCount(), 0);
  });
});
