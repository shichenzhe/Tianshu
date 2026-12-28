<div align="center">

# Tianshu

**A local-first AI desktop workspace**

Chat & agents, multi-vendor models, MCP connectors, skills, long-term memory, automation, a built-in browser, workflow orchestration, projects & planning, and usage monitoring — all in one Electron app, with your data staying on your own machine. A companion headless server lets the same desktop UI switch to and fully remote-control remote hosts.

*Dubhe, the first star of the Big Dipper — the pivot from which everything begins.*

English · [简体中文](README.zh-CN.md)

[![License](https://img.shields.io/badge/license-MIT%20%2B%20NO%20CLAUDE-green)](LICENSE)
[![Electron](https://img.shields.io/badge/Electron-44-47848F?logo=electron&logoColor=white)](#)
[![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=white)](#)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.9-3178C6?logo=typescript&logoColor=white)](#)
[![Prisma](https://img.shields.io/badge/Prisma-7-2D3748?logo=prisma&logoColor=white)](#)
[![PRs Welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](#-contributing)

**[Features](#-features)** · **[Getting Started](#-getting-started)** · **[Architecture](#-architecture)** · **[Security Notes](#-security-notes)**

</div>

<p align="center">
  <img src="docs/images/screenshot-1.png" alt="Tianshu" />
</p>

<p align="center">
  <img src="docs/images/screenshot-2.png" alt="Tianshu" />
</p>

## ✨ Features

### 🤖 Multi-Model Chat

- Connect to **OpenAI-compatible**, **Anthropic**, **Gemini**, and **Ollama** (local models) providers, with unified model management and instant switching
- Assistants (experts), skills, and MCP connectors managed in one place and usable directly in conversations
- Markdown rendering with Shiki syntax highlighting, plus `@` file references that attach local text files to messages

### 🛠 Agent Capabilities

- **File tools**: once a session is bound to a workspace directory, the AI gets `read` / `write` / `ls` / `grep`, all sandboxed to that directory
- **Terminal tool**: `bash` runs shell commands with a 60s timeout and truncated output; destructive commands (`rm -rf /`, fork bombs, …) are hard-blocked regardless of permission level
- **Two-tier permissions**: under Default, file writes and commands require per-action approval; Full Access requires an explicit risk confirmation and lives only in session memory — a restart resets it
- **Three session modes**: Agent (full capability) / Ask (pure Q&A) / Plan (produce a complete plan first, act only after confirmation)
- **Session transcripts**: every interactive session is mirrored to an append-only JSONL file under the data root — reveal it in your file manager, export it, or import one to rebuild a session (turn off under Settings → Storage)
- **Lifecycle hooks**: run your own shell commands or HTTP endpoints at twelve session and tool-call points (Claude Code–compatible event names, matchers and JSON output protocol) — configured in `settings.json` at the user, shared-workspace and local-workspace scopes; nothing runs until you approve it under Settings → Hooks — the same engine runs on the headless server, where review is owner-only (`hooks/*` endpoints) and Settings → Hooks works for remote hosts too

### 🔌 MCP Connectors

- Connect any [Model Context Protocol](https://modelcontextprotocol.io) server via **stdio** or **streamable HTTP** (with Bearer auth)
- All enabled servers reconnect automatically on launch, with status badges and start/stop/reconnect controls; tools marked read-only execute without approval

### 📜 Skills

- A skill is just a `SKILL.md` with frontmatter: user-level in `<userData>/skills/`, workspace-level in `.tianshu/skills/` — drop it in and it takes effect, no restart needed
- Skill manifests are injected into the system prompt and read on demand; the AI can even create skills for you mid-conversation

### 🧠 Long-Term Memory

- Maintains a local Profile memory alongside chats: compiled by the model via background scheduled runs plus manual triggers, so the AI knows you better over time

### ⏱ Automation

- Scheduled AI tasks with cron-style configuration that spin up sessions automatically, keeping full run history and statistics

### 🔀 Orchestration

- Visual graph editor with two-way sync between canvas and JSON source, live validation, and click-to-locate on validation errors
- Trial runs (variable form + workspace picker), run history, and optimistic version locking; graphs can be attached to automation tasks for scheduled execution

### 🌐 Built-in Browser

- Multi-tab browser inside the AI module: in-page navigation toolbar, find bar, and device emulation — each tab keeps its own persistent webview

### 📊 Usage Monitoring

- LLM and tool calls are logged end to end; the monitor page aggregates per scene: KPIs, 7-day trends, model distribution, and tool rankings

### 🖥 Headless Server & Multi-Host

- `apps/tianshu-server`: the same core logic packaged as a standalone headless server (NestJS), deployable to a server for always-on operation
- The desktop "Hosts" page manages headless connections; a host switcher moves seamlessly between local and remote hosts — chat, sessions, model config, experts, skills, and approvals all work against a remote host
- Connections support direct and relay transports, with end-to-end encryption over the relay link

### 📁 Projects & Planning

- Project hub + workspace, with project members and capability bindings (attach experts, skills, or MCP servers to a project)
- Plan items render in **table / list / kanban / gantt / calendar** views, with two-way linkage between tasks and AI sessions

### 📚 Library

- Collect materials worth keeping from conversations for later sessions to reference

### 🎨 Theming & i18n

- Light / dark modes plus multiple wallpaper skin themes, switchable from card previews in one click
- Bilingual UI (zh-CN / en-US) with instant language switching

### 🏗 Engineering

- **Local auth**: multi-account with JWT guard; since v12 all business tables are isolated by userId
- **Versioned migrations**: Prisma + SQLite with per-version `script/vN` upgrade scripts, executed automatically on launch
- **Auto-update**: electron-updater with a generic feed, automatically disabled when unconfigured
- **Logging & audit**: daily-rotating Winston logs plus a security audit trail for sensitive operations
- **Tests**: Vitest unit tests covering core logic (agent loop, permissions, migrations, repositories, …)

## 🚀 Getting Started

**Prerequisites**: Node.js ≥ 22.12 (required by Electron 44), plus a global node-gyp install (required for native deps):

```bash
npm i -g node-gyp

# Install dependencies
npm install

# Run in dev mode
npm run dev
```

On first launch the local SQLite database is created and initialized automatically. **Register the first account** on the login page to get started.

```bash
npm run test        # Unit tests (Vitest)
npm run lint        # ESLint
npm run typecheck   # Type check
npm run build       # Package for release
npm run check:drift # Drift patrol for files still duplicated with tianshu-server
```

E2E smoke suites (see `package.json` for the full list):

```bash
npm run test:e2e:server    # Headless-server channel smoke
npm run test:e2e:graph     # Graph channel smoke
npm run test:e2e:bridge    # Tool-bridge channel smoke
npm run test:e2e:ui        # Real-browser UI smoke
npm run test:e2e:uitest    # uitest-domain real-browser smoke
npm run test:e2e:relayE2E  # Relay path with frame capture (spawns a real relay)
```

> Want to fork Tianshu into your own app (name / appId / update feed)? Run `npm run init` (idempotent).

## 🧱 Architecture

Three apps sit symmetrically under `apps/*` (desktop / headless server / mobile), with the repo root as a pure workspace shell (workspaces + delegating scripts + toolchain):

```
├── apps/                             # Three apps (npm workspaces; server / mobile merged via git subtree)
│   ├── tianshu-desktop/              # Desktop app (Electron + React)
│   │   ├── electron/                 # Main process
│   │   │   ├── Application.ts        # Bootstrap & IPC wiring
│   │   │   ├── commons/              # Logging, Prisma, IPC utils
│   │   │   ├── infrastructure/       # Versioned SQL migrations
│   │   │   └── domains/              # Domains: ai / project / option / user / app-settings /
│   │   │                             #       security / console / face (entity + repo; renamed
│   │   │                             #       from server / server-face on 2026-12-02)
│   │   ├── src-react/                # Renderer process
│   │   │   ├── components/           # Shared UI components (shadcn/ui)
│   │   │   ├── domains/              # Frontend domains (api / views / components / store)
│   │   │   ├── i18n/                 # zh-CN / en-US translations
│   │   │   └── routes/ lib/ styles/
│   │   ├── prisma/schema.prisma      # Data model
│   │   ├── tests/                    # Unit tests (Vitest)
│   │   └── scripts/                  # Scaffold scripts (init, …)
│   ├── tianshu-server/               # Headless server (NestJS)
│   └── tianshu-mobile/               # Mobile control app (Expo / React Native)
└── packages/                         # Packages shared across all three apps
    ├── tianshu-protocol/             # Protocol & constants (pure types, zero runtime deps)
    └── tianshu-core/                 # Shared core logic (chat tool loop, blocks serialization, E2E crypto)
```

**Tech stack**: Electron 44 · React 19 · TypeScript 5.9 · Vite 8 · Prisma 7 + SQLite (better-sqlite3) · Tailwind CSS 4 · shadcn/ui + Radix · Zustand · React Query · React Router 7 · LangChain (@langchain/core + Anthropic / OpenAI / Gemini / Ollama) · MCP SDK · NestJS (headless server) · Vitest

Each domain maps one-to-one across processes (`electron/domains/<x>` ↔ `src-react/domains/<x>`). See [docs/guide.md](docs/guide.md) (in Chinese) for the seven steps to add a new one.

## 🧩 Developing Each App

Dev & build for the three apps and shared packages (run from the repo root; `-w` targets the workspace):

| App | Dev | Build / output |
| --- | --- | --- |
| Desktop `apps/tianshu-desktop` | `npm run dev` | `npm run build` (Electron installer; tianshu-server deploys independently — not embedded) |
| Headless server `apps/tianshu-server` | `npm run start:dev -w apps/tianshu-server` (NestJS watch) | `npm run build -w apps/tianshu-server` (`dist/`; deploy standalone via `start:prod` / Dockerfile) |
| Mobile control app `apps/tianshu-mobile` | `npm run start -w apps/tianshu-mobile` (Expo; `android` / `ios` subcommands attach emulators) | — (ship via Expo / EAS) |
| Shared packages `packages/*` | Desktop reads source via aliases — no build needed | After changes, `npm --prefix packages/tianshu-core run build` rebuilds dist (consumed by server / mobile) |

## 📖 Docs

- [Onboarding guide](docs/onboarding.md) — from clone to your first fix (in Chinese)
- [Docs index](docs/README.md) — map of the docs tree (in Chinese)
- [Adding a domain & the AI module evolution (P1–P3)](docs/guide.md) (in Chinese)
- [Self-hosted update server](docs/update-server.md)

## 🔐 Security Notes

Tianshu ships a local-auth model suited to "keep casual passers-by out" on a single machine:

- **The JWT signing secret is a built-in constant**: replace `JWT_SECRET` in `electron/domains/user/user.repo.ts` with your own random key if this matters to you
- **Passwords are stored in plaintext** in the local SQLite database, which lives only in your user directory
- This model is **not** intended for multi-user or networked threat models; harden it yourself (password hashing, secret management, transport encryption, …) before handling sensitive data

## 🤝 Contributing

Issues and PRs are welcome, in Chinese or English. Please run `npm run lint`, `npm run typecheck`, and `npm run test` before submitting.

## 📄 License

[MIT + NO CLAUDE License (MITNC-2.0-STRICT)](LICENSE)

<p align="right"><a href="#top">Back to top ↑</a></p>
