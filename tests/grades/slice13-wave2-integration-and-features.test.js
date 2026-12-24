/**
 * tests/slice13-wave2-integration-and-features.test.js
 * End-to-end integration tests for Wave 2 fixes & features:
 * - DOC_TYPE_PATTERNS object matching + exact stampedApprovalIds contract
 * - generateInitialPins / generatePins option support
 * - lectureItems/labItems breakdown schema support in student.js
 * - Fail-closed Verify Hash on signup, global OTP burst cap, persistent Admin revocation
 * - Drive signature PNG disposal on replaceAll / archiveAndReset / rejectSignature
 * - adminPreviewSignature / adminRejectSignature / adminUpsertStudent / adminUpdateGrade / getMySignature / health
 * - togglePortalSetting quick-toggle, portalNotice announcement, WCAG keyboard navigation & sr-only file input
 */
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..', '..');

function makeMockSheet(name) {
  const data = [];
  return {
    getName: () => name,
    getSheetId: () => 123,
    getLastRow: () => data.length,
    getLastColumn: () => (data[0] ? data[0].length : 0),
    setFrozenRows: () => {},
    deleteRow(idx) { data.splice(idx - 1, 1); },
    getRange(row, col, numRows, numCols) {
      return {
        getValues() {
          const out = [];
          for (let r = 0; r < numRows; r++) {
            const src = data[row - 1 + r] || [];
            const line = [];
            for (let c = 0; c < numCols; c++) line.push(src[col - 1 + c] !== undefined ? src[col - 1 + c] : '');
            out.push(line);
          }
          return out;
        },
        setValues(vals) {
          for (let r = 0; r < vals.length; r++) {
            const ri = row - 1 + r;
            while (data.length <= ri) data.push([]);
            for (let c = 0; c < vals[r].length; c++) data[ri][col - 1 + c] = vals[r][c];
          }
        },
        clearContent() {
          for (let r = 0; r < numRows; r++) {
            const ri = row - 1 + r;
            if (data[ri]) for (let c = 0; c < numCols; c++) data[ri][col - 1 + c] = '';
          }
          while (data.length > 1 && data[data.length - 1].every(v => v === '')) data.pop();
        }
      };
    },
    appendRow(row) { data.push(row.slice()); },
    _rows: data
  };
}

function makeMockSs() {
  const sheets = {};
  return {
    getSheetByName: n => sheets[n] || null,
    insertSheet(n) { const sh = makeMockSheet(n); sheets[n] = sh; return sh; },
    toast: () => {},
    _sheets: sheets
  };
}

function loadContext(ss) {
  const props = {};
  const cache = {};
  const trashedIds = [];
  const ctx = {
    console, Date, Math, JSON, Object, Array, String, Number, Boolean, RegExp, Set, Map, Error, parseInt, parseFloat, isNaN, isFinite,
    SpreadsheetApp: { getActiveSpreadsheet: () => ss },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: k => (k in props ? props[k] : null),
        setProperty: (k, v) => { props[k] = String(v); }
      })
    },
    CacheService: {
      getScriptCache: () => ({
        get: k => (k in cache ? cache[k] : null),
        put: (k, v) => { cache[k] = String(v); },
        remove: k => { delete cache[k]; }
      })
    },
    LockService: { getScriptLock: () => ({ waitLock: () => {}, releaseLock: () => {} }) },
    DriveApp: {
      getFileById: id => ({
        getBlob: () => ({ getBytes: () => [0x89, 0x50, 0x4E, 0x47] }),
        setTrashed: v => { if (v) trashedIds.push(id); }
      })
    },
    Utilities: {
      getUuid: () => crypto.randomUUID(),
      computeHmacSha256Signature: (msg, sec) => Array.from(crypto.createHmac('sha256', sec).update(msg).digest()),
      base64Encode: bytes => Buffer.from(bytes).toString('base64'),
      base64EncodeWebSafe: s => Buffer.from(String(s), 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''),
      base64DecodeWebSafe: s => Array.from(Buffer.from(String(s).replace(/-/g, '+').replace(/_/g, '/'), 'base64')),
      newBlob: bytes => ({ getDataAsString: () => Buffer.from(bytes).toString('utf8') })
    }
  };
  vm.createContext(ctx);
  ['apps_script/grades/00_Config.js', 'apps_script/grades/01_Settings.js', 'apps_script/grades/02_DataSanitizer.js', 'apps_script/grades/03_SetupAndUpgrades.js', 'apps_script/grades/04_AuthAndSignatures.js', 'apps_script/grades/05_WebAppEndpoints.js', 'apps_script/grades/06_AdminApi.js']
    .forEach(f => vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), ctx, { filename: f }));
  return { ctx, cache, props, trashedIds };
}

