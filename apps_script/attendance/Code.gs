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
  APP_VERSION: "1.1.0",
  SLOW_REQUEST_THRESHOLD_MS: 2000,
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

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu("CvSU Attendance")
    .addItem("Open Navigation Sidebar", "openNavigationSidebar")
    .addItem("Setup / Style Tabs & Secrets", "setupClassroomSheet")
    .addItem("Import Sections from Schedule", "showImportSectionsModal")
    .addItem("Get Shareable Attendance Links", "showShareableAttendanceLinks")
    .addItem("Backfill Student QR Tokens", "backfillRosterTokens")
    .addSeparator()
    .addItem("Set / Rotate Instructor PIN (Private)", "promptChangeInstructorPin")
    .addItem("Migrate Plaintext Secrets to Private Storage", "migrateSecretsToPrivate")
    .addSeparator()
    .addItem("Clear Attendance Log (Keep Roster)", "clearAttendanceLogKeepRoster")
    .addToUi();
}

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
  const PINE = "#1E633F";
  const PINE_ALT = "#2A7A50";
  const SOFT_BG = "#EDF1ED";
  try {
    // Config tab
    cfgSheet.setTabColor(PINE);
    cfgSheet.setFrozenRows(1);
    cfgSheet.getRange(1, 1, 1, 2).setBackground(PINE).setFontColor("#FFFFFF").setFontWeight("bold").setVerticalAlignment("middle");
    cfgSheet.setRowHeight(1, 30);
    cfgSheet.setColumnWidth(1, 210);
    cfgSheet.setColumnWidth(2, 420);
    const cfgRows = cfgSheet.getLastRow();
    if (cfgRows >= 2) {
      const keys = cfgSheet.getRange(2, 1, cfgRows - 1, 1).getValues();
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

    // Roster tab
    rosterSheet.setTabColor(PINE_ALT);
    rosterSheet.setFrozenRows(1);
    rosterSheet.getRange(1, 1, 1, 5).setBackground(PINE).setFontColor("#FFFFFF").setFontWeight("bold").setVerticalAlignment("middle");
    rosterSheet.setRowHeight(1, 30);
    rosterSheet.setColumnWidth(1, 130);
    rosterSheet.setColumnWidth(2, 260);
    rosterSheet.setColumnWidth(3, 120);
    rosterSheet.setColumnWidth(4, 150);
    rosterSheet.setColumnWidth(5, 320);

    // Attendance Log tab
    logSheet.setTabColor("#805600");
    logSheet.setFrozenRows(1);
    logSheet.getRange(1, 1, 1, 9).setBackground(PINE).setFontColor("#FFFFFF").setFontWeight("bold").setVerticalAlignment("middle");
    logSheet.setRowHeight(1, 30);
    const widths = [155, 110, 95, 130, 240, 110, 75, 115, 160];
    for (let c = 0; c < widths.length; c++) {
      logSheet.setColumnWidth(c + 1, widths[c]);
    }
    const markRange = logSheet.getRange("G2:G5000");
    markRange.setDataValidation(
      SpreadsheetApp.newDataValidation().requireValueInList(["P", "L", "E", "A"], true).setAllowInvalid(true).build()
    );
    const rules = [
      SpreadsheetApp.newConditionalFormatRule().whenTextEqualTo("P").setBackground("#E7F0EA").setFontColor("#1E633F").setRanges([markRange]).build(),
      SpreadsheetApp.newConditionalFormatRule().whenTextEqualTo("L").setBackground("#FFF4D8").setFontColor("#805600").setRanges([markRange]).build(),
      SpreadsheetApp.newConditionalFormatRule().whenTextEqualTo("E").setBackground("#EAF1F8").setFontColor("#275E8C").setRanges([markRange]).build(),
      SpreadsheetApp.newConditionalFormatRule().whenTextEqualTo("A").setBackground("#FBEAEC").setFontColor("#A12D35").setRanges([markRange]).build(),
    ];
    logSheet.setConditionalFormatRules(rules);

    [cfgSheet, rosterSheet, logSheet].forEach(function (sh) {
      try {
        sh.getRange(1, 1, Math.max(2, sh.getLastRow()), sh.getLastColumn()).setFontFamily("Segoe UI");
      } catch (e) {}
      try {
        if (!sh.getBandings().length) {
          sh.getRange(1, 1, Math.max(2, sh.getLastRow()), sh.getLastColumn()).applyRowBanding()
            .setHeaderRowColor(PINE).setFirstRowColor("#FFFFFF").setSecondRowColor(SOFT_BG);
        }
      } catch (e) {}
    });
  } catch (e) {}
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
  const esc = function (s) {
    return String(s || "").replace(/[&<>"']/g, function (ch) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch];
    });
  };
  const html =
    '<!doctype html><html><head><meta charset="utf-8"><style>' +
    'body{font-family:"Segoe UI",system-ui,sans-serif;background:#F4F6F3;color:#1F2822;margin:0;padding:16px;font-size:13px;}' +
    '.box{background:#E7F0EA;border:1px solid #C6D8CC;border-radius:8px;padding:12px;margin-bottom:14px;}' +
    'label{display:block;font-weight:600;margin:10px 0 4px;}' +
    'input{width:100%;box-sizing:border-box;padding:8px;border:1px solid #D6DED8;border-radius:6px;background:#FFFFFF;font-family:Consolas,monospace;font-size:12px;}' +
    '.row{display:flex;gap:8px;margin-top:14px;}' +
    'button{padding:8px 12px;border-radius:6px;font-weight:600;cursor:pointer;border:1px solid #1E633F;}' +
    '.pri{background:#1E633F;color:#FFFFFF;}.sec{background:#FFFFFF;color:#1E633F;}' +
    'button:hover{opacity:.92;}#msg{margin-top:8px;color:#1E633F;font-weight:600;min-height:18px;}' +
    '</style></head><body>' +
    '<div class="box"><strong>' + esc(cfg.CLASS_TITLE) + '</strong> (' + esc(cfg.CLASS_ID) + ')<br>' +
    'Mode: ' + esc(cfg.CLASS_MODE) + ' · QR Mode: ' + esc(cfg.TOKEN_MODE) + '</div>' +
    (usedFallback
      ? '<p style="margin:0 0 10px;color:#805600;font-size:12px;">On Workspace accounts (@cvsu.edu.ph), verify this matches <strong>Deploy &rarr; Manage deployments</strong> (Execute as: Me, Access: Anyone). You can override it via <code>Config &rarr; DEPLOYMENT_ID</code>.</p>'
      : '') +
    '<label>Student QR Pass App URL (installable offline):</label>' +
    '<input id="passUrl" readonly value="' + esc(passUrl) + '">' +
    '<label>Instructor Scanner URL (installable offline):</label>' +
    '<input id="scanUrl" readonly value="' + esc(scannerUrl) + '">' +
    '<div class="row">' +
    '<button class="pri" id="cPass">Copy Student Link</button>' +
    '<button class="sec" id="cScan">Copy Scanner Link</button>' +
    '</div><div id="msg"></div>' +
    '<script>' +
    'function cp(id,label){var el=document.getElementById(id);el.select();document.execCommand("copy");document.getElementById("msg").textContent=label+" copied!";}' +
    'document.getElementById("cPass").onclick=function(){cp("passUrl","Student QR Pass link");};' +
    'document.getElementById("cScan").onclick=function(){cp("scanUrl","Instructor Scanner link");};' +
    '</script></body></html>';
  SpreadsheetApp.getUi().showModalDialog(
    HtmlService.createHtmlOutput(html).setWidth(560).setHeight(300),
    "Shareable Attendance Portal Links"
  );
}

