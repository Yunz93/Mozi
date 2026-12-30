use serde_json::{json, Value};
use std::{
    fs,
    io::Write,
    path::Path,
    process::{Command, Output, Stdio},
};
use tempfile::tempdir;

fn run(root: &Path, args: &[&str], input: &[u8]) -> Output {
    let mut child = Command::new(env!("CARGO_BIN_EXE_app"))
        .current_dir(root)
        .args(args)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    child.stdin.take().unwrap().write_all(input).unwrap();
    child.wait_with_output().unwrap()
}

fn success(output: Output) -> Value {
    assert!(
        output.status.success() && output.stderr.is_empty(),
        "{output:?}"
    );
    serde_json::from_slice(&output.stdout).unwrap()
}

fn failure(output: Output, status: i32, code: &str) {
    assert_eq!(output.status.code(), Some(status), "{output:?}");
    assert!(output.stdout.is_empty());
    let value: Value = serde_json::from_slice(&output.stderr).unwrap();
    assert_eq!(value["error"]["code"], code);
    assert!(value["error"]["message"].is_string());
}

#[test]
fn help_and_version_can_run_without_a_vault() {
    let root = tempdir().unwrap();
    let version = success(run(root.path(), &["--version", "--json"], b""));
    assert_eq!(version["version"], env!("CARGO_PKG_VERSION"));
    let help = run(root.path(), &["--help"], b"");
    assert!(help.status.success());
    assert!(String::from_utf8(help.stdout)
        .unwrap()
        .contains("mozi append"));
}

#[test]
fn round_trip_preserves_utf8_whitespace_and_explicit_vault() {
    let dir = tempdir().unwrap();
    let root = dir.path();
    fs::create_dir_all(root.join("知识库/笔记")).unwrap();
    let path = "笔记/周报 1.markdown";
    let initial = "---\ntags: [todo]\n---\n\n# 工作\r\n";
    let result = success(run(
        root,
        &["create", path, "--vault", "知识库", "--json"],
        initial.as_bytes(),
    ));
    assert_eq!(result, json!({"path":path, "bytes":initial.len()}));
    let extra = " 完成 ✅";
    let result = success(run(
        root,
        &[
            "--vault",
            "知识库",
            "append",
            path,
            "--content",
            extra,
            "--json",
        ],
        b"",
    ));
    assert_eq!(result["bytes"], extra.len());
    let expected = format!("{initial}{extra}");
    let result = success(run(
        root,
        &["read", path, "--vault", "知识库", "--json"],
        b"",
    ));
    assert_eq!(result, json!({"path":path, "content":expected}));
    let plain = run(&root.join("知识库"), &["read", path], b"");
    assert_eq!(plain.stdout, expected.as_bytes());
}

#[test]
fn creation_never_clobbers_and_append_never_creates() {
    let dir = tempdir().unwrap();
    let root = dir.path();
    fs::write(root.join("note.md"), "保留").unwrap();
    failure(
        run(
            root,
            &["create", "note.md", "--json", "--content", "覆盖"],
            b"",
        ),
        4,
        "already_exists",
    );
    assert_eq!(fs::read_to_string(root.join("note.md")).unwrap(), "保留");
    failure(
        run(
            root,
            &["append", "missing.md", "--json", "--content", "内容"],
            b"",
        ),
        3,
        "not_found",
    );
    assert!(!root.join("missing.md").exists());
    failure(
        run(root, &["create", "invalid.md", "--json"], &[0xff]),
        1,
        "io_error",
    );
    assert!(!root.join("invalid.md").exists());
}

#[test]
fn append_rejects_invalid_utf8_without_changing_any_bytes() {
    let dir = tempdir().unwrap();
    let note = dir.path().join("note.md");
    // 分别覆盖 GBK 中文、带 BOM 的 UTF-16、长行末尾的非法字节和截断的多字节字符。
    let mut long_line = vec![b'A'; 1_000_000];
    long_line.push(0xff);
    for original in [
        vec![0xd6, 0xd0, 0xce, 0xc4],
        vec![0xff, 0xfe, 0x2d, 0x4e],
        long_line,
        vec![b'a', 0xe4, 0xb8],
    ] {
        fs::write(&note, &original).unwrap();
        let result = run(
            dir.path(),
            &["append", "note.md", "--json"],
            "追加".as_bytes(),
        );
        assert!(
            fs::read(&note).unwrap() == original,
            "拒绝追加时原文件被修改"
        );
        assert!(String::from_utf8_lossy(&result.stderr).contains("UTF-8"));
        failure(result, 1, "io_error");
    }
}

