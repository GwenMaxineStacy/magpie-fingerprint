import { randomUUID } from "node:crypto";
import { runDetection } from "./detect.mjs";
import { DEFAULT_GATEWAY_URL } from "./magpie.mjs";
import { notifyIfAnomaly, sendWindowsToast } from "./notify.mjs";

const encoder = new TextEncoder();

export function createJobManager({
  store,
  runDetectionImpl = runDetection,
  notifyImpl = sendWindowsToast,
  getGatewayUrl = () => DEFAULT_GATEWAY_URL,
}) {
  let manualJob = null;
  let manualCtrl = null;
  let autoJob = null;
  let autoCtrl = null;
  const subscribers = new Set();

  function formatSse(event, data) {
    return encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  }

  function broadcast(event, data) {
    const chunk = formatSse(event, data);
    for (const sub of subscribers) {
      try {
        sub.enqueue(chunk);
      } catch {
        subscribers.delete(sub);
      }
    }
  }

  function snapshot() {
    const st = store.getState();
    return {
      manualJob,
      autoJob,
      unreadAnomalies: st.unreadAnomalies || 0,
    };
  }

  function recordAnomalyIfNeeded(record) {
    const st = store.getState();
    const res = notifyIfAnomaly(record, {
      toastEnabled: st.toastEnabled !== false,
      notifyImpl,
    });
    if (res.anomaly) {
      const count = store.incrementUnreadAnomalies();
      broadcast("anomaly_update", { unreadAnomalies: count });
    }
    return res;
  }

  function subscribe() {
    let controllerRef = null;
    let heartbeat = null;
    const stream = new ReadableStream({
      start(controller) {
        controllerRef = controller;
        subscribers.add(controller);
        controller.enqueue(formatSse("snapshot", snapshot()));
        heartbeat = setInterval(() => {
          try {
            controller.enqueue(encoder.encode(": keepalive\n\n"));
          } catch {
            clearInterval(heartbeat);
            subscribers.delete(controller);
          }
        }, 15_000);
      },
      cancel() {
        if (heartbeat) clearInterval(heartbeat);
        if (controllerRef) subscribers.delete(controllerRef);
      },
    });
    return stream;
  }

  function startManualJob(rawConfig) {
    if (manualJob && manualJob.status === "running") {
      throw new Error("A manual detection is already running");
    }
    const count = rawConfig?.count === undefined ? 3 : Number(rawConfig.count);
    const id = randomUUID();
    const ctrl = new AbortController();
    manualCtrl = ctrl;

    const sourceMode = rawConfig?.sourceMode === "magpie" ? "magpie" : "external";
    const magpieModelId = String(rawConfig?.magpieModelId || "").trim();
    const claimedModel = String(
      rawConfig?.claimedModel ||
        (sourceMode === "magpie" && magpieModelId.includes("/")
          ? magpieModelId.slice(magpieModelId.indexOf("/") + 1)
          : rawConfig?.model || magpieModelId),
    ).trim();

    manualJob = {
      id,
      source: "manual",
      sourceMode,
      providerId: String(rawConfig?.providerId || "").trim(),
      providerName: String(rawConfig?.providerName || "").trim(),
      magpieModelId,
      status: "running",
      startedAt: new Date().toISOString(),
      finishedAt: null,
      baseUrl:
        sourceMode === "magpie"
          ? `${getGatewayUrl()}/v1`
          : String(rawConfig.baseUrl || "").trim().replace(/\/+$/, ""),
      claimedModel,
      claimedDisplayName: String(rawConfig?.claimedDisplayName || "").trim(),
      api: rawConfig.api || "chat_completions",
      effort: rawConfig.effort || "",
      count: Number.isInteger(count) ? count : 3,
      samples: Array.from({ length: Number.isInteger(count) ? count : 3 }, (_, i) => ({
        index: i,
        state: "queued",
        count: 0,
        expected_count: 0,
        first_byte_ms: null,
        response_model: null,
        response_id: null,
        error: null,
        language: null,
      })),
      result: null,
      error: null,
    };

    broadcast("manual_started", manualJob);

    const state = store.getState();

    (async () => {
      try {
        const res = await runDetectionImpl(rawConfig, {
          signal: ctrl.signal,
          minProbability: state.minProbability ?? 0.5,
          offlineBankDir: state.offlineBankDir || "",
          checkBankBeforeDetect: state.checkBankBeforeDetect !== false,
          gatewayUrl: getGatewayUrl(),
          onSample: (index, sample) => {
            if (!manualJob || manualJob.id !== id) return;
            manualJob.samples[index] = sample;
            broadcast("sample", { jobId: id, source: "manual", index, sample });
          },
        });

        const cancelled = ctrl.signal.aborted && !res.analysis;
        manualJob = {
          ...manualJob,
          status: cancelled ? "cancelled" : res.error && !res.analysis ? "error" : "done",
          finishedAt: new Date().toISOString(),
          samples: res.samples?.length ? res.samples : manualJob.samples,
          result: res,
          error: res.error,
        };

        if (!cancelled) {
          const saved = store.appendResult({
            id,
            source: "manual",
            sourceMode: res.sourceMode,
            providerId: res.providerId,
            providerName: res.providerName,
            magpieModelId: res.magpieModelId,
            targetId: null,
            targetAlias: res.providerName
              ? `${res.providerName} · ${res.claimedDisplayName || res.claimedModel}`
              : null,
            baseUrl: res.baseUrl,
            claimedModel: res.claimedModel,
            claimedDisplayName: res.claimedDisplayName,
            api: res.api,
            effort: res.effort,
            durationMs: res.durationMs,
            builtAt: res.builtAt,
            bankSource: res.bankSource,
            verdict: res.verdict,
            analysis: res.analysis,
            samples: res.samples,
            error: res.error,
          });
          recordAnomalyIfNeeded(saved);
        }
        broadcast(cancelled ? "manual_cancelled" : "manual_done", manualJob);
      } catch (err) {
        const cancelled = ctrl.signal.aborted;
        manualJob = {
          ...manualJob,
          status: cancelled ? "cancelled" : "error",
          finishedAt: new Date().toISOString(),
          error: err?.message || String(err),
        };
        broadcast(cancelled ? "manual_cancelled" : "manual_error", manualJob);
      } finally {
        if (manualCtrl === ctrl) manualCtrl = null;
      }
    })();

    return manualJob;
  }

  function cancelManualJob() {
    if (!manualCtrl || !manualJob || manualJob.status !== "running") {
      return false;
    }
    manualCtrl.abort(new Error("cancelled_by_user"));
    return true;
  }

  function setAutoJobState(nextState, ctrl = undefined) {
    autoJob = nextState;
    if (ctrl !== undefined) autoCtrl = ctrl;
    broadcast("auto_update", autoJob);
  }

  function cancelAutoJob() {
    if (!autoCtrl || !autoJob || autoJob.status !== "running") {
      return false;
    }
    autoCtrl.abort(new Error("cancelled_by_user"));
    return true;
  }

  function isAutoRunning() {
    return Boolean(autoJob && autoJob.status === "running");
  }

  function stopAll() {
    cancelManualJob();
    cancelAutoJob();
    for (const sub of subscribers) {
      try {
        sub.close();
      } catch {
        // ignore
      }
    }
    subscribers.clear();
  }

  return {
    snapshot,
    subscribe,
    startManualJob,
    cancelManualJob,
    setAutoJobState,
    cancelAutoJob,
    isAutoRunning,
    recordAnomalyIfNeeded,
    broadcast,
    stopAll,
  };
}
