# Troubleshooting

Start with the setup check (**Settings → Setup**, or `dranops doctor`): it
says what is missing and what to do.

## The agent CLI is not found

Install it and make sure a new terminal finds it. On macOS and Linux, Dranops
reads the `PATH` of your login shell when it starts, as an application started
from the Dock or a menu does not inherit it. If the agent CLI is elsewhere, set
`DRANOPS_AGENT_PATH` to its full path.

## A session's status never changes

The status comes from hooks run with Node.js. Check that Node.js 20 or later is
found, then run `dranops doctor --verify`: it starts one short session (one model
call) and checks
that its events arrive.

## Tickets from GitHub do not come

Install the GitHub CLI, run `gh auth login`, then `dranops ticket sync`.

## Tickets from Linear or Asana do not come

They are read by the agent CLI's connector to that service. The setup check
says whether the connector is missing, signed out or not connecting, and in
which folder to run the agent CLI to fix it (`/mcp` signs in).

## Linux: Dranops stops at once with a sandbox message

"The SUID sandbox helper binary was found, but is not configured correctly":
your system restricts user namespaces (Ubuntu 24.04 and later). Install the
AppArmor profile as [Install](install.md#linux) says. If you moved the
application folder since, install it again: it names the folder.

## Linux: secret variables cannot be read

Secret variables need `secret-tool` (package `libsecret-tools`) and a running
Secret Service: GNOME Keyring or KWallet, which a desktop session starts.

## Linux: "Open in terminal" says no terminal could be opened

Dranops uses the system's chosen terminal (`x-terminal-emulator`), else GNOME
Terminal, Konsole, Xfce Terminal, kitty, Alacritty or xterm. Install one of
them.

## Linux: a window cannot be brought to the front

That needs `wmctrl`, in an X11 session. Under Wayland, the terminal's window
cannot be found: switch to it yourself.

## macOS: the application "cannot be opened"

A copy built on another Mac is stopped. Build it on this Mac with
`npm run package`.

## Windows: SmartScreen warns about the installer

The installer is not signed. Choose "More info", then "Run anyway".

## A WSL project cannot be read

Its distribution is stopped: start it (open a terminal in it), then check
again. A session on a stopped distribution starts it.

## Something else

The command line gives the same views in a terminal: `dranops sessions`,
`dranops project show <key>`, `dranops workflow <instance>`. Your data is in
`~/.dranops` (or `DRANOPS_DATA_DIR`).
