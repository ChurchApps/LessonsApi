import { configure } from "@codegenie/serverless-express";
import { init } from "./dist/App.js";
import { TranscodeHelper } from "./dist/helpers/TranscodeHelper.js";
import { Environment } from "./dist/helpers/Environment.js";
import { ZipHelper } from "./dist/helpers/ZipHelper.js";
import { GeoHelper } from "./dist/helpers/GeoHelper.js";
import { checkSchema, workerVersion, schemaHistory } from "./dist/db/sqlite.js";

let serverlessExpress;

let ready;
const checkInit = () => ready ??= Environment.init(process.env.APP_ENV).catch(error => {
  ready = undefined;
  throw error;
});

export const universal = async (event, context) => {
  try {
    await checkInit();

    if (!serverlessExpress) {
      const app = await init();
      serverlessExpress = configure({
        app,
        binarySettings: { contentTypes: ["application/octet-stream", "font/*", "image/*", "application/pdf"] },
        stripBasePath: false,
        resolutionMode: "PROMISE"
      });
    }

    return serverlessExpress(event, context);
  } catch (error) {
    console.error("Lessons API failed to start:", error);
    return {
      statusCode: 500,
      headers: {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Headers": "Content-Type,Authorization",
        "Access-Control-Allow-Methods": "GET,POST,PUT,DELETE,OPTIONS"
      },
      body: JSON.stringify({
        error: "Internal server error",
        timestamp: new Date().toISOString()
      })
    };
  }
};

export const mauticSync = async (event, _context) => {
  await checkInit();
  const { MauticHelper } = await import("./dist/helpers/MauticHelper.js");
  await MauticHelper.logLessonDownload(event.churchId, event.lessonId, event.au);
};

export const videoPingback = async (event, _context) => {
  await checkInit();
  await TranscodeHelper.handlePingback(event);
};

export const zipBundles = async (event, context) => {
  const startTime = Date.now();
  console.debug("Lambda zipBundles invoked", {
    requestId: context.awsRequestId,
    timestamp: new Date().toISOString()
  });

  try {
    await checkInit();

    const { Repositories } = await import("./dist/repositories/Repositories.js");
    const initialPending = await Repositories.getCurrent().bundle.loadPendingUpdate(50);
    console.debug(`Initial queue depth: ${initialPending.length}`);

    await ZipHelper.zipPendingBundles();
    await GeoHelper.lookupMissing();

    const finalPending = await Repositories.getCurrent().bundle.loadPendingUpdate(50);
    const processingTime = Date.now() - startTime;

    const metrics = {
      initialQueueDepth: initialPending.length,
      finalQueueDepth: finalPending.length,
      processed: initialPending.length - finalPending.length,
      processingTimeMs: processingTime,
      requestId: context.awsRequestId,
      timestamp: new Date().toISOString()
    };

    (metrics.initialQueueDepth > 0 ? console.info : console.debug)("Lambda zipBundles completed successfully", metrics);

    return {
      statusCode: 200,
      body: JSON.stringify({
        success: true,
        ...metrics
      })
    };
  } catch (error) {
    const processingTime = Date.now() - startTime;
    const errorDetails = {
      error: error.message,
      stack: error.stack,
      processingTimeMs: processingTime,
      requestId: context.awsRequestId,
      timestamp: new Date().toISOString()
    };

    console.error("Lambda zipBundles failed", errorDetails);

    return {
      statusCode: 500,
      body: JSON.stringify({
        success: false,
        ...errorDetails
      })
    };
  }
};

// Preserve the existing deployment hook. Only the worker upgrades the schema.
export const migrate = async (event) => {
  await checkInit();
  // A retry after a worker upgrade may still be running the previous API.
  if (event?.op === "workerVersion") return { ok: true, version: await workerVersion(), history: await schemaHistory() };
  return { ok: true, version: await checkSchema(), applied: [], pending: [] };
};
