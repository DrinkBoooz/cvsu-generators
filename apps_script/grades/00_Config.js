/**
 * ==============================================================================
 * MODULE: 00_Config.js
 * Central configuration, document catalog, PII denylist, and crypto/sheet helpers
 * for the CvSU PII-Free Grade Showcase & Document Signing Portal.
 * ==============================================================================
 */

const SHOWCASE_CONFIG = Object.freeze({
  APP_VERSION: '2.10.0',
  TIMEZONE: 'Asia/Singapore',
  MAX_BOUNDED_ROW: 3000,
  MAX_APPROVAL_ROWS: 25000,
  MAX_POST_BYTES: 650000,
  MAX_ADMIN_POST_BYTES: 1500000,
  SHEETS: Object.freeze({
    OVERVIEW_DASHBOARD: 'Overview Dashboard',
    HOW_TO_USE_FAQ: 'How to Use & FAQ',
    SETTINGS: 'Settings',
    STUDENT_REGISTRY: 'Student Registry',
    GRADE_RECORDS: 'Grade Records',
    PUBLIC_SHOWCASE: 'Public Showcase',
    ATTENDANCE_SCHEDULE: 'Attendance Schedule',
    SIGNATURE_APPROVALS: 'Signature Approvals',
    FEEDBACK: 'Feedback',
    ARCHIVE_SUMMARY: 'Archive Summary',
    AUDIT_LOG: 'Audit Log'
  }),
  /**
   * Columns per sheet (1-based indices documented in headers).
   */
  HEADERS: Object.freeze({
    SETTINGS: ['Setting Key', 'Setting Value', 'Description'],
    STUDENT_REGISTRY: [
      'Student Number', 'Alias Code', 'Section', 'Email',
      'PIN Hash', 'Signature File ID', 'Signature Updated At', 'Status', 'Verification Key'
    ],
    GRADE_RECORDS: [
      'Student Number', 'Alias Code', 'Section', 'Course Code',
      'Lecture', 'Laboratory', 'Midterm', 'Finals',
      'Final Grade', 'Transmuted', 'Remarks', 'Updated At', 'Breakdown JSON'
    ],
    PUBLIC_SHOWCASE: [
      'Alias Code', 'Section', 'Course Code', 'Transmuted', 'Remarks', 'Docs Signed'
    ],
    ATTENDANCE_SCHEDULE: [
      'Section', 'Doc Type', 'Month', 'Week', 'Sub-Col Index', 'Date Label', 'Status', 'Reason'
    ],
    SIGNATURE_APPROVALS: [
      'Approval ID', 'Timestamp', 'Student Number', 'Section',
      'Doc Type', 'Cell Key', 'Signature File ID', 'Status', 'Stamped At'
    ],
    FEEDBACK: [
      'Timestamp', 'Category', 'Rating', 'Message', 'Sender Code', 'Section', 'Status'
    ],
    ARCHIVE_SUMMARY: [
      'Archived At', 'Term Label', 'Total Students', 'Activated Students', 'Approved Cells', 'Stamped Cells'
    ],
    AUDIT_LOG: ['Timestamp', 'Actor', 'Action', 'Status', 'Detail']
  }),
  /**
   * Canonical signable document catalog matching SCHOOL FILES 2026 structure.
   */
  DOCUMENT_CATALOG: Object.freeze([
    { docType: 'SYLLABUS_ACCEPTANCE', category: 'CEIT_Forms', label: 'Syllabus Acceptance', cells: ['SIGNATURE'] },
    { docType: 'TOS_MIDTERM', category: 'CEIT_Forms', label: 'TOS (Midterm)', cells: ['SIGNATURE'] },
    { docType: 'TOS_FINALS', category: 'CEIT_Forms', label: 'TOS (Finals)', cells: ['SIGNATURE'] },
    { docType: 'EXAM_RETURNS_MIDTERM', category: 'CEIT_Forms', label: 'Exam Returns (Midterm)', cells: ['SIGNATURE'] },
    { docType: 'EXAM_RETURNS_FINALS', category: 'CEIT_Forms', label: 'Exam Returns (Finals)', cells: ['SIGNATURE'] },
    { docType: 'GRADE_DISCUSSION_MIDTERM', category: 'CEIT_Forms', label: 'Grade Discussion (Midterm)', cells: ['SIGNATURE'] },
    { docType: 'GRADE_DISCUSSION_FINALS', category: 'CEIT_Forms', label: 'Grade Discussion (Finals)', cells: ['SIGNATURE'] },
    { docType: 'ATTENDANCE_AUGUST', category: 'Attendance', label: 'August Attendance', cells: ['WEEK 1', 'WEEK 2', 'WEEK 3', 'WEEK 4'] },
    { docType: 'ATTENDANCE_SEPTEMBER', category: 'Attendance', label: 'September Attendance', cells: ['WEEK 1', 'WEEK 2', 'WEEK 3', 'WEEK 4'] },
    { docType: 'ATTENDANCE_OCTOBER', category: 'Attendance', label: 'October Attendance', cells: ['WEEK 1', 'WEEK 2', 'WEEK 3', 'WEEK 4'] },
    { docType: 'ATTENDANCE_NOVEMBER', category: 'Attendance', label: 'November Attendance', cells: ['WEEK 1', 'WEEK 2', 'WEEK 3', 'WEEK 4', 'WEEK 5'] },
    { docType: 'ATTENDANCE_DECEMBER', category: 'Attendance', label: 'December Attendance', cells: ['WEEK 1', 'WEEK 2', 'WEEK 3', 'WEEK 4'] },
    { docType: 'ATTENDANCE_JANUARY', category: 'Attendance', label: 'January Attendance', cells: ['WEEK 1', 'WEEK 2', 'WEEK 3', 'WEEK 4'] }
  ]),
  /**
   * Full 12-month attendance support for 1st Semester, 2nd Semester, and Midyear/Summer terms.
   */
  ALL_ATTENDANCE_MONTHS: Object.freeze([
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December'
  ]),
  /**
   * Field keys that must NEVER appear in public showcase payloads or audit details.
   */
  PII_DENYLIST_KEYS: Object.freeze([
    'name', 'fullName', 'studentName', 'firstName', 'lastName', 'middleName',
    'studentNumber', 'studentId', 'email', 'contactEmail', 'phone', 'mobile',
    'address', 'pin', 'pinHash', 'verifyHash', 'otp', 'signatureFileId'
  ]),
  SIGNATURE_LIMITS: Object.freeze({
    MAX_BYTES: 350 * 1024, // 350 KB max transparent PNG
    ALLOWED_MIME: 'image/png'
  })
});

