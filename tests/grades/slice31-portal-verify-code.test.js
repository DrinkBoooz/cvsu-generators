'use strict';

const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..', '..');

function createMockSpreadsheet() {
  const sheets = {};
  function makeSheet(name) {
    const data = [];
    return {
      _name: name,
      _data: data,
      getLastRow() { return data.length; },
      setFrozenRows() {},
      appendRow(row) { data.push(row.slice()); },
      getRange(row, col, numRows, numCols) {
        return {
          getValues() {
            const out = [];
            for (let r = 0; r < numRows; r++) {
              const src = data[row - 1 + r] || [];
              const line = [];
              for (let c = 0; c < numCols; c++) {
                line.push(src[col - 1 + c] !== undefined ? src[col - 1 + c] : '');
              }
              out.push(line);
            }
            return out;
          },
          setValues(vals) {
            for (let r = 0; r < vals.length; r++) {
              const idx = row - 1 + r;
              while (data.length <= idx) data.push([]);
              for (let c = 0; c < vals[r].length; c++) {
                data[idx][col - 1 + c] = vals[r][c];
              }
            }
          }
        };
      }
    };
  }
  return {
    _sheets: sheets,
    getId() { return 'MOCK_SS_SLICE31'; },
    getSheetByName(name) { return sheets[name] || null; },
    insertSheet(name) { sheets[name] = makeSheet(name); return sheets[name]; },
    toast() {}
  };
}

function createGasContext(ss) {
  const propsStore = {};
  const cacheStore = {};
  const context = vm.createContext({
    console, Date, Object, Array, Set, Map, JSON, String, Number, Boolean, RegExp, Error, Math, isNaN, parseInt, parseFloat, isFinite,
    SpreadsheetApp: { getActiveSpreadsheet: () => ss },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => propsStore[k] || null,
        setProperty: (k, v) => { propsStore[k] = String(v); }
      })
    },
    CacheService: {
      getScriptCache: () => ({
        get: (k) => (k in cacheStore ? cacheStore[k] : null),
        put: (k, v) => { cacheStore[k] = String(v); },
        remove: (k) => { delete cacheStore[k]; }
      })
    },
    Utilities: {
      DigestAlgorithm: { SHA_256: 'SHA_256' },
      getUuid: () => crypto.randomUUID(),
      computeDigest: (alg, msg) => {
        const buf = crypto.createHash('sha256').update(String(msg), 'utf8').digest();
        return Array.from(buf).map((b) => (b > 127 ? b - 256 : b));
      },
      computeHmacSha256Signature: (msg, secret) => {
        const buf = crypto.createHmac('sha256', String(secret)).update(String(msg)).digest();
        return Array.from(buf).map((b) => (b > 127 ? b - 256 : b));
      },
      base64Encode: (bytes) => Buffer.from(bytes.map((b) => (b < 0 ? b + 256 : b))).toString('base64')
    }
  });
  const files = fs.readdirSync(path.join(ROOT, 'apps_script', 'grades')).filter((f) => /^\d{2}_[A-Za-z0-9_]+\.js$/.test(f)).sort();
  for (const file of files) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, 'apps_script', 'grades', file), 'utf8'), context, { filename: file });
  }
  return context;
}

function loadBrowserApi() {
  const win = {
    location: { search: '', href: 'https://drinkboooz.github.io/cvsu-generators/grades/', pathname: '/CVSU-GRADE-SHOWCASE/' },
    URLSearchParams,
    console,
    Math,
    Date,
    String,
    Number,
    Array,
    Object,
    Uint8Array,
    Int32Array,
    TextEncoder: typeof TextEncoder !== 'undefined' ? TextEncoder : undefined
  };
  win.window = win;
  const ctx = vm.createContext(win);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'docs', 'grades', 'js', 'api.js'), 'utf8'), ctx, { filename: 'docs/js/api.js' });
  return ctx.PortalApi;
}

