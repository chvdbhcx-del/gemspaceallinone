// Hivo Space rail: the screens «Автоответы» and «Автоповтор», the same as in Hivo WA and Hivo Max: tabs in the title
// bar («Настройки», «Чаты» or «Ждут повтора», «Журнал»), cards in the same order with the same words. What they
// set is used by Rust (night.rs, aireply.rs, repeat.rs); every change is saved at once.
// Uses app.js globals (state, invoke, icon, esc, nb, toast, alertErr, saveOnDismiss…).
'use strict';

const MODULE_KINDS = new Set(['auto', 'repeat']);
const NIGHT_TEXT = 'Здравствуйте! Спасибо за сообщение. Сейчас нерабочее время — менеджер ответит вам после {до}.';
const DAY_TEXT = 'Здравствуйте! Спасибо за сообщение. Менеджер скоро ответит вам.';
const HOURS_KEY = 'hv-night-hours'; // the hours to come back to from «Круглосуточно»
const AI_STOPPED = 253402300799000; // journal.rs STOPPED: «Не отвечать»
const J_TAGS = { plain: ['готовый текст', 'ok'], ai: ['ответил', 'ok'], hand: ['передал человеку', 'hand'], auto_error: ['не отправлено', 'bad'],
  repeat: ['повтор отправлен', 'ok'], repeat_off: ['повтор отменён', ''], repeat_error: ['не отправлено', 'bad'] };
let autoKindShown = ''; // «Обычные» or «ИИ» picked last, until the screen is closed
let autoLogTimer = null;

const famIcon = (k) => (k === 'power' ? icon(POWER_PATH) : k ? window.hvFamilyIcon(k) : '');
const mCard = (title, ic, html, attrs = '') => `<section class="set-sec"${attrs}>${title ? `<div class="set-label">${famIcon(ic)}${title}</div>` : ''}<div class="af-card set-card">${html}</div></section>`;
const mSwitch = (id, on, title, text, textId) => `<label class="set-row"><span class="af-txt"><b>${title}</b><small${textId ? ` id="${textId}"` : ''}>${nb(text)}</small></span>
  <input type="checkbox" id="${id}"${on ? ' checked' : ''}><span class="switch"></span></label>`;
