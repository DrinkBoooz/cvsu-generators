/**
 * docs/ooxml-browser.js
 * Local browser OOXML (.docx / .xlsx) & ZIP utilities for the CvSU Grade Consultation Portal.
 * Uses native CompressionStream / DecompressionStream ('deflate-raw').
 */
(function (global) {
  'use strict';

  var CRC_TABLE = new Uint32Array(256);
  for (var i = 0; i < 256; i++) {
    var c = i;
    for (var k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    CRC_TABLE[i] = c >>> 0;
  }

  function crc32(bytes) {
    var crc = 0xFFFFFFFF;
    for (var j = 0; j < bytes.length; j++) {
      crc = CRC_TABLE[(crc ^ bytes[j]) & 0xFF] ^ (crc >>> 8);
    }
    return (crc ^ 0xFFFFFFFF) >>> 0;
  }

  var textDec = new TextDecoder('utf-8');
  var textEnc = new TextEncoder();

  function assertCompressionSupport() {
    if (typeof CompressionStream === 'undefined' || typeof DecompressionStream === 'undefined') {
      throw new Error('This browser does not support native ZIP compression (CompressionStream). Please use a modern version of Chrome, Edge, Firefox, or Safari.');
    }
  }

  var MAX_ZIP_ENTRIES = 500;
  var MAX_ZIP_ENTRY_BYTES = 20 * 1024 * 1024;
  var MAX_ZIP_TOTAL_BYTES = 50 * 1024 * 1024;

  async function inflateRaw(bytes, maxBytes) {
    assertCompressionSupport();
    var cap = maxBytes || MAX_ZIP_ENTRY_BYTES;
    var ds = new DecompressionStream('deflate-raw');
    var writer = ds.writable.getWriter();
    var writePromise = writer.write(bytes).then(function () { return writer.close(); });
    var reader = ds.readable.getReader();
    var chunks = [];
    var totalLen = 0;
    try {
      while (true) {
        var step = await reader.read();
        if (step.done) break;
        totalLen += step.value.byteLength;
        if (totalLen > cap) {
          await reader.cancel();
          throw new Error('ZIP entry exceeds maximum safe uncompressed size.');
        }
        chunks.push(step.value);
      }
    } finally {
      try { await writePromise; } catch (e) {}
    }
    var out = new Uint8Array(totalLen);
    var offset = 0;
    for (var i = 0; i < chunks.length; i++) {
      out.set(chunks[i], offset);
      offset += chunks[i].byteLength;
    }
    return out;
  }

  async function deflateRaw(bytes) {
    assertCompressionSupport();
    var cs = new CompressionStream('deflate-raw');
    var writer = cs.writable.getWriter();
    var writePromise = writer.write(bytes).then(function () { return writer.close(); });
    var readPromise = new Response(cs.readable).arrayBuffer();
    var results = await Promise.all([readPromise, writePromise]);
    return new Uint8Array(results[0]);
  }

  async function readZip(arrayBuffer) {
    var u8 = new Uint8Array(arrayBuffer);
    var dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    var eocd = -1;
    for (var p = u8.length - 22; p >= Math.max(0, u8.length - 65557); p--) {
      if (dv.getUint32(p, true) === 0x06054b50) { eocd = p; break; }
    }
    if (eocd < 0) throw new Error('Invalid ZIP/OOXML file.');

    var total = dv.getUint16(eocd + 10, true);
    var cd = dv.getUint32(eocd + 16, true);
    if (total > MAX_ZIP_ENTRIES) {
      throw new Error('ZIP archive exceeds maximum safe entry count (' + MAX_ZIP_ENTRIES + ').');
    }
    var entries = new Map();
    var totalUncompressed = 0;

    for (var n = 0; n < total; n++) {
      if (cd < 0 || cd + 46 > u8.length) throw new Error('Corrupted ZIP central directory.');
      var comp = dv.getUint16(cd + 10, true);
      var compSize = dv.getUint32(cd + 20, true);
      var uncompSize = dv.getUint32(cd + 24, true);
      var nameLen = dv.getUint16(cd + 28, true);
      var extraLen = dv.getUint16(cd + 30, true);
      var commLen = dv.getUint16(cd + 32, true);
      var lhOff = dv.getUint32(cd + 42, true);
      if (uncompSize > MAX_ZIP_ENTRY_BYTES) {
        throw new Error('ZIP entry exceeds maximum safe uncompressed size.');
      }
      if (cd + 46 + nameLen > u8.length || lhOff + 30 > u8.length) {
        throw new Error('Corrupted ZIP entry offset.');
      }
      var name = textDec.decode(u8.subarray(cd + 46, cd + 46 + nameLen));

      var lhNameLen = dv.getUint16(lhOff + 26, true);
      var lhExtraLen = dv.getUint16(lhOff + 28, true);
      var dataStart = lhOff + 30 + lhNameLen + lhExtraLen;
      if (dataStart + compSize > u8.length) throw new Error('Corrupted ZIP entry bounds.');
      var raw = u8.subarray(dataStart, dataStart + compSize);

      var outBytes;
      if (comp === 0) outBytes = new Uint8Array(raw);
      else if (comp === 8) outBytes = await inflateRaw(raw, MAX_ZIP_ENTRY_BYTES);
      else throw new Error('Unsupported ZIP compression: ' + comp);

      totalUncompressed += outBytes.byteLength;
      if (totalUncompressed > MAX_ZIP_TOTAL_BYTES) {
        throw new Error('ZIP archive exceeds maximum total uncompressed size.');
      }

      entries.set(name, outBytes);
      cd += 46 + nameLen + extraLen + commLen;
    }
    return entries;
  }

  async function writeZip(entries) {
    var localParts = [];
    var cdParts = [];
    var offset = 0;

    for (var pair of entries.entries()) {
      var name = pair[0];
      var data = pair[1] instanceof Uint8Array ? pair[1] : textEnc.encode(String(pair[1]));
      var nameBytes = textEnc.encode(name);
      var crc = crc32(data);
      var comp = await deflateRaw(data);

      var lh = new Uint8Array(30);
      var ldv = new DataView(lh.buffer);
      ldv.setUint32(0, 0x04034b50, true);
      ldv.setUint16(4, 20, true);
      ldv.setUint16(8, 8, true);
      ldv.setUint32(14, crc, true);
      ldv.setUint32(18, comp.length, true);
      ldv.setUint32(22, data.length, true);
      ldv.setUint16(26, nameBytes.length, true);
      localParts.push(lh, nameBytes, comp);

      var cdh = new Uint8Array(46);
      var cdv = new DataView(cdh.buffer);
      cdv.setUint32(0, 0x02014b50, true);
      cdv.setUint16(4, 20, true);
      cdv.setUint16(6, 20, true);
      cdv.setUint16(10, 8, true);
      cdv.setUint32(16, crc, true);
      cdv.setUint32(20, comp.length, true);
      cdv.setUint32(24, data.length, true);
      cdv.setUint16(28, nameBytes.length, true);
      cdv.setUint32(42, offset, true);
      cdParts.push(cdh, nameBytes);

      offset += lh.length + nameBytes.length + comp.length;
    }

    var cdSize = cdParts.reduce(function (acc, b) { return acc + b.length; }, 0);
    var eocd = new Uint8Array(22);
    var edv = new DataView(eocd.buffer);
    edv.setUint32(0, 0x06054b50, true);
    edv.setUint16(8, entries.size, true);
    edv.setUint16(10, entries.size, true);
    edv.setUint32(12, cdSize, true);
    edv.setUint32(16, offset, true);

    var totalLen = offset + cdSize + eocd.length;
    var out = new Uint8Array(totalLen);
    var pos = 0;
    localParts.concat(cdParts, [eocd]).forEach(function (part) {
      out.set(part, pos);
      pos += part.length;
    });
    return out;
  }

  function stripTags(xml) {
    return String(xml || '')
      .replace(/<[^>]+>/g, '')
      .replace(/&#x([0-9a-fA-F]+);/g, function (_, hex) { return String.fromCharCode(parseInt(hex, 16)); })
      .replace(/&#(\d+);/g, function (_, dec) { return String.fromCharCode(parseInt(dec, 10)); })
      .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&')
      .replace(/\s+/g, ' ').trim();
  }

  function normalizeId(raw) {
    return String(raw || '').trim().replace(/[\s\-]+/g, '').toUpperCase();
  }

  function extractLastName(fullName) {
    var s = String(fullName || '').trim();
    if (!s) return '';
    // Strip parenthetical annotations (e.g., "(Transferee)", "(II)") before splitting
    s = s.replace(/\s*\([^)]*\)\s*/g, ' ').replace(/\s+/g, ' ').trim();
    var candidate = s.indexOf(',') > 0 ? s.split(',')[0].trim() : '';
    if (!candidate) {
      // Strip trailing generational suffixes (Jr., Jr.., Sr., II, III, IV, V) before taking last token
      var stripped = s.replace(/(?:[\s,]+(?:JR|SR|II|III|IV|V)\.*)+$/i, '').trim();
      var parts = (stripped || s).split(/\s+/);
      candidate = parts[parts.length - 1] || s;
    } else {
      candidate = candidate.replace(/(?:[\s,]+(?:JR|SR|II|III|IV|V)\.*)+$/i, '').trim() || candidate;
    }
    return candidate;
  }

  function normalizeHeader(raw) {
    return String(raw || '').trim().toUpperCase().replace(/\s+/g, ' ').replace(/^WEEL\s+/, 'WEEK ');
  }

  var PH_HOLIDAYS = {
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

  var DOC_TYPE_PATTERNS = {
    SYLLABUS_ACCEPTANCE: /SYLLABUS_ACCEPTANCE\.docx$/i,
    TOS_MIDTERM: /TOS_MIDTERM\.docx$/i,
    TOS_FINALS: /TOS_FINALS\.docx$/i,
    EXAM_RETURNS_MIDTERM: /EXAM_RETURNS_MIDTERM\.docx$/i,
    EXAM_RETURNS_FINALS: /EXAM_RETURNS_FINALS\.docx$/i,
    GRADE_DISCUSSION_MIDTERM: /GRADE_DISCUSSION_MIDTERM\.docx$/i,
    GRADE_DISCUSSION_FINALS: /GRADE_DISCUSSION_FINALS\.docx$/i,
    ATTENDANCE_JANUARY: /ATTENDANCE.*January\.docx$/i,
    ATTENDANCE_FEBRUARY: /ATTENDANCE.*February\.docx$/i,
    ATTENDANCE_MARCH: /ATTENDANCE.*March\.docx$/i,
    ATTENDANCE_APRIL: /ATTENDANCE.*April\.docx$/i,
    ATTENDANCE_MAY: /ATTENDANCE.*May\.docx$/i,
    ATTENDANCE_JUNE: /ATTENDANCE.*June\.docx$/i,
    ATTENDANCE_JULY: /ATTENDANCE.*July\.docx$/i,
    ATTENDANCE_AUGUST: /ATTENDANCE.*August\.docx$/i,
    ATTENDANCE_SEPTEMBER: /ATTENDANCE.*September\.docx$/i,
    ATTENDANCE_OCTOBER: /ATTENDANCE.*October\.docx$/i,
    ATTENDANCE_NOVEMBER: /ATTENDANCE.*November\.docx$/i,
    ATTENDANCE_DECEMBER: /ATTENDANCE.*December\.docx$/i
  };

  function randomStudentCode(usedSet) {
    var chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    for (var attempt = 0; attempt < 20; attempt++) {
      var arr = new Uint8Array(5);
      crypto.getRandomValues(arr);
      var code = 'ST-';
      for (var i = 0; i < 5; i++) code += chars[arr[i] % chars.length];
      if (!usedSet.has(code)) { usedSet.add(code); return code; }
    }
    return 'ST-' + Date.now().toString(36).slice(-5).toUpperCase();
  }

  function randomSixDigitPin() {
    var arr = new Uint32Array(1);
    crypto.getRandomValues(arr);
    return String(100000 + (arr[0] % 900000));
  }

  async function parseRosterDocx(file) {
    var entries = await readZip(await file.arrayBuffer());
    if (!entries.has('word/document.xml')) return [];
    var xml = textDec.decode(entries.get('word/document.xml'));
    var tables = Array.from(xml.matchAll(/<w:tbl\b[\s\S]*?<\/w:tbl>/g));
    for (var t = 0; t < tables.length; t++) {
      var rows = Array.from(tables[t][0].matchAll(/<w:tr\b[\s\S]*?<\/w:tr>/g));
      if (rows.length < 2) continue;
      var hdrs = Array.from(rows[0][0].matchAll(/<w:tc\b[\s\S]*?<\/w:tc>/g)).map(function (c) { return stripTags(c[0]).toUpperCase(); });
      var snCol = hdrs.findIndex(function (h) { return h.indexOf('STUDENT NUMBER') >= 0; });
      var nameCol = hdrs.findIndex(function (h) { return h.indexOf('NAME') >= 0; });
      if (snCol < 0) continue;
      var out = [];
      for (var r = 1; r < rows.length; r++) {
        var cells = Array.from(rows[r][0].matchAll(/<w:tc\b[\s\S]*?<\/w:tc>/g));
        if (cells.length <= snCol) continue;
        var sn = normalizeId(stripTags(cells[snCol][0]));
        if (!sn || !/^\d{5,}$/.test(sn)) continue;
        var fullName = nameCol >= 0 && cells[nameCol] ? stripTags(cells[nameCol][0]) : '';
        out.push({ studentNumber: sn, lastName: extractLastName(fullName) });
      }
      return out;
    }
    return [];
  }

  async function parseGradesXlsx(file) {
    var entries = await readZip(await file.arrayBuffer());
    var ssXml = entries.has('xl/sharedStrings.xml') ? textDec.decode(entries.get('xl/sharedStrings.xml')) : '';
    var sharedStrings = Array.from(ssXml.matchAll(/<si[\s\S]*?<\/si>/g)).map(function (m) { return stripTags(m[0]); });
    var wbXml = entries.has('xl/workbook.xml') ? textDec.decode(entries.get('xl/workbook.xml')) : '';
    var relsXml = entries.has('xl/_rels/workbook.xml.rels') ? textDec.decode(entries.get('xl/_rels/workbook.xml.rels')) : '';
    var relMap = Object.create(null);
    for (var rm of relsXml.matchAll(/<Relationship\b([^>]+)\/>/g)) {
      var id = (rm[1].match(/Id="([^"]+)"/) || [])[1];
      var target = (rm[1].match(/Target="([^"]+)"/) || [])[1];
      if (id && target) relMap[id] = target.replace(/^\/+/, '');
    }
    var sheetKey = 'xl/worksheets/sheet4.xml';
    var hasConsolidated = false;
    var gradingSheetKey = '';
    var lectureKey = '';
    var labKey = '';
    for (var sm of wbXml.matchAll(/<sheet\b([^>]+)\/>/g)) {
      var nm = (sm[1].match(/name="([^"]+)"/) || [])[1] || '';
      var rid = (sm[1].match(/r:id="([^"]+)"/) || [])[1] || '';
      if (!rid || !relMap[rid]) continue;
      var resolved = relMap[rid].indexOf('xl/') === 0 ? relMap[rid] : 'xl/' + relMap[rid];
      var nl = nm.toLowerCase();
      if (nl === 'consolidated') { sheetKey = resolved; hasConsolidated = true; }
      else if (nl === 'grading sheet') gradingSheetKey = resolved;
      else if (nl === 'lecture') lectureKey = resolved;
      else if (nl === 'laboratory' || nl === 'lab') labKey = resolved;
    }
    var gradesByStudent = new Map();
    var courseCode = '';
    if (!hasConsolidated && !gradingSheetKey && !lectureKey && !entries.has(sheetKey)) {
      return { courseCode: '', gradesByStudent: gradesByStudent };
    }

    function formatGradeValue_(v) {
      var s = String(v === null || v === undefined ? '' : v).trim();
      if (!s) return '';
      var n = parseFloat(s);
      if (!isNaN(n) && /^\d+(?:\.\d+)?$/.test(s)) return n.toFixed(2);
      var up = s.toUpperCase();
      if (up === 'S' || up === 'US' || up === 'INC' || up === 'DRP' || up === 'UW') return up;
      return s;
    }

    function parseSheetRowMap(sheetXml) {
      var rowMap = Object.create(null);
      for (var rm2 of sheetXml.matchAll(/<row\b[^>]*r="(\d+)"[^>]*>([\s\S]*?)<\/row>/g)) {
        var rNum = parseInt(rm2[1], 10);
        var cMap = Object.create(null);
        for (var cm2 of rm2[2].matchAll(/<c\b([^>]*)>([\s\S]*?)<\/c>/g)) {
          var a = cm2[1], inn = cm2[2];
          var ref2 = (a.match(/r="([A-Z]+)\d+"/) || [])[1] || '';
          var t2 = (a.match(/t="([^"]+)"/) || [])[1] || '';
          var vM2 = inn.match(/<v>([\s\S]*?)<\/v>/);
          var isM2 = inn.match(/<is>([\s\S]*?)<\/is>/);
          var val2 = '';
          if (t2 === 's' && vM2) val2 = sharedStrings[parseInt(vM2[1], 10)] || '';
          else if (isM2) val2 = stripTags(isM2[1]);
          else if (vM2) val2 = vM2[1].trim();
          if (ref2) cMap[ref2] = val2;
        }
        rowMap[rNum] = cMap;
      }
      return rowMap;
    }

    function round2(n) { return Math.round(n * 100) / 100; }
    function toNum(v) {
      if (v === undefined || v === null || v === '') return null;
      var n = parseFloat(v);
      return isNaN(n) ? null : round2(n);
    }

    function collectSubItems(colList, row10, row11, stuRow, opts) {
      var out = [];
      var rawSum = 0;
      var maxSum = 0;
      colList.forEach(function (spec) {
        var col = typeof spec === 'string' ? spec : spec.col;
        var maxVal = toNum(row11[col]);
        if (maxVal === null || maxVal <= 0) return;
        var scVal = toNum(stuRow[col]);
        if (scVal === null) scVal = 0;
        var lbl = (typeof spec === 'object' && spec.label) ? spec.label : String(row10[col] || '').trim();
        if (opts && opts.numericPrefix && /^\d+$/.test(lbl)) {
          lbl = opts.numericPrefix + ' #' + lbl;
        } else if (opts && opts.prefix && lbl && lbl.toLowerCase().indexOf(opts.prefix.toLowerCase()) !== 0) {
          lbl = opts.prefix + ' ' + lbl;
        }
        if (!lbl) lbl = col;
        out.push({ label: lbl, score: scVal, max: maxVal });
        rawSum += scVal;
        maxSum += maxVal;
      });
      return { items: out, raw: round2(rawSum), max: round2(maxSum) };
    }

    // Lecture-only workbook template (Notes, Lecture, Grading Sheet [UREG-QF-13], Transmutation Table)
    if (!hasConsolidated && (gradingSheetKey || lectureKey)) {
      var r2Lec = function (v) { var n = parseFloat(v); return isNaN(n) ? '' : String(Math.round(n * 100) / 100); };
      var lecOnlyBySn = Object.create(null);
      if (lectureKey && entries.has(lectureKey)) {
        var lecOnlyRows = parseSheetRowMap(textDec.decode(entries.get(lectureKey)));
        if (!courseCode && lecOnlyRows[2] && lecOnlyRows[2].C) {
          courseCode = String(lecOnlyRows[2].C).trim().replace(/\s+/g, ' ');
        }
        var lo9 = lecOnlyRows[9] || {};
        var lo10 = lecOnlyRows[10] || {};
        var wtPct = function (col, fallback) {
          var w = toNum(lo10[col]);
          if (w === null || w <= 0) return fallback;
          return w <= 1 ? round2(w * 100) : round2(w);
        };
        Object.keys(lecOnlyRows).forEach(function (rk) {
          var rNum = parseInt(rk, 10);
          if (rNum < 11) return;
          var row = lecOnlyRows[rNum];
          var snL = normalizeId(row.C || '');
          if (!snL || !/^\d{5,}$/.test(snL)) return;

          var attL = collectSubItems([
            { col: 'AL', label: 'Midterm Attendance' },
            { col: 'AN', label: 'Finals Attendance' }
          ], lo9, lo10, row);
          var partL = collectSubItems([
            { col: 'AQ', label: 'Midterm Participation' },
            { col: 'AR', label: 'Finals Participation' }
          ], lo9, lo10, row);
          var quizL = collectSubItems(
            ['I', 'J', 'K', 'L', 'M', 'N', 'O', 'P', 'Q', 'R', 'AV', 'AW', 'AX', 'AY', 'AZ', 'BA', 'BB', 'BC', 'BD', 'BE'],
            lo9, lo10, row, { prefix: 'Quiz' }
          );
          var outL = collectSubItems(
            ['U', 'V', 'W', 'X', 'Y', 'Z', 'AA', 'AB', 'AC', 'AD', 'BI', 'BJ', 'BK', 'BL', 'BM', 'BN', 'BO', 'BP', 'BQ', 'BR'],
            lo9, lo10, row, { numericPrefix: 'Output' }
          );
          var midL = collectSubItems([{ col: 'BU', label: 'Midterm Exam' }], lo9, lo10, row);
          var finL = collectSubItems([{ col: 'BW', label: 'Final Exam' }], lo9, lo10, row);

          var compDefs = [
            { col: 'AP', label: 'Attendance', w: wtPct('AP', 10), det: attL },
            { col: 'AT', label: 'Class Participation', w: wtPct('AT', 10), det: partL },
            { col: 'BG', label: 'Quizzes / Long Exams', w: wtPct('BG', 15), det: quizL },
            { col: 'BT', label: 'Outputs / Portfolio', w: wtPct('BT', 25), det: outL },
            { col: 'BV', label: 'Midterm Exam', w: wtPct('BV', 20), det: midL },
            { col: 'BX', label: 'Final Exam', w: wtPct('BX', 20), det: finL }
          ];
          var lecItemsOnly = [];
          compDefs.forEach(function (cd) {
            var sc = toNum(row[cd.col]);
            if (sc === null) return;
            var entry = { label: cd.label, weight: cd.w, score: sc };
            if (cd.det && cd.det.max > 0) {
              entry.raw = cd.det.raw;
              entry.max = cd.det.max;
              if (cd.det.items && cd.det.items.length) entry.items = cd.det.items;
            }
            lecItemsOnly.push(entry);
          });

          var avgVal = toNum(row.BY);
          lecOnlyBySn[snL] = {
            lastName: extractLastName(row.B || ''),
            lecture: r2Lec(row.BY || ''),
            midterm: r2Lec(row.BV || row.AH || ''),
            finals: r2Lec(row.BX || ''),
            finalGrade: r2Lec(row.BY || ''),
            transmuted: formatGradeValue_(row.CA || ''),
            remarks: String(row.AK || '').trim(),
            breakdown: lecItemsOnly.length ? {
              lectureWeight: 100,
              labWeight: 0,
              lectureTotal: avgVal,
              lectureWeighted: avgVal,
              labTotal: null,
              labWeighted: null,
              lectureItems: lecItemsOnly,
              labItems: []
            } : null
          };
        });
      }

      if (gradingSheetKey && entries.has(gradingSheetKey)) {
        var gsRows = parseSheetRowMap(textDec.decode(entries.get(gradingSheetKey)));
        if (gsRows[11] && gsRows[11].B) {
          courseCode = String(gsRows[11].B).trim().replace(/\s+/g, ' ');
        }
        var headerStart = 17;
        Object.keys(gsRows).forEach(function (rk) {
          var rNum = parseInt(rk, 10);
          var row = gsRows[rNum];
          if (rNum <= 25 && row && String(row.B || '').toLowerCase().indexOf('student number') >= 0) {
            headerStart = rNum;
          }
        });
        Object.keys(gsRows).forEach(function (rk) {
          var rNum = parseInt(rk, 10);
          if (rNum <= headerStart) return;
          var row = gsRows[rNum];
          var snG = normalizeId(row.B || '');
          if (!snG || !/^\d{5,}$/.test(snG)) return;
          var lecRec = lecOnlyBySn[snG] || null;
          var gsGrade = formatGradeValue_(row.C || '');
          var gsRemarks = String(row.E || '').trim();
          gradesByStudent.set(snG, {
            lastName: extractLastName(row.A || '') || (lecRec ? lecRec.lastName : ''),
            lecture: lecRec ? lecRec.lecture : '',
            laboratory: '',
            midterm: lecRec ? lecRec.midterm : '',
            finals: lecRec ? lecRec.finals : '',
            finalGrade: lecRec ? lecRec.finalGrade : '',
            transmuted: gsGrade || (lecRec ? lecRec.transmuted : ''),
            remarks: gsRemarks || (lecRec ? lecRec.remarks : ''),
            breakdown: lecRec ? lecRec.breakdown : null
          });
        });
      } else {
        Object.keys(lecOnlyBySn).forEach(function (snL) {
          var lr = lecOnlyBySn[snL];
          gradesByStudent.set(snL, {
            lastName: lr.lastName,
            lecture: lr.lecture,
            laboratory: '',
            midterm: lr.midterm,
            finals: lr.finals,
            finalGrade: lr.finalGrade,
            transmuted: lr.transmuted,
            remarks: lr.remarks,
            breakdown: lr.breakdown
          });
        });
      }
      return { courseCode: courseCode, gradesByStudent: gradesByStudent };
    }

    // Parse per-item raw scores from Lecture and Laboratory sheets (if present)
    var lecDetailBySn = Object.create(null);
    if (lectureKey && entries.has(lectureKey)) {
      var lecRows = parseSheetRowMap(textDec.decode(entries.get(lectureKey)));
      var l10 = lecRows[10] || {};
      var l11 = lecRows[11] || {};
      Object.keys(lecRows).forEach(function (rk) {
        var rNum = parseInt(rk, 10);
        if (rNum < 12) return;
        var row = lecRows[rNum];
        var sn2 = normalizeId(row.C || '');
        if (!sn2 || !/^\d{5,}$/.test(sn2)) return;
        var att = collectSubItems([
          { col: 'AI', label: 'Midterm Attendance' },
          { col: 'AK', label: 'Finals Attendance' }
        ], l10, l11, row);
        var part = collectSubItems([
          { col: 'AN', label: 'Midterm Participation' },
          { col: 'AO', label: 'Finals Participation' }
        ], l10, l11, row);
        var qMid = collectSubItems(['I', 'J', 'K', 'L', 'M', 'N', 'O', 'P', 'Q', 'R'], l10, l11, row);
        var qFin = collectSubItems(['AS', 'AT', 'AU', 'AV', 'AW', 'AX', 'AY', 'AZ', 'BA', 'BB'], l10, l11, row);
        var quizzes = {
          items: qMid.items.concat(qFin.items),
          raw: round2(qMid.raw + qFin.raw),
          max: round2(qMid.max + qFin.max)
        };
        var oMid = collectSubItems(['U', 'V', 'W', 'X', 'Y', 'Z', 'AA', 'AB', 'AC', 'AD'], l10, l11, row, { numericPrefix: 'Midterm Output' });
        var oFin = collectSubItems(['BF', 'BG', 'BH', 'BI', 'BJ', 'BK', 'BL', 'BM', 'BN', 'BO'], l10, l11, row, { numericPrefix: 'Finals Output' });
        var outputs = {
          items: oMid.items.concat(oFin.items),
          raw: round2(oMid.raw + oFin.raw),
          max: round2(oMid.max + oFin.max)
        };
        var midExam = collectSubItems([{ col: 'AG', label: 'Midterm Exam' }], l10, l11, row);
        var finExam = collectSubItems([{ col: 'BR', label: 'Final Exam' }], l10, l11, row);
        lecDetailBySn[sn2] = { D: att, E: part, F: quizzes, G: outputs, H: midExam, I: finExam };
      });
    }

    var labDetailBySn = Object.create(null);
    if (labKey && entries.has(labKey)) {
      var labRows = parseSheetRowMap(textDec.decode(entries.get(labKey)));
      var b10 = labRows[10] || {};
      var b11 = labRows[11] || {};
      Object.keys(labRows).forEach(function (rk) {
        var rNum = parseInt(rk, 10);
        if (rNum < 12) return;
        var row = labRows[rNum];
        var sn2 = normalizeId(row.C || '');
        if (!sn2 || !/^\d{5,}$/.test(sn2)) return;
        var lAtt = collectSubItems([
          { col: 'Z', label: 'Midterm Lab Attendance' },
          { col: 'AB', label: 'Finals Lab Attendance' }
        ], b10, b11, row);
        var repMid = collectSubItems(['G', 'H', 'I', 'J', 'K', 'L', 'M', 'N', 'O', 'P'], b10, b11, row, { prefix: 'Midterm' });
        var repFin = collectSubItems(['AF', 'AG', 'AH', 'AI', 'AJ', 'AK', 'AL', 'AM', 'AN', 'AO'], b10, b11, row, { prefix: 'Finals' });
        var reports = {
          items: repMid.items.concat(repFin.items),
          raw: round2(repMid.raw + repFin.raw),
          max: round2(repMid.max + repFin.max)
        };
        var prMid = collectSubItems(['S', 'T', 'U', 'V', 'W'], b10, b11, row, { prefix: 'Midterm' });
        var prFin = collectSubItems(['AS', 'AT', 'AU', 'AV', 'AW'], b10, b11, row, { prefix: 'Finals' });
        var practicals = {
          items: prMid.items.concat(prFin.items),
          raw: round2(prMid.raw + prFin.raw),
          max: round2(prMid.max + prFin.max)
        };
        labDetailBySn[sn2] = { L: lAtt, M: reports, N: practicals };
      });
    }

    // Parse explicit INC / DRP / UW overrides from Grading Sheet tab (if present alongside Consolidated)
    var gsOverrideBySn = Object.create(null);
    if (gradingSheetKey && entries.has(gradingSheetKey)) {
      var gsRows2 = parseSheetRowMap(textDec.decode(entries.get(gradingSheetKey)));
      var gsHeaderRow = 17;
      Object.keys(gsRows2).forEach(function (rk) {
        var rNum = parseInt(rk, 10);
        if (rNum <= 25 && gsRows2[rNum] && String(gsRows2[rNum].B || '').toLowerCase().indexOf('student number') >= 0) {
          gsHeaderRow = rNum;
        }
      });
      Object.keys(gsRows2).forEach(function (rk) {
        var rNum = parseInt(rk, 10);
        if (rNum <= gsHeaderRow) return;
        var row = gsRows2[rNum];
        var snG = normalizeId(row.B || '');
        if (!snG || !/^\d{5,}$/.test(snG)) return;
        var ovGrade = formatGradeValue_(row.C || '');
        if (ovGrade === 'INC' || ovGrade === 'DRP' || ovGrade === 'UW') {
          gsOverrideBySn[snG] = {
            transmuted: ovGrade,
            remarks: String(row.E || '').trim()
          };
        }
      });
    }

    var xml = textDec.decode(entries.get(sheetKey));
    var headerRow9 = Object.create(null);
    function parseHeaderMeta(rawLabel, fallbackLabel, fallbackWeight) {
      var s = String(rawLabel || '').trim();
      if (!s) return { label: fallbackLabel, weight: fallbackWeight };
      var wm = s.match(/\((\d+(?:\.\d+)?)%\)/);
      var w = wm ? parseFloat(wm[1]) : fallbackWeight;
      var clean = s.replace(/\s*\(\d+(?:\.\d+)?%\)\s*/, '').trim() || fallbackLabel;
      return { label: clean, weight: w };
    }

    for (var r of xml.matchAll(/<row\b[^>]*r="(\d+)"[^>]*>([\s\S]*?)<\/row>/g)) {
      var rowNum = parseInt(r[1], 10);
      var colMap = Object.create(null);
      for (var c of r[2].matchAll(/<c\b([^>]*)>([\s\S]*?)<\/c>/g)) {
        var attrs = c[1], inner = c[2];
        var ref = (attrs.match(/r="([A-Z]+)\d+"/) || [])[1] || '';
        var t = (attrs.match(/t="([^"]+)"/) || [])[1] || '';
        var vM = inner.match(/<v>([\s\S]*?)<\/v>/);
        var isM = inner.match(/<is>([\s\S]*?)<\/is>/);
        var val = '';
        if (t === 's' && vM) val = sharedStrings[parseInt(vM[1], 10)] || '';
        else if (isM) val = stripTags(isM[1]);
        else if (vM) val = vM[1].trim();
        if (ref) colMap[ref] = val;
      }
      if (rowNum === 9) { headerRow9 = colMap; continue; }
      if (rowNum <= 4 && !courseCode) {
        var cm = Object.values(colMap).join(' ').match(/\b([A-Z]{3,5}\s*\d{2,3}[A-Z]?)\b/);
        if (cm) courseCode = cm[1].replace(/\s+/, ' ');
      }
      if (rowNum < 10) continue;
      var sn = normalizeId(colMap.C || '');
      if (!sn || !/^\d{5,}$/.test(sn)) continue;
      var r2 = function (v) { var n = parseFloat(v); return isNaN(n) ? '' : String(Math.round(n * 100) / 100); };
      var numOrNull = function (v) { var n = parseFloat(v); return isNaN(n) ? null : Math.round(n * 100) / 100; };

      var lecDefs = [
        ['D', 'Attendance', 10],
        ['E', 'Class Participation', 10],
        ['F', 'Quizzes / Long Exams', 15],
        ['G', 'Outputs / Portfolio', 25],
        ['H', 'Midterm Exam', 20],
        ['I', 'Final Exam', 20]
      ];
      var labDefs = [
        ['L', 'Lab Attendance / Participation', 20],
        ['M', 'Laboratory Reports', 50],
        ['N', 'Practical Exam', 30]
      ];
      var lecDet = lecDetailBySn[sn] || {};
      var lecItems = [];
      lecDefs.forEach(function (d) {
        var sc = numOrNull(colMap[d[0]]);
        if (sc === null) return;
        var meta = parseHeaderMeta(headerRow9[d[0]], d[1], d[2]);
        var entry = { label: meta.label, weight: meta.weight, score: sc };
        var det = lecDet[d[0]];
        if (det && det.max > 0) {
          entry.raw = det.raw;
          entry.max = det.max;
          if (det.items && det.items.length) entry.items = det.items;
        }
        lecItems.push(entry);
      });
      var labDet = labDetailBySn[sn] || {};
      var labItems = [];
      labDefs.forEach(function (d) {
        var sc = numOrNull(colMap[d[0]]);
        if (sc === null) return;
        var meta = parseHeaderMeta(headerRow9[d[0]], d[1], d[2]);
        var entry = { label: meta.label, weight: meta.weight, score: sc };
        var det = labDet[d[0]];
        if (det && det.max > 0) {
          entry.raw = det.raw;
          entry.max = det.max;
          if (det.items && det.items.length) entry.items = det.items;
        }
        labItems.push(entry);
      });

      var breakdown = (lecItems.length || labItems.length) ? {
        lectureTotal: numOrNull(colMap.J),
        lectureWeighted: numOrNull(colMap.K),
        labTotal: numOrNull(colMap.O),
        labWeighted: numOrNull(colMap.P),
        lectureItems: lecItems,
        labItems: labItems
      } : null;

      var avgFallback = function () {
        var j = parseFloat(colMap.J);
        var o = parseFloat(colMap.O);
        if (!isNaN(j) && !isNaN(o)) return r2(j * 0.6 + o * 0.4);
        return '';
      };

      var gsOv = gsOverrideBySn[sn] || null;
      gradesByStudent.set(sn, {
        lastName: extractLastName(colMap.B || ''),
        lecture: r2(colMap.J || colMap.K || ''),
        laboratory: r2(colMap.O || colMap.P || ''),
        midterm: r2(colMap.H || ''),
        finals: r2(colMap.I || ''),
        finalGrade: r2(colMap.T || '') || avgFallback(),
        transmuted: gsOv ? gsOv.transmuted : formatGradeValue_(colMap.V || colMap.U || ''),
        remarks: (gsOv && gsOv.remarks) ? gsOv.remarks : (colMap.S || colMap.Z || ''),
        breakdown: breakdown
      });
    }
    return { courseCode: courseCode, gradesByStudent: gradesByStudent };
  }

  var HOLIDAY_TEXT_RE = /\b(HOLIDAY|NO\s*CLASS(?:ES)?|SUSPEND(?:ED)?|CANCEL(?:LED|ED)?|BREAK|VACATION|TYPHOON|WEATHER|ASYNC(?:HRONOUS)?|EXAM\s*WEEK|UNIVERSITY\s*(?:WEEK|DAY|FOUNDATION)|FOUNDATION\s*DAY|NON[- ]?WORKING)\b/i;

  function isVerticallyMergedCell(cellXml) {
    return /<w:vMerge\b/i.test(String(cellXml || ''));
  }

  function hasNonWhiteShading(cellXml) {
    var m = String(cellXml || '').match(/<w:shd\b[^>]*w:fill="([^"]+)"/i);
    if (!m || !m[1]) return false;
    var fill = m[1].trim().toLowerCase();
    return fill !== '' && fill !== 'auto' && fill !== 'ffffff' && fill !== '000000';
  }

  /**
   * Inspects student data rows (rows 2..N) for a single attendance date column
   * to detect holidays or no-class markers directly from the .docx XML:
   *  1. Vertically merged column (<w:vMerge w:val="restart"/> + continuation cells)
   *  2. Class-wide holiday/no-class text (HOLIDAY, NO CLASS, SUSPENDED, etc.)
   *  3. Column-wide non-white cell shading (>= 80% of rows shaded, no drawings)
   *  4. Fallback to PH_HOLIDAYS calendar table
   * @param {Array<Array<string>>} dataRowCells
   * @param {number} colIdx
   * @param {string} phFallback
   * @returns {{ status: string, reason: string }}
   */
  function detectDocxColumnHoliday(dataRowCells, colIdx, phFallback) {
    var totalChecked = 0;
    var vMergeRestart = 0;
    var vMergeCont = 0;
    var shadedCount = 0;
    var drawingCount = 0;
    var mergedText = '';
    var holidayText = '';

    for (var r = 0; r < dataRowCells.length; r++) {
      var cells = dataRowCells[r];
      if (!cells || colIdx >= cells.length) continue;
      var cellXml = cells[colIdx];
      totalChecked++;
      if (/<w:drawing\b/i.test(cellXml)) drawingCount++;
      var vm = cellXml.match(/<w:vMerge(?:\s+w:val="([^"]+)")?\s*\/?>/i);
      if (vm) {
        if (vm[1] && vm[1].toLowerCase() === 'restart') vMergeRestart++;
        else vMergeCont++;
      }
      if (hasNonWhiteShading(cellXml)) shadedCount++;
      var txt = stripTags(cellXml);
      if (txt) {
        if (vm && !mergedText) mergedText = txt;
        if (!holidayText && HOLIDAY_TEXT_RE.test(txt)) holidayText = txt;
      }
    }

    // 1. Vertically merged column spanning student rows (classic Word holiday merge)
    if (vMergeRestart >= 1 && vMergeCont >= 1) {
      return {
        status: 'NO CLASS',
        reason: mergedText || holidayText || phFallback || 'No Class (merged in document)'
      };
    }
    // 2. Explicit class-wide holiday/no-class text in column cells (no student signatures present)
    if (holidayText && drawingCount === 0) {
      return { status: 'NO CLASS', reason: holidayText };
    }
    // 3. Column-wide shading across >= 80% of student rows (no student signatures present)
    if (totalChecked >= 2 && drawingCount === 0 && shadedCount >= Math.ceil(totalChecked * 0.8)) {
      return { status: 'NO CLASS', reason: phFallback || 'No Class (shaded in document)' };
    }
    // 4. Standard PH holiday fallback
    if (phFallback) {
      return { status: 'NO CLASS', reason: phFallback };
    }
    return { status: 'ACTIVE', reason: '' };
  }

  async function parseAttendanceDocx(sec, month, file) {
    var entries = await readZip(await file.arrayBuffer());
    if (!entries.has('word/document.xml')) return [];
    var xml = textDec.decode(entries.get('word/document.xml'));
    var tables = Array.from(xml.matchAll(/<w:tbl\b[\s\S]*?<\/w:tbl>/g));
    if (tables.length < 2) return [];
    var rows = Array.from(tables[1][0].matchAll(/<w:tr\b[\s\S]*?<\/w:tr>/g));
    if (rows.length < 2) return [];

    var weekByCol = [];
    for (var c of rows[0][0].matchAll(/<w:tc\b[\s\S]*?<\/w:tc>/g)) {
      var spM = c[0].match(/w:gridSpan\s+w:val="(\d+)"/);
      var span = spM ? parseInt(spM[1], 10) : 1;
      var txt = stripTags(c[0]).toUpperCase();
      for (var s = 0; s < span; s++) weekByCol.push(txt);
    }
    var r1 = Array.from(rows[1][0].matchAll(/<w:tc\b[\s\S]*?<\/w:tc>/g)).map(function (c) { return stripTags(c[0]); });
    var dataRowCells = [];
    for (var dr = 2; dr < rows.length; dr++) {
      dataRowCells.push(Array.from(rows[dr][0].matchAll(/<w:tc\b[\s\S]*?<\/w:tc>/g)).map(function (c) { return c[0]; }));
    }
    var docType = 'ATTENDANCE_' + month.toUpperCase();
    var shortMon = month.slice(0, 3);
    var seen = {};
    var out = [];

    for (var colIdx = 3; colIdx < r1.length; colIdx++) {
      var day = r1[colIdx];
      if (!/^\d{1,2}$/.test(day)) continue;
      var wk = (weekByCol[colIdx] && /^WEEK\s+\d+/.test(weekByCol[colIdx])) ? weekByCol[colIdx].replace(/^WEEK\s+/, 'W') : 'W?';
      seen[day] = (seen[day] || 0) + 1;
      var totalOcc = r1.slice(3).filter(function (x) { return x === day; }).length;
      var dateLabel = totalOcc > 1 ? (shortMon + ' ' + day + (seen[day] === 1 ? ' (Lec)' : ' (Lab)')) : (shortMon + ' ' + day);
      var phFallback = PH_HOLIDAYS[month.toUpperCase() + ':' + day] || '';
      var detected = detectDocxColumnHoliday(dataRowCells, colIdx, phFallback);
      out.push({
        section: sec,
        docType: docType,
        month: month,
        week: wk,
        colIndex: colIdx,
        dateLabel: dateLabel,
        status: detected.status,
        reason: detected.reason
      });
    }
    return out;
  }

  /**
   * Parses an entire `SCHOOL FILES` folder dropped via <input webkitdirectory>.
   * @param {FileList|File[]} fileList
   * @param {{ generateInitialPins?: boolean }} opts
   */
  async function parseSchoolFilesFolder(fileList, opts) {
    var genPins = Boolean(opts && (opts.generateInitialPins || opts.generatePins));
    var files = Array.from(fileList || []);
    var bySection = new Map();

    files.forEach(function (f) {
      var rel = (f.webkitRelativePath || f.name).replace(/\\/g, '/');
      var parts = rel.split('/');
      // Expected: <Root>/<Section>/<Category>/<File>
      var idx = parts.findIndex(function (p) { return p === 'CEIT_Forms' || p === 'Attendance' || p === 'Grades'; });
      if (idx < 1) return;
      var sec = parts[idx - 1];
      var cat = parts[idx];
      if (!bySection.has(sec)) bySection.set(sec, { CEIT_Forms: [], Attendance: [], Grades: [] });
      bySection.get(sec)[cat].push(f);
    });

    var sections = Array.from(bySection.keys()).sort();
    var students = [];
    var grades = [];
    var attendance = [];
    var seen = new Set();
    var usedCodes = new Set();
    var months = [
      'August', 'September', 'October', 'November', 'December', 'January',
      'February', 'March', 'April', 'May', 'June', 'July'
    ];

    for (var si = 0; si < sections.length; si++) {
      var sec = sections[si];
      var bucket = bySection.get(sec);

      // Attendance schedule (all 12 months for 1st Sem, 2nd Sem, and Midyear/Summer)
      for (var mi = 0; mi < months.length; mi++) {
        var m = months[mi];
        var attFile = bucket.Attendance.find(function (f) {
          return new RegExp('_' + m + '\\.docx$', 'i').test(f.name) && !/S_AUGUST_ATTENDANCE_SHEET/i.test(f.name);
        });
        if (attFile) {
          var rows = await parseAttendanceDocx(sec, m, attFile);
          rows.forEach(function (r) { attendance.push(r); });
        }
      }

      // Grades xlsx (supports GRADING_SHEET*.xlsx and any Lecture-only .xlsx inside Grades/)
      var xlsxFiles = bucket.Grades.filter(function (f) { return /\.xlsx$/i.test(f.name) && f.name.indexOf('~$') !== 0; });
      var xlsxList = [];
      for (var xi = 0; xi < xlsxFiles.length; xi++) {
        xlsxList.push(await parseGradesXlsx(xlsxFiles[xi]));
      }
      if (!xlsxList.length) {
        xlsxList.push({ courseCode: sec, gradesByStudent: new Map() });
      }

      // Roster docx
      var sylFile = bucket.CEIT_Forms.find(function (f) { return /SYLLABUS_ACCEPTANCE\.docx$/i.test(f.name); });
      var roster = sylFile ? await parseRosterDocx(sylFile) : [];
      var nameBySn = new Map();
      roster.forEach(function (r) { nameBySn.set(r.studentNumber, r.lastName); });
      xlsxList.forEach(function (xlsxData) {
        xlsxData.gradesByStudent.forEach(function (g, sn) {
          if (!nameBySn.has(sn) || !nameBySn.get(sn)) nameBySn.set(sn, g.lastName || '');
        });
      });

      var aliasBySn = new Map();
      students.forEach(function (st) { aliasBySn.set(st.studentNumber, st.aliasCode); });
      var seenGradeKeys = new Set();

      nameBySn.forEach(function (lastName, sn) {
        var aliasCode = aliasBySn.get(sn);
        if (!seen.has(sn)) {
          seen.add(sn);
          aliasCode = randomStudentCode(usedCodes);
          aliasBySn.set(sn, aliasCode);
          var pin = genPins ? randomSixDigitPin() : '';
          students.push({
            studentNumber: sn,
            aliasCode: aliasCode,
            section: sec,
            lastName: lastName,
            initialPin: pin
          });
        }
        xlsxList.forEach(function (xlsxData) {
          var course = xlsxData.courseCode || sec;
          var gKey = sn + '::' + sec + '::' + course;
          if (seenGradeKeys.has(gKey)) return;
          seenGradeKeys.add(gKey);
          var g = xlsxData.gradesByStudent.get(sn) || {};
          grades.push({
            studentNumber: sn,
            aliasCode: aliasCode,
            section: sec,
            courseCode: course,
            lecture: g.lecture || '',
            laboratory: g.laboratory || '',
            midterm: g.midterm || '',
            finals: g.finals || '',
            finalGrade: g.finalGrade || '',
            transmuted: g.transmuted || '',
            remarks: g.remarks || '',
            breakdown: g.breakdown || null
          });
        });
      });
    }

    return { sections: sections, students: students, grades: grades, attendance: attendance };
  }

  function buildDrawingXml(rId, docPrId) {
    var cx = 820000, cy = 275000;
    return '<w:r><w:drawing>' +
      '<wp:inline distT="0" distB="0" distL="0" distR="0" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing">' +
      '<wp:extent cx="' + cx + '" cy="' + cy + '"/>' +
      '<wp:docPr id="' + docPrId + '" name="Signature ' + docPrId + '"/>' +
      '<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">' +
      '<a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">' +
      '<pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">' +
      '<pic:nvPicPr><pic:cNvPr id="' + docPrId + '" name="sig_' + docPrId + '.png"/><pic:cNvPicPr/></pic:nvPicPr>' +
      '<pic:blipFill><a:blip r:embed="' + rId + '" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>' +
      '<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="' + cx + '" cy="' + cy + '"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>' +
      '</pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>';
  }

  async function stampDocx(arrayBuffer, stamps) {
    var entries = await readZip(arrayBuffer);
    if (!entries.has('word/document.xml')) return { stampedCount: 0, bytes: new Uint8Array(arrayBuffer) };

    var docXml = textDec.decode(entries.get('word/document.xml'));
    var relsXml = entries.has('word/_rels/document.xml.rels')
      ? textDec.decode(entries.get('word/_rels/document.xml.rels'))
      : '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>';
    var ctXml = entries.has('[Content_Types].xml') ? textDec.decode(entries.get('[Content_Types].xml')) : '';
    if (ctXml && !/Extension="png"/i.test(ctXml)) {
      ctXml = ctXml.replace(/<Types([^>]*)>/, '<Types$1><Default Extension="png" ContentType="image/png"/>');
    }

    var maxRid = 100;
    for (var m of relsXml.matchAll(/Id="rId(\d+)"/g)) maxRid = Math.max(maxRid, parseInt(m[1], 10));
    var nextDocPr = 9000;
    for (var dm of docXml.matchAll(/<wp:docPr\b[^>]*\bid="(\d+)"/g)) {
      nextDocPr = Math.max(nextDocPr, parseInt(dm[1], 10) + 1);
    }
    var stampedCount = 0;
    var stampedApprovalIds = [];
    var alreadyStampedApprovalIds = [];
    var skippedHolidayApprovalIds = [];

    var tables = Array.from(docXml.matchAll(/<w:tbl\b[\s\S]*?<\/w:tbl>/g));
    var targetTbl = null, colMap = {}, snIdx = -1;
    for (var ti = 0; ti < tables.length; ti++) {
      var rows = Array.from(tables[ti][0].matchAll(/<w:tr\b[\s\S]*?<\/w:tr>/g));
      if (!rows.length) continue;
      var hCells = Array.from(rows[0][0].matchAll(/<w:tc\b[\s\S]*?<\/w:tc>/g));
      var cmap = {};
      var sIdx = -1;
      hCells.forEach(function (hc, idx) {
        var h = normalizeHeader(stripTags(hc[0]));
        if (h) cmap[h] = idx;
        if (h.indexOf('STUDENT NUMBER') >= 0 || h === 'STUDENT NO.' || h === 'STUDENT NO') sIdx = idx;
      });
      if (sIdx >= 0) { targetTbl = tables[ti]; colMap = cmap; snIdx = sIdx; break; }
    }
    if (!targetTbl) return { stampedCount: 0, bytes: new Uint8Array(arrayBuffer) };

    var bySn = new Map();
    stamps.forEach(function (st) {
      var sid = normalizeId(st.studentNumber);
      var rawCk = String(st.cellKey || '').trim();
      var expM = rawCk.match(/\(C(\d+)\)\s*$/i);
      var tCol = expM ? parseInt(expM[1], 10) : (normalizeHeader(rawCk) in colMap ? colMap[normalizeHeader(rawCk)] : -1);
      if (!sid || tCol < 0 || !st.pngBytes) return;
      if (!bySn.has(sid)) bySn.set(sid, []);
      bySn.get(sid).push({ targetCol: tCol, pngBytes: st.pngBytes, approvalId: st.approvalId || '' });
    });

    var origTbl = targetTbl[0];
    var rIdx = 0;
    var newTbl = origTbl.replace(/<w:tr\b[\s\S]*?<\/w:tr>/g, function (rowXml) {
      if (rIdx++ === 0) return rowXml;
      var cells = Array.from(rowXml.matchAll(/<w:tc\b[\s\S]*?<\/w:tc>/g));
      if (cells.length <= snIdx) return rowXml;
      var rowSn = normalizeId(stripTags(cells[snIdx][0]));
      var list = bySn.get(rowSn);
      if (!list || !list.length) return rowXml;

      var byCol = new Map();
      list.forEach(function (it) { byCol.set(it.targetCol, it); });

      var cIdx = 0;
      return rowXml.replace(/<w:tc\b[\s\S]*?<\/w:tc>/g, function (cellXml) {
        var st = byCol.get(cIdx++);
        if (!st) return cellXml;
        // Guard against double-stamping a cell that already contains an embedded signature drawing
        if (/<w:drawing\b/i.test(cellXml)) {
          if (st.approvalId) alreadyStampedApprovalIds.push(st.approvalId);
          return cellXml;
        }
        // Guard against stamping into a vertically merged cell or holiday/no-class cell
        if (isVerticallyMergedCell(cellXml) || HOLIDAY_TEXT_RE.test(stripTags(cellXml))) {
          if (st.approvalId) skippedHolidayApprovalIds.push(st.approvalId);
          return cellXml;
        }
        maxRid++;
        nextDocPr++;
        var rId = 'rId' + maxRid;
        entries.set('word/media/sig_' + nextDocPr + '.png', st.pngBytes);
        var relTag = '<Relationship Id="' + rId + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/sig_' + nextDocPr + '.png"/>';
        if (relsXml.indexOf('</Relationships>') >= 0) {
          relsXml = relsXml.replace('</Relationships>', relTag + '</Relationships>');
        } else {
          relsXml = relsXml.replace(/<Relationships([^>]*)\/>/, '<Relationships$1>' + relTag + '</Relationships>');
        }
        var draw = buildDrawingXml(rId, nextDocPr);
        stampedCount++;
        if (st.approvalId) stampedApprovalIds.push(st.approvalId);
        if (cellXml.indexOf('</w:p>') >= 0) {
          var lp = cellXml.lastIndexOf('</w:p>');
          return cellXml.slice(0, lp) + draw + cellXml.slice(lp);
        }
        return cellXml.replace('</w:tc>', '<w:p>' + draw + '</w:p></w:tc>');
      });
    });

    if (stampedCount > 0) {
      docXml = docXml.slice(0, targetTbl.index) + newTbl + docXml.slice(targetTbl.index + origTbl.length);
      entries.set('word/document.xml', textEnc.encode(docXml));
      entries.set('word/_rels/document.xml.rels', textEnc.encode(relsXml));
      if (ctXml) entries.set('[Content_Types].xml', textEnc.encode(ctXml));
    }

    return {
      stampedCount: stampedCount,
      stampedApprovalIds: stampedApprovalIds,
      alreadyStampedApprovalIds: alreadyStampedApprovalIds,
      skippedHolidayApprovalIds: skippedHolidayApprovalIds,
      bytes: stampedCount > 0 ? await writeZip(entries) : new Uint8Array(arrayBuffer)
    };
  }

  function base64ToUint8(b64) {
    var bin = atob(String(b64 || ''));
    var out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  global.OoxmlBrowser = {
    readZip: readZip,
    writeZip: writeZip,
    extractLastName: extractLastName,
    parseGradesXlsx: parseGradesXlsx,
    parseAttendanceDocx: parseAttendanceDocx,
    detectDocxColumnHoliday: detectDocxColumnHoliday,
    parseSchoolFilesFolder: parseSchoolFilesFolder,
    stampDocx: stampDocx,
    base64ToUint8: base64ToUint8,
    DOC_TYPE_PATTERNS: DOC_TYPE_PATTERNS,
    PH_HOLIDAYS: PH_HOLIDAYS
  };
})(window);
