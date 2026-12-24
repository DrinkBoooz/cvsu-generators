// @ts-check
const { test, expect } = require('@playwright/test');

const SYNTHETIC_PUBLIC = {
  ok: true,
  version: '2.10.0',
  generatedAt: '2026-12-16T00:00:00.000Z',
  meta: {
    courseTitle: 'CvSU Grade Consultation Portal',
    termLabel: 'AY 2026-2027',
    eventTheme: 'none',
    publicBoardMode: 'private',
    publishEnabled: true,
    allowedEmailDomain: 'cvsu.edu.ph',
    requireEmailOtpOnSignup: false,
    feedbackAccessMode: 'public',
    portalNotice: '',
    portalVerifyCode: '',
    availableSections: ['CS1-1', 'CS1-2']
  },
  summary: { totalStudents: 0, passedCount: 0, signedFormsTotal: 0, sectionsCount: 0 },
  distribution: {},
  sections: [],
  items: []
};

const SYNTHETIC_STUDENT_LOGIN = {
  ok: true,
  token: 'synthetic-student-token',
  exp: Date.now() + 45 * 60 * 1000,
  student: {
    aliasCode: 'ST-E2E01',
    section: 'CS1-1',
    maskedEmail: 's***@cvsu.edu.ph',
    hasSignature: false,
    signatureUpdatedAt: '',
    status: 'ACTIVE'
  },
  gradesLocked: false,
  adminEmail: '',
  grades: [
    {
      section: 'CS1-1',
      courseCode: 'DCIT 21',
      lecture: 91,
      laboratory: 93,
      midterm: 90,
      finals: 92,
      finalGrade: 91.8,
      transmuted: '1.75',
      remarks: 'PASSED',
      updatedAt: '2026-12-15',
      breakdown: {
        lectureWeight: 0.6,
        labWeight: 0.4,
        lectureItems: [{ label: 'Quiz 1', score: 91, max: 100 }],
        labItems: [{ label: 'Lab 1', score: 93, max: 100 }]
      }
    }
  ],
  catalog: [
    {
      docType: 'SYLLABUS_ACCEPTANCE',
      category: 'CEIT_Forms',
      label: 'Syllabus Acceptance',
      cells: ['SIGNATURE'],
      cellLabels: { SIGNATURE: 'SIGNATURE' }
    }
  ],
  approvals: {}
};

const SYNTHETIC_ADMIN_OVERVIEW = {
  ok: true,
  token: 'synthetic-admin-token',
  exp: Date.now() + 60 * 60 * 1000,
  settings: {
    courseTitle: 'CvSU Grade Consultation Portal',
    termLabel: 'AY 2026-2027',
    eventTheme: 'none',
    publicBoardMode: 'private',
    allowedEmailDomain: 'cvsu.edu.ph',
    requireEmailOtpOnSignup: false,
    feedbackAccessMode: 'public',
    publishEnabled: true,
    requireSignatureBeforeGrades: true,
    adminEmail: '',
    portalNotice: '',
    portalVerifyCode: ''
  },
  mailQuotaRemaining: 95,
  unreadFeedback: 0,
  pendingTrashCount: 0,
  auditLogHealth: { rowCount: 12, threshold: 2500, needsTrim: false },
  schemaHealth: { healthy: true, checkedSheets: 4, issues: [] },
  capacityWarnings: [],
  totals: { totalStudents: 10, activatedStudents: 8, signedStudents: 6, approvedCells: 18, stampedCells: 12, passedCount: 9 },
  distribution: { '1.75': 5, '2.00': 4, '5.00': 1 },
  sections: [{ section: 'CS1-1', totalStudents: 10, activatedStudents: 8, signedStudents: 6, approvedCells: 18, stampedCells: 12 }]
};

