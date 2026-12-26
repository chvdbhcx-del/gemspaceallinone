//! «Черновик»: notes and ready texts shared by all accounts, in a window of their own above every program. A small
//! round button (BUBBLE) floats over the screen, a click opens the notes (PANEL), Esc closes them; both can be
//! dragged anywhere and come back where they were left. Kept in draft.json, attached files are copied next to it;
//! nothing is sent anywhere: a note goes to the clipboard or into the message field of the open chat.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};

use base64::Engine as _;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, Webview, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent};
use tauri_plugin_dialog::DialogExt;

use crate::bcfiles::File;
use crate::crm::{clean_color, clean_name, safe_id, TEMPLATE_MAX};
use crate::safe::Mutex;
use crate::AppState;

pub const BUBBLE: &str = "draft-bubble";
pub const PANEL: &str = "draft";
/// the button's right-click menu
pub const MENU: &str = "draft-menu";
const BUBBLE_SIZE: f64 = 68.0;
/// with the 8 transparent pixels around the card (draft.css)
const PANEL_SIZE: (f64, f64) = (396.0, 576.0);
const PANEL_MIN: f64 = 336.0;
/// the menu's card, with the same 8 pixels around it
const MENU_SIZE: (f64, f64) = (362.0, 225.0);
const GAP: f64 = 0.0;
const MAX_TOPICS: usize = 50;
const MAX_NOTES: usize = 2000;
/// where «В черновик» of a message's menu puts it; made with the first one
const CHATS: (&str, &str) = ("chats", "💬 Из чатов");

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Topic {
    pub id: String,
    pub name: String,
}

/// The account and the chat a message was taken from, or the account the user chose for the note, as they were called then (`draft_get` brings the account's
/// caption up to date while it is still here).
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Source {
    pub acc: String,
    pub name: String,
    #[serde(default)]
    pub color: String,
    #[serde(default)]
    pub chat: String,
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
    /// several that were added together are one pack; draft.json of 0.1.334 and older has a single `file`
    #[serde(default, alias = "file", deserialize_with = "one_or_many", skip_serializing_if = "Vec::is_empty")]
    pub files: Vec<File>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub from: Option<Source>,
}

