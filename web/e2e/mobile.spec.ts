import { Page, expect, test } from '@playwright/test';
import { addRoot, node, openApp, rect } from './helpers';

test.beforeEach(async ({ page, isMobile }) => {
  test.skip(!isMobile, 'touch-only scenarios');
  await openApp(page);
});

async function touch(page: Page, type: string, x: number, y: number, pointerId = 7): Promise<void> {
  await page.evaluate(
    ({ type, x, y, pointerId }) => {
      const target = document.elementFromPoint(x, y) ?? document.body;
      target.dispatchEvent(
        new PointerEvent(type, {
          pointerId,
          pointerType: 'touch',
          isPrimary: pointerId === 7,
          clientX: x,
          clientY: y,
          button: type === 'pointermove' ? -1 : 0,
          buttons: type === 'pointerup' ? 0 : 1,
          bubbles: true,
          cancelable: true,
        }),
      );
    },
    { type, x, y, pointerId },
  );
}

test('tap selects, double-tap edits', async ({ page }) => {
  await addRoot(page, 120, 200, 'Tap me');
  await page.locator('.bm-viewport').tap({ position: { x: 20, y: 500 } });
  await expect(node(page, 'Tap me')).toHaveAttribute('aria-selected', 'false');
  const r = await rect(page, 'Tap me');
  await page.touchscreen.tap(r.x + r.width / 2, r.y + r.height / 2);
  await expect(node(page, 'Tap me')).toHaveAttribute('aria-selected', 'true');
  await page.touchscreen.tap(r.x + r.width / 2, r.y + r.height / 2);
  await page.touchscreen.tap(r.x + r.width / 2, r.y + r.height / 2);
  await expect(page.getByRole('textbox', { name: 'Node text' })).toBeVisible();
});