const mSelect = (id, title, text, opts, cur) => `<label class="set-row mod-sel"><span class="af-txt"><b>${title}</b><small>${nb(text)}</small></span>
  <select id="${id}">${opts.map(([v, t]) => `<option value="${esc(String(v))}"${String(v) === String(cur) ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select></label>`;
const mNumber = (id, title, text, v, max) => `<label class="set-row mod-sel"><span class="af-txt"><b>${title}</b><small>${nb(text)}</small></span>
  <input type="number" id="${id}" min="1" max="${max}" value="${v}"></label>`;
const mField = (label, html) => `<label class="mod-field"><span>${label}</span>${html}</label>`;
const mSeg = (id, label, opts, cur) => `<div class="mod-seg" id="${id}" role="radiogroup" aria-label="${label}">${opts.map(([v, t, ic]) =>
  `<button type="button" role="radio" data-v="${v}" aria-checked="${v === cur}" tabindex="${v === cur ? 0 : -1}">${ic ? famIcon(ic) : ''}${t}<i hidden>вкл</i></button>`).join('')}</div>`;
function mSegOn(seg, fn) {
  const bs = [...seg.querySelectorAll('button')];
  const pick = (b) => { bs.forEach((x) => { x.setAttribute('aria-checked', String(x === b)); x.tabIndex = x === b ? 0 : -1; }); fn(b.dataset.v); };
  bs.forEach((b, i) => {
    b.onclick = () => { if (b.getAttribute('aria-checked') !== 'true') pick(b); };
    b.onkeydown = (e) => {
      const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key]; if (!d) return;
      e.preventDefault(); const n = bs[(i + d + bs.length) % bs.length]; n.focus(); pick(n);
    };
  });
}
const mSegVal = (seg) => (seg.querySelector('[aria-checked="true"]') || {}).dataset?.v;

// «19», «9:5», «0930» → «19:00», «09:05», «09:30»; '' when it is no time
function hmClean(t) {
  const m = /^\s*(\d{1,2})\s*[:.,\- ]?\s*(\d{1,2})?\s*$/.exec(String(t)); if (!m) return '';
  const h = Number(m[1]), n = Number(m[2] || 0);
  return h < 24 && n < 60 ? String(h).padStart(2, '0') + ':' + String(n).padStart(2, '0') : '';
}
const hmOf = (ms) => new Date(ms).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
const dayOf = (ms) => {
  const d = new Date(ms), n = new Date(), day = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const k = Math.round((day(d) - day(n)) / 86400000);
  return k === 0 ? 'сегодня' : k === -1 ? 'вчера' : k === 1 ? 'завтра' : d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' });
};
const leftOf = (ms) => { const m = Math.max(0, Math.round((ms - Date.now()) / 60000)); return m < 1 ? 'скоро' : m < 60 ? `через ${m} мин` : m < 2880 ? `через ${Math.round(m / 60)} ч` : `через ${Math.round(m / 1440)} дн.`; };

// a row per account: picture, name, what it does now, a switch
function modAccounts(box, o) {
  const have = new Map([...box.children].map((el) => [el.dataset.id, el]));
  for (const a of state.accounts) {
    let el = have.get(a.id); have.delete(a.id);
    if (!el) {
      el = document.createElement('div'); el.className = 'mod-acc'; el.dataset.id = a.id;
      el.innerHTML = `<span class="af-ava"></span><span class="af-txt"><b></b><small class="mod-st"><i></i><span></span></small></span>
        ${o.own ? '<button type="button" class="link-btn mod-own" aria-expanded="false">Свой текст</button>' : ''}<span class="mod-count"></span>
        <label class="mod-sw"><input type="checkbox"><span class="switch"></span></label>
        ${o.own ? '<div class="mod-own-text" hidden><textarea rows="2" maxlength="1000"></textarea></div>' : ''}`;
      el.querySelector('input').onchange = (e) => o.set(a.id, e.target.checked);
      if (o.own) {
        el.querySelector('.mod-own').onclick = () => { o.toggleOwn(a.id); if (!el.querySelector('.mod-own-text').hidden) el.querySelector('textarea').focus(); };
        el.querySelector('textarea').onchange = (e) => o.setOwn(a.id, e.target.value.trim());
      }
    }
    box.append(el);
    const av = el.querySelector('.af-ava');
    av.style.background = a.color;
    const pic = avaSrc(a.avatar);
    const html = pic ? `<img src="${esc(pic)}" alt="">` : esc(initials(a.name));
    if (av._html !== html) { av.innerHTML = html; av._html = html; }
    el.querySelector('b').textContent = a.name;
    const on = o.on(a.id), [text, cls] = o.status(a.id, on);
    const st = el.querySelector('.mod-st'); st.className = 'mod-st ' + cls; st.querySelector('span').textContent = text;
    el.querySelector('.mod-count').textContent = on && o.count ? o.count(a.id) : '';
    const sw = el.querySelector('input'); sw.checked = on; sw.setAttribute('aria-label', `${o.name}: ${a.name}`);
    if (o.own) {
      const own = o.own(a.id), shown = on && (o.ownOpen(a.id) || !!own), b = el.querySelector('.mod-own');
      b.hidden = !on; b.textContent = own ? 'Свой текст ✓' : 'Свой текст'; b.setAttribute('aria-expanded', String(shown)); b.setAttribute('aria-label', `Свой текст автоответа: ${a.name}`);
      el.querySelector('.mod-own-text').hidden = !shown;
      const ta = el.querySelector('textarea');
      if (ta !== document.activeElement) ta.value = own || '';
      ta.placeholder = `Пусто — уходит общий текст. Для ${a.name} можно написать свой.`; ta.setAttribute('aria-label', `Свой текст автоответа: ${a.name}`);
    }
  }
  have.forEach((el) => el.remove());
  if (!state.accounts.length) box.innerHTML = '<p class="set-note">Сначала добавьте аккаунт.</p>';
}

const accOf = (id) => state.accounts.find((a) => a.id === id) || { name: 'Удалённый аккаунт', color: '#8a8d91' };
const cleanErr = (t) => String(t).replace(/^\s*[A-Z][A-Z0-9_]+\s*:\s*/, '');
function journalHtml(list) {
  return list.map((e) => {
    const [tag, cls] = J_TAGS[e.what] || [e.what, ''], a = accOf(e.account), bad = cls === 'bad';
    const sm = e.what === 'repeat_off' || bad;
    return `<div class="mod-log" role="listitem"><time>${hmOf(e.at)}<small>${dayOf(e.at)}</small></time><i style="background:${esc(a.color)}"></i><span class="af-txt">
      <span class="mod-who">${esc(e.chat)} <em class="mod-tag ${cls}">${tag}</em></span>${e.text ? `<${sm ? 'small' : 'span'}>${esc(sm ? cleanErr(e.text) : e.text)}</${sm ? 'small' : 'span'}>` : ''}<small>${esc(a.name)}</small></span></div>`;
  }).join('');
}
function drawList(id, html, none) {
  const box = $(id); if (!box) return false;
  if (box._html === html) return false;
  box._html = html;
  box.innerHTML = html || `<p class="mod-none">${none}</p>`;
  return true;
}
function tabCount(tab, n) {
  const c = document.querySelector(`#mod-tabs [data-t="${tab}"] i`); if (!c) return;
  c.hidden = !n; c.textContent = n > 99 ? '99+' : n;
}

// the tabs live in the title bar, as in Hivo WA; the pane shown is kept only while the screen is open
function modTabs(body, tabs) {
  const bar = document.createElement('div');
  bar.id = 'mod-tabs'; bar.setAttribute('role', 'tablist');
  bar.innerHTML = tabs.map(([k, t], i) => `<button type="button" role="tab" id="mod-t-${k}" data-t="${k}" aria-controls="mod-p-${k}" aria-selected="${!i}" tabindex="${i ? -1 : 0}">${t}<i hidden></i></button>`).join('');
  const old = $('#mod-tabs'); if (old) old.remove();
  $('#ov-title').after(bar);
  const bs = [...bar.children];
  const show = (b) => {
    bs.forEach((x) => { const on = x === b; x.setAttribute('aria-selected', String(on)); x.tabIndex = on ? 0 : -1; $('#mod-p-' + x.dataset.t).hidden = !on; });
    $('#overlay').scrollTop = 0;
  };
  bs.forEach((b, i) => {
    b.onclick = () => show(b);
    b.onkeydown = (e) => {
      const d = { ArrowRight: 1, ArrowLeft: -1, Home: -i, End: bs.length - 1 - i }[e.key]; if (d === undefined) return;
      e.preventDefault(); const n = bs[(i + d + bs.length) % bs.length]; n.focus(); show(n);
    };
  });
}

