import type { RequestHandler } from "express";
import type { KyselyPlugin } from "kysely";

// Set only on the public Lessons Lambda during the final copy and verification.
export const readOnly = () => process.env.LESSONS_READ_ONLY === "1";

export const guardRequests: RequestHandler = (req, res, next) => {
  if (!readOnly() || req.method === "OPTIONS") return next();
  const startsJob = /^\/(bundles\/zip|variants\/createWebms)\/?$/i.test(req.path);
  if (!startsJob && (req.method === "GET" || req.method === "HEAD")) return next();
  res.set("Retry-After", "60").set("Cache-Control", "no-store").status(503)
    .json({ error: "Lessons is temporarily read-only. Please retry your changes shortly." });
};

// Protect both storage drivers against incidental writes from a read handler.
// Raw queries in the repositories here are SELECTs, including the health probe.
export const guardQueries: KyselyPlugin = {
  transformQuery({ node }) {
    if (node.kind === "SelectQueryNode" || (node.kind === "RawNode" && /^\s*SELECT\b/i.test(node.sqlFragments[0]))) return node;
    throw new Error("Lessons writes are disabled during database transfer");
  },
  async transformResult({ result }) { return result; }
};