/**
 * Prevents spreadsheet formula injection by prefixing dangerous leading characters.
 * @param {*} value
 * @returns {string}
 */
function safeCell_(value) {
  if (value === null || value === undefined) return '';
  const str = String(value);
  if (/^\s*[=+\-@\t\r\n]/.test(str)) {
    return "'" + str;
  }
  return str;
}

/**
 * Cross-realm safe Date check (works identically in V8 GAS and Node vm tests).
 * @param {*} value
 * @returns {boolean}
 */
function isValidDate_(value) {
  return Object.prototype.toString.call(value) === '[object Date]' && !isNaN(value.getTime());
}

/**
 * Normalizes a student number by trimming whitespace and stripping spaces/dashes.
 * @param {*} raw
 * @returns {string}
 */
function normalizeStudentNumber_(raw) {
  return String(raw === null || raw === undefined ? '' : raw)
    .trim()
    .replace(/[\s\-]+/g, '')
    .toUpperCase();
}

/**
 * Constant-time string comparison to avoid timing side-channels on HMAC/PIN checks.
 * @param {string} a
 * @param {string} b
 * @returns {boolean}
 */
function constantTimeEqual_(a, b) {
  const s1 = String(a || '');
  const s2 = String(b || '');
  if (s1.length !== s2.length || s1.length === 0) return false;
  let diff = 0;
  for (let i = 0; i < s1.length; i++) {
    diff |= s1.charCodeAt(i) ^ s2.charCodeAt(i);
  }
  return diff === 0;
}

/**
 * Computes hex-encoded HMAC-SHA256 using Apps Script Utilities.
 * @param {string} domain - Domain separator (e.g. 'PIN:', 'SESSION:', 'OTP:')
 * @param {string} message
 * @param {string} secret
 * @returns {string}
 */
