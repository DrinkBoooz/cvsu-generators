'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { writeZipEntries } = require('../../scripts/grades/docx-ooxml-lib');
const { extractGradesFromXlsx } = require('../../scripts/grades/import-school-files');

const ROOT = path.resolve(__dirname, '..', '..');

function loadOoxmlBrowser() {
  const code = fs.readFileSync(path.join(ROOT, 'docs', 'grades', 'ooxml-browser.js'), 'utf8');
  const win = {};
  const sandbox = {
    window: win,
    Uint8Array,
    Uint32Array,
    DataView,
    ArrayBuffer,
    TextDecoder,
    TextEncoder,
    CompressionStream,
    DecompressionStream,
    Response,
    Promise,
    Map,
    Set,
    RegExp,
    Math,
    Date,
    String,
    Number,
    Array,
    Boolean,
    Object,
    Error,
    parseInt,
    parseFloat,
    isNaN,
    crypto: require('crypto').webcrypto,
    atob: (b64) => Buffer.from(b64, 'base64').toString('binary')
  };
  vm.runInNewContext(code, sandbox, { filename: 'ooxml-browser.js' });
  return win.OoxmlBrowser;
}

function buildSyntheticConsolidatedXlsx() {
  const entries = new Map();
  entries.set(
    'xl/workbook.xml',
    Buffer.from(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ' +
        'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
        '<sheets><sheet name="Consolidated" sheetId="1" r:id="rId1"/></sheets></workbook>',
      'utf8'
    )
  );
  entries.set(
    'xl/_rels/workbook.xml.rels',
    Buffer.from(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>' +
        '</Relationships>',
      'utf8'
    )
  );
  const sharedStrings = [
    'COSC 111',
    'SYNTHETIC, STUDENT',
    '202600001',
    'Attendance (10%)',
    'Class Participation (10%)',
    'Quizzes / Long Exams (15%)',
    'Outputs / Portfolio (25%)',
    'Midterm Exam (20%)',
    'Final Exam (20%)',
    'Attendance /Participation (20%)',
    'Laboratory Reports (50%)',
    'Practical Exam (30%)',
    'Passing'
  ];
  entries.set(
    'xl/sharedStrings.xml',
    Buffer.from(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
        sharedStrings.map((s) => `<si><t>${s}</t></si>`).join('') +
        '</sst>',
      'utf8'
    )
  );
  // Row 3: Course code (C3 = COSC 111)
  // Row 9: Component headers (D..I, L..N)
  // Row 10: Synthetic student 202600001 matching the exact CvSU Consolidated layout:
  //   D=10, E=10, F=14.1, G=24.4, H=17.7 (Midterm), I=18.8 (Finals), J=94.97 (Lec Total), K=56.98
  //   L=20, M=49.6, N=28.8, O=98.45 (Lab Total), P=39.38
  //   S=Passing (Remarks), T=96.36 (Weighted Average %), V=1.25 (Final Grade), X=98.1 (scratch), Y=1 (scratch)
  const sheetXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>' +
    '<row r="3"><c r="C3" t="s"><v>0</v></c></row>' +
    '<row r="9">' +
      '<c r="D9" t="s"><v>3</v></c><c r="E9" t="s"><v>4</v></c><c r="F9" t="s"><v>5</v></c>' +
      '<c r="G9" t="s"><v>6</v></c><c r="H9" t="s"><v>7</v></c><c r="I9" t="s"><v>8</v></c>' +
      '<c r="L9" t="s"><v>9</v></c><c r="M9" t="s"><v>10</v></c><c r="N9" t="s"><v>11</v></c>' +
    '</row>' +
    '<row r="10">' +
      '<c r="B10" t="s"><v>1</v></c><c r="C10" t="s"><v>2</v></c>' +
      '<c r="D10"><v>10</v></c><c r="E10"><v>10</v></c><c r="F10"><v>14.1</v></c>' +
      '<c r="G10"><v>24.4</v></c><c r="H10"><v>17.7</v></c><c r="I10"><v>18.8</v></c>' +
      '<c r="J10"><v>94.97</v></c><c r="K10"><v>56.98</v></c>' +
      '<c r="L10"><v>20</v></c><c r="M10"><v>49.6</v></c><c r="N10"><v>28.8</v></c>' +
      '<c r="O10"><v>98.45</v></c><c r="P10"><v>39.38</v></c>' +
      '<c r="S10" t="s"><v>12</v></c><c r="T10"><v>96.36</v></c>' +
      '<c r="V10"><v>1.25</v></c><c r="X10"><v>98.1</v></c><c r="Y10"><v>1</v></c>' +
    '</row>' +
    '</sheetData></worksheet>';
  entries.set('xl/worksheets/sheet1.xml', Buffer.from(sheetXml, 'utf8'));
  return writeZipEntries(entries);
}

