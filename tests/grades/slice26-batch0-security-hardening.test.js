/**
 * tests/slice26-batch0-security-hardening.test.js
 * Verification suite for Batch 0 — Critical Fixes & Security Hardening:
 * - S-01: Pre-validation before expensive PBKDF2 hashPin_() in signup & OTP reset (0 calls on invalid input)
 * - S-02: Admin student reset / upsert / bulk update clears durable PropertiesService SHOWCASE_LOCK_<sn>
 * - S-03: Batch setValues() preserves safeCell_() formula escaping on untouched string cells (and keeps numbers numeric)
 * - S-04: Public doGet ignores ?nocache=1 cache-busting parameter
 * - S-05: CI workflow audits all dependencies (no --omit=dev) and blocks SIGNED_OUTPUT/, .clasprc.json, .env
 * - S-06: adminSeedTest is no longer exposed over HTTP doPost
 * - S-07: Feedback burst & cooldown checks execute inside LockService
 * - A-01: loadShowcaseSettings_() reads webAppUrl and bounded TTL/cooldown settings
 * - D-03: getPublicShowcaseData_() hides availableSections when publishEnabled=FALSE
 */
'use strict';
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..', '..');

function makeSheet(name, initialRows) {
  const data = initialRows.map((r) => r.slice());
  return {
    getName: () => name,
    getLastRow: () => data.length,
    getLastColumn: () => (data[0] ? data[0].length : 0),
    appendRow: (row) => { data.push(row.slice()); },
    getRange: (r, c, numR, numC) => ({
      getValues: () => {
        const out = [];
        for (let i = 0; i < numR; i++) {
          const row = data[r - 1 + i] || [];
          const slice = [];
          for (let j = 0; j < numC; j++) {
            const v = row[c - 1 + j];
            // Simulate Sheets stripping leading single-quote escape on read
            if (typeof v === 'string' && v.startsWith("'")) {
              slice.push(v.slice(1));
            } else {
              slice.push(v === undefined ? '' : v);
            }
          }
          out.push(slice);
        }
        return out;
      },
      setValues: (vals) => {
        for (let i = 0; i < vals.length; i++) {
          const ri = r - 1 + i;
          while (data.length <= ri) data.push([]);
          for (let j = 0; j < vals[i].length; j++) {
            data[ri][c - 1 + j] = vals[i][j];
          }
        }
      },
      setFontWeight: () => {},
      setBackground: () => {},
      setFontColor: () => {}
    }),
    _raw: data
  };
}

function makeWorkbook(sheetsMap) {
  return {
    getSheetByName: (name) => sheetsMap[name] || null,
    insertSheet: (name) => {
      sheetsMap[name] = makeSheet(name, []);
      return sheetsMap[name];
    }
  };
}

function loadGasContext(ss) {
  const props = { SHOWCASE_HMAC_SECRET: 'batch0-test-secret-0123456789abcdef012345' };
  const cacheMap = new Map();
  let lockActive = false;
  let feedbackCacheReadInsideLock = true;
  const sandbox = {
    console, Date, Math, JSON, Object, Array, String, Number, Boolean, RegExp, Error, Set, Map, parseInt, parseFloat, isNaN, isFinite,
    _props: props,
    _cache: cacheMap,
    _wasFeedbackCheckLocked: () => feedbackCacheReadInsideLock,
    SpreadsheetApp: {
      getActiveSpreadsheet: () => ss
    },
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
        get: (k) => {
          if ((String(k).startsWith('FB_ANON_1M:') || String(k).startsWith('FB_BURST_5M:')) && !lockActive) {
            feedbackCacheReadInsideLock = false;
          }
          return cacheMap.has(k) ? cacheMap.get(k) : null;
        },
        put: (k, v) => { cacheMap.set(k, String(v)); },
        remove: (k) => { cacheMap.delete(k); }
      })
    },
    LockService: {
      getScriptLock: () => ({
        waitLock: () => { lockActive = true; return true; },
        tryLock: () => { lockActive = true; return true; },
        releaseLock: () => { lockActive = false; }
      })
    }
  };
  vm.createContext(sandbox);
  for (const f of fs.readdirSync(path.join(ROOT, 'apps_script', 'grades')).filter((x) => /^\d{2}_[A-Za-z0-9_]+\.js$/.test(x)).sort()) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, 'apps_script', 'grades', f), 'utf8'), sandbox, { filename: f });
  }
  return sandbox;
}

