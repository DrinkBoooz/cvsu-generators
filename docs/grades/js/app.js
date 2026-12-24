/**
 * docs/js/app.js
 * Portal bootstrap, accessible tab routing, Theme & reduced-motion Snowfall,
 * Public Board filter/sort/pagination, Feedback/Privacy/Terms modals, and session restore.
 */
(function (global) {
  'use strict';

  var Api = global.PortalApi;
  var Sig = global.PortalSignature;
  var Stu = global.PortalStudent;
  var Adm = global.PortalAdmin || null;
  var esc = Api.esc;
  var adminLoadPromise = null;
  var adminWired = false;

  function loadScriptOnce(src) {
    return new Promise(function (resolve, reject) {
      var existing = document.querySelector('script[data-lazy-src="' + src + '"]');
      if (existing) {
        if (existing.getAttribute('data-loaded') === '1') { resolve(); return; }
        existing.addEventListener('load', function () { resolve(); });
        existing.addEventListener('error', function () { reject(new Error('Failed to load ' + src)); });
        return;
      }
      var s = document.createElement('script');
      s.src = src;
      s.setAttribute('data-lazy-src', src);
      s.onload = function () { s.setAttribute('data-loaded', '1'); resolve(); };
      s.onerror = function () { reject(new Error('Failed to load ' + src)); };
      document.body.appendChild(s);
    });
  }

  function wireTablistKeyboard(tablist) {
    if (!tablist || tablist.dataset.kbWired === '1') return;
    tablist.dataset.kbWired = '1';
    tablist.addEventListener('keydown', function (e) {
      if (['ArrowRight', 'ArrowLeft', 'Home', 'End'].indexOf(e.key) < 0) return;
      var visibleTabs = Array.from(tablist.querySelectorAll('[role="tab"]')).filter(function (t) {
        return !t.classList.contains('hidden');
      });
      if (!visibleTabs.length) return;
      var idx = visibleTabs.indexOf(document.activeElement);
      if (idx < 0) return;
      e.preventDefault();
      var nextIdx = idx;
      if (e.key === 'ArrowRight') nextIdx = (idx + 1) % visibleTabs.length;
      else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + visibleTabs.length) % visibleTabs.length;
      else if (e.key === 'Home') nextIdx = 0;
      else if (e.key === 'End') nextIdx = visibleTabs.length - 1;
      visibleTabs[nextIdx].focus();
      visibleTabs[nextIdx].click();
    });
  }

  function mountAdminWorkspace() {
    if (document.getElementById('viewAdmin')) return;
    var tpl = document.getElementById('adminWorkspaceTpl');
    var mount = document.getElementById('adminWorkspaceMount');
    if (tpl && mount && tpl.content) {
      mount.replaceWith(tpl.content.cloneNode(true));
      var adminRoot = document.getElementById('viewAdmin');
      if (adminRoot) {
        adminRoot.querySelectorAll('[role="tablist"]').forEach(wireTablistKeyboard);
      }
    }
  }

  function ensureAdminLoaded() {
    mountAdminWorkspace();
    if (global.PortalAdmin) {
      Adm = global.PortalAdmin;
      if (!adminWired && typeof Adm.wireEvents === 'function') {
        adminWired = true;
        Adm.wireEvents();
      }
      return Promise.resolve(Adm);
    }
    if (!adminLoadPromise) {
      adminLoadPromise = loadScriptOnce('./ooxml-browser.js')
        .then(function () { return loadScriptOnce('./js/admin.js'); })
        .then(function () {
          Adm = global.PortalAdmin || null;
          if (Adm && !adminWired && typeof Adm.wireEvents === 'function') {
            adminWired = true;
            Adm.wireEvents();
          }
          return Adm;
        })
        .catch(function (err) {
          adminLoadPromise = null;
          throw err;
        });
    }
    return adminLoadPromise;
  }

  var effectAnimId = null;
  var effectParticles = [];
  var SEASONAL_EFFECT_META = {
    christmas: { label: 'Snow', shape: 'snow' },
    newyear: { label: 'Sparkles', shape: 'sparkle' },
    valentines: { label: 'Petals', shape: 'petal' },
    graduation: { label: 'Confetti', shape: 'confetti' },
    halloween: { label: 'Leaves', shape: 'leaf' }
  };

  function resolveSeasonalEvent(settingTheme) {
    var preview = String((Api.params && Api.params.get('previewTheme')) || '').trim().toLowerCase();
    if (preview && (preview === 'none' || Object.prototype.hasOwnProperty.call(SEASONAL_EFFECT_META, preview))) {
      return preview;
    }
    var t = String(settingTheme || 'auto').trim().toLowerCase();
    if (t !== 'auto') return t;
    var m = new Date().getMonth() + 1;
    if (m === 12) return 'christmas';
    if (m === 1) return 'newyear';
    if (m === 2) return 'valentines';
    if (m === 6 || m === 7) return 'graduation';
    if (m === 10) return 'halloween';
    return 'none';
  }

  function applyTheme(theme) {
    Api.state.theme = theme === 'light' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', Api.state.theme);
    try { localStorage.setItem(Api.storagePrefix + 'theme', Api.state.theme); } catch (err) {}
    var btn = document.getElementById('themeToggleBtn');
    if (btn) {
      btn.textContent = Api.state.theme === 'dark' ? 'Theme: Dark' : 'Theme: Light';
      btn.setAttribute('aria-pressed', Api.state.theme === 'dark' ? 'true' : 'false');
    }
  }

  function stopSeasonalEffects() {
    if (effectAnimId) {
      cancelAnimationFrame(effectAnimId);
      effectAnimId = null;
    }
    var canvas = document.getElementById('snowCanvas');
    if (canvas) {
      var ctx = canvas.getContext('2d');
      if (ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
  }

  function getSeasonalPalette(eventKey, isLight) {
    if (eventKey === 'christmas') {
      return isLight ? ['rgba(15, 118, 110, 0.30)', 'rgba(180, 83, 9, 0.22)'] : ['rgba(255, 255, 255, 0.58)', 'rgba(226, 232, 240, 0.45)'];
    }
    if (eventKey === 'newyear') {
      return isLight ? ['rgba(217, 119, 6, 0.42)', 'rgba(2, 132, 199, 0.38)', 'rgba(16, 185, 129, 0.34)'] : ['rgba(251, 191, 36, 0.65)', 'rgba(56, 189, 248, 0.60)', 'rgba(255, 255, 255, 0.55)'];
    }
    if (eventKey === 'valentines') {
      return isLight ? ['rgba(225, 29, 72, 0.32)', 'rgba(244, 63, 94, 0.28)', 'rgba(251, 113, 133, 0.32)'] : ['rgba(251, 113, 133, 0.52)', 'rgba(244, 63, 94, 0.48)', 'rgba(253, 164, 175, 0.45)'];
    }
    if (eventKey === 'graduation') {
      return isLight ? ['rgba(5, 150, 105, 0.38)', 'rgba(202, 138, 4, 0.40)', 'rgba(15, 118, 110, 0.32)'] : ['rgba(52, 211, 153, 0.58)', 'rgba(250, 204, 21, 0.60)', 'rgba(248, 250, 252, 0.45)'];
    }
    if (eventKey === 'halloween') {
      return isLight ? ['rgba(234, 88, 12, 0.36)', 'rgba(147, 51, 234, 0.28)', 'rgba(180, 83, 9, 0.34)'] : ['rgba(251, 146, 60, 0.56)', 'rgba(192, 132, 252, 0.48)', 'rgba(245, 158, 11, 0.52)'];
    }
    return ['rgba(255, 255, 255, 0.5)'];
  }

  function startSeasonalEffects(eventKey) {
    var canvas = document.getElementById('snowCanvas');
    var meta = SEASONAL_EFFECT_META[eventKey];
    if (!canvas || !meta) return;
    stopSeasonalEffects();
    var ctx = canvas.getContext('2d');
    if (!ctx) return;

    var viewW = window.innerWidth;
    var viewH = window.innerHeight;
    function resize() {
      var dpr = Math.min(window.devicePixelRatio || 1, 2);
      viewW = window.innerWidth;
      viewH = window.innerHeight;
      canvas.width = Math.round(viewW * dpr);
      canvas.height = Math.round(viewH * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    resize();

    var shape = meta.shape;
    var count = shape === 'snow'
      ? Math.min(55, Math.max(24, Math.floor(viewW / 28)))
      : Math.min(42, Math.max(18, Math.floor(viewW / 36)));

    effectParticles = [];
    for (var i = 0; i < count; i++) {
      effectParticles.push({
        x: Math.random() * viewW,
        y: Math.random() * viewH,
        r: shape === 'snow' ? (1.3 + Math.random() * 2.2) : (3.2 + Math.random() * 3.6),
        vy: shape === 'confetti' ? (0.75 + Math.random() * 1.1) : (0.45 + Math.random() * 0.85),
        vx: -0.35 + Math.random() * 0.7,
        rot: Math.random() * Math.PI * 2,
        vrot: (-0.03 + Math.random() * 0.06),
        sway: Math.random() * Math.PI * 2,
        colorIdx: i
      });
    }

    function drawParticle(p, fillStyle) {
      ctx.fillStyle = fillStyle;
      if (shape === 'snow') {
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        ctx.fill();
        return;
      }
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      if (shape === 'confetti') {
        ctx.fillRect(-p.r, -p.r * 0.45, p.r * 2, p.r * 0.9);
      } else if (shape === 'sparkle') {
        var s = p.r * 1.15;
        ctx.beginPath();
        ctx.moveTo(0, -s);
        ctx.quadraticCurveTo(0, 0, s, 0);
        ctx.quadraticCurveTo(0, 0, 0, s);
        ctx.quadraticCurveTo(0, 0, -s, 0);
        ctx.quadraticCurveTo(0, 0, 0, -s);
        ctx.fill();
      } else if (shape === 'petal') {
        var h = p.r * 0.95;
        ctx.beginPath();
        ctx.moveTo(0, h * 0.6);
        ctx.bezierCurveTo(-h, -h * 0.2, -h * 0.7, -h, 0, -h * 0.35);
        ctx.bezierCurveTo(h * 0.7, -h, h, -h * 0.2, 0, h * 0.6);
        ctx.fill();
      } else if (shape === 'leaf') {
        var lf = p.r * 1.2;
        ctx.beginPath();
        ctx.moveTo(0, -lf);
        ctx.quadraticCurveTo(lf * 0.85, -lf * 0.2, 0, lf);
        ctx.quadraticCurveTo(-lf * 0.85, -lf * 0.2, 0, -lf);
        ctx.fill();
      }
      ctx.restore();
    }

    function frame() {
      var curEv = document.body.getAttribute('data-event');
      if (!Api.state.effectsOn || curEv !== eventKey) {
        stopSeasonalEffects();
        return;
      }
      if (viewW !== window.innerWidth || viewH !== window.innerHeight) resize();
      ctx.clearRect(0, 0, viewW, viewH);
      var palette = getSeasonalPalette(eventKey, Api.state.theme === 'light');
      for (var j = 0; j < effectParticles.length; j++) {
        var p = effectParticles[j];
        p.sway += 0.02;
        p.y += p.vy;
        p.x += p.vx + Math.sin(p.sway) * 0.28;
        p.rot += p.vrot;
        if (p.y > viewH + 10) { p.y = -10; p.x = Math.random() * viewW; }
        if (p.x > viewW + 10) p.x = -10;
        if (p.x < -10) p.x = viewW + 10;
        drawParticle(p, palette[p.colorIdx % palette.length]);
      }
      effectAnimId = requestAnimationFrame(frame);
    }
    effectAnimId = requestAnimationFrame(frame);
  }

  function applyEffectsState() {
    var ev = document.body.getAttribute('data-event') || 'none';
    var meta = SEASONAL_EFFECT_META[ev] || null;
    var hasEffect = Boolean(meta);
    document.body.classList.toggle('effects-on', Boolean(hasEffect && Api.state.effectsOn));
    var btn = document.getElementById('effectsToggleBtn');
    if (btn) {
      btn.classList.toggle('hidden', !hasEffect);
      if (meta) {
        btn.textContent = meta.label + ': ' + (Api.state.effectsOn ? 'On' : 'Off');
        btn.setAttribute('aria-pressed', Api.state.effectsOn ? 'true' : 'false');
      }
    }
    if (hasEffect && Api.state.effectsOn) startSeasonalEffects(ev);
    else stopSeasonalEffects();
  }

  function switchView(view) {
    var views = ['public', 'grades', 'signing', 'admin'];
    if (views.indexOf(view) < 0) view = 'grades';
    Api.state.activeView = view;

    views.forEach(function (v) {
      var cap = v.charAt(0).toUpperCase() + v.slice(1);
      var sec = document.getElementById('view' + cap);
      var tab = document.getElementById('tab' + cap);
      var isAct = v === view;
      if (sec) sec.classList.toggle('hidden', !isAct);
      if (tab) {
        tab.setAttribute('aria-selected', isAct ? 'true' : 'false');
        tab.setAttribute('tabindex', isAct ? '0' : '-1');
        if (v !== 'admin') {
          tab.classList.toggle('btn-neutral', isAct);
          tab.classList.toggle('portal-btn', !isAct);
        }
      }
    });
    if (view === 'signing' && Stu && typeof Stu.ensureSavedSignaturePreview === 'function') {
      Stu.ensureSavedSignaturePreview();
    }
  }

  var lastSectionPillsKey = null;

  function renderSectionPills(sections, activeSec) {
    var wrap = document.getElementById('sectionPills');
    if (!wrap) return;
    var key = (Array.isArray(sections) ? sections.join('|') : '') + '::' + String(activeSec || '');
    if (key === lastSectionPillsKey) return;
    lastSectionPillsKey = key;
    if (!sections || !sections.length) {
      wrap.innerHTML = '';
      return;
    }
    var pills = [''].concat(sections);
    wrap.innerHTML = pills.map(function (s) {
      var isAct = s === activeSec;
      return '<button type="button" class="btn btn-xs font-mono ' + (isAct ? 'btn-neutral' : 'portal-btn') + '" aria-pressed="' + (isAct ? 'true' : 'false') + '" data-sec-pill="' + esc(s) + '">' +
        esc(s || 'All') +
      '</button>';
    }).join('');
  }

  function renderPublicBoardTable() {
    var data = Api.state.publicData;
    var items = (data && Array.isArray(data.items)) ? data.items : [];
    var q = (document.getElementById('aliasSearch').value || '').trim().toUpperCase();
    var sec = document.getElementById('sectionFilter').value;
    var pageSize = parseInt(document.getElementById('pageSizeSelect').value, 10) || 0;

    var filtered = items.filter(function (it) {
      if (sec && it.section !== sec) return false;
      if (q && String(it.aliasCode || '').toUpperCase().indexOf(q) < 0) return false;
      return true;
    });

    var key = Api.state.sortKey;
    var dir = Api.state.sortDir === 'desc' ? -1 : 1;
    filtered.sort(function (a, b) {
      var av = a[key], bv = b[key];
      if (key === 'docsSigned' || key === 'transmuted') {
        var an = parseFloat(av), bn = parseFloat(bv);
        if (!isNaN(an) && !isNaN(bn)) return (an - bn) * dir;
      }
      return String(av || '').localeCompare(String(bv || '')) * dir;
    });

    ['aliasCode', 'section', 'transmuted', 'docsSigned'].forEach(function (k) {
      var th = document.getElementById('thSort_' + k);
      var ind = document.getElementById('sortInd_' + k);
      if (th) th.setAttribute('aria-sort', k === key ? (dir > 0 ? 'ascending' : 'descending') : 'none');
      if (ind) {
        ind.innerHTML = k === key
          ? (dir > 0
              ? '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" fill="currentColor" class="inline w-3 h-3 ml-0.5 align-text-bottom" aria-hidden="true"><path fill-rule="evenodd" d="M11.78 9.78a.75.75 0 0 1-1.06 0L8 7.06 5.28 9.78a.75.75 0 0 1-1.06-1.06l3.25-3.25a.75.75 0 0 1 1.06 0l3.25 3.25a.75.75 0 0 1 0 1.06Z" clip-rule="evenodd"/></svg>'
              : '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" fill="currentColor" class="inline w-3 h-3 ml-0.5 align-text-bottom" aria-hidden="true"><path fill-rule="evenodd" d="M4.22 6.22a.75.75 0 0 1 1.06 0L8 8.94l2.72-2.72a.75.75 0 1 1 1.06 1.06l-3.25 3.25a.75.75 0 0 1-1.06 0L4.22 7.28a.75.75 0 0 1 0-1.06Z" clip-rule="evenodd"/></svg>')
          : '';
      }
    });

    var total = filtered.length;
    var pages = pageSize > 0 ? Math.max(1, Math.ceil(total / pageSize)) : 1;
    if (Api.state.boardPage > pages) Api.state.boardPage = pages;
    if (Api.state.boardPage < 1) Api.state.boardPage = 1;

    var slice = pageSize > 0
      ? filtered.slice((Api.state.boardPage - 1) * pageSize, Api.state.boardPage * pageSize)
      : filtered;

    var tbody = document.getElementById('publicTableBody');
    if (!slice.length) {
      tbody.innerHTML = '<tr><td colspan="6" class="text-center font-mono text-xs opacity-70 py-8">No public records to display.</td></tr>';
    } else {
      tbody.innerHTML = slice.map(function (it) {
        return '<tr class="font-mono text-xs">' +
          '<td class="font-bold">' + esc(it.aliasCode) + '</td>' +
          '<td>' + esc(it.section) + '</td>' +
          '<td>' + esc(it.courseCode) + '</td>' +
          '<td><span class="badge badge-sm ' + Api.gradeBadgeClass(it.remarks, it.transmuted) + ' font-bold">' + esc(it.transmuted || '--') + '</span></td>' +
          '<td>' + esc(it.remarks || '--') + '</td>' +
          '<td class="text-right">' + (Number(it.docsSigned) || 0) + '</td>' +
        '</tr>';
      }).join('');
    }

    document.getElementById('paginationInfo').textContent = 'Showing ' + slice.length + ' of ' + total;
    document.getElementById('pageIndicator').textContent = Api.state.boardPage + ' / ' + pages;
    document.getElementById('prevPageBtn').disabled = Api.state.boardPage <= 1;
    document.getElementById('nextPageBtn').disabled = Api.state.boardPage >= pages;
    renderSectionPills((data && data.sections) || [], sec);
  }

  function setConnectionStatus(kind, label) {
    var ping = document.getElementById('connDotPing');
    var core = document.getElementById('connDotCore');
    var updated = document.getElementById('lastUpdatedLabel');
    var sr = document.getElementById('connStatusSr');
    var stripStatus = document.getElementById('connStatusLabel');
    var cls = kind === 'ok' ? 'status-success' : (kind === 'error' ? 'status-error' : 'status-warning');
    if (ping) {
      ping.className = 'status ' + cls + (kind === 'connecting' ? ' animate-ping motion-reduce:animate-none' : ' hidden');
    }
    if (core) {
      core.className = 'status ' + cls;
    }
    if (updated) {
      if (kind === 'ok' && label) updated.textContent = label;
      updated.classList.toggle('hidden', kind !== 'ok');
    }
    var statusText = kind === 'ok' ? 'Online' : (label || (kind === 'error' ? 'Offline' : 'Connecting...'));
    if (sr) sr.textContent = statusText;
    if (stripStatus) {
      stripStatus.textContent = statusText;
      stripStatus.classList.toggle('hidden', kind === 'ok');
    }
  }

  function syncMainTabBarVisibility() {
    var bar = document.getElementById('mainTabBar');
    if (!bar) return;
    var meta = (Api.state.publicData && Api.state.publicData.meta) || {};
    var isPublic = Boolean(meta.publishEnabled) && meta.publicBoardMode !== 'private';
    var hasStudent = Boolean(Api.state.studentToken);
    var hasAdmin = Boolean(Api.state.adminToken);
    var showBar = hasStudent || hasAdmin || isPublic;
    bar.classList.toggle('hidden', !showBar);
    var hdrSignIn = document.getElementById('openSignInHdrBtn');
    if (hdrSignIn) {
      hdrSignIn.classList.toggle('hidden', hasStudent || !isPublic);
    }
    var hdrSignUp = document.getElementById('openLoginBtn');
    if (hdrSignUp) {
      hdrSignUp.classList.toggle('hidden', hasStudent || !isPublic);
    }
  }

  var prefetchedPublicData = null;
  var prefetchedPublicPromise = null;
  var updateCustomTenantBanner = null;

  function applyPublicMetaToHeader(meta, version) {
    if (!meta || typeof meta !== 'object') return;
    var navTitle = document.getElementById('navTitle');
    var eventBadge = document.getElementById('eventBadge');
    if (navTitle && meta.courseTitle) navTitle.textContent = meta.courseTitle;
    if (eventBadge && meta.termLabel) eventBadge.textContent = meta.termLabel;
    if (meta.courseTitle) document.title = meta.courseTitle;
    var verEl = document.getElementById('portalFooterVersion');
    if (verEl && version) {
      verEl.textContent = ' · v' + String(version).replace(/^v/i, '');
    }
    if (meta.eventTheme) {
      var ev = resolveSeasonalEvent(meta.eventTheme);
      document.body.setAttribute('data-event', ev);
      applyEffectsState();
    }
    var noticeWrap = document.getElementById('eventCallout');
    var noticeTitle = document.getElementById('eventCalloutTitle');
    var noticeText = document.getElementById('eventCalloutText');
    if (noticeWrap && noticeTitle && noticeText) {
      var notice = String(meta.portalNotice || '').trim();
      if (notice) {
        noticeTitle.textContent = 'Notice:';
        noticeText.textContent = notice;
        noticeWrap.classList.remove('hidden');
      } else {
        noticeWrap.classList.add('hidden');
      }
    }
  }

  function hydrateCachedPublicMeta() {
    try {
      var raw = localStorage.getItem(Api.storagePrefix + 'publicMetaV1');
      if (!raw) return;
      var cached = JSON.parse(raw);
      if (cached && cached.meta) {
        applyPublicMetaToHeader(cached.meta, cached.version);
        if (!Api.state.publicData) {
          Api.state.publicData = { meta: cached.meta };
        }
        if (Array.isArray(cached.meta.availableSections) && cached.meta.availableSections.length && Stu && typeof Stu.populateSignupSections === 'function') {
          Stu.populateSignupSections(cached.meta.availableSections);
        }
        var reqOtp = Boolean(cached.meta.requireEmailOtpOnSignup);
        var otpBlock = document.getElementById('suOtpBlock');
        var otpInput = document.getElementById('suOtp');
        if (otpBlock) otpBlock.classList.toggle('hidden', !reqOtp);
        if (otpInput) otpInput.required = reqOtp;
      }
    } catch (e) {}
  }

  function saveCachedPublicMeta(meta, version) {
    try {
      if (!meta) return;
      var pubSections = (Api.state.publicData && Array.isArray(Api.state.publicData.sections)) ? Api.state.publicData.sections : [];
      var availSecs = Array.isArray(meta.availableSections) && meta.availableSections.length
        ? meta.availableSections
        : pubSections;
      var safeMeta = {
        courseTitle: String(meta.courseTitle || '').slice(0, 120),
        termLabel: String(meta.termLabel || '').slice(0, 80),
        eventTheme: String(meta.eventTheme || 'auto').slice(0, 32),
        portalNotice: String(meta.portalNotice || '').slice(0, 240),
        feedbackAccessMode: String(meta.feedbackAccessMode || 'public'),
        availableSections: availSecs.slice(0, 100).map(function (s) { return String(s || '').slice(0, 64); }).filter(Boolean),
        requireEmailOtpOnSignup: Boolean(meta.requireEmailOtpOnSignup)
      };
      localStorage.setItem(Api.storagePrefix + 'publicMetaV1', JSON.stringify({
        meta: safeMeta,
        version: version ? String(version).slice(0, 24) : ''
      }));
    } catch (e) {}
  }

  async function loadPublicShowcase() {
    var btn = document.getElementById('refreshBoardBtn');
    var retryBtn = document.getElementById('globalAlertRetryBtn');
    if (retryBtn) retryBtn.classList.add('hidden');
    setConnectionStatus('connecting', 'Connecting...');
    await Api.withLoading(btn, 'Refreshing...', async function () {
      try {
        var data = prefetchedPublicData;
        if (!data && prefetchedPublicPromise) {
          try { data = await prefetchedPublicPromise; } catch (e) { data = null; }
        }
        prefetchedPublicData = null;
        prefetchedPublicPromise = null;
        if (!data) data = await Api.apiGet();
        if (!data || !data.ok) {
          setConnectionStatus('error', 'Sync failed');
          Api.showGlobalAlert((data && data.error) || 'Unable to connect to the Grade Portal backend.', 'error');
          return;
        }
        Api.state.publicData = data;
        var meta = data.meta || {};
        applyPublicMetaToHeader(meta, data.version);
        saveCachedPublicMeta(meta, data.version);
        if (Api.isCustomTenant && meta.portalVerifyCode && typeof updateCustomTenantBanner === 'function') {
          updateCustomTenantBanner(meta.portalVerifyCode);
        }

        var isPublic = Boolean(meta.publishEnabled) && meta.publicBoardMode !== 'private';
        document.getElementById('tabPublic').classList.toggle('hidden', !isPublic);
        if (!isPublic && Api.state.activeView === 'public') {
          switchView('grades');
        }
        var isAggOnly = meta.publicBoardMode === 'aggregatesOnly';
        var standingCard = document.getElementById('publicStandingCard');
        var distCard = document.getElementById('publicDistCard');
        if (standingCard) standingCard.classList.toggle('hidden', isAggOnly);
        if (distCard) {
          distCard.classList.toggle('lg:col-span-3', isAggOnly);
          distCard.classList.toggle('lg:col-span-1', !isAggOnly);
        }
        syncMainTabBarVisibility();

        var sum = data.summary || {};
        var total = Number(sum.totalStudents) || 0;
        var passed = Number(sum.passedCount) || 0;
        document.getElementById('statTotal').textContent = String(total);
        document.getElementById('statPassed').textContent = String(passed);
        document.getElementById('statPassRate').textContent = (total > 0 ? Math.round((passed / total) * 100) : 0) + '% pass rate';
        document.getElementById('statSections').textContent = String(Number(sum.sectionsCount) || 0);
        document.getElementById('statSigned').textContent = String(Number(sum.signedFormsTotal) || 0);

        Api.renderDistributionBars(document.getElementById('distributionList'), data.distribution, total);

        var secSel = document.getElementById('sectionFilter');
        var secs = Array.isArray(data.sections) ? data.sections : [];
        if (secSel) {
          var prev = secSel.value;
          secSel.innerHTML = '<option value="">All Sections</option>' +
            secs.map(function (s) { return '<option value="' + esc(s) + '">' + esc(s) + '</option>'; }).join('');
          if (prev) secSel.value = prev;
        }
        var signupSecs = (data.meta && Array.isArray(data.meta.availableSections) && data.meta.availableSections.length)
          ? data.meta.availableSections
          : secs;
        Stu.populateSignupSections(signupSecs);
        var suForm = document.getElementById('formSignup');
        if (suForm && !suForm.classList.contains('hidden')) {
          var reqOtp = Boolean(meta && meta.requireEmailOtpOnSignup);
          var otpBlock = document.getElementById('suOtpBlock');
          var otpInput = document.getElementById('suOtp');
          if (otpBlock) otpBlock.classList.toggle('hidden', !reqOtp);
          if (otpInput) otpInput.required = reqOtp;
        }
        renderPublicBoardTable();

        setConnectionStatus('ok', 'Synced ' + new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
      } catch (err) {
        setConnectionStatus('error', navigator.onLine === false ? 'Offline' : 'Sync failed');
        Api.showGlobalAlert('Could not reach the portal backend. Please check your connection and retry.', 'error');
        var rBtn = document.getElementById('globalAlertRetryBtn');
        if (rBtn) rBtn.classList.remove('hidden');
      }
    });
  }

  function openFeedbackModal() {
    Api.setInlineBox('fbError', '');
    Api.setInlineBox('fbSuccess', '');
    var anonWrap = document.getElementById('fbAnonymousWrap');
    if (anonWrap) anonWrap.classList.toggle('hidden', !Api.state.studentToken);
    var meta = (Api.state.publicData && Api.state.publicData.meta) || {};
    var requiresSignIn = meta.feedbackAccessMode === 'authenticated' && !Api.state.studentToken;
    var fieldsWrap = document.getElementById('fbFieldsWrap');
    var signInCta = document.getElementById('fbSignInCtaBtn');
    var doneBtn = document.getElementById('fbDoneCloseBtn');
    if (fieldsWrap) fieldsWrap.classList.toggle('hidden', requiresSignIn);
    if (signInCta) signInCta.classList.toggle('hidden', !requiresSignIn);
    if (doneBtn) doneBtn.classList.add('hidden');
    var submitBtn = document.getElementById('submitFeedbackBtn');
    if (submitBtn) submitBtn.disabled = requiresSignIn;
    if (requiresSignIn) {
      Api.setInlineBox('fbError', 'Please sign in as a student to submit feedback.');
    }
    var dlg = document.getElementById('feedbackModal');
    if (dlg && typeof dlg.showModal === 'function') {
      dlg.showModal();
      var focusTarget = requiresSignIn ? signInCta : document.getElementById('fbCategory');
      if (focusTarget && typeof focusTarget.focus === 'function') focusTarget.focus();
    }
  }

  var lastDialogTrigger = null;

  function wireDialogFocusRestore() {
    if (typeof HTMLDialogElement === 'undefined' || !HTMLDialogElement.prototype || HTMLDialogElement.prototype._cvsuFocusWired) return;
    HTMLDialogElement.prototype._cvsuFocusWired = true;
    var origShowModal = HTMLDialogElement.prototype.showModal;
    HTMLDialogElement.prototype.showModal = function () {
      var active = document.activeElement;
      if (active && active !== document.body && active !== document.documentElement) {
        this._cvsuReturnFocusEl = active;
        lastDialogTrigger = active;
      } else {
        this._cvsuReturnFocusEl = null;
      }
      if (!this._cvsuCloseFocusWired) {
        this._cvsuCloseFocusWired = true;
        this.addEventListener('close', function () {
          var target = this._cvsuReturnFocusEl || lastDialogTrigger;
          this._cvsuReturnFocusEl = null;
          if (!document.querySelector('dialog[open]') && target && target.isConnected && typeof target.focus === 'function') {
            try { target.focus(); } catch (e) {}
          }
        });
      }
      return origShowModal.apply(this, arguments);
    };
  }

  function openInfoModal(id) {
    var dlg = document.getElementById(id);
    if (dlg && typeof dlg.showModal === 'function') {
      if (document.activeElement && document.activeElement !== document.body && document.activeElement !== document.documentElement) {
        lastDialogTrigger = document.activeElement;
      }
      dlg.showModal();
    }
  }

  async function submitFeedbackForm(e) {
    e.preventDefault();
    Api.setInlineBox('fbError', '');
    Api.setInlineBox('fbSuccess', '');
    var msg = (document.getElementById('fbMessage').value || '').trim();
    var btn = document.getElementById('submitFeedbackBtn');
    await Api.withLoading(btn, 'Sending feedback...', async function () {
      try {
        var res = await Api.apiPost({
          action: 'submitFeedback',
          category: document.getElementById('fbCategory').value,
          rating: parseInt(document.getElementById('fbRating').value, 10) || 5,
          message: msg,
          anonymous: document.getElementById('fbAnonymous').checked,
          token: Api.state.studentToken || '',
          clientNonce: Api.getFeedbackClientNonce()
        });
        if (!res.ok) {
          Api.setInlineBox('fbError', res.error || 'Could not send feedback.');
          return;
        }
        Api.setInlineBox('fbSuccess', res.message || 'Thank you. Your feedback has been recorded.');
        document.getElementById('fbMessage').value = '';
        var cnt = document.getElementById('fbCharCount');
        if (cnt) cnt.textContent = '0 / 1000';
        var fieldsWrap = document.getElementById('fbFieldsWrap');
        var doneBtn = document.getElementById('fbDoneCloseBtn');
        if (fieldsWrap) fieldsWrap.classList.add('hidden');
        if (doneBtn) {
          doneBtn.classList.remove('hidden');
          doneBtn.focus();
        }
      } catch (err) {
        Api.setInlineBox('fbError', 'Connection error while sending feedback.');
      }
    });
  }

  async function restoreSessions() {
    var tasks = [];
    var savedStu = null;
    try { savedStu = sessionStorage.getItem(Api.storagePrefix + 'studentToken'); } catch (e) {}
    if (savedStu) {
      tasks.push((async function () {
        try {
          var res = await Api.apiPost({ action: 'me', token: savedStu });
          if (res && res.ok) {
            Stu.applyStudentSession(savedStu, res);
          } else {
            sessionStorage.removeItem(Api.storagePrefix + 'studentToken');
          }
        } catch (err) {
          Api.showGlobalAlert('Could not restore your previous student session.', 'warning');
        }
      })());
    }

    var savedAdm = null;
    var savedExp = 0;
    try {
      savedAdm = sessionStorage.getItem(Api.storagePrefix + 'adminToken');
      savedExp = parseInt(sessionStorage.getItem(Api.storagePrefix + 'adminExp') || '0', 10) || 0;
    } catch (e) {}
    if (savedAdm) {
      tasks.push((async function () {
        try {
          // Preload admin bundle concurrently with adminOverview RPC to eliminate sequential waterfall
          var results = await Promise.all([
            Api.apiPost({ action: 'adminOverview', adminToken: savedAdm }),
            ensureAdminLoaded().catch(function () { return null; })
          ]);
          var aRes = results[0];
          if (aRes && aRes.ok) {
            if (!Adm) await ensureAdminLoaded();
            Api.state.adminToken = savedAdm;
            Api.state.adminExp = savedExp || (Date.now() + 60 * 60 * 1000);
            document.getElementById('tabAdmin').classList.remove('hidden');
            if (Adm) {
              Adm.renderAdminOverview(aRes);
              Adm.startSessionCountdown();
            }
            syncMainTabBarVisibility();
            if (Api.params.get('admin') === '1') switchView('admin');
          } else {
            sessionStorage.removeItem(Api.storagePrefix + 'adminToken');
            sessionStorage.removeItem(Api.storagePrefix + 'adminExp');
          }
        } catch (err) {
          // Ignore transient admin restore error
        }
      })());
    }

    if (tasks.length) await Promise.all(tasks);
  }

  function wireGlobalEvents() {
    wireDialogFocusRestore();
    // Theme & Snow toggles
    var themeBtn = document.getElementById('themeToggleBtn');
    if (themeBtn) themeBtn.addEventListener('click', function () {
      applyTheme(Api.state.theme === 'dark' ? 'light' : 'dark');
    });

    var effBtn = document.getElementById('effectsToggleBtn');
    if (effBtn) effBtn.addEventListener('click', function () {
      Api.state.effectsOn = !Api.state.effectsOn;
      try { localStorage.setItem(Api.storagePrefix + 'effectsOn', Api.state.effectsOn ? '1' : '0'); } catch (err) {}
      applyEffectsState();
    });

    // Header actions & tabs
    document.getElementById('openLoginBtn').addEventListener('click', function () { Stu.openAuthModal('signup'); });
    var signInHdrBtn = document.getElementById('openSignInHdrBtn');
    if (signInHdrBtn) signInHdrBtn.addEventListener('click', function () { Stu.openAuthModal('login'); });
    document.getElementById('openChangePinBtn').addEventListener('click', Stu.openChangePinModal);
    document.getElementById('logoutBtn').addEventListener('click', Stu.logoutStudent);
    document.getElementById('refreshBoardBtn').addEventListener('click', async function () {
      var view = Api.state.activeView;
      if ((view === 'grades' || view === 'signing') && Api.state.studentToken) {
        var btn = document.getElementById('refreshBoardBtn');
        await Api.withLoading(btn, 'Refreshing...', async function () {
          try {
            var res = await Api.apiPost({ action: 'me', token: Api.state.studentToken });
            if (res && res.ok) {
              Stu.applyStudentSession(Api.state.studentToken, res);
              setConnectionStatus('ok', 'Synced ' + new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
            } else {
              Api.showGlobalAlert((res && res.error) || 'Could not refresh your record.', 'error');
            }
          } catch (err) {
            setConnectionStatus('error', navigator.onLine === false ? 'Offline' : 'Sync failed');
            Api.showGlobalAlert('Could not reach the portal backend. Please check your connection and retry.', 'error');
          }
        });
        return;
      }
      if (view === 'admin' && Api.state.adminToken && Adm && typeof Adm.refreshAdminOverview === 'function') {
        await Adm.refreshAdminOverview();
        setConnectionStatus('ok', 'Synced ' + new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
        return;
      }
      await loadPublicShowcase();
    });

    // WCAG 2.1 AA keyboard navigation on [role="tablist"] (ArrowLeft/ArrowRight/Home/End)
    document.querySelectorAll('[role="tablist"]').forEach(wireTablistKeyboard);

    document.querySelectorAll('[data-switch-view]').forEach(function (el) {
      el.addEventListener('click', function () {
        switchView(el.getAttribute('data-switch-view'));
      });
    });
    document.querySelectorAll('[data-open-auth]').forEach(function (el) {
      el.addEventListener('click', function () {
        Stu.openAuthModal(el.getAttribute('data-open-auth'));
      });
    });
    document.querySelectorAll('[data-auth-mode]').forEach(function (el) {
      el.addEventListener('click', function () {
        Stu.setAuthMode(el.getAttribute('data-auth-mode'));
      });
    });

    // Delegated password visibility toggle (zero inline onclick)
    document.addEventListener('click', function (e) {
      var btn = e.target.closest('button[data-toggle-pw]');
      if (!btn) return;
      var target = document.getElementById(btn.getAttribute('data-toggle-pw'));
      if (!target) return;
      var isPw = target.type === 'password';
      target.type = isPw ? 'text' : 'password';
      btn.textContent = isPw ? 'Hide' : 'Show';
      btn.setAttribute('aria-pressed', isPw ? 'true' : 'false');
    });

    // Public Board controls
    var onAliasSearch = Api.debounce(function () {
      Api.state.boardPage = 1;
      renderPublicBoardTable();
    }, 150);
    document.getElementById('aliasSearch').addEventListener('input', onAliasSearch);
    document.getElementById('sectionFilter').addEventListener('change', function () { Api.state.boardPage = 1; renderPublicBoardTable(); });
    document.getElementById('pageSizeSelect').addEventListener('change', function () { Api.state.boardPage = 1; renderPublicBoardTable(); });
    document.getElementById('prevPageBtn').addEventListener('click', function () { Api.state.boardPage--; renderPublicBoardTable(); });
    document.getElementById('nextPageBtn').addEventListener('click', function () { Api.state.boardPage++; renderPublicBoardTable(); });

    document.getElementById('sectionPills').addEventListener('click', function (e) {
      var b = e.target.closest('button[data-sec-pill]');
      if (!b) return;
      document.getElementById('sectionFilter').value = b.getAttribute('data-sec-pill') || '';
      Api.state.boardPage = 1;
      renderPublicBoardTable();
    });

    document.querySelectorAll('button[data-sort-key]').forEach(function (b) {
      b.addEventListener('click', function () {
        var k = b.getAttribute('data-sort-key');
        if (Api.state.sortKey === k) Api.state.sortDir = Api.state.sortDir === 'asc' ? 'desc' : 'asc';
        else { Api.state.sortKey = k; Api.state.sortDir = 'asc'; }
        renderPublicBoardTable();
      });
    });

    var dismissAlertBtn = document.getElementById('dismissGlobalAlertBtn');
    if (dismissAlertBtn) dismissAlertBtn.addEventListener('click', function () {
      Api.showGlobalAlert('');
    });

    var editDatesBtn = document.getElementById('editSignDatesBtn');
    if (editDatesBtn) editDatesBtn.addEventListener('click', function () {
      var acc = document.getElementById('reviewAccordionToggle');
      if (acc) {
        acc.checked = true;
        var scrollBehavior = (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) ? 'auto' : 'smooth';
        acc.scrollIntoView({ behavior: scrollBehavior, block: 'center' });
      }
    });

    // Footer modals
    var helpBtn = document.getElementById('openHelpBtn');
    if (helpBtn) helpBtn.addEventListener('click', function () { openInfoModal('helpModal'); });
    document.getElementById('openFeedbackBtn').addEventListener('click', openFeedbackModal);
    document.getElementById('openPrivacyBtn').addEventListener('click', function () { openInfoModal('privacyModal'); });
    document.getElementById('openTermsBtn').addEventListener('click', function () { openInfoModal('termsModal'); });
    document.querySelectorAll('[data-open-modal]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var targetId = btn.getAttribute('data-open-modal');
        if (targetId) openInfoModal(targetId);
      });
    });
    document.getElementById('openAdminBtn').addEventListener('click', function () {
      ensureAdminLoaded().then(function () {
        if (Api.state.adminToken) switchView('admin');
        else if (Adm) Adm.openAdminLoginModal();
      }).catch(function () {
        Api.showGlobalAlert('Unable to load Instructor Admin tools. Please refresh and try again.', 'error');
      });
    });

    // Eager pre-hydration submit guard for #formAdminLogin so early submission before
    // lazy-loaded admin.js attaches its listener can never fall back to a native navigation.
    var fAdminGuard = document.getElementById('formAdminLogin');
    if (fAdminGuard) {
      fAdminGuard.addEventListener('submit', function (e) {
        e.preventDefault();
        if (adminWired) return;
        var btn = document.getElementById('submitAdminLoginBtn');
        if (btn) {
          btn.disabled = true;
          btn.textContent = 'Loading admin tools...';
        }
        ensureAdminLoaded().then(function () {
          if (btn) {
            btn.disabled = false;
            btn.textContent = 'Unlock';
          }
          if (Adm && typeof Adm.submitAdminLogin === 'function') {
            Adm.submitAdminLogin(e);
          }
        }).catch(function () {
          if (btn) {
            btn.disabled = false;
            btn.textContent = 'Unlock';
          }
          Api.setInlineBox('adminLoginErr', 'Unable to load admin tools. Please refresh and try again.');
        });
      });
    }

    var fbForm = document.getElementById('feedbackForm');
    if (fbForm) fbForm.addEventListener('submit', submitFeedbackForm);
    var fbDoneBtn = document.getElementById('fbDoneCloseBtn');
    if (fbDoneBtn) {
      fbDoneBtn.addEventListener('click', function () {
        var dlg = document.getElementById('feedbackModal');
        if (dlg && dlg.open) dlg.close();
      });
    }
    var fbSignInCta = document.getElementById('fbSignInCtaBtn');
    if (fbSignInCta) {
      fbSignInCta.addEventListener('click', function () {
        var dlg = document.getElementById('feedbackModal');
        if (dlg && dlg.open) dlg.close();
        if (Stu && typeof Stu.openAuthModal === 'function') Stu.openAuthModal('login');
      });
    }
    var fbMsg = document.getElementById('fbMessage');
    if (fbMsg) fbMsg.addEventListener('input', function () {
      var cnt = document.getElementById('fbCharCount');
      if (cnt) cnt.textContent = fbMsg.value.length + ' / 1000';
    });

    // Global '/' shortcut focuses Public Board search when viewing Class Standing
    document.addEventListener('keydown', function (e) {
      if (e.key !== '/' || Api.state.activeView !== 'public') return;
      var tag = (e.target && e.target.tagName) ? e.target.tagName.toUpperCase() : '';
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      var search = document.getElementById('aliasSearch');
      if (search && !search.closest('.hidden')) {
        e.preventDefault();
        search.focus();
      }
    });
    // Clean up ?admin=1 / ?view=... query params when deep-linked modals are dismissed
    function clearDeepLinkParams() {
      try {
        var u = new URL(window.location.href);
        if (u.searchParams.has('admin') || u.searchParams.has('view')) {
          u.searchParams.delete('admin');
          u.searchParams.delete('view');
          window.history.replaceState(null, '', u.pathname + (u.search ? u.search : '') + u.hash);
        }
      } catch (err) {}
    }
    ['adminLoginModal', 'feedbackModal', 'privacyModal', 'termsModal', 'helpModal'].forEach(function (id) {
      var dlg = document.getElementById(id);
      if (dlg) dlg.addEventListener('close', clearDeepLinkParams);
    });
    var alertRetryBtn = document.getElementById('globalAlertRetryBtn');
    if (alertRetryBtn) {
      alertRetryBtn.addEventListener('click', function () {
        Api.showGlobalAlert('');
        loadPublicShowcase();
      });
    }
  }

  async function init() {
    // Defense-in-depth frame-busting guard (static hosting cannot emit HTTP frame-ancestors)
    if (window.top !== window.self) {
      try {
        window.top.location = window.self.location;
      } catch (err) {
        // Sandboxed iframe blocked top navigation: immediately wipe DOM so portal cannot be clickjacked
        document.body.innerHTML = '<div class="p-8 font-mono text-center">Embedding this portal inside a frame is disabled for security.</div>';
        return;
      }
    }

    // Register offline-shell Service Worker for PWA installability
    if ('serviceWorker' in navigator && (window.location.protocol === 'https:' || window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')) {
      navigator.serviceWorker.register('./sw.js').catch(function () {});
    }

    // Offline / online status notice (ASD-STE100 concise messaging)
    window.addEventListener('offline', function () {
      Api.showGlobalAlert('You are offline. Connect to the internet to load grades or sign forms.', 'warning');
    });
    window.addEventListener('online', function () {
      Api.showGlobalAlert('Connection restored. Click Retry to sync.', 'info');
      var rBtn = document.getElementById('globalAlertRetryBtn');
      if (rBtn) rBtn.classList.remove('hidden');
    });

    // Optional PWA Install button (hidden on custom ?id= tenants because manifest start_url points to default ./)
    var deferredInstallPrompt = null;
    var installBtn = document.getElementById('pwaInstallBtn');
    window.addEventListener('beforeinstallprompt', function (ev) {
      ev.preventDefault();
      if (Api.isCustomTenant) return;
      deferredInstallPrompt = ev;
      if (installBtn) installBtn.classList.remove('hidden');
    });
    if (installBtn) {
      installBtn.addEventListener('click', function () {
        if (!deferredInstallPrompt) return;
        deferredInstallPrompt.prompt();
        deferredInstallPrompt.userChoice.finally(function () {
          deferredInstallPrompt = null;
          installBtn.classList.add('hidden');
        });
      });
    }

    // Saved theme (defaults to OS prefers-color-scheme on first visit) & prefers-reduced-motion check
    var osPrefTheme = (window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches) ? 'light' : 'dark';
    var savedTheme = osPrefTheme;
    try { savedTheme = localStorage.getItem(Api.storagePrefix + 'theme') || osPrefTheme; } catch (err) {}
    applyTheme(savedTheme);

    var prefersReduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    try {
      var savedEff = localStorage.getItem(Api.storagePrefix + 'effectsOn');
      Api.state.effectsOn = savedEff !== null ? savedEff === '1' : !prefersReduced;
    } catch (err) {
      Api.state.effectsOn = !prefersReduced;
    }

    // Custom multi-tenant ?id= verification banner + short Portal Code confirmation modal
    if (Api.invalidTenantId) {
      Api.showGlobalAlert('The ?id= deployment parameter in this link is invalid or truncated. Ask your instructor for a fresh portal link, or open the default portal explicitly.', 'error');
      var loginCardInvalid = document.getElementById('inlineLoginSn');
      if (loginCardInvalid) {
        var formEl = loginCardInvalid.closest('form');
        if (formEl) {
          formEl.querySelectorAll('input, button, select').forEach(function (el) { el.disabled = true; });
        }
      }
      var signInBtn = document.getElementById('openSignInHdrBtn');
      if (signInBtn) signInBtn.disabled = true;
      var signUpBtn = document.getElementById('openLoginBtn');
      if (signUpBtn) signUpBtn.disabled = true;
      var connSr = document.getElementById('connStatusSr');
      if (connSr) connSr.textContent = 'Invalid portal link';
      var tenantNotice = document.getElementById('customTenantNotice');
      if (tenantNotice) {
        tenantNotice.innerHTML = '<div class="flex flex-wrap items-center justify-between gap-2"><span>Invalid portal link. Refusing to connect automatically.</span><a href="./" class="link link-hover font-semibold">Open Default Portal</a></div>';
        tenantNotice.classList.remove('hidden');
      }
      return;
    } else if (Api.isCustomTenant) {
      var shortCode = Api.computePortalShortCode(Api.deploymentId);
      var trustKey = 'cvsu_trusted_tenant_' + Api.deploymentId;
      var banner = document.getElementById('customTenantNotice');
      function renderTenantNotice(classLabel) {
        if (!banner) return;
        var labelHtml = classLabel
          ? ' · Class Label: <strong class="font-mono">' + Api.esc(classLabel) + '</strong>'
          : '';
        banner.innerHTML =
          '<div class="flex flex-wrap items-center justify-between gap-2">' +
            '<span>Custom instructor portal · Code: <strong class="font-mono">' + Api.esc(shortCode) + '</strong>' + labelHtml + '</span>' +
            '<a href="./" id="switchDefaultPortalLink" class="link link-hover font-semibold">Switch to Default Portal</a>' +
          '</div>';
        banner.classList.remove('hidden');
        var swLink = document.getElementById('switchDefaultPortalLink');
        if (swLink) {
          swLink.addEventListener('click', function () {
            try { localStorage.removeItem(trustKey); } catch (e) {}
          });
        }
      }
      updateCustomTenantBanner = renderTenantNotice;
      renderTenantNotice('');
      var alreadyTrusted = false;
      try { alreadyTrusted = localStorage.getItem(trustKey) === '1'; } catch (e) {}
      if (!alreadyTrusted) {
        await new Promise(function (resolve) {
          var modal = document.createElement('dialog');
          modal.id = 'customTenantConfirmModal';
          modal.className = 'modal';
          modal.setAttribute('aria-labelledby', 'customTenantTitle');
          modal.setAttribute('aria-describedby', 'customTenantDesc');
          modal.innerHTML =
            '<div class="modal-box bg-base-100 portal-card max-w-md border border-warning/40 space-y-3">' +
              '<h3 id="customTenantTitle" class="text-sm font-bold uppercase tracking-wider text-warning">Verify Custom Instructor Portal</h3>' +
              '<p id="customTenantDesc" class="text-xs opacity-90 leading-relaxed">This link connects to a custom instructor portal. Match the short Portal Code below with your instructor\'s class announcement before signing in.</p>' +
              '<div class="p-3 rounded-box bg-base-200 border border-current/10 space-y-1">' +
                '<div class="text-xs uppercase opacity-75">Portal Code</div>' +
                '<div class="font-mono text-lg font-bold tracking-widest tabular-nums">' + Api.esc(shortCode) + '</div>' +
                '<div id="tenantPreviewMeta" role="status" aria-live="polite" class="text-xs opacity-80 min-h-[1.25rem]">Loading class details...</div>' +
              '</div>' +
              '<details class="text-xs opacity-75">' +
                '<summary class="cursor-pointer select-none">Show technical deployment ID</summary>' +
                '<div class="mt-1.5 p-2 rounded bg-base-200 font-mono text-xs break-all select-all">' + Api.esc(Api.deploymentId) + '</div>' +
              '</details>' +
              '<div class="modal-action">' +
                '<a href="./" class="btn btn-sm portal-btn">Use Default Portal</a>' +
                '<button type="button" id="confirmCustomTenantBtn" class="btn btn-sm btn-warning font-bold">I Trust This Portal</button>' +
              '</div>' +
            '</div>';
          var modalResolved = false;
          // Allow Esc to exit safely back to the default portal
          modal.addEventListener('cancel', function (ev) {
            ev.preventDefault();
            window.location.href = './';
          });
          document.body.appendChild(modal);
          if (typeof modal.showModal === 'function') modal.showModal();

          // Non-blocking zero-cookie GET preview (reused by loadPublicShowcase so only 1 round-trip runs)
          prefetchedPublicPromise = Api.apiGet().then(function (previewData) {
            if (previewData && previewData.ok) {
              if (!modalResolved) prefetchedPublicData = previewData;
              var metaEl = modal.querySelector('#tenantPreviewMeta');
              var m = previewData.meta || {};
              if (metaEl) {
                var parts = [];
                if (m.courseTitle) parts.push(m.courseTitle);
                if (m.termLabel) parts.push(m.termLabel);
                var line = parts.join(' · ');
                if (m.portalVerifyCode) {
                  line += (line ? ' · ' : '') + 'Class Label: ' + m.portalVerifyCode;
                  renderTenantNotice(m.portalVerifyCode);
                }
                metaEl.textContent = line || 'Custom instructor portal ready.';
              }
            }
            return previewData;
          }).catch(function () {
            var metaEl = modal.querySelector('#tenantPreviewMeta');
            if (metaEl) metaEl.textContent = 'Could not preview class details yet.';
            return null;
          });

          var okBtn = modal.querySelector('#confirmCustomTenantBtn');
          if (okBtn) {
            okBtn.addEventListener('click', function () {
              modalResolved = true;
              try { localStorage.setItem(trustKey, '1'); } catch (e) {}
              if (typeof modal.close === 'function') modal.close();
              modal.remove();
              resolve();
            });
          } else {
            modalResolved = true;
            resolve();
          }
        });
      }
    }

    Sig.init();
    Stu.wireEvents();
    wireGlobalEvents();
    hydrateCachedPublicMeta();

    // Open deep-linked modals immediately (avoids 4-5s flash of Sign-In screen while /exec loads)
    var view = (Api.params.get('view') || '').trim().toLowerCase();
    var hasSavedAdmin = false;
    try { hasSavedAdmin = Boolean(sessionStorage.getItem(Api.storagePrefix + 'adminToken')); } catch (err) {}
    if (view === 'feedback') openFeedbackModal();
    else if (view === 'help' || view === 'faq') openInfoModal('helpModal');
    else if (view === 'privacy') openInfoModal('privacyModal');
    else if (view === 'terms') openInfoModal('termsModal');
    else if (Api.params.get('admin') === '1' && !hasSavedAdmin) {
      ensureAdminLoaded().then(function () {
        if (Adm) Adm.openAdminLoginModal();
      }).catch(function () {});
    }

    await Promise.all([loadPublicShowcase(), restoreSessions()]);
  }

  global.PortalApp = {
    switchView: switchView,
    loadPublicShowcase: loadPublicShowcase,
    syncMainTabBarVisibility: syncMainTabBarVisibility,
    setConnectionStatus: setConnectionStatus,
    openFeedbackModal: openFeedbackModal,
    openInfoModal: openInfoModal
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})(window);
