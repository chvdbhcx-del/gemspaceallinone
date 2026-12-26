//! Hivo Space desktop: one window, an account rail on the left and one isolated webview per
//! Gem Space account (its own WebView2 data folder, so its own cookies and storage, and its own proxy).
//! The Gem Space web app itself is loaded unmodified from https://web.gemspace.com/.

mod bcfiles;
mod crm;
mod draft;
mod feed;
mod groups;
mod journal;
mod lock;
mod night;
mod ai;
mod aihelp;
mod aireply;
mod repeat;
mod net;
mod pool;
mod relay;
mod safe;
mod store;
mod update;
mod wg;

use std::collections::{HashMap, HashSet};
// a lock that never fails, even after a panic (safe.rs)
use safe::Mutex;

use serde::{Deserialize, Serialize};
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::webview::{NewWindowResponse, PageLoadEvent, PermissionKind, PermissionResponse, WebviewBuilder};
use tauri::window::WindowBuilder;
use tauri::{
    AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, UserAttentionType, Webview, WebviewUrl, Window,
    WindowEvent,
};
use tauri_plugin_notification::NotificationExt;
use tauri_plugin_opener::OpenerExt;

use feed::{Feed, FeedItem};
use journal::What;
use std::collections::BTreeMap;

use store::{Account, ChatMeta, Label, Settings, Store, Template};
use tauri_plugin_dialog::DialogExt;

pub const GEM_URL: &str = "https://web.gemspace.com/";
const MAIN: &str = "main";
pub(crate) const RAIL: &str = "rail";
const RAIL_WIDTH: f64 = 72.0;
/// the rail as a wide list of accounts with their names (settings, rail_view "list")
const RAIL_LIST_WIDTH: f64 = 272.0;
/// "Все чаты": the chat list column next to the rail, the open chat stays visible on the right
const PANEL_WIDTH: f64 = 380.0;

/// Interface size as a zoom factor, from the settings (100% = 1.0).
fn ui_scale(app: &AppHandle) -> f64 {
    let pct = app.state::<AppState>().store.lock().unwrap().settings.ui_scale.clamp(80, 150);
    pct as f64 / 100.0
}

/// Where the account pages start: the rail, plus the chat list column while it is open. Both grow with
/// the interface size so their contents keep their proportions.
fn rail_width(app: &AppHandle) -> f64 {
    let panel = app.state::<AppState>().live.lock().unwrap().panel;
    let rail = {
        let st = app.state::<AppState>();
        let store = st.store.lock().unwrap();
        match store.settings.rail_view.as_str() {
            "list" => RAIL_LIST_WIDTH,
            "grid" => store.settings.grid_width as f64,
            _ => RAIL_WIDTH,
        }
    };
    ((rail + if panel { PANEL_WIDTH } else { 0.0 }) * ui_scale(app)).round()
}

/// Applies the interface size to the rail and every loaded account.
fn apply_scale(app: &AppHandle) {
    let z = ui_scale(app);
    if let Some(window) = main_window(app) {
        for wv in window.webviews() {
            let _ = wv.set_zoom(z);
        }
    }
    layout(app);
}
const ACC_PREFIX: &str = "acc-";

/// Injected into every account webview before the page's own scripts. It reroutes the page's web
/// notifications to Hivo Space (so they carry the account name), forwards account hotkeys and reads the
/// chat list the page shows for "Все чаты" (shared/chats.js). It sends or types only when the user asks: a
/// broadcast (`__hoviSendBg`, `__gemspaceSend`) or a template put into the message field without sending
/// (`__gemspaceInsert`).
/// Each file runs in its own try, so one that fails does not take the others with it.
const INJECT_JS: &str = concat!(
    "try {\n",
    include_str!("inject.js"),
    "\n} catch (e) { console.error('Hivo Space: inject.js', e); }\ntry {\n",
    include_str!("../../shared/chats.js"),
    "\n} catch (e) { console.error('Hivo Space: chats.js', e); }\ntry {\n",
    include_str!("../../shared/crm.js"),
    "\n} catch (e) { console.error('Hivo Space: crm.js', e); }\ntry {\n",
    include_str!("../../shared/forward.js"),
    "\n} catch (e) { console.error('Hivo Space: forward.js', e); }\ntry {\n",
    include_str!("../../shared/folders.js"),
    "\n} catch (e) { console.error('Hivo Space: folders.js', e); }\ntry {\n",
    include_str!("../../shared/motion.js"),
    "\n} catch (e) { console.error('Hivo Space: motion.js', e); }\n"
);

#[derive(Default)]
pub(crate) struct Live {
    /// «Пул VPN»: accounts that have no exit, and why (every exit taken, none in their country)
    pool_short: HashMap<String, pool::Short>,
    /// «Пул VPN»: accounts whose change is due but waits, and why (a broadcast, the user is in it)
    pool_wait: HashMap<String, String>,
    unread: HashMap<String, u32>,
    /// unread messages of personal chats only (shared/forward.js __hoviPersonalUnread), for accounts set to
    /// «Только личные сообщения»; none while the page has not told it
    personal: HashMap<String, u32>,
    /// accounts that got a notification since they were last opened
    attention: HashSet<String>,
    /// loaded (awake) accounts, least recently used first
    lru: Vec<String>,
    /// the rail covers the whole window (settings, account editor)
    overlay: bool,
    /// the Ctrl+K account search covers the window: the open account is only hidden, never trimmed
    search: bool,
    /// the chat list column ("Все чаты") is open next to the rail
    panel: bool,
    /// new messages of all accounts, from their notifications
    feed: Feed,
    /// a newer version found by the updater (update.rs)
    pub(crate) update: Option<update::UpdateView>,
    /// the chat list each awake account's page shows, for "Все чаты"; a row's avatar is a key of `avatars`
    chats: HashMap<String, Vec<ChatRow>>,
    /// the chat pictures of those lists by avatar_key: each goes to the rail once, not in every state push
    avatars: HashMap<String, String>,
    /// the keys whose picture the rail has got since its last get_state
    avatars_sent: HashSet<String>,
    /// accounts whose Gem Space page has finished loading (a broadcast waits for it after waking one)
    loaded: HashSet<String>,
    /// reminders already announced: chat -> the time they were set for (a moved reminder is announced again)
    told: BTreeMap<String, i64>,
    /// broadcast messages and templates waiting for their page's answer: token -> (account, reply); reserved
    /// before the account is opened (see Reserved)
    waiters: HashMap<String, (String, tokio::sync::oneshot::Sender<(bool, String)>)>,
    /// broadcast messages whose page answered too late: token -> account. A late "sent" still counts.
    late: HashMap<String, String>,
    /// sign-in report: what the pages of not yet signed-in accounts load and how it ends (see diag())
    diag: std::collections::VecDeque<String>,
    /// what each account's page was last given for Gem Space's own menus (shared/crm.js), to send only changes
    meta_sent: HashMap<String, String>,
    /// hidden accounts asked to keep their memory low (WebView2 memory usage target), see layout()
    low_mem: HashSet<String>,
    /// when each account's page process last failed, to stop reloading a page that keeps failing
    failures: HashMap<String, Vec<std::time::Instant>>,
    /// accounts just moved into the shared browser with a copy of their sign-in, until their page shows
    /// whether it is still signed in (acc_chats: yes, acc_page on the sign-in page: no)
    migrating: HashSet<String>,
    /// accounts that left the shared browser for one of their own (a proxy was set), whose old profile there
    /// is kept until their page shows them signed in (acc_chats), and how often their sign-in was copied again
    /// after the page asked to sign in (acc_page, at most once)
    leaving: HashMap<String, u8>,
    /// accounts whose sign-in is being copied again: not opened meanwhile (create_account_webview)
    relocating: HashSet<String>,
    /// sleeping accounts woken for a short visit by the patrol: account -> when, and whether its chat list came
    patrol: HashMap<String, (std::time::Instant, bool)>,
    /// when the patrol last visited each account (or it fell asleep), and the unread count it had then
    patrol_seen: HashMap<String, (std::time::Instant, u32)>,
    /// patrol visits in a row without a chat list (signed out): from 2 on, the account is visited less often
    patrol_empty: HashMap<String, u32>,
    /// the patrol stopped for memory (from PATROL_MEMORY) and starts again only below PATROL_RESUME
    patrol_paused: bool,
    /// accounts whose page is forwarding a message (shared/forward.js), since when: never put to sleep, see
    /// keeps_awake
    busy: HashMap<String, std::time::Instant>,
    /// the account the user asked to open last (switch_to): an earlier request still loading does not win
    opening: Option<String>,
    /// accounts whose page has sent its chat list since it started loading (see the title handler)
    chats_seen: HashSet<String>,
    /// accounts whose page is not on Gem Space (see is_gem): they get no permissions, data or scripts
    off_gem: HashSet<String>,
    /// accounts whose new proxy applies only after a restart of Hivo Space (the rail offers it)
    restart_needed: HashSet<String>,
    /// accounts put to sleep because their page failed again and again; until they are opened again
    crashed: HashSet<String>,
    /// accounts whose proxy does not get through to Gem Space, and why: Gem Space then shows its sign-in page
    /// (or a black page) although the account did not sign out. Until the page shows chats or the proxy changes.
    proxy_dead: HashMap<String, String>,
    /// when someone last worked in Hivo Space (window in front, keyboard or mouse used), for «Автоответ в
    /// нерабочее время»; None until the first check after the start
    present: Option<std::time::Instant>,
    /// «Автоповтор»: an account gets no repeat before this time (a pause after each one, a longer one after one
    /// that could not go)
    repeat_hold: HashMap<String, std::time::Instant>,
    /// what stopped «Ответы ИИ» last (a wrong key, a limit of the AI service), "" while it works: the settings
    /// and the rail show it
    ai_problem: String,
    /// what «Ответы ИИ» has seen of each chat in this run
    ai_hist: aireply::History,
    /// accounts whose page waits for an answer of «ИИ» in a chat's header (acc_ai)
    ai_help: HashSet<String>,
    /// when each awake account's page was created or last started loading, and its last sign of life from
    /// inject.js (acc_alive) with whether its interface showed something: the watchdog (watchdog())
    page_start: HashMap<String, std::time::Instant>,
    alive: HashMap<String, (std::time::Instant, bool)>,
}

/// Adds a line to the sign-in report (Settings, "Отчёт о входе"). Addresses only, never message text.
fn diag(app: &AppHandle, id: &str, line: &str) {
    let secs = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0) % 86_400;
    let line: String = line.chars().take(600).collect();
    let row = format!("{:02}:{:02}:{:02} [{id}] {line}", secs / 3600, secs / 60 % 60, secs % 60);
    let st = app.state::<AppState>();
    let mut live = st.live.lock().unwrap();
    live.diag.push_back(row);
    while live.diag.len() > 5000 {
        live.diag.pop_front();
    }
}

/// An address for the sign-in report: without its query and fragment (they may carry sign-in tokens), and
/// with ids in its path masked (long tokens, runs of 6 or more digits).
fn bare_url(url: &tauri::Url) -> String {
    let path: Vec<String> = url.path().split('/').map(mask_id).collect();
    format!("{}{}", url.origin().ascii_serialization(), path.join("/"))
}

fn mask_id(part: &str) -> String {
    if part.chars().count() >= 16 && part.chars().any(|c| c.is_ascii_digit()) {
        return "…".into();
    }
    let (mut out, mut digits) = (String::new(), String::new());
    for c in part.chars().chain(std::iter::once('/')) {
        if c.is_ascii_digit() {
            digits.push(c);
            continue;
        }
        out.push_str(if digits.len() >= 6 { "…" } else { &digits });
        digits.clear();
        if c != '/' {
            out.push(c);
        }
    }
    out
}

/// Gem Space's own pages: https on gemspace.com or one of its subdomains.
fn is_gem(url: &tauri::Url) -> bool {
    url.scheme() == "https" && url.host_str().is_some_and(|h| h == "gemspace.com" || h.ends_with(".gemspace.com"))
}

/// Where an account's page may go: Gem Space, or a file Gem Space made in the page (blob:, a download).
fn gem_navigation(url: &tauri::Url) -> bool {
    is_gem(url) || (url.scheme() == "blob" && tauri::Url::parse(url.path()).is_ok_and(|u| is_gem(&u)))
}

/// The account's page is on Gem Space (it may then be given data and scripts, see Live::off_gem).
fn on_gem(app: &AppHandle, id: &str) -> bool {
    !app.state::<AppState>().live.lock().unwrap().off_gem.contains(id)
}

/// A forward the page announced (acc_meta busy) keeps its account awake at most this long without news.
const BUSY_MAX: std::time::Duration = std::time::Duration::from_secs(600);

/// The account's page is doing something for the user: a forward, or a broadcast message or template waiting
/// for its answer (reserved even before the account is opened).
fn keeps_awake(live: &Live, id: &str) -> bool {
    live.busy.get(id).is_some_and(|t| t.elapsed() < BUSY_MAX) || live.waiters.values().any(|(a, _)| a == id)
}

/// The account may be put to sleep: neither the open one nor pinned nor busy (keeps_awake).
fn sleepable(store: &Store, live: &Live, id: &str) -> bool {
    store.active.as_deref() != Some(id) && !store.accounts.iter().any(|a| a.id == id && a.pinned) && !keeps_awake(live, id)
}

/// The account's page went away (put to sleep, removed, reloaded, signed out by a reload) while broadcast
/// messages of it waited for its answer: they are answered at once with GONE instead of after a minute of
/// silence. The page may have handed a message to Gem Space just before, so broadcast_send counts it toward
/// the limits; the rail skips the chat and, if it happens again, the account's other chats (broadcast.js).
fn page_gone(live: &mut Live, id: &str) {
    let tokens: Vec<String> = live.waiters.iter().filter(|(_, (a, _))| a == id).map(|(t, _)| t.clone()).collect();
    for t in tokens {
        if let Some((_, tx)) = live.waiters.remove(&t) {
            let _ = tx.send((false, GONE.into()));
        }
    }
}

const GONE: &str = "GONE: Аккаунт закрылся или вышел во время отправки, сообщение могло уйти";

/// Held while deciding to wake an account or put it to sleep and doing it (switching, the patrol, the memory
/// guard, the sleep limit), so none of them closes an account another one has just opened. Taken before the
/// store and live locks and never while holding them; never on the main thread (creating a webview waits for it).
fn lifecycle(app: &AppHandle) -> std::sync::MutexGuard<'_, ()> {
    app.state::<AppState>().inner().lifecycle.lock().unwrap()
}

/// One row of an account's chat list, as its page shows it (shared/chats.js).
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
struct ChatRow {
    name: String,
    #[serde(default)]
    time: String,
    #[serde(default)]
    preview: String,
    #[serde(default)]
    unread: u32,
    #[serde(default)]
    avatar: String,
    /// "group", "channel" or "p2p" as Gem Space's own chat store says (shared/forward.js), "" when not known
    #[serde(default, skip_serializing_if = "String::is_empty")]
    kind: String,
}

impl ChatRow {
    /// Keeps what the page sends to sane sizes; an avatar must be a small picture made in the page (a data URL,
    /// never an address the rail would load).
    fn clean(mut self) -> ChatRow {
        self.name = self.name.chars().take(80).collect();
        self.time = self.time.chars().take(16).collect();
        self.preview = self.preview.chars().take(160).collect();
        if !store::is_data_image(&self.avatar, 16_000) {
            self.avatar.clear();
        }
        if !matches!(self.kind.as_str(), "group" | "channel" | "p2p") {
            self.kind.clear();
        }
        self
    }
}

/// The short name a chat picture goes by in the state ("h:" and 16 hex digits of its hash).
fn avatar_key(data: &str) -> String {
    use std::hash::{Hash, Hasher};
    let mut h = std::collections::hash_map::DefaultHasher::new();
    data.hash(&mut h);
    format!("h:{:016x}", h.finish())
}

/// Puts the key of each row's picture in its place; returns the pictures by key.
fn take_avatars(rows: &mut [ChatRow]) -> Vec<(String, String)> {
    rows.iter_mut()
        .filter(|c| !c.avatar.is_empty())
        .map(|c| {
            let data = std::mem::take(&mut c.avatar);
            c.avatar = avatar_key(&data);
            (c.avatar.clone(), data)
        })
        .collect()
}

/// Forgets the pictures no chat list shows any more.
fn prune_avatars(live: &mut Live) {
    let Live { chats, avatars, .. } = live;
    let used: HashSet<&str> = chats.values().flatten().map(|c| c.avatar.as_str()).collect();
    avatars.retain(|k, _| used.contains(k.as_str()));
}

/// The pictures the rail has not got yet, and the keys it can forget; from now on it counts as having them.
fn avatars_news(live: &mut Live) -> (HashMap<String, String>, Vec<String>) {
    let Live { avatars, avatars_sent, .. } = live;
    let drop: Vec<String> = avatars_sent.iter().filter(|k| !avatars.contains_key(*k)).cloned().collect();
    for k in &drop {
        avatars_sent.remove(k);
    }
    let add: HashMap<String, String> =
        avatars.iter().filter(|(k, _)| !avatars_sent.contains(*k)).map(|(k, v)| (k.clone(), v.clone())).collect();
    avatars_sent.extend(add.keys().cloned());
    (add, drop)
}

/// The "avatars" event of the rail: chat pictures by key, and the keys no row shows any more.
#[derive(Serialize, Clone)]
struct AvatarsView {
    add: HashMap<String, String>,
    drop: Vec<String>,
}

pub(crate) struct AppState {
    store: Mutex<Store>,
    pub(crate) live: Mutex<Live>,
    /// see lifecycle()
    lifecycle: Mutex<()>,
    /// «Блокировка» (lock.rs)
    lock: lock::Engine,
    /// «Черновик» (draft.rs)
    draft: draft::Engine,
}

#[derive(Serialize, Clone)]
struct AccountView {
    #[serde(flatten)]
    account: Account,
    unread: u32,
    attention: bool,
    awake: bool,
    /// its new proxy applies after a restart of Hivo Space
    restart_needed: bool,
    /// put to sleep because its page failed again and again
    crashed: bool,
    /// its proxy does not get through to Gem Space: why (see Live::proxy_dead)
    #[serde(skip_serializing_if = "Option::is_none")]
    proxy_dead: Option<String>,
    /// «Пул VPN»: its exit now, when it changes, why it has none
    #[serde(skip_serializing_if = "Option::is_none")]
    pool_badge: Option<pool::Badge>,
}

#[derive(Serialize, Clone)]
struct StateView {
    accounts: Vec<AccountView>,
    active: Option<String>,
    settings: Settings,
    total_unread: u32,
    feed: Vec<FeedItem>,
    chats: HashMap<String, Vec<ChatRow>>,
    labels: Vec<Label>,
    chat_labels: BTreeMap<String, Vec<String>>,
    /// «Группы аккаунтов» and the one the rail shows
    groups: groups::Groups,
    /// notes, statuses and reminders of chats
    #[serde(flatten)]
    meta: ChatMeta,
    templates: Vec<Template>,
    /// broadcast messages each account sent today (the daily limit)
    sent_today: BTreeMap<String, u32>,
    /// «Пул VPN»: the exits (never a key or a password) and how they change
    pool: pool::View,
    /// what stopped «Ответы ИИ», "" while they work or are off
    ai_problem: String,
    /// «Блокировка»: a password is set, and after how many minutes the app locks itself
    lock: lock::View,
    update: Option<update::UpdateView>,
    version: String,
    /// every chat picture by key: only in get_state's answer (a rail that just loaded has none)
    #[serde(skip_serializing_if = "Option::is_none")]
    avatars: Option<HashMap<String, String>>,
}

fn label_of(id: &str) -> String {
    format!("{ACC_PREFIX}{id}")
}

fn id_of(label: &str) -> Option<&str> {
    label.strip_prefix(ACC_PREFIX)
}

fn main_window(app: &AppHandle) -> Option<Window> {
    app.get_window(MAIN)
}

fn snapshot(app: &AppHandle) -> StateView {
    let st = app.state::<AppState>();
    let store = st.store.lock().unwrap();
    let live = st.live.lock().unwrap();
    let mut total = 0;
    let accounts = store
        .accounts
        .iter()
        .map(|a| {
            let unread = counted(&live, &a.id, a.personal_only);
            total += unread;
            AccountView {
                account: a.clone(),
                unread,
                attention: live.attention.contains(&a.id),
                awake: live.lru.contains(&a.id),
                restart_needed: live.restart_needed.contains(&a.id),
                crashed: live.crashed.contains(&a.id),
                proxy_dead: live.proxy_dead.get(&a.id).cloned(),
                pool_badge: a.pool.then(|| store.pool.badge(&a.id, live.pool_short.get(&a.id).copied(), live.pool_wait.get(&a.id).map(String::as_str))),
            }
        })
        .collect();
    StateView {
        accounts,
        active: store.active.clone(),
        settings: store.settings.clone(),
        total_unread: total,
        feed: live.feed.items(),
        chats: live.chats.clone(),
        labels: store.labels.clone(),
        chat_labels: store.chat_labels.clone(),
        groups: store.groups.clone(),
        meta: store.meta.clone(),
        templates: store.templates.clone(),
        sent_today: if store.sent_day == chrono_day() { store.sent.clone() } else { BTreeMap::new() },
        pool: store.pool.view(),
        ai_problem: if store.ai.enabled { live.ai_problem.clone() } else { String::new() },
        lock: lock::view(app),
        update: live.update.clone(),
        version: app.package_info().version.to_string(),
        avatars: None,
    }
}

/// A state push is on its way (see publish).
static PUBLISH_PENDING: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// Pushes the state to the rail soon. Many changes in a row (titles, chat lists and notifications of dozens
/// of awake accounts) go out as one push, at most about ten times a second, instead of one each.
pub(crate) fn publish(app: &AppHandle) {
    use std::sync::atomic::Ordering;
    if PUBLISH_PENDING.swap(true, Ordering::AcqRel) {
        return;
    }
    let app = app.clone();
    safe::spawn("job", move || {
        std::thread::sleep(std::time::Duration::from_millis(100));
        PUBLISH_PENDING.store(false, Ordering::Release);
        publish_now(&app);
    });
}

/// Pushes the state to the rail and refreshes the window title and the tray tooltip.
fn publish_now(app: &AppHandle) {
    // new chat pictures first, so the state that names them finds them at the rail
    let (add, drop) = avatars_news(&mut app.state::<AppState>().live.lock().unwrap());
    if !add.is_empty() || !drop.is_empty() {
        let _ = app.emit_to(RAIL, "avatars", AvatarsView { add, drop });
    }
    let view = snapshot(app);
    let _ = app.emit_to(RAIL, "state", &view);
    push_meta(app);
    let title = if view.total_unread > 0 { format!("({}) Hivo Space", view.total_unread) } else { "Hivo Space".into() };
    if let Some(w) = main_window(app) {
        let _ = w.set_title(&title);
    }
    if let Some(tray) = app.tray_by_id("tray") {
        let tip = if view.total_unread > 0 {
            format!("Hivo Space: {} непрочитанных", view.total_unread)
        } else {
            "Hivo Space".into()
        };
        let _ = tray.set_tooltip(Some(tip));
    }
}

fn save(app: &AppHandle) {
    let st = app.state::<AppState>();
    let mut store = st.store.lock().unwrap();
    if let Err(e) = store.save(app) {
        eprintln!("gemspace: cannot save state: {e}");
    }
}

