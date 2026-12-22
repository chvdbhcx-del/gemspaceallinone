// Hivo Space rail: what the user keeps about chats of "Все чаты" besides labels: a note, a status ("Открыт",
// "Ждёт клиента", "Готово" or their own) and a reminder, and the quick-reply templates (шаблоны). All of it
// stays on this computer (Rust saves it, crm.rs and lib.rs set_chat_meta / set_templates). A template is only
// put into the message field of a chat (lib.rs template_insert, shared/chats.js __gemspaceInsert), never sent.
// Uses app.js globals (state, invoke, openOverlay, renderFeed, icon, esc, Menu...).
'use strict';

const NOTE_PATH = 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zm2 16H8v-2h8zm0-4H8v-2h8zm-3-5V3.5L18.5 9z';
const BOLT_PATH = 'M20 2H4a2 2 0 0 0-2 2v18l4-4h14a2 2 0 0 0 2-2V4a2 2 0 0 0-2-2zm-7.5 14v-4.5H9l3.5-7V9H16z';
const FLAG_PATH = 'M14.4 6 14 4H5v17h2v-7h5.6l.4 2h7V6z';
const ARROW_UP_PATH = 'M4 12l1.41 1.41L11 7.83V20h2V7.83l5.58 5.59L20 12l-8-8z';
const ARROW_DOWN_PATH = 'M20 12l-1.41-1.41L13 16.17V4h-2v12.17l-5.58-5.59L4 12l8 8z';
const ALARM_PATH = 'M12 4a9 9 0 1 0 0 18 9 9 0 0 0 0-18zm0 16a7 7 0 1 1 0-14 7 7 0 0 1 0 14zm.5-11H11v5l4 2.4.8-1.2-3.3-2zM7.9 2.3 6.6.8 2 4.6l1.3 1.5zM22 4.6 17.4.8l-1.3 1.5 4.6 3.8z';

// ---------- notes, statuses, reminders ----------
const metaOf = () => ({ notes: state.notes || {}, statuses: state.statuses || [], chat_status: state.chat_status || {}, reminders: state.reminders || {} });
async function saveMeta(m) {
  Object.assign(state, m);
  renderFeed(); renderFeedButton(); remindSchedule();
  try { await invoke('set_chat_meta', { meta: m }); } catch (e) { alertErr(e); }
}
const noteOf = (key) => (state.notes || {})[key] || '';
const statusOf = (key) => { const id = (state.chat_status || {})[key]; return id ? (state.statuses || []).find((s) => s.id === id) || null : null; };
const remindOf = (key) => (state.reminders || {})[key] || 0;
const isDue = (key) => { const at = remindOf(key); return !!at && at <= Date.now(); };
const dueCount = () => {
  const ids = new Set(railAccounts().map((a) => a.id)); // a group leaves the other accounts out of «Все чаты»
  return Object.entries(state.reminders || {}).filter(([k, at]) => at <= Date.now() && ids.has(k.slice(0, k.indexOf('|')))).length;
};

function setNote(key, text) {
  const m = metaOf(); const notes = { ...m.notes };
  if (text.trim()) notes[key] = text.trim().slice(0, 1000); else delete notes[key];
  return saveMeta({ ...m, notes });
}
function setStatus(key, id) {
  const m = metaOf(); const cs = { ...m.chat_status };
  if (id) cs[key] = id; else delete cs[key];
  return saveMeta({ ...m, chat_status: cs });
}
function setReminder(key, at) {
  const m = metaOf(); const r = { ...m.reminders };
  if (at) r[key] = Math.round(at); else delete r[key];
  return saveMeta({ ...m, reminders: r });
}

