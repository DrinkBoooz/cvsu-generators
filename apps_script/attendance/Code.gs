/**
 * CvSU Classroom Attendance — Google Apps Script Backend (P/A/L/E + LEC/LAB)
 * Bound to an instructor's copied Google Sheet (zero shared data across instructors).
 *
 * Tabs:
 *  - Config: CLASS_TITLE, CLASS_ID, CLASS_MODE (LECTURE_ONLY | LECTURE_LAB), PORTAL_BASE_URL
 *  - Roster: Student ID | Full Name | Section | Pass PIN Hash | QR Token
 *  - Attendance Log: Timestamp | Session Date | Session Type | Student ID | Full Name | Section | Mark | Source | Instructor Label
 */

const ATTENDANCE_CONFIG = Object.freeze({
  APP_VERSION: "1.2.0",
  SLOW_REQUEST_THRESHOLD_MS: 2000,
  MAX_BOUNDED_ROW: 5000,
  AUDIT_TRIM_KEEP: 2000,
  AUDIT_TRIM_THRESHOLD: 2500,
  SHEETS: Object.freeze({
    DASHBOARD: "Overview Dashboard",
    FAQ: "How to Use & FAQ",
    CONFIG: "Config",
    SECTIONS: "Sections",
    ROSTER: "Roster",
    LOG: "Attendance Log",
    AUDIT: "Audit Log",
  }),
  EXPECTED_HEADERS: Object.freeze({
    Config: ["Key", "Value"],
    Sections: ["Section", "Course Code", "Mode"],
    Roster: ["Student ID", "Full Name", "Section", "Pass PIN Hash", "QR Token"],
    "Attendance Log": ["Timestamp", "Session Date", "Session Type", "Student ID", "Full Name", "Section", "Mark", "Source", "Instructor Label"],
    "Audit Log": ["Timestamp", "Action", "Status", "Actor", "Detail"],
  }),
});

const VALID_MARKS = ["P", "A", "L", "E"];
const VALID_SESSION_TYPES = ["LEC", "LAB"];
const VALID_CLASS_MODES = ["LECTURE_ONLY", "LECTURE_LAB", "LAB_ONLY"];
const DEFAULT_PORTAL_BASE_URL = "https://drinkboooz.github.io/cvsu-generators";
const SESSION_TTL_SEC = 12 * 60 * 60; // 12 hours
const MAX_POST_BYTES = 131072; // 128 KB payload guard
const PIN_LOCKOUT_MAX = 5;
const PIN_LOCKOUT_SEC = 600; // 10 min lockout
const PASS_LOOKUP_MAX = 8;
const PASS_LOOKUP_GLOBAL_MAX = 60;
const PASS_LOOKUP_WINDOW_SEC = 300; // 5 min window
const DEFAULT_TOTP_PERIOD_SEC = 30;
const DEFAULT_TOTP_SKEW_STEPS = 1;
const DEFAULT_MAX_OFFLINE_SYNC_DAYS = 30;

function getWorkbookTabSpecs_() {
  return [
    {
      name: ATTENDANCE_CONFIG.SHEETS.DASHBOARD,
      group: "Start Here",
      color: "#1E633F",
      role: "Dashboard",
      purpose: "Live class summary, readiness checks, portal links, and tab directory",
      widths: [235, 130, 145, 110, 120, 145, 280],
      wrapCols: [7],
      filterCols: 0,
    },
    {
      name: ATTENDANCE_CONFIG.SHEETS.FAQ,
      group: "Start Here",
      color: "#1E633F",
      role: "Guide",
      purpose: "Setup steps, scanner workflow, offline QR passes, and troubleshooting",
      widths: [215, 580],
      wrapCols: [2],
      filterCols: 0,
    },
    {
      name: ATTENDANCE_CONFIG.SHEETS.CONFIG,
      group: "Start Here",
      color: "#1E633F",
      role: "Edit Here",
      purpose: "Class title, ID, default mode, QR mode, and Deployment ID",
      widths: [210, 420],
      wrapCols: [2],
      filterCols: 0,
    },
    {
      name: ATTENDANCE_CONFIG.SHEETS.SECTIONS,
      group: "Class Data",
      color: "#2A7A50",
      role: "Edit Here",
      purpose: "Sections, course codes, and Lecture/Lab modes",
      widths: [160, 140, 150],
      wrapCols: [],
      filterCols: 3,
    },
    {
      name: ATTENDANCE_CONFIG.SHEETS.ROSTER,
      group: "Class Data",
      color: "#2A7A50",
      role: "Edit Here",
      purpose: "Student ID, Full Name, Section, Pass PIN Hash, and QR Token",
      widths: [130, 260, 120, 150, 320],
      wrapCols: [],
      filterCols: 5,
    },
    {
      name: ATTENDANCE_CONFIG.SHEETS.LOG,
      group: "Class Data",
      color: "#805600",
      role: "Auto-Managed",
      purpose: "Recorded P/A/L/E scans with deduplication per date, type, and section",
      widths: [155, 110, 95, 130, 240, 110, 75, 115, 160],
      wrapCols: [],
      filterCols: 9,
    },
    {
      name: ATTENDANCE_CONFIG.SHEETS.AUDIT,
      group: "System Logs",
      color: "#64748B",
      role: "Auto-Managed",
      purpose: "Sealed log of sign-ins, PIN changes, imports, backups, and upgrades",
      widths: [155, 160, 90, 130, 360],
      wrapCols: [5],
      filterCols: 5,
    },
  ];
}

function onOpen() {
  const ui = SpreadsheetApp.getUi();
  const jumpMenu = ui.createMenu("Jump to Tab")
    .addItem("Overview Dashboard", "jumpToOverviewDashboard")
    .addItem("How to Use & FAQ", "jumpToHowToUseFaq")
    .addItem("Config", "jumpToConfig")
    .addSeparator()
    .addItem("Sections", "jumpToSections")
    .addItem("Roster", "jumpToRoster")
    .addItem("Attendance Log", "jumpToAttendanceLog")
    .addSeparator()
    .addItem("Audit Log", "jumpToAuditLog");

  const toolsMenu = ui.createMenu("Tools & Maintenance")
    .addItem("Reset & Re-Authorize Permissions", "resetScriptAuthorization")
    .addItem("Run System Diagnostics", "runSystemDiagnostics")
    .addItem("Run DPA/DPO Compliance Check", "runDpoComplianceCheck")
    .addSeparator()
    .addItem("Export Config Backup (JSON)", "showConfigExportModal")
    .addItem("Import Config Backup (JSON)", "showConfigImportModal")
    .addItem("Migrate Plaintext Secrets to Private Storage", "migrateSecretsToPrivate")
    .addItem("Trim Old Audit Log (> 2,000 rows)", "trimOldAuditLog")
    .addSeparator()
    .addItem("Backup & Clear Attendance Log", "clearAttendanceLogKeepRoster");

  ui.createMenu("CvSU Attendance")
    .addItem("Open Navigation Sidebar", "openNavigationSidebar")
    .addItem("Setup / Update Workbook", "applyAllSystemUpgrades")
    .addSubMenu(jumpMenu)
    .addSeparator()
    .addItem("Import Sections from Schedule", "showImportSectionsModal")
    .addItem("Get Shareable Attendance Links", "showShareableAttendanceLinks")
    .addItem("Backfill Student QR Tokens", "backfillRosterTokens")
    .addItem("Set / Rotate Instructor PIN", "promptChangeInstructorPin")
    .addSeparator()
    .addSubMenu(toolsMenu)
    .addToUi();
}

function jumpToOverviewDashboard() { return navigateToSheet(ATTENDANCE_CONFIG.SHEETS.DASHBOARD); }
function jumpToHowToUseFaq() { return navigateToSheet(ATTENDANCE_CONFIG.SHEETS.FAQ); }
function jumpToConfig() { return navigateToSheet(ATTENDANCE_CONFIG.SHEETS.CONFIG); }
function jumpToSections() { return navigateToSheet(ATTENDANCE_CONFIG.SHEETS.SECTIONS); }
function jumpToRoster() { return navigateToSheet(ATTENDANCE_CONFIG.SHEETS.ROSTER); }
function jumpToAttendanceLog() { return navigateToSheet(ATTENDANCE_CONFIG.SHEETS.LOG); }
function jumpToAuditLog() { return navigateToSheet(ATTENDANCE_CONFIG.SHEETS.AUDIT); }

function generateRandomDigits_(len) {
  let out = "";
  while (out.length < len) {
    const hex = Utilities.getUuid().replace(/-/g, "");
    for (let i = 0; i < hex.length && out.length < len; i++) {
      const code = parseInt(hex.charAt(i), 16);
      if (code < 10) out += String(code);
    }
  }
  return out.substring(0, len);
}

function applyAttendanceSheetTheme_(ss, cfgSheet, rosterSheet, logSheet) {
  applyWorkbookUxPolish_(ss);
  void cfgSheet;
  void rosterSheet;
  void logSheet;
}

function applyWorkbookUxPolish_(ss) {
  if (!ss) return;
  const PINE = "#1E633F";
  const SOFT_BG = "#EDF1ED";
  const specs = getWorkbookTabSpecs_();

  // Remove untouched empty default Sheet1 if present
  try {
    const defaultSheet = ss.getSheetByName("Sheet1");
    if (defaultSheet && defaultSheet.getLastRow() === 0 && typeof ss.deleteSheet === "function") {
      ss.deleteSheet(defaultSheet);
    }
  } catch (e) {}

  specs.forEach(function (spec, idx) {
    const sh = ss.getSheetByName(spec.name);
    if (!sh) return;
    try {
      if (typeof ss.setActiveSheet === "function" && typeof ss.moveActiveSheet === "function") {
        ss.setActiveSheet(sh);
        ss.moveActiveSheet(idx + 1);
      }
    } catch (e) {}
    try { if (typeof sh.setTabColor === "function") sh.setTabColor(spec.color); } catch (e) {}
    try { if (typeof sh.setFrozenRows === "function") sh.setFrozenRows(spec.name === ATTENDANCE_CONFIG.SHEETS.DASHBOARD ? 2 : 1); } catch (e) {}
    try {
      if (typeof sh.setColumnWidth === "function" && spec.widths) {
        spec.widths.forEach(function (w, cIdx) { sh.setColumnWidth(cIdx + 1, w); });
      }
      if (typeof sh.setRowHeight === "function") sh.setRowHeight(1, 32);
    } catch (e) {}
    try {
      const colCount = Math.max(1, spec.widths ? spec.widths.length : 2);
      if (spec.name !== ATTENDANCE_CONFIG.SHEETS.DASHBOARD) {
        const hdr = sh.getRange(1, 1, 1, colCount);
        if (typeof hdr.setBackground === "function") {
          hdr.setBackground(PINE).setFontColor("#FFFFFF").setFontWeight("bold").setVerticalAlignment("middle");
        }
      }
      const lastRow = Math.max(2, sh.getLastRow());
      const styledRows = Math.min(Math.max(lastRow, 200), ATTENDANCE_CONFIG.MAX_BOUNDED_ROW);
      if (spec.wrapCols && spec.wrapCols.length) {
        spec.wrapCols.forEach(function (colNum) {
          const wr = sh.getRange(2, colNum, styledRows, 1);
          if (typeof wr.setWrap === "function") wr.setWrap(true);
          if (typeof wr.setVerticalAlignment === "function") wr.setVerticalAlignment("middle");
        });
      }
      if (spec.filterCols > 0 && typeof sh.getFilter === "function" && !sh.getFilter()) {
        const fr = sh.getRange(1, 1, Math.max(2, lastRow), spec.filterCols);
        if (typeof fr.createFilter === "function") fr.createFilter();
      }
      if (spec.name !== ATTENDANCE_CONFIG.SHEETS.DASHBOARD && typeof sh.getBandings === "function") {
        if (!sh.getBandings().length) {
          const br = sh.getRange(1, 1, Math.max(2, lastRow), colCount);
          if (typeof br.applyRowBanding === "function") {
            br.applyRowBanding().setHeaderRowColor(PINE).setFirstRowColor("#FFFFFF").setSecondRowColor(SOFT_BG);
          }
        }
      }
      if (typeof sh.getRange === "function" && spec.name !== ATTENDANCE_CONFIG.SHEETS.DASHBOARD) {
        const frAll = sh.getRange(1, 1, Math.max(2, lastRow), colCount);
        if (typeof frAll.setFontFamily === "function") frAll.setFontFamily("Segoe UI");
      }
      if (spec.name === ATTENDANCE_CONFIG.SHEETS.AUDIT && typeof sh.protect === "function") {
        const existingProt = typeof sh.getProtections === "function" && typeof SpreadsheetApp.ProtectionType !== "undefined"
          ? sh.getProtections(SpreadsheetApp.ProtectionType.SHEET)
          : [];
        if (!existingProt || !existingProt.length) {
          const prot = sh.protect();
          if (prot && typeof prot.setDescription === "function") {
            prot.setDescription("Auto-managed by CvSU Attendance scripts. Do not edit manually.");
          }
          if (prot && typeof prot.setWarningOnly === "function") prot.setWarningOnly(true);
        }
      }
    } catch (e) {}
  });

  // Data validations
  if (typeof SpreadsheetApp.newDataValidation === "function") {
    try {
      const cfgSheet = ss.getSheetByName(ATTENDANCE_CONFIG.SHEETS.CONFIG);
      if (cfgSheet && cfgSheet.getLastRow() >= 2) {
        const keys = cfgSheet.getRange(2, 1, cfgSheet.getLastRow() - 1, 1).getValues();
        for (let i = 0; i < keys.length; i++) {
          const k = String(keys[i][0] || "").trim().toUpperCase();
          if (k === "CLASS_MODE") {
            cfgSheet.getRange(i + 2, 2).setDataValidation(
              SpreadsheetApp.newDataValidation().requireValueInList(VALID_CLASS_MODES, true).setAllowInvalid(false).build()
            );
          } else if (k === "TOKEN_MODE") {
            cfgSheet.getRange(i + 2, 2).setDataValidation(
              SpreadsheetApp.newDataValidation().requireValueInList(["HYBRID", "TOTP_ONLY"], true).setAllowInvalid(false).build()
            );
          }
        }
      }
    } catch (e) {}
    try {
      const secSheet = ss.getSheetByName(ATTENDANCE_CONFIG.SHEETS.SECTIONS);
      if (secSheet) {
        secSheet.getRange("C2:C500").setDataValidation(
          SpreadsheetApp.newDataValidation().requireValueInList(VALID_CLASS_MODES, true).setAllowInvalid(false).build()
        );
      }
    } catch (e) {}
    try {
      const logSheet = ss.getSheetByName(ATTENDANCE_CONFIG.SHEETS.LOG);
      if (logSheet) {
        const markRange = logSheet.getRange("G2:G5000");
        markRange.setDataValidation(
          SpreadsheetApp.newDataValidation().requireValueInList(["P", "L", "E", "A"], true).setAllowInvalid(true).build()
        );
        if (typeof SpreadsheetApp.newConditionalFormatRule === "function" && typeof logSheet.setConditionalFormatRules === "function") {
          logSheet.setConditionalFormatRules([
            SpreadsheetApp.newConditionalFormatRule().whenTextEqualTo("P").setBackground("#E7F0EA").setFontColor("#1E633F").setRanges([markRange]).build(),
            SpreadsheetApp.newConditionalFormatRule().whenTextEqualTo("L").setBackground("#FFF4D8").setFontColor("#805600").setRanges([markRange]).build(),
            SpreadsheetApp.newConditionalFormatRule().whenTextEqualTo("E").setBackground("#EAF1F8").setFontColor("#275E8C").setRanges([markRange]).build(),
            SpreadsheetApp.newConditionalFormatRule().whenTextEqualTo("A").setBackground("#FBEAEC").setFontColor("#A12D35").setRanges([markRange]).build(),
          ]);
        }
      }
    } catch (e) {}
    try {
      const dash = ss.getSheetByName(ATTENDANCE_CONFIG.SHEETS.DASHBOARD);
      if (dash && typeof SpreadsheetApp.newConditionalFormatRule === "function" && typeof dash.setConditionalFormatRules === "function") {
        const roleRange = dash.getRange("F5:F25");
        dash.setConditionalFormatRules([
          SpreadsheetApp.newConditionalFormatRule().whenTextEqualTo("READY").setBackground("#D1FAE5").setFontColor("#065F46").setRanges([roleRange]).build(),
          SpreadsheetApp.newConditionalFormatRule().whenTextEqualTo("Edit Here").setBackground("#D1FAE5").setFontColor("#065F46").setRanges([roleRange]).build(),
          SpreadsheetApp.newConditionalFormatRule().whenTextEqualTo("Guide").setBackground("#D1FAE5").setFontColor("#065F46").setRanges([roleRange]).build(),
          SpreadsheetApp.newConditionalFormatRule().whenTextEqualTo("ACTION NEEDED").setBackground("#FEF3C7").setFontColor("#92400E").setRanges([roleRange]).build(),
          SpreadsheetApp.newConditionalFormatRule().whenTextEqualTo("DEFAULT").setBackground("#FEF3C7").setFontColor("#92400E").setRanges([roleRange]).build(),
          SpreadsheetApp.newConditionalFormatRule().whenTextEqualTo("Auto-Managed").setBackground("#DBEAFE").setFontColor("#1E40AF").setRanges([roleRange]).build(),
        ]);
      }
    } catch (e) {}
  }

  try {
    const overview = ss.getSheetByName(ATTENDANCE_CONFIG.SHEETS.DASHBOARD);
    if (overview && typeof ss.setActiveSheet === "function") ss.setActiveSheet(overview);
  } catch (e) {}
}

