# Dranops

> **Status: early.** Version 1 is a command line: projects, local tickets and a
> read-only view of agent sessions. There is no user interface yet. The plan is in
> [docs/plan](docs/plan/README.md).

## Problem

AI coding agents ship as command-line tools that keep their state — sessions,
logs, settings — in local files. Working with that state usually means reading
raw files by hand or wiring the agent into something that talks to a model API
directly. Dranops aims to be a local companion that drives the agent CLI the way
a person would and makes its local data easy to inspect, without ever touching
a model API itself.

## Architectural principle

**Dranops never calls a model API.** It launches the agent CLI as a child
process and reads the files that CLI writes on the local machine. It needs no
API key and never borrows, stores or forwards a token. Any authentication is
the agent CLI's own business.

## Requirements

- Node.js 20 or later (CI runs on Node 22). The development tooling (ESLint,
  Vite/Vitest) needs Node 20.19 or later.
- Windows, macOS or Linux.

## Install

```sh
git clone https://github.com/<user>/dranops.git
cd dranops
npm ci
npm run build
node packages/cli/dist/bin.js --help
```

## Usage

`dranops` below stands for `node packages/cli/dist/bin.js`.

```sh
dranops project add <folder>                  # a Windows, macOS or Linux folder
dranops project add --wsl <distro> <path>     # a folder inside WSL
dranops ticket add --project <KEY> --title "Do something"
dranops sessions --watch                      # agent sessions and what needs you
dranops seen <session-id-prefix>              # mark an answer as read
```

`dranops --help` lists every command. Sessions are read from the agent CLI's
local files; Dranops never writes to them. Data is stored in `~/.dranops`, or in
`DRANOPS_DATA_DIR`.

## Layout

| Path                    | Contents                                   |
| ----------------------- | ------------------------------------------ |
| `packages/core`         | Pure TypeScript logic, no I/O framework    |
| `packages/node`         | Files, processes, git and WSL access       |
| `packages/agent-claude` | Reads the agent CLI's local files          |
| `packages/cli`          | Command-line entry point (`dranops`)       |
| `scripts`               | Repository tooling (forbidden-terms check) |
| `docs/adr`              | Architecture decision records              |

A desktop app may later live under `apps/desktop`.

## Scripts

Run from the repository root:

| Script                    | What it does                                       |
| ------------------------- | -------------------------------------------------- |
| `npm run typecheck`       | Type-check every package (`tsc --noEmit`)          |
| `npm run lint`            | ESLint with typescript-eslint (type-aware)         |
| `npm test`                | Vitest, once                                       |
| `npm run build`           | Compile every package to `dist/`                   |
| `npm run format`          | Format tracked files with Prettier                 |
| `npm run format:check`    | Check formatting of tracked files                  |
| `npm run check:forbidden` | Scan files and commit messages for forbidden terms |

## Contributing

This project does not accept external contributions. Pull requests and
issues from outside the project will be closed without review. You are free to
fork it under the terms of the license.

## License

[MIT](LICENSE)
