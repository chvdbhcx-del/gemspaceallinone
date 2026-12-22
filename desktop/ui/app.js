// Hivo Space rail: account tiles, account editor and settings. Talks to the Rust side through Tauri commands.
'use strict';

const { invoke } = window.__TAURI__.core;
const { listen } = window.__TAURI__.event;
const { Menu } = window.__TAURI__.menu;

const COLORS = ['#3aa0ff', '#26a69a', '#7e57c2', '#ef5350', '#ffa726', '#66bb6a', '#ec407a', '#8d6e63'];
const COLOR_NAMES = ['Голубой', 'Бирюзовый', 'Фиолетовый', 'Красный', 'Оранжевый', 'Зелёный', 'Розовый', 'Коричневый'];
let state = { accounts: [], active: null, settings: {}, total_unread: 0 };
let overlayKind = null; // null | 'welcome' | 'add' | 'edit' | 'remove' | 'settings' | 'update' | 'label' | 'confirm' | 'broadcast' | one of CRM_KINDS
let overlayOpening = null; // the sheet whose set_overlay is still on its way
let saveOnDismiss = null; // set by the settings sheet: × and Esc keep its unsaved changes instead of dropping them
const CRM_KINDS = new Set(['note', 'remind', 'status', 'templates', 'template', 'notice', 'proxydead']); // crm.js
let panelOpen = false; // the chat list column next to the rail
let chatQuery = '';
let chatUnreadOnly = false;
let labelFilter = null; // label id the chat list is narrowed to
let statusFilter = null; // status id the chat list is narrowed to (crm.js)
let remindOnly = false; // only chats with a reminder, soonest first
let selectedChat = null; // 'account|name' of the chat opened from the list
let feedFilter = null; // account id or null for all
const feedSeen = new Set(); // feed rows already drawn, so only new ones slide in
let feedShown = 0;

const $ = (sel) => document.querySelector(sel);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Russian typesetting: a short preposition or conjunction stays with the next word, a quoted name is not split
const nb = (s) => String(s).replace(/(?<=^|[\s(«])(в|во|с|со|и|а|к|ко|о|об|у|на|по|не|из|за|до|от|для|без)\s(?=\S)/giu, '$1\u00a0').replace(/«[^»]{1,24}»/g, (q) => q.replace(/ /g, '\u00a0'));

function initials(name) {
  const parts = String(name).trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  return (parts[0][0] + (parts[1] ? parts[1][0] : '')).toUpperCase();
}

const PIN_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M16 3l5 5-3 1-4 4 1 5-2 2-4-4-5 5-1-1 5-5-4-4 2-2 5 1 4-4z"/></svg>';
const MOON_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 15.3A8.5 8.5 0 0 1 8.7 4a8.5 8.5 0 1 0 11.3 11.3z"/></svg>';
// C3: an account waits for a restart (its proxy changed), or was put to sleep after its page kept crashing
const RESTART_TEXT = 'Прокси включится после перезапуска';
const CRASHED_TEXT = 'Страница несколько раз падала. Нажмите, чтобы открыть снова';
// the proxy does not get through to Gem Space: its sign-in page shows although the account did not sign out
const proxyDeadText = () => 'Прокси не работает: аккаунт не вышел. Нажмите «!», чтобы сменить прокси';
// the sheet about a dead proxy opens by itself once per account and reason, when that account is the open one
const proxyDeadSeen = new Set();
const shown = new Map(); // id -> unread shown last time, so only a changed count pops

// The account's own Gem Space picture on its tile, over its colour; no picture, or one that fails to load,
// leaves the initials. The <img> is kept while its address stays the same, so a state push does not reload it.
function tileAvatar(ava, a) {
  const src = a.avatar || '';
  const ini = initials(a.name);
  if (src && ava.dataset.failed === src) { ava.classList.remove('img'); ava.textContent = ini; return; }
  if (!src) { delete ava.dataset.src; ava.classList.remove('img'); ava.textContent = ini; return; }
  ava.dataset.ini = ini;
  if (ava.dataset.src === src && ava.querySelector('img')) return;
  ava.dataset.src = src;
  ava.classList.add('img');
  ava.textContent = '';
  const im = document.createElement('img');
  im.alt = '';
  im.referrerPolicy = 'no-referrer';
  im.draggable = false;
  im.onerror = () => { ava.dataset.failed = src; delete ava.dataset.src; ava.classList.remove('img'); ava.textContent = ava.dataset.ini || ini; };
  im.src = src;
  ava.appendChild(im);
}

// motion: off with the system's «reduce motion» (CSS animations follow the same setting in style.css)
const motionOk = () => !matchMedia('(prefers-reduced-motion: reduce)').matches;
const wait = (ms) => new Promise((r) => setTimeout(r, motionOk() ? ms : 0));
// FLIP: the elements glide from where they were (before: Map el -> top) to where they are now
function glide(before) {
  if (!motionOk()) return;
  before.forEach((was, el) => {
    if (!el.isConnected || el.classList.contains('filtered')) return;
    const now = el.getBoundingClientRect();
    const dy = (typeof was === 'number' ? was : was.top) - now.top;
    const dx = typeof was === 'number' ? 0 : was.left - now.left;
    if (Math.abs(dy) > 1 || Math.abs(dx) > 1) el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], { duration: 250, easing: 'cubic-bezier(.22,1,.36,1)' });
  });
}
// a removed tile or row shrinks and fades, then its gap closes, instead of vanishing
function leave(el, then) {
  if (el.dataset.leaving) return;
  el.dataset.leaving = '1';
  el.style.pointerEvents = 'none';
  if (!motionOk()) { el.remove(); if (then) then(); return; }
  const h = el.getBoundingClientRect().height;
  const cs = getComputedStyle(el);
  el.style.overflow = 'hidden';
  const a = el.animate([
    { opacity: 1, transform: 'scale(1)', height: h + 'px', marginTop: cs.marginTop, marginBottom: cs.marginBottom },
    { opacity: 0, transform: 'scale(.6)', height: h + 'px', marginTop: cs.marginTop, marginBottom: cs.marginBottom, offset: 0.55 },
    { opacity: 0, transform: 'scale(.6)', height: '0px', marginTop: '0px', marginBottom: '0px' },
  ], { duration: 300, easing: 'cubic-bezier(.22,1,.36,1)', fill: 'forwards' });
  a.onfinish = () => { el.remove(); if (then) then(); };
}

// a leaving element wanted again: its fold stops and it stays
function unleave(el) {
  el.getAnimations().forEach((a) => a.cancel());
  delete el.dataset.leaving;
  el.style.pointerEvents = ''; el.style.overflow = '';
}
// motion layer: a part of the window that was hidden and shows now (a hint, a field, a box, a section) fades up
// into place. Elements with an animation of their own (sheets, the column, Ctrl+K, the toast) keep theirs.
// `translate` adds to any transform the element has. Hiding stays instant: nothing waits for an animation.
if (window.MutationObserver) {
  new MutationObserver((ms) => {
    if (!motionOk()) return;
    ms.forEach((m) => {
      const el = m.target;
      if (m.oldValue === null || el.hidden || !el.isConnected || !el.animate) return;
      if (el.closest('[hidden]') || el.matches('#overlay, #panel, #qs-wrap, #toast, .tile')) return;
      if (getComputedStyle(el).animationName !== 'none') return;
      el.animate([{ opacity: 0, translate: '0 6px' }, { opacity: 1, translate: '0 0' }], { duration: 200, easing: 'cubic-bezier(.22,1,.36,1)' });
    });
  }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['hidden'], attributeOldValue: true });
}

// Drag an account tile up or down to reorder the rail: the tile lifts and follows the pointer, the others
// slide aside, the list scrolls near its edges, and the drop saves the order (move_account by the distance).
// Pointer events, not HTML drag and drop: the window takes file drops, and a drag image can't be styled.
let dragging = null;
let dragOff = null; // takes away the window listeners of the last press on a tile
function dragTile(b) {
  b.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || dragging) return;
    if (dragOff) dragOff(); // a press that ended where no pointerup reached us
    const tiles = $('#tiles');
    const d = { b, x: e.clientX, y: e.clientY, on: false, id: e.pointerId };
    const startDrag = () => {
      d.on = true;
      d.list = [...tiles.querySelectorAll('.tile:not([data-leaving]):not(.filtered)')];
      d.from = d.list.indexOf(b);
      d.to = d.from;
      // the saved order as it was when the drag began: the drop is worked out against what the user saw
      d.ids = state.accounts.map((x) => x.id);
      // where each place is, in the list's own coordinates: a tile moving to place k goes to rects[k]
      d.rects = d.list.map((t) => ({ x: t.offsetLeft, y: t.offsetTop, w: t.offsetWidth, h: t.offsetHeight }));
      d.scroll0 = tiles.scrollTop;
      try { b.setPointerCapture(d.id); } catch (err) {}
      // released outside the window or the focus went elsewhere: the drop still happens, nothing stays shifted
      b.addEventListener('lostpointercapture', () => { if (dragging === d) end({ pointerId: d.id, type: 'pointercancel' }); }, { once: true });
      b.classList.add('dragging');
      tiles.classList.add('sorting');
      dragging = d;
    };
    const place = () => {
      const dx = d.cx - d.x, dy = d.cy - d.y + tiles.scrollTop - d.scroll0;
      b.style.transform = `translate(${$('body').dataset.view === 'grid' ? dx : 0}px, ${dy}px) scale(1.06)`;
      // the place whose centre is nearest to the held tile's centre
      const r0 = d.rects[d.from];
      const cx = r0.x + r0.w / 2 + ($('body').dataset.view === 'grid' ? dx : 0), cy = r0.y + r0.h / 2 + dy;
      let to = d.from, best = Infinity;
      d.rects.forEach((r, k) => { const dist = Math.hypot(r.x + r.w / 2 - cx, r.y + r.h / 2 - cy); if (dist < best) { best = dist; to = k; } });
      if (to === d.to) return;
      d.to = to;
      d.list.forEach((t, i) => {
        if (t === b) return;
        const k = d.from < to && i > d.from && i <= to ? i - 1 : d.from > to && i >= to && i < d.from ? i + 1 : i;
        const r = d.rects[k], o = d.rects[i];
        t.style.transform = k !== i ? `translate(${r.x - o.x}px, ${r.y - o.y}px)` : '';
      });
    };
    // near the top or bottom edge of the list it scrolls, so a tile can go past the 20th account
    const tick = () => {
      if (dragging !== d) return;
      const r = tiles.getBoundingClientRect();
      const v = d.cy < r.top + 40 ? -(r.top + 40 - d.cy) / 3 : d.cy > r.bottom - 40 ? (d.cy - r.bottom + 40) / 3 : 0;
      if (v) { tiles.scrollTop += Math.max(-14, Math.min(14, v)); place(); }
      d.raf = requestAnimationFrame(tick);
    };
    const move = (ev) => {
      if (ev.pointerId !== d.id) return;
      d.cx = ev.clientX; d.cy = ev.clientY;
      if (!d.on) {
        if (Math.abs(ev.clientY - d.y) < 6 && Math.abs(ev.clientX - d.x) < 6) return;
        startDrag();
        tick();
      }
      place();
      moveIndicator();
    };
    const off = () => {
      removeEventListener('pointermove', move);
      removeEventListener('pointerup', end);
      removeEventListener('pointercancel', end);
      if (dragOff === off) dragOff = null;
    };
    const end = (ev) => {
      if (ev.pointerId !== d.id) return;
      off();
      if (!d.on || dragging !== d) return;
      cancelAnimationFrame(d.raf);
      dragging = null;
      b.dataset.dragged = '1';
      setTimeout(() => delete b.dataset.dragged, 0);
      const was = tileTops();
      d.list.forEach((t) => { t.style.transform = ''; });
      b.classList.remove('dragging');
      tiles.classList.remove('sorting');
      if (ev.type !== 'pointercancel' && d.to !== d.from) {
        // the account goes next to the tile it was dropped by; in the saved order (which may hold hidden
        // or other-group accounts between them) that is a move by this many places
        const rest = d.list.filter((t) => t !== b);
        const after = d.to >= rest.length;
        const n = rest[after ? rest.length - 1 : d.to];
        const ids = d.ids;
        const from = ids.indexOf(b.dataset.id), ni = ids.indexOf(n.dataset.id);
        const target = after ? (from < ni ? ni : ni + 1) : (from < ni ? ni - 1 : ni);
        if (from >= 0 && ni >= 0 && target !== from) {
          // the same move on the list as it is now (a push during the drag may have changed it)
          const at = state.accounts.findIndex((x) => x.id === b.dataset.id);
          if (at >= 0) state.accounts.splice(Math.max(0, Math.min(state.accounts.length - 1, at + target - from)), 0, state.accounts.splice(at, 1)[0]);
          invoke('move_account', { id: b.dataset.id, delta: target - from }).catch(alertErr);
        }
        renderRail(was);
      } else {
        glide(was);
        if (d.dirty) renderRail();
      }
      moveIndicator();
      releaseFeed();
    };
    addEventListener('pointermove', move);
    addEventListener('pointerup', end);
    addEventListener('pointercancel', end);
    dragOff = off;
  });
}
// where every tile is on screen now, for glide() after the next change
function tileTops() {
  const was = new Map();
  $('#tiles').querySelectorAll('.tile:not([data-leaving]), .sec').forEach((t) => was.set(t, t.getBoundingClientRect()));
  return was;
}

// Updates the tiles in place (keyed by account id): a state push every few seconds must not replay animations.
function renderRail(prev) {
  if (dragging) { dragging.dirty = true; return; } // redrawn on drop
  const tiles = $('#tiles');
  // no tile keeps a shift from a drag that ended some other way
  tiles.querySelectorAll('.tile[style*="transform"], .tile.dragging').forEach((t) => { t.style.transform = ''; t.classList.remove('dragging'); });
  tiles.classList.remove('sorting');
  // written only when changed: a write to <body> restyles the whole page, «Все чаты» with it
  if (document.body.dataset.view !== railView()) document.body.dataset.view = railView();
  if (!gripping) gridSize(state.settings && state.settings.grid_width);
  const smallGrid = railView() === 'grid' && gridG < 40;
  const list0 = railAccounts(); // a group leaves the other accounts out
  const keep = new Set(list0.map((a) => a.id));
  // where each tile stood, so a moved account (Выше / Ниже) glides to its new place
  const was = prev || tileTops();
  tiles.querySelectorAll('.tile').forEach((t) => { if (!keep.has(t.dataset.id)) { shown.delete(t.dataset.id); was.delete(t); leave(t, moveIndicator); } });
  const byId = new Map([...tiles.querySelectorAll('.tile:not([data-leaving])')].map((t) => [t.dataset.id, t]));
  list0.forEach((a, i) => {
    let b = byId.get(a.id);
    if (!b) {
      b = document.createElement('button');
      b.dataset.id = a.id;
      b.innerHTML = '<span class="ava"></span><span class="lbl"></span>';
      byId.set(a.id, b);
      dragTile(b);
      b.onclick = (e) => {
        if (b.dataset.dragged) { delete b.dataset.dragged; return; } // the click that ends a drag opens nothing
        // the «!» of a dead proxy explains itself and offers to change the proxy
        const acc = e.target.closest('.warn-mark.proxy') && state.accounts.find((x) => x.id === b.dataset.id);
        if (acc && acc.proxy_dead) { proxyDeadSeen.add(acc.id + '|' + acc.proxy_dead); openOverlay('proxydead', acc); return; }
        if (panelOpen) setPanel(false); // an account tile leaves "Все чаты", as in Hivogram
        invoke('switch_account', { id: b.dataset.id }).catch(alertErr);
      };
      b.oncontextmenu = (e) => {
        e.preventDefault();
        const idx = state.accounts.findIndex((x) => x.id === b.dataset.id);
        if (idx >= 0) accountMenu(state.accounts[idx], idx);
      };
    }
    if (!b.isConnected) tiles.appendChild(b);
    // while "Все чаты" or Ctrl+K is open, that is the selected one, not the account behind it
    const cur = a.id === state.active && !panelOpen && !qsOpen;
    // each part is written only when it changed: a push comes every few seconds, mostly for other accounts
    const set = (k, v, put) => { if (b[k] !== v) { b[k] = v; put(v); } };
    set('_cls', 'tile' + (cur ? ' active' : '') + (a.awake ? '' : ' sleeping'), (v) => { b.className = v; });
    const hk = i < 9 ? ` (Ctrl+${i + 1})` : '';
    set('_title', a.name + hk + (a.crashed ? `\n${CRASHED_TEXT}` : a.awake ? '' : '\nспит, откроется по клику')
      + (a.proxy_dead ? `\n${proxyDeadText(a)}` : '') + (a.restart_needed ? `\n${RESTART_TEXT}` : '') + (a.pool ? `\n${poolLine(a)}` : a.proxy ? `\nпрокси: ${maskProxy(a.proxy)}` : '')
      + (a.personal_only ? '\nточка только от личных сообщений' : '')
      + '\nПравый клик: меню. Перетащите, чтобы поменять порядок', (v) => { b.title = v; });
    const says = [a.crashed && 'страница несколько раз падала', a.proxy_dead && 'прокси не пускает к Gem Space', a.restart_needed && 'прокси включится после перезапуска',
      !a.awake && 'спит', a.pinned && 'не усыпляется', a.attention && !a.unread && 'есть новое'].filter(Boolean);
    set('_aria', a.name + (a.unread ? `, непрочитанных: ${a.unread}` : '') + says.map((x) => ', ' + x).join(''), (v) => b.setAttribute('aria-label', v));
    set('_cur', cur, (v) => { if (v) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current'); });
    const ava = b.querySelector('.ava');
    set('_color', a.color || COLORS[0], (v) => { ava.style.background = v; ava.style.color = inkOn(v); }); // the same letter colour as the account dot
    tileAvatar(ava, a);
    const before = shown.get(a.id);
    shown.set(a.id, a.unread);
    // small grid avatars: «99+» would cover the picture
    const marks = (a.unread > 0 ? `<span class="badge${before !== undefined && a.unread > before ? ' pop' : ''}">${smallGrid ? (a.unread > 9 ? '9+' : a.unread) : (a.unread > 99 ? '99+' : a.unread)}</span>`
      : a.attention ? '<span class="dot"></span>' : '')
      + (!a.awake && !a.crashed ? `<span class="moon" title="спит">${MOON_SVG}</span>` : '')
      + (a.pinned ? `<span class="pin" title="не усыпляется">${PIN_SVG}</span>` : '')
      + (a.crashed ? `<span class="warn-mark crash" title="${CRASHED_TEXT}">!</span>`
        : a.proxy_dead ? `<span class="warn-mark crash proxy" title="${esc(proxyDeadText(a))}">!</span>` : a.restart_needed ? `<span class="warn-mark" title="${RESTART_TEXT}">${icon(REFRESH_PATH)}</span>` : '');
    set('_marks', marks, (v) => { b.querySelectorAll('.badge, .dot, .moon, .pin, .warn-mark').forEach((x) => x.remove()); b.insertAdjacentHTML('beforeend', v); });
  });
  // the order on screen: the saved order, or in the list view three groups (pinned, with new messages, the rest)
  const tileOf = (a) => byId.get(a.id);
  let seq = list0.map(tileOf);
  const secs = new Set();
  if (railView() === 'list') {
    const groups = [['pin', 'Закреплённые', (a) => a.pinned], ['new', 'С новыми сообщениями', (a) => !a.pinned && (a.unread > 0 || a.attention)],
      ['rest', 'Остальные', (a) => !a.pinned && !(a.unread > 0 || a.attention)]];
    seq = [];
    groups.forEach(([key, title, test]) => {
      const list = list0.filter(test);
      if (!list.length) return;
      let h = tiles.querySelector(`.sec[data-sec="${key}"]`);
      if (!h) { h = document.createElement('div'); h.className = 'sec'; h.dataset.sec = key; h.textContent = title; tiles.appendChild(h); }
      secs.add(h);
      seq.push(h, ...list.map(tileOf));
    });
  }
  tiles.querySelectorAll('.sec').forEach((h) => { if (h.hidden === secs.has(h)) h.hidden = !secs.has(h); });
  const liveNow = () => [...tiles.children].filter((x) => !x.dataset.leaving && !(x.classList.contains('sec') && x.hidden));
  const live0 = liveNow();
  if (live0.length !== seq.length || seq.some((node, k) => live0[k] !== node)) {
    seq.forEach((node, k) => {
      const live = liveNow();
      if (live[k] !== node) tiles.insertBefore(node, live[k] || null);
    });
  }
  filterTiles();
  // the tile at the top of a scrolled list stays put when tiles above it move (a glide stops the browser's own anchoring)
  if (!prev && tiles.scrollTop > 0) {
    const top = tiles.getBoundingClientRect().top;
    let anchor = null;
    was.forEach((r, t) => { if (t.isConnected && !t.hidden && !t.classList.contains('filtered') && r.bottom > top + 1 && (!anchor || r.top < was.get(anchor).top)) anchor = t; });
    const d = anchor ? anchor.getBoundingClientRect().top - was.get(anchor).top : 0;
    if (Math.abs(d) > 1) tiles.scrollTop += d;
  }
  tiles.classList.toggle('scrolls', tiles.scrollHeight > tiles.clientHeight + 1);
  tiles.classList.toggle('at-end', tiles.scrollTop + tiles.clientHeight >= tiles.scrollHeight - 2);
  // only a real move glides: a tile that stayed in its place has the same top
  if ([...was.keys()].some((t) => Math.abs(was.get(t).top - t.getBoundingClientRect().top) > 1)) glide(was);
  // with no accounts the welcome screen has its own big button, and the feed has nothing to show
  const none = !state.accounts.length;
  // «Кнопки на полосе»: each button can be hidden (right click, or Настройки → Кнопки на полосе)
  const off = (k) => !!state.settings && state.settings[k] === false;
  $('#feed').hidden = none || off('rail_feed'); $('#inbox').hidden = none || off('rail_inbox');
  $('#bcast').hidden = none || off('rail_bcast'); $('#autoreply').hidden = none || off('rail_autoreply'); $('#find').hidden = none || !(state.settings && state.settings.find_on_rail === true); $('.sep').hidden = none || ['#inbox', '#feed', '#bcast', '#autoreply', '#find'].every((q) => $(q).hidden); // nothing over the line, no line
  $('#add').hidden = none;
  paintGroup();
  renderFeedButton();
  renderUpdateButton();
  paintLock();
  moveIndicator(); // after renderFeedButton, which marks the feed tile active
}

function renderUpdateButton() {
  const b = $('#upd');
  b.hidden = !state.update;
  if (state.update) b.title = `Доступна версия ${state.update.version}. Нажмите, чтобы обновить`;
}

function renderFeedButton() {
  const b = $('#feed');
  // unread messages, the same unit as the account badges below it (the per-chat count is on the «Непрочитанные» chip)
  const accs = railAccounts();
  const n = accs.reduce((s, a) => s + (a.unread || 0), 0);
  // «Входящие» is the same column on its own tab (Hivo family rail: Входящие, Все чаты, Рассылка, Автоответы)
  b.classList.toggle('active', panelOpen && feedTab === 'all');
  $('#inbox').classList.toggle('active', panelOpen && feedTab === 'new');
  b.querySelectorAll('.badge').forEach((x) => x.remove());
  if (n > 0) {
    const badge = document.createElement('span');
    badge.className = 'badge' + (n > feedShown ? ' pop' : '');
    badge.textContent = n > 99 ? '99+' : n;
    b.appendChild(badge);
  }
  b.setAttribute('aria-label', 'Все чаты' + (n ? `, непрочитанных: ${n}` : ''));
  // a reminder that came due: a bell on the tile until its chat is opened or the reminder moved
  const due = typeof dueCount === 'function' ? dueCount() : 0;
  b.querySelectorAll('.due-mark').forEach((x) => x.remove());
  if (due) b.insertAdjacentHTML('beforeend', `<span class="due-mark" title="Напоминаний: ${due}">${icon(BELL_PATH)}</span>`);
  const f = (state.feed || []).filter((x) => accs.some((a) => a.id === x.account)).length;
  const fn = $('#p-feed-n'); if (fn) fn.textContent = f ? (f > 99 ? '99+' : String(f)) : '';
  // the feed counter, mirrored on the «Входящие» tile
  const ib = $('#inbox');
  const old = ib.querySelector('.badge');
  if (f > 0) {
    const t = f > 99 ? '99+' : String(f);
    if (!old || old.textContent !== t) {
      if (old) old.remove();
      const badge = document.createElement('span');
      badge.className = 'badge pop'; badge.textContent = t;
      ib.appendChild(badge);
    }
  } else if (old) old.remove();
  ib.setAttribute('aria-label', 'Входящие' + (f ? `, новых: ${f}` : ''));
  feedShown = n;
}

// one formatter each: making them is the slow part of toLocale*String
const RU_HM2 = new Intl.DateTimeFormat('ru-RU', { hour: '2-digit', minute: '2-digit' });
const RU_HM = new Intl.DateTimeFormat('ru-RU', { hour: 'numeric', minute: '2-digit' });
const RU_DAY = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short' });
function when(ms) {
  const d = new Date(ms);
  const now = new Date();
  const hm = RU_HM2.format(d);
  if (d.toDateString() === now.toDateString()) return hm;
  return RU_DAY.format(d) + ', ' + hm;
}

// The shared feed: new messages of every account, newest first. Read only: a row opens the chat in its account.
// The chat list column has two tabs, as Hivogram's "Все чаты | Входящие": the chats of every account (read
// from the chat list each page shows, see shared/chats.js) and the feed of new messages (from notifications).
let feedTab = (() => { try { return localStorage.getItem('gs-feed-tab') === 'new' ? 'new' : 'all'; } catch (e) { return 'all'; } })();
const chatSeen = new Set();

function segPill(seg) {
  const on = seg.querySelector('.on'); const pill = seg.querySelector('.seg-pill');
  if (on && pill) { pill.style.width = on.offsetWidth + 'px'; pill.style.transform = `translateX(${on.offsetLeft}px)`; }
}
// a segmented control is one Tab stop (the selected button); ←/→ move to the neighbour and select it
function segArrows(seg) {
  seg.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    const bs = [...seg.querySelectorAll('button')]; const i = bs.indexOf(document.activeElement);
    if (i < 0) return;
    const n = bs[(i + (e.key === 'ArrowRight' ? 1 : -1) + bs.length) % bs.length];
    e.preventDefault(); n.focus(); n.click();
  });
}

