'use strict';

/**
 * Local-Only School Files Importer (Rosters + .xlsx Grades -> Sheet-Ready CSVs)
 *
 * Scans `SCHOOL FILES 2026/<Section>/`:
 *  1. `CEIT_Forms/*_SYLLABUS_ACCEPTANCE.docx` -> Student Numbers
 *  2. `Grades/*_GRADING_SHEET.xlsx` (`Consolidated` sheet) -> Course Code, Lecture,
 *     Laboratory, Midterm, Finals, Final Grade, Transmuted, Remarks
 *
 * Outputs ready-to-import files strictly inside gitignored `SIGNED_OUTPUT/_import_ready/`:
 *  - `student_registry.csv`     (paste/import into `Student Registry`, then run Admin -> Hash Plaintext PINs)
 *  - `grade_records.csv`        (paste/import into `Grade Records`, then run Admin -> Refresh Public Showcase)
 *  - `instructor_pin_handout.csv` (local instructor-only PIN sheet)
 *
 * SECURITY INVARIANT: Never prints raw student names or student numbers to stdout.
 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { readZipEntries, normalizeId } = require('./docx-ooxml-lib');

const ROOT = path.resolve(__dirname, '..');
const SOURCE_DIR = path.join(ROOT, 'SCHOOL FILES 2026');
const OUT_DIR = path.join(ROOT, 'SIGNED_OUTPUT', '_import_ready');

function stripTags(xml) {
  return String(xml || '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function csvCell(val) {
  const s = String(val === null || val === undefined ? '' : val);
  if (/[",\r\n]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
  return s;
}

function toCsv(headers, rows) {
  const lines = [headers.map(csvCell).join(',')];
  for (const r of rows) {
    lines.push(r.map(csvCell).join(','));
  }
  return lines.join('\r\n') + '\r\n';
}

function extractStudentNumbersFromDocx(docxPath) {
  const entries = readZipEntries(fs.readFileSync(docxPath));
  if (!entries.has('word/document.xml')) return [];
  const xml = entries.get('word/document.xml').toString('utf8');
  const tables = Array.from(xml.matchAll(/<w:tbl\b[\s\S]*?<\/w:tbl>/g));

  for (const tm of tables) {
    const rows = Array.from(tm[0].matchAll(/<w:tr\b[\s\S]*?<\/w:tr>/g));
    if (rows.length < 2) continue;
    const headers = Array.from(rows[0][0].matchAll(/<w:tc\b[\s\S]*?<\/w:tc>/g)).map((c) =>
      stripTags(c[0]).toUpperCase()
    );
    const snCol = headers.findIndex((h) => h.includes('STUDENT NUMBER'));
    if (snCol < 0) continue;

    const ids = [];
    for (let i = 1; i < rows.length; i++) {
      const cells = Array.from(rows[i][0].matchAll(/<w:tc\b[\s\S]*?<\/w:tc>/g));
      if (cells.length <= snCol) continue;
      const sn = normalizeId(stripTags(cells[snCol][0]));
      if (sn && /^\d{5,}$/.test(sn)) ids.push(sn);
    }
    return ids;
  }
  return [];
}

/**
 * Reads the `Consolidated` worksheet from a CvSU *_GRADING_SHEET.xlsx workbook.
 * Supports both sharedStrings and inlineStr cells.
 * @param {string} xlsxPath
 * @returns {{ courseCode: string, gradesByStudent: Map<string, Object> }}
 */
