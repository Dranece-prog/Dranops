# First run

## The welcome

The first time it starts, Dranops checks what it needs and says what is
missing: the agent CLI, git, Node.js (the hooks that report a session's events
run with it), and, if you want tickets from GitHub, the GitHub CLI. "Configure"
opens the settings at the setup check; "Skip" goes on; "Don't show again" stops
the welcome.

The setup check stays in the settings (**Settings → Setup**). Each line is
fine (✓), to look at (!) or missing (✗), and says what to do. On Windows with
WSL, each running distribution has its own lines. `dranops doctor` gives the
same check in a terminal; `dranops doctor --verify` also starts a short
session to prove the hooks work with your agent CLI's version.

## A first project

A project is a folder holding a git repository. Add one in
**Settings → Projects**, or:

```sh
dranops project add <folder>
dranops project add --wsl <distro> <linux-path>   # a folder inside WSL
```

Dranops gives it a key, such as `WEB`, used to name its tickets (`WEB-1`).

## A first ticket and a first session

```sh
dranops ticket add --project WEB --title "Fix the header on small screens"
```

In the desktop app, choose **New instance**, then the project and the ticket.
The launch card shows what the start would do: the branch it creates
(`feat/WEB-1_fix-the-header…`), in a worktree of its own, the agent and the
model. **Start** opens the session in a terminal inside Dranops.

From then on, the session is an **instance** in the list, grouped by what it
needs from you. When it waits for you (an answer, a permission), Dranops
notifies you; **Ctrl+Shift+J** (**Cmd+Shift+J** on macOS) goes to the session
waiting the longest.

## Finding your way

- **Ctrl+K** (**Cmd+K** on macOS) opens the palette: type a few letters of an
  action, an instance, a project, a ticket, a note or a setting.
- **Ctrl+,** (**Cmd+,**) opens the settings: setup, projects, agents,
  appearance (theme, terminal colours, notification sound), integrations,
  advanced.
- **Journal** shows what was done on a day and what waits today, with your own
  reminders and meetings to tick off.
- The language follows `dranops config language en|fr`, or the setting.

## Trying it without your own data

```sh
npm run demo
```

starts the application with fabricated projects, tickets and sessions. It
starts no agent: its terminals only pretend.