// Rough time of a chat's last message from the label Gem Space shows ("18:05", "Вчера", "Пн", "23.11.2026"),
// only to merge the lists of several accounts in order.
const WEEK = { вс: 0, пн: 1, вт: 2, ср: 3, чт: 4, пт: 5, сб: 6, sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 };
function chatTime(label) {
  const t = String(label || '').trim().toLowerCase();
  const now = new Date();
  const day = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  let m;
  if ((m = t.match(/^(\d{1,2}):(\d{2})(?:\s*(am|pm))?$/))) {
    let h = +m[1] % 12 + (m[3] === 'pm' ? 12 : 0);
    if (!m[3]) h = +m[1];
    return day + (h * 60 + +m[2]) * 60000;
  }
  if (/^(вчера|yesterday)/.test(t)) return day - 12 * 3600000;
  const w = t.length <= 4 ? WEEK[t.replace(/\.$/, '')] : undefined; // a bare weekday label only
  if (w !== undefined) {
    const back = ((now.getDay() - w + 7) % 7) || 7;
    return day - back * 86400000 + 12 * 3600000;
  }
  if ((m = t.match(/^(\d{1,2})[./-](\d{1,2})(?:[./-](\d{2,4}))?$/))) {
    const y = m[3] ? (+m[3] < 100 ? 2000 + +m[3] : +m[3]) : now.getFullYear();
    return new Date(y, +m[2] - 1, +m[1], 12).getTime();
  }
  return 0;
}

// chats without a picture get a colour from their name, the way Gem Space gives them one; the account shows in the dot
const CHAT_COLORS = ['#e53935', '#f4511e', '#fb8c00', '#43a047', '#00897b', '#039be5', '#3949ab', '#8e24aa', '#d81b60', '#6d4c41'];
const chatColor = (n) => { let h = 0; for (let i = 0; i < n.length; i++) h = (h * 31 + n.charCodeAt(i)) >>> 0; return CHAT_COLORS[h % CHAT_COLORS.length]; };
const chatIni = (n) => initials(n.replace(/[^\p{L}\p{N}\s]/gu, ' ').trim() || n);
// the account dot on an avatar: dark or white letter, whichever reads better on the account colour,
// and two letters when another account starts with the same one (Продажи / Поддержка: Пр / По)
function inkOn(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex).trim());
  if (!m) return '#fff';
  const lin = (i) => { const c = parseInt(m[1].slice(i, i + 2), 16) / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  const L = 0.2126 * lin(0) + 0.7152 * lin(2) + 0.0722 * lin(4);
  return L > 0.2 ? '#18181b' : '#fff'; // above 0.2 the dark letter has the higher contrast
}
// worked out once per state push (a row per chat asks for it thousands of times)
let markMemo = { accs: null, map: new Map() };
function accMark(a) {
  if (markMemo.accs !== state.accounts) {
    const keys = state.accounts.map((o) => [o.id, String(o.name).replace(/[^\p{L}\p{N}]/gu, '')]);
    const firsts = new Map();
    keys.forEach(([, k]) => { if (k) firsts.set(k[0].toLowerCase(), (firsts.get(k[0].toLowerCase()) || 0) + 1); });
    markMemo = { accs: state.accounts, map: new Map(keys.map(([id, k]) => {
      const n = k || '?';
      const twin = !!k && firsts.get(k[0].toLowerCase()) > 1;
      return [id, twin && n.length > 1 ? n[0].toUpperCase() + n[1].toLowerCase() : n[0].toUpperCase()];
    })) };
  }
  const m = markMemo.map.get(a.id);
  if (m) return m;
  const n = String(a.name).replace(/[^\p{L}\p{N}]/gu, '') || '?';
  return n[0].toUpperCase();
}
const accDot = (a) => { const t = accMark(a); return `<i class="acc-dot${t.length > 1 ? ' two' : ''}" style="background:${esc(a.color)};color:${inkOn(a.color)}">${esc(t)}</i>`; };
// search matches in a row, so it is clear why the row is there
function hl(text, q) {
  const s = String(text);
  if (!q) return esc(s);
  const low = s.toLowerCase(); let out = ''; let i = 0; let j;
  while ((j = low.indexOf(q, i)) !== -1) { out += esc(s.slice(i, j)) + '<mark>' + esc(s.slice(j, j + q.length)) + '</mark>'; i = j + q.length; }
  return out + esc(s.slice(i));
}
// A mouse can't scroll a row sideways by itself: its wheel does it here, and so does pressing and pulling the row.
// A pull is not a click on the chip under it; a finger and a touchpad scroll the row themselves (as in shared/folders.js).
function sideScroll(el) {
  let id = null; let x0 = 0; let left = 0; let moved = false;
  el.addEventListener('wheel', (e) => {
    if (e.ctrlKey || el.scrollWidth <= el.clientWidth || Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
    el.scrollLeft += e.deltaY * (e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? el.clientWidth : 1);
    e.preventDefault();
  }, { passive: false });
  el.addEventListener('pointerdown', (e) => {
    moved = false;
    id = e.pointerType === 'mouse' && e.button === 0 && el.scrollWidth > el.clientWidth ? e.pointerId : null;
    x0 = e.clientX;
  });
  el.addEventListener('pointermove', (e) => {
    if (id === null || e.pointerId !== id) return;
    if (!(e.buttons & 1)) { id = null; return; }
    if (!moved) {
      if (Math.abs(e.clientX - x0) < 5) return;
      moved = true; x0 = e.clientX; left = el.scrollLeft;
      try { el.setPointerCapture(id); } catch (err) { /* the pointer is gone */ }
    }
    el.scrollLeft = left - (e.clientX - x0);
  });
  const end = () => { id = null; if (moved) setTimeout(() => { moved = false; }, 0); }; // after the click that ends the pull
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);
  el.addEventListener('click', (e) => { if (moved) { moved = false; e.stopPropagation(); e.preventDefault(); } }, true);
}
// the fade at the right edge of the filter chips shows only while more is to the right
function chipsEdge(redrawn) {
  const c = $('#feed-chips'); const on = redrawn === true && c.querySelector('.chip.on');
  // the chosen filter stays in view after a redraw
  if (on && (on.offsetLeft < c.scrollLeft || on.offsetLeft + on.offsetWidth > c.scrollLeft + c.clientWidth)) c.scrollLeft = on.offsetLeft - 8;
  c.classList.toggle('more-r', c.scrollLeft + c.clientWidth < c.scrollWidth - 1);
}
let rclickTipShown = (() => { try { return localStorage.getItem('gs-tip-rclick') === '1'; } catch (e) { return false; } })();

// The rows of «Все чаты» stay between pushes, keyed by 'account|name': a push patches the rows that changed
// and moves the ones whose place changed, instead of drawing some thousands of rows again.
const rowEls = new Map();
// Chat pictures by key: a row carries only the key, each picture comes once (the "avatars" event, get_state).
// A row whose picture has not come yet shows its initials until it does.
const avaCache = new Map();
const avaSrc = (v) => (!v ? '' : v.startsWith('data:') ? v : avaCache.get(v) || '');
let avaRaf = 0;
function gotAvatars(p) {
  (p && p.drop || []).forEach((k) => avaCache.delete(k));
  const add = (p && p.add) || {};
  for (const k in add) avaCache.set(k, add[k]);
  // rows already drawn with initials whose picture just came: drawn again once, in the next frame
  let waiting = false;
  for (const w of rowEls.values()) if (w.ak && avaCache.has(w.ak)) { waiting = true; break; }
  if (!waiting) return;
  feedSig = null;
  if (!avaRaf && panelOpen) avaRaf = requestAnimationFrame(() => { avaRaf = 0; renderFeed(true); });
}
const chatsGen = (n) => `${n} ${n % 10 === 1 && n % 100 !== 11 ? 'чата' : 'чатов'}`;
// account names that open the account: five at most, then «и ещё N»
function nameLinks(as) {
  const html = as.slice(0, 5).map((a) => `<button type="button" class="fn-link" data-id="${esc(a.id)}">${esc(a.name)}</button>`).join(', ');
  return as.length > 5 ? `${html} и&nbsp;ещё&nbsp;${as.length - 5}` : html;
}
// the chips are drawn again only when they changed, and keep where the user scrolled them
function setChips(html) {
  const c = $('#feed-chips');
  if (c._html === html) return;
  const sl = c.scrollLeft;
  c.innerHTML = html; c._html = html;
  c.scrollLeft = sl;
  requestAnimationFrame(() => chipsEdge()); // measured with the frame, not in the middle of the redraw
}
function showAllChats() {
  feedFilter = null; chatUnreadOnly = false; labelFilter = null; statusFilter = null; remindOnly = false;
  chatSeen.clear(); renderFeed(); chipsEdge(true);
}

// positions (in seq) of a longest increasing run of seq's values, the -1s left out
function lis(seq) {
  const tails = [], prev = new Array(seq.length);
  seq.forEach((v, k) => {
    if (v < 0) return;
    let lo = 0, hi = tails.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (seq[tails[m]] < v) lo = m + 1; else hi = m; }
    prev[k] = lo ? tails[lo - 1] : -1;
    tails[lo] = k;
  });
  const out = [];
  for (let k = tails.length ? tails[tails.length - 1] : -1; k >= 0; k = prev[k]) out.push(k);
  return out.reverse();
}

let unreadShown = []; // [account, chat] of the «Непрочитанные» list on screen, for «Прочитать все»
function renderChats() {
  const box = $('#feed-list');
  const shownAccs = railAccounts();
  const accounts = new Map(shownAccs.map((a) => [a.id, a]));
  const lists = state.chats || {};
  const q = chatQuery.trim().toLowerCase();
  const cl = state.chat_labels || {};
  const all = [];
  const times = new Map(); // the same few labels ("12:41", "Вчера") over and over
  const timeOf = (t) => { let v = times.get(t); if (v === undefined) { v = chatTime(t); times.set(t, v); } return v; };
  shownAccs.forEach((a) => (lists[a.id] || []).forEach((c, i) => all.push({ ...c, account: a.id, key: a.id + '|' + c.name, i, at: timeOf(c.time) })));
  const present = shownAccs.filter((a) => (lists[a.id] || []).length);
  if (feedFilter && !present.some((a) => a.id === feedFilter)) feedFilter = null;
  if (labelFilter && !(state.labels || []).some((l) => l.id === labelFilter)) labelFilter = null;
  if (statusFilter && !(state.statuses || []).some((x) => x.id === statusFilter)) statusFilter = null;
  // one pass: what the search leaves, and the chip counts of it
  let unread = 0, rem = 0, due = 0;
  const byStatus = new Map(), byLabel = new Map();
  const cs = state.chat_status || {}, notes = state.notes || {}, rems = state.reminders || {};
  const now = Date.now();
  all.forEach((r) => {
    r.hit = !q || r.name.toLowerCase().includes(q) || String(r.preview || '').toLowerCase().includes(q) || String(notes[r.key] || '').toLowerCase().includes(q);
    if (!r.hit) return;
    const at = rems[r.key];
    r.later = !!at && at > now; // put off («Отложить на 1 ч», a reminder): not among the unread until then, as in Hivogram
    if (r.unread && !r.later) unread++;
    if (at) { rem++; if (at <= now) due++; }
    const st = cs[r.key];
    if (st) byStatus.set(st, (byStatus.get(st) || 0) + 1);
    const ls = cl[r.key];
    if (ls) ls.forEach((id) => byLabel.set(id, (byLabel.get(id) || 0) + 1));
  });
  const chip = (cls, data, on, inner, title) => `<button type="button" class="chip${cls}${on ? ' on' : ''}" ${data} aria-pressed="${on}"${title ? ` title="${title}"` : ''}>${inner}</button>`;
  setChips([
    chip('', 'data-k="all"', !feedFilter && !chatUnreadOnly && !labelFilter && !statusFilter && !remindOnly, 'Все'),
    chip('', 'data-k="unread"', chatUnreadOnly, `Непрочитанные${unread ? ` <b class="u">${unread}</b>` : ''}`),
    chatUnreadOnly && unread ? chip(' act', 'data-k="read"', false, 'Прочитать все', 'Отметить прочитанными все чаты этого списка') : '',
    rem || remindOnly ? chip('', 'data-k="remind"', remindOnly, `Напоминания <b${due ? ' class="u"' : ''}>${due || rem}</b>`, 'Чаты с напоминанием, ближайшие сверху') : '',
  ].concat((state.statuses || []).map((s) => {
    const n = byStatus.get(s.id) || 0;
    if (!n && statusFilter !== s.id) return '';
    return chip('', `data-s="${esc(s.id)}"`, statusFilter === s.id, `<i style="background:${esc(s.color)}"></i>${esc(s.name)} <b>${n}</b>`, 'Правый клик: изменить или удалить');
  })).concat((state.labels || []).map((l) => {
    const n = byLabel.get(l.id) || 0;
    return chip(' tag-chip', `data-l="${esc(l.id)}"`, labelFilter === l.id, `<i class="sq" style="background:${esc(l.color)}"></i>${esc(l.name)}${n ? ` <b>${n}</b>` : ''}`, 'Правый клик: изменить или удалить');
  })).concat(present.map((a) => chip('', `data-a="${esc(a.id)}"`, feedFilter === a.id, `<i style="background:${esc(a.color)}"></i>${esc(a.name)}`))).join(''));
  $('#feed-clear').hidden = true;
  // one line that asks for an action: sleeping accounts have no list until opened (their names open them);
  // the right-click tip shows once, with a ×
  const missing = shownAccs.filter((a) => !(lists[a.id] || []).length);
  const asleep = missing.filter((a) => a.awake === false);
  const loading = missing.filter((a) => a.awake !== false);
  const note = $('#feed-note');
  const noteHtml = (asleep.length ? `<span class="fn-miss">${asleep.length > 1 ? 'Спят' : 'Спит'}: ${nameLinks(asleep)}&nbsp;— откройте, чтобы загрузить чаты</span>` : '')
    + (loading.length ? `<span class="fn-miss">Загружаются: ${nameLinks(loading)}</span>` : '')
    + (rclickTipShown ? '' : '<span class="fn-help">Правый клик по чату: шаблон, статус, напоминание, заметка и метки<button type="button" class="fn-x" aria-label="Скрыть подсказку" title="Скрыть подсказку"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19 6.41 17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z"/></svg></button></span>');
  if (note._html !== noteHtml) { note.innerHTML = noteHtml; note._html = noteHtml; }
  note.hidden = !noteHtml;
  const rows = all.filter((r) => r.hit && (!feedFilter || r.account === feedFilter) && (!chatUnreadOnly || (r.unread && !r.later))
    && (!labelFilter || (cl[r.key] || []).includes(labelFilter))
    && (!statusFilter || cs[r.key] === statusFilter)
    && (!remindOnly || rems[r.key]));
  if (chatUnreadOnly) unreadShown = rows.map((r) => [r.account, r.name]);
  const ruled = chatSortCmp(cs, cl);
  rows.sort((a, b) => (remindOnly ? (rems[a.key] || 0) - (rems[b.key] || 0) : 0) || ruled(a, b) || (b.at - a.at) || (a.account === b.account ? a.i - b.i : 0));
  if (!rows.length) {
    const others = labelFilter || statusFilter || remindOnly || feedFilter;
    const html = q ? '<div class="feed-empty"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="' + FIND_PATH + '"/></svg><b>Ничего не найдено</b><span>Ищем по именам, последним сообщениям и заметкам</span><button type="button" class="btn small" data-act="q-reset">Сбросить поиск</button></div>'
      : chatUnreadOnly || others
        ? `<div class="feed-empty"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${remindOnly ? BELL_PATH : CHATS_PATH}"/></svg><b>${chatUnreadOnly ? (others ? 'Среди них непрочитанных нет' : 'Непрочитанных нет') : remindOnly ? 'Напоминаний нет' : statusFilter ? 'С этим статусом чатов нет' : labelFilter ? 'С этой меткой чатов нет' : 'В этом аккаунте чатов нет'}</b>`
          + `${chatUnreadOnly ? '<span>Все сообщения прочитаны.</span>' : remindOnly ? '<span>Напоминание ставится правым кликом по чату.</span>' : statusFilter ? '<span>Статус ставится правым кликом по чату.</span>' : labelFilter ? '<span>Метка ставится правым кликом по чату.</span>' : ''}`
          + '<button type="button" class="btn small" data-act="show-all">Показать все</button></div>'
        : `<div class="feed-empty"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16v11H9l-5 4z"/></svg>
      <b>Список чатов ещё не загрузился</b><span>Он появится, когда откроются страницы аккаунтов. Если его нет и после входа, значит Gem Space поменял страницу: сохраните «Отчёт о входе» в настройках и пришлите его.</span></div>`;
    if (box._mode !== html) { box.innerHTML = html; box._mode = html; }
    return;
  }
  if (box._mode !== 'rows') { box.textContent = ''; box._mode = 'rows'; }
  const dots = new Map();
  const used = new Set();
  // what every row depends on; a row whose own data and this are as before is not built again
  const ep = JSON.stringify([q, state.labels, state.statuses, state.accounts.map((a) => [a.id, a.name, a.color]), new Date().toDateString()]);
  const want = rows.map((c, idx) => {
    let k = c.key;
    for (let n = 2; used.has(k); n++) k = c.key + '\u0000' + n; // two chats with one name: two rows
    used.add(k);
    const key = c.key;
    let w = rowEls.get(k); // { el, ep, src, ak, dk, main, cls }: what the row shows now, kept off the element (faster)
    if (!w) {
      const el = document.createElement('button');
      el.type = 'button'; el.dataset.a = c.account; el.dataset.n = c.name;
      el.innerHTML = '<span class="cav-wrap"></span><span class="gs-main"></span>';
      w = { el };
      rowEls.set(k, w);
    }
    const el = w.el;
    if (el.dataset.leaving) unleave(el); // back in the list while it was folding away
    const src = avaSrc(c.avatar);
    w.ak = src ? '' : c.avatar; // the key of a picture still to come
    if (w.ep !== ep || w.src !== src) {
      const a = accounts.get(c.account);
      if (!dots.has(a.id)) dots.set(a.id, accDot(a));
      const ci = chatIni(c.name);
      el.firstElementChild.outerHTML = `<span class="cav-wrap">${src ? `<span class="cav img"><img src="${esc(src)}" alt="" referrerpolicy="no-referrer" data-i="${esc(ci)}"></span>`
        : `<span class="cav" style="background:${chatColor(c.name)}">${esc(ci)}</span>`}${dots.get(a.id)}</span>`;
      w.src = src;
    }
    const at = rems[key] || 0;
    const dk = `${c.time}\u0001${c.preview}\u0001${c.unread}\u0001${cl[key] || ''}\u0001${cs[key] || ''}\u0001${notes[key] || ''}\u0001${at}\u0001${at && at <= now}`;
    if (w.ep !== ep || w.dk !== dk) {
      const a = accounts.get(c.account);
      const main = `<span class="gs-main"><span class="gs-top"><span class="gs-name">${hl(c.name, q)}</span><span class="gs-end">${marksHtml(key)}<span class="gs-time">${esc(c.time)}</span></span></span>
      <span class="gs-bottom">${statusHtml(key)}${tagsHtml(c.account, c.name)}<span class="gs-prev">${c.preview ? hl(c.preview, q) : esc(c.unread ? 'Новое сообщение' : '')}</span>${c.unread ? `<span class="cnt">${c.unread > 999 ? '999+' : c.unread}</span>` : ''}</span>${noteLine(key)}</span>`;
      if (w.main !== main) { el.lastElementChild.outerHTML = main; w.main = main; }
      el.title = `${c.name} · ${a.name}${metaTitle(key)}`;
      w.dk = dk;
    }
    w.ep = ep;
    // only the first screens of rows slide in: thousands of animations at once would stall the column
    const cls = `gs-row${chatSeen.has(key) || idx > 30 ? '' : ' new'}${c.unread ? ' unread' : ''}${selectedChat === key ? ' selected' : ''}`;
    if (w.cls !== cls) { el.className = cls; w.cls = cls; }
    return el;
  });
  rows.forEach((c) => chatSeen.add(c.key));
  const keep = new Set(want);
  const was = new Map();
  // a few chats gone from the list while nothing else changed (deleted, left): they fold away; a new search
  // or filter swaps the rows at once
  const gone = [...box.children].filter((x) => !keep.has(x) && !x.dataset.leaving);
  const fsig = [q, feedFilter, chatUnreadOnly, labelFilter, statusFilter, remindOnly].join('\u0001');
  const fold = gone.length <= 3 && box._fsig === fsig;
  box._fsig = fsig;
  [...box.children].forEach((x) => {
    if (keep.has(x)) was.set(x, was.size);
    else if (fold && x.classList.contains('gs-row')) leave(x);
    else x.remove();
  });
  // the rows that keep their order (the longest run in the old order) stay put, only the others move: a chat
  // that moved from the top to the middle moves alone, not the hundreds of rows it passed
  const stay = new Set(lis(want.map((el) => (was.has(el) ? was.get(el) : -1))).map((k) => want[k]));
  let next = null;
  for (let k = want.length - 1; k >= 0; k--) {
    const el = want[k];
    if (!stay.has(el)) box.insertBefore(el, next);
    next = el;
  }
  // the rows of chats no page lists any more are forgotten
  if (rowEls.size > want.length) {
    const known = new Set(all.map((r) => r.key));
    rowEls.forEach((w, k) => { if (!known.has(k.split('\u0000')[0])) { w.el.remove(); rowEls.delete(k); } });
  }
}

// ---------- labels on chats: kept by Rust in state.json, edited here ----------
const labelIds = (account, name) => ((state.chat_labels || {})[account + '|' + name]) || [];
function tagsHtml(account, name) {
  const ls = labelIds(account, name).map((id) => (state.labels || []).find((l) => l.id === id)).filter(Boolean);
  if (!ls.length) return '';
  const shown = ls.slice(0, 1).map((l) => `<span class="tag" style="--c:${esc(l.color)}">${esc(l.name)}</span>`).join('');
  return `<span class="tags">${shown}${ls.length > 1 ? `<span class="tag more">+${ls.length - 1}</span>` : ''}</span>`;
}
async function saveLabels(labels, map) {
  state.labels = labels; state.chat_labels = map;
  renderFeed();
  try { await invoke('set_labels', { labels, chatLabels: map }); } catch (e) { alertErr(e); }
}
function toggleLabel(key, id) {
  const map = { ...(state.chat_labels || {}) };
  const cur = map[key] || [];
  map[key] = cur.includes(id) ? cur.filter((x) => x !== id) : cur.concat(id);
  if (!map[key].length) delete map[key];
  saveLabels(state.labels || [], map);
}
async function labelMenu(id) {
  const l = (state.labels || []).find((x) => x.id === id);
  if (!l) return;
  const menu = await Menu.new({ items: [
    { id: 'edit', text: 'Изменить…', action: () => openOverlay('label', { label: l }) },
    { id: 'delete', text: 'Удалить метку…', action: () => {
      const n = Object.values(state.chat_labels || {}).filter((ids) => ids.includes(id)).length;
      openOverlay('confirm', { icon: TAG_PATH, title: `Удалить метку «${l.name}»?`, text: n ? `Она снимется с ${chatsGen(n)}.` : '',
        act: () => saveLabels((state.labels || []).filter((x) => x.id !== id), state.chat_labels || {}) });
    } },
  ] });
  await menu.popup();
}

