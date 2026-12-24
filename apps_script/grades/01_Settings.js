/**
 * ==============================================================================
 * MODULE: 01_Settings.js
 * Reads dynamic Settings sheet values, manages HMAC secret in PropertiesService,
 * and writes append-only PII-free Audit Log entries.
 * ==============================================================================
 */

const DEFAULT_SHOWCASE_SETTINGS = Object.freeze({
  courseTitle: 'CvSU Grade Consultation Portal',
  termLabel: 'AY 2026-2027',
  eventTheme: 'auto', // auto | christmas | newyear | valentines | graduation | halloween | none
  publicBoardMode: 'private', // private | aggregatesOnly | fullAnonymized
  requireSignatureBeforeGrades: true,
  publishEnabled: true,
  allowedEmailDomain: 'cvsu.edu.ph',
  requireEmailOtpOnSignup: false,
  feedbackAccessMode: 'public', // public | authenticated
  signatureDriveFolderId: '',
  adminEmail: '',
  pinLockoutMaxAttempts: 5,
  pinLockoutSeconds: 600,
  otpCooldownSeconds: 60,
  sessionTtlMinutes: 45,
  adminSessionTtlMinutes: 60,
  otpTtlSeconds: 600,
  portalNotice: '',
  portalVerifyCode: '',
  webAppUrl: '',
  publicPortalUrl: 'https://drinkboooz.github.io/cvsu-generators/grades/'
});

/**
 * Loads settings from the `Settings` sheet (Key in Col A, Value in Col B).
 * Falls back cleanly to defaults if the sheet or key is absent.
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet=} ss
 * @returns {Object}
 */
