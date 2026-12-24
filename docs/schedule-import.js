/**
 * Zero-CDN browser parser for CvSU VPAA-QF-11 Faculty Class Schedule (.xlsx).
 * Uses native DecompressionStream('deflate-raw') + DOMParser so the raw .xlsx
 * never leaves the instructor's device.
 */
(function () {
  "use strict";

  async function unzipXlsx(arrayBuffer) {
    const view = new DataView(arrayBuffer);
    const bytes = new Uint8Array(arrayBuffer);
    let eocdOffset = -1;
    for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65558); i--) {
      if (view.getUint32(i, true) === 0x06054b50) {
        eocdOffset = i;
        break;
      }
    }
    if (eocdOffset < 0) throw new Error("Not a valid .xlsx (ZIP) file.");
    const cdOffset = view.getUint32(eocdOffset + 16, true);
    const cdEntries = view.getUint16(eocdOffset + 10, true);
    const dec = new TextDecoder();
    const files = {};
    let pos = cdOffset;
    for (let n = 0; n < cdEntries; n++) {
      if (view.getUint32(pos, true) !== 0x02014b50) break;
      const method = view.getUint16(pos + 10, true);
      const compSize = view.getUint32(pos + 20, true);
      const nameLen = view.getUint16(pos + 28, true);
      const extraLen = view.getUint16(pos + 30, true);
      const commentLen = view.getUint16(pos + 32, true);
      const lfhOffset = view.getUint32(pos + 42, true);
      const name = dec.decode(bytes.subarray(pos + 46, pos + 46 + nameLen));
      pos += 46 + nameLen + extraLen + commentLen;

      if (!/^xl\/(sharedStrings\.xml|workbook\.xml|_rels\/workbook\.xml\.rels|worksheets\/sheet\d+\.xml)$/.test(name)) {
        continue;
      }
      const lfhNameLen = view.getUint16(lfhOffset + 26, true);
      const lfhExtraLen = view.getUint16(lfhOffset + 28, true);
      const dataStart = lfhOffset + 30 + lfhNameLen + lfhExtraLen;
      const slice = bytes.subarray(dataStart, dataStart + compSize);
      if (method === 0) {
        files[name] = dec.decode(slice);
      } else if (method === 8) {
        const ds = new DecompressionStream("deflate-raw");
        const writer = ds.writable.getWriter();
        writer.write(slice);
        writer.close();
        const outBuf = await new Response(ds.readable).arrayBuffer();
        files[name] = dec.decode(outBuf);
      }
    }
    return files;
  }

  function colLettersToIndex(ref) {
    const m = String(ref || "").match(/^([A-Z]+)/i);
    if (!m) return 0;
    const s = m[1].toUpperCase();
    let idx = 0;
    for (let i = 0; i < s.length; i++) idx = idx * 26 + (s.charCodeAt(i) - 64);
    return idx;
  }

  function parseXml(xmlStr) {
    return new DOMParser().parseFromString(xmlStr, "application/xml");
  }

  function parseSharedStrings(xmlStr) {
    if (!xmlStr) return [];
    const doc = parseXml(xmlStr);
    const sis = doc.getElementsByTagName("si");
    const out = [];
    for (let i = 0; i < sis.length; i++) {
      const ts = sis[i].getElementsByTagName("t");
      let buf = "";
      for (let j = 0; j < ts.length; j++) buf += ts[j].textContent || "";
      out.push(buf);
    }
    return out;
  }

  function parseSheetGrid(xmlStr, shared) {
    const doc = parseXml(xmlStr);
    const rows = doc.getElementsByTagName("row");
    const grid = {};
    let maxRow = 0;
    for (let i = 0; i < rows.length; i++) {
      const rNum = Number(rows[i].getAttribute("r") || 0);
      if (rNum > maxRow) maxRow = rNum;
      const cells = rows[i].getElementsByTagName("c");
      for (let j = 0; j < cells.length; j++) {
        const c = cells[j];
        const cRef = c.getAttribute("r") || "";
        const cIdx = colLettersToIndex(cRef);
        const type = c.getAttribute("t") || "";
        let val = "";
        if (type === "s") {
          const v = c.getElementsByTagName("v")[0];
          const si = v ? Number(v.textContent) : -1;
          val = si >= 0 && si < shared.length ? shared[si] : "";
        } else if (type === "inlineStr") {
          const t = c.getElementsByTagName("t")[0];
          val = t ? t.textContent || "" : "";
        } else {
          const v = c.getElementsByTagName("v")[0];
          val = v ? v.textContent || "" : "";
        }
        if (val) {
          if (!grid[rNum]) grid[rNum] = {};
          grid[rNum][cIdx] = String(val).trim();
        }
      }
    }
    return { grid, maxRow };
  }

  function extractSectionsFromGrid(parsed) {
    const { grid, maxRow } = parsed;
    const dayCols = [];
    let headerRow = 0;
    for (let r = 1; r <= Math.min(maxRow, 40); r++) {
      const row = grid[r];
      if (!row) continue;
      const cols = [];
      Object.keys(row).forEach((ck) => {
        const v = String(row[ck] || "").trim().toUpperCase();
        if (/^(MONDAY|TUESDAY|WEDNESDAY|THURSDAY|FRIDAY|SATURDAY|SUNDAY)$/.test(v)) {
          cols.push(Number(ck));
        }
      });
      if (cols.length >= 3) {
        headerRow = r;
        dayCols.push(...cols.sort((a, b) => a - b));
        break;
      }
    }
    if (!headerRow || !dayCols.length) return [];

    // Find end row before bottom summary/signature block (VPAA-QF-11 Row 48: Subject | Course/Yr/Sec | Contact Hours)
    let endRow = maxRow;
    for (let r = headerRow + 1; r <= maxRow; r++) {
      const row = grid[r];
      if (!row) continue;
      const lineText = Object.values(row).join(" ").toUpperCase();
      if (/\b(COURSE\s*\/\s*YR\s*\/\s*SEC|CONTACT\s+HOURS|NUMBER\s+OF\s+STUDENTS|CONFORME|TOTAL\s+NO\.?\s+OF|PREPARED\s+BY|REVIEWED\s+BY|RECOMMENDING\s+APPROVAL|CLASS\s+SCHEDULE\s+SUMMARY)\b/.test(lineText)) {
        endRow = r - 1;
        break;
      }
    }

    const secMap = {};
    const CRS_RE = /^([A-Z]{3,4}\s*\d{2,3}[A-Z]?)(?:\s*\((LEC|LAB)\))?$/i;
    const SEC_RE = /\b((?:BS)?(?:CS|IT|IS|CE|EE|CPE|IE|ME|ECE|BM|HR|TM)\s*\d-\d[A-Z]?)\b/i;
    function canonSecKey(s) {
      return String(s || "").toUpperCase().replace(/^BS(?=(?:CS|IT|IS|CE|EE|CPE|IE|ME|ECE|BM|HR|TM))/, "").replace(/[^A-Z0-9]/g, "");
    }

    for (let ci = 0; ci < dayCols.length; ci++) {
      const col = dayCols[ci];
      let cur = null;
      for (let r = headerRow + 1; r <= endRow; r++) {
        const val = (grid[r] && grid[r][col]) || "";
        if (!val) continue;
        const up = val.toUpperCase().replace(/\s+/g, " ").trim();
        const mCrs = up.match(CRS_RE);
        if (mCrs) {
          cur = {
            courseCode: mCrs[1].replace(/\s+/g, " ").trim(),
            lec: /\bLEC\b/.test(up),
            lab: /\bLAB\b/.test(up),
          };
          continue;
        }
        if (!cur) continue;
        if (/\bLEC\b/.test(up)) cur.lec = true;
        if (/\bLAB\b/.test(up)) cur.lab = true;
        const mSec = up.match(SEC_RE);
        if (mSec) {
          const sec = mSec[1].replace(/\s+/g, " ").trim();
          const key = `${canonSecKey(sec)}|${cur.courseCode.replace(/[^A-Z0-9]/g, "")}`;
          if (!secMap[key]) secMap[key] = { section: sec, courseCode: cur.courseCode, lec: false, lab: false };
          secMap[key].lec = secMap[key].lec || cur.lec;
          secMap[key].lab = secMap[key].lab || cur.lab;
        }
      }
    }

    return Object.values(secMap)
      .map((d) => ({
        section: d.section,
        courseCode: d.courseCode,
        classMode: d.lec && d.lab ? "LECTURE_LAB" : d.lab ? "LAB_ONLY" : "LECTURE_ONLY",
      }))
      .sort((a, b) => a.section.localeCompare(b.section) || a.courseCode.localeCompare(b.courseCode));
  }

  async function readScheduleWorkbook(arrayBuffer) {
    if (typeof DecompressionStream === "undefined") {
      throw new Error("Your browser does not support in-browser .xlsx reading. Use the Google Sheets menu option instead.");
    }
    const files = await unzipXlsx(arrayBuffer);
    const shared = parseSharedStrings(files["xl/sharedStrings.xml"] || "");
    const wbDoc = parseXml(files["xl/workbook.xml"] || "<workbook/>");
    const relsDoc = parseXml(files["xl/_rels/workbook.xml.rels"] || "<Relationships/>");
    const targetByRid = {};
    const rels = relsDoc.getElementsByTagName("Relationship");
    for (let i = 0; i < rels.length; i++) {
      targetByRid[rels[i].getAttribute("Id")] = "xl/" + String(rels[i].getAttribute("Target") || "").replace(/^\/+/, "");
    }
    const sheets = [];
    const sheetEls = wbDoc.getElementsByTagName("sheet");
    for (let i = 0; i < sheetEls.length; i++) {
      const name = sheetEls[i].getAttribute("name") || `Sheet ${i + 1}`;
      const rid = sheetEls[i].getAttribute("r:id") || sheetEls[i].getAttributeNS("http://schemas.openxmlformats.org/officeDocument/2006/relationships", "id") || "";
      const path = targetByRid[rid];
      if (!path || !files[path]) continue;
      const sections = extractSectionsFromGrid(parseSheetGrid(files[path], shared));
      sheets.push({ name, sections });
    }
    return sheets;
  }

  window.CvsuScheduleImport = { readScheduleWorkbook, extractSectionsFromGrid };
})();
