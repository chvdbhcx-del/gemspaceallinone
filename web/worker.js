// Hivo Space for iPhone: Cloudflare Pages worker (deployed as _worker.js).
// /hovi/*            the Hivo Space shell (static files of web/hovi, the home-screen web app)
// /__gs/<sub>/<path> https://<sub>.gemspace.com/<path>: Gem Space's servers (REST, WebSocket) on this origin,
//                    so the page needs no CORS from them; they see Origin web.gemspace.com, as in a browser.
//                    /__gs/<sub>@<account>/... is the same for one account: through its proxy when it has one
//                    (cookie hovi_px_<account>, or hovi_px for all accounts; "-" = none), see proxy.js
// /__px/check        POST a proxy, answers whether it reaches Gem Space
// anything else      web.gemspace.com, unmodified, plus one <script> (hovi/inject.js) at the top of its HTML
//                    that gives each account frame its own storage and talks to the shell
// Nothing is stored here: the worker only passes requests on.
import { parseProxy, fetchVia, websocketVia, checkProxy } from './proxy.js';

const UP = 'https://web.gemspace.com';
const SUB = /^[a-z0-9-]{1,40}$/;

// Gem Space's service worker would take over this whole origin (shell included) and cache its own copy:
// replaced by one that removes itself.
const NO_SW = "self.addEventListener('install',()=>self.skipWaiting());" +
  "self.addEventListener('activate',e=>e.waitUntil(self.registration.unregister()));";

function upstreamHeaders(req) {
  const h = new Headers(req.headers);
  for (const k of ['host', 'cf-connecting-ip', 'cf-ipcountry', 'cf-ray', 'cf-visitor', 'x-forwarded-for',
    'x-forwarded-proto', 'x-real-ip', 'cookie']) h.delete(k);
  if (h.has('origin')) h.set('origin', UP);
  if (h.has('referer')) h.set('referer', UP + '/');
  return h;
}

function cookie(req, name) {
  const m = new RegExp('(?:^|;\\s*)' + name + '=([^;]*)').exec(req.headers.get('cookie') || '');
  if (!m) return '';
  try { return decodeURIComponent(m[1]); } catch (e) { return ''; }
}
// the account's proxy: its own, else the one for all accounts; "-" means none
function proxyFor(req, account) {
  let s = account ? cookie(req, 'hovi_px_' + account) : '';
  if (!s) s = cookie(req, 'hovi_px');
  if (!s || s === '-') return null;
  try { return parseProxy(s); } catch (e) { return null; }
}

async function pass(req, target, px) {
  if (px) {
    try {
      if ((req.headers.get('upgrade') || '').toLowerCase() === 'websocket') return await websocketVia(px, target, upstreamHeaders(req));
      const r = await fetchVia(px, target, req.method, upstreamHeaders(req), req.method !== 'GET' && req.method !== 'HEAD' ? req.body : null);
      const out = new Response(r.body, r);
      out.headers.delete('set-cookie');
      out.headers.delete('access-control-allow-origin');
      out.headers.set('x-hovi-proxy', '1');
      return out;
    } catch (e) {
      return new Response('proxy: ' + e.message, { status: 502, headers: { 'x-hovi-proxy': 'error', 'content-type': 'text/plain; charset=utf-8' } });
    }
  }
  const init = { method: req.method, headers: upstreamHeaders(req), redirect: 'manual' };
  if (req.method !== 'GET' && req.method !== 'HEAD') init.body = req.body;
  const r = await fetch(target, init);
  if (r.status === 101) return r; // WebSocket: Cloudflare joins both ends
  const out = new Response(r.body, r);
  out.headers.delete('set-cookie');
  out.headers.delete('access-control-allow-origin');
  const loc = out.headers.get('location');
  if (loc) out.headers.set('location', loc.replace(/^https:\/\/web\.gemspace\.com/, ''));
  return out;
}

class Head {
  element(el) {
    el.prepend('<script src="/hovi/inject.js"></script>', { html: true });
  }
}

export async function handle(req, env) {
  const url = new URL(req.url);
  const p = url.pathname;
  if (p === '/hovi' ) return Response.redirect(url.origin + '/hovi/', 302);
  if (p.startsWith('/hovi/')) {
    const r = await env.ASSETS.fetch(req);
    const out = new Response(r.body, r);
    out.headers.set('cache-control', 'no-cache');
    return out;
  }
  if (p.startsWith('/__gs/')) {
    const m = /^\/__gs\/([^/@]+)(?:@([A-Za-z0-9_-]{1,40}))?(\/.*)?$/.exec(p);
    if (!m || !SUB.test(m[1])) return new Response('bad host', { status: 400 });
    return pass(req, 'https://' + m[1] + '.gemspace.com' + (m[3] || '/') + url.search, proxyFor(req, m[2]));
  }
  if (p === '/__px/check' && req.method === 'POST') {
    let text = '';
    try { text = String((await req.json()).proxy || ''); } catch (e) {}
    return Response.json(await checkProxy(text), { headers: { 'cache-control': 'no-store' } });
  }
  if (p === '/service-worker.js') {
    return new Response(NO_SW, { headers: { 'content-type': 'text/javascript', 'cache-control': 'no-store' } });
  }
  // opened directly (not inside the shell): the shell
  if (req.headers.get('sec-fetch-dest') === 'document' && req.method === 'GET') {
    return Response.redirect(url.origin + '/hovi/', 302);
  }
  const r = await pass(req, UP + p + url.search);
  const type = r.headers.get('content-type') || '';
  if (!type.includes('text/html')) return r;
  const out = new HTMLRewriter().on('head', new Head()).on('link[rel="manifest"]', { element: (e) => e.remove() }).transform(r);
  const res = new Response(out.body, out);
  res.headers.set('cache-control', 'no-store');
  res.headers.delete('content-length');
  return res;
}

export default { fetch: handle };
