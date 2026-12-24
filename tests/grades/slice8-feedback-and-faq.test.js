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
    DriveApp: {
      getFolderById: () => ({ createFile: () => ({ getId: () => 'DRV_FB_1' }) }),
      getFoldersByName: () => ({ hasNext: () => true, next: () => ({ createFile: () => ({ getId: () => 'DRV_FB_1' }) }) }),
      createFolder: () => ({ createFile: () => ({ getId: () => 'DRV_FB_1' }) }),
      getFileById: () => ({ setTrashed() {}, getBlob: () => ({ getBytes: () => [] }) })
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
      base64Decode: (s) => Array.from(Buffer.from(String(s), 'base64')).map((b) => (b > 127 ? b - 256 : b)),
      base64EncodeWebSafe: (s) => Buffer.from(String(s), 'utf8').toString('base64url'),
      base64DecodeWebSafe: (s) => Array.from(Buffer.from(String(s), 'base64url')),
      newBlob: (bytes) => ({ getDataAsString: () => Buffer.from(bytes).toString('utf8') })
    }
  });
  const files = fs.readdirSync(path.join(ROOT, 'apps_script', 'grades')).filter((f) => /^\d{2}_[A-Za-z0-9_]+\.js$/.test(f)).sort();
  for (const file of files) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, 'apps_script', 'grades', file), 'utf8'), context, { filename: file });
  }
  return { context, cacheStore };
}

