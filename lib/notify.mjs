import { spawn } from "node:child_process";

const ANOMALY_CODES = new Set(["family_mismatch", "mismatch", "not_model"]);

export function isAnomalyVerdict(verdict) {
  return Boolean(verdict && ANOMALY_CODES.has(verdict.code));
}

function escapeXml(text) {
  return String(text ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/**
 * Send a native Windows 10/11 desktop Toast notification (non-blocking, best-effort).
 */
export function sendWindowsToast({ title, body, enabled = true }) {
  if (!enabled || process.platform !== "win32") {
    return { sent: false, reason: !enabled ? "disabled" : "unsupported_platform" };
  }

  const safeTitle = escapeXml(String(title || "Magpie 模型指纹检测").slice(0, 120));
  const safeBody = escapeXml(String(body || "").slice(0, 240));

  const ps = [
    "[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null",
    "[Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] | Out-Null",
    "$xmlText = [Console]::In.ReadToEnd()",
    "$doc = New-Object Windows.Data.Xml.Dom.XmlDocument",
    "$doc.LoadXml($xmlText)",
    "$toast = New-Object Windows.UI.Notifications.ToastNotification $doc",
    "$appId = '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe'",
    "[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($appId).Show($toast)",
  ].join("; ");

  const toastXml =
    `<toast><visual><binding template="ToastGeneric">` +
    `<text>${safeTitle}</text>` +
    `<text>${safeBody}</text>` +
    `</binding></visual></toast>`;

  try {
    const encoded = Buffer.from(ps, "utf16le").toString("base64");
    const child = spawn(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-EncodedCommand", encoded],
      {
        stdio: ["pipe", "ignore", "ignore"],
        windowsHide: true,
        detached: true,
      },
    );
    child.stdin.write(toastXml);
    child.stdin.end();
    child.unref();
    return { sent: true };
  } catch (err) {
    return { sent: false, reason: err?.message || String(err) };
  }
}

export function notifyIfAnomaly(record, { toastEnabled = true, notifyImpl = sendWindowsToast } = {}) {
  if (!isAnomalyVerdict(record?.verdict)) {
    return { anomaly: false, notified: false };
  }
  const v = record.verdict;
  const targetName =
    record.providerName
      ? `${record.providerName} · ${record.claimedDisplayName || record.claimedModel}`
      : record.targetAlias || record.claimedDisplayName || record.claimedModel;
  const topLabel = v.topModelName || v.topModel || "未知";
  const pct = typeof v.probability === "number" ? `${(v.probability * 100).toFixed(1)}%` : "—";
  const label =
    v.code === "family_mismatch"
      ? "疑似同家族降级/变体"
      : v.code === "mismatch"
        ? "疑似跨家族替换"
        : "疑似非大模型输出";
  const res = notifyImpl({
    enabled: toastEnabled,
    title: `Magpie 模型指纹告警：${label}`,
    body: `${targetName} → 实测最像 ${topLabel} (${pct})`,
  });
  return { anomaly: true, notified: Boolean(res?.sent) };
}
