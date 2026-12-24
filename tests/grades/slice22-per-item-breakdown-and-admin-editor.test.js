/**
 * tests/slice22-per-item-breakdown-and-admin-editor.test.js
 * Regression suite for v2.8.0:
 * 1. Browser .xlsx parser extracts per-item raw scores from Lecture & Laboratory sheets
 *    alongside Consolidated weighted scores (ignoring max=0 unused columns).
 * 2. Backend handleAdminLookupStudent_() returns parsed Breakdown JSON (Col M),
 *    and handleAdminUpdateGrade_() saves updated Breakdown JSON atomically.
 * 3. Frontend contracts for Admin Component Breakdown Editor, One-Click Copy Breakdown Reply,
 *    and Student Portal Raw-Score Tooltips & collapsible per-item <details>.
 */
'use strict';
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { writeZipEntries } = require('../../scripts/grades/docx-ooxml-lib');

const ROOT = path.resolve(__dirname, '..', '..');

function loadOoxmlBrowser() {
  const code = fs.readFileSync(path.join(ROOT, 'docs', 'grades', 'ooxml-browser.js'), 'utf8');
  const win = {};
  const sandbox = {
    window: win,
    Uint8Array, Uint32Array, DataView, ArrayBuffer,
    TextDecoder, TextEncoder, CompressionStream, DecompressionStream,
    Response, Promise, Map, Set, RegExp, Math, Date, String, Number,
    Array, Boolean, Object, Error, parseInt, parseFloat, isNaN,
    crypto: crypto.webcrypto,
    atob: (b64) => Buffer.from(b64, 'base64').toString('binary')
  };
  vm.runInNewContext(code, sandbox, { filename: 'ooxml-browser.js' });
  return win.OoxmlBrowser;
}

