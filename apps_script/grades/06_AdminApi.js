/**
 * ==============================================================================
 * MODULE: 06_AdminApi.js
 * Instructor Admin APIs protected by domain-separated `ADMIN_SESSION` HMAC tokens:
 * - Admin login & overview
 * - Chunked semester import + safe mid-semester `upsertGradesOnly` mode
 * - Attendance Schedule list & ACTIVE / NO CLASS toggles
 * - 1-click student account reset back to UNCLAIMED
 * - Section-chunked stamp fetch & STAMPED status updates
 * - Semester archive & reset
 * ==============================================================================
 */

/**
 * Authenticates the instructor into the web portal Admin tab.
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} ss
 * @param {{ passcode: string }} payload
 * @returns {Object}
 */
function handleAdminLogin_(ss, payload) {
  const settings = loadShowcaseSettings_(ss);
  const rawNonce = String((payload && payload.clientNonce) || '').trim().replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32);
  const clientKey = rawNonce.length >= 8 ? ('ADMIN:' + rawNonce) : 'ADMIN';
  const globalCeilingSettings = Object.assign({}, settings, { pinLockoutMaxAttempts: Math.max(8, Number(settings.pinLockoutMaxAttempts) || 5) });
  if (getLockoutState_(clientKey, settings).locked || getLockoutState_('ADMIN_GLOBAL', globalCeilingSettings).locked) {
    return { ok: false, error: 'Admin login temporarily locked due to failed attempts.' };
  }
  const passcode = String((payload && payload.passcode) || '').trim();
  if (!verifyAdminPasscode_(passcode)) {
    recordAuthAttempt_(clientKey, false, settings);
    recordAuthAttempt_('ADMIN_GLOBAL', false, globalCeilingSettings);
    appendAuditLog_(ss, 'ADMIN', 'ADMIN_LOGIN', 'DENIED', 'Invalid passcode');
    return { ok: false, error: 'Invalid admin passcode. Set one via Grade Portal -> Set Admin Passcode.' };
  }
  recordAuthAttempt_(clientKey, true, settings);
  if (clientKey !== 'ADMIN') recordAuthAttempt_('ADMIN', true, settings);
  recordAuthAttempt_('ADMIN_GLOBAL', true, globalCeilingSettings);
  const token = issueAdminSessionToken_(settings.adminSessionTtlMinutes);
  const exp = Date.now() + Math.max(10, Number(settings.adminSessionTtlMinutes) || 60) * 60 * 1000;
  appendAuditLog_(ss, 'ADMIN', 'ADMIN_LOGIN', 'OK', 'Admin session issued');
  const overview = getAdminOverviewData_(ss);
  return Object.assign({ token: token, exp: exp, unreadFeedback: overview.unreadFeedback || 0 }, overview);
}

/**
 * Revokes the active Instructor Admin session server-side.
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} ss
 * @returns {{ ok: boolean }}
 */
function handleAdminLogout_(ss) {
  revokeAdminSessions_();
  appendAuditLog_(ss, 'ADMIN', 'ADMIN_LOGOUT', 'OK', 'Admin session revoked');
  return { ok: true };
}

/**
 * Best-effort disposal of orphaned Google Drive signature PNGs during reset/rollover (RA 10173).
 * @param {string[]} fileIds
 * @returns {number}
 */
const ORPHAN_TRASH_SHARD_SIZE_ = 120; // ~5.5 KB JSON per shard (safely below 9 KB PropertiesService limit)
const ORPHAN_TRASH_MAX_SHARDS_ = 20;  // up to 2,400 queued signature IDs

/**
 * Returns the list of Drive signature file IDs queued for deferred disposal
 * across sharded `ORPHAN_DRIVE_TRASH_0..N` keys (plus legacy single key if present).
 * @returns {string[]}
 */
function readOrphanDriveTrashQueue_() {
  if (typeof PropertiesService === 'undefined') return [];
  try {
    const props = PropertiesService.getScriptProperties();
    const out = [];
    const seen = {};
    const addArr = function (raw) {
      if (!raw) return;
      try {
        const arr = JSON.parse(raw);
        if (Array.isArray(arr)) {
          arr.forEach(function (id) {
            const s = String(id || '').trim();
            if (s && !seen[s]) { seen[s] = true; out.push(s); }
          });
        }
      } catch (e) {}
    };
    const count = Math.min(ORPHAN_TRASH_MAX_SHARDS_, Math.max(0, parseInt(props.getProperty('ORPHAN_DRIVE_TRASH_COUNT') || '0', 10) || 0));
    for (let i = 0; i < count; i++) {
      addArr(props.getProperty('ORPHAN_DRIVE_TRASH_' + i));
    }
    addArr(props.getProperty('ORPHAN_DRIVE_TRASH_QUEUE'));
    return out;
  } catch (err) {
    return [];
  }
}

/**
 * Persists queued Drive signature file IDs across sharded Script Properties (`ORPHAN_DRIVE_TRASH_0..N`,
 * max 120 IDs per shard) so large rollovers never exceed the 9 KB per-property limit.
 * @param {string[]} ids
 */
function writeOrphanDriveTrashQueue_(ids) {
  if (typeof PropertiesService === 'undefined') return;
  try {
    const props = PropertiesService.getScriptProperties();
    const prevCount = Math.min(ORPHAN_TRASH_MAX_SHARDS_, Math.max(0, parseInt(props.getProperty('ORPHAN_DRIVE_TRASH_COUNT') || '0', 10) || 0));
    const clean = [];
    const seen = {};
    (Array.isArray(ids) ? ids : []).forEach(function (id) {
      const s = String(id || '').trim();
      if (s && !seen[s] && clean.length < ORPHAN_TRASH_SHARD_SIZE_ * ORPHAN_TRASH_MAX_SHARDS_) {
        seen[s] = true;
        clean.push(s);
      }
    });
    const shardCount = Math.ceil(clean.length / ORPHAN_TRASH_SHARD_SIZE_);
    for (let i = 0; i < shardCount; i++) {
      const slice = clean.slice(i * ORPHAN_TRASH_SHARD_SIZE_, (i + 1) * ORPHAN_TRASH_SHARD_SIZE_);
      props.setProperty('ORPHAN_DRIVE_TRASH_' + i, JSON.stringify(slice));
    }
    for (let j = shardCount; j < prevCount; j++) {
      props.deleteProperty('ORPHAN_DRIVE_TRASH_' + j);
    }
    if (shardCount > 0) props.setProperty('ORPHAN_DRIVE_TRASH_COUNT', String(shardCount));
    else props.deleteProperty('ORPHAN_DRIVE_TRASH_COUNT');
    props.deleteProperty('ORPHAN_DRIVE_TRASH_QUEUE');
  } catch (err) {
    if (typeof console !== 'undefined' && typeof console.error === 'function') {
      console.error('writeOrphanDriveTrashQueue_ error:', err && err.message ? err.message : String(err));
    }
  }
}

/**
 * Returns the number of queued Drive signature files awaiting deferred disposal.
 * @returns {number}
 */
function getPendingDriveTrashCount_() {
  return readOrphanDriveTrashQueue_().length;
}

/**
 * Atomically merges additional Drive file IDs into the sharded disposal queue.
 * @param {string[]} extraIds
 */
function enqueueOrphanDriveTrashIds_(extraIds) {
  if (!Array.isArray(extraIds) || !extraIds.length) return;
  const lock = typeof LockService !== 'undefined' ? LockService.getScriptLock() : null;
  let acquired = false;
  if (lock) {
    try { acquired = lock.tryLock ? lock.tryLock(5000) : false; } catch (e) { acquired = false; }
  }
  try {
    const merged = readOrphanDriveTrashQueue_().concat(extraIds);
    writeOrphanDriveTrashQueue_(merged);
  } finally {
    if (acquired && lock) {
      try { lock.releaseLock(); } catch (e) {}
    }
  }
}

/**
 * Best-effort bounded disposal of orphaned Google Drive signature PNGs during reset/rollover (RA 10173).
 * Caps synchronous DriveApp calls per request (`maxPerCall`, default 40) and queues any remainder
 * (or transient failures) into sharded `ORPHAN_DRIVE_TRASH_0..N` keys.
 * @param {string[]} fileIds
 * @param {number=} maxPerCall
 * @returns {number}
 */
function trashDriveSignatureFiles_(fileIds, maxPerCall) {
  if (!Array.isArray(fileIds) || !fileIds.length) return 0;
  const limit = Math.max(1, Number(maxPerCall) || 40);
  const seen = {};
  const unique = [];
  for (let i = 0; i < fileIds.length; i++) {
    const id = String(fileIds[i] || '').trim();
    if (!id || seen[id]) continue;
    seen[id] = true;
    unique.push(id);
  }
  const toTrashNow = unique.slice(0, limit);
  const toQueue = unique.slice(limit);
  let expectedFolderId = '';
  if (typeof PropertiesService !== 'undefined') {
    try { expectedFolderId = String(PropertiesService.getScriptProperties().getProperty('SIGNATURE_FOLDER_ID') || '').trim(); } catch (e) {}
  }
  let trashed = 0;
  if (typeof DriveApp !== 'undefined' && typeof DriveApp.getFileById === 'function') {
    for (let j = 0; j < toTrashNow.length; j++) {
      try {
        const f = DriveApp.getFileById(toTrashNow[j]);
        if (f && typeof f.setTrashed === 'function' && verifySignatureDriveFile_(f, expectedFolderId)) {
          f.setTrashed(true);
          trashed++;
        }
      } catch (err) {
        const msg = err && err.message ? String(err.message) : '';
        // Only re-queue transient/quota errors; ignore already-deleted/not-found files
        if (!/not found|no item with the given id|cannot find/i.test(msg)) {
          toQueue.push(toTrashNow[j]);
        }
      }
    }
  }
  if (toQueue.length) {
    enqueueOrphanDriveTrashIds_(toQueue);
  }
  return trashed;
}

/**
 * Drains up to 40 queued orphaned Drive signature PNGs per call with lock-safe queue updates
 * and transient failure re-queuing.
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} ss
 * @returns {{ ok: boolean, trashed: number, remaining: number }}
 */
function handleAdminDrainTrashQueue_(ss) {
  let batch = [];
  const lock = typeof LockService !== 'undefined' ? LockService.getScriptLock() : null;
  if (lock) lock.waitLock(15000);
  try {
    const queue = readOrphanDriveTrashQueue_();
    if (!queue.length) return { ok: true, trashed: 0, remaining: 0 };
    batch = queue.slice(0, 40);
    writeOrphanDriveTrashQueue_(queue.slice(40));
  } finally {
    if (lock) lock.releaseLock();
  }
  const trashed = trashDriveSignatureFiles_(batch, 40);
  const remaining = getPendingDriveTrashCount_();
  appendAuditLog_(ss, 'ADMIN', 'DRAIN_TRASH_QUEUE', 'OK', 'Trashed=' + trashed + ',Remaining=' + remaining);
  invalidateAdminOverviewCache_();
  return { ok: true, trashed: trashed, remaining: remaining };
}

/**
 * Scheduled maintenance entry point (invoked daily by time-driven trigger installed via
 * `applyAllSystemUpgrades()`). Idempotently drains queued orphan Drive signature PNGs
 * and trims `Audit Log` when above its retention threshold.
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet=} ssArg
 * @returns {{ ok: boolean, trashed: number, remaining: number, trimmedCount: number }}
 */
function runScheduledMaintenance(ssArg) {
  const ss = ssArg || (typeof SpreadsheetApp !== 'undefined' ? SpreadsheetApp.getActiveSpreadsheet() : null);
  let trashed = 0;
  let remaining = 0;
  let trimmedCount = 0;
  try {
    if (getPendingDriveTrashCount_() > 0) {
      const drainRes = handleAdminDrainTrashQueue_(ss);
      trashed = (drainRes && drainRes.trashed) || 0;
      remaining = (drainRes && drainRes.remaining) || 0;
    }
  } catch (e) {}
  try {
    if (ss && typeof getAuditLogHealth_ === 'function' && typeof trimOldAuditLog === 'function') {
      const health = getAuditLogHealth_(ss);
      if (health && health.needsTrim) {
        const trimRes = trimOldAuditLog(ss);
        trimmedCount = (trimRes && trimRes.trimmedCount) || 0;
      }
    }
  } catch (e) {}
  invalidateAdminOverviewCache_();
  return { ok: true, trashed: trashed, remaining: remaining, trimmedCount: trimmedCount };
}

