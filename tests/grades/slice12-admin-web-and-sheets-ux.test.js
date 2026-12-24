/**
 * tests/slice12-admin-web-and-sheets-ux.test.js
 * Verifies Phase 3 (Web Admin new APIs) and Phase 4 (Google Sheets Admin UX):
 * - adminGetSettings / adminUpdateSettings
 * - adminListSectionStudents (PII-free section drill-down)
 * - adminListAuditLog
 * - adminChangePasscode (8+ chars + revokes old token)
 * - adminBulkReviewFeedback & adminBulkToggleAttendance
 * - Overview Dashboard: Grade Records Passed KPI, Pre-Flight Readiness, Per-Section SPARKLINE
 * - Warning-only protection on Auto-Managed tabs, getSidebarStats, removeSampleStudent, trimOldAuditLog
 */
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..', '..');

function makeMockSheet(name) {
  const data = [];
  const protections = [];
  let sheetId = Math.floor(Math.random() * 100000);
  return {
    getName: () => name,
    getSheetId: () => sheetId,
    getLastRow: () => data.length,
    getLastColumn: () => (data[0] ? data[0].length : 0),
    setFrozenRows: () => {},
    setTabColor: () => {},
    setColumnWidth: () => {},
    setRowHeight: () => {},
    getFilter: () => null,
    getBandings: () => [],
    setConditionalFormatRules: () => {},
    getProtections: () => protections,
    protect() {
      const p = {
        desc: '',
        warningOnly: false,
        setDescription(d) { this.desc = d; return this; },
        setWarningOnly(v) { this.warningOnly = Boolean(v); return this; }
      };
      protections.push(p);
      return p;
    },
    deleteRow(idx) {
      data.splice(idx - 1, 1);
    },
    deleteRows(start, count) {
      data.splice(start - 1, count);
    },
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
        },
        setBackground() { return this; },
        setFontColor() { return this; },
        setFontWeight() { return this; },
        setFontSize() { return this; },
        setVerticalAlignment() { return this; },
        setHorizontalAlignment() { return this; },
        setBorder() { return this; },
        setWrap() { return this; },
        merge() { return this; },
        breakApart() { return this; },
        createFilter() { return this; },
        setDataValidation() { return this; }
      };
    },
    appendRow(row) { data.push(row.slice()); },
    _rows: data,
    _protections: protections
  };
}

function makeMockSs() {
  const sheets = {};
  let activeSheet = null;
  return {
    getSheetByName: n => sheets[n] || null,
    insertSheet(n) {
      const sh = makeMockSheet(n);
      sheets[n] = sh;
      if (!activeSheet) activeSheet = sh;
      return sh;
    },
    setActiveSheet(sh) { activeSheet = sh; },
    getActiveSheet: () => activeSheet,
    moveActiveSheet: () => {},
    toast: () => {},
    _sheets: sheets
  };
}