function setupClassroomSheet() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const props = PropertiesService.getScriptProperties();

  if (!props.getProperty("SECRET_SALT")) {
    props.setProperty("SECRET_SALT", generateRandomHex_(32));
  }
  const salt = props.getProperty("SECRET_SALT");
  let generatedPin = "";
  if (!props.getProperty("USHER_PIN_HASH")) {
    const legacyPin = props.getProperty("USHER_PIN") || "";
    if (legacyPin) {
      props.setProperty("USHER_PIN_HASH", hashUsherPin_(legacyPin, salt));
      if (typeof props.deleteProperty === "function") props.deleteProperty("USHER_PIN");
    } else {
      generatedPin = generateRandomDigits_(6);
      props.setProperty("USHER_PIN_HASH", hashUsherPin_(generatedPin, salt));
    }
  }

  // Config tab
  let cfgSheet = ss.getSheetByName("Config");
  if (!cfgSheet) {
    cfgSheet = ss.insertSheet("Config");
  }
  if (cfgSheet.getLastRow() === 0) {
    cfgSheet.appendRow(["Key", "Value"]);
    cfgSheet.appendRow(["CLASS_TITLE", "AY 2026-2027 - All Sections"]);
    cfgSheet.appendRow(["CLASS_ID", "CVSU-ALL-2026"]);
    cfgSheet.appendRow(["CLASS_MODE", "LECTURE_LAB"]); // LECTURE_ONLY, LECTURE_LAB, or LAB_ONLY (fallback default)
    cfgSheet.appendRow(["TOKEN_MODE", "HYBRID"]); // HYBRID or TOTP_ONLY
    cfgSheet.appendRow(["TOTP_PERIOD_SEC", String(DEFAULT_TOTP_PERIOD_SEC)]);
    cfgSheet.appendRow(["MAX_OFFLINE_SYNC_DAYS", String(DEFAULT_MAX_OFFLINE_SYNC_DAYS)]);
    cfgSheet.appendRow(["PORTAL_BASE_URL", DEFAULT_PORTAL_BASE_URL]);
  }

  // Optional Sections tab (Option A: per-section 3-mode override)
  let secSheet = ss.getSheetByName("Sections");
  if (!secSheet) {
    secSheet = ss.insertSheet("Sections");
  }
  if (secSheet.getLastRow() === 0) {
    secSheet.appendRow(["Section", "Course Code", "Mode"]);
    secSheet.setFrozenRows(1);
    secSheet.getRange(1, 1, 1, 3).setBackground("#1E633F").setFontColor("#FFFFFF").setFontWeight("bold");
    secSheet.getRange("C2:C500").setDataValidation(
      SpreadsheetApp.newDataValidation().requireValueInList(VALID_CLASS_MODES, true).setAllowInvalid(false).build()
    );
  }

  // Roster tab
  let rosterSheet = ss.getSheetByName("Roster");
  if (!rosterSheet) {
    rosterSheet = ss.insertSheet("Roster");
  }
  if (rosterSheet.getLastRow() === 0) {
    rosterSheet.appendRow(["Student ID", "Full Name", "Section", "Pass PIN Hash", "QR Token"]);
  }

  // Attendance Log tab
  let logSheet = ss.getSheetByName("Attendance Log");
  if (!logSheet) {
    logSheet = ss.insertSheet("Attendance Log");
  }
  if (logSheet.getLastRow() === 0) {
    logSheet.appendRow([
      "Timestamp",
      "Session Date",
      "Session Type",
      "Student ID",
      "Full Name",
      "Section",
      "Mark",
      "Source",
      "Instructor Label",
    ]);
  }

  // Audit Log tab (tracks PIN rotation, lockouts, clear logs, and failed logins — zero secrets)
  let auditSheet = ss.getSheetByName("Audit Log");
  if (!auditSheet) {
    auditSheet = ss.insertSheet("Audit Log");
  }
  if (auditSheet.getLastRow() === 0) {
    auditSheet.appendRow(["Timestamp", "Action", "Status", "Actor", "Detail"]);
    auditSheet.setFrozenRows(1);
    auditSheet.getRange(1, 1, 1, 5).setBackground("#1E633F").setFontColor("#FFFFFF").setFontWeight("bold");
  }

  // Overview Dashboard & How to Use & FAQ tabs (Grade Showcase UX parity)
  setupOverviewAndFaqTabs_(ss);

  applyAttendanceSheetTheme_(ss, cfgSheet, rosterSheet, logSheet);
  backfillRosterTokens();
  appendAuditLog_("SETUP", "OK", "Instructor", generatedPin ? "Initialized sheet and generated PIN hash" : "Refreshed styling and tabs");
  try {
    const msg = generatedPin
      ? "Setup complete! Your generated Instructor PIN is: " + generatedPin + "\n\nSave it now or change it via CvSU Attendance -> Set / Rotate Instructor PIN."
      : "Setup and styling complete! Your existing Instructor PIN was preserved.";
    SpreadsheetApp.getUi().alert(msg);
  } catch (e) {}
}

