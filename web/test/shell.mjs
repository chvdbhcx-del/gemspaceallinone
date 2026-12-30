// The iPhone shell (web/dist/hovi) on its own: the account pages are stubs, no network. Everything here is our code.
// Run from web/ after `node build.mjs`: node test/shell.mjs (needs playwright).
import http from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { extname } from 'node:path';
import { createRequire } from 'node:module';
import { aiJob } from '../ai.js';
const { chromium, devices } = createRequire(import.meta.url)('playwright');

const dist = new URL('../dist', import.meta.url).pathname;
const TYPES = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.png': 'image/png', '.woff2': 'font/woff2' };
// a stub account page: it keeps what was sent; the chat «Отказ» refuses, «Тишина» never answers
const PAGE = `<!doctype html><body>page<script>window.sent = [];
  window.__hoviSendBg = function (chat, text, cb, files) {
    if (files && files.length) return Promise.all(files.map(function (f) { return f.blob.text().then(function (t) { return f.name + ':' + t; }); })).then(function (l) { sent.push([chat, text, l]); cb(true); });
    if (chat === 'Тишина') return;
    setTimeout(function () { if (chat === 'Отказ') return cb(false, 'E_BUSY: занято'); sent.push([chat, text]); cb(true); }, 30);
  };</script>`;
let asked = 0, lastAsk = null;
const srv = http.createServer((q, r) => {
  const u = q.url.split('?')[0];
  if (u === '/__ai') {
    const n = ++asked;
    let got = '';
    q.on('data', (d) => { got += d; });
    setTimeout(() => {
      r.setHeader('content-type', 'application/json');
      lastAsk = JSON.parse(got);
      if (/:generateContent$/.test(lastAsk.url)) return r.end(JSON.stringify({ status: 200, body: JSON.stringify({ candidates: [{ content: { parts: [{ text: 'Буду в пять. ' }] } }] }) }));
      r.end(JSON.stringify({ status: 200, body: JSON.stringify({ choices: [{ message: { content: 'ответ ' + n } }] }) }));
    }, 1200);
    return;
  }
  if (!u.startsWith('/hovi/')) { r.setHeader('content-type', 'text/html; charset=utf-8'); return r.end(PAGE); }
  const f = dist + (u === '/hovi/' ? '/hovi/index.html' : u);
  if (!existsSync(f)) { r.statusCode = 404; return r.end(); }
  r.setHeader('content-type', TYPES[extname(f)] || 'text/plain');
  let b = readFileSync(f);
  // the waits a person would take are too long for a test
  if (u === '/hovi/app.js') b = b.toString().replace('AI_PAUSE = 0', 'AI_PAUSE = 200').replace('setInterval(rpTick, 60000)', 'window.__rpTick = rpTick');
  r.end(b);
}).listen(0);
const base = 'http://localhost:' + srv.address().port + '/hovi/';

const fail = [];
const same = (got, want, what) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  console.log((ok ? 'ok   ' : 'FAIL ') + what + (ok ? '' : ': ' + JSON.stringify(got) + ', expected ' + JSON.stringify(want)));
  if (!ok) fail.push(what);
};

const HOUR = 3600e3;
const accounts = () => [{ id: 'a1', name: 'Продажи', color: '#e53935', signed: true }, { id: 'a2', name: 'Поддержка', color: '#1e88e5', signed: true }];
const b = await chromium.launch();
/** The shell with a saved state; returns the page, its state `S` through `st(fn)` and the bridge `say`. */
async function shell(seed, init) {
  const ctx = await b.newContext({ ...devices['iPhone 14'], locale: 'ru-RU' });
  if (init) await ctx.addInitScript(init);
  await ctx.addInitScript((s) => { if (self === top && !localStorage.getItem('hovi-shell')) localStorage.setItem('hovi-shell', s); }, JSON.stringify({ accounts: accounts(), active: 'a1', ...seed }));
  const p = await ctx.newPage();
  p.setDefaultTimeout(5000);
  p.on('pageerror', (e) => { console.log('page error:', e.message); fail.push('page error: ' + e.message); });
  await p.goto(base);
  await p.waitForTimeout(800);
  p.say = (id, o) => p.evaluate(([i, x]) => window.__hoviHost.bridge(i, x), [id, o]);
  p.st = (f) => p.evaluate('(' + f + ')(window.__hoviShell.S)');
  p.sent = (id) => p.evaluate((i) => { const f = document.querySelector('iframe[name="hovi:' + i + '"]'); return f ? f.contentWindow.sent : null; }, id);
  return p;
}
const chats = (n, more) => ({ t: 'chats', personal: 1, chats: Array.from({ length: n }, (_, i) => ({ name: 'Клиент ' + i, time: '10:0' + (i % 10), preview: 'Здравствуйте', unread: i ? 0 : 1, kind: 'p2p', ...more })) });

