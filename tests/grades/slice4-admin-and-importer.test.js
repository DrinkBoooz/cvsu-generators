'use strict';

const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..', '..');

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
  const context = vm.createContext({
    console, Date, Object, Array, Set, Map, JSON, String, Number, Boolean, RegExp, Error, Math, isNaN, parseInt, parseFloat,
    SpreadsheetApp: { getActiveSpreadsheet: () => ss },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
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
      newBlob: (bytes) => ({ getDataAsString: () => Buffer.from(bytes).toString('utf8') })
    }
  });
  const files = fs.readdirSync(path.join(ROOT, 'apps_script', 'grades')).filter((f) => /^\d{2}_[A-Za-z0-9_]+\.js$/.test(f)).sort();
  for (const file of files) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, 'apps_script', 'grades', file), 'utf8'), context, { filename: file });
  }
  return context;
}

(function runSlice4Tests() {
  const ss = createMockSpreadsheet();
  const ctx = createGasContext(ss);
  ctx.applyAllSystemUpgrades(ss);

  // 1. Seed synthetic test student + verify login works immediately
  const seed1 = ctx.seedSyntheticTestStudent(ss);
  assert.strictEqual(seed1.ok, true);
  assert.strictEqual(seed1.created, true);
  const seed2 = ctx.seedSyntheticTestStudent(ss);
  assert.strictEqual(seed2.created, false, 'Second seed call must be idempotent');

  const loginRes = ctx.doPost({
    postData: { contents: JSON.stringify({ action: 'login', studentNumber: '202600001', pin: '123456' }) }
  });
  assert.strictEqual(loginRes.ok, true);
  assert.strictEqual(loginRes.student.aliasCode, 'ANON-001');

  // 2. Bulk-hash plaintext PINs in Student Registry (idempotent)
  ss.getSheetByName('Student Registry').appendRow([
    '202600003', 'ANON-003', 'CS1-4', '', '654321', '', '', 'ACTIVE'
  ]);
  const hash1 = ctx.hashPlaintextPinsInRegistry(ss);
  assert.strictEqual(hash1.ok, true);
  assert.strictEqual(hash1.hashedCount, 1);
  assert.strictEqual(hash1.skippedCount, 1);

  const hash2 = ctx.hashPlaintextPinsInRegistry(ss);
  assert.strictEqual(hash2.hashedCount, 0, 'Already-hashed 64-hex PINs must not be double-hashed');

  const loginHashed = ctx.doPost({
    postData: { contents: JSON.stringify({ action: 'login', studentNumber: '202600003', pin: '654321' }) }
  });
  assert.strictEqual(loginHashed.ok, true);

  // 3. Approvals JSON export includes APPROVED only
  ss.getSheetByName('Signature Approvals').appendRow([
    'APR-1', '2026-12-12T00:00:00Z', '202600001', 'CS1-4', 'SYLLABUS_ACCEPTANCE', 'SIGNATURE', 'DRV_99', 'APPROVED', ''
  ]);
  ss.getSheetByName('Signature Approvals').appendRow([
    'APR-2', '2026-12-12T00:00:00Z', '202600001', 'CS1-4', 'TOS_MIDTERM', 'SIGNATURE', 'DRV_99', 'STAMPED', '2026-12-12'
  ]);
  const exp = ctx.buildApprovalsExportPayload_(ss);
  assert.strictEqual(exp.length, 1);
  assert.strictEqual(exp[0].docType, 'SYLLABUS_ACCEPTANCE');

  console.log('PASS: tests/slice4-admin-and-importer.test.js (all Slice 4 admin helpers & export checks passed)');
})();