function hmacHex_(domain, message, secret) {
  const payload = String(domain) + String(message);
  const bytes = Utilities.computeHmacSha256Signature(payload, String(secret));
  return bytes
    .map(function (b) {
      const v = b < 0 ? b + 256 : b;
      return (v < 16 ? '0' : '') + v.toString(16);
    })
    .join('');
}

/**
 * Computes key-stretched iterated HMAC-SHA256 (`v2:<hex>`) for legacy verification.
 * @param {string} domain
 * @param {string} message
 * @param {string} secret
 * @param {number=} rounds
 * @returns {string}
 */
function iteratedHmacHex_(domain, message, secret, rounds) {
  const count = Math.max(10, Math.min(Number(rounds) || 250, 1000));
  let cur = hmacHex_(domain, message, secret);
  for (let i = 1; i < count; i++) {
    cur = hmacHex_(domain, cur + '|' + String(i), secret);
  }
  return 'v2:' + cur;
}

/**
 * Derives an isolated 256-bit HKDF-style domain subkey from the master secret
 * so no two cryptographic domains (PIN, ADMIN, SESSION, OTP, VERIFY, AUDIT, SALT)
 * share raw key material.
 * @param {string} masterSecret
 * @param {string} domain
 * @returns {string}
 */
function deriveSubkey_(masterSecret, domain) {
  return hmacHex_('HKDF_SUBKEY_V1:', String(domain || 'DEFAULT').toUpperCase(), masterSecret);
}

/**
 * Generates a 128-bit (32-hex-char) CSPRNG per-credential salt.
 * @param {string} masterSecret
 * @returns {string}
 */
function generateSaltHex_(masterSecret) {
  const saltKey = deriveSubkey_(masterSecret, 'SALT');
  const entropy = Utilities.getUuid() + '|' + String(Date.now()) + '|' + Utilities.getUuid();
  return hmacHex_('CSPRNG_SALT:', entropy, saltKey).slice(0, 32);
}

/**
 * Converts a signed/unsigned byte array into lowercase hex.
 * @param {Array<number>} bytes
 * @returns {string}
 */
const HEX_LUT_ = (function () {
  const arr = [];
  for (let i = 0; i < 256; i++) arr.push((i < 16 ? '0' : '') + i.toString(16));
  return arr;
})();

function bytesToHex_(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    out += HEX_LUT_[b < 0 ? b + 256 : (b & 255)];
  }
  return out;
}

/**
 * Iterated HMAC-SHA256-XOR key derivation function (`T_1 = U_1 ^ U_2 ^ ... ^ U_c`).
 * Uses UTF-8 string inputs for 100% parity between Google Apps Script V8 and Node tests.
 * Tuned to 1,000 iterations by default (~0.7s on GAS V8) paired with a 128-bit CSPRNG
 * per-credential salt and 256-bit HKDF server-only pepper.
 * @param {string} password
 * @param {string} saltHex
 * @param {number=} iterations
 * @returns {string} 64-char hex derived key
 */
function pbkdf2HmacSha256_(password, saltHex, iterations) {
  const c = Math.max(1000, Math.min(Number(iterations) || 1000, 50000));
  const key = String(password || '');
  let uBytes = Utilities.computeHmacSha256Signature(String(saltHex) + ':00000001', key);
  const acc = uBytes.map(function (b) { return b < 0 ? b + 256 : (b & 255); });
  for (let i = 1; i < c; i++) {
    uBytes = Utilities.computeHmacSha256Signature(bytesToHex_(uBytes), key);
    for (let j = 0; j < 32; j++) {
      acc[j] ^= (uBytes[j] < 0 ? uBytes[j] + 256 : (uBytes[j] & 255));
    }
  }
  return bytesToHex_(acc);
}

/**
 * Produces a salted, peppered `v3:<iter>$<saltHex>$<dkHex>` credential digest
 * using HKDF domain subkey pre-peppering + 128-bit CSPRNG salt + iterated HMAC-SHA256-XOR.
 * @param {string} domain - e.g. 'PIN' or 'ADMIN'
 * @param {string} message - e.g. '<studentNumber>|<pin>' or '<passcode>'
 * @param {string} masterSecret
 * @param {number=} iterations
 * @returns {string}
 */
