'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const zlib = require('zlib');

const ROOT = path.resolve(__dirname, '..', '..');

function buildZip(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  function crc32(buf) {
    let crc = 0xffffffff;
    for (let i = 0; i < buf.length; i++) {
      crc ^= buf[i];
      for (let j = 0; j < 8; j++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
    return (crc ^ 0xffffffff) >>> 0;
  }

  for (const [name, content] of Object.entries(entries)) {
    const nameBuf = Buffer.from(name, 'utf8');
    const rawBuf = Buffer.isBuffer(content) ? content : Buffer.from(String(content), 'utf8');
    const compBuf = zlib.deflateRawSync(rawBuf);
    const crc = crc32(rawBuf);

    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(0, 6);
    lh.writeUInt16LE(8, 8);
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(compBuf.length, 18);
    lh.writeUInt32LE(rawBuf.length, 22);
    lh.writeUInt16LE(nameBuf.length, 26);
    lh.writeUInt16LE(0, 28);
    localParts.push(lh, nameBuf, compBuf);

    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(20, 4);
    ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(0, 8);
    ch.writeUInt16LE(8, 10);
    ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(compBuf.length, 20);
    ch.writeUInt32LE(rawBuf.length, 24);
    ch.writeUInt16LE(nameBuf.length, 28);
    ch.writeUInt32LE(offset, 42);
    centralParts.push(ch, nameBuf);

    offset += lh.length + nameBuf.length + compBuf.length;
  }

  const centralBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(Object.keys(entries).length, 8);
  eocd.writeUInt16LE(Object.keys(entries).length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);

  return Buffer.concat([...localParts, centralBuf, eocd]);
}

function buildSyntheticLectureOnlyXlsx({ subjectCode, rows }) {
  const strings = [];
  const strIdx = (s) => {
    const idx = strings.indexOf(s);
    if (idx >= 0) return idx;
    strings.push(s);
    return strings.length - 1;
  };
  const cellStr = (ref, s) => `<c r="${ref}" t="s"><v>${strIdx(s)}</v></c>`;
  const cellNum = (ref, n) => `<c r="${ref}"><v>${n}</v></c>`;

  const lecRowsXml = [
    `<row r="2">${cellStr('A2', 'Subject Code')}${cellStr('C2', subjectCode)}</row>`,
    `<row r="5">${cellStr('A5', 'Lecture (%)')}${cellNum('C5', 1)}</row>`,
    `<row r="7">${cellStr('A7', '#')}${cellStr('B7', 'Student Name')}${cellStr('C7', 'Student Number')}${cellStr('CA7', 'TRANSMUTED GRADE')}</row>`,
    `<row r="9">${cellStr('I9', 'Quiz #1')}${cellStr('AV9', 'Quiz #1')}${cellStr('U9', '1')}${cellStr('BI9', '1')}</row>`,
    `<row r="10">${cellNum('I10', 20)}${cellNum('U10', 100)}${cellNum('AL10', 10)}${cellNum('AN10', 10)}${cellNum('AO10', 20)}${cellNum('AP10', 0.1)}${cellNum('AQ10', 10)}${cellNum('AR10', 10)}${cellNum('AS10', 20)}${cellNum('AT10', 0.1)}${cellNum('AV10', 20)}${cellNum('BF10', 40)}${cellNum('BG10', 0.15)}${cellNum('BI10', 100)}${cellNum('BS10', 200)}${cellNum('BT10', 0.25)}${cellNum('BU10', 100)}${cellNum('BV10', 0.2)}${cellNum('BW10', 100)}${cellNum('BX10', 0.2)}</row>`
  ];

  const gsRowsXml = [
    `<row r="11">${cellStr('A11', 'Subject:')}${cellStr('B11', subjectCode)}</row>`,
    `<row r="17">${cellStr('A17', 'Name')}${cellStr('B17', 'Student Number')}${cellStr('C17', 'Grade')}${cellStr('D17', 'Credit')}${cellStr('E17', 'Remarks')}</row>`
  ];

  rows.forEach((r, idx) => {
    const lr = 11 + idx;
    const gr = 18 + idx;
    lecRowsXml.push(
      `<row r="${lr}">` +
        cellNum(`A${lr}`, idx + 1) +
        cellStr(`B${lr}`, r.name) +
        cellStr(`C${lr}`, r.sn) +
        cellNum(`I${lr}`, r.q1) +
        cellNum(`U${lr}`, r.o1) +
        cellNum(`AL${lr}`, 10) +
        cellNum(`AN${lr}`, 10) +
        cellNum(`AO${lr}`, 20) +
        cellNum(`AP${lr}`, 10) +
        cellNum(`AQ${lr}`, 10) +
        cellNum(`AR${lr}`, 10) +
        cellNum(`AS${lr}`, 20) +
        cellNum(`AT${lr}`, 10) +
        cellNum(`AV${lr}`, r.q2) +
        cellNum(`BG${lr}`, 13.5) +
        cellNum(`BI${lr}`, r.o2) +
        cellNum(`BT${lr}`, 22.5) +
        cellNum(`BU${lr}`, r.midRaw) +
        cellNum(`BV${lr}`, r.midW) +
        cellNum(`BW${lr}`, r.finRaw) +
        cellNum(`BX${lr}`, r.finW) +
        cellNum(`BY${lr}`, r.avg) +
        (typeof r.lecTrans === 'number' ? cellNum(`CA${lr}`, r.lecTrans) : cellStr(`CA${lr}`, r.lecTrans)) +
      `</row>`
    );

    gsRowsXml.push(
      `<row r="${gr}">` +
        cellStr(`A${gr}`, r.name) +
        cellStr(`B${gr}`, r.sn) +
        (typeof r.grade === 'number' ? cellNum(`C${gr}`, r.grade) : cellStr(`C${gr}`, r.grade)) +
        cellNum(`D${gr}`, 3) +
        cellStr(`E${gr}`, r.remarks) +
      `</row>`
    );
  });

  const wbXml = `<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Notes" sheetId="1" r:id="rId1"/><sheet name="Lecture" sheetId="2" r:id="rId2"/><sheet name="Grading Sheet" sheetId="3" r:id="rId3"/><sheet name="Transmutation Table" sheetId="4" r:id="rId4"/></sheets></workbook>`;
  const relsXml = `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Target="worksheets/sheet2.xml"/><Relationship Id="rId3" Target="worksheets/sheet3.xml"/><Relationship Id="rId4" Target="worksheets/sheet4.xml"/></Relationships>`;
  const ssXml = `<?xml version="1.0" encoding="UTF-8"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${strings.map((s) => `<si><t>${s}</t></si>`).join('')}</sst>`;

  return buildZip({
    'xl/workbook.xml': wbXml,
    'xl/_rels/workbook.xml.rels': relsXml,
    'xl/sharedStrings.xml': ssXml,
    'xl/worksheets/sheet1.xml': '<worksheet><sheetData/></worksheet>',
    'xl/worksheets/sheet2.xml': `<worksheet><sheetData>${lecRowsXml.join('')}</sheetData></worksheet>`,
    'xl/worksheets/sheet3.xml': `<worksheet><sheetData>${gsRowsXml.join('')}</sheetData></worksheet>`,
    'xl/worksheets/sheet4.xml': '<worksheet><sheetData><row r="1"><c r="A1"><v>0</v></c></row></sheetData></worksheet>'
  });
}

(async () => {
  // 1. Load Browser OoxmlBrowser parser
  const ooxmlSrc = fs.readFileSync(path.join(ROOT, 'docs', 'grades', 'ooxml-browser.js'), 'utf8');
  const ooxmlCtx = {
    window: {},
    Uint8Array, ArrayBuffer, DataView, TextDecoder, TextEncoder, Map, Set, Date,
    Math, Number, String, Array, Object, RegExp, Error, console, Promise,
    DecompressionStream, CompressionStream, Response, ReadableStream, Blob
  };
  ooxmlCtx.self = ooxmlCtx.window;
  vm.runInNewContext(ooxmlSrc, ooxmlCtx);
  const Ooxml = ooxmlCtx.window.OoxmlBrowser;

  // 2. Test Lecture-only workbook with S / US non-numeric grades
  const susZip = buildSyntheticLectureOnlyXlsx({
    subjectCode: 'CVSU 101',
    rows: [
      { name: 'DELA CRUZ, JUAN A.', sn: '202600101', q1: 18, q2: 18, o1: 90, o2: 90, midRaw: 90, midW: 18, finRaw: 95, finW: 19, avg: 93.0, lecTrans: 1.5, grade: 'S', remarks: 'Satisfactory' },
      { name: 'REYES, MARIA B.', sn: '202600102', q1: 8, q2: 8, o1: 40, o2: 40, midRaw: 40, midW: 8, finRaw: 45, finW: 9, avg: 48.5, lecTrans: 5, grade: 'US', remarks: 'Unsatisfactory' }
    ]
  });
  const susRes = await Ooxml.parseGradesXlsx({
    name: 'IT1-1_CVSU101.xlsx',
    arrayBuffer: async () => susZip.buffer.slice(susZip.byteOffset, susZip.byteOffset + susZip.byteLength)
  });
  assert.strictEqual(susRes.courseCode, 'CVSU 101', 'Must extract courseCode from Grading Sheet B11 / Lecture C2');
  assert.strictEqual(susRes.gradesByStudent.size, 2, 'Must parse both Lecture-only S/US students');
  const st1 = susRes.gradesByStudent.get('202600101');
  assert.strictEqual(st1.transmuted, 'S', 'Must preserve non-numeric S Final Grade');
  assert.strictEqual(st1.remarks, 'Satisfactory', 'Must preserve Satisfactory remarks');
  assert.strictEqual(st1.finalGrade, '93', 'Must enrich Lecture Average (%) from Lecture BY');
  assert.strictEqual(st1.laboratory, '', 'Lecture-only course must have blank laboratory');
  assert.ok(st1.breakdown && st1.breakdown.lectureWeight === 100 && st1.breakdown.labWeight === 0, 'Must set lectureWeight=100, labWeight=0');
  assert.ok(st1.breakdown.lectureItems.length >= 4, 'Must populate Lecture breakdown items');
  const st2 = susRes.gradesByStudent.get('202600102');
  assert.strictEqual(st2.transmuted, 'US', 'Must preserve non-numeric US Final Grade');
  assert.strictEqual(st2.remarks, 'Unsatisfactory');

  // 3. Test Lecture-only workbook with NUMERIC grades (1.00 - 5.00) + INC
  const numZip = buildSyntheticLectureOnlyXlsx({
    subjectCode: 'INSY 50',
    rows: [
      { name: 'SANTOS, PEDRO C.', sn: '202600201', q1: 19, q2: 19, o1: 95, o2: 95, midRaw: 96, midW: 19.2, finRaw: 94, finW: 18.8, avg: 95.28, lecTrans: 1.25, grade: 1.25, remarks: 'Passed' },
      { name: 'GARCIA, ANA D.', sn: '202600202', q1: 10, q2: 10, o1: 60, o2: 60, midRaw: 55, midW: 11, finRaw: 50, finW: 10, avg: 62.5, lecTrans: 4, grade: 4, remarks: 'Conditional' },
      { name: 'LOPEZ, LUIS E.', sn: '202600203', q1: 15, q2: 0, o1: 80, o2: 0, midRaw: 80, midW: 16, finRaw: 0, finW: 0, avg: 52.0, lecTrans: 4, grade: 'INC', remarks: 'Incomplete' }
    ]
  });
  const numRes = await Ooxml.parseGradesXlsx({
    name: 'BSCS2-5_INSY50.xlsx',
    arrayBuffer: async () => numZip.buffer.slice(numZip.byteOffset, numZip.byteOffset + numZip.byteLength)
  });
  assert.strictEqual(numRes.courseCode, 'INSY 50');
  assert.strictEqual(numRes.gradesByStudent.size, 3, 'Must parse all 3 numeric/INC Lecture-only students');
  assert.strictEqual(numRes.gradesByStudent.get('202600201').transmuted, '1.25', 'Numeric 1.25 formatted to 2 decimals');
  assert.strictEqual(numRes.gradesByStudent.get('202600202').transmuted, '4.00', 'Numeric 4 formatted to 4.00');
  assert.strictEqual(numRes.gradesByStudent.get('202600202').remarks, 'Conditional');
  assert.strictEqual(numRes.gradesByStudent.get('202600203').transmuted, 'INC', 'Non-numeric INC preserved in numeric Lecture-only sheet');

  // 4. Backend 02_DataSanitizer.js parity: gradeBucket_ & isPassingGrade_
  const sanCtx = { console, Date, Math, Object, Array, String, Number, RegExp, JSON };
  vm.createContext(sanCtx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'apps_script', 'grades', '00_Config.js'), 'utf8'), sanCtx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'apps_script', 'grades', '01_Settings.js'), 'utf8'), sanCtx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'apps_script', 'grades', '02_DataSanitizer.js'), 'utf8'), sanCtx);

  assert.strictEqual(sanCtx.gradeBucket_('S'), 'S', 'gradeBucket_ must bucket S as S');
  assert.strictEqual(sanCtx.gradeBucket_('US'), 'US', 'gradeBucket_ must bucket US as US');
  assert.strictEqual(sanCtx.gradeBucket_('1.25'), '1.00–1.50');
  assert.strictEqual(sanCtx.isPassingNumericGrade_('S'), true, 'S must count as passing');
  assert.strictEqual(sanCtx.isPassingNumericGrade_('US'), false, 'US must NOT count as passing');
  assert.strictEqual(sanCtx.isPassingNumericGrade_('1.25'), true);
  assert.strictEqual(sanCtx.isPassingNumericGrade_('4.00'), false);

  // 5. Overview Dashboard formulas in 03_SetupAndUpgrades.js
  const setupSrc = fs.readFileSync(path.join(ROOT, 'apps_script', 'grades', '03_SetupAndUpgrades.js'), 'utf8');
  assert.ok(setupSrc.includes('COUNTIFS(\'Grade Records\'!$J$2:$J$3000,\\"S\\")'), 'Passed Students formula must include S');
  assert.ok(setupSrc.includes('\\"US\\"'), 'At-Risk formula must include US');

  // 6. Frontend docs/js/api.js badge & distribution parity
  const apiSrc = fs.readFileSync(path.join(ROOT, 'docs', 'grades', 'js', 'api.js'), 'utf8');
  const apiCtx = {
    window: { location: { search: '' }, sessionStorage: {}, localStorage: {} },
    URLSearchParams, Object, Array, String, Number, Math, Date, RegExp, JSON, console, encodeURIComponent
  };
  apiCtx.self = apiCtx.window;
  vm.runInNewContext(apiSrc, apiCtx);
  const PortalApi = apiCtx.window.PortalApi;
  assert.strictEqual(PortalApi.gradeBadgeClass('Satisfactory', 'S'), 'badge-success badge-soft', 'S/Satisfactory must render green badge');
  assert.strictEqual(PortalApi.gradeBadgeClass('Unsatisfactory', 'US'), 'badge-error badge-soft', 'US/Unsatisfactory must render red badge');
  assert.strictEqual(PortalApi.gradeBadgeClass('Conditional', '4.00'), 'badge-error badge-soft');
  assert.strictEqual(PortalApi.gradeBadgeClass('Lacks Requirements', 'INC'), 'badge-warning badge-soft', 'INC / Lacks Requirements must render warning badge');

  // 7. Consolidated + Grading Sheet INC / DRP / UW override parity (browser & CLI)
  const consXml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>',
    '<row r="1"><c r="B1" t="inlineStr"><is><t>COSC 111</t></is></c></row>',
    '<row r="10">',
    '<c r="B10" t="inlineStr"><is><t>REYES, ANA</t></is></c>',
    '<c r="C10"><v>202309001</v></c>',
    '<c r="J10"><v>68.5</v></c><c r="O10"><v>69.0</v></c><c r="T10"><v>68.7</v></c>',
    '<c r="V10"><v>4.00</v></c><c r="S10" t="inlineStr"><is><t>Conditional</t></is></c>',
    '</row>',
    '<row r="11">',
    '<c r="B11" t="inlineStr"><is><t>CRUZ, BEN</t></is></c>',
    '<c r="C11"><v>202309002</v></c>',
    '<c r="J11"><v>88.0</v></c><c r="O11"><v>90.0</v></c><c r="T11"><v>88.8</v></c>',
    '<c r="V11"><v>1.75</v></c><c r="S11" t="inlineStr"><is><t>Passing</t></is></c>',
    '</row>',
    '</sheetData></worksheet>'
  ].join('');
  const gsOvXml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>',
    '<row r="17"><c r="B17" t="inlineStr"><is><t>Student Number</t></is></c></row>',
    '<row r="18"><c r="B18"><v>202309001</v></c><c r="C18" t="inlineStr"><is><t>INC</t></is></c><c r="E18" t="inlineStr"><is><t>Lacks Requirements</t></is></c></row>',
    '<row r="19"><c r="B19"><v>202309002</v></c><c r="C19"><v>1.75</v></c><c r="E19" t="inlineStr"><is><t>Passed</t></is></c></row>',
    '</sheetData></worksheet>'
  ].join('');
  const consWbBuf = buildZip({
    'xl/workbook.xml': '<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Consolidated" sheetId="1" r:id="rId1"/><sheet name="Grading Sheet" sheetId="2" r:id="rId2"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels': '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Target="worksheets/sheet2.xml"/></Relationships>',
    'xl/worksheets/sheet1.xml': consXml,
    'xl/worksheets/sheet2.xml': gsOvXml
  });
  const consRes = await Ooxml.parseGradesXlsx({ arrayBuffer: async () => consWbBuf.buffer.slice(consWbBuf.byteOffset, consWbBuf.byteOffset + consWbBuf.byteLength) });
  assert.strictEqual(consRes.gradesByStudent.get('202309001').transmuted, 'INC', 'Grading Sheet INC must override Consolidated 4.00');
  assert.strictEqual(consRes.gradesByStudent.get('202309001').remarks, 'Lacks Requirements', 'Grading Sheet Remarks must override Consolidated Remarks');
  assert.strictEqual(consRes.gradesByStudent.get('202309002').transmuted, '1.75', 'Non-INC numeric student must remain 1.75');

  const cliSrc = fs.readFileSync(path.join(ROOT, 'scripts', 'grades', 'import-school-files.js'), 'utf8');
  assert.ok(cliSrc.includes("ovGrade === 'INC' || ovGrade === 'DRP' || ovGrade === 'UW'"), 'CLI importer must include Grading Sheet INC/DRP/UW override');

  console.log('PASS: tests/slice32-lecture-only-and-non-numeric-grades.test.js (all Lecture-only numeric & S/US checks passed)');
})();