function promptChangeInstructorPin() {
  const ui = SpreadsheetApp.getUi();
  const resp = ui.prompt("Set Instructor PIN", "Enter a 6+ digit numeric PIN:", ui.ButtonSet.OK_CANCEL);
  if (resp.getSelectedButton() !== ui.Button.OK) return;
  const pin = String(resp.getResponseText() || "").trim();
  if (!/^\d{6,12}$/.test(pin)) {
    ui.alert("PIN must be 6 to 12 digits.");
    return;
  }
  const props = PropertiesService.getScriptProperties();
  if (!props.getProperty("SECRET_SALT")) {
    props.setProperty("SECRET_SALT", generateRandomHex_(32));
  }
  const salt = props.getProperty("SECRET_SALT");
  props.setProperty("USHER_PIN_HASH", hashUsherPin_(pin, salt));
  if (typeof props.deleteProperty === "function") props.deleteProperty("USHER_PIN");
  appendAuditLog_("PIN_ROTATED", "OK", "Instructor", "Updated hashed Instructor PIN in private storage");
  ui.alert("Instructor PIN updated securely (hashed) in private ScriptProperties.");
}

function migrateSecretsToPrivate() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const cfgSheet = ss.getSheetByName("Config");
  const props = PropertiesService.getScriptProperties();
  if (!cfgSheet) return;
  const rows = cfgSheet.getDataRange().getValues();
  for (let i = 1; i < rows.length; i++) {
    const k = String(rows[i][0] || "").trim().toUpperCase();
    const v = String(rows[i][1] || "").trim();
    if ((k === "USHER_PIN" || k === "SECRET_SALT") && v && v !== "[PRIVATE]") {
      props.setProperty(k, v);
      cfgSheet.getRange(i + 1, 2).setValue("[PRIVATE]");
    }
  }
}

