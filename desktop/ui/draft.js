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
  plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
};
const icon = (n) => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[n]}</svg>`;
const make = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
const newId = () => crypto.randomUUID();

let doc = { topics: [], notes: [] };
let topic = null;      // the open topic
let editing = null;    // the note whose text is in the field
let naming = null;     // the topic being named: its id, or 'new'
const kept = {};       // topic -> the text not saved yet
const field = $('text'), notes = $('notes');

// ---------- messages ----------
let toastTimer = 0;
function toast(text, action, run) {
  const [span, btn] = $('toast').children;
  span.textContent = text;
  btn.hidden = !action;
  btn.textContent = action || '';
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

function nameField(t) {
  const input = make('input');
  input.maxLength = 40;
  input.value = t ? t.name : '';
  input.placeholder = 'Название темы';
  input.setAttribute('aria-label', 'Название темы');
  let over = false;
  const end = (keep) => {
    if (over) return;
    over = true;
    naming = null;
    const name = input.value.trim();
    if (keep && name && t) { t.name = name; save(); }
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

function removeTopic(t) {
  const before = JSON.stringify(doc);
  doc.topics = doc.topics.filter((x) => x !== t);
  doc.notes = doc.notes.filter((n) => n.topic !== t.id);
  save();
  if (topic === t.id) openTopic(doc.topics[0].id); else draw();
  toast(`Тема «${t.name}» удалена`, 'Вернуть', () => {
    const old = JSON.parse(before);
    doc.topics = old.topics.filter((x) => x.id === t.id || doc.topics.some((y) => y.id === x.id)).concat(doc.topics.filter((x) => !old.topics.some((y) => y.id === x.id)));
    doc.notes = doc.notes.concat(old.notes.filter((n) => n.topic === t.id));
    save();
    openTopic(t.id);
  });
}

// the right-click menu of a topic
function closeMenu(focus) {
  const m = $('menu');
  if (!m) return false;
  m.remove();
  if (focus) field.focus();
  return true;
}
function topicMenu(t, tab) {
  closeMenu();
  const m = make('div');
  m.id = 'menu';
  m.setAttribute('role', 'menu');
  const item = (ic, text, run) => {
    const b = make('button', ic);
    b.type = 'button';
    b.setAttribute('role', 'menuitem');
    b.innerHTML = icon(ic);
    b.append(text);
    b.onclick = () => { closeMenu(); run(); };
    m.append(b);
  };
  item('edit', 'Переименовать', () => rename(t));
  if (doc.topics.length > 1) item('del', 'Удалить тему', () => removeTopic(t));
  m.addEventListener('keydown', (e) => {
    const all = [...m.children], i = all.indexOf(document.activeElement);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); all[(i + (e.key === 'ArrowDown' ? 1 : all.length - 1)) % all.length].focus(); }
  });
  document.body.append(m);
  const at = tab.getBoundingClientRect();
  m.style.left = Math.max(8, Math.min(at.left, innerWidth - m.offsetWidth - 8)) + 'px';
  m.style.top = at.bottom + 6 + 'px';
  m.firstChild.focus({ focusVisible: false });
}
document.addEventListener('mousedown', (e) => { if (!e.target.closest('#menu')) closeMenu(); });
window.addEventListener('blur', () => closeMenu());

function drawTabs() {
  const bar = $('tabs');
  bar.replaceChildren();
  for (const t of doc.topics) {
    if (naming === t.id) { bar.append(nameField(t)); continue; }
    const on = t.id === topic;
    const tab = make('button', 'tab' + (on ? ' on' : ''), t.name);
    tab.type = 'button';
    tab.setAttribute('aria-pressed', on);
    tab.title = 'Правая кнопка: переименовать или удалить';
    tab.onclick = () => { if (t.id !== topic) openTopic(t.id); field.focus(); };
    tab.ondblclick = () => rename(t);
    tab.oncontextmenu = (e) => { e.preventDefault(); topicMenu(t, tab); };
    bar.append(tab);
  }
  if (naming === 'new') bar.append(nameField(null));
  else if (doc.topics.length < 50) {
    const add = make('button', 'tab add');
    add.innerHTML = icon('plus');
    add.type = 'button';
    add.title = 'Новая тема';
    add.setAttribute('aria-label', 'Новая тема');
    add.onclick = () => rename(null);
    bar.append(add);
  }
}
function rename(t) {
  naming = t ? t.id : 'new';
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
  b.title = title;
  b.setAttribute('aria-label', title);
  b.onclick = () => run(b);
  return b;
}

async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return; } catch (e) { /* the old way below */ }
  const t = make('textarea');
  t.value = text;
  document.body.append(t);
  t.select();
  const ok = document.execCommand('copy');
  t.remove();
  if (!ok) throw new Error('Не удалось скопировать');
}
async function copy(n, b) {
  try {
    if (n.file) await invoke('draft_copy_file', { note: n.id }); else await copyText(n.text);
  } catch (e) { return fail(e.message || e); }
  b.innerHTML = icon('done');
  b.classList.add('ok');
  setTimeout(() => { b.innerHTML = icon('copy'); b.classList.remove('ok'); }, 1200);
  toast(n.file ? 'Файл скопирован, вставьте его в чат: Ctrl+V' : 'Скопировано');
}
async function insert(n, b) {
  b.disabled = true;
  try { await invoke('draft_insert', { text: n.text }); } catch (e) { fail(String(e).replace(/^E_\w+: /, '')); }
  b.disabled = false;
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
const size = (b) => (b < 1048576 ? `${Math.max(1, Math.round(b / 1024))} КБ` : `${(b / 1048576).toFixed(1).replace('.', ',')} МБ`);
function when(at) {
  const d = new Date(at), today = new Date().toDateString() === d.toDateString();
  return today ? d.toLocaleTimeString('ru', { hour: '2-digit', minute: '2-digit' }) : d.toLocaleDateString('ru', { day: 'numeric', month: 'short' });
}

function drawNotes(bottom) {
  const list = doc.notes.filter((n) => n.topic === topic);
  const at = notes.scrollTop;
  notes.replaceChildren();
  if (!list.length) {
    const empty = make('div', 'hv-empty');
    empty.append(make('b', '', 'Здесь пока пусто'), make('span', '', 'Напишите заметку или готовый текст. Его можно скопировать или вставить в открытый чат одним нажатием.'));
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
    const foot = make('footer');
    foot.append(small('copy', n.file ? 'Копировать файл' : 'Копировать', (b) => copy(n, b)));
    if (n.text) foot.append(small('insert', 'Вставить в открытый чат', (b) => insert(n, b)));
    if (!n.file) foot.append(small('edit', 'Изменить', () => edit(n)));
    foot.append(small('del', 'Удалить', () => remove(n)), make('time', '', when(n.at)));
    card.append(foot);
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
  if (e.button === 0 && !e.target.closest('button')) { e.preventDefault(); getCurrentWindow().startDragging(); }
});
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

async function load() {
  doc = await invoke('draft_get');
  editing = null;
  $('editing').hidden = true;
  let last = topic;
  if (!last) try { last = localStorage.getItem('draft-topic'); } catch (e) {}
  topic = doc.topics.some((t) => t.id === last) ? last : doc.topics[0].id;
  draw(true);
  field.focus();
}
listen('draft', () => load().catch(fail)); // a backup was restored
load().catch(fail);
