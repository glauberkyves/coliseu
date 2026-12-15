<p align="center">
  <img src="public/icon-192.png" width="96" alt="">
</p>

<h1 align="center">coliseu</h1>

<p align="center">
  <b>Your coding agents, in a single arena.</b><br>
  A terminal for people who run several Claude Code and Codex sessions at the same time.<br>
  It organizes everything by project, tells you when an agent needs you and lets you reply from your phone.
</p>

<p align="center">
  <a href="README.md">Português</a> · <b>English</b>
</p>

<p align="center">
  <img src="docs/media/desktop-tour.gif" width="900" alt="Coliseu on the desktop: groups in the sidebar with the state of each session, a terminal with Claude working, a session opened as a chat and another one waiting for a permission">
</p>

---

## Why it exists

With several agents running in parallel, you become the bottleneck. One of them stopped twenty
minutes ago waiting for a permission, and you only find out when you happen to pass by that tab.

Coliseu puts every session in one place and shows, all the time, which one is **working**,
which one is **waiting for you** and which one is **done**. No hooks installed in your Claude and no
cloud server: it reads the files Claude Code already writes and leaves the sessions to tmux.

## What it does

**Organization**
- Groups per company or project, each with its own tabs and side-by-side panes.
- Each terminal is a real shell (real PTY, your login shell or another one picked in the settings, your permissions).
- Sessions run in a dedicated tmux: if you close the app, it crashes or gets updated, everything is still there when you open it.
- After rebooting the computer, terminals come back with their history and Claude is resumed with `claude --resume`.

**Agents**
- State of each Claude Code and Codex session: working, waiting for you (permission or question), done.
- Running subagents show up under the main session.
- **Context in use** for each session, the same number as `/context`, changing color from 70% and 85%.
- Background command: when Claude finished but left a command running, the session shows as stopped, with a "2º plano" (background) badge.

**Notifications**
- "Waiting for you" right away; "done" only when the main session finishes (not on every subagent).
- Clicking the notification brings Coliseu to the front, on the right terminal.
- Muted groups, sound and notifying only when the app is out of focus are configurable.

**Claude accounts**
- Several accounts: switch the global account in one click or pin an account to a terminal.
- Accounts per project: associate an account with groups and their new terminals use it. `~/.claude-*` folders with a login (like a `CLAUDE_CONFIG_DIR=~/.claude-company claude` alias) become accounts with their own config, plugins and memory.
- 5-hour and 7-day usage of each account in plain sight, with the active account highlighted.
- The Codex account usage shows up too.

**Chat mode**
- Open any Claude session as a chat, with the same history and the same permission mode as the terminal.
- Permission requests, questions and plans become cards with buttons; go back to the terminal whenever you want.
- Voice dictation: on the computer, a button uses Claude Code's own `/voice`; on the phone, the browser's speech recognition (the text stays in the field for you to review).
- Voice (optional feature, Linux): Coliseu reads Claude's answers from a terminal out loud (🔊 button). In **live mode** (Ctrl+Alt+Space) you speak, it types and sends to Claude and reads the answer, with a small window showing what Claude is doing; with **vision** on, each utterance also sends a screenshot of the area you picked. Everything runs on your machine, at no cost (Piper to speak, Parakeet to listen).

**Record steps for Claude** (Linux/X11)
- **Ctrl+Shift+G** from any program opens a panel: record a **selection**, a **screen** or the **focused window**.
- Coliseu takes a screenshot by itself when something changes (click, window switch, typing pause, scroll) and drops repeated screens.
- When you stop, it pastes an index of the steps into the terminal: Claude opens only the images it needs, and recording costs no tokens.
- Windows with a password or token in the title are not recorded. Details in [docs/GRAVACAO_SPEC.md](docs/GRAVACAO_SPEC.md).

**Pull requests**
- Your open GitHub PRs in a panel, split into "waiting for you", "waiting for reviewer" and "nothing pending", with review and CI status.

**Phone**
- An app (PWA) that talks directly to the Coliseu on your computer over your private Tailscale network.
- Home screen with who is working, who is waiting and what is done; conversations open in the chat.
- Push notifications straight from your computer; tapping opens the right conversation.
- If the computer does not answer, a screen explains what to check and reconnects by itself.