function buildMultiSheetXlsx() {
  const entries = new Map();
  entries.set('xl/workbook.xml', Buffer.from(
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
    '<sheets>' +
      '<sheet name="Lecture" sheetId="1" r:id="rId1"/>' +
      '<sheet name="Laboratory" sheetId="2" r:id="rId2"/>' +
      '<sheet name="Consolidated" sheetId="3" r:id="rId3"/>' +
    '</sheets></workbook>', 'utf8'
  ));
  entries.set('xl/_rels/workbook.xml.rels', Buffer.from(
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>' +
      '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/>' +
      '<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet3.xml"/>' +
    '</Relationships>', 'utf8'
  ));
  // Lecture sheet: Row 10 labels, Row 11 max points, Row 12 student 202600555
  entries.set('xl/worksheets/sheet1.xml', Buffer.from(
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>' +
      '<row r="10">' +
        '<c r="I10" t="inlineStr"><is><t>Long Quiz #1</t></is></c>' +
        '<c r="J10" t="inlineStr"><is><t>Quiz #2</t></is></c>' +
        '<c r="U10" t="inlineStr"><is><t>1</t></is></c>' +
        '<c r="BF10" t="inlineStr"><is><t>1</t></is></c>' +
      '</row>' +
      '<row r="11">' +
        '<c r="I11"><v>50</v></c><c r="J11"><v>0</v></c>' +
        '<c r="U11"><v>150</v></c><c r="AG11"><v>60</v></c>' +
        '<c r="AI11"><v>10</v></c><c r="AK11"><v>10</v></c>' +
        '<c r="AN11"><v>10</v></c><c r="AO11"><v>10</v></c>' +
        '<c r="BF11"><v>100</v></c><c r="BR11"><v>100</v></c>' +
      '</row>' +
      '<row r="12">' +
        '<c r="C12" t="inlineStr"><is><t>202600555</t></is></c>' +
        '<c r="I12"><v>45</v></c><c r="J12"><v>0</v></c>' +
        '<c r="U12"><v>30</v></c><c r="AG12"><v>53</v></c>' +
        '<c r="AI12"><v>10</v></c><c r="AK12"><v>10</v></c>' +
        '<c r="AN12"><v>10</v></c><c r="AO12"><v>3</v></c>' +
        '<c r="BF12"><v>76</v></c><c r="BR12"><v>14</v></c>' +
      '</row>' +
    '</sheetData></worksheet>', 'utf8'
  ));
  // Laboratory sheet: Row 10 labels, Row 11 max points, Row 12 student 202600555
  entries.set('xl/worksheets/sheet2.xml', Buffer.from(
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>' +
      '<row r="10">' +
        '<c r="G10" t="inlineStr"><is><t>Lab Activity #1</t></is></c>' +
        '<c r="S10" t="inlineStr"><is><t>Practical Exam #1</t></is></c>' +
        '<c r="AF10" t="inlineStr"><is><t>Lab Activity #1</t></is></c>' +
        '<c r="AS10" t="inlineStr"><is><t>Practical Exam #1</t></is></c>' +
      '</row>' +
      '<row r="11">' +
        '<c r="G11"><v>100</v></c><c r="S11"><v>100</v></c>' +
        '<c r="Z11"><v>10</v></c><c r="AB11"><v>10</v></c>' +
        '<c r="AF11"><v>100</v></c><c r="AS11"><v>100</v></c>' +
      '</row>' +
      '<row r="12">' +
        '<c r="C12" t="inlineStr"><is><t>202600555</t></is></c>' +
        '<c r="G12"><v>98</v></c><c r="S12"><v>82</v></c>' +
        '<c r="Z12"><v>10</v></c><c r="AB12"><v>10</v></c>' +
        '<c r="AF12"><v>100</v></c><c r="AS12"><v>80</v></c>' +
      '</row>' +
    '</sheetData></worksheet>', 'utf8'
  ));
  // Consolidated sheet
  entries.set('xl/worksheets/sheet3.xml', Buffer.from(
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>' +
      '<row r="2"><c r="C2" t="inlineStr"><is><t>COSC 111</t></is></c></row>' +
      '<row r="9">' +
        '<c r="D9" t="inlineStr"><is><t>Attendance (10%)</t></is></c>' +
        '<c r="E9" t="inlineStr"><is><t>Class Participation (10%)</t></is></c>' +
        '<c r="F9" t="inlineStr"><is><t>Quizzes / Long Exams (15%)</t></is></c>' +
        '<c r="G9" t="inlineStr"><is><t>Outputs / Portfolio (25%)</t></is></c>' +
        '<c r="H9" t="inlineStr"><is><t>Midterm Exam (20%)</t></is></c>' +
        '<c r="I9" t="inlineStr"><is><t>Final Exam (20%)</t></is></c>' +
        '<c r="L9" t="inlineStr"><is><t>Attendance /Participation (20%)</t></is></c>' +
        '<c r="M9" t="inlineStr"><is><t>Laboratory Reports (50%)</t></is></c>' +
        '<c r="N9" t="inlineStr"><is><t>Practical Exam (30%)</t></is></c>' +
      '</row>' +
      '<row r="10">' +
        '<c r="B10" t="inlineStr"><is><t>DELA CRUZ, JUAN</t></is></c>' +
        '<c r="C10" t="inlineStr"><is><t>202600555</t></is></c>' +
        '<c r="D10"><v>10</v></c><c r="E10"><v>6.5</v></c><c r="F10"><v>13.5</v></c>' +
        '<c r="G10"><v>10.6</v></c><c r="H10"><v>17.67</v></c><c r="I10"><v>2.8</v></c>' +
        '<c r="J10"><v>61.07</v></c><c r="K10"><v>36.64</v></c>' +
        '<c r="L10"><v>20</v></c><c r="M10"><v>49.5</v></c><c r="N10"><v>24.3</v></c>' +
        '<c r="O10"><v>93.8</v></c><c r="P10"><v>37.52</v></c>' +
        '<c r="S10" t="inlineStr"><is><t>Passing</t></is></c>' +
        '<c r="T10"><v>74.16</v></c><c r="V10"><v>2.75</v></c>' +
      '</row>' +
    '</sheetData></worksheet>', 'utf8'
  ));
  return writeZipEntries(entries);
}

