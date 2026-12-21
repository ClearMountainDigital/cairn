# The harness

This folder describes how work moves through {{PROJECT}}: how branches are named, what is checked
before a pull request, who merges, and how agents are kept to the rules. It is installed by
Cairn ({{HARNESS_VERSION}}). The settings are in `harness.config.json`.

| Page | Covers |
| --- | --- |
| [issues.md](issues.md) | Intake, parent issues, blockers, readiness and proof |
| [tracker.md](tracker.md) | Optional GitHub project preview, progress updates and weekly report |
| [branch-naming.md](branch-naming.md) | Branch and worktree names |
| [checks.md](checks.md) | Preview checks, select components and verify that tests ran |
| [releases.md](releases.md) | The flow, the two gates, CI, who merges, the review loop, hotfixes |
| [pull-requests.md](pull-requests.md) | The pull request format and its check |
| [change-reviewer.md](change-reviewer.md) | Review steps and project invariants |
| [testing.md](testing.md) | The test rule, the seven codes, end-goal tests |
| [hooks.md](hooks.md) | Git hooks and agent hooks |
| [writing.md](writing.md) | How to write for users and for {{OWNER}} |
| [lessons.md](lessons.md) | Incidents that shaped the rules |
| [decisions.md](decisions.md) | {{OWNER}}'s decisions about these rules |

## Commands

| Command | What it does |
| --- | --- |
| `node scripts/harness/target-branch.mjs` | Prints the branch new work merges into |
| `node scripts/harness/tracker.mjs preview` | Shows proposed board changes and the evidence for each one without writing |
| `node scripts/harness/check-branch-name.mjs [name]` | Checks a branch name |
| `node scripts/harness/gate.mjs pr --catch-up` | The PR gate |
| `node scripts/harness/gate.mjs release` | The release gate |
| `node scripts/harness/pr-check.mjs --body-file <f>` | Checks a pull request body |
| `node scripts/harness/pr-check.mjs --pr <n> --merge --head-commit <sha>` | Checks a merge |
| `node scripts/harness/handoff.mjs <target> <merge-sha>` | [Checks the merged result before cleanup](releases.md#after-a-merge) and reports the primary checkout |
| `node scripts/harness/prove-red.mjs <tests> -- <cmd>` | Runs new tests against the old code |
| `node scripts/harness/review-still-valid.mjs <reviewed> <head> <target>` | Says whether a review carries over |
| `node scripts/harness/workspace.mjs status` | Checks the current checkout before edits |
| `node scripts/harness/workspace.mjs start <prefix/slug>` | Starts a task from its target and reports the [worktree to use](branch-naming.md#worktrees) |
| `node scripts/harness/worktree-setup.mjs` | Sets up Git hooks and optionally copies workspace files and dependencies |

## Who enforces what

| Rule | Enforced by |
| --- | --- |
| Branch names | pre-push hook, `check-branch-name.mjs` |
| Gate before a pull request | the rule in `AGENTS.md`; the `Gate:` line the check requires; pre-push |
| Pull request format | `pr-check.mjs`, run by the agent hook on every `gh pr create` and `gh pr edit` |
| Who merges | `pr-check.mjs --merge`, run by the agent hook on every `gh pr merge` |
| No bulk snapshot updates, no `--no-verify`, no direct push | the agent hook |
| Test changes are declared | the `TEST-CHANGE:` rule; the `test-steward` reviewer |
| The project's invariants | the shared [review instructions](change-reviewer.md) |
| Everything | the code review, and {{OWNER}} |
