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
      getFolderById: () => ({ createFile: () => ({ getId: () => 'DRV_OPT_A_1' }) }),
      getFoldersByName: () => ({ hasNext: () => true, next: () => ({ createFile: () => ({ getId: () => 'DRV_OPT_A_1' }) }) }),
      createFolder: () => ({ createFile: () => ({ getId: () => 'DRV_OPT_A_1' }) }),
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
  return context;
}

(function runSlice7Tests() {
  const ss = createMockSpreadsheet();
  const ctx = createGasContext(ss);

  // 1. Legacy Settings em-dash auto-migration
  const setSheet = ss.insertSheet('Settings');
  setSheet.appendRow(['Setting Key', 'Setting Value', 'Description']);
  setSheet.appendRow(['courseTitle', 'CvSU — Safe Grade Showcase', 'old']);
  setSheet.appendRow(['termLabel', 'AY 2026–2027', 'old']);
  ctx.applyAllSystemUpgrades(ss);
  const loaded = ctx.loadShowcaseSettings_(ss);
  assert.strictEqual(loaded.courseTitle, 'CvSU Grade Consultation Portal');
  assert.strictEqual(loaded.termLabel, 'AY 2026-2027');
  assert.strictEqual(vm.runInContext('SHOWCASE_CONFIG.MAX_APPROVAL_ROWS', ctx), 25000);

  // 2. Admin login + initial import + mid-semester upsertGradesOnly (no duplicates, preserves PIN/email!)
  ctx.setAdminPasscode_('Admin2026Pass!');
  const adm = ctx.doPost({ postData: { contents: JSON.stringify({ action: 'adminLogin', passcode: 'Admin2026Pass!' }) } });
  assert.strictEqual(adm.ok, true);
  const adminToken = adm.token;

  ctx.doPost({
    postData: {
      contents: JSON.stringify({
        action: 'adminImportBatch',
        adminToken,
        mode: 'append',
        students: [{ studentNumber: '202600077', aliasCode: 'ANON-077', section: 'CS1-4', email: 'student77@cvsu.edu.ph', initialPin: '123456', lastName: 'REYES' }],
        grades: [{
          studentNumber: '202600077', aliasCode: 'ANON-077', section: 'CS1-4', courseCode: 'DCIT 21',
          midterm: 85, finalGrade: 85, transmuted: '2.00', remarks: 'PASSED',
          breakdown: {
            lectureTotal: 88, lectureWeighted: 52.8, labTotal: 90, labWeighted: 36,
            lectureItems: [{ label: 'Outputs / Portfolio', weight: 25, score: 92 }],
            labItems: [{ label: 'Laboratory Reports', weight: 50, score: 90 }]
          }
        }],
        attendance: [{ section: 'CS1-4', docType: 'ATTENDANCE_AUGUST', month: 'August', week: 'W1', colIndex: 3, dateLabel: 'Aug 10', status: 'ACTIVE', reason: '' }],
        refreshProjection: true
      })
    }
  });

  // Mid-semester grade update via upsertGradesOnly updates row in-place (still 1 grade row!)
  const ups = ctx.doPost({
    postData: {
      contents: JSON.stringify({
        action: 'adminImportBatch',
        adminToken,
        mode: 'upsertGradesOnly',
        grades: [{ studentNumber: '202600077', aliasCode: 'ANON-077', section: 'CS1-4', courseCode: 'DCIT 21', midterm: 85, finals: 95, finalGrade: 92, transmuted: '1.25', remarks: 'PASSED' }],
        refreshProjection: true
      })
    }
  });
  assert.strictEqual(ups.ok, true);
  assert.strictEqual(ups.gradesUpdated, 1);
  assert.strictEqual(ups.gradesAdded, 0);
  assert.strictEqual(ss.getSheetByName('Grade Records').getLastRow(), 2, 'Upsert must not duplicate rows');

  // Default private mode hides all student rows from public doGet while Admin gets full distribution
  const privGet = ctx.doGet({});
  assert.strictEqual(privGet.meta.publicBoardMode, 'private');
  assert.strictEqual(privGet.items.length, 0);
  const admOv = ctx.doPost({ postData: { contents: JSON.stringify({ action: 'adminOverview', adminToken }) } });
  assert.strictEqual(admOv.ok, true);
  assert.strictEqual(admOv.totals.passedCount, 1);
  assert.strictEqual(admOv.distribution['1.00–1.50'], 1);

  // 3. Admin Attendance list & toggle ACTIVE -> NO CLASS
  const listAtt = ctx.doPost({
    postData: { contents: JSON.stringify({ action: 'adminListAttendance', adminToken, section: 'CS1-4' }) }
  });
  assert.strictEqual(listAtt.ok, true);
  assert.strictEqual(listAtt.rows.length, 1);
  const tog = ctx.doPost({
    postData: { contents: JSON.stringify({ action: 'adminToggleAttendance', adminToken, rowIndex: listAtt.rows[0].rowIndex, status: 'NO CLASS' }) }
  });
  assert.strictEqual(tog.ok, true);
  assert.strictEqual(tog.status, 'NO CLASS');

  // 4. Option A Server-Side Gate: grades withheld before signing, unlocked immediately after signAll
  const setSh7 = ss.getSheetByName('Settings');
  for (let r = 0; r < setSh7._data.length; r++) {
    if (setSh7._data[r][0] === 'adminEmail') setSh7._data[r][1] = 'instructor@cvsu.edu.ph';
  }
  const login = ctx.doPost({
    postData: { contents: JSON.stringify({ action: 'login', studentNumber: '202600077', pin: '123456' }) }
  });
  assert.strictEqual(login.ok, true);
  assert.strictEqual(login.student.maskedEmail, 'st***@cvsu.edu.ph');
  assert.strictEqual(login.adminEmail, 'instructor@cvsu.edu.ph');
  assert.strictEqual(login.gradesLocked, true, 'Grades must be locked server-side before signing');
  assert.strictEqual(login.grades.length, 0, 'Grades array must be empty while gradesLocked is true');

  const VALID_PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  const signUnlock = ctx.doPost({
    postData: { contents: JSON.stringify({ action: 'signAll', token: login.token, signatureBase64: 'data:image/png;base64,' + VALID_PNG_B64 }) }
  });
  assert.strictEqual(signUnlock.ok, true);
  assert.strictEqual(signUnlock.gradesLocked, false, 'Grades must unlock immediately after signAll');
  assert.strictEqual(signUnlock.grades.length, 1);
  assert.ok(signUnlock.grades[0].breakdown && signUnlock.grades[0].breakdown.lectureItems.length === 1, 'Breakdown JSON must survive upsert and unlock after signing');

  // 4b. Admin Student Status Lookup
  const lkp = ctx.doPost({
    postData: { contents: JSON.stringify({ action: 'adminLookupStudent', adminToken, query: 'ANON-077' }) }
  });
  assert.strictEqual(lkp.ok, true);
  assert.strictEqual(lkp.maskedEmail, 'st***@cvsu.edu.ph');
  assert.strictEqual(lkp.status, 'ACTIVE');
  const chBad = ctx.doPost({
    postData: { contents: JSON.stringify({ action: 'changePin', token: login.token, currentPin: '000000', newPin: '482910' }) }
  });
  assert.strictEqual(chBad.ok, false);
  const chOk = ctx.doPost({
    postData: { contents: JSON.stringify({ action: 'changePin', token: login.token, currentPin: '123456', newPin: '482910' }) }
  });
  assert.strictEqual(chOk.ok, true);
  const loginNew = ctx.doPost({
    postData: { contents: JSON.stringify({ action: 'login', studentNumber: '202600077', pin: '482910' }) }
  });
  assert.strictEqual(loginNew.ok, true);

  // 5. Admin 1-Click Reset Student back to UNCLAIMED
  const rst = ctx.doPost({
    postData: { contents: JSON.stringify({ action: 'adminResetStudent', adminToken, query: 'ANON-077' }) }
  });
  assert.strictEqual(rst.ok, true);
  const regRow = ctx.findStudentRegistryRow_(ss, '202600077');
  assert.strictEqual(regRow.status, 'UNCLAIMED');
  assert.strictEqual(regRow.pinHash, '');

  console.log('PASS: tests/slice7-scale-and-admin-ux.test.js (all scale, upsert, attendance toggle, changePin & resetStudent checks passed)');
})();
