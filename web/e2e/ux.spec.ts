import { Page, expect, test } from '@playwright/test';
import { MOD, addRoot, buildTree, node, nodes, openApp, rect } from './helpers';

test.beforeEach(async ({ page }) => openApp(page));

test('settings tab navigation follows the responsive layout', async ({ page }) => {
  for (const [width, orientation, forward] of [[375, 'horizontal', 'ArrowRight'], [900, 'vertical', 'ArrowDown']] as const) {
    await page.setViewportSize({ width, height: 700 });
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Settings' });
    const tabs = dialog.getByRole('tablist');
    await expect(tabs).toHaveAttribute('aria-orientation', orientation);
    const appearance = tabs.getByRole('tab', { name: 'Appearance' });
    await appearance.focus();
    await appearance.press(forward);
    await expect(tabs.getByRole('tab', { name: 'Language' })).toBeFocused();
    await expect(tabs.getByRole('tab', { name: 'Language' })).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('Escape');
  }
});

test('dialogs stay usable when the visual viewport shrinks', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 700 });
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Settings' });
  await page.evaluate(() => {
    Object.defineProperty(window.visualViewport!, 'height', { configurable: true, value: 250 });
    Object.defineProperty(window.visualViewport!, 'width', { configurable: true, value: 330 });
    Object.defineProperty(window.visualViewport!, 'offsetTop', { configurable: true, value: 20 });
    Object.defineProperty(window.visualViewport!, 'offsetLeft', { configurable: true, value: 20 });
    window.visualViewport!.dispatchEvent(new Event('resize'));
  });
  const fits = async (target: typeof dialog) => {
    const box = (await target.boundingBox())!;
    return box.x >= 20 && box.x + box.width <= 350 && box.y >= 20 && box.y + box.height <= 270;
  };
  await expect.poll(() => fits(dialog)).toBe(true);
  await dialog.getByRole('tab', { name: 'Language' }).click();
  await expect(dialog.getByRole('radio').first()).toBeVisible();
  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect(dialog).toBeHidden();
  await page.getByRole('button', { name: 'Log in', exact: true }).click();
  const login = page.getByRole('dialog', { name: 'Log in' });
  await expect.poll(() => fits(login)).toBe(true);
  await login.getByLabel('Username', { exact: true }).fill('test');
  await login.getByLabel('Password', { exact: true }).fill('test-only');
  await expect(login.getByRole('button', { name: 'Log in', exact: true })).toBeEnabled();
  await page.keyboard.press('Escape');
});

test('toolbars stay reachable above a reduced visual viewport', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 700 });
  await addRoot(page, 150, 200, 'Selected');
  await page.evaluate(() => {
    Object.defineProperty(window.visualViewport!, 'height', { configurable: true, value: 250 });
    window.visualViewport!.dispatchEvent(new Event('resize'));
  });
  for (const selector of ['bm-toolbar', '.bm-corner-right', 'bm-context-toolbar', '.bm-emoji-bar']) {
    await expect.poll(async () => {
      const box = await page.locator(selector).boundingBox();
      return !!box && box.y >= 0 && box.y + box.height <= 250;
    }).toBe(true);
  }
  await page.getByRole('button', { name: 'Fit to screen' }).click({ trial: true });
  const tool = page.getByRole('toolbar', { name: 'Editor tools' }).getByRole('button', { name: 'Command palette' });
  await tool.scrollIntoViewIfNeeded();
  await tool.click({ trial: true });
});

test('editor controls follow an offset visual viewport', async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 390, height: 700 });
  await addRoot(page, 180, 200, 'Selected');
  await page.evaluate(() => {
    const shell = document.querySelector<HTMLElement>('.bm-shell')!;
    for (const [side, value] of Object.entries({ top: 20, right: 12, bottom: 20, left: 16 })) {
      shell.style.setProperty(`--bm-safe-${side}`, `${value}px`);
    }
    Object.defineProperty(window.visualViewport!, 'height', { configurable: true, value: 300 });
    Object.defineProperty(window.visualViewport!, 'width', { configurable: true, value: 270 });
    Object.defineProperty(window.visualViewport!, 'offsetTop', { configurable: true, value: 100 });
    Object.defineProperty(window.visualViewport!, 'offsetLeft', { configurable: true, value: 80 });
    window.visualViewport!.dispatchEvent(new Event('resize'));
  });
  for (const selector of ['bm-toolbar', '.bm-account-corner', '.bm-corner-right', 'bm-context-toolbar', '.bm-emoji-bar']) {
    await expect.poll(async () => {
      const box = await page.locator(selector).boundingBox();
      return !!box && box.x >= 96 && box.x + box.width <= 338 && box.y >= 120 && box.y + box.height <= 380;
    }, { message: `${selector} must fit the visual viewport` }).toBe(true);
  }
  for (const selector of ['bm-toolbar', '.bm-corner-right', 'bm-context-toolbar', '.bm-emoji-bar']) {
    const buttons = page.locator(selector).getByRole('button');
    for (let i = 0; i < await buttons.count(); i++) {
      const button = buttons.nth(i);
      if (await button.isDisabled()) continue;
      await button.scrollIntoViewIfNeeded();
      await button.click({ trial: true });
    }
  }
  await page.getByRole('button', { name: 'More emoji' }).click();
  const picker = page.getByRole('dialog', { name: 'Emoji picker' });
  await expect.poll(async () => {
    const box = await picker.boundingBox();
    return !!box && box.x >= 96 && box.x + box.width <= 338 && box.y >= 120 && box.y + box.height <= 380;
  }).toBe(true);
});

