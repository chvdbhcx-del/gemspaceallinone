//! Автоответ в нерабочее время, as in Hivo Max and Hivo WA: from «с» till «до» (19:00–09:00 by
//! default, Kyiv time), when a person writes to an account in a personal chat and the manager is not
//! at Hivo Space, a ready text the user wrote goes to that chat once per night. No AI and no key.
//!
//! Hivo Space never reads the pages: a message is seen by the notification the Gem Space page shows
//! (inject.js → acc_notify, which also says whether the chat is personal), and the text goes out the
//! way a broadcast message does (Gem Space's own messaging service in the background, lib.rs).
//!
//! «Менеджер не в сети» = Hivo Space has not been the window in front with someone at the keyboard or
//! the mouse for `away_min` minutes. `away_min` = 0: answer in these hours always.
//!
//! It works only while Hivo Space runs on the computer, there is no server.

use std::collections::{BTreeMap, BTreeSet};

use serde::{Deserialize, Serialize};

pub const DEFAULT_TEXT: &str =
    "Здравствуйте! Спасибо за сообщение. Сейчас нерабочее время — менеджер ответит вам после {до}.";
/// The same round the clock («с» = «до»): no time in it.
pub const DAY_TEXT: &str = "Здравствуйте! Спасибо за сообщение. Менеджер скоро ответит вам.";
/// The choices of «менеджер не в сети», minutes (0 = always in these hours).
pub const AWAY: [u32; 6] = [0, 5, 10, 15, 30, 60];
pub const TEXT_MAX: usize = 1000;
/// Someone touched the keyboard or the mouse this recently: the person is at the computer.
#[cfg(windows)]
pub const INPUT_MS: u32 = 60_000;

#[derive(Clone, Copy, Serialize, Deserialize, Debug, PartialEq, Eq, Default)]
#[serde(rename_all = "lowercase")]
pub enum Zone {
    /// Europe/Kyiv: UTC+2, summer UTC+3 (EU rules).
    #[default]
    Kyiv,
    /// Europe/Moscow: UTC+3 all year.
    Moscow,
}

impl Zone {
    /// Minutes east of UTC at `utc` (unix seconds).
    pub fn offset_min(self, utc: u64) -> i64 {
        match self {
            Zone::Moscow => 180,
            Zone::Kyiv if eu_summer(utc) => 180,
            Zone::Kyiv => 120,
        }
    }
}

