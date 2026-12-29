<p align="center">
  <strong>English</strong> · <a href="README.zh-CN.md">简体中文</a> · <a href="README.ja.md">日本語</a>
</p>

---

<div align="center">
  <a href="https://github.com/Moechz/pi-agent-desktop-fork">
    <img src="public/logo.png" alt="Pi Agent Desktop application icon" width="128" height="128" />
  </a>

<a href="https://github.com/Chasen-Liao/pi-agent-desktop">
  <img src="public/logo.png" alt="Pi Agent Desktop logo" width="160" height="160" style="border-radius:20%" />
</a>

# Pi Agent Desktop

**Your personal, minimalist Codex** — a native desktop client for the [Pi coding agent](https://github.com/badlogic/pi-mono), built with Electron for an experience that feels more native than the browser.

  [![Release](https://img.shields.io/github/v/release/Moechz/pi-agent-desktop-fork?color=orange&logo=github)](https://github.com/Moechz/pi-agent-desktop-fork/releases)
  [![License](https://img.shields.io/github/license/Moechz/pi-agent-desktop-fork?color=blue)](LICENSE)

<video src="docs/assets/generated/demo.mp4" poster="docs/assets/generated/demo-poster.webp" width="900" autoplay muted loop playsinline aria-label="Pi Agent Desktop demo">
  <source src="docs/assets/generated/demo.mp4" type="video/mp4" />
</video>

</div>

> **Upstream**: this project is derived from [pi-web](https://github.com/agegr/pi-web), with a focus on desktop experience polish and feature enhancements.

<!-- BEGIN AICODEMIRROR PROMOTION: copy and invitation URL are maintained in this block. -->
<table align="center" width="100%">
  <tr>
    <td align="center">
      <p><strong>Sponsored partnership</strong></p>
      <img src="docs/assets/aicodemirror-logo.png" alt="AICodeMirror" width="260" />
      <p>Explore AICodeMirror and view its available models and services.</p>
      <p><a href="https://www.aicodemirror.ai/register?invitecode=4YJ7K1" rel="noopener noreferrer"><strong>Learn more through my invitation link ↗</strong></a></p>
      <p><sub>This link includes the author's invitation code. Service and promotion details are subject to the platform's pages.</sub></p>
    </td>
  </tr>
</table>
<!-- END AICODEMIRROR PROMOTION -->

## Table of Contents

- [Features](#features)
- [Download & Install](#download--install)
- [Development](#development)
- [Project Structure](#project-structure)
- [Tech Stack](#tech-stack)
- [Credits](#credits)
- [Contributing](#contributing)
- [License](#license)

前往 [Releases](https://github.com/Moechz/pi-agent-desktop-fork/releases) 页面下载最新版安装程序。

### 🖥️ Desktop Experience

| Feature | Description |
| --- | --- |
| **Native desktop app** | Standalone Electron window with system tray and minimize-to-tray |
| **Native workspace UI** | Apple-style layout, a liquid thinking orb, and a more compact message input |
| **Auto-updates** | Checks and installs new versions from GitHub Releases |
| **Shortcuts** | <kbd>Ctrl</kbd>+<kbd>B</kbd> toggles the left sidebar, <kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>B</kbd> toggles the right panel |

### 💬 Sessions & Conversation

| Feature | Description |
| --- | --- |
| **Session browser** | All Pi sessions grouped by working directory |
| **Real-time conversation** | Stream responses live with the agent over SSE |
| **Running message queue** | <kbd>Enter</kbd> to steer immediately, <kbd>Alt</kbd>+<kbd>Enter</kbd> to queue; drag or keyboard to reorder follow-ups |
| **In-session branching** | Roll back to any node and continue from there, branches kept in the same file |
| **Branch navigator** | Visually switch between branches within a session |
| **Fork & clone sessions** | Branch from any node via API/UI, or clone to a plain directory or a Git worktree on a new branch |
| **Session export** | Export a session to HTML or Markdown in one click |
| **Model switching** | Switch models mid-conversation; picker loads providers dynamically registered by local Pi extensions |
| **Usage & quotas** | Open the status-bar panel to inspect session tokens, cache usage, context capacity, and supported provider quotas with reset times |

### 🤖 Agent Capabilities

| Feature | Description |
| --- | --- |
| **Agent modes** | Plan / Ask / Full safety modes, with Ask-tool interception confirmation |
| **Extension UI Bridge** | Native dialogs for extension `confirm` / `select` / `input` / `editor` / `notify` |
| **Project trust** | Project Trust 409 handshake with an authorization dialog |
| **Tool panel** | Control which tools the agent may use |
| **Long-term memory (LTM)** | Project-level SQLite memory (`memory_save` / `memory_recall` / `memory_forget`) with cross-session retrieval; CJK via FTS5 trigram; auto-observed before `agent_end` and compaction |

### ⚙️ Configuration & Management

| Feature | Description |
| --- | --- |
| **MCP server management** | Global (`~/.pi/agent/mcp.json`) and project (`<cwd>/.pi/mcp.json`) MCP configs, manageable from the UI |
| **Extensions & Skills management** | Unified UI to enable, diagnose, and manage global and project extensions and Skills |
| **AgentMode persistence** | Writes a custom `desktop_agent_mode` node to `.jsonl` and restores the historical mode on reload |
| **Interface language** | English / 简体中文, follows the system |
| **File browsing** | Built-in file browser and viewer in the sidebar |

## Download & Install

Grab the latest installer from the [Releases](https://github.com/Chasen-Liao/pi-agent-desktop/releases) page.

| Platform | Package |
| --- | --- |
| 🪟 Windows | `Pi-Agent-Desktop-Setup-x.x.x.exe` |
| 🍎 macOS (Universal, Intel + Apple Silicon) | `Pi-Agent-Desktop-x.x.x-mac-universal.dmg` (ZIP for auto-update) |
| 🐧 Linux x64 | `Pi-Agent-Desktop-x.x.x-linux-amd64.deb` |

## Development

<details>
<summary><strong>Show development commands</strong></summary>

```bash
# Install dependencies
npm install

# Dev mode (browser)
npm run dev          # http://localhost:30141

# Dev mode (Electron desktop window)
npm run dev:electron

# Type check
npx tsc --noEmit

# Lint
npm run lint

# Unit tests (includes middleware.test.ts; keep --test-force-exit)
npm test

# Windows CI subset (paths / Electron)
npm run test:windows

# macOS CI subset (paths / Electron / packaging config)
npm run test:macos

# Build the installer for the current system (Windows NSIS / Linux DEB; for macOS use the next line)
npm run dist

# Build Intel + Apple Silicon Universal macOS installer
npm run dist:mac

# GitHub Release: push a vX.Y.Z tag and Actions builds all three platforms (see docs/RELEASING.md)
```

</details>

## Project Structure

<details>
<summary><strong>Show project structure</strong></summary>

```
app/
  api/
    sessions/      # Read session files
    agent/         # Send commands, SSE event stream
    memory/        # LTM recall / remember / forget / stats / health
    files/         # Read file contents
    models/        # Available models & default model
    models-config/ # Read/write models.json
    skills/        # Skill search & install
    auth/          # Login & API Key management
    mcp/           # MCP server config read/write
    extensions/    # Extension management
    trust/         # Project trust handshake
    desktop-settings/ # Desktop-level settings
    default-cwd/   # Default working directory
    select-directory/ # Directory picker
    statusline/    # Status line data
    home/          # Home / landing data
    health/        # Health checks
components/        # UI components
electron/          # Electron main process
hooks/             # React hooks (session management, panel layout, etc.)
lib/
  ltm/               # Long-term memory (SQLite + MemoryService + hooks)
  i18n/              # UI copy (en / zh-CN / system)
  session-reader.ts  # Parse .jsonl session files
  session-branch-clone.ts # Session fork & clone params and headers
  git-worktree.ts    # Git worktree creation, identity check & cleanup
  rpc-manager.ts     # Manage AgentSession lifecycle
  normalize.ts       # Normalize toolCall field names
  types.ts
scripts/
  ensure-standalone-next-runtimes.mjs             # Patch in Turbopack runtime
  ensure-standalone-pi-runtime.mjs                # Patch in Pi runtime dependency closure
  ensure-standalone-macos-universal-runtimes.mjs  # Patch in both macOS Sharp runtimes
  dereference-standalone-symlinks.mjs             # Resolve standalone symlinks before packaging
  smoke-standalone-server.mjs                      # Smoke-test the standalone server
  smoke-packaged-standalone.mjs                    # Smoke-test the packaged app
```

</details>

## Tech Stack

[![Next.js](https://img.shields.io/badge/Next.js-000000?style=for-the-badge&logo=next.js&logoColor=white)](https://nextjs.org/)
[![React](https://img.shields.io/badge/React-20232A?style=for-the-badge&logo=react&logoColor=61DAFB)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?style=for-the-badge&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Electron](https://img.shields.io/badge/Electron-47848F?style=for-the-badge&logo=electron&logoColor=white)](https://www.electronjs.org/)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind%20CSS-06B6D4?style=for-the-badge&logo=tailwindcss&logoColor=white)](https://tailwindcss.com/)

Packaging: electron-builder (Windows NSIS · macOS Universal DMG + ZIP · Linux DEB) · Realtime: SSE streaming

## Credits

- [pi-mono](https://github.com/badlogic/pi-mono) — the Pi coding agent core
- [pi-web](https://github.com/agegr/pi-web) — the upstream web UI project

## 本仓库说明

本仓库是**个人定制版**发布仓库（维护/发布：Moechz），在上游官方项目基础上做了大量 UI/交互定制，并关闭了指向上游的更新源。

- 自动更新检查指向**本仓库** Releases，不会拉取上游官方版覆盖定制
- 安装包未代码签名：macOS 首次打开若提示“已损坏”，执行 `xattr -cr "/Applications/Pi Agent Desktop.app"`；Windows 遇 SmartScreen 选“更多信息 → 仍要运行”
- 版本号规则：`<上游版本>-<本次定制序号>`（如 `0.8.8-2`）

## 许可

MIT License
