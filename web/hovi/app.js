// Hovi Space for iPhone: the shell of the home-screen web app. One frame per awake account with the unmodified
// Gem Space page (served by the worker on this address; hovi/inject.js gives each frame its own storage),
// the account strip on top as on Android, «Все чаты» from the chat lists the pages report (shared/chats.js),
// sleep for accounts not used lately, and an in-app banner for messages of other accounts.
// Everything the shell keeps is in this browser's localStorage under "hovi-shell"; nothing leaves the phone.
(function () {
  'use strict';
  var VERSION = '0.1.0';
  var COLORS = ['#3aa0ff', '#26a69a', '#7e57c2', '#ef5350', '#ffa726', '#66bb6a', '#ec407a', '#8d6e63'];
  var PAL = ['#e53935', '#f4511e', '#fb8c00', '#43a047', '#00897b', '#039be5', '#3949ab', '#8e24aa', '#d81b60', '#6d4c41'];
  var KEY = 'hovi-shell';
  var $ = function (id) { return document.getElementById(id); };
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); };
  var SVG = {
    chats: '<svg viewBox="0 0 24 24"><path d="M4 4h12a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H9l-4 3.5V15H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zm16 4a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-1v3l-3.5-3H10a2 2 0 0 1-1.6-.8L10 17h6a4 4 0 0 0 4-4z"/></svg>',
    gear: '<svg viewBox="0 0 24 24"><path d="M19.4 13a7.8 7.8 0 0 0 0-2l2.1-1.6-2-3.5-2.5 1a7.3 7.3 0 0 0-1.7-1L15 3.3h-4l-.4 2.6a7.3 7.3 0 0 0-1.7 1l-2.5-1-2 3.5L6.6 11a7.8 7.8 0 0 0 0 2l-2.1 1.6 2 3.5 2.5-1a7.3 7.3 0 0 0 1.7 1l.4 2.6h4l.4-2.6a7.3 7.3 0 0 0 1.7-1l2.5 1 2-3.5zM13 15.5a3.5 3.5 0 1 1 0-7 3.5 3.5 0 0 1 0 7z"/></svg>',
    plus: '<svg viewBox="0 0 24 24"><path d="M11 5h2v6h6v2h-6v6h-2v-6H5v-2h6z"/></svg>',
    moon: '<svg viewBox="0 0 24 24"><path d="M20 15.3A8.5 8.5 0 0 1 8.7 4a8.5 8.5 0 1 0 11.3 11.3z"/></svg>',
  };

  // ---- state ----
  var S = load();
  function load() {
    var s = null;
    try { s = JSON.parse(localStorage.getItem(KEY)); } catch (e) {}
    s = s && typeof s === 'object' ? s : {};
    s.accounts = Array.isArray(s.accounts) ? s.accounts : [];
    s.cache = s.cache || {};       // per account: last chat list and counts, so sleeping accounts keep them
    s.feed = Array.isArray(s.feed) ? s.feed : [];
    s.maxAwake = s.maxAwake || 3;
    if (s.patrol === undefined) s.patrol = true;
    if (['top', 'bottom', 'list'].indexOf(s.layout) < 0) s.layout = 'top';
    if (!s.active || (s.active !== 'chats' && s.active !== 'home' && !s.accounts.some(function (a) { return a.id === s.active; }))) s.active = s.accounts.length ? s.accounts[0].id : 'chats';
    return s;
  }
  var saveTimer = 0;
  function save() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(function () { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) {} }, 300);
  }
  var live = {}; // id -> { frame, used, patrol }
  function acc(id) { for (var i = 0; i < S.accounts.length; i++) if (S.accounts[i].id === id) return S.accounts[i]; return null; }
  function cache(id) { return S.cache[id] || (S.cache[id] = { chats: [], unread: 0, personal: null, attention: false }); }
  function initials(n) {
    var w = String(n || '?').replace(/[^\p{L}\p{N}\s]/gu, ' ').trim().split(/\s+/);
    return ((w[0] || '?')[0] + (w[1] ? w[1][0] : '')).toUpperCase();
  }
  function chatColor(n) { var h = 0; for (var i = 0; i < n.length; i++) h = (h * 31 + n.charCodeAt(i)) >>> 0; return PAL[h % PAL.length]; }
  function total() { return S.accounts.reduce(function (t, a) { return t + (cache(a.id).unread || 0); }, 0); }

  // ---- account pages ----
  var pages = $('pages');
  function wake(id) {
    var l = live[id] || (live[id] = {});
    if (l.frame) return l.frame;
    var f = document.createElement('iframe');
    f.name = 'hovi:' + id;
    f.src = '/';
    f.setAttribute('allow', 'camera; microphone; clipboard-read; clipboard-write; fullscreen; autoplay; display-capture');
    pages.appendChild(f);
    l.frame = f;
    l.used = Date.now();
    renderStrip();
    return f;
  }
  function sleep(id) {
    var l = live[id];
    if (!l || !l.frame) return;
    l.frame.remove();
    l.frame = null;
    renderStrip();
  }
  function awake() { return S.accounts.filter(function (a) { return live[a.id] && live[a.id].frame; }); }
  function enforce() {
    var list = awake().filter(function (a) { return a.id !== S.active; })
      .sort(function (x, y) { return (live[x.id].used || 0) - (live[y.id].used || 0); });
    var over = awake().length - S.maxAwake;
    for (var i = 0; i < list.length && over > 0; i++, over--) sleep(list[i].id);
  }
  function show(id) {
    if (id === 'home' && S.layout !== 'list') id = 'chats';
    S.active = id;
    save();
    var list = id === 'chats', home = id === 'home';
    $('list').hidden = !list;
    $('home').hidden = !home;
    pages.hidden = list || home;
    $('nav').hidden = S.layout !== 'list' || home || !S.accounts.length;
    if (home) {
      Array.prototype.forEach.call(pages.children, function (x) { x.classList.remove('on'); });
      renderHome();
    } else if (!list) {
      var f = wake(id);
      live[id].used = Date.now();
      live[id].patrol = false;
      Array.prototype.forEach.call(pages.children, function (x) { x.classList.toggle('on', x === f); });
    } else {
      Array.prototype.forEach.call(pages.children, function (x) { x.classList.remove('on'); });
      renderList();
    }
    enforce();
    renderStrip();
    renderNav();
    var t = document.querySelector('.tile.on');
    if (t && t.scrollIntoView) t.scrollIntoView({ inline: 'nearest', block: 'nearest', behavior: 'smooth' });
  }
  function win(id) { var l = live[id]; try { return l && l.frame && l.frame.contentWindow; } catch (e) { return null; } }
  function openChat(id, name) {
    show(id);
    var t0 = Date.now();
    (function go() {
      var w = win(id);
      if (w && w.__gemspaceOpenChat) { w.__gemspaceOpenChat(name); return; }
      if (Date.now() - t0 < 25000) setTimeout(go, 400);
    })();
  }

  // Sleeping accounts are visited one at a time in the background (≤ 40 s, each at most every 4 min), so
  // their counters stay fresh while the app is open. iOS freezes the whole app in the background anyway.
  setInterval(function () {
    if (!S.patrol || document.hidden) return;
    var now = Date.now();
    Object.keys(live).forEach(function (id) {
      var l = live[id];
      if (l.patrol && l.frame && now - l.patrolAt > 40000) { l.patrol = false; if (id !== S.active) sleep(id); }
    });
    if (awake().length >= S.maxAwake) return;
    var next = S.accounts.filter(function (a) { var l = live[a.id]; return !(l && l.frame) && (!l || !l.checked || now - l.checked > 240000); })
      .sort(function (x, y) { return ((live[x.id] || {}).checked || 0) - ((live[y.id] || {}).checked || 0); })[0];
    if (!next) return;
    wake(next.id);
    var l = live[next.id];
    l.patrol = true; l.patrolAt = now; l.checked = now; l.used = 0;
  }, 10000);

  // ---- bridge for the pages (hovi/inject.js and shared/chats.js call these) ----
  window.__hoviHost = {
    chats: function (id, list, personal) {
      if (!acc(id)) return;
      var c = cache(id);
      c.chats = (list || []).slice(0, 300);
      c.unread = c.chats.reduce(function (t, x) { return t + (x.unread || 0); }, 0);
      c.personal = personal;
      c.time = Date.now();
      save();
      renderStrip();
      if (S.active === 'chats') renderList();
    },
    avatar: function (id, v) { var a = acc(id); if (a && a.avatar !== v) { a.avatar = v; save(); renderStrip(); } },
    signedIn: function (id) { var a = acc(id); if (a && !a.signed) { a.signed = true; save(); } },
    sent: function () {},
    notify: function (id, n) {
      var a = acc(id);
      if (!a) return;
      S.feed.unshift({ account: id, title: n.title, body: n.body, time: Date.now() });
      S.feed = S.feed.slice(0, 100);
      save();
      if (id === S.active && !document.hidden) return;
      toast(a, n);
      if (S.active === 'chats') renderList();
    },
    open: function (id, url) {
      if (!/^https?:|^tg:|^mailto:|^tel:/i.test(url)) return;
      window.open(url, '_blank', 'noopener');
    },
  };

  // ---- strip ----
  function renderStrip() {
    var h = '<button class="tile' + (S.active === 'chats' ? ' on' : '') + '" data-id="chats"><span class="ring"></span><span class="ic feed">' + SVG.chats + '</span>' +
      '<span class="lbl">Все чаты</span>' + (total() ? '<span class="badge">' + total() + '</span>' : '') + '</button>';
    S.accounts.forEach(function (a) {
      var c = cache(a.id), l = live[a.id];
      var asleep = !(l && l.frame);
      var ava = a.avatar ? ' style="background-color:' + a.color + ';background-image:url(\'' + esc(a.avatar).replace(/'/g, '') + '\')"' : ' style="background:' + a.color + '"';
      h += '<button class="tile' + (S.active === a.id ? ' on' : '') + (asleep ? ' sleep' : '') + '" data-id="' + a.id + '"><span class="ring"></span>' +
        '<span class="ava"' + ava + '>' + (a.avatar ? '' : esc(initials(a.name))) + '</span><span class="moon">' + SVG.moon + '</span>' +
        '<span class="lbl">' + esc(a.name) + '</span>' + (c.unread ? '<span class="badge">' + (c.unread > 999 ? '999+' : c.unread) + '</span>' : '') + '</button>';
    });
    h += '<button class="tile" data-act="add"><span class="ic">' + SVG.plus + '</span><span class="lbl">Добавить</span></button>';
    h += '<button class="tile" data-act="settings"><span class="ic">' + SVG.gear + '</span><span class="lbl">Настройки</span></button>';
    $('strip').innerHTML = h;
    $('welcome').hidden = S.accounts.length > 0;
    $('strip').hidden = !S.accounts.length;
    if (!S.accounts.length) { $('home').hidden = true; $('nav').hidden = true; }
    document.body.className = 'lay-' + S.layout;
    if (S.active === 'home') renderHome();
    renderNav();
    try { if (navigator.setAppBadge) (total() ? navigator.setAppBadge(total()) : navigator.clearAppBadge()).catch(function () {}); } catch (e) {}
  }
  // tap: open; hold: the account's menu
  var holdT = 0, held = false;
  $('strip').addEventListener('pointerdown', function (e) {
    var t = e.target.closest('.tile[data-id]');
    held = false;
    if (!t || t.dataset.id === 'chats') return;
    holdT = setTimeout(function () { held = true; if (navigator.vibrate) navigator.vibrate(10); menu(t.dataset.id); }, 500);
  });
  ['pointerup', 'pointercancel', 'pointerleave'].forEach(function (ev) { $('strip').addEventListener(ev, function () { clearTimeout(holdT); }); });
  $('strip').addEventListener('scroll', function () { clearTimeout(holdT); }, { passive: true });
  $('strip').addEventListener('contextmenu', function (e) { e.preventDefault(); });
  document.addEventListener('click', function (e) {
    var b = e.target.closest('[data-act]');
    if (b) { act(b.dataset.act, b); return; }
    var t = e.target.closest('.tile[data-id]');
    if (t && !held) show(t.dataset.id);
  });
  function act(name, el) {
    if (name === 'home') return show('home');
    if (name === 'add') return editSheet(null);
    if (name === 'settings') return settings();
    if (name === 'close') return closeSheet();
  }

  // ---- «Список аккаунтов» layout: a home list like iOS Messages, an opened account has a back bar ----
  function lastChat(id) {
    var l = cache(id).chats || [];
    var best = null;
    l.forEach(function (c) { if (!best || tv(c.time) > tv(best.time)) best = c; });
    return best;
  }
  function renderHome() {
    var q = $('hq').value.trim().toLowerCase();
    var t = total();
    var h = q ? '' : '<button class="hr' + (t ? ' u' : '') + '" data-open="chats"><span class="a feed">' + SVG.chats + '</span><span class="m"><span class="t"><span class="n">Все чаты</span></span>' +
      '<span class="b"><span class="p">Чаты всех аккаунтов одним списком</span>' + (t ? '<b>' + t + '</b>' : '') + '</span></span></button>';
    S.accounts.forEach(function (a) {
      if (q && a.name.toLowerCase().indexOf(q) < 0) return;
      var c = cache(a.id), l = live[a.id], asleep = !(l && l.frame), lc = lastChat(a.id);
      var ava = a.avatar ? 'background-color:' + a.color + ';background-image:url(\'' + esc(a.avatar).replace(/'/g, '') + '\')' : 'background:' + a.color;
      var p = lc ? esc(lc.name) + ': ' + esc(lc.preview) : (a.signed ? '' : 'Нажмите, чтобы войти');
      h += '<button class="hr' + (c.unread ? ' u' : '') + (asleep ? ' sleep' : '') + '" data-open="' + a.id + '"><span class="a" style="' + ava + '">' + (a.avatar ? '' : esc(initials(a.name))) + '</span>' +
        '<span class="m"><span class="t"><span class="n">' + esc(a.name) + '</span><span class="tm">' + (lc ? esc(lc.time) : '') + '</span></span>' +
        '<span class="b"><span class="p">' + p + '</span>' + (c.unread ? '<b>' + (c.unread > 999 ? '999+' : c.unread) + '</b>' : asleep ? '<span class="z">' + SVG.moon + '</span>' : '') + '</span></span></button>';
    });
    h += '<button class="addrow" data-act="add">+ Добавить аккаунт</button>';
    $('hrows').innerHTML = h;
  }
  $('hq').addEventListener('input', renderHome);
  $('home').querySelector('.gear').innerHTML = SVG.gear;
  // tap: open; hold: the account's menu (as on the strip)
  var hHold = 0, hHeld = false;
  $('hrows').addEventListener('pointerdown', function (e) {
    var r = e.target.closest('[data-open]'); hHeld = false;
    if (!r || r.dataset.open === 'chats') return;
    hHold = setTimeout(function () { hHeld = true; menu(r.dataset.open); }, 500);
  });
  ['pointerup', 'pointercancel', 'pointerleave'].forEach(function (ev) { $('hrows').addEventListener(ev, function () { clearTimeout(hHold); }); });
  $('hrows').addEventListener('scroll', function () { clearTimeout(hHold); }, { passive: true });
  $('hrows').addEventListener('contextmenu', function (e) { e.preventDefault(); });
  $('hrows').addEventListener('click', function (e) { var r = e.target.closest('[data-open]'); if (r && !hHeld) show(r.dataset.open); });
  function renderNav() {
    if ($('nav').hidden) return;
    var other = 0;
    S.accounts.forEach(function (a) { if (a.id !== S.active) other += cache(a.id).unread || 0; });
    $('navb').hidden = !other; $('navb').textContent = other;
    var a = acc(S.active);
    $('navt').innerHTML = a ? '<i style="background:' + a.color + (a.avatar ? ';background-image:url(\'' + esc(a.avatar).replace(/'/g, '') + '\')' : '') + '">' + (a.avatar ? '' : esc(initials(a.name))) + '</i>' + esc(a.name) : 'Все чаты';
  }

  // ---- «Все чаты» and «Лента» ----
  var tab = 'chats', filter = 'all';
  $('list').querySelector('.seg').addEventListener('click', function (e) {
    var b = e.target.closest('button'); if (!b) return;
    tab = b.dataset.tab;
    Array.prototype.forEach.call(this.children, function (x) { x.classList.toggle('on', x === b); });
    renderList();
  });
  $('q').addEventListener('input', renderList);
  $('chips').addEventListener('click', function (e) { var b = e.target.closest('button'); if (b && b.dataset.f !== 'clear-feed') { filter = b.dataset.f; renderList(); } });
  function tv(t) {
    var m = /^(\d+):(\d+)$/.exec(t || '');
    if (m) return 1e6 + (+m[1]) * 60 + (+m[2]);
    if (/^(вчера|yesterday)$/i.test(t)) return 5e5;
    return /^(пн|вт|ср|чт|пт|сб|вс|mon|tue|wed|thu|fri|sat|sun)/i.test(t) ? 1e5 : 0;
  }
  function renderList() {
    var feed = tab === 'feed';
    $('q').parentElement.hidden = feed;
    var rows = $('rows');
    if (feed) {
      $('chips').innerHTML = S.feed.length ? '<button data-f="clear-feed">Очистить</button>' : '';
      rows.innerHTML = S.feed.length ? S.feed.map(function (f, i) {
        var a = acc(f.account); if (!a) return '';
        var d = new Date(f.time), tt = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
        return '<button class="gr" data-feed="' + i + '"><span class="gw"><span class="c" style="background:' + a.color + '">' + esc(initials(a.name)) + '</span></span>' +
          '<span class="gm"><span class="gt"><span class="fa" style="flex:1">' + esc(a.name) + '</span><small>' + tt + '</small></span><span class="gn" style="display:block">' + esc(f.title) + '</span><span class="gp" style="display:block">' + esc(f.body) + '</span></span></button>';
      }).join('') : '<p class="empty">Здесь появятся сообщения всех аккаунтов, пока Hovi Space открыт.</p>';
      return;
    }
    var q = $('q').value.trim().toLowerCase();
    var all = [];
    S.accounts.forEach(function (a) { (cache(a.id).chats || []).forEach(function (c, i) { all.push([a, c, i]); }); });
    var unread = all.filter(function (r) { return r[1].unread; }).length;
    $('chips').innerHTML = '<button data-f="all"' + (filter === 'all' ? ' class="on"' : '') + '>Все</button>' +
      '<button data-f="unread"' + (filter === 'unread' ? ' class="on"' : '') + '>Непрочитанные ' + (unread ? '<b>' + unread + '</b>' : '') + '</button>' +
      S.accounts.map(function (a) { return '<button data-f="' + a.id + '"' + (filter === a.id ? ' class="on"' : '') + '><i style="background:' + a.color + '"></i>' + esc(a.name) + '</button>'; }).join('');
    var list = all.filter(function (r) {
      if (filter === 'unread' && !r[1].unread) return false;
      if (filter !== 'all' && filter !== 'unread' && r[0].id !== filter) return false;
      return !q || r[1].name.toLowerCase().indexOf(q) >= 0 || (r[1].preview || '').toLowerCase().indexOf(q) >= 0;
    }).sort(function (x, y) { return tv(y[1].time) - tv(x[1].time) || x[2] - y[2]; });
    rows.innerHTML = list.length ? list.slice(0, 400).map(function (r) {
      var a = r[0], c = r[1];
      var av = c.avatar ? 'background-image:url(\'' + esc(c.avatar).replace(/'/g, '') + '\')' : 'background:' + chatColor(c.name);
      return '<button class="gr' + (c.unread ? ' u' : '') + '" data-acc="' + a.id + '" data-chat="' + esc(c.name) + '"><span class="gw"><span class="c" style="' + av + '">' + (c.avatar ? '' : esc(initials(c.name))) + '</span>' +
        '<i style="background:' + a.color + '">' + esc(a.name[0] || '').toUpperCase() + '</i></span><span class="gm"><span class="gt"><span class="gn">' + esc(c.name) + '</span><small>' + esc(c.time) + '</small></span>' +
        '<span class="gb"><span class="gp">' + esc(c.preview) + '</span>' + (c.unread ? '<b>' + c.unread + '</b>' : '') + '</span></span></button>';
    }).join('') : '<p class="empty">' + (S.accounts.length ? 'Чаты появятся, когда аккаунты загрузятся.' : 'Добавьте аккаунт.') + '</p>';
  }
  $('rows').addEventListener('click', function (e) {
    var r = e.target.closest('.gr'); if (!r) return;
    if (r.dataset.acc) openChat(r.dataset.acc, r.dataset.chat);
    else if (r.dataset.feed) { var f = S.feed[+r.dataset.feed]; if (f && acc(f.account)) openChat(f.account, f.title); }
  });
  $('chips').addEventListener('click', function (e) {
    var b = e.target.closest('[data-f="clear-feed"]'); if (b) { S.feed = []; save(); renderList(); }
  });

  // ---- banner ----
  var toastT = 0, toastN = null;
  function toast(a, n) {
    var t = $('toast');
    toastN = { id: a.id, n: n };
    t.innerHTML = '<span class="a" style="background:' + a.color + '">' + esc(initials(a.name)) + '</span><span class="m"><small>' + esc(a.name) + '</small><b>' + esc(n.title) + '</b><p>' + esc(n.body) + '</p></span>';
    t.hidden = false;
    clearTimeout(toastT);
    toastT = setTimeout(function () { t.hidden = true; }, 4500);
  }
  $('toast').addEventListener('click', function () {
    $('toast').hidden = true;
    if (!toastN) return;
    var x = toastN; show(x.id);
    try { if (typeof x.n.onclick === 'function') x.n.onclick({ type: 'click' }); (x.n._click || []).forEach(function (f) { f({ type: 'click' }); }); } catch (e) {}
  });

  // ---- sheets ----
  function sheet(html) {
    var s = $('sheet');
    s.innerHTML = '<div><div class="grab"></div>' + html + '</div>';
    s.hidden = false;
    return s.firstChild;
  }
  function closeSheet() { $('sheet').hidden = true; $('sheet').innerHTML = ''; }
  $('sheet').addEventListener('click', function (e) { if (e.target === this) closeSheet(); });

  function editSheet(id) {
    var a = id ? acc(id) : null;
    var color = a ? a.color : COLORS[S.accounts.length % COLORS.length];
    var box = sheet('<h2>' + (a ? 'Изменить аккаунт' : 'Новый аккаунт') + '</h2><div class="fld">Название</div>' +
      '<input class="inp" id="ename" maxlength="40" placeholder="Например, Продажи" value="' + esc(a ? a.name : '') + '">' +
      '<div class="sws" id="ecol">' + COLORS.map(function (c) { return '<button data-c="' + c + '" style="background:' + c + '"' + (c === color ? ' class="sel"' : '') + '></button>'; }).join('') + '</div>' +
      '<button class="pbtn" id="eok">' + (a ? 'Сохранить' : 'Добавить и войти') + '</button><button class="gbtn" data-act="close">Отмена</button>');
    box.querySelector('#ecol').addEventListener('click', function (e) {
      var b = e.target.closest('button'); if (!b) return;
      color = b.dataset.c;
      Array.prototype.forEach.call(this.children, function (x) { x.classList.toggle('sel', x === b); });
    });
    box.querySelector('#eok').addEventListener('click', function () {
      var name = box.querySelector('#ename').value.trim() || 'Аккаунт ' + (S.accounts.length + 1);
      if (a) { a.name = name; a.color = color; save(); closeSheet(); renderStrip(); return; }
      var nid = 'a' + Date.now().toString(36) + Math.floor(Math.random() * 1e4).toString(36);
      S.accounts.push({ id: nid, name: name, color: color });
      save(); closeSheet(); show(nid);
    });
    if (!a) setTimeout(function () { box.querySelector('#ename').focus(); }, 300);
  }

  function menu(id) {
    var a = acc(id); if (!a) return;
    var l = live[id], up = l && l.frame;
    var box = sheet('<h2>' + esc(a.name) + '</h2>' +
      '<button class="mi" data-m="edit">Изменить название и цвет</button>' +
      '<button class="mi" data-m="reload">Перезагрузить</button>' +
      (up && id !== S.active ? '<button class="mi" data-m="sleep">Усыпить сейчас</button>' : '') +
      '<button class="mi" data-m="left">Левее</button><button class="mi" data-m="right">Правее</button>' +
      '<button class="mi red" data-m="del">Удалить аккаунт</button><button class="gbtn" data-act="close">Отмена</button>');
    box.addEventListener('click', function (e) {
      var b = e.target.closest('[data-m]'); if (!b) return;
      var m = b.dataset.m, i = S.accounts.indexOf(a);
      if (m === 'edit') return editSheet(id);
      closeSheet();
      if (m === 'reload') { sleep(id); if (S.active === id) show(id); else wake(id); }
      if (m === 'sleep') sleep(id);
      if (m === 'left' && i > 0) { S.accounts.splice(i, 1); S.accounts.splice(i - 1, 0, a); save(); renderStrip(); }
      if (m === 'right' && i < S.accounts.length - 1) { S.accounts.splice(i, 1); S.accounts.splice(i + 1, 0, a); save(); renderStrip(); }
      if (m === 'del') confirmDelete(id);
    });
  }
  function confirmDelete(id) {
    var a = acc(id);
    var box = sheet('<h2>Удалить «' + esc(a.name) + '»?</h2><p class="ws" style="margin-top:0">Вход в этот аккаунт на iPhone будет сброшен. Сам аккаунт Gem Space и его чаты не пострадают.</p>' +
      '<button class="pbtn" id="dok">Удалить</button><button class="gbtn" data-act="close">Отмена</button>');
    box.querySelector('#dok').addEventListener('click', function () {
      sleep(id);
      var P = 'hovi:' + id + ':';
      var keys = [];
      for (var i = 0; i < localStorage.length; i++) { var k = localStorage.key(i); if (k && k.indexOf(P) === 0) keys.push(k); }
      keys.forEach(function (k) { localStorage.removeItem(k); });
      try {
        if (indexedDB.databases) indexedDB.databases().then(function (l) { l.forEach(function (d) { if (d.name && d.name.indexOf(P) === 0) indexedDB.deleteDatabase(d.name); }); });
      } catch (e) {}
      S.accounts = S.accounts.filter(function (x) { return x.id !== id; });
      delete S.cache[id]; delete live[id];
      S.feed = S.feed.filter(function (f) { return f.account !== id; });
      save(); closeSheet();
      show(S.active === id ? (S.layout === 'list' ? 'home' : S.accounts[0] ? S.accounts[0].id : 'chats') : S.active);
    });
  }

  function settings() {
    var LAY = [['top', 'Полоса сверху'], ['bottom', 'Полоса снизу'], ['list', 'Список']];
    var box = sheet('<h2>Настройки</h2>' +
      '<div class="slbl">Вид</div><div class="scard" style="padding-top:12px"><div class="seg3" id="slay">' +
      LAY.map(function (l) { return '<button data-lay="' + l[0] + '"' + (S.layout === l[0] ? ' class="on"' : '') + '>' + l[1] + '</button>'; }).join('') + '</div></div>' +
      '<div class="slbl">Память</div><div class="scard">' +
      '<div class="srow"><div class="st"><b>Загружено одновременно</b><small>Остальные аккаунты спят и просыпаются по нажатию. Больше трёх iPhone может не потянуть.</small></div>' +
      '<div class="stp"><button data-s="-">−</button><span id="smax">' + S.maxAwake + '</span><button data-s="+">+</button></div></div>' +
      '<div class="srow"><div class="st"><b>Проверять спящие</b><small>По одному, пока приложение открыто, чтобы счётчики были свежими</small></div>' +
      '<button class="sbtn" data-s="patrol" style="font-weight:800;color:var(--acc)">' + (S.patrol ? 'Вкл' : 'Выкл') + '</button></div></div>' +
      '<div class="slbl">Уведомления</div><div class="scard"><div class="srow"><div class="st"><small>iPhone замораживает веб-приложения в фоне, а у веб-версии Gem Space нет push-уведомлений. ' +
      'Поэтому о новых сообщениях Hovi Space сообщает, только пока открыт: счётчиками, «Лентой» и баннером сверху.</small></div></div></div>' +
      '<div class="slbl">Установка</div><div class="scard"><div class="srow"><div class="st"><small>' + installText() + '</small></div></div></div>' +
      '<p class="note">Hovi Space ' + VERSION + ' для iPhone. Внутри обычная веб-версия Gem Space, Hovi Space её не изменяет.</p>' +
      '<button class="gbtn" data-act="close">Готово</button>');
    box.addEventListener('click', function (e) {
      var ly = e.target.closest('[data-lay]');
      if (ly) {
        S.layout = ly.dataset.lay; save();
        Array.prototype.forEach.call(box.querySelectorAll('[data-lay]'), function (x) { x.classList.toggle('on', x === ly); });
        show(S.layout === 'list' ? 'home' : (S.active === 'home' ? 'chats' : S.active));
        return;
      }
      var b = e.target.closest('[data-s]'); if (!b) return;
      if (b.dataset.s === '-') S.maxAwake = Math.max(1, S.maxAwake - 1);
      if (b.dataset.s === '+') S.maxAwake = Math.min(8, S.maxAwake + 1);
      if (b.dataset.s === 'patrol') { S.patrol = !S.patrol; b.textContent = S.patrol ? 'Вкл' : 'Выкл'; }
      box.querySelector('#smax').textContent = S.maxAwake;
      save(); enforce();
    });
  }
  function standalone() { return navigator.standalone === true || matchMedia('(display-mode: standalone)').matches; }
  function installText() {
    return standalone() ? 'Hovi Space установлен на экран «Домой».'
      : 'Откройте этот адрес в Safari, нажмите <b>Поделиться</b> внизу, затем <b>«На экран „Домой“»</b>. Так Hovi Space откроется без адресной строки, как обычное приложение.';
  }

  // ---- start ----
  if (!standalone()) { $('install').innerHTML = installText(); $('install').hidden = false; }
  renderStrip();
  document.body.className = 'lay-' + S.layout;
  if (S.accounts.length) show(S.layout === 'list' ? 'home' : S.active); else $('list').hidden = true;
  window.addEventListener('pagehide', function () { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) {} });
  document.addEventListener('visibilitychange', function () { if (document.hidden) try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) {} });
})();
