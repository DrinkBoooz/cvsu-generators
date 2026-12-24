/**
 * tests/slice21-alias-sync.test.js
 * Regression suite for v2.7.4 canonical alias preservation and repair:
 * - Re-importing grades (both full import and gradesOnly) preserves Student Registry's
 *   canonical Alias Code in Grade Records and Public Showcase instead of overwriting it
 *   with a newly generated browser alias.
 * - Importing a brand-new student writes their alias consistently to both tabs.
 * - syncGradeRecordAliases_() and applyAllSystemUpgrades() repair pre-existing drifted
 *   aliases in Grade Records Col B and refresh Public Showcase.
 */
'use strict';
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..', '..');

function makeSheet(name) {
  const sh = {
    _name: name,
    _data: [],
    getName: () => name,
    getLastRow: () => sh._data.length,
    getLastColumn: () => sh._data.reduce((m, r) => Math.max(m, r.length), 0),
    getMaxRows: () => 2000,
    getSheetId: () => 101,
    getFilter: () => null,
    getBandings: () => [],
    setFrozenRows: () => {},
    setTabColor: () => {},
    setColumnWidth: () => {},
    setRowHeight: () => {},
    setConditionalFormatRules: () => {},
    appendRow: (row) => { sh._data.push(row.slice()); },
    deleteRow: (idx) => { sh._data.splice(idx - 1, 1); },
    getRange: (r, c, numR, numC) => {
      if (typeof r === 'string') {
        return {
          setDataValidation: () => {},
          setFontWeight: () => {},
          setBackground: () => {},
          setFontColor: () => {},
          setValues: () => {},
          setValue: () => {},
          setFormula: () => {},
          setNumberFormat: () => {},
          setHorizontalAlignment: () => {},
          setVerticalAlignment: () => {},
          setWrap: () => {},
          setFontSize: () => {},
          setBorder: () => {},
          merge: () => {},
          clearContent: () => {},
          clearFormat: () => {}
        };
      }
      const nr = numR || 1;
      const nc = numC || 1;
      return {
        getValues: () => {
          const out = [];
          for (let i = 0; i < nr; i++) {
            const row = sh._data[r - 1 + i] || [];
            const slice = [];
            for (let j = 0; j < nc; j++) slice.push(row[c - 1 + j] !== undefined ? row[c - 1 + j] : '');
            out.push(slice);
          }
          return out;
        },
        setValues: (vals) => {
          for (let i = 0; i < vals.length; i++) {
            const rowIdx = r - 1 + i;
            while (sh._data.length <= rowIdx) sh._data.push([]);
            for (let j = 0; j < vals[i].length; j++) {
              sh._data[rowIdx][c - 1 + j] = vals[i][j];
            }
          }
        },
        setValue: (val) => {
          const rowIdx = r - 1;
          while (sh._data.length <= rowIdx) sh._data.push([]);
          sh._data[rowIdx][c - 1] = val;
        },
        clearContent: () => {
          for (let i = 0; i < nr; i++) {
            const rowIdx = r - 1 + i;
            if (!sh._data[rowIdx]) continue;
            for (let j = 0; j < nc; j++) sh._data[rowIdx][c - 1 + j] = '';
          }
          while (sh._data.length && sh._data[sh._data.length - 1].every((v) => v === '' || v === undefined)) {
            sh._data.pop();
          }
        },
        setFontWeight: () => {},
        setBackground: () => {},
        setFontColor: () => {},
        setNumberFormat: () => {},
        setHorizontalAlignment: () => {},
        setVerticalAlignment: () => {},
        setWrap: () => {},
        setFontSize: () => {},
        setBorder: () => {},
        setDataValidation: () => {},
        setNote: () => {},
        merge: () => {},
        clearFormat: () => {},
        createFilter: () => {},
        applyRowBanding: () => ({ setHeaderRowColor: () => {}, setFirstRowColor: () => {}, setSecondRowColor: () => {} })
      };
    }
  };
  return sh;
}

function makeWorkbook() {
  const sheets = {};
  const wb = {
    _sheets: sheets,
    getSheetByName: (name) => sheets[name] || null,
    insertSheet: (name) => {
      const sh = makeSheet(name);
      sheets[name] = sh;
      return sh;
    },
    getSheets: () => Object.values(sheets),
    setActiveSheet: () => {},
    moveActiveSheet: () => {},
    getUrl: () => 'https://docs.google.com/spreadsheets/d/TEST/edit',
    toast: () => {}
  };
  return wb;
}