/// Places the rail and the account webviews; only the active account is visible, and nothing but the lock page
/// while Hivo Space is locked.
fn layout(app: &AppHandle) {
    let Some(window) = main_window(app) else { return };
    let (Ok(size), Ok(scale)) = (window.inner_size(), window.scale_factor()) else { return };
    let size = size.to_logical::<f64>(scale);
    let st = app.state::<AppState>();
    let active = st.store.lock().unwrap().active.clone();
    let (overlay, search) = { let l = st.live.lock().unwrap(); (l.overlay, l.search) };
    let locked = lock::is_locked(app);
    let rail_w = rail_width(app);
    let content_w = (size.width - rail_w).max(1.0);
    for wv in window.webviews() {
        let label = wv.label().to_string();
        if label == RAIL {
            let w = if overlay || search { size.width } else { rail_w };
            let _ = wv.set_position(LogicalPosition::new(0.0, 0.0));
            let _ = wv.set_size(LogicalSize::new(w, size.height));
            let _ = if locked { wv.hide() } else { wv.show() };
        } else if label == lock::LABEL {
            let _ = wv.set_position(LogicalPosition::new(0.0, 0.0));
            let _ = wv.set_size(size);
        } else if let Some(id) = id_of(&label) {
            let _ = wv.set_position(LogicalPosition::new(rail_w, 0.0));
            let _ = wv.set_size(LogicalSize::new(content_w, size.height));
            let is_active = active.as_deref() == Some(id);
            let visible = !locked && !overlay && !search && is_active;
            if visible {
                let _ = wv.show();
            } else {
                let _ = wv.hide();
            }
            // a hidden account keeps running (messages, notifications) but gives back what memory it can.
            // Behind the search window or a sheet of the rail the open account keeps its memory: trimming it
            // and paging it back in when the window closes is what froze the app for a moment.
            let normal = visible || ((search || overlay || locked) && is_active);
            let changed = {
                let mut live = st.live.lock().unwrap();
                if normal { live.low_mem.remove(id) } else { live.low_mem.insert(id.to_string()) }
            };
            if changed {
                #[cfg(windows)]
                memory_target(&wv, !normal);
            }
        }
    }
}

/// WebView2's memory usage target: low for a hidden account, so its page process trims its caches and
/// working set; normal again when it is shown.
#[cfg(windows)]
fn memory_target(wv: &Webview, low: bool) {
    let _ = wv.with_webview(move |pw| {
        use webview2_com::Microsoft::Web::WebView2::Win32::{
            ICoreWebView2_19, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL,
        };
        use windows_core::Interface;
        let level = if low { COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW } else { COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL };
        unsafe {
            if let Ok(core) = pw.controller().CoreWebView2() {
                if let Ok(core) = core.cast::<ICoreWebView2_19>() {
                    let _ = core.SetMemoryUsageTargetLevel(level);
                }
            }
        }
    });
}

/// The number on an account's tile (and in the window title): everything unread, or for an account set to
/// «Только личные сообщения» only its personal chats, once its page has counted them (until then everything).
fn counted(live: &Live, id: &str, personal_only: bool) -> u32 {
    let all = live.unread.get(id).copied().unwrap_or(0);
    if personal_only { live.personal.get(id).copied().unwrap_or(all) } else { all }
}

fn personal_only(app: &AppHandle, id: &str) -> bool {
    app.state::<AppState>().store.lock().unwrap().accounts.iter().any(|a| a.id == id && a.personal_only)
}

/// Number of unread chats from the page title: "(3) Gem Space", "3 · Gem Space" or "3 Gem Space".
fn unread_from_title(title: &str) -> u32 {
    let t = title.trim_start();
    let digits: String = if let Some(rest) = t.strip_prefix('(') {
        rest.chars().take_while(|c| c.is_ascii_digit()).collect()
    } else {
        let d: String = t.chars().take_while(|c| c.is_ascii_digit()).collect();
        let after = t[d.len()..].chars().next();
        if matches!(after, Some(' ') | Some('·') | Some('|') | Some('-')) { d } else { String::new() }
    };
    digits.parse().unwrap_or(0)
}

fn open_external(app: &AppHandle, url: &str) {
    if url.starts_with("https://") || url.starts_with("http://") || url.starts_with("mailto:") || url.starts_with("tel:") {
        let _ = app.opener().open_url(url, None::<&str>);
    }
}

/// Creates the webview of an account (wakes it up). Must not run on the main thread: add_child waits for it.
fn create_account_webview(app: &AppHandle, account: &Account) -> tauri::Result<Webview> {
    let window = main_window(app).ok_or(tauri::Error::WindowNotFound)?;
    // accounts without a proxy share one browser (one browser, GPU and network process for all of them,
    // each account its own profile, so its own cookies and storage); an account with a proxy has its own,
    // since the proxy is set for a whole browser
    if account.shared && !account.wants_shared() {
        return Err(tauri::Error::Io(std::io::Error::other("Перезапустите Hivo Space, чтобы аккаунт открылся со своим прокси")));
    }
    if app.state::<AppState>().live.lock().unwrap().relocating.contains(&account.id) {
        return Err(tauri::Error::Io(std::io::Error::other("Вход аккаунта переносится, подождите несколько секунд")));
    }
    let dir = if account.shared { store::shared_dir(app)? } else { store::account_dir(app, &account.id)? };
    tauri_runtime_wry::set_webview_profile(&label_of(&account.id), account.shared.then(|| store::profile_name(&account.id)).as_deref());
    let app_title = app.clone();
    let app_window = app.clone();
    let app_load = app.clone();
    let app_nav = app.clone();
    let app_perm = app.clone();
    let id_nav = account.id.clone();
    let id_win = account.id.clone();
    let id_load = account.id.clone();
    let id_perm = account.id.clone();
    let mut builder = WebviewBuilder::new(label_of(&account.id), WebviewUrl::External(GEM_URL.parse().unwrap()))
        // a new page never takes the keyboard by itself: WebView2 would move the focus into it as it is created
        // (the patrol wakes sleeping accounts in the background every few seconds), and the text the user was
        // typing in the open account lost its caret. switch_to focuses the page the user opens.
        .focused(false)
        .data_directory(dir)
        .initialization_script(INJECT_JS)
        .zoom_hotkeys_enabled(true)
        .enable_clipboard_access()
        .on_document_title_changed(move |wv, title| {
            if let Some(id) = id_of(wv.label()) {
                let n = unread_from_title(&title);
                let changed = {
                    let st = app_title.state::<AppState>();
                    let mut live = st.live.lock().unwrap();
                    let before = live.unread.insert(id.to_string(), n);
                    // everything read in Gem Space: the account's messages leave the feed. Only on a
                    // drop to zero, so a page whose title shows no count never empties the feed, and only
                    // once the page has loaded and shown its chat list: a waking page starts without a count.
                    if n == 0 && before.unwrap_or(0) > 0 && live.loaded.contains(id) && live.chats_seen.contains(id) {
                        live.feed.clear(Some(id));
                    }
                    before != Some(n)
                };
                if changed {
                    publish(&app_title);
                }
            }
        })
        .on_navigation(move |url| {
            // only Gem Space's own pages open inside an account; any other address goes to the system browser
            if gem_navigation(url) {
                diag(&app_nav, &id_nav, &format!("navigate {}", bare_url(url)));
                return true;
            }
            diag(&app_nav, &id_nav, &format!("navigation blocked, opened in the browser: {}", bare_url(url)));
            open_external(&app_nav, url.as_str());
            false
        })
        .on_new_window(move |url, _features| {
            let keys: Vec<String> = url.query_pairs().map(|(k, _)| k.into_owned()).collect();
            diag(&app_window, &id_win, &format!("new window {} ?{}", bare_url(&url), keys.join(",")));
            // links from chats open in the system browser, never inside the account
            open_external(&app_window, url.as_str());
            NewWindowResponse::Deny
        })
        .on_page_load(move |_wv, payload| {
            let finished = payload.event() == PageLoadEvent::Finished;
            diag(&app_load, &id_load, &format!("page {} {}", if finished { "loaded" } else { "loading" }, bare_url(payload.url())));
            {
                let gem = is_gem(payload.url());
                let st = app_load.state::<AppState>();
                let mut live = st.live.lock().unwrap();
                if gem {
                    live.off_gem.remove(&id_load);
                } else {
                    live.off_gem.insert(id_load.clone());
                }
                if finished && gem {
                    live.loaded.insert(id_load.clone());
                } else if !finished {
                    // a loaded page that starts again (reload, sign-out) drops what it was sending; a page just
                    // woken for a broadcast message is not loaded yet, so its message still waits
                    if live.loaded.contains(&id_load) {
                        page_gone(&mut live, &id_load);
                    }
                    // a new page: no forward runs in it yet, and its chat list is still to come
                    live.page_start.insert(id_load.clone(), std::time::Instant::now());
                    live.loaded.remove(&id_load);
                    live.chats_seen.remove(&id_load);
                    live.busy.remove(&id_load);
                }
            }
            if finished {
                publish(&app_load);
            }
        })
        .on_permission_request(move |_wv, kind| {
            // a page that is not Gem Space's gets nothing (on_navigation keeps them out; this is to be sure)
            let off = app_perm.state::<AppState>().live.lock().unwrap().off_gem.contains(&id_perm);
            diag(&app_perm, &id_perm, &format!("permission {kind:?}{}", if off { " denied: not Gem Space" } else { "" }));
            if off {
                return PermissionResponse::Deny;
            }
            let no_calls = app_perm.state::<AppState>().store.lock().unwrap().accounts.iter().any(|a| a.id == id_perm && a.no_calls);
            match kind {
                // «Микрофон и камера» switched off for this account (right-click menu): no calls from it
                PermissionKind::Microphone | PermissionKind::Camera if no_calls => PermissionResponse::Deny,
                // calls; notifications as in a browser where they were allowed (Gem Space's sign-in may
                // ask for them). Once signed in, inject.js reroutes the page's notifications to Hivo Space.
                PermissionKind::Microphone | PermissionKind::Camera | PermissionKind::Notifications => PermissionResponse::Allow,
                _ => PermissionResponse::Default,
            }
        });
    // an account whose proxy cannot be used stays closed rather than going online without it
    // «Пул VPN»: the account's lane, with its exit of the pool behind it (none yet: the lane refuses, the account
    // stays offline until it gets one); its exit changes behind the same port (pool_change)
    let pooled = if account.pool && !account.shared {
        let net = app.state::<AppState>().store.lock().unwrap().pool.net_of(&account.id).cloned();
        let port = net::set_lane(tauri::async_runtime::handle().inner(), &account.id, net.as_ref())
            .map_err(|e| tauri::Error::Io(std::io::Error::other(format!("Пул VPN: выход аккаунта не запустился: {e}"))))?;
        diag(app, &account.id, &format!("vpn pool via local port {port}"));
        Some(store::parse_proxy(&format!("socks5://127.0.0.1:{port}")).map_err(|e| tauri::Error::Io(std::io::Error::other(e)))?)
    } else {
        None
    };
    let mut proxy = match account.proxy.as_deref().map(str::trim).filter(|p| !p.is_empty() && !account.shared && pooled.is_none()) {
        // WireGuard (net.rs, wg.rs): the account's own tunnel inside Hivo Space behind a local SOCKS5 port;
        // a tunnel that fails leaves the port refusing, so the account stays offline rather than going straight
        Some(p) if store::is_wg(p) => {
            let conf = net::Net::Wg { conf: p.to_string() };
            let port = net::set_lane(tauri::async_runtime::handle().inner(), &account.id, Some(&conf))
                .map_err(|e| tauri::Error::Io(std::io::Error::other(format!("WireGuard аккаунта не запустился: {e}"))))?;
            diag(app, &account.id, &format!("wireguard via local port {port}"));
            Some(store::parse_proxy(&format!("socks5://127.0.0.1:{port}")).map_err(|e| tauri::Error::Io(std::io::Error::other(e)))?)
        }
        Some(p) => Some(store::parse_proxy(p).map_err(|e| tauri::Error::Io(std::io::Error::other(e)))?),
        None => pooled,
    };
    // a proxy with a login goes through a local server that logs in for the browser (relay.rs). If that
    // server cannot start, the account stays closed rather than going online without its proxy.
    if let Some(url) = proxy.as_ref().filter(|u| relay::needs_relay(u)) {
        let local = relay::local_for(&account.id, url, |task| {
            tauri::async_runtime::spawn(task);
        })
        .map_err(|e| tauri::Error::Io(std::io::Error::other(format!("Не удалось запустить прокси аккаунта: {e}"))))?;
        diag(app, &account.id, &format!("proxy {} via local {}", relay::masked(url), local));
        proxy = Some(local);
    }
    // WebView2 introduces itself as "Microsoft Edge WebView2" (user agent "Edg/", Sec-CH-UA). The page
    // runs as in Chrome instead, where Gem Space's sign-in works: Chrome's user agent of the same version,
    // no client hints. wry's own arguments are kept (they are replaced once any are given), proxy included.
    #[cfg(windows)]
    {
        let major = tauri::webview_version().ok().and_then(|v| v.split('.').next().map(str::to_string)).unwrap_or_else(|| "142".into());
        builder = builder.user_agent(&format!(
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/{major}.0.0.0 Safari/537.36"
        ));
        // the HTTP cache of each account at most 64 MB: with dozens of accounts the default (a share of the
        // free disk each) fills gigabytes
        let mut args = String::from(
            "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection,UserAgentClientHint --disk-cache-size=67108864",
        );
        if let Some(url) = &proxy {
            // port_or_known_default: the URL leaves out port 80 of an HTTP proxy
            let port = url.port_or_known_default().unwrap_or_default();
            args.push_str(&format!(" --proxy-server={}://{}:{port}", url.scheme(), url.host_str().unwrap_or_default()));
            // WebRTC (calls) cannot go through an ordinary proxy: "disable_non_proxied_udp" ended every call
            // within a second (v0.1.85). Calls go straight to Gem Space's call server over the main network
            // only, without the computer's local addresses; everything else stays on the proxy.
            args.push_str(" --force-webrtc-ip-handling-policy=default_public_interface_only");
        }
        builder = builder.additional_browser_args(&args);
    }
    if let Some(url) = proxy {
        builder = builder.proxy_url(url);
    }
    let (Ok(size), Ok(scale)) = (window.inner_size(), window.scale_factor()) else {
        return Err(tauri::Error::WindowNotFound);
    };
    let size = size.to_logical::<f64>(scale);
    let rail_w = rail_width(app);
    let wv = window.add_child(
        builder,
        LogicalPosition::new(rail_w, 0.0),
        LogicalSize::new((size.width - rail_w).max(1.0), size.height),
    )?;
    let _ = wv.hide();
    #[cfg(windows)]
    no_tracking_prevention(app, &wv, &account.id);
    #[cfg(windows)]
    watch_process_failures(app, &wv, &account.id);
    #[cfg(windows)]
    if account.shared {
        log_profile(app, &wv, &account.id);
    }
    {
        let st = app.state::<AppState>();
        let mut live = st.live.lock().unwrap();
        live.low_mem.remove(&account.id);
        live.page_start.insert(account.id.clone(), std::time::Instant::now());
        live.alive.remove(&account.id);
    }
    let z = ui_scale(app);
    if (z - 1.0).abs() > f64::EPSILON {
        let _ = wv.set_zoom(z);
    }
    Ok(wv)
}

/// WebView2 is Edge and comes with Edge's tracking prevention, which blocks some storage of the page;
/// Chrome, where Gem Space's sign-in works, has none. So the account pages run without it, as in Chrome.
#[cfg(windows)]
fn no_tracking_prevention(app: &AppHandle, wv: &Webview, id: &str) {
    let app = app.clone();
    let id = id.to_string();
    let _ = wv.with_webview(move |pw| {
        use webview2_com::Microsoft::Web::WebView2::Win32::{
            ICoreWebView2Profile3, ICoreWebView2_13, COREWEBVIEW2_TRACKING_PREVENTION_LEVEL_NONE,
        };
        use windows_core::Interface;
        let res = unsafe {
            (|| -> windows_core::Result<()> {
                let core = pw.controller().CoreWebView2()?;
                let profile = core.cast::<ICoreWebView2_13>()?.Profile()?;
                profile.cast::<ICoreWebView2Profile3>()?.SetPreferredTrackingPreventionLevel(COREWEBVIEW2_TRACKING_PREVENTION_LEVEL_NONE)
            })()
        };
        match res {
            Ok(()) => diag(&app, &id, "tracking prevention: off"),
            Err(e) => diag(&app, &id, &format!("tracking prevention: could not turn off ({e})")),
        }
    });
}

/// Which profile folder WebView2 gave an account of the shared browser, for the sign-in report: a moved sign-in
/// is found only if it is the one prepare_profiles copied it to.
#[cfg(windows)]
fn log_profile(app: &AppHandle, wv: &Webview, id: &str) {
    let (app, id) = (app.clone(), id.to_string());
    let expected = store::profile_dir(&app, &id).map(|p| p.display().to_string()).unwrap_or_default();
    let _ = wv.with_webview(move |pw| {
        use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2_13;
        use windows_core::{Interface, PWSTR};
        let path = unsafe {
            (|| -> windows_core::Result<String> {
                let profile = pw.controller().CoreWebView2()?.cast::<ICoreWebView2_13>()?.Profile()?;
                let mut p = PWSTR::null();
                profile.ProfilePath(&mut p)?;
                Ok(webview2_com::take_pwstr(p))
            })()
        };
        match path {
            Ok(p) if p.eq_ignore_ascii_case(&expected) => diag(&app, &id, "shared browser profile: ok"),
            Ok(p) => diag(&app, &id, &format!("shared browser profile in an unexpected folder: {p}")),
            Err(e) => diag(&app, &id, &format!("shared browser profile: unknown ({e})")),
        }
    });
}

/// What to do when a page process of an account fails (WebView2 ProcessFailed).
#[derive(Debug, PartialEq)]
enum Recovery {
    /// the page process crashed, was killed (out of memory) or hangs: load the page again
    Reload,
    /// the account's browser process is gone: close the account (and open it again if it is the open one)
    Restart,
    /// failed again and again within a few minutes: the account sleeps until it is opened
    Sleep,
    /// GPU, utility and other helper processes: WebView2 starts them again by itself
    Nothing,
}

/// Failures within this time count together; more than MAX_FAILURES of them put the account to sleep.
const FAILURE_WINDOW: std::time::Duration = std::time::Duration::from_secs(180);
const MAX_FAILURES: usize = 3;

/// `short_of_memory`: memory use is high and the account is not the open one, so its page sleeps instead of
/// loading again.
fn recovery_for(kind: i32, recent_failures: usize, short_of_memory: bool) -> Recovery {
    // COREWEBVIEW2_PROCESS_FAILED_KIND: 0 browser exited, 1 render exited, 2 render unresponsive,
    // 3 frame render exited, 4 utility, 5 sandbox helper, 6 gpu, 7 ppapi plugin, 8 ppapi broker, 9 unknown
    let base = match kind {
        0 => Recovery::Restart,
        1 | 2 => Recovery::Reload,
        _ => return Recovery::Nothing,
    };
    if recent_failures > MAX_FAILURES || (short_of_memory && base == Recovery::Reload) { Recovery::Sleep } else { base }
}

/// Without this a crashed or hung account page stays white or frozen until the user restarts Hivo Space;
/// under memory pressure with many accounts Windows kills such page processes.
#[cfg(windows)]
fn watch_process_failures(app: &AppHandle, wv: &Webview, id: &str) {
    let app = app.clone();
    let id = id.to_string();
    let _ = wv.with_webview(move |pw| {
        use webview2_com::Microsoft::Web::WebView2::Win32::COREWEBVIEW2_PROCESS_FAILED_KIND;
        use webview2_com::ProcessFailedEventHandler;
        let Ok(core) = (unsafe { pw.controller().CoreWebView2() }) else { return };
        let handler = ProcessFailedEventHandler::create(Box::new(move |sender, args| {
            let Some(args) = args else { return Ok(()) };
            let mut kind = COREWEBVIEW2_PROCESS_FAILED_KIND::default();
            unsafe { args.ProcessFailedKind(&mut kind)? };
            let recent = {
                let st = app.state::<AppState>();
                let mut live = st.live.lock().unwrap();
                let list = live.failures.entry(id.clone()).or_default();
                let now = std::time::Instant::now();
                list.retain(|t| now.duration_since(*t) < FAILURE_WINDOW);
                if matches!(kind.0, 0..=2) {
                    list.push(now);
                }
                list.len()
            };
            let short = memory_load().is_some_and(|m| m >= MEMORY_HIGH)
                && app.state::<AppState>().store.lock().unwrap().active.as_deref() != Some(id.as_str());
            let what = recovery_for(kind.0, recent, short);
            // the rail tells why it sleeps (AccountView::crashed) until it is opened again
            let crashed = what == Recovery::Sleep && recent > MAX_FAILURES;
            diag(&app, &id, &format!("page process failed (kind {}): {what:?}", kind.0));
            match what {
                Recovery::Nothing => {}
                Recovery::Reload => {
                    if let Some(core) = sender {
                        unsafe {
                            let _ = core.Reload();
                        }
                    }
                }
                Recovery::Restart | Recovery::Sleep => {
                    // a webview is closed and created off the main thread (this handler runs on it)
                    let (app, id) = (app.clone(), id.clone());
                    safe::spawn("job", move || {
                        {
                            let _life = lifecycle(&app);
                            sleep(&app, &id);
                        }
                        if crashed {
                            app.state::<AppState>().live.lock().unwrap().crashed.insert(id.clone());
                        }
                        let active = app.state::<AppState>().store.lock().unwrap().active.clone();
                        if what == Recovery::Restart && active.as_deref() == Some(id.as_str()) {
                            let _ = switch_to(&app, &id);
                        } else {
                            publish(&app);
                        }
                    });
                }
            }
            Ok(())
        }));
        let mut token = 0i64;
        unsafe {
            let _ = core.add_ProcessFailed(&handler, &mut token);
        }
    });
}

/// Share of the computer's memory in use, in percent (Windows), or None where it is not known.
fn memory_load() -> Option<u32> {
    #[cfg(windows)]
    {
        use windows_sys::Win32::System::SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX};
        let mut m: MEMORYSTATUSEX = unsafe { std::mem::zeroed() };
        m.dwLength = std::mem::size_of::<MEMORYSTATUSEX>() as u32;
        if unsafe { GlobalMemoryStatusEx(&mut m) } != 0 {
            return Some(m.dwMemoryLoad);
        }
    }
    None
}

/// Memory in use from which the accounts not opened for longest go to sleep, one every check.
const MEMORY_HIGH: u32 = 88;

/// Guards the computer against running out of memory with many awake accounts (even with the sleep mode
/// off), checked every 5 seconds: while memory use is high, the patrol's visits end first, then at each check
/// the least recently opened account that may sleep (see sleepable) sleeps. A sleeping account loads again
/// when it is opened.
fn memory_guard(app: &AppHandle) {
    let Some(load) = memory_load() else { return };
    if load < MEMORY_HIGH {
        return;
    }
    let _life = lifecycle(app);
    let st = app.state::<AppState>();
    let (victims, visits) = {
        let store = st.store.lock().unwrap();
        let live = st.live.lock().unwrap();
        let visits: Vec<String> = live.patrol.keys().filter(|id| sleepable(&store, &live, id.as_str())).cloned().collect();
        if visits.is_empty() {
            (live.lru.iter().find(|id| sleepable(&store, &live, id.as_str())).cloned().into_iter().collect(), false)
        } else {
            (visits, true)
        }
    };
    for id in &victims {
        let what = if visits { "patrol visit ended" } else { "account put to sleep" };
        diag(app, id, &format!("memory {load}% in use: {what}"));
        sleep(app, id);
    }
    if !victims.is_empty() {
        publish(app);
    }
}

/// A visit ends once the page shows its chat list and this long has passed (the plan's visit time when shorter).
const PATROL_MIN: std::time::Duration = std::time::Duration::from_secs(12);
/// The patrol starts no visit from this much of the computer's memory in use, and again only below
/// PATROL_RESUME.
const PATROL_MEMORY: u32 = 75;
const PATROL_RESUME: u32 = 70;
/// An account that showed no chat list twice in a row (signed out) is visited again only after this pause.
const PATROL_SIGNED_OUT: std::time::Duration = std::time::Duration::from_secs(1800);