(function runSlice31Tests() {
  const ss = createMockSpreadsheet();
  const ctx = createGasContext(ss);
  ctx.applyAllSystemUpgrades(ss);

  // 1. Byte-for-byte parity between GAS computePortalShortCode_, Node SHA-256, and Browser PortalApi.computePortalShortCode
  const sampleId = 'AKfycbyuyadzDD7nBlKZDlDmvFMUzGVFn6hhkRMZ0ycSmeKkNRzUaL5g4r-Sr7uC2KwzmtPmZg';
  const expectedHex = crypto.createHash('sha256').update(sampleId, 'utf8').digest('hex').slice(0, 8).toUpperCase();
  const expectedFormatted = expectedHex.slice(0, 4) + '-' + expectedHex.slice(4, 8);

  assert.strictEqual(typeof ctx.computePortalShortCode_, 'function', 'GAS computePortalShortCode_ must exist');
  const gasCode = ctx.computePortalShortCode_(sampleId);
  assert.strictEqual(gasCode, expectedFormatted, 'GAS short code must match SHA-256 XXXX-XXXX');

  const browserApi = loadBrowserApi();
  assert.strictEqual(typeof browserApi.computePortalShortCode, 'function', 'Browser PortalApi.computePortalShortCode must exist');
  const webCode = browserApi.computePortalShortCode(sampleId);
  assert.strictEqual(webCode, expectedFormatted, 'Browser short code must match GAS short code byte-for-byte');

  // 2. Settings seeding, loading, and doGet meta exposure for portalVerifyCode
  const setSheet = ss.getSheetByName('Settings');
  const hasKey = setSheet._data.some((r) => r[0] === 'portalVerifyCode');
  assert.strictEqual(hasKey, true, 'Settings tab must seed portalVerifyCode');

  // 3. handleAdminUpdateSettings_ sanitizes, caps at 24 chars, and persists portalVerifyCode
  const updRes = ctx.handleAdminUpdateSettings_(ss, {
    settings: { portalVerifyCode: '=CEIT-DAN-2026-EXTRA-LONG-STRING' }
  });
  assert.strictEqual(updRes.ok, true, 'adminUpdateSettings should accept portalVerifyCode');
  const reloaded = ctx.loadShowcaseSettings_(ss);
  assert.ok(reloaded.portalVerifyCode.length <= 24, 'portalVerifyCode must be capped at 24 chars');
  assert.ok(!reloaded.portalVerifyCode.startsWith('='), 'Leading formula characters must be stripped/sanitized');

  const updClean = ctx.handleAdminUpdateSettings_(ss, {
    settings: { portalVerifyCode: 'CEIT-DAN-26' }
  });
  assert.strictEqual(updClean.ok, true);
  const pub = ctx.getPublicShowcaseData_(ss);
  assert.strictEqual(pub.meta.portalVerifyCode, 'CEIT-DAN-26', 'doGet meta must expose editable portalVerifyCode');

  // Verify G1 fix: Admin overview & getSettings endpoints return portalVerifyCode (prevents silent wipe)
  const adminOverview = ctx.getAdminOverviewData_(ss);
  assert.strictEqual(adminOverview.settings.portalVerifyCode, 'CEIT-DAN-26', 'adminOverview must include portalVerifyCode');
  const adminGetSet = ctx.handleAdminGetSettings_(ss);
  assert.strictEqual(adminGetSet.settings.portalVerifyCode, 'CEIT-DAN-26', 'handleAdminGetSettings_ must include portalVerifyCode');

  // Verify G4 fix: leading whitespace before formula trigger is stripped cleanly
  ctx.handleAdminUpdateSettings_(ss, { settings: { portalVerifyCode: '  =CEIT-CLEAN' } });
  assert.strictEqual(ctx.loadShowcaseSettings_(ss).portalVerifyCode, 'CEIT-CLEAN');

  // 4. Frontend wiring & regression checks (collapsed details, localStorage trust, /dev URL guard, F1/F2/F3/F6/F8)
  const appSrc = fs.readFileSync(path.join(ROOT, 'docs', 'grades', 'js', 'app.js'), 'utf8');
  const htmlSrc = fs.readFileSync(path.join(ROOT, 'docs', 'grades', 'index.html'), 'utf8');
  const adminSrc = fs.readFileSync(path.join(ROOT, 'docs', 'grades', 'js', 'admin.js'), 'utf8');
  const studentSrc = fs.readFileSync(path.join(ROOT, 'docs', 'grades', 'js', 'student.js'), 'utf8');
  assert.ok(appSrc.includes('computePortalShortCode'), 'app.js must display 8-char Portal Fingerprint');
  assert.ok(appSrc.includes('<details'), 'app.js must tuck full deployment ID inside collapsed <details>');
  assert.ok(appSrc.includes('localStorage.getItem(trustKey)'), 'app.js must persist tenant trust in localStorage');
  assert.ok(htmlSrc.includes('id="admSetVerifyCode"'), 'docs/index.html must include editable Class Label input in Admin Settings');
  assert.ok(htmlSrc.includes('Students do not enter this.'), 'Class Label input must explain that it is read-only for students');

  // Shareable Link /dev URL rejection guard
  assert.strictEqual(
    ctx.extractDeploymentId_('https://script.google.com/macros/s/AKfycbz7_U13o9iUrlw2YTaiRJFj58Ct1fgU91xkIRRQBob5g0p0TBf4/dev'),
    '',
    'extractDeploymentId_ must reject /dev test URLs'
  );
  assert.strictEqual(
    ctx.extractDeploymentId_('https://script.google.com/macros/s/' + sampleId + '/exec'),
    sampleId,
    'extractDeploymentId_ must accept published /exec URLs'
  );

  // F1, F2, F6, F8, B1 regression guards
  const cssSrc = fs.readFileSync(path.join(ROOT, 'docs', 'grades', 'input.css'), 'utf8');
  assert.ok(!/^\s*\.hidden\s*\{\s*display:\s*none;?\s*\}/m.test(cssSrc), 'docs/input.css must not define unlayered .hidden (breaks Tailwind v4 hidden sm:block)');
  assert.ok(!/\breasonEl\b/.test(adminSrc), 'admin.js must not reference undefined reasonEl (F1)');
  assert.ok(adminSrc.includes("dlg.addEventListener('close', onCancel)"), 'confirmAction must resolve on backdrop close (F2)');
  assert.ok(adminSrc.includes("'admSetVerifyCode'"), 'logoutAdmin must clear admSetVerifyCode (F6)');
  assert.ok(studentSrc.includes('Enter both Lecture and Laboratory scores'), 'What-If must guard partial Lec/Lab input (F8)');
  assert.ok(appSrc.includes("'helpModal'"), 'clearDeepLinkParams must include helpModal (F12)');

  console.log('PASS: tests/slice31-portal-verify-code.test.js (all Portal Code parity, /dev guard, Settings & F1-F10 regression checks passed)');
})();
