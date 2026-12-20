# Dranops development plan

This folder holds the development plan, one file per version. Each version is
small enough to be validated on its own and leaves the application usable. Later
versions build on what earlier ones proved; nothing is implemented "all at once".

The plan is a working document: when a validation phase shows that an
assumption was wrong, the plan is amended in the same pull request as the fix,
and the change is explained in the version file's **Revisions** section.

## Vision

Dranops lets one person work on **several projects in parallel**, and on
**several tickets per project in parallel**, by delegating the work to AI coding
agents and keeping a clear overview of what needs a human.

- **Projects, tickets and ticket tracking** are first-class concepts. Tickets come
  from Dranops itself (local tickets) or from external services (GitHub issues
  first, then other trackers through adapters).
- **Resolution is reliable, cheap and as automatic as possible.** Each ticket runs
  through a workflow of steps (analysis, plan, implementation, tests, reviews,
  delivery). Each step is either **automatic** or **human**. When configuring an
  instance, the user validates which steps are automatic, starting from a
  **workflow template**; the analysis step may propose adjustments based on the
  ticket's complexity and goal, including the model each step runs on. The user can change any step's mode throughout
  the instance's life. An agent may switch an automatic step back to human when
  it sees a risk, never the reverse. Automatic steps need no click.
- **Workflows are configurable.** Steps, their order, modes, agents and models
  can be edited and saved as templates (global or per project), then applied to
  an instance.
- **Scope can be limited.** By default an agent runs the whole chain. The user can
  restrict a job to one part (only test, only review), including on a ticket
  inherited from another job.
- **The user knows when to act.** An overview shows every project, ticket and
  agent; the user is notified when a ticket needs them, and only then.
- **Agents are specialised.** Project agents, agents for a part of a large project,
  and transverse skill agents. The user launches a **project-manager agent** that
  delegates to specialised sub-agents. Several tickets of one feature can be
  grouped under a **master agent** that coordinates them and talks to the user. An
  **orchestrator** manages the application as a whole and may delegate analysis or
  research, but never implements anything.
- **Not everything is a ticket.** An agent can be launched without a ticket, and
  even without a project, like opening the agent CLI in a terminal.
- **A ticket can span several projects**; its agent then works in several
  repositories.
- **Support mode.** An agent assists the user with a support request: it guides the
  diagnosis, proposes commands, and the user runs them in a side-by-side SSH
  terminal with one click. Results go back to the agent through a **secret
  filter**, which the user can turn off.
- **Nothing is lost.** Agent instances survive closing or crashing the application
  and come back as they were. Instances can be put to sleep and archived.
- **Services.** Named command lines (an SSH tunnel, a development server) that run
  at startup or on one click, each in its own terminal, with a health indicator.
- **Windows and WSL.** A project can live on Windows or inside a WSL
  distribution, and the agent CLI can run on either side. Both are supported from
  v1.

## Principles

These hold in every version. A change to one of them needs an ADR.

1. **No model API.** Dranops launches the agent CLI as a child process and reads
   its local files. It needs no API key and never borrows a token. Costs shown are
   API-price equivalents, a load indicator, not a bill.
2. **The user authorises every action.** An action happens either because the
   user clicked, or because it belongs to a workflow step the user set to
   automatic: automatic steps need no click. The user can change a step's mode at
   any time. An agent may switch an automatic step to human when it sees a risk
   (with its reason, and the user is notified); it can never switch a human step
   to automatic, only propose it. Anything an agent asks Dranops to do outside an
   automatic step becomes a card the user approves. Commands on a remote machine
   (support mode) always need a click.
3. **No implicit network.** No background fetch, no telemetry. Synchronising a
   ticket source happens on a click or on a schedule the user set.
4. **Status is read, not guessed.** Session status comes from facts (hook events,
   process state, transcript records), with transcript-only derivation as a
   fallback.
5. **Failures are visible.** Every click ends in a visible result or a message that
   says why not. Every background service checks that it is reachable and shows it.
   Every safeguard (a cap, a timeout, a refusal) has a test proving it triggers.
6. **One agent boundary.** Everything specific to the agent CLI (where it writes,
   how to launch it, what its hooks send) lives behind one adapter. The rest of the
   code consumes neutral types.
7. **Pure decisions, tested.** Every decision rule lives in a pure module (no
   Electron, no DOM, no direct disk access: inputs are passed in) and has tests.
8. **English everywhere.** Code, identifiers, comments, tests, fixtures and
   documents are in English. The two exceptions are translations: the prompts
   Dranops writes for agents, and the interface's translation files. The user
   interface goes through `t()` from its first string; one language setting
   (English by default, French) drives both.
9. **Cross-platform, Windows and WSL first.** Windows is the first fully
   supported platform, **including WSL** from v1: projects stored in a WSL
   distribution, and agent sessions running inside one. macOS and Linux stay green
   in CI at every version and are finalised in v13. Platform-specific code sits
   behind small interfaces (clipboard, secret storage, IPC endpoint, shortcuts,
   execution environment).

## Glossary

