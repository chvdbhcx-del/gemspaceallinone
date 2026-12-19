// Hivo Space: chat folders «Все / Личные» above Gem Space's own chat list, as in Telegram. «Личные» shows only
// personal chats (one to one, bots, saved messages): no groups, no channels.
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
  var box = null; // observable: «Личные» is in effect
  var folder = 'all';
  var prevPanel = '';
  try { folder = localStorage.getItem(KEY) === 'p2p' ? 'p2p' : 'all'; prevPanel = localStorage.getItem(KEY + '.prev') || ''; } catch (e) {}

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
    box = MX.observable.box(false);
    var full = chat.derivation;
    chat.derivation = function () {
      var on = box.get();
      var list = full.call(this);
      return on && list && list.filter ? list.filter(isP2P) : list;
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
    var on = folder === 'p2p' && !dialogOpen();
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

  function style() {
    if (document.getElementById('hovi-folders-css')) return;
    var st = document.createElement('style');
    st.id = 'hovi-folders-css';
    st.textContent = [
      '.hovi-folders{position:relative;display:flex;gap:2px;padding:0 10px;flex-shrink:0;border-bottom:1px solid var(--base-30,#e7e6e8);',
      'font:var(--font-subtitle-2,500 15px/20px Roboto,Arial,sans-serif)}',
      '.hovi-folders[hidden]{display:none}',
      // motion layer: the strip fades down into place when it shows (the animation replays on every show)
      '.hovi-folders{animation:hovi-fdrop .25s cubic-bezier(.22,1,.36,1) both}@keyframes hovi-fdrop{from{opacity:0;transform:translateY(-.5rem)}}',
      '.hovi-fn{animation:hovi-fbadge .15s cubic-bezier(.34,1.32,.64,1) both}@keyframes hovi-fbadge{from{transform:scale(0);opacity:0}}',
      '.hovi-ft{all:unset;box-sizing:border-box;position:relative;display:flex;align-items:center;gap:7px;padding:9px 12px 11px;cursor:pointer;',
      'color:var(--base-80,#65636b);font-weight:600;border-radius:10px 10px 0 0;transition:color .2s ease,background-color .2s ease;-webkit-tap-highlight-color:transparent}',
      '.hovi-ft:hover{color:var(--base-110,#1f1f21);background:var(--base-17,#f3f3f3)}',
      '.hovi-ft:focus-visible{outline:2px solid var(--brand-primary-40,#ff4d4d);outline-offset:-2px}',
      '.hovi-ft.on{color:var(--brand-primary-40,#ff4d4d)}',
      '.hovi-fn{min-width:20px;height:20px;padding:0 6px;box-sizing:border-box;border-radius:10px;background:var(--base-80,#8e8d93);color:var(--base-0,#fff);',
      'font:700 12px/20px var(--primary-font-family,Roboto,Arial,sans-serif);text-align:center;font-variant-numeric:tabular-nums;transition:background-color .2s ease}',
      '.hovi-fn:empty{display:none}',
      '.hovi-ft.on .hovi-fn{background:var(--brand-primary-40,#ff4d4d);color:#fff}',
      '.hovi-fbar{position:absolute;left:0;bottom:-1px;width:0;height:3px;border-radius:3px 3px 0 0;background:var(--brand-primary-40,#ff4d4d);',
      'transition:transform .28s cubic-bezier(.2,.8,.2,1),width .28s cubic-bezier(.2,.8,.2,1)}',
      '@media (prefers-color-scheme:dark){.hovi-folders{border-bottom-color:var(--base-30,#2a292d)}',
      '.hovi-ft{color:var(--base-80,#a9a8ad)}.hovi-ft:hover{color:var(--base-110,#ececee);background:var(--base-17,#2c2c30)}}',
      '@media (prefers-reduced-motion:reduce){.hovi-fbar,.hovi-ft,.hovi-fn{transition:none}.hovi-folders,.hovi-fn{animation:none}}',
    ].join('');
    (document.head || document.documentElement).appendChild(st);
  }

  function build() {
    style();
    strip = document.createElement('div');
    strip.className = 'hovi-folders';
    strip.setAttribute('data-hovi', 'folders');
    strip.setAttribute('role', 'tablist');
    strip.innerHTML = '<button class="hovi-ft" role="tab" data-f="all">Все<span class="hovi-fn"></span></button>' +
      '<button class="hovi-ft" role="tab" data-f="p2p">Личные<span class="hovi-fn"></span></button><i class="hovi-fbar"></i>';
    bar = strip.querySelector('.hovi-fbar');
    strip.addEventListener('click', function (e) {
      var b = e.target.closest && e.target.closest('.hovi-ft');
      if (b) choose(b.getAttribute('data-f'));
    });
    strip.addEventListener('keydown', function (e) {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      var f = folder === 'p2p' ? 'all' : 'p2p';
      choose(f);
      strip.querySelector('[data-f="' + f + '"]').focus();
      e.preventDefault();
    });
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
    if (!anim) bar.style.transition = 'none';
    bar.style.width = Math.max(0, b.offsetWidth - 24) + 'px';
    bar.style.transform = 'translateX(' + (b.offsetLeft + 12) + 'px)';
    if (!anim) { void bar.offsetWidth; bar.style.transition = ''; }
  }

  function draw(anim) {
    if (!strip) return;
    var tabs = strip.querySelectorAll('.hovi-ft');
    for (var i = 0; i < tabs.length; i++) {
      var f = tabs[i].getAttribute('data-f');
      var on = f === folder;
      tabs[i].classList.toggle('on', on);
      tabs[i].setAttribute('aria-selected', on ? 'true' : 'false');
      tabs[i].tabIndex = on ? 0 : -1;
      var n = counts[f] || 0;
      var fn = tabs[i].querySelector('.hovi-fn'), txt = n ? (n > 99 ? '99+' : String(n)) : '';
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
        { duration: 220, easing: 'cubic-bezier(.2,.8,.2,1)' });
    } catch (e) {}
  }

  function choose(f) {
    f = f === 'p2p' ? 'p2p' : 'all';
    if (!installed || f === folder) return;
    var m = panel();
    if (f === 'p2p') {
      // «Личные» is Gem Space's «Чаты» list without groups: the «Все» panel switches to it
      prevPanel = m === 'chats' || m === 'none' ? '' : m;
      folder = 'p2p';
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

  // unread chats (Gem Space's way: muted ones skipped, a chat marked unread counts) in each tab
  function count() {
    var all = 0, p2p = 0;
    var wide = (prevPanel || panel()) === 'allGroups';
    try {
      ROOT.GroupsStore.groups.forEach(function (g) {
        if (!g || g.muted || g.isFake) return;
        if (!(Number(g.numberOfUnread) > 0 || g.unread)) return;
        var mine = isP2P(g);
        if (wide || mine || !g.isChannel) all++;
        if (mine) p2p++;
      });
    } catch (e) {}
    return { all: all, p2p: p2p };
  }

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
      if (folder === 'p2p' && m !== 'chats' && m !== 'none') { folder = 'all'; prevPanel = ''; save(); apply(); }
      soon();
    });
    MX.autorun(function () { dialogOpen(); apply(); });
    var pending = false;
    MX.autorun(function () {
      var c = count();
      counts = c;
      if (!pending) { pending = true; requestAnimationFrame(function () { pending = false; draw(true); }); }
    });
    if (folder === 'p2p') {
      var m = panel();
      if (m !== 'chats' && m !== 'none') setPanel('chats');
    }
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
