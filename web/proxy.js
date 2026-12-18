// Hovi Space for iPhone: Gem Space's servers through the user's own proxy (SOCKS5 or HTTP CONNECT, with or
// without a login). A web app on iPhone cannot pick a proxy itself, so the Pages worker opens the connection:
// a TCP socket to the proxy, the proxy's handshake to <host>:443, then TLS to the Gem Space server inside it.
// Plain requests are sent as HTTP/1.1 and read whole; WebSockets are relayed frame by frame.
// The proxy comes from the phone with each request (a cookie the shell sets) and is never stored here.
import { connect } from 'cloudflare:sockets';

const enc = new TextEncoder();
const dec = new TextDecoder();

// "socks5://login:password@host:port", "http://host:port", "host:port" (HTTP), "host:port:login:password":
// the same forms as on Windows (desktop/src/store.rs parse_proxy). Errors never repeat the input.
export function parseProxy(s) {
  s = String(s || '').trim();
  if (!s) return null;
  let scheme = 'http', rest = s;
  const i = s.indexOf('://');
  if (i >= 0) { scheme = s.slice(0, i).toLowerCase(); rest = s.slice(i + 3); }
  if (scheme === 'socks5h') scheme = 'socks5';
  if (scheme !== 'http' && scheme !== 'socks5') throw new Error('Прокси должен быть http:// или socks5://');
  rest = rest.replace(/\/+$/, '');
  let user = '', pass = '', hp = rest;
  const parts = rest.split(':');
  if (!rest.includes('@') && parts.length === 4 && /^\d+$/.test(parts[1])) {
    hp = parts[0] + ':' + parts[1]; user = parts[2]; pass = parts[3];
  } else if (rest.includes('@')) {
    const at = rest.lastIndexOf('@');
    hp = rest.slice(at + 1);
    const cred = rest.slice(0, at), c = cred.indexOf(':');
    try { user = decodeURIComponent(c < 0 ? cred : cred.slice(0, c)); pass = c < 0 ? '' : decodeURIComponent(cred.slice(c + 1)); }
    catch (e) { user = c < 0 ? cred : cred.slice(0, c); pass = c < 0 ? '' : cred.slice(c + 1); }
  }
  const m = /^\[?([A-Za-z0-9.\-:]+?)\]?:(\d{1,5})$/.exec(hp);
  if (!m || +m[2] < 1 || +m[2] > 65535) throw new Error('Укажите прокси как хост:порт, например socks5://1.2.3.4:1080');
  if (user.length > 255 || pass.length > 255) throw new Error('Слишком длинный логин или пароль прокси');
  return { type: scheme, host: m[1], port: +m[2], user, pass };
}

// a reader that keeps what it read past the part it was asked for
class In {
  constructor(r) { this.r = r; this.buf = new Uint8Array(0); }
  async more() {
    const { value, done } = await this.r.read();
    if (done) return false;
    const b = new Uint8Array(this.buf.length + value.length);
    b.set(this.buf); b.set(value, this.buf.length);
    this.buf = b;
    return true;
  }
  async take(n) {
    while (this.buf.length < n) if (!(await this.more())) throw new Error('Прокси закрыл соединение');
    const out = this.buf.slice(0, n);
    this.buf = this.buf.slice(n);
    return out;
  }
  async head() { // up to and including \r\n\r\n
    for (;;) {
      for (let i = 3; i < this.buf.length; i++) {
        if (this.buf[i - 3] === 13 && this.buf[i - 2] === 10 && this.buf[i - 1] === 13 && this.buf[i] === 10) {
          const h = dec.decode(this.buf.slice(0, i + 1));
          this.buf = this.buf.slice(i + 1);
          return h;
        }
      }
      if (this.buf.length > 65536) throw new Error('Слишком длинный ответ');
      if (!(await this.more())) throw new Error('Соединение закрылось');
    }
  }
}

function timeout(p, ms, what) {
  let t;
  return Promise.race([p, new Promise((_, no) => { t = setTimeout(() => no(new Error(what)), ms); })]).finally(() => clearTimeout(t));
}