/// The patrol (обход спящих): sleeping accounts are woken in turns, a few at a time, for up to half a minute
/// (Settings::patrol_plan: how many at once and how often, automatic by the number of sleeping accounts),
/// so their unread counters stay current and new messages are announced even though they sleep. A visited
/// account stays hidden and asleep for the user (moon on its tile); opening it makes it a normal awake one.
/// One visit starts per check (every 5 seconds), so pages don't all load in the same second.
fn patrol(app: &AppHandle) {
    let st = app.state::<AppState>();
    let (settings, asleep) = {
        let store = st.store.lock().unwrap();
        let live = st.live.lock().unwrap();
        (store.settings.clone(), store.accounts.len().saturating_sub(live.lru.len()))
    };
    let memory = memory_load();
    let plan = settings.patrol_plan(asleep, memory);
    let visit_max = std::time::Duration::from_secs(plan.visit_secs);
    let visit_min = PATROL_MIN.min(visit_max);
    let now = std::time::Instant::now();
    if !net_up(app) {
        patrol_offline(app, now, visit_max);
        return;
    }
    // visits that are over (not while the page does something for the user)
    let over: Vec<(String, bool)> = {
        let live = st.live.lock().unwrap();
        live.patrol
            .iter()
            .filter(|(id, (t, chats))| {
                !keeps_awake(&live, id.as_str())
                    && (now.duration_since(*t) >= visit_max || (*chats && now.duration_since(*t) >= visit_min))
            })
            .map(|(id, (_, chats))| (id.clone(), *chats))
            .collect()
    };
    for (id, chats) in over {
        let life = lifecycle(app);
        let visit = {
            let store = st.store.lock().unwrap();
            let mut live = st.live.lock().unwrap();
            // None: opened or put to sleep meanwhile
            live.patrol.remove(&id).map(|_| {
                let after = counted(&live, &id, store.accounts.iter().any(|a| a.id == id && a.personal_only));
                let before = live.patrol_seen.insert(id.clone(), (now, after)).map(|(_, n)| n);
                if chats {
                    live.patrol_empty.remove(&id);
                } else {
                    *live.patrol_empty.entry(id.clone()).or_insert(0) += 1;
                }
                // opened, pinned or busy meanwhile: from now on a normal awake account instead of going back to sleep
                let stay = !sleepable(&store, &live, &id);
                if stay && !live.lru.contains(&id) {
                    live.lru.insert(0, id.clone());
                }
                (before, after, stay, store.accounts.iter().find(|a| a.id == id).map(|a| a.name.clone()))
            })
        };
        let Some((before, after, stay, name)) = visit else { continue };
        if !stay {
            sleep(app, &id);
        }
        drop(life);
        // more unread chats than at its last visit: announced like a message (not at the first visit, which
        // would announce every old unread chat after a start)
        if let (Some(before), Some(name)) = (before.filter(|b| after > *b), name) {
            st.live.lock().unwrap().attention.insert(id.clone());
            if settings.notifies_at(local_minute()) {
                let n = after - before;
                let title = if lock::is_locked(app) { "Hivo Space".into() } else { name };
                let _ = app.notification().builder().title(title).body(format!("Новых чатов с сообщениями: {n}")).show();
            }
        }
        publish(app);
    }
    if !settings.sleep_enabled || !settings.patrol {
        return;
    }
    {
        let mut live = st.live.lock().unwrap();
        if memory.is_some_and(|m| m >= PATROL_MEMORY) {
            live.patrol_paused = true;
        } else if memory.is_none_or(|m| m < PATROL_RESUME) {
            live.patrol_paused = false;
        }
        if live.patrol_paused || live.patrol.len() >= plan.slots {
            return;
        }
    }
    // the next visits: the sleeping accounts visited longest ago (never visited first)
    let mut next: Vec<(Option<std::time::Instant>, String)> = {
        let store = st.store.lock().unwrap();
        let live = st.live.lock().unwrap();
        store
            .accounts
            .iter()
            .filter(|a| !live.lru.contains(&a.id) && !live.patrol.contains_key(&a.id) && Some(a.id.as_str()) != store.active.as_deref())
            .filter(|a| !(a.shared && !a.wants_shared()) && !live.crashed.contains(&a.id))
            .filter(|a| {
                // once around is enough for now: an account is visited again only after a pause
                let pause = if live.patrol_empty.get(&a.id).is_some_and(|n| *n >= 2) { PATROL_SIGNED_OUT } else { std::time::Duration::from_secs(plan.again_secs) };
                live.patrol_seen.get(&a.id).is_none_or(|(t, _)| now.duration_since(*t) >= pause)
            })
            .map(|a| (live.patrol_seen.get(&a.id).map(|(t, _)| *t), a.id.clone()))
            .collect()
    };
    next.sort();
    // one new visit per check: the pages load one after another, not all in the same second
    let free = plan.slots.saturating_sub(st.live.lock().unwrap().patrol.len()).min(1);
    let mut created = false;
    for (_, id) in next.into_iter().take(free) {
        let _life = lifecycle(app);
        if app.get_webview(&label_of(&id)).is_some() {
            continue;
        }
        let account = {
            let store = st.store.lock().unwrap();
            let mut live = st.live.lock().unwrap();
            // checked again: opened or visited meanwhile
            match store.accounts.iter().find(|a| a.id == id) {
                Some(a) if !live.lru.contains(&id) && !live.patrol.contains_key(&id) && store.active.as_deref() != Some(id.as_str()) => {
                    live.patrol.insert(id.clone(), (now, false));
                    a.clone()
                }
                _ => continue,
            }
        };
        match create_account_webview(app, &account) {
            Ok(_) => created = true,
            Err(e) => {
                diag(app, &id, &format!("patrol: could not wake ({e})"));
                let only = personal_only(app, &id);
                let mut live = st.live.lock().unwrap();
                live.patrol.remove(&id);
                let n = counted(&live, &id, only);
                live.patrol_seen.insert(id.clone(), (now, n));
            }
        }
    }
    // a new hidden page gets its low memory target; nothing to place when no visit started
    if created {
        layout(app);
    }
}

/// The patrol while there is no network: no visit starts, and a visit that runs out says nothing about its
/// account (no chat list came because the network is down, not because it signed out, and no unread count was
/// read): it just goes back to sleep, without counting it as a visit.
fn patrol_offline(app: &AppHandle, now: std::time::Instant, visit_max: std::time::Duration) {
    let st = app.state::<AppState>();
    let over: Vec<String> = {
        let live = st.live.lock().unwrap();
        live.patrol
            .iter()
            .filter(|(id, (t, _))| !keeps_awake(&live, id.as_str()) && now.duration_since(*t) >= visit_max)
            .map(|(id, _)| id.clone())
            .collect()
    };
    for id in over {
        let _life = lifecycle(app);
        let to_sleep = {
            let store = st.store.lock().unwrap();
            let mut live = st.live.lock().unwrap();
            live.patrol.remove(&id).is_some() && {
                let stay = !sleepable(&store, &live, &id);
                if stay && !live.lru.contains(&id) {
                    live.lru.insert(0, id.clone());
                }
                !stay
            }
        };
        if to_sleep {
            sleep(app, &id);
        }
    }
}

/// Addresses checked for "is there a network at all": by IP (no name lookup), three different providers, so one
/// blocked or down still leaves the others.
const NET_PROBES: [([u8; 4], u16); 3] = [([1, 1, 1, 1], 443), ([8, 8, 8, 8], 443), ([77, 88, 8, 8], 443)];
/// The answer is kept this long; asked every 5 seconds by the patrol and the watchdog.
const NET_CACHE: std::time::Duration = std::time::Duration::from_secs(20);

/// The proxies the accounts go through (at most four): where only they get out, NET_PROBES never answer. The
/// second value: some account goes through WireGuard, which cannot be asked this way.
fn net_exits(app: &AppHandle) -> (Vec<(String, u16)>, bool) {
    let st = app.state::<AppState>();
    let store = st.store.lock().unwrap();
    let mut proxies: Vec<(String, u16)> = Vec::new();
    let mut tunnel = false;
    for a in &store.accounts {
        tunnel |= a.pool;
        let Some(p) = a.proxy.as_deref().filter(|p| !p.trim().is_empty()) else { continue };
        match store::parse_proxy(p) {
            Ok(url) => {
                if let (Some(host), Some(port)) = (url.host_str(), url.port_or_known_default()) {
                    let at = (host.trim_matches(['[', ']']).to_string(), port);
                    if proxies.len() < 4 && !proxies.contains(&at) {
                        proxies.push(at);
                    }
                }
            }
            Err(_) => tunnel = true,
        }
    }
    (proxies, tunnel)
}

/// Whether the system has a way out to the internet (its routing table is asked, nothing is sent).
fn has_route() -> bool {
    std::net::UdpSocket::bind(("0.0.0.0", 0)).is_ok_and(|s| s.connect(("8.8.8.8", 443)).is_ok())
}

/// Whether the computer has a network: any of NET_PROBES or of the accounts' proxies answers. Without one the patrol and the watchdog wait
/// (an empty chat list or a page that does not load then says nothing about the account). Not on the main thread.
fn net_up(app: &AppHandle) -> bool {
    static LAST: std::sync::OnceLock<Mutex<Option<(std::time::Instant, bool)>>> = std::sync::OnceLock::new();
    let last = LAST.get_or_init(Default::default);
    if let Some((t, up)) = *last.lock().unwrap() {
        if t.elapsed() < NET_CACHE {
            return up;
        }
    }
    let (proxies, tunnel) = net_exits(app);
    // all asked at once: without a network the answer takes one timeout, not one after another
    let (tx, rx) = std::sync::mpsc::channel();
    let mut asked = 0;
    let mut ask = |target: Box<dyn FnOnce() -> Option<std::net::SocketAddr> + Send>| {
        let tx = tx.clone();
        asked += 1;
        std::thread::spawn(move || {
            let ok = target().is_some_and(|a| std::net::TcpStream::connect_timeout(&a, std::time::Duration::from_millis(1500)).is_ok());
            let _ = tx.send(ok);
        });
    };
    for (ip, port) in NET_PROBES {
        ask(Box::new(move || Some(std::net::SocketAddr::from((ip, port)))));
    }
    for (host, port) in proxies {
        ask(Box::new(move || std::net::ToSocketAddrs::to_socket_addrs(&(host.as_str(), port)).ok()?.next()));
    }
    let until = std::time::Instant::now() + std::time::Duration::from_secs(3);
    let mut up = false;
    for _ in 0..asked {
        match rx.recv_timeout(until.saturating_duration_since(std::time::Instant::now())) {
            Ok(true) => {
                up = true;
                break;
            }
            Ok(false) => {}
            Err(_) => break,
        }
    }
    let up = up || (tunnel && has_route());
    *last.lock().unwrap() = Some((std::time::Instant::now(), up));
    up
}

/// The watchdog of blank and stuck pages (as frameWatchdog.ts in Hivo for Telegram): inject.js gives a sign of
/// life every 10 seconds (acc_alive) and says once Gem Space's interface shows something. An awake account whose
/// page gives none for WATCH_SILENT after it started loading, whose signs stopped for WATCH_STALE (the page
/// hangs), whose interface still shows nothing after WATCH_EMPTY, or that stays on about:blank, is loaded again.
/// Each such reload counts with the page process failures (FAILURE_WINDOW, MAX_FAILURES): a page that keeps
/// getting stuck sleeps until it is opened, and every reload doubles the wait before the next one.
const WATCH_SILENT: std::time::Duration = std::time::Duration::from_secs(60);
/// More than the once a minute Chromium allows timers of a hidden page that has been hidden for long.
const WATCH_STALE: std::time::Duration = std::time::Duration::from_secs(180);
const WATCH_EMPTY_OPEN: std::time::Duration = std::time::Duration::from_secs(45);
const WATCH_EMPTY_HIDDEN: std::time::Duration = std::time::Duration::from_secs(120);

/// Why the watchdog reloads a page: Some(reason) or None while it looks fine. `alive`: its last sign of life and
/// whether its interface showed something; `blank`: its address is about:blank or empty; `factor`: the backoff.
fn stuck_reason(
    since_start: std::time::Duration,
    alive: Option<(std::time::Duration, bool)>,
    blank: bool,
    open: bool,
    factor: u32,
) -> Option<&'static str> {
    if blank {
        return (since_start >= WATCH_SILENT * factor).then_some("blank page");
    }
    match alive {
        None => (since_start >= WATCH_SILENT * factor).then_some("no sign of life"),
        Some((ago, _)) if ago >= WATCH_STALE * factor => Some("page stopped answering"),
        Some((_, false)) if since_start >= if open { WATCH_EMPTY_OPEN } else { WATCH_EMPTY_HIDDEN } * factor => {
            Some("interface still empty")
        }
        Some(_) => None,
    }
}

fn watchdog(app: &AppHandle) {
    let st = app.state::<AppState>();
    let now = std::time::Instant::now();
    let awake: Vec<(String, Webview)> =
        app.webviews().into_iter().filter_map(|(label, wv)| id_of(&label).map(|id| (id.to_string(), wv))).collect();
    {
        // pages that went away take their watch with them
        let mut live = st.live.lock().unwrap();
        live.page_start.retain(|id, _| awake.iter().any(|(a, _)| a == id));
        live.alive.retain(|id, _| awake.iter().any(|(a, _)| a == id));
    }
    if awake.is_empty() || !net_up(app) {
        return;
    }
    for (id, wv) in awake {
        let Ok(url) = wv.url() else { continue };
        let blank = url.as_str().is_empty() || url.as_str().starts_with("about:blank");
        // a page elsewhere (a file Gem Space made, a blocked address) is none of the watchdog's business
        if !blank && !is_gem(&url) {
            continue;
        }
        let reason = {
            let store = st.store.lock().unwrap();
            let mut live = st.live.lock().unwrap();
            let Some(start) = live.page_start.get(&id).copied() else { continue };
            // a forward or a broadcast message in it: left alone (it ends with an answer or a timeout); so is a page
            // whose proxy or VPN exit is known not to get through (reloading it would not help)
            if keeps_awake(&live, &id)
                || live.relocating.contains(&id)
                || live.proxy_dead.contains_key(&id)
                || live.pool_wait.contains_key(&id)
            {
                continue;
            }
            // the earlier failures of the last minutes: each one doubles the wait (1, 2, 4, 8)
            let recent = live.failures.get(&id).map_or(0, |l| l.iter().filter(|t| now.duration_since(**t) < FAILURE_WINDOW).count());
            let factor = 1u32 << recent.min(3);
            let alive = live.alive.get(&id).filter(|(t, _)| *t >= start).map(|(t, ui)| (now.duration_since(*t), *ui));
            let open = store.active.as_deref() == Some(id.as_str());
            match stuck_reason(now.duration_since(start), alive, blank, open, factor) {
                None => continue,
                Some(r) => {
                    let list = live.failures.entry(id.clone()).or_default();
                    list.retain(|t| now.duration_since(*t) < FAILURE_WINDOW);
                    list.push(now);
                    let n = list.len();
                    // waits afresh from now even if the page never says it starts loading again
                    live.page_start.insert(id.clone(), now);
                    (r, n)
                }
            }
        };
        let (why, recent) = reason;
        let what = recovery_for(1, recent, false);
        diag(app, &id, &format!("watchdog: {why}: {what:?}"));
        safe::log(&format!("watchdog [{id}]: {why}: {what:?}"));
        if what == Recovery::Sleep {
            {
                let _life = lifecycle(app);
                sleep(app, &id);
            }
            st.live.lock().unwrap().crashed.insert(id.clone());
            publish(app);
        } else if blank {
            let _ = wv.navigate(GEM_URL.parse().unwrap());
        } else {
            let _ = wv.reload();
        }
    }
}

/// Makes sure the account is loaded and marks it as just used. The caller holds lifecycle().
fn wake(app: &AppHandle, id: &str) -> tauri::Result<()> {
    let account = {
        let st = app.state::<AppState>();
        let store = st.store.lock().unwrap();
        store.accounts.iter().find(|a| a.id == id).cloned()
    };
    let Some(account) = account else { return Ok(()) };
    if app.get_webview(&label_of(id)).is_none() {
        match create_account_webview(app, &account) {
            // the patrol (or another command) created it in the meantime: it is awake, which is all we need
            Err(tauri::Error::WebviewLabelAlreadyExists(_)) => {}
            Err(e) => return Err(e),
            Ok(_) => check_proxy_of(app, &account),
        }
    }
    {
        let st = app.state::<AppState>();
        let mut live = st.live.lock().unwrap();
        live.lru.retain(|x| x != id);
        live.lru.push(id.to_string());
        // opened during a patrol visit: from now on a normal awake account
        live.patrol.remove(id);
        live.crashed.remove(id);
    }
    Ok(())
}

/// A page with a proxy just opened: whether its proxy gets through to Gem Space (page and server, relay::check),
/// in the background. A proxy that died shows Gem Space's sign-in page although the account is still signed in;
/// the rail then marks the account (proxy_trouble).
fn check_proxy_of(app: &AppHandle, account: &Account) {
    if let Some(conf) = account.proxy.as_deref().filter(|p| !account.shared && store::is_wg(p)).and_then(|p| wg::parse(p).ok()) {
        let (app, id) = (app.clone(), account.id.clone());
        tauri::async_runtime::spawn(async move {
            match wg::check(conf).await {
                Ok(_) => proxy_trouble(&app, &id, None),
                Err(e) => {
                    diag(&app, &id, &format!("wireguard check failed: {e}"));
                    proxy_trouble(&app, &id, Some(e));
                }
            }
        });
        return;
    }
    let Some(url) = account.proxy.as_deref().filter(|_| !account.shared).and_then(|p| store::parse_proxy(p).ok()) else {
        return;
    };
    let (app, id) = (app.clone(), account.id.clone());
    tauri::async_runtime::spawn(async move {
        match relay::check(&url).await {
            Ok(_) => proxy_trouble(&app, &id, None),
            Err(e) => {
                diag(&app, &id, &format!("proxy check failed: {}", e.text()));
                proxy_trouble(&app, &id, Some(e.text()));
            }
        }
    });
}

/// Marks (Some: why) or clears (None) an account whose proxy does not get through to Gem Space, for the rail.
fn proxy_trouble(app: &AppHandle, id: &str, why: Option<String>) {
    let changed = {
        let st = app.state::<AppState>();
        let mut live = st.live.lock().unwrap();
        match why {
            Some(w) => live.proxy_dead.insert(id.to_string(), w.clone()) != Some(w),
            None => live.proxy_dead.remove(id).is_some(),
        }
    };
    if changed {
        publish(app);
    }
}

/// Wakes a pinned account in the background, hidden, unless memory is short (at start and when it is pinned).
/// Not on the main thread.
fn wake_pinned(app: &AppHandle, id: &str) {
    if memory_load().is_some_and(|m| m >= MEMORY_HIGH) {
        return;
    }
    {
        let _life = lifecycle(app);
        let st = app.state::<AppState>();
        let pinned = st.store.lock().unwrap().accounts.iter().any(|a| a.id == id && a.pinned);
        if !pinned || st.live.lock().unwrap().lru.iter().any(|x| x == id) {
            return;
        }
        if let Err(e) = wake(app, id) {
            diag(app, id, &format!("pinned: could not wake ({e})"));
            return;
        }
    }
    enforce_sleep(app);
    layout(app);
    publish(app);
}

/// Closes the least recently used accounts beyond the limit. The active and pinned ones never sleep.
fn enforce_sleep(app: &AppHandle) {
    let _life = lifecycle(app);
    let st = app.state::<AppState>();
    let victims: Vec<String> = {
        let store = st.store.lock().unwrap();
        if !store.settings.sleep_enabled {
            return;
        }
        let limit = store.settings.max_awake.max(1);
        let live = st.live.lock().unwrap();
        let candidates: Vec<&String> = live.lru.iter().filter(|id| sleepable(&store, &live, id.as_str())).collect();
        let awake_unpinned_limit = limit.saturating_sub(live.lru.len() - candidates.len());
        let extra = candidates.len().saturating_sub(awake_unpinned_limit);
        candidates.into_iter().take(extra).cloned().collect()
    };
    for id in victims {
        sleep(app, &id);
    }
}

/// Closes the account's page. The caller holds lifecycle().
fn sleep(app: &AppHandle, id: &str) {
    if let Some(wv) = app.get_webview(&label_of(id)) {
        let _ = wv.close();
    }
    let only = personal_only(app, id);
    let st = app.state::<AppState>();
    let mut live = st.live.lock().unwrap();
    live.lru.retain(|x| x != id);
    live.patrol.remove(id);
    live.loaded.remove(id);
    live.low_mem.remove(id);
    // its next page starts without the menus' data, so it gets it in full again
    live.meta_sent.remove(id);
    live.busy.remove(id);
    live.chats_seen.remove(id);
    live.off_gem.remove(id);
    page_gone(&mut live, id);
    // what it showed when it fell asleep: the patrol announces only what came after
    let n = counted(&live, id, only);
    live.patrol_seen.insert(id.to_string(), (std::time::Instant::now(), n));
}

fn switch_to(app: &AppHandle, id: &str) -> Result<(), String> {
    let st = app.state::<AppState>();
    let animate: bool;
    {
        let store = st.store.lock().unwrap();
        if !store.accounts.iter().any(|a| a.id == id) {
            return Err("нет такого аккаунта".into());
        }
        st.live.lock().unwrap().opening = Some(id.to_string());
    }
    {
        let _life = lifecycle(app);
        wake(app, id).map_err(|e| e.to_string())?;
        let mut store = st.store.lock().unwrap();
        let mut live = st.live.lock().unwrap();
        // the user asked for another account while this one loaded: it stays awake behind it
        if live.opening.as_deref() != Some(id) || !store.accounts.iter().any(|a| a.id == id) {
            return Ok(());
        }
        // another account (not the first one shown): its page comes in from the left (inject.js)
        animate = store.active.as_deref().is_some_and(|a| a != id);
        // the rail must show it; at the start the group picked before stays
        if store.active.as_deref() != Some(id) {
            store.groups.reveal(id);
        }
        store.active = Some(id.to_string());
        live.attention.remove(id);
    }
    enforce_sleep(app);
    if st.store.lock().unwrap().active.as_deref() != Some(id) {
        return Ok(());
    }
    layout(app);
    if let Some(wv) = app.get_webview(&label_of(id)).filter(|_| !lock::is_locked(app)) {
        let _ = wv.set_focus();
        if animate {
            let _ = wv.eval("window.__hvEnter && window.__hvEnter()");
        }
    }
    save(app);
    publish(app);
    Ok(())
}

fn cycle(app: &AppHandle, step: i64) {
    let next = {
        let st = app.state::<AppState>();
        let store = st.store.lock().unwrap();
        // the accounts on the rail: a group leaves the others out
        let shown: Vec<&Account> = store.accounts.iter().filter(|a| store.groups.shows(&a.id)).collect();
        let n = shown.len() as i64;
        if n == 0 {
            return;
        }
        let cur = store.active.as_ref().and_then(|a| shown.iter().position(|x| &x.id == a)).unwrap_or(0) as i64;
        shown[((cur + step).rem_euclid(n)) as usize].id.clone()
    };
    let _ = switch_to(app, &next);
}

fn by_index(app: &AppHandle, idx: usize) {
    let id = {
        let st = app.state::<AppState>();
        let store = st.store.lock().unwrap();
        store.accounts.iter().filter(|a| store.groups.shows(&a.id)).nth(idx).map(|a| a.id.clone())
    };
    if let Some(id) = id {
        let _ = switch_to(app, &id);
    }
}

/// The user looks at the open account: its mark of new messages goes (not while the lock page covers it).
pub(crate) fn seen(app: &AppHandle) {
    if lock::is_locked(app) {
        return;
    }
    let st = app.state::<AppState>();
    let active = st.store.lock().unwrap().active.clone();
    if active.is_some_and(|id| st.live.lock().unwrap().attention.remove(&id)) {
        publish(app);
    }
}

