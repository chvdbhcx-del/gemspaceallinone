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
  window.__accounts = [
    { acc: 'a1', name: 'Анна', color: '#1e88e5', avatar: null },
    { acc: 'a2', name: 'Рабочий', color: '#43a047', avatar: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAADklEQVR4nGNoAAMGCAUAKg4GARWeQtcAAAAASUVORK5CYII=' },
  ];
  window.__doc = {
    topics: [{ id: 'texts', name: '⚡ Заряды' }, { id: 'pay', name: '💳 Реквизиты' }],
    notes: [
      { id: 'n1', topic: 'texts', text: 'Напоминание об оплате: счёт действует до пятницы, потом цена может измениться.', at: now - 9e7 },
      { id: 'n2', topic: 'texts', text: '', at: now - 9e6, files: [{ id: 'f1', name: 'Прайс декабрь.pdf', mime: 'application/pdf', size: 1258291, path: 'x' }] },
      { id: 'n3', topic: 'texts', text: 'Добрый день! Ваш заказ собран, доставка завтра с 10 до 14.\nПодскажите, кто будет принимать?', at: now - 6e5 },
    ],
  };
  // a picture of its own for each file
  const picture = async (id) => {
    const c = Object.assign(document.createElement('canvas'), { width: 300, height: 200 }), g = c.getContext('2d'), n = [...id].reduce((s, x) => s * 7 + x.charCodeAt(0), 0);
    g.fillStyle = `hsl(${(n * 47) % 360} 55% 55%)`; g.fillRect(0, 0, 300, 200);
    g.fillStyle = `hsl(${(n * 47 + 60) % 360} 70% 75%)`; g.beginPath(); g.arc(120 + (n % 60), 110, 60, 0, 7); g.fill();
    return (await new Promise((ok) => c.toBlob(ok))).arrayBuffer();
  };
  const invoke = (cmd, args, opts) => {
    window.__calls.push([cmd, args]);
    if (window.__fail[cmd]) return Promise.reject(window.__fail[cmd]);
    if (cmd === 'draft_get') return Promise.resolve(JSON.parse(JSON.stringify(window.__doc)));
    if (cmd === 'draft_accounts') return Promise.resolve(window.__accounts);
    if (cmd === 'draft_menu') return Promise.resolve({ open: false, here: false, esc: false });
    if (cmd === 'draft_save') window.__doc = args.doc;
    if (cmd === 'draft_pick') return Promise.resolve(window.__pick || [{ id: 'f2', name: 'Договор.docx', mime: '', size: 20480, path: 'y' }]);
    if (cmd === 'draft_put') {
      const name = new TextDecoder().decode(Uint8Array.from(atob(opts.headers.name), (c) => c.charCodeAt(0)));
      return Promise.resolve({ id: 'p' + window.__calls.length, name, mime: /png$/.test(name) ? 'image/png' : 'image/jpeg', size: args.length, path: 'z' });
    }
    if (cmd === 'draft_file') return picture(args.id);
    return Promise.resolve(null);
  };
  window.__TAURI__ = {
    core: { invoke },
    event: { listen: (name, fn) => { (window.__on = window.__on || {})[name] = fn; return Promise.resolve(() => {}); } },
  };
  Object.defineProperty(navigator, 'clipboard', { value: { writeText: (t) => { window.__copied.push(t); return Promise.resolve(); } } });
};

