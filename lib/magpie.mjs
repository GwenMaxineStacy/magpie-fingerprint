export const DEFAULT_GATEWAY_URL = "http://127.0.0.1:3425";

const providerNameCache = new Map();

/**
 * Ensure loopback hosts bypass any system HTTP_PROXY/HTTPS_PROXY inherited by magpie-bun
 * without disturbing proxy routing for external URLs.
 */
export function ensureLoopbackNoProxy() {
  const required = ["127.0.0.1", "localhost", "::1"];
  for (const key of ["NO_PROXY", "no_proxy"]) {
    const existing = String(process.env[key] || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const lower = new Set(existing.map((s) => s.toLowerCase()));
    for (const host of required) {
      if (!lower.has(host)) {
        existing.push(host);
        lower.add(host);
      }
    }
    process.env[key] = existing.join(",");
  }
}

export function normalizeGatewayUrl(raw) {
  const text = String(raw || DEFAULT_GATEWAY_URL).trim().replace(/\/+$/, "");
  try {
    const u = new URL(text);
    if (u.protocol !== "http:" && u.protocol !== "https:") return DEFAULT_GATEWAY_URL;
    return `${u.protocol}//${u.host}`;
  } catch {
    return DEFAULT_GATEWAY_URL;
  }
}

export function resolveMagpieApiBase(gatewayUrl = DEFAULT_GATEWAY_URL) {
  return `${normalizeGatewayUrl(gatewayUrl)}/v1`;
}

/**
 * Cache friendly provider display names obtained from magpie.read("providers:list") on the shell page.
 */
export function updateProviderNames(list) {
  if (!list) return;
  if (Array.isArray(list)) {
    for (const item of list) {
      const id = String(item?.id || item?.key || "").trim();
      const name = String(item?.name || item?.label || item?.title || "").trim();
      if (id && name) providerNameCache.set(id, name);
    }
    return;
  }
  if (typeof list === "object") {
    for (const [id, name] of Object.entries(list)) {
      if (id && typeof name === "string" && name.trim()) {
        providerNameCache.set(id.trim(), name.trim());
      }
    }
  }
}

export function pickRecommendedApi(nativeEndpoints = []) {
  const eps = Array.isArray(nativeEndpoints) ? nativeEndpoints : [];
  if (eps.includes("/v1/chat/completions")) return "chat_completions";
  if (eps.includes("/v1/responses")) return "responses";
  if (eps.includes("/v1/messages")) return "messages";
  return "chat_completions";
}

function inferProviderLabelFromModel(modelObj, providerId) {
  if (providerNameCache.has(providerId)) {
    return providerNameCache.get(providerId);
  }
  const label = String(modelObj?.magpie_label || "");
  const sepIdx = label.lastIndexOf(" · ");
  if (sepIdx > 0 && sepIdx + 3 < label.length) {
    return label.slice(sepIdx + 3).trim();
  }
  if (providerId === "group") return "路由组 / Routing Groups";
  if (providerId === "auto") return "自动路由 / Auto";
  return providerId;
}

export function parseMagpieCatalog(modelsArray = [], gatewayUrl = DEFAULT_GATEWAY_URL) {
  const providerMap = new Map();

  for (const item of Array.isArray(modelsArray) ? modelsArray : []) {
    const fullId = String(item?.id || "").trim();
    if (!fullId) continue;
    const slashIdx = fullId.indexOf("/");
    const providerId = slashIdx > 0 ? fullId.slice(0, slashIdx) : String(item?.owned_by || "magpie");
    const rawModel = slashIdx > 0 ? fullId.slice(slashIdx + 1) : fullId;
    const isGroup = providerId === "group" || providerId === "auto";

    if (!providerMap.has(providerId)) {
      providerMap.set(providerId, {
        id: providerId,
        name: inferProviderLabelFromModel(item, providerId),
        isGroup,
        models: [],
      });
    } else if (!providerNameCache.has(providerId)) {
      const current = providerMap.get(providerId);
      if (current.name === providerId) {
        const inferred = inferProviderLabelFromModel(item, providerId);
        if (inferred !== providerId) current.name = inferred;
      }
    }

    const nativeEndpoints = Array.isArray(item?.native_endpoints) ? item.native_endpoints : [];
    const reasoningLevels = Array.isArray(item?.reasoning_levels)
      ? item.reasoning_levels.filter((x) => typeof x === "string" && x.trim())
      : [];

    providerMap.get(providerId).models.push({
      id: fullId,
      providerId,
      rawModel,
      displayName: String(item?.display_name || rawModel),
      label: String(item?.magpie_label || item?.display_name || fullId),
      ownedBy: String(item?.owned_by || providerId),
      nativeEndpoints,
      recommendedApi: pickRecommendedApi(nativeEndpoints),
      reasoning: Boolean(item?.reasoning),
      reasoningLevels,
      serviceTiers: Array.isArray(item?.service_tiers) ? item.service_tiers : [],
    });
  }

  // Sort real providers first, routing groups at the end
  const providers = Array.from(providerMap.values()).sort((a, b) => {
    if (a.isGroup !== b.isGroup) return a.isGroup ? 1 : -1;
    return a.name.localeCompare(b.name, "zh-CN");
  });

  return {
    ok: true,
    gatewayUrl: normalizeGatewayUrl(gatewayUrl),
    totalModels: providers.reduce((sum, p) => sum + p.models.length, 0),
    providers,
    fetchedAt: new Date().toISOString(),
  };
}

/**
 * Fetch live provider & model catalog from the local Magpie gateway (/v1/models).
 */
export async function fetchMagpieCatalog(options = {}) {
  ensureLoopbackNoProxy();
  const gatewayUrl = normalizeGatewayUrl(options.gatewayUrl);
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const timeoutMs = options.timeoutMs ?? 5_000;

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(new Error("magpie_catalog_timeout")), timeoutMs);
  try {
    const res = await fetchImpl(`${gatewayUrl}/v1/models`, {
      method: "GET",
      headers: { accept: "application/json" },
      signal: ctrl.signal,
    });
    if (!res.ok) {
      throw new Error(`Magpie /v1/models returned HTTP ${res.status}`);
    }
    const json = await res.json();
    const list = Array.isArray(json?.data) ? json.data : Array.isArray(json) ? json : [];
    return parseMagpieCatalog(list, gatewayUrl);
  } finally {
    clearTimeout(timer);
  }
}
