// Scale bench of the desktop rail UI (desktop/ui) with 60 accounts x 40 chats, under a mocked Tauri.
//   node tests/ui/bench.js [--repo=/path/to/gemspaceallinone] [--cpu=1] [--only=render,load,focus,drag,profile] [--json=out.json]
// --cpu=N slows Chromium N times (CDP Emulation.setCPUThrottlingRate), e.g. 4 for a weak office laptop.
// Read-only for the repo: loads desktop/ui/index.html from file://, nothing is written there.
'use strict';
const path = require('path');
const fs = require('fs');
const { chromium } = require('./pw');

const arg = (k, d) => { const a = process.argv.find((x) => x.startsWith(`--${k}=`)); return a ? a.split('=').slice(1).join('=') : d; };
const REPO = path.resolve(arg('repo', process.env.REPO || path.join(__dirname, '../..')));
const CPU = Number(arg('cpu', '1'));
const ONLY = arg('only', 'render,load,focus,drag,profile').split(',');
const JSON_OUT = arg('json', '');
// --exp=cv,memo: try candidate fixes in the page (not in the repo) to see what they would buy
//   cv   = content-visibility:auto on the «Все чаты» rows (style.css .gs-row)
//   memo = accMark (app.js:389) computed once per account instead of once per row
const EXP = arg('exp', '').split(',').filter(Boolean);
const N_ACC = Number(arg('accounts', '60'));
const N_CHAT = Number(arg('chats', '40'));
// chat avatars: https URLs (from before C1; the rail now shows initials for them), served by a route; --chat-ava=data
// makes them data: URLs, which go as Rust sends them: rows carry a key, the pictures come once with get_state
const CHAT_DATA = arg('chat-ava', 'https') === 'data';
const RAIL = 'file://' + path.join(REPO, 'desktop/ui/index.html');

