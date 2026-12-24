/**
 * docs/js/student.js
 * Student authentication, First-Time Sign-Up (section dropdown + Confirm PIN),
 * Forgot/Change PIN, Grade Breakdown explainability, CEIT/Attendance signing checklist,
 * and complete shared-PC logout cleanup.
 */
(function (global) {
  'use strict';

  var Api = global.PortalApi;
  var Sig = global.PortalSignature;
  var esc = Api.esc;

  function buildSafeMailto(email, subject, body) {
    var clean = String(email || '').trim();
    if (!/^[^\s@?&#]+@[^\s@?&#]+\.[^\s@?&#]{2,}$/.test(clean)) return '';
    return 'mailto:' + clean + '?subject=' + encodeURIComponent(subject) + '&body=' + encodeURIComponent(body);
  }

  function populateSignupSections(sections) {
    var sel = document.getElementById('suSectionSelect');
    var custom = document.getElementById('suSectionCustom');
    var lbl = document.getElementById('suSectionLabel');
    if (!sel) return;
    var list = Array.isArray(sections) ? sections.filter(Boolean) : [];
    if (!list.length) {
      sel.classList.add('hidden');
      if (custom) {
        custom.classList.remove('hidden');
        custom.required = true;
      }
      if (lbl) lbl.setAttribute('for', 'suSectionCustom');
      return;
    }
    sel.classList.remove('hidden');
    sel.innerHTML = '<option value="">Select section...</option>' +
      list.map(function (s) { return '<option value="' + esc(s) + '">' + esc(s) + '</option>'; }).join('') +
      '<option value="__OTHER__">Other (type manually)</option>';
    if (custom) {
      var userTypingCustom = document.activeElement === custom || Boolean(custom.value.trim());
      if (!userTypingCustom) {
        custom.classList.add('hidden');
        custom.required = false;
      } else {
        sel.value = '__OTHER__';
      }
    }
    if (lbl) lbl.setAttribute('for', (custom && !custom.classList.contains('hidden')) ? 'suSectionCustom' : 'suSectionSelect');
  }

  function getSignupSectionValue() {
    var sel = document.getElementById('suSectionSelect');
    var custom = document.getElementById('suSectionCustom');
    if (sel && !sel.classList.contains('hidden')) {
      if (sel.value === '__OTHER__') return custom ? custom.value.trim() : '';
      return sel.value.trim();
    }
    return custom ? custom.value.trim() : '';
  }

  function setAuthMode(mode) {
    var modes = ['login', 'signup', 'reset'];
    modes.forEach(function (m) {
      var form = document.getElementById('form' + m.charAt(0).toUpperCase() + m.slice(1));
      var btn = document.getElementById('modeBtn' + m.charAt(0).toUpperCase() + m.slice(1));
      if (form) form.classList.toggle('hidden', m !== mode);
      if (btn) {
        btn.classList.toggle('btn-neutral', m === mode);
        btn.classList.toggle('portal-btn', m !== mode);
        btn.setAttribute('aria-pressed', m === mode ? 'true' : 'false');
      }
    });
    Api.setInlineBox('authError', '');
    Api.setInlineBox('authInfo', '');

    if (mode === 'signup') {
      var meta = Api.state.publicData && Api.state.publicData.meta;
      var reqOtp = Boolean(meta && meta.requireEmailOtpOnSignup);
      var otpBlock = document.getElementById('suOtpBlock');
      var otpInput = document.getElementById('suOtp');
      if (otpBlock) otpBlock.classList.toggle('hidden', !reqOtp);
      if (otpInput) otpInput.required = reqOtp;
      var domHint = document.getElementById('suDomainHint');
      if (domHint && meta && meta.allowedEmailDomain) {
        domHint.textContent = '@' + meta.allowedEmailDomain;
      }
    }
  }

  function openAuthModal(mode) {
    var m = mode || 'login';
    setAuthMode(m);
    var dlg = document.getElementById('authModal');
    if (dlg && typeof dlg.showModal === 'function') dlg.showModal();
    var focusId = m === 'signup' ? 'suSn' : (m === 'reset' ? 'rstSn' : 'loginSn');
    var first = document.getElementById(focusId);
    if (first && typeof first.focus === 'function') first.focus();
  }

  function openChangePinModal() {
    Api.setInlineBox('cpError', '');
    Api.setInlineBox('cpSuccess', '');
    ['cpCurrentPin', 'cpNewPin', 'cpConfirmPin'].forEach(function (id) {
      var el = document.getElementById(id);
      if (el) el.value = '';
    });
    var dlg = document.getElementById('changePinModal');
    if (dlg && typeof dlg.showModal === 'function') dlg.showModal();
    var first = document.getElementById('cpCurrentPin');
    if (first && typeof first.focus === 'function') first.focus();
  }

  async function performStudentLogin(sn, pin, errBoxId, btn, closeModal) {
    Api.setInlineBox(errBoxId, '');
    if (!sn) {
      Api.setInlineBox(errBoxId, 'Please enter your Student Number.');
      return;
    }
    if (!/^\d{6}$/.test(pin)) {
      Api.setInlineBox(errBoxId, 'Please enter your 6-digit numeric PIN.');
      return;
    }
    await Api.withLoading(btn, 'Signing in...', async function () {
      try {
        var res = await Api.apiPost({ action: 'login', studentNumber: sn, pin: pin });
        if (!res.ok) {
          Api.setInlineBox(errBoxId, res.error || 'Sign-in failed.');
          return;
        }
        applyStudentSession(res.token, res);
        ['inlineLoginPin', 'loginPin'].forEach(function (id) {
          var pinEl = document.getElementById(id);
          if (pinEl) pinEl.value = '';
        });
        if (closeModal) {
          var dlg = document.getElementById('authModal');
          if (dlg && dlg.open) dlg.close();
        }
        var target = res.gradesLocked ? 'signing' : 'grades';
        if (global.PortalApp) global.PortalApp.switchView(target);
      } catch (err) {
        Api.setInlineBox(errBoxId, 'Connection error. Please try again.');
      }
    });
  }

  async function submitInlineLogin(e) {
    e.preventDefault();
    var sn = (document.getElementById('inlineLoginSn').value || '').trim();
    var pin = (document.getElementById('inlineLoginPin').value || '').trim();
    await performStudentLogin(sn, pin, 'inlineLoginError', document.getElementById('submitInlineLoginBtn'), false);
  }

  async function submitStudentLogin(e) {
    e.preventDefault();
    var sn = (document.getElementById('loginSn').value || '').trim();
    var pin = (document.getElementById('loginPin').value || '').trim();
    await performStudentLogin(sn, pin, 'authError', document.getElementById('submitLoginBtn'), true);
  }

  function startOtpCooldown(btn, seconds) {
    if (!btn) return;
    var rem = Number(seconds) || 30;
    var orig = btn.dataset.origLabel || btn.textContent || 'Send Code';
    btn.dataset.origLabel = orig;
    btn.disabled = true;
    btn.textContent = 'Resend (' + rem + 's)';
    var id = setInterval(function () {
      rem--;
      if (rem <= 0) {
        clearInterval(id);
        btn.disabled = false;
        btn.textContent = orig;
      } else {
        btn.textContent = 'Resend (' + rem + 's)';
      }
    }, 1000);
  }

  async function requestSignupOtp() {
    Api.setInlineBox('authError', '');
    Api.setInlineBox('authInfo', '');
    var sn = document.getElementById('suSn').value.trim();
    var sec = getSignupSectionValue();
    var ln = document.getElementById('suLastName').value.trim();
    var em = document.getElementById('suEmail').value.trim();
    if (!sn || !sec || !ln || !em) {
      Api.setInlineBox('authError', 'Fill in your Student Number, Section, Last Name, and CvSU Email before requesting a code.');
      return;
    }
    var btn = document.getElementById('suReqOtpBtn');
    await Api.withLoading(btn, 'Sending code...', async function () {
      try {
        var res = await Api.apiPost({
          action: 'requestSignupOtp',
          studentNumber: sn,
          section: sec,
          lastName: ln,
          email: em
        });
        if (!res.ok) Api.setInlineBox('authError', res.error || 'Could not send activation code.');
        else {
          Api.setInlineBox('authInfo', res.message || 'Activation code sent.');
          startOtpCooldown(btn, res.cooldownSeconds || 30);
        }
      } catch (err) {
        Api.setInlineBox('authError', 'Connection error while sending code.');
      }
    });
  }

  async function submitStudentSignup(e) {
    e.preventDefault();
    Api.setInlineBox('authError', '');
    Api.setInlineBox('authInfo', '');
    var pin = document.getElementById('suPin').value.trim();
    var confirmPin = document.getElementById('suConfirmPin').value.trim();
    if (pin !== confirmPin) {
      Api.setInlineBox('authError', 'PIN and Confirm PIN do not match.');
      return;
    }
    var section = getSignupSectionValue();
    if (!section) {
      Api.setInlineBox('authError', 'Please select or enter your section.');
      return;
    }
    var consentEl = document.getElementById('suPrivacyConsent');
    if (consentEl && !consentEl.checked) {
      Api.setInlineBox('authError', 'Please agree to the Privacy Policy and Terms & Conditions to activate your account.');
      consentEl.focus();
      return;
    }
    var btn = document.getElementById('submitSignupBtn');
    await Api.withLoading(btn, 'Activating...', async function () {
      try {
        var res = await Api.apiPost({
          action: 'signup',
          studentNumber: document.getElementById('suSn').value.trim(),
          section: section,
          lastName: document.getElementById('suLastName').value.trim(),
          email: document.getElementById('suEmail').value.trim(),
          pin: pin,
          otp: (document.getElementById('suOtp').value || '').trim(),
          privacyConsent: Boolean(consentEl && consentEl.checked)
        });
        if (!res.ok) {
          Api.setInlineBox('authError', res.error || 'Sign-up failed.');
          return;
        }
        applyStudentSession(res.token, res);
        var dlg = document.getElementById('authModal');
        if (dlg && dlg.open) dlg.close();
        if (global.PortalApp) global.PortalApp.switchView(res.gradesLocked ? 'signing' : 'grades');
      } catch (err) {
        Api.setInlineBox('authError', 'Connection error during sign-up.');
      }
    });
  }

  async function requestRecoveryOtp() {
    Api.setInlineBox('authError', '');
    Api.setInlineBox('authInfo', '');
    var sn = document.getElementById('rstSn').value.trim();
    if (!sn) {
      Api.setInlineBox('authError', 'Enter your Student Number before requesting a code.');
      return;
    }
    var btn = document.getElementById('rstReqOtpBtn');
    await Api.withLoading(btn, 'Sending code...', async function () {
      try {
        var res = await Api.apiPost({
          action: 'requestOtp',
          studentNumber: sn
        });
        if (!res.ok) Api.setInlineBox('authError', res.error || 'Could not send verification code.');
        else {
          Api.setInlineBox('authInfo', res.message || 'Verification code sent.');
          startOtpCooldown(btn, res.cooldownSeconds || 30);
        }
      } catch (err) {
        Api.setInlineBox('authError', 'Connection error while requesting code.');
      }
    });
  }

  async function submitPinReset(e) {
    e.preventDefault();
    Api.setInlineBox('authError', '');
    var newPin = document.getElementById('rstNewPin').value.trim();
    var confirmPin = document.getElementById('rstConfirmPin').value.trim();
    if (newPin !== confirmPin) {
      Api.setInlineBox('authError', 'New PIN and Confirm PIN do not match.');
      return;
    }
    var btn = document.getElementById('submitResetBtn');
    await Api.withLoading(btn, 'Resetting PIN...', async function () {
      try {
        var res = await Api.apiPost({
          action: 'resetPinWithOtp',
          studentNumber: document.getElementById('rstSn').value.trim(),
          otp: document.getElementById('rstOtp').value.trim(),
          newPin: newPin
        });
        if (!res.ok) {
          Api.setInlineBox('authError', res.error || 'PIN reset failed.');
          return;
        }
        applyStudentSession(res.token, res);
        var dlg = document.getElementById('authModal');
        if (dlg && dlg.open) dlg.close();
        if (global.PortalApp) global.PortalApp.switchView(res.gradesLocked ? 'signing' : 'grades');
      } catch (err) {
        Api.setInlineBox('authError', 'Connection error during PIN reset.');
      }
    });
  }

  async function submitChangePin(e) {
    e.preventDefault();
    Api.setInlineBox('cpError', '');
    Api.setInlineBox('cpSuccess', '');
    var newPin = document.getElementById('cpNewPin').value.trim();
    var confirmPin = document.getElementById('cpConfirmPin').value.trim();
    if (newPin !== confirmPin) {
      Api.setInlineBox('cpError', 'New PIN and Confirm PIN do not match.');
      return;
    }
    var btn = document.getElementById('submitChangePinBtn');
    await Api.withLoading(btn, 'Updating PIN...', async function () {
      try {
        var res = await Api.apiPost({
          action: 'changePin',
          token: Api.state.studentToken,
          currentPin: document.getElementById('cpCurrentPin').value.trim(),
          newPin: newPin
        });
        if (!res.ok) {
          Api.setInlineBox('cpError', res.error || 'Could not update PIN.');
          return;
        }
        if (res.token) {
          Api.state.studentToken = res.token;
          try { sessionStorage.setItem(Api.storagePrefix + 'studentToken', res.token); } catch (err) {}
          startStudentSessionTimer(res.token);
        }
        Api.setInlineBox('cpSuccess', res.message || 'PIN updated successfully.');
        ['cpCurrentPin', 'cpNewPin', 'cpConfirmPin'].forEach(function (id) {
          var el = document.getElementById(id);
          if (el) el.value = '';
        });
      } catch (err) {
        Api.setInlineBox('cpError', 'Connection error while updating PIN.');
      }
    });
  }

  function parseTokenExpiryMs(token) {
    try {
      var dot = String(token || '').indexOf('.');
      if (dot <= 0) return 0;
      var b64 = String(token).slice(0, dot).replace(/-/g, '+').replace(/_/g, '/');
      while (b64.length % 4) b64 += '=';
      var decoded = atob(b64);
      var parts = decoded.split('|');
      return parts.length >= 2 ? (Number(parts[1]) || 0) : 0;
    } catch (e) {
      return 0;
    }
  }

  var studentTimerId = null;
  var studentWarnedExpiry = false;

  function stopStudentSessionTimer() {
    if (studentTimerId) {
      clearInterval(studentTimerId);
      studentTimerId = null;
    }
    studentWarnedExpiry = false;
    var el = document.getElementById('studentSessionTimer');
    if (el) {
      el.textContent = '';
      el.classList.add('hidden');
    }
  }

  var studentLastActivityMs = Date.now();
  var STUDENT_IDLE_MS = 30 * 60 * 1000;
  if (typeof window !== 'undefined') {
    ['pointerdown', 'keydown'].forEach(function (evName) {
      window.addEventListener(evName, function () { studentLastActivityMs = Date.now(); }, { passive: true });
    });
  }

  function startStudentSessionTimer(token) {
    stopStudentSessionTimer();
    studentLastActivityMs = Date.now();
    var expMs = parseTokenExpiryMs(token);
    var el = document.getElementById('studentSessionTimer');
    if (!expMs || !el) return;
    function tick() {
      var rem = Math.max(0, Math.floor((expMs - Date.now()) / 1000));
      var idleExpired = (Date.now() - studentLastActivityMs) >= STUDENT_IDLE_MS;
      if (!Api.state.studentToken) {
        stopStudentSessionTimer();
        return;
      }
      if (rem <= 0 || idleExpired) {
        stopStudentSessionTimer();
        logoutStudent();
        Api.showGlobalAlert(
          idleExpired
            ? 'Signed out automatically after 30 minutes of inactivity.'
            : 'Your session expired. Please sign in again.',
          'warning'
        );
        return;
      }
      var mins = Math.ceil(rem / 60);
      el.textContent = mins <= 2 ? '< 2m left' : (mins + 'm left');
      el.classList.remove('badge-error', 'badge-soft', 'cursor-pointer', 'hidden');
      el.classList.add('badge-ghost');
      el.onclick = null;
      if (rem <= 300 && !studentWarnedExpiry) {
        studentWarnedExpiry = true;
        Api.showGlobalAlert('Your session expires in under 5 minutes. Save your work soon.', 'warning');
      }
    }
    tick();
    studentTimerId = setInterval(tick, 15000);
  }

  function applyStudentSession(token, data) {
    Api.state.studentToken = token || Api.state.studentToken;
    Api.state.studentData = data;
    try {
      if (Api.state.studentToken) {
        sessionStorage.setItem(Api.storagePrefix + 'studentToken', Api.state.studentToken);
      }
    } catch (err) {}
    startStudentSessionTimer(Api.state.studentToken);

    var stu = data.student || {};
    var badge = document.getElementById('sessionBadge');
    if (badge) {
      badge.textContent = (stu.aliasCode || 'Student') + (stu.section ? ' · ' + stu.section : '');
      badge.classList.remove('hidden');
    }
    document.getElementById('openLoginBtn').classList.add('hidden');
    var signInHdrBtn = document.getElementById('openSignInHdrBtn');
    if (signInHdrBtn) signInHdrBtn.classList.add('hidden');
    document.getElementById('openChangePinBtn').classList.remove('hidden');
    document.getElementById('logoutBtn').classList.remove('hidden');

    renderStudentGrades(data);
    renderSigningView(data);
    Sig.updatePreviewDom();
    if (global.PortalApp && typeof global.PortalApp.syncMainTabBarVisibility === 'function') {
      global.PortalApp.syncMainTabBarVisibility();
    }

    sigPreviewFetchedForToken = '';
  }

  var sigPreviewFetchedForToken = '';

  function ensureSavedSignaturePreview() {
    var stu = Api.state.studentData && Api.state.studentData.student;
    if (!stu || !stu.hasSignature || !Api.state.studentToken || Sig.getDataUrl()) return;
    if (sigPreviewFetchedForToken === Api.state.studentToken) return;
    sigPreviewFetchedForToken = Api.state.studentToken;
    Api.apiPost({ action: 'getMySignature', token: Api.state.studentToken }).then(function (r) {
      if (r && r.ok && r.dataUrl) Sig.setSavedPreviewUrl(r.dataUrl);
      else sigPreviewFetchedForToken = '';
    }).catch(function () { sigPreviewFetchedForToken = ''; });
  }

  async function logoutStudent() {
    stopStudentSessionTimer();
    var tok = Api.state.studentToken;
    Api.state.studentToken = '';
    Api.state.studentData = null;
    try { sessionStorage.removeItem(Api.storagePrefix + 'studentToken'); } catch (err) {}

    // Fire-and-forget server-side token revocation
    if (tok) {
      Api.apiPost({ action: 'logout', token: tok }).catch(function () {});
    }

    // Complete shared-PC DOM & canvas cleanup
    Sig.resetAll();
    [
      'inlineLoginSn', 'inlineLoginPin', 'loginSn', 'loginPin',
      'suSn', 'suSectionCustom', 'suLastName', 'suEmail', 'suPin', 'suConfirmPin', 'suOtp',
      'rstSn', 'rstOtp', 'rstNewPin', 'rstConfirmPin',
      'cpCurrentPin', 'cpNewPin', 'cpConfirmPin',
      'wiLec', 'wiLab', 'giMessage', 'giStudentName'
    ].forEach(function (id) {
      var el = document.getElementById(id);
      if (el) el.value = '';
    });
    var suSel = document.getElementById('suSectionSelect');
    if (suSel) suSel.selectedIndex = 0;

    var wiWeight = document.getElementById('wiLecWeight');
    if (wiWeight) wiWeight.value = '60';
    var wiTarget = document.getElementById('wiTargetGrade');
    if (wiTarget) wiTarget.value = '';
    var wiCourse = document.getElementById('wiCourseSelect');
    if (wiCourse) { wiCourse.innerHTML = '<option value="">Custom / Manual</option>'; wiCourse.classList.add('hidden'); }
    var wiRes = document.getElementById('wiResult');
    if (wiRes) wiRes.textContent = 'Enter Lecture and Laboratory scores to simulate your final grade.';
    ['reviewAccordionToggle', 'wiCollapseToggle', 'scaleCollapseToggle'].forEach(function (id) {
      var cb = document.getElementById(id);
      if (cb) cb.checked = false;
    });

    ['personalGradesBody', 'personalGradesCards', 'gradeExplainArea', 'studentIdentityLine', 'ceitChecklist', 'attendanceChecklist', 'printDocMeta'].forEach(function (id) {
      var el = document.getElementById(id);
      if (el) el.innerHTML = '';
    });
    var giCount = document.getElementById('giCharCount');
    if (giCount) giCount.textContent = '0 / 1000';
    Api.setInlineBox('giError', '');
    Api.setInlineBox('giSuccess', '');
    var giFieldsWrap = document.getElementById('giFieldsWrap');
    var giDoneBtn = document.getElementById('giDoneCloseBtn');
    if (giFieldsWrap) giFieldsWrap.classList.remove('hidden');
    if (giDoneBtn) giDoneBtn.classList.add('hidden');
    var attConfirmCb = document.getElementById('attReviewConfirmCb');
    if (attConfirmCb) attConfirmCb.checked = false;
    var attConfirmWrap = document.getElementById('attReviewConfirmWrap');
    if (attConfirmWrap) attConfirmWrap.classList.add('hidden');
    Api.setInlineBox('sigFeedback', '');
    Api.setInlineBox('inlineLoginError', '');

    document.getElementById('sessionBadge').classList.add('hidden');
    document.getElementById('openChangePinBtn').classList.add('hidden');
    document.getElementById('logoutBtn').classList.add('hidden');
    document.getElementById('openLoginBtn').classList.remove('hidden');

    document.getElementById('gradesLockedCard').classList.remove('hidden');
    document.getElementById('gradesUnlockedArea').classList.add('hidden');
    document.getElementById('signingLockedCard').classList.remove('hidden');
    document.getElementById('signingUnlockedArea').classList.add('hidden');

    if (global.PortalApp) {
      global.PortalApp.switchView('grades');
      if (typeof global.PortalApp.syncMainTabBarVisibility === 'function') {
        global.PortalApp.syncMainTabBarVisibility();
      }
    }
    Api.showGlobalAlert('Signed out. Your session and saved views were cleared from this browser.', 'info');
  }

  function renderGradeExplainCard(g, stu, adminEmail, gradeIdx) {
    var bd = g.breakdown || null;
    var items = [];

    function normWeight(raw) {
      var w = Number(raw) || 0;
      if (w > 1) w = w / 100;
      return w;
    }

    if (bd && typeof bd === 'object') {
      if (Array.isArray(bd.lectureItems) || Array.isArray(bd.labItems)) {
        (bd.lectureItems || []).forEach(function (it) {
          var sc = Number(it.score);
          var w = normWeight(it.weight);
          var maxPts = w > 0 ? Math.round(w * 100) : 100;
          if (!isNaN(sc)) {
            items.push({
              label: 'Lec · ' + (it.label || 'Item'),
              score: sc,
              weight: w,
              maxPoints: maxPts,
              raw: it.raw !== undefined && it.raw !== null ? Number(it.raw) : null,
              rawMax: it.max !== undefined && it.max !== null ? Number(it.max) : null,
              subItems: Array.isArray(it.items) ? it.items : []
            });
          }
        });
        (bd.labItems || []).forEach(function (it) {
          var sc = Number(it.score);
          var w = normWeight(it.weight);
          var maxPts = w > 0 ? Math.round(w * 100) : 100;
          if (!isNaN(sc)) {
            var cleanLbl = String(it.label || 'Item').replace(/\s*\/\s*/g, ' / ').replace(/\s+/g, ' ').trim();
            items.push({
              label: 'Lab · ' + cleanLbl,
              score: sc,
              weight: w,
              maxPoints: maxPts,
              raw: it.raw !== undefined && it.raw !== null ? Number(it.raw) : null,
              rawMax: it.max !== undefined && it.max !== null ? Number(it.max) : null,
              subItems: Array.isArray(it.items) ? it.items : []
            });
          }
        });
      } else if (Array.isArray(bd.components) && bd.components.length) {
        items = bd.components.map(function (c) {
          return { label: c.label, score: Number(c.score), weight: normWeight(c.weight), maxPoints: 100 };
        });
      } else {
        Object.keys(bd).forEach(function (k) {
          var v = bd[k];
          if (v && typeof v === 'object' && v.score !== undefined) {
            items.push({ label: k, score: Number(v.score), weight: normWeight(v.weight), maxPoints: 100 });
          } else if (typeof v === 'number' || (typeof v === 'string' && v.trim() !== '' && !isNaN(Number(v)))) {
            items.push({ label: k, score: Number(v), weight: 0, maxPoints: 100 });
          }
        });
      }
    }

    // Fallback when detailed breakdown JSON is absent: avoid double-counting Lec/Lab + Midterm/Finals (140% bug)
    if (!items.length) {
      var hasLec = g.lecture !== '' && g.lecture !== null && g.lecture !== undefined;
      var hasLab = g.laboratory !== '' && g.laboratory !== null && g.laboratory !== undefined;
      var hasMid = g.midterm !== '' && g.midterm !== null && g.midterm !== undefined;
      var hasFin = g.finals !== '' && g.finals !== null && g.finals !== undefined;
      if (hasLec || hasLab) {
        if (hasLec) items.push({ label: 'Lecture', score: Number(g.lecture), weight: hasLab ? 0.6 : 1.0, maxPoints: 100 });
        if (hasLab) items.push({ label: 'Laboratory', score: Number(g.laboratory), weight: hasLec ? 0.4 : 1.0, maxPoints: 100 });
      } else if (hasMid || hasFin) {
        if (hasMid) items.push({ label: 'Midterm', score: Number(g.midterm), weight: hasFin ? 0.5 : 1.0, maxPoints: 100 });
        if (hasFin) items.push({ label: 'Finals', score: Number(g.finals), weight: hasMid ? 0.5 : 1.0, maxPoints: 100 });
      }
    }

    var enriched = items.map(function (it) {
      var maxPts = (it.maxPoints && it.maxPoints > 0) ? it.maxPoints : 100;
      var sc = isNaN(it.score) ? 0 : Math.max(0, Math.min(maxPts, it.score));
      var pct = maxPts > 0 ? Math.max(0, Math.min(100, (sc / maxPts) * 100)) : 0;
      var lostPts = maxPts < 100
        ? Math.max(0, maxPts - sc)
        : Math.max(0, 100 - sc) * (it.weight > 0 ? it.weight : 1);
      return {
        label: it.label,
        score: sc,
        weight: it.weight,
        maxPoints: maxPts,
        pct: pct,
        lostPts: lostPts,
        raw: (it.raw !== undefined && it.raw !== null && !isNaN(it.raw)) ? it.raw : null,
        rawMax: (it.rawMax !== undefined && it.rawMax !== null && !isNaN(it.rawMax) && it.rawMax > 0) ? it.rawMax : null,
        subItems: Array.isArray(it.subItems) ? it.subItems : []
      };
    });

    var strongest = null;
    var largestGap = null;
    enriched.forEach(function (it) {
      if (!strongest || it.pct > strongest.pct || (Math.abs(it.pct - strongest.pct) < 0.05 && it.maxPoints > strongest.maxPoints)) {
        strongest = it;
      }
      if (!largestGap || it.lostPts > largestGap.lostPts) {
        largestGap = it;
      }
    });

    var barsHtml = enriched.length
      ? enriched.map(function (it) {
          var wtLabel = it.weight > 0 ? ' (' + Math.round(it.weight * 100) + '%)' : '';
          var cls = it.pct >= 85 ? 'progress-success' : (it.pct >= 75 ? 'progress-info' : 'progress-warning');
          var rawSuffix = (it.raw !== null && it.rawMax !== null) ? (' · Raw ' + it.raw + '/' + it.rawMax) : '';
          var valText = it.maxPoints < 100
            ? it.score.toFixed(1) + ' / ' + it.maxPoints + rawSuffix + ' (' + Math.round(it.pct) + '%)'
            : it.score.toFixed(1) + '%' + rawSuffix;
          var tooltipText = (it.raw !== null && it.rawMax !== null)
            ? ('Raw score: ' + it.raw + ' / ' + it.rawMax + ' · Weighted: ' + it.score.toFixed(2) + ' / ' + it.maxPoints + ' (' + Math.round(it.pct) + '%)')
            : (it.label + ': ' + valText);
          var subHtml = '';
          if (it.subItems && it.subItems.length) {
            var subRows = it.subItems.map(function (sub) {
              var sVal = Number(sub.score);
              var sMax = Number(sub.max);
              var sPct = sMax > 0 ? Math.round((sVal / sMax) * 100) : 0;
              var badgeCls = sPct >= 85 ? 'badge-success' : (sPct >= 70 ? 'badge-info' : 'badge-warning');
              return '<div class="flex items-center justify-between gap-2 py-0.5 text-xs font-mono">' +
                '<span class="opacity-80">' + esc(sub.label || 'Item') + '</span>' +
                '<span class="badge badge-xs ' + badgeCls + ' font-mono">' + esc(String(isNaN(sVal) ? 0 : sVal)) + ' / ' + esc(String(isNaN(sMax) ? 0 : sMax)) + '</span>' +
              '</div>';
            }).join('');
            var summaryLabel = it.subItems.length === 1 ? 'View raw item score' : ('View ' + it.subItems.length + ' item scores');
            subHtml = '<details class="mt-1 rounded-box bg-base-200/70 border border-current/10 px-2.5 py-1">' +
              '<summary class="cursor-pointer text-xs font-mono opacity-75 hover:opacity-100 select-none">' + esc(summaryLabel) + '</summary>' +
              '<div class="mt-1.5 pt-1 border-t border-dashed border-current/15 space-y-0.5">' + subRows + '</div>' +
            '</details>';
          }
          return '<div class="space-y-1" title="' + esc(tooltipText) + '">' +
            '<div class="flex flex-wrap items-center justify-between gap-1 text-xs font-mono">' +
              '<span>' + esc(it.label) + wtLabel + '</span>' +
              '<span class="font-bold">' + esc(valText) + '</span>' +
            '</div>' +
            '<progress class="progress ' + cls + ' w-full h-2" value="' + Math.round(it.pct) + '" max="100" aria-label="' + esc(it.label) + ': ' + esc(valText) + '"></progress>' +
            subHtml +
          '</div>';
        }).join('')
      : '<div class="text-xs font-mono opacity-75">Component breakdown details are not yet posted for this course.</div>';

    var strongestText = strongest
      ? (strongest.maxPoints < 100
        ? strongest.label + ' (' + strongest.score.toFixed(1) + '/' + strongest.maxPoints + ' · ' + Math.round(strongest.pct) + '%)'
        : strongest.label + ' (' + strongest.score.toFixed(1) + '%)')
      : 'N/A';
    var gapText = largestGap
      ? (largestGap.lostPts <= 0.05
        ? 'None (100% across components)'
        : largestGap.label + ' (-' + largestGap.lostPts.toFixed(1) + ' pts)')
      : 'N/A';

    var trUpper = String(g.transmuted || '').trim().toUpperCase();
    var rmUpper = String(g.remarks || '').trim().toUpperCase();
    var guidanceMsg = '';
    var guidanceTone = 'bg-warning/10 border-warning/30';
    if (trUpper === 'INC' || rmUpper.indexOf('INC') >= 0 || rmUpper.indexOf('LACKS') >= 0) {
      guidanceMsg = 'An Incomplete (INC) mark means a required output or exam is still pending. Use Ask About Grade below to confirm your remaining requirements and completion schedule with your instructor.';
    } else if (trUpper === '4.00' || trUpper === '4' || rmUpper.indexOf('CONDITIONAL') >= 0) {
      guidanceMsg = 'A 4.00 (Conditional) mark requires a removal exam or completion requirement. Contact your instructor using Ask About Grade for the schedule.';
    } else if (trUpper === '5.00' || trUpper === '5' || rmUpper.indexOf('FAILED') >= 0) {
      guidanceMsg = 'If you have questions about how your final score was computed, use Ask About Grade to request a review with your instructor.';
      guidanceTone = 'bg-base-200 border-current/20';
    }
    var askBtnCls = guidanceMsg ? 'btn btn-sm portal-btn no-print' : 'btn btn-xs portal-btn no-print';
    var guidanceHtml = guidanceMsg
      ? '<div class="p-3.5 rounded-box border ' + guidanceTone + ' space-y-2.5 text-xs leading-relaxed">' +
          '<div class="font-bold uppercase tracking-wider opacity-85">Next Steps</div>' +
          '<p class="opacity-90">' + esc(guidanceMsg) + '</p>' +
          '<button type="button" class="btn btn-sm portal-btn no-print" data-grade-inquiry-idx="' + gradeIdx + '">Ask About Grade</button>' +
        '</div>'
      : '';

    return '<div class="card bg-base-100 portal-card shadow-sm overflow-hidden">' +
      '<div class="px-5 py-3 border-b border-dashed border-current/20 flex flex-wrap items-center justify-between gap-2">' +
        '<div class="font-mono text-xs font-bold uppercase tracking-wider">' + esc(g.courseCode || 'Course') + ' · Performance Summary</div>' +
        '<div class="flex items-center gap-2">' +
          '<span class="badge ' + Api.gradeBadgeClass(g.remarks, g.transmuted) + ' font-mono text-xs font-bold">' + esc(g.transmuted || 'Pending') + '</span>' +
          '<button type="button" class="' + askBtnCls + '" data-grade-inquiry-idx="' + gradeIdx + '">Ask About Grade</button>' +
        '</div>' +
      '</div>' +
      '<div class="p-4 sm:p-5 space-y-4">' +
        guidanceHtml +
        '<div class="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs font-mono">' +
          '<div class="p-3 rounded-box bg-base-200 border border-current/10">' +
            '<div class="opacity-70 uppercase text-xs">Strongest Area</div>' +
            '<div class="font-bold text-success mt-0.5">' + esc(strongestText) + '</div>' +
          '</div>' +
          '<div class="p-3 rounded-box bg-base-200 border border-current/10">' +
            '<div class="opacity-70 uppercase text-xs">Largest Point Gap</div>' +
            '<div class="font-bold text-warning mt-0.5">' + esc(gapText) + '</div>' +
          '</div>' +
          '<div class="p-3 rounded-box bg-base-200 border border-current/10">' +
            '<div class="opacity-70 uppercase text-xs">Standing</div>' +
            '<div class="font-bold mt-0.5">' + esc(g.remarks || 'Pending') + '</div>' +
          '</div>' +
        '</div>' +
        '<div class="space-y-2.5">' + barsHtml + '</div>' +
      '</div>' +
    '</div>';
  }

  function renderStudentGrades(data) {
    document.getElementById('gradesLockedCard').classList.add('hidden');
    document.getElementById('gradesUnlockedArea').classList.remove('hidden');

    var stu = data.student || {};
    var idLine = document.getElementById('studentIdentityLine');
    var idText = 'Code: ' + (stu.aliasCode || '--') +
      (stu.section ? ' · Section: ' + stu.section : '') +
      (stu.maskedEmail ? ' · Email: ' + stu.maskedEmail : '');
    if (idLine) idLine.textContent = idText;
    var printMeta = document.getElementById('printDocMeta');
    if (printMeta) {
      var meta = Api.state.publicData && Api.state.publicData.meta;
      printMeta.textContent = ((meta && meta.courseTitle) || 'CvSU Grade Consultation Portal') + ' · ' +
        ((meta && meta.termLabel) || '') + ' · ' + idText + ' · Printed ' + new Date().toLocaleDateString();
    }

    var locked = Boolean(data.gradesLocked);
    document.getElementById('gradesGateCard').classList.toggle('hidden', !locked);
    document.getElementById('gradesContentArea').classList.toggle('hidden', locked);
    if (locked) return;

    var grades = Array.isArray(data.grades) ? data.grades : [];
    // Populate multi-course What-If selector and preserve selection across refreshes
    var wiCourse = document.getElementById('wiCourseSelect');
    var selectedWiIdx = 0;
    if (wiCourse) {
      var prevIdx = parseInt(wiCourse.value, 10);
      if (grades.length > 1) {
        wiCourse.innerHTML = grades.map(function (g, idx) {
          return '<option value="' + idx + '">' + esc(g.courseCode || ('Course ' + (idx + 1))) + '</option>';
        }).join('');
        selectedWiIdx = (!isNaN(prevIdx) && prevIdx >= 0 && prevIdx < grades.length) ? prevIdx : 0;
        wiCourse.value = String(selectedWiIdx);
        wiCourse.classList.remove('hidden');
      } else {
        wiCourse.classList.add('hidden');
      }
    }
    function syncWhatIfWeight(gradeObj) {
      var wiWeight = document.getElementById('wiLecWeight');
      if (!wiWeight) return;
      var bd = gradeObj && gradeObj.breakdown;
      var raw = bd && Number(bd.lectureWeight);
      if (!isNaN(raw) && raw > 0) {
        wiWeight.value = String(raw <= 1 ? Math.round(raw * 100) : Math.round(raw));
      } else if (gradeObj && gradeObj.lecture !== '' && gradeObj.lecture !== undefined && (gradeObj.laboratory === '' || gradeObj.laboratory === undefined)) {
        wiWeight.value = '100';
      } else {
        wiWeight.value = '60';
      }
    }
    var activeGrade = grades[selectedWiIdx] || grades[0];
    if (activeGrade) {
      var wiLec = document.getElementById('wiLec');
      var wiLab = document.getElementById('wiLab');
      if (wiLec && wiLec.value === '' && activeGrade.lecture !== '' && activeGrade.lecture !== undefined) wiLec.value = String(activeGrade.lecture);
      if (wiLab && wiLab.value === '' && activeGrade.laboratory !== '' && activeGrade.laboratory !== undefined) wiLab.value = String(activeGrade.laboratory);
      syncWhatIfWeight(activeGrade);
      if ((wiLec && wiLec.value !== '') || (wiLab && wiLab.value !== '')) updateWhatIfCalc();
    }
    var inquiryBtn = document.getElementById('gradeInquiryBtn');
    if (inquiryBtn) {
      inquiryBtn.classList.toggle('hidden', grades.length !== 0);
    }

    var tbody = document.getElementById('personalGradesBody');
    var cardsEl = document.getElementById('personalGradesCards');
    if (!grades.length) {
      tbody.innerHTML = '<tr><td colspan="9" class="text-center text-xs opacity-80 py-6">No grade records posted yet.</td></tr>';
      if (cardsEl) cardsEl.innerHTML = '<div class="text-center text-xs opacity-80 py-4">No grade records posted yet.</div>';
    } else {
      tbody.innerHTML = grades.map(function (g) {
        var upd = g.updatedAt ? '<div class="text-xs opacity-75 font-normal">Updated ' + esc(String(g.updatedAt).slice(0, 10)) + '</div>' : '';
        return '<tr class="text-xs tabular-nums">' +
          '<td class="font-bold">' + esc(g.courseCode || '--') + upd + '</td>' +
          '<td class="font-mono">' + esc(g.section || '--') + '</td>' +
          '<td>' + esc(g.lecture !== '' && g.lecture !== undefined ? g.lecture : '--') + '</td>' +
          '<td>' + esc(g.laboratory !== '' && g.laboratory !== undefined ? g.laboratory : '--') + '</td>' +
          '<td>' + esc(g.midterm !== '' && g.midterm !== undefined ? g.midterm : '--') + '</td>' +
          '<td>' + esc(g.finals !== '' && g.finals !== undefined ? g.finals : '--') + '</td>' +
          '<td class="font-bold">' + esc(g.finalGrade !== '' && g.finalGrade !== undefined ? g.finalGrade : '--') + '</td>' +
          '<td><span class="badge badge-sm badge-soft ' + Api.gradeBadgeClass(g.remarks, g.transmuted) + ' font-bold font-mono">' + esc(g.transmuted || '--') + '</span></td>' +
          '<td>' + esc(g.remarks || '--') + '</td>' +
        '</tr>';
      }).join('');
      if (cardsEl) {
        cardsEl.innerHTML = grades.map(function (g) {
          var upd = g.updatedAt ? '<div class="text-xs opacity-75">Updated ' + esc(String(g.updatedAt).slice(0, 10)) + '</div>' : '';
          return '<div class="p-3 rounded-box bg-base-200 border border-current/10 space-y-2 tabular-nums">' +
            '<div class="flex items-start justify-between gap-2">' +
              '<div><div class="font-bold text-sm">' + esc(g.courseCode || '--') + '</div>' +
              '<div class="text-xs opacity-80 font-mono">' + esc(g.section || '--') + '</div>' + upd + '</div>' +
              '<div class="text-right"><span class="badge badge-sm badge-soft ' + Api.gradeBadgeClass(g.remarks, g.transmuted) + ' font-bold font-mono">' + esc(g.transmuted || '--') + '</span>' +
              '<div class="text-xs font-semibold mt-0.5">' + esc(g.remarks || '--') + '</div></div>' +
            '</div>' +
            '<div class="grid grid-cols-3 gap-1.5 pt-2 border-t border-dashed border-current/15 text-xs">' +
              '<div><span class="opacity-75 block">Average</span><strong>' + esc(g.finalGrade !== '' && g.finalGrade !== undefined ? g.finalGrade : '--') + '</strong></div>' +
              '<div><span class="opacity-75 block">Lecture</span><strong>' + esc(g.lecture !== '' && g.lecture !== undefined ? g.lecture : '--') + '</strong></div>' +
              '<div><span class="opacity-75 block">Lab</span><strong>' + esc(g.laboratory !== '' && g.laboratory !== undefined ? g.laboratory : '--') + '</strong></div>' +
              '<div><span class="opacity-75 block">Midterm</span><strong>' + esc(g.midterm !== '' && g.midterm !== undefined ? g.midterm : '--') + '</strong></div>' +
              '<div><span class="opacity-75 block">Finals</span><strong>' + esc(g.finals !== '' && g.finals !== undefined ? g.finals : '--') + '</strong></div>' +
            '</div>' +
          '</div>';
        }).join('');
      }
    }

    var explain = document.getElementById('gradeExplainArea');
    explain.innerHTML = grades.map(function (g, idx) {
      return renderGradeExplainCard(g, stu, data.adminEmail, idx);
    }).join('');
  }

  function openGradeInquiryModal(gradeObj) {
    var data = Api.state.studentData || {};
    var stu = data.student || {};
    var courseCode = (gradeObj && gradeObj.courseCode) || 'General';
    var section = (gradeObj && gradeObj.section) || stu.section || '';
    var form = document.getElementById('gradeInquiryForm');
    if (form) form.dataset.courseCode = courseCode;

    Api.setInlineBox('giError', '');
    Api.setInlineBox('giSuccess', '');
    var giFieldsWrap = document.getElementById('giFieldsWrap');
    var giDoneBtn = document.getElementById('giDoneCloseBtn');
    if (giFieldsWrap) giFieldsWrap.classList.remove('hidden');
    if (giDoneBtn) giDoneBtn.classList.add('hidden');

    var badge = document.getElementById('giContextBadge');
    if (badge) {
      var parts = [courseCode];
      if (section) parts.push(section);
      if (stu.aliasCode) parts.push(stu.aliasCode);
      badge.textContent = parts.join(' · ');
    }

    var compSel = document.getElementById('giComponent');
    if (compSel) {
      var options = ['Overall Grade'];
      var bd = gradeObj && gradeObj.breakdown;
      if (bd && typeof bd === 'object') {
        (bd.lectureItems || []).forEach(function (it) {
          if (it && it.label) options.push('Lec · ' + String(it.label).trim());
        });
        (bd.labItems || []).forEach(function (it) {
          if (it && it.label) options.push('Lab · ' + String(it.label).replace(/\s+/g, ' ').trim());
        });
      }
      compSel.innerHTML = options.map(function (opt) {
        return '<option value="' + esc(opt) + '">' + esc(opt) + '</option>';
      }).join('');
    }

    var directWrap = document.getElementById('giDirectEmailWrap');
    var directLink = document.getElementById('giDirectEmailLink');
    var mailtoHref = buildSafeMailto(
      data.adminEmail,
      'Grade Inquiry: ' + courseCode + ' (' + (stu.aliasCode || 'Student') + ')',
      'Hello Instructor,\n\nI would like to ask a question regarding my ' + courseCode + ' grade (' + section + ', Code: ' + (stu.aliasCode || '') + ').\n\nDetails:\n'
    );
    if (directWrap && directLink) {
      if (mailtoHref) {
        directLink.href = mailtoHref;
        directWrap.classList.remove('hidden');
      } else {
        directLink.href = '#';
        directWrap.classList.add('hidden');
      }
    }

    var dlg = document.getElementById('gradeInquiryModal');
    if (dlg && typeof dlg.showModal === 'function') {
      dlg.showModal();
      var firstField = document.getElementById('giTopic') || document.getElementById('giMessage');
      if (firstField && typeof firstField.focus === 'function') firstField.focus();
    }
  }

  async function submitGradeInquiryForm(e) {
    e.preventDefault();
    Api.setInlineBox('giError', '');
    Api.setInlineBox('giSuccess', '');
    var giFieldsWrap = document.getElementById('giFieldsWrap');
    var giDoneBtn = document.getElementById('giDoneCloseBtn');
    if (giFieldsWrap) giFieldsWrap.classList.remove('hidden');
    if (giDoneBtn) giDoneBtn.classList.add('hidden');
    var form = document.getElementById('gradeInquiryForm');
    var courseCode = (form && form.dataset.courseCode) || 'General';
    var topic = (document.getElementById('giTopic').value || 'Other').trim();
    var component = (document.getElementById('giComponent').value || 'Overall Grade').trim();
    var studentName = ((document.getElementById('giStudentName') && document.getElementById('giStudentName').value) || '').trim();
    var msg = (document.getElementById('giMessage').value || '').trim();
    if (msg.length < 5) {
      Api.setInlineBox('giError', 'Please write at least 5 characters describing your grade question.');
      return;
    }
    var btn = document.getElementById('submitGradeInquiryBtn');
    await Api.withLoading(btn, 'Sending inquiry...', async function () {
      try {
        var res = await Api.apiPost({
          action: 'submitGradeInquiry',
          token: Api.state.studentToken,
          courseCode: courseCode,
          topic: topic,
          component: component,
          studentName: studentName,
          message: msg
        });
        if (!res.ok) {
          Api.setInlineBox('giError', res.error || 'Could not send grade inquiry.');
          return;
        }
        var okMsg = res.message || 'Your grade inquiry has been sent. Your instructor will reply to your registered CvSU email.';
        if (res.emailed === false) {
          okMsg = 'Your inquiry was recorded in the portal, though email delivery is temporarily unavailable. You may also use the direct email link below.';
        }
        Api.setInlineBox('giSuccess', okMsg);
        var msgEl = document.getElementById('giMessage');
        if (msgEl) msgEl.value = '';
        var nameEl = document.getElementById('giStudentName');
        if (nameEl) nameEl.value = '';
        var cnt = document.getElementById('giCharCount');
        if (cnt) cnt.textContent = '0 / 1000';
        var giFieldsWrap = document.getElementById('giFieldsWrap');
        var giDoneBtn = document.getElementById('giDoneCloseBtn');
        if (giFieldsWrap) giFieldsWrap.classList.add('hidden');
        if (giDoneBtn) {
          giDoneBtn.classList.remove('hidden');
          giDoneBtn.focus();
        }
      } catch (err) {
        Api.setInlineBox('giError', 'Connection error while sending grade inquiry.');
      }
    });
  }

  function updateSelectedSignCount() {
    var allBoxes = document.querySelectorAll('.sign-cell-cb');
    var boxes = document.querySelectorAll('.sign-cell-cb:not(:disabled)');
    var checked = 0;
    var ceitLabels = [];
    var attCount = 0;
    boxes.forEach(function (b) {
      if (!b.checked) return;
      checked++;
      if (b.hasAttribute('data-month') || String(b.getAttribute('data-doc-type') || '').indexOf('ATTENDANCE_') === 0) {
        attCount++;
      } else {
        var lblEl = b.closest('label');
        var nameSpan = lblEl ? lblEl.querySelector('.ceit-form-label') : null;
        var clean = nameSpan ? nameSpan.textContent.trim() : String(b.getAttribute('data-doc-type') || '');
        if (clean && ceitLabels.indexOf(clean) < 0) ceitLabels.push(clean);
      }
    });
    var summaryEl = document.getElementById('signConsentSummary');
    if (summaryEl) {
      var parts = [];
      if (ceitLabels.length) {
        var shown = ceitLabels.slice(0, 3).join(', ');
        if (ceitLabels.length > 3) shown += ' +' + (ceitLabels.length - 3) + ' more';
        parts.push('Forms: ' + shown);
      }
      if (attCount > 0) parts.push('Attendance: ' + attCount + ' date' + (attCount === 1 ? '' : 's'));
      summaryEl.textContent = parts.length ? parts.join(' · ') : 'No pending items selected.';
    }
    var countEl = document.getElementById('signAllBtnCount');
    var inlineEl = document.getElementById('eligibleCountInline');
    var consentTextEl = document.getElementById('signConsentText');
    if (consentTextEl) {
      var locked = Boolean(Api.state.studentData && Api.state.studentData.gradesLocked);
      if (locked) {
        consentTextEl.innerHTML = 'I authorize my signature on the <strong id="eligibleCountInline" class="tabular-nums">' + checked + '</strong> selected CEIT forms and class attendance dates to unlock and review my grade breakdown.';
      } else {
        consentTextEl.innerHTML = 'I confirm my grades and authorize my signature on the <strong id="eligibleCountInline" class="tabular-nums">' + checked + '</strong> selected CEIT forms and class attendance dates.';
      }
      inlineEl = document.getElementById('eligibleCountInline');
    }
    var btn = document.getElementById('signAllBtn');
    var saveOnlyBtn = document.getElementById('saveSigOnlyBtn');
    var stickyBar = document.getElementById('signActionStickyBar');
    var doneBar = document.getElementById('signAllCompletedBar');
    var allSigned = allBoxes.length > 0 && boxes.length === 0;
    var hasSigReady = Boolean((Sig && typeof Sig.getDataUrl === 'function' && Sig.getDataUrl()) || (Api.state.studentData && Api.state.studentData.student && Api.state.studentData.student.hasSignature));
    var attConfirmWrap = document.getElementById('attReviewConfirmWrap');
    var attConfirmCb = document.getElementById('attReviewConfirmCb');
    var needsAttConfirm = Boolean(attConfirmWrap && !attConfirmWrap.classList.contains('hidden') && attConfirmCb && !attConfirmCb.checked);
    if (countEl) countEl.textContent = String(checked);
    if (inlineEl) inlineEl.textContent = String(checked);
    if (btn) {
      btn.disabled = checked === 0 || !hasSigReady || needsAttConfirm;
      btn.classList.toggle('hidden', allSigned);
    }
    var needSigHint = document.getElementById('signNeedSigHint');
    if (needSigHint) {
      needSigHint.classList.toggle('hidden', allSigned || checked === 0 || hasSigReady);
    }
    if (stickyBar) {
      var hasVisibleAction = (btn && !btn.classList.contains('hidden')) || (saveOnlyBtn && !saveOnlyBtn.disabled);
      stickyBar.classList.toggle('hidden', !hasVisibleAction);
    }
    if (doneBar) doneBar.classList.toggle('hidden', !allSigned);
  }

  function renderSigningView(data) {
    document.getElementById('signingLockedCard').classList.add('hidden');
    document.getElementById('signingUnlockedArea').classList.remove('hidden');

    var stu = data.student || {};
    var catalog = Array.isArray(data.catalog) ? data.catalog : [];
    var approvals = data.approvals || {};

    var stepBanner = document.getElementById('signingStepBanner');
    if (stepBanner) stepBanner.classList.toggle('hidden', !data.gradesLocked);

    var sigBadge = document.getElementById('sigStatusBadge');
    if (sigBadge) {
      sigBadge.textContent = stu.hasSignature ? 'Signature Saved' : 'Signature Needed';
      sigBadge.className = 'badge font-mono text-xs font-bold uppercase ' + (stu.hasSignature ? 'badge-success badge-soft' : 'badge-warning badge-soft');
    }

    var totalCells = 0;
    var signedCells = 0;
    var stampedCells = 0;

    var ceitDocs = catalog.filter(function (d) { return d.category === 'CEIT_Forms'; });
    var attDocs = catalog.filter(function (d) { return d.category !== 'CEIT_Forms'; });

    var ceitHtml = ceitDocs.map(function (doc) {
      return (doc.cells || []).map(function (cell) {
        totalCells++;
        var pair = doc.docType + '::' + cell;
        var app = approvals[pair];
        if (app) {
          signedCells++;
          if (String(app.status || '').toUpperCase() === 'STAMPED') stampedCells++;
        }
        var statusTag = app
          ? (String(app.status || '').toUpperCase() === 'STAMPED'
              ? '<span class="badge badge-xs badge-success badge-soft font-mono">Stamped</span>'
              : '<span class="badge badge-xs badge-info badge-soft font-mono">Pending Stamp</span>')
          : '<span class="badge badge-xs badge-warning badge-soft font-mono">To Sign</span>';
        return '<label class="touch-check-label flex items-center justify-between gap-2 px-3 py-2 rounded-box bg-base-100 border border-current/10 cursor-pointer">' +
          '<span class="flex items-center gap-2.5">' +
            '<input type="checkbox" class="sign-cell-cb checkbox checkbox-sm checkbox-success" data-doc-type="' + esc(doc.docType) + '" data-pair="' + esc(pair) + '" checked ' + (app ? 'disabled' : '') + ' />' +
            '<span class="ceit-form-label text-xs font-mono font-semibold">' + esc(doc.label) + '</span>' +
          '</span>' +
          statusTag +
        '</label>';
      }).join('');
    }).join('');

    var attHtml = attDocs.map(function (doc) {
      var docId = esc(doc.docType);
      var cellsHtml = (doc.cells || []).map(function (cell) {
        totalCells++;
        var pair = doc.docType + '::' + cell;
        var app = approvals[pair];
        if (app) {
          signedCells++;
          if (String(app.status || '').toUpperCase() === 'STAMPED') stampedCells++;
        }
        var shortLabel = (doc.cellLabels && doc.cellLabels[cell]) ? doc.cellLabels[cell] : cell;
        var badge = app
          ? (String(app.status || '').toUpperCase() === 'STAMPED' ? ' [Stamped]' : ' [Signed]')
          : '';
        return '<label class="touch-check-label inline-flex items-center gap-2 px-2.5 py-1.5 rounded-box bg-base-100 border border-current/10 text-xs font-mono cursor-pointer">' +
          '<input type="checkbox" class="sign-cell-cb checkbox checkbox-sm checkbox-success" data-doc-type="' + docId + '" data-month="' + docId + '" data-pair="' + esc(pair) + '" checked ' + (app ? 'disabled' : '') + ' />' +
          '<span>' + esc(shortLabel + badge) + '</span>' +
        '</label>';
      }).join('');

      return '<div class="p-3 rounded-box bg-base-100/70 border border-current/10 space-y-2">' +
        '<div class="flex items-center justify-between gap-2">' +
          '<span class="font-mono text-xs font-bold">' + esc(doc.label) + '</span>' +
          '<div class="flex items-center gap-1 no-print">' +
            '<button type="button" class="btn btn-xs portal-btn font-mono" data-att-select="all" data-month="' + docId + '">All</button>' +
            '<button type="button" class="btn btn-xs portal-btn font-mono" data-att-select="none" data-month="' + docId + '">None</button>' +
          '</div>' +
        '</div>' +
        '<div class="flex flex-wrap gap-1.5">' + cellsHtml + '</div>' +
      '</div>';
    }).join('');

    document.getElementById('ceitChecklist').innerHTML = ceitHtml || '<div class="text-xs font-mono opacity-75">No CEIT forms listed.</div>';
    document.getElementById('attendanceChecklist').innerHTML = attHtml || '<div class="text-xs font-mono opacity-75">No active class dates listed.</div>';

    var pendingAtt = document.querySelectorAll('#attendanceChecklist .sign-cell-cb:not(:disabled), .sign-cell-cb[data-doc-type^="ATTENDANCE_"]:not(:disabled)');
    var attConfirmWrap = document.getElementById('attReviewConfirmWrap');
    var attConfirmCb = document.getElementById('attReviewConfirmCb');
    if (attConfirmWrap) attConfirmWrap.classList.toggle('hidden', pendingAtt.length === 0);
    if (attConfirmCb) attConfirmCb.checked = false;

    var summary = document.getElementById('signingProgressSummary');
    if (summary) {
      summary.textContent = signedCells + ' / ' + totalCells + ' forms signed' + (stampedCells > 0 ? ' (' + stampedCells + ' stamped)' : '');
    }
    var bar = document.getElementById('signingProgressBar');
    if (bar) {
      bar.value = totalCells > 0 ? Math.round((signedCells / totalCells) * 100) : 0;
    }

    var reviewAcc = document.getElementById('reviewAccordionToggle');
    if (reviewAcc && (data.gradesLocked || signedCells < totalCells)) {
      reviewAcc.checked = true;
    }

    updateSelectedSignCount();
  }

  async function saveStudentSignatureOnly() {
    var dataUrl = Sig.getDataUrl();
    if (!dataUrl) {
      Api.setInlineBox('sigFeedback', 'Please draw or upload your signature first.', 'error');
      return;
    }
    var giCount = document.getElementById('giCharCount');
    if (giCount) giCount.textContent = '0 / 1000';
    Api.setInlineBox('giError', '');
    Api.setInlineBox('giSuccess', '');
    var giFieldsWrap = document.getElementById('giFieldsWrap');
    var giDoneBtn = document.getElementById('giDoneCloseBtn');
    if (giFieldsWrap) giFieldsWrap.classList.remove('hidden');
    if (giDoneBtn) giDoneBtn.classList.add('hidden');
    Api.setInlineBox('sigFeedback', '');
    var btn = document.getElementById('saveSigOnlyBtn');
    await Api.withLoading(btn, 'Saving signature...', async function () {
      try {
        var res = await Api.apiPost({
          action: 'uploadSignature',
          token: Api.state.studentToken,
          signatureBase64: dataUrl
        });
        if (!res.ok) {
          Api.setInlineBox('sigFeedback', res.error || 'Could not save signature.', 'error');
          return;
        }
        Sig.setSavedPreviewUrl(dataUrl);
        applyStudentSession(Api.state.studentToken, res);
        Api.setInlineBox('sigFeedback', 'Signature saved to your profile.', 'success');
      } catch (err) {
        Api.setInlineBox('sigFeedback', (err && err.message) || 'Connection error while saving signature.', 'error');
      }
    });
  }

  function confirmSignAllDialog(title, message) {
    return new Promise(function (resolve) {
      var dlg = document.getElementById('confirmActionModal');
      var tEl = document.getElementById('confirmActionTitle');
      var mEl = document.getElementById('confirmActionMessage');
      var okBtn = document.getElementById('confirmActionOkBtn');
      var cancelBtn = document.getElementById('confirmActionCancelBtn');
      if (!dlg || !okBtn || !cancelBtn || typeof dlg.showModal !== 'function') {
        resolve(typeof window.confirm === 'function' ? window.confirm(title + '\n\n' + message) : true);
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

  async function submitOneClickSignAll() {
    var dataUrl = Sig.getDataUrl();
    var hasSaved = Boolean(Api.state.studentData && Api.state.studentData.student && Api.state.studentData.student.hasSignature);
    if (!dataUrl && !hasSaved) {
      Api.setInlineBox('sigFeedback', 'Please draw or upload your signature before signing.', 'error');
      return;
    }

    var excludeKeys = [];
    var ceitChecked = 0;
    var attChecked = 0;
    document.querySelectorAll('.sign-cell-cb:not(:disabled)').forEach(function (cb) {
      if (!cb.checked) {
        excludeKeys.push(cb.getAttribute('data-pair'));
      } else {
        var dt = String(cb.getAttribute('data-doc-type') || '');
        if (dt.indexOf('ATTENDANCE_') === 0) attChecked++;
        else ceitChecked++;
      }
    });

    var parts = [];
    if (ceitChecked > 0) parts.push(ceitChecked + ' CEIT form' + (ceitChecked === 1 ? '' : 's'));
    if (attChecked > 0) parts.push(attChecked + ' attendance date' + (attChecked === 1 ? '' : 's'));
    var confirmMsg = 'Apply your signature to ' + (parts.length ? parts.join(' and ') : 'the selected forms') + '? Make sure any class dates you did not attend are unchecked.';
    var confirmed = await confirmSignAllDialog('Confirm Form Signing', confirmMsg);
    if (!confirmed) return;

    var giCount = document.getElementById('giCharCount');
    if (giCount) giCount.textContent = '0 / 1000';
    Api.setInlineBox('giError', '');
    Api.setInlineBox('giSuccess', '');
    var giFieldsWrap = document.getElementById('giFieldsWrap');
    var giDoneBtn = document.getElementById('giDoneCloseBtn');
    if (giFieldsWrap) giFieldsWrap.classList.remove('hidden');
    if (giDoneBtn) giDoneBtn.classList.add('hidden');
    Api.setInlineBox('sigFeedback', '');
    var btn = document.getElementById('signAllBtn');
    await Api.withLoading(btn, 'Signing forms...', async function () {
      try {
        var payload = {
          action: 'signAll',
          token: Api.state.studentToken,
          excludeKeys: excludeKeys
        };
        if (dataUrl) payload.signatureBase64 = dataUrl;
        var res = await Api.apiPost(payload);
        if (!res.ok) {
          Api.setInlineBox('sigFeedback', res.error || 'Unable to sign selected forms.', 'error');
          return;
        }
        if (dataUrl) Sig.setSavedPreviewUrl(dataUrl);
        applyStudentSession(Api.state.studentToken, res);
        var unlockedNote = !res.gradesLocked ? ' Your grades are now unlocked in My Grades.' : '';
        Api.setInlineBox('sigFeedback', 'Signed ' + (res.addedCount || 0) + ' form cell(s).' + unlockedNote, 'success');
      } catch (err) {
        Api.setInlineBox('sigFeedback', (err && err.message) || 'Connection error while signing forms.', 'error');
      }
    });
    updateSelectedSignCount();
  }

  function transmuteCvsu(score) {
    if (score >= 96.7) return '1.00';
    if (score >= 93.4) return '1.25';
    if (score >= 90.1) return '1.50';
    if (score >= 86.7) return '1.75';
    if (score >= 83.4) return '2.00';
    if (score >= 80.1) return '2.25';
    if (score >= 76.7) return '2.50';
    if (score >= 73.4) return '2.75';
    if (score >= 70.0) return '3.00';
    if (score >= 50.0) return '4.00';
    return '5.00';
  }

  function updateWhatIfCalc() {
    var lecEl = document.getElementById('wiLec');
    var labEl = document.getElementById('wiLab');
    var wEl = document.getElementById('wiLecWeight');
    var targetEl = document.getElementById('wiTargetGrade');
    var outEl = document.getElementById('wiResult');
    if (!lecEl || !labEl || !wEl || !outEl) return;
    var rawLec = parseFloat(lecEl.value);
    var rawLab = parseFloat(labEl.value);
    var rawW = parseFloat(wEl.value);
    var lw = (isNaN(rawW) ? 60 : Math.max(0, Math.min(100, rawW))) / 100;
    if (isNaN(rawLec) && isNaN(rawLab)) {
      outEl.textContent = 'Enter Lecture and Laboratory scores to simulate your final grade.';
      return;
    }
    if (lw > 0 && lw < 1 && (isNaN(rawLec) || isNaN(rawLab))) {
      outEl.textContent = 'Enter both Lecture and Laboratory scores to project your final grade.';
      return;
    }
    var lec = isNaN(rawLec) ? 0 : Math.max(0, Math.min(100, rawLec));
    var lab = isNaN(rawLab) ? 0 : Math.max(0, Math.min(100, rawLab));
    var finalNum = lec * lw + lab * (1 - lw);
    var eq = transmuteCvsu(finalNum);
    var remarkLabel = finalNum >= 70 ? 'PASSED' : (finalNum >= 50 ? 'CONDITIONAL' : 'FAILED');
    var msg = 'Projected Average: ' + finalNum.toFixed(2) + '% · Final Grade: ' + eq + ' (' + remarkLabel + ')';

    var TARGET_MIN_PCT = {
      '1.00': 96.7, '1.25': 93.4, '1.50': 90.1, '1.75': 86.7,
      '2.00': 83.4, '2.25': 80.1, '2.50': 76.7, '2.75': 73.4, '3.00': 70.0
    };
    var rawTarget = targetEl && targetEl.value ? String(targetEl.value).trim() : '';
    var targetMin = Object.prototype.hasOwnProperty.call(TARGET_MIN_PCT, rawTarget)
      ? TARGET_MIN_PCT[rawTarget]
      : parseFloat(rawTarget);
    if (!isNaN(targetMin)) {
      var labW = 1 - lw;
      var targetLabel = targetEl.options[targetEl.selectedIndex].text;
      if (labW <= 0.001) {
        msg += lec >= targetMin
          ? ' · Target met with 100% Lecture weight.'
          : ' · Need ' + targetMin.toFixed(1) + ' in Lecture to hit ' + targetLabel + '.';
      } else if (lw <= 0.001) {
        msg += lab >= targetMin
          ? ' · Target met with 100% Lab weight.'
          : ' · Need ' + targetMin.toFixed(1) + ' in Lab to hit ' + targetLabel + '.';
      } else {
        var neededLab = (targetMin - lec * lw) / labW;
        var neededLec = (targetMin - lab * labW) / lw;
        var labPart = neededLab <= 0
          ? 'Lab: target met (at current Lecture)'
          : (neededLab > 100 ? 'Lab: >100 needed (raise Lecture)' : 'Lab: ' + neededLab.toFixed(1) + ' (holding Lecture)');
        var lecPart = neededLec <= 0
          ? 'Lecture: target met (at current Lab)'
          : (neededLec > 100 ? 'Lecture: >100 needed (raise Lab)' : 'Lecture: ' + neededLec.toFixed(1) + ' (holding Lab)');
        msg += ' · To hit ' + targetLabel + ': ' + labPart + ' | ' + lecPart + '.';
      }
    }
    outEl.textContent = msg;
  }

  function wireEvents() {
    var fInline = document.getElementById('formInlineLogin');
    var fLogin = document.getElementById('formLogin');
    var fSignup = document.getElementById('formSignup');
    var fReset = document.getElementById('formReset');
    var fChange = document.getElementById('formChangePin');
    if (fInline) fInline.addEventListener('submit', submitInlineLogin);
    if (fLogin) fLogin.addEventListener('submit', submitStudentLogin);
    if (fSignup) fSignup.addEventListener('submit', submitStudentSignup);
    if (fReset) fReset.addEventListener('submit', submitPinReset);
    if (fChange) fChange.addEventListener('submit', submitChangePin);

    var suReq = document.getElementById('suReqOtpBtn');
    var rstReq = document.getElementById('rstReqOtpBtn');
    if (suReq) suReq.addEventListener('click', requestSignupOtp);
    if (rstReq) rstReq.addEventListener('click', requestRecoveryOtp);

    var suSel = document.getElementById('suSectionSelect');
    if (suSel) {
      suSel.addEventListener('change', function () {
        var custom = document.getElementById('suSectionCustom');
        if (!custom) return;
        var isOther = suSel.value === '__OTHER__';
        custom.classList.toggle('hidden', !isOther);
        custom.required = isOther;
      });
    }

    var signAllBtn = document.getElementById('signAllBtn');
    var saveSigBtn = document.getElementById('saveSigOnlyBtn');
    if (signAllBtn) signAllBtn.addEventListener('click', submitOneClickSignAll);
    if (saveSigBtn) saveSigBtn.addEventListener('click', saveStudentSignatureOnly);

    var signingArea = document.getElementById('signingUnlockedArea');
    if (signingArea) {
      signingArea.addEventListener('change', function (e) {
        if (e.target && e.target.classList.contains('sign-cell-cb')) {
          updateSelectedSignCount();
        }
      });
      signingArea.addEventListener('click', function (e) {
        var btn = e.target.closest('button[data-att-select]');
        if (!btn) return;
        var mode = btn.getAttribute('data-att-select');
        var month = btn.getAttribute('data-month');
        signingArea.querySelectorAll('.sign-cell-cb[data-month="' + CSS.escape(month) + '"]:not(:disabled)').forEach(function (cb) {
          cb.checked = mode === 'all';
        });
        updateSelectedSignCount();
      });
    }

    var attConfirmCb = document.getElementById('attReviewConfirmCb');
    if (attConfirmCb) {
      attConfirmCb.addEventListener('change', updateSelectedSignCount);
    }

    // Re-evaluate Save & Sign All enabled state deterministically whenever signature changes (including pointerleave/cancel)
    window.addEventListener('cvsu:sigchange', updateSelectedSignCount);

    // Clear sensitive PIN/OTP inputs on shared PCs when Auth modal is dismissed
    var authDlg = document.getElementById('authModal');
    if (authDlg) {
      authDlg.addEventListener('close', function () {
        ['loginPin', 'suPin', 'suConfirmPin', 'suOtp', 'rstOtp', 'rstNewPin', 'rstConfirmPin'].forEach(function (id) {
          var el = document.getElementById(id);
          if (el) el.value = '';
        });
      });
    }

    var printGradesBtn = document.getElementById('printGradesBtn');
    if (printGradesBtn) printGradesBtn.addEventListener('click', function () { preparePrintMeta('Grade Summary'); window.print(); });

    var explainArea = document.getElementById('gradeExplainArea');
    if (explainArea) {
      explainArea.addEventListener('click', function (e) {
        var btn = e.target.closest('button[data-grade-inquiry-idx]');
        if (!btn) return;
        var idx = parseInt(btn.getAttribute('data-grade-inquiry-idx'), 10);
        var list = (Api.state.studentData && Api.state.studentData.grades) || [];
        openGradeInquiryModal(list[idx] || null);
      });
    }
    var emptyInquiryBtn = document.getElementById('gradeInquiryBtn');
    if (emptyInquiryBtn) {
      emptyInquiryBtn.addEventListener('click', function () { openGradeInquiryModal(null); });
    }
    var giForm = document.getElementById('gradeInquiryForm');
    if (giForm) giForm.addEventListener('submit', submitGradeInquiryForm);
    var giDoneBtn = document.getElementById('giDoneCloseBtn');
    if (giDoneBtn) {
      giDoneBtn.addEventListener('click', function () {
        var dlg = document.getElementById('gradeInquiryModal');
        if (dlg && dlg.open) dlg.close();
      });
    }
    var giMsg = document.getElementById('giMessage');
    var giCnt = document.getElementById('giCharCount');
    if (giMsg && giCnt) {
      giMsg.addEventListener('input', function () {
        giCnt.textContent = giMsg.value.length + ' / 1000';
      });
    }
    var printReceiptBtn = document.getElementById('printReceiptBtn');
    if (printReceiptBtn) printReceiptBtn.addEventListener('click', function () { preparePrintMeta('Signing Receipt'); window.print(); });
    var printReceiptBtn2 = document.getElementById('printReceiptBtn2');
    if (printReceiptBtn2) printReceiptBtn2.addEventListener('click', function () { preparePrintMeta('Signing Receipt'); window.print(); });

    function preparePrintMeta(docKind) {
      var metaEl = document.getElementById('printDocMeta');
      if (!metaEl) return;
      var data = Api.state.studentData || {};
      var stu = data.student || {};
      var approvals = data.approvals || {};
      var ids = Object.keys(approvals).map(function (k) {
        var a = approvals[k];
        return a && a.approvalId ? (a.approvalId + (a.timestamp ? ' (' + String(a.timestamp).slice(0, 10) + ')' : '')) : '';
      }).filter(Boolean);
      var line = 'CvSU Grade Consultation Portal · ' + docKind +
        ' · Code: ' + (stu.aliasCode || 'Student') +
        (stu.section ? ' · Section: ' + stu.section : '') +
        ' · Printed: ' + new Date().toLocaleString() + ' (PHT / Asia/Singapore)';
      if (ids.length) {
        line += ' · Approvals (' + ids.length + '): ' + ids.join(', ');
      }
      metaEl.textContent = line;
    }

    ['wiLec', 'wiLab', 'wiLecWeight', 'wiTargetGrade'].forEach(function (id) {
      var el = document.getElementById(id);
      if (el) el.addEventListener('input', updateWhatIfCalc);
      if (el && el.tagName === 'SELECT') el.addEventListener('change', updateWhatIfCalc);
    });
    var wiCourseSel = document.getElementById('wiCourseSelect');
    if (wiCourseSel) {
      wiCourseSel.addEventListener('change', function () {
        var idx = parseInt(wiCourseSel.value, 10);
        var list = (Api.state.studentData && Api.state.studentData.grades) || [];
        var g = list[idx];
        if (!g) return;
        var wiLec = document.getElementById('wiLec');
        var wiLab = document.getElementById('wiLab');
        var wiWeight = document.getElementById('wiLecWeight');
        if (wiLec) wiLec.value = g.lecture !== undefined && g.lecture !== '' ? String(g.lecture) : '';
        if (wiLab) wiLab.value = g.laboratory !== undefined && g.laboratory !== '' ? String(g.laboratory) : '';
        if (wiWeight) {
          var rawW = g.breakdown && Number(g.breakdown.lectureWeight);
          wiWeight.value = (!isNaN(rawW) && rawW > 0) ? String(rawW <= 1 ? Math.round(rawW * 100) : Math.round(rawW)) : '60';
        }
        updateWhatIfCalc();
      });
    }
  }

  global.PortalStudent = {
    wireEvents: wireEvents,
    ensureSavedSignaturePreview: ensureSavedSignaturePreview,
    populateSignupSections: populateSignupSections,
    setAuthMode: setAuthMode,
    openAuthModal: openAuthModal,
    openChangePinModal: openChangePinModal,
    applyStudentSession: applyStudentSession,
    logoutStudent: logoutStudent
  };
})(window);