// a TLS stream to host:443 inside the proxy
export async function tunnel(px, host, port = 443) {
  let sock;
  try {
    sock = connect({ hostname: px.host, port: px.port }, { secureTransport: 'starttls', allowHalfOpen: false });
    await timeout(sock.opened, 10000, 'Прокси не отвечает');
  } catch (e) {
    throw new Error(/не отвечает/.test(e.message) ? e.message : 'Не удалось подключиться к прокси');
  }
  const w = sock.writable.getWriter();
  const r = new In(sock.readable.getReader());
  try {
    await timeout((async () => {
      if (px.type === 'socks5') {
        const auth = !!(px.user || px.pass);
        await w.write(new Uint8Array(auth ? [5, 2, 0, 2] : [5, 1, 0]));
        const g = await r.take(2);
        if (g[0] !== 5) throw new Error('Это не SOCKS5 прокси');
        if (g[1] === 2) {
          const u = enc.encode(px.user), p = enc.encode(px.pass);
          await w.write(new Uint8Array([1, u.length, ...u, p.length, ...p]));
          const a = await r.take(2);
          if (a[1] !== 0) throw new Error('Прокси не принял логин или пароль');
        } else if (g[1] !== 0) throw new Error(auth ? 'Прокси не принимает вход по логину' : 'Прокси требует логин и пароль');
        const h = enc.encode(host);
        await w.write(new Uint8Array([5, 1, 0, 3, h.length, ...h, port >> 8, port & 255]));
        const rep = await r.take(4);
        if (rep[1] !== 0) throw new Error('Прокси не пускает к ' + host + ' (код ' + rep[1] + ')');
        const len = rep[3] === 1 ? 4 : rep[3] === 4 ? 16 : (await r.take(1))[0];
        await r.take(len + 2);
      } else {
        let q = 'CONNECT ' + host + ':' + port + ' HTTP/1.1\r\nHost: ' + host + ':' + port + '\r\n';
        if (px.user || px.pass) q += 'Proxy-Authorization: Basic ' + btoa(String.fromCharCode(...enc.encode(px.user + ':' + px.pass))) + '\r\n';
        await w.write(enc.encode(q + '\r\n'));
        const head = await r.head();
        const st = +(/^HTTP\/1\.[01] (\d{3})/.exec(head) || [])[1];
        if (st === 407) throw new Error('Прокси не принял логин или пароль');
        if (!st) throw new Error('Это не HTTP прокси');
        if (st !== 200) throw new Error('Прокси не пускает к ' + host + ' (' + st + ')');
      }
    })(), 15000, 'Прокси не ответил вовремя');
  } catch (e) {
    try { sock.close(); } catch (x) {}
    throw e;
  }
  w.releaseLock();
  r.r.releaseLock();
  return sock.startTls({ expectedServerHostname: host });
}

const HOP = new Set(['connection', 'keep-alive', 'proxy-connection', 'transfer-encoding', 'upgrade', 'te', 'trailer', 'host',
  'content-length', 'accept-encoding']);