for (const width of [375, 768]) {
  test(`full touch workflow fits at ${width}px`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width, height: 700 });
    const fits = async (selector: string) => {
      const bounds = await page.locator(selector).boundingBox();
      expect(bounds).not.toBeNull();
      expect(bounds!.x).toBeGreaterThanOrEqual(0);
      expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(width + 1);
      expect(bounds!.y).toBeGreaterThanOrEqual(0);
      expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(701);
    };

    await page.getByRole('button', { name: 'Settings', exact: true }).tap();
    const settings = page.getByRole('dialog', { name: 'Settings' });
    await expect(settings).toBeVisible();
    await fits('bm-settings-dialog');
    await settings.getByRole('tab', { name: 'Language' }).tap();
    await settings.getByRole('button', { name: 'Close' }).tap();

    await page.getByRole('button', { name: 'New node', exact: true }).tap();
    await page.locator('.bm-viewport').tap({ position: { x: 140, y: 180 } });
    await page.getByRole('textbox', { name: 'Node text' }).fill('Source node');
    await page.locator('.bm-viewport').tap({ position: { x: width / 2, y: 600 }, timeout: 5000 });
    await expect(node(page, 'Source node')).toBeVisible();
    await node(page, 'Source node').tap();
    await page.getByRole('toolbar', { name: 'Selection' }).getByRole('button', { name: 'Notes and attachments' }).tap();
    const panel = page.getByRole('complementary', { name: /Notes/ });
    await expect(panel).toBeVisible();
    await panel.locator('input[type=file]').setInputFiles({
      name: 'note.txt', mimeType: 'text/plain', buffer: Buffer.from('attachment'),
    });
    await expect(panel.getByText('note.txt')).toBeVisible();
    await fits('bm-notes-panel');
    await panel.getByRole('button', { name: 'Close notes' }).tap();

    await node(page, 'Source node').evaluate((element) => {
      const data = new DataTransfer();
      data.items.add(new File(['x'], `${'longfilename'.repeat(16)}.txt`, { type: 'text/plain' }));
      element.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: data }));
    });
    const toast = page.locator('.bm-toast');
    await expect(toast).toBeVisible();
    await fits('.bm-toast');
    await toast.getByRole('button', { name: 'Dismiss' }).tap();

    await page.getByRole('button', { name: /New node shape/ }).tap();
    await page.getByRole('menuitemradio', { name: 'Checklist' }).tap();
    await page.locator('.bm-viewport').tap({ position: { x: Math.min(width - 80, 260), y: 360 } });
    await page.getByRole('textbox', { name: 'Node text' }).fill('Checklist');
    await page.locator('.bm-viewport').tap({ position: { x: width / 2, y: 600 }, timeout: 5000 });
    await page.getByRole('treeitem', { name: 'Checklist, checklist', exact: true }).tap();
    await page.getByRole('button', { name: '+ Add item' }).tap();
    const item = page.getByRole('textbox', { name: 'Item 1' });
    await item.fill('a long checklist item '.repeat(12));
    await expect.poll(() => item.evaluate((element: HTMLTextAreaElement) => element.scrollHeight <= element.clientHeight + 1)).toBe(true);

    await page.getByRole('button', { name: /^Open boards\./ }).tap();
    const boards = page.getByRole('dialog', { name: 'Boards' });
    await fits('bm-board-switcher');
    await boards.getByLabel('New board name').fill('Target board');
    await boards.getByRole('button', { name: 'Create board' }).tap();
    await page.getByRole('button', { name: 'New node', exact: true }).tap();
    await page.locator('.bm-viewport').tap({ position: { x: 140, y: 180 } });
    await page.getByRole('textbox', { name: 'Node text' }).fill('Destination node');
    await page.locator('.bm-viewport').tap({ position: { x: width / 2, y: 600 }, timeout: 5000 });
    await page.getByRole('button', { name: /^Open boards\./ }).tap();
    await boards.getByRole('button', { name: /^Untitled board/ }).tap();
    await node(page, 'Source node').tap();
    await page.getByRole('toolbar', { name: 'Selection' }).getByRole('button', { name: 'Links to other boards' }).tap();
    const links = page.getByRole('dialog', { name: 'Links to other boards' });
    await links.getByLabel('Destination board').selectOption({ label: 'Target board' });
    await links.getByLabel('Destination node').selectOption({ label: 'Destination node' });
    await links.getByRole('button', { name: 'Add link' }).tap();
    await links.getByRole('button', { name: 'Target board / Destination node', exact: true }).tap();
    await expect(page.getByRole('treeitem', { name: 'Destination node, checklist', exact: true }))
      .toHaveAttribute('aria-selected', 'true');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  });
}

test('long-press opens the node context menu', async ({ page }) => {
  await addRoot(page, 120, 200, 'Hold');
  const r = await rect(page, 'Hold');
  const x = r.x + r.width / 2;
  const y = r.y + r.height / 2;
  await touch(page, 'pointerdown', x, y);
  await page.waitForTimeout(650);
  await touch(page, 'pointerup', x, y);
  const menu = page.getByRole('menu', { name: 'Node actions' });
  await expect(menu).toBeVisible();
  await menu.getByRole('menuitem', { name: 'Add child' }).tap();
  await expect(page.getByRole('textbox', { name: 'Node text' })).toBeVisible();
});

test('drag moves a node (free mode)', async ({ page }) => {
  await page.getByRole('button', { name: 'Auto align' }).tap();
  await addRoot(page, 80, 160, 'Drag');
  const r = await rect(page, 'Drag');
  const x = r.x + 10;
  const y = r.y + 10;
  await touch(page, 'pointerdown', x, y);
  for (let i = 1; i <= 5; i++) {
    await touch(page, 'pointermove', x + i * 16, y + i * 12);
    await page.waitForTimeout(20);
  }
  await touch(page, 'pointerup', x + 80, y + 60);
  const after = await rect(page, 'Drag');
  expect(after.x - r.x).toBeGreaterThan(50);
  expect(after.y - r.y).toBeGreaterThan(30);
});