// The column is redrawn on every state push (every few seconds): the row, chip or link that had the keyboard
// focus gets it back, instead of the focus falling to the page start under the user's hands.
// A push waits while the user presses in the column, has text selected in the list or drags a tile (a row
// drawn again under the pointer loses the click, the selection or the frame rate); the user's own actions
// (a chip, the search, a label) redraw at once. Nothing is drawn when nothing the column shows has changed.
let feedDirty = false;
let feedSig = null;
let panelPress = false;
function feedHeld() {
  if (dragging || panelPress) return true;
  const s = getSelection();
  return !!(s && !s.isCollapsed && s.rangeCount && $('#feed-list').contains(s.getRangeAt(0).commonAncestorContainer));
}
function releaseFeed() { if (feedDirty && panelOpen && !feedHeld()) renderFeed(true); }
// everything the column shows but the chat lists, which are compared field by field (sameChats)
function feedSignature() {
  const base = [feedTab, feedFilter, chatQuery, new Date().toDateString(), railAccounts().map((a) => [a.id, a.name, a.color, a.awake]), state.settings && state.settings.chat_sort];
  if (feedTab !== 'all') return JSON.stringify(base.concat([state.feed]));
  return JSON.stringify(base.concat([chatUnreadOnly, labelFilter, statusFilter, remindOnly, selectedChat, rclickTipShown, dueCount(),
    state.labels, state.chat_labels, state.statuses, state.chat_status, state.notes, state.reminders]));
}
let feedChats = null;
function sameChats(a, b) {
  if (a === b) return true;
  if (!a || !b) return false;
  const ka = Object.keys(a);
  if (ka.length !== Object.keys(b).length) return false;
  return ka.every((k) => {
    const x = a[k], y = b[k];
    if (!Array.isArray(x) || !Array.isArray(y) || x.length !== y.length) return false;
    for (let i = 0; i < x.length; i++) {
      const p = x[i], q = y[i];
      if (p.name !== q.name || p.time !== q.time || p.preview !== q.preview || p.unread !== q.unread || p.avatar !== q.avatar) return false;
    }
    return true;
  });
}
function renderFeed(fromPush) {
  if (fromPush === true && feedHeld()) { feedDirty = true; return; }
  feedDirty = false;
  const sig = feedSignature();
  const chats = state.chats || {};
  if (sig === feedSig && (feedTab !== 'all' || sameChats(feedChats, chats))) return;
  feedSig = sig; feedChats = chats;
  const f = document.activeElement;
  let sel = null;
  if (f && f !== document.body && $('#panel').contains(f)) {
    const d = f.dataset || {};
    if (f.matches('.gs-row')) sel = `.gs-row[data-a="${CSS.escape(d.a)}"][data-n="${CSS.escape(d.n)}"]`;
    else if (f.matches('.feed-row')) sel = `.feed-row[data-key="${CSS.escape(d.key)}"]`;
    else if (f.matches('.fn-link')) sel = `.fn-link[data-id="${CSS.escape(d.id)}"]`;
    else if (f.matches('.chip')) { const k = ['k', 's', 'l', 'a'].find((x) => d[x] !== undefined); if (k) sel = `.chip[data-${k}="${CSS.escape(d[k])}"]`; }
  }
  renderFeedNow();
  // only while the rail has the keyboard: focus() in a WebView2 that is not focused pulls the keyboard out of
  // the account page, where the user is typing (each typed letter changes the chat list and redraws this column)
  if (sel && document.hasFocus() && !$('#panel').contains(document.activeElement)) { const el = $('#panel').querySelector(sel); if (el) el.focus({ preventScroll: true }); }
}
function renderFeedNow() {
  const box = $('#feed-list');
  if (!box) return;
  $('#p-q').parentNode.hidden = feedTab !== 'all';
  if (feedTab === 'all') { renderChats(); return; }
  const note = $('#feed-note');
  note.hidden = false;
  note._html = null;
  note.textContent = nb('Список собирается из уведомлений, пока Hivo Space запущен. Спящие аккаунты сюда не пишут, важные отметьте «Не усыплять». Когда в аккаунте всё прочитано, его сообщения уходят из ленты.');
  const shownAccs = railAccounts();
  const accounts = new Map(shownAccs.map((a) => [a.id, a]));
  const items = (state.feed || []).filter((i) => accounts.has(i.account));
  if (feedFilter && !items.some((i) => i.account === feedFilter)) feedFilter = null;
  const per = new Map();
  items.forEach((i) => per.set(i.account, (per.get(i.account) || 0) + 1));
  const present = shownAccs.filter((a) => per.has(a.id));
  setChips(items.length ? [`<button type="button" class="chip${feedFilter ? '' : ' on'}" data-a="" aria-pressed="${!feedFilter}">Все <b>${items.length}</b></button>`]
    .concat(present.map((a) => `<button type="button" class="chip${feedFilter === a.id ? ' on' : ''}" data-a="${esc(a.id)}" aria-pressed="${feedFilter === a.id}"><i style="background:${esc(a.color)}"></i>${esc(a.name)} <b>${per.get(a.id)}</b></button>`)).join('') : '');
  const rows = items.filter((i) => !feedFilter || i.account === feedFilter);
  $('#feed-clear').hidden = !items.length;
  const fa = feedFilter && accounts.get(feedFilter);
  $('#feed-clear').textContent = fa ? `Очистить «${fa.name}»` : 'Очистить';
  $('#feed-clear').title = fa ? `Убрать сообщения аккаунта «${fa.name}» отсюда. В чатах они останутся` : 'Убрать все сообщения отсюда. В чатах они останутся';
  if (!rows.length) {
    box.innerHTML = `<div class="feed-empty"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V5a2 2 0 0 0-2-2zm0 12h-4a3 3 0 0 1-6 0H5V5h14z"/></svg>
      <b>Новых сообщений нет</b><span>${railGroup() ? 'Здесь появятся сообщения аккаунтов этой группы' : 'Здесь появятся сообщения всех аккаунтов'}, как только придут.</span></div>`;
    box._mode = 'feed';
    return;
  }
  const dots = new Map();
  box.innerHTML = rows.map((i) => {
    const a = accounts.get(i.account);
    const fresh = !feedSeen.has(i.key);
    const who = i.title || a.name;
    if (!dots.has(a.id)) dots.set(a.id, accDot(a));
    return `<button type="button" class="feed-row${fresh ? ' new' : ''}" data-key="${esc(i.key)}">
      <span class="cav-wrap"><span class="cav" style="background:${chatColor(who)}">${esc(chatIni(who))}</span>${dots.get(a.id)}</span>
      <span class="fr-main"><span class="fr-top"><span class="fr-title">${esc(who)}</span><span class="fr-meta"><span class="fr-acc">${esc(a.name)}</span> · <span class="fr-time">${esc(when(i.time))}</span></span></span>
      ${i.body ? `<span class="fr-body">${esc(i.body)}</span>` : ''}</span></button>`;
  }).join('');
  box._mode = 'feed';
  rows.forEach((i) => feedSeen.add(i.key));
}

function moveIndicator() {
  const ind = $('#indicator');
  // the grid and list views mark the current account by its ring and row alone (style.css)
  if (['grid', 'list'].includes(document.body.dataset.view)) return;
  // a page open over everything (Рассылка, Автоответы, the settings) is the current section, before the list under it
  const active = $('#bcast.active, #autoreply.active, #gear.active') || $('#inbox.active, #feed.active, #find.active, #tiles .tile.active');
  // hidden also by a style (the search button in a short window)
  if (!active || active.hidden || !active.getClientRects().length) { ind.style.opacity = '0'; return; }
  const rail = $('#rail').getBoundingClientRect();
  const r = active.getBoundingClientRect();
  // a tile scrolled out of the account list gets no bar
  const list = $('#tiles').getBoundingClientRect();
  const mid = r.top + r.height / 2;
  if (active.closest('#tiles') && (mid < list.top || mid > list.bottom)) { ind.style.opacity = '0'; return; }
  // the pill under the current tile slides from tile to tile (Hivo family rail)
  const first = ind.style.opacity !== '1';
  if (first) ind.style.transition = 'none'; // appearing: in place, only the fade
  ind.style.width = r.width + 'px'; ind.style.height = r.height + 'px';
  ind.style.transform = `translate(${r.left - rail.left}px, ${r.top - rail.top + $('#rail').scrollTop}px)`;
  if (first) { void ind.offsetWidth; ind.style.transition = ''; }
  ind.style.opacity = '1';
}

// the hint under «Только личные сообщения» in the settings: what it does, and how many accounts have it when not all
function personalHint() {
  const n = state.accounts.filter((x) => x.personal_only).length;
  const base = 'У всех аккаунтов красная точка и уведомления только от личных чатов, без групп и каналов. Для одного аккаунта: правый клик по нему';
  return n && n < state.accounts.length ? `${base}. Сейчас включено у ${n} из ${state.accounts.length}` : base;
}

