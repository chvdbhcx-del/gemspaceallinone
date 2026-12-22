// Starts the Pages build (web/dist) locally and opens two account frames on the live web.gemspace.com:
// each must get its own storage, and Gem Space's servers must answer through /__gs/.
// Run from web/: node test/run.mjs (needs wrangler and playwright installed).
// Two kinds of checks: check() is about our own code and fails the run; live() also depends on Gem Space's servers
// and only warns, so a bad hour of theirs does not hold back a release of ours. When web.gemspace.com itself does
// not answer the runner, the checks that need its page warn too (pageCheck).
import { spawn } from 'node:child_process';
import { startProxies } from './proxy.mjs';
import http from 'node:http';
import { createRequire } from 'node:module';
const { chromium, webkit, devices } = createRequire(import.meta.url)('playwright');

const PORT = 8799;
const base = `http://localhost:${PORT}`;
const dev = spawn('npx', ['wrangler', 'pages', 'dev', 'dist', '--port', String(PORT), '--compatibility-date', '2026-12-01'],
  { stdio: ['ignore', 'pipe', 'pipe'] });
let log = '';
dev.stdout.on('data', (d) => { log += d; });
dev.stderr.on('data', (d) => { log += d; });

const fail = [];
const check = (ok, what) => { console.log((ok ? 'ok   ' : 'FAIL ') + what); if (!ok) fail.push(what); };
const warned = [];
const live = (ok, what) => { console.log((ok ? 'ok   ' : 'WARN ') + what); if (!ok) { warned.push(what); console.log('::warning title=Gem Space (live)::' + what); } };
let pageUp = true;
const pageCheck = (ok, what) => (pageUp ? check : live)(ok, what);

