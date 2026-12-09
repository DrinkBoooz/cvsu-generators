/**
 * Shared helpers for CvSU Classroom Attendance Portal (docs/index.html & docs/pass.html).
 * Handles ?api= resolution, strict Google Apps Script /exec validation, text/plain JSON POST,
 * and offline Service Worker registration.
 */
(function () {
  const GAS_EXEC_RE = /^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/;

  function resolveApiUrl() {
    const params = new URLSearchParams(window.location.search);
    const fromQuery = (params.get("api") || "").trim();
    const fromCfg =
      (window.CVSU_ATT_CONFIG && String(window.CVSU_ATT_CONFIG.DEFAULT_API_URL || "").trim()) || "";
    const chosen = fromQuery || fromCfg;
    if (!chosen) {
      return { apiUrl: "", valid: false, error: "Missing ?api=<YOUR_APPS_SCRIPT_EXEC_URL> parameter." };
    }
    if (!GAS_EXEC_RE.test(chosen)) {
      return {
        apiUrl: "",
        valid: false,
        error: "Untrusted API URL rejected. Must match https://script.google.com/macros/s/<ID>/exec",
      };
    }
    return { apiUrl: chosen, valid: true, error: "" };
  }

  function normalizeId(val) {
    return String(val || "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
  }

  function todayIso() {
    const d = new Date();
    const mm = String(d.getMonth() + 1).padStart(2, "0");
    const dd = String(d.getDate()).padStart(2, "0");
    return `${d.getFullYear()}-${mm}-${dd}`;
  }

  async function postJson(apiUrl, payload, timeoutMs) {
    const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs || 20000) : null;
    try {
      const resp = await fetch(apiUrl, {
        method: "POST",
        headers: { "Content-Type": "text/plain; charset=utf-8" },
        body: JSON.stringify(payload),
        signal: ctrl ? ctrl.signal : undefined,
      });
      const text = await resp.text();
      return JSON.parse(text);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  function registerServiceWorker() {
    if ("serviceWorker" in navigator && window.location.protocol === "https:") {
      navigator.serviceWorker.register("./sw.js").catch(() => {});
    }
  }

  window.CvsuAttCommon = {
    resolveApiUrl,
    normalizeId,
    todayIso,
    postJson,
    registerServiceWorker,
  };
})();