// --- Build synthetic workbook ---
const settingsSheet = makeSheet('Settings', [
  ['Key', 'Value'],
  ['courseTitle', 'Synthetic Course'],
  ['publishEnabled', 'TRUE'],
  ['webAppUrl', 'https://script.google.com/macros/s/SYNTHETIC_DEP_ID/exec'],
  ['adminSessionTtlMinutes', '90'],
  ['otpCooldownSeconds', '45'],
  ['otpTtlSeconds', '900']
]);

const registrySheet = makeSheet('Student Registry', [
  ['Student Number', 'Alias Code', 'Section', 'Email', 'PIN Hash', 'Signature File ID', 'Signature Updated At', 'Status', 'Verification Key'],
  ['202600001', 'ST-AAA01', 'SEC-A', 'a@cvsu.edu.ph', 'v3:salt:hash', '', '', 'ACTIVE', 'verify1'],
  ['202600002', 'ST-BBB02', 'SEC-A', '', '', '', '', 'UNCLAIMED', 'verify2'],
  ['202600003', 'ST-CCC03', 'SEC-B', 'c@cvsu.edu.ph', 'v3:salt:hash', '', '', 'ACTIVE', 'verify3']
]);

const gradeSheet = makeSheet('Grade Records', [
  ['Student Number', 'Alias Code', 'Section', 'Course Code', 'Lecture Raw', 'Lab Raw', 'Exam Raw', 'Total Score', 'Average', 'Final Grade', 'Remarks', 'Breakdown JSON', 'Updated At'],
  ['202600001', 'ST-AAA01', "'=HYPERLINK(\"http://evil\")", 'CS101', 90, 90, 90, 90, 90, 1.5, 'PASSED', '{}', '2026-01-01'],
  ['202600003', 'ST-CCC03', 'SEC-B', 'CS101', 85, 85, 85, 85, 85, 2.0, 'PASSED', '{}', '2026-01-01']
]);

const attendanceSheet = makeSheet('Attendance Schedule', [
  ['Section', 'Document Type', 'Date Label', 'Session Title', 'Column Index', 'Sort Order', 'Status', 'Reason'],
  ['SEC-A', 'ATTENDANCE', 'Jan 10', 'Week 1', 2, 1, 'OPEN', "'=CMD|' /C calc'!A0"],
  ['SEC-A', 'ATTENDANCE', 'Jan 17', 'Week 2', 3, 2, 'OPEN', 'Normal']
]);

const approvalsSheet = makeSheet('Signature Approvals', [
  ['Timestamp', 'Approval ID', 'Student Number', 'Section', 'Document Type', 'Date Label', 'Signature File ID', 'Status'],
  ['2026-01-01', 'APP-1', '202600001', 'SEC-A', 'ATTENDANCE', 'Jan 10', 'file-1', 'APPROVED'],
  ['2026-01-01', 'APP-2', '202600003', 'SEC-B', 'ATTENDANCE', 'Jan 10', "'=2+2", 'APPROVED']
]);

const publicSheet = makeSheet('Public Showcase', [
  ['Alias Code', 'Section', 'Course Code', 'Final Grade', 'Remarks', 'Docs Signed'],
  ['ST-AAA01', "'=SUM(1,2)", 'CS101', 1.5, 'PASSED', 1],
  ['ST-CCC03', 'SEC-B', 'CS101', 2.0, 'PASSED', 1]
]);

const auditSheet = makeSheet('Audit Log', [
  ['Timestamp', 'Actor', 'Action', 'Status', 'Detail', 'Row Hash']
]);

const ss = makeWorkbook({
  'Settings': settingsSheet,
  'Student Registry': registrySheet,
  'Grade Records': gradeSheet,
  'Attendance Schedule': attendanceSheet,
  'Signature Approvals': approvalsSheet,
  'Public Showcase': publicSheet,
  'Audit Log': auditSheet
});

const ctx = loadGasContext(ss);

