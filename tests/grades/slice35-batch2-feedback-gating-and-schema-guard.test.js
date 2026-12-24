/**
 * tests/slice35-batch2-feedback-gating-and-schema-guard.test.js
 * Batch 2 Regression Suite:
 * - SEC-01: feedbackAccessMode setting (public vs authenticated) & submitFeedback enforcement
 * - ADMIN-01: Canonical schema header-drift guard in validateWorkbookSchemaHeaders_,
 *             applyAllSystemUpgrades(), getAdminOverviewData_(), and doGet?action=health
 */
'use strict';
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..', '..');

function createMockSheet(name, initialRows) {
  const data = (initialRows || []).map((r) => r.slice());
  return {
    _name: name,
    _data: data,
    getName: () => name,
    getLastRow: () => data.length,
    getLastColumn: () => (data[0] ? data[0].length : 0),
    getSheetId: () => 100 + name.length,
    setFrozenRows: () => {},
    setTabColor: () => {},
    setColumnWidth: () => {},
    setColumnWidths: () => {},
    autoResizeColumn: () => {},
    getFilter: () => null,
    getMaxRows: () => Math.max(100, data.length),
    getMaxColumns: () => Math.max(15, data[0] ? data[0].length : 15),
    getRange: (row, col, numRows, numCols) => ({
      getValues: () => {
        const out = [];
        for (let r = 0; r < numRows; r++) {
          const src = data[row - 1 + r] || [];
          const line = [];
          for (let c = 0; c < numCols; c++) line.push(src[col - 1 + c] !== undefined ? src[col - 1 + c] : '');
          out.push(line);
        }
        return out;
      },
      setValues: (vals) => {
        for (let r = 0; r < vals.length; r++) {
          while (data.length < row + r) data.push([]);
          for (let c = 0; c < vals[r].length; c++) data[row - 1 + r][col - 1 + c] = vals[r][c];
        }
      },
      setFontWeight: () => ({ setBackground: () => ({ setFontColor: () => ({ setWrap: () => {} }) }) }),
      setBackground: () => {},
      setFontColor: () => {},
      setWrap: () => {},
      setHorizontalAlignment: () => {},
      setVerticalAlignment: () => {},
      setNumberFormat: () => {},
      setDataValidation: () => {},
      clearDataValidations: () => {},
      clearContent: () => {},
      setNote: () => {},
      merge: () => {},
      setFontSize: () => {}
    }),
    appendRow: (row) => { data.push(row.slice()); },
    clearConditionalFormatRules: () => {},
    setConditionalFormatRules: () => {},
    getConditionalFormatRules: () => []
  };
}

function loadGasContext() {
  const props = { SHOWCASE_HMAC_SECRET: 'master-secret-batch2-test-0123456789abcdef' };
  const cacheMap = new Map();
  const sheets = {};
  const wb = {
    getId: () => 'MOCK_WB_B2',
    getSheetByName: (name) => sheets[name] || null,
    insertSheet: (name) => { sheets[name] = createMockSheet(name, []); return sheets[name]; },
    getSheets: () => Object.values(sheets),
    setActiveSheet: () => {},
    moveActiveSheet: () => {},
    toast: () => {}
  };

  const sandbox = {
    console, Date, Math, JSON, Object, Array, String, Number, Boolean, RegExp, Error, Set, Map, parseInt, parseFloat, isNaN, isFinite,
    _props: props,
    _cache: cacheMap,
    _wb: wb,
    _sheets: sheets,
    SpreadsheetApp: {
      getActiveSpreadsheet: () => wb,
      newDataValidation: () => ({
        requireValueInList: () => ({ setAllowInvalid: () => ({ build: () => ({}) }) })
      }),
      newConditionalFormatRule: () => ({
        whenTextEqualTo: () => ({ setBackground: () => ({ setFontColor: () => ({ setRanges: () => ({ build: () => ({}) }) }) }) }),
        whenNumberGreaterThan: () => ({ setBackground: () => ({ setFontColor: () => ({ setRanges: () => ({ build: () => ({}) }) }) }) })
      })
    },
    Utilities: {
      DigestAlgorithm: { SHA_256: 'SHA_256' }, Charset: { UTF_8: 'UTF_8' },
      computeDigest: (_a, i) => Array.from(crypto.createHash('sha256').update(String(i), 'utf8').digest()),
      computeHmacSha256Signature: (i, k) => Array.from(crypto.createHmac('sha256', String(k)).update(String(i), 'utf8').digest()),
      formatDate: (d) => new Date(d).toISOString().slice(0, 10),
      getUuid: () => crypto.randomUUID(),
      base64Encode: (b) => Buffer.from(b).toString('base64'),
      base64Decode: (s) => Array.from(Buffer.from(String(s), 'base64')),
      base64EncodeWebSafe: (b) => Buffer.from(String(b), 'utf8').toString('base64url'),
      base64DecodeWebSafe: (s) => Array.from(Buffer.from(String(s), 'base64url')),
      newBlob: (b) => ({ getBytes: () => b, getDataAsString: () => Buffer.from(b).toString('utf8') })
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => (k in props ? props[k] : null),
        setProperty: (k, v) => { props[k] = String(v); },
        deleteProperty: (k) => { delete props[k]; }
      })
    },
    CacheService: {
      getScriptCache: () => ({
        get: (k) => (cacheMap.has(k) ? cacheMap.get(k) : null),
        put: (k, v) => { cacheMap.set(k, String(v)); },
        remove: (k) => { cacheMap.delete(k); }
      })
    },
    LockService: {
      getScriptLock: () => ({
        hasLock: () => false,
        waitLock: () => true,
        tryLock: () => true,
        releaseLock: () => {}
      })
    }
  };
  vm.createContext(sandbox);
  for (const f of fs.readdirSync(path.join(ROOT, 'apps_script', 'grades')).filter((x) => /^\d{2}_[A-Za-z0-9_]+\.js$/.test(x)).sort()) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, 'apps_script', 'grades', f), 'utf8'), sandbox, { filename: f });
  }
  return sandbox;
}

