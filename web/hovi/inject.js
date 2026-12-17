// Hovi Space for iPhone: runs first in every account frame, before the Gem Space page (the worker puts it at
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

  // ---- Gem Space servers through this address ----
  function rw(u) {
    try {
      var x = new URL(String(u), location.href);
      var h = /^([a-z0-9-]+)\.gemspace\.com$/.exec(x.hostname);
      if (!h) return u;
      if (h[1] === 'web') return location.origin + x.pathname + x.search + x.hash;
      var base = (x.protocol === 'wss:' || x.protocol === 'ws:') ? location.origin.replace(/^http/, 'ws') : location.origin;
      return base + '/__gs/' + h[1] + x.pathname + x.search + x.hash;
    } catch (e) { return u; }
  }
  window.__hoviRewrite = rw;
  var of = window.fetch;
  window.fetch = function (input, init) {
    if (typeof input === 'string' || input instanceof URL) input = rw(input);
    else if (input && input.url) { var n = rw(input.url); if (n !== input.url) input = new Request(n, input); }
    return of.call(window, input, init);
  };
  var xo = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (meth, u) {
    var a = Array.prototype.slice.call(arguments); a[1] = rw(u); return xo.apply(this, a);
  };
  var WS = window.WebSocket;
  var W = function (u, p) { return p === undefined ? new WS(rw(u)) : new WS(rw(u), p); };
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
    try { if (window.parent.__hoviHost) { window.parent.__hoviHost.open(acc, String(u || '')); return null; } } catch (e) {}
    return wo.apply(window, arguments);
  };

  // ---- the shell (same origin: direct calls) ----
  function host() { try { return window.parent.__hoviHost || null; } catch (e) { return null; } }
  window.__gemspaceSendChats = function (list, personal) { var h = host(); if (h) h.chats(acc, list, personal); };
  window.__gemspaceSendAvatar = function (v) { var h = host(); if (h) h.avatar(acc, v); };
  // after sign-in only: until then the page sees the browser's own Notification, as on Windows
  window.__gemspaceInstall = function () { window.Notification = N; var h = host(); if (h) h.signedIn(acc); };
  window.__gemspaceSent = function (r) { var h = host(); if (h && h.sent) h.sent(acc, r); };

  // Gem Space's notifications go to the shell (feed and the in-app banner), never to iOS: a home-screen web
  // app is frozen in the background, so a real one would only come while you are already looking.
  var NReal = window.Notification;
  var N = function (title, opts) {
    var self = this;
    self.title = String(title || ''); self.body = String((opts && opts.body) || ''); self.data = opts && opts.data;
    self.onclick = null; self.onclose = null; self.onerror = null; self.onshow = null; self._click = [];
    var h = host();
    if (h) h.notify(acc, self);
  };
  N.prototype.close = function () {};
  N.prototype.addEventListener = function (t, f) { if (t === 'click') this._click.push(f); };
  N.prototype.removeEventListener = function () {};
  N.permission = 'granted';
  N.requestPermission = function (cb) { if (cb) cb('granted'); return Promise.resolve('granted'); };
  window.__hoviRealNotification = NReal;

  // Gem Space's sign-in card is ~480 px wide, wider than an iPhone: on the sign-in pages only, the page is
  // scaled down to fit the screen (CSS zoom), so the QR and the buttons are not cut off.
  setInterval(function () {
    var root = document.documentElement;
    if (!/^\/login/.test(location.pathname)) { if (root.style.zoom) root.style.zoom = ''; return; }
    root.style.zoom = '';
    var w = root.scrollWidth;
    if (w > innerWidth + 2) root.style.zoom = String(Math.max(0.6, innerWidth / w * 0.97));
  }, 700);

  // shared scripts of Hovi Space (the same as on Windows and Android), once the page has a body
  function load() {
    ['chats', 'folders', 'motion'].forEach(function (n) {
      var sc = document.createElement('script');
      sc.src = '/hovi/shared/' + n + '.js';
      document.head.appendChild(sc);
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', load); else load();
})();
