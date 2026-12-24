// @ts-check
const { test, expect } = require('@playwright/test');

const SYNTHETIC_PUBLIC = {
  ok: true,
  version: '2.10.0',
  generatedAt: '2026-12-20T00:00:00.000Z',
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
    availableSections: ['CS1-1']
  },
  summary: { totalStudents: 0, passedCount: 0, signedFormsTotal: 0, sectionsCount: 0 },
  distribution: {},
  sections: [],
  items: []
};

test('Service Worker serves cached app shell offline with deduplicated status', async ({ page, context }) => {
  await page.route('https://script.google.com/**', (route) => {
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(SYNTHETIC_PUBLIC) });
  });

  await page.goto('/');
  await expect(page.locator('#inlineLoginSn')).toBeVisible();

  // Wait for Service Worker registration & activation
  const swReady = await page.evaluate(async () => {
    if (!('serviceWorker' in navigator)) return false;
    await navigator.serviceWorker.ready;
    return true;
  });
  expect(swReady).toBe(true);

  // Switch offline (removing API route mock so /exec genuinely fails offline) and reload from SW cache
  await page.unroute('https://script.google.com/**');
  await context.setOffline(true);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.locator('#inlineLoginSn')).toBeVisible();
  await expect(page.locator('#globalAlert')).toBeVisible({ timeout: 15000 });

  // Verify #lastUpdatedLabel is hidden so Sync failed / Offline is never duplicated
  await expect(page.locator('#lastUpdatedLabel')).toBeHidden();
  await context.setOffline(false);
});
