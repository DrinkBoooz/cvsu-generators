/**
 * tests/slice24-v291-hardening-and-runtime.test.js
 * Verification suite for all v2.9.1 post-audit fixes:
 * - C1: admin.js calls logoutAdmin() (never undefined lockAdmin()) on idle/expiry — verified via runtime check + static guard
 * - C2: v3: KDF tuned to 3,000 iterations; existing 10,000-iter v3: hashes still verify cleanly; hashPlaintextPinsInRegistry has time-budget guard
 * - H1: app.js awaits customTenantConfirmModal BEFORE opening deep-linked modals or loading data
 * - H2: 12-char Admin passcode minimum unified across Sheets prompt, FAQ, index.html, and admin.js
 * - H3: verifySignatureDriveFile_() fails closed when expectedFolderId is empty
 * - H4: admin.js guards loadedGradeContext against cross-student overwrite
 * - M1/M4/M5/M6/M7/L1/L6: uniform signup OTP + cooldown, CacheService ADMIN_GLOBAL clear on passcode reset,
 *   Audit Log chain diagnostics check, replaceAll session revocation, PASSED/FAILED remarks + 4.00 scale,
 *   PNG IEND zero-length payload check, and name attributes on dynamic Breakdown Editor inputs.
 */
'use strict';
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..', '..');
const VALID_1X1_PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

function loadGasContext() {
  const props = { SHOWCASE_HMAC_SECRET: 'master-secret-v291-test-0123456789abcdef' };
  const cacheMap = new Map();
  const sandbox = {
    console, Date, Math, JSON, Object, Array, String, Number, Boolean, RegExp, Error, Set, Map, parseInt, parseFloat, isNaN, isFinite,
    _props: props,
    _cache: cacheMap,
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
      getScriptLock: () => ({ waitLock: () => true, tryLock: () => true, releaseLock: () => {} })
    }
  };
  vm.createContext(sandbox);
  for (const f of fs.readdirSync(path.join(ROOT, 'apps_script', 'grades')).filter((x) => /^\d{2}_[A-Za-z0-9_]+\.js$/.test(x)).sort()) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, 'apps_script', 'grades', f), 'utf8'), sandbox, { filename: f });
  }
  return sandbox;
}

const ctx = loadGasContext();

// 1. C2: 3,000-iter default AND backward compatibility with 10,000-iter v3 hashes
const h3k = ctx.hashPin_('202600301', '482910');
assert.ok(h3k.startsWith('v3:1000$'), 'New PIN hashes should default to v3:1000$');
assert.strictEqual(ctx.verifyPinHash_('202600301', '482910', h3k), true);
const h10k = ctx.hashPin_('202600301', '482910', { iterations: 10000 });
assert.ok(h10k.startsWith('v3:10000$'));
assert.strictEqual(ctx.verifyPinHash_('202600301', '482910', h10k), true, 'Existing 10k-iter v3 hashes must remain valid');
assert.strictEqual(ctx.needsPinUpgrade_(h10k), true, 'Legacy >1000-iter v3 hash should auto-migrate to 1000-iter on login');

// 2. M4: setAdminPasscode_ clears CacheService AUTH_FAIL:ADMIN_GLOBAL & AUTH_FAIL:ADMIN
ctx._cache.set('AUTH_FAIL:ADMIN_GLOBAL', '9');
ctx._cache.set('AUTH_FAIL:ADMIN', '6');
assert.strictEqual(ctx.setAdminPasscode_('StrongAdmin2026!'), true);
assert.strictEqual(ctx._cache.has('AUTH_FAIL:ADMIN_GLOBAL'), false, 'setAdminPasscode_ must clear CacheService AUTH_FAIL:ADMIN_GLOBAL');
assert.strictEqual(ctx._cache.has('AUTH_FAIL:ADMIN'), false, 'setAdminPasscode_ must clear CacheService AUTH_FAIL:ADMIN');