// Icons of the account menu: Windows draws the native menu, so each icon is drawn here into a small PNG (16 px
// at the screen's scale, in Gem Space's menu icon colour for the system theme), kept once made. They are Gem Space's
// own outline icons from its web bundle (2026-12-16: edit 37302, pin 46460, person 90963, people 1562, arrow 88111,
// trash 1787); reload and sleep, which Gem Space has none of, are drawn in the same 2 px outline.
const MENU_ICONS = {
  edit: '<path fill-rule="evenodd" d="M11 21a1 1 0 0 1 1-1h9a1 1 0 1 1 0 2h-9a1 1 0 0 1-1-1M18 4.879c-.297 0-.583.118-.793.328L4.903 17.511l-.529 2.115 2.115-.529L18.793 6.793A1.123 1.123 0 0 0 18 4.879m-2.207-1.086a3.121 3.121 0 0 1 4.414 4.414l-12.5 12.5a1 1 0 0 1-.464.263l-4 1a1 1 0 0 1-1.213-1.213l1-4a1 1 0 0 1 .263-.464z"/>',
  reload: '<path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="M20 12a8 8 0 1 1-2.34-5.66"/><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="M20 4v4.5h-4.5"/>',
  sleep: '<path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="M20 14.6A8.2 8.2 0 0 1 9.4 4a8.2 8.2 0 1 0 10.6 10.6z"/>',
  pin: '<path fill-rule="evenodd" d="M21.678 10.778a1 1 0 0 1-1.415 0L14.9 16.142v2.207a1.5 1.5 0 0 1-.439 1.06l-.914.915a1.5 1.5 0 0 1-2.121 0l-3.182-3.182-3.536 3.536a1 1 0 0 1-1.414-1.414l3.535-3.536-3.182-3.182a1.5 1.5 0 0 1 0-2.121l.915-.915a1.5 1.5 0 0 1 1.06-.439h2.207l5.364-5.364a1 1 0 0 1 1.415-1.414l7.07 7.071a1 1 0 0 1 0 1.414m-13.021.293 5.95-5.95 4.242 4.243-5.95 5.95v2.828l-.414.414-7.07-7.07.413-.415z"/>',
  mic: '<path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM19 11a7 7 0 0 1-14 0M12 18v3"/>',
  vpn: '<path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="M12 3 4 6v6c0 5 3.4 8.3 8 9 4.6-.7 8-4 8-9V6zM9 12l2 2 4-4"/>',
  person: '<path fill-rule="evenodd" d="M4.016 19.432c.125-2.203.98-4.022 2.347-5.315C7.84 12.722 9.845 12 12 12a9 9 0 0 1 1.194.076c1.695.218 3.244.907 4.443 2.04C19.12 15.52 20 17.542 20 20a1 1 0 1 1-2 0c0-1.96-.689-3.439-1.737-4.43a5 5 0 0 0-.417-.355C14.828 14.436 13.498 14 12 14c-1.712 0-3.205.57-4.263 1.57a5 5 0 0 0-.375.394C6.527 16.94 6 18.284 6 20a1 1 0 1 1-2 0 10 10 0 0 1 .016-.568M16.7 6.5a4.5 4.5 0 1 1-9 0 4.5 4.5 0 0 1 9 0M12.2 9a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5"/>',
  people: '<path fill-rule="evenodd" d="M7.5 12C3.4 12 0 15.4 0 19.5v.5c0 .6.4 1 1 1s1-.4 1-1v-.5c0-3 2.5-5.5 5.5-5.5s5.5 2.5 5.5 5.5v.5c0 .6.4 1 1 1s1-.4 1-1v-.5c0-4.1-3.4-7.5-7.5-7.5m0-1C5 11 3 9 3 6.5S5 2 7.5 2 12 4 12 6.5 10 11 7.5 11m0-7C6.1 4 5 5.1 5 6.5S6.1 9 7.5 9 10 7.9 10 6.5 8.9 4 7.5 4m10 8c-1.9 0-3.5-1.6-3.5-3.5S15.6 5 17.5 5 21 6.6 21 8.5 19.4 12 17.5 12m0-5c-.8 0-1.5.7-1.5 1.5s.7 1.5 1.5 1.5S19 9.3 19 8.5 18.3 7 17.5 7m.4 6c2.9 0 5.4 2 5.9 4.8 0 1.024-.8 1.2-.8 1.2s-1.234.198-1.5-1c-.4-1.8-1.7-3-3.6-3-.326 0-.72.1-1.07.218-.526.177-1.131-.02-1.38-.518-.248-.497-.048-1.106.474-1.297.588-.215 1.301-.403 1.976-.403"/>',
  folder: '<path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="M3 7a2 2 0 0 1 2-2h4l2 2.5h8a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  up: '<g transform="rotate(90 12 12)"><path fill-rule="evenodd" d="M4 12a1 1 0 0 1 1-1h14a1 1 0 1 1 0 2H5a1 1 0 0 1-1-1"/><path fill-rule="evenodd" d="M12.707 4.293a1 1 0 0 1 0 1.414L6.414 12l6.293 6.293a1 1 0 0 1-1.414 1.414l-7-7a1 1 0 0 1 0-1.414l7-7a1 1 0 0 1 1.414 0"/></g>',
  down: '<g transform="rotate(-90 12 12)"><path fill-rule="evenodd" d="M4 12a1 1 0 0 1 1-1h14a1 1 0 1 1 0 2H5a1 1 0 0 1-1-1"/><path fill-rule="evenodd" d="M12.707 4.293a1 1 0 0 1 0 1.414L6.414 12l6.293 6.293a1 1 0 0 1-1.414 1.414l-7-7a1 1 0 0 1 0-1.414l7-7a1 1 0 0 1 1.414 0"/></g>',
  trash: '<path fill-rule="evenodd" d="M6 6a1 1 0 0 1 1 1v12a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1V7a1 1 0 1 1 2 0v12a3 3 0 0 1-3 3H8a3 3 0 0 1-3-3V7a1 1 0 0 1 1-1"/><path fill-rule="evenodd" d="M3 6a1 1 0 0 1 1-1h16a1 1 0 1 1 0 2H4a1 1 0 0 1-1-1"/><path fill-rule="evenodd" d="M11 3a1 1 0 0 0-1 1v1a1 1 0 0 1-2 0V4a3 3 0 0 1 3-3h2a3 3 0 0 1 3 3v1a1 1 0 1 1-2 0V4a1 1 0 0 0-1-1z"/>',
};
const menuIcons = new Map();
function menuIcon(name, danger) {
  const dark = matchMedia('(prefers-color-scheme: dark)').matches;
  // Gem Space's own menu colours (its --base-80 icons, --danger-40 for deleting)
  const color = danger ? '#e34646' : dark ? '#b5b3ba' : '#65636b';
  const px = Math.max(16, Math.min(48, Math.round(16 * (window.devicePixelRatio || 1))));
  const key = `${name}|${color}|${px}`;
  if (!menuIcons.has(key)) {
    menuIcons.set(key, new Promise((resolve) => {
      try {
        const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="${px}" height="${px}" color="${color}" fill="${color}">${MENU_ICONS[name]}</svg>`;
        const img = new Image();
        img.onload = () => {
          const c = document.createElement('canvas');
          c.width = c.height = px;
          c.getContext('2d').drawImage(img, 0, 0, px, px);
          c.toBlob((b) => (b ? b.arrayBuffer().then((x) => resolve(Array.from(new Uint8Array(x)))) : resolve(null)), 'image/png');
        };
        img.onerror = () => resolve(null);
        img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
      } catch (e) { resolve(null); }
    }));
  }
  return menuIcons.get(key);
}
// a menu item with its icon (none when it could not be drawn); a switch shows its state as a tick on the right
async function iconItem(o, name, danger) {
  const icon = await menuIcon(name, danger);
  const text = o.on === undefined ? o.text : o.on ? `${o.text}\t✓` : o.text;
  const item = { id: o.id, text, action: o.action };
  return icon ? { ...item, icon } : item;
}

async function accountMenu(a, i) {
  const sep = { item: 'Separator' };
  const rows = [
    [{ id: 'edit', text: 'Изменить…', action: () => openOverlay('edit', a) }, 'edit'],
    [{ id: 'reload', text: 'Перезагрузить', action: () => invoke('reload_account', { id: a.id }).catch(alertErr) }, 'reload'],
  ];
  if (a.awake && a.id !== state.active) {
    rows.push([{ id: 'sleep', text: 'Усыпить сейчас', action: () => invoke('sleep_account', { id: a.id }).catch(alertErr) }, 'sleep']);
  }
  rows.push([{
    id: 'pin', text: 'Не усыплять', on: !!a.pinned,
    action: () => invoke('update_account', { id: a.id, name: a.name, color: a.color, proxy: a.proxy, pinned: !a.pinned }).catch(alertErr),
  }, 'pin']);
  // «Только личные сообщения»: the red dot, count and notifications of this account leave out groups and channels
  const allPersonal = state.accounts.every((x) => x.personal_only);
  rows.push(sep, [{
    id: 'personal', text: 'Только личные сообщения', on: !!a.personal_only,
    action: () => invoke('set_personal_only', { id: a.id, on: !a.personal_only }).catch(alertErr),
  }, 'person']);
  // «Микрофон и камера»: calls from this account; off, its page gets neither (it reloads to ask again)
  rows.push([{
    id: 'calls', text: 'Микрофон и камера', on: !a.no_calls,
    action: () => invoke('set_calls', { id: a.id, on: !!a.no_calls }).catch(alertErr),
  }, 'mic']);
  // «Пул VPN»: the account goes online through an exit of the pool, a different one every few days
  if ((state.pool && state.pool.exits.length) || a.pool) {
    rows.push([{
      id: 'pool', text: 'Пул VPN', on: !!a.pool,
      action: () => invoke('pool_account', { id: a.id, on: !a.pool }).then((restart) => { if (restart) toast(RESTART_TEXT, true); }).catch(alertErr),
    }, 'vpn']);
    if (a.pool && a.pool_badge && a.pool_badge.exit) {
      rows.push([{ id: 'pool-rotate', text: 'Сменить выход VPN сейчас', action: () => invoke('pool_rotate', { id: a.id }).catch(alertErr) }, 'reload']);
    }
  }
  if (state.accounts.length > 1) {
    rows.push([{
      id: 'personal-all', text: allPersonal ? 'Группы и каналы снова у всех аккаунтов' : 'Только личные у всех аккаунтов',
      action: () => invoke('set_personal_only', { id: null, on: !allPersonal }).catch(alertErr),
    }, 'people']);
  }
  rows.push(sep);
  rows.push([groupItem(a), 'folder']);
  // to the place of the next tile on the rail: a group may hide the accounts between them
  const near = railAccounts(), k = near.findIndex((x) => x.id === a.id);
  const to = (d) => state.accounts.findIndex((x) => x.id === near[k + d].id) - i;
  if (k > 0) rows.push([{ id: 'up', text: 'Выше', action: () => invoke('move_account', { id: a.id, delta: to(-1) }).catch(alertErr) }, 'up']);
  if (k >= 0 && k < near.length - 1) rows.push([{ id: 'down', text: 'Ниже', action: () => invoke('move_account', { id: a.id, delta: to(1) }).catch(alertErr) }, 'down']);
  rows.push([{ id: 'remove', text: 'Удалить аккаунт…', action: () => openOverlay('remove', a) }, 'trash', true]);
  if (a.restart_needed) rows.push(sep, [{ id: 'restart', text: 'Перезапустить Hivo Space', action: () => invoke('restart_app').catch(alertErr) }, 'reload']);
  const items = await Promise.all(rows.map((r) => (r === sep ? sep : iconItem(r[0], r[1], r[2]))));
  const menu = await Menu.new({ items });
  await menu.popup();
}

function alertErr(e) {
  const msg = typeof e === 'string' ? e : (e && e.message) || String(e);
  // a bad proxy address is shown under the proxy field itself, with the card opened if it was folded
  const proxy = overlayKind && $('#f-proxy');
  if (proxy && /прокси/i.test(msg)) {
    const more = proxy.closest('details');
    if (more) more.open = true;
    const hint = $('#f-proxy-hint');
    proxy.setAttribute('aria-invalid', 'true');
    proxy.classList.remove('hv-m-shake'); void proxy.offsetWidth; proxy.classList.add('hv-m-shake');
    if (hint) { hint.textContent = msg; hint.classList.add('bad'); }
    proxy.focus();
    return;
  }
  // the settings are long: their line for errors is far below what the user looks at
  if (overlayKind && overlayKind !== 'settings') {
    const el = $('#ov-body .err');
    if (el) { el.textContent = msg; el.classList.remove('shake'); void el.offsetWidth; el.classList.add('shake'); return; }
  }
  toast(msg);
  console.error(msg);
}
// a note at the bottom of what the rail shows now: an error with no sheet to show it in, or with `ok` a piece of
// good news. A narrow rail has room only for «Ошибка» or «Готово»: a click there opens the whole text
let toastTimer = 0;
function toast(msg, ok) {
  const t = $('#toast');
  t.classList.toggle('ok', !!ok);
  t.setAttribute('role', ok ? 'status' : 'alert');
  t.innerHTML = `<span class="t-ic" aria-hidden="true">${ok ? icon(CHECK_PATH) : '!'}</span><span class="t-msg">${esc(msg)}</span><span class="t-more" aria-hidden="true">${ok ? 'Готово' : 'Ошибка'}</span>`;
  t.title = msg;
  t.dataset.msg = msg;
  t.hidden = false;
  t.classList.remove('show'); void t.offsetWidth; t.classList.add('show');
  t.classList.remove('closing');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hideToast, 8000);
}
// the note sinks and fades away (motion layer: rise), then leaves the page
function hideToast() {
  const t = $('#toast');
  clearTimeout(toastTimer);
  if (t.hidden) return;
  if (!motionOk()) { t.hidden = true; return; }
  t.classList.add('closing');
  toastTimer = setTimeout(() => { t.classList.remove('closing'); t.hidden = true; }, 200);
}
$('#toast').onclick = () => {
  const t = $('#toast');
  clearTimeout(toastTimer);
  t.classList.remove('closing');
  t.hidden = true;
  if (getComputedStyle(t.querySelector('.t-msg')).display === 'none' && !overlayKind) openOverlay('notice', { title: t.classList.contains('ok') ? 'Готово' : 'Не получилось', text: t.dataset.msg || '' });
};

function colorPicker(current) {
  return `<div class="colors">${COLORS.map((c, i) =>
    `<button type="button" class="swatch${c === current ? ' on' : ''}" data-c="${c}" style="background:${c}" title="${COLOR_NAMES[i]}" aria-label="${COLOR_NAMES[i]}" aria-pressed="${c === current}"></button>`).join('')}</div>`;
}

const GLOBE = 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm6.9 6h-3a15.7 15.7 0 0 0-1.4-3.6A8 8 0 0 1 18.9 8zM12 4c.8 1.2 1.5 2.5 1.9 4h-3.8c.4-1.5 1.1-2.8 1.9-4zM4.3 14a8.2 8.2 0 0 1 0-4h3.4a16.5 16.5 0 0 0 0 4zm.8 2h3a15.7 15.7 0 0 0 1.4 3.6A8 8 0 0 1 5.1 16zm3-8h-3a8 8 0 0 1 4.4-3.6C8 5.6 7.6 6.8 8.1 8zM12 20c-.8-1.2-1.5-2.5-1.9-4h3.8c-.4 1.5-1.1 2.8-1.9 4zm2.3-6H9.7a14.7 14.7 0 0 1 0-4h4.6a14.7 14.7 0 0 1 0 4zm.3 5.6c.6-1.1 1.1-2.3 1.4-3.6h3a8 8 0 0 1-4.4 3.6zm1.7-5.6a16.5 16.5 0 0 0 0-4h3.4a8.2 8.2 0 0 1 0 4z';
const POWER_PATH = 'M13 3h-2v10h2V3zm4.83 2.17-1.42 1.42A6.92 6.92 0 0 1 19 12a7 7 0 1 1-11.41-5.42L6.17 5.17A8.93 8.93 0 0 0 3 12a9 9 0 0 0 18 0c0-2.74-1.23-5.18-3.17-6.83z';
const MOON_PATH = 'M20 15.3A8.5 8.5 0 0 1 8.7 4a8.5 8.5 0 1 0 11.3 11.3z';
const BELL_PATH = 'M12 22a2 2 0 0 0 2-2h-4a2 2 0 0 0 2 2zm6-6V11c0-3.1-1.6-5.6-4.5-6.3V4a1.5 1.5 0 0 0-3 0v.7C7.6 5.4 6 7.9 6 11v5l-2 2v1h16v-1z';
const TEXT_PATH = 'M20 2H4a2 2 0 0 0-2 2v18l4-4h14a2 2 0 0 0 2-2V4a2 2 0 0 0-2-2zM6 9h12v2H6zm8 5H6v-2h8zm4-6H6V6h12z';
const LAYERS_PATH = 'M12 16.5 4.6 10.8 3 12l9 7 9-7-1.6-1.2zM12 14l9-7-9-7-9 7z';
const CHATS_PATH = 'M21 6h-2v9H6v2c0 .55.45 1 1 1h11l4 4V7c0-.55-.45-1-1-1zm-4 6V3c0-.55-.45-1-1-1H3c-.55 0-1 .45-1 1v14l4-4h10c.55 0 1-.45 1-1z';
const FIND_PATH = 'M10 3a7 7 0 0 1 5.6 11.2l4.6 4.6-1.4 1.4-4.6-4.6A7 7 0 1 1 10 3zm0 2a5 5 0 1 0 0 10 5 5 0 0 0 0-10z';
const TRAY_PATH = 'M19 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V5a2 2 0 0 0-2-2zm0 16H5v-3h3.6a3.5 3.5 0 0 0 6.8 0H19zm0-5h-5a2 2 0 0 1-4 0H5V5h14z';
// a pulled-out plug: the proxy does not connect
const PLUG_PATH = 'M16 7V3h-2v4h-4V3H8v4a2 2 0 0 0-2 2v4a6 6 0 0 0 5 5.9V22h2v-3.1a6 6 0 0 0 5-5.9V9a2 2 0 0 0-2-2zM3.3 2 2 3.3 20.7 22l1.3-1.3z';
// the robot of «Автоответы» (family-icons.js 'autoreply')
const ROBOT_PATH = 'M20 9V7c0-1.1-.9-2-2-2h-3c0-1.66-1.34-3-3-3S9 3.34 9 5H6c-1.1 0-2 .9-2 2v2c-1.66 0-3 1.34-3 3s1.34 3 3 3v4c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2v-4c1.66 0 3-1.34 3-3s-1.34-3-3-3zM7.5 11.5c0-.83.67-1.5 1.5-1.5s1.5.67 1.5 1.5S9.83 13 9 13s-1.5-.67-1.5-1.5zM16 17H8v-2h8v2zm-1-4c-.83 0-1.5-.67-1.5-1.5S14.17 10 15 10s1.5.67 1.5 1.5S15.83 13 15 13z';
// Hivo family shapes for «Автоповтор» and «Обновления» (two arrows round; download), as in Hivo WA, Hivo Max and Hivogram
const REPEAT_PATH = 'M7 7h10v3l4-4-4-4v3H5v6h2V7zm10 10H7v-3l-4 4 4 4v-3h12v-6h-2v4z';
const DOWNLOAD_PATH = 'M19 9h-4V3H9v6H5l7 7 7-7zM5 18v2h14v-2H5z';
const REFRESH_PATH = 'M17.7 6.3A8 8 0 1 0 19.7 14h-2.1a6 6 0 1 1-1.4-6.2L13 11h7V4z';
const EYE_PATH = 'M12 4.5C7 4.5 2.7 7.6 1 12c1.7 4.4 6 7.5 11 7.5s9.3-3.1 11-7.5c-1.7-4.4-6-7.5-11-7.5zM12 17a5 5 0 1 1 0-10 5 5 0 0 1 0 10zm0-8a3 3 0 1 0 0 6 3 3 0 0 0 0-6z';
const KEYS_PATH = 'M20 5H4a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2zm-9 3h2v2h-2zm0 3h2v2h-2zM8 8h2v2H8zm0 3h2v2H8zm-1 2H5v-2h2zm0-3H5V8h2zm9 7H8v-2h8zm0-4h-2v-2h2zm0-3h-2V8h2zm3 3h-2v-2h2zm0-3h-2V8h2z';
const SIZE_PATH = 'M9 4v3h5v12h3V7h5V4zm-6 8h3v7h3v-7h3V9H3z';
const SCALES = [80, 90, 100, 110, 125, 150];
// the rail views: value, button text, what it is
// how often sleeping accounts are checked: [value, button, hint, {every: minutes between checks of one account,
// slots: accounts awake for a check at the same time, visit: seconds a check lasts at most}]
const PACES = [
  ['auto', 'Авто', 'Подбирается по числу аккаунтов и свободной памяти'],
  ['custom', 'Свои', 'Свои значения'],
];
// «Авто»: about 15 s a check, a round of the sleeping accounts in ~4 minutes: one awake for a check per 16
// sleeping accounts, 1 to 4 (the app takes one less while the computer's memory is busy)
const autoPatrol = (asleep) => ({ every: 4, slots: Math.max(1, Math.min(4, Math.ceil(asleep / 16))), visit: 30 });
const pace = (s) => (s.patrol_pace === 'custom' ? 'custom' : 'auto');
const paceStep = (id, label, unit, v, min, max) => `<div class="pace-step"><span>${label}</span><span class="stepper"><button type="button" data-d="-1" aria-label="Меньше">−</button><input type="number" id="${id}" min="${min}" max="${max}" value="${v}"><button type="button" data-d="1" aria-label="Больше">+</button></span><i>${unit}</i></div>`;
const VIEWS = [['classic', 'Обычный', 'Плитки с именами, поиск по Ctrl+K'], ['list', 'Список', 'Широкий список с поиском и группами'], ['grid', 'Сетка', 'Аватары в два ряда, помещается вдвое больше аккаунтов']];
const VIEW_PATH = 'M3 3h8v8H3zm2 2v4h4V5zm8-2h8v8h-8zm2 2v4h4V5zM3 13h8v8H3zm2 2v4h4v-4zm8-2h8v8h-8zm2 2v4h4v-4z';
const GEAR_PATH = 'M19.14 12.94c.04-.3.06-.61.06-.94 0-.32-.02-.64-.07-.94l2.03-1.58c.18-.14.23-.41.12-.61l-1.92-3.32c-.12-.22-.37-.29-.59-.22l-2.39.96c-.5-.38-1.03-.7-1.62-.94l-.36-2.54c-.04-.24-.24-.41-.48-.41h-3.84c-.24 0-.43.17-.47.41l-.36 2.54c-.59.24-1.13.57-1.62.94l-2.39-.96c-.22-.08-.47 0-.59.22L2.74 8.87c-.12.21-.08.47.12.61l2.03 1.58c-.05.3-.09.63-.09.94s.02.64.07.94l-2.03 1.58c-.18.14-.23.41-.12.61l1.92 3.32c.12.22.37.29.59.22l2.39-.96c.5.38 1.03.7 1.62.94l.36 2.54c.05.24.24.41.48.41h3.84c.24 0 .44-.17.47-.41l.36-2.54c.59-.24 1.13-.56 1.62-.94l2.39.96c.22.08.47 0 .59-.22l1.92-3.32c.12-.22.07-.47-.12-.61l-2.01-1.58zM12 15.6c-1.98 0-3.6-1.62-3.6-3.6s1.62-3.6 3.6-3.6 3.6 1.62 3.6 3.6-1.62 3.6-3.6 3.6z';
const REPORT_PATH = 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zm-1 7V3.5L18.5 9zM8 13h8v2H8zm0 4h8v2H8zm0-8h3v2H8z';
const CHECK_PATH = 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm-1.4 14.2L6.4 12l1.4-1.4 2.8 2.8 5.6-5.6 1.4 1.4z';
const INFO_PATH = 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm1 15h-2v-6h2zm0-8h-2V7h2z';
const UPDATE_PATH = 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm-1 5h2v6.2l2.6-2.6L17 12l-5 5-5-5 1.4-1.4 2.6 2.6z';
const TAG_PATH = 'M21.4 11.6 12.4 2.6A2 2 0 0 0 11 2H4a2 2 0 0 0-2 2v7a2 2 0 0 0 .6 1.4l9 9a2 2 0 0 0 2.8 0l7-7a2 2 0 0 0 0-2.8zM6.5 8a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3z';
const SORT_PATH = 'M3 18h6v-2H3zM3 6v2h18V6zm0 7h12v-2H3z';
// «Сортировка чатов» of «Все чаты» (Settings.chat_sort), as in Hivogram and Hivo WA: the rules in the user's order,
// each on or off; chats equal by every rule keep the time order
const SORT_NAMES = {
  unread: ['Непрочитанные — выше', 'Чаты с новыми сообщениями поднимаются наверх'],
  status: ['По статусу', 'В порядке ваших статусов («Открыт», «Ждёт клиента»…), затем чаты без статуса'],
  labels: ['С метками — выше', 'Чаты, у которых есть хотя бы одна метка'],
  done: ['«Готово» — в конец', 'Закрытые диалоги уходят вниз списка'],
};
const SORT_DEFAULT = { enabled: false, rules: Object.keys(SORT_NAMES).map((id) => ({ id, on: true })) };
function chatSortCmp(cs, cl) {
  const cfg = (state.settings || {}).chat_sort;
  if (!cfg || !cfg.enabled) return () => 0;
  const statuses = (state.statuses || []).map((x) => x.id);
  const keys = {
    unread: (r) => (r.unread ? 0 : 1),
    status: (r) => { const i = statuses.indexOf(cs[r.key]); return i < 0 || cs[r.key] === 's-done' ? statuses.length : i; },
    labels: (r) => ((cl[r.key] || []).length ? 0 : 1),
    done: (r) => (cs[r.key] === 's-done' ? 1 : 0),
  };
  const on = (cfg.rules || []).filter((x) => x.on && keys[x.id]).map((x) => keys[x.id]);
  return (a, b) => { for (const k of on) { const d = k(a) - k(b); if (d) return d; } return 0; };
}
// «Пул VPN» (lib.rs pool_*): the account's exit now and when it changes, for its tooltip
const COUNTRY_RU = { de: 'Германия', nl: 'Нидерланды', us: 'США', gb: 'Великобритания', fr: 'Франция', fi: 'Финляндия', se: 'Швеция', pl: 'Польша', ru: 'Россия', ua: 'Украина', kz: 'Казахстан', tr: 'Турция', ch: 'Швейцария', es: 'Испания', it: 'Италия', ca: 'Канада', jp: 'Япония', sg: 'Сингапур' };
const countryName = (c) => (c ? COUNTRY_RU[c] || c.toUpperCase() : 'страна неизвестна');
function poolLine(a) {
  const b = a.pool_badge || {};
  if (!b.exit) return b.short === 'none_in_country' ? 'Пул VPN: свободных выходов в этой стране нет' : b.short === 'none_free' ? 'Пул VPN: все выходы заняты' : 'Пул VPN: ждёт выхода';
  const next = b.next ? `, смена ${new Date(b.next * 1000).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' })}` : '';
  return `Пул VPN: ${b.name} (${countryName(b.country)})${next}${b.waiting ? `, ждёт: ${b.waiting}` : ''}`;
}
/** «Ответы ИИ» cannot answer (lib.rs ai_problem): the reason stays in their settings until an answer goes again. */
function paintAiProblem() {
  const el = $('#s-ai-problem'); if (!el) return;
  el.textContent = state.ai_problem ? 'ИИ сейчас не отвечает: ' + state.ai_problem : '';
}
function paintPool() {
  const box = $('#s-pool-list'); if (!box) return;
  const p = state.pool || { exits: [] };
  const name = (id) => (state.accounts.find((x) => x.id === id) || {}).name || '';
  const html = p.exits.length
    ? p.exits.map((e) => `<div class="pool-row"><span class="pool-c">${esc((e.country || '?').toUpperCase())}</span><span class="pool-n"><b>${esc(e.name)}</b><small>${esc(e.kind === 'wg' ? 'WireGuard' : 'прокси')} · ${e.taken_by ? `у аккаунта «${esc(name(e.taken_by))}»` : 'свободен'}</small></span><button type="button" class="sort-mv" data-pool-rm="${esc(e.id)}" aria-label="Убрать выход ${esc(e.name)}">✕</button></div>`).join('')
    : '<div class="pool-empty">Выходов пока нет</div>';
  // drawn again only when it changed: it follows every state push while the settings are open
  if (box._html !== html) { box.innerHTML = html; box._html = html; }
}
const UP_PATH = 'M12 8l-6 6 1.4 1.4L12 10.8l4.6 4.6L18 14z', DOWN_PATH = 'M12 16l6-6-1.4-1.4L12 13.2 7.4 8.6 6 10z';
const SAVE_PATH = 'M17 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V7zm-5 16a3 3 0 1 1 0-6 3 3 0 0 1 0 6zm3-10H5V5h10z';
const icon = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;
// the stroked plus of the rail's add button, on the hero of a new account before it has a name
const PLUS_SVG = '<svg class="af-plus" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>';

// Colors and the name drive the big avatar on top, so the tile is seen before it is made.
function wireColors(root) {
  const ava = root.querySelector('#af-ava');
  root.querySelectorAll('.swatch').forEach((s) => {
    s.onclick = () => {
      root.querySelectorAll('.swatch').forEach((x) => { x.classList.remove('on'); x.setAttribute('aria-pressed', 'false'); });
      s.classList.add('on'); s.setAttribute('aria-pressed', 'true');
      if (ava) { ava.style.background = s.dataset.c; ava.style.color = inkOn(s.dataset.c); ava.classList.remove('bump'); void ava.offsetWidth; ava.classList.add('bump'); }
    };
  });
  const name = root.querySelector('#f-name');
  if (name && ava) name.addEventListener('input', () => { if (ava.classList.contains('img')) return; if (name.value.trim()) ava.textContent = initials(name.value); else ava.innerHTML = PLUS_SVG; });
}

const PROXY_HINT = 'SOCKS5 или HTTP, можно с логином и паролем: socks5://логин:пароль@хост:порт. Или файл WireGuard (.conf)';
// a WireGuard config in the proxy field (lib.rs: the account's own tunnel, as in Hivo WA and Hivo Max)
const isWg = (s) => /\[interface\]/i.test(String(s || ''));
const wgLabel = (s) => { const m = String(s).match(/^\s*Endpoint\s*=\s*(\S+)/im); return `WireGuard · ${m ? m[1] : 'свой туннель'}`; };
// a proxy for showing: without its login and password
// the proxy with its password as dots: what the field shows while it is not being edited
function hideProxyPass(p) {
  const s = String(p || '');
  if (isWg(s)) return wgLabel(s);
  const url = s.match(/^([a-z0-9]+:\/\/[^:@\/]*:)([^@]*)(@.*)$/i) || (s.includes('://') ? null : s.match(/^([^:@\/]*:)([^@]*)(@.*)$/));
  if (url) return url[1] + (url[2] ? '•'.repeat(8) : '') + url[3];
  const parts = s.replace(/^[a-z0-9]+:\/\//i, '').split(':');
  if (!s.includes('@') && parts.length === 4 && parts[3]) return s.slice(0, s.length - parts[3].length) + '•'.repeat(8);
  return s;
}
// the proxy field's real text (the field shows dots instead of the password while not focused)
function proxyText(field) {
  if (isWg(field.dataset.real) && field.value === wgLabel(field.dataset.real)) return field.dataset.real;
  return document.activeElement === field || field.dataset.real === undefined ? field.value : field.dataset.real;
}
function maskProxy(p) {
  if (isWg(p)) return wgLabel(p);
  const m = String(p || '').match(/^([a-z0-9]+:\/\/)?(.*)$/i);
  const scheme = m[1] || '', rest = m[2];
  const at = rest.lastIndexOf('@');
  if (at >= 0) return `${scheme}${rest.slice(at + 1)} (с логином)`;
  const parts = rest.split(':');
  return parts.length === 4 ? `${scheme}${parts[0]}:${parts[1]} (с логином)` : String(p);
}
// the big avatar of an account sheet: its Gem Space picture when it has one, else its initials on its colour
function heroAva(a, id) {
  const st = `background:${esc(a.color)};color:${inkOn(a.color)}`;
  return a.avatar ? `<span class="af-ava img"${id ? ` id="${id}"` : ''} style="${st}"><img src="${esc(a.avatar)}" alt="" draggable="false" data-ini="${esc(initials(a.name))}"></span>`
    : `<span class="af-ava"${id ? ` id="${id}"` : ''} style="${st}">${esc(initials(a.name))}</span>`;
}
function accountForm(a) {
  const color = a ? a.color : COLORS[state.accounts.length % COLORS.length];
  return `<div class="acc-form">
    <div class="af-hero">
      ${a ? heroAva({ ...a, color }, 'af-ava') : `<span class="af-ava" id="af-ava" style="background:${esc(color)};color:${inkOn(color)}">${PLUS_SVG}</span>`}
      <h1>${a ? esc(a.name) : 'Новый аккаунт'}</h1>
      <p>${a ? 'Название, цвет и прокси этого аккаунта' : 'Откроется веб-версия Gem Space&nbsp;— войдите так же, как в браузере.'}</p>
    </div>
    <div class="af-card">
      <label class="af-field"><span>Название</span>
        <input type="text" id="f-name" maxlength="40" value="${esc(a ? a.name : '')}" placeholder="Например, Продажи. Можно оставить пустым"></label>
      <div class="af-field"><span>Цвет</span>${colorPicker(color)}</div>
    </div>
    <details class="af-card af-more"${a && a.proxy ? ' open' : ''}>
      <summary><span class="af-ic">${icon(GLOBE)}</span><span class="af-txt"><b>Прокси</b><small>${nb('Необязательно. С ним аккаунт выходит в сеть только через этот адрес')}</small></span><span class="af-chev"></span></summary>
      <input type="text" id="f-proxy" value="${esc(a && a.proxy ? hideProxyPass(a.proxy) : '')}" data-real="${esc(a && a.proxy ? a.proxy : '')}" placeholder="socks5://логин:пароль@1.2.3.4:1080" autocomplete="off" spellcheck="false">
      <div class="hint" id="f-proxy-hint" aria-live="polite">${PROXY_HINT}</div>
      <button type="button" class="btn small" id="f-wg">Загрузить WireGuard (.conf)</button>
    </details>
    ${a ? `<label class="af-card af-toggle"><span class="af-ic">${icon(MOON_PATH)}</span><span class="af-txt"><b>Не усыплять</b><small>Аккаунт всегда загружен и присылает уведомления</small></span>
      <input type="checkbox" id="f-pin" ${a.pinned ? 'checked' : ''}><span class="switch"></span></label>` : ''}
    <div class="err"></div>
    <button class="btn primary big wide" id="f-ok">${a ? 'Сохранить' : 'Добавить и войти'}</button>
    <button class="btn ghost wide" id="f-cancel">Отмена</button>
  </div>`;
}

// Enter in a text field of the account form presses its main button
function submitOnEnter(root) {
  root.querySelectorAll('input[type=text]').forEach((el) => {
    el.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !$('#f-ok').disabled) { e.preventDefault(); $('#f-ok').click(); } });
  });
}

// typing in the proxy field takes back its error, its check result and «…всё равно» on the button
function wireProxy(root) {
  const proxy = root.querySelector('#f-proxy');
  const hint = root.querySelector('#f-proxy-hint');
  // the password is shown only while the field is being edited
  if (proxy) {
    // a WireGuard config stays whole behind its label (the field is one line); typing over it replaces it
    proxy.addEventListener('focus', () => { if (isWg(proxy.dataset.real)) { proxy.select(); return; } proxy.value = proxyText(proxy); delete proxy.dataset.real; });
    proxy.addEventListener('blur', () => { if (isWg(proxyText(proxy))) return; proxy.dataset.real = proxy.value; proxy.value = hideProxyPass(proxy.value); });
  }
  const wgBtn = root.querySelector('#f-wg');
  if (proxy && wgBtn) wgBtn.addEventListener('click', () => {
    const pick = document.createElement('input');
    pick.type = 'file'; pick.accept = '.conf,text/plain';
    pick.onchange = async () => {
      const f = pick.files && pick.files[0]; if (!f) return;
      const text = (await f.text()).slice(0, 20000);
      if (!isWg(text)) { if (hint) { hint.textContent = 'В файле нет раздела [Interface]: это не настройки WireGuard'; hint.classList.add('bad'); } return; }
      proxy.dataset.real = text; proxy.value = wgLabel(text);
      proxy.dispatchEvent(new Event('input'));
      if (hint) hint.textContent = 'Аккаунт выйдет в сеть через свой туннель WireGuard внутри Hivo Space';
    };
    pick.click();
  });
  if (proxy) proxy.addEventListener('input', () => {
    proxy.removeAttribute('aria-invalid');
    if (hint) { hint.textContent = PROXY_HINT; hint.classList.remove('bad', 'good'); }
    const ok = root.querySelector('#f-ok');
    if (ok && ok.dataset.label) { ok.textContent = ok.dataset.label; delete ok.dataset.label; }
  });
}

// A new or changed proxy is tried before it is saved (a connection through it to Gem Space). If it does not
// work, the reason is shown under the field and the button turns into «…всё равно»: a second press saves it.
// The field is read-only while it is tried (the result must be about the address that is saved), and a sheet
// closed in the meantime (Отмена, Esc) saves nothing.
async function proxyChecked(v, before) {
  const btn = $('#f-ok');
  const field = $('#f-proxy');
  if (!v.proxy || v.proxy === (before || null) || btn.dataset.label) return true;
  const label = btn.textContent;
  btn.textContent = 'Проверяю прокси…';
  if (field) field.readOnly = true;
  try {
    const ms = await invoke('check_proxy', { proxy: v.proxy });
    if (!btn.isConnected) return false;
    const hint = $('#f-proxy-hint');
    if (hint) { hint.textContent = `Прокси работает, ответ за ${ms} мс`; hint.classList.remove('bad'); hint.classList.add('good'); }
    btn.textContent = label;
    return true;
  } catch (e) {
    if (!btn.isConnected) return false;
    const msg = typeof e === 'string' ? e : (e && e.message) || String(e);
    btn.textContent = label;
    // a malformed address cannot be saved anyway; a proxy that does not answer now may work later
    if (!/^(Не понял|Укажите|Прокси должен)/.test(msg)) {
      btn.dataset.label = label;
      btn.textContent = before === undefined ? 'Добавить всё равно' : 'Сохранить всё равно';
    }
    alertErr(msg);
    return false;
  } finally {
    if (field) field.readOnly = false;
  }
}

function formValues() {
  const on = document.querySelector('.swatch.on');
  return {
    name: $('#f-name').value,
    color: on ? on.dataset.c : COLORS[0],
    proxy: proxyText($('#f-proxy')).trim() || null,
    pinned: $('#f-pin') ? $('#f-pin').checked : false,
  };
}

// the control that opened the sheet gets the focus back when it closes (a sheet opened from a sheet keeps the first one)
let overlayOpener = null;
const FIELD_SEL = 'input:not([type=checkbox]):not([type=radio]):not([type=number]):not(:disabled), textarea:not(:disabled)';
// a question asked once more is the family's small dialog (as in Hivo WA, Hivo Max and Hivogram), not a whole sheet
const HV_DIALOG_KINDS = new Set(['confirm', 'remove']);
const hvDialogHtml = (title, text, ok) => `<div class="hv-dialog" role="alertdialog" aria-labelledby="hv-dlg-t">
  <h3 id="hv-dlg-t">${esc(title)}</h3>${text ? `<p>${esc(text)}</p>` : ''}<div class="err"></div>
  <div class="hv-dialog-btns"><button class="btn ghost" id="f-cancel">Отмена</button><button class="btn danger-fill" id="f-ok">${esc(ok)}</button></div></div>`;
// a click on the dimmed backdrop around the dialog is «Отмена»
$('#overlay').addEventListener('click', (e) => { if (HV_DIALOG_KINDS.has(overlayKind) && !e.target.closest('.hv-dialog')) closeOverlay(); });

async function openOverlay(kind, a) {
  // the settings save 400 ms after a change: another sheet opened sooner must not lose it
  if (overlayKind === 'settings' && kind !== 'settings' && saveOnDismiss && $('#s-notif') && (await saveOnDismiss()) !== true) return;
  if ($('#set-nav')) $('#set-nav').hidden = true; // the settings' section list belongs to the settings sheet only
  if ($('#overlay').hidden) {
    const f = document.activeElement;
    overlayOpener = f && f !== document.body && !$('#overlay').contains(f) ? f : null;
  }
  // the sheet counts as open only once Rust has made room for it: a failed call leaves nothing half open
  overlayOpening = kind;
  try { await invoke('set_overlay', { open: true }); } catch (e) {
    if (overlayOpening === kind) overlayOpening = null;
    if (!overlayKind && !$('#overlay').hidden) { $('#overlay').hidden = true; $('#rail').inert = qsOpen; $('#panel').inert = qsOpen; }
    console.error(e);
    return;
  }
  if (overlayOpening !== kind) return; // another sheet was asked for meanwhile
  overlayOpening = null;
  overlayKind = kind;
  saveOnDismiss = null;
  $('#overlay').hidden = false;
  // the rail and the panel stay visible under the sheet but leave the Tab order
  // the settings open beside the rail, as in Hivo WA, Hivo Max and Hivogram: the rail stays usable and a click there closes them
  const setMode = kind === 'settings';
  // Рассылка too opens beside the rail, like a section of it: its pill shows there and the next section is one click away
  const beside = setMode || kind === 'broadcast';
  $('#rail').inert = !beside; $('#panel').inert = true;
  $('#overlay').classList.toggle('settings-mode', setMode);
  $('#overlay').style.setProperty('--ov-left', beside ? $('#rail').getBoundingClientRect().width + 'px' : '0px');
  $('#gear').classList.toggle('active', setMode && !autoFromRail);
  $('#autoreply').classList.toggle('active', setMode && autoFromRail);
  $('#bcast').classList.toggle('active', kind === 'broadcast');
  // Рассылка comes in like «Все чаты» (motion.css «slide»); the settings beside the rail keep their side slide
  $('#overlay').classList.toggle('section-mode', kind === 'broadcast');
  moveIndicator();
  $('#ov-title').classList.toggle('hv-titled', setMode);
  $('#overlay').classList.toggle('welcome-mode', kind === 'welcome');
  const dlg = HV_DIALOG_KINDS.has(kind);
  $('#overlay').classList.toggle('form-mode', kind !== 'welcome' && !dlg);
  $('#overlay').classList.toggle('dialog-mode', dlg);
  const body = $('#ov-body');
  $('#overlay').scrollTop = 0; // where the sheet before it was scrolled to says nothing about this one
  if (setMode) body.innerHTML = ''; // its answers take a moment: the sheet before it must not show meanwhile
  $('#ov-close').hidden = kind === 'welcome' || dlg;
  if (kind === 'welcome') {
    $('#ov-title').textContent = '';
    const f = (icon, title, text) => `<div class="feature"><span class="f-ic"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${icon}"/></svg></span><b>${title}</b><span>${nb(text)}</span></div>`;
    body.innerHTML = `<div class="welcome">
      <div class="w-logo"><img src="logo.png" alt=""></div>
      <h1>Hivo Space</h1>
      <p class="w-sub">Все ваши аккаунты Gem Space в одном окне</p>
      <div class="features">
        ${f('M12 1 3 5v6c0 5.5 3.8 10.7 9 12 5.2-1.3 9-6.5 9-12V5zm0 6a3 3 0 1 1 0 6 3 3 0 0 1 0-6zm0 14c-2.5-.8-4.6-2.7-5.6-5.1C7.8 14.6 10 14 12 14s4.2.6 5.6 1.9c-1 2.4-3.1 4.3-5.6 5.1z', 'Отдельный вход', 'У каждого аккаунта свои данные, как в разных браузерах')}
        ${f('M21 6h-2v9H6v2c0 .55.45 1 1 1h11l4 4V7c0-.55-.45-1-1-1zm-4 6V3c0-.55-.45-1-1-1H3c-.55 0-1 .45-1 1v14l4-4h10c.55 0 1-.45 1-1z', 'Все чаты', 'Чаты всех аккаунтов в одном списке, со статусами и заметками')}
        ${f('M12 22a2 2 0 0 0 2-2h-4a2 2 0 0 0 2 2zm6-6V11c0-3.1-1.6-5.6-4.5-6.3V4a1.5 1.5 0 0 0-3 0v.7C7.6 5.4 6 7.9 6 11v5l-2 2v1h16v-1z', 'Уведомления', 'С именем аккаунта, даже когда окно свёрнуто')}
        ${f('M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm6.9 6h-3a15.7 15.7 0 0 0-1.4-3.6A8 8 0 0 1 18.9 8zM12 4c.8 1.2 1.5 2.5 1.9 4h-3.8c.4-1.5 1.1-2.8 1.9-4zM4.3 14a8.2 8.2 0 0 1 0-4h3.4a16.5 16.5 0 0 0 0 4zm.8 2h3a15.7 15.7 0 0 0 1.4 3.6A8 8 0 0 1 5.1 16zm3-8h-3a8 8 0 0 1 4.4-3.6C8 5.6 7.6 6.8 8.1 8zM12 20c-.8-1.2-1.5-2.5-1.9-4h3.8c-.4 1.5-1.1 2.8-1.9 4zm2.3-6H9.7a14.7 14.7 0 0 1 0-4h4.6a14.7 14.7 0 0 1 0 4zm.3 5.6c.6-1.1 1.1-2.3 1.4-3.6h3a8 8 0 0 1-4.4 3.6zm1.7-5.6a16.5 16.5 0 0 0 0-4h3.4a8.2 8.2 0 0 1 0 4z', 'Свой прокси', 'SOCKS5 или HTTP отдельно для каждого аккаунта')}
      </div>
      <button class="btn primary big" id="w-add">Добавить первый аккаунт</button>
      <button class="btn ghost" id="w-restore">Восстановить из резервной копии</button>
      <div class="err" role="alert"></div>
      <p class="w-note">Откроется обычная веб-версия Gem Space, вход такой&nbsp;же, как в&nbsp;браузере.<br>Hivo Space ничего не отправляет на свои серверы.</p>
    </div>`;
    $('#w-add').onclick = () => openOverlay('add');
    $('#w-restore').onclick = async () => {
      try {
        const res = await invoke('backup_import');
        if (!res) return;
        apply(await invoke('get_state'));
        if (state.accounts.length) { await closeOverlay(); if (!state.active) invoke('switch_account', { id: state.accounts[0].id }).catch(alertErr); }
      } catch (e) { alertErr(e); }
    };
  } else if (kind === 'broadcast') {
    bcForm(body);
  } else if (CRM_KINDS.has(kind)) {
    crmOverlay(kind, body, a); // binds its own buttons, Отмена included
    focusSheet();
    return;
  } else if (kind === 'label') {
    const l = a && a.label;
    const color = l ? l.color : COLORS[(state.labels || []).length % COLORS.length];
    $('#ov-title').textContent = '';
    body.innerHTML = `<div class="acc-form">
      <div class="af-hero"><span class="af-ava tag-ava" id="af-ava" style="background:${esc(color)};color:${inkOn(color)}">${icon(TAG_PATH)}</span>
        <h1>${l ? 'Метка' : 'Новая метка'}</h1><p>Метки видны только вам. По ним можно отфильтровать список «Все чаты».</p></div>
      <div class="af-card">
        <label class="af-field"><span>Название</span><input type="text" id="f-name" maxlength="30" value="${esc(l ? l.name : '')}" placeholder="Например, Опт или Постоянные"></label>
        <div class="af-field"><span>Цвет</span>${colorPicker(color)}</div>
      </div>
      <div class="err"></div>
      <button class="btn primary big wide" id="f-ok">${l ? 'Сохранить' : 'Создать'}</button>
      <button class="btn ghost wide" id="f-cancel">Отмена</button></div>`;
    body.querySelectorAll('.swatch').forEach((sw) => {
      sw.onclick = () => {
        body.querySelectorAll('.swatch').forEach((x) => { x.classList.remove('on'); x.setAttribute('aria-pressed', 'false'); });
        sw.classList.add('on'); sw.setAttribute('aria-pressed', 'true'); $('#af-ava').style.background = sw.dataset.c; $('#af-ava').style.color = inkOn(sw.dataset.c);
      };
    });
    $('#f-name').focus();
    let busy = false; // Enter pressed twice, or Enter and a click, must not create the label twice
    const ok = async () => {
      if (busy) return;
      const name = $('#f-name').value.trim();
      if (!name) { $('#f-name').focus(); return; }
      const c = ($('.swatch.on') || {}).dataset?.c || COLORS[0];
      let labels = (state.labels || []).slice();
      let map = { ...(state.chat_labels || {}) };
      if (l) labels = labels.map((x) => (x.id === l.id ? { ...x, name, color: c } : x));
      else {
        if (labels.length >= 30) { body.querySelector('.err').textContent = 'Меток не больше 30'; return; }
        const id = 'l' + Date.now().toString(36);
        labels.push({ id, name, color: c });
        if (a && a.key) map[a.key] = (map[a.key] || []).concat(id);
      }
      busy = true;
      try { await saveLabels(labels, map); } finally { busy = false; }
      closeOverlay();
    };
    $('#f-ok').onclick = ok;
    $('#f-name').onkeydown = (e) => { if (e.key === 'Enter') ok(); };
  } else if (kind === 'confirm') {
    // a deletion asked once more: { icon, title, text, act }
    $('#ov-title').textContent = '';
    body.innerHTML = hvDialogHtml(a.title, a.text, a.ok || 'Удалить');
    if (a.safe) $('#f-ok').className = 'btn primary'; // nothing is lost by it
    $('#f-ok').onclick = async () => {
      $('#f-ok').disabled = true;
      try { await a.act(); } catch (e) {
        // the reason stays in the sheet (a chat Gem Space did not let go of, a busy account...)
        const msg = String(typeof e === 'string' ? e : (e && e.message) || e).trim();
        body.querySelector('.err').textContent = /[.!?…]$/.test(msg) ? msg : msg + '.';
        $('#f-ok').disabled = false;
        return;
      }
      closeOverlay();
    };
  } else if (kind === 'add') {
    $('#ov-title').textContent = '';
    body.innerHTML = accountForm(null);
    wireColors(body);
    wireProxy(body);
    $('#f-name').focus();
    $('#f-ok').onclick = async () => {
      const v = formValues();
      const btn = $('#f-ok');
      btn.disabled = true;
      if (!(await proxyChecked(v))) { btn.disabled = false; return; }
      try { await invoke('add_account', { name: v.name, color: v.color, proxy: v.proxy }); closeOverlay(false); }
      catch (e) { btn.disabled = false; alertErr(e); }
    };
    submitOnEnter(body);
  } else if (kind === 'edit') {
    $('#ov-title').textContent = '';
    body.innerHTML = accountForm(a);
    wireColors(body);
    wireProxy(body);
    $('#f-ok').onclick = async () => {
      const v = formValues();
      const btn = $('#f-ok');
      btn.disabled = true;
      if (!(await proxyChecked(v, a.proxy))) { btn.disabled = false; return; }
      if (!btn.isConnected) return;
      try {
        const restart = await invoke('update_account', { id: a.id, ...v });
        if (restart) {
          // already saved: a neutral note, the fields locked and no «Отмена» that looks like an undo
          const form = body.querySelector('.acc-form');
          form.querySelectorAll('input, .swatch').forEach((x) => { x.disabled = true; });
          form.querySelectorAll('.af-more summary').forEach((x) => { x.inert = true; });
          const err = body.querySelector('.err');
          err.textContent = '';
          err.insertAdjacentHTML('beforebegin', `<div class="af-card af-note" role="status"><span class="af-ic">${icon(INFO_PATH)}</span>
            <span>Сохранено. ${RESTART_TEXT}.</span><button type="button" class="btn small" id="f-restart">Перезапустить сейчас</button></div>`);
          $('#f-restart').onclick = () => { $('#f-restart').disabled = true; invoke('restart_app').catch((e) => { $('#f-restart').disabled = false; alertErr(e); }); };
          $('#f-cancel').hidden = true;
          $('#f-ok').textContent = 'Готово';
          $('#f-ok').onclick = () => closeOverlay();
          $('#f-ok').disabled = false;
          $('#f-ok').focus();
          return;
        }
        closeOverlay();
      } catch (e) { btn.disabled = false; alertErr(e); }
    };
    submitOnEnter(body);
  } else if (kind === 'remove') {
    $('#ov-title').textContent = '';
    body.innerHTML = hvDialogHtml(`Удалить аккаунт «${String(a.name).replace(/«/g, '„').replace(/»/g, '“')}»?`,
      'Аккаунт исчезнет из Hivo Space, а его данные на этом компьютере будут стёрты. Сам аккаунт Gem Space останется, войти в него можно снова.', 'Удалить');
    $('#f-ok').onclick = async () => {
      const btn = $('#f-ok');
      btn.disabled = true; // a double click must not ask to remove twice
      try { await invoke('remove_account', { id: a.id }); closeOverlay(); } catch (e) { btn.disabled = false; alertErr(e); }
    };
  } else if (kind === 'update') {
    const u = state.update;
    $('#ov-title').textContent = '';
    // release notes that only repeat the name and the version say nothing
    const notes = u && u.notes && !/^\s*(gemspace|hovi space)\s+v?[\d.]+\s*$/i.test(u.notes) ? u.notes : '';
    body.innerHTML = u ? `<div class="acc-form">
      <div class="af-hero"><span class="af-ava set-ava">${icon(UPDATE_PATH)}</span>
        <h1>Доступна версия ${esc(u.version)}</h1><p>Сейчас у вас ${esc(state.version || '')}. Hivo Space скачает и установит обновление, затем перезапустится. Аккаунты и входы сохранятся.</p></div>
      ${notes ? `<div class="af-card notes">${esc(notes)}</div>` : ''}
      <div class="progress" hidden><span></span></div>
      <div class="err"></div>
      <button class="btn primary big wide" id="f-ok">Обновить сейчас</button>
      <button class="btn ghost wide" id="f-cancel">Позже</button></div>`
      : `<div class="acc-form"><div class="af-hero"><span class="af-ava set-ava ok">${icon(CHECK_PATH)}</span>
        <h1>Обновлений нет</h1><p>У вас последняя версия Hivo Space ${esc(state.version || '')}.</p></div>
        <button class="btn primary big wide" id="f-cancel">Понятно</button></div>`;
    if (u) {
      $('#f-ok').onclick = async () => {
        $('#f-ok').disabled = true; $('#f-cancel').disabled = true;
        $('#f-ok').textContent = 'Скачивается…';
        $('.progress').hidden = false;
        try { await invoke('install_update'); } catch (e) {
          $('#f-ok').disabled = false; $('#f-cancel').disabled = false; $('#f-ok').textContent = 'Повторить';
          alertErr(e);
        }
      };
    }
  } else if (kind === 'settings') {
    const s = state.settings;
    // «Автоответ в нерабочее время» (night.rs): its own settings, saved with the sheet
    const nv = await invoke('night_get').catch(() => null);
    const nc = (nv && nv.config) || { enabled: false, from: '19:00', to: '09:00', zone: 'kyiv', away_min: 10, text: '', accounts: [], texts: {} };
    const nAccounts = new Set(nc.accounts || []);
    // «Ответы ИИ» in «Автоответы» (aireply.rs): the key never comes back to the page, only whether one is saved
    const av = await invoke('ai_get').catch(() => null);
    const ac = (av && av.config) || { enabled: false, provider: 'gemini', base_url: '', model: '', persona: '', knowledge: '', handoff_text: '', pause_s: 5, daily_limit: 100, away_min: 2, accounts: [] };
    const aProviders = (av && av.providers) || [];
    const aAccounts = new Set(ac.accounts || []);
    // «Автоповтор» of broadcast messages (repeat.rs)
    const rv = await invoke('repeat_get').catch(() => null);
    const rc = (rv && rv.config) || { enabled: false, after_h: 24, what: 'same', text: 'Здравствуйте! Напомню о своём сообщении выше 🙂', night: true, daily_limit: 30, accounts: [], enabled_at: 0 };
    const rAccounts = new Set(rc.accounts || []);
    const rWaiting = Object.values((rv && rv.waiting) || {}).reduce((a, b) => a + b, 0);
    // closed, or another sheet opened, while those three answers were on their way: nothing is drawn over it
    if (overlayKind !== 'settings') return;
    $('#ov-title').textContent = '';
    const row = (ic, id, on, title, text) => `<label class="set-row"><span class="af-ic">${icon(ic)}</span><span class="af-txt"><b>${title}</b>${text ? `<small>${nb(text)}</small>` : ''}</span>
      <input type="checkbox" id="${id}" ${on ? 'checked' : ''}><span class="switch"></span></label>`;
    // a button of «Кнопки на полосе»: its switch, and «Открыть» while it is hidden (`for`: a click on the row is
    // the switch's, not that of the first button in the label)
    const railRow = (ic, k, title, text, open) => `<label class="set-row rail-row" for="s-${k}"><span class="af-ic">${icon(ic)}</span><span class="af-txt"><b>${title}</b><small>${nb(text)}</small></span>
      <button type="button" class="link-btn rail-open" data-open="${open}"${s[k] !== false ? ' hidden' : ''}>Открыть</button><input type="checkbox" id="s-${k}" data-rail="${k}" ${s[k] !== false ? 'checked' : ''}><span class="switch"></span></label>`;
    const key = (k, text) => `<div class="key-row"><span class="keys">${k.map((x) => `<kbd>${x}</kbd>`).join('<i>+</i>')}</span><span>${text}</span></div>`;
    body.innerHTML = `<div class="acc-form settings-form">
      <div class="af-hero">
        <span class="af-ava set-ava">${icon(GEAR_PATH)}</span>
        <h1>Настройки</h1>
        <p>Внутри обычная веб-версия Gem Space, Hivo Space её не изменяет. Список чатов, метки и заметки хранятся только на этом компьютере и никуда не отправляются.</p>
      </div>
      <div class="set-label">Общие</div>
      <div class="af-card set-card">
        ${row(BELL_PATH, 's-notif', s.notifications, 'Уведомления', 'О новых сообщениях во всех аккаунтах')}
        ${row(CLOCK_PATH, 's-quiet', s.quiet, 'Тихие часы', 'В это время нет уведомлений о новых сообщениях. Счётчики и «Входящие» работают, напоминания приходят')}
        <div class="night-box quiet-box${s.quiet ? ' open' : ''}" id="s-quiet-box"><div class="night-times">
          <label>С <input type="time" id="s-quiet-from" value="${esc(s.quiet_from || '22:00')}"></label><label>до <input type="time" id="s-quiet-to" value="${esc(s.quiet_to || '08:00')}"></label></div></div>
        ${row(TEXT_PATH, 's-preview', s.notify_preview, 'Текст сообщения', 'Показывать в уведомлении, а не только имя')}
        ${row(CHATS_PATH, 's-personal', state.accounts.length > 0 && state.accounts.every((x) => x.personal_only), 'Только личные сообщения', personalHint())}
        ${row(TRAY_PATH, 's-tray', s.close_to_tray, 'Сворачивать в трей', 'Кнопка закрытия сворачивает окно в трей, уведомления продолжают приходить')}
        ${row(POWER_PATH, 's-auto', s.autostart, 'Запускать вместе с Windows', 'Hivo Space откроется после входа в систему')}
        <div class="set-row set-col"><div class="set-head"><span class="af-ic">${icon(SIZE_PATH)}</span><span class="af-txt"><b>Размер интерфейса</b><small>Панель аккаунтов и страницы Gem Space</small></span></div>
          <div class="seg" id="s-scale" role="radiogroup" aria-label="Размер интерфейса">${SCALES.map((v) => `<button type="button" role="radio" data-v="${v}" class="${v === (s.ui_scale || 100) ? 'on' : ''}">${v}%</button>`).join('')}<span class="seg-pill"></span></div></div>
        <div class="set-row set-col"><div class="set-head"><span class="af-ic">${icon(VIEW_PATH)}</span><span class="af-txt"><b>Вид панели аккаунтов</b><small id="s-view-hint">${esc(VIEWS.find(([v]) => v === railView())[2])}</small></span></div>
          <div class="seg" id="s-view" role="radiogroup" aria-label="Вид панели аккаунтов">${VIEWS.map(([v, t]) => `<button type="button" role="radio" data-v="${v}" class="${v === railView() ? 'on' : ''}">${t}</button>`).join('')}<span class="seg-pill"></span></div></div>
      </div>
      ${groupsCard()}
      ${lockCard()}
      <div class="set-label" id="set-rail">Кнопки на полосе</div>
      <div class="af-card set-card">
        <p class="set-note">Что показывать сверху панели аккаунтов. Скрытое открывается здесь, кнопкой «Открыть». Скрыть можно и правым кликом по кнопке.</p>
        ${railRow(BELL_PATH, 'rail_inbox', 'Входящие', 'Новые сообщения всех аккаунтов', 'inbox')}
        ${railRow(CHATS_PATH, 'rail_feed', 'Все чаты', 'Чаты всех аккаунтов одним списком', 'feed')}
        ${railRow(MEGA_PATH, 'rail_bcast', 'Рассылка', 'Одно сообщение в выбранные чаты', 'bcast')}
        ${railRow(ROBOT_PATH, 'rail_autoreply', 'Автоответы', 'В нерабочее время и ответы ИИ', 'autoreply')}
        ${row(FIND_PATH, 's-find', s.find_on_rail === true, 'Поиск', 'Без кнопки поиск аккаунтов открывается по Ctrl+K')}
      </div>
      <div class="set-label">Спящий режим</div>
      <div class="af-card set-card">
        ${row(MOON_PATH, 's-sleep', s.sleep_enabled, 'Спящий режим', 'Давно не открытые аккаунты выгружаются из памяти')}
        <div class="set-row" id="s-max-row"><span class="af-ic">${icon(LAYERS_PATH)}</span><span class="af-txt"><b>Загружено одновременно</b><small>Не&nbsp;считая открытого аккаунта и&nbsp;аккаунтов «Не&nbsp;усыплять»</small></span>
          <span class="stepper"><button type="button" data-d="-1" aria-label="Меньше">−</button><input type="number" id="s-max" min="1" max="60" value="${s.max_awake}"><button type="button" data-d="1" aria-label="Больше">+</button></span></div>
        ${row(EYE_PATH, 's-patrol', s.patrol, 'Проверять спящие', 'Ненадолго будит спящие аккаунты по очереди, чтобы обновить счётчики и показать новые сообщения')}
        <div class="set-row set-col" id="s-pace-row"><div class="set-head"><span class="af-ic">${icon(CLOCK_PATH)}</span><span class="af-txt"><b>Как часто проверять</b><small id="s-pace-hint"></small></span></div>
          <div class="seg" id="s-pace" role="radiogroup" aria-label="Как часто проверять">${PACES.map(([v, t]) => `<button type="button" role="radio" data-v="${v}" class="${v === pace(s) ? 'on' : ''}">${t}</button>`).join('')}<span class="seg-pill"></span></div>
          <div class="pace-custom" id="s-pace-custom">
            ${paceStep('s-pace-every', 'Проверять аккаунт раз в', 'мин', s.patrol_every || 4, 1, 60)}
            ${paceStep('s-pace-slots', 'Будить одновременно', 'акк.', s.patrol_slots || 2, 1, 8)}
            ${paceStep('s-pace-visit', 'Держать проснувшимся до', 'сек', s.patrol_visit || 30, 10, 120)}
          </div>
          <div class="pace-sum" id="s-pace-sum"></div>
        </div>
      </div>
      <div class="set-label">Шаблоны</div>
      <div class="af-card set-card">
        <div class="set-row"><span class="af-ic">${icon(BOLT_PATH)}</span><span class="af-txt"><b>Готовые тексты</b><small>Для ответов и рассылки</small></span>
          <button class="btn small" id="s-tpl">Открыть</button></div>
      </div>
      <div class="set-label">Сортировка чатов</div>
      <div class="af-card set-card">
        ${row(SORT_PATH, 's-sort', !!(s.chat_sort || {}).enabled, 'Сортировать «Все чаты» по правилам', 'Выключено: сверху чаты с самыми новыми сообщениями')}
        <div class="sort-rules" id="s-sort-rules" role="list" aria-label="Правила сортировки"></div>
      </div>
      <div class="set-label" id="set-auto">Автоответы</div>
      <div class="af-card set-card">
        ${row(CLOCK_PATH, 's-night', nc.enabled, 'Автоответ в нерабочее время', 'Ночью на личное сообщение один раз уходит ваш готовый текст, если вас нет у компьютера.')}
        <div class="night-box" id="s-night-box">
          <div class="night-times"><label>С <input type="time" id="s-night-from" value="${esc(nc.from)}"></label><label>до <input type="time" id="s-night-to" value="${esc(nc.to)}"></label>
            <div class="seg" id="s-night-zone" role="radiogroup" aria-label="Часовой пояс">${[['kyiv', 'Киев'], ['moscow', 'Москва']].map(([v, t]) => `<button type="button" role="radio" data-v="${v}" class="${v === nc.zone ? 'on' : ''}">${t}</button>`).join('')}<span class="seg-pill"></span></div></div>
          <div class="night-sub">Если вас нет у компьютера</div>
          <div class="seg" id="s-night-away" role="radiogroup" aria-label="Если вас нет у компьютера">${((nv && nv.away) || [0, 5, 10, 15, 30, 60]).map((v) => `<button type="button" role="radio" data-v="${v}" class="${v === nc.away_min ? 'on' : ''}">${v ? v + '\u00a0мин' : 'Всегда'}</button>`).join('')}<span class="seg-pill"></span></div>
          <div class="night-sub">Текст ответа <small>{с} и {до} заменятся на время</small></div>
          <textarea id="s-night-text" maxlength="1000" rows="3">${esc(nc.text || '')}</textarea>
          <div class="night-sub">В каких аккаунтах</div>
          <div class="chips" id="s-night-acc">${state.accounts.map((x) => `<button type="button" class="chip${nAccounts.has(x.id) ? ' on' : ''}" data-id="${esc(x.id)}" aria-pressed="${nAccounts.has(x.id)}"><i style="background:${esc(x.color)}"></i>${esc(x.name)}</button>`).join('') || '<small>Сначала добавьте аккаунт</small>'}</div>
          <div class="pace-sum" id="s-night-sum"></div>
        </div>
        ${row(TEXT_PATH, 's-ai', ac.enabled, 'Ответы ИИ', 'ИИ отвечает на личные сообщения по вашей базе знаний, а сложные вопросы передаёт вам.')}
        <div class="night-box" id="s-ai-box">
          <div class="night-sub">Сервис ИИ</div>
          <select id="s-ai-provider" aria-label="Сервис ИИ">${aProviders.map((x) => `<option value="${esc(x.id)}"${x.id === ac.provider ? ' selected' : ''}>${esc(x.title)}</option>`).join('')}</select>
          <input type="text" id="s-ai-base" placeholder="Адрес сервера, например http://localhost:11434/v1" value="${esc(ac.base_url || '')}" spellcheck="false">
          <input type="password" id="s-ai-key" placeholder="${av && av.has_key ? 'Ключ сохранён. Вставьте новый, чтобы заменить' : 'Ключ API'}" autocomplete="off" spellcheck="false">
          <small class="ai-hint" id="s-ai-hint"></small>
          <div class="night-sub">Модель</div>
          <div class="ai-model"><input type="text" id="s-ai-model" list="s-ai-models" value="${esc(ac.model || '')}" spellcheck="false"><datalist id="s-ai-models"></datalist><button type="button" class="btn small" id="s-ai-check">Проверить ключ</button></div>
          <small class="ai-hint" id="s-ai-res"></small>
          <small class="ai-hint bad" id="s-ai-problem" role="status"></small>
          <div class="night-sub">Кто отвечает и как</div>
          <textarea id="s-ai-persona" rows="3" maxlength="8000" placeholder="Например: вы — менеджер магазина «Цветы у дома», отвечаете вежливо и коротко">${esc(ac.persona || '')}</textarea>
          <div class="night-sub">База знаний <small>цены, часы работы, адреса, частые вопросы</small></div>
          <textarea id="s-ai-knowledge" rows="5" maxlength="60000">${esc(ac.knowledge || '')}</textarea>
          <div class="night-sub">Когда передаёт вам чат, пишет</div>
          <textarea id="s-ai-handoff" rows="2" maxlength="500">${esc(ac.handoff_text || '')}</textarea>
          <div class="night-sub">Если вас нет у компьютера</div>
          <div class="seg" id="s-ai-away" role="radiogroup" aria-label="Если вас нет у компьютера">${((av && av.away) || [0, 2, 5, 10, 30]).map((v) => `<button type="button" role="radio" data-v="${v}" class="${v === ac.away_min ? 'on' : ''}">${v ? v + '\u00a0мин' : 'Всегда'}</button>`).join('')}<span class="seg-pill"></span></div>
          <div class="night-sub">В каких аккаунтах</div>
          <div class="chips" id="s-ai-acc">${state.accounts.map((x) => `<button type="button" class="chip${aAccounts.has(x.id) ? ' on' : ''}" data-id="${esc(x.id)}" aria-pressed="${aAccounts.has(x.id)}"><i style="background:${esc(x.color)}"></i>${esc(x.name)}</button>`).join('') || '<small>Сначала добавьте аккаунт</small>'}</div>
          <div class="pace-sum ai-sum">ИИ видит то, что было в уведомлениях этого чата, и свои ответы. Не больше ${esc(String(ac.daily_limit || 100))} ответов в день с аккаунта, только в личных чатах, только пока Hivo Space запущен. Переданный вам чат ИИ не трогает 12 часов.</div>
        </div>
      </div>
      <div class="set-label">Автоповтор</div>
      <div class="af-card set-card">
        ${row(REPEAT_PATH, 's-rp', rc.enabled, 'Автоповтор', 'Если на сообщение рассылки не ответили, через заданное время оно уходит в чат ещё раз. Один раз на чат.')}
        <div class="night-box" id="s-rp-box">
          <div class="night-sub">Повторить, если не ответили за</div>
          <div class="seg" id="s-rp-after" role="radiogroup" aria-label="Повторить через">${((rv && rv.after) || [12, 24, 36, 48, 72]).map((v) => `<button type="button" role="radio" data-v="${v}" class="${v === rc.after_h ? 'on' : ''}">${v}\u00a0ч</button>`).join('')}<span class="seg-pill"></span></div>
          <div class="night-sub">Что отправить</div>
          <div class="seg" id="s-rp-what" role="radiogroup" aria-label="Что отправить">${[['same', 'То же сообщение'], ['own', 'Напоминание']].map(([v, t]) => `<button type="button" role="radio" data-v="${v}" class="${v === rc.what ? 'on' : ''}">${t}</button>`).join('')}<span class="seg-pill"></span></div>
          <textarea id="s-rp-text" rows="2" maxlength="1000">${esc(rc.text || '')}</textarea>
          <label class="rp-night"><input type="checkbox" id="s-rp-night" ${rc.night ? 'checked' : ''}> Не отправлять ночью (21:00–9:00), дождаться утра</label>
          <div class="night-sub">В каких аккаунтах</div>
          <div class="chips" id="s-rp-acc">${state.accounts.map((x) => `<button type="button" class="chip${rAccounts.has(x.id) ? ' on' : ''}" data-id="${esc(x.id)}" aria-pressed="${rAccounts.has(x.id)}"><i style="background:${esc(x.color)}"></i>${esc(x.name)}</button>`).join('') || '<small>Сначала добавьте аккаунт</small>'}</div>
          <div class="pace-sum">Повторяется только то, что ушло рассылкой из Hivo Space после включения. Ответ клиента виден по уведомлению или по списку чатов. ${rWaiting ? `Сейчас ждут повтора: <b>${rWaiting}</b>.` : 'Сейчас ничего не ждёт повтора.'} Не больше ${esc(String(rc.daily_limit || 30))} повторов в день с аккаунта.</div>
        </div>
      </div>
      <div class="set-label">Пул VPN</div>
      <div class="af-card set-card" id="s-pool">
        <div class="set-row"><span class="af-ic">${icon(GLOBE)}</span><span class="af-txt"><b>Выходы VPN и прокси</b><small>${nb('Конфиги WireGuard (например, Surfshark) или список прокси. Каждый аккаунт из пула получает свой выход, ни с кем не общий, и через заданное число дней — другой. Аккаунт включается в пул из его меню (правый клик)')}</small></span></div>
        <div class="pool-list" id="s-pool-list"></div>
        <div class="set-row set-btns"><button class="btn small" id="s-pool-files">Добавить файлы…</button><button class="btn small" id="s-pool-paste">Вставить список…</button><button class="btn small ghost" id="s-pool-clear">Убрать все</button></div>
        <div class="set-row set-col pool-paste" id="s-pool-paste-box" hidden><textarea id="s-pool-text" rows="4" spellcheck="false" aria-label="Список прокси" placeholder="socks5://логин:пароль@хост:порт или хост:порт:логин:пароль — по одному в строке, страну можно дописать в конце: … DE"></textarea><div class="set-btns"><button class="btn small" id="s-pool-text-add">Добавить</button><button class="btn small ghost" id="s-pool-text-cancel">Отмена</button></div></div>
        <div class="set-row set-col"><div class="set-head"><span class="af-txt"><b>Менять выход раз в</b><small>«Никогда» — только из меню аккаунта</small></span></div>
          <div class="seg" id="s-pool-days" role="radiogroup" aria-label="Менять выход раз в">${[[0, 'Никогда'], [3, '3 дня'], [7, '7 дней'], [14, '14 дней'], [30, '30 дней']].map(([v, t]) => `<button type="button" role="radio" data-v="${v}" class="${v === ((state.pool || {}).every_days ?? 7) ? 'on' : ''}">${t}</button>`).join('')}<span class="seg-pill"></span></div></div>
        ${row(GLOBE, 's-pool-country', (state.pool || {}).same_country !== false, 'Только та же страна', 'Новый IP в другой стране чаще всего заставляет войти заново')}
      </div>
      <div class="set-label">Резервная копия</div>
      <div class="af-card set-card">
        <div class="set-row"><span class="af-ic">${icon(SAVE_PATH)}</span><span class="af-txt"><b>Файл резервной копии</b><small id="s-backup-res">${nb('Аккаунты с прокси, метки, статусы, заметки, напоминания, шаблоны и настройки. Входы не сохраняются: на новом компьютере войдите в аккаунты заново')}</small></span></div>
        <div class="set-row set-btns"><button class="btn small" id="s-export">Сохранить в файл</button><button class="btn small" id="s-import">Восстановить из файла</button></div>
      </div>
      <div class="set-label">Диагностика</div>
      <div class="af-card set-card">
        <div class="set-row"><span class="af-ic">${icon(REPORT_PATH)}</span><span class="af-txt"><b>Отчёт о входе</b><small id="s-report-res">${nb('Если вход не проходит: попробуйте войти, затем сохраните отчёт и пришлите файл. В нём только адреса запросов и ошибки страницы, без переписки')}</small></span>
          <button class="btn small" id="s-report">Сохранить отчёт</button></div>
      </div>
      <div class="set-label">Клавиатура</div>
      <details class="af-card af-more">
        <summary><span class="af-ic">${icon(KEYS_PATH)}</span><span class="af-txt"><b>Горячие клавиши</b><small>Переключение аккаунтов с клавиатуры</small></span><span class="af-chev"></span></summary>
        <div class="keys-list">
          ${key(['Ctrl', '1…9'], 'Аккаунт по номеру')}
          ${key(['Ctrl', 'Tab'], 'Следующий аккаунт')}
          ${key(['Ctrl', 'Shift', 'Tab'], 'Предыдущий аккаунт')}
          ${key(['Ctrl', 'K'], 'Найти аккаунт')}
          ${key(['Ctrl', 'колесо'], 'Масштаб')}
          <div class="key-row"><span class="keys"><kbd>Правый клик</kbd></span><span>Изменить, усыпить, порядок, удалить</span></div>
          <div class="key-row"><span class="keys"><kbd>Перетащить</kbd></span><span>Поменять порядок аккаунтов</span></div>
        </div>
      </details>
      <div class="set-label">Обновления</div>
      <div class="af-card set-card">
        <div class="set-row"><span class="af-ic">${icon(DOWNLOAD_PATH)}</span><span class="af-txt"><b>Версия ${esc(state.version || '')}</b><small id="s-check-res">Hivo Space проверяет обновления автоматически каждые несколько часов</small></span>
          <button class="btn small" id="s-check">Проверить</button></div>
      </div>
      <div class="err"></div>
      <div class="set-footer" hidden><button class="btn primary big" id="f-ok">Сохранить</button><button class="btn ghost" id="f-cancel">Отмена</button></div>
    </div>`;
    [$('#s-scale'), $('#s-view'), $('#s-pace'), $('#s-night-zone'), $('#s-night-away'), $('#s-ai-away'), $('#s-rp-after'), $('#s-rp-what'), $('#s-pool-days'), $('#s-lock-auto')].forEach((seg) => {
      const movePill = () => segPill(seg);
      const segSync = () => seg.querySelectorAll('button').forEach((x) => { const on = x.classList.contains('on'); x.setAttribute('aria-checked', String(on)); x.tabIndex = on ? 0 : -1; });
      seg.querySelectorAll('button').forEach((btn) => {
        btn.onclick = () => {
          seg.querySelectorAll('button').forEach((x) => x.classList.remove('on')); btn.classList.add('on'); segSync(); movePill();
          if (seg.id === 's-pace') syncPace();
          if (seg.id.startsWith('s-night')) syncNight();
          if (seg.id === 's-rp-what') syncRp();
          if (seg.id === 's-view') { $('#s-view-hint').textContent = VIEWS.find(([v]) => v === btn.dataset.v)[2]; syncFind(); }
        };
      });
      segSync(); segArrows(seg);
      requestAnimationFrame(movePill);
    });
    // «Автоответ в нерабочее время»: its details open with the switch; on first use every account is in
    const syncNight = () => {
      const on = $('#s-night').checked;
      $('#s-night-box').classList.toggle('open', on);
      const n = $('#s-night-acc').querySelectorAll('.chip.on').length;
      const away = Number(($('#s-night-away .on') || {}).dataset?.v ?? 10);
      $('#s-night-sum').innerHTML = !n ? 'Выберите аккаунты, в которых отвечать.'
        : `С <b>${esc($('#s-night-from').value || '19:00')}</b> до <b>${esc($('#s-night-to').value || '09:00')}</b> в ${n} ${n === 1 ? 'аккаунте' : 'аккаунтах'}${away ? `, когда Hivo Space не открыт перед вами ${away}\u00a0мин` : ''}. Один ответ в чат за ночь, только в личных чатах, только пока Hivo Space запущен.`;
    };
    $('#s-night').addEventListener('change', () => {
      if ($('#s-night').checked && !$('#s-night-acc .chip.on')) $('#s-night-acc').querySelectorAll('.chip').forEach((c) => { c.classList.add('on'); c.setAttribute('aria-pressed', 'true'); });
      syncNight();
      if ($('#s-night').checked) requestAnimationFrame(() => ['#s-night-zone', '#s-night-away'].forEach((q) => segPill($(q))));
    });
    $('#s-night-acc').querySelectorAll('.chip').forEach((c) => { c.onclick = () => { c.classList.toggle('on'); c.setAttribute('aria-pressed', String(c.classList.contains('on'))); syncNight(); }; });
    ['#s-night-from', '#s-night-to'].forEach((q) => $(q).addEventListener('input', syncNight));
    syncNight();
    const formNight = () => ({
      ...nc,
      enabled: $('#s-night').checked,
      from: $('#s-night-from').value || '19:00',
      to: $('#s-night-to').value || '09:00',
      zone: ($('#s-night-zone .on') || {}).dataset?.v || 'kyiv',
      away_min: Number(($('#s-night-away .on') || {}).dataset?.v ?? 10),
      text: $('#s-night-text').value,
      accounts: [...$('#s-night-acc').querySelectorAll('.chip.on')].map((c) => c.dataset.id),
    });
    let nightSaved = JSON.stringify(formNight());
    // «Ответы ИИ»: details open with the switch; the server address only for Ollama and «свой»
    const aiInfo = () => aProviders.find((x) => x.id === $('#s-ai-provider').value) || {};
    const syncAi = () => {
      $('#s-ai-box').classList.toggle('open', $('#s-ai').checked);
      const p = aiInfo();
      $('#s-ai-base').hidden = !p.own_base;
      $('#s-ai-key').hidden = !!p.keyless;
      const noKey = !p.keyless && !(av && av.has_key) && !$('#s-ai-key').value.trim();
      $('#s-ai-hint').textContent = noKey && $('#s-ai').checked ? 'Вставьте ключ: без него ИИ не отвечает. ' + (p.key_hint || '') : p.key_hint || '';
      if (!$('#s-ai-model').value && p.default_model) $('#s-ai-model').value = p.default_model;
    };
    $('#s-ai').addEventListener('change', () => {
      if ($('#s-ai').checked && !$('#s-ai-acc .chip.on')) $('#s-ai-acc').querySelectorAll('.chip').forEach((c) => { c.classList.add('on'); c.setAttribute('aria-pressed', 'true'); });
      syncAi();
      if ($('#s-ai').checked) requestAnimationFrame(() => segPill($('#s-ai-away')));
    });
    $('#s-ai-provider').addEventListener('change', () => { $('#s-ai-model').value = aiInfo().default_model || ''; $('#s-ai-models').innerHTML = ''; syncAi(); });
    $('#s-ai-acc').querySelectorAll('.chip').forEach((c) => { c.onclick = () => { c.classList.toggle('on'); c.setAttribute('aria-pressed', String(c.classList.contains('on'))); }; });
    $('#s-ai-check').onclick = async () => {
      const res = $('#s-ai-res');
      res.textContent = 'Проверяю…';
      try {
        const list = await invoke('ai_models', { provider: $('#s-ai-provider').value, baseUrl: $('#s-ai-base').value, key: $('#s-ai-key').value || null });
        $('#s-ai-models').innerHTML = list.map((m) => `<option value="${esc(m.id)}">${m.recommended ? 'рекомендуем' : m.free ? 'бесплатно' : ''}</option>`).join('');
        const rec = list.find((m) => m.recommended);
        if (rec && !list.some((m) => m.id === $('#s-ai-model').value)) $('#s-ai-model').value = rec.id;
        res.textContent = `Ключ работает, моделей: ${list.length}`;
      } catch (e) { res.textContent = typeof e === 'string' ? e : (e && e.message) || String(e); }
    };
    syncAi();
    paintAiProblem();
    const formAi = () => ({
      ...ac,
      enabled: $('#s-ai').checked,
      provider: $('#s-ai-provider').value || ac.provider,
      base_url: $('#s-ai-base').value,
      model: $('#s-ai-model').value,
      persona: $('#s-ai-persona').value,
      knowledge: $('#s-ai-knowledge').value,
      handoff_text: $('#s-ai-handoff').value,
      away_min: Number(($('#s-ai-away .on') || {}).dataset?.v ?? 2),
      accounts: [...$('#s-ai-acc').querySelectorAll('.chip.on')].map((c) => c.dataset.id),
    });
    let aiSaved = JSON.stringify(formAi());
    const syncRp = () => {
      $('#s-rp-box').classList.toggle('open', $('#s-rp').checked);
      $('#s-rp-text').hidden = (($('#s-rp-what .on') || {}).dataset?.v || 'same') !== 'own';
    };
    $('#s-rp').addEventListener('change', () => {
      if ($('#s-rp').checked && !$('#s-rp-acc .chip.on')) $('#s-rp-acc').querySelectorAll('.chip').forEach((c) => { c.classList.add('on'); c.setAttribute('aria-pressed', 'true'); });
      syncRp();
      if ($('#s-rp').checked) requestAnimationFrame(() => ['#s-rp-after', '#s-rp-what'].forEach((q) => segPill($(q))));
    });
    $('#s-rp-acc').querySelectorAll('.chip').forEach((c) => { c.onclick = () => { c.classList.toggle('on'); c.setAttribute('aria-pressed', String(c.classList.contains('on'))); }; });
    syncRp();
    const formRp = () => ({
      ...rc,
      enabled: $('#s-rp').checked,
      after_h: Number(($('#s-rp-after .on') || {}).dataset?.v ?? 24),
      what: ($('#s-rp-what .on') || {}).dataset?.v || 'same',
      text: $('#s-rp-text').value,
      night: $('#s-rp-night').checked,
      accounts: [...$('#s-rp-acc').querySelectorAll('.chip.on')].map((c) => c.dataset.id),
    });
    let rpSaved = JSON.stringify(formRp());
    let aiKeySaved = '';
    $('#s-ai-key').addEventListener('input', syncAi);
    // the list view has its own search field over the accounts: the search button is not shown there
    const syncFind = () => {
      const list = ($('#s-view .on') || {}).dataset?.v === 'list';
      const r = $('#s-find').closest('.set-row'); const sm = r.querySelector('small');
      if (!sm.dataset.on) sm.dataset.on = sm.textContent;
      r.classList.toggle('off', list); $('#s-find').disabled = list;
      sm.textContent = list ? 'В виде «Список» поиск всегда над аккаунтами' : sm.dataset.on;
    };
    syncFind();
    for (const c of body.querySelectorAll('[data-rail]')) c.addEventListener('change', () => { c.parentElement.querySelector('.rail-open').hidden = c.checked; });
    for (const b of body.querySelectorAll('.rail-open')) b.addEventListener('click', async (e) => {
      e.preventDefault();
      if (b.dataset.open === 'autoreply') { $('#autoreply').onclick(); return; } // its own section, on this sheet
      if (!(await save())) return;
      if (b.dataset.open === 'bcast') { openOverlay('broadcast'); return; }
      await dismissOverlay();
      openFeedTab(b.dataset.open === 'inbox' ? 'new' : 'all');
    });
    $('#s-tpl').onclick = () => openOverlay('templates');
    // «Как часто проверять»: the preset's values, or the user's own under «Свои», and what they cost
    const paceOwn = () => {
      const n = (id, lo, hi, d) => Math.max(lo, Math.min(hi, parseInt($(id).value, 10) || d));
      return { every: n('#s-pace-every', 1, 60, 4), slots: n('#s-pace-slots', 1, 8, 2), visit: n('#s-pace-visit', 10, 120, 30) };
    };
    const paceVals = () => {
      const v = ($('#s-pace .on') || {}).dataset?.v || 'auto';
      return v === 'custom' ? paceOwn() : autoPatrol(Math.max(0, state.accounts.length - clampMax()));
    };
    const syncPace = () => {
      const v = ($('#s-pace .on') || {}).dataset?.v || 'auto';
      const p = paceVals();
      $('#s-pace-hint').textContent = PACES.find(([x]) => x === v)[2];
      $('#s-pace-custom').classList.toggle('open', v === 'custom');
      // a check usually ends about 15 s after waking (once the chat list shows), at most after p.visit
      const asleep = Math.max(0, state.accounts.length - clampMax());
      const round = Math.ceil(asleep / p.slots) * Math.min(p.visit, 15) / 60;
      const each = Math.max(p.every, round);
      const gb = (p.slots * 0.45).toFixed(1).replace('.', ',') + '\u00a0ГБ';
      const mins = (m) => (m < 1.5 ? 'раз в минуту' : `раз в\u00a0${Math.round(m)}\u00a0мин`);
      $('#s-pace-sum').innerHTML = asleep
        ? `<b>${asleep} спящих</b> проверяются примерно ${mins(each)}, по ${p.slots} ${p.slots === 1 ? 'аккаунту' : 'аккаунта'} за раз. Проверка берёт до <b>${gb}</b> памяти и останавливается, когда память компьютера занята больше чем на\u00a075%.`
        : `Сейчас все аккаунты загружены, проверять нечего. Проверка берёт до <b>${gb}</b> памяти.`;
    };
    $('#s-pace-custom').querySelectorAll('.pace-step').forEach((st) => {
      const inp = st.querySelector('input');
      st.querySelectorAll('button').forEach((b) => { b.onclick = () => { inp.value = Math.max(+inp.min, Math.min(+inp.max, (parseInt(inp.value, 10) || 0) + Number(b.dataset.d))); syncPace(); }; });
      inp.addEventListener('input', syncPace);
    });
    const max = $('#s-max');
    const OFF_HINT = 'Работает при включённом спящем режиме';
    const syncMax = () => {
      const off = !$('#s-sleep').checked;
      [$('#s-max-row'), $('#s-patrol').closest('.set-row')].forEach((r) => {
        r.classList.toggle('off', off);
        const sm = r.querySelector('small');
        if (!sm.dataset.on) sm.dataset.on = sm.textContent;
        sm.textContent = off ? OFF_HINT : sm.dataset.on;
      });
      // dimmed rows are off for the keyboard too, not only for the mouse
      max.disabled = off; $('#s-patrol').disabled = off;
      const paceOff = off || !$('#s-patrol').checked;
      $('#s-pace-row').classList.toggle('off', paceOff);
      $('#s-pace-row').querySelectorAll('button, input').forEach((x) => { x.disabled = paceOff; });
      syncSteps();
    };
    const clampMax = () => Math.max(1, Math.min(60, parseInt(max.value, 10) || 8));
    const steps = $('#s-max-row').querySelectorAll('.stepper button');
    const syncSteps = () => { const v = clampMax(); const off = !$('#s-sleep').checked; steps.forEach((b) => { b.disabled = off || (Number(b.dataset.d) < 0 ? v <= 1 : v >= 60); }); };
    steps.forEach((btn) => {
      btn.onclick = () => {
        max.value = Math.max(1, Math.min(60, clampMax() + Number(btn.dataset.d)));
        max.classList.remove('bump'); void max.offsetWidth; max.classList.add('bump');
        syncSteps();
      };
    });
    max.addEventListener('input', syncSteps);
    max.addEventListener('change', () => { max.value = clampMax(); syncSteps(); });
    $('#s-sleep').addEventListener('change', syncMax); syncMax();
    max.addEventListener('input', syncPace); max.addEventListener('change', syncPace); steps.forEach((b) => b.addEventListener('click', syncPace));
    $('#s-patrol').addEventListener('change', syncMax);
    syncPace();
    // «Только личные сообщения» for every account at once, applied right away (one account: right-click its tile)
    const personal = $('#s-personal');
    personal.indeterminate = state.accounts.some((x) => x.personal_only) && !state.accounts.every((x) => x.personal_only);
    personal.addEventListener('change', async () => {
      const on = personal.checked;
      try {
        await invoke('set_personal_only', { id: null, on });
        state.accounts.forEach((x) => { x.personal_only = on; });
        personal.indeterminate = false;
        const hint = personal.closest('.set-row').querySelector('small');
        if (hint) hint.textContent = nb(personalHint());
      } catch (e) { personal.checked = !on; alertErr(e); }
    });
    const formSettings = () => ({
      ...state.settings, // the broadcast settings live in the same struct: a missing field would reset them
      notifications: $('#s-notif').checked,
      quiet: $('#s-quiet').checked,
      quiet_from: $('#s-quiet-from').value || state.settings.quiet_from,
      quiet_to: $('#s-quiet-to').value || state.settings.quiet_to,
      notify_preview: $('#s-preview').checked,
      sleep_enabled: $('#s-sleep').checked,
      max_awake: clampMax(),
      patrol: $('#s-patrol').checked,
      patrol_pace: ($('#s-pace .on') || {}).dataset?.v === 'custom' ? 'custom' : 'auto',
      ...(() => { const own = paceOwn(); return { patrol_every: own.every, patrol_slots: own.slots, patrol_visit: own.visit }; })(),
      close_to_tray: $('#s-tray').checked,
      autostart: $('#s-auto').checked,
      ui_scale: Number(($('#s-scale .on') || {}).dataset?.v) || 100,
      rail_view: ($('#s-view .on') || {}).dataset?.v || 'classic',
      find_on_rail: $('#s-find').checked,
      ...Object.fromEntries([...body.querySelectorAll('[data-rail]')].map((c) => [c.dataset.rail, c.checked])),
      chat_sort: { enabled: $('#s-sort').checked, rules: sortRules.map((r) => ({ ...r })) },
    });
    // only the fields of this sheet: a value the sheet does not show never counts as a change
    const dirty = (v) => JSON.stringify(v.chat_sort) !== JSON.stringify(state.settings.chat_sort || SORT_DEFAULT) || ['notifications', 'quiet', 'quiet_from', 'quiet_to', 'notify_preview', 'sleep_enabled', 'max_awake', 'patrol', 'patrol_pace', 'patrol_every', 'patrol_slots', 'patrol_visit', 'close_to_tray', 'autostart', 'ui_scale', 'rail_view', 'find_on_rail', 'rail_inbox', 'rail_feed', 'rail_bcast', 'rail_autoreply']
      .some((k) => v[k] !== (k === 'ui_scale' ? state.settings[k] || 100 : k === 'patrol_pace' ? pace(state.settings) : k === 'rail_view' ? railView() : k === 'find_on_rail' ? state.settings[k] === true : k.startsWith('rail_') ? state.settings[k] !== false : state.settings[k]));
    const save = async () => {
      const aiNow = formAi();
      paintSort();
      const aiKey = $('#s-ai-key').value.trim();
      if (JSON.stringify(aiNow) !== aiSaved || (aiKey && aiKey !== aiKeySaved)) {
        try { await invoke('ai_set', { config: aiNow, key: aiKey && aiKey !== aiKeySaved ? aiKey : null }); } catch (e) { alertErr(e); return false; }
        aiSaved = JSON.stringify(aiNow);
        if (aiKey) { aiKeySaved = aiKey; if (av) av.has_key = true; }
        paintAiProblem();
      }
      const rpNow = formRp();
      if (JSON.stringify(rpNow) !== rpSaved) {
        try { await invoke('repeat_set', { config: rpNow }); } catch (e) { alertErr(e); return false; }
        rpSaved = JSON.stringify(rpNow);
      }
      const night = formNight();
      if (JSON.stringify(night) !== nightSaved) {
        try { await invoke('night_set', { config: night }); } catch (e) { alertErr(e); return false; }
        nightSaved = JSON.stringify(night);
      }
      const settings = formSettings();
      if (!dirty(settings)) return true;
      try { await invoke('set_settings', { settings }); } catch (e) { alertErr(e); return false; }
      state.settings = settings;
      if (typeof renderFeed === 'function') renderFeed();
      return true;
    };
    saveOnDismiss = save;
    // «Пул VPN»: exits are added and removed at once; how often and the country are saved as they change
    paintPool();
    const poolSaved = () => paintPool();
    $('#s-pool-list').addEventListener('click', (e) => {
      const b = e.target.closest('[data-pool-rm]'); if (!b) return;
      // the first click asks, the second one removes (as crm.js confirmClick, for a list drawn again)
      if (!b.classList.contains('sure')) {
        b.classList.add('sure'); b.textContent = 'Убрать?';
        setTimeout(() => { b.classList.remove('sure'); b.textContent = '✕'; }, 3000);
        return;
      }
      invoke('pool_remove', { exit: b.dataset.poolRm }).then(poolSaved).catch(alertErr);
    });
    confirmClick($('#s-pool-clear'), () => invoke('pool_remove', { exit: null }).then(poolSaved).catch(alertErr));
    const poolAdded = (r) => { paintPool(); toast(`Добавлено выходов: ${r.added}` + (r.same ? `, уже были: ${r.same}` : '') + (r.errors.length ? `. Не подошло: ${r.errors.slice(0, 3).join('; ')}` : ''), !r.errors.length); };
    $('#s-pool-files').onclick = () => {
      const pick = document.createElement('input');
      pick.type = 'file'; pick.multiple = true; pick.accept = '.conf,.txt,text/plain';
      pick.onchange = async () => {
        const files = await Promise.all([...pick.files].slice(0, 500).map(async (f) => ({ name: f.name, text: (await f.text()).slice(0, 20000) })));
        if (files.length) invoke('pool_add', { files, list: null }).then(poolAdded).catch(alertErr);
      };
      pick.click();
    };
    const pasteBox = $('#s-pool-paste-box'), pasteText = $('#s-pool-text');
    $('#s-pool-paste').onclick = () => { pasteBox.hidden = false; pasteText.focus(); };
    $('#s-pool-text-cancel').onclick = () => { pasteBox.hidden = true; pasteText.value = ''; };
    $('#s-pool-text-add').onclick = () => {
      const list = pasteText.value;
      if (!list.trim()) return;
      invoke('pool_add', { files: [], list }).then((r) => { poolAdded(r); pasteText.value = ''; pasteBox.hidden = true; }).catch(alertErr);
    };
    bindGroupsCard();
    bindLockCard();
    const poolCfg = () => invoke('pool_config', { everyDays: Number(($('#s-pool-days .on') || {}).dataset?.v ?? 7), sameCountry: $('#s-pool-country').checked }).catch(alertErr);
    $('#s-pool-days').addEventListener('click', (e) => { if (e.target.closest('button')) setTimeout(poolCfg, 0); });
    $('#s-pool-country').addEventListener('change', poolCfg);
    // the sort rules: each switched on or off, moved up or down (saved as you change them)
    let sortRules = ((s.chat_sort || SORT_DEFAULT).rules || SORT_DEFAULT.rules).map((r) => ({ ...r }));
    function paintSort() {
      const box = $('#s-sort-rules'); if (!box) return;
      const en = $('#s-sort').checked;
      box.classList.toggle('off', !en);
      box.innerHTML = sortRules.map((r, i) => {
        const [name, hint] = SORT_NAMES[r.id] || [r.id, ''];
        return `<div class="sort-row" role="listitem"><span class="sort-n">${i + 1}</span>
          <label class="sort-sw"><input type="checkbox" data-sort="${i}"${r.on ? ' checked' : ''}${en ? '' : ' disabled'}><span><b>${esc(name)}</b><small>${esc(hint)}</small></span></label>
          <button type="button" class="sort-mv" data-mv="${i}" data-d="-1" aria-label="Поднять правило «${esc(name)}»"${i && en ? '' : ' disabled'}>${icon(UP_PATH)}</button>
          <button type="button" class="sort-mv" data-mv="${i}" data-d="1" aria-label="Опустить правило «${esc(name)}»"${i < sortRules.length - 1 && en ? '' : ' disabled'}>${icon(DOWN_PATH)}</button></div>`;
      }).join('');
    }
    paintSort();
    $('#s-quiet').addEventListener('change', (e) => $('#s-quiet-box').classList.toggle('open', e.target.checked));
    $('#s-sort-rules').addEventListener('change', (e) => { const i = e.target.dataset.sort; if (i != null) sortRules[Number(i)].on = e.target.checked; });
    $('#s-sort-rules').addEventListener('click', (e) => {
      const b = e.target.closest('[data-mv]'); if (!b) return;
      const i = Number(b.dataset.mv), j = i + Number(b.dataset.d);
      [sortRules[i], sortRules[j]] = [sortRules[j], sortRules[i]];
      paintSort(); autoSave();
    });
    $('#f-ok').onclick = async () => { if (await save()) closeOverlay(); };
    // Hivo family: settings save as you change them, as in Hivogram, Hivo WA and Hivo Max (no «Сохранить»)
    const autoSave = () => { clearTimeout(autoSave.t); autoSave.t = setTimeout(() => { if ($('#s-notif')) save(); }, 400); };
    $('#ov-body').onchange = () => { if ($('#s-notif')) autoSave(); };
    $('#ov-body').onclick = (e) => { if ($('#s-notif') && e.target.closest('.seg button, .stepper button, #s-night-acc .chip, #s-ai-acc .chip, #s-rp-acc .chip')) autoSave(); };
    // Hivo family layout: on a wide window the sections are listed on the left, as in Hivogram's settings
    {
      let nav = $('#set-nav');
      if (!nav) { nav = document.createElement('nav'); nav.id = 'set-nav'; nav.setAttribute('aria-label', 'Разделы настроек'); $('#overlay').append(nav); }
      nav.innerHTML = '';
      let asked = null, settle = false;
      const labels = [...$('#ov-body').querySelectorAll('.set-label')];
      const items = labels.map((l) => {
        const b = document.createElement('button');
        b.type = 'button'; b.textContent = l.textContent;
        // the section asked for stays marked even when the sheet ends before it can come to the top
        b.onclick = () => { asked = l; settle = true; l.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' }); spy(); };
        nav.append(b);
        return [l, b];
      });
      function spy() {
        if (nav.hidden) return;
        const ov = $('#overlay'); let cur = items[0];
        for (const it of items) if (it[0].getBoundingClientRect().top <= 120) cur = it;
        if (ov.scrollTop + ov.clientHeight >= ov.scrollHeight - 2) cur = items[items.length - 1];
        if (asked) cur = items.find((it) => it[0] === asked) || cur;
        for (const it of items) it[1].classList.toggle('on', it === cur);
      }
      $('#overlay').onscroll = spy;
      // the cards above may still be opening while it scrolls: once at rest the section is put in its place
      $('#overlay').onscrollend = () => { if (asked && settle) { settle = false; asked.scrollIntoView({ block: 'start' }); } };
      $('#overlay').onwheel = $('#overlay').onpointerdown = $('#overlay').onkeydown = (e) => { if (!e.target.closest('#set-nav')) asked = null; };
      nav.hidden = false; spy();
    // a section is one card with its name and icon on top (Hivo WA / Hivo Max settings), not a caption over a card
    $('#ov-title').textContent = 'Настройки';
    body.querySelector('.af-hero').hidden = true;
    for (const l of body.querySelectorAll('.set-label')) {
      const card = l.nextElementSibling;
      const sec = document.createElement('section');
      sec.className = 'set-sec';
      l.before(sec);
      // «Автоответы» carries the family's robot, not the icon of its first row
      const own = { 'set-auto': ROBOT_PATH, 'set-rail': VIEW_PATH }[l.id]; // «Кнопки на полосе»: the rail's own icon, not the bell of its first row
      const ic = own ? document.createRange().createContextualFragment(icon(own)).firstElementChild : card && card.querySelector('.af-ic svg');
      if (ic) l.prepend(ic.cloneNode(true));
      sec.append(l);
      if (card) sec.append(card);
      const b = items.find((it) => it[0] === l);
      if (b && ic) b[1].prepend(ic.cloneNode(true));
    }
    }
    $('#s-export').onclick = async () => {
      try {
        const path = await invoke('backup_export');
        if (path) $('#s-backup-res').textContent = 'Сохранено: ' + path;
      } catch (e) { $('#s-backup-res').textContent = 'Не удалось сохранить: ' + (typeof e === 'string' ? e : (e && e.message) || e); }
    };
    $('#s-import').onclick = async () => {
      try {
        if (!(await save())) return; // reopening the sheet below would drop switches changed but not saved yet
        const res = await invoke('backup_import');
        if (!res) return;
        apply(await invoke('get_state'));
        await openOverlay('settings');
        $('#s-backup-res').textContent = res;
        if (state.accounts.some((x) => x.restart_needed)) {
          $('#s-backup-res').insertAdjacentHTML('afterend', '<button type="button" class="btn small s-restart" id="s-restart">Перезапустить сейчас</button>');
          $('#s-restart').onclick = () => invoke('restart_app').catch(alertErr);
        }
      } catch (e) { $('#s-backup-res').textContent = 'Не удалось восстановить: ' + (typeof e === 'string' ? e : (e && e.message) || e); }
    };
    $('#s-report').onclick = async () => {
      try {
        const path = await invoke('login_report');
        if (path) $('#s-report-res').textContent = 'Сохранено: ' + path;
      } catch (e) { $('#s-report-res').textContent = 'Не удалось сохранить: ' + (typeof e === 'string' ? e : (e && e.message) || e); }
    };
    $('#s-check').onclick = async () => {
      const res = $('#s-check-res');
      res.textContent = 'Проверяю…';
      try {
        const v = await invoke('check_update');
        res.textContent = v ? `Есть версия ${v}` : 'Это последняя версия';
        if (v && (await save())) openOverlay('update'); // the update sheet replaces this one: keep its changes
      } catch (e) { res.textContent = 'Не удалось проверить: ' + (typeof e === 'string' ? e : (e && e.message) || e); }
    };
  }
  const cancel = $('#f-cancel');
  if (cancel) cancel.onclick = () => closeOverlay();
  // a picture that fails to load leaves the initials
  body.querySelectorAll('.af-ava.img img').forEach((im) => { im.onerror = () => { const p = im.parentNode; p.classList.remove('img'); p.textContent = im.dataset.ini; }; });
  focusSheet();
}
// the focus moves into the sheet: its first text field, else × (or the first button of the welcome page)
function focusSheet() {
  if ($('#overlay').contains(document.activeElement)) return;
  const body = $('#ov-body');
  // the settings open at their top (×), not at some text field deep in a section (as in Hivo WA and Hivo Max)
  const to = (overlayKind !== 'settings' && body.querySelector(FIELD_SEL)) || (!$('#ov-close').hidden ? $('#ov-close') : body.querySelector('button:not(:disabled)'));
  if (to) to.focus({ preventScroll: true });
}

async function closeOverlay(restore = true) {
  if (!state.accounts.length) { openOverlay('welcome'); return; }
  overlayKind = null;
  saveOnDismiss = null;
  renderFeedButton();
  const ov = $('#overlay');
  ov.classList.add('closing');
  await wait(150);
  ov.classList.remove('closing');
  if (overlayKind || overlayOpening) return; // another sheet opened while this one faded out
  ov.hidden = true;
  ov.classList.remove('settings-mode', 'section-mode'); $('#gear').classList.remove('active'); $('#ov-title').classList.remove('hv-titled');
  $('#autoreply').classList.remove('active'); $('#bcast').classList.remove('active');
  autoFromRail = false;
  moveIndicator();
  $('#rail').inert = qsOpen; $('#panel').inert = qsOpen;
  const back = overlayOpener; overlayOpener = null;
  if (back && back.isConnected && !back.closest('[hidden]')) back.focus({ preventScroll: true });
  else if (panelOpen) $('#p-q').focus({ preventScroll: true });
  if (restore) await invoke('set_overlay', { open: false });
}

// × and Esc: the settings sheet keeps what was changed (Отмена is the way to drop it)
async function dismissOverlay() {
  if (saveOnDismiss && (await saveOnDismiss()) !== true) return; // false: kept open, or it went elsewhere itself
  closeOverlay();
}
$('#ov-close').onclick = () => dismissOverlay();
$('#add').onclick = () => openOverlay('add');
$('#gear').onclick = () => {
  if (overlayKind === 'settings' && autoFromRail) { autoFromRail = false; $('#autoreply').classList.remove('active'); $('#gear').classList.add('active'); moveIndicator(); return; }
  autoFromRail = false;
  return overlayKind === 'settings' ? dismissOverlay() : openOverlay('settings');
};
// a click on the rail while the settings are open (they sit beside it) closes them first, keeping what was changed
$('#rail').addEventListener('click', (e) => {
  if (overlayKind === 'settings' && !e.target.closest('#gear, #autoreply, #bcast, #add')) dismissOverlay();
  else if (overlayKind === 'broadcast' && !e.target.closest('#bcast, #gear, #autoreply, #add')) dismissOverlay();
}, true);
$('#bcast').onclick = () => openOverlay('broadcast');
$('#lock').onclick = () => invoke('lock_now').catch(alertErr);
$('#upd').onclick = () => openOverlay('update');
// «Все чаты» and «Входящие» are the two tabs of one column: a tile opens it on its tab, or closes it when that tab is open
function openFeedTab(t) {
  if (panelOpen && feedTab === t) { setPanel(false); return; }
  if (panelOpen) { const b = $(`#p-tabs [data-t="${t}"]`); if (b) b.click(); return; }
  feedTab = t;
  try { localStorage.setItem('gs-feed-tab', feedTab); } catch (e) {}
  setPanel(true);
}
$('#feed').onclick = () => openFeedTab('all');
$('#inbox').onclick = () => openFeedTab('new');
// «Автоответы»: the settings, on their «Автоответы» section (the same as clicking it in the section list)
// the settings opened from «Автоответы»: the rail's pill stands on «Автоответы», not on the gear
let autoFromRail = false;
$('#autoreply').onclick = async () => {
  autoFromRail = true;
  if (overlayKind !== 'settings') await openOverlay('settings');
  else { $('#gear').classList.remove('active'); $('#autoreply').classList.add('active'); moveIndicator(); }
  if (overlayKind !== 'settings') return;
  const b = [...document.querySelectorAll('#set-nav button')].find((x) => x.textContent.trim() === 'Автоответы');
  if (b) b.click(); else { const l = $('#set-auto'); if (l) l.scrollIntoView({ block: 'start' }); }
};
// right click on «Все чаты» or the search button: hide it (both come back in Настройки → Окно; Ctrl+K still searches)
async function hideTool(key, el) {
  const settings = { ...state.settings, [key]: false };
  // hidden here at once, whatever the native menu or the save does next
  apply({ ...state, settings });
  try { await invoke('set_settings', { settings }); } catch (e) { alertErr(e); }
}
let toolMenuRef = null; // the open native menu stays referenced until it is used, or its click can be lost
const toolMenu = (key, el, text) => async (e) => {
  e.preventDefault();
  e.stopPropagation();
  toolMenuRef = await Menu.new({ items: [
    { id: 'hide-' + key, text, action: () => { hideTool(key, el).catch(alertErr); } },
  ] });
  await toolMenuRef.popup();
};
for (const [id, key, name] of [['inbox', 'rail_inbox', 'Входящие'], ['feed', 'rail_feed', 'Все чаты'], ['bcast', 'rail_bcast', 'Рассылка'], ['autoreply', 'rail_autoreply', 'Автоответы'], ['find', 'find_on_rail', 'Поиск']]) {
  $('#' + id).oncontextmenu = toolMenu(key, $('#' + id), `Скрыть «${name}» (вернуть: Настройки → Кнопки на полосе)`);
}
$('#p-close').onclick = () => setPanel(false);
// the search waits for a pause in typing: every letter would go through some thousands of chats
let pqTimer = 0;
$('#p-q').oninput = (e) => {
  $('#p-q-x').hidden = !e.target.value;
  clearTimeout(pqTimer);
  const go = () => { chatQuery = $('#p-q').value; chatSeen.clear(); renderFeed(); };
  if (e.target.value) pqTimer = setTimeout(go, 120); else go(); // an emptied field shows every chat at once
};
function clearQuery() { clearTimeout(pqTimer); $('#p-q').value = ''; chatQuery = ''; $('#p-q-x').hidden = true; chatSeen.clear(); renderFeed(); $('#p-q').focus(); }
$('#p-q-x').onclick = (e) => { e.preventDefault(); clearQuery(); };
sideScroll($('#feed-chips'));
$('#feed-chips').addEventListener('scroll', () => chipsEdge(), { passive: true });
// one listener each for the chips, the rows and the note under them, whatever was drawn since
$('#feed-chips').addEventListener('click', (e) => {
  const c = e.target.closest('.chip');
  if (!c) return;
  if (feedTab !== 'all') feedFilter = c.dataset.a || null;
  else {
    if (c.dataset.k === 'all') { feedFilter = null; chatUnreadOnly = false; labelFilter = null; statusFilter = null; remindOnly = false; }
    else if (c.dataset.k === 'read') { readAll(unreadShown); return; }
    else if (c.dataset.k === 'unread') chatUnreadOnly = !chatUnreadOnly;
    else if (c.dataset.k === 'remind') remindOnly = !remindOnly;
    else if (c.dataset.s) statusFilter = statusFilter === c.dataset.s ? null : c.dataset.s;
    else if (c.dataset.l) labelFilter = labelFilter === c.dataset.l ? null : c.dataset.l;
    else feedFilter = feedFilter === c.dataset.a ? null : c.dataset.a;
    chatSeen.clear();
  }
  renderFeed();
  chipsEdge(true);
});
$('#feed-chips').addEventListener('contextmenu', (e) => {
  const c = e.target.closest('.chip');
  if (!c || feedTab !== 'all') return;
  if (c.dataset.l) { e.preventDefault(); labelMenu(c.dataset.l); } else if (c.dataset.s) { e.preventDefault(); statusMenu(c.dataset.s); }
});
$('#feed-list').addEventListener('click', async (e) => {
  const act = e.target.closest('[data-act]');
  if (act) { if (act.dataset.act === 'q-reset') clearQuery(); else showAllChats(); return; }
  const f = e.target.closest('.feed-row');
  if (f) { try { await invoke('feed_open', { key: Number(f.dataset.key) }); } catch (err) { alertErr(err); } return; }
  const r = e.target.closest('.gs-row');
  if (!r) return;
  selectedChat = r.dataset.a + '|' + r.dataset.n;
  if (isDue(selectedChat)) setReminder(selectedChat, null); // the reminder did its job: the chat is open
  $('#feed-list').querySelectorAll('.gs-row.selected').forEach((x) => { if (x !== r) x.classList.remove('selected'); });
  r.classList.add('selected'); // the next redraw finds the row cache stale and writes the class again
  try { await invoke('chat_open', { account: r.dataset.a, name: r.dataset.n }); } catch (err) { alertErr(err); }
});
$('#feed-list').addEventListener('contextmenu', (e) => {
  const r = e.target.closest('.gs-row');
  if (r) { e.preventDefault(); chatMenu(r.dataset.a, r.dataset.n); }
});
// a chat picture that does not load leaves the initials on the chat's colour (error does not bubble: captured)
$('#feed-list').addEventListener('error', (e) => {
  const im = e.target;
  if (im.tagName !== 'IMG' || !im.parentNode || !im.parentNode.classList.contains('cav')) return;
  const sp = im.parentNode; const row = sp.closest('.gs-row');
  sp.classList.remove('img'); sp.style.background = chatColor(row ? row.dataset.n : ''); sp.textContent = im.dataset.i;
}, true);
$('#feed-note').addEventListener('click', (e) => {
  const l = e.target.closest('.fn-link');
  if (l) { invoke('switch_account', { id: l.dataset.id }).catch(alertErr); return; }
  if (e.target.closest('.fn-x')) { rclickTipShown = true; try { localStorage.setItem('gs-tip-rclick', '1'); } catch (err) {} renderFeed(); }
});
// a press in the column holds pushes back until it is released (after its click), a text selection in the list
// until it is gone
$('#panel').addEventListener('pointerdown', () => { panelPress = true; }, true);
const panelUp = () => { if (!panelPress) return; panelPress = false; setTimeout(releaseFeed, 0); };
addEventListener('pointerup', panelUp, true);
addEventListener('pointercancel', panelUp, true);
addEventListener('blur', panelUp);
document.addEventListener('selectionchange', () => { if (feedDirty) releaseFeed(); });
// a chip reached with Tab comes out from under the right-edge fade
$('#feed-chips').addEventListener('focusin', (e) => {
  const c = e.currentTarget; const t = e.target;
  if (!t.matches(':focus-visible')) return;
  if (t.offsetLeft - 8 < c.scrollLeft) c.scrollLeft = t.offsetLeft - 8;
  else if (t.offsetLeft + t.offsetWidth + 36 > c.scrollLeft + c.clientWidth) c.scrollLeft = t.offsetLeft + t.offsetWidth + 36 - c.clientWidth;
});
$('#feed-clear').onclick = async () => {
  // the rows sweep out one after another before the list empties
  const rows = [...$('#feed-list').querySelectorAll('.feed-row, .gs-row')].slice(0, 14);
  if (motionOk() && rows.length) {
    rows.forEach((r, i) => r.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateX(-24px)' }], { duration: 200, delay: i * 18, easing: 'cubic-bezier(.4,0,1,1)', fill: 'forwards' }));
    await wait(200 + rows.length * 18);
  }
  // not cleared: the swept rows come back (they stay drawn until the list changes)
  // a group on the rail: only what is shown goes
  const from = feedFilter || !railGroup() ? [feedFilter] : railAccounts().map((a) => a.id);
  Promise.all(from.map((account) => invoke('feed_clear', { account }))).catch((e) => { rows.forEach((r) => r.getAnimations().forEach((a) => a.cancel())); alertErr(e); });
};
$('#p-tabs').querySelectorAll('button').forEach((b) => {
  b.onclick = () => {
    if (feedTab === b.dataset.t) return;
    feedTab = b.dataset.t;
    try { localStorage.setItem('gs-feed-tab', feedTab); } catch (e) {}
    $('#p-tabs').querySelectorAll('button').forEach((x) => { x.classList.toggle('on', x === b); x.setAttribute('aria-selected', String(x === b)); x.tabIndex = x === b ? 0 : -1; });
    segPill($('#p-tabs'));
    renderFeedButton(); moveIndicator(); // «Все чаты» and «Входящие» on the rail follow the tab
    feedFilter = null; chatSeen.clear(); feedSeen.clear();
    $('#feed-chips').scrollLeft = 0;
    feedSig = null;
    renderFeed();
    chipsEdge(true);
  };
});
segArrows($('#p-tabs'));

// "Все чаты" opens as a column next to the rail; the account pages move right and stay visible.
async function setPanel(open) {
  // closing with the focus inside the column: it goes back to the «Все чаты» tile, not to the page start
  const refocus = !open && $('#panel').contains(document.activeElement);
  if (!open && panelOpen && motionOk()) {
    // the column slides back toward the rail before the page takes its place again
    panelOpen = false;
    $('#panel').classList.add('closing');
    renderFeedButton();
    await wait(150);
    $('#panel').classList.remove('closing');
    if (panelOpen) return; // opened again meanwhile
  }
  panelOpen = open;
  document.body.classList.toggle('panel-open', open);
  $('#panel').hidden = !open;
  if (open) {
    $('#p-tabs').querySelectorAll('button').forEach((x) => { x.classList.toggle('on', x.dataset.t === feedTab); x.setAttribute('aria-selected', String(x.dataset.t === feedTab)); x.tabIndex = x.dataset.t === feedTab ? 0 : -1; });
    requestAnimationFrame(() => segPill($('#p-tabs')));
    chatSeen.clear(); feedSeen.clear();
    feedSig = null;
    renderFeed();
    chipsEdge(true);
  }
  renderRail();
  if (refocus) $(feedTab === 'new' ? '#inbox' : '#feed').focus({ preventScroll: true });
  await invoke('set_panel', { open });
  if (open && feedTab === 'all') $('#p-q').focus();
}

// one Esc for everything, the topmost first: Ctrl+K, then a sheet, then «Все чаты»
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (qsOpen) closeSearch();
    else if (overlayKind || overlayOpening) { if (overlayKind && overlayKind !== 'welcome') dismissOverlay(); }
    else if (panelOpen) setPanel(false);
    return;
  }
  // F12 / Ctrl+Shift+I here too open the developer tools of the open account's page, not of this rail
  if (e.key === 'F12' || (e.ctrlKey && e.shiftKey && !e.altKey && e.code === 'KeyI')) { e.preventDefault(); invoke('hotkey', { key: 'devtools' }); return; }
  if (!e.ctrlKey || e.altKey) return;
  if (!e.shiftKey && e.code === 'KeyK' && !overlayKind) { e.preventDefault(); if (qsOpen) closeSearch(); else openSearch(); return; }
  let key = null;
  if (!e.shiftKey && e.key >= '1' && e.key <= '9') key = e.key;
  else if (e.key === 'Tab') key = e.shiftKey ? 'prev' : 'next';
  if (key && !overlayKind) { e.preventDefault(); invoke('hotkey', { key }); }
});
window.addEventListener('resize', () => { if (panelOpen) chipsEdge(); const t = $('#tiles'); t.classList.toggle('scrolls', t.scrollHeight > t.clientHeight + 1); moveIndicator(); });
// the bar follows its tile while the account list scrolls, without the slide animation
$('#tiles').addEventListener('scroll', () => {
  const t = $('#tiles'); t.classList.toggle('at-end', t.scrollTop + t.clientHeight >= t.scrollHeight - 2);
  const ind = $('#indicator');
  ind.style.transition = 'none'; moveIndicator();
  requestAnimationFrame(() => { ind.style.transition = ''; });
}, { passive: true });
window.addEventListener('contextmenu', (e) => { if (!e.target.closest('input')) e.preventDefault(); });

let lastView = null;
// the open account's proxy just died: Gem Space shows its sign-in page, so say why, once per account and reason
function proxyDeadSheet() {
  const cur = state.accounts.find((x) => x.id === state.active);
  if (!cur || !cur.proxy_dead || overlayKind || overlayOpening || typeof crmOverlay !== 'function') return;
  const key = cur.id + '|' + cur.proxy_dead;
  if (proxyDeadSeen.has(key)) return;
  proxyDeadSeen.add(key);
  openOverlay('proxydead', cur);
}
let lastActive = null;
function apply(s) {
  // get_state's answer: every chat picture, for a rail that just loaded (or a backup that came in)
  if (s.avatars) {
    for (const k in s.avatars) avaCache.set(k, s.avatars[k]);
    delete s.avatars;
    feedSig = null;
  }
  const aiWas = state.ai_problem || '';
  state = s;
  if (state.ai_problem && state.ai_problem !== aiWas && overlayKind !== 'settings') toast('Ответы ИИ не работают: ' + state.ai_problem);
  paintAiProblem();
  const view = railView();
  if (lastView && view !== lastView && motionOk()) {
    // another rail view: it fades in from the side instead of jumping
    $('#rail').animate([{ opacity: 0, transform: 'translateX(-10px)' }, { opacity: 1, transform: 'none' }], { duration: 250, easing: 'cubic-bezier(.22,1,.36,1)' });
  }
  if (view !== lastView && $('#acc-q')) { $('#acc-q').value = ''; accFilter = 'all'; syncAccChips(); }
  lastView = view;
  if (state.active && state.active !== lastActive) {
    if (lastActive) rememberRecent(lastActive);
    lastActive = state.active;
  }
  renderRail();
  // after this task: the first state comes before crm.js (which draws the sheet) has loaded
  setTimeout(proxyDeadSheet);
  // the search window is not redrawn on every state push (they come every few seconds): only its counter
  if (qsOpen) $('#qs-n').textContent = $('#qs-q').value.trim() ? $('#qs-n').textContent : `${state.accounts.length}`;
  if (panelOpen) renderFeed(true);
  // «Пул VPN» in the open settings: an exit added, removed or taken shows (the push comes after the command's answer)
  if (overlayKind === 'settings') { paintPool(); paintGroups(); }
  if (typeof remindSchedule === 'function') remindSchedule();
  const sheet = overlayKind || overlayOpening;
  if (!state.accounts.length && sheet !== 'add' && sheet !== 'welcome') openOverlay('welcome');
}
// state pushes come in bursts (every account's chat list, counters, the feed): only the newest is drawn, once
// per frame; the timer covers a hidden window, which has no frames
let pushed = null, pushRaf = 0, pushTimer = 0;
function flushPush() {
  cancelAnimationFrame(pushRaf); clearTimeout(pushTimer); pushRaf = pushTimer = 0;
  const s = pushed; pushed = null;
  if (s) apply(s);
}
function queuePush(s) {
  pushed = s;
  if (pushTimer) return;
  pushRaf = requestAnimationFrame(flushPush);
  pushTimer = setTimeout(flushPush, 250);
}


// ---------- account search: the list view's own field, and the Ctrl+K window of the other two views ----------
const railView = () => (['classic', 'list', 'grid'].includes(state.settings && state.settings.rail_view) ? state.settings.rail_view : 'classic');
// a Russian name is found by a Latin query and back: «ал» finds Aleksandra, «mark» finds Марк
const LAT = { а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i', й: 'i', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'c', ч: 'ch', ш: 'sh', щ: 'sch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya' };
const lat = (t) => [...t.toLowerCase()].map((c) => (c in LAT ? LAT[c] : c)).join('').replace(/[^a-z0-9]/g, '');
function findIn(name, q) {
  q = q.trim().toLowerCase();
  if (!q) return { at: -1 };
  const at = name.toLowerCase().indexOf(q);
  if (at >= 0) return { at, len: q.length };
  const lq = lat(q);
  return lq && lat(name).includes(lq) ? { at: -1 } : null;
}
const accHl = (name, m) => (m && m.at >= 0 ? esc(name.slice(0, m.at)) + '<mark>' + esc(name.slice(m.at, m.at + m.len)) + '</mark>' + esc(name.slice(m.at + m.len)) : esc(name));

let accFilter = 'all'; // the list view's chips: all | new | sleep
const accTest = { all: () => true, new: (a) => a.unread > 0 || a.attention, sleep: (a) => !a.awake };
function syncAccChips() {
  const box = $('#acc-chips');
  if (!box) return;
  const accs = railAccounts();
  const n = { all: accs.length, new: accs.filter(accTest.new).length, sleep: accs.filter(accTest.sleep).length };
  box.querySelectorAll('button').forEach((b) => {
    b.classList.toggle('on', b.dataset.f === accFilter);
    b.setAttribute('aria-pressed', String(b.dataset.f === accFilter));
    b.querySelector('b').textContent = n[b.dataset.f];
  });
}
// hides the tiles the list view's field and chips leave out (the other views show every account)
function filterTiles() {
  const tiles = $('#tiles');
  const list = railView() === 'list';
  const q = list ? $('#acc-q').value : '';
  let shownN = 0;
  const byId = new Map([...tiles.querySelectorAll('.tile:not([data-leaving])')].map((t) => [t.dataset.id, t]));
  state.accounts.forEach((a) => {
    const t = byId.get(a.id);
    if (!t) return;
    const ok = !list || (!!(!q.trim() || findIn(a.name, q)) && accTest[accFilter](a));
    const lbl = t.querySelector('.lbl');
    const h = list && q.trim() ? accHl(a.name, findIn(a.name, q)) : esc(a.name);
    if (lbl._h !== h) { lbl.innerHTML = h; lbl._h = h; }
    if (t.classList.contains('filtered') === ok) {
      t.classList.toggle('filtered', !ok);
      if (ok && motionOk()) t.animate([{ opacity: 0, transform: 'scale(.96)' }, { opacity: 1, transform: 'none' }], { duration: 200, easing: 'cubic-bezier(.22,1,.36,1)' });
    }
    if (ok) shownN++;
  });
  // a group heading goes away with the last account under it
  tiles.querySelectorAll('.sec:not([hidden])').forEach((h) => {
    let n = h.nextElementSibling, any = false;
    while (n && !n.classList.contains('sec')) { if (n.classList.contains('tile') && !n.classList.contains('filtered') && !n.dataset.leaving) any = true; n = n.nextElementSibling; }
    h.classList.toggle('filtered', !any);
  });
  const none = $('#acc-none');
  if (none) {
    none.hidden = !list || shownN > 0 || !state.accounts.length;
    if (!none.hidden) none.textContent = q.trim() ? 'Такого аккаунта нет' : accFilter === 'new' ? 'Новых сообщений нет ни в одном аккаунте' : accFilter === 'sleep' ? 'Спящих аккаунтов нет' : 'Такого аккаунта нет';
  }
  if (list) syncAccChips();
}
function refilter() {
  const was = tileTops();
  filterTiles();
  glide(was);
  const t = $('#tiles');
  t.classList.toggle('scrolls', t.scrollHeight > t.clientHeight + 1);
  moveIndicator();
}
$('#acc-q').addEventListener('input', () => { $('#acc-q-x').hidden = !$('#acc-q').value; refilter(); });
$('#acc-q-x').onclick = () => { $('#acc-q').value = ''; $('#acc-q-x').hidden = true; refilter(); $('#acc-q').focus(); };
$('#acc-chips').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  accFilter = b.dataset.f;
  refilter();
});
// Enter in the list view's field opens the first account found, Esc clears the field
$('#acc-q').addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { e.stopPropagation(); if ($('#acc-q').value) { $('#acc-q-x').click(); } else $('#acc-q').blur(); }
  if (e.key === 'Enter') {
    const t = $('#tiles .tile:not(.filtered):not([data-leaving])');
    if (t) { t.click(); $('#acc-q').blur(); }
  }
});

