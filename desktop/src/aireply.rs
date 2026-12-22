//! Ответы ИИ, as in Hivo Max and Hivo WA: a new message in a personal chat of a chosen account gets an
//! answer from the AI service the user picked (ai.rs), by the persona and the knowledge base they wrote.
//! When the model can not help (or the person asks for a human) it sends the handoff text once and goes
//! quiet in that chat until the next day.
//!
//! Hivo Space never reads the pages: the AI sees what the page's notifications showed of this chat and
//! its own replies (`History`), not the whole conversation. The reply goes out the way a broadcast
//! message does (lib.rs send_text), in the background, within the account's daily and hourly limits.
//!
//! The API key is kept only in the app's state file and the request header: never in a page, a backup
//! or a log.

use std::collections::{BTreeMap, BTreeSet, HashMap, VecDeque};

use serde::{Deserialize, Serialize};

use crate::ai::{self, ChatMsg, Provider};

const PERSONA_MAX: usize = 8_000;
const KNOWLEDGE_MAX: usize = 60_000;
/// The choices of the wait before answering (more messages may come), seconds.
pub const PAUSES: [u32; 5] = [2, 5, 10, 20, 30];
/// The choices of «если вас нет у компьютера», minutes (0 = always).
pub const AWAY: [u32; 5] = [0, 2, 5, 10, 30];
/// What the AI sees of one chat.
const HISTORY_MAX: usize = 20;
/// A chat handed to a person stays quiet this long.
pub const HANDOFF_MS: u64 = 12 * 3600 * 1000;

#[derive(Clone, Serialize, Deserialize, Debug, PartialEq)]
#[serde(default)]
pub struct Config {
    pub enabled: bool,
    pub provider: Provider,
    /// Ollama and «свой» only; empty = the service's own address.
    pub base_url: String,
    pub model: String,
    /// Who the bot is and how it speaks.
    pub persona: String,
    /// What it may say: prices, hours, addresses, answers.
    pub knowledge: String,
    /// Sent once when the bot hands a chat to a person.
    pub handoff_text: String,
    /// Wait after the person's message before answering, seconds.
    pub pause_s: u32,
    /// Replies per account in a day.
    pub daily_limit: u32,
    /// Answer only when nobody worked in Hivo Space for this many minutes (0 = always).
    pub away_min: u32,
    /// Accounts the bot answers in.
    pub accounts: BTreeSet<String>,
}

impl Default for Config {
    fn default() -> Self {
        Self {
            enabled: false,
            provider: Provider::Gemini,
            base_url: String::new(),
            model: Provider::Gemini.default_model().into(),
            persona: String::new(),
            knowledge: String::new(),
            handoff_text: ai::HANDOFF_TEXT.into(),
            pause_s: 5,
            daily_limit: 100,
            away_min: 2,
            accounts: BTreeSet::new(),
        }
    }
}

fn cut(s: &str, max: usize) -> String {
    s.trim().chars().take(max).collect()
}

impl Config {
    /// Checks and trims what the settings sheet sent.
    pub fn clean(mut self) -> Result<Self, String> {
        self.model = cut(&self.model, 120);
        if self.model.is_empty() {
            self.model = self.provider.default_model().into();
        }
        self.persona = cut(&self.persona, PERSONA_MAX);
        self.knowledge = cut(&self.knowledge, KNOWLEDGE_MAX);
        self.handoff_text = cut(&self.handoff_text, 500);
        if self.handoff_text.is_empty() {
            self.handoff_text = ai::HANDOFF_TEXT.into();
        }
        self.base_url = self.base_url.trim().to_string();
        self.provider = ai::migrate(self.provider, &self.base_url);
        if !self.provider.own_base() || self.base_url.trim_end_matches('/') == self.provider.base() {
            self.base_url.clear();
        }
        if !self.base_url.is_empty() {
            self.base_url = ai::check_base_url(&self.base_url)?.to_string();
        }
        if !PAUSES.contains(&self.pause_s) {
            self.pause_s = 5;
        }
        if !AWAY.contains(&self.away_min) {
            self.away_min = 2;
        }
        self.daily_limit = self.daily_limit.clamp(1, 1000);
        Ok(self)
    }
}

/// What the bot keeps between runs: replies counted per day, chats handed to a person.
#[derive(Clone, Serialize, Deserialize, Debug, Default, PartialEq)]
#[serde(default)]
pub struct Book {
    /// "YYYY-MM-DD" of `sent`
    pub day: String,
    /// account → replies today
    pub sent: BTreeMap<String, u32>,
    /// "<account>|<chat>" → handed to a person until (ms)
    pub handoff: BTreeMap<String, u64>,
}

impl Book {
    pub fn quiet(&self, key: &str, now_ms: u64) -> bool {
        self.handoff.get(key).is_some_and(|&until| until > now_ms)
    }

