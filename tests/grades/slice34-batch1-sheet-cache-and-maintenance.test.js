/**
 * tests/slice34-batch1-sheet-cache-and-maintenance.test.js
 * Batch 1 Regression Suite:
 * - PERF-01: TextFinder single-row/targeted lookups & per-student STU_ME_V1 cache + write invalidation
 * - PERF-05: Single Feedback read on handleAdminLogin_ & ADMIN_OVERVIEW_V1 cache + invalidation
 * - DATA-01 / DATA-02: runScheduledMaintenance() Drive trash drain + Audit Log trim + idempotent trigger
 */
'use strict';
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..', '..');

function createMockSheetWithTextFinder(name, initialRows, counters) {
  const data = (initialRows || []).map((r) => r.slice());
  return {
    _name: name,
    _data: data,
    getName: () => name,
    getLastRow: () => data.length,
    getLastColumn: () => (data[0] ? data[0].length : 0),
    deleteRows: (startRow, howMany) => {
      data.splice(startRow - 1, howMany);
    },
    getRange: (row, col, numRows, numCols) => ({
      createTextFinder: (query) => {
        const q = String(query || '').trim().toUpperCase();
        const findMatches = () => {
          const hits = [];
          for (let r = 0; r < numRows; r++) {
            const rIdx = row + r;
            const src = data[rIdx - 1] || [];
            const val = String(src[col - 1] !== undefined ? src[col - 1] : '').trim().toUpperCase();
            if (val === q) hits.push({ getRow: () => rIdx });
          }
          return hits;
        };
        const api = {
          matchEntireCell: () => api,
          matchCase: () => api,
          findNext: () => {
            counters.textFinderCalls++;
            const hits = findMatches();
            return hits.length ? hits[0] : null;
          },
          findAll: () => {
            counters.textFinderCalls++;
            return findMatches();
          }
        };
        return api;
      },
      getValues: () => {
        if (row >= 2) counters.readsBySheet[name] = (counters.readsBySheet[name] || 0) + 1;
        if (numRows > 10) counters.fullScansBySheet[name] = (counters.fullScansBySheet[name] || 0) + 1;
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
  const props = {
    SHOWCASE_HMAC_SECRET: 'master-secret-batch1-test-0123456789abcdef',
    SIGNATURE_FOLDER_ID: 'FOLDER_B1'
  };
  const cacheMap = new Map();
  const counters = { textFinderCalls: 0, readsBySheet: {}, fullScansBySheet: {}, trashedIds: [], triggersCreated: 0 };
  const installedTriggers = [];

  const regRows = [
    ['Student Number', 'Alias Code', 'Section', 'Email', 'PIN Hash', 'Signature File ID', 'Signature Updated At', 'Status', 'Verify Hash']
  ];
  const gradeRows = [
    ['Student Number', 'Alias Code', 'Section', 'Course Code', 'Lec', 'Lab', 'Midterm', 'Finals', 'Final Grade', 'Transmuted', 'Remarks', 'Updated At', 'Breakdown JSON']
  ];
  for (let i = 1; i <= 25; i++) {
    const sn = '202600' + String(100 + i);
    regRows.push([sn, 'ST-B1' + i, 'CS4-1', 's' + i + '@cvsu.edu.ph', '', 'FILE_' + i, '2026-01-01', 'ACTIVE', '']);
    gradeRows.push([sn, 'ST-B1' + i, 'CS4-1', 'COSC 101', 90, 90, 90, 90, 90, '1.50', 'PASSED', '2026-01-01', '']);
  }

  const appRows = [
    ['Approval ID', 'Timestamp', 'Student Number', 'Section', 'Doc Type', 'Cell Key', 'Signature File ID', 'Status', 'Stamped At'],
    ['APR-1', '2026-01-01', '202600110', 'CS4-1', 'CEIT_FORMS', 'Registration', 'FILE_10', 'APPROVED', '']
  ];
  const fbRows = [
    ['Timestamp', 'Category', 'Rating', 'Message', 'Sender', 'Section', 'Status'],
    ['2026-01-01', 'Other', 5, 'Great portal!', 'ST-B110', 'CS4-1', 'NEW'],
    ['2026-01-02', 'Other', 4, 'Nice work!', 'ST-B111', 'CS4-1', 'REVIEWED']
  ];

  const sheets = {
    'Settings': createMockSheetWithTextFinder('Settings', [
      ['Key', 'Value'],
      ['Course Title', 'CS 101'],
      ['Term Label', '1st Sem 2026'],
      ['PIN Lockout Max Attempts', '5'],
      ['PIN Lockout Seconds', '600'],
      ['Session TTL Minutes', '45'],
      ['Admin Session TTL Minutes', '60'],
      ['Require Signature Before Grades', 'FALSE']
    ], counters),
    'Student Registry': createMockSheetWithTextFinder('Student Registry', regRows, counters),
    'Grade Records': createMockSheetWithTextFinder('Grade Records', gradeRows, counters),
    'Signature Approvals': createMockSheetWithTextFinder('Signature Approvals', appRows, counters),
    'Attendance Schedule': createMockSheetWithTextFinder('Attendance Schedule', [['Section', 'Doc Type', 'Month', 'Week', 'Col Index', 'Date Label', 'Status', 'Updated At']], counters),
    'Feedback': createMockSheetWithTextFinder('Feedback', fbRows, counters),
    'Audit Log': createMockSheetWithTextFinder('Audit Log', [['Timestamp', 'Actor', 'Action', 'Status', 'Detail']], counters)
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
    _installedTriggers: installedTriggers,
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
        hasLock: () => false,
        waitLock: () => true,
        tryLock: () => true,
        releaseLock: () => {}
      })
    },
    DriveApp: {
      getFileById: (id) => ({
        getMimeType: () => 'image/png',
        getParents: () => {
          let i = 0;
          return { hasNext: () => i < 1, next: () => { i++; return { getId: () => 'FOLDER_B1' }; } };
        },
        setTrashed: (flag) => { if (flag) counters.trashedIds.push(id); }
      })
    },
    ScriptApp: {
      getProjectTriggers: () => installedTriggers.slice(),
      newTrigger: (fnName) => ({
        timeBased: () => ({
          everyDays: () => ({
            atHour: () => ({
              create: () => {
                counters.triggersCreated++;
                installedTriggers.push({ getHandlerFunction: () => fnName });
              }
            })
          })
        })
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

// 1. PERF-01: TextFinder targeted lookups avoid full-sheet scans
const stuRow = ctx.findStudentRegistryRow_(ctx._wb, '202600110');
assert.ok(stuRow && stuRow.aliasCode === 'ST-B110', 'TextFinder must locate student row');
assert.ok(ctx._counters.textFinderCalls >= 1, 'findStudentRegistryRow_ must use TextFinder');
assert.strictEqual(ctx._counters.fullScansBySheet['Student Registry'] || 0, 0, 'Must not full-scan Student Registry when TextFinder is available');

const me1 = ctx.getStudentPrivatePayload_(ctx._wb, '202600110');
assert.strictEqual(me1.ok, true);
assert.strictEqual(me1.grades.length, 1);
assert.strictEqual(ctx._counters.fullScansBySheet['Grade Records'] || 0, 0, 'Must not full-scan Grade Records when TextFinder is available');

// Second call hits STU_ME_V1 cache with 0 additional sheet reads
const regReadsBefore = ctx._counters.readsBySheet['Student Registry'] || 0;
const grReadsBefore = ctx._counters.readsBySheet['Grade Records'] || 0;
const me2 = ctx.getStudentPrivatePayload_(ctx._wb, '202600110');
assert.strictEqual(me2.ok, true);
assert.strictEqual(ctx._counters.readsBySheet['Student Registry'] || 0, regReadsBefore, 'Cached me must skip Student Registry read');
assert.strictEqual(ctx._counters.readsBySheet['Grade Records'] || 0, grReadsBefore, 'Cached me must skip Grade Records read');

// Targeted cache invalidation reflects updated grade immediately
ctx._sheets['Grade Records']._data[10][9] = '1.25';
ctx.invalidateStudentMeCache_('202600110');
const me3 = ctx.getStudentPrivatePayload_(ctx._wb, '202600110');
assert.strictEqual(me3.grades[0].transmuted, '1.25', 'Invalidated me cache must reflect fresh grade');

// 2. PERF-05: handleAdminLogin_ reads Feedback at most once and reuses overview.unreadFeedback
assert.strictEqual(ctx.setAdminPasscode_('Batch1AdminPass!'), true);
ctx._counters.readsBySheet['Feedback'] = 0;
const admLogin = ctx.handleAdminLogin_(ctx._wb, { passcode: 'Batch1AdminPass!' });
assert.strictEqual(admLogin.ok, true);
assert.strictEqual(admLogin.unreadFeedback, 1, 'adminLogin must report unreadFeedback=1 from overview');
assert.strictEqual(ctx._counters.readsBySheet['Feedback'], 1, 'adminLogin must read Feedback only once (no duplicate handleAdminListFeedback_)');

// Second getAdminOverviewData_ hits ADMIN_OVERVIEW_V1 cache with 0 Feedback reads
const ov2 = ctx.getAdminOverviewData_(ctx._wb);
assert.strictEqual(ov2.unreadFeedback, 1);
assert.strictEqual(ctx._counters.readsBySheet['Feedback'], 1, 'Cached adminOverview must skip Feedback read');

// Invalidation refreshes overview
ctx.invalidateAdminOverviewCache_();
const ov3 = ctx.getAdminOverviewData_(ctx._wb);
assert.strictEqual(ov3.ok, true);
assert.strictEqual(ctx._counters.readsBySheet['Feedback'], 2, 'Invalidated adminOverview must re-read Feedback');

// 3. DATA-01 & DATA-02: runScheduledMaintenance drains orphan Drive trash & trims oversized Audit Log
ctx.enqueueOrphanDriveTrashIds_(['ORPHAN_1', 'ORPHAN_2']);
for (let k = 0; k < 2505; k++) {
  ctx._sheets['Audit Log']._data.push(['2026-01-01', 'SYSTEM', 'PING', 'OK', 'row ' + k]);
}
const maintRes = ctx.runScheduledMaintenance(ctx._wb);
assert.strictEqual(maintRes.ok, true);
assert.strictEqual(maintRes.trashed, 2, 'Scheduled maintenance must drain queued Drive trash');
assert.strictEqual(maintRes.remaining, 0);
assert.ok(maintRes.trimmedCount >= 500, 'Scheduled maintenance must trim oversized Audit Log');
assert.deepStrictEqual(ctx._counters.trashedIds, ['ORPHAN_1', 'ORPHAN_2']);

// Idempotent trigger installation
const t1 = ctx.ensureMaintenanceTrigger_();
const t2 = ctx.ensureMaintenanceTrigger_();
assert.strictEqual(t1.installed, true, 'First ensureMaintenanceTrigger_ must install daily trigger');
assert.strictEqual(t2.existing, true, 'Second ensureMaintenanceTrigger_ must be idempotent');
assert.strictEqual(ctx._counters.triggersCreated, 1, 'Must never create duplicate maintenance triggers');

console.log('PASS: slice34-batch1-sheet-cache-and-maintenance.test.js (all Batch 1 perf & maintenance checks passed)');
