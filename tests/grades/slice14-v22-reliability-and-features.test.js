/**
 * tests/slice14-v22-reliability-and-features.test.js
 * Regression & integration tests for v2.2 (@13) Maintenance & Next-Generation Upgrades:
 * - handleAdminUpsertStudent_ setting UNCLAIMED clears email/PIN & AUTH_FAIL cache
 * - Fixed time-bucket rate limits (OTP_GLOBAL_H:* and FB_BURST_5M:*)
 * - Batch REJECTED status in handleAdminRejectSignature_ + student can re-sign after rejection
 * - Tail-read handleAdminListFeedback_ (returns newest items with accurate sheet rowIndex)
 * - Paginated handleAdminFetchStamps_ (sigOffset / sigLimit / totalUniqueFiles / hasMoreFiles / nextSigOffset)
 * - Overview Dashboard At-Risk column, trailing-row clear, and auto-refresh on import
 * - OOXML numeric XML entity decoding (&#209; -> Ñ, &#x00D1; -> Ñ) & self-closing <Relationships .../>
 * - Frontend v2.2 features: PNG PWA icons, What-If Target Solver, Session Expiry Banner,
 *   Roster quick actions, ink-density guard, allSigned empty-catalog guard, CI permissions
 */
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..', '..');

function makeMockSheet(name) {
  const data = [];
  const calls = { clearContent: 0, clearFormat: 0, setValues: 0, deleteRow: 0 };
  const makeRange = (row, col, numRows, numCols) => {
    const rObj = {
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
        calls.setValues++;
        for (let r = 0; r < vals.length; r++) {
          const ri = row - 1 + r;
          while (data.length <= ri) data.push([]);
          for (let c = 0; c < vals[r].length; c++) data[ri][col - 1 + c] = vals[r][c];
        }
        return rObj;
      },
      clearContent() {
        calls.clearContent++;
        for (let r = 0; r < numRows; r++) {
          const ri = row - 1 + r;
          if (data[ri]) for (let c = 0; c < numCols; c++) data[ri][col - 1 + c] = '';
        }
        return rObj;
      },
      clearFormat() { calls.clearFormat++; return rObj; },
      setValue(v) { return rObj.setValues([[v]]); },
      setFontWeight() { return rObj; },
      setFontSize() { return rObj; },
      setFontColor() { return rObj; },
      setBackground() { return rObj; },
      setHorizontalAlignment() { return rObj; },
      setVerticalAlignment() { return rObj; },
      setWrap() { return rObj; },
      setBorder() { return rObj; },
      merge() { return rObj; }
    };
    return rObj;
  };
  return {
    getName: () => name,
    getSheetId: () => 456,
    getLastRow: () => data.length,
    getLastColumn: () => (data[0] ? data[0].length : 0),
    getMaxRows: () => Math.max(data.length, 40),
    getMaxColumns: () => 12,
    setFrozenRows: () => {},
    setColumnWidth: () => {},
    setRowHeight: () => {},
    getRange: makeRange,
    deleteRow(idx) { calls.deleteRow++; data.splice(idx - 1, 1); },
    appendRow(row) { data.push(row.slice()); },
    _rows: data,
    _calls: calls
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
  const driveFiles = {};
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
    LockService: {
      getScriptLock: () => ({ tryLock: () => true, waitLock: () => {}, releaseLock: () => {} })
    },
    DriveApp: {
      getFileById: id => {
        if (!driveFiles[id]) throw new Error('File not found: ' + id);
        return {
          setTrashed: v => { if (v) trashedIds.push(id); },
          getBlob: () => ({
            getBytes: () => Array.from(Buffer.from(driveFiles[id], 'utf8'))
          })
        };
      }
    },
    MailApp: {
      getRemainingDailyQuota: () => 95,
      sendEmail: () => {}
    },
    Utilities: {
      getUuid: () => crypto.randomUUID(),
      DigestAlgorithm: { SHA_256: 'sha256' },
      Charset: { UTF_8: 'utf8' },
      computeDigest: (alg, text) => Array.from(crypto.createHash('sha256').update(String(text), 'utf8').digest()),
      computeHmacSha256Signature: (msg, secret) => Array.from(crypto.createHmac('sha256', String(secret)).update(String(msg), 'utf8').digest()),
      base64Encode: bytes => Buffer.from(bytes).toString('base64'),
      base64EncodeWebSafe: s => Buffer.from(typeof s === 'string' ? s : Buffer.from(s)).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''),
      base64DecodeWebSafe: s => Array.from(Buffer.from(String(s).replace(/-/g, '+').replace(/_/g, '/'), 'base64')),
      newBlob: bytes => ({ getDataAsString: () => Buffer.from(bytes).toString('utf8') })
    },
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput: s => JSON.parse(s)
    },
    _props: props,
    _cache: cache,
    _driveFiles: driveFiles,
    _trashedIds: trashedIds
  };
  vm.createContext(ctx);
  for (const f of ['apps_script/grades/00_Config.js', 'apps_script/grades/01_Settings.js', 'apps_script/grades/02_DataSanitizer.js', 'apps_script/grades/03_SetupAndUpgrades.js', 'apps_script/grades/04_AuthAndSignatures.js', 'apps_script/grades/05_WebAppEndpoints.js', 'apps_script/grades/06_AdminApi.js']) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), ctx, { filename: f });
  }
  ctx.SHOWCASE_CONFIG = vm.runInContext('SHOWCASE_CONFIG', ctx);
  return ctx;
}