test('anchored menus fit an offset visual viewport', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 700 });
  await addRoot(page, 180, 200, 'Selected');
  await page.evaluate(() => {
    const shell = document.querySelector<HTMLElement>('.bm-shell')!;
    for (const [side, value] of Object.entries({ top: 20, right: 12, bottom: 20, left: 16 })) {
      shell.style.setProperty(`--bm-safe-${side}`, `${value}px`);
    }
    Object.defineProperty(window.visualViewport!, 'height', { configurable: true, value: 300 });
    Object.defineProperty(window.visualViewport!, 'width', { configurable: true, value: 270 });
    Object.defineProperty(window.visualViewport!, 'offsetTop', { configurable: true, value: 100 });
    Object.defineProperty(window.visualViewport!, 'offsetLeft', { configurable: true, value: 80 });
    window.visualViewport!.dispatchEvent(new Event('resize'));
  });
  const color = page.getByRole('toolbar', { name: 'Selection' }).getByRole('button', { name: 'Color', exact: true });
  await color.scrollIntoViewIfNeeded();
  await color.click();
  const menu = page.getByRole('menu', { name: 'Colors' });
  await expect.poll(async () => {
    const box = await menu.boundingBox();
    return !!box && box.x >= 96 && box.x + box.width <= 338 && box.y >= 120 && box.y + box.height <= 380;
  }).toBe(true);
  const swatch = menu.getByRole('menuitemradio').first();
  await swatch.scrollIntoViewIfNeeded();
  await swatch.click({ trial: true });
  await page.evaluate(() => {
    for (const key of ['height', 'width', 'offsetTop', 'offsetLeft']) Reflect.deleteProperty(window.visualViewport!, key);
    window.visualViewport!.dispatchEvent(new Event('resize'));
  });
  const pane = page.locator('.cdk-overlay-connected-position-bounding-box .cdk-overlay-pane');
  await expect.poll(() => pane.evaluate((el: HTMLElement) => {
    const [, y = '0'] = el.style.translate.split(' ');
    return Math.abs(Number.parseFloat(y) || 0);
  })).toBeLessThan(20);
});

const SETTINGS_KEY = 'friendly-mindmap.settings';

for (const width of [375, 768]) {
  test(`attachment controls are usable at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await addRoot(page, 180, 300, 'Files');
    await page.getByRole('toolbar', { name: 'Selection' }).getByRole('button', { name: 'Notes and attachments' }).click();
    const panel = page.getByRole('complementary', { name: /Notes/ });
    const name = `${'longfilename'.repeat(7)}.txt`;
    await panel.locator('input[type=file]').setInputFiles({ name, mimeType: 'text/plain', buffer: Buffer.from('file') });
    const card = panel.locator('.bm-att');
    const filename = card.locator('.bm-att-name');
    await expect(filename).toHaveText(name);
    const fits = await filename.evaluate((el) => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight);
    expect(fits).toBe(true);
    for (const action of ['Open', 'Download', 'Remove']) {
      const button = card.getByRole('button', { name: `${action} ${name}` });
      await button.scrollIntoViewIfNeeded();
      await button.click({ trial: true });
      const box = await button.boundingBox();
      expect(box!.width).toBeGreaterThanOrEqual(44);
      expect(box!.height).toBeGreaterThanOrEqual(44);
    }
    const remove = card.getByRole('button', { name: `Remove ${name}` });
    await remove.focus();
    await remove.press('Enter');
    await expect(card).toHaveCount(0);
  });

  test(`selection toolbar actions remain reachable at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await addRoot(page, 180, 300, 'Selected');
    const toolbar = page.getByRole('toolbar', { name: 'Selection' });
    const buttons = toolbar.getByRole('button');
    for (let i = 0; i < await buttons.count(); i++) {
      const button = buttons.nth(i);
      await button.scrollIntoViewIfNeeded();
      await button.click({ trial: true, timeout: 3000 });
    }
    await toolbar.getByRole('button', { name: 'Notes and attachments' }).click();
    await expect(page.getByRole('complementary', { name: /Notes/ })).toBeVisible();
  });
}