/**
 * Resolves a student row in `Student Registry` by either Student Number or Alias Code.
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} ss
 * @param {string} idOrAlias
 * @returns {Object|null}
 */
function findStudentByIdOrAlias_(ss, idOrAlias) {
  const byId = findStudentRegistryRow_(ss, idOrAlias);
  if (byId) return byId;
  const rawUpper = String(idOrAlias || '').trim().toUpperCase();
  if (!ss || !rawUpper) return null;
  const sheet = ss.getSheetByName(SHOWCASE_CONFIG.SHEETS.STUDENT_REGISTRY);
  if (!sheet || sheet.getLastRow() < 2) return null;
  const count = Math.min(sheet.getLastRow() - 1, SHOWCASE_CONFIG.MAX_BOUNDED_ROW);
  const rows = sheet.getRange(2, 1, count, 9).getValues();
  for (let i = 0; i < rows.length; i++) {
    if (String(rows[i][1] || '').trim().toUpperCase() === rawUpper) {
      return {
        rowIndex: i + 2,
        studentNumber: normalizeStudentNumber_(rows[i][0]),
        aliasCode: String(rows[i][1] || '').trim(),
        section: String(rows[i][2] || '').trim(),
        email: String(rows[i][3] || '').trim(),
        pinHash: String(rows[i][4] || '').trim(),
        signatureFileId: String(rows[i][5] || '').trim(),
        signatureUpdatedAt: String(rows[i][6] || '').trim(),
        status: String(rows[i][7] || 'ACTIVE').trim(),
        verifyHash: String(rows[i][8] || '').trim()
      };
    }
  }
  return null;
}

/**
 * Sanitizes a grade score cell: preserves valid finite numbers, guards strings via safeCell_().
 * @param {*} v
 * @returns {number|string}
 */
function safeGradeVal_(v) {
  if (v === null || v === undefined || v === '') return '';
  if (typeof v === 'number' && isFinite(v)) return v;
  const s = String(v).trim();
  if (/^-?\d+(\.\d+)?$/.test(s)) return Number(s);
  return safeCell_(s);
}

/**
 * Imports or upserts students, grade records, and attendance schedule rows.
 * Supports `mode`:
 * - `'replaceAll'`: clears Student Registry, Grade Records, Attendance Schedule first
 * - `'upsertGradesOnly'`: updates existing Grade Records by (studentNumber, courseCode)
 *   in-place and appends new ones without touching Student Registry or Signature Approvals
 * - `'append'` (default): adds only new students + upserts grades + adds new schedule rows
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} ss
 * @param {Object} payload
 * @returns {Object}
 */
function handleAdminImportBatch_(ss, payload) {
  const mode = String((payload && payload.mode) || (payload && payload.replaceAll ? 'replaceAll' : 'append')).trim();
  const gradesOnly = mode === 'upsertGradesOnly';

  // Pre-compute key-stretched PIN and verification hashes OUTSIDE LockService
  // with batch size and 240s time-budget guards to avoid GAS 6-minute execution timeouts
  const preHashedStudents = [];
  if (!gradesOnly && payload && Array.isArray(payload.students) && payload.students.length > 0) {
    let initialPinCount = 0;
    for (let i = 0; i < payload.students.length; i++) {
      const s = payload.students[i];
      if (s && String(s.initialPin || '').trim()) initialPinCount++;
    }
    if (initialPinCount > 40) {
      return { ok: false, error: 'Too many students with initialPin in one batch (max 40). Please split into smaller batches.' };
    }
    const importStartMs = Date.now();
    const MAX_HASH_BUDGET_MS = 240000;
    for (let i = 0; i < payload.students.length; i++) {
      const s = payload.students[i];
      const sn = normalizeStudentNumber_(s && s.studentNumber);
      if (!sn) continue;
      const rawPin = String((s && s.initialPin) || '').trim();
      if (rawPin && (Date.now() - importStartMs) > MAX_HASH_BUDGET_MS) {
        return { ok: false, retryable: true, error: 'Import batch exceeded the 240-second PIN hashing budget. Please retry with smaller batches.' };
      }
      preHashedStudents.push({
        sn: sn,
        aliasCode: s.aliasCode || '',
        section: s.section || '',
        email: s.email || '',
        pinHash: rawPin ? hashPin_(sn, rawPin) : '',
        verifyHash: s && s.lastName ? hashLastName_(sn, s.lastName) : '',
        status: rawPin ? 'ACTIVE' : 'UNCLAIMED'
      });
    }
  }

  let oldSigIdsToTrash = [];
  const lock = typeof LockService !== 'undefined' ? LockService.getScriptLock() : null;
  if (lock) lock.waitLock(25000);
  let result;
  try {
    const regSheet = ensureSheetWithHeaders_(ss, SHOWCASE_CONFIG.SHEETS.STUDENT_REGISTRY, SHOWCASE_CONFIG.HEADERS.STUDENT_REGISTRY);
    const gradeSheet = ensureSheetWithHeaders_(ss, SHOWCASE_CONFIG.SHEETS.GRADE_RECORDS, SHOWCASE_CONFIG.HEADERS.GRADE_RECORDS);
    const schedSheet = ensureSheetWithHeaders_(ss, SHOWCASE_CONFIG.SHEETS.ATTENDANCE_SCHEDULE, SHOWCASE_CONFIG.HEADERS.ATTENDANCE_SCHEDULE);

    let studentsAdded = 0;
    const addedStudentNumbers = [];
    let gradesAdded = 0;
    let gradesUpdated = 0;
    let scheduleAdded = 0;

    if (mode === 'replaceAll') {
      if (regSheet.getLastRow() >= 2) {
        const regCount = Math.min(regSheet.getLastRow() - 1, SHOWCASE_CONFIG.MAX_BOUNDED_ROW);
        const clearedSns = [];
        regSheet.getRange(2, 1, regCount, 6).getValues().forEach(function (r) {
          const snOld = normalizeStudentNumber_(r[0]);
          if (snOld) clearedSns.push(snOld);
          if (r[5]) oldSigIdsToTrash.push(String(r[5]).trim());
        });
        if (clearedSns.length && typeof revokeStudentSessionsBatch_ === 'function') {
          revokeStudentSessionsBatch_(clearedSns, { skipLock: true });
        }
        regSheet.getRange(2, 1, regSheet.getLastRow() - 1, 9).clearContent();
      }
      if (gradeSheet.getLastRow() >= 2) gradeSheet.getRange(2, 1, gradeSheet.getLastRow() - 1, 13).clearContent();
      if (schedSheet.getLastRow() >= 2) schedSheet.getRange(2, 1, schedSheet.getLastRow() - 1, 8).clearContent();
      const appSheet = ss.getSheetByName(SHOWCASE_CONFIG.SHEETS.SIGNATURE_APPROVALS);
      if (appSheet && appSheet.getLastRow() >= 2) appSheet.getRange(2, 1, appSheet.getLastRow() - 1, 9).clearContent();
      const pubSheet = ss.getSheetByName(SHOWCASE_CONFIG.SHEETS.PUBLIC_SHOWCASE);
      if (pubSheet && pubSheet.getLastRow() >= 2) pubSheet.getRange(2, 1, pubSheet.getLastRow() - 1, 6).clearContent();
    }

    // Always build canonical Student Number -> Alias Code map from Student Registry
    // so re-importing grades never overwrites an existing student's canonical alias.
    const existingIds = {};
    const canonicalAliasBySn = {};
    if (regSheet.getLastRow() >= 2) {
      const cur = regSheet.getRange(2, 1, Math.min(regSheet.getLastRow() - 1, SHOWCASE_CONFIG.MAX_BOUNDED_ROW), 2).getValues();
      cur.forEach(function (r) {
        const id = normalizeStudentNumber_(r[0]);
        if (!id) return;
        existingIds[id] = true;
        const existingAlias = String(r[1] || '').trim();
        if (existingAlias) canonicalAliasBySn[id] = existingAlias;
      });
    }

    if (!gradesOnly && preHashedStudents.length > 0) {
      const rows = [];
      preHashedStudents.forEach(function (s) {
        if (existingIds[s.sn]) return;
        existingIds[s.sn] = true;
        if (s.aliasCode) canonicalAliasBySn[s.sn] = s.aliasCode;
        addedStudentNumbers.push(s.sn);
        rows.push([
          safeCell_(s.sn),
          safeCell_(s.aliasCode),
          safeCell_(s.section),
          safeCell_(s.email),
          s.pinHash,
          '',
          '',
          s.status,
          s.verifyHash
        ]);
      });
      if (rows.length > 0) {
        const startRow = Math.max(2, regSheet.getLastRow() + 1);
        regSheet.getRange(startRow, 1, rows.length, 9).setValues(rows);
        studentsAdded = rows.length;
      }
    }

    if (payload && Array.isArray(payload.grades) && payload.grades.length > 0) {
      const nowIso = isoNow_();
      // Load existing Grade Records (13 cols) for safe upsert by studentNumber::courseCode
      let existingRows = [];
      const keyToIdx = {};
      const blankPlaceholderBySn = {};
      if (gradeSheet.getLastRow() >= 2) {
        const curCount = Math.min(gradeSheet.getLastRow() - 1, SHOWCASE_CONFIG.MAX_BOUNDED_ROW);
        existingRows = gradeSheet.getRange(2, 1, curCount, 13).getValues();
        existingRows.forEach(function (r, idx) {
          const rSn = normalizeStudentNumber_(r[0]);
          if (!rSn) return;
          const rCourse = String(r[3] || '').trim().toUpperCase();
          const rSec = String(r[2] || '').trim().toUpperCase();
          keyToIdx[rSn + '::' + rCourse] = idx;
          const isBlankPlaceholder = !String(r[8] || '').trim() && !String(r[9] || '').trim() && (!rCourse || rCourse === rSec);
          if (isBlankPlaceholder && !(rSn in blankPlaceholderBySn)) {
            blankPlaceholderBySn[rSn] = idx;
          }
        });
      }

      const toAppend = [];
      let dirtyExisting = false;
      payload.grades.forEach(function (g) {
        const sn = normalizeStudentNumber_(g && g.studentNumber);
        if (!sn) return;
        const course = String(g.courseCode || '').trim();
        const k = sn + '::' + course.toUpperCase();
        let breakdownStr = '';
        if (g.breakdown) {
          const rawBd = typeof g.breakdown === 'string' ? g.breakdown.trim() : JSON.stringify(g.breakdown);
          breakdownStr = (rawBd.charAt(0) === '{' || rawBd.charAt(0) === '[') ? rawBd : safeCell_(rawBd);
        }
        const existingRowAlias = (k in keyToIdx && keyToIdx[k] >= 0) ? String(existingRows[keyToIdx[k]][1] || '').trim() : '';
        const resolvedAlias = canonicalAliasBySn[sn] || existingRowAlias || String(g.aliasCode || '').trim();
        const rowVals = [
          safeCell_(sn),
          safeCell_(resolvedAlias),
          safeCell_(g.section || ''),
          safeCell_(course),
          safeGradeVal_(g.lecture),
          safeGradeVal_(g.laboratory),
          safeGradeVal_(g.midterm),
          safeGradeVal_(g.finals),
          safeGradeVal_(g.finalGrade),
          safeCell_(g.transmuted || ''),
          safeCell_(g.remarks || ''),
          nowIso,
          breakdownStr
        ];

        if (k in keyToIdx) {
          const idx = keyToIdx[k];
          if (idx >= 0) {
            if (!rowVals[12] && existingRows[idx][12]) rowVals[12] = existingRows[idx][12];
            existingRows[idx] = rowVals;
            dirtyExisting = true;
            gradesUpdated++;
          } else {
            toAppend[-(idx + 1)] = rowVals;
          }
        } else if ((rowVals[8] !== '' || rowVals[9] !== '') && (sn in blankPlaceholderBySn)) {
          const phIdx = blankPlaceholderBySn[sn];
          delete blankPlaceholderBySn[sn];
          keyToIdx[k] = phIdx;
          existingRows[phIdx] = rowVals;
          dirtyExisting = true;
          gradesUpdated++;
        } else {
          keyToIdx[k] = -(toAppend.length + 1);
          toAppend.push(rowVals);
          gradesAdded++;
        }
      });

      if (dirtyExisting && existingRows.length > 0) {
        const safeExisting = existingRows.map(function (row) {
          return row.map(function (cell) { return typeof cell === 'string' ? safeCell_(cell) : cell; });
        });
        gradeSheet.getRange(2, 1, safeExisting.length, 13).setValues(safeExisting);
      }
      if (toAppend.length > 0) {
        const startRow = Math.max(2, gradeSheet.getLastRow() + 1);
        gradeSheet.getRange(startRow, 1, toAppend.length, 13).setValues(toAppend);
      }
    }

    if (!gradesOnly && payload && Array.isArray(payload.attendance) && payload.attendance.length > 0) {
      const existingAtt = {};
      if (schedSheet.getLastRow() >= 2) {
        const cCount = Math.min(schedSheet.getLastRow() - 1, SHOWCASE_CONFIG.MAX_BOUNDED_ROW * 5);
        const cRows = schedSheet.getRange(2, 1, cCount, 5).getValues();
        cRows.forEach(function (r) {
          const ak = String(r[0] || '').trim().toUpperCase() + '::' + String(r[1] || '').trim().toUpperCase() + '::' + String(r[4] || '').trim();
          if (r[0]) existingAtt[ak] = true;
        });
      }
      const rows = [];
      payload.attendance.forEach(function (a) {
        const ak = String(a.section || '').trim().toUpperCase() + '::' + String(a.docType || '').trim().toUpperCase() + '::' + String(a.colIndex !== undefined ? a.colIndex : '');
        if (existingAtt[ak]) return;
        existingAtt[ak] = true;
        rows.push([
          safeCell_(a.section || ''),
          safeCell_(a.docType || ''),
          safeCell_(a.month || ''),
          safeCell_(a.week || ''),
          safeCell_(a.colIndex !== undefined ? String(a.colIndex) : ''),
          safeCell_(a.dateLabel || ''),
          safeCell_(String(a.status || 'ACTIVE').toUpperCase()),
          safeCell_(a.reason || '')
        ]);
      });
      if (rows.length > 0) {
        const startRow = Math.max(2, schedSheet.getLastRow() + 1);
        schedSheet.getRange(startRow, 1, rows.length, 8).setValues(rows);
        scheduleAdded = rows.length;
      }
    }

    if (scheduleAdded > 0 || mode === 'replaceAll') {
      invalidateSectionCatalogCache_();
    }

    if (payload && payload.refreshProjection) {
      refreshPublicShowcaseProjection(ss, { skipLock: true });
      try { provisionOverviewDashboard_(ss); } catch (err) {}
    }

    appendAuditLog_(ss, 'ADMIN', 'IMPORT_BATCH', 'OK', 'M=' + mode + ',S=' + studentsAdded + ',G+=' + gradesAdded + ',G~=' + gradesUpdated);
    invalidateStudentMeCache_();
    invalidateAdminOverviewCache_();
    result = {
      ok: true,
      studentsAdded: studentsAdded,
      addedStudentNumbers: addedStudentNumbers,
      gradesAdded: gradesAdded,
      gradesUpdated: gradesUpdated,
      scheduleAdded: scheduleAdded
    };
  } finally {
    if (lock) lock.releaseLock();
  }
  if (oldSigIdsToTrash.length) {
    trashDriveSignatureFiles_(oldSigIdsToTrash, 40);
  }
  return result;
}

