'use strict';

const assert = require('assert');
const {
  readZipEntries,
  writeZipEntries,
  stampSignaturesIntoDocxBuffer
} = require('../../scripts/grades/docx-ooxml-lib');

// Minimal valid 1x1 transparent PNG
const SYNTHETIC_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64'
);

function buildSyntheticDocx() {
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
  entries.set(
    'word/document.xml',
    Buffer.from(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' +
      '<w:tbl>' +
      '<w:tr><w:tc><w:p><w:r><w:t>NO.</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>NAME</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>STUDENT NUMBER</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Weel 1</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>SIGNATURE</w:t></w:r></w:p></w:tc></w:tr>' +
      '<w:tr><w:tc><w:p><w:r><w:t>1</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>ANON-099</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>202600099</w:t></w:r></w:p></w:tc><w:tc><w:p></w:p></w:tc><w:tc><w:p></w:p></w:tc></w:tr>' +
      '<w:tr><w:tc><w:p><w:r><w:t>2</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>ANON-100</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>202600100</w:t></w:r></w:p></w:tc><w:tc><w:p></w:p></w:tc><w:tc><w:p></w:p></w:tc></w:tr>' +
      '</w:tbl></w:body></w:document>',
      'utf8'
    )
  );
  return writeZipEntries(entries);
}

(function runSlice3Tests() {
  const origDocx = buildSyntheticDocx();

  // Stamp WEEK 1 (matching "Weel 1" typo) and SIGNATURE for ANON-099 only
  const res = stampSignaturesIntoDocxBuffer(origDocx, [
    { studentNumber: '202600099', cellKey: 'WEEK 1', pngBuffer: SYNTHETIC_PNG },
    { studentNumber: '202600099', cellKey: 'SIGNATURE', pngBuffer: SYNTHETIC_PNG }
  ]);

  assert.strictEqual(res.stampedCount, 2);
  assert.strictEqual(res.skipped, 0);

  const outEntries = readZipEntries(res.buffer);
  const ct = outEntries.get('[Content_Types].xml').toString('utf8');
  const rels = outEntries.get('word/_rels/document.xml.rels').toString('utf8');
  const doc = outEntries.get('word/document.xml').toString('utf8');

  assert.ok(ct.includes('Extension="png"'), 'Missing PNG content type');
  assert.ok(rels.includes('relationships/image'), 'Missing image relationship');

  // Verify PNG binary entry exists and matches
  const mediaKeys = Array.from(outEntries.keys()).filter((k) => k.startsWith('word/media/sig_'));
  assert.strictEqual(mediaKeys.length, 2);
  assert.ok(outEntries.get(mediaKeys[0]).equals(SYNTHETIC_PNG));

  // Verify ANON-099 row has 2 drawings and ANON-100 row has 0 drawings
  const rows = Array.from(doc.matchAll(/<w:tr\b[\s\S]*?<\/w:tr>/g)).map((m) => m[0]);
  assert.strictEqual((rows[1].match(/<w:drawing>/g) || []).length, 2);
  assert.strictEqual((rows[2].match(/<w:drawing>/g) || []).length, 0);

  console.log('PASS: tests/slice3-docx-stamper.test.js (all Slice 3 OOXML .docx per-cell PNG stamping checks passed)');
})();
