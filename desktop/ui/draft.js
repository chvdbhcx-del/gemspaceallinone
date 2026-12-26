// «Черновик»: notes and ready texts shared by all accounts, in a window above all programs (draft.rs).
const { invoke } = window.__TAURI__.core;
const { listen } = window.__TAURI__.event;
const $ = (id) => document.getElementById(id);

// Lucide icons (ISC licence, lucide.dev), like those in draft.html
const ICONS = {
  copy: '<rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
  done: '<path d="M20 6 9 17l-5-5"/>',
  insert: '<path d="M12 3H4a2 2 0 0 0-2 2v16.286a.71.71 0 0 0 1.212.502l2.202-2.202A2 2 0 0 1 6.828 19H20a2 2 0 0 0 2-2v-4"/><path d="M16 3h6v6"/><path d="m16 9 6-6"/>',
  edit: '<path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z"/><path d="m15 5 4 4"/>',
  del: '<path d="M10 11v6"/><path d="M14 11v6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M3 6h18"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>',
  user: '<path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>',
  pick: '<circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/>',
  next: '<path d="m9 18 6-6-6-6"/>',
  close: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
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
let picked = null;     // the ids of the selected notes while notes are being selected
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
  if (picked) pick(null);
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
  const items = [menuItem('copy', copyTitle(n), () => copy(n)), menuItem('insert', 'Вставить в открытый чат', () => insert([n]))];
  if (!n.files) items.push(menuItem('edit', 'Изменить', () => edit(n)));
  const whose = menuItem('user', 'Аккаунт', () => accountMenu([n], x, y, () => noteMenu(n, x, y)));
  const now = make('small', '', n.from ? n.from.name : t('не выбран'));
  whose.append(now);
  whose.insertAdjacentHTML('beforeend', icon('next'));
  items.push(whose, menuItem('pick', 'Выбрать', () => pick([n.id])), menuItem('del', 'Удалить', () => remove([n])));
  openMenu(items, x, y);
}
// whose these notes are: any account of Hivo Space, or none; `up` goes back to the menu it was opened from
async function accountMenu(ns, x, y, up) {
  await loadAccounts();
  if (!ns.every((n) => doc.notes.includes(n))) return;
  const back = make('button', 'back');
  back.type = 'button';
  back.innerHTML = icon(up ? 'back' : 'close');
  back.append(make('span', '', t(up ? 'Аккаунт записи' : 'Аккаунт для выбранных')));
  back.onclick = up || (() => closeMenu());
  const list = make('div', 'accs');
  const row = (a) => {
    const on = ns.every((n) => (n.from ? n.from.acc : '') === (a ? a.acc : ''));
    const b = make('button', 'acc');
    b.type = 'button';
    b.setAttribute('role', 'menuitemradio');
    b.setAttribute('aria-checked', on);
    if (a) b.append(face(a)); else b.insertAdjacentHTML('beforeend', `<i class="none">${icon('user')}</i>`);
    b.append(make('span', '', a ? a.name : t('Без аккаунта')));
    if (on) b.insertAdjacentHTML('beforeend', icon('done'));
    b.onclick = () => { closeMenu(true); if (!on) setAccount(ns, a); else pick(null); };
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
function setAccount(ns, a) {
  const before = ns.map((n) => n.from);
  // the chat was one of the account before
  for (const n of ns) if (!a || !n.from || n.from.acc !== a.acc) n.from = a ? { acc: a.acc, name: a.name, color: a.color, chat: '' } : undefined;
  save();
  pick(null);
  toast(!a ? 'Аккаунт убран' : ns.length > 1 ? 'Аккаунт выбранных записей изменён' : 'Аккаунт записи изменён', 'Вернуть', () => {
    ns.forEach((n, i) => { n.from = before[i]; });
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
const copyTitle = (n) => (!n.files ? 'Копировать' : n.files.length > 1 ? 'Копировать файлы' : 'Копировать файл');
async function copy(n, b) {
  try {
    await writing;
    if (n.files) await invoke('draft_copy_file', { note: n.id }); else await copyText(n.text);
  } catch (e) { return fail(e.message || e); }
  if (b) {
    b.innerHTML = icon('done');
    b.classList.add('ok');
    setTimeout(() => { b.innerHTML = icon('copy'); b.classList.remove('ok'); }, 1200);
  }
  toast(!n.files ? 'Скопировано' : n.files.length > 1 ? 'Файлы скопированы, вставьте их в чат: Ctrl+V' : 'Файл скопирован, вставьте его в чат: Ctrl+V');
}
// all of them at once: the texts one under another, the files as one pack
let inserting = false;
async function insert(ns, b) {
  if (inserting) return;
  inserting = true;
  if (b) b.disabled = true;
  try {
    await writing;
    await invoke('draft_insert', { text: ns.map((n) => n.text).filter(Boolean).join('\n\n'), notes: ns.filter((n) => n.files).map((n) => n.id) });
    if (picked) pick(null);
  } catch (e) { fail(String(e).replace(/^E_\w+: /, '')); }
  if (b) b.disabled = false;
  inserting = false;
}
function remove(ns) {
  if (ns.includes(editing)) stopEdit();
  doc.notes = doc.notes.filter((x) => !ns.includes(x));
  save();
  picked = null;
  draw();
  toast(ns.length > 1 ? 'Заметки удалены' : 'Заметка удалена', 'Вернуть', () => {
    if (!doc.topics.some((t) => t.id === ns[0].topic)) return;
    doc.notes.push(...ns);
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

// ---------- several notes at once ----------
const here = () => doc.notes.filter((n) => n.topic === topic);
const chosen = () => here().filter((n) => picked.has(n.id));
// starts selecting with these ids; null ends it
function pick(ids) {
  if (ids) stopEdit();
  picked = ids && new Set(ids);
  drawNotes();
  if (!ids) return field.focus();
  // the rows of buttons are taller than the field: the note they came for stays above them
  footRoom();
  const first = notes.querySelector('.note.on');
  if (first) first.scrollIntoView({ block: 'nearest' });
}
function pickOne(n) {
  if (!picked.delete(n.id)) picked.add(n.id);
  drawPicked();
}
// only the marks: the notes stay as they are, and so does the keyboard's place in them
function drawPicked() {
  $('picked').hidden = !picked;
  $('form').hidden = !!picked;
  notes.classList.toggle('picking', !!picked);
  if (!picked) return;
  for (const c of notes.querySelectorAll('.note')) {
    c.classList.toggle('on', picked.has(c.dataset.id));
    c.querySelector('.check').setAttribute('aria-checked', picked.has(c.dataset.id));
  }
  const n = chosen().length;
  $('count').textContent = `${t('Выбрано')}: ${n}`;
  $('pickAll').hidden = n === here().length;
  for (const b of $('picked').querySelectorAll('.acts button')) b.disabled = !n;
}
$('pickAcc').insertAdjacentHTML('afterbegin', icon('user'));
$('pickInsert').insertAdjacentHTML('afterbegin', icon('insert'));
$('pickDel').innerHTML = icon('del');
$('pickAll').onclick = () => { here().forEach((n) => picked.add(n.id)); drawPicked(); };
$('pickOff').onclick = () => pick(null);
$('pickAcc').onclick = () => { const at = $('pickAcc').getBoundingClientRect(); accountMenu(chosen(), at.left, at.top); };
$('pickInsert').onclick = () => insert(chosen(), $('pickInsert'));
$('pickDel').onclick = () => remove(chosen());

// ---------- files ----------
const isPicture = (f) => /^image\/(jpeg|png|gif|webp|bmp)$/.test(f.mime);
const thumbs = new Map(); // file id -> its small copy, a data URL; '' = cannot be shown
let thumbing = Promise.resolve(); // one at a time: a photo of 30 MB is large once opened
function thumb(f, el) {
  const show = (src) => { if (src) { el.textContent = ''; el.style.background = `center / cover url("${src}")`; } };
  if (thumbs.has(f.id)) return show(thumbs.get(f.id));
  thumbing = thumbing.then(async () => {
    if (!thumbs.has(f.id) && el.isConnected) {
      let src = '';
      try {
        await writing;
        const im = await createImageBitmap(new Blob([await invoke('draft_file', { id: f.id })], { type: f.mime }));
        const c = make('canvas'), side = Math.min(im.width, im.height);
        c.width = c.height = 144;
        const g = c.getContext('2d');
        g.imageSmoothingQuality = 'high';
        g.drawImage(im, (im.width - side) / 2, (im.height - side) / 2, side, side, 0, 0, 144, 144);
        im.close();
        src = c.toDataURL('image/webp', 0.85);
      } catch (e) { /* the badge with its extension stays */ }
      thumbs.set(f.id, src);
    }
    show(thumbs.get(f.id));
  });
}
const seen = new IntersectionObserver((all) => {
  for (const { isIntersecting, target } of all) if (isIntersecting) { seen.unobserve(target); thumb(target.file, target); }
}, { root: notes, rootMargin: '200px' });
function badge(f) {
  const b = make('span', isPicture(f) ? 'pic' : '', (f.name.split('.').pop() || '').slice(0, 4).toUpperCase());
  if (isPicture(f)) { b.file = f; b.title = f.name; seen.observe(b); }
  return b;
}
function fileRow(f) {
  const row = make('div', 'file'), about = make('div');
  about.append(make('b', '', f.name), make('small', '', size(f.size)));
  row.append(badge(f), about);
  return row;
}
// several photos are a row of small pictures, any other file has its name
function drawFiles(files) {
  const pics = files.filter(isPicture);
  if (pics.length < 2) return files.map(fileRow);
  const box = make('div', 'pics');
  box.append(...pics.map(badge));
  return [box, make('small', 'sum', `${pics.length} ${t('фото')} · ${size(pics.reduce((s, f) => s + f.size, 0))}`), ...files.filter((f) => !isPicture(f)).map(fileRow)];
}
// files added together are one note, a pack; a very large pack is several
const PACK = 30;
function addFiles(to, files) {
  for (let i = 0; i < files.length; i += PACK) doc.notes.push({ id: newId(), topic: to, text: '', at: Date.now(), files: files.slice(i, i + PACK) });
  save();
  draw(true);
}
// Ctrl+V, and «Вставить» of the field's menu: pictures and files; a text goes into the field as usual
const b64 = (s) => btoa(String.fromCharCode(...new TextEncoder().encode(s)));
document.addEventListener('paste', async (e) => {
  const files = [...e.clipboardData.files];
  if (!files.length || e.clipboardData.getData('text/plain').trim()) return;
  e.preventDefault();
  const to = topic, out = [];
  for (const f of files) {
    // a copied picture has no name of its own
    const d = new Date(), two = (n) => String(n).padStart(2, '0');
    const name = f.name && f.name !== 'image.png' ? f.name : `${t('Фото')} ${two(d.getDate())}.${two(d.getMonth() + 1)} ${two(d.getHours())}-${two(d.getMinutes())}-${two(d.getSeconds())}.png`;
    try {
      if (f.size > 30 * 1048576) throw `Файл «${name}» больше 30 МБ`;
      out.push(await invoke('draft_put', new Uint8Array(await f.arrayBuffer()), { headers: { name: b64(name) } }));
    } catch (err) { fail(typeof err === 'string' ? err : `Не удалось прочитать «${name}»: ${err.message || err}`); }
  }
  if (out.length && doc.topics.some((x) => x.id === to)) addFiles(to, out);
});

function drawNotes(bottom) {
  const list = here();
  if (picked) {
    picked = new Set(list.filter((n) => picked.has(n.id)).map((n) => n.id));
    if (!list.length) picked = null;
  }
  const at = notes.scrollTop;
  // a list at its end stays there when a note grows (an account's line)
  bottom = bottom || (at > 0 && notes.scrollHeight - at - notes.clientHeight < 4);
  notes.replaceChildren();
  if (!list.length) {
    const empty = make('div', 'hv-empty');
    empty.append(make('b', '', t('Здесь пока пусто')), make('span', '', t('Напишите заметку или готовый текст. Его можно скопировать или вставить в открытый чат одним нажатием.')));
    notes.append(empty);
    drawPicked();
    return;
  }
  for (const n of list) {
    const card = make('article', 'note' + (n === editing ? ' editing' : ''));
    card.dataset.id = n.id;
    if (n.files) card.append(...drawFiles(n.files));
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
    foot.append(small('copy', copyTitle(n), (b) => copy(n, b)));
    foot.append(small('insert', 'Вставить в открытый чат', (b) => insert([n], b)));
    if (!n.files) foot.append(small('edit', 'Изменить', () => edit(n)));
    foot.append(small('del', 'Удалить', () => remove([n])));
    card.append(foot);
    if (picked) {
      const check = make('button', 'check');
      check.type = 'button';
      check.innerHTML = icon('done');
      check.setAttribute('role', 'checkbox');
      check.setAttribute('aria-label', t('Выбрать'));
      card.append(check);
    }
    // while selecting, a click anywhere on a note marks it; Ctrl+click begins
    card.onclick = (e) => {
      if (picked) pickOne(n); else if (e.ctrlKey && !e.target.closest('button')) pick([n.id]);
    };
    card.oncontextmenu = (e) => {
      if (picked) return e.preventDefault();
      if (String(getSelection()) && getSelection().containsNode(e.target, true)) return; // a selected part: the usual menu copies it
      e.preventDefault();
      noteMenu(n, e.clientX, e.clientY);
    };
    notes.append(card);
  }
  drawPicked();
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
    if (files.length) addFiles(to, files);
  } catch (e) { fail(e); }
};

// ---------- the window ----------
$('head').addEventListener('mousedown', (e) => {
  if (e.button === 0 && !e.target.closest('button, input')) { e.preventDefault(); invoke('draft_drag').catch(console.error); }
});
// the notes end above the capsules at the bottom, which grow with the text
function footRoom() { document.documentElement.style.setProperty('--foot', $('foot').offsetHeight + 'px'); }
new ResizeObserver(() => {
  const list = $('notes'), last = list.scrollHeight - list.scrollTop - list.clientHeight < 4;
  footRoom();
  if (last) list.scrollTop = list.scrollHeight;
}).observe($('foot'));
// the edges and corners resize the window, which has no frame of its own
for (const side of ['North', 'South', 'West', 'East', 'NorthWest', 'NorthEast', 'SouthWest', 'SouthEast']) {
  const edge = make('div', 'edge ' + side.replace(/(?!^)([A-Z])/, ' $1'));
  edge.addEventListener('mousedown', (e) => {
    if (e.button === 0) { e.preventDefault(); invoke('draft_drag', { side }).catch(console.error); }
  });
  document.body.append(edge);
}
$('close').onclick = () => invoke('draft_hide');
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || e.defaultPrevented) return;
  if (closeMenu(true)) return;
  if (picked) return pick(null);
  if (editing) { stopEdit(); field.focus(); } else invoke('draft_hide');
});
document.addEventListener('contextmenu', (e) => { if (!e.target.closest('textarea, input, p')) e.preventDefault(); });
window.addEventListener('focus', () => { if (!naming && !picked) field.focus(); });

async function loadAccounts() { try { accounts = await invoke('draft_accounts') || []; } catch (e) { /* the letters stay */ } }
async function load() {
  await loadAccounts();
  doc = await invoke('draft_get');
  closeMenu(); // it is of a note that was
  editing = picked = null;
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
