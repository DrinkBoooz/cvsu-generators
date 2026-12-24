/**
 * ==============================================================================
 * MODULE: 05_WebAppEndpoints.js
 * Google Apps Script Web App HTTP entry points (`doGet`, `doPost`).
 * - `doGet`: strictly read-only, strictly PII-free public showcase JSON.
 * - `doPost`: CORS simple-request (`text/plain;charset=utf-8`) JSON API with
 *   upfront body-size guard, student auth/signup/1-click signing, and Admin API.
 * ==============================================================================
 */

/**
 * Logs a structured, PII-free error record with a unique correlation ID for triage.
 * @param {string} endpoint
 * @param {string} action
 * @param {*} err
 * @returns {string} correlationId
 */
function logEndpointError_(endpoint, action, err) {
  const rand = (typeof Utilities !== 'undefined' && Utilities && typeof Utilities.getUuid === 'function')
    ? Utilities.getUuid().replace(/-/g, '').slice(0, 8).toUpperCase()
    : Math.random().toString(16).slice(2, 10).toUpperCase();
  const correlationId = 'ERR-' + rand;
  const message = err && err.message ? String(err.message).slice(0, 300) : String(err || 'Unknown error').slice(0, 300);
  const stack = err && err.stack ? String(err.stack).split('\n').slice(0, 4).join(' | ').slice(0, 500) : '';
  if (typeof console !== 'undefined' && typeof console.error === 'function') {
    console.error(JSON.stringify({
      correlationId: correlationId,
      endpoint: String(endpoint || 'unknown'),
      action: String(action || 'default'),
      message: message,
      stack: stack
    }));
  }
  return correlationId;
}

const SLOW_REQUEST_THRESHOLD_MS_ = 2000;

/**
 * Emits a structured, PII-free warning when a Web App request exceeds threshold.
 * @param {string} endpoint
 * @param {string} action
 * @param {number} startedAtMs
 */
function traceSlowRequest_(endpoint, action, startedAtMs) {
  const durationMs = Date.now() - startedAtMs;
  if (durationMs < SLOW_REQUEST_THRESHOLD_MS_) return;
  if (typeof console !== 'undefined' && typeof console.warn === 'function') {
    console.warn(JSON.stringify({
      slowRequest: true,
      endpoint: String(endpoint || 'unknown'),
      action: String(action || 'default'),
      durationMs: durationMs
    }));
  }
}

/**
 * Formats an object as a JSON TextOutput (or plain object in Node vm tests).
 * @param {Object} obj
 * @returns {GoogleAppsScript.Content.TextOutput|Object}
 */
function jsonResponse_(obj) {
  if (typeof ContentService !== 'undefined' && ContentService && typeof ContentService.createTextOutput === 'function') {
    return ContentService
      .createTextOutput(JSON.stringify(obj))
      .setMimeType(ContentService.MimeType.JSON);
  }
  return obj;
}

/**
 * HTTP GET handler (strictly read-only, zero PII).
 * @param {Object} e
 * @returns {GoogleAppsScript.Content.TextOutput|Object}
 */
function doGet(e) {
  const startedAt = Date.now();
  let actionName = 'public';
  try {
    const ss = typeof SpreadsheetApp !== 'undefined' ? SpreadsheetApp.getActiveSpreadsheet() : null;
    const action = e && e.parameter && e.parameter.action ? String(e.parameter.action).trim().toLowerCase() : '';
    if (action) actionName = action;
    if (action === 'health') {
      const schemaHealth = (ss && typeof validateWorkbookSchemaHeaders_ === 'function')
        ? validateWorkbookSchemaHeaders_(ss)
        : { healthy: true, checkedSheets: 0, issues: [] };
      return jsonResponse_({
        ok: true,
        version: SHOWCASE_CONFIG.APP_VERSION,
        timestamp: isoNow_(),
        sheetsReady: Boolean(ss && ss.getSheetByName(SHOWCASE_CONFIG.SHEETS.SETTINGS)),
        schemaHealthy: Boolean(schemaHealth.healthy),
        pendingTrashCount: typeof getPendingDriveTrashCount_ === 'function' ? getPendingDriveTrashCount_() : 0
      });
    }
    const cacheKey = 'PUBLIC_SHOWCASE_JSON_V1';
    const hasCache = typeof CacheService !== 'undefined' && CacheService && typeof CacheService.getScriptCache === 'function';
    if (hasCache) {
      try {
        const cached = CacheService.getScriptCache().get(cacheKey);
        if (cached) {
          if (typeof ContentService !== 'undefined' && ContentService && typeof ContentService.createTextOutput === 'function') {
            return ContentService.createTextOutput(cached).setMimeType(ContentService.MimeType.JSON);
          }
          return JSON.parse(cached);
        }
      } catch (cacheErr) {}
    }
    const payload = getPublicShowcaseData_(ss);
    if (hasCache && payload && payload.ok) {
      try {
        const serialized = JSON.stringify(payload);
        if (serialized.length < 95000) {
          CacheService.getScriptCache().put(cacheKey, serialized, 60);
        }
      } catch (putErr) {}
    }
    return jsonResponse_(payload);
  } catch (err) {
    const errAction = e && e.parameter && e.parameter.action ? String(e.parameter.action).trim().toLowerCase() : 'public';
    const correlationId = logEndpointError_('doGet', errAction, err);
    return jsonResponse_({ ok: false, correlationId: correlationId, error: 'Unable to load public showcase.' });
  } finally {
    traceSlowRequest_('doGet', actionName, startedAt);
  }
}

