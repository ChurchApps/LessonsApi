// Loads ./.env into process.env (existing vars win). A missing file is fine, e.g. on Lambda.
export function loadEnvFile(path = ".env") {
  try {
    process.loadEnvFile(path);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
  }
}