function computePortalShortCode_(deploymentId) {
  const clean = String(deploymentId || "").trim();
  if (!clean || typeof Utilities === "undefined" || typeof Utilities.computeDigest !== "function") return "";
  const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, clean);
  let hex = "";
  for (let i = 0; i < 4 && i < bytes.length; i++) {
    const b = bytes[i] < 0 ? bytes[i] + 256 : bytes[i];
    hex += (b < 16 ? "0" : "") + b.toString(16);
  }
  const upper = hex.toUpperCase();
  return upper.length === 8 ? (upper.slice(0, 4) + "-" + upper.slice(4, 8)) : upper;
}

function normalizeWebAppExecUrl_(rawUrl) {
  const s = String(rawUrl || "").trim();
  const m = s.match(/^https:\/\/script\.google\.com\/(?:a\/(?:macros\/[^/]+\/s|[^/]+\/macros\/s)|macros\/s)\/([A-Za-z0-9_-]+)\/exec$/);
  if (m) return "https://script.google.com/macros/s/" + m[1] + "/exec";
  return s;
}

function extractDeploymentId_(rawUrlOrId) {
  const s = String(rawUrlOrId || "").trim();
  if (/^AKfycb[A-Za-z0-9_-]{20,120}$/.test(s)) return s;
  const m = s.match(/\/s\/([A-Za-z0-9_-]+)\/exec$/);
  return m ? m[1] : "";
}

function showShareableAttendanceLinks() {
  const cfg = getConfig_();
  let depId = extractDeploymentId_(cfg.DEPLOYMENT_ID || cfg.WEB_APP_URL || "");
  let usedFallback = false;
  if (!depId) {
    try {
      depId = extractDeploymentId_(ScriptApp.getService().getUrl() || "");
      usedFallback = true;
    } catch (e) {}
  }
  if (!depId) {
    SpreadsheetApp.getUi().alert("Deploy this script as a Web App first (Deploy -> New deployment -> Web app), then open this dialog again.");
    return;
  }
  const base = String(cfg.PORTAL_BASE_URL || DEFAULT_PORTAL_BASE_URL).replace(/\/+$/, "");
  const encodedId = encodeURIComponent(depId);
  const scannerUrl = base + "/?id=" + encodedId;
  const passUrl = base + "/pass.html?id=" + encodedId;
  const shortCode = computePortalShortCode_(depId);
  const announceText = cfg.CLASS_TITLE + " (" + cfg.CLASS_ID + ")\n" +
    "Student QR Pass Link: " + passUrl + "\n" +
    (shortCode ? "Portal Code: " + shortCode : "");
  const esc = function (s) {
    return String(s || "").replace(/[&<>"']/g, function (ch) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch];
    });
  };
  const html =
    '<!doctype html><html><head><meta charset="utf-8"><style>' +
    'body{font-family:"Segoe UI",system-ui,sans-serif;background:#F4F6F3;color:#1F2822;margin:0;padding:16px;font-size:13px;}' +
    '.box{background:#E7F0EA;border:1px solid #C6D8CC;border-radius:8px;padding:12px;margin-bottom:14px;}' +
    '.code{font-family:Consolas,monospace;font-size:15px;font-weight:700;color:#1E633F;margin-top:4px;}' +
    'label{display:block;font-weight:600;margin:10px 0 4px;}' +
    'input{width:100%;box-sizing:border-box;padding:8px;border:1px solid #D6DED8;border-radius:6px;background:#FFFFFF;font-family:Consolas,monospace;font-size:12px;}' +
    '.row{display:flex;gap:8px;margin-top:14px;flex-wrap:wrap;}' +
    'button{padding:8px 12px;border-radius:6px;font-weight:600;cursor:pointer;border:1px solid #1E633F;}' +
    '.pri{background:#1E633F;color:#FFFFFF;}.sec{background:#FFFFFF;color:#1E633F;}' +
    'button:hover{opacity:.92;}#msg{margin-top:8px;color:#1E633F;font-weight:600;min-height:18px;}' +
    '</style></head><body>' +
    '<div class="box"><strong>' + esc(cfg.CLASS_TITLE) + '</strong> (' + esc(cfg.CLASS_ID) + ')<br>' +
    'Mode: ' + esc(cfg.CLASS_MODE) + ' | QR Mode: ' + esc(cfg.TOKEN_MODE) +
    (shortCode ? '<div class="code">Portal Code: ' + esc(shortCode) + '</div>' : '') + '</div>' +
    (usedFallback
      ? '<p style="margin:0 0 10px;color:#805600;font-size:12px;">On Workspace accounts (@cvsu.edu.ph), verify this matches <strong>Deploy &rarr; Manage deployments</strong> (Execute as: Me, Access: Anyone). You can override it via <code>Config &rarr; DEPLOYMENT_ID</code>.</p>'
      : '') +
    '<label>Student QR Pass App URL (installable offline):</label>' +
    '<input id="passUrl" readonly value="' + esc(passUrl) + '">' +
    '<label>Instructor Scanner URL (installable offline):</label>' +
    '<input id="scanUrl" readonly value="' + esc(scannerUrl) + '">' +
    '<textarea id="annText" style="position:absolute;left:-9999px;">' + esc(announceText) + '</textarea>' +
    '<div class="row">' +
    '<button class="pri" id="cAnn">Copy Class Announcement</button>' +
    '<button class="sec" id="cPass">Copy Student Link</button>' +
    '<button class="sec" id="cScan">Copy Scanner Link</button>' +
    '</div><div id="msg"></div>' +
    '<script>' +
    'function cp(id,label){var el=document.getElementById(id),m=document.getElementById("msg");function ok(){m.textContent=label+" copied!";}if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(el.value).then(ok).catch(function(){el.select();document.execCommand("copy");ok();});}else{el.select();document.execCommand("copy");ok();}}' +
    'document.getElementById("cAnn").onclick=function(){cp("annText","Class announcement");};' +
    'document.getElementById("cPass").onclick=function(){cp("passUrl","Student QR Pass link");};' +
    'document.getElementById("cScan").onclick=function(){cp("scanUrl","Instructor Scanner link");};' +
    '</script></body></html>';
  SpreadsheetApp.getUi().showModalDialog(
    HtmlService.createHtmlOutput(html).setWidth(560).setHeight(340),
    "Shareable Attendance Portal Links"
  );
}

function ensureSheetHeaders_(ss, name, headers) {
  let sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
  }
  if (sh.getLastRow() === 0) {
    sh.getRange(1, 1, 1, headers.length).setValues([headers]);
  } else if (sh.getLastRow() >= 1) {
    const cur = sh.getRange(1, 1, 1, headers.length).getValues()[0];
    let dirty = false;
    const merged = headers.map(function (h, i) {
      if (!cur[i]) { dirty = true; return h; }
      return cur[i];
    });
    if (dirty) sh.getRange(1, 1, 1, headers.length).setValues([merged]);
  }
  return sh;
}

function seedDefaultConfig_(ss) {
  const cfgSheet = ensureSheetHeaders_(ss, ATTENDANCE_CONFIG.SHEETS.CONFIG, ATTENDANCE_CONFIG.EXPECTED_HEADERS.Config);
  const defaults = [
    ["CLASS_TITLE", "AY 2026-2027 - All Sections"],
    ["CLASS_ID", "CVSU-ALL-2026"],
    ["CLASS_MODE", "LECTURE_LAB"],
    ["TOKEN_MODE", "HYBRID"],
    ["TOTP_PERIOD_SEC", String(DEFAULT_TOTP_PERIOD_SEC)],
    ["MAX_OFFLINE_SYNC_DAYS", String(DEFAULT_MAX_OFFLINE_SYNC_DAYS)],
    ["PORTAL_BASE_URL", DEFAULT_PORTAL_BASE_URL],
    ["DEPLOYMENT_ID", ""],
    ["WEB_APP_URL", ""],
  ];
  const existing = {};
  if (cfgSheet.getLastRow() >= 2) {
    const rows = cfgSheet.getRange(2, 1, Math.min(cfgSheet.getLastRow() - 1, 100), 1).getValues();
    for (let i = 0; i < rows.length; i++) {
      const k = String(rows[i][0] || "").trim().toUpperCase();
      if (k) existing[k] = true;
    }
  }
  const missing = defaults.filter(function (pair) { return !existing[pair[0]]; });
  if (missing.length > 0) {
    const startRow = Math.max(2, cfgSheet.getLastRow() + 1);
    cfgSheet.getRange(startRow, 1, missing.length, 2).setValues(missing);
  }
}

function isWeakPin_(pin) {
  const p = String(pin || "").trim();
  if (/^(\d)\1+$/.test(p)) return true;
  const blocked = ["123456", "654321", "012345", "543210", "987654", "123123", "112233", "121212", "102030", "696969", "000000", "111111"];
  return blocked.indexOf(p) >= 0;
}

function generateStrongPin_(len) {
  let out = generateRandomDigits_(len || 6);
  let tries = 0;
  while (isWeakPin_(out) && tries < 10) {
    out = generateRandomDigits_(len || 6);
    tries++;
  }
  return out;
}

function backupWorkbookToDrive_(ss, label) {
  if (typeof DriveApp === "undefined" || !DriveApp || typeof DriveApp.getFileById !== "function") {
    return { ok: true, skipped: true };
  }
  if (!ss || typeof ss.getId !== "function") {
    return { ok: true, skipped: true };
  }
  const ssId = String(ss.getId() || "").trim();
  if (!ssId) return { ok: false, error: "Spreadsheet ID unavailable for backup." };
  const safeLabel = String(label || "Backup").replace(/[^A-Za-z0-9._-]+/g, "_").slice(0, 40) || "Backup";
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const backupName = "DanAttendance_Backup_" + safeLabel + "_" + stamp;
  try {
    const srcFile = DriveApp.getFileById(ssId);
    const copy = srcFile.makeCopy(backupName);
    return {
      ok: true,
      backupFileId: typeof copy.getId === "function" ? String(copy.getId() || "") : "",
      backupFileName: backupName,
    };
  } catch (err) {
    return { ok: false, error: "Drive backup failed: " + (err && err.message ? err.message : String(err)) };
  }
}

function ensureMaintenanceTrigger_() {
  if (typeof ScriptApp === "undefined" || !ScriptApp || typeof ScriptApp.getProjectTriggers !== "function") {
    return { installed: false, existing: false };
  }
  const triggers = ScriptApp.getProjectTriggers();
  for (let i = 0; i < triggers.length; i++) {
    if (triggers[i] && typeof triggers[i].getHandlerFunction === "function" && triggers[i].getHandlerFunction() === "runScheduledMaintenance") {
      return { installed: false, existing: true };
    }
  }
  if (typeof ScriptApp.newTrigger === "function") {
    ScriptApp.newTrigger("runScheduledMaintenance").timeBased().everyDays(1).atHour(3).create();
    return { installed: true, existing: false };
  }
  return { installed: false, existing: false };
}

function runScheduledMaintenance(ssArg) {
  const ss = ssArg || SpreadsheetApp.getActiveSpreadsheet();
  return trimOldAuditLog(ss, { silent: true });
}

function trimOldAuditLog(ssArg, opts) {
  const ss = ssArg || SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) return { ok: false, trimmedCount: 0 };
  const silent = Boolean(opts && opts.silent);
  const lock = typeof LockService !== "undefined" ? LockService.getScriptLock() : null;
  if (lock) lock.waitLock(10000);
  try {
    const sh = ss.getSheetByName(ATTENDANCE_CONFIG.SHEETS.AUDIT);
    const keepPlusHeader = ATTENDANCE_CONFIG.AUDIT_TRIM_KEEP + 1;
    if (!sh || sh.getLastRow() <= keepPlusHeader) {
      if (!silent && typeof ss.toast === "function") ss.toast("Audit Log is already under 2,000 rows.", "CvSU Attendance", 5);
      return { ok: true, trimmedCount: 0 };
    }
    const excess = sh.getLastRow() - keepPlusHeader;
    if (typeof PropertiesService !== "undefined") {
      try {
        const anchorVals = sh.getRange(excess + 1, 5, 1, 1).getValues();
        const anchorDetail = String((anchorVals && anchorVals[0] && anchorVals[0][0]) || "");
        const am = anchorDetail.match(/#h:[0-9a-f]{16}$/i);
        if (am) PropertiesService.getScriptProperties().setProperty("ATT_AUDIT_GENESIS_SEAL", am[0]);
      } catch (e) {}
    }
    if (typeof sh.deleteRows === "function") {
      sh.deleteRows(2, excess);
    }
    appendAuditLog_("TRIM_AUDIT_LOG", "OK", "Instructor", "Trimmed " + excess + " older audit row(s)");
    if (!silent && typeof ss.toast === "function") ss.toast("Trimmed " + excess + " older audit row(s).", "CvSU Attendance", 5);
    return { ok: true, trimmedCount: excess };
  } finally {
    if (lock) lock.releaseLock();
  }
}

function applyAllSystemUpgrades(ssArg, opts) {
  const ss = ssArg || SpreadsheetApp.getActiveSpreadsheet();
  const silent = Boolean(opts && opts.silent);
  let generatedPin = "";

  const steps = [
    {
      name: "Bootstrap and migrate private secrets",
      fn: function () {
        const lock = typeof LockService !== "undefined" ? LockService.getScriptLock() : null;
        if (lock) lock.waitLock(10000);
        try {
          const props = PropertiesService.getScriptProperties();
          if (!props.getProperty("SECRET_SALT")) {
            props.setProperty("SECRET_SALT", generateRandomHex_(32));
          }
          const salt = props.getProperty("SECRET_SALT");
          migrateSecretsToPrivate_(ss, props, salt);
          const existingHash = props.getProperty("USHER_PIN_HASH") || "";
          const legacyPin = props.getProperty("USHER_PIN") || "";
          if (!existingHash) {
            if (legacyPin) {
              props.setProperty("USHER_PIN_HASH", hashUsherPin_(legacyPin, salt));
              if (typeof props.deleteProperty === "function") props.deleteProperty("USHER_PIN");
            } else {
              generatedPin = generateStrongPin_(6);
              props.setProperty("USHER_PIN_HASH", hashUsherPin_(generatedPin, salt));
            }
          }
        } finally {
          if (lock) lock.releaseLock();
        }
      },
    },
    {
      name: "Provision canonical tabs and missing headers",
      fn: function () {
        if (!ss) return;
        ensureSheetHeaders_(ss, ATTENDANCE_CONFIG.SHEETS.CONFIG, ATTENDANCE_CONFIG.EXPECTED_HEADERS.Config);
        ensureSheetHeaders_(ss, ATTENDANCE_CONFIG.SHEETS.SECTIONS, ATTENDANCE_CONFIG.EXPECTED_HEADERS.Sections);
        ensureSheetHeaders_(ss, ATTENDANCE_CONFIG.SHEETS.ROSTER, ATTENDANCE_CONFIG.EXPECTED_HEADERS.Roster);
        ensureSheetHeaders_(ss, ATTENDANCE_CONFIG.SHEETS.LOG, ATTENDANCE_CONFIG.EXPECTED_HEADERS["Attendance Log"]);
        ensureSheetHeaders_(ss, ATTENDANCE_CONFIG.SHEETS.AUDIT, ATTENDANCE_CONFIG.EXPECTED_HEADERS["Audit Log"]);
      },
    },
    {
      name: "Seed missing Config defaults",
      fn: function () {
        if (!ss) return;
        seedDefaultConfig_(ss);
      },
    },
    {
      name: "Refresh Overview Dashboard and How to Use & FAQ",
      fn: function () {
        if (!ss) return;
        setupOverviewAndFaqTabs_(ss);
      },
    },
    {
      name: "Backfill student QR tokens",
      fn: function () {
        if (!ss) return;
        backfillRosterTokens(ss);
      },
    },
    {
      name: "Apply workbook styling, validations, and tab protection",
      fn: function () {
        if (!ss) return;
        applyWorkbookUxPolish_(ss);
      },
    },
    {
      name: "Ensure daily maintenance trigger",
      fn: function () {
        ensureMaintenanceTrigger_();
      },
    },
    {
      name: "Validate canonical sheet headers",
      fn: function () {
        if (!ss) return;
        const shCheck = validateAttendanceSchema_(ss);
        if (!shCheck.healthy) {
          throw new Error("Header drift: " + shCheck.issues.slice(0, 3).join("; "));
        }
      },
    },
  ];

  const results = [];
  steps.forEach(function (step) {
    try {
      step.fn();
      results.push({ name: step.name, status: "OK" });
    } catch (err) {
      results.push({
        name: step.name,
        status: "ERROR",
        detail: err && err.message ? String(err.message) : String(err),
      });
    }
  });

  const ok = results.every(function (r) { return r.status === "OK"; });
  appendAuditLog_(
    "APPLY_ALL_UPGRADES",
    ok ? "OK" : "PARTIAL",
    "Instructor",
    generatedPin ? "Initialized workbook and generated PIN hash" : ("Updated workbook (" + results.length + " steps)")
  );

  if (!silent && ss && typeof ss.toast === "function") {
    ss.toast(ok ? "Workbook setup updated." : "Workbook update finished with warnings.", "CvSU Attendance", 5);
  }
  if (!silent) {
    try {
      const ui = SpreadsheetApp.getUi();
      const failed = results.filter(function (r) { return r.status !== "OK"; });
      let msg = generatedPin
        ? "Setup complete. Your generated Instructor PIN is: " + generatedPin + "\n\nSave it now or change it via CvSU Attendance -> Set / Rotate Instructor PIN."
        : (ok ? "Setup and workbook upgrade complete. Existing data and Instructor PIN were preserved." : "Workbook upgrade finished with issues:");
      if (failed.length) {
        msg += "\n\n" + failed.map(function (f) { return "- " + f.name + ": " + (f.detail || f.status); }).join("\n");
      }
      ui.alert(msg);
    } catch (e) {}
  }

  return { ok: ok, steps: results, generatedPin: generatedPin };
}

