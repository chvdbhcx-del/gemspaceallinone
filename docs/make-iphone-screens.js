// README screenshots of the iPhone web app (web/hovi) in demo mode: the made-up accounts and chats of
// docs/demo/demo-state.js, and docs/demo/chat.html?phone in place of web.gemspace.com in each account frame.
// Nothing here talks to Gem Space. Run from the repo root: node docs/make-iphone-screens.js
// Writes docs/screens/iphone-*.png (390x844 at 2x, dark theme); python3 docs/make-grids.py builds the grid.
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const root = path.resolve(__dirname, '..');
const out = path.join(root, 'docs/screens');
const ORIGIN = 'https://hovi-space.demo';
const type = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };

function file(p) {
  try { return { status: 200, body: fs.readFileSync(p), contentType: type[path.extname(p)] || 'application/octet-stream' }; }
  catch (e) { return { status: 404, body: '' }; }
}

(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, colorScheme: 'dark', locale: 'ru-RU', timezoneId: 'Europe/Kiev' });
  await ctx.route(ORIGIN + '/**', (r) => {
    const u = new URL(r.request().url());
    if (u.pathname.startsWith('/hovi/')) return r.fulfill(file(path.join(root, 'web', u.pathname.endsWith('/') ? u.pathname + 'index.html' : u.pathname)));
    if (u.pathname.startsWith('/demo/')) return r.fulfill(file(path.join(root, 'docs', u.pathname)));
    // an account frame: the demo stand-in for Gem Space's page
    if (u.pathname === '/') return r.fulfill({ status: 200, contentType: 'text/html', body: fs.readFileSync(path.join(root, 'docs/demo/chat.html'), 'utf8').replace('<head>', '<head><base href="/demo/"><script>history.replaceState(null, "", "/?phone")</script>') });
    return r.fulfill({ status: 204, body: '' });
  });

  // the demo state, read the same way the Windows rail reads it
  const p0 = await ctx.newPage();
  await p0.goto(ORIGIN + '/demo/blank');
  await p0.addScriptTag({ path: path.join(root, 'docs/demo/demo-state.js') });
  const d = await p0.evaluate(() => window.__TAURI__.core.invoke('get_state'));
  await p0.close();

  // no reminder due yet, so no reminder banner covers the screenshots
  const reminders = Object.fromEntries(Object.entries(d.reminders).map(([k, t]) => [k, Math.max(t, Date.now() + 2 * 3600e3)]));
  const meta = { notes: d.notes, chat_status: d.chat_status, reminders, statuses: d.statuses, templates: d.templates };
  function shell(o) {
    return Object.assign({
      accounts: d.accounts.map((a) => ({ id: a.id, name: a.name, color: a.color, avatar: a.avatar || '', pinned: a.pinned, signed: true, attention: a.attention,
        proxy: a.id === 'a2' ? 'socks5://demo:secret@10.0.0.5:1080' : '' })),
      cache: Object.fromEntries(d.accounts.map((a) => {
        const chats = (d.chats[a.id] || []).map((c) => Object.assign({ kind: /Опт:|Склад|Бухгалтерия/.test(c.name) ? 'group' : '' }, c));
        return [a.id, { chats, unread: chats.reduce((t, c) => t + c.unread, 0), personal: -1 }];
      })),
      feed: d.feed.map((f) => ({ account: f.account, title: f.title, body: f.body, time: f.time })),
      labels: d.labels, chatLabels: d.chat_labels, meta,
      bc: { warned: true }, proxy: '', active: 'a1', layout: 'top', maxAwake: 3,
    }, o);
  }

  async function shot(name, o, act) {
    const p = await ctx.newPage();
    await p.addInitScript((s) => { if (!sessionStorage.getItem('seeded')) { localStorage.setItem('hovi-shell', s); sessionStorage.setItem('seeded', '1'); } }, JSON.stringify(shell(o)));
    await p.goto(ORIGIN + '/hovi/');
    await p.waitForTimeout(900);
    if (act) await act(p);
    await p.waitForTimeout(700);
    await p.screenshot({ path: path.join(out, 'iphone-' + name + '.png') });
    console.log('iphone-' + name + '.png');
    await p.close();
  }
  const hold = (sel) => async (p) => { await p.click(sel, { button: 'right' }); };

  await shot('account', {});
  await shot('chats', { active: 'chats' });
  await shot('chat-menu', { active: 'chats' }, hold('[data-hold="chat"][data-chat="Ирина Морозова"]'));
  await shot('acc-menu', {}, hold('.tile[data-id="a2"]'));
  await shot('list', { layout: 'list', active: 'home' });
  const settings = async (p) => { await p.locator('[data-act="settings"]:visible').first().click(); };
  await shot('settings', {}, settings);
  await shot('proxy', {}, async (p) => { await settings(p); await p.waitForTimeout(500); await p.click('[data-go="proxy"]'); });
  await shot('broadcast', { active: 'chats' }, async (p) => { await p.click('#bcbtn'); });
  await shot('feed', { active: 'chats' }, async (p) => { await p.click('[data-tab="feed"]'); });
  await b.close();
})();
