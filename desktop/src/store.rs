//! Accounts and settings, saved as JSON in the app's config folder. Account data (cookies, storage): an
//! account without a proxy lives in the shared browser, as the WebView2 profile <local data>/shared/EBWebView/
//! acc-<id>; an account with a proxy (the proxy is set for a whole browser) has a browser of its own in
//! <local data>/accounts/<id>, where every account lived before the shared browser.

use std::collections::BTreeMap;
use std::fs;
use std::io::Write;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU32, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};
use url::Url;

use crate::groups::Groups;

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Account {
    pub id: String,
    pub name: String,
    pub color: String,
    #[serde(default)]
    pub proxy: Option<String>,
    /// never put to sleep
    #[serde(default)]
    pub pinned: bool,
    /// its data is a profile of the shared browser (else it has a browser of its own), see prepare_profiles
    #[serde(default)]
    pub shared: bool,
    /// its sign-in did not survive the move to the shared browser: it keeps a browser of its own
    #[serde(default)]
    pub own_browser: bool,
    /// the account's own Gem Space picture for its rail tile (shared/chats.js): a small JPEG as a data URL;
    /// none shows the initials. Kept so a sleeping account still shows it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub avatar: Option<String>,
    /// its own phone number, digits only, and its name in Gem Space, as other people see it (`name` is the user's
    /// own caption); '' = not known yet
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub phone: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub gem_name: String,
    /// «Только личные сообщения»: its red dot, count and notifications are for personal chats only, groups and
    /// channels are left out (right-click menu of its tile)
    #[serde(default)]
    pub personal_only: bool,
    /// microphone and camera are not given to its page (calls off), right-click menu of its tile
    #[serde(default)]
    pub no_calls: bool,
    /// takes part in «Пул VPN» (pool.rs): goes online through an exit of the pool, a different one every few days
    #[serde(default)]
    pub pool: bool,
}

/// A JPEG/PNG/WebP picture as a base64 data URL of at most `max` characters (nothing that could leave the
/// attribute it is put in).
pub fn is_data_image(v: &str, max: usize) -> bool {
    let data = ["data:image/jpeg;base64,", "data:image/png;base64,", "data:image/webp;base64,"];
    data.iter().find(|p| v.starts_with(**p)).is_some_and(|p| {
        let body = &v[p.len()..];
        v.len() <= max && !body.is_empty() && body.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'+' || b == b'/' || b == b'=')
    })
}

impl Account {
    /// What a page may set as its picture: a JPEG/PNG/WebP data URL up to 60 KB; anything else (an address the
    /// rail may not load, '') means no picture.
    pub fn clean_avatar(v: &str) -> Option<String> {
        let v = v.trim();
        is_data_image(v, 60_000).then(|| v.to_string())
    }

    /// Takes the name and the number its page told; what is no name or no number leaves the old one. True: changed.
    pub fn set_own(&mut self, name: &str, phone: &str) -> bool {
        let before = (self.gem_name.clone(), self.phone.clone());
        let name = name.trim();
        if !name.is_empty() && name.chars().count() <= 64 && !name.chars().any(char::is_control) {
            self.gem_name = name.to_string();
        }
        if (8..=15).contains(&phone.len()) && phone.bytes().all(|b| b.is_ascii_digit()) {
            self.phone = phone.to_string();
        }
        before != (self.gem_name.clone(), self.phone.clone())
    }

    pub fn new(id: String, name: String, color: String, proxy: Option<String>, pinned: bool) -> Account {
        Account { id, name, color, proxy, pinned, shared: false, own_browser: false, avatar: None, phone: String::new(), gem_name: String::new(), personal_only: false, no_calls: false, pool: false }
    }

    /// Where the account belongs: the shared browser, unless it needs a proxy or its move there failed.
    pub fn wants_shared(&self) -> bool {
        self.proxy.as_deref().is_none_or(|p| p.trim().is_empty()) && !self.own_browser && !self.pool
    }
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(default)]
pub struct Settings {
    pub sleep_enabled: bool,
    /// how many accounts stay loaded at most (pinned and the open one never sleep)
    pub max_awake: usize,
    /// sleeping accounts are woken in turns for a short while, for their counters (lib.rs, patrol)
    pub patrol: bool,
    /// how often the patrol checks: "auto" (by the number of sleeping accounts, see patrol_plan) or "custom"
    /// (the three values below)
    pub patrol_pace: String,
    /// custom pace: minutes between two checks of one account, accounts awake for a check at the same time,
    /// seconds a check lasts at most
    pub patrol_every: u32,
    pub patrol_slots: u32,
    pub patrol_visit: u32,
    pub notifications: bool,
    /// «Тихие часы»: no notifications of new messages from `quiet_from` till `quiet_to` by the computer's clock
    pub quiet: bool,
    pub quiet_from: String,
    pub quiet_to: String,
    /// show the message text in notifications
    pub notify_preview: bool,
    pub close_to_tray: bool,
    /// «Запускать вместе с Windows» (lib.rs set_autostart)
    pub autostart: bool,
    /// the round button of «Черновик» above all programs (draft.rs)
    pub draft_bubble: bool,
    /// the button and the notes only while Hivo Space is the program in front, not above all of them
    pub draft_here: bool,
    /// Esc closes the open notes also when it is pressed in Hivo Space's own window (in a chat)
    pub draft_esc: bool,
    /// interface size in percent, for the rail and the Gem Space pages (80..=150)
    pub ui_scale: u32,
    /// broadcasts (рассылка): messages one account may send in a day
    pub bc_limit: u32,
    /// broadcasts: random pause between two messages, in seconds
    pub bc_pause_min: u32,
    pub bc_pause_max: u32,
    /// the user has read the ban-risk warning
    pub bc_warned: bool,
    /// how the account rail looks: "classic" (tiles with names), "list" (a wide list with search), "grid" (two columns)
    pub rail_view: String,
    /// the «Все чаты» button on top of the rail
    pub show_feed: bool,
    /// the account search button under it (Ctrl+K works either way). Off by default since 20.12.2026: the Hivo
    /// family rail is Входящие, Все чаты, Рассылка, Автоответы (the old `show_find` is ignored)
    pub find_on_rail: bool,
    /// the «Рассылка» and «Автоответы» buttons on top of the rail. Off: «Рассылка» opens from «Все чаты» and the
    /// settings, «Автоответы» from the settings (their section)
    pub tools_on_rail: bool,
    /// «Кнопки на полосе» (since 21.12.2026, one switch per button; `show_feed` and `tools_on_rail` set
    /// to false by an older version move here in `clamp`): «Входящие», «Все чаты», «Рассылка», «Автоответы»
    pub rail_inbox: bool,
    pub rail_feed: bool,
    pub rail_bcast: bool,
    pub rail_autoreply: bool,
    /// «Автоповтор» (since 22.12.2026)
    pub rail_repeat: bool,
    /// width of the rail in the grid view, in rail pixels (dragged by its right edge); avatars grow with it
    pub grid_width: u32,
    /// «Сортировка чатов» of «Все чаты», as in Hivogram and Hivo WA: off = by the time of the last message
    pub chat_sort: ChatSort,
}