function chunked(b) {
  const parts = [];
  let i = 0, total = 0;
  for (;;) {
    let j = i;
    while (j + 1 < b.length && !(b[j] === 13 && b[j + 1] === 10)) j++;
    if (j + 1 >= b.length) break;
    const n = parseInt(dec.decode(b.slice(i, j)).split(';')[0].trim(), 16);
    if (!(n > 0)) break;
    parts.push(b.slice(j + 2, j + 2 + n)); total += n;
    i = j + 2 + n + 2;
  }
  const out = new Uint8Array(total);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

// one HTTP request through the proxy, read whole (Gem Space's API answers are small)
export async function fetchVia(px, url, method, headers, body) {
  const u = new URL(url);
  const tls = await tunnel(px, u.hostname, 443);
  const w = tls.writable.getWriter();
  const r = new In(tls.readable.getReader());
  try {
    const data = body ? new Uint8Array(await new Response(body).arrayBuffer()) : null;
    let q = method + ' ' + u.pathname + u.search + ' HTTP/1.1\r\nHost: ' + u.host + '\r\nConnection: close\r\nAccept-Encoding: identity\r\n';
    for (const [k, v] of headers) if (!HOP.has(k.toLowerCase())) q += k + ': ' + String(v).replace(/[\r\n]/g, ' ') + '\r\n';
    if (data || (method !== 'GET' && method !== 'HEAD')) q += 'Content-Length: ' + (data ? data.length : 0) + '\r\n';
    await w.write(enc.encode(q + '\r\n'));
    if (data && data.length) await w.write(data);
    const head = await timeout(r.head(), 30000, 'Gem Space не ответил через прокси');
    const lines = head.split('\r\n');
    const status = +(/^HTTP\/1\.[01] (\d{3})/.exec(lines[0]) || [])[1];
    if (!status) throw new Error('Непонятный ответ сервера');
    const h = new Headers();
    let isChunked = false, len = -1;
    for (const l of lines.slice(1)) {
      const c = l.indexOf(':'); if (c <= 0) continue;
      const k = l.slice(0, c).trim(), v = l.slice(c + 1).trim(), lk = k.toLowerCase();
      if (lk === 'transfer-encoding') { isChunked = /chunked/i.test(v); continue; }
      if (lk === 'content-length') { len = +v; continue; }
      if (lk === 'connection' || lk === 'keep-alive') continue;
      h.append(k, v);
    }
    let out = null;
    if (method !== 'HEAD' && status !== 204 && status !== 304) {
      await timeout((async () => {
        while (len < 0 || r.buf.length < len) if (!(await r.more())) break;
      })(), 60000, 'Ответ через прокси идёт слишком долго');
      out = isChunked ? chunked(r.buf) : len >= 0 ? r.buf.slice(0, len) : r.buf;
    }
    return new Response(out, { status: status < 200 ? 502 : status, headers: h });
  } finally {
    try { tls.close(); } catch (e) {}
  }
}

function frame(op, payload) {
  const n = payload.length;
  const head = n < 126 ? 2 : n < 65536 ? 4 : 10;
  const f = new Uint8Array(head + 4 + n);
  f[0] = 0x80 | op;
  if (n < 126) f[1] = 0x80 | n;
  else if (n < 65536) { f[1] = 0x80 | 126; f[2] = n >> 8; f[3] = n & 255; }
  else { f[1] = 0x80 | 127; const dv = new DataView(f.buffer); dv.setUint32(2, Math.floor(n / 2 ** 32)); dv.setUint32(6, n >>> 0); }
  const mask = crypto.getRandomValues(new Uint8Array(4));
  f.set(mask, head);
  for (let i = 0; i < n; i++) f[head + 4 + i] = payload[i] ^ mask[i & 3];
  return f;
}

// a WebSocket to Gem Space through the proxy: the phone's socket ends here, the server's in the tunnel
export async function websocketVia(px, url, headers) {
  const u = new URL(url);
  const tls = await tunnel(px, u.hostname, 443);
  const w = tls.writable.getWriter();
  const r = new In(tls.readable.getReader());
  const key = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16))));
  let q = 'GET ' + u.pathname + u.search + ' HTTP/1.1\r\nHost: ' + u.host + '\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n' +
    'Sec-WebSocket-Key: ' + key + '\r\nSec-WebSocket-Version: 13\r\n';
  for (const k of ['origin', 'user-agent', 'sec-websocket-protocol', 'accept-language', 'pragma', 'cache-control']) {
    const v = headers.get(k); if (v) q += k + ': ' + v.replace(/[\r\n]/g, ' ') + '\r\n';
  }
  await w.write(enc.encode(q + '\r\n'));
  const head = await timeout(r.head(), 20000, 'Gem Space не ответил через прокси');
  const status = +(/^HTTP\/1\.[01] (\d{3})/.exec(head) || [])[1];
  if (status !== 101) {
    try { tls.close(); } catch (e) {}
    return new Response('upstream ' + status, { status: status >= 200 ? status : 502 });
  }
  const proto = (/\r\nsec-websocket-protocol:\s*([^\r\n]+)/i.exec(head) || [])[1];
  const [client, server] = Object.values(new WebSocketPair());
  server.accept();
  let chain = Promise.resolve(), closed = false;
  const send = (op, data) => { chain = chain.then(() => w.write(frame(op, data))).catch(() => end(1011)); return chain; };
  const end = (code, reason) => {
    if (closed) return; closed = true;
    try { server.close(code === 1005 || code === 1006 || !code ? 1000 : code, reason || ''); } catch (e) {}
    chain.then(() => { try { tls.close(); } catch (e) {} });
  };
  server.addEventListener('message', (e) => send(typeof e.data === 'string' ? 1 : 2, typeof e.data === 'string' ? enc.encode(e.data) : new Uint8Array(e.data)));
  server.addEventListener('close', (e) => { if (!closed) { const c = e.code && e.code !== 1005 && e.code !== 1006 ? e.code : 1000; send(8, new Uint8Array([c >> 8, c & 255])); end(c); } });
  server.addEventListener('error', () => end(1011));
  (async () => {
    let parts = [], op0 = 0;
    try {
      for (;;) {
        const h = await r.take(2);
        const fin = h[0] & 0x80, op = h[0] & 15, masked = h[1] & 0x80;
        let n = h[1] & 127;
        if (n === 126) { const e = await r.take(2); n = (e[0] << 8) | e[1]; }
        else if (n === 127) { const e = await r.take(8); const dv = new DataView(e.buffer); n = dv.getUint32(0) * 2 ** 32 + dv.getUint32(4); }
        if (n > 16 * 1024 * 1024) throw new Error('frame too big');
        const mask = masked ? await r.take(4) : null;
        const p = await r.take(n);
        if (mask) for (let i = 0; i < n; i++) p[i] ^= mask[i & 3];
        if (op === 9) { send(10, p); continue; }
        if (op === 10) continue;
        if (op === 8) { const c = p.length >= 2 ? (p[0] << 8) | p[1] : 1000; send(8, p.slice(0, 2)); end(c, dec.decode(p.slice(2))); return; }
        if (op !== 0) { op0 = op; parts = []; }
        parts.push(p);
        if (!fin) continue;
        const all = parts.length === 1 ? parts[0] : (() => { const t = new Uint8Array(parts.reduce((a, x) => a + x.length, 0)); let o = 0; for (const x of parts) { t.set(x, o); o += x.length; } return t; })();
        parts = [];
        if (op0 === 1) server.send(dec.decode(all)); else server.send(all);
      }
    } catch (e) { end(1006); }
  })();
  const rh = new Headers();
  if (proto) rh.set('sec-websocket-protocol', proto.trim());
  return new Response(null, { status: 101, webSocket: client, headers: rh });
}

// the shell's «Проверить»: can the proxy reach both the page's server and the signed-in page's server
export async function checkProxy(text) {
  let px;
  try { px = parseProxy(text); } catch (e) { return { ok: false, error: e.message }; }
  if (!px) return { ok: false, error: 'Укажите прокси' };
  const t0 = Date.now();
  for (const host of ['web.gemspace.com', 'gemim.gemspace.com']) {
    try {
      const r = await fetchVia(px, 'https://' + host + '/', 'GET', new Headers({ 'user-agent': 'Mozilla/5.0' }), null);
      if (r.status >= 500 && host === 'web.gemspace.com') return { ok: false, error: 'Gem Space ответил ошибкой ' + r.status };
    } catch (e) {
      return { ok: false, error: (host === 'gemim.gemspace.com' ? 'Прокси открывает сайт, но не сервер сообщений Gem Space: ' : '') + e.message };
    }
  }
  return { ok: true, ms: Date.now() - t0 };
}
