// Hivo Space rail: broadcasts (рассылка). The user writes a text, picks chats of "Все чаты" (by label or one by
// one) and starts it; Hivo Space then sends the text to those chats one by one, with a random pause between
// two messages and a daily limit per account (Rust checks both the chat and the limit again, lib.rs
// broadcast_send). Each goes in the background: the screen, the open account and the keyboard stay as they are.
// «Из чатов»: the chats the accounts already have. «По номерам» (numbers.js): people found by phone number. The user can stop it at any moment. Uses app.js globals (state, invoke, openOverlay, setPanel...).
'use strict';

const MEGA_PATH = 'M18 11v2h4v-2h-4zm-2 6.61c.96.71 2.21 1.65 3.2 2.39.4-.53.8-1.07 1.2-1.6-.99-.74-2.24-1.68-3.2-2.4-.4.54-.8 1.08-1.2 1.61zM20.4 5.6c-.4-.53-.8-1.07-1.2-1.6-.99.74-2.24 1.68-3.2 2.4.4.53.8 1.07 1.2 1.6.96-.72 2.21-1.65 3.2-2.4zM4 9c-1.1 0-2 .9-2 2v2c0 1.1.9 2 2 2h1v4h2v-4h1l5 3V6L8 9H4zm11.5 3c0-1.33-.58-2.53-1.5-3.35v6.69c.92-.81 1.5-2.01 1.5-3.34z';
const WARN_PATH = 'M1 21h22L12 2zm12-3h-2v-2h2zm0-4h-2v-4h2z';
const DONE_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 16.17 4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z"/></svg>';
const CLOCK_PATH = 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm0 18a8 8 0 1 1 0-16 8 8 0 0 1 0 16zm.5-13H11v6l5.2 3.2.8-1.3-4.5-2.7z';

// ban safety, the same as Rust's store.rs (BC_HOUR_MAX, BC_BREAK_*) and the forward (shared/forward.js)
const BC_HOUR = 30, BC_EVERY = 10, BC_REST_MIN = 180, BC_REST_MAX = 360;
const bcClock = (ms) => new Date(Date.now() + ms).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });

// photos and files: the same limits as Rust's bcfiles.rs
const BC_FILES = 10, BC_FILE_MAX = 30 * 1024 * 1024, BC_FILES_ALL = 100 * 1024 * 1024;
const bcSize = (n) => (n < 1048576 ? Math.max(1, Math.round(n / 1024)) + ' КБ' : (n / 1048576).toFixed(1).replace('.', ',') + ' МБ');
const bcWord = (n, one, few, many) => { const a = n % 10, b = n % 100; return a === 1 && b !== 11 ? one : a >= 2 && a <= 4 && (b < 12 || b > 14) ? few : many; };

let bcDraft = { text: '', files: [], picked: new Set(), q: '', f: 'all' }; // what the form shows, kept while the rail lives
let bcSrc = 'chats'; // whom the form sends to: 'chats' or 'nums'
let bc = null; // the running or finished broadcast: { items, i, stop, done, nextAt, reason, open, visible }
let bcStarting = false; // between «Начать» and the run: a double click must not start two broadcasts at once

const bcKey = (account, name) => account + '|' + name;
const bcSplit = (key) => { const i = key.indexOf('|'); return { account: key.slice(0, i), name: key.slice(i + 1) }; };
const bcRunning = () => !!(bc && !bc.done);

const BC_NUMS = 'gs-bc-numbers';
let bcNumsDraw = null; // redraws «По номерам» while the form shows it
const bcNums = hvNumbers.create({
  load: () => { try { return JSON.parse(localStorage.getItem(BC_NUMS)); } catch (e) { return null; } },
  save: (d) => { try { localStorage.setItem(BC_NUMS, JSON.stringify(d)); } catch (e) {} },
  ask: (account, phone) => invoke('phone_check', { account, phone }),
  may: () => (bcRunning() ? 'Идёт рассылка: проверить номера можно после неё.' : ''),
  changed: () => { if (bcNumsDraw && $('#bc-nlist')) bcNumsDraw(); },
});
// the accounts that write to numbers: the ticked ones that still exist, else the first
function bcNumAccs() {
  const on = state.accounts.map((a) => a.id).filter((id) => bcNums.accs.includes(id));
  return on.length ? on : state.accounts.slice(0, 1).map((a) => a.id);
}
const bcPicked = () => (bcSrc === 'nums' ? bcNums.picked().length : bcDraft.picked.size);

// The broadcast's progress is kept in Hivo Space's state file before and after every message (lib.rs bc_save): a restart of
// Hivo Space or of the rail (an update, a crash, the PC turned off) then picks it up where it stopped (bcRestore).
// Nothing is kept once it is over, stopped or closed.
function bcPersist() {
  const progress = bc && !bc.done ? { v: 1, text: bc.text, files: bc.files || [], items: bc.items.map((x) => ({ account: x.account, name: x.name, status: x.status, error: x.error })) } : null;
  return invoke('bc_save', { progress }).catch(() => {});
}

let bcResumeAfter = 30; // seconds at least between a restart and the next message (tests set 0)
const BC_CUT = 'Hivo Space закрылся во время отправки, сообщение могло уйти';
// The broadcast a restart cut short goes on by itself, after the usual pause (the last message may have gone out
// just before) and once the accounts' pages had time to load: the chats already done are not written to again,
// and the one that was on its way when Hivo Space closed is skipped, as it may have gone out (never twice).
async function bcRestore() {
  let p = null;
  try { p = await invoke('bc_saved'); } catch (e) { return; }
  if (!p || p.v !== 1 || !Array.isArray(p.items) || typeof p.text !== 'string' || bc) return;
  // the accounts first, for the colours of the list
  for (let n = 0; n < 40 && !(state && state.accounts && state.accounts.length); n++) await new Promise((r) => setTimeout(r, 250));
  if (bc) return;
  const items = p.items.filter((x) => x && typeof x.account === 'string' && typeof x.name === 'string')
    .map((x) => ({ account: x.account, name: x.name, status: String(x.status || 'wait'), error: String(x.error || '') }));
  items.forEach((x) => { if (x.status === 'sending') { x.status = 'skip'; x.error = BC_CUT; bcNums.wrote(x.name); } });
  const first = items.findIndex((x) => x.status === 'wait');
  if (first < 0) { invoke('bc_save', { progress: null }).catch(() => {}); return; }
  const files = (Array.isArray(p.files) ? p.files : []).filter((x) => x && typeof x.path === 'string' && typeof x.name === 'string');
  const run = { items, text: p.text, files, i: first, stop: false, done: false, open: false, resumed: true };
  bc = run;
  bcPersist();
  const s = (state.settings && state.settings.bc_pause_min) || 25;
  const ms = Math.max(bcResumeAfter, bcResumeAfter && s) * 1000;
  run.note = 'продолжаю после перезапуска';
  run.nextAt = Date.now() + ms;
  renderBc();
  await bcSleep(run, ms);
  run.nextAt = 0; run.note = '';
  if (bc !== run) return;
  if (run.stop) { bcEnd(run); return; }
  await runBroadcast();
}