// the Ctrl+K window (classic and grid views): a field, the accounts opened last, and every account found
let qsOpen = false;
let qsSel = 0;
let qsBusy = false;
const RECENT_KEY = 'gs-recent-accounts';
function recentIds() { try { return JSON.parse(localStorage.getItem(RECENT_KEY)) || []; } catch (e) { return []; } }
function rememberRecent(id) {
  try { localStorage.setItem(RECENT_KEY, JSON.stringify([id, ...recentIds().filter((x) => x !== id)].slice(0, 8))); } catch (e) {}
}
function qsResults() {
  const q = $('#qs-q').value;
  const found = state.accounts.map((a, i) => ({ a, i, m: findIn(a.name, q) })).filter((r) => !q.trim() || r.m);
  // names that start with the query first, then the saved order
  if (q.trim()) found.sort((x, y) => ((y.m.at === 0) - (x.m.at === 0)) || x.i - y.i);
  return found;
}
const avaHtml = (a, size) => {
  const ini = esc(initials(a.name));
  const st = `width:${size}px;height:${size}px;background:${esc(a.color || COLORS[0])};color:${inkOn(a.color || COLORS[0])}`;
  return a.avatar ? `<span class="ava img" style="${st}"><img src="${esc(a.avatar)}" alt="" referrerpolicy="no-referrer" draggable="false" data-ini="${ini}"></span>` : `<span class="ava" style="${st}">${ini}</span>`;
};
function renderSearch() {
  const q = $('#qs-q').value;
  const res = qsResults();
  qsSel = Math.max(0, Math.min(qsSel, res.length - 1));
  $('#qs-n').textContent = q.trim() ? `${res.length} из ${state.accounts.length}` : `${state.accounts.length}`;
  const rec = recentIds().map((id) => state.accounts.find((a) => a.id === id)).filter((a) => a && a.id !== state.active).slice(0, 5);
  $('#qs-recent').hidden = !!q.trim() || !rec.length;
  $('#qs-rec').innerHTML = rec.map((a) => `<button type="button" data-id="${esc(a.id)}" title="${esc(a.name)}">${avaHtml(a, 40)}<span>${esc(a.name)}</span></button>`).join('');
  const sub = (a) => a.id === state.active ? '<span class="cur">открыт сейчас</span>'
    : a.unread ? `<span class="u">Непрочитанных: ${a.unread}</span>` : a.crashed ? '<span class="u">страница падала, откроется по клику</span>'
    : a.proxy_dead ? '<span class="u">прокси не пускает к Gem Space: смените прокси</span>'
    : a.awake ? 'загружен' : `<span class="sl">${MOON_SVG} спит, откроется по клику</span>`;
  $('#qs-h').hidden = !res.length;
  $('#qs-list').innerHTML = res.length ? res.map((r, k) => `<li role="option" id="qs-o${k}" data-id="${esc(r.a.id)}" aria-selected="${k === qsSel}" class="${k === qsSel ? 'sel' : ''} ${r.a.awake ? '' : 'sleep'}">${avaHtml(r.a, 38)}
      <span class="t"><span class="n">${accHl(r.a.name, r.m)}</span><span class="s">${sub(r.a)}</span></span>
      ${r.a.unread ? `<span class="b">${r.a.unread > 99 ? '99+' : r.a.unread}</span>` : ''}${k === qsSel ? '<kbd>Enter</kbd>' : ''}</li>`).join('')
    : '<li class="none">Такого аккаунта нет</li>';
  // a picture that fails to load leaves the initials, as on the tiles
  $('#qs').querySelectorAll('.ava.img img').forEach((im) => { im.onerror = () => { const p = im.parentNode; p.classList.remove('img'); p.textContent = im.dataset.ini; }; });
  const sel = $('#qs-list li.sel');
  if (sel) { sel.scrollIntoView({ block: 'nearest' }); $('#qs-q').setAttribute('aria-activedescendant', sel.id); } else $('#qs-q').removeAttribute('aria-activedescendant');
}
// moves the highlight without redrawing the list (no avatar reloads while the mouse moves over it)
function qsSelect(k) {
  const rows = [...$('#qs-list').querySelectorAll('li[data-id]')];
  if (!rows.length) return;
  qsSel = (k + rows.length) % rows.length;
  rows.forEach((li, i) => {
    const on = i === qsSel;
    li.classList.toggle('sel', on);
    li.setAttribute('aria-selected', String(on));
    const kbd = li.querySelector(':scope > kbd');
    if (on && !kbd) li.insertAdjacentHTML('beforeend', '<kbd>Enter</kbd>');
    if (!on && kbd) kbd.remove();
  });
  rows[qsSel].scrollIntoView({ block: 'nearest' });
  $('#qs-q').setAttribute('aria-activedescendant', rows[qsSel].id);
}
// where the window grows from: the search button, or near the corner when the button is not shown
function findRect() {
  const w = $('#qs').getBoundingClientRect(); const f = $('#find');
  return f.hidden || !f.getClientRects().length ? { left: w.left - 12, top: w.top - 8 } : f.getBoundingClientRect();
}
async function openSearch() {
  if (railView() === 'list') { $('#acc-q').focus(); $('#acc-q').select(); return; }
  if (qsOpen || qsBusy || overlayKind || !state.accounts.length) return;
  qsOpen = true; qsBusy = true;
  $('#qs-q').value = '';
  qsSel = 0;
  renderSearch();
  try { await invoke('set_search', { open: true }); } catch (e) { console.error(e); }
  $('#qs-wrap').hidden = false;
  $('#find').classList.add('active');
  // the rail and «Все чаты» stay visible behind the window but are out of reach until it closes
  $('#rail').inert = true; $('#panel').inert = true;
  renderRail();
  if (motionOk()) {
    // the window grows out of the search button, the page behind fades
    const w = $('#qs').getBoundingClientRect(), f = findRect();
    $('#qs').animate([{ opacity: 0, transform: `translate(${f.left - w.left}px, ${f.top - w.top}px) scale(.6)` }, { opacity: 1, transform: 'none' }], { duration: 250, easing: 'cubic-bezier(.22,1,.36,1)' });
    $('#qs-back').animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200, easing: 'cubic-bezier(.22,1,.36,1)' });
  }
  $('#qs-q').focus();
  qsBusy = false;
}
async function closeSearch(then) {
  if (!qsOpen || qsBusy) return;
  qsBusy = true;
  if (motionOk()) {
    const w = $('#qs').getBoundingClientRect(), f = findRect();
    $('#qs-back').animate([{ opacity: 1 }, { opacity: 0 }], { duration: 150, easing: 'cubic-bezier(.4,0,1,1)', fill: 'forwards' });
    await $('#qs').animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: `translate(${f.left - w.left}px, ${f.top - w.top}px) scale(.6)` }], { duration: 150, easing: 'cubic-bezier(.4,0,1,1)', fill: 'forwards' }).finished.catch(() => {});
  }
  $('#qs-wrap').hidden = true;
  $('#qs').getAnimations().forEach((x) => x.cancel());
  $('#qs-back').getAnimations().forEach((x) => x.cancel());
  $('#find').classList.remove('active');
  qsOpen = false;
  $('#rail').inert = !!overlayKind; $('#panel').inert = !!overlayKind;
  renderRail();
  if (then) then();
  else { try { await invoke('set_search', { open: false }); } catch (e) { console.error(e); } }
  qsBusy = false;
  moveIndicator();
}
function pickSearch(id) {
  if (!id) return;
  closeSearch(async () => {
    try { await invoke('set_search', { open: false }); } catch (e) { console.error(e); }
    if (panelOpen) await setPanel(false);
    if (id !== state.active) invoke('switch_account', { id }).catch(alertErr);
  });
}
$('#find').onclick = () => (qsOpen ? closeSearch() : openSearch());
$('#qs-back').onclick = () => closeSearch();
$('#qs-wrap').addEventListener('click', (e) => { if (e.target === e.currentTarget) closeSearch(); }); // over the rail
$('#qs-q').addEventListener('input', () => { qsSel = 0; renderSearch(); });
$('#qs-q').addEventListener('keydown', (e) => {
  const n = $('#qs-list').querySelectorAll('li[data-id]').length;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (n) qsSelect(qsSel + (e.key === 'ArrowDown' ? 1 : -1)); }
  else if (e.key === 'Enter') { e.preventDefault(); const li = $('#qs-list li.sel'); if (li) pickSearch(li.dataset.id); }
  else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeSearch(); }
});
$('#qs-list').addEventListener('click', (e) => { const li = e.target.closest('li[data-id]'); if (li) pickSearch(li.dataset.id); });
$('#qs-list').addEventListener('mousemove', (e) => {
  const li = e.target.closest('li[data-id]');
  if (!li) return;
  const k = [...$('#qs-list').querySelectorAll('li[data-id]')].indexOf(li);
  if (k !== qsSel) qsSelect(k);
});
$('#qs-rec').addEventListener('click', (e) => { const b = e.target.closest('button[data-id]'); if (b) pickSearch(b.dataset.id); });
listen('search', () => openSearch());

