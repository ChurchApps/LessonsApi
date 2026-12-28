import express from "express";
import type { Principal } from "../shared";

// A small stand-in for inversify-express-utils: the same controller decorators, registered on a plain Express router.

type Verb = "get" | "post" | "delete";
type Route = { verb: Verb; path: string; key: string };
type ControllerClass = new () => object;

export interface HttpContext {
  request: express.Request;
  response: express.Response;
  user: Principal | null;
}

// Keyed by the class prototype, which is what method and parameter decorators receive.
const routes = new Map<object, Route[]>();
const params = new Map<object, Record<string, string[]>>();
const controllers: { path: string; target: ControllerClass }[] = [];
const users = new WeakMap<express.Request, Principal | null>();

export function controller(path: string) {
  return (target: ControllerClass) => { controllers.push({ path, target }); };
}

function route(verb: Verb) {
  return (path: string) => (target: object, key: string) => {
    if (!routes.has(target)) routes.set(target, []);
    routes.get(target).push({ verb, path, key });
  };
}
export const httpGet = route("get");
export const httpPost = route("post");
export const httpDelete = route("delete");

// Decorated parameters come first in every handler, followed by (req, res, next).
export function requestParam(name: string) {
  return (target: object, key: string, index: number) => {
    if (!params.has(target)) params.set(target, {});
    const byMethod = params.get(target);
    byMethod[key] ??= [];
    byMethod[key][index] = name;
  };
}

export class JsonResult {
  constructor(public readonly json: unknown, public readonly statusCode: number) {}
}

export class HttpController {
  httpContext: HttpContext;

  json(content: unknown, statusCode = 200) {
    return new JsonResult(content, statusCode);
  }
}

// Runs before everything else. An unreadable token is an anonymous caller, never an error.
export function authenticate(getUser: (req: express.Request) => Principal | null): express.RequestHandler {
  return (req, _res, next) => {
    users.set(req, getUser(req));
    next();
  };
}

const joinPaths = (...paths: string[]) => paths.map(p => (!p || p.startsWith("/") ? p : "/" + p).replace(/\/$/, "")).join("") || "/";

function handler(Target: ControllerClass, key: string, names: string[]): express.RequestHandler {
  return async (req, res, next) => {
    try {
      const instance = new Target() as Record<string, (...args: unknown[]) => unknown>;
      const httpContext: HttpContext = { request: req, response: res, user: users.get(req) ?? null };
      Object.assign(instance, { httpContext });
      const value = await instance[key](...names.map(name => req.params[name]), req, res, next);
      if (value instanceof JsonResult) res.status(value.statusCode).type("application/json").send(value.json);
      else if (value !== undefined && !res.headersSent) res.send(value);
    } catch (err) {
      next(err);
    }
  };
}

export function controllerRouter() {
  const router = express.Router();
  // Last imported first, the order inversify-express-utils matched routes in.
  for (const { path, target } of [...controllers].reverse()) {
    for (const { verb, path: sub, key } of routes.get(target.prototype) || []) {
      router[verb](joinPaths(path, sub), handler(target, key, params.get(target.prototype)?.[key] || []));
    }
  }
  return router;
}
