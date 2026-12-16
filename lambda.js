import { configure } from "@codegenie/serverless-express";
import { init } from "./dist/App.js";
import { TranscodeHelper } from "./dist/helpers/TranscodeHelper.js";
import { Environment } from "./dist/helpers/Environment.js";
import { ZipHelper } from "./dist/helpers/ZipHelper.js";
import { GeoHelper } from "./dist/helpers/GeoHelper.js";
import { MigrationRunner } from "./dist/helpers/MigrationRunner.js";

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
    return {
      statusCode: 500,
      headers: {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Headers": "Content-Type,Authorization",
        "Access-Control-Allow-Methods": "GET,POST,PUT,DELETE,OPTIONS"
      },
      body: JSON.stringify({
        error: "Internal server error",
        message: error.message,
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

// Applies pending database migrations. The deploy workflow invokes this after `node deploy/deploy.mjs deploy`;
// the prod database is VPC-only, so the GitHub runner can't run `yarn migrate` itself.
export const migrate = async () => {
  await checkInit();
  const { storage, checkSchema } = await import("./dist/db/sqlite.js");
  if (storage() !== "mysql") {
    // Only the separate worker can upgrade its schema, before it accepts traffic.
    return { ok: true, version: await checkSchema(), applied: [], pending: [] };
  }
  const result = await MigrationRunner.run();
  if (result.applied.length) console.log(`[migrate] applied ${result.applied.join(", ")}`);
  else if (result.ok) console.log("[migrate] up to date");
  if (result.error) console.error(`[migrate] ${result.failed ? `${result.failed} failed - ` : ""}${result.error}`);
  return result;
};
