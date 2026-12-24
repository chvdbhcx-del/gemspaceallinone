// Hivo Space: runs in every account WebView before the Gem Space page. It does not read or change
// the page: it only reroutes web notifications to Hivo Space (so they carry the account name, fill
// the shared feed and arrive as Android notifications, which a WebView cannot show by itself).
(function () {
  if (window.__gemspace) return;
  window.__gemspace = true;
  if (!/(^|\.)gemspace\.com$/.test(location.hostname)) return;

  // group, channel or personal chat a notification is about (options.data: {group: id, groupType}), so an
  // account set to «Только личные сообщения» skips groups and channels; '' when not known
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
  function notify(title, opts, nid) {
    opts = opts || {};
    try {
      if (window.GemspaceBridge) {
        GemspaceBridge.postMessage(JSON.stringify({ t: 'notify', title: String(title || ''), body: String(opts.body || ''), nid: nid || '', kind: kindOf(opts) }));
      }
    } catch (e) {}
  }

  // The page's recent notifications by id, so a row of Hivo Space's feed can "click" one: that runs the
  // page's own click handler, which in Gem Space opens the chat. Nothing else is kept.
  var recent = {};
  var order = [];
  var seq = 0;
  window.__gemspaceOpen = function (nid) {
    var n = recent[nid];
    if (!n) return;
    var ev;
    try { ev = new Event('click', { cancelable: true }); } catch (e) { ev = { type: 'click' }; }
    try { if (typeof n.onclick === 'function') n.onclick.call(n, ev); } catch (e) {}
    (n._click || []).forEach(function (f) { try { f.call(n, ev); } catch (e) {} });
  };

  // Until the account is signed in, Hivo Space leaves the page exactly as in a browser: Gem Space's sign-in
  // (Telegram bot, QR) must see the real Notification and permission APIs, not ours. shared/chats.js calls
  // __gemspaceInstall once the chat list shows (signed in) and remembers it for this account.
  var installed = false;
  window.__gemspaceInstall = function () {
    if (installed) return;
    installed = true;
    function GsNotification(title, opts) {
      var self = this;
      this.title = String(title || '');
      this.body = (opts && opts.body) || '';
      this.tag = (opts && opts.tag) || '';
      this.data = opts && opts.data;
      this.onclick = this.onclose = this.onerror = this.onshow = null;
      this._click = [];
      var nid = 'n' + (++seq);
      recent[nid] = this;
      order.push(nid);
      if (order.length > 100) delete recent[order.shift()];
      notify(title, opts, nid);
      setTimeout(function () {
        if (typeof self.onshow === 'function') self.onshow(new Event('show'));
      }, 0);
    }
    GsNotification.prototype.close = function () {};
    GsNotification.prototype.addEventListener = function (type, f) {
      if (type === 'click' && typeof f === 'function') this._click.push(f);
    };
    GsNotification.prototype.removeEventListener = function (type, f) {
      if (type === 'click') this._click = this._click.filter(function (x) { return x !== f; });
    };
    GsNotification.prototype.dispatchEvent = function () { return true; };
    GsNotification.permission = 'granted';
    GsNotification.maxActions = 0;
    GsNotification.requestPermission = function (cb) {
      if (typeof cb === 'function') cb('granted');
      return Promise.resolve('granted');
    };
    try {
      Object.defineProperty(window, 'Notification', { value: GsNotification, configurable: true, writable: true });
    } catch (e) {}

    if (window.ServiceWorkerRegistration && ServiceWorkerRegistration.prototype) {
      ServiceWorkerRegistration.prototype.showNotification = function (title, opts) {
        notify(title, opts);
        return Promise.resolve();
      };
    }
    if (navigator.permissions && navigator.permissions.query) {
      var query = navigator.permissions.query.bind(navigator.permissions);
      navigator.permissions.query = function (d) {
        if (d && d.name === 'notifications') {
          return Promise.resolve({ state: 'granted', name: 'notifications', onchange: null,
            addEventListener: function () {}, removeEventListener: function () {} });
        }
        return query(d);
      };
    }
  };
  try { if (localStorage.getItem('hovi-signed-in') === '1') window.__gemspaceInstall(); } catch (e) {}

  // the chat list read by chats.js goes to Hivo Space's "Все чаты"
  // Is a chat open: the message field shows at the bottom of the page. Hivo Space then slides its capsule away,
  // so it does not cover the field (as Hivo Space, Hivo WA and Hivo Max do on iPhone).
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
      if (open !== was) {
        was = open;
        try { if (window.GemspaceBridge) GemspaceBridge.postMessage(JSON.stringify({ t: 'chatOpen', open: open })); } catch (e) {}
      }
    }, 600);
  })();
  window.__gemspaceSendChats = function (chats, personal) {
    var p = typeof personal === 'number' && personal >= 0 ? Math.min(personal, 1e6) : -1;
    try { if (window.GemspaceBridge) GemspaceBridge.postMessage(JSON.stringify({ t: 'chats', chats: chats, personal: p })); } catch (e) {}
  };
  // the account's own picture for its tile (shared/chats.js): a small JPEG, its https address, or '' for none
  window.__gemspaceSendAvatar = function (v) {
    try { if (window.GemspaceBridge) GemspaceBridge.postMessage(JSON.stringify({ t: 'avatar', avatar: String(v || '') })); } catch (e) {}
  };
  // the account's own name in Gem Space and its number, for the list in the settings (shared/chats.js)
  window.__gemspaceSendOwn = function (name, phone) {
    try { if (window.GemspaceBridge) GemspaceBridge.postMessage(JSON.stringify({ t: 'own', name: String(name || ''), phone: String(phone || '') })); } catch (e) {}
  };
  // the result of one message of a broadcast the user started (shared/chats.js, __gemspaceSend)
  window.__gemspaceSent = function (r) {
    try { if (window.GemspaceBridge) GemspaceBridge.postMessage(JSON.stringify({ t: 'sent', token: String(r.token || ''), ok: !!r.ok, error: String(r.error || '') })); } catch (e) {}
  };
  // a status, reminder, note or template changed in Gem Space's own menus (shared/crm.js), or the page asks for them
  window.__gemspaceMeta = function (e) {
    try { if (window.GemspaceBridge) GemspaceBridge.postMessage(JSON.stringify({ t: 'meta', edit: e })); } catch (x) {}
  };
  // «ИИ» in a chat's header (shared/crm.js): the answer's text, or an error to show; the app answers by the nonce
  var aiWait = {};
  window.__hoviAiDone = function (nonce, ok, text) {
    var f = aiWait[nonce];
    delete aiWait[nonce];
    if (f) f(!!ok, String(text || ''));
  };
  window.__gemspaceAi = function (job) {
    return new Promise(function (yes, no) {
      var nonce = Array.prototype.map.call(crypto.getRandomValues(new Uint8Array(8)), function (b) { return (b < 16 ? '0' : '') + b.toString(16); }).join('');
      var stop = setTimeout(function () { window.__hoviAiDone(nonce, false, 'ИИ не ответил. Попробуйте ещё раз'); }, 100000);
      aiWait[nonce] = function (ok, text) { clearTimeout(stop); if (ok) yes(text); else no(new Error(text)); };
      try { GemspaceBridge.postMessage(JSON.stringify({ t: 'ai', nonce: nonce, job: job })); }
      catch (e) { window.__hoviAiDone(nonce, false, 'ИИ сейчас недоступен'); }
    });
  };
  // a sign of life every 10 seconds for the app's watchdog (MainActivity.watchdog): a page that stops giving
  // them, or whose interface still shows nothing long after it started, is loaded again. `ui` is looked at
  // only until it is true once (innerText costs a layout).
  var uiShown = false;
  function alive() {
    if (!uiShown) {
      try { uiShown = !!document.body && (document.body.innerText || '').trim().length > 0; } catch (e) {}
    }
    try { if (window.GemspaceBridge) GemspaceBridge.postMessage(JSON.stringify({ t: 'alive', ui: uiShown })); } catch (e) {}
  }
  setTimeout(alive, 3000);
  setInterval(alive, 10000);
})();
