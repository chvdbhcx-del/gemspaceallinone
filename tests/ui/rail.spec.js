// Smoke test of the desktop rail UI (desktop/ui) in Chromium, fed by the demo state (docs/demo/demo-state.js)
// with every Tauri command recorded: Ctrl+K, the three rail views, settings, «Все чаты», a tile drag and the
// grid edge drag. Fails on a page error or console.error, and on a command the rail's ACL would deny.
//   node tests/ui/rail.spec.js
'use strict';
const path = require('path');
const fs = require('fs');
const assert = require('assert');
const { chromium } = require('./pw');

const ROOT = path.resolve(__dirname, '../..');
const RAIL = 'file://' + path.join(ROOT, 'desktop/ui/index.html');
const ALLOWED = new Set(JSON.parse(fs.readFileSync(path.join(ROOT, 'desktop/capabilities/rail.json'), 'utf8')).permissions);

// runs after demo-state.js: records every invoke, and answers set_settings with a state push as the app does
const RECORDER = `(() => {
  const t = window.__TAURI__, orig = t.core.invoke, listeners = {};
  window.__calls = [];
  window.__push = async (patch) => {
    const s = JSON.parse(JSON.stringify(await orig('get_state')));
    Object.assign(s, patch || {});
    (listeners.state || []).forEach((cb) => cb({ payload: s }));
  };
  window.__emit = (n, payload) => (listeners[n] || []).forEach((cb) => cb({ payload }));
  t.core.invoke = (cmd, args) => {
    window.__calls.push([cmd, JSON.parse(JSON.stringify(args || {}))]);
    // a step may answer some commands itself (window.__answer returns a promise, or nothing to pass on)
    const own = window.__answer && window.__answer(cmd, args);
    if (own) return own;
    if (cmd === 'set_settings') return orig('get_state').then((s) => { s.settings = args.settings; setTimeout(() => window.__push(), 0); return null; });
    return orig(cmd, args);
  };
  const listen = t.event.listen;
  t.event.listen = (n, cb) => { (listeners[n] = listeners[n] || []).push(cb); return listen(n, cb); };
})();`;

const perm = (cmd) => 'allow-' + cmd.replace(/_/g, '-');

