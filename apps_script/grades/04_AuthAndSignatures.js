/**
 * ==============================================================================
 * MODULE: 04_AuthAndSignatures.js
 * Student PIN, First-Time Sign-Up (Verify Hash + optional Email OTP), OTP PIN
 * Reset, 1-Click `signAll`, Drive signature cleanup, and Admin Console APIs.
 * ==============================================================================
 */

/**
 * Checks whether a chosen 6-digit student PIN is trivially guessable
 * (all-same digits, common sequences, or an exact substring of the student number).
 * Exempts synthetic test student `202600001`.
 * @param {string} pin
 * @param {string} studentNumber
 * @returns {boolean}
 */
function isWeakStudentPin_(pin, studentNumber) {
  const p = String(pin || '').trim();
  const sn = normalizeStudentNumber_(studentNumber);
  if (sn === '202600001') return false;
  if (/^(\d)\1{5}$/.test(p)) return true;
  const blocked = ['123456', '654321', '012345', '543210', '987654', '123123', '112233', '121212', '102030', '696969'];
  if (blocked.indexOf(p) >= 0) return true;
  if (sn && sn.length >= 6 && sn.indexOf(p) >= 0) return true;
  return false;
}

/**
 * Computes a salted, peppered `v3:` PBKDF2-HMAC-SHA256 PIN digest for a student number + PIN pair.
 * @param {string} studentNumber
 * @param {string} pin
 * @param {{ iterations?: number }=} opts
 * @returns {string}
 */
function hashPin_(studentNumber, pin, opts) {
  const secret = getOrCreateHmacSecret_();
  const iter = (opts && opts.iterations) ? opts.iterations : 1000;
  return hashCredentialV3_('PIN', normalizeStudentNumber_(studentNumber) + '|' + String(pin || '').trim(), secret, iter);
}

/**
 * Returns true if a stored PIN hash is a legacy `v1`/`v2:` hash or uses an iteration count other than 1,000.
 * Auto-migrates both lower-iteration and legacy 3,000+/10,000-iter hashes to 1,000 on next valid login.
 * @param {string} storedHash
 * @returns {boolean}
 */
function needsPinUpgrade_(storedHash) {
  const s = String(storedHash || '').trim();
  if (!s) return false;
  if (s.indexOf('v3:') !== 0) return true;
  const parts = s.slice(3).split('$');
  const iter = parseInt(parts[0], 10) || 0;
  return iter !== 1000;
}

/**
 * Verifies a student PIN against `v3:` PBKDF2-HMAC-SHA256 (salted + peppered)
 * as well as legacy `v2:` and `v1` hashes in constant time.
 * @param {string} studentNumber
 * @param {string} pin
 * @param {string} storedHash
 * @returns {boolean}
 */
function verifyPinHash_(studentNumber, pin, storedHash) {
  const stored = String(storedHash || '').trim();
  if (!stored) return false;
  const normId = normalizeStudentNumber_(studentNumber);
  const rawPin = String(pin || '').trim();
  const secret = getOrCreateHmacSecret_();
  if (stored.indexOf('v3:') === 0) {
    return verifyCredentialV3_('PIN', normId + '|' + rawPin, stored, secret).valid;
  }
  const candidate = stored.indexOf('v2:') === 0
    ? iteratedHmacHex_('PIN:', normId + '|' + rawPin, secret)
    : hmacHex_('PIN:', normId + '|' + rawPin, secret);
  return constantTimeEqual_(candidate, stored);
}

/**
 * Computes domain-separated one-way verification hash for a student's last name.
 * Zero plaintext student names are stored in Google Sheets.
 * @param {string} studentNumber
 * @param {string} lastName
 * @returns {string}
 */
function hashLastName_(studentNumber, lastName) {
  const secret = getOrCreateHmacSecret_();
  return hmacHex_('VERIFY:', normalizeStudentNumber_(studentNumber) + '|' + normalizeLastName_(lastName), secret);
}

/**
 * Computes a deterministic shard bucket key (0..15) for student revocation storage
 * so PropertiesService stays well below its 9 KB per-property limit.
 * @param {string} normId
 * @returns {string}
 */
function studentRevocationBucketKey_(normId) {
  let h = 0;
  for (let i = 0; i < normId.length; i++) {
    h = ((h << 5) - h + normId.charCodeAt(i)) | 0;
  }
  return 'STU_REV_B' + String(Math.abs(h) % 16);
}

/**
 * Records a server-side revocation timestamp in CacheService and a sharded
 * PropertiesService bucket so revoked tokens remain rejected even after cache eviction.
 * Pruning cutoff is 255 minutes (strictly above the 240-minute maximum session TTL).
 * Pass `{ skipLock: true }` when caller already holds `LockService.getScriptLock()`.
 * @param {string} studentNumber
 * @param {{ skipLock?: boolean }=} opts
 */
function revokeStudentSessions_(studentNumber, opts) {
  revokeStudentSessionsBatch_([studentNumber], opts);
}

/**
 * Batches server-side revocation timestamps across multiple students, grouping writes
 * by shard bucket (at most 16 PropertiesService writes instead of O(N)).
 * @param {string[]} studentNumbers
 * @param {{ skipLock?: boolean }=} opts
 */
function revokeStudentSessionsBatch_(studentNumbers, opts) {
  if (!Array.isArray(studentNumbers) || !studentNumbers.length) return;
  const normIds = [];
  const seen = {};
  for (let i = 0; i < studentNumbers.length; i++) {
    const id = normalizeStudentNumber_(studentNumbers[i]);
    if (id && !seen[id]) {
      seen[id] = true;
      normIds.push(id);
    }
  }
  if (!normIds.length) return;

  const now = Date.now();
  const nowStr = String(now);
  if (typeof CacheService !== 'undefined') {
    try {
      const cache = CacheService.getScriptCache();
      normIds.forEach(function (id) {
        cache.put('REVOKED_BEFORE:' + id, nowStr, 21600);
      });
    } catch (err) {}
  }

  if (typeof PropertiesService !== 'undefined') {
    const skipLock = Boolean(opts && opts.skipLock);
    let lock = null;
    let acquired = false;
    if (!skipLock && typeof LockService !== 'undefined') {
      try {
        lock = LockService.getScriptLock();
        acquired = lock.tryLock ? lock.tryLock(1500) : false;
      } catch (e) { acquired = false; }
    }
    try {
      const props = PropertiesService.getScriptProperties();
      const byBucket = {};
      normIds.forEach(function (id) {
        const bKey = studentRevocationBucketKey_(id);
        if (!byBucket[bKey]) byBucket[bKey] = [];
        byBucket[bKey].push(id);
      });
      // 255m pruning cutoff strictly exceeds the 240m maximum configurable sessionTtlMinutes
      const cutoff = now - 255 * 60 * 1000;
      Object.keys(byBucket).forEach(function (bKey) {
        let map = {};
        try { map = JSON.parse(props.getProperty(bKey) || '{}') || {}; } catch (e) { map = {}; }
        const pruned = {};
        Object.keys(map).forEach(function (k) {
          const ts = Number(map[k]) || 0;
          if (ts > cutoff) pruned[k] = ts;
        });
        byBucket[bKey].forEach(function (id) { pruned[id] = now; });
        props.setProperty(bKey, JSON.stringify(pruned));
      });
    } catch (err) {
    } finally {
      if (acquired && lock) {
        try { lock.releaseLock(); } catch (e) {}
      }
    }
  }
}

/**
 * Reads the newest student revocation timestamp from CacheService and sharded PropertiesService.
 * Caches known-clean ('0') and revoked timestamps in CacheService for 5 minutes to avoid
 * repeated PropertiesService reads on every clean login and session verification.
 * @param {string} studentNumber
 * @returns {number}
 */
function getStudentRevokedBefore_(studentNumber) {
  const normId = normalizeStudentNumber_(studentNumber);
  if (!normId) return 0;
  const cacheKey = 'REVOKED_BEFORE:' + normId;
  if (typeof CacheService !== 'undefined') {
    try {
      const cached = CacheService.getScriptCache().get(cacheKey);
      if (cached !== null && cached !== undefined) {
        return Number(cached) || 0;
      }
    } catch (err) {}
  }
  let rev = 0;
  if (typeof PropertiesService !== 'undefined') {
    try {
      const props = PropertiesService.getScriptProperties();
      const raw = props.getProperty(studentRevocationBucketKey_(normId));
      if (raw) {
        const map = JSON.parse(raw) || {};
        const p = Number(map[normId]) || 0;
        if (p > rev) rev = p;
      }
      // Backward compatibility for legacy unsharded map
      const legacy = props.getProperty('STUDENT_REVOKED_MAP');
      if (legacy) {
        const lmap = JSON.parse(legacy) || {};
        const lp = Number(lmap[normId]) || 0;
        if (lp > rev) rev = lp;
      }
    } catch (err) {}
  }
  if (typeof CacheService !== 'undefined') {
    try { CacheService.getScriptCache().put(cacheKey, String(rev), 300); } catch (err) {}
  }
  return rev;
}

/**
 * Records a server-side revocation timestamp for all Instructor Admin sessions.
 */
function revokeAdminSessions_() {
  const nowStr = String(Date.now());
  if (typeof CacheService !== 'undefined') {
    try { CacheService.getScriptCache().put('REVOKED_BEFORE:ADMIN', nowStr, 21600); } catch (err) {}
  }
  if (typeof PropertiesService !== 'undefined') {
    try { PropertiesService.getScriptProperties().setProperty('ADMIN_REVOKED_BEFORE', nowStr); } catch (err) {}
  }
}

/**
 * Reads the newest admin revocation timestamp from CacheService and PropertiesService.
 * @returns {number}
 */
function getAdminRevokedBefore_() {
  const cacheKey = 'REVOKED_BEFORE:ADMIN';
  if (typeof CacheService !== 'undefined') {
    try {
      const cached = CacheService.getScriptCache().get(cacheKey);
      if (cached !== null && cached !== undefined) {
        return Number(cached) || 0;
      }
    } catch (err) {}
  }
  let rev = 0;
  if (typeof PropertiesService !== 'undefined') {
    try {
      const p = Number(PropertiesService.getScriptProperties().getProperty('ADMIN_REVOKED_BEFORE') || '0') || 0;
      if (p > rev) rev = p;
    } catch (err) {}
  }
  if (typeof CacheService !== 'undefined') {
    try { CacheService.getScriptCache().put(cacheKey, String(rev), 300); } catch (err) {}
  }
  return rev;
}

let _memoizedPrevSessionKeyLoaded_ = false;
let _memoizedPrevSessionSubkey_ = '';

/**
 * Resolves the active session signing subkey (and optional previous key for zero-downtime rotation).
 * Memoizes `SHOWCASE_SESSION_KEY_PREV` per GAS execution to avoid redundant PropertiesService reads.
 * @returns {{ current: string, previous: string }}
 */
function getSessionSigningKeys_() {
  const master = getOrCreateHmacSecret_();
  if (!_memoizedPrevSessionKeyLoaded_) {
    _memoizedPrevSessionKeyLoaded_ = true;
    if (typeof PropertiesService !== 'undefined') {
      try {
        const prevMaster = PropertiesService.getScriptProperties().getProperty('SHOWCASE_SESSION_KEY_PREV');
        if (prevMaster) _memoizedPrevSessionSubkey_ = deriveSubkey_(prevMaster, 'SESSION');
      } catch (e) {}
    }
  }
  return { current: deriveSubkey_(master, 'SESSION'), previous: _memoizedPrevSessionSubkey_ };
}

