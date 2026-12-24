/**
 * tests/slice27-batch1-perf-and-observability.test.js
 * Verification suite for Batch 1 — Backend, Data & Performance Hardening:
 * - P-01 & A-02: Per-section catalog caching in getSectionDocumentCatalog_() + invalidation on attendance/import/rollover mutations
 * - P-02: Batch initialPin cap (>40 rejected cleanly) & lock-free PBKDF2 in seedSyntheticTestStudent()
 * - P-03: handleAdminArchiveAndReset_() invalidates PUBLIC_SHOWCASE_JSON_V1 and section catalog caches
 * - P-04: Structured JSON error logging with correlationId, endpoint, action, stack in doGet & doPost
 * - D-01: Chunked verifyAuditLogChain_() verifies >3,000 rows without silent truncation + getAuditLogHealth_() threshold
 */
'use strict';
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..', '..');

function makeSheet(name, initialRows, onRead) {
  const data = initialRows.map((r) => r.slice());
  return {
    getName: () => name,
    getLastRow: () => data.length,
    getLastColumn: () => (data[0] ? data[0].length : 0),
    appendRow: (row) => { data.push(row.slice()); },
    getRange: (r, c, numR, numC) => ({
      getValues: () => {
        if (onRead) onRead(r, c, numR, numC);
        const out = [];
        for (let i = 0; i < numR; i++) {
          const row = data[r - 1 + i] || [];
          const slice = [];
          for (let j = 0; j < numC; j++) {
            const v = row[c - 1 + j];
            slice.push(v === undefined ? '' : v);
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
      clearContent: () => {
        for (let i = 0; i < numR; i++) {
          const ri = r - 1 + i;
          if (data[ri]) {
            for (let j = 0; j < numC; j++) data[ri][c - 1 + j] = '';
          }
        }
        while (data.length > 1 && data[data.length - 1].every((v) => v === '' || v === undefined)) {
          data.pop();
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
  const props = { SHOWCASE_HMAC_SECRET: 'batch1-test-secret-0123456789abcdef012345' };
  const cacheMap = new Map();
  let lockActive = false;
  const errorLogs = [];
  const sandbox = {
    console: {
      log: () => {},
      warn: () => {},
      error: (msg) => { errorLogs.push(String(msg)); }
    },
    Date, Math, JSON, Object, Array, String, Number, Boolean, RegExp, Error, Set, Map, parseInt, parseFloat, isNaN, isFinite,
    _props: props,
    _cache: cacheMap,
    _isLocked: () => lockActive,
    _errorLogs: errorLogs,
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
        get: (k) => (cacheMap.has(k) ? cacheMap.get(k) : null),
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

// 1. P-01 & A-02: Section catalog caching + invalidation on attendance toggle
let schedReads = 0;
const schedSheet = makeSheet('Attendance Schedule', [
  ['Section', 'Document Type', 'Month', 'Week', 'Column Index', 'Date Label', 'Status', 'Reason'],
  ['CS1-1', 'ATTENDANCE_JAN', 'January', 'W1', '2', 'Jan 10', 'ACTIVE', ''],
  ['CS1-1', 'ATTENDANCE_JAN', 'January', 'W2', '3', 'Jan 17', 'ACTIVE', '']
], (_r, _c, numR) => { if (numR >= 2) schedReads++; });

const settingsSheet = makeSheet('Settings', [
  ['Key', 'Value'],
  ['termLabel', 'AY 2026-2027'],
  ['publishEnabled', 'TRUE']
]);

const ss = makeWorkbook({
  'Settings': settingsSheet,
  'Attendance Schedule': schedSheet,
  'Student Registry': makeSheet('Student Registry', [
    ['Student Number', 'Alias Code', 'Section', 'Email', 'PIN Hash', 'Signature File ID', 'Signature Updated At', 'Status', 'Verification Key']
  ]),
  'Grade Records': makeSheet('Grade Records', [
    ['Student Number', 'Alias Code', 'Section', 'Course Code', 'Lecture Raw', 'Lab Raw', 'Exam Raw', 'Total Score', 'Average', 'Final Grade', 'Remarks', 'Updated At', 'Breakdown JSON']
  ]),
  'Public Showcase': makeSheet('Public Showcase', [
    ['Alias Code', 'Section', 'Course Code', 'Final Grade', 'Remarks', 'Docs Signed']
  ]),
  'Signature Approvals': makeSheet('Signature Approvals', [
    ['Timestamp', 'Approval ID', 'Student Number', 'Section', 'Document Type', 'Date Label', 'Signature File ID', 'Status', 'Stamped At']
  ]),
  'Archive Summary': makeSheet('Archive Summary', [
    ['Archived At', 'Term Label', 'Total Students', 'Activated Students', 'Approved Cells', 'Stamped Cells']
  ]),
  'Audit Log': makeSheet('Audit Log', [
    ['Timestamp', 'Actor', 'Action', 'Status', 'Detail']
  ])
});

const ctx = loadGasContext(ss);

const cat1 = ctx.getSectionDocumentCatalog_(ss, 'CS1-1');
const cat2 = ctx.getSectionDocumentCatalog_(ss, 'CS1-1');
assert.strictEqual(schedReads, 1, 'Second getSectionDocumentCatalog_ call must hit CacheService');
assert.strictEqual(cat2.find((d) => d.docType === 'ATTENDANCE_JAN').cells.length, 2);

// Toggle row 3 to NO CLASS -> must invalidate CS1-1 cache immediately
const tog = ctx.handleAdminToggleAttendance_(ss, { rowIndex: 3, status: 'NO CLASS', reason: 'Holiday' });
assert.strictEqual(tog.ok, true);
const cat3 = ctx.getSectionDocumentCatalog_(ss, 'CS1-1');
assert.strictEqual(schedReads, 2, 'Toggle must invalidate cached catalog and re-read sheet once');
assert.strictEqual(cat3.find((d) => d.docType === 'ATTENDANCE_JAN').cells.length, 1);

// 2. P-02a: handleAdminImportBatch_ rejects >40 initialPin rows without hashing
const bigPinBatch = [];
for (let i = 0; i < 41; i++) {
  bigPinBatch.push({ studentNumber: '20269' + String(i).padStart(4, '0'), section: 'CS1-1', initialPin: '482910' });
}
const batchReject = ctx.handleAdminImportBatch_(ss, { students: bigPinBatch });
assert.strictEqual(batchReject.ok, false);
assert.match(batchReject.error, /max 40/i);

// 3. P-02b: seedSyntheticTestStudent() runs hashPin_ OUTSIDE LockService
let hashCalledWhileLocked = false;
const origHash = ctx.hashPin_;
ctx.hashPin_ = function () {
  if (ctx._isLocked()) hashCalledWhileLocked = true;
  return origHash.apply(this, arguments);
};
const seedRes = ctx.seedSyntheticTestStudent(ss);
assert.strictEqual(seedRes.ok, true);
assert.strictEqual(seedRes.created, true);
assert.strictEqual(hashCalledWhileLocked, false, 'seedSyntheticTestStudent must hashPin_ outside LockService');
ctx.hashPin_ = origHash;

// 4. P-03: handleAdminArchiveAndReset_() invalidates PUBLIC_SHOWCASE_JSON_V1 and section catalogs
ctx._cache.set('PUBLIC_SHOWCASE_JSON_V1', JSON.stringify({ ok: true, stale: true }));
const prevEpoch = ctx._cache.get('SEC_CAT_EPOCH_V1') || '0';
const archRes = ctx.handleAdminArchiveAndReset_(ss, { confirmTerm: 'AY 2026-2027', newTermLabel: 'AY 2027-2028' });
assert.strictEqual(archRes.ok, true);
assert.strictEqual(ctx._cache.has('PUBLIC_SHOWCASE_JSON_V1'), false, 'ARCHIVE_AND_RESET must invalidate PUBLIC_SHOWCASE_JSON_V1');
assert.notStrictEqual(ctx._cache.get('SEC_CAT_EPOCH_V1') || '0', prevEpoch, 'ARCHIVE_AND_RESET must bump section catalog cache epoch');

// 5. D-01: verifyAuditLogChain_() checks >3,000 rows in chunks and catches tampering at row 3150
const bigAuditRows = [['Timestamp', 'Actor', 'Action', 'Status', 'Detail']];
let prevSeal = 'GENESIS';
for (let i = 0; i < 3200; i++) {
  const ts = '2026-01-01T00:00:00.000Z';
  const detail = 'Row ' + i;
  const seal = ctx.computeAuditChainSeal_(prevSeal, ts, 'ADMIN', 'TEST', 'OK', detail);
  bigAuditRows.push([ts, 'ADMIN', 'TEST', 'OK', detail + ' ' + seal]);
  prevSeal = seal;
}
// Tamper row 3150 (index 3149 -> sheet row 3150)
bigAuditRows[3149][4] = bigAuditRows[3149][4].replace('Row 3148', 'TAMPERED');
const bigAuditSs = makeWorkbook({ 'Audit Log': makeSheet('Audit Log', bigAuditRows) });
const chainRes = ctx.verifyAuditLogChain_(bigAuditSs);
assert.strictEqual(chainRes.ok, false);
assert.strictEqual(chainRes.checked, 3200, 'Must verify all 3,200 rows beyond 3,000 cap');
assert.strictEqual(chainRes.totalRows, 3200);
assert.strictEqual(chainRes.needsTrim, true);
assert.ok(Array.from(chainRes.brokenRows).includes(3150), 'Must detect tampered row 3150 past 3,000-row mark');

const health = ctx.getAuditLogHealth_(bigAuditSs);
assert.strictEqual(health.rowCount, 3200);
assert.strictEqual(health.needsTrim, true);

// 6. P-04: Structured error logging with correlationId in doPost
const origVerify = ctx.verifySessionToken_;
ctx.verifySessionToken_ = function () { throw new Error('Simulated crash'); };
const errPost = ctx.doPost({ postData: { contents: JSON.stringify({ action: 'me', token: 'tok' }) } });
ctx.verifySessionToken_ = origVerify;
assert.strictEqual(errPost.ok, false);
assert.match(errPost.correlationId, /^ERR-[A-F0-9]{8}$/);
const lastLog = JSON.parse(ctx._errorLogs[ctx._errorLogs.length - 1]);
assert.strictEqual(lastLog.correlationId, errPost.correlationId);
assert.strictEqual(lastLog.endpoint, 'doPost');
assert.strictEqual(lastLog.action, 'me');
assert.strictEqual(lastLog.message, 'Simulated crash');

// 7. Login speedup: Settings cache + deduplicated student/settings reads + locked-grade skip + v3:1000$ default
let settingsReads = 0;
let regReads = 0;
let gradeReads = 0;
const fastSs = {
  getId: () => 'FAST_SS_ID_1',
  getSheetByName: (name) => ({
    'Settings': makeSheet('Settings', [['Key', 'Value'], ['requireSignatureBeforeGrades', 'TRUE']], () => { settingsReads++; }),
    'Student Registry': makeSheet('Student Registry', [
      ['Student Number', 'Alias Code', 'Section', 'Email', 'PIN Hash', 'Signature File ID', 'Signature Updated At', 'Status', 'Verification Key'],
      ['202600099', 'ST-FAST1', 'CS1-1', 'f@cvsu.edu.ph', 'h', '', '', 'ACTIVE', 'v']
    ], () => { regReads++; }),
    'Grade Records': makeSheet('Grade Records', [
      ['Student Number', 'Alias Code', 'Section', 'Course Code', 'Lecture', 'Lab', 'Exam', 'Total', 'Average', 'Final Grade', 'Remarks', 'Updated At', 'Breakdown JSON'],
      ['202600099', 'ST-FAST1', 'CS1-1', 'CS101', 90, 90, 90, 90, 90, 1.5, 'PASSED', '2026-01-01', '{}']
    ], () => { gradeReads++; }),
    'Signature Approvals': makeSheet('Signature Approvals', [['ID', 'TS', 'SN', 'Sec', 'Doc', 'Cell', 'FileId', 'Status', 'StampedAt']])
  }[name] || null)
};
const sA = ctx.loadShowcaseSettings_(fastSs);
const sB = ctx.loadShowcaseSettings_(fastSs);
assert.strictEqual(settingsReads, 1, 'Second loadShowcaseSettings_ call must hit CacheService');
ctx.invalidatePublicShowcaseCache_();
ctx.loadShowcaseSettings_(fastSs);
assert.strictEqual(settingsReads, 2, 'invalidatePublicShowcaseCache_ must bust Settings cache');

const fastPayload = ctx.getStudentPrivatePayload_(fastSs, '202600099', {
  student: { aliasCode: 'ST-FAST1', section: 'CS1-1', email: 'f@cvsu.edu.ph', signatureFileId: '', signatureUpdatedAt: '', status: 'ACTIVE' },
  settings: sB
});
assert.strictEqual(fastPayload.ok, true);
assert.strictEqual(fastPayload.gradesLocked, true);
assert.strictEqual(regReads, 0, 'getStudentPrivatePayload_ must skip Student Registry read when student is provided');
assert.strictEqual(gradeReads, 0, 'getStudentPrivatePayload_ must skip Grade Records read when gradesLocked is true');

// Backward compatibility: v3:1000$ default AND existing v3:3000$ hashes both verify cleanly
const h1k = ctx.hashPin_('202600099', '482910');
const h3k = ctx.hashPin_('202600099', '482910', { iterations: 3000 });
assert.ok(h1k.startsWith('v3:1000$'));
assert.strictEqual(ctx.verifyPinHash_('202600099', '482910', h1k), true);
assert.strictEqual(ctx.verifyPinHash_('202600099', '482910', h3k), true);

console.log('slice27-batch1-perf-and-observability.test.js: ALL PASS');
