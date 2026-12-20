# Codepad 4

Codepad is a collaborative code editor that runs on your server. You use it in a web browser. Several users can edit the same file at the same time.

## Functions

- Collaborative editing with live cursors and user presence (CodeMirror 6)
- File tree with upload, download, rename, copy and delete
- Persistent server-side terminals
- Content search and file name search
- Git history, diff view and file restore
- Live view of project log files
- MCP endpoint for AI assistants

Codepad 4 is a Node.js application on the Boilerplate framework. The framework source is included in the `@boilerplate*`, `@fastify-modules`, `@installation-modules`, `@system-modules` and `@vue-modules` directories. The Codepad source is in `@codepad-modules`.

## Codepad 2

Codepad 4 replaces Codepad 2. Codepad 2 is archived and gets no updates. Its source is available on the [`v2` branch](https://github.com/LaKing/codepad/tree/v2) and at the [`v2.3.126` tag](https://github.com/LaKing/codepad/tree/v2.3.126).

## Installation

### Prerequisites

- A Fedora host with systemd. Use a dedicated host, virtual machine or container.
- Root access.
- Internet access for `dnf`, Node.js and npm packages.
- `git` and system `nodejs` (`/usr/bin/node`, used by the installer alongside the NVM runtime).

### What the installer changes

Read this list before you start `install.sh`. The installer:

- must run as root;
- **removes the Apache package (`httpd`)** if it is installed;
- creates the `codepad` user with the home directory `/var/codepad`;
- makes an SSH key for this user and adds the key to the user's `authorized_keys`;
- installs system packages with `dnf`, and Node.js with `nvm`;
- installs the npm dependencies from the lockfiles;
- installs, enables and starts `codepad.service` in production mode.

The installer expects the source in `/var/codepad/codepad4`. It does not copy the source to that directory.

### Procedure

Run these commands as root:

```bash
dnf -y install git nodejs
git clone --branch main https://github.com/LaKing/codepad.git /var/codepad/codepad4
cd /var/codepad/codepad4
bash install.sh
```

Codepad listens on port `9001` (HTTPS). The MCP endpoint listens on port `7901` (HTTP). If necessary, open port `9001` in the firewall:

```bash
firewall-cmd --permanent --add-port=9001/tcp
firewall-cmd --reload
```

Do not open port `7901` to a public network.

### Add a user

Write the initial password of the user to a `.password` file. Run these commands as root, and replace `alice` with the username:

```bash
install -d -o codepad -g codepad -m 700 /var/codepad/codepad4/users /var/codepad/codepad4/users/alice
read -rs -p "Password: " pw
( umask 077; printf '%s' "$pw" > /var/codepad/codepad4/users/alice/.password )
chown codepad:codepad /var/codepad/codepad4/users/alice/.password
unset pw
```

At the first login, Codepad replaces `.password` with a SHA-512 hash in `.hash`. Then open `https://<host>:9001/` and log in. For the other credential sources, refer to [the `basicauth` module](@codepad-modules/basicauth/module.md).

## Security

**A Codepad user can edit files and run commands as the `codepad` system user. Give access only to persons that you trust.**

**WARNING: Connections from the loopback address bypass authentication.** Codepad does not ask for a password when the TCP peer is `127.0.0.1` or `::1`. A reverse proxy on the same host connects from the loopback address. Thus, all its visitors get access without a password.

- Do not put Codepad behind a reverse proxy on the same host, unless the proxy authenticates every request.
- The same rule applies to SSH tunnels and other local port forwarders.
- If the proxy runs on a different host, set `trustProxy` in `config/fastify-options.json` to the address of that proxy only.

## Development mode

Codepad runs in development mode when `NODE_ENV` is not `production`. In development mode, the default ports are `443` (Codepad) and `7900` (MCP).

Development mode can accept the password `******` for any username. This login is off by default. To enable it, add this line to `.env` and restart Codepad:

```bash
ALLOW_DEVEL_LOGIN=1
```

Use this setting only on an isolated development host. Production mode ignores it.

## Documentation

- [Codepad modules](@codepad-modules/documentation.md)
- [Module index](documentation/documentation.md)
- [Framework documentation](@boilerplate/documentation/README.md)

## License

Codepad is available under the [MIT License](LICENSE). Third-party packages and vendored files keep their own licenses.
