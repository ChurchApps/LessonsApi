import type express from "express";

const METHODS = "GET,POST,PUT,DELETE,PATCH,OPTIONS";
const HEADERS = "Content-Type,Authorization,X-Requested-With,Accept,Origin";

// Any site may call this Api: the caller's own origin is echoed back, and preflights are answered here.
export const cors: express.RequestHandler = (req, res, next) => {
  if (req.headers.origin) res.setHeader("Access-Control-Allow-Origin", req.headers.origin);
  res.vary("Origin");
  res.setHeader("Access-Control-Allow-Credentials", "true");
  if (req.method !== "OPTIONS") {
    next();
    return;
  }
  res.setHeader("Access-Control-Allow-Methods", METHODS);
  res.setHeader("Access-Control-Allow-Headers", HEADERS);
  res.statusCode = 204;
  // Safari hangs waiting for a body without this.
  res.setHeader("Content-Length", "0");
  res.end();
};
