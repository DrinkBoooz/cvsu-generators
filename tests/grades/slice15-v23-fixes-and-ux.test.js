/**
 * tests/slice15-v23-fixes-and-ux.test.js
 * Regression & contract suite for v2.3 audit remediation (Phases 1-4):
 * - Roster Grade update by aliasCode + Midterm/Finals support
 * - What-If Target-Grade Solver GPA -> percentage mapping
 * - LockService-free Drive upload ordering & friendly retryable lock timeout
 * - Per-client Admin lockout DoS protection & ADMIN_PASSCHANGE isolation
 * - Persistent student session revocation surviving CacheService eviction
 * - Key-stretched v2: HMAC-SHA256 PINs & passcodes (with legacy hash compatibility)
 * - Public health omitting hasAdminPasscode
 * - Private mode exposing non-PII meta.availableSections
 * - Section transfer propagation + alias collision safety + Audit Log pagination
 * - 12-month OOXML attendance patterns, full PH holidays, multi-course xlsx, alreadyStampedApprovalIds
 * - Sheets Diagnostics, Breakdown JSON sample seed, G2:G15000 attendance range, Verification Key header
 * - Frontend HTML/JS checks (backdrop a11y, Redo, Student timer, frame-busting, sw.js, deep-link instant open)
 */
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..', '..');

function makeSheet(name) {
  const sh = {
    _name: name,
    _data: [],
    _filter: null,
    getName: () => name,
    getLastRow: () => sh._data.length,
    getLastColumn: () => sh._data.reduce((m, r) => Math.max(m, r.length), 0),
    getMaxRows: () => 2000,
    getSheetId: () => 101,
    getFilter: () => sh._filter,
    getBandings: () => [],
    setFrozenRows: () => {},
    setTabColor: () => {},
    setColumnWidth: () => {},
    setRowHeight: () => {},
    setConditionalFormatRules: () => {},
    appendRow: (row) => { sh._data.push(row.slice()); },
    deleteRow: (idx) => { sh._data.splice(idx - 1, 1); },
    getRange: (r, c, numR, numC) => {
      if (typeof r === 'string') {
        return {
          setDataValidation: () => {},
          setFontWeight: () => {}, setBackground: () => {}, setFontColor: () => {},
          setValues: () => {}, clearContent: () => {}, clearFormat: () => {}
        };
      }
      const nr = numR || 1;
      const nc = numC || 1;
      return {
        getValues: () => {
          const out = [];
          for (let i = 0; i < nr; i++) {
            const src = sh._data[r - 1 + i] || [];
            const row = [];
            for (let j = 0; j < nc; j++) row.push(src[c - 1 + j] !== undefined ? src[c - 1 + j] : '');
            out.push(row);
          }
          return out;
        },
        setValues: (vals) => {
          for (let i = 0; i < vals.length; i++) {
            while (sh._data.length < r + i) sh._data.push([]);
            for (let j = 0; j < vals[i].length; j++) {
              sh._data[r - 1 + i][c - 1 + j] = vals[i][j];
            }
          }
        },
        clearContent: () => {
          for (let i = 0; i < nr; i++) {
            if (sh._data[r - 1 + i]) {
              for (let j = 0; j < nc; j++) sh._data[r - 1 + i][c - 1 + j] = '';
            }
          }
          while (sh._data.length > 0 && sh._data[sh._data.length - 1].every(v => v === '')) sh._data.pop();
        },
        clearFormat: () => {},
        createFilter: () => { sh._filter = { rows: nr, cols: nc }; return sh._filter; },
        applyRowBanding: () => ({ setHeaderRowColor: function () { return this; }, setFirstRowColor: function () { return this; }, setSecondRowColor: function () { return this; } }),
        setWrap: () => {}, setVerticalAlignment: () => {}, setFontWeight: () => {},
        setBackground: () => {}, setFontColor: () => {}, setFontSize: () => {},
        setHorizontalAlignment: () => {}, setNumberFormat: () => {}, setDataValidation: () => {}
      };
    }
  };
  return sh;
}