// ---------------------------------------------------------------- the mock (runs in the page before app.js)
const MOCK = `(${function (N_ACC, N_CHAT, CHAT_DATA) {
  let seed = 7; const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296);
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  const cv = document.createElement('canvas'); cv.width = cv.height = 96; const g = cv.getContext('2d');
  const avatar = (i) => { // a unique small JPEG per account / chat, as the page's own pictures would be
    const h = (i * 47) % 360; const gr = g.createLinearGradient(0, 0, 64, 64);
    gr.addColorStop(0, `hsl(${h},70%,55%)`); gr.addColorStop(1, `hsl(${(h + 120) % 360},60%,35%)`);
    g.fillStyle = gr; g.fillRect(0, 0, 96, 96); g.fillStyle = '#fff'; g.font = 'bold 30px sans-serif'; g.fillText(String(i % 1000), 10, 58);
    for (let k = 0; k < 40; k++) { g.fillStyle = `hsla(${(h + k * 13) % 360},80%,60%,.35)`; g.fillRect(rnd() * 96, rnd() * 96, 8, 8); }
    return cv.toDataURL('image/jpeg', 0.8);
  };
  const COL = ['#3aa0ff', '#26a69a', '#7e57c2', '#ef5350', '#ffa726', '#66bb6a', '#ec407a', '#8d6e63'];
  const WORDS = ['Продажи', 'Поддержка', 'Опт', 'Магазин', 'Доставка', 'Склад', 'Анна', 'Ольга', 'Марк', 'Сервис', 'Партнёры', 'Регион'];
  const FIRST = ['Ирина', 'Денис', 'Светлана', 'Павел', 'Ольга', 'Сергей', 'Лиза', 'Марк', 'Анна', 'Кафе', 'Игорь', 'Татьяна', 'Олег', 'Юлия'];
  const LAST = ['Морозова', 'Карпов', 'Лебедев', 'Смирнова', 'Иванов', '«Терраса»', 'Петрова', 'Кузнецов', 'Орлова', 'Волков'];
  const PREV = ['Счёт получила, оплачу сегодня 👍', 'Можно перенести доставку на среду?', 'Хорошо, договорились', '📄 Акт сверки.pdf', 'Не приходит код подтверждения, что делать?', 'Фото брака прикрепил, посмотрите', '📷 Фото', 'Спасибо, всё пришло!'];
  const now = Date.now();
  const accounts = []; const chats = {};
  for (let i = 0; i < N_ACC; i++) {
    const id = 'acc' + String(i).padStart(2, '0');
    accounts.push({ id, name: `${pick(WORDS)} ${i + 1}`, color: COL[i % COL.length], proxy: i % 4 === 0 ? `socks5://u:p@10.0.${i}.1:1080` : null,
      pinned: i < 4, unread: rnd() < 0.4 ? Math.floor(rnd() * 30) : 0, attention: rnd() < 0.1, awake: rnd() < 0.6, avatar: avatar(i) });
    chats[id] = [];
    for (let c = 0; c < N_CHAT; c++) {
      const hh = Math.max(0, 23 - Math.floor(c / 3)); const mm = Math.floor(rnd() * 60);
      chats[id].push({ name: `${pick(FIRST)} ${pick(LAST)} ${c}`, time: c < 30 ? `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}` : pick(['Вчера', 'Пн', 'Вт', '23.11.2026']),
        preview: pick(PREV), unread: rnd() < 0.15 ? Math.floor(rnd() * 5) + 1 : 0, avatar: rnd() < 0.8 ? (CHAT_DATA ? avatar(1000 + i * N_CHAT + c) : `https://ava.bench.invalid/u/${i}/${c}.jpg?size=96&token=${'x'.repeat(120)}`) : '' });
    }
  }
  // as lib.rs does (avatar_key): the pictures leave the pushed state, get_state carries them all
  const avatars = {};
  if (CHAT_DATA) Object.values(chats).flat().forEach((c, k) => { if (c.avatar) { const key = 'h:' + k.toString(16).padStart(16, '0'); avatars[key] = c.avatar; c.avatar = key; } });
  const labels = Array.from({ length: 8 }, (_, k) => ({ id: 'l' + k, name: ['Клиенты', 'Ждут оплату', 'VIP', 'Опт', 'Новые', 'Брак', 'Возврат', 'Партнёры'][k], color: COL[k] }));
  const chat_labels = {}, chat_status = {}, notes = {}, reminders = {};
  accounts.forEach((a) => chats[a.id].forEach((c) => {
    const key = a.id + '|' + c.name;
    if (rnd() < 0.15) chat_labels[key] = [pick(labels).id].concat(rnd() < 0.3 ? [pick(labels).id] : []);
    if (rnd() < 0.2) chat_status[key] = pick(['s-open', 's-wait', 's-done']);
    if (rnd() < 0.08) notes[key] = 'Заметка: оптовик, скидка 10%, звонить после 15:00';
    if (rnd() < 0.04) reminders[key] = now + (rnd() < 0.3 ? -1 : 1) * Math.floor(rnd() * 86400000);
  }));
  const feed = Array.from({ length: 200 }, (_, k) => ({ key: k, account: pick(accounts).id, title: `${pick(FIRST)} ${pick(LAST)}`, body: pick(PREV), time: now - k * 60000 }));
  const base = { accounts, active: accounts[0].id, settings: { sleep_enabled: true, max_awake: 8, rail_view: 'classic', grid_width: 120, show_feed: true },
    total_unread: 0, feed, chats, labels, chat_labels, statuses: [{ id: 's-open', name: 'Открыт', color: '#3aa0ff' }, { id: 's-wait', name: 'Ждёт клиента', color: '#ffa726' }, { id: 's-done', name: 'Готово', color: '#66bb6a' }],
    chat_status, notes, reminders, templates: [], sent_today: {}, update: null, version: '0.1.119' };
  base.total_unread = accounts.reduce((s, a) => s + a.unread, 0);
  // one "tick" of a busy app: a few accounts get messages, their top chat moves / changes preview
  let tick = 0;
  const mutate = () => {
    tick++;
    for (let k = 0; k < 3; k++) {
      const a = base.accounts[Math.floor(rnd() * base.accounts.length)];
      a.unread = rnd() < 0.2 ? 0 : a.unread + 1;
      const list = base.chats[a.id]; const j = Math.floor(rnd() * list.length); const c = list.splice(j, 1)[0];
      const d = new Date(); c.time = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
      c.preview = pick(PREV) + ' #' + tick; c.unread = (c.unread || 0) + 1; list.unshift(c);
    }
    base.total_unread = base.accounts.reduce((s, a) => s + a.unread, 0);
  };
  const L = {};
  const B = window.__BENCH = {
    base, invokes: [], parseMs: [], pushes: 0,
    // a state push as Rust sends it: a fresh JSON-parsed object every time
    push(change = true) {
      if (change) mutate();
      const t0 = performance.now(); const s = JSON.parse(JSON.stringify(base)); B.parseMs.push(performance.now() - t0);
      B.pushes++;
      (L.state || []).forEach((cb) => cb({ payload: s }));
    },
    setView(v) { base.settings.rail_view = v; B.push(false); },
    jsonBytes: () => JSON.stringify(base).length,
  };
  window.__TAURI__ = {
    core: { invoke(cmd, args) {
      B.invokes.push([cmd, args]);
      if (cmd === 'get_state') return Promise.resolve(JSON.parse(JSON.stringify({ ...base, avatars })));
      if (cmd === 'move_account') { // as store.rs does: the next push has the new order
        const i = base.accounts.findIndex((a) => a.id === args.id); const a = base.accounts.splice(i, 1)[0];
        base.accounts.splice(i + args.delta, 0, a);
      }
      return Promise.resolve(null);
    } },
    event: { listen(n, cb) { (L[n] = L[n] || []).push(cb); return Promise.resolve(() => {}); } },
    menu: { Menu: { new: () => Promise.resolve({ popup() {} }) } },
  };
}})(${N_ACC}, ${N_CHAT}, ${CHAT_DATA});`;

// a 96x96 JPEG for the chat avatar route
let AVA_JPEG = null; // made in main() with a canvas

// ---------------------------------------------------------------- helpers in the page
const INSTRUMENT = () => {
  const T = window.__T = { renderRail: [], renderChats: [], renderFeed: [], apply: [], filterTiles: [] };
  for (const name of Object.keys(T)) {
    const f = window[name];
    window[name] = function (...a) { const t0 = performance.now(); try { return f.apply(this, a); } finally { T[name].push(performance.now() - t0); } };
  }
  window.__frame = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
  window.__imgAdded = 0;
  new MutationObserver((ms) => { for (const m of ms) for (const n of m.addedNodes) if (n.nodeType === 1) window.__imgAdded += n.tagName === 'IMG' ? 1 : n.querySelectorAll('img').length; })
    .observe(document.body, { childList: true, subtree: true });
};
const stats = (a) => {
  if (!a.length) return { n: 0 };
  const s = [...a].sort((x, y) => x - y); const q = (p) => s[Math.min(s.length - 1, Math.floor(p * s.length))];
  return { n: a.length, med: +q(0.5).toFixed(1), p95: +q(0.95).toFixed(1), max: +s[s.length - 1].toFixed(1) };
};

async function open(b, opts = {}) {
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, locale: 'ru-RU', reducedMotion: opts.reducedMotion ? 'reduce' : 'no-preference' });
  await ctx.addInitScript({ content: MOCK });
  ctx.avaHits = 0;
  await ctx.route('https://ava.bench.invalid/**', (r) => { ctx.avaHits++; r.fulfill({ status: 200, contentType: 'image/jpeg', headers: { 'cache-control': 'max-age=86400' }, body: AVA_JPEG }); });
  const p = await ctx.newPage();
  const errors = []; p.on('pageerror', (e) => errors.push(e.message));
  if (CPU > 1) { const c = await ctx.newCDPSession(p); await c.send('Emulation.setCPUThrottlingRate', { rate: CPU }); }
  await p.goto(RAIL);
  await p.waitForFunction(() => document.querySelectorAll('#tiles .tile').length > 0);
  try { await p.evaluate(() => localStorage.setItem('gs-tip-rclick', '1')); } catch (e) {}
  if (EXP.includes('cv')) await p.addStyleTag({ content: '#panel .gs-row{content-visibility:auto;contain-intrinsic-size:auto 64px}' });
  if (EXP.includes('memo')) await p.evaluate(() => { const orig = accMark; let accs = null; const m = new Map();
    window.accMark = (a) => { if (accs !== state.accounts) { accs = state.accounts; m.clear(); } if (!m.has(a.id)) m.set(a.id, orig(a)); return m.get(a.id); }; });
  await p.evaluate(INSTRUMENT);
  await p.waitForTimeout(300);
  p.errors = errors;
  return { ctx, p };
}
const setPanel = (p, on, tab = 'all') => p.evaluate(async ([on, tab]) => {
  if (on) { const b = document.querySelector(`#p-tabs [data-t="${tab}"]`); if (panelOpen && feedTab !== tab) b.click(); else feedTab = tab; }
  await setPanel(on); await __frame();
}, [on, tab]);

