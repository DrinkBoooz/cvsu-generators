/**
 * tests/slice29-batch3-ux-and-frontend-perf.test.js
 * Verification suite for Batch 3 — User UX/UI & Frontend Perf Overhaul:
 * - U-01: Mobile <=640px >=44px touch target rules in docs/input.css and compiled docs/styles.css
 * - U-02: Core scripts use defer; admin.js & ooxml-browser.js are NOT eagerly loaded in index.html or SW precache
 * - U-03: Client-side 6-digit PIN & 12-char admin passcode validation in HTML + JS before fetch()
 * - U-04: CSP connect-src includes 'self' alongside script.google.com / script.googleusercontent.com
 * - U-05: Admin workspace section (#viewAdmin) is wrapped in <template id="adminWorkspaceTpl"> and mounted lazily
 */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const html = fs.readFileSync(path.join(ROOT, 'docs', 'grades', 'index.html'), 'utf8');
const inputCss = fs.readFileSync(path.join(ROOT, 'docs', 'grades', 'input.css'), 'utf8');
const stylesCss = fs.readFileSync(path.join(ROOT, 'docs', 'grades', 'styles.css'), 'utf8');
const appJs = fs.readFileSync(path.join(ROOT, 'docs', 'grades', 'js', 'app.js'), 'utf8');
const studentJs = fs.readFileSync(path.join(ROOT, 'docs', 'grades', 'js', 'student.js'), 'utf8');
const adminJs = fs.readFileSync(path.join(ROOT, 'docs', 'grades', 'js', 'admin.js'), 'utf8');
const swJs = fs.readFileSync(path.join(ROOT, 'docs', 'grades', 'sw.js'), 'utf8');

// 1. U-01: Mobile touch target rules present in input.css and compiled styles.css
assert.ok(inputCss.includes('@media (max-width: 640px)'), 'input.css must include <=640px mobile touch target media query');
assert.ok(inputCss.includes('min-height: 44px'), 'input.css must enforce min-height: 44px on mobile controls');
assert.ok(stylesCss.includes('max-width:640px') || stylesCss.includes('max-width: 640px'), 'compiled styles.css must contain mobile touch target media query');
assert.ok(stylesCss.includes('min-height:44px') || stylesCss.includes('min-height: 44px'), 'compiled styles.css must contain 44px min-height rule');

// 2. U-02: Deferred core scripts and lazy admin/OOXML bundle loading
assert.ok(html.includes('<script src="./js/api.js" defer></script>'), 'api.js must be deferred');
assert.ok(html.includes('<script src="./js/signature.js" defer></script>'), 'signature.js must be deferred');
assert.ok(html.includes('<script src="./js/student.js" defer></script>'), 'student.js must be deferred');
assert.ok(html.includes('<script src="./js/app.js" defer></script>'), 'app.js must be deferred');
assert.strictEqual(html.includes('<script src="./js/admin.js"'), false, 'admin.js must NOT be eagerly loaded in index.html');
assert.strictEqual(html.includes('<script src="./ooxml-browser.js"'), false, 'ooxml-browser.js must NOT be eagerly loaded in index.html');
assert.ok(appJs.includes("loadScriptOnce('./ooxml-browser.js')"), 'app.js must lazy-load ooxml-browser.js on demand');
assert.ok(appJs.includes("loadScriptOnce('./js/admin.js')"), 'app.js must lazy-load admin.js on demand');
assert.strictEqual(swJs.includes("'./js/admin.js'"), false, 'sw.js must NOT precache admin.js for student loads');
assert.strictEqual(swJs.includes("'./ooxml-browser.js'"), false, 'sw.js must NOT precache ooxml-browser.js for student loads');

// 3. U-03: Client-side PIN and admin passcode length/format validation
assert.ok(/id="inlineLoginPin"[^>]*minlength="6"[^>]*pattern="\[0-9\]\{6\}"/.test(html), '#inlineLoginPin must enforce minlength=6 and pattern=[0-9]{6}');
assert.ok(/id="loginPin"[^>]*minlength="6"[^>]*pattern="\[0-9\]\{6\}"/.test(html), '#loginPin must enforce minlength=6 and pattern=[0-9]{6}');
assert.ok(/id="adminPasscodeInput"[^>]*minlength="12"/.test(html), '#adminPasscodeInput must enforce minlength=12');
assert.ok(studentJs.includes('/^\\d{6}$/.test(pin)'), 'student.js must validate 6-digit numeric PIN before API POST');
assert.ok(adminJs.includes('passcode.length < 12'), 'admin.js must validate 12-char passcode before API POST');

// 4. U-04: CSP connect-src includes 'self'
assert.ok(/connect-src\s+'self'\s+https:\/\/script\.google\.com\s+https:\/\/script\.googleusercontent\.com/.test(html), 'CSP connect-src must include self alongside GAS endpoints');

// 5. U-05: Admin workspace DOM wrapped in <template id="adminWorkspaceTpl">
assert.ok(html.includes('<div id="adminWorkspaceMount"></div>'), 'index.html must include adminWorkspaceMount placeholder');
assert.ok(html.includes('<template id="adminWorkspaceTpl">'), 'index.html must wrap #viewAdmin inside adminWorkspaceTpl');
assert.ok(appJs.includes("document.getElementById('adminWorkspaceTpl')"), 'app.js must mount adminWorkspaceTpl lazily');

// 6. Performance polish: API deduplication, debounced search, render memoization, optimistic rollback, slow-request tracing
const apiJs = fs.readFileSync(path.join(ROOT, 'docs', 'grades', 'js', 'api.js'), 'utf8');
const webAppGas = fs.readFileSync(path.join(ROOT, 'apps_script', 'grades', '05_WebAppEndpoints.js'), 'utf8');
assert.ok(apiJs.includes('inFlightReads') && apiJs.includes('DEDUPE_READ_ACTIONS'), 'api.js must deduplicate concurrent read requests');
assert.ok(apiJs.includes('function debounce(') && apiJs.includes('debounce: debounce'), 'api.js must export debounce helper');
assert.ok(appJs.includes('Api.debounce(') && appJs.includes('lastSectionPillsKey'), 'app.js must debounce search and memoize section pills');
assert.ok(adminJs.includes('Api.debounce(') && adminJs.includes('prevFbStatus') && adminJs.includes('prevStatus'), 'admin.js must debounce roster search and use optimistic updates with rollback');
assert.ok(webAppGas.includes('traceSlowRequest_') && webAppGas.includes('SLOW_REQUEST_THRESHOLD_MS_'), '05_WebAppEndpoints.js must trace slow requests');

console.log('slice29-batch3-ux-and-frontend-perf.test.js: ALL PASS');