function setupClassroomSheet() {
  return applyAllSystemUpgrades(SpreadsheetApp.getActiveSpreadsheet());
}

function promptChangeInstructorPin() {
  const ui = SpreadsheetApp.getUi();
  const resp = ui.prompt("Set Instructor PIN", "Enter a 6 to 12 digit numeric PIN (avoid 123456 or repeating digits):", ui.ButtonSet.OK_CANCEL);
  if (resp.getSelectedButton() !== ui.Button.OK) return;
  const pin = String(resp.getResponseText() || "").trim();
  if (!/^\d{6,12}$/.test(pin)) {
    ui.alert("PIN must be 6 to 12 digits.");
    return;
  }
  if (isWeakPin_(pin)) {
    ui.alert("Please choose a stronger PIN (avoid repeating digits or common sequences like 123456).");
    return;
  }
  const lock = typeof LockService !== "undefined" ? LockService.getScriptLock() : null;
  if (lock) lock.waitLock(10000);
  try {
    const props = PropertiesService.getScriptProperties();
    if (!props.getProperty("SECRET_SALT")) {
      props.setProperty("SECRET_SALT", generateRandomHex_(32));
    }
    const salt = props.getProperty("SECRET_SALT");
    props.setProperty("USHER_PIN_HASH", hashUsherPin_(pin, salt));
    if (typeof props.deleteProperty === "function") props.deleteProperty("USHER_PIN");
    revokeSessions_();
    try { CacheService.getScriptCache().remove("AUTH_FAIL:ATT_PIN_FAILS"); } catch (e) {}
    try { props.deleteProperty("ATT_LOCK_ATT_PIN_FAILS"); } catch (e) {}
  } finally {
    if (lock) lock.releaseLock();
  }
  appendAuditLog_("PIN_ROTATED", "OK", "Instructor", "Updated hashed Instructor PIN and revoked prior sessions");
  ui.alert("Instructor PIN updated securely. Earlier scanner sessions have been signed out.");
}

function migrateSecretsToPrivate_(ss, props, salt) {
  const cfgSheet = ss ? ss.getSheetByName(ATTENDANCE_CONFIG.SHEETS.CONFIG) : null;
  if (!cfgSheet || cfgSheet.getLastRow() < 2) return 0;
  const rows = cfgSheet.getDataRange().getValues();
  let migrated = 0;
  for (let i = 1; i < rows.length; i++) {
    const k = String(rows[i][0] || "").trim().toUpperCase();
    const v = String(rows[i][1] || "").trim();
    if (k === "SECRET_SALT" && v && v !== "[PRIVATE]") {
      props.setProperty("SECRET_SALT", v);
      cfgSheet.getRange(i + 1, 2).setValue("[PRIVATE]");
      migrated++;
    } else if (k === "USHER_PIN" && v && v !== "[PRIVATE]") {
      const effectiveSalt = salt || props.getProperty("SECRET_SALT") || generateRandomHex_(32);
      if (!props.getProperty("SECRET_SALT")) props.setProperty("SECRET_SALT", effectiveSalt);
      props.setProperty("USHER_PIN_HASH", hashUsherPin_(v, effectiveSalt));
      if (typeof props.deleteProperty === "function") props.deleteProperty("USHER_PIN");
      cfgSheet.getRange(i + 1, 2).setValue("[PRIVATE]");
      migrated++;
    }
  }
  return migrated;
}

function migrateSecretsToPrivate() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const lock = typeof LockService !== "undefined" ? LockService.getScriptLock() : null;
  if (lock) lock.waitLock(10000);
  let count = 0;
  try {
    const props = PropertiesService.getScriptProperties();
    const salt = props.getProperty("SECRET_SALT") || generateRandomHex_(32);
    if (!props.getProperty("SECRET_SALT")) props.setProperty("SECRET_SALT", salt);
    count = migrateSecretsToPrivate_(ss, props, salt);
    const legacy = props.getProperty("USHER_PIN") || "";
    if (legacy) {
      props.setProperty("USHER_PIN_HASH", hashUsherPin_(legacy, salt));
      if (typeof props.deleteProperty === "function") props.deleteProperty("USHER_PIN");
      count++;
    }
  } finally {
    if (lock) lock.releaseLock();
  }
  if (count > 0) {
    appendAuditLog_("MIGRATE_SECRETS", "OK", "Instructor", "Migrated " + count + " secret(s) to private hashed storage");
  }
  try {
    SpreadsheetApp.getUi().alert(count > 0 ? "Migrated " + count + " secret(s) to private hashed storage." : "No plaintext secrets found in Config.");
  } catch (e) {}
  return { ok: true, migrated: count };
}

function clearAttendanceLogKeepRoster() {
  const ui = SpreadsheetApp.getUi();
  const resp = ui.prompt("Confirm Backup & Clear", 'A Google Drive backup copy will be created first. Type "CLEAR LOGS" to erase Attendance Log rows:', ui.ButtonSet.OK_CANCEL);
  if (resp.getSelectedButton() !== ui.Button.OK) return;
  if (String(resp.getResponseText() || "").trim() !== "CLEAR LOGS") return;
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const cfg = getConfig_();
  const backup = backupWorkbookToDrive_(ss, cfg.CLASS_ID || "Attendance");
  if (!backup.ok) {
    ui.alert("Backup failed, so Attendance Log was NOT cleared.\n\n" + (backup.error || "Unknown Drive error."));
    return;
  }
  const lock = typeof LockService !== "undefined" ? LockService.getScriptLock() : null;
  if (lock) lock.waitLock(10000);
  let count = 0;
  try {
    const logSheet = ss.getSheetByName(ATTENDANCE_CONFIG.SHEETS.LOG);
    if (logSheet && logSheet.getLastRow() > 1) {
      count = logSheet.getLastRow() - 1;
      logSheet.deleteRows(2, count);
    }
  } finally {
    if (lock) lock.releaseLock();
  }
  appendAuditLog_("CLEAR_LOGS", "OK", "Instructor", "Cleared " + count + " Attendance Log rows" + (backup.backupFileName ? " (backup: " + backup.backupFileName + ")" : ""));
  ui.alert("Cleared " + count + " Attendance Log row(s)." + (backup.backupFileName ? "\nBackup saved to Drive: " + backup.backupFileName : ""));
}

function backfillRosterTokens(ssArg) {
  const ss = ssArg || SpreadsheetApp.getActiveSpreadsheet();
  const cfg = getConfig_();
  const lock = typeof LockService !== "undefined" ? LockService.getScriptLock() : null;
  if (lock) lock.waitLock(10000);
  try {
    const rosterSheet = ss.getSheetByName(ATTENDANCE_CONFIG.SHEETS.ROSTER);
    if (!rosterSheet || rosterSheet.getLastRow() < 2) return { ok: true, updated: 0 };

    const range = rosterSheet.getRange(2, 1, rosterSheet.getLastRow() - 1, 5);
    const values = range.getValues();
    let updated = 0;
    for (let i = 0; i < values.length; i++) {
      const sid = normalizeId_(values[i][0]);
      if (!sid) continue;
      const expected = generateStudentToken_(cfg.CLASS_ID, sid, cfg.SECRET_SALT);
      if (values[i][4] !== expected) {
        values[i][4] = expected;
        updated++;
      }
    }
    if (updated > 0) {
      range.setValues(values);
    }
    return { ok: true, updated: updated };
  } finally {
    if (lock) lock.releaseLock();
  }
}

function resetScriptAuthorization() {
  try {
    if (typeof ScriptApp !== "undefined" && typeof ScriptApp.invalidateAuth === "function") {
      ScriptApp.invalidateAuth();
    }
    try {
      SpreadsheetApp.getUi().alert(
        "Authorization Cleared",
        "Previous permissions were revoked. Click CvSU Attendance -> Setup / Update Workbook to approve fresh Google Drive permissions.",
        SpreadsheetApp.getUi().ButtonSet.OK
      );
    } catch (e) {}
    return { ok: true };
  } catch (err) {
    const msg = err && err.message ? err.message : String(err);
    try { SpreadsheetApp.getUi().alert("Could Not Clear Authorization", msg, SpreadsheetApp.getUi().ButtonSet.OK); } catch (e) {}
    return { ok: false, error: msg };
  }
}

function runSystemDiagnostics(ssArg, opts) {
  const ss = ssArg || SpreadsheetApp.getActiveSpreadsheet();
  const silent = Boolean(opts && opts.silent);
  const props = PropertiesService.getScriptProperties();
  const checks = [];

  const hasPin = Boolean(props.getProperty("USHER_PIN_HASH"));
  const isV3Pin = /^v3:\d+\$[a-f0-9]{16,64}\$[a-f0-9]{64}$/i.test(String(props.getProperty("USHER_PIN_HASH") || ""));
  checks.push({
    name: "Instructor PIN Security",
    status: !hasPin ? "WARN" : (isV3Pin ? "PASS" : "WARN"),
    detail: !hasPin ? "Not configured. Run Setup / Update Workbook." : (isV3Pin ? "Salted PBKDF2-style v3 hash." : "Legacy hash detected. Run Setup / Update Workbook or sign in to upgrade."),
  });

  const schema = validateAttendanceSchema_(ss);
  checks.push({
    name: "Canonical Sheet Headers",
    status: schema.healthy ? "PASS" : "FAIL",
    detail: schema.healthy ? ("All " + schema.checkedSheets + " tabs valid.") : schema.issues.join("; "),
  });

  const chain = verifyAuditLogChain_(ss);
  checks.push({
    name: "Audit Log Integrity Chain",
    status: chain.ok ? "PASS" : "WARN",
    detail: chain.ok ? ("Verified " + chain.checked + " sealed entr" + (chain.checked === 1 ? "y" : "ies") + ".") : ("Chain mismatch at row(s): " + chain.brokenRows.slice(0, 10).join(", ")),
  });

  const rosterSh = ss.getSheetByName(ATTENDANCE_CONFIG.SHEETS.ROSTER);
  const logSh = ss.getSheetByName(ATTENDANCE_CONFIG.SHEETS.LOG);
  const audSh = ss.getSheetByName(ATTENDANCE_CONFIG.SHEETS.AUDIT);
  const rosterRows = rosterSh && rosterSh.getLastRow() >= 2 ? (rosterSh.getLastRow() - 1) : 0;
  const logRows = logSh && logSh.getLastRow() >= 2 ? (logSh.getLastRow() - 1) : 0;
  const audRows = audSh && audSh.getLastRow() >= 2 ? (audSh.getLastRow() - 1) : 0;
  checks.push({
    name: "Sheet Capacity",
    status: (logRows >= 4000 || audRows > ATTENDANCE_CONFIG.AUDIT_TRIM_THRESHOLD) ? "WARN" : "PASS",
    detail: "Roster: " + rosterRows + "/" + ATTENDANCE_CONFIG.MAX_BOUNDED_ROW + ", Log: " + logRows + "/" + ATTENDANCE_CONFIG.MAX_BOUNDED_ROW + ", Audit Log: " + audRows + " row(s).",
  });

  if (!silent) {
    try {
      const msg = checks.map(function (c) { return "[" + c.status + "] " + c.name + ": " + c.detail; }).join("\n");
      SpreadsheetApp.getUi().alert("CvSU Attendance Diagnostics (v" + ATTENDANCE_CONFIG.APP_VERSION + ")", msg, SpreadsheetApp.getUi().ButtonSet.OK);
    } catch (e) {}
  }
  return { ok: checks.every(function (c) { return c.status !== "FAIL"; }), checks: checks };
}

function runDpoComplianceCheck(ssArg, opts) {
  const ss = ssArg || SpreadsheetApp.getActiveSpreadsheet();
  const silent = Boolean(opts && opts.silent);
  const checks = [];
  const props = PropertiesService.getScriptProperties();

  // 1. Plaintext secrets in Config
  let cfgPlain = 0;
  const cfgSh = ss.getSheetByName(ATTENDANCE_CONFIG.SHEETS.CONFIG);
  if (cfgSh && cfgSh.getLastRow() >= 2) {
    cfgSh.getRange(2, 1, cfgSh.getLastRow() - 1, 2).getValues().forEach(function (r) {
      const k = String(r[0] || "").trim().toUpperCase();
      const v = String(r[1] || "").trim();
      if ((k === "USHER_PIN" || k === "SECRET_SALT") && v && v !== "[PRIVATE]") cfgPlain++;
    });
  }
  checks.push({
    name: "Config Secrets Isolation",
    status: cfgPlain === 0 ? "PASS" : "FAIL",
    detail: cfgPlain === 0 ? "No plaintext secrets found on Config tab." : (cfgPlain + " plaintext secret(s) on Config tab. Run Migrate Plaintext Secrets."),
  });

  // 2. Instructor PIN Hash Strength
  const pinHash = String(props.getProperty("USHER_PIN_HASH") || "");
  checks.push({
    name: "Instructor PIN Encryption",
    status: /^v3:\d+\$[a-f0-9]{16,64}\$[a-f0-9]{64}$/i.test(pinHash) ? "PASS" : (pinHash ? "WARN" : "FAIL"),
    detail: /^v3:/i.test(pinHash) ? "Salted v3 PBKDF2-style hash stored in Script Properties." : (pinHash ? "Legacy H2 hash; re-run Setup / Update Workbook or sign in to upgrade." : "Instructor PIN not set."),
  });

  // 3. Audit Log HMAC Chain
  const chain = verifyAuditLogChain_(ss);
  checks.push({
    name: "Audit Log Integrity Chain",
    status: chain.ok ? "PASS" : "FAIL",
    detail: chain.ok ? ("Verified " + chain.checked + " sealed audit entr" + (chain.checked === 1 ? "y" : "ies") + ".") : ("Tampered/broken chain at row(s): " + chain.brokenRows.slice(0, 10).join(", ")),
  });

  // 4. Roster Pass PIN Encryption (no short plaintext PINs in Col D)
  let plainPassPins = 0;
  const rosterSh = ss.getSheetByName(ATTENDANCE_CONFIG.SHEETS.ROSTER);
  if (rosterSh && rosterSh.getLastRow() >= 2) {
    rosterSh.getRange(2, 4, Math.min(rosterSh.getLastRow() - 1, ATTENDANCE_CONFIG.MAX_BOUNDED_ROW), 1).getValues().forEach(function (r) {
      const v = String(r[0] || "").trim();
      if (v && !/^[A-F0-9]{16}$/i.test(v) && !/^[A-F0-9]{64}$/i.test(v)) plainPassPins++;
    });
  }
  checks.push({
    name: "Roster Pass PIN Format",
    status: plainPassPins === 0 ? "PASS" : "WARN",
    detail: plainPassPins === 0 ? "All populated Pass PIN Hash cells are hashed." : (plainPassPins + " Roster row(s) may contain plaintext Pass PINs."),
  });

  // 5. Workbook Sharing Posture (DriveApp)
  let shareStatus = "PASS";
  let shareDetail = "Unable to inspect Drive sharing in this runtime; verify manually that the spreadsheet is Restricted.";
  if (typeof DriveApp !== "undefined" && typeof DriveApp.getFileById === "function" && ss && typeof ss.getId === "function") {
    try {
      const ssId = ss.getId();
      if (ssId) {
        const file = DriveApp.getFileById(ssId);
        if (file && typeof file.getSharingAccess === "function") {
          const access = String(file.getSharingAccess() || "").toUpperCase();
          if (access.indexOf("ANYONE") !== -1) {
            shareStatus = "FAIL";
            shareDetail = "Workbook sharing is " + access + ". Change sharing to Restricted immediately.";
          } else if (access.indexOf("DOMAIN") !== -1) {
            shareStatus = "WARN";
            shareDetail = "Workbook sharing is domain-wide (" + access + "). Restrict sharing to the instructor only.";
          } else {
            shareStatus = "PASS";
            shareDetail = "Workbook sharing is Restricted (" + (access || "PRIVATE") + ").";
          }
        }
      }
    } catch (err) {
      shareStatus = "WARN";
      shareDetail = "Could not inspect sharing posture. Verify Drive permissions or run Reset & Re-Authorize Permissions.";
    }
  }
  checks.push({ name: "Workbook Sharing Posture", status: shareStatus, detail: shareDetail });

  let passCount = 0;
  let warnCount = 0;
  let failCount = 0;
  checks.forEach(function (c) {
    if (c.status === "PASS") passCount++;
    else if (c.status === "WARN") warnCount++;
    else failCount++;
  });
  const ok = failCount === 0;
  appendAuditLog_("DPO_COMPLIANCE_CHECK", ok ? "OK" : "WARN", "Instructor", "PASS=" + passCount + " WARN=" + warnCount + " FAIL=" + failCount);

  if (!silent) {
    try {
      const lines = ["RA 10173 / DPA / DPO Compliance Check", "Summary: " + passCount + " PASS, " + warnCount + " WARN, " + failCount + " FAIL", ""].concat(
        checks.map(function (c, i) { return (i + 1) + ". [" + c.status + "] " + c.name + ": " + c.detail; })
      );
      SpreadsheetApp.getUi().alert("DPA/DPO Compliance Check", lines.join("\n"), SpreadsheetApp.getUi().ButtonSet.OK);
    } catch (e) {}
  }
  return { ok: ok, passCount: passCount, warnCount: warnCount, failCount: failCount, checks: checks };
}