// ---------------------------------------------------------------- (1) render cost per push
async function benchRender(b) {
  const out = {};
  const cases = [
    ['classic', 'classic', null], ['list', 'list', null], ['grid', 'grid', null],
    ['classic + Все чаты (tab Все)', 'classic', 'all'], ['list + Все чаты (tab Все)', 'list', 'all'],
    ['classic + Все чаты (tab Лента)', 'classic', 'new'], ['classic + Ctrl+K open', 'classic', 'qs'],
  ];
  for (const [name, view, panel] of cases) {
    const { ctx, p } = await open(b);
    await p.evaluate((v) => __BENCH.setView(v), view);
    if (panel === 'qs') await p.evaluate(async () => { await openSearch(); await __frame(); });
    else if (panel) await setPanel(p, true, panel);
    await p.waitForTimeout(500);
    const hits0 = ctx.avaHits;
    const r = await p.evaluate(async () => {
      for (const k in __T) __T[k].length = 0; __BENCH.parseMs.length = 0;
      const sync = [], frame = []; const img0 = window.__imgAdded;
      for (let i = 0; i < 30; i++) {
        const t0 = performance.now(); __BENCH.push(); const t1 = performance.now();
        await __frame(); const t2 = performance.now();
        sync.push(t1 - t0); frame.push(t2 - t0);
        await new Promise((r) => setTimeout(r, 30));
      }
      return { sync, frame, T: __T, parse: __BENCH.parseMs, imgPerPush: (window.__imgAdded - img0) / 30, dom: document.getElementsByTagName('*').length, json: __BENCH.jsonBytes() };
    });
    out[name] = { 'push→frame ms': stats(r.frame), 'apply (sync JS) ms': stats(r.T.apply), 'renderRail ms': stats(r.T.renderRail),
      'renderChats ms': stats(r.T.renderChats), 'JSON.parse ms': stats(r.parse), 'img nodes inserted/push': r.imgPerPush, 'avatar fetches/push': +((ctx.avaHits - hits0) / 30).toFixed(1), domNodes: r.dom, stateJsonKB: Math.round(r.json / 1024) };
    console.log(`[render] ${name}:`, JSON.stringify(out[name]));
    if (p.errors.length) console.log('  page errors:', p.errors.slice(0, 3));
    await ctx.close();
  }
  return out;
}

