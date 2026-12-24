/**
 * tests/attendance/code-gs.test.js
 * Node vm harness verifying apps_script/attendance/Code.gs (A-BE-01..A-BE-09).
 * Uses 100% synthetic data. Zero Google credentials or network calls required.
 */
'use strict';

const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const CODE_GS_PATH = path.resolve(__dirname, '../../apps_script/attendance/Code.gs');
const codeSrc = fs.readFileSync(CODE_GS_PATH, 'utf8');

function createHarness(initialSheets, initialProps) {
  const sheets = {};
  Object.keys(initialSheets || {}).forEach((name) => {
    sheets[name] = initialSheets[name].map((r) => r.slice());
  });
  const propsStore = Object.assign({ SECRET_SALT: 'SYNTHETIC_SALT_0123456789ABCDEF', USHER_PIN: '654321' }, initialProps || {});
  const cacheStore = {};
  let batchSetValuesCalls = 0;

  let sheetIdSeq = 100;
  const sheetIds = {};
  let sharingAccess = 'PRIVATE';

  function makeSheet(name) {
    if (!sheetIds[name]) sheetIds[name] = sheetIdSeq++;
    const rows = sheets[name];
    return {
      getName: () => name,
      getSheetId: () => sheetIds[name],
      getLastRow: () => rows.length,
      getLastColumn: () => rows.reduce((m, r) => Math.max(m, r.length), 0),
      appendRow: (r) => { rows.push(r.slice()); },
      clear: () => { rows.length = 0; },
      deleteRows: (startRow, count) => { rows.splice(startRow - 1, count); },
      getDataRange: () => ({ getValues: () => rows.map((r) => r.slice()) }),
      getRange: (row, col, numRows, numCols) => {
        if (typeof row === 'string') {
          return {
            setBackground: function () { return this; },
            setFontColor: function () { return this; },
            setFontWeight: function () { return this; },
            setFontSize: function () { return this; },
            setVerticalAlignment: function () { return this; },
            setNumberFormat: function () { return this; },
            setDataValidation: function () { return this; },
            merge: function () { return this; },
            breakApart: function () { return this; },
          };
        }
        const rCount = numRows || 1;
        const cCount = numCols || 1;
        return {
          getValues: () => {
            const out = [];
            for (let r = 0; r < rCount; r++) {
              const src = rows[row - 1 + r] || [];
              const line = [];
              for (let c = 0; c < cCount; c++) {
                line.push(src[col - 1 + c] === undefined ? '' : src[col - 1 + c]);
              }
              out.push(line);
            }
            return out;
          },
          setValues: (vals) => {
            if (name === 'Attendance Log') batchSetValuesCalls++;
            for (let r = 0; r < vals.length; r++) {
              const idx = row - 1 + r;
              while (rows.length <= idx) rows.push([]);
              for (let c = 0; c < vals[r].length; c++) {
                rows[idx][col - 1 + c] = vals[r][c];
              }
            }
          },
          setValue: (val) => {
            const idx = row - 1;
            while (rows.length <= idx) rows.push([]);
            rows[idx][col - 1] = val;
          },
          setBackground: function () { return this; },
          setFontColor: function () { return this; },
          setFontWeight: function () { return this; },
          setFontSize: function () { return this; },
          setFontFamily: function () { return this; },
          setVerticalAlignment: function () { return this; },
          setWrap: function () { return this; },
          setDataValidation: function () { return this; },
          createFilter: function () { return this; },
          merge: function () { return this; },
          breakApart: function () { return this; },
          applyRowBanding: () => ({
            setHeaderRowColor: function () { return this; },
            setFirstRowColor: function () { return this; },
            setSecondRowColor: function () { return this; },
          }),
        };
      },
      setTabColor: () => {},
      setFrozenRows: () => {},
      setRowHeight: () => {},
      setColumnWidth: () => {},
      setConditionalFormatRules: () => {},
      getFilter: () => null,
      getBandings: () => [],
      getProtections: () => [],
      protect: () => ({ setDescription: () => {}, setWarningOnly: () => {} }),
      activate: () => {},
    };
  }

  let uuidSeq = 1;
  const ctx = {
    console: { log: () => {}, error: () => {}, warn: () => {} },
    Date,
    Math,
    Number,
    String,
    Array,
    Object,
    JSON,
    Boolean,
    RegExp,
    parseInt,
    parseFloat,
    isNaN,
    SpreadsheetApp: {
      ProtectionType: { SHEET: 'SHEET' },
      getActiveSpreadsheet: () => ({
        getId: () => 'SYNTHETIC_SS_ID_001',
        getSheetByName: (name) => (sheets[name] ? makeSheet(name) : null),
        insertSheet: (name) => { sheets[name] = []; return makeSheet(name); },
        deleteSheet: (sh) => { delete sheets[sh.getName()]; },
        setActiveSheet: () => {},
        moveActiveSheet: () => {},
        getActiveSheet: () => (sheets['Overview Dashboard'] ? makeSheet('Overview Dashboard') : null),
        toast: () => {},
      }),
      newDataValidation: () => ({
        requireValueInList: function () { return this; },
        setAllowInvalid: function () { return this; },
        build: () => ({}),
      }),
      newConditionalFormatRule: () => ({
        whenTextEqualTo: function () { return this; },
        setBackground: function () { return this; },
        setFontColor: function () { return this; },
        setRanges: function () { return this; },
        build: () => ({}),
      }),
    },
    DriveApp: {
      getFileById: () => ({
        getSharingAccess: () => sharingAccess,
        makeCopy: (name) => ({ getId: () => 'BACKUP_ID_001', getName: () => name }),
      }),
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => (Object.prototype.hasOwnProperty.call(propsStore, k) ? propsStore[k] : null),
        setProperty: (k, v) => { propsStore[k] = String(v); },
        deleteProperty: (k) => { delete propsStore[k]; },
      }),
    },
    CacheService: {
      getScriptCache: () => ({
        get: (k) => (Object.prototype.hasOwnProperty.call(cacheStore, k) ? cacheStore[k] : null),
        put: (k, v) => { cacheStore[k] = String(v); },
        remove: (k) => { delete cacheStore[k]; },
      }),
    },
    LockService: {
      getScriptLock: () => ({
        waitLock: () => {},
        releaseLock: () => {},
      }),
    },
    Session: { getScriptTimeZone: () => 'Asia/Manila' },
    Utilities: {
      DigestAlgorithm: { SHA_256: 'SHA_256' },
      getUuid: () => {
        const hex = (uuidSeq++).toString(16).padStart(12, '0');
        return `00000000-0000-4000-8000-${hex}`;
      },
      formatDate: (d, _tz, fmt) => {
        const iso = d.toISOString();
        if (fmt === 'yyyy-MM-dd') return iso.slice(0, 10);
        return iso.slice(0, 19).replace('T', ' ');
      },
      computeDigest: (_alg, msg) => {
        const buf = crypto.createHash('sha256').update(String(msg)).digest();
        return Array.from(buf).map((b) => (b > 127 ? b - 256 : b));
      },
      computeHmacSha256Signature: (msg, key) => {
        const buf = crypto.createHmac('sha256', String(key)).update(String(msg)).digest();
        return Array.from(buf).map((b) => (b > 127 ? b - 256 : b));
      },
    },
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput: (txt) => ({
        _text: txt,
        setMimeType: function () { return this; },
        getContent: function () { return this._text; },
      }),
    },
  };

  vm.createContext(ctx);
  vm.runInContext(codeSrc, ctx, { filename: 'Code.gs' });

  function callPost(payload) {
    const out = ctx.doPost({ postData: { contents: JSON.stringify(payload) } });
    return JSON.parse(out.getContent());
  }

  return {
    ctx,
    callPost,
    sheets,
    propsStore,
    cacheStore,
    setSharingAccess: (v) => { sharingAccess = v; },
    getBatchSetValuesCalls: () => batchSetValuesCalls,
    resetBatchCalls: () => { batchSetValuesCalls = 0; },
  };
}