async function modLog() { return invoke('auto_log').catch(() => null); }
// the tabs follow what happens while the screen is open
function modFollow(kind, paint) {
  clearInterval(autoLogTimer);
  const tick = async () => { const l = await modLog(); if (overlayKind === kind && l) paint(l); };
  autoLogTimer = setInterval(() => { if (overlayKind !== kind) { clearInterval(autoLogTimer); return; } if (!document.hidden) tick(); }, 5000);
  return tick;
}
async function modAct(action, account, chat, then) {
  try { await invoke('auto_act', { action, account: account || '', chat: chat || '' }); await then(); } catch (e) { alertErr(e); }
}
// one save at a time, the last values win; a value refused by Rust is told once
function modSaver(command, config, saved) {
  let run = Promise.resolve(true), was = JSON.stringify(config());
  const save = (extra) => {
    run = run.then(async () => {
      const c = config(), now = JSON.stringify(c);
      if (now === was && !extra) return true;
      try { await invoke(command, { config: c, ...(extra || {}) }); was = now; if (saved) saved(); return true; } catch (e) { alertErr(e); return false; }
    });
    return run;
  };
  return save;
}

async function autoPage(body) {
  const [nv, av] = await Promise.all([invoke('night_get').catch(() => null), invoke('ai_get').catch(() => null)]);
  if (overlayKind !== 'auto') return; // closed meanwhile
  const nc = { enabled: false, from: '19:00', to: '09:00', zone: 'kyiv', away_min: 10, text: NIGHT_TEXT, accounts: [], texts: {}, ...((nv && nv.config) || {}) };
  const ac = { enabled: false, provider: 'gemini', base_url: '', model: '', persona: '', knowledge: '', handoff_text: '', pause_s: 5, daily_limit: 100, away_min: 2, accounts: [], ...((av && av.config) || {}) };
  const providers = (av && av.providers) || [];
  let hasKey = !!(av && av.has_key);
  let log = { auto: [], quiet: [], ai_sent: {} };
  const nAcc = new Set(nc.accounts), aAcc = new Set(ac.accounts), texts = { ...nc.texts }, ownOpen = new Set();
  let always = nc.from === nc.to, hours = null;
  try { hours = JSON.parse(localStorage.getItem(HOURS_KEY)); } catch (e) {}
  if (!hours || !hmClean(hours.from) || hours.from === hours.to) hours = { from: '19:00', to: '09:00' };
  if (!always) hours = { from: nc.from, to: nc.to };
  const away = (l) => l.map((v) => [v, v ? (v === 60 ? '1 ч' : `${v} мин`) : 'отвечать всегда']);
  const kind = autoKindShown || (ac.enabled && !nc.enabled ? 'ai' : 'night');
  const AWAY_NOTE = 'Hivo Space свёрнут, открыта другая программа или никто не трогает мышь и клавиатуру.';
  body.innerHTML = `<div class="acc-form settings-form mod-form">
    <div id="mod-p-set" role="tabpanel" aria-labelledby="mod-t-set">
      ${mCard('', '', `${mSeg('s-auto-kind', 'Чем отвечать', [['night', 'Обычные', 'templates'], ['ai', 'ИИ', 'autoreply']], kind)}<p class="set-note" id="s-auto-note"></p>`)}
      <div class="mod-kind" data-kind="night">
        ${mCard('', '', `${mSwitch('s-night', nc.enabled, 'Включить автоответ', '', 's-night-sum')}
          ${mField('Что ответить клиенту', `<textarea id="s-night-text" maxlength="1000" rows="3">${esc(nc.text || '')}</textarea>`)}
          <small class="mod-help" id="s-night-help"></small><div class="mod-bubble" id="s-night-preview" aria-live="polite"></div>`)}
        ${mCard('Когда отвечать', 'clock', `${mSeg('s-night-when', 'Когда отвечать', [['hours', 'По времени'], ['always', 'Круглосуточно']], always ? 'always' : 'hours')}
          <div class="mod-hours" id="s-night-hours">${mField('С', `<input type="text" id="s-night-from" inputmode="numeric" maxlength="5" placeholder="19:00" autocomplete="off" value="${esc(hours.from)}">`)}
            ${mField('До', `<input type="text" id="s-night-to" inputmode="numeric" maxlength="5" placeholder="09:00" autocomplete="off" value="${esc(hours.to)}">`)}
            ${mField('Часовой пояс', `<select id="s-night-zone">${[['kyiv', 'Киев'], ['moscow', 'Москва']].map(([v, t]) => `<option value="${v}"${v === nc.zone ? ' selected' : ''}>${t}</option>`).join('')}</select>`)}</div>
          ${mSelect('s-night-away', 'Отвечать, если меня нет', AWAY_NOTE, away((nv && nv.away) || [0, 5, 10, 15, 30, 60]), nc.away_min)}`)}
        ${mCard('В каких аккаунтах', 'user', '<div id="s-night-acc"></div><p class="set-note" id="s-night-acc-note"></p>')}
        ${mCard('Кому ответил', 'send', `<div id="s-night-log" role="list" aria-label="Последние автоответы"></div>
          <p class="set-note mod-warn"><b>Важно:</b> автоответ работает, только пока Hivo Space запущен на этом компьютере (окно можно свернуть). Если компьютер выключен или спит, ответов не будет.</p>`)}
      </div>
      <div class="mod-kind" data-kind="ai">
        ${mCard('', '', `<p class="set-note">Отвечает людям, которые сами написали вам в личный чат Gem Space, — по вашей базе знаний, через выбранный сервис ИИ. Группы и каналы не трогает, первым никому не пишет. Если не знает ответа или человек просит живого специалиста — один раз пишет текст передачи и замолкает в этом чате на 12 часов.</p>
          ${mSwitch('s-ai', ac.enabled, 'Включить ответы ИИ', '', 's-ai-sum')}<small class="mod-help bad" id="s-ai-problem" role="status"></small>
          <div class="mod-sub">Аккаунты</div><div id="s-ai-acc"></div><p class="set-note" id="s-ai-acc-note"></p>`)}
        ${mCard('Сервис ИИ', 'power', `<div class="mod-two">${mField('Ключ API', '<input type="password" id="s-ai-key" autocomplete="off" spellcheck="false">')}
            ${mField('Сервис', `<select id="s-ai-provider">${providers.map((x) => `<option value="${esc(x.id)}"${x.id === ac.provider ? ' selected' : ''}>${esc(x.title)}</option>`).join('')}</select>`)}</div>
          <small class="mod-help" id="s-ai-hint"></small>
          <div id="s-ai-base-row">${mField('Адрес сервера', `<input type="text" id="s-ai-base" placeholder="http://localhost:11434/v1" value="${esc(ac.base_url || '')}" spellcheck="false">`)}</div>
          ${mField('Модель', `<input type="text" id="s-ai-model" list="s-ai-models" value="${esc(ac.model || '')}" spellcheck="false" autocomplete="off">`)}<datalist id="s-ai-models"></datalist>
          <div class="mod-line"><button type="button" class="btn small" id="s-ai-check">Проверить</button><button type="button" class="link-btn" id="s-ai-reload">Обновить список</button><small id="s-ai-res" role="status"></small></div>`)}
        ${mCard('Что и как отвечать', 'templates', `${mField('Персона и инструкции', `<textarea id="s-ai-persona" rows="3" maxlength="8000" placeholder="Ты Анна, помощник магазина «Сад и дом». Отвечай дружелюбно, на «вы». Предлагай оформить заказ на сайте.">${esc(ac.persona || '')}</textarea>`)}
          ${mField('База знаний', `<textarea id="s-ai-knowledge" rows="6" maxlength="60000" placeholder="Часы работы: пн–сб 9:00–20:00.&#10;Доставка по городу — 300 ₽, бесплатно от 5000 ₽.&#10;Адрес: ул. Садовая, 12.">${esc(ac.knowledge || '')}</textarea>`)}
          ${mField('Текст при передаче человеку', `<input type="text" id="s-ai-handoff" maxlength="500" value="${esc(ac.handoff_text || '')}">`)}`)}
        ${mCard('Пауза и лимит', 'lock', `${mSelect('s-ai-pause', 'Пауза перед ответом', 'Ждёт, не допишет ли человек ещё сообщение.', ((av && av.pauses) || [2, 5, 10, 20, 30]).map((v) => [v, `${v} с`]), ac.pause_s)}
          ${mNumber('s-ai-limit', 'Ответов в сутки на аккаунт', 'Дальше бот молчит до следующих суток.', ac.daily_limit, 1000)}
          ${mSelect('s-ai-away', 'Отвечать, если меня нет', AWAY_NOTE, away((av && av.away) || [0, 2, 5, 10, 30]), ac.away_min)}
          <p class="set-note">ИИ видит то, что было в уведомлениях этого чата, и свои ответы. При ошибке ИИ ничего не отправляет. Ключ хранится только на этом компьютере.</p>`)}
      </div>
    </div>
    <div id="mod-p-chats" role="tabpanel" aria-labelledby="mod-t-chats" hidden>
      ${mCard('Бот молчит', 'clock', '<p class="set-note">Чаты, переданные человеку, и чаты, остановленные вами. Бот снова отвечает в чате, когда вы его вернёте или пауза закончится.</p><div id="mod-quiet" role="list" aria-label="Чаты, где бот молчит"></div>')}
      ${mCard('Бот отвечает', 'autoreply', '<p class="set-note">Чаты, где бот отвечал за последние сутки. «Не отвечать» — бот замолкает в этом чате, пока вы его не вернёте.</p><div id="mod-answering" role="list" aria-label="Чаты, где отвечает бот"></div>')}
    </div>
    <div id="mod-p-log" role="tabpanel" aria-labelledby="mod-t-log" hidden>
      ${mCard('', '', '<div id="mod-journal" role="list" aria-label="Действия автоответов"></div><button type="button" class="link-btn mod-clear" id="mod-clear" hidden>Очистить журнал</button>')}
    </div></div>`;
  modTabs(body, [['set', 'Настройки'], ['chats', 'Чаты'], ['log', 'Журнал']]);

  const info = () => providers.find((x) => x.id === $('#s-ai-provider').value) || {};
  const aiReady = () => hasKey || !!info().keyless;
  const from = () => (always ? '00:00' : hmClean($('#s-night-from').value) || hours.from);
  const to = () => (always ? '00:00' : hmClean($('#s-night-to').value) || hours.to);
  const night = () => ({ ...nc, enabled: $('#s-night').checked, from: from(), to: to(), zone: $('#s-night-zone').value, away_min: Number($('#s-night-away').value),
    text: $('#s-night-text').value.trim() || (always ? DAY_TEXT : NIGHT_TEXT), accounts: [...nAcc], texts: { ...texts } });
  const limit = () => Math.min(1000, Math.max(1, parseInt($('#s-ai-limit').value, 10) || 100));
  const ai = () => ({ ...ac, enabled: $('#s-ai').checked, provider: $('#s-ai-provider').value || ac.provider, base_url: $('#s-ai-base').value.trim(), model: $('#s-ai-model').value.trim(),
    persona: $('#s-ai-persona').value, knowledge: $('#s-ai-knowledge').value, handoff_text: $('#s-ai-handoff').value, pause_s: Number($('#s-ai-pause').value), daily_limit: limit(),
    away_min: Number($('#s-ai-away').value), accounts: [...aAcc] });
  const saveNight = modSaver('night_set', night), saveAiConf = modSaver('ai_set', ai);
  const saveAi = async () => {
    const el = $('#s-ai-key'), key = el.value.trim();
    const ok = await saveAiConf(key ? { key } : null);
    if (ok && key) { hasKey = true; if (el.value.trim() === key) el.value = ''; paint(); }
    return ok;
  };
  saveOnDismiss = async () => { const a = await saveNight(), b = await saveAi(); autoKindShown = a && b ? '' : autoKindShown; return a && b; };

  const n = (s) => state.accounts.filter((a) => s.has(a.id)).length;
  const whenText = () => (always ? 'круглосуточно' : `с ${from()} до ${to()}`);
  function paint() {
    const on = { night: $('#s-night').checked, ai: $('#s-ai').checked }, k = mSegVal($('#s-auto-kind'));
    body.querySelectorAll('.mod-kind').forEach((x) => { x.hidden = x.dataset.kind !== k; });
    $('#s-auto-kind').querySelectorAll('button').forEach((b) => { b.querySelector('i').hidden = !on[b.dataset.v]; });
    $('#s-auto-note').textContent = on.night && on.ai ? 'Включены оба: там, где включён ИИ, отвечает он, в остальных аккаунтах уходит готовый текст.'
      : k === 'night' ? 'Клиенту, который написал вам в личный чат, уходит ваш готовый текст, один раз за ночь или за сутки. Без ИИ и без ключа.'
        : 'ИИ сам отвечает на вопросы клиентов по вашей базе знаний. Нужен ключ сервиса ИИ.';
    $('#s-night-sum').textContent = !on.night ? 'Выключен.' : !n(nAcc) ? 'Включён, но не выбран ни один аккаунт.' : `Включён ${whenText()}, аккаунтов: ${n(nAcc)}. Один ответ в чат за ${always ? 'сутки' : 'ночь'}.`;
    $('#s-night-hours').hidden = always;
    const t = $('#s-night-text').value.trim() || (always ? DAY_TEXT : NIGHT_TEXT), odd = always && /\{(до|с)\}/.test(t), help = $('#s-night-help');
    help.classList.toggle('bad', odd);
    help.innerHTML = odd ? 'Ответ круглосуточный, поэтому времени в нём нет: уберите из текста <b>{до}</b> и <b>{с}</b>.'
      : always ? 'Так увидит клиент:' : '<b>{до}</b> и <b>{с}</b> заменятся временем из «Когда отвечать». Так увидит клиент:';
    $('#s-night-preview').textContent = t.replaceAll('{до}', to()).replaceAll('{с}', from());
    modAccounts($('#s-night-acc'), {
      name: 'Автоответ в аккаунте', on: (id) => on.night && nAcc.has(id),
      status: (id, x) => (!on.night ? ['выключен', 'off'] : !x ? ['не отвечает в этом аккаунте', 'off'] : on.ai && aAcc.has(id) && aiReady() ? ['здесь отвечает ИИ', 'ok'] : ['включён', 'ok']),
      own: (id) => texts[id], ownOpen: (id) => ownOpen.has(id), toggleOwn: (id) => { ownOpen.has(id) ? ownOpen.delete(id) : ownOpen.add(id); paint(); },
      setOwn: (id, v) => { if (v) texts[id] = v; else delete texts[id]; paint(); saveNight(); },
      set: (id, v) => {
        // switched on while the whole reply is off: the user wants it to answer here
        if (v && !$('#s-night').checked) { $('#s-night').checked = true; nAcc.clear(); }
        v ? nAcc.add(id) : nAcc.delete(id); paint(); saveNight();
      } });
    $('#s-night-acc-note').textContent = on.night && n(nAcc) ? 'Отвечает, только если вас нет у компьютера дольше, чем выбрано выше.' : 'Включите автоответ для нужных аккаунтов.';

    $('#s-ai-sum').textContent = !on.ai ? 'Выключены: никто не получает ответов от ИИ.' : !aiReady() ? 'Включены, но нет ключа: вставьте его в «Сервис ИИ».' : !n(aAcc) ? 'Включены, но не выбран ни один аккаунт.' : `Включены, аккаунтов: ${n(aAcc)}.`;
    modAccounts($('#s-ai-acc'), {
      name: 'Ответы ИИ в аккаунте', on: (id) => on.ai && aAcc.has(id), count: (id) => `${log.ai_sent[id] || 0} / ${limit()}`,
      status: (id, x) => (!on.ai ? ['выключен', 'off'] : !x ? ['не отвечает в этом аккаунте', 'off'] : !aiReady() ? ['нет ключа', 'bad'] : ['отвечает', 'ok']),
      set: (id, v) => { if (v && !$('#s-ai').checked) { $('#s-ai').checked = true; aAcc.clear(); } v ? aAcc.add(id) : aAcc.delete(id); paint(); saveAi(); } });
    $('#s-ai-acc-note').textContent = on.ai && n(aAcc) ? 'Справа ответов за сегодня и лимит.' : 'Включите автоответы для нужных аккаунтов.';
    const p = info();
    $('#s-ai-base-row').hidden = !p.own_base;
    $('#s-ai-key').closest('.mod-field').hidden = !!p.keyless;
    $('#s-ai-key').placeholder = hasKey ? 'Ключ сохранён' : 'Вставьте ключ';
    $('#s-ai-hint').textContent = p.key_hint || '';
    $('#s-ai-hint').hidden = !p.key_hint;
    paintAiProblem();
  }
  function paintLog(l) {
    log = l;
    drawList('#s-night-log', journalHtml(l.auto.filter((e) => e.what === 'plain').slice(0, 8)), 'Пока никому: здесь появятся последние ответы.');
    const act = (a, c, t) => `<button type="button" class="btn small" data-act="${a}" data-acc="${esc(c.account)}" data-chat="${esc(c.chat)}" aria-label="${t}: ${esc(c.chat)}">${t}</button>`;
    const row = (c, why, b) => `<div class="mod-chat" role="listitem"><span class="af-ava" style="background:${esc(accOf(c.account).color)}">${esc(initials(c.chat))}</span><span class="af-txt"><b>${esc(c.chat)}</b><small>${esc(accOf(c.account).name)} · ${esc(why)}</small></span>${b}</div>`;
    drawList('#mod-quiet', l.quiet.map((c) => row(c, c.until >= AI_STOPPED ? 'остановлен вами' : `передан человеку до ${hmOf(c.until)}`, act('resume', c, 'Вернуть боту'))).join(''), 'Таких чатов нет.');
    const quiet = new Set(l.quiet.map((c) => c.account + '|' + c.chat)), seen = new Set();
    const answering = l.auto.filter((e) => {
      const key = e.account + '|' + e.chat;
      if (e.what !== 'ai' || Date.now() - e.at > 86400000 || quiet.has(key) || seen.has(key)) return false;
      seen.add(key); return true;
    });
    drawList('#mod-answering', answering.map((e) => row(e, `ответил в ${hmOf(e.at)} · ${e.text}`, act('stop', e, 'Не отвечать'))).join(''), 'За сутки бот никому не отвечал.');
    drawList('#mod-journal', journalHtml(l.auto), 'Пока пусто: здесь появятся ответы бота, передачи человеку и готовые тексты.');
    $('#mod-clear').hidden = !l.auto.length;
    tabCount('chats', l.quiet.length);
    paint();
  }
  const tick = modFollow('auto', paintLog);
  body.querySelector('#mod-p-chats').onclick = (e) => { const b = e.target.closest('[data-act]'); if (b) modAct(b.dataset.act, b.dataset.acc, b.dataset.chat, tick); };
  confirmClick($('#mod-clear'), () => modAct('clear', '', '', tick));

  mSegOn($('#s-auto-kind'), (v) => { autoKindShown = v; paint(); });
  mSegOn($('#s-night-when'), (v) => {
    const ta = $('#s-night-text');
    if (v === 'always') {
      hours = { from: from(), to: to() };
      try { localStorage.setItem(HOURS_KEY, JSON.stringify(hours)); } catch (e) {}
      if (ta.value.trim() === NIGHT_TEXT) ta.value = DAY_TEXT;
    } else if (ta.value.trim() === DAY_TEXT) ta.value = NIGHT_TEXT;
    always = v === 'always';
    paint(); saveNight();
  });
  for (const [q, k] of [['#s-night-from', 'from'], ['#s-night-to', 'to']]) $(q).onchange = (e) => {
    const t = hmClean(e.target.value);
    const other = k === 'from' ? to() : from();
    if (!t || t === other) toast(t ? 'Время «с» и «до» одинаковое. Чтобы отвечать всегда, выберите «Круглосуточно»' : 'Время пишется так: 19:00');
    else hours = { ...hours, [k]: t };
    e.target.value = hours[k]; paint(); saveNight();
  };
  $('#s-night').onchange = () => { if ($('#s-night').checked && !n(nAcc)) state.accounts.forEach((a) => nAcc.add(a.id)); paint(); saveNight(); };
  $('#s-ai').onchange = () => { if ($('#s-ai').checked && !n(aAcc)) state.accounts.forEach((a) => aAcc.add(a.id)); paint(); saveAi(); };
  $('#s-night-text').oninput = paint;
  for (const q of ['#s-night-text', '#s-night-zone', '#s-night-away']) $(q).onchange = () => { paint(); saveNight(); };
  for (const q of ['#s-ai-key', '#s-ai-base', '#s-ai-model', '#s-ai-persona', '#s-ai-knowledge', '#s-ai-handoff', '#s-ai-pause', '#s-ai-away']) $(q).onchange = () => saveAi();
  $('#s-ai-limit').onchange = () => { $('#s-ai-limit').value = limit(); paint(); saveAi(); };
  $('#s-ai-provider').onchange = () => { $('#s-ai-model').value = info().default_model || ''; $('#s-ai-models').innerHTML = ''; $('#s-ai-res').textContent = ''; paint(); saveAi(); };
  if (!$('#s-ai-model').value) $('#s-ai-model').value = info().default_model || '';
  const check = async () => {
    const res = $('#s-ai-res'); res.textContent = 'Проверяю…';
    try {
      const list = await invoke('ai_models', { provider: $('#s-ai-provider').value, baseUrl: $('#s-ai-base').value, key: $('#s-ai-key').value || null });
      if (!res.isConnected) return;
      $('#s-ai-models').innerHTML = list.map((m) => `<option value="${esc(m.id)}">${m.recommended ? 'рекомендуем' : m.free ? 'бесплатно' : ''}</option>`).join('');
      const rec = list.find((m) => m.recommended);
      if (rec && !list.some((m) => m.id === $('#s-ai-model').value)) $('#s-ai-model').value = rec.id;
      res.textContent = `${info().keyless ? 'Сервер отвечает' : 'Ключ работает'}, моделей: ${list.length}`;
      saveAi();
    } catch (e) { res.textContent = typeof e === 'string' ? e : (e && e.message) || String(e); }
  };
  $('#s-ai-check').onclick = check; $('#s-ai-reload').onclick = check;
  paint();
  await tick();
}

