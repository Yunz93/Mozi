# 墨知 开发文档

[English](README.en.md) · [返回主页](../../README.md)

## 技术栈

- 桌面框架: [Tauri 2](https://tauri.app/)
- 前端: [React 19](https://react.dev/) + [TypeScript](https://www.typescriptlang.org/)
- 构建工具: [Vite](https://vitejs.dev/)
- 状态管理: [Zustand](https://zustand-demo.pmnd.rs/)
- Markdown 渲染: [markdown-it](https://github.com/markdown-it/markdown-it)
- 代码高亮: [Shiki](https://shiki.style/)
- 数学公式: [KaTeX](https://katex.org/)
- 图表: [beautiful-mermaid](https://github.com/lukilabs/beautiful-mermaid)（Mermaid 语法，常见类型）+ [Mermaid](https://mermaid.js.org/)（其余类型回退）
- 画板: [Excalidraw](https://excalidraw.com/)（`.excalidraw` 与 Obsidian `.excalidraw.md` 编辑、笔记内嵌预览；Obsidian 默认 `compressed-json` 使用 LZ-String；字体经 Vite 插件自托管到 `public/fonts`，`EXCALIDRAW_ASSET_PATH=/`）
- AI: [Google Gemini API](https://ai.google.dev/) / [OpenAI API](https://platform.openai.com/)

## 环境要求

发布包支持 macOS 和 Windows；Linux 的 Debian 构建与桌面回归由 CI 验证。
跨平台驱动、25 项交互用例和云端虚拟机验收见[桌面验收方案](../testing/desktop-acceptance.md)。

### 通用要求

- Node.js 22（与 CI 一致）
- Rust stable
- npm 9+

### 平台依赖

#### macOS

```bash
xcode-select --install
```

## 快速开始

### 1. 克隆仓库

```bash
git clone https://github.com/Yunz93/Mozi.git
cd Mozi
```

### 2. 安装依赖

```bash
npm install
```

### 3. 配置 AI（可选）

可在应用设置页填写 Gemini 或 OpenAI API Key，或在本地准备环境变量：

```env
GEMINI_API_KEY=your_api_key_here
```

也支持 OpenAI 兼容 API，可在设置页配置 Base URL 和 Key。

### 4. 启动开发模式

```bash
npm run tauri:dev
```

## 构建

### Web 构建

```bash
npm run build
```

### 桌面应用构建

```bash
npm run tauri:build
```

构建产物默认位于 `src-tauri/target/release/bundle/`。

### GitHub Tag 自动构建

仓库已配置 GitHub Actions 发布流程，推送 `v` 前缀标签后会自动构建并上传 macOS / Windows / Linux x64 安装包。Linux 复用 `tauri.linux.conf.json` 构建并签名 `.deb`，校验包信息、桌面启动器与 Markdown 文件关联后，上传包及 `.deb.sig` 到同一 Release，再保留 macOS / Windows 条目并向 `latest.json` 合并 `linux-x86_64-deb` 更新条目，按安装包类型匹配。Linux 安装通过 Tauri updater 调用系统包管理器，需要管理员授权。

**默认发布 beta 验证版。** 用户未明确要求「发布正式版本」时，使用下一计划正式版本的 `-beta.N` 标签；`N` 从 1 递增，先查询远程标签，不能覆盖或移动已有标签。例如计划下一正式版本为 `2.3.6`：

```bash
git ls-remote --tags origin 'v2.3.6-beta.*'
# 确认未占用后使用下一个序号，以下以首次验证为例。
git tag v2.3.6-beta.1
git push origin v2.3.6-beta.1
```

beta 会标记为 GitHub Pre-release，不成为 Latest。准备正式版时，先整合同一版本下已发布的 Beta 说明，将整合稿提交到 `.github/release-body.md`，再打正式标签。具体步骤见[发布验收清单](../release/UPDATER.md#per-release-checklist)。只有用户明确要求发布正式版本，才使用无后缀标签：

```bash
git tag v2.3.6
git push origin v2.3.6
```

CI 会自动将 `package.json`、`src-tauri/tauri.conf.json` 和 `src-tauri/Cargo.toml` 的版本号同步为当前 tag 对应版本，再执行 Tauri 打包和 GitHub Release 上传。

Release 的手动 macOS 补包仅用于已有 Beta 标签。正式版构建失败时，在原始标签的运行记录中重试失败的任务，不移动标签或单独上传安装包。

手动补包默认仍使用托管 runner。只有得到本机所有者明确授权后，才可选择 `build_runner=local-once`，注册带 `mozi-release-once` 标签的 macOS Arm64 一次性 runner；执行一次任务后应确认其已注销。本机模式跳过 Rust 缓存上传，使用独立的 runner 工作目录；不得复用托管 runner 标签或在原项目检出目录执行 CI。

本机模式也禁用 npm 缓存上传，并应设置独立的 npm 缓存及临时目录。该模式仅支持 Apple ad-hoc 签名与应用更新签名；若已配置 Apple 证书或公证私钥，会在签名准备前停止，需改用托管 runner，防止改变本机钥匙串或落地 Apple 私钥。任务结束后核对 runner 注销，清空本次临时凭据内容；不触碰原有证书和用户缓存。

macOS 一键安装脚本 `scripts/install-macos.sh` 只从正式版渠道下载安装包、执行 `xattr -cr` 并安装到 `/Applications`；默认使用 `releases/latest`，`RELEASE_TAG` 也只接受正式版标签。各平台应用内更新默认读取正式版的 `releases/latest/download/latest.json`。软件更新中的「接收 Beta 更新」默认关闭，主动开启后才从已发布的正式版与 beta 中按语义版本选择更新，并使用对应标签的签名产物；关闭后只检查正式版，不自动降级已安装的 Beta。beta 也可从对应预发布页面手动下载安装包验证，其 `latest.json` 不能替换正式版更新源。

### macOS 签名与公证

在包含新版 [Release 工作流](../../.github/workflows/release.yml) 的提交上推送获准的正式标签 `vX.Y.Z`。工作流先暂存三个平台的构建，再自动调用 `main` 上的 [Notarize Mozi for macOS](../../.github/workflows/notarize-macos.yml)，核对构建来源、标签、摘要和更新签名。Apple 凭据只在 `main` 的 `macos-release` 环境中使用。

应用和 DMG 分别完成签名、公证、票据装订和 Gatekeeper 检查，更新包使用原 Tauri 密钥重新签名。三个平台的更新签名和草稿内八个附件的摘要全部通过后才公开。检查失败时保留上一正式版。无需另行触发签名。手动公证入口仅为复核已发布的最新版本生成构件。

## Release 校验

项目已提供 release 冒烟检查脚本：

```bash
npm run smoke:release
```

配套检查清单见 [RELEASE_SMOKE_TEST.md](../release/SMOKE_TEST.md)。

## 开发说明

- 默认主题为暗色模式
- `.trash` 为应用内部回收站目录，不应手动编辑
- 预览层支持 wiki link、heading link、block ref 与附件解析
- Mermaid 图表优先由 beautiful-mermaid 渲染（flowchart、state、sequence、class、ER、xychart-beta）；pie、gantt 等其余类型回退到官方 Mermaid
- 设置页支持分别配置界面字体、编辑字体、预览字体和代码字体
- 各字体设置默认跟随系统，可选择已安装的字体
- 支持外部文件变更监听，如果文件在外部被修改且无未保存编辑，会自动重新加载

## 链接与历史一致性约束

- Wiki 链接的自动重写与导航共用 `resolveWikiLinkFile`，重写后需仍能定位原目标；移动引用笔记自身时也要核对显式相对路径。
- 问库历史在桌面端通过 `merge_ask_vault_history` 持锁完成读取、合并和原子替换，不能用前端完整快照直接覆盖跨窗口历史。
- 写失败后保留本地副本；重启恢复时先合并同库未落盘记录，再更新备份。历史按时间排序、按唯一 ID 去重后保留最新 50 条。
- Release 工作流的外部 Action 固定到完整提交号；调整版本时同时核对上游来源并运行签名配置与发布冒烟检查。

## 编辑与预览性能约束

- 基础代码块与列表装饰按带缓冲的视口范围计算，后台语法推进不能反复扫描整篇文档。
- 单栏编辑、阅读切换保持窗格宽度稳定；隐藏编辑器保留最近的编辑配置，真正切换源码开关时才重配。
- 保留预览仅缓存当前文档，内容、主题、高亮器或排版选项变化时必须更新；重复激活不重写相同标题属性，也不清空已就绪图表。
- 调整侧栏宽度时采用紧凑正文预算，只为实际显示的大纲预留空间；窗口缩小不覆盖用户保存的宽度偏好。
- 滚动性能验证必须加载主程序完整样式，并确认容器高度、可见高度和实际滚动距离，使用同一 Tauri 运行时复测。

## 测试与质量门禁

```bash
npm test                 # 全量单测
npm run test:coverage    # 覆盖率（CI 硬门禁，见 vitest thresholds）
npm run test:retrieval-eval  # 知识层关键词检索评测集
```

检索评测夹具位于 `docs/fixtures/retrieval-eval/`：

- `vault/`：小型示例知识库（与 `src-tauri/resources/sample-notes` 对齐）
- `queries.json`：query → 期望笔记 path；`minHitRate` 控制通过线

扩展评测时优先补 query，避免改产品逻辑去「凑」命中率。

## 贡献

欢迎提交 Issue 和 Pull Request。提交前建议至少执行：

```bash
npm run lint
npm run typecheck
npm test
npm run test:coverage
npm run test:retrieval-eval
npm run build
npm run smoke:release
```