// The account, not the chat, is the trouble: it was removed, signed out of Gem Space (its chat list is gone),
// put to sleep, reloaded or closed while sending (lib.rs GONE), or its page did not load. Such a chat is
// skipped and is not one of the "three errors in a row": one account going away must not stop the broadcast
// for the others. From the second such answer of an account on, its other chats are skipped without trying.
const BC_ACCOUNT_DOWN = /^GONE\b|Этого чата нет в списке аккаунта|Чат не найден в списке|нет такого аккаунта|Аккаунт не загружен|не на Gem Space|не загрузилась|Страница не ответила/;
const BC_DOWN_AFTER = 2;
const bcDownText = 'Аккаунт недоступен: вышел из Gem Space, удалён или закрыт';
function bcAccountTrouble(msg) { return BC_ACCOUNT_DOWN.test(msg); }

// every chat the account pages list now, newest first (the same rows as "Все чаты")
function bcChats() {
  const rows = [];
  state.accounts.forEach((a) => ((state.chats || {})[a.id] || []).forEach((c, i) => rows.push({ account: a.id, name: c.name, i, at: chatTime(c.time) })));
  rows.sort((x, y) => (y.at - x.at) || (x.account === y.account ? x.i - y.i : 0));
  return rows;
}

// "{имя}" becomes the chat's first word ("Ирина Морозова" -> "Ирина")
function bcPersonal(text, name) {
  return hvNumbers.personal(text, name);
}

// a card's heading, as in Hivo WA and Hivo Max: a round number, the name, what is chosen on the right
const bcH = (n, title, right = '') => `<h3 class="bc-h"><i>${n}</i><span>${title}</span>${right}</h3>`;
const BC_CLIP = 'M21 11.5l-8.6 8.6a5 5 0 0 1-7.1-7.1l8.6-8.6a3.4 3.4 0 0 1 4.8 4.8l-8.6 8.6a1.7 1.7 0 0 1-2.4-2.4l7.9-7.9', BC_BOLT = 'M13 2L4 14h7l-1 8 9-12h-7z';

// The top of the screen and the pill in its title bar: where the broadcast is now
function bcTop(line) {
  const has = (st) => (bc ? bc.items.filter((x) => st.includes(x.status)).length : 0);
  const run = bcRunning();
  const [text, cls] = !bc ? ['Не запущена', ''] : run ? (bc.stop ? ['Останавливается', 'pause'] : bc.paused ? ['Пауза', 'pause'] : ['Идёт рассылка', 'live']) : bc.stop ? ['Остановлена', 'stop'] : ['Завершена', 'live'];
  const pill = $('#bc-state');
  pill.className = 'bc-state ' + cls; pill.lastElementChild.textContent = text;
  if (!$('#bc-tiles')) return;
  const vals = [run ? has(['wait', 'sending']) : bcPicked(), has(['ok']), has(['skip']), has(['err'])];
  [...$('#bc-tiles').children].forEach((el, i) => {
    const b = el.querySelector('b'), v = String(vals[i]);
    if (b.textContent === v) return;
    const first = !b.textContent; b.textContent = v;
    if (!first && motionOk()) b.animate([{ transform: 'scale(.8)' }, { transform: 'scale(1.12)' }, { transform: 'scale(1)' }], { duration: 250 });
  });
  const st = $('#bc-status'), say = bc ? [line, bc.done ? bc.reason : ''].filter(Boolean).join('. ') : '';
  st.textContent = say; st.hidden = !say; st.classList.toggle('warn', !!(bc && bc.done && bc.reason));
  $('#bc-halt').hidden = !run; $('#bc-halt').disabled = !!(bc && bc.stop);
  const done = [bcPicked() > 0, !!bcDraft.text.trim(), bcDraft.files.length > 0, true];
  [...$('#bc-steps').children].forEach((li, i) => li.classList.toggle('on', done[i]));
}

// «Так увидит …»: the message as the first picked chat gets it
function bcPreview() {
  const box = $('#bc-preview'); if (!box) return;
  const text = bcDraft.text.trim(), files = bcDraft.files;
  box.hidden = !text && !files.length;
  if (box.hidden) return;
  const first = bcSrc === 'nums' ? bcNums.items(bcNumAccs()).map((x) => x.name)[0] : [...bcDraft.picked].map((k) => bcSplit(k).name)[0], name = first || 'Анна';
  box.innerHTML = `<small>Так увидит ${esc(hvNumbers.title(name))}</small><div class="msg">${files.slice(0, 3).map((x) => `<div class="pdoc"><span class="bc-ext" aria-hidden="true">${bcExt(x)}</span><span><b>${esc(x.name)}</b><small>${bcSize(x.size)}</small></span></div>`).join('')}${files.length > 3 ? `<small>и ещё ${files.length - 3}</small>` : ''}<div class="txt"></div><time>${bcClock(0)}</time></div>`;
  box.querySelector('.txt').textContent = bcPersonal(text, name);
}
const bcExt = (x) => esc((/\.([^.]{1,4})$/.exec(x.name) || [0, 'файл'])[1]);

