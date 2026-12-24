/**
 * docs/js/api.js
 * Core configuration, multi-tenant ?id= validation, CORS-safe Apps Script client,
 * CSV formula-injection guard, and shared UI rendering helpers.
 */
(function (global) {
  'use strict';

  var DEFAULT_DEPLOYMENT_ID = 'AKfycbyuyadzDD7nBlKZDlDmvFMUzGVFn6hhkRMZ0ycSmeKkNRzUaL5g4r-Sr7uC2KwzmtPmZg';
  var DEPLOYMENT_ID_RE = /^AKfycb[A-Za-z0-9_-]{20,120}$/;

  var params = new URLSearchParams(window.location.search);
  var rawIdParam = (params.get('id') || '').trim();
  var invalidTenantId = Boolean(rawIdParam && !DEPLOYMENT_ID_RE.test(rawIdParam));
  var deploymentId = (!rawIdParam || invalidTenantId) ? DEFAULT_DEPLOYMENT_ID : rawIdParam;
  var isCustomTenant = deploymentId !== DEFAULT_DEPLOYMENT_ID;
  var apiBase = 'https://script.google.com/macros/s/' + encodeURIComponent(deploymentId) + '/exec';
  var storagePrefix = 'cvsu_grade_showcase:' + deploymentId + ':';

  var state = {
    publicData: null,
    filteredItems: [],
    boardPage: 1,
    sortKey: 'aliasCode',
    sortDir: 'asc',
    studentToken: '',
    studentData: null,
    adminToken: '',
    adminExp: 0,
    lastAdminOverview: null,
    activeView: 'grades',
    theme: 'dark',
    effectsOn: true
  };

  function esc(str) {
    return String(str === null || str === undefined ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function csvSafeCell(val) {
    var s = String(val === null || val === undefined ? '' : val);
    if (/^\s*[=+\-@\t\r\n]/.test(s)) s = "'" + s;
    if (/[",\r\n]/.test(s)) s = '"' + s.replace(/"/g, '""') + '"';
    return s;
  }

  function formatCsvRow(cells) {
    return (cells || []).map(csvSafeCell).join(',');
  }

  function getFeedbackClientNonce() {
    var key = storagePrefix + 'fbNonce';
    try {
      var cur = sessionStorage.getItem(key);
      if (cur && cur.length >= 8) return cur;
      var buf = new Uint8Array(8);
      if (window.crypto && window.crypto.getRandomValues) {
        window.crypto.getRandomValues(buf);
      } else {
        for (var i = 0; i < buf.length; i++) buf[i] = Math.floor(Math.random() * 256);
      }
      var hex = Array.from(buf).map(function (b) { return (b < 16 ? '0' : '') + b.toString(16); }).join('');
      sessionStorage.setItem(key, hex);
      return hex;
    } catch (err) {
      return 'fb' + String(Date.now());
    }
  }

  async function fetchWithTimeout(url, opts, timeoutMs) {
    var ms = timeoutMs || 25000;
    if (typeof AbortController === 'undefined') return fetch(url, opts);
    var ctrl = new AbortController();
    var timer = setTimeout(function () { ctrl.abort(); }, ms);
    try {
      var merged = Object.assign({}, opts, { signal: ctrl.signal });
      return await fetch(url, merged);
    } catch (err) {
      if (err && err.name === 'AbortError') {
        throw new Error('Request timed out. Please check your connection and try again.');
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  function sleepWithJitter(baseMs) {
    var jitter = Math.floor(Math.random() * 500);
    return new Promise(function (resolve) { setTimeout(resolve, baseMs + jitter); });
  }

  async function parseJsonOrOverload(res) {
    var text = await res.text();
    try {
      return JSON.parse(text);
    } catch (e) {
      // Google Apps Script returns an HTML error page when hitting the 30-simultaneous-execution wall
      var err = new Error('Server busy. Retrying...');
      err.isOverload = true;
      throw err;
    }
  }

  var inFlightReads = typeof Map !== 'undefined' ? new Map() : null;
  var DEDUPE_READ_ACTIONS = {
    me: true,
    adminOverview: true,
    adminListFeedback: true,
    adminListAttendance: true,
    adminListSectionStudents: true,
    adminListAuditLog: true,
    adminLookupStudent: true,
    adminGetSettings: true
  };

  function debounce(fn, waitMs) {
    var ms = Number(waitMs) >= 0 ? Number(waitMs) : 150;
    var timer = null;
    return function () {
      var ctx = this;
      var args = arguments;
      if (timer) clearTimeout(timer);
      timer = setTimeout(function () {
        timer = null;
        fn.apply(ctx, args);
      }, ms);
    };
  }

  async function apiGet() {
    var key = 'GET:' + apiBase;
    if (inFlightReads && inFlightReads.has(key)) {
      return inFlightReads.get(key);
    }
    var reqPromise = (async function () {
      var delays = [800, 1800, 3500];
      var lastErr = null;
      for (var attempt = 0; attempt <= delays.length; attempt++) {
        try {
          var res = await fetchWithTimeout(apiBase, { method: 'GET', credentials: 'omit', redirect: 'follow' }, 25000);
          if (res.status === 429 || res.status === 502 || res.status === 503 || res.status === 504) {
            throw Object.assign(new Error('HTTP ' + res.status), { isOverload: true });
          }
          if (!res.ok) throw new Error('HTTP ' + res.status);
          var data = await parseJsonOrOverload(res);
          if (data && data.retryable && attempt < delays.length) {
            await sleepWithJitter(delays[attempt]);
            continue;
          }
          return data;
        } catch (err) {
          lastErr = err;
          if (attempt < delays.length && (err && err.isOverload)) {
            await sleepWithJitter(delays[attempt]);
            continue;
          }
          throw err;
        }
      }
      throw lastErr || new Error('Unable to reach server.');
    })();
    if (inFlightReads) {
      inFlightReads.set(key, reqPromise);
      reqPromise.finally(function () {
        if (inFlightReads.get(key) === reqPromise) inFlightReads.delete(key);
      }).catch(function () {});
    }
    return reqPromise;
  }

  async function apiPost(payload, timeoutMs) {
    var bodyStr = JSON.stringify(payload || {});
    var act = payload && payload.action ? String(payload.action) : '';
    var dedupeKey = (inFlightReads && DEDUPE_READ_ACTIONS[act]) ? ('POST:' + apiBase + ':' + bodyStr) : '';
    if (dedupeKey && inFlightReads.has(dedupeKey)) {
      return inFlightReads.get(dedupeKey);
    }
    var reqPromise = (async function () {
      var delays = [800, 1800, 3500];
      var lastErr = null;
      for (var attempt = 0; attempt <= delays.length; attempt++) {
        try {
          var res = await fetchWithTimeout(apiBase, {
            method: 'POST',
            credentials: 'omit',
            redirect: 'follow',
            headers: { 'Content-Type': 'text/plain;charset=utf-8' },
            body: bodyStr
          }, timeoutMs || 30000);
          if (res.status === 429 || res.status === 502 || res.status === 503 || res.status === 504) {
            throw Object.assign(new Error('HTTP ' + res.status), { isOverload: true });
          }
          if (!res.ok) throw new Error('HTTP ' + res.status);
          var data = await parseJsonOrOverload(res);
          if (data && data.retryable && attempt < delays.length) {
            await sleepWithJitter(delays[attempt]);
            continue;
          }
          return data;
        } catch (err) {
          lastErr = err;
          if (attempt < delays.length && (err && err.isOverload)) {
            await sleepWithJitter(delays[attempt]);
            continue;
          }
          throw err;
        }
      }
      throw lastErr || new Error('Unable to reach server.');
    })();
    if (dedupeKey) {
      inFlightReads.set(dedupeKey, reqPromise);
      reqPromise.finally(function () {
        if (inFlightReads.get(dedupeKey) === reqPromise) inFlightReads.delete(dedupeKey);
      }).catch(function () {});
    }
    return reqPromise;
  }

  async function withLoading(btn, label, fn) {
    if (!btn) return fn();
    var origHtml = btn.innerHTML;
    var origDis = btn.disabled;
    delete btn.dataset.keepDisabled;
    btn.disabled = true;
    btn.innerHTML = '<span class="loading loading-spinner loading-xs mr-1"></span>' + esc(label || 'Processing...');
    try {
      return await fn();
    } finally {
      btn.disabled = btn.dataset.keepDisabled === '1' ? true : origDis;
      delete btn.dataset.keepDisabled;
      btn.innerHTML = origHtml;
    }
  }

  function showGlobalAlert(msg, type) {
    var box = document.getElementById('globalAlert');
    var txt = document.getElementById('globalAlertText');
    if (!box || !txt) return;
    if (!msg) {
      box.classList.add('hidden');
      txt.textContent = '';
      return;
    }
    box.className = 'alert text-xs flex items-center justify-between gap-2 ' + (type === 'error' ? 'alert-error' : (type === 'warning' ? 'alert-warning' : 'alert-info'));
    txt.textContent = msg;
    box.classList.remove('hidden');
  }

  function setInlineBox(id, msg, variant) {
    var el = document.getElementById(id);
    if (!el) return;
    if (!msg) {
      el.classList.add('hidden');
      el.textContent = '';
      return;
    }
    if (variant) {
      el.classList.remove('alert-error', 'alert-success', 'alert-info', 'alert-warning');
      el.classList.add('alert-' + variant);
    }
    el.textContent = msg;
    el.classList.remove('hidden');
  }

  function renderDistributionBars(containerEl, distribution, total) {
    if (!containerEl) return;
    var dist = distribution || {};
    var order = ['1.00–1.50', '1.75–2.00', '2.25–2.50', '2.75–3.00', 'S', 'Below 3.00', 'US', 'INC', 'DRP', 'UW', 'Pending'];
    var keys = order.filter(function (k) { return Number(dist[k]) > 0; });
    Object.keys(dist).forEach(function (k) {
      if (Number(dist[k]) > 0 && keys.indexOf(k) < 0) keys.push(k);
    });
    if (!keys.length) {
      containerEl.innerHTML = '<div class="text-xs font-mono opacity-75">No grades posted yet.</div>';
      return;
    }
    var denom = Math.max(1, Number(total) || keys.reduce(function (acc, k) { return acc + (Number(dist[k]) || 0); }, 0));
    containerEl.innerHTML = keys.map(function (k) {
      var c = Number(dist[k]) || 0;
      var pct = Math.round((c / denom) * 100);
      var barCls = (k === '1.00–1.50' || k === '1.75–2.00' || k === 'S') ? 'progress-success' : (k === 'Below 3.00' || k === 'US' || k === 'DRP' || k === 'UW' ? 'progress-error' : 'progress-warning');
      return '<div class="space-y-1">' +
        '<div class="flex items-center justify-between text-xs font-mono">' +
          '<span>' + esc(k) + '</span>' +
          '<span class="font-bold">' + c + ' (' + pct + '%)</span>' +
        '</div>' +
        '<progress class="progress ' + barCls + ' w-full h-2" value="' + pct + '" max="100" aria-label="' + esc(k) + ' grade bracket: ' + pct + '%"></progress>' +
      '</div>';
    }).join('');
  }

  function gradeBadgeClass(remarks, transmuted) {
    var r = String(remarks || '').trim().toUpperCase();
    var t = String(transmuted === null || transmuted === undefined ? '' : transmuted).trim().toUpperCase();
    var n = parseFloat(t);
    if (r === 'PASSED' || r === 'SATISFACTORY' || t === 'S' || (!isNaN(n) && n >= 1.0 && n <= 3.0)) return 'badge-success badge-soft';
    if (r === 'INC' || r === 'INCOMPLETE' || t === 'INC') return 'badge-warning badge-soft';
    if (r === 'FAILED' || r === 'UNSATISFACTORY' || r === 'DRP' || r === 'UW' || t === 'US' || t === 'DRP' || t === 'UW' || (!isNaN(n) && n > 3.0)) return 'badge-error badge-soft';
    return 'badge-info badge-soft';
  }

  function downloadBlob(blob, filename) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () {
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    }, 500);
  }

  // Compact synchronous SHA-256 (FIPS 180-4) for 8-char Portal Fingerprint (XXXX-XXXX)
  // Guaranteed byte-for-byte identical to GAS Utilities.computeDigest(SHA_256, id).
  function computePortalShortCode(input) {
    var str = String(input || '').trim();
    if (!str) return '';
    var bytes = [];
    for (var ci = 0; ci < str.length; ci++) {
      var cp = str.charCodeAt(ci);
      if (cp < 0x80) bytes.push(cp);
      else if (cp < 0x800) bytes.push(0xc0 | (cp >> 6), 0x80 | (cp & 0x3f));
      else bytes.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
    }
    var bitLen = bytes.length * 8;
    bytes.push(0x80);
    while ((bytes.length % 64) !== 56) bytes.push(0);
    for (var bi = 7; bi >= 0; bi--) bytes.push((bi < 4) ? ((bitLen >>> (bi * 8)) & 0xff) : 0);
    var K = [
      0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
      0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
      0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
      0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
      0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
      0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
      0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
      0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2
    ];
    var H = [0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19];
    var W = new Array(64);
    function ror(v, n) { return (v >>> n) | (v << (32 - n)); }
    for (var off = 0; off < bytes.length; off += 64) {
      for (var i = 0; i < 16; i++) {
        W[i] = ((bytes[off + i * 4] << 24) | (bytes[off + i * 4 + 1] << 16) | (bytes[off + i * 4 + 2] << 8) | bytes[off + i * 4 + 3]) >>> 0;
      }
      for (var j = 16; j < 64; j++) {
        var s0 = ror(W[j - 15], 7) ^ ror(W[j - 15], 18) ^ (W[j - 15] >>> 3);
        var s1 = ror(W[j - 2], 17) ^ ror(W[j - 2], 19) ^ (W[j - 2] >>> 10);
        W[j] = (W[j - 16] + s0 + W[j - 7] + s1) >>> 0;
      }
      var a0 = H[0], b0 = H[1], c0 = H[2], d0 = H[3], e0 = H[4], f0 = H[5], g0 = H[6], h0 = H[7];
      for (var t = 0; t < 64; t++) {
        var S1 = ror(e0, 6) ^ ror(e0, 11) ^ ror(e0, 25);
        var ch = (e0 & f0) ^ ((~e0) & g0);
        var temp1 = (h0 + S1 + ch + K[t] + W[t]) >>> 0;
        var S0 = ror(a0, 2) ^ ror(a0, 13) ^ ror(a0, 22);
        var maj = (a0 & b0) ^ (a0 & c0) ^ (b0 & c0);
        var temp2 = (S0 + maj) >>> 0;
        h0 = g0; g0 = f0; f0 = e0; e0 = (d0 + temp1) >>> 0;
        d0 = c0; c0 = b0; b0 = a0; a0 = (temp1 + temp2) >>> 0;
      }
      H[0] = (H[0] + a0) >>> 0; H[1] = (H[1] + b0) >>> 0; H[2] = (H[2] + c0) >>> 0; H[3] = (H[3] + d0) >>> 0;
      H[4] = (H[4] + e0) >>> 0; H[5] = (H[5] + f0) >>> 0; H[6] = (H[6] + g0) >>> 0; H[7] = (H[7] + h0) >>> 0;
    }
    var hex = ('00000000' + H[0].toString(16)).slice(-8).toUpperCase();
    return hex.slice(0, 4) + '-' + hex.slice(4, 8);
  }

  global.PortalApi = {
    DEFAULT_DEPLOYMENT_ID: DEFAULT_DEPLOYMENT_ID,
    DEPLOYMENT_ID_RE: DEPLOYMENT_ID_RE,
    deploymentId: deploymentId,
    isCustomTenant: isCustomTenant,
    invalidTenantId: invalidTenantId,
    apiBase: apiBase,
    storagePrefix: storagePrefix,
    params: params,
    state: state,
    esc: esc,
    csvSafeCell: csvSafeCell,
    formatCsvRow: formatCsvRow,
    getFeedbackClientNonce: getFeedbackClientNonce,
    computePortalShortCode: computePortalShortCode,
    apiGet: apiGet,
    apiPost: apiPost,
    debounce: debounce,
    withLoading: withLoading,
    showGlobalAlert: showGlobalAlert,
    setInlineBox: setInlineBox,
    renderDistributionBars: renderDistributionBars,
    gradeBadgeClass: gradeBadgeClass,
    downloadBlob: downloadBlob
  };
})(window);
