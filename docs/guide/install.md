# Install

Dranops is not published as a package. You take it from its repository and
build it on the machine that runs it. Nothing is signed and nothing checks
for updates: to update, you pull and build again.

## What the machine needs

- **Git** and **Node.js 20.19 or later**.
- **The agent CLI**, installed and signed in. Dranops looks for it on the
  `PATH`; `DRANOPS_AGENT_PATH` names it when it is elsewhere.
- **On Linux**, the tools that compile the terminal module during `npm ci`:
  Python 3, make and a C++ compiler. On Debian and Ubuntu:

  ```sh
  sudo apt install python3 make g++
  ```

  Windows and macOS need none: the module comes compiled for them.

- **Optional**: the GitHub CLI (`gh`), signed in, for tickets from GitHub
  issues and for opening pull requests.

## Build

```sh
git clone https://github.com/<user>/dranops.git
cd dranops
npm ci
npm run package
```

`npm run package` builds the application for this machine, then says where it
is and what is left to do.

### Windows

The result is an installer, `apps/desktop/release/Dranops Setup <version>.exe`.
Run it: it installs Dranops for your account, with a Start menu entry. As the
installer is not signed, Windows SmartScreen may warn: choose "More info", then
"Run anyway".

### macOS

The result is `apps/desktop/release/mac-arm64/Dranops.app` on Apple silicon,
`apps/desktop/release/mac/Dranops.app` on Intel. Move it to Applications, or
open it where it is.

The application carries a local signature, made on your Mac with no developer
account. macOS lets it start because it was built there. A copy built on
another Mac and downloaded would be stopped: build it on each Mac.

### Linux

The result is a folder, `apps/desktop/release/linux-unpacked`; the application
is `dranops` in it. Start it from there, or link it from a folder on your
`PATH`.

Ubuntu 24.04 and later keep programs from making the user namespaces that
Electron's sandbox needs, unless an AppArmor profile allows it. Without the
profile, Dranops stops at once with "The SUID sandbox helper binary was found,
but is not configured correctly". `npm run package` prints the two commands
when your system has that rule; you run them once:

```sh
node apps/desktop/scripts/linux-apparmor.mjs | sudo tee /etc/apparmor.d/dranops
sudo apparmor_parser -r /etc/apparmor.d/dranops
```

The profile names the application by its path: if you move the folder, run the
two commands again. The sandbox stays on.

## The command line

The same build gives the `dranops` command line:

```sh
npm run build
node packages/cli/dist/bin.js --help
```

This guide writes `dranops` for `node packages/cli/dist/bin.js`; an alias or a
small script on your `PATH` saves the typing.

## Update

```sh
git pull
npm ci
npm run package
```

On Windows, run the new installer; on macOS, replace the application in
Applications. Your projects, tickets and instances are kept: they live in
`~/.dranops` (or in `DRANOPS_DATA_DIR`), not in the application.
