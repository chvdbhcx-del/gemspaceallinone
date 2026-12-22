//! Photos and files of a broadcast (рассылка): where they are on this computer, and their bytes for the page.
//! The page (shared/forward.js) asks for the bytes once ("E_FILES") and puts them on Gem Space's server itself.

use base64::Engine as _;
use std::path::Path;
use std::time::Duration;

/// The same in the rail (broadcast.js), on Android (BcFiles.kt) and on iPhone (web/hovi/app.js).
pub const MAX_FILES: usize = 10;
pub const MAX_FILE: u64 = 30 * 1024 * 1024;
pub const MAX_ALL: u64 = 100 * 1024 * 1024;
/// Bytes of one part handed to the page; divisible by 3, so each part is whole base64.
const PART: usize = 750_000;

#[derive(Clone, Debug, serde::Serialize, serde::Deserialize, PartialEq)]
pub struct File {
    pub id: String,
    pub name: String,
    pub mime: String,
    pub size: u64,
    pub path: String,
}

impl File {
    pub fn at(path: &Path) -> Result<File, String> {
        let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
        let meta = std::fs::metadata(path).map_err(|e| format!("Не удалось прочитать «{name}»: {e}"))?;
        let f = File { id: crate::store::new_id(), mime: mime_of(&name).into(), size: meta.len(), path: path.display().to_string(), name };
        f.fits()?;
        Ok(f)
    }

    fn fits(&self) -> Result<(), String> {
        if self.size == 0 {
            return Err(format!("Файл «{}» пустой", self.name));
        }
        if self.size > MAX_FILE {
            return Err(format!("Файл «{}» больше 30 МБ", self.name));
        }
        Ok(())
    }
}

pub fn check(files: &[File]) -> Result<(), String> {
    if files.len() > MAX_FILES {
        return Err(format!("Не больше {MAX_FILES} файлов в сообщении"));
    }
    files.iter().try_for_each(File::fits)?;
    if files.iter().map(|f| f.size).sum::<u64>() > MAX_ALL {
        return Err("Все файлы вместе больше 100 МБ".into());
    }
    Ok(())
}

/// How many messages a chat gets: the text is the caption of a single file, and goes first before several.
pub fn messages(text: &str, files: &[File]) -> usize {
    match files.len() {
        0 | 1 => 1,
        n => n + usize::from(!text.is_empty()),
    }
}

/// How long the page may take: it finds the chat and gets each message confirmed, and uploads the files first
/// (forward.js FILE_WAIT, FILE_RATE).
pub fn patience(files: &[File]) -> Duration {
    Duration::from_secs(65) + files.iter().map(|f| Duration::from_secs(60 + 60 + 47) + Duration::from_millis(f.size / 50)).sum::<Duration>()
}

/// The list for `__hoviSendBg`, without where the files are.
pub fn for_page(files: &[File]) -> String {
    let list: Vec<_> = files.iter().map(|f| serde_json::json!({ "id": f.id, "name": f.name, "mime": f.mime, "size": f.size })).collect();
    serde_json::Value::Array(list).to_string()
}

/// The scripts that hand a file over to the page.
pub fn parts(file: &File) -> Result<Vec<String>, String> {
    let bytes = std::fs::read(&file.path).map_err(|_| format!("Файл «{}» не найден на этом компьютере", file.name))?;
    if bytes.is_empty() || bytes.len() as u64 > MAX_FILE {
        return Err(format!("Файл «{}» изменился и больше не подходит", file.name));
    }
    let id = serde_json::Value::from(file.id.as_str()).to_string();
    let n = bytes.chunks(PART).count();
    Ok(bytes
        .chunks(PART)
        .enumerate()
        .map(|(i, c)| {
            let b64 = base64::engine::general_purpose::STANDARD.encode(c);
            format!("window.__hoviBcPart && window.__hoviBcPart({id}, '{b64}', {}, {});", i == 0, i + 1 == n)
        })
        .collect())
}

fn mime_of(name: &str) -> &'static str {
    match name.rsplit_once('.').map(|(_, e)| e.to_lowercase()).unwrap_or_default().as_str() {
        "jpg" | "jpeg" | "jfif" => "image/jpeg",
        "png" => "image/png",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "bmp" => "image/bmp",
        "mp4" | "m4v" => "video/mp4",
        "mov" => "video/quicktime",
        "webm" => "video/webm",
        "mp3" => "audio/mpeg",
        "ogg" | "oga" | "opus" => "audio/ogg",
        "m4a" => "audio/mp4",
        "wav" => "audio/wav",
        "pdf" => "application/pdf",
        "doc" => "application/msword",
        "docx" => "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "xls" => "application/vnd.ms-excel",
        "xlsx" => "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "ppt" => "application/vnd.ms-powerpoint",
        "pptx" => "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        "txt" => "text/plain",
        "csv" => "text/csv",
        "zip" => "application/zip",
        _ => "application/octet-stream",
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn file(size: u64) -> File {
        File { id: "f1".into(), name: "а.jpg".into(), mime: "image/jpeg".into(), size, path: "C:\\секрет\\а.jpg".into() }
    }

    #[test]
    fn limits_and_counts() {
        assert!(check(&[]).is_ok());
        assert!(check(&[file(1)]).is_ok());
        assert!(check(&[file(0)]).is_err());
        assert!(check(&[file(MAX_FILE + 1)]).is_err());
        assert!(check(&vec![file(MAX_FILE); 4]).is_err());
        assert!(check(&vec![file(1); 11]).is_err());
        assert_eq!(messages("Привет", &[]), 1);
        assert_eq!(messages("Привет", &[file(1)]), 1);
        assert_eq!(messages("Привет", &vec![file(1); 3]), 4);
        assert_eq!(messages("", &vec![file(1); 3]), 3);
        assert_eq!(patience(&[]), Duration::from_secs(65));
    }

    #[test]
    fn the_page_gets_the_bytes_and_not_the_place() {
        assert!(!for_page(&[file(1)]).contains("секрет"));
        let path = std::env::temp_dir().join(format!("hovi-bc-{}.png", std::process::id()));
        std::fs::write(&path, vec![7u8; PART + 1]).unwrap();
        let f = File::at(&path).unwrap();
        assert_eq!((f.mime.as_str(), f.size), ("image/png", PART as u64 + 1));
        let p = parts(&f).unwrap();
        assert_eq!(p.len(), 2);
        assert!(p[0].ends_with("true, false);") && p[1].ends_with("'Bw==', false, true);"));
        std::fs::remove_file(&path).unwrap();
        assert!(parts(&f).unwrap_err().contains("не найден"));
    }
}