async function ready() {
  for (let i = 0; i < 60; i++) {
    try { const r = await fetch(base + '/hovi/inject.js'); if (r.ok) return; } catch (e) {}
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error('wrangler did not start:\n' + log);
}

try {
  await ready();
  // the same page straight from Gem Space: is a missing page ours or theirs?
  const direct0 = await fetch('https://web.gemspace.com/').then(async (r) => r.status === 200 && /<head/i.test(await r.text()), () => false);
  pageUp = direct0;
  live(direct0, 'web.gemspace.com answers this machine directly');
  const top = await fetch(base + '/', { redirect: 'manual', headers: { 'sec-fetch-dest': 'document' } });
  check(top.status === 302 && /\/hovi\/$/.test(top.headers.get('location') || ''), 'opened directly, the address leads to the shell');
  const html = await (await fetch(base + '/', { headers: { 'sec-fetch-dest': 'iframe' } })).text();
  pageCheck(html.includes('<head><script src="/hovi/inject.js"></script>'), 'Gem Space page starts with inject.js');
  check(!/rel="manifest"/.test(html), "Gem Space's own manifest is removed");
  const sw = await (await fetch(base + '/service-worker.js')).text();
  check(sw.includes('unregister'), "Gem Space's service worker is replaced");

  const b = await chromium.launch();
  const p = await b.newPage();
  const api = [];
  p.on('response', (r) => { if (r.url().includes('/__gs/gemim')) api.push(r.status() + ' ' + new URL(r.url()).pathname); });
  await p.goto(base + '/hovi/');
  await p.evaluate(() => {
    document.body.innerHTML = '<iframe name="hovi:t1" src="/" style="width:400px;height:700px"></iframe>' +
      '<iframe name="hovi:t2" src="/" style="width:400px;height:700px"></iframe>';
  });
  await p.waitForTimeout(15000);
  const raw = await p.evaluate(() => {
    const out = [];
    for (let i = 0; i < localStorage.length; i++) out.push(localStorage.key(i));
    return out;
  });
  const frames = p.frames().filter((f) => f.name().startsWith('hovi:t'));
  pageCheck(frames.length === 2, 'two account frames');
  for (const f of frames) {
    const id = f.name().slice(5);
    const own = await f.evaluate(() => { localStorage.setItem('probe', location.pathname); return [localStorage.getItem('probe'), Object.keys(localStorage)]; });
    pageCheck(own[0] !== null, id + ': page storage works');
    pageCheck(own[1].every((k) => !k.startsWith('hovi:')), id + ': page sees its keys without the prefix');
  }
  const raw2 = await p.evaluate(() => { const o = []; for (let i = 0; i < localStorage.length; i++) o.push(localStorage.key(i)); return o; });
  pageCheck(raw2.includes('hovi:t1:probe') && raw2.includes('hovi:t2:probe'), 'each account writes under its own prefix');
  pageCheck(raw.every((k) => /^hovi:[^:]+:/.test(k)), 'no key outside an account prefix: ' + raw.filter((k) => !/^hovi:[^:]+:/.test(k)).join(' '));
  console.log('server answers:', api.slice(0, 8).join(', ') || '(none)');
  live(api.some((a) => a.startsWith('200 ') && a.includes('getConnectionToken')), 'Gem Space answers through /__gs/ (getConnectionToken 200)');
  await p.screenshot({ path: 'test/frames.png' });

  // proxies: the worker reaches Gem Space through the user's SOCKS5 / HTTP proxy with a login
  const px = startProxies();
  const chk = (proxy) => fetch(base + '/__px/check', { method: 'POST', body: JSON.stringify({ proxy }) }).then((r) => r.json());
  const c1 = await chk(px.socks);
  live(c1.ok, 'check: SOCKS5 proxy with login reaches Gem Space ' + (c1.error || ''));
  const c2 = await chk(px.shop);
  live(c2.ok, 'check: HTTP proxy in host:port:login:password form ' + (c2.error || ''));
  const c3 = await chk(px.bad);
  check(!c3.ok && /логин|пароль/.test(c3.error || ''), 'check: a wrong password is reported: ' + (c3.error || ''));
  check(!JSON.stringify(c3).includes('wrong'), 'check: the answer does not repeat the password');
  const p2 = await b.newPage();
  const api2 = [];
  p2.on('response', (r) => { if (r.url().includes('/__gs/gemim@')) api2.push(r.status() + ' ' + r.headers()['x-hovi-proxy'] + ' ' + new URL(r.url()).pathname); });
  await p2.goto(base + '/hovi/');
  await p2.evaluate(([a, h]) => {
    document.cookie = 'hovi_px_t3=' + encodeURIComponent(a) + '; path=/; SameSite=Strict';
    document.cookie = 'hovi_px=' + encodeURIComponent(h) + '; path=/; SameSite=Strict';
    document.cookie = 'hovi_px_t5=-; path=/; SameSite=Strict';
    document.body.innerHTML = ['t3', 't4', 't5'].map((t) => '<iframe name="hovi:' + t + '" src="/" style="width:300px;height:500px"></iframe>').join('');
  }, [px.socks, px.http]);
  await p2.waitForTimeout(15000);
  console.log('through proxies:', api2.slice(0, 9).join(', '), '| proxy saw:', px.seen.join(', '));
  live(api2.some((a) => /^200 1 \/__gs\/gemim@t3\//.test(a) && a.includes('getConnectionToken')), 'account proxy (SOCKS5): getConnectionToken 200 through it');
  live(api2.some((a) => /^200 1 \/__gs\/gemim@t4\//.test(a)), 'proxy for all accounts (HTTP): 200 through it');
  live(api2.some((a) => /^200 undefined \/__gs\/gemim@t5\//.test(a)), 'account set to «без прокси» goes direct');
  const ws = await p2.evaluate((u) => new Promise((ok) => {
    const s = new WebSocket(u);
    const t = setTimeout(() => ok('timeout'), 15000);
    s.onopen = () => { clearTimeout(t); s.close(); ok('open'); };
    s.onerror = () => {};
    s.onclose = (e) => { clearTimeout(t); ok('close ' + e.code); };
  }), base.replace('http', 'ws') + '/__gs/dotgem@t3/websocket/v3/subscribe');
  console.log('websocket through the proxy:', ws);
  // the handshake's answer, direct and through the proxy, must be the same
  const hs = (acc, cookie) => new Promise((ok) => {
    const rq = http.request(base + '/__gs/dotgem@' + acc + '/websocket/v3/subscribe', { headers: { Upgrade: 'websocket', Connection: 'Upgrade', 'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==', 'Sec-WebSocket-Version': '13', Origin: base, Cookie: cookie } });
    rq.on('upgrade', (res, sock) => { sock.destroy(); ok(String(res.statusCode)); });
    rq.on('response', (res) => { ok(res.statusCode + ' ' + (res.headers['x-hovi-proxy'] || '')); res.resume(); });
    rq.on('error', (e) => ok('error ' + e.message));
    rq.setTimeout(20000, () => { rq.destroy(); ok('timeout'); });
    rq.end();
  });
  const direct = await hs('t9', ''), via = await hs('t3', 'hovi_px_t3=' + encodeURIComponent(px.socks));
  console.log('websocket handshake: direct', direct, '| through the proxy', via);
  live(px.seen.some((x) => x === 'socks dotgem.gemspace.com') && ws !== 'timeout', 'WebSocket goes through the account proxy');
  live(direct.split(' ')[0] === via.split(' ')[0], 'WebSocket handshake through the proxy answers like the direct one');
  px.close();
  // Telegram sign-in: the page shows the bot link once Gem Space's client config came through (a POST with a
  // body: Safari used to lose it). Checked in Chromium and in WebKit as on iPhone.
  const tgLink = async (type, opts) => {
    const br = await type.launch();
    try {
      const pg = await (await br.newContext(opts)).newPage();
      const seen = [];
      pg.on('request', (rq) => { if (/getClientConfig/.test(rq.url())) seen.push('sent ' + rq.method() + ' body ' + (rq.postData() || '').length); });
      pg.on('requestfailed', (rq) => { if (/getClientConfig/.test(rq.url())) seen.push('failed ' + ((rq.failure() || {}).errorText || '')); });
      pg.on('response', async (r) => { if (/getClientConfig/.test(r.url())) seen.push(r.status() + ' ' + (await r.text().catch(() => '')).replace(/\s+/g, ' ').slice(0, 160)); });
      await pg.goto(base + '/hovi/');
      await pg.evaluate(() => { document.body.innerHTML = '<iframe name="hovi:tg" src="/" style="width:390px;height:700px"></iframe>'; });
      const f = await (async () => { for (let i = 0; i < 40; i++) { const x = pg.frames().find((y) => y.name() === 'hovi:tg'); if (x) return x; await pg.waitForTimeout(250); } })();
      // the sign-in page first (QR), then its Telegram option, as a person would open it
      await f.waitForSelector('canvas, svg', { timeout: 30000 }).catch(() => {});
      await pg.waitForTimeout(3000);
      await f.evaluate(() => { history.pushState({}, '', '/login/telegram'); dispatchEvent(new PopStateEvent('popstate', { state: {} })); });
      const res = await f.waitForSelector('a[href*="t.me/"]', { timeout: 30000 }).then(() => 'link', () => 'no link');
      if (res !== 'link') console.log('  ' + type.name() + ' frame at', await f.evaluate(() => location.pathname + ' | ' + document.body.innerText.replace(/\s+/g, ' ').slice(0, 200)).catch((e) => String(e)));
      console.log('  ' + type.name() + ' getClientConfig:', seen.join(' || ') || '(none)');
      return res;
    } finally { await br.close(); }
  };
  // Gem Space sometimes leaves one answer hanging: a second browser decides
  const tgTwice = async (type, opts) => { const r = await tgLink(type, opts); return r === 'link' ? r : tgLink(type, opts); };
  live(await tgTwice(chromium, {}) === 'link', 'Telegram sign-in link appears (Chromium)');
  if (process.env.HOVI_WEBKIT) live(await tgTwice(webkit, devices['iPhone 14']) === 'link', 'Telegram sign-in link appears (WebKit, iPhone)');
  await b.close();
} catch (e) {
  fail.push(String(e));
  console.log(e);
} finally {
  dev.kill();
}
if (fail.length) { console.log('\n' + fail.length + ' failed'); process.exit(1); }
console.log(warned.length ? '\nour checks passed, ' + warned.length + ' live ones did not' : '\nall passed');
process.exit(0);