// "сегодня в 18:00", "завтра в 9:00", "28 нояб. в 9:00"
function remindText(at) {
  const d = new Date(at);
  const day = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(d) - day(new Date())) / 86400000);
  const hm = RU_HM.format(d); // app.js: one formatter for every row
  if (diff === 0) return 'сегодня в ' + hm;
  if (diff === 1) return 'завтра в ' + hm;
  if (diff === -1) return 'вчера в ' + hm;
  return RU_DAY.format(d) + ' в ' + hm;
}
const RU_LONG = new Intl.DateTimeFormat('ru-RU', { weekday: 'short', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
function at9(daysAhead) { const d = new Date(); d.setDate(d.getDate() + daysAhead); d.setHours(9, 0, 0, 0); return d.getTime(); }
function nextMonday9() { const d = new Date(); const add = ((8 - d.getDay()) % 7) || 7; return at9(add); }
const REMIND_QUICK = [
  ['Через 1 час', () => Date.now() + 3600e3],
  ['Через 3 часа', () => Date.now() + 3 * 3600e3],
  ['Завтра в 9:00', () => at9(1)],
  ['В понедельник в 9:00', nextMonday9],
];

// the status pill and the note / reminder marks of a row in "Все чаты"
// the row's status and the first words of its note, so the note is read without opening it
function statusHtml(key) {
  const s = statusOf(key);
  return s ? `<span class="st" style="--c:${esc(s.color)}"><i></i><span>${esc(s.name)}</span></span>` : '';
}
// the note's first line, on a line of its own under the message
function noteLine(key) {
  const n = noteOf(key);
  return n ? `<span class="gs-note" title="${esc(n)}">${icon(NOTE_PATH)}<span>${esc(String(n).split('\n')[0].slice(0, 120))}</span></span>` : '';
}
// the reminder with the time it was set for: «17:00» today, «завтра 09:00», «23 дек. 09:00»
function remindShort(at) {
  const d = new Date(at);
  const day = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(d) - day(new Date())) / 86400000);
  const hm = RU_HM.format(d);
  return diff === 0 ? hm : diff === 1 ? 'завтра ' + hm : diff === -1 ? 'вчера ' + hm : RU_DAY.format(d) + ' ' + hm;
}
function marksHtml(key) {
  const at = remindOf(key);
  return at ? `<span class="mk bell wide${at <= Date.now() ? ' due' : ''}" title="Напоминание ${esc(remindText(at))}">${icon(BELL_PATH)}${esc(remindShort(at))}</span>` : '';
}
function metaTitle(key) {
  const n = noteOf(key); const at = remindOf(key); const s = statusOf(key);
  return (s ? `\nСтатус: ${s.name}` : '') + (at ? `\nНапоминание ${remindText(at)}` : '') + (n ? `\n\n${n}` : '');
}

// ---------- the chat's right-click menu ----------
async function chatMenu(account, name) {
  const key = account + '|' + name;
  const st = statusOf(key);
  const at = remindOf(key);
  const statusItems = (state.statuses || []).map((s) => ({ id: 's-' + s.id, text: s.name, checked: !!(st && st.id === s.id), action: () => setStatus(key, st && st.id === s.id ? null : s.id) }));
  if (statusItems.length) statusItems.push({ item: 'Separator' });
  statusItems.push({ id: 's-new', text: 'Новый статус…', action: () => openOverlay('status', { key }) });
  const remindItems = REMIND_QUICK.map(([t, f], i) => ({ id: 'r-' + i, text: t, action: () => setReminder(key, f()) }));
  remindItems.push({ id: 'r-pick', text: 'Выбрать время…', action: () => openOverlay('remind', { key, account, name }) });
  if (at) remindItems.push({ item: 'Separator' }, { id: 'r-off', text: 'Убрать напоминание', action: () => setReminder(key, null) });
  const tpl = (state.templates || []).slice(0, 30).map((t) => ({ id: 't-' + t.id, text: t.title, action: () => insertTemplate(t, account, name) }));
  if (tpl.length) tpl.push({ item: 'Separator' });
  tpl.push({ id: 't-edit', text: tpl.length ? 'Изменить шаблоны…' : 'Создать шаблон…', action: () => openOverlay('templates') });
  const has = labelIds(account, name);
  const labelItems = (state.labels || []).map((l) => ({ id: 'l-' + l.id, text: l.name, checked: has.includes(l.id), action: () => toggleLabel(key, l.id) }));
  if (labelItems.length) labelItems.push({ item: 'Separator' });
  labelItems.push({ id: 'new-label', text: 'Новая метка…', action: () => openOverlay('label', { key }) });
  const kind = (((state.chats || {})[account] || []).find((c) => c.name === name) || {}).kind || '';
  // not known (the page has not told yet): both, and the page checks which one it is
  const gone = (kind ? [kind] : ['group', 'p2p']).map((k) => ({ id: 'gone-' + k, text: GONE[k].item, action: () => leaveChat(account, name, k) }));
  const unread = ((((state.chats || {})[account] || []).find((c) => c.name === name)) || {}).unread;
  const menu = await Menu.new({ items: [
    ...(unread ? [{ id: 'read', text: 'Прочитано', action: () => markRead([[account, name]]) }] : []),
    { id: 'later', text: 'Отложить на 1 ч', action: () => setReminder(key, Date.now() + 3600e3) },
    { id: 'tpl', text: 'Ответить шаблоном', items: tpl },
    { item: 'Separator' },
    { id: 'st', text: st ? `Статус: ${st.name}` : 'Статус', items: statusItems },
    { id: 'rm', text: at ? `Напомнить (${remindText(at)})` : 'Напомнить', items: remindItems },
    { id: 'note', text: noteOf(key) ? 'Изменить заметку…' : 'Заметка…', action: () => openOverlay('note', { key, account, name }) },
    { id: 'lb', text: has.length ? `Метки (${has.length})` : 'Метки', items: labelItems },
    { item: 'Separator' },
    ...gone,
  ] });
  await menu.popup();
}

