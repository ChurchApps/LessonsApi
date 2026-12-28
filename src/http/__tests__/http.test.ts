import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";
import { authenticate, controllerRouter } from "../index";
import { cors } from "../cors";
import { Principal } from "../../shared";
import { ThingController } from "./ThingController";

describe("controller routing", () => {
  let server: Server;
  let url: string;
  before(async () => {
    assert.ok(ThingController); // importing it registers its routes
    const app = express();
    app.use(authenticate(req => req.headers.authorization ? new Principal({ id: req.headers.authorization }) : null), cors, express.json(), controllerRouter());
    app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => { res.status(500).json({ error: err.message }); });
    server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    url = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
  });
  after(() => { server.close(); });

  it("passes path parameters by decorator, then the request", async () => {
    assert.deepEqual(await (await fetch(url + "/things/1/of/two?q=3")).json(), { a: "1", b: "two", q: "3" });
  });

  it("answers with the status and JSON a handler chose", async () => {
    const res = await fetch(url + "/things", { method: "POST", headers: { "Content-Type": "application/json" }, body: "[1]" });
    assert.equal(res.status, 201);
    assert.equal(res.headers.get("content-type"), "application/json; charset=utf-8");
    assert.deepEqual(await res.json(), [1]);
    assert.deepEqual(await (await fetch(url + "/things/x", { method: "DELETE" })).json(), { id: "x" });
  });

  it("gives each request its own user", async () => {
    const ask = async (Authorization?: string) => (await (await fetch(url + "/things/user", { headers: Authorization ? { Authorization } : {} })).json() as { id: string }).id;
    assert.deepEqual(await Promise.all([ask("u1"), ask(), ask("u2")]), ["u1", null, "u2"]);
  });

  it("hands errors to the error handler and leaves sent responses alone", async () => {
    const res = await fetch(url + "/things/fail");
    assert.equal(res.status, 500);
    assert.deepEqual(await res.json(), { error: "handler failed" });
    assert.equal((await fetch(url + "/things/redirect", { redirect: "manual" })).headers.get("location"), "/elsewhere");
  });

  it("echoes the caller's origin and answers preflights", async () => {
    const res = await fetch(url + "/things/x", { method: "OPTIONS", headers: { Origin: "https://b1.church" } });
    assert.equal(res.status, 204);
    assert.equal(res.headers.get("access-control-allow-origin"), "https://b1.church");
    assert.equal(res.headers.get("access-control-allow-credentials"), "true");
    assert.match(res.headers.get("access-control-allow-methods"), /DELETE/);
    assert.match(res.headers.get("access-control-allow-headers"), /Authorization/);
    assert.equal(res.headers.get("vary"), "Origin");
  });
});