// ---------------------------------------------------------------- (2) 10 pushes/s for 10 s + typing
const LOAD_SETUP = () => {
  window.__LT = []; window.__lat = []; window.__ev = [];
  new PerformanceObserver((l) => l.getEntries().forEach((e) => __LT.push(e.duration))).observe({ type: 'longtask', buffered: false });
  try { new PerformanceObserver((l) => l.getEntries().forEach((e) => __ev.push([e.name, e.duration, e.processingStart - e.startTime]))).observe({ type: 'event', durationThreshold: 16, buffered: false }); } catch (e) {}
  // key → next frame after the input handler ran
  addEventListener('keydown', (e) => { const ts = e.timeStamp; requestAnimationFrame(() => __lat.push(performance.now() - ts)); }, true);
};
async function benchLoad(b) {
  const out = {};
  const cases = [
    ['Все чаты search #p-q, classic', 'classic', 'all', '#p-q'],
    ['Ctrl+K #qs-q, classic', 'classic', 'qs', '#qs-q'],
    ['Ctrl+K #qs-q, grid', 'grid', 'qs', '#qs-q'],
    ['list view #acc-q', 'list', null, '#acc-q'],
    ['list view #acc-q + Все чаты open', 'list', 'all', '#acc-q'],
  ];
  for (const withPush of [false, true]) {
    for (const [name, view, panel, field] of cases) {
      const { ctx, p } = await open(b);
      await p.evaluate((v) => __BENCH.setView(v), view);
      if (panel === 'qs') await p.evaluate(async () => { await openSearch(); });
      else if (panel) await setPanel(p, true, panel);
      await p.waitForTimeout(400);
      await p.evaluate(LOAD_SETUP);
      await p.focus(field);
      const t0 = Date.now();
      await p.evaluate((on) => { window.__pushT = []; if (on) window.__iv = setInterval(() => { const t = performance.now(); __BENCH.push(); __pushT.push(performance.now() - t); }, 100); }, withPush);
      const typed = [];
      const words = ['ирина', 'про', 'карпов 1', 'опт', 'zzz'];
      let wi = 0, lost = 0;
      while (Date.now() - t0 < 10000) {
        const w = words[wi++ % words.length];
        await p.keyboard.type(w, { delay: 90 });
        const v = await p.$eval(field, (e) => e.value);
        if (v !== w) lost++;
        typed.push([w, v]);
        await p.keyboard.press('Control+A'); await p.keyboard.press('Backspace');
      }
      const r = await p.evaluate(() => { clearInterval(window.__iv); return { LT: __LT, lat: __lat, ev: __ev, pushT: __pushT, pushes: __BENCH.pushes, focus: document.activeElement && (document.activeElement.id || document.activeElement.className) }; });
      const key = `${withPush ? '10 push/s' : 'no pushes'} | ${name}`;
      const evMax = {}; r.ev.forEach(([n, d]) => { evMax[n] = Math.max(evMax[n] || 0, d); });
      out[key] = { 'key→frame ms': stats(r.lat), longTasks: r.LT.length, 'longTask total ms': Math.round(r.LT.reduce((s, x) => s + x, 0)),
        'longTask max ms': Math.round(Math.max(0, ...r.LT)), 'push handler ms': stats(r.pushT), pushesDelivered: r.pushT.length,
        'EventTiming>16ms': r.ev.length, 'EventTiming max by type': evMax, wordsWithLostChars: lost, 'focus at end': r.focus };
      console.log(`[load] ${key}:`, JSON.stringify(out[key]));
      if (p.errors.length) console.log('  page errors:', p.errors.slice(0, 3));
      await ctx.close();
    }
  }
  return out;
}

