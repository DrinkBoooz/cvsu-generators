(function () {
  const { resolveApiUrl, normalizeId, todayIso, postJson, registerServiceWorker } = window.CvsuAttCommon;
  registerServiceWorker();

  const apiInfo = resolveApiUrl();
  const SESSION_KEY = "cvsu_cls_session_v1";
  const QUEUE_KEY = "cvsu_cls_queue_v1";
  const ROSTER_KEY = "cvsu_cls_roster_v1";

  let sessionToken = "";
  let classMode = "LECTURE_LAB";
  let activeType = "LEC";
  let activeMark = "P";
  let rosterMap = {};
  let scanQueue = [];
  let html5Qr = null;
  let pendingScan = null;
  let lastPayload = "";
  let lastPayloadAt = 0;
  let isSyncing = false;

  const el = (id) => document.getElementById(id);

  function setFeedback(text, kind) {
    const box = el("scanFeedback");
    if (!box) return;
    box.textContent = text;
    box.className = "status-box" + (kind === "ok" ? " status-ok" : kind === "err" ? " status-err" : "");
  }

  function updateSyncBadge() {
    const badge = el("syncBadge");
    if (!badge) return;
    if (isSyncing) {
      badge.textContent = `Syncing (${scanQueue.length})…`;
    } else if (scanQueue.length > 0) {
      badge.textContent = navigator.onLine ? `Pending: ${scanQueue.length}` : `Offline (${scanQueue.length} queued)`;
    } else if (sessionToken) {
      badge.textContent = `Ready • ${Object.keys(rosterMap).length} roster`;
    } else {
      badge.textContent = "Not logged in";
    }
  }

  function saveQueue() {
    try { localStorage.setItem(QUEUE_KEY, JSON.stringify(scanQueue)); } catch (e) {}
    updateSyncBadge();
  }

  function loadQueue() {
    try {
      const raw = localStorage.getItem(QUEUE_KEY);
      scanQueue = raw ? JSON.parse(raw) : [];
      if (!Array.isArray(scanQueue)) scanQueue = [];
    } catch (e) {
      scanQueue = [];
    }
    updateSyncBadge();
  }

  function applyClassMode(mode) {
    classMode = mode === "LECTURE_ONLY" ? "LECTURE_ONLY" : "LECTURE_LAB";
    const btnLab = el("btnTypeLab");
    if (btnLab) {
      if (classMode === "LECTURE_ONLY") {
        btnLab.classList.add("d-none");
        selectSessionType("LEC");
      } else {
        btnLab.classList.remove("d-none");
      }
    }
  }

  function selectSessionType(t) {
    activeType = classMode === "LECTURE_ONLY" ? "LEC" : t === "LAB" ? "LAB" : "LEC";
    el("btnTypeLec").classList.toggle("active-type", activeType === "LEC");
    el("btnTypeLab").classList.toggle("active-type", activeType === "LAB");
  }

  function selectMark(m) {
    activeMark = m;
    document.querySelectorAll("[data-mark]").forEach((btn) => {
      const val = btn.getAttribute("data-mark");
      btn.className = "pill-btn" + (val === activeMark ? ` active-${val.toLowerCase()}` : "");
    });
  }

  async function refreshSnapshot() {
    if (!apiInfo.valid || !sessionToken) return;
    try {
      const snap = await postJson(apiInfo.apiUrl, { action: "snapshot", sessionToken });
      if (snap && snap.ok) {
        rosterMap = snap.roster || {};
        try { localStorage.setItem(ROSTER_KEY, JSON.stringify(rosterMap)); } catch (e) {}
        if (snap.classTitle) el("classTitle").textContent = snap.classTitle;
        applyClassMode(snap.classMode || "LECTURE_LAB");
        updateSyncBadge();
      }
    } catch (e) {
      try {
        const cached = localStorage.getItem(ROSTER_KEY);
        if (cached) rosterMap = JSON.parse(cached);
      } catch (err) {}
      updateSyncBadge();
    }
  }

  async function flushQueue() {
    if (isSyncing || !scanQueue.length || !sessionToken || !apiInfo.valid || !navigator.onLine) return;
    isSyncing = true;
    updateSyncBadge();
    const batch = scanQueue.slice(0, 25);
    try {
      const res = await postJson(apiInfo.apiUrl, {
        action: "scanBatch",
        sessionToken,
        scans: batch,
      });
      if (res && res.ok) {
        scanQueue = scanQueue.slice(batch.length);
        saveQueue();
      }
    } catch (e) {
      // Keep queued for next online sync
    } finally {
      isSyncing = false;
      updateSyncBadge();
    }
  }

  function queueScanItem(item) {
    scanQueue.push(item);
    saveQueue();
    const st = rosterMap[item.studentId];
    const name = st ? st[0] : item.studentId;
    setFeedback(`✓ Queued ${name} → ${item.mark} (${item.sessionType} ${item.sessionDate})`, "ok");
    flushQueue();
  }

  function handleIncomingScan(rawPayload, manual) {
    const sDate = el("sessionDateInput").value || todayIso();
    let sid = "";
    if (manual) {
      sid = normalizeId(rawPayload);
    } else {
      const parts = String(rawPayload || "").trim().split("|");
      if (parts.length !== 4 || parts[0] !== "v2") {
        setFeedback("✕ Invalid QR pass format.", "err");
        return;
      }
      sid = normalizeId(parts[2]);
    }
    if (!sid) {
      setFeedback("✕ Empty Student ID.", "err");
      return;
    }

    const st = rosterMap[sid];
    const item = {
      manual: Boolean(manual),
      payload: manual ? "" : String(rawPayload).trim(),
      studentId: sid,
      sessionDate: sDate,
      sessionType: activeType,
      mark: activeMark,
    };

    if (el("verifyIdToggle").checked) {
      pendingScan = item;
      el("confirmName").textContent = st ? st[0] : `Student ${sid}`;
      el("confirmMeta").textContent = `${st ? st[2] : sid} • ${st ? st[1] : "Class"} • ${activeType} • Mark: ${activeMark}`;
      el("confirmCard").classList.remove("d-none");
      return;
    }
    queueScanItem(item);
  }

  async function startCamera() {
    if (html5Qr || typeof Html5Qrcode === "undefined") return;
    html5Qr = new Html5Qrcode("qrReader");
    try {
      await html5Qr.start(
        { facingMode: "environment" },
        { fps: 10, qrbox: { width: 220, height: 220 } },
        (decodedText) => {
          if (pendingScan) return;
          const now = Date.now();
          if (decodedText === lastPayload && now - lastPayloadAt < 3500) return;
          lastPayload = decodedText;
          lastPayloadAt = now;
          handleIncomingScan(decodedText, false);
        },
        () => {}
      );
      setFeedback("Camera active — scan student QR pass.", "");
    } catch (err) {
      html5Qr = null;
      setFeedback(`✕ Camera error: ${err && err.message ? err.message : err}`, "err");
    }
  }

  async function stopCamera() {
    if (!html5Qr) return;
    try { await html5Qr.stop(); } catch (e) {}
    html5Qr = null;
    setFeedback("Camera stopped.", "");
  }

  async function doLogin() {
    if (!apiInfo.valid) return;
    const pin = el("pinInput").value.trim();
    const label = el("labelInput").value.trim() || "Instructor";
    if (!pin) return;
    el("loginBtn").disabled = true;
    try {
      const res = await postJson(apiInfo.apiUrl, { action: "login", pin, usherName: label });
      if (res && res.ok && res.sessionToken) {
        sessionToken = res.sessionToken;
        try { localStorage.setItem(SESSION_KEY, sessionToken); } catch (e) {}
        el("pinInput").value = "";
        el("loginCard").classList.add("d-none");
        el("scannerCard").classList.remove("d-none");
        if (res.classTitle) el("classTitle").textContent = res.classTitle;
        applyClassMode(res.classMode || "LECTURE_LAB");
        await refreshSnapshot();
        flushQueue();
      } else {
        const box = el("apiErrorBox");
        box.textContent = (res && res.message) || "Invalid PIN.";
        box.classList.remove("d-none");
      }
    } catch (err) {
      const box = el("apiErrorBox");
      box.textContent = `Connection failed: ${err && err.message ? err.message : err}`;
      box.classList.remove("d-none");
    } finally {
      el("loginBtn").disabled = false;
    }
  }

  function init() {
    el("sessionDateInput").value = todayIso();
    loadQueue();
    if (!apiInfo.valid) {
      const box = el("apiErrorBox");
      box.textContent = apiInfo.error;
      box.classList.remove("d-none");
      el("loginBtn").disabled = true;
      return;
    }

    el("loginBtn").addEventListener("click", doLogin);
    el("btnTypeLec").addEventListener("click", () => selectSessionType("LEC"));
    el("btnTypeLab").addEventListener("click", () => selectSessionType("LAB"));
    document.querySelectorAll("[data-mark]").forEach((btn) => {
      btn.addEventListener("click", () => selectMark(btn.getAttribute("data-mark")));
    });
    el("startCamBtn").addEventListener("click", startCamera);
    el("stopCamBtn").addEventListener("click", stopCamera);
    el("syncNowBtn").addEventListener("click", flushQueue);
    el("confirmOkBtn").addEventListener("click", () => {
      if (pendingScan) {
        const item = pendingScan;
        pendingScan = null;
        el("confirmCard").classList.add("d-none");
        queueScanItem(item);
      }
    });
    el("confirmCancelBtn").addEventListener("click", () => {
      pendingScan = null;
      el("confirmCard").classList.add("d-none");
      setFeedback("Scan cancelled.", "");
    });
    el("manualSubmitBtn").addEventListener("click", () => {
      const v = el("manualIdInput").value.trim();
      if (!v) return;
      el("manualIdInput").value = "";
      handleIncomingScan(v, true);
    });

    const saved = localStorage.getItem(SESSION_KEY);
    if (saved) {
      sessionToken = saved;
      el("loginCard").classList.add("d-none");
      el("scannerCard").classList.remove("d-none");
      refreshSnapshot();
    }

    setInterval(flushQueue, 5000);
    window.addEventListener("online", flushQueue);
  }

  document.addEventListener("DOMContentLoaded", init);
})();
