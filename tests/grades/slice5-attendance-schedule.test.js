'use strict';

const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { readZipEntries, writeZipEntries, stampSignaturesIntoDocxBuffer } = require('../../scripts/grades/docx-ooxml-lib');

const ROOT = path.resolve(__dirname, '..', '..');
const VALID_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const SYNTHETIC_PNG = Buffer.from(VALID_PNG_BASE64, 'base64');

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
          },
          clearContent() {
            for (let r = 0; r < numRows; r++) {
              const idx = row - 1 + r;
              if (data[idx]) {
                for (let c = 0; c < numCols; c++) data[idx][col - 1 + c] = '';
              }
            }
          }
        };
      }
    };
  }
  return {
    _sheets: sheets,
    getSheetByName(name) { return sheets[name] || null; },
    insertSheet(name) { sheets[name] = makeSheet(name); return sheets[name]; },
    toast() {}
  };
}

function createGasContext(ss) {
  const propsStore = {};
  const cacheStore = {};
  const mockFolder = { createFile: () => ({ getId: () => 'DRV_SIG_1' }) };
  const context = vm.createContext({
    console, Date, Object, Array, Set, Map, JSON, String, Number, Boolean, RegExp, Error, Math, isNaN, parseInt, parseFloat,
    SpreadsheetApp: { getActiveSpreadsheet: () => ss },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    DriveApp: {
      getFolderById: () => mockFolder,
      getFoldersByName: () => ({ hasNext: () => true, next: () => mockFolder }),
      createFolder: () => mockFolder
    },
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
      getUuid: () => crypto.randomUUID(),
      computeHmacSha256Signature: (msg, secret) => {
        const buf = crypto.createHmac('sha256', String(secret)).update(String(msg)).digest();
        return Array.from(buf).map((b) => (b > 127 ? b - 256 : b));
      },
      base64EncodeWebSafe: (s) => Buffer.from(String(s), 'utf8').toString('base64url'),
      base64DecodeWebSafe: (s) => Array.from(Buffer.from(String(s), 'base64url')),
      base64Decode: (s) => Array.from(Buffer.from(String(s), 'base64')).map((b) => (b > 127 ? b - 256 : b)),
      newBlob: (bytes) => ({ getDataAsString: () => Buffer.from(bytes).toString('utf8') })
    }
  });
  const files = fs.readdirSync(path.join(ROOT, 'apps_script', 'grades')).filter((f) => /^\d{2}_[A-Za-z0-9_]+\.js$/.test(f)).sort();
  for (const file of files) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, 'apps_script', 'grades', file), 'utf8'), context, { filename: file });
  }
  return context;
}

function buildTwoSubColDocx() {
  const entries = new Map();
  entries.set(
    '[Content_Types].xml',
    Buffer.from(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '</Types>',
      'utf8'
    )
  );
  entries.set(
    'word/_rels/document.xml.rels',
    Buffer.from(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>',
      'utf8'
    )
  );
  entries.set(
    'word/document.xml',
    Buffer.from(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' +
      '<w:tbl>' +
      '<w:tr><w:tc><w:p><w:r><w:t>NO.</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>NAME</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>STUDENT NUMBER</w:t></w:r></w:p></w:tc><w:tc><w:tcPr><w:gridSpan w:val="2"/></w:tcPr><w:p><w:r><w:t>WEEK 1</w:t></w:r></w:p></w:tc></w:tr>' +
      '<w:tr><w:tc><w:p></w:p></w:tc><w:tc><w:p></w:p></w:tc><w:tc><w:p></w:p></w:tc><w:tc><w:p><w:r><w:t>12</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>14</w:t></w:r></w:p></w:tc></w:tr>' +
      '<w:tr><w:tc><w:p><w:r><w:t>1</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>ANON-010</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>202600010</w:t></w:r></w:p></w:tc><w:tc><w:p></w:p></w:tc><w:tc><w:p></w:p></w:tc></w:tr>' +
      '</w:tbl></w:body></w:document>',
      'utf8'
    )
  );
  return writeZipEntries(entries);
}

