/**
 * tests/slice41-feedback-anti-slop-and-sheet-polish.test.js
 * Regression Suite for Feedback & Grade Inquiry Anti-Slop UI + Google Sheet Polish:
 * - F1: confirmAction() modal used instead of window.confirm() in runBulkReviewFeedback
 * - F2: Post-submit Done/Close exit buttons across all 3 modals (#fbDoneCloseBtn, #giDoneCloseBtn, #admReplyDoneCloseBtn)
 * - F3: Auth-gated #feedbackModal hides fields and exposes #fbSignInCtaBtn
 * - F4: handleAdminListFeedback_ checks Student Registry email before setting canReply=true
 * - F5/F6/F7/F8: Flat divide-y list, clickable data-fb-inspect, aria-busy/aria-live, sans-serif modal labels
 * - F9/F10/F11: Feedback sheet category dropdown, amber Grade Inquiry highlight, centerCols, rollover auto-close
 */
'use strict';
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..', '..');

function createMockSheet(name, initialRows) {
  const data = (initialRows || []).map((r) => r.slice());
  return {
    _name: name,
    _data: data,
    getName: () => name,
    getLastRow: () => data.length,
    getLastColumn: () => (data[0] ? data[0].length : 0),
    getSheetId: () => 100 + name.length,
    setFrozenRows: () => {},
    setTabColor: () => {},
    setColumnWidth: () => {},
    setColumnWidths: () => {},
    autoResizeColumn: () => {},
    getFilter: () => null,
    getMaxRows: () => Math.max(100, data.length),
    getMaxColumns: () => Math.max(15, data[0] ? data[0].length : 15),
    getRange: (row, col, numRows, numCols) => ({
      getValues: () => {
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
      },
      setFontWeight: () => ({ setBackground: () => ({ setFontColor: () => ({ setWrap: () => {} }) }) }),
      setBackground: () => {},
      setFontColor: () => {},
      setWrap: () => {},
      setHorizontalAlignment: () => {},
      setVerticalAlignment: () => {},
      setNumberFormat: () => {},
      setDataValidation: () => {},
      clearDataValidations: () => {},
      clearContent: () => {
        for (let r = 0; r < numRows; r++) {
          if (data[row - 1 + r]) {
            for (let c = 0; c < numCols; c++) data[row - 1 + r][col - 1 + c] = '';
          }
        }
      },
      setNote: () => {},
      merge: () => {},
      setFontSize: () => {}
    }),
    appendRow: (row) => { data.push(row.slice()); },
    clearConditionalFormatRules: () => {},
    setConditionalFormatRules: () => {},
    getConditionalFormatRules: () => []
  };
}

