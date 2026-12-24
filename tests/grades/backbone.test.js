'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..', '..');

function loadGasContext() {
  const context = vm.createContext({
    console,
    Date,
    Object,
    Array,
    Set,
    Map,
    JSON,
    String,
    Number,
    Boolean,
    RegExp,
    Error,
    isNaN
  });

  const files = fs
    .readdirSync(path.join(ROOT, 'apps_script', 'grades'))
    .filter((f) => /^\d{2}_[A-Za-z0-9_]+\.js$/.test(f))
    .sort();

  assert.ok(files.length >= 5, `Expected at least 5 GAS backbone modules, found ${files.length}`);

  for (const file of files) {
    const code = fs.readFileSync(path.join(ROOT, 'apps_script', 'grades', file), 'utf8');
    vm.runInContext(code, context, { filename: file });
  }
  return context;
}

(function runBackboneTests() {
  const ctx = loadGasContext();

  // 1. Formula injection defense
  assert.strictEqual(ctx.safeCell_('=SUM(A1:A5)'), "'=SUM(A1:A5)");
  assert.strictEqual(ctx.safeCell_('+1234'), "'+1234");
  assert.strictEqual(ctx.safeCell_('95.5'), '95.5');
  assert.strictEqual(ctx.safeCell_(null), '');

  // 2. Cross-realm date check
  assert.strictEqual(ctx.isValidDate_(new Date()), true);
  assert.strictEqual(ctx.isValidDate_(new Date('invalid')), false);
  assert.strictEqual(ctx.isValidDate_('2026-12-12'), false);

  // 3. PII field stripping (synthetic data only)
  const stripped = ctx.stripPiiFields_({
    aliasCode: 'ANON-001',
    section: 'Section A',
    finalGrade: '1.25',
    studentName: 'SYNTHETIC_SHOULD_STRIP',
    studentNumber: '202600001',
    email: 'synthetic@example.invalid'
  });
  assert.strictEqual(stripped.aliasCode, 'ANON-001');
  assert.strictEqual(stripped.section, 'Section A');
  assert.strictEqual(stripped.finalGrade, '1.25');
  assert.strictEqual('studentName' in stripped, false);
  assert.strictEqual('studentNumber' in stripped, false);
  assert.strictEqual('email' in stripped, false);

  // 4. Public endpoint & master upgrade stubs
  const payload = ctx.doGet({});
  assert.strictEqual(payload.ok, true);
  assert.ok(Array.isArray(payload.items));

  const upgradeRes = ctx.applyAllSystemUpgrades();
  assert.strictEqual(upgradeRes.ok, true);

  console.log('PASS: tests/backbone.test.js (all backbone & PII-safety checks passed)');
})();