function bcForm(body) {
  const s = state.settings;
  const accounts = new Map(state.accounts.map((a) => [a.id, a]));
  const chats = bcChats();
  const known = new Set(chats.map((c) => bcKey(c.account, c.name)));
  // a pick whose account has not listed its chats yet (just after a start) is kept until it has
  bcDraft.picked = new Set([...bcDraft.picked].filter((k) => known.has(k) || !((state.chats || {})[bcSplit(k).account] || []).length));
  $('#ov-title').textContent = 'Рассылка'; // the family's title bar, as in Hivo WA and Hivo Max
  const today = state.sent_today || {};
  const r = bcDraft.range || { min: s.bc_pause_min, max: s.bc_pause_max, limit: s.bc_limit }; // kept when "Назад" leaves the warning
  const used = state.accounts.filter((a) => today[a.id]).map((a) => `${esc(a.name)} ${today[a.id]} из ${s.bc_limit}`).join(', ');
  body.innerHTML = `<div class="acc-form settings-form mod-form bc-form bc-page">
    ${mCard('', '', `
      <div class="bc-intro"><span class="bc-plane">${icon(MEGA_PATH)}</span><span><b>Одно сообщение каждому из списка</b><small>В чаты ваших аккаунтов или новым людям по номеру телефона. Сообщения уходят по очереди, с паузой между ними.</small></span></div>
      <div class="bc-tiles" id="bc-tiles">${[['в очереди', 'var(--muted)'], ['отправлено', 'var(--ok)'], ['пропущено', '#e09f3e'], ['не отправлено', 'var(--danger)']].map(([t, c]) => `<div class="bc-cnt" style="--c:${c}"><b></b><span>${t}</span></div>`).join('')}</div>
      <div class="bc-status" id="bc-status" role="status" hidden></div>
      <button type="button" class="btn bc-big" id="bc-halt" hidden>Остановить</button>
      <ol class="bc-steps" id="bc-steps">${['Кому', 'Текст', 'Фото', 'Пауза'].map((t, i) => `<li><button type="button" data-go="${i + 1}"><i>${i + 1}</i>${t}</button></li>`).join('')}</ol>`, ' data-bc="0"')}
    <div class="bc-cols"><div class="bc-col">
    ${mCard('', '', `${bcH(1, 'Кому отправить', '<b id="bc-n" class="bc-n"></b>')}
        ${mSeg('bc-src', 'Откуда взять людей', [['chats', 'Из чатов'], ['nums', 'По номерам']], bcSrc)}
        <div id="bc-chats">
        <div class="chips bc-chips" role="tablist" aria-label="Показать чаты">
          <button type="button" class="chip" data-f="all">Все чаты <b></b></button>
          ${(state.statuses || []).map((x) => `<button type="button" class="chip" data-f="s:${esc(x.id)}"><i style="background:${esc(x.color)}"></i>${esc(x.name)} <b></b></button>`).join('')}
          ${(state.labels || []).map((l) => `<button type="button" class="chip" data-f="l:${esc(l.id)}"><i class="sq" style="background:${esc(l.color)}"></i>${esc(l.name)} <b></b></button>`).join('')}
        </div>
        <label class="bc-search"><input type="text" id="bc-q" placeholder="Найти чат" aria-label="Найти чат" value="${esc(bcDraft.q)}" autocomplete="off" spellcheck="false"></label>
        <div class="bc-sel"><span class="hint" id="bc-shown"></span><button type="button" class="link-btn" id="bc-allin"></button><button type="button" class="link-btn" id="bc-none" hidden>Снять все</button></div>
        <div class="bc-list" id="bc-list"></div>
        </div>
        <div id="bc-nums" hidden>
          <textarea id="bc-nin" rows="4" spellcheck="false" placeholder="+7 999 000-10-01; Анна&#10;89990001002, Пётр&#10;9990001003" aria-label="Номера телефонов"></textarea>
          <div class="bc-tools"><button type="button" class="bc-chip accent" id="bc-nadd">Добавить</button><label class="bc-chip">Из файла<input type="file" id="bc-nfile" accept=".csv,.txt,text/plain,text/csv" hidden></label></div>
          <p class="set-note" id="bc-ntold" role="status">В строке один человек: номер, потом имя. Номера России можно писать с 8, +7 или 9, другие страны с «+».</p>
          <div class="bc-nacc"><b>С каких аккаунтов писать</b><div class="chips bc-chips" id="bc-naccs" role="group" aria-label="С каких аккаунтов писать"></div></div>
          <div class="bc-sel"><span class="hint" id="bc-nline" role="status"></span><button type="button" class="link-btn" id="bc-nall"></button><button type="button" class="link-btn" id="bc-nclear">Очистить</button></div>
          <div class="hint bad" id="bc-nwhy" role="alert"></div>
          <button type="button" class="btn bc-big" id="bc-ncheck"></button>
          <div class="bc-list" id="bc-nlist"></div>
          <p class="set-note">Проверка идёт по одному номеру с паузами. Gem Space находит человека, только добавив его в контакты, поэтому Hivo Space сразу убирает его оттуда. «Не найден» значит, что аккаунта нет или человек скрыл номер. У Gem Space есть дневной лимит на новые чаты: когда он кончится, остальные номера этого аккаунта будут пропущены.</p>
        </div>
        <div class="hint bad" id="bc-list-err" role="alert"></div>`, ' data-bc="1"')}
    </div><div class="bc-col">
    ${mCard('', '', `${bcH(2, 'Текст сообщения')}
      <textarea id="bc-text" maxlength="4000" rows="5" placeholder="Здравствуйте, {имя}! …" aria-label="Текст сообщения" aria-describedby="bc-text-err">${esc(bcDraft.text)}</textarea>
      <div class="hint bad" id="bc-text-err" role="alert"></div>
      <div class="bc-tools"><button type="button" class="bc-chip accent" id="bc-name" title="Заменится на имя из чата, например «Ирина»">{имя}</button>
        <button type="button" class="bc-chip" id="bc-tpl" aria-haspopup="menu">${icon(BC_BOLT)}шаблон</button></div>
      <div class="bc-preview" id="bc-preview" hidden></div>`, ' data-bc="2"')}
    ${mCard('', '', `${bcH(3, 'Фото и документы', '<small class="bc-n" id="bc-files-n"></small>')}
      <div class="bc-files" id="bc-files"></div>
      <button type="button" class="bc-zone" id="bc-attach"><span class="bc-zone-ic">${icon(BC_CLIP)}</span><span><b>Прикрепить файлы</b><small>До ${BC_FILES} файлов, каждый до 30 МБ</small></span></button>
      <div class="hint" id="bc-files-hint"></div>
      <div class="hint bad" id="bc-files-err" role="alert"></div>`, ' data-bc="3"')}
    ${mCard('', '', `${bcH(4, 'Пауза и лимит')}
      <div class="set-row"><span class="af-txt"><b>Пауза между сообщениями</b><small>Случайная, от 20 с. Советуем от 30</small></span>
        <span class="bc-range"><input type="number" id="bc-min" min="20" max="600" value="${r.min}" aria-label="Пауза от, секунд"><i>–</i><input type="number" id="bc-max" min="20" max="900" value="${r.max}" aria-label="Пауза до, секунд"><i class="bc-unit">с</i></span></div>
      <div class="set-row"><span class="af-txt"><b>Сообщений в сутки на аккаунт</b><small>И не больше ${BC_HOUR} в час${used ? `. Сегодня: ${used}` : ''}</small></span>
        <span class="bc-range"><input type="number" id="bc-limit" min="1" max="150" value="${r.limit}" aria-label="Сообщений в сутки на аккаунт"></span></div>`, ' data-bc="4"')}
    </div></div>
    <div class="err"></div>
    <div class="bc-go"><button class="btn primary big" id="f-ok" disabled>Выберите чаты</button></div>
  </div>`;

  const list = $('#bc-list');
  // a chip shows the chats of a status or a label (or all of them); the user then ticks whom to send to,
  // or every chat shown at once
  const inF = (f, x) => f === 'all' || (f.startsWith('s:') ? (state.chat_status || {})[bcKey(x.account, x.name)] === f.slice(2) : labelIds(x.account, x.name).includes(f.slice(2)));
  const chipEls = [...body.querySelectorAll('.bc-chips .chip')];
  if (!chipEls.some((c) => c.dataset.f === bcDraft.f)) bcDraft.f = 'all';
  chipEls.forEach((c) => { const n = chats.filter((x) => inF(c.dataset.f, x)).length; c.querySelector('b').textContent = n; c.classList.toggle('zero', !n);
    c.hidden = !n && c.dataset.f.startsWith('l:') && c.dataset.f !== bcDraft.f; }); // every status shows, a label only with chats
  let shown = [];
  const draw = () => {
    const q = bcDraft.q.trim().toLowerCase();
    shown = chats.filter((c) => inF(bcDraft.f, c) && (!q || c.name.toLowerCase().includes(q)));
    list.innerHTML = shown.length ? shown.map((c) => {
      const a = accounts.get(c.account);
      const k = bcKey(c.account, c.name);
      const st = statusOf(k);
      return `<label class="bc-row"><input type="checkbox" data-k="${esc(k)}" ${bcDraft.picked.has(k) ? 'checked' : ''}>
        <span class="bc-who"><b class="bc-name">${esc(c.name)}</b><small><i style="background:${esc(a.color)}"></i>${esc(a.name)}</small></span><span class="bc-tags">${st ? `<span class="st" style="--c:${esc(st.color)}"><i></i><span>${esc(st.name)}</span></span>` : ''}${tagsHtml(c.account, c.name)}</span></label>`;
    }).join('') : `<div class="hint bc-empty">${chats.length ? (bcDraft.f !== 'all' && !q ? 'Здесь чатов нет' : 'Ничего не найдено') : 'Список чатов ещё не загрузился. Откройте аккаунты и подождите немного.'}</div>`;
    list.querySelectorAll('input').forEach((cb) => { cb.onchange = () => { cb.checked ? bcDraft.picked.add(cb.dataset.k) : bcDraft.picked.delete(cb.dataset.k); count(); }; });
    chipEls.forEach((c) => { const on = c.dataset.f === bcDraft.f; c.classList.toggle('on', on); c.setAttribute('aria-selected', on); });
    count();
  };
  const count = () => {
    const n = bcPicked();
    $('#bc-n').textContent = n ? `выбрано ${n}` : '';
    bcTop(bcLine()); bcPreview();
    $('#bc-none').hidden = !bcDraft.picked.size;
    $('#f-ok').textContent = n ? `Начать рассылку (${n})` : bcSrc === 'nums' ? 'Проверьте номера' : 'Выберите чаты';
    $('#f-ok').disabled = !n;
    if (n) $('#bc-list-err').textContent = '';
    const keys = shown.map((x) => bcKey(x.account, x.name));
    const all = keys.length > 0 && keys.every((k) => bcDraft.picked.has(k));
    const sel = keys.filter((k) => bcDraft.picked.has(k)).length;
    $('#bc-shown').textContent = keys.length ? `Показано ${keys.length}${sel ? `, отмечено ${sel}` : ''}` : '';
    const b = $('#bc-allin');
    b.hidden = !keys.length;
    b.textContent = all ? 'Снять отметки' : `Отметить всех (${keys.length})`;
    b.dataset.all = all ? '1' : '';
  };
  // «По номерам»
  const NROWS = 300; // drawn at once
  bcNumsDraw = () => {
    const nl = bcNums.list, on = bcNumAccs();
    $('#bc-naccs').innerHTML = state.accounts.map((a) => `<button type="button" class="chip${on.includes(a.id) ? ' on' : ''}" data-a="${esc(a.id)}" aria-pressed="${on.includes(a.id)}"><i style="background:${esc(a.color)}"></i>${esc(a.name)}</button>`).join('');
    $('#bc-nline').textContent = bcNums.line();
    $('#bc-nwhy').textContent = bcNums.reason;
    const left = bcNums.left(), free = nl.filter(bcNums.free), every = free.length > 0 && free.every((x) => !x.off);
    $('#bc-nclear').hidden = !nl.length;
    $('#bc-nall').hidden = !free.length; $('#bc-nall').textContent = every ? 'Снять отметки' : `Отметить всех (${free.length})`; $('#bc-nall').dataset.on = every ? '' : '1';
    $('#bc-ncheck').hidden = !left && !bcNums.running;
    $('#bc-ncheck').textContent = bcNums.running ? 'Остановить проверку' : `Проверить номера (${left})`;
    const html = nl.slice(0, NROWS).map((x) => { const ok = bcNums.free(x);
      return `<label class="bc-row${ok ? '' : ' off'}"><input type="checkbox" data-p="${x.p}"${ok && !x.off ? ' checked' : ''}${ok ? '' : ' disabled'}>
        <span class="bc-who"><b class="bc-name">${esc(x.n || x.g || hvNumbers.pretty(x.p))}</b><small>${esc(x.n || x.g ? hvNumbers.pretty(x.p) : '')}${x.n && x.g && x.g !== x.n ? ` · ${esc(x.g)}` : ''}</small></span><span class="bc-nst ${bcNums.sent[x.p] ? 'was' : x.st || ''}">${esc(bcNums.say(x))}</span></label>`; }).join('')
      + (nl.length > NROWS ? `<div class="hint bc-empty">И ещё ${nl.length - NROWS}</div>` : '');
    const box = $('#bc-nlist');
    if (box._html !== html) { const top = box.scrollTop, f = document.activeElement && box.contains(document.activeElement) ? document.activeElement.dataset.p : ''; box.innerHTML = html; box._html = html; box.scrollTop = top; if (f) { const el = box.querySelector(`[data-p="${f}"]`); if (el) el.focus(); } }
    count();
  };
  const source = () => { $('#bc-chats').hidden = bcSrc !== 'chats'; $('#bc-nums').hidden = bcSrc !== 'nums'; };
  mSegOn($('#bc-src'), (v) => { bcSrc = v; source(); $('#bc-list-err').textContent = ''; count(); });
  source();
  const addNums = (t) => {
    if (!t.trim()) { $('#bc-nin').focus(); return; }
    const r = bcNums.add(t);
    $('#bc-ntold').textContent = hvNumbers.told(r);
    if (r.added) $('#bc-nin').value = '';
  };
  $('#bc-nadd').onclick = () => addNums($('#bc-nin').value);
  $('#bc-nfile').onchange = async (e) => {
    const f = e.target.files[0]; e.target.value = '';
    if (!f) return;
    if (f.size > 2 * 1024 * 1024) { $('#bc-ntold').textContent = 'Файл больше 2 МБ.'; return; }
    const buf = await f.arrayBuffer();
    let t = new TextDecoder('utf-8').decode(buf);
    if (t.includes('\ufffd')) t = new TextDecoder('windows-1251').decode(buf); // Excel in Russian Windows
    if ($('#bc-nin')) addNums(t);
  };
  $('#bc-naccs').onclick = (e) => {
    const b = e.target.closest('[data-a]'); if (!b) return;
    const on = bcNumAccs(), id = b.dataset.a, next = on.includes(id) ? on.filter((x) => x !== id) : [...on, id];
    if (next.length) bcNums.setAccs(next); // at least one stays
  };
  $('#bc-ncheck').onclick = () => { if (bcNums.running) bcNums.halt(); else bcNums.check(bcNumAccs()[0]); };
  $('#bc-nall').onclick = (e) => bcNums.tick(null, !!e.currentTarget.dataset.on);
  $('#bc-nclear').onclick = () => bcNums.clear();
  $('#bc-nlist').onchange = (e) => bcNums.tick(e.target.dataset.p, e.target.checked);

  chipEls.forEach((c) => { c.onclick = () => { bcDraft.f = c.dataset.f; draw(); }; });
  $('#bc-allin').onclick = (e) => {
    const keys = shown.map((x) => bcKey(x.account, x.name));
    if (e.currentTarget.dataset.all) keys.forEach((k) => bcDraft.picked.delete(k)); else keys.forEach((k) => bcDraft.picked.add(k));
    draw();
  };
  $('#bc-none').onclick = () => { bcDraft.picked.clear(); draw(); };
  // «Шаблоны»: a saved text goes into the field; the field's text can be kept as a new template (crm.js)
  $('#bc-tpl').onclick = async () => {
    const cur = $('#bc-text').value.trim();
    const put = (t) => { $('#bc-text').value = t.text; bcDraft.text = t.text; textErr(''); changed(); $('#bc-text').focus(); };
    const items = (state.templates || []).slice(0, 30).map((t) => ({ id: 'bt-' + t.id, text: t.title || t.text.split('\n')[0].slice(0, 40), action: () => put(t) }));
    if (items.length) items.push({ item: 'Separator' });
    items.push({ id: 'bt-save', text: 'Сохранить текст как шаблон', enabled: !!cur && (state.templates || []).length < 60, action: async () => {
      const title = cur.split('\n')[0].slice(0, 40);
      await saveTemplates((state.templates || []).concat({ id: newId('t'), title, text: cur }));
      if (typeof toast === 'function') toast('Шаблон сохранён', true);
    } });
    try { const menu = await Menu.new({ items }); await menu.popup(); } catch (e) {}
  };
  const changed = () => { bcTop(bcLine()); bcPreview(); };
  $('#bc-name').onclick = () => {
    const t = $('#bc-text'), at = t.selectionStart;
    t.setRangeText('{имя}', at, t.selectionEnd, 'end'); bcDraft.text = t.value; textErr(''); changed(); t.focus();
  };
  $('#bc-steps').onclick = (e) => {
    const b = e.target.closest('[data-go]'); if (!b) return;
    body.querySelector(`[data-bc="${b.dataset.go}"]`).scrollIntoView({ block: 'center', behavior: motionOk() ? 'smooth' : 'auto' });
    const f = $({ 1: bcSrc === 'nums' ? '#bc-nin' : '#bc-q', 2: '#bc-text', 3: '#bc-attach', 4: '#bc-min' }[b.dataset.go]); f.focus({ preventScroll: true });
  };
  $('#bc-halt').onclick = () => { if (bcRunning()) $('#bc-stop').click(); };
  const drawFiles = () => {
    const fs = bcDraft.files || (bcDraft.files = []);
    $('#bc-files').innerHTML = fs.map((x, i) => `<div class="bc-file"><span class="bc-ext" aria-hidden="true">${bcExt(x)}</span><span class="bc-name">${esc(x.name)}</span><small>${bcSize(x.size)}</small>
      <button type="button" class="btn ghost small" data-drop="${i}" aria-label="Убрать «${esc(x.name)}»">Убрать</button></div>`).join('');
    $('#bc-files').querySelectorAll('[data-drop]').forEach((b) => { b.onclick = () => { fs.splice(+b.dataset.drop, 1); $('#bc-files-err').textContent = ''; drawFiles(); $('#bc-attach').focus(); }; });
    const n = fs.length;
    $('#bc-files-n').textContent = `${n} из ${BC_FILES}`;
    $('#bc-files-hint').textContent = !n ? '' : n === 1 ? 'Текст уйдёт подписью к файлу.'
      : `Сначала уйдёт текст, потом ${n} ${bcWord(n, 'файл', 'файла', 'файлов')}. В лимитах это ${n + 1} ${bcWord(n + 1, 'сообщение', 'сообщения', 'сообщений')} на чат.`;
    $('#bc-attach').disabled = n >= BC_FILES;
    changed();
  };
  drawFiles();
  $('#bc-attach').onclick = async () => {
    const say = (m) => { $('#bc-files-err').textContent = m; };
    say('');
    let got = [];
    try { got = await invoke('bc_pick'); } catch (e) { say(String(e)); return; }
    for (const x of got) {
      if (bcDraft.files.some((y) => y.path === x.path)) continue;
      if (bcDraft.files.length >= BC_FILES) { say(`Не больше ${BC_FILES} файлов в сообщении.`); break; }
      if (x.size > BC_FILE_MAX) { say(`Файл «${x.name}» больше 30 МБ.`); continue; }
      if (bcDraft.files.reduce((n, y) => n + y.size, x.size) > BC_FILES_ALL) { say('Все файлы вместе не больше 100 МБ.'); break; }
      bcDraft.files.push(x);
    }
    if ($('#bc-files')) { textErr(''); drawFiles(); }
  };
  $('#bc-q').oninput = (e) => { bcDraft.q = e.target.value; draw(); };
  const textErr = (m) => { $('#bc-text-err').textContent = m; $('#bc-text').setAttribute('aria-invalid', m ? 'true' : 'false'); };
  $('#bc-text').oninput = (e) => { bcDraft.text = e.target.value; if (e.target.value.trim()) textErr(''); changed(); };
  draw(); bcNumsDraw();

  $('#f-ok').onclick = async () => {
    const text = $('#bc-text').value.trim();
    const err = (m) => { const el = body.querySelector('.err'); el.textContent = m; el.classList.remove('shake'); void el.offsetWidth; el.classList.add('shake'); };
    err('');
    if (!text && !bcDraft.files.length) { textErr('Напишите текст или добавьте файл'); $('#bc-text').focus(); return; }
    if (!bcPicked()) { $('#bc-list-err').textContent = 'Выберите хотя бы один чат'; list.scrollIntoView({ block: 'center', behavior: 'smooth' }); return; }
    if (bcRunning()) { err('Предыдущая рассылка ещё идёт'); return; }
    let min = parseInt($('#bc-min').value, 10) || 25;
    let max = parseInt($('#bc-max').value, 10) || 70;
    min = Math.min(Math.max(min, 20), 600); max = Math.min(Math.max(max, min), 900);
    const limit = Math.min(Math.max(parseInt($('#bc-limit').value, 10) || 50, 1), 150);
    bcDraft.range = { min, max, limit };
    const settings = { ...state.settings, bc_pause_min: min, bc_pause_max: max, bc_limit: limit };
    const start = async () => {
      if (bcStarting || bcRunning()) return;
      bcStarting = true;
      settings.bc_warned = true;
      state.settings = settings;
      try { await invoke('set_settings', { settings }); } catch (e) { bcStarting = false; err(String(e)); return; }
      const nums = bcSrc === 'nums';
      if (nums) await bcNums.halt(); // the number on its way keeps its account busy
      const order = nums ? bcNums.items(bcNumAccs()) : bcChats().map((c) => bcKey(c.account, c.name)).filter((k) => bcDraft.picked.has(k)).map(bcSplit);
      bc = { items: order.map((x) => ({ ...x, status: 'wait', error: '' })), text, files: bcDraft.files || [], i: 0, stop: false, done: false, open: true };
      bcStarting = false;
      bcDraft = { text: '', files: [], picked: new Set(), q: '', f: 'all' };
      bcPersist();
      await closeOverlay();
      if (!panelOpen) await setPanel(true);
      renderBc();
      runBroadcast();
    };
    if (state.settings.bc_warned) start();
    else bcWarn(body, start, () => bcForm(body));
  };
}