test('two-finger pinch zooms', async ({ page }) => {
  const vp = (await page.locator('.bm-viewport').boundingBox())!;
  const tools = page.getByRole('toolbar', { name: 'Editor tools' });
  const before = await tools.boundingBox();
  const cx = vp.x + vp.width / 2;
  const cy = vp.y + vp.height / 2;
  await touch(page, 'pointerdown', cx - 40, cy, 7);
  await touch(page, 'pointerdown', cx + 40, cy, 8);
  await touch(page, 'pointermove', cx + 120, cy, 8);
  await page.waitForTimeout(50);
  await touch(page, 'pointerup', cx + 120, cy, 8);
  await touch(page, 'pointerup', cx - 40, cy, 7);
  await expect(page.getByRole('button', { name: 'Reset zoom to 100%' })).toHaveText(/2\d\d%/);
  expect(await tools.boundingBox()).toEqual(before);
  const viewportMeta = await page.locator('meta[name=viewport]').getAttribute('content');
  expect(viewportMeta).not.toMatch(/user-scalable\s*=\s*no|maximum-scale\s*=\s*1(?:\D|$)/i);
});

test('keyboard viewport changes keep the edited node visible without recentering', async ({ page }) => {
  await addRoot(page, 150, 520, 'Edit here');
  const item = node(page, 'Edit here');
  await item.tap();
  await item.tap();
  await expect(page.getByRole('textbox', { name: 'Node text' })).toBeVisible();
  const transform = () => page.locator('.bm-world').evaluate((el) => getComputedStyle(el).transform);
  const before = await transform();
  await page.evaluate(async () => {
    window.visualViewport!.dispatchEvent(new Event('resize'));
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  expect(await transform()).toBe(before);
  await page.evaluate(() => {
    Object.defineProperty(window.visualViewport!, 'height', { configurable: true, value: 400 });
    window.visualViewport!.dispatchEvent(new Event('resize'));
  });
  await expect.poll(async () => (await item.boundingBox())!.y + (await item.boundingBox())!.height).toBeLessThanOrEqual(400);
  const during = await transform();
  expect(during).not.toBe(before);
  await page.evaluate(async () => {
    Reflect.deleteProperty(window.visualViewport!, 'height');
    window.visualViewport!.dispatchEvent(new Event('resize'));
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  expect(await transform()).toBe(during);
  await page.keyboard.press('Escape');
  await page.evaluate(async () => {
    Object.defineProperty(window.visualViewport!, 'height', { configurable: true, value: 200 });
    window.visualViewport!.dispatchEvent(new Event('resize'));
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  expect(await transform()).toBe(during);
});

test('editing starts in view when the visual viewport is already reduced', async ({ page }) => {
  await addRoot(page, 150, 300, 'Edit later');
  await page.evaluate(() => {
    Object.defineProperty(window.visualViewport!, 'height', { configurable: true, value: 400 });
    window.visualViewport!.dispatchEvent(new Event('resize'));
  });
  const item = node(page, 'Edit later');
  await item.tap();
  await item.tap();
  await expect(page.getByRole('textbox', { name: 'Node text' })).toBeVisible();
  await expect.poll(async () => {
    const box = (await item.boundingBox())!;
    return box.y + box.height;
  }).toBeLessThanOrEqual(400);
});

test('a growing edited node stays above the simulated keyboard', async ({ page }) => {
  await addRoot(page, 150, 300, 'Growing');
  const item = node(page, 'Growing');
  await item.tap();
  await item.tap();
  const editor = page.getByRole('textbox', { name: 'Node text' });
  const editedNode = page.locator('[data-node-id]').first();
  await expect(editor).toBeVisible();
  await page.evaluate(() => {
    Object.defineProperty(window.visualViewport!, 'height', { configurable: true, value: 400 });
    window.visualViewport!.dispatchEvent(new Event('resize'));
  });
  await editor.fill('A growing note '.repeat(14));
  await expect.poll(async () => {
    const box = (await editedNode.boundingBox())!;
    return box.y + box.height;
  }).toBeLessThanOrEqual(400);
  await editor.fill('A growing note '.repeat(120));
  await expect.poll(async () => (await editedNode.boundingBox())!.height).toBeGreaterThan(400);
  await editor.evaluate((element) => {
    const text = element.querySelector('p')!.firstChild!;
    const selection = document.getSelection()!;
    selection.collapse(text, text.textContent!.length);
    document.dispatchEvent(new Event('selectionchange'));
  });
  await expect.poll(() => page.evaluate(() => {
    const selection = document.getSelection();
    if (!selection?.rangeCount) return false;
    const range = selection.getRangeAt(0).cloneRange();
    range.collapse(false);
    const rect = range.getBoundingClientRect();
    const vp = document.querySelector('.bm-viewport')!;
    const bounds = vp.getBoundingClientRect();
    return rect.height > 0 && rect.top >= 0 && rect.bottom <= 400 &&
      rect.left >= bounds.left && rect.right <= bounds.right &&
      vp.scrollTop === 0 && vp.scrollLeft === 0;
  })).toBe(true);
});

for (const width of [375, 768]) {
  test(`touch actions add, connect and attach nodes at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await addRoot(page, 120, 250, 'First');
    await addRoot(page, 230, 400, 'Second');

    await node(page, 'Second').getByRole('button', { name: 'Add child' }).tap();
    await expect(page.getByRole('textbox', { name: 'Node text' })).toBeVisible();
    await expect(page.locator('[data-node-id]')).toHaveCount(3);
    await page.getByRole('button', { name: 'Fit to screen' }).tap();
    await node(page, 'First').tap();
    const attach = page.getByRole('toolbar', { name: 'Selection' }).getByRole('button', { name: 'Attach to another parent' });
    await attach.tap();
    const dialog = page.getByRole('dialog', { name: 'Attach to another parent' });
    await dialog.getByLabel('New parent').selectOption({ label: 'Second' });
    await dialog.getByRole('button', { name: 'Attach', exact: true }).tap();
    await expect(node(page, 'First')).toHaveAttribute('aria-level', '2');

    await page.getByRole('button', { name: 'Fit to screen' }).tap();
    await page.getByRole('button', { name: 'New connection', exact: true }).tap();
    const from = await rect(page, 'First');
    const to = await rect(page, 'Second');
    const x = from.x + from.width / 2;
    const y = from.y + from.height / 2;
    const endX = to.x + to.width / 2;
    const endY = to.y + to.height / 2;
    await touch(page, 'pointerdown', x, y);
    await touch(page, 'pointermove', endX, endY);
    await touch(page, 'pointerup', endX, endY);
    await expect(page.locator('.bm-link:not(.preview)')).toHaveCount(1);
  });
}
test('hand tool stays active after a touch pan (sticky hand)', async ({ page }) => {
  await page.getByRole('button', { name: 'Hand', exact: true }).first().tap();
  await expect(page.locator('.bm-viewport')).toHaveAttribute('data-tool', 'hand');
  const vp = (await page.locator('.bm-viewport').boundingBox())!;
  const cx = vp.x + vp.width / 2;
  const cy = vp.y + vp.height / 2;
  await touch(page, 'pointerdown', cx, cy);
  await touch(page, 'pointermove', cx + 60, cy + 40);
  await touch(page, 'pointerup', cx + 60, cy + 40);
  await expect(page.locator('.bm-viewport')).toHaveAttribute('data-tool', 'hand');
});

test('single tap on an already-selected node enters edit', async ({ page }) => {
  await addRoot(page, 120, 200, 'TapEdit');
  const r = await rect(page, 'TapEdit');
  const x = r.x + r.width / 2;
  const y = r.y + r.height / 2;
  await page.touchscreen.tap(x, y);
  await expect(node(page, 'TapEdit')).toHaveAttribute('aria-selected', 'true');
  await page.touchscreen.tap(x, y);
  await expect(page.getByRole('textbox', { name: 'Node text' })).toBeVisible();
});
