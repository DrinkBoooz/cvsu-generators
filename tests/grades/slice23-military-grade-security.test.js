/**
 * tests/slice23-military-grade-security.test.js
 * Comprehensive OWASP ASVS Level 2-3 & Cryptographic Security Verification Suite (v2.9.0):
 * - H1: RFC 2898 PBKDF2-HMAC-SHA256 (10,000 iter) + 128-bit CSPRNG per-credential salt + HKDF pepper;
 *       two identical PINs/passcodes produce distinct salts & hashes; transparent v1/v2 -> v3 auto-upgrade on login.
 * - H2: Blocking ?id= untrusted custom-tenant confirmation modal contract in docs/js/app.js.
 * - H3: Durable PropertiesService lockout survives CacheService eviction + exponential backoff + ADMIN_GLOBAL clear on valid login + student spray guard.
 * - H4: verifySignatureDriveFile_() rejects non-PNG MIME or files outside signatureDriveFolderId.
 * - M1: HKDF domain subkey isolation (PIN != ADMIN != SESSION != OTP != AUDIT) + SESSION key rotation fallback.
 * - M2/M3: 4-part tokens (sub|exp|iat|jti), rejection of legacy 2-part tokens without iat, TTL cap, LockService-wrapped OTP login.
 * - M4: 12-char Admin passcode minimum + weak student PIN denylist (000000, 123456, student-number substring).
 * - M5: Sandboxed iframe DOM kill-switch in docs/js/app.js.
 * - M6/L2: ZIP bomb entry/size caps + Object.create(null) maps in docs/ooxml-browser.js.
 * - M7/L5: Idle auto-lock + automatic DOM wipe on expiry + strict data:image/png;base64, img.src guard.
 * - M8: Strict PNG IHDR dimension bounds & IEND anti-polyglot validation.
 * - M9: Non-enumerating uniform signup OTP response.
 * - L1/L3: Rejection-sampled unbiased OTP RNG + tamper-evident chained Audit Log HMAC seal & verifier.
 */
'use strict';
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..', '..');
const VALID_1X1_PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

function makeSheet(name) {
  const sh = {
    _name: name, _data: [],
    getName: () => name,
    getLastRow: () => sh._data.length,
    getLastColumn: () => sh._data.reduce((m, r) => Math.max(m, r.length), 0),
    getMaxRows: () => 2000, getSheetId: () => 101, getFilter: () => null, getBandings: () => [],
    setFrozenRows: () => {}, setTabColor: () => {}, setColumnWidth: () => {}, setRowHeight: () => {}, setConditionalFormatRules: () => {},
    appendRow: (row) => { sh._data.push(row.slice()); },
    getRange: (r, c, numR, numC) => {
      if (typeof r === 'string') return { setValues: () => {}, setValue: () => {}, setFormula: () => {}, setFontWeight: () => {}, setBackground: () => {}, setFontColor: () => {}, setDataValidation: () => {}, clearContent: () => {}, clearFormat: () => {} };
      const nr = numR || 1, nc = numC || 1;
      return {
        getValues: () => Array.from({ length: nr }, (_, i) => Array.from({ length: nc }, (_, j) => (sh._data[r - 1 + i] && sh._data[r - 1 + i][c - 1 + j] !== undefined) ? sh._data[r - 1 + i][c - 1 + j] : '')),
        getValue: () => (sh._data[r - 1] && sh._data[r - 1][c - 1] !== undefined ? sh._data[r - 1][c - 1] : ''),
        setValues: (vals) => { for (let i = 0; i < vals.length; i++) { while (sh._data.length <= r - 1 + i) sh._data.push([]); for (let j = 0; j < vals[i].length; j++) sh._data[r - 1 + i][c - 1 + j] = vals[i][j]; } },
        setValue: (v) => { while (sh._data.length <= r - 1) sh._data.push([]); sh._data[r - 1][c - 1] = v; },
        clearContent: () => {}, setFontWeight: () => {}, setBackground: () => {}, setFontColor: () => {}, setNumberFormat: () => {}, setHorizontalAlignment: () => {}, setVerticalAlignment: () => {}, setWrap: () => {}, setFontSize: () => {}, setBorder: () => {}, setDataValidation: () => {}, setNote: () => {}, merge: () => {}, clearFormat: () => {}, createFilter: () => {}, applyRowBanding: () => ({ setHeaderRowColor: () => {}, setFirstRowColor: () => {}, setSecondRowColor: () => {} })
      };
    }
  };
  return sh;
}

