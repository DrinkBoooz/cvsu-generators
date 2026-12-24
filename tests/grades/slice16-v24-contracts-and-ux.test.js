/**
 * tests/slice16-v24-contracts-and-ux.test.js
 * Regression & contract suite for v2.4 post-audit fixes:
 * - adminLookupStudent returns found, student, grades + legacy flat fields (Load Current Grade fix)
 * - adminBulkUpdateStudents updates multiple students in a single batch call & revokes sessions
 * - Sharded student revocation buckets (STU_REV_B0..B15) survive CacheService eviction
 * - Drive orphan trash queue (>40 files) + adminDrainTrashQueue + pendingTrashCount in overview
 * - Non-private getPublicShowcaseData_ includes meta.availableSections
 * - runSystemDiagnostics has zero em-dashes, checks isTrashed(), Grade Records & Audit Log
 * - docs/sw.js network-first navigation fallback + v2.4 cache
 * - scripts/release.ps1 stages tracked changes alongside -Files + fails on unstaged tracked files
 * - CI concurrency + pinned action SHAs + dependabot.yml + Frontend v2.4 UX contracts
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
    getName: () => name,
    getLastRow: () => sh._data.length,
    getLastColumn: () => sh._data.reduce((m, r) => Math.max(m, r.length), 0),
    getMaxRows: () => 2000,
    getSheetId: () => 101,
    getFilter: () => null,
    getBandings: () => [],
    setFrozenRows: () => {}, setTabColor: () => {}, setColumnWidth: () => {}, setRowHeight: () => {}, setConditionalFormatRules: () => {},
    appendRow: (row) => { sh._data.push(row.slice()); },
    deleteRow: (idx) => { sh._data.splice(idx - 1, 1); },
    getRange: (r, c, numR, numC) => {
      if (typeof r === 'string') {
        return { setDataValidation: () => {}, setFontWeight: () => {}, setBackground: () => {}, setFontColor: () => {}, setValues: () => {}, clearContent: () => {}, clearFormat: () => {} };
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
            for (let j = 0; j < vals[i].length; j++) sh._data[r - 1 + i][c - 1 + j] = vals[i][j];
          }
        },
        clearContent: () => {
          for (let i = 0; i < nr; i++) {
            if (sh._data[r - 1 + i]) for (let j = 0; j < nc; j++) sh._data[r - 1 + i][c - 1 + j] = '';
          }
          while (sh._data.length > 0 && sh._data[sh._data.length - 1].every(v => v === '')) sh._data.pop();
        },
        clearFormat: () => {}, createFilter: () => ({}),
        applyRowBanding: () => ({ setHeaderRowColor: function () { return this; }, setFirstRowColor: function () { return this; }, setSecondRowColor: function () { return this; } }),
        setWrap: () => {}, setVerticalAlignment: () => {}, setFontWeight: () => {}, setBackground: () => {}, setFontColor: () => {}, setFontSize: () => {}, setHorizontalAlignment: () => {}, setNumberFormat: () => {}, setDataValidation: () => {}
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
      getScriptLock: () => ({ waitLock: () => {}, tryLock: () => true, releaseLock: () => {} })
    },
    DriveApp: {
      getFolderById: (id) => ({ getId: () => id, getName: () => 'GradeShowcase_Signatures', isTrashed: () => Boolean(options.folderTrashed) }),
      getFileById: (id) => ({ setTrashed: () => { trashedIds.push(id); } })
    },
    MailApp: { getRemainingDailyQuota: () => 90 },
    Utilities: {
      getUuid: () => crypto.randomUUID(),
      computeHmacSha256Signature: (payload, secret) => Array.from(crypto.createHmac('sha256', secret).update(payload).digest()),
      base64EncodeWebSafe: (s) => Buffer.from(String(s), 'utf8').toString('base64url'),
      base64DecodeWebSafe: (s) => Buffer.from(String(s), 'base64url'),
      base64Decode: (s) => Array.from(Buffer.from(String(s), 'base64')),
      base64Encode: (b) => Buffer.from(b).toString('base64'),
      newBlob: (bytes) => ({ getDataAsString: () => Buffer.from(bytes).toString('utf8') })
    }
  };
  vm.createContext(ctx);
  ['apps_script/grades/00_Config.js', 'apps_script/grades/01_Settings.js', 'apps_script/grades/02_DataSanitizer.js', 'apps_script/grades/03_SetupAndUpgrades.js', 'apps_script/grades/04_AuthAndSignatures.js', 'apps_script/grades/05_WebAppEndpoints.js', 'apps_script/grades/06_AdminApi.js'].forEach(f => {
    vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), ctx, { filename: f });
  });
  return { ctx, props, cache, trashedIds };
}

(function runSlice16Tests() {
  const ss = makeMockSs();
  const { ctx, props, cache, trashedIds } = loadContext(ss);
  ctx.applyAllSystemUpgrades(ss);
  ctx.setAdminPasscode_('V24AdminPass!');
  ctx.seedSyntheticTestStudent(ss);

  const admRes = ctx.doPost({ postData: { contents: JSON.stringify({ action: 'adminLogin', passcode: 'V24AdminPass!', clientNonce: 'v24admin0001' }) } });
  assert.strictEqual(admRes.ok, true);
  const admTok = admRes.token;

  // 1. adminLookupStudent returns found, student, grades AND legacy flat fields
  const lookup = ctx.doPost({ postData: { contents: JSON.stringify({ action: 'adminLookupStudent', adminToken: admTok, query: 'ANON-001' }) } });
  assert.strictEqual(lookup.ok, true);
  assert.strictEqual(lookup.found, true);
  assert.strictEqual(lookup.aliasCode, 'ANON-001');
  assert.strictEqual(lookup.student.aliasCode, 'ANON-001');
  assert.strictEqual(Array.isArray(lookup.grades), true);
  assert.strictEqual(lookup.grades.length, 1);
  assert.strictEqual(lookup.grades[0].courseCode, 'DCIT 21');
  assert.strictEqual(lookup.grades[0].midterm, 93);

  // 2. adminBulkUpdateStudents updates multiple students in 1 batch call & revokes sessions
  ctx.doPost({ postData: { contents: JSON.stringify({ action: 'adminUpsertStudent', adminToken: admTok, studentNumber: '202600002', section: 'CS1-4', lastName: 'REYES' }) } });
  const stuLogin = ctx.doPost({ postData: { contents: JSON.stringify({ action: 'login', studentNumber: '202600001', pin: '123456' }) } });
  assert.strictEqual(stuLogin.ok, true);

  const bulk = ctx.doPost({ postData: { contents: JSON.stringify({ action: 'adminBulkUpdateStudents', adminToken: admTok, queries: ['ANON-001', '202600002'], status: 'DISABLED' }) } });
  assert.strictEqual(bulk.ok, true);
  assert.strictEqual(bulk.updatedCount, 2);

  // 3. Sharded student revocation bucket survives CacheService eviction
  const bucketKey = ctx.studentRevocationBucketKey_('202600001');
  assert.ok(/^STU_REV_B\d+$/.test(bucketKey), 'Expected sharded bucket key STU_REV_B0..15');
  assert.ok(props.has(bucketKey), 'Sharded revocation bucket must be written to PropertiesService');
  cache.clear();
  const afterEvict = ctx.doPost({ postData: { contents: JSON.stringify({ action: 'me', token: stuLogin.token }) } });
  assert.strictEqual(afterEvict.ok, false, 'Revoked student token must stay rejected via sharded bucket');

  // 4. Drive orphan trash queue (>40 files) + adminDrainTrashQueue + pendingTrashCount
  const manyIds = [];
  for (let i = 1; i <= 55; i++) manyIds.push('FILE_' + i);
  const trashedNow = ctx.trashDriveSignatureFiles_(manyIds, 40);
  assert.strictEqual(trashedNow, 40);
  assert.strictEqual(ctx.getPendingDriveTrashCount_(), 15);
  const ov = ctx.doPost({ postData: { contents: JSON.stringify({ action: 'adminOverview', adminToken: admTok }) } });
  assert.strictEqual(ov.pendingTrashCount, 15);
  const drained = ctx.doPost({ postData: { contents: JSON.stringify({ action: 'adminDrainTrashQueue', adminToken: admTok }) } });
  assert.strictEqual(drained.ok, true);
  assert.strictEqual(drained.trashed, 15);
  assert.strictEqual(drained.remaining, 0);
  assert.strictEqual(trashedIds.length, 55);

  // 5. Non-private getPublicShowcaseData_ includes meta.availableSections
  const setSh = ss.getSheetByName('Settings');
  for (let r = 0; r < setSh._data.length; r++) {
    if (setSh._data[r][0] === 'publicBoardMode') setSh._data[r][1] = 'fullAnonymized';
  }
  const pubFull = ctx.doGet({});
  assert.deepStrictEqual(Array.from(pubFull.meta.availableSections), ['CS1-4']);

  // 6. runSystemDiagnostics: zero em-dashes, checks isTrashed(), Grade Records & Audit Log
  const ssTrash = makeMockSs();
  const tEnv = loadContext(ssTrash, { folderTrashed: true });
  tEnv.ctx.applyAllSystemUpgrades(ssTrash);
  const tSet = ssTrash.getSheetByName('Settings');
  for (let r = 0; r < tSet._data.length; r++) {
    if (tSet._data[r][0] === 'signatureDriveFolderId') tSet._data[r][1] = 'TRASHED_FOLDER';
  }
  const diag = tEnv.ctx.runSystemDiagnostics(ssTrash);
  assert.strictEqual(diag.ok, true);
  const diagText = JSON.stringify(diag.checks);
  assert.strictEqual(diagText.includes('\u2014'), false, 'Diagnostics output must not contain em-dashes (AGENTS.md 7.3)');
  const driveCheck = diag.checks.find(c => c.name === 'Drive Signature Folder');
  assert.strictEqual(driveCheck.status, 'FAIL', 'Trashed Drive folder must report FAIL');

  // 7. Static & CI/CD contracts
  const swJs = fs.readFileSync(path.join(ROOT, 'docs', 'grades', 'sw.js'), 'utf8');
  const releasePs1 = fs.readFileSync(path.join(ROOT, 'scripts', 'grades', 'release.ps1'), 'utf8');
  const ciYml = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'ci.yml'), 'utf8');
  const html = fs.readFileSync(path.join(ROOT, 'docs', 'grades', 'index.html'), 'utf8');
  const appJs = fs.readFileSync(path.join(ROOT, 'docs', 'grades', 'js', 'app.js'), 'utf8');
  const sigJs = fs.readFileSync(path.join(ROOT, 'docs', 'grades', 'js', 'signature.js'), 'utf8');
  const admJs = fs.readFileSync(path.join(ROOT, 'docs', 'grades', 'js', 'admin.js'), 'utf8');

  assert.ok(swJs.includes("req.mode === 'navigate'") && swJs.includes("caches.match('./index.html')"), 'sw.js must use network-first navigation with index.html fallback');
  assert.ok(releasePs1.includes('[switch]$OnlyFiles') && releasePs1.includes('Unstaged tracked changes remain'), 'release.ps1 must stage tracked edits alongside -Files');
  assert.ok(ciYml.includes('concurrency:') && /actions\/checkout@[0-9a-f]{40}\b/.test(ciYml) && /actions\/setup-node@[0-9a-f]{40}\b/.test(ciYml), 'ci.yml must include concurrency and pinned SHA');
  assert.ok(fs.existsSync(path.join(ROOT, '.github', 'dependabot.yml')), 'dependabot.yml must exist');
  assert.ok(html.includes('id="pwaInstallBtn"') && html.includes('id="admTrashQueueBanner"') && html.includes('id="admAuditQuickChips"'), 'v2.4 HTML elements missing');
  assert.ok(appJs.includes("addEventListener('offline'") && appJs.includes('beforeinstallprompt'), 'Offline banner & PWA install missing');
  assert.ok(sigJs.includes("key === 'z'") && sigJs.includes("key === 'y'"), 'Signature Ctrl+Z/Y shortcuts missing');
  const rosterSectionCode = admJs.slice(admJs.indexOf('async function openSectionRosterModal'), admJs.indexOf('function copyUnsignedReminderTemplate'));
  assert.ok(rosterSectionCode.includes('colspan="8"') && !rosterSectionCode.includes('colspan="7"'), 'Roster modal must use colspan="8" everywhere');

  console.log('PASS: tests/slice16-v24-contracts-and-ux.test.js (all v2.4 contract, CI/CD & UX checks passed)');
})();