(function runSlice5Tests() {
  const ss = createMockSpreadsheet();
  const ctx = createGasContext(ss);
  ctx.applyAllSystemUpgrades(ss);
  assert.ok(ss.getSheetByName('Attendance Schedule'), 'Attendance Schedule tab must be provisioned');

  // Seed Attendance Schedule for CS4-2 (one ACTIVE date, one NO CLASS holiday) + another section CS1-4
  const sched = ss.getSheetByName('Attendance Schedule');
  sched.appendRow(['CS4-2', 'ATTENDANCE_AUGUST', 'August', 'W1', '3', 'Aug 12', 'ACTIVE', '']);
  sched.appendRow(['CS4-2', 'ATTENDANCE_AUGUST', 'August', 'W1', '4', 'Aug 14', 'NO CLASS', 'Suspended']);
  sched.appendRow(['CS1-4', 'ATTENDANCE_AUGUST', 'August', 'W1', '3', 'Aug 10', 'ACTIVE', '']);

  const pinHash = ctx.hashPin_('202600010', '111111');
  ss.getSheetByName('Student Registry').appendRow([
    '202600010', 'ANON-010', 'CS4-2', '', pinHash, 'DRV_SIG_1', '2026-12-12', 'ACTIVE'
  ]);

  const login = ctx.doPost({
    postData: { contents: JSON.stringify({ action: 'login', studentNumber: '202600010', pin: '111111' }) }
  });
  assert.strictEqual(login.ok, true);

  const augDoc = login.catalog.find((d) => d.docType === 'ATTENDANCE_AUGUST');
  assert.ok(augDoc, 'CS4-2 should see active ATTENDANCE_AUGUST');
  assert.deepStrictEqual(Array.from(augDoc.cells), ['W1 · Aug 12 (C3)']);

  // Signing the NO CLASS date (C4) must be rejected server-side
  const blocked = ctx.doPost({
    postData: {
      contents: JSON.stringify({
        action: 'signCells',
        token: login.token,
        cells: [{ docType: 'ATTENDANCE_AUGUST', cellKey: 'W1 · Aug 14 (C4)' }]
      })
    }
  });
  assert.strictEqual(blocked.ok, false);

  // Signing the ACTIVE date (C3) must succeed
  const okSign = ctx.doPost({
    postData: {
      contents: JSON.stringify({
        action: 'signCells',
        token: login.token,
        cells: [{ docType: 'ATTENDANCE_AUGUST', cellKey: 'W1 · Aug 12 (C3)' }]
      })
    }
  });
  assert.strictEqual(okSign.ok, true);
  assert.strictEqual(okSign.addedCount, 1);

  // Stamp ONLY sub-column C3 (Aug 12) on a 2-sub-column docx, leaving C4 (Aug 14) untouched
  const stamped = stampSignaturesIntoDocxBuffer(buildTwoSubColDocx(), [
    { studentNumber: '202600010', cellKey: 'W1 · Aug 12 (C3)', pngBuffer: SYNTHETIC_PNG }
  ]);
  assert.strictEqual(stamped.stampedCount, 1);
  const outDoc = readZipEntries(stamped.buffer).get('word/document.xml').toString('utf8');
  const rows = Array.from(outDoc.matchAll(/<w:tr\b[\s\S]*?<\/w:tr>/g)).map((m) => m[0]);
  const studentCells = Array.from(rows[2].matchAll(/<w:tc\b[\s\S]*?<\/w:tc>/g)).map((m) => m[0]);
  assert.strictEqual(studentCells[3].includes('<w:drawing>'), true, 'C3 (Aug 12) should be stamped');
  assert.strictEqual(studentCells[4].includes('<w:drawing>'), false, 'C4 (Aug 14 NO CLASS) must stay blank');

  console.log('PASS: tests/slice5-attendance-schedule.test.js (all per-section Attendance Schedule & 2-sub-column stamping checks passed)');
})();