#[test]
fn append_preserves_empty_files_bom_and_split_utf8_characters() {
    let dir = tempdir().unwrap();
    let note = dir.path().join("note.md");
    // 让四字节字符跨越读取缓冲区边界。
    let long_line = format!("{}🌏中文\r\n", "A".repeat(64 * 1024 - 1));
    for original in ["", "\u{feff}正文\r\n", &long_line] {
        fs::write(&note, original).unwrap();
        let result = success(run(
            dir.path(),
            &["append", "note.md", "--json", "--content", "追加"],
            b"",
        ));
        assert_eq!(result["bytes"], "追加".len());
        assert_eq!(
            fs::read_to_string(&note).unwrap(),
            format!("{original}追加")
        );
    }
}

#[test]
fn search_has_stable_order_line_numbers_and_limits() {
    let dir = tempdir().unwrap();
    let root = dir.path();
    for subdir in [".trash", ".obsidian", "node_modules", "sub"] {
        fs::create_dir(root.join(subdir)).unwrap();
        fs::write(root.join(subdir).join("a.MD"), "开头\n中文 MoZi\nmozi").unwrap();
    }
    for file in [
        ".hidden.md",
        "other.txt",
        "drawing.excalidraw.md",
        "Mozi.markdown",
    ] {
        fs::write(root.join(file), "mozi").unwrap();
    }
    let results = success(run(root, &["search", "MOZI", "--json"], b""));
    assert_eq!(
        results,
        json!({"results":[
        {"path":"Mozi.markdown","line":null,"preview":"Mozi.markdown"},
        {"path":Path::new("sub").join("a.MD"),"line":2,"preview":"中文 MoZi"}
    ],"truncated":false})
    );
    let limited = success(run(
        root,
        &["--json", "search", "mozi", "--limit", "1"],
        b"",
    ));
    assert_eq!(limited["results"].as_array().unwrap().len(), 1);
    assert_eq!(limited["truncated"], true);
    let empty = success(run(root, &["search", "不存在", "--json"], b""));
    assert_eq!(empty, json!({"results":[], "truncated":false}));
}

#[test]
fn rejects_invalid_arguments_and_paths_before_writing() {
    let dir = tempdir().unwrap();
    let root = dir.path();
    let absolute = root.join("outside.md");
    for args in [
        vec!["create", "../outside.md", "--content", "x"],
        vec!["create", absolute.to_str().unwrap(), "--content", "x"],
        vec!["create", ".hidden.md", "--content", "x"],
        vec!["create", "file.txt", "--content", "x"],
        vec!["create", "a.excalidraw.md", "--content", "x"],
        vec!["create", "note.md", "--content", "--json"],
        vec!["create", "note.md", "--unknown"],
        vec!["append", "note.md", "--limit", "1"],
        vec!["search", "x", "--limit", "0"],
        vec!["search", ""],
        vec!["read"],
        vec!["unknown", "note.md"],
    ] {
        let mut command = args;
        command.push("--json");
        failure(run(root, &command, b""), 2, "invalid_argument");
    }
    assert_eq!(fs::read_dir(root).unwrap().count(), 0);
}

#[cfg(unix)]
#[test]
fn links_cannot_redirect_note_operations() {
    use std::os::unix::fs::symlink;
    let dir = tempdir().unwrap();
    let root = dir.path();
    let outside = tempdir().unwrap();
    let note = outside.path().join("secret.md");
    fs::write(&note, "secret").unwrap();
    symlink(&note, root.join("link.md")).unwrap();
    symlink(outside.path(), root.join("sub")).unwrap();
    let found = success(run(root, &["search", "secret", "--json"], b""));
    assert_eq!(found["results"], json!([]));
    failure(
        run(root, &["read", "link.md", "--json"], b""),
        2,
        "invalid_argument",
    );
    failure(
        run(
            root,
            &["create", "sub/new.md", "--content", "x", "--json"],
            b"",
        ),
        2,
        "invalid_argument",
    );
    fs::hard_link(&note, root.join("hard.md")).unwrap();
    for name in ["sub/secret.md", "link.md", "hard.md"] {
        failure(
            run(root, &["append", name, "--content", "x", "--json"], b""),
            2,
            "invalid_argument",
        );
    }
    assert_eq!(fs::read_to_string(note).unwrap(), "secret");
    assert!(!outside.path().join("new.md").exists());
}
