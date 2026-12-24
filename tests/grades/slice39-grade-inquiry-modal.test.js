/**
 * tests/slice39-grade-inquiry-modal.test.js
 * TDD Suite for Structured "Ask About Grade" Modal (Option A):
 * - Authenticated `submitGradeInquiry` endpoint in 04_AuthAndSignatures.js / 05_WebAppEndpoints.js
 * - PII-free `Feedback` sheet logging (`Category = 'Grade Inquiry'`, blank rating, `aliasCode` only)
 * - Instructor email notification via `MailApp.sendEmail` with `replyTo` + quota-exhaustion resilience
 * - Per-student 60s rate limit & formula-injection defense (`safeCell_`)
 * - `handleAdminListFeedback_` preserving `rating: null` for Grade Inquiry rows
 * - Static frontend modal markup & wiring checks (`docs/index.html`, `docs/js/student.js`, `docs/js/admin.js`)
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
      clearContent: () => {},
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
  const props = { SHOWCASE_HMAC_SECRET: 'master-secret-grade-inquiry-test-0123456789' };
  const cacheMap = new Map();
  const sheets = {};
  const sentEmails = [];
  let failMail = false;

  const wb = {
    getId: () => 'MOCK_WB_GI',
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
    _sentEmails: sentEmails,
    _setFailMail: (v) => { failMail = Boolean(v); },
    MailApp: {
      sendEmail: (opts) => {
        if (failMail) throw new Error('Service invoked too many times for one day: email.');
        sentEmails.push(opts);
      },
      getRemainingDailyQuota: () => 100
    },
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

// Configure adminEmail in Settings
ctx.handleAdminUpdateSettings_(ctx._wb, { settings: { adminEmail: 'instructor@cvsu.edu.ph' } });

// Seed an active synthetic student
const stuPin = ctx.hashPin_('202600901', '582914');
ctx._sheets['Student Registry'].appendRow(['202600901', 'ST-GI901', 'IT1-1', 'gi901@cvsu.edu.ph', stuPin, '', '', 'ACTIVE', '']);
const stuToken = ctx.issueSessionToken_('202600901', 45);

// 1. Unauthenticated submitGradeInquiry must be rejected
const unauth = ctx.doPost({
  postData: { contents: JSON.stringify({ action: 'submitGradeInquiry', courseCode: 'CVSU 101', topic: 'Missing / Blank Score', message: 'Hello instructor, checking my score.' }) }
});
assert.strictEqual(unauth.ok, false, 'Unauthenticated submitGradeInquiry must fail');

// 2. Short message must be rejected
const shortRes = ctx.doPost({
  postData: { contents: JSON.stringify({ action: 'submitGradeInquiry', token: stuToken, courseCode: 'CVSU 101', topic: 'Missing / Blank Score', message: 'Hi' }) }
});
assert.strictEqual(shortRes.ok, false, 'Message under 5 chars must be rejected');

// 3. Valid authenticated submitGradeInquiry succeeds, writes PII-free Feedback row, and emails instructor
const okRes = ctx.doPost({
  postData: {
    contents: JSON.stringify({
      action: 'submitGradeInquiry',
      token: stuToken,
      courseCode: 'CVSU 101',
      topic: 'Missing / Blank Score',
      component: 'Lec · Attendance',
      message: 'My attendance on Dec 10 appears missing from the breakdown.'
    })
  }
});
assert.strictEqual(okRes.ok, true, 'Valid grade inquiry must succeed: ' + (okRes.error || ''));
assert.strictEqual(okRes.emailed, true, 'Instructor email notification should succeed');

const fbRows = ctx._sheets['Feedback']._data;
assert.strictEqual(fbRows.length, 2, 'Feedback sheet must have header + 1 inquiry row');
const inquiryRow = fbRows[1];
assert.strictEqual(inquiryRow[1], 'Grade Inquiry', 'Category column must be Grade Inquiry');
assert.strictEqual(inquiryRow[2], '', 'Rating column must be blank for Grade Inquiry');
assert.ok(inquiryRow[3].includes('CVSU 101'), 'Message must include courseCode');
assert.ok(inquiryRow[3].includes('Missing / Blank Score'), 'Message must include topic');
assert.ok(inquiryRow[3].includes('Lec · Attendance'), 'Message must include component');
assert.strictEqual(inquiryRow[4], 'ST-GI901', 'Sender Code must be aliasCode');
assert.strictEqual(inquiryRow[5], 'IT1-1', 'Section must match student section');
assert.strictEqual(inquiryRow[6], 'NEW', 'Status must be NEW');
// Strict PII check: no raw student number or email stored in Feedback sheet
const serializedRow = JSON.stringify(inquiryRow);
assert.ok(!serializedRow.includes('202600901'), 'Feedback row must NOT contain raw student number');
assert.ok(!serializedRow.includes('gi901@cvsu.edu.ph'), 'Feedback row must NOT contain student email');

// MailApp check
assert.strictEqual(ctx._sentEmails.length, 1, 'One email should be sent to adminEmail');
assert.strictEqual(ctx._sentEmails[0].to, 'instructor@cvsu.edu.ph');
assert.strictEqual(ctx._sentEmails[0].replyTo, 'gi901@cvsu.edu.ph');
assert.ok(ctx._sentEmails[0].subject.includes('CVSU 101'));
assert.ok(ctx._sentEmails[0].subject.includes('ST-GI901'));

// 4. Cooldown enforcement (immediate second submit must be blocked)
const cooldownRes = ctx.doPost({
  postData: {
    contents: JSON.stringify({
      action: 'submitGradeInquiry',
      token: stuToken,
      courseCode: 'CVSU 101',
      topic: 'Other',
      message: 'Sending another inquiry immediately.'
    })
  }
});
assert.strictEqual(cooldownRes.ok, false, 'Immediate second inquiry must hit cooldown');
assert.ok(/wait/i.test(cooldownRes.error), 'Cooldown error must ask student to wait');

// 5. MailApp failure resilience + formula injection defense
ctx._cache.clear();
ctx._setFailMail(true);
const resilientRes = ctx.doPost({
  postData: {
    contents: JSON.stringify({
      action: 'submitGradeInquiry',
      token: stuToken,
      courseCode: '=CVSU101',
      topic: 'Score Computation',
      component: 'Overall Grade',
      message: '=SUM(A1:A5) Please check my final average.'
    })
  }
});
assert.strictEqual(resilientRes.ok, true, 'Inquiry must still succeed even if MailApp quota is exhausted');
assert.strictEqual(resilientRes.emailed, false, 'emailed flag should be false when MailApp fails');
const row2 = ctx._sheets['Feedback']._data[2];
assert.ok(!String(row2[3]).startsWith('='), 'Formula-like message must be neutralized by safeCell_');

// 6. handleAdminListFeedback_ preserves null rating for Grade Inquiry and numeric rating for normal feedback
ctx._sheets['Feedback'].appendRow(['2026-12-21T03:00:00Z', 'Feature Idea', 4, 'Great portal!', 'ST-GI901', 'IT1-1', 'NEW']);
const adminList = ctx.handleAdminListFeedback_(ctx._wb);
assert.strictEqual(adminList.ok, true);
const giItem = adminList.items.find((it) => it.category === 'Grade Inquiry');
const fbItem = adminList.items.find((it) => it.category === 'Feature Idea');
assert.strictEqual(giItem.rating, null, 'Grade Inquiry item rating must be null (not coerced to 5)');
assert.strictEqual(fbItem.rating, 4, 'Standard feedback item must retain numeric rating');

// 7. Static frontend checks
const html = fs.readFileSync(path.join(ROOT, 'docs', 'grades', 'index.html'), 'utf8');
const studentJs = fs.readFileSync(path.join(ROOT, 'docs', 'grades', 'js', 'student.js'), 'utf8');
const adminJs = fs.readFileSync(path.join(ROOT, 'docs', 'grades', 'js', 'admin.js'), 'utf8');

assert.ok(html.includes('id="gradeInquiryModal"'), 'docs/index.html must include #gradeInquiryModal');
assert.ok(html.includes('id="gradeInquiryForm"'), 'docs/index.html must include #gradeInquiryForm');
assert.ok(html.includes('id="giTopic"'), 'docs/index.html must include #giTopic');
assert.ok(html.includes('id="giComponent"'), 'docs/index.html must include #giComponent');
assert.ok(html.includes('id="giMessage"'), 'docs/index.html must include #giMessage');
assert.ok(html.includes('id="submitGradeInquiryBtn"'), 'docs/index.html must include #submitGradeInquiryBtn');
assert.ok(/<button[^>]+id="gradeInquiryBtn"/.test(html), '#gradeInquiryBtn must be a <button>, not a mailto <a>');
assert.ok(studentJs.includes("action: 'submitGradeInquiry'"), 'docs/js/student.js must call submitGradeInquiry');
assert.ok(studentJs.includes('data-grade-inquiry-idx'), 'docs/js/student.js must render Ask About Grade button with data-grade-inquiry-idx');
assert.ok(adminJs.includes('it.rating'), 'docs/js/admin.js must handle null rating cleanly');

console.log('slice39-grade-inquiry-modal: ALL PASS');
