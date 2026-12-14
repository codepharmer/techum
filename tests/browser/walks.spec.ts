import { expect, test } from '@playwright/test';

test('the Teaneck walkthrough works and a new shul list redraws the route', async ({ page }) => {
  await page.goto('/');
  const start = page.getByRole('dialog', { name: 'Get started' });
  await start.getByRole('button', { name: /Find a home/ }).click();
  await start.getByRole('textbox').fill('unmapped area');
  await start.getByRole('button', { name: 'Show all areas' }).click();
  await start.getByRole('button', { name: 'Teaneck, NJ' }).click();
  await start.getByRole('button', { name: 'Show me the map' }).click();
  await page.getByRole('button', { name: 'Show me', exact: true }).click();
  await page.getByRole('combobox').fill('39 Van Buskirk Road');
  await page.getByRole('option').filter({ hasText: '39 Van Buskirk Road' }).first().click();
  const card = page.getByRole('dialog');
  await expect(card).toContainText('Fits your list');
  await expect(page.locator('.routes polyline')).toHaveCount(4);
  await page.getByRole('radio', { name: 'With kids' }).click();
  await expect(card).toContainText('Misses 2');
  const previous = await card.locator('.walk-place').first().innerText();
  await page.getByTitle('Choose which shuls count').click();
  await page.getByRole('checkbox').filter({ hasText: previous }).first().click();
  await page.getByRole('button', { name: 'Done' }).click();
  await expect(card.locator('.walk-place').first()).not.toHaveText(previous);
  await expect(page.locator('.routes polyline')).toHaveCount(4);
});

test('partial walks never count as a match and retry restores the selected building’s routes', async ({ page }) => {
  const grocery = '**/data/*.walk-grocery-default*.bin';
  await page.route(grocery, (route) => route.fulfill({ status: 503, body: '' }));
  await page.goto('/');
  await page.getByRole('button', { name: 'Skip', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('503');
  await page.getByRole('combobox').fill('39 Van Buskirk Road');
  await page.getByRole('option').filter({ hasText: '39 Van Buskirk Road' }).first().click();
  await expect(page.getByRole('dialog')).toContainText('Walks unavailable');
  await expect(page.getByRole('button', { name: 'Show me', exact: true })).toHaveCount(0);
  await expect(page.getByText(/homes fit/)).toHaveCount(0);

  await page.unroute(grocery);
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByRole('dialog')).toContainText('Fits your list');
  await expect(page.locator('.routes polyline')).toHaveCount(4);
  await expect(page.getByRole('button', { name: 'Show me', exact: true })).toBeVisible();
});

test('removing a failed walk clears the error and lets remaining filters work', async ({ page }) => {
  await page.route('**/data/*.walk-park-all*.bin', (route) => route.fulfill({ status: 503, body: '' }));
  await page.goto('/');
  await page.getByRole('button', { name: 'Skip', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('503');
  await page.getByRole('button', { name: 'Remove park' }).click();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(page.getByText(/homes fit/)).toBeVisible();
});