async function main() {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'ru-RU' });
  await ctx.addInitScript({ path: path.join(ROOT, 'docs/demo/demo-state.js') });
  await ctx.addInitScript({ content: RECORDER });
  const p = await ctx.newPage();
  const errors = [];
  p.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error') errors.push('console.error: ' + m.text()); });
  const calls = (cmd) => p.evaluate((c) => window.__calls.filter((x) => x[0] === c).map((x) => x[1]), cmd);
  const steps = [];
  const step = async (name, fn) => { await fn(); steps.push(name); console.log('ok  ' + name); };

  await p.goto(RAIL);
  await p.waitForFunction(() => document.querySelectorAll('#tiles .tile').length > 0);
  await p.evaluate(() => { try { localStorage.setItem('gs-tip-rclick', '1'); } catch (e) {} });
  await p.waitForTimeout(300);

  await step('Ctrl+K opens and Esc closes the account search', async () => {
    await p.locator('body').click({ position: { x: 600, y: 400 } }).catch(() => {});
    await p.keyboard.press('Control+k');
    await p.waitForSelector('#qs-wrap:not([hidden])');
    assert.ok((await calls('set_search')).some((a) => a.open === true), 'set_search {open:true} not sent');
    await p.keyboard.press('Escape');
    await p.waitForSelector('#qs-wrap', { state: 'hidden' });
    assert.ok((await calls('set_search')).some((a) => a.open === false), 'set_search {open:false} not sent');
  });

  const setView = async (v) => {
    await p.click('#gear');
    await p.waitForSelector('#overlay:not([hidden]) #s-view');
    await p.click(`#s-view button[data-v="${v}"]`);
    await p.click('#ov-close'); // settings save as they change; × keeps them
    await p.waitForSelector('#overlay', { state: 'hidden' });
    await p.waitForFunction((v) => document.body.dataset.view === v, v);
  };
  await step('settings switch the rail to list, grid and classic', async () => {
    for (const v of ['list', 'grid', 'classic']) await setView(v);
    const views = (await calls('set_settings')).map((a) => a.settings.rail_view);
    assert.deepStrictEqual(views, ['list', 'grid', 'classic']);
  });

  await step('settings: «Только личные сообщения» for all accounts', async () => {
    await p.evaluate(() => { window.__answer = (cmd) => (cmd === 'set_personal_only' ? Promise.resolve(null) : null); });
    await p.click('#gear');
    await p.waitForSelector('#overlay:not([hidden]) #s-personal', { state: 'attached' });
    await p.locator('#s-personal').evaluate((el) => el.closest('label').scrollIntoView({ block: 'center' }));
    if (process.env.SHOT_DIR) await p.waitForTimeout(800), await p.screenshot({ path: path.join(process.env.SHOT_DIR, 'settings-personal.png') });
    await p.locator('#s-personal').evaluate((el) => el.closest('label').click());
    await p.waitForFunction(() => window.__calls.some((x) => x[0] === 'set_personal_only'));
    assert.deepStrictEqual((await calls('set_personal_only')).pop(), { id: null, on: true });
    await p.click('#ov-close'); // settings save as they change; × keeps them
    await p.waitForSelector('#overlay', { state: 'hidden' });
    await p.evaluate(() => { window.__answer = null; });
  });

  await step('settings: «Как часто проверять» Авто, Свои and off with the patrol', async () => {
    await p.click('#gear');
    await p.waitForSelector('#overlay:not([hidden]) #s-pace', { state: 'attached' });
    assert.ok(await p.locator('#s-pace [data-v="auto"]').evaluate((b) => b.classList.contains('on')), 'Авто is the default');
    assert.match(await p.textContent('#s-pace-sum'), /ГБ/);
    if (!(await p.locator('#s-patrol').isChecked())) await p.locator('#s-patrol').evaluate((el) => el.closest('label').click());
    await p.locator('#s-pace [data-v="custom"]').evaluate((b) => b.click());
    await p.locator('#s-pace-every').evaluate((i) => i.parentElement.querySelector('[data-d="1"]').click());
    await p.locator('#s-patrol').evaluate((el) => el.closest('label').click());
    assert.ok(await p.locator('#s-pace-row').evaluate((r) => r.classList.contains('off')), 'no patrol: the pace row is dimmed');
    await p.locator('#s-patrol').evaluate((el) => el.closest('label').click());
    await p.click('#ov-close'); // settings save as they change; × keeps them
    await p.waitForSelector('#overlay', { state: 'hidden' });
    const s = (await calls('set_settings')).pop().settings;
    assert.deepStrictEqual([s.patrol, s.patrol_pace, s.patrol_every, s.patrol_slots, s.patrol_visit], [true, 'custom', 5, 2, 30]);
  });

  await step('settings: «Сортировка чатов» on, «Готово» moved up, «С метками» off', async () => {
    await p.click('#gear');
    await p.waitForSelector('#overlay:not([hidden]) #s-sort', { state: 'attached' });
    assert.ok(await p.locator('#s-sort-rules').evaluate((b) => b.classList.contains('off')), 'rules dimmed while off');
    await p.locator('#s-sort').evaluate((el) => el.closest('label').click());
    await p.waitForFunction(() => !document.querySelector('#s-sort-rules').classList.contains('off'));
    await p.locator('#s-sort-rules [data-mv="3"][data-d="-1"]').evaluate((b) => b.click());
    await p.locator('#s-sort-rules [data-sort="3"]').evaluate((i) => i.closest('label').click());
    await p.click('#ov-close');
    await p.waitForSelector('#overlay', { state: 'hidden' });
    const c = (await calls('set_settings')).pop().settings.chat_sort;
    assert.deepStrictEqual(c, { enabled: true, rules: [{ id: 'unread', on: true }, { id: 'status', on: true }, { id: 'done', on: true }, { id: 'labels', on: false }] });
  });

  await step('settings: «Пул VPN» takes a pasted proxy list and the change interval', async () => {
    await p.evaluate(() => { window.__answer = (cmd) => (cmd === 'pool_add' ? Promise.resolve({ added: 2, same: 0, errors: [] }) : cmd === 'pool_config' ? Promise.resolve(null) : null); });
    await p.click('#gear');
    await p.waitForSelector('#overlay:not([hidden]) #s-pool', { state: 'attached' });
    assert.match(await p.textContent('#s-pool-list'), /Выходов пока нет/);
    assert.ok(await p.locator('#s-pool-paste-box').evaluate((b) => b.hidden), 'paste box closed');
    await p.locator('#s-pool-paste').evaluate((b) => b.click());
    await p.fill('#s-pool-text', 'socks5://u:p@1.2.3.4:1080 DE\n5.6.7.8:1080:u:p NL');
    await p.locator('#s-pool-text-add').evaluate((b) => b.click());
    await p.waitForFunction(() => document.querySelector('#s-pool-paste-box').hidden);
    await p.locator('#s-pool-days [data-v="14"]').evaluate((b) => b.click());
    await p.waitForTimeout(50);
    await p.click('#ov-close');
    await p.waitForSelector('#overlay', { state: 'hidden' });
    await p.evaluate(() => { window.__answer = null; });
    const add = (await calls('pool_add')).pop();
    assert.deepStrictEqual(add, { files: [], list: 'socks5://u:p@1.2.3.4:1080 DE\n5.6.7.8:1080:u:p NL' });
    const cfg = (await calls('pool_config')).pop();
    assert.deepStrictEqual(cfg, { everyDays: 14, sameCountry: true });
  });

  await step('«Автоответы»: the ready text on for every account, by the clock and round the clock', async () => {
    await p.click('#autoreply');
    await p.waitForSelector('#s-night', { state: 'attached' });
    assert.strictEqual(await p.textContent('#ov-title'), 'Автоответы');
    assert.deepStrictEqual(await p.$$eval('#mod-tabs button', (b) => b.map((x) => x.firstChild.textContent)), ['Настройки', 'Чаты', 'Журнал']);
    assert.ok(await p.isVisible('#s-night-text'), 'the options show while it is off');
    await p.click('#s-night + .switch');
    await p.selectOption('#s-night-away', '30');
    await p.fill('#s-night-text', 'Добрый вечер! Ответим после {до}.');
    await p.fill('#s-night-to', '8');
    await p.press('#s-night-to', 'Tab');
    assert.strictEqual(await p.inputValue('#s-night-to'), '08:00');
    assert.strictEqual(await p.textContent('#s-night-preview'), 'Добрый вечер! Ответим после 08:00.');
    assert.match(await p.textContent('#s-night-sum'), /19:00/);
    if (process.env.SHOT_DIR) await p.waitForTimeout(800), await p.screenshot({ path: path.join(process.env.SHOT_DIR, 'settings-night.png') });
    await p.click('.mod-own');
    await p.fill('.mod-own-text textarea', 'Свой ответ');
    await p.click('#ov-close'); // saved as it changes; × keeps it
    await p.waitForSelector('#overlay', { state: 'hidden' });
    assert.strictEqual(await p.$('#mod-tabs'), null, 'the tabs leave the title bar with the screen');
    const c = (await calls('night_set')).pop().config;
    assert.deepStrictEqual([c.enabled, c.away_min, c.from, c.to, c.zone, c.text], [true, 30, '19:00', '08:00', 'kyiv', 'Добрый вечер! Ответим после {до}.']);
    assert.ok(c.accounts.length > 0, 'every account is in by default');
    assert.deepStrictEqual(Object.values(c.texts), ['Свой ответ']);
    await p.click('#autoreply');
    await p.click('#s-night-when [data-v="always"]');
    assert.ok(await p.isHidden('#s-night-hours'), 'no hours round the clock');
    await p.click('#ov-close');
    await p.waitForSelector('#overlay', { state: 'hidden' });
    const d = (await calls('night_set')).pop().config;
    assert.strictEqual(d.from, d.to);
    assert.ok(!/\{/.test(d.text), d.text);
  });

  await step('«Автоответы» → «ИИ» with a key, every account by default', async () => {
    await p.evaluate(() => { window.__answer = (cmd) => (cmd === 'ai_get' ? Promise.resolve({ config: { enabled: false, provider: 'gemini', base_url: '', model: '', persona: '', knowledge: '', handoff_text: 'Сейчас подключу специалиста', pause_s: 5, daily_limit: 100, away_min: 2, accounts: [] }, has_key: false, providers: [{ id: 'gemini', title: 'Google Gemini', keyless: false, own_base: false, base: '', default_model: 'gemini-2.5-flash', key_hint: 'Ключ Google AI Studio' }, { id: 'ollama', title: 'Ollama', keyless: true, own_base: true, base: 'http://localhost:11434/v1', default_model: 'llama3.2', key_hint: '' }], pauses: [2, 5, 10, 20, 30], away: [0, 2, 5, 10, 30] }) : null); });
    await p.click('#autoreply');
    await p.click('#s-auto-kind [data-v="ai"]');
    assert.ok(await p.isHidden('#s-night-text'), 'one kind on the screen');
    await p.click('#s-ai + .switch');
    assert.match(await p.textContent('#s-ai-sum'), /нет ключа/);
    assert.strictEqual(await p.inputValue('#s-ai-model'), 'gemini-2.5-flash');
    assert.ok(await p.locator('#s-ai-base').isHidden(), 'no server address for Gemini');
    await p.selectOption('#s-ai-provider', 'ollama');
    assert.ok(await p.locator('#s-ai-key').isHidden(), 'Ollama needs no key');
    await p.selectOption('#s-ai-provider', 'gemini');
    await p.fill('#s-ai-key', 'AIza-test');
    await p.fill('#s-ai-knowledge', 'Доставка по городу 300 ₽');
    await p.fill('#s-ai-limit', '40');
    if (process.env.SHOT_DIR) await p.waitForTimeout(800), await p.screenshot({ path: path.join(process.env.SHOT_DIR, 'settings-ai.png') });
    await p.click('#ov-close');
    await p.waitForSelector('#overlay', { state: 'hidden' });
    const sets = await calls('ai_set');
    assert.ok(sets.some((x) => x.key === 'AIza-test'), 'the key is saved');
    const a = sets.pop();
    assert.deepStrictEqual([a.config.enabled, a.config.provider, a.config.model, a.config.knowledge, a.config.daily_limit], [true, 'gemini', 'gemini-2.5-flash', 'Доставка по городу 300 ₽', 40]);
    assert.ok(a.config.accounts.length > 0, 'every account is in by default');
    await p.evaluate(() => { window.__answer = null; });
  });

  await step('«Автоответы»: «Чаты» gives a chat back to the bot, «Журнал» shows what went out', async () => {
    await p.evaluate(() => {
      const a = state.accounts[0].id, now = Date.now();
      window.__answer = (cmd) => (cmd === 'auto_log' ? Promise.resolve({ auto: [{ at: now - 60000, what: 'ai', account: a, chat: 'Ирина', text: 'Да, есть <b>' }, { at: now - 9e7, what: 'ai', account: a, chat: 'Старый', text: '' }], repeat: [],
        quiet: [{ account: a, chat: 'Олег', text: '', until: now + 3600000, at: 0 }], waiting: [], ai_sent: {}, repeat_sent: {} }) : null);
    });
    await p.click('#autoreply');
    await p.waitForFunction(() => (document.querySelector('#mod-t-chats i') || {}).textContent === '1');
    await p.click('#mod-t-chats');
    assert.deepStrictEqual(await p.$$eval('#mod-answering .mod-chat b', (b) => b.map((x) => x.textContent)), ['Ирина'], 'the last 24 hours only');
    await p.click('#mod-quiet [data-act="resume"]');
    await p.waitForFunction(() => window.__calls.some((c) => c[0] === 'auto_act' && c[1].action === 'resume' && c[1].chat === 'Олег'));
    await p.click('#mod-t-log');
    assert.match(await p.textContent('#mod-journal'), /Да, есть <b>/);
    await p.keyboard.press('Escape');
    await p.waitForSelector('#overlay', { state: 'hidden' });
    await p.evaluate(() => { window.__answer = null; });
  });

  await step('«Автоповтор» after 48 h with a reminder', async () => {
    await p.click('#repeat');
    await p.waitForSelector('#s-rp', { state: 'attached' });
    assert.ok(await p.$eval('#repeat', (b) => b.classList.contains('active')), '#repeat is not active');
    await p.click('#s-rp + .switch');
    assert.ok(await p.locator('#s-rp-text').isHidden(), 'the same message: no text to write');
    await p.selectOption('#s-rp-after', '48');
    await p.click('label:has(#s-rp-own)');
    assert.ok(await p.locator('#s-rp-text').isVisible(), 'a reminder: its text');
    await p.fill('#s-rp-text', 'Напомню о скидке');
    if (process.env.SHOT_DIR) await p.waitForTimeout(800), await p.screenshot({ path: path.join(process.env.SHOT_DIR, 'settings-repeat.png') });
    await p.click('#ov-close');
    await p.waitForSelector('#overlay', { state: 'hidden' });
    const c = (await calls('repeat_set')).pop().config;
    assert.deepStrictEqual([c.enabled, c.after_h, c.what, c.text, c.night], [true, 48, 'own', 'Напомню о скидке', true]);
    assert.ok(c.accounts.length > 0, 'every account is in by default');
  });

  await step('settings: «Аккаунты» first, with the buttons of an account', async () => {
    await p.click('#gear');
    await p.waitForSelector('#s-accounts .acc-row');
    assert.strictEqual(await p.$eval('#set-nav button', (b) => b.textContent.trim()), 'Аккаунты');
    assert.strictEqual(await p.$$eval('#s-accounts .acc-row', (r) => r.length), await p.evaluate(() => state.accounts.length));
    // the number and the name in Gem Space under the caption; not known: a word how to see it
    assert.strictEqual(await p.$eval('#s-accounts .acc-row:first-child .num', (b) => b.textContent), '+7 999 000-10-01');
    assert.strictEqual(await p.$eval('#s-accounts .acc-row:first-child .mxn', (b) => b.textContent), 'В Gem Space: Андрей Смирнов');
    assert.ok(await p.$eval('#s-accounts .acc-row:last-child .num', (b) => b.disabled && b.textContent === 'Откройте, чтобы увидеть номер'));
    await p.click('[data-module-open="repeat"]');
    await p.waitForSelector('#s-rp', { state: 'attached' });
    await p.keyboard.press('Escape');
    await p.waitForSelector('#overlay', { state: 'hidden' });
  });

  await step('«Все чаты» opens with rows and closes', async () => {
    await p.click('#feed');
    await p.waitForSelector('#panel:not([hidden])');
    await p.waitForFunction(() => document.querySelectorAll('#feed-list .gs-row').length > 0);
    assert.ok((await calls('set_panel')).some((a) => a.open === true), 'set_panel {open:true} not sent');
    await p.click('#p-close');
    await p.waitForSelector('#panel', { state: 'hidden' });
  });

  await step('«Входящие» opens the column on «Входящие», «Все чаты» switches it back; «Автоответы» closes on a second click', async () => {
    await p.click('#inbox');
    await p.waitForSelector('#panel:not([hidden])');
    assert.ok(await p.$eval('#p-tabs [data-t="new"]', (b) => b.classList.contains('on')), '«Входящие» is not the open tab');
    assert.ok(await p.$eval('#inbox', (b) => b.classList.contains('active')), '#inbox is not active');
    await p.click('#feed');
    await p.waitForFunction(() => document.querySelector('#p-tabs [data-t="all"]').classList.contains('on') && document.querySelector('#feed').classList.contains('active') && !document.querySelector('#inbox').classList.contains('active'));
    await p.click('#feed');
    await p.waitForSelector('#panel', { state: 'hidden' });
    await p.click('#autoreply');
    await p.waitForSelector('#s-auto-kind');
    assert.ok(await p.$eval('#set-nav', (n) => n.hidden).catch(() => true), 'no section list beside a module');
    await p.click('#autoreply');
    await p.waitForSelector('#overlay', { state: 'hidden' });
  });

  await step('each rail button leaves the rail by its own switch, and opens from the settings while hidden', async () => {
    await p.click('#gear');
    await p.waitForSelector('#overlay:not([hidden]) [data-rail="rail_bcast"]');
    for (const k of ['rail_inbox', 'rail_feed', 'rail_bcast', 'rail_autoreply', 'rail_repeat']) assert.ok(await p.$eval(`[data-rail="${k}"]`, (x) => x.checked), k + ' is on by default');
    assert.ok(await p.$eval('[data-open="bcast"]', (x) => x.hidden), '«Открыть» is shown only without the button');
    await p.click('[data-rail="rail_bcast"] + .switch');
    await p.waitForFunction(() => document.querySelector('#bcast').hidden && !document.querySelector('#autoreply').hidden && !document.querySelector('#inbox').hidden);
    assert.ok((await calls('set_settings')).some((a) => a.settings.rail_bcast === false && a.settings.rail_autoreply === true), 'rail_bcast:false not saved alone');
    assert.ok(!(await p.$eval('[data-open="bcast"]', (x) => x.hidden)), '«Открыть» is not shown');
    await p.click('[data-open="bcast"]');
    await p.waitForFunction(() => document.querySelector('#ov-title').textContent === 'Рассылка' && document.querySelector('#bc-text') && !document.querySelector('#s-notif'));
    await p.keyboard.press('Escape');
    await p.waitForSelector('#overlay', { state: 'hidden' });
    assert.ok(await p.$eval('#bcast', (x) => x.hidden), 'the button stays hidden');
    await p.click('#gear');
    await p.waitForSelector('#overlay:not([hidden]) [data-rail="rail_bcast"]');
    await p.click('[data-rail="rail_bcast"] + .switch');
    await p.waitForFunction(() => !document.querySelector('#bcast').hidden);
    await p.keyboard.press('Escape');
    await p.waitForSelector('#overlay', { state: 'hidden' });
  });

  await step('a chat picture that comes after its row replaces the initials', async () => {
    await p.click('#feed');
    await p.waitForSelector('#panel:not([hidden])');
    const key = 'h:00000000000000a1';
    await p.evaluate(async (key) => {
      const s = JSON.parse(JSON.stringify(await window.__TAURI__.core.invoke('get_state')));
      s.chats.a1[0].avatar = key;
      await window.__push({ chats: s.chats });
    }, key);
    const row = '#feed-list .gs-row[data-a="a1"][data-n="Ирина Морозова"]';
    await p.waitForTimeout(300);
    assert.strictEqual(await p.$$eval(row + ' img', (x) => x.length), 0, 'a row whose picture has not come shows its initials');
    const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAADklEQVR4nGNoAAMGCAUAKg4GARWeQtcAAAAASUVORK5CYII=';
    await p.evaluate(([key, png]) => window.__emit('avatars', { add: { [key]: png }, drop: [] }), [key, png]);
    await p.waitForFunction((row) => { const im = document.querySelector(row + ' img'); return im && im.src.startsWith('data:image/png'); }, row, { timeout: 2000 });
    await p.click('#p-close');
    await p.waitForSelector('#panel', { state: 'hidden' });
  });

  await step('the filter chips of «Все чаты» scroll with the mouse wheel and by pulling, a pull picks no chip', async () => {
    await p.click('#feed');
    await p.waitForSelector('#panel:not([hidden])');
    await p.waitForFunction(() => document.querySelectorAll('#feed-chips .chip').length > 1);
    // a narrow row, so that the chips do not fit whatever the demo data
    await p.$eval('#feed-chips', (c) => { c.style.width = '150px'; c.scrollLeft = 0; });
    const at = () => p.$eval('#feed-chips', (c) => ({ left: Math.round(c.scrollLeft), max: c.scrollWidth - c.clientWidth, on: [...c.querySelectorAll('.chip.on')].map((x) => x.textContent).join() }));
    const b = await p.locator('#feed-chips').boundingBox(); const y = b.y + b.height / 2;
    const before = await at();
    assert.ok(before.max > 60, 'the chips fit: ' + before.max);
    await p.mouse.move(b.x + 120, y);
    await p.mouse.wheel(0, 20);
    await p.waitForTimeout(150);
    assert.strictEqual((await at()).left, 20);
    await p.mouse.down();
    await p.mouse.move(b.x + 80, y, { steps: 8 });
    await p.mouse.up();
    await p.waitForTimeout(150);
    const after = await at();
    assert.ok(after.left >= 50 && after.left <= 60, 'the pull did not scroll the chips: ' + after.left);
    assert.strictEqual(after.on, before.on, 'the pull picked a chip');
    await p.$eval('#feed-chips', (c) => { c.style.width = ''; });
    await p.click('#feed');
    await p.waitForSelector('#panel', { state: 'hidden' });
  });

  await step('a dragged tile moves the account and leaves no tile shifted', async () => {
    const ids = await p.$$eval('#tiles .tile', (t) => t.map((x) => x.dataset.id));
    const tile = p.locator(`#tiles .tile[data-id="${ids[0]}"]`);
    const bb = await tile.boundingBox();
    const x = bb.x + bb.width / 2, y = bb.y + bb.height / 2;
    await p.mouse.move(x, y); await p.mouse.down();
    for (let i = 1; i <= 20; i++) { await p.mouse.move(x, y + (i * bb.height * 2.2) / 20); await p.waitForTimeout(16); }
    await p.mouse.up();
    await p.waitForTimeout(600);
    const mv = await calls('move_account');
    assert.ok(mv.length === 1 && mv[0].id === ids[0] && mv[0].delta > 0, 'move_account not sent as expected: ' + JSON.stringify(mv));
    const left = await p.$$eval('#tiles .tile', (t) => t.filter((x) => (x.style.transform && x.style.transform !== 'none') || x.classList.contains('dragging')).map((x) => x.dataset.id + ' ' + x.style.transform));
    assert.deepStrictEqual(left, [], 'tiles left shifted after the drop');
    assert.ok(!(await p.$eval('#tiles', (t) => t.classList.contains('sorting'))), '#tiles still .sorting');
  });

  await step('grid view: dragging the right edge calls rail_resize', async () => {
    await setView('grid');
    const g = await p.locator('#grip').boundingBox();
    assert.ok(g && g.width > 0 && g.height > 0, '#grip not visible in the grid view');
    const x = g.x + g.width / 2, y = g.y + g.height / 2;
    await p.mouse.move(x, y); await p.mouse.down();
    for (let i = 1; i <= 10; i++) { await p.mouse.move(x + i * 6, y); await p.waitForTimeout(20); }
    await p.mouse.up();
    await p.waitForTimeout(200);
    const rr = await calls('rail_resize');
    assert.ok(rr.length > 0, 'rail_resize not sent');
    const last = rr[rr.length - 1];
    assert.ok(last.done === true && last.width > g.x, 'last rail_resize is not the final one: ' + JSON.stringify(last));
  });

  await step('account menu: every item has its icon, switches a tick', async () => {
    await p.evaluate(() => {
      const m = window.__TAURI__.menu.Menu;
      m.new = (o) => { window.__menu = o.items; return Promise.resolve({ popup() {} }); };
    });
    await p.locator('#tiles .tile').first().dispatchEvent('contextmenu');
    await p.waitForFunction(() => window.__menu);
    const items = await p.evaluate(() => window.__menu.map((x) => (x.item ? '-' : { text: x.text, png: Array.isArray(x.icon) && x.icon[0] === 137 && x.icon[1] === 80 })));
    const rows = items.filter((x) => x !== '-');
    assert.ok(rows.length >= 6, 'menu items: ' + rows.length);
    assert.deepStrictEqual(rows.filter((x) => !x.png).map((x) => x.text), [], 'items without a PNG icon');
    assert.ok(rows.some((x) => /^Только личные сообщения/.test(x.text)), 'the personal item is there');
  });

  await step('account groups: made in the settings, the picked one leaves only its accounts on the rail and in the lists', async () => {
    await p.evaluate(() => openOverlay('settings'));
    await p.waitForSelector('#s-gr-add');
    const last = async () => { const c = await calls('groups_set'); return c[c.length - 1].list; };
    await p.locator('#s-gr-add').click();
    await p.keyboard.type('Работа');
    await p.keyboard.press('Enter');
    await p.waitForFunction(() => window.__calls.some((c) => c[0] === 'groups_set' && c[1].list[0].name === 'Работа'));
    const ids = await p.$$eval('.gr .chip', (n) => n.map((x) => x.dataset.a));
    for (const id of ids.slice(0, 2)) await p.locator(`.gr .chip[data-a="${id}"]`).click();
    await p.locator('.gr .gr-sw', { hasText: 'Свои тихие часы' }).click();
    await p.waitForSelector('.gr input[data-g="quiet_from"]');
    const [g] = await last();
    assert.deepStrictEqual([g.name, g.accounts, g.notify, g.quiet], ['Работа', ids.slice(0, 2), true, true]);
    // an account is in one group: taken by the second, it leaves the first
    await p.locator('#s-gr-add').click();
    await p.locator(`.gr:nth-child(2) .chip[data-a="${ids[0]}"]`).click();
    assert.deepStrictEqual((await last()).map((x) => x.accounts), [[ids[1]], [ids[0]]]);
    if (process.env.SHOTS) await p.locator('#s-groups').screenshot({ path: process.env.SHOTS + '/groups-set.png' });
    await p.keyboard.press('Escape');
    await p.waitForSelector('#overlay', { state: 'hidden' });
    const groups = { list: [g], current: g.id };
    await p.evaluate((x) => window.__push({ groups: x }), groups);
    await p.waitForFunction(() => document.querySelectorAll('#tiles .tile:not([data-leaving])').length === 2);
    assert.strictEqual(await p.locator('#grp .lbl').textContent(), 'Работа');
    if (process.env.SHOTS) await p.screenshot({ path: process.env.SHOTS + '/groups-rail.png' });
    await p.evaluate(() => setPanel(true));
    await p.waitForSelector('#feed-list .gs-row');
    const seen = await p.$$eval('#feed-list .gs-row', (n) => [...new Set(n.map((x) => x.dataset.a))]);
    assert.ok(seen.length && seen.every((id) => g.accounts.includes(id)), 'chats of another account: ' + seen);
    await p.evaluate(() => setPanel(false));
    await p.evaluate(() => { window.__menu = null; });
    await p.locator('#grp').click();
    await p.waitForFunction(() => window.__menu);
    const items = await p.evaluate(() => window.__menu.map((x) => [x.text, !!x.checked]));
    assert.deepStrictEqual(items.slice(0, 2), [['Все аккаунты', false], ['Работа', true]]);
    await p.evaluate(() => window.__menu[0].action());
    assert.deepStrictEqual((await calls('group_show')).pop(), { id: '' });
    await p.evaluate(() => window.__push());
    await p.waitForFunction((n) => document.querySelectorAll('#tiles .tile:not([data-leaving])').length === n, ids.length);
  });

  await step('broadcast: a status chip shows its chats, they are ticked one by one or all at once, a template fills the text', async () => {
    await p.evaluate(() => openOverlay('broadcast'));
    await p.waitForSelector('#bc-list .bc-row');
    const names = () => p.$$eval('#bc-list .bc-name', (n) => n.map((x) => x.textContent));
    const all = (await names()).length;
    assert.ok(all > 4, 'all chats are listed: ' + all);
    // «Ждёт клиента»: Ирина Морозова and Павел only, nothing ticked yet
    await p.click('.bc-chips .chip[data-f="s:s-wait"]');
    assert.deepStrictEqual((await names()).sort(), ['Ирина Морозова', 'Павел']);
    assert.strictEqual(await p.$eval('#bc-n', (e) => e.textContent), '');
    // one tick, then «Отметить всех», then the other chip keeps them
    await p.click('#bc-list .bc-row:first-child input');
    assert.strictEqual(await p.$eval('#bc-n', (e) => e.textContent), 'выбрано 1');
    await p.click('#bc-allin');
    assert.strictEqual(await p.$eval('#bc-n', (e) => e.textContent), 'выбрано 2');
    assert.strictEqual(await p.$eval('#bc-allin', (e) => e.textContent), 'Снять отметки');
    await p.click('.bc-chips .chip[data-f="l:l1"]');
    assert.ok((await names()).includes('Денис Карпов'));
    await p.click('.bc-chips .chip[data-f="all"]');
    assert.strictEqual((await names()).length, all);
    assert.strictEqual(await p.$eval('#bc-n', (e) => e.textContent), 'выбрано 2');
    // every status has its chip, as in Hivo WA; a label no chat has gets none
    assert.ok(await p.$eval('.bc-chips', (b) => [...b.querySelectorAll('.chip')].every((c) => (c.dataset.f.startsWith('l:') ? c.hidden || Number(c.querySelector('b').textContent) > 0 : !c.hidden))));
    // the message as the first picked chat gets it, and what is chosen so far on top
    await p.fill('#bc-text', 'Добрый день, {имя}!');
    assert.ok(/^Добрый день, [^{]+!$/.test(await p.$eval('#bc-preview .txt', (e) => e.textContent)));
    assert.strictEqual(await p.$eval('#bc-tiles b', (e) => e.textContent), '2');
    assert.deepStrictEqual(await p.$$eval('#bc-steps li', (l) => l.map((x) => x.classList.contains('on'))), [true, true, false, true]);
    assert.strictEqual(await p.innerText('#bc-state'), 'Не запущена');
    // photos and files: picked by Rust (bc_pick), listed, taken off
    await p.evaluate(() => { window.__answer = (cmd) => (cmd === 'bc_pick' ? Promise.resolve([
      { id: 'f1', name: 'Летнее меню.jpg', mime: 'image/jpeg', size: 2400000, path: 'C:\\1.jpg' }, { id: 'f2', name: 'Прайс-лист на декабрь для постоянных клиентов.pdf', mime: 'application/pdf', size: 82000, path: 'C:\\2.pdf' }]) : null); });
    await p.click('#bc-attach');
    await p.waitForSelector('.bc-file:nth-child(2)');
    assert.ok(/^Сначала уйдёт текст, потом 2 файла\. В лимитах это 3 сообщения/.test(await p.$eval('#bc-files-hint', (e) => e.textContent)));
    if (process.env.SHOTS) { await p.locator('#bc-files').scrollIntoViewIfNeeded(); await p.screenshot({ path: process.env.SHOTS + '/bc-files.png' }); }
    await p.evaluate(() => { window.__answer = null; });
    await p.click('.bc-file:nth-child(2) .btn');
    assert.deepStrictEqual(await p.$$eval('.bc-file .bc-name', (n) => n.map((x) => x.textContent)), ['Летнее меню.jpg']);
    assert.strictEqual(await p.$eval('#bc-files-hint', (e) => e.textContent), 'Текст уйдёт подписью к файлу.');
    await p.evaluate(() => { bcDraft = { text: '', files: [], picked: new Set(), q: '', f: 'all' }; closeOverlay(); });
  });

  await step('broadcast by phone number: the list, the check, the messages, nobody twice', async () => {
    const shot = async (n) => { if (process.env.SHOTS) for (const c of ['light', 'dark']) { await p.emulateMedia({ colorScheme: c }); await p.waitForTimeout(400); await p.screenshot({ path: `${process.env.SHOTS}/${n}-${c}.png` }); } };
    await p.evaluate(() => {
      window.__sent = [];
      window.__answer = (cmd, args) => {
        if (cmd === 'phone_check') return Promise.resolve({ 79990001001: '{"id":"501","name":"anna"}', 79990001002: '{"id":"502","name":"petr"}', 79990001003: '', 79990001004: '{"id":"504","name":"olga"}' }[args.phone]);
        if (cmd === 'send_wait') return Promise.resolve(0);
        if (cmd !== 'broadcast_send') return null;
        window.__sent.push([args.account, args.name, args.text]);
        return /#502#/.test(args.name) ? Promise.reject('E_CLOSED: Человек не принимает сообщения от незнакомых') : Promise.resolve(1);
      };
      window.__rnd = Math.random; Math.random = () => -0.97; // the pauses of the check are too long for a test
      openOverlay('broadcast');
    });
    await p.click('#bc-src button[data-v="nums"]');
    assert.ok(await p.isHidden('#bc-chats') && await p.isDisabled('#f-ok'));
    await shot('nums-empty');
    await p.fill('#bc-nin', '+7 999 000-10-01; Анна\n89990001002, Пётр\n9990001003\n9990001004\n9990001001\n123');
    await p.click('#bc-nadd');
    assert.strictEqual(await p.textContent('#bc-ntold'), 'Добавлено: 4. Повторы пропущены: 1. Не похожи на номер: 1 (например «123»).');
    assert.strictEqual(await p.textContent('#bc-ncheck'), 'Проверить номера (4)');
    await p.evaluate(() => { Math.random = window.__rnd; const t = window.setTimeout; window.__st = t; window.setTimeout = (f, ms) => t(f, ms > 3000 && ms < 9000 ? 20 : ms); });
    await p.click('#bc-ncheck');
    await p.waitForFunction(() => !bcNums.running && !bcNums.left(), null, { timeout: 15000 });
    await p.evaluate(() => { window.setTimeout = window.__st; });
    assert.deepStrictEqual(await p.$$eval('#bc-nlist .bc-nst', (l) => l.map((x) => x.textContent)), ['есть аккаунт', 'есть аккаунт', 'не найден', 'есть аккаунт']);
    assert.strictEqual(await p.textContent('#bc-n'), 'выбрано 3');
    await p.click('#bc-nlist .bc-row:nth-child(4) input');
    await p.fill('#bc-text', 'Привет, {имя}!');
    assert.strictEqual(await p.textContent('#f-ok'), 'Начать рассылку (2)');
    await shot('nums');
    if (process.env.SHOTS) { await p.locator('#bc-nlist').scrollIntoViewIfNeeded(); await shot('nums-list'); }
    await p.evaluate(async () => {
      state.settings.bc_pause_min = 0; state.settings.bc_pause_max = 0; state.settings.bc_limit = 150;
      bc = { items: bcNums.items(['a1', 'a2']).map((x) => ({ ...x, status: 'wait', error: '' })), text: 'Привет, {имя}!', i: 0, stop: false, done: false, open: true };
      await runBroadcast();
    });
    assert.deepStrictEqual(await p.evaluate(() => [window.__sent, bc.items.map((x) => x.status), bc.reason || '']), [[['a1', 'tel:79990001001#501#Анна', 'Привет, Анна!'], ['a2', 'tel:79990001002#502#Пётр', 'Привет, Пётр!']], ['ok', 'skip'], '']);
    assert.strictEqual(await p.textContent('#bc-nlist .bc-row:first-child .bc-nst'), 'уже писали');
    await p.evaluate(() => { window.__answer = null; bc = null; renderBc(); bcNums.clear(); bcSrc = 'chats'; bcDraft = { text: '', files: [], picked: new Set(), q: '', f: 'all' }; closeOverlay(); });
  });

  await step('a broadcast goes on when one account signs out, sleeps or is removed', async () => {
    const res = await p.evaluate(async () => {
      const sent = [];
      // a1 goes away while its first message is on the way (lib.rs GONE), then its chat list is gone;
      // 'zz' was removed after the broadcast started; a2 sends fine
      window.__answer = (cmd, args) => {
        if (cmd === 'send_wait') return Promise.resolve(0);
        if (cmd !== 'broadcast_send') return null;
        sent.push(args.name);
        if (args.name === 'X1') return Promise.reject('GONE: Аккаунт закрылся или вышел во время отправки, сообщение могло уйти');
        if (args.name === 'X2') return Promise.reject('Этого чата нет в списке аккаунта');
        return Promise.resolve(1);
      };
      state.settings.bc_pause_min = 0; state.settings.bc_pause_max = 0; state.settings.bc_limit = 150;
      const item = (account, name) => ({ account, name, status: 'wait', error: '' });
      bc = { items: [item('a1', 'X1'), item('a2', 'Y1'), item('a1', 'X2'), item('a1', 'X3'), item('zz', 'Z1'), item('a2', 'Y2')], text: 'Привет', i: 0, stop: false, done: false, open: true };
      await runBroadcast();
      window.__answer = null;
      const r = { sent, stop: bc.stop, reason: bc.reason || '', st: bc.items.map((x) => x.name + ':' + x.status) };
      bc = null; renderBc();
      return r;
    });
    assert.ok(!res.stop, 'the broadcast stopped: ' + res.reason);
    assert.deepStrictEqual(res.st, ['X1:skip', 'Y1:ok', 'X2:skip', 'X3:skip', 'Z1:skip', 'Y2:ok']);
    // the signed-out account's third chat and the removed account's chat are not even tried
    assert.deepStrictEqual(res.sent, ['X1', 'Y1', 'X2', 'Y2']);
  });

  await step('a broadcast is saved after each message and goes on by itself after a restart, never twice', async () => {
    const res = await p.evaluate(async () => {
      const saves = [], sent = [];
      window.__answer = (cmd, args) => {
        if (cmd === 'send_wait') return Promise.resolve(0);
        if (cmd === 'bc_save') { saves.push(args.progress); return Promise.resolve(null); }
        if (cmd === 'broadcast_send') { sent.push(args.name); return Promise.resolve(1); }
        return null;
      };
      state.settings.bc_pause_min = 0; state.settings.bc_pause_max = 0; state.settings.bc_limit = 150;
      const item = (account, name) => ({ account, name, status: 'wait', error: '' });
      bc = { items: [item('a1', 'P1'), item('a2', 'P2')], text: 'Привет', i: 0, stop: false, done: false, open: true };
      await runBroadcast();
      const kept = saves.map((x) => (x ? x.items.map((i) => i.status).join(',') : null));
      bc = null; sent.length = 0; saves.length = 0;
      // what a restart finds: one sent, one on its way, two waiting
      const saved = { v: 1, text: 'Привет', items: [{ account: 'a1', name: 'R1', status: 'ok', error: '' }, { account: 'a1', name: 'R2', status: 'sending', error: '' },
        { account: 'a2', name: 'R3', status: 'wait', error: '' }, { account: 'a2', name: 'R4', status: 'wait', error: '' }] };
      const answer = window.__answer;
      window.__answer = (cmd, args) => (cmd === 'bc_saved' ? Promise.resolve(saved) : answer(cmd, args));
      bcResumeAfter = 0;
      await bcRestore();
      bcResumeAfter = 30;
      window.__answer = null;
      const r = { kept, done: bc.done, stop: bc.stop, st: bc.items.map((x) => x.name + ':' + x.status), sent: sent.slice(), last: saves[saves.length - 1] };
      bc = null; renderBc();
      return r;
    });
    // saved before and after each message, cleared once it is over
    assert.deepStrictEqual(res.kept, ['sending,wait', 'ok,wait', 'ok,sending', 'ok,ok', null]);
    // the one on its way when Hivo Space closed is never sent twice; the waiting ones go out on their own
    assert.deepStrictEqual(res.st, ['R1:ok', 'R2:skip', 'R3:ok', 'R4:ok']);
    assert.deepStrictEqual(res.sent, ['R3', 'R4']);
    assert.ok(res.done && !res.stop);
    assert.strictEqual(res.last, null);
  });

  await step('a text typed right before «Рассылка» is clicked is saved, sections keep clear of the title bar', async () => {
    await p.evaluate(() => { window.__calls.length = 0; });
    await p.click('#autoreply');
    await p.waitForSelector('#s-night-text');
    await p.fill('#s-night-text', 'Ответим утром');
    await p.click('#bcast');
    await p.waitForSelector('#bc-text');
    const sent = await p.evaluate(() => window.__calls.filter((c) => c[0] === 'night_set').map((c) => c[1].config.text).pop());
    assert.strictEqual(sent, 'Ответим утром');
    await p.waitForTimeout(500);
    assert.ok(await p.isVisible('#bc-text'), 'the broadcast form stays open');
    await p.click('#gear');
    await p.waitForSelector('#set-nav button');
    for (const name of ['Пул VPN и прокси', 'Обновления']) {
      await p.evaluate((n) => [...document.querySelectorAll('#set-nav button')].find((x) => x.textContent.trim() === n).click(), name);
      await p.waitForTimeout(1500); // the smooth scroll
      const at = await p.evaluate((n) => ({ on: document.querySelector('#set-nav .on').textContent.trim(), top: [...document.querySelectorAll('.set-label')].find((x) => x.textContent.trim() === n).getBoundingClientRect().top }), name);
      assert.strictEqual(at.on, name);
      assert.ok(at.top >= 56, `«${name}» under the title bar: ${at.top}`);
    }
    await p.keyboard.press('Escape');
    await p.waitForFunction(() => document.querySelector('#overlay').hidden);
  });

  await step('good news is not an error, the AI trouble is said once and stays in the settings', async () => {
    const r = await p.evaluate(async () => {
      const t = document.querySelector('#toast'), look = () => ({ ok: t.classList.contains('ok'), more: t.querySelector('.t-more').textContent, text: t.querySelector('.t-msg').textContent });
      toast('Шаблон сохранён', true);
      const a = look(), gear = document.querySelector('#gear').getBoundingClientRect(), b = t.getBoundingClientRect();
      const free = b.bottom <= gear.top || b.left >= gear.right;
      await window.__push({ ai_problem: 'ключ не подходит' });
      await new Promise((ok) => setTimeout(ok, 300));
      const c = look();
      t.hidden = true;
      await window.__push({ ai_problem: 'ключ не подходит' });
      await new Promise((ok) => setTimeout(ok, 300));
      const again = !t.hidden;
      await window.__push({ ai_problem: '' });
      return { a, free, c, again };
    });
    assert.deepStrictEqual(r, { a: { ok: true, more: 'Готово', text: 'Шаблон сохранён' }, free: true, c: { ok: false, more: 'Ошибка', text: 'Ответы ИИ не работают: ключ не подходит' }, again: false });
  });

  await step('a note put into the chat uncovers it: settings and search close, a form stays', async () => {
    const open = () => p.evaluate(() => ({ sheet: !document.querySelector('#overlay').hidden, search: !document.querySelector('#qs-wrap').hidden }));
    const uncover = async () => { await p.evaluate(() => window.__emit('uncover')); await p.waitForTimeout(600); };
    await p.click('#gear');
    await p.waitForSelector('#s-notif');
    await uncover();
    assert.deepStrictEqual(await open(), { sheet: false, search: false });
    assert.strictEqual((await calls('set_overlay')).pop().open, false);
    await p.evaluate(() => window.__emit('search'));
    await p.waitForTimeout(500);
    assert.strictEqual((await open()).search, true);
    await uncover();
    assert.strictEqual((await open()).search, false);
    await p.evaluate(() => openOverlay('add'));
    await p.waitForTimeout(300);
    await uncover();
    assert.strictEqual((await open()).sheet, true, 'a form someone may be filling in');
    await p.evaluate(() => closeOverlay());
    await p.waitForTimeout(300);
  });

  await step('«Блокировка»: the password is set, changed and removed in the settings, the padlock locks', async () => {
    assert.ok(await p.locator('#lock').isHidden(), 'no padlock without a password');
    await p.click('#gear');
    await p.waitForSelector('#s-lock');
    await p.click('#s-lock-set');
    const field = (n) => p.locator('.lk-dialog input').nth(n);
    await field(0).fill('123');
    await field(1).fill('123');
    await p.click('.lk-dialog .ls-ok');
    assert.strictEqual(await p.locator('.lk-dialog .hv-pass-note').textContent(), 'Не короче 4 символов');
    await field(0).fill('1234');
    await p.click('.lk-dialog .ls-ok');
    assert.strictEqual(await p.locator('.lk-dialog .hv-pass-note').textContent(), 'Пароли не совпадают');
    await field(1).fill('1234');
    await field(1).press('Enter');
    await p.waitForSelector('.lk-dialog', { state: 'detached' });
    assert.deepStrictEqual(await calls('lock_set'), [{ password: '1234', current: '' }]);
    assert.ok(await p.locator('#lock').isVisible() && await p.locator('#s-lock-on').isVisible(), 'the padlock and the rest of the card');
    await p.click('#s-lock-auto button[data-v="5"]');
    assert.deepStrictEqual(await calls('lock_auto'), [{ minutes: 5 }]);
    assert.ok(await p.evaluate(() => document.querySelector('#s-lock-auto .seg-pill').offsetWidth > 20), 'the pill is under the choice');
    // a wrong password: the dialog stays and says why; Esc closes only the dialog
    await p.evaluate(() => { window.__answer = (c) => (c === 'lock_off' ? Promise.reject('wait:30') : null); });
    await p.click('#s-lock-off');
    await field(0).fill('nope');
    await p.click('.lk-dialog .ls-ok');
    await p.waitForFunction(() => /подождите 30 с/.test(document.querySelector('.lk-dialog .hv-pass-note').textContent));
    await p.keyboard.press('Escape');
    await p.waitForSelector('.lk-dialog', { state: 'detached' });
    assert.ok(await p.locator('#s-lock').isVisible(), 'the settings stay open');
    await p.evaluate(() => { window.__answer = null; });
    await p.click('#lock');
    await p.waitForSelector('#overlay', { state: 'hidden' }); // a click on the rail closes the settings
    assert.strictEqual((await calls('lock_now')).length, 1);
    await p.click('#gear');
    await p.waitForSelector('#s-lock');
    await p.click('#s-lock-off');
    await field(0).fill('1234');
    await p.click('.lk-dialog .ls-ok');
    await p.waitForSelector('.lk-dialog', { state: 'detached' });
    assert.ok(await p.locator('#lock').isHidden() && await p.locator('#s-lock-set').isVisible(), 'off again');
    if (await p.locator('#overlay').isVisible()) await p.click('#ov-close');
    await p.waitForSelector('#overlay', { state: 'hidden' });
  });

  await step('the lock page: a wrong password, the wait, the right one', async () => {
    const l = await ctx.newPage();
    l.on('pageerror', (e) => errors.push('lock pageerror: ' + e.message));
    await l.goto(RAIL.replace('index.html', 'lock.html'));
    const say = () => l.locator('#lkNote').textContent();
    let answer = 'Неверный пароль';
    await l.exposeFunction('nextAnswer', () => answer);
    await l.evaluate(() => { window.__answer = async (c) => { const a = await window.nextAnswer(); if (a) throw a; return null; }; });
    assert.ok(await l.evaluate(() => document.activeElement.type === 'password'), 'the field has the focus');
    await l.keyboard.type('1111');
    await l.keyboard.press('Enter');
    await l.waitForFunction(() => document.querySelector('#lkNote').classList.contains('bad'));
    assert.strictEqual(await say(), 'Неверный пароль');
    answer = 'wait:2';
    await l.keyboard.type('2222');
    await l.keyboard.press('Enter');
    await l.waitForFunction(() => /подождите/.test(document.querySelector('#lkNote').textContent) && document.querySelector('#lkGo').disabled);
    await l.waitForFunction(() => !document.querySelector('#lkGo').disabled);
    answer = null;
    await l.keyboard.type('3333');
    await l.keyboard.press('Enter');
    await l.waitForSelector('.lk.leaving', { state: 'attached' });
    assert.deepStrictEqual(await l.evaluate(() => window.__calls.filter((c) => c[0] === 'lock_open').map((c) => c[1].password)), ['1111', '2222', '3333']);
    await l.close();
  });

  const all = await p.evaluate(() => window.__calls.map((x) => x[0]));
  const denied = [...new Set(all)].filter((c) => !ALLOWED.has(perm(c)));
  await browser.close();
  assert.deepStrictEqual(denied, [], 'commands the rail capability (desktop/capabilities/rail.json) would deny');
  assert.deepStrictEqual(errors, [], 'page errors / console errors');
  console.log(`rail.spec: ${steps.length} steps passed, commands used: ${[...new Set(all)].sort().join(', ')}`);
}

main().catch((e) => { console.error('FAIL rail.spec: ' + (e && e.stack || e)); process.exit(1); });