function showConfigExportModal() {
  const cfg = getConfig_();
  const safe = {
    CLASS_TITLE: cfg.CLASS_TITLE,
    CLASS_ID: cfg.CLASS_ID,
    CLASS_MODE: cfg.CLASS_MODE,
    TOKEN_MODE: cfg.TOKEN_MODE,
    TOTP_PERIOD_SEC: cfg.TOTP_PERIOD_SEC,
    MAX_OFFLINE_SYNC_DAYS: cfg.MAX_OFFLINE_SYNC_DAYS,
    PORTAL_BASE_URL: cfg.PORTAL_BASE_URL,
  };
  const jsonText = JSON.stringify(safe, null, 2).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const html = HtmlService.createHtmlOutput(
    '<div style="font-family:system-ui,sans-serif;padding:12px;font-size:13px;">' +
    '<p style="margin:0 0 8px;">Copy this config backup. PINs and signing keys are excluded.</p>' +
    '<textarea id="c" style="width:100%;height:240px;font-family:monospace;font-size:12px;border:1px solid #cbd5e1;border-radius:6px;padding:6px;">' + jsonText + '</textarea>' +
    '<div style="margin-top:10px;text-align:right;"><button id="cp" style="padding:7px 14px;background:#1E633F;color:#fff;border:none;border-radius:6px;cursor:pointer;font-weight:600;">Copy JSON</button></div>' +
    '<script>document.getElementById("cp").onclick=function(){var b=this,t=document.getElementById("c");function d(){b.textContent="Copied!";}if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(t.value).then(d).catch(function(){t.select();document.execCommand("copy");d();});}else{t.select();document.execCommand("copy");d();}};</script></div>'
  ).setWidth(520).setHeight(370);
  SpreadsheetApp.getUi().showModalDialog(html, "Export Config Backup (JSON)");
}

function importConfigBackupJson(rawJson, ssArg) {
  const ss = ssArg || SpreadsheetApp.getActiveSpreadsheet();
  let parsed;
  try {
    parsed = JSON.parse(String(rawJson || "").trim());
  } catch (e) {
    return { ok: false, error: "Invalid JSON format." };
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { ok: false, error: "Config backup must be a JSON object." };
  }
  const allowed = ["CLASS_TITLE", "CLASS_ID", "CLASS_MODE", "TOKEN_MODE", "TOTP_PERIOD_SEC", "MAX_OFFLINE_SYNC_DAYS", "PORTAL_BASE_URL"];
  const lock = typeof LockService !== "undefined" ? LockService.getScriptLock() : null;
  if (lock) lock.waitLock(10000);
  let updated = 0;
  try {
    const cfgSheet = ensureSheetHeaders_(ss, ATTENDANCE_CONFIG.SHEETS.CONFIG, ATTENDANCE_CONFIG.EXPECTED_HEADERS.Config);
    const rows = cfgSheet.getLastRow() >= 2 ? cfgSheet.getRange(2, 1, cfgSheet.getLastRow() - 1, 2).getValues() : [];
    const idxByKey = {};
    for (let i = 0; i < rows.length; i++) {
      idxByKey[String(rows[i][0] || "").trim().toUpperCase()] = i;
    }
    allowed.forEach(function (k) {
      if (!Object.prototype.hasOwnProperty.call(parsed, k)) return;
      const val = safeCell_(String(parsed[k] == null ? "" : parsed[k]).trim());
      if (Object.prototype.hasOwnProperty.call(idxByKey, k)) {
        cfgSheet.getRange(idxByKey[k] + 2, 2).setValue(val);
      } else {
        cfgSheet.appendRow([k, val]);
      }
      updated++;
    });
  } finally {
    if (lock) lock.releaseLock();
  }
  appendAuditLog_("IMPORT_CONFIG", "OK", "Instructor", "Restored " + updated + " config setting(s)");
  return { ok: true, updated: updated };
}

function showConfigImportModal() {
  const html = HtmlService.createHtmlOutput(
    '<div style="font-family:system-ui,sans-serif;padding:12px;font-size:13px;">' +
    '<p style="margin:0 0 8px;">Paste a Config Backup JSON below, then click Restore Config.</p>' +
    '<textarea id="imp" style="width:100%;height:220px;font-family:monospace;font-size:12px;border:1px solid #cbd5e1;border-radius:6px;padding:6px;"></textarea>' +
    '<div id="st" style="margin-top:6px;font-size:12px;min-height:16px;color:#1E633F;"></div>' +
    '<div style="margin-top:8px;text-align:right;"><button id="rb" style="padding:7px 14px;background:#1E633F;color:#fff;border:none;border-radius:6px;cursor:pointer;font-weight:600;">Restore Config</button></div>' +
    '<script>document.getElementById("rb").onclick=function(){var b=this,s=document.getElementById("st");b.disabled=true;s.textContent="Restoring...";google.script.run.withSuccessHandler(function(r){b.disabled=false;if(r&&r.ok){s.style.color="#1E633F";s.textContent="Restored "+r.updated+" setting(s).";}else{s.style.color="#A12D35";s.textContent=(r&&r.error)||"Restore failed.";}}).withFailureHandler(function(e){b.disabled=false;s.style.color="#A12D35";s.textContent=String(e&&e.message||e);}).importConfigBackupJson(document.getElementById("imp").value);};</script></div>'
  ).setWidth(520).setHeight(370);
  SpreadsheetApp.getUi().showModalDialog(html, "Import Config Backup (JSON)");
}

/**
 * Structured PII-free error logger returning a correlation ID (Grade Showcase parity).
 */
function logEndpointError_(endpoint, action, err) {
  let rand = "";
  try {
    rand = Utilities.getUuid().replace(/-/g, "").slice(0, 8).toUpperCase();
  } catch (e) {
    rand = Math.random().toString(16).slice(2, 10).toUpperCase();
  }
  const correlationId = "ERR-" + rand;
  const message = err && err.message ? String(err.message).slice(0, 300) : String(err || "Unknown error").slice(0, 300);
  const stack = err && err.stack ? String(err.stack).split("\n").slice(0, 4).join(" | ").slice(0, 500) : "";
  if (typeof console !== "undefined" && typeof console.error === "function") {
    console.error(JSON.stringify({
      correlationId: correlationId,
      endpoint: String(endpoint || "unknown"),
      action: String(action || "default"),
      message: message,
      stack: stack,
    }));
  }
  return correlationId;
}

function traceSlowRequest_(endpoint, action, startedAtMs) {
  const durationMs = Date.now() - startedAtMs;
  if (durationMs < ATTENDANCE_CONFIG.SLOW_REQUEST_THRESHOLD_MS) return;
  if (typeof console !== "undefined" && typeof console.warn === "function") {
    console.warn(JSON.stringify({
      slowRequest: true,
      endpoint: String(endpoint || "unknown"),
      action: String(action || "default"),
      durationMs: durationMs,
    }));
  }
}

function validateAttendanceSchema_(ss) {
  const issues = [];
  let checked = 0;
  const expectedMap = ATTENDANCE_CONFIG.EXPECTED_HEADERS;
  Object.keys(expectedMap).forEach(function (name) {
    const sh = ss ? ss.getSheetByName(name) : null;
    if (!sh) {
      issues.push("Missing tab: " + name);
      return;
    }
    checked++;
    const exp = expectedMap[name];
    if (sh.getLastRow() < 1) {
      issues.push("Empty header row: " + name);
      return;
    }
    const hdr = sh.getRange(1, 1, 1, exp.length).getValues()[0];
    for (let i = 0; i < exp.length; i++) {
      if (String(hdr[i] || "").trim().toLowerCase() !== exp[i].toLowerCase()) {
        issues.push(name + " col " + (i + 1) + " expected '" + exp[i] + "'");
        break;
      }
    }
  });
  return { healthy: issues.length === 0, checkedSheets: checked, issues: issues };
}

/**
 * HTTP GET handler (strictly read-only, zero PII — Grade Showcase parity).
 */
function doGet(e) {
  const startedAt = Date.now();
  const action = e && e.parameter && e.parameter.action ? String(e.parameter.action).trim().toLowerCase() : "public";
  const jsonOut = function (obj) {
    return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
  };
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const cfg = getConfig_();
    const schemaHealth = validateAttendanceSchema_(ss);
    if (action === "health") {
      return jsonOut({
        ok: true,
        version: ATTENDANCE_CONFIG.APP_VERSION,
        classId: cfg.CLASS_ID,
        schemaHealth: schemaHealth,
      });
    }
    const secData = loadSectionsMap_(cfg, loadRosterEntries_().list);
    return jsonOut({
      ok: true,
      version: ATTENDANCE_CONFIG.APP_VERSION,
      classTitle: cfg.CLASS_TITLE,
      classId: cfg.CLASS_ID,
      classMode: cfg.CLASS_MODE,
      sections: secData.sections.map(function (s) { return s.section; }),
      schemaHealth: schemaHealth,
    });
  } catch (err) {
    const correlationId = logEndpointError_("doGet", action, err);
    return jsonOut({ ok: false, status: "ERROR", message: "An internal error occurred. Reference: " + correlationId, correlationId: correlationId });
  } finally {
    traceSlowRequest_("doGet", action, startedAt);
  }
}