test('uses the self-hosted Fira Sans font throughout the app', async ({ page }) => {
  const fontState = await page.evaluate(async () => {
    await document.fonts.ready;
    return {
      body: getComputedStyle(document.body).fontFamily,
      button: getComputedStyle(document.querySelector('button')!).fontFamily,
      loaded: document.fonts.check('400 14px "Fira Sans"'),
    };
  });

  expect(fontState.body).toMatch(/^"?Fira Sans"?,/);
  expect(fontState.button).toMatch(/^"?Fira Sans"?,/);
  expect(fontState.loaded).toBe(true);
});

test('update reload action stays clickable beside the account controls', async ({ page }) => {
  await page.evaluate(() => {
    const banners = document.createElement('div');
    banners.className = 'bm-banners';
    const banner = document.createElement('div');
    banner.className = 'bm-banner';
    banner.setAttribute('role', 'status');
    const message = document.createElement('span');
    message.textContent = 'An application update is ready. Save local work and reload to update.';
    const button = document.createElement('button');
    button.className = 'bm-button';
    button.textContent = 'Save and reload';
    button.dataset.testUpdateReload = 'true';
    button.addEventListener('click', () => { document.body.dataset.updateReloaded = 'true'; });
    banner.append(message, button);
    banners.append(banner);
    document.querySelector('.bm-main')?.prepend(banners);
  });

  const reload = page.locator('[data-test-update-reload]');
  const box = await reload.boundingBox();
  expect(box).not.toBeNull();
  const receivesPointer = await page.evaluate(({ x, y }) => {
    return Boolean(document.elementFromPoint(x, y)?.closest('[data-test-update-reload]'));
  }, { x: box!.x + box!.width / 2, y: box!.y + box!.height / 2 });
  expect(receivesPointer).toBe(true);
  await reload.click();
  await expect(page.locator('body')).toHaveAttribute('data-update-reloaded', 'true');

  const accountButton = page.locator('.bm-account-corner button').first();
  const accountBox = await accountButton.boundingBox();
  expect(accountBox).not.toBeNull();
  const accountReceivesPointer = await page.evaluate(({ x, y }) => {
    return Boolean(document.elementFromPoint(x, y)?.closest('.bm-account-corner button'));
  }, { x: accountBox!.x + accountBox!.width / 2, y: accountBox!.y + accountBox!.height / 2 });
  expect(accountReceivesPointer).toBe(true);
});

test('long actionable banners remain reachable in a reduced visual viewport', async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 320, height: 600 });
  await addRoot(page, 180, 200, 'Selected');
  await page.evaluate(() => {
    Object.defineProperty(window.visualViewport!, 'height', { configurable: true, value: 240 });
    Object.defineProperty(window.visualViewport!, 'width', { configurable: true, value: 270 });
    Object.defineProperty(window.visualViewport!, 'offsetTop', { configurable: true, value: 20 });
    Object.defineProperty(window.visualViewport!, 'offsetLeft', { configurable: true, value: 20 });
    window.visualViewport!.dispatchEvent(new Event('resize'));
    const banners = document.createElement('div');
    banners.className = 'bm-banners';
    const banner = document.createElement('div');
    banner.className = 'bm-banner';
    const text = document.createElement('span');
    text.textContent = 'Eine sehr lange Benachrichtigung '.repeat(30);
    const button = document.createElement('button');
    button.className = 'bm-button';
    button.textContent = 'Retry banner';
    banner.append(text, button);
    banners.append(banner);
    document.querySelector('.bm-main')!.prepend(banners);
  });
  const banners = page.locator('.bm-banners');
  await expect.poll(async () => {
    const box = (await banners.boundingBox())!;
    return box.x >= 20 && box.x + box.width <= 290 && box.y >= 20 && box.y + box.height <= 260;
  }).toBe(true);
  const button = banners.getByRole('button', { name: 'Retry banner' });
  await button.scrollIntoViewIfNeeded();
  await button.click({ trial: true });
  const box = (await button.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(20);
  expect(box.x + box.width).toBeLessThanOrEqual(290);
  expect(box.y).toBeGreaterThanOrEqual(20);
  expect(box.y + box.height).toBeLessThanOrEqual(260);
  const selection = page.getByRole('toolbar', { name: 'Selection' });
  await expect.poll(async () => {
    const bounds = await selection.boundingBox();
    return !!bounds && bounds.y >= 20 && bounds.y + bounds.height <= 260;
  }).toBe(true);
  const action = selection.getByRole('button', { name: 'Notes and attachments' });
  await action.scrollIntoViewIfNeeded();
  await action.click({ trial: true });
  const emoji = page.getByRole('toolbar', { name: 'Quick emoji' });
  const emojiBounds = (await emoji.boundingBox())!;
  expect(emojiBounds.y).toBeGreaterThanOrEqual(20);
  expect(emojiBounds.y + emojiBounds.height).toBeLessThanOrEqual(260);
});

/** Parent -> Child (created with Tab), parent at the top-left of the canvas. */
async function parentWithChild(page: Page): Promise<void> {
  await addRoot(page, 120, 120, 'Parent');
  await page.keyboard.press('Tab');
  await page.keyboard.type('Child');
  await page.keyboard.press('Escape');
  await expect(node(page, 'Child')).toBeFocused();
}