function clearAttendanceLogKeepRoster() {
  const ui = SpreadsheetApp.getUi();
  const resp = ui.prompt("Confirm Clear", 'Type "CLEAR LOGS" to erase Attendance Log rows:', ui.ButtonSet.OK_CANCEL);
  if (resp.getSelectedButton() !== ui.Button.OK) return;
  if (String(resp.getResponseText() || "").trim() !== "CLEAR LOGS") return;
  const logSheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName("Attendance Log");
  if (logSheet && logSheet.getLastRow() > 1) {
    const count = logSheet.getLastRow() - 1;
    logSheet.deleteRows(2, count);
    appendAuditLog_("CLEAR_LOGS", "OK", "Instructor", "Cleared " + count + " Attendance Log rows");
  }
}

function backfillRosterTokens() {
  const cfg = getConfig_();
  const rosterSheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName("Roster");
  if (!rosterSheet || rosterSheet.getLastRow() < 2) return;

  const range = rosterSheet.getRange(2, 1, rosterSheet.getLastRow() - 1, 5);
  const values = range.getValues();
  let changed = false;
  for (let i = 0; i < values.length; i++) {
    const sid = normalizeId_(values[i][0]);
    if (!sid) continue;
    const expected = generateStudentToken_(cfg.CLASS_ID, sid, cfg.SECRET_SALT);
    if (values[i][4] !== expected) {
      values[i][4] = expected;
      changed = true;
    }
  }
  if (changed) {
    range.setValues(values);
  }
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
  const SOFT = "#E7F0EA";

  // Overview Dashboard tab (bounded Excel-safe formulas)
  let dash = ss.getSheetByName(ATTENDANCE_CONFIG.SHEETS.DASHBOARD);
  if (!dash) {
    dash = ss.insertSheet(ATTENDANCE_CONFIG.SHEETS.DASHBOARD, 0);
  }
  try {
    dash.setTabColor(PINE);
    dash.clear();
    dash.setColumnWidth(1, 220);
    dash.setColumnWidth(2, 140);
    dash.setColumnWidth(3, 240);
    dash.getRange("A1:C1").merge().setValue("CvSU Classroom Attendance — Overview Dashboard")
      .setBackground(PINE).setFontColor("#FFFFFF").setFontWeight("bold").setFontSize(13).setVerticalAlignment("middle");
    dash.setRowHeight(1, 34);

    const kpis = [
      ["Metric", "Value", "Notes"],
      ["App Version", ATTENDANCE_CONFIG.APP_VERSION, "Grade Showcase parity"],
      ["Total Sections", "=COUNTA(Sections!$A$2:$A$500)", "From Sections tab"],
      ["Roster Rows", "=COUNTA(Roster!$A$2:$A$5000)", "Registered student rows"],
      ["Attendance Records", "=COUNTA('Attendance Log'!$A$2:$A$5000)", "Deduplicated per date/type/section"],
      ["Present (P)", '=COUNTIF(\'Attendance Log\'!$G$2:$G$5000,"P")', "Total Present marks"],
      ["Late (L)", '=COUNTIF(\'Attendance Log\'!$G$2:$G$5000,"L")', "Total Late marks"],
      ["Excused (E)", '=COUNTIF(\'Attendance Log\'!$G$2:$G$5000,"E")', "Total Excused marks"],
      ["Absent (A)", '=COUNTIF(\'Attendance Log\'!$G$2:$G$5000,"A")', "Total Absent marks"],
      ["Attendance Rate (P+L+E)", '=IF(COUNTA(\'Attendance Log\'!$G$2:$G$5000)=0,0,(COUNTIF(\'Attendance Log\'!$G$2:$G$5000,"P")+COUNTIF(\'Attendance Log\'!$G$2:$G$5000,"L")+COUNTIF(\'Attendance Log\'!$G$2:$G$5000,"E"))/COUNTA(\'Attendance Log\'!$G$2:$G$5000))', "Share of non-absent records"],
    ];
    dash.getRange(2, 1, kpis.length, 3).setValues(kpis);
    dash.getRange(2, 1, 1, 3).setBackground(SOFT).setFontWeight("bold");
    dash.getRange("B11").setNumberFormat("0.0%");

    const navHeaderRow = 13;
    dash.getRange(navHeaderRow, 1, 1, 2).setValues([["Quick Navigation", "Open Tab"]]).setBackground(SOFT).setFontWeight("bold");
    const navTargets = [
      ["Sections", "Manage classes & Lecture/Lab modes"],
      ["Roster", "Student ID, Name, Section & PIN hashes"],
      ["Attendance Log", "Recorded P/A/L/E scans"],
      ["Audit Log", "PIN rotations, imports & login events"],
      ["Config", "Class title, DEPLOYMENT_ID & QR settings"],
      ["How to Use & FAQ", "Setup steps & troubleshooting"],
    ];
    for (let i = 0; i < navTargets.length; i++) {
      const targetName = navTargets[i][0];
      const targetSh = ss.getSheetByName(targetName);
      const gid = targetSh && typeof targetSh.getSheetId === "function" ? targetSh.getSheetId() : null;
      dash.getRange(navHeaderRow + 1 + i, 1).setValue(targetName + " — " + navTargets[i][1]);
      if (gid !== null) {
        dash.getRange(navHeaderRow + 1 + i, 2).setFormula('=HYPERLINK("#gid=' + gid + '","Go to ' + targetName + '")');
      } else {
        dash.getRange(navHeaderRow + 1 + i, 2).setValue(targetName);
      }
    }
    dash.setFrozenRows(1);
  } catch (e) {}

  // How to Use & FAQ tab
  let faq = ss.getSheetByName(ATTENDANCE_CONFIG.SHEETS.FAQ);
  if (!faq) {
    faq = ss.insertSheet(ATTENDANCE_CONFIG.SHEETS.FAQ, 1);
  }
  try {
    faq.setTabColor("#275E8C");
    if (faq.getLastRow() === 0) {
      faq.setColumnWidth(1, 220);
      faq.setColumnWidth(2, 560);
      const rows = [
        ["Topic", "Instructions"],
        ["1. First-Time Setup", "Run CvSU Attendance -> Setup / Style Tabs & Secrets. Save your generated Instructor PIN."],
        ["2. Import Sections", "Open the Attendance Scanner Web App -> Import sections from schedule (.xlsx), or use CvSU Attendance -> Import Sections from Schedule."],
        ["3. Import Roster", "Paste Student ID, Full Name, Section into Roster, then run CvSU Attendance -> Backfill Student QR Tokens."],
        ["4. Share Links", "Click CvSU Attendance -> Get Shareable Attendance Links. Links use clean ?id=<DEPLOYMENT_ID> format matching Grade Showcase."],
        ["5. Workspace (/a/cvsu.edu.ph/) Note", "If the modal link differs from Deploy -> Manage deployments, add DEPLOYMENT_ID to the Config tab."],
        ["6. Offline QR Passes", "Students open pass.html?id=... once, pick their section, install the app, and their rotating QR works offline."],
        ["7. Privacy (RA 10173)", "Roster holds names strictly inside your private Google Sheet so you can verify physical School IDs in class. Zero names are exposed publicly."],
      ];
      faq.getRange(1, 1, rows.length, 2).setValues(rows);
      faq.getRange(1, 1, 1, 2).setBackground(PINE).setFontColor("#FFFFFF").setFontWeight("bold");
      faq.setFrozenRows(1);
    }
  } catch (e) {}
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
  const buttons = [
    ATTENDANCE_CONFIG.SHEETS.DASHBOARD,
    ATTENDANCE_CONFIG.SHEETS.FAQ,
    ATTENDANCE_CONFIG.SHEETS.CONFIG,
    ATTENDANCE_CONFIG.SHEETS.SECTIONS,
    ATTENDANCE_CONFIG.SHEETS.ROSTER,
    ATTENDANCE_CONFIG.SHEETS.LOG,
    ATTENDANCE_CONFIG.SHEETS.AUDIT,
  ].map(function (n) {
    return '<button data-sh="' + n + '">' + n + "</button>";
  }).join("");
  const html =
    '<!doctype html><html><head><meta charset="utf-8"><style>' +
    'body{font-family:"Segoe UI",system-ui,sans-serif;background:#F4F6F3;color:#1F2822;margin:0;padding:12px;}' +
    'h3{margin:0 0 10px;font-size:14px;color:#1E633F;}' +
    'button{display:block;width:100%;text-align:left;margin-bottom:8px;padding:9px 12px;border-radius:6px;border:1px solid #D6DED8;background:#FFFFFF;color:#1F2822;font-weight:600;cursor:pointer;}' +
    'button:hover{background:#E7F0EA;border-color:#1E633F;}' +
    '</style></head><body><h3>CvSU Attendance</h3>' + buttons +
    '<script>document.querySelectorAll("button[data-sh]").forEach(function(b){b.onclick=function(){google.script.run.navigateToSheet(b.getAttribute("data-sh"));};});</script>' +
    "</body></html>";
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

function hashUsherPin_(pin, salt) {
  return "H2:" + hmacHex64_("usher-pin|" + String(pin || "").trim(), salt);
}

function appendAuditLog_(action, status, actor, detail) {
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    let auditSheet = ss.getSheetByName("Audit Log");
    if (!auditSheet) {
      auditSheet = ss.insertSheet("Audit Log");
      auditSheet.appendRow(["Timestamp", "Action", "Status", "Actor", "Detail"]);
    }
    const ts = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), "yyyy-MM-dd HH:mm:ss");
    auditSheet.appendRow([
      ts,
      safeCell_(action),
      safeCell_(status),
      safeCell_(actor),
      safeCell_(String(detail || "").substring(0, 240)),
    ]);
  } catch (e) {}
}

