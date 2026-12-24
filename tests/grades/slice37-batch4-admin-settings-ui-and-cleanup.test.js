/**
 * tests/slice37-batch4-admin-settings-ui-and-cleanup.test.js
 * Batch 4 Regression Suite:
 * - Admin Settings UI wiring for Feedback Access control (admSetFeedbackAccess)
 * - Cleanup of orphaned duplicate JSDoc blocks in 04_AuthAndSignatures.js
 */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const html = fs.readFileSync(path.join(ROOT, 'docs', 'grades', 'index.html'), 'utf8');
const adminJs = fs.readFileSync(path.join(ROOT, 'docs', 'grades', 'js', 'admin.js'), 'utf8');
const authJs = fs.readFileSync(path.join(ROOT, 'apps_script', 'grades', '04_AuthAndSignatures.js'), 'utf8');

assert.ok(html.includes('id="admSetFeedbackAccess"'), 'Admin Settings form must include admSetFeedbackAccess select');
assert.ok(html.includes('<option value="authenticated">Signed-In Students Only</option>'), 'admSetFeedbackAccess must offer Signed-In Students Only option');
assert.ok(adminJs.includes("admSetFeedbackAccess: s.feedbackAccessMode || 'public'"), 'populateSettingsForm must hydrate admSetFeedbackAccess');
assert.ok(adminJs.includes("feedbackAccessMode: document.getElementById('admSetFeedbackAccess')"), 'saveAdminSettings must submit feedbackAccessMode');
assert.ok(!authJs.includes('issued at or before this moment is rejected immediately.\n * @param {string} studentNumber\n */\n/**\n * Computes a deterministic shard'), 'Orphaned duplicate JSDoc block above studentRevocationBucketKey_ must be removed');

console.log('PASS: slice37-batch4-admin-settings-ui-and-cleanup.test.js (all Batch 4 admin UI & cleanup checks passed)');
