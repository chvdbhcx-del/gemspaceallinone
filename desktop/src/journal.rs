//! What «Автоответы» and «Автоповтор» did, newest first: the «Журнал» and «Чаты» tabs of the two screens, as in
//! Hivo WA and Hivo Max. Kept in the state file on this computer only, never in a backup.

use serde::{Deserialize, Serialize};

/// Entries kept.
pub const MAX: usize = 200;
const TEXT_MAX: usize = 300;
/// «Не отвечать»: the AI stays quiet in the chat until the user gives it back (the year 9999, ms).
pub const STOPPED: u64 = 253_402_300_799_000;

#[derive(Clone, Copy, Serialize, Deserialize, Debug, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum What {
    /// the user's ready text went out
    Plain,
    /// the AI answered
    Ai,
    /// the AI handed the chat to a person
    Hand,
    /// an answer did not go out
    AutoError,
    /// a repeat went out
    Repeat,
    /// the client answered, or the user cancelled it: no repeat
    RepeatOff,
    /// a repeat did not go out
    RepeatError,
}

impl What {
    fn of_repeat(self) -> bool {
        matches!(self, What::Repeat | What::RepeatOff | What::RepeatError)
    }
}

#[derive(Clone, Serialize, Deserialize, Debug, PartialEq)]
pub struct Entry {
    /// ms
    pub at: u64,
    pub what: What,
    pub account: String,
    pub chat: String,
    #[serde(default)]
    pub text: String,
}

#[derive(Clone, Default, Serialize, Deserialize, Debug, PartialEq)]
#[serde(transparent)]
pub struct Journal(Vec<Entry>);

impl Journal {
    pub fn add(&mut self, at: u64, what: What, account: &str, chat: &str, text: &str) {
        let text = text.trim().chars().take(TEXT_MAX).collect();
        self.0.insert(0, Entry { at, what, account: account.into(), chat: chat.into(), text });
        self.0.truncate(MAX);
    }

    /// The entries of one screen: «Автоповтор», or «Автоответы».
    pub fn of(&self, repeat: bool) -> Vec<Entry> {
        self.0.iter().filter(|e| e.what.of_repeat() == repeat).cloned().collect()
    }

    pub fn clear(&mut self, repeat: bool) {
        self.0.retain(|e| e.what.of_repeat() != repeat);
    }

    pub fn forget_account(&mut self, account: &str) {
        self.0.retain(|e| e.account != account);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn newest_first_and_apart() {
        let mut j = Journal::default();
        for i in 0..(MAX as u64 + 5) {
            j.add(i, What::Ai, "a", "Ирина", "ответ");
        }
        j.add(1000, What::Repeat, "b", "Олег", " ещё раз ");
        assert_eq!(j.of(false).len(), MAX - 1);
        assert_eq!(j.of(true)[0].text, "ещё раз");
        j.clear(false);
        assert!(j.of(false).is_empty());
        assert_eq!(j.of(true).len(), 1);
        j.forget_account("b");
        assert!(j.of(true).is_empty());
    }
}