/// The order of «Все чаты»: rules in the user's order, each on or off; ties keep the time order.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(default)]
pub struct ChatSort {
    pub enabled: bool,
    pub rules: Vec<SortRule>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct SortRule {
    pub id: String,
    pub on: bool,
}

/// unread first · by status (open, waiting, own ones, then none) · with labels first · «Готово» last
pub const SORT_RULES: [&str; 4] = ["unread", "status", "labels", "done"];

impl Default for ChatSort {
    fn default() -> Self {
        ChatSort { enabled: false, rules: SORT_RULES.iter().map(|id| SortRule { id: (*id).into(), on: true }).collect() }
    }
}

impl ChatSort {
    /// Known rules only, each once; a missing one is added at the end, switched on.
    pub fn clean(&mut self) {
        let mut seen = Vec::new();
        self.rules.retain(|r| {
            let ok = SORT_RULES.contains(&r.id.as_str()) && !seen.contains(&r.id);
            if ok {
                seen.push(r.id.clone());
            }
            ok
        });
        for id in SORT_RULES {
            if !self.rules.iter().any(|r| r.id == id) {
                self.rules.push(SortRule { id: id.into(), on: true });
            }
        }
    }
}

pub const GRID_WIDTH: (u32, u32) = (76, 240);
pub const RAIL_VIEWS: [&str; 3] = ["classic", "list", "grid"];
pub const BC_LIMIT_MAX: u32 = 150;
pub const BC_PAUSE_FLOOR: u32 = 20;
/// Ban safety for broadcasts and forwards alike: at most this many messages from one account in any hour,
/// and after every `BC_BREAK_EVERY` messages of a run a break of `BC_BREAK_MIN`..`BC_BREAK_MAX` seconds.
pub const BC_HOUR_MAX: usize = 30;
pub const BC_BREAK_EVERY: u32 = 10;
pub const BC_BREAK_MIN: u32 = 180;
pub const BC_BREAK_MAX: u32 = 360;

/// How long (ms) an account that sent at `times` (ms) must wait at `now` before its next message, so it
/// never sends more than `max` in an hour; 0 when it may send now.
pub fn hour_wait(times: &[i64], now: i64, max: usize) -> i64 {
    const HOUR: i64 = 3_600_000;
    let mut recent: Vec<i64> = times.iter().copied().filter(|t| now - t < HOUR).collect();
    if recent.len() < max.max(1) {
        return 0;
    }
    recent.sort_unstable();
    (recent[recent.len() - max.max(1)] + HOUR - now).max(1)
}

/// What the patrol does: accounts awake for a check at the same time, how long a check lasts at most, and
/// the pause before an account is checked again.
#[derive(Debug, PartialEq, Eq, Clone, Copy)]
pub struct PatrolPlan {
    pub slots: usize,
    pub visit_secs: u64,
    pub again_secs: u64,
}

/// From this much of the computer's memory in use the automatic pace wakes one account less.
pub const PATROL_BUSY: u32 = 65;

impl Settings {
    /// The patrol's pace for `asleep` sleeping accounts with `memory` percent of the computer's memory in use.
    /// «Авто»: a check takes about 15 s and a round should take about 4 minutes, so one account awake per 16
    /// sleeping ones, 1 to 4, one less while memory is busy (the rail's settings show the same numbers).
    pub fn patrol_plan(&self, asleep: usize, memory: Option<u32>) -> PatrolPlan {
        if self.patrol_pace == "custom" {
            return PatrolPlan {
                slots: self.patrol_slots.clamp(1, 8) as usize,
                visit_secs: self.patrol_visit.clamp(10, 120) as u64,
                again_secs: self.patrol_every.clamp(1, 60) as u64 * 60,
            };
        }
        let mut slots = asleep.div_ceil(16).clamp(1, 4);
        if memory.is_some_and(|m| m >= PATROL_BUSY) {
            slots = (slots - 1).max(1);
        }
        PatrolPlan { slots, visit_secs: 30, again_secs: 240 }
    }

    /// Keeps the broadcast limits sane whatever the rail or a backup file says.
    pub fn clamp(&mut self) {
        // the two-button switches of older versions become the switches of their buttons
        if !self.show_feed {
            (self.rail_inbox, self.rail_feed, self.show_feed) = (false, false, true);
        }
        if !self.tools_on_rail {
            (self.rail_bcast, self.rail_autoreply, self.tools_on_rail) = (false, false, true);
        }
        self.max_awake = self.max_awake.clamp(1, 60);
        self.ui_scale = self.ui_scale.clamp(80, 150);
        self.bc_limit = self.bc_limit.clamp(1, BC_LIMIT_MAX);
        self.bc_pause_min = self.bc_pause_min.clamp(BC_PAUSE_FLOOR, 600);
        self.bc_pause_max = self.bc_pause_max.clamp(self.bc_pause_min, 900);
        self.grid_width = self.grid_width.clamp(GRID_WIDTH.0, GRID_WIDTH.1);
        if self.patrol_pace != "custom" {
            self.patrol_pace = "auto".into();
        }
        self.patrol_every = self.patrol_every.clamp(1, 60);
        self.patrol_slots = self.patrol_slots.clamp(1, 8);
        self.patrol_visit = self.patrol_visit.clamp(10, 120);
        if !RAIL_VIEWS.contains(&self.rail_view.as_str()) {
            self.rail_view = RAIL_VIEWS[0].into();
        }
        self.chat_sort.clean();
        if crate::night::parse_hm(&self.quiet_from).is_none() {
            self.quiet_from = "22:00".into();
        }
        if crate::night::parse_hm(&self.quiet_to).is_none() {
            self.quiet_to = "08:00".into();
        }
    }

    /// A new message raises a notification at `minute` (since midnight): they are on and it is not «Тихие часы».
    pub fn notifies_at(&self, minute: u32) -> bool {
use crate::night::{parse_hm, window_key};
        self.notifications
            && !(self.quiet
                && parse_hm(&self.quiet_from).zip(parse_hm(&self.quiet_to)).is_some_and(|(from, to)| window_key(from, to, minute.into()).is_some()))
    }
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            sleep_enabled: true,
            max_awake: 8,
            patrol: true,
            patrol_pace: "auto".into(),
            patrol_every: 4,
            patrol_slots: 2,
            patrol_visit: 30,
            notifications: true,
            quiet: false,
            quiet_from: "22:00".into(),
            quiet_to: "08:00".into(),
            notify_preview: true,
            close_to_tray: true,
            autostart: false,
            draft_bubble: true,
            draft_here: false,
            draft_esc: false,
            ui_scale: 100,
            bc_limit: 50,
            bc_pause_min: 25,
            bc_pause_max: 70,
            bc_warned: false,
            rail_view: RAIL_VIEWS[0].into(),
            show_feed: true,
            find_on_rail: false,
            tools_on_rail: true,
            rail_inbox: true,
            rail_feed: true,
            rail_bcast: true,
            rail_autoreply: true,
            rail_repeat: true,
            grid_width: GRID_WIDTH.0,
            chat_sort: ChatSort::default(),
        }
    }
}

pub use crate::crm::{clean_color, clean_labels, clean_name, ChatMeta, Label, Template};
use crate::crm::{default_statuses, grow_statuses, merge_templates, safe_id};

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(default)]
pub struct Store {
    pub accounts: Vec<Account>,
    pub active: Option<String>,
    pub settings: Settings,
    pub labels: Vec<Label>,
    /// "<account id>|<chat name>" -> label ids
    pub chat_labels: BTreeMap<String, Vec<String>>,
    /// «Группы аккаунтов» (groups.rs)
    pub groups: Groups,
    /// removed accounts whose data (own browser folder and shared profile) still has to be deleted
    pub pending_delete: Vec<String>,
    /// accounts moved to the shared browser whose old own browser folder still has to be deleted
    pub legacy_cleanup: Vec<String>,
    /// accounts that left the shared browser whose profile there still has to be deleted
    pub profile_cleanup: Vec<String>,
    /// broadcast messages sent today per account, for the daily limit; `sent_day` is "YYYY-MM-DD" (local time)
    pub sent_day: String,
    pub sent: BTreeMap<String, u32>,
    /// when each account sent its broadcast and forwarded messages (ms), for the hourly limit; kept across a
    /// restart, only the last hour's are saved
    pub sent_at: BTreeMap<String, Vec<i64>>,
    /// notes, statuses and reminders of chats (crm.rs); a state file from before them gets the default statuses
    #[serde(flatten)]
    pub meta: ChatMeta,
    /// quick-reply templates
    pub templates: Vec<Template>,
    /// «Автоответ в нерабочее время» (night.rs)
    pub night: crate::night::Config,
    /// the chats it answered, by night (night::remember)
    pub night_done: crate::night::Answered,
    /// «Ответы ИИ» (aireply.rs); the key is kept apart, never in a backup
    pub ai: crate::aireply::Config,
    pub ai_key: String,
    pub ai_book: crate::aireply::Book,
    /// «Автоповтор» of broadcast messages (repeat.rs)
    pub repeat: crate::repeat::Config,
    pub repeat_book: crate::repeat::Book,
    /// what the two did (journal.rs); not in the backup file
    pub journal: crate::journal::Journal,
    /// «Пул VPN»: the exits and which account has which (pool.rs); not in the backup file (keys of VPN services)
    pub pool: crate::pool::Pool,
    /// the broadcast the rail runs (broadcast.js), as it was after its last message: a broadcast cut short by a
    /// restart of Hivo Space or of the rail comes back stopped, its chats not yet sent ready to start again.
    /// Kept as the rail wrote it (bc_save checks only its size); not in the backup file.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub broadcast: Option<serde_json::Value>,
    /// the state file was there but could not be read at start: nothing is saved over it in this run
    #[serde(skip)]
    pub load_failed: bool,
}

