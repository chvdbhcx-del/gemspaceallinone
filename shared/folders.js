// Hivo Space: chat folders «Все / Личные» above Gem Space's own chat list, as in Telegram. «Личные» shows only
// personal chats (one to one, bots, saved messages): no groups, no channels. After them a tab for every status
// (shared/crm.js) that some chat has: it shows only the chats with that status.
// Gem Space's list is virtualized (rows are placed by their index), so rows can't just be hidden. Instead
// Gem Space's own chat store gives a shorter list: GroupsStore.chatGroups (the list of its «Чаты» panel) is
// a MobX computed value, and its derivation is wrapped to drop groups and channels while «Личные» is on.
// Gem Space's unread counters (the page title, the badge of «Чаты») are computed from chatGroups too, so they
// are wrapped to keep counting the full list: the red dot of an account never changes with the folder.
// While any Gem Space window is open (forward a message, new message...) the folder is off, so its chat
// pickers show every chat (App.popups, Gem Space's PopupsStore). Bundle checked 2026-12-16: MobX 6, GroupsStore.chatGroups/hasNewGroupMessagesWithout
// Mute/newGroupMessagesWithoutMuteCount computed, SidebarPanelStore.panelMode ('allGroups' | 'chats' | ...).
// If any of that is missing the tabs never show and Gem Space works as before.
(function () {
  if (window.__hoviFolders) return;
  window.__hoviFolders = true;
  if (!window.__hoviWeb && !/(^|\.)gemspace\.com$/.test(location.hostname)) return;

  var ROW = '[data-test="group-link"]';
  var SEARCH = '[data-test="group-search"]';
  var KEY = 'hovi.folder';
  var MX = null; // MobX, as Gem Space's bundle has it
  var ROOT = null; // Gem Space's stores
  var box = null; // observable: the folder in effect ('' none, 'p2p', 's:<status id>')
  var ver = null; // observable: bumped when a chat's status changes (shared/crm.js), the status folder recomputes
  var folder = 'all';
  var prevPanel = '';
  var bornAt = Date.now();
  var metaCame = false; // the statuses have come from Hivo Space (possibly none)
  try { folder = localStorage.getItem(KEY) || 'all'; prevPanel = localStorage.getItem(KEY + '.prev') || ''; } catch (e) {}
  if (folder !== 'p2p' && !/^s:/.test(folder)) folder = 'all';

  // statuses, as shared/crm.js keeps them (by the chat's name, as the list shows it)
  function statuses() {
    try { var l = window.__hoviStatusList && window.__hoviStatusList(); return Array.isArray(l) ? l : []; } catch (e) { return []; }
  }
  function titleOf(g) {
    var t = '';
    try { t = g.title || g.avatarTitle || ''; } catch (e) {}
    return String(t).replace(/\s+/g, ' ').trim().slice(0, 80);
  }
  function statusIdOf(g) {
    try { return (window.__hoviStatusIdOf && window.__hoviStatusIdOf(titleOf(g))) || ''; } catch (e) { return ''; }
  }
  function isFolder(f) {
    if (f === 'all' || f === 'p2p') return true;
    var id = /^s:/.test(f) ? f.slice(2) : '';
    return !!id && statuses().some(function (s) { return s && s.id === id; });
  }
  function keep(f, g) {
    if (f === 'p2p') return isP2P(g);
    return statusIdOf(g) === f.slice(2);
  }

  function find() {
    var req = null;
    try {
      var key = Object.keys(window).filter(function (k) { return /^webpackChunk/.test(k); })[0];
      var chunk = key && window[key];
      if (chunk && chunk.push) chunk.push([['hovi-folders-' + Date.now()], {}, function (r) { req = r; }]);
    } catch (e) {}
    if (!req || !req.m) return false;
    var fts = Function.prototype.toString;
    for (var id in req.m) {
      var src = '';
      try { src = fts.call(req.m[id]); } catch (e) { continue; }
      var d = null;
      if (!MX && src.indexOf('_getAdministration:()=>') >= 0 && src.indexOf('makeObservable:()=>') >= 0) {
        try { d = req(id); } catch (e) {}
        if (d && typeof d._getAdministration === 'function' && d.observable && typeof d.reaction === 'function' && typeof d.runInAction === 'function') MX = d;
      } else if (!ROOT && src.indexOf('GroupsStore') >= 0 && src.indexOf('SidebarPanelStore') >= 0 && /^[^{]*\{[^]{0,200}default:\(\)=>/.test(src)) {
        try { d = req(id).default; } catch (e) {}
        if (d && d.GroupsStore && d.GroupsStore.data && d.SidebarPanelStore && typeof d.SidebarPanelStore.setPanelMode === 'function') ROOT = d;
      }
      if (MX && ROOT) return true;
    }
    return false;
  }

  function isP2P(g) {
    if (!g) return false;
    try {
      if (g.isChannel) return false;
      return g.type === 'group.private.single' || !!g.isP2P || !!g.isBot || !!g.isSavedMessages;
    } catch (e) { return false; }
  }

  // the computed value of a store property, if it is one MobX lets us wrap
  function computedOf(obj, prop) {
    try {
      var cv = MX._getAdministration(obj, prop);
      return cv && typeof cv.derivation === 'function' ? cv : null;
    } catch (e) { return null; }
  }
  // the computed value is recomputed at once with its new derivation (as when something it reads changes)
  // (MobX's own names, as Gem Space's bundle keeps them; without them the change shows at the next update)
  function stale(cv) {
    if (!('dependenciesState_' in cv)) return;
    if (cv.dependenciesState_ === 0 && typeof cv.onBecomeStale_ === 'function') cv.onBecomeStale_();
    if (cv.dependenciesState_ !== -1) cv.dependenciesState_ = 2;
  }

  var installed = false;
  function install() {
    var GS = ROOT.GroupsStore;
    var chat = computedOf(GS, 'chatGroups');
    var counters = ['hasNewGroupMessagesWithoutMute', 'newGroupMessagesWithoutMuteCount'].map(function (p) { return computedOf(GS, p); });
    if (!chat || !counters[0] || !counters[1]) return false;
    box = MX.observable.box('');
    ver = MX.observable.box(0);
    var full = chat.derivation;
    chat.derivation = function () {
      var f = box.get();
      if (f && f !== 'p2p') ver.get();
      var list = full.call(this);
      return f && list && list.filter ? list.filter(function (g) { return keep(f, g); }) : list;
    };
    // the counters see the full list whatever the folder: their own derivation, with chatGroups unfiltered
    counters.forEach(function (cv) {
      var own = cv.derivation;
      cv.derivation = function () {
        var scope = Object.create(this, { chatGroups: { value: full.call(this) } });
        return own.call(scope);
      };
    });
    try { MX.runInAction(function () { stale(chat); counters.forEach(stale); }); } catch (e) {}
    installed = true;
    return true;
  }

  function panel() {
    try { return String(ROOT.SidebarPanelStore.panelMode || ''); } catch (e) { return ''; }
  }
  function setPanel(m) {
    try { ROOT.SidebarPanelStore.setPanelMode(m); } catch (e) {}
  }
  // a Gem Space window is open: its popups store (App.popups.data, read by MobX, so a window opening turns the
  // folder off at once) or, if that is not found, a role="dialog" in the page
  function dialogOpen() {
    try {
      var d = ROOT.App && ROOT.App.popups && ROOT.App.popups.data;
      if (d && typeof d.length === 'number' && d.length > 0) return true;
    } catch (e) {}
    return !!document.querySelector('[role="dialog"]');
  }
  function apply() {
    if (!box) return;
    // a status deleted (once the statuses have come: just after a start they are not there yet) ends its folder
    if (folder !== 'all' && !isFolder(folder) && metaCame) {
      folder = 'all';
      var m = panel();
      if (prevPanel && (m === 'chats' || m === 'none')) setPanel(prevPanel);
      prevPanel = '';
      save();
    }
    var on = folder !== 'all' && isFolder(folder) && !dialogOpen() ? folder : '';
    // the whole list is remembered first (shared/chats.js): a folder must not take chats out of «Все чаты».
    // After a start with a folder open the list is waited for, 10 s at most
    if (on && !box.get() && window.__hoviChatsKeep && !window.__hoviChatsKeep() && Date.now() - bornAt < 10000) {
      soon();
      return;
    }
    if (on && panel() !== 'chats' && panel() !== 'none') setPanel('chats');
    if (box.get() !== on) {
      try { MX.runInAction(function () { box.set(on); }); } catch (e) {}
    }
  }
  function save() {
    try { localStorage.setItem(KEY, folder); localStorage.setItem(KEY + '.prev', prevPanel); } catch (e) {}
  }

  // ---------- the tabs ----------
  var strip = null, holder = null, bar = null;
  var counts = { all: 0, p2p: 0 };
  var tabsSig = '';
  var shownTab = ''; // the tab last brought into view: a redraw must not take back where the user scrolled the row

  function style() {
    if (document.getElementById('hovi-folders-css')) return;
    var st = document.createElement('style');
    st.id = 'hovi-folders-css';
    st.textContent = [
      '.hovi-folders{position:relative;display:flex;gap:2px;padding:0 10px;flex-shrink:0;border-bottom:1px solid var(--base-30,#e7e6e8);',
      'font:var(--font-subtitle-2,500 15px/20px Roboto,Arial,sans-serif)}',
      '.hovi-folders[hidden]{display:none}',
      '.hovi-folders{overflow-x:auto;overflow-y:hidden;scrollbar-width:none}.hovi-folders::-webkit-scrollbar{display:none}',
      '.hovi-ft{flex-shrink:0;white-space:nowrap;-webkit-user-select:none;user-select:none}',
      // level with the middle of the capital letters, a little above the middle of the line
      '.hovi-fd{width:8px;height:8px;border-radius:50%;flex-shrink:0;transform:translateY(-.6px)}',
      // motion layer: the strip fades down into place when it shows (the animation replays on every show)
      '.hovi-folders{animation:hovi-fdrop .25s cubic-bezier(.22,1,.36,1) both}@keyframes hovi-fdrop{from{opacity:0;transform:translateY(-.5rem)}}',
      '.hovi-fn{animation:hovi-fbadge .15s cubic-bezier(.34,1.32,.64,1) both}@keyframes hovi-fbadge{from{transform:scale(0);opacity:0}}',
      '.hovi-ft{all:unset;box-sizing:border-box;position:relative;display:flex;align-items:center;gap:7px;padding:9px 12px 11px;cursor:pointer;',
      'color:var(--base-80,#65636b);font-weight:600;border-radius:10px 10px 0 0;transition:color .15s cubic-bezier(.22,1,.36,1),background-color .15s cubic-bezier(.22,1,.36,1);-webkit-tap-highlight-color:transparent}',
      '.hovi-ft:hover{color:var(--base-110,#1f1f21);background:var(--base-17,#f3f3f3)}',
      '.hovi-ft:focus-visible{outline:2px solid var(--brand-primary-40,#ff4d4d);outline-offset:-2px}',
      '.hovi-ft.on{color:var(--brand-primary-40,#ff4d4d)}',
      '.hovi-fn{min-width:20px;height:20px;padding:0 6px;box-sizing:border-box;border-radius:10px;background:var(--base-80,#8e8d93);color:var(--base-0,#fff);',
      'font:700 12px/20px var(--primary-font-family,Roboto,Arial,sans-serif);text-align:center;font-variant-numeric:tabular-nums;transition:background-color .15s cubic-bezier(.22,1,.36,1)}',
      '.hovi-fn:empty{display:none}',
      '.hovi-ft.on .hovi-fn{background:var(--brand-primary-40,#ff4d4d);color:#fff}',
      '.hovi-fbar{position:absolute;left:0;bottom:-1px;width:0;height:3px;border-radius:3px 3px 0 0;background:var(--brand-primary-40,#ff4d4d);',
      'transition:transform .3s cubic-bezier(.25,1,.5,1),width .3s cubic-bezier(.25,1,.5,1)}',
      '@media (prefers-color-scheme:dark){.hovi-folders{border-bottom-color:var(--base-30,#2a292d)}',
      '.hovi-ft{color:var(--base-80,#a9a8ad)}.hovi-ft:hover{color:var(--base-110,#ececee);background:var(--base-17,#2c2c30)}}',
      '@media (prefers-reduced-motion:reduce){.hovi-fbar,.hovi-ft,.hovi-fn{transition:none}.hovi-folders,.hovi-fn{animation:none}}',
    ].join('');
    (document.head || document.documentElement).appendChild(st);
  }

  // A mouse can't scroll a row sideways by itself: its wheel does it here, and so does pressing and pulling the row.
  // A pull is not a click on the tab under it; a finger and a touchpad scroll the row themselves.
  function sideScroll(el) {
    var id = null, x0 = 0, left = 0, moved = false;
    el.addEventListener('wheel', function (e) {
      if (e.ctrlKey || el.scrollWidth <= el.clientWidth || Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
      el.scrollLeft += e.deltaY * (e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? el.clientWidth : 1);
      e.preventDefault();
    }, { passive: false });
    el.addEventListener('pointerdown', function (e) {
      moved = false;
      id = e.pointerType === 'mouse' && e.button === 0 && el.scrollWidth > el.clientWidth ? e.pointerId : null;
      x0 = e.clientX;
    });
    el.addEventListener('pointermove', function (e) {
      if (id === null || e.pointerId !== id) return;
      if (!(e.buttons & 1)) { id = null; return; }
      if (!moved) {
        if (Math.abs(e.clientX - x0) < 5) return;
        moved = true;
        x0 = e.clientX;
        left = el.scrollLeft;
        try { el.setPointerCapture(id); } catch (err) {}
      }
      el.scrollLeft = left - (e.clientX - x0);
    });
    function end() {
      id = null;
      if (moved) setTimeout(function () { moved = false; }, 0); // after the click that ends the pull
    }
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
    el.addEventListener('click', function (e) {
      if (moved) { moved = false; e.stopPropagation(); e.preventDefault(); }
    }, true);
  }

  function build() {
    style();
    strip = document.createElement('div');
    strip.className = 'hovi-folders';
    strip.setAttribute('data-hovi', 'folders');
    strip.setAttribute('role', 'tablist');
    tabsSig = '';
    tabs();
    sideScroll(strip);
    strip.addEventListener('click', function (e) {
      var b = e.target.closest && e.target.closest('.hovi-ft');
      if (b) choose(b.getAttribute('data-f'));
    });
    strip.addEventListener('keydown', function (e) {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      var all = [].map.call(strip.querySelectorAll('.hovi-ft'), function (b) { return b.getAttribute('data-f'); });
      var i = all.indexOf(folder);
      var f = all[(i + (e.key === 'ArrowRight' ? 1 : all.length - 1)) % all.length];
      choose(f);
      var b = strip.querySelector('[data-f="' + cssq(f) + '"]');
      if (b) b.focus();
      e.preventDefault();
    });
  }
  function cssq(s) { return String(s).replace(/["\\]/g, '\\$&'); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function color(c) { return /^#[0-9a-f]{3,8}$/i.test(String(c || '')) ? c : '#78909c'; }
  // the statuses some chat of this account has (or the one chosen), in the user's order
  function shownStatuses() {
    var used = Object.create(null);
    try {
      ROOT.GroupsStore.groups.forEach(function (g) { var id = g && !g.isFake && statusIdOf(g); if (id) used[id] = 1; });
    } catch (e) {}
    return statuses().filter(function (s) { return s && s.id && (used[s.id] || folder === 's:' + s.id); });
  }
  // the tabs: «Все», «Личные», then a tab for each status in use (rebuilt only when that list changes)
  function tabs() {
    if (!strip) return;
    var st = shownStatuses();
    var sig = JSON.stringify(st.map(function (s) { return [s.id, s.name, s.color]; }));
    if (sig === tabsSig && strip.querySelector('.hovi-fbar')) return;
    tabsSig = sig;
    strip.innerHTML = '<button class="hovi-ft" role="tab" data-f="all">Все<span class="hovi-fn"></span></button>' +
      '<button class="hovi-ft" role="tab" data-f="p2p">Личные<span class="hovi-fn"></span></button>' +
      st.map(function (s) {
        return '<button class="hovi-ft" role="tab" data-f="s:' + esc(s.id) + '" title="Чаты со статусом «' + esc(s.name) + '»">' +
          '<i class="hovi-fd" style="background:' + color(s.color) + '"></i>' + esc(s.name) + '<span class="hovi-fn"></span></button>';
      }).join('') + '<i class="hovi-fbar"></i>';
    bar = strip.querySelector('.hovi-fbar');
  }

  // the element that holds Gem Space's chat list, right under its search field: the tabs go in front of it
  function findHolder() {
    var row = document.querySelector(ROW);
    if (row) {
      for (var el = row.parentElement, i = 0; el && el !== document.body && i < 25; el = el.parentElement, i++) {
        var p = el.previousElementSibling;
        if (p && p !== strip && (p.matches(SEARCH) || p.querySelector(SEARCH))) return el;
        if (strip && p === strip && strip.previousElementSibling && strip.previousElementSibling.querySelector(SEARCH)) return el;
      }
      return null;
    }
    return holder && holder.isConnected ? holder : null;
  }

  function moveBar(anim) {
    if (!strip || strip.hidden) return;
    var b = strip.querySelector('.hovi-ft.on');
    if (!b || !b.offsetWidth) return;
    if (shownTab !== folder) {
      shownTab = folder;
      if (strip.scrollWidth > strip.clientWidth && b.scrollIntoView) {
        try { b.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: anim ? 'smooth' : 'auto' }); } catch (e) {}
      }
    }
    if (!anim) bar.style.transition = 'none';
    bar.style.width = Math.max(0, b.offsetWidth - 24) + 'px';
    bar.style.transform = 'translateX(' + (b.offsetLeft + 12) + 'px)';
    if (!anim) { void bar.offsetWidth; bar.style.transition = ''; }
  }

  function draw(anim) {
    if (!strip) return;
    tabs();
    var tabs_ = strip.querySelectorAll('.hovi-ft');
    for (var i = 0; i < tabs_.length; i++) {
      var f = tabs_[i].getAttribute('data-f');
      var on = f === folder;
      tabs_[i].classList.toggle('on', on);
      tabs_[i].setAttribute('aria-selected', on ? 'true' : 'false');
      tabs_[i].tabIndex = on ? 0 : -1;
      var n = counts[f] || 0;
      var fn = tabs_[i].querySelector('.hovi-fn'), txt = n ? (n > 99 ? '99+' : String(n)) : '';
      if (fn.textContent !== txt) {
        var had = fn.textContent;
        fn.textContent = txt;
        // a counter that changes its value gives a small pop (badge); one that appears pops by its CSS animation
        if (had && txt && anim && fn.animate) {
          try { if (!matchMedia('(prefers-reduced-motion: reduce)').matches) fn.animate([{ transform: 'scale(1.25)' }, { transform: 'none' }], { duration: 150, easing: 'cubic-bezier(.34,1.32,.64,1)' }); } catch (e) {}
        }
      }
    }
    moveBar(anim);
  }

  function place() {
    if (!installed) return;
    apply();
    var m = panel();
    var search = document.querySelector(SEARCH);
    var input = search && (search.matches('input') ? search : search.querySelector('input'));
    var show = (m === 'allGroups' || m === 'chats' || m === 'none') && !(input && input.value.trim());
    var h = findHolder();
    if (!h) { if (strip && strip.isConnected && !(holder && holder.isConnected)) strip.remove(); return; }
    holder = h;
    if (!strip) build();
    var fresh = false;
    if (strip.nextElementSibling !== h || !strip.isConnected) { h.parentElement.insertBefore(strip, h); fresh = true; }
    if (strip.hidden === show) { strip.hidden = !show; fresh = true; }
    draw(!fresh);
  }

  function fadeList() {
    if (!holder || !holder.animate) return;
    try { if (matchMedia('(prefers-reduced-motion: reduce)').matches) return; } catch (e) {}
    try {
      holder.animate([{ opacity: 0.25, transform: 'translateY(6px)' }, { opacity: 1, transform: 'none' }],
        { duration: 200, easing: 'cubic-bezier(.22,1,.36,1)' });
    } catch (e) {}
  }

  function choose(f) {
    f = isFolder(f) ? f : 'all';
    if (!installed || f === folder) return;
    var m = panel();
    if (folder === 'all' && window.__hoviChatsKeep) window.__hoviChatsKeep(); // the whole list, before the panel changes
    if (f !== 'all') {
      // «Личные» and a status are Gem Space's «Чаты» list, shortened: the «Все» panel switches to it
      if (folder === 'all') prevPanel = m === 'chats' || m === 'none' ? '' : m;
      folder = f;
      if (m !== 'chats' && m !== 'none') setPanel('chats');
    } else {
      folder = 'all';
      if (prevPanel && (m === 'chats' || m === 'none')) setPanel(prevPanel);
      prevPanel = '';
    }
    save();
    apply();
    draw(true);
    fadeList();
    soon();
  }
  window.__hoviFolder = choose;
  // whether the list on screen is shortened: by a folder or by Gem Space's own «Каналы» or «Чаты»
  window.__hoviFolderOn = function () {
    return !!(box && box.get()) || (installed && panel() !== 'allGroups' && panel() !== 'none');
  };
  // «Все чаты» opens this chat: a folder that hides it is left
  window.__hoviFolderShow = function (name) {
    if (!installed) return;
    var hit = null;
    try { ROOT.GroupsStore.groups.forEach(function (g) { if (!hit && titleOf(g) === name) hit = g; }); } catch (e) {}
    if (!hit) return;
    if (folder !== 'all' && !keep(folder, hit)) choose('all');
    var m = panel();
    if ((m === 'channels' && !hit.isChannel) || (m === 'chats' && hit.isChannel)) setPanel('allGroups');
  };

  // unread chats (Gem Space's way: muted ones skipped, a chat marked unread counts) in each tab
  function count() {
    var out = { all: 0, p2p: 0 };
    var wide = (prevPanel || panel()) === 'allGroups';
    if (ver) ver.get();
    try {
      ROOT.GroupsStore.groups.forEach(function (g) {
        if (!g || g.muted || g.isFake) return;
        if (!(Number(g.numberOfUnread) > 0 || g.unread)) return;
        var mine = isP2P(g);
        if (wide || mine || !g.isChannel) out.all++;
        if (mine) out.p2p++;
        var sid = statusIdOf(g);
        if (sid) out['s:' + sid] = (out['s:' + sid] || 0) + 1;
      });
    } catch (e) {}
    return out;
  }
  // shared/crm.js: a status was set, removed, renamed or recoloured
  window.__hoviFoldersChanged = function () {
    metaCame = true;
    if (!ver) return;
    try { MX.runInAction(function () { ver.set(ver.get() + 1); }); } catch (e) {}
    soon();
  };

  var timer = null;
  function soon() {
    if (!timer) timer = setTimeout(function () { timer = null; try { place(); } catch (e) {} }, 80);
  }

  var started = false;
  function start() {
    if (started) return true;
    if (!installed && (!find() || !install())) return false;
    started = true;
    // a panel picked in Gem Space's own navigation (its «Все», «Каналы»...) ends «Личные»
    MX.reaction(panel, function (m) {
      if (folder !== 'all' && m !== 'chats' && m !== 'none') { folder = 'all'; prevPanel = ''; save(); apply(); }
      soon();
    });
    MX.autorun(function () { dialogOpen(); apply(); });
    var pending = false;
    MX.autorun(function () {
      var c = count();
      counts = c;
      if (!pending) { pending = true; requestAnimationFrame(function () { pending = false; draw(true); }); }
    });
    new MutationObserver(function (list) {
      for (var i = 0; i < list.length; i++) {
        var t = list[i].target;
        if (!(t.closest && t.closest('[data-hovi="folders"]'))) return soon();
      }
    }).observe(document.body, { childList: true, subtree: true });
    document.addEventListener('input', function (e) { if (e.target && e.target.closest && e.target.closest(SEARCH)) soon(); }, true);
    window.addEventListener('resize', function () { moveBar(false); });
    soon();
    return true;
  }

  // Gem Space's bundle loads after this script: look for its stores for a while, then give up quietly
  var tries = 0;
  function boot() {
    var ok = false;
    try { ok = start(); } catch (e) { ok = false; }
    if (!ok && ++tries < 30) setTimeout(boot, Math.min(1000 * tries, 5000));
  }
  if (document.body) boot();
  else document.addEventListener('DOMContentLoaded', boot);
})();