function extractGradesFromXlsx(xlsxPath) {
  const entries = readZipEntries(fs.readFileSync(xlsxPath));
  const gradesByStudent = new Map();
  let courseCode = '';

  const ssXml = entries.has('xl/sharedStrings.xml') ? entries.get('xl/sharedStrings.xml').toString('utf8') : '';
  const sharedStrings = Array.from(ssXml.matchAll(/<si[\s\S]*?<\/si>/g)).map((m) => stripTags(m[0]));

  // Resolve `Consolidated` sheet target via workbook.xml + workbook.xml.rels
  const wbXml = entries.has('xl/workbook.xml') ? entries.get('xl/workbook.xml').toString('utf8') : '';
  const relsXml = entries.has('xl/_rels/workbook.xml.rels') ? entries.get('xl/_rels/workbook.xml.rels').toString('utf8') : '';
  const relMap = {};
  for (const rm of relsXml.matchAll(/<Relationship\b([^>]+)\/>/g)) {
    const id = (rm[1].match(/Id="([^"]+)"/) || [])[1];
    const target = (rm[1].match(/Target="([^"]+)"/) || [])[1];
    if (id && target) relMap[id] = target.replace(/^\/+/, '');
  }

  let sheetEntryKey = 'xl/worksheets/sheet4.xml';
  let hasConsolidated = false;
  let gradingSheetKey = '';
  let lectureKey = '';
  for (const sm of wbXml.matchAll(/<sheet\b([^>]+)\/>/g)) {
    const name = (sm[1].match(/name="([^"]+)"/) || [])[1] || '';
    const rid = (sm[1].match(/r:id="([^"]+)"/) || [])[1] || '';
    if (!rid || !relMap[rid]) continue;
    const resolved = relMap[rid].startsWith('xl/') ? relMap[rid] : 'xl/' + relMap[rid];
    const nl = name.toLowerCase();
    if (nl === 'consolidated') { sheetEntryKey = resolved; hasConsolidated = true; }
    else if (nl === 'grading sheet') gradingSheetKey = resolved;
    else if (nl === 'lecture') lectureKey = resolved;
  }

  const formatGradeValue = (v) => {
    const s = String(v === null || v === undefined ? '' : v).trim();
    if (!s) return '';
    const n = parseFloat(s);
    if (!isNaN(n) && /^\d+(?:\.\d+)?$/.test(s)) return n.toFixed(2);
    const up = s.toUpperCase();
    if (up === 'S' || up === 'US' || up === 'INC' || up === 'DRP' || up === 'UW') return up;
    return s;
  };
  const round2Str = (v) => {
    const n = parseFloat(v);
    return isNaN(n) ? '' : String(Math.round(n * 100) / 100);
  };
  const parseXmlRowMap = (xmlStr) => {
    const map = {};
    for (const r of xmlStr.matchAll(/<row\b[^>]*r="(\d+)"[^>]*>([\s\S]*?)<\/row>/g)) {
      const rNum = parseInt(r[1], 10);
      const cols = {};
      for (const c of r[2].matchAll(/<c\b([^>]*)>([\s\S]*?)<\/c>/g)) {
        const ref = (c[1].match(/r="([A-Z]+)\d+"/) || [])[1] || '';
        const t = (c[1].match(/t="([^"]+)"/) || [])[1] || '';
        const vm = c[2].match(/<v>([\s\S]*?)<\/v>/);
        const im = c[2].match(/<is>([\s\S]*?)<\/is>/);
        let val = '';
        if (t === 's' && vm) val = sharedStrings[parseInt(vm[1], 10)] || '';
        else if (im) val = stripTags(im[1]);
        else if (vm) val = vm[1].trim();
        if (ref) cols[ref] = val;
      }
      map[rNum] = cols;
    }
    return map;
  };

  if (!hasConsolidated && (gradingSheetKey || lectureKey)) {
    const lecBySn = {};
    if (lectureKey && entries.has(lectureKey)) {
      const lecRows = parseXmlRowMap(entries.get(lectureKey).toString('utf8'));
      if (lecRows[2] && lecRows[2].C) courseCode = String(lecRows[2].C).trim().replace(/\s+/g, ' ');
      for (const rk of Object.keys(lecRows)) {
        const rNum = parseInt(rk, 10);
        if (rNum < 11) continue;
        const row = lecRows[rNum];
        const snL = normalizeId(row.C || '');
        if (!snL || !/^\d{5,}$/.test(snL)) continue;
        lecBySn[snL] = {
          lecture: round2Str(row.BY || ''),
          midterm: round2Str(row.BV || row.AH || ''),
          finals: round2Str(row.BX || ''),
          finalGrade: round2Str(row.BY || ''),
          transmuted: formatGradeValue(row.CA || ''),
          remarks: String(row.AK || '').trim()
        };
      }
    }
    if (gradingSheetKey && entries.has(gradingSheetKey)) {
      const gsRows = parseXmlRowMap(entries.get(gradingSheetKey).toString('utf8'));
      if (gsRows[11] && gsRows[11].B) courseCode = String(gsRows[11].B).trim().replace(/\s+/g, ' ');
      let headerStart = 17;
      for (const rk of Object.keys(gsRows)) {
        const rNum = parseInt(rk, 10);
        if (rNum <= 25 && gsRows[rNum] && String(gsRows[rNum].B || '').toLowerCase().includes('student number')) {
          headerStart = rNum;
        }
      }
      for (const rk of Object.keys(gsRows)) {
        const rNum = parseInt(rk, 10);
        if (rNum <= headerStart) continue;
        const row = gsRows[rNum];
        const snG = normalizeId(row.B || '');
        if (!snG || !/^\d{5,}$/.test(snG)) continue;
        const lr = lecBySn[snG] || null;
        gradesByStudent.set(snG, {
          lecture: lr ? lr.lecture : '',
          laboratory: '',
          midterm: lr ? lr.midterm : '',
          finals: lr ? lr.finals : '',
          finalGrade: lr ? lr.finalGrade : '',
          transmuted: formatGradeValue(row.C || '') || (lr ? lr.transmuted : ''),
          remarks: String(row.E || '').trim() || (lr ? lr.remarks : ''),
          breakdown: null
        });
      }
    } else {
      for (const [snL, lr] of Object.entries(lecBySn)) {
        gradesByStudent.set(snL, Object.assign({ laboratory: '', breakdown: null }, lr));
      }
    }
    return { courseCode, gradesByStudent };
  }

  if (!entries.has(sheetEntryKey)) {
    return { courseCode, gradesByStudent };
  }

  // Parse explicit INC / DRP / UW overrides from Grading Sheet tab (if present alongside Consolidated)
  const gsOverrideBySn = Object.create(null);
  if (gradingSheetKey && entries.has(gradingSheetKey)) {
    const gsRows2 = parseXmlRowMap(entries.get(gradingSheetKey).toString('utf8'));
    let gsHeaderRow = 17;
    for (const rk of Object.keys(gsRows2)) {
      const rNum = parseInt(rk, 10);
      if (rNum <= 25 && gsRows2[rNum] && String(gsRows2[rNum].B || '').toLowerCase().includes('student number')) {
        gsHeaderRow = rNum;
      }
    }
    for (const rk of Object.keys(gsRows2)) {
      const rNum = parseInt(rk, 10);
      if (rNum <= gsHeaderRow) continue;
      const row = gsRows2[rNum];
      const snG = normalizeId(row.B || '');
      if (!snG || !/^\d{5,}$/.test(snG)) continue;
      const ovGrade = formatGradeValue(row.C || '');
      if (ovGrade === 'INC' || ovGrade === 'DRP' || ovGrade === 'UW') {
        gsOverrideBySn[snG] = {
          transmuted: ovGrade,
          remarks: String(row.E || '').trim()
        };
      }
    }
  }

  const sheetXml = entries.get(sheetEntryKey).toString('utf8');
  const rows = Array.from(sheetXml.matchAll(/<row\b[^>]*r="(\d+)"[^>]*>([\s\S]*?)<\/row>/g));
  let headerRow9 = {};
  const parseHeaderMeta = (raw, fallbackLabel, fallbackWeight) => {
    const s = String(raw || '').trim();
    if (!s) return { label: fallbackLabel, weight: fallbackWeight };
    const wm = s.match(/\((\d+(?:\.\d+)?)%\)/);
    return {
      label: s.replace(/\s*\(\d+(?:\.\d+)?%\)\s*/, '').trim() || fallbackLabel,
      weight: wm ? parseFloat(wm[1]) : fallbackWeight
    };
  };

  for (const r of rows) {
    const rowNum = parseInt(r[1], 10);
    const colMap = {};
    for (const c of r[2].matchAll(/<c\b([^>]*)>([\s\S]*?)<\/c>/g)) {
      const attrs = c[1];
      const inner = c[2];
      const ref = (attrs.match(/r="([A-Z]+)\d+"/) || [])[1] || '';
      const t = (attrs.match(/t="([^"]+)"/) || [])[1] || '';
      const vMatch = inner.match(/<v>([\s\S]*?)<\/v>/);
      const isMatch = inner.match(/<is>([\s\S]*?)<\/is>/);
      let val = '';
      if (t === 's' && vMatch) val = sharedStrings[parseInt(vMatch[1], 10)] || '';
      else if (isMatch) val = stripTags(isMatch[1]);
      else if (vMatch) val = vMatch[1].trim();
      if (ref) colMap[ref] = val;
    }

    if (rowNum === 9) { headerRow9 = colMap; continue; }

    // Grab course code from header area (Row 1) if present
    if (rowNum <= 4 && !courseCode) {
      const joined = Object.values(colMap).join(' ');
      const cm = joined.match(/\b([A-Z]{3,5}\s*\d{2,3}[A-Z]?)\b/);
      if (cm) courseCode = cm[1].replace(/\s+/, ' ');
    }

    if (rowNum < 10) continue;
    const sn = normalizeId(colMap.C || '');
    if (!sn || !/^\d{5,}$/.test(sn)) continue;

    const round2 = (v) => {
      const n = parseFloat(v);
      return isNaN(n) ? '' : String(Math.round(n * 100) / 100);
    };
    const numOrNull = (v) => {
      const n = parseFloat(v);
      return isNaN(n) ? null : Math.round(n * 100) / 100;
    };

    const lecItems = [
      ['D', 'Attendance', 10], ['E', 'Class Participation', 10], ['F', 'Quizzes / Long Exams', 15],
      ['G', 'Outputs / Portfolio', 25], ['H', 'Midterm Exam', 20], ['I', 'Final Exam', 20]
    ].map(([col, fb, fw]) => {
      const sc = numOrNull(colMap[col]);
      if (sc === null) return null;
      const m = parseHeaderMeta(headerRow9[col], fb, fw);
      return { label: m.label, weight: m.weight, score: sc };
    }).filter(Boolean);

    const labItems = [
      ['L', 'Lab Attendance / Participation', 20], ['M', 'Laboratory Reports', 50], ['N', 'Practical Exam', 30]
    ].map(([col, fb, fw]) => {
      const sc = numOrNull(colMap[col]);
      if (sc === null) return null;
      const m = parseHeaderMeta(headerRow9[col], fb, fw);
      return { label: m.label, weight: m.weight, score: sc };
    }).filter(Boolean);

    const breakdown = (lecItems.length || labItems.length) ? {
      lectureTotal: numOrNull(colMap.J),
      lectureWeighted: numOrNull(colMap.K),
      labTotal: numOrNull(colMap.O),
      labWeighted: numOrNull(colMap.P),
      lectureItems: lecItems,
      labItems: labItems
    } : null;

    const avgFallback = () => {
      const j = parseFloat(colMap.J);
      const o = parseFloat(colMap.O);
      if (!isNaN(j) && !isNaN(o)) return round2(j * 0.6 + o * 0.4);
      return '';
    };

    const gsOv = gsOverrideBySn[sn] || null;
    gradesByStudent.set(sn, {
      lecture: round2(colMap.J || colMap.K || ''),
      laboratory: round2(colMap.O || colMap.P || ''),
      midterm: round2(colMap.H || ''),
      finals: round2(colMap.I || ''),
      finalGrade: round2(colMap.T || '') || avgFallback(),
      transmuted: gsOv ? gsOv.transmuted : formatGradeValue(colMap.V || colMap.U || ''),
      remarks: (gsOv && gsOv.remarks) ? gsOv.remarks : (colMap.S || colMap.Z || ''),
      breakdown
    });
  }

  return { courseCode, gradesByStudent };
}