// shown once, before the first broadcast
function bcWarn(body, start, back) {
  body.innerHTML = `<div class="acc-form bc-form">
    <div class="af-hero"><span class="af-ava bc-warn-ava">${icon(WARN_PATH)}</span><h1>Риск блокировки</h1>
      <p>Правила Gem Space запрещают автоматические и массовые рассылки. Если Gem Space сочтёт рассылку спамом, он может заблокировать аккаунт без предупреждения.</p></div>
    <div class="af-card bc-tips">
      <b>Чтобы снизить риск:</b>
      <ul><li>пишите тем, кто ждёт сообщения от вас, а не всем подряд;</li>
      <li>ставьте паузу не меньше 30 секунд и небольшой дневной лимит;</li>
      <li>Hivo Space сам держит не больше ${BC_HOUR} сообщений в час с аккаунта и делает перерыв после каждых ${BC_EVERY};</li>
      <li>меняйте текст, {имя} делает сообщения разными;</li>
      <li>сначала попробуйте на одном-двух своих чатах.</li></ul>
    </div>
    <label class="af-card af-toggle"><span class="af-txt"><b>Понимаю риск</b><small>Ответственность за рассылку на мне. Hivo Space только отправляет мой текст в выбранные чаты</small></span>
      <input type="checkbox" id="bc-ok"><span class="switch"></span></label>
    <div class="err"></div>
    <button class="btn primary big wide" id="f-ok" disabled>Продолжить</button>
    <button class="btn ghost wide" id="f-cancel">Назад</button>
  </div>`;
  $('#bc-ok').onchange = (e) => { $('#f-ok').disabled = !e.target.checked; };
  $('#f-ok').onclick = start;
  $('#f-cancel').onclick = back;
}

