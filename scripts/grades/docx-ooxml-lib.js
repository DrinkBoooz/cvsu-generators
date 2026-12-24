'use strict';

/**
 * Zero-dependency OOXML (.docx) ZIP reader/writer & per-cell PNG signature stamper.
 * Preserves 100% of original Word styles, margins, fonts, and untouched entries.
 */

const zlib = require('zlib');

// Precompute CRC32 table
const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
  }
  CRC_TABLE[i] = c >>> 0;
}

function crc32(buf) {
  let crc = 0xFFFFFFFF;
  for (let i = 0; i < buf.length; i++) {
    crc = CRC_TABLE[(crc ^ buf[i]) & 0xFF] ^ (crc >>> 8);
  }
  return (crc ^ 0xFFFFFFFF) >>> 0;
}

/**
 * Reads all entries from a ZIP buffer into a Map<filename, Buffer>.
 * @param {Buffer} zipBuf
 * @returns {Map<string, Buffer>}
 */
function readZipEntries(zipBuf) {
  const entries = new Map();
  // Locate End of Central Directory (0x06054b50)
  let eocdOffset = -1;
  for (let i = zipBuf.length - 22; i >= Math.max(0, zipBuf.length - 65557); i--) {
    if (zipBuf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) throw new Error('Invalid ZIP/DOCX archive: missing EOCD.');

  const totalEntries = zipBuf.readUInt16LE(eocdOffset + 10);
  let cdOffset = zipBuf.readUInt32LE(eocdOffset + 16);

  for (let i = 0; i < totalEntries; i++) {
    if (zipBuf.readUInt32LE(cdOffset) !== 0x02014b50) {
      throw new Error('Invalid ZIP central directory signature.');
    }
    const compression = zipBuf.readUInt16LE(cdOffset + 10);
    const compSize = zipBuf.readUInt32LE(cdOffset + 20);
    const nameLen = zipBuf.readUInt16LE(cdOffset + 28);
    const extraLen = zipBuf.readUInt16LE(cdOffset + 30);
    const commentLen = zipBuf.readUInt16LE(cdOffset + 32);
    const localHeaderOffset = zipBuf.readUInt32LE(cdOffset + 42);
    const fileName = zipBuf.slice(cdOffset + 46, cdOffset + 46 + nameLen).toString('utf8');

    const lhNameLen = zipBuf.readUInt16LE(localHeaderOffset + 26);
    const lhExtraLen = zipBuf.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + lhNameLen + lhExtraLen;
    const rawData = zipBuf.slice(dataStart, dataStart + compSize);

    let data;
    if (compression === 0) {
      data = Buffer.from(rawData);
    } else if (compression === 8) {
      data = zlib.inflateRawSync(rawData);
    } else {
      throw new Error('Unsupported ZIP compression method: ' + compression);
    }
    entries.set(fileName, data);
    cdOffset += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

/**
 * Writes a Map<filename, Buffer> back to a valid ZIP/DOCX buffer.
 * @param {Map<string, Buffer>} entries
 * @returns {Buffer}
 */
function writeZipEntries(entries) {
  const localParts = [];
  const cdParts = [];
  let offset = 0;

  for (const [name, dataBuf] of entries.entries()) {
    const nameBuf = Buffer.from(name, 'utf8');
    const crc = crc32(dataBuf);
    const compBuf = zlib.deflateRawSync(dataBuf);

    // Local file header (30 bytes + name)
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4); // version needed
    lh.writeUInt16LE(0, 6);  // flags
    lh.writeUInt16LE(8, 8);  // DEFLATE
    lh.writeUInt16LE(0, 10); // mod time
    lh.writeUInt16LE(0, 12); // mod date
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(compBuf.length, 18);
    lh.writeUInt32LE(dataBuf.length, 22);
    lh.writeUInt16LE(nameBuf.length, 26);
    lh.writeUInt16LE(0, 28);
    localParts.push(lh, nameBuf, compBuf);

    // Central directory header (46 bytes + name)
    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4); // version made by
    cd.writeUInt16LE(20, 6); // version needed
    cd.writeUInt16LE(0, 8);
    cd.writeUInt16LE(8, 10); // DEFLATE
    cd.writeUInt16LE(0, 12);
    cd.writeUInt16LE(0, 14);
    cd.writeUInt32LE(crc, 16);
    cd.writeUInt32LE(compBuf.length, 20);
    cd.writeUInt32LE(dataBuf.length, 24);
    cd.writeUInt16LE(nameBuf.length, 28);
    cd.writeUInt16LE(0, 30);
    cd.writeUInt16LE(0, 32);
    cd.writeUInt16LE(0, 34);
    cd.writeUInt16LE(0, 36);
    cd.writeUInt32LE(0, 38);
    cd.writeUInt32LE(offset, 42);
    cdParts.push(cd, nameBuf);

    offset += lh.length + nameBuf.length + compBuf.length;
  }

  const cdBuf = Buffer.concat(cdParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.size, 8);
  eocd.writeUInt16LE(entries.size, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, cdBuf, eocd]);
}