async function settle(page: Page): Promise<void> {
  await page.waitForTimeout(1200);
}

async function rightClickCenter(page: Page, selector: string): Promise<void> {
  const box = (await page.locator(selector).first().boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2, { button: 'right' });
}

test.describe('quick emoji', () => {
  test('one click sets and removes an emoji; picked emojis join the list and persist', async ({ page, isMobile }) => {
    test.skip(isMobile, 'mouse click');
    await addRoot(page, 200, 220, 'Task');
    const bar = page.getByRole('toolbar', { name: 'Quick emoji' });
    await expect(bar.locator('.bm-emoji-btn')).toHaveText(['🚩', '✅', '⚠️', '📞', '❌', '🐞', '⌛', '🔄']);

    await bar.getByRole('button', { name: '🚩' }).click();
    await expect(node(page, 'Task')).toContainText('🚩');
    await bar.getByRole('button', { name: '🚩' }).click();
    await expect(node(page, 'Task')).not.toContainText('🚩');

    await bar.getByRole('button', { name: 'More emoji…' }).click();
    const picker = page.getByRole('dialog', { name: 'Emoji picker' });
    await expect(picker.getByRole('heading')).toHaveCount(8);
    await picker.getByRole('button', { name: '🎉' }).click();
    await expect(picker).toHaveCount(0);
    await expect(node(page, 'Task')).toContainText('🎉');
    await expect(bar.locator('.bm-emoji-btn').last()).toHaveText('🎉');

    await bar.getByRole('button', { name: 'More emoji…' }).click();
    await picker.getByLabel('Type or paste an emoji').fill('🦄');
    await page.keyboard.press('Enter');
    await expect(bar.locator('.bm-emoji-btn')).toHaveText(['🚩', '✅', '⚠️', '📞', '❌', '🐞', '⌛', '🔄', '🎉', '🦄']);

    await settle(page);
    await page.reload();
    await node(page, 'Task').click();
    await expect(bar.locator('.bm-emoji-btn')).toHaveText(['🚩', '✅', '⚠️', '📞', '❌', '🐞', '⌛', '🔄', '🎉', '🦄']);
  });

  test('the picker rejects text and closes with Escape', async ({ page, isMobile }) => {
    test.skip(isMobile, 'mouse click');
    await addRoot(page, 200, 220, 'Task');
    await page.getByRole('toolbar', { name: 'Quick emoji' }).getByRole('button', { name: 'More emoji…' }).click();
    const picker = page.getByRole('dialog', { name: 'Emoji picker' });
    const input = picker.getByLabel('Type or paste an emoji');
    await input.fill('hello');
    await input.press('Enter');
    await expect(picker.getByRole('alert')).toHaveText('Enter a single emoji.');
    await input.press('Escape');
    await expect(picker).toHaveCount(0);
  });
});

test.describe('child drag keeps the connection', () => {
  test('dropping on empty canvas keeps the parent link and a manual offset, also after reload', async ({ page, isMobile }) => {
    test.skip(isMobile, 'mouse drag');
    await parentWithChild(page);
    await expect(page.locator('.bm-edge')).toHaveCount(1);
    const before = await rect(page, 'Child');
    const vp = (await page.locator('.bm-viewport').boundingBox())!;
    const target = { x: vp.x + 640, y: vp.y + 460 };
    await page.mouse.move(before.x + 8, before.y + before.height / 2);
    await page.mouse.down();
    await page.mouse.move(target.x, target.y, { steps: 10 });
    await page.mouse.up();

    await expect(node(page, 'Child')).toHaveAttribute('aria-level', '2');
    await expect(page.locator('.bm-edge')).toHaveCount(1);
    const after = await rect(page, 'Child');
    expect(Math.abs(after.x - before.x - (target.x - before.x - 8))).toBeLessThan(16);
    expect(after.y - before.y).toBeGreaterThan(200);

    await settle(page);
    await page.reload();
    await expect(node(page, 'Child')).toHaveAttribute('aria-level', '2');
    await expect(page.locator('.bm-edge')).toHaveCount(1);
    const reloaded = await rect(page, 'Child');
    expect(Math.abs(reloaded.y - after.y)).toBeLessThan(2);
  });

  test('promoting to a root stays explicit', async ({ page }) => {
    await parentWithChild(page);
    await page.keyboard.press('Shift+Tab');
    await expect(node(page, 'Child')).toHaveAttribute('aria-level', '1');
    await expect(page.locator('.bm-edge')).toHaveCount(0);
  });
});