/**
 * Lists Attendance Schedule rows (optionally filtered by section) for the Admin UI toggle panel.
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} ss
 * @param {{ section?: string }} payload
 * @returns {Object}
 */
function handleAdminListAttendance_(ss, payload) {
  const secFilter = String((payload && payload.section) || '').trim().toUpperCase();
  const sheet = ss ? ss.getSheetByName(SHOWCASE_CONFIG.SHEETS.ATTENDANCE_SCHEDULE) : null;
  if (!sheet || sheet.getLastRow() < 2) return { ok: true, rows: [] };
  const count = Math.min(sheet.getLastRow() - 1, SHOWCASE_CONFIG.MAX_BOUNDED_ROW * 5);
  const raw = sheet.getRange(2, 1, count, 8).getValues();
  const rows = [];
  raw.forEach(function (r, idx) {
    const sec = String(r[0] || '').trim();
    if (!sec) return;
    if (secFilter && sec.toUpperCase() !== secFilter) return;
    rows.push({
      rowIndex: idx + 2,
      section: sec,
      docType: String(r[1] || '').trim(),
      month: String(r[2] || '').trim(),
      week: String(r[3] || '').trim(),
      colIndex: String(r[4] || '').trim(),
      dateLabel: formatDateLabel_(r[5]),
      status: String(r[6] || 'ACTIVE').trim().toUpperCase(),
      reason: String(r[7] || '').trim()
    });
  });
  return { ok: true, rows: rows };
}

/**
 * Toggles a specific Attendance Schedule row between `ACTIVE` and `NO CLASS`.
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} ss
 * @param {{ rowIndex: number, status: string, reason?: string }} payload
 * @returns {Object}
 */
function handleAdminToggleAttendance_(ss, payload) {
  const rowIndex = parseInt(payload && payload.rowIndex, 10);
  const nextStatus = String((payload && payload.status) || '').trim().toUpperCase();
  if (!rowIndex || rowIndex < 2 || (nextStatus !== 'ACTIVE' && nextStatus !== 'NO CLASS')) {
    return { ok: false, error: 'Valid rowIndex and status (ACTIVE or NO CLASS) required.' };
  }
  const lock = typeof LockService !== 'undefined' ? LockService.getScriptLock() : null;
  if (lock) lock.waitLock(15000);
  try {
    const sheet = ss.getSheetByName(SHOWCASE_CONFIG.SHEETS.ATTENDANCE_SCHEDULE);
    if (!sheet || rowIndex > sheet.getLastRow()) {
      return { ok: false, error: 'Attendance row not found.' };
    }
    const reason = nextStatus === 'NO CLASS' ? String((payload && payload.reason) || 'No Class').trim() : '';
    const secVal = String((sheet.getRange(rowIndex, 1, 1, 1).getValues()[0] || [''])[0] || '').trim();
    sheet.getRange(rowIndex, 7, 1, 2).setValues([[nextStatus, safeCell_(reason)]]);
    invalidateSectionCatalogCache_(secVal || undefined);
    appendAuditLog_(ss, 'ADMIN', 'TOGGLE_ATTENDANCE', 'OK', 'Row=' + rowIndex + '->' + nextStatus);
    return { ok: true, rowIndex: rowIndex, status: nextStatus, reason: reason };
  } finally {
    if (lock) lock.releaseLock();
  }
}

/**
 * Read-only lookup of a student's account & signing status by Student Number or Code
 * so the instructor can inspect status before resetting an account.
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} ss
 * @param {{ query: string }} payload
 * @returns {Object}
 */
function handleAdminLookupStudent_(ss, payload) {
  const q = String((payload && payload.query) || '').trim();
  if (!q) return { ok: false, error: 'Enter a Student Number or Code to look up.' };
  const qNorm = normalizeStudentNumber_(q);
  const qUpper = q.toUpperCase();

  const sheet = ss ? ss.getSheetByName(SHOWCASE_CONFIG.SHEETS.STUDENT_REGISTRY) : null;
  if (!sheet || sheet.getLastRow() < 2) return { ok: false, error: 'Student Registry is empty.' };
  const count = Math.min(sheet.getLastRow() - 1, SHOWCASE_CONFIG.MAX_BOUNDED_ROW);
  const rows = sheet.getRange(2, 1, count, 8).getValues();
  for (let i = 0; i < rows.length; i++) {
    const sn = normalizeStudentNumber_(rows[i][0]);
    const alias = String(rows[i][1] || '').trim().toUpperCase();
    if (sn === qNorm || (alias && alias === qUpper)) {
      let approvedCells = 0;
      let stampedCells = 0;
      const appSheet = ss.getSheetByName(SHOWCASE_CONFIG.SHEETS.SIGNATURE_APPROVALS);
      if (appSheet && appSheet.getLastRow() >= 2) {
        const aCount = Math.min(appSheet.getLastRow() - 1, SHOWCASE_CONFIG.MAX_APPROVAL_ROWS);
        const aRows = appSheet.getRange(2, 1, aCount, 8).getValues();
        aRows.forEach(function (ar) {
          if (normalizeStudentNumber_(ar[2]) !== sn) return;
          const st = String(ar[7] || '').trim().toUpperCase();
          if (st === 'APPROVED') approvedCells++;
          else if (st === 'STAMPED') stampedCells++;
        });
      }
      const grades = [];
      const gradeSheet = ss.getSheetByName(SHOWCASE_CONFIG.SHEETS.GRADE_RECORDS);
      if (gradeSheet && gradeSheet.getLastRow() >= 2) {
        const gCount = Math.min(gradeSheet.getLastRow() - 1, SHOWCASE_CONFIG.MAX_BOUNDED_ROW);
        const gRows = gradeSheet.getRange(2, 1, gCount, 13).getValues();
        gRows.forEach(function (gr) {
          if (normalizeStudentNumber_(gr[0]) !== sn) return;
          let parsedBreakdown = null;
          const rawBd = String(gr[12] || '').trim();
          if (rawBd && (rawBd.charAt(0) === '{' || rawBd.charAt(0) === '[')) {
            try { parsedBreakdown = JSON.parse(rawBd); } catch (e) { parsedBreakdown = null; }
          }
          grades.push({
            section: String(gr[2] || '').trim(),
            courseCode: String(gr[3] || '').trim(),
            lecture: gr[4],
            laboratory: gr[5],
            midterm: gr[6],
            finals: gr[7],
            finalGrade: gr[8],
            transmuted: String(gr[9] === null || gr[9] === undefined ? '' : gr[9]).trim(),
            remarks: String(gr[10] || '').trim(),
            updatedAt: String(gr[11] || '').trim(),
            breakdown: parsedBreakdown
          });
        });
      }
      const studentObj = {
        aliasCode: String(rows[i][1] || ''),
        section: String(rows[i][2] || ''),
        maskedEmail: maskEmail_(rows[i][3]),
        status: String(rows[i][7] || 'UNCLAIMED'),
        hasSignature: String(rows[i][5] || '').trim() !== '',
        approvedCells: approvedCells,
        stampedCells: stampedCells
      };
      return Object.assign({ ok: true, found: true, student: studentObj, grades: grades }, studentObj);
    }
  }
  return { ok: false, error: 'No matching student found.' };
}

/**
 * Resets a student account (by Student Number or Alias Code) back to `UNCLAIMED`,
 * clearing `Email` and `PIN Hash` so the student can re-register while keeping grades intact.
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} ss
 * @param {{ query: string }} payload
 * @returns {Object}
 */
function handleAdminResetStudent_(ss, payload) {
  const q = String((payload && payload.query) || '').trim();
  if (!q) return { ok: false, error: 'Enter a Student Number or Code to reset.' };
  const qNorm = normalizeStudentNumber_(q);
  const qUpper = q.toUpperCase();

  const lock = typeof LockService !== 'undefined' ? LockService.getScriptLock() : null;
  if (lock) lock.waitLock(15000);
  try {
    const sheet = ss.getSheetByName(SHOWCASE_CONFIG.SHEETS.STUDENT_REGISTRY);
    if (!sheet || sheet.getLastRow() < 2) return { ok: false, error: 'Student Registry is empty.' };
    const count = Math.min(sheet.getLastRow() - 1, SHOWCASE_CONFIG.MAX_BOUNDED_ROW);
    const rows = sheet.getRange(2, 1, count, 8).getValues();
    for (let i = 0; i < rows.length; i++) {
      const sn = normalizeStudentNumber_(rows[i][0]);
      const alias = String(rows[i][1] || '').trim().toUpperCase();
      if (sn === qNorm || (alias && alias === qUpper)) {
        const rowIdx = i + 2;
        sheet.getRange(rowIdx, 4, 1, 2).setValues([['', '']]);
        sheet.getRange(rowIdx, 8, 1, 1).setValues([['UNCLAIMED']]);
        if (typeof CacheService !== 'undefined') {
          const c = CacheService.getScriptCache();
          c.remove('AUTH_FAIL:' + sn);
          c.remove('OTP_HASH:' + sn);
          c.remove('SIGNUP_OTP:' + sn);
        }
        if (typeof PropertiesService !== 'undefined') {
          try {
            const lockPropKey = 'SHOWCASE_LOCK_' + String(sn).replace(/[^A-Za-z0-9_]/g, '_').slice(0, 64);
            PropertiesService.getScriptProperties().deleteProperty(lockPropKey);
          } catch (e) {}
        }
        revokeStudentSessions_(sn, { skipLock: true });
        appendAuditLog_(ss, 'ADMIN', 'RESET_STUDENT', 'OK', 'Reset ' + (alias || 'STUDENT'));
        invalidateStudentMeCache_(sn);
        invalidateAdminOverviewCache_();
        return { ok: true, aliasCode: String(rows[i][1] || ''), section: String(rows[i][2] || '') };
      }
    }
    return { ok: false, error: 'No matching student found.' };
  } finally {
    if (lock) lock.releaseLock();
  }
}

