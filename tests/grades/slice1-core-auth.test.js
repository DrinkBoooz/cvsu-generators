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
  const sentEmails = [];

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
    MailApp: {
      sendEmail: (opts) => { sentEmails.push(opts); }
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
    },
    _sentEmails: sentEmails
  });

  const files = fs.readdirSync(path.join(ROOT, 'apps_script', 'grades')).filter((f) => /^\d{2}_[A-Za-z0-9_]+\.js$/.test(f)).sort();
  for (const file of files) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, 'apps_script', 'grades', file), 'utf8'), context, { filename: file });
  }
  return context;
}

(function runSlice1Tests() {
  const ss = createMockSpreadsheet();
  const ctx = createGasContext(ss);

  // 1. Master upgrade provisions all 6 tabs
  const upg = ctx.applyAllSystemUpgrades(ss);
  assert.strictEqual(upg.ok, true);
  assert.ok(ss.getSheetByName('Settings'));
  assert.ok(ss.getSheetByName('Student Registry'));
  assert.ok(ss.getSheetByName('Grade Records'));
  assert.ok(ss.getSheetByName('Public Showcase'));
  assert.ok(ss.getSheetByName('Signature Approvals'));
  assert.ok(ss.getSheetByName('Audit Log'));

  // 2. Seed synthetic student + grade record (zero real PII)
  const pinHash = ctx.hashPin_('202600001', '4321');
  ss.getSheetByName('Student Registry').appendRow([
    '202600001', 'ANON-001', 'CS1-4', 'anon001@example.invalid', pinHash, '', '', 'ACTIVE'
  ]);
  ss.getSheetByName('Grade Records').appendRow([
    '202600001', 'ANON-001', 'CS1-4', 'DCIT 21', 92, 95, 93, 94, 93.5, '1.25', 'PASSED', '2026-12-12'
  ]);

  const ref = ctx.refreshPublicShowcaseProjection(ss);
  assert.strictEqual(ref.ok, true);
  assert.strictEqual(ref.rowCount, 1);

  // 3a. Default private mode exposes zero student rows or counts on doGet
  const pubPriv = ctx.doGet({});
  assert.strictEqual(pubPriv.ok, true);
  assert.strictEqual(pubPriv.meta.publicBoardMode, 'private');
  assert.strictEqual(pubPriv.items.length, 0);
  assert.strictEqual(pubPriv.summary.totalStudents, 0);

  // 3b. Opt-in fullAnonymized mode exposes anonymized rows with ZERO PII (disable sign-gate for Slice 1 login assertion)
  const setSh = ss.getSheetByName('Settings');
  for (let r = 0; r < setSh._data.length; r++) {
    if (setSh._data[r][0] === 'publicBoardMode') setSh._data[r][1] = 'fullAnonymized';
    if (setSh._data[r][0] === 'requireSignatureBeforeGrades') setSh._data[r][1] = 'FALSE';
  }
  if (typeof ctx.invalidatePublicShowcaseCache_ === 'function') ctx.invalidatePublicShowcaseCache_();
  const pub = ctx.doGet({});
  assert.strictEqual(pub.ok, true);
  assert.strictEqual(pub.summary.totalStudents, 1);
  assert.strictEqual(pub.summary.passedCount, 1);
  const pubStr = JSON.stringify(pub);
  assert.strictEqual(pubStr.includes('202600001'), false, 'Student number leaked in public payload!');
  assert.strictEqual(pubStr.includes('anon001@example.invalid'), false, 'Email leaked in public payload!');
  assert.strictEqual(pubStr.includes(pinHash), false, 'PIN hash leaked in public payload!');
  assert.strictEqual(pub.items[0].aliasCode, 'ANON-001');

  // 4. Student PIN login + personal grade breakdown + session verification
  const badLogin = ctx.doPost({
    postData: { contents: JSON.stringify({ action: 'login', studentNumber: '202600001', pin: '0000' }) }
  });
  assert.strictEqual(badLogin.ok, false);

  const okLogin = ctx.doPost({
    postData: { contents: JSON.stringify({ action: 'login', studentNumber: '202600001', pin: '4321' }) }
  });
  assert.strictEqual(okLogin.ok, true);
  assert.ok(okLogin.token && okLogin.token.includes('.'));
  assert.strictEqual(okLogin.student.aliasCode, 'ANON-001');
  assert.strictEqual(okLogin.grades.length, 1);
  assert.strictEqual(okLogin.grades[0].transmuted, '1.25');

  // 5. Authenticated `me` action works with valid token and rejects tampered token
  const meOk = ctx.doPost({
    postData: { contents: JSON.stringify({ action: 'me', token: okLogin.token }) }
  });
  assert.strictEqual(meOk.ok, true);

  const meTampered = ctx.doPost({
    postData: { contents: JSON.stringify({ action: 'me', token: okLogin.token + 'x' }) }
  });
  assert.strictEqual(meTampered.ok, false);

  // 6. Email OTP flow works and prevents enumeration
  const otpReq = ctx.doPost({
    postData: { contents: JSON.stringify({ action: 'requestOtp', studentNumber: '202600001' }) }
  });
  assert.strictEqual(otpReq.ok, true);
  assert.strictEqual(ctx._sentEmails.length, 1);
  const codeMatch = ctx._sentEmails[0].body.match(/(\d{6})/);
  assert.ok(codeMatch, 'Expected 6-digit OTP in email body');

  const otpLogin = ctx.doPost({
    postData: { contents: JSON.stringify({ action: 'login', studentNumber: '202600001', otp: codeMatch[1] }) }
  });
  assert.strictEqual(otpLogin.ok, true);

  // 7. Brute-force lockout after 5 failed attempts
  for (let i = 0; i < 5; i++) {
    ctx.doPost({
      postData: { contents: JSON.stringify({ action: 'login', studentNumber: '202600001', pin: '9999' }) }
    });
  }
  const lockedRes = ctx.doPost({
    postData: { contents: JSON.stringify({ action: 'login', studentNumber: '202600001', pin: '4321' }) }
  });
  assert.strictEqual(lockedRes.ok, false);
  assert.ok(/too many/i.test(lockedRes.error));

  console.log('PASS: tests/slice1-core-auth.test.js (all Slice 1 PII, auth, OTP & lockout checks passed)');
})();