async function repeatPage(body) {
  const rv = await invoke('repeat_get').catch(() => null);
  if (overlayKind !== 'repeat') return;
  const rc = { enabled: false, after_h: 24, what: 'same', text: 'Здравствуйте! Напомню о своём сообщении выше 🙂', night: true, daily_limit: 30, accounts: [], enabled_at: 0, ...((rv && rv.config) || {}) };
  const acc = new Set(rc.accounts);
  let log = { repeat: [], waiting: [], repeat_sent: {} };
  const AFTER = { 12: 'через 12 ч', 24: 'через сутки', 36: 'через 36 ч', 48: 'через 2 суток', 72: 'через 3 суток' };
  const radio = (v, id, title, text) => `<label class="set-row mod-radio"><input type="radio" name="s-rp-what" id="${id}" value="${v}"${(rc.what === 'own') === (v === 'own') ? ' checked' : ''}><i></i><span class="af-txt"><b>${title}</b><small>${nb(text)}</small></span></label>`;
  body.innerHTML = `<div class="acc-form settings-form mod-form">
    <div id="mod-p-set" role="tabpanel" aria-labelledby="mod-t-set">
      ${mCard('', '', `<p class="set-note">Клиент не ответил на ваше сообщение? Через заданное время Hivo Space один раз отправит в этот чат сообщение ещё раз. Если клиент ответил или вы написали ему сами, повтор отменяется.</p>
        ${mSwitch('s-rp', rc.enabled, 'Включить автоповтор', '', 's-rp-sum')}<div class="mod-sub">Аккаунты</div><div id="s-rp-acc"></div><p class="set-note" id="s-rp-acc-note"></p>`)}
      ${mCard('Когда и что отправлять', 'repeat', `${mSelect('s-rp-after', 'Повторить, если нет ответа', 'Отсчёт от вашего сообщения.', ((rv && rv.after) || [12, 24, 36, 48, 72]).map((v) => [v, AFTER[v] || `через ${v} ч`]), rc.after_h)}
        ${radio('same', 's-rp-same', 'То же сообщение ещё раз', 'Текст вашего сообщения ещё раз.')}
        ${radio('own', 's-rp-own', 'Свой текст напоминания', 'Например: «Здравствуйте! Напомню о своём сообщении выше 🙂»')}
        <div id="s-rp-text-row">${mField('Текст напоминания', `<textarea id="s-rp-text" rows="2" maxlength="1000">${esc(rc.text || '')}</textarea>`)}</div>
        ${mSwitch('s-rp-night', rc.night, 'Не отправлять ночью', 'Если время повтора выпало на 21:00–09:00, повтор уйдёт в 09:00.')}
        ${mNumber('s-rp-limit', 'Повторов в сутки на аккаунт', 'Остальные ждут следующих суток.', rc.daily_limit, 150)}`)}
      ${mCard('Как это работает', 'templates', `<p class="set-note">Повтор только один на чат. Считаются первые сообщения: из «Рассылки» и те, что вы сами написали в личный чат, где клиент ещё не писал. Только отправленные после включения автоповтора: старые чаты не трогаются. Чат, где клиент уже ответил, не трогается никогда.</p>
        <p class="set-note">Hivo Space должен быть запущен (окно можно свернуть). Если компьютер был выключен, когда подошло время, повтор уйдёт при следующем запуске, но только если опоздал не больше чем на 3 суток.</p>`)}
    </div>
    <div id="mod-p-wait" role="tabpanel" aria-labelledby="mod-t-wait" hidden>
      ${mCard('', '', '<p class="set-note">Чаты, где клиент пока не ответил на ваше сообщение. «Не повторять» — повтор в этом чате отменяется.</p><div id="mod-waiting" role="list" aria-label="Чаты, которые ждут повтора"></div>')}
    </div>
    <div id="mod-p-log" role="tabpanel" aria-labelledby="mod-t-log" hidden>
      ${mCard('', '', '<div id="mod-journal" role="list" aria-label="Действия автоповтора"></div><button type="button" class="link-btn mod-clear" id="mod-clear" hidden>Очистить журнал</button>')}
    </div></div>`;
  modTabs(body, [['set', 'Настройки'], ['wait', 'Ждут повтора'], ['log', 'Журнал']]);
  const limit = () => Math.min(150, Math.max(1, parseInt($('#s-rp-limit').value, 10) || 30));
  const config = () => ({ ...rc, enabled: $('#s-rp').checked, after_h: Number($('#s-rp-after').value), what: $('#s-rp-own').checked ? 'own' : 'same', text: $('#s-rp-text').value,
    night: $('#s-rp-night').checked, daily_limit: limit(), accounts: [...acc] });
  const save = modSaver('repeat_set', config);
  saveOnDismiss = () => save();
  const n = () => state.accounts.filter((a) => acc.has(a.id)).length;
  function paint() {
    const on = $('#s-rp').checked;
    $('#s-rp-sum').textContent = !on ? 'Выключен: повторы никому не отправляются.' : !n() ? 'Включён, но не выбран ни один аккаунт.' : `Включён: повтор ${AFTER[$('#s-rp-after').value] || ''}, если клиент не ответил.`;
    $('#s-rp-text-row').hidden = !$('#s-rp-own').checked;
    modAccounts($('#s-rp-acc'), {
      name: 'Автоповтор в аккаунте', on: (id) => on && acc.has(id), count: (id) => `${log.repeat_sent[id] || 0} / ${limit()}`,
      status: (id, x) => { const w = log.waiting.filter((c) => c.account === id).length; return !x ? ['выключен', 'off'] : [w ? `ждут повтора: ${w}` : 'ждёт новых сообщений', 'ok']; },
      set: (id, v) => { if (v && !$('#s-rp').checked) { $('#s-rp').checked = true; acc.clear(); } v ? acc.add(id) : acc.delete(id); paint(); save(); } });
    $('#s-rp-acc-note').textContent = on && n() ? 'Справа повторов за сегодня и лимит.' : 'Включите автоповтор для нужных аккаунтов.';
  }
  function paintLog(l) {
    log = l;
    drawList('#mod-waiting', l.waiting.map((c) => { const a = accOf(c.account); return `<div class="mod-chat" role="listitem"><span class="af-ava" style="background:${esc(a.color)}">${esc(initials(c.chat))}</span>
      <span class="af-txt"><b>${esc(c.chat)}</b><small>${esc(a.name)} · ${leftOf(c.until)}, ${dayOf(c.until)} в ${hmOf(c.until)}</small><small>Вы, ${dayOf(c.at)} в ${hmOf(c.at)}: ${esc(c.text)}</small></span>
      <button type="button" class="btn small" data-act="cancel" data-acc="${esc(c.account)}" data-chat="${esc(c.chat)}" aria-label="Не повторять: ${esc(c.chat)}">Не повторять</button></div>`; }).join(''), 'Сейчас никто не ждёт повтора.');
    drawList('#mod-journal', journalHtml(l.repeat), 'Пока пусто: здесь появятся отправленные и отменённые повторы.');
    $('#mod-clear').hidden = !l.repeat.length;
    tabCount('wait', l.waiting.length);
    paint();
  }
  const tick = modFollow('repeat', paintLog);
  body.querySelector('#mod-p-wait').onclick = (e) => { const b = e.target.closest('[data-act]'); if (b) modAct(b.dataset.act, b.dataset.acc, b.dataset.chat, tick); };
  confirmClick($('#mod-clear'), () => modAct('clear_repeat', '', '', tick));
  // switching it off forgets who waits (repeat_set): asked first
  $('#s-rp').onchange = async () => {
    const sw = $('#s-rp');
    if (!sw.checked && log.waiting.length && !sw.dataset.sure) {
      sw.checked = true; sw.dataset.sure = '1'; setTimeout(() => delete sw.dataset.sure, 5000);
      toast(`Повтора ждут чатов: ${log.waiting.length}. Выключите ещё раз, чтобы отменить их повторы`); return;
    }
    if (sw.checked && !n()) state.accounts.forEach((a) => acc.add(a.id));
    paint(); await save(); tick();
  };
  for (const q of ['#s-rp-after', '#s-rp-same', '#s-rp-own', '#s-rp-text', '#s-rp-night']) $(q).onchange = () => { paint(); save().then(tick); };
  $('#s-rp-limit').onchange = () => { $('#s-rp-limit').value = limit(); paint(); save(); };
  paint();
  await tick();
}