impl Default for Store {
    fn default() -> Self {
        Store {
            accounts: Vec::new(),
            active: None,
            settings: Settings::default(),
            labels: Vec::new(),
            chat_labels: BTreeMap::new(),
            groups: Groups::default(),
            pending_delete: Vec::new(),
            legacy_cleanup: Vec::new(),
            profile_cleanup: Vec::new(),
            sent_day: String::new(),
            sent: BTreeMap::new(),
            sent_at: BTreeMap::new(),
            meta: ChatMeta { statuses: default_statuses(), ..Default::default() },
            templates: Vec::new(),
            night: Default::default(),
            night_done: Default::default(),
            ai: Default::default(),
            ai_key: String::new(),
            ai_book: Default::default(),
            repeat: Default::default(),
            repeat_book: Default::default(),
            journal: Default::default(),
            pool: Default::default(),
            broadcast: None,
            load_failed: false,
        }
    }
}

/// At most this many accounts (the same on Android, Guard.kt, and iPhone, web/hovi/app.js): each one is a
/// page with its own memory, and the patrol, the watchdog and the broadcast are made for this many.
pub const MAX_ACCOUNTS: usize = 50;

fn state_file(app: &AppHandle) -> tauri::Result<PathBuf> {
    Ok(app.path().app_config_dir()?.join("state.json"))
}

pub fn account_dir(app: &AppHandle, id: &str) -> tauri::Result<PathBuf> {
    // ids are generated by new_id(): [0-9a-z-] only, so they are safe as a folder name
    Ok(app.path().app_local_data_dir()?.join("accounts").join(id))
}

/// The data folder of the shared browser (all accounts without a proxy).
pub fn shared_dir(app: &AppHandle) -> tauri::Result<PathBuf> {
    Ok(app.path().app_local_data_dir()?.join("shared"))
}

/// The account's WebView2 profile name in the shared browser.
pub fn profile_name(id: &str) -> String {
    format!("acc-{id}")
}

/// The account's profile folder in the shared browser. WebView2 keeps profile X in <data>/EBWebView/WV2Profile_X
/// (seen with WebView2 159; the report's "unexpected folder" lines); older runtimes kept it in <data>/EBWebView/X.
/// The folder that exists wins, else the current runtime's name.
pub fn profile_dir(app: &AppHandle, id: &str) -> tauri::Result<PathBuf> {
    let [new, old] = profile_dirs(app, id)?;
    Ok(if !new.exists() && old.exists() { old } else { new })
}

/// Both names the account's profile folder in the shared browser may have, see profile_dir.
fn profile_dirs(app: &AppHandle, id: &str) -> tauri::Result<[PathBuf; 2]> {
    let base = shared_dir(app)?.join("EBWebView");
    Ok([base.join(profile_folder(id)), base.join(profile_name(id))])
}

/// The folder name WebView2 gives the account's profile in the shared browser.
fn profile_folder(id: &str) -> String {
    format!("WV2Profile_{}", profile_name(id))
}

/// The profile of an account's own browser.
fn own_profile_dir(app: &AppHandle, id: &str) -> tauri::Result<PathBuf> {
    Ok(account_dir(app, id)?.join("EBWebView").join("Default"))
}

/// Caches, rebuilt by the browser: not worth copying when an account moves. The service worker's
/// CacheStorage is kept: it is Gem Space's offline copy of its page, which still opens the account
/// when web.gemspace.com itself does not answer (2026-12-21 it gave Firebase «Site Not Found»).
fn is_cache(name: &str) -> bool {
    matches!(name, "Cache" | "Code Cache" | "GPUCache" | "GrShaderCache" | "ShaderCache" | "blob_storage")
        || name.starts_with("Dawn")
}

/// Copies a profile folder without its caches; a partial copy is removed again.
fn copy_profile(from: &std::path::Path, to: &std::path::Path) -> std::io::Result<u64> {
    fn walk(from: &std::path::Path, to: &std::path::Path) -> std::io::Result<u64> {
        fs::create_dir_all(to)?;
        let mut bytes = 0;
        for entry in fs::read_dir(from)? {
            let entry = entry?;
            let name = entry.file_name();
            let kind = entry.file_type()?;
            if kind.is_dir() {
                if !is_cache(&name.to_string_lossy()) {
                    bytes += walk(&entry.path(), &to.join(&name))?;
                }
            } else if kind.is_file() {
                bytes += fs::copy(entry.path(), to.join(&name))?;
            }
        }
        Ok(bytes)
    }
    if to.exists() {
        fs::remove_dir_all(to)?;
    }
    walk(from, to).inspect_err(|_| {
        let _ = fs::remove_dir_all(to);
    })
}

/// Chromium encrypts cookies with a key kept in the browser's "Local State" (os_crypt), one key per browser
/// data folder. A profile copied into another browser keeps cookies it cannot read there, and Gem Space
/// asks to sign in again. The browser the profile moves into gets the old browser's key, so they stay
/// readable. Only for a browser of one account (its own): the shared browser keeps its own key, which
/// its other profiles need. Returns false when the old browser has no key yet.
fn carry_crypt_key(from_local_state: &std::path::Path, to_local_state: &std::path::Path) -> std::io::Result<bool> {
    let bad = |e: serde_json::Error| std::io::Error::other(e.to_string());
    let Ok(text) = fs::read_to_string(from_local_state) else { return Ok(false) };
    let from: serde_json::Value = serde_json::from_str(&text).map_err(bad)?;
    let Some(key) = from.get("os_crypt").filter(|k| k.get("encrypted_key").is_some()) else { return Ok(false) };
    let mut to: serde_json::Value = fs::read_to_string(to_local_state)
        .ok()
        .and_then(|t| serde_json::from_str(&t).ok())
        .filter(serde_json::Value::is_object)
        .unwrap_or_else(|| serde_json::json!({}));
    to["os_crypt"] = key.clone();
    if let Some(dir) = to_local_state.parent() {
        fs::create_dir_all(dir)?;
    }
    fs::write(to_local_state, serde_json::to_vec(&to).map_err(bad)?)?;
    Ok(true)
}

/// Chromium holds a "lockfile" in its data folder (`EBWebView`) while its browser runs, and deletes it when the
/// browser has ended. After a restart the browser of the last run may still be closing for a few seconds, and
/// only then has it written the sign-in to disk: a profile copied before that misses it, and Gem Space asks to
/// sign in again. Waits until no browser holds `data` (at most `max`); false when one still does.
pub fn wait_released(data: &std::path::Path, max: std::time::Duration) -> bool {
    let lock = data.join("lockfile");
    let start = std::time::Instant::now();
    loop {
        if !lock.exists() || fs::OpenOptions::new().write(true).open(&lock).is_ok() {
            return true;
        }
        if start.elapsed() >= max {
            return false;
        }
        std::thread::sleep(std::time::Duration::from_millis(250));
    }
}

/// Copies an account's profile from the shared browser into a browser of its own, with the shared browser's
/// cookie key (carry_crypt_key). The profile in the shared browser stays: it is deleted only once the account's
/// own browser shows it signed in (lib.rs, acc_chats). Returns the line for the sign-in report.
pub fn copy_out(app: &AppHandle, id: &str) -> Result<String, String> {
    let (own, shared) = match (own_profile_dir(app, id), profile_dir(app, id)) {
        (Ok(o), Ok(s)) => (o, s),
        _ => return Err("no data folder".into()),
    };
    let bytes = copy_profile(&shared, &own).map_err(|e| e.to_string())?;
    // without the shared browser's key the copied cookies are unreadable: signed out
    let key = match (shared.parent(), own.parent()) {
        (Some(s), Some(o)) => carry_crypt_key(&s.join("Local State"), &o.join("Local State")),
        _ => Ok(false),
    };
    let key = match key {
        Ok(true) => "cookie key carried",
        Ok(false) => "no cookie key to carry",
        Err(_) => "cookie key not carried",
    };
    Ok(format!("{} KB copied, {key}", bytes / 1024))
}