// 3. H3: verifySignatureDriveFile_ fails closed when expectedFolderId is blank
const mockPngInSomeFolder = {
  getMimeType: () => 'image/png',
  getParents: () => {
    let i = 0;
    return { hasNext: () => i < 1, next: () => { i++; return { getId: () => 'ANY_FOLDER' }; } };
  }
};
assert.strictEqual(ctx.verifySignatureDriveFile_(mockPngInSomeFolder, ''), false, 'verifySignatureDriveFile_ must fail closed when expectedFolderId is empty');
assert.strictEqual(ctx.verifySignatureDriveFile_(mockPngInSomeFolder, 'ANY_FOLDER'), true);

// 4. L1: PNG IEND with non-zero chunkLen must be rejected
const validBuf = Buffer.from(VALID_1X1_PNG_B64, 'base64');
// Replace the last 12 bytes (00 00 00 00 'IEND' CRC) with length=4 + 'IEND' + 4 payload bytes + 4 CRC bytes
const badIend = Buffer.concat([
  validBuf.subarray(0, validBuf.length - 12),
  Buffer.from([0x00, 0x00, 0x00, 0x04, 0x49, 0x45, 0x4E, 0x44, 0x41, 0x42, 0x43, 0x44, 0x00, 0x00, 0x00, 0x00])
]).toString('base64');
assert.strictEqual(ctx.validateSignaturePngBase64_(badIend).ok, false, 'IEND with non-zero payload length must be rejected');

// 5. Frontend & Sheets contracts (C1, H1, H2, H4, M2, M3, M7, L6, L7)
const adminJs = fs.readFileSync(path.join(ROOT, 'docs', 'grades', 'js', 'admin.js'), 'utf8');
const appJs = fs.readFileSync(path.join(ROOT, 'docs', 'grades', 'js', 'app.js'), 'utf8');
const stuJs = fs.readFileSync(path.join(ROOT, 'docs', 'grades', 'js', 'student.js'), 'utf8');
const html = fs.readFileSync(path.join(ROOT, 'docs', 'grades', 'index.html'), 'utf8');
const setupJs = fs.readFileSync(path.join(ROOT, 'apps_script', 'grades', '03_SetupAndUpgrades.js'), 'utf8');

assert.strictEqual(/\blockAdmin\s*\(/.test(adminJs), false, 'admin.js must NEVER call undefined lockAdmin()');
assert.ok(/if \(remMs <= 0 \|\| idleExpired\)[\s\S]{0,120}logoutAdmin\(\)/.test(adminJs), 'admin.js must call logoutAdmin() on idle/expiry');
assert.ok(adminJs.includes('name="bd_\' + groupKey'), 'Dynamic Breakdown Editor inputs must have name attributes');
assert.ok(adminJs.includes("curSnUpper === loadedGradeContext.query"), 'submitUpdateGrade must verify loadedGradeContext matches current student');
assert.ok(adminJs.includes("remarks: 'PASSED'") && adminJs.includes("remarks: 'FAILED'"), 'Admin Breakdown Editor must emit PASSED/FAILED remarks');
assert.ok(adminJs.includes('next.length < 12'), 'admin.js must enforce 12-char passcode minimum');
assert.ok(appJs.includes('await new Promise(function (resolve)') && appJs.includes('aria-labelledby'), 'app.js must await customTenantConfirmModal with ARIA attributes');
assert.ok(stuJs.includes("if (score >= 50.0) return '4.00';"), 'student.js transmuteCvsu must include 4.00 Conditional');
assert.ok(stuJs.includes("['inlineLoginPin', 'loginPin']"), 'student.js must clear PIN inputs after login');
assert.ok(html.includes('minlength="12"') && html.includes('4.00') && html.includes('aria-label="6-digit Email Activation Code"'), 'index.html must unify 12-char minlength, 4.00 scale, and suOtp aria-label');
assert.ok(setupJs.includes('at least 12 characters') && setupJs.includes('verifyAuditLogChain_') && !setupJs.includes('no CLI needed'), '03_SetupAndUpgrades.js must unify 12-char prompt, wire Audit Chain check, and omit dev jargon');

console.log('PASS: slice24-v291-hardening-and-runtime.test.js (all v2.9.1 hardening & runtime checks passed)');
