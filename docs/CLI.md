# 墨知 CLI（2.5 开发版）

命令直接读写磁盘上的 Markdown 笔记，不启动编辑器，也不需要 AI 密钥。桌面端尚未保存的修改对 CLI 不可见。为避免保存冲突，请勿同时在编辑器和脚本中修改同一篇笔记。

## 找到命令

CLI 和桌面端共用一个可执行文件。先运行 `--version` 核对版本，再用 `--help` 查看用法。2.4.1 及更早的桌面程序不识别这些命令。

- **macOS** 安装 2.5 后，可在当前终端定义 `mozi() { "/Applications/墨知.app/Contents/MacOS/app" "$@"; }`。独立脚本或 Agent 可直接使用这个可执行文件的完整路径。
- **Linux** 安装 2.5 的 deb 包后使用 `mozi`。
- **Windows** 通过安装目录内的 `app.exe` 调用。脚本应捕获标准输出、标准错误并等待进程退出。下方 Python 示例适用于三个平台。
- **从源码运行** 在仓库根目录执行以下命令。Windows 的调试程序为 `src-tauri\target\debug\app.exe`。

```sh
cargo build --locked --manifest-path src-tauri/Cargo.toml
MOZI="$PWD/src-tauri/target/debug/app"
mozi() { "$MOZI" "$@"; }
mozi --version
```

## 在知识库中工作

默认根目录是调用进程的当前目录。可用 `--vault` 指定已有的知识库目录。以下示例在临时目录创建笔记，支持带空格的中文文件名。

```sh
vault=$(mktemp -d)
printf '# 周报\n' | mozi create '周报 01.md' --vault "$vault" --json
printf '\n- 已完成验收\n' | mozi append '周报 01.md' --vault "$vault" --json
mozi search '验收' --limit 10 --vault "$vault" --json
mozi read '周报 01.md' --vault "$vault" --json
```

- `search` 递归搜索文件名和正文，按目录内文件名顺序遍历，忽略大小写，按字面匹配。跳过以点开头的文件和目录（含默认回收站）、链接、画板和 `node_modules`。不读取桌面端的自定义排除设置。每篇最多返回一次，默认上限 50 篇，`--limit` 允许 1 到 1000。
- `read` 返回完整 UTF-8 正文。省略 `--json` 时保持原有换行，方便管道处理。
- `create` 需要父目录已存在。如果笔记已存在，命令会报错并保留原内容。
- `append` 只追加到已有的 UTF-8 笔记，保留原有 BOM 和换行，新增换行由调用方提供。写入前会校验全文。若编码无效（如 GBK 或带 BOM 的 UTF-16），命令返回 `io_error`，原文件保持不变。请先确认原编码并转成 UTF-8 再追加。重复执行会再次追加，遇到异常请先读回核对。

读写时使用相对于知识库的 `.md` 或 `.markdown` 路径。不接受绝对路径、`..`、隐藏路径、符号链接和 `.excalidraw.md` 画板。以短横线开头的参数可放在 `--` 之后，例如 `mozi read --json -- -draft.md`。

两个写入命令均可用 `--content '正文'` 传入短文本。多行或敏感内容建议通过标准输入传入 UTF-8 字节，避免正文出现在进程参数中。写完后关闭输入流。创建空笔记请明确提供 `--content ''`。

## 脚本接口

传入 `--json` 时，成功只向 stdout 写入一个 JSON 对象，失败只向 stderr 写入一个错误对象。上面搜索命令的结果如下。正文命中时 `line` 从 1 开始，预览最多 180 个字符。文件名命中时优先返回文件名，`line` 为 `null`。还有更多匹配时 `truncated` 为 `true`。

```json
{
  "results": [{ "path": "周报 01.md", "line": 3, "preview": "- 已完成验收" }],
  "truncated": false
}
```

读取结果包含 `path` 和 `content`。创建和追加结果包含 `path` 和本次写入的 UTF-8 字节数 `bytes`。失败时根据退出码或 `error.code` 判断原因，`error.message` 提供可读的错误信息。

| 退出码 | error.code         | 含义                     |
| ------ | ------------------ | ------------------------ |
| 0      | 无                 | 成功，含搜索结果为空     |
| 1      | `io_error`         | 读写、权限或编码错误     |
| 2      | `invalid_argument` | 参数或笔记路径不符合要求 |
| 3      | `not_found`        | 目录或笔记不存在         |
| 4      | `already_exists`   | 创建时目标已存在         |

Python 调用时把可执行文件和知识库目录分别作为两个参数传给脚本。将 `--json` 放在命令前，拼错子命令也会返回结构化错误。

```python
import json
import subprocess
import sys

exe, vault = sys.argv[1:]
result = subprocess.run(
    [exe, "--json", "--vault", vault, "search", "验收"],
    capture_output=True,
    timeout=30,
)
if result.returncode:
    raise SystemExit(json.loads(result.stderr)["error"])
for hit in json.loads(result.stdout)["results"]:
    print(hit["path"], hit["line"], hit["preview"])
```
