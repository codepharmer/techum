// Measure Techum on Android Chrome: real touch input through adb, frame timing through the DevTools protocol.
// Usage: adb -s <serial> forward tcp:9333 localabstract:chrome_devtools_remote
// then: TECHUM_URL=<site> node tests/maestro/measure-android.mjs <serial> 9333 [town]
import { chromium } from '@playwright/test';
import { execFileSync } from 'node:child_process';

const [serial = 'emulator-5556', port = '9333', town = ''] = process.argv.slice(2);
const adb = (...args) => execFileSync('adb', ['-s', serial, 'shell', ...args], { env: { ...process.env, MSYS_NO_PATHCONV: '1' } });
const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
const page = browser.contexts()[0].pages().find((p) => p.url().startsWith(process.env.TECHUM_URL ?? 'https://techum.nosson.ai')) ?? browser.contexts()[0].pages()[0];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const geometry = await page.evaluate(() => ({ dpr: devicePixelRatio, inner: innerHeight, w: innerWidth }));
const screenH = Number(String(adb('wm', 'size')).match(/x(\d+)/)[1]);
// Chrome's toolbar sits above the page; the page bottom meets the navigation bar.
const navBar = 63;
const top = screenH - navBar - geometry.inner * geometry.dpr;
const toDevice = (x, y) => [Math.round(x * geometry.dpr), Math.round(top + y * geometry.dpr)];

async function record(label, action) {
  await page.evaluate(() => {
    window.__f = []; window.__lt = []; window.__rec = true;
    if (!window.__loop) {
      window.__loop = true;
      const loop = (t) => { if (window.__rec) window.__f.push(t); requestAnimationFrame(loop); };
      requestAnimationFrame(loop);
      new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__lt.push(Math.round(e.duration)); })
        .observe({ type: 'longtask' });
    }
  });
  const t0 = Date.now();
  await action();
  await sleep(400);
  const r = await page.evaluate(() => {
    window.__rec = false;
    const f = window.__f; const gaps = f.slice(1).map((t, i) => t - f[i]).sort((a, b) => b - a);
    const over = gaps.filter((g) => g > 34).length;
    return { frames: f.length, worst: gaps.slice(0, 4).map(Math.round), slowFrames: over, longTasks: window.__lt.slice(0, 8) };
  });
  console.log(JSON.stringify({ label, ms: Date.now() - t0, ...r }));
}

const box = async (selector) => page.locator(selector).first().boundingBox();
const swipe = async (x1, y1, x2, y2, ms) => {
  const [a, b] = toDevice(x1, y1), [c, d] = toDevice(x2, y2);
  adb('input', 'swipe', `${a}`, `${b}`, `${c}`, `${d}`, `${ms}`);
};
const tap = async (x, y) => { const [a, b] = toDevice(x, y); adb('input', 'tap', `${a}`, `${b}`); };

if (town) {
  const t0 = Date.now();
  const btn = await box('.town-btn');
  await tap(btn.x + btn.width / 2, btn.y + btn.height / 2);
  await page.locator('.town-menu button', { hasText: town }).waitFor();
  const opt = await box(`.town-menu button:has-text("${town}")`);
  await tap(opt.x + 40, opt.y + opt.height / 2);
  await page.locator('.map').waitFor({ timeout: 120000 });
  await page.waitForFunction(() => document.querySelector('.town-name')?.textContent?.length && !document.querySelector('.loading-page'), null, { timeout: 120000 });
  const mapReady = Date.now() - t0;
  await page.waitForFunction(() => !document.querySelector('.walk-status'), null, { timeout: 120000 });
  console.log(JSON.stringify({ label: `open ${town}`, mapReadyMs: mapReady, walksReadyMs: Date.now() - t0 }));
  await sleep(1500);
}

const map = await box('.map');
const mx = map.x + map.width / 2, my = map.y + map.height * 0.4;
await record('pan (3 swipes)', async () => {
  await swipe(mx, my, mx - 120, my + 80, 500);
  await swipe(mx - 60, my + 40, mx + 100, my - 60, 500);
  await swipe(mx + 40, my - 20, mx - 40, my + 20, 400);
});
const plus = await box('button[aria-label="Zoom in"]');
await record('zoom in x3 (button)', async () => {
  for (let i = 0; i < 3; i++) { await tap(plus.x + plus.width / 2, plus.y + plus.height / 2); await sleep(450); }
});
await record('pan zoomed in', async () => { await swipe(mx, my, mx - 150, my - 60, 500); await swipe(mx - 100, my, mx + 120, my + 50, 500); });

// Tap a building: time until its card is up.
let opened = -1;
for (let i = 0; i < 16 && opened < 0; i++) {
  const t0 = Date.now();
  await tap(map.x + 60 + (i % 4) * 80, map.y + 120 + Math.floor(i / 4) * 70);
  try { await page.locator('.sheet .card').waitFor({ timeout: 1500 }); opened = Date.now() - t0; } catch { /* missed */ }
}
console.log(JSON.stringify({ label: 'tap home -> card', ms: opened }));
if (opened >= 0) {
  await page.locator('.routes polyline').first().waitFor({ state: 'attached', timeout: 30000 }).catch(() => {});
  const back = await box('.sheet-back');
  await tap(back.x + 30, back.y + back.height / 2);
  await sleep(600);
}

// Open the list and drag the first slider.
const sheetOpen = await page.evaluate(() => document.querySelector('.sheet')?.classList.contains('open'));
if (!sheetOpen) { const g = await box('.sheet-grab'); await tap(g.x + g.width / 2, g.y + 20); await sleep(700); }
const slider = await box('.slider');
await record('slider drag', async () => {
  await swipe(slider.x + slider.width * 0.25, slider.y + slider.height / 2, slider.x + slider.width * 0.8, slider.y + slider.height / 2, 900);
  await swipe(slider.x + slider.width * 0.8, slider.y + slider.height / 2, slider.x + slider.width * 0.3, slider.y + slider.height / 2, 900);
});
console.log(JSON.stringify({ label: 'summary', text: (await page.locator('.summary').first().innerText()).replace(/\s+/g, ' ') }));
await browser.close();
