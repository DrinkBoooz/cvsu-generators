// @ts-check
const { test, expect } = require('@playwright/test');

const API_A = 'https://script.google.com/macros/s/AKfycbxSYNTHETICATTENDANCE_A_0000000000001/exec';
const API_B = 'https://script.google.com/macros/s/AKfycbxSYNTHETICATTENDANCE_B_0000000000002/exec';

const SYNTH_SNAP = {
  ok: true,
  status: 'OK',
  classTitle: 'AY 2026-2027 - All Sections',
  classId: 'CVSU-ALL-2026',
  classMode: 'LECTURE_LAB',
  sections: [
    { section: 'BSCS 1-1', courseCode: 'GNED 01', classMode: 'LECTURE_ONLY' },
    { section: 'BSCS 1-2', courseCode: 'ITEC 50L', classMode: 'LAB_ONLY' },
    { section: 'BSCS 1-4', courseCode: 'DCIT 21', classMode: 'LECTURE_LAB' },
  ],
  sectionModes: {
    BSCS11: 'LECTURE_ONLY',
    BSCS12: 'LAB_ONLY',
    BSCS14: 'LECTURE_LAB',
  },
  roster: {
    '202600001': ['ALPHA, STUDENT ONE', 'BSCS 1-1', '2026-00001'],
    '202600002': ['BETA, STUDENT TWO', 'BSCS 1-2', '2026-00002'],
    '202600003': ['GAMMA, STUDENT THREE', 'BSCS 1-4', '2026-00003'],
  },
  rosterByIdSection: {
    '202600001|BSCS11': ['ALPHA, STUDENT ONE', 'BSCS 1-1', '2026-00001'],
    '202600002|BSCS12': ['BETA, STUDENT TWO', 'BSCS 1-2', '2026-00002'],
    '202600003|BSCS14': ['GAMMA, STUDENT THREE', 'BSCS 1-4', '2026-00003'],
  },
  records: [],
  seen: {},
};

const SYNTH_PASS_A = {
  ok: true,
  status: 'OK',
  classTitle: 'AY 2026-2027 - All Sections',
  classId: 'CVSU-ALL-2026',
  studentId: '2026-00001',
  fullName: 'ALPHA, STUDENT ONE',
  section: 'BSCS 1-1',
  totpSeed: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
  totpPeriodSec: 30,
  tokenMode: 'HYBRID',
};