// ---------------------------------------------------------------- (3) focus / scroll / selection across pushes
async function benchFocus(b) {
  const res = {};
  const { ctx, p } = await open(b);
  const push = (n = 3) => p.evaluate(async (n) => { for (let i = 0; i < n; i++) { __BENCH.push(); await __frame(); } }, n);
  // a. panel search field keeps focus and caret
  await setPanel(p, true, 'all');
  await p.focus('#p-q'); await p.keyboard.type('ири');
  await p.evaluate(() => { const q = document.querySelector('#p-q'); q.setSelectionRange(1, 1); });
  await push();
  res['#p-q focus+caret kept'] = await p.evaluate(() => ({ focused: document.activeElement.id === 'p-q', caret: document.querySelector('#p-q').selectionStart }));
  await p.keyboard.press('Control+A'); await p.keyboard.press('Backspace');
  // b. chat list scroll position and the row under the eye
  const anchor = () => p.evaluate(() => {
    const box = document.querySelector('#feed-list'); const top = box.getBoundingClientRect().top;
    const row = [...box.querySelectorAll('.gs-row')].find((r) => r.getBoundingClientRect().bottom > top + 1);
    return { scrollTop: box.scrollTop, firstVisible: row && row.dataset.a + '|' + row.dataset.n };
  });
  await p.evaluate(() => { document.querySelector('#feed-list').scrollTop = 3000; }); await p.waitForTimeout(100);
  const a0 = await anchor(); await push(5); const a1 = await anchor();
  res['#feed-list scroll'] = { before: a0, after: a1, scrollKept: Math.abs(a0.scrollTop - a1.scrollTop) < 2, sameRowOnTop: a0.firstVisible === a1.firstVisible };
  // c. keyboard focus on a chat row
  await p.evaluate(() => { const r = document.querySelectorAll('#feed-list .gs-row')[50]; r.focus(); window.__fk = r.dataset.a + '|' + r.dataset.n; });
  await push();
  res['focused .gs-row restored'] = await p.evaluate(() => { const f = document.activeElement; return { ok: f && f.matches('.gs-row') && f.dataset.a + '|' + f.dataset.n === __fk, active: f && (f.id || f.className), hasFocus: document.hasFocus() }; });
  // d. a text selection in the list (it is user-select: text)
  await p.evaluate(() => { const n = document.querySelectorAll('#feed-list .gs-prev')[3]; const r = document.createRange(); r.selectNodeContents(n); getSelection().removeAllRanges(); getSelection().addRange(r); });
  await push(1);
  res['text selection in list kept'] = await p.evaluate(() => getSelection().toString().length > 0);
  // e. filter chips scrolled sideways by the user
  await p.evaluate(() => { document.querySelector('#feed-chips').scrollLeft = 400; }); await p.waitForTimeout(50);
  const c0 = await p.$eval('#feed-chips', (c) => ({ sl: c.scrollLeft, sw: c.scrollWidth, cw: c.clientWidth }));
  await push(1);
  const c1 = await p.$eval('#feed-chips', (c) => c.scrollLeft);
  res['#feed-chips scrollLeft kept'] = { before: c0.sl, after: c1, scrollWidth: c0.sw, kept: Math.abs(c0.sl - c1) < 2 };
  // f. a click on a row whose mousedown and mouseup straddle a push (≈ every 100 ms under load)
  let clicked = 0;
  for (let i = 0; i < 5; i++) {
    const box = await p.locator('#feed-list .gs-row').nth(6).boundingBox();
    await p.mouse.move(box.x + 40, box.y + 20); await p.mouse.down();
    await p.evaluate(() => __BENCH.push()); await p.mouse.up();
    clicked += await p.evaluate(() => { const n = __BENCH.invokes.filter((x) => x[0] === 'chat_open').length; __BENCH.invokes.length = 0; return n; });
  }
  res['row click with a push between down/up (5 tries)'] = { chat_open_calls: clicked };
  // g. tiles scroll in classic and list views
  for (const v of ['classic', 'list', 'grid']) {
    await setPanel(p, false); await p.evaluate((v) => __BENCH.setView(v), v); await p.waitForTimeout(300);
    const t = () => p.evaluate(() => { const t = document.querySelector('#tiles'); const top = t.getBoundingClientRect().top;
      const f = [...t.querySelectorAll('.tile')].find((x) => x.getBoundingClientRect().bottom > top + 1); return { st: t.scrollTop, first: f && f.dataset.id }; });
    await p.evaluate(() => { document.querySelector('#tiles').scrollTop = 600; }); await p.waitForTimeout(100);
    const t0 = await t(); await push(10); const t1 = await t();
    res[`#tiles scroll (${v}, 10 pushes)`] = { before: t0, after: t1, scrollKept: Math.abs(t0.st - t1.st) < 2, sameTileOnTop: t0.first === t1.first };
  }
  // h. list view: field focus while pushes arrive
  await p.evaluate(() => __BENCH.setView('list')); await p.waitForTimeout(300);
  await p.focus('#acc-q'); await p.keyboard.type('про'); await push(5);
  res['#acc-q focus kept (list)'] = await p.evaluate(() => ({ focused: document.activeElement.id === 'acc-q', value: document.querySelector('#acc-q').value }));
  await p.keyboard.press('Control+A'); await p.keyboard.press('Backspace');
  // i. Ctrl+K: field focus, list scroll and the highlighted row across pushes
  await p.evaluate((v) => __BENCH.setView('classic')); await p.waitForTimeout(200);
  await p.evaluate(async () => { await openSearch(); });
  await p.keyboard.press('ArrowDown'); await p.keyboard.press('ArrowDown'); await p.keyboard.press('ArrowDown');
  await p.evaluate(() => { document.querySelector('#qs-list').scrollTop = 200; });
  const k0 = await p.evaluate(() => ({ sel: document.querySelector('#qs-list li.sel').dataset.id, st: document.querySelector('#qs-list').scrollTop }));
  await push(5);
  res['Ctrl+K state kept'] = await p.evaluate((k0) => ({ focused: document.activeElement.id === 'qs-q', selKept: document.querySelector('#qs-list li.sel').dataset.id === k0.sel, scrollKept: document.querySelector('#qs-list').scrollTop === k0.st,
    unreadStale: (() => { const li = document.querySelector('#qs-list li[data-id]'); const a = state.accounts.find((x) => x.id === li.dataset.id); const b = li.querySelector('.b'); return (b ? b.textContent : '') !== (a.unread ? String(a.unread > 99 ? '99+' : a.unread) : ''); })() }), k0);
  res.pageErrors = p.errors.slice(0, 5);
  for (const [k, v] of Object.entries(res)) console.log(`[focus] ${k}:`, JSON.stringify(v));
  await ctx.close();
  return res;
}

