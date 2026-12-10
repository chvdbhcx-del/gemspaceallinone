// Hovi Space: "Переслать без имени", as Telegram's "hide sender name". A menu item next to Gem Space's own
// "Переслать" in a message's menu opens a dialog to pick chats of this account (all personal chats in one
// click); the message then goes to them as a NEW message from this account, without the "Переслано от ..."
// header, one chat at a time. Gem Space's own forward has no "hide sender" option, so the content is sent
// again the way Gem Space itself sends a message (its own messaging service, with the same text or the same
// already uploaded file), never by typing or by new uploads.
// Ban safety comes first: only chats that already have messages, never channels, bots or new contacts; a
// random pause between messages, a longer break after every few, a limit per hour and per day for the
// account (shared with the broadcast, counted by Hovi Space), it stops at once on any limit or spam answer
// from Gem Space and after two failures in a row, and the user can stop it at any moment.
// It relies on Gem Space's webpack bundle (its messaging service and stores) and data-test="menu-item-forward";
// if those change, the item simply does not show.
(function () {
  if (window.__hoviForward) return;
  window.__hoviForward = true;
  if (!/(^|\.)gemspace\.com$/.test(location.hostname)) return;

  // the limits, as Hovi Space gives them with the menus' data (__hoviMeta(...).send)
  var S = { limit: 50, min: 25, max: 70, today: 0, recent: [], hour: 30, every: 10, rest_min: 180, rest_max: 360, warned: false };
  var prevMeta = window.__hoviMeta;
  window.__hoviMeta = function (m) {
    if (prevMeta) { try { prevMeta(m); } catch (e) {} }
    var s = m && m.send;
    if (s && typeof s === 'object') {
      for (var k in S) if (Object.prototype.hasOwnProperty.call(s, k)) S[k] = s[k];
      if (!Array.isArray(S.recent)) S.recent = [];
    }
  };
  function edit(e) {
    try { if (window.__gemspaceMeta) window.__gemspaceMeta(e); } catch (_) {}
  }
  function ui() { return window.__hoviUi; }
  function toast(m) { if (ui()) ui().toast(m); }

  // ---------- Gem Space's own services, from its webpack bundle ----------

  var GD = null; // the app's services: messaging, app (popups)...
  var ROOT = null; // the stores: GroupsStore, UsersStore...
  var tried = 0;
  function internals() {
    if (GD && ROOT) return true;
    if (tried > 5) return false;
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
    return !!(GD && ROOT);
  }

  // what happens to the messages we send: Gem Space hands the server's answer to these two
  var pending = {}; // clientUuid -> function (ok, code)
  var grab = null; // set while our menu item asks Gem Space's "Переслать" which message it is for
  function hook() {
    var m = GD.messaging;
    if (!m.__hovi) {
      m.__hovi = true;
      var upd = m.updateOldOrFakeMessages;
      m.updateOldOrFakeMessages = function (a) {
        try {
          (a && a.messages || []).forEach(function (x) { var f = x && pending[x.clientUuid]; if (f) f(true, ''); });
        } catch (e) {}
        return upd.apply(this, arguments);
      };
      var her = m.handleMessageError;
      m.handleMessageError = function (a) {
        try {
          var f = a && a.message && pending[a.message.clientUuid];
          if (f) f(false, String((a.error && (a.error.message || a.error.code)) || 'ошибка'));
        } catch (e) {}
        return her.apply(this, arguments);
      };
    }
    var app = GD.app;
    if (!app.__hovi) {
      app.__hovi = true;
      var open = app.openPopup;
      app.openPopup = function (c, o) {
        var p = o && o.params;
        if (grab && p && p.groupId && p.messageIds && p.messageIds.length) {
          var g = grab;
          grab = null;
          try { g(p.groupId, p.messageIds[0]); } catch (e) {}
          return undefined;
        }
        return open.apply(this, arguments);
      };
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
        out.push({ id: get(g, 'id'), name: name.slice(0, 80), p2p: p2p, last: last });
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

  function dialog(msg, groupId) {
    var U = ui();
    if (!U) return;
    var json = contentOf(msg);
    if (!json) return toast('Такое сообщение нельзя переслать без имени');
    if (run && !run.done) return toast('Предыдущая пересылка ещё идёт');
    var all = chats(groupId);
    var pv = preview(msg, json);
    var picked = {};
    var q = '';
    css();
    U.modal(function (box, close) {
      var esc = U.esc;
      var nP = all.filter(function (c) { return c.p2p; }).length, nG = all.length - nP;
      box.classList.add('hvf-modal');
      box.innerHTML = '<h3>Переслать без имени</h3>' +
        '<p class="hovi-hint">Уйдёт новым сообщением от этого аккаунта, без «Переслано от». По одному чату, с паузами.</p>' +
        '<div class="hvf-prev"><b>' + esc(pv.kind) + '</b>' + (pv.text ? '<span></span>' : '') + '</div>' +
        '<div class="hvf-chips"><button type="button" class="hvf-chip" data-k="p2p">Все личные · ' + nP + '</button>' +
        (nG ? '<button type="button" class="hvf-chip" data-k="group">Все группы · ' + nG + '</button>' : '') +
        '<button type="button" class="hovi-btn link hvf-none" hidden>Снять все</button></div>' +
        '<input type="text" class="hvf-q" placeholder="Найти чат" autocomplete="off" spellcheck="false">' +
        '<div class="hvf-list"></div>' +
        '<p class="hovi-hint hvf-safe"></p>' +
        (S.warned ? '' : '<div class="hvf-warn"><b>Риск блокировки.</b> Правила Gem Space запрещают массовые рассылки, за спам аккаунт могут заблокировать. ' +
          'Пересылайте тем, кто ждёт сообщения, а не всем подряд, и сначала попробуйте на паре своих чатов.' +
          '<label class="hvf-ok"><input type="checkbox"> Понимаю риск</label></div>');
      if (pv.text) box.querySelector('.hvf-prev span').textContent = pv.text;
      var list = box.querySelector('.hvf-list');
      var safe = box.querySelector('.hvf-safe');
      var warnOk = box.querySelector('.hvf-ok input');
      var go;
      function count() { return Object.keys(picked).length; }
      function draw() {
        var qq = q.trim().toLowerCase();
        var shown = all.filter(function (c) { return !qq || c.name.toLowerCase().indexOf(qq) >= 0; });
        list.innerHTML = shown.length ? '' : '<div class="hovi-empty">' + (all.length ? 'Ничего не найдено' : 'Нет чатов, куда можно переслать') + '</div>';
        shown.slice(0, 500).forEach(function (c) {
          var row = document.createElement('label');
          row.className = 'hovi-row hvf-row';
          row.innerHTML = '<input type="checkbox"><span class="hovi-grow"><b></b></span><small>' + (c.p2p ? 'личный' : 'группа') + '</small>';
          row.querySelector('b').textContent = c.name;
          var cb = row.querySelector('input');
          cb.checked = !!picked[c.id];
          cb.addEventListener('change', function () { if (cb.checked) picked[c.id] = c; else delete picked[c.id]; sum(); });
          list.appendChild(row);
        });
        sum();
      }
      function sum() {
        var n = count(), l = left();
        box.querySelectorAll('.hvf-chip').forEach(function (b) {
          var keys = all.filter(function (c) { return c.p2p === (b.getAttribute('data-k') === 'p2p'); });
          b.classList.toggle('on', keys.length > 0 && keys.every(function (c) { return picked[c.id]; }));
        });
        box.querySelector('.hvf-none').hidden = !n;
        var avg = (S.min + S.max) / 2;
        var mins = Math.ceil(Math.min(n, l) * avg / 60 + Math.floor(Math.min(n, l) / S.every) * (S.rest_min + S.rest_max) / 120);
        safe.textContent = 'Пауза ' + S.min + '–' + S.max + ' сек, после каждых ' + S.every + ' перерыв ' + Math.round(S.rest_min / 60) + '–' + Math.round(S.rest_max / 60) +
          ' мин, не больше ' + S.hour + ' в час и ' + S.limit + ' в день с аккаунта. Сегодня можно ещё ' + l + '.' +
          (n > l ? ' Уйдёт только ' + l + ' из ' + n + ', остальные пропущу.' : '') +
          (n && l ? ' Займёт примерно ' + (mins >= 60 ? Math.floor(mins / 60) + ' ч ' + (mins % 60) + ' мин' : mins + ' мин') + '.' : '');
        if (go) {
          go.textContent = n ? 'Переслать (' + Math.min(n, l) + ')' : 'Переслать';
          go.disabled = !n || !l || (warnOk && !warnOk.checked);
        }
      }
      box.querySelectorAll('.hvf-chip').forEach(function (b) {
        b.addEventListener('click', function () {
          var p2p = b.getAttribute('data-k') === 'p2p';
          var on = b.classList.contains('on');
          all.forEach(function (c) { if (c.p2p === p2p) { if (on) delete picked[c.id]; else picked[c.id] = c; } });
          draw();
        });
      });
      box.querySelector('.hvf-none').addEventListener('click', function () { picked = {}; draw(); });
      box.querySelector('.hvf-q').addEventListener('input', function (e) { q = e.target.value; draw(); });
      if (warnOk) warnOk.addEventListener('change', sum);
      U.buttons(box, [
        { title: 'Отмена', onClick: close },
        { title: 'Переслать', kind: 'primary', onClick: function () {
          var n = count();
          if (!n || !left() || (warnOk && !warnOk.checked)) return;
          if (warnOk) { S.warned = true; edit({ warned: true }); }
          var order = all.filter(function (c) { return picked[c.id]; });
          close();
          start(json, pv, order);
        } },
      ]);
      go = box.querySelector('.hovi-btn.primary');
      draw();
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

  async function start(json, pv, order) {
    var r = run = { items: order.map(function (c) { return { id: c.id, name: c.name, status: 'wait', error: '' }; }), pv: pv, i: 0, stop: false, done: false, reason: '', nextAt: 0, note: '', open: false };
    edit({ busy: true });
    bar();
    var fails = 0, sent = 0, deferred = {};
    try {
      for (; r.i < r.items.length && !r.stop; r.i++) {
        var it = r.items[r.i];
        if (!left()) { it.status = 'skip'; it.error = 'Дневной лимит аккаунта'; continue; }
        var w = hourWait(Date.now());
        if (w > 0) {
          r.note = 'Лимит ' + S.hour + ' в час, продолжу в ' + clock(w);
          await sleep(r, w);
          r.note = '';
          if (r.stop) break;
        }
        // the chat the user has open now: Gem Space would clear its message field, so it goes last
        if (ROOT.GroupsStore.activeGroupId === it.id) {
          if (!deferred[it.id] && r.i < r.items.length - 1) { deferred[it.id] = 1; r.items.push(r.items.splice(r.i, 1)[0]); r.i--; continue; }
          it.status = 'skip'; it.error = 'Чат был открыт у вас'; continue;
        }
        it.status = 'sending'; bar();
        var res = await sendOne(it.id, json);
        if (res.ok) {
          it.status = 'ok'; fails = 0; sent++;
          S.today++; S.recent.push(Date.now());
          edit({ sent: true });
        } else {
          var code = res.code;
          it.status = 'err';
          if (/^NO_RIGHTS/.test(code) || CHAT_ONLY.test(code)) {
            it.error = 'Нельзя писать в этот чат';
          } else if (/^E_/.test(code)) {
            it.error = why(code);
            r.stop = true;
            r.reason = why(code) + '. Пересылка остановлена, чтобы не рисковать аккаунтом.';
          } else {
            it.error = code === 'TIMEOUT' ? 'Gem Space не ответил' : 'Не отправлено';
            if (++fails >= 2) { r.stop = true; r.reason = 'Две ошибки подряд, пересылка остановлена. Проверьте аккаунт и связь.'; }
          }
        }
        bar();
        if (r.stop || r.i >= r.items.length - 1) break;
        var ms = res.ok ? rand(S.min, S.max) : 5000;
        if (res.ok && sent % S.every === 0) { ms += rand(S.rest_min, S.rest_max); r.note = 'Перерыв после ' + sent + ' сообщений'; }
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

  function bar() {
    var U = ui();
    var el = document.querySelector('.hvf-bar');
    if (!run) { if (el) el.remove(); return; }
    css();
    if (!el) {
      el = document.createElement('div');
      el.className = 'hvf-bar';
      el.setAttribute('data-hovi', '1');
      document.body.appendChild(el);
    }
    var items = run.items, total = items.length;
    var n = function (s) { return items.filter(function (x) { return x.status === s; }).length; };
    var ok = n('ok'), bad = n('err'), skip = n('skip');
    var wait = run.nextAt ? Math.max(0, Math.ceil((run.nextAt - Date.now()) / 1000)) : 0;
    var line = run.done
      ? 'Готово: отправлено ' + ok + ' из ' + total + (bad ? ', ошибок ' + bad : '') + (skip ? ', пропущено ' + skip : '')
      : 'Отправлено ' + ok + ' из ' + total + (bad ? ', ошибок ' + bad : '') +
        (run.note ? ' · ' + run.note : '') + (wait ? ' · следующее через ' + (wait >= 120 ? Math.ceil(wait / 60) + ' мин' : wait + ' с') : ' · отправляется…');
    var esc = U ? U.esc : String;
    el.innerHTML = '<div class="hvf-head"><span class="hvf-tt"><b>Пересылка без имени</b><small></small></span>' +
      (run.done ? '<button type="button" class="hovi-btn hvf-close">Закрыть</button>' : '<button type="button" class="hovi-btn hvf-stop">Стоп</button>') + '</div>' +
      '<div class="hvf-prog">' + [['ok', ok], ['bad', bad], ['skip', skip]].map(function (x) { return x[1] ? '<span class="' + x[0] + '" style="width:' + (x[1] / total * 100) + '%"></span>' : ''; }).join('') + '</div>' +
      (run.reason ? '<div class="hvf-reason"></div>' : '') +
      '<button type="button" class="hovi-btn link hvf-more">' + (run.open ? 'Скрыть список' : 'Показать список') + '</button>' +
      (run.open ? '<div class="hvf-items">' + items.map(function (x) {
        return '<div class="hvf-it ' + x.status + '"><i>' + ({ ok: '✓', err: '!', skip: '–', sending: '…', wait: '' }[x.status]) + '</i><span>' + esc(x.name) + '</span>' + (x.error ? '<small>' + esc(x.error) + '</small>' : '') + '</div>';
      }).join('') + '</div>' : '');
    el.querySelector('small').textContent = line;
    if (run.reason) el.querySelector('.hvf-reason').textContent = run.reason;
    var stop = el.querySelector('.hvf-stop');
    if (stop) stop.addEventListener('click', function () { run.stop = true; run.reason = 'Остановлено вами'; bar(); });
    var cl = el.querySelector('.hvf-close');
    if (cl) cl.addEventListener('click', function () { run = null; bar(); });
    el.querySelector('.hvf-more').addEventListener('click', function () { run.open = !run.open; bar(); });
  }
  // the page is closed or reloaded in the middle: Hovi Space may put the account to sleep again
  window.addEventListener('pagehide', function () { if (run && !run.done) edit({ busy: false }); });

  function css() {
    if (ui()) ui().css();
    if (document.getElementById('hovi-fwd-css')) return;
    var st = document.createElement('style');
    st.id = 'hovi-fwd-css';
    st.textContent = [
      '.hvf-modal{width:min(520px,94vw)}',
      '.hvf-prev{margin:0 0 12px;padding:10px 12px;border-left:3px solid var(--brand-secondary-40,#8c6df2);border-radius:4px 8px 8px 4px;background:var(--base-17,#f3f3f3);',
      'font:var(--font-subtitle-4,13px/18px Roboto,Arial,sans-serif)}',
      '.hvf-prev b{display:block;color:var(--brand-secondary-40,#8c6df2)}',
      '.hvf-prev span{display:block;max-height:54px;overflow:hidden;white-space:pre-wrap;word-break:break-word}',
      '.hvf-chips{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin:0 0 8px}',
      '.hvf-chip{height:32px;padding:0 12px;border:1px solid var(--base-30,#e7e6e8);border-radius:16px;background:none;color:inherit;font:var(--font-subtitle-3,500 13px/18px Roboto,Arial,sans-serif);cursor:pointer}',
      '.hvf-chip:hover{background:var(--base-17,#f3f3f3)}',
      '.hvf-chip.on{border-color:var(--brand-secondary-40,#8c6df2);background:var(--brand-secondary-40,#8c6df2);color:#fff}',
      '.hvf-list{max-height:min(320px,40vh);overflow:auto;margin:8px -8px 4px}',
      '.hvf-row{display:flex !important;align-items:center;gap:10px;cursor:pointer;margin:0 !important;color:inherit !important;font:inherit !important}',
      '.hovi-modal .hvf-row input,.hovi-modal .hvf-ok input{flex-shrink:0;width:18px !important;height:18px;margin:0;padding:0 !important;accent-color:var(--brand-secondary-40,#8c6df2);cursor:pointer}',
      '.hvf-row b{font-weight:400 !important}',
      '.hvf-row small{color:var(--base-80,#65636b)}',
      '.hvf-safe{margin-top:10px !important}',
      '.hvf-warn{margin-top:8px;padding:10px 12px;border-radius:8px;background:#ffa72622;font:var(--font-subtitle-4,13px/18px Roboto,Arial,sans-serif)}',
      '.hvf-ok{display:flex !important;align-items:center;gap:8px;margin:8px 0 0 !important;color:inherit !important;cursor:pointer}',
      
      '.hovi-btn:disabled{opacity:.45;cursor:default}',
      '.hvf-bar{position:fixed;top:72px;right:16px;z-index:2147482999;box-sizing:border-box;width:min(360px,calc(100vw - 32px));padding:12px 14px;border-radius:12px;',
      'background:var(--base-10,#fafafa);color:var(--base-110,#1f1f21);border:1px solid var(--base-30,#e7e6e8);box-shadow:var(--box-shadow-popover,0 10px 40px #0000001a);',
      'font:var(--font-subtitle-4,13px/18px Roboto,Arial,sans-serif)}',
      '.hvf-head{display:flex;align-items:center;gap:10px}',
      '.hvf-tt{flex:1;min-width:0}',
      '.hvf-tt b{display:block;font:var(--font-body-2,500 15px/22px Roboto,Arial,sans-serif)}',
      '.hvf-tt small{display:block;color:var(--base-80,#65636b)}',
      '.hvf-prog{display:flex;height:4px;margin:10px 0 4px;border-radius:2px;overflow:hidden;background:var(--base-20,#edecee)}',
      '.hvf-prog .ok{background:#43a047}.hvf-prog .bad{background:#e34646}.hvf-prog .skip{background:#9e9e9e}',
      '.hvf-reason{margin:6px 0;color:var(--danger-40,#e34646)}',
      '.hvf-more{height:28px;padding:0 !important}',
      '.hvf-items{max-height:220px;overflow:auto}',
      '.hvf-it{display:flex;align-items:baseline;gap:6px;padding:2px 0}',
      '.hvf-it i{width:14px;font-style:normal;text-align:center}',
      '.hvf-it span{flex-shrink:0;max-width:55%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.hvf-it small{color:var(--base-80,#65636b);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.hvf-it.ok i{color:#43a047}.hvf-it.err i,.hvf-it.err small{color:#e34646}',
    ].join('');
    (document.head || document.documentElement).appendChild(st);
  }

  // ---------- our item in a message's menu, next to Gem Space's own "Переслать" ----------

  function addItem(fwd) {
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
      if (!internals()) return toast('Эта версия Gem Space не поддерживает пересылку без имени');
      // Gem Space's own "Переслать" knows the message: its window is caught before it opens (hook)
      grab = function (groupId, messageId) {
        var g = ROOT.GroupsStore.getGroupById(groupId);
        var msg = g && g.messagesStore && g.messagesStore.getMessageById(messageId);
        if (!msg) return toast('Сообщение не найдено');
        setTimeout(function () { dialog(msg, groupId); }, 0);
      };
      try { fwd.click(); } catch (_) {}
      setTimeout(function () {
        if (grab) { grab = null; toast('Не удалось взять сообщение'); }
      }, 400);
    });
    fwd.after(b);
  }
  function scan() {
    timer = null;
    var list = document.querySelectorAll('[data-test="menu-item-forward"]');
    for (var i = 0; i < list.length; i++) addItem(list[i]);
  }
  var timer = null;
  function soon() { if (!timer) timer = setTimeout(scan, 40); }
  function boot() {
    try {
      new MutationObserver(function (l) {
        for (var i = 0; i < l.length; i++) if (l[i].addedNodes.length) return soon();
      }).observe(document.body, { childList: true, subtree: true });
    } catch (e) {}
    // the services are looked up once the page has started (they exist on the login page already)
    setTimeout(internals, 3000);
  }
  if (document.body) boot();
  else document.addEventListener('DOMContentLoaded', boot);

  // for Hovi Space's own checks (docs/ui-audit): the dialog without a real message
  window.__hoviForwardTest = { internals: internals, chats: chats, dialog: dialog };
})();
