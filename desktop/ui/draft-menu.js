// The right-click menu of the round button of «Черновик», in a small window of its own (draft.rs, draft_menu).
const { invoke } = window.__TAURI__.core;
const { listen } = window.__TAURI__.event;
const $ = (id) => document.getElementById(id);
const items = [...document.querySelectorAll('#card button')];
const close = () => invoke('draft_menu', { show: false }).catch(console.error);

function draw({ open, here, esc }) {
  $('toggle').querySelector('span').textContent = t(open ? 'Закрыть черновик' : 'Открыть черновик');
  $('here').setAttribute('aria-checked', here);
  $('esc').setAttribute('aria-checked', esc);
}
for (const b of document.querySelectorAll('.seg b')) b.classList.toggle('on', b.dataset.l === DRAFT_LANG);

// each time it is shown: the items as they are now, none chosen, the card grows in again
async function show() {
  if (document.activeElement) document.activeElement.blur();
  $('card').classList.remove('in');
  void $('card').offsetWidth;
  $('card').classList.add('in');
  draw(await invoke('draft_menu'));
}

$('toggle').onclick = () => { close(); invoke('draft_toggle').catch(console.error); };
for (const id of ['here', 'esc']) $(id).onclick = async () => {
  const on = $(id).getAttribute('aria-checked') !== 'true';
  await invoke('draft_set', { [id]: on });
  $(id).setAttribute('aria-checked', on);
};
$('lang').onclick = () => {
  localStorage.setItem('draft-lang', DRAFT_LANG === 'ru' ? 'en' : 'ru'); // the other windows hear of it, too
  location.reload();
};
$('off').onclick = () => { close(); invoke('draft_bubble_off').catch(console.error); };

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') return close();
  const i = items.indexOf(document.activeElement), down = e.key === 'ArrowDown';
  if (!down && e.key !== 'ArrowUp') return;
  e.preventDefault();
  items[i < 0 ? (down ? 0 : items.length - 1) : (i + (down ? 1 : items.length - 1)) % items.length].focus();
});
document.addEventListener('contextmenu', (e) => e.preventDefault());
window.addEventListener('blur', close); // a click anywhere else
listen('draft-menu', () => show().catch(console.error));
show().catch(console.error);
