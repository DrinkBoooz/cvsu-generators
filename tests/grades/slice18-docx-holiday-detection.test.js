'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { writeZipEntries, stampSignaturesIntoDocxBuffer } = require('../../scripts/grades/docx-ooxml-lib');
const { extractAttendanceScheduleForSection } = require('../../scripts/grades/import-school-files');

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

function buildSyntheticAttendanceDocxBuffer(docXml) {
  const entries = new Map();
  entries.set(
    '[Content_Types].xml',
    Buffer.from(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/>' +
        '</Types>',
      'utf8'
    )
  );
  entries.set(
    'word/_rels/document.xml.rels',
    Buffer.from(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>',
      'utf8'
    )
  );
  entries.set('word/document.xml', Buffer.from(docXml, 'utf8'));
  return writeZipEntries(entries);
}

function makeAttendanceXml() {
  // Table 0: metadata header table (dummy)
  // Table 1: Attendance grid
  // Columns:
  //   0: No., 1: Student Number, 2: Name
  //   3: Day 10 (Normal active column)
  //   4: Day 17 (Vertically merged column with custom event label "Cavite Day")
  //   5: Day 24 (Unmerged column with explicit text "NO CLASS - TYPHOON")
  //   6: Day 28 (Column-wide shaded fill D9D9D9, no text)
  //   7: Day 31 (Empty cells, but PH_HOLIDAYS fallback: August 31 = National Heroes Day)
  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
    '<w:body>' +
    '<w:tbl><w:tr><w:tc><w:p><w:r><w:t>ATTENDANCE HEADER</w:t></w:r></w:p></w:tc></w:tr></w:tbl>' +
    '<w:tbl>' +
    // Row 0: Week headers
    '<w:tr>' +
    '<w:tc><w:p><w:r><w:t>NO.</w:t></w:r></w:p></w:tc>' +
    '<w:tc><w:p><w:r><w:t>STUDENT NUMBER</w:t></w:r></w:p></w:tc>' +
    '<w:tc><w:p><w:r><w:t>NAME</w:t></w:r></w:p></w:tc>' +
    '<w:tc><w:p><w:r><w:t>WEEK 1</w:t></w:r></w:p></w:tc>' +
    '<w:tc><w:p><w:r><w:t>WEEK 2</w:t></w:r></w:p></w:tc>' +
    '<w:tc><w:p><w:r><w:t>WEEK 3</w:t></w:r></w:p></w:tc>' +
    '<w:tc><w:p><w:r><w:t>WEEK 4</w:t></w:r></w:p></w:tc>' +
    '<w:tc><w:p><w:r><w:t>WEEK 5</w:t></w:r></w:p></w:tc>' +
    '</w:tr>' +
    // Row 1: Day numbers
    '<w:tr>' +
    '<w:tc><w:p/></w:tc><w:tc><w:p/></w:tc><w:tc><w:p/></w:tc>' +
    '<w:tc><w:p><w:r><w:t>10</w:t></w:r></w:p></w:tc>' +
    '<w:tc><w:p><w:r><w:t>17</w:t></w:r></w:p></w:tc>' +
    '<w:tc><w:p><w:r><w:t>24</w:t></w:r></w:p></w:tc>' +
    '<w:tc><w:p><w:r><w:t>28</w:t></w:r></w:p></w:tc>' +
    '<w:tc><w:p><w:r><w:t>31</w:t></w:r></w:p></w:tc>' +
    '</w:tr>' +
    // Row 2: Synthetic Student 1
    '<w:tr>' +
    '<w:tc><w:p><w:r><w:t>1</w:t></w:r></w:p></w:tc>' +
    '<w:tc><w:p><w:r><w:t>202600001</w:t></w:r></w:p></w:tc>' +
    '<w:tc><w:p><w:r><w:t>SYNTHETIC, ALPHA</w:t></w:r></w:p></w:tc>' +
    '<w:tc><w:p/></w:tc>' +
    '<w:tc><w:tcPr><w:vMerge w:val="restart"/></w:tcPr><w:p><w:r><w:t>Cavite Day</w:t></w:r></w:p></w:tc>' +
    '<w:tc><w:p><w:r><w:t>NO CLASS - TYPHOON</w:t></w:r></w:p></w:tc>' +
    '<w:tc><w:tcPr><w:shd w:val="clear" w:color="auto" w:fill="D9D9D9"/></w:tcPr><w:p/></w:tc>' +
    '<w:tc><w:p/></w:tc>' +
    '</w:tr>' +
    // Row 3: Synthetic Student 2
    '<w:tr>' +
    '<w:tc><w:p><w:r><w:t>2</w:t></w:r></w:p></w:tc>' +
    '<w:tc><w:p><w:r><w:t>202600002</w:t></w:r></w:p></w:tc>' +
    '<w:tc><w:p><w:r><w:t>SYNTHETIC, BETA</w:t></w:r></w:p></w:tc>' +
    '<w:tc><w:p/></w:tc>' +
    '<w:tc><w:tcPr><w:vMerge/></w:tcPr><w:p/></w:tc>' +
    '<w:tc><w:p><w:r><w:t>NO CLASS - TYPHOON</w:t></w:r></w:p></w:tc>' +
    '<w:tc><w:tcPr><w:shd w:val="clear" w:color="auto" w:fill="D9D9D9"/></w:tcPr><w:p/></w:tc>' +
    '<w:tc><w:p/></w:tc>' +
    '</w:tr>' +
    '</w:tbl>' +
    '</w:body></w:document>'
  );
}