(function runSlice8Tests() {
  const ss = createMockSpreadsheet();
  const { context: ctx, cacheStore } = createGasContext(ss);

  // 1. applyAllSystemUpgrades provisions How to Use & FAQ and Feedback tabs
  ctx.applyAllSystemUpgrades(ss);
  const faqSheet = ss.getSheetByName('How to Use & FAQ');
  assert.ok(faqSheet, 'How to Use & FAQ sheet should be provisioned');
  assert.ok(faqSheet.getLastRow() >= 15, 'How to Use & FAQ should contain Quick Start, Workflow, and FAQ rows');
  const faqFlat = faqSheet._data.map((r) => r.join(' ')).join('\n');
  assert.ok(faqFlat.includes('File -> Make a copy'), 'FAQ should instruct other instructors how to copy the workbook');
  assert.ok(faqFlat.includes('?id=YOUR_ID'), 'FAQ should document the multi-tenant ?id= URL');
  assert.ok(faqFlat.includes('202600001') && faqFlat.includes('202699901') && faqFlat.includes('202699902'), 'FAQ should document Sample Student and DPA/DPO Review Accounts');
  assert.ok(faqFlat.includes('Run DPA/DPO Compliance Check'), 'FAQ should document the 7-point DPA/DPO Compliance Check');

  const fbSheet = ss.getSheetByName('Feedback');
  assert.ok(fbSheet, 'Feedback sheet should be provisioned');
  assert.deepStrictEqual(
    Array.from(fbSheet._data[0]),
    ['Timestamp', 'Category', 'Rating', 'Message', 'Sender Code', 'Section', 'Status']
  );

  // 2. Rejects short (<5 chars) and oversized (>1000 chars) feedback
  const shortRes = ctx.handleSubmitFeedback_(ss, { category: 'Bug Report', rating: 4, message: 'hi' });
  assert.strictEqual(shortRes.ok, false);
  const longRes = ctx.handleSubmitFeedback_(ss, { category: 'Bug Report', rating: 4, message: 'a'.repeat(1001) });
  assert.strictEqual(longRes.ok, false);

  // 3. Neutralizes formula injection and records Anonymous when signed out
  const pubRes = ctx.handleSubmitFeedback_(ss, {
    category: 'Feature Idea',
    rating: 5,
    message: '=CMD|\' /C calc\'!A0 please add dark mode calendar'
  });
  assert.strictEqual(pubRes.ok, true);
  assert.strictEqual(fbSheet.getLastRow(), 2);
  const row1 = fbSheet._data[1];
  assert.strictEqual(row1[1], 'Feature Idea');
  assert.strictEqual(row1[2], 5);
  assert.ok(String(row1[3]).startsWith("'=CMD"), 'Formula injection payload must be neutralized with leading quote');
  assert.strictEqual(row1[4], 'Anonymous');
  assert.strictEqual(row1[5], '');
  assert.strictEqual(row1[6], 'NEW');

  // 4. Enforces 60s FEEDBACK_COOLDOWN for repeat public submission
  const cdRes = ctx.handleSubmitFeedback_(ss, {
    category: 'Other',
    rating: 3,
    message: 'Second message within cooldown window'
  });
  assert.strictEqual(cdRes.ok, false);
  assert.ok(/wait a minute/i.test(cdRes.error));

  // 5. Signed-in student records aliasCode + section (never raw studentNumber) and respects anonymous flag
  const regSheet = ss.getSheetByName('Student Registry');
  regSheet.appendRow([
    '202699001', 'ST-7712A', 'CS1-4', 'student@cvsu.edu.ph', 'PINHASH', 'ACTIVE', '', 'VERIFYHASH', ''
  ]);
  const token = ctx.issueSessionToken_('202699001', 60);

  const stuRes = ctx.handleSubmitFeedback_(ss, {
    category: 'UI / Usability',
    rating: 5,
    message: 'The grade breakdown cards are clear and easy to follow.',
    anonymous: false,
    token: token
  });
  assert.strictEqual(stuRes.ok, true);
  assert.strictEqual(fbSheet.getLastRow(), 3);
  const row2 = fbSheet._data[2];
  assert.strictEqual(row2[4], 'ST-7712A');
  assert.strictEqual(row2[5], 'CS1-4');
  assert.ok(!row2.join(' ').includes('202699001'), 'Raw student number must never be written to Feedback tab');

  // Clear student cooldown and test anonymous: true while signed in
  delete cacheStore['FEEDBACK_COOLDOWN:202699001'];
  const anonStuRes = ctx.handleSubmitFeedback_(ss, {
    category: 'Bug Report',
    rating: 4,
    message: 'Submitting this suggestion anonymously while signed in.',
    anonymous: true,
    token: token
  });
  assert.strictEqual(anonStuRes.ok, true);
  const row3 = fbSheet._data[3];
  assert.strictEqual(row3[4], 'Anonymous');
  assert.strictEqual(row3[5], '');

  // 6. Verify doPost routes action=submitFeedback cleanly
  delete cacheStore['FEEDBACK_COOLDOWN:PUBLIC'];
  const postOut = ctx.doPost({
    postData: {
      contents: JSON.stringify({
        action: 'submitFeedback',
        category: 'Other',
        rating: 4,
        message: 'Testing doPost routing for submitFeedback.'
      })
    }
  });
  const parsed = JSON.parse(postOut.getContent());
  assert.strictEqual(parsed.ok, true);

  // 7. Verify docs/index.html + docs/js/app.js + docs/js/student.js wire modals, RA 10173 consent/DPO, and deep links cleanly
  const html = fs.readFileSync(path.join(ROOT, 'docs', 'grades', 'index.html'), 'utf8');
  const appJs = fs.readFileSync(path.join(ROOT, 'docs', 'grades', 'js', 'app.js'), 'utf8');
  const studentJs = fs.readFileSync(path.join(ROOT, 'docs', 'grades', 'js', 'student.js'), 'utf8');
  const authGas = fs.readFileSync(path.join(ROOT, 'apps_script', 'grades', '04_AuthAndSignatures.js'), 'utf8');
  assert.ok(html.includes('id="feedbackModal"'), 'feedbackModal should exist');
  assert.ok(html.includes('id="privacyModal"'), 'privacyModal should exist');
  assert.ok(html.includes('id="termsModal"'), 'termsModal should exist');
  assert.ok(html.includes('id="suPrivacyConsent"'), 'signup form should include required RA 10173 privacy consent checkbox');
  assert.ok(html.includes('Your Data Privacy Rights (RA 10173)'), 'privacyModal should enumerate RA 10173 data subject rights');
  assert.ok(html.includes('dpo@cvsu.edu.ph'), 'privacyModal should include official CvSU DPO contact email');
  assert.ok(studentJs.includes("getElementById('suPrivacyConsent')") && studentJs.includes('privacyConsent:'), 'student signup should validate and send privacyConsent');
  assert.ok(appJs.includes("querySelectorAll('[data-open-modal]')"), 'app.js should wire [data-open-modal] triggers for stacked info modals');
  assert.ok(authGas.includes('Account activated (Privacy & Terms accepted)'), 'handleStudentSignup_ should log Privacy & Terms consent acceptance in Audit Log');
  assert.ok(appJs.includes("action: 'submitFeedback'"), 'submitFeedback action should be wired');
  assert.ok(appJs.includes("view === 'feedback'") && appJs.includes("view === 'privacy'") && appJs.includes("view === 'terms'"), 'Deep links should be handled on boot');

  // 8. Thorough DPA/DPO Review Accounts + Custom Email/PIN Prompt Validation + Compliance Check + Full Cleanup
  const badEmailSeed = ctx.seedDpoReviewAccount(ss, { email: 'not-an-email', pin: '619482' });
  assert.strictEqual(badEmailSeed.ok, false, 'seedDpoReviewAccount should reject invalid email');
  const weakPinSeed = ctx.seedDpoReviewAccount(ss, { email: 'reviewer.inbox@gmail.com', pin: '123456' });
  assert.strictEqual(weakPinSeed.ok, false, 'seedDpoReviewAccount should reject weak PIN 123456');

  const dpoSeed1 = ctx.seedDpoReviewAccount(ss, { email: 'reviewer.inbox@gmail.com', pin: '619482' });
  assert.strictEqual(dpoSeed1.ok, true, 'seedDpoReviewAccount should succeed with custom email and strong PIN');
  assert.strictEqual(dpoSeed1.createdActive, true, 'should create pre-activated DPO account 202699901');
  assert.strictEqual(dpoSeed1.createdUnclaimed, true, 'should create unclaimed DPO signup account 202699902');
  assert.strictEqual(dpoSeed1.activeAccount.studentNumber, '202699901');
  assert.strictEqual(dpoSeed1.activeAccount.email, 'reviewer.inbox@gmail.com');
  assert.strictEqual(dpoSeed1.activeAccount.pin, '619482');
  assert.strictEqual(dpoSeed1.unclaimedAccount.studentNumber, '202699902');

  // Idempotent second call must not duplicate rows
  const dpoSeed2 = ctx.seedDpoReviewAccount(ss);
  assert.strictEqual(dpoSeed2.createdActive, false, 'second seedDpoReviewAccount should be idempotent for active account');
  assert.strictEqual(dpoSeed2.createdUnclaimed, false, 'second seedDpoReviewAccount should be idempotent for unclaimed account');

  // Pre-activated DPO account can sign in with chosen strong PIN 619482 (respects signature gate by default)
  const dpoLogin = ctx.handleStudentLogin_(ss, { studentNumber: '202699901', pin: '619482' });
  assert.strictEqual(dpoLogin.ok, true, 'DPO active account should sign in with chosen strong PIN 619482');
  assert.strictEqual(dpoLogin.gradesLocked, true, 'DPO active account should enforce signature gate before signing');
  const dpoGradeRows = ss.getSheetByName('Grade Records')._data.slice(1).filter((r) => String(r[0]) === '202699901');
  assert.strictEqual(dpoGradeRows.length, 2, 'DPO active account should have 2 courses (DCIT 26 + COSC 50)');
  assert.ok(dpoGradeRows.some((r) => r[3] === 'DCIT 26' && r[9] === '1.25'), 'DCIT 26 1.25 grade should be present');
  assert.ok(dpoGradeRows.some((r) => r[3] === 'COSC 50' && r[9] === 'INC' && r[10] === 'Lacks Requirements'), 'COSC 50 INC Lacks Requirements should be present');

  // Unclaimed DPO account can complete First-Time Sign Up with RA 10173 privacyConsent=true
  const dpoSignup = ctx.handleStudentSignup_(ss, {
    studentNumber: '202699902',
    section: 'DPO-AUDIT',
    lastName: 'REVIEWER',
    email: 'dpo.signup@cvsu.edu.ph',
    pin: '739152',
    privacyConsent: true
  });
  assert.strictEqual(dpoSignup.ok, true, 'DPO unclaimed account should complete signup with privacyConsent=true');
  const auditSh = ss.getSheetByName('Audit Log');
  const auditFlat = auditSh._data.map((r) => r.join(' | ')).join('\n');
  assert.ok(auditFlat.includes('Account activated (Privacy & Terms accepted)'), 'Audit Log should record Privacy & Terms consent acceptance on signup');

  // 7-point DPA/DPO Compliance Check detects the earlier test row's literal 'PINHASH' plaintext PIN,
  // then passes cleanly with 0 failures once encrypted
  const dpoCheckBefore = ctx.runDpoComplianceCheck(ss, { silent: true });
  assert.strictEqual(dpoCheckBefore.checks.length, 7, 'runDpoComplianceCheck should run all 7 RA 10173 / DPO checks');
  assert.strictEqual(dpoCheckBefore.failCount, 1, 'should flag literal PINHASH row as plaintext PIN');
  const pinCheckBefore = dpoCheckBefore.checks.find((c) => c.name === 'Student PIN Encryption');
  assert.strictEqual(pinCheckBefore.status, 'FAIL', 'Student PIN Encryption check must FAIL on unhashed PIN');

  regSheet.getRange(2, 5, 1, 1).setValues([[ctx.hashPin_('202699001', '519284')]]);
  ctx.PropertiesService.getScriptProperties().setProperty('SHOWCASE_ADMIN_PASSCODE_HASH', 'v3:10000$0123456789abcdef$' + 'a'.repeat(64));
  const dpoCheck = ctx.runDpoComplianceCheck(ss, { silent: true });
  assert.strictEqual(dpoCheck.failCount, 0, 'clean workbook should have 0 DPO compliance failures');
  assert.strictEqual(dpoCheck.warnCount, 0, 'clean workbook with passcode and lockout should have 0 warnings (7/7 PASS)');
  assert.strictEqual(dpoCheck.passCount, 7, 'clean workbook should score 7/7 PASS');
  assert.strictEqual(dpoCheck.ok, true, 'runDpoComplianceCheck should return ok=true when failCount=0');

  // Remove DPA/DPO Review Accounts cleans all 5 sheets without touching real student 202699001
  const dpoRm = ctx.removeDpoReviewAccount(ss);
  assert.strictEqual(dpoRm.ok, true);
  assert.ok(dpoRm.removedCount >= 7, 'removeDpoReviewAccount should clean Student Registry, Grade Records, Attendance Schedule, and Feedback rows');
  const regRemaining = regSheet._data.slice(1).map((r) => String(r[0]));
  assert.ok(regRemaining.includes('202699001'), 'non-DPO student 202699001 must remain untouched');
  assert.ok(!regRemaining.includes('202699901') && !regRemaining.includes('202699902'), 'both DPO review accounts must be removed');
  const attRemaining = ss.getSheetByName('Attendance Schedule')._data.slice(1).filter((r) => String(r[0]) === 'DPO-AUDIT');
  assert.strictEqual(attRemaining.length, 0, 'DPO-AUDIT attendance rows must be removed');
  const fbRemaining = fbSheet._data.slice(1).filter((r) => String(r[4]) === 'ANON-DPO1' || String(r[5]) === 'DPO-AUDIT');
  assert.strictEqual(fbRemaining.length, 0, 'DPO-AUDIT feedback rows must be removed');

  console.log('Slice 8 feedback, privacy/terms, and instructor FAQ tests passed.');
})();