/**
 * Returns APPROVED rows from `Signature Approvals` alongside base64 PNG bytes
 * for unique `Signature File ID`s (filterable by section and optionally paginated via sigOffset/sigLimit).
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} ss
 * @param {{ section?: string, sigOffset?: number, sigLimit?: number }} payload
 * @returns {Object}
 */
function handleAdminFetchStamps_(ss, payload) {
  const secFilter = String((payload && payload.section) || '').trim().toUpperCase();
  const all = buildApprovalsExportPayload_(ss);
  const approvals = secFilter
    ? all.filter(function (a) { return a.section.toUpperCase() === secFilter; })
    : all;

  const uniqueFids = [];
  const seenFid = {};
  approvals.forEach(function (a) {
    if (a.signatureFileId && !seenFid[a.signatureFileId]) {
      seenFid[a.signatureFileId] = true;
      uniqueFids.push(a.signatureFileId);
    }
  });

  const sigOffset = Math.max(0, parseInt(payload && payload.sigOffset, 10) || 0);
  const sigLimit = parseInt(payload && payload.sigLimit, 10) || 0;
  const targetFids = sigLimit > 0 ? uniqueFids.slice(sigOffset, sigOffset + sigLimit) : uniqueFids;

  const expectedFolderId = resolveSignatureFolderId_(ss);
  const signaturesByFileId = {};
  const missingFileIds = [];
  targetFids.forEach(function (fid) {
    try {
      if (typeof DriveApp !== 'undefined' && typeof DriveApp.getFileById === 'function') {
        const sigFile = DriveApp.getFileById(fid);
        if (!verifySignatureDriveFile_(sigFile, expectedFolderId)) {
          missingFileIds.push(fid);
          return;
        }
        const bytes = sigFile.getBlob().getBytes();
        signaturesByFileId[fid] = Utilities.base64Encode(bytes);
      }
    } catch (err) {
      missingFileIds.push(fid);
    }
  });

  const nextSigOffset = sigOffset + targetFids.length;
  const hasMoreFiles = sigLimit > 0 && nextSigOffset < uniqueFids.length;
  return {
    ok: true,
    approvals: sigOffset === 0 ? approvals : [],
    signaturesByFileId: signaturesByFileId,
    missingFileIds: missingFileIds,
    totalUniqueFiles: uniqueFids.length,
    hasMoreFiles: hasMoreFiles,
    nextSigOffset: nextSigOffset
  };
}

/**
 * Marks a list of Approval IDs as `STAMPED` with timestamp in `Signature Approvals`.
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} ss
 * @param {{ approvalIds: string[] }} payload
 * @returns {{ ok: boolean, markedCount: number }}
 */
function handleAdminMarkStamped_(ss, payload) {
  const ids = payload && Array.isArray(payload.approvalIds) ? payload.approvalIds : [];
  if (!ids.length) return { ok: true, markedCount: 0 };
  const idSet = {};
  ids.forEach(function (id) { idSet[String(id || '').trim()] = true; });

  const lock = typeof LockService !== 'undefined' ? LockService.getScriptLock() : null;
  if (lock) lock.waitLock(15000);
  try {
    const sheet = ss.getSheetByName(SHOWCASE_CONFIG.SHEETS.SIGNATURE_APPROVALS);
    if (!sheet || sheet.getLastRow() < 2) return { ok: true, markedCount: 0 };
    const count = Math.min(sheet.getLastRow() - 1, SHOWCASE_CONFIG.MAX_APPROVAL_ROWS);
    const rows = sheet.getRange(2, 1, count, 9).getValues();
    const nowIso = isoNow_();
    let markedCount = 0;

    const statusCols = rows.map(function (r) {
      if (idSet[String(r[0] || '').trim()]) {
        markedCount++;
        return ['STAMPED', nowIso];
      }
      return [r[7], r[8]];
    });

    if (markedCount > 0) {
      sheet.getRange(2, 8, count, 2).setValues(statusCols);
      appendAuditLog_(ss, 'ADMIN', 'MARK_STAMPED', 'OK', 'Count=' + markedCount);
      invalidateStudentMeCache_();
      invalidateAdminOverviewCache_();
    }
    return { ok: true, markedCount: markedCount };
  } finally {
    if (lock) lock.releaseLock();
  }
}

/**
 * Archives current term summary metrics into `Archive Summary` and clears
 * operational tabs for a clean new semester rollover.
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} ss
 * @param {{ confirmTerm: string, newTermLabel?: string }} payload
 * @returns {Object}
 */
function handleAdminArchiveAndReset_(ss, payload) {
  const settings = loadShowcaseSettings_(ss);
  const confirmTerm = String((payload && payload.confirmTerm) || '').trim();
  if (!confirmTerm || confirmTerm !== settings.termLabel) {
    return { ok: false, error: 'Confirmation term does not match active term (' + settings.termLabel + ').' };
  }

  let oldSigIds = [];
  let backupMeta = null;
  if (!(payload && payload.skipBackup === true) && typeof backupWorkbookToDrive_ === 'function') {
    backupMeta = backupWorkbookToDrive_(ss, settings, settings.termLabel);
    if (!backupMeta.ok) {
      appendAuditLog_(ss, 'ADMIN', 'ARCHIVE_AND_RESET', 'FAIL', 'Pre-rollover backup failed');
      return { ok: false, error: backupMeta.error || 'Pre-rollover workbook backup failed. Rollover aborted.' };
    }
  }
  const lock = typeof LockService !== 'undefined' ? LockService.getScriptLock() : null;
  if (lock) lock.waitLock(20000);
  let resObj;
  try {
    const overview = getAdminOverviewData_(ss);
    const archSheet = ensureSheetWithHeaders_(ss, SHOWCASE_CONFIG.SHEETS.ARCHIVE_SUMMARY, SHOWCASE_CONFIG.HEADERS.ARCHIVE_SUMMARY);
    archSheet.appendRow([
      isoNow_(),
      safeCell_(settings.termLabel),
      overview.totals.totalStudents,
      overview.totals.activatedStudents,
      overview.totals.approvedCells,
      overview.totals.stampedCells
    ]);

    const regSh = ss.getSheetByName(SHOWCASE_CONFIG.SHEETS.STUDENT_REGISTRY);
    if (regSh && regSh.getLastRow() >= 2) {
      const rCount = Math.min(regSh.getLastRow() - 1, SHOWCASE_CONFIG.MAX_BOUNDED_ROW);
      const clearedSns = [];
      regSh.getRange(2, 1, rCount, 6).getValues().forEach(function (r) {
        const snOld = normalizeStudentNumber_(r[0]);
        if (snOld) clearedSns.push(snOld);
        if (r[5]) oldSigIds.push(String(r[5]).trim());
      });
      if (clearedSns.length && typeof revokeStudentSessionsBatch_ === 'function') {
        revokeStudentSessionsBatch_(clearedSns, { skipLock: true });
      }
    }

    const tabsToClear = [
      [SHOWCASE_CONFIG.SHEETS.STUDENT_REGISTRY, 9],
      [SHOWCASE_CONFIG.SHEETS.GRADE_RECORDS, 13],
      [SHOWCASE_CONFIG.SHEETS.PUBLIC_SHOWCASE, 6],
      [SHOWCASE_CONFIG.SHEETS.ATTENDANCE_SCHEDULE, 8],
      [SHOWCASE_CONFIG.SHEETS.SIGNATURE_APPROVALS, 9]
    ];
    tabsToClear.forEach(function (pair) {
      const sh = ss.getSheetByName(pair[0]);
      if (sh && sh.getLastRow() >= 2) {
        sh.getRange(2, 1, sh.getLastRow() - 1, pair[1]).clearContent();
      }
    });

    // Auto-close prior-term NEW Grade Inquiries so rolled-over inquiries don't stay orphaned as unread
    const fbRollSh = ss.getSheetByName(SHOWCASE_CONFIG.SHEETS.FEEDBACK);
    if (fbRollSh && fbRollSh.getLastRow() >= 2) {
      const fbCount = Math.min(fbRollSh.getLastRow() - 1, SHOWCASE_CONFIG.MAX_BOUNDED_ROW);
      const fbCats = fbRollSh.getRange(2, 2, fbCount, 1).getValues();
      const fbStats = fbRollSh.getRange(2, 7, fbCount, 1).getValues();
      let closedInq = 0;
      const nextFbStats = fbStats.map(function (r, idx) {
        const isInq = String(fbCats[idx][0] || '').trim().toLowerCase() === 'grade inquiry';
        const st = String(r[0] || '').trim().toUpperCase();
        if (isInq && st === 'NEW') {
          closedInq++;
          return ['DONE'];
        }
        return [r[0]];
      });
      if (closedInq > 0) {
        fbRollSh.getRange(2, 7, fbCount, 1).setValues(nextFbStats);
      }
    }

    const newTerm = String((payload && payload.newTermLabel) || '').trim();
    if (newTerm) {
      const setSheet = ss.getSheetByName(SHOWCASE_CONFIG.SHEETS.SETTINGS);
      if (setSheet && setSheet.getLastRow() >= 2) {
        const sRows = setSheet.getRange(2, 1, Math.min(setSheet.getLastRow() - 1, 100), 2).getValues();
        for (let i = 0; i < sRows.length; i++) {
          if (String(sRows[i][0] || '').trim() === 'termLabel') {
            setSheet.getRange(i + 2, 2, 1, 1).setValues([[safeCell_(newTerm)]]);
            break;
          }
        }
      }
    }

    if (typeof provisionOverviewDashboard_ === 'function') {
      try { provisionOverviewDashboard_(ss); } catch (e) {}
    }

    invalidatePublicShowcaseCache_();
    invalidateSectionCatalogCache_();
    appendAuditLog_(ss, 'ADMIN', 'ARCHIVE_AND_RESET', 'OK', 'Archived ' + settings.termLabel);
    resObj = {
      ok: true,
      archivedTerm: settings.termLabel,
      newTermLabel: newTerm || settings.termLabel,
      backupFileId: backupMeta && backupMeta.backupFileId ? backupMeta.backupFileId : '',
      backupFileName: backupMeta && backupMeta.backupFileName ? backupMeta.backupFileName : '',
      backupUrl: backupMeta && backupMeta.backupUrl ? backupMeta.backupUrl : ''
    };
  } finally {
    if (lock) lock.releaseLock();
  }
  if (oldSigIds.length) {
    trashDriveSignatureFiles_(oldSigIds, 40);
  }
  return resObj;
}

/**
 * Lists student inquiries and feedback from the `Feedback` tab (newest first)
 * with pagination and category/status filtering.
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} ss
 * @param {{ offset?: number, limit?: number, category?: string, status?: string }=} payload
 * @returns {Object}
 */
