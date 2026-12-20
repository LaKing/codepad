# Codepad 4

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Runtime: Node.js ESM](https://img.shields.io/badge/Node.js-ESM-339933.svg)](#architecture)
[![UI: Vue 3 + Vuetify](https://img.shields.io/badge/UI-Vue%203%20%2B%20Vuetify-42b883.svg)](#architecture)
[![Editor: CodeMirror 6](https://img.shields.io/badge/Editor-CodeMirror%206-d30707.svg)](#features)
[![AI: MCP Server](https://img.shields.io/badge/AI-MCP%20Endpoint-7c3aed.svg)](#mcp-endpoint-for-ai-assistants)

**A self-hosted, browser-based collaborative IDE that runs directly on your server.**  
Edit files live with your team, run persistent server-side terminals, inspect Git history and logs, trigger project toolbar scripts, and connect AI coding assistants over MCP — all from a single browser tab.

---

## Features

| Area | What Codepad 4 gives you |
|---|---|
| **Real-Time Collaborative Editing** | CodeMirror 6 with multi-user collab sync, live cursors, selections, online user presence, Prettier formatting, ESLint diagnostics, and live Markdown preview. |
| **Live File Tree & Workspaces** | Multi-project discovery, `inotifywait`-backed real-time filesystem sync, drag-and-drop upload, download, rename, copy, delete, and `.codepadignore` exclusions. |
| **Persistent Terminals** | Server-side PTY sessions streamed over Socket.IO (`xterm.js`) that survive disconnects and support clickable file/line links directly into the editor. |
| **Git, Search & Logs** | Browse commit history, inspect inline diffs, restore files, run fast content/filename search across projects, and tail live project logs in the browser. |
| **Toolbar Scripts** | Expose root `.sh` scripts with a `# CODEPAD` header as one-click toolbar actions right inside the IDE. |
| **AI Assistant Integration (MCP)** | Dedicated HTTP MCP thread (`:7901`) lets AI agents inspect open pads, read/open files, check cursor position, and navigate workspaces. |
| **Modern Multi-Theme UI** | Vue 3 + Vuetify 3 + Pinia, keyboard-first navigation, resizable split panes, English/Hungarian UI, and Light, Dark, Cobalt, and Daylight themes. |

---

## Architecture

Codepad 4 is a complete v4 rewrite built on ESM (`.mjs`) modules over the **Boilerplate v4** framework:

```mermaid
flowchart LR
    Browser["Browser (Vue 3 + Vuetify + CodeMirror 6 + xterm.js)"]
    Codepad["codepad thread (:9001 HTTPS)\nFastify + Socket.IO + PTY + inotifywait"]
    MCP["mcp thread (:7901 HTTP)\nModel Context Protocol endpoint"]
    FS["Server Projects & Filesystem"]
    AI["AI Coding Assistants"]

    Browser <-->|"HTTPS / Socket.IO"| Codepad
    AI <-->|"HTTP MCP (localhost)"| MCP
    MCP <-->|"Internal IPC"| Codepad
    Codepad <-->|"Live Watch & PTY"| FS
```

- **`@codepad-modules/`** — Codepad 4 application modules (`basicauth`, `codemirror`, `codepad`, `codepad-thread`, `files`, `filetree`, `formatter`, `git`, `init-codepad`, `logs`, `pad`, `presence`, `projects`, `search`, `terminal`, `toolbar`, `usagelog`, `workspaces`).
- **`@boilerplate*`, `@fastify-modules`, `@installation-modules`, `@system-modules`, `@vue-modules`** — bundled Boilerplate v4 framework collections (no external monorepo required to run).

---

## Quick Start

### Prerequisites

- **Runtime:** Any **Linux** host, VM, or container with Node.js, `git`, `inotify-tools`, `flock`, and `jq`.
- **Automated installer (`install.sh`):** A **`dnf`-based Linux** distribution (Fedora / RHEL family) with `systemd`, root access, `git`, and system `nodejs` (`/usr/bin/node`, used by the installer alongside the NVM runtime). On Debian/Ubuntu or other distributions, install the system packages and run the module `npm` installs manually.
- Internet access for system packages, Node.js, and npm dependencies.

### Install

> [!NOTE]
> Read what `install.sh` does before running it: it runs as root, **removes `httpd` (Apache) if installed**, creates the `codepad` system user (`/var/codepad`), generates an SSH key and adds it to `authorized_keys`, installs system packages (`dnf`) and Node.js (`nvm`), installs npm dependencies from lockfiles, and enables/starts `codepad.service` in production mode. It expects the repository at `/var/codepad/codepad4`.

Run as root:

```bash
dnf -y install git nodejs
git clone --branch main https://github.com/LaKing/codepad.git /var/codepad/codepad4
cd /var/codepad/codepad4
bash install.sh
```

Codepad listens on **port `9001` (HTTPS)** and exposes the MCP server on **port `7901` (HTTP)**. Open port `9001` in the firewall if needed:

```bash
firewall-cmd --permanent --add-port=9001/tcp
firewall-cmd --reload
```

Keep port `7901` local — do **not** expose it to a public network.

### Create Your First User

Provision a user by writing an initial `.password` file (replace `alice` with your username). Run as root:

```bash
install -d -o codepad -g codepad -m 700 /var/codepad/codepad4/users /var/codepad/codepad4/users/alice
read -rs -p "Password: " pw
( umask 077; printf '%s' "$pw" > /var/codepad/codepad4/users/alice/.password )
chown codepad:codepad /var/codepad/codepad4/users/alice/.password
unset pw
```

On first login, Codepad automatically replaces `.password` with a SHA-512 `.hash` file. Open `https://<host>:9001/` and sign in.

Codepad also supports `config/users.json` and IP-based auto-login (`.ip` files) — see [`@codepad-modules/basicauth/module.md`](@codepad-modules/basicauth/module.md) for all credential options.

---

## MCP Endpoint for AI Assistants

Codepad 4 ships with a dedicated `mcp` thread (`http://localhost:7901/mcp` in production, `7900` in development) so local AI assistants can interact with your live editor session (open workspaces, open pads, cursor position, folder tree, and file content).

```json
{
  "mcpServers": {
    "codepad": {
      "type": "http",
      "url": "http://localhost:7901/mcp"
    }
  }
}
```

---

## Security

> [!CAUTION]
> **Full shell & file access:** Authenticated Codepad users can edit files and run shell commands as the `codepad` system user. Grant access only to trusted users.

> [!WARNING]
> **Loopback auth bypass:** Connections from `127.0.0.1` or `::1` bypass password authentication (used by local MCP). A reverse proxy or SSH tunnel on the same host connects from loopback and would grant unauthenticated access to every visitor.
> - Do **not** place Codepad behind a same-host reverse proxy unless that proxy enforces authentication on every request.
> - For a proxy on a separate host, list only that proxy's address in `trustProxy` inside `config/fastify-options.json`.

---

## Development Mode

When `NODE_ENV` is not `production`, Codepad runs in development mode on ports `443` (HTTPS) and `7900` (MCP).

Dev-mode password login (`******` for any username) is **disabled by default**. To opt in on an isolated development host, add the following to `.env` and restart:

```bash
ALLOW_DEVEL_LOGIN=1
```

Production mode always ignores this flag.

---

## Documentation

- [Codepad Modules Reference](@codepad-modules/documentation.md)
- [Full Module Index](documentation/documentation.md)
- [Boilerplate v4 Framework Docs](@boilerplate/documentation/README.md)

---

## Legacy Codepad 2

Codepad 4 supersedes Codepad 2. The retired v2 codebase remains archived on the [`v2` branch](https://github.com/LaKing/codepad/tree/v2) and [`v2.3.126` tag](https://github.com/LaKing/codepad/tree/v2.3.126).

---

## License

Codepad 4 is released under the [MIT License](LICENSE). Third-party packages and vendored files retain their respective licenses.
