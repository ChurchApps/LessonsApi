import "reflect-metadata";
import { describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import type express from "express";
import { asRequest } from "./controllerTestUtils";

mock.module("../../repositories", { exports: { Repositories: { getCurrent: () => ({}) } } });

const { LessonsBaseController } = await import("../LessonsBaseController");
const { PingbackController } = await import("../PingbackController");

const response = (headersSent = false) => ({ headersSent }) as express.Response;
function withUser<T extends InstanceType<typeof LessonsBaseController>>(controller: T) {
  Object.assign(controller, { httpContext: { user: null }, authUser: () => ({ churchId: "" }) });
  return controller;
}
const statusOf = (result: unknown) => (result as { statusCode?: number })?.statusCode;

// A missing row used to resolve to undefined, which the router never answers (a 29 second gateway timeout).
describe("LessonsBaseController wrappers", () => {
  for (const wrapper of ["actionWrapper", "actionWrapperAnon"] as const) {
    describe(wrapper, () => {
      const run = (value: unknown, res = response()) => withUser(new LessonsBaseController())[wrapper](asRequest(), res, async () => value);

      it("answers 404 when nothing was found", async () => {
        assert.equal(statusOf(await run(undefined)), 404);
        assert.equal(statusOf(await run(null)), 404);
      });

      it("passes found and empty results through", async () => {
        for (const value of [{ id: "1" }, {}, [], "", 0, false]) assert.equal(await run(value), value);
      });

      it("leaves a response the handler already sent alone", async () => {
        assert.equal(await run(undefined, response(true)), undefined);
      });
    });
  }

  it("still acknowledges a transcoder pingback", async () => {
    const result = await withUser(new PingbackController()).handleVideoTranscoded(asRequest({ headers: {} }) as never, response());
    assert.deepEqual(result, {});
  });
});