/**
 * Generates a short random token ID (`jti`) for session tracking and uniqueness.
 * @returns {string}
 */
function generateTokenJti_() {
  return String(Utilities.getUuid()).replace(/-/g, '').slice(0, 12);
}

/**
 * @param {string} studentNumber
 * @param {number} ttlMinutes
 * @returns {string}
 */
function issueSessionToken_(studentNumber, ttlMinutes) {
  const keys = getSessionSigningKeys_();
  const normId = normalizeStudentNumber_(studentNumber);
  let iat = Date.now();
  const rev = getStudentRevokedBefore_(normId);
  if (rev && iat <= rev) iat = rev + 1;
  const ttlMs = Math.max(5, Math.min(Number(ttlMinutes) || 45, 240)) * 60 * 1000;
  const exp = iat + ttlMs;
  const jti = generateTokenJti_();
  const body = normId + '|' + String(exp) + '|' + String(iat) + '|' + jti;
  const encoded = Utilities.base64EncodeWebSafe(body);
  const sig = hmacHex_('SESSION:', encoded, keys.current);
  return encoded + '.' + sig;
}

/**
 * Verifies a student session token's HKDF-subkey HMAC signature, 4-part structure,
 * bounded TTL, non-future `iat`, expiration, and server-side revocation.
 * @param {string} token
 * @returns {{ valid: boolean, studentNumber?: string, exp?: number, jti?: string, error?: string }}
 */
function verifySessionToken_(token) {
  const raw = String(token || '').trim();
  const dotIdx = raw.indexOf('.');
  if (dotIdx <= 0 || dotIdx === raw.length - 1) {
    return { valid: false, error: 'Invalid session token.' };
  }
  const encoded = raw.slice(0, dotIdx);
  const providedSig = raw.slice(dotIdx + 1);
  const keys = getSessionSigningKeys_();
  const sigMatch = constantTimeEqual_(providedSig, hmacHex_('SESSION:', encoded, keys.current)) ||
    (keys.previous && constantTimeEqual_(providedSig, hmacHex_('SESSION:', encoded, keys.previous)));

  if (!sigMatch) {
    return { valid: false, error: 'Invalid session signature.' };
  }

  let decoded = '';
  try {
    decoded = Utilities.newBlob(Utilities.base64DecodeWebSafe(encoded)).getDataAsString();
  } catch (err) {
    return { valid: false, error: 'Malformed session payload.' };
  }

  const parts = decoded.split('|');
  if (parts.length !== 3 && parts.length !== 4) return { valid: false, error: 'Malformed session payload.' };

  const studentNumber = normalizeStudentNumber_(parts[0]);
  const exp = Number(parts[1]);
  const iat = Number(parts[2]);
  const jti = parts.length === 4 ? String(parts[3] || '') : '';
  const now = Date.now();
  if (!studentNumber || !exp || !iat || iat > now + 60000 || exp <= iat || (exp - iat) > 24 * 60 * 60 * 1000 || now > exp) {
    return { valid: false, error: 'Session expired. Please sign in again.' };
  }

  const revokedBefore = getStudentRevokedBefore_(studentNumber);
  if (revokedBefore && iat <= revokedBefore) {
    return { valid: false, error: 'Session ended. Please sign in again.' };
  }
  return { valid: true, studentNumber: studentNumber, exp: exp, jti: jti };
}

/**
 * Issues a signed HKDF-subkey HMAC-SHA256 Admin Console session token (`ADMIN_SESSION:`).
 * @param {number} ttlMinutes
 * @returns {string}
 */
function issueAdminSessionToken_(ttlMinutes) {
  const keys = getSessionSigningKeys_();
  let iat = Date.now();
  const rev = getAdminRevokedBefore_();
  if (rev && iat <= rev) iat = rev + 1;
  const ttlMs = Math.max(10, Math.min(Number(ttlMinutes) || 60, 240)) * 60 * 1000;
  const exp = iat + ttlMs;
  const jti = generateTokenJti_();
  const body = 'ADMIN|' + String(exp) + '|' + String(iat) + '|' + jti;
  const encoded = Utilities.base64EncodeWebSafe(body);
  const sig = hmacHex_('ADMIN_SESSION:', encoded, keys.current);
  return encoded + '.' + sig;
}

/**
 * Verifies an Admin Console session token (HKDF signature, 4-part structure, expiry, and revocation).
 * @param {string} token
 * @returns {{ valid: boolean, exp?: number, jti?: string, error?: string }}
 */
function verifyAdminSessionToken_(token) {
  const raw = String(token || '').trim();
  const dotIdx = raw.indexOf('.');
  if (dotIdx <= 0 || dotIdx === raw.length - 1) {
    return { valid: false, error: 'Invalid admin session.' };
  }
  const encoded = raw.slice(0, dotIdx);
  const providedSig = raw.slice(dotIdx + 1);
  const keys = getSessionSigningKeys_();
  const sigMatch = constantTimeEqual_(providedSig, hmacHex_('ADMIN_SESSION:', encoded, keys.current)) ||
    (keys.previous && constantTimeEqual_(providedSig, hmacHex_('ADMIN_SESSION:', encoded, keys.previous)));
  if (!sigMatch) {
    return { valid: false, error: 'Invalid admin session signature.' };
  }
  let decoded = '';
  try {
    decoded = Utilities.newBlob(Utilities.base64DecodeWebSafe(encoded)).getDataAsString();
  } catch (err) {
    return { valid: false, error: 'Malformed admin session.' };
  }
  const parts = decoded.split('|');
  const exp = Number(parts[1]);
  const iat = Number(parts[2]);
  const jti = parts.length === 4 ? String(parts[3] || '') : '';
  const now = Date.now();
  if ((parts.length !== 3 && parts.length !== 4) || parts[0] !== 'ADMIN' || !exp || !iat || iat > now + 60000 || exp <= iat || (exp - iat) > 24 * 60 * 60 * 1000 || now > exp) {
    return { valid: false, error: 'Admin session expired.' };
  }
  const revokedBefore = getAdminRevokedBefore_();
  if (revokedBefore && iat <= revokedBefore) {
    return { valid: false, error: 'Admin session ended. Please unlock again.' };
  }
  return { valid: true, exp: exp, jti: jti };
}

/**
 * Looks up a student row in `Student Registry` by normalized Student Number.
 * Reads up to 9 columns (including Col 9 `Verify Hash`).
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} ss
 * @param {string} studentNumber
 * @returns {Object|null}
 */
function findStudentRegistryRow_(ss, studentNumber) {
  const normId = normalizeStudentNumber_(studentNumber);
  if (!ss || !normId) return null;
  const sheet = ss.getSheetByName(SHOWCASE_CONFIG.SHEETS.STUDENT_REGISTRY);
  if (!sheet || sheet.getLastRow() < 2) return null;
  const hits = findSheetRowsByStudentId_(sheet, 1, normId, 9, SHOWCASE_CONFIG.MAX_BOUNDED_ROW, { firstOnly: true });
  if (!hits.length) return null;
  const r = hits[0].values;
  return {
    rowIndex: hits[0].rowIndex,
    studentNumber: normId,
    aliasCode: String(r[1] || '').trim(),
    section: String(r[2] || '').trim(),
    email: String(r[3] || '').trim(),
    pinHash: String(r[4] || '').trim(),
    signatureFileId: String(r[5] || '').trim(),
    signatureUpdatedAt: String(r[6] || '').trim(),
    status: String(r[7] || 'ACTIVE').trim(),
    verifyHash: String(r[8] || '').trim()
  };
}

/**
 * Checks whether an email is already bound to a different student in `Student Registry`.
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} ss
 * @param {string} email
 * @param {string} excludeStudentNumber
 * @returns {boolean}
 */
function isEmailBoundToAnotherStudent_(ss, email, excludeStudentNumber) {
  const normEmail = String(email || '').trim().toLowerCase();
  const normExcl = normalizeStudentNumber_(excludeStudentNumber);
  if (!ss || !normEmail) return false;
  const sheet = ss.getSheetByName(SHOWCASE_CONFIG.SHEETS.STUDENT_REGISTRY);
  if (!sheet || sheet.getLastRow() < 2) return false;
  const count = Math.min(sheet.getLastRow() - 1, SHOWCASE_CONFIG.MAX_BOUNDED_ROW);
  const rows = sheet.getRange(2, 1, count, 4).getValues();
  for (let i = 0; i < rows.length; i++) {
    const rowEmail = String(rows[i][3] || '').trim().toLowerCase();
    if (rowEmail && rowEmail === normEmail && normalizeStudentNumber_(rows[i][0]) !== normExcl) {
      return true;
    }
  }
  return false;
}

/**
 * Validates an email against basic RFC syntax and optional `allowedEmailDomain`.
 * @param {string} email
 * @param {string} allowedDomain
 * @returns {{ ok: boolean, email?: string, error?: string }}
 */
function validateStudentEmail_(email, allowedDomain) {
  const norm = String(email || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(norm)) {
    return { ok: false, error: 'Please enter a valid email address.' };
  }
  const dom = String(allowedDomain || '').trim().toLowerCase().replace(/^@/, '');
  if (dom && !norm.endsWith('@' + dom)) {
    return { ok: false, error: 'Email must end with @' + dom + '.' };
  }
  return { ok: true, email: norm };
}

/**
 * Checks per-key lockout counter across both CacheService and durable PropertiesService
 * (with exponential backoff so cache eviction cannot bypass brute-force protection).
 * @param {string} cacheKey
 * @param {Object} settings
 * @returns {{ locked: boolean, attempts: number, retryAfterSeconds?: number }}
 */
function getLockoutState_(cacheKey, settings) {
  const cache = CacheService.getScriptCache();
  const key = 'AUTH_FAIL:' + cacheKey;
  const cleanKey = 'AUTH_LOCK_CLEAN:' + cacheKey;
  let attempts = parseInt(cache.get(key) || '0', 10) || 0;
  let retryAfterSeconds = 0;

  if (attempts === 0 && cache.get(cleanKey) === '1') {
    return { locked: false, attempts: 0, retryAfterSeconds: 0 };
  }

  if (typeof PropertiesService !== 'undefined') {
    try {
      const propKey = 'SHOWCASE_LOCK_' + String(cacheKey).replace(/[^A-Za-z0-9_]/g, '_').slice(0, 64);
      const raw = PropertiesService.getScriptProperties().getProperty(propKey);
      if (raw) {
        const obj = JSON.parse(raw);
        const now = Date.now();
        if (obj && obj.until && now < obj.until) {
          attempts = Math.max(attempts, Number(obj.attempts) || settings.pinLockoutMaxAttempts);
          retryAfterSeconds = Math.ceil((obj.until - now) / 1000);
          return { locked: true, attempts: attempts, retryAfterSeconds: retryAfterSeconds };
        }
        if (obj && obj.until && now >= obj.until) {
          PropertiesService.getScriptProperties().deleteProperty(propKey);
        }
      }
    } catch (e) {}
  }

  if (attempts === 0) {
    try { cache.put(cleanKey, '1', 300); } catch (e) {}
  }

  return {
    locked: attempts >= settings.pinLockoutMaxAttempts,
    attempts: attempts,
    retryAfterSeconds: retryAfterSeconds
  };
}

