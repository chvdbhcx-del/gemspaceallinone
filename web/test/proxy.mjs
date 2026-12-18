// A small SOCKS5 + HTTP CONNECT proxy with a login, for the proxy test in run.mjs. It remembers which hosts it
// opened. When HTTPS_PROXY is set (a sandbox with an outbound proxy), it goes out through that one.
import net from 'node:net';

export function startProxies({ user = 'hovi', pass = 'pa55-word', socksPort = 18080, httpPort = 18081 } = {}) {
  const seen = [];
  const up = process.env.HTTPS_PROXY || process.env.https_proxy || '';
  function out(host, port, cb) {
    if (!up) { const s = net.connect(port, host, () => cb(null, s)); s.on('error', (e) => cb(e)); return; }
    const u = new URL(up);
    const s = net.connect(+u.port || 80, u.hostname, () => {
      let h = `CONNECT ${host}:${port} HTTP/1.1\r\nHost: ${host}:${port}\r\n`;
      if (u.username) h += 'Proxy-Authorization: Basic ' + Buffer.from(decodeURIComponent(u.username) + ':' + decodeURIComponent(u.password)).toString('base64') + '\r\n';
      s.write(h + '\r\n');
      let buf = Buffer.alloc(0);
      const on = (d) => {
        buf = Buffer.concat([buf, d]);
        const i = buf.indexOf('\r\n\r\n'); if (i < 0) return;
        s.off('data', on);
        if (!/^HTTP\/1\.[01] 200/.test(buf.toString())) return cb(new Error('upstream ' + buf.toString().split('\r\n')[0]));
        if (buf.length > i + 4) s.unshift(buf.slice(i + 4));
        cb(null, s);
      };
      s.on('data', on);
    });
    s.on('error', (e) => cb(e));
  }
  const pipe = (a, b) => { a.pipe(b); b.pipe(a); a.on('error', () => b.destroy()); b.on('error', () => a.destroy()); };

  const socks = net.createServer((c) => {
    let buf = Buffer.alloc(0), step = 0;
    c.on('error', () => {});
    const on = (d) => {
      buf = Buffer.concat([buf, d]);
      if (step === 0) { if (buf.length < 2 || buf.length < 2 + buf[1]) return; const m = [...buf.slice(2, 2 + buf[1])]; buf = buf.slice(2 + buf[1]); if (!m.includes(2)) { c.end(Buffer.from([5, 255])); return; } c.write(Buffer.from([5, 2])); step = 1; }
      if (step === 1) { if (buf.length < 2) return; const ul = buf[1]; if (buf.length < 3 + ul) return; const pl = buf[2 + ul]; if (buf.length < 3 + ul + pl) return;
        const ok = buf.slice(2, 2 + ul).toString() === user && buf.slice(3 + ul, 3 + ul + pl).toString() === pass; buf = buf.slice(3 + ul + pl);
        c.write(Buffer.from([1, ok ? 0 : 1])); if (!ok) { c.end(); return; } step = 2; }
      if (step === 2) { if (buf.length < 5) return; const l = buf[4]; if (buf.length < 7 + l) return; const host = buf.slice(5, 5 + l).toString(), port = buf.readUInt16BE(5 + l);
        c.off('data', on); step = 3; seen.push('socks ' + host);
        out(host, port, (e, s) => { if (e) { c.end(Buffer.from([5, 4, 0, 1, 0, 0, 0, 0, 0, 0])); return; } c.write(Buffer.from([5, 0, 0, 1, 0, 0, 0, 0, 0, 0])); pipe(c, s); }); }
    };
    c.on('data', on);
  }).listen(socksPort, '127.0.0.1');

  const http = net.createServer((c) => {
    let buf = Buffer.alloc(0);
    c.on('error', () => {});
    const on = (d) => {
      buf = Buffer.concat([buf, d]);
      const i = buf.indexOf('\r\n\r\n'); if (i < 0) return;
      c.off('data', on);
      const head = buf.slice(0, i).toString();
      const m = /^CONNECT ([^:\s]+):(\d+) /.exec(head);
      const auth = (/\r\nProxy-Authorization: Basic (\S+)/i.exec(head) || [])[1];
      if (!m) { c.end('HTTP/1.1 405 No\r\n\r\n'); return; }
      if (!auth || Buffer.from(auth, 'base64').toString() !== user + ':' + pass) { c.end('HTTP/1.1 407 Login\r\nProxy-Authenticate: Basic\r\n\r\n'); return; }
      seen.push('http ' + m[1]);
      out(m[1], +m[2], (e, s) => { if (e) { c.end('HTTP/1.1 502 No\r\n\r\n'); return; } c.write('HTTP/1.1 200 Connection established\r\n\r\n'); pipe(c, s); });
    };
    c.on('data', on);
  }).listen(httpPort, '127.0.0.1');

  return { seen, socks: `socks5://${user}:${encodeURIComponent(pass)}@127.0.0.1:${socksPort}`, http: `http://${user}:${encodeURIComponent(pass)}@127.0.0.1:${httpPort}`,
    shop: `127.0.0.1:${httpPort}:${user}:${pass}`, bad: `socks5://${user}:wrong@127.0.0.1:${socksPort}`, close() { socks.close(); http.close(); } };
}