test.describe('line style', () => {
  test('hierarchy edges and cross-links share the same solid default', async ({ page, isMobile }) => {
    test.skip(isMobile, 'mouse drag');
    await parentWithChild(page);
    await addRoot(page, 120, 380, 'Other');
    await page.getByRole('button', { name: 'New connection', exact: true }).click();
    const a = await rect(page, 'Parent');
    const b = await rect(page, 'Other');
    await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 6 });
    await page.mouse.up();
    const hier = page.locator('.bm-edge');
    const link = page.locator('.bm-link:not(.preview)');
    await expect(hier).toHaveCount(1);
    await expect(link).toHaveCount(1);
    for (const edge of [hier, link]) {
      await expect(edge).toHaveCSS('fill', 'none');
      await expect(edge).toHaveCSS('stroke-width', '2px');
      await expect(edge).toHaveCSS('stroke-dasharray', 'none');
    }
  });

  test('the line context menu styles only that edge and the style persists', async ({ page, isMobile }) => {
    test.skip(isMobile, 'mouse right-click');
    await parentWithChild(page);
    await page.keyboard.press('Escape');
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('Tab');
    await page.keyboard.type('Second');
    await page.keyboard.press('Escape');
    await expect(page.locator('.bm-edge')).toHaveCount(2);

    const child = page.locator('.bm-edge').first();
    await rightClickCenter(page, '[data-edge^="h:"]');
    const menu = page.getByRole('menu', { name: 'Line style' });
    await expect(menu).toBeVisible();
    await menu.getByRole('menuitemradio', { name: 'Dashed' }).click();
    await menu.getByRole('menuitemradio', { name: 'Rose' }).click();
    await menu.getByRole('menuitemradio', { name: '4 px' }).click();
    await expect(child).toHaveCSS('stroke-width', '5px');
    await expect(child).toHaveCSS('stroke-dasharray', '20px, 15px');
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);

    await expect(page.locator('.bm-edge').nth(1)).toHaveCSS('stroke-width', '2px');
    await expect(page.locator('.bm-edge').nth(1)).toHaveCSS('stroke-dasharray', 'none');

    await settle(page);
    await page.reload();
    await expect(page.locator('.bm-edge').first()).toHaveCSS('stroke-dasharray', '16px, 12px');
    await expect(page.locator('.bm-edge').first()).toHaveCSS('stroke-width', '4px');
  });

  test('reset returns an edge to the default', async ({ page, isMobile }) => {
    test.skip(isMobile, 'mouse right-click');
    await parentWithChild(page);
    await rightClickCenter(page, '[data-edge^="h:"]');
    const menu = page.getByRole('menu', { name: 'Line style' });
    await menu.getByRole('menuitemradio', { name: 'Dotted' }).click();
    await expect(page.locator('.bm-edge')).not.toHaveCSS('stroke-dasharray', 'none');
    await menu.getByRole('menuitem', { name: 'Reset line style' }).click();
    await expect(page.locator('.bm-edge')).toHaveCSS('stroke-dasharray', 'none');
  });
});