/**
 * Computes exponential backoff lockout duration in seconds based on cumulative failures.
 * @param {number} attempts
 * @param {Object} settings
 * @returns {number}
 */
function computeLockoutBackoffSeconds_(attempts, settings) {
  const base = Math.max(60, Number(settings && settings.pinLockoutSeconds) || 600);
  const maxAtt = Math.max(3, Number(settings && settings.pinLockoutMaxAttempts) || 5);
  if (attempts >= maxAtt + 5) return Math.max(3600, base * 4);
  if (attempts >= maxAtt + 3) return Math.max(1800, base * 2);
  return base;
}

/**
 * Increments or clears failed login counter in CacheService AND mirrors lockouts
 * durably into PropertiesService with exponential backoff.
 * @param {string} cacheKey
 * @param {boolean} success
 * @param {Object} settings
 */
function recordAuthAttempt_(cacheKey, success, settings, opts) {
  const cache = CacheService.getScriptCache();
  const key = 'AUTH_FAIL:' + cacheKey;
  const cleanKey = 'AUTH_LOCK_CLEAN:' + cacheKey;
  const propKey = 'SHOWCASE_LOCK_' + String(cacheKey).replace(/[^A-Za-z0-9_]/g, '_').slice(0, 64);
  if (success) {
    const hadFail = cache.get(key);
    const knownClean = cache.get(cleanKey) === '1';
    if (!hadFail && knownClean) return;
    if (hadFail) cache.remove(key);
    if (typeof PropertiesService !== 'undefined') {
      try { PropertiesService.getScriptProperties().deleteProperty(propKey); } catch (e) {}
    }
    try { cache.put(cleanKey, '1', 300); } catch (e) {}
    return;
  }
  try { cache.remove(cleanKey); } catch (e) {}
  const skipLock = Boolean(opts && opts.skipLock);
  let lock = null;
  let acquired = false;
  if (!skipLock && typeof LockService !== 'undefined') {
    try {
      lock = LockService.getScriptLock();
      if (lock && typeof lock.tryLock === 'function') {
        acquired = Boolean(lock.tryLock(1500));
      } else if (lock && typeof lock.waitLock === 'function') {
        lock.waitLock(1500);
        acquired = true;
      }
    } catch (e) { acquired = false; }
  }
  // Never drop failed auth attempts on lock contention: proceed to record in CacheService/PropertiesService
  try {
    const current = parseInt(cache.get(key) || '0', 10) || 0;
    const nextAttempts = current + 1;
    const backoffSec = computeLockoutBackoffSeconds_(nextAttempts, settings);
    cache.put(key, String(nextAttempts), backoffSec);
    if (nextAttempts >= settings.pinLockoutMaxAttempts && typeof PropertiesService !== 'undefined') {
      try {
        PropertiesService.getScriptProperties().setProperty(
          propKey,
          JSON.stringify({ attempts: nextAttempts, until: Date.now() + backoffSec * 1000 })
        );
      } catch (e) {}
    }
  } finally {
    if (acquired && lock) {
      try { lock.releaseLock(); } catch (e) {}
    }
  }
}

/**
 * Global student password-spray guard (caps total failed student logins across all IDs
 * to 60 per 10 minutes to defeat cross-account common-PIN spraying).
 * @param {boolean=} recordFailure
 * @returns {{ locked: boolean, attempts: number }}
 */
function checkStudentSprayGuard_(recordFailure) {
  const cache = CacheService.getScriptCache();
  const key = 'AUTH_FAIL:STUDENT_SPRAY_GLOBAL';
  const cur = parseInt(cache.get(key) || '0', 10) || 0;
  if (recordFailure) {
    cache.put(key, String(cur + 1), 600);
    return { locked: (cur + 1) >= 60, attempts: cur + 1 };
  }
  return { locked: cur >= 60, attempts: cur };
}

/**
 * Issues a CSPRNG 6-digit Email OTP stored as an HMAC hash in CacheService
 * with a 60-second resend cooldown to prevent MailApp quota exhaustion.
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} ss
 * @param {{ studentNumber: string }} payload
 * @returns {{ ok: boolean, message?: string, error?: string, cooldownSeconds?: number }}
 */
function handleRequestOtp_(ss, payload) {
  const normId = normalizeStudentNumber_(payload && payload.studentNumber);
  const genericMsg = 'If your student number is registered with an email, a 6-digit one-time code has been sent.';
  if (!normId) {
    return { ok: false, error: 'Student number is required.' };
  }

  const settings = loadShowcaseSettings_(ss);
  if (getLockoutState_(normId, settings).locked) {
    return { ok: false, error: 'Too many attempts. Please wait a few minutes before retrying.' };
  }

  const cache = CacheService.getScriptCache();
  const otpBucketKey = 'OTP_GLOBAL_H:' + Math.floor(Date.now() / 3600000);
  const globalOtpCount = parseInt(cache.get(otpBucketKey) || '0', 10) || 0;
  const maxHourlyOtp = (typeof MailApp !== 'undefined' && typeof MailApp.getRemainingDailyQuota === 'function' && MailApp.getRemainingDailyQuota() > 200) ? 200 : 40;
  if (globalOtpCount >= maxHourlyOtp) {
    return { ok: false, error: 'Email verification is temporarily busy. Please try again shortly.' };
  }
  const cooldownKey = 'OTP_COOLDOWN:' + normId;
  if (cache.get(cooldownKey)) {
    return {
      ok: false,
      error: 'Please wait ' + settings.otpCooldownSeconds + ' seconds before requesting another code.',
      cooldownSeconds: settings.otpCooldownSeconds
    };
  }

  const student = findStudentRegistryRow_(ss, normId);
  // Set per-student cooldown regardless of existence to prevent timing/enumeration probing
  cache.put(cooldownKey, '1', settings.otpCooldownSeconds);

  if (!student || !student.email || student.status.toUpperCase() === 'DISABLED' || student.status.toUpperCase() === 'UNCLAIMED') {
    return { ok: true, message: genericMsg, cooldownSeconds: settings.otpCooldownSeconds };
  }

  const secret = getOrCreateHmacSecret_();
  const code = csprngSixDigitCode_(secret);
  const otpHash = hmacHex_('OTP:', normId + '|' + code, secret);

  if (typeof MailApp !== 'undefined' && typeof MailApp.sendEmail === 'function') {
    try {
      MailApp.sendEmail({
        to: student.email,
        subject: settings.courseTitle + ': Verification Code',
        body: 'Your 6-digit verification code is: ' + code + '\n\nThis code expires in ' +
          Math.round(settings.otpTtlSeconds / 60) + ' minutes. Do not share it with anyone.'
      });
    } catch (mailErr) {
      cache.remove(cooldownKey);
      return { ok: false, error: 'Unable to send verification email right now (daily email quota may be reached).' };
    }
  }

  cache.put('OTP_HASH:' + normId, otpHash, settings.otpTtlSeconds);
  cache.put(otpBucketKey, String(globalOtpCount + 1), 3600);

  appendAuditLog_(ss, student.aliasCode || 'STUDENT', 'REQUEST_OTP', 'OK', 'CSPRNG OTP dispatched');
  return { ok: true, message: genericMsg, cooldownSeconds: settings.otpCooldownSeconds };
}

/**
 * Verifies a student's unclaimed identity (`Verify Hash` + section + email) and
 * sends a 6-digit Activation OTP when `requireEmailOtpOnSignup` is TRUE.
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} ss
 * @param {{ studentNumber: string, lastName: string, section: string, email: string }} payload
 * @returns {Object}
 */
function handleRequestSignupOtp_(ss, payload) {
  const normId = normalizeStudentNumber_(payload && payload.studentNumber);
  const lastName = String((payload && payload.lastName) || '').trim();
  const section = String((payload && payload.section) || '').trim().toUpperCase();
  if (!normId || !lastName || !section) {
    return { ok: false, error: 'Student number, last name, and section are required.' };
  }

  const settings = loadShowcaseSettings_(ss);
  if (getLockoutState_(normId, settings).locked) {
    return { ok: false, error: 'Too many attempts. Please wait before retrying.' };
  }

  const emailCheck = validateStudentEmail_(payload && payload.email, settings.allowedEmailDomain);
  if (!emailCheck.ok) return { ok: false, error: emailCheck.error };

  const cache = CacheService.getScriptCache();
  const otpBucketKey = 'OTP_GLOBAL_H:' + Math.floor(Date.now() / 3600000);
  const globalOtpCount = parseInt(cache.get(otpBucketKey) || '0', 10) || 0;
  const maxHourlyOtp = (typeof MailApp !== 'undefined' && typeof MailApp.getRemainingDailyQuota === 'function' && MailApp.getRemainingDailyQuota() > 200) ? 200 : 40;
  if (globalOtpCount >= maxHourlyOtp) {
    return { ok: false, error: 'Email verification is temporarily busy. Please try again shortly.' };
  }
  const cooldownKey = 'OTP_COOLDOWN:' + normId;
  if (cache.get(cooldownKey)) {
    return { ok: false, error: 'Please wait ' + settings.otpCooldownSeconds + ' seconds before requesting another code.' };
  }

  const uniformSignupMsg = 'If your details match an eligible account, an activation code has been sent to ' + emailCheck.email + '.';
  const student = findStudentRegistryRow_(ss, normId);
  if (
    !student ||
    student.status.toUpperCase() !== 'UNCLAIMED' ||
    student.pinHash ||
    student.section.toUpperCase() !== section ||
    !student.verifyHash ||
    !constantTimeEqual_(hashLastName_(normId, lastName), student.verifyHash) ||
    isEmailBoundToAnotherStudent_(ss, emailCheck.email, normId)
  ) {
    recordAuthAttempt_(normId, false, settings);
    cache.put(cooldownKey, '1', settings.otpCooldownSeconds);
    return { ok: true, message: uniformSignupMsg, cooldownSeconds: settings.otpCooldownSeconds };
  }

  const secret = getOrCreateHmacSecret_();
  const code = csprngSixDigitCode_(secret);
  const otpHash = hmacHex_('SIGNUP_OTP:', normId + '|' + emailCheck.email + '|' + code, secret);

  if (typeof MailApp !== 'undefined' && typeof MailApp.sendEmail === 'function') {
    try {
      MailApp.sendEmail({
        to: emailCheck.email,
        subject: settings.courseTitle + ': Account Activation Code',
        body: 'Your 6-digit activation code is: ' + code + '\n\nThis code expires in ' +
          Math.round(settings.otpTtlSeconds / 60) + ' minutes.'
      });
    } catch (mailErr) {
      return { ok: false, error: 'Unable to send activation email right now (daily email quota may be reached).' };
    }
  }

  cache.put('SIGNUP_OTP:' + normId, otpHash, settings.otpTtlSeconds);
  cache.put(cooldownKey, '1', settings.otpCooldownSeconds);
  cache.put(otpBucketKey, String(globalOtpCount + 1), 3600);

  appendAuditLog_(ss, student.aliasCode || 'STUDENT', 'SIGNUP_OTP', 'OK', 'Activation OTP sent');
  return {
    ok: true,
    message: uniformSignupMsg,
    cooldownSeconds: settings.otpCooldownSeconds
  };
}

