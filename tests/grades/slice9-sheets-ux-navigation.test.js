'use strict';

const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..', '..');

function createRichMockSpreadsheet() {
  const sheetOrder = [];
  const sheets = {};
  let nextGid = 100;
  let activeSheet = null;

  function makeSheet(name) {
    const gid = nextGid++;
    const data = [];
    const widths = {};
    let tabColor = null;
    let hasFilter = false;
    const validations = [];
    const sheetObj = {
      _name: name,
      _gid: gid,
      _data: data,
      _widths: widths,
      _getTabColor: () => tabColor,
      _hasFilter: () => hasFilter,
      _validations: validations,
      getName() { return name; },
      getSheetId() { return gid; },
      getLastRow() { return data.length; },
      setFrozenRows() {},
      setTabColor(c) { tabColor = c; },
      setColumnWidth(col, w) { widths[col] = w; },
      setRowHeight() {},
      getFilter() { return hasFilter ? {} : null; },
      getBandings() { return []; },
      appendRow(row) { data.push(row.slice()); },
      getRange(row, col, numRows, numCols) {
        const rangeRef = typeof row === 'string' ? row : `${row}:${col}`;
        return {
          getValues() {
            const out = [];
            for (let r = 0; r < numRows; r++) {
              const src = data[row - 1 + r] || [];
              const line = [];
              for (let c = 0; c < numCols; c++) {
                line.push(src[col - 1 + c] !== undefined ? src[col - 1 + c] : '');
              }
              out.push(line);
            }
            return out;
          },
          setValues(vals) {
            for (let r = 0; r < vals.length; r++) {
              const idx = row - 1 + r;
              while (data.length <= idx) data.push([]);
              for (let c = 0; c < vals[r].length; c++) {
                data[idx][col - 1 + c] = vals[r][c];
              }
            }
          },
          clearContent() {
            for (let r = 0; r < numRows; r++) {
              const idx = row - 1 + r;
              if (data[idx]) {
                for (let c = 0; c < numCols; c++) data[idx][col - 1 + c] = '';
              }
            }
          },
          createFilter() { hasFilter = true; },
          setWrap() { return this; },
          setVerticalAlignment() { return this; },
          setDataValidation(rule) { validations.push({ range: rangeRef, rule }); }
        };
      }
    };
    return sheetObj;
  }

  return {
    _sheets: sheets,
    _order: sheetOrder,
    _getActive: () => activeSheet,
    getSheetByName(name) { return sheets[name] || null; },
    insertSheet(name) {
      const sh = makeSheet(name);
      sheets[name] = sh;
      sheetOrder.push(name);
      return sh;
    },
    deleteSheet(sh) {
      delete sheets[sh._name];
      const idx = sheetOrder.indexOf(sh._name);
      if (idx >= 0) sheetOrder.splice(idx, 1);
    },
    setActiveSheet(sh) { activeSheet = sh; },
    moveActiveSheet(pos) {
      if (!activeSheet) return;
      const idx = sheetOrder.indexOf(activeSheet._name);
      if (idx >= 0) sheetOrder.splice(idx, 1);
      sheetOrder.splice(pos - 1, 0, activeSheet._name);
    },
    toast() {}
  };
}

function createGasContext(ss) {
  const propsStore = {};
  let lastSidebarTitle = '';
  let lastSidebarHtml = '';

  const context = vm.createContext({
    console, Date, Object, Array, Set, Map, JSON, String, Number, Boolean, RegExp, Error, Math, isNaN, parseInt, parseFloat,
    SpreadsheetApp: {
      getActiveSpreadsheet: () => ss,
      BorderStyle: { SOLID: 'SOLID' },
      newDataValidation: () => ({
        _vals: [],
        requireValueInList(v) { this._vals = v; return this; },
        setAllowInvalid() { return this; },
        build() { return { values: this._vals }; }
      }),
      getUi: () => ({
        showSidebar(htmlObj) {
          lastSidebarTitle = htmlObj._title;
          lastSidebarHtml = htmlObj._html;
        }
      })
    },
    HtmlService: {
      createHtmlOutput: (html) => ({
        _html: html,
        _title: '',
        setTitle(t) { this._title = t; return this; }
      })
    },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => propsStore[k] || null,
        setProperty: (k, v) => { propsStore[k] = String(v); }
      })
    },
    CacheService: {
      getScriptCache: () => ({ get: () => null, put() {}, remove() {} })
    },
    Utilities: {
      getUuid: () => crypto.randomUUID(),
      computeHmacSha256Signature: (msg, secret) => {
        const buf = crypto.createHmac('sha256', String(secret)).update(String(msg)).digest();
        return Array.from(buf).map((b) => (b > 127 ? b - 256 : b));
      },
      base64Encode: (bytes) => Buffer.from(bytes.map((b) => (b < 0 ? b + 256 : b))).toString('base64')
    }
  });

  const files = fs.readdirSync(path.join(ROOT, 'apps_script', 'grades')).filter((f) => /^\d{2}_[A-Za-z0-9_]+\.js$/.test(f)).sort();
  for (const file of files) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, 'apps_script', 'grades', file), 'utf8'), context, { filename: file });
  }
  return {
    ctx: context,
    getSidebar: () => ({ title: lastSidebarTitle, html: lastSidebarHtml })
  };
}