const PH_HOLIDAYS = {
  'JANUARY:1': "New Year's Day",
  'FEBRUARY:25': 'EDSA People Power Anniversary',
  'APRIL:9': 'Araw ng Kagitingan',
  'MAY:1': 'Labor Day',
  'JUNE:12': 'Independence Day',
  'AUGUST:21': 'Ninoy Aquino Day',
  'AUGUST:31': 'National Heroes Day',
  'NOVEMBER:1': "All Saints' Day",
  'NOVEMBER:2': "All Souls' Day",
  'NOVEMBER:30': 'Bonifacio Day',
  'DECEMBER:8': 'Feast of the Immaculate Conception',
  'DECEMBER:25': 'Christmas Day',
  'DECEMBER:30': 'Rizal Day'
};

const HOLIDAY_TEXT_RE = /\b(HOLIDAY|NO\s*CLASS(?:ES)?|SUSPEND(?:ED)?|CANCEL(?:LED|ED)?|BREAK|VACATION|TYPHOON|WEATHER|ASYNC(?:HRONOUS)?|EXAM\s*WEEK|UNIVERSITY\s*(?:WEEK|DAY|FOUNDATION)|FOUNDATION\s*DAY|NON[- ]?WORKING)\b/i;

function hasNonWhiteShading(cellXml) {
  const m = String(cellXml || '').match(/<w:shd\b[^>]*w:fill="([^"]+)"/i);
  if (!m || !m[1]) return false;
  const fill = m[1].trim().toLowerCase();
  return fill !== '' && fill !== 'auto' && fill !== 'ffffff' && fill !== '000000';
}

