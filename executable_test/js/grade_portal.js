/**
 * Grade Consultation Portal Companion & Live Sheet Viewer (executable_test/js/grade_portal.js)
 * - Stores instructor's own Grade Portal Deployment ID locally (never committed to Git).
 * - Generates shareable Student & Instructor Admin links pointing to docs/grades/.
 * - Connects directly to the instructor's live Google Sheet (/exec) via adminLogin/adminOverview
 *   to view per-section student, activation, signature, and pass progress inside CvSU Gen.exe.
 * - Admin Passcode and session token stay strictly in memory (never written to localStorage/disk).
 */
(function () {
  const STORAGE_ID_KEY = "cvsu_grade_portal_deployment_id_v1";
  const STORAGE_BASE_KEY = "cvsu_grade_portal_base_url_v1";
  const DEFAULT_BASE_URL = "https://drinkboooz.github.io/cvsu-generators/grades/";
  const DEPLOY_ID_RE = /^[A-Za-z0-9_-]{20,}$/;
  const EXEC_URL_RE = /^https:\/\/script\.google\.com\/macros\/s\/([A-Za-z0-9_-]{20,})\/exec(?:\?.*)?$/;

  let memoryAdminToken = "";
  let memoryAdminExp = 0;

  function el(id) {
    return document.getElementById(id);
  }

  function extractDeploymentId(raw) {
    const trimmed = String(raw || "").trim();
    if (!trimmed) return "";
    const m = trimmed.match(EXEC_URL_RE);
    if (m) return m[1];
    if (DEPLOY_ID_RE.test(trimmed)) return trimmed;
    return "";
  }

  function normalizeBaseUrl(raw) {
    const trimmed = String(raw || "").trim() || DEFAULT_BASE_URL;
    return trimmed.endsWith("/") ? trimmed : trimmed + "/";
  }

  function getExecUrl(deployId) {
    return "https://script.google.com/macros/s/" + encodeURIComponent(deployId) + "/exec";
  }

  function setStatus(text, isError) {
    const statusEl = el("gradePortalStatusMsg");
    if (!statusEl) return;
    statusEl.textContent = text;
    statusEl.classList.toggle("grade-portal-status-err", Boolean(isError));
  }

  async function postGradeApi(deployId, payload) {
    const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), 25000) : null;
    try {
      const res = await fetch(getExecUrl(deployId), {
        method: "POST",
        credentials: "omit",
        headers: { "Content-Type": "text/plain; charset=utf-8" },
        body: JSON.stringify(payload),
        signal: ctrl ? ctrl.signal : undefined,
      });
      const text = await res.text();
      try {
        return JSON.parse(text);
      } catch (parseErr) {
        throw new Error("Server returned a non-JSON response. Verify the Deployment ID and Web App access.");
      }
    } catch (err) {
      if (err && err.name === "AbortError") {
        throw new Error("Request timed out after 25s. Check your internet connection and try again.");
      }
      throw err;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  function renderLiveOverview(data) {
    const panel = el("gradePortalLivePanel");
    const metaEl = el("gradePortalLiveMeta");
    const metricsEl = el("gradePortalLiveMetrics");
    const warnEl = el("gradePortalLiveWarnings");
    const tbody = el("gradePortalSectionsBody");
    const signOutBtn = el("btnGradePortalSignOut");
    const refreshBtn = el("btnGradePortalRefresh");
    if (!panel || !metricsEl || !tbody) return;

    const settings = (data && data.settings) || {};
    const totals = (data && data.totals) || {};
    const sections = Array.isArray(data && data.sections) ? data.sections : [];
    const warnings = Array.isArray(data && data.capacityWarnings) ? data.capacityWarnings : [];

    if (metaEl) {
      const parts = [];
      if (settings.courseTitle) parts.push(settings.courseTitle);
      if (settings.termLabel) parts.push(settings.termLabel);
      parts.push(settings.publishEnabled ? "Portal published" : "Portal hidden");
      if (data && data.unreadFeedback > 0) {
        parts.push(`${data.unreadFeedback} unread feedback`);
      }
      metaEl.textContent = parts.join(" · ");
    }

    // Build summary metric pills safely via DOM APIs
    metricsEl.textContent = "";
    const stats = [
      { label: "Students", value: totals.totalStudents ?? 0 },
      { label: "Activated", value: totals.activatedStudents ?? 0 },
      { label: "Signed", value: totals.signedStudents ?? 0 },
      { label: "Passed", value: totals.passedCount ?? 0 },
    ];
    stats.forEach((item) => {
      const chip = document.createElement("div");
      chip.className = "grade-portal-metric";
      const valNode = document.createElement("strong");
      valNode.className = "tabular-nums";
      valNode.textContent = String(item.value);
      const lblNode = document.createElement("span");
      lblNode.textContent = item.label;
      chip.appendChild(valNode);
      chip.appendChild(lblNode);
      metricsEl.appendChild(chip);
    });

    if (warnEl) {
      if (warnings.length > 0) {
        warnEl.textContent = warnings.join(" ");
        warnEl.classList.remove("d-none");
      } else {
        warnEl.textContent = "";
        warnEl.classList.add("d-none");
      }
    }

    tbody.textContent = "";
    if (!sections.length) {
      const tr = document.createElement("tr");
      const td = document.createElement("td");
      td.colSpan = 6;
      td.textContent = "No sections found in this Google Sheet yet.";
      tr.appendChild(td);
      tbody.appendChild(tr);
    } else {
      sections.forEach((sec) => {
        const tr = document.createElement("tr");
        const cells = [
          sec.section || sec.name || "—",
          sec.totalStudents ?? 0,
          sec.activatedStudents ?? 0,
          sec.signedStudents ?? 0,
          sec.approvedCells ?? 0,
          sec.stampedCells ?? 0,
        ];
        cells.forEach((val, idx) => {
          const td = document.createElement("td");
          if (idx > 0) td.className = "tabular-nums";
          td.textContent = String(val);
          tr.appendChild(td);
        });
        tbody.appendChild(tr);
      });
    }

    panel.classList.remove("d-none");
    if (signOutBtn) signOutBtn.classList.remove("d-none");
    if (refreshBtn) refreshBtn.classList.remove("d-none");
  }

  async function loadGradePortalSheetData(evt, forceRefresh) {
    if (evt && typeof evt.preventDefault === "function") evt.preventDefault();
    const deployInput = el("gradePortalDeployInput");
    const passInput = el("gradePortalPasscodeInput");
    const loadBtn = el("btnGradePortalLoadSheet");
    const refreshBtn = el("btnGradePortalRefresh");

    const deployId = extractDeploymentId(deployInput ? deployInput.value : "");
    if (!deployId) {
      setStatus("Enter a valid Apps Script Deployment ID or /exec Web App URL first.", true);
      return;
    }

    refreshGradePortalLinks(true);

    const hasValidSession = Boolean(memoryAdminToken && Date.now() < memoryAdminExp - 15000);
    const passcode = passInput ? passInput.value.trim() : "";

    if (!hasValidSession && !passcode) {
      setStatus("Enter your Instructor Admin Passcode to load live data from the Google Sheet.", true);
      return;
    }

    const activeBtn = forceRefresh && refreshBtn ? refreshBtn : loadBtn;
    const prevLabel = activeBtn ? activeBtn.textContent : "";
    if (activeBtn) {
      activeBtn.disabled = true;
      activeBtn.textContent = forceRefresh ? "Refreshing..." : "Loading sheet...";
    }
    setStatus("Connecting to your Google Sheet...", false);

    try {
      let res;
      if (hasValidSession && (!passcode || forceRefresh)) {
        res = await postGradeApi(deployId, {
          action: "adminOverview",
          adminToken: memoryAdminToken,
        });
      } else {
        res = await postGradeApi(deployId, {
          action: "adminLogin",
          passcode: passcode,
        });
        if (res && res.ok && res.token) {
          memoryAdminToken = res.token;
          memoryAdminExp = Number(res.exp) || Date.now() + 45 * 60 * 1000;
          if (passInput) passInput.value = "";
        }
      }

      if (!res || !res.ok) {
        if (hasValidSession && res && /expired|unauthorized|session/i.test(String(res.error || ""))) {
          memoryAdminToken = "";
          memoryAdminExp = 0;
        }
        setStatus((res && (res.error || res.message)) || "Could not load live data from the Google Sheet.", true);
        return;
      }

      renderLiveOverview(res);
      setStatus("Live Google Sheet data loaded.", false);
      if (typeof window.showToast === "function") {
        window.showToast("Loaded live Grade Sheet overview.", "success");
      }
    } catch (err) {
      setStatus(`Connection failed: ${err && err.message ? err.message : err}`, true);
    } finally {
      if (activeBtn) {
        activeBtn.disabled = false;
        activeBtn.textContent = prevLabel || "Load sheet data";
      }
    }
  }

  async function signOutGradePortalSheet() {
    const deployInput = el("gradePortalDeployInput");
    const deployId = extractDeploymentId(deployInput ? deployInput.value : "");
    const tokenToRevoke = memoryAdminToken;
    memoryAdminToken = "";
    memoryAdminExp = 0;

    const panel = el("gradePortalLivePanel");
    const signOutBtn = el("btnGradePortalSignOut");
    const refreshBtn = el("btnGradePortalRefresh");
    if (panel) panel.classList.add("d-none");
    if (signOutBtn) signOutBtn.classList.add("d-none");
    if (refreshBtn) refreshBtn.classList.add("d-none");
    setStatus("Signed out of live Grade Sheet session.", false);

    if (deployId && tokenToRevoke) {
      try {
        await postGradeApi(deployId, { action: "adminLogout", adminToken: tokenToRevoke });
      } catch (e) {}
    }
  }

  function refreshGradePortalLinks(silent) {
    const input = el("gradePortalDeployInput");
    const baseInput = el("gradePortalBaseUrlInput");
    const linksBox = el("gradePortalLinksBox");
    if (!input || !linksBox) return;

    const deployId = extractDeploymentId(input.value);
    const baseUrl = normalizeBaseUrl(baseInput ? baseInput.value : DEFAULT_BASE_URL);

    try {
      if (baseInput && baseInput.value.trim()) {
        localStorage.setItem(STORAGE_BASE_KEY, baseUrl);
      }
    } catch (e) {}

    if (!deployId) {
      linksBox.classList.add("d-none");
      setStatus(
        input.value.trim()
          ? "Enter a valid Apps Script Deployment ID or /exec Web App URL."
          : "Paste your Grade Portal Deployment ID or /exec URL to generate shareable links or load live sheet data.",
        Boolean(input.value.trim())
      );
      return;
    }

    try {
      localStorage.setItem(STORAGE_ID_KEY, deployId);
    } catch (e) {}

    const studentUrl = `${baseUrl}?id=${encodeURIComponent(deployId)}`;
    const adminUrl = `${baseUrl}?id=${encodeURIComponent(deployId)}&admin=1`;

    const studentOut = el("gradePortalStudentLinkOut");
    const adminOut = el("gradePortalAdminLinkOut");
    if (studentOut) studentOut.value = studentUrl;
    if (adminOut) adminOut.value = adminUrl;
    linksBox.classList.remove("d-none");

    setStatus("Links ready. Open the Admin link or load live sheet data below.", false);
    if (!silent && typeof window.showToast === "function") {
      window.showToast("Grade Consultation Portal links updated.", "success");
    }
  }

  function copyGradePortalLink(inputId, label) {
    const node = el(inputId);
    if (!node || !node.value) return;
    const text = node.value;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(
        () => {
          if (typeof window.showToast === "function") {
            window.showToast(`Copied ${label}.`, "success");
          }
        },
        () => {}
      );
    } else {
      node.select();
      document.execCommand("copy");
      if (typeof window.showToast === "function") {
        window.showToast(`Copied ${label}.`, "success");
      }
    }
  }

  function openGradePortalLink(inputId) {
    const node = el(inputId);
    if (!node || !node.value) return;
    window.open(node.value, "_blank", "noopener,noreferrer");
  }

  function initGradePortalCompanion() {
    const input = el("gradePortalDeployInput");
    const baseInput = el("gradePortalBaseUrlInput");
    const syncForm = el("gradePortalSyncForm");
    if (!input) return;

    if (syncForm) {
      syncForm.addEventListener("submit", (evt) => loadGradePortalSheetData(evt, false));
    }

    try {
      const savedBase = localStorage.getItem(STORAGE_BASE_KEY);
      if (baseInput && savedBase) baseInput.value = savedBase;
      const savedId = localStorage.getItem(STORAGE_ID_KEY);
      if (savedId) {
        input.value = savedId;
        refreshGradePortalLinks(true);
      }
    } catch (e) {}
  }

  window.refreshGradePortalLinks = refreshGradePortalLinks;
  window.copyGradePortalLink = copyGradePortalLink;
  window.openGradePortalLink = openGradePortalLink;
  window.loadGradePortalSheetData = loadGradePortalSheetData;
  window.signOutGradePortalSheet = signOutGradePortalSheet;
  document.addEventListener("DOMContentLoaded", initGradePortalCompanion);
})();
