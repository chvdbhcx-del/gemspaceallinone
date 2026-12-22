// «Блокировка»: the card in the settings that sets, changes and removes the password (lock.rs keeps only its
// hash), and the button with the padlock on the rail. app.js, loaded after this
// file, calls lockCard, bindLockCard and paintLock.
const LOCK_PATH = 'M12 17a2 2 0 1 0 0-4 2 2 0 0 0 0 4zm6-9h-1V6A5 5 0 0 0 7 6v2H6a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V10a2 2 0 0 0-2-2zM9 6a3 3 0 0 1 6 0v2H9zm9 14H6V10h12z';
const LOCK_AUTO = [[0, 'Никогда'], [1, '1\u00a0мин'], [5, '5\u00a0мин'], [15, '15\u00a0мин'], [60, '1\u00a0ч'], [240, '4\u00a0ч']];

const { lockCard, bindLockCard, paintLock } = (() => {
  const MIN = 4;
  const TITLES = { current: 'Текущий пароль', fresh: 'Новый пароль', again: 'Повторите пароль' };
  const FORGOT = 'Забытый пароль не восстановить: тогда придётся удалить файл lock.json в папке данных Hivo Space.';

  // One dialog for the three: the fields it asks for, then `send`. It stays open while the answer is an error.
  function ask({ title, text = '', ok, fields, send, danger = false }) {
    const d = document.createElement('dialog');
    d.className = 'hv-dialog lk-dialog';
    d.setAttribute('aria-labelledby', 'ls-title');
    d.innerHTML = `<form><h3 id="ls-title">${esc(title)}</h3>${text ? `<p>${esc(text)}</p>` : ''}<div class="ls-f"></div><p class="hv-pass-note" role="alert"></p>
      <div class="hv-dialog-btns"><button type="button" class="btn ghost">Отмена</button><button class="btn ${danger ? 'danger-fill' : 'primary'} ls-ok">${esc(ok)}</button></div></form>`;
    const note = d.querySelector('.hv-pass-note'), yes = d.querySelector('.ls-ok');
    const f = {};
    for (const k of fields) {
      f[k] = hvPass(k === 'fresh' && !fields.includes('current') ? 'Пароль' : TITLES[k], { auto: k === 'current' ? 'current-password' : 'new-password' });
      d.querySelector('.ls-f').append(f[k].el);
    }
    const fail = (field, msg) => {
      note.textContent = msg;
      note.classList.add('bad');
      for (const k of fields) f[k].input.removeAttribute('aria-invalid');
      f[field].input.setAttribute('aria-invalid', 'true');
      hvPassShake(f[field].input);
      f[field].input.focus();
    };
    let closing = false;
    const close = async () => {
      if (closing) return;
      closing = true;
      d.classList.add('leaving');
      await wait(150);
      d.close();
      d.remove();
    };
    d.querySelector('.ghost').onclick = close;
    // the keys are the dialog's here, not those of the settings under it (app.js: Esc closes them)
    d.addEventListener('keydown', (e) => e.stopPropagation());
    d.addEventListener('cancel', (e) => { e.preventDefault(); close(); });
    d.addEventListener('input', () => { note.textContent = ''; note.classList.remove('bad'); });
    d.querySelector('form').addEventListener('submit', async (e) => {
      e.preventDefault();
      if (yes.disabled) return;
      const v = (k) => (f[k] ? f[k].input.value : '');
      if (f.current && !v('current')) return fail('current', 'Введите текущий пароль');
      if (f.fresh && [...v('fresh')].length < MIN) return fail('fresh', `Не короче ${MIN} символов`);
      if (f.again && v('fresh') !== v('again')) return fail('again', 'Пароли не совпадают');
      yes.disabled = true;
      yes.setAttribute('aria-busy', 'true');
      try {
        await send({ current: v('current'), password: v('fresh') });
        close();
      } catch (err) {
        fail(f.current ? 'current' : 'fresh', hvPassError(err));
      } finally {
        yes.disabled = false;
        yes.removeAttribute('aria-busy');
      }
    });
    document.body.append(d);
    d.showModal();
    f[fields[0]].input.focus();
  }

  const lockCard = () => `<div class="set-label" id="set-lock">Блокировка</div>
      <div class="af-card set-card" id="s-lock">
        <div class="set-row"><span class="af-ic">${icon(LOCK_PATH)}</span><span class="af-txt"><b>Пароль на Hivo Space</b><small>${nb('Экран с паролем при запуске, по кнопке с замком и когда вас долго нет. Аккаунты при этом работают, а уведомления приходят без имён и текста. Это блокировка экрана: данные Gem Space на диске она не шифрует')}</small></span>
          <button class="btn small" id="s-lock-set">Задать</button></div>
        <div id="s-lock-on" hidden>
          <div class="set-row set-col"><div class="set-head"><span class="af-ic">${icon(CLOCK_PATH)}</span><span class="af-txt"><b>Автоблокировка</b><small>${nb('Через сколько времени без окна Hivo Space перед глазами')}</small></span></div>
            <div class="seg" id="s-lock-auto" role="radiogroup" aria-label="Автоблокировка">${LOCK_AUTO.map(([v, t]) => `<button type="button" role="radio" data-v="${v}" class="${v === ((state.lock || {}).auto || 0) ? 'on' : ''}">${t}</button>`).join('')}<span class="seg-pill"></span></div></div>
          <div class="set-row set-btns"><button class="btn small" id="s-lock-now">Заблокировать</button><button class="btn small" id="s-lock-change">Сменить пароль</button><button class="btn small ghost" id="s-lock-off">Выключить</button></div>
        </div>
      </div>`;

  // The state comes a moment after the command's answer: the card is drawn at once.
  const now = (on) => { state.lock = { on, auto: on ? (state.lock || {}).auto || 0 : 0 }; paintLock(); };

  function bindLockCard() {
    $('#s-lock-set').onclick = () => ask({ title: 'Пароль на Hivo Space', text: FORGOT, ok: 'Сохранить', fields: ['fresh', 'again'],
      send: async ({ password }) => { await invoke('lock_set', { password, current: '' }); now(true); toast('Блокировка включена', true); } });
    $('#s-lock-change').onclick = () => ask({ title: 'Сменить пароль', text: FORGOT, ok: 'Сохранить', fields: ['current', 'fresh', 'again'],
      send: async ({ password, current }) => { await invoke('lock_set', { password, current }); toast('Пароль изменён', true); } });
    $('#s-lock-off').onclick = () => ask({ title: 'Выключить блокировку?', ok: 'Выключить', danger: true, fields: ['current'],
      send: async ({ current }) => { await invoke('lock_off', { current }); now(false); toast('Блокировка выключена', true); } });
    $('#s-lock-now').onclick = () => invoke('lock_now').catch(alertErr);
    $('#s-lock-auto').addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (b) invoke('lock_auto', { minutes: Number(b.dataset.v) }).catch(alertErr);
    });
    paintLock();
  }

  /** The rail's button and, while the settings are open, their card. */
  function paintLock() {
    const on = !!(state.lock && state.lock.on);
    $('#lock').hidden = !on;
    if (!$('#s-lock')) return;
    $('#s-lock-on').hidden = !on;
    $('#s-lock-set').hidden = on;
    if (on) segPill($('#s-lock-auto')); // measured only now: a hidden control has no width
  }

  return { lockCard, bindLockCard, paintLock };
})();