/// Whether the account's old profile in the shared browser is still there (a move to its own browser that has
/// not shown a signed-in page yet).
pub fn has_shared_profile(app: &AppHandle, id: &str) -> bool {
    profile_dir(app, id).is_ok_and(|d| d.exists())
}

/// The data folder (`EBWebView`) of an account's own browser.
pub fn own_browser_data(app: &AppHandle, id: &str) -> tauri::Result<PathBuf> {
    Ok(account_dir(app, id)?.join("EBWebView"))
}

/// What prepare_profiles did: accounts that moved into the shared browser and those that left it (each with a
/// copy of its sign-in, checked by its page), and lines for the sign-in report.
#[derive(Default)]
pub struct Moves {
    pub into_shared: Vec<String>,
    pub out_of_shared: Vec<String>,
    pub log: Vec<(String, String)>,
}

/// At start, before any account is loaded: moves each account to where it belongs, see Account::wants_shared.
/// Its sign-in goes along as a copy of its profile, made once the browser of the last run has closed
/// (wait_released). The old folder stays until the account's page shows it is still signed in (lib.rs,
/// acc_chats). Into the shared browser: if the page asks to sign in instead (acc_page), the account goes back
/// to its own browser, where everything still is. Out of it (a proxy was set): the copy is made once more.
pub fn prepare_profiles(app: &AppHandle) -> Moves {
    let state = app.state::<crate::AppState>();
    let mut moves = Moves::default();
    let pending: Vec<Account> = state.store.lock().unwrap().accounts.iter().filter(|a| a.wants_shared() != a.shared).cloned().collect();
    if pending.is_empty() {
        return moves;
    }
    // the browsers of the last run first close and write everything to disk (at most 20 seconds in all)
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(20);
    let mut folders: Vec<PathBuf> = Vec::new();
    for a in &pending {
        let dir = if a.shared { shared_dir(app).map(|d| d.join("EBWebView")) } else { own_browser_data(app, &a.id) };
        if let Ok(d) = dir {
            if !folders.contains(&d) {
                folders.push(d);
            }
        }
    }
    for d in &folders {
        let left = deadline.saturating_duration_since(std::time::Instant::now());
        if !wait_released(d, left) {
            moves.log.push(("app".into(), format!("a browser of the last run still holds {}", d.display())));
        }
    }
    let mut store = state.store.lock().unwrap();
    let mut changed = false;
    for i in 0..store.accounts.len() {
        let a = store.accounts[i].clone();
        let want = a.wants_shared();
        if want == a.shared {
            continue;
        }
        let (Ok(own), Ok(shared)) = (own_profile_dir(app, &a.id), profile_dir(app, &a.id)) else { continue };
        if want {
            if own.exists() {
                match copy_profile(&own, &shared) {
                    Ok(bytes) => {
                        moves.log.push((a.id.clone(), format!("moved to the shared browser ({} KB copied)", bytes / 1024)));
                        moves.into_shared.push(a.id.clone());
                    }
                    Err(e) => {
                        moves.log.push((a.id.clone(), format!("could not move to the shared browser: {e}")));
                        continue;
                    }
                }
            }
            store.accounts[i].shared = true;
        } else {
            if shared.exists() {
                match copy_out(app, &a.id) {
                    Ok(line) => {
                        moves.log.push((a.id.clone(), format!("moved to its own browser ({line})")));
                        moves.out_of_shared.push(a.id.clone());
                    }
                    Err(e) => {
                        // the shared profile stays where it is; the account still opens there (without its proxy
                        // it would leave the user's own address, so lib.rs refuses to open it until it moves)
                        moves.log.push((a.id.clone(), format!("could not move to its own browser: {e}")));
                        continue;
                    }
                }
            }
            store.accounts[i].shared = false;
        }
        changed = true;
    }
    if changed {
        let _ = store.save(app);
    }
    moves
}

impl Store {
    /// The saved state. No file yet: a fresh start. A broken file: the copy of the save before it
    /// (state.json.bak). A file that cannot be read (held by another program, a disk error) after a few tries:
    /// a fresh start that saves nothing, so the accounts in the file are not lost.
    pub fn load(app: &AppHandle) -> Store {
        let Ok(path) = state_file(app) else { return Store::default() };
        let mut tries = 0;
        let text = loop {
            match fs::read_to_string(&path) {
                Ok(s) => break s,
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Store::default(),
                Err(e) if tries >= 3 => {
                    eprintln!("gemspace: cannot read {} ({e}): starting without saving", path.display());
                    return Store { load_failed: true, ..Store::default() };
                }
                Err(_) => {
                    tries += 1;
                    std::thread::sleep(std::time::Duration::from_millis(100));
                }
            }
        };
        Store::parse(&text).unwrap_or_else(|e| {
            let _ = fs::copy(&path, path.with_extension("json.broken"));
            match fs::read_to_string(path.with_extension("json.bak")).ok().and_then(|t| Store::parse(&t).ok()) {
                Some(st) => {
                    eprintln!("gemspace: {} is broken ({e}), the previous save is used", path.display());
                    st
                }
                None => {
                    eprintln!("gemspace: {} is broken ({e}), starting empty", path.display());
                    Store::default()
                }
            }
        })
    }

    /// The state file's text; one written before statuses existed gets the default ones.
    pub fn parse(s: &str) -> serde_json::Result<Store> {
        let raw: serde_json::Value = serde_json::from_str(s)?;
        let fresh = raw.get("statuses").is_none();
        let mut st: Store = serde_json::from_value(raw)?;
        if fresh {
            st.meta.statuses = default_statuses();
        }
        grow_statuses(&mut st.meta.statuses);
        st.settings.clamp();
        st.clean_groups();
        // pictures saved as https addresses before only data URLs were taken: the initials instead
        for a in &mut st.accounts {
            a.avatar = a.avatar.as_deref().and_then(Account::clean_avatar);
        }
        Ok(st)
    }

    /// Writes the state: to a new file first, on the disk before it replaces the old one, which stays as
    /// state.json.bak. Refused when the file could not be read at start, and for an empty account list over
    /// one with accounts that were not removed (pending_delete).
    pub fn save(&mut self, app: &AppHandle) -> Result<(), String> {
        if self.load_failed {
            return Err("the state file could not be read at start, it is not overwritten".into());
        }
        let path = state_file(app).map_err(|e| e.to_string())?;
        if let Some(dir) = path.parent() {
            fs::create_dir_all(dir).map_err(|e| e.to_string())?;
        }
        self.trim_sent_at(now_ms());
        if self.accounts.is_empty() {
            let old = fs::read_to_string(&path).ok().and_then(|t| Store::parse(&t).ok());
            if old.is_some_and(|o| o.accounts.iter().any(|a| !self.pending_delete.contains(&a.id))) {
                return Err("refusing to save no accounts over the saved ones".into());
            }
        }
        let tmp = path.with_extension("json.tmp");
        let data = serde_json::to_vec_pretty(self).map_err(|e| e.to_string())?;
        let write = || -> std::io::Result<()> {
            let mut f = fs::File::create(&tmp)?;
            f.write_all(&data)?;
            f.sync_all()
        };
        write().map_err(|e| e.to_string())?;
        if path.exists() {
            let _ = fs::copy(&path, path.with_extension("json.bak"));
        }
        fs::rename(&tmp, &path).map_err(|e| e.to_string())
    }

    /// Keeps only the send times of the last hour (all the hourly limit looks at).
    pub fn trim_sent_at(&mut self, now: i64) {
        self.sent_at.retain(|_, times| {
            times.retain(|t| now - t < 3_600_000);
            !times.is_empty()
        });
    }
}

fn now_ms() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
}

/// The file "Резервная копия" writes: accounts (without logins), settings and labels. The same format on
/// Windows and Android; settings are taken only from a file made on the same kind of device.
#[derive(Serialize, Deserialize, Debug)]
pub struct Backup {
    pub app: String,
    pub format: u32,
    pub platform: String,
    #[serde(default)]
    pub accounts: Vec<Account>,
    #[serde(default)]
    pub settings: serde_json::Value,
    #[serde(default)]
    pub labels: Vec<Label>,
    #[serde(default)]
    pub chat_labels: BTreeMap<String, Vec<String>>,
    /// notes, statuses and reminders (files from before them have none)
    #[serde(default, flatten)]
    pub meta: ChatMeta,
    #[serde(default)]
    pub templates: Vec<Template>,
    /// «Автоответ в нерабочее время» (files from before it have none)
    #[serde(default)]
    pub night: Option<crate::night::Config>,
    /// «Ответы ИИ» without the key
    #[serde(default)]
    pub ai: Option<crate::aireply::Config>,
    #[serde(default)]
    pub repeat: Option<crate::repeat::Config>,
    /// «Группы аккаунтов» (files from before them have none)
    #[serde(default)]
    pub groups: Groups,
    /// «Черновик», texts only (lib.rs adds and takes it: it is kept in a file of its own)
    #[serde(default)]
    pub draft: Option<crate::draft::Doc>,
}

