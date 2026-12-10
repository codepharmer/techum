import { test, expect } from '@playwright/test';

test('real town, street walks, saved comparison, share restoration and town switching', async ({ page, context }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/');
  await page.getByRole('button', { name: 'Skip', exact: true }).click();
  await expect(page.getByRole('application')).toBeVisible();
  await expect(page.getByText('Sample data', { exact: true })).toHaveCount(0);
  await page.getByRole('combobox', { name: 'Check an address or a place' }).fill('Rinat');
  await page.getByRole('option').filter({ hasText: 'Rinat' }).first().click();
  await expect(page.getByRole('dialog')).toContainText('Rinat');
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  const home = await page.evaluate(async () => {
    const towns = await fetch('/api/towns').then((r) => r.json());
    const meta = towns.find((t: { id: string }) => t.id === 'teaneck-nj');
    // homes.bin: 16-byte header, 16-byte IDs, then newline-separated addresses.
    const buffer = await fetch(meta.homesUrl).then((r) => r.arrayBuffer());
    const [, , idBytes, textBytes] = new Uint32Array(buffer, 0, 4);
    const text = new TextDecoder().decode(new Uint8Array(buffer, 16 + idBytes, textBytes));
    return text.split('\n').find((addr) => /^\d/.test(addr))!;
  });
  await page.getByRole('combobox').fill(home);
  await page.getByRole('option').filter({ hasText: home }).first().click();
  await expect(page.getByRole('dialog')).toContainText(home);
  await expect(page.locator('.routes polyline').first()).toBeAttached();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await page.getByRole('button', { name: /^Saved/ }).click();
  await expect(page.getByRole('table')).toContainText(home);
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await page.getByRole('button', { name: 'Share', exact: true }).first().click();
  await expect(page.getByRole('status')).toContainText('Share link copied');
  const link = await page.evaluate(() => navigator.clipboard.readText());
  const shared = await context.newPage();
  await shared.goto(link);
  await expect(shared.getByRole('application')).toBeVisible();
  await expect(shared.getByRole('dialog', { name: 'Get started' })).toHaveCount(0);
  await shared.close();
  await page.getByRole('button', { name: /Teaneck/ }).click();
  await page.getByRole('option', { name: 'Monsey, NY' }).click();
  await expect(page.getByRole('button', { name: /Monsey/ })).toBeVisible();
  await page.screenshot({ path: 'test-results/desktop.png', animations: 'disabled' });
  expect(errors).toEqual([]);
});

test('mobile onboarding and report validation', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await page.getByRole('button', { name: /Find a home/ }).click();
  await page.getByRole('button', { name: 'Lakewood, NJ', exact: true }).click();
  await page.getByRole('button', { name: /Show me the map/ }).click();
  await expect(page.getByRole('application')).toBeVisible();
  await page.getByRole('button', { name: 'More', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Report a missing place' }).click();
  await page.getByLabel('Name', { exact: true }).fill('Automated local test report');
  await page.getByLabel('Address', { exact: true }).fill('123 Test Street');
  // Do not submit test reports to a live production service.
  await page.screenshot({ path: 'test-results/mobile.png', animations: 'disabled' });
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
  expect(overflow).toBe(false);
});

test('pulling the top bar down refreshes and keeps the map in place', async ({ page, context }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await page.getByRole('button', { name: 'Skip', exact: true }).click();
  await expect(page.getByText(/homes fit/)).toBeVisible({ timeout: 60_000 });
  await page.getByRole('button', { name: /Show me/ }).click();
  await page.waitForTimeout(1000);
  const cdp = await context.newCDPSession(page);
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  const touch = (type: string, y = 0) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: 200, y }] });
  const pull = async (dy: number) => {
    await touch('touchStart', 30);
    for (let i = 1; i <= 10; i++) await touch('touchMove', 30 + (dy * i) / 10);
    await touch('touchEnd');
  };
  await page.evaluate(() => { (window as unknown as { mark: number }).mark = 1; });
  await pull(60);
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => (window as unknown as { mark?: number }).mark)).toBe(1);
  // Street names on screen show where the map is.
  const before = await page.locator('g.labels').textContent();
  expect(before).toBeTruthy();
  const reloaded = page.waitForEvent('load');
  await pull(240);
  await reloaded;
  await expect(page.getByText(/homes fit/)).toBeVisible({ timeout: 60_000 });
  expect(await page.evaluate(() => (window as unknown as { mark?: number }).mark)).toBeUndefined();
  await expect.poll(() => page.locator('g.labels').textContent()).toBe(before);
});
