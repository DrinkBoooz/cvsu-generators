(function () {
  const { initTheme, resolveApiUrl, storageScopeKey, normalizeId, postJson, registerServiceWorker } = window.CvsuAttCommon;
  registerServiceWorker();

  const apiInfo = resolveApiUrl();
  const scope = storageScopeKey(apiInfo.apiUrl);
  const SAVED_PASS_KEY = `cvsu_student_pass_v2:${scope}`;
  const el = (id) => document.getElementById(id);

  let activePassData = null;
  let totpKeyPromise = null;
  let totpKeySeed = "";
  let totpTimerId = null;
  let lastRenderedStep = -1;
  let deferredInstallPrompt = null;
  let usingSectionSelect = false;

  function getActiveSectionInput() {
    return usingSectionSelect ? el("sectionSelect") : el("sectionInput");
  }

  function applySectionOptions(sections) {
    const sel = el("sectionSelect");
    const inp = el("sectionInput");
    const lbl = el("sectionLabel");
    if (!sel || !inp) return;
    const clean = Array.isArray(sections)
      ? Array.from(new Set(sections.map((s) => String(s || "").trim()).filter(Boolean)))
      : [];
    if (!clean.length) return;
    sel.innerHTML = "";
    const placeholder = document.createElement("option");
    placeholder.value = "";
    placeholder.textContent = "Select section...";
    sel.appendChild(placeholder);
    clean.forEach((sec) => {
      const opt = document.createElement("option");
      opt.value = sec;
      opt.textContent = sec;
      sel.appendChild(opt);
    });
    if (clean.length === 1) sel.value = clean[0];
    usingSectionSelect = true;
    sel.classList.remove("d-none");
    sel.required = true;
    inp.classList.add("d-none");
    inp.required = false;
    if (lbl) lbl.setAttribute("for", "sectionSelect");
  }

  async function loadClassMeta() {
    if (!apiInfo.valid) return;
    try {
      const res = await postJson(apiInfo.apiUrl, { action: "ping" }, 10000);
      if (res && res.ok) {
        if (res.classTitle && !activePassData) {
          el("passClassTitle").textContent = res.classTitle;
        }
        if (Array.isArray(res.sections) && res.sections.length > 0) {
          applySectionOptions(res.sections);
        }
      }
    } catch (e) {
      // Offline or unreachable — keep text input fallback active
    }
  }

  function isStandaloneMode() {
    return (
      (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches) ||
      window.navigator.standalone === true
    );
  }

  function isIosSafari() {
    const ua = navigator.userAgent || "";
    return /iphone|ipad|ipod/i.test(ua) && !/crios|fxios/i.test(ua);
  }

  function updateInstallUi() {
    const btn = el("installAppBtn");
    const hint = el("installHint");
    const dlBtn = el("downloadPassBtn");
    const hasTotp = Boolean(activePassData && activePassData.totpSeed && window.crypto && window.crypto.subtle);

    if (dlBtn) dlBtn.classList.toggle("d-none", hasTotp);
    if (!btn || !hint) return;

    if (isStandaloneMode()) {
      btn.classList.add("d-none");
      hint.classList.add("d-none");
      return;
    }

    if (deferredInstallPrompt) {
      btn.classList.remove("d-none");
      hint.textContent = "Install on your phone to use your rotating QR pass completely offline.";
      hint.classList.remove("d-none");
    } else if (isIosSafari() && hasTotp) {
      btn.classList.add("d-none");
      hint.textContent = "On iPhone/iPad: tap Share, then Add to Home Screen for offline use.";
      hint.classList.remove("d-none");
    } else if (hasTotp) {
      btn.classList.add("d-none");
      hint.textContent = "Tip: Use your browser menu to Add to Home Screen for offline access.";
      hint.classList.remove("d-none");
    } else {
      btn.classList.add("d-none");
      hint.classList.add("d-none");
    }
  }

  function normalizeEventId(id) {
    return String(id || "").trim().toUpperCase().replace(/[^A-Z0-9_-]/g, "") || "CVSU-CLASS";
  }

  async function computeV3Token(passData, step) {
    const seed = String(passData.totpSeed || "").toUpperCase();
    if (!totpKeyPromise || totpKeySeed !== seed) {
      totpKeySeed = seed;
      const enc = new TextEncoder();
      totpKeyPromise = window.crypto.subtle.importKey(
        "raw",
        enc.encode(seed),
        { name: "HMAC", hash: "SHA-256" },
        false,
        ["sign"]
      );
    }
    const key = await totpKeyPromise;
    const evt = normalizeEventId(passData.classId);
    const nid = normalizeId(passData.studentId);
    const msg = `v3|${evt}|${nid}|${step}`;
    const sigBuf = await window.crypto.subtle.sign("HMAC", key, new TextEncoder().encode(msg));
    const sigHex = Array.from(new Uint8Array(sigBuf))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("")
      .substring(0, 16)
      .toUpperCase();
    return `v3|${evt}|${nid}|${step}|${sigHex}`;
  }

  function renderCompositePassCard(passData, qrPayload, isRotating) {
    const canvas = el("passCardCanvas");
    const ctx = canvas.getContext("2d");
    const W = canvas.width;
    const H = canvas.height;
    const maxTextW = W - 28;

    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, W, H);

    // CvSU Pine Emerald header + Gold Seal rule
    ctx.fillStyle = "#1E633F";
    ctx.fillRect(0, 0, W, 68);
    ctx.fillStyle = "#F59E0B";
    ctx.fillRect(0, 68, W, 4);

    ctx.fillStyle = "#ffffff";
    ctx.font = "bold 16px sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(passData.classTitle || "CvSU Class Attendance", W / 2, 30, maxTextW);
    ctx.font = "12px sans-serif";
    ctx.fillStyle = "#E7F0EA";
    ctx.fillText(
      isRotating ? "Live Rotating Attendance QR Pass" : "Student Attendance QR Pass",
      W / 2,
      52,
      maxTextW
    );

    // Draw QR matrix via locally bundled qrcode-generator (zero external network calls)
    const qr = window.qrcode(0, "M");
    qr.addData(qrPayload);
    qr.make();
    const count = qr.getModuleCount();
    const qrSize = 240;
    const cell = Math.floor(qrSize / count);
    const actualSize = cell * count;
    const ox = Math.floor((W - actualSize) / 2);
    const oy = 92;

    ctx.fillStyle = "#1F2822";
    for (let r = 0; r < count; r++) {
      for (let c = 0; c < count; c++) {
        if (qr.isDark(r, c)) {
          ctx.fillRect(ox + c * cell, oy + r * cell, cell, cell);
        }
      }
    }

    ctx.fillStyle = "#1F2822";
    ctx.font = "bold 16px sans-serif";
    ctx.fillText(passData.fullName || "", W / 2, 372, maxTextW);
    ctx.font = "14px sans-serif";
    ctx.fillStyle = "#58635B";
    ctx.fillText(`${passData.studentId || ""} · ${passData.section || ""}`, W / 2, 398, maxTextW);
    ctx.font = "11px sans-serif";
    ctx.fillStyle = "#58635B";
    ctx.fillText(
      isRotating
        ? "Rotates automatically offline — show live screen + school ID"
        : "Present this QR pass and school ID to your instructor",
      W / 2,
      432,
      maxTextW
    );
  }

  function stopTotpLoop() {
    if (totpTimerId) {
      clearInterval(totpTimerId);
      totpTimerId = null;
    }
    lastRenderedStep = -1;
  }

  async function tickTotp() {
    if (!activePassData || !activePassData.totpSeed) return;
    if (document.hidden) return;
    const period = Math.max(10, Number(activePassData.totpPeriodSec) || 30);
    const nowSec = Date.now() / 1000;
    const step = Math.floor(nowSec / period);
    const remaining = period - (nowSec - step * period);

    const fill = el("totpBarFill");
    const txt = el("totpTimerText");
    if (fill) {
      const pct = Math.max(0, Math.min(100, (remaining / period) * 100));
      fill.style.width = `${pct.toFixed(1)}%`;
    }
    if (txt) {
      txt.textContent = `Refreshes in ${Math.max(1, Math.ceil(remaining))}s`;
    }

    if (step !== lastRenderedStep) {
      lastRenderedStep = step;
      try {
        const rotatingPayload = await computeV3Token(activePassData, step);
        renderCompositePassCard(activePassData, rotatingPayload, true);
      } catch (e) {
        if (activePassData.token) {
          renderCompositePassCard(activePassData, activePassData.token, false);
        }
      }
    }
  }

  function showPass(passData) {
    stopTotpLoop();
    activePassData = passData;
    el("passClassTitle").textContent = passData.classTitle || "CvSU Student QR Pass";
    el("passStudentName").textContent = passData.fullName || "";
    el("passStudentMeta").textContent = `${passData.studentId || ""} · ${passData.section || ""}`;

    const canvas = el("passCardCanvas");
    if (canvas) {
      canvas.setAttribute(
        "aria-label",
        `Student attendance QR pass for ${passData.fullName || "Student"}, ID ${passData.studentId || ""}, Section ${passData.section || ""}`
      );
    }

    const hasTotp = Boolean(passData.totpSeed && window.crypto && window.crypto.subtle);
    const timerWrap = el("totpTimerWrap");
    const modeBadge = el("passModeBadge");
    const offlineBadge = el("offlineReadyBadge");

    if (offlineBadge) offlineBadge.classList.remove("d-none");
    if (modeBadge) modeBadge.textContent = hasTotp ? "Live rotating QR" : "Static QR pass";
    if (timerWrap) timerWrap.classList.toggle("d-none", !hasTotp);

    if (hasTotp) {
      tickTotp();
      totpTimerId = setInterval(tickTotp, 250);
    } else if (passData.token) {
      renderCompositePassCard(passData, passData.token, false);
    }

    el("lookupCard").classList.add("d-none");
    el("passResultCard").classList.remove("d-none");
    const fb = el("downloadFeedback");
    if (fb) fb.classList.add("d-none");
    updateInstallUi();
  }

  async function lookupPass(evt) {
    if (evt && typeof evt.preventDefault === "function") evt.preventDefault();
    if (!apiInfo.valid) return;
    const idInput = el("studentIdInput");
    const secInput = getActiveSectionInput();
    const lastInput = el("lastNameInput");
    const pinInput = el("passPinInput");
    const studentId = idInput.value.trim();
    const section = secInput ? secInput.value.trim() : "";
    const lastName = lastInput ? lastInput.value.trim() : "";
    const passPin = pinInput.value.trim();
    const errBox = el("passErrorBox");
    errBox.classList.add("d-none");
    [idInput, el("sectionInput"), el("sectionSelect"), lastInput, pinInput].forEach((inp) => {
      if (inp) {
        inp.removeAttribute("aria-invalid");
        inp.removeAttribute("aria-describedby");
      }
    });

    if (!studentId || !section || (lastInput && !lastName)) {
      errBox.textContent = "Please enter your Student ID, Section, and Last Name.";
      errBox.classList.remove("d-none");
      [idInput, secInput, lastInput].forEach((inp) => {
        if (inp && !inp.value.trim()) {
          inp.setAttribute("aria-invalid", "true");
          inp.setAttribute("aria-describedby", "passErrorBox");
        }
      });
      return;
    }

    const btn = el("lookupBtn");
    btn.disabled = true;
    btn.textContent = "Activating pass...";
    try {
      const res = await postJson(apiInfo.apiUrl, {
        action: "lookupPass",
        studentId,
        section,
        lastName,
        passPin,
      });
      if (res && res.ok && (res.totpSeed || res.token)) {
        try { localStorage.setItem(SAVED_PASS_KEY, JSON.stringify(res)); } catch (e) {}
        showPass(res);
      } else {
        errBox.textContent = (res && res.message) || "Pass lookup failed. Check your Student ID, Section, and Last Name.";
        errBox.classList.remove("d-none");
        idInput.setAttribute("aria-invalid", "true");
        idInput.setAttribute("aria-describedby", "passErrorBox");
      }
    } catch (err) {
      errBox.textContent = `Could not connect: ${err && err.message ? err.message : err}`;
      errBox.classList.remove("d-none");
    } finally {
      btn.disabled = false;
      btn.textContent = "View my QR pass";
    }
  }

  function init() {
    initTheme();
    if (!apiInfo.valid) {
      const errBox = el("passErrorBox");
      errBox.textContent = apiInfo.error;
      errBox.classList.remove("d-none");
      el("lookupBtn").disabled = true;
    } else {
      loadClassMeta();
    }

    window.addEventListener("beforeinstallprompt", (evt) => {
      evt.preventDefault();
      deferredInstallPrompt = evt;
      updateInstallUi();
    });

    window.addEventListener("appinstalled", () => {
      deferredInstallPrompt = null;
      updateInstallUi();
    });

    document.addEventListener("visibilitychange", () => {
      if (!document.hidden && activePassData && activePassData.totpSeed) {
        lastRenderedStep = -1;
        tickTotp();
      }
    });

    el("installAppBtn").addEventListener("click", async () => {
      if (!deferredInstallPrompt) return;
      deferredInstallPrompt.prompt();
      try { await deferredInstallPrompt.userChoice; } catch (e) {}
      deferredInstallPrompt = null;
      updateInstallUi();
    });

    el("lookupForm").addEventListener("submit", lookupPass);
    el("downloadPassBtn").addEventListener("click", () => {
      const safeId = String((activePassData && activePassData.studentId) || "Student").replace(/[^A-Za-z0-9_-]/g, "");
      const safeSec = String((activePassData && activePassData.section) || "").replace(/[^A-Za-z0-9_-]/g, "");
      const suffix = safeSec ? `${safeId}_${safeSec}` : safeId;
      const fileName = `CvSU_QR_Pass_${suffix}.png`;

      const a = document.createElement("a");
      a.download = fileName;
      a.href = el("passCardCanvas").toDataURL("image/png");
      a.click();

      const fb = el("downloadFeedback");
      if (fb) {
        fb.textContent = `Saved ${fileName} to your device.`;
        fb.classList.remove("d-none");
      }
    });

    el("switchStudentBtn").addEventListener("click", () => {
      stopTotpLoop();
      activePassData = null;
      totpKeyPromise = null;
      totpKeySeed = "";
      try { localStorage.removeItem(SAVED_PASS_KEY); } catch (e) {}
      el("passResultCard").classList.add("d-none");
      el("lookupCard").classList.remove("d-none");
    });

    try {
      const saved = localStorage.getItem(SAVED_PASS_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed && (parsed.totpSeed || parsed.token)) showPass(parsed);
      }
    } catch (e) {}
  }

  document.addEventListener("DOMContentLoaded", init);
})();