fn show_main(app: &AppHandle) {
    if let Some(w) = main_window(app) {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
    lock::refocus(app);
}

// ---------- commands of the rail (local UI) ----------
// They are async so that they run off the main thread: creating a webview waits for the main thread.

#[tauri::command]
async fn get_state(app: AppHandle) -> StateView {
    let mut view = snapshot(&app);
    // the rail asks when it (re)loads: it gets every chat picture here, and later only new ones
    let st = app.state::<AppState>();
    let mut live = st.live.lock().unwrap();
    live.avatars_sent = live.avatars.keys().cloned().collect();
    view.avatars = Some(live.avatars.clone());
    view
}

#[tauri::command]
async fn add_account(app: AppHandle, name: String, color: String, proxy: Option<String>) -> Result<String, String> {
    let proxy = proxy.map(|p| p.trim().to_string()).filter(|p| !p.is_empty());
    if let Some(p) = proxy.as_deref() {
        store::check_net(p)?;
    }
    let (name, color) = (store::clean_name(&name, 40), store::clean_color(&color));
    let id = {
        let st = app.state::<AppState>();
        let mut store = st.store.lock().unwrap();
        if store.accounts.len() >= store::MAX_ACCOUNTS {
            return Err(format!("Не больше {} аккаунтов", store::MAX_ACCOUNTS));
        }
        let id = store::new_id();
        let n = store.accounts.len() + 1;
        let name = if name.is_empty() { format!("Аккаунт {n}") } else { name };
        let mut account = Account::new(id.clone(), name, color, proxy, false);
        // a new account has no data yet: without a proxy it starts in the shared browser right away
        account.shared = account.wants_shared();
        // every account counts personal chats only («для всех аккаунтов»): so does a new one
        account.personal_only = !store.accounts.is_empty() && store.accounts.iter().all(|a| a.personal_only);
        store.accounts.push(account);
        // it joins the group on the rail: it would not be seen there otherwise
        let shown = store.groups.current.clone();
        store.groups.put(&id, &shown);
        id
    };
    save(&app);
    switch_to(&app, &id)?;
    Ok(id)
}

/// «Микрофон и камера» of one account on or off (right-click menu of its tile): off, its page gets neither.
#[tauri::command]
async fn set_calls(app: AppHandle, id: String, on: bool) -> Result<(), String> {
    {
        let st = app.state::<AppState>();
        let mut store = st.store.lock().unwrap();
        let a = store.accounts.iter_mut().find(|a| a.id == id).ok_or("нет такого аккаунта")?;
        a.no_calls = !on;
    }
    save(&app);
    publish(&app);
    // the page asked already: a reload makes it ask again
    if let Some(wv) = app.get_webview(&label_of(&id)) {
        let _ = wv.eval("location.reload()");
    }
    Ok(())
}

// ---------- «Пул VPN» (pool.rs), as in Hivo WA and Hivo Max ----------

fn now_secs() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

fn roll() -> u64 {
    let mut b = [0u8; 8];
    let _ = getrandom::getrandom(&mut b);
    u64::from_le_bytes(b)
}

const USER_IN_IT: &str = "вы сейчас в этом аккаунте";

/// Why the account's exit must not change right now, if it must not.
fn pool_busy(app: &AppHandle, id: &str) -> Option<&'static str> {
    let st = app.state::<AppState>();
    let store = st.store.lock().unwrap();
    let now = now_ms();
    if store.sent_at.get(id).is_some_and(|v| v.iter().any(|t| now - *t < 3 * 60_000)) {
        return Some("с этого аккаунта идёт рассылка");
    }
    let focused = main_window(app).and_then(|w| w.is_focused().ok()).unwrap_or(false);
    if focused && store.active.as_deref() == Some(id) {
        return Some(USER_IN_IT);
    }
    None
}

/// Gives a pool account its next exit (or a first one). True when it got one.
fn pool_take(app: &AppHandle, store: &mut store::Store, id: &str) -> bool {
    let prefer = store.pool.view().countries.into_iter().map(|(c, _)| c).find(|c| c != "?").unwrap_or_default();
    let st = app.state::<AppState>();
    match store.pool.choose(id, &prefer, roll()) {
        Ok(exit) => {
            store.pool.assign(id, &exit, now_secs());
            st.live.lock().unwrap().pool_short.remove(id);
            true
        }
        Err(short) => {
            st.live.lock().unwrap().pool_short.insert(id.to_string(), short);
            false
        }
    }
}

/// Changes the account's exit: the new one goes behind its lane (same port) and its page reloads. `asked`: the
/// user pressed «Сменить выход» (being in the account is then no reason to wait). Ok(false) = nothing to change to.
fn pool_change(app: &AppHandle, id: &str, asked: bool) -> Result<bool, String> {
    let has_exit = app.state::<AppState>().store.lock().unwrap().pool.net_of(id).is_some();
    if has_exit {
        if let Some(why) = pool_busy(app, id).filter(|w| !(asked && *w == USER_IN_IT)) {
            app.state::<AppState>().live.lock().unwrap().pool_wait.insert(id.to_string(), why.to_string());
            return Err(format!("Сейчас нельзя: {why}. Смена пройдёт, когда закончится."));
        }
    }
    let (net, shared) = {
        let st = app.state::<AppState>();
        let mut store = st.store.lock().unwrap();
        let Some(shared) = store.accounts.iter().find(|a| a.id == id && a.pool).map(|a| a.shared) else {
            return Ok(false);
        };
        if !pool_take(app, &mut store, id) {
            return Ok(false);
        }
        (store.pool.net_of(id).cloned(), shared)
    };
    save(app);
    app.state::<AppState>().live.lock().unwrap().pool_wait.remove(id);
    // an account still in the shared browser gets its lane at the restart; a running one switches now
    if !shared {
        if let Some(wv) = app.get_webview(&label_of(id)) {
            net::set_lane(tauri::async_runtime::handle().inner(), id, net.as_ref())?;
            let _ = wv.eval("location.reload()");
        }
    }
    Ok(true)
}

/// Every 15 seconds: accounts whose exit is due change it, accounts without one get one.
fn pool_tick(app: &AppHandle) {
    let now = now_secs();
    let todo: Vec<String> = {
        let st = app.state::<AppState>();
        let store = st.store.lock().unwrap();
        store
            .accounts
            .iter()
            .filter(|a| a.pool && !store.pool.exits.is_empty())
            .filter(|a| store.pool.net_of(&a.id).is_none() || store.pool.due(&a.id, now))
            .map(|a| a.id.clone())
            .collect()
    };
    if todo.is_empty() {
        return;
    }
    for id in todo {
        let _ = pool_change(app, &id, false);
    }
    publish(app);
}

#[derive(Deserialize)]
struct PoolFile {
    name: String,
    text: String,
}

#[derive(Serialize)]
struct PoolAdded {
    added: usize,
    /// already in the pool
    same: usize,
    errors: Vec<String>,
}

/// Adds exits: WireGuard config files and / or a list of proxies.
#[tauri::command]
async fn pool_add(app: AppHandle, files: Vec<PoolFile>, list: Option<String>) -> Result<PoolAdded, String> {
    let mut exits = Vec::new();
    let mut errors = Vec::new();
    for f in files.iter().take(500) {
        let (ex, bad) = pool::exits_from_text(&f.name, &f.text);
        exits.extend(ex);
        errors.extend(bad);
    }
    if let Some(list) = list {
        let (ex, bad) = pool::exits_from_text("", &list);
        exits.extend(ex);
        errors.extend(bad);
    }
    let total = exits.len();
    let added = app.state::<AppState>().store.lock().unwrap().pool.add(exits);
    save(&app);
    let app2 = app.clone();
    safe::spawn("job", move || pool_tick(&app2));
    publish(&app);
    Ok(PoolAdded { added, same: total - added, errors })
}

/// Removes one exit, or all of them (`exit` none). Accounts that had it get another one.
#[tauri::command]
async fn pool_remove(app: AppHandle, exit: Option<String>) -> Result<(), String> {
    let lost: Vec<String> = {
        let st = app.state::<AppState>();
        let mut store = st.store.lock().unwrap();
        let ids: Vec<String> = match &exit {
            Some(e) => vec![e.clone()],
            None => store.pool.exits.iter().map(|e| e.id.clone()).collect(),
        };
        let mut lost = Vec::new();
        for e in ids {
            lost.extend(store.pool.remove(&e));
        }
        for id in &lost {
            store.pool.leave(id);
        }
        lost
    };
    save(&app);
    for id in &lost {
        // another exit at once if there is one; else its lane refuses (offline rather than straight)
        if !pool_change(&app, id, true).unwrap_or(false) {
            let _ = net::set_lane(tauri::async_runtime::handle().inner(), id, None);
        }
    }
    publish(&app);
    Ok(())
}

/// How often exits change (days, 0 = only by hand) and whether only within the same country.
#[tauri::command]
async fn pool_config(app: AppHandle, every_days: u32, same_country: bool) -> Result<(), String> {
    {
        let st = app.state::<AppState>();
        let mut store = st.store.lock().unwrap();
        store.pool.every_days = every_days.min(90);
        store.pool.same_country = same_country;
    }
    save(&app);
    publish(&app);
    Ok(())
}

/// The account takes part in the pool (gets an exit at once), or leaves it. Returns true when Hivo Space must
/// restart for it (the account moves between the shared browser and one of its own, as with a proxy).
#[tauri::command]
async fn pool_account(app: AppHandle, id: String, on: bool) -> Result<bool, String> {
    {
        let st = app.state::<AppState>();
        let mut store = st.store.lock().unwrap();
        let a = store.accounts.iter_mut().find(|a| a.id == id).ok_or("нет такого аккаунта")?;
        if a.pool == on {
            return Ok(false);
        }
        a.pool = on;
        if !on {
            store.pool.leave(&id);
            let mut live = st.live.lock().unwrap();
            live.pool_short.remove(&id);
            live.pool_wait.remove(&id);
        }
    }
    save(&app);
    if on {
        let _ = pool_change(&app, &id, true);
    } else {
        let _ = net::set_lane(tauri::async_runtime::handle().inner(), &id, None);
    }
    let restart = after_proxy_change(&app, &id);
    publish(&app);
    Ok(restart)
}

/// «Сменить выход сейчас».
#[tauri::command]
async fn pool_rotate(app: AppHandle, id: String) -> Result<bool, String> {
    let r = pool_change(&app, &id, true);
    publish(&app);
    r
}

/// «Только личные сообщения» on or off for one account, or for all of them (`id` none): their red dot, count
/// and notifications then count personal chats only.
#[tauri::command]
async fn set_personal_only(app: AppHandle, id: Option<String>, on: bool) -> Result<(), String> {
    {
        let st = app.state::<AppState>();
        let mut store = st.store.lock().unwrap();
        let mut found = false;
        for a in store.accounts.iter_mut().filter(|a| id.as_deref().is_none_or(|x| x == a.id)) {
            a.personal_only = on;
            found = true;
        }
        if !found {
            return Err("нет такого аккаунта".into());
        }
    }
    save(&app);
    publish(&app);
    Ok(())
}

/// Checks a proxy before it is saved: opens a connection through it to Gem Space. Returns the time it took in
/// milliseconds, or why it failed.
#[tauri::command]
async fn check_proxy(proxy: String) -> Result<u64, String> {
    if store::is_wg(&proxy) {
        return wg::check(wg::parse(&proxy)?).await;
    }
    let url = store::parse_proxy(&proxy)?;
    relay::check(&url).await.map(|ms| ms as u64).map_err(|e| e.text())
}

/// Returns true when the account has to be restarted for a new proxy to apply.
#[tauri::command]
async fn update_account(
    app: AppHandle,
    id: String,
    name: String,
    color: String,
    proxy: Option<String>,
    pinned: bool,
) -> Result<bool, String> {
    let proxy = proxy.map(|p| p.trim().to_string()).filter(|p| !p.is_empty());
    if let Some(p) = proxy.as_deref() {
        store::check_net(p)?;
    }
    let (name, color) = (store::clean_name(&name, 40), store::clean_color(&color));
    let (proxy_changed, pin_on) = {
        let st = app.state::<AppState>();
        let mut store = st.store.lock().unwrap();
        let a = store.accounts.iter_mut().find(|a| a.id == id).ok_or("нет такого аккаунта")?;
        if !name.is_empty() {
            a.name = name;
        }
        a.color = color;
        let pin_on = pinned && !a.pinned;
        a.pinned = pinned;
        let changed = a.proxy != proxy;
        a.proxy = proxy;
        (changed, pin_on)
    };
    save(&app);
    if proxy_changed {
        app.state::<AppState>().live.lock().unwrap().proxy_dead.remove(&id);
    }
    let restart = proxy_changed && after_proxy_change(&app, &id);
    publish(&app);
    // a pinned account is always awake
    if pin_on {
        safe::spawn("job", move || wake_pinned(&app, &id));
    }
    Ok(restart)
}

/// After an account's proxy was set, changed or removed: its local proxy server stops (relay.rs); an account
/// of the shared browser that now has a proxy sleeps until the restart (it would stay online there without it,
/// and cannot be opened before the restart, see create_account_webview). Returns whether Hivo Space must
/// restart for the new proxy: it moves between the shared browser and one of its own at the next start
/// (store::prepare_profiles), and WebView2 takes a proxy when the account's browser starts, so a running
/// account keeps the old one. The rail shows it (AccountView::restart_needed).
fn after_proxy_change(app: &AppHandle, id: &str) -> bool {
    relay::stop(id);
    let (shared, moves) = {
        let st = app.state::<AppState>();
        let store = st.store.lock().unwrap();
        match store.accounts.iter().find(|a| a.id == id) {
            Some(a) => (a.shared, a.shared != a.wants_shared()),
            None => return false,
        }
    };
    let running = app.get_webview(&label_of(id)).is_some();
    if moves && running && shared {
        diag(app, id, "proxy set: the account sleeps until the restart");
        {
            let _life = lifecycle(app);
            sleep(app, id);
        }
        layout(app);
    }
    let restart = moves || running;
    if restart {
        app.state::<AppState>().live.lock().unwrap().restart_needed.insert(id.to_string());
    }
    restart
}

#[tauri::command]
async fn remove_account(app: AppHandle, id: String) -> Result<(), String> {
    relay::stop(&id);
    {
        let _life = lifecycle(&app);
        sleep(&app, &id);
    }
    let next = {
        let st = app.state::<AppState>();
        let mut store = st.store.lock().unwrap();
        let before = store.accounts.len();
        // a pool account or one with its own WireGuard has a lane (net.rs) whose tunnel must stop with it
        let had_lane = store.accounts.iter().any(|a| a.id == id && (a.pool || a.proxy.as_deref().is_some_and(store::is_wg)));
        store.accounts.retain(|a| a.id != id);
        // only the folders of an account that was here are deleted, never what an id from the rail names
        if store.accounts.len() == before {
            return Err("нет такого аккаунта".into());
        }
        store.pending_delete.push(id.clone());
        let prefix = format!("{id}|");
        store.chat_labels.retain(|k, _| !k.starts_with(&prefix));
        store.meta.forget_account(&id);
        store.clean_groups();
        store.sent.remove(&id);
        store.sent_at.remove(&id);
        store.repeat_book.forget_account(&id);
        store.journal.forget_account(&id);
        store.ai_book.handoff.retain(|k, _| !k.starts_with(&prefix));
        // its exit of «Пул VPN» is free again for the other accounts
        store.pool.leave(&id);
        let mut live = st.live.lock().unwrap();
        live.pool_short.remove(&id);
        live.pool_wait.remove(&id);
        live.unread.remove(&id);
        live.personal.remove(&id);
        live.attention.remove(&id);
        live.feed.clear(Some(&id));
        live.chats.remove(&id);
        prune_avatars(&mut live);
        live.patrol_seen.remove(&id);
        live.patrol_empty.remove(&id);
        live.restart_needed.remove(&id);
        live.crashed.remove(&id);
        let next = if store.active.as_deref() == Some(id.as_str()) {
            store.active = None;
            // the next one of the group on the rail, when it has any left
            store.accounts.iter().find(|a| store.groups.shows(&a.id)).or(store.accounts.first()).map(|a| a.id.clone())
        } else {
            None
        };
        (next, had_lane)
    };
    let (next, had_lane) = next;
    if had_lane {
        let _ = net::set_lane(tauri::async_runtime::handle().inner(), &id, None);
    }
    save(&app);
    // the account's browser process lets go of its files a little after the close
    let app2 = app.clone();
    safe::spawn("job", move || {
        std::thread::sleep(std::time::Duration::from_secs(3));
        store::purge_deleted(&app2);
    });
    if let Some(next) = next {
        switch_to(&app, &next)?;
    } else {
        layout(&app);
        publish(&app);
    }
    Ok(())
}

/// «Группы аккаунтов»: the list as the settings leave it.
#[tauri::command]
async fn groups_set(app: AppHandle, list: Vec<groups::Group>) {
    {
        let st = app.state::<AppState>();
        let mut store = st.store.lock().unwrap();
        store.groups.list = list;
        store.clean_groups();
    }
    save(&app);
    publish(&app);
}

/// The group the rail shows ("" = every account).
#[tauri::command]
async fn group_show(app: AppHandle, id: String) {
    {
        let st = app.state::<AppState>();
        let mut store = st.store.lock().unwrap();
        store.groups.current = id;
        store.clean_groups();
    }
    save(&app);
    publish(&app);
}

/// Moves the account into a group, out of any other ("" = into none).
#[tauri::command]
async fn group_put(app: AppHandle, account: String, id: String) {
    {
        let st = app.state::<AppState>();
        let mut store = st.store.lock().unwrap();
        store.groups.put(&account, &id);
        store.clean_groups();
    }
    save(&app);
    publish(&app);
}

#[tauri::command]
async fn move_account(app: AppHandle, id: String, delta: i64) -> Result<(), String> {
    {
        let st = app.state::<AppState>();
        let mut store = st.store.lock().unwrap();
        let n = store.accounts.len() as i64;
        let Some(i) = store.accounts.iter().position(|a| a.id == id) else { return Ok(()) };
        let j = (i as i64 + delta).clamp(0, n - 1) as usize;
        let a = store.accounts.remove(i);
        store.accounts.insert(j, a);
    }
    save(&app);
    publish(&app);
    Ok(())
}

#[tauri::command]
async fn switch_account(app: AppHandle, id: String) -> Result<(), String> {
    switch_to(&app, &id)
}

#[tauri::command]
async fn reload_account(app: AppHandle, id: String) -> Result<(), String> {
    match app.get_webview(&label_of(&id)) {
        Some(wv) => wv.reload().map_err(|e| e.to_string()),
        None => switch_to(&app, &id),
    }
}

#[tauri::command]
async fn sleep_account(app: AppHandle, id: String) -> Result<(), String> {
    let active = app.state::<AppState>().store.lock().unwrap().active.clone();
    if active.as_deref() == Some(id.as_str()) {
        return Err("Открытый аккаунт не усыпляется".into());
    }
    {
        let _life = lifecycle(&app);
        sleep(&app, &id);
    }
    publish(&app);
    Ok(())
}

/// Opens a feed row: switches to its account and clicks the page's notification, which in Gem Space
/// opens the chat. The row leaves the feed.
#[tauri::command]
async fn feed_open(app: AppHandle, key: u64) -> Result<(), String> {
    let item = app.state::<AppState>().live.lock().unwrap().feed.take(key);
    let Some(item) = item else {
        publish(&app);
        return Ok(());
    };
    switch_to(&app, &item.account)?;
    if !item.nid.is_empty() && item.nid.chars().all(|c| c.is_ascii_alphanumeric()) && on_gem(&app, &item.account) {
        if let Some(wv) = app.get_webview(&label_of(&item.account)) {
            let _ = wv.eval(format!("window.__gemspaceOpen && window.__gemspaceOpen('{}')", item.nid));
        }
    }
    Ok(())
}

/// Opens a chat from "Все чаты": switches to its account and clicks the chat's row in the page.
#[tauri::command]
async fn chat_open(app: AppHandle, account: String, name: String) -> Result<(), String> {
    switch_to(&app, &account)?;
    let panel = app.state::<AppState>().live.lock().unwrap().panel;
    let wv = app.get_webview(&label_of(&account)).filter(|_| on_gem(&app, &account));
    if let (Some(wv), Ok(js_name)) = (wv, serde_json::to_string(&name)) {
        let _ = wv.eval(format!("{}window.__gemspaceOpenChat && window.__gemspaceOpenChat({js_name})", focus_js(panel)));
    }
    Ok(())
}

/// One message of a broadcast (рассылка) the user started in "Все чаты": the rail calls this for each chat
/// it picked, with its own random pauses in between. Only a chat the account's page lists, or a phone number
/// checked before (`phone_check`; its name is "tel:<digits>#<user id>#<name>"), only within the account's daily limit. It goes in the background: the account's page is woken
/// hidden if it sleeps (never shown, focused or made the open account) and sends the text through Gem Space's
/// own messaging service without opening the chat (shared/forward.js, `__hoviSendBg`). Only when that is not
/// available in the page ("E_NOBG") is the account shown while its page opens the chat, types the text and
/// sends it (shared/chats.js, `__gemspaceSend`). Returns how many it sent today.
#[tauri::command]
async fn broadcast_send(app: AppHandle, account: String, name: String, text: String, files: Option<Vec<bcfiles::File>>) -> Result<u32, String> {
    let files = files.unwrap_or_default();
    bcfiles::check(&files)?;
    let (n, title) = send_titled(app.clone(), account.clone(), name.clone(), text.clone(), &files, true, None).await?;
    // a number's chat has its own name in Gem Space, by which its answers come
    let name = if by_number(&name) { title } else { name };
    // «Автоповтор»: the chat now waits for an answer (files alone have no text to repeat)
    if !text.trim().is_empty() && !name.is_empty() {
        let st = app.state::<AppState>();
        let mut store = st.store.lock().unwrap();
        let c = store.repeat.clone();
        store.repeat_book.sent_by_us(&c, &account, &name, text.trim(), feed::now_ms());
    }
    save(&app);
    Ok(n)
}

/// A chat of a broadcast by phone numbers: "tel:<digits>#<user id>#<name>" (shared/forward.js).
fn by_number(chat: &str) -> bool {
    chat.starts_with("tel:")
}

/// «По номерам»: whether this phone number has a Gem Space account, asked through `account`'s page
/// (shared/forward.js, `__hoviPhone`). "" = none found, "me" = the account's own number, else JSON {id, name, kept}.
#[tauri::command]
async fn phone_check(app: AppHandle, account: String, phone: String) -> Result<String, String> {
    if !(8..=15).contains(&phone.len()) || !phone.bytes().all(|b| b.is_ascii_digit()) {
        return Err("Это не похоже на номер".into());
    }
    let (mut reserved, mut rx) = Reserved::take(&app, &account, None, "Аккаунт сейчас отправляет сообщение")?;
    wake_hidden(&app, &account)?;
    wait_loaded(&app, &account, true).await?;
    let wv = loaded_page(&app, &account)?;
    if rx.try_recv() != Err(tokio::sync::oneshot::error::TryRecvError::Empty) {
        rx = reserved.renew();
    }
    let token = &reserved.token;
    let _ = wv.eval(format!(
        "if (window.__hoviPhone) window.__hoviPhone('{phone}', '{token}'); \
         else if (window.__gemspaceSent) window.__gemspaceSent({{ token: '{token}', ok: false, error: 'Страница ещё не загрузилась' }});"
    ));
    match tokio::time::timeout(std::time::Duration::from_secs(90), rx).await {
        Ok(Ok((true, found))) => Ok(found),
        Ok(Ok((false, error))) => Err(error.chars().take(200).collect()),
        _ => Err("Страница не ответила".into()),
    }
}

async fn send_text(app: AppHandle, account: String, name: String, text: String, files: &[bcfiles::File], visible: bool, since: Option<u64>) -> Result<u32, String> {
    send_titled(app, account, name, text, files, visible, since).await.map(|(n, _)| n)
}

