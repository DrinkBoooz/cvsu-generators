'use strict';

const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..', '..');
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
  const sentEmails = [];
  const driveFiles = {};
  let fileSeq = 0;

  const mockFolder = {
    createFile(blob) {
      const id = 'DRV_' + (++fileSeq);
      driveFiles[id] = { id, bytes: blob._bytes, trashed: false };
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
      createFolder: () => mockFolder,
      getFileById: (id) => ({
        setTrashed: (flag) => { if (driveFiles[id]) driveFiles[id].trashed = flag; },
        getBlob: () => ({ getBytes: () => driveFiles[id].bytes })
      })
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
    MailApp: {
      sendEmail: (opts) => { sentEmails.push(opts); },
      getRemainingDailyQuota: () => 95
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
      base64Decode: (s) => Array.from(Buffer.from(String(s), 'base64')).map((b) => (b > 127 ? b - 256 : b)),
      newBlob: (bytes, mime, name) => ({
        _bytes: bytes,
        _mime: mime,
        _name: name,
        getDataAsString: () => Buffer.from(bytes).toString('utf8')
      })
    },
    _sentEmails: sentEmails,
    _driveFiles: driveFiles,
    _cacheStore: cacheStore
  });

  const files = fs.readdirSync(path.join(ROOT, 'apps_script', 'grades')).filter((f) => /^\d{2}_[A-Za-z0-9_]+\.js$/.test(f)).sort();
  for (const file of files) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, 'apps_script', 'grades', file), 'utf8'), context, { filename: file });
  }
  return context;
}

