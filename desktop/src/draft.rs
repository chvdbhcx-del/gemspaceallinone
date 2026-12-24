//! «Черновик»: notes and ready texts shared by all accounts, in a window of their own above every program. A small
//! round button (BUBBLE) floats over the screen, a click opens the notes (PANEL), Esc closes them; both can be
//! dragged anywhere and come back where they were left. Kept in draft.json, attached files are copied next to it;
//! nothing is sent anywhere: a note goes to the clipboard or into the message field of the open chat.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent};
use tauri_plugin_dialog::DialogExt;

use crate::bcfiles::File;
use crate::crm::{clean_name, safe_id, TEMPLATE_MAX};
use crate::safe::Mutex;
use crate::AppState;

pub const BUBBLE: &str = "draft-bubble";
pub const PANEL: &str = "draft";
const BUBBLE_SIZE: f64 = 68.0;
/// with the 8 transparent pixels around the card (draft.css)
const PANEL_SIZE: (f64, f64) = (396.0, 576.0);
const PANEL_MIN: f64 = 336.0;
const GAP: f64 = 0.0;
const MAX_TOPICS: usize = 50;
const MAX_NOTES: usize = 2000;

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Topic {
    pub id: String,
    pub name: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Note {
    pub id: String,
    pub topic: String,
    #[serde(default)]
    pub text: String,
    /// when it was written, ms
    #[serde(default)]
    pub at: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub file: Option<File>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(default)]
pub struct Doc {
    pub topics: Vec<Topic>,
    /// oldest first
    pub notes: Vec<Note>,
}

impl Default for Doc {
    fn default() -> Self {
        let topic = |id: &str, name: &str| Topic { id: id.into(), name: name.into() };
        Doc { topics: vec![topic("texts", "⚡ Заряды"), topic("other", "📌 Разное")], notes: Vec::new() }
    }
}

impl Doc {
    /// Known topics, notes that have something in them, each id once; never without a topic. A file is only ever
    /// one of ours in `files`, whatever path the document names.
    pub fn clean(self, files: Option<&Path>) -> Doc {
        let mut topics: Vec<Topic> = Vec::new();
        for t in self.topics {
            let name = clean_name(&t.name, 40);
            if safe_id(&t.id) && !name.is_empty() && topics.len() < MAX_TOPICS && topics.iter().all(|x| x.id != t.id) {
                topics.push(Topic { id: t.id, name });
            }
        }
        if topics.is_empty() {
            topics = Doc::default().topics;
        }
        let mut seen = std::collections::HashSet::new();
        let mut notes: Vec<Note> = Vec::new();
        for mut n in self.notes {
            n.text = n.text.trim().chars().take(TEMPLATE_MAX).collect();
            n.file = n.file.and_then(|f| Some(File { path: place_of(files?, &f)?.display().to_string(), ..f }));
            if safe_id(&n.id) && (!n.text.is_empty() || n.file.is_some()) && topics.iter().any(|t| t.id == n.topic) && seen.insert(n.id.clone()) {
                notes.push(n);
            }
        }
        if notes.len() > MAX_NOTES {
            notes.drain(..notes.len() - MAX_NOTES);
        }
        Doc { topics, notes }
    }

    /// For a backup: a file stays on its computer, so only the texts go.
    fn texts(mut self) -> Doc {
        self.notes.iter_mut().for_each(|n| n.file = None);
        self.notes.retain(|n| !n.text.is_empty());
        self
    }

    /// Adds what a backup has and this computer does not; a note here by the same id stays as it is.
    fn merge(&mut self, from: Doc) {
        for t in from.topics {
            if self.topics.iter().all(|x| x.id != t.id) {
                self.topics.push(t);
            }
        }
        for n in from.notes {
            if self.notes.iter().all(|x| x.id != n.id) {
                self.notes.push(n);
            }
        }
        self.notes.sort_by_key(|n| n.at);
    }
}

/// Where the copy of a note's file is: <files>/<id>/<name>.
fn place_of(files: &Path, f: &File) -> Option<PathBuf> {
    let plain = !f.name.is_empty() && f.name != "." && f.name != ".." && !f.name.contains(['/', '\\', ':']);
    (safe_id(&f.id) && plain).then(|| files.join(&f.id).join(&f.name))
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
struct Place {
    x: i32,
    y: i32,
}

#[derive(Serialize, Deserialize, Default)]
#[serde(default)]
struct Saved {
    doc: Doc,
    bubble: Option<Place>,
    /// None: next to the button, until the user drags the window
    panel: Option<Place>,
    /// the size the user gave the window, in logical pixels
    size: Option<(f64, f64)>,
}

impl Saved {
    fn panel_size(&self) -> (f64, f64) {
        let side = |v: f64, usual: f64| if v.is_finite() { v.clamp(PANEL_MIN, 4000.0) } else { usual };
        self.size.map_or(PANEL_SIZE, |(w, h)| (side(w, PANEL_SIZE.0), side(h, PANEL_SIZE.1)))
    }
}

#[derive(Default)]
pub struct Engine {
    saved: Mutex<Saved>,
    /// draft.json is there and could not be read: it is left alone
    broken: AtomicBool,
    /// a window was dragged or resized since the last write
    moved: AtomicBool,
    /// where the app itself has just put the panel: not a place the user chose
    put: Mutex<Option<Place>>,
    /// both windows are out of sight, because another program is in front (`follow`)
    #[cfg_attr(not(windows), allow(dead_code))]
    away: AtomicBool,
    /// the windows are made one at a time
    making: Mutex<()>,
}

// ---------- draft.json ----------

fn dir(app: &AppHandle) -> Result<PathBuf, String> {
    app.path().app_data_dir().map_err(|e| e.to_string())
}

fn files_dir(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(dir(app)?.join("draft-files"))
}

fn write(app: &AppHandle) -> Result<(), String> {
    let engine = &app.state::<AppState>().draft;
    if engine.broken.load(Ordering::SeqCst) {
        return Err("Файл черновика draft.json повреждён, изменения не сохраняются".into());
    }
    let saved = engine.saved.lock().unwrap(); // held while writing: two writes never mix
    let dir = dir(app)?;
    let json = serde_json::to_vec(&*saved).map_err(|e| e.to_string())?;
    let tmp = dir.join("draft.json.tmp");
    std::fs::create_dir_all(&dir)
        .and_then(|()| std::fs::write(&tmp, json))
        .and_then(|()| std::fs::rename(&tmp, dir.join("draft.json")))
        .map_err(|e| format!("Не удалось сохранить черновик: {e}. Проверьте место на диске."))
}

/// At start: reads draft.json and removes the copies of files no note has any more.
pub fn load(app: &AppHandle) {
    let (Ok(dir), Ok(files)) = (dir(app), files_dir(app)) else { return };
    let engine = &app.state::<AppState>().draft;
    let saved = match std::fs::read(dir.join("draft.json")) {
        Ok(bytes) => match serde_json::from_slice::<Saved>(&bytes) {
            Ok(s) => s,
            Err(e) => {
                eprintln!("draft.json is broken: {e}");
                engine.broken.store(true, Ordering::SeqCst);
                return;
            }
        },
        Err(e) => {
            if e.kind() != std::io::ErrorKind::NotFound {
                eprintln!("draft.json is not read: {e}");
                engine.broken.store(true, Ordering::SeqCst);
            }
            return;
        }
    };
    let doc = saved.doc.clean(Some(&files));
    for entry in std::fs::read_dir(&files).into_iter().flatten().flatten() {
        let id = entry.file_name().to_string_lossy().into_owned();
        if safe_id(&id) && !doc.notes.iter().any(|n| n.file.as_ref().is_some_and(|f| f.id == id)) {
            let _ = std::fs::remove_dir_all(entry.path());
        }
    }
    *engine.saved.lock().unwrap() = Saved { doc, ..saved };
}

/// Every few seconds: the places of the dragged windows.
pub fn tick(app: &AppHandle) {
    if app.state::<AppState>().draft.moved.swap(false, Ordering::SeqCst) {
        if let Err(e) = write(app) {
            eprintln!("{e}");
        }
    }
}

pub fn backup(app: &AppHandle) -> Doc {
    app.state::<AppState>().draft.saved.lock().unwrap().doc.clone().texts()
}

pub fn restore(app: &AppHandle, from: Doc) -> Result<(), String> {
    app.state::<AppState>().draft.saved.lock().unwrap().doc.merge(from.clean(None));
    write(app)?;
    let _ = app.emit_to(PANEL, "draft", ());
    Ok(())
}

// ---------- the windows ----------

/// A rectangle of the screen in physical pixels: x, y, width, height.
type Area = (i32, i32, i32, i32);

/// The middle of a window of this size at `p` is on one of the screens (a monitor may be gone since).
fn on_screen(p: Place, size: (i32, i32), screens: &[Area]) -> bool {
    let (cx, cy) = (p.x + size.0 / 2, p.y + size.1 / 2);
    screens.iter().any(|s| cx >= s.0 && cx < s.0 + s.2 && cy >= s.1 && cy < s.1 + s.3)
}

/// The panel next to the button: above it if it fits, else below, right edges in line, inside the button's screen.
fn beside(button: Area, size: (i32, i32), gap: i32, screen: Area) -> Place {
    let above = button.1 - gap - size.1;
    let y = if above >= screen.1 { above } else { button.1 + button.3 + gap };
    let inside = |v: i32, from: i32, len: i32, own: i32| v.min(from + len - own).max(from);
    Place { x: inside(button.0 + button.2 - size.0, screen.0, screen.2, size.0), y: inside(y, screen.1, screen.3, size.1) }
}

fn area(m: &tauri::Monitor) -> Area {
    let w = m.work_area();
    (w.position.x, w.position.y, w.size.width as i32, w.size.height as i32)
}

fn screens(app: &AppHandle) -> Vec<(Area, f64)> {
    app.available_monitors().unwrap_or_default().iter().map(|m| (area(m), m.scale_factor())).collect()
}

fn put(w: &WebviewWindow, p: Place) {
    let _ = w.set_position(PhysicalPosition::new(p.x, p.y));
}

fn size_of(w: &WebviewWindow, scale: f64, or: (f64, f64)) -> (i32, i32) {
    w.outer_size().map(|s| (s.width as i32, s.height as i32)).unwrap_or(((or.0 * scale) as i32, (or.1 * scale) as i32))
}

fn bubble(app: &AppHandle) -> tauri::Result<WebviewWindow> {
    let engine = &app.state::<AppState>().draft;
    let _one = engine.making.lock().unwrap();
    if let Some(w) = app.get_webview_window(BUBBLE) {
        return Ok(w);
    }
    let w = WebviewWindowBuilder::new(app, BUBBLE, WebviewUrl::App("draft-bubble.html".into()))
        .title("Hivo Space")
        .inner_size(BUBBLE_SIZE, BUBBLE_SIZE)
        // without it Windows makes no window narrower than about 136 pixels (nor with it at birth: see below)
        .min_inner_size(BUBBLE_SIZE, BUBBLE_SIZE)
        .resizable(false)
        .maximizable(false)
        .minimizable(false)
        .decorations(false)
        .transparent(true)
        .shadow(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .focused(false)
        .visible(false)
        .build()?;
    // Windows asks for the least size before the window is ready to answer, so it is born 136 pixels wide
    let _ = w.set_size(tauri::LogicalSize::new(BUBBLE_SIZE, BUBBLE_SIZE));
    let screens = screens(app);
    let main = app.primary_monitor().ok().flatten().map(|m| (area(&m), m.scale_factor())).or(screens.first().copied());
    let all: Vec<Area> = screens.iter().map(|s| s.0).collect();
    let saved = engine.saved.lock().unwrap().bubble;
    let scale = main.map_or(1.0, |m| m.1);
    let size = ((BUBBLE_SIZE * scale) as i32, (BUBBLE_SIZE * scale) as i32);
    // the first time: the lower right corner, above the message field of a maximized window
    let first = main.map(|(a, k)| Place { x: a.0 + a.2 - size.0 - (24.0 * k) as i32, y: a.1 + a.3 - size.1 - (120.0 * k) as i32 });
    if let Some(p) = saved.filter(|p| on_screen(*p, size, &all)).or(first) {
        // the notes open next to it, and nothing tells about this first move
        engine.saved.lock().unwrap().bubble = Some(p);
        put(&w, p);
    }
    let app = app.clone();
    w.on_window_event(move |ev| match ev {
        WindowEvent::Moved(p) => {
            let engine = &app.state::<AppState>().draft;
            engine.saved.lock().unwrap().bubble = Some(Place { x: p.x, y: p.y });
            engine.moved.store(true, Ordering::SeqCst);
        }
        WindowEvent::CloseRequested { api, .. } => api.prevent_close(), // Alt+F4 on the button
        _ => {}
    });
    Ok(w)
}

fn panel(app: &AppHandle) -> tauri::Result<WebviewWindow> {
    let engine = &app.state::<AppState>().draft;
    let _one = engine.making.lock().unwrap();
    if let Some(w) = app.get_webview_window(PANEL) {
        return Ok(w);
    }
    let size = engine.saved.lock().unwrap().panel_size();
    let w = WebviewWindowBuilder::new(app, PANEL, WebviewUrl::App("draft.html".into()))
        .title("Hivo Space")
        .inner_size(size.0, size.1)
        .min_inner_size(PANEL_MIN, PANEL_MIN)
        .maximizable(false)
        .minimizable(false)
        .decorations(false)
        // round corners on every Windows: the page draws the card and its shadow (draft.css)
        .transparent(true)
        .shadow(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .visible(false)
        .build()?;
    let handle = app.clone();
    w.on_window_event(move |ev| match ev {
        WindowEvent::Moved(p) => {
            let engine = &handle.state::<AppState>().draft;
            let p = Place { x: p.x, y: p.y };
            // (a window being hidden may be told it moved, too)
            let shown = handle.get_webview_window(PANEL).is_some_and(|w| w.is_visible().unwrap_or(false));
            if shown && *engine.put.lock().unwrap() != Some(p) {
                engine.saved.lock().unwrap().panel = Some(p);
                engine.moved.store(true, Ordering::SeqCst);
            }
        }
        WindowEvent::Resized(px) => {
            let Some(w) = handle.get_webview_window(PANEL).filter(|w| w.is_visible().unwrap_or(false)) else { return };
            let to = px.to_logical::<f64>(w.scale_factor().unwrap_or(1.0));
            let engine = &handle.state::<AppState>().draft;
            engine.saved.lock().unwrap().size = Some((to.width, to.height));
            engine.moved.store(true, Ordering::SeqCst);
        }
        WindowEvent::CloseRequested { api, .. } => {
            api.prevent_close();
            hide(&handle);
        }
        _ => {}
    });
    Ok(w)
}

fn hide(app: &AppHandle) {
    if let Some(w) = app.get_webview_window(PANEL) {
        let _ = w.hide();
    }
}

fn open(app: &AppHandle) -> Result<(), String> {
    if crate::lock::is_locked(app) {
        return Err("Hivo Space заблокирован".into());
    }
    let w = panel(app).map_err(|e| e.to_string())?;
    let engine = &app.state::<AppState>().draft;
    let screens = screens(app);
    let all: Vec<Area> = screens.iter().map(|s| s.0).collect();
    let (chosen, button, size) = {
        let saved = engine.saved.lock().unwrap();
        (saved.panel, saved.bubble, saved.panel_size())
    };
    let chosen = chosen.filter(|p| on_screen(*p, size_of(&w, 1.0, size), &all));
    if chosen.is_none() {
        // the screen the button is on
        let at = button.and_then(|b| screens.iter().find(|s| on_screen(b, (BUBBLE_SIZE as i32, BUBBLE_SIZE as i32), &[s.0])).map(|s| (b, *s)));
        if let Some((b, (screen, k))) = at {
            let px = |v: f64| (v * k).round() as i32;
            let p = beside((b.x, b.y, px(BUBBLE_SIZE), px(BUBBLE_SIZE)), (px(size.0), px(size.1)), px(GAP), screen);
            *engine.put.lock().unwrap() = Some(p);
            put(&w, p);
        } else {
            // no button on the screen: the middle of the first one
            if let Some((s, k)) = screens.first() {
                let p = Place { x: s.0 + (s.2 - (size.0 * k) as i32) / 2, y: s.1 + (s.3 - (size.1 * k) as i32) / 2 };
                *engine.put.lock().unwrap() = Some(p);
                put(&w, p);
            }
        }
    } else if let Some(p) = chosen {
        put(&w, p);
    }
    w.show().map_err(|e| e.to_string())?;
    let _ = w.set_focus();
    Ok(())
}

/// Shows or hides the button as the settings and the lock say; a locked app shows neither window.
/// Never call it on the main thread: making a window waits for it.
pub fn sync(app: &AppHandle) {
    let locked = crate::lock::is_locked(app);
    let on = app.state::<AppState>().store.lock().unwrap().settings.draft_bubble;
    if locked {
        hide(app);
    }
    if on && !locked {
        match bubble(app) {
            Ok(w) => {
                let _ = w.show();
            }
            Err(e) => eprintln!("cannot create the draft button: {e}"),
        }
    } else if let Some(w) = app.get_webview_window(BUBBLE) {
        let _ = w.hide();
    }
}

/// Four times a second. With «Показывать только в Hivo Space» the button and the notes are out of sight while
/// another program is in front or Hivo Space is minimised. They are cloaked, not hidden: showing a hidden window
/// again would take the keyboard from the chat, and the notes stay open for when the user is back.
#[cfg(windows)]
pub fn follow(app: &AppHandle) {
    let state = app.state::<AppState>();
    let only_here = state.store.lock().unwrap().settings.draft_here;
    let was = state.draft.away.load(Ordering::SeqCst);
    if !only_here && !was {
        return;
    }
    let away = only_here
        && match (crate::main_window(app).and_then(|w| w.hwnd().ok()), front::is_ours()) {
            (Some(main), Some(ours)) => !ours || !front::on_screen(main.0 as isize),
            _ => was, // between two windows nothing is in front for a moment
        };
    state.draft.away.store(away, Ordering::SeqCst);
    // every time, not only on a change: a window may have been made since
    for w in [BUBBLE, PANEL].iter().filter_map(|l| app.get_webview_window(l)) {
        if let Ok(h) = w.hwnd() {
            front::cloak(h.0 as isize, away);
        }
    }
}

#[cfg(windows)]
mod front {
    #[link(name = "user32")]
    extern "system" {
        fn GetForegroundWindow() -> isize;
        fn GetWindowThreadProcessId(h: isize, pid: *mut u32) -> u32;
        fn IsIconic(h: isize) -> i32;
        fn IsWindowVisible(h: isize) -> i32;
    }
    #[link(name = "dwmapi")]
    extern "system" {
        fn DwmSetWindowAttribute(h: isize, attribute: u32, value: *const i32, size: u32) -> i32;
    }

    /// The window in front belongs to Hivo Space. None: no window is in front right now.
    pub fn is_ours() -> Option<bool> {
        // SAFETY: plain Win32 calls; `pid` outlives them.
        unsafe {
            let fg = GetForegroundWindow();
            let mut pid = 0;
            (fg != 0 && GetWindowThreadProcessId(fg, &mut pid) != 0).then(|| pid == std::process::id())
        }
    }

    /// Neither minimised nor in the tray.
    pub fn on_screen(h: isize) -> bool {
        // SAFETY: a stale handle only makes the calls fail.
        unsafe { IsWindowVisible(h) != 0 && IsIconic(h) == 0 }
    }

    pub fn cloak(h: isize, on: bool) {
        const DWMWA_CLOAK: u32 = 13;
        let value = i32::from(on);
        // SAFETY: a BOOL that outlives the call, and its size; a stale handle only makes it fail.
        unsafe {
            DwmSetWindowAttribute(h, DWMWA_CLOAK, &value, 4);
        }
    }
}

// ---------- commands ----------

#[tauri::command]
pub async fn draft_get(app: AppHandle) -> Doc {
    app.state::<AppState>().draft.saved.lock().unwrap().doc.clone()
}

#[tauri::command]
pub async fn draft_save(app: AppHandle, doc: Doc) -> Result<(), String> {
    let files = files_dir(&app)?;
    app.state::<AppState>().draft.saved.lock().unwrap().doc = doc.clean(Some(&files));
    write(&app)
}

/// The button: opens the notes, or closes them.
#[tauri::command]
pub async fn draft_toggle(app: AppHandle) -> Result<(), String> {
    if app.get_webview_window(PANEL).is_some_and(|w| w.is_visible().unwrap_or(false)) {
        hide(&app);
        return Ok(());
    }
    open(&app)
}

#[tauri::command]
pub async fn draft_open(app: AppHandle) -> Result<(), String> {
    open(&app)
}

/// Esc and the cross.
#[tauri::command]
pub async fn draft_hide(app: AppHandle) {
    hide(&app);
}

/// «Скрыть значок» in the button's own menu; the settings bring it back.
#[tauri::command]
pub async fn draft_bubble_off(app: AppHandle) {
    app.state::<AppState>().store.lock().unwrap().settings.draft_bubble = false;
    crate::save(&app);
    crate::publish(&app);
    sync(&app);
}

/// «Показывать только в Hivo Space» in the button's own menu: sets it, if `on` is given, and answers what it is now.
#[tauri::command]
pub async fn draft_here(app: AppHandle, on: Option<bool>) -> bool {
    if let Some(on) = on {
        app.state::<AppState>().store.lock().unwrap().settings.draft_here = on;
        crate::save(&app);
        crate::publish(&app);
    }
    app.state::<AppState>().store.lock().unwrap().settings.draft_here
}

/// «Прикрепить файл»: the files the user picks, copied into the app's folder, so a note outlives the original.
#[tauri::command]
pub async fn draft_pick(app: AppHandle, window: WebviewWindow) -> Result<Vec<File>, String> {
    let Some(picked) = app.dialog().file().set_parent(&window).blocking_pick_files() else {
        return Ok(Vec::new());
    };
    let files = files_dir(&app)?;
    let mut out = Vec::new();
    for p in picked {
        let from = p.into_path().map_err(|e| e.to_string())?;
        let f = File::at(&from)?;
        let to = place_of(&files, &f).ok_or_else(|| format!("Не подходит имя файла «{}»", f.name))?;
        std::fs::create_dir_all(files.join(&f.id))
            .and_then(|()| std::fs::copy(&from, &to))
            .map_err(|e| format!("Не удалось скопировать «{}»: {e}", f.name))?;
        out.push(File { path: to.display().to_string(), ..f });
    }
    Ok(out)
}

/// Copies the file of a note, as «Копировать» in Explorer does: Ctrl+V in a chat attaches it.
#[tauri::command]
pub async fn draft_copy_file(app: AppHandle, window: WebviewWindow, note: String) -> Result<(), String> {
    let file = app.state::<AppState>().draft.saved.lock().unwrap().doc.notes.iter().find(|n| n.id == note).and_then(|n| n.file.clone());
    let file = file.ok_or("У заметки нет файла")?;
    if !Path::new(&file.path).is_file() {
        return Err(format!("Файл «{}» не найден на этом компьютере", file.name));
    }
    copy_file(&window, &file.path)
}

/// «Вставить в чат»: puts the text into the message field of the chat open in Hivo Space, never sends it.
#[tauri::command]
pub async fn draft_insert(app: AppHandle, text: String) -> Result<(), String> {
    if crate::lock::is_locked(&app) {
        return Err("Hivo Space заблокирован".into());
    }
    crate::show_main(&app);
    crate::uncover_chat(&app).await?;
    crate::template_insert(app, None, None, text).await
}

/// The clipboard's CF_HDROP: a DROPFILES header (list at byte 20, wide characters), the path, two zeros.
#[cfg_attr(not(windows), allow(dead_code))]
fn drop_list(path: &str) -> Vec<u8> {
    let mut out = Vec::new();
    for v in [20u32, 0, 0, 0, 1] {
        out.extend(v.to_le_bytes());
    }
    for c in path.encode_utf16().chain([0, 0]) {
        out.extend(c.to_le_bytes());
    }
    out
}

#[cfg(windows)]
fn copy_file(window: &WebviewWindow, path: &str) -> Result<(), String> {
    use windows_sys::Win32::Foundation::GlobalFree;
    use windows_sys::Win32::System::DataExchange::{CloseClipboard, EmptyClipboard, OpenClipboard, SetClipboardData};
    use windows_sys::Win32::System::Memory::{GlobalAlloc, GlobalLock, GlobalUnlock, GMEM_MOVEABLE};
    const CF_HDROP: u32 = 15;
    let list = drop_list(path);
    let owner = window.hwnd().map_err(|e| e.to_string())?.0;
    // another program may hold the clipboard for a moment
    let opened = (0..10).any(|i| {
        if i > 0 {
            std::thread::sleep(std::time::Duration::from_millis(30));
        }
        // SAFETY: the handle is this app's own live window
        unsafe { OpenClipboard(owner) != 0 }
    });
    if !opened {
        return Err("Буфер обмена занят другой программой, попробуйте ещё раз".into());
    }
    // SAFETY: the clipboard is open; the block is `list.len()` bytes, filled while locked, and belongs to the
    // system once SetClipboardData took it, else it is freed here
    let ok = unsafe {
        let block = GlobalAlloc(GMEM_MOVEABLE, list.len());
        let to = if block.is_null() { std::ptr::null_mut() } else { GlobalLock(block) };
        let mut ok = false;
        if !to.is_null() {
            std::ptr::copy_nonoverlapping(list.as_ptr(), to.cast::<u8>(), list.len());
            GlobalUnlock(block);
            EmptyClipboard();
            ok = !SetClipboardData(CF_HDROP, block).is_null();
        }
        if !ok && !block.is_null() {
            GlobalFree(block);
        }
        CloseClipboard();
        ok
    };
    ok.then_some(()).ok_or_else(|| "Не удалось скопировать файл".into())
}

#[cfg(not(windows))]
fn copy_file(_window: &WebviewWindow, _path: &str) -> Result<(), String> {
    Err("Файлы копируются только в Windows".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn note(id: &str, topic: &str, text: &str) -> Note {
        Note { id: id.into(), topic: topic.into(), text: text.into(), at: 0, file: None }
    }
    fn file(id: &str, name: &str) -> File {
        File { id: id.into(), name: name.into(), mime: "application/pdf".into(), size: 1, path: "C:\\Windows\\system.ini".into() }
    }

    #[test]
    fn cleans_what_it_is_given() {
        let mut doc = Doc::default();
        doc.topics.push(Topic { id: "texts".into(), name: "twice".into() });
        doc.topics.push(Topic { id: "../x".into(), name: "bad id".into() });
        doc.notes = vec![note("a", "texts", " Привет\nвсем "), note("a", "texts", "same id"), note("b", "gone", "no topic"), note("c", "texts", "  ")];
        let doc = doc.clean(None);
        assert_eq!(doc.topics.len(), 2);
        assert_eq!(doc.notes, vec![note("a", "texts", "Привет\nвсем")]);
        assert_eq!(Doc { topics: vec![], notes: vec![] }.clean(None).topics, Doc::default().topics);
        let long = Doc { notes: vec![note("a", "texts", &"ы".repeat(5000))], ..Doc::default() }.clean(None);
        assert_eq!(long.notes[0].text.chars().count(), TEMPLATE_MAX);
    }

    #[test]
    fn a_file_is_only_ever_our_copy() {
        let dir = Path::new("files");
        let with = |f: File| Doc { notes: vec![Note { file: Some(f), ..note("a", "texts", "") }], ..Doc::default() }.clean(Some(dir));
        let ok = with(file("f1", "Прайс.pdf"));
        assert_eq!(ok.notes[0].file.as_ref().unwrap().path, dir.join("f1").join("Прайс.pdf").display().to_string());
        for bad in [file("f1", "..\\..\\x.pdf"), file("f1", ".."), file("../f", "x.pdf"), file("f1", "C:x")] {
            assert!(with(bad).notes.is_empty());
        }
    }

    #[test]
    fn backup_has_texts_and_adds_only_new_notes() {
        let mut here = Doc { notes: vec![note("a", "texts", "мой")], ..Doc::default() };
        let mut from = Doc { notes: vec![note("a", "texts", "старый"), note("b", "new", "ещё")], ..Doc::default() };
        from.topics.push(Topic { id: "new".into(), name: "Новая".into() });
        from.notes.push(Note { file: Some(file("f", "x.pdf")), ..note("c", "texts", "") });
        here.merge(from.texts());
        assert_eq!(here.notes, vec![note("a", "texts", "мой"), note("b", "new", "ещё")]);
        assert_eq!(here.topics.len(), 3);
    }

    #[test]
    fn places() {
        let screen = (0, 0, 1920, 1040);
        assert!(on_screen(Place { x: 1800, y: 900 }, (68, 68), &[screen]));
        assert!(!on_screen(Place { x: 2500, y: 900 }, (68, 68), &[screen]), "its monitor is gone");
        assert!(on_screen(Place { x: -300, y: 100 }, (68, 68), &[screen, (-1280, 0, 1280, 984)]));
        // above the button, right edges in line
        assert_eq!(beside((1800, 900, 68, 68), (380, 560), 8, screen), Place { x: 1488, y: 332 });
        // no room above: below; at the left edge it stays on the screen
        assert_eq!(beside((10, 20, 68, 68), (380, 560), 8, screen), Place { x: 0, y: 96 });
        // no room either way: inside the screen
        assert_eq!(beside((1800, 500, 68, 68), (380, 560), 8, screen).y, 480);
    }

    #[test]
    fn size_is_kept_in_bounds() {
        assert_eq!(Saved::default().panel_size(), PANEL_SIZE);
        let of = |w, h| Saved { size: Some((w, h)), ..Saved::default() }.panel_size();
        assert_eq!(of(700.0, 650.0), (700.0, 650.0));
        assert_eq!(of(5.0, 99999.0), (PANEL_MIN, 4000.0));
        // a file from before sizes
        let old: Saved = serde_json::from_str(r#"{"bubble":{"x":1,"y":2},"panel":null}"#).unwrap();
        assert_eq!(old.panel_size(), PANEL_SIZE);
    }

    #[test]
    fn clipboard_block() {
        let b = drop_list("C:\\я");
        assert_eq!(b[..4], [20, 0, 0, 0]);
        assert_eq!(b[16..20], [1, 0, 0, 0]);
        assert_eq!(b.len(), 20 + 2 * (4 + 2));
        assert_eq!(b[b.len() - 4..], [0; 4]);
    }
}