function detectDocxColumnHoliday(dataRowCells, colIdx, phFallback) {
  let totalChecked = 0;
  let vMergeRestart = 0;
  let vMergeCont = 0;
  let shadedCount = 0;
  let drawingCount = 0;
  let mergedText = '';
  let holidayText = '';

  for (const cells of dataRowCells) {
    if (!cells || colIdx >= cells.length) continue;
    const cellXml = cells[colIdx];
    totalChecked++;
    if (/<w:drawing\b/i.test(cellXml)) drawingCount++;
    const vm = cellXml.match(/<w:vMerge(?:\s+w:val="([^"]+)")?\s*\/?>/i);
    if (vm) {
      if (vm[1] && vm[1].toLowerCase() === 'restart') vMergeRestart++;
      else vMergeCont++;
    }
    if (hasNonWhiteShading(cellXml)) shadedCount++;
    const txt = stripTags(cellXml);
    if (txt) {
      if (vm && !mergedText) mergedText = txt;
      if (!holidayText && HOLIDAY_TEXT_RE.test(txt)) holidayText = txt;
    }
  }

  if (vMergeRestart >= 1 && vMergeCont >= 1) {
    return { status: 'NO CLASS', reason: mergedText || holidayText || phFallback || 'No Class (merged in document)' };
  }
  if (holidayText && drawingCount === 0) {
    return { status: 'NO CLASS', reason: holidayText };
  }
  if (totalChecked >= 2 && drawingCount === 0 && shadedCount >= Math.ceil(totalChecked * 0.8)) {
    return { status: 'NO CLASS', reason: phFallback || 'No Class (shaded in document)' };
  }
  if (phFallback) {
    return { status: 'NO CLASS', reason: phFallback };
  }
  return { status: 'ACTIVE', reason: '' };
}

