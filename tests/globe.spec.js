import { test, expect } from '@playwright/test';
import { geoOrthographic } from 'd3-geo';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';

const canvas = page => page.locator('#globe');
const clip = key => `/audio/${key}.mp3`;

async function open(page) {
  await page.addInitScript(() => {
    window.voiceEvents = [];
    for (const method of ['play', 'pause']) {
      const original = HTMLMediaElement.prototype[method];
      HTMLMediaElement.prototype[method] = function (...args) {
        window.voiceEvents.push([method, new URL(this.src || location.href).pathname]);
        return original.apply(this, args);
      };
    }
  });
  await page.goto('./');
  await expect(page.locator('#title')).toHaveText('どこに いこう？');
  await expect.poll(async () => (await color(page))[3]).toBe(255);
}

const events = page => page.evaluate(() => window.voiceEvents);
async function expectPlayed(page, key) {
  await expect.poll(async () => (await events(page)).at(-1)).toEqual(['play', clip(key)]);
  const response = await page.request.get(clip(key));
  expect(response.ok()).toBeTruthy();
  expect(response.headers()['content-type']).toContain('audio/mpeg');
  expect((await response.body()).length).toBeGreaterThan(1000);
}

async function pointOnGlobe(page, coordinate, center = [138, 36.2]) {
  const { x, y, width, height } = await canvas(page).boundingBox();
  const project = geoOrthographic().translate([x + width / 2, y + height / 2])
    .scale(.455 * Math.min(width, height)).rotate([-center[0], -center[1]]);
  return project(coordinate);
}

async function tap(page, project, [x, y]) {
  if (project === 'ipad-viewport') await page.touchscreen.tap(x, y);
  else await page.mouse.click(x, y);
}

async function color(page, [dx, dy] = [0, 0]) {
  return canvas(page).evaluate((el, [dx, dy]) => Array.from(el.getContext('2d')
    .getImageData(Math.floor(el.width / 2 + dx), Math.floor(el.height / 2 + dy), 1, 1).data), [dx, dy]);
}

async function screenshot(page, project, name) {
  const dir = process.env.SCREENSHOT_DIR ?? 'test-results/screenshots';
  await mkdir(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, `${project}-${name}.png`) });
}

test.beforeEach(async ({ page }, info) => {
  const errors = [];
  const offSite = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  page.on('request', request => {
    if (!request.url().startsWith('http://127.0.0.1:4173/')) offSite.push(request.url());
  });
  info.errorsSeen = errors;
  info.offSite = offSite;
});

test.afterEach(({}, info) => {
  expect(info.errorsSeen).toEqual([]);
  expect(info.offSite).toEqual([]);
});

test('explore: first tap plays audio, visible highlight, replacement, replay, ocean', async ({ page }, info) => {
  await open(page);
  expect(await events(page)).toEqual([]);
  const initial = await color(page);
  await tap(page, info.project.name, await pointOnGlobe(page, [138, 36.2]));
  await expect(page.locator('#title')).toHaveText('にほん');
  await expect(page.locator('#detail')).toHaveText('しゅと：とうきょう');
  await expect(page.locator('#badge')).toHaveText('🇯🇵');
  await expect.poll(() => color(page)).not.toEqual(initial);
  await expectPlayed(page, 'country-JPN');
  await expect.poll(() => page.locator('#voice').evaluate(el => Number.isFinite(el.duration) && !el.paused)).toBe(true);
  await screenshot(page, info.project.name, 'explore');
  await tap(page, info.project.name, await pointOnGlobe(page, [116.5, 39.5]));
  await expect(page.locator('#title')).toHaveText('ちゅうごく');
  await expectPlayed(page, 'country-CHN');
  expect((await events(page)).slice(-2)).toEqual([
    ['pause', clip('country-JPN')], ['play', clip('country-CHN')],
  ]);
  const count = (await events(page)).length;
  await tap(page, info.project.name, await pointOnGlobe(page, [155, 36]));
  expect(await events(page)).toHaveLength(count);
  await expect(page.locator('#title')).toHaveText('ちゅうごく');
  await page.locator('#replay').click();
  await expectPlayed(page, 'country-CHN');
});

for (const mode of ['find', 'flags']) {
  test(`${mode}: 2 wrong answers, hint on third, then correct and next`, async ({ page }, info) => {
    await open(page);
    await page.locator(`#mode-${mode}`).click();
    const initial = await color(page);
    const wrong = await pointOnGlobe(page, [116.5, 39.5]);
    const right = await pointOnGlobe(page, [138, 36.2]);
    if (mode === 'find') {
      await expect(page.locator('#title')).toHaveText('にほんは どこ？');
      await expectPlayed(page, 'find-JPN');
    } else {
      await expect(page.locator('#title')).toHaveText('どこの こっき？');
      await expect(page.locator('#badge')).toHaveText('🇯🇵');
      await expectPlayed(page, 'flags');
    }
    for (let n = 1; n < 3; n++) {
      await tap(page, info.project.name, wrong);
      await expect(page.locator('#feedback')).toHaveText('ちがうよ、もういちど。');
      await expect(page.locator('#tries')).toHaveText('●'.repeat(n) + '○'.repeat(3 - n));
      await expectPlayed(page, 'wrong');
      if (n === 1) {
        await page.locator('#replay').click();
        await expectPlayed(page, mode === 'flags' ? 'flag-question' : 'find-JPN');
      }
    }
    await tap(page, info.project.name, wrong);
    await expect(page.locator('#feedback')).toHaveText('ひかっている ところを さわってね。');
    await expect.poll(() => color(page)).not.toEqual(initial);
    await expectPlayed(page, 'hint');
    if (mode === 'flags' && info.project.name === 'ipad-viewport') await screenshot(page, info.project.name, 'flags-hint');
    await tap(page, info.project.name, right);
    await expect(page.locator('#feedback')).toHaveText('せいかい！ すごいね！');
    await expect(page.locator('#title')).toHaveText('にほん');
    await expectPlayed(page, 'correct');
    await page.locator('#next').click();
    await expect(page.locator('#next')).toBeHidden();
    await expect(page.locator('#feedback')).toBeEmpty();
    if (mode === 'find') {
      await expect(page.locator('#title')).not.toHaveText('にほんは どこ？');
      expect((await events(page)).at(-1)[1]).toMatch(/\/audio\/find-[A-Z]{3}\.mp3$/);
    } else {
      await expect(page.locator('#badge')).not.toHaveText('🇯🇵');
      await expectPlayed(page, 'flag-question');
    }
  });
}