// ---------------------------------------------------------------- (4) drag-reorder and chip wheel-scroll under pushes
async function benchDrag(b) {
  const res = {};
  for (const v of ['classic', 'list', 'list-nopush', 'grid', 'classic+panel']) {
    const { ctx, p } = await open(b);
    await p.evaluate((v) => __BENCH.setView(v.split(/[+-]/)[0]), v); await p.waitForTimeout(300);
    if (v.endsWith('+panel')) { await setPanel(p, true, 'all'); await p.waitForTimeout(300); }
    await p.evaluate((on) => { window.__iv = on && setInterval(() => __BENCH.push(), 100); window.__ft = []; let last = performance.now(); const f = (t) => { __ft.push(t - last); last = t; window.__raf = requestAnimationFrame(f); }; requestAnimationFrame(f); }, !v.includes('nopush'));
    const ids0 = await p.evaluate(() => [...document.querySelectorAll('#tiles .tile:not(.filtered)')].map((t) => t.dataset.id));
    const from = 6;
    const tile = p.locator(`#tiles .tile[data-id="${ids0[from]}"]`);
    const bb = await tile.boundingBox();
    await p.mouse.move(bb.x + bb.width / 2, bb.y + bb.height / 2); await p.mouse.down();
    // drag down ~4 tiles, slowly (pushes keep coming), then to the bottom edge to auto-scroll for a while, then back
    const steps = 40;
    for (let i = 1; i <= steps; i++) { await p.mouse.move(bb.x + bb.width / 2, bb.y + bb.height / 2 + i * (bb.height * 4.2) / steps); await p.waitForTimeout(25); }
    const tr = await p.evaluate(() => document.querySelector('#tiles').getBoundingClientRect());
    await p.mouse.move(bb.x + bb.width / 2, tr.bottom - 10); await p.waitForTimeout(800);
    await p.mouse.move(bb.x + bb.width / 2, tr.bottom - 60); await p.waitForTimeout(200);
    const heldAt = await p.evaluate(() => (dragging ? dragging.to : -1));
    await p.mouse.up();
    await p.waitForTimeout(400);
    const r = await p.evaluate(([id]) => {
      clearInterval(__iv); cancelAnimationFrame(__raf);
      const tiles = [...document.querySelectorAll('#tiles .tile')];
      const mv = __BENCH.invokes.filter((x) => x[0] === 'move_account');
      const domOrder = tiles.filter((t) => !t.classList.contains('filtered') && !t.dataset.leaving).map((t) => t.dataset.id);
      // the order on screen must be the saved order (or its grouping in the list view)
      const want = railView() === 'list' ? null : state.accounts.map((a) => a.id);
      const shifted = tiles.filter((t) => t.style.transform && t.style.transform !== 'none').map((t) => t.dataset.id + ' ' + t.style.transform);
      return { move_account: mv.map((x) => x[1]), orderMatchesState: want ? JSON.stringify(want) === JSON.stringify(domOrder) : 'n/a (grouped)', shiftedTiles: shifted,
        dragging: !!document.querySelector('.tile.dragging, #tiles.sorting'), droppedAt: domOrder.indexOf(id), frames: __ft, framesOver50ms: __ft.filter((x) => x > 50).length, pushes: __BENCH.pushes };
    }, [ids0[from]]);
    r.frames = stats(r.frames.slice(1)); r.releasedOverPlace = heldAt; r.landedWhereReleased = heldAt === r.droppedAt;
    res[`drag (${v})`] = r;
    console.log(`[drag] ${v}:`, JSON.stringify(r));
    if (p.errors.length) console.log('  page errors:', p.errors.slice(0, 3));
    await ctx.close();
  }
  // chip wheel-scroll while pushes arrive
  {
    const { ctx, p } = await open(b);
    await setPanel(p, true, 'all'); await p.waitForTimeout(300);
    await p.evaluate(() => { window.__iv = setInterval(() => __BENCH.push(), 100); });
    const bb = await p.locator('#feed-chips').boundingBox();
    await p.mouse.move(bb.x + bb.width / 2, bb.y + bb.height / 2);
    const samples = [];
    for (let i = 0; i < 20; i++) { await p.mouse.wheel(0, 100); await p.waitForTimeout(60); samples.push(await p.$eval('#feed-chips', (c) => c.scrollLeft)); }
    await p.waitForTimeout(300);
    const end = await p.$eval('#feed-chips', (c) => ({ sl: c.scrollLeft, sw: c.scrollWidth, cw: c.clientWidth }));
    await p.evaluate(() => clearInterval(__iv));
    // and without pushes, for comparison
    await p.evaluate(() => { document.querySelector('#feed-chips').scrollLeft = 0; });
    for (let i = 0; i < 20; i++) { await p.mouse.wheel(0, 100); await p.waitForTimeout(60); }
    const calm = await p.$eval('#feed-chips', (c) => c.scrollLeft);
    res['chip wheel-scroll 20x100px'] = { withPushes: { samples, end }, withoutPushes: calm };
    console.log('[drag] chips:', JSON.stringify(res['chip wheel-scroll 20x100px']));
    await ctx.close();
  }
  return res;
}