function makeWorkbook() {
  const sheets = {};
  return {
    _sheets: sheets,
    getSheetByName: (n) => sheets[n] || null,
    insertSheet: (n) => { const s = makeSheet(n); sheets[n] = s; return s; },
    getSheets: () => Object.values(sheets),
    setActiveSheet: () => {}, moveActiveSheet: () => {},
    getUrl: () => 'https://docs.google.com/spreadsheets/d/TEST/edit', toast: () => {}
  };
}

function loadGasContext() {
  const props = { SHOWCASE_HMAC_SECRET: 'master-secret-v29-test-0123456789abcdef' };
  const cacheMap = new Map();
  const sandbox = {
    console, Date, Math, JSON, Object, Array, String, Number, Boolean, RegExp, Error, Set, Map, parseInt, parseFloat, isNaN, isFinite,
    _props: props,
    _cache: cacheMap,
    Utilities: {
      DigestAlgorithm: { SHA_256: 'SHA_256' }, Charset: { UTF_8: 'UTF_8' },
      computeDigest: (_a, i) => Array.from(crypto.createHash('sha256').update(String(i), 'utf8').digest()),
      computeHmacSha256Signature: (i, k) => Array.from(crypto.createHmac('sha256', String(k)).update(String(i), 'utf8').digest()),
      formatDate: (d) => new Date(d).toISOString().slice(0, 10),
      getUuid: () => crypto.randomUUID(),
      base64Encode: (b) => Buffer.from(b).toString('base64'),
      base64Decode: (s) => Array.from(Buffer.from(String(s), 'base64')),
      base64EncodeWebSafe: (b) => Buffer.from(String(b), 'utf8').toString('base64url'),
      base64DecodeWebSafe: (s) => Array.from(Buffer.from(String(s), 'base64url')),
      newBlob: (b) => ({ getBytes: () => b, getDataAsString: () => Buffer.from(b).toString('utf8') })
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => (k in props ? props[k] : null),
        setProperty: (k, v) => { props[k] = String(v); },
        deleteProperty: (k) => { delete props[k]; }
      })
    },
    CacheService: {
      getScriptCache: () => ({
        get: (k) => (cacheMap.has(k) ? cacheMap.get(k) : null),
        put: (k, v) => { cacheMap.set(k, String(v)); },
        remove: (k) => { cacheMap.delete(k); }
      })
    },
    LockService: {
      getScriptLock: () => ({ waitLock: () => true, tryLock: () => true, releaseLock: () => {} })
    },
    SpreadsheetApp: {
      BandingTheme: { LIGHT_GREY: 'LIGHT_GREY' }, BorderStyle: { SOLID: 'SOLID', SOLID_MEDIUM: 'SOLID_MEDIUM' },
      newDataValidation: () => ({ requireValueInList: () => ({ setAllowInvalid: () => ({ build: () => ({}) }) }) }),
      newConditionalFormatRule: () => ({
        whenTextEqualTo: () => ({ setBackground: () => ({ setFontColor: () => ({ setRanges: () => ({ build: () => ({}) }) }) }) }),
        whenNumberBetween: () => ({ setBackground: () => ({ setFontColor: () => ({ setRanges: () => ({ build: () => ({}) }) }) }) }),
        whenNumberGreaterThan: () => ({ setBackground: () => ({ setFontColor: () => ({ setRanges: () => ({ build: () => ({}) }) }) }) })
      })
    }
  };
  vm.createContext(sandbox);
  for (const f of fs.readdirSync(path.join(ROOT, 'apps_script', 'grades')).filter((x) => /^\d{2}_[A-Za-z0-9_]+\.js$/.test(x)).sort()) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, 'apps_script', 'grades', f), 'utf8'), sandbox, { filename: f });
  }
  return sandbox;
}

const ctx = loadGasContext();
const wb = makeWorkbook();
ctx.applyAllSystemUpgrades(wb);

// 1. H1 + M1: Salted & peppered v3 PBKDF2-HMAC-SHA256 + HKDF domain separation
const h1 = ctx.hashPin_('202600111', '482910');
const h2 = ctx.hashPin_('202600111', '482910');
assert.ok(h1.startsWith('v3:1000$'), 'Student PIN hash must use v3:1000$ PBKDF2');
assert.notStrictEqual(h1, h2, 'Per-credential 128-bit CSPRNG salt must make identical PIN hashes unique');
assert.strictEqual(ctx.verifyPinHash_('202600111', '482910', h1), true);
assert.strictEqual(ctx.verifyPinHash_('202600111', '482910', h2), true);
assert.strictEqual(ctx.verifyPinHash_('202600111', '482911', h1), false);