/**
 * Extracts the exact per-section Attendance date grid from `Attendance/*.docx` files
 * (expanding `w:gridSpan` on R0 WEEK headers and matching R1 day numbers).
 * Skips blank sub-cells and flags .docx-marked holidays/no-class columns or standard PH holidays as `NO CLASS`.
 * @param {string} sec
 * @param {string} attDir
 * @returns {Array<Array<string>>}
 */
function extractAttendanceScheduleForSection(sec, attDir) {
  if (!fs.existsSync(attDir)) return [];
  const monthOrder = [
    'August', 'September', 'October', 'November', 'December', 'January',
    'February', 'March', 'April', 'May', 'June', 'July'
  ];
  const files = fs
    .readdirSync(attDir)
    .filter((f) => /\.docx$/i.test(f) && !/S_AUGUST_ATTENDANCE_SHEET/i.test(f));

  const outRows = [];
  for (const month of monthOrder) {
    const file = files.find((f) => new RegExp('_' + month + '\\.docx$', 'i').test(f));
    if (!file) continue;

    const entries = readZipEntries(fs.readFileSync(path.join(attDir, file)));
    if (!entries.has('word/document.xml')) continue;
    const xml = entries.get('word/document.xml').toString('utf8');
    const tables = Array.from(xml.matchAll(/<w:tbl\b[\s\S]*?<\/w:tbl>/g));
    if (tables.length < 2) continue;

    const rows = Array.from(tables[1][0].matchAll(/<w:tr\b[\s\S]*?<\/w:tr>/g));
    if (rows.length < 2) continue;

    // Expand R0 week labels across w:gridSpan so each sub-column knows its Week label
    const weekByCol = [];
    const r0Cells = Array.from(rows[0][0].matchAll(/<w:tc\b[\s\S]*?<\/w:tc>/g));
    for (const c of r0Cells) {
      const spanMatch = c[0].match(/w:gridSpan\s+w:val="(\d+)"/);
      const span = spanMatch ? parseInt(spanMatch[1], 10) : 1;
      const txt = stripTags(c[0]).toUpperCase();
      for (let s = 0; s < span; s++) weekByCol.push(txt);
    }

    const r1Cells = Array.from(rows[1][0].matchAll(/<w:tc\b[\s\S]*?<\/w:tc>/g)).map((c) => stripTags(c[0]));
    const dataRowCells = rows.slice(2).map((r) =>
      Array.from(r[0].matchAll(/<w:tc\b[\s\S]*?<\/w:tc>/g)).map((c) => c[0])
    );
    const docType = 'ATTENDANCE_' + month.toUpperCase();
    const shortMon = month.slice(0, 3);
    const seenDates = {};

    for (let colIdx = 3; colIdx < r1Cells.length; colIdx++) {
      const dayText = r1Cells[colIdx];
      // Stop at trailing summary columns (lb, lc, r) or skip blank sub-cells
      if (!/^\d{1,2}$/.test(dayText)) continue;

      const weekLabel = (weekByCol[colIdx] && /^WEEK\s+\d+/.test(weekByCol[colIdx]))
        ? weekByCol[colIdx].replace(/^WEEK\s+/, 'W')
        : 'W?';

      seenDates[dayText] = (seenDates[dayText] || 0) + 1;
      const occ = seenDates[dayText];
      // Check if this date appears twice in R1 (e.g. CS3-1 / CS4-5 Lec + Lab on same day)
      const totalOcc = r1Cells.slice(3).filter((x) => x === dayText).length;
      const dateLabel = totalOcc > 1
        ? `${shortMon} ${dayText} (${occ === 1 ? 'Lec' : 'Lab'})`
        : `${shortMon} ${dayText}`;

      const holidayKey = month.toUpperCase() + ':' + dayText;
      const phFallback = PH_HOLIDAYS[holidayKey] || '';
      const detected = detectDocxColumnHoliday(dataRowCells, colIdx, phFallback);

      outRows.push([sec, docType, month, weekLabel, String(colIdx), dateLabel, detected.status, detected.reason]);
    }
  }
  return outRows;
}