// ---------------------------------------------------------------- CPU profile of pushes with «Все чаты» open: self time by function
async function benchProfile(b) {
  const out = {};
  for (const [name, panel, view] of [['Все чаты open, classic', 'all', 'classic'], ['panel closed, list', null, 'list']]) {
    const { ctx, p } = await open(b);
    await p.evaluate((v) => __BENCH.setView(v), view);
    if (panel) await setPanel(p, true, panel);
    await p.waitForTimeout(300);
    const c = await ctx.newCDPSession(p);
    await c.send('Profiler.enable'); await c.send('Profiler.setSamplingInterval', { interval: 100 }); await c.send('Profiler.start');
    await p.evaluate(async () => { for (let i = 0; i < 30; i++) { __BENCH.push(); await __frame(); } });
    const { profile } = await c.send('Profiler.stop');
    const dt = {}; const byId = new Map(profile.nodes.map((n) => [n.id, n]));
    for (let i = 0; i < profile.samples.length; i++) { const id = profile.samples[i]; dt[id] = (dt[id] || 0) + (profile.timeDeltas[i] || 0); }
    const self = {};
    for (const [id, us] of Object.entries(dt)) {
      const n = byId.get(+id); const cf = n.callFrame; const file = cf.url ? cf.url.split('/').pop() : '';
      const k = `${cf.functionName || '(anon)'} ${file}${file ? ':' + (cf.lineNumber + 1) : ''}`;
      self[k] = (self[k] || 0) + us / 1000;
    }
    const total = Object.values(self).reduce((s, x) => s + x, 0);
    out[name] = Object.entries(self).filter(([k]) => !/^\(idle\)/.test(k)).sort((x, y) => y[1] - x[1]).slice(0, 18).map(([k, ms]) => `${ms.toFixed(0).padStart(6)} ms  ${k}`);
    console.log(`[profile] ${name} (30 pushes, total sampled ${total.toFixed(0)} ms):\n  ` + out[name].join('\n  '));
    await ctx.close();
  }
  return out;
}