pub const BACKUP_APP: &str = "hovi-space";

impl Store {
    /// After a change of the groups or of the accounts: no unknown account, no account in two groups.
    pub fn clean_groups(&mut self) {
        let known = self.accounts.iter().map(|a| a.id.clone()).collect();
        self.groups = std::mem::take(&mut self.groups).cleaned(&known);
    }

    /// A notification of a new message in this account may come at `minute` of the day.
    pub fn notifies(&self, account: &str, minute: u32) -> bool {
        self.settings.notifications && crate::groups::notifies_at(self.groups.of(account), minute).unwrap_or_else(|| self.settings.notifies_at(minute))
    }

    pub fn backup(&self) -> Backup {
        Backup {
            app: BACKUP_APP.into(),
            format: 1,
            platform: "windows".into(),
            // a picture belongs to the signed-in page, which a backup does not carry
            accounts: self.accounts.iter().cloned().map(|a| Account { avatar: None, phone: String::new(), gem_name: String::new(), ..a }).collect(),
            settings: serde_json::to_value(&self.settings).unwrap_or_default(),
            labels: self.labels.clone(),
            chat_labels: self.chat_labels.clone(),
            meta: self.meta.clone(),
            templates: self.templates.clone(),
            night: Some(self.night.clone()),
            ai: Some(self.ai.clone()),
            repeat: Some(self.repeat.clone()),
            groups: self.groups.clone(),
            draft: None,
        }
    }

    /// Adds the file's accounts (an account already here by the same id gets its name, colour, proxy and
    /// "не усыплять" from the file; a file without a proxy keeps the one set here), its labels and, from a
    /// Windows file, its settings. Returns (added, updated, accounts here whose proxy changed).
    pub fn restore(&mut self, b: Backup) -> Result<(usize, usize, Vec<String>), String> {
        if b.app != BACKUP_APP || b.format != 1 {
            return Err("Это не резервная копия Hivo Space".into());
        }
        let (mut added, mut updated) = (0, 0);
        let mut proxy_changed = Vec::new();
        let mut renamed: BTreeMap<String, String> = BTreeMap::new();
        for a in b.accounts.into_iter().take(200) {
            let name = clean_name(&a.name, 40);
            let name = if name.is_empty() { format!("Аккаунт {}", self.accounts.len() + 1) } else { name };
            let color = clean_color(&a.color);
            let proxy = a.proxy.filter(|p| check_net(p).is_ok());
            if let Some(mine) = self.accounts.iter_mut().find(|m| m.id == a.id) {
                mine.name = name;
                mine.color = color;
                if proxy.is_some() && mine.proxy != proxy {
                    mine.proxy = proxy;
                    proxy_changed.push(mine.id.clone());
                }
                mine.pinned = a.pinned;
                mine.personal_only = a.personal_only;
                mine.no_calls = a.no_calls;
                updated += 1;
            } else {
                // never past the limit (MAX_ACCOUNTS); the accounts already here are still updated
                if self.accounts.len() >= MAX_ACCOUNTS {
                    continue;
                }
                let id = if safe_id(&a.id) && !self.pending_delete.contains(&a.id) { a.id.clone() } else { new_id() };
                if id != a.id {
                    renamed.insert(a.id.clone(), id.clone());
                }
                let mut account = Account::new(id, name, color, proxy, a.pinned);
                // as in add_account: a new account has no data yet, so without a proxy it starts in the shared
                // browser instead of a browser of its own each (dozens of browsers until the next start)
                account.shared = account.wants_shared();
                account.personal_only = a.personal_only;
                account.no_calls = a.no_calls;
                self.accounts.push(account);
                added += 1;
            }
        }
        if b.platform == "windows" {
            if let Ok(s) = serde_json::from_value::<Settings>(b.settings) {
                // the start with Windows is this computer's own (the registry), not the file's
                self.settings = Settings { autostart: self.settings.autostart, ..s };
                self.settings.clamp();
            }
        } else if let Some(mut sort) = b.settings.get("chat_sort").and_then(|v| serde_json::from_value::<ChatSort>(v.clone()).ok()) {
            // the sorting is the same everywhere: it comes from a file of any Hivo Space
            sort.clean();
            self.settings.chat_sort = sort;
        }
        if let Some(mut night) = b.night.and_then(|n| n.clean().ok()) {
            // accounts by the ids they have here
            night.accounts = night.accounts.into_iter().map(|a| renamed.get(&a).cloned().unwrap_or(a)).collect();
            night.texts = night.texts.into_iter().map(|(a, t)| (renamed.get(&a).cloned().unwrap_or(a), t)).collect();
            self.night = night;
        }
        if let Some(mut ai) = b.ai.and_then(|a| a.clean().ok()) {
            ai.accounts = ai.accounts.into_iter().map(|a| renamed.get(&a).cloned().unwrap_or(a)).collect();
            self.ai = ai;
        }
        if let Some(rp) = b.repeat {
            let mut rp = rp.clean(&self.repeat, crate::feed::now_ms());
            rp.accounts = rp.accounts.into_iter().map(|a| renamed.get(&a).cloned().unwrap_or(a)).collect();
            self.repeat = rp;
        }
        if !b.groups.list.is_empty() {
            self.groups = b.groups.renamed(&renamed);
            self.clean_groups();
        }
        let mut labels = self.labels.clone();
        for l in b.labels {
            match labels.iter_mut().find(|x| x.id == l.id) {
                Some(x) => *x = l,
                None => labels.push(l),
            }
        }
        // a chat key gets the id its account has here
        let rekey = |key: &str| -> Option<String> {
            let (acc, chat) = key.split_once('|')?;
            Some(match renamed.get(acc) {
                Some(new) => format!("{new}|{chat}"),
                None => key.to_string(),
            })
        };
        let mut chat_labels = self.chat_labels.clone();
        for (key, ids) in b.chat_labels {
            let Some(key) = rekey(&key) else { continue };
            let slot = chat_labels.entry(key).or_default();
            for i in ids {
                if !slot.contains(&i) {
                    slot.push(i);
                }
            }
        }
        let (labels, chat_labels) = clean_labels(labels, chat_labels);
        self.labels = labels;
        self.chat_labels = chat_labels;
        self.meta.merge(b.meta, rekey);
        self.templates = merge_templates(&self.templates, b.templates);
        Ok((added, updated, proxy_changed))
    }
}

/// Deletes the data folders of removed accounts; a folder still in use stays on the list for the next start.
/// Deletes what is left of removed accounts and of moves between the browsers. A folder still held by a
/// running browser stays on its list for the next try (the next start at the latest).
pub fn purge_deleted(app: &AppHandle) {
    let state = app.state::<crate::AppState>();
    let (pending, legacy, profiles) = {
        let s = state.store.lock().unwrap();
        (s.pending_delete.clone(), s.legacy_cleanup.clone(), s.profile_cleanup.clone())
    };
    if pending.is_empty() && legacy.is_empty() && profiles.is_empty() {
        return;
    }
    let valid = |id: &str| !id.is_empty() && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-');
    let gone = |dir: tauri::Result<PathBuf>| match dir {
        Ok(d) => !d.exists() || fs::remove_dir_all(&d).is_ok(),
        Err(_) => true,
    };
    // what was deleted now leaves its list; entries added meanwhile stay
    // a profile in the shared browser under either of its names (profile_dirs)
    let gone_profile = |id: &str| match profile_dirs(app, id) {
        Ok([a, b]) => gone(Ok(a)) & gone(Ok(b)),
        Err(_) => true,
    };
    let done_pending: Vec<String> =
        pending.into_iter().filter(|id| !valid(id) || gone(account_dir(app, id)) & gone_profile(id)).collect();
    let done_legacy: Vec<String> = legacy.into_iter().filter(|id| !valid(id) || gone(account_dir(app, id))).collect();
    let done_profiles: Vec<String> = profiles.into_iter().filter(|id| !valid(id) || gone_profile(id)).collect();
    let mut store = state.store.lock().unwrap();
    store.pending_delete.retain(|id| !done_pending.contains(id));
    store.legacy_cleanup.retain(|id| !done_legacy.contains(id));
    store.profile_cleanup.retain(|id| !done_profiles.contains(id));
    let _ = store.save(app);
}