function handleAdminListFeedback_(ss, payload) {
  const opts = payload || {};
  const offset = Math.max(0, parseInt(opts.offset, 10) || 0);
  const rawLimit = parseInt(opts.limit, 10);
  const limit = (!isNaN(rawLimit) && rawLimit > 0) ? Math.min(50, rawLimit) : 50;
  const catFilter = String(opts.category || 'ALL').trim().toUpperCase();
  const statusFilter = String(opts.status || 'ALL').trim().toUpperCase();

  const sheet = ss.getSheetByName(SHOWCASE_CONFIG.SHEETS.FEEDBACK);
  if (!sheet || sheet.getLastRow() < 2) {
    return {
      ok: true,
      items: [],
      totalCount: 0,
      filteredCount: 0,
      offset: offset,
      limit: limit,
      hasMore: false,
      unreadCount: 0,
      inquiryUnreadCount: 0,
      feedbackUnreadCount: 0
    };
  }
  const lastRow = sheet.getLastRow();
  const totalData = lastRow - 1;
  const fetchCount = Math.min(totalData, SHOWCASE_CONFIG.MAX_BOUNDED_ROW);
  const startRow = Math.max(2, lastRow - fetchCount + 1);
  const rows = sheet.getRange(startRow, 1, fetchCount, 7).getValues();
  const allItems = [];
  let unreadCount = 0;
  let inquiryUnreadCount = 0;
  let feedbackUnreadCount = 0;

  // Build aliasCode -> hasEmail lookup from Student Registry (1 batch read) so canReply is accurate
  const hasEmailByAlias = {};
  const regSheet = ss.getSheetByName(SHOWCASE_CONFIG.SHEETS.STUDENT_REGISTRY);
  if (regSheet && regSheet.getLastRow() >= 2) {
    const regCount = Math.min(regSheet.getLastRow() - 1, SHOWCASE_CONFIG.MAX_BOUNDED_ROW);
    const regRows = regSheet.getRange(2, 2, regCount, 3).getValues();
    for (let j = 0; j < regRows.length; j++) {
      const al = String(regRows[j][0] || '').trim().toUpperCase();
      const em = String(regRows[j][2] || '').trim();
      if (al && em) hasEmailByAlias[al] = true;
    }
  }

  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const msg = String(r[3] || '').trim();
    if (!msg) continue;
    const category = String(r[1] || 'Other').trim();
    const isInquiry = category.toLowerCase() === 'grade inquiry';
    const status = String(r[6] || 'NEW').trim().toUpperCase();
    const senderCode = String(r[4] || 'Anonymous').trim();
    if (status === 'NEW') {
      unreadCount++;
      if (isInquiry) inquiryUnreadCount++;
      else feedbackUnreadCount++;
    }
    const isIdent = Boolean(senderCode && senderCode.toLowerCase() !== 'anonymous');
    allItems.push({
      rowIndex: startRow + i,
      timestamp: String(r[0] || ''),
      category: category,
      isInquiry: isInquiry,
      rating: (r[2] === '' || r[2] === null || r[2] === undefined) ? null : (Number(r[2]) || 0),
      message: msg,
      senderCode: senderCode,
      section: String(r[5] || ''),
      status: status,
      canReply: Boolean(isIdent && hasEmailByAlias[senderCode.toUpperCase()])
    });
  }
  allItems.reverse();

  const filtered = allItems.filter(function (it) {
    if (catFilter === 'INQUIRY' && !it.isInquiry) return false;
    if (catFilter === 'FEEDBACK' && it.isInquiry) return false;
    if (statusFilter !== 'ALL' && it.status !== statusFilter) return false;
    return true;
  });

  const pageItems = filtered.slice(offset, offset + limit);
  return {
    ok: true,
    items: pageItems,
    totalCount: allItems.length,
    filteredCount: filtered.length,
    offset: offset,
    limit: limit,
    hasMore: (offset + pageItems.length) < filtered.length,
    unreadCount: unreadCount,
    inquiryUnreadCount: inquiryUnreadCount,
    feedbackUnreadCount: feedbackUnreadCount
  };
}

/**
 * Updates the triage status (`NEW`, `REVIEWED`, or `DONE`) of a Feedback row.
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} ss
 * @param {{ rowIndex: number, status: string }} payload
 * @returns {{ ok: boolean, rowIndex?: number, status?: string, error?: string }}
 */
function handleAdminUpdateFeedbackStatus_(ss, payload) {
  const rowIndex = parseInt(payload && payload.rowIndex, 10);
  const nextStatus = String((payload && payload.status) || '').trim().toUpperCase();
  if (!rowIndex || rowIndex < 2) {
    return { ok: false, error: 'Valid feedback row index is required.' };
  }
  if (['NEW', 'REVIEWED', 'DONE'].indexOf(nextStatus) < 0) {
    return { ok: false, error: 'Status must be NEW, REVIEWED, or DONE.' };
  }

  const lock = typeof LockService !== 'undefined' ? LockService.getScriptLock() : null;
  if (lock) lock.waitLock(15000);
  try {
    const sheet = ss.getSheetByName(SHOWCASE_CONFIG.SHEETS.FEEDBACK);
    if (!sheet || rowIndex > sheet.getLastRow()) {
      return { ok: false, error: 'Feedback row not found.' };
    }
    sheet.getRange(rowIndex, 7, 1, 1).setValues([[safeCell_(nextStatus)]]);
    appendAuditLog_(ss, 'ADMIN', 'UPDATE_FEEDBACK', 'OK', 'Row ' + rowIndex + ' -> ' + nextStatus);
    invalidateAdminOverviewCache_();
    return { ok: true, rowIndex: rowIndex, status: nextStatus };
  } finally {
    if (lock) lock.releaseLock();
  }
}

/**
 * Bulk-marks `NEW` Feedback rows as `REVIEWED`, optionally scoped by category
 * (`ALL`, `INQUIRY`, or `FEEDBACK`) so general suggestions never sweep unread inquiries.
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} ss
 * @param {{ category?: string }=} payload
 * @returns {{ ok: boolean, updatedCount: number }}
 */
function handleAdminBulkReviewFeedback_(ss, payload) {
  const catScope = String((payload && payload.category) || 'ALL').trim().toUpperCase();
  const lock = typeof LockService !== 'undefined' ? LockService.getScriptLock() : null;
  if (lock) lock.waitLock(15000);
  try {
    const sheet = ss.getSheetByName(SHOWCASE_CONFIG.SHEETS.FEEDBACK);
    if (!sheet || sheet.getLastRow() < 2) return { ok: true, updatedCount: 0 };
    const count = Math.min(sheet.getLastRow() - 1, SHOWCASE_CONFIG.MAX_BOUNDED_ROW);
    const catVals = sheet.getRange(2, 2, count, 1).getValues();
    const colVals = sheet.getRange(2, 7, count, 1).getValues();
    let updatedCount = 0;
    const nextVals = colVals.map(function (r, idx) {
      const st = String(r[0] || '').trim().toUpperCase();
      const isInq = String(catVals[idx][0] || '').trim().toLowerCase() === 'grade inquiry';
      const matchesScope = catScope === 'ALL' || (catScope === 'INQUIRY' && isInq) || (catScope === 'FEEDBACK' && !isInq);
      if (st === 'NEW' && matchesScope) {
        updatedCount++;
        return ['REVIEWED'];
      }
      return [r[0]];
    });
    if (updatedCount > 0) {
      sheet.getRange(2, 7, count, 1).setValues(nextVals);
      appendAuditLog_(ss, 'ADMIN', 'BULK_REVIEW_FEEDBACK', 'OK', 'Scope=' + catScope + ' Count=' + updatedCount);
      invalidateAdminOverviewCache_();
    }
    return { ok: true, updatedCount: updatedCount };
  } finally {
    if (lock) lock.releaseLock();
  }
}

/**
 * Sends an instructor's direct reply to a non-anonymous Feedback or Grade Inquiry
 * by resolving the student's registered email server-side via `aliasCode` (zero PII in Feedback sheet).
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} ss
 * @param {{ rowIndex: number, replyMessage: string, markDone?: boolean }} payload
 * @returns {{ ok: boolean, rowIndex?: number, status?: string, message?: string, error?: string }}
 */
function handleAdminReplyFeedback_(ss, payload) {
  const rowIndex = parseInt(payload && payload.rowIndex, 10);
  const replyMsg = String((payload && payload.replyMessage) || '').trim();
  const markDone = (payload && payload.markDone === false) ? false : true;
  if (!rowIndex || rowIndex < 2) {
    return { ok: false, error: 'Valid feedback row index is required.' };
  }
  if (replyMsg.length < 5) {
    return { ok: false, error: 'Please write at least 5 characters for your reply.' };
  }
  if (replyMsg.length > 2000) {
    return { ok: false, error: 'Reply must be 2,000 characters or fewer.' };
  }

  const fbSheet = ss.getSheetByName(SHOWCASE_CONFIG.SHEETS.FEEDBACK);
  if (!fbSheet || rowIndex > fbSheet.getLastRow()) {
    return { ok: false, error: 'Feedback row not found.' };
  }
  const fbRow = fbSheet.getRange(rowIndex, 1, 1, 7).getValues()[0];
  const category = String(fbRow[1] || 'Grade Inquiry').trim();
  const origMsg = String(fbRow[3] || '').trim();
  const senderCode = String(fbRow[4] || '').trim();
  if (!senderCode || senderCode.toLowerCase() === 'anonymous') {
    return { ok: false, error: 'Cannot reply to an anonymous submission (no student account linked).' };
  }

  // Resolve student email server-side from Student Registry by Alias Code (Col 2)
  const regSheet = ss.getSheetByName(SHOWCASE_CONFIG.SHEETS.STUDENT_REGISTRY);
  let studentEmail = '';
  if (regSheet && regSheet.getLastRow() >= 2) {
    const regCount = Math.min(regSheet.getLastRow() - 1, SHOWCASE_CONFIG.MAX_BOUNDED_ROW);
    const regRows = regSheet.getRange(2, 2, regCount, 3).getValues();
    for (let i = 0; i < regRows.length; i++) {
      if (String(regRows[i][0] || '').trim().toUpperCase() === senderCode.toUpperCase()) {
        studentEmail = String(regRows[i][2] || '').trim();
        break;
      }
    }
  }
  if (!studentEmail) {
    return { ok: false, error: 'No registered email found for ' + senderCode + '.' };
  }

  const settings = loadShowcaseSettings_(ss);
  const portalName = (settings && settings.courseTitle) || 'CvSU Grade Consultation Portal';
  const subjMatch = origMsg.match(/^\[([^|\]]+)/);
  const contextLabel = subjMatch ? subjMatch[1].trim() : category;

  if (typeof MailApp === 'undefined' || typeof MailApp.sendEmail !== 'function') {
    return { ok: false, error: 'Email service is unavailable.' };
  }
  try {
    MailApp.sendEmail({
      to: studentEmail,
      name: portalName,
      subject: 'Re: ' + portalName + ' - ' + contextLabel + ' (' + senderCode + ')',
      body: replyMsg + '\n\n---\nIn reply to your ' + category + ' (' + senderCode + '):\n' + origMsg.slice(0, 400)
    });
  } catch (mailErr) {
    return { ok: false, error: 'Unable to send reply email right now (daily email quota may be reached).' };
  }

  const nextStatus = markDone ? 'DONE' : 'REVIEWED';
  const lock = typeof LockService !== 'undefined' ? LockService.getScriptLock() : null;
  if (lock) lock.waitLock(15000);
  try {
    fbSheet.getRange(rowIndex, 7, 1, 1).setValues([[safeCell_(nextStatus)]]);
    appendAuditLog_(ss, 'ADMIN', 'REPLY_FEEDBACK', 'OK', 'Row ' + rowIndex + ' (' + senderCode + ') -> ' + nextStatus);
    invalidateAdminOverviewCache_();
  } finally {
    if (lock) lock.releaseLock();
  }

  return {
    ok: true,
    rowIndex: rowIndex,
    status: nextStatus,
    message: 'Reply sent to ' + senderCode + ' and marked ' + nextStatus + '.'
  };
}

/**
 * Bulk-toggles multiple Attendance Schedule rows to `ACTIVE` or `NO CLASS`.
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} ss
 * @param {{ rowIndices: number[], status: string, reason?: string }} payload
 * @returns {{ ok: boolean, updatedCount?: number, error?: string }}
 */
