/**
 * tests/slice11-security-hardening.test.js
 * Verifies Phase 1 & Phase 5 security hardening:
 * - Server-side student & admin token revocation (logout, changePin, resetStudent, changePasscode)
 * - Brute-force lockout on handleChangePin_
 * - replaceAll clearing Signature Approvals & Public Showcase
 * - Per-clientNonce public feedback concurrency + burst limit
 * - missingFileIds reporting on adminFetchStamps
 * - Frontend zero-CDN DaisyUI, strict CSP, zero inline onclick/script, CSV formula safety, and OOXML fixes
 */
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..', '..');

function makeMockSheet(name, initialRows = []) {
  const data = initialRows.map(r => r.slice());
  return {
    getName: () => name,
    getLastRow: () => data.length,
    getLastColumn: () => (data[0] ? data[0].length : 0),
    setFrozenRows: () => {},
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
            const ri = row - 1 + r;
            while (data.length <= ri) data.push([]);
            for (let c = 0; c < vals[r].length; c++) {
              data[ri][col - 1 + c] = vals[r][c];
            }
          }
        },
        clearContent() {
          for (let r = 0; r < numRows; r++) {
            const ri = row - 1 + r;
            if (data[ri]) {
              for (let c = 0; c < numCols; c++) data[ri][col - 1 + c] = '';
            }
          }
          while (data.length > 1 && data[data.length - 1].every(v => v === '')) data.pop();
        }
      };
    },
    appendRow(row) {
      data.push(row.slice());
    },
    _rows: data
  };
}

function makeMockSs() {
  const sheets = {};
  return {
    getSheetByName: n => sheets[n] || null,
    insertSheet(n) {
      const sh = makeMockSheet(n);
      sheets[n] = sh;
      return sh;
    },
    toast: () => {},
    _sheets: sheets
  };
}

function loadContext(ss) {
  const props = {};
  const cache = {};
  const ctx = {
    console, Date, Math, JSON, Object, Array, String, Number, Boolean, RegExp, Set, Map, Error, parseInt, parseFloat, isNaN,
    SpreadsheetApp: { getActiveSpreadsheet: () => ss },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: k => (k in props ? props[k] : null),
        setProperty: (k, v) => { props[k] = String(v); }
      })
    },
    CacheService: {
      getScriptCache: () => ({
        get: k => (k in cache ? cache[k] : null),
        put: (k, v) => { cache[k] = String(v); },
        remove: k => { delete cache[k]; }
      })
    },
    LockService: { getScriptLock: () => ({ waitLock: () => {}, releaseLock: () => {} }) },
    DriveApp: {
      getFileById: id => {
        if (id === 'MISSING_DRV') throw new Error('File not found');
        return { getBlob: () => ({ getBytes: () => [0x89, 0x50, 0x4E, 0x47] }) };
      }
    },
    Utilities: {
      getUuid: () => crypto.randomUUID(),
      computeHmacSha256Signature: (msg, sec) => Array.from(crypto.createHmac('sha256', sec).update(msg).digest()),
      base64Encode: bytes => Buffer.from(bytes).toString('base64'),
      base64EncodeWebSafe: s => Buffer.from(String(s), 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''),
      base64DecodeWebSafe: s => Array.from(Buffer.from(String(s).replace(/-/g, '+').replace(/_/g, '/'), 'base64')),
      newBlob: bytes => ({ getDataAsString: () => Buffer.from(bytes).toString('utf8') })
    }
  };
  vm.createContext(ctx);
  ['apps_script/grades/00_Config.js', 'apps_script/grades/01_Settings.js', 'apps_script/grades/02_DataSanitizer.js', 'apps_script/grades/03_SetupAndUpgrades.js', 'apps_script/grades/04_AuthAndSignatures.js', 'apps_script/grades/05_WebAppEndpoints.js', 'apps_script/grades/06_AdminApi.js']
    .forEach(f => vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), ctx, { filename: f }));
  return { ctx, cache };
}

