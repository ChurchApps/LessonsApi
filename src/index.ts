import { loadEnvFile } from "./helpers/EnvFile";
import { init } from "./App";
import { Environment } from "./helpers/Environment";

import { getDb } from "./db";
import { checkSchema } from "./db/sqlite";
import { ZipHelper } from "./helpers/ZipHelper";
import { readOnly } from "./db/readOnly";

loadEnvFile();
const port = Number(process.env.PORT || process.env.SERVER_PORT || 8090);

const env = process.env.APP_ENV || "dev";
await Environment.init(env);
await checkSchema();
const app = await init();
const server = app.listen(port, "0.0.0.0", () => {
  console.log(`Server running on port ${port}`);
});

// The Lambda schedule does not exist in a standalone installation.
let job: Promise<unknown>;
const timer = env === "selfhost" && !readOnly() && setInterval(() => {
  job ??= ZipHelper.zipPendingBundles()
    .catch(() => console.error("Lessons bundle processing failed"))
    .finally(() => { job = undefined; });
}, 300000);

function stop() {
  if (timer) clearInterval(timer);
  server.close(async () => {
    await job;
    await getDb().destroy();
  });
}
process.once("SIGTERM", stop);
process.once("SIGINT", stop);