static COUNTER: AtomicU32 = AtomicU32::new(0);

pub fn new_id() -> String {
    let ms = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0);
    format!("{}-{}", radix36(ms), COUNTER.fetch_add(1, Ordering::Relaxed))
}

fn radix36(mut n: u128) -> String {
    const D: &[u8] = b"0123456789abcdefghijklmnopqrstuvwxyz";
    if n == 0 {
        return "0".into();
    }
    let mut out = Vec::new();
    while n > 0 {
        out.push(D[(n % 36) as usize]);
        n /= 36;
    }
    out.reverse();
    String::from_utf8(out).unwrap()
}

/// Accepts "socks5://host:port", "http://host:port" or a bare "host:port" (taken as HTTP), each also with
/// "login:password@" before the host (relay.rs handles those).
/// A WireGuard config (wg-quick `.conf` text) in the account's proxy field: the account goes online through its
/// own tunnel (net.rs, wg.rs) instead of a proxy.
pub fn is_wg(s: &str) -> bool {
    s.to_ascii_lowercase().contains("[interface]")
}

/// A proxy address or a WireGuard config the account can use.
pub fn check_net(s: &str) -> Result<(), String> {
    if is_wg(s) {
        crate::wg::parse(s).map(|_| ())
    } else {
        parse_proxy(s).map(|_| ())
    }
}

pub fn parse_proxy(s: &str) -> Result<Url, String> {
    let s = s.trim();
    let (scheme, rest) = s.split_once("://").unwrap_or(("http", s));
    let scheme = if scheme.eq_ignore_ascii_case("socks5h") { "socks5" } else { scheme };
    // the "host:port:login:password" form that proxy shops give out
    let parts: Vec<&str> = rest.split(':').collect();
    let full = if !rest.contains('@') && parts.len() == 4 && parts[1].parse::<u16>().is_ok() {
        format!("{scheme}://{}:{}@{}:{}", parts[2], parts[3], parts[0], parts[1])
    } else {
        format!("{scheme}://{rest}")
    };
    // the input is not repeated in the message: it may hold a password
    let url = Url::parse(&full).map_err(|_| "Не понял адрес прокси. Пример: socks5://логин:пароль@1.2.3.4:1080".to_string())?;
    if !matches!(url.scheme(), "http" | "socks5") {
        return Err("Прокси должен быть http:// или socks5://".into());
    }
    // port() is None for http://host:80 as well (the scheme's default), which is still a port given
    let host_port = full.split_once("://").map_or("", |(_, r)| r).rsplit('@').next().unwrap_or_default();
    let port_80 = host_port.split(['/', '?', '#']).next().is_some_and(|hp| hp.ends_with(":80"));
    if url.host_str().is_none() || (url.port().is_none() && !port_80) {
        return Err("Укажите прокси как хост:порт, например socks5://1.2.3.4:1080".into());
    }
    Ok(url)
}

#[cfg(test)]
mod tests {
    #[test]
    fn wireguard_config_in_the_proxy_field() {
        assert!(is_wg("[Interface]\nPrivateKey = x"));
        assert!(!is_wg("socks5://h:1080"));
        assert!(check_net("socks5://h:1080").is_ok());
        assert!(check_net("[Interface]\nAddress = 10.0.0.2/32").is_err(), "an incomplete config is refused");
    }
    #[test]
    fn quiet_hours_keep_notifications_back() {
        let mut s = Settings { quiet: true, quiet_from: "x".into(), ..Settings::default() };
        s.clamp();
        assert_eq!([0, 7 * 60 + 59, 8 * 60, 12 * 60, 22 * 60].map(|m| s.notifies_at(m)), [false, false, true, true, false]);
        s.quiet = false;
        assert!(s.notifies_at(0));
        s.notifications = false;
        assert!(!s.notifies_at(12 * 60));
    }

    #[test]
    fn chat_sort_keeps_known_rules_once() {
        let mut c = ChatSort {
            enabled: true,
            rules: vec![
                SortRule { id: "done".into(), on: false },
                SortRule { id: "evil".into(), on: true },
                SortRule { id: "done".into(), on: true },
                SortRule { id: "unread".into(), on: true },
            ],
        };
        c.clean();
        let ids: Vec<&str> = c.rules.iter().map(|r| r.id.as_str()).collect();
        assert_eq!(ids, ["done", "unread", "status", "labels"]);
        assert!(!c.rules[0].on);
        let old: Settings = serde_json::from_str("{}").unwrap();
        assert!(!old.chat_sort.enabled);
        assert_eq!(old.chat_sort.rules.len(), 4);
    }

    use super::*;

    #[test]
    fn proxies() {
        assert_eq!(parse_proxy("1.2.3.4:8080").unwrap().as_str(), "http://1.2.3.4:8080/");
        assert!(parse_proxy("socks5://h:1080").is_ok());
        assert!(parse_proxy("ftp://h:1").is_err());
        assert!(parse_proxy("socks5://u:p@h:1080").is_ok());
        assert_eq!(parse_proxy("u:p%40s@1.2.3.4:8080").unwrap().password(), Some("p%40s"));
        let shop = parse_proxy("socks5://1.2.3.4:1080:login:pw").unwrap();
        assert_eq!((shop.username(), shop.password(), shop.port()), ("login", Some("pw"), Some(1080)));
        assert_eq!(parse_proxy("1.2.3.4:8080:login:pw").unwrap().scheme(), "http");
        assert!(!parse_proxy("socks5://u:secret@").unwrap_err().contains("secret"));
        assert!(parse_proxy("host").is_err());
        assert_eq!(parse_proxy("http://1.2.3.4:80").unwrap().port_or_known_default(), Some(80));
        assert!(parse_proxy("socks5://1.2.3.4").is_err());
        assert!(parse_proxy("http://1.2.3.4").is_err());
    }

    fn acc(id: &str, name: &str) -> Account {
        Account::new(id.into(), name.into(), "#26a69a".into(), None, false)
    }

    #[test]
    fn backup_round_trip() {
        let mut a = Store { accounts: vec![acc("k1-0", "Продажи"), acc("k2-1", "Поддержка")], ..Default::default() };
        a.settings.max_awake = 5;
        a.labels = vec![Label { id: "l1".into(), name: "Клиенты".into(), color: "#ff4d4d".into() }];
        a.chat_labels.insert("k1-0|Ирина".into(), vec!["l1".into()]);
        let file = serde_json::to_string(&a.backup()).unwrap();

        let mut b = Store { accounts: vec![acc("k2-1", "Старое имя")], ..Default::default() };
        let (added, updated, proxies) = b.restore(serde_json::from_str(&file).unwrap()).unwrap();
        assert_eq!((added, updated, proxies.len()), (1, 1, 0));
        assert_eq!(b.accounts.iter().map(|x| x.name.as_str()).collect::<Vec<_>>(), ["Поддержка", "Продажи"]);
        assert_eq!(b.settings.max_awake, 5);
        assert_eq!(b.labels.len(), 1);
        assert_eq!(b.chat_labels.get("k1-0|Ирина"), Some(&vec!["l1".to_string()]));
        // the added account has no proxy: it starts in the shared browser
        assert!(b.accounts.iter().find(|x| x.id == "k1-0").unwrap().shared);
    }

