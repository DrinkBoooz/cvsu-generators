/**
 * tests/slice36-batch3-frontend-perf-and-a11y.test.js
 * Batch 3 Regression Suite:
 * - PERF-04: Parallel client bootstrap Promise.all([loadPublicShowcase(), restoreSessions()])
 *            and concurrent admin bundle preload in restoreSessions()
 * - UX-03: Scoped localStorage SWR publicMetaV1 cache & deduplicated offline/sync status
 * - UX-04: Skip-link >=44px mobile touch target in input.css & compiled styles.css
 * - SEC-03: Tightened CSP style-src 'self' (no 'unsafe-inline') and zero inline style mutations
 * - SEC-01 UI: Feedback modal disables submission when feedbackAccessMode=authenticated and signed out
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
const adminJs = fs.readFileSync(path.join(ROOT, 'docs', 'grades', 'js', 'admin.js'), 'utf8');

// 1. PERF-04: Parallel bootstrap & concurrent admin preload
assert.ok(appJs.includes('Promise.all([loadPublicShowcase(), restoreSessions()])'), 'init() must run loadPublicShowcase and restoreSessions in parallel');
assert.ok(appJs.includes("Api.apiPost({ action: 'adminOverview', adminToken: savedAdm })") && appJs.includes('ensureAdminLoaded().catch'), 'restoreSessions() must preload admin bundle concurrently with adminOverview');

// 2. UX-03: SWR public meta cache & deduplicated offline status
assert.ok(appJs.includes("Api.storagePrefix + 'publicMetaV1'"), 'Public meta cache must be scoped by deployment storagePrefix');
assert.ok(appJs.includes('hydrateCachedPublicMeta()') && appJs.includes('saveCachedPublicMeta(meta, data.version)'), 'init/loadPublicShowcase must hydrate and refresh SWR public meta');
assert.ok(appJs.includes("updated.classList.toggle('hidden', kind !== 'ok')"), 'setConnectionStatus must hide #lastUpdatedLabel on error/connecting to avoid duplicate Sync failed text');

// 3. UX-04: Skip link >= 44px touch target
assert.ok(inputCss.includes('.skip-link') && inputCss.includes('min-height: 44px'), 'docs/input.css .skip-link must enforce min-height: 44px');
assert.ok(stylesCss.includes('.skip-link') && stylesCss.includes('min-height:44px'), 'Compiled docs/styles.css must include 44px .skip-link rule');

// 4. SEC-03: Tight CSP without style-src unsafe-inline and zero inline style usages in app/admin JS
assert.ok(html.includes("style-src 'self';"), 'CSP must enforce style-src self without unsafe-inline');
assert.ok(!html.includes("'unsafe-inline'"), 'CSP must not include unsafe-inline');
assert.ok(!appJs.includes('style="'), 'app.js must not inject inline style attributes');
assert.ok(!adminJs.includes('.style.'), 'admin.js must not mutate inline .style properties');

// 5. SEC-01 UI: Feedback modal gates on feedbackAccessMode=authenticated
assert.ok(appJs.includes("meta.feedbackAccessMode === 'authenticated' && !Api.state.studentToken"), 'openFeedbackModal must gate anonymous submission when feedbackAccessMode is authenticated');

console.log('PASS: slice36-batch3-frontend-perf-and-a11y.test.js (all Batch 3 frontend perf, a11y & CSP checks passed)');