(async () => {
  const b = await chromium.launch();
  console.log(`repo ${REPO}, ${N_ACC} accounts x ${N_CHAT} chats, CPU x${CPU}, exp [${EXP}], chromium ${b.version()}`);
  { const pg = await b.newPage(); AVA_JPEG = Buffer.from((await pg.evaluate(() => { const c = document.createElement('canvas'); c.width = c.height = 96; const g = c.getContext('2d');
    const gr = g.createRadialGradient(40, 40, 5, 48, 48, 60); gr.addColorStop(0, '#fc8'); gr.addColorStop(1, '#358'); g.fillStyle = gr; g.fillRect(0, 0, 96, 96); return c.toDataURL('image/jpeg', 0.85); })).split(',')[1], 'base64'); await pg.close(); }
  const all = { cpu: CPU, accounts: N_ACC, chats: N_CHAT, chatAvatars: CHAT_DATA ? 'data' : 'https' };
  if (ONLY.includes('render')) all.render = await benchRender(b);
  if (ONLY.includes('profile')) all.profile = await benchProfile(b);
  if (ONLY.includes('focus')) all.focus = await benchFocus(b);
  if (ONLY.includes('drag')) all.drag = await benchDrag(b);
  if (ONLY.includes('load')) all.load = await benchLoad(b);
  await b.close();
  if (JSON_OUT) fs.writeFileSync(JSON_OUT, JSON.stringify(all, null, 1));
})().catch((e) => { console.error(e); process.exit(1); });
