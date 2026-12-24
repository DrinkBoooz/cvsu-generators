/**
 * Shared helpers for CvSU Classroom Attendance Portal (docs/index.html & docs/pass.html).
 * Handles ?api= resolution, strict Google Apps Script /exec validation, text/plain JSON POST,
 * Light/Dark theme persistence, and offline Service Worker registration.
 */
(function () {
  // Accepts standard (/macros/s/<id>/exec) and Google Workspace (/a/<domain>/macros/s/<id>/exec or /a/macros/<domain>/s/<id>/exec) Web App URLs
  const GAS_EXEC_RE = /^https:\/\/script\.google\.com\/(?:a\/(?:macros\/[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+\/s|[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+\/macros\/s)|macros\/s)\/[A-Za-z0-9_-]+\/exec$/;
  const DEPLOYMENT_ID_RE = /^AKfycb[A-Za-z0-9_-]{20,120}$/;
  const THEME_KEY = "cvsu_att_theme_v1";

  function getScopedThemeKey() {
    try {
      const info = resolveApiUrl();
      const scope = info && info.deploymentId ? info.deploymentId : "default";
      return "cvsu_att:" + scope + ":theme";
    } catch (e) {
      return THEME_KEY;
    }
  }

  // Frame-busting guard matching Grade Consultation Portal
  try {
    if (window.top !== window.self) {
      document.addEventListener("DOMContentLoaded", function () {
        document.body.textContent = "Embedding this portal inside a frame is disabled for security.";
      });
    }
  } catch (e) {}

  function applyTheme(theme) {
    const resolved = theme === "dark" ? "dark" : "light";
    document.documentElement.setAttribute("data-theme", resolved);
    const btn = document.getElementById("themeToggleBtn");
    if (btn) {
      btn.textContent = resolved === "dark" ? "Light mode" : "Dark mode";
      btn.setAttribute("aria-pressed", resolved === "dark" ? "true" : "false");
    }
    return resolved;
  }

  function initTheme() {
    const scopedKey = getScopedThemeKey();
    let saved = "";
    try {
      saved = localStorage.getItem(scopedKey) || localStorage.getItem(THEME_KEY) || "";
    } catch (e) {}
    const prefersDark =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-color-scheme: dark)").matches;
    const initial = saved === "dark" || saved === "light" ? saved : prefersDark ? "dark" : "light";
    applyTheme(initial);

    const btn = document.getElementById("themeToggleBtn");
    if (btn) {
      btn.addEventListener("click", () => {
        const current = document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light";
        const next = current === "dark" ? "light" : "dark";
        try {
          localStorage.setItem(scopedKey, next);
        } catch (e) {}
        applyTheme(next);
      });
    }
  }

  function resolveApiUrl() {
    const params = new URLSearchParams(window.location.search);
    const fromId = (params.get("id") || "").trim();
    if (fromId) {
      if (!DEPLOYMENT_ID_RE.test(fromId)) {
        return {
          apiUrl: "",
          deploymentId: "",
          valid: false,
          error: "This attendance link has an invalid Deployment ID. Ask your instructor for a fresh link.",
        };
      }
      return {
        apiUrl: `https://script.google.com/macros/s/${encodeURIComponent(fromId)}/exec`,
        deploymentId: fromId,
        valid: true,
        error: "",
      };
    }
    const fromQuery = (params.get("api") || "").trim();
    const fromCfg =
      (window.CVSU_ATT_CONFIG && String(window.CVSU_ATT_CONFIG.DEFAULT_API_URL || "").trim()) || "";
    const chosen = fromQuery || fromCfg;
    if (!chosen) {
      return {
        apiUrl: "",
        deploymentId: "",
        valid: false,
        error: "No class link was provided. Open the attendance link shared from your instructor's class sheet.",
      };
    }
    if (!GAS_EXEC_RE.test(chosen)) {
      return {
        apiUrl: "",
        deploymentId: "",
        valid: false,
        error: "This attendance link is not a valid Google Apps Script deployment URL. Ask your instructor for a fresh link.",
      };
    }
    return { apiUrl: chosen, deploymentId: storageScopeKey(chosen), valid: true, error: "" };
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

  function storageScopeKey(apiUrl) {
    const m = String(apiUrl || "").match(/\/s\/([A-Za-z0-9_-]+)\/exec$/);
    return m ? m[1] : "default";
  }

  function sleepWithJitter(baseMs) {
    const jitter = Math.floor(Math.random() * 500);
    return new Promise((resolve) => setTimeout(resolve, baseMs + jitter));
  }

  async function postJson(apiUrl, payload, timeoutMs) {
    const delays = [800, 1800, 3500];
    let lastErr = null;
    const bodyStr = JSON.stringify(payload || {});
    for (let attempt = 0; attempt <= delays.length; attempt++) {
      const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
      const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs || 25000) : null;
      try {
        const resp = await fetch(apiUrl, {
          method: "POST",
          credentials: "omit",
          redirect: "follow",
          headers: { "Content-Type": "text/plain; charset=utf-8" },
          body: bodyStr,
          signal: ctrl ? ctrl.signal : undefined,
        });
        if (resp.status === 429 || resp.status === 502 || resp.status === 503 || resp.status === 504) {
          throw Object.assign(new Error("HTTP " + resp.status), { isOverload: true });
        }
        const text = await resp.text();
        let data;
        try {
          data = JSON.parse(text);
        } catch (parseErr) {
          throw Object.assign(new Error("Server busy. Retrying..."), { isOverload: true });
        }
        if (data && data.retryable && attempt < delays.length) {
          await sleepWithJitter(delays[attempt]);
          continue;
        }
        return data;
      } catch (err) {
        lastErr = err;
        if (attempt < delays.length && err && err.isOverload) {
          await sleepWithJitter(delays[attempt]);
          continue;
        }
        throw err;
      } finally {
        if (timer) clearTimeout(timer);
      }
    }
    throw lastErr || new Error("Unable to reach server.");
  }

  function registerServiceWorker() {
    const isLocal = window.location.hostname === "127.0.0.1" || window.location.hostname === "localhost";
    if ("serviceWorker" in navigator && (window.location.protocol === "https:" || isLocal)) {
      navigator.serviceWorker.register("./sw.js").catch(() => {});
    }
  }

  window.CvsuAttCommon = {
    initTheme,
    resolveApiUrl,
    storageScopeKey,
    normalizeId,
    todayIso,
    postJson,
    registerServiceWorker,
  };
})();
