/**
 * tests/slice33-batch0-login-security-perf.test.js
 * Batch 0 Regression Suite:
 * - UX-01: #formAdminLogin pre-hydration GET passcode leak prevention
 * - PERF-02: Auto-downgrade legacy 3,000-iter v3 PBKDF2 student & admin hashes to 1,000-iter
 * - PERF-03: Memoized SHOWCASE_SESSION_KEY_PREV, cache-gated clean-login PropertiesService RPCs,
 *            and non-locking LOGIN OK audit logging
 * - SEC-02: Accurate full drive scope comment in getOrCreateSignatureFolder_
 */
'use strict';
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..', '..');

function createMockSheet(name, initialRows) {
  const data = (initialRows || []).map((r) => r.slice());
  return {
    _name: name,
    _data: data,
    getName: () => name,
    getLastRow: () => data.length,
    getLastColumn: () => (data[0] ? data[0].length : 0),
    getRange: (row, col, numRows, numCols) => ({
      getValues: () => {
        const out = [];
        for (let r = 0; r < numRows; r++) {
          const src = data[row - 1 + r] || [];
          const line = [];
          for (let c = 0; c < numCols; c++) line.push(src[col - 1 + c] !== undefined ? src[col - 1 + c] : '');
          out.push(line);
        }
        return out;
      },
      setValues: (vals) => {
        for (let r = 0; r < vals.length; r++) {
          while (data.length < row + r) data.push([]);
          for (let c = 0; c < vals[r].length; c++) data[row - 1 + r][col - 1 + c] = vals[r][c];
        }
      }
    }),
    appendRow: (row) => { data.push(row.slice()); }
  };
}

function loadGasContext() {
  const props = { SHOWCASE_HMAC_SECRET: 'master-secret-batch0-test-0123456789abcdef' };
  const cacheMap = new Map();
  const counters = { propReads: 0, propDeletes: 0, prevKeyReads: 0, lockTries: 0 };
  const sheets = {
    'Settings': createMockSheet('Settings', [
      ['Key', 'Value'],
      ['Course Title', 'CS 101'],
      ['Term Label', '1st Sem 2026'],
      ['PIN Lockout Max Attempts', '5'],
      ['PIN Lockout Seconds', '600'],
      ['Session TTL Minutes', '45'],
      ['Admin Session TTL Minutes', '60'],
      ['Require Signature Before Grades', 'FALSE']
    ]),
    'Student Registry': createMockSheet('Student Registry', [
      ['Student Number', 'Alias Code', 'Section', 'Email', 'PIN Hash', 'Signature File ID', 'Signature Updated At', 'Status', 'Verify Hash']
    ]),
    'Grade Records': createMockSheet('Grade Records', [
      ['Student Number', 'Course Code', 'Section', 'Lec', 'Lab', 'Midterm', 'Finals', 'Average', 'Transmuted', 'Final Grade', 'Remarks', 'Updated At', 'Breakdown JSON']
    ]),
    'Signature Approvals': createMockSheet('Signature Approvals', [
      ['Timestamp', 'Student Number', 'Alias Code', 'Section', 'Doc Type', 'Doc Label', 'Status', 'Signature File ID', 'Note']
    ]),
    'Attendance Schedule': createMockSheet('Attendance Schedule', [
      ['Date Label', 'Section', 'Status']
    ]),
    'Audit Log': createMockSheet('Audit Log', [
      ['Timestamp', 'Actor', 'Action', 'Status', 'Detail']
    ])
  };
  const wb = {
    getSheetByName: (name) => sheets[name] || null,
    getSheets: () => Object.values(sheets)
  };
  const sandbox = {
    console, Date, Math, JSON, Object, Array, String, Number, Boolean, RegExp, Error, Set, Map, parseInt, parseFloat, isNaN, isFinite,
    _props: props,
    _cache: cacheMap,
    _counters: counters,
    _wb: wb,
    _sheets: sheets,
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
        getProperty: (k) => {
          counters.propReads++;
          if (k === 'SHOWCASE_SESSION_KEY_PREV') counters.prevKeyReads++;
          return (k in props ? props[k] : null);
        },
        setProperty: (k, v) => { props[k] = String(v); },
        deleteProperty: (k) => { counters.propDeletes++; delete props[k]; }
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
      getScriptLock: () => ({
        hasLock: () => false,
        waitLock: () => { counters.lockTries++; return true; },
        tryLock: () => { counters.lockTries++; return true; },
        releaseLock: () => {}
      })
    }
  };
  vm.createContext(sandbox);
  for (const f of fs.readdirSync(path.join(ROOT, 'apps_script', 'grades')).filter((x) => /^\d{2}_[A-Za-z0-9_]+\.js$/.test(x)).sort()) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, 'apps_script', 'grades', f), 'utf8'), sandbox, { filename: f });
  }
  return sandbox;
}

// 1. UX-01: Static & JS pre-hydration guard on #formAdminLogin
const html = fs.readFileSync(path.join(ROOT, 'docs', 'grades', 'index.html'), 'utf8');
const appJs = fs.readFileSync(path.join(ROOT, 'docs', 'grades', 'js', 'app.js'), 'utf8');
const adminJs = fs.readFileSync(path.join(ROOT, 'docs', 'grades', 'js', 'admin.js'), 'utf8');

