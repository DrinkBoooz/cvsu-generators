/**
 * ==============================================================================
 * MODULE: 03_SetupAndUpgrades.js
 * Custom Spreadsheet Admin menu, 11-tab workbook provisioning, bounded formulas,
 * and mandatory master entry point `applyAllSystemUpgrades()`.
 * ==============================================================================
 */

/**
 * Returns the canonical workbook tab order, color coding, column widths,
 * and plain-English descriptions used for Overview links and layout polish.
 * @returns {Array<Object>}
 */
function getWorkbookTabSpecs_() {
  return [
    {
      name: SHOWCASE_CONFIG.SHEETS.OVERVIEW_DASHBOARD,
      group: 'Start Here',
      color: '#059669',
      role: 'Dashboard',
      purpose: 'Live class summary, quick portal links, and tab directory',
      widths: [235, 130, 145, 105, 195, 145, 290],
      wrapCols: [7],
      filterCols: 0
    },
    {
      name: SHOWCASE_CONFIG.SHEETS.HOW_TO_USE_FAQ,
      group: 'Start Here',
      color: '#059669',
      role: 'Guide',
      purpose: '5-minute setup steps, semester workflow, and FAQ',
      widths: [185, 240, 560],
      wrapCols: [2, 3],
      filterCols: 0
    },
    {
      name: SHOWCASE_CONFIG.SHEETS.SETTINGS,
      group: 'Start Here',
      color: '#059669',
      role: 'Edit Here',
      purpose: 'Course title, term, theme, email domain, and portal toggles',
      widths: [235, 270, 440],
      wrapCols: [3],
      filterCols: 0
    },
    {
      name: SHOWCASE_CONFIG.SHEETS.STUDENT_REGISTRY,
      group: 'Class Data',
      color: '#0D9488',
      role: 'Auto-Managed',
      purpose: 'Student codes, emails, account status, and saved signature links',
      widths: [130, 110, 90, 210, 110, 130, 150, 115, 110],
      wrapCols: [],
      filterCols: 9
    },
    {
      name: SHOWCASE_CONFIG.SHEETS.GRADE_RECORDS,
      group: 'Class Data',
      color: '#0D9488',
      role: 'Auto-Managed',
      purpose: 'Imported component scores, final grades, and breakdowns',
      widths: [130, 110, 90, 100, 80, 90, 85, 85, 95, 95, 95, 145, 140],
      wrapCols: [],
      filterCols: 13
    },
    {
      name: SHOWCASE_CONFIG.SHEETS.ATTENDANCE_SCHEDULE,
      group: 'Class Data',
      color: '#0D9488',
      role: 'Edit Here',
      purpose: 'Toggle class meeting dates between ACTIVE and NO CLASS',
      widths: [95, 185, 100, 85, 105, 120, 110, 230],
      wrapCols: [8],
      filterCols: 8
    },
    {
      name: SHOWCASE_CONFIG.SHEETS.SIGNATURE_APPROVALS,
      group: 'Class Data',
      color: '#0D9488',
      role: 'Auto-Managed',
      purpose: 'Per-cell student form approvals and .docx stamp status',
      widths: [135, 145, 125, 90, 185, 110, 135, 105, 145],
      wrapCols: [],
      filterCols: 9
    },
    {
      name: SHOWCASE_CONFIG.SHEETS.PUBLIC_SHOWCASE,
      group: 'Portal & Feedback',
      color: '#D97706',
      role: 'Auto-Managed',
      purpose: 'Anonymized board rows (only visible if public board mode is on)',
      widths: [115, 95, 110, 100, 100, 105],
      wrapCols: [],
      filterCols: 6
    },
    {
      name: SHOWCASE_CONFIG.SHEETS.FEEDBACK,
      group: 'Portal & Feedback',
      color: '#D97706',
      role: 'Review Here',
      purpose: 'Student grade inquiries, comments, bug reports, and suggestions',
      widths: [150, 130, 75, 420, 115, 90, 110],
      wrapCols: [4],
      centerCols: [3, 5, 6, 7],
      filterCols: 7
    },
    {
      name: SHOWCASE_CONFIG.SHEETS.ARCHIVE_SUMMARY,
      group: 'System Logs',
      color: '#64748B',
      role: 'Auto-Managed',
      purpose: 'Historical counts saved during end-of-term rollover',
      widths: [150, 175, 120, 135, 125, 125],
      wrapCols: [],
      filterCols: 6
    },
    {
      name: SHOWCASE_CONFIG.SHEETS.AUDIT_LOG,
      group: 'System Logs',
      color: '#64748B',
      role: 'Auto-Managed',
      purpose: 'Timestamped log of sign-ins, imports, resets, and admin actions',
      widths: [150, 120, 185, 90, 320],
      wrapCols: [5],
      filterCols: 5
    }
  ];
}

/**
 * Adds the Grade Portal menu with quick navigation and tools when the Spreadsheet opens.
 */
function onOpen() {
  if (typeof SpreadsheetApp === 'undefined') return;
  const ui = SpreadsheetApp.getUi();
  const jumpMenu = ui.createMenu('Jump to Tab')
    .addItem('Overview Dashboard', 'jumpToOverviewDashboard')
    .addItem('How to Use & FAQ', 'jumpToHowToUseFaq')
    .addItem('Settings', 'jumpToSettings')
    .addSeparator()
    .addItem('Student Registry', 'jumpToStudentRegistry')
    .addItem('Grade Records', 'jumpToGradeRecords')
    .addItem('Attendance Schedule', 'jumpToAttendanceSchedule')
    .addItem('Signature Approvals', 'jumpToSignatureApprovals')
    .addSeparator()
    .addItem('Public Showcase', 'jumpToPublicShowcase')
    .addItem('Feedback', 'jumpToFeedback')
    .addItem('Archive Summary', 'jumpToArchiveSummary')
    .addItem('Audit Log', 'jumpToAuditLog');

  const toolsMenu = ui.createMenu('Tools & Maintenance')
    .addItem('Authorize Drive & Setup Folder', 'authorizeDriveFolder')
    .addItem('Reset & Re-Authorize Permissions', 'resetScriptAuthorization')
    .addItem('Run System Diagnostics', 'runSystemDiagnostics')
    .addItem('Export Settings Backup (JSON)', 'showSettingsExportModal')
    .addItem('Import Settings Backup (JSON)', 'showSettingsImportModal')
    .addItem('Clean Up Queued Drive Signatures', 'drainQueuedDriveTrash')
    .addSeparator()
    .addItem('Add Sample Student', 'seedSyntheticTestStudent')
    .addItem('Remove Sample Student', 'removeSampleStudent')
    .addItem('Add DPA/DPO Review Accounts', 'seedDpoReviewAccount')
    .addItem('Remove DPA/DPO Review Accounts', 'removeDpoReviewAccount')
    .addItem('Run DPA/DPO Compliance Check', 'runDpoComplianceCheck')
    .addItem('Encrypt Plaintext PINs', 'hashPlaintextPinsInRegistry')
    .addItem('Trim Old Audit Log (> 2,000 rows)', 'trimOldAuditLog')
    .addItem('Export Signed Approvals (JSON)', 'showApprovalsJsonExportModal')
    .addSeparator()
    .addItem('Archive & Roll Over Term', 'promptArchiveAndResetTerm');

  ui.createMenu('Grade Portal')
    .addItem('Open Navigation Sidebar', 'showNavigationSidebar')
    .addItem('Setup / Update Workbook', 'applyAllSystemUpgrades')
    .addSubMenu(jumpMenu)
    .addSeparator()
    .addItem('Set Admin Passcode', 'promptSetAdminPasscode')
    .addItem('Set Portal Announcement', 'promptSetPortalNotice')
    .addItem('Get Shareable Portal Links', 'promptShareablePortalLinks')
    .addItem('Refresh Public Board', 'refreshPublicShowcaseProjection')
    .addSeparator()
    .addSubMenu(toolsMenu)
    .addToUi();
}

/**
 * Safely activates one of the allowlisted Grade Portal sheets by name.
 * Used by both the Jump to Tab menu and the docked Navigation Sidebar.
 * @param {string} sheetName
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet=} ssArg
 * @returns {{ ok: boolean, sheetName?: string, error?: string }}
 */
function activateSheetByName_(sheetName, ssArg) {
  const target = String(sheetName || '').trim();
  const allowed = Object.keys(SHOWCASE_CONFIG.SHEETS).map(function (k) {
    return SHOWCASE_CONFIG.SHEETS[k];
  });
  if (allowed.indexOf(target) < 0) {
    return { ok: false, error: 'Unknown workbook tab.' };
  }
  const ss = ssArg || (typeof SpreadsheetApp !== 'undefined' ? SpreadsheetApp.getActiveSpreadsheet() : null);
  if (!ss) return { ok: false, error: 'Spreadsheet unavailable.' };
  const sh = ss.getSheetByName(target);
  if (!sh) return { ok: false, error: 'Tab not found. Run Setup / Update Workbook first.' };
  if (typeof ss.setActiveSheet === 'function') {
    ss.setActiveSheet(sh);
  }
  return { ok: true, sheetName: target };
}

function navigateToSheet(sheetName) { return activateSheetByName_(sheetName); }
function jumpToOverviewDashboard() { return activateSheetByName_(SHOWCASE_CONFIG.SHEETS.OVERVIEW_DASHBOARD); }
function jumpToHowToUseFaq() { return activateSheetByName_(SHOWCASE_CONFIG.SHEETS.HOW_TO_USE_FAQ); }
function jumpToSettings() { return activateSheetByName_(SHOWCASE_CONFIG.SHEETS.SETTINGS); }
function jumpToStudentRegistry() { return activateSheetByName_(SHOWCASE_CONFIG.SHEETS.STUDENT_REGISTRY); }
function jumpToGradeRecords() { return activateSheetByName_(SHOWCASE_CONFIG.SHEETS.GRADE_RECORDS); }
function jumpToAttendanceSchedule() { return activateSheetByName_(SHOWCASE_CONFIG.SHEETS.ATTENDANCE_SCHEDULE); }
function jumpToSignatureApprovals() { return activateSheetByName_(SHOWCASE_CONFIG.SHEETS.SIGNATURE_APPROVALS); }
function jumpToPublicShowcase() { return activateSheetByName_(SHOWCASE_CONFIG.SHEETS.PUBLIC_SHOWCASE); }
function jumpToFeedback() { return activateSheetByName_(SHOWCASE_CONFIG.SHEETS.FEEDBACK); }
function jumpToArchiveSummary() { return activateSheetByName_(SHOWCASE_CONFIG.SHEETS.ARCHIVE_SUMMARY); }
function jumpToAuditLog() { return activateSheetByName_(SHOWCASE_CONFIG.SHEETS.AUDIT_LOG); }

/**
 * Ensures a sheet exists with the exact header row and frozen row 1.
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} ss
 * @param {string} sheetName
 * @param {string[]} headers
 * @returns {GoogleAppsScript.Spreadsheet.Sheet}
 */
function ensureSheetWithHeaders_(ss, sheetName, headers) {
  let sheet = ss.getSheetByName(sheetName);
  if (!sheet) {
    sheet = ss.insertSheet(sheetName);
  }
  if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
  } else if (sheet.getLastRow() >= 1) {
    // Expand missing trailing header columns cleanly (e.g. Col 9 Verify Hash)
    const curHdrs = sheet.getRange(1, 1, 1, headers.length).getValues()[0];
    let needsUpdate = false;
    const merged = headers.map(function (h, i) {
      if (!curHdrs[i]) { needsUpdate = true; return h; }
      return curHdrs[i];
    });
    if (needsUpdate) {
      sheet.getRange(1, 1, 1, headers.length).setValues([merged]);
    }
  }
  if (typeof sheet.setFrozenRows === 'function') {
    sheet.setFrozenRows(1);
  }
  // Apply CvSU Emerald header styling when running in live Google Sheets
  try {
    const hdrRange = sheet.getRange(1, 1, 1, headers.length);
    if (typeof hdrRange.setBackground === 'function') {
      hdrRange.setBackground('#1E633F').setFontColor('#FFFFFF').setFontWeight('bold');
    }
  } catch (err) {
    // Styling optional in unit-test mocks
  }
  return sheet;
}

/**
 * Seeds default Settings rows if the Settings sheet only has headers,
 * or appends newly introduced setting keys without overwriting existing values.
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} ss
 */
function seedDefaultSettings_(ss) {
  const sheet = ensureSheetWithHeaders_(ss, SHOWCASE_CONFIG.SHEETS.SETTINGS, SHOWCASE_CONFIG.HEADERS.SETTINGS);
  const defaults = [
    ['courseTitle', DEFAULT_SHOWCASE_SETTINGS.courseTitle, 'Title displayed at the top of the portal'],
    ['termLabel', DEFAULT_SHOWCASE_SETTINGS.termLabel, 'Current academic term'],
    ['eventTheme', DEFAULT_SHOWCASE_SETTINGS.eventTheme, 'Theme: auto, christmas, newyear, valentines, graduation, halloween, or none'],
    ['publicBoardMode', DEFAULT_SHOWCASE_SETTINGS.publicBoardMode, 'Public board: private (sign-in only), aggregatesOnly, or fullAnonymized'],
    ['requireSignatureBeforeGrades', 'TRUE', 'Require student signature and form approval before unlocking grades (TRUE/FALSE)'],
    ['publishEnabled', 'TRUE', 'Show the public grade board (TRUE/FALSE)'],
    ['allowedEmailDomain', DEFAULT_SHOWCASE_SETTINGS.allowedEmailDomain, 'Allowed student email domain (blank allows any)'],
    ['requireEmailOtpOnSignup', 'FALSE', 'Require email verification code during sign-up (TRUE/FALSE)'],
    ['feedbackAccessMode', DEFAULT_SHOWCASE_SETTINGS.feedbackAccessMode, 'Feedback access: public (anyone) or authenticated (signed-in students only)'],
    ['signatureDriveFolderId', '', 'Google Drive Folder ID for saved signature images'],
    ['adminEmail', '', 'Instructor email address'],
    ['pinLockoutMaxAttempts', String(DEFAULT_SHOWCASE_SETTINGS.pinLockoutMaxAttempts), 'Failed sign-in attempts before temporary lockout'],
    ['pinLockoutSeconds', String(DEFAULT_SHOWCASE_SETTINGS.pinLockoutSeconds), 'Lockout duration in seconds'],
    ['sessionTtlMinutes', String(DEFAULT_SHOWCASE_SETTINGS.sessionTtlMinutes), 'Student session timeout in minutes'],
    ['portalNotice', '', 'Optional announcement banner shown at the top of the web portal'],
    ['portalVerifyCode', '', 'Optional read-only Class Label (e.g. CEIT-2026) shown alongside your 8-char Portal Code on custom ?id= links'],
    ['webAppUrl', '', 'Your Apps Script Web App /exec URL (or AKfycb... ID) from Deploy -> Web app'],
    ['publicPortalUrl', DEFAULT_SHOWCASE_SETTINGS.publicPortalUrl, 'Published web portal URL (auto-updated by Get Shareable Portal Links)']
  ];

  const existingKeys = {};
  if (sheet.getLastRow() >= 2) {
    const rowCount = Math.min(sheet.getLastRow() - 1, 100);
    const cur = sheet.getRange(2, 1, rowCount, 2).getValues();
    cur.forEach(function (r, idx) {
      const k = String(r[0] || '').trim();
      const v = String(r[1] || '').trim();
      if (k) existingKeys[k] = true;
      // Migrate legacy default strings containing em-dash/en-dash automatically
      if (k === 'courseTitle' && (v === 'CvSU — Safe Grade Showcase' || v === 'CvSU - Safe Grade Showcase')) {
        sheet.getRange(idx + 2, 2, 1, 1).setValues([[DEFAULT_SHOWCASE_SETTINGS.courseTitle]]);
      } else if (k === 'termLabel' && v === 'AY 2026–2027') {
        sheet.getRange(idx + 2, 2, 1, 1).setValues([[DEFAULT_SHOWCASE_SETTINGS.termLabel]]);
      }
    });
  }

  const missing = defaults.filter(function (row) { return !existingKeys[row[0]]; });
  if (missing.length > 0) {
    const startRow = Math.max(2, sheet.getLastRow() + 1);
    sheet.getRange(startRow, 1, missing.length, 3).setValues(missing);
  }
}

/**
 * Provisions the Excel-safe bounded `Overview Dashboard` landing hub with
 * live KPI formulas, quick portal links, and a clickable `#gid=` tab directory.
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} ss
 */
