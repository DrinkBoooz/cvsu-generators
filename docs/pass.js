(function () {
  const { initTheme, resolveApiUrl, postJson, registerServiceWorker } = window.CvsuAttCommon;
  registerServiceWorker();

  const apiInfo = resolveApiUrl();
  const SAVED_PASS_KEY = "cvsu_student_pass_v1";
  const el = (id) => document.getElementById(id);
  let activePassData = null;

  function renderCompositePassCard(passData) {
    const canvas = el("passCardCanvas");
    const ctx = canvas.getContext("2d");
    const W = canvas.width;
    const H = canvas.height;

    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, W, H);

    // CvSU Pine Emerald header + Gold Seal rule
    ctx.fillStyle = "#1E633F";
    ctx.fillRect(0, 0, W, 68);
    ctx.fillStyle = "#F59E0B";
    ctx.fillRect(0, 68, W, 4);

    const maxTextW = W - 28;
    ctx.fillStyle = "#ffffff";
    ctx.font = "bold 16px sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(passData.classTitle || "CvSU Class Attendance", W / 2, 30, maxTextW);
    ctx.font = "12px sans-serif";
    ctx.fillStyle = "#E7F0EA";
    ctx.fillText("Student Attendance QR Pass", W / 2, 52, maxTextW);

    // Draw QR matrix via locally bundled qrcode-generator (zero external network calls)
    const qr = window.qrcode(0, "M");
    qr.addData(passData.token);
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

    const maxTextW2 = W - 28;
    ctx.fillStyle = "#1F2822";
    ctx.font = "bold 16px sans-serif";
    ctx.fillText(passData.fullName || "", W / 2, 372, maxTextW2);
    ctx.font = "14px sans-serif";
    ctx.fillStyle = "#58635B";
    ctx.fillText(`${passData.studentId || ""} · ${passData.section || ""}`, W / 2, 398, maxTextW2);
    ctx.font = "11px sans-serif";
    ctx.fillStyle = "#58635B";
    ctx.fillText("Present this QR pass and school ID to your instructor", W / 2, 432, maxTextW2);
  }

  function showPass(passData) {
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
    renderCompositePassCard(passData);
    el("lookupCard").classList.add("d-none");
    el("passResultCard").classList.remove("d-none");
    const fb = el("downloadFeedback");
    if (fb) fb.classList.add("d-none");
  }

  async function lookupPass(evt) {
    if (evt && typeof evt.preventDefault === "function") evt.preventDefault();
    if (!apiInfo.valid) return;
    const idInput = el("studentIdInput");
    const secInput = el("sectionInput");
    const lastInput = el("lastNameInput");
    const pinInput = el("passPinInput");
    const studentId = idInput.value.trim();
    const section = secInput.value.trim();
    const lastName = lastInput ? lastInput.value.trim() : "";
    const passPin = pinInput.value.trim();
    const errBox = el("passErrorBox");
    errBox.classList.add("d-none");
    [idInput, secInput, lastInput, pinInput].forEach((inp) => {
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
    btn.textContent = "Looking up pass...";
    try {
      const res = await postJson(apiInfo.apiUrl, {
        action: "lookupPass",
        studentId,
        section,
        lastName,
        passPin,
      });
      if (res && res.ok && res.token) {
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
    }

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
      activePassData = null;
      try { localStorage.removeItem(SAVED_PASS_KEY); } catch (e) {}
      el("passResultCard").classList.add("d-none");
      el("lookupCard").classList.remove("d-none");
    });

    try {
      const saved = localStorage.getItem(SAVED_PASS_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed && parsed.token) showPass(parsed);
      }
    } catch (e) {}
  }

  document.addEventListener("DOMContentLoaded", init);
})();
