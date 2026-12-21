# How it works

## Workspaces and agent clients

Cairn handles the project's branch naming and release target. The client handles session
isolation, permissions, directory handoff, and cleanup. Codex can open a managed worktree
through the [CLI](https://learn.chatgpt.com/docs/cli/reference) or the
[desktop app](https://learn.chatgpt.com/docs/environments/git-worktrees). A desktop worktree
can start detached and can carry local edits. Claude Code's
[worktree command](https://code.claude.com/docs/en/worktrees) starts on a `worktree-*` branch
and normally bases it on the remote default branch. Both clients can set up the workspace
environment.

Cairn's SessionStart hook reports the current state. The installed
`workspace.mjs start <prefix/slug>` command starts a task from the project's chosen target. It reuses an eligible
clean native checkout, or creates an isolated worktree from the target when the current
checkout carries other work. Use the path it returns for the rest of the task.
If a project keeps its agent settings outside Git, follow the client's setup and trust process
for fresh worktree sessions. [Workspace commands](../template/docs/harness/branch-naming.md#worktrees)

## The idea

Agents write and merge most of the code. The owner reads much of it after it merged. So the
harness does three things:

1. **It moves checks to the cheapest place that catches the mistake.** A branch name is checked
   before a push; the type check runs before a push; the tests that cover a change run before a
   pull request; everything runs once per release. CI is the clean-checkout second opinion at a
   release tag, not a toll on every push.
2. **It makes the pull request the record.** Every body has the same parts: what the user sees
   now, why it changed, the key changes, proof, repeatable test steps, owner decisions, risk
   and rollback, QA/QC, the checklist and technical details.
3. **It keeps agents from drifting.** Hooks refuse the moves that undo the rules: a bulk snapshot
   update, a skipped git hook, a push straight to a protected branch, a `gh pr` command the check
   cannot read, a merge that is the owner's to make. They guard against drift, not against an
   agent set on getting around them. The code review and the owner are the other two guards.

## The pieces in a project

```
AGENTS.md                      the rules (Codex reads it; CLAUDE.md imports it)
CLAUDE.md                      @AGENTS.md + Claude Code notes
CONTEXT.md                     the project's words
harness.config.json            flow, owner, branch rules, gate steps, rules files
docs/harness/                  the documentation of every rule
scripts/harness/
  lib.mjs                      config, git, target branch
  target-branch.mjs            prints where new work merges
  handoff.mjs                  verifies a merge and updates a clean primary checkout on request
  post-merge.mjs               checks the fetched target in a temporary checkout
  post-merge-state.mjs         records results and pauses merges per target across linked worktrees
  next-release.mjs             verifies the published merge before opening the next branch
  pr-evidence.mjs              checks the PR revision, target and local gate result
  check-branch-name.mjs        the branch rule
  gate.mjs                     pr | release | pre-push | pre-commit
  pr-check.mjs                 the body format and the merge rules
  prove-red.mjs                runs new tests against the old code
  review-still-valid.mjs       says whether a review carries over a merge of the target
  workspace.mjs                checks the checkout and starts an isolated task on request
  worktree-setup.mjs           explicit setup of git hooks, .env and packages
  hooks/
    session-start.mjs          reports workspace state and target without changing the checkout
    guard-bash.mjs             refuses forbidden shell commands; runs pr-check on gh pr
    post-edit.mjs              runs gate.onEdit on edited files
    stop-reminder.mjs          the acceptance list (Claude Code: only while work is unchecked)
.githooks/pre-commit, pre-push
.claude/settings.json          registers the hooks and permission rules for Claude Code
.worktreeinclude               the .env files Claude Code copies into a new worktree
REVIEW.md                      what /code-review checks (Codex reads it through AGENTS.md)
.codex/hooks.json              registers the same hooks for Codex
.codex/config.toml             Codex settings (MCP servers go here)
.agents/skills/                pull-request, merge, release (Codex reads these)
.claude/skills/                links to .agents/skills/ (Claude Code reads these)
.claude/agents/                change-reviewer, test-steward
.github/PULL_REQUEST_TEMPLATE.md
.github/workflows/verify.yml   the release gate on a clean checkout, at a release tag
```

## Claude Code and Codex, side by side

| Need | Claude Code | Codex |
| --- | --- | --- |
| Rules | `CLAUDE.md` → `@AGENTS.md` | `AGENTS.md` |
| Hooks | `.claude/settings.json` | `.codex/hooks.json` (trust with `/hooks`) |
| Permission rules | `.claude/settings.json` (`permissions.deny`, `permissions.allow`) | none; the guard hook only |
| Code review rules | `REVIEW.md`, read by `/code-review` | `REVIEW.md`, named in `AGENTS.md` |
| Release skill started only by a person | `disable-model-invocation: true` | `agents/openai.yaml`, `allow_implicit_invocation: false` |
| Skills | `.claude/skills/` (links) | `.agents/skills/` |
| Reviewer agents | `.claude/agents/` as subagents | shared change review and testing guides in `docs/harness/` |
| Hook input | JSON on stdin: `tool_name`, `tool_input.command`, `cwd` | the same |
| Refusing a command | exit 2, reason on stderr | the same |

Both agents run the same hook scripts. Each hook command finds the repository's **main
checkout** and runs that copy, so a branch cannot loosen the hooks that judge it. A hook change
is live only after it merges and the main checkout pulls it. (A brand-new project with no copy
in the main checkout falls back to the current checkout's.)

## The gate steps

`harness.config.json`:

```json
"gate": {
  "pr":        [{ "name": "typecheck", "run": "npm run typecheck" },
                { "name": "unit tests", "run": "npx vitest related --run {files}", "files": "\\.(ts|tsx)$" },
                { "name": "migrations", "run": "npm run test:db", "when": ["^db/migrations/"] }],
  "release":   [ ... every check ... ],
  "prePush":   [{ "name": "typecheck", "run": "npm run typecheck" }],
  "preCommit": [{ "name": "eslint", "run": "npx eslint {files}", "files": "\\.(ts|tsx)$" }],
  "onEdit":    []
}
```

- `when`: run the step only when a changed file matches one of these patterns.
- `{files}`: the changed (or staged, or edited) files that match `files`. A step with `{files}`
  and no match is skipped.
- The PR gate stops at the first failure. The release gate runs everything and lists failures.
- A run that skips every step fails. A clean task commit checked against a refreshed target
  gets a local record under `.git/harness/gate-evidence/` with the head, target branch, target
  commit and commands run. Pre-push skips only matching commands for all pushed commits.
- A merge requires that record in the same Git repository. If you change clones or the target
  moves, refresh the branch and run the gate again. The review statement is the agent's
  report. Carrying over an earlier review requires the target branch's validation script.

## The rules files

`rulesFiles` lists the files that hold the rules: the harness scripts, hooks, the agent files,
the merge docs and this config. A pull request that changes one is High risk, and `pr-check
--merge` refuses an agent merge until the owner ticks `Read and approve`. Add sensitive paths such as `^src/auth/` to `highRiskPaths` to require
the same approval. A checked box records a decision for a commit. It cannot identify who
ticked it. Set `ownerGitHubLogin` in `harness.config.json` to a GitHub username when you
also want a GitHub approval from that account on the current revision of PRs with owner
boxes. Choose a reviewer who can approve the PR.

## What is not automated

- **The code review.** The `merge` skill runs it and sorts its findings; the review tool is the
  agent's own (`/code-review` in Claude Code, `codex review` in Codex).
- **Which work touches sign-in or money.** The agent declares the risk; the review checks it.
- **Deploys.** The release skill waits for publication. Only deploy when the project authorises it.
