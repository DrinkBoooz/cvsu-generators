/**
 * docs/js/admin.js
 * Instructor Admin Console: Overview + clickable Section Drill-Down Roster,
 * Chunked Folder Importer with pre-import confirmation & retry, Safe .docx Stamper,
 * Term Rollover, Class Dates (single + bulk month toggle), Student Lookup/Reset,
 * Feedback Triage (auto-unread + filters + bulk review), Portal Settings Editor,
 * Audit Log Viewer, and Admin Passcode Rotation.
 */
(function (global) {
  'use strict';

  var Api = global.PortalApi;
  var esc = Api.esc;

  var feedbackItems = [];
  var feedbackFilter = 'ALL';
  var feedbackCategory = 'ALL';
  var feedbackOffset = 0;
  var feedbackLimit = 10;
  var feedbackFilteredCount = 0;
  var feedbackHasMore = false;
  var feedbackUnreadCounts = { ALL: 0, INQUIRY: 0, FEEDBACK: 0 };
  var replyGradeContext = null;
  var replyLookupSeq = 0;
  var rosterStudents = [];
  var rosterSection = '';
  var rosterFilter = 'ALL';
  var rosterSearch = '';
  var attendanceRows = [];
  var sessionTimerId = null;
  var inspectSigQuery = '';
  var feedbackLoadedOnce = false;
  var auditLoadedOnce = false;
  var auditEntriesCache = [];
  var auditOffset = 0;
  var pendingMarkStampedIds = [];

  function setAdmStatus(id, msg, isError) {
    var el = document.getElementById(id);
    if (!el) return;
    el.textContent = msg || '';
    el.classList.remove('text-success', 'text-error', 'opacity-85');
    if (!msg) el.classList.add('opacity-85');
    else el.classList.add(isError ? 'text-error' : 'text-success');
  }

  function scrollElIntoView(el, block) {
    if (!el || typeof el.scrollIntoView !== 'function') return;
    var behavior = (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) ? 'auto' : 'smooth';
    el.scrollIntoView({ behavior: behavior, block: block || 'center' });
  }

  function switchAdminSubTab(tabKey) {
    var keys = ['overview', 'importStamp', 'studentsDates', 'inquiriesFeedback', 'settingsLogs'];
    if (keys.indexOf(tabKey) < 0) tabKey = 'overview';
    keys.forEach(function (k) {
      var panel = document.getElementById('admPanel_' + k);
      var btn = document.getElementById('admTab_' + k);
      var act = k === tabKey;
      if (panel) panel.classList.toggle('hidden', !act);
      if (btn) {
        btn.classList.toggle('btn-neutral', act);
        btn.classList.toggle('portal-btn', !act);
        btn.setAttribute('aria-selected', act ? 'true' : 'false');
        btn.setAttribute('tabindex', act ? '0' : '-1');
      }
    });
    if (tabKey === 'inquiriesFeedback' && Api.state.adminToken) {
      if (!feedbackLoadedOnce) { feedbackLoadedOnce = true; loadAdminFeedback(false); }
    }
    if (tabKey === 'settingsLogs' && Api.state.adminToken) {
      if (!auditLoadedOnce) { auditLoadedOnce = true; loadAdminAuditLog(); }
    }
  }

  function confirmAction(title, message) {
    return new Promise(function (resolve) {
      var dlg = document.getElementById('confirmActionModal');
      var tEl = document.getElementById('confirmActionTitle');
      var mEl = document.getElementById('confirmActionMessage');
      var okBtn = document.getElementById('confirmActionOkBtn');
      var cancelBtn = document.getElementById('confirmActionCancelBtn');
      if (!dlg || !okBtn || !cancelBtn) {
        resolve(window.confirm(title + '\n\n' + message));
        return;
      }
      tEl.textContent = title;
      mEl.textContent = message;
      var settled = false;
      function cleanup(val) {
        if (settled) return;
        settled = true;
        okBtn.removeEventListener('click', onOk);
        cancelBtn.removeEventListener('click', onCancel);
        dlg.removeEventListener('cancel', onCancel);
        dlg.removeEventListener('close', onCancel);
        if (dlg.open) dlg.close();
        resolve(val);
      }
      function onOk() { cleanup(true); }
      function onCancel() { cleanup(false); }
      okBtn.addEventListener('click', onOk);
      cancelBtn.addEventListener('click', onCancel);
      dlg.addEventListener('cancel', onCancel);
      dlg.addEventListener('close', onCancel);
      dlg.showModal();
      cancelBtn.focus();
    });
  }

  var adminLastActivityMs = Date.now();
  var ADMIN_IDLE_MS = 15 * 60 * 1000;
  if (typeof window !== 'undefined') {
    ['pointerdown', 'keydown'].forEach(function (evName) {
      window.addEventListener(evName, function () { adminLastActivityMs = Date.now(); }, { passive: true });
    });
  }

  function startSessionCountdown() {
    if (sessionTimerId) clearInterval(sessionTimerId);
    adminLastActivityMs = Date.now();
    var badge = document.getElementById('adminSessionTimer');
    var banner = document.getElementById('adminExpiryBanner');
    var bannerTxt = document.getElementById('adminExpiryBannerText');
    function tick() {
      if (!badge || !Api.state.adminToken || !Api.state.adminExp) {
        if (badge) badge.classList.add('hidden');
        if (banner) banner.classList.add('hidden');
        return;
      }
      var remMs = Api.state.adminExp - Date.now();
      var idleExpired = (Date.now() - adminLastActivityMs) >= ADMIN_IDLE_MS;
      if (remMs <= 0 || idleExpired) {
        clearInterval(sessionTimerId);
        logoutAdmin();
        Api.showGlobalAlert(
          idleExpired
            ? 'Admin console locked automatically after 15 minutes of inactivity.'
            : 'Your admin session expired and was locked for security.',
          'warning'
        );
        return;
      }
      var mins = Math.ceil(remMs / 60000);
      badge.textContent = 'Session: ' + mins + 'm left';
      badge.className = 'badge font-mono text-xs ' + (mins <= 5 ? 'badge-warning badge-soft' : 'badge-info badge-soft');
      badge.classList.remove('hidden');
      if (banner) {
        if (mins <= 5) {
          banner.classList.remove('hidden');
          if (bannerTxt) bannerTxt.textContent = 'Admin session expires in ' + mins + ' minute' + (mins === 1 ? '' : 's') + '. Re-unlock now to avoid losing unsaved work.';
        } else {
          banner.classList.add('hidden');
        }
      }
    }
    tick();
    sessionTimerId = setInterval(tick, 30000);
  }

  function openAdminLoginModal() {
    Api.setInlineBox('adminLoginErr', '');
    var input = document.getElementById('adminPasscodeInput');
    if (input) input.value = '';
    var dlg = document.getElementById('adminLoginModal');
    if (dlg && typeof dlg.showModal === 'function') dlg.showModal();
    if (input && typeof input.focus === 'function') input.focus();
  }

  async function submitAdminLogin(e) {
    e.preventDefault();
    Api.setInlineBox('adminLoginErr', '');
    var passcode = (document.getElementById('adminPasscodeInput').value || '').trim();
    if (passcode.length < 12) {
      Api.setInlineBox('adminLoginErr', 'Admin passcode must be at least 12 characters.');
      return;
    }
    var btn = document.getElementById('submitAdminLoginBtn');
    await Api.withLoading(btn, 'Unlocking...', async function () {
      try {
        var res = await Api.apiPost({
          action: 'adminLogin',
          passcode: passcode,
          clientNonce: Api.getFeedbackClientNonce()
        });
        if (!res.ok) {
          Api.setInlineBox('adminLoginErr', res.error || 'Invalid admin passcode.');
          return;
        }
        Api.state.adminToken = res.token;
        Api.state.adminExp = Number(res.exp) || (Date.now() + 60 * 60 * 1000);
        try {
          sessionStorage.setItem(Api.storagePrefix + 'adminToken', res.token);
          sessionStorage.setItem(Api.storagePrefix + 'adminExp', String(Api.state.adminExp));
        } catch (err) {}
        document.getElementById('adminPasscodeInput').value = '';
        var dlg = document.getElementById('adminLoginModal');
        if (dlg && dlg.open) dlg.close();
        document.getElementById('tabAdmin').classList.remove('hidden');
        renderAdminOverview(res);
        startSessionCountdown();
        if (global.PortalApp) {
          if (typeof global.PortalApp.syncMainTabBarVisibility === 'function') {
            global.PortalApp.syncMainTabBarVisibility();
          }
          global.PortalApp.switchView('admin');
        }
      } catch (err) {
        Api.setInlineBox('adminLoginErr', 'Connection error while unlocking Admin Console.');
      }
    });
  }

  async function logoutAdmin() {
    var tok = Api.state.adminToken;
    Api.state.adminToken = '';
    Api.state.adminExp = 0;
    Api.state.lastAdminOverview = null;
    feedbackItems = [];
    rosterStudents = [];
    attendanceRows = [];
    rosterSearch = '';
    inspectSigQuery = '';
    feedbackLoadedOnce = false;
    auditLoadedOnce = false;
    auditEntriesCache = [];
    auditOffset = 0;
    pendingMarkStampedIds = [];
    if (sessionTimerId) clearInterval(sessionTimerId);
    Api.showGlobalAlert('', 'info');
    try {
      sessionStorage.removeItem(Api.storagePrefix + 'adminToken');
      sessionStorage.removeItem(Api.storagePrefix + 'adminExp');
    } catch (err) {}

    if (tok) {
      Api.apiPost({ action: 'adminLogout', adminToken: tok }).catch(function () {});
    }

    // Clear sensitive/cached admin DOM & modals completely for shared-PC privacy
    ['adminSectionsBody', 'adminDistList', 'admAttList', 'admFeedbackList', 'admAuditLogBody', 'rosterModalBody'].forEach(function (id) {
      var el = document.getElementById(id);
      if (el) el.innerHTML = '';
    });
    var sigImg = document.getElementById('sigInspectImg');
    if (sigImg) { sigImg.removeAttribute('src'); sigImg.classList.add('hidden'); }
    ['admImportStatus', 'admStampStatus', 'admResetStatus', 'admResetStudentStatus', 'admSettingsStatus', 'admPasscodeStatus', 'admUpsertStuStatus', 'admUpdateGradeStatus', 'sigInspectStatus'].forEach(function (id) {
      var el = document.getElementById(id);
      if (el) el.textContent = '';
    });
    [
      'admImportFolder', 'admStampFolder', 'admConfirmTerm', 'admNewTerm', 'admResetStudentQuery',
      'admCurPasscode', 'admNewPasscode', 'admConfirmPasscode', 'rosterSearchInput',
      'admAttReason', 'admAuditActionFilter',
      'admSetCourseTitle', 'admSetTermLabel', 'admSetAllowedDomain', 'admSetAdminEmail', 'admSetPortalNotice', 'admSetVerifyCode',
      'admStuSn', 'admStuSec', 'admStuLast', 'admGrSn', 'admGrCourse', 'admGrLec', 'admGrLab',
      'admGrMid', 'admGrFin', 'admGrFinal', 'admGrTrans', 'admGrRem'
    ].forEach(function (id) {
      var el = document.getElementById(id);
      if (el) el.value = '';
    });
    var retryStampBtn = document.getElementById('admRetryMarkStampedBtn');
    if (retryStampBtn) retryStampBtn.classList.add('hidden');
    var trashBanner = document.getElementById('admTrashQueueBanner');
    if (trashBanner) trashBanner.classList.add('hidden');
    loadedGradeContext = null;
    var bdWrap = document.getElementById('admBreakdownWrap');
    var bdGrid = document.getElementById('admBreakdownGrid');
    var copyBdBtn = document.getElementById('admCopyBreakdownBtn');
    if (bdWrap) bdWrap.classList.add('hidden');
    if (bdGrid) bdGrid.innerHTML = '';
    if (copyBdBtn) copyBdBtn.disabled = true;

    switchAdminSubTab('overview');

    var timerBadge = document.getElementById('adminSessionTimer');
    if (timerBadge) timerBadge.classList.add('hidden');
    var expiryBanner = document.getElementById('adminExpiryBanner');
    if (expiryBanner) expiryBanner.classList.add('hidden');
    document.getElementById('tabAdmin').classList.add('hidden');

    // Never route to a hidden 'public' board when in private mode, disabled, or offline
    var meta = Api.state.publicData && Api.state.publicData.meta;
    var showPublic = Boolean(meta && meta.publishEnabled && meta.publicBoardMode && meta.publicBoardMode !== 'private');
    if (global.PortalApp) {
      if (typeof global.PortalApp.syncMainTabBarVisibility === 'function') {
        global.PortalApp.syncMainTabBarVisibility();
      }
      global.PortalApp.switchView(showPublic ? 'public' : 'grades');
    }
  }

  function updateFeedbackUnreadBadge(unreadCount) {
    var n = Number(unreadCount) || 0;
    ['admFeedbackUnread', 'admTabFeedbackBadge'].forEach(function (id) {
      var badge = document.getElementById(id);
      if (!badge) return;
      if (n > 0) {
        badge.textContent = id === 'admTabFeedbackBadge' ? String(n) : (n + ' new');
        badge.classList.remove('hidden');
      } else {
        badge.classList.add('hidden');
      }
    });
  }

  function populateSettingsForm(s) {
    if (!s) return;
    var map = {
      admSetCourseTitle: s.courseTitle || '',
      admSetTermLabel: s.termLabel || '',
      admSetEventTheme: s.eventTheme || 'auto',
      admSetBoardMode: s.publicBoardMode || 'private',
      admSetFeedbackAccess: s.feedbackAccessMode || 'public',
      admSetAllowedDomain: s.allowedEmailDomain || '',
      admSetAdminEmail: s.adminEmail || '',
      admSetPortalNotice: s.portalNotice || '',
      admSetVerifyCode: s.portalVerifyCode || ''
    };
    Object.keys(map).forEach(function (id) {
      var el = document.getElementById(id);
      if (el) el.value = map[id];
    });
    var cbReqSig = document.getElementById('admSetReqSig');
    var cbOtp = document.getElementById('admSetReqOtp');
    if (cbReqSig) cbReqSig.checked = Boolean(s.requireSignatureBeforeGrades);
    if (cbOtp) cbOtp.checked = Boolean(s.requireEmailOtpOnSignup);
  }

  function renderAdminOverview(data) {
    Api.state.lastAdminOverview = data;
    var t = data.totals || {};
    document.getElementById('admTotal').textContent = String(Number(t.totalStudents) || 0);
    document.getElementById('admActivated').textContent = String(Number(t.activatedStudents) || 0);
    document.getElementById('admSigned').textContent = String(Number(t.signedStudents) || 0);
    document.getElementById('admApproved').textContent = String(Number(t.approvedCells) || 0);
    document.getElementById('admStamped').textContent = String(Number(t.stampedCells) || 0);

    var quotaBadge = document.getElementById('adminQuotaBadge');
    if (quotaBadge) {
      quotaBadge.textContent = 'Email Quota: ' + (data.mailQuotaRemaining !== null && data.mailQuotaRemaining !== undefined ? data.mailQuotaRemaining : '--');
    }

    if (data.unreadFeedback !== undefined) {
      updateFeedbackUnreadBadge(data.unreadFeedback);
    }
    if (data.settings) {
      populateSettingsForm(data.settings);
    }
    if (Array.isArray(data.capacityWarnings) && data.capacityWarnings.length) {
      Api.showGlobalAlert('Sheet capacity notice: ' + data.capacityWarnings.join(' '), 'warning');
    }
    var trashBanner = document.getElementById('admTrashQueueBanner');
    var trashText = document.getElementById('admTrashQueueText');
    var pendingTrash = Number(data.pendingTrashCount) || 0;
    if (trashBanner) trashBanner.classList.toggle('hidden', pendingTrash <= 0);
    if (trashText && pendingTrash > 0) {
      trashText.textContent = pendingTrash + ' old signature file(s) remain queued for Drive disposal.';
    }

    Api.renderDistributionBars(document.getElementById('adminDistList'), data.distribution, t.totalStudents);

    var sections = Array.isArray(data.sections) ? data.sections : [];
    var tbody = document.getElementById('adminSectionsBody');
    if (!sections.length) {
      tbody.innerHTML = '<tr><td colspan="7" class="text-center opacity-70 py-4">No sections imported yet.</td></tr>';
    } else {
      tbody.innerHTML = sections.map(function (s) {
        return '<tr class="hover">' +
          '<td class="font-bold">' + esc(s.section) + '</td>' +
          '<td>' + (Number(s.totalStudents) || 0) + '</td>' +
          '<td class="text-info">' + (Number(s.activatedStudents) || 0) + '</td>' +
          '<td class="text-success">' + (Number(s.signedStudents) || 0) + '</td>' +
          '<td class="text-warning">' + (Number(s.approvedCells) || 0) + '</td>' +
          '<td class="text-success">' + (Number(s.stampedCells) || 0) + '</td>' +
          '<td class="text-right"><button type="button" class="btn btn-xs portal-btn" data-roster-sec="' + esc(s.section) + '" aria-label="Inspect roster for ' + esc(s.section) + '">Inspect</button></td>' +
        '</tr>';
      }).join('');
    }

    // Populate section dropdowns for Stamping & Class Dates
    var stampSel = document.getElementById('admStampSection');
    var attSel = document.getElementById('admAttSection');
    if (stampSel) {
      var prevS = stampSel.value;
      stampSel.innerHTML = '<option value="">All Sections (auto-chunked)</option>' +
        sections.map(function (s) { return '<option value="' + esc(s.section) + '">' + esc(s.section) + '</option>'; }).join('');
      if (prevS) stampSel.value = prevS;
    }
    if (attSel) {
      var prevA = attSel.value;
      attSel.innerHTML = '<option value="">Select section...</option>' +
        sections.map(function (s) { return '<option value="' + esc(s.section) + '">' + esc(s.section) + '</option>'; }).join('');
      if (prevA) attSel.value = prevA;
    }
  }

  async function refreshAdminOverview() {
    if (!Api.state.adminToken) return;
    var btn = document.getElementById('admRefreshOverviewBtn');
    await Api.withLoading(btn, 'Refreshing...', async function () {
      try {
        var res = await Api.apiPost({ action: 'adminOverview', adminToken: Api.state.adminToken });
        if (!res.ok) {
          Api.showGlobalAlert(res.error || 'Admin session expired. Please unlock again.', 'warning');
          await logoutAdmin();
          openAdminLoginModal();
          return;
        }
        renderAdminOverview(res);
      } catch (err) {
        Api.showGlobalAlert('Unable to refresh Admin overview. Check your connection.', 'error');
      }
    });
  }

  function exportAdminProgressCsv() {
    var data = Api.state.lastAdminOverview;
    if (!data || !Array.isArray(data.sections) || !data.sections.length) {
      Api.showGlobalAlert('No section data available to export.', 'warning');
      return;
    }
    var lines = [Api.formatCsvRow(['Section', 'Total Students', 'Activated', 'Saved Signatures', 'Pending Stamp', 'Stamped'])];
    data.sections.forEach(function (s) {
      lines.push(Api.formatCsvRow([s.section, s.totalStudents, s.activatedStudents, s.signedStudents, s.approvedCells, s.stampedCells]));
    });
    var blob = new Blob([lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    Api.downloadBlob(blob, 'section_progress_summary.csv');
  }

  // --- Section Drill-Down & Unsigned Student Roster ---
  async function openSectionRosterModal(sec) {
    rosterSection = sec;
    rosterFilter = 'ALL';
    rosterSearch = '';
    var searchEl = document.getElementById('rosterSearchInput');
    if (searchEl) searchEl.value = '';
    var titleEl = document.getElementById('rosterModalTitle');
    var bodyEl = document.getElementById('rosterModalBody');
    var summaryEl = document.getElementById('rosterModalSummary');
    if (titleEl) titleEl.textContent = 'Section Roster: ' + sec;
    if (bodyEl) bodyEl.innerHTML = '<tr><td colspan="8" class="text-center font-mono text-xs py-6"><span class="loading loading-spinner loading-xs mr-1"></span>Loading roster...</td></tr>';
    if (summaryEl) summaryEl.textContent = '';

    var dlg = document.getElementById('sectionRosterModal');
    if (dlg && typeof dlg.showModal === 'function' && !dlg.open) dlg.showModal();

    try {
      var res = await Api.apiPost({ action: 'adminListSectionStudents', adminToken: Api.state.adminToken, section: sec });
      if (!res.ok) {
        bodyEl.innerHTML = '<tr><td colspan="8" class="text-center text-error font-mono text-xs py-6">' + esc(res.error || 'Could not load roster.') + '</td></tr>';
        return;
      }
      rosterStudents = Array.isArray(res.students) ? res.students : [];
      renderRosterTable();
    } catch (err) {
      bodyEl.innerHTML = '<tr><td colspan="8" class="text-center text-error font-mono text-xs py-6">Connection error loading roster.</td></tr>';
    }
  }

  function getFilteredRoster() {
    var q = rosterSearch.toUpperCase();
    return rosterStudents.filter(function (st) {
      if (q && String(st.aliasCode || '').toUpperCase().indexOf(q) < 0 && String(st.maskedEmail || '').toUpperCase().indexOf(q) < 0) {
        return false;
      }
      if (rosterFilter === 'UNCLAIMED') return st.status === 'UNCLAIMED';
      if (rosterFilter === 'NO_SIG') return !st.hasSignature;
      if (rosterFilter === 'UNSIGNED') return (Number(st.approvedCells) + Number(st.stampedCells)) === 0;
      if (rosterFilter === 'COMPLETED') return st.hasSignature && (Number(st.approvedCells) + Number(st.stampedCells)) > 0;
      return true;
    });
  }

  function renderRosterTable() {
    var bodyEl = document.getElementById('rosterModalBody');
    var summaryEl = document.getElementById('rosterModalSummary');
    var list = getFilteredRoster();
    if (summaryEl) summaryEl.textContent = 'Showing ' + list.length + ' of ' + rosterStudents.length + ' student(s)';

    document.querySelectorAll('#rosterFilterBar button[data-rfilter]').forEach(function (b) {
      var act = b.getAttribute('data-rfilter') === rosterFilter;
      b.classList.toggle('btn-neutral', act);
      b.classList.toggle('portal-btn', !act);
      b.setAttribute('aria-pressed', act ? 'true' : 'false');
    });

    if (!list.length) {
      bodyEl.innerHTML = '<tr><td colspan="8" class="text-center font-mono text-xs opacity-70 py-6">No students match this filter.</td></tr>';
      updateRosterBulkBar();
      return;
    }
    var selAll = document.getElementById('rosterSelectAllCb');
    if (selAll) selAll.checked = false;
    bodyEl.innerHTML = list.map(function (st) {
      var stCls = st.status === 'ACTIVE' ? 'badge-success badge-soft' : (st.status === 'DISABLED' ? 'badge-error badge-soft' : 'badge-warning badge-soft');
      var codeEsc = esc(st.aliasCode || '');
      var sigBtn = st.hasSignature
        ? '<button type="button" class="btn btn-xs portal-btn" data-preview-sig="' + codeEsc + '" aria-label="Preview signature for ' + codeEsc + '">Sig</button>'
        : '';
      var resetBtn = '<button type="button" class="btn btn-xs portal-btn font-mono" data-roster-reset="' + codeEsc + '" title="Open Student Reset for ' + codeEsc + '">Reset</button>';
      var gradeBtn = '<button type="button" class="btn btn-xs portal-btn font-mono" data-roster-grade="' + codeEsc + '" title="Edit Grade for ' + codeEsc + '">Grade</button>';
      return '<tr class="font-mono text-xs">' +
        '<td><input type="checkbox" class="roster-row-cb checkbox checkbox-xs" value="' + codeEsc + '" aria-label="Select ' + codeEsc + '" /></td>' +
        '<td class="font-bold">' + esc(st.aliasCode || '--') + '</td>' +
        '<td>' + esc(st.maskedEmail || '--') + '</td>' +
        '<td><span class="badge badge-xs ' + stCls + '">' + esc(st.status) + '</span></td>' +
        '<td>' + (st.hasSignature ? '<span class="text-success font-bold">Yes</span>' : '<span class="text-warning">No</span>') + '</td>' +
        '<td>' + (Number(st.approvedCells) || 0) + ' / ' + (Number(st.stampedCells) || 0) + '</td>' +
        '<td>' + esc(st.transmuted || '--') + '</td>' +
        '<td class="text-right whitespace-nowrap"><div class="inline-flex items-center gap-1">' + sigBtn + resetBtn + gradeBtn + '</div></td>' +
      '</tr>';
    }).join('');
    updateRosterBulkBar();
  }

  function getSelectedRosterCodes() {
    return Array.from(document.querySelectorAll('#rosterModalBody .roster-row-cb:checked')).map(function (cb) {
      return String(cb.value || '').trim();
    }).filter(Boolean);
  }

  function updateRosterBulkBar() {
    var codes = getSelectedRosterCodes();
    var bar = document.getElementById('rosterBulkBar');
    var cnt = document.getElementById('rosterBulkCount');
    if (cnt) cnt.textContent = codes.length + ' selected';
    if (bar) bar.classList.toggle('hidden', codes.length === 0);
  }

  async function runBulkRosterStatus(targetStatus, btnId) {
    var codes = getSelectedRosterCodes();
    if (!codes.length) return;
    var label = targetStatus === 'UNCLAIMED' ? 'Reset PIN & Unclaim' : (targetStatus === 'DISABLED' ? 'Disable' : 'Enable');
    var ok = await confirmAction('Bulk ' + label, label + ' ' + codes.length + ' selected student(s) in ' + (rosterSection || 'this section') + '?');
    if (!ok) return;
    var btn = document.getElementById(btnId);
    await Api.withLoading(btn, 'Updating...', async function () {
      try {
        var res = await Api.apiPost({
          action: 'adminBulkUpdateStudents',
          adminToken: Api.state.adminToken,
          queries: codes,
          status: targetStatus
        });
        await openSectionRosterModal(rosterSection);
        await refreshAdminOverview();
        var sumEl = document.getElementById('rosterModalSummary');
        if (sumEl) {
          var skipNote = (res && res.skippedNoPin) ? (' (' + res.skippedNoPin + ' skipped: no PIN yet)') : '';
          sumEl.textContent += (res && res.ok)
            ? (' · Updated ' + (res.updatedCount || 0) + '/' + codes.length + ' student(s)' + skipNote + '.')
            : (' · ' + ((res && res.error) || 'Bulk update failed.'));
        }
      } catch (err) {
        var sumElErr = document.getElementById('rosterModalSummary');
        if (sumElErr) sumElErr.textContent += ' · Connection error during bulk update.';
      }
    });
  }

  async function drainDriveTrashQueue() {
    var btn = document.getElementById('admDrainTrashBtn');
    await Api.withLoading(btn, 'Cleaning up...', async function () {
      try {
        var res = await Api.apiPost({ action: 'adminDrainTrashQueue', adminToken: Api.state.adminToken });
        if (!res || !res.ok) {
          setAdmStatus('admResetStatus', (res && res.error) || 'Could not clean up queued Drive files.', true);
          return;
        }
        setAdmStatus('admResetStatus', 'Disposed ' + (res.trashed || 0) + ' old signature file(s). Remaining in queue: ' + (res.remaining || 0) + '.', false);
        await refreshAdminOverview();
      } catch (err) {
        setAdmStatus('admResetStatus', 'Connection error cleaning up Drive files.', true);
      }
    });
  }

  function copyUnsignedReminderTemplate() {
    var list = getFilteredRoster();
    var meta = Api.state.publicData && Api.state.publicData.meta;
    var course = (meta && meta.courseTitle) || 'CvSU Grade Consultation Portal';
    var url = window.location.origin + window.location.pathname + (Api.isCustomTenant ? '?id=' + encodeURIComponent(Api.deploymentId) : '');
    var msg = 'Reminder (' + (rosterSection || 'Class') + ' - ' + course + '):\n' +
      'There are currently ' + list.length + ' student(s) in this list who still need to complete portal sign-up or CEIT form signing.\n' +
      'Please open ' + url + ', sign in with your Student Number and 6-digit PIN, save your signature, and click Save & Sign All to unlock your grade breakdown.';
    var btn = document.getElementById('rosterCopyReminderBtn');
    function markCopied() {
      if (btn) { btn.textContent = 'Copied Reminder!'; setTimeout(function () { btn.textContent = 'Copy Reminder'; }, 2000); }
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(msg).then(markCopied).catch(function () {
        var ta = document.createElement('textarea');
        ta.value = msg;
        ta.className = 'fixed opacity-0 pointer-events-none';
        document.body.appendChild(ta);
        ta.select();
        try { document.execCommand('copy'); markCopied(); } catch (e) {}
        document.body.removeChild(ta);
      });
    } else {
      var ta2 = document.createElement('textarea');
      ta2.value = msg;
      ta2.className = 'fixed opacity-0 pointer-events-none';
      document.body.appendChild(ta2);
      ta2.select();
      try { document.execCommand('copy'); markCopied(); } catch (e) {}
      document.body.removeChild(ta2);
    }
  }

  function exportFilteredRosterCsv() {
    var list = getFilteredRoster();
    var lines = [Api.formatCsvRow(['Code', 'Section', 'Masked Email', 'Status', 'Has Signature', 'Pending Stamp', 'Stamped', 'Grade', 'Remarks'])];
    list.forEach(function (st) {
      lines.push(Api.formatCsvRow([st.aliasCode, st.section, st.maskedEmail, st.status, st.hasSignature ? 'YES' : 'NO', st.approvedCells, st.stampedCells, st.transmuted, st.remarks]));
    });
    var blob = new Blob([lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    Api.downloadBlob(blob, 'roster_' + (rosterSection || 'section') + '_' + rosterFilter.toLowerCase() + '.csv');
  }

  // --- Card 1: Chunked Folder Importer with Confirmation & Retry ---
  async function postChunkWithRetry(payload, maxRetries, timeoutMs) {
    var attempt = 0;
    while (true) {
      try {
        var res = await Api.apiPost(payload, timeoutMs || 30000);
        if (res && res.ok) return res;
        if (attempt >= maxRetries) return res;
      } catch (err) {
        if (attempt >= maxRetries) throw err;
      }
      attempt++;
      await new Promise(function (r) { setTimeout(r, 900 * attempt); });
    }
  }

  async function runBrowserImport() {
    var files = document.getElementById('admImportFolder').files;
    var statusEl = document.getElementById('admImportStatus');
    var progEl = document.getElementById('admImportProgress');
    if (!files || !files.length) {
      statusEl.textContent = 'Select your local class folder first.';
      return;
    }
    var mode = document.getElementById('admImportMode').value;
    var genPins = document.getElementById('admGenPinsCb').checked;
    var btn = document.getElementById('admRunImportBtn');

    await Api.withLoading(btn, 'Reading folder...', async function () {
      try {
        statusEl.textContent = 'Parsing grading sheets, rosters, and attendance dates locally...';
        var parsed = await global.OoxmlBrowser.parseSchoolFilesFolder(files, { generateInitialPins: genPins });
        if (!parsed.students.length && !parsed.grades.length) {
          setAdmStatus('admImportStatus', 'No valid grading sheets or rosters found in the selected folder.', true);
          return;
        }

        var modeLabels = {
          append: 'Add New Students & Update Grades',
          upsertGradesOnly: 'Update Grades Only',
          replaceAll: 'Replace All Sheet Data'
        };
        var modeLabel = modeLabels[mode] || 'Import';
        var existingBySec = {};
        var prevSecs = (Api.state.lastAdminOverview && Array.isArray(Api.state.lastAdminOverview.sections)) ? Api.state.lastAdminOverview.sections : [];
        prevSecs.forEach(function (s) { existingBySec[String(s.section || '').toUpperCase()] = Number(s.totalStudents) || 0; });
        var secSummary = (parsed.sections || []).map(function (sec) {
          var sc = parsed.students.filter(function (s) { return s.section === sec; }).length;
          var gc = parsed.grades.filter(function (g) { return g.section === sec; }).length;
          var ac = parsed.attendance.filter(function (a) { return a.section === sec; }).length;
          var prevCnt = existingBySec[String(sec || '').toUpperCase()];
          var deltaTag = prevCnt === undefined ? ', NEW section' : (prevCnt !== sc ? (', live: ' + prevCnt + ' -> ' + sc) : '');
          return sec + ' (' + sc + ' students' + deltaTag + ', ' + gc + ' grades, ' + ac + ' dates)';
        }).join('; ');
        var warnText = mode === 'replaceAll'
          ? 'WARNING: Replace All clears Student Registry, Grade Records, Attendance Schedule, Signature Approvals, Public Showcase, and old Drive signature images. Ready to import: ' + secSummary + '.'
          : 'Ready to run "' + modeLabel + '": ' + secSummary + '.';

        var confirmed = await confirmAction('Confirm Folder Import', warnText);
        if (!confirmed) {
          statusEl.textContent = 'Import cancelled.';
          return;
        }

        var CHUNK = genPins ? 20 : 80;
        var totalChunks = Math.max(1, Math.ceil(Math.max(parsed.students.length, parsed.grades.length, parsed.attendance.length) / CHUNK));
        if (progEl) {
          progEl.classList.remove('hidden');
          progEl.value = 0;
          progEl.max = totalChunks;
        }

        var totals = { s: 0, ga: 0, gu: 0, att: 0 };
        var addedSet = new Set();
        for (var c = 0; c < totalChunks; c++) {
          var isFirst = c === 0;
          var isLast = c === totalChunks - 1;
          var chunkMode = isFirst ? mode : (mode === 'replaceAll' ? 'append' : mode);
          var isReplaceFirst = isFirst && mode === 'replaceAll';
          statusEl.textContent = 'Uploading batch ' + (c + 1) + ' of ' + totalChunks + '...';
          // Never auto-retry non-idempotent replaceAll chunk 0; give it a generous 120s timeout for Drive disposal
          var res = await postChunkWithRetry({
            action: 'adminImportBatch',
            adminToken: Api.state.adminToken,
            mode: chunkMode,
            students: parsed.students.slice(c * CHUNK, (c + 1) * CHUNK),
            grades: parsed.grades.slice(c * CHUNK, (c + 1) * CHUNK),
            attendance: parsed.attendance.slice(c * CHUNK, (c + 1) * CHUNK),
            refreshProjection: isLast
          }, isReplaceFirst ? 0 : 2, isReplaceFirst ? 120000 : 45000);
          if (!res || !res.ok) {
            setAdmStatus('admImportStatus', 'Import stopped at batch ' + (c + 1) + ': ' + ((res && res.error) || 'Unknown error'), true);
            return;
          }
          totals.s += Number(res.studentsAdded) || 0;
          totals.ga += Number(res.gradesAdded) || 0;
          totals.gu += Number(res.gradesUpdated) || 0;
          totals.att += Number(res.scheduleAdded) || 0;
          (res.addedStudentNumbers || []).forEach(function (sn) { addedSet.add(String(sn)); });
          if (progEl) progEl.value = c + 1;
        }

        // Only export newly created students in PIN handout CSV (never in upsertGradesOnly or skipped existing rows)
        if (genPins && mode !== 'upsertGradesOnly' && addedSet.size > 0) {
          var pinLines = [Api.formatCsvRow(['Student Number', 'Code', 'Section', 'Initial PIN'])];
          parsed.students.forEach(function (st) {
            if (st.initialPin && addedSet.has(String(st.studentNumber))) {
              pinLines.push(Api.formatCsvRow([st.studentNumber, st.aliasCode, st.section, st.initialPin]));
            }
          });
          if (pinLines.length > 1) {
            Api.downloadBlob(new Blob([pinLines.join('\r\n')], { type: 'text/csv;charset=utf-8' }), 'instructor_pin_handout.csv');
          }
        }

        setAdmStatus('admImportStatus', 'Done! Added ' + totals.s + ' student(s), ' + totals.ga + ' new / ' + totals.gu + ' updated grade(s), ' + totals.att + ' class date(s).', false);
        await refreshAdminOverview();
      } catch (err) {
        setAdmStatus('admImportStatus', 'Import failed: ' + (err && err.message ? err.message : String(err)), true);
      } finally {
        if (progEl) setTimeout(function () { progEl.classList.add('hidden'); }, 1500);
      }
    });
  }

  // --- Card 2: Safe Section-Chunked .docx Stamper (Paginated Drive Fetch) ---
  async function runBrowserStamper() {
    var files = document.getElementById('admStampFolder').files;
    var statusEl = document.getElementById('admStampStatus');
    var progEl = document.getElementById('admStampProgress');
    var secScope = document.getElementById('admStampSection').value;
    if (!files || !files.length) {
      setAdmStatus('admStampStatus', 'Select your local class folder first.', true);
      return;
    }

    var btn = document.getElementById('admRunStampBtn');
    await Api.withLoading(btn, 'Stamping forms...', async function () {
      try {
        var sectionsToRun = secScope
          ? [secScope]
          : ((Api.state.lastAdminOverview && Api.state.lastAdminOverview.sections) || []).map(function (s) { return s.section; });
        if (!sectionsToRun.length) sectionsToRun = [''];

        var allApprovals = [];
        var seenApprovalIds = {};
        var sigMap = {};
        var missingFiles = [];
        var SIG_PAGE_LIMIT = 15;

        for (var si = 0; si < sectionsToRun.length; si++) {
          var sec = sectionsToRun[si];
          var offset = 0;
          var page = 1;
          while (true) {
            statusEl.textContent = 'Fetching signatures' + (sec ? ' for ' + sec : '') + (page > 1 ? ' (batch ' + page + ')' : '') + '...';
            var res = await Api.apiPost({
              action: 'adminFetchStamps',
              adminToken: Api.state.adminToken,
              section: sec,
              sigOffset: offset,
              sigLimit: SIG_PAGE_LIMIT
            }, 120000);
            if (!res.ok) {
              setAdmStatus('admStampStatus', 'Fetch failed: ' + (res.error || 'Unknown error'), true);
              return;
            }
            (res.approvals || []).forEach(function (a) {
              if (!seenApprovalIds[a.approvalId]) {
                seenApprovalIds[a.approvalId] = true;
                allApprovals.push(a);
              }
            });
            Object.keys(res.signaturesByFileId || {}).forEach(function (fid) {
              sigMap[fid] = global.OoxmlBrowser.base64ToUint8(res.signaturesByFileId[fid]);
            });
            (res.missingFileIds || []).forEach(function (mf) {
              if (missingFiles.indexOf(mf) < 0) missingFiles.push(mf);
            });
            if (!res.hasMoreFiles || res.nextSigOffset === null || res.nextSigOffset === undefined) break;
            offset = Number(res.nextSigOffset);
            page++;
            if (page > 50) break;
          }
        }

        if (!allApprovals.length) {
          setAdmStatus('admStampStatus', 'No pending APPROVED signatures found to stamp.', false);
          return;
        }

        var zipEntries = new Map();
        var stampedIds = [];
        var totalStamped = 0;
        var skippedHolidayCount = 0;
        var docxTasks = [];

        for (var fi = 0; fi < files.length; fi++) {
          var f = files[fi];
          // Skip Word temp lock files (~$*.docx) and non-docx files
          if (!/\.docx$/i.test(f.name) || f.name.indexOf('~$') === 0) continue;
          var rel = String(f.webkitRelativePath || f.name).replace(/\\/g, '/');
          var parts = rel.split('/');
          var fileSec = '';
          for (var pi = 0; pi < parts.length - 1; pi++) {
            if (/^(CEIT_Forms|Attendance|Grades)$/i.test(parts[pi]) && pi > 0) {
              fileSec = parts[pi - 1];
              break;
            }
          }
          var matchedDoc = null;
          var pats = global.OoxmlBrowser.DOC_TYPE_PATTERNS || {};
          var patKeys = Object.keys(pats);
          for (var dp = 0; dp < patKeys.length; dp++) {
            var dtKey = patKeys[dp];
            if (pats[dtKey] && typeof pats[dtKey].test === 'function' && pats[dtKey].test(f.name)) {
              matchedDoc = dtKey;
              break;
            }
          }
          if (!matchedDoc) continue;

          var matching = allApprovals.filter(function (a) {
            if (a.docType !== matchedDoc) return false;
            if (fileSec && a.section && a.section.toUpperCase() !== fileSec.toUpperCase()) return false;
            return Boolean(sigMap[a.signatureFileId]);
          });
          if (!matching.length) continue;

          docxTasks.push({ file: f, rel: rel, matching: matching });
        }

        var totalFiles = docxTasks.length;
        if (progEl && totalFiles > 0) {
          progEl.classList.remove('hidden');
          progEl.value = 0;
          progEl.max = totalFiles;
        }

        for (var ti = 0; ti < docxTasks.length; ti++) {
          var task = docxTasks[ti];
          statusEl.textContent = 'Stamping ' + task.file.name + ' (' + task.matching.length + ' cell(s))...';
          var buf = await task.file.arrayBuffer();
          var stamps = task.matching.map(function (a) {
            return { approvalId: a.approvalId, studentNumber: a.studentNumber, cellKey: a.cellKey, pngBytes: sigMap[a.signatureFileId] };
          });
          var out = await global.OoxmlBrowser.stampDocx(buf, stamps);
          if (out.stampedCount > 0) {
            zipEntries.set(task.rel, out.bytes);
            totalStamped += out.stampedCount;
            (out.stampedApprovalIds || []).forEach(function (id) { stampedIds.push(id); });
          }
          (out.alreadyStampedApprovalIds || []).forEach(function (id) { stampedIds.push(id); });
          skippedHolidayCount += (out.skippedHolidayApprovalIds || []).length;
          if (progEl) progEl.value = ti + 1;
        }

        if (!zipEntries.size && !stampedIds.length) {
          setAdmStatus('admStampStatus', 'No matching .docx files were updated.' + (missingFiles.length ? ' Warning: ' + missingFiles.length + ' signature file(s) missing in Drive.' : ''), true);
          return;
        }

        if (zipEntries.size) {
          statusEl.textContent = 'Building SIGNED_OUTPUT.zip...';
          var zipBytes = await global.OoxmlBrowser.writeZip(zipEntries);
          Api.downloadBlob(new Blob([zipBytes], { type: 'application/zip' }), 'SIGNED_OUTPUT.zip');
        }

        var retryBtn = document.getElementById('admRetryMarkStampedBtn');
        var markRes = await Api.apiPost({ action: 'adminMarkStamped', adminToken: Api.state.adminToken, approvalIds: stampedIds });
        if (!markRes || !markRes.ok) {
          pendingMarkStampedIds = stampedIds.slice();
          if (retryBtn) retryBtn.classList.remove('hidden');
          setAdmStatus('admStampStatus', 'Downloaded SIGNED_OUTPUT.zip (' + totalStamped + ' cells across ' + zipEntries.size + ' file(s)), but could not mark STAMPED in Sheet: ' + ((markRes && markRes.error) || 'Click Retry Mark Stamped.'), true);
          return;
        }
        pendingMarkStampedIds = [];
        if (retryBtn) retryBtn.classList.add('hidden');

        var warn = missingFiles.length ? ' (Note: ' + missingFiles.length + ' Drive signature file(s) could not be read.)' : '';
        if (skippedHolidayCount > 0) {
          warn += ' (Skipped ' + skippedHolidayCount + ' cell(s) marked Holiday/No Class in document.)';
        }
        setAdmStatus('admStampStatus', 'Done! Stamped ' + zipEntries.size + ' file(s), ' + (markRes.markedCount || totalStamped) + ' cell(s) marked STAMPED' + (zipEntries.size ? ', downloaded SIGNED_OUTPUT.zip.' : ' (already stamped cells synced).') + warn, false);
        await refreshAdminOverview();
      } catch (err) {
        setAdmStatus('admStampStatus', 'Stamping failed: ' + (err && err.message ? err.message : String(err)), true);
      } finally {
        if (progEl) setTimeout(function () { progEl.classList.add('hidden'); }, 1500);
      }
    });
  }

  async function retryMarkStamped() {
    if (!pendingMarkStampedIds.length) return;
    var btn = document.getElementById('admRetryMarkStampedBtn');
    await Api.withLoading(btn, 'Marking...', async function () {
      try {
        var markRes = await Api.apiPost({ action: 'adminMarkStamped', adminToken: Api.state.adminToken, approvalIds: pendingMarkStampedIds });
        if (!markRes || !markRes.ok) {
          setAdmStatus('admStampStatus', 'Retry failed: ' + ((markRes && markRes.error) || 'Try again.'), true);
          return;
        }
        var count = markRes.markedCount || pendingMarkStampedIds.length;
        pendingMarkStampedIds = [];
        if (btn) btn.classList.add('hidden');
        setAdmStatus('admStampStatus', 'Synced ' + count + ' cell(s) as STAMPED in Sheet.', false);
        await refreshAdminOverview();
      } catch (err) {
        setAdmStatus('admStampStatus', 'Connection error retrying Mark Stamped.', true);
      }
    });
  }

  // --- Card 3: Semester Rollover ---
  async function runSemesterRollover() {
    var confirmTerm = (document.getElementById('admConfirmTerm').value || '').trim();
    var newTerm = (document.getElementById('admNewTerm').value || '').trim();
    if (!confirmTerm) {
      setAdmStatus('admResetStatus', 'Type the current active term label to confirm.', true);
      return;
    }
    var ok = await confirmAction('Archive & Reset Term', 'This will save a timestamped Drive backup, archive totals for "' + confirmTerm + '", and clear Student Registry, Grade Records, Public Showcase, Attendance Schedule, and Signature Approvals.');
    if (!ok) return;

    var btn = document.getElementById('admRunResetBtn');
    await Api.withLoading(btn, 'Archiving...', async function () {
      try {
        var res = await Api.apiPost({
          action: 'adminArchiveAndReset',
          adminToken: Api.state.adminToken,
          confirmTerm: confirmTerm,
          newTermLabel: newTerm
        }, 120000);
        var backupNote = res.backupFileName ? (' Backup saved as ' + res.backupFileName + '.') : '';
        setAdmStatus(
          'admResetStatus',
          res.ok
            ? 'Archived ' + res.archivedTerm + '.' + backupNote + ' Active term is now ' + res.newTermLabel + '.'
            : (res.error || 'Archive failed.'),
          !res.ok
        );
        if (res.ok) {
          document.getElementById('admConfirmTerm').value = '';
          document.getElementById('admNewTerm').value = '';
          await refreshAdminOverview();
        }
      } catch (err) {
        setAdmStatus('admResetStatus', 'Connection error during term reset.', true);
      }
    });
  }

  // --- Card 4: Class Dates (Single & Bulk Month Toggle) ---
  async function loadAdminAttendance() {
    var sec = document.getElementById('admAttSection').value;
    var listEl = document.getElementById('admAttList');
    if (!sec) {
      listEl.innerHTML = '<span class="opacity-70">Select a section to view class dates.</span>';
      return;
    }
    listEl.innerHTML = '<span class="loading loading-spinner loading-xs"></span> Loading dates...';
    try {
      var res = await Api.apiPost({ action: 'adminListAttendance', adminToken: Api.state.adminToken, section: sec });
      if (!res.ok) {
        listEl.innerHTML = '<span class="text-error">' + esc(res.error || 'Unable to load dates.') + '</span>';
        return;
      }
      attendanceRows = Array.isArray(res.rows) ? res.rows : [];
      renderAttendanceRows();
    } catch (err) {
      listEl.innerHTML = '<span class="text-error">Connection error loading dates.</span>';
    }
  }

  function renderAttendanceRows() {
    var listEl = document.getElementById('admAttList');
    if (!attendanceRows.length) {
      listEl.innerHTML = '<span class="opacity-70">No class dates found for this section.</span>';
      return;
    }
    var byMonth = {};
    var monthOrder = [];
    attendanceRows.forEach(function (r) {
      var m = r.month || r.docType || 'Dates';
      if (!byMonth[m]) { byMonth[m] = []; monthOrder.push(m); }
      byMonth[m].push(r);
    });

    listEl.innerHTML = monthOrder.map(function (m) {
      var rows = byMonth[m];
      var btns = rows.map(function (r) {
        var isAct = r.status === 'ACTIVE';
        var reasonTxt = (!isAct && r.reason) ? (' · ' + r.reason) : '';
        var title = isAct ? 'ACTIVE: click to mark NO CLASS' : ('NO CLASS' + (r.reason ? ' (' + r.reason + ')' : '') + ': click to restore ACTIVE');
        return '<button type="button" class="btn btn-xs font-mono ' + (isAct ? 'btn-success btn-soft' : 'btn-error btn-soft') + '" ' +
          'aria-pressed="' + (isAct ? 'true' : 'false') + '" ' +
          'data-att-row="' + Number(r.rowIndex) + '" data-att-next="' + (isAct ? 'NO CLASS' : 'ACTIVE') + '" title="' + esc(title) + '">' +
          esc((r.week ? r.week + ' · ' : '') + (r.dateLabel || 'Date') + (isAct ? '' : ' [OFF' + reasonTxt + ']')) +
        '</button>';
      }).join('');
      return '<div class="w-full p-2 rounded-box bg-base-100/70 border border-current/10 space-y-1.5">' +
        '<div class="flex flex-wrap items-center justify-between gap-1">' +
          '<span class="font-bold text-xs uppercase">' + esc(m) + '</span>' +
          '<div class="flex items-center gap-1">' +
            '<button type="button" class="btn btn-xs portal-btn font-mono" data-att-bulk="ACTIVE" data-att-month="' + esc(m) + '">All Active</button>' +
            '<button type="button" class="btn btn-xs portal-btn font-mono" data-att-bulk="NO CLASS" data-att-month="' + esc(m) + '">All No Class</button>' +
          '</div>' +
        '</div>' +
        '<div class="flex flex-wrap gap-1.5">' + btns + '</div>' +
      '</div>';
    }).join('');
  }

  async function handleAttendanceClick(e) {
    var reasonInput = document.getElementById('admAttReason');
    var reasonVal = reasonInput ? reasonInput.value.trim() : '';

    var bulkBtn = e.target.closest('button[data-att-bulk]');
    if (bulkBtn) {
      var targetStatus = bulkBtn.getAttribute('data-att-bulk');
      var month = bulkBtn.getAttribute('data-att-month');
      var indices = attendanceRows
        .filter(function (r) { return (r.month || r.docType || 'Dates') === month; })
        .map(function (r) { return Number(r.rowIndex); });
      if (!indices.length) return;
      await Api.withLoading(bulkBtn, 'Updating...', async function () {
        try {
          var res = await Api.apiPost({
            action: 'adminBulkToggleAttendance',
            adminToken: Api.state.adminToken,
            rowIndices: indices,
            status: targetStatus,
            reason: targetStatus === 'NO CLASS' ? (reasonVal || 'Holiday / No Class') : ''
          });
          if (res.ok) {
            if (targetStatus === 'NO CLASS' && reasonInput) reasonInput.value = '';
            await loadAdminAttendance();
          }
          else Api.showGlobalAlert(res.error || 'Could not update dates.', 'error');
        } catch (err) {
          Api.showGlobalAlert('Connection error updating class dates.', 'error');
        }
      });
      return;
    }

    var rowBtn = e.target.closest('button[data-att-row]');
    if (!rowBtn) return;
    var rowIndex = Number(rowBtn.getAttribute('data-att-row'));
    var nextStatus = rowBtn.getAttribute('data-att-next');
    var nextReason = nextStatus === 'NO CLASS' ? (reasonVal || 'Holiday / No Class') : '';
    var targetRow = attendanceRows.find(function (r) { return Number(r.rowIndex) === rowIndex; });
    var prevStatus = targetRow ? targetRow.status : null;
    var prevReason = targetRow ? targetRow.reason : '';

    // Optimistic UI update with automatic rollback on server error
    if (targetRow) {
      targetRow.status = nextStatus;
      targetRow.reason = nextReason;
      if (nextStatus === 'NO CLASS' && reasonInput) reasonInput.value = '';
      renderAttendanceRows();
    }
    try {
      var res = await Api.apiPost({
        action: 'adminToggleAttendance',
        adminToken: Api.state.adminToken,
        rowIndex: rowIndex,
        status: nextStatus,
        reason: nextReason
      });
      if (res.ok) {
        if (targetRow) {
          targetRow.status = res.status;
          targetRow.reason = res.reason || '';
          renderAttendanceRows();
        }
      } else {
        if (targetRow && prevStatus !== null) {
          targetRow.status = prevStatus;
          targetRow.reason = prevReason;
          renderAttendanceRows();
        }
        Api.showGlobalAlert(res.error || 'Could not toggle date.', 'error');
      }
    } catch (err) {
      if (targetRow && prevStatus !== null) {
        targetRow.status = prevStatus;
        targetRow.reason = prevReason;
        renderAttendanceRows();
      }
      Api.showGlobalAlert('Connection error toggling date.', 'error');
    }
  }

  // --- Card 5: Student Lookup & Reset ---
  async function runAdminLookupStudent() {
    var q = (document.getElementById('admResetStudentQuery').value || '').trim();
    if (!q) { setAdmStatus('admResetStudentStatus', 'Enter a Student Number or Code.', true); return; }
    var btn = document.getElementById('admLookupStudentBtn');
    await Api.withLoading(btn, 'Checking...', async function () {
      try {
        var res = await Api.apiPost({ action: 'adminLookupStudent', adminToken: Api.state.adminToken, query: q });
        if (!res.ok) {
          setAdmStatus('admResetStudentStatus', res.error || 'Not found.', true);
          return;
        }
        setAdmStatus('admResetStudentStatus', res.aliasCode + ' (' + res.section + ') · Status: ' + res.status +
          ' · Email: ' + (res.maskedEmail || 'none') +
          ' · Sig: ' + (res.hasSignature ? 'Saved' : 'None') +
          ' · Forms: ' + res.approvedCells + ' approved, ' + res.stampedCells + ' stamped.', false);
        var stEl = document.getElementById('admResetStudentStatus');
        if (stEl) {
          var lookupTarget = res.studentNumber || q || res.aliasCode;
          var editBtn = document.createElement('button');
          editBtn.type = 'button';
          editBtn.id = 'admLookupEditGradeBtn';
          editBtn.className = 'btn btn-xs portal-btn font-mono ml-2';
          editBtn.textContent = 'Edit Grade';
          editBtn.addEventListener('click', function () {
            var grCourse = document.getElementById('admGrCourse');
            if (grCourse) grCourse.value = '';
            var grSn = document.getElementById('admGrSn');
            if (grSn) {
              grSn.value = lookupTarget;
              scrollElIntoView(grSn, 'center');
              grSn.focus();
            }
            loadCurrentGrade();
          });
          stEl.appendChild(document.createTextNode(' '));
          stEl.appendChild(editBtn);
        }
      } catch (err) {
        setAdmStatus('admResetStudentStatus', 'Connection error looking up student.', true);
      }
    });
  }

  async function runAdminResetStudent() {
    var q = (document.getElementById('admResetStudentQuery').value || '').trim();
    if (!q) { setAdmStatus('admResetStudentStatus', 'Enter a Student Number or Code to reset.', true); return; }
    var ok = await confirmAction('Reset Student Account', 'Reset "' + q + '" back to UNCLAIMED? Their email, PIN, and active sessions will be cleared, while grades and signatures remain intact.');
    if (!ok) return;
    var btn = document.getElementById('admResetStudentBtn');
    await Api.withLoading(btn, 'Resetting...', async function () {
      try {
        var res = await Api.apiPost({ action: 'adminResetStudent', adminToken: Api.state.adminToken, query: q });
        setAdmStatus(
          'admResetStudentStatus',
          res.ok
            ? 'Reset ' + res.aliasCode + ' (' + res.section + ') to UNCLAIMED.'
            : (res.error || 'Reset failed.'),
          !res.ok
        );
        if (res.ok) await refreshAdminOverview();
      } catch (err) {
        setAdmStatus('admResetStudentStatus', 'Connection error resetting student.', true);
      }
    });
  }

  // --- Card 6: Student Inquiries & Feedback Triage (Paginated + In-App Reply) ---
  async function loadAdminFeedback(resetPage) {
    if (resetPage) feedbackOffset = 0;
    var listEl = document.getElementById('admFeedbackList');
    var btn = document.getElementById('admLoadFeedbackBtn');
    if (listEl) {
      listEl.setAttribute('aria-busy', 'true');
      listEl.classList.add('opacity-60');
    }
    await Api.withLoading(btn, 'Loading...', async function () {
      try {
        var res = await Api.apiPost({
          action: 'adminListFeedback',
          adminToken: Api.state.adminToken,
          offset: feedbackOffset,
          limit: feedbackLimit,
          category: feedbackCategory,
          status: feedbackFilter
        });
        if (!res.ok) {
          listEl.innerHTML = '<div class="text-error p-3">' + esc(res.error || 'Could not load feedback.') + '</div>';
          return;
        }
        feedbackItems = Array.isArray(res.items) ? res.items : [];
        feedbackFilteredCount = Number(res.filteredCount != null ? res.filteredCount : feedbackItems.length) || 0;
        feedbackHasMore = Boolean(res.hasMore);
        feedbackUnreadCounts = {
          ALL: Number(res.unreadCount) || 0,
          INQUIRY: Number(res.inquiryUnreadCount) || 0,
          FEEDBACK: Number(res.feedbackUnreadCount) || 0
        };
        updateFeedbackUnreadBadge(feedbackUnreadCounts.ALL);
        var inqEl = document.getElementById('admInqUnreadCount');
        var genEl = document.getElementById('admGenUnreadCount');
        if (inqEl) inqEl.innerHTML = feedbackUnreadCounts.INQUIRY > 0 ? ('(' + feedbackUnreadCounts.INQUIRY + '<span class="sr-only"> unread</span>)') : '';
        if (genEl) genEl.innerHTML = feedbackUnreadCounts.FEEDBACK > 0 ? ('(' + feedbackUnreadCounts.FEEDBACK + '<span class="sr-only"> unread</span>)') : '';
        renderFeedbackList();
      } catch (err) {
        listEl.innerHTML = '<div class="text-error p-3">Connection error loading feedback.</div>';
      } finally {
        if (listEl) {
          listEl.setAttribute('aria-busy', 'false');
          listEl.classList.remove('opacity-60');
        }
      }
    });
  }

  function parseInquiryPrefix(rawMsg) {
    var s = String(rawMsg || '');
    var m = s.match(/^\[([^|\]]+)\s*\|\s*([^|\]]+)\s*\|\s*([^\]]+)\]\s*([\s\S]*)$/);
    if (!m) return { course: '', topic: '', component: '', body: s };
    return {
      course: m[1].trim(),
      topic: m[2].trim(),
      component: m[3].trim(),
      body: m[4].trim()
    };
  }

  function renderFeedbackList() {
    var listEl = document.getElementById('admFeedbackList');
    document.querySelectorAll('#admFbCategoryBar button[data-fbcat]').forEach(function (b) {
      var act = b.getAttribute('data-fbcat') === feedbackCategory;
      b.classList.toggle('btn-neutral', act);
      b.classList.toggle('portal-btn', !act);
      b.setAttribute('aria-pressed', act ? 'true' : 'false');
    });
    document.querySelectorAll('#admFeedbackFilterBar button[data-fbfilter]').forEach(function (b) {
      var act = b.getAttribute('data-fbfilter') === feedbackFilter;
      b.classList.toggle('btn-neutral', act);
      b.classList.toggle('portal-btn', !act);
      b.setAttribute('aria-pressed', act ? 'true' : 'false');
    });

    var bulkBtn = document.getElementById('admBulkReviewFbBtn');
    if (bulkBtn) {
      var activeUnread = feedbackUnreadCounts[feedbackCategory] || 0;
      bulkBtn.disabled = activeUnread === 0;
    }

    var pagBar = document.getElementById('admFeedbackPagination');
    var pageInfo = document.getElementById('admFeedbackPageInfo');
    var prevBtn = document.getElementById('admFeedbackPrevBtn');
    var nextBtn = document.getElementById('admFeedbackNextBtn');
    if (pagBar) {
      var showPag = feedbackFilteredCount > feedbackLimit || feedbackOffset > 0;
      pagBar.classList.toggle('hidden', !showPag);
    }
    if (pageInfo) {
      if (feedbackFilteredCount === 0) {
        pageInfo.textContent = 'Showing 0 items';
      } else {
        var startNum = feedbackOffset + 1;
        var endNum = Math.min(feedbackOffset + feedbackItems.length, feedbackFilteredCount);
        pageInfo.textContent = 'Showing ' + startNum + '–' + endNum + ' of ' + feedbackFilteredCount;
      }
    }
    if (prevBtn) prevBtn.disabled = feedbackOffset <= 0;
    if (nextBtn) nextBtn.disabled = !feedbackHasMore;

    if (!feedbackItems.length) {
      listEl.innerHTML = '<div class="opacity-70 py-5 px-3 text-center">No inquiries or feedback items match this filter.</div>';
      return;
    }

    listEl.innerHTML = feedbackItems.map(function (it) {
      var stCls = it.status === 'DONE' ? 'badge-success badge-soft' : (it.status === 'REVIEWED' ? 'badge-info badge-soft' : 'badge-warning badge-soft');
      var rowIdx = Number(it.rowIndex);
      var isInq = Boolean(it.isInquiry || String(it.category || '').toLowerCase() === 'grade inquiry');
      var parsed = isInq ? parseInquiryPrefix(it.message) : { course: '', topic: '', component: '', body: it.message };
      var ratingPart = (it.rating !== null && it.rating !== undefined && Number(it.rating) > 0)
        ? (' · <span class="font-mono tabular-nums">' + Number(it.rating) + '/5</span>')
        : '';
      var metaLine = parsed.course
        ? '<div class="text-xs opacity-75"><span class="font-mono font-semibold">' + esc(parsed.course) + '</span> · ' + esc(parsed.topic) + ' · ' + esc(parsed.component) + '</div>'
        : '';
      var isIdentified = Boolean(it.senderCode && String(it.senderCode).toLowerCase() !== 'anonymous');
      var canReply = it.canReply !== undefined ? Boolean(it.canReply) : isIdentified;
      var senderHtml = isIdentified
        ? '<button type="button" class="link link-hover font-mono font-semibold" data-fb-inspect="' + esc(it.senderCode) + '" data-fb-course="' + esc(parsed.course) + '" title="Inspect student grade record">' + esc(it.senderCode) + (it.section ? ' (' + esc(it.section) + ')' : '') + '</button>'
        : '<span class="font-mono opacity-75">Anonymous</span>';

      var actions = [];
      if (canReply) {
        actions.push('<button type="button" class="btn btn-xs btn-primary btn-soft" data-fb-reply="' + rowIdx + '">Reply</button>');
      } else if (isIdentified) {
        actions.push('<span class="text-xs opacity-75">No email on file</span>');
      }
      if (it.status === 'NEW') {
        actions.push('<button type="button" class="btn btn-xs portal-btn" data-fb-row="' + rowIdx + '" data-fb-status="REVIEWED">Mark Reviewed</button>');
        actions.push('<button type="button" class="btn btn-xs btn-success btn-soft" data-fb-row="' + rowIdx + '" data-fb-status="DONE">Mark Done</button>');
      } else if (it.status === 'REVIEWED') {
        actions.push('<button type="button" class="btn btn-xs btn-success btn-soft" data-fb-row="' + rowIdx + '" data-fb-status="DONE">Mark Done</button>');
        actions.push('<button type="button" class="btn btn-xs portal-btn" data-fb-row="' + rowIdx + '" data-fb-status="NEW">Reopen</button>');
      } else {
        actions.push('<button type="button" class="btn btn-xs portal-btn" data-fb-row="' + rowIdx + '" data-fb-status="NEW">Reopen</button>');
      }
      var catLabel = isInq
        ? '<span class="badge badge-xs badge-warning badge-soft font-semibold">Grade Inquiry</span>'
        : '<span class="font-semibold">' + esc(it.category) + '</span>';

      return '<div class="p-3 space-y-1.5">' +
        '<div class="flex flex-wrap items-center justify-between gap-2 text-xs">' +
          '<div class="flex flex-wrap items-center gap-1.5">' +
            catLabel + ratingPart + ' · ' + senderHtml +
          '</div>' +
          '<span class="badge badge-xs font-mono ' + stCls + '">' + esc(it.status) + '</span>' +
        '</div>' +
        metaLine +
        '<p class="text-xs leading-relaxed whitespace-pre-wrap">' + esc(parsed.body) + '</p>' +
        '<div class="flex flex-wrap items-center justify-between gap-2 pt-1">' +
          '<span class="text-xs font-mono tabular-nums opacity-65">' + esc(String(it.timestamp || '').slice(0, 16).replace('T', ' ')) + '</span>' +
          '<div class="flex flex-wrap items-center gap-1.5">' + actions.join('') + '</div>' +
        '</div>' +
      '</div>';
    }).join('');
  }

  function openAdminReplyModal(item) {
    var form = document.getElementById('adminReplyForm');
    if (!form || !item) return;
    form.dataset.rowIndex = String(item.rowIndex);
    Api.setInlineBox('admReplyError', '');
    Api.setInlineBox('admReplySuccess', '');

    var fieldsWrap = document.getElementById('admReplyFieldsWrap');
    var doneBtn = document.getElementById('admReplyDoneCloseBtn');
    if (fieldsWrap) fieldsWrap.classList.remove('hidden');
    if (doneBtn) doneBtn.classList.add('hidden');

    var parsed = parseInquiryPrefix(item.message);
    var metaEl = document.getElementById('admReplyMeta');
    if (metaEl) {
      var parts = ['<span class="badge badge-sm badge-info badge-soft font-mono">' + esc(item.senderCode) + (item.section ? ' · ' + esc(item.section) : '') + '</span>'];
      if (parsed.course) parts.push('<span class="text-xs opacity-75"><span class="font-mono font-semibold">' + esc(parsed.course) + '</span>' + (parsed.component ? ' · ' + esc(parsed.component) : '') + '</span>');
      metaEl.innerHTML = parts.join('');
    }
    var quoteEl = document.getElementById('admReplyQuote');
    if (quoteEl) quoteEl.textContent = parsed.body || item.message;

    var msgEl = document.getElementById('admReplyMessage');
    if (msgEl) msgEl.value = '';
    var cntEl = document.getElementById('admReplyCharCount');
    if (cntEl) cntEl.textContent = '0 / 2000';
    var doneCb = document.getElementById('admReplyMarkDone');
    if (doneCb) doneCb.checked = true;

    var dlg = document.getElementById('adminReplyModal');
    if (dlg && typeof dlg.showModal === 'function') {
      dlg.showModal();
      if (msgEl && typeof msgEl.focus === 'function') msgEl.focus();
    }
    loadReplyModalGrade(item.senderCode, parsed.course);
  }

  async function loadReplyModalGrade(senderCode, courseHint) {
    replyGradeContext = null;
    var mySeq = ++replyLookupSeq;
    var strip = document.getElementById('admReplyGradeStrip');
    var sumEl = document.getElementById('admReplyGradeSummary');
    var actEl = document.getElementById('admReplyGradeActions');
    var copySt = document.getElementById('admReplyCopyStatus');
    if (copySt) copySt.textContent = '';
    if (!strip || !sumEl || !senderCode || String(senderCode).toLowerCase() === 'anonymous') {
      if (strip) strip.classList.add('hidden');
      return;
    }
    strip.classList.remove('hidden');
    strip.setAttribute('aria-busy', 'true');
    if (actEl) actEl.classList.add('hidden');
    sumEl.innerHTML = '<span class="opacity-70">Loading grade summary...</span>';

    try {
      var res = await Api.apiPost({
        action: 'adminLookupStudent',
        adminToken: Api.state.adminToken,
        query: senderCode
      });
      if (mySeq !== replyLookupSeq) return;
      var grades = (res && res.ok && Array.isArray(res.grades)) ? res.grades : [];
      if (!grades.length) {
        sumEl.innerHTML = '<span class="opacity-70">No grade record posted yet for <span class="font-mono">' + esc(senderCode) + '</span>.</span>';
        return;
      }
      var hint = String(courseHint || '').trim().toUpperCase();
      var g = (hint && grades.find(function (x) { return String(x.courseCode || '').trim().toUpperCase() === hint; })) || grades[0];
      replyGradeContext = {
        courseCode: g.courseCode || '',
        lecture: g.lecture !== undefined && g.lecture !== null ? String(g.lecture) : '',
        laboratory: g.laboratory !== undefined && g.laboratory !== null ? String(g.laboratory) : '',
        finalGrade: g.finalGrade !== undefined && g.finalGrade !== null ? String(g.finalGrade) : '',
        transmuted: g.transmuted || '',
        remarks: g.remarks || '',
        breakdown: g.breakdown || null
      };
      var scores = [];
      if (replyGradeContext.lecture !== '') scores.push('Lec ' + replyGradeContext.lecture + '%');
      if (replyGradeContext.laboratory !== '') scores.push('Lab ' + replyGradeContext.laboratory + '%');
      if (replyGradeContext.finalGrade !== '') scores.push('Avg ' + replyGradeContext.finalGrade + '%');
      var badgeCls = Api.gradeBadgeClass(replyGradeContext.remarks, replyGradeContext.transmuted);
      sumEl.innerHTML =
        '<div class="flex flex-wrap items-center gap-1.5">' +
          '<span class="font-mono font-semibold">' + esc(replyGradeContext.courseCode || 'Course') + '</span>' +
          (scores.length ? '<span class="font-mono tabular-nums opacity-80">' + esc(scores.join(' · ')) + '</span>' : '') +
        '</div>' +
        '<div class="flex items-center gap-1.5">' +
          '<span class="badge badge-xs font-mono font-bold ' + badgeCls + '">' + esc(replyGradeContext.transmuted || 'Pending') + '</span>' +
          (replyGradeContext.remarks ? '<span class="opacity-80">' + esc(replyGradeContext.remarks) + '</span>' : '') +
        '</div>';
      if (actEl) actEl.classList.remove('hidden');
    } catch (err) {
      if (mySeq !== replyLookupSeq) return;
      sumEl.innerHTML = '<span class="opacity-70">Could not load grade summary right now.</span>';
    } finally {
      if (mySeq === replyLookupSeq) strip.setAttribute('aria-busy', 'false');
    }
  }

  function insertReplyBreakdown() {
    if (!replyGradeContext) return;
    var msgEl = document.getElementById('admReplyMessage');
    if (!msgEl) return;
    var stEl = document.getElementById('admReplyCopyStatus');
    var text = formatHumanizedBreakdownReply(replyGradeContext);
    var cur = msgEl.value.trim();
    var combined = cur ? (cur + '\n\n' + text) : text;
    var wasTrimmed = false;
    if (combined.length > 2000) {
      var compactText = text.split('\n').filter(function (line) {
        return line.indexOf('    - ') !== 0;
      }).join('\n');
      combined = cur ? (cur + '\n\n' + compactText) : compactText;
      if (combined.length > 2000) {
        combined = combined.slice(0, 2000);
        wasTrimmed = true;
      }
    }
    msgEl.value = combined;
    var cntEl = document.getElementById('admReplyCharCount');
    if (cntEl) cntEl.textContent = msgEl.value.length + ' / 2000';
    if (stEl) {
      stEl.textContent = wasTrimmed ? 'Trimmed to fit 2,000-character limit.' : '';
    }
    msgEl.focus();
  }

  async function copyReplyBreakdown() {
    if (!replyGradeContext) return;
    var text = formatHumanizedBreakdownReply(replyGradeContext);
    var st = document.getElementById('admReplyCopyStatus');
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(text);
      } else {
        var ta = document.createElement('textarea');
        ta.value = text;
        ta.className = 'fixed opacity-0 pointer-events-none';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      if (st) {
        st.textContent = 'Copied!';
        setTimeout(function () { if (st.textContent === 'Copied!') st.textContent = ''; }, 2500);
      }
    } catch (err) {
      if (st) st.textContent = 'Copy blocked.';
    }
  }

  async function submitAdminReplyForm(e) {
    e.preventDefault();
    Api.setInlineBox('admReplyError', '');
    Api.setInlineBox('admReplySuccess', '');
    var form = document.getElementById('adminReplyForm');
    var rowIndex = parseInt((form && form.dataset.rowIndex) || '0', 10);
    var replyMsg = (document.getElementById('admReplyMessage').value || '').trim();
    var markDone = Boolean(document.getElementById('admReplyMarkDone') && document.getElementById('admReplyMarkDone').checked);
    if (replyMsg.length < 5) {
      Api.setInlineBox('admReplyError', 'Please write at least 5 characters for your reply.');
      return;
    }
    var btn = document.getElementById('submitAdminReplyBtn');
    await Api.withLoading(btn, 'Sending reply...', async function () {
      try {
        var res = await Api.apiPost({
          action: 'adminReplyFeedback',
          adminToken: Api.state.adminToken,
          rowIndex: rowIndex,
          replyMessage: replyMsg,
          markDone: markDone
        });
        if (!res.ok) {
          Api.setInlineBox('admReplyError', res.error || 'Could not send reply.');
          return;
        }
        Api.setInlineBox('admReplySuccess', res.message || 'Reply sent.');
        var msgEl = document.getElementById('admReplyMessage');
        if (msgEl) msgEl.value = '';
        var cntEl = document.getElementById('admReplyCharCount');
        if (cntEl) cntEl.textContent = '0 / 2000';
        var fieldsWrap = document.getElementById('admReplyFieldsWrap');
        var doneBtn = document.getElementById('admReplyDoneCloseBtn');
        if (fieldsWrap) fieldsWrap.classList.add('hidden');
        if (doneBtn) {
          doneBtn.classList.remove('hidden');
          doneBtn.focus();
        }
        await loadAdminFeedback(false);
      } catch (err) {
        Api.setInlineBox('admReplyError', 'Connection error while sending reply.');
      }
    });
  }

  async function handleFeedbackClick(e) {
    var inspectBtn = e.target.closest('button[data-fb-inspect]');
    if (inspectBtn) {
      var code = inspectBtn.getAttribute('data-fb-inspect');
      var course = inspectBtn.getAttribute('data-fb-course') || '';
      switchAdminSubTab('studentsDates');
      var grSn = document.getElementById('admGrSn');
      var grCourse = document.getElementById('admGrCourse');
      if (grSn) grSn.value = code;
      if (grCourse) grCourse.value = course;
      loadCurrentGrade();
      scrollElIntoView(grSn, 'center');
      return;
    }
    var replyBtn = e.target.closest('button[data-fb-reply]');
    if (replyBtn) {
      var rIdx = Number(replyBtn.getAttribute('data-fb-reply'));
      var target = feedbackItems.find(function (it) { return Number(it.rowIndex) === rIdx; });
      if (target) openAdminReplyModal(target);
      return;
    }
    var btn = e.target.closest('button[data-fb-row]');
    if (!btn) return;
    var rowIndex = Number(btn.getAttribute('data-fb-row'));
    var nextStatus = btn.getAttribute('data-fb-status');
    var targetFb = feedbackItems.find(function (it) { return Number(it.rowIndex) === rowIndex; });
    var prevFbStatus = targetFb ? targetFb.status : null;

    // Optimistic UI update with automatic rollback on failure
    if (targetFb) {
      targetFb.status = nextStatus;
      renderFeedbackList();
    }
    try {
      var res = await Api.apiPost({
        action: 'adminUpdateFeedbackStatus',
        adminToken: Api.state.adminToken,
        rowIndex: rowIndex,
        status: nextStatus
      });
      if (res.ok) {
        await loadAdminFeedback(false);
      } else {
        if (targetFb && prevFbStatus !== null) {
          targetFb.status = prevFbStatus;
          renderFeedbackList();
        }
        Api.showGlobalAlert(res.error || 'Could not update feedback status.', 'error');
      }
    } catch (err) {
      if (targetFb && prevFbStatus !== null) {
        targetFb.status = prevFbStatus;
        renderFeedbackList();
      }
      Api.showGlobalAlert('Connection error updating feedback.', 'error');
    }
  }

  async function runBulkReviewFeedback() {
    var activeUnread = feedbackUnreadCounts[feedbackCategory] || 0;
    if (activeUnread === 0) return;
    var scopeLabel = feedbackCategory === 'INQUIRY'
      ? 'unread Grade Inquiries'
      : (feedbackCategory === 'FEEDBACK' ? 'unread General Feedback items' : 'unread Grade Inquiries and General Feedback items');
    var confirmed = await confirmAction(
      'Mark Unread as Reviewed',
      'Mark all ' + activeUnread + ' ' + scopeLabel + ' across all pages as Reviewed?'
    );
    if (!confirmed) return;
    var btn = document.getElementById('admBulkReviewFbBtn');
    await Api.withLoading(btn, 'Updating...', async function () {
      try {
        var res = await Api.apiPost({
          action: 'adminBulkReviewFeedback',
          adminToken: Api.state.adminToken,
          category: feedbackCategory
        });
        if (res.ok) await loadAdminFeedback(true);
        else Api.showGlobalAlert(res.error || 'Could not bulk-update feedback.', 'error');
      } catch (err) {
        Api.showGlobalAlert('Connection error updating feedback.', 'error');
      }
    });
  }

  // --- Card 7: Portal Settings Editor ---
  async function saveAdminSettings(e) {
    e.preventDefault();
    var stEl = document.getElementById('admSettingsStatus');
    var btn = document.getElementById('admSaveSettingsBtn');
    await Api.withLoading(btn, 'Saving settings...', async function () {
      try {
        var payload = {
          courseTitle: document.getElementById('admSetCourseTitle').value.trim(),
          termLabel: document.getElementById('admSetTermLabel').value.trim(),
          eventTheme: document.getElementById('admSetEventTheme').value,
          publicBoardMode: document.getElementById('admSetBoardMode').value,
          feedbackAccessMode: document.getElementById('admSetFeedbackAccess') ? document.getElementById('admSetFeedbackAccess').value : 'public',
          allowedEmailDomain: document.getElementById('admSetAllowedDomain').value.trim(),
          adminEmail: document.getElementById('admSetAdminEmail').value.trim(),
          portalNotice: document.getElementById('admSetPortalNotice').value.trim(),
          portalVerifyCode: document.getElementById('admSetVerifyCode') ? document.getElementById('admSetVerifyCode').value.trim() : '',
          requireSignatureBeforeGrades: document.getElementById('admSetReqSig').checked,
          publishEnabled: document.getElementById('admSetBoardMode').value !== 'private',
          requireEmailOtpOnSignup: document.getElementById('admSetReqOtp').checked
        };
        var res = await Api.apiPost({ action: 'adminUpdateSettings', adminToken: Api.state.adminToken, settings: payload });
        if (!res.ok) {
          setAdmStatus('admSettingsStatus', res.error || 'Could not save settings.', true);
          return;
        }
        setAdmStatus('admSettingsStatus', 'Settings saved to Google Sheet.', false);
        if (global.PortalApp) await global.PortalApp.loadPublicShowcase();
      } catch (err) {
        setAdmStatus('admSettingsStatus', 'Connection error while saving settings.', true);
      }
    });
  }

  // --- Card 8: Audit Log Viewer & Passcode Rotation ---
  async function loadAdminAuditLog(appendMode) {
    var tbody = document.getElementById('admAuditLogBody');
    var actFilter = (document.getElementById('admAuditActionFilter').value || '').trim();
    var stFilter = (document.getElementById('admAuditStatusFilter').value || '').trim();
    var btn = document.getElementById(appendMode ? 'admAuditLoadMoreBtn' : 'admLoadAuditBtn');
    var countEl = document.getElementById('admAuditCountLabel');
    var moreBtn = document.getElementById('admAuditLoadMoreBtn');
    if (!appendMode) {
      auditOffset = 0;
      auditEntriesCache = [];
    }
    await Api.withLoading(btn, 'Loading...', async function () {
      try {
        var res = await Api.apiPost({
          action: 'adminListAuditLog',
          adminToken: Api.state.adminToken,
          actionFilter: actFilter,
          statusFilter: stFilter,
          limit: 100,
          offset: auditOffset
        });
        if (!res.ok) {
          tbody.innerHTML = '<tr><td colspan="5" class="text-error font-mono text-xs py-4">' + esc(res.error || 'Could not load audit log.') + '</td></tr>';
          return;
        }
        var entries = Array.isArray(res.entries) ? res.entries : [];
        auditEntriesCache = appendMode ? auditEntriesCache.concat(entries) : entries;
        auditOffset = auditEntriesCache.length;
        if (countEl) countEl.textContent = 'Showing ' + auditEntriesCache.length + ' of ' + (res.total !== undefined ? res.total : auditEntriesCache.length) + ' entries';
        if (moreBtn) moreBtn.classList.toggle('hidden', !res.hasMore);
        if (!auditEntriesCache.length) {
          tbody.innerHTML = '<tr><td colspan="5" class="text-center font-mono text-xs opacity-70 py-4">No matching audit entries.</td></tr>';
          return;
        }
        tbody.innerHTML = auditEntriesCache.map(function (en) {
          var cls = en.status === 'OK' ? 'badge-success badge-soft' : (en.status === 'DENIED' ? 'badge-error badge-soft' : 'badge-warning badge-soft');
          var actorStr = String(en.actor || '');
          var actorCell = /^(ST-|ANON-)/i.test(actorStr)
            ? '<button type="button" class="link link-hover text-info font-mono text-xs" data-audit-actor="' + esc(actorStr) + '" title="Inspect ' + esc(actorStr) + '">' + esc(actorStr) + '</button>'
            : esc(actorStr);
          return '<tr class="font-mono text-xs">' +
            '<td class="whitespace-nowrap">' + esc(String(en.timestamp || '').slice(0, 19).replace('T', ' ')) + ' PHT</td>' +
            '<td>' + actorCell + '</td>' +
            '<td class="font-bold">' + esc(en.action) + '</td>' +
            '<td><span class="badge badge-xs ' + cls + '">' + esc(en.status) + '</span></td>' +
            '<td>' + esc(en.detail) + '</td>' +
          '</tr>';
        }).join('');
      } catch (err) {
        tbody.innerHTML = '<tr><td colspan="5" class="text-error font-mono text-xs py-4">Connection error loading audit log.</td></tr>';
      }
    });
  }

  function exportAuditLogCsv() {
    if (!auditEntriesCache.length) return;
    var lines = [Api.formatCsvRow(['Timestamp', 'Actor', 'Action', 'Status', 'Detail'])];
    auditEntriesCache.forEach(function (en) {
      lines.push(Api.formatCsvRow([en.timestamp, en.actor, en.action, en.status, en.detail]));
    });
    Api.downloadBlob(new Blob([lines.join('\r\n')], { type: 'text/csv;charset=utf-8' }), 'audit_log.csv');
  }

  async function submitAdminPasscodeChange(e) {
    e.preventDefault();
    var stEl = document.getElementById('admPasscodeStatus');
    var cur = document.getElementById('admCurPasscode').value.trim();
    var next = document.getElementById('admNewPasscode').value.trim();
    var conf = document.getElementById('admConfirmPasscode').value.trim();
    if (next.length < 12) { setAdmStatus('admPasscodeStatus', 'New passcode must be at least 12 characters.', true); return; }
    if (next !== conf) { setAdmStatus('admPasscodeStatus', 'New passcode and confirmation do not match.', true); return; }

    var btn = document.getElementById('admSavePasscodeBtn');
    await Api.withLoading(btn, 'Rotating passcode...', async function () {
      try {
        var res = await Api.apiPost({
          action: 'adminChangePasscode',
          adminToken: Api.state.adminToken,
          currentPasscode: cur,
          newPasscode: next
        });
        if (!res.ok) {
          setAdmStatus('admPasscodeStatus', res.error || 'Could not update passcode.', true);
          return;
        }
        if (res.token) {
          Api.state.adminToken = res.token;
          Api.state.adminExp = Number(res.exp) || (Date.now() + 60 * 60 * 1000);
          try {
            sessionStorage.setItem(Api.storagePrefix + 'adminToken', res.token);
            sessionStorage.setItem(Api.storagePrefix + 'adminExp', String(Api.state.adminExp));
          } catch (err) {}
          startSessionCountdown();
        }
        document.getElementById('admCurPasscode').value = '';
        document.getElementById('admNewPasscode').value = '';
        document.getElementById('admConfirmPasscode').value = '';
        setAdmStatus('admPasscodeStatus', 'Admin passcode updated. Earlier sessions have been revoked.', false);
      } catch (err) {
        setAdmStatus('admPasscodeStatus', 'Connection error updating passcode.', true);
      }
    });
  }

  // --- Signature Preview & Reject/Re-Sign Lightbox ---
  async function openSigInspectModal(query) {
    inspectSigQuery = String(query || '').trim();
    if (!inspectSigQuery) return;
    var titleEl = document.getElementById('sigInspectTitle');
    var imgEl = document.getElementById('sigInspectImg');
    var stEl = document.getElementById('sigInspectStatus');
    var rejBtn = document.getElementById('sigInspectRejectBtn');
    if (titleEl) titleEl.textContent = 'Signature Preview: ' + inspectSigQuery;
    if (imgEl) { imgEl.classList.add('hidden'); imgEl.removeAttribute('src'); }
    if (rejBtn) rejBtn.disabled = true;
    setAdmStatus('sigInspectStatus', 'Loading saved signature...', false);

    var dlg = document.getElementById('sigInspectModal');
    if (dlg && typeof dlg.showModal === 'function') dlg.showModal();

    try {
      var reqPayload = { action: 'adminPreviewSignature', adminToken: Api.state.adminToken, query: inspectSigQuery };
      var res;
      try {
        res = await Api.apiPost(reqPayload, 45000);
      } catch (firstErr) {
        setAdmStatus('sigInspectStatus', 'Retrying signature load...', false);
        res = await Api.apiPost(reqPayload, 45000);
      }
      if (!res.ok || !res.dataUrl) {
        setAdmStatus('sigInspectStatus', res.error || 'Unable to load signature.', true);
        return;
      }
      if (titleEl) titleEl.textContent = 'Signature Preview: ' + (res.aliasCode || inspectSigQuery) + (res.section ? ' (' + res.section + ')' : '');
      if (imgEl) {
        if (!/^data:image\/png;base64,[A-Za-z0-9+/=\s]+$/.test(String(res.dataUrl || ''))) {
          setAdmStatus('sigInspectStatus', 'Invalid signature image format.', true);
          return;
        }
        imgEl.src = res.dataUrl;
        imgEl.classList.remove('hidden');
      }
      if (rejBtn) rejBtn.disabled = false;
      setAdmStatus('sigInspectStatus', res.updatedAt ? ('Saved ' + String(res.updatedAt).slice(0, 16).replace('T', ' ')) : 'Saved signature loaded.', false);
    } catch (err) {
      setAdmStatus('sigInspectStatus', 'Connection error loading signature.', true);
    }
  }

  function showSigRejectConfirm(show) {
    var bar = document.getElementById('sigInspectConfirmBar');
    var rejBtn = document.getElementById('sigInspectRejectBtn');
    if (bar) bar.classList.toggle('hidden', !show);
    if (rejBtn) rejBtn.classList.toggle('hidden', Boolean(show));
  }

  async function rejectInspectedSignature() {
    if (!inspectSigQuery) return;
    showSigRejectConfirm(false);
    var btn = document.getElementById('sigInspectConfirmRejectBtn') || document.getElementById('sigInspectRejectBtn');
    await Api.withLoading(btn, 'Clearing...', async function () {
      try {
        var res = await Api.apiPost({ action: 'adminRejectSignature', adminToken: Api.state.adminToken, query: inspectSigQuery });
        if (!res.ok) {
          setAdmStatus('sigInspectStatus', res.error || 'Could not reject signature.', true);
          return;
        }
        var imgEl = document.getElementById('sigInspectImg');
        if (imgEl) { imgEl.classList.add('hidden'); imgEl.removeAttribute('src'); }
        var rejBtn = document.getElementById('sigInspectRejectBtn');
        if (rejBtn) {
          rejBtn.dataset.keepDisabled = '1';
          rejBtn.disabled = true;
        }
        // Update open Section Roster modal immediately so Sig: Yes does not stay stale
        var clearedAlias = String(res.aliasCode || inspectSigQuery).toUpperCase();
        rosterStudents.forEach(function (st) {
          if (String(st.aliasCode || '').toUpperCase() === clearedAlias) {
            st.hasSignature = false;
            st.approvedCells = 0;
          }
        });
        if (rosterStudents.length) renderRosterTable();
        setAdmStatus('sigInspectStatus', 'Signature cleared (' + (res.clearedApprovals || 0) + ' pending approval(s) removed).', false);
        await refreshAdminOverview();
      } catch (err) {
        setAdmStatus('sigInspectStatus', 'Connection error rejecting signature.', true);
      }
    });
  }

  // --- Single-Student Add / Edit / Disable ---
  async function submitUpsertStudent(e) {
    e.preventDefault();
    var btn = document.getElementById('admSaveStudentBtn');
    await Api.withLoading(btn, 'Saving student...', async function () {
      try {
        var res = await Api.apiPost({
          action: 'adminUpsertStudent',
          adminToken: Api.state.adminToken,
          studentNumber: document.getElementById('admStuSn').value.trim(),
          section: document.getElementById('admStuSec').value.trim(),
          lastName: document.getElementById('admStuLast').value.trim(),
          status: document.getElementById('admStuStatus').value
        });
        if (!res.ok) {
          setAdmStatus('admUpsertStuStatus', res.error || 'Could not save student.', true);
          return;
        }
        setAdmStatus('admUpsertStuStatus', (res.created ? 'Added ' : 'Updated ') + res.aliasCode + ' (' + res.section + ', ' + res.status + ').', false);
        document.getElementById('formAdminUpsertStudent').reset();
        await refreshAdminOverview();
      } catch (err) {
        setAdmStatus('admUpsertStuStatus', 'Connection error saving student.', true);
      }
    });
  }

  // --- Single-Grade Edit ---
  var loadedGradeContext = null;

  function round2Val(n) {
    return Math.round(n * 100) / 100;
  }

  function computeCvsuFinalGrade(avg) {
    var a = Number(avg);
    if (isNaN(a)) return { grade: '', remarks: '' };
    if (a >= 96.7) return { grade: '1.00', remarks: 'PASSED' };
    if (a >= 93.4) return { grade: '1.25', remarks: 'PASSED' };
    if (a >= 90.1) return { grade: '1.50', remarks: 'PASSED' };
    if (a >= 86.7) return { grade: '1.75', remarks: 'PASSED' };
    if (a >= 83.4) return { grade: '2.00', remarks: 'PASSED' };
    if (a >= 80.1) return { grade: '2.25', remarks: 'PASSED' };
    if (a >= 76.7) return { grade: '2.50', remarks: 'PASSED' };
    if (a >= 73.4) return { grade: '2.75', remarks: 'PASSED' };
    if (a >= 70.0) return { grade: '3.00', remarks: 'PASSED' };
    if (a >= 50.0) return { grade: '4.00', remarks: 'CONDITIONAL' };
    return { grade: '5.00', remarks: 'FAILED' };
  }

  function recalcTotalsFromBreakdown() {
    if (!loadedGradeContext || !loadedGradeContext.breakdown) return;
    var bd = loadedGradeContext.breakdown;
    var lecItems = Array.isArray(bd.lectureItems) ? bd.lectureItems : [];
    var labItems = Array.isArray(bd.labItems) ? bd.labItems : [];

    var lecSum = 0;
    var midExamScore = null;
    var finExamScore = null;
    lecItems.forEach(function (it) {
      var sc = Number(it.score);
      if (!isNaN(sc)) lecSum += sc;
      var lbl = String(it.label || '').toLowerCase();
      if (lbl.indexOf('midterm') >= 0 && lbl.indexOf('exam') >= 0) midExamScore = sc;
      if (lbl.indexOf('final') >= 0 && lbl.indexOf('exam') >= 0) finExamScore = sc;
    });
    var labSum = 0;
    labItems.forEach(function (it) {
      var sc = Number(it.score);
      if (!isNaN(sc)) labSum += sc;
    });

    var hasLec = lecItems.length > 0;
    var hasLab = labItems.length > 0;
    var lwRatio = 0.6;
    var lbRatio = 0.4;
    if (bd && typeof bd === 'object') {
      var rawLw = Number(bd.lectureWeight);
      var rawLb = Number(bd.labWeight);
      if (!isNaN(rawLw) && rawLw > 0) lwRatio = rawLw <= 1 ? rawLw : rawLw / 100;
      if (!isNaN(rawLb) && rawLb > 0) lbRatio = rawLb <= 1 ? rawLb : rawLb / 100;
      else if (lwRatio > 0 && lwRatio < 1) lbRatio = 1 - lwRatio;
    }
    var lecTotal = hasLec ? round2Val(lecSum) : (parseFloat(document.getElementById('admGrLec').value) || 0);
    var labTotal = hasLab ? round2Val(labSum) : (parseFloat(document.getElementById('admGrLab').value) || 0);
    var avg = hasLec && hasLab
      ? round2Val(lecTotal * lwRatio + labTotal * lbRatio)
      : round2Val(hasLec ? lecTotal : labTotal);

    bd.lectureTotal = lecTotal;
    bd.lectureWeighted = round2Val(lecTotal * lwRatio);
    bd.labTotal = labTotal;
    bd.labWeighted = round2Val(labTotal * lbRatio);

    if (hasLec) document.getElementById('admGrLec').value = String(lecTotal);
    if (hasLab) document.getElementById('admGrLab').value = String(labTotal);
    var midEl = document.getElementById('admGrMid');
    var finEl = document.getElementById('admGrFin');
    if (midEl && midExamScore !== null && !isNaN(midExamScore)) midEl.value = String(round2Val(midExamScore));
    if (finEl && finExamScore !== null && !isNaN(finExamScore)) finEl.value = String(round2Val(finExamScore));
    document.getElementById('admGrFinal').value = String(avg);
    var cvsu = computeCvsuFinalGrade(avg);
    if (cvsu.grade) {
      document.getElementById('admGrTrans').value = cvsu.grade;
      document.getElementById('admGrRem').value = cvsu.remarks;
    }
  }

  function renderAdminBreakdownEditor(bd) {
    var wrap = document.getElementById('admBreakdownWrap');
    var grid = document.getElementById('admBreakdownGrid');
    if (!wrap || !grid) return;
    if (!bd || typeof bd !== 'object' || (!Array.isArray(bd.lectureItems) && !Array.isArray(bd.labItems))) {
      wrap.classList.add('hidden');
      grid.innerHTML = '';
      return;
    }

    function renderGroup(title, groupKey, items) {
      if (!Array.isArray(items) || !items.length) return '';
      var rowsHtml = items.map(function (it, idx) {
        var wt = Number(it.weight) || 0;
        var sc = Number(it.score);
        if (isNaN(sc)) sc = 0;
        var hasSub = Array.isArray(it.items) && it.items.length > 0;
        var rawBadge = (it.raw !== undefined && it.max > 0)
          ? ' <span class="opacity-70">(' + esc(String(it.raw)) + '/' + esc(String(it.max)) + ')</span>'
          : '';
        if (hasSub) {
          var subRows = it.items.map(function (sub, sIdx) {
            return '<label class="flex items-center justify-between gap-2 text-xs font-mono pl-2 py-0.5">' +
              '<span class="opacity-80 truncate">' + esc(sub.label || ('Item ' + (sIdx + 1))) + '</span>' +
              '<span class="flex items-center gap-1 shrink-0">' +
                '<input type="number" name="bd_' + groupKey + '_' + idx + '_' + sIdx + '" step="0.5" min="0" max="' + esc(String(sub.max || 100)) + '" ' +
                  'data-bd-group="' + groupKey + '" data-bd-idx="' + idx + '" data-bd-sub="' + sIdx + '" ' +
                  'value="' + esc(String(sub.score !== undefined ? sub.score : 0)) + '" ' +
                  'class="input input-xs input-bordered font-mono w-16 text-right" />' +
                '<span class="opacity-65 w-10">/ ' + esc(String(sub.max || 0)) + '</span>' +
              '</span>' +
            '</label>';
          }).join('');
          return '<div class="p-2 rounded-box bg-base-100 border border-current/10 space-y-1">' +
            '<div class="flex items-center justify-between text-xs font-mono font-bold">' +
              '<span>' + esc(it.label || 'Component') + ' (' + wt + '%)</span>' +
              '<span data-bd-weighted="' + groupKey + '-' + idx + '">' + sc.toFixed(2) + ' / ' + wt + rawBadge + '</span>' +
            '</div>' +
            '<div class="space-y-1 border-t border-dashed border-current/10 pt-1">' + subRows + '</div>' +
          '</div>';
        }
        return '<label class="flex items-center justify-between gap-2 p-2 rounded-box bg-base-100 border border-current/10 text-xs font-mono">' +
          '<span class="font-bold truncate">' + esc(it.label || 'Component') + ' (' + wt + '%)</span>' +
          '<span class="flex items-center gap-1 shrink-0">' +
            '<input type="number" name="bd_' + groupKey + '_' + idx + '" step="0.01" min="0" max="' + esc(String(wt || 100)) + '" ' +
              'data-bd-group="' + groupKey + '" data-bd-idx="' + idx + '" ' +
              'value="' + esc(String(sc)) + '" ' +
              'class="input input-xs input-bordered font-mono w-20 text-right" />' +
            '<span class="opacity-65 w-10">/ ' + wt + '</span>' +
          '</span>' +
        '</label>';
      }).join('');
      return '<div class="space-y-2">' +
        '<div class="font-mono text-xs font-bold uppercase opacity-75">' + esc(title) + '</div>' +
        rowsHtml +
      '</div>';
    }

    var lecPct = 60;
    var labPct = 40;
    if (bd && typeof bd === 'object') {
      var rawLecW = Number(bd.lectureWeight);
      var rawLabW = Number(bd.labWeight);
      if (!isNaN(rawLecW) && rawLecW > 0) lecPct = rawLecW <= 1 ? Math.round(rawLecW * 100) : Math.round(rawLecW);
      if (!isNaN(rawLabW) && rawLabW > 0) labPct = rawLabW <= 1 ? Math.round(rawLabW * 100) : Math.round(rawLabW);
      else if (lecPct > 0 && lecPct < 100) labPct = 100 - lecPct;
    }
    var lecRatio = lecPct / 100;
    var labRatio = labPct / 100;

    grid.innerHTML = renderGroup('Lecture Components (' + lecPct + '%)', 'lectureItems', bd.lectureItems || []) +
      renderGroup('Laboratory Components (' + labPct + '%)', 'labItems', bd.labItems || []);
    wrap.classList.remove('hidden');

    grid.querySelectorAll('input[data-bd-group]').forEach(function (inp) {
      inp.addEventListener('input', function () {
        if (!loadedGradeContext || !loadedGradeContext.breakdown) return;
        var grp = inp.getAttribute('data-bd-group');
        var idx = parseInt(inp.getAttribute('data-bd-idx'), 10);
        var subAttr = inp.getAttribute('data-bd-sub');
        var arr = loadedGradeContext.breakdown[grp];
        if (!Array.isArray(arr) || !arr[idx]) return;
        var comp = arr[idx];
        var val = parseFloat(inp.value);
        if (isNaN(val) || val < 0) val = 0;

        if (subAttr !== null) {
          var sIdx = parseInt(subAttr, 10);
          if (Array.isArray(comp.items) && comp.items[sIdx]) {
            comp.items[sIdx].score = round2Val(val);
            var rawSum = 0;
            var maxSum = 0;
            comp.items.forEach(function (s) {
              rawSum += Number(s.score) || 0;
              maxSum += Number(s.max) || 0;
            });
            comp.raw = round2Val(rawSum);
            comp.max = round2Val(maxSum);
            var wt = Number(comp.weight) || 0;
            comp.score = maxSum > 0 ? round2Val((rawSum / maxSum) * wt) : 0;
            var badge = grid.querySelector('[data-bd-weighted="' + grp + '-' + idx + '"]');
            if (badge) {
              badge.innerHTML = comp.score.toFixed(2) + ' / ' + wt +
                ' <span class="opacity-70">(' + esc(String(comp.raw)) + '/' + esc(String(comp.max)) + ')</span>';
            }
          }
        } else {
          comp.score = round2Val(val);
        }
        recalcTotalsFromBreakdown();
      });
    });
  }

  function cleanComponentLabel(raw) {
    return String(raw || 'Component')
      .replace(/\s*\/\s*/g, ' / ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function buildHumanizedBreakdownReply() {
    return formatHumanizedBreakdownReply({
      courseCode: (document.getElementById('admGrCourse').value || 'the course').trim(),
      lecture: (document.getElementById('admGrLec').value || '').trim(),
      laboratory: (document.getElementById('admGrLab').value || '').trim(),
      finalGrade: (document.getElementById('admGrFinal').value || '').trim(),
      transmuted: (document.getElementById('admGrTrans').value || '').trim(),
      remarks: (document.getElementById('admGrRem').value || '').trim(),
      breakdown: loadedGradeContext && loadedGradeContext.breakdown
    });
  }

  function formatHumanizedBreakdownReply(gradeData) {
    var g = gradeData || {};
    var course = String(g.courseCode || 'the course').trim();
    var lec = String(g.lecture !== undefined && g.lecture !== null ? g.lecture : '').trim();
    var lab = String(g.laboratory !== undefined && g.laboratory !== null ? g.laboratory : '').trim();
    var avg = String(g.finalGrade !== undefined && g.finalGrade !== null ? g.finalGrade : '').trim();
    var trans = String(g.transmuted || '').trim();
    var rem = String(g.remarks || '').trim();
    var bd = g.breakdown || null;

    var fmt2 = function (v) {
      var n = parseFloat(v);
      return isNaN(n) ? String(v || '') : n.toFixed(2);
    };
    var avgTxt = avg ? fmt2(avg) : '';
    var lecTxt = lec ? fmt2(lec) : '';
    var labTxt = lab ? fmt2(lab) : '';

    var hr = new Date().getHours();
    var greeting = hr < 12 ? 'Good morning,' : (hr < 18 ? 'Good afternoon,' : 'Good evening,');
    var lines = [];
    lines.push(greeting);
    lines.push('');
    lines.push('Here is the breakdown of your ' + course + ' grade so you can see how your final average of ' +
      (avgTxt ? avgTxt + '%' : 'your recorded average') +
      (trans ? ' (' + trans + (rem ? ', ' + rem : '') + ')' : '') + ' was computed.');

    function pushSection(title, arr) {
      if (!Array.isArray(arr) || !arr.length) return;
      lines.push('');
      lines.push(title);
      arr.forEach(function (it) {
        var lbl = cleanComponentLabel(it.label);
        var wt = Number(it.weight) || 0;
        var sc = Number(it.score);
        var scTxt = isNaN(sc) ? String(it.score || 0) : sc.toFixed(2);
        var rawPart = (it.raw !== undefined && it.max > 0) ? (' (' + it.raw + '/' + it.max + ' raw)') : '';
        lines.push('- ' + lbl + ' (' + wt + '%): ' + scTxt + '/' + wt + rawPart);
        if (Array.isArray(it.items) && it.items.length > 1) {
          it.items.forEach(function (s) {
            lines.push('    - ' + cleanComponentLabel(s.label || 'Item') + ': ' + s.score + '/' + s.max);
          });
        } else if (Array.isArray(it.items) && it.items.length === 1) {
          var onlyLbl = cleanComponentLabel(it.items[0].label || '');
          if (onlyLbl && onlyLbl.toLowerCase() !== lbl.toLowerCase()) {
            lines.push('    - ' + onlyLbl + ': ' + it.items[0].score + '/' + it.items[0].max);
          }
        }
      });
    }

    var rLecPct = 60;
    var rLabPct = 40;
    if (bd && typeof bd === 'object') {
      var rawRL = Number(bd.lectureWeight);
      var rawRB = Number(bd.labWeight);
      if (!isNaN(rawRL) && rawRL > 0) rLecPct = rawRL <= 1 ? Math.round(rawRL * 100) : Math.round(rawRL);
      if (!isNaN(rawRB) && rawRB > 0) rLabPct = rawRB <= 1 ? Math.round(rawRB * 100) : Math.round(rawRB);
      else if (rLecPct > 0 && rLecPct < 100) rLabPct = 100 - rLecPct;
    }
    var lecW = lec ? fmt2(round2Val(parseFloat(lec) * (rLecPct / 100))) : null;
    var labW = lab ? fmt2(round2Val(parseFloat(lab) * (rLabPct / 100))) : null;

    if (bd && (Array.isArray(bd.lectureItems) || Array.isArray(bd.labItems))) {
      var lecTitle = lecTxt
        ? (rLecPct === 100 && !labTxt
          ? ('Lecture (100% of Final Grade: ' + lecTxt + '%)')
          : ('Lecture (' + rLecPct + '% of Final Grade: ' + lecTxt + '%, or ' + lecW + '/' + rLecPct + ')'))
        : ('Lecture (' + rLecPct + '% of Final Grade)');
      var labTitle = labTxt
        ? ('Laboratory (' + rLabPct + '% of Final Grade: ' + labTxt + '%, or ' + labW + '/' + rLabPct + ')')
        : ('Laboratory (' + rLabPct + '% of Final Grade)');
      pushSection(lecTitle, bd.lectureItems);
      pushSection(labTitle, bd.labItems);
    }

    lines.push('');
    if (lecTxt && labTxt && avgTxt) {
      lines.push('Overall Average: ' + avgTxt + '% (' + lecW + ' Lecture + ' + labW + ' Laboratory)');
    } else if (avgTxt) {
      lines.push('Overall Average: ' + avgTxt + '%');
    }
    if (trans) {
      lines.push('Final Grade: ' + trans + (rem ? ' (' + rem + ')' : ''));
    }

    lines.push('');
    lines.push('Let me know if you have any questions about any of the items above.');
    lines.push('');
    lines.push('Best,');
    lines.push('Your Instructor');
    return lines.join('\n');
  }

  async function copyBreakdownReply() {
    if (!loadedGradeContext) {
      setAdmStatus('admUpdateGradeStatus', 'Load a student grade first before copying.', true);
      return;
    }
    var text = buildHumanizedBreakdownReply();
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(text);
      } else {
        var ta = document.createElement('textarea');
        ta.value = text;
        ta.className = 'fixed opacity-0 pointer-events-none';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      setAdmStatus('admUpdateGradeStatus', 'Copied breakdown reply for ' + (loadedGradeContext.aliasCode || 'student') + '.', false);
    } catch (err) {
      setAdmStatus('admUpdateGradeStatus', 'Could not copy to clipboard. Check browser permissions.', true);
    }
  }

  async function loadCurrentGrade() {
    var query = (document.getElementById('admGrSn').value || '').trim();
    var courseFilter = (document.getElementById('admGrCourse').value || '').trim().toUpperCase();
    if (!query) {
      setAdmStatus('admUpdateGradeStatus', 'Enter a Student # or Code first.', true);
      return;
    }
    var btn = document.getElementById('admLoadGradeBtn');
    await Api.withLoading(btn, 'Loading...', async function () {
      try {
        var res = await Api.apiPost({ action: 'adminLookupStudent', adminToken: Api.state.adminToken, query: query });
        if (!res.ok || !res.found) {
          setAdmStatus('admUpdateGradeStatus', res.error || 'Student not found.', true);
          return;
        }
        var grades = Array.isArray(res.grades) ? res.grades : [];
        var pick = courseFilter
          ? grades.find(function (g) { return String(g.courseCode || '').toUpperCase() === courseFilter; })
          : grades[0];
        if (!pick) {
          setAdmStatus('admUpdateGradeStatus', 'No existing grade row found for ' + (res.student.aliasCode || query) + '.', true);
          return;
        }
        document.getElementById('admGrCourse').value = pick.courseCode || '';
        document.getElementById('admGrLec').value = pick.lecture !== undefined && pick.lecture !== null ? String(pick.lecture) : '';
        document.getElementById('admGrLab').value = pick.laboratory !== undefined && pick.laboratory !== null ? String(pick.laboratory) : '';
        var midEl = document.getElementById('admGrMid');
        var finEl = document.getElementById('admGrFin');
        if (midEl) midEl.value = pick.midterm !== undefined && pick.midterm !== null ? String(pick.midterm) : '';
        if (finEl) finEl.value = pick.finals !== undefined && pick.finals !== null ? String(pick.finals) : '';
        document.getElementById('admGrFinal').value = pick.finalGrade !== undefined && pick.finalGrade !== null ? String(pick.finalGrade) : '';
        document.getElementById('admGrTrans').value = pick.transmuted || '';
        document.getElementById('admGrRem').value = pick.remarks || '';
        loadedGradeContext = {
          query: query.toUpperCase(),
          aliasCode: (res.student && res.student.aliasCode) || query,
          section: (res.student && res.student.section) || pick.section || '',
          courseCode: String(pick.courseCode || '').trim().toUpperCase(),
          breakdown: pick.breakdown ? JSON.parse(JSON.stringify(pick.breakdown)) : null
        };
        renderAdminBreakdownEditor(loadedGradeContext.breakdown);
        var copyBdBtn = document.getElementById('admCopyBreakdownBtn');
        if (copyBdBtn) copyBdBtn.disabled = false;
        setAdmStatus('admUpdateGradeStatus', 'Loaded ' + pick.courseCode + ' for ' + (res.student.aliasCode || query) + '.', false);
      } catch (err) {
        setAdmStatus('admUpdateGradeStatus', 'Connection error loading current grade.', true);
      }
    });
  }

  async function submitUpdateGrade(e) {
    e.preventDefault();
    var btn = document.getElementById('admSaveGradeBtn');
    await Api.withLoading(btn, 'Saving grade...', async function () {
      try {
        var midEl = document.getElementById('admGrMid');
        var finEl = document.getElementById('admGrFin');
        var reqBody = {
          action: 'adminUpdateGrade',
          adminToken: Api.state.adminToken,
          studentNumber: document.getElementById('admGrSn').value.trim(),
          courseCode: document.getElementById('admGrCourse').value.trim(),
          lecture: document.getElementById('admGrLec').value.trim(),
          laboratory: document.getElementById('admGrLab').value.trim(),
          midterm: midEl ? midEl.value.trim() : '',
          finals: finEl ? finEl.value.trim() : '',
          finalGrade: document.getElementById('admGrFinal').value.trim(),
          transmuted: document.getElementById('admGrTrans').value.trim(),
          remarks: document.getElementById('admGrRem').value.trim()
        };
        var curSnUpper = reqBody.studentNumber.toUpperCase();
        var curCourseUpper = reqBody.courseCode.toUpperCase();
        if (
          loadedGradeContext &&
          loadedGradeContext.breakdown &&
          (curSnUpper === loadedGradeContext.query || curSnUpper === String(loadedGradeContext.aliasCode || '').toUpperCase()) &&
          curCourseUpper === loadedGradeContext.courseCode
        ) {
          reqBody.breakdown = loadedGradeContext.breakdown;
        }
        var res = await Api.apiPost(reqBody);
        if (!res.ok) {
          setAdmStatus('admUpdateGradeStatus', res.error || 'Could not save grade.', true);
          return;
        }
        setAdmStatus('admUpdateGradeStatus', (res.updated ? 'Updated ' : 'Added ') + 'grade for ' + res.aliasCode + '.', false);
        await refreshAdminOverview();
      } catch (err) {
        setAdmStatus('admUpdateGradeStatus', 'Connection error saving grade.', true);
      }
    });
  }

  function wireEvents() {
    var fAdmin = document.getElementById('formAdminLogin');
    if (fAdmin) fAdmin.addEventListener('submit', submitAdminLogin);

    var fSettings = document.getElementById('formAdminSettings');
    if (fSettings) fSettings.addEventListener('submit', saveAdminSettings);

    var fPass = document.getElementById('formAdminPasscode');
    if (fPass) fPass.addEventListener('submit', submitAdminPasscodeChange);

    var fUpStu = document.getElementById('formAdminUpsertStudent');
    if (fUpStu) fUpStu.addEventListener('submit', submitUpsertStudent);

    var fUpGr = document.getElementById('formAdminUpdateGrade');
    if (fUpGr) fUpGr.addEventListener('submit', submitUpdateGrade);

    var loadGrBtn = document.getElementById('admLoadGradeBtn');
    if (loadGrBtn) loadGrBtn.addEventListener('click', loadCurrentGrade);

    var copyBdBtn = document.getElementById('admCopyBreakdownBtn');
    if (copyBdBtn) copyBdBtn.addEventListener('click', copyBreakdownReply);

    ['admGrSn', 'admGrCourse'].forEach(function (id) {
      var el = document.getElementById(id);
      if (el) {
        el.addEventListener('input', function () {
          if (!loadedGradeContext) return;
          var curSn = (document.getElementById('admGrSn').value || '').trim().toUpperCase();
          var curCourse = (document.getElementById('admGrCourse').value || '').trim().toUpperCase();
          var matchesStu = curSn === loadedGradeContext.query || curSn === String(loadedGradeContext.aliasCode || '').toUpperCase();
          if (!matchesStu || (curCourse && curCourse !== loadedGradeContext.courseCode)) {
            loadedGradeContext = null;
            var bdWrap = document.getElementById('admBreakdownWrap');
            var bdGrid = document.getElementById('admBreakdownGrid');
            if (bdWrap) bdWrap.classList.add('hidden');
            if (bdGrid) bdGrid.innerHTML = '';
            if (copyBdBtn) copyBdBtn.disabled = true;
          }
        });
      }
    });

    var reunlockBannerBtn = document.getElementById('admReunlockBannerBtn');
    if (reunlockBannerBtn) {
      reunlockBannerBtn.addEventListener('click', openAdminLoginModal);
    }

    document.querySelectorAll('[data-adm-tab]').forEach(function (el) {
      el.addEventListener('click', function () {
        switchAdminSubTab(el.getAttribute('data-adm-tab'));
      });
    });

    document.querySelectorAll('[data-adm-scroll]').forEach(function (el) {
      el.addEventListener('click', function () {
        var targetId = el.getAttribute('data-adm-scroll');
        var targetEl = targetId ? document.getElementById(targetId) : null;
        if (targetEl) scrollElIntoView(targetEl, 'start');
      });
    });

    var importModeEl = document.getElementById('admImportMode');
    if (importModeEl) {
      var syncReplaceWarn = function () {
        var warnEl = document.getElementById('admImportReplaceWarn');
        if (warnEl) warnEl.classList.toggle('hidden', importModeEl.value !== 'replaceAll');
      };
      importModeEl.addEventListener('change', syncReplaceWarn);
      syncReplaceWarn();
    }

    var previewLookupBtn = document.getElementById('admPreviewSigBtn');
    if (previewLookupBtn) {
      previewLookupBtn.addEventListener('click', function () {
        var q = (document.getElementById('admResetStudentQuery').value || '').trim();
        if (!q) { setAdmStatus('admResetStudentStatus', 'Enter a Student Number or Code first.', true); return; }
        openSigInspectModal(q);
      });
    }

    var rejSigBtn = document.getElementById('sigInspectRejectBtn');
    if (rejSigBtn) rejSigBtn.addEventListener('click', function () { showSigRejectConfirm(true); });
    var rejSigCancelBtn = document.getElementById('sigInspectCancelRejectBtn');
    if (rejSigCancelBtn) rejSigCancelBtn.addEventListener('click', function () { showSigRejectConfirm(false); });
    var rejSigConfirmBtn = document.getElementById('sigInspectConfirmRejectBtn');
    if (rejSigConfirmBtn) rejSigConfirmBtn.addEventListener('click', rejectInspectedSignature);
    var sigModal = document.getElementById('sigInspectModal');
    if (sigModal) sigModal.addEventListener('close', function () { showSigRejectConfirm(false); });

    var rosterSearchInput = document.getElementById('rosterSearchInput');
    if (rosterSearchInput) {
      var onRosterSearch = Api.debounce(function () {
        rosterSearch = rosterSearchInput.value.trim();
        renderRosterTable();
      }, 150);
      rosterSearchInput.addEventListener('input', onRosterSearch);
    }

    var rosterCopyBtn = document.getElementById('rosterCopyReminderBtn');
    if (rosterCopyBtn) rosterCopyBtn.addEventListener('click', copyUnsignedReminderTemplate);

    var rosterBody = document.getElementById('rosterModalBody');
    if (rosterBody) {
      rosterBody.addEventListener('click', function (e) {
        var b = e.target.closest('button[data-preview-sig]');
        if (b) {
          openSigInspectModal(b.getAttribute('data-preview-sig'));
          return;
        }
        var rBtn = e.target.closest('button[data-roster-reset]');
        if (rBtn) {
          var rCode = rBtn.getAttribute('data-roster-reset');
          var dlgR = document.getElementById('sectionRosterModal');
          if (dlgR && dlgR.open) dlgR.close();
          switchAdminSubTab('studentsDates');
          var rIn = document.getElementById('admResetStudentQuery');
          if (rIn) { rIn.value = rCode; rIn.focus(); }
          return;
        }
        var gBtn = e.target.closest('button[data-roster-grade]');
        if (gBtn) {
          var gCode = gBtn.getAttribute('data-roster-grade');
          var dlgG = document.getElementById('sectionRosterModal');
          if (dlgG && dlgG.open) dlgG.close();
          switchAdminSubTab('studentsDates');
          var gCourse = document.getElementById('admGrCourse');
          if (gCourse) gCourse.value = '';
          var gIn = document.getElementById('admGrSn');
          if (gIn) { gIn.value = gCode; gIn.focus(); }
          loadCurrentGrade();
        }
      });
      rosterBody.addEventListener('change', function (e) {
        if (e.target && e.target.classList.contains('roster-row-cb')) {
          updateRosterBulkBar();
        }
      });
    }

    var rosterSelectAll = document.getElementById('rosterSelectAllCb');
    if (rosterSelectAll) {
      rosterSelectAll.addEventListener('change', function () {
        document.querySelectorAll('#rosterModalBody .roster-row-cb').forEach(function (cb) {
          cb.checked = rosterSelectAll.checked;
        });
        updateRosterBulkBar();
      });
    }
    var bulkResetBtn = document.getElementById('rosterBulkResetBtn');
    if (bulkResetBtn) bulkResetBtn.addEventListener('click', function () { runBulkRosterStatus('UNCLAIMED', 'rosterBulkResetBtn'); });
    var bulkDisableBtn = document.getElementById('rosterBulkDisableBtn');
    if (bulkDisableBtn) bulkDisableBtn.addEventListener('click', function () { runBulkRosterStatus('DISABLED', 'rosterBulkDisableBtn'); });
    var bulkEnableBtn = document.getElementById('rosterBulkEnableBtn');
    if (bulkEnableBtn) bulkEnableBtn.addEventListener('click', function () { runBulkRosterStatus('ACTIVE', 'rosterBulkEnableBtn'); });

    var btnMap = {
      admExportCsvBtn: exportAdminProgressCsv,
      admRefreshOverviewBtn: refreshAdminOverview,
      admLockBtn: logoutAdmin,
      admRunImportBtn: runBrowserImport,
      admRunStampBtn: runBrowserStamper,
      admRetryMarkStampedBtn: retryMarkStamped,
      admRunResetBtn: runSemesterRollover,
      admLoadAttBtn: loadAdminAttendance,
      admLookupStudentBtn: runAdminLookupStudent,
      admResetStudentBtn: runAdminResetStudent,
      admLoadFeedbackBtn: function () { loadAdminFeedback(true); },
      admBulkReviewFbBtn: runBulkReviewFeedback,
      admFeedbackPrevBtn: function () {
        if (feedbackOffset > 0) {
          feedbackOffset = Math.max(0, feedbackOffset - feedbackLimit);
          loadAdminFeedback(false);
        }
      },
      admFeedbackNextBtn: function () {
        if (feedbackHasMore) {
          feedbackOffset += feedbackLimit;
          loadAdminFeedback(false);
        }
      },
      admLoadAuditBtn: function () { loadAdminAuditLog(false); },
      admAuditLoadMoreBtn: function () { loadAdminAuditLog(true); },
      admAuditExportCsvBtn: exportAuditLogCsv,
      admDrainTrashBtn: drainDriveTrashQueue,
      rosterExportCsvBtn: exportFilteredRosterCsv
    };
    Object.keys(btnMap).forEach(function (id) {
      var el = document.getElementById(id);
      if (el) el.addEventListener('click', btnMap[id]);
    });

    var quickChips = document.getElementById('admAuditQuickChips');
    if (quickChips) {
      quickChips.addEventListener('click', function (e) {
        var b = e.target.closest('button');
        if (!b) return;
        quickChips.querySelectorAll('button').forEach(function (chip) {
          var isAct = chip === b;
          chip.setAttribute('aria-pressed', isAct ? 'true' : 'false');
          if (!chip.hasAttribute('data-audit-status-chip')) {
            chip.classList.toggle('btn-neutral', isAct);
            chip.classList.toggle('portal-btn', !isAct);
          }
        });
        var actIn = document.getElementById('admAuditActionFilter');
        var stIn = document.getElementById('admAuditStatusFilter');
        if (b.hasAttribute('data-audit-chip')) {
          if (actIn) actIn.value = b.getAttribute('data-audit-chip') || '';
          if (stIn) stIn.value = '';
          loadAdminAuditLog(false);
        } else if (b.hasAttribute('data-audit-status-chip')) {
          if (actIn) actIn.value = '';
          if (stIn) stIn.value = b.getAttribute('data-audit-status-chip') || '';
          loadAdminAuditLog(false);
        }
      });
    }

    var auditBody = document.getElementById('admAuditLogBody');
    if (auditBody) {
      auditBody.addEventListener('click', function (e) {
        var b = e.target.closest('button[data-audit-actor]');
        if (!b) return;
        var code = b.getAttribute('data-audit-actor');
        switchAdminSubTab('studentsDates');
        var qIn = document.getElementById('admResetStudentQuery');
        if (qIn) { qIn.value = code; qIn.focus(); }
        runAdminLookupStudent();
      });
    }

    // Keyboard shortcuts: Alt+1..5 switches Admin sub-tabs; '/' focuses active search input
    document.addEventListener('keydown', function (e) {
      if (!Api.state.adminToken || Api.state.activeView !== 'admin') return;
      var tag = (e.target && e.target.tagName) ? e.target.tagName.toUpperCase() : '';
      if (e.altKey && !e.ctrlKey && !e.metaKey) {
        var tabMap = { '1': 'overview', '2': 'importStamp', '3': 'studentsDates', '4': 'inquiriesFeedback', '5': 'settingsLogs' };
        if (tabMap[e.key]) {
          e.preventDefault();
          switchAdminSubTab(tabMap[e.key]);
        }
      } else if (e.key === '/' && tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'SELECT') {
        var dlg = document.getElementById('sectionRosterModal');
        var settingsPanel = document.getElementById('admPanel_settingsLogs');
        var targetInput = (dlg && dlg.open)
          ? document.getElementById('rosterSearchInput')
          : ((settingsPanel && !settingsPanel.classList.contains('hidden'))
              ? document.getElementById('admAuditActionFilter')
              : document.getElementById('admResetStudentQuery'));
        if (targetInput && !targetInput.closest('.hidden')) {
          e.preventDefault();
          targetInput.focus();
        }
      }
    });

    var attSel = document.getElementById('admAttSection');
    if (attSel) attSel.addEventListener('change', loadAdminAttendance);

    var attList = document.getElementById('admAttList');
    if (attList) attList.addEventListener('click', handleAttendanceClick);

    var fbList = document.getElementById('admFeedbackList');
    if (fbList) fbList.addEventListener('click', handleFeedbackClick);

    var fbCatBar = document.getElementById('admFbCategoryBar');
    if (fbCatBar) {
      fbCatBar.addEventListener('click', function (e) {
        var b = e.target.closest('button[data-fbcat]');
        if (!b) return;
        feedbackCategory = b.getAttribute('data-fbcat');
        loadAdminFeedback(true);
      });
    }

    var fbFilterBar = document.getElementById('admFeedbackFilterBar');
    if (fbFilterBar) {
      fbFilterBar.addEventListener('click', function (e) {
        var b = e.target.closest('button[data-fbfilter]');
        if (!b) return;
        feedbackFilter = b.getAttribute('data-fbfilter');
        loadAdminFeedback(true);
      });
    }

    var replyForm = document.getElementById('adminReplyForm');
    if (replyForm) replyForm.addEventListener('submit', submitAdminReplyForm);
    var replyDoneBtn = document.getElementById('admReplyDoneCloseBtn');
    if (replyDoneBtn) {
      replyDoneBtn.addEventListener('click', function () {
        var dlg = document.getElementById('adminReplyModal');
        if (dlg && dlg.open) dlg.close();
      });
    }
    var replyInsertBdBtn = document.getElementById('admReplyInsertBdBtn');
    if (replyInsertBdBtn) replyInsertBdBtn.addEventListener('click', insertReplyBreakdown);
    var replyCopyBdBtn = document.getElementById('admReplyCopyBdBtn');
    if (replyCopyBdBtn) replyCopyBdBtn.addEventListener('click', copyReplyBreakdown);
    var replyMsgEl = document.getElementById('admReplyMessage');
    var replyCntEl = document.getElementById('admReplyCharCount');
    if (replyMsgEl && replyCntEl) {
      replyMsgEl.addEventListener('input', function () {
        replyCntEl.textContent = replyMsgEl.value.length + ' / 2000';
      });
    }

    var secBody = document.getElementById('adminSectionsBody');
    if (secBody) {
      secBody.addEventListener('click', function (e) {
        var b = e.target.closest('button[data-roster-sec]');
        if (!b) return;
        openSectionRosterModal(b.getAttribute('data-roster-sec'));
      });
    }

    var rosterBar = document.getElementById('rosterFilterBar');
    if (rosterBar) {
      rosterBar.addEventListener('click', function (e) {
        var b = e.target.closest('button[data-rfilter]');
        if (!b) return;
        rosterFilter = b.getAttribute('data-rfilter');
        renderRosterTable();
      });
    }
  }

  global.PortalAdmin = {
    wireEvents: wireEvents,
    openAdminLoginModal: openAdminLoginModal,
    submitAdminLogin: submitAdminLogin,
    refreshAdminOverview: refreshAdminOverview,
    renderAdminOverview: renderAdminOverview,
    startSessionCountdown: startSessionCountdown,
    logoutAdmin: logoutAdmin
  };
})(window);
