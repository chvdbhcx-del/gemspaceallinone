// Smoke test of the scripts injected into the Gem Space page (desktop/src/inject.js + shared/*.js, in the
// order of INJECT_JS in desktop/src/lib.rs, each in its own try/catch as there) on a minimal fixture page at
// https://web.gemspace.com, with a fake __TAURI_INTERNALS__ recording the commands.
// Checks: acc_chats carries the fixture's chat names, chat avatars are data: URLs or '' (never https), the
// account's own picture is never sent as https, 50 quick mutations cause at most 2 more acc_chats, a broadcast
// message goes in the background through (fake) Gem Space services without touching the page, and the visible
// way when those services are missing (E_NOBG), no page error, every command allowed by accounts.json.
//   node tests/ui/shared.spec.js
'use strict';
const path = require('path');
const fs = require('fs');
const assert = require('assert');
const { chromium } = require('./pw');

const ROOT = path.resolve(__dirname, '../..');
const SRC = path.join(ROOT, 'desktop/src');
const LIB = fs.readFileSync(path.join(SRC, 'lib.rs'), 'utf8');
const block = /const INJECT_JS: &str = concat!\(([\s\S]*?)\n\);/.exec(LIB);
assert.ok(block, 'INJECT_JS not found in desktop/src/lib.rs');
const FILES = [...block[1].matchAll(/include_str!\("([^"]+)"\)/g)].map((m) => path.resolve(SRC, m[1]));
assert.ok(FILES.length >= 5, 'INJECT_JS lists too few files: ' + FILES.join(', '));
const INJECT = FILES.map((f) => `try {\n${fs.readFileSync(f, 'utf8')}\n} catch (e) { (window.__injectErrors = window.__injectErrors || []).push(${JSON.stringify(path.basename(f))} + ': ' + e); }`).join('\n');
const ALLOWED = new Set(JSON.parse(fs.readFileSync(path.join(ROOT, 'desktop/capabilities/accounts.json'), 'utf8')).permissions);

const FAKE = `window.__calls = [];
window.__TAURI_INTERNALS__ = { invoke(cmd, args) { window.__calls.push([cmd, JSON.parse(JSON.stringify(args || {}))]); return Promise.resolve(null); } };`;

const NAMES = ['Ирина Морозова', 'Кафе «Терраса»', 'Лиза', 'Бухгалтерия'];
const row = (n, i) => `<div style="position:absolute;top:${i * 72}px;left:0;right:0"><a data-test="group-link" href="#c${i}">
  ${i === 0 ? '<img src="/ava.png" width="48" height="48" alt="">' : ''}
  <div><div class="l1"><div><h6>${n}</h6></div><span>12:4${i}</span></div><div class="l2"><span class="pv">Сообщение ${i}</span>${i < 2 ? `<span>${i + 1}</span>` : ''}</div></div></a></div>`;
const PAGE = `<!doctype html><html lang="ru"><head><meta charset="utf-8"><title>Gem Space</title></head><body>
<div id="list" style="position:relative;height:400px;width:320px">${NAMES.map(row).join('')}</div>
<button data-test="my-profile"><img src="https://cdn.gemspace.invalid/me.jpg" alt=""></button>
<div data-test="chat-header"><h6>Ирина Морозова</h6></div><div contenteditable="true" role="textbox" style="min-height:24px"></div></body></html>`;
// 2x2 grey PNG, the avatar of the first row
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAADklEQVR4nGNoAAMGCAUAKg4GARWeQtcAAAAASUVORK5CYII=', 'base64');

const perm = (cmd) => 'allow-' + cmd.replace(/_/g, '-');

// Gem Space's webpack bundle as shared/forward.js finds it: a messaging service and the stores. A message to
// "Лиза" is refused by the server (spam filter); every other one is confirmed. Page clicks on chat rows are counted.
function fakeGemSpace() {
  window.__gs = { sent: [], clicks: 0, gone: [] };
  const groups = new Map([
    ['g1', { id: 'g1', title: 'Ирина Морозова', canSendMessages: true, type: 'group.private.single', numberOfUnread: 3 }],
    ['g2', { id: 'g2', title: 'Кафе «Терраса»', canSendMessages: true, type: 'group.open', isOpen: true, usersCount: 5, numberOfUnread: 10 }],
    ['g3', { id: 'g3', title: 'Бухгалтерия', canSendMessages: true, type: 'group.private' }],
    ['g4', { id: 'g4', title: 'Бухгалтерия', canSendMessages: true, type: 'group.private' }],
    ['g5', { id: 'g5', title: 'Лиза', canSendMessages: true, type: 'group.private.single', unread: true }],
    ['g6', { id: 'g6', title: 'Одна я', canSendMessages: true, type: 'group.private', isOwner: true, usersCount: 1 }],
    ['g7', { id: 'g7', title: 'Чужая', canSendMessages: true, type: 'group.private', isOwner: true, usersCount: 9 }],
  ]);
  // GD.group as in Gem Space's bundle: {groupId} in, {error} out; leaving an open group keeps it as a guest
  const groupSvc = {
    markGroupsAsUnread(ids, on) { window.__gs.read.push(`unread ${ids.join()} ${on}`); },
    leaveGroup({ groupId }) {
      window.__gs.gone.push('leave ' + groupId);
      const g = groups.get(groupId);
      if (g.isOwner) return Promise.resolve({ error: 'E_OWNER' });
      if (g.isOpen) g.withoutMe = true; else groups.delete(groupId);
      return Promise.resolve({ error: null });
    },
    deleteGroup({ groupId }) { window.__gs.gone.push('delete ' + groupId); groups.delete(groupId); return Promise.resolve({ error: null }); },
    removeGroupLocally({ groupId }) { window.__gs.gone.push('local ' + groupId); groups.delete(groupId); },
  };
  const GD = {
    messaging: {
      confirmReadMessages({ groupId, messageId }) { window.__gs.read.push(`confirm ${groupId} ${messageId}`); },
      createNewMessages(groupId, msgs) {
        const m = msgs[0];
        window.__gs.sent.push({ groupId, payload: m.payload.toJSON() });
        setTimeout(() => {
          if (groupId === 'g5') GD.messaging.handleMessageError({ message: { clientUuid: m.clientUuid }, error: { code: 'E_MESSAGE_FILTER' } });
          else GD.messaging.updateOldOrFakeMessages({ messages: [{ clientUuid: m.clientUuid }] });
        }, 30);
      },
      updateOldOrFakeMessages() {},
      handleMessageError() {},
      canSendMessage() { return { result: true }; },
      sendFiles({ groupId, files }) { window.__gs.window = { groupId, files: files.map((f) => [f.name, f.type, f.size]) }; stores.App.popups.data.push({}); },
    },
    app: { openPopup() { return { close() {} }; } },
    group: groupSvc,
  };
  const stores = window.__gsStores = { GroupsStore: { data: groups, isLoading: false, activeGroupId: 'g1', getGroupById: (id) => groups.get(id) }, UsersStore: {}, App: { popups: { data: [] } } };
  // the uploader: a file named «сбой» is refused, any other gets an address
  const up = { uploadFileWithUrl: async (file, name, type) => {
    window.__gs.up = (window.__gs.up || []).concat([[name, type, file.size]]);
    if (/сбой/.test(name)) throw new Error('Upload failed with status 500');
    return { publicUrl: 'https://cdn.gemspace.invalid/' + name };
  } };
  // «По номерам»: 501 is new to the account, 502 is a contact with a hidden number; the contacts are kept as the server would
  const tel = window.__gs.tel = { contacts: { 502: { id: '502', contactName: 'Мой Пётр', userName: 'petr' }, 503: { id: '503', contactName: 'Ольга', phone: '79990001003' } }, log: [], made: [], fail: '', made_fail: '' };
  const people = { 79990001001: { id: '501', userName: 'Анна\u00A0П.' }, 79990001002: { id: '502', userName: 'petr' }, 79990001009: { id: 'me', userName: 'Я' } };
  const relationships = {
    getFriendsData: async () => ({ users: Object.values(tel.contacts) }),
    updatePhoneBook: async ({ added }) => {
      if (tel.fail) throw new Error(tel.fail);
      const u = people[added[0].contactPhone];
      tel.log.push('add ' + added[0].contactPhone);
      if (u) tel.contacts[u.id] = { ...u, contactName: added[0].contactName };
      return u ? [u] : [];
    },
    removeContact: async ({ contactUserId }) => { tel.log.push('remove ' + contactUserId); delete tel.contacts[contactUserId]; },
    updateContactName: async ({ contactUserId, contactName }) => { tel.log.push('name ' + contactUserId + ' ' + contactName); tel.contacts[contactUserId].contactName = contactName; },
  };
  const createGroupAndInvite = async ({ members, type }) => {
    if (tel.made_fail) throw new Error(tel.made_fail);
    tel.made.push([members.join(), type]);
    const id = 'p' + members[1];
    return { group: { opponent: { id: members[1] }, groupResponse: { id, title: 'Анна П.' } }, counter: { groupId: id } };
  };
  stores.GroupsStore.findGroupByUserId = (id) => groups.get('p' + id);
  stores.GroupsStore.merge = (l) => l.forEach((g) => groups.set(g.groupResponse.id, { ...g.groupResponse, canSendMessages: true, type: 'group.private.single' }));
  stores.UsersStore.add = () => {};
  groupSvc.addCounters = async () => {};
  const mods = { 101: { default: GD }, 102: { default: stores }, 103: { default: up }, 104: { default: { relationships } }, 105: { createGroupAndInvite } };
  const req = (id) => mods[id];
  // module sources as webpack minifies them (forward.js looks for these words and `default:()=>`)
  req.m = {
    101: function(e,t,n){n.d(t,{default:()=>0});/* createNewMessages handleMessageError */},
    102: function(e,t,n){n.d(t,{default:()=>0});/* GroupsStore UsersStore */},
    103: function(e,t,n){n.d(t,{default:()=>0,uploadFileWithUrl:()=>0});},
    104: function(e,t,n){n.d(t,{updatePhoneBook:()=>0,getFriendsData:()=>0});},
    105: function(e,t,n){n.d(t,{createGroupAndInvite:()=>0});},
  };
  window.webpackChunkgemspace = { push(c) { c[2](req); } };
  document.addEventListener('click', (e) => { if (e.target.closest && e.target.closest('[data-test="group-link"]')) window.__gs.clicks++; }, true);
}
// the message field of the fixture "sends" on Enter: it keeps what it had and empties itself, as Gem Space does
function fakeComposer() {
  document.addEventListener('keydown', (e) => {
    const f = e.target.closest && e.target.closest('[role="textbox"]');
    if (f && e.key === 'Enter') { window.__typed = f.innerText.trim(); f.textContent = ''; }
  }, true);
}

async function main() {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'ru-RU' });
  await ctx.route('https://web.gemspace.com/**', (r) => {
    const u = new URL(r.request().url());
    if (u.pathname === '/ava.png') return r.fulfill({ status: 200, contentType: 'image/png', body: PNG });
    if (u.pathname === '/') return r.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: PAGE });
    return r.fulfill({ status: 404, body: '' });
  });
  await ctx.route((u) => !/^https:\/\/web\.gemspace\.com\//.test(u.href), (r) => r.abort());
  await ctx.addInitScript({ content: FAKE });
  await ctx.addInitScript({ content: INJECT });
  const p = await ctx.newPage();
  const errors = [];
  p.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  // the account picture of the fixture comes from a server that refuses it (on purpose): its load errors are expected
  p.on('console', (m) => { if (m.type() === 'error' && !/cdn\.gemspace\.invalid/.test(m.location().url || '')) errors.push('console.error: ' + m.text()); });
  const chats = () => p.evaluate(() => window.__calls.filter((x) => x[0] === 'acc_chats').map((x) => x[1].chats));

  await p.goto('https://web.gemspace.com/');
  await p.waitForFunction(() => window.__calls.some((x) => x[0] === 'acc_chats'), null, { timeout: 15000 });
  const first = (await chats())[0];
  assert.deepStrictEqual(first.map((c) => c.name), NAMES, 'acc_chats names');
  assert.strictEqual(first[0].unread, 1, 'unread of the first row');
  assert.strictEqual(first[0].time, '12:40', 'time of the first row');
  assert.strictEqual(first[0].preview, 'Сообщение 0', 'preview of the first row');
  console.log('ok  acc_chats carries the chat list');
  // C1: avatars only as small data: URLs (shrunk in the page) or none
  await p.waitForTimeout(1500);
  const avas = (await chats()).flat().map((c) => c.avatar || '');
  const bad = avas.filter((a) => a && !(/^data:image\//.test(a) && a.length <= 16000));
  assert.deepStrictEqual(bad.map((a) => a.slice(0, 60)), [], 'chat avatars must be data:image/ URLs ≤ 16000 chars or ""');
  console.log('ok  chat avatars are data: URLs or empty');
  // the account's own picture that cannot be shrunk here (its server refuses) is not sent at all, never as https
  const mine = await p.evaluate(() => window.__calls.filter((x) => x[0] === 'acc_avatar').map((x) => String(x[1].avatar)));
  assert.deepStrictEqual(mine.filter((a) => !/^data:image\//.test(a)).map((a) => a.slice(0, 60)), [], 'acc_avatar must carry a data:image/ URL only');
  console.log('ok  an account picture that cannot be shrunk is not sent');

  const before = (await chats()).length;
  await p.evaluate(async () => {
    const pv = document.querySelector('.pv');
    for (let i = 1; i <= 50; i++) { pv.textContent = 'Сообщение #' + i; await new Promise((r) => setTimeout(r, 10)); }
  });
  await p.waitForTimeout(7000);
  const after = await chats();
  const n = after.length - before;
  assert.ok(n >= 1 && n <= 2, `50 mutations gave ${n} acc_chats (want 1..2)`);
  assert.strictEqual(after[after.length - 1][0].preview, 'Сообщение #50', 'the last acc_chats has the final text');
  console.log(`ok  50 mutations → ${n} acc_chats`);

  // ---- a broadcast message in the background (shared/forward.js __hoviSendBg via chats.js __gemspaceSend) ----
  const watch = (pg) => {
    pg.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
    pg.on('console', (m) => { if (m.type() === 'error' && !/cdn\.gemspace\.invalid/.test(m.location().url || '')) errors.push('console.error: ' + m.text()); });
  };
  const answer = (pg, token) => pg.waitForFunction((t) => window.__calls.find((x) => x[0] === 'acc_sent' && x[1].token === t), token, { timeout: 30000 })
    .then((h) => h.jsonValue()).then((x) => x[1]);
  const send = (pg, fn, name, text, token) => pg.evaluate(([f, n, t, k]) => window[f](n, t, k), [fn, name, text, token]).then(() => answer(pg, token));
  const b = await ctx.newPage();
  watch(b);
  await b.addInitScript(fakeGemSpace);
  await b.goto('https://web.gemspace.com/');
  await b.waitForFunction(() => window.__calls.some((x) => x[0] === 'acc_chats'), null, { timeout: 15000 });
  assert.deepStrictEqual(await send(b, '__gemspaceSend', 'Кафе «Терраса»', 'Здравствуйте!\nКак дела?', 'bg1'), { token: 'bg1', ok: true, error: '' }, 'background send answer');
  const page = await b.evaluate(() => ({
    sent: window.__gs.sent, clicks: window.__gs.clicks, hash: location.hash,
    field: document.querySelector('[role="textbox"]').textContent, focus: document.activeElement === document.body,
  }));
  assert.deepStrictEqual(page.sent, [{ groupId: 'g2', payload: { payloadType: 'RichText', text: 'Здравствуйте!\nКак дела?' } }], 'sent through createNewMessages');
  assert.deepStrictEqual([page.clicks, page.hash, page.field, page.focus], [0, '', '', true], 'the page is not touched (no row click, no typing, no focus)');
  console.log('ok  broadcast message sent in the background, page untouched');
  const dup = await send(b, '__gemspaceSend', 'Бухгалтерия', 'Текст', 'bg2');
  assert.ok(!dup.ok && /^E_DUP: Два чата с именем «Бухгалтерия»/.test(dup.error), 'two chats with one name: ' + dup.error);
  const spam = await send(b, '__hoviSendBg', 'Лиза', 'Текст', 'bg3');
  assert.ok(!spam.ok && /^E_MESSAGE_FILTER: /.test(spam.error), 'server code: ' + spam.error);
  await b.evaluate(() => { document.querySelector('[role="textbox"]').textContent = 'черновик'; });
  const draft = await send(b, '__gemspaceSend', 'Ирина Морозова', 'Текст', 'bg4');
  assert.ok(!draft.ok && /черновик/.test(draft.error), 'a draft in the open chat: ' + draft.error);
  const none = await send(b, '__gemspaceSend', 'Нет такого', 'Текст', 'bg5');
  assert.ok(!none.ok && /не найден/.test(none.error), 'no such chat: ' + none.error);
  assert.strictEqual(await b.evaluate(() => window.__gs.sent.length), 2, 'only the confirmed and the refused message reached createNewMessages');
  console.log('ok  E_DUP, server code, draft and unknown chat are answered, nothing else sent');

  // ---- photos and files of a broadcast (__hoviBcPart, then __hoviSendBg with files) ----
  const PNG64 = Buffer.from(PNG).toString('base64');
  const pic = { id: 'f1', name: 'фото.png', mime: 'image/png', size: PNG.length };
  const doc = { id: 'f2', name: 'прайс.pdf', mime: 'application/pdf', size: 6 };
  const sendF = (name, text, token, files) => b.evaluate(([n, t, k, f]) => window.__hoviSendBg(n, t, k, f), [name, text, token, files]).then(() => answer(b, token));
  const part = (id, b64, first, last) => b.evaluate((a) => window.__hoviBcPart(...a), [id, b64, first, last]);
  const from = await b.evaluate(() => window.__gs.sent.length);
  assert.strictEqual((await sendF('Кафе «Терраса»', 'Смотрите', 'bf1', [pic])).error, 'E_FILES', 'the page asks for the bytes first');
  await part('f1', PNG64, true, true);
  assert.deepStrictEqual(await sendF('Кафе «Терраса»', 'Смотрите', 'bf2', [pic]), { token: 'bf2', ok: true, error: '' }, 'one photo');
  await part('f2', Buffer.from('%PD').toString('base64'), true, false);
  assert.strictEqual((await sendF('Кафе «Терраса»', '', 'bf3', [pic, doc])).error, 'E_FILES', 'a file half handed over');
  await part('f2', Buffer.from('F-1').toString('base64'), false, true);
  assert.ok((await sendF('Кафе «Терраса»', 'Прайс', 'bf4', [pic, doc])).ok, 'a photo and a document');
  const files = await b.evaluate((n) => ({ sent: window.__gs.sent.slice(n).map((x) => x.payload), up: window.__gs.up }), from);
  assert.deepStrictEqual(files.up, [['фото.png', 'image/png', PNG.length], ['прайс.pdf', 'application/pdf', 6]], 'each file is uploaded once');
  assert.deepStrictEqual(files.sent.map((x) => [x.payloadType, x.text || x.comment, x.fileSize || 0]), [['Image', 'Смотрите', PNG.length], ['RichText', 'Прайс', 0], ['Image', '', PNG.length], ['File', '', 6]], 'caption with one file, text first with several');
  assert.ok(files.sent[0].graphicSize.width > 0 && files.sent[0].uploaded && /фото\.png$/.test(files.sent[0].url), 'the photo carries its size and address');
  // ---- files of «Черновик» go together into Gem Space's own window, unsent ----
  const putF = (token, files) => b.evaluate(([k, f]) => window.__hoviPutFiles(f, k), [token, files]).then(() => answer(b, token)).then((x) => x.error);
  const sentBefore = await b.evaluate(() => window.__gs.sent.length);
  const both = [{ ...pic, id: 'd1' }, { ...doc, id: 'd2' }];
  assert.strictEqual(await putF('dp1', both), 'E_FILES');
  await part('d1', PNG64, true, true);
  await part('d2', Buffer.from('%PDF-1').toString('base64'), true, true);
  assert.strictEqual(await putF('dp2', both), '');
  assert.deepStrictEqual(await b.evaluate(() => window.__gs.window), { groupId: 'g1', files: [['фото.png', 'image/png', PNG.length], ['прайс.pdf', 'application/pdf', 6]] });
  assert.match(await putF('dp3', both), /уже открыто окно/, 'the first is not sent yet');
  await b.evaluate(() => { window.__gsStores.App.popups.data = []; window.__gsStores.GroupsStore.activeGroupId = null; });
  assert.match(await putF('dp4', both), /^Откройте чат/);
  await b.evaluate(() => { window.__gsStores.GroupsStore.activeGroupId = 'g1'; });
  assert.strictEqual(await putF('dp5', both), 'E_FILES', 'the bytes are not kept');
  assert.strictEqual(await b.evaluate(() => window.__gs.sent.length), sentBefore, 'nothing is sent');
  console.log('ok  files of the notes go into the window of the open chat, all at once');
  const bad1 = { id: 'f3', name: 'сбой.pdf', mime: 'application/pdf', size: 3 };
  await part('f3', Buffer.from('abc').toString('base64'), true, true);
  const upErr = await sendF('Кафе «Терраса»', 'Прайс', 'bf5', [bad1]);
  assert.ok(!upErr.ok && /^Файл «сбой\.pdf» не загрузился/.test(upErr.error), 'a failed upload: ' + upErr.error);
  assert.strictEqual(await b.evaluate(() => window.__gs.sent.length), from + 4, 'nothing goes out when a file did not upload');
  console.log('ok  photos and files: asked for once, uploaded once, sent with the text');

  // ---- «По номерам»: a phone number looked up, then written to (__hoviPhone, __hoviSendBg "tel:…") ----
  const phone = (num, token) => b.evaluate(([n, k]) => window.__hoviPhone(n, k), [num, token]).then(() => answer(b, token)).then((x) => [x.ok, x.error]);
  await b.evaluate(() => { window.__gsStores.UsersStore.Me = { id: 'me', phone: '+79990001000' }; });
  assert.deepStrictEqual(await phone('79990001001', 'ph1'), [true, '{"id":"501","name":"Анна П.","kept":false}'], 'a new person');
  assert.deepStrictEqual(await phone('79990001002', 'ph2'), [true, '{"id":"502","name":"Мой Пётр","kept":false}'], 'a contact with a hidden number');
  assert.deepStrictEqual(await phone('79990001003', 'ph3'), [true, '{"id":"503","name":"Ольга"}'], 'a contact with a number is not asked for');
  assert.deepStrictEqual(await phone('79990001004', 'ph4'), [true, ''], 'nobody');
  assert.deepStrictEqual([await phone('79990001000', 'ph5'), await phone('79990001009', 'ph6')], [[true, 'me'], [true, 'me']], 'the own number');
  assert.deepStrictEqual(await b.evaluate(() => window.__gs.tel.log), ['add 79990001001', 'remove 501', 'add 79990001002', 'name 502 Мой Пётр', 'add 79990001004', 'add 79990001009'], 'the contacts end as they were');
  await b.evaluate(() => { window.__gs.tel.fail = 'E_TOO_MANY_REQUESTS'; });
  const lim = await phone('79990001005', 'ph7');
  assert.ok(!lim[0] && /^E_STOP: /.test(lim[1]), 'a limit is an error, not «не найден»: ' + lim[1]);
  await b.evaluate(() => { window.__gs.tel.fail = 'network'; });
  assert.deepStrictEqual(await phone('79990001005', 'ph8'), [false, 'Ошибка Gem Space: network']);
  const n0 = await b.evaluate(() => window.__gs.sent.length);
  assert.deepStrictEqual(await send(b, '__hoviSendBg', 'tel:79990001001#501#Анна', 'Привет', 'tl1'), { token: 'tl1', ok: true, error: 'Анна П.' }, 'a chat is made, its name is told');
  assert.ok((await send(b, '__hoviSendBg', 'tel:79990001001#501#Анна', 'Ещё', 'tl2')).ok);
  assert.deepStrictEqual(await b.evaluate((n) => [window.__gs.tel.made, window.__gs.sent.slice(n).map((x) => x.groupId)], n0), [[['me,501', 'group.private.single']], ['p501', 'p501']], 'one chat, both messages in it');
  for (const [code, want] of [['E_DAILY_CREATED_P2P_GROUP_LIMIT_EXCEEDED', /^E_NEWCHATS: /], ['NO_RIGHTS', /^E_CLOSED: /], ['E_OTHER', /^E_OTHER: /]]) {
    await b.evaluate((c) => { window.__gs.tel.made_fail = c; }, code);
    const no = await send(b, '__hoviSendBg', 'tel:79990001007#507#', 'Привет', 'tl' + code);
    assert.ok(!no.ok && want.test(no.error), code + ': ' + no.error);
  }
  assert.strictEqual((await send(b, '__hoviSendBg', 'tel:79990001007##', 'Привет', 'tl9')).error, 'Номер не проверен');
  assert.strictEqual(await b.evaluate(() => window.__gs.sent.length), n0 + 2, 'nothing else is sent');
  await b.evaluate(() => { delete window.__gsStores.UsersStore.Me; window.__gsStores.GroupsStore.data.delete('p501'); });
  console.log('ok  a number is looked up without a trace in the contacts, a new chat is made and written to');

  // ---- the account's own name and number, for the list in the settings ----
  const own = await b.evaluate(() => {
    const u = window.__gsStores.UsersStore, out = [window.__hoviMe()];
    u.Me = { id: 'me', nickName: ' Нина\n К.\u2063 ', phone: '+79990001001' }; out.push(window.__hoviMe());
    u.Me = { id: 'me', nickName: '', phone: '12' }; out.push(window.__hoviMe());
    delete u.Me;
    return out;
  });
  assert.deepStrictEqual(own, [null, { name: 'Нина К.', phone: '79990001001' }, { name: '', phone: '' }]);
  console.log('ok  the own name and number come from the stores, cleaned');

  // ---- «Автоповтор»: messages typed by hand (shared/forward.js, `wrote`) ----
  const wrote = await b.evaluate(async () => {
    const st = window.__gsStores, gs = st.GroupsStore, now = Date.now();
    st.UsersStore.Me = { id: 'me' };
    let GD; window.webpackChunkgemspace.push([['t'], {}, (r) => { GD = r(101).default; }]);
    const chat = (id, title, all, msgs, type) => gs.data.set(id, { id, title, type: type || 'group.private.single', canSendMessages: true, messagesStore: { isLoadedFirstMessages: all, messages: msgs || [] } });
    const msg = (uuid, from, text, at) => ({ id: 'id' + uuid, clientUuid: uuid, senderId: from, serverTime: at || now, payload: { payloadType: 'RichText', text } });
    // as Gem Space does: its own message is shown as being sent, then the server's one takes its place
    const type = (id, uuid, text) => {
      const l = gs.data.get(id).messagesStore.messages;
      GD.messaging.updateOldOrFakeMessages({ groupId: id, messages: [{ clientUuid: uuid, isFake: true, senderId: 'me', payload: { payloadType: 'RichText', text } }] });
      l.push(msg(uuid, 'me', text));
      GD.messaging.updateOldOrFakeMessages({ groupId: id, messages: [msg(uuid, 'me', text)] });
    };
    const calls = () => window.__calls.filter((x) => x[0] === 'acc_meta' && x[1].edit.wrote).map((x) => x[1].edit);
    chat('w1', 'Новый', true); chat('w2', 'Старый', true, [msg('o', 'client', 'Привет', 5)]); chat('w3', 'Не весь', false); chat('w4', 'Группа', true, [], 'group.private');
    type('w1', 'u1', 'Добрый день'); type('w1', 'u2', 'Ещё одно'); type('w2', 'u3', 'Да'); type('w3', 'u4', 'Алло'); type('w4', 'u5', 'Всем');
    GD.messaging.updateOldOrFakeMessages({ groupId: 'w1', messages: [msg('u6', 'client', 'Слушаю')] });
    // history of an opened chat, and a message sent from the phone
    GD.messaging.updateOldOrFakeMessages({ groupId: 'w2', messages: [msg('o', 'client', 'Привет', 5), msg('u7', 'me', 'С телефона')] });
    return calls().map((e) => [e.wrote, e.chat, e.text || '', e.at === now]);
  });
  assert.deepStrictEqual(wrote, [['first', 'Новый', 'Добрый день', true], ['me', 'Новый', '', true], ['me', 'Старый', '', true], ['me', 'Не весь', '', true], ['client', 'Новый', '', true]], 'who wrote: ' + JSON.stringify(wrote));
  const again = async (last, token) => {
    await b.evaluate((l) => { window.__gsStores.GroupsStore.data.get('w1').lastMessage = l; }, last);
    return b.evaluate(([t, s]) => window.__hoviSendBg('Новый', 'Напомню', t, [], s), [token, 1e12]).then(() => answer(b, token));
  };
  const pay = { payloadType: 'RichText', text: 'x' };
  assert.match((await again({ senderId: 'client', serverTime: 1e12 + 5, payload: pay }, 'rp1')).error, /^E_ANSWERED/, 'the client wrote last');
  assert.match((await again({ senderId: 'me', serverTime: 1e12 + 3.6e6, payload: pay }, 'rp2')).error, /^E_ANSWERED/, 'the user wrote later');
  assert.ok((await again({ senderId: 'me', serverTime: 1e12 + 5, payload: pay }, 'rp3')).ok, 'nobody wrote since: the repeat goes');
  await b.evaluate(() => ['w1', 'w2', 'w3', 'w4'].forEach((k) => window.__gsStores.GroupsStore.data.delete(k)));
  console.log('ok  auto-repeat: the first message typed by hand, later ones, the client; no repeat after them');

  // ---- «Покинуть группу» / «Удалить чат» (shared/forward.js __hoviGone) and the kind of each chat ----
  await b.waitForFunction(() => window.__calls.filter((x) => x[0] === 'acc_chats').some((x) => x[1].chats.some((c) => c.kind)), null, { timeout: 15000 });
  const kinds = await b.evaluate(() => {
    const l = window.__calls.filter((x) => x[0] === 'acc_chats').pop()[1].chats;
    return Object.fromEntries(l.map((c) => [c.name, c.kind || '']));
  });
  assert.deepStrictEqual(kinds, { 'Ирина Морозова': 'p2p', 'Кафе «Терраса»': 'group', 'Лиза': 'p2p', 'Бухгалтерия': 'group' }, 'chat kinds in acc_chats');
  // «Только личные сообщения»: unread of personal chats only (3 in Ирина, Лиза marked unread; the group's 10 left out)
  const personal = await b.evaluate(() => window.__calls.filter((x) => x[0] === 'acc_chats').pop()[1].personal);
  assert.strictEqual(personal, 4, 'acc_chats carries the unread count of personal chats');
  assert.deepStrictEqual(await b.evaluate(() => [window.__hoviChatKindById('g1'), window.__hoviChatKindById('g2'), window.__hoviChatKindById('nope')]), ['p2p', 'group', ''], 'kind by chat id');
  console.log('ok  personal unread count and kind by id');
  const gone = (name, kind, token) => b.evaluate(([n, k, t]) => window.__hoviGone(n, k, t), [name, kind, token]).then(() => answer(b, token));
  assert.deepStrictEqual(await gone('Кафе «Терраса»', 'group', 'l1'), { token: 'l1', ok: true, error: '' }, 'leave a group');
  assert.deepStrictEqual(await gone('Одна я', 'group', 'l2'), { token: 'l2', ok: true, error: '' }, 'the last member: the group is deleted');
  const owner = await gone('Чужая', 'group', 'l3');
  assert.ok(!owner.ok && /владелец/.test(owner.error), 'the owner of a group with members: nothing deleted for everyone: ' + owner.error);
  assert.deepStrictEqual(await gone('Лиза', 'p2p', 'l4'), { token: 'l4', ok: true, error: '' }, 'delete a personal chat');
  const two = await gone('Бухгалтерия', 'group', 'l5');
  assert.ok(!two.ok && /Два чата/.test(two.error), 'two chats with one name, no hint: ' + two.error);
  // «Прочитать все»: a chat marked unread and one with new messages; a read one is left alone
  const read = await b.evaluate(async () => {
    const gs = window.__gsStores.GroupsStore, S = window.__gs; S.read = [];
    gs.data.set('r1', { id: 'r1', title: 'Новый клиент', type: 'group.private.single', numberOfUnread: 2, lastMessage: { id: 'm1', unread: true } });
    gs.data.set('r2', { id: 'r2', title: 'Отмеченный', type: 'group.private.single', unread: true, lastMessage: { id: 'm2', unread: false } });
    gs.data.set('r3', { id: 'r3', title: 'Прочитанный', type: 'group.private.single', numberOfUnread: 0, lastMessage: { id: 'm3', unread: false } });
    const n = window.__hoviRead(['Новый клиент', 'Отмеченный', 'Прочитанный', 'Нет такого']);
    await new Promise((r) => setTimeout(r, 600));
    ['r1', 'r2', 'r3'].forEach((k) => gs.data.delete(k));
    return [n, S.read];
  });
  assert.deepStrictEqual(read, [2, ['confirm r1 m1', 'unread r2 false']], 'marked read through Gem Space');
  // two chats with one name: the row's link (list menu) or the open chat (menu ⋮) says which one
  const goneHint = (name, kind, token, hint) => b.evaluate(([n, k, t, h]) => window.__hoviGone(n, k, t, h), [name, kind, token, hint]).then(() => answer(b, token));
  assert.deepStrictEqual(await goneHint('Бухгалтерия', 'group', 'l6', { href: '/chat/g4' }), { token: 'l6', ok: true, error: '' }, 'by the row link');
  // a row whose link names no chat: its React props do (the row's own group, nearer than a list naming the open one)
  await b.evaluate(() => {
    const gs = window.__gsStores.GroupsStore;
    gs.data.set('g8', { id: 'g8', title: 'Склад', type: 'group.private', usersCount: 3 });
    gs.data.set('g9', { id: 'g9', title: 'Склад', type: 'group.private', usersCount: 3 });
    gs.activeGroupId = 'g8';
    const row = document.createElement('a');
    row['__reactFiber$test'] = { memoizedProps: { href: '#' }, return: { memoizedProps: { group: gs.data.get('g9') }, return: { memoizedProps: { activeGroupId: 'g8' } } } };
    window.__testRow = row;
  });
  const byRow = await b.evaluate(() => new Promise((r) => window.__hoviGone('Склад', 'group', (ok, error) => r({ ok, error }), { href: '#', row: window.__testRow })));
  assert.deepStrictEqual(byRow, { ok: true, error: '' }, 'by the row props');
  await b.evaluate(() => { const s = window.__gsStores; s.GroupsStore.activeGroupId = 'g3'; });
  assert.deepStrictEqual(await goneHint('Бухгалтерия', 'group', 'l7', { active: true }), { token: 'l7', ok: true, error: '' }, 'the open chat');
  assert.deepStrictEqual(await b.evaluate(() => window.__gs.gone),
    ['leave g2', 'local g2', 'delete g6', 'leave g5', 'leave g4', 'leave g9', 'leave g3'], 'what was asked of Gem Space');
  console.log('ok  leave an open group and take it out of the list, owner alone, owner with members, personal chat, two names');

  // ---- «ИИ» in the chat's header (shared/crm.js, __hoviOpenChat of shared/forward.js) ----
  const a = await ctx.newPage();
  watch(a);
  await a.addInitScript(fakeGemSpace);
  await a.addInitScript(() => {
    const pay = (payloadType, j) => ({ payloadType, ...j, toJSON: () => ({ payloadType, ...j }) });
    const msg = (t, who, payload) => ({ expectedServerTime: 1.79e12 + t * 1000, fromMe: !who, senderUser: { avatarTitle: who || 'Я сам' }, payload });
    window.__gsStores.GroupsStore.data.get('g1').messagesStore = { messages: [
      msg(3, '', pay('RichText', { text: 'Завтра в пять' })),
      msg(1, 'Ирина', pay('RichText', { text: 'Когда привезёте?' })),
      msg(2, 'Ирина', pay('Image', { comment: 'вот адрес', url: '/x.png' })),
      msg(4, 'Ирина', pay('system.chat.joined', {})),
      msg(5, 'Ирина', pay('VoiceMessage', { url: '/voice', duration: 3 })),
    ] };
  });
  await ctx.route('https://web.gemspace.com/voice', (r) => r.fulfill({ status: 200, contentType: 'application/octet-stream', body: Buffer.from('RIFF1234WAVE') }));
  await a.goto('https://web.gemspace.com/');
  await a.evaluate(() => {
    // Gem Space's header: the name on the left, the buttons on the right
    const h = document.querySelector('[data-test="chat-header"]');
    h.innerHTML = '<div><h6>Ирина Морозова</h6></div><div></div>';
    const was = window.__TAURI_INTERNALS__.invoke;
    window.__TAURI_INTERNALS__.invoke = (cmd, args) => { const r = was(cmd, args); return cmd !== 'acc_ai' ? r : window.__aiFail ? Promise.reject(window.__aiFail) : Promise.resolve('Ответ ИИ: ' + args.job.kind); };
  });
  const shot = (n) => process.env.SHOTS && a.screenshot({ path: path.join(process.env.SHOTS, n + '.png') });
  const field = () => a.evaluate(() => document.querySelector('[role="textbox"]').innerText.trim());
  const ask = async (title) => { await a.click('.hovi-hb.ai', { timeout: 15000 }); await shot('ai-menu'); await a.click(`.hovi-item:has-text("${title}")`); };
  const lastJob = () => a.evaluate(() => window.__calls.filter((x) => x[0] === 'acc_ai').pop()[1].job);
  await ask('Черновик ответа');
  await a.waitForFunction(() => /Ответ ИИ: draft/.test(document.querySelector('[role="textbox"]').innerText), null, { timeout: 5000 });
  assert.deepStrictEqual(await lastJob(), { kind: 'draft', messages: [
    { out: false, who: 'Ирина', text: 'Когда привезёте?' }, { out: false, who: 'Ирина', text: '[Фото] вот адрес' },
    { out: true, who: 'Я сам', text: 'Завтра в пять' }, { out: false, who: 'Ирина', text: '[Голосовое]' }] }, 'the messages in order, no service ones');
  await ask('Черновик ответа'); // the field has text now: the draft is shown, not typed over it
  await a.waitForSelector('.hovi-answer');
  assert.strictEqual(await field(), 'Ответ ИИ: draft', 'the text in the field is kept');
  await shot('ai-answer');
  await a.click('.hovi-btn:has-text("Закрыть")');
  await ask('Голосовое в текст');
  await a.waitForSelector('.hovi-answer');
  assert.deepStrictEqual(await lastJob(), { kind: 'voice', mime: 'audio/wav', audio: Buffer.from('RIFF1234WAVE').toString('base64') }, 'the sound of the voice message');
  await a.click('.hovi-btn:has-text("Закрыть")');
  await a.evaluate(() => { window.__aiFail = 'Сначала добавьте ключ ИИ'; });
  await ask('Кратко о чате');
  await a.waitForSelector('.hovi-modal [role="alert"]:has-text("Сначала добавьте ключ ИИ")');
  await shot('ai-error');
  assert.deepStrictEqual(await a.evaluate(() => window.__gs.sent), [], 'nothing was sent to the chat');
  console.log('ok  «ИИ» in the chat: a draft into an empty field only, a voice message, an error, nothing sent');

  // ---- «В черновик» in a message's menu (shared/forward.js): the menu as React keeps it, its component given the message ----
  await a.evaluate(() => {
    document.querySelectorAll('.hovi-bg').forEach((x) => x.remove());
    window.__openMenu = (message) => {
      document.querySelectorAll('#mm').forEach((x) => x.remove());
      const m = document.createElement('div');
      m.id = 'mm';
      m.innerHTML = ['copy', 'forward'].map((k) => `<button data-test="menu-item-${k}"><span><span><svg></svg></span><span title="${k}">${k}</span></span></button>`).join('');
      for (const b of m.children) b['__reactFiber$x1'] = { memoizedProps: {}, return: { memoizedProps: message ? { message } : null, return: null } };
      document.body.append(m);
    };
    window.__placed = 0;
    window.addEventListener('resize', () => { window.__placed++; });
    const invoke = window.__TAURI_INTERNALS__.invoke;
    window.__TAURI_INTERNALS__.invoke = (cmd, args) => (invoke(cmd, args), Promise.resolve(cmd === 'acc_draft' ? '💬 Из чатов' : null));
    window.fetch = async () => new Response(new Blob([new Uint8Array(1500001)], { type: 'image/jpeg' }));
  });
  const kept = async (payload) => {
    await a.evaluate((p) => { window.__calls.length = 0; window.__openMenu({ id: 'm', groupId: 'g2', payload: p }); }, payload);
    await a.click('#mm [data-hovi-keep]');
    // Gem Space places its menu before our items are in it: it is asked to place it again, and may be as tall as the window
    assert.ok(await a.evaluate(() => window.__placed > 0 && /100vh/.test(document.getElementById('mm').style.maxHeight)), 'the menu is placed again with our items');
    await a.waitForFunction(() => /^(Сохранено|Не сохранено)/.test(document.querySelector('.hovi-toast')?.textContent || ''));
    const toast = await a.evaluate(() => { const t = document.querySelector('.hovi-toast'), x = t.textContent; t.remove(); return x; });
    return [toast, JSON.parse(await a.evaluate(() => JSON.stringify(window.__calls.filter((x) => x[0] === 'acc_draft').map(({ 1: { item } }) => ({ ...item, key: item.key && 'k', part: item.part && item.part.length })))))];
  };
  assert.deepStrictEqual(await kept({ payloadType: 'RichText', text: 'Счёт\n<b>7</b>' }), ['Сохранено в черновик: 💬 Из чатов', [{ text: 'Счёт\n<b>7</b>', chat: 'Кафе «Терраса»' }]]);
  assert.deepStrictEqual((await kept({ payloadType: 'Image', url: 'https://x.googleusercontent.com/a=s200', comment: 'Чек', fileSize: 1500001 }))[1],
    [{ key: 'k', part: 2000000 }, { key: 'k', part: 4 }, { key: 'k', name: 'Фото.jpg', text: 'Чек', chat: 'Кафе «Терраса»' }], 'a photo in parts, then its name and words');
  assert.deepStrictEqual(await kept({ payloadType: 'File', url: 'https://x.test/a', fileName: 'a.zip', fileSize: 4e7 }), ['Не сохранено в черновик: Файл больше 30 МБ, в черновик не поместится', []]);
  for (const none of [{ payloadType: 'Sticker' }, { payloadType: 'RichText', text: ' ' }, { payloadType: 'RichText', text: 'x', isSystem: true }, null]) {
    await a.evaluate((p) => window.__openMenu(p && { id: 'm', groupId: 'g2', payload: p }), none);
    await a.waitForSelector('#mm [data-hovi-fwd]');
    assert.strictEqual(await a.locator('#mm [data-hovi-keep]').count(), 0, 'nothing to keep: no item for ' + JSON.stringify(none));
  }
  await a.evaluate(() => document.getElementById('mm').remove());
  console.log('ok  «В черновик»: a text, a photo in parts, a file too big, nothing to keep');

  // ---- without Gem Space's services: E_NOBG, and __gemspaceSend opens the chat and types as before ----
  const v = await ctx.newPage();
  watch(v);
  await v.addInitScript(fakeComposer);
  await v.goto('https://web.gemspace.com/');
  await v.waitForFunction(() => window.__calls.some((x) => x[0] === 'acc_chats'), null, { timeout: 15000 });
  const nobg = await send(v, '__hoviSendBg', 'Ирина Морозова', 'Привет', 'v0');
  assert.ok(!nobg.ok && /^E_NOBG/.test(nobg.error), 'no services: ' + nobg.error);
  assert.deepStrictEqual(await send(v, '__gemspaceSend', 'Ирина Морозова', 'Привет', 'v1'), { token: 'v1', ok: true, error: '' }, 'visible fallback answer');
  assert.strictEqual(await v.evaluate(() => window.__typed), 'Привет', 'typed into the message field and sent with Enter');
  console.log('ok  without the services: E_NOBG, the visible way still sends');
  // ---- a template or a note of «Черновик» goes into the open chat and stays there ----
  const into = (text) => v.evaluate(([t, names]) => new Promise((ok) => window.__gemspaceInsert(null, t, names, (done, error) => ok({ done, error }))), [text, NAMES]);
  const inField = () => v.evaluate(() => document.querySelector('[role="textbox"]').innerText);
  assert.deepStrictEqual(await into('{имя}, добрый день!\nЗаказ <b>собран</b> & ждёт'), { done: true, error: '' }, 'insert answer');
  assert.strictEqual(await inField(), 'Ирина, добрый день!\nЗаказ <b>собран</b> & ждёт', 'both lines as typed, the name filled in');
  await into('Ещё');
  assert.match(await inField(), /ждёт\sЕщё$/, 'after what is already there');
  assert.strictEqual(await v.evaluate(() => window.__typed), 'Привет', 'nothing was sent');
  await v.evaluate(() => { document.querySelector('[role="textbox"]').hidden = true; });
  assert.deepStrictEqual(await into('Ещё'), { done: false, error: 'Откройте чат, в который вставить шаблон' }, 'no chat is open');
  console.log('ok  a text goes into the open chat with its lines and name, unsent; without a chat it is refused');
  const extra = await Promise.all([b, a, v].map((pg) => pg.evaluate(() => window.__calls.map((x) => x[0]))));

  const r = await p.evaluate(() => ({ calls: window.__calls.map((x) => x[0]), inject: window.__injectErrors || [] }));
  r.calls.push(...extra.flat());
  await browser.close();
  const denied = [...new Set(r.calls)].filter((c) => !ALLOWED.has(perm(c)));
  assert.deepStrictEqual(r.inject, [], 'an injected file threw while loading');
  assert.deepStrictEqual(denied, [], 'commands the accounts capability (desktop/capabilities/accounts.json) would deny');
  assert.deepStrictEqual(errors, [], 'page errors / console errors');
  console.log(`shared.spec: passed, commands used: ${[...new Set(r.calls)].sort().join(', ')}`);
}

main().catch((e) => { console.error('FAIL shared.spec: ' + (e && e.stack || e)); process.exit(1); });
