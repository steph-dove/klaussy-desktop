# <img src="brand-mark.png" width="32" height="32" align="absmiddle" alt="Klaussy Logo"> Klaussy Desktop

> [!IMPORTANT]
> **License: source-available, not open source.** © 2026 Dovatech LLC, licensed under the [Sustainable Use License](https://github.com/steph-dove/klaussy-desktop/blob/main/LICENSE). It's free for personal use, non-commercial use, and use inside your own company. Selling it, or distributing or offering this code or the app as part of a paid or commercial product or service, is not permitted without a commercial license and is copyright infringement. For a commercial license, email stephanie@klaussy.com.

> [!WARNING]
> **Klaussy is now Maussian.** Same app, new name: download it at [maussian.ai](https://maussian.ai). The command-line tools it runs moved to new PyPI names too: `klaussy-agents` is now [`mauss`](https://pypi.org/project/mauss/) and `klaussy-repo-conventions` is now [`maussian-repo-conventions`](https://pypi.org/project/maussian-repo-conventions/). The old names get no more releases.
>
> If the app's `klaussy` commands fail (repo setup, reviews, the commit gate), swap the old packages for the new ones. Uninstall first, since both names ship the same files and installing over the old one breaks it:
>
> ```bash
> pipx uninstall klaussy-agents
> pipx uninstall klaussy-repo-conventions
> pipx install mauss
> pipx install maussian-repo-conventions
> ```
>
> Then check it with `klaussy --version`. `mauss` still installs the `klaussy` and `klaussy-hook` commands (plus `mauss` and `maus`), so the hooks and skills already in your repos keep working.
>
> Use whichever tool installed the old packages. The app uses uv when there's no pipx, so if `pipx uninstall` says "Nothing to uninstall", try `uv tool uninstall klaussy-agents`, then `uv tool install mauss` (and the same for the conventions packages). With pip, it's `pip uninstall -y` and `pip install`. `pipx list --short` and `uv tool list` show which packages you have: if `mauss` is there and `klaussy-agents` isn't, you're already moved over.

**The agent-first IDE that reviews its own code before you commit.**

[![GitHub stars](https://img.shields.io/github/stars/steph-dove/klaussy-desktop?style=social)](https://github.com/steph-dove/klaussy-desktop/stargazers)
[![Downloads served](https://img.shields.io/badge/downloads%20served-316-1f6feb?logo=github&logoColor=white&labelColor=2ea043)](https://github.com/steph-dove/klaussy-desktop/releases)

⬇️ **[Download Klaussy Desktop](https://www.klaussy.com/#how-it-stays-yours)** for macOS, Windows and Linux. Free for individual use.

> **The desktop is the face. The [`klaussy-agents`](https://github.com/steph-dove/klaussy-agents) engine is the spine.** While other orchestrators give you a worktree grid, Klaussy brings the conventions, custom skills, and active git-level guardrails that actually keep agents aligned with your codebase.

Designed by an ex-GitHub, ex-Twitch, and ex-Microsoft engineer, Klaussy Desktop runs multi-agent, multi-repository AI coding sessions in a unified, tabbed light-themed workspace. It spawns isolated Git worktrees per task, enabling you to run multiple agents in parallel without juggling branches, staging mess, or local workspace clutter.

> **📣 Out of stealth.** Klaussy has been in heads-down development for six months — quietly battle-tested by a private group of developers shipping real production work through it every day. After months of dogfooding, refinement, and distributing builds to testers, it's finally open to everyone.

---

## 🚀 Key Highlights

*   **⚡ Parallel Agents, Isolated Worktrees**
    One task = one git worktree + one independent agent. Run Claude Code, Codex, Gemini, Antigravity, Copilot, Cursor, Cline, opencode, and Kimi Code side by side — or drive a tab with a local model through Ollama (via Aider), or drop to a plain shell. The visual sidebar tracks staged/unstaged counts, status, and branch alignment per task.
*   **🧪 Sandboxed Agents (Nemesis8)**
    Optionally run an agent inside an isolated [Nemesis8](https://github.com/DeepBlueDynamics/nemesis8) Docker sandbox instead of directly on your machine. Add a gateway under **Preferences → Nemesis8 Sandboxes** (one click sets one up locally), then pick **Nemesis8 Sandbox** as the agent for any tab. Keeps the agent's blast radius off your host, and works against a local or remote gateway.
*   **📂 Multi-Repo Git Sessions**
    Coordinate changes across multiple microservices or repositories on a shared task branch across GitHub, GitLab, and Bitbucket. Each repository spins up its own isolated worktree so agents can safely collaborate.
*   **🛡️ Commit-Time Review Gate**
    A built-in pre-commit and pre-push hook runs an agent-powered audit looking for silent failures, leaked credentials, debug leftovers, correctness bugs, and overly verbose comments. Auto-tidies code before committing.
*   **🔍 PR & MR Reviews Without Local Checkout**
    Paste a GitHub, Bitbucket or Azure DevOps pull request URL, or a GitLab merge request URL, to view files, commit history, checks, and AI review tabs. Instantly materializes any review into a local worktree for editing with one click.
*   **🔄 Cross-Agent Session Resuming**
    Start a session with Claude Code, pause it, and resume it under Gemini, Antigravity, Cursor, Cline, opencode, or Kimi Code. Klaussy Desktop automatically compiles a structured handoff brief to catch the new agent up.
*   **📡 Broadcast to All Agents**
    Type one prompt and send it to every open terminal at once, across all sessions and split panes. The bar sits under Active agents in the sidebar, or floats over the terminals where you can drag it.
*   **🔔 Answer Agents from Slack & Discord**
    Get a message when an agent finishes, fails, or stops to ask permission — then hit **Approve**/**Reject** or reply with text right there, and it goes straight to the agent's terminal. Klaussy dials out over Socket Mode / the Discord Gateway, so there's no public URL, tunnel, or open port. Approvals are limited to an allow-list you name, single-use, and expire. Set it up under **Preferences → Slack & Discord Notifications** ([step-by-step guide](./docs/notifications-setup.md)).
*   **🔌 Multi-Agent MCP Manager**
    Connect Model Context Protocol servers (GitHub, GitLab, Slack, Linear, Notion, Datadog, and more) across Claude, Codex, Cursor, Gemini, and the rest — from one catalog, with a single add fanning out to every agent you pick.
*   **🛠️ Workflow-Oriented Tools**
    Fuzzy command palette (`Cmd+K`), pop-out task windows, and built-in flows for planning, debugging, and humanizing prose.

---

## 📦 Download & Install

Prebuilt, signed, and notarized binaries are available for macOS, Windows, and Linux. Free for individual use — no account or access key required.

➡️ **[Download the Latest Release](https://github.com/steph-dove/klaussy-desktop/releases/latest)** &nbsp;|&nbsp; **[★ Star this Repo](https://github.com/steph-dove/klaussy-desktop)** &nbsp;|&nbsp; 💬 **[Join the Discord](https://discord.gg/ZxNhsuMyYu)**

*   **macOS:** signed + notarized using Apple Developer ID. Drag `Klaussy.app` to `/Applications`.
*   **Windows:** signed with an EV Code Signing certificate. Run the installer.
*   **Linux:** AppImage, `.deb`, and `.tar.gz` packages are provided.

---

## ⌨️ Usage

See **[Keyboard Shortcuts](./docs/keyboard-shortcuts.md)** for the full list by area, with macOS and Windows/Linux keys. In the app, press **F1** for a quick reference.

---

## 📸 In Action

**Multi-agent, multi-repo workspace** — run agents side by side, each in its own worktree, with a live file tree and editor.

![Multi-agent, multi-repo workspace](./docs/klaussy_multi_agent_workspace.png)

**Conventions-aware PR & MR review** — paste a pull request or merge request (GitHub, GitLab, Bitbucket, Azure DevOps) and get a structured AI review: findings ranked by severity, suggested changes, and one-click Implement / Add to PR.

![AI-powered PR review with structured findings](./docs/klaussy_pr_ai_review.png)

**CI debugging built in** — when a GitHub Actions or Azure Pipelines check fails, Klaussy pulls the job's logs and an agent explains the root cause and proposes a concrete fix without leaving the app.

![Agent-assisted CI failure debugging](./docs/klaussy_ci_debug.png)

**Inline CI annotations** — failures and warnings are surfaced with their stack frames right in the CI View tab.

![Inline CI annotations and failure stack frames](./docs/klaussy_ci_annotations.png)

---

## 📋 Prerequisites

Klaussy Desktop automatically detects and configures your local environment. It requires:
1.  **Node.js 24+** (the agent stores are read through `node:sqlite`)
2.  **Git Forge Tools / Credentials** (GitHub CLI `gh`, GitLab CLI `glab`, Bitbucket credentials, or an Azure DevOps personal access token)
3.  **An Agent CLI or IDE extension** (Claude Code is the default; also supports Codex, Gemini, Antigravity, Copilot, Cursor, Cline, opencode, Kimi Code, and local models via Ollama + Aider)

Optional: **Docker + a [Nemesis8](https://github.com/DeepBlueDynamics/nemesis8) gateway** if you want to run agents sandboxed rather than directly on your machine, and **Ollama** for local inline autocomplete.

### Setup Commands

#### macOS
```bash
brew install node gh glab
gh auth login
glab auth login
npm install -g @anthropic-ai/claude-code && claude
```

#### Windows
```powershell
winget install OpenJS.NodeJS GitHub.cli GitLab.glab
gh auth login
glab auth login
npm install -g @anthropic-ai/claude-code
claude
```

See [WINDOWS.md](WINDOWS.md) for the Windows smoke checklist.

#### Linux
```bash
# Node 24+ is required; the distro nodejs package is too old (Ubuntu 24.04 ships 18)
curl -fsSL https://deb.nodesource.com/setup_24.x | sudo -E bash -
sudo apt install -y nodejs gh glab
gh auth login
glab auth login
npm install -g @anthropic-ai/claude-code && claude
```

Prefer [nvm](https://github.com/nvm-sh/nvm)? `nvm install 24` works too; then install `gh` and `glab` with apt.

See [LINUX.md](LINUX.md) for the Linux smoke checklist.

*For Bitbucket repositories, connect an App Password or token under **Preferences → Git Accounts**. For Azure DevOps, connect a personal access token there, or set `AZURE_DEVOPS_EXT_PAT`.*

The environment variables klaussy reads (forge tokens, path overrides, debug switches) are listed in [docs/environment-variables.md](./docs/environment-variables.md).

---

## 🛠️ Developer Setup (Run from Source)

If you'd like to build or modify the desktop client locally:

```bash
git clone https://github.com/steph-dove/klaussy-desktop.git
cd klaussy-desktop
npm install
npm start
```

### Packaging Binaries

```bash
npm run dist:arm64    # macOS Apple Silicon DMG
npm run dist:intel    # macOS Intel DMG
npm run dist:win      # Windows executable (requires Windows host)
npm run dist:linux    # Linux AppImage + DEB (requires Linux host)
```

---

## 📂 Repository Architecture

*   [`main/`](file:///Users/stephaniedover/projects/klaussy-desktop/main): Electron main process. Manages PTY terminals, file watching, git worktrees, and the pre-commit review server.
*   [`preload.js`](file:///Users/stephaniedover/projects/klaussy-desktop/preload.js): Context-isolated IPC bridge.
*   [`docs/`](file:///Users/stephaniedover/projects/klaussy-desktop/docs): User setup guides, notification workflows, the [environment variable reference](./docs/environment-variables.md), and legal policies (EULA, Privacy).

---

## ⚖️ License & Attribution

Klaussy Desktop is source-available under the **Sustainable Use License (SUL 1.0)**. You can run, modify, and self-host the software for personal, non-commercial, and internal business use. Reselling or offering Klaussy Desktop as a paid hosted service requires a commercial license.

The underlying generator engine, [`klaussy-agents`](https://github.com/steph-dove/klaussy-agents), is source-available under the [Functional Source License (FSL-1.1-MIT)](https://github.com/steph-dove/klaussy-agents/blob/main/LICENSE).

© 2026 Dovatech LLC