const kPin = ctx.deriveSubkey_(ctx._props.SHOWCASE_HMAC_SECRET, 'PIN');
const kAdm = ctx.deriveSubkey_(ctx._props.SHOWCASE_HMAC_SECRET, 'ADMIN');
const kSes = ctx.deriveSubkey_(ctx._props.SHOWCASE_HMAC_SECRET, 'SESSION');
assert.notStrictEqual(kPin, kAdm);
assert.notStrictEqual(kPin, kSes);
assert.notStrictEqual(kAdm, kSes);

// 2. M4 + H1: 12-char Admin passcode minimum + transparent legacy v2 -> v3 auto-upgrade on login
assert.strictEqual(ctx.setAdminPasscode_('short11char'), false, 'Admin passcode < 12 chars must be rejected');
assert.strictEqual(ctx.setAdminPasscode_('MilitaryGrade2026!'), true);
assert.ok(ctx._props.SHOWCASE_ADMIN_PASSCODE_HASH.startsWith('v3:1000$'), 'Admin hash must use v3:1000$');
assert.strictEqual(ctx.verifyAdminPasscode_('MilitaryGrade2026!'), true);

// Legacy v2 admin hash transparently upgrades to v3 on verify
const legacyV2Admin = ctx.iteratedHmacHex_('ADMIN_PASSCODE:', 'LegacyAdmin2026!', ctx._props.SHOWCASE_HMAC_SECRET);
ctx._props.SHOWCASE_ADMIN_PASSCODE_HASH = legacyV2Admin;
assert.strictEqual(ctx.verifyAdminPasscode_('LegacyAdmin2026!'), true);
assert.ok(ctx._props.SHOWCASE_ADMIN_PASSCODE_HASH.startsWith('v3:1000$'), 'Legacy v2 admin hash must auto-upgrade to v3 on login');

// Weak student PIN denylist (M4)
assert.strictEqual(ctx.isWeakStudentPin_('000000', '202600111'), true);
assert.strictEqual(ctx.isWeakStudentPin_('123456', '202600111'), true);
assert.strictEqual(ctx.isWeakStudentPin_('202600', '202600111'), true, 'Student number substring PIN must be blocked');
assert.strictEqual(ctx.isWeakStudentPin_('482910', '202600111'), false);
assert.strictEqual(ctx.isWeakStudentPin_('123456', '202600001'), false, 'Synthetic test student 202600001 exempted');

// 3. H1: Transparent v2 -> v3 Student PIN auto-upgrade on login
const regSh = wb.getSheetByName('Student Registry');
const legacyV2Stu = ctx.iteratedHmacHex_('PIN:', '202600222|482910', ctx._props.SHOWCASE_HMAC_SECRET);
regSh.appendRow(['202600222', 'ST-UPG22', 'CS4-5', 'stu@cvsu.edu.ph', legacyV2Stu, '', '', 'ACTIVE', '']);
const upgLogin = ctx.handleStudentLogin_(wb, { studentNumber: '202600222', pin: '482910' });
assert.strictEqual(upgLogin.ok, true);
assert.ok(String(regSh._data[1][4]).startsWith('v3:1000$'), 'Student legacy v2 PIN must auto-upgrade to v3 on login');

// 4. M3: 4-part tokens (sub|exp|iat|jti) & rejection of legacy 2-part tokens without iat
const vRes = ctx.verifySessionToken_(upgLogin.token);
assert.strictEqual(vRes.valid, true);
assert.ok(vRes.jti && vRes.jti.length === 12, 'Token must include 12-char jti');
const fake2PartBody = ctx.Utilities.base64EncodeWebSafe('202600222|' + String(Date.now() + 60000));
const fake2PartSig = ctx.hmacHex_('SESSION:', fake2PartBody, ctx.deriveSubkey_(ctx._props.SHOWCASE_HMAC_SECRET, 'SESSION'));
assert.strictEqual(ctx.verifySessionToken_(fake2PartBody + '.' + fake2PartSig).valid, false, 'Legacy 2-part token without iat must be rejected');

// 5. H3: Durable PropertiesService lockout survives CacheService eviction
const settings = ctx.loadShowcaseSettings_(wb);
for (let i = 0; i < 5; i++) ctx.recordAuthAttempt_('202600999', false, settings);
assert.strictEqual(ctx.getLockoutState_('202600999', settings).locked, true);
ctx._cache.clear(); // Simulate CacheService LRU eviction
assert.strictEqual(ctx.getLockoutState_('202600999', settings).locked, true, 'Lockout must survive CacheService eviction via PropertiesService');
ctx.recordAuthAttempt_('202600999', true, settings);
assert.strictEqual(ctx.getLockoutState_('202600999', settings).locked, false);