function makeMockSs() {
  const sheets = new Map();
  return {
    _sheets: sheets,
    getSheetByName: (n) => sheets.get(n) || null,
    insertSheet: (n) => { const s = makeSheet(n); sheets.set(n, s); return s; },
    getSheets: () => Array.from(sheets.values()),
    getUrl: () => 'https://docs.google.com/spreadsheets/d/TEST/edit',
    toast: () => {}
  };
}

function loadContext(ss, opts) {
  const options = opts || {};
  const props = new Map();
  const cache = new Map();
  const trashedIds = [];
  const events = [];
  let lockHeld = false;

  const ctx = {
    console,
    Date, Math, Object, Array, String, Number, Boolean, RegExp, JSON, Error, parseInt, parseFloat, isNaN, isFinite,
    SpreadsheetApp: { getActiveSpreadsheet: () => ss },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => props.has(k) ? props.get(k) : null,
        setProperty: (k, v) => props.set(k, String(v)),
        deleteProperty: (k) => props.delete(k)
      })
    },
    CacheService: {
      getScriptCache: () => ({
        get: (k) => cache.has(k) ? cache.get(k) : null,
        put: (k, v) => cache.set(k, String(v)),
        remove: (k) => cache.delete(k)
      })
    },
    LockService: {
      getScriptLock: () => ({
        waitLock: () => {
          if (options.throwOnLock) throw new Error('Could not obtain lock within 15000ms.');
          lockHeld = true;
          events.push('LOCK_ACQUIRE');
        },
        tryLock: () => true,
        releaseLock: () => {
          lockHeld = false;
          events.push('LOCK_RELEASE');
        }
      })
    },
    DriveApp: {
      getFoldersByName: () => ({ hasNext: () => false }),
      createFolder: () => ({
        getId: () => 'AUTO_FOLDER_1',
        getName: () => 'GradeShowcase_Signatures',
        createFile: () => {
          events.push(lockHeld ? 'DRIVE_UPLOAD_INSIDE_LOCK' : 'DRIVE_UPLOAD_OUTSIDE_LOCK');
          return { getId: () => 'DRV_' + (events.length) };
        }
      }),
      getFolderById: (id) => ({
        getId: () => id,
        getName: () => 'GradeShowcase_Signatures',
        createFile: () => {
          events.push(lockHeld ? 'DRIVE_UPLOAD_INSIDE_LOCK' : 'DRIVE_UPLOAD_OUTSIDE_LOCK');
          return { getId: () => 'DRV_' + (events.length) };
        }
      }),
      getFileById: (id) => ({
        setTrashed: () => {
          events.push(lockHeld ? 'DRIVE_TRASH_INSIDE_LOCK' : 'DRIVE_TRASH_OUTSIDE_LOCK');
          trashedIds.push(id);
        },
        getBlob: () => ({ getBytes: () => [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A] })
      })
    },
    MailApp: {
      getRemainingDailyQuota: () => 95,
      sendEmail: () => {
        if (options.failMail) throw new Error('Service invoked too many times for one day: email.');
      }
    },
    Utilities: {
      getUuid: () => crypto.randomUUID(),
      computeHmacSha256Signature: (payload, secret) => Array.from(crypto.createHmac('sha256', secret).update(payload).digest()),
      base64EncodeWebSafe: (s) => Buffer.from(String(s), 'utf8').toString('base64url'),
      base64DecodeWebSafe: (s) => Buffer.from(String(s), 'base64url'),
      base64Decode: (s) => Array.from(Buffer.from(String(s), 'base64')),
      base64Encode: (b) => Buffer.from(b).toString('base64'),
      newBlob: (bytes) => ({
        getDataAsString: () => Buffer.from(bytes).toString('utf8')
      })
    }
  };
  vm.createContext(ctx);
  ['apps_script/grades/00_Config.js', 'apps_script/grades/01_Settings.js', 'apps_script/grades/02_DataSanitizer.js', 'apps_script/grades/03_SetupAndUpgrades.js', 'apps_script/grades/04_AuthAndSignatures.js', 'apps_script/grades/05_WebAppEndpoints.js', 'apps_script/grades/06_AdminApi.js'].forEach(f => {
    vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), ctx, { filename: f });
  });
  return { ctx, props, cache, trashedIds, events };
}

