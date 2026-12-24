(function () {
  const { initTheme, resolveApiUrl, storageScopeKey, normalizeId, todayIso, postJson, registerServiceWorker } = window.CvsuAttCommon;
  registerServiceWorker();

  const apiInfo = resolveApiUrl();
  const scope = storageScopeKey(apiInfo.apiUrl);
  const SESSION_KEY = `cvsu_cls_session_v2:${scope}`;
  const QUEUE_KEY = `cvsu_cls_queue_v2:${scope}`;
  const ROSTER_KEY = `cvsu_cls_roster_v2:${scope}`;
  const SECTIONS_KEY = `cvsu_cls_sections_v2:${scope}`;
  const REJECTED_KEY = `cvsu_cls_rejected_v2:${scope}`;

  let sessionToken = "";
  let defaultClassMode = "LECTURE_LAB";
  let classMode = "LECTURE_LAB";
  let activeSection = "";
  let sectionsList = [];
  let sectionModes = {};
  let activeType = "LEC";
  let activeMark = "P";
  let rosterMap = {};
  let rosterByIdSec = {};
  let scanQueue = [];
  let rejectedQueue = [];
  let html5Qr = null;
  let pendingScan = null;
  let lastPayload = "";
  let lastPayloadAt = 0;
  let isSyncing = false;
  let lastSyncError = "";
  let flushTimer = null;
  const UNDO_GRACE_MS = 5000;
  const seenTotpSteps = new Set();

  const el = (id) => document.getElementById(id);

  function setFeedback(text, kind) {
    const box = el("scanFeedback");
    if (!box) return;
    box.textContent = text;
    box.className = "status-box" + (kind === "ok" ? " status-ok" : kind === "err" ? " status-err" : "");
  }

  function updateUndoBar() {
    const bar = el("undoBar");
    const label = el("undoLabel");
    if (!bar || !label) return;
    if (scanQueue.length > 0) {
      const latest = scanQueue[scanQueue.length - 1];
      const st = rosterMap[latest.studentId];
      const name = st ? st[0] : latest.studentId;
      label.textContent = `Queued: ${name} (${latest.mark}, ${latest.sessionType})`;
      bar.classList.remove("d-none");
    } else {
      bar.classList.add("d-none");
    }
  }

  function updateSyncBadge() {
    const badge = el("syncBadge");
    if (!badge) return;
    if (isSyncing) {
      badge.textContent = `Syncing (${scanQueue.length})...`;
    } else if (scanQueue.length > 0) {
      if (!navigator.onLine) {
        badge.textContent = `Offline (${scanQueue.length} queued)`;
      } else if (lastSyncError) {
        badge.textContent = `Sync retry needed (${scanQueue.length} queued)`;
      } else {
        badge.textContent = `Pending sync: ${scanQueue.length}`;
      }
    } else if (sessionToken) {
      badge.textContent = `Ready · ${Object.keys(rosterMap).length} roster`;
    } else {
      badge.textContent = "Not signed in";
    }
    updateUndoBar();
  }

  function saveQueue() {
    try { localStorage.setItem(QUEUE_KEY, JSON.stringify(scanQueue)); } catch (e) {}
    try { localStorage.setItem(REJECTED_KEY, JSON.stringify(rejectedQueue)); } catch (e) {}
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
    try {
      const rawRej = localStorage.getItem(REJECTED_KEY);
      rejectedQueue = rawRej ? JSON.parse(rawRej) : [];
      if (!Array.isArray(rejectedQueue)) rejectedQueue = [];
    } catch (e) {
      rejectedQueue = [];
    }
    updateSyncBadge();
  }

  function normalizeClassMode(mode) {
    const m = String(mode || "").trim().toUpperCase();
    if (m === "LECTURE_ONLY" || m === "LAB_ONLY" || m === "LECTURE_LAB") return m;
    return "LECTURE_LAB";
  }

  function resolveRosterStudent(sid, sectionHint) {
    const normSec = normalizeId(sectionHint || activeSection);
    if (normSec && rosterByIdSec[`${sid}|${normSec}`]) {
      return rosterByIdSec[`${sid}|${normSec}`];
    }
    return rosterMap[sid] || null;
  }

  function populateSectionsUi(list, modesMap) {
    sectionsList = Array.isArray(list) ? list : [];
    sectionModes = modesMap && typeof modesMap === "object" ? modesMap : {};
    const sel = el("activeSectionSelect");
    if (!sel) return;
    const prev = activeSection;
    sel.innerHTML = "";
    const allOpt = document.createElement("option");
    allOpt.value = "";
    allOpt.textContent = sectionsList.length > 0 ? "All sections" : "All sections";
    sel.appendChild(allOpt);
    sectionsList.forEach((secObj) => {
      const secName = typeof secObj === "string" ? secObj : String((secObj && secObj.section) || "").trim();
      if (!secName) return;
      const opt = document.createElement("option");
      opt.value = secName;
      const modeVal = normalizeClassMode(
        (secObj && secObj.classMode) || sectionModes[normalizeId(secName)] || defaultClassMode
      );
      const modeTag = modeVal === "LAB_ONLY" ? "Lab only" : modeVal === "LECTURE_ONLY" ? "Lec only" : "Lec + Lab";
      opt.textContent = `${secName} (${modeTag})`;
      sel.appendChild(opt);
    });
    if (prev && sectionsList.some((s) => (typeof s === "string" ? s : s.section) === prev)) {
      sel.value = prev;
      activeSection = prev;
    } else if (sectionsList.length === 1) {
      const only = typeof sectionsList[0] === "string" ? sectionsList[0] : sectionsList[0].section;
      sel.value = only;
      activeSection = only;
    } else {
      sel.value = "";
      activeSection = "";
    }
    const resolvedMode = activeSection
      ? normalizeClassMode(sectionModes[normalizeId(activeSection)] || defaultClassMode)
      : defaultClassMode;
    applyClassMode(resolvedMode);
  }

  function applyClassMode(mode) {
    classMode = normalizeClassMode(mode);
    const btnLec = el("btnTypeLec");
    const btnLab = el("btnTypeLab");
    if (classMode === "LECTURE_ONLY") {
      if (btnLec) btnLec.classList.remove("d-none");
      if (btnLab) btnLab.classList.add("d-none");
      selectSessionType("LEC");
    } else if (classMode === "LAB_ONLY") {
      if (btnLec) btnLec.classList.add("d-none");
      if (btnLab) btnLab.classList.remove("d-none");
      selectSessionType("LAB");
    } else {
      if (btnLec) btnLec.classList.remove("d-none");
      if (btnLab) btnLab.classList.remove("d-none");
      selectSessionType(activeType);
    }
  }

  function selectSessionType(t) {
    if (classMode === "LECTURE_ONLY") {
      activeType = "LEC";
    } else if (classMode === "LAB_ONLY") {
      activeType = "LAB";
    } else {
      activeType = t === "LAB" ? "LAB" : "LEC";
    }
    const lecBtn = el("btnTypeLec");
    const labBtn = el("btnTypeLab");
    if (lecBtn) {
      lecBtn.classList.toggle("active-type", activeType === "LEC");
      lecBtn.setAttribute("aria-pressed", activeType === "LEC" ? "true" : "false");
    }
    if (labBtn) {
      labBtn.classList.toggle("active-type", activeType === "LAB");
      labBtn.setAttribute("aria-pressed", activeType === "LAB" ? "true" : "false");
    }
  }

  function selectMark(m) {
    activeMark = m;
    document.querySelectorAll("[data-mark]").forEach((btn) => {
      const val = btn.getAttribute("data-mark");
      const active = val === activeMark;
      btn.className = "pill-btn" + (active ? ` active-${val.toLowerCase()}` : "");
      btn.setAttribute("aria-pressed", active ? "true" : "false");
    });
  }

  function indexRosterByIdSection(mapObj) {
    rosterByIdSec = {};
    Object.keys(mapObj || {}).forEach((k) => {
      const entry = mapObj[k];
      if (!entry) return;
      const parts = k.split("|");
      const sid = parts[0];
      const sec = normalizeId(entry[1] || "");
      if (sid && sec) rosterByIdSec[`${sid}|${sec}`] = entry;
    });
  }

  async function refreshSnapshot() {
    if (!apiInfo.valid || !sessionToken) return;
    try {
      const snap = await postJson(apiInfo.apiUrl, { action: "snapshot", sessionToken });
      if (snap && snap.ok) {
        rosterMap = snap.roster || {};
        indexRosterByIdSection(snap.rosterByIdSection || rosterMap);
        defaultClassMode = normalizeClassMode(snap.classMode || "LECTURE_LAB");
        try {
          localStorage.setItem(ROSTER_KEY, JSON.stringify({ roster: rosterMap, rosterByIdSection: rosterByIdSec }));
          localStorage.setItem(
            SECTIONS_KEY,
            JSON.stringify({ defaultClassMode, sections: snap.sections || [], sectionModes: snap.sectionModes || {} })
          );
        } catch (e) {}
        if (snap.classTitle) el("classTitle").textContent = snap.classTitle;
        populateSectionsUi(snap.sections || [], snap.sectionModes || {});
        updateSyncBadge();
      } else if (snap && snap.ok === false && /expired|unauth|invalid/i.test(String(snap.message || snap.status || ""))) {
        sessionToken = "";
        try { localStorage.removeItem(SESSION_KEY); } catch (e) {}
        el("scannerCard").classList.add("d-none");
        el("signOutBtn").classList.add("d-none");
        el("loginCard").classList.remove("d-none");
        const errBox = el("apiErrorBox");
        if (errBox) {
          errBox.textContent = "Session expired. Sign in again to sync queued scans.";
          errBox.classList.remove("d-none");
        }
        updateSyncBadge();
      }
    } catch (e) {
      try {
        const cached = localStorage.getItem(ROSTER_KEY);
        if (cached) {
          const parsed = JSON.parse(cached);
          rosterMap = parsed && parsed.roster ? parsed.roster : parsed || {};
          indexRosterByIdSection((parsed && parsed.rosterByIdSection) || rosterMap);
        }
        const cachedSec = localStorage.getItem(SECTIONS_KEY);
        if (cachedSec) {
          const pSec = JSON.parse(cachedSec);
          defaultClassMode = normalizeClassMode(pSec.defaultClassMode || "LECTURE_LAB");
          populateSectionsUi(pSec.sections || [], pSec.sectionModes || {});
        }
      } catch (err) {}
      updateSyncBadge();
    }
  }

  async function flushQueue(manualTrigger) {
    if (isSyncing || !scanQueue.length || !sessionToken || !apiInfo.valid) return;
    if (!navigator.onLine) {
      if (manualTrigger) {
        setFeedback(`Offline. ${scanQueue.length} scan(s) stay saved locally until connection returns.`, "");
      }
      updateSyncBadge();
      return;
    }
    isSyncing = true;
    const syncBtn = el("syncNowBtn");
    if (syncBtn) {
      syncBtn.disabled = true;
      syncBtn.textContent = "Syncing...";
    }
    updateSyncBadge();
    const batch = scanQueue.slice(0, 25);
    try {
      const res = await postJson(apiInfo.apiUrl, {
        action: "scanBatch",
        sessionToken,
        scans: batch,
      });
      if (res && res.ok) {
        const results = Array.isArray(res.results) ? res.results : [];
        let acceptedCount = 0;
        const rejectedNow = [];
        if (results.length === batch.length) {
          for (let i = 0; i < batch.length; i++) {
            const r = results[i];
            if (r && r.ok !== false && r.status === "ACCEPTED") {
              acceptedCount++;
            } else {
              const reason = (r && (r.message || r.status)) || "Rejected";
              const st = resolveRosterStudent(batch[i].studentId, batch[i].targetSection);
              const label = st ? st[0] : batch[i].studentId;
              rejectedNow.push(`${label} (${reason})`);
              rejectedQueue.push({ item: batch[i], reason });
            }
          }
        } else {
          acceptedCount = batch.length;
        }
        scanQueue = scanQueue.slice(batch.length);
        saveQueue();
        if (rejectedNow.length > 0) {
          lastSyncError = `${rejectedNow.length} scan(s) rejected`;
          setFeedback(
            `Synced ${acceptedCount} scan(s). Rejected (${rejectedNow.length}): ${rejectedNow.slice(0, 3).join("; ")}${rejectedNow.length > 3 ? "..." : ""}`,
            "err"
          );
        } else {
          lastSyncError = "";
          if (manualTrigger) {
            setFeedback(`Synced ${acceptedCount} scan(s) to Google Sheet.`, "ok");
          }
        }
      } else {
        lastSyncError = (res && res.message) || "Server rejected sync batch.";
        setFeedback(`Sync paused: ${lastSyncError} Scans remain queued locally.`, "err");
      }
    } catch (e) {
      lastSyncError = (e && e.message) || "Network timeout";
      setFeedback(`Sync failed (${lastSyncError}). ${scanQueue.length} scan(s) remain saved locally.`, "err");
    } finally {
      isSyncing = false;
      if (syncBtn) {
        syncBtn.disabled = false;
        syncBtn.textContent = "Sync queue";
      }
      updateSyncBadge();
    }
  }

  function scheduleFlush() {
    if (flushTimer) clearTimeout(flushTimer);
    flushTimer = setTimeout(() => {
      flushTimer = null;
      flushQueue(false);
    }, UNDO_GRACE_MS);
  }

  function queueScanItem(item) {
    if (item && item._stepKey) {
      seenTotpSteps.add(item._stepKey);
      delete item._stepKey;
    }
    scanQueue.push(item);
    saveQueue();
    const st = resolveRosterStudent(item.studentId, item.targetSection);
    const name = st ? st[0] : item.studentId;
    setFeedback(`Queued ${name} as ${item.mark} (${item.sessionType} ${item.sessionDate}). Tap Undo within 5s to cancel.`, "ok");
    scheduleFlush();
  }

  function handleIncomingScan(rawPayload, manual) {
    const sDate = el("sessionDateInput").value || todayIso();
    let sid = "";
    let stepKey = "";
    if (manual) {
      sid = normalizeId(rawPayload);
    } else {
      const parts = String(rawPayload || "").trim().split("|");
      if (parts.length === 5 && parts[0] === "v3") {
        sid = normalizeId(parts[2]);
        const stepStr = String(parts[3] || "").trim();
        if (!/^\d+$/.test(stepStr)) {
          setFeedback("Invalid rotating QR pass step.", "err");
          return;
        }
        stepKey = `${sid}|${sDate}|${activeType}|${stepStr}`;
        if (seenTotpSteps.has(stepKey)) {
          setFeedback("This rotating QR code was already scanned. Wait for it to refresh or check queue.", "err");
          return;
        }
      } else if (parts.length === 4 && parts[0] === "v2") {
        sid = normalizeId(parts[2]);
      } else {
        setFeedback("Invalid QR pass format. Ask the student to open their CvSU QR pass.", "err");
        return;
      }
    }
    if (!sid) {
      setFeedback("Enter a valid Student ID.", "err");
      return;
    }

    const st = resolveRosterStudent(sid, activeSection);
    const wrongSection = Boolean(
      activeSection &&
      st &&
      st[1] &&
      normalizeId(st[1]) !== normalizeId(activeSection)
    );
    const item = {
      manual: Boolean(manual),
      payload: manual ? "" : String(rawPayload).trim(),
      studentId: sid,
      targetSection: activeSection || "",
      sessionDate: sDate,
      sessionType: activeType,
      mark: activeMark,
      scannedAt: Math.floor(Date.now() / 1000),
    };
    if (stepKey) {
      item._stepKey = stepKey;
    }

    if (el("verifyIdToggle").checked || wrongSection) {
      pendingScan = item;
      el("confirmName").textContent = st ? st[0] : `Student ${sid}`;
      el("confirmMeta").textContent = `${st ? st[2] : sid} · ${st ? st[1] : "Class"} · ${activeType} · Mark: ${activeMark}`;
      const warnEl = el("confirmWarn");
      if (warnEl) {
        if (wrongSection) {
          warnEl.textContent = `Section mismatch: this student is in ${st[1]}, not ${activeSection}.`;
          warnEl.classList.remove("d-none");
        } else {
          warnEl.textContent = "";
          warnEl.classList.add("d-none");
        }
      }
      const card = el("confirmCard");
      card.classList.remove("d-none");
      try { card.scrollIntoView({ block: "nearest", behavior: "smooth" }); } catch (e) {}
      const okBtn = el("confirmOkBtn");
      if (okBtn) okBtn.focus();
      return;
    }
    queueScanItem(item);
  }

  function setCameraControls(running) {
    const startBtn = el("startCamBtn");
    const stopBtn = el("stopCamBtn");
    if (startBtn) startBtn.classList.toggle("d-none", running);
    if (stopBtn) stopBtn.classList.toggle("d-none", !running);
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
      setCameraControls(true);
      setFeedback("Camera active. Point at a student QR pass.", "");
    } catch (err) {
      html5Qr = null;
      setCameraControls(false);
      setFeedback(`Camera unavailable: ${err && err.message ? err.message : err}`, "err");
    }
  }

  async function stopCamera() {
    if (!html5Qr) return;
    try { await html5Qr.stop(); } catch (e) {}
    html5Qr = null;
    setCameraControls(false);
    setFeedback("Camera stopped.", "");
  }

  async function doSignOut() {
    if (scanQueue.length > 0) {
      const ok = window.confirm(
        `You still have ${scanQueue.length} unsynced scan(s) in the queue. Sign out anyway? Queued scans stay in this browser until synced.`
      );
      if (!ok) return;
    }
    await stopCamera();
    if (flushTimer) { clearTimeout(flushTimer); flushTimer = null; }
    sessionToken = "";
    pendingScan = null;
    rosterMap = {};
    try {
      localStorage.removeItem(SESSION_KEY);
      localStorage.removeItem(ROSTER_KEY);
      if (scanQueue.length === 0) localStorage.removeItem(QUEUE_KEY);
    } catch (e) {}
    el("confirmCard").classList.add("d-none");
    el("scannerCard").classList.add("d-none");
    el("signOutBtn").classList.add("d-none");
    el("loginCard").classList.remove("d-none");
    updateSyncBadge();
  }

  async function doLogin(evt) {
    if (evt && typeof evt.preventDefault === "function") evt.preventDefault();
    if (!apiInfo.valid) return;
    const pin = el("pinInput").value.trim();
    const label = el("labelInput").value.trim() || "Instructor";
    const errBox = el("apiErrorBox");
    errBox.classList.add("d-none");
    if (!pin) return;

    const btn = el("loginBtn");
    btn.disabled = true;
    btn.textContent = "Signing in...";
    try {
      const res = await postJson(apiInfo.apiUrl, { action: "login", pin, usherName: label });
      if (res && res.ok && res.sessionToken) {
        sessionToken = res.sessionToken;
        try { localStorage.setItem(SESSION_KEY, sessionToken); } catch (e) {}
        el("pinInput").value = "";
        el("loginCard").classList.add("d-none");
        el("scannerCard").classList.remove("d-none");
        el("signOutBtn").classList.remove("d-none");
        if (res.classTitle) el("classTitle").textContent = res.classTitle;
        applyClassMode(res.classMode || "LECTURE_LAB");
        await refreshSnapshot();
        flushQueue(false);
      } else {
        errBox.textContent = (res && res.message) || "Invalid instructor PIN.";
        errBox.classList.remove("d-none");
        const pinEl = el("pinInput");
        if (pinEl) {
          pinEl.setAttribute("aria-invalid", "true");
          pinEl.setAttribute("aria-describedby", "apiErrorBox");
        }
      }
    } catch (err) {
      errBox.textContent = `Connection failed: ${err && err.message ? err.message : err}`;
      errBox.classList.remove("d-none");
    } finally {
      btn.disabled = false;
      btn.textContent = "Sign in and sync roster";
    }
  }

  function init() {
    initTheme();
    el("sessionDateInput").value = todayIso();
    loadQueue();

    let deferredInstallPrompt = null;
    const isStandalone = () =>
      (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches) ||
      window.navigator.standalone === true;
    const isIosSafari = () =>
      /iphone|ipad|ipod/i.test(navigator.userAgent || "") && !/crios|fxios/i.test(navigator.userAgent || "");
    const updateScannerInstallUi = () => {
      const btn = el("installScannerBtn");
      const hint = el("scannerInstallHint");
      if (!btn || !hint) return;
      if (isStandalone()) {
        btn.classList.add("d-none");
        hint.classList.add("d-none");
      } else if (deferredInstallPrompt) {
        btn.classList.remove("d-none");
        hint.textContent = "Install on your phone to scan attendance completely offline.";
        hint.classList.remove("d-none");
      } else if (isIosSafari()) {
        btn.classList.add("d-none");
        hint.textContent = "On iPhone/iPad: tap Share, then Add to Home Screen for offline use.";
        hint.classList.remove("d-none");
      }
    };
    window.addEventListener("beforeinstallprompt", (evt) => {
      evt.preventDefault();
      deferredInstallPrompt = evt;
      updateScannerInstallUi();
    });
    window.addEventListener("appinstalled", () => {
      deferredInstallPrompt = null;
      updateScannerInstallUi();
    });
    const instBtn = el("installScannerBtn");
    if (instBtn) {
      instBtn.addEventListener("click", async () => {
        if (!deferredInstallPrompt) return;
        deferredInstallPrompt.prompt();
        try { await deferredInstallPrompt.userChoice; } catch (e) {}
        deferredInstallPrompt = null;
        updateScannerInstallUi();
      });
    }
    updateScannerInstallUi();

    if (!apiInfo.valid) {
      const box = el("apiErrorBox");
      box.textContent = apiInfo.error;
      box.classList.remove("d-none");
      el("loginBtn").disabled = true;
      return;
    }

    el("loginForm").addEventListener("submit", doLogin);
    el("signOutBtn").addEventListener("click", doSignOut);
    const secSel = el("activeSectionSelect");
    if (secSel) {
      secSel.addEventListener("change", () => {
        activeSection = secSel.value || "";
        const mode = activeSection
          ? normalizeClassMode(sectionModes[normalizeId(activeSection)] || defaultClassMode)
          : defaultClassMode;
        applyClassMode(mode);
      });
    }
    el("btnTypeLec").addEventListener("click", () => selectSessionType("LEC"));
    el("btnTypeLab").addEventListener("click", () => selectSessionType("LAB"));
    document.querySelectorAll("[data-mark]").forEach((btn) => {
      btn.addEventListener("click", () => selectMark(btn.getAttribute("data-mark")));
    });
    el("startCamBtn").addEventListener("click", startCamera);
    el("stopCamBtn").addEventListener("click", stopCamera);
    el("syncNowBtn").addEventListener("click", () => flushQueue(true));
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
      const manual = el("manualIdInput");
      if (manual) manual.focus();
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && pendingScan) {
        pendingScan = null;
        el("confirmCard").classList.add("d-none");
        setFeedback("Scan cancelled.", "");
        const manual = el("manualIdInput");
        if (manual) manual.focus();
      }
    });
    el("manualForm").addEventListener("submit", (evt) => {
      evt.preventDefault();
      const v = el("manualIdInput").value.trim();
      if (!v) return;
      el("manualIdInput").value = "";
      handleIncomingScan(v, true);
    });
    el("undoLastBtn").addEventListener("click", () => {
      if (!scanQueue.length) return;
      const removed = scanQueue.pop();
      if (scanQueue.length === 0 && flushTimer) {
        clearTimeout(flushTimer);
        flushTimer = null;
      }
      saveQueue();
      const st = rosterMap[removed.studentId];
      const name = st ? st[0] : removed.studentId;
      setFeedback(`Removed queued scan for ${name}.`, "");
    });

    const saved = localStorage.getItem(SESSION_KEY);
    if (saved) {
      sessionToken = saved;
      el("loginCard").classList.add("d-none");
      el("scannerCard").classList.remove("d-none");
      el("signOutBtn").classList.remove("d-none");
      refreshSnapshot();
    }

    // Optional in-browser VPAA-QF-11 schedule (.xlsx) section importer
    const schedInput = el("scheduleFileInput");
    const schedSheetWrap = el("scheduleSheetWrap");
    const schedSheetSel = el("scheduleSheetSelect");
    const schedPreview = el("schedulePreview");
    const schedSaveBtn = el("saveScheduleSectionsBtn");
    let parsedScheduleSheets = [];
    let pendingSections = [];

    function renderSchedulePreview(sections) {
      pendingSections = Array.isArray(sections) ? sections : [];
      if (!schedPreview || !schedSaveBtn) return;
      if (!pendingSections.length) {
        schedPreview.textContent = "No class sections found on this tab. Try another tab or use the Sheets menu.";
        schedPreview.classList.remove("d-none");
        schedSaveBtn.classList.add("d-none");
        return;
      }
      schedPreview.textContent =
        `Found ${pendingSections.length} section(s): ` +
        pendingSections.map((s) => `${s.section} (${s.courseCode || "Class"} · ${s.classMode})`).join(", ");
      schedPreview.classList.remove("d-none");
      schedSaveBtn.classList.remove("d-none");
    }

    if (schedInput && window.CvsuScheduleImport) {
      schedInput.addEventListener("change", async () => {
        const file = schedInput.files && schedInput.files[0];
        if (!file) return;
        schedPreview.textContent = "Reading schedule...";
        schedPreview.classList.remove("d-none");
        schedSaveBtn.classList.add("d-none");
        try {
          const buf = await file.arrayBuffer();
          parsedScheduleSheets = await window.CvsuScheduleImport.readScheduleWorkbook(buf);
          const withRows = parsedScheduleSheets.filter((s) => s.sections.length > 0);
          if (!parsedScheduleSheets.length) {
            renderSchedulePreview([]);
            return;
          }
          schedSheetSel.innerHTML = "";
          parsedScheduleSheets.forEach((s, idx) => {
            const opt = document.createElement("option");
            opt.value = String(idx);
            opt.textContent = `${s.name} (${s.sections.length})`;
            schedSheetSel.appendChild(opt);
          });
          schedSheetWrap.classList.toggle("d-none", parsedScheduleSheets.length <= 1);
          const pickIdx = withRows.length ? parsedScheduleSheets.indexOf(withRows[0]) : 0;
          schedSheetSel.value = String(pickIdx);
          renderSchedulePreview(parsedScheduleSheets[pickIdx].sections);
        } catch (err) {
          schedPreview.textContent = `Could not read .xlsx: ${err && err.message ? err.message : err}`;
          schedPreview.classList.remove("d-none");
        }
      });
      if (schedSheetSel) {
        schedSheetSel.addEventListener("change", () => {
          const s = parsedScheduleSheets[Number(schedSheetSel.value)];
          renderSchedulePreview(s ? s.sections : []);
        });
      }
      if (schedSaveBtn) {
        schedSaveBtn.addEventListener("click", async () => {
          if (!pendingSections.length || !sessionToken || !apiInfo.valid) return;
          schedSaveBtn.disabled = true;
          schedSaveBtn.textContent = "Saving...";
          try {
            const res = await postJson(apiInfo.apiUrl, {
              action: "importSections",
              sessionToken,
              sections: pendingSections,
            });
            if (res && res.ok) {
              defaultClassMode = normalizeClassMode(defaultClassMode);
              populateSectionsUi(res.sections || [], res.sectionModes || {});
              setFeedback(`Saved sections: added ${res.added}, updated ${res.updated}.`, "ok");
              schedPreview.textContent = `Saved! Added ${res.added}, updated ${res.updated} section(s).`;
              schedSaveBtn.classList.add("d-none");
            } else {
              schedPreview.textContent = (res && res.message) || "Failed to save sections.";
            }
          } catch (err) {
            schedPreview.textContent = `Save failed: ${err && err.message ? err.message : err}`;
          } finally {
            schedSaveBtn.disabled = false;
            schedSaveBtn.textContent = "Save sections to Sheet";
          }
        });
      }
    }

    setInterval(() => flushQueue(false), 5000);
    window.addEventListener("online", () => flushQueue(false));
  }

  document.addEventListener("DOMContentLoaded", init);
})();
