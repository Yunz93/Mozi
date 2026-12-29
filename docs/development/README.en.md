# Mozi Development Guide

[中文](README.md) · [Back to README](../../README.en.md)

## Tech Stack

- Desktop framework: [Tauri 2](https://tauri.app/)
- Frontend: [React 19](https://react.dev/) + [TypeScript](https://www.typescriptlang.org/)
- Build tool: [Vite](https://vitejs.dev/)
- State management: [Zustand](https://zustand-demo.pmnd.rs/)
- Markdown rendering: [markdown-it](https://github.com/markdown-it/markdown-it)
- Syntax highlighting: [Shiki](https://shiki.style/)
- Math rendering: [KaTeX](https://katex.org/)
- Diagrams: [beautiful-mermaid](https://github.com/lukilabs/beautiful-mermaid) (common Mermaid syntax) + [Mermaid](https://mermaid.js.org/) (fallback for other types)
- Drawings: [Excalidraw](https://excalidraw.com/) (`.excalidraw` and Obsidian `.excalidraw.md` editing and in-note embed preview, including LZ-String `compressed-json`; fonts self-hosted to `public/fonts` via Vite plugin with `EXCALIDRAW_ASSET_PATH=/`)
- AI: [Google Gemini API](https://ai.google.dev/) / [OpenAI API](https://platform.openai.com/)

## Requirements

Release packages support macOS and Windows; CI validates the Linux Debian build and desktop regressions.
See [desktop acceptance](../testing/desktop-acceptance.md) for the cloud VM matrix, drivers and 25 interaction scenarios.

### Common

- Node.js 22 (matching CI)
- Rust stable
- npm 9+

### Platform Dependencies

#### macOS

```bash
xcode-select --install
```

## Getting Started

### 1. Clone the repository

```bash
git clone https://github.com/Yunz93/Mozi.git
cd Mozi
```

### 2. Install dependencies

```bash
npm install
```

### 3. Configure AI (optional)

You can enter the Gemini or OpenAI API key in the app settings, or provide it locally:

```env
GEMINI_API_KEY=your_api_key_here
```

OpenAI-compatible APIs are also supported; configure the base URL and key in settings.

### 4. Run in development mode

```bash
npm run tauri:dev
```

## Build

### Web build

```bash
npm run build
```

### Desktop build

```bash
npm run tauri:build
```

Artifacts are generated under `src-tauri/target/release/bundle/`.

### GitHub Tag Auto Build

The repository is configured with a GitHub Actions release workflow. Push a `v`-prefixed tag to automatically build and upload macOS / Windows / Linux x64 installers. Linux uses `tauri.linux.conf.json` to build and sign a `.deb`, validates its metadata, desktop launcher, and Markdown file associations, then uploads the package and `.deb.sig` to the same Release. It preserves the macOS / Windows entries while merging `linux-x86_64-deb` into `latest.json` to match the installed package type. Linux installation uses the system package manager through the Tauri updater and requires administrator authorization.

**Use beta releases for validation by default.** Unless the user explicitly requests a stable release, use `vX.Y.Z-beta.N`, where `X.Y.Z` is the next planned stable version and `N` starts at 1 and increases. Check remote tags first and never overwrite or move existing tags:

```bash
git ls-remote --tags origin 'v2.3.6-beta.*'
# 确认未占用后使用下一个序号，以下以首次验证为例。
git tag v2.3.6-beta.1
git push origin v2.3.6-beta.1
```

Beta releases are marked as GitHub prereleases and never become Latest. When preparing a stable release, consolidate the published beta notes for the same version and commit the result to `.github/release-body.md` before tagging. See the [per-release checklist](../release/UPDATER.md#per-release-checklist) for the full procedure. Only an explicit request for a stable release authorizes a tag without a suffix:

```bash
git tag v2.3.6
git push origin v2.3.6
```

CI automatically syncs the version in `package.json`, `src-tauri/tauri.conf.json`, and `src-tauri/Cargo.toml` to the tag, then runs the Tauri build and uploads to GitHub Releases.

Manual macOS asset recovery requires an existing `release_tag`. The `release_channel` input defaults to beta; select stable explicitly for a stable tag. A channel/tag mismatch stops the workflow before building. Recovery preserves the tag and channel and does not build the other platforms.

The macOS one-line installer `scripts/install-macos.sh` downloads stable releases only, clears quarantine, and copies the app into `/Applications`. It defaults to `releases/latest`; `RELEASE_TAG` accepts only stable tags. In-app updates on all platforms default to `releases/latest/download/latest.json`. **Receive beta updates** is off by default. Enabling it selects the highest newer semantic version among published stable and beta releases and uses that tag's signed artifacts. Turning it off checks stable releases only and does not downgrade an installed beta. Beta installers can also be downloaded manually from their prerelease pages; their manifests must stay under their own tags.

### macOS signing & notarization

To notarize the latest existing stable release, run [Notarize Mozi for macOS](../../.github/workflows/notarize-macos.yml) on main. Supply the version without v and the reviewed SHA-256 of the original Apple silicon update archive. The workflow verifies the existing update signature, signs, notarizes and staples both the app and DMG in the main-only macos-release environment, then signs the update archive in a separate job using the existing Tauri key. It produces the Mozi-notarized artifact only. Check the original payload, signatures, Gatekeeper and cross-platform manifest before replacing the four release assets. Keep the tag, other platforms and beta channel unchanged.

Apps downloaded from the browser must be **Developer ID signed and notarized** to pass Gatekeeper. Otherwise macOS shows “cannot verify developer” or “damaged” warnings.

The release workflow signs and notarizes automatically when the GitHub Secrets below are configured. Without them it falls back to ad-hoc signing and users must run `xattr -cr` or use the one-line installer.

Configure these in **Settings → Secrets and variables → Actions**:

| Secret                       | Purpose                                                |
| ---------------------------- | ------------------------------------------------------ |
| `APPLE_CERTIFICATE`          | Base64-encoded Developer ID Application `.p12` export  |
| `APPLE_CERTIFICATE_PASSWORD` | Password used when exporting the `.p12`                |
| `KEYCHAIN_PASSWORD`          | Temporary CI keychain password                         |
| `APPLE_ID`                   | Apple ID email (use with password auth below)          |
| `APPLE_PASSWORD`             | App-specific password                                  |
| `APPLE_TEAM_ID`              | Apple Developer Team ID                                |
| `APPLE_API_KEY`              | App Store Connect API Key ID (recommended alternative) |
| `APPLE_API_ISSUER`           | App Store Connect Issuer ID                            |
| `APPLE_API_KEY_CONTENT`      | Full `.p8` private key text                            |

See the [Tauri macOS signing guide](https://v2.tauri.app/distribute/sign/macos/) for certificate export and notarization details.

## Release Smoke Test

The project includes a release smoke-test script:

```bash
npm run smoke:release
```

See [RELEASE_SMOKE_TEST.md](../release/SMOKE_TEST.md) for the manual checklist.

## Development Notes

- Dark mode is the default theme
- `.trash` is an internal application directory and should not be edited manually
- The preview pipeline supports wiki links, heading jumps, block references, and attachment resolution
- Mermaid diagrams prefer beautiful-mermaid (flowchart, state, sequence, class, ER, xychart-beta); pie, gantt, and other types fall back to official Mermaid
- Settings allow separate UI, editor, preview, and code font configuration
- Each font setting follows the system default and can be changed to an installed font
- External file change watch: if a file is modified outside the app with no unsaved edits, it reloads automatically

## Tests and quality gates

```bash
npm test                     # full unit suite
npm run test:coverage        # coverage floor (CI hard gate; see vitest thresholds)
npm run test:retrieval-eval  # knowledge-layer keyword retrieval eval set
```

Retrieval fixtures live under `docs/fixtures/retrieval-eval/`:

- `vault/` — small sample knowledge base (aligned with `src-tauri/resources/sample-notes`)
- `queries.json` — query → expected note path; `minHitRate` is the pass line

Prefer adding queries when extending the set; do not bend product logic just to hit the rate.

## Contributing

Issues and pull requests are welcome. Before submitting changes, run:

```bash
npm run lint
npm run typecheck
npm test
npm run test:coverage
npm run test:retrieval-eval
npm run build
npm run smoke:release
```