const bcSleep = (run, ms) => new Promise((resolve) => {
  const end = Date.now() + ms;
  (function tick() { if (run.stop || Date.now() >= end) return resolve(); setTimeout(tick, 250); })();
});

async function runBroadcast() {
  const run = bc;
  let fails = 0, sent = 0;
  const full = new Set(); // accounts with no new chats left today
  const down = new Map(); // account -> how many of its chats failed for the account's own sake (BC_ACCOUNT_DOWN)
  for (; run.i < run.items.length && !run.stop; run.i++) {
    const it = run.items[run.i];
    // a page that cannot send in the background shows its account and types (lib.rs "E_VIEW"): the rail's own
    // windows (settings, account editor, Ctrl+K) would cover it, so the run then waits until they are closed
    if (run.visible && (overlayKind || qsOpen) && !run.stop) {
      run.paused = true; renderBc();
      while ((overlayKind || qsOpen) && !run.stop) await bcSleep(run, 500);
      run.paused = false; renderBc();
    }
    if (run.stop) break;
    if (!state.accounts.some((a) => a.id === it.account)) { it.status = 'skip'; it.error = 'Аккаунт удалён'; renderBc(); continue; }
    if ((down.get(it.account) || 0) >= BC_DOWN_AFTER) { it.status = 'skip'; it.error = bcDownText; renderBc(); continue; }
    if (full.has(it.account) && hvNumbers.isTel(it.name)) { it.status = 'skip'; it.error = 'Дневной лимит Gem Space на новые чаты'; renderBc(); continue; }
    if (((state.sent_today || {})[it.account] || 0) >= state.settings.bc_limit) { it.status = 'skip'; it.error = 'Дневной лимит аккаунта'; renderBc(); continue; }
    // the account's hourly limit (Rust counts broadcasts and forwards together)
    let wait = 0;
    try { wait = await invoke('send_wait', { account: it.account }); } catch (e) {}
    if (wait > 0) {
      run.note = `лимит ${BC_HOUR} в час, продолжу в ${bcClock(wait)}`;
      run.nextAt = Date.now() + wait;
      await bcSleep(run, wait);
      run.nextAt = 0; run.note = '';
      if (run.stop) break;
    }
    it.status = 'sending'; renderBc();
    // on disk before it goes: after a crash right here the chat reads as «сообщение могло уйти», not as unsent
    if (bc === run) await bcPersist();
    try {
      await invoke('broadcast_send', { account: it.account, name: it.name, text: bcPersonal(run.text, it.name), files: run.files || [] });
      it.status = 'ok'; fails = 0; sent++; bcNums.wrote(it.name);
    } catch (e) {
      const msg = typeof e === 'string' ? e : (e && e.message) || String(e);
      // this account sends only on screen and a window of the rail covers it: the same chat once it is closed
      if (/^E_VIEW/.test(msg)) {
        run.visible = true; it.status = 'wait'; run.i--;
        if (bc === run) bcPersist();
        await bcSleep(run, 1000);
        continue;
      }
      // two chats with this name (shared/chats.js E_DUP) or a page that did not load in time: this chat is
      // skipped, it says nothing about the next ones
      if (/E_DUP|Два чата с именем/.test(msg)) { it.status = 'skip'; it.error = msg.replace(/^\s*E_DUP\s*[:\-—]?\s*/, ''); }
      // a new person who takes no messages from strangers, or the account has no new chats left today
      else if (hvNumbers.ONE.test(msg)) { it.status = 'skip'; it.error = msg.replace(/^[A-Z_]+:\s*/, ''); if (hvNumbers.FULL.test(msg)) full.add(it.account); }
      // the account went away (signed out, removed, put to sleep...): skipped, the others go on
      else if (bcAccountTrouble(msg)) {
        it.status = 'skip'; it.error = msg.replace(/^GONE:\s*/, '');
        down.set(it.account, (down.get(it.account) || 0) + 1);
      }
      // Gem Space's server refused it (spam filter, limits...) or did not confirm it (it may have gone out):
      // stopped at once, as the forward does (shared/forward.js)
      // a file that is gone or does not upload would fail in every chat
      else if (/^((E_[A-Z0-9_]+|TIMEOUT)\b|Файл «)/.test(msg)) {
        it.status = 'err'; it.error = msg.replace(/^[A-Z0-9_]+:\s*/, '');
        run.stop = true; run.reason = /^Файл «/.test(msg) ? `${msg}. Рассылка остановлена.` : `${it.error}. Рассылка остановлена, чтобы не рисковать аккаунтом.`;
      } else {
        it.status = 'err'; it.error = msg;
        if (++fails >= 3) { run.stop = true; run.reason = 'Три ошибки подряд, рассылка остановлена. Похоже, Gem Space поменял страницу или аккаунт недоступен.'; }
      }
    }
    // it may have gone out: never a second time to the same number
    if (it.status !== 'ok' && /подтвердил отправку|могло уйти|Страница не ответила|ушло не всё/.test(it.error)) bcNums.wrote(it.name);
    renderBc();
    if (bc === run) bcPersist();
    if (run.stop || run.i === run.items.length - 1) break;
    const min = state.settings.bc_pause_min, max = state.settings.bc_pause_max;
    // a message that may have gone out (the page went away or did not answer) gets the usual pause too
    const mayHaveGone = it.status === 'ok' || /^(Аккаунт закрылся|Страница не ответила)/.test(it.error);
    let ms = mayHaveGone ? (min + Math.random() * (max - min)) * 1000 : 3000;
    // a longer break after every few messages, as a person would take
    if (it.status === 'ok' && sent % BC_EVERY === 0) { ms += (BC_REST_MIN + Math.random() * (BC_REST_MAX - BC_REST_MIN)) * 1000; run.note = `перерыв после ${sent} сообщений`; }
    run.nextAt = Date.now() + ms;
    await bcSleep(run, ms);
    run.nextAt = 0; run.note = '';
  }
  bcEnd(run);
}

