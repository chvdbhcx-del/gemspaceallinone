// The «Все / Личные» chat folders (shared/folders.js) on a model of Gem Space's chat list built on a real MobX 6
// (its ES module build, whose property names Gem Space's bundle keeps): a GroupsStore whose chatGroups, hasNewGroupMessagesWithoutMute and
// newGroupMessagesWithoutMuteCount are computed values, a SidebarPanelStore with panelMode, a list redrawn by
// MobX from the panel's chats, a page title counting unread messages from chatGroups, and a chat picker window
// (opened through App.popups) that lists chatGroups, as Gem Space's «Переслать» does.
// Checks: the tabs sit right above the list, «Личные» shows personal chats only and switches «Все» to «Чаты»,
// the page title (the account's red dot) never changes with the folder, a window shows every chat, Gem Space's
// own navigation ends «Личные», the choice survives a reload, the tabs hide for channels and search, no errors.
//   npm install --no-save mobx@6.5.0 && node tests/ui/folders.spec.js
'use strict';
const path = require('path');
const fs = require('fs');
const assert = require('assert');
const { chromium } = require('./pw');

const ROOT = path.resolve(__dirname, '../..');
// the ES module build: MobX's own property names (dependenciesState_...), as Gem Space's bundle keeps them
let mobxFile;
try { mobxFile = require.resolve('mobx/dist/mobx.esm.js', { paths: [ROOT, process.cwd()] }); } catch (e) {
  console.error('mobx is missing: npm install --no-save mobx@6.5.0'); process.exit(1);
}
const MOBX = fs.readFileSync(mobxFile, 'utf8');
const FOLDERS = fs.readFileSync(path.join(ROOT, 'shared/folders.js'), 'utf8');

const CHATS = fs.readFileSync(path.join(ROOT, 'shared/chats.js'), 'utf8');

const PAGE = `<!doctype html><html lang="ru"><head><meta charset="utf-8"><title>Gem Space</title></head><body>
<nav><button data-test="all">Все</button><button data-test="chats">Чаты</button><button data-test="channels">Каналы</button></nav>
<div id="side" style="display:flex;flex-direction:column;height:600px;width:360px">
  <div class="hdr"><div data-test="group-search"><input></div></div>
  <div id="holder" style="flex:1;position:relative;overflow:auto"></div>
</div><button id="fwd">Переслать</button>
<script>window.process = { env: { NODE_ENV: 'production' } };</script>
<script type="module">import * as m from '/mobx.js'; window.mobx = m; const s = document.createElement('script'); s.src = '/bundle.js'; document.body.appendChild(s);</script>
</body></html>`;