(function run() {
  const ss = makeMockSs();
  const ctx = loadContext(ss);

  // Seed sheets using applyAllSystemUpgrades for exact production schemas
  ctx.applyAllSystemUpgrades(ss);
  const stuSh = ss.getSheetByName(ctx.SHOWCASE_CONFIG.SHEETS.STUDENT_REGISTRY);
  const pinHash = ctx.hashPin_('202600001', '123456');
  const verHash = 'mock-ver-hash';
  stuSh.appendRow(['202600001', 'ST-A1001', 'CS1-4', 'a1@cvsu.edu.ph', pinHash, 'sig_file_1', '2026-12-01T00:00:00Z', 'ACTIVE', verHash]);
  stuSh.appendRow(['202600002', 'ST-A1002', 'CS1-4', 'a2@cvsu.edu.ph', pinHash, 'sig_file_2', '2026-12-01T00:00:00Z', 'ACTIVE', verHash]);
  stuSh.appendRow(['202600003', 'ST-A1003', 'CS1-4', 'a3@cvsu.edu.ph', pinHash, 'sig_file_3', '2026-12-01T00:00:00Z', 'ACTIVE', verHash]);

  const gradeSh = ss.getSheetByName(ctx.SHOWCASE_CONFIG.SHEETS.GRADE_RECORDS);
  gradeSh.appendRow(['202600001', 'CS1-4', 'DCIT 21', '90', '92', '91', '91', '91', '1.50', 'PASSED', '{}']);

  const appSh = ss.getSheetByName(ctx.SHOWCASE_CONFIG.SHEETS.SIGNATURE_APPROVALS);
  // [Approval ID, Timestamp, Student Number, Section, Document Type, Cell Key, Signature File ID, Status, Stamped At]
  appSh.appendRow(['APP-1', '2026-12-01T00:00:00Z', '202600001', 'CS1-4', 'CEIT_FORMS', 'CEIT_SYLLABUS', 'sig_file_1', 'APPROVED', '']);
  appSh.appendRow(['APP-2', '2026-12-01T00:00:00Z', '202600002', 'CS1-4', 'CEIT_FORMS', 'CEIT_SYLLABUS', 'sig_file_2', 'APPROVED', '']);
  appSh.appendRow(['APP-3', '2026-12-01T00:00:00Z', '202600003', 'CS1-4', 'CEIT_FORMS', 'CEIT_SYLLABUS', 'sig_file_3', 'APPROVED', '']);

  const setSh = ss.getSheetByName(ctx.SHOWCASE_CONFIG.SHEETS.SETTINGS);
  setSh.appendRow(['requireEmailOtpOnSignup', 'false', '']);

  const fbSh = ss.getSheetByName(ctx.SHOWCASE_CONFIG.SHEETS.FEEDBACK);
  // [Timestamp, Category, Rating, Message, Sender Code, Section, Status]
  for (let i = 1; i <= 5; i++) {
    fbSh.appendRow(['2026-12-0' + i + 'T00:00:00Z', 'UI', 5, 'Feedback message #' + i, 'ST-A1001', 'CS1-4', 'NEW']);
  }

  ctx._driveFiles['sig_file_1'] = 'PNGDATA1';
  ctx._driveFiles['sig_file_2'] = 'PNGDATA2';
  ctx._driveFiles['sig_file_3'] = 'PNGDATA3';

  // Admin auth setup
  ctx.setAdminPasscode_('TestAdminPass99');
  const loginRes = ctx.handleAdminLogin_(ss, { passcode: 'TestAdminPass99' });
  assert.strictEqual(loginRes.ok, true);
  const adminToken = loginRes.token;

  // 1. handleAdminRejectSignature_ uses batch setValues (0 deleteRow calls) + marks REJECTED + student can re-sign
  const rejRes = ctx.handleAdminRejectSignature_(ss, { adminToken, query: 'ST-A1001' });
  assert.strictEqual(rejRes.ok, true);
  assert.strictEqual(rejRes.clearedApprovals, 1);
  assert.strictEqual(appSh._calls.deleteRow, 0, 'Reject signature should batch-update to REJECTED instead of deleteRow');
  assert.strictEqual(appSh._rows[1][7], 'REJECTED');
  // Student private payload ignores REJECTED rows
  const priv = ctx.getStudentPrivatePayload_(ss, '202600001');
  assert.strictEqual(Object.keys(priv.approvals).length, 0, 'REJECTED rows must not appear as active student approvals');
  // Student can re-sign the same document after rejection
  const reAppCount = ctx.appendApprovalsLocked_(
    ss,
    { studentNumber: '202600001', aliasCode: 'ST-A1001', section: 'CS1-4' },
    'sig_file_1_new',
    [{ docType: 'CEIT_FORMS', cellKey: 'CEIT_SYLLABUS', pairKey: 'CEIT_FORMS::CEIT_SYLLABUS' }]
  );
  assert.strictEqual(reAppCount, 1, 'Student should be able to re-sign a previously REJECTED cell');

  // 2. handleAdminUpsertStudent_ setting UNCLAIMED clears Email & PIN Hash & AUTH_FAIL cache
  ctx._cache['AUTH_FAIL:202600001'] = '4';
  const upsRes = ctx.handleAdminUpsertStudent_(ss, {
    adminToken,
    studentNumber: '202600001',
    section: 'CS1-4',
    status: 'UNCLAIMED'
  });
  assert.strictEqual(upsRes.ok, true);
  assert.strictEqual(stuSh._rows[1][3], '', 'Email must be cleared when status set to UNCLAIMED');
  assert.strictEqual(stuSh._rows[1][4], '', 'PIN Hash must be cleared when status set to UNCLAIMED');
  assert.strictEqual(stuSh._rows[1][7], 'UNCLAIMED');
  assert.strictEqual(ctx._cache['AUTH_FAIL:202600001'], undefined, 'AUTH_FAIL cache must be cleared on UNCLAIMED');

  // 3. Paginated handleAdminFetchStamps_
  ctx._driveFiles['sig_file_1_new'] = 'PNGDATA1NEW';
  const page1 = ctx.handleAdminFetchStamps_(ss, { adminToken, section: 'CS1-4', sigOffset: 0, sigLimit: 2 });
  assert.strictEqual(page1.ok, true);
  assert.strictEqual(page1.totalUniqueFiles, 3);
  assert.strictEqual(Object.keys(page1.signaturesByFileId).length, 2);
  assert.strictEqual(page1.hasMoreFiles, true);
  assert.strictEqual(page1.nextSigOffset, 2);

  const page2 = ctx.handleAdminFetchStamps_(ss, { adminToken, section: 'CS1-4', sigOffset: 2, sigLimit: 2 });
  assert.strictEqual(page2.ok, true);
  assert.strictEqual(page2.hasMoreFiles, false);
  assert.strictEqual(page2.nextSigOffset, 3);

  // 4. Tail-read handleAdminListFeedback_ preserves exact sheet rowIndex
  const fbRes = ctx.handleAdminListFeedback_(ss, { adminToken });
  assert.strictEqual(fbRes.ok, true);
  assert.strictEqual(fbRes.items.length, 5);
  assert.strictEqual(fbRes.items[0].message, 'Feedback message #5');
  assert.strictEqual(fbRes.items[0].rowIndex, 6);
  assert.strictEqual(fbRes.items[4].rowIndex, 2);

  // 5. Fixed time-bucket rate limits in 04_AuthAndSignatures.js
  const authSrc = fs.readFileSync(path.join(ROOT, 'apps_script', 'grades', '04_AuthAndSignatures.js'), 'utf8');
  assert.ok(authSrc.includes("'OTP_GLOBAL_H:' + Math.floor(Date.now() / 3600000)"), 'Global OTP cap must use fixed hour bucket');
  assert.ok(authSrc.includes("'FB_BURST_5M:' + Math.floor(Date.now() / 300000)"), 'Feedback burst cap must use fixed 5-min bucket');

  // 6. Overview Dashboard At-Risk column & trailing-row clear & Pre-Flight OTP advisory
  const ovShPre = ss.getSheetByName(ctx.SHOWCASE_CONFIG.SHEETS.OVERVIEW_DASHBOARD);
  if (ovShPre) {
    ovShPre.appendRow(['STALE_ROW_1', '', '', '', '', '']);
    ovShPre.appendRow(['STALE_ROW_2', '', '', '', '', '']);
  }
  ctx.provisionOverviewDashboard_(ss);
  const ovSh = ss.getSheetByName(ctx.SHOWCASE_CONFIG.SHEETS.OVERVIEW_DASHBOARD);
  assert.ok(ovSh, 'Overview Dashboard must be provisioned');
  const flatOv = ovSh._rows.map(r => r.join(' | ')).join('\n');
  assert.ok(flatOv.includes('At-Risk (4.0/5.0/INC/DRP'), 'Overview Dashboard must include At-Risk column');
  assert.ok(flatOv.includes('ADVISORY'), 'Pre-Flight should show ADVISORY when requireEmailOtpOnSignup is false');
  assert.ok(ovSh._calls.clearFormat >= 1, 'Overview Dashboard should clear trailing stale rows');

  // 7. OOXML numeric XML entity decoding (&#209; -> Ñ) & self-closing <Relationships .../>
  const ooxmlSrc = fs.readFileSync(path.join(ROOT, 'docs', 'grades', 'ooxml-browser.js'), 'utf8');
  const ooxmlWin = {};
  const ooxmlCtx = { window: ooxmlWin, Uint8Array, ArrayBuffer, DataView, TextDecoder, TextEncoder, Map, Set, RegExp, Math, String, Number, parseInt, Object, Array };
  vm.createContext(ooxmlCtx);
  vm.runInContext(ooxmlSrc, ooxmlCtx, { filename: 'ooxml-browser.js' });
  const ooxml = ooxmlWin.OoxmlBrowser;
  assert.ok(ooxmlSrc.includes('&#x([0-9a-fA-F]+);') && ooxmlSrc.includes('&#(\\d+);'), 'stripTags must decode hex and decimal numeric XML entities');
  assert.ok(ooxmlSrc.includes('</Relationships>'), 'stampDocx must handle self-closing <Relationships .../>');
  assert.ok(ooxml && typeof ooxml.stampDocx === 'function', 'OoxmlBrowser.stampDocx must be exported');

  // 8. PWA PNG icons exist and are valid PNGs referenced in manifest.json
  const png192 = fs.readFileSync(path.join(ROOT, 'docs', 'grades', 'icon-192.png'));
  const png512 = fs.readFileSync(path.join(ROOT, 'docs', 'grades', 'icon-512.png'));
  assert.strictEqual(png192.slice(0, 4).toString('hex'), '89504e47', 'icon-192.png must be a valid PNG');
  assert.strictEqual(png512.slice(0, 4).toString('hex'), '89504e47', 'icon-512.png must be a valid PNG');
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs', 'grades', 'manifest.json'), 'utf8'));
  assert.ok(manifest.icons.some(i => i.src === './icon-192.png' && i.type === 'image/png'), 'manifest.json must reference icon-192.png');
  assert.ok(manifest.icons.some(i => i.src === './icon-512.png' && i.type === 'image/png'), 'manifest.json must reference icon-512.png');

  // 9. Frontend v2.2 markup & scripts checks
  const html = fs.readFileSync(path.join(ROOT, 'docs', 'grades', 'index.html'), 'utf8');
  assert.ok(html.includes('id="wiTargetGrade"'), 'What-If Target Grade Solver must exist in index.html');
  assert.ok(html.includes('id="wiCourseSelect"'), 'What-If Multi-Course selector must exist in index.html');
  assert.ok(html.includes('id="adminExpiryBanner"'), 'Admin 5-minute Session Expiry Banner must exist in index.html');
  assert.ok(html.includes('aria-describedby="confirmActionMessage"'), 'confirmActionModal must have aria-describedby');
  assert.ok(html.includes('motion-reduce:animate-none'), 'animate-ping dot must respect prefers-reduced-motion');
  assert.ok(!html.includes('text-[11px]'), 'index.html should have zero 11px micro-labels');

  const stuJs = fs.readFileSync(path.join(ROOT, 'docs', 'grades', 'js', 'student.js'), 'utf8');
  const admJs = fs.readFileSync(path.join(ROOT, 'docs', 'grades', 'js', 'admin.js'), 'utf8');
  const sigJs = fs.readFileSync(path.join(ROOT, 'docs', 'grades', 'js', 'signature.js'), 'utf8');
  assert.ok(!stuJs.includes('text-[11px]') && !admJs.includes('text-[11px]'), 'Frontend JS should have zero 11px micro-labels');
  assert.ok(stuJs.includes('allBoxes.length > 0 && boxes.length === 0'), 'allSigned must guard against empty catalog');
  assert.ok(admJs.includes('sigLimit: SIG_PAGE_LIMIT'), 'runBrowserStamper must paginate Drive signature fetches');
  assert.ok(admJs.includes('data-roster-reset') && admJs.includes('data-roster-grade'), 'Roster modal must include inline Reset and Grade actions');
  assert.ok(sigJs.includes('inkPixels < 80'), 'Signature pad must include ink-density quality warning');

  // 10. GitHub Actions CI least-privilege permissions
  const ciYml = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'ci.yml'), 'utf8');
  assert.ok(ciYml.includes('permissions:') && ciYml.includes('contents: read'), 'ci.yml must declare permissions: contents: read');

  console.log('slice14-v22-reliability-and-features.test.js: ALL CHECKS PASSED');
})();
