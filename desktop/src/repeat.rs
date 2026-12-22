//! Автоповтор, as in Hivo WA and Hivo Max: a broadcast message that got no answer within N hours goes to
//! the chat once more (the same text, or a reminder the user wrote). Off by default.
//!
//! Hivo Space never reads the pages, so it repeats only what it sent itself (a broadcast from «Все чаты»)
//! and sees the answer two ways: a notification from that chat (acc_notify), and the chat list the page
//! shows (acc_chats), whose last-message preview must still be our text. A chat leaves the list when the
//! client answers, when the preview shows another message, when the user cancels it, or after the repeat:
//! each chat at most once. Never at night (21:00–09:00 by the computer's clock) when the user asks so,
//! never above the daily limit, and a repeat late by more than 3 days (the app was closed) is dropped.

use std::collections::{BTreeMap, BTreeSet};

use serde::{Deserialize, Serialize};

pub const AFTER: [u32; 5] = [12, 24, 36, 48, 72];
pub const TEXT_MAX: usize = 1000;
/// A repeat later than its time still goes within this of the message.
pub const LATE_MS: u64 = 3 * 24 * 3600 * 1000;
pub const NIGHT_FROM: u32 = 21 * 60;
pub const NIGHT_TO: u32 = 9 * 60;
const TRACK_MAX: usize = 2000;
/// chats kept as done with, as many as on Android
const DONE_MAX: usize = 2000;

#[derive(Clone, Serialize, Deserialize, Debug, PartialEq)]
#[serde(default)]
pub struct Config {
    pub enabled: bool,
    /// Hours without an answer before the repeat.
    pub after_h: u32,
    /// "same": our message again; "own": the reminder text.
    pub what: String,
    pub text: String,
    /// Hold repeats due at night till 09:00.
    pub night: bool,
    pub daily_limit: u32,
    pub accounts: BTreeSet<String>,
    /// When it was last switched on (ms): only messages after this count.
    pub enabled_at: u64,
}

impl Default for Config {
    fn default() -> Self {
        Config {
            enabled: false,
            after_h: 24,
            what: "same".into(),
            text: "Здравствуйте! Напомню о своём сообщении выше 🙂".into(),
            night: true,
            daily_limit: 30,
            accounts: BTreeSet::new(),
            enabled_at: 0,
        }
    }
}

impl Config {
    /// Checks what the settings sheet sent; `was` = the settings before (switching on starts the count).
    pub fn clean(mut self, was: &Config, now_ms: u64) -> Config {
        if !AFTER.contains(&self.after_h) {
            self.after_h = 24;
        }
        if self.what != "own" {
            self.what = "same".into();
        }
        self.text = self.text.trim().chars().take(TEXT_MAX).collect();
        if self.text.is_empty() {
            self.text = Config::default().text;
        }
        self.daily_limit = self.daily_limit.clamp(1, 150);
        self.enabled_at = if self.enabled && !was.enabled { now_ms } else { was.enabled_at };
        self
    }

    pub fn text_for(&self, sent: &str) -> String {
        if self.what == "own" { self.text.clone() } else { sent.to_string() }
    }
}

#[derive(Clone, Serialize, Deserialize, Debug, PartialEq)]
pub struct Track {
    pub account: String,
    pub chat: String,
    pub text: String,
    /// when our message went (ms)
    pub at: u64,
}

/// The chats waiting for their repeat ("<account>|<chat>" → our message) and today's count.
#[derive(Clone, Serialize, Deserialize, Debug, Default, PartialEq)]
#[serde(default)]
pub struct Book {
    pub waiting: BTreeMap<String, Track>,
    /// chats that had their repeat or an answer, oldest first, at most DONE_MAX: never again
    pub done: Vec<String>,
    pub day: String,
    pub sent: BTreeMap<String, u32>,
}

pub fn key(account: &str, chat: &str) -> String {
    format!("{account}|{chat}")
}

fn norm(s: &str) -> String {
    s.split_whitespace().collect::<Vec<_>>().join(" ").to_lowercase()
}

/// The chat list's last message is still ours: its preview holds the start of our text.
pub fn still_ours(preview: &str, text: &str) -> bool {
    let start: String = norm(text).chars().take(24).collect();
    let p = norm(preview);
    !start.is_empty() && !p.is_empty() && (p.contains(&start) || start.starts_with(p.trim_end_matches('…')))
}