function loadGasContext() {
  const props = { SHOWCASE_HMAC_SECRET: 'master-secret-slice41-anti-slop-0123456789' };
  const cacheMap = new Map();
  const sheets = {};
  const wb = {
    getId: () => 'MOCK_WB_S41',
    getSheetByName: (name) => sheets[name] || null,
    insertSheet: (name) => { sheets[name] = createMockSheet(name, []); return sheets[name]; },
    getSheets: () => Object.values(sheets),
    setActiveSheet: () => {},
    moveActiveSheet: () => {},
    toast: () => {}
  };

  const sandbox = {
    console, Date, Math, JSON, Object, Array, String, Number, Boolean, RegExp, Error, Set, Map, parseInt, parseFloat, isNaN, isFinite,
    _props: props,
    _cache: cacheMap,
    _wb: wb,
    _sheets: sheets,
    SpreadsheetApp: {
      getActiveSpreadsheet: () => wb,
      newDataValidation: () => ({
        requireValueInList: () => ({ setAllowInvalid: () => ({ build: () => ({}) }) })
      }),
      newConditionalFormatRule: () => ({
        whenTextEqualTo: () => ({ setBackground: () => ({ setFontColor: () => ({ setRanges: () => ({ build: () => ({}) }) }) }) }),
        whenNumberGreaterThan: () => ({ setBackground: () => ({ setFontColor: () => ({ setRanges: () => ({ build: () => ({}) }) }) }) })
      })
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
        hasLock: () => false,
        waitLock: () => true,
        tryLock: () => true,
        releaseLock: () => {}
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
ctx.applyAllSystemUpgrades(ctx._wb);

// 1. F4: canReply must be false when student has no registered email in Student Registry
ctx._sheets['Student Registry'].appendRow(['202600501', 'ST-HASMAIL', 'CS3-1', 'hasmail@cvsu.edu.ph', 'h1', '', '', 'ACTIVE', '']);
ctx._sheets['Student Registry'].appendRow(['202600502', 'ST-NOMAIL', 'CS3-1', '', 'h2', '', '', 'UNCLAIMED', '']);
ctx._sheets['Feedback'].appendRow(['2026-12-21T10:00:00Z', 'Grade Inquiry', '', '[DCIT 26 | Other | Overall Grade] Has email', 'ST-HASMAIL', 'CS3-1', 'NEW']);
ctx._sheets['Feedback'].appendRow(['2026-12-21T10:01:00Z', 'Grade Inquiry', '', '[DCIT 26 | Other | Overall Grade] Missing email', 'ST-NOMAIL', 'CS3-1', 'NEW']);

const listRes = ctx.handleAdminListFeedback_(ctx._wb, { category: 'INQUIRY', status: 'NEW' });
const withEmail = listRes.items.find((it) => it.senderCode === 'ST-HASMAIL');
const withoutEmail = listRes.items.find((it) => it.senderCode === 'ST-NOMAIL');
assert.strictEqual(withEmail.canReply, true, 'Student with email must have canReply=true');
assert.strictEqual(withoutEmail.canReply, false, 'Student without email must have canReply=false');

// 2. F10: Semester rollover auto-closes prior-term NEW Grade Inquiries while keeping general suggestions
ctx._sheets['Feedback'].appendRow(['2026-12-21T10:02:00Z', 'Feature Idea', 5, 'Keep dark mode!', 'Anonymous', '', 'NEW']);
const curTerm = ctx.loadShowcaseSettings_(ctx._wb).termLabel;
const rollRes = ctx.handleAdminArchiveAndReset_(ctx._wb, { confirmTerm: curTerm, newTermLabel: 'AY 2027-2028' });
assert.strictEqual(rollRes.ok, true, 'Rollover must succeed');
const fbAfterRoll = ctx._sheets['Feedback']._data;
assert.strictEqual(fbAfterRoll[1][6], 'DONE', 'Prior-term Grade Inquiry row 1 must be auto-closed to DONE');
assert.strictEqual(fbAfterRoll[2][6], 'DONE', 'Prior-term Grade Inquiry row 2 must be auto-closed to DONE');
assert.strictEqual(fbAfterRoll[3][6], 'NEW', 'General Feature Idea must remain NEW across term rollover');

// 3. Static Anti-Slop & A11y checks across HTML/JS/GAS
const html = fs.readFileSync(path.join(ROOT, 'docs', 'grades', 'index.html'), 'utf8');
const adminJs = fs.readFileSync(path.join(ROOT, 'docs', 'grades', 'js', 'admin.js'), 'utf8');
const appJs = fs.readFileSync(path.join(ROOT, 'docs', 'grades', 'js', 'app.js'), 'utf8');
const setupJs = fs.readFileSync(path.join(ROOT, 'apps_script', 'grades', '03_SetupAndUpgrades.js'), 'utf8');

assert.ok(html.includes('id="fbDoneCloseBtn"') && html.includes('id="giDoneCloseBtn"') && html.includes('id="admReplyDoneCloseBtn"'), 'All 3 modals must have Done/Close buttons');
assert.ok(html.includes('id="fbSignInCtaBtn"'), 'Auth-gated feedback modal must have Sign In CTA');
assert.ok(html.includes('divide-y divide-current/10'), 'Admin feedback list must use flat divide-y layout instead of nested cards');
assert.ok(html.includes('aria-live="polite"'), 'Pagination info must announce updates politely');
assert.ok(!adminJs.slice(adminJs.indexOf('async function runBulkReviewFeedback'), adminJs.indexOf('async function saveAdminSettings')).includes('window.confirm'), 'runBulkReviewFeedback must use confirmAction(), not window.confirm()');
assert.ok(adminJs.includes('data-fb-inspect'), 'Admin feedback must support clickable student code grade inspection');
assert.ok(appJs.includes('fbSignInCtaBtn'), 'app.js must wire auth-gated Sign In CTA');
assert.ok(setupJs.includes("extraAmberValues: ['Grade Inquiry']"), 'Feedback sheet must highlight Grade Inquiry rows');
assert.ok(setupJs.includes('centerCols: [3, 5, 6, 7]'), 'Feedback sheet must center-align rating/code/section/status cols');
assert.ok(html.includes('id="admReplyGradeStrip"') && html.includes('id="admReplyInsertBdBtn"') && html.includes('id="admReplyCopyBdBtn"'), 'Admin reply modal must include inline grade strip and Insert/Copy Breakdown buttons');
assert.ok(adminJs.includes('function formatHumanizedBreakdownReply') && adminJs.includes('function loadReplyModalGrade'), 'admin.js must share formatHumanizedBreakdownReply and load student grade in reply modal');

console.log('slice41-feedback-anti-slop-and-sheet-polish: ALL PASS');
