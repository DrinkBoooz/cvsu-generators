/**
 * ==============================================================================
 * MODULE: 02_DataSanitizer.js
 * Core PII-stripping, anonymized public showcase builder, and authenticated
 * personal grade/signing payload builder.
 * ==============================================================================
 */

/**
 * Strips denylisted PII keys from a single record and returns a shallow sanitized copy.
 * @param {Object} rawRecord
 * @returns {Object}
 */
function stripPiiFields_(rawRecord) {
  if (!rawRecord || typeof rawRecord !== 'object') return {};
  const denylist = new Set(
    SHOWCASE_CONFIG.PII_DENYLIST_KEYS.map(function (k) { return k.toLowerCase(); })
  );
  const sanitized = {};
  Object.keys(rawRecord).forEach(function (key) {
    if (!denylist.has(key.toLowerCase())) {
      sanitized[key] = rawRecord[key];
    }
  });
  return sanitized;
}

/**
 * Maps a CvSU transmuted grade (1.00..5.00, S/US, or INC/DRP/UW) to a distribution bucket.
 * @param {*} transmuted
 * @returns {string}
 */
function gradeBucket_(transmuted) {
  const s = String(transmuted === null || transmuted === undefined ? '' : transmuted).trim().toUpperCase();
  if (!s) return 'Pending';
  if (s === 'S' || s === 'US' || s === 'INC' || s === 'DRP' || s === 'UW') return s;
  const n = parseFloat(s);
  if (isNaN(n)) return 'Other';
  if (n <= 1.50) return '1.00–1.50';
  if (n <= 2.00) return '1.75–2.00';
  if (n <= 2.50) return '2.25–2.50';
  if (n <= 3.00) return '2.75–3.00';
  return 'Below 3.00';
}

/**
 * Returns true when a Final Grade value is a passing CvSU grade (numeric 1.00 to 3.00, or 'S').
 * Matches Overview Dashboard COUNTIFS (>=1, <=3) + COUNTIFS("S") for 100% parity.
 * @param {*} rawGrade
 * @returns {boolean}
 */
function isPassingGrade_(rawGrade) {
  const s = String(rawGrade === null || rawGrade === undefined ? '' : rawGrade).trim().toUpperCase();
  if (!s) return false;
  if (s === 'S') return true;
  const n = Number(s);
  return isFinite(n) && n >= 1.0 && n <= 3.0;
}

/**
 * Backwards-compatible alias for isPassingGrade_.
 * @param {*} rawGrade
 * @returns {boolean}
 */
function isPassingNumericGrade_(rawGrade) {
  return isPassingGrade_(rawGrade);
}

/**
 * Builds the strictly PII-free public showcase payload.
 * Reads ONLY allowlisted public columns (`Alias Code`, `Section`, `Course Code`,
 * `Transmuted`, `Remarks`, `Docs Signed`) and aggregates section statistics.
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet=} ss
 * @returns {Object}
 */