function makeSheet(name) {
  const sh = {
    _name: name, _data: [],
    getName: () => name,
    getLastRow: () => sh._data.length,
    getLastColumn: () => sh._data.reduce((m, r) => Math.max(m, r.length), 0),
    getMaxRows: () => 2000, getSheetId: () => 101, getFilter: () => null, getBandings: () => [],
    setFrozenRows: () => {}, setTabColor: () => {}, setColumnWidth: () => {}, setRowHeight: () => {}, setConditionalFormatRules: () => {},
    appendRow: (row) => { sh._data.push(row.slice()); },
    getRange: (r, c, numR, numC) => {
      if (typeof r === 'string') return { setValues: () => {}, setValue: () => {}, setFormula: () => {}, setFontWeight: () => {}, setBackground: () => {}, setFontColor: () => {}, setDataValidation: () => {}, clearContent: () => {}, clearFormat: () => {} };
      const nr = numR || 1, nc = numC || 1;
      return {
        getValues: () => Array.from({ length: nr }, (_, i) => Array.from({ length: nc }, (_, j) => (sh._data[r - 1 + i] && sh._data[r - 1 + i][c - 1 + j] !== undefined) ? sh._data[r - 1 + i][c - 1 + j] : '')),
        setValues: (vals) => { for (let i = 0; i < vals.length; i++) { while (sh._data.length <= r - 1 + i) sh._data.push([]); for (let j = 0; j < vals[i].length; j++) sh._data[r - 1 + i][c - 1 + j] = vals[i][j]; } },
        setValue: (v) => { while (sh._data.length <= r - 1) sh._data.push([]); sh._data[r - 1][c - 1] = v; },
        clearContent: () => {}, setFontWeight: () => {}, setBackground: () => {}, setFontColor: () => {}, setNumberFormat: () => {}, setHorizontalAlignment: () => {}, setVerticalAlignment: () => {}, setWrap: () => {}, setFontSize: () => {}, setBorder: () => {}, setDataValidation: () => {}, setNote: () => {}, merge: () => {}, clearFormat: () => {}, createFilter: () => {}, applyRowBanding: () => ({ setHeaderRowColor: () => {}, setFirstRowColor: () => {}, setSecondRowColor: () => {} })
      };
    }
  };
  return sh;
}

function makeWorkbook() {
  const sheets = {};
  return {
    _sheets: sheets,
    getSheetByName: (n) => sheets[n] || null,
    insertSheet: (n) => { const s = makeSheet(n); sheets[n] = s; return s; },
    getSheets: () => Object.values(sheets),
    setActiveSheet: () => {}, moveActiveSheet: () => {},
    getUrl: () => 'https://docs.google.com/spreadsheets/d/TEST/edit', toast: () => {}
  };
}

