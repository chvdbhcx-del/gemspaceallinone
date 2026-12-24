// «Черновик»: the round button above all programs (draft.rs). A click opens or closes the notes, a drag moves it.
const { invoke } = window.__TAURI__.core;
const { Menu } = window.__TAURI__.menu;
const { getCurrentWindow } = window.__TAURI__.window;
const bubble = document.getElementById('bubble');

// mouse events, not pointer ones: after a drag the page may believe the button is still held, and then the next
// press is a mousedown without a pointerdown
let from = null, dragged = false;
bubble.addEventListener('mousedown', (e) => { dragged = false; from = e.button === 0 ? { x: e.screenX, y: e.screenY } : null; });
// (on the window: a quick hand is off the round button before the page hears of the first move)
window.addEventListener('mousemove', (e) => {
  if (!from || !(e.buttons & 1) || Math.hypot(e.screenX - from.x, e.screenY - from.y) < 5) return;
  from = null;
  dragged = true; // from here Windows moves the window and keeps the mouse: no click follows, or a late one
  getCurrentWindow().startDragging();
});
window.addEventListener('mouseup', () => { from = null; });
bubble.addEventListener('click', () => {
  if (dragged) { dragged = false; return; }
  invoke('draft_toggle').catch(console.error);
});

let menu = null; // stays referenced until it is used, or its click can be lost
document.addEventListener('contextmenu', async (e) => {
  e.preventDefault();
  const here = await invoke('draft_here');
  menu = await Menu.new({ items: [
    { id: 'toggle', text: t('Открыть или закрыть черновик'), action: () => invoke('draft_toggle').catch(console.error) },
    { id: 'lang', text: DRAFT_LANG === 'ru' ? 'Language: English' : 'Язык: русский', action: () => {
      localStorage.setItem('draft-lang', DRAFT_LANG === 'ru' ? 'en' : 'ru');
      location.reload();
    } },
    { id: 'here', text: t('Показывать только в Hivo Space'), checked: here, action: () => invoke('draft_here', { on: !here }).catch(console.error) },
    { item: 'Separator' },
    { id: 'off', text: t('Скрыть значок (вернуть: Настройки → Общие)'), action: () => invoke('draft_bubble_off') },
  ] });
  await menu.popup();
});
