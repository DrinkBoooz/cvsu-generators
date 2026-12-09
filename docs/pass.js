(function () {
  const { resolveApiUrl, postJson, registerServiceWorker } = window.CvsuAttCommon;
  registerServiceWorker();

  const apiInfo = resolveApiUrl();
  const SAVED_PASS_KEY = "cvsu_student_pass_v1";
  const el = (id) => document.getElementById(id);

  function renderCompositePassCard(passData) {
    const canvas = el("passCardCanvas");
    const ctx = canvas.getContext("2d");
    const W = canvas.width;
    const H = canvas.height;

    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, W, H);

    ctx.fillStyle = "#0f172a";
    ctx.fillRect(0, 0, W, 68);
    ctx.fillStyle = "#ffffff";
    ctx.font = "bold 16px sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(passData.classTitle || "CvSU Class Attendance", W / 2, 30);
    ctx.font = "12px sans-serif";
    ctx.fillStyle = "#cbd5e1";
    ctx.fillText("STUDENT ATTENDANCE QR PASS", W / 2, 50);

    // Draw QR matrix via locally bundled qrcode-generator (zero external network calls)
    const qr = window.qrcode(0, "M");
    qr.addData(passData.token);
    qr.make();
    const count = qr.getModuleCount();
    const qrSize = 240;
    const cell = Math.floor(qrSize / count);
    const actualSize = cell * count;
    const ox = Math.floor((W - actualSize) / 2);
    const oy = 90;

    ctx.fillStyle = "#000000";
    for (let r = 0; r < count; r++) {
      for (let c = 0; c < count; c++) {
        if (qr.isDark(r, c)) {
          ctx.fillRect(ox + c * cell, oy + r * cell, cell, cell);
        }
      }
    }

    ctx.fillStyle = "#0f172a";
    ctx.font = "bold 16px sans-serif";
    ctx.fillText(passData.fullName || "", W / 2, 370);
    ctx.font = "14px sans-serif";
    ctx.fillStyle = "#334155";
    ctx.fillText(`${passData.studentId || ""} • ${passData.section || ""}`, W / 2, 396);
    ctx.font = "11px sans-serif";
    ctx.fillStyle = "#64748b";
    ctx.fillText("Present this QR pass + School ID to your instructor", W / 2, 430);
  }

  function showPass(passData) {
    el("passClassTitle").textContent = passData.classTitle || "CvSU Student QR Pass";
    el("passStudentName").textContent = passData.fullName || "";
    el("passStudentMeta").textContent = `${passData.studentId || ""} • ${passData.section || ""}`;
    renderCompositePassCard(passData);
    el("lookupCard").classList.add("d-none");
    el("passResultCard").classList.remove("d-none");
  }

  async function lookupPass() {
    if (!apiInfo.valid) return;
    const studentId = el("studentIdInput").value.trim();
    const section = el("sectionInput").value.trim();
    const passPin = el("passPinInput").value.trim();
    const errBox = el("passErrorBox");
    errBox.classList.add("d-none");

    if (!studentId) {
      errBox.textContent = "Please enter your Student ID.";
      errBox.classList.remove("d-none");
      return;
    }
    el("lookupBtn").disabled = true;
    try {
      const res = await postJson(apiInfo.apiUrl, {
        action: "lookupPass",
        studentId,
        section,
        passPin,
      });
      if (res && res.ok && res.token) {
        try { localStorage.setItem(SAVED_PASS_KEY, JSON.stringify(res)); } catch (e) {}
        showPass(res);
      } else {
        errBox.textContent = (res && res.message) || "Pass lookup failed.";
        errBox.classList.remove("d-none");
      }
    } catch (err) {
      errBox.textContent = `Could not connect: ${err && err.message ? err.message : err}`;
      errBox.classList.remove("d-none");
    } finally {
      el("lookupBtn").disabled = false;
    }
  }

  function init() {
    if (!apiInfo.valid) {
      const errBox = el("passErrorBox");
      errBox.textContent = apiInfo.error;
      errBox.classList.remove("d-none");
      el("lookupBtn").disabled = true;
    }

    el("lookupBtn").addEventListener("click", lookupPass);
    el("downloadPassBtn").addEventListener("click", () => {
      const a = document.createElement("a");
      a.download = "CvSU_Attendance_QR_Pass.png";
      a.href = el("passCardCanvas").toDataURL("image/png");
      a.click();
    });
    el("switchStudentBtn").addEventListener("click", () => {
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