(function runSlice6Tests() {
  const ss = createMockSpreadsheet();
  const ctx = createGasContext(ss);
  ctx.applyAllSystemUpgrades(ss);

  assert.ok(ss.getSheetByName('Overview Dashboard'), 'Overview Dashboard must be provisioned');
  assert.ok(ss.getSheetByName('Archive Summary'), 'Archive Summary must be provisioned');

  // 1. Admin Passcode + Login + Chunked Import (verifying zero plaintext last names stored!)
  assert.strictEqual(ctx.setAdminPasscode_('AdminPass2026'), true);
  const badAdmin = ctx.doPost({ postData: { contents: JSON.stringify({ action: 'adminLogin', passcode: 'wrong' }) } });
  assert.strictEqual(badAdmin.ok, false);

  const okAdmin = ctx.doPost({ postData: { contents: JSON.stringify({ action: 'adminLogin', passcode: 'AdminPass2026' }) } });
  assert.strictEqual(okAdmin.ok, true);
  assert.strictEqual(okAdmin.mailQuotaRemaining, 95);
  const adminToken = okAdmin.token;

  const imp = ctx.doPost({
    postData: {
      contents: JSON.stringify({
        action: 'adminImportBatch',
        adminToken,
        students: [
          { studentNumber: '202600050', aliasCode: 'ANON-050', section: 'CS1-4', lastName: 'DELACRUZ' }
        ],
        grades: [
          { studentNumber: '202600050', aliasCode: 'ANON-050', section: 'CS1-4', courseCode: 'DCIT 21', lecture: 91, laboratory: 94, midterm: 92, finals: 93, finalGrade: 92.5, transmuted: '1.25', remarks: 'PASSED' }
        ],
        attendance: [
          { section: 'CS1-4', docType: 'ATTENDANCE_AUGUST', month: 'August', week: 'W1', colIndex: 3, dateLabel: 'Aug 10', status: 'ACTIVE', reason: '' },
          { section: 'CS1-4', docType: 'ATTENDANCE_AUGUST', month: 'August', week: 'W2', colIndex: 4, dateLabel: 'Aug 17', status: 'ACTIVE', reason: '' },
          { section: 'CS1-4', docType: 'ATTENDANCE_AUGUST', month: 'August', week: 'W4', colIndex: 6, dateLabel: 'Aug 31', status: 'NO CLASS', reason: 'National Heroes Day' }
        ],
        refreshProjection: true
      })
    }
  });
  assert.strictEqual(imp.ok, true);
  assert.strictEqual(imp.studentsAdded, 1);

  // Confirm raw lastName is NEVER stored in Student Registry
  const regDump = JSON.stringify(ss.getSheetByName('Student Registry')._data);
  assert.strictEqual(regDump.includes('DELACRUZ'), false, 'Plaintext last name must never be stored in Sheet!');

  // 2. Student First-Time Sign-Up (wrong last name rejected, non-@cvsu.edu.ph rejected, valid succeeds)
  const badName = ctx.doPost({
    postData: {
      contents: JSON.stringify({
        action: 'signup',
        studentNumber: '202600050',
        lastName: 'WRONGLAST',
        section: 'CS1-4',
        email: 'anon050@cvsu.edu.ph',
        pin: '482910'
      })
    }
  });
  assert.strictEqual(badName.ok, false);

  const badDomain = ctx.doPost({
    postData: {
      contents: JSON.stringify({
        action: 'signup',
        studentNumber: '202600050',
        lastName: 'Dela Cruz',
        section: 'CS1-4',
        email: 'anon050@gmail.com',
        pin: '482910'
      })
    }
  });
  assert.strictEqual(badDomain.ok, false);

  const okSignup = ctx.doPost({
    postData: {
      contents: JSON.stringify({
        action: 'signup',
        studentNumber: '202600050',
        lastName: 'Dela Cruz',
        section: 'CS1-4',
        email: 'anon050@cvsu.edu.ph',
        pin: '482910'
      })
    }
  });
  assert.strictEqual(okSignup.ok, true);
  assert.ok(okSignup.token);

  // 3. OTP Request Cooldown (second immediate request blocked) + Reset PIN with OTP
  const otp1 = ctx.doPost({ postData: { contents: JSON.stringify({ action: 'requestOtp', studentNumber: '202600050' }) } });
  assert.strictEqual(otp1.ok, true);
  const otp2 = ctx.doPost({ postData: { contents: JSON.stringify({ action: 'requestOtp', studentNumber: '202600050' }) } });
  assert.strictEqual(otp2.ok, false, 'Immediate OTP resend must be blocked by 60s cooldown');

  const code = ctx._sentEmails[0].body.match(/(\d{6})/)[1];
  const reset = ctx.doPost({
    postData: { contents: JSON.stringify({ action: 'resetPinWithOtp', studentNumber: '202600050', otp: code, newPin: '739204' }) }
  });
  assert.strictEqual(reset.ok, true);

  // 4. 1-Click `signAll` with optional exclusion (7 CEIT + 2 ACTIVE Attendance - 1 excluded = 8 cells)
  const signAllRes = ctx.doPost({
    postData: {
      contents: JSON.stringify({
        action: 'signAll',
        token: reset.token,
        signatureBase64: 'data:image/png;base64,' + VALID_PNG_BASE64,
        excludeKeys: ['ATTENDANCE_AUGUST::W2 · Aug 17 (C4)']
      })
    }
  });
  assert.strictEqual(signAllRes.ok, true);
  assert.strictEqual(signAllRes.addedCount, 8);
  assert.ok(signAllRes.approvals['SYLLABUS_ACCEPTANCE::SIGNATURE']);
  assert.ok(signAllRes.approvals['ATTENDANCE_AUGUST::W1 · Aug 10 (C3)']);
  assert.strictEqual(Boolean(signAllRes.approvals['ATTENDANCE_AUGUST::W2 · Aug 17 (C4)']), false);

  // 5. Re-uploading signature trashes old DRV_1 and updates pending APPROVED rows to DRV_2
  const reUp = ctx.doPost({
    postData: {
      contents: JSON.stringify({
        action: 'uploadSignature',
        token: reset.token,
        signatureBase64: 'data:image/png;base64,' + VALID_PNG_BASE64
      })
    }
  });
  assert.strictEqual(reUp.ok, true);
  assert.strictEqual(ctx._driveFiles['DRV_1'].trashed, true, 'Old signature PNG must be trashed');
  assert.strictEqual(ctx._driveFiles['DRV_2'].trashed, false);

  // 6. Admin Fetch Stamps & Mark Stamped
  const stamps = ctx.doPost({
    postData: { contents: JSON.stringify({ action: 'adminFetchStamps', adminToken }) }
  });
  assert.strictEqual(stamps.ok, true);
  assert.strictEqual(stamps.approvals.length, 8);
  assert.ok(stamps.signaturesByFileId['DRV_2'], 'Stamps must reference refreshed DRV_2 PNG');

  const mark = ctx.doPost({
    postData: {
      contents: JSON.stringify({
        action: 'adminMarkStamped',
        adminToken,
        approvalIds: stamps.approvals.map((a) => a.approvalId)
      })
    }
  });
  assert.strictEqual(mark.ok, true);
  assert.strictEqual(mark.markedCount, 8);

  // 7. Admin Archive & Reset (requires exact term confirmation)
  const badReset = ctx.doPost({
    postData: { contents: JSON.stringify({ action: 'adminArchiveAndReset', adminToken, confirmTerm: 'WRONG' }) }
  });
  assert.strictEqual(badReset.ok, false);

  const okReset = ctx.doPost({
    postData: { contents: JSON.stringify({ action: 'adminArchiveAndReset', adminToken, confirmTerm: 'AY 2026-2027', newTermLabel: 'AY 2027-2028' }) }
  });
  assert.strictEqual(okReset.ok, true);
  assert.strictEqual(ss.getSheetByName('Archive Summary').getLastRow(), 2);

  console.log('PASS: tests/slice6-security-and-admin-api.test.js (all security, signup/OTP, 1-click signAll & Admin API checks passed)');
})();