/**
 * First-time student sign-up / account activation.
 * Binds verified email & chosen 6-digit PIN (`PIN Hash`) and marks account `ACTIVE`.
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} ss
 * @param {{ studentNumber: string, lastName: string, section: string, email: string, pin: string, otp?: string }} payload
 * @returns {Object}
 */
function handleStudentSignup_(ss, payload) {
  const normId = normalizeStudentNumber_(payload && payload.studentNumber);
  const lastName = String((payload && payload.lastName) || '').trim();
  const section = String((payload && payload.section) || '').trim().toUpperCase();
  const newPin = String((payload && payload.pin) || '').trim();
  const otp = String((payload && payload.otp) || '').trim();

  if (!normId || !lastName || !section) {
    return { ok: false, error: 'Student number, last name, and section are required.' };
  }
  if (!/^\d{6}$/.test(newPin)) {
    return { ok: false, error: 'Choose a 6-digit numeric PIN (e.g. 482910).' };
  }
  if (isWeakStudentPin_(newPin, normId)) {
    return { ok: false, error: 'Please choose a stronger 6-digit PIN (avoid repeating digits, 123456, or part of your student number).' };
  }

  const settings = loadShowcaseSettings_(ss);
  if (getLockoutState_(normId, settings).locked || checkStudentSprayGuard_(false).locked) {
    return { ok: false, error: 'Too many failed attempts. Please wait a few minutes.' };
  }

  const emailCheck = validateStudentEmail_(payload && payload.email, settings.allowedEmailDomain);
  if (!emailCheck.ok) return { ok: false, error: emailCheck.error };

  // Cheap read-only pre-validation before expensive PBKDF2 hashPin_() (prevents CPU exhaustion DoS)
  // Unified generic error prevents account/email enumeration oracles (OWASP A07)
  const genericSignupErr = 'Unable to activate account. Please verify your Student Number, Section, Last Name, and Email, or use Sign In if already activated.';
  const preStudent = findStudentRegistryRow_(ss, normId);
  if (!preStudent || preStudent.status.toUpperCase() !== 'UNCLAIMED' || preStudent.pinHash) {
    recordAuthAttempt_(normId, false, settings);
    checkStudentSprayGuard_(true);
    return { ok: false, error: genericSignupErr };
  }
  if (preStudent.section.toUpperCase() !== section) {
    recordAuthAttempt_(normId, false, settings);
    checkStudentSprayGuard_(true);
    return { ok: false, error: genericSignupErr };
  }
  if (!preStudent.verifyHash || !constantTimeEqual_(hashLastName_(normId, lastName), preStudent.verifyHash)) {
    recordAuthAttempt_(normId, false, settings);
    checkStudentSprayGuard_(true);
    return { ok: false, error: genericSignupErr };
  }
  if (isEmailBoundToAnotherStudent_(ss, emailCheck.email, normId)) {
    recordAuthAttempt_(normId, false, settings);
    checkStudentSprayGuard_(true);
    return { ok: false, error: genericSignupErr };
  }
  if (settings.requireEmailOtpOnSignup) {
    if (!otp) {
      return { ok: false, error: 'Please request and enter the 6-digit Activation OTP sent to your email.' };
    }
    const preCache = CacheService.getScriptCache();
    const preStoredHash = preCache.get('SIGNUP_OTP:' + normId);
    const preExpected = hmacHex_('SIGNUP_OTP:', normId + '|' + emailCheck.email + '|' + otp, getOrCreateHmacSecret_());
    if (!preStoredHash || !constantTimeEqual_(preExpected, preStoredHash)) {
      recordAuthAttempt_(normId, false, settings);
      checkStudentSprayGuard_(true);
      return { ok: false, error: 'Invalid or expired activation code.' };
    }
  }

  // Pre-compute key-stretched PIN hash outside LockService to prevent classroom sign-in contention
  const precomputedPinHash = hashPin_(normId, newPin);

  const lock = typeof LockService !== 'undefined' ? LockService.getScriptLock() : null;
  if (lock) lock.waitLock(15000);
  try {
    const student = findStudentRegistryRow_(ss, normId);
    if (!student || student.status.toUpperCase() !== 'UNCLAIMED' || student.pinHash) {
      recordAuthAttempt_(normId, false, settings, { skipLock: true });
      return { ok: false, error: 'Account is already activated or not found. Use Sign In instead.' };
    }
    if (student.section.toUpperCase() !== section) {
      recordAuthAttempt_(normId, false, settings, { skipLock: true });
      return { ok: false, error: 'Verification details do not match our records.' };
    }
    if (!student.verifyHash || !constantTimeEqual_(hashLastName_(normId, lastName), student.verifyHash)) {
      recordAuthAttempt_(normId, false, settings, { skipLock: true });
      return { ok: false, error: 'Verification details do not match our records.' };
    }
    if (isEmailBoundToAnotherStudent_(ss, emailCheck.email, normId)) {
      return { ok: false, error: 'That email address is already registered to another account.' };
    }

    if (settings.requireEmailOtpOnSignup) {
      if (!otp) {
        return { ok: false, error: 'Please request and enter the 6-digit Activation OTP sent to your email.' };
      }
      const cache = CacheService.getScriptCache();
      const storedHash = cache.get('SIGNUP_OTP:' + normId);
      const expected = hmacHex_('SIGNUP_OTP:', normId + '|' + emailCheck.email + '|' + otp, getOrCreateHmacSecret_());
      if (!storedHash || !constantTimeEqual_(expected, storedHash)) {
        recordAuthAttempt_(normId, false, settings, { skipLock: true });
        return { ok: false, error: 'Invalid or expired activation code.' };
      }
      cache.remove('SIGNUP_OTP:' + normId);
    }

    const pinHash = precomputedPinHash;
    const regSheet = ss.getSheetByName(SHOWCASE_CONFIG.SHEETS.STUDENT_REGISTRY);
    // Col 4 = Email, Col 5 = PIN Hash, Col 8 = Status
    regSheet.getRange(student.rowIndex, 4, 1, 2).setValues([[safeCell_(emailCheck.email), pinHash]]);
    regSheet.getRange(student.rowIndex, 8, 1, 1).setValues([['ACTIVE']]);

    recordAuthAttempt_(normId, true, settings, { skipLock: true });
    invalidateStudentMeCache_(normId);
    invalidateAdminOverviewCache_();
    const token = issueSessionToken_(normId, settings.sessionTtlMinutes);
    const consentDetail = (payload && payload.privacyConsent === true)
      ? 'Account activated (Privacy & Terms accepted)'
      : 'Account activated';
    appendAuditLog_(ss, student.aliasCode || 'STUDENT', 'SIGNUP', 'OK', consentDetail);

    const privateData = getStudentPrivatePayload_(ss, normId, {
      student: Object.assign({}, student, { email: emailCheck.email, status: 'ACTIVE' }),
      settings: settings,
      skipCache: true
    });
    return Object.assign({ token: token }, privateData);
  } finally {
    if (lock) lock.releaseLock();
  }
}

/**
 * Resets a student's PIN using an active Email OTP and signs them in immediately.
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} ss
 * @param {{ studentNumber: string, otp: string, newPin: string }} payload
 * @returns {Object}
 */
function handleResetPinWithOtp_(ss, payload) {
  const normId = normalizeStudentNumber_(payload && payload.studentNumber);
  const otp = String((payload && payload.otp) || '').trim();
  const newPin = String((payload && payload.newPin) || '').trim();

  if (!normId || !otp || !/^\d{6}$/.test(newPin)) {
    return { ok: false, error: 'Student number, 6-digit OTP, and a new 6-digit PIN are required.' };
  }
  if (isWeakStudentPin_(newPin, normId)) {
    return { ok: false, error: 'Please choose a stronger 6-digit PIN (avoid repeating digits, 123456, or part of your student number).' };
  }

  const settings = loadShowcaseSettings_(ss);
  if (getLockoutState_(normId, settings).locked || checkStudentSprayGuard_(false).locked) {
    return { ok: false, error: 'Too many failed attempts. Please try again later.' };
  }

  const cache = CacheService.getScriptCache();
  // Cheap pre-validation of OTP and account state before expensive PBKDF2 hashPin_() (prevents CPU exhaustion DoS)
  const preCachedOtpHash = cache.get('OTP_HASH:' + normId);
  const preCandidateOtpHash = hmacHex_('OTP:', normId + '|' + otp, getOrCreateHmacSecret_());
  if (!preCachedOtpHash || !constantTimeEqual_(preCandidateOtpHash, preCachedOtpHash)) {
    recordAuthAttempt_(normId, false, settings);
    checkStudentSprayGuard_(true);
    return { ok: false, error: 'Invalid or expired OTP code.' };
  }
  const preStudent = findStudentRegistryRow_(ss, normId);
  const preStUp = preStudent ? preStudent.status.toUpperCase() : '';
  if (!preStudent || preStUp === 'DISABLED' || preStUp === 'UNCLAIMED') {
    return { ok: false, error: 'Invalid or inactive account.' };
  }

  // Pre-compute new PIN hash outside LockService
  const precomputedResetHash = hashPin_(normId, newPin);

  const lock = typeof LockService !== 'undefined' ? LockService.getScriptLock() : null;
  if (lock) lock.waitLock(15000);
  try {
    const cachedOtpHash = cache.get('OTP_HASH:' + normId);
    const candidateOtpHash = hmacHex_('OTP:', normId + '|' + otp, getOrCreateHmacSecret_());
    if (!cachedOtpHash || !constantTimeEqual_(candidateOtpHash, cachedOtpHash)) {
      recordAuthAttempt_(normId, false, settings, { skipLock: true });
      return { ok: false, error: 'Invalid or expired OTP code.' };
    }

    const student = findStudentRegistryRow_(ss, normId);
    const stUp = student ? student.status.toUpperCase() : '';
    if (!student || stUp === 'DISABLED' || stUp === 'UNCLAIMED') {
      return { ok: false, error: 'Invalid or inactive account.' };
    }
    const pinHash = precomputedResetHash;
    const regSheet = ss.getSheetByName(SHOWCASE_CONFIG.SHEETS.STUDENT_REGISTRY);
    regSheet.getRange(student.rowIndex, 5, 1, 1).setValues([[pinHash]]);
    cache.remove('OTP_HASH:' + normId);
    recordAuthAttempt_(normId, true, settings, { skipLock: true });
    revokeStudentSessions_(normId, { skipLock: true });
    invalidateStudentMeCache_(normId);

    const token = issueSessionToken_(normId, settings.sessionTtlMinutes);
    appendAuditLog_(ss, student.aliasCode || 'STUDENT', 'RESET_PIN', 'OK', 'PIN reset via OTP');
    const privateData = getStudentPrivatePayload_(ss, normId, { student: student, settings: settings, skipCache: true });
    return Object.assign({ token: token }, privateData);
  } finally {
    if (lock) lock.releaseLock();
  }
}