function getPublicShowcaseData_(ss) {
  const workbook = ss || (typeof SpreadsheetApp !== 'undefined' ? SpreadsheetApp.getActiveSpreadsheet() : null);
  const settings = loadShowcaseSettings_(workbook);

  // Collect distinct non-PII section codes only when publishing is enabled
  const availableSectionSet = {};
  if (workbook && settings.publishEnabled) {
    const regSheet = workbook.getSheetByName(SHOWCASE_CONFIG.SHEETS.STUDENT_REGISTRY);
    if (regSheet && regSheet.getLastRow() >= 2) {
      const rCount = Math.min(regSheet.getLastRow() - 1, SHOWCASE_CONFIG.MAX_BOUNDED_ROW);
      regSheet.getRange(2, 3, rCount, 1).getValues().forEach(function (r) {
        const sec = String(r[0] || '').trim();
        if (sec) availableSectionSet[sec] = true;
      });
    }
  }
  const availableSections = Object.keys(availableSectionSet).sort();

  const emptyPayload = {
    ok: true,
    version: SHOWCASE_CONFIG.APP_VERSION,
    generatedAt: isoNow_(),
    meta: {
      courseTitle: settings.courseTitle,
      termLabel: settings.termLabel,
      eventTheme: settings.eventTheme,
      publicBoardMode: settings.publicBoardMode,
      publishEnabled: settings.publishEnabled,
      allowedEmailDomain: settings.allowedEmailDomain,
      requireEmailOtpOnSignup: settings.requireEmailOtpOnSignup,
      feedbackAccessMode: settings.feedbackAccessMode || 'public',
      portalNotice: settings.portalNotice || '',
      portalVerifyCode: settings.portalVerifyCode || '',
      availableSections: availableSections
    },
    summary: {
      totalStudents: 0,
      passedCount: 0,
      signedFormsTotal: 0,
      sectionsCount: 0
    },
    sections: [],
    distribution: {},
    items: []
  };

  if (!settings.publishEnabled || !workbook || settings.publicBoardMode === 'private') {
    return emptyPayload;
  }

  // Prefer Public Showcase tab; fall back to strictly allowlisted projection of Grade Records
  let rawRows = [];
  const pubSheet = workbook.getSheetByName(SHOWCASE_CONFIG.SHEETS.PUBLIC_SHOWCASE);
  if (pubSheet && pubSheet.getLastRow() >= 2) {
    const count = Math.min(pubSheet.getLastRow() - 1, SHOWCASE_CONFIG.MAX_BOUNDED_ROW);
    rawRows = pubSheet.getRange(2, 1, count, 6).getValues().map(function (r) {
      return {
        aliasCode: String(r[0] || '').trim(),
        section: String(r[1] || '').trim(),
        courseCode: String(r[2] || '').trim(),
        transmuted: String(r[3] === null || r[3] === undefined ? '' : r[3]).trim(),
        remarks: String(r[4] || '').trim(),
        docsSigned: Number(r[5]) || 0
      };
    });
  } else {
    const gradeSheet = workbook.getSheetByName(SHOWCASE_CONFIG.SHEETS.GRADE_RECORDS);
    if (gradeSheet && gradeSheet.getLastRow() >= 2) {
      const count = Math.min(gradeSheet.getLastRow() - 1, SHOWCASE_CONFIG.MAX_BOUNDED_ROW);
      rawRows = gradeSheet.getRange(2, 1, count, 12).getValues().map(function (r) {
        return {
          aliasCode: String(r[1] || '').trim(),
          section: String(r[2] || '').trim(),
          courseCode: String(r[3] || '').trim(),
          transmuted: String(r[9] === null || r[9] === undefined ? '' : r[9]).trim(),
          remarks: String(r[10] || '').trim(),
          docsSigned: 0
        };
      });
    }
  }

  const sectionSet = {};
  const distribution = {};
  let passedCount = 0;
  let signedFormsTotal = 0;

  const items = rawRows
    .filter(function (row) { return row.aliasCode !== ''; })
    .map(function (row) {
      const safe = stripPiiFields_(row);
      if (safe.section) sectionSet[safe.section] = true;
      const bucket = gradeBucket_(safe.transmuted);
      distribution[bucket] = (distribution[bucket] || 0) + 1;
      if (isPassingNumericGrade_(safe.transmuted)) {
        passedCount++;
      }
      signedFormsTotal += Number(safe.docsSigned) || 0;
      return safe;
    });

  const sections = Object.keys(sectionSet).sort();

  return {
    ok: true,
    version: SHOWCASE_CONFIG.APP_VERSION,
    generatedAt: isoNow_(),
    meta: {
      courseTitle: settings.courseTitle,
      termLabel: settings.termLabel,
      eventTheme: settings.eventTheme,
      publicBoardMode: settings.publicBoardMode,
      publishEnabled: settings.publishEnabled,
      allowedEmailDomain: settings.allowedEmailDomain,
      requireEmailOtpOnSignup: settings.requireEmailOtpOnSignup,
      feedbackAccessMode: settings.feedbackAccessMode || 'public',
      portalNotice: settings.portalNotice || '',
      portalVerifyCode: settings.portalVerifyCode || '',
      availableSections: availableSections
    },
    summary: {
      totalStudents: items.length,
      passedCount: passedCount,
      signedFormsTotal: settings.publicBoardMode === 'aggregatesOnly' ? 0 : signedFormsTotal,
      sectionsCount: sections.length
    },
    sections: sections,
    distribution: distribution,
    items: settings.publicBoardMode === 'fullAnonymized' ? items : []
  };
}

