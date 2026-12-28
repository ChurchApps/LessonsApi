import express from "express";
import { controller, HttpController, httpDelete, httpGet, httpPost, requestParam } from "../index";

@controller("/things")
export class ThingController extends HttpController {
  @httpGet("/fail")
  public async fail() { throw new Error("handler failed"); }

  @httpGet("/user")
  public async user() { return { id: this.httpContext.user?.details.id ?? null }; }

  @httpGet("/redirect")
  public async redirect(_req: express.Request, res: express.Response) { res.redirect("/elsewhere"); }

  @httpGet("/:a/of/:b")
  public async two(@requestParam("b") b: string, @requestParam("a") a: string, req: express.Request) { return { a, b, q: req.query.q }; }

  @httpPost("/")
  public async save(req: express.Request) { return this.json(req.body, 201); }

  @httpDelete("/:id")
  public async remove(@requestParam("id") id: string) { return this.json({ id }); }
}