(function runSlice15Tests() {
  const ss = makeMockSs();
  const { ctx, cache, events } = loadContext(ss);
  ctx.applyAllSystemUpgrades(ss);
  ctx.setAdminPasscode_('AdminV23Pass!');

  // 1. Version synced with package.json & Verification Key header replaces Verify Hash
  const pkgJson = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const pkgVersion = pkgJson.gradePortalVersion || pkgJson.version;
  const cfg = vm.runInContext('SHOWCASE_CONFIG', ctx);
  assert.strictEqual(cfg.APP_VERSION, pkgVersion);
  assert.strictEqual(cfg.HEADERS.STUDENT_REGISTRY[8], 'Verification Key');
  assert.strictEqual(cfg.ALL_ATTENDANCE_MONTHS.length, 12);

  // 2. Public health omits hasAdminPasscode
  const health = ctx.doGet({ parameter: { action: 'health' } });
  assert.strictEqual(health.ok, true);
  assert.strictEqual(health.version, pkgVersion);
  assert.strictEqual('hasAdminPasscode' in health, false);

  // 3. Sample student includes Breakdown JSON & private mode still exposes non-PII availableSections
  const seed = ctx.seedSyntheticTestStudent(ss);
  assert.strictEqual(seed.created, true);
  const grRows = ss.getSheetByName('Grade Records')._data;
  assert.ok(grRows[1][12] && JSON.parse(grRows[1][12]).lectureItems.length > 0, 'Sample student should include Breakdown JSON');

  const pubPrivate = ctx.doGet({});
  assert.strictEqual(pubPrivate.meta.publicBoardMode, 'private');
  assert.deepStrictEqual(Array.from(pubPrivate.meta.availableSections), ['CS1-4']);
  assert.strictEqual(pubPrivate.items.length, 0);

  // 4. Salted & peppered v3: PBKDF2-HMAC-SHA256 PIN hash + legacy compatibility
  const regSh = ss.getSheetByName('Student Registry');
  assert.ok(String(regSh._data[1][4]).startsWith('v3:'), 'New PIN hashes should use v3: PBKDF2-HMAC-SHA256');
  const stuLogin = ctx.doPost({ postData: { contents: JSON.stringify({ action: 'login', studentNumber: '202600001', pin: '123456' }) } });
  assert.strictEqual(stuLogin.ok, true);
  const stuTok = stuLogin.token;

  // 5. Persistent student revocation survives CacheService eviction
  ctx.revokeStudentSessions_('202600001');
  cache.clear();
  const afterEvict = ctx.doPost({ postData: { contents: JSON.stringify({ action: 'me', token: stuTok }) } });
  assert.strictEqual(afterEvict.ok, false, 'Revoked student token must stay rejected even after CacheService eviction');

  // 6. Drive PNG upload occurs OUTSIDE LockService in signAll
  const stuLogin2 = ctx.doPost({ postData: { contents: JSON.stringify({ action: 'login', studentNumber: '202600001', pin: '123456' }) } });
  const fakePng = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
  events.length = 0;
  const signRes = ctx.doPost({ postData: { contents: JSON.stringify({ action: 'signAll', token: stuLogin2.token, signatureBase64: 'data:image/png;base64,' + fakePng }) } });
  assert.strictEqual(signRes.ok, true);
  assert.ok(events.includes('DRIVE_UPLOAD_OUTSIDE_LOCK'), 'Drive upload must happen outside LockService');
  assert.strictEqual(events.includes('DRIVE_UPLOAD_INSIDE_LOCK'), false, 'Drive upload must NOT happen inside LockService');

  // 7. Per-client Admin lockout prevents single stranger from DoS-ing instructor
  for (let i = 0; i < 6; i++) {
    ctx.doPost({ postData: { contents: JSON.stringify({ action: 'adminLogin', passcode: 'WrongPass99', clientNonce: 'attacker1111' }) } });
  }
  const attackerBlocked = ctx.doPost({ postData: { contents: JSON.stringify({ action: 'adminLogin', passcode: 'AdminV23Pass!', clientNonce: 'attacker1111' }) } });
  assert.strictEqual(attackerBlocked.ok, false);
  const legitAdmin = ctx.doPost({ postData: { contents: JSON.stringify({ action: 'adminLogin', passcode: 'AdminV23Pass!', clientNonce: 'instructor99' }) } });
  assert.strictEqual(legitAdmin.ok, true, 'Legitimate instructor with distinct clientNonce must not be locked out by 5 bad attacker requests');
  const admTok = legitAdmin.token;

  // 8. Roster Grade quick-action works with aliasCode + Midterm/Finals
  const grUpd = ctx.doPost({
    postData: {
      contents: JSON.stringify({
        action: 'adminUpdateGrade',
        adminToken: admTok,
        studentNumber: 'ANON-001',
        courseCode: 'DCIT 21',
        midterm: 94,
        finals: 96,
        finalGrade: 95.0,
        transmuted: '1.25',
        remarks: 'PASSED'
      })
    }
  });
  assert.strictEqual(grUpd.ok, true);
  assert.strictEqual(grUpd.updated, true);
  assert.strictEqual(grUpd.aliasCode, 'ANON-001');
  assert.strictEqual(ss.getSheetByName('Grade Records')._data[1][6], 94);
  assert.strictEqual(ss.getSheetByName('Grade Records')._data[1][7], 96);

  // 9. Section transfer propagates to Grade Records, Signature Approvals & Public Showcase
  const transfer = ctx.doPost({
    postData: {
      contents: JSON.stringify({
        action: 'adminUpsertStudent',
        adminToken: admTok,
        studentNumber: 'ANON-001',
        section: 'CS1-5'
      })
    }
  });
  assert.strictEqual(transfer.ok, true);
  assert.strictEqual(ss.getSheetByName('Grade Records')._data[1][2], 'CS1-5');
  assert.strictEqual(ss.getSheetByName('Signature Approvals')._data[1][3], 'CS1-5');

  // 10. Audit Log pagination returns total & hasMore
  const aud = ctx.doPost({ postData: { contents: JSON.stringify({ action: 'adminListAuditLog', adminToken: admTok, limit: 10, offset: 0 }) } });
  assert.strictEqual(aud.ok, true);
  assert.strictEqual(typeof aud.total, 'number');
  assert.strictEqual(typeof aud.hasMore, 'boolean');

  // 11. System Diagnostics returns 6 structured checks (including Audit Log Integrity Chain)
  const diag = ctx.runSystemDiagnostics(ss);
  assert.strictEqual(diag.ok, true);
  assert.ok(diag.checks.length >= 6, 'Diagnostics should include all 6 readiness checks');
  assert.strictEqual(diag.checks[0].status, 'PASS');

  // 12. Lock contention returns friendly retryable:true JSON instead of generic error
  const ssBusy = makeMockSs();
  const busy = loadContext(ssBusy, { throwOnLock: true });
  busy.ctx.applyAllSystemUpgrades(ssBusy);
  const busyRes = busy.ctx.doPost({ postData: { contents: JSON.stringify({ action: 'adminImportBatch', adminToken: busy.ctx.issueAdminSessionToken_(60), students: [] }) } });
  assert.strictEqual(busyRes.ok, false);
  assert.strictEqual(busyRes.retryable, true);

  // 13. MailApp failure rolls back OTP cooldown so student isn't locked out
  const ssMail = makeMockSs();
  const mailEnv = loadContext(ssMail, { failMail: true });
  mailEnv.ctx.applyAllSystemUpgrades(ssMail);
  mailEnv.ctx.seedSyntheticTestStudent(ssMail);
  ssMail.getSheetByName('Student Registry')._data[1][3] = 'stu@cvsu.edu.ph';
  const otpFail = mailEnv.ctx.doPost({ postData: { contents: JSON.stringify({ action: 'requestOtp', studentNumber: '202600001' }) } });
  assert.strictEqual(otpFail.ok, false);
  assert.strictEqual(mailEnv.cache.has('OTP_COOLDOWN:202600001'), false, 'Failed MailApp must clear OTP cooldown');
  assert.strictEqual(mailEnv.cache.has('OTP_HASH:202600001'), false, 'Failed MailApp must not leave undelivered OTP in cache');

  // 14. Frontend & OOXML v2.3 static contracts
  const html = fs.readFileSync(path.join(ROOT, 'docs', 'grades', 'index.html'), 'utf8');
  const stuJs = fs.readFileSync(path.join(ROOT, 'docs', 'grades', 'js', 'student.js'), 'utf8');
  const appJs = fs.readFileSync(path.join(ROOT, 'docs', 'grades', 'js', 'app.js'), 'utf8');
  const sigJs = fs.readFileSync(path.join(ROOT, 'docs', 'grades', 'js', 'signature.js'), 'utf8');
  const ooxmlJs = fs.readFileSync(path.join(ROOT, 'docs', 'grades', 'ooxml-browser.js'), 'utf8');
  assert.ok(fs.existsSync(path.join(ROOT, 'docs', 'grades', 'sw.js')), 'PWA Service Worker docs/sw.js must exist');
  assert.ok(html.includes('id="sigRedoBtn"'), 'Signature Redo button missing');
  assert.ok(html.includes('id="studentSessionTimer"'), 'Student session timer missing');
  assert.ok(html.includes('id="admGrMid"') && html.includes('id="admGrFin"') && html.includes('id="admLoadGradeBtn"'), 'Admin Grade Correction enhancements missing');
  assert.ok(html.includes('id="admRetryMarkStampedBtn"'), 'Retry Mark Stamped button missing');
  assert.ok(html.includes('id="rosterBulkBar"') && html.includes('id="rosterSelectAllCb"'), 'Bulk Roster toolbar missing');
  assert.ok(html.includes('id="admAuditExportCsvBtn"') && html.includes('id="admAuditLoadMoreBtn"'), 'Audit Log export/pagination missing');
  assert.strictEqual(/<form method="dialog" class="modal-backdrop"><button>close<\/button><\/form>/.test(html), false, 'All modal backdrops must hide duplicate close button from a11y tree');
  assert.ok(stuJs.includes("'1.50': 90.1") && stuJs.includes("'3.00': 70.0"), 'What-If Target Solver must map GPA to minimum percentages');
  assert.ok(appJs.includes('window.top !== window.self'), 'Frame-busting guard missing');
  assert.ok(appJs.includes("serviceWorker.register('./sw.js')"), 'Service Worker registration missing');
  assert.ok(appJs.includes('clearDeepLinkParams'), 'Deep-link query cleanup missing');
  assert.ok(sigJs.includes('redoStroke'), 'Signature Redo handler missing');
  assert.ok(ooxmlJs.includes('ATTENDANCE_FEBRUARY') && ooxmlJs.includes('ATTENDANCE_JULY'), '2nd-sem/Summer attendance patterns missing');
  assert.ok(ooxmlJs.includes('alreadyStampedApprovalIds'), 'Already-stamped approval ID tracking missing');

  console.log('PASS: tests/slice15-v23-fixes-and-ux.test.js (all v2.3 audit remediation & UX checks passed)');
})();
