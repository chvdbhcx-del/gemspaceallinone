// Hivo Space for iPhone: runs first in every account frame, before the Gem Space page (the worker puts it at
// the top of the page's HTML). All accounts live on one web address, so here each one gets its own storage:
// localStorage keys and IndexedDB names carry the account's prefix, as if each account had its own browser.
// The page's requests to *.gemspace.com go through this address (/__gs/<sub>/...), so they need no CORS.
// The account comes from the frame's name, "hovi:<id>", which the shell sets and which survives the page's
// own reloads and navigations.
(function () {
  if (window.__hoviWeb) return;
  window.__hoviWeb = true;
  if (window.top === window) { location.replace('/hovi/'); return; }
  var m = /^hovi:([A-Za-z0-9_-]{1,40})$/.exec(window.name || '');
  var acc = m ? m[1] : 'default';
  var P = 'hovi:' + acc + ':';
  window.__hoviAccount = acc;

  // ---- localStorage per account ----
  try {
    var real = window.localStorage;
    var SP = Storage.prototype;
    var g = SP.getItem, s = SP.setItem, r = SP.removeItem, k = SP.key, c = SP.clear;
    var lenDesc = Object.getOwnPropertyDescriptor(SP, 'length');
    var own = function () {
      var out = [];
      var n = lenDesc.get.call(real);
      for (var i = 0; i < n; i++) { var x = k.call(real, i); if (x && x.indexOf(P) === 0) out.push(x); }
      return out;
    };
    SP.getItem = function (key) { return this === real ? g.call(real, P + key) : g.apply(this, arguments); };
    SP.setItem = function (key, v) { return this === real ? s.call(real, P + key, v) : s.apply(this, arguments); };
    SP.removeItem = function (key) { return this === real ? r.call(real, P + key) : r.apply(this, arguments); };
    SP.key = function (i) {
      if (this !== real) return k.apply(this, arguments);
      var x = own()[i];
      return x === undefined ? null : x.slice(P.length);
    };
    SP.clear = function () {
      if (this !== real) return c.apply(this, arguments);
      own().forEach(function (x) { r.call(real, x); });
    };
    Object.defineProperty(SP, 'length', {
      configurable: true,
      get: function () { return this === real ? own().length : lenDesc.get.call(this); },
    });
    // localStorage.foo / localStorage['foo'] property access
    var proxy = new Proxy(real, {
      get: function (t, key) {
        if (typeof key === 'symbol' || key in SP) { var v = Reflect.get(t, key, t); return typeof v === 'function' ? v.bind(t) : v; }
        return SP.getItem.call(t, key);
      },
      set: function (t, key, v) { SP.setItem.call(t, key, String(v)); return true; },
      deleteProperty: function (t, key) { SP.removeItem.call(t, key); return true; },
      has: function (t, key) { return key in SP || SP.getItem.call(t, key) !== null; },
      ownKeys: function () { return own().map(function (x) { return x.slice(P.length); }); },
      getOwnPropertyDescriptor: function (t, key) {
        var v = SP.getItem.call(t, key);
        return v === null ? undefined : { value: v, writable: true, enumerable: true, configurable: true };
      },
    });
    Object.defineProperty(window, 'localStorage', { configurable: true, get: function () { return proxy; } });
  } catch (e) {}

  // ---- IndexedDB per account ----
  try {
    var IF = IDBFactory.prototype, op = IF.open, del = IF.deleteDatabase, dbs = IF.databases;
    IF.open = function (name) { var a = Array.prototype.slice.call(arguments); a[0] = P + name; return op.apply(this, a); };
    IF.deleteDatabase = function (name) { return del.call(this, P + name); };
    if (dbs) IF.databases = function () {
      return dbs.call(this).then(function (l) {
        return l.filter(function (d) { return d.name.indexOf(P) === 0; }).map(function (d) { return { name: d.name.slice(P.length), version: d.version }; });
      });
    };
  } catch (e) {}

  // ---- sign-in report (Settings, «Отчёт о входе»), as on Windows: until the account is signed in, which
  // requests the page makes and how they end. Addresses without query (it may carry tokens), statuses, the
  // code/error fields of an error answer; no headers, no bodies, long numbers masked, nothing after sign-in.
  var diagOn = true, diagBuf = [], t0 = Date.now();
  try { diagOn = localStorage.getItem('hovi-signed-in') !== '1'; } catch (e) {}
  function bare(u) { try { var x = new URL(String(u), location.href); return x.origin.replace(location.origin, '') + x.pathname; } catch (e) { return String(u).split('?')[0].slice(0, 200); } }
  function scrub(t) { return String(t).replace(/(\b[a-z][a-z0-9+.-]*:\/\/[^\s?#"'<>]*)[?#][^\s"'<>]*/gi, '$1').replace(/\d{6,}/g, '…'); }
  function why(body) {
    var j; try { j = JSON.parse(body); } catch (e) { return ''; }
    if (!j || typeof j !== 'object') return '';
    var out = [];
    ['code', 'error'].forEach(function (k) { var v = j[k]; if (v && typeof v === 'object') v = v.code; if (typeof v === 'string' || typeof v === 'number') out.push(k + ' ' + String(v).slice(0, 80)); });
    return out.join(', ');
  }
  function log(line) {
    if (!diagOn) return;
    diagBuf.push('+' + ((Date.now() - t0) / 1000).toFixed(1) + 's ' + scrub(line).slice(0, 400));
    if (diagBuf.length > 300) diagBuf.shift();
  }
  setInterval(function () {
    if (!diagBuf.length) return;
    try { var h = window.parent.__hoviHost; if (h) h.bridge(acc, { t: 'log', lines: diagBuf.splice(0) }); } catch (e) {}
  }, 2000);
  log('start ' + bare(location.href) + ' | ' + navigator.userAgent + ' | lang ' + navigator.language + ' | tz ' + (function () { try { return Intl.DateTimeFormat().resolvedOptions().timeZone; } catch (e) { return ''; } })() +
    ' | standalone ' + (window.parent.navigator && window.parent.navigator.standalone) + ' | cookies ' + navigator.cookieEnabled);
  window.addEventListener('error', function (e) { log('error ' + (e.message || '') + ' ' + bare(e.filename || '') + ':' + (e.lineno || '')); });
  window.addEventListener('unhandledrejection', function (e) { var r = e.reason; log('rejection ' + (r && (r.message || r.name) || String(r)).slice(0, 200)); });
  (function () {
    var ps = history.pushState, rs = history.replaceState;
    history.pushState = function (a, b, u) { if (u) log('page ' + bare(u)); return ps.apply(this, arguments); };
    history.replaceState = function (a, b, u) { if (u) log('page ' + bare(u) + ' (replace)'); return rs.apply(this, arguments); };
    window.addEventListener('pagehide', function () { log('page unload ' + bare(location.href)); try { var h = window.parent.__hoviHost; if (h && diagBuf.length) h.bridge(acc, { t: 'log', lines: diagBuf.splice(0) }); } catch (e) {} });
  })();

  // ---- Gem Space servers through this address ----
  function rw(u) {
    try {
      var x = new URL(String(u), location.href);
      var h = /^([a-z0-9-]+)\.gemspace\.com$/.exec(x.hostname);
      if (!h) return u;
      if (h[1] === 'web') return location.origin + x.pathname + x.search + x.hash;
      var base = (x.protocol === 'wss:' || x.protocol === 'ws:') ? location.origin.replace(/^http/, 'ws') : location.origin;
      return base + '/__gs/' + h[1] + (acc !== 'default' ? '@' + acc : '') + x.pathname + x.search + x.hash;
    } catch (e) { return u; }
  }
  window.__hoviRewrite = rw;
  var of = window.fetch, lastPx = '';
  // Gem Space's REST client passes a Request object. Safari loses the body of a Request copied with
  // new Request(url, request) (getClientConfig came empty, so the Telegram sign-in link never showed):
  // the body is read first and sent again with the new address.
  function moved(req, n, init) {
    var o = { method: req.method, headers: req.headers, credentials: req.credentials, cache: req.cache, redirect: req.redirect, signal: req.signal };
    if (init) for (var k in init) o[k] = init[k];
    if (o.body !== undefined || req.method === 'GET' || req.method === 'HEAD') return Promise.resolve(of.call(window, n, o));
    return req.clone().arrayBuffer().then(function (b) { if (b.byteLength) o.body = b; return of.call(window, n, o); });
  }
  window.fetch = function (input, init) {
    var p;
    if (typeof input === 'string' || input instanceof URL) p = of.call(window, rw(input), init);
    else if (input && input.url && rw(input.url) !== input.url) p = moved(input, rw(input.url), init);
    else p = of.call(window, input, init);
    // the account's proxy (the worker marks its answers): dead or alive, for the mark on the account's tile
    if (diagOn) {
      var dm = (init && init.method) || (input && input.method) || 'GET', du = bare((input && input.url) || input);
      p.then(function (r) {
        log('fetch ' + dm + ' ' + du + ' -> ' + r.status + (r.headers.get('x-hovi-proxy') ? ' (прокси ' + r.headers.get('x-hovi-proxy') + ')' : ''));
        if (r.status >= 400) r.clone().text().then(function (t) { var w = why(t); if (w) log('  ответ: ' + w); else if (r.headers.get('x-hovi-proxy') === 'error') log('  ' + t.slice(0, 200)); }, function () {});
      }, function (e) { log('fetch ' + dm + ' ' + du + ' FAILED ' + e); });
    }
    return p.then(function (r) {
      try { var px = r.headers.get('x-hovi-proxy'); if (px && px !== lastPx) { lastPx = px; post({ t: 'proxy', ok: px !== 'error' }); } } catch (e) {}
      return r;
    });
  };
  var xo = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (meth, u) {
    var a = Array.prototype.slice.call(arguments); a[1] = rw(u);
    if (diagOn) { var x = this, name = meth + ' ' + bare(u); x.addEventListener('loadend', function () { log('xhr ' + name + ' -> ' + x.status); }); }
    return xo.apply(this, a);
  };
  var WS = window.WebSocket;
  var W = function (u, p) {
    var so = p === undefined ? new WS(rw(u)) : new WS(rw(u), p);
    if (diagOn) {
      var name = bare(u), c = 0;
      log('ws connect ' + name);
      so.addEventListener('open', function () { log('ws open ' + name); });
      so.addEventListener('message', function () { c++; if (c <= 3 || c % 20 === 0) log('ws message #' + c + ' ' + name); });
      so.addEventListener('close', function (e) { log('ws closed ' + name + ' code ' + e.code + ', messages ' + c); });
    }
    return so;
  };
  W.prototype = WS.prototype; W.CONNECTING = 0; W.OPEN = 1; W.CLOSING = 2; W.CLOSED = 3;
  window.WebSocket = W;
  if (window.EventSource) {
    var ES = window.EventSource;
    var E = function (u, o) { return new ES(rw(u), o); };
    E.prototype = ES.prototype; E.CONNECTING = 0; E.OPEN = 1; E.CLOSED = 2;
    window.EventSource = E;
  }
  if (navigator.sendBeacon) {
    var sb = navigator.sendBeacon.bind(navigator);
    navigator.sendBeacon = function (u, d) { return sb(rw(u), d); };
  }

  // ---- no service worker: the shell owns this address ----
  try {
    if (navigator.serviceWorker) {
      navigator.serviceWorker.register = function () { return new Promise(function () {}); };
    }
  } catch (e) {}

  // ---- links out (Telegram sign-in bot, t.me, web links) open in Safari / the app, not in the frame ----
  var wo = window.open;
  window.open = function (u) {
    log('open ' + bare(u || ''));
    try { if (window.parent.__hoviHost) { window.parent.__hoviHost.open(acc, String(u || '')); return null; } } catch (e) {}
    return wo.apply(window, arguments);
  };

  // ---- the shell (same origin: direct calls). The same messages the Android app gets from its bridge ----
  function host() { try { return window.parent.__hoviHost || null; } catch (e) { return null; } }
  function post(o) { var h = host(); if (h) try { h.bridge(acc, o); } catch (e) {} }
  window.GemspaceBridge = { postMessage: function (s) { try { post(JSON.parse(s)); } catch (e) {} } };
  // Открыт ли чат: внизу страницы видно поле ввода сообщения. Тогда оболочка прячет нижнюю капсулу,
  // чтобы она не закрывала поле (как в Hivo WA и Hivo Max для iPhone).
  (function () {
    var was = null;
    setInterval(function () {
      var open = false;
      var els = document.querySelectorAll('textarea, [contenteditable="true"], input[type="text"], input:not([type])');
      for (var i = 0; i < els.length && !open; i++) {
        var r = els[i].getBoundingClientRect();
        open = r.width > 120 && r.height > 0 && r.bottom > innerHeight - 160 && r.top < innerHeight;
      }
      // a window of Gem Space with its buttons where the capsule lies gets that place too
      for (var x = 0.2; x < 1 && !open; x += 0.3) {
        var at = document.elementFromPoint(innerWidth * x, innerHeight - 38);
        open = !!(at && at.closest('[role="dialog"], [aria-modal="true"], dialog[open]'));
      }
      if (open !== was) { was = open; post({ t: 'chatOpen', open: open }); }
    }, 600);
  })();
  window.__gemspaceSendChats = function (chats, personal) {
    post({ t: 'chats', chats: chats, personal: typeof personal === 'number' && personal >= 0 ? Math.min(personal, 1e6) : -1 });
  };
  window.__gemspaceSendAvatar = function (v) { post({ t: 'avatar', avatar: String(v || '') }); };
  window.__gemspaceSendOwn = function (name, phone) { post({ t: 'own', name: String(name || ''), phone: String(phone || '') }); };
  window.__gemspaceSent = function (r) { post({ t: 'sent', token: String(r.token || ''), ok: !!r.ok, error: String(r.error || ''), code: String(r.code || '') }); };
  window.__gemspaceMeta = function (e) { post({ t: 'meta', edit: e }); };
  // «ИИ» in a chat's header (shared/crm.js): the answer's text, or an error to show
  window.__gemspaceAi = function (job) {
    try { return window.parent.__hoviHost.ai(acc, job); } catch (e) { return Promise.reject(new Error('ИИ сейчас недоступен')); }
  };

  // group, channel or personal chat a notification is about, for «Только личные сообщения»
  function kindOf(opts) {
    var d = opts && opts.data;
    if (!d || typeof d !== 'object') return '';
    var k = '';
    try { if (window.__hoviChatKindById) k = window.__hoviChatKindById(d.group); } catch (e) {}
    if (k) return k;
    var t = String(d.groupType || '').toLowerCase();
    if (/channel/.test(t)) return 'channel';
    if (/^my|single|p2p|personal|saved/.test(t)) return 'p2p';
    if (/group|open|closed|private/.test(t)) return 'group';
    return '';
  }
  // The page's recent notifications by id, so the feed and the banner can "click" one: that runs Gem Space's
  // own click handler, which opens the chat.
  var recent = {}, order = [], seq = 0;
  window.__gemspaceOpen = function (nid) {
    var n = recent[nid];
    if (!n) return false;
    var ev = { type: 'click', preventDefault: function () {} };
    try { if (typeof n.onclick === 'function') n.onclick.call(n, ev); } catch (e) {}
    (n._click || []).forEach(function (f) { try { f.call(n, ev); } catch (e) {} });
    return true;
  };
  // Until sign-in the page sees the browser's own Notification (its sign-in must not be disturbed); after it,
  // Gem Space's notifications go to the shell (feed, banner, counters), as on Windows and Android.
  var installed = false;
  window.__gemspaceInstall = function () {
    if (installed) return;
    installed = true;
    log('signed in: chats are shown'); diagOn = false;
    try { var hh = host(); if (hh && diagBuf.length) hh.bridge(acc, { t: 'log', lines: diagBuf.splice(0) }); } catch (e) {}
    var h = host(); if (h && h.signedIn) try { h.signedIn(acc); } catch (e) {}
    function N(title, opts) {
      var self = this;
      this.title = String(title || ''); this.body = (opts && opts.body) || ''; this.tag = (opts && opts.tag) || ''; this.data = opts && opts.data;
      this.onclick = this.onclose = this.onerror = this.onshow = null; this._click = [];
      var nid = 'n' + (++seq);
      recent[nid] = this; order.push(nid);
      if (order.length > 100) delete recent[order.shift()];
      post({ t: 'notify', title: this.title, body: String(this.body), nid: nid, kind: kindOf(opts) });
      setTimeout(function () { if (typeof self.onshow === 'function') self.onshow({ type: 'show' }); }, 0);
    }
    N.prototype.close = function () {};
    N.prototype.addEventListener = function (t, f) { if (t === 'click' && typeof f === 'function') this._click.push(f); };
    N.prototype.removeEventListener = function (t, f) { if (t === 'click') this._click = this._click.filter(function (x) { return x !== f; }); };
    N.prototype.dispatchEvent = function () { return true; };
    N.permission = 'granted'; N.maxActions = 0;
    N.requestPermission = function (cb) { if (typeof cb === 'function') cb('granted'); return Promise.resolve('granted'); };
    try { Object.defineProperty(window, 'Notification', { value: N, configurable: true, writable: true }); } catch (e) {}
    if (navigator.permissions && navigator.permissions.query) {
      var query = navigator.permissions.query.bind(navigator.permissions);
      navigator.permissions.query = function (d) {
        if (d && d.name === 'notifications') return Promise.resolve({ state: 'granted', name: 'notifications', onchange: null, addEventListener: function () {}, removeEventListener: function () {} });
        return query(d);
      };
    }
  };
  try { if (localStorage.getItem('hovi-signed-in') === '1') window.__gemspaceInstall(); } catch (e) {}

  // iPhone: no long-press callout or magnifier over chat rows and buttons (text in messages and fields stays
  // selectable); taps without the 300 ms delay; and the page never zooms when a field gets focus.
  function css() {
    if (document.getElementById('hovi-ios')) return;
    var st = document.createElement('style');
    st.id = 'hovi-ios';
    st.textContent = '[data-test="group-link"], button, [role="button"], a, img { -webkit-touch-callout: none; }' +
      '[data-test="group-link"], button, [role="button"] { -webkit-user-select: none; user-select: none; }' +
      'html { touch-action: manipulation; -webkit-text-size-adjust: 100%; }' +
      'input, textarea, [contenteditable="true"] { font-size: max(16px, 1em) !important; }';
    (document.head || document.documentElement).appendChild(st);
  }
  // A long press on a chat row is Gem Space's right click (its chat menu with Hivo Space's items, shared/crm.js):
  // iOS Safari sends no contextmenu event for a long press, so it is made here.
  var lp = 0, lpX = 0, lpY = 0, lpFired = false;
  document.addEventListener('touchstart', function (e) {
    lpFired = false;
    var row = e.target.closest && e.target.closest('[data-test="group-link"]');
    if (!row || e.touches.length !== 1) return;
    var t = e.touches[0]; lpX = t.clientX; lpY = t.clientY;
    clearTimeout(lp);
    lp = setTimeout(function () {
      lpFired = true;
      var ev = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: lpX, clientY: lpY, button: 2 });
      e.target.dispatchEvent(ev);
    }, 480);
  }, { passive: true, capture: true });
  document.addEventListener('touchmove', function (e) {
    var t = e.touches[0];
    if (t && (Math.abs(t.clientX - lpX) > 8 || Math.abs(t.clientY - lpY) > 8)) clearTimeout(lp);
  }, { passive: true, capture: true });
  document.addEventListener('touchend', function (e) { clearTimeout(lp); if (lpFired) { e.preventDefault(); lpFired = false; } }, { capture: true });
  document.addEventListener('touchcancel', function () { clearTimeout(lp); }, { capture: true });
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', css); else css();

  // Gem Space's sign-in card is ~480 px wide, wider than an iPhone: on the sign-in pages only, the page is
  // scaled down to fit the screen (CSS zoom), so the QR and the buttons are not cut off.
  setInterval(function () {
    var root = document.documentElement;
    if (!/^\/login/.test(location.pathname)) { if (root.style.zoom) root.style.zoom = ''; return; }
    root.style.zoom = '';
    var w = root.scrollWidth;
    if (w > innerWidth + 2) root.style.zoom = String(Math.max(0.6, innerWidth / w * 0.97));
  }, 700);

  // shared scripts of Hivo Space (the same as on Windows and Android), once the page has a body
  function load() {
    ['chats', 'crm', 'forward', 'folders', 'motion'].forEach(function (n) {
      var sc = document.createElement('script');
      sc.src = '/hovi/shared/' + n + '.js';
      sc.async = false;
      document.head.appendChild(sc);
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', load); else load();
})();