/**
 * Masks an email address for safe display (e.g. "student@cvsu.edu.ph" -> "st***@cvsu.edu.ph").
 * @param {string} email
 * @returns {string}
 */
function maskEmail_(email) {
  const s = String(email || '').trim();
  const at = s.indexOf('@');
  if (at <= 0) return '';
  const local = s.slice(0, at);
  const domain = s.slice(at);
  const visible = local.length <= 2 ? local.slice(0, 1) : local.slice(0, 2);
  return visible + '***' + domain;
}

/**
 * Looks up matching rows in a sheet by normalized Student Number in `colIndex` (1-based).
 * Uses Google Sheets native `Range.createTextFinder()` when available to avoid scanning
 * thousands of unrelated rows over RPC, with safe single-span batching and fallback scan.
 * @param {GoogleAppsScript.Spreadsheet.Sheet} sheet
 * @param {number} colIndex
 * @param {string} normTarget
 * @param {number} numCols
 * @param {number} maxRows
 * @param {{ firstOnly?: boolean }=} opts
 * @returns {Array<{ rowIndex: number, values: any[] }>}
 */
function findSheetRowsByStudentId_(sheet, colIndex, normTarget, numCols, maxRows, opts) {
  if (!sheet || !normTarget || sheet.getLastRow() < 2) return [];
  const count = Math.min(sheet.getLastRow() - 1, maxRows);
  const firstOnly = Boolean(opts && opts.firstOnly);

  try {
    const colRange = sheet.getRange(2, colIndex, count, 1);
    if (colRange && typeof colRange.createTextFinder === 'function') {
      const finder = colRange.createTextFinder(normTarget).matchEntireCell(true).matchCase(false);
      if (firstOnly) {
        const hit = finder.findNext();
        if (!hit) return [];
        const rIdx = hit.getRow();
        const vals = sheet.getRange(rIdx, 1, 1, numCols).getValues()[0];
        return [{ rowIndex: rIdx, values: vals }];
      }
      const hits = finder.findAll();
      if (!hits || !hits.length) return [];
      const rowIndices = [];
      let minRow = Infinity;
      let maxRow = 0;
      for (let i = 0; i < hits.length; i++) {
        const rIdx = hits[i].getRow();
        if (rIdx >= 2 && rIdx <= count + 1) {
          rowIndices.push(rIdx);
          if (rIdx < minRow) minRow = rIdx;
          if (rIdx > maxRow) maxRow = rIdx;
        }
      }
      if (!rowIndices.length) return [];
      const span = maxRow - minRow + 1;
      if (span <= 150) {
        const block = sheet.getRange(minRow, 1, span, numCols).getValues();
        const out = [];
        for (let i = 0; i < rowIndices.length; i++) {
          const rIdx = rowIndices[i];
          out.push({ rowIndex: rIdx, values: block[rIdx - minRow] });
        }
        return out;
      }
      if (rowIndices.length <= 10) {
        return rowIndices.map(function (rIdx) {
          return { rowIndex: rIdx, values: sheet.getRange(rIdx, 1, 1, numCols).getValues()[0] };
        });
      }
    }
  } catch (err) {
    // Fall through to bounded scan if TextFinder is unavailable or throws
  }

  const rows = sheet.getRange(2, 1, count, numCols).getValues();
  const out = [];
  for (let i = 0; i < rows.length; i++) {
    if (normalizeStudentNumber_(rows[i][colIndex - 1]) === normTarget) {
      out.push({ rowIndex: i + 2, values: rows[i] });
      if (firstOnly) break;
    }
  }
  return out;
}

/**
 * Builds the authenticated student's private payload (personal grade breakdown,
 * masked email, signature status, and per-cell approval map).
 * Caches serialized payloads in CacheService for 45s (invalidated on any write).
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} ss
 * @param {string} studentNumber
 * @returns {Object}
 */
