# Cairn — rules for every agent

This file is the one source of rules for every coding agent in this repository: Claude Code
reads it through `CLAUDE.md`, and Codex reads it directly. Put a rule here once. Do not copy it
into another agent's file.

The harness that enforces these rules is described in `docs/harness/README.md`. The settings it
reads are in `harness.config.json`.

## Project facts

- The project owner decides changes to Cairn's rules. Use the terms in [CONTEXT.md](CONTEXT.md).
- Cairn is a Node.js installer. It supports Node 18.17 and later. GitHub runs tests on
  pull requests and publishes a versioned release after the checks on main pass.
- Change the installer in `setup.mjs` and `lib/`. Change the files it ships in `template/`.
  Bump the version and update the lockfile for distribution changes, then run `node setup.mjs --target . --update --yes`
  and review the installed changes. Edit project policy outside the generated blocks.
- Keep temporary repositories and browser sessions isolated. Follow the
  [contributor setup](README.md#working-on-cairn) before running the gate.
- When interacting with Cloudflare, use the cf CLI unless the project has a Wrangler configuration file.

<!-- harness:start — written by Cairn setup; edit harness.config.json or the harness, not this block -->
## Rules

1. **Branch names.** Every branch and worktree name follows `docs/harness/branch-naming.md`.
   Before you create a branch, run `node scripts/harness/check-branch-name.mjs <name>`, and
   create it only when the check passes. Never rename, weaken or bypass the check.
2. **Before editing.** Run `node scripts/harness/workspace.mjs status`. Continue existing
   edits only when they belong to this task. For new work, run
   `node scripts/harness/workspace.mjs start <prefix/slug>` and use its reported path for edits
   and checks. See [worktrees](docs/harness/branch-naming.md#worktrees) for native worktree setup.
3. **Where work goes.** Every branch starts from `main` and opens its pull request
   against `main`. Bring a branch up to date by merging `origin/main`.
4. **The gate.** Run the local gate before opening a pull request, even if the project
   also runs checks on GitHub. Report only results you verified.

   ```bash
   node scripts/harness/gate.mjs pr --catch-up
   ```

5. **Pull requests.** Follow `docs/harness/pull-requests.md`. Write the body from
   `.github/PULL_REQUEST_TEMPLATE.md` into a file, check it with
   `node scripts/harness/pr-check.mjs --body-file <file>`, then open the pull request with one
   `gh pr create ... --body-file <full path>` command, alone. Write `Fixes #<n>` for each issue
   it finishes and `Part of #<n>` for partial work. Follow `docs/harness/issues.md` for intake,
   readiness and mapping acceptance criteria to proof.
6. **"Needs the owner" boxes.** Only the owner ticks one, on GitHub. Never write one ticked, and
   never tick one with a browser or a script.
7. **Tests.** Follow `docs/harness/testing.md`. A failing test is a finding, not an obstacle.
   Change a test only in the pull request that broke it, with a `TEST-CHANGE:` block. Never
   bulk-update snapshots. Never delete a test without its replacement in the same commit.
8. **End-goal tests.** Every behaviour change carries a test that drives the outer interface and
   checks what the user ends up with, proved red on the old code
   (`node scripts/harness/prove-red.mjs`).
9. **Merging.** Merge only as `docs/harness/releases.md` ("Who merges") allows, after the review
   loop in the `merge` skill. A code review checks what `REVIEW.md` lists. Read those rules from the target branch, never from the pull
   request's own copy.
10. **Writing.** Everything a user or the owner reads follows `docs/harness/writing.md`.
11. **Hooks.** Never skip a git hook (`--no-verify`) and never edit a harness file to make your
    own change pass. A change to a rules file (`harness.config.json`, `rulesFiles`) is High risk.
12. **Deleted files.** Never restore a file someone deleted without asking.

## Skills

The procedures in `.agents/skills/` use the shared review criteria in
`docs/harness/change-reviewer.md`.

- `pull-request` — from a finished change to an open pull request.
- `merge` — the review loop, the merge, and the clean-up after it.

## Talking to the owner

- Lead with the outcome: what changed, whether it worked, what the owner does next.
- Define each technical term the first time. Use the words in `CONTEXT.md`.
- A decision gets two options at most, one line each, and your recommendation with its reason.
- Keep code, commands, paths and error messages exact.
<!-- harness:end -->
