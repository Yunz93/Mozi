use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::Manager;
use uuid::Uuid;

const FILE_LIMIT: usize = 5 * 1024 * 1024;
const TOTAL_LIMIT: usize = 500 * 1024 * 1024;
const AGE: i64 = 30 * 24 * 60 * 60 * 1000;
const INTERVAL: i64 = 10 * 60 * 1000;
static LOCK: Mutex<()> = Mutex::new(());

#[derive(Deserialize, Serialize, Clone, Copy, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum Reason {
    Baseline,
    Auto,
    Manual,
    Ai,
    Format,
    Restore,
}

#[derive(Deserialize)]
pub struct Document {
    root: Option<String>,
    path: String,
}

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "camelCase")]
pub enum Request {
    Record {
        doc: Document,
        content: String,
        baseline: Option<String>,
        formatted_from: Option<String>,
        reason: Reason,
        protect: Option<String>,
    },
    List {
        doc: Document,
        saved: Option<String>,
    },
    Read {
        doc: Document,
        id: String,
    },
    Remap {
        root: Option<String>,
        paths: HashMap<String, Option<String>>,
    },
    Clear,
}

#[derive(Serialize, Deserialize)]
struct Entry {
    id: String,
    document: String,
    time: i64,
    reason: Reason,
    size: usize,
    digest: String,
}

#[derive(Default, Serialize, Deserialize)]
struct Index {
    entries: Vec<Entry>,
    // 磁盘基线独立于自动快照节流，避免同名新文件继承旧内容。
    saved: HashMap<String, String>,
}

fn hash(text: &str) -> String {
    format!("{:x}", Sha256::digest(text.as_bytes()))
}

fn key(root: Option<&str>, path: &str) -> String {
    let normalize = |s: &str| {
        if cfg!(windows) {
            s.replace('\\', "/").to_lowercase()
        } else {
            s.to_owned()
        }
    };
    hash(&format!(
        "{}\0{}",
        normalize(root.unwrap_or("")),
        normalize(path)
    ))
}

impl Document {
    fn key(&self) -> String {
        key(self.root.as_deref(), &self.path)
    }
}

fn snapshot(dir: &Path, id: &str) -> Result<PathBuf, String> {
    let uuid = Uuid::parse_str(id).map_err(|_| "Invalid version")?;
    Ok(dir.join(format!("{uuid}.snapshot")))
}

fn read(dir: &Path, entry: &Entry) -> Result<String, String> {
    let path = snapshot(dir, &entry.id)?;
    let meta = fs::symlink_metadata(&path).map_err(|e| e.to_string())?;
    if !meta.is_file() || meta.len() != entry.size as u64 || entry.size > FILE_LIMIT {
        return Err("Invalid snapshot".into());
    }
    let text = fs::read_to_string(path).map_err(|e| e.to_string())?;
    if hash(&text) != entry.digest {
        return Err("Snapshot checksum mismatch".into());
    }
    Ok(text)
}

impl Index {
    fn append(
        &mut self,
        dir: &Path,
        doc: &str,
        text: &str,
        reason: Reason,
        now: i64,
    ) -> Result<(), String> {
        if text.len() > FILE_LIMIT {
            return Err("too_large".into());
        }
        let digest = hash(text);
        if let Some(last) = self
            .entries
            .iter_mut()
            .rev()
            .find(|item| item.document == doc)
        {
            if last.digest == digest && read(dir, last).is_ok() {
                if reason != Reason::Auto {
                    last.reason = reason;
                    last.time = now;
                }
                return Ok(());
            }
            if reason == Reason::Auto
                && self.entries.iter().rev().any(|v| {
                    v.document == doc && v.reason == Reason::Auto && now - v.time < INTERVAL
                })
            {
                return Ok(());
            }
        }
        let id = Uuid::new_v4().to_string();
        super::write_text_file_atomic_at(&snapshot(dir, &id)?, text)?;
        self.entries.push(Entry {
            id,
            document: doc.to_owned(),
            time: now,
            reason,
            size: text.len(),
            digest,
        });
        Ok(())
    }

    fn prune(&mut self, now: i64, protect: Option<&str>) {
        self.entries.sort_by_key(|v| v.time);
        let mut count = HashMap::new();
        let mut total = 0;
        // 当前恢复目标优先保留，其他版本从新到旧分配额度。
        if let Some(entry) = self.entries.iter().find(|v| Some(v.id.as_str()) == protect) {
            total = entry.size;
            count.insert(entry.document.clone(), 1);
        }
        self.entries.reverse();
        self.entries.retain(|v| {
            if Some(v.id.as_str()) == protect {
                return true;
            }
            let n = count.entry(v.document.clone()).or_insert(0);
            if now - v.time > AGE || *n >= 50 || total + v.size > TOTAL_LIMIT {
                return false;
            }
            *n += 1;
            total += v.size;
            true
        });
        self.entries.reverse();
        self.saved
            .retain(|doc, _| count.get(doc).is_some_and(|n| *n > 0));
    }
}

// 先原子提交索引，再回收不再被引用的快照；异常中断留下的孤立版本下次一并回收。
fn commit(dir: &Path, index: &Index) -> Result<(), String> {
    let contents = serde_json::to_string(index).map_err(|e| e.to_string())?;
    super::write_text_file_atomic_at(&dir.join("index.json"), &contents)?;
    let keep: HashSet<_> = index.entries.iter().map(|v| v.id.as_str()).collect();
    for file in fs::read_dir(dir).map_err(|e| e.to_string())? {
        let path = file.map_err(|e| e.to_string())?.path();
        if let Some(id) = path.file_stem().and_then(|v| v.to_str()) {
            if path.extension().is_some_and(|ext| ext == "snapshot")
                && !keep.contains(id)
                && snapshot(dir, id).is_ok_and(|p| p == path)
            {
                fs::remove_file(path).map_err(|e| e.to_string())?;
            }
        }
    }
    Ok(())
}

