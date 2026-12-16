// The public Lambdas sign a short-lived envelope. Only this private relay has
// a client certificate. No caller can select a backend, address or port.
const { request } = require("node:https");
const { createHmac, timingSafeEqual } = require("node:crypto");
const assert = require("node:assert/strict");
const { isIPv4 } = require("node:net");

function forward(host, payload, tls) {
  return new Promise((resolve, reject) => {
    const req = request(
      {
        host,
        port: 8081,
        servername: "lessons.internal",
        method: "POST",
        path: "/v1",
        minVersion: "TLSv1.3",
        cert: tls.cert,
        key: tls.key,
        ca: tls.ca,
        rejectUnauthorized: true,
        signal: AbortSignal.timeout(10000),
      },
      (res) => {
        let size = 0;
        const parts = [];
        res.on("error", reject);
        res.on("data", (chunk) => {
          size += chunk.length;
          if (size > 5500000) res.destroy(new Error("Response too large"));
          else parts.push(chunk);
        });
        res.on("end", () => {
          if (res.statusCode !== 200) return reject(new Error("Worker error"));
          resolve(Buffer.concat(parts).toString());
        });
      }
    );
    req.on("error", reject);
    req.end(payload);
  });
}

function verify({ body, mac }, secret) {
  assert(typeof body === "string" && Buffer.byteLength(body) <= 5000000);
  assert(/^[0-9a-f]{64}$/.test(secret) && /^[0-9a-f]{64}$/.test(mac));
  assert(timingSafeEqual(createHmac("sha256", secret).update(body).digest(), Buffer.from(mac, "hex")));
  const { until, input } = JSON.parse(body);
  assert(Number.isSafeInteger(until) && until > Date.now() && until <= Date.now() + 30000);
  assert(input.module === "lessons" && ["query", "health", "begin", "commit", "rollback"].includes(input.op));
  return input;
}
exports.verify = verify;
exports.forward = forward;
exports.handler = async (event) => {
  try {
    const input = verify(event, process.env.AUTH);
    const address = process.env.WORKER_IP;
    assert(isIPv4(address) && address.startsWith("10.95.0.") && Number(address.split(".")[3]) >= 132);
    return JSON.parse(await forward(address, JSON.stringify(input), JSON.parse(process.env.WORKER_TLS)));
  } catch {
    throw Error("Private Lessons gateway unavailable");
  }
};
