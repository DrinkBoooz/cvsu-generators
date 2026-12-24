/**
 * tests/slice30-batch4-admin-and-schema.test.js
 * Verification suite for Batch 4 — Admin UX/UI & Data Workspace Overhaul:
 * - M-01: CLI CSV importer writes 9-column student_registry.csv including Verification Key
 * - M-02: Public Showcase & Admin Overview pass counts use strict numeric 1.00–3.00 parity (ignoring conflicting text Remarks)
 * - M-03: Auto-Managed sheet protection restricts non-owner editors where supported
 * - Admin UI surfaces pre-rollover Drive backup confirmation filename
 */
'use strict';
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..', '..');

function makeSheet(name, initialRows) {
  const data = initialRows.map((r) => r.slice());
  return {
    getName: () => name,
    getLastRow: () => data.length,
    getLastColumn: () => (data[0] ? data[0].length : 0),
    getRange: (r, c, numR, numC) => ({
      getValues: () => {
        const out = [];
        for (let i = 0; i < numR; i++) {
          const row = data[r - 1 + i] || [];
          const slice = [];
          for (let j = 0; j < numC; j++) {
            const v = row[c - 1 + j];
            slice.push(v === undefined ? '' : v);
          }
          out.push(slice);
        }
        return out;
      }
    })
  };
}

function loadGasContext(ss) {
  const sandbox = {
    console, Date, Math, JSON, Object, Array, String, Number, Boolean, RegExp, Error, Set, Map, parseInt, parseFloat, isNaN, isFinite,
    SpreadsheetApp: { getActiveSpreadsheet: () => ss },
    Utilities: {
      DigestAlgorithm: { SHA_256: 'SHA_256' }, Charset: { UTF_8: 'UTF_8' },
      computeDigest: (_a, i) => Array.from(crypto.createHash('sha256').update(String(i), 'utf8').digest()),
      computeHmacSha256Signature: (i, k) => Array.from(crypto.createHmac('sha256', String(k)).update(String(i), 'utf8').digest()),
      formatDate: (d) => new Date(d).toISOString().slice(0, 10),
      getUuid: () => crypto.randomUUID()
    },
    PropertiesService: {
      getScriptProperties: () => ({ getProperty: () => 'batch4-secret-0123456789abcdef012345', setProperty: () => {}, deleteProperty: () => {} })
    },
    CacheService: {
      getScriptCache: () => ({ get: () => null, put: () => {}, remove: () => {} })
    }
  };
  vm.createContext(sandbox);
  for (const f of fs.readdirSync(path.join(ROOT, 'apps_script', 'grades')).filter((x) => /^\d{2}_[A-Za-z0-9_]+\.js$/.test(x)).sort()) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, 'apps_script', 'grades', f), 'utf8'), sandbox, { filename: f });
  }
  return sandbox;
}

// 1. M-01: scripts/import-school-files.js emits 9 columns including Verification Key
const importerSrc = fs.readFileSync(path.join(ROOT, 'scripts', 'grades', 'import-school-files.js'), 'utf8');
assert.ok(
  importerSrc.includes("'Status', 'Verification Key'"),
  'import-school-files.js must include Col 9 Verification Key in student_registry.csv headers'
);
assert.ok(
  importerSrc.includes("registryRows.push([sn, aliasCode, sec, '', pin, '', '', 'ACTIVE', '']);"),
  'import-school-files.js must push 9 columns per student_registry.csv row'
);

