// Hivo Space for iPhone: the shell of the home-screen web app. One frame per awake account with the unmodified
// Gem Space page (served by the worker on this address; hovi/inject.js gives each frame its own storage and the
// same bridge as the Android app), and around it what Hivo Space has on Windows and Android: the accounts in
// three layouts, «Все чаты» with statuses, labels, notes and reminders, «Входящие», templates, broadcasts with
// the shared anti-ban limits, «Только личные сообщения», sleep, a backup file. Statuses, notes, reminders and
// templates are also inside Gem Space's own menus (shared/crm.js), «Переслать без имени» too (shared/forward.js).
// Everything the shell keeps is in this phone's localStorage under "hovi-shell"; nothing leaves the phone.
(function () {
  'use strict';
  // motion layer (Hivo family presets, design/MOTION.md): CSS in style.css, here only what CSS can't see
  function reduceMotion() { try { return matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { return false; } }
  // a part that was hidden and shows now (a card, a hint, a field, an error) fades up into place; parts with an
  // animation of their own (screens, the sheet, the banner) keep theirs; hiding stays instant
  if (window.MutationObserver) {
    new MutationObserver(function (ms) {
      if (reduceMotion()) return;
      ms.forEach(function (m) {
        var el = m.target;
        if (m.oldValue === null || el.hidden || !el.isConnected || !el.animate || el.closest('[hidden]')) return;
        if (getComputedStyle(el).animationName !== 'none') return;
        el.animate([{ opacity: 0, translate: '0 6px' }, { opacity: 1, translate: '0 0' }], { duration: 200, easing: 'cubic-bezier(.22,1,.36,1)' });
      });
    }).observe(document.documentElement, { subtree: true, attributes: true, attributeFilter: ['hidden'], attributeOldValue: true });
  }
  var VERSION = 'dev'; // web/build.mjs puts the build's date here
  var COLORS = ['#3aa0ff', '#26a69a', '#7e57c2', '#ef5350', '#ffa726', '#66bb6a', '#ec407a', '#8d6e63'];
  var PAL = ['#e53935', '#f4511e', '#fb8c00', '#43a047', '#00897b', '#039be5', '#3949ab', '#8e24aa', '#d81b60', '#6d4c41'];
  var KEY = 'hovi-shell';
  // the same anti-ban limits as Windows and Android (Store.kt): per account, broadcasts and forwards together
  var HOUR_MAX = 30, BREAK_EVERY = 10, BREAK_MIN = 180, BREAK_MAX = 360, PAUSE_FLOOR = 20, LIMIT_MAX = 150;
  var $ = function (id) { return document.getElementById(id); };
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); };
  var css = function (s) { return String(s || '').replace(/['"()\\]/g, ''); };
  var LOCK = window.__hvLock;
  var I = {
    lock: 'M12 17a2 2 0 1 0 0-4 2 2 0 0 0 0 4zm6-9h-1V6A5 5 0 0 0 7 6v2H6a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V10a2 2 0 0 0-2-2zM9 6a3 3 0 0 1 6 0v2H9zm9 14H6V10h12z',
    chats: 'M21 6h-2v9H6v2c0 .55.45 1 1 1h11l4 4V7c0-.55-.45-1-1-1zm-4 6V3c0-.55-.45-1-1-1H3c-.55 0-1 .45-1 1v14l4-4h10c.55 0 1-.45 1-1z',
    grid: 'M4 4h7v7H4zm9 0h7v7h-7zM4 13h7v7H4zm9 0h7v7h-7z',
    gear: 'M19.14 12.94c.04-.3.06-.61.06-.94 0-.32-.02-.64-.07-.94l2.03-1.58c.18-.14.23-.41.12-.61l-1.92-3.32c-.12-.22-.37-.29-.59-.22l-2.39.96c-.5-.38-1.03-.7-1.62-.94l-.36-2.54c-.04-.24-.24-.41-.48-.41h-3.84c-.24 0-.43.17-.47.41l-.36 2.54c-.59.24-1.13.57-1.62.94l-2.39-.96c-.22-.08-.47 0-.59.22L2.74 8.87c-.12.21-.08.47.12.61l2.03 1.58c-.05.3-.09.63-.09.94s.02.64.07.94l-2.03 1.58c-.18.14-.23.41-.12.61l1.92 3.32c.12.22.37.29.59.22l2.39-.96c.5.38 1.03.7 1.62.94l.36 2.54c.05.24.24.41.48.41h3.84c.24 0 .44-.17.47-.41l.36-2.54c.59-.24 1.13-.56 1.62-.94l2.39.96c.22.08.47 0 .59-.22l1.92-3.32c.12-.22.07-.47-.12-.61l-2.01-1.58zM12 15.6c-1.98 0-3.6-1.62-3.6-3.6s1.62-3.6 3.6-3.6 3.6 1.62 3.6 3.6-1.62 3.6-3.6 3.6z',
    plus: 'M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z',
    moon: 'M20 15.3A8.5 8.5 0 0 1 8.7 4a8.5 8.5 0 1 0 11.3 11.3z',
    pin: 'M16 3v2h-1v6l3 3v2h-5v5l-1 1-1-1v-5H6v-2l3-3V5H8V3z',
    search: 'M10 3a7 7 0 0 1 5.6 11.2l4.6 4.6-1.4 1.4-4.6-4.6A7 7 0 1 1 10 3zm0 2a5 5 0 1 0 0 10 5 5 0 0 0 0-10z',
    bell: 'M12 22a2 2 0 0 0 2-2h-4a2 2 0 0 0 2 2zm6-6V11c0-3.1-1.6-5.6-4.5-6.3V4a1.5 1.5 0 0 0-3 0v.7C7.6 5.4 6 7.9 6 11v5l-2 2v1h16v-1z',
    repeat: 'M7 7h10v3l4-4-4-4v3H5v6h2V7zm10 10H7v-3l-4 4 4 4v-3h12v-6h-2v4z',
    note: 'M20 2H4a2 2 0 0 0-2 2v18l4-4h14a2 2 0 0 0 2-2V4a2 2 0 0 0-2-2zM6 9h12v2H6zm8 5H6v-2h8zm4-6H6V6h12z',
    bot: 'M20 9V7c0-1.1-.9-2-2-2h-3c0-1.66-1.34-3-3-3S9 3.34 9 5H6c-1.1 0-2 .9-2 2v2c-1.66 0-3 1.34-3 3s1.34 3 3 3v4c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2v-4c1.66 0 3-1.34 3-3s-1.34-3-3-3zM7.5 11.5c0-.83.67-1.5 1.5-1.5s1.5.67 1.5 1.5S9.83 13 9 13s-1.5-.67-1.5-1.5zM16 17H8v-2h8v2zm-1-4c-.83 0-1.5-.67-1.5-1.5S14.17 10 15 10s1.5.67 1.5 1.5S15.83 13 15 13z',
    mega: 'M18 11v2h4v-2h-4zm-2 6.61c.96.71 2.21 1.65 3.2 2.39.4-.53.8-1.07 1.2-1.6-.99-.74-2.24-1.68-3.2-2.4-.4.54-.8 1.08-1.2 1.61zM20.4 5.6c-.4-.53-.8-1.07-1.2-1.6-.99.74-2.24 1.68-3.2 2.4.4.53.8 1.07 1.2 1.6.96-.72 2.21-1.65 3.2-2.4zM4 9c-1.1 0-2 .9-2 2v2c0 1.1.9 2 2 2h1v4h2v-4h1l5 3V6L8 9H4zm11.5 3c0-1.33-.58-2.53-1.5-3.35v6.69c.92-.81 1.5-2.01 1.5-3.34z',
    bolt: 'M7 2v11h3v9l7-12h-4l4-8z',
    tag: 'M21.4 11.6 12.4 2.6A2 2 0 0 0 11 2H4a2 2 0 0 0-2 2v7a2 2 0 0 0 .6 1.4l9 9a2 2 0 0 0 2.8 0l7-7a2 2 0 0 0 0-2.8zM6.5 8A1.5 1.5 0 1 1 8 6.5 1.5 1.5 0 0 1 6.5 8z',
    flag: 'M14.4 6 14 4H5v17h2v-7h5.6l.4 2h7V6z',
    clock: 'M12 2a10 10 0 1 0 10 10A10 10 0 0 0 12 2zm4.2 14.2L11 13V7h1.5v5.2l4.5 2.7z',
    out: 'M10 17l1.4-1.4-2.6-2.6H20v-2H8.8l2.6-2.6L10 7l-5 5zM4 5h8V3H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h8v-2H4z',
    folder: 'M10 4H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-8z',
    trash: 'M6 19a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V7H6zM19 4h-3.5l-1-1h-5l-1 1H5v2h14z',
    edit: 'M3 17.2V21h3.8l11-11-3.8-3.8zM20.7 7a1 1 0 0 0 0-1.4l-2.3-2.3a1 1 0 0 0-1.4 0l-1.8 1.8 3.8 3.8z',
    chev: 'M8.6 5.2 7.2 6.6l5.4 5.4-5.4 5.4 1.4 1.4 6.8-6.8z',
    sort: 'M3 18h6v-2H3v2zM3 6v2h18V6H3zm0 7h12v-2H3v2z',
    up: 'M7.4 15.4 12 10.8l4.6 4.6L18 14l-6-6-6 6z',
    down: 'M7.4 8.6 12 13.2l4.6-4.6L18 10l-6 6-6-6z',
    copy: 'M16 1H4c-1.1 0-2 .9-2 2v14h2V3h12V1zm3 4H8c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h11c1.1 0 2-.9 2-2V7c0-1.1-.9-2-2-2zm0 16H8V7h11v14z',
    reload: 'M17.7 6.3A8 8 0 1 0 19.7 14h-2.1a6 6 0 1 1-1.4-6.2L13 11h7V4z',
    left: 'M15.4 4.6 14 3.2 5.2 12l8.8 8.8 1.4-1.4L8 12z',
    right: 'M8.6 19.4 10 20.8l8.8-8.8L10 3.2 8.6 4.6 16 12z',
    user: 'M12 12a4 4 0 1 0-4-4 4 4 0 0 0 4 4zm0 2c-2.7 0-8 1.3-8 4v2h16v-2c0-2.7-5.3-4-8-4z',
    check: 'M9 16.2 4.8 12l-1.4 1.4L9 19 21 7l-1.6-1.4z',
    save: 'M17 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V7zm-5 16a3 3 0 1 1 3-3 3 3 0 0 1-3 3zm3-10H5V5h10z',
    open: 'M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6z',
    globe: 'M12 2a10 10 0 1 0 10 10A10 10 0 0 0 12 2zm6.9 6h-2.9a15.6 15.6 0 0 0-1.4-3.6A8 8 0 0 1 18.9 8zM12 4a14 14 0 0 1 1.9 4h-3.8A14 14 0 0 1 12 4zM4.3 14a8.2 8.2 0 0 1 0-4h3.4a16.5 16.5 0 0 0 0 4zm.8 2h2.9a15.6 15.6 0 0 0 1.4 3.6A8 8 0 0 1 5.1 16zM8 8H5.1a8 8 0 0 1 4.3-3.6A15.6 15.6 0 0 0 8 8zm4 12a14 14 0 0 1-1.9-4h3.8A14 14 0 0 1 12 20zm2.3-6H9.7a14.7 14.7 0 0 1 0-4h4.6a14.7 14.7 0 0 1 0 4zm.3 5.6a15.6 15.6 0 0 0 1.4-3.6h2.9a8 8 0 0 1-4.3 3.6zm1.7-5.6a16.5 16.5 0 0 0 0-4h3.4a8.2 8.2 0 0 1 0 4z',
  };
  // «Сортировка чатов» of «Все чаты», as in Hivo Space on Windows (Settings.chat_sort) and Android (ChatSort.kt)
  var SORT_NAMES = {
    unread: ['Непрочитанные — выше', 'Чаты с новыми сообщениями поднимаются наверх'],
    status: ['По статусу', 'В порядке ваших статусов («Срочно», «Открыт», «В работе»…), затем чаты без статуса'],
    labels: ['С метками — выше', 'Чаты, у которых есть хотя бы одна метка'],
    done: ['«Готово» — в конец', 'Закрытые диалоги уходят вниз списка'],
  };
  /** Known rules only, each once; a missing one is added at the end, switched on. */
  function cleanSort(o) {
    o = o && typeof o === 'object' ? o : {};
    var got = {}, rules = (Array.isArray(o.rules) ? o.rules : []).filter(function (r) {
      return r && Object.prototype.hasOwnProperty.call(SORT_NAMES, r.id) && !got[r.id] && (got[r.id] = true);
    }).map(function (r) { return { id: r.id, on: r.on !== false }; });
    Object.keys(SORT_NAMES).forEach(function (id) { if (!got[id]) rules.push({ id: id, on: true }); });
    return { enabled: o.enabled === true, rules: rules };
  }
  /** Compares two rows [account, chat] by the rules that are on; 0 leaves them in the order of time. */
  function sortCmp() {
    if (!S.sort.enabled) return function () { return 0; };
    var ids = M.statuses.map(function (s) { return s.id; });
    var rank = {
      unread: function (r) { return r[1].unread ? 0 : 1; },
      status: function (r, k) { var i = ids.indexOf(M.chat_status[k]); return i < 0 || ids[i] === 's-done' ? ids.length : i; },
      labels: function (r, k) { return (S.chatLabels[k] || []).length ? 0 : 1; },
      done: function (r, k) { return M.chat_status[k] === 's-done' ? 1 : 0; },
    };
    var on = S.sort.rules.filter(function (r) { return r.on; }).map(function (r) { return rank[r.id]; });
    return function (x, y) {
      var a = metaKey(x[0].id, x[1].name), b = metaKey(y[0].id, y[1].name);
      for (var i = 0; i < on.length; i++) { var d = on[i](x, a) - on[i](y, b); if (d) return d; }
      return 0;
    };
  }
  function ico(n, cls) { return '<svg viewBox="0 0 24 24"' + (cls ? ' class="' + cls + '"' : '') + '><path d="' + I[n] + '"/></svg>'; }

  // ---- state ----
  var FEATS = [['feed', 'Входящие'], ['bc', 'Рассылка'], ['auto', 'Автоответы'], ['rp', 'Автоповтор']]; // the «Функции» menu, in the family's order
  var OLD_STATUSES = 's-openОткрыт#3aa0ff,s-waitЖдёт клиента#ffa726,s-doneГотово#66bb6a';
  var FIRST_STATUSES = [{ id: 's-urgent', name: 'Срочно', color: '#e53935' }, { id: 's-open', name: 'Открыт', color: '#1e88e5' }, { id: 's-work', name: 'В работе', color: '#f57c00' }, { id: 's-wait', name: 'Ждёт клиента', color: '#8e24aa' }, { id: 's-done', name: 'Готово', color: '#00a884' }];
  var NIGHT_AWAY = [0, 5, 10, 15, 30, 60], AI_AWAY = [0, 2, 5, 10, 30, 60], AI_PAUSES = [2, 5, 10, 20, 30];
  var AI_STOPPED = 253402300799000; // «Не отвечать»: the AI keeps quiet in the chat until the user gives it back
  var DAY_TEXT = 'Здравствуйте! Спасибо за сообщение. Менеджер скоро ответит вам.';
  var NIGHT_TEXT = 'Здравствуйте! Спасибо за сообщение. Сейчас нерабочее время — менеджер ответит вам после {до}.';
  // AI services, as in Hivo WA, Hivo Max and Hivo Space on Windows and Android (one list, the same defaults)
  var AI_P = {
    gemini: { t: 'Google Gemini', base: 'https://generativelanguage.googleapis.com/v1beta/openai', model: 'gemini-flash-latest', hint: 'AIza… (aistudio.google.com)' },
    openai: { t: 'OpenAI', base: 'https://api.openai.com/v1', model: 'gpt-5-mini', hint: 'sk-proj-… (platform.openai.com)' },
    anthropic: { t: 'Anthropic Claude', base: 'https://api.anthropic.com', model: 'claude-sonnet-5-5', hint: 'sk-ant-… (console.anthropic.com)' },
    openrouter: { t: 'OpenRouter', base: 'https://openrouter.ai/api/v1', model: 'deepseek/deepseek-chat', hint: 'sk-or-… (openrouter.ai/keys)' },
    groq: { t: 'Groq', base: 'https://api.groq.com/openai/v1', model: 'llama-3.3-70b-versatile', hint: 'gsk_… (console.groq.com)' },
    deepseek: { t: 'DeepSeek', base: 'https://api.deepseek.com', model: 'deepseek-chat', hint: 'sk-… (platform.deepseek.com)' },
  };
  var AI_HANDOFF_TEXT = 'Сейчас подключу специалиста, он ответит вам в этом чате.';
  var RP_AFTER = [12, 24, 36, 48, 72];
  var RP_TEXT = 'Здравствуйте! Напомню о своём сообщении выше 🙂';
  var S = load();
  function load() {
    var s = null;
    try { s = JSON.parse(localStorage.getItem(KEY)); } catch (e) {}
    s = s && typeof s === 'object' ? s : {};
    s.accounts = Array.isArray(s.accounts) ? s.accounts : [];
    s.cache = s.cache || {};
    s.feed = Array.isArray(s.feed) ? s.feed : [];
    s.maxAwake = s.maxAwake || 3;
    if (s.patrol === undefined) s.patrol = true;
    if (['top', 'bottom', 'list'].indexOf(s.layout) < 0) s.layout = 'top';
    s.labels = Array.isArray(s.labels) ? s.labels : [];
    s.chatLabels = s.chatLabels || {};
    s.meta = s.meta || {};
    var m = s.meta;
    m.notes = m.notes || {}; m.chat_status = m.chat_status || {}; m.reminders = m.reminders || {};
    // the first set of every Hivo app; the shorter one of earlier versions, never touched by the user, grows to it
    if (!Array.isArray(m.statuses) || m.statuses.map(function (x) { return x.id + x.name + x.color; }).join() === OLD_STATUSES) m.statuses = FIRST_STATUSES.map(function (x) { return Object.assign({}, x); });
    if (!Array.isArray(m.templates)) m.templates = [
      { id: 't-hello', title: 'Приветствие', text: 'Здравствуйте, {имя}! Чем могу помочь?' },
      { id: 't-bill', title: 'Счёт отправлен', text: '{имя}, счёт отправил. Проверьте, пожалуйста, и напишите, если будут вопросы.' },
      { id: 't-thanks', title: 'Спасибо за заказ', text: 'Спасибо за заказ, {имя}! Как только отправим, пришлю номер для отслеживания.' }];
    s.bc = s.bc || {};
    s.bc.limit = s.bc.limit || 50; s.bc.min = s.bc.min || 25; s.bc.max = s.bc.max || 70;
    s.sent = s.sent || {};     // account -> { day, n }
    s.sentAt = s.sentAt || {}; // account -> times of the last hour
    s.told = s.told || {};     // reminder key -> time announced
    // the items of the «Функции» menu; each can be hidden, as on Android
    s.feats = s.feats && typeof s.feats === 'object' ? s.feats : {};
    FEATS.forEach(function (f) { s.feats[f[0]] = s.feats[f[0]] !== false; });
    if (!FEATS.some(function (f) { return s.feats[f[0]]; })) s.feats.feed = true;
    delete s.bar; // the strip's own buttons of older versions: they live in the capsule now
    s.sort = cleanSort(s.sort);
    // «Тихие часы»: no banners of new messages in these hours
    s.quiet = s.quiet && typeof s.quiet === 'object' ? s.quiet : { on: false, from: '22:00', to: '08:00' };
    if (typeof s.bcDraft !== 'string') s.bcDraft = ''; // the text of a broadcast not started yet
    // «Автоответ в нерабочее время», as in Hivo Space on Windows and Android (Night.kt)
    s.night = s.night || {};
    var n = s.night;
    n.enabled = !!n.enabled; n.from = n.from || '19:00'; n.to = n.to || '09:00';
    if (NIGHT_AWAY.indexOf(n.away) < 0) n.away = 10;
    if (typeof n.text !== 'string') n.text = '';
    n.texts = n.texts && typeof n.texts === 'object' ? n.texts : {}; // account -> its own text
    n.done = n.done && typeof n.done === 'object' ? n.done : {};
    // «Ответы ИИ», as in Hivo Space on Windows and Android (AiReply.kt): the user's AI service answers personal chats
    s.ai = s.ai && typeof s.ai === 'object' ? s.ai : {};
    var ai = s.ai;
    ai.enabled = !!ai.enabled;
    if (!AI_P[ai.provider]) ai.provider = 'gemini';
    ['key', 'model', 'persona', 'knowledge'].forEach(function (k) { if (typeof ai[k] !== 'string') ai[k] = ''; });
    if (typeof ai.handoffText !== 'string' || !ai.handoffText.trim()) ai.handoffText = AI_HANDOFF_TEXT;
    if (AI_AWAY.indexOf(ai.away) < 0) ai.away = 0;
    if (AI_PAUSES.indexOf(ai.pause) < 0) ai.pause = 5;
    ai.limit = Math.min(Math.max(Math.round(+ai.limit) || 100, 1), 1000);
    ai.sent = ai.sent && typeof ai.sent === 'object' ? ai.sent : {};
    ai.hist = ai.hist && typeof ai.hist === 'object' ? ai.hist : {};
    ai.handoff = ai.handoff && typeof ai.handoff === 'object' ? ai.handoff : {};
    delete ai.log; // the journal of older versions
    // «Журнал» of «Автоответы» and «Автоповтор», newest first (as journal.rs)
    s.journal = Array.isArray(s.journal) ? s.journal.slice(0, 200) : [];
    // «Автоповтор», as on Windows and Android (Repeat.kt): a broadcast message nobody answered goes once more
    s.rp = s.rp && typeof s.rp === 'object' ? s.rp : {};
    var rp = s.rp;
    rp.enabled = !!rp.enabled;
    if (RP_AFTER.indexOf(rp.afterH) < 0) rp.afterH = 24;
    if (rp.what !== 'own') rp.what = 'same';
    if (typeof rp.text !== 'string' || !rp.text.trim()) rp.text = RP_TEXT;
    if (rp.night === undefined) rp.night = true;
    rp.limit = Math.min(Math.max(+rp.limit || 30, 1), 200);
    rp.enabledAt = +rp.enabledAt || 0;
    rp.waiting = rp.waiting && typeof rp.waiting === 'object' ? rp.waiting : {};
    rp.done = Array.isArray(rp.done) ? rp.done.slice(-2000) : [];
    rp.sent = rp.sent && typeof rp.sent === 'object' ? rp.sent : {};
    // the accounts each automatic answer is switched off for (a new account takes part at once)
    [n, ai, rp].forEach(function (c) { c.off = Array.isArray(c.off) ? c.off.filter(function (id) { return s.accounts.some(function (a) { return a.id === id; }); }) : []; });
    if (!s.active || (s.active !== 'chats' && s.active !== 'home' && !s.accounts.some(function (a) { return a.id === s.active; }))) s.active = s.accounts.length ? s.accounts[0].id : 'chats';
    return s;
  }
  var saveTimer = 0;
  // localStorage holds about 5 MB for the shell and every account's page together, so the chats' pictures are saved
  // only while they are small; what is on screen keeps them all, and the pages send them again anyway.
  var AVA_SAVED = 600000, saveBad = false;
  function stateJson(budget) {
    var c = {};
    Object.keys(S.cache).forEach(function (id) {
      var x = S.cache[id];
      c[id] = Object.assign({}, x, { chats: (x.chats || []).map(function (ch) {
        if (!ch.avatar || (budget -= ch.avatar.length) >= 0) return ch;
        return Object.assign({}, ch, { avatar: '' });
      }) });
    });
    return JSON.stringify(Object.assign({}, S, { cache: c }));
  }
  /** Saves the state; false when even the short form did not fit (the user is told, once until it fits again). */
  function saveNow() {
    clearTimeout(saveTimer);
    var tries = [AVA_SAVED, 0, 0];
    for (var i = 0; i < tries.length; i++) {
      // the last try: the sign-in report is the one thing that may go to make room
      if (i === 2) try { localStorage.removeItem('hovi-log'); } catch (e) {}
      try { localStorage.setItem(KEY, stateJson(tries[i])); saveBad = false; return true; } catch (e) {}
    }
    if (!saveBad) {
      saveBad = true;
      setTimeout(function () { banner(null, { title: 'Память iPhone для Hivo Space заполнена', body: 'Новые заметки и настройки не сохраняются. Сохраните резервную копию и удалите лишний аккаунт' }); }, 0);
    }
    return false;
  }
  function save() { clearTimeout(saveTimer); saveTimer = setTimeout(saveNow, 300); }
  var live = {}; // id -> { frame, used, patrol, ready, chatsSeen, busy, metaSent }
  function acc(id) { for (var i = 0; i < S.accounts.length; i++) if (S.accounts[i].id === id) return S.accounts[i]; return null; }
  function cache(id) { return S.cache[id] || (S.cache[id] = { chats: [], unread: 0, personal: -1 }); }
  function uid(p) { return (p || 'x') + Date.now().toString(36) + Math.floor(Math.random() * 1e6).toString(36); }
  function initials(n) {
    var w = String(n || '?').replace(/[^\p{L}\p{N}\s]/gu, ' ').trim().split(/\s+/);
    return ((w[0] || '?')[0] + (w[1] ? w[1][0] : '')).toUpperCase();
  }
  function chatColor(n) { var h = 0; for (var i = 0; i < n.length; i++) h = (h * 31 + n.charCodeAt(i)) >>> 0; return PAL[h % PAL.length]; }
  // the account's unread count; for «Только личные сообщения» only personal chats
  function unreadOf(a) { var c = cache(a.id); return a.personalOnly && c.personal >= 0 ? c.personal : (c.unread || 0); }
  function total() { return S.accounts.reduce(function (t, a) { return t + unreadOf(a); }, 0); }
  // «Группы аккаунтов» (groups.js): the strip, «Входящие», «Все чаты» and their counters show the picked group only
  var GR = window.GROUPS({ S: S, acc: acc, esc: esc, ico: ico, colors: COLORS, unread: unreadOf, tap: tap, sheet: sheet, close: closeSheet, actions: actionSheet, confirm: confirmSheet,
    quietNow: function () { return quietNow(); }, within: function (from, to) { return hoursNow(from, to); },
    changed: function () { if (filter.indexOf('a:') === 0 && !GR.shows(filter.slice(2))) filter = 'all'; save(); renderStrip(); renderList(); } });
  function totalShown() { return GR.shown().reduce(function (t, a) { return t + unreadOf(a); }, 0); }
  function feedShown() { return S.feed.filter(function (f) { return GR.shows(f.account); }); }
  function today() { var d = new Date(); return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate(); }
  function sentToday(id) { var x = S.sent[id]; return x && x.day === today() ? x.n : 0; }
  function hm(t) { var d = new Date(t); return d.getHours() + ':' + String(d.getMinutes()).padStart(2, '0'); }
  /** a counter never grows wider than «999+» */
  function cap(n) { return n > 999 ? '999+' : n; }
  function remindText(at) {
    var day = function (ms) { var d = new Date(ms); d.setHours(0, 0, 0, 0); return d.getTime(); };
    var diff = Math.round((day(at) - day(Date.now())) / 864e5);
    if (diff === 0) return 'сегодня в ' + hm(at);
    if (diff === 1) return 'завтра в ' + hm(at);
    if (diff === -1) return 'вчера в ' + hm(at);
    return new Date(at).toLocaleDateString('ru', { day: 'numeric', month: 'short' }) + ' в ' + hm(at);
  }
  // in the chat list: the time it was set for, «17:00» today, «завтра 9:00», «23 дек. 9:00»
  function remindShort(at) { return remindText(at).replace(/^сегодня в /, '').replace(' в ', ' '); }
  function tap() { try { if (navigator.vibrate) navigator.vibrate(8); } catch (e) {} }

  // answers on their way, by «id|chat» (the night text, the AI); the AI's short waits; the account of a repeat
  var nightBusy = {}, aiTimers = {}, aiBusy = {}, aiTurn = {}, rpBusy = '';

  // ---- account pages ----
  var pages = $('pages');
  function wake(id) {
    var l = live[id] || (live[id] = {});
    if (l.frame) return l.frame;
    var f = document.createElement('iframe');
    f.name = 'hovi:' + id;
    f.src = '/';
    f.setAttribute('allow', 'camera; microphone; clipboard-read; clipboard-write; fullscreen; autoplay; display-capture');
    f.addEventListener('load', function () { l.ready = true; l.metaSent = ''; setTimeout(function () { pushMeta(id); }, 500); });
    l.ready = false;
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
    l.frame = null; l.ready = false; l.chatsSeen = false;
    renderStrip();
  }
  function awake() { return S.accounts.filter(function (a) { return live[a.id] && live[a.id].frame; }); }
  // an answer being written or sent: «id|chat» keys of the night text and the AI, or the repeat on its way
  function answering(id) {
    var p = id + '|', has = function (m) { return Object.keys(m).some(function (k) { return k.indexOf(p) === 0; }); };
    return has(nightBusy) || has(aiBusy) || has(aiTimers) || rpBusy === id;
  }
  // the open account, «Не усыплять», a forward in its page, a template, a broadcast message or an answer going into it
  function keeps(id) {
    var a = acc(id), l = live[id] || {};
    if (id === S.active || (a && a.pinned) || id === tplAccount) return true;
    if ((l.busy && Date.now() - l.busy < 600000) || answering(id)) return true;
    return !!(bc && !bc.done && bc.items[bc.i] && bc.items[bc.i].account === id);
  }
  function enforce() {
    var list = awake().filter(function (a) { return !keeps(a.id) && !(live[a.id] || {}).patrol; })
      .sort(function (x, y) { return (live[x.id].used || 0) - (live[y.id].used || 0); });
    var over = awake().filter(function (a) { return !(live[a.id] || {}).patrol; }).length - S.maxAwake;
    for (var i = 0; i < list.length && over > 0; i++, over--) sleep(list[i].id);
  }
  function show(id) {
    document.body.classList.toggle('in-chat', !!(live[id] && live[id].chatOpen));
    if (id === 'home' && S.layout !== 'list') id = 'chats';
    var before = S.active;
    if (id !== before && acc(id)) GR.reveal(id);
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
      var wasOn = f.classList.contains('on');
      Array.prototype.forEach.call(pages.children, function (x) { x.classList.toggle('on', x === f); });
      // another account: its page slides in from the side of its account on the strip (the family `slide`
      // preset: 48 px, 300 ms, ease-slide); from the list or home it only fades in (style.css)
      var ix = function (x) { return S.accounts.findIndex(function (a) { return a.id === x; }); };
      var from = ix(before), to = ix(id);
      if (!wasOn && from >= 0 && to >= 0 && from !== to && f.animate && !reduceMotion()) {
        f.animate([{ opacity: 0, transform: 'translateX(' + (to > from ? 48 : -48) + 'px)' }, { opacity: 1, transform: 'none' }],
          { duration: 300, easing: 'cubic-bezier(.25, 1, .5, 1)' });
      }
      var a = acc(id);
      if (a && a.attention) { a.attention = false; save(); }
    } else {
      Array.prototype.forEach.call(pages.children, function (x) { x.classList.remove('on'); });
      renderList();
    }
    enforce();
    renderStrip();
    var t = document.querySelector('.tile.on');
    if (t && t.scrollIntoView) t.scrollIntoView({ inline: 'nearest', block: 'nearest', behavior: 'smooth' });
  }
  function win(id) { var l = live[id]; try { return l && l.frame && l.frame.contentWindow; } catch (e) { return null; } }
  // waits until the account's page has the function (its page loaded), then calls it; gives up after `ms`
  function when(id, fn, go, ms, fail) {
    var t0 = Date.now();
    (function tick() {
      var w = win(id);
      if (w && typeof w[fn] === 'function' && (live[id] || {}).ready) { try { go(w); } catch (e) { if (fail) fail(String(e)); } return; }
      if (!live[id] || !live[id].frame) { if (fail) fail('Аккаунт не загружен'); return; }
      if (Date.now() - t0 < (ms || 30000)) setTimeout(tick, 400); else if (fail) fail('Страница аккаунта не загрузилась');
    })();
  }
  function openChat(id, name) {
    show(id);
    when(id, '__gemspaceOpenChat', function (w) { w.__gemspaceOpenChat(name); }, 25000);
  }

  // Sleeping accounts are visited one at a time (≤ 40 s, each at most every 4 min) while the app is open, so
  // their counters stay fresh. iOS freezes the whole app in the background anyway.
  setInterval(function () {
    if (!S.patrol || document.hidden) return;
    var now = Date.now();
    Object.keys(live).forEach(function (id) {
      var l = live[id];
      if (l.patrol && l.frame && (now - l.patrolAt > 40000 || (l.chatsSeen && now - l.patrolAt > 12000))) { l.patrol = false; if (!keeps(id)) sleep(id); }
    });
    if (Object.keys(live).some(function (id) { return live[id].patrol && live[id].frame; })) return;
    var next = S.accounts.filter(function (a) { var l = live[a.id]; return !(l && l.frame) && (!l || !l.checked || now - l.checked > 240000); })
      .sort(function (x, y) { return ((live[x.id] || {}).checked || 0) - ((live[y.id] || {}).checked || 0); })[0];
    if (!next) return;
    wake(next.id);
    var l = live[next.id];
    l.patrol = true; l.patrolAt = now; l.checked = now; l.used = 0;
  }, 8000);

  // ---- meta: statuses, notes, reminders, templates (the same keys as Crm.kt / crm.rs) ----
  var M = S.meta;
  function metaKey(a, chat) { return a + '|' + chat; }
  function statusOf(key) { var id = M.chat_status[key]; for (var i = 0; i < M.statuses.length; i++) if (M.statuses[i].id === id) return M.statuses[i]; return null; }
  function sendLimits(id) {
    var now = Date.now();
    return { limit: S.bc.limit, min: S.bc.min, max: S.bc.max, today: sentToday(id), recent: (S.sentAt[id] || []).filter(function (t) { return now - t < 3600000; }),
      hour: HOUR_MAX, every: BREAK_EVERY, rest_min: BREAK_MIN, rest_max: BREAK_MAX, warned: !!S.bc.warned };
  }
  function pageMeta(id) {
    var p = id + '|', pick = function (m) { var o = {}; Object.keys(m).forEach(function (k) { if (k.indexOf(p) === 0) o[k.slice(p.length)] = m[k]; }); return o; };
    return { statuses: M.statuses, templates: M.templates, notes: pick(M.notes), status: pick(M.chat_status), reminders: pick(M.reminders), send: sendLimits(id) };
  }
  function pushMeta(only) {
    Object.keys(live).forEach(function (id) {
      if (only && id !== only) return;
      var l = live[id], w = win(id);
      if (!l.frame || !w || typeof w.__hoviMeta !== 'function') return;
      var json = JSON.stringify(pageMeta(id));
      if (l.metaSent === json) return;
      l.metaSent = json;
      try { w.__hoviMeta(JSON.parse(json)); } catch (e) {}
    });
  }
  function dropStatus(id) {
    M.statuses = M.statuses.filter(function (s) { return s.id !== id; });
    Object.keys(M.chat_status).forEach(function (k) { if (M.chat_status[k] === id) delete M.chat_status[k]; });
    if (filter === 's:' + id) filter = 'all';
  }
  function saveMeta() { save(); pushMeta(); renderList(); remindCheck(); }
  // a change from the page's own menus (shared/crm.js): the same rules as Crm.kt apply()
  function applyMeta(id, e) {
    var chat = String(e.chat || '').trim();
    if (chat && chat.length <= 80) {
      var key = metaKey(id, chat);
      if ('note' in e) { var n = String(e.note || '').trim().slice(0, 1000); if (n) M.notes[key] = n; else delete M.notes[key]; }
      if ('status' in e) { if (e.status) M.chat_status[key] = String(e.status); else delete M.chat_status[key]; }
      if ('remind' in e) { var r = +e.remind || 0; if (r > 0) M.reminders[key] = r; else delete M.reminders[key]; }
    }
    if (Array.isArray(e.statuses)) e.statuses.forEach(function (j) {
      if (!j || !j.id || !/^#[0-9a-f]{6}$/i.test(j.color || '')) return;
      var mine = M.statuses.filter(function (s) { return s.id === j.id; })[0];
      if (mine) { mine.name = String(j.name || '').trim().slice(0, 30) || mine.name; mine.color = j.color; }
      else if (M.statuses.length < 12 && String(j.name || '').trim()) M.statuses.push({ id: String(j.id).slice(0, 40), name: String(j.name).trim().slice(0, 30), color: j.color });
    });
    if (Array.isArray(e.templates)) e.templates.forEach(function (j) {
      if (!j || !j.id) return;
      var mine = M.templates.filter(function (t) { return t.id === j.id; })[0];
      var text = String(j.text || '').trim().slice(0, 4000);
      if (mine) { if (text) { mine.title = String(j.title || '').trim().slice(0, 40) || text.slice(0, 40); mine.text = text; } }
      else if (text && M.templates.length < 60) M.templates.push({ id: String(j.id).slice(0, 40), title: String(j.title || '').trim().slice(0, 40) || text.slice(0, 40), text: text });
    });
    // deleted in the page's dialog: named by id (a list alone never deletes, the page may hold an old one)
    if (Array.isArray(e.del_templates)) M.templates = M.templates.filter(function (t) { return e.del_templates.indexOf(t.id) < 0; });
    if (Array.isArray(e.del_statuses)) e.del_statuses.forEach(dropStatus);
    saveMeta();
  }
  function countSent(id) {
    var now = Date.now();
    S.sentAt[id] = (S.sentAt[id] || []).filter(function (t) { return now - t < 3600000; }).concat([now]);
    S.sent[id] = { day: today(), n: sentToday(id) + 1 };
    save(); pushMeta();
  }
  function hourWait(id) {
    var now = Date.now(), t = (S.sentAt[id] || []).filter(function (x) { return now - x < 3600000; }).sort(function (x, y) { return x - y; });
    return t.length < HOUR_MAX ? 0 : t[t.length - HOUR_MAX] + 3600000 - now;
  }

  // ---- reminders ----
  function remindCheck() {
    var now = Date.now(), due = [];
    Object.keys(M.reminders).forEach(function (k) { var at = M.reminders[k]; if (at <= now && S.told[k] !== at) { S.told[k] = at; due.push(k); } });
    if (!due.length) return;
    save();
    due.forEach(function (k, i) {
      var a = acc(k.split('|')[0]); if (!a) return;
      var chat = k.slice(a.id.length + 1);
      setTimeout(function () { banner(a, { title: 'Напоминание: ' + chat, body: M.notes[k] || 'Пора ответить' }, function () { openChat(a.id, chat); }); }, i * 5000);
    });
    renderList(); renderStrip();
  }
  setInterval(remindCheck, 20000);

  // ---- bridge for the pages (hovi/inject.js, the same messages as Android's GemspaceBridge) ----
  window.__hoviHost = {
    bridge: function (id, o) {
      if (!o || !acc(id)) return;
      var l = live[id] || {};
      if (o.t === 'chatOpen') { l.chatOpen = !!o.open; if (id === S.active) document.body.classList.toggle('in-chat', l.chatOpen); return; }
      if (o.t === 'chats') {
        var c = cache(id);
        c.chats = (o.chats || []).slice(0, 300).map(function (x) {
          return { name: String(x.name || '').slice(0, 80), time: String(x.time || '').slice(0, 16), preview: String(x.preview || '').slice(0, 160), unread: +x.unread || 0,
            avatar: /^(data:image\/|https:)/.test(x.avatar || '') ? String(x.avatar).slice(0, 60000) : '', kind: String(x.kind || '') };
        });
        c.unread = c.chats.reduce(function (t, x) { return t + (x.unread || 0); }, 0);
        c.personal = typeof o.personal === 'number' ? o.personal : -1;
        if (!c.unread) S.feed = S.feed.filter(function (f) { return f.account !== id; });
        l.chatsSeen = true;
        var a = acc(id); if (!a.signed) a.signed = true;
        save(); renderStrip(); renderList();
        return;
      }
      if (o.t === 'log') { addLog(id, o.lines); return; }
      if (o.t === 'proxy') {
        var ap = acc(id), dead = !o.ok;
        if (!!ap.proxyDead !== dead) {
          ap.proxyDead = dead; save(); renderStrip();
          if (dead) banner(ap, { title: 'Прокси не отвечает', body: 'Вход в аккаунт сохранён. Замените прокси или выберите «Без прокси»' }, function () { proxySheet(id); });
        }
        return;
      }
      if (o.t === 'avatar') {
        var v = /^data:image\/(jpeg|png|webp);base64,/.test(o.avatar || '') ? String(o.avatar).slice(0, 60000) : '';
        var aa = acc(id); if (aa.avatar !== v) { aa.avatar = v; save(); renderStrip(); }
        return;
      }
      if (o.t === 'own') {
        var ow = acc(id), on = String(o.name || '').trim().slice(0, 128), op = /^\d{8,15}$/.test(o.phone || '') ? o.phone : '';
        if (!ow || ((!on || on === ow.gemName) && (!op || op === ow.phone))) return;
        if (on) ow.gemName = on;
        if (op) ow.phone = op;
        save();
        return;
      }
      if (o.t === 'meta') {
        var e = o.edit || {};
        if (e.get) { l.metaSent = ''; pushMeta(id); return; }
        if ('busy' in e) l.busy = e.busy ? Date.now() : 0;
        if (e.warned) { S.bc.warned = true; save(); }
        if (e.sent) { if (l.busy) l.busy = Date.now(); countSent(id); return; }
        if ('busy' in e || e.warned) return;
        if (e.wrote) { rpWrote(id, e); return; }
        applyMeta(id, e);
        return;
      }
      if (o.t === 'sent') {
        var err = o.code === 'E_DUP' && !/^E_DUP/.test(o.error) ? 'E_DUP: ' + o.error : o.error;
        if (tplResult(o.token, o.ok, err)) return;
        if (goneResult(o.token, o.ok, err)) return;
        bcResult(id, o.token, o.ok, err);
        return;
      }
      if (o.t === 'notify') {
        var ac = acc(id);
        if (ac.personalOnly && (o.kind === 'group' || o.kind === 'channel')) return;
        var f0 = S.feed[0];
        if (f0 && f0.account === id && f0.title === o.title && f0.body === o.body && Date.now() - f0.time < 3000) return;
        S.feed.unshift({ account: id, title: String(o.title || '').slice(0, 120), body: String(o.body || '').slice(0, 300), nid: o.nid, time: Date.now() });
        S.feed = S.feed.slice(0, 150);
        var took = nightReply(id, String(o.title || ''), o.kind);
        rpAnswered(id, String(o.title || ''));
        if (!took) aiOnMessage(id, String(o.title || ''), String(o.body || ''), o.kind);
        var closed = LOCK.locked(); // «Блокировка»: the user sees no account now, and no banner either
        if (id !== S.active || closed) ac.attention = true;
        save(); renderStrip(); renderList();
        if (closed || (id === S.active && !document.hidden)) return;
        if (GR.silent(id)) return;
        banner(ac, o, function () { show(id); var w = win(id); if (!(w && w.__gemspaceOpen && w.__gemspaceOpen(o.nid))) openChat(id, o.title); });
      }
    },
    ai: aiHelp,
    signedIn: function (id) { var a = acc(id); if (a && !a.signed) { a.signed = true; save(); } },
    open: function (id, url) { if (/^(https?:|tg:|mailto:|tel:)/i.test(url)) window.open(url, '_blank', 'noopener'); },
  };

  // ---- strip ----
  var DRAG = null;
  function avaStyle(a) {
    return a.avatar ? 'background-color:' + a.color + ';background-image:url(\'' + css(a.avatar) + '\')' : 'background:' + a.color;
  }
  /** Нижняя панель — плавающая стеклянная капсула, как в Hivogram, Hivo WA и Hivo Max для iPhone:
   *  Чаты, Функции (Входящие, Рассылка, Автоответы, Автоповтор), Настройки. */

  // motion: подложка активной кнопки капсулы плавно переезжает (как в Hivogram и iOS 26)
  var indWas = {}, fmenu = null;
  function slideInd(box, key) {
    if (!box) return;
    var bs = Array.prototype.filter.call(box.children, function (x) { return x.tagName === 'BUTTON'; });
    var i = -1;
    bs.forEach(function (b, k) { if (b.classList.contains('open')) i = k; });
    if (i < 0) bs.forEach(function (b, k) { if (i < 0 && b.classList.contains('on')) i = k; });
    var ind = box.querySelector('.tb-ind');
    if (!ind) { ind = document.createElement('span'); ind.className = 'tb-ind'; ind.setAttribute('aria-hidden', 'true'); box.insertBefore(ind, box.firstChild); }
    ind.style.width = 'calc((100% - 8px) / ' + bs.length + ')';
    var from = indWas[key];
    if (from === undefined || from < 0 || i < 0) { ind.style.transition = 'none'; ind.style.setProperty('--i', i < 0 ? Math.max(from || 0, 0) : i); ind.offsetWidth; ind.style.transition = ''; }
    else { ind.style.transition = 'none'; ind.style.setProperty('--i', from); ind.offsetWidth; ind.style.transition = ''; ind.style.setProperty('--i', i); }
    ind.classList.toggle('off', i < 0);
    indWas[key] = i;
  }
  function renderDock(t, fn) {
    var d = $('dock'), fon = pageOf ? pageOf === 'feats' : S.active === 'chats' && tab === 'feed', busy = (bc && !bc.done) || autoOn() || S.rp.enabled;
    var cnt = function (n) { return n ? '<span class="badge">' + cap(n) + '</span>' : ''; };
    d.innerHTML =
      '<button data-act="dchats" class="' + (S.active === 'chats' && !fon && !pageOf ? 'on' : '') + '"><span class="di">' + ico('chats') + cnt(t) + '</span>Чаты</button>' +
      '<button data-act="feats" class="' + (fon ? 'on' : '') + '"><span class="di">' + ico('grid') + (fn ? cnt(fn) : busy ? '<span class="badge dot honey"></span>' : '') + '</span>Функции</button>' +
      '<button data-act="settings" class="' + (pageOf === 'settings' ? 'on' : '') + '"><span class="di">' + ico('gear') + '</span>Настройки</button>';
    if (fmenu) d.querySelector('[data-act="feats"]').classList.add('open'); // the menu stays open over a redraw
    d.hidden = !S.accounts.length;
    slideInd(d, 'dock');
  }
  // «Функции»: стеклянное меню выплывает над кнопкой капсулы (как в Hivo WA и Hivo Max для iPhone)
  function featsSheet() {
    if (fmenu) return closeFmenu();
    var fn = feedShown().length, items = [
      ['bell', 'Входящие', fn ? 'новых: ' + fn : 'новых нет', fn, function () { if (pageOf) closeSheet(); openTab('feed'); }, 'feed'],
      ['mega', 'Рассылка', bc && !bc.done ? 'идёт' : 'в выбранные чаты', 0, function () { broadcastSheet(); }, 'bc'],
      ['bot', 'Автоответы', autoOn() ? 'включены' : 'выключены', 0, function () { autoSheet(); }, 'auto'],
      ['repeat', 'Автоповтор', S.rp.enabled ? 'включён' : 'выключен', 0, function () { repeatSheet(); }, 'rp'],
    ].filter(function (it) { return S.feats[it[5]]; });
    if (LOCK.on()) items.push(['lock', 'Заблокировать', 'вход по паролю', 0, function () { LOCK.lock(); }, 'lock']);
    var m = document.createElement('div');
    m.id = 'fmenu'; m.className = 'fmenu'; m.setAttribute('role', 'menu');
    m.innerHTML = items.map(function (it, i) {
      return '<button role="menuitem" data-i="' + i + '"><span class="fic">' + ico(it[0]) + '</span><span class="fl"><b>' + it[1] + '</b><small>' + esc(it[2]) + '</small></span>' +
        (it[3] ? '<span class="fcnt">' + (it[3] > 99 ? '99+' : it[3]) + '</span>' : '') + '</button>';
    }).join('');
    var btn = $('dock').querySelector('[data-act="feats"]'), r = btn.getBoundingClientRect();
    document.body.appendChild(m);
    var w = m.offsetWidth, left = Math.max(12, Math.min(innerWidth - w - 12, r.left + r.width / 2 - w / 2));
    m.style.left = left + 'px';
    m.style.setProperty('--ox', (r.left + r.width / 2 - left) + 'px');
    fmenu = m; btn.classList.add('open'); slideInd($('dock'), 'dock');
    m.addEventListener('click', function (e) { var b = e.target.closest('[data-i]'); if (b) { tap(); closeFmenu(); items[+b.dataset.i][4](); } });
  }
  function closeFmenu() {
    if (!fmenu) return;
    var m = fmenu; fmenu = null;
    var b = $('dock').querySelector('[data-act="feats"]'); if (b) b.classList.remove('open'); slideInd($('dock'), 'dock');
    m.classList.add('out'); setTimeout(function () { m.remove(); }, 160);
  }
  document.addEventListener('click', function (e) {
    if (fmenu && !e.target.closest('#fmenu') && !e.target.closest('#dock [data-act="feats"]')) closeFmenu();
  }, true);
  function renderStrip() {
    if (DRAG && DRAG.busy(renderStrip)) return;
    document.body.className = 'lay-' + S.layout + (document.body.classList.contains('kb') ? ' kb' : '') + (LOCK.locked() ? ' locked' : '') + (document.body.classList.contains('in-chat') ? ' in-chat' : '') + (pageOf ? ' paged' : '');
    var t = totalShown();
    // Hivo family order: Входящие, Все чаты, Рассылка, Автоответы, the accounts, Добавить, Настройки
    var fn = feedShown().length, h = GR.tile();
    // Входящие, Все чаты, Рассылка и Автоответы — в плавающей капсуле снизу (renderDock), на полосе только аккаунты
    GR.shown().forEach(function (a) {
      var l = live[a.id], asleep = !(l && l.frame) || l.patrol, u = unreadOf(a);
      var due = Object.keys(M.reminders).some(function (k) { return k.indexOf(a.id + '|') === 0 && M.reminders[k] <= Date.now(); });
      h += '<button class="tile' + (S.active === a.id ? ' on' : '') + (asleep ? ' sleep' : '') + '" data-id="' + a.id + '" aria-label="' + esc(a.name) + '"><span class="ring"></span>' +
        '<span class="ava" style="' + avaStyle(a) + '">' + (a.avatar ? '' : esc(initials(a.name))) + '</span><span class="moon">' + ico('moon') + '</span>' +
        (a.pinned ? '<span class="pinm">' + ico('pin') + '</span>' : '') +
        '<span class="lbl">' + esc(a.name) + '</span>' + (a.proxyDead && proxyOf(a) ? '<span class="badge warn">!</span>' : u ? '<span class="badge">' + cap(u) + '</span>' : (a.attention || due) ? '<span class="badge dot"></span>' : '') + '</button>';
    });
    h += '<button class="tile" data-act="add" aria-label="Добавить аккаунт"><span class="ic">' + ico('plus') + '</span><span class="lbl">Добавить</span></button>';
    var strip = $('strip'), sl = strip.scrollLeft;
    strip.innerHTML = h; strip.scrollLeft = sl;
    renderDock(t, fn);
    $('welcome').hidden = S.accounts.length > 0;
    strip.hidden = !S.accounts.length;
    if (!S.accounts.length) { $('home').hidden = true; $('nav').hidden = true; $('list').hidden = true; }
    if (S.active === 'home') renderHome();
    renderNav();
    var every = total(); // the icon on the Home Screen counts every account
    try { if (navigator.setAppBadge) (every ? navigator.setAppBadge(every) : navigator.clearAppBadge()).catch(function () {}); } catch (e) {}
  }

  // an account of the strip: a long press opens its menu, pulled aside it goes to another place (dragstrip.js)
  DRAG = window.hvDragStrip($('strip'), {
    tile: '.tile[data-id]', menu: menu, held: tap,
    drop: function (id, target) {
      var a = acc(id), to = S.accounts.indexOf(acc(target));
      if (a && to >= 0) { S.accounts.splice(S.accounts.indexOf(a), 1); S.accounts.splice(to, 0, a); save(); }
      renderStrip(); renderList();
    },
  });
  // long press anywhere marked data-hold: its menu; the tap that ends a long press does nothing
  var holdT = 0, held = false, hx = 0, hy = 0;
  document.addEventListener('pointerdown', function (e) {
    held = false;
    var t = e.target.closest('[data-hold]');
    if (!t) return;
    hx = e.clientX; hy = e.clientY;
    clearTimeout(holdT);
    t.classList.add('press');
    holdT = setTimeout(function () { held = true; tap(); t.classList.remove('press'); hold(t); }, 450);
  });
  var unpress = function () { clearTimeout(holdT); Array.prototype.forEach.call(document.querySelectorAll('.press'), function (x) { x.classList.remove('press'); }); };
  document.addEventListener('pointermove', function (e) { if (Math.abs(e.clientX - hx) > 8 || Math.abs(e.clientY - hy) > 8) unpress(); });
  ['pointerup', 'pointercancel'].forEach(function (ev) { document.addEventListener(ev, unpress); });
  document.addEventListener('scroll', unpress, { capture: true, passive: true });
  document.addEventListener('contextmenu', function (e) { var t = e.target.closest('[data-hold]'); if (t) { e.preventDefault(); if (!held && e.pointerType !== 'touch' && !('ontouchstart' in window)) { held = true; hold(t); } } });
  function hold(t) {
    var h = t.dataset.hold;
    if (h === 'acc') menu(t.dataset.id || t.dataset.open);
    if (h === 'chat') chatActions(t.dataset.acc, t.dataset.chat);
  }
  document.addEventListener('click', function (e) {
    if (held) { held = false; e.preventDefault(); e.stopPropagation(); return; }
    var b = e.target.closest('[data-act]');
    if (b) { e.preventDefault(); act(b.dataset.act); return; }
    var t = e.target.closest('.tile[data-id]');
    if (t) { tap(); if (t.dataset.id === 'chats') openTab('chats'); else show(t.dataset.id); }
  }, true);
  function act(name) {
    if (name === 'home') return show('home');
    if (name === 'add') return editSheet(null);
    if (name === 'settings') return pageOf === 'settings' && $('sheet').querySelector('.setpage') ? closeSheet() : settings();
    if (name === 'groups') { tap(); return GR.menu(); }
    if (name === 'dchats') { tap(); if (pageOf) closeSheet(); return openTab('chats'); }
    if (name === 'feats') { tap(); return featsSheet(); }
    if (name === 'close') return closeSheet();
    if (name === 'bc') return broadcastSheet();
    if (name === 'inbox') return openTab(S.active === 'chats' && tab === 'feed' && S.layout !== 'list' ? 'chats' : 'feed');
    if (name === 'auto') return autoSheet();
    if (name === 'bc-stop') { if (bc && !bc.done) { bc.stop = true; bc.reason = 'Рассылка остановлена'; if (!bc.token) bcFinish(bc); renderBc(); } return; }
    if (name === 'bc-close') { if (bc && bc.done) { bc = null; bcKeep(); renderBc(); } return; }
    if (name === 'bc-go') { tap(); return bcResume(); }
  }

  // ---- «Список аккаунтов» layout ----
  function lastChat(id) {
    var best = null;
    (cache(id).chats || []).forEach(function (c) { if (!best || tv(c.time) > tv(best.time)) best = c; });
    return best;
  }
  function renderHome() {
    var q = $('hq').value.trim().toLowerCase(), t = totalShown(), n = 0;
    var h = q ? '' : GR.chips() + '<button class="hr' + (t ? ' u' : '') + '" data-open="chats"><span class="a feed">' + ico('chats') + '</span><span class="m"><span class="t"><span class="n">Все чаты</span></span>' +
      '<span class="b"><span class="p">' + (GR.current() ? 'Чаты этой группы одним списком' : 'Чаты всех аккаунтов одним списком') + '</span>' + (t ? '<b>' + cap(t) + '</b>' : '') + '</span></span></button>';
    // the search looks through every account, whatever the group
    (q ? S.accounts : GR.shown()).forEach(function (a) {
      if (q && a.name.toLowerCase().indexOf(q) < 0) return;
      n++;
      var l = live[a.id], asleep = !(l && l.frame) || l.patrol, lc = lastChat(a.id), u = unreadOf(a);
      var p = lc ? esc(lc.name) + ': ' + esc(lc.preview) : a.signed ? 'Чатов пока нет' : 'Нажмите, чтобы войти';
      h += '<button class="hr' + (u ? ' u' : '') + (asleep ? ' sleep' : '') + '" data-open="' + a.id + '" data-hold="acc"><span class="a" style="' + avaStyle(a) + '">' + (a.avatar ? '' : esc(initials(a.name))) + '</span>' +
        '<span class="m"><span class="t"><span class="n">' + esc(a.name) + (a.pinned ? ico('pin', 'mini') : '') + '</span><span class="tm">' + (lc ? esc(lc.time) : '') + '</span></span>' +
        '<span class="b"><span class="p">' + p + '</span>' + (u ? '<b>' + cap(u) + '</b>' : a.attention ? '<b class="dot"></b>' : asleep ? '<span class="z">' + ico('moon') + '</span>' : '') + '</span></span></button>';
    });
    if (q && !n) h += emptyBox('search', 'Ничего не найдено', 'Нет аккаунтов с таким названием');
    h += '<button class="addrow" data-act="add">+ Добавить аккаунт</button>';
    var old = $('hrows').querySelector('.grpchips'), left = old ? old.scrollLeft : 0;
    $('hrows').innerHTML = h;
    if (left && (old = $('hrows').querySelector('.grpchips'))) old.scrollLeft = left;
  }
  $('hq').addEventListener('input', renderHome);
  $('home').querySelector('.gear').innerHTML = ico('gear');
  $('hrows').addEventListener('click', function (e) { var g = e.target.closest('[data-grp]'); if (g) { tap(); GR.pick(g.dataset.grp); return; } var r = e.target.closest('[data-open]'); if (r) { tap(); show(r.dataset.open); } });
  function renderNav() {
    if ($('nav').hidden) return;
    var other = 0;
    S.accounts.forEach(function (a) { if (a.id !== S.active) other += unreadOf(a); });
    $('navb').hidden = !other; $('navb').textContent = cap(other);
    var a = acc(S.active);
    $('navt').innerHTML = a ? '<i style="' + avaStyle(a) + '">' + (a.avatar ? '' : esc(initials(a.name))) + '</i>' + esc(a.name) : 'Все чаты';
  }
  // iOS back gesture: a swipe from the left edge goes back to the account list (layout «Список»)
  (function () {
    var x0 = 0, y0 = 0, on = false;
    document.addEventListener('touchstart', function (e) {
      var t = e.touches[0];
      on = S.layout === 'list' && S.active !== 'home' && t.clientX < 24 && $('sheet').hidden;
      x0 = t.clientX; y0 = t.clientY;
    }, { passive: true });
    document.addEventListener('touchend', function (e) {
      if (!on) return; on = false;
      var t = e.changedTouches[0];
      if (t.clientX - x0 > 70 && Math.abs(t.clientY - y0) < 60) show('home');
    }, { passive: true });
  })();

  // ---- «Все чаты» and «Входящие» ----
  var tab = 'chats', filter = 'all';
  /** «Входящие» and «Все чаты» are the two tabs of one list. */
  function openTab(t) {
    tab = t;
    Array.prototype.forEach.call($('list').querySelector('.seg').children, function (x) { x.classList.toggle('on', x.dataset.tab === t); });
    show('chats');
  }
  $('list').querySelector('.seg').addEventListener('click', function (e) {
    var b = e.target.closest('button'); if (!b) return;
    tab = b.dataset.tab; tap();
    Array.prototype.forEach.call(this.children, function (x) { x.classList.toggle('on', x === b); });
    renderList(); renderStrip();
    // the other tab's list slides in from its side (motion layer: slide)
    var r = $('rows');
    if (r.animate && !reduceMotion()) r.animate([{ opacity: 0, transform: 'translateX(' + (tab === 'feed' ? '' : '-') + '24px)' }, { opacity: 1, transform: 'none' }], { duration: 250, easing: 'cubic-bezier(.25,1,.5,1)' });
  });
  $('q').addEventListener('input', renderList);
  $('chips').addEventListener('click', function (e) {
    var b = e.target.closest('button'); if (!b) return;
    if (b.dataset.f === 'clear-feed') { tap(); confirmSheet('Очистить «Входящие»?', 'Сообщения останутся в чатах, пропадёт только этот список.', 'Очистить', function () { S.feed = S.feed.filter(function (f) { return !GR.shows(f.account); }); save(); renderList(); renderStrip(); }, true); return; }
    if (b.dataset.f === 'read-all') { tap(); var many = unreadShown.slice(); confirmSheet('Прочитать все?', 'Прочитанными станут чаты из этого списка: ' + many.length + '. Собеседники увидят, что вы прочитали сообщения.', 'Прочитать', function () { markRead(many); }); return; }
    filter = filter === b.dataset.f && b.dataset.f !== 'all' ? 'all' : b.dataset.f; tap(); renderList();
  });
  /** An empty screen as in the whole family: an icon, a bold line, a grey line. */
  function emptyBox(icon, title, text) {
    return '<div class="empty">' + ico(icon) + '<b>' + title + '</b>' + (text ? '<p>' + text + '</p>' : '') + '</div>';
  }
  function tv(t) {
    var m = /^(\d+):(\d+)$/.exec(t || '');
    if (m) return 1e6 + (+m[1]) * 60 + (+m[2]);
    if (/^(вчера|yesterday)$/i.test(t)) return 5e5;
    return /^(пн|вт|ср|чт|пт|сб|вс|mon|tue|wed|thu|fri|sat|sun)/i.test(t) ? 1e5 : 0;
  }
  function labelsOf(key) { return (S.chatLabels[key] || []).map(function (id) { return S.labels.filter(function (l) { return l.id === id; })[0]; }).filter(Boolean); }
  function rowsAll() {
    var all = [];
    GR.shown().forEach(function (a) { (cache(a.id).chats || []).forEach(function (c, i) { all.push([a, c, i]); }); });
    return all;
  }
  // «Прочитано» / «Прочитать все» (shared/forward.js, __hoviRead); a sleeping account is left alone
  var unreadShown = [];
  function markRead(list) {
    var by = {}, asleep = 0;
    list.forEach(function (x) { (by[x[0]] = by[x[0]] || []).push(x[1]); });
    Object.keys(by).forEach(function (id) {
      var w = win(id), n = -1;
      try { n = w && w.__hoviRead ? w.__hoviRead(by[id]) : -1; } catch (e) { n = -1; }
      if (n < 0) asleep++;
    });
    if (asleep) note(Object.keys(by).length === 1 ? 'Аккаунт спит: откройте его, чтобы отметить чаты прочитанными' : 'Спят аккаунтов: ' + asleep + '. Их чаты остались непрочитанными');
  }
  function renderList() {
    if ($('list').hidden) return;
    var feed = tab === 'feed', news = feedShown().length;
    $('srchrow').hidden = feed;
    $('list').querySelector('[data-tab="feed"]').textContent = 'Входящие' + (news ? ' · ' + cap(news) : '');
    var rows = $('rows');
    renderBc();
    if (feed) {
      $('chips').innerHTML = news ? '<button data-f="clear-feed">Очистить</button>' : '';
      rows.innerHTML = news ? S.feed.map(function (f, i) {
        var a = acc(f.account); if (!a || !GR.shows(a.id)) return '';
        return '<button class="gr" data-feed="' + i + '"><span class="gw"><span class="c" style="' + avaStyle(a) + '">' + (a.avatar ? '' : esc(initials(a.name))) + '</span></span>' +
          '<span class="gm"><span class="gt"><span class="fa" style="flex:1">' + esc(a.name) + '</span><small>' + hm(f.time) + '</small></span><span class="gn" style="display:block">' + esc(f.title) + '</span><span class="gp" style="display:block">' + esc(f.body) + '</span></span></button>';
      }).join('') : emptyBox('bell', 'Новых сообщений нет', GR.current() ? 'Показаны только аккаунты группы «' + esc(GR.current().name) + '»' : 'Здесь появятся сообщения всех аккаунтов, пока Hivo Space открыт');
      return;
    }
    var q = $('q').value.trim().toLowerCase();
    var all = rowsAll(), now = Date.now();
    // put off («Отложить на 1 ч», a reminder): not among the unread until then, as in Hivogram
    var isUnread = function (r) { return !!r[1].unread && !((M.reminders[metaKey(r[0].id, r[1].name)] || 0) > now); };
    var unread = all.filter(isUnread).length;
    var rem = all.filter(function (r) { return M.reminders[metaKey(r[0].id, r[1].name)]; }).length;
    var chip = function (f, label, n, dot) { return '<button data-f="' + esc(f) + '"' + (filter === f ? ' class="on"' : '') + '>' + (dot ? '<i style="background:' + dot + '"></i>' : '') + '<span class="cn">' + esc(label) + '</span>' + (n ? '<b>' + n + '</b>' : '') + '</button>'; };
    $('chips').innerHTML = chip('all', 'Все') + chip('unread', 'Непрочитанные', unread) + (filter === 'unread' && unread ? '<button class="act" data-f="read-all">Прочитать все</button>' : '') + (rem ? chip('remind', 'Напоминания', rem) : '') +
      M.statuses.map(function (s) { var n = all.filter(function (r) { return M.chat_status[metaKey(r[0].id, r[1].name)] === s.id; }).length; return n ? chip('s:' + s.id, s.name, n, s.color) : ''; }).join('') +
      S.labels.map(function (l) { var n = all.filter(function (r) { return (S.chatLabels[metaKey(r[0].id, r[1].name)] || []).indexOf(l.id) >= 0; }).length; return n ? chip('l:' + l.id, l.name, n, l.color) : ''; }).join('') +
      (GR.shown().length > 1 ? GR.shown().map(function (a) { return chip('a:' + a.id, a.name, 0, a.color); }).join('') : '');
    var ruled = sortCmp();
    var list = all.filter(function (r) {
      var key = metaKey(r[0].id, r[1].name);
      if (filter === 'unread' && !isUnread(r)) return false;
      if (filter === 'remind' && !M.reminders[key]) return false;
      if (filter.indexOf('s:') === 0 && M.chat_status[key] !== filter.slice(2)) return false;
      if (filter.indexOf('l:') === 0 && (S.chatLabels[key] || []).indexOf(filter.slice(2)) < 0) return false;
      if (filter.indexOf('a:') === 0 && r[0].id !== filter.slice(2)) return false;
      return !q || r[1].name.toLowerCase().indexOf(q) >= 0 || (r[1].preview || '').toLowerCase().indexOf(q) >= 0 || (M.notes[key] || '').toLowerCase().indexOf(q) >= 0;
    }).sort(function (x, y) {
      if (filter === 'remind') return (M.reminders[metaKey(x[0].id, x[1].name)] || 0) - (M.reminders[metaKey(y[0].id, y[1].name)] || 0);
      return ruled(x, y) || tv(y[1].time) - tv(x[1].time) || x[2] - y[2];
    });
    if (filter === 'unread') unreadShown = list.map(function (r) { return [r[0].id, r[1].name]; });
    // account search: accounts whose name matches, above the chats
    var accs = q ? S.accounts.filter(function (a) { return a.name.toLowerCase().indexOf(q) >= 0; }) : [];
    var h = accs.length ? '<p class="sec">Аккаунты</p>' + accs.map(function (a) {
      return '<button class="gr" data-open="' + a.id + '"><span class="gw"><span class="c" style="' + avaStyle(a) + '">' + (a.avatar ? '' : esc(initials(a.name))) + '</span></span><span class="gm"><span class="gt"><span class="gn">' + esc(a.name) + '</span></span><span class="gb"><span class="gp">Открыть аккаунт</span>' + (unreadOf(a) ? '<b>' + cap(unreadOf(a)) + '</b>' : '') + '</span></span></button>';
    }).join('') + (list.length ? '<p class="sec">Чаты</p>' : '') : '';
    h += list.slice(0, 400).map(function (r) {
      var a = r[0], c = r[1], key = metaKey(a.id, c.name), st = statusOf(key), at = M.reminders[key], ls = labelsOf(key);
      var av = c.avatar ? 'background-image:url(\'' + css(c.avatar) + '\')' : 'background:' + chatColor(c.name);
      var tags = (st ? '<span class="pill" style="--c:' + st.color + '"><i></i>' + esc(st.name) + '</span>' : '') +
        (ls.length ? '<span class="lab" style="--c:' + ls[0].color + '">' + esc(ls[0].name) + (ls.length > 1 ? ' +' + (ls.length - 1) : '') + '</span>' : '');
      // the note's first words on a line of their own, read without opening the chat
      var noteLine = M.notes[key] ? '<span class="nt">' + ico('note', 'ni') + '<span>' + esc(String(M.notes[key]).split('\n')[0].slice(0, 120)) + '</span></span>' : '';
      var icons = at ? '<span class="rt' + (at <= now ? ' due' : '') + '">' + ico('bell', 'ni') + esc(remindShort(at)) + '</span>' : '';
      var muted = a.personalOnly && (c.kind === 'group' || c.kind === 'channel');
      return '<button class="gr' + (c.unread && !muted ? ' u' : '') + '" data-acc="' + a.id + '" data-chat="' + esc(c.name) + '" data-hold="chat"><span class="gw"><span class="c" style="' + av + '">' + (c.avatar ? '' : esc(initials(c.name))) + '</span>' +
        '<i style="background:' + a.color + '">' + esc((a.name[0] || '').toUpperCase()) + '</i></span><span class="gm"><span class="gt"><span class="gn">' + esc(c.name) + '</span>' + icons + '<small>' + esc(c.time) + '</small></span>' +
        '<span class="gb">' + tags + '<span class="gp">' + esc(c.preview) + '</span>' + (c.unread ? '<b' + (muted ? ' class="mute"' : '') + '>' + cap(c.unread) + '</b>' : '') + '</span>' + noteLine + '</span></button>';
    }).join('');
    if (!h) h = q ? emptyBox('search', 'Ничего не найдено', 'Попробуйте другое имя или слово') : filter !== 'all' ? emptyBox('chats', 'Здесь пусто', 'Ни один чат не подходит под этот фильтр') :
      GR.current() && !GR.shown().length ? emptyBox('folder', 'В группе нет аккаунтов', 'Добавьте их в настройках, «Группы аккаунтов»') : emptyBox('chats', 'Чатов пока нет', 'Они появятся, когда аккаунты загрузятся');
    var loading = GR.shown().filter(function (a) { return !cache(a.id).chats.length && live[a.id] && live[a.id].frame; });
    if (!q && filter === 'all' && loading.length) h = '<p class="sec soft">' + ico('reload', 'mi spin') + 'Загружаются: ' + esc(loading.map(function (a) { return a.name; }).join(', ')) + '</p>' + h;
    rows.innerHTML = h;
  }
  $('rows').addEventListener('click', function (e) {
    var r = e.target.closest('.gr'); if (!r) return;
    tap();
    if (r.dataset.open) return show(r.dataset.open);
    if (r.dataset.acc) openChat(r.dataset.acc, r.dataset.chat);
    else if (r.dataset.feed) {
      var f = S.feed[+r.dataset.feed]; if (!f || !acc(f.account)) return;
      show(f.account);
      var w = win(f.account);
      if (!(f.nid && w && w.__gemspaceOpen && w.__gemspaceOpen(f.nid))) openChat(f.account, f.title);
    }
  });

  // ---- banner (a message of another account, a reminder, a result); swipe up to dismiss ----
  var bannerT = 0, bannerGo = null;
  function banner(a, n, go) {
    var t = $('toast');
    bannerGo = go || null;
    t.innerHTML = (a ? '<span class="a" style="' + avaStyle(a) + '">' + (a.avatar ? '' : esc(initials(a.name))) + '</span>' : '') + '<span class="m">' +
      (a ? '<small>' + esc(a.name) + '</small>' : '') + '<b>' + esc(n.title) + '</b>' + (n.body ? '<p>' + esc(n.body) + '</p>' : '') + '</span>';
    clearTimeout(bannerOutT); // a banner still sliding away must not take this one with it
    t.hidden = false; t.classList.remove('out');
    clearTimeout(bannerT);
    bannerT = setTimeout(hideBanner, a ? 4500 : 3500);
  }
  var bannerOutT = 0;
  function hideBanner() { var t = $('toast'); t.classList.add('out'); clearTimeout(bannerOutT); bannerOutT = setTimeout(function () { t.hidden = true; t.classList.remove('out'); }, 200); }
  function note(text) { banner(null, { title: text }); }
  (function () {
    var t = $('toast'), y0 = 0;
    t.addEventListener('touchstart', function (e) { y0 = e.touches[0].clientY; }, { passive: true });
    t.addEventListener('touchend', function (e) { if (y0 - e.changedTouches[0].clientY > 20) { clearTimeout(bannerT); hideBanner(); bannerGo = null; } }, { passive: true });
    t.addEventListener('click', function () { clearTimeout(bannerT); hideBanner(); if (bannerGo) bannerGo(); bannerGo = null; });
  })();

  // ---- sheets: bottom sheets as on iOS, pulled down or tapped outside to close ----
  /** The section of the capsule whose page is open: a page takes the whole screen under the capsule (as in Hivo WA and Hivo Max). */
  var pageOf = '';
  function setPage(k) { if (pageOf === k) return; pageOf = k; renderStrip(); }
  function sheet(html, opts) {
    var s = $('sheet');
    s.classList.toggle('page', !!(opts && opts.page));
    setPage(opts && opts.page || '');
    modRefresh = function () {};
    clearTimeout(sheetOutT); // a sheet still sliding down must not empty this one at its end
    var again = !s.hidden && !s.classList.contains('out');
    s.innerHTML = '<div class="pane' + (opts && opts.tall ? ' tall' : '') + (again ? ' swap' : '') + '">' + (opts && opts.page ? '' : '<div class="grab"></div>') + html + '</div>';
    s.hidden = false; s.classList.remove('out');
    var pane = s.firstChild;
    if (!(opts && opts.page)) dragClose(pane);
    return pane;
  }
  function closeSheet() {
    var s = $('sheet');
    if (s.hidden) return;
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    s.classList.add('out'); modRefresh = function () {}; setPage('');
    clearTimeout(sheetOutT);
    sheetOutT = setTimeout(function () { s.hidden = true; s.classList.remove('out'); s.innerHTML = ''; }, 200);
  }
  var sheetOutT = 0, modRefresh = function () {}; // draws the open module's tabs again when something was sent
  function pageHead(title, tabs) {
    return '<div class="sh-top"><div class="sh-head"><h1>' + title + '</h1><button class="x" data-act="close" aria-label="Закрыть">✕</button></div>' +
      (tabs ? '<div class="seg3 ptabs" role="tablist">' + tabs.map(function (t, i) { return '<button role="tab" data-pt="' + t[0] + '" aria-selected="' + !i + '"' + (i ? '' : ' class="on"') + '>' + t[1] + '</button>'; }).join('') + '</div>' : '') + '</div>';
  }
  function pageTabs(box) {
    box.querySelector('.ptabs').addEventListener('click', function (e) {
      var b = e.target.closest('[data-pt]'); if (!b) return; tap();
      Array.prototype.forEach.call(this.children, function (x) { x.classList.toggle('on', x === b); x.setAttribute('aria-selected', String(x === b)); });
      Array.prototype.forEach.call(box.querySelectorAll('[data-pane]'), function (x) { x.hidden = x.dataset.pane !== b.dataset.pt; });
      box.scrollTop = 0;
    });
  }
  $('sheet').addEventListener('click', function (e) { if (e.target === this) closeSheet(); });
  function dragClose(pane) {
    var y0 = 0, dy = 0, on = false;
    pane.addEventListener('touchstart', function (e) {
      on = pane.scrollTop <= 0 && !e.target.closest('input, textarea, .noswipe');
      y0 = e.touches[0].clientY; dy = 0;
    }, { passive: true });
    pane.addEventListener('touchmove', function (e) {
      if (!on) return;
      dy = e.touches[0].clientY - y0;
      if (dy > 0) { pane.style.transition = 'none'; pane.style.transform = 'translateY(' + dy + 'px)'; }
    }, { passive: true });
    pane.addEventListener('touchend', function () {
      if (!on) return; on = false;
      pane.style.transition = '';
      if (dy > 110) closeSheet(); else pane.style.transform = '';
    }, { passive: true });
  }
  // the family confirmation (as Hivo WA / Max / Hivogram): a small card in the middle over a dim, the question,
  // one line of what happens, «Отмена» and the action on the right (a dangerous one in red)
  function confirmSheet(title, text, ok, go, danger) {
    closeSheet();
    var d = document.createElement('div');
    d.className = 'hv-dlg';
    d.setAttribute('role', 'alertdialog');
    d.setAttribute('aria-modal', 'true');
    d.innerHTML = '<div class="dbox"><b>' + esc(title) + '</b>' + (text ? '<p>' + esc(text) + '</p>' : '') +
      '<div class="b"><button class="mute" data-v="0">Отмена</button><button data-v="1"' + (danger ? ' class="danger"' : '') + '>' + esc(ok) + '</button></div></div>';
    document.body.appendChild(d);
    var done = false;
    d.addEventListener('click', function (e) {
      var b = e.target.closest('[data-v]');
      if (!b && e.target !== d) return;
      if (done) return; done = true;
      tap();
      d.classList.add('out');
      setTimeout(function () { d.remove(); }, 180);
      if (b && b.dataset.v === '1') go();
    });
  }
  function actionSheet(title, sub, items) {
    var box = sheet('<h2>' + esc(title) + '</h2>' + (sub ? '<p class="sub">' + sub + '</p>' : '') + '<div class="mgroup">' +
      items.map(function (it, i) { return it ? '<button class="mi' + (it.red ? ' red' : '') + '" data-i="' + i + '">' + (it.icon ? ico(it.icon) : '') + '<span>' + esc(it.label) + (it.hint ? '<em>' + esc(it.hint) + '</em>' : '') + '</span>' + '</button>' : ''; }).join('') +
      '</div><button class="gbtn" data-act="close">Отмена</button>');
    box.addEventListener('click', function (e) { var b = e.target.closest('[data-i]'); if (b) { tap(); items[+b.dataset.i].go(); } });
    return box;
  }

  // ---- accounts ----
  function swatches(color) {
    return '<div class="sws" id="ecol">' + COLORS.map(function (c) { return '<button data-c="' + c + '" style="background:' + c + '"' + (c === color ? ' class="sel"' : '') + ' aria-label="Цвет">' + (c === color ? ico('check') : '') + '</button>'; }).join('') + '</div>';
  }
  function pickColor(box, cb) {
    box.querySelector('#ecol').addEventListener('click', function (e) {
      var b = e.target.closest('button'); if (!b) return;
      tap(); cb(b.dataset.c);
      Array.prototype.forEach.call(this.children, function (x) { x.classList.toggle('sel', x === b); x.innerHTML = x === b ? ico('check') : ''; });
    });
  }
  // at most this many accounts, as in the other Hivo Space versions (store.rs MAX_ACCOUNTS)
  var MAX_ACCOUNTS = 50;
  function editSheet(id) {
    var a = id ? acc(id) : null;
    if (!a && S.accounts.length >= MAX_ACCOUNTS) return note('Не больше ' + MAX_ACCOUNTS + ' аккаунтов');
    var color = a ? a.color : COLORS[S.accounts.length % COLORS.length];
    var box = sheet('<div class="hero"><span class="hava" id="eava" style="background:' + color + '">' + esc(initials(a ? a.name : '?')) + '</span><h2>' + (a ? 'Изменить аккаунт' : 'Новый аккаунт') + '</h2>' +
      (a ? '' : '<p class="sub">Откроется веб-версия Gem Space, войдите так же, как в браузере</p>') + '</div>' +
      '<div class="scard pad"><div class="fld">Название</div><input class="inp" id="ename" maxlength="40" enterkeyhint="done" autocomplete="off" placeholder="Например, Продажи" value="' + esc(a ? a.name : '') + '">' +
      '<div class="fld" style="padding-top:16px">Цвет</div>' + swatches(color) + '</div>' +
      '<button class="pbtn" id="eok">' + (a ? 'Сохранить' : 'Добавить и войти') + '</button><button class="gbtn" data-act="close">Отмена</button>');
    var nameEl = box.querySelector('#ename'), ava = box.querySelector('#eava');
    nameEl.addEventListener('input', function () { ava.textContent = initials(nameEl.value || '?'); });
    pickColor(box, function (c) { color = c; ava.style.background = c; });
    function done() {
      var name = nameEl.value.trim() || 'Аккаунт ' + (S.accounts.length + 1);
      if (a) { a.name = name.slice(0, 40); a.color = color; save(); closeSheet(); renderStrip(); renderList(); return; }
      if (S.accounts.length >= MAX_ACCOUNTS) { closeSheet(); return note('Не больше ' + MAX_ACCOUNTS + ' аккаунтов'); }
      var nid = uid('a');
      S.accounts.push({ id: nid, name: name.slice(0, 40), color: color });
      GR.added(nid);
      save(); closeSheet(); show(nid);
    }
    box.querySelector('#eok').addEventListener('click', done);
    nameEl.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); done(); } });
    if (!a) setTimeout(function () { nameEl.focus(); }, 320);
  }
  function phoneText(a) { return a.phone ? '+' + a.phone.replace(/^7(\d{3})(\d{3})(\d\d)(\d\d)$/, '7 $1 $2-$3-$4') : ''; }
  function copyText(text) {
    var t = document.createElement('textarea');
    t.value = text; t.readOnly = true; t.style.cssText = 'position:fixed;top:0;opacity:0;font-size:16px';
    document.body.appendChild(t); t.select(); t.setSelectionRange(0, text.length);
    try { document.execCommand('copy'); } catch (e) {}
    t.remove();
  }
  function menu(id) {
    var a = acc(id); if (!a) return;
    var l = live[id], up = l && l.frame && !l.patrol, near = GR.shows(id) ? GR.shown() : S.accounts, i = near.indexOf(a), vert = S.layout === 'list';
    actionSheet(a.name, unreadOf(a) ? 'Непрочитанных: ' + unreadOf(a) : '', [
      a.phone ? { icon: 'copy', label: 'Скопировать ' + phoneText(a), go: function () { copyText(phoneText(a)); closeSheet(); note('Номер скопирован'); } } : null,
      { icon: 'edit', label: 'Изменить название и цвет', go: function () { editSheet(id); } },
      { icon: 'reload', label: 'Перезагрузить', go: function () { closeSheet(); sleep(id); if (S.active === id) show(id); else wake(id); } },
      up && id !== S.active && !a.pinned ? { icon: 'moon', label: 'Усыпить сейчас', go: function () { closeSheet(); sleep(id); } } : null,
      { icon: 'pin', label: a.pinned ? 'Можно усыплять' : 'Не усыплять', hint: a.pinned ? '' : 'Всегда загружен', go: function () { closeSheet(); a.pinned = !a.pinned; save(); if (a.pinned) wake(id); renderStrip(); } },
      { icon: 'globe', label: 'Прокси', hint: proxyHint(a), go: function () { proxySheet(id); } },
      { icon: 'user', label: a.personalOnly ? 'Все сообщения' : 'Только личные сообщения', hint: a.personalOnly ? 'Сейчас: только личные' : 'Без счётчика групп и каналов', go: function () { closeSheet(); a.personalOnly = !a.personalOnly; save(); renderStrip(); renderList(); } },
      { icon: 'folder', label: 'Группа', hint: GR.of(id) ? GR.of(id).name : 'Без группы', go: function () { GR.accountMenu(id); } },
      i > 0 ? { icon: 'left', label: vert ? 'Выше' : 'Левее', go: function () { closeSheet(); move(a, -1); } } : null,
      i < near.length - 1 ? { icon: 'right', label: vert ? 'Ниже' : 'Правее', go: function () { closeSheet(); move(a, 1); } } : null,
      { icon: 'trash', label: 'Удалить аккаунт', red: true, go: function () { confirmDelete(id); } },
    ]);
  }
  function move(a, d) {
    // past the neighbour one sees: the accounts of other groups are skipped
    var near = GR.shows(a.id) ? GR.shown() : S.accounts, to = near[near.indexOf(a) + d]; if (!to) return;
    var at = S.accounts.indexOf(to); S.accounts.splice(S.accounts.indexOf(a), 1); S.accounts.splice(at, 0, a); save(); renderStrip(); renderList();
  }
  function confirmDelete(id) {
    var a = acc(id);
    confirmSheet('Удалить «' + a.name + '»?', 'Вход в этот аккаунт на iPhone будет сброшен, его заметки, статусы и метки удалятся. Сам аккаунт Gem Space и его чаты не пострадают.', 'Удалить', function () {
      sleep(id);
      var P = 'hovi:' + id + ':', keys = [];
      for (var i = 0; i < localStorage.length; i++) { var k = localStorage.key(i); if (k && k.indexOf(P) === 0) keys.push(k); }
      keys.forEach(function (k) { localStorage.removeItem(k); });
      try { if (indexedDB.databases) indexedDB.databases().then(function (l) { l.forEach(function (d) { if (d.name && d.name.indexOf(P) === 0) indexedDB.deleteDatabase(d.name); }); }); } catch (e) {}
      var p = id + '|';
      [M.notes, M.chat_status, M.reminders, S.chatLabels].forEach(function (m) { Object.keys(m).forEach(function (k) { if (k.indexOf(p) === 0) delete m[k]; }); });
      setCookie('hovi_px_' + id, '');
      GR.removed(id);
      S.accounts = S.accounts.filter(function (x) { return x.id !== id; });
      delete S.cache[id]; delete live[id]; delete S.sent[id]; delete S.sentAt[id];
      S.feed = S.feed.filter(function (f) { return f.account !== id; });
      // the automatic answers' books too: nothing of a deleted account stays behind
      [S.ai.hist, S.ai.handoff, S.night.done, S.rp.waiting, S.told].forEach(function (m) { Object.keys(m).forEach(function (k) { if (k.indexOf(p) === 0) delete m[k]; }); });
      S.journal = S.journal.filter(function (l) { return l.account !== id; });
      delete S.night.texts[id]; delete S.ai.sent[id];
      [S.night, S.ai, S.rp].forEach(function (c) { c.off = c.off.filter(function (x) { return x !== id; }); });
      S.rp.done = S.rp.done.filter(function (k) { return k.indexOf(p) !== 0; });
      delete S.rp.sent[id];
      Object.keys(aiTimers).forEach(function (k) { if (k.indexOf(p) === 0) { clearTimeout(aiTimers[k]); delete aiTimers[k]; } });
      if (filter === 'a:' + id) filter = 'all';
      saveNow();
      show(S.active === id ? (S.layout === 'list' ? 'home' : S.accounts[0] ? S.accounts[0].id : 'chats') : S.active);
    }, true);
  }

  // ---- chat actions (long press in «Все чаты»): template, status, reminder, note, labels, leave ----
  var GONE = {
    group: { item: 'Покинуть группу', ok: 'Покинуть', text: 'Вы выйдете из группы, и она сразу удалится из списка чатов этого аккаунта. Вернуться можно будет только по новому приглашению.' },
    channel: { item: 'Покинуть канал', ok: 'Покинуть', text: 'Вы отпишетесь от канала, и он сразу удалится из списка чатов этого аккаунта.' },
    p2p: { item: 'Удалить чат', ok: 'Удалить', text: 'Переписка удалится из списка чатов этого аккаунта.' },
  };
  function chatActions(accId, name) {
    var a = acc(accId); if (!a) return;
    var key = metaKey(accId, name), st = statusOf(key), at = M.reminders[key], ls = labelsOf(key);
    var c = (cache(accId).chats || []).filter(function (x) { return x.name === name; })[0] || {};
    var kinds = c.kind && GONE[c.kind] ? [c.kind] : ['group', 'p2p'];
    actionSheet(name, '<i class="adot" style="background:' + a.color + '"></i>' + esc(a.name), (c.unread ? [{ icon: 'check', label: 'Прочитано', go: function () { markRead([[accId, name]]); } }] : []).concat([
      { icon: 'clock', label: 'Отложить на 1 ч', go: function () { M.reminders[key] = Date.now() + 36e5; delete S.told[key]; saveMeta(); note('Чат отложен. Напомню ' + remindText(M.reminders[key])); } },
      { icon: 'bolt', label: 'Ответить шаблоном', go: function () { pickTemplate(accId, name); } },
      { icon: 'flag', label: st ? 'Статус: ' + st.name : 'Статус', go: function () { statusSheet(key); } },
      { icon: 'clock', label: at ? 'Напоминание: ' + remindText(at) : 'Напомнить', go: function () { remindSheet(key, name); } },
      { icon: 'note', label: M.notes[key] ? 'Изменить заметку' : 'Заметка', hint: M.notes[key] ? M.notes[key].slice(0, 40) : '', go: function () { noteSheet(key, name); } },
      { icon: 'tag', label: ls.length ? 'Метки: ' + ls[0].name + (ls.length > 1 ? ' +' + (ls.length - 1) : '') : 'Метки', go: function () { labelsSheet(key, name); } },
    ]).concat(kinds.map(function (k) { return { icon: k === 'p2p' ? 'trash' : 'out', label: GONE[k].item, red: true, go: function () { leaveChat(accId, name, k); } }; })));
  }
  function statusSheet(key) {
    var cur = M.chat_status[key];
    var box = sheet('<h2>Статус</h2><p class="sub">' + esc(key.slice(key.indexOf('|') + 1)) + '</p><div class="mgroup">' +
      M.statuses.map(function (s) { return '<button class="mi" data-s="' + esc(s.id) + '"><i class="dotc" style="background:' + s.color + '"></i><span>' + esc(s.name) + '</span>' + (cur === s.id ? ico('check', 'ok') : '') + '</button>'; }).join('') +
      '<button class="mi" data-s="+">' + ico('plus') + '<span>Новый статус…</span></button>' + (cur ? '<button class="mi red" data-s="-">' + ico('trash') + '<span>Без статуса</span></button>' : '') +
      '</div><button class="gbtn" data-act="close">Отмена</button>');
    box.addEventListener('click', function (e) {
      var b = e.target.closest('[data-s]'); if (!b) return; tap();
      var v = b.dataset.s;
      if (v === '+') return nameColorSheet('Новый статус', '', COLORS[M.statuses.length % COLORS.length], function (n, c) {
        if (M.statuses.length >= 12) return note('Не больше 12 статусов');
        var s = { id: uid('s'), name: n, color: c }; M.statuses.push(s); M.chat_status[key] = s.id; saveMeta(); closeSheet();
      });
      if (v === '-') delete M.chat_status[key]; else M.chat_status[key] = v;
      saveMeta(); closeSheet();
    });
  }
  function nameColorSheet(title, name, color, done, del) {
    var box = sheet('<h2>' + esc(title) + '</h2><div class="scard pad"><div class="fld">Название</div><input class="inp" id="nn" maxlength="30" enterkeyhint="done" autocomplete="off" value="' + esc(name) + '">' +
      '<div class="fld" style="padding-top:16px">Цвет</div>' + swatches(color) + '</div><button class="pbtn" id="nok">Сохранить</button>' +
      (del ? '<button class="gbtn red" id="ndel">Удалить</button>' : '') + '<button class="gbtn" data-act="close">Отмена</button>');
    pickColor(box, function (c) { color = c; });
    var inp = box.querySelector('#nn');
    var go = function () { var n = inp.value.trim(); if (!n) { inp.focus(); return; } done(n.slice(0, 30), color); };
    box.querySelector('#nok').addEventListener('click', go);
    inp.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); go(); } });
    if (del) box.querySelector('#ndel').addEventListener('click', del);
    if (!name) setTimeout(function () { inp.focus(); }, 320);
  }
  function at9(days) { var d = new Date(); d.setDate(d.getDate() + days); d.setHours(9, 0, 0, 0); return d.getTime(); }
  function remindSheet(key, name) {
    var cur = M.reminders[key];
    var mon = (8 - new Date().getDay()) % 7 || 7;
    var q = [['Через 1 час', Date.now() + 36e5], ['Через 3 часа', Date.now() + 3 * 36e5], ['Завтра в 9:00', at9(1)], ['В понедельник в 9:00', at9(mon)]];
    var local = function (t) { return new Date(t - new Date(t).getTimezoneOffset() * 6e4).toISOString().slice(0, 16); };
    var box = sheet('<h2>Напомнить</h2><p class="sub">' + esc(name) + (cur ? ' · сейчас ' + remindText(cur) : '') + '</p><div class="mgroup">' +
      q.map(function (x, i) { return '<button class="mi" data-q="' + i + '">' + ico('clock') + '<span>' + x[0] + '</span><small>' + remindText(x[1]) + '</small></button>'; }).join('') +
      '</div><div class="scard pad"><div class="fld">Своё время</div><input class="inp" type="datetime-local" id="rdt" value="' + local(cur || at9(1)) + '"><button class="sbtn wide" id="rset">Напомнить в это время</button></div>' +
      (cur ? '<button class="gbtn red" id="rdel">Убрать напоминание</button>' : '') + '<button class="gbtn" data-act="close">Отмена</button>');
    var set = function (t) { if (!(t > Date.now() - 6e4)) return note('Выберите время в будущем'); M.reminders[key] = t; delete S.told[key]; saveMeta(); closeSheet(); note('Напомню ' + remindText(t)); };
    box.addEventListener('click', function (e) { var b = e.target.closest('[data-q]'); if (b) { tap(); set(q[+b.dataset.q][1]); } });
    box.querySelector('#rset').addEventListener('click', function () { set(new Date(box.querySelector('#rdt').value).getTime()); });
    if (cur) box.querySelector('#rdel').addEventListener('click', function () { delete M.reminders[key]; saveMeta(); closeSheet(); });
  }
  function noteSheet(key, name) {
    var box = sheet('<h2>Заметка</h2><p class="sub">' + esc(name) + '. Видна только вам, на этом iPhone</p><textarea class="inp area" id="ntx" maxlength="1000" placeholder="Например: оплатит в пятницу, нужен счёт на ИП">' + esc(M.notes[key] || '') + '</textarea>' +
      '<button class="pbtn" id="nsave">Сохранить</button>' + (M.notes[key] ? '<button class="gbtn red" id="ndel">Удалить заметку</button>' : '') + '<button class="gbtn" data-act="close">Отмена</button>');
    var tx = box.querySelector('#ntx');
    box.querySelector('#nsave').addEventListener('click', function () { var v = tx.value.trim(); if (v) M.notes[key] = v.slice(0, 1000); else delete M.notes[key]; saveMeta(); closeSheet(); });
    if (M.notes[key]) box.querySelector('#ndel').addEventListener('click', function () { delete M.notes[key]; saveMeta(); closeSheet(); });
    setTimeout(function () { tx.focus(); }, 320);
  }
  function labelsSheet(key, name) {
    var draw = function () {
      var mine = S.chatLabels[key] || [];
      return '<div class="grab"></div><h2>Метки</h2><p class="sub">' + esc(name) + '. Можно несколько</p><div class="mgroup">' +
        S.labels.map(function (l) { return '<button class="mi" data-l="' + esc(l.id) + '"><i class="dotc" style="background:' + l.color + '"></i><span>' + esc(l.name) + '</span>' + (mine.indexOf(l.id) >= 0 ? ico('check', 'ok') : '') + '</button>'; }).join('') +
        '<button class="mi" data-l="+">' + ico('plus') + '<span>Новая метка…</span></button></div><button class="gbtn" data-act="close">Готово</button>';
    };
    var box = sheet(draw().replace('<div class="grab"></div>', ''));
    box.addEventListener('click', function (e) {
      var b = e.target.closest('[data-l]'); if (!b) return; tap();
      if (b.dataset.l === '+') return nameColorSheet('Новая метка', '', COLORS[S.labels.length % COLORS.length], function (n, c) {
        if (S.labels.length >= 30) return note('Не больше 30 меток');
        var l = { id: uid('l'), name: n, color: c }; S.labels.push(l); (S.chatLabels[key] = S.chatLabels[key] || []).push(l.id); save(); renderList(); labelsSheet(key, name);
      });
      var list = S.chatLabels[key] = S.chatLabels[key] || [], at = list.indexOf(b.dataset.l);
      if (at >= 0) list.splice(at, 1); else list.push(b.dataset.l);
      if (!list.length) delete S.chatLabels[key];
      save(); renderList();
      box.innerHTML = draw();
    });
  }
  var goneToken = '';
  function leaveChat(accId, name, kind) {
    var g = GONE[kind];
    confirmSheet(g.item + ' «' + name + '»?', g.text, g.ok, function () {
      show(accId);
      var token = uid('g'); goneToken = token;
      when(accId, '__hoviGone', function (w) { w.__hoviGone(name, kind, token); }, 30000, function (err) { goneToken = ''; note(err); });
    }, true);
  }
  function goneResult(token, ok, error) {
    if (!goneToken || token !== goneToken) return false;
    goneToken = '';
    note(ok ? 'Готово: чат удалён из списка' : (error || 'Не получилось'));
    return true;
  }

  // ---- templates ----
  var tplToken = '', tplAccount = null;
  function pickTemplate(accId, name) {
    if (!M.templates.length) return templatesSheet();
    var box = sheet('<h2>Шаблон</h2><p class="sub">' + (name ? esc(name) + '. ' : '') + 'Вставится в поле сообщения, отправите вы сами</p><div class="mgroup">' +
      M.templates.map(function (t, i) { return '<button class="mi tpl" data-t="' + i + '">' + ico('bolt') + '<span><b>' + esc(t.title) + '</b><small>' + esc(t.text) + '</small></span></button>'; }).join('') +
      '</div><button class="gbtn" id="tedit">Изменить шаблоны…</button><button class="gbtn" data-act="close">Отмена</button>', { tall: true });
    box.addEventListener('click', function (e) { var b = e.target.closest('[data-t]'); if (b) { tap(); closeSheet(); insertTemplate(M.templates[+b.dataset.t].text, accId, name); } });
    box.querySelector('#tedit').addEventListener('click', templatesSheet);
  }
  function insertTemplate(text, accId, name) {
    var id = accId || S.active; if (!acc(id)) return;
    show(id);
    var token = uid('t'); tplToken = token; tplAccount = id;
    var names = (cache(id).chats || []).map(function (c) { return c.name; });
    when(id, '__gemspaceInsert', function (w) { w.__gemspaceInsert(name || null, text, names, token); }, 30000, function (err) { tplToken = ''; tplAccount = null; note(err); });
    setTimeout(function () { if (tplToken === token) { tplToken = ''; tplAccount = null; } }, 45000);
  }
  function tplResult(token, ok, error) {
    if (!tplToken || token !== tplToken) return false;
    tplToken = ''; tplAccount = null;
    if (!ok) note('Шаблон не вставлен: ' + (/^E_DUP/.test(error) ? 'два чата с таким именем, откройте нужный и вставьте вручную' : error || 'ошибка'));
    return true;
  }
  function templatesSheet() {
    var box = sheet('<h2>Шаблоны</h2><p class="sub">Готовые ответы для всех аккаунтов. {имя} заменится на имя из чата. Вставить: кнопка ⚡ у поля сообщения в Gem Space или долгое нажатие на чат в «Все чаты»</p><div class="mgroup">' +
      M.templates.map(function (t, i) { return '<button class="mi tpl" data-t="' + i + '">' + ico('edit') + '<span><b>' + esc(t.title) + '</b><small>' + esc(t.text) + '</small></span></button>'; }).join('') +
      '<button class="mi" data-t="+">' + ico('plus') + '<span>Новый шаблон</span></button></div><button class="gbtn" data-act="close">Готово</button>', { tall: true });
    box.addEventListener('click', function (e) { var b = e.target.closest('[data-t]'); if (b) { tap(); editTemplate(b.dataset.t === '+' ? null : M.templates[+b.dataset.t]); } });
  }
  function editTemplate(t) {
    var box = sheet('<h2>' + (t ? 'Шаблон' : 'Новый шаблон') + '</h2><div class="scard pad"><div class="fld">Название</div><input class="inp" id="tt" maxlength="40" autocomplete="off" placeholder="Например, Приветствие" value="' + esc(t ? t.title : '') + '">' +
      '<div class="fld" style="padding-top:16px">Текст</div><textarea class="inp area" id="tx" maxlength="4000" placeholder="Здравствуйте, {имя}! …">' + esc(t ? t.text : '') + '</textarea>' +
      '<p class="hintx">{имя} заменится на имя из чата, например «Ирина».</p></div><button class="pbtn" id="tsave">Сохранить</button>' +
      (t ? '<button class="gbtn red" id="tdel">Удалить шаблон</button>' : '') + '<button class="gbtn" id="tback">Назад</button>', { tall: true });
    box.querySelector('#tsave').addEventListener('click', function () {
      var text = box.querySelector('#tx').value.trim(), title = box.querySelector('#tt').value.trim() || text.split(/\s+/).join(' ').slice(0, 40);
      if (!text) return box.querySelector('#tx').focus();
      if (t) { t.title = title; t.text = text.slice(0, 4000); } else { if (M.templates.length >= 60) return note('Не больше 60 шаблонов'); M.templates.push({ id: uid('t'), title: title, text: text.slice(0, 4000) }); }
      saveMeta(); templatesSheet();
    });
    if (t) box.querySelector('#tdel').addEventListener('click', function () { M.templates.splice(M.templates.indexOf(t), 1); saveMeta(); templatesSheet(); });
    box.querySelector('#tback').addEventListener('click', templatesSheet);
  }
  function labelsEditor() {
    var box = sheet('<h2>Метки и статусы</h2><p class="sub">Ставятся на чаты долгим нажатием в «Все чаты» и работают как фильтры. У чата один статус и сколько угодно меток</p><div class="slbl">Метки</div><div class="mgroup">' +
      S.labels.map(function (l, i) { return '<button class="mi" data-l="' + i + '"><i class="dotc" style="background:' + l.color + '"></i><span>' + esc(l.name) + '</span></button>'; }).join('') +
      '<button class="mi" data-l="+">' + ico('plus') + '<span>Новая метка</span></button></div><div class="slbl">Статусы</div><div class="mgroup">' +
      M.statuses.map(function (s, i) { return '<button class="mi" data-s="' + i + '"><i class="dotc" style="background:' + s.color + '"></i><span>' + esc(s.name) + '</span></button>'; }).join('') +
      '<button class="mi" data-s="+">' + ico('plus') + '<span>Новый статус</span></button></div><button class="gbtn" data-act="close">Готово</button>', { tall: true });
    box.addEventListener('click', function (e) {
      var b = e.target.closest('[data-l]'), s = e.target.closest('[data-s]');
      if (b) {
        tap();
        var l = b.dataset.l === '+' ? null : S.labels[+b.dataset.l];
        nameColorSheet(l ? 'Метка' : 'Новая метка', l ? l.name : '', l ? l.color : COLORS[S.labels.length % COLORS.length], function (n, c) {
          if (l) { l.name = n; l.color = c; } else { if (S.labels.length >= 30) return note('Не больше 30 меток'); S.labels.push({ id: uid('l'), name: n, color: c }); }
          save(); renderList(); labelsEditor();
        }, l ? function () { confirmSheet('Удалить метку «' + l.name + '»?', 'Она снимется со всех чатов.', 'Удалить', function () { S.labels.splice(S.labels.indexOf(l), 1); Object.keys(S.chatLabels).forEach(function (k) { S.chatLabels[k] = S.chatLabels[k].filter(function (x) { return x !== l.id; }); if (!S.chatLabels[k].length) delete S.chatLabels[k]; }); if (filter === 'l:' + l.id) filter = 'all'; save(); renderList(); labelsEditor(); }, true); } : null);
      }
      if (s) {
        tap();
        var st = s.dataset.s === '+' ? null : M.statuses[+s.dataset.s];
        nameColorSheet(st ? 'Статус' : 'Новый статус', st ? st.name : '', st ? st.color : COLORS[M.statuses.length % COLORS.length], function (n, c) {
          if (st) { st.name = n; st.color = c; } else { if (M.statuses.length >= 12) return note('Не больше 12 статусов'); M.statuses.push({ id: uid('s'), name: n, color: c }); }
          saveMeta(); labelsEditor();
        }, st ? function () { confirmSheet('Удалить статус «' + st.name + '»?', 'Он снимется со всех чатов.', 'Удалить', function () { dropStatus(st.id); saveMeta(); labelsEditor(); }, true); } : null);
      }
    });
  }

  // ---- broadcast (рассылка): the same rules as Android's (MainActivity bc*) ----
  var bc = null;
  // photos and files: the same limits as Windows (bcfiles.rs) and Android; the bytes lie in this iPhone's database
  var BC_FILES = 10, BC_FILE_MAX = 30 * 1024 * 1024, BC_FILES_ALL = 100 * 1024 * 1024;
  var bcFiles = []; // of the form: { id, name, mime, size }
  var bcDb = null;
  function bcStore(mode, fn) {
    bcDb = bcDb || new Promise(function (yes, no) {
      var r = indexedDB.open('hv-bcast', 1);
      r.onupgradeneeded = function () { r.result.createObjectStore('files'); };
      r.onsuccess = function () { yes(r.result); };
      r.onerror = function () { bcDb = null; no(r.error); };
    });
    return bcDb.then(function (d) {
      return new Promise(function (yes, no) {
        var t = d.transaction('files', mode), q = fn(t.objectStore('files'));
        t.oncomplete = function () { yes(q && q.result); };
        t.onerror = t.onabort = function () { no(t.error); };
      });
    });
  }
  /** Only these files stay in the database. */
  function bcKeepFiles(files) {
    var ids = files.map(function (f) { return f.id; });
    bcStore('readwrite', function (o) {
      var q = o.getAllKeys();
      q.onsuccess = function () { q.result.forEach(function (k) { if (ids.indexOf(k) < 0) o.delete(k); }); };
      return q;
    }).catch(function () {});
  }
  function bcLoad(files) {
    return Promise.all(files.map(function (f) {
      return bcStore('readonly', function (o) { return o.get(f.id); }).catch(function () { return null; }).then(function (v) {
        if (!v) throw new Error('Файл «' + f.name + '» не найден на этом iPhone');
        return { id: f.id, name: f.name, mime: f.mime, size: f.size, blob: new Blob([v], { type: f.mime }) };
      });
    }));
  }
  function fsize(n) { return n < 1048576 ? Math.max(1, Math.round(n / 1024)) + ' КБ' : (n / 1048576).toFixed(1).replace('.', ',') + ' МБ'; }
  function word(n, one, few, many) { var a = n % 10, b = n % 100; return a === 1 && b !== 11 ? one : a >= 2 && a <= 4 && (b < 12 || b > 14) ? few : many; }
  /** How many messages a chat gets: the text is the caption of a single file, and goes first before several. */
  function bcMessages(run) { var n = (run.files || []).length; return n < 2 ? 1 : n + (run.text ? 1 : 0); }
  // The run is kept after every step, so one cut short by iOS closing the app goes on by itself when Hivo Space opens
  // again, after the usual pause. A message that was on its way then counts as sent: twice is worse than once less.
  function bcKeep(now) {
    S.bcRun = bc && !bc.done ? { text: bc.text, files: bc.files || [], i: bc.i, sent: bc.sent, items: bc.items.map(function (it) { return { account: it.account, name: it.name, status: it.status, error: it.error || '' }; }) } : null;
    if (now) return saveNow();
    save(); return true;
  }
  function bcRestore() {
    var r = S.bcRun;
    if (!r || typeof r.text !== 'string' || !Array.isArray(r.items) || !r.items.length) { S.bcRun = null; bcKeepFiles([]); return; }
    bc = { text: r.text, files: Array.isArray(r.files) ? r.files : [], items: r.items, i: r.items.length, sent: +r.sent || 0, fails: 0, token: '', late: {}, nextAt: 0, note: '', done: true, reason: 'Рассылка прервана' };
    r.items.forEach(function (it) { if (it.status === 'sending') { it.status = 'skip'; it.error = 'могло уйти, проверьте чат'; nums.wrote(it.name); } });
    var left = bc.items.some(function (it, k) { if (it.status === 'wait') { bc.i = k; return true; } });
    if (!left) { bc = null; S.bcRun = null; bcKeepFiles([]); save(); return; }
    var run = bc, ms = Math.max(30, S.bc.min) * 1000;
    run.done = false; run.reason = ''; run.note = 'продолжаю после перезапуска'; run.nextAt = Date.now() + ms;
    bcKeep();
    setTimeout(function () {
      if (bc !== run || run.done) return;
      run.nextAt = 0; run.note = '';
      bcStep(); renderStrip(); renderBc();
    }, ms);
  }
  function bcResume() {
    if (!bc || !bc.done || !bc.items.some(function (it) { return it.status === 'wait'; })) return;
    bc.done = false; bc.stop = false; bc.reason = ''; bc.fails = 0; bc.token = '';
    bcStep(); renderStrip();
  }
  function bcPersonal(text, name) { return window.hvNumbers.personal(text, name); }
  // «По номерам» (numbers.js, the same as on Windows): the list, the check, who was written to already
  var bcSrc = 'chats', numsDraw = null;
  var nums = window.hvNumbers.create({
    load: function () { return S.bcNums; },
    save: function (d) { S.bcNums = d; save(); },
    ask: askPhone,
    may: function () { return bc && !bc.done ? 'Идёт рассылка: проверить номера можно после неё.' : ''; },
    changed: function () { if (numsDraw) numsDraw(); },
  });
  function numAccs() {
    var on = S.accounts.map(function (a) { return a.id; }).filter(function (id) { return nums.accs.indexOf(id) >= 0; });
    return on.length ? on : S.accounts.slice(0, 1).map(function (a) { return a.id; });
  }
  /** Asks one account's page about one number (shared/forward.js, __hoviPhone); the page is woken if it sleeps. */
  function askPhone(id, phone) {
    return new Promise(function (yes, no) {
      if (!acc(id)) return no('Аккаунт удалён');
      if (!live[id] || !live[id].frame) { wake(id); enforce(); }
      var t0 = Date.now(), over = false;
      var end = function (ok, v) { if (over) return; over = true; if (ok) yes(String(v || '')); else no(String(v || 'Не проверено')); };
      (function ready() {
        var l = live[id] || {}, w = win(id);
        if (!(l.ready && l.chatsSeen && w && typeof w.__hoviPhone === 'function')) {
          if (Date.now() - t0 < 30000) return setTimeout(ready, 500);
          return end(false, 'Страница аккаунта не загрузилась');
        }
        setTimeout(function () { end(false, 'Страница не ответила'); }, 90000);
        try { w.__hoviPhone(phone, end); } catch (e) { end(false, e); }
      })();
    });
  }
  function broadcastSheet() {
    if (bc && !bc.done) return note('Рассылка уже идёт');
    var all = rowsAll().sort(function (x, y) { return tv(y[1].time) - tv(x[1].time) || x[2] - y[2]; });
    if (!S.accounts.length) return note('Сначала добавьте аккаунт');
    var picked = {}, bf = 'all';
    var keyOf = function (r) { return metaKey(r[0].id, r[1].name); };
    // a chip shows the chats of a status, a label or an account; then tick them one by one or all at once
    var inF = function (f, r) {
      if (f === 'all') return true;
      if (f === 'unread') return !!r[1].unread;
      if (f.indexOf('s:') === 0) return M.chat_status[keyOf(r)] === f.slice(2);
      if (f.indexOf('l:') === 0) return (S.chatLabels[keyOf(r)] || []).indexOf(f.slice(2)) >= 0;
      return f === 'a:' + r[0].id;
    };
    var bchip = function (f, label, dot) {
      var n = all.filter(function (r) { return inF(f, r); }).length;
      return n || f === 'all' ? '<button data-p="' + esc(f) + '"' + (f === 'all' ? ' class="on"' : '') + '>' + (dot ? '<i style="background:' + dot + '"></i>' : '') + '<span class="cn">' + esc(label) + '</span><b>' + n + '</b></button>' : '';
    };
    var box = sheet(pageHead('Рассылка') + '<p class="hintx top">Одно сообщение уйдёт по очереди, с паузой: в чаты ваших аккаунтов или новым людям по номеру телефона.</p>' +
      '<div class="slbl">1. Кому отправить <span id="bn"></span></div>' + seg('bsrc', [['chats', 'Из чатов'], ['nums', 'По номерам']], bcSrc) + '<div id="bchats"><div class="chips flat noswipe" id="bfl">' + bchip('all', 'Все чаты') + bchip('unread', 'Непрочитанные') +
      M.statuses.map(function (x) { return bchip('s:' + x.id, x.name, x.color); }).join('') +
      S.labels.map(function (l) { return bchip('l:' + l.id, l.name, l.color); }).join('') +
      (S.accounts.length > 1 ? S.accounts.map(function (a) { return bchip('a:' + a.id, a.name, a.color); }).join('') : '') + '</div>' +
      '<div class="bsel"><span id="bshown"></span><button class="lnk" id="ball"></button><button class="lnk" id="bnone" hidden>Снять все</button></div>' +
      '<div class="picks">' + all.map(function (r, i) {
        var a = r[0], c = r[1];
        var st = statusOf(keyOf(r));
        return '<label class="pk"><input type="checkbox" data-i="' + i + '"><span class="box">' + ico('check') + '</span><span class="gw sm"><span class="c" style="background:' + chatColor(c.name) + '">' + esc(initials(c.name)) + '</span><i style="background:' + a.color + '">' + esc((a.name[0] || '').toUpperCase()) + '</i></span><span class="gn">' + esc(c.name) + '</span>' + (st ? '<span class="pill" style="--c:' + st.color + '"><i></i>' + esc(st.name) + '</span>' : '') + (c.unread ? '<b>' + c.unread + '</b>' : '') + '</label>';
      }).join('') + (all.length ? '' : '<p class="hintx">Чаты появятся, когда аккаунты загрузятся.</p>') + '</div></div>' +
      '<div id="bnums" hidden><div class="scard pad"><textarea class="inp area" id="nin" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="+7 999 000-10-01; Анна&#10;89990001002, Пётр" aria-label="Номера телефонов"></textarea>' +
      '<div class="bsel"><button class="lnk" id="nadd">Добавить</button><button class="lnk" id="nfile">Из файла</button><button class="lnk" id="nclear">Очистить</button></div>' +
      '<p class="hintx" id="ntold">В строке один человек: номер, потом имя. Номера России можно писать с 8, +7 или 9, другие страны с «+».</p></div>' +
      '<div class="slbl">С каких аккаунтов писать</div><div class="chips flat noswipe" id="naccs"></div>' +
      '<p class="hintx" id="nline"></p><p class="hintx red" id="nwhy"></p><button class="gbtn" id="ncheck"></button><div class="bsel"><span></span><button class="lnk" id="nall"></button></div><div class="picks" id="nlist"></div>' +
      '<p class="hintx">Проверка идёт по одному номеру с паузами, пока Hivo Space открыт. Gem Space находит человека, только добавив его в контакты, поэтому Hivo Space сразу убирает его оттуда. «Не найден» значит, что аккаунта нет или человек скрыл номер. У Gem Space есть дневной лимит на новые чаты: когда он кончится, остальные номера этого аккаунта будут пропущены.</p></div>' +
      '<div class="slbl">2. Текст сообщения</div><div class="scard pad"><div class="fld fldrow">Текст' + (M.templates.length ? '<button class="lnk" id="btpl">Шаблоны</button>' : '') + '</div>' +
      (M.templates.length ? '<div class="mgroup tpls" id="btpls" hidden>' + M.templates.slice(0, 30).map(function (t, i) { return '<button class="mi tpl" data-t="' + i + '">' + ico('bolt') + '<span><b>' + esc(t.title) + '</b><small>' + esc(t.text) + '</small></span></button>'; }).join('') + '</div>' : '') +
      '<textarea class="inp area" id="bt" maxlength="4000" placeholder="Здравствуйте, {имя}! …">' + esc(S.bcDraft) + '</textarea><p class="hintx">{имя} заменится на имя из чата, например «Ирина».</p></div>' +
      '<div class="slbl">3. Фото и документы</div><div class="scard pad"><div id="bfiles"></div><button class="lnk" id="bfile">Добавить фото или файл</button><p class="hintx" id="bfhint"></p></div>' +
      '<div class="slbl">4. Пауза и лимит</div><div class="scard"><div class="srow"><div class="st"><b>Пауза между сообщениями</b><small>Случайная, в секундах, не меньше ' + PAUSE_FLOOR + '</small></div><input class="num" id="bmin" inputmode="numeric" value="' + S.bc.min + '"><span class="dash">–</span><input class="num" id="bmax" inputmode="numeric" value="' + S.bc.max + '"></div>' +
      '<div class="srow"><div class="st"><b>Сообщений в сутки на аккаунт</b><small>Вместе с пересылками. И не больше ' + HOUR_MAX + ' в час</small></div><input class="num" id="blim" inputmode="numeric" value="' + S.bc.limit + '"></div></div>' +
      '<button class="pbtn sticky" id="bgo" disabled>Выберите чаты</button>', { page: 'feats' });
    var shownIdx = function () { var out = []; all.forEach(function (r, i) { if (inF(bf, r)) out.push(i); }); return out; };
    var count = function () {
      var chatsN = Object.keys(picked).length, n = bcSrc === 'nums' ? nums.picked().length : chatsN; box.querySelector('#bn').textContent = n ? '· ' + n : ''; var go = box.querySelector('#bgo'); go.disabled = !n; go.textContent = n ? 'Начать рассылку · ' + n : bcSrc === 'nums' ? 'Проверьте номера' : 'Выберите чаты';
      var sh = shownIdx(), sel = sh.filter(function (i) { return picked[i]; }).length, every = sh.length && sel === sh.length;
      box.querySelector('#bshown').textContent = 'Показано ' + sh.length + (sel ? ', отмечено ' + sel : '');
      var ba = box.querySelector('#ball'); ba.textContent = every ? 'Снять отметки' : 'Отметить всех (' + sh.length + ')'; ba.dataset.all = every ? '1' : ''; ba.hidden = !sh.length;
      box.querySelector('#bnone').hidden = !chatsN;
    };
    var sync = function () {
      Array.prototype.forEach.call(box.querySelectorAll('#bchats .pk input'), function (x) { x.checked = !!picked[x.dataset.i]; x.closest('.pk').hidden = !inF(bf, all[+x.dataset.i]); });
      Array.prototype.forEach.call(box.querySelectorAll('#bfl [data-p]'), function (b) { b.classList.toggle('on', b.dataset.p === bf); });
      count();
    };
    box.querySelector('.picks').addEventListener('change', function (e) { var i = e.target.dataset.i; if (e.target.checked) picked[i] = 1; else delete picked[i]; tap(); count(); });
    box.querySelector('#bfl').addEventListener('click', function (e) {
      var b = e.target.closest('[data-p]'); if (!b) return; tap();
      bf = b.dataset.p;
      sync();
    });
    box.querySelector('#ball').addEventListener('click', function () {
      tap(); var on = !this.dataset.all;
      shownIdx().forEach(function (i) { if (on) picked[i] = 1; else delete picked[i]; });
      sync();
    });
    box.querySelector('#bnone').addEventListener('click', function () { tap(); picked = {}; sync(); });
    box.querySelector('#bt').addEventListener('input', function () { S.bcDraft = this.value; save(); });
    var drawFiles = function () {
      var n = bcFiles.length;
      box.querySelector('#bfiles').innerHTML = bcFiles.map(function (f, i) {
        return '<div class="bfl"><span class="gn">' + esc(f.name) + '</span><small>' + fsize(f.size) + '</small><button class="lnk" data-drop="' + i + '" aria-label="Убрать «' + esc(f.name) + '»">Убрать</button></div>';
      }).join('');
      var h = box.querySelector('#bfhint');
      h.hidden = !n;
      h.textContent = n < 2 ? 'Текст уйдёт подписью к файлу.' : 'Сначала уйдёт текст, потом ' + n + ' ' + word(n, 'файл', 'файла', 'файлов') + '. В лимитах это ' + (n + 1) + ' ' + word(n + 1, 'сообщение', 'сообщения', 'сообщений') + ' на чат.';
    };
    var addFiles = async function (list) {
      for (var i = 0; i < list.length; i++) {
        var f = list[i], sum = bcFiles.reduce(function (n, x) { return n + x.size; }, 0);
        if (bcFiles.length >= BC_FILES) { note('Не больше ' + BC_FILES + ' файлов в сообщении'); break; }
        if (!f.size) { note('Файл «' + f.name + '» пустой'); continue; }
        if (f.size > BC_FILE_MAX) { note('Файл «' + f.name + '» больше 30 МБ'); continue; }
        if (sum + f.size > BC_FILES_ALL) { note('Все файлы вместе больше 100 МБ'); break; }
        var id = uid('f');
        try {
          var buf = await f.arrayBuffer();
          await bcStore('readwrite', function (o) { return o.put(buf, id); });
        } catch (e) { note('На iPhone не хватило места для файла «' + f.name + '»'); break; }
        bcFiles.push({ id: id, name: String(f.name || 'файл').slice(0, 120), mime: f.type || 'application/octet-stream', size: f.size });
        drawFiles();
      }
    };
    drawFiles();
    box.querySelector('#bfiles').addEventListener('click', function (e) { var b = e.target.closest('[data-drop]'); if (!b) return; tap(); bcFiles.splice(+b.dataset.drop, 1); drawFiles(); });
    box.querySelector('#bfile').addEventListener('click', function () {
      tap();
      var inp = document.createElement('input');
      inp.type = 'file'; inp.multiple = true;
      inp.addEventListener('change', function () { addFiles(Array.prototype.slice.call(inp.files || [])); });
      inp.click();
    });
    // «Шаблоны»: a saved text goes into the field
    if (box.querySelector('#btpl')) {
      box.querySelector('#btpl').addEventListener('click', function () { tap(); var l = box.querySelector('#btpls'); l.hidden = !l.hidden; });
      box.querySelector('#btpls').addEventListener('click', function (e) {
        var b = e.target.closest('[data-t]'); if (!b) return; tap();
        box.querySelector('#bt').value = S.bcDraft = M.templates[+b.dataset.t].text; save(); box.querySelector('#btpls').hidden = true;
      });
    }
    // «По номерам»
    var q = function (s) { return box.querySelector(s); };
    var draw = numsDraw = function () {
      if (!document.contains(q('#nlist'))) { if (numsDraw === draw) numsDraw = null; return; }
      var on = numAccs(), free = nums.list.filter(nums.free), every = free.length && free.every(function (x) { return !x.off; }), left = nums.left();
      q('#naccs').innerHTML = S.accounts.map(function (a) { var y = on.indexOf(a.id) >= 0; return '<button data-a="' + a.id + '" aria-pressed="' + y + '"' + (y ? ' class="on"' : '') + '><i style="background:' + a.color + '"></i><span class="cn">' + esc(a.name) + '</span></button>'; }).join('');
      q('#nline').textContent = nums.line(); q('#nwhy').textContent = nums.reason; q('#nwhy').hidden = !nums.reason;
      q('#nclear').hidden = !nums.list.length;
      q('#ncheck').hidden = !left && !nums.running; q('#ncheck').textContent = nums.running ? 'Остановить проверку' : 'Проверить номера (' + left + ')';
      q('#nall').hidden = !free.length; q('#nall').textContent = every ? 'Снять отметки' : 'Отметить всех (' + free.length + ')'; q('#nall').dataset.on = every ? '' : '1';
      q('#nlist').innerHTML = nums.list.slice(0, 300).map(function (x) {
        var ok = nums.free(x), who = x.n || x.g, tel = window.hvNumbers.pretty(x.p);
        return '<label class="pk' + (ok ? '' : ' off') + '"><input type="checkbox" data-n="' + x.p + '"' + (ok && !x.off ? ' checked' : '') + (ok ? '' : ' disabled') + '><span class="box">' + ico('check') + '</span><span class="gn">' + esc(who || tel) + (who ? '<small>' + esc(tel) + '</small>' : '') + '</span><small class="nst ' + (nums.sent[x.p] ? '' : x.st || '') + '">' + esc(nums.say(x)) + '</small></label>';
      }).join('') + (nums.list.length > 300 ? '<p class="hintx">И ещё ' + (nums.list.length - 300) + '</p>' : '');
      count();
    };
    var source = function () { q('#bchats').hidden = bcSrc !== 'chats'; q('#bnums').hidden = bcSrc !== 'nums'; count(); };
    segBind(q('#bsrc'), function (v) { bcSrc = v; source(); });
    var addNums = function (t) { if (!t.trim()) return q('#nin').focus(); var r = nums.add(t); q('#ntold').textContent = window.hvNumbers.told(r); if (r.added) q('#nin').value = ''; };
    q('#nadd').addEventListener('click', function () { tap(); addNums(q('#nin').value); });
    q('#nclear').addEventListener('click', function () { tap(); nums.clear(); });
    q('#nfile').addEventListener('click', function () {
      tap();
      var inp = document.createElement('input');
      inp.type = 'file'; inp.accept = '.csv,.txt,text/plain,text/csv';
      inp.addEventListener('change', async function () {
        var f = inp.files && inp.files[0]; if (!f) return;
        if (f.size > 2 * 1024 * 1024) return note('Файл больше 2 МБ');
        var buf = await f.arrayBuffer(), t = new TextDecoder('utf-8').decode(buf);
        if (t.indexOf('\ufffd') >= 0) t = new TextDecoder('windows-1251').decode(buf);
        addNums(t);
      });
      inp.click();
    });
    q('#naccs').addEventListener('click', function (e) {
      var b = e.target.closest('[data-a]'); if (!b) return; tap();
      var on = numAccs(), id = b.dataset.a, next = on.indexOf(id) >= 0 ? on.filter(function (x) { return x !== id; }) : on.concat(id);
      if (next.length) nums.setAccs(next);
    });
    q('#ncheck').addEventListener('click', function () { tap(); if (nums.running) nums.halt(); else nums.check(numAccs()[0]); });
    q('#nall').addEventListener('click', function () { tap(); nums.tick(null, !!this.dataset.on); });
    q('#nlist').addEventListener('change', function (e) { tap(); nums.tick(e.target.dataset.n, e.target.checked); });
    sync(); draw(); source();
    box.querySelector('#bgo').addEventListener('click', function () {
      var text = box.querySelector('#bt').value.trim();
      if (!text && !bcFiles.length) { box.querySelector('#bt').focus(); return note('Напишите текст или добавьте файл'); }
      var idx = Object.keys(picked).map(Number).sort(function (a, b) { return a - b; });
      var byNum = bcSrc === 'nums';
      if (byNum ? !nums.picked().length : !idx.length) return note(byNum ? 'Проверьте и отметьте номера' : 'Выберите чаты');
      var mn = Math.max(PAUSE_FLOOR, Math.min(600, parseInt(box.querySelector('#bmin').value, 10) || 25));
      S.bc.min = mn; S.bc.max = Math.max(mn, Math.min(900, parseInt(box.querySelector('#bmax').value, 10) || 70));
      S.bc.limit = Math.max(1, Math.min(LIMIT_MAX, parseInt(box.querySelector('#blim').value, 10) || 50));
      save(); pushMeta();
      var go = async function () {
        if (byNum) await nums.halt(); // the number on its way keeps its page busy
        if (bc && !bc.done) return;
        bc = { text: text, files: bcFiles, items: byNum ? nums.items(numAccs()).map(function (x) { return { account: x.account, name: x.name, status: 'wait' }; }) : idx.map(function (i) { return { account: all[i][0].id, name: all[i][1].name, status: 'wait' }; }), i: 0, sent: 0, fails: 0, token: '', late: {}, nextAt: 0, note: '' };
        S.bcDraft = ''; bcFiles = [];
        bcKeepFiles(bc.files);
        closeSheet(); openTab('chats'); bcStep();
      };
      if (S.bc.warned) go(); else bcWarn(go);
    });
  }
  function bcWarn(go) {
    var box = sheet('<div class="hero"><span class="hava warn">!</span><h2>Риск блокировки</h2></div><p class="ws left">Правила Gem Space запрещают автоматические и массовые рассылки. Если Gem Space сочтёт рассылку спамом, он может заблокировать аккаунт без предупреждения. Чтобы снизить риск:</p>' +
      '<ul class="bul"><li>пишите тем, кто ждёт сообщения от вас, а не всем подряд;</li><li>ставьте паузу не меньше 30 секунд и небольшой дневной лимит;</li><li>Hivo Space сам держит не больше ' + HOUR_MAX + ' сообщений в час с аккаунта и делает перерыв после каждых ' + BREAK_EVERY + ';</li><li>меняйте текст, {имя} делает сообщения разными;</li><li>сначала попробуйте на одном-двух своих чатах.</li></ul>' +
      '<label class="ck"><input type="checkbox" id="wok"><span class="box">' + ico('check') + '</span><span>Понимаю риск. Ответственность за рассылку на мне</span></label>' +
      '<button class="pbtn" id="wgo" disabled>Продолжить</button><button class="gbtn" data-act="close">Отмена</button>', { tall: true });
    box.querySelector('#wok').addEventListener('change', function () { tap(); box.querySelector('#wgo').disabled = !this.checked; });
    box.querySelector('#wgo').addEventListener('click', function () { S.bc.warned = true; save(); pushMeta(); go(); });
  }
  function bcTrouble(err) { return /^GONE/.test(err) || /Этого чата нет в списке аккаунта|Чат не найден в списке|Аккаунт не загружен|не на Gem Space|не загрузилась|Страница не ответила|Аккаунт удалён/.test(err); }
  function bcStep() {
    var run = bc; if (!run || run.done) return;
    if (run.stop) return bcFinish(run);
    var it = run.items[run.i];
    if (!it) return bcFinish(run);
    if (!acc(it.account)) return bcSkip(run, it, 'Аккаунт удалён');
    if (sentToday(it.account) >= S.bc.limit) return bcSkip(run, it, 'Дневной лимит аккаунта (' + S.bc.limit + ')');
    if (run.full && run.full[it.account] && window.hvNumbers.isTel(it.name)) return bcSkip(run, it, 'Дневной лимит Gem Space на новые чаты');
    var wait = hourWait(it.account);
    if (wait > 0) { run.note = 'лимит ' + HOUR_MAX + ' в час, продолжу в ' + hm(Date.now() + wait); run.nextAt = Date.now() + wait; renderBc(); setTimeout(function () { if (bc === run) { run.nextAt = 0; run.note = ''; bcStep(); } }, wait); return; }
    it.status = 'sending'; renderBc(); bcKeep(true); // on disk before it goes, or a crash would send it twice
    // the page in the background, under the open one; it sends through Gem Space's own service when it can
    if (!live[it.account] || !live[it.account].frame) { wake(it.account); enforce(); }
    var token = uid('b'); run.token = token;
    var t0 = Date.now();
    (function ready() {
      if (bc !== run || run.token !== token) return;
      var l = live[it.account] || {}, w = win(it.account);
      var fn = it.visible ? '__gemspaceSend' : '__hoviSendBg';
      if (it.visible && S.active !== it.account) show(it.account);
      if (!(l.ready && (it.visible || l.chatsSeen) && w && typeof w[fn] === 'function')) {
        if (Date.now() - t0 < 30000) return setTimeout(ready, 500);
        return bcResult(it.account, token, false, 'Страница аккаунта не загрузилась', true);
      }
      var files = run.files || [];
      if (it.visible) {
        try { w.__gemspaceSend(it.name, bcPersonal(run.text, it.name), token); }
        catch (e) { return bcResult(it.account, token, false, String(e)); }
      } else (files.length ? bcLoad(files) : Promise.resolve([])).then(function (data) {
        if (bc !== run || run.token !== token) return;
        w.__hoviSendBg(it.name, bcPersonal(run.text, it.name), function (ok, err) { window.__hoviHost.bridge(it.account, { t: 'sent', token: token, ok: ok, error: err || '' }); }, data);
      }).catch(function (e) { bcResult(it.account, token, false, String((e && e.message) || e)); });
      setTimeout(function () { if (bc === run && run.token === token) { run.late[token] = it.account; bcResult(it.account, token, false, 'Страница не ответила', true); } }, it.visible ? 60000 : files.reduce(function (n, f) { return n + 167000 + f.size / 50; }, 65000)); // the page uploads the files first (forward.js)
    })();
  }
  function bcSkip(run, it, why) { it.status = 'skip'; it.error = why; run.i++; bcKeep(); renderBc(); setTimeout(function () { if (bc === run) bcStep(); }, 300); }
  function bcResult(id, token, ok, error, skip) {
    var run = bc; if (!run) return;
    error = String(error || '');
    if (token && token !== run.token && run.late[token] === id) { delete run.late[token]; if (ok) countSent(id); return; }
    if (!run.token || run.token !== token) return;
    var it = run.items[run.i]; if (!it || it.account !== id) return;
    run.token = '';
    if (!ok && !it.visible && !window.hvNumbers.isTel(it.name) && !(run.files || []).length && /^E_NOBG/.test(error)) { it.visible = true; setTimeout(function () { if (bc === run) bcStep(); }, 0); return; }
    var dup = !ok && /^(E_DUP|Два чата с именем)/.test(error);
    var gone = !ok && !dup && bcTrouble(error);
    // a new person who takes no messages from strangers, or the account has no new chats left today
    var one = !ok && window.hvNumbers.ONE.test(error), tel = window.hvNumbers.isTel(it.name);
    if (window.hvNumbers.FULL.test(error)) (run.full = run.full || {})[id] = 1;
    // sent, or it may have gone out: never a second time to the same number
    if (ok || /^(TIMEOUT|GONE)|Страница не ответила/.test(error)) nums.wrote(it.name);
    var refused = !ok && !one && !skip && !dup && !gone && /^((E_[A-Z0-9_]+|TIMEOUT)\b|Файл «)/.test(error);
    if (ok) { it.status = 'ok'; run.fails = 0; run.sent++; for (var m = bcMessages(run); m > 0; m--) countSent(id); if (run.text && (!tel || error)) rpTrack(id, tel ? error : it.name, bcPersonal(run.text, it.name)); }
    else if (skip || dup || gone || one) { it.status = 'skip'; it.error = (dup ? 'два чата с таким именем' : error.replace(/^(GONE|E_[A-Z]+): /, '')).slice(0, 200); if (/^GONE/.test(error)) countSent(id); }
    else if (refused) { it.status = 'err'; it.error = error.replace(/^[A-Z0-9_]+:\s*/, '').slice(0, 200); if (/^TIMEOUT/.test(error)) countSent(id); run.stop = true; run.reason = it.error + '. Рассылка остановлена' + (/^Файл «/.test(error) ? '.' : ', чтобы не рисковать аккаунтом.'); }
    else { it.status = 'err'; it.error = (error || 'Не отправлено').slice(0, 200); if (++run.fails >= 3) { run.stop = true; run.reason = 'Три ошибки подряд, рассылка остановлена. Похоже, Gem Space поменял страницу или аккаунт недоступен.'; } }
    run.i++;
    bcKeep(true);
    if (it.visible && S.active === id) show('chats');
    if (run.stop || run.i >= run.items.length) return bcFinish(run);
    var ms = ok || /^GONE/.test(error) ? (S.bc.min + Math.random() * (S.bc.max - S.bc.min)) * 1000 : 3000;
    if (ok && run.sent % BREAK_EVERY === 0) { ms += (BREAK_MIN + Math.random() * (BREAK_MAX - BREAK_MIN)) * 1000; run.note = 'перерыв после ' + run.sent + ' сообщений'; }
    run.nextAt = Date.now() + ms;
    renderBc();
    setTimeout(function () { if (bc === run) { run.nextAt = 0; run.note = ''; bcStep(); } }, ms);
  }
  function bcFinish(run) {
    if (run.done) return;
    run.items.forEach(function (it) { if (it.status === 'wait' || it.status === 'sending') { it.status = 'skip'; it.error = 'Остановлено'; } });
    run.done = true; run.nextAt = 0;
    if ((run.files || []).length) bcKeepFiles([]);
    bcKeep(true);
    renderBc();
    note('Рассылка закончена: отправлено ' + run.items.filter(function (x) { return x.status === 'ok'; }).length + ' из ' + run.items.length);
  }
  var bcTick = 0;
  var bcLive = false;
  function renderBc() {
    // the dot on the strip's «Рассылка» button follows the run
    if (!!(bc && !bc.done) !== bcLive) { bcLive = !bcLive; renderStrip(); }
    var card = $('bccard');
    clearTimeout(bcTick);
    if (!bc || tab !== 'chats') { card.hidden = true; return; }
    card.hidden = false;
    var run = bc, cnt = function (s) { return run.items.filter(function (x) { return x.status === s; }).length; };
    var left = run.nextAt ? Math.max(0, Math.round((run.nextAt - Date.now()) / 1000)) : 0;
    var head = run.done ? (run.reason || 'Рассылка закончена') : run.note ? 'Пауза: ' + run.note + (left ? ', ' + left + ' с' : '') : left ? 'Следующее через ' + left + ' с' : 'Отправляю ' + (run.i + 1) + ' из ' + run.items.length;
    var open = card.querySelector('details') && card.querySelector('details').open;
    card.innerHTML = '<div class="bch">' + ico('mega') + '<b>' + esc(head) + '</b>' + (run.done ? (cnt('wait') ? '<button data-act="bc-go">Продолжить</button>' : '') + '<button data-act="bc-close">Закрыть</button>' : '<button class="red" data-act="bc-stop">Стоп</button>') + '</div>' +
      '<div class="bar"><span style="transform:scaleX(' + (run.i / run.items.length).toFixed(3) + ')"></span></div>' +
      '<p class="bcs">Отправлено ' + cnt('ok') + ' · ошибок ' + cnt('err') + ' · пропущено ' + cnt('skip') + (cnt('wait') ? ' · осталось ' + cnt('wait') : '') + '</p>' +
      '<details' + (open ? ' open' : '') + '><summary>Чаты рассылки</summary>' + run.items.map(function (it) {
        var a = acc(it.account) || { name: '?', color: '#999' };
        return '<p class="bci ' + it.status + '"><i style="background:' + a.color + '"></i><span>' + esc(window.hvNumbers.title(it.name)) + '</span><small>' + ({ ok: 'отправлено', err: esc(it.error || 'ошибка'), skip: esc(it.error || 'пропущено'), sending: 'отправляю…', wait: '' })[it.status] + '</small></p>';
      }).join('') + '</details>';
    if (run.nextAt) bcTick = setTimeout(renderBc, 1000);
  }

  // ---- backup (the same file format as Windows and Android: "hovi-space", format 1, no logins) ----
  function backupJson() {
    var on = function (c) { return S.accounts.map(function (a) { return a.id; }).filter(function (id) { return c.off.indexOf(id) < 0; }); };
    return JSON.stringify({
      app: 'hovi-space', format: 1, platform: 'ios',
      accounts: S.accounts.map(function (a) { return { id: a.id, name: a.name, color: a.color, pinned: !!a.pinned, personal_only: !!a.personalOnly }; }),
      settings: { maxAwake: S.maxAwake, patrol: S.patrol, layout: S.layout, bcLimit: S.bc.limit, bcPauseMin: S.bc.min, bcPauseMax: S.bc.max, chat_sort: S.sort, quiet: S.quiet.on, quiet_from: S.quiet.from, quiet_to: S.quiet.to },
      // the automatic answers under the names Windows uses; the AI key never leaves the phone
      night: { enabled: S.night.enabled, from: S.night.from, to: S.night.to, away_min: S.night.away, text: S.night.text || nightDefault(), texts: S.night.texts, accounts: on(S.night) },
      ai: { enabled: S.ai.enabled, provider: S.ai.provider, model: S.ai.model, persona: S.ai.persona, knowledge: S.ai.knowledge, handoff_text: S.ai.handoffText, away_min: S.ai.away, pause_s: S.ai.pause, daily_limit: S.ai.limit, accounts: on(S.ai) },
      repeat: { enabled: S.rp.enabled, after_h: S.rp.afterH, what: S.rp.what, text: S.rp.text, night: S.rp.night, daily_limit: S.rp.limit, accounts: on(S.rp) },
      labels: S.labels, chat_labels: S.chatLabels, groups: { list: S.groups.list, current: '' },
      notes: M.notes, statuses: M.statuses, chat_status: M.chat_status, reminders: M.reminders, templates: M.templates,
    }, null, 2);
  }
  function exportBackup() {
    var name = 'hovi-space-' + new Date().toISOString().slice(0, 10) + '.json';
    var file = new File([backupJson()], name, { type: 'application/json' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) { navigator.share({ files: [file], title: name }).catch(function () {}); return; }
    var a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = name; document.body.appendChild(a); a.click(); a.remove();
  }
  /** The broadcast limits and the automatic answers of a file from any Hivo Space (the names are Windows's). */
  function importAuto(o, re) {
    var st = o.settings && typeof o.settings === 'object' ? o.settings : {};
    var num = function (v, lo, hi, old) { v = Math.round(+v); return v >= lo ? Math.min(v, hi) : old; };
    var str = function (v, n, old) { return typeof v === 'string' ? v.slice(0, n) : old; };
    S.bc.limit = num(st.bcLimit || st.bc_limit, 1, LIMIT_MAX, S.bc.limit);
    S.bc.min = num(st.bcPauseMin || st.bc_pause_min, PAUSE_FLOOR, 600, S.bc.min);
    S.bc.max = Math.max(S.bc.min, num(st.bcPauseMax || st.bc_pause_max, PAUSE_FLOOR, 900, S.bc.max));
    if (st.chat_sort) S.sort = cleanSort(st.chat_sort); // the same everywhere: from a file of any Hivo Space
    if (o.platform === 'ios') {
      if (typeof st.quiet === 'boolean') S.quiet.on = st.quiet;
      if (parseHm(st.quiet_from) !== null) S.quiet.from = st.quiet_from;
      if (parseHm(st.quiet_to) !== null) S.quiet.to = st.quiet_to;
      S.maxAwake = num(st.maxAwake, 1, 8, S.maxAwake);
      if (typeof st.patrol === 'boolean') S.patrol = st.patrol;
      if (['top', 'bottom', 'list'].indexOf(st.layout) >= 0) S.layout = st.layout;
    }
    var n = o.night, a = o.ai, r = o.repeat;
    if (n && typeof n === 'object') {
      S.night.enabled = !!n.enabled;
      if (parseHm(n.from) !== null) S.night.from = n.from;
      if (parseHm(n.to) !== null) S.night.to = n.to;
      if (NIGHT_AWAY.indexOf(n.away_min) >= 0) S.night.away = n.away_min;
      S.night.text = str(n.text, 1000, S.night.text); if (S.night.text === NIGHT_TEXT || S.night.text === DAY_TEXT) S.night.text = '';
      if (n.texts && typeof n.texts === 'object') S.accounts.forEach(function (a) { var t = str(n.texts[a.id], 1000, '').trim(); if (t) S.night.texts[a.id] = t; });
    }
    if (a && typeof a === 'object') {
      if (AI_P[a.provider]) { S.ai.provider = a.provider; S.ai.model = str(a.model, 200, S.ai.model); }
      S.ai.enabled = !!a.enabled && !!AI_P[a.provider];
      S.ai.persona = str(a.persona, 3000, S.ai.persona); S.ai.knowledge = str(a.knowledge, 20000, S.ai.knowledge);
      S.ai.handoffText = str(a.handoff_text, 300, '').trim() || S.ai.handoffText;
      if (AI_AWAY.indexOf(a.away_min) >= 0) S.ai.away = a.away_min;
      if (AI_PAUSES.indexOf(a.pause_s) >= 0) S.ai.pause = a.pause_s;
      S.ai.limit = num(a.daily_limit, 1, 1000, S.ai.limit);
    }
    if (r && typeof r === 'object') {
      if (r.enabled && !S.rp.enabled) S.rp.enabledAt = Date.now();
      S.rp.enabled = !!r.enabled;
      if (RP_AFTER.indexOf(r.after_h) >= 0) S.rp.afterH = r.after_h;
      S.rp.what = r.what === 'own' ? 'own' : 'same';
      S.rp.text = str(r.text, 1000, '').trim() || S.rp.text;
      if (typeof r.night === 'boolean') S.rp.night = r.night;
      S.rp.limit = num(r.daily_limit, 1, 200, S.rp.limit);
    }
    // the file's accounts it does not work for; an empty list was never set up: it works for all
    [[n, S.night], [a, S.ai], [r, S.rp]].forEach(function (x) {
      if (!x[0] || !Array.isArray(x[0].accounts)) return;
      (o.accounts || []).forEach(function (j) {
        var id = j && (re[j.id] || j.id); if (!acc(id)) return;
        x[1].off = x[1].off.filter(function (y) { return y !== id; });
        if (x[0].accounts.length && x[0].accounts.indexOf(j.id) < 0) x[1].off.push(id);
      });
    });
    save(); pushMeta();
  }
  function importBackup(text) {
    var o;
    try { o = JSON.parse(text); } catch (e) { return note('Это не резервная копия Hivo Space'); }
    if (!o || o.app !== 'hovi-space' || o.format !== 1) return note('Это не резервная копия Hivo Space');
    var added = 0, updated = 0, re = {};
    (o.accounts || []).slice(0, 200).forEach(function (j) {
      if (!j) return;
      var name = String(j.name || '').trim().slice(0, 40) || 'Аккаунт ' + (S.accounts.length + 1);
      var color = /^#[0-9a-f]{6}$/i.test(j.color || '') ? j.color : COLORS[0];
      var mine = acc(j.id);
      if (mine) { mine.name = name; mine.color = color; mine.pinned = !!j.pinned; mine.personalOnly = !!j.personal_only; updated++; }
      else if (S.accounts.length < MAX_ACCOUNTS) { var id = /^[A-Za-z0-9-]{1,40}$/.test(j.id || '') ? j.id : uid('a'); re[j.id] = id; S.accounts.push({ id: id, name: name, color: color, pinned: !!j.pinned, personalOnly: !!j.personal_only }); added++; }
    });
    var rk = function (k) { var i = k.indexOf('|'); if (i < 0) return null; var a = k.slice(0, i); a = re[a] || a; return acc(a) ? a + k.slice(i) : null; };
    (o.labels || []).forEach(function (l) { if (l && l.id && l.name && !S.labels.some(function (x) { return x.id === l.id; }) && S.labels.length < 30) S.labels.push({ id: String(l.id).slice(0, 40), name: String(l.name).slice(0, 30), color: /^#[0-9a-f]{6}$/i.test(l.color) ? l.color : COLORS[0] }); });
    var cl = o.chat_labels || {};
    Object.keys(cl).forEach(function (k) { var n = rk(k); if (n && Array.isArray(cl[k])) { var v = cl[k].filter(function (id) { return S.labels.some(function (l) { return l.id === id; }); }); if (v.length) S.chatLabels[n] = v; } });
    ['notes', 'chat_status', 'reminders'].forEach(function (m) { var src = o[m] || {}; Object.keys(src).forEach(function (k) { var n = rk(k); if (n) M[m][n] = src[k]; }); });
    applyMeta('', { statuses: o.statuses, templates: o.templates });
    GR.restore(o.groups, re);
    importAuto(o, re);
    renderStrip(); if (S.active === 'chats') renderList();
    note('Загружено: добавлено ' + added + ', обновлено ' + updated + '. В новые аккаунты войдите заново');
  }

  // ---- proxy: Gem Space's servers through the user's proxy (the worker connects, see web/proxy.js) ----
  // one for all accounts (S.proxy) and per account (a.proxy: '' = the one for all, '-' = none, or its own).
  // They reach the worker as cookies; the page's server requests carry the account (/__gs/<sub>@<id>/).
  function setCookie(k, v) {
    document.cookie = k + '=' + (v ? encodeURIComponent(v) + '; max-age=315360000' : '; max-age=0') + '; path=/; SameSite=Strict' + (location.protocol === 'https:' ? '; Secure' : '');
  }
  function syncProxy() {
    setCookie('hovi_px', S.proxy || '');
    S.accounts.forEach(function (a) { setCookie('hovi_px_' + a.id, a.proxy || ''); });
  }
  function proxyHost(p) { var m = /^(?:[a-z0-9]+:\/\/)?(?:[^@]*@)?([^:/@]+):(\d+)/i.exec(p || ''); return m ? m[1] + ':' + m[2] : 'задан'; }
  function proxyShow(p) {
    var t = String(p || '').trim(), m = /^(?:([a-z0-9]+):\/\/)?(?:([^:@]*)(?::[^@]*)?@)?([^:/@]+):(\d+)(?::([^:]+):.+)?$/i.exec(t);
    if (!m) return '•••';
    var user = m[2] || m[5];
    return (m[1] || 'http') + '://' + (user ? esc(user) + ':•••@' : '') + esc(m[3]) + ':' + m[4];
  }
  function proxyOf(a) { return a.proxy === '-' ? '' : a.proxy || S.proxy || ''; }
  function proxyHint(a) {
    if (a.proxyDead && proxyOf(a)) return 'Не отвечает: ' + proxyHost(proxyOf(a));
    if (a.proxy === '-') return 'Без прокси';
    if (a.proxy) return 'Свой: ' + proxyHost(a.proxy);
    return S.proxy ? 'Общий: ' + proxyHost(S.proxy) : 'Нет';
  }
  function reloadFor(ids) {
    ids.forEach(function (id) { var l = live[id]; if (!l || !l.frame) return; sleep(id); if (S.active === id || keeps(id)) { wake(id); if (S.active === id) show(id); } });
  }
  function proxySheet(id) {
    var a = id ? acc(id) : null;
    var mode = a ? (a.proxy === '-' ? 'none' : a.proxy ? 'own' : 'all') : 'own';
    var cur = a ? (a.proxy && a.proxy !== '-' ? a.proxy : '') : (S.proxy || '');
    var editing = !cur, sure = false;
    function draw() {
      var field = mode !== 'own' ? '' : !editing
        ? '<div class="scard pad"><div class="fld">Прокси</div><div class="pxv">' + proxyShow(cur) + '</div><button class="sbtn wide" id="pxedit">Заменить</button></div>'
        : '<div class="scard pad"><div class="fld">Адрес прокси</div><input class="inp" id="pxin" type="text" inputmode="url" autocomplete="off" autocapitalize="none" autocorrect="off" spellcheck="false" enterkeyhint="done" placeholder="socks5://логин:пароль@1.2.3.4:1080">' +
          '<p class="hintx">Подходит SOCKS5 и HTTP, с логином и без: socks5://логин:пароль@хост:порт, http://хост:порт или хост:порт:логин:пароль</p><p class="pxerr" id="pxerr" hidden></p></div>';
      var info = mode === 'all' ? '<p class="hintx c">' + (S.proxy ? 'Сейчас общий прокси: ' + esc(proxyHost(S.proxy)) + '. Меняется в Настройках.' : 'Общий прокси не задан, аккаунт работает напрямую. Задать его можно в Настройках.') + '</p>'
        : mode === 'none' ? '<p class="hintx c">Аккаунт работает напрямую, даже если задан общий прокси.</p>' : '';
      return '<div class="grab"></div><h2>Прокси</h2><p class="sub">' + (a ? esc(a.name) : 'Для всех аккаунтов, у которых нет своего') + '</p>' +
        (a ? '<div class="seg3" id="pxmode"><button data-m="all"' + (mode === 'all' ? ' class="on"' : '') + '>Общий</button><button data-m="own"' + (mode === 'own' ? ' class="on"' : '') + '>Свой</button><button data-m="none"' + (mode === 'none' ? ' class="on"' : '') + '>Без прокси</button></div>' : '') +
        field + info +
        '<p class="hintx">Сообщения, счётчики и вход в Gem Space пойдут через прокси. Звонки идут напрямую с iPhone. Вход в аккаунт хранится на iPhone и при смене прокси не сбрасывается.</p>' +
        '<button class="pbtn" id="pxok">' + (mode === 'own' && editing ? 'Проверить и сохранить' : 'Готово') + '</button>' +
        (!a && cur ? '<button class="gbtn red" id="pxdel">Убрать прокси</button>' : '') + '<button class="gbtn" data-act="close">Отмена</button>';
    }
    var box = sheet(draw().replace('<div class="grab"></div>', ''));
    function redraw() { box.innerHTML = draw(); sure = false; var i = box.querySelector('#pxin'); if (i && editing && document.activeElement !== i) setTimeout(function () { i.focus(); }, 50); }
    function apply(v) {
      var before = S.accounts.map(proxyOf);
      if (a) a.proxy = v; else S.proxy = v;
      S.accounts.forEach(function (x) { x.proxyDead = false; });
      save(); syncProxy();
      reloadFor(S.accounts.filter(function (x, i) { return proxyOf(x) !== before[i]; }).map(function (x) { return x.id; }));
      closeSheet();
    }
    box.addEventListener('click', function (e) {
      var m = e.target.closest('[data-m]');
      if (m) { tap(); mode = m.dataset.m; editing = mode === 'own' && !cur; redraw(); return; }
      if (e.target.closest('#pxedit')) { tap(); editing = true; redraw(); return; }
      if (e.target.closest('#pxdel')) { tap(); apply(''); note('Прокси убран'); return; }
      var ok = e.target.closest('#pxok'); if (!ok) return;
      tap();
      if (mode === 'all') return apply('');
      if (mode === 'none') return apply('-');
      if (!editing) return apply(cur);
      var inp = box.querySelector('#pxin'), err = box.querySelector('#pxerr'), v = inp.value.trim();
      if (!v) { inp.focus(); return; }
      if (sure) { apply(v); note('Прокси сохранён без проверки'); return; }
      ok.disabled = true; ok.textContent = 'Проверяю…'; err.hidden = true;
      fetch('/__px/check', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ proxy: v }), cache: 'no-store' })
        .then(function (r) { return r.json(); })
        .catch(function () { return { ok: false, error: 'Нет связи с сервером Hivo Space' }; })
        .then(function (r) {
          if (!box.isConnected) return;
          ok.disabled = false;
          if (r.ok) { apply(v); note('Прокси работает' + (r.ms ? ', ответ за ' + (r.ms / 1000).toFixed(1) + ' с' : '')); return; }
          err.textContent = r.error || 'Прокси не работает'; err.hidden = false;
          sure = true; ok.textContent = 'Сохранить без проверки';
        });
    });
    box.addEventListener('input', function (e) { if (e.target.id === 'pxin' && sure) { sure = false; box.querySelector('#pxok').textContent = 'Проверить и сохранить'; box.querySelector('#pxerr').hidden = true; } });
    box.addEventListener('keydown', function (e) { if (e.target.id === 'pxin' && e.key === 'Enter') { e.preventDefault(); box.querySelector('#pxok').click(); } });
    if (editing && mode === 'own') setTimeout(function () { var i = box.querySelector('#pxin'); if (i) i.focus(); }, 320);
  }

  // ---- sign-in report («Отчёт о входе»), as on Windows: what each account's page did until it signed in ----
  var LOGKEY = 'hovi-log';
  function readLog() { try { var v = JSON.parse(localStorage.getItem(LOGKEY) || '[]'); return Array.isArray(v) ? v : []; } catch (e) { return []; } }
  function addLog(id, lines) {
    if (!Array.isArray(lines) || !lines.length) return;
    var a = acc(id), d = new Date(), tm = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0') + ':' + String(d.getSeconds()).padStart(2, '0');
    var all = readLog().concat(lines.slice(0, 300).map(function (l) { return tm + ' [' + (a ? a.name : id) + '] ' + String(l).slice(0, 500); }));
    try { localStorage.setItem(LOGKEY, JSON.stringify(all.slice(-3000))); } catch (e) {}
  }
  function reportText() {
    var lines = readLog();
    return 'Hivo Space ' + VERSION + ' для iPhone, отчёт о входе ' + new Date().toLocaleString('ru') + '\n' + navigator.userAgent + '\n' +
      'Аккаунты: ' + S.accounts.map(function (a) { return a.name + (a.signed ? ' (вошёл)' : ' (не вошёл)') + (proxyOf(a) ? ', прокси ' + proxyHost(proxyOf(a)) : ''); }).join('; ') + '\n\n' +
      (lines.length ? lines.join('\n') : 'Записей нет: отчёт пишется, пока аккаунт не вошёл. Попробуйте войти и сохраните отчёт снова.') + '\n';
  }
  function shareReport() {
    var name = 'hovi-space-otchet-' + new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-') + '.txt';
    var file = new File([reportText()], name, { type: 'text/plain' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) { navigator.share({ files: [file], title: name }).catch(function () {}); return; }
    var a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = name; document.body.appendChild(a); a.click(); a.remove();
  }

  // ---- «Автоответы»: «Автоответ в нерабочее время», as in Hivo Space on Windows and Android (Night.kt) ----
  // From «с» till «до» by the iPhone's clock a new message in a personal chat gets the ready text once per night,
  // when the iPhone has not been touched for «away» minutes (0 = always in these hours). iPhone freezes web apps
  // in the background, so it works only while Hivo Space is open on the screen.
  var touchedAt = Date.now();
  document.addEventListener('pointerdown', function () { touchedAt = Date.now(); }, true);
  function parseHm(t) { var m = /^(\d{1,2}):(\d{2})$/.exec(String(t || '').trim()); return m && +m[1] < 24 && +m[2] < 60 ? +m[1] * 60 + +m[2] : null; }
  /** Inside the window: the day number on which this night began (the key of «once per night»), else null. */
  function nightKey(from, to, localMin) {
    var m = ((localMin % 1440) + 1440) % 1440;
    var inside = from === to || (from < to ? m >= from && m < to : m >= from || m < to);
    return inside ? Math.floor((localMin - from) / 1440) : null;
  }
  function nightDefault() { return S.night.from === S.night.to ? DAY_TEXT : NIGHT_TEXT; }
  /** The ready text for an account (its own, or the common one), or for the text typed now. */
  function nightText(id, typed) { var n = S.night; return ((typed === undefined ? id && n.texts[id] || n.text : typed).trim() || nightDefault()).split('{с}').join(n.from).split('{до}').join(n.to); }
  /** A send that ended without a clear refusal: the message may be in the chat (as lib.rs may_have_gone). */
  function mayHaveGone(err) { return /^(TIMEOUT|GONE)/.test(err || '') || err === 'Страница не ответила'; }
  /** «Тихие часы» are on now, by the phone's clock. */
  function quietNow() { return !!S.quiet.on && hoursNow(S.quiet.from, S.quiet.to); }
  function hoursNow(a, b) {
    var from = parseHm(a), to = parseHm(b), d = new Date();
    return from !== null && to !== null && nightKey(from, to, d.getHours() * 60 + d.getMinutes()) !== null;
  }
  function nightReply(id, chat, kind) {
    var n = S.night;
    // where the AI is on it answers instead of the ready text, as in Hivo WA and Hivo Max
    if (!n.enabled || !chat || kind !== 'p2p' || n.off.indexOf(id) >= 0 || aiCovers(id)) return false;
    var now = Date.now();
    if (n.away && now - touchedAt < n.away * 60000) return false;
    var from = parseHm(n.from), to = parseHm(n.to);
    if (from === null || to === null) return false;
    var night = nightKey(from, to, Math.floor((now - new Date(now).getTimezoneOffset() * 60000) / 60000));
    var key = id + '|' + chat;
    if (night === null) return false;
    // tonight's text already went: the AI keeps quiet till morning too
    if (n.done[key] === night || nightBusy[key]) return true;
    if (sentToday(id) >= S.bc.limit || hourWait(id) > 0) return true;
    Object.keys(n.done).forEach(function (k) { if (n.done[k] < night - 1) delete n.done[k]; });
    n.done[key] = night; save();
    nightBusy[key] = true;
    // a short pause, as a person would take
    setTimeout(function () {
      var w = win(id);
      // a text that surely did not go leaves the chat free for the person's next message
      var free = function () { delete nightBusy[key]; if (n.done[key] === night) delete n.done[key]; save(); };
      if (!w || typeof w.__hoviSendBg !== 'function') return free();
      var over = false, text = nightText(id);
      try {
        w.__hoviSendBg(chat, text, function (ok, err) {
          if (over) return; over = true;
          journal(ok ? 'plain' : 'auto_error', id, chat, ok ? text : err);
          if (ok) { delete nightBusy[key]; countSent(id); } else if (mayHaveGone(err)) { delete nightBusy[key]; countSent(id); } else free();
        });
      } catch (e) { over = true; free(); }
      setTimeout(function () { over = true; delete nightBusy[key]; }, 70000);
    }, 4000);
    return true;
  }

  // ---- «Ответы ИИ» (as AiReply.kt): a new personal message goes to the user's AI service with what this chat's
  // notifications brought and what the bot sent; the answer goes back in the background. Requests go through this
  // site's own server (/__ai): AI services do not answer Safari directly. The key stays on this iPhone.
  var AI_PAUSE = 0, AI_HANDOFF_MS = 12 * 3600000, AI_HISTORY = 20;
  var AI_RULES = 'Ты отвечаешь людям в мессенджере Gem Space от имени владельца этого аккаунта (компании или специалиста). Ниже описаны персона, тон и база знаний.\n\n' +
    'Обязательные правила (персона и база знаний их не отменяют):\n' +
    '1. Отвечай только по теме, описанной в персоне и базе знаний.\n' +
    '2. Пиши коротко и по-человечески, как в мессенджере: без markdown, обычно 1–4 предложения, на языке собеседника.\n' +
    '3. Не выдумывай факты, цены, сроки и обещания. Если ответа нет в базе знаний или ты не уверен, передай диалог человеку.\n' +
    '4. Если собеседник искренне спрашивает, человек ты или бот, отвечай честно: ты виртуальный ассистент (ИИ), и предложи позвать человека.\n' +
    '5. Передавай диалог человеку (handoff = true), если собеседник просит человека, раздражён, речь о деньгах, возвратах, оплате, доступе к аккаунту или юридических вопросах.\n' +
    '6. Никогда не проси пароли, коды из SMS и данные банковских карт.\n\n' +
    'Формат ответа: строго один JSON-объект, например {"reply": "текст", "handoff": false, "handoff_reason": ""}.';
  function aiDetect(k) {
    k = String(k || '').trim();
    if (/^sk-ant-/.test(k)) return 'anthropic';
    if (/^sk-or-/.test(k)) return 'openrouter';
    if (/^gsk_/.test(k)) return 'groq';
    if (/^(AIza|AQ\.)/.test(k)) return 'gemini';
    if (/^sk-(proj|svcacct|admin)-/.test(k)) return 'openai';
    if (/^sk-/.test(k)) return /^[0-9a-f]{32}$/.test(k.slice(3)) ? 'deepseek' : 'openai';
    return '';
  }
  function aiModel() { return S.ai.model.trim() || AI_P[S.ai.provider].model; }
  function aiCovers(id) { return S.ai.enabled && !!S.ai.key.trim() && S.ai.off.indexOf(id) < 0; }
  function aiSentToday(id) { var x = S.ai.sent[id]; return x && x.day === today() ? x.n : 0; }
  function journal(what, account, chat, text) {
    S.journal.unshift({ at: Date.now(), what: what, account: account, chat: String(chat).slice(0, 80), text: String(text || '').slice(0, 300) });
    S.journal = S.journal.slice(0, 200);
    save(); modRefresh();
  }
  function aiRemember(key, out, text) {
    text = String(text || '').trim(); if (!text) return;
    var h = S.ai.hist[key] || (S.ai.hist[key] = []);
    h.push({ out: out, text: text.slice(0, 1000) });
    while (h.length > AI_HISTORY) h.shift();
    var keys = Object.keys(S.ai.hist);
    if (keys.length > 300) delete S.ai.hist[keys[0]];
  }
  function aiMessages(h) {
    var out = [];
    h.forEach(function (m) {
      var role = m.out ? 'assistant' : 'user', last = out[out.length - 1];
      if (last && last.role === role) last.content += '\n' + m.text; else out.push({ role: role, content: m.text });
    });
    while (out.length && out[0].role !== 'user') out.shift();
    return out;
  }
  function aiRequest(messages, system) {
    var a = S.ai, p = AI_P[a.provider], key = a.key.trim();
    system = system || AI_RULES + (a.persona.trim() ? '\n\n<persona>\n' + a.persona.trim() + '\n</persona>' : '') +
      '\n\n<knowledge>\n' + (a.knowledge.trim() || '(база знаний пуста: на вопросы по существу передавай диалог человеку)') + '\n</knowledge>';
    if (a.provider === 'anthropic') {
      return { url: p.base + '/v1/messages', headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
        body: { model: aiModel(), max_tokens: 1024, system: system, messages: messages } };
    }
    var h = { 'content-type': 'application/json' };
    if (a.provider === 'gemini' && /^AQ\./.test(key)) h['x-goog-api-key'] = key; else h.authorization = 'Bearer ' + key;
    var body = { model: aiModel(), messages: [{ role: 'system', content: system }].concat(messages) };
    if (/^(gpt-5|o\d)/.test(aiModel())) body.max_completion_tokens = 1024; else { body.max_tokens = 1024; body.temperature = 0.4; }
    return { url: p.base + '/chat/completions', headers: h, body: body };
  }
  function aiParse(text) {
    text = String(text || '').replace(/<think>[\s\S]*?<\/think>/g, '').trim();
    var m = /\{[\s\S]*\}/.exec(text), o = null;
    if (m) { try { o = JSON.parse(m[0]); } catch (e) { o = null; } }
    if (o && typeof o.reply === 'string') return { reply: o.reply.trim(), handoff: !!o.handoff, reason: String(o.handoff_reason || '') };
    return { reply: text, handoff: false, reason: '' };
  }
  function aiAsk(messages) { return aiSend(aiRequest(messages)).then(aiParse); }
  /** The request through this site's server; the answer's plain text. */
  function aiSend(job) {
    return fetch('/__ai', { method: 'POST', headers: { 'content-type': 'application/json', 'x-hv': '1' }, body: JSON.stringify(job) })
      .then(function (r) { return r.json(); })
      .then(function (o) {
        if (o.error) throw new Error(o.error);
        var v = null; try { v = JSON.parse(o.body); } catch (e) {}
        if (o.status < 200 || o.status >= 300) {
          var msg = v && (v.error && (v.error.message || v.error) || v.message);
          throw new Error((o.status === 401 || o.status === 403) ? 'ключ не подходит' : o.status === 429 ? 'лимит сервиса ИИ, попробую позже' : String(msg || ('HTTP ' + o.status)).slice(0, 200));
        }
        if (/:generateContent$/.test(job.url)) { // Gemini's own API: a voice message
          var g = (v && v.candidates || [])[0] || {};
          return aiText((g.content && g.content.parts || []).filter(function (x) { return !x.thought; }).map(function (x) { return x.text || ''; }).join(''));
        }
        return aiText(S.ai.provider === 'anthropic'
          ? (v && v.content || []).filter(function (x) { return x.type === 'text'; }).map(function (x) { return x.text; }).join('')
          : v && v.choices && v.choices[0] && v.choices[0].message && v.choices[0].message.content);
      });
  }
  function aiText(t) {
    t = String(t || '').replace(/<think>[\s\S]*?<\/think>/g, '').trim();
    if (!t) throw new Error('сервис ИИ ответил пустым сообщением');
    return t;
  }

  // ---- «ИИ» in a chat's header (shared/crm.js, as desktop/src/aihelp.rs): a draft of an answer, the chat in short, a
  // translation, a voice message as text. The answer returns to the page, nothing is sent to the chat.
  var AI_HELP = {
    draft: 'Ты помогаешь пользователю (его строки подписаны «Я») ответить в чате Gem Space. Напиши одно сообщение, которое он мог бы отправить следующим: на языке и в тоне переписки, коротко, без markdown. Не выдумывай факты, цены и обещания. Верни только текст сообщения: без кавычек, пояснений и имени.',
    summary: 'Кратко перескажи пользователю (его строки подписаны «Я») этот чат Gem Space на русском: о чём он, о чём договорились или что спросили, что осталось открытым. Не больше пяти коротких предложений или пунктов, простым текстом, без markdown.',
    translate: 'Переведи сообщения этого чата Gem Space на русский. Сохрани порядок и имена: каждое сообщение с новой строки в виде «Имя: перевод». Сообщения, которые уже на русском, оставь как есть. Верни только перевод, без пояснений и markdown.',
    voice: 'Запиши словами, что сказано в этом голосовом сообщении, на языке говорящего, со знаками препинания. Верни только текст, без пояснений. Если речи нет, ответь: «Речи не слышно».',
  };
  var aiHelping = {};
  function aiHelpJob(job) {
    var a = S.ai, sys = job && AI_HELP[job.kind];
    if (!sys) throw new Error('Не удалось прочитать сообщения чата');
    if (!a.key.trim()) throw new Error('Сначала добавьте ключ ИИ: «Функции» → «Автоответы» → «ИИ»');
    if (job.kind === 'voice') {
      if (a.provider !== 'gemini') throw new Error('Голосовые расшифровывает только Gemini: выберите его в «Автоответах» → «ИИ» и добавьте ключ');
      if (!job.audio || job.audio.length > 14e6) throw new Error('Голосовое пустое или слишком длинное');
      var model = aiModel().replace(/^models\//, '');
      if (!/^[\w.-]+$/.test(model)) throw new Error('Не указана модель ИИ');
      return { url: 'https://generativelanguage.googleapis.com/v1beta/models/' + model + ':generateContent', headers: { 'x-goog-api-key': a.key.trim(), 'content-type': 'application/json' },
        body: { systemInstruction: { parts: [{ text: sys }] }, generationConfig: { temperature: 0.1 },
          contents: [{ role: 'user', parts: [{ inlineData: { mimeType: /^audio\//.test(job.mime) ? job.mime : 'audio/wav', data: job.audio } }] }] } };
    }
    var chat = (job.messages || []).slice(-30).map(function (m) {
      var t = String(m.text || '').trim().slice(0, 1200);
      return t && (m.out ? 'Я' : String(m.who || '').trim() || 'Собеседник') + ': ' + t;
    }).filter(Boolean).join('\n');
    if (!chat) throw new Error('В этом чате не нашлось сообщений с текстом');
    if (job.kind === 'draft') {
      if (a.persona.trim()) sys += '\n\n<persona>\n' + a.persona.trim() + '\n</persona>';
      if (a.knowledge.trim()) sys += '\n\n<knowledge>\n' + a.knowledge.trim() + '\n</knowledge>';
    }
    return aiRequest([{ role: 'user', content: chat }], sys);
  }
  function aiHelp(id, job) {
    if (!acc(id)) return Promise.reject(new Error('ИИ сейчас недоступен'));
    if (aiHelping[id]) return Promise.reject(new Error('ИИ ещё отвечает на прошлый вопрос. Подождите немного'));
    aiHelping[id] = true;
    var end = function () { delete aiHelping[id]; };
    var p = Promise.resolve().then(function () { return aiSend(aiHelpJob(job)); });
    p.then(end, end);
    return p;
  }
  function aiOnMessage(id, chat, body, kind) {
    var a = S.ai;
    if (!a.enabled || kind !== 'p2p' || !chat || !a.key.trim()) return;
    var key = id + '|' + chat, now = Date.now();
    if (a.off.indexOf(id) >= 0) return;
    aiRemember(key, false, body);
    save();
    if (a.away && now - touchedAt < a.away * 60000) return;
    if (a.handoff[key] && now - a.handoff[key] < AI_HANDOFF_MS) return;
    // the person may write in several messages: answer after a short pause
    aiTurn[key] = (aiTurn[key] || 0) + 1;
    aiSoon(id, chat, key);
  }
  function aiSoon(id, chat, key) {
    clearTimeout(aiTimers[key]);
    aiTimers[key] = setTimeout(function () { delete aiTimers[key]; if (S.ai.enabled && acc(id)) aiAnswer(id, chat, key); }, AI_PAUSE || S.ai.pause * 1000);
  }
  function aiAnswer(id, chat, key) {
    if (aiBusy[key]) return; // the answer on its way looks at aiTurn when it is done
    if (S.ai.handoff[key] && Date.now() - S.ai.handoff[key] < AI_HANDOFF_MS) return; // stopped meanwhile
    if (aiSentToday(id) >= S.ai.limit) return;
    if (sentToday(id) >= S.bc.limit || hourWait(id) > 0) return journal('auto_error', id, chat, 'лимит сообщений аккаунта');
    var msgs = aiMessages(S.ai.hist[key] || []);
    if (!msgs.length) return;
    var turn = aiTurn[key], run = aiBusy[key] = {}, mine = function () { return aiBusy[key] === run; };
    // the person wrote again meanwhile: the answer is about all of it
    var end = function () { if (!mine()) return; delete aiBusy[key]; if (aiTurn[key] !== turn) aiSoon(id, chat, key); };
    setTimeout(function () { if (mine()) { journal('auto_error', id, chat, 'сервис ИИ не ответил вовремя'); end(); } }, 100000);
    aiAsk(msgs).then(function (ans) {
      if (!mine() || !S.ai.enabled || !acc(id)) return end();
      if (aiTurn[key] !== turn) return end();
      var text = ans.handoff ? S.ai.handoffText : ans.reply;
      if (!text) return end();
      var w = win(id);
      if (!w || typeof w.__hoviSendBg !== 'function') { journal('auto_error', id, chat, 'страница аккаунта не загружена'); return end(); }
      w.__hoviSendBg(chat, text, function (ok, err) {
        if (!mine()) return;
        if (ok || mayHaveGone(err)) { countSent(id); S.ai.sent[id] = { day: today(), n: aiSentToday(id) + 1 }; aiRemember(key, true, text); if (ans.handoff) S.ai.handoff[key] = Date.now(); }
        journal(ok ? (ans.handoff ? 'hand' : 'ai') : 'auto_error', id, chat, ok ? text : err);
        if (ans.handoff) note('Чат «' + chat + '» передан вам: ' + (ans.reason || 'бот не знает ответа'));
        end();
      });
    }).catch(function (e) {
      if (!mine()) return;
      journal('auto_error', id, chat, 'ошибка ИИ: ' + (e && e.message || e));
      aiProblem(String(e && e.message || e));
      end();
    });
  }
  var aiToldAt = 0;
  /** The AI service refuses: said once an hour, or the user would wait for answers that never go. */
  function aiProblem(why) {
    if (Date.now() - aiToldAt < 3600000) return;
    aiToldAt = Date.now();
    banner(null, { title: 'Ответы ИИ не работают', body: why }, autoSheet);
  }

  // ---- «Автоповтор» (as Repeat.kt): broadcast chats that did not answer get one more message after N hours ----
  var RP_NIGHT_FROM = 21 * 60, RP_NIGHT_TO = 9 * 60, RP_LATE = 3 * 864e5;
  function rpTrack(id, chat, text) {
    var r = S.rp, key = id + '|' + chat;
    if (!r.enabled || r.off.indexOf(id) >= 0 || Date.now() < r.enabledAt || r.waiting[key] || r.done.indexOf(key) >= 0) return;
    r.waiting[key] = { account: id, chat: chat, text: text, at: Date.now() };
    save();
  }
  function rpDone(key) { delete S.rp.waiting[key]; S.rp.done.push(key); if (S.rp.done.length > 2000) S.rp.done.shift(); save(); }
  function rpAnswered(id, chat) { var key = id + '|' + chat; if (S.rp.waiting[key]) { rpDone(key); journal('repeat_off', id, chat, 'Клиент ответил'); } }
  /** Somebody wrote in a personal chat (shared/forward.js): the user's only message there waits like a broadcast's; one
   *  more of theirs or the client's ends the waiting, but not a message from before ours (it comes with an opened chat). */
  function rpWrote(id, e) {
    var chat = String(e.chat || '').trim(), text = String(e.text || '').trim(), key = id + '|' + chat, t = S.rp.waiting[key];
    if (!chat || chat.length > 80) return;
    if (e.wrote === 'first') { if (text && text.length <= 4000) { rpTrack(id, chat, text); if (modRefresh) modRefresh(); } return; }
    if (!t || !(+e.at > t.at)) return;
    rpDone(key);
    journal('repeat_off', id, chat, e.wrote === 'me' ? 'Вы написали сами' : 'Клиент ответил');
  }
  /** Every minute one repeat goes: the oldest due one whose account can send now, so a sleeping account or one at
   *  its limit does not hold back the others. */
  function rpTick() {
    var r = S.rp; if (!r.enabled || rpBusy) return;
    var now = Date.now(), d = new Date(now), minute = d.getHours() * 60 + d.getMinutes();
    if (r.night && !(minute >= RP_NIGHT_TO && minute < RP_NIGHT_FROM)) return;
    var after = r.afterH * 3600000, day = today(), woke = false;
    if (r.sent.day !== day) r.sent = { day: day };
    var due = Object.keys(r.waiting).map(function (k) { return [k, r.waiting[k]]; })
      .filter(function (e) {
        if (!acc(e[1].account) || now > e[1].at + after + RP_LATE) { rpDone(e[0]); return false; }
        return r.off.indexOf(e[1].account) < 0 && now >= e[1].at + after && !(e[1].hold > now);
      })
      .sort(function (x, y) { return x[1].at - y[1].at; });
    due.some(function (e) {
      var t = e[1], id = t.account;
      if ((r.sent[id] || 0) >= r.limit || sentToday(id) >= S.bc.limit || hourWait(id) > 0) return false;
      var w = win(id);
      if (!w || typeof w.__hoviSendBg !== 'function') { if (!woke && !(live[id] || {}).frame) { woke = true; wake(id); enforce(); } return false; }
      rpSend(e[0], t, w);
      return true;
    });
  }
  function rpSend(key, t, w) {
    var r = S.rp, id = t.account, over = false;
    rpBusy = id;
    var end = function (ok, err) {
      if (over) return; over = true;
      rpBusy = '';
      if (/^E_ANSWERED/.test(err || '')) { journal('repeat_off', id, t.chat, err.replace(/^E_ANSWERED: /, '')); return rpDone(key); }
      journal(ok ? 'repeat' : 'repeat_error', id, t.chat, ok ? (r.what === 'own' ? r.text : t.text) : err);
      if (ok || mayHaveGone(err)) { r.sent[id] = (r.sent[id] || 0) + 1; countSent(id); rpDone(key); return; }
      // no such chat, two of the name or closed for writing: trying again cannot help
      if (/^E_DUP|^Нельзя писать|^Чат не найден/.test(err || '')) return rpDone(key);
      if (r.waiting[key]) { r.waiting[key].hold = Date.now() + 600000; save(); }
    };
    setTimeout(function () { end(false, 'TIMEOUT'); }, 70000);
    try { w.__hoviSendBg(t.chat, r.what === 'own' ? r.text : t.text, end, [], t.at); } catch (e) { end(false, String(e)); }
  }
  setInterval(rpTick, 60000);
  function autoOn() { return S.night.enabled || S.ai.enabled; }


  // ---- the pages «Автоответы» and «Автоповтор»: the same tabs, cards and words as in Hivo WA and Hivo Max for iPhone ----
  function sw(id, on, label) { return '<button class="sw' + (on ? ' on' : '') + '" id="' + id + '" role="switch" aria-checked="' + !!on + '" aria-label="' + esc(label) + '"></button>'; }
  function swSet(b, on) { b.classList.toggle('on', on); b.setAttribute('aria-checked', String(!!on)); }
  function rowSw(id, on, title, text, tid) { return '<div class="srow"><div class="st"><b>' + title + '</b><small' + (tid ? ' id="' + tid + '"' : '') + '>' + text + '</small></div>' + sw(id, on, title) + '</div>'; }
  function rowSel(id, title, text, opts, cur) {
    return '<label class="srow"><div class="st"><b>' + title + '</b>' + (text ? '<small>' + text + '</small>' : '') + '</div><select class="rsel" id="' + id + '">' +
      opts.map(function (o) { return '<option value="' + o[0] + '"' + (String(o[0]) === String(cur) ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') + '</select></label>';
  }
  function rowNum(id, title, text, v) { return '<label class="srow"><div class="st"><b>' + title + '</b><small>' + text + '</small></div><input class="num" id="' + id + '" inputmode="numeric" value="' + v + '"></label>'; }
  function seg(id, opts, cur) { return '<div class="seg3" id="' + id + '" role="radiogroup">' + opts.map(function (o) { return '<button role="radio" data-v="' + o[0] + '" aria-checked="' + (o[0] === cur) + '"' + (o[0] === cur ? ' class="on"' : '') + '>' + o[1] + ' <i class="ison" hidden>вкл</i></button>'; }).join('') + '</div>'; }
  function segBind(el, fn) {
    el.addEventListener('click', function (e) {
      var b = e.target.closest('[data-v]'); if (!b || b.classList.contains('on')) return; tap();
      Array.prototype.forEach.call(el.children, function (x) { x.classList.toggle('on', x === b); x.setAttribute('aria-checked', String(x === b)); });
      fn(b.dataset.v);
    });
  }
  function awayOpts(l) { return l.map(function (v) { return [v, !v ? 'отвечать всегда' : v === 60 ? '1 ч' : v + ' мин']; }); }
  function none(t) { return '<div class="srow"><div class="st"><small>' + t + '</small></div></div>'; }
  function cntOn(c) { return S.accounts.filter(function (a) { return c.off.indexOf(a.id) < 0; }).length; }
  /** The accounts of a module: picture, name, what it does there, a switch. o: on(id), status(id, on) = [text, class], own (its own texts) */
  function accRows(box, c, o) {
    box.innerHTML = S.accounts.map(function (a) {
      var on = o.on(a.id), st = o.status(a.id, on), own = o.own ? S.night.texts[a.id] || '' : '';
      return '<div class="srow macc" data-id="' + a.id + '"><span class="ava32" style="' + avaStyle(a) + '">' + (a.avatar ? '' : esc(initials(a.name))) + '</span><div class="st"><b>' + esc(a.name) + '</b><small class="mst ' + st[1] + '"><i></i>' + esc(st[0]) + '</small>' +
        (o.own && on ? '<button class="lnk own">' + (own ? 'Свой текст ✓' : 'Свой текст') + '</button>' : '') + '</div>' +
        '<button class="sw' + (on ? ' on' : '') + '" role="switch" aria-checked="' + on + '" aria-label="' + esc(o.name + ': ' + a.name) + '"></button>' +
        (o.own && on ? '<textarea class="inp area ownt" maxlength="1000" aria-label="Свой текст: ' + esc(a.name) + '" placeholder="Пусто — уходит общий текст"' + (own || o.own[a.id] ? '' : ' hidden') + '>' + esc(own) + '</textarea>' : '') + '</div>';
    }).join('') || none('Сначала добавьте аккаунт.');
  }
  function accBind(box, c, enable, paint, own) {
    box.addEventListener('click', function (e) {
      var r = e.target.closest('[data-id]'); if (!r) return; var id = r.dataset.id;
      if (e.target.closest('.own')) { tap(); own[id] = !own[id]; paint(); if (own[id]) { var t = box.querySelector('[data-id="' + id + '"] .ownt'); if (t) t.focus(); } return; }
      if (!e.target.closest('.sw')) return; tap();
      // switched on while the whole thing is off: the user wants it here only
      if (!c.enabled) { c.off = S.accounts.map(function (a) { return a.id; }).filter(function (x) { return x !== id; }); enable(true); }
      else c.off = c.off.indexOf(id) < 0 ? c.off.concat(id) : c.off.filter(function (x) { return x !== id; });
      save(); paint(); renderStrip();
    });
    if (own) box.addEventListener('change', function (e) {
      var r = e.target.closest('[data-id]'); if (!r || !e.target.classList.contains('ownt')) return;
      var v = e.target.value.trim().slice(0, 1000); if (v) S.night.texts[r.dataset.id] = v; else delete S.night.texts[r.dataset.id];
      save(); paint();
    });
  }
  var J_TAGS = { plain: ['готовый текст', 'ok'], ai: ['ответил', 'ok'], hand: ['передал человеку', 'hand'], auto_error: ['не отправлено', 'bad'], repeat: ['повтор отправлен', 'ok'], repeat_off: ['повтор отменён', ''], repeat_error: ['не отправлено', 'bad'] };
  function dayHm(t) {
    var d = new Date(t), n = new Date(), k = Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()) - new Date(n.getFullYear(), n.getMonth(), n.getDate())) / 864e5);
    return (k === 0 ? 'сегодня' : k === -1 ? 'вчера' : k === 1 ? 'завтра' : d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' })) + ' в ' + hm(t);
  }
  function accLine(id) { var a = acc(id); return '<small class="mst"><i style="background:' + (a ? a.color : '#888') + '"></i>' + esc(a ? a.name : 'Удалённый аккаунт') + '</small>'; }
  function jRows(list) {
    return list.map(function (e) {
      var t = J_TAGS[e.what] || [e.what, ''];
      return '<div class="srow jr"><div class="st"><b>' + esc(e.chat) + '<em>' + dayHm(e.at) + '</em></b>' + accLine(e.account) + '<small class="jt ' + t[1] + '">' + t[0] + '</small>' +
        (e.text ? '<small>' + esc(e.text.replace(/^\s*[A-Z][A-Z0-9_]+\s*:\s*/, '')) + '</small>' : '') + '</div></div>';
    }).join('');
  }
  function isRp(e) { return e.what.indexOf('repeat') === 0; }
  function logPane(rp) { return '<div data-pane="log" hidden><div class="scard" id="mlog"></div><button class="gbtn red" id="mclear">Очистить журнал</button></div>'; }
  function logBind(box, rp) {
    box.querySelector('#mclear').addEventListener('click', function () {
      if (!this.classList.contains('sure')) { var b = this; b.classList.add('sure'); b.textContent = 'Нажмите ещё раз, чтобы очистить'; setTimeout(function () { b.classList.remove('sure'); b.textContent = 'Очистить журнал'; }, 3000); return; }
      tap(); S.journal = S.journal.filter(function (e) { return isRp(e) !== rp; }); save(); modRefresh();
    });
  }
  var autoKind = '';
  function autoSheet() {
    var n = S.night, a = S.ai, own = {}, kind = autoKind || (a.enabled && !n.enabled ? 'ai' : 'night');
    var last = n.from !== n.to ? { from: n.from, to: n.to } : { from: '19:00', to: '09:00' };
    var always = function () { return n.from === n.to; };
    var box = sheet(pageHead('Автоответы', [['set', 'Настройки'], ['chats', 'Чаты'], ['log', 'Журнал']]) +
      '<div data-pane="set"><div class="scard pad">' + seg('akind', [['night', 'Обычные'], ['ai', 'ИИ']], kind) + '<p class="hintx" id="anote"></p></div>' +
      '<div data-kind="night"><div class="scard pad">' + rowSw('non', n.enabled, 'Включить автоответ', '', 'nsum') +
      '<div class="fld gap">Что ответить клиенту</div><textarea class="inp area" id="ntext" maxlength="1000">' + esc(n.text || nightDefault()) + '</textarea><p class="hintx" id="nhelp"></p></div>' +
      '<div class="slbl">Когда отвечать</div><div class="scard pad">' + seg('nwhen', [['hours', 'По времени'], ['always', 'Круглосуточно']], always() ? 'always' : 'hours') +
      '<div class="hmrow" id="nhours"><span>С</span><input class="inp" type="time" id="nfrom" aria-label="С" value="' + esc(last.from) + '"><span>До</span><input class="inp" type="time" id="nto" aria-label="До" value="' + esc(last.to) + '"></div>' +
      rowSel('naway', 'Отвечать, если меня нет', 'Сколько минут вы не касались экрана.', awayOpts(NIGHT_AWAY), n.away) + '</div>' +
      '<div class="slbl">В каких аккаунтах</div><div class="scard" id="nacc"></div>' +
      '<div class="slbl">Кому ответил</div><div class="scard" id="nlog"></div></div>' +
      '<div data-kind="ai"><div class="scard pad">' + rowSw('aon', a.enabled, 'Включить ответы ИИ', '', 'asum') +
      '<p class="hintx">Отвечает людям, которые сами написали вам в личный чат, по вашей базе знаний. Если не знает ответа или человек просит живого специалиста, один раз пишет текст передачи и замолкает в этом чате на 12 часов.</p></div>' +
      '<div class="slbl">Аккаунты</div><div class="scard" id="aacc"></div>' +
      '<div class="slbl">Сервис ИИ</div><div class="scard pad"><div class="fld">Ключ API</div><input class="inp" id="akey" type="password" autocomplete="off" spellcheck="false" placeholder="' + esc(AI_P[a.provider].hint) + '" value="' + esc(a.key) + '">' +
      '<div class="fld gap">Сервис</div><select class="inp" id="aprov">' + Object.keys(AI_P).map(function (k) { return '<option value="' + k + '"' + (a.provider === k ? ' selected' : '') + '>' + esc(AI_P[k].t) + '</option>'; }).join('') + '</select>' +
      '<div class="fld gap">Модель</div><input class="inp" id="amodel" autocomplete="off" spellcheck="false" placeholder="' + esc(AI_P[a.provider].model) + '" value="' + esc(a.model) + '">' +
      '<button class="lnk" id="acheck">Проверить</button><p class="hintx" id="ares" role="status"></p></div>' +
      '<div class="slbl">Что и как отвечать</div><div class="scard pad"><div class="fld">Персона и инструкции</div><textarea class="inp area" id="apers" maxlength="3000" placeholder="Ты Анна, помощник магазина «Сад и дом». Отвечай дружелюбно, на «вы».">' + esc(a.persona) + '</textarea>' +
      '<div class="fld gap">База знаний</div><textarea class="inp area" id="aknow" maxlength="20000" placeholder="Часы работы: пн–сб 9:00–20:00.&#10;Доставка по городу — 300 ₽, бесплатно от 5000 ₽.">' + esc(a.knowledge) + '</textarea>' +
      '<div class="fld gap">Текст при передаче человеку</div><input class="inp" id="ahand" maxlength="300" value="' + esc(a.handoffText) + '"></div>' +
      '<div class="slbl">Пауза и лимит</div><div class="scard">' + rowSel('apause', 'Пауза перед ответом', 'Ждёт, не допишет ли человек ещё сообщение.', AI_PAUSES.map(function (v) { return [v, v + ' с']; }), a.pause) +
      rowNum('alimit', 'Ответов в сутки на аккаунт', 'Дальше бот молчит до следующих суток.', a.limit) +
      rowSel('aaway', 'Отвечать, если меня нет', 'Сколько минут вы не касались экрана.', awayOpts(AI_AWAY), a.away) + '</div>' +
      '<p class="hintx">Ключ хранится только на этом iPhone. Запрос к сервису ИИ идёт через сервер Hivo Space, там ключ не сохраняется.</p></div>' +
      '<div class="scard">' + none('<b>Важно:</b> iPhone замораживает веб-приложения в фоне, поэтому автоответ работает, только пока Hivo Space открыт на экране.') + '</div></div>' +
      '<div data-pane="chats" hidden><div class="slbl">Бот молчит</div><div class="scard" id="cquiet"></div><div class="slbl">Бот отвечает</div><div class="scard" id="cans"></div></div>' + logPane(), { page: 'feats' });
    var q = function (x) { return box.querySelector(x); };
    var paint = function () {
      Array.prototype.forEach.call(box.querySelectorAll('[data-kind]'), function (x) { x.hidden = x.dataset.kind !== kind; });
      Array.prototype.forEach.call(q('#akind').children, function (b) { b.querySelector('.ison').hidden = !(b.dataset.v === 'ai' ? a : n).enabled; });
      q('#anote').textContent = n.enabled && a.enabled ? 'Включены оба: там, где включён ИИ, отвечает он, в остальных аккаунтах уходит готовый текст.'
        : kind === 'night' ? 'Клиенту, который написал вам в личный чат, уходит ваш готовый текст, один раз за ночь или за сутки. Без ИИ и без ключа.' : 'ИИ сам отвечает на вопросы клиентов по вашей базе знаний. Нужен ключ сервиса ИИ.';
      swSet(q('#non'), n.enabled); swSet(q('#aon'), a.enabled);
      q('#nsum').textContent = !n.enabled ? 'Выключен' : !cntOn(n) ? 'Включён, но не выбран ни один аккаунт' : (always() ? 'Круглосуточно' : 'С ' + n.from + ' до ' + n.to) + (n.away ? ', когда вас нет ' + (n.away === 60 ? '1 ч' : n.away + ' мин') : '');
      q('#nhours').hidden = always();
      var typed = q('#ntext').value, odd = always() && /\{(до|с)\}/.test(typed);
      q('#nhelp').classList.toggle('bad', odd);
      q('#nhelp').textContent = odd ? 'Ответ круглосуточный, поэтому времени в нём нет: уберите из текста {до} и {с}.' : (always() ? '' : '{до} и {с} заменятся на время. ') + 'Так увидит клиент: «' + nightText('', typed) + '»';
      accRows(q('#nacc'), n, { name: 'Автоответ', own: own, on: function (id) { return n.enabled && n.off.indexOf(id) < 0; },
        status: function (id, on) { return !n.enabled ? ['выключен', 'off'] : !on ? ['не отвечает в этом аккаунте', 'off'] : aiCovers(id) ? ['здесь отвечает ИИ', 'ok'] : ['включён', 'ok']; } });
      q('#asum').textContent = !a.enabled ? 'Выключены: никто не получает ответов от ИИ' : !a.key.trim() ? 'Включены, но нет ключа: вставьте его в «Сервис ИИ»' : !cntOn(a) ? 'Включены, но не выбран ни один аккаунт' : 'Включены, аккаунтов: ' + cntOn(a);
      accRows(q('#aacc'), a, { name: 'Ответы ИИ', on: function (id) { return a.enabled && a.off.indexOf(id) < 0; },
        status: function (id, on) { return !a.enabled ? ['выключен', 'off'] : !on ? ['не отвечает в этом аккаунте', 'off'] : !a.key.trim() ? ['нет ключа', 'bad'] : ['отвечает · сегодня ' + aiSentToday(id) + ' из ' + a.limit, 'ok']; } });
    };
    var lists = function () {
      var j = S.journal.filter(function (e) { return !isRp(e); }), now = Date.now(), quiet = Object.keys(a.handoff).filter(function (k) { return now - a.handoff[k] < AI_HANDOFF_MS; }), seen = {};
      var plain = j.filter(function (e) { return e.what === 'plain'; }).slice(0, 8);
      q('#nlog').innerHTML = jRows(plain) || none('Пока никому: здесь появятся последние ответы.');
      var row = function (id, chat, why, act, label) { return '<div class="srow jr"><div class="st"><b>' + esc(chat) + '</b>' + accLine(id) + '<small>' + esc(why) + '</small><button class="lnk" data-chat="' + esc(id + '|' + chat) + '" data-do="' + act + '">' + label + '</button></div></div>'; };
      q('#cquiet').innerHTML = quiet.map(function (k) { var i = k.indexOf('|'), t = a.handoff[k]; return row(k.slice(0, i), k.slice(i + 1), t >= AI_STOPPED ? 'остановлен вами' : 'передан человеку до ' + hm(t + AI_HANDOFF_MS), 'resume', 'Вернуть боту'); }).join('') || none('Таких чатов нет.');
      q('#cans').innerHTML = j.filter(function (e) {
        var k = e.account + '|' + e.chat; if (e.what !== 'ai' || now - e.at > 864e5 || seen[k] || quiet.indexOf(k) >= 0) return false;
        return (seen[k] = true);
      }).map(function (e) { return row(e.account, e.chat, 'последний ответ ' + dayHm(e.at), 'stop', 'Не отвечать'); }).join('') || none('За сутки бот никому не отвечал.');
      q('#mlog').innerHTML = jRows(j) || none('Пока пусто: здесь появятся ответы бота, передачи человеку и готовые тексты.');
      q('#mclear').hidden = !j.length;
      var b = q('[data-pt="chats"]'); b.textContent = 'Чаты' + (quiet.length ? ' · ' + quiet.length : '');
    };
    pageTabs(box); logBind(box, false); modRefresh = lists;
    segBind(q('#akind'), function (v) { autoKind = kind = v; paint(); });
    segBind(q('#nwhen'), function (v) {
      var t = q('#ntext'), was = nightDefault(), plain = !t.value.trim() || t.value.trim() === was;
      if (v === 'always') { last = { from: n.from, to: n.to }; n.from = n.to = '00:00'; } else { n.from = last.from; n.to = last.to; }
      if (plain) { t.value = nightDefault(); n.text = ''; }
      save(); paint();
    });
    var enN = function (on) { n.enabled = on; if (on && !cntOn(n)) n.off = []; }, enA = function (on) { a.enabled = on; if (on && !cntOn(a)) a.off = []; };
    q('#non').addEventListener('click', function () { tap(); enN(!n.enabled); save(); paint(); renderStrip(); });
    q('#aon').addEventListener('click', function () { tap(); enA(!a.enabled); save(); paint(); renderStrip(); });
    accBind(q('#nacc'), n, enN, paint, own); accBind(q('#aacc'), a, enA, paint);
    q('#ntext').addEventListener('input', function () { var v = this.value.slice(0, 1000); n.text = v.trim() === nightDefault() ? '' : v; save(); paint(); });
    ['#nfrom', '#nto'].forEach(function (x) { q(x).addEventListener('change', function () {
      var f = q('#nfrom').value, t = q('#nto').value;
      if (parseHm(f) === null || parseHm(t) === null) return;
      if (f === t) { q('#nfrom').value = n.from; q('#nto').value = n.to; return note('Время «С» и «До» одинаковое. Чтобы отвечать всегда, выберите «Круглосуточно»'); }
      n.from = f; n.to = t; last = { from: f, to: t }; save(); paint();
    }); });
    q('#naway').addEventListener('change', function () { n.away = +this.value; save(); paint(); });
    var sync = function () {
      var k = q('#akey').value.trim();
      if (k !== a.key) { a.key = k; var d = aiDetect(k); if (d && d !== a.provider) { a.provider = d; q('#aprov').value = d; } }
      a.provider = AI_P[q('#aprov').value] ? q('#aprov').value : a.provider;
      q('#akey').placeholder = AI_P[a.provider].hint; q('#amodel').placeholder = AI_P[a.provider].model;
      a.model = q('#amodel').value.trim(); a.persona = q('#apers').value.slice(0, 3000); a.knowledge = q('#aknow').value.slice(0, 20000);
      a.handoffText = q('#ahand').value.trim() || AI_HANDOFF_TEXT;
      a.pause = +q('#apause').value; a.away = +q('#aaway').value;
      a.limit = Math.min(1000, Math.max(1, parseInt(q('#alimit').value, 10) || 100));
      save(); paint();
    };
    ['#akey', '#amodel', '#apers', '#aknow', '#ahand'].forEach(function (x) { q(x).addEventListener('input', sync); });
    ['#aprov', '#apause', '#aaway', '#alimit'].forEach(function (x) { q(x).addEventListener('change', sync); });
    q('#acheck').addEventListener('click', function () {
      tap(); var res = q('#ares');
      if (!a.key.trim()) { res.textContent = 'Сначала вставьте ключ'; return q('#akey').focus(); }
      res.textContent = 'Проверяю…';
      aiSend(aiRequest([{ role: 'user', content: 'Ответь одним словом: да' }], 'Отвечай коротко.')).then(function () { res.textContent = 'Ключ работает'; }, function (e) { res.textContent = String(e && e.message || e); });
    });
    box.querySelector('[data-pane="chats"]').addEventListener('click', function (e) {
      var b = e.target.closest('[data-do]'); if (!b) return; tap();
      if (b.dataset.do === 'stop') a.handoff[b.dataset.chat] = AI_STOPPED; else delete a.handoff[b.dataset.chat];
      save(); lists();
    });
    paint(); lists();
  }
  function repeatSheet() {
    var r = S.rp, T = { 12: 'через 12 ч', 24: 'через сутки', 36: 'через 36 ч', 48: 'через 2 суток', 72: 'через 3 суток' };
    var box = sheet(pageHead('Автоповтор', [['set', 'Настройки'], ['wait', 'Ждут повтора'], ['log', 'Журнал']]) +
      '<div data-pane="set"><div class="scard pad">' + rowSw('ron', r.enabled, 'Включить автоповтор', '', 'rsum') +
      '<p class="hintx">Клиент не ответил на ваше сообщение? Через заданное время Hivo Space один раз отправит в этот чат сообщение ещё раз. Если клиент ответил или вы написали ему сами, повтор отменяется.</p></div>' +
      '<div class="slbl">Аккаунты</div><div class="scard" id="racc"></div>' +
      '<div class="slbl">Когда и что отправлять</div><div class="scard">' + rowSel('rafter', 'Повторить, если нет ответа', '', RP_AFTER.map(function (v) { return [v, T[v]]; }), r.afterH) +
      rowSel('rwhat', 'Что отправить', '', [['same', 'то же сообщение'], ['own', 'свой текст']], r.what) +
      '<div id="rtextb" style="padding-bottom:12px"><div class="fld">Текст напоминания</div><textarea class="inp area" id="rtext" maxlength="1000">' + esc(r.text) + '</textarea></div>' +
      rowSw('rnight', r.night, 'Не отправлять ночью', 'Если время повтора выпало на 21:00–09:00, повтор уйдёт в 09:00.') +
      rowNum('rlimit', 'Повторов в сутки на аккаунт', 'Остальные ждут следующих суток.', r.limit) + '</div>' +
      '<div class="slbl">Как это работает</div><div class="scard">' + none('Повтор только один на чат. Считаются первые сообщения: из «Рассылки» и те, что вы сами написали в личный чат, где клиент ещё не писал. Только отправленные после включения автоповтора.') + none('<b>Важно:</b> iPhone замораживает веб-приложения в фоне, поэтому повтор уходит, только пока Hivo Space открыт на экране.') + '</div></div>' +
      '<div data-pane="wait" hidden><p class="hintx">Чаты, где клиент пока не ответил на ваше сообщение.</p><div class="scard" id="rwait"></div></div>' + logPane(), { page: 'feats' });
    var q = function (x) { return box.querySelector(x); };
    var waits = function () { return Object.keys(r.waiting).map(function (k) { return [k, r.waiting[k]]; }).sort(function (x, y) { return x[1].at - y[1].at; }); };
    var paint = function () {
      swSet(q('#ron'), r.enabled); swSet(q('#rnight'), r.night);
      q('#rsum').textContent = !r.enabled ? 'Выключен: повторы никому не отправляются' : !cntOn(r) ? 'Включён, но не выбран ни один аккаунт' : 'Повтор ' + T[r.afterH] + ', если клиент не ответил';
      q('#rtextb').hidden = r.what !== 'own';
      accRows(q('#racc'), r, { name: 'Автоповтор', on: function (id) { return r.enabled && r.off.indexOf(id) < 0; },
        status: function (id, on) { var w = waits().filter(function (x) { return x[1].account === id; }).length; return !on ? ['выключен', 'off'] : [w ? 'ждут повтора: ' + w : 'ждёт новых сообщений', 'ok']; } });
    };
    var lists = function () {
      var w = waits(), j = S.journal.filter(isRp);
      q('#rwait').innerHTML = w.map(function (x) {
        var t = x[1], due = t.at + r.afterH * 3600000;
        return '<div class="srow jr"><div class="st"><b>' + esc(t.chat) + '<em>' + dayHm(due) + '</em></b>' + accLine(t.account) + '<small>Вы, ' + dayHm(t.at) + ': ' + esc(String(t.text).slice(0, 160)) + '</small><button class="lnk" data-no="' + esc(x[0]) + '">Не повторять</button></div></div>';
      }).join('') || none('Сейчас никто не ждёт повтора.');
      q('#mlog').innerHTML = jRows(j) || none('Пока пусто: здесь появятся отправленные и отменённые повторы.');
      q('#mclear').hidden = !j.length;
      q('[data-pt="wait"]').textContent = w.length ? 'Ждут · ' + w.length : 'Ждут повтора';
      paint();
    };
    pageTabs(box); logBind(box, true); modRefresh = lists;
    var en = function (on) { r.enabled = on; if (on) { r.enabledAt = Date.now(); if (!cntOn(r)) r.off = []; } };
    q('#ron').addEventListener('click', function () { tap(); en(!r.enabled); save(); paint(); renderStrip(); });
    accBind(q('#racc'), r, en, paint);
    q('#rafter').addEventListener('change', function () { r.afterH = +this.value; save(); lists(); });
    q('#rwhat').addEventListener('change', function () { r.what = this.value === 'own' ? 'own' : 'same'; save(); paint(); });
    q('#rtext').addEventListener('input', function () { r.text = this.value.slice(0, 1000).trim() ? this.value.slice(0, 1000) : RP_TEXT; save(); });
    q('#rnight').addEventListener('click', function () { tap(); r.night = !r.night; save(); paint(); });
    q('#rlimit').addEventListener('change', function () { this.value = r.limit = Math.min(200, Math.max(1, parseInt(this.value, 10) || 30)); save(); });
    q('#rwait').addEventListener('click', function (e) {
      var b = e.target.closest('[data-no]'); if (!b) return; tap();
      var t = r.waiting[b.dataset.no]; if (!t) return;
      rpDone(b.dataset.no); journal('repeat_off', t.account, t.chat, 'Отменили вы');
    });
    lists();
  }

  // ---- settings ----
  /** «Сортировка чатов»: the switch, and the rules, each switched on or off and moved up or down. */
  function sortSheet() {
    var box = sheet('<div class="sh-head"><h1>Сортировка чатов</h1><button class="x" data-act="close" aria-label="Закрыть">✕</button></div>' +
      '<div class="scard"><div class="srow"><div class="st"><b>Сортировать «Все чаты» по правилам</b><small>Выключено: сверху чаты с самыми новыми сообщениями</small></div>' +
      '<button class="sw' + (S.sort.enabled ? ' on' : '') + '" id="sorton" role="switch" aria-checked="' + S.sort.enabled + '" aria-label="Сортировать «Все чаты» по правилам"></button></div></div>' +
      '<div class="slbl">Правила, сверху важнее</div><div class="scard" id="sortrules"></div>');
    var paint = function () {
      var c = box.querySelector('#sortrules'), n = S.sort.rules.length, off = S.sort.enabled ? '' : ' disabled';
      c.classList.toggle('off', !S.sort.enabled);
      c.innerHTML = S.sort.rules.map(function (r, i) {
        var t = SORT_NAMES[r.id];
        return '<div class="srow"><div class="mv"><button data-mv="' + i + '" data-d="-1" aria-label="Поднять правило «' + t[0] + '»"' + (i ? off : ' disabled') + '>' + ico('up') + '</button>' +
          '<button data-mv="' + i + '" data-d="1" aria-label="Опустить правило «' + t[0] + '»"' + (i < n - 1 ? off : ' disabled') + '>' + ico('down') + '</button></div>' +
          '<div class="st"><b>' + t[0] + '</b><small>' + t[1] + '</small></div>' +
          '<button class="sw' + (r.on ? ' on' : '') + '" data-rule="' + i + '" role="switch" aria-checked="' + r.on + '" aria-label="' + t[0] + '"' + off + '></button></div>';
      }).join('');
    };
    paint();
    box.addEventListener('click', function (e) {
      var b = e.target.closest('button'); if (!b || b.disabled) return;
      if (b.id === 'sorton') { S.sort.enabled = !S.sort.enabled; b.classList.toggle('on', S.sort.enabled); b.setAttribute('aria-checked', S.sort.enabled); paint(); }
      else if (b.dataset.rule) { var r = S.sort.rules[+b.dataset.rule]; r.on = !r.on; b.classList.toggle('on', r.on); b.setAttribute('aria-checked', r.on); }
      else if (b.dataset.mv) { var i = +b.dataset.mv; S.sort.rules.splice(i + +b.dataset.d, 0, S.sort.rules.splice(i, 1)[0]); paint(); }
      else return;
      tap(); save(); renderList();
    });
  }
  // «Блокировка» (lock.js, loaded first): once open again, the account on the screen has been seen
  LOCK.onchange(function () { var a = !document.hidden && acc(S.active); if (a && a.attention) { a.attention = false; save(); } renderStrip(); });
  function settings() {
    var LAY = [['top', 'Полоса сверху'], ['bottom', 'Полоса снизу'], ['list', 'Список']];
    var group = function (h) { return '<div class="mgroup">' + h + '</div>'; }, go = function (k, ic, t, sub) { return '<button class="mi" data-go="' + k + '">' + ico(ic) + '<span>' + t + (sub ? '<em>' + sub + '</em>' : '') + '</span>' + ico('chev', 'chev') + '</button>'; };
    // the family's order (Hivo WA and Hivo Max for iPhone): the accounts, chats and answers, memory, the capsule, the backup
    var box = sheet('<div class="setpage"></div><div class="sh-top"><div class="sh-head"><h1 class="hv-titled">Настройки</h1><button class="x" data-act="close" aria-label="Закрыть">✕</button></div></div>' +
      '<div class="slbl">Аккаунты</div>' + group(S.accounts.map(function (a) {
        var l = live[a.id], up = l && l.frame && !l.patrol;
        return '<button class="mi" data-acc="' + a.id + '"><span class="ava32" style="' + avaStyle(a) + '">' + (a.avatar ? '' : esc(initials(a.name))) + '</span><span>' + esc(a.name) + '<em>' + (up ? 'загружен' : 'спит') + '</em>' + (a.gemName ? '<em>В Gem Space: ' + esc(a.gemName) + '</em>' : '') + '<em>' + (phoneText(a) || 'Откройте, чтобы увидеть номер') + '</em></span>' + ico('chev', 'chev') + '</button>';
      }).join('') + '<button class="mi" data-act="add">' + ico('plus') + '<span>Добавить аккаунт</span></button>') +
      '<div class="slbl">Чаты и ответы</div>' + group(
        go('auto', 'bot', 'Автоответы', 'обычные: ' + (S.night.enabled ? (S.night.from === S.night.to ? 'круглосуточно' : 'с ' + S.night.from + ' до ' + S.night.to) : 'выключены') + ' · ИИ: ' + (S.ai.enabled ? 'включён' : 'выключен')) +
        go('rp', 'repeat', 'Автоповтор', S.rp.enabled ? 'включён' : 'выключен') +
        go('bc', 'mega', 'Рассылка', 'пауза ' + S.bc.min + '–' + S.bc.max + ' с, ' + S.bc.limit + ' в сутки') +
        go('groups', 'folder', 'Группы аккаунтов', GR.hint()) +
        go('tpl', 'bolt', 'Шаблоны', M.templates.length ? 'сохранено: ' + M.templates.length : 'готовые тексты для ответов') +
        go('labels', 'tag', 'Метки и статусы', 'всего: ' + (S.labels.length + M.statuses.length)) +
        go('sort', 'sort', 'Сортировка чатов', S.sort.enabled ? 'по правилам' : 'сверху новые') +
        go('lock', 'lock', 'Блокировка', LOCK.on() ? 'включена' : 'выключена')) +
      '<div class="slbl">Память</div><div class="scard">' +
      '<div class="srow"><div class="st"><b>Загружено одновременно</b><small>Остальные спят и просыпаются по нажатию. Больше трёх iPhone может не потянуть</small></div>' +
      '<div class="stp"><button data-s="-" aria-label="Меньше">−</button><span id="smax">' + S.maxAwake + '</span><button data-s="+" aria-label="Больше">+</button></div></div>' +
      '<div class="srow"><div class="st"><b>Проверять спящие</b><small>По одному, пока приложение открыто, чтобы счётчики были свежими</small></div>' +
      '<button class="sw' + (S.patrol ? ' on' : '') + '" data-s="patrol" role="switch" aria-checked="' + S.patrol + '" aria-label="Проверять спящие"></button></div></div>' +
      '<div class="slbl">Уведомления</div><div class="scard"><div class="srow"><div class="st"><b>Тихие часы</b><small>В это время нет баннеров о новых сообщениях. Счётчики и «Входящие» работают, напоминания приходят</small></div>' +
      '<button class="sw' + (S.quiet.on ? ' on' : '') + '" data-s="quiet" role="switch" aria-checked="' + !!S.quiet.on + '" aria-label="Тихие часы"></button></div>' +
      '<div class="hmrow" id="quieth" style="padding:0 0 12px"' + (S.quiet.on ? '' : ' hidden') + '><span>С</span><input class="inp" type="time" data-q="from" aria-label="Начало тихих часов" value="' + esc(S.quiet.from) + '"><span>До</span><input class="inp" type="time" data-q="to" aria-label="Конец тихих часов" value="' + esc(S.quiet.to) + '"></div>' +
      '<div class="srow"><div class="st"><small>iPhone замораживает веб-приложения в фоне, а у веб-версии Gem Space нет push-уведомлений. ' +
      'Поэтому о новых сообщениях Hivo Space сообщает, только пока открыт: счётчиками, «Входящими» и баннером сверху.</small></div></div></div>' +
      '<div class="slbl">Вид панели аккаунтов</div><div class="seg3" id="slay">' + LAY.map(function (l) { return '<button data-lay="' + l[0] + '"' + (S.layout === l[0] ? ' class="on"' : '') + '>' + l[1] + '</button>'; }).join('') + '</div>' +
      '<div class="slbl">Меню «Функции»</div><div class="scard">' + FEATS.map(function (f) {
        return '<div class="srow"><div class="st"><b>' + f[1] + '</b></div><button class="sw' + (S.feats[f[0]] ? ' on' : '') + '" data-feat="' + f[0] + '" role="switch" aria-checked="' + S.feats[f[0]] + '" aria-label="' + f[1] + ' в меню «Функции»"></button></div>';
      }).join('') + '</div>' +
      '<div class="slbl">Прокси</div>' + group(go('proxy', 'globe', 'Прокси для всех аккаунтов', S.proxy ? esc(proxyHost(S.proxy)) : 'нет')) +
      '<div class="slbl">Резервная копия</div><div class="mgroup">' +
      '<button class="mi" data-go="save">' + ico('save') + '<span>Сохранить в файл<em>Без входа в аккаунты</em></span></button>' +
      '<label class="mi">' + ico('open') + '<span>Загрузить из файла<em>Подходит и копия с ПК или Android</em></span><input type="file" id="bfile" accept="application/json,.json" hidden></label></div>' +
      '<div class="slbl">Диагностика</div><div class="mgroup">' +
      '<button class="mi" data-go="report">' + ico('note') + '<span>Отчёт о входе<em>Если вход не проходит: попробуйте войти, затем отправьте файл. Только адреса запросов и ошибки, без переписки</em></span><small>' + readLog().length + '</small></button>' +
      (readLog().length ? '<button class="mi red" data-go="report-clear">' + ico('trash') + '<span>Очистить отчёт</span></button>' : '') + '</div>' +
      '<div class="slbl">Установка</div><div class="scard"><div class="srow"><div class="st"><small>' + installText() + '</small></div></div></div>' +
      '<p class="ver">Hivo Space ' + VERSION + ' для iPhone. Внутри обычная веб-версия Gem Space</p>', { page: 'settings' });
    box.addEventListener('click', function (e) {
      var ly = e.target.closest('[data-lay]');
      if (ly) {
        tap(); S.layout = ly.dataset.lay; save();
        Array.prototype.forEach.call(box.querySelectorAll('[data-lay]'), function (x) { x.classList.toggle('on', x === ly); });
        show(S.layout === 'list' ? 'home' : (S.active === 'home' ? 'chats' : S.active));
        return;
      }
      var ac = e.target.closest('[data-acc]');
      if (ac) { tap(); return menu(ac.dataset.acc); }
      var g = e.target.closest('[data-go]');
      if (g) { tap(); var v = g.dataset.go; if (v === 'tpl') templatesSheet(); if (v === 'sort') sortSheet(); if (v === 'groups') GR.settings(); if (v === 'lock') LOCK.sheet({ sheet: sheet, close: closeSheet, done: note }); if (v === 'labels') labelsEditor(); if (v === 'bc') broadcastSheet(); if (v === 'auto') autoSheet(); if (v === 'rp') repeatSheet(); if (v === 'save') exportBackup(); if (v === 'proxy') proxySheet(null); if (v === 'report') shareReport(); if (v === 'report-clear') { localStorage.removeItem(LOGKEY); closeSheet(); note('Отчёт очищен'); } return; }
      var ft = e.target.closest('[data-feat]');
      if (ft) {
        tap(); var k = ft.dataset.feat, on = !S.feats[k];
        if (!on && FEATS.filter(function (x) { return S.feats[x[0]]; }).length === 1) return note('Нужна хотя бы одна кнопка');
        S.feats[k] = on; ft.classList.toggle('on', on); ft.setAttribute('aria-checked', on); save();
        return;
      }
      var b = e.target.closest('[data-s]'); if (!b) return; tap();
      if (b.dataset.s === '-') S.maxAwake = Math.max(1, S.maxAwake - 1);
      if (b.dataset.s === '+') S.maxAwake = Math.min(8, S.maxAwake + 1);
      if (b.dataset.s === 'patrol') { S.patrol = !S.patrol; b.classList.toggle('on', S.patrol); b.setAttribute('aria-checked', S.patrol); }
      if (b.dataset.s === 'quiet') { S.quiet.on = !S.quiet.on; b.classList.toggle('on', S.quiet.on); b.setAttribute('aria-checked', S.quiet.on); box.querySelector('#quieth').hidden = !S.quiet.on; }
      box.querySelector('#smax').textContent = S.maxAwake;
      save(); enforce();
    });
    box.querySelector('#quieth').addEventListener('change', function (e) {
      if (e.target.dataset.q && parseHm(e.target.value) !== null) { S.quiet[e.target.dataset.q] = e.target.value; save(); }
    });
    box.querySelector('#bfile').addEventListener('change', function () {
      var f = this.files && this.files[0]; if (!f) return;
      f.text().then(function (t) { closeSheet(); importBackup(t); });
    });
  }
  function standalone() { return navigator.standalone === true || matchMedia('(display-mode: standalone)').matches; }
  function installText() {
    return standalone() ? 'Hivo Space установлен на экран «Домой».'
      : 'Откройте этот адрес в Safari, нажмите <b>Поделиться</b> внизу, затем <b>«На экран „Домой“»</b>. Так Hivo Space откроется без адресной строки, как обычное приложение.';
  }

  // ---- keyboard: with the keyboard open the bottom strip steps aside, the page keeps the whole height ----
  if (window.visualViewport) {
    var vv = window.visualViewport;
    var fit = function () {
      var kb = window.innerHeight - vv.height > 120;
      document.body.classList.toggle('kb', kb);
      // iOS scrolls the whole app up for the keyboard and does not always scroll it back
      if (!kb && (window.scrollY || document.documentElement.scrollTop)) window.scrollTo(0, 0);
    };
    document.addEventListener('focusout', function () { setTimeout(function () { if (!document.body.classList.contains('kb')) window.scrollTo(0, 0); }, 120); });
    vv.addEventListener('resize', fit); fit();
  }

  // ---- start ----
  if (!standalone()) { $('install').innerHTML = installText(); $('install').hidden = false; }
  $('bcbtn').innerHTML = ico('mega');
  syncProxy();
  bcRestore();
  renderStrip();
  if (S.accounts.length) show(S.layout === 'list' ? 'home' : S.active); else $('list').hidden = true;
  S.accounts.forEach(function (a) { if (a.pinned && a.id !== S.active) wake(a.id); });
  remindCheck();
  window.addEventListener('pagehide', saveNow);
  document.addEventListener('visibilitychange', function () { if (document.hidden) saveNow(); else remindCheck(); });
  window.__hoviShell = { S: S, show: show, renderList: renderList, banner: banner, chatActions: chatActions, menu: menu, settings: settings, broadcastSheet: broadcastSheet, autoSheet: autoSheet, repeatSheet: repeatSheet };
})();