test.describe('CvSU Grade Consultation Portal E2E Smoke Suite', () => {
  test('1. Student load skips admin/OOXML JS, has 0 errors, and enforces >=44px mobile touch targets', async ({ page }, testInfo) => {
    const consoleErrors = [];
    const requestedUrls = [];
    page.on('console', (msg) => { if (msg.type() === 'error') consoleErrors.push(msg.text()); });
    page.on('pageerror', (err) => consoleErrors.push(err.message));
    page.on('request', (req) => requestedUrls.push(req.url()));

    await page.route('https://script.google.com/**', (route) => {
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(SYNTHETIC_PUBLIC) });
    });

    await page.goto('/');
    await expect(page.locator('#inlineLoginSn')).toBeVisible();

    // U-02 & U-05: Admin JS, OOXML JS, and #viewAdmin must NOT be loaded on student landing
    expect(requestedUrls.some((u) => u.includes('/js/admin.js'))).toBe(false);
    expect(requestedUrls.some((u) => u.includes('/ooxml-browser.js'))).toBe(false);
    await expect(page.locator('#viewAdmin')).toHaveCount(0);
    expect(consoleErrors).toEqual([]);

    // U-01: Mobile touch targets & zero horizontal overflow
    if (testInfo.project.name === 'mobile-chromium') {
      const layout = await page.evaluate(() => {
        const overflow = document.documentElement.scrollWidth - document.documentElement.clientWidth;
        const selectors = 'button, input:not([type="hidden"]), select, [role="tab"], a.link';
        const undersized = [];
        document.querySelectorAll(selectors).forEach((el) => {
          const r = el.getBoundingClientRect();
          const st = window.getComputedStyle(el);
          if (r.width === 0 || r.height === 0 || st.visibility === 'hidden' || st.display === 'none') return;
          if (r.height < 44) {
            undersized.push({ id: el.id || el.textContent.trim().slice(0, 24), h: Math.round(r.height), w: Math.round(r.width) });
          }
        });
        return { overflow, undersized };
      });
      expect(layout.overflow).toBeLessThanOrEqual(0);
      expect(layout.undersized).toEqual([]);
    }
  });

  test('2. Multi-tenant ?id= invalid fallback and blocking trust modal', async ({ page }) => {
    const customId = 'AKfycbxSYNTHETICTESTDEPLOYMENTID1234567890abcdef';
    let customApiCalls = 0;
    await page.route('https://script.google.com/**', (route) => {
      if (route.request().url().includes(customId)) customApiCalls++;
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(SYNTHETIC_PUBLIC) });
    });

    // Invalid ?id= fails closed with error alert and disables sign-in form
    await page.goto('/?id=INVALID_BAD_ID');
    await expect(page.locator('#globalAlert')).toBeVisible();
    await expect(page.locator('#inlineLoginSn')).toBeDisabled();
    await expect(page.locator('#submitInlineLoginBtn')).toBeDisabled();
    await expect(page.locator('#customTenantNotice')).toContainText('Invalid portal link');

    // Valid custom ?id= shows Portal Code modal; Escape safely exits to default portal
    customApiCalls = 0;
    await page.goto('/?id=' + customId);
    const trustBtn = page.getByRole('button', { name: /I Trust This Portal/i });
    await expect(trustBtn).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page).toHaveURL(/\/$/);

    // Re-open custom ?id=, verify trust confirmation persists and notice renders
    customApiCalls = 0;
    await page.goto('/?id=' + customId);
    await expect(trustBtn).toBeVisible();
    await expect.poll(() => customApiCalls).toBe(1);
    await trustBtn.click();
    await expect(trustBtn).toBeHidden();
    await expect(page.locator('#customTenantNotice')).toBeVisible();
    expect(customApiCalls).toBe(1);
  });

  test('3. Student client-side PIN validation, login, grade display, and canvas signing', async ({ page }) => {
    let postCount = 0;
    await page.route('https://script.google.com/**', (route) => {
      const req = route.request();
      if (req.method() === 'POST') {
        postCount++;
        const body = JSON.parse(req.postData() || '{}');
        if (body.action === 'login') {
          return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(SYNTHETIC_STUDENT_LOGIN) });
        }
        if (body.action === 'getMySignature') {
          return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, hasSignature: false, dataUrl: '' }) });
        }
        if (body.action === 'submitGradeInquiry') {
          return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, emailed: true, message: 'Your grade inquiry has been sent to your instructor.' }) });
        }
      }
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(SYNTHETIC_PUBLIC) });
    });

    await page.goto('/');
    await page.fill('#inlineLoginSn', '202600001');
    await page.fill('#inlineLoginPin', '123');
    await page.click('#submitInlineLoginBtn');
    expect(postCount).toBe(0);

    await page.fill('#inlineLoginPin', '482910');
    await page.click('#submitInlineLoginBtn');
    await expect(page.locator('#viewGrades')).toBeVisible();
    if (page.viewportSize().width >= 640) {
      await expect(page.locator('#personalGradesBody')).toBeVisible();
    } else {
      await expect(page.locator('#personalGradesCards')).toBeVisible();
    }
    await expect(page.locator('#viewGrades')).toContainText('1.75');
    await expect(page.locator('#viewGrades')).not.toContainText('Transmuted');

    // Structured Ask About Grade modal opens, pre-fills course context, and submits cleanly
    await page.click('button[data-grade-inquiry-idx="0"]');
    await expect(page.locator('#gradeInquiryModal')).toBeVisible();
    await expect(page.locator('#giContextBadge')).toContainText('DCIT 21');
    await page.selectOption('#giTopic', 'Score Computation');
    await page.fill('#giMessage', 'Checking how my midterm exam score was weighted.');
    await page.click('#submitGradeInquiryBtn');
    await expect(page.locator('#giSuccess')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('#gradeInquiryModal')).toBeHidden();

    // Switch to Sign Docs and verify signature canvas accepts strokes
    await page.click('#tabSigning');
    const canvas = page.locator('#sigCanvas');
    await expect(canvas).toBeVisible();
    const box = await canvas.boundingBox();
    expect(box && box.width > 100).toBeTruthy();
  });

  test('4. Lazy admin load, 12-char passcode validation, unlock, and OOXML runtime check', async ({ page }) => {
    let adminPosts = 0;
    await page.route('https://script.google.com/**', (route) => {
      const req = route.request();
      if (req.method() === 'POST') {
        const body = JSON.parse(req.postData() || '{}');
        if (body.action === 'adminLogin') {
          adminPosts++;
          return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(SYNTHETIC_ADMIN_OVERVIEW) });
        }
      }
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(SYNTHETIC_PUBLIC) });
    });

    await page.goto('/');
    await page.click('#openAdminBtn');
    await expect(page.locator('#adminPasscodeInput')).toBeVisible();

    // Short 5-char passcode must be blocked client-side (0 POST calls)
    await page.fill('#adminPasscodeInput', 'short');
    await page.click('#submitAdminLoginBtn');
    expect(adminPosts).toBe(0);

    // Valid 12+ char passcode unlocks #viewAdmin and loads OoxmlBrowser
    await page.fill('#adminPasscodeInput', 'ValidPasscode123!');
    await page.click('#submitAdminLoginBtn');
    await expect(page.locator('#viewAdmin')).toBeVisible();
    expect(adminPosts).toBe(1);

    // Verify OoxmlBrowser APIs and Word merged/holiday column guard in live browser runtime
    const ooxmlCheck = await page.evaluate(() => {
      const o = window.OoxmlBrowser;
      if (!o) return { loaded: false };
      const holidayRows = [
        ['<w:tc><w:tcPr><w:vMerge w:val="restart"/></w:tcPr><w:p><w:r><w:t>NO CLASS</w:t></w:r></w:p></w:tc>'],
        ['<w:tc><w:tcPr><w:vMerge/></w:tcPr><w:p/></w:tc>']
      ];
      const normalRows = [
        ['<w:tc><w:p/></w:tc>'],
        ['<w:tc><w:p/></w:tc>']
      ];
      const holidayHit = o.detectDocxColumnHoliday(holidayRows, 0);
      const normalHit = o.detectDocxColumnHoliday(normalRows, 0);
      return {
        loaded: true,
        hasParseGrades: typeof o.parseGradesXlsx === 'function',
        hasParseAtt: typeof o.parseAttendanceDocx === 'function',
        hasStampDocx: typeof o.stampDocx === 'function',
        holidayHit: Boolean(holidayHit && holidayHit.status === 'NO CLASS'),
        normalHit: Boolean(normalHit && normalHit.status === 'NO CLASS')
      };
    });
    expect(ooxmlCheck).toEqual({
      loaded: true,
      hasParseGrades: true,
      hasParseAtt: true,
      hasStampDocx: true,
      holidayHit: true,
      normalHit: false
    });
  });

  test('5. 503 overload HTML triggers automatic jittered retry and recovers cleanly', async ({ page }) => {
    let attempts = 0;
    await page.route('https://script.google.com/**', (route) => {
      attempts++;
      if (attempts === 1) {
        return route.fulfill({ status: 503, contentType: 'text/html', body: '<html><body>Service Unavailable</body></html>' });
      }
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(SYNTHETIC_PUBLIC) });
    });

    await page.goto('/');
    await expect.poll(() => attempts, { timeout: 10000 }).toBeGreaterThanOrEqual(2);
    await expect(page.locator('#inlineLoginSn')).toBeVisible();
  });

  test('6. Early #formAdminLogin submit before admin.js loads never leaks passcode in URL', async ({ page }) => {
    let adminPosts = 0;
    await page.route('https://script.google.com/**', (route) => {
      const req = route.request();
      if (req.method() === 'POST') {
        const body = JSON.parse(req.postData() || '{}');
        if (body.action === 'adminLogin') {
          adminPosts++;
          return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(SYNTHETIC_ADMIN_OVERVIEW) });
        }
      }
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(SYNTHETIC_PUBLIC) });
    });

    await page.goto('/');
    await expect(page.locator('#inlineLoginSn')).toBeVisible();

    // Open #adminLoginModal directly BEFORE admin.js has been lazy-loaded
    await page.evaluate(() => {
      const dlg = document.getElementById('adminLoginModal');
      if (dlg && typeof dlg.showModal === 'function') dlg.showModal();
    });
    await page.fill('#adminPasscodeInput', 'ValidPasscode123!');
    await page.click('#submitAdminLoginBtn');

    await expect(page.locator('#viewAdmin')).toBeVisible();
    expect(adminPosts).toBe(1);
    expect(page.url()).not.toContain('passcode=');
    expect(page.url()).not.toContain('username=');
  });

  test('7. 1-Click Save & Sign All unlocks grades cleanly without navigation', async ({ page }) => {
    const lockedLogin = Object.assign({}, SYNTHETIC_STUDENT_LOGIN, { gradesLocked: true, grades: [] });
    const unlockedAfterSign = Object.assign({}, SYNTHETIC_STUDENT_LOGIN, {
      addedCount: 1,
      student: Object.assign({}, SYNTHETIC_STUDENT_LOGIN.student, { hasSignature: true }),
      gradesLocked: false,
      approvals: {
        'SYLLABUS_ACCEPTANCE::SIGNATURE': {
          approvalId: 'APR-E2E1',
          timestamp: '2026-12-20T00:00:00Z',
          docType: 'SYLLABUS_ACCEPTANCE',
          cellKey: 'SIGNATURE',
          status: 'APPROVED',
          stampedAt: ''
        }
      }
    });

    let signAllCalled = false;
    await page.route('https://script.google.com/**', (route) => {
      const req = route.request();
      if (req.method() === 'POST') {
        const body = JSON.parse(req.postData() || '{}');
        if (body.action === 'login') {
          return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(lockedLogin) });
        }
        if (body.action === 'signAll') {
          signAllCalled = true;
          return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(unlockedAfterSign) });
        }
        if (body.action === 'getMySignature') {
          return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: false, error: 'No saved signature.' }) });
        }
      }
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(SYNTHETIC_PUBLIC) });
    });

    await page.goto('/');
    await page.fill('#inlineLoginSn', '202600001');
    await page.fill('#inlineLoginPin', '482910');
    await page.click('#submitInlineLoginBtn');

    // Locked student is auto-routed directly to Sign Docs; clicking Grades shows the gate card
    const canvas = page.locator('#sigCanvas');
    await expect(canvas).toBeVisible();
    await page.click('#tabGrades');
    await expect(page.locator('#gradesGateCard')).toBeVisible();
    await page.click('#tabSigning');
    await expect(canvas).toBeVisible();
    await canvas.scrollIntoViewIfNeeded();
    const box = await canvas.boundingBox();
    expect(box).toBeTruthy();

    // Draw a signature stroke on canvas
    await page.mouse.move(box.x + 20, box.y + 30);
    await page.mouse.down();
    await page.mouse.move(box.x + 120, box.y + 50, { steps: 5 });
    await page.mouse.up();

    // If attendance confirmation checkbox is shown (F4), confirm review before signing
    const attConfirm = page.locator('#attReviewConfirmCb');
    if (await attConfirm.isVisible()) {
      await attConfirm.check();
    }

    await expect(page.locator('#signAllBtn')).toBeEnabled();
    await page.click('#signAllBtn');
    await expect(page.locator('#confirmActionModal')).toBeVisible();
    await page.click('#confirmActionOkBtn');
    await expect.poll(() => signAllCalled).toBe(true);
    await page.click('#tabGrades');
    await expect(page.locator('#gradesGateCard')).toBeHidden();
    await expect(page.locator('#viewGrades')).toContainText('1.75');
  });

  test('8. Slow 3G network and 4x CPU throttling stay responsive with 0 errors', async ({ page }, testInfo) => {
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));

    // Emulate Slow 3G + 4x CPU slowdown via CDP on Chromium
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Network.enable');
    await cdp.send('Network.emulateNetworkConditions', {
      offline: false,
      latency: 400,
      downloadThroughput: (400 * 1024) / 8,
      uploadThroughput: (200 * 1024) / 8
    });
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });

    const publicBoardPayload = {
      ...SYNTHETIC_PUBLIC,
      meta: { ...SYNTHETIC_PUBLIC.meta, publicBoardMode: 'fullAnonymized' },
      summary: { totalStudents: 2, passedCount: 2, signedFormsTotal: 4, sectionsCount: 2 },
      sections: ['CS1-1', 'CS1-2'],
      items: [
        { aliasCode: 'ST-E2E01', section: 'CS1-1', courseCode: 'DCIT 21', transmuted: '1.75', remarks: 'PASSED', docsSigned: 2 },
        { aliasCode: 'ST-E2E02', section: 'CS1-2', courseCode: 'DCIT 21', transmuted: '1.50', remarks: 'PASSED', docsSigned: 2 }
      ]
    };

    let getCount = 0;
    await page.route('https://script.google.com/**', (route) => {
      if (route.request().method() === 'GET') getCount++;
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(publicBoardPayload)
      });
    });

    await page.goto('/');
    await expect(page.locator('#tabPublic')).toBeVisible({ timeout: 15000 });
    await page.click('#tabPublic');
    await expect(page.locator('#publicTableBody')).toContainText('ST-E2E01', { timeout: 15000 });
    await expect(page.locator('#publicTableBody')).toContainText('ST-E2E02');
    expect(errors).toEqual([]);

    // Verify debounced search filters cleanly under 4x CPU throttle
    await page.fill('#aliasSearch', 'ST-E2E01');
    await expect(page.locator('#publicTableBody')).toContainText('ST-E2E01');
    await expect(page.locator('#publicTableBody')).not.toContainText('ST-E2E02');

    // Verify in-flight apiGet deduplication coalesces concurrent refreshes into 1 network call
    const beforeDedup = getCount;
    await page.evaluate(async () => {
      await Promise.all([window.PortalApi.apiGet(), window.PortalApi.apiGet(), window.PortalApi.apiGet()]);
    });
    expect(getCount - beforeDedup).toBe(1);

    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    await cdp.detach();
  });

  test('9. Admin Inquiries tab triage (Mark Reviewed + student-code jump) and mobile hidden PWA button work with 0 errors', async ({ page }) => {
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));

    let statusUpdateCalled = false;
    let feedbackStatus = 'NEW';
    await page.route('https://script.google.com/**', (route) => {
      const req = route.request();
      if (req.method() === 'POST') {
        const body = JSON.parse(req.postData() || '{}');
        if (body.action === 'adminLogin') {
          return route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              ok: true,
              token: 'synthetic-admin-token',
              exp: Date.now() + 3600000,
              kpis: { totalStudents: 1, activatedStudents: 1, signedStudents: 0, totalApprovedCells: 0, totalStampedCells: 0, unreadFeedbackCount: 1 },
              sections: [{ section: 'CS1-1', total: 1, activated: 1, signed: 0, passed: 1, passRate: 100 }],
              recentAudit: []
            })
          });
        }
        if (body.action === 'adminOverview') {
          return route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              ok: true,
              kpis: { totalStudents: 1, activatedStudents: 1, signedStudents: 0, totalApprovedCells: 0, totalStampedCells: 0, unreadFeedbackCount: 1 },
              sections: [{ section: 'CS1-1', total: 1, activated: 1, signed: 0, passed: 1, passRate: 100 }],
              recentAudit: []
            })
          });
        }
        if (body.action === 'adminListFeedback') {
          return route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              ok: true,
              items: [{
                rowIndex: 2,
                timestamp: '2026-12-24T07:00:00.000Z',
                category: 'Grade Inquiry',
                rating: '',
                message: '[Course: DCIT 21 | Concern: Score Computation | Component: Overall Grade]\nChecking my quiz score.',
                senderCode: 'ST-E2E01',
                section: 'CS1-1',
                status: feedbackStatus,
                canReply: true
              }],
              filteredCount: 1,
              hasMore: false,
              unreadCounts: { ALL: feedbackStatus === 'NEW' ? 1 : 0, INQUIRY: feedbackStatus === 'NEW' ? 1 : 0, FEEDBACK: 0 }
            })
          });
        }
        if (body.action === 'adminUpdateFeedbackStatus') {
          statusUpdateCalled = true;
          feedbackStatus = body.status || 'REVIEWED';
          return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, status: feedbackStatus }) });
        }
        if (body.action === 'adminLookupStudent') {
          return route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              ok: true,
              studentNumber: '202600001',
              aliasCode: 'ST-E2E01',
              section: 'CS1-1',
              status: 'ACTIVE',
              grades: [{ courseCode: 'DCIT 21', transmuted: '1.75', remarks: 'PASSED', finalGrade: 90.5 }]
            })
          });
        }
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) });
      }
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(SYNTHETIC_PUBLIC) });
    });

    await page.goto('/?admin=1');
    // A1 regression: #pwaInstallBtn must stay hidden when beforeinstallprompt has not fired
    await expect(page.locator('#pwaInstallBtn')).toBeHidden();

    await expect(page.locator('#adminPasscodeInput')).toBeVisible();
    await page.fill('#adminPasscodeInput', 'ValidPass1234');
    await page.click('#submitAdminLoginBtn');
    await expect(page.locator('#admTab_inquiriesFeedback')).toBeVisible();

    // Open dedicated 5th sub-tab: Inquiries & Feedback
    await page.click('#admTab_inquiriesFeedback');
    await expect(page.locator('#admFeedbackList')).toContainText('ST-E2E01');

    // F2 regression: clicking Mark Reviewed must NOT throw ReferenceError
    await page.click('button[data-fb-row="2"][data-fb-status="REVIEWED"]');
    await expect.poll(() => statusUpdateCalled).toBe(true);
    await expect(page.locator('#admFeedbackList')).toContainText('REVIEWED');

    // F1 regression: clicking student code must jump to Students & Dates without throwing
    await page.click('button[data-fb-inspect="ST-E2E01"]');
    await expect(page.locator('#admPanel_studentsDates')).toBeVisible();
    await expect(page.locator('#admGrSn')).toHaveValue('ST-E2E01');
    expect(errors).toEqual([]);
  });
});