function handleAdminBulkToggleAttendance_(ss, payload) {
  const rawIds = payload && Array.isArray(payload.rowIndices) ? payload.rowIndices : [];
  const nextStatus = String((payload && payload.status) || '').trim().toUpperCase();
  if (!rawIds.length || (nextStatus !== 'ACTIVE' && nextStatus !== 'NO CLASS')) {
    return { ok: false, error: 'Row indices and status (ACTIVE or NO CLASS) are required.' };
  }
  const reason = nextStatus === 'NO CLASS' ? String((payload && payload.reason) || 'No Class').trim() : '';
  const lock = typeof LockService !== 'undefined' ? LockService.getScriptLock() : null;
  if (lock) lock.waitLock(15000);
  try {
    const sheet = ss.getSheetByName(SHOWCASE_CONFIG.SHEETS.ATTENDANCE_SCHEDULE);
    if (!sheet || sheet.getLastRow() < 2) return { ok: false, error: 'Attendance Schedule is empty.' };
    const count = Math.min(sheet.getLastRow() - 1, SHOWCASE_CONFIG.MAX_BOUNDED_ROW * 5);
    const cur = sheet.getRange(2, 7, count, 2).getValues();
    const idSet = {};
    rawIds.forEach(function (n) {
      const idx = parseInt(n, 10);
      if (idx >= 2 && idx <= count + 1) idSet[idx - 2] = true;
    });
    let updatedCount = 0;
    const next = cur.map(function (r, idx) {
      if (idSet[idx]) {
        updatedCount++;
        return [nextStatus, safeCell_(reason)];
      }
      return [
        typeof r[0] === 'string' ? safeCell_(r[0]) : r[0],
        typeof r[1] === 'string' ? safeCell_(r[1]) : r[1]
      ];
    });
    if (updatedCount > 0) {
      sheet.getRange(2, 7, count, 2).setValues(next);
      invalidateSectionCatalogCache_();
      appendAuditLog_(ss, 'ADMIN', 'BULK_TOGGLE_ATTENDANCE', 'OK', 'Count=' + updatedCount + '->' + nextStatus);
    }
    return { ok: true, updatedCount: updatedCount, status: nextStatus, reason: reason };
  } finally {
    if (lock) lock.releaseLock();
  }
}

/**
 * Returns editable portal settings for the Web Admin Settings editor.
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} ss
 * @returns {{ ok: boolean, settings: Object }}
 */
function handleAdminGetSettings_(ss) {
  const s = loadShowcaseSettings_(ss);
  return {
    ok: true,
    settings: {
      courseTitle: s.courseTitle,
      termLabel: s.termLabel,
      eventTheme: s.eventTheme,
      publicBoardMode: s.publicBoardMode,
      requireSignatureBeforeGrades: s.requireSignatureBeforeGrades,
      publishEnabled: s.publishEnabled,
      allowedEmailDomain: s.allowedEmailDomain,
      requireEmailOtpOnSignup: s.requireEmailOtpOnSignup,
      feedbackAccessMode: s.feedbackAccessMode || 'public',
      adminEmail: s.adminEmail,
      portalNotice: s.portalNotice || '',
      portalVerifyCode: s.portalVerifyCode || ''
    }
  };
}

/**
 * Updates allowlisted portal settings from the Web Admin Console.
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} ss
 * @param {{ settings: Object }} payload
 * @returns {{ ok: boolean, settings?: Object, error?: string }}
 */
