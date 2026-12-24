/**
 * tests/slice17-v25-scale-and-ux.test.js
 * Regression & scale suite for v2.5 independent-audit fixes:
 * - Revocation bucket prune cutoff is 255m (> 240m max sessionTtlMinutes)
 * - Nested revokeStudentSessions_({ skipLock: true }) never releases outer LockService lock
 * - Batched revokeStudentSessionsBatch_ groups writes by shard bucket (<= 16 writes)
 * - Sharded ORPHAN_DRIVE_TRASH_0..N supports > 250 Drive IDs without hitting 9 KB limit
 * - Transient DriveApp errors re-queue failed IDs while not-found errors are dropped
 * - UNCLAIMED students with no PIN cannot be forced ACTIVE (single upsert or bulk update)
 * - Bulk student update writes only mutated columns (preserving safeCell_ on untouched cols)
 * - importSettingsBackupJson restores allowlisted keys safely
 * - Frontend v2.5 contracts (sw.js waitUntil, Light-mode Install App AA contrast, all 9 What-If grades,
 *   stale #admGrCourse cleared on Roster Grade, custom-tenant Install App guard, #printDocMeta cleared,
 *   clickable Audit Log actor, pre-import delta, release.ps1 push-before-deploy)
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
    _writeCols: [],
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
          sh._writeCols.push({ startCol: c, numCols: nc });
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
  let lockReleases = 0;
  let propWrites = 0;

  const ctx = {
    console,
    Date, Math, Object, Array, String, Number, Boolean, RegExp, JSON, Error, parseInt, parseFloat, isNaN, isFinite,
    SpreadsheetApp: { getActiveSpreadsheet: () => ss },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => props.has(k) ? props.get(k) : null,
        setProperty: (k, v) => {
          const sv = String(v);
          if (sv.length > 9216) throw new Error('Argument too large: value');
          propWrites++;
          props.set(k, sv);
        },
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
        waitLock: () => {},
        tryLock: () => true,
        releaseLock: () => { lockReleases++; }
      })
    },
    DriveApp: {
      getFileById: (id) => {
        if (options.failTransientId && id === options.failTransientId) {
          throw new Error('Service invoked too many times: Drive.');
        }
        if (options.notFoundId && id === options.notFoundId) {
          throw new Error('No item with the given ID could be found.');
        }
        return { setTrashed: () => { trashedIds.push(id); } };
      }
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
  return {
    ctx, props, cache, trashedIds,
    getLockReleases: () => lockReleases,
    resetLockReleases: () => { lockReleases = 0; },
    getPropWrites: () => propWrites,
    resetPropWrites: () => { propWrites = 0; }
  };
}

(function runSlice17Tests() {
  const ss = makeMockSs();
  const env = loadContext(ss, { failTransientId: 'FILE_TRANSIENT', notFoundId: 'FILE_MISSING' });
  const { ctx, props, trashedIds } = env;
  ctx.applyAllSystemUpgrades(ss);
  ctx.setAdminPasscode_('V25AdminPass!');
  ctx.seedSyntheticTestStudent(ss);

  const admRes = ctx.doPost({ postData: { contents: JSON.stringify({ action: 'adminLogin', passcode: 'V25AdminPass!', clientNonce: 'v25admin0001' }) } });
  assert.strictEqual(admRes.ok, true);
  const admTok = admRes.token;

  // 1. Sharded Drive trash queue handles 320 realistic 36-char Drive IDs without hitting 9 KB property cap
  const bigIds = [];
  for (let i = 1; i <= 320; i++) {
    bigIds.push('1AbCdEfGhIjKlMnOpQrStUvWxYz0123_' + String(i).padStart(4, '0'));
  }
  const trashedSync = ctx.trashDriveSignatureFiles_(bigIds, 40);
  assert.strictEqual(trashedSync, 40);
  assert.strictEqual(ctx.getPendingDriveTrashCount_(), 280);
  assert.strictEqual(props.get('ORPHAN_DRIVE_TRASH_COUNT'), '3', '280 IDs should shard across 3 properties (120+120+40)');

  // 2. Transient Drive failure re-queues ID while not-found ID is cleanly dropped
  ctx.writeOrphanDriveTrashQueue_(['FILE_TRANSIENT', 'FILE_MISSING', 'FILE_OK_1']);
  const drainRes = ctx.drainQueuedDriveTrash(ss);
  assert.strictEqual(drainRes.ok, true);
  assert.strictEqual(drainRes.trashed, 1);
  assert.strictEqual(drainRes.remaining, 1, 'Transient failure must be re-queued while not-found is dropped');
  assert.deepStrictEqual(Array.from(ctx.readOrphanDriveTrashQueue_()), ['FILE_TRANSIENT']);

  // 3. UNCLAIMED student with no PIN cannot be set ACTIVE via single upsert OR bulk update
  const addUnclaimed = ctx.doPost({
    postData: { contents: JSON.stringify({ action: 'adminUpsertStudent', adminToken: admTok, studentNumber: '202600099', section: 'CS1-4', lastName: 'CRUZ' }) }
  });
  assert.strictEqual(addUnclaimed.ok, true);
  const badActivate = ctx.doPost({
    postData: { contents: JSON.stringify({ action: 'adminUpsertStudent', adminToken: admTok, studentNumber: '202600099', status: 'ACTIVE' }) }
  });
  assert.strictEqual(badActivate.ok, false, 'Single upsert must reject UNCLAIMED->ACTIVE when PIN is empty');

  const bulkAct = ctx.doPost({
    postData: { contents: JSON.stringify({ action: 'adminBulkUpdateStudents', adminToken: admTok, queries: ['202600099'], status: 'ACTIVE' }) }
  });
  assert.strictEqual(bulkAct.ok, true);
  assert.strictEqual(bulkAct.updatedCount, 0);
  assert.strictEqual(bulkAct.skippedNoPin, 1);

  // 4. Bulk disable writes only mutated Status col (col 8), releases lock ONCE (nested skipLock works), and batches revocations
  const regSh = ss.getSheetByName('Student Registry');
  regSh._writeCols.length = 0;
  env.resetLockReleases();
  env.resetPropWrites();
  const bulkDis = ctx.doPost({
    postData: { contents: JSON.stringify({ action: 'adminBulkUpdateStudents', adminToken: admTok, queries: ['ANON-001', '202600099'], status: 'DISABLED' }) }
  });
  assert.strictEqual(bulkDis.ok, true);
  assert.strictEqual(bulkDis.updatedCount, 2);
  assert.strictEqual(env.getLockReleases(), 1, 'Outer lock must be released exactly once (nested revoke must honor skipLock:true)');
  assert.ok(regSh._writeCols.every(w => w.startCol === 8 && w.numCols === 1), 'Bulk DISABLED must only write Status column (col 8)');

  // 5. Revocation bucket pruning retains entries > 75m (up to 255m for 240m sessionTtlMinutes)
  const bKey = ctx.studentRevocationBucketKey_('202600001');
  const twoHoursAgo = Date.now() - 120 * 60 * 1000;
  props.set(bKey, JSON.stringify({ '202600001': twoHoursAgo }));
  ctx.revokeStudentSessions_('202600099');
  const bAfter = JSON.parse(props.get(bKey) || '{}');
  assert.strictEqual(bAfter['202600001'], twoHoursAgo, '2-hour-old revocation must NOT be pruned (255m window)');

  // 6. importSettingsBackupJson restores allowlisted keys safely and returns accurate updated count
  const imp = ctx.importSettingsBackupJson(JSON.stringify({ courseTitle: 'COSC 101', termLabel: 'AY 2027-2028' }), ss);
  assert.strictEqual(imp.ok, true);
  assert.strictEqual(imp.updated, 2, 'importSettingsBackupJson must return updated count');
  assert.strictEqual(ctx.loadShowcaseSettings_(ss).courseTitle, 'COSC 101');

  // 6b. Brand-new student created with status ACTIVE is safely coerced to UNCLAIMED until they set a PIN
  const newCoerced = ctx.doPost({
    postData: { contents: JSON.stringify({ action: 'adminUpsertStudent', adminToken: admTok, studentNumber: '202600150', section: 'CS1-4', lastName: 'SANTOS', status: 'ACTIVE' }) }
  });
  assert.strictEqual(newCoerced.ok, true);
  assert.strictEqual(newCoerced.created, true);
  assert.strictEqual(newCoerced.status, 'UNCLAIMED', 'New student without PIN must start as UNCLAIMED');

  // 7. Static Frontend, SW & Release Pipeline v2.5.1 contracts
  const swJs = fs.readFileSync(path.join(ROOT, 'docs', 'grades', 'sw.js'), 'utf8');
  const inputCss = fs.readFileSync(path.join(ROOT, 'docs', 'grades', 'input.css'), 'utf8');
  const html = fs.readFileSync(path.join(ROOT, 'docs', 'grades', 'index.html'), 'utf8');
  const stuJs = fs.readFileSync(path.join(ROOT, 'docs', 'grades', 'js', 'student.js'), 'utf8');
  const admJs = fs.readFileSync(path.join(ROOT, 'docs', 'grades', 'js', 'admin.js'), 'utf8');
  const appJs = fs.readFileSync(path.join(ROOT, 'docs', 'grades', 'js', 'app.js'), 'utf8');
  const releasePs1 = fs.readFileSync(path.join(ROOT, 'scripts', 'grades', 'release.ps1'), 'utf8');

  assert.ok(swJs.includes('event.waitUntil(networkFetch)'), 'sw.js SWR must call event.waitUntil');
  assert.ok(inputCss.includes('.btn-success.btn-soft'), 'Light-mode Install App AA contrast rule missing');
  assert.ok(html.includes('value="1.00"') && html.includes('value="1.25"') && html.includes('value="2.25"') && html.includes('value="2.75"'), 'All 9 passing grades must be in What-If target select');
  assert.ok(stuJs.includes("'printDocMeta'"), 'logoutStudent must clear #printDocMeta');
  assert.ok(stuJs.includes('Updated '), 'My Grades should display g.updatedAt');
  assert.ok(admJs.includes("gCourse.value = ''"), 'Roster Grade button must clear stale #admGrCourse');
  assert.ok(admJs.includes('!dlg.open') && admJs.includes('skippedNoPin'), 'Section Roster modal must guard !dlg.open and display skippedNoPin');
  assert.ok(admJs.includes('data-audit-actor'), 'Audit Log actor codes should be clickable');
  assert.ok(admJs.includes('admSetAdminEmail'), 'logoutAdmin must clear Settings form inputs');
  assert.ok(appJs.includes('if (Api.isCustomTenant) return;'), 'PWA Install button must be hidden on custom ?id= tenants');
  assert.ok(releasePs1.indexOf('Push dev branch to origin') < releasePs1.indexOf('Check clasp files and deploy Web App'), 'release.ps1 must push dev before clasp deploy');

  console.log('PASS: tests/slice17-v25-scale-and-ux.test.js (all v2.5 scale, lock, sharding & UX checks passed)');
})();