/**
 * Authenticates a student using Student Number + (PIN or active Email OTP).
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} ss
 * @param {{ studentNumber: string, pin?: string, otp?: string }} payload
 * @returns {Object}
 */
function handleStudentLogin_(ss, payload) {
  const normId = normalizeStudentNumber_(payload && payload.studentNumber);
  const pin = String((payload && payload.pin) || '').trim();
  const otp = String((payload && payload.otp) || '').trim();

  if (!normId || (!pin && !otp)) {
    return { ok: false, error: 'Student number and PIN or OTP are required.' };
  }

  const settings = loadShowcaseSettings_(ss);
  if (getLockoutState_(normId, settings).locked || checkStudentSprayGuard_(false).locked) {
    return { ok: false, error: 'Too many failed attempts. Please try again later.' };
  }

  const student = findStudentRegistryRow_(ss, normId);
  const stuStatus = student ? student.status.toUpperCase() : '';
  if (!student || stuStatus === 'DISABLED' || stuStatus === 'UNCLAIMED') {
    recordAuthAttempt_(normId, false, settings);
    checkStudentSprayGuard_(true);
    return { ok: false, error: 'Invalid credentials.' };
  }

  let verified = false;
  let verifiedByPin = false;
  if (pin && student.pinHash) {
    verified = verifyPinHash_(normId, pin, student.pinHash);
    verifiedByPin = verified;
  }
  if (!verified && otp) {
    // Wrap single-use OTP check & consumption in LockService to prevent TOCTOU replay
    const otpLock = typeof LockService !== 'undefined' ? LockService.getScriptLock() : null;
    if (otpLock) otpLock.waitLock(10000);
    try {
      const cachedOtpHash = CacheService.getScriptCache().get('OTP_HASH:' + normId);
      if (cachedOtpHash) {
        const candidateOtpHash = hmacHex_('OTP:', normId + '|' + otp, getOrCreateHmacSecret_());
        if (constantTimeEqual_(candidateOtpHash, cachedOtpHash)) {
          verified = true;
          CacheService.getScriptCache().remove('OTP_HASH:' + normId);
        }
      }
    } finally {
      if (otpLock) {
        try { otpLock.releaseLock(); } catch (e) {}
      }
    }
  }

  if (!verified) {
    recordAuthAttempt_(normId, false, settings);
    checkStudentSprayGuard_(true);
    appendAuditLog_(ss, student.aliasCode || 'STUDENT', 'LOGIN', 'DENIED', 'Invalid PIN/OTP');
    return { ok: false, error: 'Invalid credentials.' };
  }

  // Transparently auto-upgrade legacy v1/v2 or lower-iteration v3 PIN hashes outside LockService
  if (verifiedByPin && needsPinUpgrade_(student.pinHash)) {
    const upgradedHash = hashPin_(normId, pin);
    const upgLock = typeof LockService !== 'undefined' ? LockService.getScriptLock() : null;
    let gotLock = false;
    if (upgLock) {
      try {
        if (typeof upgLock.tryLock === 'function') gotLock = Boolean(upgLock.tryLock(3000));
        else if (typeof upgLock.waitLock === 'function') { upgLock.waitLock(3000); gotLock = true; }
      } catch (e) { gotLock = false; }
    }
    if (!upgLock || gotLock) {
      try {
        const regSheet = ss.getSheetByName(SHOWCASE_CONFIG.SHEETS.STUDENT_REGISTRY);
        if (regSheet && student.rowIndex >= 2) {
          regSheet.getRange(student.rowIndex, 5, 1, 1).setValues([[upgradedHash]]);
        }
      } catch (e) {
      } finally {
        if (gotLock && upgLock) {
          try { upgLock.releaseLock(); } catch (e) {}
        }
      }
    }
  }

  recordAuthAttempt_(normId, true, settings);
  const token = issueSessionToken_(normId, settings.sessionTtlMinutes);
  appendAuditLog_(ss, student.aliasCode || 'STUDENT', 'LOGIN', 'OK', 'Session issued', { skipLock: true });

  const privateData = getStudentPrivatePayload_(ss, normId, { student: student, settings: settings });
  return Object.assign({ token: token }, privateData);
}

/**
 * Validates a base64-encoded PNG signature string (checks PNG magic bytes & max size).
 * @param {string} dataUrlOrBase64
 * @returns {{ ok: boolean, bytes?: number[], error?: string }}
 */
function validateSignaturePngBase64_(dataUrlOrBase64) {
  const raw = String(dataUrlOrBase64 || '').trim();
  if (!raw) return { ok: false, error: 'Signature image is required.' };

  const cleaned = raw.replace(/^data:image\/png;base64,/i, '');
  if (cleaned.length > Math.ceil(SHOWCASE_CONFIG.SIGNATURE_LIMITS.MAX_BYTES * 1.45)) {
    return { ok: false, error: 'Signature PNG exceeds 350 KB size limit.' };
  }
  if (!/^[A-Za-z0-9+/=\r\n]+$/.test(cleaned)) {
    return { ok: false, error: 'Signature must be a valid base64 PNG image.' };
  }

  let bytes;
  try {
    bytes = Utilities.base64Decode(cleaned);
  } catch (err) {
    return { ok: false, error: 'Unable to decode PNG base64 payload.' };
  }

  if (!bytes || bytes.length < 33) {
    return { ok: false, error: 'Signature PNG is too small or corrupted.' };
  }
  if (bytes.length > SHOWCASE_CONFIG.SIGNATURE_LIMITS.MAX_BYTES) {
    return { ok: false, error: 'Signature PNG exceeds 350 KB size limit.' };
  }

  const expected = [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A];
  for (let i = 0; i < expected.length; i++) {
    const b = bytes[i] < 0 ? bytes[i] + 256 : bytes[i];
    if (b !== expected[i]) {
      return { ok: false, error: 'Uploaded file is not a valid PNG image.' };
    }
  }

  // Structural PNG guard: verify IHDR chunk dimensions (<= 2000x1000) and strict IEND with zero trailing polyglot bytes
  const u8 = function (idx) { return bytes[idx] < 0 ? bytes[idx] + 256 : (bytes[idx] & 255); };
  const u32 = function (idx) {
    return ((u8(idx) << 24) | (u8(idx + 1) << 16) | (u8(idx + 2) << 8) | u8(idx + 3)) >>> 0;
  };
  const ihdrLen = u32(8);
  const ihdrType = String.fromCharCode(u8(12), u8(13), u8(14), u8(15));
  if (ihdrLen !== 13 || ihdrType !== 'IHDR') {
    return { ok: false, error: 'Invalid PNG header structure (missing IHDR).' };
  }
  const pngWidth = u32(16);
  const pngHeight = u32(20);
  if (!pngWidth || !pngHeight || pngWidth > 2000 || pngHeight > 1000) {
    return { ok: false, error: 'Signature PNG dimensions must be within 2000x1000 pixels.' };
  }
  let pos = 8;
  let foundIend = false;
  while (pos + 12 <= bytes.length) {
    const chunkLen = u32(pos);
    const chunkType = String.fromCharCode(u8(pos + 4), u8(pos + 5), u8(pos + 6), u8(pos + 7));
    const nextPos = pos + 12 + chunkLen;
    if (nextPos > bytes.length || chunkLen > SHOWCASE_CONFIG.SIGNATURE_LIMITS.MAX_BYTES) {
      return { ok: false, error: 'Corrupted PNG chunk structure.' };
    }
    pos = nextPos;
    if (chunkType === 'IEND') {
      if (chunkLen !== 0) {
        return { ok: false, error: 'PNG IEND chunk must have zero payload length.' };
      }
      foundIend = true;
      break;
    }
  }
  if (!foundIend || pos !== bytes.length) {
    return { ok: false, error: 'PNG file must end cleanly at IEND with no trailing data.' };
  }

  return { ok: true, bytes: bytes };
}

/**
 * Resolves the canonical signatures Drive folder ID from Settings or ScriptProperties.
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet=} ss
 * @returns {string}
 */
function resolveSignatureFolderId_(ss) {
  let folderId = '';
  if (ss) {
    try {
      folderId = String(loadShowcaseSettings_(ss).signatureDriveFolderId || '').trim();
    } catch (e) {}
  }
  if (!folderId && typeof PropertiesService !== 'undefined') {
    try {
      folderId = String(PropertiesService.getScriptProperties().getProperty('SIGNATURE_FOLDER_ID') || '').trim();
    } catch (e) {}
  }
  return folderId;
}

/**
 * Confines Drive signature reads/deletions strictly to PNG files inside the configured
 * `signatureDriveFolderId` so tampered Sheet file IDs cannot access arbitrary Drive files.
 * Fails closed when `file.getParents` is supported and `expectedFolderId` is missing.
 * @param {GoogleAppsScript.Drive.File} file
 * @param {string} expectedFolderId
 * @returns {boolean}
 */
function verifySignatureDriveFile_(file, expectedFolderId) {
  if (!file) return false;
  if (typeof file.getMimeType === 'function') {
    const mime = String(file.getMimeType() || '').toLowerCase();
    if (mime && mime !== 'image/png') return false;
  }
  if (typeof file.getParents === 'function') {
    if (!expectedFolderId) return false;
    const parents = file.getParents();
    let inFolder = false;
    while (parents && typeof parents.hasNext === 'function' && parents.hasNext()) {
      const p = parents.next();
      if (p && typeof p.getId === 'function' && p.getId() === expectedFolderId) {
        inFolder = true;
        break;
      }
    }
    if (!inFolder) return false;
  }
  return true;
}

/**
 * Resolves the private Google Drive folder for storing student PNG signatures.
 * Strictly compatible with the least-privilege `drive.file` OAuth scope:
 * avoids folder-name search (which requires full `drive` scope).
 * Checks `Settings!signatureDriveFolderId` and `ScriptProperties.SIGNATURE_FOLDER_ID`,
 * and creates a script-owned folder on first use.
 * @param {Object} settings
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} ss
 * @returns {GoogleAppsScript.Drive.Folder}
 */