## Screenshots

| Overview | State and context |
|---|---|
| <img src="docs/media/desktop-overview.png" alt="Two terminals side by side: one Claude running tests and another asking permission to edit a file"> | <img src="docs/media/sidebar.png" width="260" alt="Sidebar with the state, time, subagents and context percentage of each session"> |

| Claude accounts | Pull requests |
|---|---|
| <img src="docs/media/desktop-accounts.png" alt="Accounts window with the 5-hour and 7-day usage of each account"> | <img src="docs/media/desktop-prs.png" alt="PR panel split by who needs to act"> |

| Chat mode on the desktop |
|---|
| <img src="docs/media/desktop-chat.png" alt="Claude session opened as a chat, with the tools used and the history"> |

<p align="center">
  <img src="docs/media/mobile-home.png" width="250" alt="Home screen of the phone app">
  &nbsp;
  <img src="docs/media/mobile-flow.gif" width="250" alt="The notification arrives, the conversation opens in the chat and the permission is approved">
  &nbsp;
  <img src="docs/media/mobile-chat.png" width="250" alt="Permission request in the phone chat">
</p>

> The screenshots come from a demo instance with sample data. The tools that generate
> them live in the website repository.

## Requirements

- **Linux** (tested on Ubuntu with X11) or **macOS** 12+ (Apple Silicon and Intel). Windows is not supported yet.
- **tmux** (on a Mac: `brew install tmux`).
- **Rust** (via [rustup](https://rustup.rs)) and the Tauri 2 system dependencies.
- **Node.js** 20+ and **pnpm**.
- **Claude Code** and/or **Codex** installed (that is what Coliseu organizes).

Optional:

| For | You need |
|---|---|
| Chat mode | Node.js in the login shell `PATH` (the chat runs the Claude Agent SDK in a helper process) |
| PR panel | [GitHub CLI](https://cli.github.com) (`gh`) logged in |
| Clicking the notification brings the app to the front (Linux/X11) | `xdotool` |
| Dictation on the computer | `arecord` (alsa-utils) or SoX, and Claude Code logged in with a Claude.ai account |
| Using it from the phone | [Tailscale](https://tailscale.com) on the computer and on the phone |

## Installation

### From the release package

Download the latest version from [Releases](https://github.com/kaleben/coliseu/releases/latest):

```bash
sudo apt install ./Coliseu_*_amd64.deb      # Ubuntu/Debian (installs tmux too)
# or: chmod +x Coliseu_*.AppImage && ./Coliseu_*.AppImage
```

The app tells you when a new version is out and updates itself (with the `.deb`, the system asks
for your password). Chat mode ships in the package and uses the Node and Claude Code installed on the
computer. On a Mac, use the `.app.tar.gz` for your architecture; since the app is not signed by
Apple, open it the first time with right click → Open.

### From source

```bash
# 1. System dependencies (Ubuntu/Debian)
sudo apt install tmux build-essential curl wget file libssl-dev \
  libwebkit2gtk-4.1-dev libayatana-appindicator3-dev librsvg2-dev libxdo-dev xdotool

# 2. Code and dependencies
git clone https://github.com/kaleben/coliseu
cd coliseu
pnpm install
pnpm --dir sidecar install     # chat mode

# 3. Build
pnpm tauri build
```

On a Mac, replace step 1 with `xcode-select --install && brew install tmux` and build only the app
with `pnpm tauri build --bundles app` (it lands in `src-tauri/target/release/bundle/macos/Coliseu.app`).

The build produces the executable in `src-tauri/target/release/coliseu` and the `.deb` and
`.AppImage` packages in `src-tauri/target/release/bundle/`. To install from the package:

```bash
sudo apt install ./src-tauri/target/release/bundle/deb/Coliseu_*.deb
```

Only want the executable, without packages? Use `pnpm tauri build --no-bundle`.

Built this way, Coliseu tells you when there are new commits on GitHub and updates itself
(`git pull` + build). Details in [docs/UPDATE_SPEC.md](docs/UPDATE_SPEC.md).

### Using it from the phone (optional)

1. Install [Tailscale](https://tailscale.com/download) on the computer and on the phone, with the same account.
2. In your tailnet admin panel, under **DNS**, turn on **MagicDNS** and **HTTPS Certificates**.
3. On the computer, let your user request certificates without sudo:
   ```bash
   sudo tailscale up
   sudo tailscale set --operator=$USER
   ```
4. In Coliseu: **Configurações → Acesso remoto** (Settings → Remote access) → turn it on. Open the QR code on the phone.
5. On the phone, install the app with "Add to Home Screen" and turn on notifications.

HTTPS (Tailscale's own certificate, renewed by itself) is what enables notifications,
dictation and installing as an app. Access is protected by a token, which you can change at
any time in the settings (connected phones need the new link).

## Usage

### Shortcuts

| Shortcut | Action |
|---|---|
| `Ctrl+Shift+T` / `Cmd+T` (macOS) | New terminal in the current group, in the active terminal's folder |
| `Ctrl+Shift+D` | Split side by side |
| `Ctrl+Shift+E` | Split top/bottom |
| `Ctrl+Shift+W` | Close the terminal |
| `Ctrl+Shift+R` | Rename the terminal |
| `Ctrl+Shift+F` | Search in the terminal |
| `Ctrl+Shift+C` / `Ctrl+Shift+V` | Copy / paste |
| `Ctrl+Shift+P` | Pull requests ⇄ terminals |
| `Ctrl+Shift+B` / `Cmd+B` (macOS) | Open / close the files panel |
| `Ctrl+Shift+O` / `Shift+Cmd+O` (macOS) | Go to file: search by name in the groups' folders and open it in the viewer |
| `←` / `→` (image or video open) | Previous / next media in the same folder |
| `Ctrl+PageUp` / `Ctrl+PageDown` | Previous / next tab |
| `Ctrl+Tab` / `Ctrl+Shift+Tab` | Next / previous tab in the group; in a group with a single tab, goes back to the previously used terminal (even in another group) |
| `Cmd+Enter` (macOS) | In Claude Code, sends the queued message now (same as `Ctrl+X Ctrl+S`) |
| `Alt+1` … `Alt+9` | Go to group 1…9 |
| `Alt+←` `Alt+→` | Previous / next pane |
| `Alt+K` | Voice dictation in the Claude terminal (after setting it up, see below) |

Double-clicking a terminal name also renames it; the middle button closes the tab.

### Dictation on the computer

The microphone button uses Claude Code's `/voice` in *tap* mode (one tap starts, another stops
and sends). To turn it on, add to `~/.claude/settings.json`:

```json
"voiceEnabled": true,
"voice": { "enabled": true, "mode": "tap" }
```

and to `~/.claude/keybindings.json`, in the `Chat` context:

```json
"meta+k": "voice:pushToTalk"
```

### Claude accounts

In **Contas** (Accounts, at the bottom of the sidebar) you add accounts through Anthropic's official
login, give each one a nickname and pick the active one. "Usar" (Use) switches the global account: it
applies to every new `claude`, inside and outside Coliseu. Right-clicking a terminal pins an account to
that terminal only.

In **Projetos** (Projects), on each account card, you associate the account with groups: new
terminals in those groups use that account, and the others stay on the global one. In **Editar grupo**
(Edit group) you can limit which accounts a group accepts. A `~/.claude-*` folder with a login becomes an
account by itself; its terminals run with `CLAUDE_CONFIG_DIR` pointing to the folder, just like your
alias. These accounts never become the global one, so the login of the plain `claude` is not replaced.

## How it works

```
┌────────────────── Interface (TypeScript + xterm.js) ───────────────┐
│  sidebar: groups ▸ terminals ▸ subagents    │  tabs and splits     │
│  footer: active account + usage             │  terminal ⇄ chat     │
└───────────────▲─────────────────────────────────────▲──────────────┘
                │ Tauri IPC (desktop)                 │ WebSocket (phone)
┌───────────────┴──────────── Core (Rust) ────────────┴──────────────┐
│ tmux · PTY · agent state · context · accounts · PRs                │
│ notifications · phone HTTPS server · Web Push                      │
└──────┬──────────────────────────────────────┬──────────────────────┘
       │                                      │
 tmux -L coliseu ─► login shell ─► claude / codex     Node sidecar (Agent SDK, chat mode)
```

- **Tauri 2 + Rust** in the core, **plain TypeScript + Vite** in the interface (no framework), **xterm.js** in the terminal.
- **tmux** on its own socket (`tmux -L coliseu`), with no status bar, no prefix and no key bindings: it is only the engine that keeps sessions alive. It does not touch your tmux.
- **Agent state** without hooks: reads `~/.claude/sessions/*.json`, the transcripts in `~/.claude/projects/` and, for Codex, the terminal title and `~/.codex/session_index.jsonl`.
- **Context in use**: tokens of the main session's last reply (input + cache + output) over the model's window, read incrementally.
- **Chat mode**: a helper Node process (`sidecar/agent.mjs`) runs the Claude Agent SDK resuming the same session as the terminal.
- **Phone**: the same core serves the interface over HTTPS on the Tailscale network and sends notifications through Web Push (VAPID), with no third-party server.

Detailed specs in [`docs/`](docs/) (in Portuguese): [chat mode](docs/CHAT_SPEC.md),
[phone app](docs/MOBILE_SPEC.md) and [notifications](docs/NOTIFY_SPEC.md).

## Where the data lives

| Path | What it is |
|---|---|
| `~/.config/coliseu/config.json` | Groups, terminals, layout, preferences and remote access |
| `~/.config/coliseu/tmux.conf` | Coliseu's tmux config (generated on every start) |
| `~/.local/share/coliseu/profiles/` | Claude accounts (credentials of each account) |
| `~/.local/share/coliseu/snapshots/` | Saved history to restore after rebooting the computer |
| `~/.local/share/coliseu/tls/` | Tailscale HTTPS certificate (key with 600 permissions) |
| `~/.local/share/coliseu/push/` | VAPID keys and phones subscribed to notifications |
| `~/.local/share/coliseu/models.json` | Context window learned for each model |
| `~/.local/share/coliseu/voz/` | Voice engine and downloaded voices (only with Voice on) |

On macOS, `~/.config/coliseu` and `~/.local/share/coliseu` both live in
`~/Library/Application Support/coliseu`, and account credentials go to the Keychain.

Coliseu sends nothing outside your machine, except the calls you would make yourself:
login and usage queries for the Anthropic accounts, the GitHub API (through `gh`) and the
push notifications to your phone. With Voice on, it downloads the voice engine (from Coliseu's
releases) and the voices (from Piper's official repository); what is spoken never leaves the machine.

## Development

```bash
pnpm install && pnpm --dir sidecar install
pnpm tauri dev                          # app with live reload
cd src-tauri && cargo test              # core tests
pnpm build                              # type check + interface build
```

To test without touching the instance you use every day, run it with a separate profile:

```bash
COLISEU_PROFILE=dev pnpm tauri dev
```

The profile isolates the config (`~/.config/coliseu-dev/`), the tmux socket (`coliseu-dev`), the
snapshots and the push subscriptions. For the remote access port, use a different one from the main
instance.

Layout:

```
src/              interface (main.ts, pane.ts, chat.ts, settings.ts…)
src/mobile/       phone app (home, conversation, accounts, PRs)
src-tauri/src/    Rust core (tmux, agents, context, accounts, chat, remote, push…)
sidecar/          chat mode process (Claude Agent SDK)
public/           PWA: manifest, icons, service worker, offline screen
docs/             specs and README media
```

## Known limitations

- Linux and macOS; no Windows yet.
- Recording steps only works on Linux with X11.
- Voice only works on Linux (x86_64) for now.
- Chat mode only works with Claude; Codex shows its state and account usage, but in the terminal.
- The dictation button on the computer depends on Claude Code's `/voice` and only shows up in the desktop app.
- Bringing the window to the front when clicking a notification uses `xdotool` (X11); outside X11, it depends on the desktop environment.

## Contributing

Issues and pull requests are welcome. Before a big PR, open an issue to talk about the idea.
Keep the spirit of the project: lightweight, no hooks in Claude, no external server.

## License

[MIT](LICENSE).