/// Sends one message as broadcast_send describes; `visible` = it may show the account when the page can not
/// send in the background (a broadcast the user started may, «Автоответ в нерабочее время» never does).
/// `since` (a repeat): refused with "E_ANSWERED" when somebody wrote in the chat after that time (ms).
/// `files` (a broadcast's photos and files) go only in the background: nobody types a file.
/// Also answers the name of a number's chat ("" for the others).
async fn send_titled(app: AppHandle, account: String, name: String, text: String, files: &[bcfiles::File], visible: bool, since: Option<u64>) -> Result<(u32, String), String> {
    let visible = visible && files.is_empty() && !by_number(&name);
    let text = text.trim().to_string();
    if text.is_empty() && files.is_empty() {
        return Err("Пустой текст".into());
    }
    if text.chars().count() > 4000 {
        return Err("Текст длиннее 4000 знаков".into());
    }
    {
        let st = app.state::<AppState>();
        let mut store = st.store.lock().unwrap();
        let today = chrono_day();
        if store.sent_day != today {
            store.sent_day = today;
            store.sent.clear();
        }
        let n = store.sent.get(&account).copied().unwrap_or(0);
        if n >= store.settings.bc_limit {
            return Err(format!("Дневной лимит аккаунта исчерпан ({n})"));
        }
    }
    if hour_wait_of(&app, &account) > 0 {
        return Err(format!("Не больше {} сообщений в час с аккаунта", store::BC_HOUR_MAX));
    }
    let (mut reserved, mut rx) = Reserved::take(&app, &account, (!by_number(&name)).then_some(name.as_str()), "Аккаунт ещё отправляет предыдущее сообщение")?;
    wake_hidden(&app, &account)?;
    // Gem Space's stores are filled once the page has shown its chat list
    wait_loaded(&app, &account, true).await?;
    let wv = loaded_page(&app, &account)?;
    // the page went away and came back while it loaded: nothing was sent yet, the message waits anew
    if rx.try_recv() != Err(tokio::sync::oneshot::error::TryRecvError::Empty) {
        rx = reserved.renew();
    }
    let q = |v: &str| serde_json::to_string(v).unwrap_or_else(|_| "\"\"".into());
    let (jn, jt) = (q(&name), q(&text));
    let jf = bcfiles::for_page(files);
    let since = since.unwrap_or(0);
    let ask = |token: &str| {
        let jk = q(token);
        format!(
            "if (window.__hoviSendBg) window.__hoviSendBg({jn}, {jt}, {jk}, {jf}, {since}); \
             else if (window.__gemspaceSent) window.__gemspaceSent({{ token: {jk}, ok: false, error: 'E_NOBG' }});"
        )
    };
    let _ = wv.eval(ask(&reserved.token));
    // the page waits up to 15 s for the chat in its stores, then Gem Space confirms within 45 s; files take longer
    let patience = bcfiles::patience(files);
    let mut answer = tokio::time::timeout(patience, rx).await;
    // the page has not got the files yet (a new broadcast, or a page loaded anew): they are handed over, once
    if matches!(&answer, Ok(Ok((false, e))) if e.starts_with("E_FILES")) {
        let rx = reserved.renew();
        for f in files {
            let file = f.clone();
            let parts = tauri::async_runtime::spawn_blocking(move || bcfiles::parts(&file)).await.map_err(|e| e.to_string())??;
            for part in parts {
                let _ = wv.eval(part);
                tokio::time::sleep(std::time::Duration::from_millis(5)).await;
            }
        }
        let _ = wv.eval(ask(&reserved.token));
        answer = tokio::time::timeout(patience, rx).await;
    }
    if !visible && matches!(&answer, Ok(Ok((false, e))) if e.starts_with("E_NOBG")) {
        return Err("Страница не может отправить в фоне".into());
    }
    if matches!(&answer, Ok(Ok((false, e))) if e.starts_with("E_NOBG")) {
        // the visible way: the account must be on screen, so not behind the rail's own windows
        let covered = {
            let st = app.state::<AppState>();
            let live = st.live.lock().unwrap();
            live.overlay || live.search
        };
        if covered {
            return Err("E_VIEW: этот аккаунт отправляет только на экране, закройте окно Hivo Space".into());
        }
        let mut rx = reserved.renew();
        switch_to(&app, &account)?;
        wait_loaded(&app, &account, false).await?;
        let wv = loaded_page(&app, &account)?;
        if rx.try_recv() != Err(tokio::sync::oneshot::error::TryRecvError::Empty) {
            rx = reserved.renew();
        }
        let panel = app.state::<AppState>().live.lock().unwrap().panel;
        let jk = q(&reserved.token);
        let _ = wv.eval(format!(
            "{}if (window.__gemspaceSend) window.__gemspaceSend({jn}, {jt}, {jk}); \
             else if (window.__gemspaceSent) window.__gemspaceSent({{ token: {jk}, ok: false, error: 'Страница ещё не загрузилась' }});",
            focus_js(panel)
        ));
        // the page waits up to 20 s for its chat list, then opens the chat, types and sends
        answer = tokio::time::timeout(std::time::Duration::from_secs(60), rx).await;
    }
    match answer {
        Ok(Ok((true, title))) => {
            // several files are several messages, and the limits count messages
            let n = (0..bcfiles::messages(&text, files)).fold(0, |_, _| count_sent(&app, &account));
            save(&app);
            publish(&app);
            Ok((n, title))
        }
        Ok(Ok((false, error))) => {
            // Gem Space did not confirm it in time, or the page went away meanwhile: it may still have gone
            // out, so it counts toward the limits
            if error.starts_with("TIMEOUT") || error.starts_with("GONE") {
                count_sent(&app, &account);
                save(&app);
                publish(&app);
            }
            Err(if error.is_empty() { "Не отправлено".into() } else { error.chars().take(200).collect() })
        }
        Ok(Err(_)) => Err("Страница не ответила".into()),
        Err(_) => {
            // it may still go out: a late answer counts toward the limits all the same (acc_sent)
            let st = app.state::<AppState>();
            let mut live = st.live.lock().unwrap();
            live.waiters.remove(&reserved.token);
            if live.late.len() >= 100 {
                live.late.clear();
            }
            live.late.insert(reserved.token.clone(), account.clone());
            Err("Страница не ответила".into())
        }
    }
}

/// Wakes an account for work in its page without opening it: hidden, without the keyboard, the open account,
/// its attention mark or the window changing. It then counts as an awake account like any other and sleeps
/// again by the usual limit (enforce_sleep) once nothing keeps it awake.
fn wake_hidden(app: &AppHandle, id: &str) -> Result<(), String> {
    let created = {
        let _life = lifecycle(app);
        let had = app.get_webview(&label_of(id)).is_some();
        wake(app, id).map_err(|e| e.to_string())?;
        !had
    };
    enforce_sleep(app);
    // a new hidden page gets its low memory target
    if created {
        layout(app);
        publish(app);
    }
    Ok(())
}

/// A broadcast message or template of one account waiting for its page's answer (Live::waiters). Taken before
/// the account is opened, so nothing puts it to sleep on the way; given back however the command ends.
struct Reserved {
    app: AppHandle,
    account: String,
    token: String,
}

impl Reserved {
    /// Refused while the account already sends a message, puts in a template or forwards (keeps_awake), and
    /// when `chat` is not in its chat list.
    fn take(
        app: &AppHandle,
        account: &str,
        chat: Option<&str>,
        busy: &str,
    ) -> Result<(Reserved, tokio::sync::oneshot::Receiver<(bool, String)>), String> {
        let token = store::new_id();
        let (tx, rx) = tokio::sync::oneshot::channel();
        let st = app.state::<AppState>();
        let mut live = st.live.lock().unwrap();
        if let Some(chat) = chat {
            if !live.chats.get(account).is_some_and(|rows| rows.iter().any(|c| c.name == chat)) {
                return Err("Этого чата нет в списке аккаунта".into());
            }
        }
        if keeps_awake(&live, account) {
            return Err(busy.into());
        }
        live.waiters.insert(token.clone(), (account.to_string(), tx));
        Ok((Reserved { app: app.clone(), account: account.to_string(), token }, rx))
    }

    /// A new token for a second try of the same message (the page has answered the first one).
    fn renew(&mut self) -> tokio::sync::oneshot::Receiver<(bool, String)> {
        let token = store::new_id();
        let (tx, rx) = tokio::sync::oneshot::channel();
        let st = self.app.state::<AppState>();
        let mut live = st.live.lock().unwrap();
        live.waiters.remove(&self.token);
        live.waiters.insert(token.clone(), (self.account.clone(), tx));
        self.token = token;
        rx
    }
}

impl Drop for Reserved {
    fn drop(&mut self) {
        self.app.state::<AppState>().live.lock().unwrap().waiters.remove(&self.token);
    }
}

/// Waits until the account's Gem Space page has loaded and, with `chats`, sent its chat list since it
/// started loading; at most 30 seconds.
async fn wait_loaded(app: &AppHandle, account: &str, chats: bool) -> Result<(), String> {
    let started = std::time::Instant::now();
    let ready = || {
        let st = app.state::<AppState>();
        let live = st.live.lock().unwrap();
        live.loaded.contains(account) && (!chats || live.chats_seen.contains(account))
    };
    while !ready() {
        if started.elapsed() > std::time::Duration::from_secs(30) {
            return Err("Страница аккаунта не загрузилась".into());
        }
        tokio::time::sleep(std::time::Duration::from_millis(250)).await;
    }
    Ok(())
}

/// The account's page after wait_loaded (fetched then: the one from before the wait may be gone), only on
/// Gem Space.
fn loaded_page(app: &AppHandle, account: &str) -> Result<Webview, String> {
    let wv = app.get_webview(&label_of(account)).ok_or("Аккаунт не загружен")?;
    if !on_gem(app, account) {
        return Err("Страница аккаунта не на Gem Space".into());
    }
    Ok(wv)
}

fn now_ms() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
}

/// One more message sent by `account` (a broadcast or a forward): today's count and the last hour's times.
fn count_sent(app: &AppHandle, account: &str) -> u32 {
    let st = app.state::<AppState>();
    let now = now_ms();
    let mut store = st.store.lock().unwrap();
    let times = store.sent_at.entry(account.to_string()).or_default();
    times.retain(|t| now - t < 3_600_000);
    times.push(now);
    let today = chrono_day();
    if store.sent_day != today {
        store.sent_day = today;
        store.sent.clear();
    }
    let n = store.sent.entry(account.to_string()).or_insert(0);
    *n += 1;
    *n
}

/// How long (ms) `account` must wait before its next broadcast or forwarded message (the hourly limit).
fn hour_wait_of(app: &AppHandle, account: &str) -> i64 {
    let st = app.state::<AppState>();
    let store = st.store.lock().unwrap();
    store::hour_wait(store.sent_at.get(account).map(Vec::as_slice).unwrap_or(&[]), now_ms(), store::BC_HOUR_MAX)
}

/// A broadcast's progress written by the rail after each message (broadcast.js), or None once it is over or
/// closed: kept in the state file so a restart of Hivo Space or of the rail does not lose it.
#[tauri::command]
async fn bc_save(app: AppHandle, progress: Option<serde_json::Value>) -> Result<(), String> {
    if progress.as_ref().is_some_and(|p| p.to_string().len() > BC_SAVE_MAX) {
        return Err("Рассылка слишком большая, её ход не сохраняется".into());
    }
    {
        let st = app.state::<AppState>();
        let mut store = st.store.lock().unwrap();
        if store.broadcast.is_none() && progress.is_none() {
            return Ok(());
        }
        store.broadcast = progress;
    }
    save(&app);
    Ok(())
}

/// «Добавить фото или файл» of a broadcast: the files the user picks (none when the window is closed). Only
/// their places are kept; they are read when the broadcast sends them (send_text).
#[tauri::command]
async fn bc_pick(app: AppHandle) -> Result<Vec<bcfiles::File>, String> {
    let Some(picked) = app.dialog().file().set_title("Фото и файлы для рассылки").blocking_pick_files() else {
        return Ok(Vec::new());
    };
    picked.into_iter().map(|p| p.into_path().map_err(|e| e.to_string()).and_then(|p| bcfiles::File::at(&p))).collect()
}

/// What bc_save kept, for a rail that just loaded.
#[tauri::command]
async fn bc_saved(app: AppHandle) -> Option<serde_json::Value> {
    app.state::<AppState>().store.lock().unwrap().broadcast.clone()
}

/// The largest broadcast progress kept (a few thousand chats with their names and errors).
const BC_SAVE_MAX: usize = 2 * 1024 * 1024;

/// Asked by the rail before each broadcast message: how long to wait for the account's hourly limit (ms).
#[tauri::command]
async fn send_wait(app: AppHandle, account: String) -> i64 {
    hour_wait_of(&app, &account)
}

/// The page's answer for one broadcast message (shared/forward.js or shared/chats.js, via inject.js).
#[tauri::command]
async fn acc_sent(app: AppHandle, webview: Webview, token: String, ok: bool, error: String) {
    let Some(id) = id_of(webview.label()) else { return };
    let late = {
        let st = app.state::<AppState>();
        let mut live = st.live.lock().unwrap();
        // only the page the message went to can answer for it
        if live.waiters.get(&token).is_some_and(|(a, _)| a == id) {
            if let Some((_, tx)) = live.waiters.remove(&token) {
                let _ = tx.send((ok, error));
            }
            false
        } else {
            // sent after broadcast_send gave up waiting: it went out, so it counts
            live.late.get(&token).is_some_and(|a| a == id) && live.late.remove(&token).is_some() && ok
        }
    };
    if late {
        count_sent(&app, id);
        save(&app);
        publish(&app);
    }
}

/// Saves the labels and which chats carry them (the rail edits them, Rust only keeps them tidy).
#[tauri::command]
async fn set_labels(app: AppHandle, labels: Vec<Label>, chat_labels: BTreeMap<String, Vec<String>>) {
    let (labels, chat_labels) = store::clean_labels(labels, chat_labels);
    {
        let st = app.state::<AppState>();
        let mut store = st.store.lock().unwrap();
        store.labels = labels;
        store.chat_labels = chat_labels;
    }
    save(&app);
    publish(&app);
}

/// Gives each loaded account's page what changed for its menus (see page_meta); only pages on Gem Space.
fn push_meta(app: &AppHandle) {
    let Some(window) = main_window(app) else { return };
    let pages: Vec<(Webview, String)> =
        window.webviews().into_iter().filter_map(|wv| id_of(wv.label()).map(str::to_string).map(|id| (wv, id))).collect();
    if pages.is_empty() {
        return;
    }
    let st = app.state::<AppState>();
    let (now, day) = (now_ms(), chrono_day());
    let pages: Vec<(Webview, String, String)> = {
        let store = st.store.lock().unwrap();
        let s = &store.settings;
        pages
            .into_iter()
            .map(|(wv, id)| {
                let mut v = crm::page_meta(&store.meta, &store.templates, &id);
                let recent: Vec<i64> =
                    store.sent_at.get(&id).map(|t| t.iter().copied().filter(|t| now - t < 3_600_000).collect()).unwrap_or_default();
                let today = if store.sent_day == day { store.sent.get(&id).copied().unwrap_or(0) } else { 0 };
                // the limits a forward started in this page keeps to (shared/forward.js)
                v["send"] = serde_json::json!({
                    "limit": s.bc_limit, "min": s.bc_pause_min, "max": s.bc_pause_max, "today": today, "recent": recent,
                    "hour": store::BC_HOUR_MAX, "every": store::BC_BREAK_EVERY, "rest_min": store::BC_BREAK_MIN, "rest_max": store::BC_BREAK_MAX,
                    "warned": s.bc_warned,
                });
                let json = v.to_string();
                (wv, id, json)
            })
            .collect()
    };
    for (wv, id, json) in pages {
        let fresh = {
            let live = st.live.lock().unwrap();
            !live.off_gem.contains(&id) && live.meta_sent.get(&id) != Some(&json)
        };
        if fresh {
            let _ = wv.eval(format!("window.__hoviMeta && window.__hoviMeta({json});"));
            st.live.lock().unwrap().meta_sent.insert(id, json);
        }
    }
}

/// A change made in Gem Space's own menus (shared/crm.js via inject.js), see crm::MetaEdit.
#[tauri::command]
async fn acc_meta(app: AppHandle, webview: Webview, edit: crm::MetaEdit) {
    let Some(id) = id_of(webview.label()).map(str::to_string) else { return };
    if edit.get {
        app.state::<AppState>().live.lock().unwrap().meta_sent.remove(&id);
        push_meta(&app);
        return;
    }
    if !app.state::<AppState>().store.lock().unwrap().accounts.iter().any(|a| a.id == id) {
        return;
    }
    if let Some(busy) = edit.busy {
        let st = app.state::<AppState>();
        let mut live = st.live.lock().unwrap();
        if busy {
            live.busy.insert(id.clone(), std::time::Instant::now());
        } else {
            live.busy.remove(&id);
        }
    }
    if edit.sent {
        // counts only from a page that announced its forward (busy) or has a message waiting for its answer
        let counts = keeps_awake(&app.state::<AppState>().live.lock().unwrap(), &id);
        if counts {
            count_sent(&app, &id);
            save(&app);
            publish(&app);
        }
        return;
    }
    if edit.busy.is_some() {
        return;
    }
    if let Some(who) = &edit.wrote {
        let Some(chat) = edit.chat.as_deref().map(str::trim).filter(|c| !c.is_empty() && c.chars().count() <= 80) else { return };
        let changed = {
            let st = app.state::<AppState>();
            let mut store = st.store.lock().unwrap();
            let (c, before) = (store.repeat.clone(), store.repeat_book.waiting.len());
            let now = feed::now_ms();
            if let Some(why) = store.repeat_book.wrote(&c, &id, chat, who, edit.text.as_deref().unwrap_or("").trim(), edit.at, now) {
                store.journal.add(now, What::RepeatOff, &id, chat, why);
            }
            store.repeat_book.waiting.len() != before
        };
        if changed {
            save(&app);
            publish(&app);
        }
        return;
    }
    {
        let st = app.state::<AppState>();
        let mut store = st.store.lock().unwrap();
        if !store.accounts.iter().any(|a| a.id == id) {
            return;
        }
        let meta = std::mem::take(&mut store.meta);
        store.meta = meta.apply(&id, &edit);
        // added or changed by id, deleted only when named (see crm::MetaEdit)
        if let Some(templates) = edit.templates {
            store.templates = crm::merge_templates(&store.templates, templates);
        }
        store.templates.retain(|t| !edit.del_templates.contains(&t.id));
    }
    save(&app);
    publish(&app);
    remind_due(&app);
}

/// Saves the notes, statuses and reminders of chats (the rail edits them, Rust keeps them tidy).
#[tauri::command]
async fn set_chat_meta(app: AppHandle, meta: ChatMeta) {
    {
        let st = app.state::<AppState>();
        st.store.lock().unwrap().meta = meta.clean();
    }
    save(&app);
    publish(&app);
    remind_due(&app);
}

/// Saves the quick-reply templates.
#[tauri::command]
async fn set_templates(app: AppHandle, templates: Vec<Template>) {
    {
        let st = app.state::<AppState>();
        st.store.lock().unwrap().templates = crm::clean_templates(templates);
    }
    save(&app);
    publish(&app);
}

/// Puts a template's text into the message field of a chat and never sends it: of the chat open in the
/// account (`name` None: the open account's open chat) or of the chat `name` of the list, which its page
/// opens first (shared/chats.js, `__gemspaceInsert`). The account's page gets the keyboard afterwards, so
/// the user can change the text and press Enter.
#[tauri::command]
async fn template_insert(app: AppHandle, account: Option<String>, name: Option<String>, text: String) -> Result<(), String> {
    let text = text.trim().to_string();
    if text.is_empty() {
        return Err("Пустой шаблон".into());
    }
    if text.chars().count() > crm::TEMPLATE_MAX {
        return Err(format!("Текст длиннее {} знаков", crm::TEMPLATE_MAX));
    }
    let account = match account {
        Some(a) => a,
        None => app.state::<AppState>().store.lock().unwrap().active.clone().ok_or("Сначала откройте аккаунт")?,
    };
    let (reserved, rx) = Reserved::take(&app, &account, name.as_deref(), "Аккаунт ещё занят предыдущим сообщением")?;
    let names: Vec<String> = {
        let st = app.state::<AppState>();
        let live = st.live.lock().unwrap();
        live.chats.get(&account).map(|rows| rows.iter().map(|c| c.name.clone()).collect()).unwrap_or_default()
    };
    switch_to(&app, &account)?;
    wait_loaded(&app, &account, false).await?;
    let wv = loaded_page(&app, &account)?;
    let panel = app.state::<AppState>().live.lock().unwrap().panel;
    let j = |v: &serde_json::Value| serde_json::to_string(v).unwrap_or_else(|_| "null".into());
    let (jn, jt, jl, jk) = (
        j(&name.map(serde_json::Value::String).unwrap_or(serde_json::Value::Null)),
        j(&serde_json::Value::String(text)),
        j(&serde_json::Value::from(names)),
        j(&serde_json::Value::String(reserved.token.clone())),
    );
    let _ = wv.eval(format!(
        "{}if (window.__gemspaceInsert) window.__gemspaceInsert({jn}, {jt}, {jl}, {jk}); \
         else if (window.__gemspaceSent) window.__gemspaceSent({{ token: {jk}, ok: false, error: 'Страница ещё не загрузилась' }});",
        focus_js(panel)
    ));
    let answer = tokio::time::timeout(std::time::Duration::from_secs(45), rx).await;
    drop(reserved);
    match answer {
        Ok(Ok((true, _))) => {
            // the text is in the field: the keyboard goes there, unless the user has opened another account
            if app.state::<AppState>().store.lock().unwrap().active.as_deref() == Some(account.as_str()) {
                let _ = wv.set_focus();
            }
            Ok(())
        }
        Ok(Ok((false, error))) => Err(if error.is_empty() { "Не вставлено".into() } else { error.chars().take(200).collect() }),
        _ => Err("Страница не ответила".into()),
    }
}

/// Hands files over to the chat open in the open account, all together: its page puts them into Gem Space's own
/// window for sending files (shared/forward.js, `__hoviPutFiles`), and the user presses "Отправить" there.
async fn files_insert(app: &AppHandle, files: &[bcfiles::File]) -> Result<(), String> {
    let account = app.state::<AppState>().store.lock().unwrap().active.clone().ok_or("Сначала откройте аккаунт")?;
    let (mut reserved, rx) = Reserved::take(app, &account, None, "Аккаунт ещё занят предыдущим сообщением")?;
    switch_to(app, &account)?;
    wait_loaded(app, &account, false).await?;
    let wv = loaded_page(app, &account)?;
    let panel = app.state::<AppState>().live.lock().unwrap().panel;
    let list = bcfiles::for_page(files);
    let ask = |token: &str| {
        let jk = serde_json::Value::from(token).to_string();
        format!(
            "{}if (window.__hoviPutFiles) window.__hoviPutFiles({list}, {jk}); \
             else if (window.__gemspaceSent) window.__gemspaceSent({{ token: {jk}, ok: false, error: 'Страница ещё не загрузилась' }});",
            focus_js(panel)
        )
    };
    let wait = std::time::Duration::from_secs(20);
    let _ = wv.eval(ask(&reserved.token));
    let mut answer = tokio::time::timeout(wait, rx).await;
    // a chat is open and can take them: now their bytes
    if matches!(&answer, Ok(Ok((false, e))) if e.starts_with("E_FILES")) {
        let rx = reserved.renew();
        for f in files {
            let file = f.clone();
            let parts = tauri::async_runtime::spawn_blocking(move || bcfiles::parts(&file)).await.map_err(|e| e.to_string())??;
            for part in parts {
                let _ = wv.eval(part);
                tokio::time::sleep(std::time::Duration::from_millis(5)).await;
            }
        }
        let _ = wv.eval(ask(&reserved.token));
        // the page takes in what it was handed before it answers
        answer = tokio::time::timeout(wait + std::time::Duration::from_millis(files.iter().map(|f| f.size).sum::<u64>() / 5000), rx).await;
    }
    drop(reserved);
    match answer {
        Ok(Ok((true, _))) => {
            if app.state::<AppState>().store.lock().unwrap().active.as_deref() == Some(account.as_str()) {
                let _ = wv.set_focus();
            }
            Ok(())
        }
        Ok(Ok((false, error))) => Err(if error.is_empty() { "Не вставлено".into() } else { error.chars().take(200).collect() }),
        _ => Err("Страница не ответила".into()),
    }
}

/// The open chat may be behind the settings, a module or the search: the rail closes them, so that a text put into
/// the chat is seen at once. A sheet with a form stays open (app.js `uncover`), and then nothing is put in.
async fn uncover_chat(app: &AppHandle) -> Result<(), String> {
    if app.state::<AppState>().store.lock().unwrap().active.is_none() {
        return Err("Сначала откройте аккаунт".into());
    }
    let covered = || {
        let st = app.state::<AppState>();
        let live = st.live.lock().unwrap();
        live.overlay || live.search
    };
    if covered() {
        let _ = app.emit_to(RAIL, "uncover", ());
        let started = std::time::Instant::now();
        while covered() {
            if started.elapsed() > std::time::Duration::from_secs(2) {
                return Err("Закройте открытое окно Hivo Space и нажмите ещё раз".into());
            }
            tokio::time::sleep(std::time::Duration::from_millis(50)).await;
        }
    }
    Ok(())
}

