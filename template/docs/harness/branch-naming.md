# Branch and worktree naming

This is a rule. `node scripts/harness/check-branch-name.mjs` enforces it, and the pre-push hook
stops a bad name before it leaves your machine. It runs locally and costs nothing, so there is
no CI check for it.

## The shape

```
<prefix>/<what-changed>
```

Examples that pass:

```
feat/871-supply-order-drawer
fix/sales-order-footer-wrap
chore/prune-stale-worktrees
docs/branch-naming
```

## Prefixes

The list lives in `harness.config.json` (`branches.prefixes`). The default:

| Prefix | Use for |
| --- | --- |
| `feat/` | New behaviour a user can see |
| `fix/` | A defect repair |
| `hotfix/` | An urgent repair to something already live |
| `chore/` | Tooling, dependencies, housekeeping |
| `docs/` | Documentation only |
| `refactor/` | Same behaviour, different structure |
| `perf/` | Speed or memory |
| `test/` | Tests only |
| `build/` | Build pipeline |
| `ci/` | CI configuration |
<!-- flow:release -->
| `release/` | The release branch: `release/YYYY-MM-DD`, the day it ships |
<!-- /flow:release -->

There is no prefix for work an agent did. An agent's branch takes the prefix of the change it
carries. `dependabot/`, `renovate/` and `revert/` are exempt, because tools pick those names.
`{{DEFAULT_BRANCH}}` is exempt.

<!-- flow:release -->
## Release branches

A release branch collects the work for the next release. It is named for the day it ships, with
the same date as its tag: branch `release/2027-01-04`, tag `release-2027-01-04`. A second release
on the same day takes `-2`. The date must be a real date. The word rules below do not apply,
because the date is the whole name.
<!-- /flow:release -->

## Rules

1. One prefix from the list. One slash.
2. **The name never names the tool that wrote the code.** The words in `branches.bannedWords`
   (`claude` and `codex` by default) are refused anywhere in the name.
3. Lowercase `a-z`, digits and hyphens only.
4. Single hyphens between words. No leading, trailing or doubled hyphen.
5. The slug (the part after the prefix) is 50 characters or fewer.
6. At least two descriptive words. A ticket number or a hex id is not a word.
7. No generated codenames (`friendly-raman`, `epic-dirac`).
8. Put the ticket number first in the slug when there is one: `feat/871-supply-order-drawer`.
9. Delete the branch when its pull request merges. Never reuse a deleted branch name.

An agent that gets an auto-generated branch name renames it before the first push:

```bash
git branch -m feat/what-actually-changed
```

## Worktrees

Check the checkout before editing. Continue existing work when its branch and changes belong
to the task. Start a new branch for independent work.

```sh
node scripts/harness/workspace.mjs status
node scripts/harness/workspace.mjs start docs/readme-refresh
```

Status uses local Git refs. The start command validates the name and refreshes the target branch. Its JSON output gives
the worktree path, task branch, pull request target, starting commit, and whether it reused
the worktree. Use that path for edits, checks, Git commands, and the pull request. If the
command reports a different path, use your client's directory handoff if available or set
that path as the working directory for each task command.

A clean linked worktree on a detached commit or a Claude Code `worktree-*` branch can be
reused when its current commit is already in the target's history. Cairn switches to the
task branch in that directory and preserves the original branch reference. The client keeps
ownership of its folder and cleanup. Client-managed folder names may differ from the branch
slug.

For other checkouts, the command creates a separate worktree. The folder is named for the
slug, under an ignored `.worktrees/` directory in the project when available, or in a sibling
`<repository>-worktrees/` directory. Existing branches and pending files stay in place. With
an origin remote, the start command requires a fresh target. In a project with no remote, it
uses the local default branch.

Use your client's normal environment setup. Run `node scripts/harness/worktree-setup.mjs`
explicitly when you want Cairn to set up Git hooks or copy configured environment files and
compatible dependencies. If the project keeps `AGENTS.md` or client hook settings out of
Git, a fresh checkout can lack those files. Read the rules from your main checkout and
use your client's local setup and trust settings for any hooks you want in the new session.
The tracked starting point is [the Cairn guide](README.md). Use `git worktree remove` to remove Cairn-created worktrees after
the work merges. Git records any manually deleted folders until you run `git worktree prune`.

## Checking

```bash
node scripts/harness/check-branch-name.mjs                 # the current branch
node scripts/harness/check-branch-name.mjs feat/some-name  # a name you plan to use
```
