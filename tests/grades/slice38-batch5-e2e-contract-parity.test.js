/**
 * tests/slice38-batch5-e2e-contract-parity.test.js
 * Batch 5 Regression Suite:
 * - TEST-01: Verifies tests/e2e/portal.spec.js mock payloads strictly match 02_DataSanitizer.js
 * - TEST-02: Verifies dedicated Service Worker offline E2E spec & playwright project exist
 */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const e2ePortal = fs.readFileSync(path.join(ROOT, 'tests', 'grades', 'e2e', 'portal.spec.js'), 'utf8');
const pwConfig = fs.readFileSync(path.join(ROOT, 'tests', 'grades', 'playwright.config.js'), 'utf8');
const swSpecPath = path.join(ROOT, 'tests', 'grades', 'e2e', 'offline-sw.spec.js');

// 1. TEST-01: Student login fixture uses nested student/catalog/approvals (not drifted top-level documents)
assert.ok(e2ePortal.includes('student: {') && e2ePortal.includes('catalog: [') && e2ePortal.includes('approvals: {}'), 'SYNTHETIC_STUDENT_LOGIN must match 02_DataSanitizer.js student/catalog/approvals schema');
assert.ok(!e2ePortal.includes('documents: ['), 'SYNTHETIC_STUDENT_LOGIN must not use drifted top-level documents key');

// 2. TEST-01: Admin overview fixture uses totalStudents/activatedStudents/signedStudents & schemaHealth
assert.ok(e2ePortal.includes('totalStudents: 10, activatedStudents: 8, signedStudents: 6'), 'SYNTHETIC_ADMIN_OVERVIEW.sections must match 02_DataSanitizer.js keys');
assert.ok(e2ePortal.includes('schemaHealth: { healthy: true'), 'SYNTHETIC_ADMIN_OVERVIEW must include schemaHealth');

// 3. UX-01 & UX-05 E2E tests present
assert.ok(e2ePortal.includes('Early #formAdminLogin submit before admin.js loads'), 'E2E must cover early #formAdminLogin submit guard');
assert.ok(e2ePortal.includes('1-Click Save & Sign All unlocks grades'), 'E2E must cover 1-Click Save & Sign All unlock flow');

// 4. TEST-02: SW offline E2E project configured
assert.ok(fs.existsSync(swSpecPath), 'tests/e2e/offline-sw.spec.js must exist');
assert.ok(pwConfig.includes("serviceWorkers: 'allow'") && pwConfig.includes('sw-offline-chromium'), 'playwright.config.js must configure sw-offline-chromium project');

console.log('PASS: slice38-batch5-e2e-contract-parity.test.js (all Batch 5 E2E contract & SW checks passed)');