function loadGasContext() {
  const props = { HMAC_SECRET: 'test-secret-0123456789' };
  const sandbox = {
    console, Date, Math, JSON, Object, Array, String, Number, Boolean, RegExp, Error, Set, Map, parseInt, parseFloat, isNaN, isFinite,
    Utilities: {
      DigestAlgorithm: { SHA_256: 'SHA_256' }, Charset: { UTF_8: 'UTF_8' },
      computeDigest: (_a, i) => Array.from(crypto.createHash('sha256').update(String(i), 'utf8').digest()),
      computeHmacSha256Signature: (i, k) => Array.from(crypto.createHmac('sha256', String(k)).update(String(i), 'utf8').digest()),
      formatDate: (d) => new Date(d).toISOString().slice(0, 10),
      getUuid: () => crypto.randomUUID(),
      base64EncodeWebSafe: (b) => Buffer.from(b).toString('base64url'),
      base64DecodeWebSafe: (s) => Array.from(Buffer.from(String(s), 'base64url')),
      newBlob: (b) => ({ getBytes: () => b })
    },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => (k in props ? props[k] : null), setProperty: (k, v) => { props[k] = String(v); }, deleteProperty: (k) => { delete props[k]; } }) },
    LockService: { getScriptLock: () => ({ waitLock: () => true, releaseLock: () => {} }) },
    SpreadsheetApp: {
      BandingTheme: { LIGHT_GREY: 'LIGHT_GREY' }, BorderStyle: { SOLID: 'SOLID', SOLID_MEDIUM: 'SOLID_MEDIUM' },
      newDataValidation: () => ({ requireValueInList: () => ({ setAllowInvalid: () => ({ build: () => ({}) }) }) }),
      newConditionalFormatRule: () => ({
        whenTextEqualTo: () => ({ setBackground: () => ({ setFontColor: () => ({ setRanges: () => ({ build: () => ({}) }) }) }) }),
        whenNumberBetween: () => ({ setBackground: () => ({ setFontColor: () => ({ setRanges: () => ({ build: () => ({}) }) }) }) }),
        whenNumberGreaterThan: () => ({ setBackground: () => ({ setFontColor: () => ({ setRanges: () => ({ build: () => ({}) }) }) }) })
      })
    }
  };
  vm.createContext(sandbox);
  for (const f of fs.readdirSync(path.join(ROOT, 'apps_script', 'grades')).filter((x) => /^\d{2}_[A-Za-z0-9_]+\.js$/.test(x)).sort()) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, 'apps_script', 'grades', f), 'utf8'), sandbox, { filename: f });
  }
  return sandbox;
}