function provisionOverviewDashboard_(ss) {
  let sheet = ss.getSheetByName(SHOWCASE_CONFIG.SHEETS.OVERVIEW_DASHBOARD);
  if (!sheet) {
    sheet = ss.insertSheet(SHOWCASE_CONFIG.SHEETS.OVERVIEW_DASHBOARD);
  }

  const kpiRows = [
    ['Class Overview', 'Count', 'Source Tab'],
    ['Registered Students', "=COUNTA('Student Registry'!$A$2:$A$3000)", 'Student Registry'],
    ['Activated Accounts', "=COUNTIF('Student Registry'!$H$2:$H$3000,\"ACTIVE\")", 'Student Registry'],
    ['Pending Sign-Up', "=COUNTIF('Student Registry'!$H$2:$H$3000,\"UNCLAIMED\")", 'Student Registry'],
    ['Saved Signatures', "=COUNTA('Student Registry'!$F$2:$F$3000)", 'Google Drive'],
    ['Signed Forms (Pending Stamp)', "=COUNTIF('Signature Approvals'!$H$2:$H$25000,\"APPROVED\")", 'Signature Approvals'],
    ['Stamped Forms (Completed)', "=COUNTIF('Signature Approvals'!$H$2:$H$25000,\"STAMPED\")", 'Signature Approvals'],
    ['Passed Students', "=COUNTIFS('Grade Records'!$J$2:$J$3000,\">=1\",'Grade Records'!$J$2:$J$3000,\"<=3\")+COUNTIFS('Grade Records'!$J$2:$J$3000,\"S\")", 'Grade Records'],
    ['Pass Rate', "=IFERROR(ROUND((COUNTIFS('Grade Records'!$J$2:$J$3000,\">=1\",'Grade Records'!$J$2:$J$3000,\"<=3\")+COUNTIFS('Grade Records'!$J$2:$J$3000,\"S\"))/COUNTA('Grade Records'!$A$2:$A$3000)*100,1)&\"%\",\"0%\")", 'Computed'],
    ['Unread Feedback', "=COUNTIF('Feedback'!$G$2:$G$3000,\"NEW\")", 'Feedback']
  ];

  // Pre-Flight Readiness Checklist (computed live on workbook upgrade)
  const settings = loadShowcaseSettings_(ss);
  let hasAdminPasscode = false;
  try {
    if (typeof PropertiesService !== 'undefined') {
      hasAdminPasscode = Boolean(PropertiesService.getScriptProperties().getProperty('SHOWCASE_ADMIN_PASSCODE_HASH'));
    }
  } catch (err) {}
  const hasCustomPortalId = Boolean(extractDeploymentId_(settings.webAppUrl) || extractDeploymentId_(settings.publicPortalUrl));
  const rawAdminEmail = String(settings.adminEmail || '').trim();
  const hasValidAdminEmail = Boolean(rawAdminEmail && /^[^\s@?&#]+@[^\s@?&#]+\.[^\s@?&#]{2,}$/.test(rawAdminEmail));
  const hasInvalidAdminEmail = Boolean(rawAdminEmail && !hasValidAdminEmail);
  const hasDriveFolder = Boolean(String(settings.signatureDriveFolderId || '').trim());
  let mailQuotaStr = 'N/A';
  try {
    if (typeof MailApp !== 'undefined' && typeof MailApp.getRemainingDailyQuota === 'function') {
      mailQuotaStr = String(MailApp.getRemainingDailyQuota()) + ' / day';
    }
  } catch (err) {}

  const readinessRows = [
    ['Pre-Flight Readiness', 'Status', 'Action Needed'],
    ['Admin Passcode', hasAdminPasscode ? 'READY' : 'ACTION NEEDED', hasAdminPasscode ? 'Configured in Script Properties' : 'Run Grade Portal -> Set Admin Passcode'],
    ['Shareable Portal Link (?id=)', hasCustomPortalId ? 'READY' : 'DEFAULT', hasCustomPortalId ? 'Custom Deployment ID linked' : 'Optional: run Get Shareable Portal Links'],
    ['Instructor Email (Grade Inquiry)', hasValidAdminEmail ? 'READY' : (hasInvalidAdminEmail ? 'ACTION NEEDED' : 'OPTIONAL'), hasValidAdminEmail ? rawAdminEmail : (hasInvalidAdminEmail ? 'Invalid email "' + rawAdminEmail + '": update in Settings' : 'Set adminEmail in Settings or Web Admin')],
    ['Signup Email Verification', settings.requireEmailOtpOnSignup ? 'READY' : 'ADVISORY', settings.requireEmailOtpOnSignup ? 'Email OTP required on signup' : 'OFF (enable on @cvsu.edu.ph Workspace or use PIN handouts)'],
    ['Signature Drive Folder', hasDriveFolder ? 'READY' : 'AUTO', hasDriveFolder ? 'Custom Folder ID set' : 'Auto-created on first student signature'],
    ['Daily Email Quota Remaining', mailQuotaStr, 'Google Apps Script MailApp quota']
  ];

  // Discover active sections for native Per-Section Progress Summary (bounded COUNTIFS + SPARKLINE + At-Risk)
  const sectionSet = {};
  const regSh = ss.getSheetByName(SHOWCASE_CONFIG.SHEETS.STUDENT_REGISTRY);
  if (regSh && regSh.getLastRow() >= 2) {
    const rCount = Math.min(regSh.getLastRow() - 1, SHOWCASE_CONFIG.MAX_BOUNDED_ROW);
    const secVals = regSh.getRange(2, 3, rCount, 1).getValues();
    secVals.forEach(function (r) {
      const s = String(r[0] || '').trim();
      if (s) sectionSet[s] = true;
    });
  }
  const allSections = Object.keys(sectionSet).sort();
  const activeSections = allSections.slice(0, 20);
  const secSummaryRows = [['Section Progress Summary', 'Students', 'Activated', 'Saved Sigs', 'Activation Bar', 'Pending / Stamped', 'At-Risk (4.0/5.0/INC/DRP/UW/US)']];
  activeSections.forEach(function (sec) {
    const escSec = sec.replace(/"/g, '""');
    secSummaryRows.push([
      safeCell_(sec),
      "=COUNTIF('Student Registry'!$C$2:$C$3000,\"" + escSec + "\")",
      "=COUNTIFS('Student Registry'!$C$2:$C$3000,\"" + escSec + "\",'Student Registry'!$H$2:$H$3000,\"ACTIVE\")",
      "=COUNTIFS('Student Registry'!$C$2:$C$3000,\"" + escSec + "\",'Student Registry'!$F$2:$F$3000,\"<>\")",
      'SPARKLINE_PLACEHOLDER',
      "=COUNTIFS('Signature Approvals'!$D$2:$D$25000,\"" + escSec + "\",'Signature Approvals'!$H$2:$H$25000,\"APPROVED\")&\" / \"&COUNTIFS('Signature Approvals'!$D$2:$D$25000,\"" + escSec + "\",'Signature Approvals'!$H$2:$H$25000,\"STAMPED\")",
      "=COUNTIFS('Grade Records'!$C$2:$C$3000,\"" + escSec + "\",'Grade Records'!$J$2:$J$3000,\">3\")+COUNTIFS('Grade Records'!$C$2:$C$3000,\"" + escSec + "\",'Grade Records'!$J$2:$J$3000,\"INC\")+COUNTIFS('Grade Records'!$C$2:$C$3000,\"" + escSec + "\",'Grade Records'!$J$2:$J$3000,\"DRP\")+COUNTIFS('Grade Records'!$C$2:$C$3000,\"" + escSec + "\",'Grade Records'!$J$2:$J$3000,\"UW\")+COUNTIFS('Grade Records'!$C$2:$C$3000,\"" + escSec + "\",'Grade Records'!$J$2:$J$3000,\"US\")"
    ]);
  });
  if (allSections.length > 20) {
    secSummaryRows.push(['+ ' + (allSections.length - 20) + ' more section(s) in Student Registry', '', '', '', '', '', '']);
  }
  if (activeSections.length === 0) {
    secSummaryRows.push(['No sections imported yet', 0, 0, 0, '', '0 / 0', 0]);
  }

  const portalLinkRows = [
    ['Web Portal Links', 'Quick Open', 'Notes'],
    [
      'Student Portal',
      '=IFERROR(HYPERLINK(VLOOKUP("publicPortalUrl",Settings!$A$2:$B$50,2,FALSE),"Open Student Portal ->"),"Set URL in Settings")',
      'Share with classes'
    ],
    [
      'Instructor Admin',
      '=IFERROR(HYPERLINK(VLOOKUP("publicPortalUrl",Settings!$A$2:$B$50,2,FALSE)&IF(ISNUMBER(FIND("?",VLOOKUP("publicPortalUrl",Settings!$A$2:$B$50,2,FALSE))),"&","?")&"admin=1","Open Admin Console ->"),"Set URL in Settings")',
      'Import grades & stamp forms'
    ]
  ];

  const tabDirectory = [['Workbook Tab (Click to Jump)', 'Access', 'What It Is For']];
  getWorkbookTabSpecs_().forEach(function (spec) {
    if (spec.name === SHOWCASE_CONFIG.SHEETS.OVERVIEW_DASHBOARD) return;
    const targetSh = ss.getSheetByName(spec.name);
    let labelCell = spec.name;
    if (targetSh && typeof targetSh.getSheetId === 'function') {
      const gid = targetSh.getSheetId();
      if (gid !== undefined && gid !== null && gid !== '') {
        labelCell = '=HYPERLINK("#gid=' + gid + '","' + spec.name.replace(/"/g, '""') + ' ->")';
      }
    }
    tabDirectory.push([labelCell, spec.role, spec.purpose]);
  });

  // Build unified grid for single batch write
  const rightEndRow = 3 + tabDirectory.length + 1 + readinessRows.length;
  const secStartRow = Math.max(18, rightEndRow + 1);
  const totalRows = Math.max(secStartRow + secSummaryRows.length, 24);
  const grid = [];
  for (let r = 0; r < totalRows; r++) {
    grid.push(['', '', '', '', '', '', '']);
  }

  grid[0][0] = 'CvSU Grade Consultation Portal: Instructor Control Center';
  grid[1][0] = '=IFERROR("Course: "&VLOOKUP("courseTitle",Settings!$A$2:$B$50,2,FALSE)&"  |  Term: "&VLOOKUP("termLabel",Settings!$A$2:$B$50,2,FALSE)&"  |  Board Mode: "&VLOOKUP("publicBoardMode",Settings!$A$2:$B$50,2,FALSE),"Use Grade Portal -> Open Navigation Sidebar for quick tab switching")';

  for (let i = 0; i < kpiRows.length; i++) {
    grid[3 + i][0] = kpiRows[i][0];
    grid[3 + i][1] = kpiRows[i][1];
    grid[3 + i][2] = kpiRows[i][2];
  }

  const portalStart = 3 + kpiRows.length + 1;
  for (let j = 0; j < portalLinkRows.length; j++) {
    grid[portalStart + j][0] = portalLinkRows[j][0];
    grid[portalStart + j][1] = portalLinkRows[j][1];
    grid[portalStart + j][2] = portalLinkRows[j][2];
  }

  for (let k = 0; k < tabDirectory.length; k++) {
    grid[3 + k][4] = tabDirectory[k][0];
    grid[3 + k][5] = tabDirectory[k][1];
    grid[3 + k][6] = tabDirectory[k][2];
  }

  const readyStart = 3 + tabDirectory.length + 1;
  for (let m = 0; m < readinessRows.length; m++) {
    grid[readyStart + m][4] = readinessRows[m][0];
    grid[readyStart + m][5] = readinessRows[m][1];
    grid[readyStart + m][6] = readinessRows[m][2];
  }

  for (let s = 0; s < secSummaryRows.length; s++) {
    for (let c = 0; c < 7; c++) {
      // Adjust SPARKLINE row reference to exact sheet row (1-based)
      let val = secSummaryRows[s][c];
      if (s > 0 && c === 4 && typeof val === 'string' && val.indexOf('SPARKLINE') >= 0) {
        const exactRow = secStartRow + s + 1;
        val = '=IF(B' + exactRow + '>0,SPARKLINE({C' + exactRow + ',B' + exactRow + '-C' + exactRow + '},{"charttype","bar";"color1","#059669";"color2","#E2E8F0"}),"")';
      }
      grid[secStartRow + s][c] = val;
    }
  }

  sheet.getRange(1, 1, grid.length, 7).setValues(grid);
  if (sheet.getLastRow() > grid.length) {
    const trail = sheet.getRange(grid.length + 1, 1, sheet.getLastRow() - grid.length, 7);
    trail.clearContent();
    if (typeof trail.clearFormat === 'function') trail.clearFormat();
  }
  if (typeof sheet.setFrozenRows === 'function') {
    sheet.setFrozenRows(2);
  }

  try {
    const titleRange = sheet.getRange(1, 1, 1, 7);
    if (typeof titleRange.setBackground === 'function') {
      if (typeof titleRange.merge === 'function') {
        titleRange.breakApart();
        titleRange.merge();
      }
      titleRange.setBackground('#1E633F').setFontColor('#FFFFFF').setFontWeight('bold').setFontSize(13).setVerticalAlignment('middle');
      const subRange = sheet.getRange(2, 1, 1, 7);
      if (typeof subRange.merge === 'function') {
        subRange.breakApart();
        subRange.merge();
      }
      subRange.setBackground('#ECFDF5').setFontColor('#065F46').setFontWeight('bold').setFontSize(10).setVerticalAlignment('middle');

      sheet.getRange(4, 1, 1, 3).setBackground('#174E31').setFontColor('#FFFFFF').setFontWeight('bold');
      sheet.getRange(portalStart + 1, 1, 1, 3).setBackground('#174E31').setFontColor('#FFFFFF').setFontWeight('bold');
      sheet.getRange(4, 5, 1, 3).setBackground('#174E31').setFontColor('#FFFFFF').setFontWeight('bold');
      sheet.getRange(readyStart + 1, 5, 1, 3).setBackground('#174E31').setFontColor('#FFFFFF').setFontWeight('bold');
      sheet.getRange(secStartRow + 1, 1, 1, 7).setBackground('#174E31').setFontColor('#FFFFFF').setFontWeight('bold');

      sheet.getRange(5, 2, kpiRows.length - 1, 1).setHorizontalAlignment('center').setFontWeight('bold');
      sheet.getRange(5, 6, tabDirectory.length - 1, 1).setHorizontalAlignment('center').setFontWeight('bold');
      sheet.getRange(readyStart + 2, 6, readinessRows.length - 1, 1).setHorizontalAlignment('center').setFontWeight('bold');
      sheet.getRange(4, 1, kpiRows.length, 3).setBorder(true, true, true, true, true, true, '#D1D5DB', SpreadsheetApp.BorderStyle.SOLID);
      sheet.getRange(portalStart + 1, 1, portalLinkRows.length, 3).setBorder(true, true, true, true, true, true, '#D1D5DB', SpreadsheetApp.BorderStyle.SOLID);
      sheet.getRange(4, 5, tabDirectory.length, 3).setBorder(true, true, true, true, true, true, '#D1D5DB', SpreadsheetApp.BorderStyle.SOLID);
      sheet.getRange(readyStart + 1, 5, readinessRows.length, 3).setBorder(true, true, true, true, true, true, '#D1D5DB', SpreadsheetApp.BorderStyle.SOLID);
      sheet.getRange(secStartRow + 1, 1, secSummaryRows.length, 7).setBorder(true, true, true, true, true, true, '#D1D5DB', SpreadsheetApp.BorderStyle.SOLID);
      if (typeof sheet.setRowHeight === 'function') {
        sheet.setRowHeight(1, 36);
        sheet.setRowHeight(2, 26);
        sheet.setRowHeight(4, 28);
        sheet.setRowHeight(portalStart + 1, 28);
        sheet.setRowHeight(readyStart + 1, 28);
        sheet.setRowHeight(secStartRow + 1, 28);
      }
    }
  } catch (err) {
    // Styling optional in mocks
  }
}

/**
 * Rebuilds the `Public Showcase` tab from `Grade Records` + `Signature Approvals`
 * using strictly PII-free allowlisted columns and bounded batch writes.
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet=} ssArg
 * @returns {{ ok: boolean, rowCount: number }}
 */
function refreshPublicShowcaseProjection(ssArg, options) {
  const ss = ssArg || (typeof SpreadsheetApp !== 'undefined' ? SpreadsheetApp.getActiveSpreadsheet() : null);
  if (!ss) return { ok: false, rowCount: 0 };

  const skipLock = Boolean(options && options.skipLock);
  const lock = (!skipLock && typeof LockService !== 'undefined') ? LockService.getScriptLock() : null;
  if (lock) lock.waitLock(15000);
  try {
    const pubSheet = ensureSheetWithHeaders_(
      ss,
      SHOWCASE_CONFIG.SHEETS.PUBLIC_SHOWCASE,
      SHOWCASE_CONFIG.HEADERS.PUBLIC_SHOWCASE
    );
    const gradeSheet = ss.getSheetByName(SHOWCASE_CONFIG.SHEETS.GRADE_RECORDS);
    const appSheet = ss.getSheetByName(SHOWCASE_CONFIG.SHEETS.SIGNATURE_APPROVALS);

    // Count distinct approved cells per Student Number
    const signedCountByStudent = {};
    if (appSheet && appSheet.getLastRow() >= 2) {
      const count = Math.min(appSheet.getLastRow() - 1, SHOWCASE_CONFIG.MAX_APPROVAL_ROWS);
      const appRows = appSheet.getRange(2, 1, count, 8).getValues();
      appRows.forEach(function (r) {
        const sid = normalizeStudentNumber_(r[2]);
        const st = String(r[7] || '').trim().toUpperCase();
        if (sid && (st === 'APPROVED' || st === 'STAMPED')) {
          signedCountByStudent[sid] = (signedCountByStudent[sid] || 0) + 1;
        }
      });
    }

    const outRows = [];
    if (gradeSheet && gradeSheet.getLastRow() >= 2) {
      const count = Math.min(gradeSheet.getLastRow() - 1, SHOWCASE_CONFIG.MAX_BOUNDED_ROW);
      const gRows = gradeSheet.getRange(2, 1, count, 11).getValues();
      gRows.forEach(function (r) {
        const sid = normalizeStudentNumber_(r[0]);
        const alias = String(r[1] || '').trim();
        if (!alias) return;
        outRows.push([
          safeCell_(alias),
          safeCell_(r[2]),
          safeCell_(r[3]),
          safeCell_(r[9]),
          safeCell_(r[10]),
          signedCountByStudent[sid] || 0
        ]);
      });
    }

    if (pubSheet.getLastRow() >= 2 && typeof pubSheet.getRange === 'function') {
      pubSheet.getRange(2, 1, pubSheet.getLastRow() - 1, 6).clearContent();
    }
    if (outRows.length > 0) {
      pubSheet.getRange(2, 1, outRows.length, 6).setValues(outRows);
    }

    invalidatePublicShowcaseCache_();
    appendAuditLog_(ss, 'ADMIN', 'REFRESH_PUBLIC_SHOWCASE', 'OK', 'Rows=' + outRows.length, { skipLock: true });
    return { ok: true, rowCount: outRows.length };
  } finally {
    if (lock) lock.releaseLock();
  }
}

/**
 * Reconciles `Grade Records` Col B (`Alias Code`) against `Student Registry` Col B
 * by matching normalized Student Number (Col A) in a single batch read/write.
 * Repairs any drifted aliases caused by prior `.xlsx` re-imports.
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} ss
 * @param {{ skipLock?: boolean }=} opts
 * @returns {{ ok: boolean, repairedCount: number }}
 */
function syncGradeRecordAliases_(ss, opts) {
  if (!ss) return { ok: false, repairedCount: 0 };
  const skipLock = !!(opts && opts.skipLock);
  const lock = (!skipLock && typeof LockService !== 'undefined') ? LockService.getScriptLock() : null;
  if (lock) lock.waitLock(15000);
  try {
    const regSheet = ss.getSheetByName(SHOWCASE_CONFIG.SHEETS.STUDENT_REGISTRY);
    const gradeSheet = ss.getSheetByName(SHOWCASE_CONFIG.SHEETS.GRADE_RECORDS);
    if (!regSheet || !gradeSheet || regSheet.getLastRow() < 2 || gradeSheet.getLastRow() < 2) {
      return { ok: true, repairedCount: 0 };
    }

    const regCount = Math.min(regSheet.getLastRow() - 1, SHOWCASE_CONFIG.MAX_BOUNDED_ROW);
    const regRows = regSheet.getRange(2, 1, regCount, 2).getValues();
    const aliasBySn = {};
    regRows.forEach(function (r) {
      const sn = normalizeStudentNumber_(r[0]);
      const alias = String(r[1] || '').trim();
      if (sn && alias) aliasBySn[sn] = alias;
    });

    const gradeCount = Math.min(gradeSheet.getLastRow() - 1, SHOWCASE_CONFIG.MAX_BOUNDED_ROW);
    const gradeRows = gradeSheet.getRange(2, 1, gradeCount, 2).getValues();
    let repairedCount = 0;
    const nextAliases = gradeRows.map(function (r) {
      const sn = normalizeStudentNumber_(r[0]);
      const curAlias = String(r[1] || '').trim();
      const canonical = sn ? aliasBySn[sn] : '';
      if (canonical && canonical !== curAlias) {
        repairedCount++;
        return [safeCell_(canonical)];
      }
      return [r[1]];
    });

    if (repairedCount > 0) {
      gradeSheet.getRange(2, 2, nextAliases.length, 1).setValues(nextAliases);
      appendAuditLog_(ss, 'ADMIN', 'SYNC_GRADE_ALIASES', 'OK', repairedCount + ' rows');
    }
    return { ok: true, repairedCount: repairedCount };
  } finally {
    if (lock) lock.releaseLock();
  }
}

/**
 * Idempotently ensures a single daily time-based trigger for `runScheduledMaintenance`
 * (drains orphan Drive trash queue & trims oversized Audit Log).
 * Safe no-op in offline/test environments where `ScriptApp` is unavailable.
 * @returns {{ installed: boolean, existing: boolean }}
 */
function ensureMaintenanceTrigger_() {
  if (typeof ScriptApp === 'undefined' || !ScriptApp || typeof ScriptApp.getProjectTriggers !== 'function') {
    return { installed: false, existing: false };
  }
  const triggers = ScriptApp.getProjectTriggers();
  for (let i = 0; i < triggers.length; i++) {
    if (triggers[i] && typeof triggers[i].getHandlerFunction === 'function' && triggers[i].getHandlerFunction() === 'runScheduledMaintenance') {
      return { installed: false, existing: true };
    }
  }
  if (typeof ScriptApp.newTrigger === 'function') {
    ScriptApp.newTrigger('runScheduledMaintenance').timeBased().everyDays(1).atHour(3).create();
    return { installed: true, existing: false };
  }
  return { installed: false, existing: false };
}

/**
 * Mandatory master entry point that provisions/upgrades all 6 GradeShowcase tabs
 * with per-step try/catch fault isolation and consolidated status reporting.
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet=} ssArg
 * @returns {{ ok: boolean, steps: Array<{ name: string, status: string, detail?: string }> }}
 */
function applyAllSystemUpgrades(ssArg) {
  const ss = ssArg || (typeof SpreadsheetApp !== 'undefined' ? SpreadsheetApp.getActiveSpreadsheet() : null);

  const steps = [
    {
      name: 'Provision Settings tab & defaults',
      fn: function () {
        if (!ss) return;
        seedDefaultSettings_(ss);
      }
    },
    {
      name: 'Provision Student Registry, Grade Records & Public Showcase tabs',
      fn: function () {
        if (!ss) return;
        ensureSheetWithHeaders_(ss, SHOWCASE_CONFIG.SHEETS.STUDENT_REGISTRY, SHOWCASE_CONFIG.HEADERS.STUDENT_REGISTRY);
        ensureSheetWithHeaders_(ss, SHOWCASE_CONFIG.SHEETS.GRADE_RECORDS, SHOWCASE_CONFIG.HEADERS.GRADE_RECORDS);
        ensureSheetWithHeaders_(ss, SHOWCASE_CONFIG.SHEETS.PUBLIC_SHOWCASE, SHOWCASE_CONFIG.HEADERS.PUBLIC_SHOWCASE);
      }
    },
    {
      name: 'Provision How to Use & FAQ, Attendance Schedule, Signature Approvals, Feedback, Archive, Audit & Overview tabs',
      fn: function () {
        if (!ss) return;
        provisionHowToUseFaq_(ss);
        ensureSheetWithHeaders_(ss, SHOWCASE_CONFIG.SHEETS.ATTENDANCE_SCHEDULE, SHOWCASE_CONFIG.HEADERS.ATTENDANCE_SCHEDULE);
        ensureSheetWithHeaders_(ss, SHOWCASE_CONFIG.SHEETS.SIGNATURE_APPROVALS, SHOWCASE_CONFIG.HEADERS.SIGNATURE_APPROVALS);
        ensureSheetWithHeaders_(ss, SHOWCASE_CONFIG.SHEETS.FEEDBACK, SHOWCASE_CONFIG.HEADERS.FEEDBACK);
        ensureSheetWithHeaders_(ss, SHOWCASE_CONFIG.SHEETS.ARCHIVE_SUMMARY, SHOWCASE_CONFIG.HEADERS.ARCHIVE_SUMMARY);
        ensureSheetWithHeaders_(ss, SHOWCASE_CONFIG.SHEETS.AUDIT_LOG, SHOWCASE_CONFIG.HEADERS.AUDIT_LOG);
        provisionOverviewDashboard_(ss);
      }
    },
    {
      name: 'Bootstrap HMAC signing secret',
      fn: function () {
        if (typeof PropertiesService !== 'undefined') {
          getOrCreateHmacSecret_();
        }
      }
    },
    {
      name: 'Sync Grade Records aliases & refresh public board',
      fn: function () {
        if (!ss) return;
        syncGradeRecordAliases_(ss);
        refreshPublicShowcaseProjection(ss);
        applyConditionalFormatting_(ss);
        applyDataValidations_(ss);
        applyWorkbookUxPolish_(ss);
      }
    },
    {
      name: 'Ensure daily maintenance trigger (Drive trash drain & Audit Log trim)',
      fn: function () {
        ensureMaintenanceTrigger_();
      }
    },
    {
      name: 'Validate canonical sheet headers',
      fn: function () {
        if (!ss || typeof validateWorkbookSchemaHeaders_ !== 'function') return;
        const shCheck = validateWorkbookSchemaHeaders_(ss, { skipCache: true });
        if (!shCheck.healthy) {
          throw new Error('Header drift: ' + shCheck.issues.slice(0, 3).map(function (it) {
            return it.sheet + ' Col ' + it.column + ' expected "' + it.expected + '" but found "' + it.actual + '"';
          }).join('; '));
        }
      }
    }
  ];

  const results = [];
  steps.forEach(function (step) {
    try {
      step.fn();
      results.push({ name: step.name, status: 'OK' });
    } catch (err) {
      results.push({
        name: step.name,
        status: 'ERROR',
        detail: err && err.message ? err.message : String(err)
      });
    }
  });

  const ok = results.every(function (r) { return r.status === 'OK'; });
  if (ss) {
    appendAuditLog_(ss, 'ADMIN', 'APPLY_ALL_UPGRADES', ok ? 'OK' : 'PARTIAL', results.length + ' steps');
    if (typeof ss.toast === 'function') {
      ss.toast(ok ? 'Workbook setup updated.' : 'Workbook update finished with warnings.', 'Grade Portal', 5);
    }
  }

  return { ok: ok, steps: results };
}

/**
 * Seeds 1 synthetic test student (`202600001` / `ANON-001`, PIN `123456`) and 1
 * synthetic grade row so the instructor can test the live portal end-to-end.
 * Idempotent: skips inserting if `202600001` already exists.
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet=} ssArg
 * @returns {{ ok: boolean, created: boolean, testStudentNumber: string, testPin: string }}
 */
function seedSyntheticTestStudent(ssArg) {
  const ss = ssArg || (typeof SpreadsheetApp !== 'undefined' ? SpreadsheetApp.getActiveSpreadsheet() : null);
  if (!ss) return { ok: false, created: false, testStudentNumber: '', testPin: '' };

  const testSn = '202600001';
  const testPin = '123456';
  // Pre-compute expensive PBKDF2 PIN hash outside LockService to avoid holding script lock
  const preExisting = findStudentRegistryRow_(ss, testSn);
  const precomputedPinHash = preExisting ? '' : hashPin_(testSn, testPin);
  const precomputedVerifyHash = preExisting ? '' : hashLastName_(testSn, 'TESTSTUDENT');

  const lock = typeof LockService !== 'undefined' ? LockService.getScriptLock() : null;
  if (lock) lock.waitLock(15000);
  try {
    const regSheet = ensureSheetWithHeaders_(ss, SHOWCASE_CONFIG.SHEETS.STUDENT_REGISTRY, SHOWCASE_CONFIG.HEADERS.STUDENT_REGISTRY);
    const gradeSheet = ensureSheetWithHeaders_(ss, SHOWCASE_CONFIG.SHEETS.GRADE_RECORDS, SHOWCASE_CONFIG.HEADERS.GRADE_RECORDS);

    const existing = findStudentRegistryRow_(ss, testSn);
    let created = false;

    if (!existing) {
      const pinHash = precomputedPinHash || hashPin_(testSn, testPin);
      const verifyHash = precomputedVerifyHash || hashLastName_(testSn, 'TESTSTUDENT');
      regSheet.appendRow([
        testSn, 'ANON-001', 'CS1-4', '', pinHash, '', '', 'ACTIVE', verifyHash
      ]);
      const sampleBreakdown = JSON.stringify({
        lectureWeight: 0.6,
        labWeight: 0.4,
        lectureItems: [
          { label: 'Quizzes', score: 91, max: 100 },
          { label: 'Midterm Exam', score: 93, max: 100 },
          { label: 'Final Exam', score: 92, max: 100 }
        ],
        labItems: [
          { label: 'Lab Exercises', score: 96, max: 100 },
          { label: 'Final Project', score: 94, max: 100 }
        ]
      });
      gradeSheet.appendRow([
        testSn, 'ANON-001', 'CS1-4', 'DCIT 21', 92, 95, 93, 94, 93.2, '1.50', 'PASSED', isoNow_(), sampleBreakdown
      ]);
      created = true;
    }

    refreshPublicShowcaseProjection(ss, { skipLock: true });
    appendAuditLog_(ss, 'ADMIN', 'SEED_TEST_STUDENT', 'OK', created ? 'Created ANON-001' : 'Already exists');

    if (typeof ss.toast === 'function') {
      ss.toast(
        created
          ? 'Sample student added. Sign in with 202600001 and PIN 123456.'
          : 'Sample student 202600001 already exists (PIN 123456).',
        'Grade Portal',
        8
      );
    }
    return { ok: true, created: created, testStudentNumber: testSn, testPin: testPin };
  } finally {
    if (lock) lock.releaseLock();
  }
}

/**
 * Removes the synthetic sample student (`202600001` / `ANON-001`) from Student Registry,
 * Grade Records, Signature Approvals, and refreshes Public Showcase.
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet=} ssArg
 * @returns {{ ok: boolean, removedCount: number }}
 */
function removeSampleStudent(ssArg) {
  const ss = ssArg || (typeof SpreadsheetApp !== 'undefined' ? SpreadsheetApp.getActiveSpreadsheet() : null);
  if (!ss) return { ok: false, removedCount: 0 };

  let oldSampleSigId = '';
  let removedCount = 0;
  const lock = typeof LockService !== 'undefined' ? LockService.getScriptLock() : null;
  if (lock) lock.waitLock(15000);
  try {
    const testSn = '202600001';
    const existingSample = findStudentRegistryRow_(ss, testSn);
    if (existingSample && existingSample.signatureFileId) {
      oldSampleSigId = existingSample.signatureFileId;
    }
    const targets = [
      { name: SHOWCASE_CONFIG.SHEETS.STUDENT_REGISTRY, colIdx: 0 },
      { name: SHOWCASE_CONFIG.SHEETS.GRADE_RECORDS, colIdx: 0 },
      { name: SHOWCASE_CONFIG.SHEETS.SIGNATURE_APPROVALS, colIdx: 2 }
    ];
    targets.forEach(function (t) {
      const sh = ss.getSheetByName(t.name);
      if (!sh || sh.getLastRow() < 2) return;
      const last = sh.getLastRow();
      const vals = sh.getRange(2, t.colIdx + 1, last - 1, 1).getValues();
      for (let i = vals.length - 1; i >= 0; i--) {
        if (normalizeStudentNumber_(vals[i][0]) === testSn) {
          if (typeof sh.deleteRow === 'function') {
            sh.deleteRow(i + 2);
          } else {
            sh.getRange(i + 2, 1, 1, sh.getLastColumn ? sh.getLastColumn() : 9).clearContent();
          }
          removedCount++;
        }
      }
    });
    refreshPublicShowcaseProjection(ss, { skipLock: true });
    appendAuditLog_(ss, 'ADMIN', 'REMOVE_SAMPLE_STUDENT', 'OK', 'Removed=' + removedCount);
    if (typeof ss.toast === 'function') {
      ss.toast(removedCount > 0 ? 'Removed sample student 202600001 (' + removedCount + ' row(s)).' : 'No sample student found.', 'Grade Portal', 6);
    }
  } finally {
    if (lock) lock.releaseLock();
  }
  if (oldSampleSigId) {
    trashDriveSignatureFiles_([oldSampleSigId]);
  }
  return { ok: true, removedCount: removedCount };
}

/**
 * Seeds a thorough pair of isolated DPA/DPO review accounts in dedicated section `DPO-AUDIT`:
 *  1) `202699901` (`ANON-DPO1`, ACTIVE) prompting the instructor for the recipient email
 *     and a strong 6-digit PIN, with two courses (DCIT 26 Lec+Lab with per-item breakdown
 *     + COSC 50 Lec-only INC), sample Attendance Schedule rows, and a sample Grade Inquiry.
 *  2) `202699902` (`ANON-DPO2`, UNCLAIMED, Last Name `REVIEWER`) with 1 course so a DPO
 *     reviewer can test First-Time Sign Up + RA 10173 Privacy Policy consent end-to-end.
 * Pre-computes PBKDF2 hashes outside LockService.getScriptLock().
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet=} ssArg
 * @param {{ email?: string, pin?: string }=} opts
 * @returns {Object}
 */
function seedDpoReviewAccount(ssArg, opts) {
  const ss = ssArg || (typeof SpreadsheetApp !== 'undefined' ? SpreadsheetApp.getActiveSpreadsheet() : null);
  if (!ss) return { ok: false, createdActive: false, createdUnclaimed: false };

  const activeSn = '202699901';
  const activeAlias = 'ANON-DPO1';
  const unclaimedSn = '202699902';
  const unclaimedAlias = 'ANON-DPO2';
  const reviewSection = 'DPO-AUDIT';
  const reviewLastName = 'REVIEWER';

  const preActive = findStudentRegistryRow_(ss, activeSn);
  const preUnclaimed = findStudentRegistryRow_(ss, unclaimedSn);

  let ui = null;
  try {
    if (typeof SpreadsheetApp !== 'undefined' && typeof SpreadsheetApp.getUi === 'function') {
      ui = SpreadsheetApp.getUi();
    }
  } catch (uiCheckErr) {
    ui = null;
  }

  let activeEmail = preActive ? String(preActive.email || '').trim() : '';
  let activePin = '';

  if (!preActive) {
    const settings = loadShowcaseSettings_(ss);
    let defaultEmail = String(settings.instructorEmail || '').trim();
    if (!defaultEmail) {
      try {
        if (typeof Session !== 'undefined' && typeof Session.getActiveUser === 'function') {
          defaultEmail = String(Session.getActiveUser().getEmail() || '').trim();
        }
      } catch (sessErr) {}
    }

    if (opts && opts.email !== undefined) {
      activeEmail = String(opts.email || '').trim().toLowerCase();
    } else if (ui) {
      const emailHint = defaultEmail ? (' (leave blank to use ' + defaultEmail + ')') : '';
      const emailResp = ui.prompt(
        'DPA/DPO Review Account: Recipient Email',
        'Enter the email address that should receive test replies and codes for pre-activated account ' + activeSn + emailHint + ':',
        ui.ButtonSet.OK_CANCEL
      );
      if (emailResp.getSelectedButton() !== ui.Button.OK) {
        return { ok: false, cancelled: true, createdActive: false, createdUnclaimed: false };
      }
      const typedEmail = String(emailResp.getResponseText() || '').trim().toLowerCase();
      activeEmail = typedEmail || defaultEmail.toLowerCase();
    } else {
      activeEmail = (defaultEmail || 'dpo.review@cvsu.edu.ph').toLowerCase();
    }

    if (!activeEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(activeEmail)) {
      const emailErr = 'Please enter a valid email address for the DPA/DPO review account.';
      if (ui) ui.alert('Invalid Email', emailErr, ui.ButtonSet.OK);
      return { ok: false, error: emailErr, createdActive: false, createdUnclaimed: false };
    }

    if (opts && opts.pin !== undefined) {
      activePin = String(opts.pin || '').trim();
    } else if (ui) {
      const pinResp = ui.prompt(
        'DPA/DPO Review Account: 6-Digit PIN',
        'Enter a strong 6-digit numeric PIN for pre-activated account ' + activeSn + ' (avoid 123456 or repeating digits):',
        ui.ButtonSet.OK_CANCEL
      );
      if (pinResp.getSelectedButton() !== ui.Button.OK) {
        return { ok: false, cancelled: true, createdActive: false, createdUnclaimed: false };
      }
      activePin = String(pinResp.getResponseText() || '').trim();
    } else {
      activePin = '482910';
    }

    if (!/^\d{6}$/.test(activePin) || isWeakStudentPin_(activePin, activeSn)) {
      const pinErr = 'Please enter a strong 6-digit numeric PIN (avoid repeating digits, 123456, or part of 202699901).';
      if (ui) ui.alert('Invalid PIN', pinErr, ui.ButtonSet.OK);
      return { ok: false, error: pinErr, createdActive: false, createdUnclaimed: false };
    }
  }

  // Pre-compute expensive PBKDF2 hashes outside LockService
  const preActivePinHash = preActive ? '' : hashPin_(activeSn, activePin);
  const preActiveVerifyHash = preActive ? '' : hashLastName_(activeSn, reviewLastName);
  const preUnclaimedVerifyHash = preUnclaimed ? '' : hashLastName_(unclaimedSn, reviewLastName);

  let createdActive = false;
  let createdUnclaimed = false;

  const lock = typeof LockService !== 'undefined' ? LockService.getScriptLock() : null;
  if (lock) lock.waitLock(15000);
  try {
    const regSheet = ensureSheetWithHeaders_(ss, SHOWCASE_CONFIG.SHEETS.STUDENT_REGISTRY, SHOWCASE_CONFIG.HEADERS.STUDENT_REGISTRY);
    const gradeSheet = ensureSheetWithHeaders_(ss, SHOWCASE_CONFIG.SHEETS.GRADE_RECORDS, SHOWCASE_CONFIG.HEADERS.GRADE_RECORDS);
    const attSheet = ensureSheetWithHeaders_(ss, SHOWCASE_CONFIG.SHEETS.ATTENDANCE_SCHEDULE, SHOWCASE_CONFIG.HEADERS.ATTENDANCE_SCHEDULE);
    const fbSheet = ensureSheetWithHeaders_(ss, SHOWCASE_CONFIG.SHEETS.FEEDBACK, SHOWCASE_CONFIG.HEADERS.FEEDBACK);

    const nowIso = isoNow_();

    if (!findStudentRegistryRow_(ss, activeSn)) {
      const pinHash = preActivePinHash || hashPin_(activeSn, activePin);
      const verifyHash = preActiveVerifyHash || hashLastName_(activeSn, reviewLastName);
      regSheet.appendRow([
        activeSn, activeAlias, reviewSection, activeEmail, pinHash, '', '', 'ACTIVE', verifyHash
      ]);

      const dcit26Breakdown = JSON.stringify({
        lectureWeight: 0.6,
        labWeight: 0.4,
        lectureItems: [
          {
            label: 'Attendance (10%)', score: 10, max: 10, raw: 20, rawMax: 20,
            items: [
              { label: 'Midterm Attendance', score: 10, max: 10 },
              { label: 'Finals Attendance', score: 10, max: 10 }
            ]
          },
          {
            label: 'Class Participation (10%)', score: 10, max: 10, raw: 20, rawMax: 20,
            items: [
              { label: 'Midterm Participation', score: 10, max: 10 },
              { label: 'Finals Participation', score: 10, max: 10 }
            ]
          },
          {
            label: 'Quizzes / Long Exams (15%)', score: 11.67, max: 15, raw: 70, rawMax: 90,
            items: [
              { label: 'Long Quiz #1', score: 23, max: 30 },
              { label: 'Long Quiz #2', score: 47, max: 60 }
            ]
          },
          {
            label: 'Outputs / Portfolio (25%)', score: 24.58, max: 25, raw: 59, rawMax: 60,
            items: [
              { label: 'Midterm Output #1', score: 20, max: 20 },
              { label: 'Midterm Output #2', score: 19, max: 20 },
              { label: 'Finals Output #1', score: 20, max: 20 }
            ]
          },
          { label: 'Midterm Exam (20%)', score: 20, max: 20, raw: 110, rawMax: 110 },
          { label: 'Final Exam (20%)', score: 16.6, max: 20, raw: 83, rawMax: 100 }
        ],
        labItems: [
          {
            label: 'Attendance / Participation (20%)', score: 20, max: 20, raw: 20, rawMax: 20,
            items: [
              { label: 'Midterm Lab Attendance', score: 10, max: 10 },
              { label: 'Finals Lab Attendance', score: 10, max: 10 }
            ]
          },
          {
            label: 'Laboratory Reports (50%)', score: 50, max: 50, raw: 400, rawMax: 400,
            items: [
              { label: 'Lab Activity #1', score: 100, max: 100 },
              { label: 'Lab Activity #2', score: 100, max: 100 },
              { label: 'Lab Activity #3', score: 100, max: 100 },
              { label: 'Lab Activity #4', score: 100, max: 100 }
            ]
          },
          {
            label: 'Practical Exam (30%)', score: 28.3, max: 30, raw: 283, rawMax: 300,
            items: [
              { label: 'Midterm Practical Exam', score: 100, max: 100 },
              { label: 'Finals Practical Exam #1', score: 100, max: 100 },
              { label: 'Finals Practical Exam #2', score: 83, max: 100 }
            ]
          }
        ]
      });

      const cosc50Breakdown = JSON.stringify({
        lectureWeight: 1.0,
        labWeight: 0,
        lectureItems: [
          { label: 'Attendance (10%)', score: 9.5, max: 10, raw: 19, rawMax: 20 },
          { label: 'Quizzes / Long Exams (25%)', score: 20, max: 25, raw: 80, rawMax: 100 },
          { label: 'Outputs / Portfolio (25%)', score: 12.5, max: 25, raw: 50, rawMax: 100 },
          { label: 'Midterm Exam (20%)', score: 16, max: 20, raw: 80, rawMax: 100 },
          { label: 'Final Exam (20%)', score: 0, max: 20, raw: 0, rawMax: 100 }
        ],
        labItems: []
      });

      const activeGradeRows = [
        [activeSn, activeAlias, reviewSection, 'DCIT 26', 92.85, 98.3, 94.5, 95.5, 95.03, '1.25', 'PASSED', nowIso, dcit26Breakdown],
        [activeSn, activeAlias, reviewSection, 'COSC 50', 58, '', 68, 48, 58, 'INC', 'Lacks Requirements', nowIso, cosc50Breakdown]
      ];
      gradeSheet.getRange(gradeSheet.getLastRow() + 1, 1, activeGradeRows.length, activeGradeRows[0].length).setValues(activeGradeRows);
      createdActive = true;
    }

    if (!findStudentRegistryRow_(ss, unclaimedSn)) {
      const verifyHash2 = preUnclaimedVerifyHash || hashLastName_(unclaimedSn, reviewLastName);
      regSheet.appendRow([
        unclaimedSn, unclaimedAlias, reviewSection, '', '', '', '', 'UNCLAIMED', verifyHash2
      ]);
      const dcit21Breakdown = JSON.stringify({
        lectureWeight: 0.6,
        labWeight: 0.4,
        lectureItems: [
          { label: 'Quizzes (20%)', score: 18, max: 20, raw: 90, rawMax: 100 },
          { label: 'Midterm Exam (40%)', score: 35.2, max: 40, raw: 88, rawMax: 100 },
          { label: 'Final Exam (40%)', score: 36, max: 40, raw: 90, rawMax: 100 }
        ],
        labItems: [
          { label: 'Laboratory Exercises (60%)', score: 54.6, max: 60, raw: 91, rawMax: 100 },
          { label: 'Practical Exam (40%)', score: 36.8, max: 40, raw: 92, rawMax: 100 }
        ]
      });
      gradeSheet.appendRow([
        unclaimedSn, unclaimedAlias, reviewSection, 'DCIT 21', 89.2, 91.4, 89.5, 90.7, 90.08, '1.75', 'PASSED', nowIso, dcit21Breakdown
      ]);
      createdUnclaimed = true;
    }

    // Seed isolated Attendance Schedule rows for DPO-AUDIT if not already present
    let hasDpoAtt = false;
    if (attSheet.getLastRow() >= 2) {
      const attSecs = attSheet.getRange(2, 1, attSheet.getLastRow() - 1, 1).getValues();
      for (let i = 0; i < attSecs.length; i++) {
        if (String(attSecs[i][0] || '').trim().toUpperCase() === reviewSection) {
          hasDpoAtt = true;
          break;
        }
      }
    }
    if (!hasDpoAtt) {
      const dpoAttRows = [
        [reviewSection, 'ATTENDANCE_SEPTEMBER', 'September', 'WEEK 1', 1, 'Sep 01', 'ACTIVE', 'DPA/DPO review session'],
        [reviewSection, 'ATTENDANCE_SEPTEMBER', 'September', 'WEEK 2', 1, 'Sep 08', 'ACTIVE', 'DPA/DPO review session']
      ];
      attSheet.getRange(attSheet.getLastRow() + 1, 1, dpoAttRows.length, dpoAttRows[0].length).setValues(dpoAttRows);
    }

    // Seed isolated Grade Inquiry row in Feedback if not already present
    let hasDpoFb = false;
    if (fbSheet.getLastRow() >= 2) {
      const fbSenders = fbSheet.getRange(2, 5, fbSheet.getLastRow() - 1, 1).getValues();
      for (let i = 0; i < fbSenders.length; i++) {
        if (String(fbSenders[i][0] || '').trim().toUpperCase() === activeAlias) {
          hasDpoFb = true;
          break;
        }
      }
    }
    if (!hasDpoFb) {
      fbSheet.appendRow([
        nowIso,
        'Grade Inquiry',
        '',
        '[Course: DCIT 26 | Concern: Score Computation | Component: Overall Grade]\nSample DPA/DPO review inquiry to verify anonymized sender display, inline grade lookup, and direct reply flow.',
        activeAlias,
        reviewSection,
        'NEW'
      ]);
    }

    refreshPublicShowcaseProjection(ss, { skipLock: true });
    appendAuditLog_(
      ss,
      'ADMIN',
      'SEED_DPO_REVIEW',
      'OK',
      (createdActive || createdUnclaimed)
        ? ('Provisioned ' + activeAlias + ' & ' + unclaimedAlias + ' in ' + reviewSection)
        : 'Review accounts already exist'
    );
  } finally {
    if (lock) lock.releaseLock();
  }

  const compliance = runDpoComplianceCheck(ss, { silent: true });
  const pinSummary = createdActive ? activePin : '(existing PIN preserved; remove and re-add to change)';
  const summaryMsg = [
    'DPA/DPO Review Accounts Ready (Section: ' + reviewSection + ')',
    '',
    '1) Pre-Activated Student Account (Grades, Breakdown, Sign Docs, Inquiry):',
    '   Student Number: ' + activeSn,
    '   PIN: ' + pinSummary,
    '   Email (masked in UI): ' + (activeEmail || '(not set)'),
    '   Alias: ' + activeAlias + ' (DCIT 26: 1.25 PASSED, COSC 50: INC)',
    '',
    '2) Unclaimed Signup Account (First-Time Sign Up + RA 10173 Consent):',
    '   Student Number: ' + unclaimedSn,
    '   Section: ' + reviewSection,
    '   Last Name: ' + reviewLastName,
    '   Alias: ' + unclaimedAlias + ' (DCIT 21: 1.75 PASSED)',
    '',
    'DPA/DPO Compliance Check: ' + compliance.passCount + '/' + compliance.checks.length + ' PASS' +
      (compliance.warnCount ? (', ' + compliance.warnCount + ' WARN') : '') +
      (compliance.failCount ? (', ' + compliance.failCount + ' FAIL') : '') + '.',
    'Use Tools & Maintenance -> Remove DPA/DPO Review Accounts when finished.'
  ].join('\n');

  try {
    if (ui) {
      ui.alert('DPA/DPO Review Accounts', summaryMsg, ui.ButtonSet.OK);
    } else if (typeof ss.toast === 'function') {
      ss.toast('DPA/DPO review accounts ready: ' + activeSn + ' and ' + unclaimedSn + ' (UNCLAIMED).', 'Grade Portal', 8);
    }
  } catch (uiErr) {
    if (typeof ss.toast === 'function') {
      ss.toast('DPA/DPO review accounts ready: ' + activeSn + ' and ' + unclaimedSn + ' (UNCLAIMED).', 'Grade Portal', 8);
    }
  }

  return {
    ok: true,
    createdActive: createdActive,
    createdUnclaimed: createdUnclaimed,
    activeAccount: {
      studentNumber: activeSn,
      aliasCode: activeAlias,
      section: reviewSection,
      email: activeEmail,
      pin: activePin
    },
    unclaimedAccount: {
      studentNumber: unclaimedSn,
      aliasCode: unclaimedAlias,
      section: reviewSection,
      lastName: reviewLastName
    },
    compliance: compliance
  };
}

/**
 * Removes both DPA/DPO review accounts (`202699901`, `202699902`) and all `DPO-AUDIT`
 * rows across Student Registry, Grade Records, Signature Approvals, Attendance Schedule,
 * and Feedback, disposes any uploaded Drive signature files, and refreshes Public Showcase.
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet=} ssArg
 * @returns {{ ok: boolean, removedCount: number }}
 */
function removeDpoReviewAccount(ssArg) {
  const ss = ssArg || (typeof SpreadsheetApp !== 'undefined' ? SpreadsheetApp.getActiveSpreadsheet() : null);
  if (!ss) return { ok: false, removedCount: 0 };

  const reviewSns = { '202699901': true, '202699902': true };
  const reviewAliases = { 'ANON-DPO1': true, 'ANON-DPO2': true };
  const reviewSection = 'DPO-AUDIT';
  const sigIdsToTrash = [];
  let removedCount = 0;

  const lock = typeof LockService !== 'undefined' ? LockService.getScriptLock() : null;
  if (lock) lock.waitLock(15000);
  try {
    Object.keys(reviewSns).forEach(function (sn) {
      const existing = findStudentRegistryRow_(ss, sn);
      if (existing && existing.signatureFileId) {
        sigIdsToTrash.push(existing.signatureFileId);
      }
    });

    const deleteMatchingRows = function (sheetName, predicate) {
      const sh = ss.getSheetByName(sheetName);
      if (!sh || sh.getLastRow() < 2) return;
      const lastRow = sh.getLastRow();
      const lastCol = typeof sh.getLastColumn === 'function' ? sh.getLastColumn() : 9;
      const rows = sh.getRange(2, 1, lastRow - 1, lastCol).getValues();
      for (let i = rows.length - 1; i >= 0; i--) {
        if (predicate(rows[i])) {
          if (typeof sh.deleteRow === 'function') {
            sh.deleteRow(i + 2);
          } else {
            sh.getRange(i + 2, 1, 1, lastCol).clearContent();
          }
          removedCount++;
        }
      }
    };

    deleteMatchingRows(SHOWCASE_CONFIG.SHEETS.STUDENT_REGISTRY, function (r) {
      return Boolean(reviewSns[normalizeStudentNumber_(r[0])]) || String(r[2] || '').trim().toUpperCase() === reviewSection;
    });
    deleteMatchingRows(SHOWCASE_CONFIG.SHEETS.GRADE_RECORDS, function (r) {
      return Boolean(reviewSns[normalizeStudentNumber_(r[0])]) || String(r[2] || '').trim().toUpperCase() === reviewSection;
    });
    deleteMatchingRows(SHOWCASE_CONFIG.SHEETS.SIGNATURE_APPROVALS, function (r) {
      return Boolean(reviewSns[normalizeStudentNumber_(r[2])]) || String(r[3] || '').trim().toUpperCase() === reviewSection;
    });
    deleteMatchingRows(SHOWCASE_CONFIG.SHEETS.ATTENDANCE_SCHEDULE, function (r) {
      return String(r[0] || '').trim().toUpperCase() === reviewSection;
    });
    deleteMatchingRows(SHOWCASE_CONFIG.SHEETS.FEEDBACK, function (r) {
      const sender = String(r[4] || '').trim().toUpperCase();
      const sec = String(r[5] || '').trim().toUpperCase();
      return Boolean(reviewAliases[sender]) || sec === reviewSection;
    });

    refreshPublicShowcaseProjection(ss, { skipLock: true });
    appendAuditLog_(ss, 'ADMIN', 'REMOVE_DPO_REVIEW', 'OK', 'Removed=' + removedCount);
    if (typeof ss.toast === 'function') {
      ss.toast(
        removedCount > 0
          ? 'Removed DPA/DPO review accounts and records (' + removedCount + ' row(s)).'
          : 'No DPA/DPO review records found.',
        'Grade Portal',
        6
      );
    }
  } finally {
    if (lock) lock.releaseLock();
  }

  if (sigIdsToTrash.length) {
    trashDriveSignatureFiles_(sigIdsToTrash);
  }
  return { ok: true, removedCount: removedCount };
}

/**
 * Runs a 7-point RA 10173 / DPA / DPO compliance check against the live workbook:
 *  1) Public Showcase privacy scan (0 student numbers, 0 emails, 0 forbidden PII headers)
 *  2) Student PIN encryption scan (0 plaintext PINs)
 *  3) Tamper-evident Audit Log HMAC chain verification
 *  4) Feedback sender privacy scan (0 raw student numbers or emails)
 *  5) Authentication, email domain, and lockout controls
 *  6) Drive signature folder and disposal queue hygiene
 *  7) Workbook sharing access posture (flags ANYONE / ANYONE_WITH_LINK)
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet=} ssArg
 * @param {{ silent?: boolean }=} opts
 * @returns {{ ok: boolean, passCount: number, warnCount: number, failCount: number, checks: Array<{ name: string, status: string, detail: string }> }}
 */
function runDpoComplianceCheck(ssArg, opts) {
  const ss = ssArg || (typeof SpreadsheetApp !== 'undefined' ? SpreadsheetApp.getActiveSpreadsheet() : null);
  if (!ss) return { ok: false, passCount: 0, warnCount: 0, failCount: 1, checks: [] };

  const silent = Boolean(opts && opts.silent);
  const settings = loadShowcaseSettings_(ss);
  const checks = [];

  // 1. Public Showcase Privacy Scan
  const pubSh = ss.getSheetByName(SHOWCASE_CONFIG.SHEETS.PUBLIC_SHOWCASE);
  let pubLeaks = 0;
  let pubHeaderIssues = 0;
  if (pubSh && pubSh.getLastRow() >= 1) {
    const pubLastCol = Math.max(1, typeof pubSh.getLastColumn === 'function' ? pubSh.getLastColumn() : SHOWCASE_CONFIG.HEADERS.PUBLIC_SHOWCASE.length);
    const pubHeaders = pubSh.getRange(1, 1, 1, pubLastCol).getValues()[0];
    pubHeaders.forEach(function (h) {
      const low = String(h || '').trim().toLowerCase();
      if (/student\s*number|full\s*name|last\s*name|first\s*name|email|pin|phone|contact/.test(low)) {
        pubHeaderIssues++;
      }
    });
    if (pubSh.getLastRow() >= 2) {
      const pubScanRows = Math.min(pubSh.getLastRow() - 1, SHOWCASE_CONFIG.MAX_BOUNDED_ROW);
      const pubVals = pubSh.getRange(2, 1, pubScanRows, pubLastCol).getValues();
      for (let i = 0; i < pubVals.length; i++) {
        const joined = pubVals[i].join(' ');
        if (/\b20\d{7}\b/.test(joined) || /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i.test(joined)) {
          pubLeaks++;
        }
      }
    }
  }
  checks.push({
    name: 'Public Showcase Privacy Scan',
    status: (pubLeaks === 0 && pubHeaderIssues === 0) ? 'PASS' : 'FAIL',
    detail: (pubLeaks === 0 && pubHeaderIssues === 0)
      ? 'Zero student numbers, emails, or personal-data columns found on Public Showcase.'
      : ('Found ' + pubHeaderIssues + ' restricted header(s) and ' + pubLeaks + ' row(s) with possible student number or email.')
  });

  // 2. Student PIN Encryption Scan
  let plaintextPins = 0;
  const regSh = ss.getSheetByName(SHOWCASE_CONFIG.SHEETS.STUDENT_REGISTRY);
  const regScanRows = regSh && regSh.getLastRow() >= 2 ? Math.min(regSh.getLastRow() - 1, SHOWCASE_CONFIG.MAX_BOUNDED_ROW) : 0;
  if (regScanRows > 0) {
    regSh.getRange(2, 5, regScanRows, 1).getValues().forEach(function (r) {
      const v = String(r[0] || '').trim();
      if (v && !/^(?:v3:\d+\$[a-f0-9]{16,64}\$[a-f0-9]{64}|(?:v2:)?[a-f0-9]{64})$/i.test(v)) plaintextPins++;
    });
  }
  checks.push({
    name: 'Student PIN Encryption',
    status: plaintextPins === 0 ? 'PASS' : 'FAIL',
    detail: plaintextPins === 0
      ? 'All stored student PINs use salted cryptographic hashes.'
      : (plaintextPins + ' plaintext PIN(s) detected. Run Tools & Maintenance -> Encrypt Plaintext PINs.')
  });

  // 3. Tamper-Evident Audit Log Chain
  const chainRes = verifyAuditLogChain_(ss);
  checks.push({
    name: 'Audit Log Integrity Chain',
    status: chainRes.ok ? 'PASS' : 'FAIL',
    detail: chainRes.ok
      ? ('Verified ' + chainRes.checked + ' sealed audit entr' + (chainRes.checked === 1 ? 'y' : 'ies') + ' with zero tampering.')
      : ('Tampered or broken HMAC chain at Audit Log row(s): ' + chainRes.brokenRows.slice(0, 10).join(', '))
  });

  // 4. Feedback & Inquiry Sender Privacy Scan
  const fbSh = ss.getSheetByName(SHOWCASE_CONFIG.SHEETS.FEEDBACK);
  let fbSenderLeaks = 0;
  if (fbSh && fbSh.getLastRow() >= 2) {
    const fbScanRows = Math.min(fbSh.getLastRow() - 1, SHOWCASE_CONFIG.MAX_BOUNDED_ROW);
    fbSh.getRange(2, 5, fbScanRows, 1).getValues().forEach(function (r) {
      const sender = String(r[0] || '').trim();
      if (/\b20\d{7}\b/.test(sender) || /@/.test(sender)) fbSenderLeaks++;
    });
  }
  checks.push({
    name: 'Feedback Sender Anonymization',
    status: fbSenderLeaks === 0 ? 'PASS' : 'FAIL',
    detail: fbSenderLeaks === 0
      ? 'All Feedback and Grade Inquiry rows use anonymized alias codes or Anonymous.'
      : (fbSenderLeaks + ' Feedback row(s) contain a student number or email in Sender Code.')
  });

  // 5. Auth, Email Domain & Lockout Controls
  let hasAdminPasscode = false;
  try {
    if (typeof PropertiesService !== 'undefined') {
      hasAdminPasscode = Boolean(PropertiesService.getScriptProperties().getProperty('SHOWCASE_ADMIN_PASSCODE_HASH'));
    }
  } catch (e) {}
  const domainOk = Boolean(settings.allowedEmailDomain && String(settings.allowedEmailDomain).trim());
  const lockoutMax = Number(settings.pinLockoutMaxAttempts || 0);
  const lockoutSec = Number(settings.pinLockoutSeconds || 0);
  const lockoutOk = lockoutMax > 0 && lockoutSec > 0;
  const authIssues = [];
  if (!hasAdminPasscode) authIssues.push('Admin Passcode not configured');
  if (!domainOk) authIssues.push('allowedEmailDomain not set');
  if (!lockoutOk) authIssues.push('login lockout disabled');
  checks.push({
    name: 'Authentication & Lockout Controls',
    status: authIssues.length === 0 ? 'PASS' : 'WARN',
    detail: authIssues.length === 0
      ? ('Admin passcode hashed, email domain restricted to ' + settings.allowedEmailDomain + ', lockout after ' + lockoutMax + ' failed attempts (' + Math.round(lockoutSec / 60) + ' min).')
      : ('Needs attention: ' + authIssues.join('; ') + '.')
  });

  // 6. Drive Signature Folder & Disposal Queue
  let driveStatus = 'PASS';
  let driveDetail = 'Auto-provisioned on first upload.';
  if (settings.signatureDriveFolderId && typeof DriveApp !== 'undefined' && typeof DriveApp.getFolderById === 'function') {
    try {
      const folder = DriveApp.getFolderById(settings.signatureDriveFolderId);
      if (folder && typeof folder.isTrashed === 'function' && folder.isTrashed()) {
        driveStatus = 'FAIL';
        driveDetail = 'Configured signature folder is in Google Drive Trash.';
      } else {
        driveDetail = 'Private Drive folder accessible (' + (folder && folder.getName ? folder.getName() : settings.signatureDriveFolderId) + ').';
      }
    } catch (err) {
      driveStatus = 'FAIL';
      driveDetail = 'Unable to access configured signature folder ID.';
    }
  }
  const queuedTrash = typeof getPendingDriveTrashCount_ === 'function' ? getPendingDriveTrashCount_() : 0;
  if (queuedTrash > 0) {
    if (driveStatus === 'PASS') driveStatus = 'WARN';
    driveDetail += ' ' + queuedTrash + ' old signature file(s) queued for disposal.';
  }
  checks.push({
    name: 'Signature Storage & Disposal',
    status: driveStatus,
    detail: driveDetail
  });

  // 7. Workbook Sharing Posture (RA 10173 Organizational / Access Control)
  let shareStatus = 'PASS';
  let shareDetail = 'Unable to inspect Drive sharing in this runtime; verify manually that the spreadsheet is Restricted.';
  if (typeof DriveApp !== 'undefined' && typeof DriveApp.getFileById === 'function' && typeof ss.getId === 'function') {
    try {
      const ssId = ss.getId();
      if (ssId) {
        const file = DriveApp.getFileById(ssId);
        if (file && typeof file.getSharingAccess === 'function') {
          const access = String(file.getSharingAccess() || '').toUpperCase();
          if (access.indexOf('ANYONE') !== -1) {
            shareStatus = 'FAIL';
            shareDetail = 'Workbook sharing is set to ' + access + '. Change Google Sheet sharing to Restricted immediately.';
          } else if (access.indexOf('DOMAIN') !== -1) {
            shareStatus = 'WARN';
            shareDetail = 'Workbook sharing is domain-wide (' + access + '). Restrict sharing to the class instructor only.';
          } else {
            shareStatus = 'PASS';
            shareDetail = 'Workbook sharing access is Restricted (' + (access || 'PRIVATE') + ').';
          }
        }
      }
    } catch (shareErr) {
      shareStatus = 'WARN';
      shareDetail = 'Could not read workbook sharing posture; verify manually that sharing is set to Restricted.';
    }
  }
  checks.push({
    name: 'Workbook Sharing Posture',
    status: shareStatus,
    detail: shareDetail
  });

  let passCount = 0;
  let warnCount = 0;
  let failCount = 0;
  checks.forEach(function (c) {
    if (c.status === 'PASS') passCount++;
    else if (c.status === 'WARN') warnCount++;
    else failCount++;
  });

  const overallOk = failCount === 0;
  appendAuditLog_(
    ss,
    'ADMIN',
    'DPO_COMPLIANCE_CHECK',
    overallOk ? 'OK' : 'WARN',
    'PASS=' + passCount + ' WARN=' + warnCount + ' FAIL=' + failCount
  );

  if (!silent) {
    const lines = [
      'RA 10173 / DPA / DPO Compliance Check',
      'Summary: ' + passCount + ' PASS, ' + warnCount + ' WARN, ' + failCount + ' FAIL',
      ''
    ].concat(checks.map(function (c, i) {
      return (i + 1) + '. [' + c.status + '] ' + c.name + ': ' + c.detail;
    }));
    try {
      if (typeof SpreadsheetApp !== 'undefined' && typeof SpreadsheetApp.getUi === 'function') {
        SpreadsheetApp.getUi().alert('DPA/DPO Compliance Check', lines.join('\n'), SpreadsheetApp.getUi().ButtonSet.OK);
      } else if (typeof ss.toast === 'function') {
        ss.toast('DPA/DPO check: ' + passCount + ' PASS, ' + warnCount + ' WARN, ' + failCount + ' FAIL.', 'Grade Portal', 8);
      }
    } catch (uiErr) {
      if (typeof ss.toast === 'function') {
        ss.toast('DPA/DPO check: ' + passCount + ' PASS, ' + warnCount + ' WARN, ' + failCount + ' FAIL.', 'Grade Portal', 8);
      }
    }
  }

  return {
    ok: overallOk,
    passCount: passCount,
    warnCount: warnCount,
    failCount: failCount,
    checks: checks
  };
}

/**
 * Returns Audit Log row utilization and whether trimming is recommended (>2,500 rows).
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet=} ssArg
 * @returns {{ rowCount: number, threshold: number, needsTrim: boolean }}
 */
function getAuditLogHealth_(ssArg) {
  const ss = ssArg || (typeof SpreadsheetApp !== 'undefined' ? SpreadsheetApp.getActiveSpreadsheet() : null);
  const sh = ss ? ss.getSheetByName(SHOWCASE_CONFIG.SHEETS.AUDIT_LOG) : null;
  const rowCount = sh && sh.getLastRow() >= 2 ? (sh.getLastRow() - 1) : 0;
  return { rowCount: rowCount, threshold: 2500, needsTrim: rowCount > 2500 };
}

/**
 * Keeps the Audit Log lean by retaining the newest 2,000 entries and deleting older rows.
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet=} ssArg
 * @returns {{ ok: boolean, trimmedCount: number }}
 */
function trimOldAuditLog(ssArg) {
  const ss = ssArg || (typeof SpreadsheetApp !== 'undefined' ? SpreadsheetApp.getActiveSpreadsheet() : null);
  if (!ss) return { ok: false, trimmedCount: 0 };
  const lock = typeof LockService !== 'undefined' ? LockService.getScriptLock() : null;
  if (lock) lock.waitLock(15000);
  try {
    const sh = ss.getSheetByName(SHOWCASE_CONFIG.SHEETS.AUDIT_LOG);
    if (!sh || sh.getLastRow() <= 2001) {
      if (typeof ss.toast === 'function') ss.toast('Audit Log is already under 2,000 rows.', 'Grade Portal', 5);
      return { ok: true, trimmedCount: 0 };
    }
    const excess = sh.getLastRow() - 2001;
    // Save the last trimmed row's HMAC seal as the new genesis anchor so Audit Log chain stays intact
    if (typeof PropertiesService !== 'undefined') {
      try {
        const anchorVals = sh.getRange(excess + 1, 5, 1, 1).getValues();
        const anchorDetail = String((anchorVals && anchorVals[0] && anchorVals[0][0]) || '');
        const am = anchorDetail.match(/#h:[0-9a-f]{16}$/i);
        if (am) PropertiesService.getScriptProperties().setProperty('SHOWCASE_AUDIT_GENESIS_SEAL', am[0]);
      } catch (e) {}
    }
    if (typeof sh.deleteRows === 'function') {
      sh.deleteRows(2, excess);
    }
    appendAuditLog_(ss, 'ADMIN', 'TRIM_AUDIT_LOG', 'OK', 'Trimmed=' + excess);
    if (typeof ss.toast === 'function') ss.toast('Trimmed ' + excess + ' older audit row(s).', 'Grade Portal', 5);
    return { ok: true, trimmedCount: excess };
  } finally {
    if (lock) lock.releaseLock();
  }
}

/**
 * Batch-hashes any plaintext PINs in `Student Registry` Col E (`PIN Hash`).
 * Idempotent: skips cells that are already 64-char hex SHA-256 HMAC digests.
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet=} ssArg
 * @returns {{ ok: boolean, hashedCount: number, skippedCount: number }}
 */
function hashPlaintextPinsInRegistry(ssArg) {
  const ss = ssArg || (typeof SpreadsheetApp !== 'undefined' ? SpreadsheetApp.getActiveSpreadsheet() : null);
  if (!ss) return { ok: false, hashedCount: 0, skippedCount: 0 };

  const preSheet = ss.getSheetByName(SHOWCASE_CONFIG.SHEETS.STUDENT_REGISTRY);
  if (!preSheet || preSheet.getLastRow() < 2) {
    return { ok: true, hashedCount: 0, skippedCount: 0 };
  }
  // Pre-compute key-stretched PIN hashes outside LockService to avoid long lock holds
  const preRowCount = Math.min(preSheet.getLastRow() - 1, SHOWCASE_CONFIG.MAX_BOUNDED_ROW);
  const preRows = preSheet.getRange(2, 1, preRowCount, 5).getValues();
  const computedBySn = {};
  const startedMs = Date.now();
  let stoppedForTimeBudget = false;
  for (let p = 0; p < preRows.length; p++) {
    if (Date.now() - startedMs > 240000) {
      stoppedForTimeBudget = true;
      break;
    }
    const sn = normalizeStudentNumber_(preRows[p][0]);
    const rawPin = String(preRows[p][4] === null || preRows[p][4] === undefined ? '' : preRows[p][4]).trim();
    if (sn && rawPin && !/^(?:v3:\d+\$[a-f0-9]{16,64}\$[a-f0-9]{64}|(?:v2:)?[a-f0-9]{64})$/i.test(rawPin)) {
      computedBySn[sn + '::' + rawPin] = hashPin_(sn, rawPin);
    }
  }

  const lock = typeof LockService !== 'undefined' ? LockService.getScriptLock() : null;
  if (lock) lock.waitLock(15000);
  try {
    const sheet = ss.getSheetByName(SHOWCASE_CONFIG.SHEETS.STUDENT_REGISTRY);
    if (!sheet || sheet.getLastRow() < 2) {
      return { ok: true, hashedCount: 0, skippedCount: 0 };
    }

    const rowCount = Math.min(sheet.getLastRow() - 1, SHOWCASE_CONFIG.MAX_BOUNDED_ROW);
    const rows = sheet.getRange(2, 1, rowCount, 5).getValues();
    let hashedCount = 0;
    let skippedCount = 0;
    const pinColOut = [];

    for (let i = 0; i < rows.length; i++) {
      const sn = normalizeStudentNumber_(rows[i][0]);
      const rawPin = String(rows[i][4] === null || rows[i][4] === undefined ? '' : rows[i][4]).trim();
      if (!sn || !rawPin) {
        pinColOut.push([rawPin]);
        skippedCount++;
      } else if (/^(?:v3:\d+\$[a-f0-9]{16,64}\$[a-f0-9]{64}|(?:v2:)?[a-f0-9]{64})$/i.test(rawPin)) {
        pinColOut.push([rawPin]);
        skippedCount++;
      } else if (computedBySn[sn + '::' + rawPin]) {
        pinColOut.push([computedBySn[sn + '::' + rawPin]]);
        hashedCount++;
      } else if (stoppedForTimeBudget) {
        // Defer remaining rows to next run instead of hashing inside LockService
        pinColOut.push([rawPin]);
        skippedCount++;
      } else {
        pinColOut.push([hashPin_(sn, rawPin)]);
        hashedCount++;
      }
    }

    if (hashedCount > 0) {
      sheet.getRange(2, 5, rowCount, 1).setValues(pinColOut);
      appendAuditLog_(ss, 'ADMIN', 'HASH_PLAINTEXT_PINS', 'OK', 'Hashed=' + hashedCount);
    }

    if (typeof ss.toast === 'function') {
      ss.toast('Encrypted ' + hashedCount + ' PIN(s) (' + skippedCount + ' unchanged).', 'Grade Portal', 6);
    }
    return { ok: true, hashedCount: hashedCount, skippedCount: skippedCount };
  } finally {
    if (lock) lock.releaseLock();
  }
}

/**
 * Builds the JSON export array of APPROVED rows from `Signature Approvals`
 * for the local `npm run stamp-docs` CLI.
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} ss
 * @returns {Array<Object>}
 */
function buildApprovalsExportPayload_(ss) {
  if (!ss) return [];
  const sheet = ss.getSheetByName(SHOWCASE_CONFIG.SHEETS.SIGNATURE_APPROVALS);
  if (!sheet || sheet.getLastRow() < 2) return [];
  const count = Math.min(sheet.getLastRow() - 1, SHOWCASE_CONFIG.MAX_APPROVAL_ROWS);
  const rows = sheet.getRange(2, 1, count, 9).getValues();
  const out = [];
  rows.forEach(function (r) {
    const status = String(r[7] || '').trim().toUpperCase();
    if (status !== 'APPROVED') return;
    out.push({
      approvalId: String(r[0] || '').trim(),
      studentNumber: normalizeStudentNumber_(r[2]),
      section: String(r[3] || '').trim(),
      docType: String(r[4] || '').trim(),
      cellKey: String(r[5] || '').trim(),
      signatureFileId: String(r[6] || '').trim(),
      status: status
    });
  });
  return out;
}

/**
 * Opens an Admin modal dialog with copy-ready JSON for `SIGNED_OUTPUT/approvals.json`.
 */
function showApprovalsJsonExportModal() {
  if (typeof SpreadsheetApp === 'undefined' || typeof HtmlService === 'undefined') return;
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const items = buildApprovalsExportPayload_(ss);
  const jsonText = JSON.stringify(items, null, 2)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
  const html = HtmlService.createHtmlOutput(
    '<div style="font-family:system-ui,sans-serif;padding:10px;">' +
    '<p style="margin:0 0 8px;font-size:13px;">Found <b>' + items.length + '</b> approved cell(s). Tip: you can stamp Word files directly in Chrome via <b>Web Admin -> Import &amp; Stamp</b>, or save this JSON for offline batch stamping.</p>' +
    '<textarea id="j" style="width:100%;height:310px;font-family:monospace;font-size:12px;border:1px solid #cbd5e1;border-radius:6px;padding:6px;">' + jsonText + '</textarea>' +
    '<div style="margin-top:10px;text-align:right;"><button id="copyJsonBtn" style="padding:7px 14px;background:#0f766e;color:#fff;border:none;border-radius:6px;cursor:pointer;font-weight:600;font-size:12px;">Copy JSON</button></div>' +
    '<script>document.getElementById("copyJsonBtn").addEventListener("click",function(){var btn=this,ta=document.getElementById("j");function done(){btn.textContent="Copied!";}if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(ta.value).then(done).catch(function(){ta.select();document.execCommand("copy");done();});}else{ta.select();document.execCommand("copy");done();}});</script>' +
    '</div>'
  ).setWidth(620).setHeight(435);
  SpreadsheetApp.getUi().showModalDialog(html, 'Export Signature Approvals JSON');
}

/**
 * Interactive prompt for setting/changing the instructor Admin Console passcode.
 * Passcode is stored ONLY as an HMAC-SHA256 hash in Script Properties.
 */
function promptSetAdminPasscode() {
  if (typeof SpreadsheetApp === 'undefined') return;
  const ui = SpreadsheetApp.getUi();
  const resp = ui.prompt(
    'Set Admin Passcode',
    'Enter a strong passcode (at least 12 characters) for the web portal Admin tab:',
    ui.ButtonSet.OK_CANCEL
  );
  if (resp.getSelectedButton() !== ui.Button.OK) return;
  const ok = setAdminPasscode_(resp.getResponseText());
  if (!ok) {
    ui.alert('Passcode must be at least 12 characters.');
    return;
  }
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  if (typeof CacheService !== 'undefined') {
    try { CacheService.getScriptCache().remove('AUTH_FAIL:ADMIN'); } catch (err) {}
  }
  revokeAdminSessions_();
  appendAuditLog_(ss, 'ADMIN', 'SET_ADMIN_PASSCODE', 'OK', 'Updated via Sheets');
  ui.alert('Admin passcode saved. Earlier web admin sessions have been signed out.');
}

/**
 * Prompts the instructor to set or clear the optional Portal Announcement Banner (`portalNotice`).
 */
function promptSetPortalNotice() {
  if (typeof SpreadsheetApp === 'undefined') return;
  const ui = SpreadsheetApp.getUi();
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const cur = loadShowcaseSettings_(ss).portalNotice || '';
  const resp = ui.prompt(
    'Set Portal Announcement',
    'Enter a short notice shown at the top of the portal (leave blank to clear):' + (cur ? '\nCurrent: ' + cur : ''),
    ui.ButtonSet.OK_CANCEL
  );
  if (resp.getSelectedButton() !== ui.Button.OK) return;
  const res = handleAdminUpdateSettings_(ss, { settings: { portalNotice: resp.getResponseText() } });
  if (!res.ok) {
    ui.alert(res.error || 'Could not update announcement.');
    return;
  }
  ui.alert(res.settings.portalNotice ? 'Portal announcement updated.' : 'Portal announcement cleared.');
}

/**
 * Provisions the in-sheet `How to Use & FAQ` tab so any instructor who makes a copy
 * of this workbook can launch their own independent portal using the same website.
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} ss
 */
function provisionHowToUseFaq_(ss) {
  let sheet = ss.getSheetByName(SHOWCASE_CONFIG.SHEETS.HOW_TO_USE_FAQ);
  if (!sheet) {
    sheet = ss.insertSheet(SHOWCASE_CONFIG.SHEETS.HOW_TO_USE_FAQ);
  }
  const rows = [
    ['CvSU Grade Consultation Portal: Instructor Setup Guide & FAQ', '', ''],
    ['Section', 'Topic / Step', 'Instructions'],
    ['1. Quick Start (5 Min)', 'Step 1: Make Your Own Copy', 'Open a clean template copy of this Google Sheet (view-only, with no student rows and blank signatureDriveFolderId) and click File -> Make a copy into your own Google Drive. Your copy includes all scripts and stays 100% private to your Google account.'],
    ['1. Quick Start (5 Min)', 'Step 2: Initialize & Authorize Drive', 'Reload your copied sheet, click Grade Portal -> Setup / Update Workbook, then click Grade Portal -> Tools & Maintenance -> Authorize Drive & Setup Folder and approve the Google permission prompt (if Google shows "Google hasn\'t verified this app", click Advanced -> Go to GradeShowcase (unsafe); this is normal for personal copied scripts). This creates your private GradeShowcase_Signatures folder in Google Drive.'],
    ['1. Quick Start (5 Min)', 'Step 3: Set Admin Passcode', 'Click Grade Portal -> Set Admin Passcode to choose your private 12+ character passcode for the Instructor Admin console, and update Course Title, Term, and Instructor Email in the Settings tab.'],
    ['1. Quick Start (5 Min)', 'Step 4: Deploy Your Web App', 'Open Extensions -> Apps Script -> Deploy -> New deployment -> Web app. Set Execute as: Me, Who has access: Anyone. Click Deploy and copy your Web App /exec URL (or Deployment ID starting with AKfycb...).'],
    ['1. Quick Start (5 Min)', 'Step 5: Generate Your Portal Link', 'Paste your /exec URL into Settings (webAppUrl) or click Grade Portal -> Get Shareable Portal Links and paste it there. Share your generated Student Portal URL (?id=YOUR_ID) with your classes and bookmark your Admin URL (?id=YOUR_ID&admin=1).'],
    ['1. Quick Start (5 Min)', 'Step 6: Import Your Class Folder', 'Open your Instructor Admin URL (?id=YOUR_ID&admin=1), unlock with your passcode, open the Import & Stamp tab, and select your local SCHOOL FILES folder.'],
    ['2. Semester Workflow', 'How do students sign up?', 'Students open your Student Portal link, click Sign Up, enter their Student Number, Section, Last Name, CvSU email, and choose a 6-digit PIN.'],
    ['2. Semester Workflow', 'Do students sign before seeing grades?', 'Yes by default (Settings -> requireSignatureBeforeGrades = TRUE). Students save their signature and sign their CEIT forms & attendance first, which immediately unlocks My Grades.'],
    ['2. Semester Workflow', 'How do I update Midterm -> Final grades?', 'In Instructor Admin -> Import & Stamp, choose "Update Grades Only (Keep Students & PINs)" and select your updated folder. Existing student PINs, emails, and signatures are preserved.'],
    ['2. Semester Workflow', 'How do I mark Holidays or No-Class dates?', 'Holiday and no-class columns marked in your Attendance .docx files (vertically merged, shaded, or labeled Holiday/No Class) and standard Philippine holidays are detected automatically during import. You can also toggle dates anytime in Instructor Admin -> Students & Dates (Class Dates).'],
    ['2. Semester Workflow', 'How do I get final signed Word documents ready?', '1) Close any open .docx files in Word. 2) Open Instructor Admin -> Overview & Rosters to verify student completion and inspect signatures (reject blurry ones if needed). 3) Open Import & Stamp -> 2. Stamp Signed Forms, choose All Sections or one section, select your local class folder, and click Stamp & Download ZIP. 4) Extract the downloaded SIGNED_OUTPUT.zip, spot-check the stamped .docx files in Word, and submit. Re-running later only adds new signers and never double-stamps or overwrites holiday cells.'],
    ['2. Semester Workflow', 'How do I reuse this next semester?', 'In Instructor Admin -> Feedback, Settings & Logs -> Danger Zone (New Term Reset), type the active term label to archive counts to Archive Summary, trash old Drive signatures, and clear operational tabs.'],
    ['2. Semester Workflow', 'Scaling beyond 450 students (Multi-Sheet Sharding)', 'Each workbook supports up to 450-750 students (25,000 approval rows) and 30 simultaneous Apps Script requests per Google account. For larger cohorts or multiple instructors, make separate copies of this workbook and share each copy\'s unique ?id=YOUR_ID link so each cohort gets its own independent concurrency pool and email quota.'],
    ['3. Troubleshooting FAQ', 'How do other instructors set up their own portal?', 'No GitHub account or coding is needed. Share a clean view-only copy of this Sheet with another instructor; they click File -> Make a copy, follow Steps 1 to 6 above, and get their own ?id=THEIR_ID links. Every instructor shares the same website while their Sheet, students, and Drive signatures stay 100% isolated in their own Google account.'],
    ['3. Troubleshooting FAQ', 'Drive permission error when students save signatures', 'In Google Sheets, click Grade Portal -> Tools & Maintenance -> Reset & Re-Authorize Permissions, then click Authorize Drive & Setup Folder and approve the fresh Google permission dialog until you see Drive Access Ready.'],
    ['3. Troubleshooting FAQ', 'Email quota (100/day vs 1,500/day)', 'Personal Gmail accounts allow 100 emails/day; @cvsu.edu.ph Google Workspace accounts allow 1,500/day. Keep requireEmailOtpOnSignup = FALSE on personal Gmail so sign-up does not consume daily email quota.'],
    ['3. Troubleshooting FAQ', 'Student mistyped their email or forgot PIN', 'Students with a registered email can use Forgot PIN to receive a 6-digit code. If they mistyped their email, use Instructor Admin -> Students & Dates (Student Lookup & Reset) to reset them to UNCLAIMED.'],
    ['3. Troubleshooting FAQ', 'Where do student Comments & Suggestions go?', 'All submissions from the website Comments & Suggestions link are saved in the Feedback tab of your Google Sheet (never exposing student names).'],
    ['3. Troubleshooting FAQ', 'Browser /u/2/ error when opening /exec', 'Always share the GitHub Pages portal link (?id=YOUR_ID) instead of the raw script.google.com /exec link. For direct /exec testing, use an Incognito window.'],
    ['4. Testing & DPA/DPO Review', 'Quick Sample Student Account', 'To test basic student login without touching real class rows, click Grade Portal -> Tools & Maintenance -> Add Sample Student. Sign in with Student Number 202600001 and PIN 123456 (Alias ANON-001, Section CS1-4, DCIT 21). Remove it anytime via Tools & Maintenance -> Remove Sample Student.'],
    ['4. Testing & DPA/DPO Review', 'DPA / DPO Review Accounts (RA 10173)', 'For thorough Data Protection Officer (DPO) or accreditation reviews, click Grade Portal -> Tools & Maintenance -> Add DPA/DPO Review Accounts. You will be prompted to enter the recipient email address and a strong 6-digit PIN for the pre-activated account. This creates two isolated accounts in section DPO-AUDIT: (1) Pre-activated 202699901 (Alias ANON-DPO1, using your chosen email and PIN) with DCIT 26 (1.25 full per-item breakdown), COSC 50 (INC / Lacks Requirements), sample Attendance Schedule dates, and a sample Grade Inquiry in Feedback; and (2) Unclaimed 202699902 (Alias ANON-DPO2, Section DPO-AUDIT, Last Name REVIEWER, DCIT 21) to test First-Time Sign Up and the RA 10173 Privacy Policy consent checkbox. Clean up all 5 tabs in one click via Tools & Maintenance -> Remove DPA/DPO Review Accounts.'],
    ['4. Testing & DPA/DPO Review', 'Run DPA / DPO Compliance Check', 'Click Grade Portal -> Tools & Maintenance -> Run DPA/DPO Compliance Check to run a 7-point RA 10173 audit on your live workbook: Public Showcase privacy scan, student PIN encryption, tamper-evident Audit Log HMAC chain, Feedback sender anonymization, authentication & lockout controls, Drive signature folder/disposal hygiene, and workbook sharing access posture (verifying the Sheet is Restricted).']
  ];
  sheet.getRange(1, 1, rows.length, 3).setValues(rows);
  if (typeof sheet.setFrozenRows === 'function') {
    sheet.setFrozenRows(2);
  }
  try {
    const titleRange = sheet.getRange(1, 1, 1, 3);
    if (typeof titleRange.setBackground === 'function') {
      titleRange.setBackground('#064E3B').setFontColor('#FFFFFF').setFontWeight('bold');
      sheet.getRange(2, 1, 1, 3).setBackground('#0F766E').setFontColor('#FFFFFF').setFontWeight('bold');
    }
  } catch (err) {
    // Styling optional in mocks
  }
}

/**
 * Computes a deterministic 8-character uppercase SHA-256 fingerprint (`XXXX-XXXX`)
 * from a Web App Deployment ID so students can verify a custom portal link in 2 seconds.
 * Matches `PortalApi.computePortalShortCode()` in `docs/js/api.js` byte-for-byte.
 * @param {string} deploymentId
 * @returns {string}
 */
function computePortalShortCode_(deploymentId) {
  const clean = String(deploymentId || '').trim();
  if (!clean || typeof Utilities === 'undefined' || typeof Utilities.computeDigest !== 'function') return '';
  const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, clean);
  let hex = '';
  for (let i = 0; i < 4 && i < bytes.length; i++) {
    const b = bytes[i] < 0 ? bytes[i] + 256 : bytes[i];
    hex += (b < 16 ? '0' : '') + b.toString(16);
  }
  const upper = hex.toUpperCase();
  return upper.length === 8 ? (upper.slice(0, 4) + '-' + upper.slice(4, 8)) : upper;
}

/**
 * Extracts a Google Apps Script Web App Deployment ID (`AKfycb...`) from either
 * a full `/exec` URL, a `?id=...` portal URL, or a raw Deployment ID string.
 * @param {*} raw
 * @returns {string}
 */
function extractDeploymentId_(raw) {
  const s = String(raw === null || raw === undefined ? '' : raw).trim();
  if (!s) return '';
  if (/\/dev(?:[/?#]|$)/i.test(s)) return '';
  const m = s.match(/AKfycb[A-Za-z0-9_-]{20,120}/);
  return m ? m[0] : '';
}

/**
 * Prompts an instructor for their Web App `/exec` URL (or Deployment ID `AKfycb...`),
 * saves both `webAppUrl` and multi-tenant `publicPortalUrl` (`?id=...`) to Settings,
 * and displays copy-ready Student & Admin links.
 */
function promptShareablePortalLinks() {
  if (typeof SpreadsheetApp === 'undefined' || typeof HtmlService === 'undefined') return;
  const ui = SpreadsheetApp.getUi();
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const settings = loadShowcaseSettings_(ss);
  let detectedExecUrl = '';
  try {
    if (typeof ScriptApp !== 'undefined' && ScriptApp.getService && typeof ScriptApp.getService === 'function') {
      const svcUrl = String(ScriptApp.getService().getUrl() || '').trim();
      if (/\/exec(?:[?#]|$)/i.test(svcUrl)) detectedExecUrl = svcUrl;
    }
  } catch (err) {}
  const existingId = extractDeploymentId_(settings.webAppUrl) ||
    extractDeploymentId_(settings.publicPortalUrl) ||
    extractDeploymentId_(detectedExecUrl);
  const existingDisplay = (existingId ? 'https://script.google.com/macros/s/' + existingId + '/exec' : '');

  const resp = ui.prompt(
    'Get Shareable Portal Links',
    'Paste your published Web App /exec URL (or AKfycb... ID) from Extensions -> Apps Script -> Deploy -> Manage deployments:' +
      (existingDisplay ? '\nCurrent: ' + existingDisplay + '\n(Leave blank and click OK to keep current.)' : '\n(Do not paste a /dev test URL; only /exec works for students.)'),
    ui.ButtonSet.OK_CANCEL
  );
  if (resp.getSelectedButton() !== ui.Button.OK) return;
  const inputText = String(resp.getResponseText() || '').trim();
  if (/\/dev(?:[/?#]|$)/i.test(inputText)) {
    ui.alert('That is a /dev test URL, which only works for you while signed in. Open Extensions -> Apps Script -> Deploy -> Manage deployments and copy the published Web app URL ending in /exec.');
    return;
  }
  const rawId = extractDeploymentId_(inputText) || (inputText ? '' : existingId);
  if (!rawId) {
    ui.alert('Invalid Web App URL or Deployment ID. Open Extensions -> Apps Script -> Deploy -> Manage deployments and paste the published https://script.google.com/macros/s/AKfycb.../exec URL.');
    return;
  }

  const canonicalExecUrl = 'https://script.google.com/macros/s/' + rawId + '/exec';
  const basePortal = String(DEFAULT_SHOWCASE_SETTINGS.publicPortalUrl || 'https://drinkboooz.github.io/cvsu-generators/grades/').replace(/\?.*$/, '');
  const studentUrl = basePortal + '?id=' + encodeURIComponent(rawId);
  const adminUrl = studentUrl + '&admin=1';

  const setSheet = ss.getSheetByName(SHOWCASE_CONFIG.SHEETS.SETTINGS);
  if (setSheet && setSheet.getLastRow() >= 2) {
    const rows = setSheet.getRange(2, 1, Math.min(setSheet.getLastRow() - 1, 100), 2).getValues();
    let updatedWebApp = false;
    let updatedPortal = false;
    for (let i = 0; i < rows.length; i++) {
      const k = String(rows[i][0] || '').trim();
      if (k === 'webAppUrl') {
        setSheet.getRange(i + 2, 2, 1, 1).setValues([[safeCell_(canonicalExecUrl)]]);
        updatedWebApp = true;
      } else if (k === 'publicPortalUrl') {
        setSheet.getRange(i + 2, 2, 1, 1).setValues([[safeCell_(studentUrl)]]);
        updatedPortal = true;
      }
    }
    if (!updatedWebApp) {
      setSheet.appendRow(['webAppUrl', safeCell_(canonicalExecUrl), 'Your Apps Script Web App /exec URL (or AKfycb... ID) from Deploy -> Web app']);
    }
    if (!updatedPortal) {
      setSheet.appendRow(['publicPortalUrl', safeCell_(studentUrl), 'Published web portal URL (auto-updated by Get Shareable Portal Links)']);
    }
  }

  const shortCode = computePortalShortCode_(rawId);
  const customCode = String(settings.portalVerifyCode || '').trim();
  if (typeof invalidatePublicShowcaseCache_ === 'function') {
    try { invalidatePublicShowcaseCache_(); } catch (e) {}
  }

  const announceText = (settings.courseTitle || 'CvSU Grade Consultation Portal') + ' (' + (settings.termLabel || '') + ')\n' +
    'Portal Link: ' + studentUrl + '\n' +
    'Portal Code: ' + shortCode + (customCode ? '  |  Class Label: ' + customCode : '');

  const escH = function (s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;'); };
  const html = HtmlService.createHtmlOutput(
    '<div style="font-family:system-ui,sans-serif;padding:12px;font-size:13px;">' +
    '<div style="padding:10px;background:#ecfdf5;border:1px solid #a7f3d0;border-radius:8px;margin-bottom:12px;">' +
      '<div style="font-size:11px;font-weight:700;text-transform:uppercase;color:#065f46;">Student Portal Verification</div>' +
      '<div style="margin-top:4px;font-family:Consolas,monospace;font-size:16px;font-weight:700;color:#1E633F;">' + escH(shortCode) +
        (customCode ? ' <span style="font-size:12px;font-weight:600;color:#174E31;">(' + escH(customCode) + ')</span>' : '') +
      '</div>' +
      '<div style="margin-top:3px;font-size:11px;color:#047857;">Students visually match this 8-character Portal Code (no typing needed). You can set an optional Class Label in Web Admin Settings or the Settings tab.</div>' +
    '</div>' +
    '<p style="margin:0 0 6px;"><b>Student Portal URL</b> (share with your classes):</p>' +
    '<input id="s" readonly value="' + escH(studentUrl) + '" style="width:100%;box-sizing:border-box;padding:7px;font-family:monospace;font-size:12px;border:1px solid #cbd5e1;border-radius:6px;" />' +
    '<p style="margin:12px 0 6px;"><b>Instructor Admin URL</b> (for importing &amp; stamping):</p>' +
    '<input id="a" readonly value="' + escH(adminUrl) + '" style="width:100%;box-sizing:border-box;padding:7px;font-family:monospace;font-size:12px;border:1px solid #cbd5e1;border-radius:6px;" />' +
    '<textarea id="ann" style="position:absolute;left:-9999px;">' + escH(announceText) + '</textarea>' +
    '<div style="margin-top:14px;display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap;">' +
    '<button id="cAnn" style="padding:7px 12px;background:#1E633F;color:#fff;border:none;border-radius:6px;cursor:pointer;font-weight:600;font-size:12px;">Copy Class Announcement</button>' +
    '<button id="cStu" style="padding:7px 12px;background:#174E31;color:#fff;border:none;border-radius:6px;cursor:pointer;font-weight:600;font-size:12px;">Copy Student URL</button>' +
    '<button id="cAdm" style="padding:7px 12px;background:#fff;color:#1E633F;border:1px solid #1E633F;border-radius:6px;cursor:pointer;font-weight:600;font-size:12px;">Copy Admin URL</button>' +
    '</div>' +
    '<script>function cp(inpId,btn,ok){var el=document.getElementById(inpId);var orig=btn.dataset.orig||btn.textContent;btn.dataset.orig=orig;function done(){btn.textContent=ok;setTimeout(function(){btn.textContent=orig;},2000);}if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(el.value).then(done).catch(function(){el.select();document.execCommand("copy");done();});}else{el.select();document.execCommand("copy");done();}}document.getElementById("cAnn").addEventListener("click",function(){cp("ann",this,"Copied Announcement!");});document.getElementById("cStu").addEventListener("click",function(){cp("s",this,"Copied Student URL!");});document.getElementById("cAdm").addEventListener("click",function(){cp("a",this,"Copied Admin URL!");});</script>' +
    '</div>'
  ).setWidth(580).setHeight(340);
  ui.showModalDialog(html, 'Your Shareable Grade Portal Links');
}

/**
 * Applies clean status conditional formatting across operational tabs when running in live Sheets.
 * Gracefully skips in unit-test mocks.
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} ss
 */
function applyConditionalFormatting_(ss) {
  if (!ss || typeof SpreadsheetApp === 'undefined' || typeof SpreadsheetApp.newConditionalFormatRule !== 'function') {
    return;
  }
  const configs = [
    { sheet: SHOWCASE_CONFIG.SHEETS.STUDENT_REGISTRY, col: 'H2:H3000', green: ['ACTIVE'], amber: ['UNCLAIMED'], blue: [], red: ['DISABLED'] },
    { sheet: SHOWCASE_CONFIG.SHEETS.GRADE_RECORDS, col: 'K2:K3000', green: ['PASSED'], amber: ['INC', 'INCOMPLETE', 'Lacks Requirements'], blue: [], red: ['FAILED', 'DRP', 'UW'] },
    { sheet: SHOWCASE_CONFIG.SHEETS.PUBLIC_SHOWCASE, col: 'E2:E3000', green: ['PASSED'], amber: ['INC', 'INCOMPLETE', 'Lacks Requirements'], blue: [], red: ['FAILED', 'DRP', 'UW'] },
    { sheet: SHOWCASE_CONFIG.SHEETS.ATTENDANCE_SCHEDULE, col: 'G2:G15000', green: ['ACTIVE'], amber: [], blue: [], red: ['NO CLASS'] },
    { sheet: SHOWCASE_CONFIG.SHEETS.SIGNATURE_APPROVALS, col: 'H2:H25000', green: ['STAMPED'], amber: ['APPROVED'], blue: [], red: ['REJECTED'] },
    { sheet: SHOWCASE_CONFIG.SHEETS.FEEDBACK, col: 'G2:G3000', green: ['DONE'], amber: ['NEW'], blue: ['REVIEWED'], red: [], extraAmberCol: 'B2:B3000', extraAmberValues: ['Grade Inquiry'] },
    { sheet: SHOWCASE_CONFIG.SHEETS.SETTINGS, col: 'B2:B35', green: ['TRUE'], amber: ['FALSE'], blue: [], red: [] },
    { sheet: SHOWCASE_CONFIG.SHEETS.OVERVIEW_DASHBOARD, col: 'F5:F22', green: ['Edit Here', 'Guide', 'READY'], amber: ['Review Here', 'ACTION NEEDED', 'DEFAULT', 'ADVISORY'], blue: ['Auto-Managed', 'AUTO', 'OPTIONAL'], red: [] }
  ];
  configs.forEach(function (cfg) {
    try {
      const sh = ss.getSheetByName(cfg.sheet);
      if (!sh || typeof sh.setConditionalFormatRules !== 'function') return;
      const range = sh.getRange(cfg.col);
      const rules = [];
      cfg.green.forEach(function (val) {
        rules.push(SpreadsheetApp.newConditionalFormatRule().whenTextEqualTo(val).setBackground('#D1FAE5').setFontColor('#065F46').setRanges([range]).build());
      });
      cfg.amber.forEach(function (val) {
        rules.push(SpreadsheetApp.newConditionalFormatRule().whenTextEqualTo(val).setBackground('#FEF3C7').setFontColor('#92400E').setRanges([range]).build());
      });
      cfg.blue.forEach(function (val) {
        rules.push(SpreadsheetApp.newConditionalFormatRule().whenTextEqualTo(val).setBackground('#DBEAFE').setFontColor('#1E40AF').setRanges([range]).build());
      });
      cfg.red.forEach(function (val) {
        rules.push(SpreadsheetApp.newConditionalFormatRule().whenTextEqualTo(val).setBackground('#FEE2E2').setFontColor('#991B1B').setRanges([range]).build());
      });
      if (cfg.extraAmberCol && Array.isArray(cfg.extraAmberValues)) {
        const extraRange = sh.getRange(cfg.extraAmberCol);
        cfg.extraAmberValues.forEach(function (val) {
          rules.push(SpreadsheetApp.newConditionalFormatRule().whenTextEqualTo(val).setBackground('#FEF3C7').setFontColor('#92400E').setRanges([extraRange]).build());
        });
      }
      sh.setConditionalFormatRules(rules);
    } catch (err) {
      // Non-critical styling
    }
  });
}

/**
 * Adds dropdown data validations to editable Settings and status columns so
 * instructors cannot accidentally mistype configuration keys or status values.
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} ss
 */
function applyDataValidations_(ss) {
  if (!ss || typeof SpreadsheetApp === 'undefined' || typeof SpreadsheetApp.newDataValidation !== 'function') {
    return;
  }
  const makeListRule = function (values) {
    return SpreadsheetApp.newDataValidation().requireValueInList(values, true).setAllowInvalid(true).build();
  };

  try {
    const setSheet = ss.getSheetByName(SHOWCASE_CONFIG.SHEETS.SETTINGS);
    if (setSheet && setSheet.getLastRow() >= 2) {
      const keyMap = {
        eventTheme: ['auto', 'christmas', 'newyear', 'valentines', 'graduation', 'halloween', 'none'],
        publicBoardMode: ['private', 'aggregatesOnly', 'fullAnonymized'],
        requireSignatureBeforeGrades: ['TRUE', 'FALSE'],
        publishEnabled: ['TRUE', 'FALSE'],
        requireEmailOtpOnSignup: ['TRUE', 'FALSE']
      };
      const count = Math.min(setSheet.getLastRow() - 1, 60);
      const keys = setSheet.getRange(2, 1, count, 1).getValues();
      for (let i = 0; i < keys.length; i++) {
        const k = String(keys[i][0] || '').trim();
        if (keyMap[k]) {
          const cell = setSheet.getRange(i + 2, 2, 1, 1);
          if (typeof cell.setDataValidation === 'function') {
            cell.setDataValidation(makeListRule(keyMap[k]));
          }
        }
      }
    }
  } catch (err) {
    // Non-critical in mocks
  }

  const colValidations = [
    { sheet: SHOWCASE_CONFIG.SHEETS.STUDENT_REGISTRY, range: 'H2:H3000', values: ['UNCLAIMED', 'ACTIVE', 'DISABLED'] },
    { sheet: SHOWCASE_CONFIG.SHEETS.ATTENDANCE_SCHEDULE, range: 'G2:G15000', values: ['ACTIVE', 'NO CLASS'] },
    { sheet: SHOWCASE_CONFIG.SHEETS.FEEDBACK, range: 'B2:B3000', values: ['Grade Inquiry', 'Bug Report', 'UI / Usability', 'Feature Idea', 'Other'] },
    { sheet: SHOWCASE_CONFIG.SHEETS.FEEDBACK, range: 'G2:G3000', values: ['NEW', 'REVIEWED', 'DONE'] }
  ];
  colValidations.forEach(function (cfg) {
    try {
      const sh = ss.getSheetByName(cfg.sheet);
      if (!sh) return;
      const r = sh.getRange(cfg.range);
      if (typeof r.setDataValidation === 'function') {
        r.setDataValidation(makeListRule(cfg.values));
      }
    } catch (err) {
      // Non-critical in mocks
    }
  });
}

/**
 * Applies workbook-wide UX polish: removes empty default Sheet1, reorders all 11 tabs
 * into logical color-coded groups, sets readable column widths, text wrapping,
 * alternating row banding, and header filters.
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} ss
 */
function applyWorkbookUxPolish_(ss) {
  if (!ss) return;
  const specs = getWorkbookTabSpecs_();

  // Remove untouched empty default Sheet1 if present
  try {
    const defaultSheet = ss.getSheetByName('Sheet1');
    if (defaultSheet && defaultSheet.getLastRow() === 0 && typeof ss.deleteSheet === 'function') {
      ss.deleteSheet(defaultSheet);
    }
  } catch (err) {
    // Ignore if Sheet1 cannot be deleted
  }

  // Reorder tabs & apply colors, column widths, wrapping, banding, and header filters
  specs.forEach(function (spec, idx) {
    const sh = ss.getSheetByName(spec.name);
    if (!sh) return;
    try {
      if (typeof ss.setActiveSheet === 'function' && typeof ss.moveActiveSheet === 'function') {
        ss.setActiveSheet(sh);
        ss.moveActiveSheet(idx + 1);
      }
    } catch (err) {
      // Ordering optional in mocks
    }
    try {
      if (typeof sh.setTabColor === 'function') {
        sh.setTabColor(spec.color);
      }
    } catch (err) {}

    try {
      if (typeof sh.setColumnWidth === 'function' && spec.widths) {
        spec.widths.forEach(function (w, cIdx) {
          sh.setColumnWidth(cIdx + 1, w);
        });
      }
      if (typeof sh.setRowHeight === 'function') {
        sh.setRowHeight(1, 32);
      }
      const lastRow = Math.max(2, sh.getLastRow());
      const sheetMax = typeof sh.getMaxRows === 'function' ? sh.getMaxRows() : 1000;
      const styledRows = Math.min(sheetMax, Math.max(lastRow, 300), SHOWCASE_CONFIG.MAX_BOUNDED_ROW);
      if (spec.wrapCols && spec.wrapCols.length > 0) {
        spec.wrapCols.forEach(function (colNum) {
          const wrapRange = sh.getRange(2, colNum, styledRows, 1);
          if (typeof wrapRange.setWrap === 'function') {
            wrapRange.setWrap(true);
            wrapRange.setVerticalAlignment('middle');
          }
        });
      }
      if (spec.centerCols && spec.centerCols.length > 0) {
        spec.centerCols.forEach(function (colNum) {
          const cRange = sh.getRange(2, colNum, styledRows, 1);
          if (typeof cRange.setHorizontalAlignment === 'function') {
            cRange.setHorizontalAlignment('center');
          }
        });
      }
      if (spec.filterCols > 0 && typeof sh.getFilter === 'function' && !sh.getFilter()) {
        const cap = spec.name === SHOWCASE_CONFIG.SHEETS.SIGNATURE_APPROVALS
          ? SHOWCASE_CONFIG.MAX_APPROVAL_ROWS
          : (spec.name === SHOWCASE_CONFIG.SHEETS.ATTENDANCE_SCHEDULE ? 15000 : SHOWCASE_CONFIG.MAX_BOUNDED_ROW);
        const filterRows = Math.min(sheetMax, Math.max(500, lastRow, Math.min(cap, sheetMax)));
        const filterRange = sh.getRange(1, 1, Math.max(2, filterRows), spec.filterCols);
        if (typeof filterRange.createFilter === 'function') {
          filterRange.createFilter();
        }
      }
      if (spec.name !== SHOWCASE_CONFIG.SHEETS.OVERVIEW_DASHBOARD && typeof sh.getBandings === 'function') {
        const existing = sh.getBandings();
        if (!existing || existing.length === 0) {
          const colCount = Math.max(1, spec.widths ? spec.widths.length : 3);
          const bandRange = sh.getRange(1, 1, Math.min(sheetMax, Math.max(200, lastRow)), colCount);
          if (typeof bandRange.applyRowBanding === 'function') {
            const b = bandRange.applyRowBanding();
            b.setHeaderRowColor('#064E3B').setFirstRowColor('#FFFFFF').setSecondRowColor('#F8FAFC');
          }
        }
      }
      // Protect Auto-Managed tabs: restrict non-owner editors where supported, else fall back to warning-only
      if (spec.role === 'Auto-Managed' && typeof sh.protect === 'function') {
        const existingProt = typeof sh.getProtections === 'function' ? sh.getProtections(SpreadsheetApp.ProtectionType.SHEET) : [];
        if (!existingProt || existingProt.length === 0) {
          const prot = sh.protect();
          if (prot) {
            if (typeof prot.setDescription === 'function') {
              prot.setDescription('Auto-managed by Grade Portal scripts. Edit via Web Admin or Grade Portal menu.');
            }
            if (typeof prot.removeEditors === 'function' && typeof prot.getEditors === 'function') {
              try {
                prot.setWarningOnly(false);
                prot.removeEditors(prot.getEditors());
                if (typeof prot.canDomainEdit === 'function' && prot.canDomainEdit() && typeof prot.setDomainEdit === 'function') {
                  prot.setDomainEdit(false);
                }
              } catch (protErr) {
                if (typeof prot.setWarningOnly === 'function') prot.setWarningOnly(true);
              }
            } else if (typeof prot.setWarningOnly === 'function') {
              prot.setWarningOnly(true);
            }
          }
        }
      }
    } catch (err) {
      // Styling optional in mocks
    }
  });

  // Land the instructor cleanly on Overview Dashboard
  try {
    const overview = ss.getSheetByName(SHOWCASE_CONFIG.SHEETS.OVERVIEW_DASHBOARD);
    if (overview && typeof ss.setActiveSheet === 'function') {
      ss.setActiveSheet(overview);
    }
  } catch (err) {}
}

/**
 * Public wrapper callable from the Navigation Sidebar to toggle common boolean/mode Settings in 1 click.
 * @param {string} key
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet=} ssArg
 * @returns {{ ok: boolean, key?: string, value?: string, error?: string }}
 */
function togglePortalSetting(key, ssArg) {
  const allowed = ['requireSignatureBeforeGrades', 'publicBoardMode', 'requireEmailOtpOnSignup'];
  if (allowed.indexOf(String(key || '')) < 0) return { ok: false, error: 'Unsupported toggle setting.' };
  const ss = ssArg || (typeof SpreadsheetApp !== 'undefined' ? SpreadsheetApp.getActiveSpreadsheet() : null);
  if (!ss) return { ok: false, error: 'Spreadsheet unavailable.' };
  const cur = loadShowcaseSettings_(ss);
  const updateObj = {};
  if (key === 'publicBoardMode') {
    const nextMode = cur.publicBoardMode === 'private' ? 'aggregatesOnly' : 'private';
    updateObj.publicBoardMode = nextMode;
    if (nextMode !== 'private') updateObj.publishEnabled = true;
  } else {
    updateObj[key] = !cur[key];
  }
  const res = handleAdminUpdateSettings_(ss, { settings: updateObj });
  if (!res.ok) return { ok: false, error: res.error || 'Could not toggle setting.' };
  return { ok: true, key: key, value: String(res.settings[key]) };
}

/**
 * Public wrapper callable from the docked Navigation Sidebar (`google.script.run.getSidebarStats()`)
 * to refresh live workbook KPIs and active tab name without reopening the sidebar.
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet=} ssArg
 * @returns {{ ok: boolean, studentCount: number, pendingStamps: number, unreadFeedback: number, activeTab: string }}
 */
function getSidebarStats(ssArg) {
  const ss = ssArg || (typeof SpreadsheetApp !== 'undefined' ? SpreadsheetApp.getActiveSpreadsheet() : null);
  if (!ss) return { ok: false, studentCount: 0, pendingStamps: 0, unreadFeedback: 0, activeTab: '' };

  const regSh = ss.getSheetByName(SHOWCASE_CONFIG.SHEETS.STUDENT_REGISTRY);
  const studentCount = regSh && regSh.getLastRow() >= 2 ? (regSh.getLastRow() - 1) : 0;

  let pendingStamps = 0;
  const appSh = ss.getSheetByName(SHOWCASE_CONFIG.SHEETS.SIGNATURE_APPROVALS);
  if (appSh && appSh.getLastRow() >= 2) {
    const rows = appSh.getRange(2, 8, Math.min(appSh.getLastRow() - 1, SHOWCASE_CONFIG.MAX_APPROVAL_ROWS), 1).getValues();
    for (let i = 0; i < rows.length; i++) {
      if (String(rows[i][0] || '').trim().toUpperCase() === 'APPROVED') pendingStamps++;
    }
  }

  let unreadFeedback = 0;
  const fbSh = ss.getSheetByName(SHOWCASE_CONFIG.SHEETS.FEEDBACK);
  if (fbSh && fbSh.getLastRow() >= 2) {
    const fRows = fbSh.getRange(2, 7, Math.min(fbSh.getLastRow() - 1, SHOWCASE_CONFIG.MAX_BOUNDED_ROW), 1).getValues();
    for (let j = 0; j < fRows.length; j++) {
      if (String(fRows[j][0] || '').trim().toUpperCase() === 'NEW') unreadFeedback++;
    }
  }

  let activeTab = '';
  try {
    if (typeof ss.getActiveSheet === 'function' && ss.getActiveSheet()) {
      activeTab = ss.getActiveSheet().getName();
    }
  } catch (err) {}

  return {
    ok: true,
    studentCount: studentCount,
    pendingStamps: pendingStamps,
    unreadFeedback: unreadFeedback,
    activeTab: activeTab
  };
}

/**
 * Opens a docked right-hand Navigation Sidebar inside Google Sheets so instructors
 * can jump to any tab in 1 click, view/refresh live counts, open or copy portal links,
 * and run common workbook actions safely.
 */
function showNavigationSidebar() {
  if (typeof SpreadsheetApp === 'undefined' || typeof HtmlService === 'undefined') return;
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const settings = loadShowcaseSettings_(ss);
  const basePortal = String(DEFAULT_SHOWCASE_SETTINGS.publicPortalUrl || 'https://drinkboooz.github.io/cvsu-generators/grades/').replace(/\?.*$/, '');
  const webAppId = extractDeploymentId_(settings.webAppUrl);
  const rawStudentUrl = webAppId
    ? (basePortal + '?id=' + encodeURIComponent(webAppId))
    : String(settings.publicPortalUrl || '').trim();
  const studentUrl = /^https:\/\//i.test(rawStudentUrl) ? rawStudentUrl : '';
  const adminUrl = studentUrl ? (studentUrl + (studentUrl.indexOf('?') >= 0 ? '&' : '?') + 'admin=1') : '';
  const stats = getSidebarStats(ss);

  const escH = function (s) {
    return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  };

  const groups = ['Start Here', 'Class Data', 'Portal & Feedback', 'System Logs'];
  const specs = getWorkbookTabSpecs_();
  let navHtml = '';
  groups.forEach(function (gName) {
    navHtml += '<div class="grp">' + escH(gName) + '</div>';
    specs.filter(function (s) { return s.group === gName; }).forEach(function (s) {
      const isAct = stats.activeTab === s.name ? ' active' : '';
      navHtml += '<button class="tab-btn' + isAct + '" data-tab="' + escH(s.name) + '">' +
        '<span class="dot" style="background:' + escH(s.color) + '"></span>' +
        '<span class="lbl">' + escH(s.name) + '</span>' +
        '<span class="tag">' + escH(s.role) + '</span></button>';
    });
  });

  const html = HtmlService.createHtmlOutput(
    '<!DOCTYPE html><html lang="en"><head><style>' +
    'body{font-family:"Segoe UI",system-ui,-apple-system,sans-serif;margin:0;padding:12px;color:#1F2822;background:#F4F6F3;font-size:12px;}' +
    '.hdr{background:#1E633F;color:#fff;padding:10px 12px;border-radius:8px;margin-bottom:10px;display:flex;justify-content:space-between;align-items:center;}' +
    '.hdr h2{margin:0;font-size:13px;letter-spacing:.3px;}' +
    '.hdr p{margin:3px 0 0;font-size:11px;opacity:.85;}' +
    '.ref-btn{background:rgba(255,255,255,.15);color:#fff;border:1px solid rgba(255,255,255,.3);border-radius:5px;padding:4px 7px;font-size:10px;cursor:pointer;font-weight:600;}' +
    '.ref-btn:hover{background:rgba(255,255,255,.25);}' +
    '.kpis{display:grid;grid-template-columns:repeat(3,1fr);gap:6px;margin-bottom:10px;}' +
    '.kpi{background:#fff;border:1px solid #e2e8f0;border-radius:6px;padding:6px;text-align:center;}' +
    '.kpi b{display:block;font-size:15px;color:#065f46;}' +
    '.kpi span{font-size:10px;color:#475569;}' +
    '.grp{font-size:10px;font-weight:700;text-transform:uppercase;color:#64748b;margin:10px 0 4px;letter-spacing:.5px;}' +
    '.tab-btn{width:100%;display:flex;align-items:center;gap:7px;padding:6px 8px;margin-bottom:4px;border:1px solid #e2e8f0;background:#fff;border-radius:6px;cursor:pointer;text-align:left;font-size:12px;}' +
    '.tab-btn:hover{background:#ecfdf5;border-color:#059669;}' +
    '.tab-btn.active{background:#ecfdf5;border-color:#059669;font-weight:700;}' +
    '.dot{width:8px;height:8px;border-radius:50%;flex:none;}' +
    '.lbl{flex:1;font-weight:600;color:#0f172a;}' +
    '.tag{font-size:10px;color:#475569;background:#f1f5f9;padding:1px 5px;border-radius:4px;}' +
    '.actions{margin-top:12px;padding-top:10px;border-top:1px dashed #cbd5e1;display:grid;gap:6px;}' +
    '.row2{display:grid;grid-template-columns:1fr 1fr;gap:6px;}' +
    '.act-btn{width:100%;box-sizing:border-box;display:block;text-align:center;text-decoration:none;padding:7px 8px;border:1px solid #1E633F;background:#1E633F;color:#fff;border-radius:6px;cursor:pointer;font-weight:600;font-size:11px;}' +
    '.act-btn.sec{background:#fff;color:#1E633F;}' +
    '.act-btn:hover{opacity:.92;}' +
    'button:focus-visible,a:focus-visible{outline:2px solid #059669;outline-offset:2px;}' +
    '#msg{margin-top:8px;font-size:11px;color:#065f46;min-height:16px;}' +
    '</style></head><body>' +
    '<div class="hdr"><div><h2>Grade Portal Navigator</h2><p>' + escH(settings.termLabel || 'Active Term') + '</p></div>' +
      '<button type="button" class="ref-btn" id="refreshBtn">Refresh</button></div>' +
    '<div class="kpis">' +
      '<div class="kpi"><b id="kStu">' + stats.studentCount + '</b><span>Students</span></div>' +
      '<div class="kpi"><b id="kStm">' + stats.pendingStamps + '</b><span>To Stamp</span></div>' +
      '<div class="kpi"><b id="kFb">' + stats.unreadFeedback + '</b><span>Feedback</span></div>' +
    '</div>' +
    '<div id="navList">' + navHtml + '</div>' +
    '<div class="actions">' +
      '<div class="grp" style="margin-top:0;">Quick Toggles</div>' +
      '<div class="row2">' +
        '<button type="button" class="act-btn sec" data-toggle="requireSignatureBeforeGrades">Sign Before Grades: ' + (settings.requireSignatureBeforeGrades ? 'ON' : 'OFF') + '</button>' +
        '<button type="button" class="act-btn sec" data-toggle="publicBoardMode">Board: ' + escH(settings.publicBoardMode === 'private' ? 'Private' : 'Public') + '</button>' +
      '</div>' +
      '<button type="button" class="act-btn sec" data-toggle="requireEmailOtpOnSignup">Signup Email Code: ' + (settings.requireEmailOtpOnSignup ? 'ON' : 'OFF') + '</button>' +
      (studentUrl ? '<div class="row2"><a class="act-btn" target="_blank" rel="noopener noreferrer" href="' + escH(studentUrl) + '">Open Portal</a>' +
        '<button type="button" class="act-btn sec" data-copy="' + escH(studentUrl) + '" data-ok="Student URL copied.">Copy Student URL</button></div>' : '') +
      (adminUrl ? '<div class="row2"><a class="act-btn" target="_blank" rel="noopener noreferrer" href="' + escH(adminUrl) + '">Open Admin</a>' +
        '<button type="button" class="act-btn sec" data-copy="' + escH(adminUrl) + '" data-ok="Admin URL copied.">Copy Admin URL</button></div>' : '') +
      '<button type="button" class="act-btn" data-fn="applyAllSystemUpgrades" data-lbl="Updating workbook...">Setup / Update Workbook</button>' +
      '<details style="margin-top:4px;"><summary style="cursor:pointer;font-size:11px;font-weight:700;color:#475569;padding:4px 0;">More Tools</summary><div style="display:grid;gap:6px;margin-top:6px;">' +
      '<div class="row2">' +
        '<button type="button" class="act-btn sec" data-fn="refreshPublicShowcaseProjection" data-lbl="Refreshing public board...">Refresh Board</button>' +
        '<button type="button" class="act-btn sec" data-fn="promptSetAdminPasscode" data-lbl="Opening passcode prompt...">Set Passcode</button>' +
      '</div>' +
      '<button type="button" class="act-btn sec" data-fn="promptSetPortalNotice" data-lbl="Opening announcement prompt...">Set Portal Announcement</button>' +
      '<div class="row2">' +
        '<button type="button" class="act-btn sec" data-fn="runSystemDiagnostics" data-lbl="Running diagnostics...">Run Diagnostics</button>' +
        '<button type="button" class="act-btn sec" data-fn="trimOldAuditLog" data-lbl="Trimming audit log...">Trim Audit Log</button>' +
      '</div>' +
      '<button type="button" class="act-btn sec" data-fn="promptShareablePortalLinks" data-lbl="Opening portal link helper...">Get Shareable Portal Links</button>' +
      '</div></details>' +
    '</div>' +
    '<div id="msg" role="status" aria-live="polite"></div>' +
    '<script>' +
      'function setMsg(t){document.getElementById("msg").textContent=t;}' +
      'function markActive(name){document.querySelectorAll(".tab-btn").forEach(function(b){b.classList.toggle("active",b.getAttribute("data-tab")===name);});}' +
      'function refreshStats(doneMsg){google.script.run.withSuccessHandler(function(s){if(!s)return;document.getElementById("kStu").textContent=s.studentCount;document.getElementById("kStm").textContent=s.pendingStamps;document.getElementById("kFb").textContent=s.unreadFeedback;if(s.activeTab)markActive(s.activeTab);if(doneMsg)setMsg(doneMsg);}).withFailureHandler(function(err){setMsg((err&&err.message)||"Refresh failed.");}).getSidebarStats();}' +
      'function copySafe(text,ok){function fb(){var ta=document.createElement("textarea");ta.value=text;ta.style.position="fixed";ta.style.opacity="0";document.body.appendChild(ta);ta.select();try{document.execCommand("copy");setMsg(ok);}catch(e){setMsg("Copy blocked by browser.");}document.body.removeChild(ta);}if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(text).then(function(){setMsg(ok);}).catch(fb);}else{fb();}}' +
      'document.getElementById("navList").addEventListener("click",function(e){var b=e.target.closest(".tab-btn");if(!b)return;var name=b.getAttribute("data-tab");setMsg("Opening "+name+"...");google.script.run.withSuccessHandler(function(){markActive(name);setMsg("Opened "+name+".");}).withFailureHandler(function(err){setMsg((err&&err.message)||"Unable to switch tab.");}).navigateToSheet(name);});' +
      'document.querySelectorAll("[data-copy]").forEach(function(b){b.addEventListener("click",function(){copySafe(b.getAttribute("data-copy")||"",b.getAttribute("data-ok")||"Copied.");});});' +
      'document.querySelectorAll("[data-fn]").forEach(function(b){b.addEventListener("click",function(){var fn=b.getAttribute("data-fn"),lbl=b.getAttribute("data-lbl");b.disabled=true;setMsg(lbl||"Running...");google.script.run.withSuccessHandler(function(){b.disabled=false;refreshStats("Done.");}).withFailureHandler(function(err){b.disabled=false;setMsg((err&&err.message)||"Action failed.");})[fn]();});});' +
      'document.querySelectorAll("[data-toggle]").forEach(function(b){b.addEventListener("click",function(){var key=b.getAttribute("data-toggle");b.disabled=true;setMsg("Updating setting...");google.script.run.withSuccessHandler(function(r){b.disabled=false;if(r&&r.ok){if(key==="requireSignatureBeforeGrades")b.textContent="Sign Before Grades: "+(r.value==="true"?"ON":"OFF");else if(key==="publicBoardMode")b.textContent="Board: "+(r.value==="private"?"Private":"Public");else b.textContent="Signup Email Code: "+(r.value==="true"?"ON":"OFF");setMsg("Setting saved.");}else{setMsg((r&&r.error)||"Update failed.");}}).withFailureHandler(function(err){b.disabled=false;setMsg((err&&err.message)||"Update failed.");}).togglePortalSetting(key);});});' +
      'document.getElementById("refreshBtn").addEventListener("click",function(){setMsg("Refreshing counts...");refreshStats("Counts refreshed.");});' +
    '</script></body></html>'
  ).setTitle('Grade Portal Navigator');

  SpreadsheetApp.getUi().showSidebar(html);
}

/**
 * Runs a non-destructive health and capacity diagnostic across the workbook,
 * Drive folder access, plaintext PIN check, row-cap usage, and MailApp quota.
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet=} ssArg
 * @returns {{ ok: boolean, checks: Array<{ name: string, status: string, detail: string }> }}
 */
/**
 * Explicitly authorizes Google Drive access and provisions/verifies the private
 * `GradeShowcase_Signatures` folder, saving its ID to Settings & Script Properties.
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet=} ssArg
 * @returns {{ ok: boolean, folderId?: string, folderName?: string, error?: string }}
 */
/**
 * Revokes the current user's OAuth grant for this Apps Script project via
 * `ScriptApp.invalidateAuth()` so the next menu action forces a fresh Google
 * "Authorization Required -> Review Permissions -> Allow" consent dialog.
 * @returns {{ ok: boolean, error?: string }}
 */
function resetScriptAuthorization() {
  try {
    if (typeof ScriptApp !== 'undefined' && typeof ScriptApp.invalidateAuth === 'function') {
      ScriptApp.invalidateAuth();
    }
    if (typeof SpreadsheetApp !== 'undefined' && typeof SpreadsheetApp.getUi === 'function') {
      try {
        SpreadsheetApp.getUi().alert(
          'Authorization Cleared',
          'Your previous permissions for this script have been revoked.\n\n' +
            'Next step: Click Grade Portal -> Tools & Maintenance -> Authorize Drive & Setup Folder to trigger a fresh Google permission prompt and approve Drive access.',
          SpreadsheetApp.getUi().ButtonSet.OK
        );
      } catch (e) {}
    }
    return { ok: true };
  } catch (err) {
    const msg = err && err.message ? err.message : String(err);
    if (typeof SpreadsheetApp !== 'undefined' && typeof SpreadsheetApp.getUi === 'function') {
      try {
        SpreadsheetApp.getUi().alert(
          'Could Not Clear Authorization',
          msg + '\n\nYou can also revoke manually at https://myaccount.google.com/connections (search "GradeShowcase" and remove access).',
          SpreadsheetApp.getUi().ButtonSet.OK
        );
      } catch (e) {}
    }
    return { ok: false, error: msg };
  }
}

function authorizeDriveFolder(ssArg) {
  const ss = ssArg || (typeof SpreadsheetApp !== 'undefined' ? SpreadsheetApp.getActiveSpreadsheet() : null);
  const settings = loadShowcaseSettings_(ss);
  try {
    const folder = getOrCreateSignatureFolder_(settings, ss);
    const folderId = folder && typeof folder.getId === 'function' ? folder.getId() : '';
    const folderName = folder && typeof folder.getName === 'function' ? folder.getName() : 'GradeShowcase_Signatures';
    if (ss) appendAuditLog_(ss, 'ADMIN_SHEET', 'AUTHORIZE_DRIVE', 'OK', 'Folder=' + folderId);
    if (typeof SpreadsheetApp !== 'undefined' && typeof SpreadsheetApp.getUi === 'function') {
      try {
        SpreadsheetApp.getUi().alert(
          'Drive Access Ready',
          'Google Drive access is authorized.\n\nSignature folder: ' + folderName + '\nFolder ID: ' + (folderId || 'Created') +
            '\n\nSaved to Settings (signatureDriveFolderId). Students can now save and sign forms.',
          SpreadsheetApp.getUi().ButtonSet.OK
        );
      } catch (e) {}
    }
    return { ok: true, folderId: folderId, folderName: folderName };
  } catch (err) {
    const msg = err && err.message ? err.message : String(err);
    if (typeof SpreadsheetApp !== 'undefined' && typeof SpreadsheetApp.getUi === 'function') {
      try {
        SpreadsheetApp.getUi().alert(
          'Drive Authorization Needed',
          'Could not access Google Drive:\n' + msg +
            '\n\nTo re-authorize manually, open Extensions -> Apps Script, select authorizeDriveFolder in the toolbar, and click Run.',
          SpreadsheetApp.getUi().ButtonSet.OK
        );
      } catch (e) {}
    }
    return { ok: false, error: msg };
  }
}

function runSystemDiagnostics(ssArg) {
  const ss = ssArg || (typeof SpreadsheetApp !== 'undefined' ? SpreadsheetApp.getActiveSpreadsheet() : null);
  if (!ss) return { ok: false, checks: [] };
  const settings = loadShowcaseSettings_(ss);
  const checks = [];

  // 1. Admin Passcode
  let hasPasscode = false;
  try {
    if (typeof PropertiesService !== 'undefined') {
      hasPasscode = Boolean(PropertiesService.getScriptProperties().getProperty('SHOWCASE_ADMIN_PASSCODE_HASH'));
    }
  } catch (e) {}
  checks.push({
    name: 'Admin Passcode',
    status: hasPasscode ? 'PASS' : 'WARN',
    detail: hasPasscode ? 'Configured in Script Properties.' : 'Not set. Open Grade Portal -> Set Admin Passcode.'
  });

  // 2. Plaintext PIN scan
  let plaintextPins = 0;
  const regSh = ss.getSheetByName(SHOWCASE_CONFIG.SHEETS.STUDENT_REGISTRY);
  const regTotalRows = regSh && regSh.getLastRow() >= 2 ? (regSh.getLastRow() - 1) : 0;
  const regScanRows = Math.min(regTotalRows, SHOWCASE_CONFIG.MAX_BOUNDED_ROW);
  if (regScanRows > 0) {
    regSh.getRange(2, 5, regScanRows, 1).getValues().forEach(function (r) {
      const v = String(r[0] || '').trim();
      if (v && !/^(?:v3:\d+\$[a-f0-9]{16,64}\$[a-f0-9]{64}|(?:v2:)?[a-f0-9]{64})$/i.test(v)) plaintextPins++;
    });
  }
  checks.push({
    name: 'Student PIN Encryption',
    status: plaintextPins === 0 ? 'PASS' : 'WARN',
    detail: plaintextPins === 0 ? 'All stored PINs are encrypted.' : plaintextPins + ' plaintext PIN(s) found. Run Encrypt Plaintext PINs.'
  });

  // 2b. Tamper-Evident Audit Log Chain Verification
  const chainRes = verifyAuditLogChain_(ss);
  checks.push({
    name: 'Audit Log Integrity Chain',
    status: chainRes.ok ? 'PASS' : 'WARN',
    detail: chainRes.ok
      ? ('Verified ' + chainRes.checked + ' sealed audit entr' + (chainRes.checked === 1 ? 'y' : 'ies') + ' with zero tampering.')
      : ('Chain mismatch detected at Audit Log row(s): ' + chainRes.brokenRows.slice(0, 10).join(', '))
  });

  // 3. Row-cap usage (uncapped so >100% overflow is visible)
  const gradeSh = ss.getSheetByName(SHOWCASE_CONFIG.SHEETS.GRADE_RECORDS);
  const gradeRows = gradeSh && gradeSh.getLastRow() >= 2 ? (gradeSh.getLastRow() - 1) : 0;
  const appSh = ss.getSheetByName(SHOWCASE_CONFIG.SHEETS.SIGNATURE_APPROVALS);
  const appRows = appSh && appSh.getLastRow() >= 2 ? (appSh.getLastRow() - 1) : 0;
  const audSh = ss.getSheetByName(SHOWCASE_CONFIG.SHEETS.AUDIT_LOG);
  const audRows = audSh && audSh.getLastRow() >= 2 ? (audSh.getLastRow() - 1) : 0;
  const regPct = Math.round((regTotalRows / SHOWCASE_CONFIG.MAX_BOUNDED_ROW) * 100);
  const gradePct = Math.round((gradeRows / SHOWCASE_CONFIG.MAX_BOUNDED_ROW) * 100);
  const appPct = Math.round((appRows / SHOWCASE_CONFIG.MAX_APPROVAL_ROWS) * 100);
  const capWarn = regPct >= 80 || gradePct >= 80 || appPct >= 80 || audRows > 2000;
  checks.push({
    name: 'Sheet Row Capacity',
    status: capWarn ? 'WARN' : 'PASS',
    detail: 'Students: ' + regTotalRows + '/' + SHOWCASE_CONFIG.MAX_BOUNDED_ROW + ' (' + regPct + '%), Grades: ' +
      gradeRows + '/' + SHOWCASE_CONFIG.MAX_BOUNDED_ROW + ' (' + gradePct + '%), Approvals: ' +
      appRows + '/' + SHOWCASE_CONFIG.MAX_APPROVAL_ROWS + ' (' + appPct + '%), Audit Log: ' + audRows + ' row(s).'
  });

  // 4. Drive Signature Folder & Pending Trash Queue
  let driveStatus = 'PASS';
  let driveDetail = 'Auto-provisioned on first upload.';
  if (settings.signatureDriveFolderId && typeof DriveApp !== 'undefined' && typeof DriveApp.getFolderById === 'function') {
    try {
      const f = DriveApp.getFolderById(settings.signatureDriveFolderId);
      if (f && typeof f.isTrashed === 'function' && f.isTrashed()) {
        driveStatus = 'FAIL';
        driveDetail = 'Configured signature folder is in Google Drive Trash. Restore it or clear signatureDriveFolderId.';
      } else {
        driveDetail = 'Accessible: ' + (f && f.getName ? f.getName() : settings.signatureDriveFolderId) + '.';
      }
    } catch (err) {
      driveStatus = 'FAIL';
      driveDetail = 'Cannot open configured folder ID (' + settings.signatureDriveFolderId + ').';
    }
  }
  const queuedTrash = typeof getPendingDriveTrashCount_ === 'function' ? getPendingDriveTrashCount_() : 0;
  if (queuedTrash > 0) {
    if (driveStatus === 'PASS') driveStatus = 'WARN';
    driveDetail += ' ' + queuedTrash + ' old signature file(s) queued for disposal.';
  }
  checks.push({ name: 'Drive Signature Folder', status: driveStatus, detail: driveDetail });

  // 5. Daily MailApp Quota
  let quotaStr = 'Unavailable.';
  let quotaStatus = 'PASS';
  try {
    if (typeof MailApp !== 'undefined' && typeof MailApp.getRemainingDailyQuota === 'function') {
      const q = MailApp.getRemainingDailyQuota();
      quotaStr = q + ' email(s) remaining today.';
      if (q < 10) quotaStatus = 'WARN';
    }
  } catch (e) {}
  checks.push({ name: 'Daily Email Quota', status: quotaStatus, detail: quotaStr });

  if (typeof SpreadsheetApp !== 'undefined' && typeof SpreadsheetApp.getUi === 'function') {
    try {
      const summary = checks.map(function (c) { return '[' + c.status + '] ' + c.name + ': ' + c.detail; }).join('\n');
      SpreadsheetApp.getUi().alert('Grade Portal Diagnostics (v' + SHOWCASE_CONFIG.APP_VERSION + ')', summary, SpreadsheetApp.getUi().ButtonSet.OK);
    } catch (e) {}
  }
  return { ok: true, checks: checks };
}

/**
 * Creates a timestamped Google Drive copy of the active workbook before a destructive
 * semester rollover so the instructor always has a full rollback snapshot.
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} ss
 * @param {Object=} settingsArg
 * @param {string=} termLabelArg
 * @returns {{ ok: boolean, skipped?: boolean, backupFileId?: string, backupFileName?: string, backupUrl?: string, error?: string }}
 */
function backupWorkbookToDrive_(ss, settingsArg, termLabelArg) {
  if (typeof DriveApp === 'undefined' || !DriveApp || typeof DriveApp.getFileById !== 'function') {
    return { ok: true, skipped: true };
  }
  if (!ss || typeof ss.getId !== 'function') {
    return { ok: true, skipped: true };
  }
  const ssId = String(ss.getId() || '').trim();
  if (!ssId) {
    return { ok: false, error: 'Pre-rollover workbook backup failed: Spreadsheet ID unavailable.' };
  }
  const settings = settingsArg || loadShowcaseSettings_(ss);
  const rawTerm = String(termLabelArg || settings.termLabel || 'Term').trim();
  const safeTerm = rawTerm.replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, 40) || 'Term';
  const stamp = isoNow_().replace(/[:.]/g, '-').slice(0, 19);
  const backupName = 'GradeShowcase_Backup_' + safeTerm + '_' + stamp;
  try {
    const srcFile = DriveApp.getFileById(ssId);
    let targetFolder = null;
    if (settings.signatureDriveFolderId && typeof DriveApp.getFolderById === 'function') {
      try {
        targetFolder = DriveApp.getFolderById(settings.signatureDriveFolderId);
      } catch (folderErr) {
        targetFolder = null;
      }
    }
    const copy = targetFolder ? srcFile.makeCopy(backupName, targetFolder) : srcFile.makeCopy(backupName);
    return {
      ok: true,
      backupFileId: typeof copy.getId === 'function' ? String(copy.getId() || '') : '',
      backupFileName: backupName,
      backupUrl: typeof copy.getUrl === 'function' ? String(copy.getUrl() || '') : ''
    };
  } catch (err) {
    return {
      ok: false,
      error: 'Pre-rollover workbook backup failed: ' + (err && err.message ? err.message : String(err))
    };
  }
}

/**
 * Opens a modal with secret-free Settings JSON so instructors can back up or clone term settings.
 */
function showSettingsExportModal() {
  if (typeof SpreadsheetApp === 'undefined' || typeof HtmlService === 'undefined') return;
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const s = loadShowcaseSettings_(ss);
  const safeExport = {
    courseTitle: s.courseTitle,
    termLabel: s.termLabel,
    eventTheme: s.eventTheme,
    publicBoardMode: s.publicBoardMode,
    requireSignatureBeforeGrades: s.requireSignatureBeforeGrades,
    publishEnabled: s.publishEnabled,
    allowedEmailDomain: s.allowedEmailDomain,
    requireEmailOtpOnSignup: s.requireEmailOtpOnSignup,
    adminEmail: s.adminEmail,
    portalNotice: s.portalNotice
  };
  const jsonText = JSON.stringify(safeExport, null, 2)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const html = HtmlService.createHtmlOutput(
    '<div style="font-family:system-ui,sans-serif;padding:10px;">' +
    '<p style="margin:0 0 8px;font-size:13px;">Copy this settings backup. Passcodes and signing keys are excluded.</p>' +
    '<textarea id="s" style="width:100%;height:260px;font-family:monospace;font-size:12px;border:1px solid #cbd5e1;border-radius:6px;padding:6px;">' + jsonText + '</textarea>' +
    '<div style="margin-top:10px;text-align:right;"><button id="copySetBtn" style="padding:7px 14px;background:#0f766e;color:#fff;border:none;border-radius:6px;cursor:pointer;font-weight:600;font-size:12px;">Copy JSON</button></div>' +
    '<script>document.getElementById("copySetBtn").addEventListener("click",function(){var btn=this,ta=document.getElementById("s");function done(){btn.textContent="Copied!";}if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(ta.value).then(done).catch(function(){ta.select();document.execCommand("copy");done();});}else{ta.select();document.execCommand("copy");done();}});</script>' +
    '</div>'
  ).setWidth(520).setHeight(395);
  SpreadsheetApp.getUi().showModalDialog(html, 'Export Settings Backup (JSON)');
}

/**
 * Public `google.script.run` wrapper: restores allowlisted portal settings from a JSON backup string.
 * @param {string} rawJson
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet=} ssArg
 * @returns {{ ok: boolean, updated?: number, error?: string }}
 */
function importSettingsBackupJson(rawJson, ssArg) {
  const ss = ssArg || (typeof SpreadsheetApp !== 'undefined' ? SpreadsheetApp.getActiveSpreadsheet() : null);
  if (!ss) return { ok: false, error: 'Active spreadsheet not found.' };
  let parsed;
  try {
    parsed = JSON.parse(String(rawJson || '').trim());
  } catch (err) {
    return { ok: false, error: 'Invalid JSON format. Paste a valid Settings Backup JSON object.' };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, error: 'Settings backup must be a JSON object.' };
  }
  return handleAdminUpdateSettings_(ss, { settings: parsed });
}

/**
 * Opens a modal allowing the instructor to paste a Settings Backup JSON and restore allowlisted keys.
 */
function showSettingsImportModal() {
  if (typeof SpreadsheetApp === 'undefined' || typeof HtmlService === 'undefined') return;
  const html = HtmlService.createHtmlOutput(
    '<div style="font-family:system-ui,sans-serif;padding:10px;">' +
    '<p style="margin:0 0 8px;font-size:13px;">Paste a Settings Backup JSON below, then click Restore Settings.</p>' +
    '<textarea id="imp" style="width:100%;height:240px;font-family:monospace;font-size:12px;border:1px solid #cbd5e1;border-radius:6px;padding:6px;" placeholder="{ &quot;courseTitle&quot;: &quot;...&quot; }"></textarea>' +
    '<div id="st" style="margin-top:6px;font-size:12px;min-height:16px;color:#065f46;"></div>' +
    '<div style="margin-top:8px;text-align:right;"><button id="restoreBtn" style="padding:7px 14px;background:#0f766e;color:#fff;border:none;border-radius:6px;cursor:pointer;font-weight:600;font-size:12px;">Restore Settings</button></div>' +
    '<script>document.getElementById("restoreBtn").addEventListener("click",function(){var btn=this,st=document.getElementById("st");btn.disabled=true;st.textContent="Restoring...";google.script.run.withSuccessHandler(function(r){btn.disabled=false;if(r&&r.ok){st.style.color="#065f46";st.textContent="Restored "+((r.updated)||0)+" setting(s).";}else{st.style.color="#b91c1c";st.textContent=(r&&r.error)||"Restore failed.";}}).withFailureHandler(function(e){btn.disabled=false;st.style.color="#b91c1c";st.textContent=(e&&e.message)||"Restore failed.";}).importSettingsBackupJson(document.getElementById("imp").value);});</script>' +
    '</div>'
  ).setWidth(520).setHeight(395);
  SpreadsheetApp.getUi().showModalDialog(html, 'Import Settings Backup (JSON)');
}

/**
 * Sheets menu tool to dispose queued orphaned Drive signature files (up to 40 per click).
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet=} ssArg
 * @returns {{ ok: boolean, trashed: number, remaining: number }}
 */
function drainQueuedDriveTrash(ssArg) {
  const ss = ssArg || (typeof SpreadsheetApp !== 'undefined' ? SpreadsheetApp.getActiveSpreadsheet() : null);
  const res = handleAdminDrainTrashQueue_(ss);
  if (ss && typeof ss.toast === 'function') {
    ss.toast(
      res.trashed > 0
        ? ('Disposed ' + res.trashed + ' queued signature file(s). Remaining: ' + res.remaining + '.')
        : 'No queued signature files found.',
      'Grade Portal',
      6
    );
  }
  return res;
}

/**
 * Interactive Sheets menu wrapper for end-of-term rollover (`handleAdminArchiveAndReset_`).
 */
function promptArchiveAndResetTerm() {
  if (typeof SpreadsheetApp === 'undefined') return;
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const ui = SpreadsheetApp.getUi();
  const settings = loadShowcaseSettings_(ss);
  const resp = ui.prompt(
    'Archive & Roll Over Term',
    'This archives current counts to Archive Summary, clears active tabs, and trashes old Drive signatures.\n\nType the current term label ("' + settings.termLabel + '") to confirm:',
    ui.ButtonSet.OK_CANCEL
  );
  if (resp.getSelectedButton() !== ui.Button.OK) return;
  const confirmTerm = String(resp.getResponseText() || '').trim();
  if (confirmTerm !== settings.termLabel) {
    ui.alert('Confirmation term did not match "' + settings.termLabel + '". Rollover cancelled.');
    return;
  }
  const nextResp = ui.prompt(
    'New Term Label (Optional)',
    'Enter the new term label (e.g. AY 2027-2028) or leave blank to keep "' + settings.termLabel + '":',
    ui.ButtonSet.OK_CANCEL
  );
  if (nextResp.getSelectedButton() !== ui.Button.OK) return;
  const res = handleAdminArchiveAndReset_(ss, {
    confirmTerm: confirmTerm,
    newTermLabel: String(nextResp.getResponseText() || '').trim()
  });
  if (res && res.ok) {
    ui.alert('Term "' + res.archivedTerm + '" archived and active tabs cleared. Active term is now "' + res.newTermLabel + '".');
  } else {
    ui.alert((res && res.error) || 'Could not complete term rollover.');
  }
}