(function runSlice13Tests() {
  const ss = makeMockSs();
  const { ctx, cache, trashedIds } = loadContext(ss);
  ctx.setAdminPasscode_('Wave2Admin2026');
  ctx.applyAllSystemUpgrades(ss);

  // 1. Health endpoint
  const health = ctx.doGet({ parameter: { action: 'health' } });
  assert.strictEqual(health.ok, true);
  assert.strictEqual(health.sheetsReady, true);
  assert.strictEqual('hasAdminPasscode' in health, false, 'Public health endpoint must not disclose hasAdminPasscode');

  // 2. Persistent admin revocation survives CacheService eviction
  const admLogin = ctx.doPost({ postData: { contents: JSON.stringify({ action: 'adminLogin', passcode: 'Wave2Admin2026' }) } });
  assert.strictEqual(admLogin.ok, true);
  const oldAdmTok = admLogin.token;
  ctx.revokeAdminSessions_();
  delete cache['REVOKED_BEFORE:ADMIN']; // Simulate LRU eviction from CacheService
  const afterEvict = ctx.doPost({ postData: { contents: JSON.stringify({ action: 'adminOverview', adminToken: oldAdmTok }) } });
  assert.strictEqual(afterEvict.ok, false, 'Admin revocation must survive CacheService eviction via PropertiesService');

  // Re-login for Admin API tests
  const admLogin2 = ctx.doPost({ postData: { contents: JSON.stringify({ action: 'adminLogin', passcode: 'Wave2Admin2026' }) } });
  const admTok = admLogin2.token;

  // 3. Fail-closed Verify Hash on signup
  const regSh = ss.getSheetByName('Student Registry');
  regSh.appendRow(['202600888', 'ST-88888', 'CS1-4', '', '', '', '', 'UNCLAIMED', '']);
  const failOpenCheck = ctx.handleStudentSignup_(ss, {
    studentNumber: '202600888', section: 'CS1-4', lastName: 'ANYNAME', email: 'test@cvsu.edu.ph', pin: '112233'
  });
  assert.strictEqual(failOpenCheck.ok, false, 'Signup must fail closed when Verify Hash is empty');

  // 4. Single-Student Upsert & Single-Grade Update & Preview/Reject Signature
  const upStu = ctx.doPost({
    postData: { contents: JSON.stringify({ action: 'adminUpsertStudent', adminToken: admTok, studentNumber: '202600777', section: 'CS1-4', lastName: 'DELACRUZ', status: 'ACTIVE' }) }
  });
  assert.strictEqual(upStu.ok, true);
  assert.strictEqual(upStu.created, true);

  const upGr = ctx.doPost({
    postData: { contents: JSON.stringify({ action: 'adminUpdateGrade', adminToken: admTok, studentNumber: '202600777', courseCode: 'DCIT 21', lecture: '91', laboratory: '94', finalGrade: '92.2', transmuted: '1.50', remarks: 'PASSED' }) }
  });
  assert.strictEqual(upGr.ok, true);

  // Attach fake Drive signature to 202600777 and test Preview + Reject (disposes Drive PNG!)
  regSh._rows[regSh._rows.length - 1][5] = 'DRV_SIG_777';
  const prevSig = ctx.doPost({ postData: { contents: JSON.stringify({ action: 'adminPreviewSignature', adminToken: admTok, query: '202600777' }) } });
  assert.strictEqual(prevSig.ok, true);
  assert.ok(prevSig.dataUrl.startsWith('data:image/png;base64,'));

  const rejSig = ctx.doPost({ postData: { contents: JSON.stringify({ action: 'adminRejectSignature', adminToken: admTok, query: '202600777' }) } });
  assert.strictEqual(rejSig.ok, true);
  assert.ok(trashedIds.includes('DRV_SIG_777'), 'Rejecting signature must trash Drive PNG');

  // 5. Portal Announcement Notice & Sidebar Quick-Toggle
  const updNotice = ctx.doPost({
    postData: { contents: JSON.stringify({ action: 'adminUpdateSettings', adminToken: admTok, settings: { portalNotice: 'Sign CEIT forms by Friday 5 PM.' } }) }
  });
  assert.strictEqual(updNotice.ok, true);
  assert.strictEqual(updNotice.settings.portalNotice, 'Sign CEIT forms by Friday 5 PM.');
  const pubPayload = ctx.doGet({});
  assert.strictEqual(pubPayload.meta.portalNotice, 'Sign CEIT forms by Friday 5 PM.');

  const tog = ctx.togglePortalSetting('requireSignatureBeforeGrades', ss);
  assert.strictEqual(tog.ok, true);
  assert.strictEqual(tog.value, 'false');

  // 6. Tighten safeCell_ against leading space/newline formula injection & NFD Ñ folding
  assert.strictEqual(ctx.safeCell_(' =SUM(A1:A2)'), "' =SUM(A1:A2)");
  assert.strictEqual(ctx.safeCell_('\n+1+1'), "'\n+1+1");
  assert.strictEqual(ctx.normalizeLastName_('Peña'), 'PENA', 'Filipino Ñ must NFD-fold to N');

  // 6b. Disabled/Unclaimed accounts must be rejected in login & authenticated handlers
  regSh.appendRow(['202600999', 'ST-99999', 'CS1-4', 'dis@cvsu.edu.ph', ctx.hashPin_('202600999', '123456'), '', '', 'DISABLED', ctx.hashLastName_('202600999', 'TEST')]);
  const disLogin = ctx.handleStudentLogin_(ss, { studentNumber: '202600999', pin: '123456' });
  assert.strictEqual(disLogin.ok, false);
  assert.strictEqual(disLogin.token, undefined, 'Disabled student must never receive a token');
  const disSign = ctx.handleSignAll_(ss, '202600999', {});
  assert.strictEqual(disSign.ok, false, 'Disabled student must be blocked from signAll');

  // 6c. adminImportBatch returns addedStudentNumbers for accurate PIN handout CSV
  const impRes = ctx.handleAdminImportBatch_(ss, {
    mode: 'append',
    students: [{ studentNumber: '202600555', aliasCode: 'ST-55555', section: 'CS1-4', lastName: 'SANTOS', initialPin: '246810' }],
    grades: []
  });
  assert.strictEqual(impRes.ok, true);
  assert.ok(Array.from(impRes.addedStudentNumbers).includes('202600555'));

  // 7. Frontend integration contracts (DOC_TYPE_PATTERNS object lookup, generateInitialPins, lectureItems + normWeight, WCAG, dark-mode sig preview)
  const ooxmlSrc = fs.readFileSync(path.join(ROOT, 'docs', 'grades', 'ooxml-browser.js'), 'utf8');
  const adminSrc = fs.readFileSync(path.join(ROOT, 'docs', 'grades', 'js', 'admin.js'), 'utf8');
  const studentSrc = fs.readFileSync(path.join(ROOT, 'docs', 'grades', 'js', 'student.js'), 'utf8');
  const appSrc = fs.readFileSync(path.join(ROOT, 'docs', 'grades', 'js', 'app.js'), 'utf8');
  const htmlSrc = fs.readFileSync(path.join(ROOT, 'docs', 'grades', 'index.html'), 'utf8');

  assert.ok(adminSrc.includes('Object.keys(pats)'), 'admin.js must iterate DOC_TYPE_PATTERNS as an Object');
  assert.ok(adminSrc.includes('generateInitialPins: genPins'), 'admin.js must pass generateInitialPins');
  assert.ok(adminSrc.includes('out.stampedApprovalIds'), 'admin.js must mark only exact stampedApprovalIds');
  assert.ok(adminSrc.includes('addedStudentNumbers'), 'admin.js must scope PIN handout CSV to newly added students');
  assert.ok(ooxmlSrc.includes('stampedApprovalIds'), 'ooxml-browser.js stampDocx must return stampedApprovalIds');
  assert.ok(studentSrc.includes('bd.lectureItems') && studentSrc.includes('bd.labItems') && studentSrc.includes('normWeight'), 'student.js must normalize lectureItems/labItems weights');
  assert.ok(appSrc.includes('ArrowRight') && appSrc.includes('ArrowLeft'), 'app.js must support WCAG arrow-key tab navigation');
  assert.ok(htmlSrc.includes('id="sigFileInput" type="file" accept="image/png,image/jpeg" class="sr-only"'), '#sigFileInput must use sr-only for keyboard reachability');
  assert.ok(htmlSrc.includes('name="referrer" content="no-referrer"'), 'no-referrer meta tag must exist');
  assert.ok(htmlSrc.includes('bg-white text-slate-600'), 'Signature preview box must use bg-white for dark-mode contrast');
  assert.ok(htmlSrc.includes('id="admTab_overview"') && htmlSrc.includes('id="sigInspectModal"'), 'Admin 4-tab layout and Signature Lightbox must exist');
  assert.ok(fs.existsSync(path.join(ROOT, 'docs', 'grades', 'manifest.json')), 'PWA manifest.json must exist');

  console.log('PASS: tests/slice13-wave2-integration-and-features.test.js (all Wave 2 & Wave 3 integration, security, WCAG & feature checks passed)');
})();