// Gem Space's stores and views on MobX, found by shared/folders.js through the webpack chunk as in the real bundle
const BUNDLE = `(function () {
  const { makeObservable, observable, computed, action, autorun, values } = mobx;
  const G = (id, title, type, extra) => observable(Object.assign({ id, title, type, muted: false, numberOfUnread: 0, unread: false,
    get isP2P() { return this.type === 'group.private.single'; }, get isChatGroup() { return /^group\\.(private|open)$/.test(this.type); },
    get isChannel() { return this.type === 'channel'; } }, extra || {}));
  class GroupsStore {
    constructor() {
      this.data = observable.map({});
      this.isLoading = false;
      makeObservable(this, { isLoading: observable, groups: computed, chatGroups: computed, channels: computed,
        hasNewGroupMessagesWithoutMute: computed, newGroupMessagesWithoutMuteCount: computed });
    }
    getGroupById(id) { return this.data.get(id) || null; }
    get groups() { return values(this.data).filter((e) => !e.isFake && !e.withoutMe && !e.isThread); }
    get chatGroups() { return this.groups.filter((e) => e.isP2P || e.isChatGroup || e.isSavedMessages || e.isBot); }
    get channels() { return this.groups.filter((e) => e.isChannel); }
    get hasNewGroupMessagesWithoutMute() { return this.chatGroups.some((g) => !g.muted && g.numberOfUnread > 0); }
    get newGroupMessagesWithoutMuteCount() { return this.chatGroups.reduce((n, g) => n + (g.muted ? 0 : g.numberOfUnread), 0); }
  }
  class SidebarPanelStore {
    constructor() { this.panelMode = 'allGroups'; makeObservable(this, { panelMode: observable, setPanelMode: action }); }
    setPanelMode(m) { this.panelMode = m; }
  }
  // Gem Space's PopupsStore, as App.popups
  const popups = observable({ data: [] });
  const root = { GroupsStore: new GroupsStore(), SidebarPanelStore: new SidebarPanelStore(), UsersStore: {}, App: { popups } };
  const add = action((g) => root.GroupsStore.data.set(g.id, g));
  add(G('g1', 'Ирина Морозова', 'group.private.single', { numberOfUnread: 2 }));
  add(G('g2', 'Опт: заявки', 'group.private', { numberOfUnread: 5 }));
  add(G('g3', 'Денис Карпов', 'group.private.single', { numberOfUnread: 1 }));
  add(G('g4', 'Бухгалтерия', 'group.open', { numberOfUnread: 3 }));
  add(G('g5', 'Новости магазина', 'channel', { numberOfUnread: 4 }));
  add(G('g6', 'Ольга', 'group.private.single'));
  add(G('g7', 'Склад', 'group.private', { muted: true, numberOfUnread: 9 }));
  window.__root = root;
  window.__act = action((id, k, v) => { root.GroupsStore.data.get(id)[k] = v; });

  // the panel's list (Gem Space: LY over i.allGroups / i.chats / i.channels), rows placed by index
  const holder = document.getElementById('holder');
  autorun(() => {
    const m = root.SidebarPanelStore.panelMode, GS = root.GroupsStore;
    const list = m === 'allGroups' ? GS.groups : m === 'chats' ? GS.chatGroups : GS.channels;
    holder.innerHTML = list.map((g, i) => '<div style="position:absolute;top:' + i * 64 + 'px;left:0;right:0;height:64px">' +
      '<a data-test="group-link"><h6>' + g.title + '</h6></a></div>').join('');
  });
  // the page title and favicon count (Gem Space: newGroupMessagesWithoutMuteCount + channels)
  autorun(() => { document.title = '(' + root.GroupsStore.newGroupMessagesWithoutMuteCount + ') Gem Space'; });
  document.querySelector('nav').addEventListener('click', (e) => {
    const t = e.target.getAttribute('data-test');
    root.SidebarPanelStore.setPanelMode(t === 'all' ? 'allGroups' : t);
  });
  // «Переслать»: a window listing chatGroups, opened through the popups store (no role="dialog" here)
  let stop = null;
  document.getElementById('fwd').onclick = action(() => {
    const d = document.createElement('div');
    d.id = 'popup';
    popups.data.push({ id: 'fwd' });
    document.body.appendChild(d);
    stop = autorun(() => { d.textContent = root.GroupsStore.chatGroups.map((g) => g.title).join('|'); });
    window.__closeDialog = action(() => { stop(); d.remove(); popups.data = []; });
  });

  const mods = {
    11: function (m, e, r) { /* mobx: _getAdministration:()=> makeObservable:()=> */ m.exports = mobx; },
    12: function(e,t,n){n.d(t,{default:()=>0});/* GroupsStore SidebarPanelStore */},
  };
  const req = (id) => id == 11 ? mobx : { default: root };
  req.m = mods;
  window.webpackChunkgemspace = { push(c) { c[2](req); } };
})();`;

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 900, height: 700 } });
  await ctx.route('https://web.gemspace.com/**', (r) => {
    const u = new URL(r.request().url());
    if (u.pathname === '/mobx.js') return r.fulfill({ contentType: 'text/javascript', body: MOBX });
    if (u.pathname === '/bundle.js') return r.fulfill({ contentType: 'text/javascript', body: BUNDLE });
    return r.fulfill({ contentType: 'text/html', body: PAGE });
  });
  // statuses as shared/crm.js gives them (by the chat's name)
  await ctx.addInitScript({ content: `
    window.__st = { list: [{ id: 's-inv', name: 'Инвестор', color: '#e53935' }, { id: 's-bank', name: 'Банки', color: '#1e88e5' }, { id: 's-none', name: 'Пусто', color: '#00a884' }],
      of: { 'Ирина Морозова': 's-inv', 'Бухгалтерия': 's-inv', 'Ольга': 's-bank' } };
    window.__hoviStatusList = () => window.__st.list;
    window.__hoviStatusIdOf = (n) => window.__st.of[n] || '';` });
  await ctx.addInitScript({ content: FOLDERS });
  // the list Hivo Space gets (shared/chats.js), with the store's names as shared/forward.js gives them
  await ctx.addInitScript({ content: `window.__got = []; window.__gemspaceSendChats = (l) => window.__got.push(l.map((c) => c.name));
    window.__hoviChatNames = () => { if (!window.__root) return null; const o = {}; window.__root.GroupsStore.groups.forEach((g) => { o[g.title] = g.numberOfUnread; }); return o; };` });
  await ctx.addInitScript({ content: CHATS });
  const p = await ctx.newPage();
  const errors = [];
  p.on('pageerror', (e) => errors.push(String(e)));
  await p.goto('https://web.gemspace.com/');
  await p.waitForSelector('.hovi-folders:not([hidden])', { timeout: 15000 });

  const names = () => p.$$eval('#holder h6', (hs) => hs.map((h) => h.textContent));
  const state = () => p.evaluate(() => ({
    panel: window.__root.SidebarPanelStore.panelMode,
    on: document.querySelector('.hovi-ft.on') && document.querySelector('.hovi-ft.on').getAttribute('data-f'),
    nums: [...document.querySelectorAll('.hovi-fn')].map((n) => n.textContent),
    title: document.title,
    hidden: document.querySelector('.hovi-folders').hidden,
  }));
  const settle = () => p.waitForTimeout(250);

  // the tabs: right above the list, under the search
  assert.ok(await p.evaluate(() => document.querySelector('.hovi-folders').nextElementSibling.id === 'holder'), 'tabs are not right above the list');
  await settle();
  let s = await state();
  assert.deepStrictEqual(s.nums, ['5', '2', '2', ''], 'tab counts: ' + s.nums);
  assert.strictEqual(s.on, 'all');
  assert.strictEqual(s.title, '(11) Gem Space');
  assert.strictEqual((await names()).length, 7);

  // «Личные»: personal chats only, Gem Space's panel goes to «Чаты», the title counts every chat as before
  await p.click('.hovi-ft[data-f="p2p"]');
  await settle();
  s = await state();
  assert.strictEqual(s.panel, 'chats');
  assert.strictEqual(s.on, 'p2p');
  assert.deepStrictEqual(await names(), ['Ирина Морозова', 'Денис Карпов', 'Ольга']);
  assert.strictEqual(s.title, '(11) Gem Space', 'the page title changed with the folder');
  // a new message in a group still counts
  await p.evaluate(() => window.__act('g2', 'numberOfUnread', 6));
  await settle();
  assert.strictEqual((await state()).title, '(12) Gem Space');
  assert.deepStrictEqual(await names(), ['Ирина Морозова', 'Денис Карпов', 'Ольга']);
  // a personal chat with a new message: the «Личные» count follows
  await p.evaluate(() => window.__act('g6', 'numberOfUnread', 1));
  await settle();
  assert.deepStrictEqual((await state()).nums, ['6', '3', '2', '1']);

  // a Gem Space window lists every chat, and the folder comes back when it closes
  await p.click('#fwd');
  await settle();
  const dlg = await p.$eval('#popup', (d) => d.textContent);
  assert.ok(dlg.includes('Опт: заявки') && dlg.includes('Бухгалтерия'), 'the window lost groups: ' + dlg);
  await p.evaluate(() => window.__closeDialog());
  await settle();
  assert.deepStrictEqual(await names(), ['Ирина Морозова', 'Денис Карпов', 'Ольга']);

  // back to «Все»: the panel the user had
  await p.click('.hovi-ft[data-f="all"]');
  await settle();
  s = await state();
  assert.strictEqual(s.panel, 'allGroups');
  assert.strictEqual((await names()).length, 7);

  // Gem Space's own «Все» ends «Личные»
  await p.click('.hovi-ft[data-f="p2p"]');
  await settle();
  await p.click('nav [data-test="all"]');
  await settle();
  s = await state();
  assert.strictEqual(s.on, 'all');
  assert.strictEqual((await names()).length, 7);

  // channels: no tabs; search typed: no tabs
  await p.click('nav [data-test="channels"]');
  await settle();
  assert.strictEqual((await state()).hidden, true, 'tabs shown over channels');
  await p.click('nav [data-test="all"]');
  await p.fill('[data-test="group-search"] input', 'ир');
  await settle();
  assert.strictEqual((await state()).hidden, true, 'tabs shown over search results');
  await p.fill('[data-test="group-search"] input', '');
  await settle();
  assert.strictEqual((await state()).hidden, false);

  // a tab for every status some chat has (not «Пусто»); it shows only those chats, from Gem Space's «Чаты»
  assert.deepStrictEqual(await p.$$eval('.hovi-ft', (b) => b.map((x) => x.getAttribute('data-f'))), ['all', 'p2p', 's:s-inv', 's:s-bank']);
  await p.click('.hovi-ft[data-f="s:s-inv"]');
  await settle();
  s = await state();
  assert.strictEqual(s.panel, 'chats');
  assert.strictEqual(s.on, 's:s-inv');
  assert.deepStrictEqual(await names(), ['Ирина Морозова', 'Бухгалтерия']);
  assert.deepStrictEqual(s.nums, ['6', '3', '2', '1']);
  assert.strictEqual(s.title, '(13) Gem Space', 'the page title changed with the status folder');
  // a status set on another chat: the folder follows at once
  await p.evaluate(() => { window.__st.of['Денис Карпов'] = 's-inv'; window.__hoviFoldersChanged(); });
  await settle();
  assert.deepStrictEqual(await names(), ['Ирина Морозова', 'Денис Карпов', 'Бухгалтерия']);
  // the arrow keys go through every tab
  await p.focus('.hovi-ft[data-f="s:s-inv"]');
  await p.keyboard.press('ArrowRight');
  await settle();
  assert.deepStrictEqual(await names(), ['Ольга']);
  // a status deleted: its folder ends, «Все» is back
  await p.evaluate(() => { window.__st.list = window.__st.list.filter((x) => x.id !== 's-bank'); window.__hoviFoldersChanged(); });
  await settle();
  s = await state();
  assert.strictEqual(s.on, 'all');
  assert.strictEqual((await names()).length, 7);

  // every status deleted while a status tab is open: «Все» is back as well
  await p.click('.hovi-ft[data-f="s:s-inv"]');
  await settle();
  await p.evaluate(() => { window.__keepSt = window.__st; window.__st = { list: [], of: {} }; window.__hoviFoldersChanged(); });
  await settle();
  assert.strictEqual((await state()).on, 'all', 'no tab is chosen');
  await p.evaluate(() => { window.__st = window.__keepSt; window.__hoviFoldersChanged(); });
  await settle();

  // a folder shortens the page's list, not the one Hivo Space has; a chat gone from Gem Space goes from it too
  const got = () => p.evaluate(() => window.__got[window.__got.length - 1].slice().sort());
  const allNames = (await names()).slice().sort();
  await p.waitForTimeout(1500);
  assert.deepStrictEqual(await got(), allNames);
  await p.click('.hovi-ft[data-f="s:s-inv"]');
  await p.waitForTimeout(1800);
  assert.ok((await names()).length < 7);
  assert.deepStrictEqual(await got(), allNames, 'a status tab took chats out of «Все чаты»');
  // «Все чаты» opens a chat the folder hides: the folder is left
  await p.evaluate(() => window.__gemspaceOpenChat('Склад'));
  await settle();
  assert.strictEqual((await state()).on, 'all');

  // more tabs than fit: the mouse wheel and a pull with the button held scroll them, a pull picks no tab, a redraw
  // leaves the row where the user scrolled it, and a plain click still picks a tab
  await p.evaluate(() => {
    window.__keepSt = window.__st;
    const names = ['Ирина Морозова', 'Денис Карпов', 'Ольга', 'Бухгалтерия', 'Опт: заявки', 'Склад'];
    window.__st = { list: names.map((n, i) => ({ id: 'w' + i, name: 'Длинный статус ' + i, color: '#1e88e5' })), of: Object.fromEntries(names.map((n, i) => [n, 'w' + i])) };
    window.__hoviFoldersChanged();
  });
  await settle();
  const left = () => p.$eval('.hovi-folders', (x) => Math.round(x.scrollLeft));
  const row = await p.locator('.hovi-folders').boundingBox();
  const y = row.y + row.height / 2;
  assert.strictEqual(await left(), 0);
  await p.mouse.move(row.x + 250, y);
  await p.mouse.wheel(0, 150);
  await settle();
  assert.strictEqual(await left(), 150, 'the wheel did not scroll the tabs');
  await p.evaluate(() => window.__act('g3', 'numberOfUnread', 7));
  await settle();
  assert.strictEqual(await left(), 150, 'a new message took the tabs back');
  await p.mouse.down();
  await p.mouse.move(row.x + 150, y, { steps: 10 });
  await p.mouse.up();
  await settle();
  const pulled = await left();
  assert.ok(pulled >= 230 && pulled <= 250, 'the pull did not scroll the tabs: ' + pulled);
  assert.strictEqual((await state()).on, 'all', 'the pull picked a tab');
  await p.mouse.click(row.x + 150, y);
  await settle();
  assert.ok(/^s:w/.test((await state()).on), 'a click after a pull picked no tab');
  await p.click('.hovi-ft[data-f="all"]');
  await p.evaluate(() => { window.__st = window.__keepSt; window.__act('g3', 'numberOfUnread', 1); window.__hoviFoldersChanged(); });
  await settle();

  // the choice survives a reload
  await p.click('.hovi-ft[data-f="p2p"]');
  await settle();
  await p.reload();
  await p.waitForSelector('.hovi-folders:not([hidden])', { timeout: 15000 });
  await settle();
  s = await state();
  assert.strictEqual(s.on, 'p2p');
  assert.strictEqual(s.panel, 'chats');
  assert.deepStrictEqual(await names(), ['Ирина Морозова', 'Денис Карпов', 'Ольга']);
  assert.strictEqual(s.title, '(11) Gem Space');
  await p.waitForTimeout(1800);
  assert.strictEqual((await got()).length, 7, 'a start with a folder open lost chats: ' + await got());

  assert.deepStrictEqual(errors, [], 'page errors: ' + errors.join('; '));
  await browser.close();
  console.log('folders.spec: ok');
})().catch((e) => { console.error(e); process.exit(1); });
