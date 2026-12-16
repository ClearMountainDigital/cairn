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

1. The worktree folder name is exactly the branch slug. The checker warns when they differ.
2. Worktrees live under one parent: `.claude/worktrees/<slug>` or `.worktrees/<slug>` inside the
   repository. Never `/tmp`: a restart deletes the folder and git keeps a dead record.
3. Run `node scripts/harness/worktree-setup.mjs` in a new worktree.
4. Run `git worktree prune` after you delete a worktree folder by hand.

## Checking

```bash
node scripts/harness/check-branch-name.mjs                 # the current branch
node scripts/harness/check-branch-name.mjs feat/some-name  # a name you plan to use
```