// 2. M-02: Strict numeric 1.00–3.00 pass-count parity across Public Showcase & Admin Overview
const ss = {
  getSheetByName: (name) => ({
    'Settings': makeSheet('Settings', [
      ['Key', 'Value'],
      ['publishEnabled', 'TRUE'],
      ['publicBoardMode', 'fullAnonymized']
    ]),
    'Student Registry': makeSheet('Student Registry', [
      ['Student Number', 'Alias Code', 'Section', 'Email', 'PIN Hash', 'Signature File ID', 'Signature Updated At', 'Status', 'Verification Key'],
      ['202600001', 'ST-001', 'CS1-1', 'a@cvsu.edu.ph', 'h', '', '', 'ACTIVE', 'v'],
      ['202600002', 'ST-002', 'CS1-1', 'b@cvsu.edu.ph', 'h', '', '', 'ACTIVE', 'v'],
      ['202600003', 'ST-003', 'CS1-1', 'c@cvsu.edu.ph', 'h', '', '', 'ACTIVE', 'v'],
      ['202600004', 'ST-004', 'CS1-1', 'd@cvsu.edu.ph', 'h', '', '', 'ACTIVE', 'v']
    ]),
    'Grade Records': makeSheet('Grade Records', [
      ['Student Number', 'Alias Code', 'Section', 'Course Code', 'Lecture', 'Lab', 'Exam', 'Total', 'Average', 'Final Grade', 'Remarks', 'Updated At', 'Breakdown JSON'],
      ['202600001', 'ST-001', 'CS1-1', 'CS101', 90, 90, 90, 90, 90, 1.50, 'PASSED', '2026-01-01', '{}'],
      ['202600002', 'ST-002', 'CS1-1', 'CS101', 75, 75, 75, 75, 75, 3.00, '', '2026-01-01', '{}'],
      // Conflicting stale text Remarks = PASSED but failing/INC numeric grade — MUST NOT count as passed
      ['202600003', 'ST-003', 'CS1-1', 'CS101', 50, 50, 50, 50, 50, 5.00, 'PASSED', '2026-01-01', '{}'],
      ['202600004', 'ST-004', 'CS1-1', 'CS101', 0, 0, 0, 0, 0, 'INC', 'PASSED', '2026-01-01', '{}']
    ]),
    'Public Showcase': makeSheet('Public Showcase', [
      ['Alias Code', 'Section', 'Course Code', 'Final Grade', 'Remarks', 'Docs Signed'],
      ['ST-001', 'CS1-1', 'CS101', 1.50, 'PASSED', 1],
      ['ST-002', 'CS1-1', 'CS101', 3.00, '', 1],
      ['ST-003', 'CS1-1', 'CS101', 5.00, 'PASSED', 1],
      ['ST-004', 'CS1-1', 'CS101', 'INC', 'PASSED', 1]
    ])
  }[name] || null)
};

const ctx = loadGasContext(ss);
const pub = ctx.getPublicShowcaseData_(ss);
const adm = ctx.getAdminOverviewData_(ss);
assert.strictEqual(pub.summary.passedCount, 2, 'Public Showcase must count only numeric 1.00–3.00 grades as passed');
assert.strictEqual(adm.totals.passedCount, 2, 'Admin Overview must count only numeric 1.00–3.00 grades as passed');

// 3. M-03: Sheet protection restricts non-owner editors on Auto-Managed tabs
const setupSrc = fs.readFileSync(path.join(ROOT, 'apps_script', 'grades', '03_SetupAndUpgrades.js'), 'utf8');
assert.ok(setupSrc.includes('prot.removeEditors(prot.getEditors())'), '03_SetupAndUpgrades.js must restrict non-owner editors on Auto-Managed sheets');
assert.ok(setupSrc.includes('prot.setDomainEdit(false)'), '03_SetupAndUpgrades.js must disable domain-wide edit on protected sheets');

// 4. Admin UI displays rollover backup filename
const adminJs = fs.readFileSync(path.join(ROOT, 'docs', 'grades', 'js', 'admin.js'), 'utf8');
assert.ok(adminJs.includes('res.backupFileName'), 'admin.js must display pre-rollover backup filename on term reset');

// 5. Hardened extractLastName() strips parenthetical notes and suffixes (including double dots like "Jr..")
const ooxmlSrc = fs.readFileSync(path.join(ROOT, 'docs', 'grades', 'ooxml-browser.js'), 'utf8');
const ooxmlSb = { window: {}, console, Uint8Array, ArrayBuffer, DataView, TextDecoder, TextEncoder, Map, Set, Object, Array, String, Number, Boolean, RegExp, Math, Date, JSON, parseInt, parseFloat, isNaN, isFinite };
ooxmlSb.self = ooxmlSb.window;
vm.createContext(ooxmlSb);
vm.runInContext(ooxmlSrc, ooxmlSb, { filename: 'ooxml-browser.js' });
const ext = ooxmlSb.window.OoxmlBrowser.extractLastName;
assert.strictEqual(ext('SANTOS JR.., JUAN M.'), 'SANTOS', 'Must strip double-dot Jr.. suffix before comma');
assert.strictEqual(ext('REYES SR., PEDRO'), 'REYES', 'Must strip Sr. suffix before comma');
assert.strictEqual(ext('CRUZ (III), MARIA'), 'CRUZ', 'Must strip parenthetical note before comma');
assert.strictEqual(ext('DE LA CRUZ IV, JOSE'), 'DE LA CRUZ', 'Must preserve compound surname while stripping IV suffix');
assert.strictEqual(ext('JUAN DELA CRUZ JR.'), 'CRUZ', 'Must strip trailing suffix when no comma is present');
assert.strictEqual(ext('DELOS SANTOS, ANA (Transferee)'), 'DELOS SANTOS', 'Must preserve compound surname and strip trailing annotation');

console.log('slice30-batch4-admin-and-schema.test.js: ALL PASS');
