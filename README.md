# Dranops

> **Status: early.** This repository is a skeleton. There are no features yet.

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

## Layout

| Path            | Contents                                   |
| --------------- | ------------------------------------------ |
| `packages/core` | Pure TypeScript logic, no I/O framework    |
| `packages/cli`  | Command-line entry point (`dranops`)       |
| `scripts`       | Repository tooling (forbidden-terms check) |
| `docs/adr`      | Architecture decision records              |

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