function setupOverviewAndFaqTabs_(ss) {
  const PINE = "#1E633F";
  const PINE_DARK = "#174E31";
  const SOFT = "#E7F0EA";
  const cfg = getConfig_();
  const props = PropertiesService.getScriptProperties();

  // Overview Dashboard tab (bounded Excel-safe formulas + Readiness + Portal Links + Section Summary)
  let dash = ss.getSheetByName(ATTENDANCE_CONFIG.SHEETS.DASHBOARD);
  if (!dash) {
    dash = ss.insertSheet(ATTENDANCE_CONFIG.SHEETS.DASHBOARD, 0);
  }
  try {
    dash.setTabColor(PINE);
    if (typeof dash.clear === "function") dash.clear();

    const kpiRows = [
      ["Class Overview", "Value", "Source Tab"],
      ["App Version", ATTENDANCE_CONFIG.APP_VERSION, "Attendance Backend"],
      ["Total Sections", "=COUNTA(Sections!$A$2:$A$500)", "Sections"],
      ["Roster Rows", "=COUNTA(Roster!$A$2:$A$5000)", "Roster"],
      ["Attendance Records", "=COUNTA('Attendance Log'!$A$2:$A$5000)", "Attendance Log"],
      ["Present (P)", '=COUNTIF(\'Attendance Log\'!$G$2:$G$5000,"P")', "Attendance Log"],
      ["Late (L)", '=COUNTIF(\'Attendance Log\'!$G$2:$G$5000,"L")', "Attendance Log"],
      ["Excused (E)", '=COUNTIF(\'Attendance Log\'!$G$2:$G$5000,"E")', "Attendance Log"],
      ["Absent (A)", '=COUNTIF(\'Attendance Log\'!$G$2:$G$5000,"A")', "Attendance Log"],
      ["Attendance Rate (P+L+E)", '=IF(COUNTA(\'Attendance Log\'!$G$2:$G$5000)=0,0,(COUNTIF(\'Attendance Log\'!$G$2:$G$5000,"P")+COUNTIF(\'Attendance Log\'!$G$2:$G$5000,"L")+COUNTIF(\'Attendance Log\'!$G$2:$G$5000,"E"))/COUNTA(\'Attendance Log\'!$G$2:$G$5000))', "Computed"],
    ];

    const depId = extractDeploymentId_(cfg.DEPLOYMENT_ID || cfg.WEB_APP_URL || "");
    const basePortal = String(cfg.PORTAL_BASE_URL || DEFAULT_PORTAL_BASE_URL).replace(/\/+$/, "");
    const passUrl = depId ? (basePortal + "/pass.html?id=" + encodeURIComponent(depId)) : "";
    const scanUrl = depId ? (basePortal + "/?id=" + encodeURIComponent(depId)) : "";
    const portalRows = [
      ["Web Portal Links", "Quick Open", "Notes"],
      ["Student QR Pass", passUrl ? ('=HYPERLINK("' + passUrl + '","Open Pass App ->")') : "Set DEPLOYMENT_ID in Config", "Share with classes"],
      ["Instructor Scanner", scanUrl ? ('=HYPERLINK("' + scanUrl + '","Open Scanner ->")') : "Set DEPLOYMENT_ID in Config", "Bookmark on phone"],
    ];

    const hasPin = Boolean(props.getProperty("USHER_PIN_HASH"));
    const isV3Pin = /^v3:\d+\$[a-f0-9]{16,64}\$[a-f0-9]{64}$/i.test(String(props.getProperty("USHER_PIN_HASH") || ""));
    const secSh = ss.getSheetByName(ATTENDANCE_CONFIG.SHEETS.SECTIONS);
    const secCount = secSh && secSh.getLastRow() >= 2 ? (secSh.getLastRow() - 1) : 0;
    const rosterSh = ss.getSheetByName(ATTENDANCE_CONFIG.SHEETS.ROSTER);
    const rosterCount = rosterSh && rosterSh.getLastRow() >= 2 ? (rosterSh.getLastRow() - 1) : 0;
    let shareStatus = "DEFAULT";
    let shareDetail = "Verify sharing is Restricted";
    if (typeof DriveApp !== "undefined" && typeof DriveApp.getFileById === "function" && typeof ss.getId === "function") {
      try {
        const f = DriveApp.getFileById(ss.getId());
        if (f && typeof f.getSharingAccess === "function") {
          const acc = String(f.getSharingAccess() || "").toUpperCase();
          if (acc.indexOf("ANYONE") !== -1) {
            shareStatus = "ACTION NEEDED";
            shareDetail = "Change sharing to Restricted now";
          } else if (acc.indexOf("DOMAIN") !== -1) {
            shareStatus = "DEFAULT";
            shareDetail = "Restrict domain sharing to instructor";
          } else {
            shareStatus = "READY";
            shareDetail = "Spreadsheet is Restricted";
          }
        }
      } catch (e) {}
    }

    const readinessRows = [
      ["Pre-Flight Readiness", "Status", "Action Needed"],
      ["Instructor PIN", (hasPin && isV3Pin) ? "READY" : (hasPin ? "DEFAULT" : "ACTION NEEDED"), (hasPin && isV3Pin) ? "Encrypted (v3) in Script Properties" : (hasPin ? "Run Setup / Update Workbook to upgrade" : "Run Setup / Update Workbook")],
      ["Portal Link (?id=)", depId ? "READY" : "DEFAULT", depId ? ("Portal Code: " + (computePortalShortCode_(depId) || depId.slice(0, 10))) : "Set DEPLOYMENT_ID in Config tab"],
      ["Sections Configured", secCount > 0 ? "READY" : "ACTION NEEDED", secCount > 0 ? (secCount + " section(s) listed") : "Import Sections from Schedule"],
      ["Class Roster", rosterCount > 0 ? "READY" : "ACTION NEEDED", rosterCount > 0 ? (rosterCount + " student row(s)") : "Paste roster into Roster tab"],
      ["Workbook Sharing", shareStatus, shareDetail],
    ];

    const tabDirectory = [["Workbook Tab (Click to Jump)", "Access", "Purpose"]];
    getWorkbookTabSpecs_().forEach(function (spec) {
      if (spec.name === ATTENDANCE_CONFIG.SHEETS.DASHBOARD) return;
      const targetSh = ss.getSheetByName(spec.name);
      const gid = targetSh && typeof targetSh.getSheetId === "function" ? targetSh.getSheetId() : null;
      const linkCell = gid !== null
        ? ('=HYPERLINK("#gid=' + gid + '","' + spec.name.replace(/"/g, '""') + ' ->")')
        : spec.name;
      tabDirectory.push([linkCell, spec.role, spec.purpose]);
    });

    // Discover up to 20 sections for native Per-Section Progress Summary
    const secSet = {};
    if (secSh && secSh.getLastRow() >= 2) {
      secSh.getRange(2, 1, Math.min(secSh.getLastRow() - 1, 200), 1).getValues().forEach(function (r) {
        const s = String(r[0] || "").trim();
        if (s) secSet[s] = true;
      });
    }
    if (rosterSh && rosterSh.getLastRow() >= 2) {
      rosterSh.getRange(2, 3, Math.min(rosterSh.getLastRow() - 1, 5000), 1).getValues().forEach(function (r) {
        const s = String(r[0] || "").trim();
        if (s) secSet[s] = true;
      });
    }
    const activeSections = Object.keys(secSet).sort().slice(0, 20);
    const secSummaryRows = [["Section Summary", "Roster", "Present (P)", "Late (L)", "Excused (E)", "Absent (A)", "Present Bar"]];
    activeSections.forEach(function (sec) {
      const escSec = sec.replace(/"/g, '""');
      secSummaryRows.push([
        safeCell_(sec),
        '=COUNTIF(Roster!$C$2:$C$5000,"' + escSec + '")',
        '=COUNTIFS(\'Attendance Log\'!$F$2:$F$5000,"' + escSec + '",\'Attendance Log\'!$G$2:$G$5000,"P")',
        '=COUNTIFS(\'Attendance Log\'!$F$2:$F$5000,"' + escSec + '",\'Attendance Log\'!$G$2:$G$5000,"L")',
        '=COUNTIFS(\'Attendance Log\'!$F$2:$F$5000,"' + escSec + '",\'Attendance Log\'!$G$2:$G$5000,"E")',
        '=COUNTIFS(\'Attendance Log\'!$F$2:$F$5000,"' + escSec + '",\'Attendance Log\'!$G$2:$G$5000,"A")',
        "SPARKLINE_PLACEHOLDER",
      ]);
    });
    if (!activeSections.length) {
      secSummaryRows.push(["No sections configured yet", 0, 0, 0, 0, 0, ""]);
    }

    const portalStart = 3 + kpiRows.length + 1;
    const readyStart = 3 + tabDirectory.length + 1;
    const secStart = Math.max(portalStart + portalRows.length + 1, readyStart + readinessRows.length + 1);
    const totalRows = Math.max(secStart + secSummaryRows.length, 24);
    const grid = [];
    for (let r = 0; r < totalRows; r++) grid.push(["", "", "", "", "", "", ""]);

    grid[0][0] = "CvSU Classroom Attendance: Instructor Control Center";
    grid[1][0] = '=IFERROR("Class: "&VLOOKUP("CLASS_TITLE",Config!$A$2:$B$50,2,FALSE)&"  |  ID: "&VLOOKUP("CLASS_ID",Config!$A$2:$B$50,2,FALSE)&"  |  Mode: "&VLOOKUP("CLASS_MODE",Config!$A$2:$B$50,2,FALSE)&"  |  QR: "&VLOOKUP("TOKEN_MODE",Config!$A$2:$B$50,2,FALSE),"Use CvSU Attendance -> Open Navigation Sidebar for quick navigation")';

    for (let i = 0; i < kpiRows.length; i++) {
      grid[3 + i][0] = kpiRows[i][0];
      grid[3 + i][1] = kpiRows[i][1];
      grid[3 + i][2] = kpiRows[i][2];
    }
    for (let j = 0; j < portalRows.length; j++) {
      grid[portalStart + j][0] = portalRows[j][0];
      grid[portalStart + j][1] = portalRows[j][1];
      grid[portalStart + j][2] = portalRows[j][2];
    }
    for (let k = 0; k < tabDirectory.length; k++) {
      grid[3 + k][4] = tabDirectory[k][0];
      grid[3 + k][5] = tabDirectory[k][1];
      grid[3 + k][6] = tabDirectory[k][2];
    }
    for (let m = 0; m < readinessRows.length; m++) {
      grid[readyStart + m][4] = readinessRows[m][0];
      grid[readyStart + m][5] = readinessRows[m][1];
      grid[readyStart + m][6] = readinessRows[m][2];
    }
    for (let s = 0; s < secSummaryRows.length; s++) {
      for (let c = 0; c < 7; c++) {
        let val = secSummaryRows[s][c];
        if (s > 0 && c === 6 && val === "SPARKLINE_PLACEHOLDER") {
          const exactRow = secStart + s + 1;
          val = '=IF(SUM(C' + exactRow + ':F' + exactRow + ')>0,SPARKLINE({C' + exactRow + '+D' + exactRow + '+E' + exactRow + ',F' + exactRow + '},{"charttype","bar";"color1","#1E633F";"color2","#FBEAEC"}),"")';
        }
        grid[secStart + s][c] = val;
      }
    }

    dash.getRange(1, 1, grid.length, 7).setValues(grid);
    try {
      dash.getRange("B13").setNumberFormat("0.0%");
    } catch (e) {}
    try {
      const titleRange = dash.getRange(1, 1, 1, 7);
      if (typeof titleRange.merge === "function") { titleRange.breakApart(); titleRange.merge(); }
      titleRange.setBackground(PINE).setFontColor("#FFFFFF").setFontWeight("bold").setFontSize(13).setVerticalAlignment("middle");
      const subRange = dash.getRange(2, 1, 1, 7);
      if (typeof subRange.merge === "function") { subRange.breakApart(); subRange.merge(); }
      subRange.setBackground(SOFT).setFontColor(PINE_DARK).setFontWeight("bold").setFontSize(10).setVerticalAlignment("middle");
      dash.getRange(4, 1, 1, 3).setBackground(PINE_DARK).setFontColor("#FFFFFF").setFontWeight("bold");
      dash.getRange(portalStart + 1, 1, 1, 3).setBackground(PINE_DARK).setFontColor("#FFFFFF").setFontWeight("bold");
      dash.getRange(4, 5, 1, 3).setBackground(PINE_DARK).setFontColor("#FFFFFF").setFontWeight("bold");
      dash.getRange(readyStart + 1, 5, 1, 3).setBackground(PINE_DARK).setFontColor("#FFFFFF").setFontWeight("bold");
      dash.getRange(secStart + 1, 1, 1, 7).setBackground(PINE_DARK).setFontColor("#FFFFFF").setFontWeight("bold");
      if (typeof dash.setRowHeight === "function") {
        dash.setRowHeight(1, 36);
        dash.setRowHeight(2, 26);
        dash.setRowHeight(4, 28);
        dash.setRowHeight(portalStart + 1, 28);
        dash.setRowHeight(readyStart + 1, 28);
        dash.setRowHeight(secStart + 1, 28);
      }
      if (typeof dash.setFrozenRows === "function") dash.setFrozenRows(2);
    } catch (e) {}
  } catch (e) {}

  // How to Use & FAQ tab (always refreshed on upgrade so docs never go stale)
  let faq = ss.getSheetByName(ATTENDANCE_CONFIG.SHEETS.FAQ);
  if (!faq) {
    faq = ss.insertSheet(ATTENDANCE_CONFIG.SHEETS.FAQ, 1);
  }
  try {
    faq.setTabColor(PINE);
    const rows = [
      ["Topic", "Instructions"],
      ["1. First-Time Setup", "Run CvSU Attendance -> Setup / Update Workbook. Save your generated Instructor PIN."],
      ["2. Import Sections", "Open the Scanner Web App -> Import sections from schedule (.xlsx), or use CvSU Attendance -> Import Sections from Schedule."],
      ["3. Import Roster", "Paste Student ID, Full Name, Section into Roster, then run CvSU Attendance -> Backfill Student QR Tokens."],
      ["4. Share Links", "Click CvSU Attendance -> Get Shareable Attendance Links. Share the clean ?id=<DEPLOYMENT_ID> Student Pass link and bookmark the Scanner link."],
      ["5. Workspace (/a/cvsu.edu.ph/) Note", "If the modal link differs from Deploy -> Manage deployments, add DEPLOYMENT_ID to the Config tab."],
      ["6. Offline QR Passes", "Students open pass.html?id=... once, pick their section, install the app, and their rotating QR works offline."],
      ["7. Drive Backups & Permissions", "Before clearing Attendance Log, a backup copy is saved to your Google Drive. After scope updates, run Tools & Maintenance -> Reset & Re-Authorize Permissions, then Setup / Update Workbook."],
      ["8. Privacy (RA 10173)", "Roster holds names strictly inside your private Google Sheet so you can verify physical School IDs in class. Zero names are exposed publicly. Run Tools & Maintenance -> Run DPA/DPO Compliance Check anytime."],
    ];
    faq.getRange(1, 1, rows.length, 2).setValues(rows);
    faq.getRange(1, 1, 1, 2).setBackground(PINE).setFontColor("#FFFFFF").setFontWeight("bold");
    if (typeof faq.setFrozenRows === "function") faq.setFrozenRows(1);
    if (typeof faq.setColumnWidth === "function") {
      faq.setColumnWidth(1, 215);
      faq.setColumnWidth(2, 580);
    }
  } catch (e) {}
}

function getSidebarStats(ssArg) {
  const ss = ssArg || SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) return { ok: false, sections: 0, roster: 0, logs: 0, activeTab: "" };
  const secSh = ss.getSheetByName(ATTENDANCE_CONFIG.SHEETS.SECTIONS);
  const rosSh = ss.getSheetByName(ATTENDANCE_CONFIG.SHEETS.ROSTER);
  const logSh = ss.getSheetByName(ATTENDANCE_CONFIG.SHEETS.LOG);
  let activeTab = "";
  try { if (typeof ss.getActiveSheet === "function" && ss.getActiveSheet()) activeTab = ss.getActiveSheet().getName(); } catch (e) {}
  return {
    ok: true,
    sections: secSh && secSh.getLastRow() >= 2 ? (secSh.getLastRow() - 1) : 0,
    roster: rosSh && rosSh.getLastRow() >= 2 ? (rosSh.getLastRow() - 1) : 0,
    logs: logSh && logSh.getLastRow() >= 2 ? (logSh.getLastRow() - 1) : 0,
    activeTab: activeTab,
  };
}

/**
 * Public allowlisted callback for google.script.run in the Navigation Sidebar (no trailing underscore).
 */
function navigateToSheet(sheetName) {
  const allow = [
    ATTENDANCE_CONFIG.SHEETS.DASHBOARD,
    ATTENDANCE_CONFIG.SHEETS.FAQ,
    ATTENDANCE_CONFIG.SHEETS.CONFIG,
    ATTENDANCE_CONFIG.SHEETS.SECTIONS,
    ATTENDANCE_CONFIG.SHEETS.ROSTER,
    ATTENDANCE_CONFIG.SHEETS.LOG,
    ATTENDANCE_CONFIG.SHEETS.AUDIT,
  ];
  const name = String(sheetName || "").trim();
  if (allow.indexOf(name) < 0) return { ok: false, message: "Sheet not allowed." };
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(name);
  if (!sh) return { ok: false, message: "Tab not found: " + name };
  sh.activate();
  return { ok: true, sheet: name };
}

function openNavigationSidebar() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const cfg = getConfig_();
  const stats = getSidebarStats(ss);
  const esc = function (s) {
    return String(s || "").replace(/[&<>"']/g, function (ch) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch];
    });
  };
  const specs = getWorkbookTabSpecs_();
  const groups = ["Start Here", "Class Data", "System Logs"];
  let navHtml = "";
  groups.forEach(function (g) {
    navHtml += '<div class="grp">' + esc(g) + "</div>";
    specs.filter(function (s) { return s.group === g; }).forEach(function (s) {
      const act = stats.activeTab === s.name ? " active" : "";
      navHtml += '<button class="tab-btn' + act + '" data-sh="' + esc(s.name) + '">' +
        '<span class="dot" style="background:' + esc(s.color) + '"></span>' +
        '<span class="lbl">' + esc(s.name) + "</span>" +
        '<span class="tag">' + esc(s.role) + "</span></button>";
    });
  });

  const html =
    '<!doctype html><html><head><meta charset="utf-8"><style>' +
    'body{font-family:"Segoe UI",system-ui,sans-serif;background:#F4F6F3;color:#1F2822;margin:0;padding:12px;font-size:12px;}' +
    '.hdr{background:#1E633F;color:#fff;padding:10px 12px;border-radius:8px;margin-bottom:10px;display:flex;justify-content:space-between;align-items:center;}' +
    '.hdr h3{margin:0;font-size:13px;}.hdr p{margin:2px 0 0;font-size:10px;opacity:.85;}' +
    '.ref-btn{background:rgba(255,255,255,.15);color:#fff;border:1px solid rgba(255,255,255,.3);border-radius:5px;padding:4px 7px;font-size:10px;cursor:pointer;font-weight:600;}' +
    '.kpis{display:grid;grid-template-columns:repeat(3,1fr);gap:6px;margin-bottom:10px;}' +
    '.kpi{background:#fff;border:1px solid #D6DED8;border-radius:6px;padding:6px;text-align:center;}' +
    '.kpi b{display:block;font-size:14px;color:#1E633F;}.kpi span{font-size:10px;color:#58635B;}' +
    '.grp{font-size:10px;font-weight:700;text-transform:uppercase;color:#64748B;margin:10px 0 4px;letter-spacing:.4px;}' +
    '.tab-btn{width:100%;display:flex;align-items:center;gap:7px;padding:6px 8px;margin-bottom:4px;border:1px solid #D6DED8;background:#FFFFFF;border-radius:6px;cursor:pointer;text-align:left;font-size:12px;}' +
    '.tab-btn:hover,.tab-btn.active{background:#E7F0EA;border-color:#1E633F;}' +
    '.dot{width:8px;height:8px;border-radius:50%;flex:none;}.lbl{flex:1;font-weight:600;color:#1F2822;}' +
    '.tag{font-size:9px;color:#58635B;background:#EDF1ED;padding:1px 5px;border-radius:4px;}' +
    '.actions{margin-top:12px;padding-top:10px;border-top:1px dashed #CBD5E1;display:grid;gap:6px;}' +
    '.act-btn{width:100%;padding:7px 8px;border:1px solid #1E633F;background:#1E633F;color:#fff;border-radius:6px;cursor:pointer;font-weight:600;font-size:11px;}' +
    '.act-btn.sec{background:#fff;color:#1E633F;}#msg{margin-top:6px;font-size:11px;color:#1E633F;min-height:14px;}' +
    '</style></head><body>' +
    '<div class="hdr"><div><h3>Attendance Navigator</h3><p>' + esc(cfg.CLASS_ID) + ' | v' + esc(ATTENDANCE_CONFIG.APP_VERSION) + '</p></div>' +
    '<button type="button" class="ref-btn" id="refBtn">Refresh</button></div>' +
    '<div class="kpis">' +
    '<div class="kpi"><b id="kSec">' + stats.sections + '</b><span>Sections</span></div>' +
    '<div class="kpi"><b id="kRos">' + stats.roster + '</b><span>Roster</span></div>' +
    '<div class="kpi"><b id="kLog">' + stats.logs + '</b><span>Scans</span></div></div>' +
    navHtml +
    '<div class="actions">' +
    '<button type="button" class="act-btn" id="upgBtn">Setup / Update Workbook</button>' +
    '<button type="button" class="act-btn sec" id="linksBtn">Shareable Portal Links</button>' +
    '</div><div id="msg"></div>' +
    '<script>' +
    'var msg=document.getElementById("msg");' +
    'document.querySelectorAll("button[data-sh]").forEach(function(b){b.onclick=function(){document.querySelectorAll("button[data-sh]").forEach(function(x){x.classList.remove("active");});b.classList.add("active");google.script.run.navigateToSheet(b.getAttribute("data-sh"));};});' +
    'document.getElementById("refBtn").onclick=function(){msg.textContent="Refreshing...";google.script.run.withSuccessHandler(function(r){if(r&&r.ok){document.getElementById("kSec").textContent=r.sections;document.getElementById("kRos").textContent=r.roster;document.getElementById("kLog").textContent=r.logs;msg.textContent="Updated.";}}).getSidebarStats();};' +
    'document.getElementById("upgBtn").onclick=function(){msg.textContent="Updating workbook...";google.script.run.withSuccessHandler(function(){msg.textContent="Workbook updated.";}).applyAllSystemUpgrades();};' +
    'document.getElementById("linksBtn").onclick=function(){google.script.run.showShareableAttendanceLinks();};' +
    "</script></body></html>";
  SpreadsheetApp.getUi().showSidebar(HtmlService.createHtmlOutput(html).setTitle("Attendance Navigation"));
}

/**
 * JSON API endpoint for the standalone GitHub Pages portal (docs/) and CvSU Gen Desktop App.
 * Accepts text/plain JSON payloads to avoid CORS preflight requests.
 */