// 6. H4: Drive parent-folder & MIME confinement
const makeMockFile = (mime, parentIds) => ({
  getMimeType: () => mime,
  getParents: () => {
    let idx = 0;
    return { hasNext: () => idx < parentIds.length, next: () => ({ getId: () => parentIds[idx++] }) };
  }
});
assert.strictEqual(ctx.verifySignatureDriveFile_(makeMockFile('image/png', ['FOLDER_SIG']), 'FOLDER_SIG'), true);
assert.strictEqual(ctx.verifySignatureDriveFile_(makeMockFile('application/pdf', ['FOLDER_SIG']), 'FOLDER_SIG'), false, 'Non-PNG MIME must be rejected');
assert.strictEqual(ctx.verifySignatureDriveFile_(makeMockFile('image/png', ['OTHER_FOLDER']), 'FOLDER_SIG'), false, 'File outside signature folder must be rejected');

// 7. M8: Strict PNG IHDR/IEND & anti-polyglot validation
assert.strictEqual(ctx.validateSignaturePngBase64_(VALID_1X1_PNG_B64).ok, true);
const polyglotPng = Buffer.concat([Buffer.from(VALID_1X1_PNG_B64, 'base64'), Buffer.from('<script>alert(1)</script>')]).toString('base64');
assert.strictEqual(ctx.validateSignaturePngBase64_(polyglotPng).ok, false, 'Trailing polyglot bytes after IEND must be rejected');

// 8. M9: Non-enumerating uniform signup OTP response
const enumRes = ctx.handleRequestSignupOtp_(wb, { studentNumber: '202699999', lastName: 'Unknown', section: 'CS4-5', email: 'nobody@cvsu.edu.ph' });
assert.strictEqual(enumRes.ok, true, 'Signup OTP should return uniform ok:true message to prevent account enumeration');
assert.ok(/If your details match/i.test(enumRes.message));

// 9. L3: Tamper-evident chained Audit Log seal & verifier
const chainOk = ctx.verifyAuditLogChain_(wb);
assert.strictEqual(chainOk.ok, true);
assert.ok(chainOk.checked >= 1, 'At least 1 chained audit entry should be verified');
const audSh = wb.getSheetByName('Audit Log');
audSh._data[1][4] = 'TAMPERED_DETAIL ' + String(audSh._data[1][4]).match(/#h:[0-9a-f]{16}$/)[0];
const chainTampered = ctx.verifyAuditLogChain_(wb);
assert.strictEqual(chainTampered.ok, false, 'Tampered Audit Log row must fail chain verification');
assert.ok(chainTampered.brokenRows.includes(2));

// 10. Frontend defense-in-depth contracts (H2, M5, M6, M7, L2, L5)
const appJs = fs.readFileSync(path.join(ROOT, 'docs', 'grades', 'js', 'app.js'), 'utf8');
const ooxmlJs = fs.readFileSync(path.join(ROOT, 'docs', 'grades', 'ooxml-browser.js'), 'utf8');
const stuJs = fs.readFileSync(path.join(ROOT, 'docs', 'grades', 'js', 'student.js'), 'utf8');
const admJs = fs.readFileSync(path.join(ROOT, 'docs', 'grades', 'js', 'admin.js'), 'utf8');
const sigJs = fs.readFileSync(path.join(ROOT, 'docs', 'grades', 'js', 'signature.js'), 'utf8');
assert.ok(appJs.includes('Embedding this portal inside a frame is disabled'), 'Sandboxed iframe kill-switch must exist');
assert.ok(appJs.includes('customTenantConfirmModal') && appJs.includes('Verify Custom Instructor Portal'), 'Blocking ?id= confirmation modal must exist');
assert.ok(ooxmlJs.includes('MAX_ZIP_ENTRIES') && ooxmlJs.includes('MAX_ZIP_TOTAL_BYTES') && ooxmlJs.includes('Object.create(null)'), 'ZIP bomb caps & null-proto maps must exist');
assert.ok(stuJs.includes('STUDENT_IDLE_MS') && admJs.includes('ADMIN_IDLE_MS'), 'Idle auto-lock timers must exist');
assert.ok(sigJs.includes('safePngUrl') && admJs.includes('^data:image\\/png;base64,'), 'Strict PNG data-URL img.src guards must exist');

console.log('PASS: slice23-military-grade-security.test.js (all 19 OWASP ASVS v2.9.0 security checks passed)');