function bcEnd(run) {
  run.items.forEach((x) => { if (x.status === 'wait' || x.status === 'sending') { x.status = 'skip'; x.error = x.error || 'Остановлено'; } });
  run.done = true;
  if (bc === run) bcPersist();
  renderBc();
}

const bcCount = (st) => bc.items.filter((x) => x.status === st).length;
const bcLeft = () => (bc.nextAt ? Math.max(0, Math.ceil((bc.nextAt - Date.now()) / 1000)) : 0);
function bcLine() {
  if (!bc) return '';
  const ok = bcCount('ok'), bad = bcCount('err'), skip = bcCount('skip'), total = bc.items.length;
  return bc.done
    ? `Готово: отправлено ${ok} из ${total}${bad ? `, ошибок ${bad}` : ''}${skip ? `, пропущено ${skip}` : ''}`
    : bc.stop ? `Останавливаю… отправлено ${ok} из ${total}`
    : `Отправлено ${ok} из ${total}${bad ? `, ошибок ${bad}` : ''}${bc.paused ? ` · пауза: закройте ${qsOpen ? 'поиск' : 'окно'}, и рассылка продолжится`
      : `${bc.note ? ` · ${bc.note}` : ''}${bcLeft() ? '' : ' · отправляется…'}`}`;
}

