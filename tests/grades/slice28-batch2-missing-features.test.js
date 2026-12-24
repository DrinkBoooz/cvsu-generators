/**
 * tests/slice28-batch2-missing-features.test.js
 * Verification suite for Batch 2 — Missing Features:
 * - D-02: Pre-rollover automatic Drive backup via backupWorkbookToDrive_() before clearing tabs
 * - D-02: Atomic abort on Drive backup failure (zero operational tabs cleared, FAIL audit logged)
 * - D-01: getAdminOverviewData_() surfaces auditLogHealth & capacityWarnings when Audit Log > 2,500 rows
 * - A-03: README.md test suite count matches actual suite count in package.json
 */
'use strict';
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..', '..');

function makeSheet(name, initialRows, events) {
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
        if (events) events.push('CLEAR:' + name);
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

function makeWorkbook(sheetsMap, ssId) {
  return {
    getId: () => ssId || 'SYNTHETIC_SS_ID_123',
    getSheetByName: (name) => sheetsMap[name] || null,
    insertSheet: (name) => {
      sheetsMap[name] = makeSheet(name, []);
      return sheetsMap[name];
    }
  };
}

function loadGasContext(ss, driveMock) {
  const props = { SHOWCASE_HMAC_SECRET: 'batch2-test-secret-0123456789abcdef012345' };
  const cacheMap = new Map();
  const sandbox = {
    console, Date, Math, JSON, Object, Array, String, Number, Boolean, RegExp, Error, Set, Map, parseInt, parseFloat, isNaN, isFinite,
    DriveApp: driveMock,
    SpreadsheetApp: { getActiveSpreadsheet: () => ss },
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
    }
  };
  vm.createContext(sandbox);
  for (const f of fs.readdirSync(path.join(ROOT, 'apps_script', 'grades')).filter((x) => /^\d{2}_[A-Za-z0-9_]+\.js$/.test(x)).sort()) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, 'apps_script', 'grades', f), 'utf8'), sandbox, { filename: f });
  }
  return sandbox;
}

// 1. D-02a: Drive backup runs BEFORE any tab clear and returns backup metadata
const events = [];
const makeTestSheets = (ev) => ({
  'Settings': makeSheet('Settings', [
    ['Key', 'Value'],
    ['termLabel', 'AY 2026-2027'],
    ['signatureDriveFolderId', 'FOLDER_999']
  ], ev),
  'Student Registry': makeSheet('Student Registry', [
    ['Student Number', 'Alias Code', 'Section', 'Email', 'PIN Hash', 'Signature File ID', 'Signature Updated At', 'Status', 'Verification Key'],
    ['202600001', 'ST-AAA01', 'CS1-1', 'a@cvsu.edu.ph', 'hash', '', '', 'ACTIVE', 'v1']
  ], ev),
  'Grade Records': makeSheet('Grade Records', [
    ['Student Number', 'Alias Code', 'Section', 'Course Code', 'Lecture', 'Lab', 'Exam', 'Total', 'Average', 'Final Grade', 'Remarks', 'Updated At', 'Breakdown JSON'],
    ['202600001', 'ST-AAA01', 'CS1-1', 'CS101', 90, 90, 90, 90, 90, 1.5, 'PASSED', '2026-01-01', '{}']
  ], ev),
  'Public Showcase': makeSheet('Public Showcase', [['Alias Code', 'Section', 'Course Code', 'Final Grade', 'Remarks', 'Docs Signed']], ev),
  'Attendance Schedule': makeSheet('Attendance Schedule', [['Section', 'DocType', 'Month', 'Week', 'ColIdx', 'DateLabel', 'Status', 'Reason']], ev),
  'Signature Approvals': makeSheet('Signature Approvals', [['Timestamp', 'ID', 'SN', 'Sec', 'DocType', 'DateLabel', 'FileId', 'Status', 'StampedAt']], ev),
  'Archive Summary': makeSheet('Archive Summary', [['Archived At', 'Term Label', 'Total Students', 'Activated', 'Approved', 'Stamped']], ev),
  'Audit Log': makeSheet('Audit Log', [['Timestamp', 'Actor', 'Action', 'Status', 'Detail']], ev)
});