const HOLIDAY_TEXT_RE = /\b(HOLIDAY|NO\s*CLASS(?:ES)?|SUSPEND(?:ED)?|CANCEL(?:LED|ED)?|BREAK|VACATION|TYPHOON|WEATHER|ASYNC(?:HRONOUS)?|EXAM\s*WEEK|UNIVERSITY\s*(?:WEEK|DAY|FOUNDATION)|FOUNDATION\s*DAY|NON[- ]?WORKING)\b/i;

function isVerticallyMergedCell(cellXml) {
  return /<w:vMerge\b/i.test(String(cellXml || ''));
}

function stripXmlTags(xml) {
  return String(xml || '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
}

function normalizeId(raw) {
  return String(raw || '').trim().replace(/[\s\-]+/g, '').toUpperCase();
}

function normalizeCellHeader(raw) {
  const s = String(raw || '').trim().toUpperCase().replace(/\s+/g, ' ');
  // Handle known CEIT attendance typo "WEEL 1" -> "WEEK 1"
  return s.replace(/^WEEL\s+/, 'WEEK ');
}

function buildInlineDrawingXml(rId, docPrId, widthEmu, heightEmu) {
  const cx = widthEmu || 820000;  // ~0.9 in
  const cy = heightEmu || 275000; // ~0.3 in
  return (
    '<w:r><w:drawing>' +
    '<wp:inline distT="0" distB="0" distL="0" distR="0" ' +
    'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing">' +
    `<wp:extent cx="${cx}" cy="${cy}"/>` +
    `<wp:docPr id="${docPrId}" name="Signature ${docPrId}"/>` +
    '<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">' +
    '<a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">' +
    '<pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">' +
    '<pic:nvPicPr>' +
    `<pic:cNvPr id="${docPrId}" name="sig_${docPrId}.png"/>` +
    '<pic:cNvPicPr/>' +
    '</pic:nvPicPr>' +
    '<pic:blipFill>' +
    `<a:blip r:embed="${rId}" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"/>` +
    '<a:stretch><a:fillRect/></a:stretch>' +
    '</pic:blipFill>' +
    '<pic:spPr>' +
    `<a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm>` +
    '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>' +
    '</pic:spPr>' +
    '</pic:pic>' +
    '</a:graphicData>' +
    '</a:graphic>' +
    '</wp:inline>' +
    '</w:drawing></w:r>'
  );
}

/**
 * Stamps one or more PNG signatures into exact table cells of a .docx buffer.
 * @param {Buffer} docxBuffer
 * @param {Array<{ studentNumber: string, cellKey: string, pngBuffer: Buffer, widthEmu?: number, heightEmu?: number }>} stamps
 * @returns {{ stampedCount: number, skipped: number, buffer: Buffer }}
 */
function stampSignaturesIntoDocxBuffer(docxBuffer, stamps) {
  const entries = readZipEntries(docxBuffer);
  if (!entries.has('word/document.xml')) {
    throw new Error('Invalid .docx: missing word/document.xml');
  }

  let docXml = entries.get('word/document.xml').toString('utf8');
  let relsXml = entries.has('word/_rels/document.xml.rels')
    ? entries.get('word/_rels/document.xml.rels').toString('utf8')
    : '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>';
  let contentTypesXml = entries.has('[Content_Types].xml')
    ? entries.get('[Content_Types].xml').toString('utf8')
    : '';

  // Ensure PNG content type exists
  if (contentTypesXml && !/Extension="png"/i.test(contentTypesXml)) {
    contentTypesXml = contentTypesXml.replace(
      /<Types([^>]*)>/,
      '<Types$1><Default Extension="png" ContentType="image/png"/>'
    );
  }

  // Find next available rId and docPrId
  let maxRid = 100;
  for (const m of relsXml.matchAll(/Id="rId(\d+)"/g)) {
    maxRid = Math.max(maxRid, parseInt(m[1], 10));
  }
  let nextDocPrId = 9000;
  let stampedCount = 0;
  let skipped = 0;

  // Match all <w:tbl> blocks
  const tblRegex = /<w:tbl\b[\s\S]*?<\/w:tbl>/g;
  const tables = Array.from(docXml.matchAll(tblRegex));
  let targetTableMatch = null;
  let headerColMap = null;
  let studentNumColIdx = -1;

  for (const tm of tables) {
    const rows = Array.from(tm[0].matchAll(/<w:tr\b[\s\S]*?<\/w:tr>/g));
    if (!rows.length) continue;
    const headerCells = Array.from(rows[0][0].matchAll(/<w:tc\b[\s\S]*?<\/w:tc>/g));
    const colMap = {};
    let snIdx = -1;
    headerCells.forEach((cm, idx) => {
      const h = normalizeCellHeader(stripXmlTags(cm[0]));
      if (h) colMap[h] = idx;
      if (h.includes('STUDENT NUMBER') || h === 'STUDENT NO.' || h === 'STUDENT NO') {
        snIdx = idx;
      }
    });
    if (snIdx >= 0) {
      targetTableMatch = tm;
      headerColMap = colMap;
      studentNumColIdx = snIdx;
      break;
    }
  }

  if (!targetTableMatch) {
    return { stampedCount: 0, skipped: stamps.length, buffer: docxBuffer };
  }

  // Group stamps by normalized studentNumber for single-pass row replacement
  // Supports both exact column index `(C<idx>)` (for 2-sub-column Attendance sheets)
  // and header-name lookup (`SIGNATURE`, `WEEK 1`, etc.).
  const stampsByStudent = new Map();
  for (const s of stamps) {
    const sid = normalizeId(s.studentNumber);
    const rawCk = String(s.cellKey || '').trim();
    const ck = normalizeCellHeader(rawCk);
    if (!sid || !rawCk || !Buffer.isBuffer(s.pngBuffer)) {
      skipped++;
      continue;
    }

    let targetColIdx = -1;
    const explicitColMatch = rawCk.match(/\(C(\d+)\)\s*$/i);
    if (explicitColMatch) {
      targetColIdx = parseInt(explicitColMatch[1], 10);
    } else if (ck in headerColMap) {
      targetColIdx = headerColMap[ck];
    }

    if (targetColIdx < 0) {
      skipped++;
      continue;
    }
    if (!stampsByStudent.has(sid)) stampsByStudent.set(sid, []);
    stampsByStudent.get(sid).push({ ...s, cellKeyNorm: ck, targetColIdx });
  }

  const origTableXml = targetTableMatch[0];
  let rowIndex = 0;
  const updatedTableXml = origTableXml.replace(/<w:tr\b[\s\S]*?<\/w:tr>/g, (rowXml) => {
    const currentRow = rowIndex++;
    if (currentRow === 0) return rowXml; // header row

    const cells = Array.from(rowXml.matchAll(/<w:tc\b[\s\S]*?<\/w:tc>/g));
    if (cells.length <= studentNumColIdx) return rowXml;

    const rowStudentId = normalizeId(stripXmlTags(cells[studentNumColIdx][0]));
    const rowStamps = stampsByStudent.get(rowStudentId);
    if (!rowStamps || !rowStamps.length) return rowXml;

    const stampsByCol = new Map();
    rowStamps.forEach((rs) => stampsByCol.set(rs.targetColIdx, rs));

    let cellIdx = 0;
    return rowXml.replace(/<w:tc\b[\s\S]*?<\/w:tc>/g, (cellXml) => {
      const idx = cellIdx++;
      const st = stampsByCol.get(idx);
      if (!st) return cellXml;

      // Guard against double-stamping or stamping into merged/holiday cells
      if (/<w:drawing\b/i.test(cellXml) || isVerticallyMergedCell(cellXml) || HOLIDAY_TEXT_RE.test(stripXmlTags(cellXml))) {
        skipped++;
        return cellXml;
      }

      // Embed media + rel
      maxRid++;
      nextDocPrId++;
      const rId = 'rId' + maxRid;
      const mediaPath = `word/media/sig_${nextDocPrId}.png`;
      entries.set(mediaPath, st.pngBuffer);
      relsXml = relsXml.replace(
        '</Relationships>',
        `<Relationship Id="${rId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/sig_${nextDocPrId}.png"/></Relationships>`
      );

      const drawingXml = buildInlineDrawingXml(rId, nextDocPrId, st.widthEmu, st.heightEmu);
      stampedCount++;

      // Insert drawing before closing </w:p> if present, else add a paragraph
      if (cellXml.includes('</w:p>')) {
        const lastP = cellXml.lastIndexOf('</w:p>');
        return cellXml.slice(0, lastP) + drawingXml + cellXml.slice(lastP);
      }
      return cellXml.replace('</w:tc>', `<w:p>${drawingXml}</w:p></w:tc>`);
    });
  });

  if (stampedCount > 0) {
    docXml = docXml.slice(0, targetTableMatch.index) +
      updatedTableXml +
      docXml.slice(targetTableMatch.index + origTableXml.length);
    entries.set('word/document.xml', Buffer.from(docXml, 'utf8'));
    entries.set('word/_rels/document.xml.rels', Buffer.from(relsXml, 'utf8'));
    if (contentTypesXml) {
      entries.set('[Content_Types].xml', Buffer.from(contentTypesXml, 'utf8'));
    }
  }

  return {
    stampedCount,
    skipped,
    buffer: stampedCount > 0 ? writeZipEntries(entries) : docxBuffer
  };
}

module.exports = {
  readZipEntries,
  writeZipEntries,
  stampSignaturesIntoDocxBuffer,
  normalizeCellHeader,
  normalizeId
};