async function run() {
  const xlsxBuf = buildSyntheticConsolidatedXlsx();

  // 1. Browser parser maps H/I/J/O/T/V/S accurately and ignores scratch Col Y
  const Ooxml = loadOoxmlBrowser();
  const fakeFile = {
    name: 'CS4-2_GRADING_SHEET.xlsx',
    arrayBuffer: async () => xlsxBuf.buffer.slice(xlsxBuf.byteOffset, xlsxBuf.byteOffset + xlsxBuf.byteLength)
  };
  const bRes = await Ooxml.parseGradesXlsx(fakeFile);
  assert.strictEqual(bRes.courseCode, 'COSC 111');
  const bg = bRes.gradesByStudent.get('202600001');
  assert(bg, 'Browser parser must find synthetic student');
  assert.strictEqual(bg.lecture, '94.97');
  assert.strictEqual(bg.laboratory, '98.45');
  assert.strictEqual(bg.midterm, '17.7', 'Midterm must come from Col H, not Col T');
  assert.strictEqual(bg.finals, '18.8', 'Finals must come from Col I');
  assert.strictEqual(bg.finalGrade, '96.36', 'Average (%) must come from Col T, not Col V');
  assert.strictEqual(bg.transmuted, '1.25', 'Final Grade must come from Col V, not scratch Col Y');
  assert.strictEqual(bg.remarks, 'Passing');

  // 2. CLI parser matches browser parser identically
  const tmpFile = path.join(os.tmpdir(), 'cvsu-consolidated-test-' + Date.now() + '.xlsx');
  fs.writeFileSync(tmpFile, xlsxBuf);
  try {
    const cRes = extractGradesFromXlsx(tmpFile);
    const cg = cRes.gradesByStudent.get('202600001');
    assert.strictEqual(cg.midterm, '17.7');
    assert.strictEqual(cg.finals, '18.8');
    assert.strictEqual(cg.finalGrade, '96.36');
    assert.strictEqual(cg.transmuted, '1.25');
    assert.strictEqual(cg.remarks, 'Passing');
  } finally {
    fs.rmSync(tmpFile, { force: true });
  }

  // 3. Overview Dashboard formulas match numeric CvSU grades (1.00-3.00 Passing, >3/INC/DRP/UW At-Risk),
  //    validate adminEmail format in Pre-Flight Readiness, and widen Col D & F
  const setupSrc = fs.readFileSync(path.join(ROOT, 'apps_script', 'grades', '03_SetupAndUpgrades.js'), 'utf8');
  assert(/COUNTIFS\('Grade Records'!\$J\$2:\$J\$3000,\\":?>=1\\",?'Grade Records'!\$J\$2:\$J\$3000,\\"<=3\\"\)|COUNTIFS\('Grade Records'!\$J\$2:\$J\$3000,\\"\\>=1\\"|COUNTIFS\('Grade Records'!\$J\$2:\$J\$3000,\\"<=3\\"/.test(setupSrc) || setupSrc.includes('">=1",\'Grade Records\'!$J$2:$J$3000,"<=3"'), 'Overview Dashboard must count Passed Students from numeric Final Grade 1.00-3.00');
  assert(setupSrc.includes('\\">3\\"') && setupSrc.includes('At-Risk (4.0/5.0/INC/DRP'), 'Overview Dashboard At-Risk must count grades > 3.00 (4.00/5.00) plus INC/DRP/UW/US');
  assert(/hasValidAdminEmail/.test(setupSrc) && /hasInvalidAdminEmail/.test(setupSrc), 'Overview Dashboard Pre-Flight Readiness must flag invalid adminEmail format');
  assert(/widths:\s*\[235,\s*130,\s*145,\s*105,\s*195,\s*145,\s*290\]/.test(setupSrc), 'Overview Dashboard Col D & F must be widened to avoid header clipping');

  // 4. Student Performance Summary normalizes weighted breakdown bars by maxPoints
  const stuSrc = fs.readFileSync(path.join(ROOT, 'docs', 'grades', 'js', 'student.js'), 'utf8');
  assert(/maxPoints:\s*maxPts/.test(stuSrc), 'student.js must track maxPoints for weighted lecture/lab items');
  assert(/lostPts/.test(stuSrc), 'student.js must compute Largest Point Gap from lostPts (maxPoints - score)');

  // 5. Settings webAppUrl & /exec extraction for multi-instructor Shareable Portal Links
  const setSrc = fs.readFileSync(path.join(ROOT, 'apps_script', 'grades', '01_Settings.js'), 'utf8');
  assert(/webAppUrl:\s*''/.test(setSrc), '01_Settings.js must declare webAppUrl setting');
  const extCtx = {};
  vm.runInNewContext(setupSrc.match(/function extractDeploymentId_[\s\S]*?\n\}/)[0], extCtx);
  assert.strictEqual(
    extCtx.extractDeploymentId_('https://script.google.com/macros/s/AKfycbyuyadzDD7nBlKZDlDmvFMUzGVFn6hhkRMZ0ycSmeKkNRzUaL5g4r-Sr7uC2KwzmtPmZg/exec'),
    'AKfycbyuyadzDD7nBlKZDlDmvFMUzGVFn6hhkRMZ0ycSmeKkNRzUaL5g4r-Sr7uC2KwzmtPmZg'
  );
  assert.strictEqual(
    extCtx.extractDeploymentId_('AKfycbyuyadzDD7nBlKZDlDmvFMUzGVFn6hhkRMZ0ycSmeKkNRzUaL5g4r-Sr7uC2KwzmtPmZg'),
    'AKfycbyuyadzDD7nBlKZDlDmvFMUzGVFn6hhkRMZ0ycSmeKkNRzUaL5g4r-Sr7uC2KwzmtPmZg'
  );

  console.log('Slice 20 (xlsx Consolidated column mapping, weighted bars, Passing formula & webAppUrl /exec links) tests PASSED.');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
