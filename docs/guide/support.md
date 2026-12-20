# Support mode

For a support request, a session at your side guides the diagnosis and
proposes commands. You run each one with a click, in an SSH terminal to a
server or in a local shell, and send its result back.

## Starting

**New support request** asks for the channel (chat, ticket, phone, email), what
the request is about, an optional related ticket, the target environment, and
the servers, one per line, as your SSH configuration names them. Or:

```sh
dranops support start --channel email --summary "Exports fail since Monday" \
  --target production --server app-1 --server db-1
```

Support sessions have a track of their own in the overview. Their agent gets
only the support tools (propose a remote command, propose a local command,
notes), never the development ones.

## SSH

SSH is your own OpenSSH, with your configuration and your keys: Dranops keeps no
SSH credentials. On Windows, choose whether SSH runs on Windows or in a WSL
distribution, as keys and `~/.ssh/config` differ between them. Each server's
terminal sits beside the session, its tab named after the server.

## Commands

A proposed command shows **in full** on a card, marked "Reads only" or
"Changes something" (a hint from its text; every command needs your click
anyway), with the terminal it targets. One click types it into that terminal.
There is no "approve all".

When it ends, **Send the result** sends its output and exit code to the agent.
You can also select any text in a terminal and send it.

## The secret filter

Before anything goes to the agent, Dranops masks what looks like a secret:
private keys, tokens, passwords, connection strings, authorization headers,
cookies, random-looking values. It shows what it masked, with the line; the
lines stay in place so the agent can still read the log.

**Mask secrets before sending** turns the filter off for one instance; while it
is off, a warning stays on screen.

## Working copies

`dranops config support-template <folder>` names a git repository that each
support session clones into a folder of its own, with an optional preparation
command (`--prepare`). Without a template, a session starts in an empty folder.