test.describe('CvSU Attendance & QR Pass E2E Suite', () => {
  test('A-UI-01: Invalid or missing ?api= blocks login and lookup with role=alert', async ({ page }) => {
    await page.goto('/index.html');
    await expect(page.locator('#apiErrorBox')).toBeVisible();
    await expect(page.locator('#loginBtn')).toBeDisabled();

    await page.goto('/pass.html?api=https://evil.example/exec');
    await expect(page.locator('#passErrorBox')).toBeVisible();
    await expect(page.locator('#lookupBtn')).toBeDisabled();

    // Google Workspace domain URLs (/a/cvsu.edu.ph/macros/s/<id>/exec) must be accepted
    const wsUrl = 'https://script.google.com/a/cvsu.edu.ph/macros/s/AKfycbxSYNTHETICWORKSPACE00000000000001/exec';
    await page.goto('/pass.html?api=' + encodeURIComponent(wsUrl));
    await expect(page.locator('#passErrorBox')).toBeHidden();
    await expect(page.locator('#lookupBtn')).toBeEnabled();

    // Path-traversal / /dev URLs must stay blocked
    await page.goto('/pass.html?api=' + encodeURIComponent('https://script.google.com/a/cvsu.edu.ph/macros/s/AKfycbxTEST/dev'));
    await expect(page.locator('#passErrorBox')).toBeVisible();
    await expect(page.locator('#lookupBtn')).toBeDisabled();

    // Unified ?id=<DEPLOYMENT_ID> format (matching Grade Consultation Portal) must be accepted
    await page.goto('/pass.html?id=AKfycbxSYNTHETICATTENDANCE_ID_00000000001');
    await expect(page.locator('#passErrorBox')).toBeHidden();
    await expect(page.locator('#lookupBtn')).toBeEnabled();

    // Invalid ?id= must stay blocked
    await page.goto('/pass.html?id=INVALID_SHORT');
    await expect(page.locator('#passErrorBox')).toBeVisible();
    await expect(page.locator('#lookupBtn')).toBeDisabled();
  });

  test('A-UI-02/03/04: Student Pass rotating QR, Switch student clear, and ?api= multi-class isolation', async ({ page }) => {
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));

    await page.route('https://script.google.com/**', (route) => {
      const body = JSON.parse(route.request().postData() || '{}');
      if (body.action === 'ping') {
        const isB = route.request().url().includes('_B_');
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            ok: true,
            status: 'OK',
            classTitle: isB ? 'Class B' : 'AY 2026-2027 - All Sections',
            sections: isB ? [] : ['BSCS 1-1', 'BSCS 1-2', 'BSCS 1-4'],
          }),
        });
      }
      if (body.action === 'lookupPass') {
        const isB = route.request().url().includes('_B_');
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(Object.assign({}, SYNTH_PASS_A, isB ? { studentId: '2026-00002', fullName: 'BETA, STUDENT TWO', section: 'BSCS 1-2' } : {})),
        });
      }
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) });
    });

    await page.goto('/pass.html?api=' + encodeURIComponent(API_A));
    await expect(page.locator('#sectionSelect')).toBeVisible();
    await expect(page.locator('#sectionInput')).toBeHidden();
    await page.fill('#studentIdInput', '2026-00001');
    await page.selectOption('#sectionSelect', 'BSCS 1-1');
    await page.fill('#lastNameInput', 'ALPHA');
    await page.click('#lookupBtn');
    await expect(page.locator('#passResultCard')).toBeVisible();
    await expect(page.locator('#passStudentName')).toContainText('ALPHA');
    await expect(page.locator('#totpTimerWrap')).toBeVisible();

    // Open Class B (ping returns empty sections) — falls back cleanly to text input and isolates from Class A
    await page.goto('/pass.html?api=' + encodeURIComponent(API_B));
    await expect(page.locator('#lookupCard')).toBeVisible();
    await expect(page.locator('#sectionInput')).toBeVisible();
    await expect(page.locator('#sectionSelect')).toBeHidden();
    await page.fill('#studentIdInput', '2026-00002');
    await page.fill('#sectionInput', 'BSCS 1-2');
    await page.fill('#lastNameInput', 'BETA');
    await page.click('#lookupBtn');
    await expect(page.locator('#passStudentName')).toContainText('BETA');

    // Return to Class A — Class A pass is still isolated & intact
    await page.goto('/pass.html?api=' + encodeURIComponent(API_A));
    await expect(page.locator('#passStudentName')).toContainText('ALPHA');

    // Switch student clears saved pass for Class A only
    await page.click('#switchStudentBtn');
    await expect(page.locator('#lookupCard')).toBeVisible();
    await page.goto('/pass.html?api=' + encodeURIComponent(API_B));
    await expect(page.locator('#passStudentName')).toContainText('BETA');
    expect(errors).toEqual([]);
  });

  test('A-UI-05/07/08/09: 3-mode section switching, wrong-section warning, partial batch rejection, mobile touch audit', async ({ page }, testInfo) => {
    const errors = [];
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('pageerror', (e) => errors.push(String(e)));

    await page.route('https://script.google.com/**', (route) => {
      const body = JSON.parse(route.request().postData() || '{}');
      if (body.action === 'login') {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ ok: true, status: 'OK', sessionToken: 'synth-tok', classTitle: SYNTH_SNAP.classTitle, classMode: 'LECTURE_LAB' }),
        });
      }
      if (body.action === 'snapshot') {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(SYNTH_SNAP) });
      }
      if (body.action === 'scanBatch') {
        const scans = body.scans || [];
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            ok: true,
            status: 'OK',
            results: scans.map((s, idx) => idx === 0
              ? { ok: false, status: 'EXPIRED_QR', message: 'QR expired' }
              : { ok: true, status: 'ACCEPTED', studentId: s.studentId }),
          }),
        });
      }
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) });
    });

    await page.goto('/index.html?api=' + encodeURIComponent(API_A));
    await page.fill('#pinInput', '654321');
    await page.click('#loginBtn');
    await expect(page.locator('#scannerCard')).toBeVisible();

    // A-UI-09: 3-mode section dropdown hides/shows LEC and LAB toggles
    await page.selectOption('#activeSectionSelect', 'BSCS 1-1');
    await expect(page.locator('#btnTypeLec')).toBeVisible();
    await expect(page.locator('#btnTypeLab')).toBeHidden();

    await page.selectOption('#activeSectionSelect', 'BSCS 1-2');
    await expect(page.locator('#btnTypeLec')).toBeHidden();
    await expect(page.locator('#btnTypeLab')).toBeVisible();

    await page.selectOption('#activeSectionSelect', 'BSCS 1-4');
    await expect(page.locator('#btnTypeLec')).toBeVisible();
    await expect(page.locator('#btnTypeLab')).toBeVisible();

    // Wrong-section warning triggers even when verifyIdToggle is unchecked
    await page.uncheck('#verifyIdToggle');
    await page.fill('#manualIdInput', '2026-00001');
    await page.click('#manualSubmitBtn');
    await expect(page.locator('#confirmCard')).toBeVisible();
    await expect(page.locator('#confirmWarn')).toContainText('Section mismatch');
    await page.click('#confirmCancelBtn');
    await expect(page.locator('#confirmCard')).toBeHidden();

    // Queue 2 scans (1 will be rejected by mock server, 1 accepted)
    await page.fill('#manualIdInput', '2026-00003');
    await page.click('#manualSubmitBtn');
    await page.fill('#manualIdInput', '2026-00003');
    await page.click('#manualSubmitBtn');
    await page.click('#syncNowBtn');
    await expect(page.locator('#scanFeedback')).toContainText('Rejected (1)');

    // A-UI-08: Mobile zero overflow and >=44px touch targets
    if (testInfo.project.name === 'mobile-chromium') {
      const layout = await page.evaluate(() => {
        const overflow = document.documentElement.scrollWidth - document.documentElement.clientWidth;
        const undersized = [];
        document.querySelectorAll('button, input:not([type="hidden"]):not([type="checkbox"]), select').forEach((el) => {
          const r = el.getBoundingClientRect();
          const st = window.getComputedStyle(el);
          if (r.width === 0 || r.height === 0 || st.visibility === 'hidden' || st.display === 'none') return;
          if (r.height < 44) undersized.push({ id: el.id, h: Math.round(r.height) });
        });
        return { overflow, undersized };
      });
      expect(layout.overflow).toBeLessThanOrEqual(0);
      expect(layout.undersized).toEqual([]);
    }
    expect(errors).toEqual([]);
  });
});