function makeBaseSheets(overrides) {
  return Object.assign({
    Config: [
      ['Key', 'Value'],
      ['CLASS_TITLE', 'AY 2026-2027 - All Sections'],
      ['CLASS_ID', 'CVSU-ALL-2026'],
      ['CLASS_MODE', 'LECTURE_LAB'],
      ['TOKEN_MODE', 'HYBRID'],
      ['TOTP_PERIOD_SEC', '30'],
      ['MAX_OFFLINE_SYNC_DAYS', '30'],
    ],
    Sections: [
      ['Section', 'Course Code', 'Mode'],
      ['BSCS 1-1', 'GNED 01', 'LECTURE_ONLY'],
      ['BSCS 1-2', 'ITEC 50L', 'LAB_ONLY'],
      ['BSCS 1-4', 'DCIT 21', 'LECTURE_LAB'],
    ],
    Roster: [
      ['Student ID', 'Full Name', 'Section', 'Pass PIN Hash', 'QR Token'],
      ['2026-00001', 'ALPHA, STUDENT ONE', 'BSCS 1-1', '', ''],
      ['2026-00002', 'BETA, STUDENT TWO', 'BSCS 1-2', '', ''],
      ['2026-00001', 'ALPHA, STUDENT ONE', 'BSCS 1-4', '', ''],
    ],
    'Attendance Log': [
      ['Timestamp', 'Session Date', 'Session Type', 'Student ID', 'Full Name', 'Section', 'Mark', 'Source', 'Instructor Label'],
    ],
  }, overrides || {});
}

