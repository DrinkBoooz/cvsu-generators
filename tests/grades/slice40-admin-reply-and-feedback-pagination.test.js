/**
 * tests/slice40-admin-reply-and-feedback-pagination.test.js
 * TDD Suite for Admin Feedback & Grade Inquiry Inbox Overhaul:
 * - Ephemeral studentName + CvSU email-derived display name in MailApp (zero PII stored in Sheets)
 * - Paginated & category-filtered `handleAdminListFeedback_` (INQUIRY / FEEDBACK / ALL)
 * - Direct in-app instructor reply (`adminReplyFeedback`) resolving email server-side via aliasCode
 * - Category-scoped `handleAdminBulkReviewFeedback_` protecting unread Grade Inquiries
 * - Frontend markup & JS contract checks (#adminReplyModal, pagination, category tabs, #giStudentName)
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
  const props = { SHOWCASE_HMAC_SECRET: 'master-secret-slice40-reply-pagination-012345' };
  const cacheMap = new Map();
  const sheets = {};
  const sentEmails = [];

  const wb = {
    getId: () => 'MOCK_WB_S40',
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
    MailApp: {
      sendEmail: (opts) => { sentEmails.push(opts); },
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
ctx.handleAdminUpdateSettings_(ctx._wb, { settings: { adminEmail: 'instructor@cvsu.edu.ph' } });

// Seed 2 synthetic students
const pinHash = ctx.hashPin_('202600401', '582914');
ctx._sheets['Student Registry'].appendRow(['202600401', 'ST-GI401', 'CS3-1', 'main.juan.delacruz@cvsu.edu.ph', pinHash, '', '', 'ACTIVE', '']);
const tok1 = ctx.issueSessionToken_('202600401', 45);
const adminToken = ctx.issueAdminSessionToken_(60);

// 1. Inquiry without explicit studentName derives clean name from CvSU email
const r1 = ctx.doPost({
  postData: {
    contents: JSON.stringify({
      action: 'submitGradeInquiry',
      token: tok1,
      courseCode: 'DCIT 26',
      topic: 'Other',
      component: 'Overall Grade',
      message: 'Checking where Soft Eng collaboration is reflected.'
    })
  }
});
assert.strictEqual(r1.ok, true);
assert.strictEqual(ctx._sentEmails.length, 1);
assert.ok(ctx._sentEmails[0].name.includes('Juan Delacruz'), 'MailApp name should derive readable name from CvSU email: ' + ctx._sentEmails[0].name);
assert.ok(ctx._sentEmails[0].name.includes('ST-GI401'), 'MailApp name should include senderCode');
assert.strictEqual(ctx._sentEmails[0].replyTo, 'main.juan.delacruz@cvsu.edu.ph');

// 2. Inquiry WITH explicit studentName uses it ONLY in email, NEVER in Feedback sheet or Audit Log
ctx._cache.clear();
const r2 = ctx.doPost({
  postData: {
    contents: JSON.stringify({
      action: 'submitGradeInquiry',
      token: tok1,
      courseCode: 'DCIT 26',
      topic: 'Score Computation',
      component: 'Final Exam',
      studentName: 'Maria Santos',
      message: 'Please double-check my final exam item score.'
    })
  }
});
assert.strictEqual(r2.ok, true);
assert.ok(ctx._sentEmails[1].name.includes('Maria Santos'), 'Explicit studentName must appear in private MailApp sender display name');
assert.ok(ctx._sentEmails[1].body.includes('Maria Santos'), 'Explicit studentName must appear in private email body');
const fbDump = JSON.stringify(ctx._sheets['Feedback']._data);
const auditDump = JSON.stringify(ctx._sheets['Audit Log']._data);
assert.ok(!fbDump.includes('Maria Santos'), 'Ephemeral studentName must NEVER be stored in Feedback sheet');
assert.ok(!auditDump.includes('Maria Santos'), 'Ephemeral studentName must NEVER be stored in Audit Log');

// 3. Seed 14 general feedback rows to test pagination + category filter
for (let i = 1; i <= 14; i++) {
  ctx._sheets['Feedback'].appendRow([
    '2026-12-21T05:0' + String(i).padStart(2, '0') + ':00Z',
    'UI / Usability',
    5,
    'General suggestion #' + i,
    i === 1 ? 'Anonymous' : 'ST-GI401',
    i === 1 ? '' : 'CS3-1',
    'NEW'
  ]);
}

// Paginated list (page 1, limit 10, ALL)
const page1 = ctx.doPost({
  postData: { contents: JSON.stringify({ action: 'adminListFeedback', adminToken: adminToken, offset: 0, limit: 10, category: 'ALL', status: 'ALL' }) }
});
assert.strictEqual(page1.ok, true);
assert.strictEqual(page1.items.length, 10, 'Page 1 must return 10 items');
assert.strictEqual(page1.totalCount, 16, 'totalCount must reflect all 16 rows');
assert.strictEqual(page1.filteredCount, 16);
assert.strictEqual(page1.hasMore, true, 'hasMore must be true when more items remain');
assert.strictEqual(page1.inquiryUnreadCount, 2, 'inquiryUnreadCount must equal 2');
assert.strictEqual(page1.feedbackUnreadCount, 14, 'feedbackUnreadCount must equal 14');

// Page 2 (offset 10, limit 10)
const page2 = ctx.doPost({
  postData: { contents: JSON.stringify({ action: 'adminListFeedback', adminToken: adminToken, offset: 10, limit: 10, category: 'ALL', status: 'ALL' }) }
});
assert.strictEqual(page2.items.length, 6, 'Page 2 must return remaining 6 items');
assert.strictEqual(page2.hasMore, false);

// Category filter: INQUIRY only
const inqOnly = ctx.doPost({
  postData: { contents: JSON.stringify({ action: 'adminListFeedback', adminToken: adminToken, category: 'INQUIRY', status: 'NEW' }) }
});
assert.strictEqual(inqOnly.items.length, 2, 'INQUIRY filter must return only the 2 Grade Inquiry rows');
assert.strictEqual(inqOnly.items[0].canReply, true, 'Non-anonymous inquiry must have canReply=true');

// 4. Category-scoped Bulk Review: marking FEEDBACK reviewed must NOT touch Grade Inquiries
const bulkFb = ctx.doPost({
  postData: { contents: JSON.stringify({ action: 'adminBulkReviewFeedback', adminToken: adminToken, category: 'FEEDBACK' }) }
});
assert.strictEqual(bulkFb.ok, true);
assert.strictEqual(bulkFb.updatedCount, 14, 'Bulk review of FEEDBACK must update only the 14 general suggestions');
const inqAfterBulk = ctx.doPost({
  postData: { contents: JSON.stringify({ action: 'adminListFeedback', adminToken: adminToken, category: 'INQUIRY', status: 'NEW' }) }
});
assert.strictEqual(inqAfterBulk.items.length, 2, 'Grade Inquiries must remain NEW after bulk-reviewing General Feedback');

// 5. Direct in-app reply (`adminReplyFeedback`)
const targetRowIdx = inqAfterBulk.items[0].rowIndex;
const replyRes = ctx.doPost({
  postData: {
    contents: JSON.stringify({
      action: 'adminReplyFeedback',
      adminToken: adminToken,
      rowIndex: targetRowIdx,
      replyMessage: 'Hi! Your Soft Eng collaboration is already included in the Final Defense score.',
      markDone: true
    })
  }
});
assert.strictEqual(replyRes.ok, true, 'adminReplyFeedback must succeed: ' + (replyRes.error || ''));
assert.strictEqual(replyRes.status, 'DONE', 'Replying with markDone=true must mark row DONE');
const lastMail = ctx._sentEmails[ctx._sentEmails.length - 1];
assert.strictEqual(lastMail.to, 'main.juan.delacruz@cvsu.edu.ph', 'Reply email must be addressed to resolved student email');
assert.ok(lastMail.body.includes('Soft Eng collaboration'), 'Reply email must contain instructor reply');

// Anonymous row cannot be replied to
const anonList = ctx.doPost({
  postData: { contents: JSON.stringify({ action: 'adminListFeedback', adminToken: adminToken, category: 'FEEDBACK', status: 'ALL', limit: 20 }) }
});
const anonItem = anonList.items.find((it) => it.senderCode === 'Anonymous');
assert.strictEqual(anonItem.canReply, false, 'Anonymous feedback must have canReply=false');
const anonReply = ctx.doPost({
  postData: {
    contents: JSON.stringify({
      action: 'adminReplyFeedback',
      adminToken: adminToken,
      rowIndex: anonItem.rowIndex,
      replyMessage: 'Trying to reply to anonymous.'
    })
  }
});
assert.strictEqual(anonReply.ok, false, 'Replying to Anonymous row must fail cleanly');

// 6. Frontend static checks
const html = fs.readFileSync(path.join(ROOT, 'docs', 'grades', 'index.html'), 'utf8');
const adminJs = fs.readFileSync(path.join(ROOT, 'docs', 'grades', 'js', 'admin.js'), 'utf8');
const studentJs = fs.readFileSync(path.join(ROOT, 'docs', 'grades', 'js', 'student.js'), 'utf8');

assert.ok(html.includes('id="adminReplyModal"'), 'docs/index.html must include #adminReplyModal');
assert.ok(html.includes('id="adminReplyForm"'), 'docs/index.html must include #adminReplyForm');
assert.ok(html.includes('id="admFbCategoryBar"'), 'docs/index.html must include #admFbCategoryBar');
assert.ok(html.includes('id="admFeedbackPagination"'), 'docs/index.html must include #admFeedbackPagination');
assert.ok(html.includes('id="giStudentName"'), 'docs/index.html must include #giStudentName');
assert.ok(adminJs.includes("action: 'adminReplyFeedback'"), 'docs/js/admin.js must call adminReplyFeedback');
assert.ok(studentJs.includes('studentName'), 'docs/js/student.js must pass optional studentName');

console.log('slice40-admin-reply-and-feedback-pagination: ALL PASS');
