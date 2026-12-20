# Dranops

> **Status: early.** A command line (projects, local tickets, agent sessions
> started and tracked by Dranops, each on its own branch) and a desktop app for
> Windows, macOS and Linux that shows every session with what needs you and
> notifies you. The
> plan is in [docs/plan](docs/plan/README.md).

The [user guide](docs/guide/README.md) covers installing, the first run,
the concepts, workflows, support mode, services and troubleshooting.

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
- On Linux, the tools that compile the terminal module during `npm ci`:
  Python 3, make and a C++ compiler (on Debian and Ubuntu:
  `sudo apt install python3 make g++`). Windows and macOS need none: the
  module comes compiled for them.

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
dranops start --ticket <KEY-n>                # agent session on a ticket, in this terminal
                                              #   (on branch feat/<KEY-n>_<short-name>;
                                              #   --branch <name> or --no-branch to choose)
dranops start --ticket <KEY-n> --scope review # analyse, implement, test or review only;
                                              #   --effort <level>, --add-project <KEY>
dranops start --ticket <KEY-n> --dry-run      # what a start would do, changing nothing
dranops start --free                          # a session with no project, in a folder of its own
dranops project set <KEY> --github origin     # take the project's tickets from GitHub too
dranops ticket sync                           # read GitHub issues and pull requests (through gh)
dranops ticket list --filter "label:bug -assignee:@me"  # remembered per project
dranops fetch <project>                       # refresh origin (with ticket sync, the only network calls)
dranops usage                                # plan quotas (5-hour and 7-day windows) and their resets
dranops doctor [--verify]                    # agent CLI, git, Node.js on each side; --verify checks the hooks
dranops worktree list                         # worktrees of instances, with branch, age and size
dranops resume <instance|ticket>              # bring its conversation back
dranops sleep|archive|forget <instance>       # put it aside, or drop it from Dranops
dranops sessions --watch                      # agent sessions and what needs you
dranops watch --bell                          # one line each time a session needs you
dranops seen <session-id-prefix>              # mark an answer as read
dranops config language fr                    # language of the prompts Dranops writes
dranops agent list                            # the agent CLI's agents: yours and each project's
dranops agent proposals                       # agents worth creating; created only on request:
dranops agent create <name> --proposed [--project <KEY>]
dranops agent edit <name> --model sonnet      # changes only what is given
dranops start --ticket <KEY-n> --workflow shipped-standard  # one step after the other
dranops workflow <instance|ticket>            # its steps, modes, models and costs
dranops workflow mode|model <instance> <step> <value>
dranops gate <instance> <step> approve|rework --comment "..."
dranops step <instance>                       # run the next steps, up to a gate
```

`dranops --help` lists every command. Data is stored in `~/.dranops`, or in
`DRANOPS_DATA_DIR`.

Sessions are read from the agent CLI's local files; Dranops never writes to them
and never edits your agent settings. Agent definitions (`.claude/agents`) are
written only by `dranops agent create`, which never replaces a file, and
`dranops agent edit`, which keeps the fields Dranops does not know. A session
started with `dranops start` also gets, for that session only, hooks and a
status line that report its events to Dranops: this is how a pending permission
request is seen. Your own hooks keep running and your own status line is still
shown.

A session started by Dranops also gets Dranops' tools (`--mcp-config`, next to
your own tool servers): it can list instances, projects, tickets and agents,
preview a start, write notes and notify you. What would act, such as starting a
session, creating an agent or syncing tickets, it can only propose: the
proposal waits as a card in the desktop app until you approve or reject it, and
the agent reads your decision. The tools answer only while the desktop app
runs; otherwise they say so at once. On a ticket, a session runs as your
`project-manager` agent when you have one (`dranops agent proposals` offers
it): it hands each step to the agent that fits. `--no-manager` or `--agent`
choose otherwise. A session in a worktree, or on a ticket of several projects,
is given the projects' agents it would not find in its folder.

For a project inside WSL, the session runs with the agent CLI of the
distribution when it has one, otherwise with the Windows one;
`dranops project set <KEY> --agent-side windows|wsl|auto` chooses. The Windows
agent CLI does not change files inside a distribution without your approval, so
the distribution's own agent CLI is the one to prefer. A ticket whose projects
are on both sides needs one instance per side; `start` says which project it
leaves out.

### Workflows

`start --workflow <template>` runs a ticket as a series of steps (analysis,
plan, implementation, tests, reviews, delivery), in one conversation, each in
its own agent CLI process with its model, its permissions and its prompt. A
step is automatic or waits for you; the shipped templates (trivial, standard,
critical) make the delivery wait. `--mode <step>=auto|human` and
`--step-model <step>=<model>` change a step for this job; `dranops workflow`
changes it later.

An agent can make a step safer (human, or a more capable model) at once; only
you make it automatic or cheaper: the analysis proposes it on a card. A step
that fails runs again on a more capable model. Each step done leaves its
summary on the ticket, and its cost shows on the instance. After a step that
changes the branch, Dranops suggests the reviews the change calls for
(security, performance, dead code); `dranops workflow add <instance> <review>`
adds one. When the delivery is done, Dranops opens the branch's pull request
(through gh) and comments on the GitHub issue, or notes it on a local ticket.
Each finished job adds a line to `~/.dranops/runs.jsonl`.

## Desktop app

```sh
npm run demo                              # fabricated data, starts no agent
npm run start -w @dranops/desktop         # your projects and sessions
npm run package                           # the application, built for this machine
```

### Build the application

Dranops is not published as a package: it is built from this repository, on
the machine that runs it, after `npm ci`. `npm run package` builds for the
platform it runs on and says where the result is:

- **Windows**: an installer, `apps/desktop/release/Dranops Setup <version>.exe`,
  that installs for your account. It is not signed, so Windows may warn.
- **macOS**: `apps/desktop/release/mac-arm64/Dranops.app` (`mac` on an Intel
  Mac), to move to Applications. It carries the local signature macOS asks
  for, with no developer account; built on another Mac and downloaded, it
  would be stopped.
- **Linux**: `apps/desktop/release/linux-unpacked/dranops`, started from there.
  On Ubuntu 24.04 and later, Electron's sandbox needs an AppArmor profile,
  installed once with `sudo`: the command prints the two lines to run.

To update: `git pull`, `npm ci`, `npm run package` again.

The window shows projects, tickets and every agent session, grouped by what
they need from you, with the detail of the one you select (status, reason,
branch, cost, context, last answer). It notifies you when a session waits for
you and the window is not looking at it. Ctrl+Shift+J goes to the session
waiting the longest. "Open in terminal" resumes a session in Windows Terminal
(or a console window), Terminal.app on macOS, or the desktop's terminal on
Linux; it needs Node.js on the PATH. The language follows
`dranops config language`.

The launch card chooses a ticket's workflow and the mode and model of each
step; the instance shows its steps, approves or reworks a gate, and saves its
workflow as a template, which the template editor changes.

The Agents button lists your agents and each project's, and proposes the
missing ones, created only once you have read them. Proposals from agents show
above the lists: Review opens the launch card or the agent form filled with the
proposal, so nothing happens until you start or create it there.

## Layout

| Path                    | Contents                                   |
| ----------------------- | ------------------------------------------ |
| `packages/core`         | Pure TypeScript logic, no I/O framework    |
| `packages/node`         | Files, processes, git and WSL access       |
| `packages/agent-claude` | Reads the agent CLI's local files          |
| `packages/hooks`        | Scripts the agent CLI runs for its events  |
| `packages/cli`          | Command-line entry point (`dranops`)       |
| `apps/desktop`          | Desktop app (Electron, React)              |
| `scripts`               | Repository tooling (forbidden-terms check) |
| `docs/adr`              | Architecture decision records              |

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
| `npm run demo`            | Build and start the desktop app in demo mode       |
| `npm run e2e`             | Build the desktop app and run its Playwright tests |

## Contributing

This project does not accept external contributions. Pull requests and
issues from outside the project will be closed without review. You are free to
fork it under the terms of the license.

## License

[MIT](LICENSE)