// grid view: the rail's width (dragged by its right edge) sets the avatar size, two columns always
const GRID_MIN = 76, GRID_MAX = 240;
let gripping = false;
let gridG = 30; // the avatar size of the grid view now
function gridSize(w) {
  w = Math.max(GRID_MIN, Math.min(GRID_MAX, Math.round(Number(w) || GRID_MIN)));
  const gap = Math.max(8, Math.round(w / 10));
  const g = Math.floor((w - gap - 2 * Math.max(6, gap * .6)) / 2); // room for the badges at the sides
  gridG = g;
  const b = document.body.style;
  if (b.getPropertyValue('--rw') !== w + 'px') { b.setProperty('--rw', w + 'px'); b.setProperty('--g', g + 'px'); b.setProperty('--gap', gap + 'px'); }
  return w;
}
$('#grip').addEventListener('pointerdown', (e) => {
  if (e.button !== 0 || railView() !== 'grid') return;
  e.preventDefault();
  const grip = $('#grip');
  grip.setPointerCapture(e.pointerId);
  gripping = true;
  document.body.classList.add('resizing');
  const x0 = e.clientX, w0 = $('#rail').getBoundingClientRect().width;
  let w = w0, raf = 0, done = false;
  const send = (done) => invoke('rail_resize', { width: w, done }).catch((err) => console.error(err));
  const move = (ev) => {
    w = gridSize(w0 + ev.clientX - x0);
    if (!raf) raf = requestAnimationFrame(() => { raf = 0; send(false); });
    moveIndicator();
  };
  // pointerup, pointercancel or a capture lost some other way: whichever comes first ends it
  const up = () => {
    if (done) return;
    done = true;
    grip.removeEventListener('pointermove', move);
    grip.removeEventListener('pointerup', up);
    grip.removeEventListener('pointercancel', up);
    grip.removeEventListener('lostpointercapture', up);
    cancelAnimationFrame(raf);
    gripping = false;
    document.body.classList.remove('resizing');
    state.settings = { ...state.settings, grid_width: w };
    send(true);
    renderRail(); // the badges follow the new avatar size
  };
  grip.addEventListener('pointermove', move);
  grip.addEventListener('pointerup', up);
  grip.addEventListener('pointercancel', up);
  grip.addEventListener('lostpointercapture', up);
});
// double click on the edge: back to the narrowest
$('#grip').addEventListener('dblclick', () => { gridSize(GRID_MIN); state.settings = { ...state.settings, grid_width: GRID_MIN }; invoke('rail_resize', { width: GRID_MIN, done: true }).catch(() => {}); });

const listening = [listen('state', (e) => queuePush(e.payload)), listen('avatars', (e) => gotAvatars(e.payload))];
listen('update-progress', (e) => {
  const bar = $('.progress span');
  if (!bar) return;
  const { done, total } = e.payload;
  bar.style.transform = `scaleX(${total ? Math.min(1, done / total).toFixed(3) : 0.5})`;
  if (total && done >= total) $('#f-ok').textContent = 'Устанавливается…';
});
// asked once both listen: a chat picture sent before that is in the answer, every one after it comes as an event
Promise.all(listening).then(() => invoke('get_state')).then(apply).catch((e) => console.error(e));