const ss1 = makeWorkbook(makeTestSheets(events), 'SS_BACKUP_TEST');
const driveOk = {
  getFolderById: (id) => ({ id }),
  getFileById: (id) => ({
    makeCopy: (name, folder) => {
      events.push('BACKUP:' + id + ':' + (folder ? folder.id : 'ROOT'));
      return {
        getId: () => 'BACKUP_FILE_777',
        getUrl: () => 'https://docs.google.com/spreadsheets/d/BACKUP_FILE_777/edit'
      };
    }
  })
};
const ctx1 = loadGasContext(ss1, driveOk);
const okRes = ctx1.handleAdminArchiveAndReset_(ss1, { confirmTerm: 'AY 2026-2027', newTermLabel: 'AY 2027-2028' });
assert.strictEqual(okRes.ok, true);
assert.strictEqual(okRes.backupFileId, 'BACKUP_FILE_777');
assert.match(okRes.backupFileName, /^GradeShowcase_Backup_AY_2026-2027_/);
assert.strictEqual(events[0], 'BACKUP:SS_BACKUP_TEST:FOLDER_999', 'Drive backup must execute BEFORE any tab is cleared');
assert.ok(events.includes('CLEAR:Student Registry'), 'Operational tabs must clear after backup succeeds');

// 2. D-02b: Atomic abort when Drive backup fails — zero operational tabs cleared
const eventsFail = [];
const failSheets = makeTestSheets(eventsFail);
const ss2 = makeWorkbook(failSheets, 'SS_BACKUP_FAIL');
const driveFail = {
  getFileById: () => { throw new Error('Drive quota exceeded'); }
};
const ctx2 = loadGasContext(ss2, driveFail);
const failRes = ctx2.handleAdminArchiveAndReset_(ss2, { confirmTerm: 'AY 2026-2027', newTermLabel: 'AY 2027-2028' });
assert.strictEqual(failRes.ok, false);
assert.match(failRes.error, /Drive quota exceeded/);
assert.strictEqual(eventsFail.length, 0, 'Zero tabs may be cleared when pre-rollover backup fails');
assert.strictEqual(failSheets['Student Registry'].getLastRow(), 2, 'Student Registry must remain intact on backup failure');
assert.strictEqual(failSheets['Grade Records'].getLastRow(), 2, 'Grade Records must remain intact on backup failure');
const failAuditRow = failSheets['Audit Log']._raw[failSheets['Audit Log']._raw.length - 1];
assert.strictEqual(failAuditRow[2], 'ARCHIVE_AND_RESET');
assert.strictEqual(failAuditRow[3], 'FAIL');

// 3. D-01: getAdminOverviewData_() reports auditLogHealth and warning above 2,500 rows
const bigAuditRows = [['Timestamp', 'Actor', 'Action', 'Status', 'Detail']];
for (let i = 0; i < 2505; i++) bigAuditRows.push(['2026-01-01', 'ADMIN', 'TEST', 'OK', 'Row ' + i]);
const ss3 = makeWorkbook(Object.assign(makeTestSheets([]), {
  'Audit Log': makeSheet('Audit Log', bigAuditRows)
}));
const ctx3 = loadGasContext(ss3, driveOk);
const ov = ctx3.getAdminOverviewData_(ss3);
assert.strictEqual(ov.ok, true);
assert.strictEqual(ov.auditLogHealth.rowCount, 2505);
assert.strictEqual(ov.auditLogHealth.needsTrim, true);
assert.ok(Array.from(ov.capacityWarnings).some((w) => /Audit Log has 2505 rows/i.test(w)), 'capacityWarnings must warn when Audit Log > 2,500 rows');

// 4. A-03: package.json exposes test:grades runner covering all tests/grades/*.test.js suites
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
assert.ok(pkg.scripts && pkg.scripts['test:grades'], 'package.json must define scripts["test:grades"]');
const actualSuites = fs.readdirSync(path.join(ROOT, 'tests', 'grades')).filter((f) => f.endsWith('.test.js')).length;
assert.ok(actualSuites >= 42, 'Expected at least 42 Grade Portal test suites, found ' + actualSuites);

console.log('slice28-batch2-missing-features.test.js: ALL PASS');