(async () => {
  const browser = await chromium.launch({ ignoreDefaultArgs: ['--hide-scrollbars'] });
  const errors = [];
  const page = async (file, width, height, colorScheme = 'dark', locale = 'ru-RU') => {
    const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2, colorScheme, locale });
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
      assert(may.includes('allow-' + cmd.replace(/_/g, '-')), `${cmd} is not allowed`);
    }
  };
  // the buttons of a note are there only under the mouse
  const press = async (note, label) => { await note.hover(); await note.getByLabel(label).click(); };
  const step = async (name, fn) => { await fn(); console.log('ok  ' + name); };
  const shots = process.argv[2];

  const p = await page('draft.html', 396, 576);
  await p.waitForSelector('.note');
  if (shots) {
    await p.screenshot({ path: path.join(shots, 'dark.png'), omitBackground: true });
    const light = await page('draft.html', 396, 576, 'light');
    await light.waitForSelector('.note');
    await light.screenshot({ path: path.join(shots, 'light.png'), omitBackground: true });
  }
  await step('every note has its own copy button', async () => {
    assert.equal(await p.locator('.note').count(), 3);
    assert.equal(await p.locator('.note [aria-label^="Копировать"]').count(), 3);
    await press(p.locator('.note').nth(2), 'Копировать');
    assert.deepEqual(await p.evaluate(() => window.__copied), ['Добрый день! Ваш заказ собран, доставка завтра с 10 до 14.\nПодскажите, кто будет принимать?']);
    await press(p.locator('.note').nth(1), 'Копировать файл');
    assert.deepEqual(await p.calls('draft_copy_file'), [{ note: 'n2' }]);
  });
  await step('a note goes into the open chat; a refusal is shown', async () => {
    await press(p.locator('.note').first(), 'Вставить в открытый чат');
    assert.match((await p.calls('draft_insert'))[0].text, /^Напоминание/);
    await press(p.locator('.note').nth(1), 'Вставить в открытый чат');
    assert.deepEqual((await p.calls('draft_insert'))[1], { text: '', notes: ['n2'] }, 'a file goes there too');
    await p.evaluate(() => { window.__fail.draft_insert = 'Сначала откройте аккаунт'; });
    await press(p.locator('.note').first(), 'Вставить в открытый чат');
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
    await press(p.locator('.note').last(), 'Изменить');
    await p.locator('#text').fill('новый текст');
    await p.keyboard.press('Enter');
    assert.equal((await p.doc()).notes.at(-1).text, 'новый текст');
    assert.equal(await p.locator('#text').inputValue(), 'недописано');
    await press(p.locator('.note').last(), 'Изменить');
    await p.keyboard.press('Escape');
    assert.equal((await p.calls('draft_hide')).length, 0);
    await p.keyboard.press('Escape');
    assert.equal((await p.calls('draft_hide')).length, 1);
  });
  await step('a deleted note comes back', async () => {
    await press(p.locator('.note').first(), 'Удалить');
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
    if (shots) await p.screenshot({ path: path.join(shots, 'menu.png'), omitBackground: true });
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
    assert.equal((await p.doc()).notes.at(-1).files[0].name, 'Договор.docx');
  });
  await step('the header drags the window', async () => {
    await p.locator('.grip').hover(); await p.mouse.down(); await p.mouse.up();
    assert.equal((await p.calls('draft_drag')).length, 1);
    await p.setViewportSize({ width: 640, height: 576 });
    const bar = await p.locator('#tabs').boundingBox();
    await p.mouse.move(bar.x + bar.width - 4, bar.y + bar.height / 2); await p.mouse.down(); await p.mouse.up();
    assert.equal((await p.calls('draft_drag')).length, 2, 'the free place after the tabs drags too');
    await p.locator('.tab.on').click();
    assert.equal((await p.calls('draft_drag')).length, 2, 'a tab does not');
    await p.setViewportSize({ width: 396, height: 576 });
  });
  await step('every edge and corner resizes it', async () => {
    for (const [x, y] of [[190, 9], [190, 567], [9, 280], [387, 280], [10, 10], [386, 10], [10, 566], [386, 566]]) { await p.mouse.move(x, y); await p.mouse.down(); await p.mouse.up(); }
    assert.deepEqual((await p.calls('draft_drag')).slice(2).map((c) => c.side), ['North', 'South', 'West', 'East', 'NorthWest', 'NorthEast', 'SouthWest', 'SouthEast']);
  });
  await seen(p, allowed('draft.json'));

  await step('the capsules float over the notes; the last note ends above a field that grew', async () => {
    const f = await page('draft.html', 396, 420);
    await f.waitForSelector('.note');
    if (shots) {
      await f.evaluate(() => { document.getElementById('notes').scrollTop = 60; });
      await f.screenshot({ path: path.join(shots, 'float.png'), omitBackground: true });
      await f.evaluate(() => { const n = document.getElementById('notes'); n.scrollTop = n.scrollHeight; });
    }
    for (const id of ['head', 'foot', 'form']) assert.equal(await f.evaluate((x) => getComputedStyle(document.getElementById(x)).backgroundColor, id), 'rgba(0, 0, 0, 0)');
    const gap = () => f.evaluate(() => document.querySelector('#text').getBoundingClientRect().top - [...document.querySelectorAll('.note')].pop().getBoundingClientRect().bottom);
    assert(await gap() >= 15.5, 'above one line: ' + await gap());
    await f.locator('#text').fill('1\n2\n3\n4\n5');
    await f.waitForFunction(() => document.getElementById('foot').offsetHeight > 100);
    await f.waitForTimeout(100);
    assert(await gap() >= 15.5, 'above five lines: ' + await gap());
  });
  await step('English on a system in another language: nothing Russian is left but the notes', async () => {
    const e = await page('draft.html', 396, 576, 'dark', 'en-US');
    await e.waitForSelector('.note');
    if (shots) await e.screenshot({ path: path.join(shots, 'en.png'), omitBackground: true });
    const left = () => e.evaluate(() => [...document.querySelectorAll('body *')].filter((x) => !x.closest('p, script, .file b') && !['Реквизиты'].some((w) => x.textContent.includes(w)))
      .flatMap((x) => [x.title, x.getAttribute('aria-label'), x.placeholder, x.children.length ? '' : x.textContent]).filter((s) => /[а-яё]/i.test(s || '')));
    assert.deepEqual(await left(), []);
    assert.equal(await e.locator('.tab.on').textContent(), '⚡ Ready texts');
    await e.locator('.tab.on').click({ button: 'right' });
    assert.deepEqual(await left(), []);
    await e.getByRole('menuitem', { name: 'Rename' }).click();
    await e.keyboard.press('Enter');
    assert.equal((await e.calls('draft_save')).length, 0, 'a name left as it was is not a change');
    await e.evaluate(() => { window.__fail.draft_insert = 'E_X: Сначала откройте аккаунт'; });
    await press(e.locator('.note').first(), 'Insert into the open chat');
    await e.getByText('Open an account first').waitFor();
    await e.evaluate(() => { window.__fail.draft_pick = 'Файл «a.zip» больше 30 МБ'; });
    await e.getByLabel('Attach a file').click();
    await e.getByText('The file “a.zip” is larger than 30 MB').waitFor();
  });
  await step('every Russian text of the pages and the answers of draft.rs has its English', async () => {
    const src = fs.readFileSync(path.join(ROOT, 'desktop/ui/draft.js'), 'utf8').replace(/^\s*\/\/.*$/gm, '') + fs.readFileSync(path.join(ROOT, 'desktop/ui/draft-menu.js'), 'utf8').replace(/^\s*\/\/.*$/gm, '') + [...fs.readFileSync(path.join(ROOT, 'desktop/ui/draft-menu.html'), 'utf8').matchAll(/>([^<\n]*[а-яё][^<\n]*)</gi)].map((m) => `'${m[1]}'`).join();
    const rust = fs.readFileSync(path.join(ROOT, 'desktop/src/draft.rs'), 'utf8').split('#[cfg(test)]')[0].replace(/^\s*\/\/.*$/gm, '');
    const texts = [...src.matchAll(/'([^'\n]*[а-яё][^'\n]*)'/gi), ...rust.matchAll(/"([^"\n]*[а-яё][^"\n]*)"/gi)].map((m) => m[1].replace(/\{[^}]*\}/g, 'x')).filter((s) => !['Файлы копируются только в Windows'].includes(s));
    assert(texts.length > 25);
    const e = await page('draft.html', 396, 576, 'dark', 'en-US');
    assert.deepEqual(await e.evaluate((all) => all.filter((s) => /[а-яё]/i.test(t(s).replace('Настройки → Общие', ''))), texts), []);
  });

  const b = await page('draft-bubble.html', 68, 68);
  await step('the button: a click opens, a drag only moves, a right click opens its menu', async () => {
    await b.mouse.click(34, 34);
    assert.equal((await b.calls('draft_toggle')).length, 1);
    await b.mouse.move(34, 34); await b.mouse.down(); await b.mouse.move(48, 40); await b.mouse.up();
    assert.equal((await b.calls('draft_drag')).length, 1);
    assert.equal((await b.calls('draft_toggle')).length, 1);
    await b.mouse.move(34, 34); await b.mouse.down(); await b.mouse.move(2, 2); await b.mouse.up();
    assert.equal((await b.calls('draft_drag')).length, 2, 'a quick drag, off the round button at once');
    assert.equal((await b.calls('draft_toggle')).length, 1);
    await b.mouse.click(34, 34);
    assert.equal((await b.calls('draft_toggle')).length, 2);
    await b.mouse.click(34, 34, { button: 'right' });
    assert.deepEqual(await b.calls('draft_menu'), [{ show: true }]);
  });
  await seen(b, allowed('draft-bubble.json'));

  const size = /MENU_SIZE: \(f64, f64\) = \((\d+)\.0, (\d+)\.0\)/.exec(fs.readFileSync(path.join(ROOT, 'desktop/src/draft.rs'), 'utf8')).slice(1).map(Number);
  await step('the menu: fits its window, says how things are, switches, Esc and a click elsewhere close it', async () => {
    const m = await page('draft-menu.html', ...size);
    await m.waitForFunction(() => window.__calls.length && document.querySelector('#toggle span').textContent);
    await m.waitForTimeout(300);
    const fits = () => m.evaluate(() => { const c = document.getElementById('card'), last = c.lastElementChild.getBoundingClientRect(), r = c.getBoundingClientRect(); return [r.bottom - last.bottom, c.scrollWidth - c.clientWidth, ...[...document.querySelectorAll('button > span')].map((x) => Math.max(0, x.scrollWidth - x.clientWidth))]; });
    assert.deepEqual(await fits(), [6, 0, 0, 0, 0, 0]);
    if (shots) await m.screenshot({ path: path.join(shots, 'button-menu.png'), omitBackground: true });
    assert.equal(await m.locator('#toggle').textContent(), 'Открыть черновик');
    await m.keyboard.press('ArrowDown'); await m.keyboard.press('ArrowDown'); await m.keyboard.press('Enter');
    await m.locator('#esc').click();
    assert.deepEqual(await m.calls('draft_set'), [{ here: true }, { esc: true }]);
    assert.equal(await m.locator('[aria-checked=true]').count(), 2);
    await m.locator('#here').click();
    assert.deepEqual((await m.calls('draft_set')).at(-1), { here: false });
    if (shots) { await m.waitForTimeout(300); await m.screenshot({ path: path.join(shots, 'button-menu-on.png'), omitBackground: true }); }
    await m.keyboard.press('Escape');
    assert.deepEqual((await m.calls('draft_menu')).at(-1), { show: false });
    await m.evaluate(() => window.dispatchEvent(new Event('blur')));
    assert.equal((await m.calls('draft_menu')).filter((x) => x && x.show === false).length, 2);
    await m.locator('#off').click();
    assert.equal((await m.calls('draft_bubble_off')).length, 1);
    await seen(m, allowed('draft-menu.json'));
    const en = await page('draft-menu.html', ...size, 'dark', 'en-US');
    await en.waitForFunction(() => document.querySelector('#toggle span').textContent === 'Open drafts');
    if (shots) {
      const l = await page('draft-menu.html', ...size, 'light');
      await l.waitForTimeout(500);
      await l.screenshot({ path: path.join(shots, 'button-menu-light.png'), omitBackground: true });
    }
  });
  await step('a message saved in a chat comes in with its account, and loses nothing being written', async () => {
    const s = await page('draft.html', 396, 576);
    await s.waitForSelector('.note');
    await s.locator('#text').fill('недописано');
    const from = { acc: 'a1', name: 'Анна <b>', color: '#1e88e5', chat: 'Кафе «Терраса» и очень длинное название группы клиентов' };
    const add = (id) => s.evaluate(([id, from]) => window.__on['draft-add']({ payload: { topic: { id: 'chats', name: '💬 Из чатов' }, note: { id, topic: 'chats', text: 'Где посмотреть оплату?', at: Date.now(), from } } }), [id, from]);
    await add('c1'); await add('c1');
    assert.equal(await s.locator('.tab.on').textContent(), '⚡ Заряды', 'the open topic stays');
    assert.equal(await s.locator('#text').inputValue(), 'недописано');
    await s.locator('.tab', { hasText: 'Из чатов' }).click();
    await add('c2');
    assert.equal(await s.locator('.note').count(), 2);
    assert.equal(await s.locator('.who i').first().textContent(), 'А', 'no picture: the first letter');
    await s.evaluate((from) => window.__on['draft-add']({ payload: { topic: { id: 'chats' }, note: { id: 'c3', topic: 'chats', text: 'x', at: Date.now(), from: { ...from, acc: 'a2' } } } }), from);
    assert.match(await s.locator('.who i').last().evaluate((i) => getComputedStyle(i).backgroundImage + i.textContent), /^url\("data:image\/png;base64,[^)]+"\)$/, 'the picture of the account');
    assert.equal(await s.locator('.who b').first().textContent(), 'Анна <b>');
    assert.equal(await s.locator('.who').first().getAttribute('title'), `Сохранено с аккаунта «${from.name}», чат «${from.chat}»`);
    assert(await s.evaluate(() => { const w = document.querySelector('.who'); return w.scrollWidth <= w.clientWidth; }), 'a long name is cut');
    if (shots) await s.screenshot({ path: path.join(shots, 'from-chat.png'), omitBackground: true });
    const bar = s.locator('.note footer').first(), shown = () => bar.evaluate((f) => getComputedStyle(f).pointerEvents + ' ' + getComputedStyle(f).opacity);
    await s.mouse.move(1, 1);
    await s.waitForFunction(() => getComputedStyle(document.querySelector('.note footer')).opacity === '0');
    assert.equal(await shown(), 'none 0', 'no buttons until the mouse is on the note');
    assert(await s.evaluate(() => document.querySelector('.note').offsetHeight) < 70, 'a short note is low');
    await s.locator('.note').first().hover();
    await s.waitForFunction(() => getComputedStyle(document.querySelector('.note footer')).opacity === '1');
    if (shots) await s.screenshot({ path: path.join(shots, 'hover.png'), omitBackground: true });
    await s.mouse.move(1, 1);
    await s.locator('.note').first().getByLabel('Копировать').focus();
    await s.keyboard.press('Tab');
    await s.waitForFunction(() => getComputedStyle(document.querySelector('.note footer')).opacity === '1');
    await press(s.locator('.note').first(), 'Изменить');
    await s.locator('#text').fill('исправлено');
    await s.keyboard.press('Enter');
    assert.deepEqual((await s.doc()).notes.find((n) => n.id === 'c1').from, from);
  });
  // what Ctrl+V gives the page: a copied picture is image.png, files have their names
  const paste = (pg, files, text = '') => pg.evaluate(([files, text]) => {
    const d = new DataTransfer();
    if (text) d.setData('text/plain', text);
    for (const [name, type] of files) d.items.add(new File(['x'.repeat(5000)], name, { type }));
    const e = new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true });
    document.querySelector('#text').dispatchEvent(e);
    return e.defaultPrevented;
  }, [files, text]);
  await step('a pasted picture is kept at once, several together are one pack; a text is left to the field', async () => {
    const s = await page('draft.html', 396, 576);
    await s.waitForSelector('.note');
    await s.locator('#text').fill('недописано');
    assert(await paste(s, [['image.png', 'image/png']]));
    await s.waitForFunction(() => window.__doc.notes.length === 4);
    assert.match((await s.doc()).notes.at(-1).files[0].name, /^Фото \d\d\.\d\d \d\d-\d\d-\d\d\.png$/);
    assert(await paste(s, [1, 2, 3, 4].map((i) => [`photo_${i}.jpg`, 'image/jpeg'])));
    await s.waitForFunction(() => window.__doc.notes.length === 5);
    const pack = (await s.doc()).notes.at(-1);
    assert.deepEqual(pack.files.map((f) => f.name), ['photo_1.jpg', 'photo_2.jpg', 'photo_3.jpg', 'photo_4.jpg']);
    assert.equal(await s.locator('.note').last().locator('.pics span').count(), 4);
    await s.waitForFunction(() => [...document.querySelectorAll('.pic, .pics span')].every((x) => /^url/.test(getComputedStyle(x).backgroundImage)));
    assert.equal(await s.locator('#text').inputValue(), 'недописано');
    if (shots) await s.screenshot({ path: path.join(shots, 'pack.png'), omitBackground: true });
    await press(s.locator('.note').last(), 'Вставить в открытый чат');
    assert.deepEqual((await s.calls('draft_insert')).at(-1), { text: '', notes: [pack.id] });
    await press(s.locator('.note').last(), 'Копировать файлы');
    assert.deepEqual((await s.calls('draft_copy_file')).at(-1), { note: pack.id });
    assert.equal(await paste(s, [['image.png', 'image/png']], 'ячейка'), false, 'a table cell comes as a picture too: its text wins');
    await s.evaluate(() => { window.__pick = Array.from({ length: 31 }, (_, i) => ({ id: 'k' + i, name: `${i}.jpg`, mime: 'image/jpeg', size: 9, path: 'x' })); });
    await s.locator('#attach').click();
    await s.waitForFunction(() => window.__doc.notes.length === 7);
    assert.deepEqual((await s.doc()).notes.slice(-2).map((n) => n.files.length), [30, 1]);
    await s.evaluate(() => { window.__fail.draft_put = 'Файл «a.png» больше 30 МБ'; });
    await paste(s, [['a.png', 'image/png']]);
    await s.getByText('больше 30 МБ').waitFor();
    assert.equal((await s.doc()).notes.length, 7);
    await seen(s, allowed('draft.json'));
  });
  await step('several notes: one account for all, all into the chat, deleted and back', async () => {
    const s = await page('draft.html', 396, 576);
    await s.waitForSelector('.note');
    const note = s.locator('.note');
    await note.last().click({ button: 'right' }); await s.getByRole('menuitem', { name: 'Выбрать' }).click();
    assert.equal(await s.locator('#count').textContent(), 'Выбрано: 1');
    assert(await s.locator('#form').isHidden());
    await note.first().click();
    assert.equal(await s.locator('#count').textContent(), 'Выбрано: 2');
    if (shots) await s.screenshot({ path: path.join(shots, 'picked.png'), omitBackground: true });
    await s.locator('#pickAcc').click();
    await s.locator('.acc', { hasText: 'Рабочий' }).waitFor();
    if (shots) await s.screenshot({ path: path.join(shots, 'picked-account.png'), omitBackground: true });
    await s.locator('.acc', { hasText: 'Рабочий' }).click();
    assert.deepEqual((await s.doc()).notes.map((n) => n.from && n.from.acc), ['a2', undefined, 'a2']);
    assert(await s.locator('#picked').isHidden(), 'done: the field is back');
    await s.getByRole('button', { name: 'Вернуть' }).click();
    assert.deepEqual((await s.doc()).notes.map((n) => n.from), [undefined, undefined, undefined]);
    // Ctrl+click begins too; all of them; Esc leaves only the selecting
    await note.nth(1).click({ modifiers: ['Control'] });
    await s.locator('#pickAll').click();
    assert.equal(await s.locator('.check[aria-checked=true]').count(), 3);
    await s.keyboard.press('Escape');
    assert.equal(await s.locator('.check').count(), 0);
    assert.equal((await s.calls('draft_hide')).length, 0);
    await note.nth(1).click({ modifiers: ['Control'] });
    await note.nth(1).click();
    assert(await s.locator('#pickAcc').isDisabled(), 'nothing is selected');
    await s.locator('#pickAll').click();
    await s.locator('#pickInsert').click();
    const sent = (await s.calls('draft_insert')).at(-1);
    assert.deepEqual(sent.notes, ['n2']);
    assert.match(sent.text, /^Напоминание[^]*\n\nДобрый день/);
    await s.waitForSelector('#picked', { state: 'hidden' });
    await note.first().click({ modifiers: ['Control'] }); await note.last().click();
    await s.locator('#pickDel').click();
    assert.deepEqual((await s.doc()).notes.map((n) => n.id), ['n2']);
    await s.getByRole('button', { name: 'Вернуть' }).click();
    assert.deepEqual((await s.doc()).notes.map((n) => n.id), ['n1', 'n2', 'n3']);
    // at the end of a long list the last note stays whole when it gets the line of an account
    await s.setViewportSize({ width: 396, height: 336 });
    await s.evaluate(() => { const n = document.getElementById('notes'); n.scrollTop = n.scrollHeight; });
    await note.last().click({ button: 'right' }); await s.getByRole('menuitem', { name: 'Аккаунт' }).click();
    await s.locator('.acc', { hasText: 'Анна' }).click();
    assert(await s.evaluate(() => { const n = document.getElementById('notes'); return n.scrollHeight - n.scrollTop - n.clientHeight < 4; }), 'still at the end');
    // the smallest window
    await s.setViewportSize({ width: 336, height: 336 });
    await s.evaluate(() => { const n = document.getElementById('notes'); n.scrollTop = n.scrollHeight; });
    await note.last().click({ modifiers: ['Control'] });
    assert(await s.evaluate(() => document.querySelector('.note.on').getBoundingClientRect().bottom <= document.querySelector('.bar').getBoundingClientRect().top), 'the note stays above the buttons');
    assert.deepEqual(await s.evaluate(() => [...document.querySelectorAll('.acts, .acts button, .bar')].filter((x) => x.scrollWidth > x.clientWidth).length), 0);
    const e = await page('draft.html', 336, 336, 'light', 'en-US');
    await e.waitForSelector('.note');
    await e.locator('.note').last().click({ modifiers: ['Control'] });
    assert.deepEqual(await e.evaluate(() => [...document.querySelectorAll('.acts, .acts button, .bar')].filter((x) => x.scrollWidth > x.clientWidth).length), 0);
    assert(!/[а-яё]/i.test(await e.locator('#picked').innerText()));
    if (shots) await e.screenshot({ path: path.join(shots, 'picked-small.png'), omitBackground: true });
  });
  await step('a right click on a note: its menu, and any account for it', async () => {
    const a = await page('draft.html', 396, 576);
    await a.waitForSelector('.note');
    const note = a.locator('.note').last(), item = (name) => a.locator('#menu').getByRole('menuitem', { name });
    const inside = () => a.evaluate(() => { const r = document.getElementById('menu').getBoundingClientRect(); return r.left >= 15 && r.top >= 15 && r.right <= innerWidth - 15 && r.bottom <= innerHeight - 15; });
    await note.locator('p').click({ button: 'right' });
    assert.deepEqual(await a.locator('#menu button > span').allTextContents(), ['Копировать', 'Вставить в открытый чат', 'Изменить', 'Аккаунт', 'Выбрать', 'Удалить']);
    assert(await inside());
    if (shots) await a.screenshot({ path: path.join(shots, 'note-menu.png'), omitBackground: true });
    await item('Аккаунт').click();
    await a.locator('.accs').waitFor();
    assert(await inside());
    assert.deepEqual(await a.locator('.accs button').allTextContents(), ['Без аккаунта', 'ААнна', 'Рабочий']);
    assert.equal(await a.locator('#menu input').count(), 0, 'no search for a few accounts');
    if (shots) await a.screenshot({ path: path.join(shots, 'note-account.png'), omitBackground: true });
    await a.locator('.acc', { hasText: 'Рабочий' }).click();
    assert.deepEqual((await a.doc()).notes.at(-1).from, { acc: 'a2', name: 'Рабочий', color: '#43a047', chat: '' });
    assert.equal(await note.locator('.who').getAttribute('title'), 'Аккаунт «Рабочий»');
    if (shots) await a.screenshot({ path: path.join(shots, 'note-owned.png'), omitBackground: true });
    // the one it has is ticked, and choosing it again changes nothing
    const saves = (await a.calls('draft_save')).length;
    await note.click({ button: 'right' }); await item('Аккаунт').click();
    await a.locator('.acc[aria-checked=true]', { hasText: 'Рабочий' }).click();
    assert.equal((await a.calls('draft_save')).length, saves);
    // none, and back
    await note.click({ button: 'right' }); await item('Аккаунт').click();
    await a.locator('.acc', { hasText: 'Без аккаунта' }).click();
    assert.equal((await a.doc()).notes.at(-1).from, undefined);
    await a.getByRole('button', { name: 'Вернуть' }).click();
    assert.equal((await a.doc()).notes.at(-1).from.acc, 'a2');
    // a file, the other items, Esc
    await a.locator('.note').nth(1).click({ button: 'right' });
    assert.deepEqual(await a.locator('#menu button > span').allTextContents(), ['Копировать файл', 'Вставить в открытый чат', 'Аккаунт', 'Выбрать', 'Удалить']);
    await item('Копировать файл').click();
    assert.equal((await a.calls('draft_copy_file')).length, 1);
    await note.click({ button: 'right' }); await item('Аккаунт').click(); await a.locator('.back').click(); await item('Изменить').click();
    assert.match(await a.locator('#text').inputValue(), /^Добрый день/);
    await note.click({ button: 'right' }); await a.keyboard.press('Escape');
    assert.equal(await a.locator('#menu').count(), 0);
    assert(await a.locator('#editing').isVisible(), 'Esc closes only the menu');
    // fifty accounts in the smallest window: a search, Enter takes the first found
    await a.setViewportSize({ width: 336, height: 336 });
    await a.evaluate(() => { window.__accounts = Array.from({ length: 50 }, (_, i) => ({ acc: 'm' + i, name: `Менеджер ${i} с длинным названием аккаунта`, color: '#8e24aa', avatar: null })); });
    await note.click({ button: 'right' }); await item('Аккаунт').click();
    await a.locator('#menu input').waitFor();
    assert(await inside());
    await a.keyboard.type('менеджер 37'); await a.keyboard.press('Enter');
    assert.equal((await a.doc()).notes.at(-1).from.acc, 'm37');
    await seen(a, allowed('draft.json'));
    // selected text keeps the usual menu, which copies the selection
    await a.keyboard.press('Escape');
    await a.evaluate(() => getSelection().selectAllChildren(document.querySelector('.note:last-child p')));
    await note.locator('p').click({ button: 'right' });
    assert.equal(await a.locator('#menu').count(), 0);
  });
  assert.deepEqual(errors, []);
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