impl Book {
    /// Somebody wrote in a personal chat (shared/forward.js). "first": the user's only message there waits for an answer
    /// like a broadcast's. "me" and "client": no repeat any more; returns why, for the journal.
    #[allow(clippy::too_many_arguments)]
    pub fn wrote(&mut self, c: &Config, account: &str, chat: &str, who: &str, text: &str, at: u64, now_ms: u64) -> Option<&'static str> {
        let why = match who {
            "first" => {
                if !text.is_empty() && text.chars().count() <= 4000 {
                    self.sent_by_us(c, account, chat, text, now_ms);
                }
                return None;
            }
            "me" => "Вы написали сами",
            "client" => "Клиент ответил",
            _ => return None,
        };
        // a message from before ours comes with every chat that is opened
        if self.waiting.get(&key(account, chat)).is_none_or(|t| at <= t.at) {
            return None;
        }
        self.answered(account, chat);
        Some(why)
    }

    /// A broadcast message went: the chat waits for an answer (first message only, once per chat).
    pub fn sent_by_us(&mut self, c: &Config, account: &str, chat: &str, text: &str, now_ms: u64) {
        let k = key(account, chat);
        if !c.enabled || !c.accounts.contains(account) || now_ms < c.enabled_at || self.done.contains(&k) || self.waiting.contains_key(&k) {
            return;
        }
        if self.waiting.len() >= TRACK_MAX {
            return;
        }
        self.waiting.insert(k, Track { account: account.into(), chat: chat.into(), text: text.into(), at: now_ms });
    }

    fn finish(&mut self, k: String) {
        if self.done.contains(&k) {
            return;
        }
        self.done.push(k);
        let extra = self.done.len().saturating_sub(DONE_MAX);
        self.done.drain(..extra);
    }

    /// The client wrote, or we did by other means: no repeat here.
    pub fn answered(&mut self, account: &str, chat: &str) {
        let k = key(account, chat);
        if self.waiting.remove(&k).is_some() {
            self.finish(k);
        }
    }

    pub fn forget_account(&mut self, account: &str) {
        let p = format!("{account}|");
        self.waiting.retain(|k, _| !k.starts_with(&p));
        self.done.retain(|k| !k.starts_with(&p));
    }

    /// The chats due now, oldest first; drops the ones too late. `minute` = minutes since midnight, local.
    pub fn due(&mut self, c: &Config, now_ms: u64, minute: u32) -> Vec<(String, Track)> {
        if !c.enabled || (c.night && !(NIGHT_TO..NIGHT_FROM).contains(&minute)) {
            return Vec::new();
        }
        let after = u64::from(c.after_h) * 3600 * 1000;
        let late: Vec<String> = self.waiting.iter().filter(|(_, t)| now_ms > t.at + after + LATE_MS).map(|(k, _)| k.clone()).collect();
        for k in late {
            self.waiting.remove(&k);
            self.finish(k);
        }
        let mut due: Vec<(String, Track)> = self
            .waiting
            .iter()
            .filter(|(_, t)| c.accounts.contains(&t.account) && now_ms >= t.at + after)
            .map(|(k, t)| (k.clone(), t.clone()))
            .collect();
        due.sort_by_key(|(_, t)| t.at);
        due
    }

    /// A due chat is on its way: it waits no more, and one repeat of the day is used.
    pub fn start(&mut self, k: &str) {
        self.waiting.remove(k);
        self.finish(k.to_string());
    }

    /// The repeat did not go out (a limit, the account busy or not loaded): the chat waits again.
    pub fn put_back(&mut self, t: Track, day: &str) {
        let k = key(&t.account, &t.chat);
        let Some(i) = self.done.iter().position(|x| *x == k) else {
            return; // its account was removed meanwhile
        };
        self.done.remove(i);
        if self.day == day {
            if let Some(n) = self.sent.get_mut(&t.account) {
                *n = n.saturating_sub(1);
            }
        }
        self.waiting.insert(k, t);
    }

    /// Takes one repeat of the account's daily limit; false when it is used up.
    pub fn take(&mut self, account: &str, day: &str, limit: u32) -> bool {
        if self.day != day {
            self.day = day.to_string();
            self.sent.clear();
        }
        let n = self.sent.entry(account.to_string()).or_default();
        if *n >= limit {
            return false;
        }
        *n += 1;
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const H: u64 = 3600 * 1000;

    fn on() -> Config {
        Config { enabled: true, accounts: ["a".to_string()].into(), enabled_at: 100, night: false, ..Config::default() }
    }

    #[test]
    fn waits_answers_and_repeats_once() {
        let c = on();
        let mut b = Book::default();
        b.sent_by_us(&c, "a", "Ирина", "Добрый день! Скидка 20%", 1000);
        b.sent_by_us(&c, "a", "Ирина", "Второе", 2000); // only the first message counts
        b.sent_by_us(&c, "b", "Олег", "Привет", 1000); // not a chosen account
        b.sent_by_us(&c, "a", "Олег", "Привет", 50); // before it was switched on
        assert_eq!(b.waiting.len(), 1);
        assert!(b.due(&c, 1000 + 23 * H, 12 * 60).is_empty());
        let due = b.due(&c, 1000 + 24 * H, 12 * 60);
        assert_eq!(due.len(), 1);
        assert_eq!(due[0].1.text, "Добрый день! Скидка 20%");
        b.answered("a", "Ирина");
        assert!(b.due(&c, 1000 + 25 * H, 12 * 60).is_empty());
        b.sent_by_us(&c, "a", "Ирина", "Снова", 1000 + 26 * H);
        assert!(b.waiting.is_empty(), "a chat gets one repeat at most");
    }

    #[test]
    fn a_message_typed_by_hand_waits_until_somebody_writes() {
        let c = on();
        let mut b = Book::default();
        assert_eq!(b.wrote(&c, "a", "Ирина", "first", "Добрый день", 990, 1000), None);
        assert_eq!(b.waiting["a|Ирина"].text, "Добрый день");
        assert_eq!(b.wrote(&c, "a", "Ирина", "client", "", 900, 2000), None, "an old message");
        assert_eq!(b.waiting.len(), 1);
        assert_eq!(b.wrote(&c, "a", "Ирина", "me", "", 3000, 3000), Some("Вы написали сами"));
        assert!(b.waiting.is_empty());
        b.wrote(&c, "a", "Ирина", "first", "Снова", 4000, 4000);
        assert!(b.waiting.is_empty(), "never again in this chat");
        b.wrote(&c, "a", "Олег", "first", "Привет", 4000, 4000);
        assert_eq!(b.wrote(&c, "a", "Олег", "client", "", 5000, 5000), Some("Клиент ответил"));
        b.wrote(&Config::default(), "a", "Лиза", "first", "Привет", 4000, 4000);
        b.wrote(&c, "a", "Лиза", "first", &"я".repeat(4001), 4000, 4000);
        assert!(b.waiting.is_empty(), "switched off, or too long to send again");
    }

    #[test]
    fn a_repeat_that_did_not_go_waits_again() {
        let c = on();
        let mut b = Book::default();
        b.sent_by_us(&c, "a", "Ирина", "Привет", 1000);
        let (k, t) = b.due(&c, 1000 + 24 * H, 12 * 60).remove(0);
        assert!(b.take("a", "d1", 1));
        b.start(&k);
        assert!(b.due(&c, 1000 + 24 * H, 12 * 60).is_empty());
        b.put_back(t.clone(), "d1");
        assert_eq!(b.due(&c, 1000 + 24 * H, 12 * 60).len(), 1);
        assert!(b.take("a", "d1", 1), "the unused repeat is given back");
        b.start(&k);
        b.forget_account("a");
        b.put_back(t, "d1");
        assert!(b.waiting.is_empty(), "a removed account gets nothing back");
    }

    #[test]
    fn done_is_bounded() {
        let mut b = Book::default();
        for i in 0..DONE_MAX + 5 {
            b.start(&key("a", &i.to_string()));
        }
        assert_eq!(b.done.len(), DONE_MAX);
        assert_eq!(b.done[0], "a|5", "the oldest ones go");
    }

    #[test]
    fn night_and_late() {
        let c = Config { night: true, ..on() };
        let mut b = Book::default();
        b.sent_by_us(&c, "a", "Ирина", "Привет", 1000);
        assert!(b.due(&c, 1000 + 30 * H, 22 * 60).is_empty());
        assert!(b.due(&c, 1000 + 30 * H, 8 * 60).is_empty());
        assert_eq!(b.due(&c, 1000 + 30 * H, 9 * 60).len(), 1);
        // the app was closed for days
        assert!(b.due(&c, 1000 + 24 * H + LATE_MS + 1, 12 * 60).is_empty());
        assert!(b.waiting.is_empty());
    }

    #[test]
    fn preview_still_ours() {
        assert!(still_ours("Вы: Добрый день! Скидка 20% на всё", "Добрый  день! Скидка 20% на всё до пятницы"));
        assert!(still_ours("Добрый день! Ски…", "Добрый день! Скидка 20%"));
        assert!(!still_ours("Спасибо, подумаю", "Добрый день! Скидка 20%"));
        assert!(!still_ours("", "Добрый день"));
    }

    #[test]
    fn limit_and_settings() {
        let mut b = Book::default();
        assert!(b.take("a", "d1", 1));
        assert!(!b.take("a", "d1", 1));
        assert!(b.take("a", "d2", 1));
        let was = Config::default();
        let c = Config { enabled: true, after_h: 5, what: "x".into(), text: " ".into(), ..Config::default() }.clean(&was, 777);
        assert_eq!((c.after_h, c.what.as_str(), c.enabled_at), (24, "same", 777));
        assert_eq!(c.text, Config::default().text);
        let again = c.clone().clean(&c, 999);
        assert_eq!(again.enabled_at, 777);
        assert_eq!(Config { what: "own".into(), ..c }.text_for("мой"), Config::default().text);
    }
}
