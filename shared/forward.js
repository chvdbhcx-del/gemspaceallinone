// Hivo Space: "Переслать без имени", as Telegram's "hide sender name". A menu item next to Gem Space's own
// "Переслать" in a message's menu opens a dialog to pick chats of this account (all personal chats in one
// click); the message then goes to them as a NEW message from this account, without the "Переслано от ..."
// header, one chat at a time. Gem Space's own forward has no "hide sender" option, so the content is sent
// again the way Gem Space itself sends a message (its own messaging service, with the same text or the same
// already uploaded file), never by typing or by new uploads.
// Ban safety comes first: only chats that already have messages, never channels, bots or new contacts; a
// random pause between messages, a longer break after every few, a limit per hour and per day for the
// account (shared with the broadcast, counted by Hivo Space), it stops at once on any limit or spam answer
// from Gem Space and after two failures in a row, and the user can stop it at any moment.
// It relies on Gem Space's webpack bundle (its messaging service and stores) and data-test="menu-item-forward";
// if those change, the item simply does not show.
(function () {
  if (window.__hoviForward) return;
  window.__hoviForward = true;
  if (!window.__hoviWeb && !/(^|\.)gemspace\.com$/.test(location.hostname)) return;

  // the limits, as Hivo Space gives them with the menus' data (__hoviMeta(...).send)
  var S = { limit: 50, min: 25, max: 70, today: 0, recent: [], hour: 30, every: 10, rest_min: 180, rest_max: 360, warned: false };
  var known = false; // the real limits and today's count have come from Hivo Space (not only the defaults above)
  var prevMeta = window.__hoviMeta;
  window.__hoviMeta = function (m) {
    if (prevMeta) { try { prevMeta(m); } catch (e) {} }
    var s = m && m.send;
    if (s && typeof s === 'object') {
      for (var k in S) if (Object.prototype.hasOwnProperty.call(s, k)) S[k] = s[k];
      if (!Array.isArray(S.recent)) S.recent = [];
      // never looser than the defaults' shape: a missing or zero limit must not turn into "no limit"
      ['hour', 'every'].forEach(function (k) { S[k] = Math.max(1, Number(S[k]) || 1); });
      known = true;
    }
  };
  function edit(e) {
    try { if (window.__gemspaceMeta) window.__gemspaceMeta(e); } catch (_) {}
  }
  function ui() { return window.__hoviUi; }
  function toast(m) { if (ui()) ui().toast(m); }
  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  // ---------- Gem Space's own services, from its webpack bundle ----------

  var GD = null; // the app's services: messaging, app (popups)...
  var ROOT = null; // the stores: GroupsStore, UsersStore...
  var UP = null; // the file uploader (uploadFileWithUrl), found when a broadcast first has files
  var tried = 0;
  function internals(force) {
    if (GD && ROOT) return hooked() || (hook(), hooked());
    if (tried > 5 && !force) return false;
    tried++;
    var req = null;
    try {
      var key = Object.keys(window).filter(function (k) { return /^webpackChunk/.test(k); })[0];
      var chunk = key && window[key];
      if (chunk && chunk.push) chunk.push([['hovi-forward-' + Date.now()], {}, function (r) { req = r; }]);
    } catch (e) {}
    if (!req || !req.m) return false;
    var fts = Function.prototype.toString;
    for (var id in req.m) {
      var src = '';
      try { src = fts.call(req.m[id]); } catch (e) { continue; }
      if (!/^[^{]*\{[^]{0,200}default:\(\)=>/.test(src)) continue;
      var d = null;
      if (!GD && src.indexOf('createNewMessages') >= 0 && src.indexOf('handleMessageError') >= 0) {
        try { d = req(id).default; } catch (e) {}
        if (d && d.messaging && typeof d.messaging.createNewMessages === 'function' && d.app && typeof d.app.openPopup === 'function') GD = d;
      } else if (!ROOT && src.indexOf('GroupsStore') >= 0 && src.indexOf('UsersStore') >= 0) {
        try { d = req(id).default; } catch (e) {}
        if (d && d.GroupsStore && typeof d.GroupsStore.getGroupById === 'function' && d.GroupsStore.data) ROOT = d;
      }
      if (GD && ROOT) break;
    }
    if (GD && ROOT) hook();
    return !!(GD && ROOT) && hooked();
  }

  function uploader() {
    if (UP) return UP;
    var req = null;
    try {
      var key = Object.keys(window).filter(function (k) { return /^webpackChunk/.test(k); })[0];
      window[key].push([['hovi-upload-' + Date.now()], {}, function (r) { req = r; }]);
    } catch (e) {}
    if (!req || !req.m) return null;
    for (var id in req.m) {
      var src = '';
      try { src = Function.prototype.toString.call(req.m[id]); } catch (e) { continue; }
      if (!/uploadFileWithUrl:\(\)=>/.test(src)) continue;
      var d = null;
      try { d = req(id).default; } catch (e) {}
      if (d && typeof d.uploadFileWithUrl === 'function') return (UP = d);
    }
    return null;
  }

  // «Автоповтор» also follows messages typed by hand. Hivo Space is told of three things in a personal chat, `at` =
  // the message's time: 'first' = the user has just written from this page and it is the chat's only message (the page
  // must hold the whole chat, so that the client surely never wrote), 'me' = the user wrote once more, 'client' = the
  // client wrote. What Hivo Space sends by itself (sendOne) is not typed by hand.
  var typed = {}; // clientUuid of a message this page has shown as being sent -> true
  var ours = {}; // clientUuid of what sendOne sent
  function wrote(a) {
    var g = a && a.groupId && ROOT && ROOT.GroupsStore.getGroupById(String(a.groupId));
    if (!g || get(g, 'isFake') || get(g, 'isBot') || get(g, 'isSavedMessages') || kindOf(g) !== 'p2p') return;
    var ms = get(g, 'messagesStore'), me = String(get(get(ROOT.UsersStore, 'Me'), 'id') || ''), chat = titleOf(g);
    if (!ms || !me || !chat) return;
    var client = 0, mine = null;
    (a.messages || []).forEach(function (m) {
      if (!m) return;
      var uuid = m.clientUuid;
      if (get(m, 'isFake')) { if (uuid && !ours[uuid]) typed[uuid] = true; return; }
      if (!m.payload || get(m.payload, 'isSystem')) return;
      var from = String(get(m, 'senderId') || '');
      if (from && from !== me) client = Math.max(client, msTime(m));
      else if (uuid && typed[uuid]) { delete typed[uuid]; mine = m; }
    });
    // older ones come with every chat that is opened: no repeat waits that long
    if (client && Date.now() - client < 7 * 864e5) edit({ wrote: 'client', chat: chat, at: client });
    if (!mine || client) return;
    var n = 0, text = '', seen = {};
    eachMessage(ms, function (m) {
      if (!m || !m.payload || get(m.payload, 'isSystem')) return;
      if (m.clientUuid && seen[m.clientUuid]) return;
      if (m.clientUuid) seen[m.clientUuid] = true;
      n++;
      if (m.payload.payloadType === 'RichText') text = String((typeof m.payload.toJSON === 'function' ? m.payload.toJSON() : m.payload).text || '').trim();
    });
    if (get(ms, 'isLoadedFirstMessages') === true && n === 1 && text && groupsNamed(chat).length === 1) edit({ wrote: 'first', chat: chat, text: text, at: msTime(mine) });
    else edit({ wrote: 'me', chat: chat, at: msTime(mine) });
  }
  function msTime(m) { var t = +get(m, 'serverTime') || Date.now(); return Math.round(t < 1e12 ? t * 1000 : t); }
  // Before a repeat: nobody has written in the chat since our message of `since` (ms). The clocks may differ a little.
  function writtenSince(g, since) {
    var m = get(g, 'lastMessage');
    if (!m || (m.payload && get(m.payload, 'isSystem'))) return false;
    var me = String(get(get(ROOT.UsersStore, 'Me'), 'id') || ''), from = String(get(m, 'senderId') || '');
    if (me && from && from !== me) return true;
    return +get(m, 'serverTime') > 0 && msTime(m) > since + 600000;
  }

  // what happens to the messages we send: Gem Space hands the server's answer to these two
  var pending = {}; // clientUuid -> function (ok, code)
  var grab = null; // set while our menu item asks Gem Space's "Переслать" which message it is for
  var holdUntil = 0; // a little after a grab: a late "Переслать" window is still swallowed, never shown with the name
  var H = { upd: null, her: null, open: null }; // our hooks, to check they are still the ones Gem Space calls
  // Self-check before anything is done: our hooks are the functions Gem Space calls right now. Without them
  // the native window (with the sender's name) could open, or sent messages would not be confirmed.
  function hooked() {
    try {
      return !!(GD && ROOT && H.open && H.upd && H.her &&
        GD.app.openPopup === H.open && GD.messaging.updateOldOrFakeMessages === H.upd &&
        GD.messaging.handleMessageError === H.her && typeof GD.messaging.createNewMessages === 'function' &&
        typeof ROOT.GroupsStore.getGroupById === 'function');
    } catch (e) { return false; }
  }
  function hook() {
    var m = GD.messaging;
    if (m.updateOldOrFakeMessages !== H.upd || m.handleMessageError !== H.her) {
      var upd = m.updateOldOrFakeMessages;
      H.upd = m.updateOldOrFakeMessages = function (a) {
        try {
          (a && a.messages || []).forEach(function (x) { var f = x && pending[x.clientUuid]; if (f) f(true, ''); });
        } catch (e) {}
        var r = upd.apply(this, arguments);
        try { wrote(a); } catch (e) {}
        return r;
      };
      var her = m.handleMessageError;
      H.her = m.handleMessageError = function (a) {
        try {
          var f = a && a.message && pending[a.message.clientUuid];
          if (f) f(false, String((a.error && (a.error.code || a.error.message)) || 'ошибка'));
        } catch (e) {}
        return her.apply(this, arguments);
      };
    }
    // GD.app is a module export: its openPopup is a getter that ignores assignment, so the whole
    // GD.app (a plain, writable property) is swapped for an object that inherits from it
    var app = GD.app;
    if (!Object.prototype.hasOwnProperty.call(app, '__hoviWrap')) {
      var open = app.openPopup;
      var wrap = Object.create(app);
      Object.defineProperty(wrap, '__hoviWrap', { value: true });
      H.open = function (c, o) {
        var p = o && o.params;
        var ids = [];
        try { ids = p && p.messageIds ? Array.from(p.messageIds) : []; } catch (e) {}
        var ours = ids.length > 0;
        // while our item waits for the message, no window of Gem Space's opens, whatever it is
        if (grab) {
          var g = grab;
          grab = null;
          // answered: Gem Space's own "Переслать" right after this opens as usual again
          holdUntil = 0;
          if (ours && p.groupId) { try { g(p.groupId, ids); } catch (e) {} }
          else toast('Не удалось определить сообщение. Ничего не отправлено.');
          return { close: function () {} };
        }
        if (ours && Date.now() < holdUntil) return { close: function () {} };
        return open.apply(app, arguments);
      };
      Object.defineProperty(wrap, 'openPopup', { configurable: true, writable: true, value: H.open });
      try { GD.app = wrap; } catch (e) {}
      if (GD.app !== wrap) H.open = null;
    }
  }

  // ---------- the message and the chats ----------

  var TYPES = {
    RichText: 'Текст', Image: 'Фото', Album: 'Альбом', Video: 'Видео', CircleVideo: 'Видеосообщение', File: 'Файл',
    AudioMessage: 'Аудио', VoiceMessage: 'Голосовое', Sticker: 'Стикер', Location: 'Место', Contact: 'Контакт',
  };
  function plain(v) { return JSON.parse(JSON.stringify(v)); }
  // the message's content as Gem Space would send it again: same text, same file already on its server
  function contentOf(msg) {
    var p = msg && msg.payload;
    if (!p || !TYPES[p.payloadType] || typeof p.toJSON !== 'function') return null;
    var json;
    try { json = plain(p.toJSON()); } catch (e) { return null; }
    var ok = true;
    function ready(j) {
      if (!j || typeof j !== 'object') return;
      delete j.localPreview;
      delete j.userFile;
      if (j.url) j.uploaded = true;
      else if (j.payloadType && j.payloadType !== 'RichText' && j.payloadType !== 'Location' && j.payloadType !== 'Contact' && j.payloadType !== 'Album' && j.payloadType !== 'Sticker') ok = false;
    }
    ready(json);
    (json.payloads || []).forEach(function (x) { ready(x && x.payload); });
    return ok ? json : null;
  }
  function payload(json) {
    var p = plain(json);
    p.toJSON = function () { return plain(json); };
    return p;
  }
  function preview(msg, json) {
    var t = String(json.text || json.comment || (msg.payload && (msg.payload.text || msg.payload.comment)) || '').replace(/\s+/g, ' ').trim();
    var kind = TYPES[json.payloadType] || 'Сообщение';
    return { kind: kind, text: t.slice(0, 220) + (t.length > 220 ? '…' : '') };
  }
  function get(g, k) { try { return g[k]; } catch (e) { return undefined; } }
  // chats of this account that may get it: personal chats and groups that already have messages and where
  // this account may write; never channels, bots, saved or service messages, blocked chats or the chat itself
  function chats(except) {
    var out = [];
    try {
      ROOT.GroupsStore.data.forEach(function (g) {
        if (!g || get(g, 'id') === except || get(g, 'isFake') || get(g, 'isChannel') || get(g, 'isBot')) return;
        if (get(g, 'isSavedMessages') || get(g, 'isServiceMessages') || get(g, 'blockedByMe') || get(g, 'blockedMe') || get(g, 'withoutMe')) return;
        if (!get(g, 'canSendMessages')) return;
        var type = String(get(g, 'type') || '');
        var p2p = type === 'group.private.single';
        if (!p2p && !(type === 'group.open' || type === 'group.private')) return;
        var last = Number(get(g, 'lastMessageTs')) || 0;
        if (!last) return; // never a chat without messages: those look like new contacts
        var name = String(get(g, 'title') || get(g, 'avatarTitle') || '').trim();
        if (!name) return;
        var ava = String(get(g, 'avatarUrl') || '');
        out.push({ id: get(g, 'id'), name: name.slice(0, 80), p2p: p2p, last: last, ava: /^https:\/\//.test(ava) ? ava : '', color: Number(get(g, 'avatarColorIndex')) || 0 });
      });
    } catch (e) {}
    out.sort(function (a, b) { return b.last - a.last; });
    return out;
  }

  // ---------- the limits ----------

  var HOUR = 3600e3;
  function sentLastHour(now) { return S.recent.filter(function (t) { return now - t < HOUR; }); }
  // how long to wait before this account may send again within its hourly limit (0: now)
  function hourWait(now) {
    var r = sentLastHour(now).sort(function (a, b) { return a - b; });
    if (r.length < S.hour) return 0;
    return r[r.length - S.hour] + HOUR - now + 1000;
  }
  function left() { return Math.max(0, S.limit - S.today); }
  function rand(a, b) { return (a + Math.random() * Math.max(0, b - a)) * 1000; }
  function clock(ms) { var d = new Date(Date.now() + ms); return d.getHours() + ':' + (d.getMinutes() < 10 ? '0' : '') + d.getMinutes(); }

  // Gem Space's answers that mean "this chat only" (the run goes on); any other error code stops it at once
  var CHAT_ONLY = /^E_(HAS_NO_PERMISSIONS|CHANNEL_CLOSED|GROUP_DOES_NOT_EXIST|PARTICIPANT_NOT_IN_GROUP|USER_IS_BANNED_IN_THE_GROUP|USER_GROUP_RELATIONSHIP_DOES_NOT_EXIST|PREMIUM_REQUIRED)/;
  function why(code) {
    if (/FILTER/.test(code)) return 'Gem Space счёл сообщение спамом (фильтр сообщений)';
    if (/LIMIT|TOO_MANY|ATTEMPTS/.test(code)) return 'Gem Space ограничил отправку (' + code + ')';
    if (/RISK/.test(code)) return 'Gem Space пометил аккаунт как рискованный';
    if (/UNAUTHORIZED|SESSION|TOKEN/.test(code)) return 'Аккаунт вышел из Gem Space';
    return 'Gem Space ответил ошибкой ' + code;
  }

  // ---------- the dialog ----------

  var COLORS = ['#ec407a', '#7e57c2', '#26a69a', '#ffa726', '#66bb6a', '#8d6e63', '#3aa0ff', '#ef5350', '#5c6bc0', '#ff7043'];
  function initials(n) {
    var w = String(n).replace(/[«»"“”:,.()]/g, ' ').trim().split(/\s+/);
    return ((w[0] || '?')[0] + (w[1] ? w[1][0] : '')).toUpperCase();
  }
  function colorOf(c) {
    if (c.color) return COLORS[c.color % COLORS.length];
    var h = 0;
    for (var i = 0; i < c.name.length; i++) h = (h * 31 + c.name.charCodeAt(i)) >>> 0;
    return COLORS[h % COLORS.length];
  }
  function ago(ts) {
    var d = new Date(ts), now = new Date();
    var day = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    if (ts >= day) return d.getHours() + ':' + (d.getMinutes() < 10 ? '0' : '') + d.getMinutes();
    if (ts >= day - 864e5) return 'вчера';
    var m = ['янв', 'фев', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
    return d.getDate() + ' ' + m[d.getMonth()];
  }
  function plural(n, one, few, many) {
    var t = n % 10, h = n % 100;
    return n + ' ' + (t === 1 && h !== 11 ? one : t >= 2 && t <= 4 && (h < 12 || h > 14) ? few : many);
  }
  function duration(mins) {
    return mins >= 60 ? Math.floor(mins / 60) + ' ч ' + (mins % 60) + ' мин' : Math.max(1, mins) + ' мин';
  }
  var IC = {
    fwd: 'M13.3 4.3a1 1 0 0 1 1.4 0l6 6a1 1 0 0 1 0 1.4l-6 6a1 1 0 1 1-1.4-1.4l4.3-4.3H11a6 6 0 0 0-6 6v1a1 1 0 1 1-2 0v-1a8 8 0 0 1 8-8h6.6l-4.3-4.3a1 1 0 0 1 0-1.4',
    x: 'M6.3 6.3a1 1 0 0 1 1.4 0L12 10.6l4.3-4.3a1 1 0 1 1 1.4 1.4L13.4 12l4.3 4.3a1 1 0 0 1-1.4 1.4L12 13.4l-4.3 4.3a1 1 0 0 1-1.4-1.4l4.3-4.3-4.3-4.3a1 1 0 0 1 0-1.4',
    search: 'M10 3a7 7 0 0 1 5.6 11.2l4.6 4.6-1.4 1.4-4.6-4.6A7 7 0 1 1 10 3zm0 2a5 5 0 1 0 0 10 5 5 0 0 0 0-10z',
    user: 'M12 4a4 4 0 1 1 0 8 4 4 0 0 1 0-8m0 10c4.4 0 8 1.8 8 4v2H4v-2c0-2.2 3.6-4 8-4',
    group: 'M9 5a3.5 3.5 0 1 1 0 7 3.5 3.5 0 0 1 0-7m7 1a3 3 0 1 1 0 6 3 3 0 0 1 0-6M9 13.5c3.9 0 7 1.6 7 3.5v2H2v-2c0-1.9 3.1-3.5 7-3.5m7.6.1c2.6.3 5.4 1.4 5.4 3.4v2h-4v-2c0-1.3-.5-2.4-1.4-3.4',
    shield: 'M12 2 4 5v6c0 5 3.4 9.7 8 11 4.6-1.3 8-6 8-11V5zm-1.2 14.2-3.5-3.5 1.4-1.4 2.1 2.1 4.9-4.9 1.4 1.4z',
    clock: 'M12 2a10 10 0 1 1 0 20 10 10 0 0 1 0-20m0 2a8 8 0 1 0 0 16 8 8 0 0 0 0-16m1 3v4.6l3.2 1.9-1 1.7-4.2-2.5V7z',
    warn: 'M1 21h22L12 2zm12-3h-2v-2h2zm0-4h-2v-4h2z',
    check: 'M9 16.2 4.8 12l-1.4 1.4L9 19 21 7l-1.4-1.4z',
  };
  function ico(n, size) {
    return '<svg viewBox="0 0 24 24" width="' + (size || 20) + '" height="' + (size || 20) + '" fill="currentColor" aria-hidden="true"><path d="' + IC[n] + '"/></svg>';
  }

  var MAX_MSGS = 10; // several messages at once: at most this many, they go to each chat in their order
  function dialog(msgs, groupId, onGo) {
    var U = ui();
    if (!U) return;
    msgs = [].concat(msgs);
    if (!msgs.length) return toast('Не выбрано ни одного сообщения');
    if (msgs.length > MAX_MSGS) return toast('Без имени можно переслать не больше ' + MAX_MSGS + ' сообщений за раз');
    var jsons = [];
    for (var j = 0; j < msgs.length; j++) {
      jsons.push(contentOf(msgs[j]));
      if (!jsons[j]) return toast(msgs.length > 1 ? 'Сообщение ' + (j + 1) + ' из ' + msgs.length + ' нельзя переслать без имени. Ничего не отправлено.' : 'Такое сообщение нельзя переслать без имени');
    }
    var M = jsons.length;
    var msg = msgs[0], json = jsons[0];
    if (run && !run.done) return toast('Предыдущая пересылка ещё идёт');
    // without today's count from Hivo Space the daily limit could be passed: ask for it and try again
    if (!known) { edit({ get: true }); return toast('Hivo Space ещё передаёт лимиты аккаунта, попробуйте через пару секунд'); }
    var pv = preview(msg, json);
    if (M > 1) {
      var firstText = '';
      for (var f = 0; f < M && !firstText; f++) firstText = preview(msgs[f], jsons[f]).text;
      pv = { kind: plural(M, 'сообщение', 'сообщения', 'сообщений'), text: firstText };
    }
    var picked = {};
    var q = '';
    var tab = 'p2p';
    var all = [];
    css();
    U.modal(function (box, close) {
      box.classList.add('hvf-modal');
      box.innerHTML =
        '<div class="hvf-top"><span class="hvf-badge">' + ico('fwd', 22) + '</span>' +
          '<div class="hvf-ttl"><h3 id="hvf-title">Переслать без имени</h3><small>' + (M > 1 ? 'Новыми сообщениями' : 'Новым сообщением') + ' от этого аккаунта, без «Переслано от»</small></div>' +
          '<button type="button" class="hvf-x" title="Закрыть" aria-label="Закрыть">' + ico('x') + '</button></div>' +
        '<div class="hvf-msg"><div class="hvf-bubble"><b>' + esc(pv.kind) + '</b>' + (pv.text ? '<span class="hvf-txt"></span>' : '') + '</div></div>' +
        '<div class="hvf-tools"><div class="hvf-seg" role="tablist">' +
          '<button type="button" role="tab" data-t="p2p">' + ico('user', 18) + '<span>Личные</span><i></i></button>' +
          '<button type="button" role="tab" data-t="group">' + ico('group', 18) + '<span>Группы</span><i></i></button></div>' +
          '<label class="hvf-search">' + ico('search', 18) + '<input type="text" placeholder="Найти чат" aria-label="Найти чат" autocomplete="off" spellcheck="false"></label></div>' +
        '<label class="hvf-all"><span class="hvf-cb"></span><b>Выбрать все</b><small></small><em class="hvf-keys"></em></label>' +
        '<div class="hvf-list" role="listbox" aria-multiselectable="true" aria-label="Чаты"></div>' +
        '<div class="hvf-foot">' +
          '<div class="hvf-facts"></div>' +
          (S.warned ? '' : '<label class="hvf-warn"><input type="checkbox"><span class="hvf-cb"></span><span>' + ico('warn', 18) +
            '<b>Понимаю риск блокировки.</b> Gem Space запрещает массовые рассылки: пересылайте тем, кто ждёт, сначала на паре своих чатов.</span></label>') +
          '<div class="hvf-btns"><span class="hvf-sum"></span><button type="button" class="hovi-btn hvf-cancel">Отмена</button>' +
          '<button type="button" class="hovi-btn primary hvf-go">' + ico('fwd', 18) + '<span>Переслать</span></button></div>' +
        '</div>';
      if (pv.text) box.querySelector('.hvf-txt').textContent = pv.text;
      var list = box.querySelector('.hvf-list');
      list.tabIndex = -1;
      box.setAttribute('aria-labelledby', 'hvf-title');
      var allRow = box.querySelector('.hvf-all');
      var warnOk = box.querySelector('.hvf-warn input');
      var go = box.querySelector('.hvf-go');
      function count() { return Object.keys(picked).length; }
      function shown() {
        var qq = q.trim().toLowerCase();
        return all.filter(function (c) { return c.p2p === (tab === 'p2p') && (!qq || c.name.toLowerCase().indexOf(qq) >= 0); });
      }
      function avatar(c) {
        return c.ava ? '<span class="hvf-ava"><img src="' + esc(c.ava) + '" alt=""></span>'
          : '<span class="hvf-ava" style="background:' + colorOf(c) + '">' + esc(initials(c.name)) + '</span>';
      }
      function draw() {
        var nP = all.filter(function (c) { return c.p2p; }).length;
        var segs = box.querySelectorAll('.hvf-seg button');
        segs.forEach(function (b) {
          var t = b.getAttribute('data-t');
          var n = t === 'p2p' ? nP : all.length - nP;
          var on = all.filter(function (c) { return c.p2p === (t === 'p2p') && picked[c.id]; }).length;
          b.classList.toggle('on', t === tab);
          b.setAttribute('aria-selected', t === tab);
          b.querySelector('i').textContent = on ? on + '/' + n : n;
        });
        var rows = shown();
        list.innerHTML = '';
        if (!rows.length) {
          var loading = ROOT && ROOT.GroupsStore && ROOT.GroupsStore.isLoading && !all.length;
          list.innerHTML = '<div class="hvf-empty">' + (loading ? '<span class="hvf-spin"></span>Загружаю чаты аккаунта…' : q ? 'Ничего не найдено' : tab === 'p2p' ? 'Нет личных чатов с перепиской' : 'Нет групп, где можно писать') + '</div>';
        }
        view = rows.slice(0, 600);
        els = [];
        if (cur >= view.length) cur = view.length - 1;
        view.forEach(function (c, i) {
          var row = document.createElement('label');
          row.className = 'hvf-row' + (picked[c.id] ? ' on' : '') + (i === cur ? ' cur' : '');
          row.setAttribute('role', 'option');
          row.setAttribute('aria-selected', picked[c.id] ? 'true' : 'false');
          row.innerHTML = avatar(c) + '<span class="hvf-who"><b></b><small>' + (c.p2p ? 'личный чат' : 'группа') + ' · ' + esc(ago(c.last)) + '</small></span><span class="hvf-cb"></span>';
          row.querySelector('b').textContent = c.name;
          row.addEventListener('mousedown', function (e) { if (e.shiftKey) e.preventDefault(); }); // no text selection on Shift+click
          row.addEventListener('click', function (e) {
            e.preventDefault();
            // Shift+click: everything from the last chat clicked to this one gets this one's new state
            if (e.shiftKey && anchor >= 0 && anchor < view.length) setRange(anchor, i, !picked[c.id]);
            else toggle(i);
            anchor = i;
            moveTo(i, false);
          });
          els.push(row);
          list.appendChild(row);
        });
        sum();
      }
      // ---- keyboard, as in Telegram: arrows move, Space marks, Shift+arrows or Shift+click mark several ----
      var view = [], els = [], cur = -1, anchor = -1;
      function paintRow(i) {
        if (!els[i]) return;
        els[i].classList.toggle('on', !!picked[view[i].id]);
        els[i].setAttribute('aria-selected', picked[view[i].id] ? 'true' : 'false');
      }
      function set(i, on) { var c = view[i]; if (!c) return; if (on) picked[c.id] = c; else delete picked[c.id]; paintRow(i); }
      function toggle(i) { var c = view[i]; if (!c) return; set(i, !picked[c.id]); sum(); }
      function setRange(a, b, on) { for (var k = Math.min(a, b); k <= Math.max(a, b); k++) set(k, on); sum(); }
      function moveTo(i, scroll) {
        if (!view.length) return;
        i = Math.max(0, Math.min(view.length - 1, i));
        if (els[cur]) els[cur].classList.remove('cur');
        cur = i;
        els[cur].classList.add('cur');
        if (scroll !== false) els[cur].scrollIntoView({ block: 'nearest' });
      }
      var searchEl = null;
      box.addEventListener('keydown', function (e) {
        var inSearch = e.target === searchEl;
        var k = e.key;
        if (e.target && e.target.tagName === 'BUTTON' && (k === ' ' || k === 'Enter')) return;
        // the risk checkbox keeps its own Space (otherwise it could not be ticked from the keyboard)
        if (e.target === warnOk && k === ' ') return;
        if ((k === 'Enter' && (e.ctrlKey || e.metaKey))) { e.preventDefault(); go.click(); return; }
        if (k === 'ArrowDown' || k === 'ArrowUp') {
          e.preventDefault();
          if (inSearch) list.focus({ preventScroll: true });
          var next = cur < 0 ? 0 : cur + (k === 'ArrowDown' ? 1 : -1);
          if (e.shiftKey && cur >= 0) {
            // Shift+arrow: the chat moved onto gets the state of the one where the run started
            if (anchor < 0 || anchor >= view.length) anchor = cur;
            var on = !!picked[view[anchor].id] || anchor === cur;
            if (anchor === cur) set(cur, true);
            moveTo(next);
            set(cur, on);
            sum();
          } else {
            moveTo(next);
            anchor = cur;
          }
          return;
        }
        if (k === 'Home' && !inSearch) { e.preventDefault(); moveTo(0); anchor = cur; return; }
        if (k === 'End' && !inSearch) { e.preventDefault(); moveTo(view.length - 1); anchor = cur; return; }
        if ((k === ' ' && !inSearch) || (k === 'Enter' && !e.shiftKey)) {
          if (cur < 0 && view.length) moveTo(0);
          if (cur < 0) return;
          e.preventDefault();
          toggle(cur);
          anchor = cur;
          return;
        }
        if ((k === 'a' || k === 'A' || k === 'ф' || k === 'Ф') && (e.ctrlKey || e.metaKey) && !inSearch) { e.preventDefault(); allRow.click(); return; }
        // typing anywhere goes to the search
        if (!inSearch && k.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey && k !== ' ') { searchEl.focus(); }
      });
      function sum() {
        var n = count(), l = left(), rows = shown();
        var allOn = rows.length > 0 && rows.every(function (c) { return picked[c.id]; });
        allRow.classList.toggle('on', allOn);
        allRow.hidden = !rows.length;
        allRow.querySelector('small').textContent = rows.length + (q ? ' найдено' : tab === 'p2p' ? ' личных' : ' групп');
        allRow.querySelector('em').textContent = '↑↓ пробел · Shift — несколько · Ctrl+Enter — переслать';
        box.querySelectorAll('.hvf-seg button').forEach(function (b) {
          var t = b.getAttribute('data-t');
          var tot = all.filter(function (c) { return c.p2p === (t === 'p2p'); }).length;
          var on = all.filter(function (c) { return c.p2p === (t === 'p2p') && picked[c.id]; }).length;
          b.querySelector('i').textContent = on ? on + '/' + tot : tot;
        });
        var fit = Math.floor(l / M); // chats that still fit into today's limit, each gets all M messages
        var k = Math.min(n, fit);
        var mins = Math.ceil(k * (S.min + S.max) / 120 + k * (M - 1) * (PART_MIN + PART_MAX) / 120 + Math.floor(k / S.every) * (S.rest_min + S.rest_max) / 120);
        box.querySelector('.hvf-facts').innerHTML =
          '<span>' + ico('clock', 16) + 'пауза ' + S.min + '–' + S.max + ' с</span>' +
          '<span>' + ico('shield', 16) + 'не больше ' + S.hour + ' в час</span>' +
          '<span' + (n > fit ? ' class="bad"' : '') + '>' + ico('check', 16) + 'сегодня можно ещё ' + l + ' из ' + S.limit + (M > 1 ? ' сообщений' : '') + '</span>';
        box.querySelector('.hvf-sum').textContent = !n ? 'Выберите чаты' :
          (n > fit ? 'Уйдёт в ' + k + ' из ' + n + ' (лимит)' : plural(n, 'чат', 'чата', 'чатов')) + (k ? ' · ~' + duration(mins) : '');
        go.querySelector('span').textContent = k ? 'Переслать · ' + k : 'Переслать';
        go.disabled = !k || (warnOk && !warnOk.checked);
      }
      function load() {
        all = chats(groupId);
        if (!all.some(function (c) { return c.p2p; }) && all.length) tab = 'group';
        draw();
      }
      box.querySelectorAll('.hvf-seg button').forEach(function (b) {
        b.addEventListener('click', function () { tab = b.getAttribute('data-t'); cur = -1; anchor = -1; draw(); list.scrollTop = 0; });
      });
      allRow.addEventListener('click', function (e) {
        e.preventDefault();
        var rows = shown();
        var on = rows.every(function (c) { return picked[c.id]; });
        rows.forEach(function (c) { if (on) delete picked[c.id]; else picked[c.id] = c; });
        draw();
      });
      searchEl = box.querySelector('.hvf-search input');
      searchEl.addEventListener('input', function (e) { q = e.target.value; cur = q ? 0 : -1; anchor = cur; draw(); });
      box.querySelector('.hvf-x').addEventListener('click', close);
      box.querySelector('.hvf-cancel').addEventListener('click', close);
      if (warnOk) warnOk.addEventListener('change', function () { box.querySelector('.hvf-warn').classList.toggle('on', warnOk.checked); sum(); });
      go.addEventListener('click', function () {
        if (run && !run.done) return toast('Предыдущая пересылка ещё идёт'); // never two runs at once
        var k = Math.min(count(), Math.floor(left() / M));
        if (!k || (warnOk && !warnOk.checked)) return;
        if (warnOk) { S.warned = true; edit({ warned: true }); }
        var order = all.filter(function (c) { return picked[c.id]; });
        close();
        start(jsons, pv, order);
        if (typeof onGo === 'function') { try { onGo(); } catch (e) {} }
      });
      load();
      // a page that has just opened is still loading its chats: the list fills in as they come
      var tries = 0;
      (function wait() {
        if (!document.contains(box) || tries++ > 40) return;
        var busy = ROOT && ROOT.GroupsStore && ROOT.GroupsStore.isLoading;
        var n = chats(groupId).length;
        if (n !== all.length) load();
        if (busy || !n) setTimeout(wait, 500);
      })();
    });
  }

  // ---------- sending, one chat at a time ----------

  var run = null; // { items, i, stop, done, reason, nextAt, note, open }
  function sleep(r, ms) {
    return new Promise(function (resolve) {
      var end = Date.now() + ms;
      r.nextAt = end;
      (function tick() {
        if (r.stop || Date.now() >= end) { r.nextAt = 0; return resolve(); }
        bar();
        setTimeout(tick, 1000);
      })();
    });
  }
  function sendOne(groupId, json) {
    return new Promise(function (resolve) {
      var uuid = (window.crypto && crypto.randomUUID) ? crypto.randomUUID() : 'h' + Date.now() + Math.random().toString(16).slice(2);
      var t = null;
      function fin(ok, code) {
        if (!pending[uuid]) return;
        delete pending[uuid];
        clearTimeout(t);
        resolve({ ok: ok, code: code });
      }
      pending[uuid] = fin;
      ours[uuid] = true;
      t = setTimeout(function () { fin(false, 'TIMEOUT'); }, 45000);
      try {
        var p = payload(json);
        var can = GD.messaging.canSendMessage ? GD.messaging.canSendMessage({ groupId: groupId, payload: p }) : { result: true };
        if (can && can.result === false) return fin(false, 'NO_RIGHTS:' + (can.error || ''));
        GD.messaging.createNewMessages(groupId, [{ payload: p, clientUuid: uuid }]);
      } catch (e) {
        fin(false, 'EXC:' + (e && e.message || e));
      }
    });
  }

  // between the messages of one chat when several are forwarded: short, like a person sending them one by one
  var PART_MIN = 3, PART_MAX = 7;
  async function start(jsons, pv, order) {
    var M = jsons.length;
    var r = run = { items: order.map(function (c) { return { id: c.id, name: c.name, status: 'wait', error: '' }; }), pv: pv, i: 0, stop: false, done: false, reason: '', nextAt: 0, note: '', open: false };
    edit({ busy: true });
    bar();
    var fails = 0, sent = 0, deferred = {};
    try {
      for (; r.i < r.items.length && !r.stop; r.i++) {
        var it = r.items[r.i];
        // a chat gets all the messages or none: it is not started without room for all of them today
        if (left() < M) { it.status = 'skip'; it.error = 'Дневной лимит аккаунта'; continue; }
        // the chat the user has open now: Gem Space would clear its message field, so it goes last
        if (ROOT.GroupsStore.activeGroupId === it.id) {
          if (!deferred[it.id] && r.i < r.items.length - 1) { deferred[it.id] = 1; r.items.push(r.items.splice(r.i, 1)[0]); r.i--; continue; }
          it.status = 'skip'; it.error = 'Чат был открыт у вас'; continue;
        }
        var res = { ok: false, code: '' };
        for (var part = 0; part < M && !r.stop; part++) {
          var w = hourWait(Date.now());
          if (w > 0) {
            r.note = 'Лимит ' + S.hour + ' в час, продолжу в ' + clock(w);
            await sleep(r, w);
            r.note = '';
            if (r.stop) break;
          } else if (part) {
            r.note = M > 1 ? 'сообщение ' + (part + 1) + ' из ' + M : '';
            await sleep(r, rand(PART_MIN, PART_MAX));
            if (r.stop) break;
          }
          if (!hooked()) {
            r.stop = true;
            r.reason = 'Gem Space изменился во время пересылки, она остановлена. Отправленное раньше дошло.';
            break;
          }
          it.status = 'sending'; bar();
          res = await sendOne(it.id, jsons[part]);
          if (!res.ok) break;
          S.today++; S.recent.push(Date.now());
          edit({ sent: true });
          it.done = part + 1;
        }
        r.note = '';
        if (r.stop && !res.code && (it.done || 0) < M) { if (it.done) { it.status = 'err'; it.error = 'Остановлено: ушло ' + it.done + ' из ' + M; } break; }
        if (res.ok) {
          it.status = 'ok'; fails = 0; sent++;
        } else {
          var code = res.code;
          it.status = 'err';
          var partly = it.done ? ' (ушло ' + it.done + ' из ' + M + ')' : '';
          if (/^NO_RIGHTS/.test(code) || CHAT_ONLY.test(code)) {
            it.error = 'Нельзя писать в этот чат' + partly;
          } else if (/^E_/.test(code)) {
            it.error = why(code) + partly;
            r.stop = true;
            r.reason = why(code) + '. Пересылка остановлена, чтобы не рисковать аккаунтом.';
          } else if (code === 'TIMEOUT') {
            // it may still have gone out: it counts toward the limits, and nothing more is sent blindly
            it.error = 'Gem Space не подтвердил отправку' + partly;
            S.today++; S.recent.push(Date.now());
            edit({ sent: true });
            r.stop = true;
            r.reason = 'Gem Space не подтвердил отправку, пересылка остановлена. Проверьте этот чат и связь.';
          } else {
            it.error = 'Не отправлено' + partly;
            if (++fails >= 2) { r.stop = true; r.reason = 'Две ошибки подряд, пересылка остановлена. Проверьте аккаунт и связь.'; }
          }
        }
        bar();
        if (r.stop || r.i >= r.items.length - 1) break;
        var ms = res.ok ? rand(S.min, S.max) : 5000;
        if (res.ok && sent % S.every === 0) { ms += rand(S.rest_min, S.rest_max); r.note = 'Перерыв после ' + (M > 1 ? plural(sent, 'чата', 'чатов', 'чатов') : sent + ' сообщений'); }
        await sleep(r, ms);
        r.note = '';
      }
    } catch (e) {
      r.reason = 'Ошибка: ' + (e && e.message || e);
    }
    r.items.forEach(function (x) { if (x.status === 'wait' || x.status === 'sending') { x.status = 'skip'; x.error = x.error || 'Остановлено'; } });
    r.done = true;
    r.nextAt = 0;
    edit({ busy: false });
    bar();
  }

  // ---------- one broadcast message, in the background ----------
  // Hivo Space's broadcast (рассылка: lib.rs broadcast_send, Android bcStep, shared/chats.js __gemspaceSend):
  // the text goes to the chat of this exact name through Gem Space's own messaging service, as the forward
  // above sends, so the chat is never opened (nor marked read), nothing is typed and the screen stays as it is.
  // Answers with __gemspaceSent({token, ok, error}), or calls `token` back when it is a function; "E_NOBG"
  // when Gem Space's services are not available here, so Hivo Space sends it the visible way instead.
  function norm(v) { return String(v == null ? '' : v).replace(/[\s​]+/g, ' ').trim(); }
  // the chats of this account with this name, as the chat list shows it (shared/chats.js: at most 80 characters)
  function groupsNamed(name) {
    var out = [];
    try {
      ROOT.GroupsStore.data.forEach(function (g) {
        if (!g || get(g, 'isFake')) return;
        var t = norm(get(g, 'title') || get(g, 'avatarTitle'));
        if (t === name || (name.length === 80 && t.slice(0, 80) === name)) out.push(g);
      });
    } catch (e) {}
    return out;
  }
  // text in a message field of the page: the chat open there has a draft that Gem Space would clear
  function draft() {
    var all = document.querySelectorAll('textarea, [contenteditable="true"], [contenteditable=""], [role="textbox"]');
    for (var i = 0; i < all.length; i++) {
      var el = all[i];
      if (el.closest('[data-test="group-link"], [data-test="groups-navigation"], [data-test="group-search"], [role="dialog"], [data-hovi]')) continue;
      if (norm(el.tagName === 'TEXTAREA' ? el.value : el.textContent)) return true;
    }
    return false;
  }
  function until(test, ms) {
    return new Promise(function (resolve) {
      var t0 = Date.now();
      (function tick() {
        var v = null;
        try { v = test(); } catch (e) {}
        if (v || Date.now() - t0 > ms) return resolve(v);
        setTimeout(tick, 250);
      })();
    });
  }
  // the shape of a plain text message: copied from a real text message the page has loaded (scalars kept,
  // lists emptied, nested objects such as link previews dropped), remembered for pages that have none loaded yet
  var RT_KEY = 'hovi-rt-shape';
  function eachMessage(ms, fn) {
    var src = null;
    ['messages', 'data', 'items', 'list', 'messagesList'].some(function (k) { var v = get(ms, k); if (v && typeof v === 'object') { src = v; return true; } return false; });
    if (!src) return;
    try {
      if (Array.isArray(src)) src.forEach(fn);
      else if (typeof src.forEach === 'function') src.forEach(function (v) { fn(v); });
      else Object.keys(src).forEach(function (k) { fn(src[k]); });
    } catch (e) {}
  }
  function rtShape() {
    var shape = null;
    try {
      ROOT.GroupsStore.data.forEach(function (g) {
        if (shape) return;
        var ms = get(g, 'messagesStore');
        if (!ms) return;
        eachMessage(ms, function (m) {
          if (shape || !m || !m.payload || m.payload.payloadType !== 'RichText' || typeof m.payload.toJSON !== 'function') return;
          var j;
          try { j = plain(m.payload.toJSON()); } catch (e) { return; }
          if (!j || typeof j.text !== 'string') return;
          var out = {};
          Object.keys(j).forEach(function (k) {
            var v = j[k];
            if (Array.isArray(v)) out[k] = [];
            else if (v === null || typeof v !== 'object') out[k] = v;
          });
          shape = out;
        });
      });
    } catch (e) {}
    try {
      if (shape) localStorage.setItem(RT_KEY, JSON.stringify(shape));
      else shape = JSON.parse(localStorage.getItem(RT_KEY) || 'null');
    } catch (e) {}
    return shape && shape.payloadType === 'RichText' ? shape : null;
  }
  function textPayload(body) {
    var p = rtShape() || { payloadType: 'RichText' };
    p = plain(p);
    p.text = body;
    return p;
  }
  // ---------- the open chat for «ИИ» in its header (shared/crm.js): read only ----------

  function openGroup() {
    if (!stores()) return null;
    var id = get(ROOT.GroupsStore, 'activeGroupId');
    var g = id ? ROOT.GroupsStore.getGroupById(id) : null;
    return g || get(ROOT.GroupsStore, 'activeGroup') || null;
  }
  function serverTime(m) { return +get(m, 'expectedServerTime') || +get(m, 'serverTime') || 0; }
  // the last messages, the oldest first; the page itself keeps them in batches, so they are put in order here
  function lastOf(g, n) {
    var out = [];
    eachMessage(get(g, 'messagesStore'), function (m) {
      if (m && m.payload && TYPES[m.payload.payloadType] && !get(m.payload, 'isSystem')) out.push(m);
    });
    return out.sort(function (a, b) { return serverTime(a) - serverTime(b); }).slice(-n);
  }
  function soundType(b, type) {
    var s = String.fromCharCode.apply(null, b.slice(0, 12));
    if (/^RIFF/.test(s)) return 'audio/wav';
    if (/^OggS/.test(s)) return 'audio/ogg';
    if (/^ID3/.test(s) || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0)) return 'audio/mp3';
    if (s.slice(4, 8) === 'ftyp') return 'audio/mp4';
    return /^audio\//.test(type) ? type.split(';')[0] : 'audio/wav';
  }
  window.__hoviOpenChat = {
    id: function () { return String(get(openGroup() || {}, 'id') || ''); },
    // the message field already has the user's own text
    typed: draft,
    messages: function () {
      return lastOf(openGroup(), 30).map(function (m) {
        var j = {};
        try { j = m.payload.toJSON() || {}; } catch (e) {}
        var said = String(j.text || j.comment || j.transcriptionText || '').trim();
        var kind = m.payload.payloadType;
        var u = get(m, 'senderUser');
        return {
          out: !!get(m, 'fromMe'),
          who: String((u && (get(u, 'avatarTitle') || get(u, 'title'))) || '').replace(/\s+/g, ' ').trim().slice(0, 60),
          text: (kind === 'RichText' ? said : '[' + TYPES[kind] + ']' + (said ? ' ' + said : '')).slice(0, 1200),
        };
      }).filter(function (m) { return m.text; });
    },
    voices: function () {
      return lastOf(openGroup(), 200).filter(function (m) { return m.payload.payloadType === 'VoiceMessage' && get(m.payload, 'url'); })
        .slice(-3).reverse().map(function (m) {
          var t = serverTime(m), d = new Date(t < 1e12 ? t * 1000 : t);
          return { m: m, label: (get(m, 'fromMe') ? 'ваше, ' : '') + d.getHours() + ':' + (d.getMinutes() < 10 ? '0' : '') + d.getMinutes() };
        });
    },
    // the words Gem Space already has for it, else the sound: { text } or { mime, audio (base64) }
    voice: function (v) {
      var p = v.m.payload, words = String(get(p, 'transcriptionText') || '').trim();
      if (words) return Promise.resolve({ text: words });
      return fetch(String(p.url)).then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.blob();
      }).then(function (blob) {
        if (blob.size > 10485760) throw new Error('Голосовое слишком длинное: больше 10 МБ');
        if (!blob.size) throw new Error('пусто');
        return blob.arrayBuffer().then(function (buf) {
          var b = new Uint8Array(buf), s = '';
          for (var i = 0; i < b.length; i += 32768) s += String.fromCharCode.apply(null, b.subarray(i, i + 32768));
          return { mime: soundType(b, blob.type), audio: btoa(s) };
        });
      }).catch(function (e) {
        throw /МБ/.test(e && e.message) ? e : new Error('Не получилось взять голосовое со страницы. Попробуйте ещё раз');
      });
    },
  };

  // ---------- group, channel or personal chat, by its name in the list (for «Покинуть группу» / «Удалить чат») ----------

  function kindOf(g) {
    if (get(g, 'isChannel')) return 'channel';
    var type = String(get(g, 'type') || '');
    if (type === 'group.private.single' || get(g, 'isBot') || get(g, 'isSavedMessages')) return 'p2p';
    return /^group\./.test(type) ? 'group' : '';
  }
  function titleOf(g) { return String(get(g, 'title') || get(g, 'avatarTitle') || '').replace(/\s+/g, ' ').trim().slice(0, 80); }
  var kindTry = 0, kindTries = 0;
  function stores() {
    // the chat list asks every second or so: Gem Space's modules are searched at most every 20 s, 15 times
    if (!ROOT && kindTries < 15 && Date.now() - kindTry > 20000) { kindTry = Date.now(); kindTries++; internals(true); }
    return !!(ROOT && ROOT.GroupsStore && ROOT.GroupsStore.data);
  }
  // the signed-in person as other people see them: the name of the profile (not the account's caption in Hivo
  // Space) and the phone number, digits only; null while not known
  window.__hoviMe = function () {
    if (!stores() || !ROOT.UsersStore) return null;
    var me = null;
    try { me = ROOT.UsersStore.Me; } catch (e) {}
    if (!me) return null;
    var digits = String(get(me, 'phone') || '').replace(/\D/g, '');
    var name = String(get(me, 'nickName') || get(me, 'displayName') || '').replace(/[\s\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2064\ufeff]+/g, ' ').trim();
    return { name: Array.from(name).slice(0, 64).join(''), phone: /^\d{8,15}$/.test(digits) ? digits : '' };
  };
  // name -> kind of every chat Gem Space has loaded; two chats of one name with different kinds: not known
  var kindCache = { at: 0, map: null };
  window.__hoviChatKinds = function () {
    if (!stores()) return null;
    if (kindCache.map && Date.now() - kindCache.at < 3000) return kindCache.map;
    var map = Object.create(null);
    try {
      ROOT.GroupsStore.data.forEach(function (g) {
        if (!g || get(g, 'isFake')) return;
        var n = titleOf(g), k = kindOf(g);
        if (!n || !k) return;
        map[n] = map[n] && map[n] !== k ? '?' : k;
      });
    } catch (e) {}
    for (var n in map) if (map[n] === '?') delete map[n];
    kindCache = { at: Date.now(), map: map };
    return map;
  };
  // name -> unread messages of every chat Gem Space has loaded; null while its store is not found or still loads
  var namesCache = { at: 0, map: null };
  window.__hoviChatNames = function () {
    if (!stores() || ROOT.GroupsStore.isLoading) return null;
    if (namesCache.map && Date.now() - namesCache.at < 1000) return namesCache.map;
    var map = Object.create(null), n = 0;
    try {
      ROOT.GroupsStore.data.forEach(function (g) {
        if (!g || get(g, 'isFake')) return;
        var t = titleOf(g).slice(0, 80);
        if (!t) return;
        n++;
        map[t] = (map[t] || 0) + (Number(get(g, 'numberOfUnread')) || (get(g, 'unread') ? 1 : 0));
      });
    } catch (e) { return null; }
    if (!n) return null;
    namesCache = { at: Date.now(), map: map };
    return map;
  };
  // of the chats with this name, the one meant: the open chat (hint.active) or the one whose id is in the
  // row's link (hint.href); with no hint or no match, only a name no other chat has
  function pick(list, hint) {
    if (list.length < 2 || !hint) return list.length === 1 ? list[0] : null;
    var found = list.filter(function (g) {
      var id = String(get(g, 'id') || '');
      if (!id) return false;
      if (hint.active) return id === String(ROOT.GroupsStore.activeGroupId || '');
      return !!hint.href && String(hint.href).split(/[^\w-]+/).indexOf(id) >= 0;
    });
    if (found.length !== 1 && hint.row) return byRow(hint.row, list);
    return found.length === 1 ? found[0] : null;
  }
  // the row's React props carry its chat or the chat's id: from the row up, the nearest props that name exactly
  // one of the chats decide (a list further up may name the open chat, so nearer wins); two at once: none
  function byRow(row, list) {
    var fk = Object.keys(row).filter(function (k) { return /^__reactFiber\$/.test(k); })[0];
    var f = fk && row[fk];
    var ids = list.map(function (g) { return String(get(g, 'id') || ''); });
    for (var up = 0; f && up < 12; up++, f = f.return) {
      var p = f.memoizedProps, hit = {};
      if (!p || typeof p !== 'object') continue;
      for (var k in p) {
        var v = null;
        try { v = p[k]; } catch (e) { continue; }
        var vs = [];
        if (typeof v === 'string') vs.push(v);
        else if (v && typeof v === 'object' && !v.nodeType && !Array.isArray(v)) { try { vs.push(String(v.id), String(v.groupId)); } catch (e) {} }
        vs.forEach(function (x) { var i = ids.indexOf(x); if (i >= 0 && x) hit[i] = 1; });
      }
      var n = Object.keys(hit);
      if (n.length === 1) return list[+n[0]];
      if (n.length > 1) return null;
    }
    return null;
  }
  window.__hoviChatKind = function (name, hint) {
    var m = window.__hoviChatKinds();
    var k = (m && m[String(name || '')]) || '';
    if (k || !hint || !stores()) return k;
    var g = null;
    try { g = pick(groupsNamed(norm(name)), hint); } catch (e) {}
    return g ? kindOf(g) : '';
  };
  // the kind of the chat with this id (a notification names its chat by id: options.data.group)
  window.__hoviChatKindById = function (id) {
    if (!id || !stores()) return '';
    try { var g = ROOT.GroupsStore.getGroupById(String(id)); return g && !get(g, 'isFake') ? kindOf(g) : ''; } catch (e) { return ''; }
  };
  // «Только личные сообщения» (an account's red dot counts personal chats only): unread messages of personal
  // chats, counted as Gem Space counts its own (bundle 2026-12-16, GroupsStore: muted chats skipped, a chat's
  // numberOfUnread, or 1 for a chat marked unread). null while Gem Space's chat store is not found.
  window.__hoviPersonalUnread = function () {
    if (!stores() || ROOT.GroupsStore.isLoading) return null;
    var n = 0;
    try {
      ROOT.GroupsStore.data.forEach(function (g) {
        if (!g || get(g, 'isFake') || get(g, 'muted') || kindOf(g) !== 'p2p') return;
        var c = Number(get(g, 'numberOfUnread')) || 0;
        n += c > 0 ? c : get(g, 'unread') ? 1 : 0;
      });
    } catch (e) { return null; }
    return n;
  };

  // ---------- «Прочитано» / «Прочитать все» of "Все чаты", through Gem Space itself ----------
  // Gem Space's own menu item «Отметить прочитанным» (bundle, 2026-12-16): group.markGroupsAsUnread([id], false) for
  // a chat marked unread, then messaging.confirmReadMessages({groupId, messageId}) of its last message.
  // Two chats of one name: both, the list shows them as one row. Answers how many chats it took on.
  var readQueue = Promise.resolve();
  window.__hoviRead = function (names) {
    if (!internals(true) || !GD.messaging || typeof GD.messaging.confirmReadMessages !== 'function') return -1;
    var n = 0;
    (Array.isArray(names) ? names : []).slice(0, 500).forEach(function (name) {
      groupsNamed(norm(name)).forEach(function (g) {
        var id = get(g, 'id');
        if (!id || !(get(g, 'unread') || Number(get(g, 'numberOfUnread')) > 0)) return;
        n++;
        // one after another with a pause: hundreds of requests at once would look like a flood
        readQueue = readQueue.then(function () {
          var last = get(g, 'lastMessage');
          if (get(g, 'unread') && GD.group && GD.group.markGroupsAsUnread) GD.group.markGroupsAsUnread([id], false);
          if (last && last.unread) GD.messaging.confirmReadMessages({ groupId: id, messageId: last.id });
        }).catch(function () {}).then(function () { return new Promise(function (ok) { setTimeout(ok, 150); }); });
      });
    });
    return n;
  };

  // ---------- «Покинуть группу» (leave, then the chat is deleted) and «Удалить чат», through Gem Space itself ----------
  // Gem Space's own menu (bundle, 2026-12-16): «Покинуть группу» = group.leaveGroup({groupId}), shown only when
  // !withoutMe && !isOwner && isChatGroup && usersCount > 1; «Удалить группу» = group.deleteGroup({groupId}) for the
  // owner (deletes it for everyone); «Удалить чат» of a personal chat = group.leaveGroup. Both answer {error}.
  // After leaving an open group Gem Space keeps it in the list as a guest: group.removeGroupLocally takes it out.
  function groupApi() {
    var g = GD && GD.group;
    return g && typeof g.leaveGroup === 'function' && typeof g.deleteGroup === 'function' ? g : null;
  }
  async function call(fn, id) {
    try {
      var r = await Promise.resolve(fn({ groupId: id }));
      return r && r.error ? String(r.error).slice(0, 160) : '';
    } catch (e) { return String((e && (e.code || e.message)) || e || 'ошибка').slice(0, 160); }
  }
  var goneBusy = false;
  window.__hoviGone = function (name, kind, token, hint) {
    function answer(ok, error) {
      try {
        if (typeof token === 'function') token(ok, error || '');
        else if (window.__gemspaceSent) window.__gemspaceSent({ token: token, ok: ok, error: error || '' });
      } catch (e) {}
    }
    name = norm(name);
    if (goneBusy) return answer(false, 'Подождите, предыдущий чат ещё удаляется');
    if (!internals(true) || !groupApi()) return answer(false, 'Gem Space изменился: сделайте это в меню ⋮ чата');
    goneBusy = true;
    (async function () {
      var list = await until(function () { var l = groupsNamed(name); return l.length && !ROOT.GroupsStore.isLoading ? l : null; }, 15000);
      if (!list) return answer(false, 'Чат «' + name + '» не найден в Gem Space');
      var g = pick(list, hint);
      if (!g) return answer(false, 'Два чата с именем «' + name + '»: откройте нужный и выйдите через меню ⋮ в нём');
      var api = groupApi(), id = get(g, 'id'), real = kindOf(g);
      var owner = !!get(g, 'isOwner'), users = Number(get(g, 'usersCount'));
      var alone = isFinite(users) && users <= 1;
      function present() { try { return !!ROOT.GroupsStore.getGroupById(id); } catch (e) { return false; } }
      var err = '';
      if (real === 'p2p') {
        err = await call(api.leaveGroup, id);
        if (err) return answer(false, 'Gem Space не дал удалить чат: ' + err);
      } else if (owner && alone) {
        // the owner and nobody else in it: deleting the group touches nobody
        err = await call(api.deleteGroup, id);
        if (err) return answer(false, 'Gem Space не дал удалить «' + name + '»: ' + err);
      } else if (owner) {
        // deleting would remove it for every member: never done from here
        return answer(false, 'Вы владелец «' + name + '»' + (isFinite(users) ? ' (участников: ' + users + ')' : '') +
          '. Владелец не может просто выйти: передайте права другому участнику в Gem Space или удалите группу там');
      } else {
        err = await call(api.leaveGroup, id);
        if (err) return answer(false, 'Gem Space не дал покинуть «' + name + '»: ' + err);
      }
      // an open group or channel stays in Gem Space's list as a guest: it is taken out of the list too
      if (present() && typeof api.removeGroupLocally === 'function') {
        try { api.removeGroupLocally({ groupId: id }); } catch (e) {}
      }
      answer(true, '');
    })().catch(function (e) { answer(false, String((e && e.message) || e)); }).then(function () { goneBusy = false; });
  };

  // ---------- photos and files of a broadcast ----------
  // Hivo Space hands a file's bytes over once per page, in base64 parts (__hoviBcPart; on iPhone the file itself
  // comes with the message). Each file is put on Gem Space's server once, with Gem Space's own uploader, and then
  // goes to every chat by its address, the way a forwarded file does.
  var FILE_WAIT = 60000, FILE_RATE = 50; // ms for each upload, plus a millisecond per 50 bytes (50 KB a second)
  var bcFiles = {}; // file id -> { parts, size, up: promise of the payload }
  window.__hoviBcPart = function (id, b64, first, last) {
    try {
      var f = first ? (bcFiles[id] = { parts: [], ready: false, up: null }) : bcFiles[id];
      if (!f || f.ready) return;
      var bin = atob(b64), a = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i);
      f.parts.push(a);
      f.ready = !!last;
    } catch (e) { delete bcFiles[id]; }
  };
  function limited(p, ms, what) {
    return new Promise(function (ok, no) {
      var t = setTimeout(function () { no(new Error(what)); }, ms);
      p.then(function (v) { clearTimeout(t); ok(v); }, function (e) { clearTimeout(t); no(e); });
    });
  }
  function shape(file) {
    var url = URL.createObjectURL(file), kind = file.type.split('/')[0];
    var end = function (v) { URL.revokeObjectURL(url); return v; };
    if (kind === 'image' && file.type !== 'image/svg+xml') {
      return limited(new Promise(function (ok, no) {
        var im = new Image();
        im.onload = function () { ok({ payloadType: 'Image', graphicSize: { width: im.naturalWidth, height: im.naturalHeight } }); };
        im.onerror = no;
        im.src = url;
      }), 20000, 'image').then(end, function () { return end(null); });
    }
    if (kind === 'video') {
      return limited(new Promise(function (ok, no) {
        var v = document.createElement('video');
        v.muted = true; v.playsInline = true; v.preload = 'auto';
        v.onerror = no;
        v.onloadeddata = function () { v.onloadeddata = null; v.currentTime = 0.01; };
        v.onseeked = function () {
          if (!v.videoWidth || !v.videoHeight) return no(new Error('video'));
          var c = document.createElement('canvas');
          c.width = v.videoWidth; c.height = v.videoHeight;
          c.getContext('2d').drawImage(v, 0, 0);
          c.toBlob(function (b) { ok({ payloadType: 'Video', graphicSize: { width: c.width, height: c.height }, duration: v.duration, thumb: b }); v.removeAttribute('src'); v.load(); }, 'image/jpeg', 0.8);
        };
        v.src = url;
      }), 20000, 'video').then(end, function () { return end(null); });
    }
    return Promise.resolve(end(null));
  }
  // what goes into the message: the same fields as Gem Space's own Image / Video / File payloads, already uploaded
  function uploadOne(x) {
    var f = bcFiles[x.id] || (bcFiles[x.id] = { parts: [], ready: true, up: null });
    if (f.up) return f.up;
    var up = uploader();
    var file = new File(x.blob ? [x.blob] : f.parts, x.name, { type: x.mime || 'application/octet-stream' });
    var ms = FILE_WAIT + file.size / FILE_RATE;
    f.up = (async function () {
      var lim = GD.premium && GD.premium.checkFilesSizeLimit ? GD.premium.checkFilesSizeLimit([file]) : null;
      if (lim && lim.result === false) throw new Error('файл больше, чем Gem Space разрешает этому аккаунту');
      var sh = await shape(file);
      var put = await limited(up.uploadFileWithUrl(file, x.name, file.type), ms, 'время загрузки вышло');
      if (!put || !put.publicUrl) throw new Error('нет адреса файла');
      var p = { payloadType: 'File', fileName: x.name, fileSize: file.size, mimeType: file.type, url: put.publicUrl, uploaded: true };
      if (sh) {
        p.payloadType = sh.payloadType; p.graphicSize = sh.graphicSize;
        if (sh.duration) p.duration = sh.duration;
        if (sh.thumb) {
          try { p.previewUrl = (await limited(up.uploadFileWithUrl(sh.thumb, 'thumbnail-' + x.name + '.jpg', 'image/jpeg'), FILE_WAIT, 'thumb')).publicUrl; }
          catch (e) { p = { payloadType: 'File', fileName: x.name, fileSize: file.size, mimeType: file.type, url: put.publicUrl, uploaded: true }; }
        }
      }
      f.parts = []; // it is on the server now
      return p;
    })();
    // a failed upload is tried anew with the next chat
    f.up.catch(function () { f.up = null; });
    return f.up;
  }
  // one file: the text is its caption; several: the text first, then the files, as Gem Space's own window sends them
  function withFiles(body, ups) {
    if (ups.length === 1) return [Object.assign({}, ups[0], { comment: body })];
    return (body ? [textPayload(body)] : []).concat(ups.map(function (u) { return Object.assign({}, u, { comment: '' }); }));
  }

  // Files of «Черновик» (Windows, lib.rs files_insert) for the open chat: into Gem Space's own window for sending
  // files, as if they were dropped on the chat, so that several photos go as one album. What is in the message field
  // becomes their caption there. The user sends them. "E_FILES" = this page has not got their bytes yet.
  window.__hoviPutFiles = function (files, token) {
    function answer(ok, error) {
      try { if (window.__gemspaceSent) window.__gemspaceSent({ token: token, ok: ok, error: error || '' }); } catch (e) {}
    }
    try {
      if (!internals(true) || typeof GD.messaging.sendFiles !== 'function') return answer(false, 'Gem Space изменился, файлы сейчас не вставить. Скопируйте их и вставьте в чат: Ctrl+V');
      var id = ROOT.GroupsStore.activeGroupId, g = id && ROOT.GroupsStore.getGroupById(id);
      if (!g || !window.__hoviCanWrite || !window.__hoviCanWrite()) return answer(false, 'Откройте чат, в который вставить файлы');
      if (get(g, 'canSendMessages') === false || get(g, 'blockedByMe') || get(g, 'blockedMe')) return answer(false, 'Нельзя писать в этот чат');
      var open = function () { var p = get(get(ROOT, 'App'), 'popups'), d = p && get(p, 'data'); return d ? d.length : 0; };
      if (open()) return answer(false, 'В Gem Space уже открыто окно. Закройте его и нажмите ещё раз');
      if (files.some(function (f) { return !(bcFiles[f.id] && bcFiles[f.id].ready); })) return answer(false, 'E_FILES');
      var list = files.map(function (f) {
        var file = new File(bcFiles[f.id].parts, f.name, { type: f.mime || 'application/octet-stream' });
        delete bcFiles[f.id];
        return file;
      });
      GD.messaging.sendFiles({ groupId: id, files: list });
      answer(true, '');
    } catch (e) { answer(false, 'Ошибка: ' + ((e && e.message) || e)); }
  };

  // ---------- «По номерам»: is there a Gem Space account with this phone number, and a chat with it ----------
  // Gem Space finds a person by number only through its window «Новый контакт» (bundle 7.3.1, 2026-12-25):
  // relationships.updatePhoneBook adds the number to the contacts and answers with the accounts found. So the
  // contacts are read first, and whoever was not among them is taken out again. That window says «ещё не
  // присоединился» to any error too; here an error is an error.
  // A chat to a number has the name "tel:<digits>#<user id>#<name>" in a broadcast: the id is the same for every
  // account, so the sending account neither asks again nor touches its contacts.
  var API = null, MAKE = null;
  function moduleWith(re, take) {
    var req = null;
    try {
      var key = Object.keys(window).filter(function (k) { return /^webpackChunk/.test(k); })[0];
      window[key].push([['hovi-phone-' + Date.now()], {}, function (r) { req = r; }]);
    } catch (e) {}
    if (!req || !req.m) return null;
    for (var id in req.m) {
      var src = '';
      try { src = Function.prototype.toString.call(req.m[id]); } catch (e) { continue; }
      if (!re.every(function (r) { return r.test(src); })) continue;
      var v = null;
      try { v = take(req(id)); } catch (e) {}
      if (v) return v;
    }
    return null;
  }
  function relations() {
    return API || (API = moduleWith([/updatePhoneBook:\(\)=>/, /getFriendsData:\(\)=>/], function (m) {
      var r = m.default && m.default.relationships;
      return r && ['updatePhoneBook', 'getFriendsData', 'removeContact', 'updateContactName'].every(function (k) { return typeof r[k] === 'function'; }) ? r : null;
    }));
  }
  function maker() {
    return MAKE || (MAKE = moduleWith([/createGroupAndInvite:\(\)=>/], function (m) {
      return typeof m.createGroupAndInvite === 'function' ? m.createGroupAndInvite : null;
    }));
  }
  function codeOf(e) { return String((e && (e.message || e.code)) || e || 'ошибка').replace(/\s+/g, ' ').slice(0, 160); }
  var friends = null; // { at, byId: { id: { name, phone } } }, the contacts as Gem Space's server has them
  async function readFriends(rel) {
    if (friends && Date.now() - friends.at < 600000) return friends.byId;
    var r = await limited(Promise.resolve(rel.getFriendsData()), 20000, 'TIMEOUT');
    if (!r || !Array.isArray(r.users)) throw new Error('список контактов не прочитан');
    var byId = {};
    r.users.forEach(function (u) { if (u && u.id) byId[u.id] = { name: String(u.contactName || ''), phone: String(u.phone || '').replace(/\D/g, ''), user: String(u.userName || '') }; });
    friends = { at: Date.now(), byId: byId };
    return byId;
  }
  var phoneBusy = false;
  // answers ok + '' = no account (or it is hidden), ok + {"id","name","kept"} = found; "me" = the account's own number.
  // kept: it could not be taken out of the contacts again.
  window.__hoviPhone = function (phone, token) {
    function answer(ok, error) {
      phoneBusy = false;
      try {
        if (typeof token === 'function') token(ok, error || '');
        else if (window.__gemspaceSent) window.__gemspaceSent({ token: token, ok: ok, error: error || '' });
      } catch (e) {}
    }
    phone = String(phone || '').replace(/\D/g, '');
    if (phoneBusy) { try { if (typeof token === 'function') token(false, 'Предыдущий номер ещё проверяется'); else window.__gemspaceSent({ token: token, ok: false, error: 'Предыдущий номер ещё проверяется' }); } catch (e) {} return; }
    if (!/^\d{8,15}$/.test(phone)) return answer(false, 'Это не похоже на номер');
    if (!internals(true) || !relations()) return answer(false, 'E_NOTEL: Gem Space изменился, проверка номеров сейчас недоступна');
    phoneBusy = true;
    (async function () {
      var rel = relations();
      var me = await until(function () { return get(ROOT.UsersStore, 'Me'); }, 10000);
      if (String(get(me || {}, 'phone') || '').replace(/\D/g, '') === phone) return answer(true, 'me');
      var known = await readFriends(rel);
      for (var id in known) if (known[id].phone === phone) return answer(true, JSON.stringify({ id: id, name: known[id].name || known[id].user }));
      var res = await limited(Promise.resolve(rel.updatePhoneBook({ added: [{ contactName: '+' + phone, contactPhone: phone, inAppContact: true }], last: true })), 30000, 'TIMEOUT');
      if (!Array.isArray(res)) throw new Error('непонятный ответ');
      var u = res[0];
      if (!u || !u.id) return answer(true, '');
      if (String(u.id) === String(get(me || {}, 'id') || '')) return answer(true, 'me');
      var was = known[u.id], kept = false;
      try {
        // a contact whose number is hidden from us: the name the user gave it comes back
        if (was) { if (was.name) await limited(Promise.resolve(rel.updateContactName({ contactUserId: u.id, contactName: was.name })), 20000, 'TIMEOUT'); }
        else await limited(Promise.resolve(rel.removeContact({ contactUserId: u.id })), 20000, 'TIMEOUT');
      } catch (e) { kept = true; }
      var name = was && was.name ? was.name : norm(u.userName || (u.nickName ? '@' + u.nickName : ''));
      answer(true, JSON.stringify({ id: String(u.id), name: name.replace(/#/g, '').slice(0, 60), kept: kept }));
    })().catch(function (e) {
      var c = codeOf(e);
      answer(false, /LIMIT|TOO_MANY|ATTEMPTS|RISK|429/.test(c) ? 'E_STOP: ' + why(c) : c === 'TIMEOUT' ? 'Gem Space не ответил' : 'Ошибка Gem Space: ' + c);
    });
  };
  // the personal chat with this person, made if there is none yet, without opening it on the page. The steps are
  // Gem Space's own (group.createGroupAndInvite), which would only answer null where the server says why not.
  async function chatWith(id) {
    var g = ROOT.GroupsStore.findGroupByUserId && ROOT.GroupsStore.findGroupByUserId(id);
    if (g) return g;
    var make = maker(), me = get(get(ROOT.UsersStore, 'Me'), 'id');
    if (!make || !me || typeof ROOT.GroupsStore.merge !== 'function' || !GD.group || typeof GD.group.addCounters !== 'function') throw new Error('E_NOTEL');
    var r = await limited(Promise.resolve(make({ members: [me, id], type: 'group.private.single' })), 30000, 'TIMEOUT');
    var who = r.group.opponent || r.group.botOpponent;
    if (who) ROOT.UsersStore.add([who]);
    ROOT.GroupsStore.merge([r.group]);
    if (r.counter) await GD.group.addCounters([r.counter]);
    g = ROOT.GroupsStore.getGroupById(r.group.groupResponse.id);
    if (!g) throw new Error('E_NOTEL');
    return g;
  }
  // why a chat with a new person was not made or its first message not taken: '' = nothing special about new people
  function newChatError(code) {
    if (/P2P_GROUP_LIMIT/.test(code)) return 'E_NEWCHATS: Дневной лимит Gem Space на новые чаты';
    if (/NO_RIGHTS|PERMISSION|FORBIDDEN|BLOCKED|PRIVACY/.test(code)) return 'E_CLOSED: Человек не принимает сообщения от незнакомых';
    return '';
  }

  var bgBusy = false;
  // `files` (may be missing): [{ id, name, mime, size, blob? }]; "E_FILES" = this page has not got their bytes yet
  // `since` (a repeat, may be missing): when our first message went; "E_ANSWERED" = somebody wrote after it
  window.__hoviSendBg = function (name, body, token, files, since) {
    files = Array.isArray(files) ? files : [];
    function answer(ok, error) {
      try {
        if (typeof token === 'function') token(ok, error || '');
        else if (window.__gemspaceSent) window.__gemspaceSent({ token: token, ok: ok, error: error || '' });
      } catch (e) {}
    }
    name = String(name || ''); body = String(body || '').replace(/\r\n?/g, '\n');
    if (!name || !(body.trim() || files.length)) return answer(false, 'Пустой текст');
    if (bgBusy) return answer(false, 'Предыдущее сообщение ещё отправляется');
    if (run && !run.done) return answer(false, 'В этом аккаунте идёт пересылка без имени');
    var tel = /^tel:\d{8,15}#([^#]+)#/.exec(name);
    if (/^tel:/.test(name) && !tel) return answer(false, 'Номер не проверен');
    if (!internals(true)) return answer(false, (tel ? 'E_NOTEL' : 'E_NOBG') + ': Gem Space изменился, отправка в фоне недоступна');
    if (files.length && !uploader()) return answer(false, 'E_NOFILES: Gem Space изменился, файлы сейчас не отправить');
    if (files.some(function (f) { return !f.blob && !(bcFiles[f.id] && bcFiles[f.id].ready); })) return answer(false, 'E_FILES');
    // files of an earlier broadcast are not kept
    if (files.length) Object.keys(bcFiles).forEach(function (id) { if (!files.some(function (f) { return f.id === id; })) delete bcFiles[id]; });
    function done(ok, error) { bgBusy = false; answer(ok, error); }
    bgBusy = true;
    (async function () {
      // a page that has just opened may still be loading its chats
      var g = null;
      if (tel) {
        if (!await until(function () { return ROOT.GroupsStore.data && !ROOT.GroupsStore.isLoading && get(get(ROOT.UsersStore, 'Me'), 'id'); }, 15000)) return done(false, 'Чат не найден в списке');
        try { g = await chatWith(tel[1]); } catch (e) {
          var c = codeOf(e);
          if (c === 'TIMEOUT') return done(false, 'Страница не ответила');
          return done(false, newChatError(c) || (/^E_NOTEL/.test(c) ? 'E_NOTEL: Gem Space изменился, рассылка по номерам сейчас недоступна' : /^E_/.test(c) ? c + ': ' + why(c) : 'Чат не создан: ' + c));
        }
      }
      var found = g ? [g] : await until(function () {
        var l = groupsNamed(name);
        return l.length && !ROOT.GroupsStore.isLoading ? l : null;
      }, 15000) || groupsNamed(name);
      if (!found.length) return done(false, 'Чат не найден в списке');
      if (found.length > 1) return done(false, 'E_DUP: Два чата с именем «' + name + '» — откройте нужный и вставьте вручную');
      g = found[0];
      if (get(g, 'canSendMessages') === false || get(g, 'blockedByMe') || get(g, 'blockedMe')) return done(false, tel ? newChatError('BLOCKED') : 'Нельзя писать в этот чат');
      if (since > 0 && writtenSince(g, since)) return done(false, 'E_ANSWERED: В чате уже есть новое сообщение');
      if (ROOT.GroupsStore.activeGroupId === get(g, 'id') && draft()) return done(false, 'В поле уже есть черновик, чат пропущен');
      if (!hooked()) return done(false, (tel ? 'E_NOTEL' : 'E_NOBG') + ': Gem Space изменился, отправка в фоне недоступна');
      var msgs = [textPayload(body)], went = 0;
      if (files.length) {
        var ups = [];
        for (var i = 0; i < files.length; i++) {
          try { ups.push(await uploadOne(files[i])); }
          catch (e) { return done(false, 'Файл «' + files[i].name + '» не загрузился: ' + (e && e.message || e)); }
        }
        if (!hooked()) return done(false, 'E_NOFILES: Gem Space изменился, файлы сейчас не отправить');
        msgs = withFiles(body, ups);
      }
      var res = { ok: false, code: '' };
      for (; went < msgs.length; went++) {
        if (went) await new Promise(function (ok) { setTimeout(ok, rand(0.8, 1.8)); });
        res = await sendOne(get(g, 'id'), msgs[went]);
        if (!res.ok) break;
      }
      // a number's chat has a name now: «Автоповтор» goes by it
      if (res.ok) return done(true, tel ? titleOf(g) : '');
      // some of it reached the chat: it is never sent there again, and the run stops
      if (went) return done(false, 'TIMEOUT: ушло не всё (' + went + ' из ' + msgs.length + '), проверьте чат');
      var code = String(res.code || '');
      if (tel && newChatError(code)) return done(false, newChatError(code));
      if (code === 'TIMEOUT') return done(false, 'TIMEOUT: Gem Space не подтвердил отправку, сообщение могло уйти');
      if (/^NO_RIGHTS/.test(code) || CHAT_ONLY.test(code)) return done(false, 'Нельзя писать в этот чат (' + code + ')');
      if (/^E_/.test(code)) return done(false, code + ': ' + why(code));
      done(false, 'Не отправлено: ' + code);
    })().catch(function (e) {
      done(false, 'Ошибка: ' + (e && e.message || e));
    });
  };

  // the progress card: built once per run and then only updated, so "Стоп" stays the same element (a click
  // or keyboard focus on it is never lost to the redraw every second) and the list keeps its scroll
  function bar() {
    var el = document.querySelector('.hvf-bar');
    if (!run) { if (el) el.remove(); return; }
    css();
    if (!el) {
      el = document.createElement('div');
      el.className = 'hvf-bar';
      el.setAttribute('data-hovi', '1');
      el.setAttribute('role', 'region');
      el.setAttribute('aria-label', 'Пересылка без имени');
      el.innerHTML = '<div class="hvf-head"><span class="hvf-tt"><b>Пересылка без имени</b><small></small></span>' +
        '<button type="button" class="hvf-min" aria-expanded="true"></button>' +
        '<button type="button" class="hovi-btn hvf-stop">Стоп</button></div>' +
        '<div class="hvf-prog"></div><div class="hvf-reason" hidden></div>' +
        '<button type="button" class="hovi-btn link hvf-more" aria-expanded="false"></button><div class="hvf-items" hidden></div>';
      el.querySelector('.hvf-stop').addEventListener('click', function () {
        if (!run) return;
        if (run.done) { run = null; bar(); return; }
        run.stop = true;
        if (!run.reason) run.reason = 'Остановлено вами';
        bar();
      });
      el.querySelector('.hvf-more').addEventListener('click', function () { if (run) { run.open = !run.open; bar(); } });
      el.querySelector('.hvf-min').addEventListener('click', function () { if (run) { run.min = !run.min; bar(); } });
      document.body.appendChild(el);
    }
    barShown();
    el.classList.toggle('min', !!run.min);
    var mb = el.querySelector('.hvf-min');
    mb.textContent = run.min ? '▴' : '▾';
    mb.title = run.min ? 'Развернуть' : 'Свернуть';
    mb.setAttribute('aria-label', mb.title);
    mb.setAttribute('aria-expanded', run.min ? 'false' : 'true');
    var items = run.items, total = items.length;
    var n = function (s) { return items.filter(function (x) { return x.status === s; }).length; };
    var ok = n('ok'), bad = n('err'), skip = n('skip');
    var wait = run.nextAt ? Math.max(0, Math.ceil((run.nextAt - Date.now()) / 1000)) : 0;
    var line = run.done
      ? 'Готово: отправлено ' + ok + ' из ' + total + (bad ? ', ошибок ' + bad : '') + (skip ? ', пропущено ' + skip : '')
      : run.stop ? 'Останавливаю… отправлено ' + ok + ' из ' + total
      : 'Отправлено ' + ok + ' из ' + total + (bad ? ', ошибок ' + bad : '') +
        (run.note ? ' · ' + run.note : '') + (wait ? ' · следующее через ' + (wait >= 120 ? Math.ceil(wait / 60) + ' мин' : wait + ' с') : ' · отправляется…');
    el.querySelector('.hvf-tt small').textContent = line;
    var btn = el.querySelector('.hvf-stop');
    btn.textContent = run.done ? 'Закрыть' : 'Стоп';
    btn.disabled = !run.done && run.stop;
    // the parts of the bar are kept and only their width changes, so the bar grows smoothly (motion layer)
    var prog = el.querySelector('.hvf-prog');
    [['ok', ok], ['bad', bad], ['skip', skip]].forEach(function (x) {
      var sp = prog.querySelector('.' + x[0]);
      if (!sp) { sp = document.createElement('span'); sp.className = x[0]; prog.appendChild(sp); }
      sp.style.width = (total ? x[1] / total * 100 : 0) + '%';
    });
    var reason = el.querySelector('.hvf-reason');
    reason.hidden = !run.reason;
    reason.textContent = run.reason || '';
    var more = el.querySelector('.hvf-more');
    more.textContent = run.open ? 'Скрыть список' : 'Показать список';
    more.setAttribute('aria-expanded', run.open ? 'true' : 'false');
    var box = el.querySelector('.hvf-items');
    box.hidden = !run.open;
    if (run.open) {
      var html = items.map(function (x) {
        return '<div class="hvf-it ' + x.status + '"><i>' + ({ ok: '✓', err: '!', skip: '–', sending: '…', wait: '' }[x.status]) + '</i><span>' + esc(x.name) + '</span>' + (x.error ? '<small>' + esc(x.error) + '</small>' : '') + '</div>';
      }).join('');
      if (box.__html !== html) { box.innerHTML = html; box.__html = html; }
    }
  }
  // Gem Space's own window (another dialog) is open: the card steps aside until it closes
  var barHidden = false;
  function barShown() {
    var el = document.querySelector('.hvf-bar');
    if (!el) { barHidden = false; return; }
    var ds = document.querySelectorAll('[role="dialog"],[role="alertdialog"],[aria-modal="true"]');
    var over = false;
    for (var i = 0; i < ds.length && !over; i++) over = !ds[i].closest('[data-hovi]') && ds[i].getClientRects().length > 0;
    barHidden = over;
    el.style.display = over ? 'none' : '';
  }

  // the page is closed or reloaded in the middle: Hivo Space may put the account to sleep again
  window.addEventListener('pagehide', function () { if (run && !run.done) edit({ busy: false }); });

  function css() {
    if (ui()) ui().css();
    if (document.getElementById('hovi-fwd-css')) return;
    var st = document.createElement('style');
    st.id = 'hovi-fwd-css';
    st.textContent = [
      '.hovi-modal.hvf-modal{display:flex;flex-direction:column;width:min(560px,94vw);height:min(880px,94vh);max-height:none;padding:0;overflow:hidden;border-radius:16px}',
      '.hvf-top{display:flex;align-items:center;gap:12px;padding:14px 16px 10px 20px}',
      '.hvf-badge{display:grid;place-items:center;width:38px;height:38px;flex-shrink:0;border-radius:50%;color:#fff;background:linear-gradient(135deg,#8c6df2,#ff4d4d)}',
      '.hvf-ttl{flex:1;min-width:0}.hvf-ttl h3{margin:0 !important}',
      '.hvf-ttl small{display:block;color:var(--base-80,#65636b);font:var(--font-subtitle-4,13px/18px Roboto,Arial,sans-serif)}',
      '.hvf-x{display:grid;place-items:center;width:36px;height:36px;border:0;border-radius:50%;background:none;color:var(--base-80,#65636b);cursor:pointer}',
      '.hvf-x:hover{background:var(--base-20,#edecee)}',
      '.hvf-msg{display:flex;justify-content:flex-end;margin:0 20px 10px;padding:8px;border-radius:12px;background:var(--base-17,#f3f3f3)}',
      '.hvf-bubble{max-width:85%;padding:8px 12px;border-radius:14px 14px 4px 14px;background:var(--brand-secondary-40,#8c6df2);color:#fff;font:var(--font-body-4,14px/20px Roboto,Arial,sans-serif)}',
      '.hvf-bubble b{display:block;font-size:12px;opacity:.8;font-weight:500}',
      '.hvf-txt{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;white-space:pre-wrap;word-break:break-word}',
      '.hvf-tools{display:flex;gap:8px;margin:0 20px 4px}',
      '.hvf-seg{display:flex;flex-shrink:0;padding:3px;border-radius:12px;background:var(--base-20,#edecee)}',
      '.hvf-seg button{display:flex;align-items:center;gap:6px;height:34px;padding:0 12px;border:0;border-radius:9px;background:none;color:var(--base-80,#65636b);',
      'font:var(--font-subtitle-3,500 13px/18px Roboto,Arial,sans-serif);cursor:pointer}',
      '.hvf-seg button.on{background:var(--base-10,#fff);color:var(--base-110,#1f1f21);box-shadow:0 1px 4px #0000002a}',
      '.hvf-seg i{font-style:normal;padding:0 6px;border-radius:8px;background:var(--base-30,#e7e6e8);font-size:12px;line-height:18px}',
      '.hvf-seg button.on i{background:var(--brand-secondary-40,#8c6df2);color:#fff}',
      '.hvf-search{flex:1;display:flex !important;align-items:center;gap:8px;margin:0 !important;padding:0 12px;border-radius:12px;background:var(--base-20,#edecee);color:var(--base-80,#65636b) !important}',
      '.hovi-modal .hvf-search input{flex:1;padding:0 !important;height:40px;background:none !important;border:0 !important;border-radius:0}',
      '.hvf-all{display:flex !important;align-items:center;gap:10px;margin:0 !important;padding:6px 26px 6px 30px;color:var(--base-110,#1f1f21) !important;cursor:pointer;font:inherit !important}',
      '.hvf-all[hidden]{display:none !important}',
      '.hvf-all .hvf-cb{order:3}.hvf-all b{font:var(--font-subtitle-3,500 13px/18px Roboto,Arial,sans-serif)}',
      '.hvf-all small{flex:1;color:var(--base-80,#65636b);font:var(--font-subtitle-4,13px/18px Roboto,Arial,sans-serif)}',
      '.hvf-list{flex:1;min-height:120px;overflow:auto;padding:0 10px;border-top:1px solid var(--base-120_08,#1c1b1e14);border-bottom:1px solid var(--base-120_08,#1c1b1e14)}',
      '.hvf-row{display:flex !important;align-items:center;gap:10px;margin:0 !important;padding:5px 10px;border-radius:10px;color:var(--base-110,#1f1f21) !important;font:inherit !important;cursor:pointer}',
      '.hvf-row:hover{background:var(--base-17,#f3f3f3)}',
      '.hvf-list:focus{outline:none}',
      '.hvf-row.cur{box-shadow:inset 0 0 0 2px var(--brand-secondary-40,#8c6df2)}',
      '.hvf-keys{flex-shrink:0;margin-inline-end:6px;font-style:normal;color:var(--base-80,#65636b);opacity:.75;font:12px/16px var(--primary-font-family,Roboto,Arial,sans-serif)}',
      '.hvf-row.on{background:color-mix(in srgb,var(--brand-secondary-40,#8c6df2) 12%,transparent)}',
      // chosen chats next to each other make one block
      '.hvf-row.on+.hvf-row.on{border-top-left-radius:0;border-top-right-radius:0}',
      '.hvf-row.on:has(+.hvf-row.on){border-bottom-left-radius:0;border-bottom-right-radius:0}',
      '.hvf-ava{display:grid;place-items:center;width:34px;height:34px;flex-shrink:0;border-radius:50%;overflow:hidden;color:#fff;font:600 13px/1 Roboto,Arial,sans-serif}',
      '.hvf-ava img{width:100%;height:100%;object-fit:cover}',
      '.hvf-who{flex:1;min-width:0}',
      '.hvf-who b{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font:500 14px/19px var(--primary-font-family,Roboto,Arial,sans-serif)}',
      '.hvf-who small{display:block;color:var(--base-80,#65636b);font:12px/16px var(--primary-font-family,Roboto,Arial,sans-serif)}',
      '.hvf-cb{position:relative;width:22px;height:22px;flex-shrink:0;box-sizing:border-box;border:2px solid var(--base-50,#a9a8ad);border-radius:50%;transition:all .15s}',
      '.on>.hvf-cb,.hvf-warn.on .hvf-cb{border-color:var(--brand-secondary-40,#8c6df2);background:var(--brand-secondary-40,#8c6df2)}',
      '.on>.hvf-cb:after,.hvf-warn.on .hvf-cb:after{content:"";position:absolute;left:6px;top:2px;width:5px;height:10px;border:solid #fff;border-width:0 2px 2px 0;transform:rotate(45deg)}',
      '.hvf-empty{display:flex;align-items:center;justify-content:center;gap:10px;padding:40px 12px;color:var(--base-80,#65636b)}',
      '.hvf-spin{width:18px;height:18px;border:2px solid var(--base-30,#e7e6e8);border-top-color:var(--brand-secondary-40,#8c6df2);border-radius:50%;animation:hvfspin .8s linear infinite}',
      '@keyframes hvfspin{to{transform:rotate(360deg)}}',
      '.hvf-foot{padding:10px 20px 14px}',
      '.hvf-facts{display:flex;flex-wrap:wrap;gap:6px}',
      '.hvf-facts span{display:inline-flex;align-items:center;gap:5px;padding:3px 10px 3px 8px;border-radius:12px;background:var(--base-17,#f3f3f3);color:var(--base-80,#65636b);',
      'font:var(--font-subtitle-4,12px/18px Roboto,Arial,sans-serif)}',
      '.hvf-facts span.bad{background:#ffa72626;color:#c77800}',
      '.hvf-warn{display:flex !important;align-items:flex-start;gap:10px;margin:8px 0 0 !important;padding:8px 12px;border-radius:10px;background:#ffa7261f;color:var(--base-110,#1f1f21) !important;',
      'cursor:pointer;font:var(--font-subtitle-4,13px/18px Roboto,Arial,sans-serif) !important}',
      '.hvf-warn input{position:absolute;opacity:0;pointer-events:none}',
      '.hvf-warn svg{vertical-align:-4px;margin-right:4px;color:#f59f00}',
      '.hvf-btns{display:flex;align-items:center;gap:8px;margin-top:10px}',
      '.hvf-sum{flex:1;color:var(--base-80,#65636b);font:var(--font-subtitle-4,13px/18px Roboto,Arial,sans-serif)}',
      '.hvf-go{display:inline-flex;align-items:center;gap:6px;height:40px !important;padding:0 18px !important;border-radius:10px !important}',
      '.hvf-cancel{height:40px !important;border-radius:10px !important}',
      '.hovi-btn:disabled{opacity:.45;cursor:default}',
      '.hvf-bar{position:fixed;top:72px;right:16px;z-index:999;box-sizing:border-box;width:min(360px,calc(100vw - 32px));padding:12px 14px;border-radius:12px;',
      'background:var(--base-10,#fafafa);color:var(--base-110,#1f1f21);border:1px solid var(--base-30,#e7e6e8);box-shadow:var(--box-shadow-popover,0 10px 40px #0000001a);',
      'font:var(--font-subtitle-4,13px/18px Roboto,Arial,sans-serif)}',
      '.hvf-head{display:flex;align-items:center;gap:10px}',
      '.hvf-tt{flex:1;min-width:0}',
      '.hvf-tt b{display:block;font:var(--font-body-2,500 15px/22px Roboto,Arial,sans-serif)}',
      '.hvf-tt small{display:block;color:var(--base-80,#65636b)}',
      '.hvf-prog{display:flex;height:4px;margin:10px 0 4px;border-radius:2px;overflow:hidden;background:var(--base-20,#edecee)}',
      '.hvf-prog .ok{background:#43a047}.hvf-prog .bad{background:#e34646}.hvf-prog .skip{background:#9e9e9e}',
      // motion layer (Hivo family presets): the bar grows, the card and what it shows rise in, minimizing eases (presses: motion.js)
      '.hvf-prog span{display:block;height:100%;flex:none;transition:width .3s cubic-bezier(.22,1,.36,1)}',
      '.hvf-bar{animation:hvf-rise .25s cubic-bezier(.22,1,.36,1) both;transition:width .25s cubic-bezier(.25,1,.5,1),padding .25s cubic-bezier(.25,1,.5,1),border-radius .25s ease}',
      '.hvf-reason,.hvf-items{animation:hvf-fade .2s cubic-bezier(.33,1,.68,1) both}',
      '.hvf-bar.min .hvf-tt small,.hvf-bar:not(.min) .hvf-prog{animation:hvf-fade .2s cubic-bezier(.33,1,.68,1) both}',
      '@keyframes hvf-rise{from{opacity:0;transform:translateY(1rem)}}@keyframes hvf-fade{from{opacity:0}}',
      '@media (prefers-reduced-motion:reduce){.hvf-bar,.hvf-reason,.hvf-items,.hvf-prog,.hvf-tt small{animation:none!important}.hvf-prog span,.hvf-bar{transition:none!important}}',
      '.hvf-reason{margin:6px 0;color:var(--danger-40,#e34646)}',
      '.hvf-more{height:28px;padding:0 !important}',
      '.hvf-items{max-height:220px;overflow:auto}',
      '.hvf-it{display:flex;align-items:baseline;gap:6px;padding:2px 0}',
      '.hvf-it i{width:14px;font-style:normal;text-align:center}',
      '.hvf-it span{flex-shrink:0;max-width:55%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.hvf-it small{color:var(--base-80,#65636b);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.hvf-it.ok i{color:#43a047}.hvf-it.err i,.hvf-it.err small{color:#e34646}',
      '.hvf-min{width:28px;height:28px;flex-shrink:0;border:0;border-radius:50%;background:none;color:var(--base-80,#65636b);font:14px/1 Arial,sans-serif;cursor:pointer}',
      '.hvf-min:hover{background:var(--base-20,#edecee)}',
      // minimised: one line, as a pill
      '.hvf-bar.min{width:auto;max-width:calc(100vw - 32px);padding:4px 6px 4px 14px;border-radius:20px}',
      '.hvf-bar.min .hvf-tt b,.hvf-bar.min .hvf-prog,.hvf-bar.min .hvf-reason,.hvf-bar.min .hvf-more,.hvf-bar.min .hvf-items{display:none}',
      '.hvf-bar.min .hvf-tt small{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
      // a phone: at the bottom, above the message field, so the chat's header stays free
      '@media (max-width:600px){.hvf-bar{top:auto;bottom:76px;left:8px;right:8px;width:auto}.hvf-bar.min{left:auto}}',
    ].join('');
    (document.head || document.documentElement).appendChild(st);
  }

  // ---------- our item in a message's menu, next to Gem Space's own "Переслать" ----------

  // the messages Gem Space's own "Переслать" was about to forward, in the order they are in the chat
  function takeMessages(groupId, ids) {
    var g = ROOT.GroupsStore.getGroupById(groupId);
    var ms = g && g.messagesStore;
    var out = [];
    for (var i = 0; i < ids.length; i++) {
      var m = ms && ms.getMessageById(ids[i]);
      if (!m) return null;
      out.push(m);
    }
    out.sort(function (a, b) { return (Number(a.expectedServerTime) || 0) - (Number(b.expectedServerTime) || 0); });
    return out;
  }
  // A message's menu with our items in it: all of it in sight, «Удалить» at its end too. Gem Space cuts it to 60 % of
  // the window's height, and has placed it by its size without our items.
  function fit(box) {
    box.style.maxHeight = 'calc(100vh - 20px)';
    if (ui() && ui().place) ui().place();
  }
  // `fwd` is Gem Space's own "Переслать": a message's menu item, or the button of the bar shown while several
  // messages are selected. Our copy next to it clicks it with the hook armed, so Gem Space itself says which
  // messages it is about; its window never opens.
  function addItem(fwd, multi) {
    var box = fwd.parentElement;
    if (!box || box.querySelector('[data-hovi-fwd]')) return;
    var b = fwd.cloneNode(true);
    b.removeAttribute('data-test');
    b.removeAttribute('id');
    b.setAttribute('data-hovi', '1');
    b.setAttribute('data-hovi-fwd', '1');
    var t = b.querySelector('[title]');
    var label = 'Переслать без имени';
    if (t) { t.textContent = label; t.setAttribute('title', label); }
    else {
      var leaves = [].filter.call(b.querySelectorAll('*'), function (el) { return !el.children.length && !el.closest('svg') && el.textContent.trim(); });
      if (leaves.length) leaves[leaves.length - 1].textContent = label; else b.textContent = label;
    }
    b.addEventListener('mousedown', function (e) { e.preventDefault(); });
    b.addEventListener('click', function (e) {
      e.preventDefault();
      e.stopPropagation();
      // self-check first: without our hooks Gem Space's own window (with the name) would open, so nothing is clicked
      if (!internals(true)) return toast('Пересылка без имени сейчас недоступна: Gem Space изменился. Ничего не отправлено.');
      // Gem Space's own "Переслать" knows the message: its window is caught before it opens (hook)
      grab = function (groupId, ids) {
        // a message's own menu while several are selected: which ones are meant is not certain
        if (!multi && ids.length > 1) return toast('Выбрано несколько сообщений: нажмите «Переслать без имени» на панели над чатом. Ничего не отправлено.');
        var msgs = takeMessages(groupId, multi ? ids : ids.slice(0, 1));
        if (!msgs || !msgs.length) return toast('Сообщение не найдено. Ничего не отправлено.');
        setTimeout(function () {
          dialog(msgs, groupId, multi ? function () {
            // the selection is cleared once the forward has started, as Gem Space does after its own
            try { ROOT.GroupsStore.getGroupById(groupId).messagesStore.multiSelect.clearSelectedMessages(); } catch (e) {}
          } : null);
        }, 0);
      };
      try { fwd.click(); } catch (_) {}
      setTimeout(function () {
        if (grab) { grab = null; holdUntil = Date.now() + 2000; toast('Не удалось взять сообщение. Ничего не отправлено, попробуйте ещё раз.'); }
      }, 400);
    });
    fwd.after(b);
    if (!multi) fit(box);
  }
  // ---------- «В черновик» in a message's menu (Windows: the notes shared by all accounts, draft.rs) ----------

  // The message a menu of Gem Space's was opened for: the menu's component, or one around it, was given it (React
  // keeps that next to the element). Not found: the item does not show.
  function messageOfMenu(el) {
    var key = Object.keys(el).filter(function (k) { return /^__reactFiber\$/.test(k); })[0];
    for (var f = key && el[key], i = 0; f && i < 60; f = f.return, i++) {
      var m = f.memoizedProps && f.memoizedProps.message;
      if (m && typeof m === 'object' && get(m, 'payload') && get(m, 'groupId')) return m;
    }
    return null;
  }
  var MAX_FILE = 30 * 1024 * 1024;
  // what of a message can be kept: its text, and its files that are on Gem Space's server
  function keepable(m) {
    var p = get(m, 'payload'), shown = get(m, 'renderPayload') || p, type = get(p, 'payloadType'), text = '';
    if (get(p, 'isSystem')) return null;
    if (type === 'Contact') text = [get(p, 'name'), get(p, 'phone') && '+' + get(p, 'phone')].filter(Boolean).join('\n');
    else if (type === 'RichText' || type === 'Buttons') text = get(shown, 'text');
    else text = get(shown, 'comment');
    // the marks of a code block are left out, as Gem Space's own «Копировать» does
    text = String(text || '').replace(/```([^]*?)```/g, '$1').trim();
    var list = type === 'Album' ? [].slice.call(get(p, 'payloads') || []).map(function (x) { return x && x.payload; }) : [p];
    var files = list.filter(function (x) {
      return x && /^(Image|Video|CircleVideo|File|AudioMessage|VoiceMessage)$/.test(get(x, 'payloadType')) && /^https:/.test(String(get(x, 'url') || ''));
    });
    return text || files.length ? { text: text, files: files } : null;
  }
  var EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'video/mp4': 'mp4', 'video/quicktime': 'mov', 'video/webm': 'webm',
    'audio/mpeg': 'mp3', 'audio/mp3': 'mp3', 'audio/ogg': 'ogg', 'audio/mp4': 'm4a', 'audio/wav': 'wav', 'application/pdf': 'pdf' };
  function b64(blob) {
    return new Promise(function (resolve, reject) {
      var r = new FileReader();
      r.onload = function () { resolve(String(r.result).split(',')[1] || ''); };
      r.onerror = function () { reject(new Error('Не удалось прочитать файл')); };
      r.readAsDataURL(blob);
    });
  }
  async function keepFile(p, text, chat) {
    var size = Number(get(p, 'fileSize')) || 0, url = String(get(p, 'url'));
    if (size > MAX_FILE) throw new Error('Файл больше 30 МБ, в черновик не поместится');
    // the picture in its own size, as Gem Space's «Скачать» takes it
    if (/^https:\/\/[^/]*\.googleusercontent\.com\//.test(url)) url = url.split('=')[0] + '=s0';
    var blob;
    try {
      var r = await fetch(url);
      if (!r.ok) throw new Error('HTTP ' + r.status);
      blob = await r.blob();
    } catch (e) { throw new Error('Не удалось скачать файл. Проверьте связь и попробуйте ещё раз'); }
    if (!blob.size) throw new Error('Файл пустой');
    if (blob.size > MAX_FILE) throw new Error('Файл больше 30 МБ, в черновик не поместится');
    var type = get(p, 'payloadType'), name = String(get(p, 'fileName') || '').trim();
    if (!name) name = TYPES[type];
    if (!/\.[a-z0-9]{1,8}$/i.test(name)) {
      var ext = EXT[blob.type.split(';')[0]] || EXT[String(get(p, 'mimeType') || '').split(';')[0]] || (type === 'Image' ? 'jpg' : '');
      if (ext) name += '.' + ext;
    }
    var key = String(Date.now()) + Math.random();
    for (var at = 0; at < blob.size; at += 1500000) await window.__gemspaceDraft({ key: key, part: await b64(blob.slice(at, at + 1500000)) });
    return window.__gemspaceDraft({ key: key, name: name, text: text, chat: chat });
  }
  async function keep(m) {
    var what = keepable(m), g = get(m, 'group') || (ROOT && ROOT.GroupsStore.getGroupById(get(m, 'groupId')));
    if (!what) return toast('В этом сообщении нечего сохранить');
    var chat = g ? titleOf(g) : '', long = what.text.length > 4000, topic = '';
    try {
      if (what.files.length) {
        toast('Сохраняю в черновик…');
        // an album: a note for each picture, its text with the first
        for (var i = 0; i < what.files.length; i++) topic = await keepFile(what.files[i], i ? '' : what.text, chat);
      } else topic = await window.__gemspaceDraft({ text: what.text, chat: chat });
      toast('Сохранено в черновик: ' + topic + (long ? '. Текст длинный, вошли первые 4000 знаков' : ''));
    } catch (e) { toast('Не сохранено в черновик' + (i ? ' (' + i + ' из ' + what.files.length + ' сохранено)' : '') + ': ' + String((e && e.message) || e)); }
  }
  function addKeep(near) {
    var box = near.parentElement;
    if (!box || box.querySelector('[data-hovi-keep]') || !ui() || !ui().item) return;
    var m = messageOfMenu(near);
    if (!m || !keepable(m)) return;
    ui().css();
    var b = ui().item(near, 'note', 'В черновик', false, function () {
      // Gem Space closes its menu on a click outside it
      try { document.body.dispatchEvent(new MouseEvent('click', { bubbles: true })); } catch (e) {}
      keep(m);
    });
    b.setAttribute('data-hovi-keep', '1');
    near.after(b);
    fit(box);
  }

  var dirty = false;
  function scan() {
    timer = null;
    // a hidden page has no menus open: it is looked at when it shows again
    if (document.hidden) { dirty = true; return; }
    barShown();
    var list = document.querySelectorAll('[data-test="menu-item-forward"]');
    for (var i = 0; i < list.length; i++) addItem(list[i]);
    if (window.__gemspaceDraft) {
      // after «Копировать»; a message that has none (a photo without words) has one of the others
      ['copy', 'forward', 'download'].forEach(function (k) {
        [].forEach.call(document.querySelectorAll('[data-test="menu-item-' + k + '"]'), addKeep);
      });
    }
    // several selected messages: the bar above the chat has a text button "Переслать"
    var sel = false;
    try { sel = !!(ROOT && ROOT.GroupsStore.activeGroup.messagesStore.multiSelect.hasSelectedMessages); } catch (e) {}
    if (!sel) return;
    var bs = document.querySelectorAll('button');
    for (var j = 0; j < bs.length; j++) {
      var bt = bs[j];
      if (bt.hasAttribute('data-hovi') || bt.closest('[data-hovi],[role="menu"],[role="dialog"]')) continue;
      if (/^(Переслать|Forward)$/i.test((bt.textContent || '').trim()) && bt.getClientRects().length) addItem(bt, true);
    }
  }
  var timer = null;
  function soon() { if (!timer) timer = setTimeout(scan, 40); }
  function boot() {
    try {
      new MutationObserver(function (l) {
        for (var i = 0; i < l.length; i++) if (l[i].addedNodes.length || (barHidden && l[i].removedNodes.length)) return soon();
      }).observe(document.body, { childList: true, subtree: true });
    } catch (e) {}
    document.addEventListener('visibilitychange', function () {
      if (!document.hidden && dirty) { dirty = false; soon(); }
    });
    // the services are looked up once the page has started (they exist on the login page already)
    setTimeout(internals, 3000);
  }
  if (document.body) boot();
  else document.addEventListener('DOMContentLoaded', boot);

})();
