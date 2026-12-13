# CLAUDE.md

Guidance for AI agents (and humans) working in this repository.

## Architectural principle

Dranops **never calls a model API**. It launches the agent CLI as a child
process and reads that CLI's local files. It never needs an API key and never
borrows, stores or forwards a token. Do not add an SDK or HTTP client for a
model provider.

## Hard rules

- Clean room: never copy code from, name, or refer to any other project or
  repository. Product requirements come from `docs/plan/` only.
- English everywhere: code, identifiers, comments, tests, fixtures, documents
  and commit messages. The exceptions are translations: the prompts Dranops sends
  to an agent, in `packages/core/src/app/prompts.ts` and its tests, and the
  desktop app's interface translations, in `apps/desktop/src/shared/i18n.ts` and
  the tests that read them.
- No file, commit message, fixture or example may name a company, a colleague,
  an internal repository, a server or a private registry. Use neutral
  placeholders (`example.com`, `user`, `project-a`). All fixtures are
  fabricated.
- Never claim something works without running it. Report real command output
  and say plainly what could not be verified.
- If a requirement is unclear, stop and ask.
- When the AI gets something wrong and it is caught, add an entry to
  `docs/AI-LOG.md`.

## Stack

- Node >= 20, ESM, TypeScript (`strict`, `noUncheckedIndexedAccess`).
- npm workspaces: `packages/core` (pure TS, no I/O framework),
  `packages/node` (files, processes, git, WSL), `packages/agent-claude` (the
  only place that knows the agent CLI), `packages/hooks` (plain `.mjs` scripts
  the agent CLI runs), `packages/cli`, and `apps/desktop` (Electron, React,
  Vite; Vite bundles the workspace packages, so the app has no runtime
  dependency).
- Workspace packages expose a `dranops-source` export condition pointing at
  `src/`; type-checking and Vitest use it, so neither needs a prior build.
  `tsconfig.build.json` turns it off so builds read compiled `dist/`.
- Vitest (one real test per package minimum), ESLint (typescript-eslint),
  Prettier.

## Development plan

The product is built version by version following `docs/plan/README.md`. Each
version has spikes, phases, a validation phase on Windows and a report in
`docs/validation/vN.md`. When a validation shows the plan is wrong, amend the
version file's **Revisions** section in the same change as the fix. Version N
of the plan is tagged `v0.N.0` when it is merged.

## Cross-platform

Windows is the development machine and the first fully supported platform;
macOS and Linux must stay green in CI at every version.

- Use `os.homedir()` and `path.join` / `path.resolve`; never assume `/` as the
  separator.
- npm scripts must not depend on a shell: no `rm -rf`, no `VAR=x cmd`, no
  unquoted env vars. Write a Node script in `scripts/` instead.
- Line endings are LF (`.gitattributes`, `.editorconfig`, Prettier).

## Dependencies

- `.npmrc` pins `registry=https://registry.npmjs.org/`.
- `package-lock.json` must only contain `registry.npmjs.org` URLs. Check with:
  `grep -oE '"resolved": "https?://[^/"]+' package-lock.json | sort -u`

## Forbidden-terms check

`scripts/check-forbidden-terms.mjs` scans tracked files and commit messages.
The list is **never committed**: locally it lives in `.forbidden-terms`
(git-ignored, one term per line, `#` for comments); in CI it comes from the
`FORBIDDEN_TERMS` repository secret. `FORBIDDEN_TERMS_FILE` overrides the
path. Without a list the check is skipped locally and fails in CI.

## Commands

```sh
npm ci                   # install from the lockfile
npm run typecheck        # tsc --noEmit for each workspace
npm run lint             # eslint .
npm test                 # vitest run
npm run build            # tsc build for each workspace
npm run format           # prettier --write on git-tracked files
npm run format:check     # prettier --check on git-tracked files
npm run check:forbidden  # forbidden-terms scan
```

## Git

- Conventional Commits (`feat:`, `fix:`, `chore:`, `docs:`, `ci:`, `test:`,
  `build:`, `refactor:`), small commits, tests in the same commit as the code
  they cover.