(function runSlice9Tests() {
  const ss = createRichMockSpreadsheet();
  // Seed an untouched empty default Sheet1 to verify automatic cleanup
  ss.insertSheet('Sheet1');
  const { ctx, getSidebar } = createGasContext(ss);

  const res = ctx.applyAllSystemUpgrades(ss);
  assert.strictEqual(res.ok, true, 'applyAllSystemUpgrades should succeed');

  // 1. Empty Sheet1 removed & canonical 11-tab order enforced
  assert.strictEqual(ss.getSheetByName('Sheet1'), null, 'Empty default Sheet1 should be removed');
  assert.deepStrictEqual(ss._order, [
    'Overview Dashboard',
    'How to Use & FAQ',
    'Settings',
    'Student Registry',
    'Grade Records',
    'Attendance Schedule',
    'Signature Approvals',
    'Public Showcase',
    'Feedback',
    'Archive Summary',
    'Audit Log'
  ]);
  assert.strictEqual(ss._getActive()._name, 'Overview Dashboard', 'Upgrade should land instructor on Overview Dashboard');

  // 2. Tab colors, column widths, and header filters applied
  assert.strictEqual(ss.getSheetByName('Overview Dashboard')._getTabColor(), '#059669');
  assert.strictEqual(ss.getSheetByName('Grade Records')._getTabColor(), '#0D9488');
  assert.strictEqual(ss.getSheetByName('Feedback')._getTabColor(), '#D97706');
  assert.strictEqual(ss.getSheetByName('Audit Log')._getTabColor(), '#64748B');
  assert.strictEqual(ss.getSheetByName('How to Use & FAQ')._widths[3], 560);
  assert.strictEqual(ss.getSheetByName('Feedback')._hasFilter(), true);
  assert.strictEqual(ss.getSheetByName('Student Registry')._hasFilter(), true);

  // 3. Overview Dashboard includes Unread Feedback KPI, VLOOKUP portal links, and clickable #gid= directory
  const ovData = ss.getSheetByName('Overview Dashboard')._data;
  const ovFlat = ovData.map((r) => r.join(' | ')).join('\n');
  assert.ok(ovFlat.includes('Unread Feedback'), 'Overview should include Unread Feedback KPI');
  assert.ok(ovFlat.includes("=COUNTIF('Feedback'!$G$2:$G$3000,\"NEW\")"), 'Unread Feedback KPI must use bounded range');
  assert.ok(ovFlat.includes('VLOOKUP("publicPortalUrl"'), 'Portal links should use VLOOKUP for row-order resilience');
  assert.ok(ovFlat.includes('#gid='), 'Tab directory should include clickable #gid= hyperlinks');

  // 4. Dropdown data validations applied to Settings and operational status columns
  assert.ok(ss.getSheetByName('Settings')._validations.length >= 5, 'Settings should have dropdown validations');
  assert.strictEqual(ss.getSheetByName('Feedback')._validations.length, 2);
  assert.deepStrictEqual(
    Array.from(ss.getSheetByName('Feedback')._validations[0].rule.values),
    ['Grade Inquiry', 'Bug Report', 'UI / Usability', 'Feature Idea', 'Other']
  );
  assert.deepStrictEqual(
    Array.from(ss.getSheetByName('Feedback')._validations[1].rule.values),
    ['NEW', 'REVIEWED', 'DONE']
  );

  // 5. Allowlisted tab navigation (navigateToSheet) rejects unknown tabs and activates valid tabs
  const badNav = ctx.navigateToSheet('NotARealSheet');
  assert.strictEqual(badNav.ok, false);
  const goodNav = ctx.navigateToSheet('Feedback');
  assert.strictEqual(goodNav.ok, true);
  assert.strictEqual(ss._getActive()._name, 'Feedback');

  // 6. Navigation Sidebar renders cleanly with public navigateToSheet callback and zero emojis
  ctx.showNavigationSidebar();
  const sb = getSidebar();
  assert.strictEqual(sb.title, 'Grade Portal Navigator');
  assert.ok(sb.html.includes('.navigateToSheet(name)'), 'Sidebar must call public navigateToSheet (no trailing underscore)');
  assert.ok(sb.html.includes('How to Use &amp; FAQ'), 'Sidebar should list How to Use & FAQ');
  assert.strictEqual(/[\u{1F300}-\u{1FAFF}]/u.test(sb.html), false, 'Sidebar must contain zero decorative emojis');

  console.log('PASS: tests/slice9-sheets-ux-navigation.test.js (all Sheets UX, navigation hub, dropdown & sidebar checks passed)');
})();
