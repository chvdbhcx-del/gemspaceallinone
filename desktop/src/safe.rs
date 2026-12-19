//! Crash safety. Any panic is written to crash.log in the app's data folder (with panic = "abort" a panic used to
//! close Hivo Space without a trace); the background loops (reminders, the patrol, the memory guard...) catch a
//! panic of one round and go on with the next; and the shared state stays usable after a panic: a lock held by
//! the code that panicked is taken over as it is instead of failing every later lock (a poisoned mutex).
use std::io::Write;
use std::path::PathBuf;
use std::sync::{MutexGuard, OnceLock};

/// A mutex whose lock never fails. `lock()` keeps std's signature (a Result) so call sites stay as they are, but
/// it is always Ok: after a panic the data is used as it was left (every piece of it is checked state anyway).
#[derive(Default)]
pub struct Mutex<T>(std::sync::Mutex<T>);

impl<T> Mutex<T> {
    pub const fn new(v: T) -> Self {
        Mutex(std::sync::Mutex::new(v))
    }

    pub fn lock(&self) -> Result<MutexGuard<'_, T>, std::convert::Infallible> {
        Ok(self.0.lock().unwrap_or_else(|e| e.into_inner()))
    }
}

/// The crash log: set once the app's data folder is known (until then panics go to stderr only).
static LOG: OnceLock<PathBuf> = OnceLock::new();

/// Bigger than this, the log starts afresh (the previous one stays as crash.old.log).
const LOG_MAX: u64 = 512 * 1024;

pub fn set_log_dir(dir: PathBuf) {
    let _ = std::fs::create_dir_all(&dir);
    let _ = LOG.set(dir.join("crash.log"));
}

/// Adds a line to crash.log (with the time, UTC). Never fails, never panics.
pub fn log(line: &str) {
    let secs = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    let row = format!("[{secs}] v{} {line}\n", env!("CARGO_PKG_VERSION"));
    eprint!("gemspace: {row}");
    let Some(path) = LOG.get() else { return };
    if std::fs::metadata(path).is_ok_and(|m| m.len() > LOG_MAX) {
        let _ = std::fs::rename(path, path.with_file_name("crash.old.log"));
    }
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(path) {
        let _ = f.write_all(row.as_bytes());
    }
}

/// Every panic, on any thread, goes to crash.log with where it happened; the default hook runs after it.
pub fn install_hook() {
    let default = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        let what = info
            .payload()
            .downcast_ref::<&str>()
            .map(|s| s.to_string())
            .or_else(|| info.payload().downcast_ref::<String>().cloned())
            .unwrap_or_else(|| "?".into());
        let place = info.location().map(|l| format!("{}:{}", l.file(), l.line())).unwrap_or_default();
        let thread = std::thread::current().name().unwrap_or("unnamed").to_string();
        log(&format!("panic in thread {thread} at {place}: {what}"));
        default(info);
    }));
}

/// Runs one round of a background loop: a panic in it is logged (by the hook) and the loop goes on with its next
/// round instead of the thread ending (and with it the reminders, the patrol or the memory guard for good).
pub fn round(name: &str, f: impl FnOnce()) {
    if std::panic::catch_unwind(std::panic::AssertUnwindSafe(f)).is_err() {
        log(&format!("background round {name} failed, it runs again next time"));
    }
}

/// std::thread::spawn for a one-off job: a panic in it is logged and ends only that job.
pub fn spawn(name: &'static str, f: impl FnOnce() + Send + 'static) {
    std::thread::spawn(move || round(name, f));
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lock_survives_a_panic() {
        let m = std::sync::Arc::new(Mutex::new(1));
        let m2 = m.clone();
        let _ = std::thread::spawn(move || {
            let _g = m2.lock().unwrap();
            panic!("test panic while holding the lock");
        })
        .join();
        *m.lock().unwrap() += 1;
        assert_eq!(*m.lock().unwrap(), 2);
    }

    #[test]
    fn round_catches_a_panic() {
        let mut after = false;
        round("test", || panic!("test panic in a round"));
        round("test", || after = true);
        assert!(after);
    }
}
