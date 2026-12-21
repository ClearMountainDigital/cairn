# Hooks

Two kinds of hook hold the rules: git hooks, which run for everyone, and agent hooks, which run
inside Claude Code and Codex before and after the agent's own commands.

## Git hooks

They live in `.githooks/`, tracked in git, and are off until you turn them on once per clone.
Setup and `node scripts/harness/worktree-setup.mjs` respect your saved hook setting and any
existing hook directory or active Git hooks. Review the integration before manually switching
directories. The following command replaces the active directory for this repository.

```bash
git config core.hooksPath .githooks
```

| Hook | Runs | Cost |
| --- | --- | --- |
| `pre-commit` | the `gate.preCommit` steps, on the staged files only | seconds |
| `pre-push` | the branch-name check, then the `gate.prePush` steps. It skips only commands that passed for every pushed commit | seconds |

Nothing heavier goes in a hook. The whole suite is the PR gate's job.

`--no-verify` skips a hook once. A person may use it for a work-in-progress commit on their own
branch. An agent never does: the agent hook refuses it.

If a push dies on a hook you do not recognise, check every scope:

```bash
for s in local global system worktree; do printf "%-9s: " "$s"; git config --$s --get core.hooksPath || echo "(unset)"; done
```

## Agent hooks

The same scripts in `scripts/harness/hooks/` serve both agents. Claude Code registers them in
`.claude/settings.json`; Codex in `.codex/hooks.json`. Both pass the same JSON on standard
input, and both stop a command when the hook exits with code 2.

| Event | Script | What it does |
| --- | --- | --- |
| Session start | `session-start.mjs` | Reports the checkout, pending changes, and target. Points to the explicit workspace commands. |
| Before a shell command | `guard-bash.mjs` | Refuses bulk snapshot updates, `--no-verify`, pushes straight to `{{DEFAULT_BRANCH}}` or a release branch, and any `gh pr` command that is not alone. Runs the pull request check on `gh pr create`, `gh pr edit` and `gh pr merge`. In Claude Code it also checks commands run by the Monitor tool. |
| After a file edit | `post-edit.mjs` | Runs the `gate.onEdit` steps on the edited file, when there are any. |
| Stop | `stop-reminder.mjs` | Gives the agent the acceptance list, so no session ends thinking it is done before the gate ran. Codex gets it after every turn. Claude Code gets it only while the checkout holds work the PR gate has not passed, because reading it costs Claude one more turn. A gate pass without the remote counts. On the default branch and on a release branch, the PR gate does not run, so commits not yet pushed to origin count instead. The list tells Claude to take no action while it waits for the user's answer. |

The guard refuses `gh pr merge` with `--delete-branch` or `-d`. Keep the branch until
[post-merge verification](releases.md#after-a-merge) passes. A failed or unverified
result pauses further agent merges into that target across this clone's worktrees.

Create or enter worktrees through your client or the explicit
[workspace commands](branch-naming.md#worktrees). The session hook reports what it finds.
The client or the explicit setup command handles environment files and packages.

**They run from the main checkout.** Each hook command finds the repository's main checkout
(`git rev-parse --git-common-dir`) and runs that copy. So a branch cannot loosen the hooks that
judge it: a hook change is live only after it merges into `{{DEFAULT_BRANCH}}` and the main
checkout pulls it.

**A broken guard blocks in Claude Code.** If `guard-bash.mjs` is missing, crashes or cannot read
its input, Claude Code refuses the command (`onFailure: "block"`, Claude Code 2.1.295 or later)
and the message says how to repair it. Codex lets the command run.

**Codex asks you to trust them.** Codex runs a project hook only after you review and trust it.
After setup, and after any change to `.codex/hooks.json`, open Codex in the repository and run
`/hooks` to trust them.

## Permission rules (Claude Code)

Setup also writes permission rules into `.claude/settings.json`. It keeps any rules the project
already has.

- **Deny:** `git push --no-verify`, `git commit --no-verify` and `-n`, `git push origin
  {{DEFAULT_BRANCH}}`, and `gh alias set`. Claude Code applies a deny rule in every permission
  mode, and no hook can override it. A rule matches only the plain form of a command, so the
  guard hook stays for the rest.
- **Allow:** `git status`, `git diff`, `git log`, and the read-only harness scripts (`gate.mjs`,
  `pr-check.mjs`, `check-branch-name.mjs`, `target-branch.mjs`, `review-still-valid.mjs`,
  `workspace.mjs status`). Every skill runs them many times. Claude Code applies a project's
  allow rules only after you trust the folder.

## New worktrees (Claude Code)

Setup writes `.worktreeinclude` with the files in `harness.config.json` `envFiles`. Claude Code
copies those git-ignored files into each worktree it makes (`claude -w`, `EnterWorktree`). For a
Codex worktree, or one made by hand, run `node scripts/harness/worktree-setup.mjs`.

## Bypassing

Never edit a hook, a check or `harness.config.json` to make your own change pass. A change to
any of them is High risk and needs {{OWNER}}'s `Read and approve`.