function getStudentPrivatePayload_(ss, studentNumber, opts) {
  const normId = normalizeStudentNumber_(studentNumber);
  if (!ss || !normId) {
    return { ok: false, error: 'Invalid student session.' };
  }

  const skipCache = Boolean(opts && opts.skipCache);
  let cache = null;
  let meCacheKey = '';
  if (!skipCache && typeof CacheService !== 'undefined' && CacheService && typeof CacheService.getScriptCache === 'function') {
    try {
      cache = CacheService.getScriptCache();
      const epoch = cache.get('STU_ME_EPOCH_V1') || '0';
      meCacheKey = 'STU_ME_V1:' + epoch + ':' + normId;
      const cached = cache.get(meCacheKey);
      if (cached) {
        return JSON.parse(cached);
      }
    } catch (e) {}
  }

  let studentMeta = null;
  if (opts && opts.student) {
    const s = opts.student;
    studentMeta = {
      aliasCode: String(s.aliasCode || '').trim(),
      section: String(s.section || '').trim(),
      maskedEmail: maskEmail_(s.email),
      hasSignature: String(s.signatureFileId || '').trim() !== '',
      signatureUpdatedAt: String(s.signatureUpdatedAt || '').trim(),
      status: String(s.status || 'ACTIVE').trim()
    };
  } else {
    const regSheet = ss.getSheetByName(SHOWCASE_CONFIG.SHEETS.STUDENT_REGISTRY);
    const hits = findSheetRowsByStudentId_(regSheet, 1, normId, 8, SHOWCASE_CONFIG.MAX_BOUNDED_ROW, { firstOnly: true });
    if (hits.length) {
      const r = hits[0].values;
      studentMeta = {
        aliasCode: String(r[1] || '').trim(),
        section: String(r[2] || '').trim(),
        maskedEmail: maskEmail_(r[3]),
        hasSignature: String(r[5] || '').trim() !== '',
        signatureUpdatedAt: String(r[6] || '').trim(),
        status: String(r[7] || 'ACTIVE').trim()
      };
    }
  }

  if (!studentMeta || studentMeta.status.toUpperCase() === 'DISABLED' || studentMeta.status.toUpperCase() === 'UNCLAIMED') {
    return { ok: false, error: 'Student account is inactive or not found.' };
  }

  // Existing per-cell signature approvals (indexed via TextFinder on Col 3 Student Number)
  const approvals = {};
  const appSheet = ss.getSheetByName(SHOWCASE_CONFIG.SHEETS.SIGNATURE_APPROVALS);
  const appHits = findSheetRowsByStudentId_(appSheet, 3, normId, 9, SHOWCASE_CONFIG.MAX_APPROVAL_ROWS);
  appHits.forEach(function (hit) {
    const r = hit.values;
    const st = String(r[7] || 'APPROVED').trim().toUpperCase();
    if (st === 'REJECTED') return;
    const key = String(r[4] || '').trim() + '::' + String(r[5] || '').trim();
    approvals[key] = {
      approvalId: String(r[0] || '').trim(),
      timestamp: String(r[1] || '').trim(),
      docType: String(r[4] || '').trim(),
      cellKey: String(r[5] || '').trim(),
      status: st,
      stampedAt: String(r[8] || '').trim()
    };
  });

  const settings = (opts && opts.settings) ? opts.settings : loadShowcaseSettings_(ss);
  const signedCount = Object.keys(approvals).length;
  const gradesLocked = Boolean(settings.requireSignatureBeforeGrades && (!studentMeta.hasSignature || signedCount === 0));

  // Skip reading Grade Records entirely when grades are locked behind signature requirement
  const grades = [];
  if (!gradesLocked) {
    const gradeSheet = ss.getSheetByName(SHOWCASE_CONFIG.SHEETS.GRADE_RECORDS);
    const gradeHits = findSheetRowsByStudentId_(gradeSheet, 1, normId, 13, SHOWCASE_CONFIG.MAX_BOUNDED_ROW);
    gradeHits.forEach(function (hit) {
      const r = hit.values;
      let breakdown = null;
      if (r[12]) {
        try { breakdown = JSON.parse(String(r[12])); } catch (err) { breakdown = null; }
      }
      grades.push({
        section: String(r[2] || '').trim(),
        courseCode: String(r[3] || '').trim(),
        lecture: r[4],
        laboratory: r[5],
        midterm: r[6],
        finals: r[7],
        finalGrade: r[8],
        transmuted: String(r[9] === null || r[9] === undefined ? '' : r[9]).trim(),
        remarks: String(r[10] || '').trim(),
        updatedAt: String(r[11] || '').trim(),
        breakdown: breakdown
      });
    });
  }

  const payload = {
    ok: true,
    student: studentMeta,
    gradesLocked: gradesLocked,
    adminEmail: settings.adminEmail || '',
    grades: grades,
    catalog: getSectionDocumentCatalog_(ss, studentMeta.section),
    approvals: approvals
  };

  if (cache && meCacheKey) {
    try {
      const serialized = JSON.stringify(payload);
      if (serialized.length < 95000) {
        cache.put(meCacheKey, serialized, 45);
      }
    } catch (e) {}
  }

  return payload;
}