function loadGasContext() {
  const props = { HMAC_SECRET: 'test-secret-0123456789' };
  const sandbox = {
    console,
    Date,
    Math,
    JSON,
    Object,
    Array,
    String,
    Number,
    Boolean,
    RegExp,
    Error,
    Set,
    Map,
    parseInt,
    parseFloat,
    isNaN,
    isFinite,
    Utilities: {
      DigestAlgorithm: { SHA_256: 'SHA_256' },
      Charset: { UTF_8: 'UTF_8' },
      computeDigest: (_alg, input) => Array.from(crypto.createHash('sha256').update(String(input), 'utf8').digest()),
      computeHmacSha256Signature: (input, key) =>
        Array.from(crypto.createHmac('sha256', String(key)).update(String(input), 'utf8').digest()),
      formatDate: (d) => new Date(d).toISOString().slice(0, 10),
      getUuid: () => crypto.randomUUID(),
      base64EncodeWebSafe: (bytes) => Buffer.from(bytes).toString('base64url'),
      base64DecodeWebSafe: (str) => Array.from(Buffer.from(String(str), 'base64url')),
      newBlob: (b) => ({ getBytes: () => b })
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => (k in props ? props[k] : null),
        setProperty: (k, v) => { props[k] = String(v); },
        deleteProperty: (k) => { delete props[k]; }
      })
    },
    LockService: {
      getScriptLock: () => ({
        waitLock: () => true,
        releaseLock: () => {}
      })
    },
    SpreadsheetApp: {
      BandingTheme: { LIGHT_GREY: 'LIGHT_GREY' },
      BorderStyle: { SOLID: 'SOLID', SOLID_MEDIUM: 'SOLID_MEDIUM' },
      newDataValidation: () => ({
        requireValueInList: () => ({
          setAllowInvalid: () => ({ build: () => ({}) })
        })
      }),
      newConditionalFormatRule: () => ({
        whenTextEqualTo: () => ({ setBackground: () => ({ setFontColor: () => ({ setRanges: () => ({ build: () => ({}) }) }) }) }),
        whenNumberBetween: () => ({ setBackground: () => ({ setFontColor: () => ({ setRanges: () => ({ build: () => ({}) }) }) }) }),
        whenNumberGreaterThan: () => ({ setBackground: () => ({ setFontColor: () => ({ setRanges: () => ({ build: () => ({}) }) }) }) })
      })
    }
  };
  vm.createContext(sandbox);
  const files = fs
    .readdirSync(path.join(ROOT, 'apps_script', 'grades'))
    .filter((f) => /^\d{2}_[A-Za-z0-9_]+\.js$/.test(f))
    .sort();
  for (const f of files) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, 'apps_script', 'grades', f), 'utf8'), sandbox, { filename: f });
  }
  return sandbox;
}

const ctx = loadGasContext();
const wb = makeWorkbook();
ctx.applyAllSystemUpgrades(wb);

// 1. Initial import of synthetic student 202600101 -> ST-ORIG1
const res1 = ctx.handleAdminImportBatch_(wb, {
  students: [
    { studentNumber: '202600101', aliasCode: 'ST-ORIG1', section: 'CS4-5', status: 'UNCLAIMED' }
  ],
  grades: [
    {
      studentNumber: '202600101',
      aliasCode: 'ST-ORIG1',
      section: 'CS4-5',
      courseCode: 'COSC 111',
      lecture: 60,
      laboratory: 90,
      midterm: 17,
      finals: 3,
      finalGrade: 72,
      transmuted: '3.00',
      remarks: 'Passing'
    }
  ]
});
assert.strictEqual(res1.ok, true, 'Initial import should succeed');
assert.strictEqual(res1.studentsAdded, 1);
assert.strictEqual(res1.gradesAdded, 1);

const gradeSheet = wb.getSheetByName('Grade Records');
assert.strictEqual(gradeSheet._data[1][1], 'ST-ORIG1', 'Initial Grade Records alias should be ST-ORIG1');