fn run(dir: &Path, request: Request) -> Result<serde_json::Value, String> {
    let _guard = LOCK.lock().map_err(|_| "History busy")?;
    // 不跟随替换后的历史目录或索引链接，避免清理操作越过应用目录。
    for path in [
        dir.parent().ok_or("Invalid history root")?,
        dir,
        &dir.join("index.json"),
    ] {
        if path.is_symlink() {
            return Err("Invalid history path".into());
        }
    }
    let now = chrono::Utc::now().timestamp_millis();
    let mut index: Index = match fs::read(dir.join("index.json")) {
        _ if matches!(request, Request::Clear) => Index::default(),
        Ok(bytes) => serde_json::from_slice(&bytes).map_err(|e| e.to_string())?,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Index::default(),
        Err(e) => return Err(e.to_string()),
    };
    let mut protect_id = None;
    match request {
        Request::List { doc, saved } => {
            let k = doc.key();
            if index.entries.iter().any(|v| now - v.time > AGE) {
                index.prune(now, None);
                commit(dir, &index)?;
            }
            if let (Some(expected), Some(text)) = (index.saved.get(&k), saved) {
                if *expected != hash(&text) {
                    return Err("different_document".into());
                }
            }
            let items: Vec<_> = index.entries.iter().rev().filter(|v| v.document == k)
                .map(|v| serde_json::json!({"id":v.id,"time":v.time,"reason":v.reason,"size":v.size})).collect();
            return Ok(serde_json::Value::Array(items));
        }
        Request::Read { doc, id } => {
            let k = doc.key();
            let entry = index
                .entries
                .iter()
                .find(|v| v.document == k && v.id == id && now - v.time <= AGE)
                .ok_or("Unknown version")?;
            return read(dir, entry).map(serde_json::Value::String);
        }
        Request::Record {
            doc,
            content,
            baseline,
            formatted_from,
            reason,
            protect,
        } => {
            if matches!(reason, Reason::Restore | Reason::Ai) {
                let meta = fs::metadata(&doc.path).map_err(|e| e.to_string())?;
                if !meta.is_file() || meta.permissions().readonly() {
                    return Err("Read-only document".into());
                }
            }
            if content.len() > FILE_LIMIT {
                return Err("too_large".into());
            }
            fs::create_dir_all(dir).map_err(|e| e.to_string())?;
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                fs::set_permissions(dir, fs::Permissions::from_mode(0o700))
                    .map_err(|e| e.to_string())?;
            }
            let k = doc.key();
            if let Some(id) = protect {
                let entry = index
                    .entries
                    .iter()
                    .find(|v| v.document == k && v.id == id)
                    .ok_or("Unknown version")?;
                read(dir, entry)?;
                protect_id = Some(id);
            }
            let saving = matches!(reason, Reason::Manual | Reason::Auto);
            if let Some(old) = &baseline {
                let digest = hash(old);
                if reason == Reason::Restore && protect_id.is_some() {
                    index.saved.insert(k.clone(), digest.clone());
                }
                if index.saved.get(&k).is_some_and(|known| *known != digest) {
                    if !saving {
                        return Err("different_document".into());
                    }
                    // 不确定的离线替换单独归档，不把旧文件版本挂到新文件。
                    let detached = Uuid::new_v4().to_string();
                    for entry in index.entries.iter_mut().filter(|v| v.document == k) {
                        entry.document.clone_from(&detached);
                    }
                    index.saved.remove(&k);
                }
                if !index.saved.contains_key(&k) && old.len() <= FILE_LIMIT {
                    index.append(dir, &k, old, Reason::Baseline, now)?;
                    index.saved.insert(k.clone(), digest);
                }
            }
            if let Some(original) = formatted_from {
                index.append(dir, &k, &original, Reason::Format, now)?;
            }
            index.append(dir, &k, &content, reason, now)?;
            if saving {
                index.saved.insert(k, hash(&content));
            }
        }
        Request::Remap { root, paths } => {
            if index.entries.is_empty() {
                return Ok(serde_json::Value::Null);
            }
            for (from, to) in paths {
                let old = key(root.as_deref(), &from);
                let new = to.as_ref().map(|p| key(root.as_deref(), p));
                if new.as_ref() == Some(&old) || !index.entries.iter().any(|v| v.document == old) {
                    continue;
                }
                let detached = Uuid::new_v4().to_string();
                for entry in &mut index.entries {
                    if entry.document == old {
                        entry.document.clone_from(new.as_ref().unwrap_or(&detached));
                    } else if Some(&entry.document) == new.as_ref() {
                        entry.document.clone_from(&detached);
                    }
                }
                if let (Some(value), Some(target)) = (index.saved.remove(&old), new) {
                    index.saved.insert(target, value);
                }
            }
        }
        Request::Clear => {
            if !dir.exists() {
                return Ok(serde_json::Value::Null);
            }
        }
    }
    index.prune(now, protect_id.as_deref());
    commit(dir, &index)?;
    Ok(serde_json::Value::Null)
}

#[tauri::command]
pub async fn local_history(
    app: tauri::AppHandle,
    request: Request,
) -> Result<serde_json::Value, String> {
    let dir = app
        .path()
        .app_local_data_dir()
        .map_err(|e| e.to_string())?
        .join("history")
        .join("v1");
    tauri::async_runtime::spawn_blocking(move || run(&dir, request))
        .await
        .map_err(|e| e.to_string())?
}