function verifyInstructorPin_(pin, label) {
  const cfg = getConfig_();
  if (!cfg.USHER_PIN_HASH) {
    return { ok: false, status: "UNAUTHORIZED", message: "Instructor PIN not configured." };
  }
  const cleanLabel = String(label || "Instructor").trim().replace(/\|/g, " ").substring(0, 40) || "Instructor";
  const lockKey = "ATT_PIN_FAILS";
  try {
    const cache = CacheService.getScriptCache();
    const fails = Number(cache.get(lockKey) || "0");
    if (fails >= PIN_LOCKOUT_MAX) {
      appendAuditLog_("LOGIN", "LOCKED", cleanLabel, "PIN lockout active");
      return { ok: false, status: "LOCKED", message: "Too many failed PIN attempts. Please wait 10 minutes." };
    }
  } catch (e) {}

  const candidateHash = hashUsherPin_(String(pin || "").trim(), cfg.SECRET_SALT);
  if (!constantTimeEquals_(candidateHash, cfg.USHER_PIN_HASH)) {
    checkCacheRateLimit_(lockKey, PIN_LOCKOUT_MAX + 1, PIN_LOCKOUT_SEC);
    appendAuditLog_("LOGIN", "FAILED", cleanLabel, "Invalid Instructor PIN");
    return { ok: false, status: "UNAUTHORIZED", message: "Invalid Instructor PIN." };
  }
  try { CacheService.getScriptCache().remove(lockKey); } catch (e) {}

  const exp = Math.floor(Date.now() / 1000) + SESSION_TTL_SEC;
  const payload = cleanLabel + "|" + exp;
  const sig = hmacHex64_("sess|" + payload, cfg.SECRET_SALT + "|" + cfg.USHER_PIN_HASH);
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
  if (parts.length !== 3) return { ok: false };
  const label = parts[0];
  const exp = Number(parts[1]);
  const sig = parts[2];
  if (!exp || exp < Math.floor(Date.now() / 1000)) return { ok: false };
  if (!cfg.USHER_PIN_HASH) return { ok: false };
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