// «Прочитано» and «Прочитать все» (shared/forward.js __hoviRead); the senders see it, so many at once are asked about
async function markRead(list) {
  const by = new Map();
  list.forEach(([a, n]) => { if (!by.has(a)) by.set(a, []); by.get(a).push(n); });
  let asleep = 0;
  for (const [account, names] of by) {
    try { await invoke('chats_read', { account, names }); } catch (e) { asleep++; }
  }
  if (asleep) toast(by.size === 1 ? 'Аккаунт спит: откройте его, чтобы отметить чаты прочитанными' : `Спят аккаунтов: ${asleep}. Их чаты остались непрочитанными`);
}
function readAll(list) {
  const n = list.length;
  if (!n) return;
  openOverlay('confirm', { icon: CHATS_PATH, title: 'Прочитать все?', text: `Прочитанными станут чаты из этого списка: ${n}. Собеседники увидят, что вы прочитали сообщения.`, ok: 'Прочитать', safe: true, act: () => markRead(list.slice()) });
}

// «Покинуть группу» / «Удалить чат»: asked once more here, then done by the account's page through Gem Space
// itself (lib.rs chat_leave, shared/forward.js __hoviGone); a left group is deleted from the list at once
const LEAVE_PATH = 'M17 7l-1.41 1.41L18.17 11H8v2h10.17l-2.58 2.58L17 17l5-5zM4 5h8V3H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h8v-2H4z';
const TRASH_PATH = 'M6 19a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V7H6zM8 9h8v10H8zm7.5-5-1-1h-5l-1 1H5v2h14V4z';
const GONE = {
  group: { item: 'Покинуть группу…', title: 'Покинуть группу?', ok: 'Покинуть', icon: LEAVE_PATH,
    text: 'Вы выйдете из группы, и она сразу удалится из списка чатов этого аккаунта. Вернуться можно будет только по новому приглашению.' },
  channel: { item: 'Покинуть канал…', title: 'Покинуть канал?', ok: 'Покинуть', icon: LEAVE_PATH,
    text: 'Вы отпишетесь от канала, и он сразу удалится из списка чатов этого аккаунта.' },
  p2p: { item: 'Удалить чат…', title: 'Удалить чат?', ok: 'Удалить', icon: TRASH_PATH,
    text: 'Переписка удалится из списка чатов этого аккаунта.' },
};
function leaveChat(account, name, kind) {
  const g = GONE[kind];
  openOverlay('confirm', { icon: g.icon, title: `${g.title.slice(0, -1)} «${name}»?`, text: g.text, ok: g.ok,
    act: () => invoke('chat_leave', { account, name, kind }) });
}

async function statusMenu(id) {
  const s = (state.statuses || []).find((x) => x.id === id);
  if (!s) return;
  const menu = await Menu.new({ items: [
    { id: 'edit', text: 'Изменить…', action: () => openOverlay('status', { mark: s }) },
    { id: 'delete', text: 'Удалить статус…', action: () => {
      const n = Object.values(state.chat_status || {}).filter((x) => x === id).length;
      openOverlay('confirm', { icon: FLAG_PATH, title: `Удалить статус «${s.name}»?`, text: n ? `Он снимется с ${chatsGen(n)}.` : '',
        act: () => { const m = metaOf(); return saveMeta({ ...m, statuses: m.statuses.filter((x) => x.id !== id) }); } });
    } },
  ] });
  await menu.popup();
}