/// Days since 1970-01-01 of a date (proleptic Gregorian; H. Hinnant's algorithm).
fn days_from_civil(y: i64, m: u32, d: u32) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let mp = (m as i64 + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d as i64 - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

fn year_of_days(z: i64) -> i64 {
    let z = z + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    yoe + era * 400 + i64::from(m <= 2)
}

/// The last Sunday of month `m` (3 or 10), in days since 1970.
fn last_sunday(y: i64, m: u32) -> i64 {
    let last = days_from_civil(y, m + 1, 1) - 1;
    last - (last + 4).rem_euclid(7)
}

/// EU summer time: from the last Sunday of March 01:00 UTC to the last Sunday of October 01:00 UTC.
pub fn eu_summer(utc: u64) -> bool {
    let t = utc as i64;
    let y = year_of_days(t.div_euclid(86_400));
    let start = last_sunday(y, 3) * 86_400 + 3600;
    let end = last_sunday(y, 10) * 86_400 + 3600;
    (start..end).contains(&t)
}

/// Minutes since 1970 on the zone's clock.
pub fn local_min(zone: Zone, utc: u64) -> i64 {
    (utc as i64).div_euclid(60) + zone.offset_min(utc)
}

/// Inside the window from `from` till `to` (minutes since midnight; `from` = `to` = all day):
/// Some(the day number on which this night began), the key of «once per night».
pub fn window_key(from: u32, to: u32, local: i64) -> Option<i64> {
    let m = local.rem_euclid(1440) as u32;
    let inside = match from.cmp(&to) {
        std::cmp::Ordering::Equal => true,
        std::cmp::Ordering::Less => m >= from && m < to,
        std::cmp::Ordering::Greater => m >= from || m < to,
    };
    inside.then(|| (local - from as i64).div_euclid(1440))
}

fn hm(m: u32) -> String {
    format!("{:02}:{:02}", m / 60, m % 60)
}

fn cut(s: &str, max: usize) -> String {
    s.trim().chars().take(max).collect()
}

#[derive(Clone, Serialize, Deserialize, Debug, PartialEq)]
#[serde(default)]
pub struct Config {
    pub enabled: bool,
    /// «19:00»
    pub from: String,
    /// «09:00»
    pub to: String,
    pub zone: Zone,
    /// The manager counts as away after this many minutes (0 = always in these hours).
    pub away_min: u32,
    pub text: String,
    /// Accounts it answers in.
    pub accounts: BTreeSet<String>,
    /// Account → its own text instead of `text`.
    pub texts: BTreeMap<String, String>,
}

impl Default for Config {
    fn default() -> Self {
        Self {
            enabled: false,
            from: "19:00".into(),
            to: "09:00".into(),
            zone: Zone::Kyiv,
            away_min: 10,
            text: DEFAULT_TEXT.into(),
            accounts: BTreeSet::new(),
            texts: BTreeMap::new(),
        }
    }
}

impl Config {
    /// Checks and trims what the settings page sent.
    pub fn clean(mut self) -> Result<Self, String> {
        let from = parse_hm(&self.from).ok_or("Время «с» — в виде 19:00")?;
        let to = parse_hm(&self.to).ok_or("Время «до» — в виде 09:00")?;
        self.from = hm(from);
        self.to = hm(to);
        self.text = cut(&self.text, TEXT_MAX);
        if self.text.is_empty() {
            self.text = if from == to { DAY_TEXT } else { DEFAULT_TEXT }.into();
        }
        if !AWAY.contains(&self.away_min) {
            self.away_min = 10;
        }
        self.texts = self
            .texts
            .into_iter()
            .map(|(k, v)| (k, cut(&v, TEXT_MAX)))
            .filter(|(_, v)| !v.is_empty())
            .collect();
        Ok(self)
    }

    fn minutes(&self) -> (u32, u32) {
        (
            parse_hm(&self.from).unwrap_or(19 * 60),
            parse_hm(&self.to).unwrap_or(9 * 60),
        )
    }

    /// Some(the night's key) if `utc` falls in the window.
    pub fn key_at(&self, utc: u64) -> Option<i64> {
        let (from, to) = self.minutes();
        window_key(from, to, local_min(self.zone, utc))
    }

    /// The text for this account, {с} and {до} filled in.
    pub fn text_for(&self, account: &str) -> String {
        self.texts
            .get(account)
            .unwrap_or(&self.text)
            .replace("{с}", &self.from)
            .replace("{до}", &self.to)
    }
}

/// «19:00» → minutes since midnight.
pub fn parse_hm(t: &str) -> Option<u32> {
    let (h, m) = t.trim().split_once(':')?;
    let (h, m): (u32, u32) = (h.parse().ok()?, m.parse().ok()?);
    (h < 24 && m < 60).then_some(h * 60 + m)
}

/// The chats answered: "<account>|<chat>" → the night's key. Only this and the last night are kept.
pub type Answered = BTreeMap<String, i64>;

/// Whether the ready text goes to this chat now; Some(the night's key) to remember it by.
/// `kind` is what the page said of the chat ("p2p" = personal); `away` = the manager is not there.
pub fn decide(
    c: &Config,
    account: &str,
    chat: &str,
    kind: &str,
    away: bool,
    utc: u64,
    done: &Answered,
) -> Option<i64> {
    if !c.enabled
        || chat.trim().is_empty()
        || kind != "p2p"
        || !c.accounts.contains(account)
        || !away
    {
        return None;
    }
    let night = c.key_at(utc)?;
    (done.get(&chat_key(account, chat)) != Some(&night)).then_some(night)
}

pub fn chat_key(account: &str, chat: &str) -> String {
    format!("{account}|{chat}")
}

/// Notes the chat as answered this night and forgets the nights before the last one.
pub fn remember(done: &mut Answered, account: &str, chat: &str, night: i64) {
    done.retain(|_, n| *n >= night - 1);
    done.insert(chat_key(account, chat), night);
}

/// The window `hwnd` is in front and not minimised (its pages have windows of their own inside it).
#[cfg(windows)]
pub fn in_front(hwnd: isize) -> bool {
    #[link(name = "user32")]
    extern "system" {
        fn GetForegroundWindow() -> isize;
        fn GetAncestor(h: isize, flags: u32) -> isize;
        fn IsIconic(h: isize) -> i32;
    }
    const GA_ROOT: u32 = 2;
    // SAFETY: plain Win32 calls; a stale handle only makes them fail.
    unsafe {
        if hwnd == 0 || IsIconic(hwnd) != 0 {
            return false;
        }
        let fg = GetForegroundWindow();
        fg != 0 && GetAncestor(fg, GA_ROOT) == hwnd
    }
}

/// Someone works in Hivo Space right now: its window is in front, not minimised, and the keyboard or
/// the mouse was used in the last minute. `hwnd` = the main window's handle.
#[cfg(windows)]
pub fn present_now(hwnd: isize) -> bool {
    #[repr(C)]
    struct LastInput {
        size: u32,
        time: u32,
    }
    #[link(name = "user32")]
    extern "system" {
        fn GetLastInputInfo(p: *mut LastInput) -> i32;
    }
    #[link(name = "kernel32")]
    extern "system" {
        fn GetTickCount() -> u32;
    }
    if !in_front(hwnd) {
        return false;
    }
    // SAFETY: plain Win32 calls with a valid out pointer.
    unsafe {
        let mut li = LastInput { size: 8, time: 0 };
        if GetLastInputInfo(&mut li) == 0 {
            return true;
        }
        GetTickCount().wrapping_sub(li.time) < INPUT_MS
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn utc(y: i64, mo: u32, d: u32, h: u64, mi: u64) -> u64 {
        days_from_civil(y, mo, d) as u64 * 86_400 + h * 3600 + mi * 60
    }

    #[test]
    fn kyiv_time_follows_summer_time() {
        assert_eq!(days_from_civil(1970, 1, 1), 0);
        assert_eq!(year_of_days(days_from_civil(2026, 12, 31)), 2026);
        assert_eq!(year_of_days(days_from_civil(2027, 1, 1)), 2027);
        // 2026: summer time from 29 March 01:00 UTC to 25 October 01:00 UTC
        assert!(!eu_summer(utc(2026, 3, 29, 0, 59)));
        assert!(eu_summer(utc(2026, 3, 29, 1, 0)));
        assert!(eu_summer(utc(2026, 10, 25, 0, 59)));
        assert!(!eu_summer(utc(2026, 10, 25, 1, 0)));
        assert_eq!(Zone::Kyiv.offset_min(utc(2026, 12, 17, 12, 0)), 120);
        assert_eq!(Zone::Kyiv.offset_min(utc(2026, 7, 1, 12, 0)), 180);
        assert_eq!(Zone::Moscow.offset_min(utc(2026, 12, 17, 12, 0)), 180);
        // 17:00 UTC in December = 19:00 in Kyiv
        assert_eq!(
            local_min(Zone::Kyiv, utc(2026, 12, 17, 17, 0)).rem_euclid(1440),
            19 * 60
        );
    }

    #[test]
    fn the_window_and_its_night() {
        let c = Config::default(); // 19:00–09:00 Kyiv
        let day = days_from_civil(2026, 12, 17);
        // December, Kyiv = UTC+2
        assert_eq!(c.key_at(utc(2026, 12, 17, 16, 59)), None); // 18:59
        assert_eq!(c.key_at(utc(2026, 12, 17, 17, 0)), Some(day)); // 19:00
        assert_eq!(c.key_at(utc(2026, 12, 17, 22, 30)), Some(day)); // 00:30 next day: same night
        assert_eq!(c.key_at(utc(2026, 12, 18, 6, 59)), Some(day)); // 08:59
        assert_eq!(c.key_at(utc(2026, 12, 18, 7, 0)), None); // 09:00
        assert_eq!(c.key_at(utc(2026, 12, 18, 17, 0)), Some(day + 1)); // the next evening
                                                                       // a window inside one day, and all day
        assert_eq!(window_key(13 * 60, 14 * 60, 13 * 60 + 5), Some(0));
        assert_eq!(window_key(13 * 60, 14 * 60, 14 * 60), None);
        assert_eq!(window_key(600, 600, 1440 + 300), Some(0));
        assert_eq!(window_key(600, 600, 1440 + 600), Some(1));
    }

    #[test]
    fn settings_are_checked() {
        let c = Config {
            from: "7:5".into(),
            to: " 21:30 ".into(),
            text: "  ".into(),
            away_min: 7,
            texts: [("a".into(), " свой ".into()), ("b".into(), "  ".into())].into(),
            ..Config::default()
        }
        .clean()
        .unwrap();
        assert_eq!((c.from.as_str(), c.to.as_str()), ("07:05", "21:30"));
        assert_eq!(c.text, DEFAULT_TEXT);
        let day = Config { from: "00:00".into(), to: "00:00".into(), text: String::new(), ..c.clone() }.clean().unwrap();
        assert_eq!(day.text, DAY_TEXT);
        assert!(day.key_at(0).is_some());
        assert_eq!(c.away_min, 10);
        assert_eq!(c.texts.len(), 1);
        assert_eq!(c.text_for("a"), "свой");
        assert!(c.text_for("x").ends_with("после 21:30."));
        assert!(Config {
            from: "25:00".into(),
            ..Config::default()
        }
        .clean()
        .is_err());
    }

    #[test]
    fn once_per_night_personal_chats_only() {
        let c = Config {
            enabled: true,
            accounts: ["a".to_string()].into(),
            ..Config::default()
        };
        let evening = utc(2026, 12, 17, 18, 0); // 20:00 Kyiv
        let day = days_from_civil(2026, 12, 17);
        let mut done = Answered::new();
        assert_eq!(
            decide(&c, "a", "Ирина", "p2p", true, evening, &done),
            Some(day)
        );
        assert_eq!(
            decide(&c, "a", "Ирина", "group", true, evening, &done),
            None
        );
        assert_eq!(decide(&c, "a", "Ирина", "", true, evening, &done), None);
        assert_eq!(decide(&c, "b", "Ирина", "p2p", true, evening, &done), None);
        assert_eq!(decide(&c, "a", "Ирина", "p2p", false, evening, &done), None);
        assert_eq!(
            decide(
                &c,
                "a",
                "Ирина",
                "p2p",
                true,
                utc(2026, 12, 17, 12, 0),
                &done
            ),
            None
        );
        remember(&mut done, "a", "Ирина", day);
        assert_eq!(
            decide(&c, "a", "Ирина", "p2p", true, evening + 3600, &done),
            None
        );
        assert_eq!(
            decide(&c, "a", "Олег", "p2p", true, evening + 3600, &done),
            Some(day)
        );
        // the next evening: again, and the old nights are forgotten
        let next = evening + 86_400;
        assert_eq!(
            decide(&c, "a", "Ирина", "p2p", true, next, &done),
            Some(day + 1)
        );
        remember(&mut done, "a", "Олег", day + 2);
        assert_eq!(done.len(), 1);
        let off = Config {
            enabled: false,
            ..c
        };
        assert_eq!(
            decide(&off, "a", "Ирина", "p2p", true, next, &Answered::new()),
            None
        );
    }
}