    #[test]
    fn old_state_files_get_statuses() {
        let old = Store::parse(r##"{"accounts":[{"id":"k1-0","name":"Продажи","color":"#26a69a"}],"labels":[]}"##).unwrap();
        assert_eq!(old.meta.statuses.len(), 5);
        assert!(old.templates.is_empty());
        let mut s = Store::default();
        s.meta.statuses.clear(); // the user deleted them all: they stay deleted
        s.meta.notes.insert("k1-0|Ирина".into(), "VIP".into());
        s.templates.push(Template { id: "t1".into(), title: "Привет".into(), text: "Здравствуйте!".into() });
        let back = Store::parse(&serde_json::to_string(&s).unwrap()).unwrap();
        assert!(back.meta.statuses.is_empty());
        assert_eq!(back.meta.notes.get("k1-0|Ирина").map(String::as_str), Some("VIP"));
        assert_eq!(back.templates.len(), 1);
    }

    #[test]
    fn backup_carries_notes_statuses_and_templates() {
        let mut a = Store { accounts: vec![acc("k1-0", "Продажи")], ..Default::default() };
        a.meta.notes.insert("k1-0|Ирина".into(), "перезвонить".into());
        a.meta.chat_status.insert("k1-0|Ирина".into(), "s-wait".into());
        a.meta.reminders.insert("k1-0|Ирина".into(), 1_800_000_000_000);
        a.templates.push(Template { id: "t1".into(), title: "Привет".into(), text: "Здравствуйте, {имя}!".into() });
        let file = serde_json::to_string(&a.backup()).unwrap();
        let mut b = Store::default();
        b.restore(serde_json::from_str(&file).unwrap()).unwrap();
        assert_eq!(b.meta.notes.get("k1-0|Ирина").map(String::as_str), Some("перезвонить"));
        assert_eq!(b.meta.chat_status.get("k1-0|Ирина").map(String::as_str), Some("s-wait"));
        assert_eq!(b.meta.reminders.get("k1-0|Ирина"), Some(&1_800_000_000_000));
        assert_eq!(b.templates.len(), 1);
        // a file from before these existed still restores
        let old: Backup = serde_json::from_str(r#"{"app":"hovi-space","format":1,"platform":"windows","accounts":[]}"#).unwrap();
        assert!(b.restore(old).is_ok());
        assert_eq!(b.meta.statuses.len(), 5);
    }

    #[test]
    fn backup_rejects_and_cleans() {
        let mut s = Store::default();
        let bad: Backup = serde_json::from_str(r#"{"app":"other","format":1,"platform":"windows"}"#).unwrap();
        assert!(s.restore(bad).is_err());
        let odd: Backup = serde_json::from_str(r##"{"app":"hovi-space","format":1,"platform":"android",
            "settings":{"max_awake":2,"chat_sort":{"enabled":true,"rules":[{"id":"done","on":false}]}},
            "accounts":[{"id":"../x","name":"  ","color":"red","proxy":"ftp://h:1","pinned":true}],
            "labels":[{"id":"l1","name":"Оплата","color":"#00ff00"},{"id":"bad id","name":"x","color":"#000000"}],
            "chat_labels":{"../x|Чат":["l1","nope"],"nobar":["l1"]}}"##).unwrap();
        assert_eq!(s.restore(odd).unwrap(), (1, 0, vec![]));
        let a = &s.accounts[0];
        assert!(safe_id(&a.id) && a.id != "../x");
        assert_eq!((a.color.as_str(), a.proxy.is_none(), a.pinned), ("#3aa0ff", true, true));
        assert_eq!(s.settings.max_awake, Settings::default().max_awake); // an Android file keeps these settings
        assert!(s.settings.chat_sort.enabled && s.settings.chat_sort.rules.len() == 4 && !s.settings.chat_sort.rules[0].on); // the sorting is common
        assert_eq!(s.labels.len(), 1);
        assert_eq!(s.chat_labels.get(&format!("{}|Чат", a.id)), Some(&vec!["l1".to_string()]));
        assert_eq!(s.chat_labels.len(), 1);
    }

    #[test]
    fn a_restore_never_takes_a_proxy_away() {
        let mut here = Store { accounts: vec![acc("k1-0", "Продажи"), acc("k2-1", "Поддержка")], ..Default::default() };
        here.accounts[0].proxy = Some("socks5://1.2.3.4:1080".into());
        here.accounts[1].proxy = Some("socks5://1.2.3.4:1080".into());
        let file: Backup = serde_json::from_str(
            r##"{"app":"hovi-space","format":1,"platform":"windows","accounts":[
                {"id":"k1-0","name":"Продажи","color":"#26a69a"},
                {"id":"k2-1","name":"Поддержка","color":"#26a69a","proxy":"socks5://5.6.7.8:1080"}]}"##,
        )
        .unwrap();
        let (_, updated, changed) = here.restore(file).unwrap();
        assert_eq!((updated, changed), (2, vec!["k2-1".to_string()]));
        assert_eq!(here.accounts[0].proxy.as_deref(), Some("socks5://1.2.3.4:1080"));
        assert_eq!(here.accounts[1].proxy.as_deref(), Some("socks5://5.6.7.8:1080"));
    }

    #[test]
    fn only_the_last_hour_of_sends_is_kept() {
        let h = 3_600_000;
        let mut s = Store::default();
        s.sent_at.insert("a".into(), vec![10 * h, 11 * h - 5, 11 * h]);
        s.sent_at.insert("b".into(), vec![9 * h]);
        s.trim_sent_at(11 * h + 1);
        assert_eq!(s.sent_at.get("a"), Some(&vec![11 * h - 5, 11 * h]));
        assert!(!s.sent_at.contains_key("b"));
        // they come back after a restart, a state file from before them still loads
        let back = Store::parse(&serde_json::to_string(&s).unwrap()).unwrap();
        assert_eq!(back.sent_at, s.sent_at);
        assert!(Store::parse(r#"{"accounts":[]}"#).unwrap().sent_at.is_empty());
        assert!(!back.load_failed);
    }

    #[test]
    fn names_colours_and_settings_are_kept_sane() {
        assert_eq!(clean_name("  Продажи  ", 40), "Продажи");
        assert_eq!(clean_name(&"я".repeat(50), 40).chars().count(), 40);
        assert_eq!(clean_color("#FF4D4D"), "#ff4d4d");
        assert_eq!(clean_color("red;background:url(x)"), "#3aa0ff");
        let mut s = Settings { max_awake: 0, ui_scale: 500, bc_pause_min: 1, bc_pause_max: 5, bc_limit: 0, ..Settings::default() };
        s.clamp();
        assert_eq!((s.max_awake, s.ui_scale, s.bc_pause_min, s.bc_pause_max, s.bc_limit), (1, 150, 20, 20, 1));
        assert_eq!(s.rail_view, "classic");
        let mut v = Settings { rail_view: "zzz".into(), ..Settings::default() };
        v.clamp();
        assert_eq!(v.rail_view, "classic");
        let mut g = Settings { rail_view: "grid".into(), ..Settings::default() };
        g.clamp();
        assert_eq!(g.rail_view, "grid");
        // settings saved by an older version (no rail_view) still load
        let old: Settings = serde_json::from_str(r#"{"ui_scale":110}"#).unwrap();
        assert_eq!((old.ui_scale, old.rail_view.as_str(), old.show_feed), (110, "classic", true));
        assert!(!old.find_on_rail);
        assert!(old.tools_on_rail, "«Рассылка» and «Автоответы» stay on the rail for settings saved before the switch");
        assert!(old.rail_inbox && old.rail_feed && old.rail_bcast && old.rail_autoreply);
        let mut was: Settings = serde_json::from_str(r#"{"show_feed":false,"tools_on_rail":false}"#).unwrap();
        was.clamp();
        assert_eq!((was.rail_inbox, was.rail_feed, was.rail_bcast, was.rail_autoreply), (false, false, false, false));
        assert!(was.show_feed && was.tools_on_rail, "the old switches are moved once, not kept");
        let mut feed: Settings = serde_json::from_str(r#"{"tools_on_rail":false}"#).unwrap();
        feed.clamp();
        assert_eq!((feed.rail_inbox, feed.rail_feed, feed.rail_bcast, feed.rail_autoreply), (true, true, false, false));
        let was: Settings = serde_json::from_str(r#"{"show_find":true}"#).unwrap();
        assert!(!was.find_on_rail, "the old search button setting does not bring the button back");
        assert_eq!(old.grid_width, 76);
        let mut w = Settings { grid_width: 9000, ..Settings::default() };
        w.clamp();
        assert_eq!(w.grid_width, 240);
        s.bc_limit = 1000;
        s.clamp();
        assert_eq!(s.bc_limit, BC_LIMIT_MAX);
    }

    #[test]
    fn hourly_limit() {
        let h = 3_600_000;
        assert_eq!(hour_wait(&[], 10 * h, 30), 0);
        let times: Vec<i64> = (0..30).map(|i| 10 * h + i * 1000).collect();
        // the 31st message waits until the first one is an hour old
        assert_eq!(hour_wait(&times, 10 * h + 60_000, 30), h - 60_000);
        assert_eq!(hour_wait(&times[1..], 10 * h + 60_000, 30), 0);
        assert_eq!(hour_wait(&times, 11 * h + 1, 30), 0);
    }

    #[test]
    fn ids_are_folder_safe() {
        let a = new_id();
        let b = new_id();
        assert_ne!(a, b);
        assert!(a.chars().all(|c| c.is_ascii_alphanumeric() || c == '-'));
    }

    #[test]
    fn the_cookie_key_moves_with_the_profile() {
        let dir = std::env::temp_dir().join(format!("hovi-key-{}", new_id()));
        let (from, to) = (dir.join("shared").join("Local State"), dir.join("own").join("Local State"));
        // no key yet: nothing written
        assert!(!carry_crypt_key(&from, &to).unwrap());
        fs::create_dir_all(from.parent().unwrap()).unwrap();
        fs::write(&from, r#"{"os_crypt":{"encrypted_key":"RFBBUEkx","audit_enabled":true},"other":1}"#).unwrap();
        // a fresh browser: Local State with only the key
        assert!(carry_crypt_key(&from, &to).unwrap());
        let got: serde_json::Value = serde_json::from_str(&fs::read_to_string(&to).unwrap()).unwrap();
        assert_eq!(got["os_crypt"]["encrypted_key"], "RFBBUEkx");
        assert!(got.get("other").is_none());
        // an existing browser keeps its other settings, the key is replaced
        fs::write(&to, r#"{"os_crypt":{"encrypted_key":"old"},"browser":{"x":2}}"#).unwrap();
        assert!(carry_crypt_key(&from, &to).unwrap());
        let got: serde_json::Value = serde_json::from_str(&fs::read_to_string(&to).unwrap()).unwrap();
        assert_eq!((got["os_crypt"]["encrypted_key"].as_str(), got["browser"]["x"].as_i64()), (Some("RFBBUEkx"), Some(2)));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn own_name_and_number_are_taken_only_as_such() {
        let mut a = acc("k1-0", "Работа");
        assert!(a.set_own(" Нина К. ", "79990001001"));
        assert_eq!((a.name.as_str(), a.gem_name.as_str(), a.phone.as_str()), ("Работа", "Нина К.", "79990001001"));
        assert!(!a.set_own("Нина К.", "79990001001"));
        for bad in ["", "7999", "+79990001001", "7999000100<b>", "1234567890123456"] {
            assert!(!a.set_own("", bad), "{bad}");
        }
        assert!(!a.set_own("а\nб", "") && !a.set_own(&"я".repeat(65), ""));
        assert_eq!(a.phone, "79990001001");
    }

    #[test]
    fn only_pictures_pass_as_an_avatar() {
        assert_eq!(Account::clean_avatar("data:image/jpeg;base64,/9j/4AAQ+=="), Some("data:image/jpeg;base64,/9j/4AAQ+==".into()));
        assert_eq!(Account::clean_avatar("https://cdn.gemspace.com/a/b.webp?x=1"), None);
        assert_eq!(Account::clean_avatar(""), None);
        assert_eq!(Account::clean_avatar("http://cdn.gemspace.com/a.png"), None);
        assert_eq!(Account::clean_avatar("javascript:alert(1)"), None);
        assert_eq!(Account::clean_avatar("data:text/html;base64,PGI+"), None);
        assert_eq!(Account::clean_avatar("data:image/jpeg;base64,abc\"><script>"), None);
        assert_eq!(Account::clean_avatar(&format!("data:image/jpeg;base64,{}", "A".repeat(70_000))), None);
        // an https picture saved by an older version is dropped when the file is read
        let st = Store::parse(r##"{"accounts":[{"id":"k1-0","name":"А","color":"#26a69a","avatar":"https://cdn.gemspace.com/a.jpg"},
            {"id":"k1-1","name":"Б","color":"#26a69a","avatar":"data:image/png;base64,iVBO"}]}"##).unwrap();
        assert_eq!(st.accounts[0].avatar, None);
        assert_eq!(st.accounts[1].avatar.as_deref(), Some("data:image/png;base64,iVBO"));
    }

    #[test]
    fn accounts_without_a_proxy_share_the_browser() {
        let mut a = acc("k1-0", "Продажи");
        assert!(a.wants_shared());
        a.proxy = Some("socks5://h:1080".into());
        assert!(!a.wants_shared());
        a.proxy = Some("  ".into());
        assert!(a.wants_shared());
        a.own_browser = true;
        assert!(!a.wants_shared());
    }

    #[test]
    fn the_shared_profile_folder_is_named_as_webview2_names_it() {
        assert_eq!(profile_folder("mx5yrhwe-7"), "WV2Profile_acc-mx5yrhwe-7");
    }

    #[test]
    fn a_closed_browser_releases_its_folder() {
        let root = std::env::temp_dir().join(format!("hovi-lock-{}", new_id()));
        fs::create_dir_all(&root).unwrap();
        // no browser ran there, or it ended and its lockfile went with it
        assert!(wait_released(&root, std::time::Duration::ZERO));
        // a lockfile nobody holds (left behind by a crash) does not keep the move waiting
        fs::write(root.join("lockfile"), b"").unwrap();
        assert!(wait_released(&root, std::time::Duration::ZERO));
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn a_moved_profile_leaves_its_caches_behind_but_keeps_the_offline_page() {
        let root = std::env::temp_dir().join(format!("hovi-copy-{}", new_id()));
        let from = root.join("from");
        fs::create_dir_all(from.join("Local Storage").join("leveldb")).unwrap();
        fs::create_dir_all(from.join("Cache").join("Cache_Data")).unwrap();
        fs::create_dir_all(from.join("Service Worker").join("CacheStorage")).unwrap();
        fs::write(from.join("Service Worker").join("CacheStorage").join("index"), b"page").unwrap();
        fs::write(from.join("Local Storage").join("leveldb").join("000003.log"), b"signed in").unwrap();
        fs::write(from.join("Cookies"), b"c").unwrap();
        fs::write(from.join("Cache").join("Cache_Data").join("data_0"), vec![0u8; 1000]).unwrap();
        let to = root.join("to");
        fs::create_dir_all(&to).unwrap();
        fs::write(to.join("stale"), b"x").unwrap();
        let bytes = copy_profile(&from, &to).unwrap();
        assert_eq!(bytes, 14);
        assert_eq!(fs::read(to.join("Local Storage").join("leveldb").join("000003.log")).unwrap(), b"signed in");
        assert!(to.join("Cookies").exists() && to.join("Service Worker").exists());
        assert_eq!(fs::read(to.join("Service Worker").join("CacheStorage").join("index")).unwrap(), b"page");
        assert!(!to.join("Cache").exists() && !to.join("stale").exists());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn patrol_plan_auto_follows_the_sleeping_accounts() {
        let s = Settings::default();
        assert_eq!(s.patrol_plan(5, None), PatrolPlan { slots: 1, visit_secs: 30, again_secs: 240 });
        assert_eq!(s.patrol_plan(30, Some(50)).slots, 2); // 38 accounts, 8 loaded
        assert_eq!(s.patrol_plan(40, None).slots, 3);
        assert_eq!(s.patrol_plan(200, None).slots, 4);
        assert_eq!(s.patrol_plan(30, Some(PATROL_BUSY)).slots, 1); // busy memory: one less
        assert_eq!(s.patrol_plan(5, Some(90)).slots, 1);
    }

    #[test]
    fn patrol_plan_custom_and_clamped() {
        let mut s = Settings { patrol_pace: "custom".into(), patrol_every: 0, patrol_slots: 99, patrol_visit: 5, ..Settings::default() };
        assert_eq!(s.patrol_plan(30, Some(90)), PatrolPlan { slots: 8, visit_secs: 10, again_secs: 60 });
        s.patrol_pace = "weird".into();
        s.clamp();
        assert_eq!((s.patrol_pace.as_str(), s.patrol_every, s.patrol_slots, s.patrol_visit), ("auto", 1, 8, 10));
    }
}
