use super::invalid;
use serde::Serialize;
use std::{
    fs::{self, File, OpenOptions},
    io::{self, BufRead, BufReader, ErrorKind, Read, Write},
    path::{Component, Path, PathBuf},
};
use walkdir::WalkDir;

fn vault_root(root: &str) -> io::Result<PathBuf> {
    let root = fs::canonicalize(root)?;
    if !root.is_dir() {
        return Err(invalid("--vault 必须指向已有目录"));
    }
    Ok(root)
}

fn is_note(name: &str) -> bool {
    let name = name.to_ascii_lowercase();
    (name.ends_with(".md") || name.ends_with(".markdown")) && !name.ends_with(".excalidraw.md")
}

// 逐段检查，避免通过隐藏目录、上级目录或链接操作知识库以外的文件。
pub(super) fn note_path(root: &str, target: &str, create: bool) -> io::Result<PathBuf> {
    let relative = Path::new(target);
    if !is_note(target) {
        return Err(invalid("笔记路径必须以 .md 或 .markdown 结尾，画板除外"));
    }
    let mut path = vault_root(root)?;
    let mut parts = relative.components().peekable();
    while let Some(part) = parts.next() {
        let name = match part {
            Component::CurDir => continue,
            Component::Normal(name) => name,
            _ => return Err(invalid("请使用知识库内的相对路径，不能包含 ..")),
        };
        let text = name.to_string_lossy();
        if text.starts_with('.') || (cfg!(windows) && text.contains(':')) {
            return Err(invalid("不支持隐藏文件、隐藏目录或数据流"));
        }
        path.push(name);
        let last = parts.peek().is_none();
        if create && last {
            // 最后一段由 create_new 排他创建，已有文件（包括链接）一律失败。
            break;
        }
        let meta = fs::symlink_metadata(&path)?;
        if is_link(&meta) || (last && !meta.is_file()) || (!last && !meta.is_dir()) {
            return Err(invalid("笔记必须是普通文件，路径不能经过链接"));
        }
    }
    Ok(path)
}

fn is_link(meta: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        // Windows 目录联接也属于重解析点。
        meta.file_attributes() & 0x400 != 0
    }
    #[cfg(not(windows))]
    {
        meta.is_symlink()
    }
}

// 分块校验，避免为含超长内嵌图片的笔记分配整篇正文大小的缓冲区。
fn validate_append_encoding(file: &mut File) -> io::Result<()> {
    let mut buffer = [0u8; 64 * 1024];
    let mut pending = 0;
    loop {
        let count = match file.read(&mut buffer[pending..]) {
            Err(err) if err.kind() == ErrorKind::Interrupted => continue,
            result => result?,
        };
        let end = pending + count;
        match std::str::from_utf8(&buffer[..end]) {
            Ok(_) if count == 0 => return Ok(()),
            Ok(_) => pending = 0,
            Err(err) if count > 0 && err.error_len().is_none() => {
                // 块尾可能只读到一个字符的前几个字节，留到下一块一起校验。
                buffer.copy_within(err.valid_up_to()..end, 0);
                pending = end - err.valid_up_to();
            }
            Err(_) => {
                return Err(io::Error::new(
                    ErrorKind::InvalidData,
                    "原笔记不是有效的 UTF-8，未追加内容。请先将笔记转换为 UTF-8。",
                ));
            }
        }
    }
}

pub(super) fn write(path: &Path, body: &str, create: bool) -> io::Result<()> {
    let mut options = OpenOptions::new();
    if create {
        options.write(true).create_new(true);
    } else {
        options.read(true).append(true);
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.custom_flags(libc::O_NOFOLLOW);
    }
    let mut file = options.open(path)?;
    #[cfg(unix)]
    if !create {
        use std::os::unix::fs::MetadataExt;
        if file.metadata()?.nlink() > 1 {
            return Err(invalid("不能追加到存在多个硬链接的笔记"));
        }
    }
    if !create {
        // 在同一文件句柄上先校验再追加，校验失败不写入任何字节。
        validate_append_encoding(&mut file)?;
    }
    file.write_all(body.as_bytes())?;
    file.sync_data()
}

#[derive(Serialize)]
struct Hit {
    path: String,
    line: Option<usize>,
    preview: String,
}

fn first_match(path: &Path, keyword: &str) -> io::Result<Option<(usize, String)>> {
    for (index, line) in BufReader::new(File::open(path)?).lines().enumerate() {
        let line = line?;
        let folded = line.to_lowercase();
        if let Some(offset) = folded.find(keyword) {
            let start = folded[..offset].chars().count().saturating_sub(60);
            return Ok(Some((
                index + 1,
                line.chars().skip(start).take(180).collect(),
            )));
        }
    }
    Ok(None)
}

pub(super) fn search(
    root: &str,
    query: &str,
    limit: usize,
    json_output: bool,
) -> io::Result<String> {
    let root = vault_root(root)?;
    let keyword = query.to_lowercase();
    let mut results = Vec::new();
    let mut truncated = false;
    let mut entries = WalkDir::new(&root).sort_by_file_name().into_iter();
    while let Some(entry) = entries.next() {
        let entry = entry?;
        if entry.depth() == 0 {
            continue;
        }
        #[cfg(windows)]
        let link = is_link(&entry.metadata()?);
        #[cfg(not(windows))]
        let link = entry.path_is_symlink();
        let filename = entry.file_name().to_str().unwrap_or_default();
        if link || filename.is_empty() || filename.starts_with('.') || filename == "node_modules" {
            if entry.file_type().is_dir() {
                entries.skip_current_dir();
            }
            continue;
        }
        if !entry.file_type().is_file() || !is_note(filename) {
            continue;
        }
        let (line, preview) = if filename.to_lowercase().contains(&keyword) {
            (None, filename.to_owned())
        } else if let Some((line, preview)) =
            first_match(entry.path(), &keyword).map_err(|error| {
                io::Error::new(error.kind(), format!("{}: {error}", entry.path().display()))
            })?
        {
            (Some(line), preview)
        } else {
            continue;
        };
        if results.len() == limit {
            truncated = true;
            break;
        }
        let relative = entry
            .path()
            .strip_prefix(&root)
            .map_err(|_| invalid("搜索路径超出知识库"))?;
        results.push(Hit {
            path: relative.to_string_lossy().into_owned(),
            line,
            preview,
        });
    }
    if json_output {
        let output = serde_json::json!({"results": results, "truncated": truncated});
        Ok(format!("{output}\n"))
    } else {
        let mut output = String::new();
        for hit in results {
            if let Some(line) = hit.line {
                output.push_str(&format!("{}:{line}: {}\n", hit.path, hit.preview));
            } else {
                output.push_str(&format!("{}\n", hit.path));
            }
        }
        Ok(output)
    }
}