function getOrCreateSignatureFolder_(settings, ss) {
  const props = (typeof PropertiesService !== 'undefined' && PropertiesService && typeof PropertiesService.getScriptProperties === 'function')
    ? PropertiesService.getScriptProperties()
    : null;

  const tryOpenFolder = function (id) {
    const cleanId = String(id || '').trim();
    if (!cleanId || typeof DriveApp === 'undefined' || typeof DriveApp.getFolderById !== 'function') return null;
    try {
      const f = DriveApp.getFolderById(cleanId);
      if (!f) return null;
      if (typeof f.isTrashed === 'function' && f.isTrashed()) return null;
      return f;
    } catch (err) {
      return null;
    }
  };

  const persistFolderId = function (folderId) {
    if (!folderId) return;
    try {
      if (props && typeof props.setProperty === 'function') {
        props.setProperty('SIGNATURE_FOLDER_ID', folderId);
      }
    } catch (err) {}
    try {
      if (ss) {
        const setSheet = ss.getSheetByName(SHOWCASE_CONFIG.SHEETS.SETTINGS);
        if (setSheet && setSheet.getLastRow() >= 2) {
          const sRows = setSheet.getRange(2, 1, Math.min(setSheet.getLastRow() - 1, 100), 2).getValues();
          for (let i = 0; i < sRows.length; i++) {
            if (String(sRows[i][0] || '').trim() === 'signatureDriveFolderId') {
              if (String(sRows[i][1] || '').trim() !== folderId) {
                setSheet.getRange(i + 2, 2, 1, 1).setValues([[safeCell_(folderId)]]);
              }
              break;
            }
          }
        }
      }
    } catch (err) {}
  };

  // 1. Try configured Settings folder ID
  if (settings && settings.signatureDriveFolderId) {
    const existing = tryOpenFolder(settings.signatureDriveFolderId);
    if (existing) {
      try {
        if (props && typeof props.setProperty === 'function') {
          props.setProperty('SIGNATURE_FOLDER_ID', settings.signatureDriveFolderId);
        }
      } catch (err) {}
      return existing;
    }
  }

  // 2. Try cached ScriptProperties folder ID
  const cachedId = props && typeof props.getProperty === 'function' ? props.getProperty('SIGNATURE_FOLDER_ID') : '';
  if (cachedId) {
    const existing = tryOpenFolder(cachedId);
    if (existing) {
      persistFolderId(cachedId);
      return existing;
    }
  }

  // 3. First-time creation: create a script-owned folder (requires full drive scope with DriveApp)
  let lock = null;
  let acquired = false;
  if (typeof LockService !== 'undefined' && LockService && typeof LockService.getScriptLock === 'function') {
    try {
      lock = LockService.getScriptLock();
      acquired = lock.tryLock ? lock.tryLock(5000) : false;
    } catch (err) { acquired = false; }
  }
  try {
    // Double-check cache after acquiring lock so concurrent first uploads share one folder
    const recheckId = props && typeof props.getProperty === 'function' ? props.getProperty('SIGNATURE_FOLDER_ID') : '';
    if (recheckId) {
      const existing = tryOpenFolder(recheckId);
      if (existing) return existing;
    }
    const folder = DriveApp.createFolder('GradeShowcase_Signatures');
    const folderId = folder && typeof folder.getId === 'function' ? folder.getId() : '';
    if (folderId) persistFolderId(folderId);
    return folder;
  } finally {
    if (acquired && lock) {
      try { lock.releaseLock(); } catch (err) {}
    }
  }
}

/**
 * Internal helper (caller must hold script lock): saves validated PNG to Drive,
 * trashes any previous orphaned PNG for the same student, updates Student Registry,
 * and syncs any pending `APPROVED` rows in `Signature Approvals` to the new File ID.
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} ss
 * @param {Object} student
 * @param {number[]} pngBytes
 * @returns {string} new fileId
 */
/**
 * Uploads a validated PNG signature to Drive outside of `LockService` to prevent
 * classroom spike lock contention.
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} ss
 * @param {Object} student
 * @param {number[]} pngBytes
 * @returns {string} new Drive fileId
 */
function createDriveSignatureFile_(ss, student, pngBytes) {
  const settings = loadShowcaseSettings_(ss);
  const folder = getOrCreateSignatureFolder_(settings, ss);
  const safeFileName = (student.section || 'SEC') + '_' + (student.aliasCode || 'ANON') + '_sig.png';
  const blob = Utilities.newBlob(pngBytes, SHOWCASE_CONFIG.SIGNATURE_LIMITS.ALLOWED_MIME, safeFileName);
  const file = folder.createFile(blob);
  return file.getId();
}

/**
 * Best-effort disposal of a single superseded Drive PNG outside `LockService`.
 * @param {string} oldFileId
 * @param {string} newFileId
 */
function trashSupersededSignatureFile_(oldFileId, newFileId, ss) {
  if (!oldFileId || oldFileId === newFileId) return;
  try {
    if (typeof DriveApp !== 'undefined' && typeof DriveApp.getFileById === 'function') {
      const oldFile = DriveApp.getFileById(oldFileId);
      const folderId = resolveSignatureFolderId_(ss);
      if (oldFile && typeof oldFile.setTrashed === 'function' && verifySignatureDriveFile_(oldFile, folderId)) {
        oldFile.setTrashed(true);
      }
    }
  } catch (err) {
    // Ignore if old file was already removed manually
  }
}

/**
 * Internal helper (caller must hold script lock): writes a newly uploaded PNG File ID
 * to `Student Registry` and syncs any pending `APPROVED` rows in `Signature Approvals`.
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} ss
 * @param {Object} student
 * @param {string} fileId
 */
function writeStudentSignatureFileIdLocked_(ss, student, fileId) {
  const nowIso = isoNow_();
  const regSheet = ss.getSheetByName(SHOWCASE_CONFIG.SHEETS.STUDENT_REGISTRY);
  regSheet.getRange(student.rowIndex, 6, 1, 2).setValues([[safeCell_(fileId), nowIso]]);

  const appSheet = ss.getSheetByName(SHOWCASE_CONFIG.SHEETS.SIGNATURE_APPROVALS);
  if (appSheet && appSheet.getLastRow() >= 2) {
    const count = Math.min(appSheet.getLastRow() - 1, SHOWCASE_CONFIG.MAX_APPROVAL_ROWS);
    const rows = appSheet.getRange(2, 1, count, 8).getValues();
    let changed = false;
    const fileIdCol = rows.map(function (r) {
      if (normalizeStudentNumber_(r[2]) === student.studentNumber && String(r[7] || '').trim().toUpperCase() === 'APPROVED') {
        changed = true;
        return [safeCell_(fileId)];
      }
      return [typeof r[6] === 'string' ? safeCell_(r[6]) : r[6]];
    });
    if (changed) {
      appSheet.getRange(2, 7, count, 1).setValues(fileIdCol);
    }
  }
}

/**
 * Backward-compatible helper: uploads PNG, writes File ID, and trashes old PNG.
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} ss
 * @param {Object} student
 * @param {number[]} pngBytes
 * @returns {string} new fileId
 */
function persistStudentSignatureLocked_(ss, student, pngBytes) {
  const fileId = createDriveSignatureFile_(ss, student, pngBytes);
  writeStudentSignatureFileIdLocked_(ss, student, fileId);
  trashSupersededSignatureFile_(student.signatureFileId, fileId, ss);
  return fileId;
}

/**
 * Saves an authenticated student's transparent PNG signature to Drive and updates Student Registry.
 * Uploads to Drive before acquiring `LockService` to avoid classroom lock contention.
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} ss
 * @param {string} studentNumber
 * @param {{ signatureBase64: string }} payload
 * @returns {Object}
 */
function handleUploadSignature_(ss, studentNumber, payload) {
  const validated = validateSignaturePngBase64_(payload && payload.signatureBase64);
  if (!validated.ok) return { ok: false, error: validated.error };

  const preCheck = findStudentRegistryRow_(ss, studentNumber);
  if (!preCheck || preCheck.status.toUpperCase() === 'DISABLED' || preCheck.status.toUpperCase() === 'UNCLAIMED') {
    return { ok: false, error: 'Student account is inactive or not found.' };
  }

  const newFileId = createDriveSignatureFile_(ss, preCheck, validated.bytes);
  let oldFileId = '';

  const lock = typeof LockService !== 'undefined' ? LockService.getScriptLock() : null;
  if (lock) {
    try {
      lock.waitLock(15000);
    } catch (lockErr) {
      trashSupersededSignatureFile_(newFileId, '', ss);
      return { ok: false, retryable: true, error: 'High traffic right now. Please tap Save Signature again in a few seconds.' };
    }
  }
  try {
    const student = findStudentRegistryRow_(ss, studentNumber);
    if (!student || student.status.toUpperCase() === 'DISABLED' || student.status.toUpperCase() === 'UNCLAIMED') {
      trashSupersededSignatureFile_(newFileId, '', ss);
      return { ok: false, error: 'Student account is inactive or not found.' };
    }
    oldFileId = student.signatureFileId || '';
    writeStudentSignatureFileIdLocked_(ss, student, newFileId);
    appendAuditLog_(ss, student.aliasCode || 'STUDENT', 'UPLOAD_SIGNATURE', 'OK', 'Bytes=' + validated.bytes.length);
  } finally {
    if (lock) lock.releaseLock();
  }

  trashSupersededSignatureFile_(oldFileId, newFileId, ss);
  invalidateStudentMeCache_(studentNumber);
  invalidateAdminOverviewCache_();
  return getStudentPrivatePayload_(ss, studentNumber, { skipCache: true });
}

/**
 * Validates and records idempotent per-document / per-week signature approvals.
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} ss
 * @param {string} studentNumber
 * @param {{ cells: Array<{ docType: string, cellKey: string }> }} payload
 * @returns {Object}
 */
function handleSignCells_(ss, studentNumber, payload) {
  const requested = payload && Array.isArray(payload.cells) ? payload.cells : [];
  if (!requested.length) {
    return { ok: false, error: 'Select at least one document cell to sign.' };
  }
  if (requested.length > 80) {
    return { ok: false, error: 'Too many cells in one request.' };
  }

  let addedCount = 0;
  const lock = typeof LockService !== 'undefined' ? LockService.getScriptLock() : null;
  if (lock) {
    try {
      lock.waitLock(15000);
    } catch (lockErr) {
      return { ok: false, retryable: true, error: 'High traffic right now. Please tap Sign Selected again in a few seconds.' };
    }
  }
  try {
    const student = findStudentRegistryRow_(ss, studentNumber);
    if (!student || student.status.toUpperCase() === 'DISABLED' || student.status.toUpperCase() === 'UNCLAIMED') {
      return { ok: false, error: 'Student account is inactive or not found.' };
    }
    if (!student.signatureFileId) {
      return { ok: false, error: 'Please upload or draw your signature first before signing document cells.' };
    }

    const sectionCatalog = getSectionDocumentCatalog_(ss, student.section);
    const allowedMap = {};
    sectionCatalog.forEach(function (doc) {
      doc.cells.forEach(function (cell) {
        allowedMap[String(doc.docType).toUpperCase() + '::' + String(cell).toUpperCase()] = cell;
      });
    });

    const normalized = [];
    for (let i = 0; i < requested.length; i++) {
      const dt = String((requested[i] && requested[i].docType) || '').trim().toUpperCase();
      const ckRaw = String((requested[i] && requested[i].cellKey) || '').trim();
      const pairKey = dt + '::' + ckRaw.toUpperCase();
      if (!allowedMap[pairKey]) {
        return { ok: false, error: 'Unsupported or inactive (no-class) document cell: ' + dt + '::' + ckRaw };
      }
      normalized.push({ docType: dt, cellKey: allowedMap[pairKey], pairKey: pairKey });
    }

    addedCount = appendApprovalsLocked_(ss, student, student.signatureFileId, normalized);
  } finally {
    if (lock) lock.releaseLock();
  }
  invalidateStudentMeCache_(studentNumber);
  invalidateAdminOverviewCache_();
  const updated = getStudentPrivatePayload_(ss, studentNumber, { skipCache: true });
  return Object.assign({ addedCount: addedCount }, updated);
}

/**
 * 1-Click Atomic "Save Signature & Sign All Eligible Documents" handler.
 * Optionally saves a new PNG signature and approves all eligible CEIT forms +
 * active attendance cells for the student's section, minus optional `excludeKeys[]`.
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} ss
 * @param {string} studentNumber
 * @param {{ signatureBase64?: string, excludeKeys?: string[] }} payload
 * @returns {Object}
 */