// 1. A-01: loadShowcaseSettings_() loads webAppUrl and bounded TTL/cooldown values
const loaded = ctx.loadShowcaseSettings_(ss);
assert.strictEqual(loaded.webAppUrl, 'https://script.google.com/macros/s/SYNTHETIC_DEP_ID/exec', 'webAppUrl must be loaded');
assert.strictEqual(loaded.adminSessionTtlMinutes, 90, 'adminSessionTtlMinutes must be loaded');
assert.strictEqual(loaded.otpCooldownSeconds, 45, 'otpCooldownSeconds must be loaded');
assert.strictEqual(loaded.otpTtlSeconds, 900, 'otpTtlSeconds must be loaded');

// Out-of-bounds numeric settings must fall back safely to defaults
const badSettingsSs = makeWorkbook({
  'Settings': makeSheet('Settings', [
    ['Key', 'Value'],
    ['adminSessionTtlMinutes', '99999'],
    ['otpCooldownSeconds', '1'],
    ['otpTtlSeconds', '-50']
  ])
});
const clamped = ctx.loadShowcaseSettings_(badSettingsSs);
assert.strictEqual(clamped.adminSessionTtlMinutes, 60);
assert.strictEqual(clamped.otpCooldownSeconds, 60);
assert.strictEqual(clamped.otpTtlSeconds, 600);

// 2. S-01: Unknown student signup & invalid OTP reset must NOT invoke expensive hashPin_()
let hashCalls = 0;
const origHashPin = ctx.hashPin_;
ctx.hashPin_ = function () {
  hashCalls++;
  return origHashPin.apply(this, arguments);
};

const badSignup = ctx.handleStudentSignup_(ss, {
  studentNumber: '999999999',
  lastName: 'Nobody',
  section: 'SEC-A',
  email: 'nobody@cvsu.edu.ph',
  pin: '482910'
});
assert.strictEqual(badSignup.ok, false);
assert.strictEqual(hashCalls, 0, 'handleStudentSignup_ must not call hashPin_ for nonexistent student');

const badReset = ctx.handleResetPinWithOtp_(ss, {
  studentNumber: '202600001',
  otp: '123456',
  newPin: '482910'
});
assert.strictEqual(badReset.ok, false);
assert.strictEqual(hashCalls, 0, 'handleResetPinWithOtp_ must not call hashPin_ when OTP_HASH is missing/invalid');
ctx.hashPin_ = origHashPin;

// 3. S-02: Admin student reset / upsert / bulk update clears durable SHOWCASE_LOCK_<sn>
const futureLock = JSON.stringify({ attempts: 6, until: Date.now() + 3600000 });
ctx._props['SHOWCASE_LOCK_202600001'] = futureLock;
ctx._cache.set('AUTH_FAIL:202600001', '6');
assert.strictEqual(ctx.getLockoutState_('202600001', loaded).locked, true);

const resetRes = ctx.handleAdminResetStudent_(ss, { query: '202600001' });
assert.strictEqual(resetRes.ok, true);
assert.strictEqual(ctx._props['SHOWCASE_LOCK_202600001'], undefined, 'handleAdminResetStudent_ must clear durable SHOWCASE_LOCK_');
assert.strictEqual(ctx.getLockoutState_('202600001', loaded).locked, false, 'student must be immediately unlocked after reset');

ctx._props['SHOWCASE_LOCK_202600003'] = futureLock;
ctx._cache.set('AUTH_FAIL:202600003', '6');
const upsertRes = ctx.handleAdminUpsertStudent_(ss, { studentNumber: '202600003', section: 'SEC-C', status: 'DISABLED' });
assert.strictEqual(upsertRes.ok, true);
assert.strictEqual(ctx._props['SHOWCASE_LOCK_202600003'], undefined, 'handleAdminUpsertStudent_ must clear durable SHOWCASE_LOCK_');

ctx._props['SHOWCASE_LOCK_202600003'] = futureLock;
ctx._cache.set('AUTH_FAIL:202600003', '6');
const bulkRes = ctx.handleAdminBulkUpdateStudents_(ss, { queries: ['202600003'], status: 'UNCLAIMED' });
assert.strictEqual(bulkRes.ok, true);
assert.strictEqual(ctx._props['SHOWCASE_LOCK_202600003'], undefined, 'handleAdminBulkUpdateStudents_ must clear durable SHOWCASE_LOCK_');

