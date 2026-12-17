// Starts the Pages build (web/dist) locally and opens two account frames on the live web.gemspace.com:
// each must get its own storage, and Gem Space's servers must answer through /__gs/.
// Run from web/: node test/run.mjs (needs wrangler and playwright installed).
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');

const PORT = 8799;
const base = `http://localhost:${PORT}`;
const dev = spawn('npx', ['wrangler', 'pages', 'dev', 'dist', '--port', String(PORT), '--compatibility-date', '2026-12-01'],
  { stdio: ['ignore', 'pipe', 'pipe'] });
let log = '';
dev.stdout.on('data', (d) => { log += d; });
dev.stderr.on('data', (d) => { log += d; });

const fail = [];
const check = (ok, what) => { console.log((ok ? 'ok   ' : 'FAIL ') + what); if (!ok) fail.push(what); };

async function ready() {
  for (let i = 0; i < 60; i++) {
    try { const r = await fetch(base + '/hovi/inject.js'); if (r.ok) return; } catch (e) {}
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error('wrangler did not start:\n' + log);
}

try {
  await ready();
  const top = await fetch(base + '/', { redirect: 'manual', headers: { 'sec-fetch-dest': 'document' } });
  check(top.status === 302 && /\/hovi\/$/.test(top.headers.get('location') || ''), 'opened directly, the address leads to the shell');
  const html = await (await fetch(base + '/', { headers: { 'sec-fetch-dest': 'iframe' } })).text();
  check(html.includes('<head><script src="/hovi/inject.js"></script>'), 'Gem Space page starts with inject.js');
  check(!/rel="manifest"/.test(html), "Gem Space's own manifest is removed");
  const sw = await (await fetch(base + '/service-worker.js')).text();
  check(sw.includes('unregister'), "Gem Space's service worker is replaced");

  const b = await chromium.launch();
  const p = await b.newPage();
  const api = [];
  p.on('response', (r) => { if (r.url().includes('/__gs/gemim/')) api.push(r.status() + ' ' + new URL(r.url()).pathname); });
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
  check(frames.length === 2, 'two account frames');
  for (const f of frames) {
    const id = f.name().slice(5);
    const own = await f.evaluate(() => { localStorage.setItem('probe', location.pathname); return [localStorage.getItem('probe'), Object.keys(localStorage)]; });
    check(own[0] !== null, id + ': page storage works');
    check(own[1].every((k) => !k.startsWith('hovi:')), id + ': page sees its keys without the prefix');
  }
  const raw2 = await p.evaluate(() => { const o = []; for (let i = 0; i < localStorage.length; i++) o.push(localStorage.key(i)); return o; });
  check(raw2.includes('hovi:t1:probe') && raw2.includes('hovi:t2:probe'), 'each account writes under its own prefix');
  check(raw.every((k) => /^hovi:[^:]+:/.test(k)), 'no key outside an account prefix: ' + raw.filter((k) => !/^hovi:[^:]+:/.test(k)).join(' '));
  console.log('server answers:', api.slice(0, 8).join(', ') || '(none)');
  check(api.some((a) => a.startsWith('200 ') && a.includes('getConnectionToken')), 'Gem Space answers through /__gs/ (getConnectionToken 200)');
  await p.screenshot({ path: 'test/frames.png' });
  await b.close();
} catch (e) {
  fail.push(String(e));
  console.log(e);
} finally {
  dev.kill();
}
if (fail.length) { console.log('\n' + fail.length + ' failed'); process.exit(1); }
console.log('\nall passed');
process.exit(0);
