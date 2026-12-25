// «Черновик»: notes and ready texts shared by all accounts, in a window above all programs (draft.rs).
const { invoke } = window.__TAURI__.core;
const { listen } = window.__TAURI__.event;
const { getCurrentWindow } = window.__TAURI__.window;
const $ = (id) => document.getElementById(id);

// Lucide icons (ISC licence, lucide.dev), like those in draft.html
const ICONS = {
  copy: '<rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
  done: '<path d="M20 6 9 17l-5-5"/>',
  insert: '<path d="M12 3H4a2 2 0 0 0-2 2v16.286a.71.71 0 0 0 1.212.502l2.202-2.202A2 2 0 0 1 6.828 19H20a2 2 0 0 0 2-2v-4"/><path d="M16 3h6v6"/><path d="m16 9 6-6"/>',
  edit: '<path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z"/><path d="m15 5 4 4"/>',
  del: '<path d="M10 11v6"/><path d="M14 11v6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M3 6h18"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>',
  user: '<path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>',
  next: '<path d="m9 18 6-6-6-6"/>',
  back: '<path d="m15 18-6-6 6-6"/>',
  plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
};
const icon = (n) => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[n]}</svg>`;
const make = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
// a topic the app itself made keeps its Russian name in the file until the user renames it
const topicName = (tp) => (['texts', 'other', 'chats'].includes(tp.id) ? t(tp.name) : tp.name);
const newId = () => crypto.randomUUID();

let doc = { topics: [], notes: [] };
let accounts = [];     // of Hivo Space, in its order: { acc, name, color, avatar }
let topic = null;      // the open topic
let editing = null;    // the note whose text is in the field
let naming = null;     // the topic being named: its id, or 'new'
const kept = {};       // topic -> the text not saved yet
const field = $('text'), notes = $('notes');

// ---------- messages ----------
let toastTimer = 0;
function toast(text, action, run) {
  const [span, btn] = $('toast').children;
  span.textContent = t(text);
  btn.hidden = !action;
  btn.textContent = action ? t(action) : '';
  btn.onclick = () => { $('toast').hidden = true; run(); };
  $('toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').hidden = true; }, action ? 6000 : 3000);
}
const fail = (e) => toast(String(e));

// one write at a time, in order
let writing = Promise.resolve();
function save() {
  const copy = JSON.parse(JSON.stringify(doc));
  writing = writing.then(() => invoke('draft_save', { doc: copy })).catch(fail);
}

// ---------- topics ----------
function openTopic(id) {
  if (topic) kept[topic] = editing ? '' : field.value;
  stopEdit();
  topic = id;
  try { localStorage.setItem('draft-topic', id); } catch (e) {}
  field.value = kept[id] || '';
  grow();
  draw(true);
}

function nameField(old) {
  const input = make('input');
  input.maxLength = 40;
  input.value = old ? topicName(old) : '';
  input.placeholder = t('Название темы');
  input.setAttribute('aria-label', t('Название темы'));
  let over = false;
  const end = (keep) => {
    if (over) return;
    over = true;
    naming = null;
    const name = input.value.trim();
    if (keep && name && old) { if (name !== topicName(old)) { old.name = name; save(); } }
    else if (keep && name) {
      const made = { id: newId(), name };
      doc.topics.push(made);
      save();
      return openTopic(made.id);
    }
    draw();
  };
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); end(true); field.focus(); }
    if (e.key === 'Escape') { e.stopPropagation(); end(false); field.focus(); }
  });
  input.addEventListener('blur', () => end(true));
  return input;
}

function removeTopic(tp) {
  const before = JSON.stringify(doc);
  doc.topics = doc.topics.filter((x) => x !== tp);
  doc.notes = doc.notes.filter((n) => n.topic !== tp.id);
  save();
  if (topic === tp.id) openTopic(doc.topics[0].id); else draw();
  toast('Тема удалена', 'Вернуть', () => {
    const old = JSON.parse(before);
    doc.topics = old.topics.filter((x) => x.id === tp.id || doc.topics.some((y) => y.id === x.id)).concat(doc.topics.filter((x) => !old.topics.some((y) => y.id === x.id)));
    doc.notes = doc.notes.concat(old.notes.filter((n) => n.topic === tp.id));
    save();
    openTopic(tp.id);
  });
}

// the right-click menu of a topic or a note
function closeMenu(focus) {
  const m = $('menu');
  if (!m) return false;
  m.remove();
  if (focus) field.focus();
  return true;
}
function menuItem(ic, text, run) {
  const b = make('button', ic);
  b.type = 'button';
  b.setAttribute('role', 'menuitem');
  b.innerHTML = icon(ic);
  b.append(make('span', '', t(text)));
  b.onclick = () => { closeMenu(); run(); };
  return b;
}
// at x, y of the window, moved so that all of it is inside
function openMenu(items, x, y) {
  closeMenu();
  const m = make('div');
  m.id = 'menu';
  m.setAttribute('role', 'menu');
  m.append(...items);
  m.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const all = [...m.querySelectorAll('button, input')].filter((b) => !b.hidden), i = all.indexOf(document.activeElement);
    all[(i + (e.key === 'ArrowDown' ? 1 : all.length - 1)) % all.length].focus();
  });
  document.body.append(m);
  m.style.left = Math.max(16, Math.min(x, innerWidth - m.offsetWidth - 16)) + 'px';
  m.style.top = Math.max(16, Math.min(y, innerHeight - m.offsetHeight - 16)) + 'px';
  (m.querySelector('input') || m.querySelector('button')).focus({ focusVisible: false });
}
function topicMenu(tp, tab) {
  const items = [menuItem('edit', 'Переименовать', () => rename(tp))];
  if (doc.topics.length > 1) items.push(menuItem('del', 'Удалить тему', () => removeTopic(tp)));
  const at = tab.getBoundingClientRect();
  openMenu(items, at.left, at.bottom + 6);
}
function noteMenu(n, x, y) {
  const items = [menuItem('copy', n.file ? 'Копировать файл' : 'Копировать', () => copy(n))];
  if (n.text) items.push(menuItem('insert', 'Вставить в открытый чат', () => insert(n)));
  if (!n.file) items.push(menuItem('edit', 'Изменить', () => edit(n)));
  const whose = menuItem('user', 'Аккаунт', () => accountMenu(n, x, y));
  const now = make('small', '', n.from ? n.from.name : t('не выбран'));
  whose.append(now);
  whose.insertAdjacentHTML('beforeend', icon('next'));
  items.push(whose, menuItem('del', 'Удалить', () => remove(n)));
  openMenu(items, x, y);
}
// whose note it is: any account of Hivo Space, or none
async function accountMenu(n, x, y) {
  await loadAccounts();
  if (!doc.notes.includes(n)) return;
  const back = make('button', 'back');
  back.type = 'button';
  back.innerHTML = icon('back');
  back.append(make('span', '', t('Аккаунт записи')));
  back.onclick = () => noteMenu(n, x, y);
  const list = make('div', 'accs');
  const row = (a) => {
    const on = (n.from ? n.from.acc : '') === (a ? a.acc : '');
    const b = make('button', 'acc');
    b.type = 'button';
    b.setAttribute('role', 'menuitemradio');
    b.setAttribute('aria-checked', on);
    if (a) b.append(face(a)); else b.insertAdjacentHTML('beforeend', `<i class="none">${icon('user')}</i>`);
    b.append(make('span', '', a ? a.name : t('Без аккаунта')));
    if (on) b.insertAdjacentHTML('beforeend', icon('done'));
    b.onclick = () => { closeMenu(true); if (!on) setAccount(n, a); };
    list.append(b);
  };
  row(null);
  accounts.forEach(row);
  const items = [back, list];
  if (accounts.length > 6) {
    const find = make('input');
    find.placeholder = t('Найти аккаунт');
    find.setAttribute('aria-label', t('Найти аккаунт'));
    find.oninput = () => {
      const q = find.value.trim().toLowerCase();
      for (const b of list.children) b.hidden = !b.textContent.toLowerCase().includes(q);
    };
    find.onkeydown = (e) => {
      if (e.key !== 'Enter' || e.isComposing) return;
      e.preventDefault();
      const first = find.value.trim() && [...list.children].find((b) => !b.hidden);
      if (first) first.click();
    };
    items.splice(1, 0, find);
  }
  openMenu(items, x, y);
  const on = list.querySelector('[aria-checked=true]');
  if (on) on.scrollIntoView({ block: 'nearest' });
}
function setAccount(n, a) {
  const before = n.from;
  // the chat was one of the account before
  n.from = a ? { acc: a.acc, name: a.name, color: a.color, chat: '' } : undefined;
  save();
  drawNotes();
  toast(a ? 'Аккаунт записи изменён' : 'Аккаунт убран', 'Вернуть', () => {
    if (!doc.notes.includes(n)) return;
    n.from = before;
    save();
    drawNotes();
  });
}
document.addEventListener('mousedown', (e) => { if (!e.target.closest('#menu')) closeMenu(); });
window.addEventListener('blur', () => closeMenu());

function drawTabs() {
  const bar = $('tabs');
  bar.replaceChildren();
  for (const tp of doc.topics) {
    if (naming === tp.id) { bar.append(nameField(tp)); continue; }
    const on = tp.id === topic;
    const tab = make('button', 'tab' + (on ? ' on' : ''), topicName(tp));
    tab.type = 'button';
    tab.setAttribute('aria-pressed', on);
    tab.title = t('Правая кнопка: переименовать или удалить');
    tab.onclick = () => { if (tp.id !== topic) openTopic(tp.id); field.focus(); };
    tab.ondblclick = () => rename(tp);
    tab.oncontextmenu = (e) => { e.preventDefault(); topicMenu(tp, tab); };
    bar.append(tab);
  }
  if (naming === 'new') bar.append(nameField(null));
  else if (doc.topics.length < 50) {
    const add = make('button', 'tab add');
    add.innerHTML = icon('plus');
    add.type = 'button';
    add.title = t('Новая тема');
    add.setAttribute('aria-label', t('Новая тема'));
    add.onclick = () => rename(null);
    bar.append(add);
  }
}
function rename(tp) {
  naming = tp ? tp.id : 'new';
  drawTabs();
  const input = $('tabs').querySelector('input');
  input.focus();
  input.select();
  input.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}
$('tabs').addEventListener('wheel', (e) => { if (!e.deltaX) { $('tabs').scrollLeft += e.deltaY; e.preventDefault(); } }, { passive: false });

// ---------- notes ----------
function small(ic, title, run) {
  const b = make('button', 'mini ' + ic);
  b.type = 'button';
  b.innerHTML = icon(ic);
  b.title = t(title);
  b.setAttribute('aria-label', t(title));
  b.onclick = () => run(b);
  return b;
}

async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return; } catch (e) { /* the old way below */ }
  const area = make('textarea');
  area.value = text;
  document.body.append(area);
  area.select();
  const ok = document.execCommand('copy');
  area.remove();
  if (!ok) throw new Error('Не удалось скопировать');
}
async function copy(n, b) {
  try {
    if (n.file) await invoke('draft_copy_file', { note: n.id }); else await copyText(n.text);
  } catch (e) { return fail(e.message || e); }
  if (b) {
    b.innerHTML = icon('done');
    b.classList.add('ok');
    setTimeout(() => { b.innerHTML = icon('copy'); b.classList.remove('ok'); }, 1200);
  }
  toast(n.file ? 'Файл скопирован, вставьте его в чат: Ctrl+V' : 'Скопировано');
}
async function insert(n, b) {
  if (b) b.disabled = true;
  try { await invoke('draft_insert', { text: n.text }); } catch (e) { fail(String(e).replace(/^E_\w+: /, '')); }
  if (b) b.disabled = false;
}
function remove(n) {
  if (editing === n) stopEdit();
  doc.notes = doc.notes.filter((x) => x !== n);
  save();
  draw();
  toast('Заметка удалена', 'Вернуть', () => {
    if (!doc.topics.some((t) => t.id === n.topic)) return;
    doc.notes.push(n);
    doc.notes.sort((a, b) => a.at - b.at);
    save();
    draw();
  });
}
const size = (b) => (b < 1048576 ? `${Math.max(1, Math.round(b / 1024))} ${t('КБ')}` : `${(b / 1048576).toFixed(1).replace('.', DRAFT_LANG === 'ru' ? ',' : '.')} ${t('МБ')}`);
function when(at) {
  const d = new Date(at), today = new Date().toDateString() === d.toDateString();
  return today ? d.toLocaleTimeString(DRAFT_LANG, { hour: '2-digit', minute: '2-digit' }) : d.toLocaleDateString(DRAFT_LANG, { day: 'numeric', month: 'short' });
}

// the picture of an account, or the first letter of its name on its colour
function face(from) {
  const a = accounts.find((x) => x.acc === from.acc), pic = a && a.avatar;
  const i = make('i', '', pic ? '' : [...from.name][0].toUpperCase());
  i.style.background = pic ? `center / cover url("${pic}")` : from.color;
  return i;
}

function drawNotes(bottom) {
  const list = doc.notes.filter((n) => n.topic === topic);
  const at = notes.scrollTop;
  notes.replaceChildren();
  if (!list.length) {
    const empty = make('div', 'hv-empty');
    empty.append(make('b', '', t('Здесь пока пусто')), make('span', '', t('Напишите заметку или готовый текст. Его можно скопировать или вставить в открытый чат одним нажатием.')));
    notes.append(empty);
    return;
  }
  for (const n of list) {
    const card = make('article', 'note' + (n === editing ? ' editing' : ''));
    if (n.file) {
      const f = make('div', 'file');
      const about = make('div');
      about.append(make('b', '', n.file.name), make('small', '', size(n.file.size)));
      f.append(make('span', '', (n.file.name.split('.').pop() || '').slice(0, 4).toUpperCase()), about);
      card.append(f);
    }
    if (n.text) card.append(make('p', '', n.text));
    const time = make('time', '', when(n.at));
    if (n.from) {
      const who = make('div', 'who');
      who.append(face(n.from), make('b', '', n.from.name));
      if (n.from.chat) who.append(make('span', '', n.from.chat));
      who.title = n.from.chat ? `${t('Сохранено с аккаунта')} «${n.from.name}», ${t('чат')} «${n.from.chat}»` : `${t('Аккаунт')} «${n.from.name}»`;
      who.append(time);
      card.prepend(who);
    } else card.prepend(time);
    const foot = make('footer');
    foot.append(small('copy', n.file ? 'Копировать файл' : 'Копировать', (b) => copy(n, b)));
    if (n.text) foot.append(small('insert', 'Вставить в открытый чат', (b) => insert(n, b)));
    if (!n.file) foot.append(small('edit', 'Изменить', () => edit(n)));
    foot.append(small('del', 'Удалить', () => remove(n)));
    card.append(foot);
    card.oncontextmenu = (e) => {
      if (String(getSelection()) && getSelection().containsNode(e.target, true)) return; // a selected part: the usual menu copies it
      e.preventDefault();
      noteMenu(n, e.clientX, e.clientY);
    };
    notes.append(card);
  }
  notes.scrollTop = bottom ? notes.scrollHeight : at;
}
function draw(bottom) { drawTabs(); drawNotes(bottom); }

// ---------- the field ----------
function grow() {
  field.style.height = 'auto';
  field.style.height = Math.min(field.scrollHeight, 140) + 'px';
}
function edit(n) {
  if (!editing) kept[topic] = field.value;
  editing = n;
  $('editing').hidden = false;
  field.value = n.text;
  grow();
  drawNotes();
  field.focus();
}
function stopEdit() {
  if (!editing) return;
  editing = null;
  $('editing').hidden = true;
  field.value = kept[topic] || '';
  grow();
  drawNotes();
}
field.addEventListener('input', grow);
field.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('form').requestSubmit(); }
});
$('form').addEventListener('submit', (e) => {
  e.preventDefault();
  const text = field.value.trim();
  field.focus();
  if (!text) return;
  if (editing) {
    editing.text = text;
    save();
    return stopEdit();
  }
  doc.notes.push({ id: newId(), topic, text, at: Date.now() });
  field.value = kept[topic] = '';
  grow();
  save();
  draw(true);
});
$('editOff').onclick = () => { stopEdit(); field.focus(); };
$('attach').onclick = async () => {
  const to = topic; // another topic may be opened while the user picks
  try {
    const files = await invoke('draft_pick');
    if (!files.length) return;
    for (const file of files) doc.notes.push({ id: newId(), topic: to, text: '', at: Date.now(), file });
    save();
    draw(true);
  } catch (e) { fail(e); }
};

// ---------- the window ----------
$('head').addEventListener('mousedown', (e) => {
  if (e.button === 0 && !e.target.closest('button, input')) { e.preventDefault(); getCurrentWindow().startDragging(); }
});
// the notes end above the capsules at the bottom, which grow with the text
new ResizeObserver(() => {
  const list = $('notes'), last = list.scrollHeight - list.scrollTop - list.clientHeight < 4;
  document.documentElement.style.setProperty('--foot', $('foot').offsetHeight + 'px');
  if (last) list.scrollTop = list.scrollHeight;
}).observe($('foot'));
// the edges and corners resize the window, which has no frame of its own
for (const side of ['North', 'South', 'West', 'East', 'NorthWest', 'NorthEast', 'SouthWest', 'SouthEast']) {
  const edge = make('div', 'edge ' + side.replace(/(?!^)([A-Z])/, ' $1'));
  edge.addEventListener('mousedown', (e) => {
    if (e.button === 0) { e.preventDefault(); getCurrentWindow().startResizeDragging(side); }
  });
  document.body.append(edge);
}
$('close').onclick = () => invoke('draft_hide');
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || e.defaultPrevented) return;
  if (closeMenu(true)) return;
  if (editing) { stopEdit(); field.focus(); } else invoke('draft_hide');
});
document.addEventListener('contextmenu', (e) => { if (!e.target.closest('textarea, input, p')) e.preventDefault(); });
window.addEventListener('focus', () => { if (!naming) field.focus(); });

async function loadAccounts() { try { accounts = await invoke('draft_accounts') || []; } catch (e) { /* the letters stay */ } }
async function load() {
  await loadAccounts();
  doc = await invoke('draft_get');
  closeMenu(); // it is of a note that was
  editing = null;
  $('editing').hidden = true;
  let last = topic;
  if (!last) try { last = localStorage.getItem('draft-topic'); } catch (e) {}
  topic = doc.topics.some((t) => t.id === last) ? last : doc.topics[0].id;
  draw(true);
  field.focus();
}
// «В черновик» in a chat: only the new note comes, so nothing being written here is lost
listen('draft-add', async ({ payload: { topic: tp, note } }) => {
  if (note.from && !accounts.some((a) => a.acc === note.from.acc && a.avatar)) await loadAccounts();
  if (doc.notes.some((n) => n.id === note.id)) return;
  if (!doc.topics.some((x) => x.id === tp.id)) doc.topics.push(tp);
  doc.notes.push(note);
  if (!naming) drawTabs();
  if (note.topic === topic) drawNotes(true);
});
listen('draft', () => load().catch(fail)); // a backup was restored
load().catch(fail);