/**
 * Builds the signable document catalog for a specific section.
 * - Always includes the 7 CEIT_Forms from SHOWCASE_CONFIG.DOCUMENT_CATALOG.
 * - If `Attendance Schedule` has rows for this section (or any rows at all),
 *   emits ONLY `ACTIVE` class dates for this section (hiding `NO CLASS` / holidays).
 * - Falls back to default DOCUMENT_CATALOG Attendance entries when `Attendance Schedule` is empty.
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} ss
 * @param {string} section
 * @returns {Array<{ docType: string, category: string, label: string, cells: string[], cellLabels?: Object }>}
 */
function getSectionDocumentCatalog_(ss, section) {
  const secNorm = String(section || '').trim().toUpperCase();
  const hasCache = Boolean(secNorm && typeof CacheService !== 'undefined' && CacheService && typeof CacheService.getScriptCache === 'function');
  let cache = null;
  let cacheKey = '';
  if (hasCache) {
    try {
      cache = CacheService.getScriptCache();
      const epoch = cache.get('SEC_CAT_EPOCH_V1') || '0';
      cacheKey = 'SEC_CAT_V1:' + epoch + ':' + secNorm;
      const cached = cache.get(cacheKey);
      if (cached) {
        return JSON.parse(cached);
      }
    } catch (e) {}
  }

  const ceitDocs = SHOWCASE_CONFIG.DOCUMENT_CATALOG.filter(function (d) {
    return d.category === 'CEIT_Forms';
  });

  const schedSheet = ss ? ss.getSheetByName(SHOWCASE_CONFIG.SHEETS.ATTENDANCE_SCHEDULE) : null;
  if (!schedSheet || schedSheet.getLastRow() < 2) {
    return SHOWCASE_CONFIG.DOCUMENT_CATALOG;
  }

  const count = Math.min(schedSheet.getLastRow() - 1, SHOWCASE_CONFIG.MAX_BOUNDED_ROW * 5);
  const rows = schedSheet.getRange(2, 1, count, 8).getValues();

  // Check if schedule sheet has any entries for this section
  let hasSectionRows = false;
  const byDocType = {};
  const docOrder = [];

  rows.forEach(function (r) {
    const rowSec = String(r[0] || '').trim().toUpperCase();
    if (!rowSec || rowSec !== secNorm) return;
    hasSectionRows = true;

    const status = String(r[6] || '').trim().toUpperCase();
    if (status !== 'ACTIVE') return;

    const docType = String(r[1] || '').trim().toUpperCase();
    const month = String(r[2] || '').trim();
    const week = String(r[3] || '').trim();
    const colIdx = String(r[4] === null || r[4] === undefined ? '' : r[4]).trim();
    const dateLabel = formatDateLabel_(r[5]);
    if (!docType || !colIdx) return;

    const cellKey = (week ? week + ' · ' : '') + (dateLabel || 'Class') + ' (C' + colIdx + ')';
    if (!byDocType[docType]) {
      byDocType[docType] = {
        docType: docType,
        category: 'Attendance',
        label: (month || docType.replace(/^ATTENDANCE_/, '')) + ' Attendance',
        cells: [],
        cellLabels: {}
      };
      docOrder.push(docType);
    }
    if (byDocType[docType].cells.indexOf(cellKey) === -1) {
      byDocType[docType].cells.push(cellKey);
      byDocType[docType].cellLabels[cellKey] = dateLabel || cellKey;
    }
  });

  const result = !hasSectionRows
    ? SHOWCASE_CONFIG.DOCUMENT_CATALOG
    : ceitDocs.concat(docOrder.map(function (dt) { return byDocType[dt]; }));

  if (cache && cacheKey) {
    try {
      const serialized = JSON.stringify(result);
      if (serialized.length < 95000) {
        cache.put(cacheKey, serialized, 300);
      }
    } catch (e) {}
  }

  return result;
}

