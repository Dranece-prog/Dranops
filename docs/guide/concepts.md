# Concepts

## Project

A folder holding a git repository, on this machine or inside a WSL
distribution. It has a key (`WEB`) and, optionally, a ticket source: GitHub
issues, a Linear team or an Asana project.

## Ticket

A piece of work. Local tickets live in Dranops; others are read from their
source with `dranops ticket sync`:

- **GitHub** issues and pull requests, through the GitHub CLI:
  `dranops project set WEB --github origin`.
- **Linear** and **Asana**, read by the agent CLI through its own connector to
  that service, so Dranops holds no token for them:
  `dranops project set WEB --linear <team key>` or `--asana <project>`. Add the
  connector to the agent CLI first, and sign in to it there. A sync runs the
  agent CLI once, and so uses your plan quota.

A ticket can span several projects: a session on it works in each.

## Instance and session

An **instance** is the work on one ticket: its branch, its worktree, its
terminals, its workflow and its cost. A **session** is a conversation of the
agent CLI; an instance has one, which can be resumed after a restart.

An instance is active, asleep (put aside, kept), or archived (its worktree
removed once its branch is safe). **Forget** removes it from Dranops only.

Sessions started outside Dranops show too, read from the agent CLI's files.
**Adopt** makes one an instance; on Windows and macOS (and on Linux with
`wmctrl`, in an X11 session), Dranops can bring its terminal window to the
front.

## Status

Each session shows what it needs: working, waiting for your answer, asking a
permission, idle, ended. The status comes from the hooks Dranops gives the
sessions it starts, for those sessions only; your own hooks and status line
keep running.

## Agents

The agent CLI's agent definitions: yours, and each project's. Dranops lists
them, proposes the missing ones (a project manager, specialists), and creates
one only once you have read it. On a ticket, a session runs as your
`project-manager` agent when you have one: it hands each step to the agent that
fits.

Roles above the tickets:

- the **orchestrator**, docked at the bottom of the window, talks with you
  about Dranops as a whole and never changes files;
- a **master** groups the tickets of one feature and is your single contact
  for it; its children keep their own workflows.

## Cards

A session started by Dranops can use Dranops' tools: list instances, projects,
tickets and agents, write notes, notify you. What would act (start a session,
create an agent, sync tickets, add a service) it can only **propose**: the
proposal waits as a card until you approve or reject it.

## Cost and quotas

Each instance and each ticket shows its cost (the API-price equivalent of what
it used) and its context. The plan quotas (the 5-hour and 7-day windows) come
from the sessions that report them, or from a short run of the agent CLI on a
click or on a schedule you set (off by default).

## Where things are kept

- Dranops' data: `~/.dranops`, or `DRANOPS_DATA_DIR`. Each finished job adds a
  line to `runs.jsonl` there.
- The agent CLI's files are read, never written.
- Secret variables of services go to the system's credential store, never to
  Dranops' files.