function doPost(e) {
  const startedAt = Date.now();
  let actionName = "default";
  const requestId = Utilities.getUuid().substring(0, 8);
  const jsonOut = function (obj) {
    return ContentService.createTextOutput(
      JSON.stringify(Object.assign({ requestId: requestId }, obj))
    ).setMimeType(ContentService.MimeType.JSON);
  };

  let body;
  try {
    const raw = e && e.postData && e.postData.contents ? e.postData.contents : "";
    if (raw.length > MAX_POST_BYTES) {
      return jsonOut({ ok: false, status: "PAYLOAD_TOO_LARGE", message: "Request payload exceeds maximum size." });
    }
    body = JSON.parse(raw);
  } catch (err) {
    return jsonOut({ ok: false, status: "BAD_REQUEST", message: "Invalid JSON payload." });
  }

  try {
    const action = String((body && body.action) || "").trim();
    if (action) actionName = action;
    if (action === "ping") {
      const cfg = getConfig_();
      const secData = loadSectionsMap_(cfg, loadRosterEntries_().list);
      return jsonOut({
        ok: true,
        status: "OK",
        version: ATTENDANCE_CONFIG.APP_VERSION,
        classTitle: cfg.CLASS_TITLE,
        classId: cfg.CLASS_ID,
        eventId: cfg.CLASS_ID,
        classMode: cfg.CLASS_MODE,
        sections: secData.sections.map(function (s) { return s.section; }),
      });
    }
    if (action === "login") {
      return jsonOut(verifyInstructorPin_(body.pin, body.usherName || body.instructorLabel));
    }
    if (action === "logout") {
      const cfgOut = getConfig_();
      const sOut = verifySessionToken_(body.sessionToken, cfgOut);
      if (sOut.ok) {
        revokeSessions_();
        appendAuditLog_("LOGOUT", "OK", sOut.label, "Sessions revoked");
      }
      return jsonOut({ ok: true, status: "OK" });
    }
    if (action === "snapshot") {
      return jsonOut(getClassroomSnapshot_(body.sessionToken, body.sessionDate, body.sessionType));
    }
    if (action === "scan") {
      return jsonOut(
        recordClassroomScan_(
          body.sessionToken,
          body.payload,
          body.sessionDate,
          body.sessionType,
          body.mark,
          false
        )
      );
    }
    if (action === "manualScan") {
      return jsonOut(
        recordClassroomScan_(
          body.sessionToken,
          body.studentId,
          body.sessionDate,
          body.sessionType,
          body.mark,
          true
        )
      );
    }
    if (action === "scanBatch") {
      return jsonOut(recordClassroomBatch_(body.sessionToken, body.scans));
    }
    if (action === "importSections") {
      return jsonOut(importSectionsBatch_(body.sessionToken, body.sections));
    }
    if (action === "lookupPass") {
      return jsonOut(lookupStudentPass_(body.studentId, body.section, body.passPin, body.lastName));
    }
    return jsonOut({ ok: false, status: "ERROR", message: "Unknown API action." });
  } catch (err) {
    const correlationId = logEndpointError_("doPost", actionName, err);
    return jsonOut({ ok: false, status: "ERROR", message: "An internal error occurred. Reference: " + correlationId, correlationId: correlationId });
  } finally {
    traceSlowRequest_("doPost", actionName, startedAt);
  }
}

// ── Auth & Token Helpers ─────────────────────────────────────────────────────

function getConfig_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const props = PropertiesService.getScriptProperties();
  const out = {
    CLASS_TITLE: "CvSU Class",
    CLASS_ID: "CVSU-CLASS",
    CLASS_MODE: "LECTURE_LAB",
    TOKEN_MODE: "HYBRID", // HYBRID | TOTP_ONLY
    TOTP_PERIOD_SEC: DEFAULT_TOTP_PERIOD_SEC,
    MAX_OFFLINE_SYNC_DAYS: DEFAULT_MAX_OFFLINE_SYNC_DAYS,
    PORTAL_BASE_URL: DEFAULT_PORTAL_BASE_URL,
    DEPLOYMENT_ID: "",
    WEB_APP_URL: "",
    USHER_PIN_HASH: props.getProperty("USHER_PIN_HASH") || "",
    USHER_PIN: props.getProperty("USHER_PIN") || "",
    SECRET_SALT: props.getProperty("SECRET_SALT") || "",
  };

  const cfgSheet = ss.getSheetByName("Config");
  if (cfgSheet && cfgSheet.getLastRow() >= 2) {
    const rows = cfgSheet.getRange(2, 1, cfgSheet.getLastRow() - 1, 2).getValues();
    for (let i = 0; i < rows.length; i++) {
      const k = String(rows[i][0] || "").trim().toUpperCase();
      const v = String(rows[i][1] || "").trim();
      if (!k || !v || v === "[PRIVATE]") continue;
      if (k === "CLASS_TITLE" || k === "EVENT_TITLE") out.CLASS_TITLE = v;
      if (k === "CLASS_ID" || k === "EVENT_ID") out.CLASS_ID = normalizeEventId_(v);
      if (k === "CLASS_MODE") out.CLASS_MODE = normalizeClassMode_(v, "LECTURE_LAB");
      if (k === "TOKEN_MODE") out.TOKEN_MODE = v.toUpperCase() === "TOTP_ONLY" ? "TOTP_ONLY" : "HYBRID";
      if (k === "TOTP_PERIOD_SEC") out.TOTP_PERIOD_SEC = Math.max(10, Math.min(300, Number(v) || DEFAULT_TOTP_PERIOD_SEC));
      if (k === "MAX_OFFLINE_SYNC_DAYS") out.MAX_OFFLINE_SYNC_DAYS = Math.max(1, Math.min(90, Number(v) || DEFAULT_MAX_OFFLINE_SYNC_DAYS));
      if (k === "PORTAL_BASE_URL") out.PORTAL_BASE_URL = v;
      if (k === "DEPLOYMENT_ID") out.DEPLOYMENT_ID = extractDeploymentId_(v);
      if (k === "WEB_APP_URL") out.WEB_APP_URL = normalizeWebAppExecUrl_(v);
      if (k === "USHER_PIN" && !out.USHER_PIN) out.USHER_PIN = v;
      if (k === "SECRET_SALT" && !out.SECRET_SALT) out.SECRET_SALT = v;
    }
  }
  if (!out.SECRET_SALT) {
    out.SECRET_SALT = generateRandomHex_(32);
    props.setProperty("SECRET_SALT", out.SECRET_SALT);
  }
  if (!out.USHER_PIN_HASH && out.USHER_PIN) {
    out.USHER_PIN_HASH = hashUsherPin_(out.USHER_PIN, out.SECRET_SALT);
    props.setProperty("USHER_PIN_HASH", out.USHER_PIN_HASH);
    if (typeof props.deleteProperty === "function") props.deleteProperty("USHER_PIN");
    out.USHER_PIN = "";
  }
  return out;
}

