# 1. Record architecture decisions

Date: 2026-12-11

## Status

Accepted

## Context

Decisions about the structure of Dranops need to be traceable, both for human
contributors and for AI agents that work in the repository.

## Decision

We record significant architecture decisions as short Markdown files in
`docs/adr/`, numbered sequentially (`NNNN-title.md`), using the
Context / Decision / Consequences format. A superseded record is kept and
marked as such.

## Consequences

- Every structural change comes with an ADR or an update to an existing one.
- ADRs are reviewed like code.