// ---------- templates ----------
async function insertTemplate(t, account, name) {
  try { await invoke('template_insert', { account, name, text: t.text }); }
  catch (e) {
    const msg = String(typeof e === 'string' ? e : (e && e.message) || e).trim();
    const text = /[.!?…]$/.test(msg) ? msg : msg + '.';
    // a sheet opened meanwhile stays: the reason goes to the note at the bottom instead
    if (overlayKind || overlayOpening) toast('Шаблон не вставлен. ' + text);
    else openOverlay('notice', { title: 'Шаблон не вставлен', text });
  }
}

async function saveTemplates(list) {
  state.templates = list;
  try { await invoke('set_templates', { templates: list }); } catch (e) { alertErr(e); }
}

const TEMPLATE_EXAMPLES = [
  ['Приветствие', 'Здравствуйте, {имя}! Чем могу помочь?'],
  ['Счёт отправлен', '{имя}, счёт отправил. Проверьте, пожалуйста, и напишите, если будут вопросы.'],
  ['Спасибо за заказ', 'Спасибо за заказ, {имя}! Как только отправим, пришлю номер для отслеживания.'],
];
// a destructive button asks once more: the first click turns it into "Точно удалить?" for 3 s, the second one acts
function confirmClick(btn, act) {
  const label = btn.textContent;
  let timer = 0;
  btn.onclick = () => {
    if (timer) { clearTimeout(timer); timer = 0; act(); return; }
    btn.textContent = 'Точно удалить?'; btn.classList.add('confirm');
    timer = setTimeout(() => { timer = 0; btn.textContent = label; btn.classList.remove('confirm'); }, 3000);
  };
}

const newId = (p) => p + Date.now().toString(36) + Math.floor(Math.random() * 1296).toString(36);

