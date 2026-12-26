// Hivo Space: shared chat list. Runs in every account page after inject.js. It only READS the chat list
// that the page already shows (name, time, preview, unread count, avatar of the rows in the DOM) and
// hands it to Hivo Space for the "Все чаты" list across accounts. Nothing is sent anywhere else. It relies
// on Gem Space's data-test="group-link" rows; if their markup changes, the list simply stays empty and
// Hivo Space shows a hint instead. It acts in Gem Space only when the user asks: __gemspaceSend below for a
// broadcast (рассылка) to chats they picked (in the background when it can, else typed), and __gemspaceInsert
// for a template, which is only put into the message field and never sent.
(function () {
  if (window.__gemspaceChats) return;
  window.__gemspaceChats = true;
  if (!window.__hoviWeb && !/(^|\.)gemspace\.com$/.test(location.hostname)) return;
  var ROW = '[data-test="group-link"]';
  var MAX = 80;

  function text(el) {
    return el ? String(el.textContent || '').replace(/\s+/g, ' ').trim() : '';
  }
  // the absolutely placed wrapper of a virtualized row knows its place in the list
  function placeOf(row) {
    for (var el = row, i = 0; el && i < 4; el = el.parentElement, i++) {
      var top = parseFloat(el.style && el.style.top);
      if (!isNaN(top)) return top;
    }
    return 1e9;
  }
  function read() {
    var rows = document.querySelectorAll(ROW);
    var out = [];
    var seen = Object.create(null);
    // group, channel or personal chat, from Gem Space's own chat store (shared/forward.js), for the menu of "Все чаты"
    var kinds = null;
    try { kinds = window.__hoviChatKinds ? window.__hoviChatKinds() : null; } catch (e) {}
    for (var i = 0; i < rows.length && out.length < MAX; i++) {
      var row = rows[i];
      var h = row.querySelector('h6');
      var name = text(h);
      if (!name || seen[name]) continue;
      seen[name] = 1;
      // line 1: [name and badges] [time]; line 2: [preview] [unread count, mute icon...]
      var line1 = h.parentElement && h.parentElement.parentElement;
      var time = '';
      if (line1 && line1.lastElementChild && !line1.lastElementChild.contains(h)) time = text(line1.lastElementChild);
      if (time.length > 16) time = '';
      var line2 = line1 && line1.nextElementSibling;
      var preview = '';
      var unread = 0;
      if (line2) {
        var first = line2.firstElementChild || line2;
        preview = text(first);
        // a preview not loaded yet comes as a row of placeholder blocks
        if (/^[\u2591-\u2593\u2588\s]*$/.test(preview)) preview = '';
        var all = line2.querySelectorAll('*');
        for (var k = 0; k < all.length; k++) {
          var el = all[k];
          if (el.children.length || first.contains(el)) continue;
          var t = text(el);
          if (/^\d{1,4}\+?$/.test(t)) { unread = parseInt(t, 10) || 0; break; }
        }
      }
      var img = row.querySelector('img');
      var avatar = img && /^(https|blob):/.test(img.src) ? chatAvatar(img.src) : '';
      var c = { name: name.slice(0, 80), time: time, preview: preview.slice(0, 160), unread: unread, avatar: avatar, place: placeOf(row) };
      if (kinds && kinds[c.name]) c.kind = kinds[c.name];
      out.push(c);
    }
    out.sort(function (a, b) { return a.place - b.place; });
    return out.map(function (c) { delete c.place; return c; });
  }

  // The signed-in account's own picture (the "my profile" button over the chat list) for its tile in Hivo Space's
  // rail. It is shrunk here to a small JPEG, loaded through this page's own connection (its proxy), so Hivo Space
  // keeps it while the account sleeps and never loads it itself; if the picture's server does not allow that,
  // nothing is sent (the rail shows no address). No picture (Gem Space's letter avatar): '' and the tile keeps
  // its initials. Nothing is reported while the button is not on the page.
  var lastAva = null;
  var avaBusy = false;
  // a picture as a small square JPEG (n px, at most `max` characters), or '' when it cannot be loaded or drawn
  function shrink(src, n, max) {
    if (!window.fetch || !window.createImageBitmap) return Promise.resolve('');
    var ac = window.AbortController ? new AbortController() : null;
    var t = ac ? setTimeout(function () { ac.abort(); }, 15000) : 0;
    return fetch(src, { mode: 'cors', credentials: 'omit', signal: ac ? ac.signal : undefined })
      .then(function (r) { if (!r.ok) throw new Error('http ' + r.status); return r.blob(); })
      .then(function (b) { return createImageBitmap(b); })
      .then(function (bmp) {
        var c = document.createElement('canvas');
        c.width = c.height = n;
        var side = Math.min(bmp.width, bmp.height);
        var g = c.getContext('2d');
        // a transparent picture gets a neutral grey behind it: white would glare in the dark theme
        g.fillStyle = '#808080';
        g.fillRect(0, 0, n, n);
        g.drawImage(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side, 0, 0, n, n);
        if (bmp.close) bmp.close();
        var q = [0.86, 0.7, 0.5];
        for (var i = 0; i < q.length; i++) {
          var url = c.toDataURL('image/jpeg', q[i]);
          if (!/^data:image\/jpeg;base64,/.test(url)) return '';
          if (url.length <= max) return url;
        }
        return '';
      })
      .catch(function () { return ''; })
      .then(function (v) { clearTimeout(t); return v; });
  }

  // Chat pictures of the list, for "Все чаты": shrunk here to 64 px JPEGs, loaded through this page's own
  // connection (its proxy), so Hivo Space never loads anything itself. Kept by address; a picture not ready
  // yet (or one that cannot be loaded) goes as '' and the row shows its initials.
  var AVA_MAX = 16000;
  var avaCache = Object.create(null);
  var avaOrder = [];
  var avaQueue = [];
  var avaRunning = 0;
  function chatAvatar(src) {
    if (Object.prototype.hasOwnProperty.call(avaCache, src)) return avaCache[src] || '';
    avaCache[src] = null; // on its way
    avaOrder.push(src);
    if (avaOrder.length > 300) delete avaCache[avaOrder.shift()];
    avaQueue.push(src);
    avaNext();
    return '';
  }
  function avaNext() {
    while (avaRunning < 2 && avaQueue.length) {
      var src = avaQueue.shift();
      if (Object.prototype.hasOwnProperty.call(avaCache, src)) avaLoad(src); // else dropped from the cache meanwhile
    }
  }
  function avaLoad(src) {
    avaRunning++;
    shrink(src, 64, AVA_MAX).then(function (v) {
      avaRunning--;
      if (Object.prototype.hasOwnProperty.call(avaCache, src)) avaCache[src] = v;
      if (v) soon();
      avaNext();
    });
  }
  // the account's own name and number, for the list in the settings: told once and again when one changes
  var lastMe = '';
  function mySelf() {
    if (!window.__gemspaceSendOwn || !window.__hoviMe) return;
    var me = window.__hoviMe();
    if (!me || !(me.name || me.phone)) return;
    var key = me.phone + '|' + me.name;
    if (key === lastMe) return;
    lastMe = key;
    try { window.__gemspaceSendOwn(me.name, me.phone); } catch (e) {}
  }
  function myAvatar() {
    var btn = document.querySelector('[data-test="my-profile"]');
    if (!btn || avaBusy) return;
    var img = btn.querySelector('img');
    var src = img && /^https:\/\//.test(img.src) ? img.src : '';
    if (src === lastAva) return;
    // a picture still on its way shows neither; only Gem Space's letter avatar means "no picture"
    if (!src && !btn.querySelector('[data-test="default-avatar"]')) return;
    if (!window.__gemspaceSendAvatar) return;
    avaBusy = true;
    // a server that does not allow the shrinking here: nothing is sent, and it is not tried again for this address
    (src ? shrink(src, 96, 60000) : Promise.resolve('')).then(function (v) {
      avaBusy = false;
      lastAva = src;
      if (src && !v) return;
      try { window.__gemspaceSendAvatar(String(v).slice(0, 60000)); } catch (e) {}
    });
  }

  // The list on screen can be only a part of the account's chats: «Личные» or a status tab (shared/folders.js),
  // Gem Space's «Каналы» or search, a list scrolled down (its rows are virtualized). The chats it does not show
  // stay as they were last seen, so «Все чаты», broadcasts and automatic replies keep them; a chat Gem Space's
  // own store no longer has is dropped. The chats on screen come first when the list shows its beginning in
  // full; otherwise every chat keeps its place, and one not seen before goes to the front.
  var kept = [];
  function narrowed(rows) {
    try { if (window.__hoviFolderOn && window.__hoviFolderOn()) return true; } catch (e) {}
    var s = document.querySelector('[data-test="group-search"]');
    var i = s && (s.matches('input') ? s : s.querySelector('input'));
    if (i && i.value.trim()) return true;
    var row = document.querySelector(ROW);
    for (var el = row; el && el !== document.body; el = el.parentElement) {
      if (el.scrollHeight > el.clientHeight + 10 && /auto|scroll/.test(getComputedStyle(el).overflowY)) return el.scrollTop > 10;
    }
    return !rows.length;
  }
  function merge(rows) {
    // no chat list at all: the sign-in page
    if (!rows.length && !document.querySelector('[data-test="group-search"]')) return [];
    var fresh = Object.create(null), old = Object.create(null), known = null, part = narrowed(rows);
    rows.forEach(function (c) { fresh[c.name] = c; });
    kept.forEach(function (c) { old[c.name] = 1; });
    try { known = window.__hoviChatNames ? window.__hoviChatNames() : null; } catch (e) {}
    // without the store a full list says itself which chats are gone
    if (!known && !part) return rows;
    var rest = kept.filter(function (c) { return !fresh[c.name] && (!known || c.name in known); });
    // a message to a chat out of sight: its count follows Gem Space's store
    if (known) rest = rest.map(function (c) {
      var unread = known[c.name];
      return unread === c.unread ? c : Object.assign({}, c, { unread: unread });
    });
    if (!part) return rows.concat(rest).slice(0, MAX);
    var left = Object.create(null);
    rest.forEach(function (c) { left[c.name] = c; });
    var out = rows.filter(function (c) { return !old[c.name]; });
    kept.forEach(function (c) { var x = fresh[c.name] || left[c.name]; if (x) out.push(x); });
    // over the limit: the chats on screen stay, so a message can go to them
    if (out.length > MAX) {
      var spare = out.length - MAX;
      for (var i = out.length - 1; i >= 0 && spare > 0; i--) if (!fresh[out[i].name]) { out.splice(i, 1); spare--; }
    }
    return out.slice(0, MAX);
  }
  // the whole list as it stands now, read just before a folder shortens it (shared/folders.js); false: no rows yet
  window.__hoviChatsKeep = function () {
    try { var l = read(); if (!l.length) return false; kept = merge(l); return true; } catch (e) { return false; }
  };

  var last = '';
  var timer = null;
  function flush() {
    try { myAvatar(); } catch (e) {}
    try { mySelf(); } catch (e) {}
    timer = null;
    var list;
    try { list = kept = merge(read()); } catch (e) { return; }
    // a chat list means the account is signed in: from now on Hivo Space reroutes its notifications (inject.js)
    if (list.length && window.__gemspaceInstall) {
      try { localStorage.setItem('hovi-signed-in', '1'); } catch (e) {}
      window.__gemspaceInstall();
    }
    // unread messages of personal chats only, for an account set to «Только личные сообщения» (null: not known)
    var personal = null;
    try { personal = window.__hoviPersonalUnread ? window.__hoviPersonalUnread() : null; } catch (e) {}
    var json = JSON.stringify(list) + '|' + personal;
    if (json === last) return;
    last = json;
    try { if (window.__gemspaceSendChats) window.__gemspaceSendChats(list, personal); } catch (e) {}
  }
  function soon() {
    // a hidden page (a background or sleeping account) reports less often
    if (!timer) timer = setTimeout(flush, document.hidden ? 5000 : 1200);
  }
  // typing in the message field (or any editable field) does not change the chat list
  function editing(n) {
    var el = n && (n.nodeType === 1 ? n : n.parentElement);
    return !!(el && el.closest && el.closest('textarea, input, [contenteditable]:not([contenteditable="false"])'));
  }
  function start() {
    try {
      new MutationObserver(function (list) {
        for (var i = 0; i < list.length; i++) if (!editing(list[i].target)) return soon();
      }).observe(document.body, { childList: true, subtree: true, characterData: true });
    } catch (e) {}
    setInterval(soon, 15000);
    soon();
  }
  if (document.body) start();
  else document.addEventListener('DOMContentLoaded', start);

  // "Все чаты" is open next to the page: the page's own left part (its navigation and chat list) is hidden in
  // this window only, so the open chat takes the whole width, as in Hivogram. Nothing changes in Gem Space itself.
  // Only when that part has a sibling, so a layout where the chat sits inside it is never hidden.
  window.__gemspaceFocus = function (on) {
    var root = document.documentElement;
    if (!document.getElementById('hovi-focus')) {
      var st = document.createElement('style');
      st.id = 'hovi-focus';
      st.textContent = 'html.hovi-focus #gem > * > *:has([data-test="groups-navigation"]):not(:only-child) { display: none !important; }';
      (document.head || root).appendChild(st);
    }
    root.classList.toggle('hovi-focus', !!on);
  };

  function rowsNamed(name) {
    var rows = document.querySelectorAll(ROW), out = [];
    for (var i = 0; i < rows.length; i++) if (text(rows[i].querySelector('h6')) === name) out.push(rows[i]);
    return out;
  }
  // two chats of the list with this exact name: which one is meant cannot be told, so nothing is typed
  function dup(name) {
    return rowsNamed(name).length > 1 ? 'E_DUP: Два чата с именем «' + name + '» — откройте нужный и вставьте вручную' : '';
  }

  // Opens a chat by name: clicks its row, the same as the user would. If the row is scrolled out of
  // the virtualized list, scrolls the list to the top first, where recent chats are. A page still loading
  // its chat list is waited for (up to 20 s).
  window.__gemspaceOpenChat = function (name) {
    name = String(name || '');
    var t0 = Date.now();
    // an open folder («Личные», a status) or Gem Space's «Каналы» may hide the chat
    try { if (window.__hoviFolderShow) window.__hoviFolderShow(name); } catch (e) {}
    (function attempt() {
      var any = document.querySelector(ROW);
      if (!any) { if (Date.now() - t0 < 20000) setTimeout(attempt, 500); return; }
      var row = rowsNamed(name)[0];
      if (row) { row.click(); return; }
      for (var el = any; el; el = el.parentElement) {
        if (el.scrollHeight > el.clientHeight + 10 && /auto|scroll/.test(getComputedStyle(el).overflowY)) { el.scrollTop = 0; break; }
      }
      setTimeout(function () { var r = rowsNamed(name)[0]; if (r) r.click(); }, 400);
    })();
  };
  // Broadcast (рассылка), started only by the user: sent in the background through Gem Space's own service when
  // it can (shared/forward.js, __hoviSendBg). Otherwise it opens one chat of the list by its exact name, checks that
  // this chat is the one open, puts the text into the message field and sends it the way a person would
  // (the send button, or Enter). Reports the result with __gemspaceSent({token, ok, error}). It refuses
  // rather than guesses: no such row, another chat open, a draft already in the field, or a field that is
  // not emptied after sending are all reported as errors, and the broadcast stops on repeated errors.
  function visible(el) {
    if (!el || !el.getClientRects().length) return false;
    var r = el.getBoundingClientRect();
    return r.width > 40 && r.height > 10;
  }
  function inList(el) {
    return !!(el.closest && (el.closest(ROW) || el.closest('[data-test="groups-navigation"]') || el.closest('[data-test="group-search"]')));
  }
  function composer() {
    var all = document.querySelectorAll('textarea, [contenteditable="true"], [contenteditable=""], [role="textbox"]');
    var best = null;
    for (var i = 0; i < all.length; i++) {
      var el = all[i];
      if (inList(el) || !visible(el)) continue;
      if (el.closest && el.closest('[role="dialog"]')) continue;
      // the message field is the lowest one on the screen
      if (!best || el.getBoundingClientRect().top > best.getBoundingClientRect().top) best = el;
    }
    return best;
  }
  // the open chat can be written to (shared/forward.js, files of «Черновик»)
  window.__hoviCanWrite = function () { return !!composer(); };
  function fieldText(el) {
    return String(el.tagName === 'TEXTAREA' ? el.value : (el.innerText || el.textContent || '')).replace(/[\s​]+/g, ' ').trim();
  }
  // the open chat's title: a leaf with exactly this name in Gem Space's chat header; without that header,
  // any such leaf outside the chat list in the upper part of the screen
  function headerShows(name) {
    var head = document.querySelector('[data-test="chat-header"]');
    var all = (head || document).querySelectorAll('h1, h2, h3, h4, h5, h6, span, div, p, b, strong');
    for (var i = 0; i < all.length; i++) {
      var el = all[i];
      if (el.children.length > 1 || text(el) !== name || !visible(el)) continue;
      if (head) { if (!el.closest('[data-hovi]')) return true; continue; }
      if (inList(el)) continue;
      if (el.getBoundingClientRect().top < window.innerHeight * 0.3) return true;
    }
    return false;
  }
  function sendButton(field) {
    var box = field;
    for (var up = 0; up < 6 && box; up++, box = box.parentElement) {
      var bs = box.querySelectorAll('button, [role="button"]');
      for (var i = 0; i < bs.length; i++) {
        var b = bs[i];
        var label = [b.getAttribute('data-test'), b.getAttribute('aria-label'), b.getAttribute('title'), b.getAttribute('data-testid')].join(' ');
        if (/send|отправ|submit/i.test(label) && b.getClientRects().length && !b.disabled) return b;
      }
    }
    return null;
  }
  function wait(test, ms) {
    return new Promise(function (resolve) {
      var t0 = Date.now();
      (function tick() {
        var v = null;
        try { v = test(); } catch (e) {}
        if (v || Date.now() - t0 > ms) return resolve(v);
        setTimeout(tick, 150);
      })();
    });
  }
  function clear(field) {
    try {
      field.focus();
      if (field.tagName === 'TEXTAREA') { field.select(); } else { document.getSelection().selectAllChildren(field); }
      document.execCommand('delete');
    } catch (e) {}
  }
  var sending = false;
  window.__gemspaceSend = function (name, body, token) {
    function answer(ok, error) {
      try { if (window.__gemspaceSent) window.__gemspaceSent({ token: token, ok: ok, error: error || '' }); } catch (e) {}
    }
    function done(ok, error) {
      sending = false;
      answer(ok, error);
    }
    // a second message while one is on its way is refused without touching the first one's lock
    if (sending) return answer(false, 'Предыдущее сообщение ещё отправляется');
    sending = true;
    name = String(name || ''); body = String(body || '');
    if (!name || !body.trim()) return done(false, 'Пустой текст');
    // first in the background, through Gem Space's own messaging service (shared/forward.js), without opening
    // the chat; the visible way below only when that is not available in this page ("E_NOBG")
    if (window.__hoviSendBg) {
      return window.__hoviSendBg(name, body, function (ok, error) {
        if (!ok && /^E_NOBG/.test(error)) visibly(); else done(ok, error);
      });
    }
    visibly();
    function visibly() {
      (async function () {
        // an account woken up for this message shows its chat list only after a while
        if (!(await wait(function () { return document.querySelector(ROW); }, 20000))) return done(false, 'Список чатов не загрузился');
        if (dup(name)) return done(false, dup(name));
        window.__gemspaceOpenChat(name);
        var row = await wait(function () { return rowsNamed(name)[0] || null; }, 3000);
        if (!row) return done(false, 'Чат не найден в списке');
        if (dup(name)) return done(false, dup(name));
        if (!(await wait(function () { return headerShows(name); }, 8000))) return done(false, 'Не открылся нужный чат');
        var field = await wait(composer, 5000);
        if (!field) return done(false, 'Нет поля для сообщения (канал или закрытый чат?)');
        await wait(function () { return false; }, 400); // a draft of this chat comes back right after opening it
        if (fieldText(field)) return done(false, 'В поле уже есть черновик, чат пропущен');
        field.focus();
        var lines = body.replace(/\r\n?/g, '\n').split('\n');
        for (var i = 0; i < lines.length; i++) {
          if (i) {
            // a new line inside the message, not "send"
            if (field.tagName === 'TEXTAREA') document.execCommand('insertText', false, '\n');
            else if (!document.execCommand('insertLineBreak')) document.execCommand('insertParagraph');
          }
          if (lines[i]) document.execCommand('insertText', false, lines[i]);
        }
        var want = body.replace(/\s+/g, ' ').trim();
        if (fieldText(field) !== want) {
          clear(field);
          return done(false, 'Не удалось вставить текст в поле');
        }
        await wait(function () { return false; }, 250);
        var btn = sendButton(field);
        if (btn) btn.click();
        else {
          ['keydown', 'keypress', 'keyup'].forEach(function (type) {
            field.dispatchEvent(new KeyboardEvent(type, { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true }));
          });
        }
        var gone = await wait(function () { var f = composer(); return !f || !fieldText(f); }, 6000);
        if (!gone) {
          clear(composer() || field);
          return done(false, 'Gem Space не принял отправку');
        }
        done(true);
      })().catch(function (e) { done(false, 'Ошибка: ' + (e && e.message || e)); });
    }
  };

  // Quick-reply template (шаблон), picked by the user: puts the text into the message field of the open chat,
  // or first opens the chat `name` of the list, and never sends it: the user reads it and presses "Отправить"
  // in Gem Space. {имя} becomes the first word of the open chat's name, found among `names` (the account's
  // chats) by the title on screen; when no name is known it stays as typed, for the user to fill in.
  // Answers like a broadcast message, with __gemspaceSent({token, ok, error}), or calls `token` back when it is a
  // function (a template picked in the page's own menus, shared/crm.js).
  window.__gemspaceInsert = function (name, body, names, token) {
    function answer(ok, error) {
      try {
        // from the page itself (shared/crm.js): a callback instead of a token for Hivo Space
        if (typeof token === 'function') token(ok, error || '');
        else if (window.__gemspaceSent) window.__gemspaceSent({ token: token, ok: ok, error: error || '' });
      } catch (e) {}
    }
    function done(ok, error) {
      sending = false;
      answer(ok, error);
    }
    if (sending) return answer(false, 'Подождите, предыдущий текст ещё вставляется');
    sending = true;
    name = String(name || ''); body = String(body || '');
    if (!body.trim()) return done(false, 'Пустой шаблон');
    (async function () {
      if (name) {
        if (!(await wait(function () { return document.querySelector(ROW); }, 20000))) return done(false, 'Список чатов не загрузился');
        if (dup(name)) return done(false, dup(name));
        window.__gemspaceOpenChat(name);
        if (!(await wait(function () { return headerShows(name); }, 8000))) return done(false, 'Не открылся нужный чат');
        if (dup(name)) return done(false, dup(name));
      }
      var field = await wait(composer, name ? 5000 : 1500);
      if (!field) return done(false, 'Откройте чат, в который вставить шаблон');
      if (name) await wait(function () { return false; }, 400); // the chat's own draft comes back first
      var who = name;
      if (!who && names && names.length) {
        for (var n = 0; n < names.length && n < 60; n++) if (headerShows(String(names[n]))) { who = String(names[n]); break; }
      }
      var first = who ? (who.replace(/[«»"“”]/g, '').trim().split(/\s+/)[0] || '') : '';
      var filled = first ? body.replace(/\{имя\}/gi, function () { return first; }) : body;
      field.focus();
      try {
        if (field.tagName === 'TEXTAREA') { var l = field.value.length; field.setSelectionRange(l, l); }
        else { var sel = document.getSelection(); sel.selectAllChildren(field); sel.collapseToEnd(); }
      } catch (e) {}
      var before = fieldText(field);
      if (before && !/\s$/.test(field.tagName === 'TEXTAREA' ? field.value : (field.innerText || ''))) document.execCommand('insertText', false, ' ');
      var lines = filled.replace(/\r\n?/g, '\n').split('\n');
      for (var i = 0; i < lines.length; i++) {
        if (i) {
          if (field.tagName === 'TEXTAREA') document.execCommand('insertText', false, '\n');
          else if (!document.execCommand('insertLineBreak')) document.execCommand('insertParagraph');
        }
        if (lines[i]) document.execCommand('insertText', false, lines[i]);
      }
      var want = filled.replace(/\s+/g, ' ').trim();
      if (fieldText(field).indexOf(want) < 0) return done(false, 'Не удалось вставить текст в поле');
      done(true);
    })().catch(function (e) { done(false, 'Ошибка: ' + (e && e.message || e)); });
  };
})();
