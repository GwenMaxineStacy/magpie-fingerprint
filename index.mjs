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
let pluginOptions = {};

function parsePort(value) {
  const port = Number(value ?? DEFAULT_PORT);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    return null;
  }
  return port;
}

function getGatewayUrl() {
  return normalizeGatewayUrl(pluginOptions.gatewayUrl || DEFAULT_GATEWAY_URL);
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
}

export default {
  id: "magpie-fingerprint",
  async server(_input, options) {
    ensureLoopbackNoProxy();
    pluginOptions = options ?? {};
    const port = parsePort(pluginOptions.port);
    if (!port) {
      console.error(`[magpie-fingerprint] invalid port option: ${pluginOptions.port}`);
      return {};
    }

    if (activeServer && activePort === port) {
      return {};
    }
    if (activeServer && activePort !== port) {
      stopRunning();
    }

    try {
      activeStore = createStore({ dataDir: pluginOptions.dataDir });
      activeJobs = createJobManager({ store: activeStore, getGatewayUrl });
      activeScheduler = createScheduler({ store: activeStore, jobs: activeJobs, getGatewayUrl });
      activeServer = createLoopbackServer({
        port,
        store: activeStore,
        jobs: activeJobs,
        scheduler: activeScheduler,
        getGatewayUrl,
      });
      activeServer.start();
      activePort = activeServer.port;
      activeScheduler.start();
      console.log(`[magpie-fingerprint] workbench listening on http://127.0.0.1:${activePort}`);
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
  getToken: () => activeServer?.token ?? null,
  stop: stopRunning,
};