async function run() {
  const Ooxml = loadOoxmlBrowser();
  assert(typeof Ooxml.parseAttendanceDocx === 'function', 'parseAttendanceDocx should be exported');
  assert(typeof Ooxml.detectDocxColumnHoliday === 'function', 'detectDocxColumnHoliday should be exported');

  const docxBuf = buildSyntheticAttendanceDocxBuffer(makeAttendanceXml());
  const fakeFile = {
    name: 'SEC1_ATTENDANCE_Mon_August.docx',
    arrayBuffer: async () => docxBuf.buffer.slice(docxBuf.byteOffset, docxBuf.byteOffset + docxBuf.byteLength)
  };

  // 1. Browser parser detects all 4 holiday/no-class modes while keeping active column ACTIVE
  const rows = await Ooxml.parseAttendanceDocx('SEC1', 'August', fakeFile);
  assert.strictEqual(rows.length, 5, 'Should parse all 5 date columns');

  const byCol = new Map(rows.map((r) => [r.colIndex, r]));
  assert.strictEqual(byCol.get(3).status, 'ACTIVE', 'Normal empty column (Aug 10) must stay ACTIVE');
  assert.strictEqual(byCol.get(3).reason, '', 'Normal active column must have empty reason');

  assert.strictEqual(byCol.get(4).status, 'NO CLASS', 'Vertically merged column (Aug 17) must be NO CLASS');
  assert.strictEqual(byCol.get(4).reason, 'Cavite Day', 'Vertically merged column should preserve custom text reason');

  assert.strictEqual(byCol.get(5).status, 'NO CLASS', 'Explicit holiday text column (Aug 24) must be NO CLASS');
  assert.strictEqual(byCol.get(5).reason, 'NO CLASS - TYPHOON', 'Text column should preserve holiday reason');

  assert.strictEqual(byCol.get(6).status, 'NO CLASS', 'Column-wide shaded column (Aug 28) must be NO CLASS');
  assert(/shaded/i.test(byCol.get(6).reason), 'Shaded column should report shaded reason');

  assert.strictEqual(byCol.get(7).status, 'NO CLASS', 'PH_HOLIDAYS fallback (Aug 31) must still work');
  assert.strictEqual(byCol.get(7).reason, 'National Heroes Day');

  // 2. Browser stampDocx refuses to stamp into merged (top + continuation) or holiday-text cells,
  //    while stamping cleanly into the active cell (col 3)
  const fakePng = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const arrBuf = docxBuf.buffer.slice(docxBuf.byteOffset, docxBuf.byteOffset + docxBuf.byteLength);
  const stampRes = await Ooxml.stampDocx(arrBuf, [
    { approvalId: 'APR-ACTIVE', studentNumber: '202600001', cellKey: 'Aug 10 (C3)', pngBytes: fakePng },
    { approvalId: 'APR-MERGE-TOP', studentNumber: '202600001', cellKey: 'Aug 17 (C4)', pngBytes: fakePng },
    { approvalId: 'APR-MERGE-CONT', studentNumber: '202600002', cellKey: 'Aug 17 (C4)', pngBytes: fakePng },
    { approvalId: 'APR-HOLIDAY-TXT', studentNumber: '202600001', cellKey: 'Aug 24 (C5)', pngBytes: fakePng }
  ]);
  assert.strictEqual(stampRes.stampedCount, 1, 'Only active cell (C3) should be stamped');
  assert.deepStrictEqual(Array.from(stampRes.stampedApprovalIds), ['APR-ACTIVE']);
  assert.strictEqual(stampRes.skippedHolidayApprovalIds.length, 3, 'Merged top, merged continuation, and holiday-text cells must all be skipped');
  assert(stampRes.skippedHolidayApprovalIds.includes('APR-MERGE-TOP'));
  assert(stampRes.skippedHolidayApprovalIds.includes('APR-MERGE-CONT'));
  assert(stampRes.skippedHolidayApprovalIds.includes('APR-HOLIDAY-TXT'));

  // 3. Node CLI stamper (scripts/docx-ooxml-lib.js) enforces the same guard
  const cliRes = stampSignaturesIntoDocxBuffer(docxBuf, [
    { studentNumber: '202600001', cellKey: 'Aug 10 (C3)', pngBuffer: Buffer.from(fakePng) },
    { studentNumber: '202600001', cellKey: 'Aug 17 (C4)', pngBuffer: Buffer.from(fakePng) },
    { studentNumber: '202600002', cellKey: 'Aug 17 (C4)', pngBuffer: Buffer.from(fakePng) },
    { studentNumber: '202600001', cellKey: 'Aug 24 (C5)', pngBuffer: Buffer.from(fakePng) }
  ]);
  assert.strictEqual(cliRes.stampedCount, 1, 'CLI stamper should stamp only active cell');
  assert.strictEqual(cliRes.skipped, 3, 'CLI stamper should skip merged and holiday cells');

  // 4. Node CLI importer (scripts/import-school-files.js) matches browser holiday detection
  const tmpDir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'cvsu-att-test-'));
  try {
    fs.writeFileSync(path.join(tmpDir, 'SEC1_ATTENDANCE_Mon_August.docx'), docxBuf);
    const cliRows = extractAttendanceScheduleForSection('SEC1', tmpDir);
    assert.strictEqual(cliRows.length, 5);
    assert.strictEqual(cliRows[0][6], 'ACTIVE');
    assert.strictEqual(cliRows[1][6], 'NO CLASS');
    assert.strictEqual(cliRows[1][7], 'Cavite Day');
    assert.strictEqual(cliRows[2][6], 'NO CLASS');
    assert.strictEqual(cliRows[2][7], 'NO CLASS - TYPHOON');
    assert.strictEqual(cliRows[3][6], 'NO CLASS');
    assert.strictEqual(cliRows[4][6], 'NO CLASS');
    assert.strictEqual(cliRows[4][7], 'National Heroes Day');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  // 5. Version, Service Worker cache, Drive scope & Date label formatting checks
  const swSrc = fs.readFileSync(path.join(ROOT, 'docs', 'grades', 'sw.js'), 'utf8');
  assert(/cvsu-grade-portal-shell-v2\.\d+\.\d+/.test(swSrc), 'docs/sw.js SHELL_CACHE must be versioned');
  const cfgSrc = fs.readFileSync(path.join(ROOT, 'apps_script', 'grades', '00_Config.js'), 'utf8');
  assert(/APP_VERSION:\s*'2\.\d+\.\d+'/.test(cfgSrc), '00_Config.js APP_VERSION must be 2.x.x');
  const htmlSrc = fs.readFileSync(path.join(ROOT, 'docs', 'grades', 'index.html'), 'utf8');
  assert(/<th>Average \(%\)<\/th>/.test(htmlSrc) && /<th>Final Grade<\/th>/.test(htmlSrc), 'My Grades table must show Average (%) and Final Grade');
  const visibleHtmlText = htmlSrc.replace(/<[^>]+>/g, ' ');
  assert(!/Transmuted|Transmutation/i.test(visibleHtmlText), 'docs/index.html must not contain user-facing Transmuted/Transmutation labels');
  const setupSrc = fs.readFileSync(path.join(ROOT, 'apps_script', 'grades', '03_SetupAndUpgrades.js'), 'utf8');
  assert(/function authorizeDriveFolder\b/.test(setupSrc), '03_SetupAndUpgrades.js must define authorizeDriveFolder');
  assert(/Authorize Drive & Setup Folder/.test(setupSrc), 'Grade Portal menu must include Authorize Drive & Setup Folder');
  assert(/function resetScriptAuthorization\b/.test(setupSrc), '03_SetupAndUpgrades.js must define resetScriptAuthorization');
  assert(/ScriptApp\.invalidateAuth\s*\(\)/.test(setupSrc), 'resetScriptAuthorization must call ScriptApp.invalidateAuth()');
  const cfgCtx = { Date, Object, Array, String, Number, Boolean, Math, RegExp, parseInt };
  vm.runInNewContext(cfgSrc, cfgCtx, { filename: 'apps_script/grades/00_Config.js' });
  assert.strictEqual(cfgCtx.formatDateLabel_(new Date(2026, 7, 12)), 'Aug 12', 'Date objects must format as short MMM d');
  assert.strictEqual(cfgCtx.formatDateLabel_('Aug 12 (Lec)'), 'Aug 12 (Lec)', 'Plain string labels must remain unchanged');
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'apps_script', 'grades', 'appsscript.json'), 'utf8'));
  assert(manifest.oauthScopes.includes('https://www.googleapis.com/auth/drive'), 'appsscript.json must declare full drive scope for DriveApp');

  console.log('Slice 18 (.docx holiday detection, stamping guards, Date label formatting & Drive scope) tests PASSED.');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