function normalizeId_(id) {
  return String(id || "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
}

function normalizeEventId_(id) {
  return String(id || "").trim().toUpperCase().replace(/[^A-Z0-9_-]/g, "") || "CVSU-CLASS";
}

function normalizeMark_(mark) {
  const m = String(mark || "P").trim().toUpperCase();
  return VALID_MARKS.indexOf(m) >= 0 ? m : "";
}

function normalizeClassMode_(mode, fallback) {
  const m = String(mode || "").trim().toUpperCase();
  if (VALID_CLASS_MODES.indexOf(m) >= 0) return m;
  return VALID_CLASS_MODES.indexOf(fallback) >= 0 ? fallback : "LECTURE_LAB";
}

function normalizeSessionType_(st, classMode) {
  const mode = normalizeClassMode_(classMode, "LECTURE_LAB");
  if (mode === "LECTURE_ONLY") return "LEC";
  if (mode === "LAB_ONLY") return "LAB";
  const t = String(st || "LEC").trim().toUpperCase();
  return VALID_SESSION_TYPES.indexOf(t) >= 0 ? t : "LEC";
}

function normalizeIsoDate_(d) {
  const s = String(d || "").trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  return Utilities.formatDate(new Date(), Session.getScriptTimeZone(), "yyyy-MM-dd");
}

function safeCell_(val) {
  const s = String(val == null ? "" : val);
  return /^[=+\-@\t\r]/.test(s) ? "'" + s : s;
}

function hmacHex64_(msg, secret) {
  const bytes = Utilities.computeHmacSha256Signature(msg, secret);
  return bytes
    .map(function (b) {
      const v = b < 0 ? b + 256 : b;
      return ("0" + v.toString(16)).slice(-2);
    })
    .join("")
    .toUpperCase();
}

function hmacHex16_(msg, secret) {
  return hmacHex64_(msg, secret).substring(0, 16);
}

function extractSurname_(fullName) {
  const raw = String(fullName || "").trim();
  if (!raw) return "";
  if (raw.indexOf(",") >= 0) {
    return raw.split(",")[0].trim().toUpperCase().replace(/[^A-Z0-9 ]/g, "").replace(/\s+/g, " ");
  }
  const parts = raw.split(/\s+/);
  return (parts[parts.length - 1] || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
}

function checkCacheRateLimit_(key, maxAttempts, windowSec) {
  try {
    const cache = CacheService.getScriptCache();
    const current = Number(cache.get(key) || "0");
    if (current >= maxAttempts) return true;
    cache.put(key, String(current + 1), windowSec);
  } catch (e) {}
  return false;
}

function constantTimeEquals_(a, b) {
  const sa = String(a || "");
  const sb = String(b || "");
  if (sa.length !== sb.length) return false;
  let diff = 0;
  for (let i = 0; i < sa.length; i++) {
    diff |= sa.charCodeAt(i) ^ sb.charCodeAt(i);
  }
  return diff === 0;
}

function generateRandomHex_(len) {
  let out = "";
  while (out.length < len) {
    out += Utilities.getUuid().replace(/-/g, "");
  }
  return out.substring(0, len);
}

function generateStudentToken_(classId, normId, salt) {
  const evt = normalizeEventId_(classId);
  const sig = hmacHex16_("v2|" + evt + "|" + normId, salt);
  return "v2|" + evt + "|" + normId + "|" + sig;
}

function deriveTotpSeed_(classId, normId, salt) {
  const evt = normalizeEventId_(classId);
  return hmacHex64_("totp-seed|" + evt + "|" + normId, salt);
}

function computeV3Hmac16_(classId, normId, step, totpSeed) {
  const evt = normalizeEventId_(classId);
  return hmacHex16_("v3|" + evt + "|" + normId + "|" + step, String(totpSeed || "").toUpperCase());
}

const HEX_LUT_ = (function () {
  const arr = [];
  for (let i = 0; i < 256; i++) arr.push((i < 16 ? "0" : "") + i.toString(16));
  return arr;
})();

function bytesToHex_(bytes) {
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    out += HEX_LUT_[b < 0 ? b + 256 : (b & 255)];
  }
  return out;
}

function deriveSubkey_(masterSecret, domain) {
  return hmacHex64_("HKDF_SUBKEY_V1:|" + String(domain || "DEFAULT").toUpperCase(), masterSecret).toLowerCase();
}

function generateSaltHex_(masterSecret) {
  const saltKey = deriveSubkey_(masterSecret, "SALT");
  const entropy = Utilities.getUuid() + "|" + String(Date.now()) + "|" + Utilities.getUuid();
  return hmacHex64_("CSPRNG_SALT:|" + entropy, saltKey).toLowerCase().slice(0, 32);
}

function pbkdf2HmacSha256_(password, saltHex, iterations) {
  const c = Math.max(1000, Math.min(Number(iterations) || 1000, 50000));
  const key = String(password || "");
  let uBytes = Utilities.computeHmacSha256Signature(String(saltHex) + ":00000001", key);
  const acc = uBytes.map(function (b) { return b < 0 ? b + 256 : (b & 255); });
  for (let i = 1; i < c; i++) {
    uBytes = Utilities.computeHmacSha256Signature(bytesToHex_(uBytes), key);
    for (let j = 0; j < 32; j++) {
      acc[j] ^= (uBytes[j] < 0 ? uBytes[j] + 256 : (uBytes[j] & 255));
    }
  }
  return bytesToHex_(acc);
}

function hashCredentialV3_(domain, message, masterSecret, iterations) {
  const iter = Math.max(1000, Math.min(Number(iterations) || 1000, 50000));
  const subkey = deriveSubkey_(masterSecret, domain);
  const peppered = hmacHex64_(domain + "_PEPPER:|" + message, subkey).toLowerCase();
  const saltHex = generateSaltHex_(masterSecret);
  const dkHex = pbkdf2HmacSha256_(peppered, saltHex, iter);
  return "v3:" + String(iter) + "$" + saltHex + "$" + dkHex;
}

function verifyCredentialV3_(domain, message, storedHash, masterSecret) {
  const raw = String(storedHash || "").trim();
  if (raw.indexOf("v3:") !== 0) return { valid: false, iterations: 0 };
  const parts = raw.slice(3).split("$");
  if (parts.length !== 3) return { valid: false, iterations: 0 };
  const iter = parseInt(parts[0], 10);
  const saltHex = parts[1];
  const expectedDk = parts[2];
  if (!iter || iter < 1000 || iter > 50000 || !/^[0-9a-f]{16,64}$/i.test(saltHex) || !/^[0-9a-f]{64}$/i.test(expectedDk)) {
    return { valid: false, iterations: 0 };
  }
  const subkey = deriveSubkey_(masterSecret, domain);
  const peppered = hmacHex64_(domain + "_PEPPER:|" + message, subkey).toLowerCase();
  const candidateDk = pbkdf2HmacSha256_(peppered, saltHex, iter);
  return { valid: constantTimeEquals_(candidateDk, expectedDk.toLowerCase()), iterations: iter };
}

function hashUsherPin_(pin, salt) {
  return hashCredentialV3_("USHER_PIN", String(pin || "").trim(), salt, 1000);
}

function verifyUsherPinHash_(pin, storedHash, salt) {
  const stored = String(storedHash || "").trim();
  if (!stored) return { valid: false, needsUpgrade: false };
  if (stored.indexOf("v3:") === 0) {
    const res = verifyCredentialV3_("USHER_PIN", String(pin || "").trim(), stored, salt);
    return { valid: res.valid, needsUpgrade: res.valid && res.iterations !== 1000 };
  }
  const legacy = "H2:" + hmacHex64_("usher-pin|" + String(pin || "").trim(), salt);
  const ok = constantTimeEquals_(legacy, stored);
  return { valid: ok, needsUpgrade: ok };
}

function computeAuditSeal_(prevSeal, ts, action, status, actor, detail) {
  const props = PropertiesService.getScriptProperties();
  const salt = props.getProperty("SECRET_SALT") || "ATT_AUDIT_DEFAULT";
  const key = deriveSubkey_(salt, "AUDIT");
  const msg = String(prevSeal || "GENESIS") + "|" + ts + "|" + action + "|" + status + "|" + actor + "|" + detail;
  return "#h:" + hmacHex64_("AUDIT:|" + msg, key).toLowerCase().slice(0, 16);
}

function appendAuditLog_(action, status, actor, detail) {
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    let auditSheet = ss.getSheetByName(ATTENDANCE_CONFIG.SHEETS.AUDIT);
    if (!auditSheet) {
      auditSheet = ss.insertSheet(ATTENDANCE_CONFIG.SHEETS.AUDIT);
      auditSheet.appendRow(ATTENDANCE_CONFIG.EXPECTED_HEADERS["Audit Log"]);
    }
    const ts = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), "yyyy-MM-dd HH:mm:ss");
    const cleanAction = safeCell_(action);
    const cleanStatus = safeCell_(status);
    const cleanActor = safeCell_(actor);
    const baseDetail = safeCell_(String(detail || "").replace(/\s*#h:[0-9a-f]{16}$/i, "").substring(0, 220));
    let prevSeal = "GENESIS";
    try {
      const props = PropertiesService.getScriptProperties();
      const lastRow = auditSheet.getLastRow();
      if (lastRow >= 2) {
        const lastDetail = String(auditSheet.getRange(lastRow, 5, 1, 1).getValues()[0][0] || "");
        const m = lastDetail.match(/#h:[0-9a-f]{16}$/i);
        if (m) prevSeal = m[0];
      } else {
        const genesis = props.getProperty("ATT_AUDIT_GENESIS_SEAL");
        if (genesis) prevSeal = genesis;
      }
    } catch (e) {}
    const seal = computeAuditSeal_(prevSeal, ts, cleanAction, cleanStatus, cleanActor, baseDetail);
    auditSheet.appendRow([ts, cleanAction, cleanStatus, cleanActor, baseDetail + " " + seal]);
  } catch (e) {}
}

function verifyAuditLogChain_(ss) {
  const sh = ss ? ss.getSheetByName(ATTENDANCE_CONFIG.SHEETS.AUDIT) : null;
  if (!sh || sh.getLastRow() < 2) return { ok: true, checked: 0, brokenRows: [] };
  const props = PropertiesService.getScriptProperties();
  let prevSeal = props.getProperty("ATT_AUDIT_GENESIS_SEAL") || "GENESIS";
  const rows = sh.getRange(2, 1, sh.getLastRow() - 1, 5).getValues();
  let checked = 0;
  const brokenRows = [];
  for (let i = 0; i < rows.length; i++) {
    const rawDetail = String(rows[i][4] || "");
    const m = rawDetail.match(/\s(#h:[0-9a-f]{16})$/i);
    if (!m) continue; // Pre-chain legacy row
    const recordedSeal = m[1];
    const baseDetail = rawDetail.slice(0, m.index);
    const expected = computeAuditSeal_(
      prevSeal,
      String(rows[i][0] || ""),
      String(rows[i][1] || ""),
      String(rows[i][2] || ""),
      String(rows[i][3] || ""),
      baseDetail
    );
    checked++;
    if (!constantTimeEquals_(recordedSeal.toLowerCase(), expected.toLowerCase())) {
      brokenRows.push(i + 2);
    }
    prevSeal = recordedSeal;
  }
  return { ok: brokenRows.length === 0, checked: checked, brokenRows: brokenRows };
}

function computeLockoutBackoffSeconds_(attempts) {
  if (attempts >= PIN_LOCKOUT_MAX + 5) return Math.max(3600, PIN_LOCKOUT_SEC * 4);
  if (attempts >= PIN_LOCKOUT_MAX + 3) return Math.max(1800, PIN_LOCKOUT_SEC * 2);
  return PIN_LOCKOUT_SEC;
}

function getLockoutState_(lockKey) {
  const cache = CacheService.getScriptCache();
  let attempts = Number(cache.get("AUTH_FAIL:" + lockKey) || "0");
  try {
    const propKey = "ATT_LOCK_" + String(lockKey).replace(/[^A-Za-z0-9_]/g, "_").slice(0, 64);
    const raw = PropertiesService.getScriptProperties().getProperty(propKey);
    if (raw) {
      const obj = JSON.parse(raw);
      const now = Date.now();
      if (obj && obj.until && now < obj.until) {
        return { locked: true, attempts: Math.max(attempts, Number(obj.attempts) || PIN_LOCKOUT_MAX) };
      }
      if (obj && obj.until && now >= obj.until) {
        PropertiesService.getScriptProperties().deleteProperty(propKey);
      }
    }
  } catch (e) {}
  return { locked: attempts >= PIN_LOCKOUT_MAX, attempts: attempts };
}

function recordAuthAttempt_(lockKey, success) {
  const cache = CacheService.getScriptCache();
  const cKey = "AUTH_FAIL:" + lockKey;
  const propKey = "ATT_LOCK_" + String(lockKey).replace(/[^A-Za-z0-9_]/g, "_").slice(0, 64);
  if (success) {
    try { cache.remove(cKey); } catch (e) {}
    try { PropertiesService.getScriptProperties().deleteProperty(propKey); } catch (e) {}
    return;
  }
  let baseCount = Number(cache.get(cKey) || "0");
  try {
    const raw = PropertiesService.getScriptProperties().getProperty(propKey);
    if (raw) {
      const obj = JSON.parse(raw);
      if (obj && Number(obj.attempts) > baseCount) baseCount = Number(obj.attempts);
    }
  } catch (e) {}
  const next = baseCount + 1;
  const backoff = computeLockoutBackoffSeconds_(next);
  try { cache.put(cKey, String(next), backoff); } catch (e) {}
  if (next >= PIN_LOCKOUT_MAX) {
    try {
      PropertiesService.getScriptProperties().setProperty(
        propKey,
        JSON.stringify({ attempts: next, until: Date.now() + backoff * 1000 })
      );
    } catch (e) {}
  }
}

function revokeSessions_() {
  const nowStr = String(Date.now());
  try { CacheService.getScriptCache().put("ATT_REVOKED_BEFORE", nowStr, SESSION_TTL_SEC); } catch (e) {}
  try { PropertiesService.getScriptProperties().setProperty("ATT_REVOKED_BEFORE", nowStr); } catch (e) {}
}

function getRevokedBeforeMs_() {
  try {
    const cached = CacheService.getScriptCache().get("ATT_REVOKED_BEFORE");
    if (cached !== null && cached !== undefined) return Number(cached) || 0;
  } catch (e) {}
  let rev = 0;
  try { rev = Number(PropertiesService.getScriptProperties().getProperty("ATT_REVOKED_BEFORE") || "0") || 0; } catch (e) {}
  try { CacheService.getScriptCache().put("ATT_REVOKED_BEFORE", String(rev), 300); } catch (e) {}
  return rev;
}

function verifyInstructorPin_(pin, label) {
  const cfg = getConfig_();
  if (!cfg.USHER_PIN_HASH) {
    return { ok: false, status: "UNAUTHORIZED", message: "Instructor PIN not configured." };
  }
  const cleanLabel = String(label || "Instructor").trim().replace(/\|/g, " ").substring(0, 40) || "Instructor";
  const lockKey = "ATT_PIN_FAILS";
  if (getLockoutState_(lockKey).locked) {
    appendAuditLog_("LOGIN", "LOCKED", cleanLabel, "PIN lockout active");
    return { ok: false, status: "LOCKED", message: "Too many failed PIN attempts. Please wait 10 minutes." };
  }

  const check = verifyUsherPinHash_(String(pin || "").trim(), cfg.USHER_PIN_HASH, cfg.SECRET_SALT);
  if (!check.valid) {
    recordAuthAttempt_(lockKey, false);
    appendAuditLog_("LOGIN", "FAILED", cleanLabel, "Invalid Instructor PIN");
    return { ok: false, status: "UNAUTHORIZED", message: "Invalid Instructor PIN." };
  }
  recordAuthAttempt_(lockKey, true);

  let activeHash = cfg.USHER_PIN_HASH;
  if (check.needsUpgrade) {
    activeHash = hashUsherPin_(String(pin || "").trim(), cfg.SECRET_SALT);
    try { PropertiesService.getScriptProperties().setProperty("USHER_PIN_HASH", activeHash); } catch (e) {}
  }

  let iatMs = Date.now();
  const revMs = getRevokedBeforeMs_();
  if (revMs && iatMs <= revMs) iatMs = revMs + 1;
  const exp = Math.floor(iatMs / 1000) + SESSION_TTL_SEC;
  const jti = Utilities.getUuid().replace(/-/g, "").slice(0, 12);
  const payload = cleanLabel + "|" + exp + "|" + iatMs + "|" + jti;
  const sessKey = deriveSubkey_(cfg.SECRET_SALT, "SESSION") + "|" + activeHash;
  const sig = hmacHex64_("sess|" + payload, sessKey);
  appendAuditLog_("LOGIN", "OK", cleanLabel, "Session issued");
  return {
    ok: true,
    status: "OK",
    sessionToken: payload + "|" + sig,
    usherLabel: cleanLabel,
    classTitle: cfg.CLASS_TITLE,
    classId: cfg.CLASS_ID,
    eventId: cfg.CLASS_ID,
    classMode: cfg.CLASS_MODE,
  };
}

function verifySessionToken_(token, cfg) {
  const parts = String(token || "").split("|");
  if (parts.length !== 3 && parts.length !== 5) return { ok: false };
  const nowSec = Math.floor(Date.now() / 1000);
  if (!cfg.USHER_PIN_HASH) return { ok: false };
  if (parts.length === 5) {
    const label = parts[0];
    const exp = Number(parts[1]);
    const iatMs = Number(parts[2]);
    const jti = parts[3];
    const sig = parts[4];
    if (!exp || exp < nowSec || !iatMs || iatMs > Date.now() + 60000) return { ok: false };
    const revMs = getRevokedBeforeMs_();
    if (revMs && iatMs <= revMs) return { ok: false };
    const sessKey = deriveSubkey_(cfg.SECRET_SALT, "SESSION") + "|" + cfg.USHER_PIN_HASH;
    const expected = hmacHex64_("sess|" + label + "|" + exp + "|" + iatMs + "|" + jti, sessKey);
    if (!constantTimeEquals_(sig, expected)) return { ok: false };
    return { ok: true, label: label, jti: jti };
  }
  const label = parts[0];
  const exp = Number(parts[1]);
  const sig = parts[2];
  if (!exp || exp < nowSec) return { ok: false };
  const expected = hmacHex64_("sess|" + label + "|" + exp, cfg.SECRET_SALT + "|" + cfg.USHER_PIN_HASH);
  if (!constantTimeEquals_(sig, expected)) return { ok: false };
  return { ok: true, label: label };
}

// ── Roster & Attendance Operations ───────────────────────────────────────────

function loadSectionsMap_(cfg, rosterList) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const secSheet = ss.getSheetByName("Sections");
  const modeBySec = {};
  const sections = [];
  const seenSec = {};

  if (secSheet && secSheet.getLastRow() >= 2) {
    const rows = secSheet.getRange(2, 1, secSheet.getLastRow() - 1, 3).getValues();
    for (let i = 0; i < rows.length; i++) {
      const secName = String(rows[i][0] || "").trim();
      const normSec = normalizeId_(secName);
      if (!normSec) continue;
      const courseCode = String(rows[i][1] || "").trim();
      const mode = normalizeClassMode_(rows[i][2], cfg.CLASS_MODE);
      modeBySec[normSec] = mode;
      if (!seenSec[normSec]) {
        seenSec[normSec] = true;
        sections.push({ section: secName, courseCode: courseCode, classMode: mode });
      }
    }
  }

  // Add any sections present in Roster but missing from Sections tab (backward-compatible)
  const list = Array.isArray(rosterList) ? rosterList : [];
  for (let i = 0; i < list.length; i++) {
    const secName = String(list[i].section || "").trim();
    const normSec = normalizeId_(secName);
    if (!normSec || seenSec[normSec]) continue;
    seenSec[normSec] = true;
    const mode = modeBySec[normSec] || normalizeClassMode_(cfg.CLASS_MODE, "LECTURE_LAB");
    modeBySec[normSec] = mode;
    sections.push({ section: secName, courseCode: "", classMode: mode });
  }

  return { sections: sections, sectionModes: modeBySec };
}

function loadRosterEntries_() {
  const rosterSheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName("Roster");
  const byId = {};
  const byIdSection = {};
  const list = [];
  if (!rosterSheet || rosterSheet.getLastRow() < 2) {
    return { byId: byId, byIdSection: byIdSection, list: list };
  }
  const rows = rosterSheet.getRange(2, 1, rosterSheet.getLastRow() - 1, 5).getValues();
  for (let i = 0; i < rows.length; i++) {
    const rawId = String(rows[i][0] || "").trim();
    const nid = normalizeId_(rawId);
    if (!nid) continue;
    const sec = String(rows[i][2] || "").trim();
    const normSec = normalizeId_(sec);
    const entry = {
      studentId: nid,
      rawStudentId: rawId,
      fullName: String(rows[i][1] || "").trim(),
      section: sec,
      normSection: normSec,
      pinHash: String(rows[i][3] || "").trim(),
      token: String(rows[i][4] || "").trim(),
    };
    list.push(entry);
    if (!byId[nid]) byId[nid] = entry;
    if (normSec) byIdSection[nid + "|" + normSec] = entry;
  }
  return { byId: byId, byIdSection: byIdSection, list: list };
}

function loadRosterMap_() {
  return loadRosterEntries_().byId;
}

function getClassroomSnapshot_(sessionToken, filterDate, filterType) {
  const cfg = getConfig_();
  const sess = verifySessionToken_(sessionToken, cfg);
  if (!sess.ok) {
    return { ok: false, status: "UNAUTHORIZED", message: "Session expired or invalid." };
  }

  const rosterData = loadRosterEntries_();
  const secData = loadSectionsMap_(cfg, rosterData.list);
  const compactRoster = {};
  const compactByIdSec = {};
  Object.keys(rosterData.byId).forEach(function (k) {
    const st = rosterData.byId[k];
    compactRoster[k] = [st.fullName, st.section, st.rawStudentId];
  });
  Object.keys(rosterData.byIdSection).forEach(function (k) {
    const st = rosterData.byIdSection[k];
    compactByIdSec[k] = [st.fullName, st.section, st.rawStudentId];
  });

  const targetDate = filterDate ? normalizeIsoDate_(filterDate) : "";
  const targetType = filterType ? normalizeSessionType_(filterType, "LECTURE_LAB") : "";
  const logSheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName("Attendance Log");
  const records = [];
  const seen = {};

  if (logSheet && logSheet.getLastRow() >= 2) {
    const rows = logSheet.getRange(2, 1, logSheet.getLastRow() - 1, 9).getValues();
    for (let i = 0; i < rows.length; i++) {
      const sDate = normalizeIsoDate_(rows[i][1]);
      const secNorm = normalizeId_(rows[i][5]);
      const secMode = secData.sectionModes[secNorm] || cfg.CLASS_MODE;
      const sType = normalizeSessionType_(rows[i][2], secMode);
      const nid = normalizeId_(rows[i][3]);
      const mark = normalizeMark_(rows[i][6]);
      if (!nid || !mark) continue;
      if (targetDate && sDate !== targetDate) continue;
      if (targetType && sType !== targetType) continue;
      records.push({
        sessionDate: sDate,
        sessionType: sType,
        studentId: nid,
        section: String(rows[i][5] || "").trim(),
        mark: mark,
        source: String(rows[i][7] || "QR"),
      });
      seen[nid] = mark;
    }
  }

  return {
    ok: true,
    status: "OK",
    classTitle: cfg.CLASS_TITLE,
    eventTitle: cfg.CLASS_TITLE,
    classId: cfg.CLASS_ID,
    eventId: cfg.CLASS_ID,
    classMode: cfg.CLASS_MODE,
    sections: secData.sections,
    sectionModes: secData.sectionModes,
    usherLabel: sess.label,
    roster: compactRoster,
    rosterByIdSection: compactByIdSec,
    records: records,
    seen: seen,
  };
}

function _validateClassroomScanItem_(cfg, rosterMap, payload, sessionDate, sessionType, mark, manualMode, scannedAt, targetSection, sectionModes) {
  const normMark = normalizeMark_(mark || "P");
  if (!normMark) {
    return { ok: false, status: "INVALID_MARK", message: "Mark must be P, A, L, or E." };
  }
  const isoDate = normalizeIsoDate_(sessionDate);

  let normId = "";
  let source = manualMode ? "MANUAL" : "QR";
  if (manualMode) {
    normId = normalizeId_(payload);
  } else {
    const parts = String(payload || "").trim().split("|");
    if (parts.length === 5 && parts[0] === "v3") {
      if (normalizeEventId_(parts[1]) !== cfg.CLASS_ID) {
        return { ok: false, status: "WRONG_CLASS", message: "QR pass belongs to a different class." };
      }
      normId = normalizeId_(parts[2]);
      const stepStr = String(parts[3] || "").trim();
      if (!/^\d+$/.test(stepStr)) {
        return { ok: false, status: "INVALID_QR", message: "Invalid v3 QR time step." };
      }
      const step = Number(stepStr);
      const seed = deriveTotpSeed_(cfg.CLASS_ID, normId, cfg.SECRET_SALT);
      const expectedSig = computeV3Hmac16_(cfg.CLASS_ID, normId, step, seed);
      if (!constantTimeEquals_(String(parts[4] || "").toUpperCase(), expectedSig)) {
        return { ok: false, status: "INVALID_SIG", message: "Invalid rotating QR signature." };
      }
      const nowSec = Math.floor(Date.now() / 1000);
      const scanSec = Number(scannedAt) > 0 ? Math.floor(Number(scannedAt)) : nowSec;
      const ageSec = nowSec - scanSec;
      if (ageSec < -300) {
        return { ok: false, status: "FUTURE_SCAN", message: "Scan timestamp is in the future. Check device clock." };
      }
      const maxAgeSec = (cfg.MAX_OFFLINE_SYNC_DAYS || DEFAULT_MAX_OFFLINE_SYNC_DAYS) * 86400;
      if (ageSec > maxAgeSec) {
        return { ok: false, status: "EXPIRED_SYNC", message: "Offline scan exceeds maximum sync window." };
      }
      const period = cfg.TOTP_PERIOD_SEC || DEFAULT_TOTP_PERIOD_SEC;
      const refStep = Math.floor(scanSec / period);
      if (Math.abs(step - refStep) > DEFAULT_TOTP_SKEW_STEPS) {
        return { ok: false, status: "EXPIRED_QR", message: "Rotating QR expired. Check student's device clock or show current pass." };
      }
      if (ageSec > 86400) {
        source = "QR-DELAYED";
      }
    } else if (parts.length === 4 && parts[0] === "v2") {
      if (cfg.TOKEN_MODE === "TOTP_ONLY") {
        return { ok: false, status: "STATIC_DISABLED", message: "Static v2 passes are disabled. Use the rotating QR pass app." };
      }
      if (normalizeEventId_(parts[1]) !== cfg.CLASS_ID) {
        return { ok: false, status: "WRONG_CLASS", message: "QR pass belongs to a different class." };
      }
      normId = normalizeId_(parts[2]);
      const expectedSig = hmacHex16_("v2|" + cfg.CLASS_ID + "|" + normId, cfg.SECRET_SALT);
      if (!constantTimeEquals_(parts[3].toUpperCase(), expectedSig)) {
        return { ok: false, status: "INVALID_SIG", message: "Invalid QR signature." };
      }
    } else {
      return { ok: false, status: "INVALID_QR", message: "Malformed QR payload (expected v2 or v3)." };
    }
  }

  const byIdSec = rosterMap && rosterMap.byIdSection ? rosterMap.byIdSection : null;
  const byId = rosterMap && rosterMap.byId ? rosterMap.byId : rosterMap;
  const normTargetSec = normalizeId_(targetSection);
  const student = (byIdSec && normTargetSec && byIdSec[normId + "|" + normTargetSec]) || (byId && byId[normId]);
  if (!student) {
    return { ok: false, status: "NOT_FOUND", message: "Student ID not found in class roster." };
  }

  const resolvedSecNorm = normalizeId_(student.section);
  const secMode = (sectionModes && (sectionModes[resolvedSecNorm] || (normTargetSec && sectionModes[normTargetSec]))) || cfg.CLASS_MODE;
  const normType = normalizeSessionType_(sessionType, secMode);

  return {
    ok: true,
    student: student,
    isoDate: isoDate,
    normType: normType,
    normMark: normMark,
    source: source,
  };
}

function recordClassroomScan_(sessionToken, payload, sessionDate, sessionType, mark, manualMode) {
  const cfg = getConfig_();
  const sess = verifySessionToken_(sessionToken, cfg);
  if (!sess.ok) {
    return { ok: false, status: "UNAUTHORIZED", message: "Session expired or invalid." };
  }

  const rosterData = loadRosterEntries_();
  const secData = loadSectionsMap_(cfg, rosterData.list);
  const v = _validateClassroomScanItem_(
    cfg,
    rosterData,
    payload,
    sessionDate,
    sessionType,
    mark,
    manualMode,
    null,
    "",
    secData.sectionModes
  );
  if (!v.ok) {
    return v;
  }

  let updatedExisting = false;
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const logSheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName("Attendance Log");
    const ts = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), "yyyy-MM-dd HH:mm:ss");
    const rowData = [
      ts,
      v.isoDate,
      v.normType,
      safeCell_(v.student.rawStudentId),
      safeCell_(v.student.fullName),
      safeCell_(v.student.section),
      safeCell_(v.normMark),
      safeCell_(v.source),
      safeCell_(sess.label),
    ];
    const targetKey = v.isoDate + "|" + v.normType + "|" + v.student.studentId + "|" + normalizeId_(v.student.section);
    const lastRow = logSheet.getLastRow();
    if (lastRow >= 2) {
      const existing = logSheet.getRange(2, 1, lastRow - 1, 9).getValues();
      for (let i = existing.length - 1; i >= 0; i--) {
        const k =
          normalizeIsoDate_(existing[i][1]) + "|" +
          String(existing[i][2] || "").trim().toUpperCase() + "|" +
          normalizeId_(existing[i][3]) + "|" +
          normalizeId_(existing[i][5]);
        if (k === targetKey) {
          logSheet.getRange(i + 2, 1, 1, 9).setValues([rowData]);
          updatedExisting = true;
          break;
        }
      }
    }
    if (!updatedExisting) {
      logSheet.appendRow(rowData);
    }
  } finally {
    lock.releaseLock();
  }

  return {
    ok: true,
    status: "ACCEPTED",
    updated: updatedExisting,
    studentId: v.student.studentId,
    rawStudentId: v.student.rawStudentId,
    fullName: v.student.fullName,
    section: v.student.section,
    sessionDate: v.isoDate,
    sessionType: v.normType,
    mark: v.normMark,
  };
}

