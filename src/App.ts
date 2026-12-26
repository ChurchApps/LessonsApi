import { guardRequests } from "./db/readOnly";
import { loadEnvFile } from "./helpers/EnvFile";
import "reflect-metadata";
import { Container } from "inversify";
import { InversifyExpressServer } from "inversify-express-utils";
import { bindings } from "./inversify.config";
import express from "express";
import path from "path";
import { EnvironmentBase } from "@churchapps/apihelper";
import cors from "cors";
import { slowRequestLogger } from "./helpers/SlowRequestLogger";
import { AuthProvider } from "./helpers/AuthProvider";

// Kysely returns BigInt for write counts; serialize to string
(BigInt.prototype as BigInt & { toJSON: () => string }).toJSON = function () { return this.toString(); };

export const init = async () => {
  loadEnvFile();
  const container = new Container();
  await container.loadAsync(bindings);
  const app = new InversifyExpressServer(container, null, null, null, AuthProvider);

  const configFunction = (expApp: express.Application) => {
    expApp.use(slowRequestLogger);
    expApp.use(
      cors({
        origin: true,
        credentials: true,
        methods: ["GET", "POST", "PUT", "DELETE", "PATCH", "OPTIONS"],
        allowedHeaders: ["Content-Type", "Authorization", "X-Requested-With", "Accept", "Origin"]
      })
    );

    expApp.use(guardRequests);
    expApp.options("*", (_req, res) => {
      res.header("Access-Control-Allow-Origin", "*");
      res.header("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, PATCH, OPTIONS");
      res.header("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Requested-With, Accept, Origin");
      res.sendStatus(200);
    });

    // In Lambda, @codegenie/serverless-express stages body directly; run custom handler before body-parser to avoid "stream is not readable" error
    expApp.use((req, _res, next) => {
      const contentType = req.headers["content-type"] || "";
      let handled = false;

      if (Buffer.isBuffer(req.body)) {
        try {
          const bodyString = req.body.toString("utf8");
          if (contentType.includes("application/json")) {
            req.body = JSON.parse(bodyString);
          } else {
            req.body = bodyString;
          }
        } catch {
          req.body = {};
        }
        handled = true;
      } else if (req.body && req.body.type === "Buffer" && Array.isArray(req.body.data)) {
        try {
          const bodyString = Buffer.from(req.body.data).toString("utf8");
          if (contentType.includes("application/json")) {
            req.body = JSON.parse(bodyString);
          } else {
            req.body = bodyString;
          }
        } catch {
          req.body = {};
        }
        handled = true;
      } else if (typeof req.body === "string" && req.body.length > 0) {
        try {
          if (contentType.includes("application/json")) {
            req.body = JSON.parse(req.body);
          }
        } catch {
          // Intentionally swallow parse errors and keep raw body
        }
        handled = true;
      }

      if (handled) (req as express.Request & { _body?: boolean })._body = true;
      next();
    });

    // Skipped in Lambda (req._body set above), used in local dev
    expApp.use(express.json({ limit: "50mb" }));
    expApp.use(express.urlencoded({ extended: true, limit: "50mb" }));

    // Disk mode only; S3 deployments use separate CDN
    if (EnvironmentBase.fileStore !== "S3") {
      expApp.use("/content", express.static(path.resolve("./content")));
    }
  };

  app.setErrorConfig((expApp) => {
    expApp.use((error: Error & { statusCode?: number; status?: number }, req: express.Request, res: express.Response, _next: express.NextFunction) => {
      console.error("Global error handler:", error);
      const statusCode = error.statusCode || error.status || 500;
      // Unexpected errors can carry SQL or internal hostnames; those stay in the log.
      const message = statusCode >= 500 ? "Internal Server Error" : error.message || "Internal Server Error";
      res.status(statusCode).json({ error: { message, status: statusCode, timestamp: new Date().toISOString(), path: req.path } });
    });

    expApp.use((req: express.Request, res: express.Response) => {
      res.status(404).json({ error: { message: "Endpoint not found", status: 404, timestamp: new Date().toISOString(), path: req.path } });
    });
  });

  const server = app.setConfig(configFunction).build();
  return server;
};
