// ── In-App Offline Attendance Sheet Editor, QR Scanner & Sheet Sync ─────────

(function () {
  const CYCLE_ORDER = ["", "P", "L", "A", "E"];
  const STATUS_META = {
    "": { label: "—", cls: "att-mark-empty", title: "Unmarked (click to mark Present)" },
    P: { label: "P", cls: "att-mark-p", title: "Present" },
    L: { label: "L", cls: "att-mark-l", title: "Late" },
    A: { label: "A", cls: "att-mark-a", title: "Absent" },
    E: { label: "E", cls: "att-mark-e", title: "Excused" },
  };

  const editorState = {
    sections: [],
    activeSectionKey: "",
    ledger: null,
    extraDates: [],
    filterQuery: "",
    cameraStream: null,
    cameraRaf: null,
    lastScannedPayload: "",
    lastScannedAt: 0,
    pendingConfirm: null,
    searchDebounceTimer: null,
    inFlightLedgerSeq: 0,
    inFlightRemoteSync: false,
  };

  function _api() {
    return window.pywebview && window.pywebview.api ? window.pywebview.api : null;
  }

  function _todayIso() {
    const d = new Date();
    const mm = String(d.getMonth() + 1).padStart(2, "0");
    const dd = String(d.getDate()).padStart(2, "0");
    return `${d.getFullYear()}-${mm}-${dd}`;
  }

  function _escapeHtml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function _notify(type, title, msg) {
    if (typeof showToast === "function") {
      showToast(title, msg, type);
    }
  }

  async function syncDetectedClassesToLedger() {
    const api = _api();
    if (!api || typeof api.sync_classes_to_attendance_ledger !== "function") return;
    const detected = (typeof state !== "undefined" && Array.isArray(state.detectedClasses))
      ? state.detectedClasses
      : [];
    if (!detected.length) return;

    const schedMeta = (typeof state !== "undefined" && state.scheduleMeta) ? state.scheduleMeta : {};
    const payload = detected.map((c) => ({
      course_sec: c.course_sec || c.course || "",
      sched_code: c.schedule_code || c.sched_code || c.sched || "",
      subject: c.subject_name || c.subject || c.subject_title || "",
      instructor: c.instructor || schedMeta.instructor || "",
      semester: c.semester || schedMeta.semester || "",
      room: c.room || "",
      schedule: c.schedule_desc || c.schedule || c.time || "",
      has_lab: c.has_lab === true || c.detected_type === "lecture_lab" || c.class_type === "lecture_lab",
      roster_path: c.roster_file || c.roster_path || c.matched_roster || "",
      students: Array.isArray(c.students) ? c.students : undefined,
    }));

    try {
      const res = await api.sync_classes_to_attendance_ledger(payload);
      if (res && res.ok && Array.isArray(res.sections)) {
        editorState.sections = res.sections;
      }
    } catch (err) {
      console.warn("syncDetectedClassesToLedger error:", err);
    }
  }

  async function openAttendanceEditorModal() {
    const trigger = document.getElementById("btnAttendanceLedger") || document.activeElement;
    const backdrop = document.getElementById("modalAttendanceEditorBackdrop");
    if (!backdrop) return;
    backdrop.classList.remove("d-none");
    if (typeof FocusTrapManager !== "undefined") {
      FocusTrapManager.trap(
        backdrop,
        document.getElementById("attSectionSelect") || backdrop.querySelector("button"),
        trigger
      );
    }

    const dateInput = document.getElementById("attSessionDateInput");
    if (dateInput && !dateInput.value) {
      dateInput.value = _todayIso();
    }

    await syncDetectedClassesToLedger();
    await refreshAttendanceSections();
  }

  function closeAttendanceEditorModal() {
    stopAttendanceQrCamera();
    const pinInput = document.getElementById("attCssoPinInput");
    if (pinInput) pinInput.value = "";
    const backdrop = document.getElementById("modalAttendanceEditorBackdrop");
    if (backdrop) {
      backdrop.classList.add("d-none");
      if (typeof FocusTrapManager !== "undefined") {
        FocusTrapManager.release(backdrop);
      }
    }
  }

  async function refreshAttendanceSections() {
    const api = _api();
    const sel = document.getElementById("attSectionSelect");
    if (!api || !sel) return;

    try {
      const res = await api.list_attendance_sections();
      editorState.sections = (res && res.ok && Array.isArray(res.sections)) ? res.sections : [];
    } catch (err) {
      editorState.sections = [];
    }

    if (!editorState.sections.length) {
      sel.innerHTML = '<option value="">No sections loaded — load Schedule &amp; Rosters first</option>';
      editorState.activeSectionKey = "";
      renderAttendanceGridEmpty("Load a schedule & student rosters in Steps 1–2, then click Sync Classes.");
      return;
    }

    sel.innerHTML = editorState.sections
      .map((s) => {
        const label = `${s.course_sec}${s.sched_code ? " (" + s.sched_code + ")" : ""} — ${s.student_count || 0} students`;
        return `<option value="${_escapeHtml(s.section_key)}">${_escapeHtml(label)}</option>`;
      })
      .join("");

    const preferredKey =
      editorState.activeSectionKey ||
      (typeof state !== "undefined" && state.lastAttendanceSectionKey) ||
      "";
    if (!preferredKey || !editorState.sections.some((s) => s.section_key === preferredKey)) {
      editorState.activeSectionKey = editorState.sections[0].section_key;
    } else {
      editorState.activeSectionKey = preferredKey;
    }
    sel.value = editorState.activeSectionKey;
    await loadActiveAttendanceLedger();
  }

  async function onAttendanceSectionChange(sectionKey) {
    editorState.activeSectionKey = sectionKey || "";
    if (typeof state !== "undefined") {
      state.lastAttendanceSectionKey = editorState.activeSectionKey;
    }
    if (typeof scheduleAutoSaveSession === "function") {
      scheduleAutoSaveSession();
    }
    editorState.extraDates = [];
    const pinInput = document.getElementById("attCssoPinInput");
    if (pinInput) pinInput.value = "";
    const passList = document.getElementById("attQrPassList");
    if (passList) passList.classList.add("d-none");
    await loadActiveAttendanceLedger();
  }

  async function loadActiveAttendanceLedger() {
    const api = _api();
    if (!api || !editorState.activeSectionKey) return;

    const dateInput = document.getElementById("attSessionDateInput");
    const activeDate = dateInput && dateInput.value ? dateInput.value : _todayIso();
    const extraDates = Array.from(new Set([...editorState.extraDates, activeDate]));

    const reqSeq = ++editorState.inFlightLedgerSeq;
    try {
      const res = await api.get_attendance_ledger(editorState.activeSectionKey, extraDates);
      if (reqSeq !== editorState.inFlightLedgerSeq) return; // drop stale out-of-order response
      if (!res || !res.ok) {
        renderAttendanceGridEmpty((res && res.error) || "Failed to load ledger.");
        return;
      }
      editorState.ledger = res.ledger;
      const urlInput = document.getElementById("attRemoteSyncUrl");
      if (urlInput) {
        urlInput.value = res.sync_url || "";
      }
      renderAttendanceMatrix();
    } catch (err) {
      if (reqSeq !== editorState.inFlightLedgerSeq) return;
      renderAttendanceGridEmpty(String(err));
    }
  }

  function addAttendanceDateColumn() {
    const dateInput = document.getElementById("attSessionDateInput");
    if (!dateInput || !dateInput.value) return;
    if (!editorState.extraDates.includes(dateInput.value)) {
      editorState.extraDates.push(dateInput.value);
    }
    loadActiveAttendanceLedger();
  }

  function onAttendanceSearchInput(val) {
    const nextQ = String(val || "").trim().toLowerCase();
    if (editorState.searchDebounceTimer) {
      clearTimeout(editorState.searchDebounceTimer);
    }
    editorState.searchDebounceTimer = setTimeout(() => {
      editorState.searchDebounceTimer = null;
      if (editorState.filterQuery === nextQ) return;
      editorState.filterQuery = nextQ;
      renderAttendanceMatrix();
    }, 150);
  }

  function renderAttendanceGridEmpty(message) {
    const container = document.getElementById("attMatrixContainer");
    if (!container) return;
    container.innerHTML = `<div class="att-empty-state">${_escapeHtml(message)}</div>`;
  }

  function renderAttendanceMatrix() {
    const container = document.getElementById("attMatrixContainer");
    const ledger = editorState.ledger;
    if (!container || !ledger) return;

    const students = ledger.students || [];
    const dates = ledger.dates || [];
    const records = ledger.records || {};
    const summaries = ledger.summaries || {};
    const q = editorState.filterQuery;

    const filtered = q
      ? students.filter(
          (st) =>
            (st.student_name || "").toLowerCase().includes(q) ||
            (st.raw_student_id || "").toLowerCase().includes(q)
        )
      : students;

    if (!filtered.length) {
      renderAttendanceGridEmpty(students.length ? "No students match your search filter." : "No students in this section.");
      return;
    }

    const headerDatesHtml = dates
      .map((d) => `<th class="att-date-col" title="${_escapeHtml(d)}">${_escapeHtml(d.slice(5))}</th>`)
      .join("");

    const rowsHtml = filtered
      .map((st, idx) => {
        const sid = st.student_id;
        const recMap = records[sid] || {};
        const sum = summaries[sid] || { P: 0, A: 0, L: 0, E: 0 };

        const dateCells = dates
          .map((d) => {
            const cur = (recMap[d] && recMap[d].status) || "";
            const meta = STATUS_META[cur] || STATUS_META[""];
            return `
              <td class="att-cell-wrap">
                <button
                  type="button"
                  class="att-mark-btn ${meta.cls}"
                  data-sid="${_escapeHtml(sid)}"
                  data-date="${_escapeHtml(d)}"
                  data-status="${_escapeHtml(cur)}"
                  title="${_escapeHtml(meta.title)} (${_escapeHtml(d)})"
                  onclick="cycleAttendanceCell(this)"
                >${meta.label}</button>
              </td>
            `;
          })
          .join("");

        return `
          <tr>
            <td class="att-col-no">${idx + 1}</td>
            <td class="att-col-name">${_escapeHtml(st.student_name)}</td>
            <td class="att-col-id">${_escapeHtml(st.raw_student_id)}</td>
            ${dateCells}
            <td class="att-col-tally"><span class="att-tally-p">${sum.P || 0}</span></td>
            <td class="att-col-tally"><span class="att-tally-l">${sum.L || 0}</span></td>
            <td class="att-col-tally"><span class="att-tally-a">${sum.A || 0}</span></td>
            <td class="att-col-tally"><span class="att-tally-e">${sum.E || 0}</span></td>
          </tr>
        `;
      })
      .join("");

    container.innerHTML = `
      <table class="att-matrix-table">
        <thead>
          <tr>
            <th class="att-col-no">#</th>
            <th class="att-col-name">Student Name</th>
            <th class="att-col-id">Student ID</th>
            ${headerDatesHtml}
            <th class="att-col-tally" title="Present">P</th>
            <th class="att-col-tally" title="Late">L</th>
            <th class="att-col-tally" title="Absent">A</th>
            <th class="att-col-tally" title="Excused">E</th>
          </tr>
        </thead>
        <tbody>${rowsHtml}</tbody>
      </table>
    `;
  }

  function _applyMarkToButtonAndRow(btn, sid, isoDate, status, summaryOverride) {
    const meta = STATUS_META[status] || STATUS_META[""];
    btn.className = `att-mark-btn ${meta.cls}`;
    btn.setAttribute("data-status", status);
    btn.title = `${meta.title} (${isoDate})`;
    btn.textContent = meta.label;

    const tr = btn.closest("tr");
    if (tr && summaryOverride) {
      const pEl = tr.querySelector(".att-tally-p");
      const lEl = tr.querySelector(".att-tally-l");
      const aEl = tr.querySelector(".att-tally-a");
      const eEl = tr.querySelector(".att-tally-e");
      if (pEl) pEl.textContent = String(Number(summaryOverride.P) || 0);
      if (lEl) lEl.textContent = String(Number(summaryOverride.L) || 0);
      if (aEl) aEl.textContent = String(Number(summaryOverride.A) || 0);
      if (eEl) eEl.textContent = String(Number(summaryOverride.E) || 0);
    }
  }

  async function cycleAttendanceCell(btn) {
    const api = _api();
    if (!api || !editorState.activeSectionKey) return;
    const sid = btn.getAttribute("data-sid");
    const isoDate = btn.getAttribute("data-date");
    const prevStatus = btn.getAttribute("data-status") || "";
    const nextIdx = (CYCLE_ORDER.indexOf(prevStatus) + 1) % CYCLE_ORDER.length;
    const nextStatus = CYCLE_ORDER[nextIdx];

    // Optimistic UI update (<1ms, no full-table re-render)
    const ledger = editorState.ledger;
    const prevSummary = ledger && ledger.summaries && ledger.summaries[sid]
      ? { ...ledger.summaries[sid] }
      : { P: 0, A: 0, L: 0, E: 0 };
    const optimisticSummary = { ...prevSummary };
    if (prevStatus && optimisticSummary[prevStatus] > 0) optimisticSummary[prevStatus] -= 1;
    if (nextStatus) optimisticSummary[nextStatus] = (optimisticSummary[nextStatus] || 0) + 1;

    _applyMarkToButtonAndRow(btn, sid, isoDate, nextStatus, optimisticSummary);
    if (ledger) {
      ledger.records = ledger.records || {};
      ledger.records[sid] = ledger.records[sid] || {};
      if (nextStatus) {
        ledger.records[sid][isoDate] = { status: nextStatus, source: "manual" };
      } else {
        delete ledger.records[sid][isoDate];
      }
      ledger.summaries = ledger.summaries || {};
      ledger.summaries[sid] = optimisticSummary;
    }

    try {
      const res = await api.set_attendance_mark(
        editorState.activeSectionKey,
        sid,
        isoDate,
        nextStatus,
        "manual",
        ""
      );
      if (res && res.ok) {
        if (res.summary && ledger) {
          ledger.summaries[sid] = res.summary;
          _applyMarkToButtonAndRow(btn, sid, isoDate, nextStatus, res.summary);
        }
      } else {
        // Rollback optimistic update on server rejection
        _applyMarkToButtonAndRow(btn, sid, isoDate, prevStatus, prevSummary);
        if (ledger) ledger.summaries[sid] = prevSummary;
        _notify("error", "Update Failed", (res && res.error) || "Could not update mark.");
      }
    } catch (err) {
      _applyMarkToButtonAndRow(btn, sid, isoDate, prevStatus, prevSummary);
      if (ledger) ledger.summaries[sid] = prevSummary;
      _notify("error", "Update Failed", String(err));
    }
  }

  async function bulkMarkCurrentSession(status, onlyUnmarked) {
    const api = _api();
    if (!api || !editorState.activeSectionKey) return;
    const dateInput = document.getElementById("attSessionDateInput");
    const isoDate = dateInput && dateInput.value ? dateInput.value : _todayIso();
    try {
      const res = await api.bulk_mark_attendance_session(
        editorState.activeSectionKey,
        isoDate,
        status,
        Boolean(onlyUnmarked)
      );
      if (res && res.ok) {
        _notify("success", "Bulk Updated", `Marked ${res.updated} student(s) as ${status || "Cleared"} for ${isoDate}.`);
        await loadActiveAttendanceLedger();
      } else {
        _notify("error", "Bulk Update Failed", (res && res.error) || "Failed to update session.");
      }
    } catch (err) {
      _notify("error", "Bulk Update Failed", String(err));
    }
  }

  // ── QR Scanner (Webcam via vendored jsQR + USB / Manual Input) ────────────
  function toggleAttendanceQrPanel() {
    const panel = document.getElementById("attQrPanel");
    if (!panel) return;
    panel.classList.toggle("d-none");
    if (panel.classList.contains("d-none")) {
      stopAttendanceQrCamera();
    } else {
      const inp = document.getElementById("attQrManualInput");
      if (inp) inp.focus();
    }
  }

  let _jsQrLoadPromise = null;
  function _ensureJsQrLoaded() {
    if (typeof window.jsQR === "function") return Promise.resolve();
    if (_jsQrLoadPromise) return _jsQrLoadPromise;
    _jsQrLoadPromise = new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = "js/vendor/jsQR.js";
      s.async = true;
      s.onload = () => resolve();
      s.onerror = () => {
        _jsQrLoadPromise = null;
        reject(new Error("Failed to load offline QR decoder (jsQR.js)."));
      };
      document.head.appendChild(s);
    });
    return _jsQrLoadPromise;
  }

  async function startAttendanceQrCamera() {
    stopAttendanceQrCamera();
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      _notify("error", "Camera Unavailable", "Webcam API is unavailable in this environment. Use USB scanner or Manual ID.");
      return;
    }
    try {
      await _ensureJsQrLoaded();
    } catch (err) {
      _notify("error", "QR Decoder Unavailable", err.message || String(err));
      return;
    }
    const video = document.getElementById("attQrVideo");
    const canvas = document.getElementById("attQrCanvas");
    const statusEl = document.getElementById("attQrCameraStatus");
    if (!video || !canvas) return;

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "environment" },
        audio: false,
      });
      editorState.cameraStream = stream;
      video.srcObject = stream;
      video.classList.remove("d-none");
      await video.play();
      if (statusEl) statusEl.textContent = "Camera active — point student QR pass at camera";

      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      const tick = () => {
        if (!editorState.cameraStream) return;
        if (video.readyState === video.HAVE_ENOUGH_DATA && typeof window.jsQR === "function") {
          canvas.width = video.videoWidth;
          canvas.height = video.videoHeight;
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
          const code = window.jsQR(img.data, img.width, img.height, { inversionAttempts: "dontInvert" });
          if (code && code.data) {
            const now = Date.now();
            if (code.data !== editorState.lastScannedPayload || now - editorState.lastScannedAt > 3500) {
              editorState.lastScannedPayload = code.data;
              editorState.lastScannedAt = now;
              submitAttendanceQrPayload(code.data, false);
            }
          }
        }
        editorState.cameraRaf = requestAnimationFrame(tick);
      };
      editorState.cameraRaf = requestAnimationFrame(tick);
    } catch (err) {
      stopAttendanceQrCamera();
      _notify("error", "Camera Error", `Could not start webcam: ${err.message || err}`);
    }
  }

  function stopAttendanceQrCamera() {
    if (editorState.cameraRaf) {
      cancelAnimationFrame(editorState.cameraRaf);
      editorState.cameraRaf = null;
    }
    if (editorState.cameraStream) {
      editorState.cameraStream.getTracks().forEach((t) => t.stop());
      editorState.cameraStream = null;
    }
    const video = document.getElementById("attQrVideo");
    if (video) {
      video.srcObject = null;
      video.classList.add("d-none");
    }
    const statusEl = document.getElementById("attQrCameraStatus");
    if (statusEl) statusEl.textContent = "Camera stopped";
  }

  async function submitAttendanceQrInput() {
    const inp = document.getElementById("attQrManualInput");
    if (!inp) return;
    const val = inp.value.trim();
    if (!val) return;
    inp.value = "";
    const isManual = !val.startsWith("v2|");
    await submitAttendanceQrPayload(val, isManual);
    inp.focus();
  }

  async function submitAttendanceQrPayload(payload, manualMode) {
    const api = _api();
    if (!api || !editorState.activeSectionKey) {
      _notify("error", "No Section", "Select a class section first.");
      return;
    }
    const dateInput = document.getElementById("attSessionDateInput");
    const statusSel = document.getElementById("attQrMarkStatus");
    const isoDate = dateInput && dateInput.value ? dateInput.value : _todayIso();
    const markStatus = statusSel && statusSel.value ? statusSel.value : "P";

    try {
      const res = await api.record_attendance_qr_scan(
        editorState.activeSectionKey,
        payload,
        isoDate,
        markStatus,
        Boolean(manualMode)
      );
      const feedback = document.getElementById("attQrLastResult");
      if (res && res.ok) {
        const dupTag = res.duplicate ? " (Already Recorded)" : "";
        if (feedback) {
          feedback.textContent = `✓ ${res.student_name} (${res.raw_student_id}) → ${res.status}${dupTag}`;
          feedback.className = "att-qr-feedback att-qr-ok";
        }
        await loadActiveAttendanceLedger();
      } else {
        const msg = (res && res.error) || "Scan rejected.";
        if (feedback) {
          feedback.textContent = `✕ ${msg}`;
          feedback.className = "att-qr-feedback att-qr-err";
        }
        _notify("error", "QR Scan Rejected", msg);
      }
    } catch (err) {
      _notify("error", "QR Scan Error", String(err));
    }
  }

  // ── Sheet Synchronization (Local CSV/XLSX/DOCX & Remote HTTPS Sheet) ──────
  async function syncAttendanceFromLocalSheet() {
    const api = _api();
    if (!api || !editorState.activeSectionKey) {
      _notify("error", "No Section", "Select a class section first.");
      return;
    }
    const dateInput = document.getElementById("attSessionDateInput");
    const defaultDate = dateInput && dateInput.value ? dateInput.value : _todayIso();
    try {
      const res = await api.sync_attendance_from_sheet_dialog(editorState.activeSectionKey, defaultDate);
      if (!res || res.cancelled) return;
      if (res.ok) {
        _notify("success", "Sheet Synchronized", `Updated ${res.updated} attendance record(s) from sheet (${res.mode || "file"}).`);
        await loadActiveAttendanceLedger();
      } else {
        _notify("error", "Sync Failed", res.error || "Could not parse sheet.");
      }
    } catch (err) {
      _notify("error", "Sync Failed", String(err));
    }
  }

  async function syncAttendanceFromRemoteUrl() {
    const api = _api();
    if (!api || !editorState.activeSectionKey) {
      _notify("error", "No Section", "Select a class section first.");
      return;
    }
    if (editorState.inFlightRemoteSync) {
      return; // prevent duplicate concurrent remote sheet syncs
    }
    const urlInput = document.getElementById("attRemoteSyncUrl");
    const pinInput = document.getElementById("attCssoPinInput");
    const unseenCb = document.getElementById("attMarkUnseenAbsent");
    const url = urlInput ? urlInput.value.trim() : "";
    if (!url) {
      _notify("info", "Sheet URL Needed", "Paste your Apps Script /exec URL or published Google Sheet CSV URL.");
      return;
    }
    const dateInput = document.getElementById("attSessionDateInput");
    const defaultDate = dateInput && dateInput.value ? dateInput.value : _todayIso();

    const isAppsScriptExec = /^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/i.test(url);
    editorState.inFlightRemoteSync = true;
    try {
      if (isAppsScriptExec) {
        const pin = pinInput ? pinInput.value.trim() : "";
        if (!pin) {
          _notify("info", "USHER_PIN Needed", "Enter your Google Sheet USHER_PIN to fetch scans from the /exec Web App.");
          if (pinInput) pinInput.focus();
          return;
        }
        const res = await api.sync_attendance_from_csso_sheet(
          editorState.activeSectionKey,
          url,
          pin,
          defaultDate,
          Boolean(unseenCb && unseenCb.checked)
        );
        if (res && res.ok) {
          const msg = `Synced ${res.scanned_matched} Present (kept ${res.preserved_overrides || 0} overrides, marked ${res.marked_absent || 0} Absent).`;
          _notify("success", "Google Sheet Synced", msg);
          await loadActiveAttendanceLedger();
        } else {
          _notify("error", "Google Sheet Sync Failed", (res && res.error) || "Could not fetch snapshot.");
        }
        return;
      }

      const res = await api.sync_attendance_from_remote_url(editorState.activeSectionKey, url, defaultDate);
      if (res && res.ok) {
        _notify("success", "Remote Sheet Synced", `Synchronized ${res.updated} attendance record(s).`);
        await loadActiveAttendanceLedger();
      } else {
        _notify("error", "Remote Sync Failed", (res && res.error) || "Could not sync from URL.");
      }
    } catch (err) {
      _notify("error", "Remote Sync Failed", String(err));
    } finally {
      editorState.inFlightRemoteSync = false;
    }
  }

  function toggleInstructorSetupPanel() {
    const panel = document.getElementById("attInstructorSetupPanel");
    if (!panel) return;
    panel.classList.toggle("d-none");
  }

  async function refreshInstructorPortalLinks() {
    const api = _api();
    if (!api) return;
    const urlInput = document.getElementById("attRemoteSyncUrl");
    const baseInput = document.getElementById("attPortalBaseUrl");
    const execUrl = urlInput ? urlInput.value.trim() : "";
    const portalBase = baseInput ? baseInput.value.trim() : "";
    if (!execUrl) {
      _notify("info", "Apps Script URL Needed", "Paste your deployed Google Apps Script /exec URL first.");
      return;
    }
    try {
      const res = await api.get_instructor_portal_links(execUrl, portalBase || null);
      if (!res || !res.ok) {
        _notify("error", "Invalid URL", (res && res.error) || "Could not build shareable links.");
        return;
      }
      const box = document.getElementById("attGeneratedLinksBox");
      const passOut = document.getElementById("attStudentPassLinkOut");
      const scanOut = document.getElementById("attPhoneScannerLinkOut");
      if (passOut) passOut.value = res.student_pass_url || "";
      if (scanOut) scanOut.value = res.scanner_url || "";
      if (box) box.classList.remove("d-none");
      _notify("success", "Links Ready", "Shareable Student Pass and Phone Scanner links generated.");
    } catch (err) {
      _notify("error", "Link Generation Failed", String(err));
    }
  }

  async function exportAttendanceRosterCsv() {
    const api = _api();
    if (!api || !editorState.activeSectionKey) {
      _notify("error", "No Section", "Select a class section first.");
      return;
    }
    try {
      const res = await api.export_attendance_roster_csv(editorState.activeSectionKey);
      if (!res || res.cancelled) return;
      if (res.ok) {
        _notify("success", "Roster Exported", `Exported ${res.count} student(s) to ${res.output_path}`);
      } else {
        _notify("error", "Roster Export Failed", res.error || "Could not export roster CSV.");
      }
    } catch (err) {
      _notify("error", "Roster Export Failed", String(err));
    }
  }

  async function copyTextField(elementId, label) {
    const el = document.getElementById(elementId);
    if (!el || !el.value) return;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(el.value);
      } else {
        el.select();
        document.execCommand("copy");
      }
      _notify("success", "Copied", `${label} copied to clipboard.`);
    } catch (err) {
      _notify("error", "Copy Failed", String(err));
    }
  }

  async function exportFilledAttendanceDocx() {
    const api = _api();
    if (!api || !editorState.activeSectionKey) {
      _notify("error", "No Section", "Select a class section first.");
      return;
    }
    try {
      const res = await api.export_filled_attendance_docx(editorState.activeSectionKey);
      if (!res || res.cancelled) return;
      if (res.ok) {
        _notify("success", "Exported Attendance .docx", `Saved filled attendance sheet to ${res.output_path}`);
      } else {
        _notify("error", "Export Failed", res.error || "Could not generate filled .docx.");
      }
    } catch (err) {
      _notify("error", "Export Failed", String(err));
    }
  }

  async function showSectionQrPassTokens() {
    const api = _api();
    if (!api || !editorState.activeSectionKey) return;
    try {
      const res = await api.get_section_qr_passes(editorState.activeSectionKey);
      if (!res || !res.ok) {
        _notify("error", "QR Passes Failed", (res && res.error) || "Could not generate passes.");
        return;
      }
      const listEl = document.getElementById("attQrPassList");
      if (!listEl) return;
      listEl.classList.remove("d-none");
      listEl.innerHTML = `
        <div class="att-qr-pass-header">
          <strong>Signed v2 QR Pass Payloads (${res.passes.length} students — Event ID: ${_escapeHtml(res.event_id)})</strong>
          <button type="button" class="btn-secondary btn-sm" onclick="document.getElementById('attQrPassList').classList.add('d-none')">Hide</button>
        </div>
        <div class="att-qr-pass-rows">
          ${res.passes
            .map(
              (p) =>
                `<div class="att-qr-pass-item"><span>${_escapeHtml(p.student_name)} (${_escapeHtml(p.raw_student_id)})</span><code>${_escapeHtml(p.token)}</code></div>`
            )
            .join("")}
        </div>
      `;
    } catch (err) {
      _notify("error", "QR Passes Failed", String(err));
    }
  }

  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape") {
      const backdrop = document.getElementById("modalAttendanceEditorBackdrop");
      if (backdrop && !backdrop.classList.contains("d-none")) {
        closeAttendanceEditorModal();
      }
    }
  });

  // Expose handlers globally for inline UI bindings
  window.openAttendanceEditorModal = openAttendanceEditorModal;
  window.closeAttendanceEditorModal = closeAttendanceEditorModal;
  window.syncDetectedClassesToLedger = syncDetectedClassesToLedger;
  window.refreshAttendanceSections = refreshAttendanceSections;
  window.onAttendanceSectionChange = onAttendanceSectionChange;
  window.addAttendanceDateColumn = addAttendanceDateColumn;
  window.onAttendanceSearchInput = onAttendanceSearchInput;
  window.cycleAttendanceCell = cycleAttendanceCell;
  window.bulkMarkCurrentSession = bulkMarkCurrentSession;
  window.toggleAttendanceQrPanel = toggleAttendanceQrPanel;
  window.startAttendanceQrCamera = startAttendanceQrCamera;
  window.stopAttendanceQrCamera = stopAttendanceQrCamera;
  window.submitAttendanceQrInput = submitAttendanceQrInput;
  window.syncAttendanceFromLocalSheet = syncAttendanceFromLocalSheet;
  window.syncAttendanceFromRemoteUrl = syncAttendanceFromRemoteUrl;
  window.toggleInstructorSetupPanel = toggleInstructorSetupPanel;
  window.refreshInstructorPortalLinks = refreshInstructorPortalLinks;
  window.exportAttendanceRosterCsv = exportAttendanceRosterCsv;
  window.copyTextField = copyTextField;
  window.exportFilledAttendanceDocx = exportFilledAttendanceDocx;
  window.showSectionQrPassTokens = showSectionQrPassTokens;
})();