// 4. S-03: Batch setValues() preserves leading-quote formula escaping on untouched rows
// 4a. Upsert section propagation (untouched row 1 in Public Showcase had '=SUM(1,2)
assert.strictEqual(publicSheet._raw[1][1], "'=SUM(1,2)", 'untouched Public Showcase formula cell must remain escaped');
// 4b. Bulk toggle attendance on row 3 (untouched row 2 had '=CMD|...)
const toggleRes = ctx.handleAdminBulkToggleAttendance_(ss, { rowIndices: [3], status: 'NO CLASS', reason: 'Holiday' });
assert.strictEqual(toggleRes.ok, true);
assert.strictEqual(attendanceSheet._raw[1][7], "'=CMD|' /C calc'!A0", 'untouched Attendance Schedule formula cell must remain escaped');
// 4c. writeStudentSignatureFileIdLocked_ (untouched row 2 in Signature Approvals had '=2+2)
const stu1 = ctx.findStudentRegistryRow_(ss, '202600001');
ctx.writeStudentSignatureFileIdLocked_(ss, stu1, 'new-file-id');
assert.strictEqual(approvalsSheet._raw[2][6], "'=2+2", 'untouched Signature Approvals formula cell must remain escaped');
// 4d. handleAdminImportBatch_ updating row 2 of Grade Records (untouched row 1 had '=HYPERLINK and numeric 1.5)
const impRes = ctx.handleAdminImportBatch_(ss, {
  mode: 'upsertGradesOnly',
  grades: [{
    studentNumber: '202600003',
    aliasCode: 'ST-CCC03',
    section: 'SEC-C',
    courseCode: 'CS101',
    lecture: 88,
    lab: 88,
    exam: 88,
    total: 88,
    average: 88,
    transmuted: 1.75,
    remarks: 'PASSED'
  }]
});
assert.strictEqual(impRes.ok, true);
assert.strictEqual(gradeSheet._raw[1][2], "'=HYPERLINK(\"http://evil\")", 'untouched Grade Records formula cell must remain escaped');
assert.strictEqual(gradeSheet._raw[1][9], 1.5, 'untouched Grade Records numeric Final Grade must remain numeric');

// 5. S-04: doGet ignores ?nocache=1
ctx._cache.set('PUBLIC_SHOWCASE_JSON_V1', JSON.stringify({ ok: true, cachedSentinel: 'HIT' }));
const getRes = ctx.doGet({ parameter: { nocache: '1' } });
assert.strictEqual(getRes.cachedSentinel, 'HIT', 'doGet must ignore ?nocache=1 and serve cached payload');

// 6. S-06: adminSeedTest is rejected over HTTP doPost
const adminTok = ctx.issueAdminSessionToken_(60);
const seedPost = ctx.doPost({
  postData: { contents: JSON.stringify({ action: 'adminSeedTest', adminToken: adminTok }) }
});
assert.strictEqual(seedPost.ok, false);
assert.match(seedPost.error, /Unsupported admin action/i);

// 7. S-07: Anonymous feedback burst checks run inside LockService
const fbRes = ctx.handleSubmitFeedback_(ss, { category: 'General', rating: 5, message: 'Great portal!' });
assert.strictEqual(fbRes.ok, true);
assert.strictEqual(ctx._wasFeedbackCheckLocked(), true, 'Feedback burst counters must be checked inside LockService');

// 8. D-03: availableSections is empty when publishEnabled=FALSE
const unpubSs = makeWorkbook({
  'Settings': makeSheet('Settings', [['Key', 'Value'], ['publishEnabled', 'FALSE']]),
  'Student Registry': registrySheet
});
const unpubData = ctx.getPublicShowcaseData_(unpubSs);
assert.deepStrictEqual(Array.from(unpubData.meta.availableSections), [], 'availableSections must be empty when publishEnabled=FALSE');

// 9. S-05: CI workflow checks all deps (no --omit=dev) and blocks credential/output paths
const ciYml = fs.readFileSync(path.join(ROOT, '.github/workflows/ci.yml'), 'utf8');
assert.ok(!ciYml.includes('--omit=dev'), 'CI npm audit must not pass --omit=dev');
assert.ok(ciYml.includes('SIGNED_OUTPUT/'), 'CI PII guard must block SIGNED_OUTPUT/');
assert.ok(ciYml.includes('clasprc'), 'CI PII guard must block .clasprc.json');
assert.ok(ciYml.includes('\\.env'), 'CI PII guard must block .env');

console.log('slice26-batch0-security-hardening.test.js: ALL PASS');