function run() {
  // A-BE-01: ping returns metadata + non-PII section list with zero secrets/roster
  const h = createHarness(makeBaseSheets());
  const ping = h.callPost({ action: 'ping' });
  assert.strictEqual(ping.ok, true);
  assert.strictEqual(ping.classId, 'CVSU-ALL-2026');
  assert.deepStrictEqual(Array.from(ping.sections), ['BSCS 1-1', 'BSCS 1-2', 'BSCS 1-4']);
  assert.strictEqual(ping.roster, undefined);
  assert.strictEqual(ping.USHER_PIN, undefined);

  // A-BE-02: login lockout & valid session
  for (let i = 0; i < 5; i++) {
    const bad = h.callPost({ action: 'login', pin: '000000', usherName: 'Test' });
    assert.strictEqual(bad.ok, false);
    assert.strictEqual(bad.status, 'UNAUTHORIZED');
  }
  const locked = h.callPost({ action: 'login', pin: '654321', usherName: 'Test' });
  assert.strictEqual(locked.ok, false);
  assert.strictEqual(locked.status, 'LOCKED');
  // Cache eviction alone must NOT bypass durable PropertiesService lockout
  delete h.cacheStore['AUTH_FAIL:ATT_PIN_FAILS'];
  const stillLocked = h.callPost({ action: 'login', pin: '654321', usherName: 'Test' });
  assert.strictEqual(stillLocked.ok, false);
  assert.strictEqual(stillLocked.status, 'LOCKED');
  delete h.propsStore.ATT_LOCK_ATT_PIN_FAILS;

  const login = h.callPost({ action: 'login', pin: '654321', usherName: 'Prof Test' });
  assert.strictEqual(login.ok, true);
  assert.ok(login.sessionToken);
  const token = login.sessionToken;

  // Tampered token rejected
  const badSnap = h.callPost({ action: 'snapshot', sessionToken: token + 'X' });
  assert.strictEqual(badSnap.ok, false);
  assert.strictEqual(badSnap.status, 'UNAUTHORIZED');

  // A-BE-03 & A-BE-09: snapshot returns 3-mode sections and keeps duplicate student across 2 sections
  const snap = h.callPost({ action: 'snapshot', sessionToken: token });
  assert.strictEqual(snap.ok, true);
  assert.strictEqual(snap.sections.length, 3);
  assert.strictEqual(snap.sectionModes.BSCS11, 'LECTURE_ONLY');
  assert.strictEqual(snap.sectionModes.BSCS12, 'LAB_ONLY');
  assert.strictEqual(snap.sectionModes.BSCS14, 'LECTURE_LAB');
  assert.ok(snap.rosterByIdSection['202600001|BSCS11']);
  assert.ok(snap.rosterByIdSection['202600001|BSCS14']);

  // A-BE-04: v3 QR validation (valid, future scannedAt, expired, delayed, wrong class, invalid sig)
  const pass1 = h.callPost({ action: 'lookupPass', studentId: '2026-00001', section: 'BSCS 1-1', lastName: 'ALPHA' });
  assert.strictEqual(pass1.ok, true);
  assert.strictEqual(pass1.section, 'BSCS 1-1');
  const pass1Lab = h.callPost({ action: 'lookupPass', studentId: '2026-00001', section: 'BSCS 1-4', lastName: 'ALPHA' });
  assert.strictEqual(pass1Lab.ok, true);
  assert.strictEqual(pass1Lab.section, 'BSCS 1-4');

  const nowSec = Math.floor(Date.now() / 1000);
  const nowStep = Math.floor(nowSec / 30);
  const v3Valid = `v3|CVSU-ALL-2026|202600001|${nowStep}|${h.ctx.computeV3Hmac16_('CVSU-ALL-2026', '202600001', nowStep, pass1.totpSeed)}`;

  const futureRes = h.callPost({
    action: 'scanBatch',
    sessionToken: token,
    scans: [{ payload: v3Valid, sessionDate: '2026-12-24', sessionType: 'LAB', mark: 'P', targetSection: 'BSCS 1-1', scannedAt: nowSec + 900 }],
  });
  assert.strictEqual(futureRes.ok, true);
  assert.strictEqual(futureRes.results[0].status, 'FUTURE_SCAN');

  const delayedSec = nowSec - 2 * 86400;
  const delayedStep = Math.floor(delayedSec / 30);
  const v3Delayed = `v3|CVSU-ALL-2026|202600001|${delayedStep}|${h.ctx.computeV3Hmac16_('CVSU-ALL-2026', '202600001', delayedStep, pass1.totpSeed)}`;
  const tooOldSec = nowSec - 40 * 86400;
  const tooOldStep = Math.floor(tooOldSec / 30);
  const v3TooOld = `v3|CVSU-ALL-2026|202600001|${tooOldStep}|${h.ctx.computeV3Hmac16_('CVSU-ALL-2026', '202600001', tooOldStep, pass1.totpSeed)}`;

  // A-BE-06 & A-BE-09: mixed batch coerces BSCS 1-1 LAB->LEC, BSCS 1-2 LEC->LAB, preserves BSCS 1-4 LAB, rejects invalid/old in 1 setValues()
  h.resetBatchCalls();
  const batchRes = h.callPost({
    action: 'scanBatch',
    sessionToken: token,
    scans: [
      { payload: v3Valid, sessionDate: '2026-12-24', sessionType: 'LAB', mark: 'P', targetSection: 'BSCS 1-1', scannedAt: nowSec },
      { manual: true, studentId: '2026-00002', sessionDate: '2026-12-24', sessionType: 'LEC', mark: 'L', targetSection: 'BSCS 1-2' },
      { payload: v3Delayed, sessionDate: '2026-12-22', sessionType: 'LAB', mark: 'P', targetSection: 'BSCS 1-4', scannedAt: delayedSec },
      { payload: v3TooOld, sessionDate: '2026-11-01', sessionType: 'LEC', mark: 'P', targetSection: 'BSCS 1-1', scannedAt: tooOldSec },
      { payload: 'v3|WRONG-CLASS|202600001|1|AAAAAAAAAAAAAAAA', sessionDate: '2026-12-24', sessionType: 'LEC', mark: 'P' },
      { payload: 'v2|CVSU-ALL-2026|202600001|DEADBEEFDEADBEEF', sessionDate: '2026-12-24', sessionType: 'LEC', mark: 'P' },
    ],
  });
  assert.strictEqual(batchRes.ok, true);
  assert.strictEqual(batchRes.written, 3);
  assert.strictEqual(h.getBatchSetValuesCalls(), 1, 'Expected single setValues() batch write');
  assert.strictEqual(batchRes.results[0].sessionType, 'LEC', 'LECTURE_ONLY must coerce LAB->LEC');
  assert.strictEqual(batchRes.results[1].sessionType, 'LAB', 'LAB_ONLY must coerce LEC->LAB');
  assert.strictEqual(batchRes.results[2].sessionType, 'LAB', 'LECTURE_LAB must preserve LAB');
  assert.strictEqual(batchRes.results[3].status, 'EXPIRED_SYNC');
  assert.strictEqual(batchRes.results[4].status, 'WRONG_CLASS');
  assert.strictEqual(batchRes.results[5].status, 'INVALID_SIG');
  assert.strictEqual(h.sheets['Attendance Log'][3][7], 'QR-DELAYED');

  // A-BE-05: TOTP_ONLY blocks v2
  const hTotp = createHarness(makeBaseSheets({
    Config: [
      ['Key', 'Value'],
      ['CLASS_ID', 'CVSU-ALL-2026'],
      ['TOKEN_MODE', 'TOTP_ONLY'],
    ],
  }));
  const tLogin = hTotp.callPost({ action: 'login', pin: '654321', usherName: 'Prof' });
  const v2Pass = hTotp.callPost({ action: 'lookupPass', studentId: '2026-00001', section: 'BSCS 1-1', lastName: 'ALPHA' });
  const v2Blocked = hTotp.callPost({
    action: 'scan',
    sessionToken: tLogin.sessionToken,
    payload: v2Pass.token,
    sessionDate: '2026-12-24',
    sessionType: 'LEC',
    mark: 'P',
  });
  assert.strictEqual(v2Blocked.status, 'STATIC_DISABLED');

  // A-BE-07: lookupStudentPass_ requires section + surname + pinHash when set
  const pinHash = h.ctx.hmacHex16_('pin|202600003|4455', h.propsStore.SECRET_SALT);
  h.sheets.Roster.push(['2026-00003', 'GAMMA, STUDENT THREE', 'BSCS 1-4', pinHash, '']);
  assert.strictEqual(h.callPost({ action: 'lookupPass', studentId: '2026-00003', section: 'BSCS 1-4', lastName: 'GAMMA', passPin: '9999' }).ok, false);
  assert.strictEqual(h.callPost({ action: 'lookupPass', studentId: '2026-00003', section: 'BSCS 1-1', lastName: 'GAMMA', passPin: '4455' }).ok, false);
  assert.strictEqual(h.callPost({ action: 'lookupPass', studentId: '2026-00003', section: 'BSCS 1-4', lastName: 'GAMMA', passPin: '4455' }).ok, true);

  // A-BE-08: safeCell_ neutralizes formula injection
  assert.strictEqual(h.ctx.safeCell_('=HYPERLINK("http://evil")'), "'=HYPERLINK(\"http://evil\")");
  assert.strictEqual(h.ctx.safeCell_('+1+1'), "'+1+1");
  assert.strictEqual(h.ctx.safeCell_('@SUM(A1:A2)'), "'@SUM(A1:A2)");

  // A-BE-10: legacy plaintext USHER_PIN auto-migrated to salted v3 PBKDF2-style HMAC
  assert.strictEqual(h.propsStore.USHER_PIN, undefined, 'Plaintext USHER_PIN must be deleted after migration');
  assert.ok(/^v3:1000\$[0-9a-f]{32}\$[0-9a-f]{64}$/i.test(h.propsStore.USHER_PIN_HASH), 'USHER_PIN_HASH must use v3: salted KDF hash');

  // A-BE-11: Audit Log recorded failed logins, lockout, and successful login without leaking PIN
  const auditRows = h.sheets['Audit Log'];
  assert.ok(auditRows && auditRows.length >= 2, 'Audit Log tab must record auth events');
  assert.ok(!JSON.stringify(auditRows).includes('654321'), 'Audit Log must never leak plaintext PIN');

  // A-BE-12: Duplicate attendance scan upserts instead of appending duplicate rows
  const beforeLen = h.sheets['Attendance Log'].length;
  const dupRes = h.callPost({
    action: 'scan',
    sessionToken: token,
    payload: '2026-00002',
    manualMode: true,
    sessionDate: '2026-12-24',
    sessionType: 'LAB',
    mark: 'P',
  });
  // scan uses manualScan action for ID-only manual input
  const dupManual = h.callPost({
    action: 'manualScan',
    sessionToken: token,
    studentId: '2026-00002',
    sessionDate: '2026-12-24',
    sessionType: 'LAB',
    mark: 'P',
  });
  assert.strictEqual(dupManual.ok, true);
  assert.strictEqual(dupManual.updated, true, 'Duplicate scan on same Date+Type+ID+Section must update existing row');
  assert.strictEqual(h.sheets['Attendance Log'].length, beforeLen, 'Attendance Log row count must not grow on upsert');
  void dupRes;

  // A-BE-13: importSections API & importSectionsFromSheet helper (auth guard, upsert, 3-mode)
  assert.strictEqual(h.callPost({ action: 'importSections', sessionToken: 'bad', sections: [{ section: 'CS 9-9', courseCode: 'TEST 101', classMode: 'LAB_ONLY' }] }).status, 'UNAUTHORIZED');
  const impApi = h.callPost({
    action: 'importSections',
    sessionToken: token,
    sections: [
      { section: 'CS 1-6', courseCode: 'DCIT 21', classMode: 'LAB_ONLY' },
      { section: 'CS 4-3', courseCode: 'COSC 111', classMode: 'LECTURE_LAB' },
      { section: 'BSCS 1-1', courseCode: 'GNED 01', classMode: 'LECTURE_ONLY' },
    ],
  });
  assert.strictEqual(impApi.ok, true);
  assert.strictEqual(impApi.added, 2);
  assert.strictEqual(impApi.updated, 1);
  assert.strictEqual(impApi.sectionModes.CS16, 'LAB_ONLY');
  assert.strictEqual(impApi.sectionModes.CS43, 'LECTURE_LAB');

  const impSheet = h.ctx.importSectionsFromSheet('Section,Course Code,Mode\nCS 4-5,COSC 111,LECTURE_LAB\nIT 1-1,CVSU 101,LECTURE_ONLY');
  assert.strictEqual(impSheet.ok, true);
  assert.strictEqual(impSheet.added, 2);

  // A-BE-14: normalizeWebAppExecUrl_ strips Google Workspace /a/<domain>/ prefix cleanly
  assert.strictEqual(
    h.ctx.normalizeWebAppExecUrl_('https://script.google.com/a/cvsu.edu.ph/macros/s/AKfycbTEST123456/exec'),
    'https://script.google.com/macros/s/AKfycbTEST123456/exec'
  );
  assert.strictEqual(
    h.ctx.normalizeWebAppExecUrl_('https://script.google.com/a/macros/cvsu.edu.ph/s/AKfycbTEST123456/exec'),
    'https://script.google.com/macros/s/AKfycbTEST123456/exec'
  );

  // A-BE-15: doGet(?action=health), schemaHealth, APP_VERSION & navigateToSheet allowlist
  const healthOut = JSON.parse(h.ctx.doGet({ parameter: { action: 'health' } }).getContent());
  assert.strictEqual(healthOut.ok, true);
  assert.strictEqual(healthOut.version, '1.2.0');
  assert.strictEqual(healthOut.schemaHealth.healthy, true);
  const pubGet = JSON.parse(h.ctx.doGet({ parameter: {} }).getContent());
  assert.strictEqual(pubGet.ok, true);
  assert.ok(Array.isArray(pubGet.sections) && pubGet.sections.length >= 3);
  assert.strictEqual(pubGet.roster, undefined);
  assert.strictEqual(h.ctx.navigateToSheet('EvilTab').ok, false);

  // A-BE-16: 1-click applyAllSystemUpgrades() is fault-isolated, removes Sheet1, creates Dashboard/FAQ, and is idempotent
  h.sheets.Sheet1 = [];
  const upg1 = h.ctx.applyAllSystemUpgrades(undefined, { silent: true });
  assert.strictEqual(upg1.ok, true, 'Expected applyAllSystemUpgrades to pass all steps');
  assert.strictEqual(upg1.steps.length, 8);
  assert.strictEqual(h.sheets.Sheet1, undefined, 'Empty Sheet1 should be removed');
  assert.ok(h.sheets['Overview Dashboard'], 'Overview Dashboard must be created');
  assert.ok(h.sheets['How to Use & FAQ'], 'How to Use & FAQ must be created');
  assert.strictEqual(h.sheets.Roster.length, 5, 'Roster rows must be preserved');
  const upg2 = h.ctx.applyAllSystemUpgrades(undefined, { silent: true });
  assert.strictEqual(upg2.ok, true);
  assert.strictEqual(upg2.generatedPin, '', 'Existing PIN hash must be preserved on re-run');

  // A-BE-17: Tamper-evident Audit Log HMAC chain detects edits
  const chainOk = h.ctx.verifyAuditLogChain_(h.ctx.SpreadsheetApp.getActiveSpreadsheet());
  assert.strictEqual(chainOk.ok, true);
  assert.ok(chainOk.checked >= 2);
  const savedDetail = h.sheets['Audit Log'][1][4];
  h.sheets['Audit Log'][1][4] = 'TAMPERED ' + savedDetail;
  const chainBad = h.ctx.verifyAuditLogChain_(h.ctx.SpreadsheetApp.getActiveSpreadsheet());
  assert.strictEqual(chainBad.ok, false);
  h.sheets['Audit Log'][1][4] = savedDetail;

  // A-BE-18: Session logout revokes issued token server-side
  const logoutRes = h.callPost({ action: 'logout', sessionToken: token });
  assert.strictEqual(logoutRes.ok, true);
  const afterLogout = h.callPost({ action: 'snapshot', sessionToken: token });
  assert.strictEqual(afterLogout.ok, false);
  assert.strictEqual(afterLogout.status, 'UNAUTHORIZED');

  // A-BE-19: Weak PIN blocklist, Portal Code, Sidebar stats, Config import, Diagnostics & DPO check
  assert.strictEqual(h.ctx.isWeakPin_('123456'), true);
  assert.strictEqual(h.ctx.isWeakPin_('111111'), true);
  assert.strictEqual(h.ctx.isWeakPin_('482917'), false);
  assert.ok(/^[0-9A-F]{4}-[0-9A-F]{4}$/.test(h.ctx.computePortalShortCode_('AKfycbTESTDEPLOYMENTID1234567890')));
  const sStats = h.ctx.getSidebarStats(h.ctx.SpreadsheetApp.getActiveSpreadsheet());
  assert.strictEqual(sStats.ok, true);
  assert.ok(sStats.sections >= 3 && sStats.roster >= 4);
  const impCfg = h.ctx.importConfigBackupJson(JSON.stringify({ CLASS_TITLE: 'Updated Title', SECRET_SALT: 'IGNORED' }), h.ctx.SpreadsheetApp.getActiveSpreadsheet());
  assert.strictEqual(impCfg.ok, true);
  assert.strictEqual(impCfg.updated, 1, 'SECRET_SALT must never be imported from Config JSON');
  const diag = h.ctx.runSystemDiagnostics(h.ctx.SpreadsheetApp.getActiveSpreadsheet(), { silent: true });
  assert.strictEqual(diag.ok, true);
  h.setSharingAccess('PRIVATE');
  const dpoPass = h.ctx.runDpoComplianceCheck(h.ctx.SpreadsheetApp.getActiveSpreadsheet(), { silent: true });
  assert.strictEqual(dpoPass.ok, true);
  h.setSharingAccess('ANYONE_WITH_LINK');
  const dpoFail = h.ctx.runDpoComplianceCheck(h.ctx.SpreadsheetApp.getActiveSpreadsheet(), { silent: true });
  assert.strictEqual(dpoFail.ok, false, 'ANYONE_WITH_LINK sharing posture must fail DPO check');

  console.log('PASS: tests/attendance/code-gs.test.js (all A-BE-01..A-BE-19 checks passed)');
}

run();