function handleAdminUpdateSettings_(ss, payload) {
  const incoming = (payload && payload.settings && typeof payload.settings === 'object') ? payload.settings : {};
  const validThemes = ['auto', 'christmas', 'newyear', 'valentines', 'graduation', 'halloween', 'none'];
  const validModes = ['private', 'aggregatesOnly', 'fullAnonymized'];

  const updates = {};
  if (incoming.courseTitle !== undefined) {
    const t = String(incoming.courseTitle).trim().slice(0, 100);
    if (!t) return { ok: false, error: 'Course title cannot be blank.' };
    updates.courseTitle = t;
  }
  if (incoming.termLabel !== undefined) {
    const term = String(incoming.termLabel).trim().slice(0, 60);
    if (!term) return { ok: false, error: 'Term label cannot be blank.' };
    updates.termLabel = term;
  }
  if (incoming.eventTheme !== undefined) {
    const th = String(incoming.eventTheme).trim().toLowerCase();
    if (validThemes.indexOf(th) < 0) return { ok: false, error: 'Invalid seasonal theme.' };
    updates.eventTheme = th;
  }
  if (incoming.publicBoardMode !== undefined) {
    const m = String(incoming.publicBoardMode).trim();
    if (validModes.indexOf(m) < 0) return { ok: false, error: 'Invalid public board mode.' };
    updates.publicBoardMode = m;
  }
  if (incoming.requireSignatureBeforeGrades !== undefined) {
    updates.requireSignatureBeforeGrades = (incoming.requireSignatureBeforeGrades === true || String(incoming.requireSignatureBeforeGrades).toUpperCase() === 'TRUE') ? 'TRUE' : 'FALSE';
  }
  if (incoming.publishEnabled !== undefined) {
    updates.publishEnabled = (incoming.publishEnabled === true || String(incoming.publishEnabled).toUpperCase() === 'TRUE') ? 'TRUE' : 'FALSE';
  }
  if (incoming.requireEmailOtpOnSignup !== undefined) {
    updates.requireEmailOtpOnSignup = (incoming.requireEmailOtpOnSignup === true || String(incoming.requireEmailOtpOnSignup).toUpperCase() === 'TRUE') ? 'TRUE' : 'FALSE';
  }
  if (incoming.feedbackAccessMode !== undefined) {
    const fm = String(incoming.feedbackAccessMode || '').trim().toLowerCase();
    if (fm !== 'public' && fm !== 'authenticated') {
      return { ok: false, error: 'Invalid feedback access mode.' };
    }
    updates.feedbackAccessMode = fm;
  }
  if (incoming.allowedEmailDomain !== undefined) {
    updates.allowedEmailDomain = String(incoming.allowedEmailDomain || '').trim().toLowerCase().replace(/^@/, '').slice(0, 80);
  }
  if (incoming.adminEmail !== undefined) {
    const ae = String(incoming.adminEmail || '').trim();
    if (ae && !/^[^\s@?&#]+@[^\s@?&#]+\.[^\s@?&#]{2,}$/.test(ae)) {
      return { ok: false, error: 'Invalid instructor email address.' };
    }
    updates.adminEmail = ae;
  }
  if (incoming.portalNotice !== undefined) {
    updates.portalNotice = String(incoming.portalNotice || '').trim().slice(0, 240);
  }
  if (incoming.portalVerifyCode !== undefined) {
    updates.portalVerifyCode = String(incoming.portalVerifyCode || '').trim().replace(/^['=+\-@\t\r]+/, '').trim().slice(0, 24);
  }

  const keysToSave = Object.keys(updates);
  if (!keysToSave.length) {
    return { ok: false, error: 'No valid settings provided.' };
  }

  const lock = typeof LockService !== 'undefined' ? LockService.getScriptLock() : null;
  if (lock) lock.waitLock(15000);
  try {
    const sheet = ensureSheetWithHeaders_(ss, SHOWCASE_CONFIG.SHEETS.SETTINGS, SHOWCASE_CONFIG.HEADERS.SETTINGS);
    const count = sheet.getLastRow() >= 2 ? Math.min(sheet.getLastRow() - 1, 100) : 0;
    const rows = count > 0 ? sheet.getRange(2, 1, count, 2).getValues() : [];
    const seen = {};
    let dirty = false;
    rows.forEach(function (r) {
      const k = String(r[0] || '').trim();
      if (k in updates) {
        r[1] = safeCell_(updates[k]);
        seen[k] = true;
        dirty = true;
      }
    });
    if (dirty && rows.length > 0) {
      sheet.getRange(2, 1, rows.length, 2).setValues(rows);
    }
    const toAppend = [];
    keysToSave.forEach(function (k) {
      if (!seen[k]) toAppend.push([k, safeCell_(updates[k]), 'Updated via Web Admin']);
    });
    if (toAppend.length > 0) {
      sheet.getRange(Math.max(2, sheet.getLastRow() + 1), 1, toAppend.length, 3).setValues(toAppend);
    }
    invalidatePublicShowcaseCache_();
    appendAuditLog_(ss, 'ADMIN', 'UPDATE_SETTINGS', 'OK', keysToSave.join(','), { skipLock: true });
    return Object.assign({ updated: keysToSave.length }, handleAdminGetSettings_(ss));
  } finally {
    if (lock) lock.releaseLock();
  }
}

/**
 * Rotates the Instructor Admin passcode from the Web Admin Console and revokes older tokens.
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} ss
 * @param {{ currentPasscode: string, newPasscode: string }} payload
 * @returns {{ ok: boolean, token?: string, exp?: number, message?: string, error?: string }}
 */
function handleAdminChangePasscode_(ss, payload) {
  const cur = String((payload && payload.currentPasscode) || '').trim();
  const next = String((payload && payload.newPasscode) || '').trim();
  if (!cur || next.length < 12) {
    return { ok: false, error: 'Current passcode and a new passcode (at least 12 characters) are required.' };
  }
  const settings = loadShowcaseSettings_(ss);
  if (getLockoutState_('ADMIN_PASSCHANGE', settings).locked) {
    return { ok: false, error: 'Passcode rotation temporarily locked due to failed attempts.' };
  }
  if (!verifyAdminPasscode_(cur)) {
    recordAuthAttempt_('ADMIN_PASSCHANGE', false, settings);
    appendAuditLog_(ss, 'ADMIN', 'CHANGE_ADMIN_PASSCODE', 'DENIED', 'Wrong current passcode');
    return { ok: false, error: 'Current passcode is incorrect.' };
  }
  if (!setAdminPasscode_(next)) {
    return { ok: false, error: 'New passcode must be at least 12 characters.' };
  }
  recordAuthAttempt_('ADMIN_PASSCHANGE', true, settings);
  revokeAdminSessions_();
  const token = issueAdminSessionToken_(settings.adminSessionTtlMinutes);
  const exp = Date.now() + Math.max(10, Number(settings.adminSessionTtlMinutes) || 60) * 60 * 1000;
  appendAuditLog_(ss, 'ADMIN', 'CHANGE_ADMIN_PASSCODE', 'OK', 'Passcode rotated');
  return { ok: true, token: token, exp: exp, message: 'Admin passcode updated.' };
}

/**
 * Returns a PII-free per-student roster for a specific section (codes, masked email,
 * status, signature state, approved/stamped counts, and transmuted grade).
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} ss
 * @param {{ section?: string }} payload
 * @returns {{ ok: boolean, section: string, students: Array<Object> }}
 */
function handleAdminListSectionStudents_(ss, payload) {
  const secFilter = String((payload && payload.section) || '').trim().toUpperCase();
  const regSheet = ss ? ss.getSheetByName(SHOWCASE_CONFIG.SHEETS.STUDENT_REGISTRY) : null;
  if (!regSheet || regSheet.getLastRow() < 2) {
    return { ok: true, section: secFilter || 'ALL', students: [] };
  }

  const appCounts = {};
  const appSheet = ss.getSheetByName(SHOWCASE_CONFIG.SHEETS.SIGNATURE_APPROVALS);
  if (appSheet && appSheet.getLastRow() >= 2) {
    const aCount = Math.min(appSheet.getLastRow() - 1, SHOWCASE_CONFIG.MAX_APPROVAL_ROWS);
    const aRows = appSheet.getRange(2, 1, aCount, 8).getValues();
    aRows.forEach(function (ar) {
      const sn = normalizeStudentNumber_(ar[2]);
      if (!sn) return;
      if (!appCounts[sn]) appCounts[sn] = { approved: 0, stamped: 0 };
      const st = String(ar[7] || '').trim().toUpperCase();
      if (st === 'APPROVED') appCounts[sn].approved++;
      else if (st === 'STAMPED') appCounts[sn].stamped++;
    });
  }

  const gradeBySn = {};
  const gradeSheet = ss.getSheetByName(SHOWCASE_CONFIG.SHEETS.GRADE_RECORDS);
  if (gradeSheet && gradeSheet.getLastRow() >= 2) {
    const gCount = Math.min(gradeSheet.getLastRow() - 1, SHOWCASE_CONFIG.MAX_BOUNDED_ROW);
    const gRows = gradeSheet.getRange(2, 1, gCount, 11).getValues();
    gRows.forEach(function (gr) {
      const sn = normalizeStudentNumber_(gr[0]);
      if (sn && !gradeBySn[sn]) {
        gradeBySn[sn] = {
          transmuted: String(gr[9] === null || gr[9] === undefined ? '' : gr[9]).trim(),
          remarks: String(gr[10] || '').trim()
        };
      }
    });
  }

  const count = Math.min(regSheet.getLastRow() - 1, SHOWCASE_CONFIG.MAX_BOUNDED_ROW);
  const rows = regSheet.getRange(2, 1, count, 8).getValues();
  const students = [];
  rows.forEach(function (r) {
    const sn = normalizeStudentNumber_(r[0]);
    if (!sn) return;
    const sec = String(r[2] || '').trim();
    if (secFilter && sec.toUpperCase() !== secFilter) return;
    const counts = appCounts[sn] || { approved: 0, stamped: 0 };
    const gr = gradeBySn[sn] || { transmuted: '', remarks: '' };
    students.push({
      aliasCode: String(r[1] || '').trim(),
      section: sec,
      maskedEmail: maskEmail_(r[3]),
      status: String(r[7] || 'UNCLAIMED').trim().toUpperCase(),
      hasSignature: String(r[5] || '').trim() !== '',
      approvedCells: counts.approved,
      stampedCells: counts.stamped,
      transmuted: gr.transmuted,
      remarks: gr.remarks
    });
  });

  return { ok: true, section: secFilter || 'ALL', students: students };
}

/**
 * Returns the latest 100 entries from the `Audit Log` sheet (newest first).
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} ss
 * @param {{ actionFilter?: string, statusFilter?: string }} payload
 * @returns {{ ok: boolean, entries: Array<Object> }}
 */
function handleAdminListAuditLog_(ss, payload) {
  const sheet = ss ? ss.getSheetByName(SHOWCASE_CONFIG.SHEETS.AUDIT_LOG) : null;
  if (!sheet || sheet.getLastRow() < 2) return { ok: true, entries: [], total: 0, hasMore: false };
  const lastRow = sheet.getLastRow();
  const totalData = lastRow - 1;
  const fetchCount = Math.min(totalData, 1000);
  const startRow = Math.max(2, lastRow - fetchCount + 1);
  const rows = sheet.getRange(startRow, 1, fetchCount, 5).getValues();

  const actF = String((payload && payload.actionFilter) || '').trim().toUpperCase();
  const stF = String((payload && payload.statusFilter) || '').trim().toUpperCase();
  const limit = Math.max(10, Math.min(parseInt(payload && payload.limit, 10) || 100, 500));
  const offset = Math.max(0, parseInt(payload && payload.offset, 10) || 0);
  const matched = [];
  for (let i = rows.length - 1; i >= 0; i--) {
    const r = rows[i];
    const action = String(r[2] || '').trim();
    const status = String(r[3] || '').trim();
    if (actF && action.toUpperCase().indexOf(actF) < 0) continue;
    if (stF && status.toUpperCase() !== stF) continue;
    matched.push({
      timestamp: String(r[0] || ''),
      actor: String(r[1] || ''),
      action: action,
      status: status,
      detail: String(r[4] || '')
    });
  }
  const slice = matched.slice(offset, offset + limit);
  return {
    ok: true,
    entries: slice,
    total: matched.length,
    hasMore: offset + slice.length < matched.length
  };
}

/**
 * Returns a student's saved signature PNG as a data URL for instructor quality inspection.
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} ss
 * @param {{ query: string }} payload
 * @returns {{ ok: boolean, aliasCode?: string, section?: string, dataUrl?: string, error?: string }}
 */
function handleAdminPreviewSignature_(ss, payload) {
  const q = String((payload && payload.query) || '').trim();
  if (!q) return { ok: false, error: 'Student Number or Code is required.' };
  const qNorm = normalizeStudentNumber_(q);
  const qUpper = q.toUpperCase();

  const sheet = ss ? ss.getSheetByName(SHOWCASE_CONFIG.SHEETS.STUDENT_REGISTRY) : null;
  if (!sheet || sheet.getLastRow() < 2) return { ok: false, error: 'Student Registry is empty.' };
  const count = Math.min(sheet.getLastRow() - 1, SHOWCASE_CONFIG.MAX_BOUNDED_ROW);
  const rows = sheet.getRange(2, 1, count, 8).getValues();
  for (let i = 0; i < rows.length; i++) {
    const sn = normalizeStudentNumber_(rows[i][0]);
    const alias = String(rows[i][1] || '').trim().toUpperCase();
    if (sn === qNorm || (alias && alias === qUpper)) {
      const fid = String(rows[i][5] || '').trim();
      if (!fid) return { ok: false, error: 'This student has not saved a signature yet.' };
      try {
        if (typeof DriveApp === 'undefined' || typeof DriveApp.getFileById !== 'function') {
          return { ok: false, error: 'Google Drive unavailable.' };
        }
        const folderId = resolveSignatureFolderId_(ss);
        const sigFile = DriveApp.getFileById(fid);
        if (!verifySignatureDriveFile_(sigFile, folderId)) {
          return { ok: false, error: 'Signature file could not be verified in the signatures folder.' };
        }
        const bytes = sigFile.getBlob().getBytes();
        return {
          ok: true,
          aliasCode: String(rows[i][1] || ''),
          section: String(rows[i][2] || ''),
          updatedAt: String(rows[i][6] || ''),
          dataUrl: 'data:image/png;base64,' + Utilities.base64Encode(bytes)
        };
      } catch (err) {
        return { ok: false, error: 'Signature file could not be read from Drive.' };
      }
    }
  }
  return { ok: false, error: 'No matching student found.' };
}

/**
 * Rejects/clears a student's blurry or invalid signature: trashes the Drive PNG,
 * clears Signature File ID in Student Registry, and removes pending APPROVED rows
 * so the student is prompted to upload a clean signature and re-sign.
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} ss
 * @param {{ query: string, reason?: string }} payload
 * @returns {{ ok: boolean, aliasCode?: string, clearedApprovals?: number, error?: string }}
 */
function handleAdminRejectSignature_(ss, payload) {
  const q = String((payload && payload.query) || '').trim();
  if (!q) return { ok: false, error: 'Student Number or Code is required.' };
  const qNorm = normalizeStudentNumber_(q);
  const qUpper = q.toUpperCase();

  let oldFidToTrash = '';
  let resObj = { ok: false, error: 'No matching student found.' };
  const lock = typeof LockService !== 'undefined' ? LockService.getScriptLock() : null;
  if (lock) lock.waitLock(15000);
  try {
    const sheet = ss.getSheetByName(SHOWCASE_CONFIG.SHEETS.STUDENT_REGISTRY);
    if (!sheet || sheet.getLastRow() < 2) return { ok: false, error: 'Student Registry is empty.' };
    const count = Math.min(sheet.getLastRow() - 1, SHOWCASE_CONFIG.MAX_BOUNDED_ROW);
    const rows = sheet.getRange(2, 1, count, 8).getValues();
    for (let i = 0; i < rows.length; i++) {
      const sn = normalizeStudentNumber_(rows[i][0]);
      const alias = String(rows[i][1] || '').trim().toUpperCase();
      if (sn === qNorm || (alias && alias === qUpper)) {
        oldFidToTrash = String(rows[i][5] || '').trim();
        sheet.getRange(i + 2, 6, 1, 2).setValues([['', '']]);

        let clearedApprovals = 0;
        const appSheet = ss.getSheetByName(SHOWCASE_CONFIG.SHEETS.SIGNATURE_APPROVALS);
        if (appSheet && appSheet.getLastRow() >= 2) {
          const aCount = Math.min(appSheet.getLastRow() - 1, SHOWCASE_CONFIG.MAX_APPROVAL_ROWS);
          const aRows = appSheet.getRange(2, 1, aCount, 8).getValues();
          const statusCol = aRows.map(function (r) {
            if (normalizeStudentNumber_(r[2]) === sn && String(r[7] || '').trim().toUpperCase() === 'APPROVED') {
              clearedApprovals++;
              return ['REJECTED'];
            }
            return [r[7]];
          });
          if (clearedApprovals > 0) {
            appSheet.getRange(2, 8, aCount, 1).setValues(statusCol);
          }
        }
        refreshPublicShowcaseProjection(ss, { skipLock: true });
        appendAuditLog_(ss, 'ADMIN', 'REJECT_SIGNATURE', 'OK', (alias || 'STUDENT') + ' cleared=' + clearedApprovals);
        invalidateStudentMeCache_(sn);
        invalidateAdminOverviewCache_();
        resObj = { ok: true, aliasCode: String(rows[i][1] || ''), clearedApprovals: clearedApprovals };
        break;
      }
    }
  } finally {
    if (lock) lock.releaseLock();
  }
  if (oldFidToTrash) {
    trashDriveSignatureFiles_([oldFidToTrash]);
  }
  return resObj;
}

/**
 * Adds a single late-enrollee student or updates an existing student's section/status (`ACTIVE`/`DISABLED`).
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} ss
 * @param {{ studentNumber: string, section: string, lastName?: string, status?: string }} payload
 * @returns {{ ok: boolean, created?: boolean, aliasCode?: string, status?: string, error?: string }}
 */
function handleAdminUpsertStudent_(ss, payload) {
  const sn = normalizeStudentNumber_(payload && payload.studentNumber);
  const section = String((payload && payload.section) || '').trim();
  const lastName = String((payload && payload.lastName) || '').trim();
  const rawStatus = String((payload && payload.status) || '').trim().toUpperCase();
  const validStatuses = ['', 'UNCLAIMED', 'ACTIVE', 'DISABLED'];
  if (!sn) return { ok: false, error: 'Student Number is required.' };
  if (validStatuses.indexOf(rawStatus) < 0) return { ok: false, error: 'Invalid status.' };

  const lock = typeof LockService !== 'undefined' ? LockService.getScriptLock() : null;
  if (lock) lock.waitLock(15000);
  try {
    const sheet = ensureSheetWithHeaders_(ss, SHOWCASE_CONFIG.SHEETS.STUDENT_REGISTRY, SHOWCASE_CONFIG.HEADERS.STUDENT_REGISTRY);
    const existing = findStudentByIdOrAlias_(ss, String((payload && payload.studentNumber) || '').trim());
    if (existing) {
      const realSn = existing.studentNumber;
      const nextSec = section || existing.section;
      const nextStatus = rawStatus || existing.status;
      if (nextStatus === 'ACTIVE' && !existing.pinHash) {
        return { ok: false, error: 'Cannot set an UNCLAIMED student with no PIN to ACTIVE. Ask the student to complete First-Time Sign Up.' };
      }
      const nextVerify = lastName ? hashLastName_(realSn, lastName) : existing.verifyHash;
      sheet.getRange(existing.rowIndex, 3, 1, 1).setValues([[safeCell_(nextSec)]]);
      sheet.getRange(existing.rowIndex, 8, 1, 2).setValues([[nextStatus, nextVerify]]);
      if (nextStatus === 'UNCLAIMED') {
        sheet.getRange(existing.rowIndex, 4, 1, 2).setValues([['', '']]);
      }
      if (nextSec && nextSec !== existing.section) {
        // Propagate section transfer to Grade Records, Signature Approvals, and Public Showcase
        const gradeSh = ss.getSheetByName(SHOWCASE_CONFIG.SHEETS.GRADE_RECORDS);
        if (gradeSh && gradeSh.getLastRow() >= 2) {
          const gCount = Math.min(gradeSh.getLastRow() - 1, SHOWCASE_CONFIG.MAX_BOUNDED_ROW);
          const gRows = gradeSh.getRange(2, 1, gCount, 3).getValues();
          let gDirty = false;
          const gSecCol = gRows.map(function (r) {
            if (normalizeStudentNumber_(r[0]) === realSn) { gDirty = true; return [safeCell_(nextSec)]; }
            return [typeof r[2] === 'string' ? safeCell_(r[2]) : r[2]];
          });
          if (gDirty) gradeSh.getRange(2, 3, gCount, 1).setValues(gSecCol);
        }
        const appSh = ss.getSheetByName(SHOWCASE_CONFIG.SHEETS.SIGNATURE_APPROVALS);
        if (appSh && appSh.getLastRow() >= 2) {
          const aCount = Math.min(appSh.getLastRow() - 1, SHOWCASE_CONFIG.MAX_APPROVAL_ROWS);
          const aRows = appSh.getRange(2, 3, aCount, 2).getValues();
          let aDirty = false;
          const aSecCol = aRows.map(function (r) {
            if (normalizeStudentNumber_(r[0]) === realSn) { aDirty = true; return [safeCell_(nextSec)]; }
            return [typeof r[1] === 'string' ? safeCell_(r[1]) : r[1]];
          });
          if (aDirty) appSh.getRange(2, 4, aCount, 1).setValues(aSecCol);
        }
        const pubSh = ss.getSheetByName(SHOWCASE_CONFIG.SHEETS.PUBLIC_SHOWCASE);
        if (pubSh && pubSh.getLastRow() >= 2 && existing.aliasCode) {
          const pCount = Math.min(pubSh.getLastRow() - 1, SHOWCASE_CONFIG.MAX_BOUNDED_ROW);
          const pRows = pubSh.getRange(2, 1, pCount, 2).getValues();
          let pDirty = false;
          const pSecCol = pRows.map(function (r) {
            if (String(r[0] || '').trim() === existing.aliasCode) { pDirty = true; return [safeCell_(nextSec)]; }
            return [typeof r[1] === 'string' ? safeCell_(r[1]) : r[1]];
          });
          if (pDirty) pubSh.getRange(2, 2, pCount, 1).setValues(pSecCol);
        }
      }
      if (nextStatus === 'DISABLED' || nextStatus === 'UNCLAIMED') {
        if (typeof CacheService !== 'undefined') {
          const c = CacheService.getScriptCache();
          c.remove('AUTH_FAIL:' + realSn);
          c.remove('OTP_HASH:' + realSn);
          c.remove('SIGNUP_OTP:' + realSn);
        }
        if (typeof PropertiesService !== 'undefined') {
          try {
            const lockPropKey = 'SHOWCASE_LOCK_' + String(realSn).replace(/[^A-Za-z0-9_]/g, '_').slice(0, 64);
            PropertiesService.getScriptProperties().deleteProperty(lockPropKey);
          } catch (e) {}
        }
        revokeStudentSessions_(realSn, { skipLock: true });
      }
      appendAuditLog_(ss, 'ADMIN', 'UPSERT_STUDENT', 'OK', 'Updated ' + (existing.aliasCode || 'STUDENT') + ' -> ' + nextStatus);
      invalidateStudentMeCache_(realSn);
      invalidateAdminOverviewCache_();
      return { ok: true, created: false, aliasCode: existing.aliasCode, section: nextSec, status: nextStatus };
    }

    if (!section || !lastName) {
      return { ok: false, error: 'Section and Last Name are required when adding a new student.' };
    }
    const usedAliases = {};
    if (sheet.getLastRow() >= 2) {
      const aCount = Math.min(sheet.getLastRow() - 1, SHOWCASE_CONFIG.MAX_BOUNDED_ROW);
      sheet.getRange(2, 2, aCount, 1).getValues().forEach(function (r) {
        const a = String(r[0] || '').trim().toUpperCase();
        if (a) usedAliases[a] = true;
      });
    }
    let aliasCode = '';
    for (let attempt = 0; attempt < 12; attempt++) {
      const candidate = 'ST-' + csprngSixDigitCode_(getOrCreateHmacSecret_()).slice(0, 5);
      if (!usedAliases[candidate]) { aliasCode = candidate; break; }
    }
    if (!aliasCode) aliasCode = 'ST-' + String(Date.now()).slice(-5);
    const verifyHash = hashLastName_(sn, lastName);
    // New students have no PIN yet, so coerce ACTIVE -> UNCLAIMED so they can complete First-Time Sign Up
    const nextStatus = rawStatus === 'DISABLED' ? 'DISABLED' : 'UNCLAIMED';
    sheet.appendRow([safeCell_(sn), aliasCode, safeCell_(section), '', '', '', '', nextStatus, verifyHash]);
    appendAuditLog_(ss, 'ADMIN', 'UPSERT_STUDENT', 'OK', 'Created ' + aliasCode);
    invalidateStudentMeCache_(sn);
    invalidateAdminOverviewCache_();
    return { ok: true, created: true, aliasCode: aliasCode, section: section, status: nextStatus };
  } finally {
    if (lock) lock.releaseLock();
  }
}

/**
 * Updates or inserts a single student's grade row directly from Web Admin and refreshes Public Showcase.
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} ss
 * @param {Object} payload
 * @returns {{ ok: boolean, updated?: boolean, error?: string }}
 */
function handleAdminUpdateGrade_(ss, payload) {
  const rawQuery = String((payload && payload.studentNumber) || '').trim();
  const courseCode = String((payload && payload.courseCode) || '').trim();
  if (!rawQuery || !courseCode) {
    return { ok: false, error: 'Student Number (or Code) and Course Code are required.' };
  }

  const lock = typeof LockService !== 'undefined' ? LockService.getScriptLock() : null;
  if (lock) lock.waitLock(15000);
  try {
    const stu = findStudentByIdOrAlias_(ss, rawQuery);
    if (!stu) return { ok: false, error: 'Student not found in Student Registry.' };
    const sn = stu.studentNumber;
    const gradeSheet = ensureSheetWithHeaders_(ss, SHOWCASE_CONFIG.SHEETS.GRADE_RECORDS, SHOWCASE_CONFIG.HEADERS.GRADE_RECORDS);
    const nowIso = isoNow_();
    let updated = false;

    if (gradeSheet.getLastRow() >= 2) {
      const count = Math.min(gradeSheet.getLastRow() - 1, SHOWCASE_CONFIG.MAX_BOUNDED_ROW);
      const rows = gradeSheet.getRange(2, 1, count, 13).getValues();
      let nextBreakdownStr = null;
      if (payload.breakdown !== undefined && payload.breakdown !== null && payload.breakdown !== '') {
        const rawBd = typeof payload.breakdown === 'string'
          ? payload.breakdown.trim()
          : JSON.stringify(payload.breakdown);
        if (rawBd && rawBd.length <= 45000) {
          nextBreakdownStr = (rawBd.charAt(0) === '{' || rawBd.charAt(0) === '[') ? rawBd : safeCell_(rawBd);
        }
      }
      for (let i = 0; i < rows.length; i++) {
        if (normalizeStudentNumber_(rows[i][0]) === sn && String(rows[i][3] || '').trim().toUpperCase() === courseCode.toUpperCase()) {
          const nextRow = [
            safeCell_(sn),
            safeCell_(stu.aliasCode),
            safeCell_(payload.section || rows[i][2] || stu.section),
            safeCell_(courseCode),
            payload.lecture !== undefined && payload.lecture !== '' ? safeGradeVal_(payload.lecture) : rows[i][4],
            payload.laboratory !== undefined && payload.laboratory !== '' ? safeGradeVal_(payload.laboratory) : rows[i][5],
            payload.midterm !== undefined && payload.midterm !== '' ? safeGradeVal_(payload.midterm) : rows[i][6],
            payload.finals !== undefined && payload.finals !== '' ? safeGradeVal_(payload.finals) : rows[i][7],
            payload.finalGrade !== undefined && payload.finalGrade !== '' ? safeGradeVal_(payload.finalGrade) : rows[i][8],
            payload.transmuted !== undefined && payload.transmuted !== '' ? safeCell_(payload.transmuted) : rows[i][9],
            payload.remarks !== undefined && payload.remarks !== '' ? safeCell_(payload.remarks) : rows[i][10],
            nowIso,
            nextBreakdownStr !== null ? nextBreakdownStr : (rows[i][12] || '')
          ];
          gradeSheet.getRange(i + 2, 1, 1, 13).setValues([nextRow]);
          updated = true;
          break;
        }
      }
    }

    if (!updated) {
      let appendBd = '';
      if (payload.breakdown !== undefined && payload.breakdown !== null && payload.breakdown !== '') {
        const rawBd2 = typeof payload.breakdown === 'string'
          ? payload.breakdown.trim()
          : JSON.stringify(payload.breakdown);
        if (rawBd2 && rawBd2.length <= 45000) {
          appendBd = (rawBd2.charAt(0) === '{' || rawBd2.charAt(0) === '[') ? rawBd2 : safeCell_(rawBd2);
        }
      }
      gradeSheet.appendRow([
        safeCell_(sn),
        safeCell_(stu.aliasCode),
        safeCell_(payload.section || stu.section),
        safeCell_(courseCode),
        safeGradeVal_(payload.lecture),
        safeGradeVal_(payload.laboratory),
        safeGradeVal_(payload.midterm),
        safeGradeVal_(payload.finals),
        safeGradeVal_(payload.finalGrade),
        safeCell_(payload.transmuted || ''),
        safeCell_(payload.remarks || ''),
        nowIso,
        appendBd
      ]);
    }

    refreshPublicShowcaseProjection(ss, { skipLock: true });
    appendAuditLog_(ss, 'ADMIN', 'UPDATE_GRADE', 'OK', (stu.aliasCode || 'STUDENT') + ' ' + courseCode);
    invalidateStudentMeCache_(stu.studentNumber);
    invalidateAdminOverviewCache_();
    return { ok: true, updated: updated, aliasCode: stu.aliasCode };
  } finally {
    if (lock) lock.releaseLock();
  }
}

/**
 * Applies a bulk status update (`UNCLAIMED`, `ACTIVE`, or `DISABLED`) to up to 200 students
 * in a single LockService acquisition and batch Sheet write.
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} ss
 * @param {{ queries: string[], status: string }} payload
 * @returns {{ ok: boolean, updatedCount?: number, error?: string }}
 */
function handleAdminBulkUpdateStudents_(ss, payload) {
  const queries = payload && Array.isArray(payload.queries) ? payload.queries : [];
  const nextStatus = String((payload && payload.status) || '').trim().toUpperCase();
  const validStatuses = ['UNCLAIMED', 'ACTIVE', 'DISABLED'];
  if (!queries.length) return { ok: false, error: 'Select at least one student to update.' };
  if (queries.length > 200) return { ok: false, error: 'Select at most 200 students per batch.' };
  if (validStatuses.indexOf(nextStatus) < 0) return { ok: false, error: 'Invalid target status.' };

  const targetSet = {};
  queries.forEach(function (q) {
    const raw = String(q || '').trim().toUpperCase();
    const norm = normalizeStudentNumber_(q);
    if (raw) targetSet[raw] = true;
    if (norm) targetSet[norm] = true;
  });

  const lock = typeof LockService !== 'undefined' ? LockService.getScriptLock() : null;
  if (lock) lock.waitLock(20000);
  try {
    const sheet = ss ? ss.getSheetByName(SHOWCASE_CONFIG.SHEETS.STUDENT_REGISTRY) : null;
    if (!sheet || sheet.getLastRow() < 2) return { ok: true, updatedCount: 0, skippedNoPin: 0 };
    const count = Math.min(sheet.getLastRow() - 1, SHOWCASE_CONFIG.MAX_BOUNDED_ROW);
    const rows = sheet.getRange(2, 1, count, 8).getValues();
    let updatedCount = 0;
    let skippedNoPin = 0;
    const revokedIds = [];
    const cache = typeof CacheService !== 'undefined' ? CacheService.getScriptCache() : null;
    const emailPinOut = rows.map(function (r) { return [safeCell_(r[3]), r[4]]; });
    const statusOut = rows.map(function (r) { return [r[7]]; });

    for (let i = 0; i < rows.length; i++) {
      const sn = normalizeStudentNumber_(rows[i][0]);
      const alias = String(rows[i][1] || '').trim().toUpperCase();
      if (!sn) continue;
      if (!targetSet[sn] && !(alias && targetSet[alias])) continue;
      if (nextStatus === 'ACTIVE' && !String(rows[i][4] || '').trim()) {
        skippedNoPin++;
        continue;
      }
      statusOut[i] = [nextStatus];
      if (nextStatus === 'UNCLAIMED') {
        emailPinOut[i] = ['', ''];
      }
      if (nextStatus === 'DISABLED' || nextStatus === 'UNCLAIMED') {
        if (cache) {
          cache.remove('AUTH_FAIL:' + sn);
          cache.remove('OTP_HASH:' + sn);
          cache.remove('SIGNUP_OTP:' + sn);
        }
        if (typeof PropertiesService !== 'undefined') {
          try {
            const lockPropKey = 'SHOWCASE_LOCK_' + String(sn).replace(/[^A-Za-z0-9_]/g, '_').slice(0, 64);
            PropertiesService.getScriptProperties().deleteProperty(lockPropKey);
          } catch (e) {}
        }
        revokedIds.push(sn);
      }
      updatedCount++;
    }

    if (updatedCount > 0) {
      // Write only mutated columns so untouched columns never lose safeCell_() escaping
      sheet.getRange(2, 8, count, 1).setValues(statusOut);
      if (nextStatus === 'UNCLAIMED') {
        sheet.getRange(2, 4, count, 2).setValues(emailPinOut);
      }
      revokeStudentSessionsBatch_(revokedIds, { skipLock: true });
      appendAuditLog_(ss, 'ADMIN', 'BULK_UPDATE_STUDENTS', 'OK', 'Count=' + updatedCount + ',Status=' + nextStatus);
      invalidateStudentMeCache_();
      invalidateAdminOverviewCache_();
    }
    return { ok: true, updatedCount: updatedCount, skippedNoPin: skippedNoPin, status: nextStatus };
  } finally {
    if (lock) lock.releaseLock();
  }
}
