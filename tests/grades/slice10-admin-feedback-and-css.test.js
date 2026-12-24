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
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput: (txt) => ({
        _text: txt,
        setMimeType() { return this; },
        getContent() { return this._text; }
      })
    },
    Utilities: {
      getUuid: () => crypto.randomUUID(),
      computeHmacSha256Signature: (msg, secret) => {
        const buf = crypto.createHmac('sha256', String(secret)).update(String(msg)).digest();
        return Array.from(buf).map((b) => (b > 127 ? b - 256 : b));
      },
      base64Encode: (bytes) => Buffer.from(bytes.map((b) => (b < 0 ? b + 256 : b))).toString('base64'),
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

(function runSlice10Tests() {
  const ss = createMockSpreadsheet();
  const ctx = createGasContext(ss);
  ctx.applyAllSystemUpgrades(ss);
  ctx.setAdminPasscode_('SecretPass123!');
  const loginRes = ctx.handleAdminLogin_(ss, { passcode: 'SecretPass123!' });
  assert.strictEqual(loginRes.ok, true);
  const adminToken = loginRes.adminToken || loginRes.token;
  assert.ok(adminToken, 'Admin login must return a session token');

  // 1. Submit 2 feedback rows and verify adminListFeedback returns newest first + unreadCount
  const fbSheet = ss.getSheetByName('Feedback');
  fbSheet.appendRow(['2026-12-12T01:00:00Z', 'UI / Usability', 5, 'First suggestion', 'ST-1111A', 'CS1-4', 'NEW']);
  fbSheet.appendRow(['2026-12-12T02:00:00Z', 'Bug Report', 4, 'Second suggestion', 'Anonymous', '', 'NEW']);

  const listPost = ctx.doPost({
    postData: { contents: JSON.stringify({ action: 'adminListFeedback', adminToken }) }
  });
  const listRes = JSON.parse(listPost.getContent());
  assert.strictEqual(listRes.ok, true);
  assert.strictEqual(listRes.unreadCount, 2);
  assert.strictEqual(listRes.items.length, 2);
  assert.strictEqual(listRes.items[0].message, 'Second suggestion');
  assert.strictEqual(listRes.items[0].rowIndex, 3);

  // 2. Reject invalid status & update valid status via adminUpdateFeedbackStatus
  const badStatus = ctx.handleAdminUpdateFeedbackStatus_(ss, { rowIndex: 3, status: 'INVALID' });
  assert.strictEqual(badStatus.ok, false);

  const updPost = ctx.doPost({
    postData: { contents: JSON.stringify({ action: 'adminUpdateFeedbackStatus', adminToken, rowIndex: 3, status: 'DONE' }) }
  });
  const updRes = JSON.parse(updPost.getContent());
  assert.strictEqual(updRes.ok, true);
  assert.strictEqual(updRes.status, 'DONE');

  const afterList = ctx.handleAdminListFeedback_(ss);
  assert.strictEqual(afterList.unreadCount, 1);
  assert.strictEqual(afterList.items[0].status, 'DONE');

  // 3. Static CSS verification: docs/styles.css exists, non-empty, and docs/index.html no longer uses @tailwindcss/browser
  const cssPath = path.join(ROOT, 'docs', 'grades', 'styles.css');
  assert.ok(fs.existsSync(cssPath), 'docs/styles.css must exist');
  const cssSize = fs.statSync(cssPath).size;
  assert.ok(cssSize > 5000, 'docs/styles.css should contain compiled Tailwind utilities');

  const html = fs.readFileSync(path.join(ROOT, 'docs', 'grades', 'index.html'), 'utf8');
  assert.strictEqual(html.includes('@tailwindcss/browser'), false, 'Runtime Tailwind browser CDN script must be removed');
  assert.ok(html.includes('href="./styles.css"'), 'Static ./styles.css stylesheet must be linked');
  assert.ok(html.includes('id="admFeedbackList"'), 'Admin feedback triage card must be present');

  console.log('PASS: tests/slice10-admin-feedback-and-css.test.js (all Admin Feedback API & static CSS checks passed)');
})();
