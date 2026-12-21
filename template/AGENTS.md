# {{PROJECT}} — rules for every agent

This file is the one source of rules for every coding agent in this repository: Claude Code
reads it through `CLAUDE.md`, and Codex reads it directly. Put a rule here once. Do not copy it
into another agent's file.

The harness that enforces these rules is described in `docs/harness/README.md`. The settings it
reads are in `harness.config.json`.

## Project facts

<!-- Replace this list with the facts an agent cannot learn from the code: where the app is
     hosted, which service holds the database and how to reach it, which tools send email,
     which MCP servers to use. One line each. -->
- Owner: {{OWNER}}. Decisions about product, merges to customers and the rules below are {{OWNER}}'s.
- Words: use the names in `CONTEXT.md`. A word you invent fails review.

<!-- harness:start — written by Cairn setup; edit harness.config.json or the harness, not this block -->
## Rules

1. **Branch names.** Every branch and worktree name follows `docs/harness/branch-naming.md`.
   Before you create a branch, run `node scripts/harness/check-branch-name.mjs <name>`, and
   create it only when the check passes. Never rename, weaken or bypass the check.
2. **Before editing.** Run `node scripts/harness/workspace.mjs status`. Continue existing
   edits only when they belong to this task. For new work, run
   `node scripts/harness/workspace.mjs start <prefix/slug>` and use its reported path for edits
   and checks. See [worktrees](docs/harness/branch-naming.md#worktrees) for native worktree setup.
<!-- flow:release -->
3. **Where work goes.** Use the target reported by `workspace.mjs start` for the pull request.
   Ordinary work targets the current release branch, or `{{DEFAULT_BRANCH}}` when no release
   branch exists. A `hotfix/` branch targets `{{DEFAULT_BRANCH}}`. After a hotfix merges,
   open a pull request from `{{DEFAULT_BRANCH}}` into the release branch if one exists.
   See [releases](docs/harness/releases.md#the-release-branch).
   - Bring a branch up to date by merging the branch it merges into. Never merge
     `{{DEFAULT_BRANCH}}` into a branch that targets the release branch.
<!-- /flow:release -->
<!-- flow:trunk -->
3. **Where work goes.** Every branch starts from `{{DEFAULT_BRANCH}}` and opens its pull request
   against `{{DEFAULT_BRANCH}}`. Bring a branch up to date by merging `origin/{{DEFAULT_BRANCH}}`.
<!-- /flow:trunk -->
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
6. **"Needs {{OWNER}}" boxes.** Only {{OWNER}} ticks one, on GitHub. Never write one ticked, and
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
10. **Writing.** Everything a user or {{OWNER}} reads follows `docs/harness/writing.md`.
11. **Hooks.** Never skip a git hook (`--no-verify`) and never edit a harness file to make your
    own change pass. A change to a rules file (`harness.config.json`, `rulesFiles`) is High risk.
12. **Deleted files.** Never restore a file someone deleted without asking.

## Skills

The procedures in `.agents/skills/` use the shared review criteria in
`docs/harness/change-reviewer.md`.

- `pull-request` — from a finished change to an open pull request.
- `merge` — the review loop, the merge, and the clean-up after it.
<!-- flow:release -->
- `release` — cut, check and ship a release. Only a person starts it; an agent never starts it
  by itself.
<!-- /flow:release -->

## Talking to {{OWNER}}

- Lead with the outcome: what changed, whether it worked, what {{OWNER}} does next.
- Define each technical term the first time. Use the words in `CONTEXT.md`.
- A decision gets two options at most, one line each, and your recommendation with its reason.
- Keep code, commands, paths and error messages exact.
<!-- harness:end -->
