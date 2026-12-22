// «Блокировка»: a password field with «Показать», used by the lock page (lock.js) and the settings (lockset.js),
// the same as in Hivo WA and Hivo Max.
const EYE_OPEN = '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/>';
const EYE_SHUT = '<path d="M4 4l16 16"/><path d="M9.9 5.8A9 9 0 0 1 12 5.5c6 0 9.5 6.5 9.5 6.5a17 17 0 0 1-2.9 3.6M6.2 7.6A16 16 0 0 0 2.5 12S6 18.5 12 18.5a9 9 0 0 0 4-.9"/><path d="M10 10a3 3 0 0 0 4 4"/>';

window.hvPass = (label, { auto = 'current-password' } = {}) => {
  const el = document.createElement('label');
  el.className = 'hv-pass';
  el.innerHTML = `<span></span><span class="hv-pass-box"><input type="password" autocomplete="${auto}" maxlength="128" spellcheck="false"><button type="button" aria-pressed="false"></button></span>`;
  el.firstChild.textContent = label;
  const input = el.querySelector('input'), eye = el.querySelector('button');
  const draw = () => {
    const open = input.type === 'text';
    eye.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${open ? EYE_SHUT : EYE_OPEN}</svg>`;
    eye.title = open ? 'Скрыть пароль' : 'Показать пароль';
    eye.setAttribute('aria-label', eye.title);
    eye.setAttribute('aria-pressed', String(open));
  };
  eye.addEventListener('click', (e) => { e.preventDefault(); input.type = input.type === 'text' ? 'password' : 'text'; draw(); input.focus(); });
  draw();
  return { el, input };
};

// The answer of the app to a password: «wait:N» = too many wrong ones, N seconds left.
window.hvPassWait = (e) => { const m = /^wait:(\d+)$/.exec(String(e)); return m ? Number(m[1]) : 0; };
window.hvPassError = (e) => { const n = hvPassWait(e); return n ? `Слишком много попыток, подождите ${n} с` : String(e); };
window.hvPassShake = (input) => {
  const box = input.parentElement;
  box.classList.remove('shake');
  void box.offsetWidth; // the animation starts anew
  box.classList.add('shake');
};
