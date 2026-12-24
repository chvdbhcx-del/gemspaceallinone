// «Черновик» (desktop/ui/draft*.{html,js}) in Chromium with a stand-in for Tauri: node tests/ui/draft.spec.js [folder for screenshots]
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { chromium } = require('./pw');

const ROOT = path.resolve(__dirname, '../..');
const url = (f) => 'file://' + path.join(ROOT, 'desktop/ui', f);
const allowed = (f) => JSON.parse(fs.readFileSync(path.join(ROOT, 'desktop/capabilities', f), 'utf8')).permissions;

const TAURI = () => {
  const now = Date.now();
  window.__calls = [];
  window.__copied = [];
  window.__fail = {};
  window.__doc = {
    topics: [{ id: 'texts', name: '⚡ Заряды' }, { id: 'pay', name: '💳 Реквизиты' }],
    notes: [
      { id: 'n1', topic: 'texts', text: 'Напоминание об оплате: счёт действует до пятницы, потом цена может измениться.', at: now - 9e7 },
      { id: 'n2', topic: 'texts', text: '', at: now - 9e6, file: { id: 'f1', name: 'Прайс декабрь.pdf', mime: 'application/pdf', size: 1258291, path: 'x' } },
      { id: 'n3', topic: 'texts', text: 'Добрый день! Ваш заказ собран, доставка завтра с 10 до 14.\nПодскажите, кто будет принимать?', at: now - 6e5 },
    ],
  };
  const invoke = (cmd, args) => {
    window.__calls.push([cmd, args]);
    if (window.__fail[cmd]) return Promise.reject(window.__fail[cmd]);
    if (cmd === 'draft_get') return Promise.resolve(JSON.parse(JSON.stringify(window.__doc)));
    if (cmd === 'draft_save') window.__doc = args.doc;
    if (cmd === 'draft_pick') return Promise.resolve([{ id: 'f2', name: 'Договор.docx', mime: '', size: 20480, path: 'y' }]);
    return Promise.resolve(null);
  };
  window.__TAURI__ = {
    core: { invoke },
    event: { listen: () => Promise.resolve(() => {}) },
    window: { getCurrentWindow: () => ({ startResizeDragging: (side) => { window.__calls.push(['resize', side]); return Promise.resolve(); }, startDragging: () => { window.__calls.push(['drag']); return Promise.resolve(); } }) },
    menu: { Menu: { new: (o) => { window.__menu = o.items; return Promise.resolve({ popup: () => Promise.resolve() }); } } },
  };
  Object.defineProperty(navigator, 'clipboard', { value: { writeText: (t) => { window.__copied.push(t); return Promise.resolve(); } } });
};

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const page = async (file, width, height, colorScheme = 'dark') => {
    const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2, colorScheme, locale: 'ru-RU' });
    await ctx.addInitScript(TAURI);
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errors.push(e.message));
    await p.goto(url(file));
    p.calls = (cmd) => p.evaluate((c) => window.__calls.filter((x) => x[0] === c).map((x) => x[1]), cmd);
    p.doc = () => p.evaluate(() => window.__doc);
    return p;
  };
  const seen = async (p, may) => {
    for (const cmd of await p.evaluate(() => window.__calls.map((c) => c[0]))) {
      if (!['drag', 'resize'].includes(cmd)) assert(may.includes('allow-' + cmd.replace(/_/g, '-')), `${cmd} is not allowed`);
    }
  };
  const step = async (name, fn) => { await fn(); console.log('ok  ' + name); };
  const shots = process.argv[2];

  const p = await page('draft.html', 380, 560);
  await p.waitForSelector('.note');
  if (shots) {
    await p.screenshot({ path: path.join(shots, 'dark.png') });
    const light = await page('draft.html', 380, 560, 'light');
    await light.waitForSelector('.note');
    await light.screenshot({ path: path.join(shots, 'light.png') });
  }
  await step('every note has its own copy button, in sight without hovering', async () => {
    assert.equal(await p.locator('.note').count(), 3);
    for (const b of await p.locator('.note [aria-label^="Копировать"]').all()) assert(await b.isVisible());
    await p.locator('.note').nth(2).getByLabel('Копировать').click();
    assert.deepEqual(await p.evaluate(() => window.__copied), ['Добрый день! Ваш заказ собран, доставка завтра с 10 до 14.\nПодскажите, кто будет принимать?']);
    await p.locator('.note').nth(1).getByLabel('Копировать файл').click();
    assert.deepEqual(await p.calls('draft_copy_file'), [{ note: 'n2' }]);
  });
  await step('a note goes into the open chat; a refusal is shown', async () => {
    await p.locator('.note').first().getByLabel('Вставить в открытый чат').click();
    assert.match((await p.calls('draft_insert'))[0].text, /^Напоминание/);
    await p.evaluate(() => { window.__fail.draft_insert = 'Сначала откройте аккаунт'; });
    await p.locator('.note').first().getByLabel('Вставить в открытый чат').click();
    await p.getByText('Сначала откройте аккаунт').waitFor();
  });
  await step('Enter saves, Shift+Enter is a new line, markup stays text', async () => {
    await p.locator('#text').fill('<b>раз</b>');
    await p.keyboard.press('Shift+Enter');
    await p.keyboard.type('два');
    await p.keyboard.press('Enter');
    assert.equal((await p.doc()).notes.at(-1).text, '<b>раз</b>\nдва');
    assert.equal(await p.locator('.note').last().locator('p b').count(), 0);
    assert.equal(await p.locator('#text').inputValue(), '');
  });
  await step('editing keeps the unsaved text; Esc leaves the editing first, then closes', async () => {
    await p.locator('#text').fill('недописано');
    await p.locator('.note').last().getByLabel('Изменить').click();
    await p.locator('#text').fill('новый текст');
    await p.keyboard.press('Enter');
    assert.equal((await p.doc()).notes.at(-1).text, 'новый текст');
    assert.equal(await p.locator('#text').inputValue(), 'недописано');
    await p.locator('.note').last().getByLabel('Изменить').click();
    await p.keyboard.press('Escape');
    assert.equal((await p.calls('draft_hide')).length, 0);
    await p.keyboard.press('Escape');
    assert.equal((await p.calls('draft_hide')).length, 1);
  });
  await step('a deleted note comes back', async () => {
    await p.locator('.note').first().getByLabel('Удалить').click();
    assert.equal((await p.doc()).notes.length, 3);
    await p.getByRole('button', { name: 'Вернуть' }).click();
    assert.equal((await p.doc()).notes[0].id, 'n1');
  });
  await step('topics: new, renamed, each with its own unsaved text, deleted and back', async () => {
    await p.getByLabel('Новая тема').click();
    await p.keyboard.type('Доставка');
    await p.keyboard.press('Enter');
    assert.equal(await p.locator('.tab.on').textContent(), 'Доставка');
    assert.equal(await p.locator('#text').inputValue(), '');
    await p.getByText('Здесь пока пусто').waitFor();
    await p.locator('#attach').click();
    await p.getByText('Договор.docx').waitFor();
    assert.equal(await p.locator('#tabs svg').count(), 1, 'only the plus: a topic is changed from its right-click menu');
    const menu = async (name, item) => { await p.locator('.tab', { hasText: name }).click({ button: 'right' }); await p.getByRole('menuitem', { name: item }).click(); };
    await p.locator('.tab.on').click({ button: 'right' });
    if (shots) await p.screenshot({ path: path.join(shots, 'menu.png') });
    await p.keyboard.press('Escape');
    assert.equal(await p.locator('#menu').count(), 0);
    await menu('Доставка', 'Переименовать');
    await p.keyboard.press('Escape');
    assert.equal((await p.calls('draft_hide')).length, 1, 'Esc closes only the menu and the name');
    await menu('Доставка', 'Переименовать');
    await p.keyboard.type('Курьеры');
    await p.keyboard.press('Enter');
    assert.equal((await p.doc()).topics.at(-1).name, 'Курьеры');
    await menu('Курьеры', 'Удалить');
    assert.equal((await p.doc()).topics.length, 2);
    assert.equal(await p.locator('#text').inputValue(), 'недописано');
    await p.getByRole('button', { name: 'Вернуть' }).click();
    assert.equal((await p.doc()).topics.length, 3);
    assert.equal((await p.doc()).notes.at(-1).file.name, 'Договор.docx');
  });
  await step('the header drags the window', async () => {
    await p.mouse.move(120, 24); await p.mouse.down(); await p.mouse.up();
    assert.equal((await p.calls('drag')).length, 1);
  });
  await step('every edge and corner resizes it', async () => {
    for (const [x, y] of [[190, 1], [190, 559], [1, 280], [379, 280], [2, 2], [378, 2], [2, 558], [378, 558]]) { await p.mouse.move(x, y); await p.mouse.down(); await p.mouse.up(); }
    assert.deepEqual(await p.calls('resize'), ['North', 'South', 'West', 'East', 'NorthWest', 'NorthEast', 'SouthWest', 'SouthEast']);
    assert.equal((await p.calls('drag')).length, 1, 'an edge never moves the window');
    assert(allowed('draft.json').includes('core:window:allow-start-resize-dragging'));
  });
  await seen(p, allowed('draft.json'));

  const b = await page('draft-bubble.html', 68, 68);
  await step('the button: a click opens, a drag only moves, a right click can hide it', async () => {
    await b.mouse.click(34, 34);
    assert.equal((await b.calls('draft_toggle')).length, 1);
    await b.mouse.move(34, 34); await b.mouse.down(); await b.mouse.move(48, 40); await b.mouse.up();
    assert.equal((await b.calls('drag')).length, 1);
    assert.equal((await b.calls('draft_toggle')).length, 1);
    await b.mouse.click(34, 34);
    assert.equal((await b.calls('draft_toggle')).length, 2);
    await b.mouse.click(34, 34, { button: 'right' });
    await b.evaluate(() => window.__menu.find((i) => i.id === 'off').action());
    assert.equal((await b.calls('draft_bubble_off')).length, 1);
  });
  await seen(b, allowed('draft-bubble.json'));
  assert.deepEqual(errors, []);
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
