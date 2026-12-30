mod vault;

use serde_json::json;
use std::io::{self, ErrorKind, IsTerminal, Read, Write};
use std::process::ExitCode;

const HELP: &str = "\
Mozi — 本地 Markdown 笔记
  mozi search <关键词> [--limit 50]
  mozi read <笔记.md>
  mozi create <笔记.md> [--content <正文>]
  mozi append <笔记.md> [--content <正文>]

通用选项
  --vault <目录>   知识库根目录，默认为当前目录，笔记路径相对于根目录
  --json           成功输出到 stdout，错误输出到 stderr
  -h, --help       显示帮助
  -V, --version    显示版本

搜索匹配文件名或正文，每篇返回一次。创建不覆盖，追加仅支持已有的 UTF-8 笔记，不自动换行。
未传 --content 时从标准输入读取 UTF-8 正文。用 -- 分隔以短横线开头的路径或关键词。";

fn invalid(message: &str) -> io::Error {
    io::Error::new(ErrorKind::InvalidInput, message)
}

// 系统文件关联、普通启动及平台传入的参数继续交给桌面端。
fn is_cli(first: &str) -> bool {
    matches!(
        first,
        "search"
            | "read"
            | "create"
            | "append"
            | "--vault"
            | "--json"
            | "--help"
            | "-h"
            | "--version"
            | "-V"
    )
}

pub(super) fn try_run() -> Option<ExitCode> {
    let args: Vec<_> = std::env::args_os().skip(1).collect();
    let json_output = args
        .iter()
        .take_while(|s| *s != "--")
        .any(|s| s == "--json");
    if !json_output && !is_cli(args.first()?.to_str()?) {
        return None;
    }
    let result = args
        .into_iter()
        .map(|arg| arg.into_string())
        .collect::<Result<Vec<_>, _>>()
        .map_err(|_| invalid("命令参数必须为 UTF-8"))
        .and_then(|args| execute(&args, json_output))
        .and_then(|output| io::stdout().lock().write_all(output.as_bytes()));

    let Err(error) = result else {
        return Some(ExitCode::SUCCESS);
    };
    let (code, kind) = match error.kind() {
        ErrorKind::InvalidInput => (2, "invalid_argument"),
        ErrorKind::NotFound => (3, "not_found"),
        ErrorKind::AlreadyExists => (4, "already_exists"),
        _ => (1, "io_error"),
    };
    let message = if json_output {
        json!({"error": {"code": kind, "message": error.to_string()}}).to_string()
    } else {
        format!("mozi: {error}")
    };
    let _ = writeln!(io::stderr().lock(), "{message}");
    Some(ExitCode::from(code))
}

fn execute(args: &[String], json_output: bool) -> io::Result<String> {
    let mut args = args.iter().map(String::as_str);
    let (mut root, mut content, mut limit) = (None, None, None);
    let mut positional = Vec::new();
    while let Some(word) = args.next() {
        match word {
            "--json" => continue,
            "--" => {
                positional.extend(args);
                break;
            }
            "--help" | "-h" => {
                return Ok(if json_output {
                    format!("{}\n", json!({"help": HELP}))
                } else {
                    format!("{HELP}\n")
                })
            }
            "--version" | "-V" => {
                let version = env!("CARGO_PKG_VERSION");
                return Ok(if json_output {
                    format!("{}\n", json!({"version": version}))
                } else {
                    format!("mozi {version}\n")
                });
            }
            "--vault" | "--content" | "--limit" => {
                let slot = match word {
                    "--vault" => &mut root,
                    "--content" => &mut content,
                    _ => &mut limit,
                };
                if slot.is_some() {
                    return Err(invalid(&format!("重复选项 {word}")));
                }
                let value = args
                    .next()
                    .filter(|s| {
                        !s.starts_with("--") || (word == "--content" && s.starts_with("---"))
                    })
                    .ok_or_else(|| invalid(&format!("{word} 缺少参数")))?;
                *slot = Some(value);
            }
            flag if flag.starts_with('-') => return Err(invalid(&format!("未知选项 {flag}"))),
            _ => positional.push(word),
        }
    }

    let &[command, target] = positional.as_slice() else {
        return Err(invalid("需要命令和一个参数，请运行 mozi --help"));
    };
    if content.is_some() && !matches!(command, "create" | "append") {
        return Err(invalid("--content 仅适用于 create 和 append"));
    }
    if limit.is_some() && command != "search" {
        return Err(invalid("--limit 仅适用于 search"));
    }
    let root = root.unwrap_or(".");
    if root.is_empty() || target.trim().is_empty() {
        return Err(invalid("目录、笔记路径或关键词不能为空"));
    }
    match command {
        "search" => {
            let limit = limit
                .unwrap_or("50")
                .parse::<usize>()
                .ok()
                .filter(|n| (1..=1000).contains(n))
                .ok_or_else(|| invalid("--limit 必须为 1 到 1000 的整数"))?;
            vault::search(root, target, limit, json_output)
        }
        "read" => {
            let note = vault::note_path(root, target, false)?;
            let content = std::fs::read_to_string(note)?;
            Ok(if json_output {
                format!("{}\n", json!({"path": target, "content": content}))
            } else {
                content
            })
        }
        "create" | "append" => {
            let body = match content {
                Some(text) => text.to_owned(),
                None if io::stdin().is_terminal() => {
                    return Err(invalid("请传入 --content 或通过标准输入提供正文"));
                }
                None => {
                    let mut text = String::new();
                    io::stdin().read_to_string(&mut text)?;
                    if text.is_empty() {
                        return Err(invalid("标准输入为空，创建空笔记可指定 --content ''"));
                    }
                    text
                }
            };
            // 管道可能长时间等待，收完输入后再校验路径并立即写入。
            let create = command == "create";
            let note = vault::note_path(root, target, create)?;
            vault::write(&note, &body, create)?;
            Ok(if json_output {
                format!("{}\n", json!({"path": target, "bytes": body.len()}))
            } else {
                format!("{target}\n")
            })
        }
        _ => Err(invalid("未知命令，请运行 mozi --help")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn leaves_desktop_launches_alone() {
        for arg in [
            "read.md",
            "./search.md",
            "file:///a.md",
            "-psn_0_123",
            "C:\\note.md",
        ] {
            assert!(!is_cli(arg));
        }
    }
}