/**
 * HTTP POST handler for student & admin actions.
 * Expects JSON body sent as `text/plain;charset=utf-8` to avoid CORS preflight.
 * @param {Object} e
 * @returns {GoogleAppsScript.Content.TextOutput|Object}
 */
function doPost(e) {
  const startedAt = Date.now();
  let action = 'unknown';
  try {
    const rawBody = e && e.postData && e.postData.contents ? String(e.postData.contents) : '{}';
    if (rawBody.length > SHOWCASE_CONFIG.MAX_ADMIN_POST_BYTES) {
      return jsonResponse_({ ok: false, error: 'Request payload exceeds maximum allowed size.' });
    }
    let body;
    try {
      body = JSON.parse(rawBody);
    } catch (parseErr) {
      return jsonResponse_({ ok: false, error: 'Invalid JSON request payload.' });
    }
    action = String(body.action || '').trim();
    const ss = typeof SpreadsheetApp !== 'undefined' ? SpreadsheetApp.getActiveSpreadsheet() : null;

    // Enforce tighter payload cap on non-admin actions
    if (action.indexOf('admin') !== 0 && rawBody.length > SHOWCASE_CONFIG.MAX_POST_BYTES) {
      return jsonResponse_({ ok: false, error: 'Request payload too large.' });
    }

    // --- Public / Unauthenticated Student Auth Actions ---
    if (action === 'requestOtp') return jsonResponse_(handleRequestOtp_(ss, body));
    if (action === 'requestSignupOtp') return jsonResponse_(handleRequestSignupOtp_(ss, body));
    if (action === 'signup') return jsonResponse_(handleStudentSignup_(ss, body));
    if (action === 'resetPinWithOtp') return jsonResponse_(handleResetPinWithOtp_(ss, body));
    if (action === 'login') return jsonResponse_(handleStudentLogin_(ss, body));
    if (action === 'submitFeedback') return jsonResponse_(handleSubmitFeedback_(ss, body));

    // --- Admin Console Auth & Protected Admin Actions ---
    if (action === 'adminLogin') return jsonResponse_(handleAdminLogin_(ss, body));
    if (action.indexOf('admin') === 0) {
      const adminSession = verifyAdminSessionToken_(body.adminToken);
      if (!adminSession.valid) {
        return jsonResponse_({ ok: false, error: adminSession.error || 'Admin unauthorized.' });
      }
      if (action === 'adminLogout') return jsonResponse_(handleAdminLogout_(ss));
      if (action === 'adminOverview') return jsonResponse_(getAdminOverviewData_(ss));
      if (action === 'adminGetSettings') return jsonResponse_(handleAdminGetSettings_(ss));
      if (action === 'adminUpdateSettings') return jsonResponse_(handleAdminUpdateSettings_(ss, body));
      if (action === 'adminChangePasscode') return jsonResponse_(handleAdminChangePasscode_(ss, body));
      if (action === 'adminListSectionStudents') return jsonResponse_(handleAdminListSectionStudents_(ss, body));
      if (action === 'adminListAuditLog') return jsonResponse_(handleAdminListAuditLog_(ss, body));
      if (action === 'adminImportBatch') return jsonResponse_(handleAdminImportBatch_(ss, body));
      if (action === 'adminListAttendance') return jsonResponse_(handleAdminListAttendance_(ss, body));
      if (action === 'adminToggleAttendance') return jsonResponse_(handleAdminToggleAttendance_(ss, body));
      if (action === 'adminBulkToggleAttendance') return jsonResponse_(handleAdminBulkToggleAttendance_(ss, body));
      if (action === 'adminLookupStudent') return jsonResponse_(handleAdminLookupStudent_(ss, body));
      if (action === 'adminResetStudent') return jsonResponse_(handleAdminResetStudent_(ss, body));
      if (action === 'adminUpsertStudent') return jsonResponse_(handleAdminUpsertStudent_(ss, body));
      if (action === 'adminBulkUpdateStudents') return jsonResponse_(handleAdminBulkUpdateStudents_(ss, body));
      if (action === 'adminUpdateGrade') return jsonResponse_(handleAdminUpdateGrade_(ss, body));
      if (action === 'adminPreviewSignature') return jsonResponse_(handleAdminPreviewSignature_(ss, body));
      if (action === 'adminRejectSignature') return jsonResponse_(handleAdminRejectSignature_(ss, body));
      if (action === 'adminFetchStamps') return jsonResponse_(handleAdminFetchStamps_(ss, body));
      if (action === 'adminMarkStamped') return jsonResponse_(handleAdminMarkStamped_(ss, body));
      if (action === 'adminArchiveAndReset') return jsonResponse_(handleAdminArchiveAndReset_(ss, body));
      if (action === 'adminDrainTrashQueue') return jsonResponse_(handleAdminDrainTrashQueue_(ss));
      if (action === 'adminListFeedback') return jsonResponse_(handleAdminListFeedback_(ss, body));
      if (action === 'adminUpdateFeedbackStatus') return jsonResponse_(handleAdminUpdateFeedbackStatus_(ss, body));
      if (action === 'adminBulkReviewFeedback') return jsonResponse_(handleAdminBulkReviewFeedback_(ss, body));
      if (action === 'adminReplyFeedback') return jsonResponse_(handleAdminReplyFeedback_(ss, body));
      return jsonResponse_({ ok: false, error: 'Unsupported admin action.' });
    }

    // --- Authenticated Student Actions ---
    const session = verifySessionToken_(body.token);
    if (!session.valid) {
      return jsonResponse_({ ok: false, error: session.error || 'Unauthorized.' });
    }

    if (action === 'logout') return jsonResponse_(handleStudentLogout_(ss, session.studentNumber));
    if (action === 'me') return jsonResponse_(getStudentPrivatePayload_(ss, session.studentNumber));
    if (action === 'getMySignature') return jsonResponse_(handleGetMySignature_(ss, session.studentNumber));
    if (action === 'changePin') return jsonResponse_(handleChangePin_(ss, session.studentNumber, body));
    if (action === 'uploadSignature') return jsonResponse_(handleUploadSignature_(ss, session.studentNumber, body));
    if (action === 'signCells') return jsonResponse_(handleSignCells_(ss, session.studentNumber, body));
    if (action === 'signAll') return jsonResponse_(handleSignAll_(ss, session.studentNumber, body));
    if (action === 'submitGradeInquiry') return jsonResponse_(handleSubmitGradeInquiry_(ss, session.studentNumber, body));

    return jsonResponse_({ ok: false, error: 'Unsupported action.' });
  } catch (err) {
    const errMsg = err && err.message ? err.message : String(err);
    const correlationId = logEndpointError_('doPost', action, err);
    if (/lock|timed out|too many concurrent/i.test(errMsg)) {
      return jsonResponse_({ ok: false, retryable: true, correlationId: correlationId, error: 'High traffic right now. Please try again in a few seconds.' });
    }
    if (/permission|authorization|not sufficient|DriveApp/i.test(errMsg)) {
      return jsonResponse_({ ok: false, correlationId: correlationId, error: 'Server Drive permission error. Ask your instructor to run Grade Portal -> Tools & Maintenance -> Authorize Drive & Setup Folder in Google Sheets.' });
    }
    return jsonResponse_({ ok: false, correlationId: correlationId, error: 'Server error while processing request.' });
  } finally {
    traceSlowRequest_('doPost', action, startedAt);
  }
}