function hashCredentialV3_(domain, message, masterSecret, iterations) {
  const iter = Math.max(1000, Math.min(Number(iterations) || 1000, 50000));
  const subkey = deriveSubkey_(masterSecret, domain);
  const peppered = hmacHex_(domain + '_PEPPER:', message, subkey);
  const saltHex = generateSaltHex_(masterSecret);
  const dkHex = pbkdf2HmacSha256_(peppered, saltHex, iter);
  return 'v3:' + String(iter) + '$' + saltHex + '$' + dkHex;
}

/**
 * Verifies a `v3:<iter>$<saltHex>$<dkHex>` credential digest in constant time.
 * @param {string} domain
 * @param {string} message
 * @param {string} storedHash
 * @param {string} masterSecret
 * @returns {{ valid: boolean, iterations: number }}
 */
function verifyCredentialV3_(domain, message, storedHash, masterSecret) {
  const raw = String(storedHash || '').trim();
  if (raw.indexOf('v3:') !== 0) return { valid: false, iterations: 0 };
  const parts = raw.slice(3).split('$');
  if (parts.length !== 3) return { valid: false, iterations: 0 };
  const iter = parseInt(parts[0], 10);
  const saltHex = parts[1];
  const expectedDk = parts[2];
  if (!iter || iter < 1000 || iter > 50000 || !/^[0-9a-f]{16,64}$/i.test(saltHex) || !/^[0-9a-f]{64}$/i.test(expectedDk)) {
    return { valid: false, iterations: 0 };
  }
  const subkey = deriveSubkey_(masterSecret, domain);
  const peppered = hmacHex_(domain + '_PEPPER:', message, subkey);
  const candidateDk = pbkdf2HmacSha256_(peppered, saltHex, iter);
  return { valid: constantTimeEqual_(candidateDk, expectedDk), iterations: iter };
}

/**
 * Formats an ISO timestamp string.
 * @param {Date=} date
 * @returns {string}
 */
function isoNow_(date) {
  const d = isValidDate_(date) ? date : new Date();
  return d.toISOString();
}

/**
 * Normalizes a last name for one-way HMAC verification (zero plaintext stored).
 * Strips accents/punctuation and collapses whitespace to uppercase letters only.
 * @param {*} raw
 * @returns {string}
 */
function normalizeLastName_(raw) {
  let s = String(raw === null || raw === undefined ? '' : raw).trim();
  if (typeof s.normalize === 'function') {
    s = s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  }
  return s.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/**
 * Generates a cryptographically strong, unbiased 6-digit numeric OTP using
 * HKDF-derived OTP subkey + HMAC-SHA256 + rejection sampling (`num < 4294800000`)
 * to eliminate modulo bias (replaces Math.random()).
 * @param {string} secret
 * @returns {string}
 */
function csprngSixDigitCode_(secret) {
  const otpKey = deriveSubkey_(secret, 'OTP');
  const limit = 4294800000; // Largest multiple of 900,000 below 2^32 (4,294,967,296)
  for (let attempt = 0; attempt < 12; attempt++) {
    const entropy = Utilities.getUuid() + '|' + String(Date.now()) + '|' + String(attempt) + '|' + Utilities.getUuid();
    const hex = hmacHex_('CSPRNG_OTP:', entropy, otpKey);
    const num = parseInt(hex.slice(0, 8), 16) >>> 0;
    if (num < limit) {
      return String(100000 + (num % 900000));
    }
  }
  const fallbackHex = hmacHex_('CSPRNG_OTP:', Utilities.getUuid() + '|' + String(Date.now()), otpKey);
  return String(100000 + ((parseInt(fallbackHex.slice(0, 8), 16) >>> 0) % 900000));
}

/**
 * Formats an Attendance Schedule Date Label cell cleanly even when Google Sheets
 * auto-coerces strings like "Aug 12" into native Date objects.
 * @param {*} raw
 * @returns {string}
 */
function formatDateLabel_(raw) {
  if (raw === null || raw === undefined || raw === '') return '';
  if (isValidDate_(raw)) {
    if (typeof Utilities !== 'undefined' && Utilities && typeof Utilities.formatDate === 'function') {
      try {
        return Utilities.formatDate(raw, SHOWCASE_CONFIG.TIMEZONE, 'MMM d');
      } catch (err) {}
    }
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    return months[raw.getMonth()] + ' ' + raw.getDate();
  }
  return String(raw).trim();
}