/// «Прочитано» / «Прочитать все» of "Все чаты": the account's page marks these chats read through Gem Space itself
/// (shared/forward.js, `__hoviRead`). A sleeping account is left alone: its list is not fresh anyway.
#[tauri::command]
async fn chats_read(app: AppHandle, account: String, names: Vec<String>) -> Result<(), String> {
    let wv = loaded_page(&app, &account)?;
    let list = serde_json::to_string(&names.iter().take(500).collect::<Vec<_>>()).map_err(|e| e.to_string())?;
    wv.eval(format!("window.__hoviRead && window.__hoviRead({list})")).map_err(|e| e.to_string())
}

/// «Покинуть группу» / «Удалить чат» from the menu of "Все чаты", after the rail asked once more: the account is
/// shown and its page leaves the group (if it is one) and deletes the chat through Gem Space itself
/// (shared/forward.js, `__hoviGone`). Only a chat the account's page lists.
#[tauri::command]
async fn chat_leave(app: AppHandle, account: String, name: String, kind: String) -> Result<(), String> {
    if !matches!(kind.as_str(), "group" | "channel" | "p2p") {
        return Err("Неизвестный вид чата".into());
    }
    let (reserved, rx) = Reserved::take(&app, &account, Some(&name), "Аккаунт ещё занят: дождитесь конца рассылки или пересылки")?;
    switch_to(&app, &account)?;
    wait_loaded(&app, &account, true).await?;
    let wv = loaded_page(&app, &account)?;
    let j = |v: &str| serde_json::to_string(v).unwrap_or_else(|_| "\"\"".into());
    let (jn, jk, jt) = (j(&name), j(&kind), j(&reserved.token));
    let _ = wv.eval(format!(
        "if (window.__hoviGone) window.__hoviGone({jn}, {jk}, {jt}); \
         else if (window.__gemspaceSent) window.__gemspaceSent({{ token: {jt}, ok: false, error: 'Страница ещё не загрузилась' }});"
    ));
    let answer = tokio::time::timeout(std::time::Duration::from_secs(60), rx).await;
    drop(reserved);
    match answer {
        Ok(Ok((true, _))) => Ok(()),
        Ok(Ok((false, error))) => Err(if error.is_empty() { "Не получилось".into() } else { error.chars().take(200).collect() }),
        _ => Err("Страница не ответила".into()),
    }
}

/// Announces reminders that came due with a system notification (even with message notifications off: the
/// user set them), once for each time they were set for. The rail shows them as due until they are moved,
/// removed, or their chat is opened from "Все чаты".
fn remind_due(app: &AppHandle) {
    let now = feed::now_ms() as i64;
    let st = app.state::<AppState>();
    // (title, text) of each notification, made under the locks, shown after them
    let shown: Vec<(String, String)> = {
        let store = st.store.lock().unwrap();
        let mut live = st.live.lock().unwrap();
        let mut shown = Vec::new();
        for key in crm::due(&store.meta.reminders, &live.told, now) {
            let Some(at) = store.meta.reminders.get(&key).copied() else { continue };
            live.told.insert(key.clone(), at);
            let Some((acc, chat)) = key.split_once('|') else { continue };
            let account = store.accounts.iter().find(|a| a.id == acc).map(|a| a.name.as_str()).unwrap_or_default();
            let note = store.meta.notes.get(&key).map(|n| n.lines().next().unwrap_or("").chars().take(120).collect::<String>());
            let body = match note {
                Some(n) if !n.is_empty() => format!("{chat}\n{n}"),
                _ => chat.to_string(),
            };
            shown.push((format!("Напоминание · {account}"), body));
        }
        shown
    };
    if shown.is_empty() {
        return;
    }
    let locked = lock::is_locked(app);
    for (title, body) in shown {
        // locked: neither the account, nor the chat, nor the note
        let (title, body) = if locked { ("Напоминание".into(), "Откройте Hivo Space".into()) } else { (title, body) };
        let _ = app.notification().builder().title(title).body(body).show();
    }
    if let Some(w) = main_window(app) {
        if !w.is_focused().unwrap_or(false) {
            let _ = w.request_user_attention(Some(UserAttentionType::Informational));
        }
    }
}

/// Writes the backup file where the user picks; returns its path, or None when the dialog was closed.
#[tauri::command]
async fn backup_export(app: AppHandle) -> Result<Option<String>, String> {
    let day = chrono_day();
    let Some(path) = app
        .dialog()
        .file()
        .set_title("Сохранить резервную копию")
        .set_file_name(format!("Hivo Space {day}.json"))
        .add_filter("Резервная копия Hivo Space", &["json"])
        .blocking_save_file()
    else {
        return Ok(None);
    };
    let path = path.into_path().map_err(|e| e.to_string())?;
    let mut backup = app.state::<AppState>().store.lock().unwrap().backup();
    backup.draft = Some(draft::backup(&app));
    let json = serde_json::to_vec_pretty(&backup).map_err(|e| e.to_string())?;
    std::fs::write(&path, json).map_err(|e| format!("Не удалось записать файл: {e}"))?;
    Ok(Some(path.display().to_string()))
}

/// Reads a backup file the user picks and adds its accounts, settings and labels; returns what changed.
#[tauri::command]
async fn backup_import(app: AppHandle) -> Result<Option<String>, String> {
    let Some(path) = app
        .dialog()
        .file()
        .set_title("Восстановить из резервной копии")
        .add_filter("Резервная копия Hivo Space", &["json"])
        .blocking_pick_file()
    else {
        return Ok(None);
    };
    let path = path.into_path().map_err(|e| e.to_string())?;
    let meta = std::fs::metadata(&path).map_err(|e| e.to_string())?;
    if meta.len() > 5_000_000 {
        return Err("Файл слишком большой для резервной копии Hivo Space".into());
    }
    let text = std::fs::read_to_string(&path).map_err(|e| format!("Не удалось прочитать файл: {e}"))?;
    let mut backup: store::Backup = serde_json::from_str(&text).map_err(|_| "Это не резервная копия Hivo Space".to_string())?;
    let notes = backup.draft.take();
    let (added, updated, proxies) = app.state::<AppState>().store.lock().unwrap().restore(backup)?;
    save(&app);
    // a changed proxy is handled as in the account editor
    let mut restart = false;
    for id in &proxies {
        restart |= after_proxy_change(&app, id);
    }
    if let Some(notes) = notes {
        draft::restore(&app, notes)?;
    }
    draft::sync(&app);
    apply_scale(&app);
    enforce_sleep(&app);
    publish(&app);
    let mut text = match (added, updated) {
        (0, 0) => "В файле нет аккаунтов, восстановлены настройки и метки.".to_string(),
        (0, u) => format!("Обновлено аккаунтов: {u}."),
        (a, 0) => format!("Добавлено аккаунтов: {a}. В них нужно войти заново."),
        (a, u) => format!("Добавлено аккаунтов: {a}, обновлено: {u}. В новые нужно войти заново."),
    };
    if restart {
        text.push_str(" Новый прокси включится после перезапуска Hivo Space.");
    }
    Ok(Some(text))
}

/// Today as YYYY-MM-DD on this computer's clock (local time): the daily broadcast limit starts again at local
/// midnight; also the date in file names.
fn chrono_day() -> String {
    let (y, m, d) = local_date();
    format!("{y:04}-{m:02}-{d:02}")
}

/// Minutes since midnight by the computer's clock (UTC elsewhere, for tests).
#[cfg(windows)]
fn local_minute() -> u32 {
    use windows_sys::Win32::{Foundation::SYSTEMTIME, System::SystemInformation::GetLocalTime};
    let mut t = SYSTEMTIME::default();
    unsafe { GetLocalTime(&mut t) };
    u32::from(t.wHour) * 60 + u32::from(t.wMinute)
}

#[cfg(not(windows))]
fn local_minute() -> u32 {
    ((feed::now_ms() / 60_000) % 1440) as u32
}

#[cfg(windows)]
fn local_date() -> (i64, i64, i64) {
    use windows_sys::Win32::{Foundation::SYSTEMTIME, System::SystemInformation::GetLocalTime};
    let mut t = SYSTEMTIME::default();
    unsafe { GetLocalTime(&mut t) };
    (t.wYear.into(), t.wMonth.into(), t.wDay.into())
}

/// Elsewhere (tests) the date in UTC.
#[cfg(not(windows))]
fn local_date() -> (i64, i64, i64) {
    let days = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs() / 86_400).unwrap_or(0) as i64;
    // civil-from-days (Howard Hinnant)
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + if m <= 2 { 1 } else { 0 };
    (y, m, d)
}

/// Empties the feed, or only one account's rows.
#[tauri::command]
async fn feed_clear(app: AppHandle, account: Option<String>) {
    let changed = app.state::<AppState>().live.lock().unwrap().feed.clear(account.as_deref());
    if changed {
        publish(&app);
    }
}

/// Checks for a newer version now (settings); returns it, or None when this one is the newest.
#[tauri::command]
async fn check_update(app: AppHandle) -> Result<Option<String>, String> {
    Ok(update::check(&app).await?.map(|u| u.version))
}

/// Installs the newer version and restarts.
#[tauri::command]
async fn install_update(app: AppHandle) -> Result<(), String> {
    update::install(&app).await
}

#[tauri::command]
async fn set_overlay(app: AppHandle, open: bool) {
    app.state::<AppState>().live.lock().unwrap().overlay = open;
    layout(&app);
    if lock::is_locked(&app) {
        return;
    }
    // the rail's sheets and its account search take the keyboard (Ctrl+K from a page left the focus there)
    if open {
        if let Some(rail) = app.get_webview(RAIL) {
            let _ = rail.set_focus();
        }
    }
    if !open {
        let active = app.state::<AppState>().store.lock().unwrap().active.clone();
        if let Some(wv) = active.and_then(|id| app.get_webview(&label_of(&id))) {
            let _ = wv.set_focus();
        }
    }
}

/// The grid view's rail is dragged wider or narrower by its edge. While the edge moves only the rail and the
/// open account follow (30+ hidden pages are not resized on every mouse move); the drop saves the width
/// and places everything.
#[tauri::command]
async fn rail_resize(app: AppHandle, width: f64, done: bool) {
    let w = (width.round().max(0.0) as u32).clamp(store::GRID_WIDTH.0, store::GRID_WIDTH.1);
    app.state::<AppState>().store.lock().unwrap().settings.grid_width = w;
    if done {
        save(&app);
        layout(&app);
        publish(&app);
        return;
    }
    let Some(window) = main_window(&app) else { return };
    let (Ok(size), Ok(scale)) = (window.inner_size(), window.scale_factor()) else { return };
    let size = size.to_logical::<f64>(scale);
    let rail_w = rail_width(&app);
    if let Some(rail) = app.get_webview(RAIL) {
        let _ = rail.set_size(LogicalSize::new(rail_w, size.height));
    }
    let active = app.state::<AppState>().store.lock().unwrap().active.clone();
    if let Some(wv) = active.and_then(|id| app.get_webview(&label_of(&id))) {
        let _ = wv.set_position(LogicalPosition::new(rail_w, 0.0));
        let _ = wv.set_size(LogicalSize::new((size.width - rail_w).max(1.0), size.height));
    }
}

/// Opens or closes the Ctrl+K account search: only the rail grows over the window and the open account is
/// hidden behind it. Nothing else is moved or resized, so it opens and closes at once even with 30+ accounts.
#[tauri::command]
async fn set_search(app: AppHandle, open: bool) {
    app.state::<AppState>().live.lock().unwrap().search = open;
    let Some(window) = main_window(&app) else { return };
    let (Ok(size), Ok(scale)) = (window.inner_size(), window.scale_factor()) else { return };
    let size = size.to_logical::<f64>(scale);
    let overlay = app.state::<AppState>().live.lock().unwrap().overlay;
    let active = app.state::<AppState>().store.lock().unwrap().active.clone();
    let account = active.and_then(|id| app.get_webview(&label_of(&id)));
    let rail = app.get_webview(RAIL);
    if let Some(rail) = &rail {
        let w = if open || overlay { size.width } else { rail_width(&app) };
        let _ = rail.set_size(LogicalSize::new(w, size.height));
    }
    if lock::is_locked(&app) {
        return;
    }
    if let Some(wv) = &account {
        if open || overlay {
            let _ = wv.hide();
        } else {
            let _ = wv.show();
        }
    }
    let focus = if open { rail } else { account };
    if let Some(wv) = focus {
        let _ = wv.set_focus();
    }
}

/// Opens or closes the chat list column next to the rail.
#[tauri::command]
async fn set_panel(app: AppHandle, open: bool) {
    app.state::<AppState>().live.lock().unwrap().panel = open;
    layout(&app);
    if let Some(window) = main_window(&app) {
        for wv in window.webviews() {
            if id_of(wv.label()).is_some_and(|id| on_gem(&app, id)) {
                let _ = wv.eval(focus_js(open));
            }
        }
    }
}

/// While "Все чаты" is open, account pages show only the open chat (shared/chats.js, `__gemspaceFocus`).
fn focus_js(on: bool) -> String {
    format!("window.__gemspaceFocus && window.__gemspaceFocus({on});")
}

/// «Запускать вместе с Windows», as in Hivo WA and Hivo Max: HKCU\\...\\Run, nothing else is touched.
fn set_autostart(on: bool) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        const KEY: &str = r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run";
        let mut cmd = std::process::Command::new("reg");
        if on {
            let Ok(exe) = std::env::current_exe() else { return };
            cmd.args(["add", KEY, "/v", "Hivo Space", "/t", "REG_SZ", "/d", &format!("\"{}\"", exe.display()), "/f"]);
        } else {
            cmd.args(["delete", KEY, "/v", "Hivo Space", "/f"]);
        }
        let _ = cmd.creation_flags(CREATE_NO_WINDOW).status();
    }
    #[cfg(not(windows))]
    let _ = on;
}

#[tauri::command]
async fn set_settings(app: AppHandle, mut settings: Settings) {
    settings.clamp();
    let rescale = {
        let st = app.state::<AppState>();
        let mut store = st.store.lock().unwrap();
        let rescale = store.settings.ui_scale != settings.ui_scale;
        let relayout = store.settings.rail_view != settings.rail_view;
        let autostart = (store.settings.autostart != settings.autostart).then_some(settings.autostart);
        store.settings = settings;
        (rescale, relayout, autostart)
    };
    let (rescale, relayout, autostart) = rescale;
    if let Some(on) = autostart {
        set_autostart(on);
    }
    if rescale {
        apply_scale(&app);
    } else if relayout {
        layout(&app); // the list view is wider: the account pages move over, nothing reloads
    }
    save(&app);
    enforce_sleep(&app);
    publish(&app);
    draft::sync(&app);
}

#[tauri::command]
async fn hotkey(app: AppHandle, key: String) {
    handle_hotkey(&app, &key);
}

fn handle_hotkey(app: &AppHandle, key: &str) {
    match key {
        "next" => cycle(app, 1),
        "prev" => cycle(app, -1),
        // Ctrl+K: the rail opens its account search and takes the keyboard
        "search" => {
            if let Some(rail) = app.get_webview(RAIL) {
                let _ = rail.set_focus();
            }
            let _ = app.emit_to(RAIL, "search", ());
        }
        "devtools" => {
            let active = app.state::<AppState>().store.lock().unwrap().active.clone();
            if let Some(wv) = active.and_then(|id| app.get_webview(&label_of(&id))) {
                wv.open_devtools();
            }
        }
        k => {
            if let Ok(n) = k.parse::<usize>() {
                if (1..=9).contains(&n) {
                    by_index(app, n - 1);
                }
            }
        }
    }
}

// ---------- commands of the account webviews (https://web.gemspace.com, see capabilities/accounts.json) ----------

#[tauri::command]
async fn acc_notify(app: AppHandle, webview: Webview, title: String, body: String, nid: Option<String>, kind: Option<String>) {
    let Some(id) = id_of(webview.label()).map(str::to_string) else { return };
    let (account, settings, active, notifies) = {
        let st = app.state::<AppState>();
        let store = st.store.lock().unwrap();
        (store.accounts.iter().find(|a| a.id == id).cloned(), store.settings.clone(), store.active.clone(), store.notifies(&id, local_minute()))
    };
    let Some(account) = account else { return };
    // «Только личные сообщения»: a message in a group or channel neither notifies nor enters the feed
    if account.personal_only && matches!(kind.as_deref(), Some("group") | Some("channel")) {
        return;
    }
    let added = {
        let st = app.state::<AppState>();
        let mut live = st.live.lock().unwrap();
        live.feed.push(&id, &title, &body, nid.as_deref().unwrap_or(""), feed::now_ms())
    };
    if !added {
        return;
    }
    // «Автоповтор»: the client answered
    let answered = {
        let st = app.state::<AppState>();
        let mut store = st.store.lock().unwrap();
        let before = store.repeat_book.waiting.len();
        store.repeat_book.answered(&id, &title);
        let answered = store.repeat_book.waiting.len() != before;
        if answered {
            store.journal.add(feed::now_ms(), What::RepeatOff, &id, &title, "Клиент ответил");
        }
        answered
    };
    if answered {
        save(&app);
    }
    if !night_reply(&app, &id, &title, kind.as_deref().unwrap_or("")) {
        ai_reply(&app, &id, &title, &body, kind.as_deref().unwrap_or(""));
    }
    let focused = main_window(&app).and_then(|w| w.is_focused().ok()).unwrap_or(false);
    if active.as_deref() != Some(id.as_str()) || lock::is_locked(&app) {
        app.state::<AppState>().live.lock().unwrap().attention.insert(id.clone());
    }
    publish(&app);
    let locked = lock::is_locked(&app);
    if focused && !locked && active.as_deref() == Some(id.as_str()) {
        return; // the user is looking at this account
    }
    if !notifies {
        return;
    }
    let title = title.chars().take(120).collect::<String>();
    let body = if settings.notify_preview { body.chars().take(300).collect::<String>() } else { "Новое сообщение".into() };
    let heading = if title.is_empty() { account.name.clone() } else { format!("{} · {}", account.name, title) };
    let (heading, body) = if locked { ("Hivo Space".into(), "Новое сообщение".into()) } else { (heading, body) };
    let _ = app.notification().builder().title(heading).body(body).show();
    if !focused {
        if let Some(w) = main_window(&app) {
            let _ = w.request_user_attention(Some(UserAttentionType::Informational));
        }
    }
}

// ---------- «Автоответ в нерабочее время» (night.rs) ----------

/// Someone works in Hivo Space right now (see night::present_now).
#[cfg(windows)]
fn present_now(app: &AppHandle) -> bool {
    main_window(app).and_then(|w| w.hwnd().ok()).is_some_and(|h| night::present_now(h.0 as isize))
}

#[cfg(not(windows))]
fn present_now(app: &AppHandle) -> bool {
    main_window(app).and_then(|w| w.is_focused().ok()).unwrap_or(false)
}

/// Notes the moment someone works in Hivo Space (every 5 s, with the patrol).
fn mark_present(app: &AppHandle) {
    let here = present_now(app) && !lock::is_locked(app);
    let st = app.state::<AppState>();
    let mut live = st.live.lock().unwrap();
    if here || live.present.is_none() {
        live.present = Some(std::time::Instant::now());
    }
}

/// Nobody worked in Hivo Space for `away_min` minutes (0 = always).
fn away(app: &AppHandle, away_min: u32) -> bool {
    if away_min == 0 {
        return true;
    }
    if present_now(app) {
        return false;
    }
    let st = app.state::<AppState>();
    let live = st.live.lock().unwrap();
    live.present.is_none_or(|t| t.elapsed() >= std::time::Duration::from_secs(u64::from(away_min) * 60))
}

/// A new message came to a chat of an account (acc_notify): at night, with the manager away, the ready text
/// goes to that chat once per night, in the background (never by showing the account).
fn night_reply(app: &AppHandle, account: &str, chat: &str, kind: &str) -> bool {
    let (config, by_ai) = {
        let st = app.state::<AppState>();
        let store = st.store.lock().unwrap();
        (store.night.clone(), store.ai.covers(account, !store.ai_key.is_empty()))
    };
    // where the AI is on it answers instead of the ready text, as in Hivo WA and Hivo Max
    if !config.enabled || by_ai {
        return false;
    }
    let is_away = away(app, config.away_min);
    let utc = feed::now_ms() / 1000;
    let night = {
        let st = app.state::<AppState>();
        let mut store = st.store.lock().unwrap();
        let Some(night) = night::decide(&config, account, chat, kind, is_away, utc, &store.night_done) else {
            // the night text went to this chat already: the AI stays quiet in these hours too
            return config.enabled && kind == "p2p" && config.accounts.contains(account) && config.key_at(utc).is_some();
        };
        night::remember(&mut store.night_done, account, chat, night);
        night
    };
    save(app);
    let (app, account, chat, text) = (app.clone(), account.to_string(), chat.to_string(), config.text_for(account));
    tauri::async_runtime::spawn(async move {
        // a short pause, as a person would take
        tokio::time::sleep(std::time::Duration::from_secs(4)).await;
        let sent = send_text(app.clone(), account.clone(), chat.clone(), text.clone(), &[], false, None).await;
        {
            let st = app.state::<AppState>();
            let mut store = st.store.lock().unwrap();
            match &sent {
                Ok(_) => store.journal.add(feed::now_ms(), What::Plain, &account, &chat, &text),
                Err(e) => store.journal.add(feed::now_ms(), What::AutoError, &account, &chat, e),
            }
        }
        if let Err(e) = sent {
            // it did not go out (busy, limit, no such chat): the next message of this night may try again; a
            // message that may still have gone out stays answered
            if !may_have_gone(&e) {
                let key = night::chat_key(&account, &chat);
                let st = app.state::<AppState>();
                let mut store = st.store.lock().unwrap();
                if store.night_done.get(&key) == Some(&night) {
                    store.night_done.remove(&key);
                }
            }
        }
        save(&app);
    });
    true
}

// ---------- «Ответы ИИ» (aireply.rs, ai.rs) ----------

/// A new message came to a chat (acc_notify): the AI answers it after a short pause, unless more messages
/// come meanwhile (then it answers them together).
fn ai_reply(app: &AppHandle, account: &str, chat: &str, body: &str, kind: &str) {
    let (config, has_key) = {
        let st = app.state::<AppState>();
        let store = st.store.lock().unwrap();
        (store.ai.clone(), !store.ai_key.is_empty())
    };
    if !config.enabled || chat.trim().is_empty() || body.trim().is_empty() {
        return;
    }
    let key = night::chat_key(account, chat);
    let quiet = app.state::<AppState>().store.lock().unwrap().ai_book.quiet(&key, feed::now_ms());
    let is_away = away(app, config.away_min);
    if aireply::skip(&config, has_key, account, kind, is_away, quiet).is_some() {
        return;
    }
    let turn = {
        let st = app.state::<AppState>();
        let mut live = st.live.lock().unwrap();
        live.ai_hist.add(&key, false, body);
        live.ai_hist.bump(&key)
    };
    let (app, account, chat) = (app.clone(), account.to_string(), chat.to_string());
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(std::time::Duration::from_secs(u64::from(config.pause_s))).await;
        let (history, newest) = {
            let st = app.state::<AppState>();
            let live = st.live.lock().unwrap();
            (live.ai_hist.of(&key), live.ai_hist.turn.get(&key).copied() == Some(turn))
        };
        if !newest {
            return; // a later message of this chat answers them all
        }
        let api_key = app.state::<AppState>().store.lock().unwrap().ai_key.clone();
        let c = config.clone();
        let asked = tauri::async_runtime::spawn_blocking(move || {
            let t = ai::Target { provider: c.provider, base_url: &c.base_url, model: &c.model, key: &api_key };
            ai::ask(&t, &c.persona, &c.knowledge, &history, None)
        })
        .await;
        let reply = match asked {
            Ok(Ok(r)) => r,
            Ok(Err(e)) => {
                // what failed, never the key or the chat's text
                let why = ai::explain(e);
                diag(&app, &account, &format!("ИИ: {why}"));
                app.state::<AppState>().store.lock().unwrap().journal.add(feed::now_ms(), What::AutoError, &account, &chat, &why);
                save(&app);
                ai_problem(&app, why);
                return;
            }
            Err(_) => return,
        };
        ai_problem(&app, String::new());
        let (text, handoff) = if reply.handoff || reply.reply.trim().is_empty() {
            (config.handoff_text.clone(), true)
        } else {
            (reply.reply.trim().to_string(), false)
        };
        {
            let st = app.state::<AppState>();
            let mut store = st.store.lock().unwrap();
            // still the newest message, and the limit allows it
            if st.live.lock().unwrap().ai_hist.turn.get(&key).copied() != Some(turn) {
                return;
            }
            if !store.ai_book.take(&account, &chrono_day(), config.daily_limit) {
                return;
            }
            if handoff {
                store.ai_book.hand_off(&key, feed::now_ms());
            }
        }
        save(&app);
        match send_text(app.clone(), account.clone(), chat.clone(), text.clone(), &[], false, None).await {
            Ok(_) => {
                {
                    let st = app.state::<AppState>();
                    st.live.lock().unwrap().ai_hist.add(&key, true, &text);
                    let what = if handoff { What::Hand } else { What::Ai };
                    st.store.lock().unwrap().journal.add(feed::now_ms(), what, &account, &chat, &text);
                }
                save(&app);
            }
            Err(e) => {
                diag(&app, &account, &format!("ИИ, ответ не ушёл: {}", e.chars().take(120).collect::<String>()));
                app.state::<AppState>().store.lock().unwrap().journal.add(feed::now_ms(), What::AutoError, &account, &chat, &e);
                if !may_have_gone(&e) {
                    let st = app.state::<AppState>();
                    let mut store = st.store.lock().unwrap();
                    store.ai_book.give_back(&account, &chrono_day());
                    if handoff {
                        // the client was not told a person will answer: the chat is not handed over
                        store.ai_book.handoff.remove(&key);
                    }
                }
                save(&app);
            }
        }
    });
}

