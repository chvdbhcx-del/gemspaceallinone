// Smoke test of the scripts injected into the Gem Space page (desktop/src/inject.js + shared/*.js, in the
// order of INJECT_JS in desktop/src/lib.rs, each in its own try/catch as there) on a minimal fixture page at
// https://web.gemspace.com, with a fake __TAURI_INTERNALS__ recording the commands.
// Checks: acc_chats carries the fixture's chat names, chat avatars are data: URLs or '' (never https), the
// account's own picture is never sent as https, 50 quick mutations cause at most 2 more acc_chats, no page
// error, every command allowed by accounts.json.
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
<div data-test="chat-header"><h6>Ирина Морозова</h6></div><div contenteditable="true" role="textbox"></div></body></html>`;
// 2x2 grey PNG, the avatar of the first row
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAADklEQVR4nGNoAAMGCAUAKg4GARWeQtcAAAAASUVORK5CYII=', 'base64');

const perm = (cmd) => 'allow-' + cmd.replace(/_/g, '-');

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

  const r = await p.evaluate(() => ({ calls: window.__calls.map((x) => x[0]), inject: window.__injectErrors || [] }));
  await browser.close();
  const denied = [...new Set(r.calls)].filter((c) => !ALLOWED.has(perm(c)));
  assert.deepStrictEqual(r.inject, [], 'an injected file threw while loading');
  assert.deepStrictEqual(denied, [], 'commands the accounts capability (desktop/capabilities/accounts.json) would deny');
  assert.deepStrictEqual(errors, [], 'page errors / console errors');
  console.log(`shared.spec: passed, commands used: ${[...new Set(r.calls)].sort().join(', ')}`);
}

main().catch((e) => { console.error('FAIL shared.spec: ' + (e && e.stack || e)); process.exit(1); });