// ---------- overlays: note, reminder, status, templates, one template, notice ----------
function crmOverlay(kind, body, a) {
  $('#ov-title').textContent = '';
  const acc = a && a.account ? state.accounts.find((x) => x.id === a.account) : null;
  const who = a && a.name ? `${esc(a.name)}${acc ? ' · ' + esc(acc.name) : ''}` : '';
  if (kind === 'note') {
    const cur = noteOf(a.key);
    body.innerHTML = `<div class="acc-form crm-form">
      <div class="af-hero"><span class="af-ava set-ava">${icon(NOTE_PATH)}</span><h1>Заметка</h1><p>${who}</p></div>
      <div class="af-card"><textarea id="f-note" maxlength="1000" rows="6" placeholder="Например: оптовик, скидка 10%, звонить после 15:00">${esc(cur)}</textarea>
        <div class="hint">Видна только вам, в&nbsp;списке «Все чаты». Ctrl+Enter&nbsp;— сохранить.</div></div>
      <div class="err"></div>
      <button class="btn primary big wide" id="f-ok">Сохранить</button>
      ${cur ? '<button class="btn ghost wide danger" id="f-del">Удалить заметку</button>' : ''}
      <button class="btn ghost wide" id="f-cancel">Отмена</button></div>`;
    const ta = $('#f-note'); ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length);
    const ok = async () => { await setNote(a.key, ta.value); closeOverlay(); };
    // × and Esc keep what was typed, as in the settings (Отмена is the way to drop it)
    saveOnDismiss = async () => { if (ta.value.trim() !== cur) await setNote(a.key, ta.value); return true; };
    $('#f-ok').onclick = ok;
    ta.onkeydown = (e) => { if (e.key === 'Enter' && e.ctrlKey) { e.preventDefault(); ok(); } };
    if ($('#f-del')) confirmClick($('#f-del'), async () => { await setNote(a.key, ''); closeOverlay(); });
  } else if (kind === 'remind') {
    const cur = remindOf(a.key);
    const start = new Date(cur || at9(1));
    const local = new Date(start.getTime() - start.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
    body.innerHTML = `<div class="acc-form crm-form">
      <div class="af-hero"><span class="af-ava set-ava">${icon(ALARM_PATH)}</span><h1>Напоминание</h1><p>${who}</p></div>
      <div class="af-card"><div class="af-field"><span>Когда</span>
        <div class="chips crm-quick">${REMIND_QUICK.map(([t], i) => `<button type="button" class="chip" data-i="${i}">${t}</button>`).join('')}</div>
        <input type="datetime-local" id="f-at" value="${local}" aria-describedby="f-at-ru">
        <div class="hint at-ru" id="f-at-ru" aria-live="polite"></div></div>
        <div class="hint">В&nbsp;это время придёт уведомление Windows, а&nbsp;чат отметится колокольчиком. Hivo Space должен быть запущен, можно в&nbsp;трее.</div></div>
      <div class="err"></div>
      <button class="btn primary big wide" id="f-ok">Напомнить</button>
      ${cur ? '<button class="btn ghost wide danger" id="f-del">Убрать напоминание</button>' : ''}
      <button class="btn ghost wide" id="f-cancel">Отмена</button></div>`;
    // the native field formats by the Windows locale (12/05/2026, 09:00 AM on an English Windows): the date in Russian under it
    const atRu = (v) => { const d = new Date(v); $('#f-at-ru').textContent = v && !isNaN(d) ? RU_LONG.format(d) : ''; };
    atRu($('#f-at').value); $('#f-at').addEventListener('input', () => atRu($('#f-at').value));
    body.querySelectorAll('.crm-quick .chip').forEach((c) => { c.onclick = async () => { const t = REMIND_QUICK[c.dataset.i][1](); atRu(t); await setReminder(a.key, t); closeOverlay(); }; });
    $('#f-ok').onclick = async () => {
      const t = new Date($('#f-at').value).getTime();
      if (!t) { alertErr('Выберите дату и время'); return; }
      if (t < Date.now() - 60000) { alertErr('Это время уже прошло'); return; }
      await setReminder(a.key, t); closeOverlay();
    };
    if ($('#f-del')) $('#f-del').onclick = async () => { await setReminder(a.key, null); closeOverlay(); };
  } else if (kind === 'status') {
    const s = a && a.mark;
    const color = s ? s.color : COLORS[(state.statuses || []).length % COLORS.length];
    body.innerHTML = `<div class="acc-form">
      <div class="af-hero"><span class="af-ava tag-ava" id="af-ava" style="background:${esc(color)};color:${inkOn(color)}">${icon(FLAG_PATH)}</span>
        <h1>${s ? 'Статус' : 'Новый статус'}</h1><p>У чата один статус, например «В работе» или «Ждёт оплаты». По статусам можно отфильтровать список «Все чаты».</p></div>
      <div class="af-card">
        <label class="af-field"><span>Название</span><input type="text" id="f-name" maxlength="30" value="${esc(s ? s.name : '')}" placeholder="Например, В работе"></label>
        <div class="af-field"><span>Цвет</span>${colorPicker(color)}</div>
      </div>
      <div class="err"></div>
      <button class="btn primary big wide" id="f-ok">${s ? 'Сохранить' : 'Создать'}</button>
      <button class="btn ghost wide" id="f-cancel">Отмена</button></div>`;
    body.querySelectorAll('.swatch').forEach((sw) => {
      sw.onclick = () => {
        body.querySelectorAll('.swatch').forEach((x) => { x.classList.remove('on'); x.setAttribute('aria-pressed', 'false'); });
        sw.classList.add('on'); sw.setAttribute('aria-pressed', 'true'); $('#af-ava').style.background = sw.dataset.c; $('#af-ava').style.color = inkOn(sw.dataset.c);
      };
    });
    $('#f-name').focus();
    let busy = false; // Enter pressed twice, or Enter and a click, must not create the status twice
    const ok = async () => {
      if (busy) return;
      const name = $('#f-name').value.trim();
      if (!name) { $('#f-name').focus(); return; }
      const c = ($('.swatch.on') || {}).dataset?.c || COLORS[0];
      const m = metaOf();
      let statuses = m.statuses.slice();
      const cs = { ...m.chat_status };
      if (s) statuses = statuses.map((x) => (x.id === s.id ? { ...x, name, color: c } : x));
      else {
        if (statuses.length >= 12) { alertErr('Статусов не больше 12'); return; }
        const id = newId('s');
        statuses.push({ id, name, color: c });
        if (a && a.key) cs[a.key] = id;
      }
      busy = true;
      try { await saveMeta({ ...m, statuses, chat_status: cs }); } finally { busy = false; }
      closeOverlay();
    };
    $('#f-ok').onclick = ok;
    $('#f-name').onkeydown = (e) => { if (e.key === 'Enter') ok(); };
  } else if (kind === 'templates') {
    const list = state.templates || [];
    body.innerHTML = `<div class="acc-form crm-form">
      <div class="af-hero"><span class="af-ava set-ava">${icon(BOLT_PATH)}</span><h1>Шаблоны</h1>
        <p>Готовые ответы для всех аккаунтов. Отправляете вы сами.</p></div>
      ${list.length ? `<div class="af-card tpl-list">${list.map((t, i) => `<div class="tpl-row" data-id="${esc(t.id)}">
          <button type="button" class="tpl-main" data-id="${esc(t.id)}"><span class="tpl-txt"><b>${esc(t.title)}</b><small>${esc(t.text)}</small></span><span class="tpl-chev"></span></button>
          <span class="tpl-ord"><button type="button" class="x" data-up="${i}" title="Выше" aria-label="Выше"${i ? '' : ' disabled'}>${icon(ARROW_UP_PATH)}</button><button type="button" class="x" data-down="${i}" title="Ниже" aria-label="Ниже"${i < list.length - 1 ? '' : ' disabled'}>${icon(ARROW_DOWN_PATH)}</button></span></div>`).join('')}</div>`
        : `<div class="af-card tpl-empty"><b>Шаблонов пока нет</b><span>Начните с примеров и поправьте их под себя, или создайте свой.</span>
          <button class="btn small" id="f-examples">Добавить примеры</button></div>`}
      <div class="err"></div>
      <button class="btn primary big wide" id="f-new">Новый шаблон</button>
      <button class="btn ghost wide" id="f-cancel">Готово</button>
      <div class="af-card hint-card"><b>Как вставить</b><span>Нажмите ⚡ рядом со&nbsp;скрепкой у&nbsp;поля сообщения: шаблон вставится в&nbsp;открытый чат. Или в&nbsp;списке «Все чаты» нажмите на&nbsp;чат правой кнопкой и&nbsp;выберите «Ответить шаблоном». Вместо {имя} подставится имя собеседника.</span></div></div>`;
    body.querySelectorAll('.tpl-main').forEach((b) => { b.onclick = () => openOverlay('template', { tpl: list.find((t) => t.id === b.dataset.id) }); });
    const move = async (i, d) => { const l = list.slice(); const [t] = l.splice(i, 1); l.splice(i + d, 0, t); await saveTemplates(l); openOverlay('templates'); };
    body.querySelectorAll('[data-up]').forEach((b) => { b.onclick = () => move(+b.dataset.up, -1); });
    body.querySelectorAll('[data-down]').forEach((b) => { b.onclick = () => move(+b.dataset.down, 1); });
    $('#f-new').onclick = () => openOverlay('template', {});
    if ($('#f-examples')) $('#f-examples').onclick = async () => { await saveTemplates(TEMPLATE_EXAMPLES.map(([title, text], i) => ({ id: newId('t') + i, title, text }))); openOverlay('templates'); };
  } else if (kind === 'template') {
    const t = a && a.tpl;
    body.innerHTML = `<div class="acc-form crm-form">
      <div class="af-hero"><span class="af-ava set-ava">${icon(BOLT_PATH)}</span><h1>${t ? 'Шаблон' : 'Новый шаблон'}</h1><p>Название видно в меню, текст вставляется в чат.</p></div>
      <div class="af-card">
        <label class="af-field"><span>Название</span><input type="text" id="f-name" maxlength="40" value="${esc(t ? t.title : '')}" placeholder="Например, Приветствие"></label>
        <label class="af-field"><span>Текст</span><textarea id="f-text" maxlength="4000" rows="6" placeholder="Здравствуйте, {имя}! …">${esc(t ? t.text : '')}</textarea></label>
        <div class="hint">{имя} заменится на&nbsp;имя из&nbsp;чата, например «Ирина».</div>
      </div>
      <div class="err"></div>
      <button class="btn primary big wide" id="f-ok">${t ? 'Сохранить' : 'Создать'}</button>
      ${t ? '<button class="btn ghost wide danger" id="f-del">Удалить шаблон</button>' : ''}
      <button class="btn ghost wide" id="f-cancel">Отмена</button></div>`;
    (t ? $('#f-text') : $('#f-name')).focus();
    $('#f-ok').onclick = async () => {
      const btn = $('#f-ok');
      if (btn.disabled) return;
      const text = $('#f-text').value.trim();
      if (!text) { alertErr('Напишите текст шаблона'); $('#f-text').focus(); return; }
      const list = (state.templates || []).slice();
      // a template deleted meanwhile (in Gem Space's own menu) comes back as new, never replaces another one
      const idx = t ? list.findIndex((x) => x.id === t.id) : -1;
      if (idx < 0 && list.length >= 60) { alertErr('Шаблонов не больше 60'); return; }
      const title = $('#f-name').value.trim() || text.split(/\s+/).join(' ').slice(0, 40);
      if (idx >= 0) list.splice(idx, 1, { ...t, title, text });
      else list.push({ id: t ? t.id : newId('t'), title, text });
      btn.disabled = true; // a double click must not add the template twice
      await saveTemplates(list);
      openOverlay('templates');
    };
    if ($('#f-del')) confirmClick($('#f-del'), async () => { await saveTemplates((state.templates || []).filter((x) => x.id !== t.id)); openOverlay('templates'); });
    $('#f-cancel').onclick = () => openOverlay('templates');
    // Esc and × go back to the list like «Отмена», but what was typed is saved, not dropped
    saveOnDismiss = async () => {
      const text = $('#f-text').value.trim(), title = $('#f-name').value.trim();
      if (text && (text !== (t ? t.text : '') || title !== (t ? t.title : ''))) await $('#f-ok').onclick();
      else openOverlay('templates');
      return false;
    };
    return;
  } else if (kind === 'proxydead') {
    // a dead proxy: Gem Space shows its sign-in page, which looks like a sign-out; it is not one
    body.innerHTML = `<div class="acc-form pd"><div class="af-hero"><span class="af-ava pd-ava">${icon(PLUG_PATH)}</span>
        <h1>Прокси не работает</h1>
        <p>Gem Space показывает вход, потому что через прокси аккаунта не может достучаться до своего сервера. Аккаунт не вышел: смените прокси, и чаты вернутся без QR-кода.</p></div>
      <div class="af-card pd-card">
        <div class="pd-row">${avaHtml(a, 36)}<span class="pd-name">${esc(a.name)}</span></div>
        <div class="pd-kv"><span>Прокси</span><b>${esc(maskProxy(a.proxy))}</b></div>
        <div class="pd-kv"><span>Что не так</span><b class="pd-why">${esc(a.proxy_dead || '')}</b></div>
      </div>
      <button class="btn primary big wide" id="f-ok">Сменить прокси</button>
      <button class="btn ghost wide" id="f-cancel">Позже</button></div>`;
    $('#f-ok').onclick = () => openOverlay('edit', a);
  } else if (kind === 'notice') {
    body.innerHTML = `<div class="acc-form"><div class="af-hero"><span class="af-ava set-ava">${icon(BOLT_PATH)}</span><h1>${esc(a.title)}</h1><p>${esc(a.text)}</p></div>
      <button class="btn primary big wide" id="f-cancel">Понятно</button></div>`;
  }
  const cancel = $('#f-cancel');
  if (cancel) cancel.onclick = () => closeOverlay();
}

// a reminder comes due: its bell turns red without waiting for the next state push. One timer, set for the next
// reminder (app.js apply sets it again after every push)
let remindTimer = 0;
function remindSchedule() {
  clearTimeout(remindTimer);
  const now = Date.now();
  const next = Math.min(...Object.values(state.reminders || {}).filter((at) => at > now));
  if (!isFinite(next)) return;
  remindTimer = setTimeout(() => { renderFeedButton(); if (panelOpen) renderFeed(true); remindSchedule(); }, Math.min(next - now + 250, 6 * 3600e3));
}
remindSchedule();