const ctx = loadGasContext();

// 1. Provision workbook via applyAllSystemUpgrades() -> canonical headers pass
const upgOk = ctx.applyAllSystemUpgrades(ctx._wb);
assert.strictEqual(upgOk.ok, true, 'applyAllSystemUpgrades must pass on canonical headers');
const healthyCheck = ctx.validateWorkbookSchemaHeaders_(ctx._wb);
assert.strictEqual(healthyCheck.healthy, true);
assert.strictEqual(healthyCheck.checkedSheets, 4);
assert.strictEqual(healthyCheck.issues.length, 0);

// Health endpoint returns schemaHealthy: true & pendingTrashCount: 0 with zero PII
const healthOk = ctx.doGet({ parameter: { action: 'health' } });
assert.strictEqual(healthOk.ok, true);
assert.strictEqual(healthOk.schemaHealthy, true);
assert.strictEqual(healthOk.pendingTrashCount, 0);

// 2. SEC-01: feedbackAccessMode public vs authenticated
const pubMeta = ctx.getPublicShowcaseData_(ctx._wb);
assert.strictEqual(pubMeta.meta.feedbackAccessMode, 'public');

// Anonymous feedback allowed in public mode
const fbPub = ctx.handleSubmitFeedback_(ctx._wb, { category: 'Other', rating: 5, message: 'Public mode test feedback.' });
assert.strictEqual(fbPub.ok, true, 'Anonymous feedback must succeed when feedbackAccessMode=public');

// Reject invalid feedbackAccessMode in admin settings update
const badSet = ctx.handleAdminUpdateSettings_(ctx._wb, { settings: { feedbackAccessMode: 'invalid_val' } });
assert.strictEqual(badSet.ok, false, 'Invalid feedbackAccessMode must be rejected');

// Switch to authenticated mode
const setAuth = ctx.handleAdminUpdateSettings_(ctx._wb, { settings: { feedbackAccessMode: 'authenticated' } });
assert.strictEqual(setAuth.ok, true);
assert.strictEqual(setAuth.settings.feedbackAccessMode, 'authenticated');

// Anonymous feedback is now blocked
const fbBlocked = ctx.handleSubmitFeedback_(ctx._wb, { category: 'Other', rating: 4, message: 'Should be blocked now.', clientNonce: 'nonce12345678' });
assert.strictEqual(fbBlocked.ok, false, 'Anonymous feedback must be blocked when feedbackAccessMode=authenticated');
assert.ok(/sign in/i.test(fbBlocked.error), 'Error message must instruct student to sign in');

// Authenticated student feedback succeeds
const stuPin = ctx.hashPin_('202600801', '582914');
ctx._sheets['Student Registry'].appendRow(['202600801', 'ST-FB801', 'CS4-1', 'fb801@cvsu.edu.ph', stuPin, '', '', 'ACTIVE', '']);
const stuToken = ctx.issueSessionToken_('202600801', 45);
const fbAuth = ctx.handleSubmitFeedback_(ctx._wb, { category: 'Feature Idea', rating: 5, message: 'Signed-in student feedback works!', token: stuToken });
assert.strictEqual(fbAuth.ok, true, 'Authenticated student feedback must succeed in authenticated mode');

// 3. ADMIN-01: Header drift detection across validator, overview, health endpoint, and upgrades
ctx._sheets['Grade Records']._data[0][9] = 'DriftedColumn';
const driftCheck = ctx.validateWorkbookSchemaHeaders_(ctx._wb);
assert.strictEqual(driftCheck.healthy, false, 'Drifted Grade Records header must fail schema validation');
assert.strictEqual(driftCheck.issues.length, 1);
assert.strictEqual(driftCheck.issues[0].sheet, 'Grade Records');
assert.strictEqual(driftCheck.issues[0].column, 10);
assert.strictEqual(driftCheck.issues[0].expected, 'Transmuted');
assert.strictEqual(driftCheck.issues[0].actual, 'DriftedColumn');

ctx.invalidateAdminOverviewCache_();
const ovDrift = ctx.getAdminOverviewData_(ctx._wb);
assert.strictEqual(ovDrift.schemaHealth.healthy, false);
assert.ok(ovDrift.capacityWarnings.some((w) => w.includes('Schema header drift')), 'Admin overview must warn on schema header drift');

const healthDrift = ctx.doGet({ parameter: { action: 'health' } });
assert.strictEqual(healthDrift.schemaHealthy, false, '?action=health must report schemaHealthy:false on drift');

const upgDrift = ctx.applyAllSystemUpgrades(ctx._wb);
assert.strictEqual(upgDrift.ok, false, 'applyAllSystemUpgrades must report failure when headers drifted');
assert.ok(upgDrift.steps.some((s) => s.status === 'ERROR' && String(s.detail || '').includes('Header drift')));

console.log('PASS: slice35-batch2-feedback-gating-and-schema-guard.test.js (all Batch 2 feature checks passed)');