(async () => {
  // 1. Browser .xlsx per-item raw score extraction
  const ooxml = loadOoxmlBrowser();
  const buf = buildMultiSheetXlsx();
  const fakeFile = { arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) };
  const parsed = await ooxml.parseGradesXlsx(fakeFile);
  assert.strictEqual(parsed.courseCode, 'COSC 111');
  const g = parsed.gradesByStudent.get('202600555');
  assert.ok(g && g.breakdown, 'Should extract breakdown object');

  const part = g.breakdown.lectureItems.find((x) => x.label === 'Class Participation');
  assert.strictEqual(part.raw, 13);
  assert.strictEqual(part.max, 20);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(part.items)), [
    { label: 'Midterm Participation', score: 10, max: 10 },
    { label: 'Finals Participation', score: 3, max: 10 }
  ]);

  const quiz = g.breakdown.lectureItems.find((x) => x.label === 'Quizzes / Long Exams');
  assert.strictEqual(quiz.raw, 45);
  assert.strictEqual(quiz.max, 50);
  assert.strictEqual(quiz.items.length, 1, 'Unused Quiz #2 (max=0) should be skipped');
  assert.strictEqual(quiz.items[0].label, 'Long Quiz #1');

  const out = g.breakdown.lectureItems.find((x) => x.label === 'Outputs / Portfolio');
  assert.strictEqual(out.raw, 106);
  assert.strictEqual(out.max, 250);
  assert.strictEqual(out.items[0].label, 'Midterm Output #1');
  assert.strictEqual(out.items[1].label, 'Finals Output #1');

  const labRep = g.breakdown.labItems.find((x) => x.label === 'Laboratory Reports');
  assert.strictEqual(labRep.raw, 198);
  assert.strictEqual(labRep.max, 200);
  assert.strictEqual(labRep.items[0].label, 'Midterm Lab Activity #1');
  assert.strictEqual(labRep.items[1].label, 'Finals Lab Activity #1');

  // 2. Backend lookup returns breakdown & updateGrade persists updated breakdown
  const ctx = loadGasContext();
  const wb = makeWorkbook();
  ctx.applyAllSystemUpgrades(wb);
  ctx.handleAdminImportBatch_(wb, {
    students: [{ studentNumber: '202600555', aliasCode: 'ST-TEST5', section: 'CS4-5', status: 'UNCLAIMED' }],
    grades: [{
      studentNumber: '202600555', aliasCode: 'ST-TEST5', section: 'CS4-5', courseCode: 'COSC 111',
      lecture: g.lecture, laboratory: g.laboratory, midterm: g.midterm, finals: g.finals,
      finalGrade: g.finalGrade, transmuted: g.transmuted, remarks: g.remarks, breakdown: g.breakdown
    }]
  });

  const lookup = ctx.handleAdminLookupStudent_(wb, { query: 'ST-TEST5' });
  assert.strictEqual(lookup.ok, true);
  assert.strictEqual(lookup.found, true);
  assert.ok(lookup.grades[0].breakdown, 'adminLookupStudent should return parsed breakdown');
  assert.strictEqual(lookup.grades[0].breakdown.lectureItems[1].items[1].score, 3);

  // Modify Finals Participation 3 -> 4 and save via handleAdminUpdateGrade_
  const updatedBd = JSON.parse(JSON.stringify(lookup.grades[0].breakdown));
  updatedBd.lectureItems[1].items[1].score = 4;
  updatedBd.lectureItems[1].raw = 14;
  updatedBd.lectureItems[1].score = 7;
  const updRes = ctx.handleAdminUpdateGrade_(wb, {
    studentNumber: 'ST-TEST5', courseCode: 'COSC 111',
    lecture: '61.57', laboratory: '93.8', midterm: '17.67', finals: '2.8',
    finalGrade: '74.46', transmuted: '2.75', remarks: 'Passing', breakdown: updatedBd
  });
  assert.strictEqual(updRes.ok, true);
  const lookup2 = ctx.handleAdminLookupStudent_(wb, { query: 'ST-TEST5' });
  assert.strictEqual(lookup2.grades[0].breakdown.lectureItems[1].score, 7, 'Updated breakdown should persist');
  assert.strictEqual(lookup2.grades[0].breakdown.lectureItems[1].items[1].score, 4, 'Updated sub-item score should persist');

  // 3. Frontend HTML & JS contracts
  const html = fs.readFileSync(path.join(ROOT, 'docs', 'grades', 'index.html'), 'utf8');
  const adminJs = fs.readFileSync(path.join(ROOT, 'docs', 'grades', 'js', 'admin.js'), 'utf8');
  const studentJs = fs.readFileSync(path.join(ROOT, 'docs', 'grades', 'js', 'student.js'), 'utf8');
  assert.ok(html.includes('id="admCopyBreakdownBtn"'), 'Copy Breakdown Reply button should exist in index.html');
  assert.ok(html.includes('id="admBreakdownWrap"') && html.includes('id="admBreakdownGrid"'), 'Breakdown Editor container should exist in index.html');
  assert.ok(adminJs.includes('function renderAdminBreakdownEditor(') && adminJs.includes('function recalcTotalsFromBreakdown('), 'Admin breakdown editor functions should exist');
  assert.ok(adminJs.includes('function buildHumanizedBreakdownReply(') && adminJs.includes('function copyBreakdownReply('), 'Copy breakdown reply functions should exist');
  const replyFn = adminJs.slice(adminJs.indexOf('function buildHumanizedBreakdownReply('), adminJs.indexOf('async function copyBreakdownReply('));
  assert.ok(adminJs.includes('function cleanComponentLabel(') && replyFn.includes('    - ') && !replyFn.includes(".join('; ')"), 'Breakdown reply should use clean indented multi-line sub-items instead of semicolon walls of text');
  assert.ok(studentJs.includes('Raw score:') && studentJs.includes('View raw item score') && studentJs.includes('<details'), 'Student portal raw-score tooltips & collapsible item details should exist');

  console.log('PASS: slice22-per-item-breakdown-and-admin-editor.test.js (all v2.8.0 checks passed)');
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