/// Keeps what stopped the AI ("" = it works) and tells the rail when that changes.
fn ai_problem(app: &AppHandle, why: String) {
    {
        let st = app.state::<AppState>();
        let mut live = st.live.lock().unwrap();
        if live.ai_problem == why {
            return;
        }
        live.ai_problem = why;
    }
    publish(app);
}

/// «ИИ» in a chat's header (shared/crm.js): the text for the page that asked, nothing goes to the chat. One
/// question of an account at a time.
#[tauri::command]
async fn acc_ai(app: AppHandle, webview: Webview, job: aihelp::Job) -> Result<String, String> {
    let Some(id) = id_of(webview.label()).map(str::to_string) else { return Err("ИИ сейчас недоступен".into()) };
    let (config, key) = {
        let st = app.state::<AppState>();
        let store = st.store.lock().unwrap();
        if !store.accounts.iter().any(|a| a.id == id) {
            return Err("ИИ сейчас недоступен".into());
        }
        (store.ai.clone(), store.ai_key.clone())
    };
    if !app.state::<AppState>().live.lock().unwrap().ai_help.insert(id.clone()) {
        return Err("ИИ ещё отвечает на прошлый вопрос. Подождите немного".into());
    }
    let asked = tauri::async_runtime::spawn_blocking(move || {
        let t = ai::Target { provider: config.provider, base_url: &config.base_url, model: &config.model, key: &key };
        aihelp::run(&t, &config.persona, &config.knowledge, &job, None)
    })
    .await;
    app.state::<AppState>().live.lock().unwrap().ai_help.remove(&id);
    match asked {
        Ok(r) => r.map_err(ai::explain),
        Err(_) => Err("ИИ не ответил. Попробуйте ещё раз".into()),
    }
}

#[derive(Serialize)]
struct AiView {
    config: aireply::Config,
    has_key: bool,
    providers: Vec<ai::ProviderInfo>,
    pauses: Vec<u32>,
    away: Vec<u32>,
}

#[tauri::command]
async fn ai_get(app: AppHandle) -> AiView {
    let st = app.state::<AppState>();
    let store = st.store.lock().unwrap();
    AiView {
        config: store.ai.clone(),
        has_key: !store.ai_key.is_empty(),
        providers: ai::catalog(),
        pauses: aireply::PAUSES.to_vec(),
        away: aireply::AWAY.to_vec(),
    }
}

/// Saves the settings; `key` = None keeps the saved key, "" removes it.
#[tauri::command]
async fn ai_set(app: AppHandle, config: aireply::Config, key: Option<String>) -> Result<(), String> {
    let mut config = config.clean()?;
    {
        let st = app.state::<AppState>();
        let mut store = st.store.lock().unwrap();
        let known: HashSet<String> = store.accounts.iter().map(|a| a.id.clone()).collect();
        config.accounts.retain(|a| known.contains(a));
        if let Some(k) = key {
            store.ai_key = k.trim().chars().take(400).collect();
        }
        store.ai = config;
    }
    save(&app);
    Ok(())
}

/// The models the key may use (also checks the key); `key` = None uses the saved one.
#[tauri::command]
async fn ai_models(app: AppHandle, provider: ai::Provider, base_url: String, key: Option<String>) -> Result<Vec<ai::Model>, String> {
    let key = key.filter(|k| !k.trim().is_empty()).unwrap_or_else(|| app.state::<AppState>().store.lock().unwrap().ai_key.clone());
    tauri::async_runtime::spawn_blocking(move || ai::list_models(provider, &base_url, key.trim(), None))
        .await
        .map_err(|_| "Не удалось".to_string())?
        .map_err(ai::explain)
}

#[derive(Serialize)]
struct NightView {
    config: night::Config,
    away: Vec<u32>,
    /// minutes since someone last worked in Hivo Space
    away_for: u64,
    /// whether the after-hours window is on now
    now_in: bool,
}

#[tauri::command]
async fn night_get(app: AppHandle) -> NightView {
    let config = app.state::<AppState>().store.lock().unwrap().night.clone();
    let now_in = config.key_at(feed::now_ms() / 1000).is_some();
    let away_for = app.state::<AppState>().live.lock().unwrap().present.map_or(0, |t| t.elapsed().as_secs() / 60);
    NightView { config, away: night::AWAY.to_vec(), away_for, now_in }
}

#[tauri::command]
async fn night_set(app: AppHandle, config: night::Config) -> Result<(), String> {
    let mut config = config.clean()?;
    {
        let st = app.state::<AppState>();
        let mut store = st.store.lock().unwrap();
        let known: HashSet<String> = store.accounts.iter().map(|a| a.id.clone()).collect();
        config.accounts.retain(|a| known.contains(a));
        config.texts.retain(|a, _| known.contains(a));
        store.night = config;
    }
    save(&app);
    Ok(())
}

// ---------- «Автоповтор» (repeat.rs) ----------

/// The account's chat list came: a waiting chat whose last message is no longer ours (or that has unread
/// messages) got an answer.
fn repeat_seen(app: &AppHandle, account: &str) {
    let changed = {
        let st = app.state::<AppState>();
        let mut store = st.store.lock().unwrap();
        let live = st.live.lock().unwrap();
        let Some(rows) = live.chats.get(account) else { return };
        let gone: Vec<String> = store
            .repeat_book
            .waiting
            .values()
            .filter(|t| t.account == account)
            .filter(|t| rows.iter().any(|r| r.name == t.chat && (r.unread > 0 || (!r.preview.is_empty() && !repeat::still_ours(&r.preview, &t.text)))))
            .map(|t| t.chat.clone())
            .collect();
        for chat in &gone {
            store.repeat_book.answered(account, chat);
            store.journal.add(feed::now_ms(), What::RepeatOff, account, chat, "В чате уже есть новое сообщение");
        }
        !gone.is_empty()
    };
    if changed {
        save(app);
    }
}

/// Whether a message send_text refused may still have gone out (then it is never tried again).
fn may_have_gone(e: &str) -> bool {
    e.starts_with("TIMEOUT") || e.starts_with("GONE") || e == "Страница не ответила"
}

/// Whether trying the same message later can help: a limit, a busy account or a page not loaded, but not a chat
/// that cannot be written to or whose name two chats have.
fn worth_retry(e: &str) -> bool {
    !may_have_gone(e) && !e.starts_with("E_DUP") && !e.starts_with("E_ANSWERED") && !e.starts_with("Нельзя писать") && !e.starts_with("Чат не найден")
}

/// The pause between two repeats of one account, in seconds: 40 to 100, as a person would take.
fn repeat_pause_s() -> u64 {
    40 + feed::now_ms() / 7 % 61
}
/// The pause after a repeat that could not go.
const REPEAT_RETRY_S: u64 = 10 * 60;

/// Every 15 seconds: one due repeat goes, in the background, if the chat list still shows our message last.
fn repeat_due(app: &AppHandle) {
    let pick = {
        let st = app.state::<AppState>();
        let mut store = st.store.lock().unwrap();
        let c = store.repeat.clone();
        let due = store.repeat_book.due(&c, feed::now_ms(), local_minute());
        let live = st.live.lock().unwrap();
        let mut pick = None;
        for (k, t) in due {
            // the chat must be in the list the page showed, still with our message last; else it waits
            let Some(row) = live.chats.get(&t.account).and_then(|rows| rows.iter().find(|r| r.name == t.chat)) else { continue };
            if row.unread > 0 || !repeat::still_ours(&row.preview, &t.text) {
                continue; // repeat_seen drops it
            }
            if live.waiters.values().any(|(a, _)| a == &t.account) {
                continue; // the account sends something else now
            }
            if live.repeat_hold.get(&t.account).is_some_and(|until| *until > std::time::Instant::now()) {
                continue;
            }
            // within the account's own limits: over them the chat waits, it is not given up
            let day = chrono_day();
            let sent = if store.sent_day == day { store.sent.get(&t.account).copied().unwrap_or(0) } else { 0 };
            let now = feed::now_ms() as i64;
            let hour = store.sent_at.get(&t.account).map_or(0, |v| v.iter().filter(|at| now - **at < 3_600_000).count());
            if sent >= store.settings.bc_limit || hour >= store::BC_HOUR_MAX {
                continue;
            }
            if !store.repeat_book.take(&t.account, &chrono_day(), c.daily_limit) {
                continue;
            }
            store.repeat_book.start(&k);
            let text = c.text_for(&t.text);
            pick = Some((t, text));
            break;
        }
        pick
    };
    let Some((track, text)) = pick else { return };
    save(app);
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let account = track.account.clone();
        let sent = send_text(app.clone(), account.clone(), track.chat.clone(), text.clone(), &[], false, Some(track.at)).await;
        let mut pause = repeat_pause_s();
        {
            let st = app.state::<AppState>();
            let mut store = st.store.lock().unwrap();
            match &sent {
                Ok(_) => store.journal.add(feed::now_ms(), What::Repeat, &account, &track.chat, &text),
                Err(e) => match e.strip_prefix("E_ANSWERED: ") {
                    Some(why) => store.journal.add(feed::now_ms(), What::RepeatOff, &account, &track.chat, why),
                    None => store.journal.add(feed::now_ms(), What::RepeatError, &account, &track.chat, e),
                },
            }
        }
        if let Err(e) = sent {
            diag(&app, &account, &format!("авто-повтор: {}", e.chars().take(120).collect::<String>()));
            if worth_retry(&e) {
                pause = REPEAT_RETRY_S;
                app.state::<AppState>().store.lock().unwrap().repeat_book.put_back(track, &chrono_day());
            }
        }
        save(&app);
        let until = std::time::Instant::now() + std::time::Duration::from_secs(pause);
        app.state::<AppState>().live.lock().unwrap().repeat_hold.insert(account, until);
    });
}

/// A chat of the «Чаты» and «Ждут повтора» tabs.
#[derive(Serialize)]
struct AutoChat {
    account: String,
    chat: String,
    text: String,
    /// handed over until, or when the repeat is due (ms)
    until: u64,
    /// when our message went out (ms)
    at: u64,
}

#[derive(Serialize)]
struct AutoLog {
    auto: Vec<journal::Entry>,
    repeat: Vec<journal::Entry>,
    /// chats where the AI is quiet
    quiet: Vec<AutoChat>,
    /// chats waiting for a repeat, the first due first
    waiting: Vec<AutoChat>,
    /// answers of the AI and repeats today, per account
    ai_sent: BTreeMap<String, u32>,
    repeat_sent: BTreeMap<String, u32>,
}

/// The tabs «Чаты», «Ждут повтора» and «Журнал» of «Автоответы» and «Автоповтор».
#[tauri::command]
async fn auto_log(app: AppHandle) -> AutoLog {
    let st = app.state::<AppState>();
    let store = st.store.lock().unwrap();
    let (now, day) = (feed::now_ms(), chrono_day());
    let quiet = store.ai_book.handoff.iter().filter(|(_, until)| **until > now).filter_map(|(k, until)| {
        let (account, chat) = k.split_once('|')?;
        Some(AutoChat { account: account.into(), chat: chat.into(), text: String::new(), until: *until, at: 0 })
    });
    let after = u64::from(store.repeat.after_h) * 3_600_000;
    let mut waiting: Vec<AutoChat> = (store.repeat_book.waiting.values())
        .map(|t| AutoChat { account: t.account.clone(), chat: t.chat.clone(), text: t.text.chars().take(200).collect(), until: t.at + after, at: t.at })
        .collect();
    waiting.sort_by_key(|t| t.until);
    AutoLog {
        auto: store.journal.of(false),
        repeat: store.journal.of(true),
        quiet: quiet.collect(),
        waiting,
        ai_sent: if store.ai_book.day == day { store.ai_book.sent.clone() } else { BTreeMap::new() },
        repeat_sent: if store.repeat_book.day == day { store.repeat_book.sent.clone() } else { BTreeMap::new() },
    }
}

/// A button of those tabs: "stop" / "resume" the AI in a chat, "cancel" its repeat, "clear" / "clear_repeat" the
/// journal.
#[tauri::command]
async fn auto_act(app: AppHandle, action: String, account: String, chat: String) {
    {
        let st = app.state::<AppState>();
        let mut store = st.store.lock().unwrap();
        let known = store.accounts.iter().any(|a| a.id == account);
        let key = night::chat_key(&account, &chat);
        match action.as_str() {
            "stop" if known && !chat.trim().is_empty() => {
                store.ai_book.handoff.insert(key, journal::STOPPED);
            }
            "resume" => {
                store.ai_book.handoff.remove(&key);
            }
            "cancel" if known => {
                store.repeat_book.answered(&account, &chat);
                store.journal.add(feed::now_ms(), What::RepeatOff, &account, &chat, "Отменили вы");
            }
            "clear" => store.journal.clear(false),
            "clear_repeat" => store.journal.clear(true),
            _ => return,
        }
    }
    save(&app);
}

#[derive(Serialize)]
struct RepeatView {
    config: repeat::Config,
    after: Vec<u32>,
    /// chats waiting for their repeat, per account
    waiting: BTreeMap<String, u32>,
}

#[tauri::command]
async fn repeat_get(app: AppHandle) -> RepeatView {
    let st = app.state::<AppState>();
    let store = st.store.lock().unwrap();
    let mut waiting = BTreeMap::new();
    for t in store.repeat_book.waiting.values() {
        *waiting.entry(t.account.clone()).or_insert(0) += 1;
    }
    RepeatView { config: store.repeat.clone(), after: repeat::AFTER.to_vec(), waiting }
}

#[tauri::command]
async fn repeat_set(app: AppHandle, config: repeat::Config) {
    {
        let st = app.state::<AppState>();
        let mut store = st.store.lock().unwrap();
        let mut config = config.clean(&store.repeat, feed::now_ms());
        let known: HashSet<String> = store.accounts.iter().map(|a| a.id.clone()).collect();
        config.accounts.retain(|a| known.contains(a));
        // switched off: nothing waits any more
        if !config.enabled {
            store.repeat_book.waiting.clear();
        }
        store.repeat = config;
    }
    save(&app);
}

/// The chat list an account's page shows (read only, see shared/chats.js).
#[tauri::command]
async fn acc_chats(app: AppHandle, webview: Webview, chats: Vec<ChatRow>, personal: Option<u32>) {
    let Some(id) = id_of(webview.label()).map(str::to_string) else { return };
    let mut rows: Vec<ChatRow> = chats.into_iter().take(80).map(ChatRow::clean).collect();
    let pictures = take_avatars(&mut rows);
    let mut moved_ok = false;
    let mut left_ok = false;
    let changed = {
        let st = app.state::<AppState>();
        let known = st.store.lock().unwrap().accounts.iter().any(|a| a.id == id);
        let mut live = st.live.lock().unwrap();
        live.chats_seen.insert(id.clone());
        // chats came: its proxy gets through, whatever an earlier check said
        let proxy_ok = !rows.is_empty() && live.proxy_dead.remove(&id).is_some();
        if !rows.is_empty() && live.migrating.remove(&id) {
            moved_ok = true;
        }
        if !rows.is_empty() && live.leaving.remove(&id).is_some() {
            left_ok = true;
        }
        if let Some(visit) = live.patrol.get_mut(&id) {
            visit.1 |= !rows.is_empty();
        }
        // the page's count of unread personal chats («Только личные сообщения»); kept while it says nothing new
        let counted_new = known && personal.is_some_and(|n| live.personal.insert(id.clone(), n) != Some(n));
        let rows_new = known && live.chats.get(&id) != Some(&rows) && {
            live.avatars.extend(pictures);
            live.chats.insert(id.clone(), rows);
            prune_avatars(&mut live);
            true
        };
        counted_new || rows_new || proxy_ok
    };
    repeat_seen(&app, &id);
    if moved_ok {
        // its sign-in came along to the shared browser: the old folder can go
        diag(&app, &id, "shared browser: still signed in, the old folder is deleted");
        {
            let st = app.state::<AppState>();
            let mut store = st.store.lock().unwrap();
            if !store.legacy_cleanup.contains(&id) {
                store.legacy_cleanup.push(id.clone());
            }
        }
        save(&app);
        let app2 = app.clone();
        safe::spawn("job", move || store::purge_deleted(&app2));
    }
    if left_ok {
        // its sign-in came along to its own browser (a proxy was set): the copy in the shared browser can go
        diag(&app, &id, "own browser: still signed in, the shared browser's copy is deleted");
        {
            let st = app.state::<AppState>();
            let mut store = st.store.lock().unwrap();
            if !store.profile_cleanup.contains(&id) {
                store.profile_cleanup.push(id.clone());
            }
        }
        save(&app);
        let app2 = app.clone();
        safe::spawn("job", move || store::purge_deleted(&app2));
    }
    // a page that loaded while "Все чаты" was open gets the same view as the others
    if app.state::<AppState>().live.lock().unwrap().panel {
        let _ = webview.eval(focus_js(true));
    }
    if changed {
        publish(&app);
    }
}

/// The account's own Gem Space picture for its rail tile (shared/chats.js); '' when it has none.
#[tauri::command]
async fn acc_avatar(app: AppHandle, webview: Webview, avatar: String) {
    let Some(id) = id_of(webview.label()).map(str::to_string) else { return };
    let avatar = Account::clean_avatar(&avatar);
    let changed = {
        let st = app.state::<AppState>();
        let mut store = st.store.lock().unwrap();
        match store.accounts.iter_mut().find(|a| a.id == id) {
            Some(a) if a.avatar != avatar => { a.avatar = avatar; true }
            _ => false,
        }
    };
    if changed {
        save(&app);
        publish(&app);
    }
}

/// The account's own name in Gem Space and its number (shared/chats.js), shown under the user's caption in the
/// settings. The caption itself never goes to Gem Space.
#[tauri::command]
async fn acc_own(app: AppHandle, webview: Webview, name: String, phone: String) {
    let Some(id) = id_of(webview.label()).map(str::to_string) else { return };
    let changed = {
        let st = app.state::<AppState>();
        let mut store = st.store.lock().unwrap();
        store.accounts.iter_mut().find(|a| a.id == id).is_some_and(|a| a.set_own(&name, &phone))
    };
    if changed {
        save(&app);
        publish(&app);
    }
}

/// The page an account shows a while after it loaded (inject.js), to see whether a sign-in moved to the shared
/// browser is still there. On Gem Space's sign-in page it is not: the account goes back to its own browser,
/// where its sign-in still is, and stays there.
#[tauri::command]
async fn acc_page(app: AppHandle, webview: Webview, path: String) {
    let Some(id) = id_of(webview.label()).map(str::to_string) else { return };
    if !path.starts_with("/login") {
        return;
    }
    let st = app.state::<AppState>();
    let retry = {
        let mut live = st.live.lock().unwrap();
        let first = live.leaving.get(&id) == Some(&0) && !live.relocating.contains(&id);
        if first {
            live.leaving.insert(id.clone(), 1);
            live.relocating.insert(id.clone());
        }
        first
    };
    if retry {
        recopy_sign_in(&app, &id);
        return;
    }
    if !st.live.lock().unwrap().migrating.remove(&id) {
        return;
    }
    diag(&app, &id, "shared browser: the sign-in did not come along, back to its own browser");
    {
        let mut store = st.store.lock().unwrap();
        let Some(a) = store.accounts.iter_mut().find(|a| a.id == id) else { return };
        a.shared = false;
        a.own_browser = true;
        if !store.profile_cleanup.contains(&id) {
            store.profile_cleanup.push(id.clone());
        }
    }
    save(&app);
    {
        let _life = lifecycle(&app);
        sleep(&app, &id);
    }
    let active = st.store.lock().unwrap().active.clone();
    if active.as_deref() == Some(id.as_str()) {
        let _ = switch_to(&app, &id);
    } else {
        publish(&app);
    }
}

/// An account that just left the shared browser for one of its own (a proxy was set) shows Gem Space's sign-in
/// page: its copied sign-in may have been read before the last run's browser had written it all. Its page
/// closes, its own browser ends, and the profile is copied once more from the shared browser, where it was
/// kept; then the account opens again. The caller marked it in `relocating` (no page meanwhile).
fn recopy_sign_in(app: &AppHandle, id: &str) {
    diag(app, id, "own browser asks to sign in: the sign-in is copied once more");
    {
        let _life = lifecycle(app);
        sleep(app, id);
    }
    publish(app);
    let (app, id) = (app.clone(), id.to_string());
    safe::spawn("job", move || {
        let released = store::own_browser_data(&app, &id).map(|d| store::wait_released(&d, std::time::Duration::from_secs(15)));
        let line = match released {
            Ok(true) => match store::copy_out(&app, &id) {
                Ok(line) => format!("copied again ({line})"),
                Err(e) => format!("could not copy again: {e}"),
            },
            _ => "could not copy again: its browser did not close".into(),
        };
        diag(&app, &id, &line);
        let st = app.state::<AppState>();
        st.live.lock().unwrap().relocating.remove(&id);
        let active = st.store.lock().unwrap().active.clone();
        if active.as_deref() == Some(id.as_str()) {
            let _ = switch_to(&app, &id);
        } else {
            publish(&app);
        }
    });
}

/// A sign of life from an account's page (inject.js, every 10 seconds), for the watchdog; `ui`: Gem Space's
/// interface shows something.
#[tauri::command]
async fn acc_alive(app: AppHandle, webview: Webview, ui: bool) {
    let Some(id) = id_of(webview.label()) else { return };
    app.state::<AppState>().live.lock().unwrap().alive.insert(id.to_string(), (std::time::Instant::now(), ui));
}

/// Lines of the sign-in report from a page that is not signed in yet (inject.js).
#[tauri::command]
async fn acc_log(app: AppHandle, webview: Webview, lines: Vec<String>) {
    let Some(id) = id_of(webview.label()).map(str::to_string) else { return };
    for line in lines.iter().take(200) {
        diag(&app, &id, line);
    }
}

/// Saves the sign-in report to a text file the user picks, to send it for a look.
#[tauri::command]
async fn login_report(app: AppHandle) -> Result<Option<String>, String> {
    let Some(path) = app
        .dialog()
        .file()
        .set_title("Сохранить отчёт о входе")
        .set_file_name(format!("Hivo Space вход {}.txt", chrono_day()))
        .add_filter("Текст", &["txt"])
        .blocking_save_file()
    else {
        return Ok(None);
    };
    let path = path.into_path().map_err(|e| e.to_string())?;
    let names: Vec<String> = {
        let st = app.state::<AppState>();
        let store = st.store.lock().unwrap();
        store.accounts.iter().map(|a| format!("[{}] {}{}", a.id, a.name, if a.proxy.is_some() { " (прокси)" } else { "" })).collect()
    };
    let mut text = format!(
        "Hivo Space {} · {} · WebView2 {}\nВремя в отчёте UTC.\n{}\n\n",
        app.package_info().version,
        std::env::consts::OS,
        tauri::webview_version().unwrap_or_default(),
        names.join("\n")
    );
    for line in app.state::<AppState>().live.lock().unwrap().diag.iter() {
        text.push_str(line);
        text.push('\n');
    }
    std::fs::write(&path, text).map_err(|e| format!("Не удалось записать файл: {e}"))?;
    Ok(Some(path.display().to_string()))
}

