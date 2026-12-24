'use strict';

const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..', '..');

// Minimal valid 1x1 transparent PNG (67 bytes)
const VALID_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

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
  const driveFiles = [];

  const mockFolder = {
    createFile(blob) {
      const id = 'DRV_FILE_' + (driveFiles.length + 1);
      driveFiles.push({ id, name: blob._name, mime: blob._mime, size: blob._bytes.length });
      return { getId: () => id };
    }
  };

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
      newBlob: (bytes, mime, name) => ({
        _bytes: bytes,
        _mime: mime,
        _name: name,
        getDataAsString: () => Buffer.from(bytes).toString('utf8')
      })
    },
    _driveFiles: driveFiles
  });

  const files = fs.readdirSync(path.join(ROOT, 'apps_script', 'grades')).filter((f) => /^\d{2}_[A-Za-z0-9_]+\.js$/.test(f)).sort();
  for (const file of files) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, 'apps_script', 'grades', file), 'utf8'), context, { filename: file });
  }
  return context;
}

(function runSlice2Tests() {
  const ss = createMockSpreadsheet();
  const ctx = createGasContext(ss);
  ctx.applyAllSystemUpgrades(ss);

  const pinHash = ctx.hashPin_('202600002', '9876');
  ss.getSheetByName('Student Registry').appendRow([
    '202600002', 'ANON-002', 'CS1-4', 'anon002@example.invalid', pinHash, '', '', 'ACTIVE'
  ]);
  ss.getSheetByName('Grade Records').appendRow([
    '202600002', 'ANON-002', 'CS1-4', 'DCIT 21', 90, 91, 90, 92, 91, '1.50', 'PASSED', '2026-12-12'
  ]);

  const login = ctx.doPost({
    postData: { contents: JSON.stringify({ action: 'login', studentNumber: '202600002', pin: '9876' }) }
  });
  assert.strictEqual(login.ok, true);
  const token = login.token;

  // 1. Signing cells before uploading signature must fail
  const premature = ctx.doPost({
    postData: {
      contents: JSON.stringify({
        action: 'signCells',
        token,
        cells: [{ docType: 'SYLLABUS_ACCEPTANCE', cellKey: 'SIGNATURE' }]
      })
    }
  });
  assert.strictEqual(premature.ok, false);

  // 2. Reject non-PNG payload
  const badPng = ctx.doPost({
    postData: {
      contents: JSON.stringify({
        action: 'uploadSignature',
        token,
        signatureBase64: Buffer.from('NOT_A_PNG_FILE_AT_ALL_12345678901234567890').toString('base64')
      })
    }
  });
  assert.strictEqual(badPng.ok, false);

  // 3. Accept valid PNG signature & persist to Drive
  const upOk = ctx.doPost({
    postData: {
      contents: JSON.stringify({
        action: 'uploadSignature',
        token,
        signatureBase64: 'data:image/png;base64,' + VALID_PNG_BASE64
      })
    }
  });
  assert.strictEqual(upOk.ok, true);
  assert.strictEqual(upOk.student.hasSignature, true);
  assert.strictEqual(ctx._driveFiles.length, 1);

  // 4. Reject invalid docType/cellKey
  const badCell = ctx.doPost({
    postData: {
      contents: JSON.stringify({
        action: 'signCells',
        token,
        cells: [{ docType: 'FAKE_FORM', cellKey: 'SIGNATURE' }]
      })
    }
  });
  assert.strictEqual(badCell.ok, false);

  // 5. Sign CEIT form + Attendance week cells idempotently
  const cellsToSign = [
    { docType: 'SYLLABUS_ACCEPTANCE', cellKey: 'SIGNATURE' },
    { docType: 'ATTENDANCE_AUGUST', cellKey: 'WEEK 1' },
    { docType: 'ATTENDANCE_AUGUST', cellKey: 'WEEK 2' }
  ];
  const sign1 = ctx.doPost({
    postData: { contents: JSON.stringify({ action: 'signCells', token, cells: cellsToSign }) }
  });
  assert.strictEqual(sign1.ok, true);
  assert.strictEqual(sign1.addedCount, 3);
  assert.ok(sign1.approvals['SYLLABUS_ACCEPTANCE::SIGNATURE']);
  assert.ok(sign1.approvals['ATTENDANCE_AUGUST::WEEK 1']);

  // Second identical submission is idempotent (addedCount === 0)
  const sign2 = ctx.doPost({
    postData: { contents: JSON.stringify({ action: 'signCells', token, cells: cellsToSign }) }
  });
  assert.strictEqual(sign2.ok, true);
  assert.strictEqual(sign2.addedCount, 0);

  // Public Showcase reflects signed cells count when fullAnonymized is enabled (without leaking PII)
  const setSh = ss.getSheetByName('Settings');
  for (let r = 0; r < setSh._data.length; r++) {
    if (setSh._data[r][0] === 'publicBoardMode') setSh._data[r][1] = 'fullAnonymized';
  }
  const pub = ctx.doGet({});
  assert.strictEqual(pub.summary.signedFormsTotal, 3);
  assert.strictEqual(JSON.stringify(pub).includes('DRV_FILE_1'), false, 'Drive file ID leaked in public payload!');

  console.log('PASS: tests/slice2-signatures.test.js (all Slice 2 PNG validation, Drive storage & idempotent cell signing checks passed)');
})();
