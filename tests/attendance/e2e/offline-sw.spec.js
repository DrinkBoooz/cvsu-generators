// @ts-check
const { test, expect } = require('@playwright/test');

const API_URL = 'https://script.google.com/a/cvsu.edu.ph/macros/s/AKfycbxSYNTHETICOFFLINE_SW_000000000001/exec';

test('Attendance QR Pass Service Worker serves cached shell and keeps rotating QR working offline', async ({ page, context }) => {
  await page.route('https://script.google.com/**', (route) => {
    const body = JSON.parse(route.request().postData() || '{}');
    if (body.action === 'ping') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ok: true, status: 'OK', classTitle: 'Offline Test Class', sections: ['BSCS 1-1'] }),
      });
    }
    if (body.action === 'lookupPass') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          ok: true,
          status: 'OK',
          classTitle: 'Offline Test Class',
          classId: 'CVSU-ALL-2026',
          studentId: '2026-00001',
          fullName: 'ALPHA, STUDENT ONE',
          section: 'BSCS 1-1',
          totpSeed: 'BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB',
          totpPeriodSec: 30,
          tokenMode: 'HYBRID',
        }),
      });
    }
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) });
  });

  await page.goto('/pass.html?api=' + encodeURIComponent(API_URL));
  await expect(page.locator('#sectionSelect')).toBeVisible();
  await page.fill('#studentIdInput', '2026-00001');
  await page.fill('#lastNameInput', 'ALPHA');
  await page.click('#lookupBtn');
  await expect(page.locator('#passResultCard')).toBeVisible();
  await expect(page.locator('#passStudentName')).toContainText('ALPHA');

  const swReady = await page.evaluate(async () => {
    if (!('serviceWorker' in navigator)) return false;
    await navigator.serviceWorker.ready;
    return true;
  });
  expect(swReady).toBe(true);

  await page.unroute('https://script.google.com/**');
  await context.setOffline(true);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.locator('#passResultCard')).toBeVisible();
  await expect(page.locator('#passStudentName')).toContainText('ALPHA');
  await expect(page.locator('#totpTimerWrap')).toBeVisible();
  await context.setOffline(false);
});