function handleSignAll_(ss, studentNumber, payload) {
  let validatedPng = null;
  if (payload && payload.signatureBase64) {
    validatedPng = validateSignaturePngBase64_(payload.signatureBase64);
    if (!validatedPng.ok) return { ok: false, error: validatedPng.error };
  }

  const excludeSet = {};
  if (payload && Array.isArray(payload.excludeKeys)) {
    payload.excludeKeys.forEach(function (k) {
      excludeSet[String(k || '').trim().toUpperCase()] = true;
    });
  }

  const preCheck = findStudentRegistryRow_(ss, studentNumber);
  if (!preCheck || preCheck.status.toUpperCase() === 'DISABLED' || preCheck.status.toUpperCase() === 'UNCLAIMED') {
    return { ok: false, error: 'Student account is inactive or not found.' };
  }
  if (!validatedPng && !preCheck.signatureFileId) {
    return { ok: false, error: 'Please draw or upload your signature before signing.' };
  }

  // Upload Drive PNG outside LockService to avoid classroom spike lock timeouts
  const uploadedFileId = validatedPng ? createDriveSignatureFile_(ss, preCheck, validatedPng.bytes) : '';
  let oldFileId = '';
  let addedCount = 0;

  const lock = typeof LockService !== 'undefined' ? LockService.getScriptLock() : null;
  if (lock) {
    try {
      lock.waitLock(15000);
    } catch (lockErr) {
      if (uploadedFileId) trashSupersededSignatureFile_(uploadedFileId, '', ss);
      return { ok: false, retryable: true, error: 'High traffic right now. Please tap Save & Sign All again in a few seconds.' };
    }
  }
  try {
    const student = findStudentRegistryRow_(ss, studentNumber);
    if (!student || student.status.toUpperCase() === 'DISABLED' || student.status.toUpperCase() === 'UNCLAIMED') {
      if (uploadedFileId) trashSupersededSignatureFile_(uploadedFileId, '', ss);
      return { ok: false, error: 'Student account is inactive or not found.' };
    }

    let fileId = student.signatureFileId;
    if (uploadedFileId) {
      oldFileId = student.signatureFileId || '';
      writeStudentSignatureFileIdLocked_(ss, student, uploadedFileId);
      fileId = uploadedFileId;
      appendAuditLog_(ss, student.aliasCode || 'STUDENT', 'UPLOAD_SIGNATURE', 'OK', 'Via 1-click signAll');
    }
    if (!fileId) {
      return { ok: false, error: 'Please draw or upload your signature before signing.' };
    }

    const sectionCatalog = getSectionDocumentCatalog_(ss, student.section);
    const targets = [];
    sectionCatalog.forEach(function (doc) {
      doc.cells.forEach(function (cell) {
        const pairKey = String(doc.docType).toUpperCase() + '::' + String(cell).toUpperCase();
        if (!excludeSet[pairKey]) {
          targets.push({ docType: String(doc.docType).toUpperCase(), cellKey: cell, pairKey: pairKey });
        }
      });
    });

    if (!targets.length) {
      return { ok: false, error: 'No eligible document cells selected to sign.' };
    }

    addedCount = appendApprovalsLocked_(ss, student, fileId, targets);
  } finally {
    if (lock) lock.releaseLock();
  }

  if (uploadedFileId && oldFileId) {
    trashSupersededSignatureFile_(oldFileId, uploadedFileId, ss);
  }
  invalidateStudentMeCache_(studentNumber);
  invalidateAdminOverviewCache_();
  const updated = getStudentPrivatePayload_(ss, studentNumber, { skipCache: true });
  return Object.assign({ addedCount: addedCount }, updated);
}

/**
 * Internal helper (caller holds script lock): idempotently appends approval rows
 * and refreshes the Public Showcase projection.
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} ss
 * @param {Object} student
 * @param {string} fileId
 * @param {Array<{ docType: string, cellKey: string, pairKey: string }>} normalized
 * @returns {number}
 */
function appendApprovalsLocked_(ss, student, fileId, normalized) {
  const appSheet = ensureSheetWithHeaders_(
    ss,
    SHOWCASE_CONFIG.SHEETS.SIGNATURE_APPROVALS,
    SHOWCASE_CONFIG.HEADERS.SIGNATURE_APPROVALS
  );

  const existingKeys = {};
  const existingHits = findSheetRowsByStudentId_(appSheet, 3, student.studentNumber, 8, SHOWCASE_CONFIG.MAX_APPROVAL_ROWS);
  existingHits.forEach(function (hit) {
    const r = hit.values;
    const st = String(r[7] || '').trim().toUpperCase();
    if (st === 'REJECTED') return;
    existingKeys[String(r[4] || '').trim().toUpperCase() + '::' + String(r[5] || '').trim().toUpperCase()] = true;
  });

  const nowIso = isoNow_();
  const newRows = [];
  normalized.forEach(function (item) {
    if (existingKeys[item.pairKey]) return;
    existingKeys[item.pairKey] = true;
    const approvalId = 'APR-' + Utilities.getUuid().slice(0, 8).toUpperCase();
    newRows.push([
      approvalId,
      nowIso,
      safeCell_(student.studentNumber),
      safeCell_(student.section),
      safeCell_(item.docType),
      safeCell_(item.cellKey),
      safeCell_(fileId),
      'APPROVED',
      ''
    ]);
  });

  if (newRows.length > 0) {
    const startRow = appSheet.getLastRow() + 1;
    appSheet.getRange(startRow, 1, newRows.length, 9).setValues(newRows);
    const curSettings = loadShowcaseSettings_(ss);
    if (curSettings.publicBoardMode !== 'private') {
      refreshPublicShowcaseProjection(ss, { skipLock: true });
    } else {
      // Fast O(1) in-place update of this student's Docs Signed count without full board rebuild
      const pubSheet = ss.getSheetByName(SHOWCASE_CONFIG.SHEETS.PUBLIC_SHOWCASE);
      if (pubSheet && pubSheet.getLastRow() >= 2 && student.aliasCode) {
        const pubCount = Math.min(pubSheet.getLastRow() - 1, SHOWCASE_CONFIG.MAX_BOUNDED_ROW);
        const aliases = pubSheet.getRange(2, 1, pubCount, 1).getValues();
        const totalForStudent = Object.keys(existingKeys).length;
        let matched = false;
        for (let p = 0; p < aliases.length; p++) {
          if (String(aliases[p][0] || '').trim() === student.aliasCode) {
            pubSheet.getRange(p + 2, 6, 1, 1).setValues([[totalForStudent]]);
            matched = true;
          }
        }
        if (!matched) refreshPublicShowcaseProjection(ss, { skipLock: true });
      } else {
        refreshPublicShowcaseProjection(ss, { skipLock: true });
      }
    }
    appendAuditLog_(ss, student.aliasCode || 'STUDENT', 'SIGN_CELLS', 'OK', 'Added=' + newRows.length);
  }
  return newRows.length;
}

/**
 * Returns the authenticated student's own saved PNG signature as a data URL
 * so they can inspect it inside Signature Preview before signing.
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} ss
 * @param {string} studentNumber
 * @returns {{ ok: boolean, dataUrl?: string, error?: string }}
 */
function handleGetMySignature_(ss, studentNumber) {
  const student = findStudentRegistryRow_(ss, studentNumber);
  if (!student || student.status.toUpperCase() === 'DISABLED' || student.status.toUpperCase() === 'UNCLAIMED' || !student.signatureFileId) {
    return { ok: false, error: 'No saved signature on file.' };
  }
  try {
    if (typeof DriveApp === 'undefined' || typeof DriveApp.getFileById !== 'function') {
      return { ok: false, error: 'Drive unavailable.' };
    }
    const folderId = resolveSignatureFolderId_(ss);
    const sigFile = DriveApp.getFileById(student.signatureFileId);
    if (!verifySignatureDriveFile_(sigFile, folderId)) {
      return { ok: false, error: 'Saved signature file could not be verified.' };
    }
    const bytes = sigFile.getBlob().getBytes();
    return { ok: true, dataUrl: 'data:image/png;base64,' + Utilities.base64Encode(bytes) };
  } catch (err) {
    return { ok: false, error: 'Saved signature file could not be read.' };
  }
}

/**
 * Revokes an authenticated student's active session server-side on Sign Out.
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} ss
 * @param {string} studentNumber
 * @returns {{ ok: boolean }}
 */
function handleStudentLogout_(ss, studentNumber) {
  revokeStudentSessions_(studentNumber);
  const stu = findStudentRegistryRow_(ss, studentNumber);
  appendAuditLog_(ss, (stu && stu.aliasCode) || 'STUDENT', 'LOGOUT', 'OK', 'Session revoked');
  return { ok: true };
}

/**
 * Allows an authenticated student to change their 6-digit PIN after confirming their current PIN.
 * Enforces brute-force lockout and revokes prior sessions upon PIN update.
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} ss
 * @param {string} studentNumber
 * @param {{ currentPin: string, newPin: string }} payload
 * @returns {{ ok: boolean, token?: string, message?: string, error?: string }}
 */
function handleChangePin_(ss, studentNumber, payload) {
  const normId = normalizeStudentNumber_(studentNumber);
  const curPin = String((payload && payload.currentPin) || '').trim();
  const newPin = String((payload && payload.newPin) || '').trim();
  if (!curPin || !/^\d{6}$/.test(newPin)) {
    return { ok: false, error: 'Current PIN and a new 6-digit PIN are required.' };
  }
  if (isWeakStudentPin_(newPin, normId)) {
    return { ok: false, error: 'Please choose a stronger 6-digit PIN (avoid repeating digits, 123456, or part of your student number).' };
  }

  const settings = loadShowcaseSettings_(ss);
  if (getLockoutState_(normId, settings).locked) {
    return { ok: false, error: 'Too many failed attempts. Please wait a few minutes.' };
  }

  // Pre-verify current PIN and pre-compute new PIN hash outside LockService
  const preStudent = findStudentRegistryRow_(ss, normId);
  if (!preStudent || !preStudent.pinHash || preStudent.status.toUpperCase() === 'DISABLED' || preStudent.status.toUpperCase() === 'UNCLAIMED') {
    return { ok: false, error: 'Account not found or inactive.' };
  }
  if (!verifyPinHash_(preStudent.studentNumber, curPin, preStudent.pinHash)) {
    recordAuthAttempt_(normId, false, settings);
    appendAuditLog_(ss, preStudent.aliasCode || 'STUDENT', 'CHANGE_PIN', 'DENIED', 'Wrong current PIN');
    return { ok: false, error: 'Current PIN is incorrect.' };
  }
  const newHash = hashPin_(preStudent.studentNumber, newPin);

  const lock = typeof LockService !== 'undefined' ? LockService.getScriptLock() : null;
  if (lock) lock.waitLock(15000);
  try {
    const student = findStudentRegistryRow_(ss, normId);
    if (!student || !student.pinHash || student.status.toUpperCase() === 'DISABLED' || student.status.toUpperCase() === 'UNCLAIMED') {
      return { ok: false, error: 'Account not found or inactive.' };
    }
    const regSheet = ss.getSheetByName(SHOWCASE_CONFIG.SHEETS.STUDENT_REGISTRY);
    regSheet.getRange(student.rowIndex, 5, 1, 1).setValues([[newHash]]);
    recordAuthAttempt_(normId, true, settings, { skipLock: true });
    revokeStudentSessions_(normId, { skipLock: true });
    const freshToken = issueSessionToken_(normId, settings.sessionTtlMinutes);
    appendAuditLog_(ss, student.aliasCode || 'STUDENT', 'CHANGE_PIN', 'OK', 'PIN updated');
    return { ok: true, token: freshToken, message: 'PIN updated successfully.' };
  } finally {
    if (lock) lock.releaseLock();
  }
}