function recordClassroomBatch_(sessionToken, scans) {
  const cfg = getConfig_();
  const sess = verifySessionToken_(sessionToken, cfg);
  if (!sess.ok) {
    return { ok: false, status: "UNAUTHORIZED", message: "Session expired or invalid." };
  }
  const list = Array.isArray(scans) ? scans : [];
  if (list.length === 0) {
    return { ok: true, status: "OK", processed: 0, results: [] };
  }

  // Load Roster & Sections ONCE for the entire batch (eliminates N+1 Sheet reads)
  const rosterData = loadRosterEntries_();
  const secData = loadSectionsMap_(cfg, rosterData.list);
  const ts = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), "yyyy-MM-dd HH:mm:ss");
  const results = [];
  const rowsToAppend = [];

  for (let i = 0; i < list.length; i++) {
    const item = list[i] || {};
    const isManual = Boolean(item.manual);
    const v = _validateClassroomScanItem_(
      cfg,
      rosterData,
      isManual ? item.studentId : item.payload,
      item.sessionDate,
      item.sessionType,
      item.mark,
      isManual,
      item.scannedAt,
      item.targetSection || "",
      secData.sectionModes
    );
    if (!v.ok) {
      results.push(v);
      continue;
    }
    rowsToAppend.push([
      ts,
      v.isoDate,
      safeCell_(v.normType),
      safeCell_(v.student.rawStudentId),
      safeCell_(v.student.fullName),
      safeCell_(v.student.section),
      safeCell_(v.normMark),
      safeCell_(v.source),
      safeCell_(sess.label),
    ]);
    results.push({
      ok: true,
      status: "ACCEPTED",
      studentId: v.student.studentId,
      rawStudentId: v.student.rawStudentId,
      fullName: v.student.fullName,
      section: v.student.section,
      sessionDate: v.isoDate,
      sessionType: v.normType,
      mark: v.normMark,
    });
  }

  // Upsert accepted rows (deduplicates same Date + Type + Student ID + Section) under a single ScriptLock
  let writtenNew = 0;
  let updatedCount = 0;
  if (rowsToAppend.length > 0) {
    const lock = LockService.getScriptLock();
    lock.waitLock(10000);
    try {
      const logSheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName("Attendance Log");
      const lastRow = logSheet.getLastRow();
      const existingIndex = {};
      const existingRows = lastRow >= 2 ? logSheet.getRange(2, 1, lastRow - 1, 9).getValues() : [];
      for (let i = 0; i < existingRows.length; i++) {
        const k =
          normalizeIsoDate_(existingRows[i][1]) + "|" +
          String(existingRows[i][2] || "").trim().toUpperCase() + "|" +
          normalizeId_(existingRows[i][3]) + "|" +
          normalizeId_(existingRows[i][5]);
        existingIndex[k] = i;
      }
      const newRows = [];
      const newIndex = {};
      let dirtyExisting = false;
      for (let j = 0; j < rowsToAppend.length; j++) {
        const row = rowsToAppend[j];
        const k =
          normalizeIsoDate_(row[1]) + "|" +
          String(row[2] || "").trim().toUpperCase() + "|" +
          normalizeId_(row[3]) + "|" +
          normalizeId_(row[5]);
        if (Object.prototype.hasOwnProperty.call(existingIndex, k)) {
          existingRows[existingIndex[k]] = row;
          dirtyExisting = true;
          updatedCount++;
        } else if (Object.prototype.hasOwnProperty.call(newIndex, k)) {
          newRows[newIndex[k]] = row;
          updatedCount++;
        } else {
          newIndex[k] = newRows.length;
          newRows.push(row);
        }
      }
      if (dirtyExisting && existingRows.length > 0) {
        logSheet.getRange(2, 1, existingRows.length, 9).setValues(existingRows);
      }
      if (newRows.length > 0) {
        const startRow = logSheet.getLastRow() + 1;
        logSheet.getRange(startRow, 1, newRows.length, 9).setValues(newRows);
      }
      writtenNew = newRows.length;
    } finally {
      lock.releaseLock();
    }
  }

  return { ok: true, status: "OK", processed: results.length, written: writtenNew, updated: updatedCount, results: results };
}

function upsertSectionsRows_(items, actor) {
  const list = Array.isArray(items) ? items : [];
  if (!list.length) {
    return { ok: false, status: "BAD_REQUEST", message: "No valid sections provided." };
  }
  const cfg = getConfig_();
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  let added = 0;
  let updated = 0;
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    let secSheet = ss.getSheetByName("Sections");
    if (!secSheet) {
      secSheet = ss.insertSheet("Sections");
      secSheet.appendRow(["Section", "Course Code", "Mode"]);
      secSheet.setFrozenRows(1);
      secSheet.getRange(1, 1, 1, 3).setBackground("#1E633F").setFontColor("#FFFFFF").setFontWeight("bold");
      secSheet.getRange("C2:C500").setDataValidation(
        SpreadsheetApp.newDataValidation().requireValueInList(VALID_CLASS_MODES, true).setAllowInvalid(false).build()
      );
    }
    const lastRow = secSheet.getLastRow();
    const existingRows = lastRow >= 2 ? secSheet.getRange(2, 1, lastRow - 1, 3).getValues() : [];
    const idxBySec = {};
    for (let i = 0; i < existingRows.length; i++) {
      const k = normalizeId_(existingRows[i][0]);
      if (k) idxBySec[k] = i;
    }
    const newRows = [];
    const newIdx = {};
    let dirty = false;
    for (let j = 0; j < list.length; j++) {
      const it = list[j] || {};
      const secName = String(it.section || "").trim();
      const normSec = normalizeId_(secName);
      if (!normSec) continue;
      const courseCode = String(it.courseCode || "").trim();
      const mode = normalizeClassMode_(it.classMode || it.mode, cfg.CLASS_MODE);
      const row = [safeCell_(secName), safeCell_(courseCode), mode];
      if (Object.prototype.hasOwnProperty.call(idxBySec, normSec)) {
        existingRows[idxBySec[normSec]] = row;
        dirty = true;
        updated++;
      } else if (Object.prototype.hasOwnProperty.call(newIdx, normSec)) {
        newRows[newIdx[normSec]] = row;
      } else {
        newIdx[normSec] = newRows.length;
        newRows.push(row);
        added++;
      }
    }
    if (dirty && existingRows.length > 0) {
      secSheet.getRange(2, 1, existingRows.length, 3).setValues(existingRows);
    }
    if (newRows.length > 0) {
      const startRow = secSheet.getLastRow() + 1;
      secSheet.getRange(startRow, 1, newRows.length, 3).setValues(newRows);
    }
  } finally {
    lock.releaseLock();
  }
  appendAuditLog_("IMPORT_SECTIONS", "OK", actor || "Instructor", "Added " + added + ", updated " + updated + " section(s)");
  return { ok: true, status: "OK", added: added, updated: updated };
}

function importSectionsBatch_(sessionToken, sections) {
  const cfg = getConfig_();
  const sess = verifySessionToken_(sessionToken, cfg);
  if (!sess.ok) {
    return { ok: false, status: "UNAUTHORIZED", message: "Session expired or invalid." };
  }
  const res = upsertSectionsRows_(sections, sess.label);
  if (!res.ok) return res;
  const rosterData = loadRosterEntries_();
  const secData = loadSectionsMap_(cfg, rosterData.list);
  return Object.assign(res, { sections: secData.sections, sectionModes: secData.sectionModes });
}

function importSectionsFromSheet(csvText) {
  const lines = String(csvText || "").split(/\r?\n/);
  const items = [];
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i].trim();
    if (!raw) continue;
    const cols = raw.indexOf("\t") >= 0 ? raw.split("\t") : raw.split(",");
    const sec = String(cols[0] || "").trim().replace(/^["']|["']$/g, "");
    if (!sec || /^section$/i.test(sec)) continue;
    const crs = String(cols[1] || "").trim().replace(/^["']|["']$/g, "");
    const mode = String(cols[2] || "").trim().replace(/^["']|["']$/g, "");
    items.push({ section: sec, courseCode: crs, classMode: mode });
  }
  return upsertSectionsRows_(items, "Sheet Menu");
}

function showImportSectionsModal() {
  const html =
    '<!doctype html><html><head><meta charset="utf-8"><style>' +
    'body{font-family:"Segoe UI",system-ui,sans-serif;background:#F4F6F3;color:#1F2822;margin:0;padding:16px;font-size:13px;}' +
    'p{margin:0 0 8px;color:#58635B;}' +
    'textarea{width:100%;height:170px;box-sizing:border-box;padding:8px;border:1px solid #857F73;border-radius:6px;font-family:Consolas,monospace;font-size:12px;background:#FFFFFF;color:#1F2822;}' +
    '.row{display:flex;gap:8px;margin-top:12px;align-items:center;}' +
    'button{padding:8px 14px;border-radius:6px;font-weight:600;cursor:pointer;border:1px solid #1E633F;background:#1E633F;color:#FFFFFF;}' +
    'button:disabled{opacity:.6;cursor:not-allowed;}' +
    '#msg{font-weight:600;color:#1E633F;font-size:12px;}' +
    '</style></head><body>' +
    '<p>Paste one section per line (<strong>Section, Course Code, Mode</strong> — CSV or tab-separated). Mode accepts <code>LECTURE_ONLY</code>, <code>LECTURE_LAB</code>, or <code>LAB_ONLY</code>.</p>' +
    '<textarea id="ta" placeholder="BSCS 1-1, GNED 01, LECTURE_ONLY&#10;BSCS 1-2, ITEC 50L, LAB_ONLY&#10;BSCS 1-4, DCIT 21, LECTURE_LAB"></textarea>' +
    '<div class="row"><button id="saveBtn">Import to Sections tab</button><span id="msg"></span></div>' +
    '<script>' +
    'var btn=document.getElementById("saveBtn"),msg=document.getElementById("msg");' +
    'btn.onclick=function(){' +
    '  var txt=document.getElementById("ta").value.trim();' +
    '  if(!txt){msg.style.color="#A12D35";msg.textContent="Paste at least one row.";return;}' +
    '  btn.disabled=true;msg.style.color="#1E633F";msg.textContent="Importing...";' +
    '  google.script.run.withSuccessHandler(function(r){' +
    '    btn.disabled=false;' +
    '    if(r&&r.ok){msg.textContent="Added "+r.added+", updated "+r.updated+" section(s)!";}' +
    '    else{msg.style.color="#A12D35";msg.textContent=(r&&r.message)||"Import failed.";}' +
    '  }).withFailureHandler(function(e){' +
    '    btn.disabled=false;msg.style.color="#A12D35";msg.textContent=String(e&&e.message||e);' +
    '  }).importSectionsFromSheet(txt);' +
    '};' +
    '</script></body></html>';
  SpreadsheetApp.getUi().showModalDialog(
    HtmlService.createHtmlOutput(html).setWidth(560).setHeight(300),
    "Import Sections from Schedule"
  );
}

function lookupStudentPass_(studentId, section, passPin, lastName) {
  const cfg = getConfig_();
  const nid = normalizeId_(studentId);
  const normSecIn = normalizeId_(section);
  const normLastIn = String(lastName || "").trim().toUpperCase().replace(/[^A-Z0-9 ]/g, "").replace(/\s+/g, " ");
  if (!nid || !normSecIn) {
    return { ok: false, status: "BAD_REQUEST", message: "Student ID and Section are required." };
  }
  if (
    checkCacheRateLimit_("PASS_LOOKUP_GLOBAL", PASS_LOOKUP_GLOBAL_MAX, PASS_LOOKUP_WINDOW_SEC) ||
    checkCacheRateLimit_("PASS_LOOKUP_" + nid, PASS_LOOKUP_MAX, PASS_LOOKUP_WINDOW_SEC)
  ) {
    return { ok: false, status: "RATE_LIMITED", message: "Too many lookup attempts. Please wait 5 minutes." };
  }
  const rosterData = loadRosterEntries_();
  const student = rosterData.byIdSection[nid + "|" + normSecIn];
  const genericErr = { ok: false, status: "UNAUTHORIZED", message: "Verification details do not match class roster." };
  if (!student) {
    return genericErr;
  }
  // Section is strictly mandatory and must match stored section
  const normSecStored = normalizeId_(student.section);
  if (!normSecStored || !constantTimeEquals_(normSecIn, normSecStored)) {
    return genericErr;
  }
  // Require BOTH: Last Name verification AND Personal Pass PIN when a Pass PIN Hash is configured
  const expectedSurname = extractSurname_(student.fullName);
  if (!normLastIn || !expectedSurname || !constantTimeEquals_(normLastIn, expectedSurname)) {
    return genericErr;
  }
  if (student.pinHash) {
    const expectedHash = hmacHex16_("pin|" + nid + "|" + String(passPin || "").trim(), cfg.SECRET_SALT);
    if (!constantTimeEquals_(student.pinHash.toUpperCase(), expectedHash)) {
      return genericErr;
    }
  }
  const token = generateStudentToken_(cfg.CLASS_ID, nid, cfg.SECRET_SALT);
  const totpSeed = deriveTotpSeed_(cfg.CLASS_ID, nid, cfg.SECRET_SALT);
  return {
    ok: true,
    status: "OK",
    classTitle: cfg.CLASS_TITLE,
    classId: cfg.CLASS_ID,
    studentId: student.rawStudentId,
    fullName: student.fullName,
    section: student.section,
    token: token,
    totpSeed: totpSeed,
    totpPeriodSec: cfg.TOTP_PERIOD_SEC || DEFAULT_TOTP_PERIOD_SEC,
    tokenMode: cfg.TOKEN_MODE || "HYBRID",
  };
}
