'use strict';

/**
 * Local Batch .docx Signature Stamper (Non-Destructive, Zero PII Logging)
 *
 * Usage:
 *   node scripts/stamp-docs.js --approvals SIGNED_OUTPUT/approvals.json --sigs SIGNED_OUTPUT/signatures
 *
 * Reads approved (studentNumber, section, docType, cellKey, signatureFile) records,
 * stamps transparent PNG signatures into the exact OOXML table cells of
 * `SCHOOL FILES 2026/<Section>/(CEIT_Forms|Attendance)/*.docx`, and writes stamped
 * copies to `SIGNED_OUTPUT/<Section>/...` without touching original files.
 */

const fs = require('fs');
const path = require('path');
const { stampSignaturesIntoDocxBuffer } = require('./docx-ooxml-lib');

const ROOT = path.resolve(__dirname, '..');
const SOURCE_DIR = path.join(ROOT, 'SCHOOL FILES 2026');
const OUTPUT_DIR = path.join(ROOT, 'SIGNED_OUTPUT');

const DOC_TYPE_FILE_PATTERNS = {
  SYLLABUS_ACCEPTANCE: /SYLLABUS_ACCEPTANCE\.docx$/i,
  TOS_MIDTERM: /TOS_MIDTERM\.docx$/i,
  TOS_FINALS: /TOS_FINALS\.docx$/i,
  EXAM_RETURNS_MIDTERM: /EXAM_RETURNS_MIDTERM\.docx$/i,
  EXAM_RETURNS_FINALS: /EXAM_RETURNS_FINALS\.docx$/i,
  GRADE_DISCUSSION_MIDTERM: /GRADE_DISCUSSION_MIDTERM\.docx$/i,
  GRADE_DISCUSSION_FINALS: /GRADE_DISCUSSION_FINALS\.docx$/i,
  ATTENDANCE_AUGUST: /ATTENDANCE.*August\.docx$/i,
  ATTENDANCE_SEPTEMBER: /ATTENDANCE.*September\.docx$/i,
  ATTENDANCE_OCTOBER: /ATTENDANCE.*October\.docx$/i,
  ATTENDANCE_NOVEMBER: /ATTENDANCE.*November\.docx$/i,
  ATTENDANCE_DECEMBER: /ATTENDANCE.*December\.docx$/i,
  ATTENDANCE_JANUARY: /ATTENDANCE.*January\.docx$/i
};

function parseArgs(argv) {
  const out = {};
  for (let i = 2; i < argv.length; i++) {
    if (argv[i].startsWith('--') && i + 1 < argv.length) {
      out[argv[i].slice(2)] = argv[i + 1];
      i++;
    }
  }
  return out;
}

function findMatchingDocxFiles(sectionDir, docType) {
  const pattern = DOC_TYPE_FILE_PATTERNS[String(docType || '').toUpperCase()];
  if (!pattern || !fs.existsSync(sectionDir)) return [];
  const matches = [];
  for (const sub of ['CEIT_Forms', 'Attendance']) {
    const dir = path.join(sectionDir, sub);
    if (!fs.existsSync(dir)) continue;
    for (const f of fs.readdirSync(dir)) {
      if (pattern.test(f)) matches.push(path.join(dir, f));
    }
  }
  return matches;
}

function main() {
  const args = parseArgs(process.argv);
  const approvalsPath = args.approvals || path.join(OUTPUT_DIR, 'approvals.json');
  const sigsDir = args.sigs || path.join(OUTPUT_DIR, 'signatures');

  if (!fs.existsSync(approvalsPath)) {
    console.error('Approvals JSON not found at:', approvalsPath);
    console.error('Export approved rows from the Signature Approvals tab to JSON first.');
    process.exit(1);
  }

  const approvals = JSON.parse(fs.readFileSync(approvalsPath, 'utf8'));
  if (!Array.isArray(approvals)) {
    console.error('Approvals JSON must be an array of { studentNumber, section, docType, cellKey, signatureFile }.');
    process.exit(1);
  }

  // Group stamps by target docx path
  const byFile = new Map();
  let missingSigs = 0;

  for (const apr of approvals) {
    if (String(apr.status || 'APPROVED').toUpperCase() !== 'APPROVED') continue;
    const sigPath = path.join(sigsDir, path.basename(apr.signatureFile || (apr.signatureFileId + '.png')));
    if (!fs.existsSync(sigPath)) {
      missingSigs++;
      continue;
    }
    const sectionDir = path.join(SOURCE_DIR, String(apr.section || '').trim());
    const files = findMatchingDocxFiles(sectionDir, apr.docType);
    const pngBuffer = fs.readFileSync(sigPath);

    for (const filePath of files) {
      if (!byFile.has(filePath)) byFile.set(filePath, []);
      byFile.get(filePath).push({
        studentNumber: apr.studentNumber,
        cellKey: apr.cellKey,
        pngBuffer
      });
    }
  }

  let totalFilesStamped = 0;
  let totalCellsStamped = 0;

  for (const [srcPath, stamps] of byFile.entries()) {
    const relPath = path.relative(SOURCE_DIR, srcPath);
    const destPath = path.join(OUTPUT_DIR, relPath);
    fs.mkdirSync(path.dirname(destPath), { recursive: true });

    const origBuf = fs.readFileSync(srcPath);
    const res = stampSignaturesIntoDocxBuffer(origBuf, stamps);
    if (res.stampedCount > 0) {
      fs.writeFileSync(destPath, res.buffer);
      totalFilesStamped++;
      totalCellsStamped += res.stampedCount;
    }
  }

  console.log(
    `Done: stamped ${totalCellsStamped} cell(s) across ${totalFilesStamped} document(s) into SIGNED_OUTPUT/.` +
    (missingSigs ? ` (${missingSigs} skipped: signature PNG not found in ${sigsDir})` : '')
  );
}

if (require.main === module) {
  main();
}