try {
  // the AI relay is no open proxy
  same(!!aiJob({ url: 'https://api.openai.com/v1/chat/completions' }).url, true, 'the AI relay reaches a known service');
  same([aiJob({ url: 'https://example.com/' }).url, aiJob({ url: 'https://gemim.gemspace.com/' }).url, aiJob({ url: 'http://api.openai.com/' }).url], [undefined, undefined, undefined], 'and nothing else');

  let p = await shell({ ai: { enabled: true, provider: 'gemini', key: 'k' } });
  await p.say('a1', chats(3));
  const msg = { t: 'notify', title: 'Клиент 0', kind: 'p2p', nid: 1 };
  await p.say('a1', { ...msg, body: 'Сколько стоит?' });
  await p.waitForTimeout(600); // the first answer is being written
  await p.say('a1', { ...msg, body: 'И есть ли доставка?' });
  await p.waitForTimeout(3500);
  same(await p.sent('a1'), [['Клиент 0', 'ответ 2']], 'AI: a second message meanwhile gets one answer to both');

  // «ИИ» in a chat's header: the answer goes back to the page that asked, nothing is sent
  const help = (id, job) => p.evaluate(([i, j]) => window.__hoviHost.ai(i, j).then((t) => 'ok ' + t, (e) => e.message), [id, job]);
  const line = { out: false, who: 'Анна', text: 'Когда привезёте?' };
  const [first, second] = await Promise.all([help('a1', { kind: 'draft', messages: [line, { out: true, text: 'Завтра' }] }), help('a1', { kind: 'summary', messages: [line] })]);
  same([/^ok ответ/.test(first), second], [true, 'ИИ ещё отвечает на прошлый вопрос. Подождите немного'], '«ИИ» in a chat answers one question at a time');
  same(lastAsk.body.messages[1].content, 'Анна: Когда привезёте?\nЯ: Завтра', 'the AI reads the chat with names');
  same([await help('a1', { kind: 'voice', mime: 'audio/wav', audio: 'UklG' }), lastAsk.body.contents[0].parts[0].inlineData], ['ok Буду в пять.', { mimeType: 'audio/wav', data: 'UklG' }], 'a voice message goes to Gemini and comes back as text');
  same([await help('a1', { kind: 'send' }), await help('a1', { kind: 'draft', messages: [] }), await help('zz', { kind: 'draft' })],
    ['Не удалось прочитать сообщения чата', 'В этом чате не нашлось сообщений с текстом', 'ИИ сейчас недоступен'], 'what cannot be asked is said');
  same((await p.sent('a1')).length, 1, 'and nothing is sent to the chat');

  await p.click('[data-act="feats"]');
  await p.waitForTimeout(300);
  await p.say('a2', chats(4));
  await p.waitForTimeout(300);
  same(await p.evaluate(() => [!!document.querySelector('#fmenu'), !!document.querySelector('#dock .open')]), [true, true], '«Функции» stays lit while its menu is open and the counters change');
  await p.mouse.click(200, 200);
  await p.waitForTimeout(300);

  await p.evaluate(() => { window.__hoviShell.show('chats'); document.querySelector('[data-tab="feed"]').click(); });
  await p.click('[data-f="clear-feed"]');
  same(await p.st((S) => S.feed.length > 0), true, '«Очистить» asks first');
  await p.click('.hv-dlg [data-v="1"]');
  await p.waitForTimeout(400);
  same(await p.st((S) => [S.feed.length, document.querySelectorAll('#dock [data-act="feats"] .badge:not(.dot)').length]), [0, 0], 'the feed and its counter are cleared together');

  await p.say('a1', { t: 'meta', edit: { chat: 'Клиент 1', status: 's-open' } });
  await p.say('a1', { t: 'meta', edit: { del_statuses: ['s-open'], del_templates: ['t-bill'] } });
  same(await p.st((S) => [S.meta.statuses.map((x) => x.id), S.meta.chat_status, S.meta.templates.map((x) => x.id)]),
    [['s-urgent', 's-work', 's-wait', 's-done'], {}, ['t-hello', 't-thanks']], 'a status and a template deleted in the page are gone');

  // «Автоответы» is a page of its own: tabs, both kinds, the accounts
  await p.click('[data-act="feats"]');
  await p.click('#fmenu >> text=Автоответы');
  await p.click('#akind [data-v="ai"]');
  await p.click('#aacc [data-id="a1"] .sw');
  same(await p.st((S) => [S.ai.off, S.night.off]), [['a1'], []], 'the AI is off for one account, the ready answer is not touched');
  await p.click('#aacc [data-id="a2"] .sw');
  same(await p.textContent('#asum'), 'Включены, но не выбран ни один аккаунт', 'the page says when no account is left');
  await p.click('#aon'); await p.click('#aon');
  same(await p.st((S) => [S.ai.enabled, S.ai.off]), [true, []], 'switched on again with no accounts: all of them');
  await p.click('#aacc [data-id="a1"] .sw');
  await p.click('#akind [data-v="night"]');
  await p.click('#nacc [data-id="a2"] .sw');
  same(await p.st((S) => [S.night.enabled, S.night.off]), [true, ['a1']], 'an account switched on while the answer is off: only that one');
  await p.click('#nwhen [data-v="always"]');
  same([await p.st((S) => [S.night.from, S.night.to]), await p.textContent('#nsum')], [['00:00', '00:00'], 'Круглосуточно, когда вас нет 10 мин'], 'round the clock');
  await p.click('#nwhen [data-v="hours"]');
  same(await p.st((S) => [S.night.from, S.night.to]), ['19:00', '09:00'], 'and back to the same hours');
  await p.click('[data-pt="chats"]');
  await p.click('#cans [data-do="stop"]');
  const stopped = await p.locator('#cquiet .jr').count();
  await p.click('#cquiet [data-do="resume"]');
  same([stopped, await p.st((S) => S.ai.handoff)], [1, {}], 'the bot is stopped in a chat and given it back');
  await p.click('[data-pt="log"]');
  same(await p.locator('#mlog .jr').count() > 0, true, 'the journal keeps the answers');
  await p.click('#mclear'); await p.click('#mclear');
  same(await p.st((S) => S.journal.length), 0, 'and is cleared at the second tap');
  await p.st((S) => { S.night.enabled = false; S.night.off = []; });
  await p.click('#sheet [data-act="close"]');
  await p.waitForTimeout(400);
  await p.say('a1', { ...msg, nid: 9, body: 'Вы тут?' });
  await p.waitForTimeout(2200);
  same((await p.sent('a1')).length, 1, 'an account left out gets no answer of the AI');

  // «Тихие часы»: all day (from = to) no banner of a new message, the feed still gets it
  await p.st((S) => { S.quiet = { on: true, from: '00:00', to: '00:00' }; });
  await p.evaluate(() => { document.querySelector('#toast').hidden = true; });
  await p.say('a2', { ...msg, nid: 20, title: 'Клиент 2', kind: 'group', body: 'Ночью' });
  same(await p.st((S) => [document.querySelector('#toast').hidden, S.feed[0].body]), [true, 'Ночью'], 'quiet hours: no banner, the feed goes on');
  await p.st((S) => { S.quiet.on = false; });
  await p.say('a2', { ...msg, nid: 21, title: 'Клиент 2', kind: 'group', body: 'Днём' });
  same(await p.st(() => document.querySelector('#toast').hidden), false, 'and the banner is back after them');
  await p.evaluate(() => window.__hoviShell.settings());
  await p.click('[data-s="quiet"]');
  await p.fill('[data-q="from"]', '23:30');
  same(await p.st((S) => S.quiet), { on: true, from: '23:30', to: '00:00' }, 'quiet hours are set in the settings');
  await p.click('[data-s="quiet"]');
  await p.click('#sheet [data-act="close"]');
  await p.waitForTimeout(400);

  // «Функции»: an item can be hidden
  await p.evaluate(() => window.__hoviShell.settings());
  await p.click('[data-feat="bc"]');
  await p.click('#sheet [data-act="close"]');
  await p.waitForTimeout(400);
  await p.click('[data-act="feats"]');
  same(await p.$$eval('#fmenu b', (x) => x.map((e) => e.textContent)), ['Входящие', 'Автоответы', 'Автоповтор'], 'a hidden item is not in «Функции»');
  await p.mouse.click(200, 200);
  await p.waitForTimeout(300);

  // «Сортировка чатов»: by time while it is off, then by the rules in the user's order
  await p.evaluate(() => window.__hoviShell.show('chats'));
  await p.click('[data-tab="chats"]');
  await p.st((S) => { S.keep = [S.meta.chat_status, S.chatLabels]; S.meta.chat_status = { 'a2|Клиент 1': 's-done', 'a2|Клиент 2': 's-wait' }; S.chatLabels = { 'a2|Клиент 3': ['l1'] }; });
  const order = () => p.evaluate(() => { window.__hoviShell.renderList(); return [...document.querySelectorAll('#rows [data-acc="a2"]')].map((e) => e.dataset.chat); });
  const byTime = await order();
  await p.evaluate(() => window.__hoviShell.settings());
  await p.click('[data-go="sort"]');
  await p.click('#sorton');
  same([byTime, await order()], [['Клиент 3', 'Клиент 2', 'Клиент 1', 'Клиент 0'], ['Клиент 0', 'Клиент 2', 'Клиент 3', 'Клиент 1']], 'sorting: off by time, on by the rules');
  await p.click('#sortrules [data-rule="0"]');
  await p.click('#sortrules [data-mv="3"][data-d="-1"]');
  same([await order(), await p.st((S) => S.sort.rules.map((r) => r.id + (r.on ? '+' : '-')))], [['Клиент 2', 'Клиент 3', 'Клиент 0', 'Клиент 1'], ['unread-', 'status+', 'done+', 'labels+']], 'sorting: a rule off and a rule moved');
  await p.click('#sheet [data-act="close"]');
  await p.waitForTimeout(400);
  // «Отложить на 1 ч» takes a chat out of «Непрочитанные», «Прочитать все» hands the rest to the account's page
  const unreadList = () => p.evaluate(() => { window.__hoviShell.renderList(); return [...document.querySelectorAll('#rows [data-acc="a2"]')].map((e) => e.dataset.chat); });
  await p.click('#chips [data-f="unread"]');
  const before = await unreadList();
  await p.st((S) => { S.meta.reminders['a2|Клиент 0'] = Date.now() + 36e5; });
  const later = await unreadList();
  await p.st((S) => { delete S.meta.reminders['a2|Клиент 0']; });
  await unreadList();
  await p.click('#chips [data-f="read-all"]');
  same([before, later, await p.evaluate(() => document.querySelector('.hv-dlg b').textContent)], [['Клиент 0'], [], 'Прочитать все?'], 'unread: a chat put off leaves the list, «Прочитать все» asks first');
  await p.click('.hv-dlg [data-v="0"]');
  await p.waitForTimeout(400);
  await p.click('#chips [data-f="all"]');

  await p.st((S) => { S.meta.chat_status = S.keep[0]; S.chatLabels = S.keep[1]; delete S.keep; });

  // deleting an account takes its answers' books with it
  await p.st((S) => { S.rp.waiting = { 'a1|X': { account: 'a1', chat: 'X', text: 't', at: 1 } }; S.night.done = { 'a1|X': 5, 'a2|Y': 5 }; S.ai.handoff = { 'a1|X': 1 }; S.ai.off = ['a1']; S.journal = [{ at: 1, what: 'ai', account: 'a1', chat: 'X', text: 't' }]; });
  await p.evaluate(() => window.__hoviShell.menu('a1'));
  await p.click('#sheet >> text=Удалить аккаунт');
  await p.click('.hv-dlg [data-v="1"]');
  await p.waitForTimeout(400);
  same(await p.st((S) => [S.accounts.map((a) => a.id), S.rp.waiting, S.night.done, S.ai.hist, S.ai.handoff, S.journal.length, S.ai.off]), [['a2'], {}, { 'a2|Y': 5 }, {}, {}, 0, []], 'nothing of a deleted account stays');
  await p.context().close();

  // repeats: the first message typed by hand waits; the user's next one or the client's ends it, an older one does not
  p = await shell({ rp: { enabled: true, night: false, enabledAt: 1 } });
  const wrote = (who, chat, at) => p.say('a1', { t: 'meta', edit: { wrote: who, chat, text: who === 'first' ? 'привет' : undefined, at } });
  await wrote('first', 'Ира', Date.now()); await wrote('first', 'Олег', Date.now()); await wrote('first', 'Лиза', Date.now());
  await wrote('client', 'Ира', 5); await wrote('client', 'Олег', Date.now() + 9e5); await wrote('me', 'Лиза', Date.now() + 9e5); await wrote('first', 'Лиза', Date.now());
  same(await p.st((S) => [Object.keys(S.rp.waiting), S.rp.done, S.journal.map((e) => [e.what, e.chat])]), [['a1|Ира'], ['a1|Олег', 'a1|Лиза'], [['repeat_off', 'Лиза'], ['repeat_off', 'Олег']]], 'repeat: messages typed by hand');

  // repeats: one account at its limit does not hold back the other; a refused one waits again
  const now = Date.now(), d = new Date(now);
  const wait = (a, c, h) => ({ account: a, chat: c, text: 'привет', at: now - h * HOUR });
  p = await shell({ rp: { enabled: true, night: false, limit: 1, enabledAt: 1, sent: { day: d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate(), a1: 1 },
    waiting: { 'a1|X': wait('a1', 'X', 28), 'a2|Отказ': wait('a2', 'Отказ', 27), 'a2|Y': wait('a2', 'Y', 26) } } });
  const tick = async () => { await p.evaluate(() => window.__rpTick()); await p.waitForTimeout(700); };
  await tick(); // the sleeping a2 wakes
  await tick(); // «Отказ» refuses
  await tick(); // Y goes
  same(await p.sent('a2'), [['Y', 'привет']], 'repeat: the other account goes on');
  await p.evaluate(() => window.__hoviShell.show('chats'));
  await p.click('#dock [data-act="feats"]'); await p.click('#fmenu >> text=Автоповтор');
  same([await p.textContent('[data-pt="wait"]'), await p.st((S) => S.journal.map((e) => [e.what, e.chat]))], ['Ждут · 2', [['repeat', 'Y'], ['repeat_error', 'Отказ']]], '«Автоповтор» is a page of its own with a journal');
  await p.click('#sheet [data-act="close"]'); await p.waitForTimeout(400);
  same(await p.st((S) => [Object.keys(S.rp.waiting), S.rp.waiting['a2|Отказ'].hold > Date.now(), S.rp.done]), [['a1|X', 'a2|Отказ'], true, ['a2|Y']], 'repeat: a refused one waits, only the sent one is done');
  await p.context().close();

  // photos and files of a broadcast: kept in the database, handed to the page, gone when it is over
  p = await shell({ bc: { warned: true, min: 20, max: 20, limit: 50 } });
  await p.say('a1', chats(1));
  await p.evaluate(() => window.__hoviShell.show('chats'));
  await p.evaluate(() => window.__hoviShell.broadcastSheet());
  const [pick] = await Promise.all([p.waitForEvent('filechooser'), p.click('#bfile')]);
  await pick.setFiles([{ name: 'фото.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('JPG') }, { name: 'лишний.txt', mimeType: 'text/plain', buffer: Buffer.from('x') }, { name: 'прайс.pdf', mimeType: 'application/pdf', buffer: Buffer.from('PDF') }]);
  await p.waitForSelector('.bfl:nth-child(3)');
  await p.click('.bfl:nth-child(2) [data-drop]');
  same(await p.textContent('#bfhint'), 'Сначала уйдёт текст, потом 2 файла. В лимитах это 3 сообщения на чат.', 'broadcast: what several files mean for the limits');
  if (process.env.SHOTS) await p.screenshot({ path: process.env.SHOTS + '/bcfiles.png' });
  await p.fill('#bt', 'Привет');
  await p.click('#ball');
  await p.click('#bgo');
  await p.waitForTimeout(1500);
  same((await p.sent('a1'))[0].slice(1), ['Привет', ['фото.jpg:JPG', 'прайс.pdf:PDF']], 'broadcast: the files reach the page');
  same(await p.st((S) => S.sent.a1.n), 3, 'broadcast: three messages count as three');
  same(await p.evaluate(() => new Promise((yes) => { const r = indexedDB.open('hv-bcast'); r.onsuccess = () => { const q = r.result.transaction('files').objectStore('files').count(); q.onsuccess = () => yes(q.result); }; })), 0, 'broadcast: no file is left when it is over');
  await p.context().close();

  // «По номерам»: checked one by one through the page, then written to; nobody twice
  p = await shell({ bc: { warned: true, min: 20, max: 20, limit: 50 } });
  await p.say('a1', chats(1));
  await p.evaluate(() => {
    const t = window.setTimeout; window.setTimeout = (f, ms) => t(f, ms > 3000 && ms < 9000 ? 20 : ms);
    document.querySelector('iframe').contentWindow.__hoviPhone = (n, cb) => cb(true, { 79990001001: '{"id":"501","name":"anna"}', 79990001002: '' }[n]);
    window.__hoviShell.show('chats'); window.__hoviShell.broadcastSheet();
  });
  await p.click('#bsrc [data-v="nums"]');
  await p.fill('#nin', '+7 999 000-10-01; Анна\n89990001002');
  await p.click('#nadd');
  await p.click('#ncheck');
  await p.waitForFunction(() => document.querySelectorAll('#nlist .nst.yes, #nlist .nst.no').length === 2);
  same([await p.$$eval('#nlist .nst', (l) => l.map((x) => x.textContent)), await p.textContent('#bgo')], [['есть аккаунт', 'не найден'], 'Начать рассылку · 1'], 'numbers: found and not found');
  if (process.env.SHOTS) for (const c of ['light', 'dark']) { await p.emulateMedia({ colorScheme: c }); await p.waitForTimeout(400); await p.screenshot({ path: process.env.SHOTS + '/nums-ios-' + c + '.png', fullPage: true }); }
  await p.fill('#bt', 'Привет, {имя}');
  await p.click('#bgo');
  await p.waitForTimeout(1500);
  same(await p.sent('a1'), [['tel:79990001001#501#Анна', 'Привет, Анна']], 'numbers: only the found one is written to');
  same(await p.st((S) => Object.keys(S.bcNums.sent)), ['79990001001'], 'numbers: remembered as written to');
  await p.context().close();

  // a broadcast cut short by iOS goes on by itself when the app opens again: the message on its way is not sent
  // twice. The pause after the restart (30 s) is shortened here.
  p = await shell({ bc: { warned: true, min: 20, max: 20, limit: 50 }, bcRun: { text: 'Привет, {имя}', i: 1, sent: 1, items: [
    { account: 'a1', name: 'Анна', status: 'ok' }, { account: 'a1', name: 'Борис', status: 'sending' }, { account: 'a1', name: 'Вера', status: 'wait' }] } },
  () => { if (self === top) { const t = window.setTimeout; window.setTimeout = (f, ms, ...a) => t(f, ms === 30000 ? 1500 : ms, ...a); } });
  await p.evaluate(() => window.__hoviShell.show('chats'));
  same(await p.textContent('#bccard').then((x) => /после перезапуска/.test(x)), true, 'broadcast: after a restart it says it goes on');
  await p.say('a1', chats(3));
  await p.waitForTimeout(3500);
  same(await p.sent('a1'), [['Вера', 'Привет, Вера']], 'broadcast: goes on by itself after a restart without repeating anyone');
  same(await p.st(() => JSON.parse(localStorage.getItem('hovi-shell')).bcRun), null, 'broadcast: nothing is left to restore when it is over');
  await p.context().close();

  // the account's own number and name in Gem Space, under its caption in the settings
  p = await shell({});
  await p.say('a1', { t: 'own', name: 'Нина <b>', phone: '79990001001' });
  await p.say('a1', { t: 'own', name: '', phone: '+7999' });
  await p.evaluate(() => document.querySelector('#dock [data-act="settings"]').click());
  const mine = await p.textContent('.mi[data-acc="a1"]');
  same([mine.includes('В Gem Space: Нина <b>'), mine.includes('+7 999 000-10-01'), (await p.textContent('.mi[data-acc="a2"]')).includes('Откройте, чтобы увидеть номер')], [true, true, true], 'settings: the own number and name');
  if (process.env.SHOT) await p.waitForTimeout(500), await p.screenshot({ path: process.env.SHOT });
  await p.context().close();

  // «Блокировка» (hovi/lock.js): the password, the closed screen, the menu, the wait after wrong passwords, the auto-lock
  p = await shell({});
  await p.evaluate(() => { document.querySelector('#dock [data-act="settings"]').click(); document.querySelector('[data-go="lock"]').click(); document.querySelector('[data-lk="set"]').click(); });
  const tryOpen = async (t) => {
    await p.fill('#lock input', t); await p.click('#lock .pbtn');
    await p.waitForFunction(() => !document.querySelector('#lock') || (document.querySelector('#lock .lk-note.bad') && !document.querySelector('#lock input').value));
    return p.evaluate(() => { const n = document.querySelector('#lock .lk-note'); return n ? n.textContent : 'открыто'; });
  };
  const formSays = async (a1, a2) => { await p.fill('[data-f="fresh"]', a1); await p.fill('[data-f="again"]', a2); await p.click('.lk-form .pbtn'); return p.textContent('.lk-form .lk-note'); };
  same([await formSays('123', '123'), await formSays('1234', '12345')], ['Не короче 4 символов', 'Пароли не совпадают'], 'lock: a short or a mistyped password is not taken');
  await formSays('верный', 'верный').catch(() => {});
  await p.waitForSelector('[data-lk="now"]');
  same(await p.evaluate(() => { const l = localStorage.getItem('hovi-lock'); return [l.includes('верный'), JSON.parse(l).hash.length]; }), [false, 44], 'lock: only the hash is kept');
  await p.selectOption('.lk-auto', '5');
  await p.evaluate(() => { document.querySelector('[data-act="close"]').click(); document.querySelector('#dock [data-act="feats"]').click(); [...document.querySelectorAll('#fmenu button')].find((x) => /Заблокировать/.test(x.textContent)).click(); });
  same(await p.evaluate(() => [...document.querySelectorAll('body > *:not(#lock):not(script), #pages iframe')].every((x) => getComputedStyle(x).visibility === 'hidden')), true, 'lock: nothing of the app shows');
  await p.say('a1', { t: 'notify', title: 'Клиент 1', body: 'секрет', nid: 'n1' });
  same(await p.evaluate(() => [document.querySelector('#toast').hidden || getComputedStyle(document.querySelector('#toast')).visibility === 'hidden', __hoviShell.S.feed[0].body]), [true, 'секрет'], 'lock: no banner, the feed goes on');
  same([await tryOpen('нет'), await tryOpen('верный')], ['Неверный пароль', 'открыто'], 'lock: only the right password opens');
  const away = (min) => p.evaluate((m) => { const now = Date.now; const hide = (v) => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => v }); document.dispatchEvent(new Event('visibilitychange')); }; hide(true); Date.now = () => now() + m * 60000; hide(false); Date.now = now; return !!document.querySelector('#lock'); }, min);
  same([await away(4), await away(6)], [false, true], 'lock: closes by itself after the time in the background');
  let last = '';
  for (let i = 0; i < 5; i++) last = await tryOpen('нет');
  same([/подождите (30|29) с/.test(last), await p.evaluate(() => document.querySelector('#lock .pbtn').disabled)], [true, true], 'lock: five wrong passwords make it wait');
  await p.reload();
  same(await p.evaluate(() => !!document.querySelector('#lock')), true, 'lock: closed after a new start');
  await p.context().close();

  // «Группы аккаунтов» (hovi/groups.js): what the picked group leaves, its notifications, a new account, the backup
  const grp = (id, name, list, more) => ({ id, name, color: '#3aa0ff', accounts: list, notify: true, quiet: false, quiet_from: '22:00', quiet_to: '08:00', ...more });
  p = await shell({ groups: { list: [grp('g1', 'Работа', ['a1', 'a2', 'нет']), grp('g2', 'Личное', ['a2'], { color: 'red' }), grp('!', 'x', [])], current: 'g9' } });
  same(await p.st((S) => [S.groups.current, S.groups.list.map((g) => [g.id, g.accounts, g.color])]), ['', [['g1', ['a1', 'a2'], '#3aa0ff'], ['g2', [], '#26a69a']]], 'groups: an account in one group only, nothing unknown');
  const tiles = () => p.evaluate(() => [...document.querySelectorAll('#strip .tile[data-id]')].map((x) => x.dataset.id));
  const pickGroup = async (t) => { await p.click('#strip .grp'); await p.click('#sheet .mi >> text="' + t + '"'); await p.waitForTimeout(300); };
  await p.st((S) => { S.groups.list[0].accounts = ['a1']; S.groups.list[1].accounts = ['a2']; });
  await p.say('a1', chats(3)); await p.say('a2', chats(2));
  await p.say('a1', { t: 'notify', title: 'К', body: 'раз', nid: 1 }); await p.say('a2', { t: 'notify', title: 'К', body: 'два', nid: 2 });
  await pickGroup('Личное');
  await p.evaluate(() => window.__hoviShell.show('chats'));
  const inbox = async () => { await p.click('#list [data-tab="feed"]'); const n = await p.locator('#rows .gr').count(); return [n, await p.textContent('#list [data-tab="feed"]')]; };
  same([await tiles(), await p.locator('#rows .gr').count(), await p.textContent('#dock .badge'), await inbox()], [['a2'], 2, '1', [1, 'Входящие · 1']], 'groups: only the accounts of the picked group');
  same(await p.evaluate(() => !!document.querySelector('#strip .grp .badge.dot')), true, 'groups: the button says something waits in the others');
  await p.click('#chips [data-f="clear-feed"]'); await p.click('.hv-dlg [data-v="1"]');
  same(await p.st((S) => S.feed.map((f) => f.account)), ['a1'], 'groups: only what is seen is cleared');
  await p.evaluate(() => window.__hoviShell.show('a1'));
  same([await tiles(), await p.st((S) => S.groups.current)], [['a1', 'a2'], ''], 'groups: opening an account outside the group shows all');
  const told = async (id, body) => { await p.evaluate(() => { document.querySelector('#toast').hidden = true; }); await p.say(id, { t: 'notify', title: 'Т', body, nid: 9 }); return p.evaluate(() => !document.querySelector('#toast').hidden); };
  const was = [await told('a2', 'слышно')];
  await p.st((S) => { S.groups.list[1].notify = false; }); was.push(await told('a2', 'выключены'));
  await p.st((S) => { Object.assign(S.groups.list[1], { notify: true, quiet: true, quiet_from: '00:00', quiet_to: '00:00' }); }); was.push(await told('a2', 'тихо'));
  const at = new Date(), hhmm = (m) => new Date(at.getTime() + m * 60000).toTimeString().slice(0, 5);
  await p.evaluate(([f, t]) => { const S = window.__hoviShell.S; S.quiet = { on: true, from: '00:00', to: '00:00' }; Object.assign(S.groups.list[1], { quiet_from: f, quiet_to: t }); }, [hhmm(120), hhmm(180)]);
  was.push(await told('a2', 'свои часы'));
  await p.st((S) => { S.groups.list[1].quiet = false; }); was.push(await told('a2', 'общие часы'));
  same(was, [true, false, false, true, false], 'groups: notifications off, own quiet hours in place of the common ones');
  await p.st((S) => { S.quiet.on = false; });
  await pickGroup('Личное');
  await p.click('#strip [data-act="add"]'); await p.fill('#ename', 'Новый'); await p.click('#eok'); await p.waitForTimeout(400);
  same([(await tiles()).length, await p.st((S) => [S.groups.current, S.groups.list[1].accounts.length])], [2, ['g2', 2]], 'groups: a new account joins the group on the strip');
  await p.evaluate(() => window.__hoviShell.menu('a2')); await p.click('#sheet >> text="Группа"'); await p.click('#sheet >> text="Без группы"');
  same([(await tiles()).length, await p.st((S) => S.groups.list[1].accounts.includes('a2'))], [1, false], 'groups: an account leaves its group from its menu');
  await p.click('#dock [data-act="settings"]'); await p.click('[data-go="groups"]'); await p.click('#gradd');
  await p.click('.grc:last-child [data-ga="a2"]'); await p.fill('.grc:last-child .grn', 'Склад'); await p.click('.grc:last-child [data-gk="quiet"]');
  same(await p.st((S) => { const g = S.groups.list[2]; return [g.name, g.accounts, g.quiet]; }), ['Склад', ['a2'], true], 'groups: made in the settings');
  if (process.env.SHOTS) { await p.waitForTimeout(400); await p.screenshot({ path: process.env.SHOTS + '/groups.png' }); }
  await p.click('.grc:first-child [data-gdel]'); await p.click('.hv-dlg [data-v="1"]'); await p.waitForTimeout(400);
  same(await p.st((S) => S.groups.list.map((g) => g.name)), ['Личное', 'Склад'], 'groups: a deleted one is gone');
  await p.click('#sheet [data-act="close"]'); await p.waitForTimeout(300);
  await p.click('#dock [data-act="settings"]'); await p.waitForTimeout(300);
  await p.setInputFiles('#bfile', { name: 'b.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ app: 'hovi-space', format: 1, accounts: [{ id: 'из файла!', name: 'С ПК', color: '#e53935' }], groups: { list: [grp('w1', 'Из копии', ['из файла!', 'a1'])] } })) });
  await p.waitForTimeout(500);
  same(await p.st((S) => { const id = S.accounts.find((a) => a.name === 'С ПК').id; return S.groups.list.map((g) => [g.name, g.accounts.map((x) => (x === id ? 'новый' : x))]); }), [['Из копии', ['новый', 'a1']]], 'groups: come from a backup with the accounts of this phone');
  if (process.env.SHOTS) { await p.screenshot({ path: process.env.SHOTS + '/strip.png' }); await p.st((S) => { S.layout = 'list'; }); await p.evaluate(() => window.__hoviShell.show('home')); await p.waitForTimeout(400); await p.screenshot({ path: process.env.SHOTS + '/home.png' }); await p.click('[data-grp="w1"]'); await p.waitForTimeout(300); await p.screenshot({ path: process.env.SHOTS + '/home2.png' }); }
  await p.context().close();

  // big pictures never push the notes out of the storage; a full storage is said aloud
  p = await shell({});
  await p.say('a1', chats(200, { avatar: 'data:image/png;base64,' + 'A'.repeat(50000) }));
  await p.say('a1', { t: 'meta', edit: { chat: 'Клиент 1', note: 'важно' } });
  await p.waitForTimeout(600);
  const saved = () => p.evaluate(() => localStorage.getItem('hovi-shell').includes('важно'));
  same([await saved(), await p.evaluate(() => localStorage.getItem('hovi-shell').length < 1.5e6)], [true, true], 'notes are saved next to 10 MB of chat pictures');
  await p.evaluate(() => { for (let n = 100000; n > 10; n = Math.floor(n / 10)) try { for (let i = 0; ; i++) localStorage.setItem('hovi:a1:p' + n + i, 'x'.repeat(n)); } catch (e) {} });
  await p.say('a1', { t: 'meta', edit: { chat: 'Клиент 2', note: 'я'.repeat(900000).slice(0, 1000) } });
  await p.st((S) => { S.big = 'x'.repeat(900000); });
  await p.say('a1', { t: 'meta', edit: { chat: 'Клиент 3', note: 'ещё' } });
  await p.waitForTimeout(700);
  same(await p.evaluate(() => /заполнена/.test(document.querySelector('#toast').textContent)), true, 'a full storage is reported');
  await p.context().close();
} catch (e) {
  fail.push(String(e));
  console.log(e);
} finally {
  await b.close();
  srv.close();
}
console.log(fail.length ? '\n' + fail.length + ' failed' : '\nall passed');
process.exit(fail.length ? 1 : 0);