// 2. Re-import with a freshly generated browser alias (ST-DRFT2) + a brand-new student (202600102 -> ST-NEW02)
const res2 = ctx.handleAdminImportBatch_(wb, {
  students: [
    { studentNumber: '202600101', aliasCode: 'ST-DRFT2', section: 'CS4-5', status: 'UNCLAIMED' },
    { studentNumber: '202600102', aliasCode: 'ST-NEW02', section: 'CS4-5', status: 'UNCLAIMED' }
  ],
  grades: [
    {
      studentNumber: '202600101',
      aliasCode: 'ST-DRFT2',
      section: 'CS4-5',
      courseCode: 'COSC 111',
      lecture: 61.07,
      laboratory: 93.88,
      midterm: 17.67,
      finals: 2.8,
      finalGrade: 74.19,
      transmuted: '2.75',
      remarks: 'Passing'
    },
    {
      studentNumber: '202600102',
      aliasCode: 'ST-NEW02',
      section: 'CS4-5',
      courseCode: 'COSC 111',
      lecture: 80,
      laboratory: 90,
      midterm: 18,
      finals: 16,
      finalGrade: 84,
      transmuted: '2.25',
      remarks: 'Passing'
    }
  ]
});
assert.strictEqual(res2.ok, true, 'Re-import should succeed');
assert.strictEqual(res2.studentsAdded, 1, 'Only new student 202600102 should be added');
assert.strictEqual(res2.gradesUpdated, 1, 'Existing student grade should be updated');
assert.strictEqual(res2.gradesAdded, 1, 'New student grade should be added');
assert.strictEqual(gradeSheet._data[1][1], 'ST-ORIG1', 'Re-import MUST preserve canonical Student Registry alias ST-ORIG1');
assert.strictEqual(gradeSheet._data[1][8], 74.19, 'Updated average should be saved');
assert.strictEqual(gradeSheet._data[2][1], 'ST-NEW02', 'New student should receive its new alias ST-NEW02');

// 3. Re-import in gradesOnly mode with another fresh browser alias (ST-DRFT3)
const res3 = ctx.handleAdminImportBatch_(wb, {
  gradesOnly: true,
  grades: [
    {
      studentNumber: '202600101',
      aliasCode: 'ST-DRFT3',
      section: 'CS4-5',
      courseCode: 'COSC 111',
      lecture: 62,
      laboratory: 94,
      midterm: 17.67,
      finals: 3.5,
      finalGrade: 74.8,
      transmuted: '2.75',
      remarks: 'Passing'
    }
  ]
});
assert.strictEqual(res3.ok, true, 'gradesOnly re-import should succeed');
assert.strictEqual(gradeSheet._data[1][1], 'ST-ORIG1', 'gradesOnly re-import MUST still preserve ST-ORIG1');

// 4. Simulate pre-existing drifted aliases in Grade Records Col B and verify syncGradeRecordAliases_() repairs them
gradeSheet._data[1][1] = 'ST-WRONG1';
gradeSheet._data[2][1] = 'ST-WRONG2';
const syncRes = ctx.syncGradeRecordAliases_(wb);
assert.strictEqual(syncRes.ok, true);
assert.strictEqual(syncRes.repairedCount, 2, 'Should repair both drifted Grade Records aliases');
assert.strictEqual(gradeSheet._data[1][1], 'ST-ORIG1', 'Row 1 repaired to ST-ORIG1');
assert.strictEqual(gradeSheet._data[2][1], 'ST-NEW02', 'Row 2 repaired to ST-NEW02');

// 5. Verify idempotency (second run repairs 0 rows) and applyAllSystemUpgrades() integration
const syncRes2 = ctx.syncGradeRecordAliases_(wb);
assert.strictEqual(syncRes2.repairedCount, 0, 'Second run should be a no-op');

gradeSheet._data[1][1] = 'ST-DRIFTED-AGAIN';
const upgradeRes = ctx.applyAllSystemUpgrades(wb);
assert.strictEqual(upgradeRes.ok, true, 'applyAllSystemUpgrades should pass all steps');
assert.strictEqual(gradeSheet._data[1][1], 'ST-ORIG1', 'applyAllSystemUpgrades should auto-repair Grade Records alias');
const pubSheet = wb.getSheetByName('Public Showcase');
assert.strictEqual(pubSheet._data[1][0], 'ST-ORIG1', 'Public Showcase should immediately reflect repaired canonical alias');

console.log('PASS: slice21-alias-sync.test.js (all 5 canonical alias preservation & repair checks passed)');