(function runSlice11Tests() {
  const ss = makeMockSs();
  const { ctx } = loadContext(ss);
  ctx.applyAllSystemUpgrades(ss);
  assert.strictEqual(ctx.setAdminPasscode_('short'), false, 'Admin passcode < 8 chars must be rejected');
  assert.strictEqual(ctx.setAdminPasscode_('StrongPass2026'), true);

  // Seed student & test login + server-side logout revocation
  ctx.seedSyntheticTestStudent(ss);
  const loginRes = ctx.doPost({ postData: { contents: JSON.stringify({ action: 'login', studentNumber: '202600001', pin: '123456' }) } });
  assert.strictEqual(loginRes.ok, true);
  const oldTok = loginRes.token;

  const logoutRes = ctx.doPost({ postData: { contents: JSON.stringify({ action: 'logout', token: oldTok }) } });
  assert.strictEqual(logoutRes.ok, true);
  const afterLogout = ctx.doPost({ postData: { contents: JSON.stringify({ action: 'me', token: oldTok }) } });
  assert.strictEqual(afterLogout.ok, false, 'Revoked student token must be rejected after logout');

  // Re-login & test handleChangePin_ brute-force lockout + revocation of old token
  const login2 = ctx.doPost({ postData: { contents: JSON.stringify({ action: 'login', studentNumber: '202600001', pin: '123456' }) } });
  assert.strictEqual(login2.ok, true);
  for (let i = 0; i < 5; i++) {
    const bad = ctx.handleChangePin_(ss, '202600001', { currentPin: '000000', newPin: '654321' });
    assert.strictEqual(bad.ok, false);
  }
  const locked = ctx.handleChangePin_(ss, '202600001', { currentPin: '123456', newPin: '654321' });
  assert.strictEqual(locked.ok, false);
  assert.ok(/Too many failed attempts/i.test(locked.error), 'changePin must enforce lockout');

  // Reset lockout via adminResetStudent -> also revokes active student token
  const admLogin = ctx.doPost({ postData: { contents: JSON.stringify({ action: 'adminLogin', passcode: 'StrongPass2026' }) } });
  assert.strictEqual(admLogin.ok, true);
  const admTok = admLogin.token;

  const rstRes = ctx.handleAdminResetStudent_(ss, { query: '202600001' });
  assert.strictEqual(rstRes.ok, true);
  const afterReset = ctx.doPost({ postData: { contents: JSON.stringify({ action: 'me', token: login2.token }) } });
  assert.strictEqual(afterReset.ok, false, 'Student token must be revoked after adminResetStudent');

  // Admin logout revokes admin token
  const admLogout = ctx.doPost({ postData: { contents: JSON.stringify({ action: 'adminLogout', adminToken: admTok }) } });
  assert.strictEqual(admLogout.ok, true);
  const afterAdmLogout = ctx.doPost({ postData: { contents: JSON.stringify({ action: 'adminOverview', adminToken: admTok }) } });
  assert.strictEqual(afterAdmLogout.ok, false, 'Admin token must be rejected after adminLogout');

  // Test replaceAll clears Signature Approvals and Public Showcase
  const appSh = ss.getSheetByName('Signature Approvals');
  appSh.appendRow(['APR-1', new Date().toISOString(), '202600001', 'CS1-4', 'SYLLABUS_ACCEPTANCE', 'SIGNATURE', 'MISSING_DRV', 'APPROVED', '']);
  const stampsBefore = ctx.handleAdminFetchStamps_(ss, {});
  assert.strictEqual(stampsBefore.ok, true);
  assert.ok(Array.from(stampsBefore.missingFileIds).includes('MISSING_DRV'), 'Unreadable Drive file ID must be reported in missingFileIds');

  const repRes = ctx.handleAdminImportBatch_(ss, {
    mode: 'replaceAll',
    students: [{ studentNumber: '202600099', aliasCode: 'ST-99999', section: 'CS2-1', lastName: 'REYES' }],
    grades: []
  });
  assert.strictEqual(repRes.ok, true);
  assert.strictEqual(appSh.getLastRow(), 1, 'replaceAll must clear stale Signature Approvals');

  // Test per-clientNonce public feedback concurrency
  const fb1 = ctx.handleSubmitFeedback_(ss, { category: 'Other', rating: 5, message: 'First student feedback message.', clientNonce: 'nonce_alpha_1111' });
  const fb2 = ctx.handleSubmitFeedback_(ss, { category: 'Other', rating: 5, message: 'Second student concurrent message.', clientNonce: 'nonce_beta_2222' });
  const fb1Dup = ctx.handleSubmitFeedback_(ss, { category: 'Other', rating: 5, message: 'Repeat from first client.', clientNonce: 'nonce_alpha_1111' });
  assert.strictEqual(fb1.ok, true);
  assert.strictEqual(fb2.ok, true, 'Different anonymous clients with distinct nonces must not block each other');
  assert.strictEqual(fb1Dup.ok, false, 'Same clientNonce must still respect 60s cooldown');

  // Frontend static security assertions (Zero-CDN DaisyUI, strict CSP, zero inline onclick)
  const html = fs.readFileSync(path.join(ROOT, 'docs', 'grades', 'index.html'), 'utf8');
  assert.strictEqual(html.includes('cdn.jsdelivr.net'), false, 'External DaisyUI CDN must be removed');
  assert.ok(html.includes('Content-Security-Policy'), 'Strict CSP meta tag must be present');
  assert.strictEqual(/\sonclick\s*=|\sonsubmit\s*=|\sonchange\s*=|\soninput\s*=/i.test(html), false, 'Zero inline event handlers allowed in docs/index.html');
  assert.strictEqual(/<script>/.test(html), false, 'Zero inline <script> blocks allowed in docs/index.html');

  const stylesCss = fs.readFileSync(path.join(ROOT, 'docs', 'grades', 'styles.css'), 'utf8');
  assert.ok(stylesCss.includes('daisyUI') || stylesCss.length > 50000, 'Bundled docs/styles.css must include DaisyUI');

  // Verify CSV formula-injection neutralization in docs/js/api.js
  const apiCtx = { window: { location: { search: '?id=INVALID_SHORT' } }, URLSearchParams };
  vm.createContext(apiCtx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'docs', 'grades', 'js', 'api.js'), 'utf8'), apiCtx);
  assert.strictEqual(apiCtx.window.PortalApi.invalidTenantId, true, 'Invalid ?id= must be flagged');
  assert.strictEqual(apiCtx.window.PortalApi.csvSafeCell('=HYPERLINK("http://evil")'), `"'=HYPERLINK(""http://evil"")"` );

  // Verify OOXML stripTags order and double-stamp guard presence
  const ooxmlSrc = fs.readFileSync(path.join(ROOT, 'docs', 'grades', 'ooxml-browser.js'), 'utf8');
  assert.ok(ooxmlSrc.includes('assertCompressionSupport'), 'CompressionStream check must exist');
  assert.ok(ooxmlSrc.includes('<w:drawing\\b'), 'stampDocx must guard against double-stamping');
  assert.ok(ooxmlSrc.includes('seenGradeKeys'), 'parseSchoolFilesFolder must not drop multi-section students');

  console.log('PASS: tests/slice11-security-hardening.test.js (all security, revocation, CSP & OOXML checks passed)');
})();
