// «Черновик»: the round button above all programs (draft.rs). A click opens or closes the notes, a drag moves it.
const { invoke } = window.__TAURI__.core;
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

document.addEventListener('contextmenu', (e) => {
  e.preventDefault();
  invoke('draft_menu', { show: true }).catch(console.error);
});
// another language picked in the menu
window.addEventListener('storage', (e) => { if (e.key === 'draft-lang') location.reload(); });