/**
 * Records a rate-limited, formula-safe comment or suggestion in the `Feedback` tab.
 * Tags only the student's random code & section when signed in (or `Anonymous`).
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} ss
 * @param {{ category?: string, rating?: number, message: string, anonymous?: boolean, token?: string }} payload
 * @returns {{ ok: boolean, message?: string, error?: string }}
 */
function handleSubmitFeedback_(ss, payload) {
  const allowedCategories = ['Bug Report', 'UI / Usability', 'Feature Idea', 'Other'];
  const rawCat = String((payload && payload.category) || 'Other').trim();
  const category = allowedCategories.indexOf(rawCat) >= 0 ? rawCat : 'Other';

  const ratingNum = parseInt(payload && payload.rating, 10);
  const rating = (ratingNum >= 1 && ratingNum <= 5) ? ratingNum : 5;

  const msg = String((payload && payload.message) || '').trim();
  if (msg.length < 5) {
    return { ok: false, error: 'Please write at least 5 characters for your comment or suggestion.' };
  }
  if (msg.length > 1000) {
    return { ok: false, error: 'Feedback message must be 1,000 characters or fewer.' };
  }

  let senderCode = 'Anonymous';
  let section = '';
  let cooldownActor = 'PUBLIC';
  let isPublicAnon = true;

  if (payload && payload.token) {
    const sess = verifySessionToken_(payload.token);
    if (sess.valid && sess.studentNumber) {
      cooldownActor = sess.studentNumber;
      isPublicAnon = false;
      if (!payload.anonymous) {
        const stu = findStudentRegistryRow_(ss, sess.studentNumber);
        if (stu) {
          senderCode = stu.aliasCode || 'Student';
          section = stu.section || '';
        }
      }
    }
  }

  const fbSettings = loadShowcaseSettings_(ss);
  if (fbSettings.feedbackAccessMode === 'authenticated' && isPublicAnon) {
    return { ok: false, error: 'Please sign in as a student to submit feedback.' };
  }

  const cache = CacheService.getScriptCache();
  const rawNonce = String((payload && payload.clientNonce) || '').trim().replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32);
  const fbBurstKey = 'FB_BURST_5M:' + Math.floor(Date.now() / 300000);
  const fbAnonMinKey = 'FB_ANON_1M:' + Math.floor(Date.now() / 60000);
  if (isPublicAnon) {
    cooldownActor = rawNonce.length >= 8 ? ('PUB:' + rawNonce) : 'PUBLIC';
  }
  const cdKey = 'FEEDBACK_COOLDOWN:' + cooldownActor;

  const lock = typeof LockService !== 'undefined' ? LockService.getScriptLock() : null;
  if (lock) lock.waitLock(15000);
  try {
    if (isPublicAnon) {
      const minCount = parseInt(cache.get(fbAnonMinKey) || '0', 10) || 0;
      const burstCount = parseInt(cache.get(fbBurstKey) || '0', 10) || 0;
      if (minCount >= 5 || burstCount >= 10) {
        return { ok: false, error: 'Feedback is receiving high traffic. Please try again in a few minutes.' };
      }
    }
    if (cache.get(cdKey)) {
      return { ok: false, error: 'Please wait a minute before sending another suggestion.' };
    }
    const fbSheet = ensureSheetWithHeaders_(ss, SHOWCASE_CONFIG.SHEETS.FEEDBACK, SHOWCASE_CONFIG.HEADERS.FEEDBACK);
    fbSheet.appendRow([
      isoNow_(),
      safeCell_(category),
      rating,
      safeCell_(msg),
      safeCell_(senderCode),
      safeCell_(section),
      'NEW'
    ]);
    try { fbSheet.getRange(fbSheet.getLastRow(), 4, 1, 1).setWrap(true); } catch (e) {}
    cache.put(cdKey, '1', (isPublicAnon && rawNonce.length < 8) ? 15 : 60);
    if (isPublicAnon) {
      const minCount = parseInt(cache.get(fbAnonMinKey) || '0', 10) || 0;
      const burstCount = parseInt(cache.get(fbBurstKey) || '0', 10) || 0;
      cache.put(fbAnonMinKey, String(minCount + 1), 60);
      cache.put(fbBurstKey, String(burstCount + 1), 300);
    }
    appendAuditLog_(ss, senderCode, 'SUBMIT_FEEDBACK', 'OK', category);
    invalidateAdminOverviewCache_();
    return { ok: true, message: 'Thank you. Your feedback has been recorded.' };
  } finally {
    if (lock) lock.releaseLock();
  }
}

/**
 * Derives a readable display name from a CvSU email address for private instructor
 * email notifications only (never persisted to Google Sheets).
 * @param {string} email
 * @returns {string}
 */
function deriveDisplayNameFromEmail_(email) {
  const raw = String(email || '').trim().toLowerCase();
  const atIdx = raw.indexOf('@');
  if (atIdx <= 0) return '';
  let local = raw.slice(0, atIdx).replace(/^(?:main|cvsu|bacoor|imus|trece|carmona|naic|rosario|silang|tanza)\./, '');
  const parts = local.split(/[._-]+/).filter(function (p) { return p && !/^\d+$/.test(p); });
  if (!parts.length) return '';
  return parts.map(function (p) { return p.charAt(0).toUpperCase() + p.slice(1); }).join(' ');
}

/**
 * Records an authenticated student's structured grade inquiry in the `Feedback` tab
 * (strictly PII-free: alias code, section, course, topic, component, message) and
 * emails the instructor when `adminEmail` is configured.
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} ss
 * @param {string} studentNumber
 * @param {{ courseCode?: string, topic?: string, component?: string, studentName?: string, message: string }} payload
 * @returns {{ ok: boolean, emailed?: boolean, message?: string, error?: string }}
 */
function handleSubmitGradeInquiry_(ss, studentNumber, payload) {
  const normId = normalizeStudentNumber_(studentNumber);
  const stu = findStudentRegistryRow_(ss, normId);
  if (!stu || stu.status.toUpperCase() === 'DISABLED' || stu.status.toUpperCase() === 'UNCLAIMED') {
    return { ok: false, error: 'Student account is inactive or not found.' };
  }

  const allowedTopics = ['Missing / Blank Score', 'Score Computation', 'Attendance / Activity', 'Other'];
  const rawTopic = String((payload && payload.topic) || 'Other').trim();
  const topic = allowedTopics.indexOf(rawTopic) >= 0 ? rawTopic : 'Other';

  const courseCode = String((payload && payload.courseCode) || 'General').trim().replace(/[\r\n]+/g, ' ').slice(0, 40) || 'General';
  const component = String((payload && payload.component) || 'Overall Grade').trim().replace(/[\r\n]+/g, ' ').slice(0, 80) || 'Overall Grade';
  // Ephemeral student name for private instructor email only (never written to Sheets or Audit Log)
  const ephemeralName = String((payload && payload.studentName) || '').trim().replace(/[\r\n]+/g, ' ').slice(0, 80);
  const msg = String((payload && payload.message) || '').trim();

  if (msg.length < 5) {
    return { ok: false, error: 'Please write at least 5 characters describing your grade question.' };
  }
  if (msg.length > 1000) {
    return { ok: false, error: 'Inquiry message must be 1,000 characters or fewer.' };
  }

  const senderCode = stu.aliasCode || 'Student';
  const section = stu.section || '';
  const formattedMsg = '[' + courseCode + ' | ' + topic + ' | ' + component + '] ' + msg;

  const cache = CacheService.getScriptCache();
  const cdKey = 'GRADE_INQUIRY_COOLDOWN:' + normId;

  const lock = typeof LockService !== 'undefined' ? LockService.getScriptLock() : null;
  if (lock) lock.waitLock(15000);
  try {
    if (cache.get(cdKey)) {
      return { ok: false, error: 'Please wait a minute before sending another grade inquiry.' };
    }
    const fbSheet = ensureSheetWithHeaders_(ss, SHOWCASE_CONFIG.SHEETS.FEEDBACK, SHOWCASE_CONFIG.HEADERS.FEEDBACK);
    fbSheet.appendRow([
      isoNow_(),
      'Grade Inquiry',
      '',
      safeCell_(formattedMsg),
      safeCell_(senderCode),
      safeCell_(section),
      'NEW'
    ]);
    try { fbSheet.getRange(fbSheet.getLastRow(), 4, 1, 1).setWrap(true); } catch (e) {}
    cache.put(cdKey, '1', 60);
    appendAuditLog_(ss, senderCode, 'GRADE_INQUIRY', 'OK', courseCode + ' | ' + topic);
    invalidateAdminOverviewCache_();
  } finally {
    if (lock) lock.releaseLock();
  }

  // Send instructor notification outside LockService; sheet record already succeeded
  let emailed = false;
  const settings = loadShowcaseSettings_(ss);
  const adminEmail = String((settings && settings.adminEmail) || '').trim();
  if (adminEmail && typeof MailApp !== 'undefined' && typeof MailApp.sendEmail === 'function') {
    try {
      const displayName = ephemeralName || deriveDisplayNameFromEmail_(stu.email) || senderCode;
      const senderLabel = displayName + ' (' + senderCode + (section ? ' · ' + section : '') + ')';
      const replyHint = stu.email
        ? ('Click Reply in Gmail to respond directly to ' + displayName + ' (' + stu.email + '), or reply inside Instructor Admin -> Feedback.')
        : 'Reply inside Instructor Admin -> Feedback.';
      const mailOpts = {
        to: adminEmail,
        name: senderLabel,
        subject: (settings.courseTitle || 'CvSU Grade Consultation Portal') + ': Grade Inquiry (' + courseCode + ' - ' + senderCode + ')',
        body: 'A student submitted a grade inquiry via the Grade Consultation Portal.\n\n' +
          'From: ' + displayName + '\n' +
          'Student Code: ' + senderCode + '\n' +
          'Section: ' + (section || 'N/A') + '\n' +
          'Course: ' + courseCode + '\n' +
          'Concern: ' + topic + '\n' +
          'Component: ' + component + '\n\n' +
          'Message:\n' + msg + '\n\n' +
          replyHint
      };
      if (stu.email) {
        mailOpts.replyTo = stu.email;
      }
      MailApp.sendEmail(mailOpts);
      emailed = true;
    } catch (mailErr) {
      emailed = false;
    }
  }

  return {
    ok: true,
    emailed: emailed,
    message: emailed
      ? 'Your grade inquiry has been sent. Your instructor will reply to your registered CvSU email.'
      : 'Your grade inquiry has been recorded in the portal for your instructor.'
  };
}