/**
 * Validates canonical Row 1 headers across core operational tabs to detect
 * accidental column insertions/renames before positional reads silently drift.
 * Tolerates legacy `Verify Hash` alias on `Student Registry` Col 9.
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} ss
 * @returns {{ healthy: boolean, checkedSheets: number, issues: Array<{ sheet: string, column: number, expected: string, actual: string }> }}
 */
function validateWorkbookSchemaHeaders_(ss, opts) {
  const issues = [];
  let checkedSheets = 0;
  if (!ss) return { healthy: true, checkedSheets: 0, issues: issues };

  const skipCache = Boolean(opts && opts.skipCache);
  let cache = null;
  if (!skipCache && typeof CacheService !== 'undefined' && CacheService && typeof CacheService.getScriptCache === 'function') {
    try {
      cache = CacheService.getScriptCache();
      const cached = cache.get('SCHEMA_HEALTH_V1');
      if (cached) return JSON.parse(cached);
    } catch (e) {}
  }

  const specs = [
    { name: SHOWCASE_CONFIG.SHEETS.STUDENT_REGISTRY, headers: SHOWCASE_CONFIG.HEADERS.STUDENT_REGISTRY },
    { name: SHOWCASE_CONFIG.SHEETS.GRADE_RECORDS, headers: SHOWCASE_CONFIG.HEADERS.GRADE_RECORDS },
    { name: SHOWCASE_CONFIG.SHEETS.SIGNATURE_APPROVALS, headers: SHOWCASE_CONFIG.HEADERS.SIGNATURE_APPROVALS },
    { name: SHOWCASE_CONFIG.SHEETS.FEEDBACK, headers: SHOWCASE_CONFIG.HEADERS.FEEDBACK }
  ];

  specs.forEach(function (spec) {
    const sh = ss.getSheetByName(spec.name);
    if (!sh || sh.getLastRow() < 1) return;
    checkedSheets++;
    const actualRow = sh.getRange(1, 1, 1, spec.headers.length).getValues()[0] || [];
    for (let i = 0; i < spec.headers.length; i++) {
      const expected = String(spec.headers[i] || '').trim();
      const actual = String(actualRow[i] || '').trim();
      if (actual.toLowerCase() === expected.toLowerCase()) continue;
      // Backward compatibility for legacy Student Registry Col 9 header name
      if (spec.name === SHOWCASE_CONFIG.SHEETS.STUDENT_REGISTRY && i === 8 && actual.toLowerCase() === 'verify hash') continue;
      issues.push({
        sheet: spec.name,
        column: i + 1,
        expected: expected,
        actual: actual || '(blank)'
      });
    }
  });

  const result = { healthy: issues.length === 0, checkedSheets: checkedSheets, issues: issues };
  if (cache) {
    try { cache.put('SCHEMA_HEALTH_V1', JSON.stringify(result), 60); } catch (e) {}
  }
  return result;
}

/**
 * Computes authenticated instructor Admin Console metrics (per-section completion,
 * MailApp daily quota remaining, and active term metadata).
 * Caches result in CacheService for 20s (invalidated on any write).
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} ss
 * @param {{ skipCache?: boolean }=} opts
 * @returns {Object}
 */