test('drag does not select; zoom changes projected radius without page zoom', async ({ page, context }, info) => {
  await open(page);
  const before = await color(page);
  const { x, y, width: w, height: h } = await canvas(page).boundingBox();
  const cx = x + w / 2, cy = y + h / 2;
  const touch = info.project.name === 'ipad-viewport' ? await context.newCDPSession(page) : null;
  const send = (type, coords = []) => touch.send('Input.dispatchTouchEvent', { type,
    touchPoints: coords.map(([x, y], id) => ({ x, y, id })),
  });
  if (touch) {
    await send('touchStart', [[cx, cy]]);
    await send('touchMove', [[cx + 135, cy + 38]]);
    await send('touchEnd');
  } else {
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    await page.mouse.move(cx + 135, cy + 38, { steps: 4 });
    await page.mouse.up();
  }
  await expect.poll(() => color(page)).not.toEqual(before);
  expect(await events(page)).toEqual([]);
  const pixel = await canvas(page).evaluate(el => [0, Math.floor(el.height * .48)]);
  expect((await color(page, pixel))[3]).toBe(0);
  const alpha = async () => (await color(page, pixel))[3];
  const pinch = distance => [[cx - distance / 2, cy], [cx + distance / 2, cy]];
  if (touch) {
    await send('touchStart', pinch(90));
    await send('touchMove', pinch(230));
    await expect.poll(alpha).toBe(255);
    await send('touchMove', pinch(90));
    await expect.poll(alpha).toBe(0);
    await send('touchEnd');

    // Cancel at high zoom, then start a fresh pinch and move below the
    // minimum finger spacing. It must still shrink back to the base size.
    await send('touchStart', pinch(16));
    await send('touchMove', pinch(160));
    await expect.poll(alpha).toBe(255);
    await send('touchCancel');
    await send('touchStart', pinch(160));
    await send('touchMove', pinch(4));
    await expect.poll(alpha).toBe(0);
    await send('touchEnd');
    await expect.poll(async () => (await color(page))[3]).toBe(255);

    await send('touchStart', pinch(90));
    await send('touchMove', pinch(230));
    await send('touchEnd');
  } else {
    await page.mouse.move(cx, cy);
    await page.mouse.wheel(0, -180);
    await expect.poll(alpha).toBe(255);
    await page.mouse.wheel(0, 180);
    await expect.poll(alpha).toBe(0);
    await page.mouse.wheel(0, -180);
  }
  await expect.poll(alpha).toBe(255);
  if (touch) await screenshot(page, info.project.name, 'zoomed');
  const reset = page.getByRole('button', { name: 'もどす' });
  if (touch) {
    const box = await reset.boundingBox();
    await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
  } else {
    await reset.focus();
    await page.keyboard.press('Enter');
  }
  await expect.poll(alpha).toBe(0);
  await expect.poll(() => color(page)).toEqual(before);
  if (touch) await screenshot(page, info.project.name, 'zoom-reset');
  expect(await events(page)).toEqual([]);
  expect(await page.evaluate(() => [scrollX, scrollY, visualViewport.scale])).toEqual([0, 0, 1]);
  for (const box of await page.locator('button:visible').evaluateAll(nodes => nodes.map(el => el.getBoundingClientRect().toJSON()))) {
    expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(64);
  }
});

test('Safari gesture guard cancels native gestures, but not single-touch moves', async ({ page }) => {
  await open(page);
  const allowed = await canvas(page).evaluate(el => {
    const dispatch = (type, touches) => {
      const event = new Event(type, { bubbles: true, cancelable: true });
      if (touches) Object.defineProperty(event, 'touches', { value: touches });
      return el.dispatchEvent(event);
    };
    return ['gesturestart', 'gesturechange', 'gestureend'].map(type => dispatch(type))
      .concat(dispatch('touchmove', [{}]), dispatch('touchmove', [{}, {}]));
  });
  expect(allowed).toEqual([false, false, false, true, false]);
});

test('a small country remains selectable when zoomed in', async ({ page }, info) => {
  await open(page);
  const { x, y, width, height } = await canvas(page).boundingBox();
  const radius = Math.min(width, height) * .455;
  const cx = x + width / 2, cy = y + height / 2;
  const singapore = [103.82, 1.36];
  const dx = (138 - singapore[0]) * Math.PI / 180 * radius;
  const dy = (singapore[1] - 36.2) * Math.PI / 180 * radius;
  // Drag Singapore to screen center, then zoom in (wheel is the desktop
  // equivalent; actual iPad multitouch is tested in the gesture case).
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx + dx, cy + dy);
  await page.mouse.up();
  await page.mouse.move(cx, cy);
  for (let i = 0; i < 7; i++) await page.mouse.wheel(0, -160);
  await tap(page, info.project.name, [cx, cy]);
  await expect(page.locator('#title')).toHaveText('しんがぽーる');
  await expectPlayed(page, 'country-SGP');
});