fn one_or_many<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Vec<File>, D::Error> {
    #[derive(Deserialize)]
    #[serde(untagged)]
    enum Files {
        Many(Vec<File>),
        One(Option<File>),
    }
    Ok(match Files::deserialize(d)? {
        Files::Many(all) => all,
        Files::One(one) => one.into_iter().collect(),
    })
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
            n.files = n.files.into_iter().filter_map(|f| Some(File { path: place_of(files?, &f)?.display().to_string(), ..f })).collect();
            n.from = n.from.filter(|s| safe_id(&s.acc) && !s.name.trim().is_empty()).map(|s| Source {
                name: clean_name(&s.name, 80),
                color: clean_color(&s.color),
                chat: clean_name(&s.chat, 80),
                acc: s.acc,
            });
            if safe_id(&n.id) && (!n.text.is_empty() || !n.files.is_empty()) && topics.iter().any(|t| t.id == n.topic) && seen.insert(n.id.clone()) {
                notes.push(n);
            }
        }
        if notes.len() > MAX_NOTES {
            notes.drain(..notes.len() - MAX_NOTES);
        }
        Doc { topics, notes }
    }

    /// Adds a message of a chat to the topic «Из чатов» (made if it is not there), and says to which topic it went.
    fn take(&mut self, mut note: Note) -> (Topic, Note) {
        let topic = match self.topics.iter().find(|t| t.id == CHATS.0) {
            Some(t) => t.clone(),
            None if self.topics.len() < MAX_TOPICS => {
                self.topics.push(Topic { id: CHATS.0.into(), name: CHATS.1.into() });
                self.topics[self.topics.len() - 1].clone()
            }
            None => self.topics[0].clone(),
        };
        note.topic = topic.id.clone();
        self.notes.push(note.clone());
        (topic, note)
    }

    /// For a backup: a file stays on its computer, so only the texts go.
    fn texts(mut self) -> Doc {
        self.notes.iter_mut().for_each(|n| n.files.clear());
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
    /// the file of a message being saved from an account's page: account -> (the page's key for it, what has come)
    taking: Mutex<HashMap<String, (String, Vec<u8>)>>,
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
        if safe_id(&id) && !doc.notes.iter().flat_map(|n| &n.files).any(|f| f.id == id) {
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
    hide_one(app, PANEL);
}

fn is_open(app: &AppHandle) -> bool {
    app.get_webview_window(PANEL).is_some_and(|w| w.is_visible().unwrap_or(false))
}

fn hide_one(app: &AppHandle, label: &str) {
    if let Some(w) = app.get_webview_window(label) {
        let _ = w.hide();
    }
}

/// The button's right-click menu: a small window of its own, because the button's window is only as big as the button.
fn menu(app: &AppHandle) -> tauri::Result<WebviewWindow> {
    let engine = &app.state::<AppState>().draft;
    let _one = engine.making.lock().unwrap();
    if let Some(w) = app.get_webview_window(MENU) {
        return Ok(w);
    }
    let w = WebviewWindowBuilder::new(app, MENU, WebviewUrl::App("draft-menu.html".into()))
        .title("Hivo Space")
        .inner_size(MENU_SIZE.0, MENU_SIZE.1)
        .resizable(false)
        .maximizable(false)
        .minimizable(false)
        .decorations(false)
        .transparent(true)
        .shadow(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .visible(false)
        .build()?;
    let handle = app.clone();
    w.on_window_event(move |ev| {
        if let WindowEvent::CloseRequested { api, .. } = ev {
            api.prevent_close();
            hide_one(&handle, MENU);
        }
    });
    Ok(w)
}

/// The screen the button is on, with its scale, and where the button is on it.
fn button_on(app: &AppHandle, screens: &[(Area, f64)]) -> Option<(Area, Area, f64)> {
    let b = app.state::<AppState>().draft.saved.lock().unwrap().bubble?;
    let (screen, k) = *screens.iter().find(|s| on_screen(b, (BUBBLE_SIZE as i32, BUBBLE_SIZE as i32), &[s.0]))?;
    let side = (BUBBLE_SIZE * k).round() as i32;
    Some(((b.x, b.y, side, side), screen, k))
}

fn open(app: &AppHandle) -> Result<(), String> {
    if crate::lock::is_locked(app) {
        return Err("Hivo Space заблокирован".into());
    }
    let w = panel(app).map_err(|e| e.to_string())?;
    let engine = &app.state::<AppState>().draft;
    let screens = screens(app);
    let all: Vec<Area> = screens.iter().map(|s| s.0).collect();
    let (chosen, size) = {
        let saved = engine.saved.lock().unwrap();
        (saved.panel, saved.panel_size())
    };
    let chosen = chosen.filter(|p| on_screen(*p, size_of(&w, 1.0, size), &all));
    if chosen.is_none() {
        if let Some((button, screen, k)) = button_on(app, &screens) {
            let px = |v: f64| (v * k).round() as i32;
            let p = beside(button, (px(size.0), px(size.1)), px(GAP), screen);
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
        hide_one(app, MENU);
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

/// «Esc всегда закрывает черновик»: while the notes are open and Hivo Space's own window has the keyboard, Esc is
/// taken before the chat gets it, and closes the notes. (In the notes themselves Esc is their page's.) It is a
/// thread of its own, because Windows tells of such a key only the thread that asked for it.
#[cfg(windows)]
pub fn esc_closes(app: &AppHandle) {
    let on = app.state::<AppState>().store.lock().unwrap().settings.draft_esc && is_open(app);
    let main = crate::main_window(app).and_then(|w| w.hwnd().ok()).map(|h| h.0 as isize);
    front::take_esc(on && main.is_some_and(front::has_keyboard));
    if front::wait_esc(100) && is_open(app) {
        hide(app);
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
        fn RegisterHotKey(h: isize, id: i32, modifiers: u32, key: u32) -> i32;
        fn UnregisterHotKey(h: isize, id: i32) -> i32;
        fn MsgWaitForMultipleObjects(n: u32, handles: *const isize, all: i32, ms: u32, wake: u32) -> u32;
        fn PeekMessageW(msg: *mut Msg, h: isize, from: u32, to: u32, remove: u32) -> i32;
        fn PostMessageW(h: isize, message: u32, wparam: usize, lparam: isize) -> i32;
        fn GetAsyncKeyState(key: i32) -> i16;
        fn GetSystemMetrics(index: i32) -> i32;
        fn GetCursorPos(point: *mut [i32; 2]) -> i32;
        fn ReleaseCapture() -> i32;
    }

    #[repr(C)]
    #[derive(Default)]
    struct Msg {
        hwnd: isize,
        message: u32,
        wparam: usize,
        lparam: isize,
        time: u32,
        point: [i32; 2],
        private: u32,
    }

    thread_local!(static TAKEN: std::cell::Cell<bool> = const { std::cell::Cell::new(false) });
    const ESC_ID: i32 = 1;

    /// Takes Esc from every program, or gives it back; for the thread that calls it.
    pub fn take_esc(on: bool) {
        if TAKEN.get() == on {
            return;
        }
        // SAFETY: plain Win32 calls. MOD_NOREPEAT, VK_ESCAPE; another program may hold the key: tried again next time.
        TAKEN.set(unsafe { if on { RegisterHotKey(0, ESC_ID, 0x4000, 0x1B) != 0 } else { UnregisterHotKey(0, ESC_ID); false } });
    }

    /// Up to `ms` milliseconds: the taken Esc was pressed.
    pub fn wait_esc(ms: u32) -> bool {
        const QS_ALLINPUT: u32 = 0x04FF;
        const WM_HOTKEY: u32 = 0x0312;
        let mut msg = Msg::default();
        let mut pressed = false;
        // SAFETY: no handles are given (a null list of none); `msg` is a MSG that outlives the calls.
        unsafe {
            MsgWaitForMultipleObjects(0, std::ptr::null(), 0, ms, QS_ALLINPUT);
            while PeekMessageW(&mut msg, 0, 0, 0, 1) != 0 {
                pressed |= msg.message == WM_HOTKEY;
            }
        }
        pressed
    }

    /// Hands the mouse, whose button is down, to Windows: it moves the window, or resizes it by the edge `part` (HT*).
    /// Not while the button is up: the user has let go already. For the window's own thread.
    pub fn grab(h: isize, part: usize) {
        const SM_SWAPBUTTON: i32 = 23;
        const WM_NCLBUTTONDOWN: u32 = 0x00A1;
        let mut at = [0i32; 2];
        // SAFETY: plain Win32 calls; `at` is a POINT that outlives them, a stale handle only makes them fail.
        unsafe {
            // the key's state is that of the button itself, whichever the user made the main one
            let main_button = if GetSystemMetrics(SM_SWAPBUTTON) != 0 { 2 } else { 1 };
            if GetAsyncKeyState(main_button) >= 0 || GetCursorPos(&mut at) == 0 {
                return;
            }
            ReleaseCapture();
            let point = (at[0] as u16 as u32) | ((at[1] as u16 as u32) << 16);
            PostMessageW(h, WM_NCLBUTTONDOWN, part, point as i32 as isize);
        }
    }

    pub fn has_keyboard(h: isize) -> bool {
        // SAFETY: no arguments
        unsafe { GetForegroundWindow() == h }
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
    let st = app.state::<AppState>();
    let mut doc = st.draft.saved.lock().unwrap().doc.clone();
    let store = st.store.lock().unwrap();
    for s in doc.notes.iter_mut().filter_map(|n| n.from.as_mut()) {
        if let Some(a) = store.accounts.iter().find(|a| a.id == s.acc) {
            (s.name, s.color) = (a.name.clone(), a.color.clone());
        }
    }
    doc
}

/// An account a note can be given to, with its picture (a data URL).
#[derive(Serialize)]
pub struct Owner {
    acc: String,
    name: String,
    color: String,
    avatar: Option<String>,
}

/// Every account, in the order of the rail; the pictures are never kept with the notes.
#[tauri::command]
pub async fn draft_accounts(app: AppHandle) -> Vec<Owner> {
    let st = app.state::<AppState>();
    let store = st.store.lock().unwrap();
    let owner = |a: &crate::store::Account| Owner { acc: a.id.clone(), name: a.name.clone(), color: a.color.clone(), avatar: a.avatar.clone() };
    store.accounts.iter().map(owner).collect()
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
    if is_open(&app) {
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

/// What Windows calls the part of a window the mouse took (HT*): its title, or the edge of this name.
#[cfg_attr(not(windows), allow(dead_code))]
fn part_of(side: Option<&str>) -> Option<usize> {
    Some(match side {
        None => 2,
        Some("West") => 10,
        Some("East") => 11,
        Some("North") => 12,
        Some("NorthWest") => 13,
        Some("NorthEast") => 14,
        Some("South") => 15,
        Some("SouthWest") => 16,
        Some("SouthEast") => 17,
        Some(_) => return None,
    })
}

/// The button or the notes, taken by the mouse: moves its window, or resizes it by the edge `side`. Not Tauri's
/// startDragging: when the mouse is let go before Windows begins, Tauri's (tao 0.37) goes on believing the window is
/// being dragged and ignores every later drag and resize until a restart. Not async: it has to be on the main thread.
#[tauri::command]
pub fn draft_drag(window: WebviewWindow, side: Option<String>) -> Result<(), String> {
    let part = part_of(side.as_deref()).ok_or("no such edge")?;
    #[cfg(windows)]
    front::grab(window.hwnd().map_err(|e| e.to_string())?.0 as isize, part);
    #[cfg(not(windows))]
    let _ = (window, part);
    Ok(())
}

#[derive(Serialize)]
pub struct MenuState {
    /// the notes are open
    open: bool,
    here: bool,
    esc: bool,
}

/// The button's right-click menu: `show` opens or closes it; answers what its items say.
#[tauri::command]
pub async fn draft_menu(app: AppHandle, show: Option<bool>) -> Result<MenuState, String> {
    match show {
        Some(true) if !crate::lock::is_locked(&app) => {
            let w = menu(&app).map_err(|e| e.to_string())?;
            if let Some((button, screen, k)) = button_on(&app, &screens(&app)) {
                let px = |v: f64| (v * k).round() as i32;
                put(&w, beside(button, (px(MENU_SIZE.0), px(MENU_SIZE.1)), 0, screen));
            }
            let _ = app.emit_to(MENU, "draft-menu", ());
            w.show().map_err(|e| e.to_string())?;
            let _ = w.set_focus();
        }
        Some(_) => hide_one(&app, MENU),
        None => {}
    }
    let open = is_open(&app);
    let st = app.state::<AppState>();
    let s = &st.store.lock().unwrap().settings;
    Ok(MenuState { open, here: s.draft_here, esc: s.draft_esc })
}

/// «Скрыть значок» in the button's own menu; the settings bring it back.
#[tauri::command]
pub async fn draft_bubble_off(app: AppHandle) {
    app.state::<AppState>().store.lock().unwrap().settings.draft_bubble = false;
    crate::save(&app);
    crate::publish(&app);
    sync(&app);
}

/// The switches in the button's own menu: «Показывать только в Hivo Space» and «Esc всегда закрывает черновик».
#[tauri::command]
pub async fn draft_set(app: AppHandle, here: Option<bool>, esc: Option<bool>) {
    {
        let st = app.state::<AppState>();
        let mut store = st.store.lock().unwrap();
        let s = &mut store.settings;
        (s.draft_here, s.draft_esc) = (here.unwrap_or(s.draft_here), esc.unwrap_or(s.draft_esc));
    }
    crate::save(&app);
    crate::publish(&app);
}

/// What an account's page hands over for «В черновик». A file comes first, in base64 parts with one `key`; the last
/// call has no `part` and names it.
#[derive(Deserialize, Default)]
#[serde(default)]
pub struct Taken {
    key: String,
    part: Option<String>,
    text: String,
    chat: String,
    /// '' = no file
    name: String,
}

/// A file name Windows takes, whatever the message says; its extension stays.
fn plain_name(name: &str) -> String {
    let name: String = name.chars().map(|c| if c.is_control() || "\\/:*?\"<>|".contains(c) { '_' } else { c }).collect();
    let name = name.trim().trim_matches('.').trim();
    let (stem, ext) = match name.rsplit_once('.') {
        Some((s, e)) if !s.trim().is_empty() && e.chars().count() <= 10 => (s, format!(".{e}")),
        _ => (name, String::new()),
    };
    let stem = clean_name(stem, 100);
    // names Windows keeps for devices
    let device = ["CON", "PRN", "AUX", "NUL"].iter().any(|d| stem.eq_ignore_ascii_case(d))
        || (stem.len() == 4 && stem.is_ascii() && ["COM", "LPT"].iter().any(|d| stem[..3].eq_ignore_ascii_case(d)));
    match stem.as_str() {
        "" => format!("file{ext}"),
        _ if device => format!("_{stem}{ext}"),
        _ => format!("{stem}{ext}"),
    }
}

/// Writes a file that came as bytes into the app's folder, where the files of the notes are.
fn keep_file(app: &AppHandle, name: &str, bytes: &[u8]) -> Result<File, String> {
    let (id, name) = (crate::store::new_id(), plain_name(name));
    let dir = files_dir(app)?.join(&id);
    let to = dir.join(&name);
    std::fs::create_dir_all(&dir).and_then(|()| std::fs::write(&to, bytes)).map_err(|e| format!("Не удалось сохранить «{name}»: {e}"))?;
    Ok(File { id, ..File::at(&to)? })
}

/// «В черновик» in the menu of a message (shared/forward.js): keeps it in the topic «Из чатов» with the account it
/// came from. Answers with the topic's name.
#[tauri::command]
pub async fn acc_draft(app: AppHandle, webview: Webview, item: Taken) -> Result<String, String> {
    let st = app.state::<AppState>();
    let acc = crate::id_of(webview.label()).unwrap_or_default().to_string();
    let (name, color) =
        st.store.lock().unwrap().accounts.iter().find(|a| a.id == acc).map(|a| (a.name.clone(), a.color.clone())).ok_or("Аккаунт не найден")?;
    if crate::lock::is_locked(&app) {
        return Err("Hivo Space заблокирован".into());
    }
    if let Some(part) = item.part {
        let bytes = base64::engine::general_purpose::STANDARD.decode(part).map_err(|e| e.to_string())?;
        let mut all = st.draft.taking.lock().unwrap();
        let now = all.entry(acc.clone()).or_default();
        if now.0 != item.key {
            *now = (item.key, Vec::new());
        }
        if (now.1.len() + bytes.len()) as u64 > crate::bcfiles::MAX_FILE {
            all.remove(&acc);
            return Err("Файл больше 30 МБ".into());
        }
        now.1.extend(bytes);
        return Ok(String::new());
    }
    let file = if item.name.is_empty() {
        None
    } else {
        let (_, bytes) = st.draft.taking.lock().unwrap().remove(&acc).filter(|t| t.0 == item.key && !t.1.is_empty()).ok_or("Файл не получен")?;
        Some(keep_file(&app, &item.name, &bytes)?)
    };
    let note = Note {
        id: crate::store::new_id(),
        topic: CHATS.0.into(),
        text: item.text.trim().chars().take(TEMPLATE_MAX).collect(),
        at: crate::feed::now_ms(),
        files: file.into_iter().collect(),
        from: Some(Source { acc, name, color, chat: clean_name(&item.chat, 80) }),
    };
    if note.text.is_empty() && note.files.is_empty() {
        return Err("В сообщении нечего сохранить".into());
    }
    let (topic, note) = st.draft.saved.lock().unwrap().doc.take(note);
    if let Err(e) = write(&app) {
        st.draft.saved.lock().unwrap().doc.notes.retain(|n| n.id != note.id);
        return Err(e);
    }
    let _ = app.emit_to(PANEL, "draft-add", serde_json::json!({ "topic": topic, "note": note }));
    Ok(topic.name)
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

/// A picture or a file pasted into the notes (Ctrl+V): its bytes are the body, its name is in the header `name`
/// (UTF-8 in base64, as a header has only Latin letters).
#[tauri::command]
pub async fn draft_put(app: AppHandle, request: tauri::ipc::Request<'_>) -> Result<File, String> {
    let name = request.headers().get("name").and_then(|v| base64::engine::general_purpose::STANDARD.decode(v.as_bytes()).ok());
    let name = name.and_then(|v| String::from_utf8(v).ok()).unwrap_or_default();
    let bytes = match request.body() {
        tauri::ipc::InvokeBody::Raw(b) => b.clone(),
        // the way Tauri falls back to when its own protocol does not answer
        tauri::ipc::InvokeBody::Json(v) => serde_json::from_value(v.clone()).map_err(|_| "Файл не получен")?,
    };
    if bytes.is_empty() {
        return Err(format!("Файл «{name}» пустой"));
    }
    if bytes.len() as u64 > crate::bcfiles::MAX_FILE {
        return Err(format!("Файл «{name}» больше 30 МБ"));
    }
    keep_file(&app, &name, &bytes)
}

/// The bytes of a note's picture, for its small copy in the list.
#[tauri::command]
pub async fn draft_file(app: AppHandle, id: String) -> Result<tauri::ipc::Response, String> {
    let file = app.state::<AppState>().draft.saved.lock().unwrap().doc.notes.iter().flat_map(|n| &n.files).find(|f| f.id == id).cloned();
    let file = file.ok_or("У заметки нет файла")?;
    std::fs::read(&file.path).map(tauri::ipc::Response::new).map_err(|_| missing(&file))
}

fn missing(f: &File) -> String {
    format!("Файл «{}» не найден на этом компьютере", f.name)
}

/// The files of these notes, in the order given; each is still where it was put.
fn files_of(app: &AppHandle, notes: &[String]) -> Result<Vec<File>, String> {
    let st = app.state::<AppState>();
    let files: Vec<File> = {
        let saved = st.draft.saved.lock().unwrap();
        notes.iter().filter_map(|id| saved.doc.notes.iter().find(|n| n.id == *id)).flat_map(|n| n.files.clone()).collect()
    };
    match files.iter().find(|f| !Path::new(&f.path).is_file()) {
        Some(f) => Err(missing(f)),
        None => Ok(files),
    }
}

/// Copies the files of a note, as «Копировать» in Explorer does: Ctrl+V in a chat attaches them.
#[tauri::command]
pub async fn draft_copy_file(app: AppHandle, window: WebviewWindow, note: String) -> Result<(), String> {
    let files = files_of(&app, &[note])?;
    if files.is_empty() {
        return Err("У заметки нет файла".into());
    }
    copy_files(&window, &files.iter().map(|f| f.path.as_str()).collect::<Vec<_>>())
}

/// «Вставить в чат»: puts the text into the message field of the chat open in Hivo Space, and the files of `notes`,
/// all together, into Gem Space's own window for sending files, where the text is their caption. Never sends.
#[tauri::command]
pub async fn draft_insert(app: AppHandle, text: String, notes: Vec<String>) -> Result<(), String> {
    if crate::lock::is_locked(&app) {
        return Err("Hivo Space заблокирован".into());
    }
    let files = files_of(&app, &notes)?;
    if files.iter().map(|f| f.size).sum::<u64>() > crate::bcfiles::MAX_ALL {
        return Err("Все файлы вместе больше 100 МБ".into());
    }
    crate::show_main(&app);
    crate::uncover_chat(&app).await?;
    if !text.trim().is_empty() {
        crate::template_insert(app.clone(), None, None, text).await?;
    }
    if files.is_empty() {
        return Ok(());
    }
    crate::files_insert(&app, &files).await
}

/// The clipboard's CF_HDROP: a DROPFILES header (list at byte 20, wide characters), each path with a zero after it, one more zero.
#[cfg_attr(not(windows), allow(dead_code))]
fn drop_list(paths: &[&str]) -> Vec<u8> {
    let mut out = Vec::new();
    for v in [20u32, 0, 0, 0, 1] {
        out.extend(v.to_le_bytes());
    }
    for c in paths.iter().flat_map(|p| p.encode_utf16().chain([0])).chain([0]) {
        out.extend(c.to_le_bytes());
    }
    out
}

#[cfg(windows)]
fn copy_files(window: &WebviewWindow, paths: &[&str]) -> Result<(), String> {
    use windows_sys::Win32::Foundation::GlobalFree;
    use windows_sys::Win32::System::DataExchange::{CloseClipboard, EmptyClipboard, OpenClipboard, SetClipboardData};
    use windows_sys::Win32::System::Memory::{GlobalAlloc, GlobalLock, GlobalUnlock, GMEM_MOVEABLE};
    const CF_HDROP: u32 = 15;
    let list = drop_list(paths);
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
fn copy_files(_window: &WebviewWindow, _paths: &[&str]) -> Result<(), String> {
    Err("Файлы копируются только в Windows".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn note(id: &str, topic: &str, text: &str) -> Note {
        Note { id: id.into(), topic: topic.into(), text: text.into(), at: 0, files: vec![], from: None }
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
        let with = |f: File| Doc { notes: vec![Note { files: vec![f], ..note("a", "texts", "") }], ..Doc::default() }.clean(Some(dir));
        let ok = with(file("f1", "Прайс.pdf"));
        assert_eq!(ok.notes[0].files[0].path, dir.join("f1").join("Прайс.pdf").display().to_string());
        for bad in [file("f1", "..\\..\\x.pdf"), file("f1", ".."), file("../f", "x.pdf"), file("f1", "C:x")] {
            assert!(with(bad).notes.is_empty());
        }
    }

    #[test]
    fn one_file_of_before_and_a_pack() {
        let f = r#"{"id":"f1","name":"a.jpg","mime":"image/jpeg","size":1,"path":"x"}"#;
        let read = |files: &str| serde_json::from_str::<Note>(&format!(r#"{{"id":"a","topic":"texts"{files}}}"#)).unwrap().files.len();
        assert_eq!(read(""), 0);
        assert_eq!(read(r#","file":null"#), 0);
        assert_eq!(read(&format!(r#","file":{f}"#)), 1);
        assert_eq!(read(&format!(r#","files":[{f},{f}]"#)), 2);
        let pack = Note { files: vec![file("f1", "a.jpg"), file("../f", "b.jpg"), file("f3", "c.jpg")], ..note("a", "texts", "") };
        let back: Note = serde_json::from_str(&serde_json::to_string(&pack).unwrap()).unwrap();
        assert_eq!(back, pack);
        let doc = Doc { notes: vec![pack], ..Doc::default() }.clean(Some(Path::new("files")));
        assert_eq!(doc.notes[0].files.iter().map(|f| f.id.as_str()).collect::<Vec<_>>(), ["f1", "f3"]);
    }

    #[test]
    fn backup_has_texts_and_adds_only_new_notes() {
        let mut here = Doc { notes: vec![note("a", "texts", "мой")], ..Doc::default() };
        let mut from = Doc { notes: vec![note("a", "texts", "старый"), note("b", "new", "ещё")], ..Doc::default() };
        from.topics.push(Topic { id: "new".into(), name: "Новая".into() });
        from.notes.push(Note { files: vec![file("f", "x.pdf")], ..note("c", "texts", "") });
        here.merge(from.texts());
        assert_eq!(here.notes, vec![note("a", "texts", "мой"), note("b", "new", "ещё")]);
        assert_eq!(here.topics.len(), 3);
    }

    #[test]
    fn a_message_of_a_chat() {
        let from = Source { acc: "a1".into(), name: " Анна ".into(), color: "red".into(), chat: "Кафе".into() };
        let mut doc = Doc::default();
        for id in ["m1", "m2"] {
            let (topic, note) = doc.take(Note { from: Some(from.clone()), ..note(id, "", "привет") });
            assert_eq!((topic.id.as_str(), note.topic.as_str()), (CHATS.0, CHATS.0));
        }
        assert_eq!(doc.topics.len(), 3, "the topic is made once");
        let doc = doc.clean(None);
        let kept = doc.notes[1].from.as_ref().unwrap();
        assert_eq!((kept.name.as_str(), kept.color.len(), kept.chat.as_str()), ("Анна", 7, "Кафе"));
        let mut full = Doc { topics: (0..MAX_TOPICS).map(|i| Topic { id: format!("t{i}"), name: "x".into() }).collect(), notes: vec![] };
        assert_eq!(full.take(note("a", "", "x")).0.id, "t0");
        // a note from before
        assert!(serde_json::from_str::<Note>(r#"{"id":"a","topic":"texts","text":"x"}"#).unwrap().from.is_none());
    }

    #[test]
    fn file_names_windows_takes() {
        assert_eq!(plain_name("Прайс декабрь.pdf"), "Прайс декабрь.pdf");
        assert_eq!(plain_name("..\\a/b:c?.pdf"), "_a_b_c_.pdf");
        assert_eq!(plain_name("con.txt"), "_con.txt");
        assert_eq!(plain_name("LPT1"), "_LPT1");
        assert_eq!(plain_name(" .. "), "file");
        assert_eq!(plain_name(&format!("{}.docx", "ы".repeat(300))).chars().count(), 105);
        for n in ["..", "../x", "a\nb.png", "x.pdf "] {
            assert!(place_of(Path::new("f"), &file("f1", &plain_name(n))).is_some(), "{n}");
        }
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
    fn parts_of_a_window() {
        assert_eq!(part_of(None), Some(2));
        // every edge draft.js makes is known, each its own
        let js = include_str!("../ui/draft.js");
        let sides = js.split("for (const side of [").nth(1).unwrap().split(']').next().unwrap();
        let parts: std::collections::BTreeSet<_> = sides.split(',').map(|s| part_of(Some(s.trim().trim_matches('\''))).expect(s)).collect();
        assert_eq!(parts.into_iter().collect::<Vec<_>>(), (10..=17).collect::<Vec<_>>());
        assert_eq!(part_of(Some("x")), None);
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
        let b = drop_list(&["C:\\я"]);
        assert_eq!(b[..4], [20, 0, 0, 0]);
        assert_eq!(b[16..20], [1, 0, 0, 0]);
        assert_eq!(b.len(), 20 + 2 * (4 + 2));
        assert_eq!(b[b.len() - 4..], [0; 4]);
        let two = drop_list(&["a", "b"]);
        assert_eq!(two[20..], [b'a', 0, 0, 0, b'b', 0, 0, 0, 0, 0]);
    }
}