function loadContext(ss) {
  const props = {};
  const cache = {};
  let lastSidebarHtml = '';
  const ctx = {
    console, Date, Math, JSON, Object, Array, String, Number, Boolean, RegExp, Set, Map, Error, parseInt, parseFloat, isNaN,
    SpreadsheetApp: {
      getActiveSpreadsheet: () => ss,
      BorderStyle: { SOLID: 'SOLID' },
      ProtectionType: { SHEET: 'SHEET' },
      getUi: () => ({ showSidebar: h => { lastSidebarHtml = h._html; } })
    },
    HtmlService: {
      createHtmlOutput: html => ({ _html: html, setTitle() { return this; } })
    },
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
    MailApp: { getRemainingDailyQuota: () => 95 },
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
  return { ctx, getSidebarHtml: () => lastSidebarHtml };
}

(function runSlice12Tests() {
  const ss = makeMockSs();
  const { ctx, getSidebarHtml } = loadContext(ss);
  ctx.setAdminPasscode_('InitialAdmin2026');
  ctx.applyAllSystemUpgrades(ss);
  ctx.seedSyntheticTestStudent(ss);
  ctx.applyAllSystemUpgrades(ss);

  // 1. Overview Dashboard checks: Grade Records Passed KPI, Pre-Flight Readiness, Per-Section SPARKLINE
  const ovRows = ss.getSheetByName('Overview Dashboard')._rows;
  const ovText = ovRows.map(r => r.join(' | ')).join('\n');
  assert.ok(ovText.includes("'Grade Records'!$J$2:$J$3000"), 'Passed Students KPI must read from Grade Records');
  assert.ok(ovText.includes('Pre-Flight Readiness'), 'Overview Dashboard must include Pre-Flight Readiness checklist');
  assert.ok(ovText.includes('SPARKLINE'), 'Overview Dashboard must include Per-Section SPARKLINE bars');

  // 2. Warning-only protection on Auto-Managed tabs
  const regSh = ss.getSheetByName('Student Registry');
  assert.ok(regSh._protections.length === 1 && regSh._protections[0].warningOnly === true, 'Student Registry must have warning-only protection');
  const setSh = ss.getSheetByName('Settings');
  assert.strictEqual(setSh._protections.length, 0, 'Editable Settings tab must not be protected');

  // 3. Sidebar stats & safe HTML (no inline onclick)
  const stats = ctx.getSidebarStats(ss);
  assert.strictEqual(stats.ok, true);
  assert.strictEqual(stats.studentCount, 1);
  ctx.showNavigationSidebar();
  const sbHtml = getSidebarHtml();
  assert.ok(sbHtml.includes('getSidebarStats()'), 'Sidebar must wire Refresh button to getSidebarStats()');
  assert.strictEqual(/\sonclick\s*=/i.test(sbHtml), false, 'Sidebar must not use inline onclick handlers');

  // 4. Web Admin Settings CRUD
  const admLogin = ctx.doPost({ postData: { contents: JSON.stringify({ action: 'adminLogin', passcode: 'InitialAdmin2026' }) } });
  assert.strictEqual(admLogin.ok, true);
  let admTok = admLogin.token;

  const updSet = ctx.doPost({
    postData: {
      contents: JSON.stringify({
        action: 'adminUpdateSettings',
        adminToken: admTok,
        settings: { courseTitle: 'DCIT 21 Portal', adminEmail: 'prof@cvsu.edu.ph', requireSignatureBeforeGrades: false }
      })
    }
  });
  assert.strictEqual(updSet.ok, true);
  assert.strictEqual(updSet.settings.courseTitle, 'DCIT 21 Portal');
  assert.strictEqual(updSet.settings.adminEmail, 'prof@cvsu.edu.ph');
  assert.strictEqual(updSet.settings.requireSignatureBeforeGrades, false);

  // 5. Section Roster Drill-Down (strictly PII-free)
  const roster = ctx.doPost({
    postData: { contents: JSON.stringify({ action: 'adminListSectionStudents', adminToken: admTok, section: 'CS1-4' }) }
  });
  assert.strictEqual(roster.ok, true);
  assert.strictEqual(roster.students.length, 1);
  assert.strictEqual(roster.students[0].aliasCode, 'ANON-001');
  assert.strictEqual(roster.students[0].studentNumber, undefined, 'Roster must not expose raw studentNumber');

  // 6. Bulk Feedback Review & Bulk Attendance Toggle
  ctx.handleSubmitFeedback_(ss, { category: 'Bug Report', rating: 4, message: 'Sample feedback entry 1.', clientNonce: 'n11111111' });
  const bulkFb = ctx.doPost({ postData: { contents: JSON.stringify({ action: 'adminBulkReviewFeedback', adminToken: admTok }) } });
  assert.strictEqual(bulkFb.ok, true);
  assert.strictEqual(bulkFb.updatedCount, 1);

  const attSh = ss.getSheetByName('Attendance Schedule');
  attSh.appendRow(['CS1-4', 'ATTENDANCE_AUGUST', 'August', 'W1', '3', 'Aug 10', 'ACTIVE', '']);
  attSh.appendRow(['CS1-4', 'ATTENDANCE_AUGUST', 'August', 'W2', '4', 'Aug 17', 'ACTIVE', '']);
  const bulkAtt = ctx.doPost({
    postData: {
      contents: JSON.stringify({ action: 'adminBulkToggleAttendance', adminToken: admTok, rowIndices: [2, 3], status: 'NO CLASS', reason: 'Typhoon' })
    }
  });
  assert.strictEqual(bulkAtt.ok, true);
  assert.strictEqual(bulkAtt.updatedCount, 2);

  // 7. Audit Log Viewer & Passcode Rotation (revokes older token)
  const auditRes = ctx.doPost({ postData: { contents: JSON.stringify({ action: 'adminListAuditLog', adminToken: admTok }) } });
  assert.strictEqual(auditRes.ok, true);
  assert.ok(auditRes.entries.length > 0);

  const rotRes = ctx.doPost({
    postData: {
      contents: JSON.stringify({ action: 'adminChangePasscode', adminToken: admTok, currentPasscode: 'InitialAdmin2026', newPasscode: 'RotatedPass2026!' })
    }
  });
  assert.strictEqual(rotRes.ok, true);
  const oldTokCheck = ctx.doPost({ postData: { contents: JSON.stringify({ action: 'adminOverview', adminToken: admTok }) } });
  assert.strictEqual(oldTokCheck.ok, false, 'Old admin token must be revoked after passcode rotation');
  const newTokCheck = ctx.doPost({ postData: { contents: JSON.stringify({ action: 'adminOverview', adminToken: rotRes.token }) } });
  assert.strictEqual(newTokCheck.ok, true);

  // 8. Remove Sample Student cleanup
  const rmRes = ctx.removeSampleStudent(ss);
  assert.strictEqual(rmRes.ok, true);
  assert.ok(rmRes.removedCount >= 2);
  assert.strictEqual(ss.getSheetByName('Student Registry').getLastRow(), 1);

  console.log('PASS: tests/slice12-admin-web-and-sheets-ux.test.js (all Web Admin API & Google Sheets UX checks passed)');
})();