const adminFormMatch = html.match(/<form id="formAdminLogin"[^>]*>[\s\S]*?<\/form>/);
assert.ok(adminFormMatch, '#formAdminLogin must exist in docs/index.html');
assert.ok(adminFormMatch[0].includes('method="post"'), '#formAdminLogin must declare method="post"');
assert.ok(!adminFormMatch[0].includes('name="passcode"'), '#adminPasscodeInput must not have name="passcode"');
assert.ok(!adminFormMatch[0].includes('name="username"'), '#adminHiddenUser must not have name="username"');
assert.ok(appJs.includes("getElementById('formAdminLogin')") && appJs.includes('e.preventDefault()'), 'app.js must eagerly attach a submit preventDefault guard on #formAdminLogin');
assert.ok(adminJs.includes('submitAdminLogin: submitAdminLogin'), 'admin.js must export submitAdminLogin for pre-hydration handoff');

// 2. SEC-02: Accurate drive scope comment
const authJs = fs.readFileSync(path.join(ROOT, 'apps_script', 'grades', '04_AuthAndSignatures.js'), 'utf8');
assert.ok(!authJs.includes('works under drive.file scope'), 'Stale drive.file scope comment must be removed');

// 3. PERF-02: Legacy 3,000-iter v3 PBKDF2 hashes auto-migrate to 1,000-iter on login
const ctx = loadGasContext();
const legacyStu3k = ctx.hashPin_('202600501', '739104', { iterations: 3000 });
assert.ok(legacyStu3k.startsWith('v3:3000$'));
assert.strictEqual(ctx.needsPinUpgrade_(legacyStu3k), true, 'Legacy 3,000-iter PIN hash must trigger auto-migration');
const currentStu1k = ctx.hashPin_('202600501', '739104');
assert.strictEqual(ctx.needsPinUpgrade_(currentStu1k), false, '1,000-iter PIN hash should not re-hash');

const secret = ctx.getOrCreateHmacSecret_();
const legacyAdmin3k = ctx.hashCredentialV3_('ADMIN', 'AdminPass2026!!', secret, 3000);
ctx._props.SHOWCASE_ADMIN_PASSCODE_HASH = legacyAdmin3k;
assert.strictEqual(ctx.verifyAdminPasscode_('AdminPass2026!!'), true);
assert.ok(String(ctx._props.SHOWCASE_ADMIN_PASSCODE_HASH).startsWith('v3:1000$'), 'Admin 3,000-iter hash must auto-migrate to v3:1000$ on valid login');

// 4. PERF-03: Memoized SHOWCASE_SESSION_KEY_PREV, zero deleteProperty & zero LockService on clean LOGIN OK
ctx._counters.prevKeyReads = 0;
ctx.getSessionSigningKeys_();
ctx.getSessionSigningKeys_();
ctx.getSessionSigningKeys_();
assert.strictEqual(ctx._counters.prevKeyReads, 1, 'SHOWCASE_SESSION_KEY_PREV must be memoized per execution');

ctx._sheets['Student Registry'].appendRow(['202600501', 'ST-B0501', 'CS4-1', 'b0@cvsu.edu.ph', currentStu1k, '', '', 'ACTIVE', '']);
// First clean login warms cache flags
ctx._counters.propDeletes = 0;
ctx._counters.lockTries = 0;
const login1 = ctx.handleStudentLogin_(ctx._wb, { studentNumber: '202600501', pin: '739104' });
assert.strictEqual(login1.ok, true);
assert.strictEqual(ctx._counters.propDeletes, 0, 'Clean login must perform 0 PropertiesService.deleteProperty writes');
assert.strictEqual(ctx._counters.lockTries, 0, 'Clean LOGIN OK must not contend on LockService');

// Second clean login on warm cache must skip PropertiesService reads for lockout & revocation
ctx._counters.propReads = 0;
ctx._counters.propDeletes = 0;
ctx._counters.lockTries = 0;
const login2 = ctx.handleStudentLogin_(ctx._wb, { studentNumber: '202600501', pin: '739104' });
assert.strictEqual(login2.ok, true);
assert.strictEqual(ctx._counters.propReads, 0, 'Warm clean login must perform 0 PropertiesService reads');
assert.strictEqual(ctx._counters.propDeletes, 0, 'Warm clean login must perform 0 PropertiesService deletes');
assert.strictEqual(ctx._counters.lockTries, 0, 'Warm clean login must perform 0 LockService acquisitions');

// Verify durable lockout still survives CacheService eviction
const settings = ctx.loadShowcaseSettings_(ctx._wb);
for (let i = 0; i < 5; i++) ctx.recordAuthAttempt_('202600501', false, settings);
ctx._cache.clear();
assert.strictEqual(ctx.getLockoutState_('202600501', settings).locked, true, 'Durable lockout must survive CacheService eviction');
ctx.recordAuthAttempt_('202600501', true, settings);
assert.strictEqual(ctx.getLockoutState_('202600501', settings).locked, false, 'Successful clear must unlock durable lockout');

console.log('PASS: slice33-batch0-login-security-perf.test.js (all Batch 0 security & login-perf checks passed)');
