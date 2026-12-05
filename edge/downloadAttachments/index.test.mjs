import { test } from "node:test";
import assert from "node:assert/strict";
import { handler } from "./index.mjs";

const event = (querystring, status = "200", headers = {}) => ({
  Records: [{ cf: { request: { querystring }, response: { status, headers } } }]
});

test("adds attachment header when download=1", async () => {
  const res = await handler(event("download=1"));
  assert.deepEqual(res.headers["content-disposition"], [{ key: "Content-Disposition", value: "attachment" }]);
});

test("works when download=1 is not the first parameter", async () => {
  const res = await handler(event("dt=123&download=1"));
  assert.ok(res.headers["content-disposition"]);
});

test("leaves the response alone without download=1", async () => {
  for (const qs of ["", "download=0", "dt=123"]) {
    const res = await handler(event(qs));
    assert.equal(res.headers["content-disposition"], undefined);
  }
});

test("only touches 200 responses", async () => {
  const res = await handler(event("download=1", "404"));
  assert.equal(res.headers["content-disposition"], undefined);
});

test("keeps an existing Content-Disposition", async () => {
  const existing = [{ key: "Content-Disposition", value: "inline" }];
  const res = await handler(event("download=1", "200", { "content-disposition": existing }));
  assert.equal(res.headers["content-disposition"], existing);
});