    pub fn hand_off(&mut self, key: &str, now_ms: u64) {
        self.handoff.retain(|_, until| *until > now_ms);
        self.handoff.insert(key.to_string(), now_ms + HANDOFF_MS);
    }

    /// The reply did not go out: it is given back.
    pub fn give_back(&mut self, account: &str, day: &str) {
        if self.day == day {
            if let Some(n) = self.sent.get_mut(account) {
                *n = n.saturating_sub(1);
            }
        }
    }

    /// Takes one reply of the account's daily limit; false when it is used up.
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

impl Config {
    /// The AI is set up to answer in this account.
    pub fn covers(&self, account: &str, has_key: bool) -> bool {
        self.enabled && (has_key || self.provider.keyless()) && self.accounts.contains(account)
    }
}

/// Why a message gets no AI answer; None = it does.
pub fn skip(c: &Config, has_key: bool, account: &str, kind: &str, away: bool, quiet: bool) -> Option<&'static str> {
    if !c.enabled {
        return Some("выключено");
    }
    if kind != "p2p" {
        return Some("не личный чат");
    }
    if !c.accounts.contains(account) {
        return Some("аккаунт не выбран");
    }
    if !has_key && !c.provider.keyless() {
        return Some("нет ключа");
    }
    if !away {
        return Some("вы у компьютера");
    }
    if quiet {
        return Some("чат передан человеку");
    }
    None
}

/// What the AI has seen of each chat in this run: messages from the notifications and its own replies.
#[derive(Default)]
pub struct History {
    chats: HashMap<String, VecDeque<ChatMsg>>,
    /// a new message per chat bumps it: only the newest waiting answer goes out
    pub turn: HashMap<String, u64>,
}

impl History {
    pub fn add(&mut self, key: &str, out: bool, text: &str) {
        let h = self.chats.entry(key.to_string()).or_default();
        h.push_back(ChatMsg { out, text: text.chars().take(2000).collect(), t: String::new() });
        while h.len() > HISTORY_MAX {
            h.pop_front();
        }
    }

    pub fn of(&self, key: &str) -> Vec<ChatMsg> {
        self.chats.get(key).map(|h| h.iter().cloned().collect()).unwrap_or_default()
    }

    pub fn bump(&mut self, key: &str) -> u64 {
        let t = self.turn.entry(key.to_string()).or_default();
        *t += 1;
        *t
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn who_gets_an_answer() {
        let c = Config { enabled: true, accounts: ["a".to_string()].into(), ..Config::default() };
        assert_eq!(skip(&c, true, "a", "p2p", true, false), None);
        assert!(skip(&c, true, "a", "group", true, false).is_some());
        assert!(skip(&c, true, "b", "p2p", true, false).is_some());
        assert!(skip(&c, false, "a", "p2p", true, false).is_some());
        assert!(skip(&c, true, "a", "p2p", false, false).is_some());
        assert!(skip(&c, true, "a", "p2p", true, true).is_some());
        let ollama = Config { provider: Provider::Ollama, ..c.clone() };
        assert_eq!(skip(&ollama, false, "a", "p2p", true, false), None);
    }

    #[test]
    fn limits_and_handoff() {
        let mut b = Book::default();
        assert!(b.take("a", "2026-12-18", 2));
        assert!(b.take("a", "2026-12-18", 2));
        assert!(!b.take("a", "2026-12-18", 2));
        assert!(b.take("b", "2026-12-18", 2));
        assert!(b.take("a", "2026-12-19", 2));
        b.hand_off("a|Ирина", 1000);
        assert!(b.quiet("a|Ирина", 2000));
        assert!(!b.quiet("a|Ирина", 1000 + HANDOFF_MS));
        assert!(!b.quiet("a|Олег", 2000));
    }

    #[test]
    fn history_is_capped_and_bumped() {
        let mut h = History::default();
        for i in 0..30 {
            h.add("k", i % 2 == 1, &i.to_string());
        }
        assert_eq!(h.of("k").len(), HISTORY_MAX);
        assert_eq!(h.of("k")[0].text, "10");
        assert_eq!(h.bump("k"), 1);
        assert_eq!(h.bump("k"), 2);
        assert!(h.of("x").is_empty());
    }

    #[test]
    fn settings_are_checked() {
        let c = Config { model: " ".into(), pause_s: 7, away_min: 3, daily_limit: 0, handoff_text: " ".into(), ..Config::default() }
            .clean()
            .unwrap();
        assert_eq!(c.model, Provider::Gemini.default_model());
        assert_eq!((c.pause_s, c.away_min, c.daily_limit), (5, 2, 1));
        assert_eq!(c.handoff_text, ai::HANDOFF_TEXT);
    }
}
