# Services

A service is a command line that runs in a terminal with Dranops, or when you
click Start: an SSH tunnel, a development server, a database. Each shows
whether it is healthy, and why not.

## Defining a service

In the **Services** column, **New**:

- **Name** and **Command**.
- **Project**: the project it belongs to, or none (on this machine, for every
  project). A project's services run where the project is, inside its WSL
  distribution when it has one.
- **Folder**: by default, the project's folder or your home.
- **Starts**: with Dranops, or when you click Start.
- **Port**, if it serves one. Dranops checks that the port is free before it
  starts the service.
- **Variables**. A variable marked **secret** is kept in the system's
  credential store (Windows Credential Manager, the macOS keychain, or the
  Secret Service of a Linux desktop), never in Dranops' files, and reaches the
  process in its environment, never on its command line.

## Health

A service is healthy when its process runs, its port answers, its output shows
a text, or a check command succeeds: you choose. The check runs every 20
seconds. A failing service turns red with the reason, and Dranops notifies you
once per failure.

## Waiting for another

A service can wait, before it starts, for a port to answer or for a text in
another service's output. After 60 seconds it starts anyway, and says so.

## Logs

A service's output stays in its terminal tab, with search and copy as in any
terminal of Dranops.

## A project's launch terminals

A project can also have **launch terminals**: commands opened together in an
instance's shells, such as a database, a backend and a frontend.
**Project's terminals…** defines them; one may wait for a port, or for a text in
another terminal of the set.

## Proposed by an agent

An agent can propose a service through Dranops' tools; it becomes a card, and
is added only when you approve it.
