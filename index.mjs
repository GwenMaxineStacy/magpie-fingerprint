import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { createJobManager } from "./lib/jobs.mjs";
import { DEFAULT_GATEWAY_URL, ensureLoopbackNoProxy, normalizeGatewayUrl } from "./lib/magpie.mjs";
import { createScheduler } from "./lib/schedule.mjs";
import { createLoopbackServer, DEFAULT_PORT, hostOK, originOK } from "./lib/server.mjs";
import { createStore } from "./lib/store.mjs";

ensureLoopbackNoProxy();

let activeServer = null;
let activeScheduler = null;
let activeJobs = null;
let activeStore = null;
let activePort = null;
let requestedPort = null;
let pluginOptions = {};
let exitHooksBound = false;

const RETRY_DELAYS_MS = [150, 300, 500, 800, 1200];
const FALLBACK_PORT_SPAN = 15;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parsePort(value) {
  const port = Number(value ?? DEFAULT_PORT);
  if (port === 0) return 0;
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    return null;
  }
  return port;
}

function isPortBindError(err) {
  const code = String(err?.code || err?.errno || "").toUpperCase();
  const msg = String(err?.message || "").toLowerCase();
  return (
    code === "EADDRINUSE" ||
    code === "EACCES" ||
    msg.includes("in use") ||
    msg.includes("address already") ||
    msg.includes("failed to start server") ||
    msg.includes("port")
  );
}

function getGatewayUrl() {
  const saved = activeStore?.getState?.()?.gatewayUrl;
  return normalizeGatewayUrl(saved || pluginOptions.gatewayUrl || DEFAULT_GATEWAY_URL);
}

function writeRuntimeStatus(store, info) {
  if (!store?.dataDir) return;
  try {
    writeFileSync(
      join(store.dataDir, "runtime.json"),
      JSON.stringify({ ...info, updatedAt: new Date().toISOString() }, null, 2),
      "utf8",
    );
  } catch {
    // ignore runtime file write failure
  }
}

function bindExitHooksOnce() {
  if (exitHooksBound) return;
  exitHooksBound = true;
  const cleanup = () => {
    stopRunning();
  };
  try {
    process.once("SIGTERM", cleanup);
    process.once("SIGINT", cleanup);
    process.once("beforeExit", cleanup);
  } catch {
    // ignore
  }
}

function stopRunning() {
  try {
    activeScheduler?.stop();
  } catch {
    // ignore
  }
  try {
    activeJobs?.stopAll();
  } catch {
    // ignore
  }
  try {
    activeServer?.stop();
  } catch {
    // ignore
  }
  activeScheduler = null;
  activeJobs = null;
  activeServer = null;
  activePort = null;
  requestedPort = null;
}

async function startWithPortResilience(server, desiredPort, { retryDelays = RETRY_DELAYS_MS } = {}) {
  // 1. Try desired port first, with short backoff retries for hot-reload / host handoff
  let lastErr = null;
  const attempts = desiredPort === 0 ? 1 : retryDelays.length + 1;
  for (let i = 0; i < attempts; i++) {
    try {
      server.start(desiredPort);
      return { port: server.port, fallback: false };
    } catch (err) {
      lastErr = err;
      if (!isPortBindError(err)) throw err;
      if (i < retryDelays.length && desiredPort !== 0) {
        await sleep(retryDelays[i]);
      }
    }
  }

  // 2. Desired port is genuinely occupied or excluded (Windows excluded port range):
  //    probe consecutive fallback ports, then fall back to OS-assigned ephemeral port (0).
  const candidates = [];
  if (desiredPort > 0) {
    for (let step = 1; step <= FALLBACK_PORT_SPAN; step++) {
      const p = desiredPort + step;
      if (p <= 65535) candidates.push(p);
    }
  }
  candidates.push(0);

  for (const candidate of candidates) {
    try {
      server.start(candidate);
      return { port: server.port, fallback: true, reason: lastErr?.message || "port occupied" };
    } catch (err) {
      lastErr = err;
      if (!isPortBindError(err)) throw err;
    }
  }

  throw lastErr || new Error(`Unable to bind port ${desiredPort} or any fallback port`);
}

export default {
  id: "magpie-fingerprint",
  async server(_input, options) {
    ensureLoopbackNoProxy();
    bindExitHooksOnce();
    pluginOptions = options ?? {};
    const port = parsePort(pluginOptions.port);
    if (port === null) {
      console.error(`[magpie-fingerprint] invalid port option: ${pluginOptions.port}`);
      return {};
    }

    if (activeServer && requestedPort === port) {
      return {};
    }
    if (activeServer && requestedPort !== port) {
      stopRunning();
    }

    try {
      activeStore = createStore({ dataDir: pluginOptions.dataDir });
      activeJobs = createJobManager({ store: activeStore, getGatewayUrl });
      activeScheduler = createScheduler({ store: activeStore, jobs: activeJobs, getGatewayUrl });
      activeServer = createLoopbackServer({
        port,
        requestedPort: port,
        store: activeStore,
        jobs: activeJobs,
        scheduler: activeScheduler,
        getGatewayUrl,
      });
      const retryDelays = Array.isArray(pluginOptions._retryDelaysMs) ? pluginOptions._retryDelaysMs : RETRY_DELAYS_MS;
      const bound = await startWithPortResilience(activeServer, port, { retryDelays });
      activePort = bound.port;
      requestedPort = port;
      activeScheduler.start();
      writeRuntimeStatus(activeStore, {
        port: activePort,
        requestedPort: port,
        fallback: bound.fallback,
        reason: bound.reason || null,
      });
      if (bound.fallback) {
        console.warn(
          `[magpie-fingerprint] port ${port} unavailable (${bound.reason}); workbench fallback listening on http://127.0.0.1:${activePort}/workbench`,
        );
      } else {
        console.log(`[magpie-fingerprint] workbench listening on http://127.0.0.1:${activePort}`);
      }
    } catch (err) {
      console.error(`[magpie-fingerprint] failed to start loopback service on port ${port}: ${err?.message ?? err}`);
      stopRunning();
    }
    return {};
  },
};

export const _internal = {
  hostOK,
  originOK,
  getPort: () => activePort,
  getRequestedPort: () => requestedPort,
  getToken: () => activeServer?.token ?? null,
  stop: stopRunning,
};