function loadShowcaseSettings_(ss) {
  const out = Object.assign({}, DEFAULT_SHOWCASE_SETTINGS);
  const workbook = ss || (typeof SpreadsheetApp !== 'undefined' ? SpreadsheetApp.getActiveSpreadsheet() : null);
  if (!workbook) return out;

  const ssId = typeof workbook.getId === 'function' ? String(workbook.getId() || '').trim() : '';
  const hasCache = Boolean(ssId && typeof CacheService !== 'undefined' && CacheService && typeof CacheService.getScriptCache === 'function');
  let cache = null;
  let cacheKey = '';
  if (hasCache) {
    try {
      cache = CacheService.getScriptCache();
      const epoch = cache.get('SETTINGS_EPOCH_V1') || '0';
      cacheKey = 'SETTINGS_V1:' + epoch + ':' + ssId;
      const cached = cache.get(cacheKey);
      if (cached) return Object.assign({}, DEFAULT_SHOWCASE_SETTINGS, JSON.parse(cached));
    } catch (e) {}
  }

  const sheet = workbook.getSheetByName(SHOWCASE_CONFIG.SHEETS.SETTINGS);
  if (!sheet || sheet.getLastRow() < 2) return out;

  const rows = sheet.getRange(2, 1, Math.min(sheet.getLastRow() - 1, 100), 2).getValues();
  const map = {};
  rows.forEach(function (r) {
    const k = String(r[0] || '').trim();
    if (k) map[k] = r[1];
  });

  if (map.courseTitle) out.courseTitle = String(map.courseTitle).trim();
  if (map.termLabel) out.termLabel = String(map.termLabel).trim();
  if (map.eventTheme) out.eventTheme = String(map.eventTheme).trim().toLowerCase();
  if (map.publicBoardMode) {
    const modeRaw = String(map.publicBoardMode).trim().toLowerCase();
    if (modeRaw === 'private' || modeRaw === 'aggregatesonly' || modeRaw === 'fullanonymized') {
      out.publicBoardMode = modeRaw === 'aggregatesonly' ? 'aggregatesOnly' : (modeRaw === 'fullanonymized' ? 'fullAnonymized' : 'private');
    }
  }
  if (map.publishEnabled !== undefined && map.publishEnabled !== '') {
    out.publishEnabled = String(map.publishEnabled).trim().toUpperCase() === 'TRUE' || map.publishEnabled === true;
  }
  if (map.allowedEmailDomain !== undefined) {
    out.allowedEmailDomain = String(map.allowedEmailDomain || '').trim().toLowerCase().replace(/^@/, '');
  }
  if (map.requireEmailOtpOnSignup !== undefined && map.requireEmailOtpOnSignup !== '') {
    out.requireEmailOtpOnSignup = String(map.requireEmailOtpOnSignup).trim().toUpperCase() === 'TRUE' || map.requireEmailOtpOnSignup === true;
  }
  if (map.feedbackAccessMode !== undefined && map.feedbackAccessMode !== '') {
    const fbMode = String(map.feedbackAccessMode).trim().toLowerCase();
    out.feedbackAccessMode = (fbMode === 'authenticated' || fbMode === 'students' || fbMode === 'signedin') ? 'authenticated' : 'public';
  }
  if (map.requireSignatureBeforeGrades !== undefined && map.requireSignatureBeforeGrades !== '') {
    out.requireSignatureBeforeGrades = String(map.requireSignatureBeforeGrades).trim().toUpperCase() === 'TRUE' || map.requireSignatureBeforeGrades === true;
  }
  if (map.signatureDriveFolderId) out.signatureDriveFolderId = String(map.signatureDriveFolderId).trim();
  if (map.adminEmail) out.adminEmail = String(map.adminEmail).trim();
  if (map.pinLockoutMaxAttempts) {
    const n = parseInt(map.pinLockoutMaxAttempts, 10);
    if (n > 0 && n <= 20) out.pinLockoutMaxAttempts = n;
  }
  if (map.pinLockoutSeconds) {
    const n = parseInt(map.pinLockoutSeconds, 10);
    if (n >= 60 && n <= 3600) out.pinLockoutSeconds = n;
  }
  if (map.otpCooldownSeconds) {
    const n = parseInt(map.otpCooldownSeconds, 10);
    if (n >= 15 && n <= 600) out.otpCooldownSeconds = n;
  }
  if (map.sessionTtlMinutes) {
    const n = parseInt(map.sessionTtlMinutes, 10);
    if (n >= 5 && n <= 240) out.sessionTtlMinutes = n;
  }
  if (map.adminSessionTtlMinutes) {
    const n = parseInt(map.adminSessionTtlMinutes, 10);
    if (n >= 5 && n <= 480) out.adminSessionTtlMinutes = n;
  }
  if (map.otpTtlSeconds) {
    const n = parseInt(map.otpTtlSeconds, 10);
    if (n >= 60 && n <= 1800) out.otpTtlSeconds = n;
  }
  if (map.portalNotice !== undefined) out.portalNotice = String(map.portalNotice || '').trim();
  if (map.portalVerifyCode !== undefined) {
    out.portalVerifyCode = String(map.portalVerifyCode || '').trim().replace(/^['=+\-@\t\r]+/, '').trim().slice(0, 24);
  }
  if (map.webAppUrl) out.webAppUrl = String(map.webAppUrl).trim();
  if (map.publicPortalUrl) out.publicPortalUrl = String(map.publicPortalUrl).trim();

  if (cache && cacheKey) {
    try { cache.put(cacheKey, JSON.stringify(out), 60); } catch (e) {}
  }

  return out;
}

/**
 * Backward-compatible alias for backbone tests.
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet=} ss
 * @returns {Object}
 */
function getShowcaseSettings_(ss) {
  return loadShowcaseSettings_(ss);
}

let _memoizedHmacSecret_ = '';

/**
 * Retrieves or generates a persistent HMAC signing secret in Script Properties,
 * memoized per GAS execution to cut PropertiesService reads by ~50%.
 * Never exposed to clients or sheets.
 * @returns {string}
 */
function getOrCreateHmacSecret_() {
  if (_memoizedHmacSecret_ && _memoizedHmacSecret_.length >= 32) {
    return _memoizedHmacSecret_;
  }
  const props = PropertiesService.getScriptProperties();
  let secret = props.getProperty('SHOWCASE_HMAC_SECRET');
  if (!secret || secret.length < 32) {
    secret = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');
    props.setProperty('SHOWCASE_HMAC_SECRET', secret);
  }
  _memoizedHmacSecret_ = secret;
  return secret;
}

/**
 * Invalidates the 60-second `doGet` public showcase cache in CacheService.
 */
function invalidatePublicShowcaseCache_() {
  if (typeof CacheService !== 'undefined' && CacheService && typeof CacheService.getScriptCache === 'function') {
    try {
      const cache = CacheService.getScriptCache();
      cache.remove('PUBLIC_SHOWCASE_JSON_V1');
      cache.remove('ADMIN_OVERVIEW_V1');
      const bump = String(Date.now()) + '_' + Math.floor(Math.random() * 10000);
      cache.put('SETTINGS_EPOCH_V1', bump, 120);
      cache.put('STU_ME_EPOCH_V1', bump, 120);
    } catch (e) {}
  }
}

/**
 * Invalidates the cached per-section document catalog in CacheService.
 * Pass a specific section string to evict one section, or omit to bust all sections via epoch bump.
 * @param {string=} section
 */
function invalidateSectionCatalogCache_(section) {
  if (typeof CacheService === 'undefined' || !CacheService || typeof CacheService.getScriptCache !== 'function') return;
  try {
    const cache = CacheService.getScriptCache();
    const bump = String(Date.now()) + '_' + Math.floor(Math.random() * 10000);
    if (section) {
      const secNorm = String(section).trim().toUpperCase();
      const epoch = cache.get('SEC_CAT_EPOCH_V1') || '0';
      cache.remove('SEC_CAT_V1:' + epoch + ':' + secNorm);
    } else {
      cache.put('SEC_CAT_EPOCH_V1', bump, 600);
    }
    cache.put('STU_ME_EPOCH_V1', bump, 120);
    cache.remove('ADMIN_OVERVIEW_V1');
  } catch (e) {}
}

/**
 * Invalidates cached per-student `me` payload(s) in CacheService.
 * Pass a `studentNumber` to evict one student, or omit to bump the global epoch.
 * @param {string=} studentNumber
 */
function invalidateStudentMeCache_(studentNumber) {
  if (typeof CacheService === 'undefined' || !CacheService || typeof CacheService.getScriptCache !== 'function') return;
  try {
    const cache = CacheService.getScriptCache();
    if (studentNumber) {
      const normId = normalizeStudentNumber_(studentNumber);
      if (!normId) return;
      const epoch = cache.get('STU_ME_EPOCH_V1') || '0';
      cache.remove('STU_ME_V1:' + epoch + ':' + normId);
    } else {
      cache.put('STU_ME_EPOCH_V1', String(Date.now()) + '_' + Math.floor(Math.random() * 10000), 120);
    }
  } catch (e) {}
}

/**
 * Invalidates the short-lived `adminOverview` cache in CacheService.
 */
function invalidateAdminOverviewCache_() {
  if (typeof CacheService === 'undefined' || !CacheService || typeof CacheService.getScriptCache !== 'function') return;
  try {
    const cache = CacheService.getScriptCache();
    cache.remove('ADMIN_OVERVIEW_V1');
    cache.remove('SCHEMA_HEALTH_V1');
  } catch (e) {}
}

/**
 * Sets the instructor Admin Console passcode as an HMAC-SHA256 hash in Script Properties.
 * @param {string} rawPasscode
 * @returns {boolean}
 */
/**
 * Stores a 12+ character salted, peppered `v3:` PBKDF2-HMAC-SHA256 Admin Console
 * passcode hash in Script Properties (never in the Google Sheet) and clears any
 * durable admin lockout so the instructor can always recover via the Sheets menu.
 * @param {string} rawPasscode
 * @returns {boolean}
 */
function setAdminPasscode_(rawPasscode) {
  const code = String(rawPasscode || '').trim();
  if (code.length < 12) return false;
  const secret = getOrCreateHmacSecret_();
  const hash = hashCredentialV3_('ADMIN', code, secret, 1000);
  const props = PropertiesService.getScriptProperties();
  props.setProperty('SHOWCASE_ADMIN_PASSCODE_HASH', hash);
  try { props.deleteProperty('SHOWCASE_LOCK_ADMIN_GLOBAL'); } catch (e) {}
  try { props.deleteProperty('SHOWCASE_LOCK_ADMIN'); } catch (e) {}
  if (typeof CacheService !== 'undefined') {
    try {
      const cache = CacheService.getScriptCache();
      cache.remove('AUTH_FAIL:ADMIN_GLOBAL');
      cache.remove('AUTH_FAIL:ADMIN');
    } catch (e) {}
  }
  return true;
}

/**
 * Verifies an instructor Admin Console passcode in constant time.
 * Supports `v3:` (PBKDF2-HMAC-SHA256 + 128-bit CSPRNG salt + HKDF pepper) as well as
 * legacy `v2:` and `v1` hashes, transparently auto-upgrading legacy hashes to `v3:` on login.
 * @param {string} rawPasscode
 * @returns {boolean}
 */
function verifyAdminPasscode_(rawPasscode) {
  const code = String(rawPasscode || '').trim();
  if (!code) return false;
  const props = PropertiesService.getScriptProperties();
  const storedHash = props.getProperty('SHOWCASE_ADMIN_PASSCODE_HASH');
  if (!storedHash) return false;
  const secret = getOrCreateHmacSecret_();
  let matched = false;
  let needsUpgrade = false;

  if (storedHash.indexOf('v3:') === 0) {
    const res = verifyCredentialV3_('ADMIN', code, storedHash, secret);
    matched = res.valid;
    needsUpgrade = matched && res.iterations !== 1000;
  } else {
    const candidate = storedHash.indexOf('v2:') === 0
      ? iteratedHmacHex_('ADMIN_PASSCODE:', code, secret)
      : hmacHex_('ADMIN_PASSCODE:', code, secret);
    matched = constantTimeEqual_(candidate, storedHash);
    needsUpgrade = matched;
  }

  if (matched && needsUpgrade) {
    try {
      props.setProperty('SHOWCASE_ADMIN_PASSCODE_HASH', hashCredentialV3_('ADMIN', code, secret, 1000));
    } catch (e) {}
  }
  return matched;
}

/**
 * Computes the tamper-evident chained HMAC seal (`#h:<16-hex>`) for an Audit Log entry.
 * @param {string} prevSeal
 * @param {string} ts
 * @param {string} actor
 * @param {string} action
 * @param {string} status
 * @param {string} cleanDetail
 * @returns {string}
 */
function computeAuditChainSeal_(prevSeal, ts, actor, action, status, cleanDetail) {
  const secret = getOrCreateHmacSecret_();
  const auditKey = deriveSubkey_(secret, 'AUDIT');
  const payload = [prevSeal || 'GENESIS', ts, actor, action, status, cleanDetail].join('|');
  return '#h:' + hmacHex_('AUDIT_CHAIN:', payload, auditKey).slice(0, 16);
}

/**
 * Appends a sanitized, PII-free, tamper-evident chained row to the `Audit Log` sheet.
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} ss
 * @param {string} actor - Anonymized alias (e.g. 'ANON-001', 'ADMIN', 'SYSTEM')
 * @param {string} action
 * @param {string} status
 * @param {string=} detail
 */
function appendAuditLog_(ss, actor, action, status, detail, opts) {
  let lock = null;
  let acquired = false;
  try {
    if (!ss) return;
    const sheet = ss.getSheetByName(SHOWCASE_CONFIG.SHEETS.AUDIT_LOG);
    if (!sheet) return;
    const skipLock = Boolean(opts && opts.skipLock);
    if (!skipLock && typeof LockService !== 'undefined') {
      try {
        lock = LockService.getScriptLock();
        const alreadyLocked = Boolean(lock && typeof lock.hasLock === 'function' && lock.hasLock());
        if (!alreadyLocked && lock && typeof lock.tryLock === 'function' && typeof lock.hasLock === 'function') {
          acquired = Boolean(lock.tryLock(1500));
        }
      } catch (e) { acquired = false; }
    }
    const ts = isoNow_();
    const safeActor = safeCell_(actor || 'SYSTEM');
    const safeAction = safeCell_(action || '');
    const safeStatus = safeCell_(status || '');
    const rawDetail = String(detail || '').replace(/\s*#h:[0-9a-f]{16}$/i, '').trim();

    let prevSeal = 'GENESIS';
    if (sheet.getLastRow() >= 2) {
      const lastVals = sheet.getRange(sheet.getLastRow(), 5, 1, 1).getValues();
      const lastDetail = String((lastVals && lastVals[0] && lastVals[0][0]) || '');
      const m = lastDetail.match(/#h:[0-9a-f]{16}$/i);
      if (m) prevSeal = m[0];
    }
    let seal = '';
    if (typeof PropertiesService !== 'undefined' && typeof Utilities !== 'undefined') {
      try {
        seal = computeAuditChainSeal_(prevSeal, ts, safeActor, safeAction, safeStatus, rawDetail);
      } catch (e) { seal = ''; }
    }
    const finalDetail = seal ? (rawDetail ? rawDetail + ' ' + seal : seal) : rawDetail;
    sheet.appendRow([ts, safeActor, safeAction, safeStatus, safeCell_(finalDetail)]);
  } catch (err) {
    if (typeof console !== 'undefined' && typeof console.error === 'function') {
      console.error('appendAuditLog_ error:', err && err.message ? err.message : String(err));
    }
  } finally {
    if (acquired && lock) {
      try { lock.releaseLock(); } catch (e) {}
    }
  }
}

/**
 * Verifies the cryptographic integrity of chained `#h:` seals in the `Audit Log`
 * across the full sheet in bounded chunks (never silently truncating past 3,000 rows).
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} ss
 * @returns {{ ok: boolean, checked: number, brokenRows: number[], totalRows: number, needsTrim: boolean }}
 */
function verifyAuditLogChain_(ss) {
  if (!ss) return { ok: true, checked: 0, brokenRows: [], totalRows: 0, needsTrim: false };
  const sheet = ss.getSheetByName(SHOWCASE_CONFIG.SHEETS.AUDIT_LOG);
  if (!sheet || sheet.getLastRow() < 2) return { ok: true, checked: 0, brokenRows: [], totalRows: 0, needsTrim: false };
  const totalRows = sheet.getLastRow() - 1;
  let prevSeal = 'GENESIS';
  if (typeof PropertiesService !== 'undefined') {
    try {
      const anchor = PropertiesService.getScriptProperties().getProperty('SHOWCASE_AUDIT_GENESIS_SEAL');
      if (anchor) prevSeal = anchor;
    } catch (e) {}
  }
  let checked = 0;
  const brokenRows = [];
  const CHUNK_SIZE = 1000;
  for (let offset = 0; offset < totalRows; offset += CHUNK_SIZE) {
    const batchLen = Math.min(CHUNK_SIZE, totalRows - offset);
    const rows = sheet.getRange(2 + offset, 1, batchLen, 5).getValues();
    for (let i = 0; i < rows.length; i++) {
      const det = String(rows[i][4] || '');
      const m = det.match(/(#h:[0-9a-f]{16})$/i);
      if (!m) continue; // Legacy unsealed row before v2.9.0
      checked++;
      const cleanDetail = det.slice(0, det.length - m[1].length).trim();
      const expected = computeAuditChainSeal_(
        prevSeal,
        String(rows[i][0] || ''),
        String(rows[i][1] || ''),
        String(rows[i][2] || ''),
        String(rows[i][3] || ''),
        cleanDetail
      );
      if (!constantTimeEqual_(m[1].toLowerCase(), expected.toLowerCase())) {
        brokenRows.push(2 + offset + i);
      }
      prevSeal = m[1];
    }
  }
  return {
    ok: brokenRows.length === 0,
    checked: checked,
    brokenRows: brokenRows,
    totalRows: totalRows,
    needsTrim: totalRows > 2500
  };
}