test.describe('Boards and compact controls', () => {
  test('save, export and import actions are in Boards rather than the toolbar', async ({ page }) => {
    const toolbar = page.getByRole('toolbar', { name: 'Editor tools' });
    await expect(toolbar.getByRole('button', { name: 'Save', exact: true })).toHaveCount(0);
    await expect(toolbar.getByRole('button', { name: 'Load', exact: true })).toHaveCount(0);

    await page.getByRole('button', { name: /^Open boards\./ }).click();
    const dialog = page.getByRole('dialog', { name: 'Boards' });
    await expect(dialog.getByRole('button', { name: 'Save changes', exact: true })).toBeVisible();
    const download = page.waitForEvent('download');
    await dialog.getByRole('button', { name: 'Export board…' }).click();
    expect((await download).suggestedFilename()).toMatch(/\.bmm\.json$/);
    await expect(dialog).toHaveCount(0);

    await page.getByRole('button', { name: /^Open boards\./ }).click();
    const chooser = page.waitForEvent('filechooser');
    await page.getByRole('dialog', { name: 'Boards' }).getByRole('button', { name: 'Import board…' }).click();
    expect(await chooser).toBeTruthy();

    await page.getByRole('button', { name: /^Open boards\./ }).click();
    const saveDialog = page.getByRole('dialog', { name: 'Boards' });
    await saveDialog.getByRole('button', { name: 'Save changes', exact: true }).click();
    await expect(saveDialog).toHaveCount(0);
  });

  test('compact controls remain on the left rail with Log in at the far right', async ({ page, isMobile }) => {
    test.skip(!isMobile, 'compact layout');
    await page.setViewportSize({ width: 320, height: 720 });
    const toolbar = page.getByRole('toolbar', { name: 'Editor tools' });
    const toolbarBox = await toolbar.boundingBox();
    const login = page.getByRole('button', { name: 'Log in', exact: true });
    const loginBox = await login.boundingBox();
    const tools = page.locator('.bm-account-tools');
    const boards = tools.getByRole('button', { name: /^Open boards\./ });
    const exportButton = tools.getByRole('button', { name: 'Export' });
    const settingsButton = tools.getByRole('button', { name: 'Settings' });
    const boardsBox = await boards.boundingBox();
    const exportBox = await exportButton.boundingBox();
    const settingsBox = await settingsButton.boundingBox();
    expect(toolbarBox).not.toBeNull();
    expect(toolbarBox!.x).toBeLessThan(12);
    expect(toolbarBox!.height).toBeGreaterThan(toolbarBox!.width);
    expect(loginBox).not.toBeNull();
    expect(boardsBox).not.toBeNull();
    expect(exportBox).not.toBeNull();
    expect(settingsBox).not.toBeNull();
    expect(boardsBox!.x + boardsBox!.width).toBeLessThanOrEqual(exportBox!.x + 1);
    expect(exportBox!.x + exportBox!.width).toBeLessThanOrEqual(settingsBox!.x + 1);
    expect(settingsBox!.x + settingsBox!.width).toBeLessThanOrEqual(loginBox!.x + 1);
    await expect(boards).toHaveAttribute('aria-label', /^Open boards\./);
    await boards.click();

    const dialog = page.getByRole('dialog', { name: 'Boards' });
    const dialogBox = await dialog.boundingBox();
    const viewport = page.viewportSize()!;
    expect(dialogBox).not.toBeNull();
    expect(dialogBox!.x).toBeGreaterThanOrEqual(8);
    expect(dialogBox!.x + dialogBox!.width).toBeLessThanOrEqual(viewport.width - 8);
    const sections = await dialog.locator('.bm-bd-head, .bm-bd-new, .bm-bd-list, .bm-bd-foot').evaluateAll((els) =>
      els.map((el) => {
        const rect = el.getBoundingClientRect();
        return { left: rect.left, right: rect.right };
      }),
    );
    expect(sections.length).toBe(4);
    expect(sections.every((section) => section.left >= dialogBox!.x && section.right <= dialogBox!.x + dialogBox!.width)).toBe(true);
  });

  test('rename from the boards list updates the name in place', async ({ page }) => {
    await page.getByRole('button', { name: /^Open boards\./ }).click();
    const dialog = page.getByRole('dialog', { name: 'Boards' });
    await dialog.getByRole('button', { name: 'Rename Untitled board' }).click();
    const field = dialog.getByRole('textbox', { name: 'Board name', exact: true });
    await expect(field).toBeFocused();
    await field.fill('Roadmap');
    await field.press('Enter');
    await expect(dialog.getByRole('listitem')).toHaveCount(1);
    await expect(dialog.getByRole('button', { name: /^Roadmap/ })).toBeVisible();
    await dialog.getByRole('button', { name: 'Close' }).click();
    await expect(page.getByRole('button', { name: /Current board: Roadmap/ })).toBeVisible();
  });

  test('cancel button leaves the name unchanged', async ({ page }) => {
    await page.getByRole('button', { name: /^Open boards\./ }).click();
    const dialog = page.getByRole('dialog', { name: 'Boards' });
    await dialog.getByRole('button', { name: 'Rename Untitled board' }).click();
    await dialog.getByRole('textbox', { name: 'Board name', exact: true }).fill('Nope');
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog.getByRole('button', { name: /^Untitled board/ })).toBeVisible();
  });

  test('empty name creates a timestamped board; duplicate names are rejected on create and rename', async ({ page }) => {
    await page.getByRole('button', { name: /^Open boards\./ }).click();
    let dialog = page.getByRole('dialog', { name: 'Boards' });
    // Empty submit -> "Board YYYY-MM-DD HH:mm"
    await dialog.getByRole('textbox', { name: 'New board name' }).press('Enter');
    await expect(dialog).toHaveCount(0);
    await page.getByRole('button', { name: /^Open boards\./ }).click();
    dialog = page.getByRole('dialog', { name: 'Boards' });
    await expect(dialog.locator('.bm-board-title').first()).toHaveText(/^Board \d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
    // Duplicate of "Untitled board" (the first board) is rejected with an inline error
    await dialog.getByRole('textbox', { name: 'New board name' }).fill('Untitled board');
    await dialog.getByRole('button', { name: 'Create board', exact: true }).click();
    await expect(dialog.getByRole('alert')).toContainText('already exists');
    await expect(dialog.locator('.bm-bd-item')).toHaveCount(2);
    // Case-sensitive: "untitled board" is allowed
    await dialog.getByRole('textbox', { name: 'New board name' }).fill('untitled board');
    await dialog.getByRole('button', { name: 'Create board', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    // Rename to an existing name is rejected
    await page.getByRole('button', { name: /^Open boards\./ }).click();
    dialog = page.getByRole('dialog', { name: 'Boards' });
    await dialog.getByRole('button', { name: 'Rename Untitled board', exact: true }).click();
    const field = dialog.getByRole('textbox', { name: 'Board name', exact: true });
    await field.fill('untitled board');
    await field.press('Enter');
    await expect(dialog.getByRole('alert')).toContainText('already exists');
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(dialog.getByRole('button', { name: /^Untitled board/ })).toBeVisible();
  });

});

test.describe('settings', () => {
  const openSettings = async (page: Page) => {
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    const dialog = page.locator('bm-settings-dialog');
    await expect(dialog).toBeVisible();
    return dialog;
  };

  test('has Appearance and Language tabs, the version, and a Made by link to adena.dev', async ({ page }) => {
    const dialog = await openSettings(page);
    await expect(dialog.getByRole('tab')).toHaveText(['Appearance', 'Language', 'Emojis']);
    await expect(dialog.getByRole('heading', { level: 2 })).toHaveText('Appearance');
    await expect(dialog.getByText(/^Version \d+\.\d+\.\d+/)).toBeVisible();
    const footer = dialog.locator('.bm-set-footer');
    await expect(footer).toContainText('Made by');
    const link = footer.getByRole('link', { name: 'Muráncsik Adéna Auróra' });
    await expect(link).toHaveAttribute('href', 'https://adena.dev');
    await expect(link).toHaveAttribute('target', '_blank');
  });

  test('theme choice overrides the OS and survives reload; System follows the OS', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    const dialog = await openSettings(page);
    await dialog.getByLabel('Theme', { exact: true }).selectOption('light');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');

    const again = await openSettings(page);
    await again.getByLabel('Theme', { exact: true }).selectOption('system');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await page.emulateMedia({ colorScheme: 'light' });
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  });

  test('Appearance offers only active themes; named themes ignore OS changes and persist', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'light' });
    const dialog = await openSettings(page);
    const select = dialog.getByLabel('Theme', { exact: true });
    await expect(select.locator('option')).toHaveText([
      'Sync with device', 'Light mode', 'Dark mode', 'Pale Rose',
    ]);
    await expect(dialog.getByRole('radio')).toHaveCount(0);
    for (const theme of ['pale-rose']) {
      await select.selectOption(theme);
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      await page.emulateMedia({ colorScheme: 'dark' });
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      await page.emulateMedia({ colorScheme: 'light' });
    }
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'pale-rose');
    await expect(page.locator('html')).toHaveCSS('color-scheme', 'light');
  });

  test('language switches the whole interface and is remembered', async ({ page }) => {
    const dialog = await openSettings(page);
    await dialog.getByRole('tab', { name: 'Language' }).click();
    await dialog.getByRole('radio', { name: 'Français' }).check();
    await expect(dialog.getByRole('heading', { level: 2 })).toHaveText('Langue');
    await expect(page.locator('html')).toHaveAttribute('lang', 'fr');
    await dialog.getByRole('button', { name: 'Fermer' }).click();
    await expect(page.getByRole('button', { name: 'Annuler', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: /Tableaux\. Tableau actuel/ })).toBeVisible();

    await page.reload();
    await expect(page.getByRole('button', { name: 'Paramètres', exact: true })).toBeVisible();
    const stored = await page.evaluate((k) => localStorage.getItem(k), SETTINGS_KEY);
    expect(JSON.parse(stored!)).toMatchObject({ language: 'fr' });

    await page.getByRole('button', { name: 'Paramètres', exact: true }).click();
    await page.getByRole('tab', { name: 'Langue' }).click();
    await page.getByRole('radio', { name: 'Magyar' }).check();
    await expect(page.locator('bm-settings-dialog').getByRole('heading', { level: 2 })).toHaveText('Nyelv');
    await page.getByRole('button', { name: 'Bezárás' }).click();
    await expect(page.getByRole('button', { name: 'Visszavonás', exact: true })).toBeVisible();
  });

  test('palette, selection toolbar and line menu follow the language', async ({ page, isMobile }) => {
    test.skip(isMobile, 'mouse right-click');
    await parentWithChild(page);
    const dialog = await openSettings(page);
    await dialog.getByRole('tab', { name: 'Language' }).click();
    await dialog.getByRole('radio', { name: 'Français' }).check();
    await dialog.getByRole('button', { name: 'Fermer' }).click();
    await page.keyboard.press(`${MOD}+k`);
    const palette = page.getByRole('combobox');
    await expect(palette).toHaveAttribute('placeholder', 'Saisissez une commande…');
    await palette.fill('renommer');
    await expect(page.getByRole('option', { name: /Renommer le tableau/ })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(palette).toHaveCount(0);
    await page.keyboard.press('Escape');
    await node(page, 'Parent').click();
    await expect(page.getByRole('toolbar', { name: 'Sélection' })).toBeVisible();
    // Selected nodes show "+" handles next to the edge, so deselect before opening the line menu.
    await page.keyboard.press('Escape');
    await expect(page.getByRole('toolbar', { name: 'Sélection' })).toBeHidden();
    await rightClickCenter(page, '[data-edge^="h:"]');
    await expect(page.getByRole('menu', { name: 'Style de ligne' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(nodes(page)).toHaveCount(2);
  });
});

test.describe('emoji search and the Emojis settings tab', () => {
  test('the picker filters emojis by keyword', async ({ page, isMobile }) => {
    test.skip(isMobile, 'mouse click');
    await addRoot(page, 200, 220, 'Task');
    await page.getByRole('toolbar', { name: 'Quick emoji' }).getByRole('button', { name: 'More emoji…' }).click();
    const picker = page.getByRole('dialog', { name: 'Emoji picker' });
    const input = picker.getByLabel('Type or paste an emoji');
    await input.fill('mouse');
    await expect(picker.getByRole('button', { name: '🐭', exact: true })).toBeVisible();
    await expect(picker.getByRole('button', { name: '🎉', exact: true })).toHaveCount(0);
    await input.fill('bag');
    await expect(picker.getByRole('button', { name: '🛍️', exact: true })).toBeVisible();
    await input.fill('zzzzqqqq');
    await expect(picker.getByText('No matching emoji.')).toBeVisible();
  });

  test('the Emojis tab adds, reorders and removes custom quick emojis', async ({ page }) => {
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    const dialog = page.locator('bm-settings-dialog');
    await expect(dialog).toBeVisible();
    await dialog.getByRole('tab', { name: 'Emojis' }).click();
    await expect(dialog.locator('.bm-set-emoji-row')).toHaveCount(0);
    const search = dialog.locator('#bm-set-emoji-search');
    await search.fill('mouse');
    await dialog.getByRole('button', { name: 'Add to quick bar 🐭' }).click();
    await search.fill('bag');
    await dialog.getByRole('button', { name: 'Add to quick bar 🛍️' }).click();
    await expect(dialog.locator('.bm-set-emoji-row .bm-set-emoji-glyph')).toHaveText(['🐭', '🛍️']);
    await dialog.locator('.bm-set-emoji-row').first().getByRole('button', { name: 'Move down' }).click();
    await expect(dialog.locator('.bm-set-emoji-row .bm-set-emoji-glyph')).toHaveText(['🛍️', '🐭']);
    await dialog.locator('.bm-set-emoji-row').first().getByRole('button', { name: 'Remove from quick bar' }).click();
    await expect(dialog.locator('.bm-set-emoji-row .bm-set-emoji-glyph')).toHaveText(['🐭']);
    await dialog.getByRole('button', { name: 'Close', exact: true }).click();
    await addRoot(page, 200, 220, 'EmojiNode');
    await node(page, 'EmojiNode').click();
    const bar = page.getByRole('toolbar', { name: 'Quick emoji' });
    await expect(bar.locator('.bm-emoji-btn').last()).toHaveText('🐭');
  });
});

test.describe('send root subtree to another board', () => {
  test('root context menu offers Send to board; child menu does not; the move relocates the whole subtree', async ({ page }) => {
    // Create the target board first, then switch back and build the tree.
    await page.getByRole('button', { name: /^Open boards\./ }).click();
    let dialog = page.getByRole('dialog', { name: 'Boards' });
    await dialog.getByRole('textbox', { name: 'New board name' }).fill('Archive');
    await dialog.getByRole('button', { name: 'Create board', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await page.getByRole('button', { name: /^Open boards\./ }).click();
    dialog = page.getByRole('dialog', { name: 'Boards' });
    await dialog.getByRole('button', { name: /^Untitled board/ }).click();
    await expect(dialog).toHaveCount(0);

    await buildTree(page);
    // Child node menu has no Send to board item.
    const ra = await rect(page, 'A');
    await page.mouse.click(ra.x + ra.width / 2, ra.y + ra.height / 2, { button: 'right' });
    const childMenu = page.getByRole('menu', { name: 'Node actions' });
    await expect(childMenu.getByRole('menuitem', { name: 'Send to board…' })).toHaveCount(0);
    await page.keyboard.press('Escape');

    const r = await rect(page, 'Root');
    await page.mouse.click(r.x + r.width / 2, r.y + r.height / 2, { button: 'right' });
    const menu = page.getByRole('menu', { name: 'Node actions' });
    await menu.getByRole('menuitem', { name: 'Send to board…' }).click();

    dialog = page.getByRole('dialog', { name: 'Boards' });
    await dialog.getByRole('button', { name: /^Archive/ }).click();
    const confirm = page.getByRole('alertdialog');
    await expect(confirm).toContainText('Root');
    await expect(confirm).toContainText('Archive');
    await confirm.getByRole('button', { name: 'Move' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(nodes(page)).toHaveCount(0);

    await page.getByRole('button', { name: /^Open boards\./ }).click();
    dialog = page.getByRole('dialog', { name: 'Boards' });
    await dialog.getByRole('button', { name: /^Archive/ }).click();
    await expect(dialog).toHaveCount(0);
    await expect(node(page, 'Root')).toBeVisible();
    await expect(node(page, 'A')).toBeVisible();
    await expect(node(page, 'A1')).toBeVisible();
    await expect(node(page, 'B')).toBeVisible();
  });
});