| Term              | Meaning                                                                                                       |
| ----------------- | ------------------------------------------------------------------------------------------------------------- |
| Project           | A local repository (or several) with its settings: base branch, conventions, default agents, services.        |
| Ticket            | A unit of work from a source (local, GitHub, other trackers). May target several projects.                    |
| Ticket source     | An adapter that lists, reads and optionally updates tickets of one service.                                   |
| Job               | What an agent is asked to do on a ticket: the full chain, or a limited scope (analyse, test, review...).      |
| Workflow          | The ordered steps of a job. Each step is automatic or human.                                                  |
| Workflow template | A saved workflow (steps, modes, agents, models), global or per project, applied when configuring an instance. |
| Environment       | Where a project lives and a command runs: the host system (`host`) or a WSL distribution (`wsl:<distro>`).    |
| Gate              | A human step: the workflow stops and a card waits for the user's decision.                                    |
| Instance          | One running unit of work: an agent session, its terminals and its git isolation. Survives restarts.           |
| Session           | One conversation of the agent CLI, identified by its session id.                                              |
| Agent             | A definition (prompt, tools, model) the agent CLI can run. Scoped to a project, a part of one, or a skill.    |
| Role              | The place of an agent in the hierarchy: orchestrator, master, project manager, specialist.                    |
| Support session   | An instance dedicated to a support request, with an SSH terminal and a secret filter.                         |
| Service           | A named command line run in a terminal at startup or on click, with a health check.                           |
| Card              | A proposal waiting for the user (an action, a gate, a command). The only way an agent triggers a side effect. |

## Versions

| Version       | Theme                            | Usable result                                                                                      |
| ------------- | -------------------------------- | -------------------------------------------------------------------------------------------------- |
| [v1](v1.md)   | Domain core and session observer | CLI that manages projects and local tickets and lists agent sessions (Windows and WSL) with status |
| [v2](v2.md)   | Launching and exact status       | CLI that launches tracked agent sessions with hooks; exact "needs you" status                      |
| [v3](v3.md)   | Git isolation and groundwork     | CLI that gives each instance its branch and worktree; store safe for several writers; cost shown   |
| [v4](v4.md)   | Desktop shell                    | Windows desktop app showing the overview, with notifications, in English and French                |
| [v5](v5.md)   | Terminals and instances          | Agents run in embedded terminals; instances survive restarts; sleep and archive                    |
| [v6](v6.md)   | Tickets and dispatch             | GitHub issues, multi-project tickets, ticket ⇄ branch ⇄ pull request, dispatch card                |
| [v7](v7.md)   | Agents and tools                 | Agent registry, tool server and cards, project manager; sessions without ticket or project         |
| [v8](v8.md)   | Ticket workflow                  | Configurable workflow templates, automatic or human steps, gates, limited scopes                   |
| [v9](v9.md)   | Roles and hierarchy              | Orchestrator and master agents over several tickets                                                |
| [v10](v10.md) | Services                         | Startup and one-click services with health checks                                                  |
| [v11](v11.md) | Support mode                     | Guided diagnosis, side-by-side SSH, one-click commands, secret filter                              |
| [v12](v12.md) | Insight and comfort              | Cost per ticket, journal, command palette, layout tree, more ticket sources                        |
| [v13](v13.md) | Cross-platform release           | macOS and Linux finished; built from the repository; end-to-end demo                               |

v1 to v6 are done (tags `v0.1.0` to `v0.6.0`).

The order is deliberate. Observation and status come first (v1, v2) because
everything else depends on knowing reliably what a session is doing. Git
isolation (v3) follows at once: working on several tickets of one project in
parallel is the first promise of the vision, and it needs no interface. The
desktop app (v4) arrives on a core that is already tested. Terminals (v5) come
before tickets (v6) so that dispatching has somewhere to run. Tools and cards
(v7) come before the workflow (v8) because the workflow is driven by agents
reporting through those tools. The role hierarchy (v9) comes after the workflow,
which does not need it. Every version from v3 on states how it behaves for a
project inside WSL.

## How a version is developed

Every version follows the same rhythm. The commit history should show it.

1. **Spikes first.** Each version lists the assumptions it depends on
   ("Verifications"). They are checked on a real machine before building on them,
   and the result is written down, including when the assumption is wrong. A wrong
   assumption changes the plan, not the facts.
2. **Phases.** A version is split into phases. Each phase delivers working,
   tested code. Tests are written with the code they cover, in the same commit or
   just before it (`test:` then `feat:`).
3. **Phase check.** At the end of each phase: `typecheck`, `lint`, `test` and
   `build` pass locally and in CI. CI runs on pull requests, so a draft pull
   request is opened with the version's first push.
4. **Validation phase.** At the end of a version, the user exercises the result on
   Windows following the version's validation checklist. Findings become issues;
   each defect gets a failing test first, then the fix (`test:` then `fix:`).
   Going back to an earlier phase is expected, not a failure.
5. **Validation report.** `docs/validation/vN.md` records what was checked, on
   which platform, what was seen on screen, and what could **not** be verified.
6. **Plan check.** Before closing, the remaining versions are read again against
   what this one learned; what no longer holds is amended, with a Revisions entry.
7. **Close.** The version is tagged only when CI is green on all three platforms
   and the validation report is written. Version N of the plan is tagged
   `v0.N.0`; `v1.0.0` is the first public release, at the end of the plan.

## Definition of done (every version)

- `npm run typecheck`, `npm run lint`, `npm test`, `npm run build` pass locally.
- CI is green on Windows, macOS and Linux.
- Every new decision rule has tests; every fixed defect has the test that would
  have caught it.
- No user-visible string bypasses `t()` (from v4 on).
- Fixtures are fabricated and contain no real names, paths or contents.
- `docs/validation/vN.md` exists and states what was not verified.
- `docs/AI-LOG.md` has an entry for every AI mistake caught during the version.