/// An account hotkey pressed in a page: only the open account's page (a hidden one cannot switch accounts).
#[tauri::command]
async fn acc_hotkey(app: AppHandle, webview: Webview, key: String) {
    let Some(id) = id_of(webview.label()) else { return };
    if app.state::<AppState>().store.lock().unwrap().active.as_deref() != Some(id) {
        return;
    }
    handle_hotkey(&app, &key);
}

/// Restarts Hivo Space (the rail offers it when a new proxy waits for it, AccountView::restart_needed).
#[tauri::command]
async fn restart_app(app: AppHandle) {
    save(&app);
    app.restart();
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // every panic goes to crash.log in the app's data folder (safe.rs)
    safe::install_hook();
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| show_main(app)))
        .plugin(tauri_plugin_notification::init())
        // links are opened by Rust (open_external, on_new_window of the accounts), not by the plugin's own
        // click handler in every page: the Gem Space pages may not call the plugin (ACL), so their links
        // (the Telegram bot link of the sign-in) went nowhere through it
        .plugin(tauri_plugin_opener::Builder::new().open_js_links_on_click(false).build())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .invoke_handler(tauri::generate_handler![
            get_state,
            add_account,
            update_account,
            set_personal_only,
            groups_set,
            group_show,
            group_put,
            set_calls,
            pool_add,
            pool_remove,
            pool_config,
            pool_account,
            pool_rotate,
            night_get,
            night_set,
            ai_get,
            ai_set,
            ai_models,
            repeat_get,
            repeat_set,
            auto_log,
            auto_act,
            check_proxy,
            remove_account,
            move_account,
            switch_account,
            reload_account,
            sleep_account,
            set_overlay,
            set_search,
            rail_resize,
            set_settings,
            feed_open,
            feed_clear,
            check_update,
            install_update,
            hotkey,
            chat_open,
            set_panel,
            acc_notify,
            acc_chats,
            acc_avatar,
            acc_own,
            acc_hotkey,
            set_labels,
            backup_export,
            backup_import,
            broadcast_send,
            phone_check,
            send_wait,
            bc_save,
            bc_saved,
            bc_pick,
            acc_sent,
            acc_log,
            acc_alive,
            acc_meta,
            acc_ai,
            acc_page,
            login_report,
            set_chat_meta,
            set_templates,
            template_insert,
            chat_leave,
            chats_read,
            lock::lock_open,
            lock::lock_now,
            lock::lock_set,
            lock::lock_off,
            lock::lock_auto,
            draft::draft_get,
            draft::draft_save,
            draft::draft_accounts,
            draft::draft_toggle,
            draft::draft_open,
            draft::draft_hide,
            draft::draft_drag,
            draft::draft_bubble_off,
            draft::draft_set,
            draft::draft_menu,
            draft::acc_draft,
            draft::draft_pick,
            draft::draft_put,
            draft::draft_file,
            draft::draft_copy_file,
            draft::draft_insert,
            restart_app
        ])
        .setup(|app| {
            let handle = app.handle().clone();
            if let Ok(dir) = handle.path().app_data_dir() {
                safe::set_log_dir(dir);
            }
            let store = Store::load(&handle);
            let load_failed = store.load_failed;
            app.manage(AppState { store: Mutex::new(store), live: Mutex::new(Live::default()), lifecycle: Mutex::new(()), lock: lock::Engine::default(), draft: draft::Engine::default() });
            if load_failed {
                diag(&handle, "app", "the state file could not be read: nothing is saved until the next start");
            }
            store::purge_deleted(&handle);
            draft::load(&handle);
            lock::load(&handle); // with a password Hivo Space starts locked
            // what an account's proxy could not open goes to the sign-in report (a page that stays black)
            let app_relay = handle.clone();
            relay::set_reporter(move |id, host, why| {
                diag(&app_relay, id, &format!("proxy could not open {host}: {why}"));
                if host.ends_with("gemspace.com") {
                    proxy_trouble(&app_relay, id, Some(why.to_string()));
                }
            });
            let moves = store::prepare_profiles(&handle);
            for (id, line) in &moves.log {
                diag(&handle, id, line);
            }
            {
                // accounts outside the shared browser whose old profile there is still kept: it goes once the
                // page shows them signed in
                let ids: Vec<(String, bool)> = handle
                    .state::<AppState>()
                    .store
                    .lock()
                    .unwrap()
                    .accounts
                    .iter()
                    .filter(|a| !a.shared && store::has_shared_profile(&handle, &a.id))
                    .map(|a| (a.id.clone(), a.own_browser))
                    .collect();
                let st = handle.state::<AppState>();
                let mut live = st.live.lock().unwrap();
                live.migrating.extend(moves.into_shared);
                // up to v0.1.127 the move looked for the profile under the wrong folder name and copied nothing,
                // so an account given a proxy then may still have its sign-in only in the shared browser: it is
                // copied again if its own browser asks to sign in. Not for an account whose move into the shared
                // browser failed (own_browser): its own browser is where its sign-in is.
                for (id, own_browser) in ids {
                    let tries = if own_browser && !moves.out_of_shared.contains(&id) { 1 } else { 0 };
                    live.leaving.insert(id, tries);
                }
            }
            update::start_checks(handle.clone());
            // reminders of chats: checked every 15 seconds while Hivo Space runs, and at once after a start
            let app_remind = handle.clone();
            // (each round apart: a panic in one is logged and the loop goes on, safe.rs)
            std::thread::spawn(move || loop {
                std::thread::sleep(std::time::Duration::from_secs(15));
                safe::round("reminders", || remind_due(&app_remind));
                safe::round("repeat", || repeat_due(&app_remind));
                safe::round("pool", || pool_tick(&app_remind));
            });
            // the memory guard and the patrol of sleeping accounts, every 5 seconds; the patrol creates
            // webviews, so not on the main thread
            let app_patrol = handle.clone();
            std::thread::spawn(move || loop {
                std::thread::sleep(std::time::Duration::from_secs(5));
                safe::round("memory guard", || memory_guard(&app_patrol));
                safe::round("patrol", || patrol(&app_patrol));
                safe::round("watchdog", || watchdog(&app_patrol));
                safe::round("presence", || mark_present(&app_patrol));
                safe::round("lock", || lock::tick(&app_patrol));
                safe::round("draft", || draft::tick(&app_patrol));
            });

            let window = WindowBuilder::new(app, MAIN)
                .title("Hivo Space")
                .inner_size(1280.0, 820.0)
                .min_inner_size(760.0, 480.0)
                .build()?;
            if let Some(icon) = app.default_window_icon().cloned() {
                let _ = window.set_icon(icon);
            }
            let size = window.inner_size()?.to_logical::<f64>(window.scale_factor()?);
            let rail = window.add_child(
                WebviewBuilder::new(RAIL, WebviewUrl::App("index.html".into())).devtools(false),
                LogicalPosition::new(0.0, 0.0),
                LogicalSize::new(rail_width(&handle), size.height),
            )?;
            let z = ui_scale(&handle);
            if (z - 1.0).abs() > f64::EPSILON {
                let _ = rail.set_zoom(z);
            }
            if lock::is_locked(&handle) {
                let _ = rail.hide();
                lock::cover(&handle);
            }

            let show = MenuItem::with_id(app, "show", "Открыть Hivo Space", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "Выйти", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&show, &quit])?;
            let mut tray = TrayIconBuilder::with_id("tray").tooltip("Hivo Space").menu(&menu).show_menu_on_left_click(false);
            if let Some(icon) = app.default_window_icon().cloned() {
                tray = tray.icon(icon);
            }
            tray.on_menu_event(|app, ev| match ev.id().as_ref() {
                "show" => show_main(app),
                "quit" => app.exit(0),
                _ => {}
            })
            .on_tray_icon_event(|tray, ev| {
                if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = ev {
                    show_main(tray.app_handle());
                }
            })
            .build(app)?;

            window.on_window_event({
                let app = handle.clone();
                move |ev| match ev {
                    WindowEvent::Resized(_) | WindowEvent::ScaleFactorChanged { .. } => layout(&app),
                    WindowEvent::CloseRequested { api, .. } => {
                        let to_tray = app.state::<AppState>().store.lock().unwrap().settings.close_to_tray;
                        if to_tray {
                            api.prevent_close();
                            if let Some(w) = main_window(&app) {
                                let _ = w.hide();
                            }
                        } else {
                            app.exit(0);
                        }
                    }
                    WindowEvent::Focused(true) => seen(&app),
                    _ => {}
                }
            });

            let app_draft = handle.clone();
            safe::spawn("draft", move || draft::sync(&app_draft));
            // «Показывать только в Hivo Space»: the notes go away and come back with the program in front
            #[cfg(windows)]
            {
                let app_front = handle.clone();
                std::thread::spawn(move || loop {
                    std::thread::sleep(std::time::Duration::from_millis(250));
                    safe::round("draft in front", || draft::follow(&app_front));
                });
                let app_esc = handle.clone();
                std::thread::spawn(move || loop {
                    // (its own wait is short, and nothing is waited for while a round fails)
                    std::thread::sleep(std::time::Duration::from_millis(10));
                    safe::round("draft esc", || draft::esc_closes(&app_esc));
                });
            }
            // open the last used account (or the first one) off the main thread
            let app2 = handle.clone();
            safe::spawn("job", move || {
                let first = {
                    let st = app2.state::<AppState>();
                    let store = st.store.lock().unwrap();
                    store
                        .active
                        .clone()
                        .filter(|a| store.accounts.iter().any(|x| &x.id == a))
                        .or_else(|| store.accounts.first().map(|a| a.id.clone()))
                };
                match first {
                    Some(id) => {
                        let _ = switch_to(&app2, &id);
                    }
                    None => {
                        layout(&app2);
                        publish(&app2);
                    }
                }
                // pinned accounts never sleep: they wake one by one, hidden, while memory allows
                let pinned: Vec<String> =
                    app2.state::<AppState>().store.lock().unwrap().accounts.iter().filter(|a| a.pinned).map(|a| a.id.clone()).collect();
                for id in pinned {
                    std::thread::sleep(std::time::Duration::from_millis(2500));
                    wake_pinned(&app2, &id);
                }
            });
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running Hivo Space");
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeSet;

    #[test]
    fn watchdog_rules() {
        let s = std::time::Duration::from_secs;
        // a page that just started, or that gives signs of life and shows its interface, is left alone
        assert_eq!(stuck_reason(s(10), None, false, true, 1), None);
        assert_eq!(stuck_reason(s(600), Some((s(5), true)), false, false, 1), None);
        // no sign of life at all, stuck on about:blank, a page that stopped answering
        assert_eq!(stuck_reason(s(61), None, false, false, 1), Some("no sign of life"));
        assert_eq!(stuck_reason(s(61), None, true, false, 1), Some("blank page"));
        assert_eq!(stuck_reason(s(900), Some((s(200), true)), false, false, 1), Some("page stopped answering"));
        // an interface that stays empty: sooner for the open account
        assert_eq!(stuck_reason(s(50), Some((s(5), false)), false, true, 1), Some("interface still empty"));
        assert_eq!(stuck_reason(s(50), Some((s(5), false)), false, false, 1), None);
        assert_eq!(stuck_reason(s(121), Some((s(5), false)), false, false, 1), Some("interface still empty"));
        // backoff: after earlier reloads it waits longer
        assert_eq!(stuck_reason(s(100), None, false, false, 2), None);
        assert_eq!(stuck_reason(s(121), None, false, false, 2), Some("no sign of life"));
    }

    #[test]
    fn page_failures() {
        assert_eq!(recovery_for(1, 1, false), Recovery::Reload);
        assert_eq!(recovery_for(2, 3, false), Recovery::Reload);
        assert_eq!(recovery_for(0, 1, false), Recovery::Restart);
        assert_eq!(recovery_for(1, 4, false), Recovery::Sleep);
        assert_eq!(recovery_for(0, 4, false), Recovery::Sleep);
        assert_eq!(recovery_for(6, 9, false), Recovery::Nothing);
        assert_eq!(recovery_for(3, 1, false), Recovery::Nothing);
        // short of memory, a hidden account's page sleeps instead of loading again
        assert_eq!(recovery_for(1, 1, true), Recovery::Sleep);
        assert_eq!(recovery_for(0, 1, true), Recovery::Restart);
        assert_eq!(recovery_for(6, 1, true), Recovery::Nothing);
    }

    #[test]
    fn report_addresses_carry_no_ids() {
        let u = |s: &str| tauri::Url::parse(s).unwrap();
        assert_eq!(bare_url(&u("https://web.gemspace.com/login?token=abc#x")), "https://web.gemspace.com/login");
        assert_eq!(bare_url(&u("https://web.gemspace.com/chat/123456789/p12345")), "https://web.gemspace.com/chat/…/p12345");
        assert_eq!(bare_url(&u("https://cdn.gemspace.com/u/a1b2c3d4e5f6a7b8c9/x")), "https://cdn.gemspace.com/u/…/x");
        assert_eq!(bare_url(&u("https://web.gemspace.com/id7654321x")), "https://web.gemspace.com/id…x");
        assert_eq!(bare_url(&u("https://web.gemspace.com/")), "https://web.gemspace.com/");
    }

    #[test]
    fn only_gem_space_opens_inside() {
        let u = |s: &str| tauri::Url::parse(s).unwrap();
        assert!(gem_navigation(&u("https://web.gemspace.com/chat")));
        assert!(gem_navigation(&u("https://gemspace.com/")));
        assert!(gem_navigation(&u("blob:https://web.gemspace.com/5f1c-22")));
        assert!(!gem_navigation(&u("http://web.gemspace.com/")));
        assert!(!gem_navigation(&u("https://web.gemspace.com.evil.test/")));
        assert!(!gem_navigation(&u("https://evilgemspace.com/")));
        assert!(!gem_navigation(&u("blob:https://evil.test/1")));
        assert!(!gem_navigation(&u("about:blank")));
        assert!(!gem_navigation(&u("data:text/html,x")));
    }

    #[test]
    fn chat_avatars_are_small_pictures_only() {
        let row = |avatar: &str| ChatRow { name: "Ирина".into(), time: String::new(), preview: String::new(), unread: 0, avatar: avatar.into(), kind: String::new() };
        let ok = "data:image/jpeg;base64,/9j/4AAQ+==";
        assert_eq!(row(ok).clean().avatar, ok);
        assert_eq!(row("https://cdn.gemspace.com/a.jpg").clean().avatar, "");
        assert_eq!(row("data:text/html;base64,PGI+").clean().avatar, "");
        assert_eq!(row("data:image/jpeg;base64,abc\"><script>").clean().avatar, "");
        let big = format!("data:image/jpeg;base64,{}", "A".repeat(16_000));
        assert_eq!(row(&big).clean().avatar, "");
    }

    #[test]
    fn chat_pictures_go_to_the_rail_once_by_key() {
        let row = |name: &str, avatar: &str| ChatRow { name: name.into(), time: String::new(), preview: String::new(), unread: 0, avatar: avatar.into(), kind: String::new() };
        let pic = "data:image/jpeg;base64,/9j/4AAQ+==";
        let key = avatar_key(pic);
        assert!(key.starts_with("h:") && key.len() == 18, "{key}");
        assert_ne!(key, avatar_key("data:image/jpeg;base64,/9j/4AAR+=="));
        let mut rows = vec![row("Ирина", pic), row("Лиза", pic), row("Павел", "")];
        let pics = take_avatars(&mut rows);
        assert_eq!(rows.iter().map(|c| c.avatar.as_str()).collect::<Vec<_>>(), [key.as_str(), key.as_str(), ""]);
        let mut live = Live::default();
        live.avatars.extend(pics);
        live.chats.insert("a1".into(), rows);
        // the picture goes once, however many rows show it
        assert_eq!(avatars_news(&mut live), (HashMap::from([(key.clone(), pic.to_string())]), vec![]));
        assert_eq!(avatars_news(&mut live), (HashMap::new(), vec![]));
        // no row shows it any more: forgotten, and the rail is told to forget it
        live.chats.insert("a1".into(), vec![row("Ирина", "")]);
        prune_avatars(&mut live);
        assert!(live.avatars.is_empty());
        assert_eq!(avatars_news(&mut live), (HashMap::new(), vec![key.clone()]));
        assert_eq!(avatars_news(&mut live), (HashMap::new(), vec![]));
    }

    #[test]
    fn who_may_sleep() {
        let mut store = Store::default();
        for (id, pinned) in [("a", false), ("b", true), ("c", false), ("d", false)] {
            store.accounts.push(Account::new(id.into(), id.into(), "#3aa0ff".into(), None, pinned));
        }
        store.active = Some("a".into());
        let mut live = Live::default();
        live.busy.insert("c".into(), std::time::Instant::now());
        let (tx, _rx) = tokio::sync::oneshot::channel();
        live.waiters.insert("t1".into(), ("d".into(), tx));
        // open, pinned, forwarding, waiting for a message's answer
        assert!(["a", "b", "c", "d"].iter().all(|id| !sleepable(&store, &live, id)));
        live.waiters.clear();
        assert!(sleepable(&store, &live, "d"));
        // a forward that never said it ended stops counting after BUSY_MAX
        if let Some(long_ago) = std::time::Instant::now().checked_sub(BUSY_MAX + std::time::Duration::from_secs(1)) {
            live.busy.insert("c".into(), long_ago);
            assert!(sleepable(&store, &live, "c"));
        }
    }

    #[test]
    fn a_page_that_goes_away_answers_its_messages_at_once() {
        let mut live = Live::default();
        let (tx1, mut rx1) = tokio::sync::oneshot::channel();
        let (tx2, mut rx2) = tokio::sync::oneshot::channel();
        live.waiters.insert("t1".into(), ("a".into(), tx1));
        live.waiters.insert("t2".into(), ("b".into(), tx2));
        page_gone(&mut live, "a");
        let (ok, error) = rx1.try_recv().expect("answered");
        assert!(!ok && error.starts_with("GONE"), "{error}");
        // not counted as a server refusal or a timeout by the rail: it skips the chat (broadcast.js)
        assert!(!error.starts_with("E_") && !error.starts_with("TIMEOUT"));
        // the other account's message still waits, and its account still may not sleep
        assert_eq!(rx2.try_recv(), Err(tokio::sync::oneshot::error::TryRecvError::Empty));
        assert!(keeps_awake(&live, "b") && !keeps_awake(&live, "a"));
    }

    /// Every command is listed everywhere Tauri needs it (a missing one is silently denied, v0.1.106-0.1.119),
    /// and every page calls only commands it is allowed.
    #[test]
    fn commands_and_permissions_agree() {
        let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR"));
        let read = |p: &std::path::Path| std::fs::read_to_string(p).unwrap_or_else(|e| panic!("{}: {e}", p.display()));
        let lib = read(&root.join("src/lib.rs"));
        let lock = read(&root.join("src/lock.rs"));
        let mut commands = BTreeSet::new();
        let draft = read(&root.join("src/draft.rs"));
        let mut lines = lib.lines().chain(lock.lines()).chain(draft.lines()).map(str::trim);
        while let Some(line) = lines.next() {
            if line == "#[tauri::command]" {
                let f = lines.next().unwrap_or_default();
                let f = f.trim_start_matches("pub(crate) ").trim_start_matches("pub ").trim_start_matches("async ");
                let name = f.strip_prefix("fn ").unwrap_or_else(|| panic!("no fn after #[tauri::command]: {f}"));
                commands.insert(name.split(['(', '<']).next().unwrap().to_string());
            }
        }
        let start = lib.find("generate_handler![").unwrap() + "generate_handler![".len();
        let handler: BTreeSet<String> =
            lib[start..][..lib[start..].find(']').unwrap()].split(',').map(|c| c.trim().trim_start_matches("lock::").trim_start_matches("draft::").to_string()).filter(|c| !c.is_empty()).collect();
        let build = read(&root.join("build.rs"));
        let start = build.find(".commands(&[").unwrap();
        let built: BTreeSet<String> = build[start..][..build[start..].find("])").unwrap()].split('"').skip(1).step_by(2).map(String::from).collect();
        assert!(commands.len() > 30, "{commands:?}");
        assert_eq!(handler, commands, "generate_handler! and the #[tauri::command] functions");
        assert_eq!(built, commands, "build.rs and the #[tauri::command] functions");

        let allowed = |file: &str| -> BTreeSet<String> {
            let v: serde_json::Value = serde_json::from_str(&read(&root.join("capabilities").join(file))).unwrap();
            v["permissions"].as_array().unwrap().iter().filter_map(|p| p.as_str()?.strip_prefix("allow-")).map(|c| c.replace('-', "_")).collect()
        };
        let (mut rail, accounts, lock) = (allowed("rail.json"), allowed("accounts.json"), allowed("lock.json"));
        assert_eq!(lock.iter().collect::<Vec<_>>(), ["lock_open"], "the lock page only opens the lock");
        assert!(!rail.contains("lock_open"), "only the lock page takes the password");
        rail.extend(lock);
        rail.extend(allowed("draft.json"));
        rail.extend(allowed("draft-bubble.json"));
        rail.extend(allowed("draft-menu.json"));
        assert_eq!(rail.union(&accounts).cloned().collect::<BTreeSet<_>>(), commands, "all files of capabilities/");
        assert!(accounts.iter().all(|c| c.starts_with("acc_")), "the Gem Space pages get only acc_* commands: {accounts:?}");

        // invoke('name' / invoke("name" in a script
        fn invoked(text: &str) -> BTreeSet<String> {
            text.match_indices("invoke(")
                .filter_map(|(i, _)| {
                    let rest = text[i + "invoke(".len()..].trim_start();
                    let quote = rest.chars().next().filter(|c| *c == '\'' || *c == '"')?;
                    let name: String = rest[1..].chars().take_while(|c| c.is_ascii_lowercase() || *c == '_').collect();
                    rest[1 + name.len()..].starts_with(quote).then_some(name)
                })
                .collect()
        }
        let scripts = |dir: &std::path::Path| -> Vec<std::path::PathBuf> {
            let mut v: Vec<_> = std::fs::read_dir(dir).unwrap().filter_map(|e| Some(e.ok()?.path())).filter(|p| p.extension().is_some_and(|x| x == "js")).collect();
            v.sort();
            v
        };
        let check = |files: Vec<std::path::PathBuf>, may: &BTreeSet<String>, cap: &str| {
            for f in files {
                let called = invoked(&read(&f));
                let missing: Vec<&String> = called.difference(may).collect();
                assert!(missing.is_empty(), "{} calls {missing:?}, not allowed in capabilities/{cap}", f.display());
            }
        };
        let ui = scripts(&root.join("ui"));
        assert!(!ui.is_empty());
        check(ui, &rail, "rail.json");
        let mut pages = scripts(&root.join("../shared"));
        pages.push(root.join("src/inject.js"));
        check(pages, &accounts, "accounts.json");
    }

    #[test]
    fn personal_only_counts() {
        let mut live = Live::default();
        assert_eq!(counted(&live, "a", true), 0);
        live.unread.insert("a".into(), 7);
        // the page has not counted its personal chats yet: everything
        assert_eq!(counted(&live, "a", true), 7);
        live.personal.insert("a".into(), 2);
        assert_eq!(counted(&live, "a", true), 2);
        assert_eq!(counted(&live, "a", false), 7);
    }

    #[test]
    fn unread_counts() {
        assert_eq!(unread_from_title("Gem Space"), 0);
        assert_eq!(unread_from_title("(3) Gem Space"), 3);
        assert_eq!(unread_from_title("12 · Gem Space"), 12);
        assert_eq!(unread_from_title("4G chat"), 0);
    }
}
