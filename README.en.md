<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./src/app-icon.png">
  <img src="./src/app-icon-light.png" width="64" alt="">
</picture>

# Mozi

[Website](https://mozi.yunz93.dev/) · [Download](https://github.com/Yunz93/Mozi/releases/latest) · [User guides (中文)](https://mozi.yunz93.dev/#guides) · [中文](./README.md) · [Development guide](docs/development/README.en.md)

Mozi is an open-source Markdown editor for macOS, Windows, and Linux. Start writing right away and Mozi saves a local draft. Open a folder to work with your existing `.md` files, including an Obsidian vault.

**New in [2.4.1](https://github.com/Yunz93/Mozi/releases/tag/v2.4.1)** · Review writing suggestions one at a time, open a board full screen, or try three new publishing templates. Mozi remembers your layout when you return.

<p align="center">
  <img src="./src-tauri/resources/sample-notes/resources/01-live-writing.png" alt="Mozi" width="720">
</p>

## Download

| Platform                                 | Download 2.4.1                                                                          |
| ---------------------------------------- | --------------------------------------------------------------------------------------- |
| macOS · Apple silicon                    | [DMG](https://github.com/Yunz93/Mozi/releases/download/v2.4.1/Mozi_2.4.1_aarch64.dmg)   |
| Windows · x64                            | [EXE](https://github.com/Yunz93/Mozi/releases/download/v2.4.1/Mozi_2.4.1_x64-setup.exe) |
| Linux · x64 (Ubuntu 24.04 or compatible) | [DEB](https://github.com/Yunz93/Mozi/releases/download/v2.4.1/Mozi_2.4.1_amd64.deb)     |

The macOS app and DMG are signed with Developer ID and notarized by Apple. Open the DMG and drag **墨知** to Applications. On Ubuntu, run `sudo apt install ./Mozi_2.4.1_amd64.deb` in the download directory.

[Latest stable release](https://github.com/Yunz93/Mozi/releases/latest) · In-app updates default to stable releases. Enable **Receive beta updates** to try previews.

<details>
<summary>Install the latest stable release from Terminal (optional)</summary>

Review the [installer](scripts/install-macos.sh) first. It clears the download quarantine flag, installs Mozi and launches it.

```bash
curl -fsSL https://raw.githubusercontent.com/Yunz93/Mozi/main/scripts/install-macos.sh | bash
```

</details>

## Command line (2.5 development builds)

Scripts and AI agents can search, read, create and append to local notes without opening a window. Run `mozi search "weekly" --vault ./notes --json` to get matching paths and excerpts. See [setup and examples (中文)](docs/CLI.md). The 2.4.1 downloads above predate the CLI.

## Features

Click the vault name at the bottom left and choose **Import sample notes** to add three notes in Chinese. Start with the [quick guide](./src-tauri/resources/sample-notes/00-快速上手.md), look up a task in the [writing handbook](./src-tauri/resources/sample-notes/01-写作手册.md), or try all six templates on the [sample essay](./src-tauri/resources/sample-notes/02-发布排版示例.md). The illustrations use simulated windows and fictional notes.

### The workspace and startup screens

Mozi uses the macOS or Windows system sans-serif font by default. Warm light and metallic-gray dark themes extend across the sidebar, document, toolbars, and settings. Hover over a toolbar icon to see its name. The vault entry remains at the bottom left, with Settings beside it on the right.

<p>
  <img src="./docs/assets/guide/23-theme-dark.png" alt="metallic-gray workspace and icon-only toolbar" width="800">
</p>

Opening a vault and restoring a workspace use the same theme and fonts.

<p>
  <img src="./docs/assets/guide/25-startup.png" alt="Vault startup screen using the workspace theme" width="800">
</p>

### Local vaults and multiple windows

A vault is a folder of ordinary `.md` files. Manage notes, folders, and attachments in the sidebar, and recover deleted files from the trash. Open another window from the command palette or with `Cmd/Ctrl+Shift+Alt+N` to work with more than one source.

<p>
  <img src="./src-tauri/resources/sample-notes/resources/01-live-writing.png" alt="Demo vault and Live editing" width="800">
</p>

### Live editing and Markdown formatting

Live mode renders Markdown as you write; Reading mode is for reviewing the finished article. Tables, task lists, callouts, footnotes, code highlighting, KaTeX math, and Mermaid diagrams are supported. Use Show plain text in the editor to inspect the Markdown source.

Table input updates the document immediately, with formatting shortcuts, multi-cell copy and paste, row and column moves, and alignment. Code blocks offer language selection and copying; right-click an image to edit its source, description, and dimensions. Links display their labels until the caret enters and reveals the complete Markdown source; an empty label falls back to the URL.

Focus mode makes the editor fullscreen and hides the rest of the workspace; press Esc or F8 to exit, or manage it in **Settings → Editor**. Tasks opens a vertical popover while keeping the document visible.

<p>
  <img src="./docs/assets/guide/20-markdown-reading.png" alt="Code and math in Reading mode" width="800">
</p>

<p>
  <img src="./docs/assets/guide/22-mermaid.png" alt="Mermaid flowchart and sequence diagram" width="800">
</p>

### Tasks and calendar

Use the **Tasks** toolbar button to open a vertical popover with a calendar and task list. Search and filter saved Markdown tasks, or return to their source notes without replacing the editor.

Add a date after a task and save the note to update its schedule:

```markdown
- [ ] Submit proposal @2026-11-10 15:00
- [ ] Organize materials @2026-11-12
- [ ] An unscheduled task
```

Timed tasks remind you when due; date-only tasks appear as all-day entries and default to a 09:00 reminder. Completing or rescheduling a task updates its reminder after saving. Enable system notifications and optional reminders after closing the window in **Settings → Tasks & calendar**; quitting Mozi stops reminders.

On macOS, you can also enable **Sync to macOS Calendar**, grant calendar access, and select a writable calendar. Saved, incomplete tasks with valid dates sync one way to events created by Mozi. Rescheduling updates those events; completing or removing tasks removes them. Calendar edits do not update notes, and turning sync off keeps existing events. Synced events have no additional alerts.

### Slash inserts and command palette

Type `/` on an empty line to insert a table, code fence, callout, task list, or Mermaid diagram. `/3x4` inserts a table directly. Press `Cmd/Ctrl+Shift+P` to find commands such as New window and Locate current file.

<p>
  <img src="./src-tauri/resources/sample-notes/resources/16-slash-menu.png" alt="Slash insert menu" width="800">
</p>

<p>
  <img src="./docs/assets/guide/17-command-palette.png" alt="Command palette" width="800">
</p>

### Wiki links, embeds, and link graph

Use Wiki links, heading links, display aliases, local images, and note-section embeds, along with Obsidian-style highlights and comments. The right sidebar shows the outline, backlinks, outgoing and unresolved links, a neighborhood graph, and related notes.

<p>
  <img src="./src-tauri/resources/sample-notes/resources/19-links.png" alt="Wiki links and link sidebar" width="800">
</p>

### Vault search and local indexing

Switch between keyword, semantic, and hybrid search, then open a result in its source note. Check status, rebuild the index, and exclude paths under **Settings → XiaoZhi Assistant**. Local semantic search requires the model download and a completed index; a compatible embedding endpoint is also an option.

<p>
  <img src="./docs/assets/guide/18-search.png" alt="Search results and source snippets" width="800">
</p>

<p>
  <img src="./docs/assets/guide/07-local-index.png" alt="Local index settings" width="800">
</p>

### XiaoZhi assistant

Search your notes in the sidebar. With an AI provider configured, you can also continue a draft or review suggested edits one at a time.

Use Retrieve only to inspect source snippets, or generate an answer with citations and follow them back to the notes. Retrieve only does not require a generation model. Keyword retrieval uses the local text index; semantic retrieval requires its model and index and can send the query to a configured remote embedding endpoint. Generating an answer requires an AI provider configuration and sends the question and retrieved snippets to the selected model.

<p>
  <img src="./src-tauri/resources/sample-notes/resources/02-vault-retrieval.png" alt="Retrieval results and source navigation" width="800">
</p>

### AI enhancement and Wiki generation

Choose Gemini, OpenAI, DeepSeek, GLM, Kimi, or Xiaomi MiMo for note enhancement, Wiki generation, and vault Q&A. Open **Full-text enhancement** in XiaoZhi Assistant to process the current note with preparation, analysis, and review progress updates, or select text and use the context menu to generate a Wiki. Settings let you choose its save folder and generation prompts. Each provider keeps its own key and model settings, with presets or a custom model ID. Providers with compatible APIs also accept a custom endpoint. Subscription-specific keys require the matching endpoint. Keys are kept in secure local storage.

<p>
  <img src="./docs/assets/guide/12-ai-providers.png" alt="Six AI provider options" width="800">
</p>

### Excalidraw boards

Right-click an empty area or folder in the sidebar to create a board, then use the full-screen button in the upper right to expand the canvas. Both `.excalidraw` and Obsidian `.excalidraw.md` are supported. Embed a board in a note with `![[drawing.excalidraw]]`.

<p>
  <img src="./docs/assets/guide/21-excalidraw.png" alt="Writing workflow on an Excalidraw board" width="800">
</p>

### WeRead note import

Configure a Skill API key under **Settings → Reading notes sync → WeRead**, then choose books to import highlights and thoughts. Merge, skip, or overwrite existing notes; configure folders, local covers, and popular highlights in Settings, where you can also update the Skill. Excerpts stay linked to comments and marked text is highlighted. Missing source context is left as supplied; bookmarks are counted only.

<p>
  <img src="./docs/assets/guide/03-weread-settings.png" alt="WeRead import and Skill update settings" width="800">
</p>

### Publishing templates

Open the sample essay and click **Publish** to compare six templates. Mozi saves your layout automatically. You can copy the formatted article into the WeChat editor without setting up API access. Export HTML from this dialog to use the selected template, or choose **More → Export HTML** to keep the reading view’s styling.

<p>
  <img src="./src-tauri/resources/sample-notes/resources/04-publish-targets.png" alt="Sample essay in the Sky template" width="800">
</p>

### PDF, HTML, and long-image sharing

The top **More actions** menu has icons for **Export PDF**, **Export HTML**, and **Long-image share**. Hover for their names. The image dialog can generate a tall PNG, preview it, save it, copy it, or use system sharing. Exports capture the editor's latest input before rendering.

<p>
  <img src="./docs/assets/guide/14-export.png" alt="PDF, HTML, and long-image actions in the More menu" width="800">
</p>

<p>
  <img src="./docs/assets/guide/15-long-image.png" alt="Generated long-image preview" width="800">
</p>

### WeChat Official Account drafts

After configuring an Official Account, choose WeChat from **Publish**, then review the title, author, digest, cover, and mobile preview. If no cover is set, the first available article image is used; choose, paste, or drop another to replace it. Submission creates a draft for final review and publication on the WeChat platform. Resubmitting can update the existing draft.

<p>
  <img src="./docs/assets/guide/05-wechat-draft.png" alt="WeChat draft and mobile preview" width="800">
</p>

### Simple Blog publishing

Deploy the companion blog, then enter the repository, public site URL, and GitHub token under **Settings → Publishing**. Publishing syncs the article and images and writes back its URL. `status` tracks the writing stage; `is_publish` tracks blog publication. The illustration shows the configuration screen.

<p>
  <img src="./docs/assets/guide/06-simple-blog.png" alt="Simple Blog repository and site settings" width="800">
</p>

### Local images and optional image hosting

Keep images in the vault and reference them with relative paths. For uploads, configure GitHub, S3-compatible storage, Aliyun OSS, Qiniu, or a custom API. Bundled sample images live together in `示例笔记/resources` and are available offline.

<p>
  <img src="./docs/assets/guide/11-image-hosting.png" alt="Local storage and image-hosting options" width="800">
</p>

### Appearance, properties, and shortcuts

Choose the theme, interface language, and UI font under **Settings → Interface**. Pick the default, blue, green, purple, or rose accent, or use the custom color picker beside the presets. Selections, primary buttons, and focus indicators follow the chosen accent.

<p>
  <img src="./docs/assets/guide/08-appearance.png" alt="Appearance settings" width="800">
</p>

Under **Settings → Editor**, choose document, reading, and code fonts and adjust readable line length. The compact Reading properties table aligns with the prose. Turn off Show properties in reading mode to hide it while preserving the note's frontmatter.

<p>
  <img src="./docs/assets/guide/24-reading-properties.png" alt="Compact Reading properties and visibility setting" width="800">
</p>

Set up the new-note frontmatter template under **Settings → Metadata**, including field order for categories, tags, status, Slug, and aliases. Customize keys under **Settings → Shortcuts**.

<p>
  <img src="./docs/assets/guide/09-metadata.png" alt="Note property template" width="800">
</p>

<p>
  <img src="./docs/assets/guide/10-shortcuts.png" alt="Shortcut settings" width="800">
</p>

### App updates

View the installed version and check for GitHub Release updates under **Settings → About**, then follow the prompts to download an installer.

## Keyboard shortcuts

Defaults below; the full list lives in **Settings → Shortcuts**.

| Shortcut                                | Action                                             |
| --------------------------------------- | -------------------------------------------------- |
| `Cmd/Ctrl + S`                          | Save                                               |
| `Cmd/Ctrl + 0`                          | Settings                                           |
| `Cmd/Ctrl + 1` ~ `5`                    | Sidebar / outline / view mode / theme / AI enhance |
| `Cmd + Shift + F`                       | In-file search                                     |
| `Cmd + Shift + S`                       | Sidebar search                                     |
| `Cmd + Shift + B` / `J`                 | Open vault / locate current file                   |
| `Cmd + Shift + E`                       | Export PDF                                         |
| `Cmd/Ctrl + N` / `Cmd/Ctrl + Shift + N` | New note / new folder                              |
| `Cmd/Ctrl + Shift + Alt + N`            | New window (desktop)                               |
| `Cmd/Ctrl + W`                          | Close tab                                          |
| `Cmd/Ctrl + +` / `Cmd/Ctrl + -`         | Zoom UI text in / out                              |
| `Cmd/Ctrl + Shift + 0`                  | Reset UI text size                                 |
| `Cmd/Ctrl + Shift + -`                  | Clean unused attachments                           |
| `Escape`                                | Close search panel, dialog, or menu                |

## Publish to simple-blog

In **Settings → Publishing**, set:

- **Blog repository URL** (`https://github.com/owner/repo`, `git@github.com:owner/repo.git`, or `owner/repo`)
- **Public blog site URL** (used to write back `link` in frontmatter, e.g. `https://your-domain` or `your-app.vercel.app`)
- **GitHub token**: Fine-grained PAT with **Contents: Read and write** on the target repo

On publish, the app saves the note, sets `is_publish: true`, syncs `posts/` and images, rewrites image links to raw URLs, and pushes so Vercel redeploys.

Common frontmatter: `title`, `aliases`, `slug`, `link` (filled after publish), `status` (editorial only, not publish gate), `is_publish`. Empty `title` / `aliases` / `slug` can fall back to file name or title; the repo file name does not change when you edit `slug`.

## Publish to WeChat drafts

Same settings tab: **App ID** and **App Secret** (App Secret stays in secure local storage only). From the toolbar, pick the WeChat channel: confirm title, author, digest, and source URL; use the first article image as the default cover or replace it; local images in the body upload automatically. First publish stores `wechat_draft_media_id`; republishing updates that draft. One account and single-article drafts for now; server-side calls may require allowlisting the outbound IP on the WeChat platform.

## License

[Apache License 2.0](./LICENSE)

## Acknowledgements

Mozi is built on many excellent open-source projects (in no particular order). The tables below list the main runtime dependencies used by the product; full versions and transitive deps live in `package.json` / `package-lock.json` and `src-tauri/Cargo.toml` / `Cargo.lock`.

### Desktop & UI

| Project                                                                                | Role                                        | License           |
| -------------------------------------------------------------------------------------- | ------------------------------------------- | ----------------- |
| [Tauri](https://tauri.app/) (API plus dialog / fs / process / shell / updater plugins) | Desktop shell, filesystem, dialogs, updates | Apache-2.0 OR MIT |
| [React](https://react.dev/)                                                            | UI                                          | MIT               |
| [Zustand](https://github.com/pmndrs/zustand)                                           | App state                                   | MIT               |
| [Vite](https://vitejs.dev/)                                                            | Frontend build                              | MIT               |
| [Tailwind CSS](https://tailwindcss.com/)                                               | Styling                                     | MIT               |
| [Lucide](https://lucide.dev/) (`lucide-react`)                                         | Icons                                       | ISC               |

### Editor

| Project                                                                                               | Role                                                | License |
| ----------------------------------------------------------------------------------------------------- | --------------------------------------------------- | ------- |
| [CodeMirror 6](https://codemirror.net/) (`@codemirror/*`, including Markdown and many code languages) | Live editing, highlighting, selection & decorations | MIT     |
| [Lezer Highlight](https://github.com/lezer-parser/highlight)                                          | Highlight tags                                      | MIT     |
| [@replit/codemirror-lang-csharp](https://github.com/replit/codemirror-lang-csharp)                    | C# language support                                 | MIT     |

### Markdown, preview & drawings

| Project                                                                     | Role                                        | License               |
| --------------------------------------------------------------------------- | ------------------------------------------- | --------------------- |
| [markdown-it](https://github.com/markdown-it/markdown-it)                   | Markdown parsing                            | MIT                   |
| [markdown-it-footnote](https://github.com/markdown-it/markdown-it-footnote) | Footnotes                                   | MIT                   |
| [markdown-it-task-lists](https://github.com/revin/markdown-it-task-lists)   | Task lists                                  | ISC                   |
| [GitHub Markdown CSS](https://github.com/sindresorhus/github-markdown-css)  | Preview base styles                         | MIT                   |
| [Shiki](https://shiki.style/)                                               | Code highlighting                           | MIT                   |
| [KaTeX](https://katex.org/)                                                 | Math                                        | MIT                   |
| [Mermaid](https://mermaid.js.org/)                                          | Diagrams                                    | MIT                   |
| [beautiful-mermaid](https://github.com/lukilabs/beautiful-mermaid)          | Mermaid rendering helpers                   | MIT                   |
| [DOMPurify](https://github.com/cure53/DOMPurify)                            | HTML sanitization                           | MPL-2.0 OR Apache-2.0 |
| [Excalidraw](https://excalidraw.com/) (`@excalidraw/excalidraw`)            | Freehand whiteboard editing & embed preview | MIT                   |
| [lz-string](https://github.com/pieroxy/lz-string)                           | Obsidian drawing compression                | MIT                   |
| [Turndown](https://github.com/mixmark-io/turndown)                          | HTML → Markdown                             | MIT                   |
| [js-yaml](https://github.com/nodeca/js-yaml)                                | YAML frontmatter                            | MIT                   |

### Export, PDF & document rendering

| Project                                                    | Role                  | License    |
| ---------------------------------------------------------- | --------------------- | ---------- |
| [PDF.js](https://mozilla.github.io/pdf.js/) (`pdfjs-dist`) | PDF preview           | Apache-2.0 |
| [html2canvas](https://html2canvas.hertzen.com/)            | Preview rasterization | MIT        |
| [html2pdf.js](https://ekoopmans.github.io/html2pdf.js/)    | HTML → PDF            | MIT        |
| [jsPDF](https://github.com/parallax/jsPDF)                 | PDF generation        | MIT        |

### Knowledge retrieval & optional AI

| Project / service                                                                                         | Role                                         | License / notes   |
| --------------------------------------------------------------------------------------------------------- | -------------------------------------------- | ----------------- |
| [Hugging Face Transformers.js](https://huggingface.co/docs/transformers.js) (`@huggingface/transformers`) | Built-in local embedding                     | Apache-2.0        |
| [Google Gen AI SDK](https://github.com/googleapis/js-genai) (`@google/genai`)                             | Optional Gemini client                       | Apache-2.0        |
| [Google Gemini](https://ai.google.dev/) / [OpenAI](https://openai.com/)-compatible APIs                   | Optional cloud or local (e.g. Ollama) models | Third-party terms |

On the Rust side, Mozi also uses [serde](https://serde.rs/), [reqwest](https://github.com/seanmonstar/reqwest), [uuid](https://github.com/uuid-rs/uuid), and crypto-related crates (such as `chacha20poly1305`, `hmac`, `sha2`) for secure local storage and desktop networking.

If you spot a missing credit, please open an issue or PR.