let bcTimer = null;
// The card is built once per broadcast and then only updated: it is redrawn every second while waiting, and a
// rebuilt «Стоп» would lose a click pressed across the redraw and the keyboard focus.
function renderBc() {
  const box = $('#bc-bar');
  clearTimeout(bcTimer);
  if (!bc) { box.hidden = true; box.innerHTML = ''; bcTop(''); return; }
  box.hidden = false;
  if (!box.querySelector('.bc-head')) {
    box.innerHTML = `<div class="bc-head"><span class="bc-ic">${icon(MEGA_PATH)}</span><span class="bc-txt"><b>Рассылка</b><small role="status"><span class="bc-line"></span><span class="bc-left" aria-hidden="true"></span></small></span>
      <button class="btn small" id="bc-stop"></button></div>
    <div class="bc-prog"></div><div class="bc-reason" hidden></div>
    <button class="bc-more" id="bc-more"></button><div class="bc-items" hidden></div>`;
    $('#bc-stop').onclick = () => {
      if (!bc) return;
      if (bc.done) {
        // the finished card folds away before it is gone
        const was = bc; const end = () => { if (bc === was) { bc = null; bcPersist(); renderBc(); } }; // a new run started meanwhile stays
        if (!motionOk()) { end(); return; }
        box.animate([{ opacity: 1, translate: '0 0' }, { opacity: 0, translate: '0 -8px' }], { duration: 200, easing: 'cubic-bezier(.4,0,1,1)' }).finished.then(end, end);
        return;
      }
      bc.stop = true; if (!bc.reason) bc.reason = 'Остановлено вами';
      // the waiting chats are skipped now; the one being sent finishes and is marked when it does
      bc.items.forEach((x) => { if (x.status === 'wait') { x.status = 'skip'; x.error = 'Остановлено'; } });
      renderBc();
    };
    $('#bc-more').onclick = () => { if (bc) { bc.open = !bc.open; renderBc(); } };
  }
  const ok = bcCount('ok'), bad = bcCount('err'), skip = bcCount('skip'), total = bc.items.length;
  const accounts = new Map(state.accounts.map((a) => [a.id, a]));
  const left = bcLeft();
  const line = bcLine();
  bcTop(line);
  // the countdown changes every second: it is left out of what a screen reader reads aloud
  const ticking = !bc.done && !bc.stop && !bc.paused && left ? ` · следующее через ${left >= 120 ? `${Math.ceil(left / 60)} мин` : `${left} с`}` : '';
  const ln = box.querySelector('.bc-line'); if (ln.textContent !== line) ln.textContent = line;
  box.querySelector('.bc-left').textContent = ticking;
  const stop = $('#bc-stop');
  stop.textContent = bc.done ? 'Закрыть' : 'Стоп';
  stop.classList.toggle('danger', !bc.done);
  stop.disabled = !bc.done && bc.stop; // stopping: the message on its way still finishes
  const prog = box.querySelector('.bc-prog');
  [['ok', ok], ['bad', bad], ['skip', skip]].forEach(([c, n]) => {
    let el = prog.querySelector('.' + c);
    if (!el) { el = document.createElement('span'); el.className = c; prog.appendChild(el); }
    el.style.width = `${(n / total) * 100}%`;
  });
  const reason = box.querySelector('.bc-reason');
  reason.hidden = !bc.reason; reason.textContent = bc.reason || '';
  const more = $('#bc-more');
  more.classList.toggle('open', !!bc.open);
  more.setAttribute('aria-expanded', String(!!bc.open));
  more.textContent = bc.open ? 'Скрыть список' : 'Показать список';
  const items = box.querySelector('.bc-items');
  items.hidden = !bc.open;
  if (bc.open) {
    const icon_ = { ok: DONE_SVG, err: '!', skip: '–', sending: '…', wait: '' };
    const html = bc.items.map((x) => {
      const a = accounts.get(x.account);
      return `<div class="bc-item ${x.status}" title="${esc(x.error || '')}"><i class="bc-st">${icon_[x.status]}</i><span class="bc-dot" style="background:${esc(a ? a.color : '#888')}"></span><span class="bc-name">${esc(hvNumbers.title(x.name))}</span>${x.error ? `<small>${esc(x.error)}</small>` : ''}</div>`;
    }).join('');
    if (items._html !== html) { const top = items.scrollTop; items.innerHTML = html; items._html = html; items.scrollTop = top; }
  }
  if (!bc.done && bc.nextAt) bcTimer = setTimeout(renderBc, 1000);
}

$('#p-bc').onclick = () => openOverlay('broadcast');
bcRestore();
