// Hovi Space: smooth motion for the Gem Space page (both platforms; Android ships it as an asset).
// Gem Space itself swaps most of its windows, menus and messages in and out without any motion. This
// script watches the page and animates those changes from the outside, without touching Gem Space's
// layout or its own code:
//  - windows, menus, pickers, popups (Gem Space's and ours) open with a fade and a small scale from where
//    they were clicked, and close with a fade-out of a copy of their last picture (a "ghost");
//  - new messages slide up, emoji, stickers and GIFs pop in; new chats slide in at the top of the list;
//  - deleted messages and chats fade out and the rest of the list glides into the gap (FLIP);
//  - the selection fill, hovers and colours change with short transitions; buttons give under the finger.
// Every animation is a Web Animation with composite "add" for transforms, so it adds to whatever transform
// the element already has and leaves nothing behind when it ends. Nothing runs while the page is hidden
// (sleeping or background accounts), with the system's "reduce motion" setting, or after repeated errors.
(function () {
  'use strict';
  if (window.__hoviMotion || window.top !== window) return;
  window.__hoviMotion = true;

  var reduce = window.matchMedia ? matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };
  var EASE = 'cubic-bezier(.2,.8,.2,1)';
  var OUT = 'cubic-bezier(.4,0,1,1)';
  var SPRING = 'cubic-bezier(.34,1.5,.64,1)';
  var errors = 0;
  var lastInput = 0, lastScroll = 0, pointer = null, booted = 0;
  var GHOST = 'data-hovi-ghost';

  function now() { return performance.now(); }
  function off() { return reduce.matches || document.hidden || errors > 30 || !document.body; }
  // only the page the user is looking at and using animates: a background account gets no layout work
  function engaged() { return now() - lastInput < 180000 || (document.hasFocus && document.hasFocus()); }
  function vw() { return window.innerWidth || 1; }
  function vh() { return window.innerHeight || 1; }
  function guard(fn) {
    return function () { try { return fn.apply(this, arguments); } catch (e) { errors++; } };
  }
  function isEl(n) { return n && n.nodeType === 1; }
  function mine(n) { return n.hasAttribute && n.hasAttribute(GHOST); }

  // two animations per element: opacity replaces, transform adds to the element's own transform
  function play(el, from, opts) {
    if (!el.animate) return null;
    var dur = opts.duration || 220, easing = opts.easing || EASE, a = null;
    if (from.opacity != null) {
      var to = opts.toOpacity != null ? opts.toOpacity : 1;
      a = el.animate([{ opacity: from.opacity }, { opacity: to }], { duration: opts.fadeDuration || dur, easing: 'ease-out', fill: opts.fill || 'none', delay: opts.delay || 0 });
    }
    if (from.transform) {
      var k = [{ transform: from.transform, composite: 'add' }];
      if (from.mid) k.push({ transform: from.mid, composite: 'add', offset: 0.6 });
      k.push({ transform: opts.toTransform || 'translate(0,0)', composite: 'add' });
      a = el.animate(k, { duration: dur, easing: easing, fill: opts.fill || 'none', delay: opts.delay || 0 }) || a;
    }
    return a;
  }
  // scale s about the point (px, py) of the viewport, for an element whose transform origin is its centre
  function scaleFrom(r, px, py, s, extraY) {
    var dx = (px - (r.left + r.width / 2)) * (1 - s), dy = (py - (r.top + r.height / 2)) * (1 - s);
    return 'translate(' + dx.toFixed(1) + 'px,' + (dy + (extraY || 0)).toFixed(1) + 'px) scale(' + s + ')';
  }
  function busy(el) {
    try { return el.getAnimations && el.getAnimations().some(function (a) { return a.playState === 'running' && !a.__hovi; }); } catch (e) { return false; }
  }
  function visible(r) { return r.width > 0 && r.height > 0 && r.bottom > 0 && r.right > 0 && r.top < vh() && r.left < vw(); }

  // ---------- colours, hovers, selection: short transitions where Gem Space has none ----------
  function css() {
    if (document.getElementById('hovi-motion-css')) return;
    var st = document.createElement('style');
    st.id = 'hovi-motion-css';
    // :where() has no specificity, so any transition Gem Space sets itself still wins
    st.textContent = '@media (prefers-reduced-motion: no-preference){' +
      ':where(button,a,label,li,[role=button],[role=menuitem],[role=option],[role=tab],[role=row],[role=listitem],[role=checkbox],[role=radio],[role=switch],[data-test],[tabindex]){transition:background-color .18s ease,border-color .18s ease,box-shadow .2s ease,color .15s ease,opacity .18s ease}' +
      // a picked message or chat: its fill fades in (the class appears with the selection)
      ':where([aria-selected=true],[aria-checked=true],[aria-pressed=true],[class*=elected],[class*=ctive],[class*=ighlight],[class*=hecked]){transition:background-color .2s ease,border-color .2s ease,box-shadow .2s ease,color .15s ease}' +
      ':where(button,[role=button],[data-test],[tabindex]) :where(svg,svg *){transition:fill .18s ease,stroke .18s ease,color .15s ease}' +
      ':where(input,textarea,[contenteditable]){transition:background-color .18s ease,border-color .18s ease,box-shadow .2s ease}' +
      '[' + GHOST + ']{pointer-events:none!important;user-select:none!important}' +
      '}';
    (document.head || document.documentElement).appendChild(st);
  }

  // ---------- press: a button gives a little under the pointer and springs back ----------
  var pressed = null;
  var PRESS = 'button,[role=button],[role=menuitem],[role=option],[role=tab],[data-test=group-link],a[href],label';
  function press(e) {
    if (off() || e.button > 0) return;
    var t = e.target && e.target.closest ? e.target.closest(PRESS) : null;
    if (!t || t.closest('[contenteditable],input,textarea') || mine(t)) return;
    var r = t.getBoundingClientRect();
    if (r.width < 8 || r.width > 640 || r.height > 200) return;
    var s = Math.max(0.94, 1 - 5 / Math.max(r.width, r.height));
    release();
    var a = t.animate([{ transform: 'scale(1)', composite: 'add' }, { transform: 'scale(' + s.toFixed(3) + ')', composite: 'add' }], { duration: 110, easing: 'ease-out', fill: 'forwards' });
    a.__hovi = true;
    pressed = { el: t, a: a, s: s };
  }
  function release() {
    if (!pressed) return;
    var p = pressed; pressed = null;
    try {
      var b = p.el.animate([{ transform: 'scale(' + p.s.toFixed(3) + ')', composite: 'add' }, { transform: 'scale(1)', composite: 'add' }], { duration: 260, easing: SPRING });
      b.__hovi = true;
      p.a.cancel();
    } catch (e) { errors++; }
  }

  // ---------- what was where: rects remembered before a delete, for the ghost and the glide ----------
  // A message or chat is deleted after a click on it (its menu, «Выбрать» and ticks, the delete button), so
  // its rect and those of its neighbours are taken on every pointer press and on the context menu.
  var rects = new WeakMap();
  function snap(el, scroller) {
    var r = el.getBoundingClientRect();
    rects.set(el, { r: r, t: now(), sc: scroller, st: scroller ? scroller.scrollTop : 0 });
  }
  function scrollerOf(el) {
    for (var p = el.parentElement, i = 0; p && p !== document.body && i < 25; p = p.parentElement, i++) {
      if (p.scrollHeight > p.clientHeight + 2) {
        var o = getComputedStyle(p).overflowY;
        if (o === 'auto' || o === 'scroll' || o === 'overlay') return p;
      }
    }
    return null;
  }
  function remember(target) {
    if (!isEl(target)) return;
    var levels = 0;
    for (var el = target, i = 0; el && el.parentElement && el !== document.body && i < 12 && levels < 3; el = el.parentElement, i++) {
      var par = el.parentElement;
      if (par.childElementCount < 2) continue;
      var r = el.getBoundingClientRect();
      if (r.height > vh() * 0.6 || r.width < 120) continue;
      levels++;
      var sc = scrollerOf(el);
      var kids = par.children, n = 0;
      for (var k = 0; k < kids.length && n < 60; k++) {
        var kr = kids[k].getBoundingClientRect();
        if (kr.bottom < -200 || kr.top > vh() + 200) continue;
        rects.set(kids[k], { r: kr, t: now(), sc: sc, st: sc ? sc.scrollTop : 0 });
        n++;
      }
    }
  }
  function fresh(el) {
    var m = rects.get(el);
    if (!m || now() - m.t > 120000) return null;
    return m;
  }

  // ---------- windows, menus and popups ----------
  var live = []; // open overlays: {el, panel, r, pr, full}
  var ROLE = /^(dialog|alertdialog|menu|listbox|tooltip|presentation)$/;
  var NAME = /modal|popup|popover|dropdown|overlay|dialog|menu|picker|tooltip|toast|sheet|drawer|backdrop|portal|snackbar/i;
  function overlayOf(n) {
    var role = n.getAttribute('role') || '';
    var cls = typeof n.className === 'string' ? n.className : '';
    var atTop = n.parentElement === document.body || n.parentElement === document.documentElement;
    if (!atTop && !ROLE.test(role) && !n.hasAttribute('aria-modal') && !NAME.test(cls) && !NAME.test(n.getAttribute('data-test') || '')) return null;
    var cs = getComputedStyle(n);
    if (cs.display === 'none' || cs.visibility === 'hidden') return null;
    var fixed = cs.position === 'fixed' || cs.position === 'absolute' || cs.position === 'sticky';
    if (!fixed && !ROLE.test(role) && !n.hasAttribute('aria-modal')) {
      // a portal wrapper with no position of its own: the overlay is its first positioned child
      var c = n.firstElementChild;
      if (!c || !atTop) return null;
      var cc = getComputedStyle(c);
      if (cc.position !== 'fixed' && cc.position !== 'absolute') return null;
    }
    var r = n.getBoundingClientRect();
    if (r.width < 4 || r.height < 4) {
      var c2 = n.firstElementChild;
      if (!c2) return null;
      r = c2.getBoundingClientRect();
      if (r.width < 4 || r.height < 4) return null;
    }
    var full = r.width >= vw() * 0.9 && r.height >= vh() * 0.9;
    var panel = full ? panelIn(n) : n;
    return { el: n, panel: panel, full: full, r: r, pr: panel ? panel.getBoundingClientRect() : r };
  }
  // in a full-window overlay (backdrop + window), the window: the first box that does not cover the window
  function panelIn(root) {
    var q = [root], seen = 0;
    while (q.length && seen < 60) {
      var el = q.shift(); seen++;
      if (el !== root) {
        var r = el.getBoundingClientRect();
        if (r.width > 40 && r.height > 30 && !(r.width >= vw() * 0.9 && r.height >= vh() * 0.9)) return el;
      }
      for (var c = el.firstElementChild; c; c = c.nextElementSibling) q.push(c);
    }
    return null;
  }
  function openOverlay(o) {
    if (busy(o.el) || (o.panel && busy(o.panel))) { track(o); return; }
    var near = pointer && now() - pointer.t < 1500;
    if (o.full) {
      play(o.el, { opacity: 0 }, { duration: 200 });
      if (o.panel) {
        var pr = o.pr;
        var tr = near ? scaleFrom(pr, pointer.x, pointer.y, 0.94, 0) : 'translateY(14px) scale(.96)';
        play(o.panel, { transform: tr }, { duration: 300, easing: EASE });
      }
    } else {
      var r = o.r;
      var close = near && pointer.x > r.left - 160 && pointer.x < r.right + 160 && pointer.y > r.top - 160 && pointer.y < r.bottom + 160;
      // a menu grows out of the point it was opened from; a toast or a bar rises from below
      var from = close ? scaleFrom(r, pointer.x, pointer.y, 0.9, 0) : (r.top > vh() / 2 ? 'translateY(12px) scale(.97)' : 'translateY(-8px) scale(.97)');
      play(o.el, { opacity: 0, transform: from }, { duration: 220, fadeDuration: 150, easing: EASE });
    }
    track(o);
  }
  function track(o) {
    live.push(o);
    if (live.length > 20) live.shift();
  }
  function refreshLive() {
    for (var i = live.length - 1; i >= 0; i--) {
      var o = live[i];
      if (!o.el.isConnected) { live.splice(i, 1); continue; }
      o.r = o.el.getBoundingClientRect();
      if (o.panel && o.panel.isConnected) o.pr = o.panel.getBoundingClientRect();
    }
  }

  // ---------- ghosts: a copy of what was just removed, fading out where it stood ----------
  var ghosts = 0;
  // `into`: a list item's copy stays in its list, so the list's own styles still dress it
  function ghost(src, r, clip, opts, into) {
    if (ghosts > 6 || !visible(r)) return null;
    if (src.querySelector && src.querySelectorAll('*').length > 2500) return null;
    // the copy itself is the ghost (no wrapper), so selectors like ".list > .item" still dress it
    var box = src.cloneNode(true);
    box.removeAttribute('id');
    box.querySelectorAll('[id]').forEach(function (x) { x.removeAttribute('id'); });
    box.setAttribute(GHOST, '');
    box.setAttribute('aria-hidden', 'true');
    box.inert = true;
    var clipCss = 'none';
    if (clip) {
      // a list item never fades out over the header or the input field around its list
      var c = clip.getBoundingClientRect();
      clipCss = 'inset(' + Math.max(0, c.top - r.top) + 'px ' + Math.max(0, r.right - c.right) + 'px ' + Math.max(0, r.bottom - c.bottom) + 'px ' + Math.max(0, c.left - r.left) + 'px)';
    }
    var s = box.style;
    function set(k, v) { s.setProperty(k, v, 'important'); }
    set('position', 'fixed'); set('left', r.left + 'px'); set('top', r.top + 'px'); set('right', 'auto'); set('bottom', 'auto');
    set('width', r.width + 'px'); set('height', r.height + 'px'); set('margin', '0'); set('visibility', 'visible');
    // not !important: an important declaration would beat the fade-out animation itself
    s.transform = 'none'; s.animation = 'none'; s.transition = 'none'; s.opacity = '1';
    set('box-sizing', 'border-box'); set('z-index', '2147483600'); set('pointer-events', 'none'); set('clip-path', clipCss);
    set('max-width', 'none'); set('max-height', 'none');
    var host = into && into.isConnected ? into : document.body;
    host.appendChild(box);
    if (host !== document.body) {
      // a transformed list makes "fixed" relative to itself: move the copy to where the item really was
      var got = box.getBoundingClientRect();
      if (Math.abs(got.left - r.left) > 0.5 || Math.abs(got.top - r.top) > 0.5) {
        set('left', (2 * r.left - got.left) + 'px'); set('top', (2 * r.top - got.top) + 'px');
      }
    }
    ghosts++;
    var a = play(box, { opacity: 1, transform: 'translate(0,0)' }, { duration: opts.duration, fadeDuration: opts.duration, easing: opts.easing || OUT, toOpacity: 0, toTransform: opts.to, fill: 'forwards' });
    var done = function () { if (box.parentNode) box.parentNode.removeChild(box); ghosts--; };
    if (a) { a.onfinish = done; a.oncancel = done; }
    setTimeout(function () { if (box.parentNode) done(); }, opts.duration + 400);
    return box;
  }
  function closeOverlay(o) {
    if (o.full) {
      var g = ghost(o.el, o.r, null, { duration: 170, to: 'translate(0,0)' });
      if (g && o.panel && o.pr) {
        // the window inside shrinks a little as it fades with its backdrop
        var idx = path(o.el, o.panel);
        var inner = idx && follow(g, idx);
        if (inner) play(inner, { transform: 'translate(0,0)' }, { duration: 170, easing: OUT, toTransform: 'translateY(8px) scale(.96)', fill: 'forwards' });
      }
    } else {
      var sc = pointer && now() - pointer.t < 800 ? scaleFrom(o.r, (o.r.left + o.r.right) / 2, o.r.top, 0.95, 0) : 'translateY(6px) scale(.97)';
      ghost(o.el, o.r, null, { duration: 140, to: sc });
    }
  }
  function path(root, el) {
    var idx = [];
    for (var n = el; n && n !== root; n = n.parentElement) {
      var i = 0; for (var p = n.previousElementSibling; p; p = p.previousElementSibling) i++;
      idx.unshift(i);
      if (idx.length > 30) return null;
    }
    return n === root ? idx : null;
  }
  function follow(root, idx) {
    var n = root;
    for (var i = 0; i < idx.length && n; i++) n = n.children[idx[i]];
    return n;
  }

  // ---------- lists: new messages and chats in, deleted ones out ----------
  var noisy = new WeakMap(); // parent -> {t, n}: a list that re-renders all the time is left alone
  function tooNoisy(par) {
    var m = noisy.get(par), t = now();
    if (!m || t - m.t > 1500) { noisy.set(par, { t: t, n: 1 }); return false; }
    m.n++;
    return m.n > 6;
  }
  var EMOJI = /^[\s‍️⃣\p{Extended_Pictographic}\p{Emoji_Modifier}\p{Regional_Indicator}0-9:.]*$/u;
  function mediaOnly(n) {
    var txt = (n.textContent || '').replace(/\d{1,2}:\d{2}/g, '').trim();
    if (!txt || EMOJI.test(txt)) {
      var m = n.querySelector('img,video,canvas,svg,picture,[style*="background-image"]');
      if (m) {
        var r = m.getBoundingClientRect();
        if (r.width >= 48 && r.height >= 48) return true;
      }
      if (txt && txt.length <= 16) return true; // a message of only emoji
    }
    return false;
  }
  function addItem(n, par, index, count) {
    var r = n.getBoundingClientRect();
    if (!visible(r) || r.height < 8 || r.height > vh() * 0.7) return;
    if (busy(n)) return;
    var sc = scrollerOf(n);
    if (sc && now() - lastScroll < 250) return; // virtual lists put rows in while scrolling: not news
    var atEnd = index >= count - 2, atStart = index === 0;
    if (!atEnd && !atStart) {
      // something showing up in the middle: a reply bar, an attachment, a tick of «Выбрать»
      if (r.width <= 48 && r.height <= 48) play(n, { opacity: 0, transform: 'scale(.4)' }, { duration: 300, easing: SPRING, fadeDuration: 140 });
      else play(n, { opacity: 0, transform: 'translateY(6px)' }, { duration: 220 });
      return;
    }
    if (mediaOnly(n)) {
      // emoji, a sticker, a GIF: a pop from its own corner
      var right = sc ? (r.left + r.width / 2) > (sc.getBoundingClientRect().left + sc.clientWidth / 2) : false;
      var px = right ? r.right : r.left, py = r.bottom;
      play(n, { opacity: 0, transform: scaleFrom(r, px, py, 0.5, 0), mid: scaleFrom(r, px, py, 1.06, 0) }, { duration: 420, easing: 'cubic-bezier(.2,.9,.3,1)', fadeDuration: 160 });
    } else if (atStart && !atEnd) {
      play(n, { opacity: 0, transform: 'translateY(-10px)' }, { duration: 260 });
    } else {
      play(n, { opacity: 0, transform: 'translateY(16px) scale(.98)' }, { duration: 280, fadeDuration: 180 });
    }
  }
  function addOther(n) {
    var r = n.getBoundingClientRect();
    if (!visible(r) || r.height < 6) return;
    if (busy(n)) return;
    if (r.width >= vw() * 0.5 && r.height >= vh() * 0.5) {
      // a whole new view (another chat, a settings page): a quick cross-fade
      play(n, { opacity: 0, transform: 'translateY(6px)' }, { duration: 220, fadeDuration: 160 });
    } else if (r.width <= 48 && r.height <= 48) {
      play(n, { opacity: 0, transform: 'scale(.5)' }, { duration: 280, easing: SPRING, fadeDuration: 120 });
    } else {
      play(n, { opacity: 0, transform: 'translateY(6px)' }, { duration: 200, fadeDuration: 150 });
    }
  }
  function removeItem(n, par, before) {
    var m = fresh(n);
    if (!m) return false;
    if (m.sc && Math.abs(m.sc.scrollTop - m.st) > 4 && now() - lastScroll < 300) return false;
    var r = m.r;
    if (r.height > vh() * 0.6) return false;
    ghost(n, r, m.sc, { duration: 200, to: 'scale(.92)' }, par);
    // the rest of the list glides into the gap instead of jumping
    if (!par || !par.isConnected) return true;
    var kids = par.children, moved = 0;
    for (var i = 0; i < kids.length && moved < 60; i++) {
      var k = kids[i], km = rects.get(k);
      if (!km || mine(k)) continue;
      var nr = k.getBoundingClientRect();
      var dy = km.r.top - nr.top, dx = km.r.left - nr.left;
      if (Math.abs(dy) < 1 && Math.abs(dx) < 1) continue;
      if (Math.abs(dy) > vh()) continue;
      play(k, { transform: 'translate(' + dx.toFixed(1) + 'px,' + dy.toFixed(1) + 'px)' }, { duration: 260, easing: EASE });
      km.r = nr; km.t = now();
      moved++;
    }
    return true;
  }

  // ---------- the watcher ----------
  var added = [], removed = [], queued = false;
  // parent -> when a child of it was really removed: an element put in its place right then is a
  // replacement (a sent message coming back from the server, a redrawn row), not something new
  var cut = new WeakMap();
  var mo = new MutationObserver(guard(function (recs) {
    if (off() || !engaged()) { added.length = 0; removed.length = 0; return; }
    for (var i = 0; i < recs.length; i++) {
      var rec = recs[i];
      if (rec.type !== 'childList') continue;
      for (var j = 0; j < rec.addedNodes.length; j++) { var a = rec.addedNodes[j]; if (isEl(a) && !mine(a)) added.push(a); }
      for (var k = 0; k < rec.removedNodes.length; k++) {
        var d = rec.removedNodes[k];
        if (!isEl(d) || mine(d)) continue;
        // the ghost needs the picture of the moment it left: take it now, before the next frame
        var o = null;
        for (var x = 0; x < live.length; x++) if (live[x].el === d || d.contains(live[x].el)) { o = live[x]; break; }
        removed.push({ n: d, par: rec.target, o: o });
        if (!d.isConnected) cut.set(rec.target, now());
      }
    }
    if (added.length > 400) added.length = 0;
    if (!queued && (added.length || removed.length)) { queued = true; requestAnimationFrame(flush); }
    // removals are drawn now: in the next frame the list would already have closed the gap
    if (removed.length) flushRemoved();
  }));
  var flushRemoved = guard(function () {
    var list = removed; removed = [];
    var byPar = new Map();
    // counted first: several rows of one list gone at once (another chat opened, a list redrawn) get no ghosts
    for (var j = 0; j < list.length; j++) {
      if (list[j].o || list[j].n.isConnected) continue;
      byPar.set(list[j].par, (byPar.get(list[j].par) || 0) + 1);
    }
    for (var i = 0; i < list.length; i++) {
      var it = list[i];
      if (it.n.isConnected) continue; // moved, not removed
      if (it.o) {
        for (var x = live.length - 1; x >= 0; x--) if (live[x] === it.o) live.splice(x, 1);
        closeOverlay(it.o);
        continue;
      }
      if (byPar.get(it.par) > 3) continue;
      removeItem(it.n, it.par);
    }
  });
  var flush = guard(function () {
    queued = false;
    var list = added; added = [];
    if (off() || !list.length) return;
    if (now() - booted < 2500) return; // the first paint of the page
    var set = new Set(list), perPar = new Map();
    // only the outermost new element animates; its new children come with it
    var top = list.filter(function (n) {
      if (!n.isConnected || !n.parentElement) return false;
      for (var p = n.parentElement, i = 0; p && i < 40; p = p.parentElement, i++) if (set.has(p)) return false;
      return true;
    });
    top.forEach(function (n) { var p = n.parentElement; perPar.set(p, (perPar.get(p) || 0) + 1); });
    var done = 0;
    for (var i = 0; i < top.length && done < 24; i++) {
      var n = top[i], par = n.parentElement;
      if (n.tagName === 'SCRIPT' || n.tagName === 'STYLE' || n.tagName === 'LINK' || n.tagName === 'META') continue;
      var o = overlayOf(n);
      if (o) { openOverlay(o); done++; continue; }
      if (perPar.get(par) > 3 && par !== document.body) continue; // a batch: a list loaded or redrawn, not news
      if (tooNoisy(par)) continue;
      if (now() - (cut.get(par) || -1e9) < 120 && !(fresh(n))) continue;
      var kids = par.children, count = kids.length, index = Array.prototype.indexOf.call(kids, n);
      if (count >= 3) addItem(n, par, index, count); else addOther(n);
      done++;
    }
  });

  function input(e) {
    lastInput = now();
    if (e.type === 'pointerdown' || e.type === 'contextmenu') {
      pointer = { x: e.clientX, y: e.clientY, t: now() };
      if (!off()) { refreshLive(); remember(e.target); }
      if (e.type === 'pointerdown') press(e);
    } else if (e.type === 'keydown' && !off()) {
      // typing in a field changes no list: no layout work for every key
      var t = e.target;
      if (isEl(t) && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
      refreshLive();
      if (document.activeElement && document.activeElement !== document.body) remember(document.activeElement);
    }
  }

  function start() {
    if (!document.body) { document.addEventListener('DOMContentLoaded', start, { once: true }); return; }
    booted = now();
    css();
    ['pointerdown', 'contextmenu', 'keydown'].forEach(function (t) { window.addEventListener(t, guard(input), true); });
    ['pointerup', 'pointercancel', 'dragstart'].forEach(function (t) { window.addEventListener(t, guard(release), true); });
    // the user's own scrolling (the page scrolling itself to a new message does not count)
    ['wheel', 'touchmove'].forEach(function (t) { window.addEventListener(t, function () { lastScroll = now(); }, { capture: true, passive: true }); });
    var on = false;
    function watch() {
      var want = !document.hidden && !reduce.matches;
      if (want && !on) { mo.observe(document.body, { childList: true, subtree: true }); on = true; booted = Math.max(booted, now() - 2000); }
      else if (!want && on) { mo.disconnect(); added.length = 0; removed.length = 0; on = false; }
    }
    document.addEventListener('visibilitychange', watch);
    if (reduce.addEventListener) reduce.addEventListener('change', watch);
    watch();
  }
  start();
})();
