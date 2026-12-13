(() => {
  const DEFAULT_PORT = 43881;
  const DEFAULT_GATEWAY = "http://127.0.0.1:3425";
  const $ = (id) => document.getElementById(id);
  const stayOnShell = new URLSearchParams(location.search).has("settings");

  const I18N = {
    zh: {
      title: "模型指纹检测",
      subtitle: "直接检测 Magpie 已接入的提供商与模型，或检测任意外部接口",
      openWorkbench: "进入检测工作台",
      connHeading: "服务与连接",
      serviceAddr: "回环工作台地址",
      gatewayAddr: "Magpie 网关地址",
      settingsHeading: "插件端口与网关设置",
      portLabel: "回环端口（1024–65535，默认 43881）",
      gatewayLabel: "Magpie 网关地址（默认 http://127.0.0.1:3425）",
      saveOptions: "保存设置",
      randomPort: "端口被占？随机换一个",
      sourceCode: "源码",
      noticeHeading: "说明",
      noticeText: "结果是基于 Dubias 参考库的封闭集合统计排序，不是模型身份证明。仅支持桌面端 / 本机浏览器回环访问，不拦截 Agent 日常流量。",
      invalidPort: "端口必须是 1024–65535 的整数。",
      invalidGateway: "网关地址必须是合法的 http/https URL。",
      saving: "正在保存…",
      saved: "已保存设置。",
      saveFailed: "保存失败，请稍后重试（选项限频每秒一次）。",
      providersReady: "已读取 Magpie 提供商：",
    },
    en: {
      title: "Model Fingerprint",
      subtitle: "Test connected Magpie providers & models directly, or probe external APIs",
      openWorkbench: "Open Workbench",
      connHeading: "Service & Connection",
      serviceAddr: "Loopback Workbench",
      gatewayAddr: "Magpie Gateway",
      settingsHeading: "Plugin Port & Gateway Options",
      portLabel: "Loopback port (1024–65535, default 43881)",
      gatewayLabel: "Magpie gateway URL (default http://127.0.0.1:3425)",
      saveOptions: "Save Settings",
      randomPort: "Port busy? Pick random",
      sourceCode: "Source",
      noticeHeading: "Note",
      noticeText: "Results are closed-set rankings within the Dubias reference bank, not identity proof. Loopback access works on desktop/local browser only.",
      invalidPort: "Port must be an integer between 1024 and 65535.",
      invalidGateway: "Gateway URL must be a valid http/https address.",
      saving: "Saving…",
      saved: "Settings saved.",
      saveFailed: "Failed to save (options are throttled to once per second).",
      providersReady: "Magpie providers read: ",
    },
  };

  let lang = "zh";
  let dark = false;
  let savedOptions = {};
  let providerMap = {};
  let providerIconMap = {};

  function pickLang(raw) {
    return String(raw || "").toLowerCase().startsWith("zh") ? "zh" : "en";
  }

  function serviceBaseUrl() {
    const fallbackPort = (() => {
      const p = Number(savedOptions?.port);
      return Number.isInteger(p) && p >= 1024 && p <= 65535 ? p : DEFAULT_PORT;
    })();
    const injected = window.magpie?.service;
    if (typeof injected === "string" && /^https?:\/\//.test(injected)) {
      try {
        const u = new URL(injected);
        // On Windows Wails, virtual host wails.localhost has no TCP listener on custom ports;
        // always target real loopback 127.0.0.1 for the local Bun service.
        if (u.hostname === "wails.localhost" || u.hostname.endsWith(".wails.localhost")) {
          const port = u.port || String(fallbackPort);
          return `http://127.0.0.1:${port}`;
        }
        return injected.replace(/\/+$/, "");
      } catch {
        // fall through
      }
    }
    return `http://127.0.0.1:${fallbackPort}`;
  }

  function gatewayUrl() {
    return String(savedOptions?.gatewayUrl || DEFAULT_GATEWAY).replace(/\/+$/, "");
  }

  function collectThemeTokens() {
    const cs = getComputedStyle(document.documentElement);
    const names = [
      "--magpie-bg",
      "--magpie-card",
      "--magpie-fg",
      "--magpie-muted",
      "--magpie-line",
      "--magpie-accent",
      "--magpie-accent-soft",
      "--magpie-accent-fg",
      "--magpie-red",
      "--magpie-green",
      "--magpie-font",
      "--magpie-code",
    ];
    const tokens = {};
    for (const name of names) {
      const val = cs.getPropertyValue(name).trim();
      if (val) tokens[name] = val;
    }
    return tokens;
  }

  function encodeHashContext() {
    const payload = {
      lang,
      dark,
      tokens: collectThemeTokens(),
      providers: providerMap,
      providerIcons: providerIconMap,
      shellUrl: location.href.split("#")[0].split("?")[0] + "?settings=1",
    };
    const json = JSON.stringify(payload);
    const bytes = new TextEncoder().encode(json);
    let bin = "";
    for (const b of bytes) bin += String.fromCharCode(b);
    return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }

  function navigateToWorkbench() {
    const target = new URL(serviceBaseUrl() + "/workbench");
    target.searchParams.set("lang", lang);
    target.searchParams.set("theme", dark ? "dark" : "light");
    target.hash = "ctx=" + encodeHashContext();
    location.assign(target.href);
  }

  function applyTexts() {
    const dict = I18N[lang] || I18N.en;
    document.documentElement.lang = lang;
    document.querySelectorAll("[data-t]").forEach((el) => {
      if (dict[el.dataset.t]) el.textContent = dict[el.dataset.t];
    });
    $("service-url").textContent = serviceBaseUrl();
    $("gateway-url").textContent = gatewayUrl();
    const count = Object.keys(providerMap).length;
    $("provider-summary").textContent = count > 0 ? `${dict.providersReady}${count}` : "";
  }

  function setStatus(key, isError = false) {
    const dict = I18N[lang] || I18N.en;
    const el = $("status");
    el.textContent = dict[key] || key;
    el.dataset.error = String(isError);
    el.hidden = false;
  }

  $("open-workbench").addEventListener("click", navigateToWorkbench);

  async function saveOptions() {
    const rawPort = $("port-input").value.trim();
    const port = rawPort === "" ? DEFAULT_PORT : Number(rawPort);
    if (!Number.isInteger(port) || port < 1024 || port > 65535) {
      setStatus("invalidPort", true);
      return;
    }
    const rawGw = $("gateway-input").value.trim() || DEFAULT_GATEWAY;
    let gw;
    try {
      const u = new URL(rawGw);
      if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error();
      gw = `${u.protocol}//${u.host}`;
    } catch {
      setStatus("invalidGateway", true);
      return;
    }
    $("save-options").disabled = true;
    setStatus("saving", false);
    try {
      const current = (await magpie.options.get()) || {};
      savedOptions = await magpie.options.set({ ...current, port, gatewayUrl: gw });
      applyTexts();
      setStatus("saved", false);
    } catch {
      setStatus("saveFailed", true);
    } finally {
      $("save-options").disabled = false;
    }
  }

  $("settings-form").addEventListener("submit", (e) => e.preventDefault());
  $("save-options").addEventListener("click", saveOptions);
  $("random-port")?.addEventListener("click", async () => {
    const nextPort = 34000 + Math.floor(Math.random() * 15000);
    $("port-input").value = String(nextPort);
    await saveOptions();
  });

  (async () => {
    try {
      const theme = await magpie.ready;
      lang = pickLang(theme?.lang || navigator.language);
      dark = Boolean(theme?.dark);
      magpie.onTheme?.((t) => {
        lang = pickLang(t?.lang || navigator.language);
        dark = Boolean(t?.dark);
        applyTexts();
      });
      savedOptions = (await magpie.options.get()) || {};
      $("port-input").value = String(savedOptions.port ?? DEFAULT_PORT);
      $("gateway-input").value = String(savedOptions.gatewayUrl ?? DEFAULT_GATEWAY);

      try {
        const provs = await magpie.read("providers:list");
        const list = Array.isArray(provs) ? provs : Array.isArray(provs?.providers) ? provs.providers : [];
        for (const p of list) {
          const id = String(p?.id || p?.key || "").trim();
          const name = String(p?.name || p?.label || p?.title || "").trim();
          if (id && name) providerMap[id] = name;
          const icon = String(p?.icon || p?.iconUrl || p?.logo || "").trim();
          if (id && icon && icon.length <= 4096 && /^(https:\/\/|data:image\/)/i.test(icon)) {
            providerIconMap[id] = icon;
          }
        }
      } catch {
        // providers:list optional; workbench still fetches /v1/models directly
      }
    } catch {
      lang = pickLang(navigator.language);
      $("port-input").value = String(DEFAULT_PORT);
      $("gateway-input").value = DEFAULT_GATEWAY;
    }

    applyTexts();
    const navType = performance.getEntriesByType?.("navigation")?.[0]?.type;
    // Auto-open the workbench directly when clicked from Magpie's sidebar,
    // unless the user intentionally returned via Back / ?settings=1.
    if (!stayOnShell && navType !== "back_forward" && window.magpie) {
      navigateToWorkbench();
    }
  })();
})();