function main() {
  if (!fs.existsSync(SOURCE_DIR)) {
    console.error('SCHOOL FILES 2026 directory not found.');
    process.exit(1);
  }

  const sections = fs
    .readdirSync(SOURCE_DIR, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();

  const nowIso = new Date().toISOString();
  const registryRows = [];
  const gradeRows = [];
  const handoutRows = [];
  const attendanceScheduleRows = [];
  const seen = new Set();
  const usedCodes = new Set();
  function randomCode() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    for (let attempt = 0; attempt < 20; attempt++) {
      const bytes = crypto.randomBytes(5);
      let code = 'ST-';
      for (let i = 0; i < 5; i++) code += chars[bytes[i] % chars.length];
      if (!usedCodes.has(code)) { usedCodes.add(code); return code; }
    }
    return 'ST-' + Date.now().toString(36).slice(-5).toUpperCase();
  }

  for (const sec of sections) {
    const secDir = path.join(SOURCE_DIR, sec);
    const formsDir = path.join(secDir, 'CEIT_Forms');
    const gradesDir = path.join(secDir, 'Grades');
    const attDir = path.join(secDir, 'Attendance');

    for (const row of extractAttendanceScheduleForSection(sec, attDir)) {
      attendanceScheduleRows.push(row);
    }

    let xlsxData = { courseCode: '', gradesByStudent: new Map() };
    if (fs.existsSync(gradesDir)) {
      const xlsxFile = fs.readdirSync(gradesDir).find((f) => /GRADING_SHEET.*\.xlsx$/i.test(f) && !f.startsWith('~$')) ||
        fs.readdirSync(gradesDir).find((f) => /\.xlsx$/i.test(f) && !f.startsWith('~$'));
      if (xlsxFile) {
        xlsxData = extractGradesFromXlsx(path.join(gradesDir, xlsxFile));
      }
    }

    const studentNumbers = new Set();
    if (fs.existsSync(formsDir)) {
      const syllabusFile = fs.readdirSync(formsDir).find((f) => /SYLLABUS_ACCEPTANCE\.docx$/i.test(f));
      if (syllabusFile) {
        for (const sn of extractStudentNumbersFromDocx(path.join(formsDir, syllabusFile))) {
          studentNumbers.add(sn);
        }
      }
    }
    for (const sn of xlsxData.gradesByStudent.keys()) {
      studentNumbers.add(sn);
    }

    for (const sn of studentNumbers) {
      if (seen.has(sn)) continue;
      seen.add(sn);

      const aliasCode = randomCode();
      const pin = String(crypto.randomInt(100000, 999999));

      registryRows.push([sn, aliasCode, sec, '', pin, '', '', 'ACTIVE', '']);
      handoutRows.push([sec, aliasCode, sn, pin]);

      const g = xlsxData.gradesByStudent.get(sn) || {};
      gradeRows.push([
        sn,
        aliasCode,
        sec,
        xlsxData.courseCode || sec,
        g.lecture || '',
        g.laboratory || '',
        g.midterm || '',
        g.finals || '',
        g.finalGrade || '',
        g.transmuted || '',
        g.remarks || '',
        nowIso,
        g.breakdown ? JSON.stringify(g.breakdown) : ''
      ]);
    }
  }

  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(
    path.join(OUT_DIR, 'student_registry.csv'),
    toCsv(
      ['Student Number', 'Alias Code', 'Section', 'Email', 'PIN Hash', 'Signature File ID', 'Signature Updated At', 'Status', 'Verification Key'],
      registryRows
    )
  );
  fs.writeFileSync(
    path.join(OUT_DIR, 'grade_records.csv'),
    toCsv(
      ['Student Number', 'Alias Code', 'Section', 'Course Code', 'Lecture', 'Laboratory', 'Midterm', 'Finals', 'Final Grade', 'Transmuted', 'Remarks', 'Updated At', 'Breakdown JSON'],
      gradeRows
    )
  );
  fs.writeFileSync(
    path.join(OUT_DIR, 'instructor_pin_handout.csv'),
    toCsv(['Section', 'Alias Code', 'Student Number', 'Initial PIN'], handoutRows)
  );
  fs.writeFileSync(
    path.join(OUT_DIR, 'attendance_schedule.csv'),
    toCsv(
      ['Section', 'Doc Type', 'Month', 'Week', 'Sub-Col Index', 'Date Label', 'Status', 'Reason'],
      attendanceScheduleRows
    )
  );

  // Print ONLY aggregate counts — zero PII!
  console.log(
    `Scanned ${sections.length} section(s). Wrote ${registryRows.length} student registry rows, ${gradeRows.length} grade rows, and ${attendanceScheduleRows.length} attendance schedule cells to SIGNED_OUTPUT/_import_ready/.`
  );
}

if (require.main === module) {
  main();
}

module.exports = {
  extractGradesFromXlsx,
  extractStudentNumbersFromDocx,
  extractAttendanceScheduleForSection,
  toCsv
};