function getAdminOverviewData_(ss, opts) {
  const skipCache = Boolean(opts && opts.skipCache);
  let cache = null;
  if (!skipCache && typeof CacheService !== 'undefined' && CacheService && typeof CacheService.getScriptCache === 'function') {
    try {
      cache = CacheService.getScriptCache();
      const cached = cache.get('ADMIN_OVERVIEW_V1');
      if (cached) {
        return JSON.parse(cached);
      }
    } catch (e) {}
  }

  const settings = loadShowcaseSettings_(ss);
  const bySection = {};
  let totalStudents = 0;
  let activatedStudents = 0;
  let signedStudents = 0;
  let approvedCells = 0;
  let stampedCells = 0;

  function ensureSec(sec) {
    const key = sec || 'UNASSIGNED';
    if (!bySection[key]) {
      bySection[key] = {
        section: key,
        totalStudents: 0,
        activatedStudents: 0,
        signedStudents: 0,
        approvedCells: 0,
        stampedCells: 0
      };
    }
    return bySection[key];
  }

  const regSheet = ss ? ss.getSheetByName(SHOWCASE_CONFIG.SHEETS.STUDENT_REGISTRY) : null;
  if (regSheet && regSheet.getLastRow() >= 2) {
    const count = Math.min(regSheet.getLastRow() - 1, SHOWCASE_CONFIG.MAX_BOUNDED_ROW);
    const rows = regSheet.getRange(2, 1, count, 8).getValues();
    rows.forEach(function (r) {
      if (!normalizeStudentNumber_(r[0])) return;
      const sec = ensureSec(String(r[2] || '').trim());
      totalStudents++;
      sec.totalStudents++;
      const hasPin = String(r[4] || '').trim() !== '';
      const status = String(r[7] || '').trim().toUpperCase();
      if (hasPin && status !== 'UNCLAIMED' && status !== 'DISABLED') {
        activatedStudents++;
        sec.activatedStudents++;
      }
      if (String(r[5] || '').trim() !== '') {
        signedStudents++;
        sec.signedStudents++;
      }
    });
  }

  const appSheet = ss ? ss.getSheetByName(SHOWCASE_CONFIG.SHEETS.SIGNATURE_APPROVALS) : null;
  if (appSheet && appSheet.getLastRow() >= 2) {
    const count = Math.min(appSheet.getLastRow() - 1, SHOWCASE_CONFIG.MAX_APPROVAL_ROWS);
    const rows = appSheet.getRange(2, 1, count, 8).getValues();
    rows.forEach(function (r) {
      const st = String(r[7] || '').trim().toUpperCase();
      const sec = ensureSec(String(r[3] || '').trim());
      if (st === 'APPROVED') {
        approvedCells++;
        sec.approvedCells++;
      } else if (st === 'STAMPED') {
        stampedCells++;
        sec.stampedCells++;
      }
    });
  }

  let mailQuotaRemaining = null;
  try {
    if (typeof MailApp !== 'undefined' && typeof MailApp.getRemainingDailyQuota === 'function') {
      mailQuotaRemaining = MailApp.getRemainingDailyQuota();
    }
  } catch (err) {
    mailQuotaRemaining = null;
  }

  const sections = Object.keys(bySection).sort().map(function (k) { return bySection[k]; });

  // Compute Grade Distribution & pass count strictly for Instructor Admin
  const distribution = {};
  let passedCount = 0;
  const gradeSheet = ss ? ss.getSheetByName(SHOWCASE_CONFIG.SHEETS.GRADE_RECORDS) : null;
  if (gradeSheet && gradeSheet.getLastRow() >= 2) {
    const gCount = Math.min(gradeSheet.getLastRow() - 1, SHOWCASE_CONFIG.MAX_BOUNDED_ROW);
    const gRows = gradeSheet.getRange(2, 1, gCount, 11).getValues();
    gRows.forEach(function (r) {
      if (!normalizeStudentNumber_(r[0])) return;
      const t = String(r[9] === null || r[9] === undefined ? '' : r[9]).trim();
      const b = gradeBucket_(t);
      distribution[b] = (distribution[b] || 0) + 1;
      if (isPassingNumericGrade_(t)) passedCount++;
    });
  }

  let unreadFeedback = 0;
  const fbSheet = ss ? ss.getSheetByName(SHOWCASE_CONFIG.SHEETS.FEEDBACK) : null;
  if (fbSheet && fbSheet.getLastRow() >= 2) {
    const fCount = Math.min(fbSheet.getLastRow() - 1, SHOWCASE_CONFIG.MAX_BOUNDED_ROW);
    const fRows = fbSheet.getRange(2, 7, fCount, 1).getValues();
    fRows.forEach(function (r) {
      if (String(r[0] || '').trim().toUpperCase() === 'NEW') unreadFeedback++;
    });
  }

  const capacityWarnings = [];
  const maxRow = SHOWCASE_CONFIG.MAX_BOUNDED_ROW;
  const maxApp = SHOWCASE_CONFIG.MAX_APPROVAL_ROWS;
  if (regSheet && (regSheet.getLastRow() - 1) >= Math.floor(maxRow * 0.8)) {
    capacityWarnings.push('Student Registry is at ' + (regSheet.getLastRow() - 1) + ' / ' + maxRow + ' rows.');
  }
  if (gradeSheet && (gradeSheet.getLastRow() - 1) >= Math.floor(maxRow * 0.8)) {
    capacityWarnings.push('Grade Records is at ' + (gradeSheet.getLastRow() - 1) + ' / ' + maxRow + ' rows.');
  }
  if (appSheet && (appSheet.getLastRow() - 1) >= Math.floor(maxApp * 0.8)) {
    capacityWarnings.push('Signature Approvals is at ' + (appSheet.getLastRow() - 1) + ' / ' + maxApp + ' rows.');
  }
  const auditLogHealth = typeof getAuditLogHealth_ === 'function'
    ? getAuditLogHealth_(ss)
    : { rowCount: 0, threshold: 2500, needsTrim: false };
  if (auditLogHealth.needsTrim) {
    capacityWarnings.push('Audit Log has ' + auditLogHealth.rowCount + ' rows (trim recommended above ' + auditLogHealth.threshold + ').');
  }
  const schemaHealth = validateWorkbookSchemaHeaders_(ss);
  if (!schemaHealth.healthy) {
    capacityWarnings.push('Schema header drift detected in ' + schemaHealth.issues.length + ' column(s): ' + schemaHealth.issues.slice(0, 3).map(function (it) {
      return it.sheet + ' Col ' + it.column + ' (expected "' + it.expected + '", found "' + it.actual + '")';
    }).join('; ') + '.');
  }

  const overview = {
    ok: true,
    settings: {
      courseTitle: settings.courseTitle,
      termLabel: settings.termLabel,
      eventTheme: settings.eventTheme,
      publicBoardMode: settings.publicBoardMode,
      allowedEmailDomain: settings.allowedEmailDomain,
      requireEmailOtpOnSignup: settings.requireEmailOtpOnSignup,
      feedbackAccessMode: settings.feedbackAccessMode || 'public',
      publishEnabled: settings.publishEnabled,
      requireSignatureBeforeGrades: settings.requireSignatureBeforeGrades,
      adminEmail: settings.adminEmail,
      portalNotice: settings.portalNotice || '',
      portalVerifyCode: settings.portalVerifyCode || ''
    },
    mailQuotaRemaining: mailQuotaRemaining,
    unreadFeedback: unreadFeedback,
    pendingTrashCount: typeof getPendingDriveTrashCount_ === 'function' ? getPendingDriveTrashCount_() : 0,
    auditLogHealth: auditLogHealth,
    schemaHealth: schemaHealth,
    capacityWarnings: capacityWarnings,
    totals: {
      totalStudents: totalStudents,
      activatedStudents: activatedStudents,
      signedStudents: signedStudents,
      approvedCells: approvedCells,
      stampedCells: stampedCells,
      passedCount: passedCount
    },
    distribution: distribution,
    sections: sections
  };

  if (cache) {
    try {
      const serialized = JSON.stringify(overview);
      if (serialized.length < 95000) {
        cache.put('ADMIN_OVERVIEW_V1', serialized, 20);
      }
    } catch (e) {}
  }

  return overview;
}
