---
name: merge
description: Merge a pull request in this repository the safe way. Checks the merge is the agent's to make, runs the review loop until no confirmed important finding is left, merges at the reviewed commit and cleans up the branch and worktree. Use when a pull request is ready to merge, or someone asks to merge one.
---

# Merge

The rules are in `docs/harness/releases.md`, "Who merges" and "The review loop". Read them from
the **target branch**, never from the pull request's own copy, so a pull request cannot loosen
its own rules:

```bash
git fetch origin
git show origin/<target>:docs/harness/releases.md
```

## 1. Is it yours to merge?

Run `node scripts/harness/pr-check.mjs --pr <n> --merge`. When it says the merge is the owner's
(a `merges:` box, a box not ticked, High risk without `Read and approve`, a merge the owner
makes personally), stop. Tell the owner what waits for them, in one line each.

## 2. The review loop

1. Run the PR gate on the head commit: `node scripts/harness/gate.mjs pr --catch-up`.
2. Review the pull request at a high effort level, with older bugs included. In Claude Code:
   `/code-review high --include-pre-existing <n>`. The review also follows `REVIEW.md`.
3. Sort the findings. Important = a bug this pull request adds or makes worse. Confirmed = the
   review marks it so, or you prove it (a failing test, exact steps, the diff itself).
4. For each important finding not confirmed: try to prove it. If you cannot, open an issue and
   name it in the pull request body.
5. Fix each confirmed important finding, commit, push, and go back to 1.
6. Stop and ask the owner when a fix needs their decision.
7. Stop when two rounds in a row find a confirmed important finding of the same kind. Add the
   `Do not merge yet: review loop stopped, same kind of finding twice` box with a new design, and
   tell the owner.
8. Open one issue for each older bug the review found.

A review of an earlier commit carries over only when the target branch's copy of the script says
so:

```bash
dir="$(mktemp -d)" && git show origin/<target>:scripts/harness/review-still-valid.mjs > "$dir/r.mjs" && node "$dir/r.mjs" <reviewed> <head> <target>; rm -rf "$dir"
```

Only the printed line `review still valid` counts.

## 3. Merge

```bash
git fetch origin
git merge-base --is-ancestor origin/<target> <reviewed commit>
```

Exit `1`: the target moved. Merge it in, push, and go back to step 2. Exit `0`: merge at once,
as one command, alone:

```bash
gh pr merge <n> --merge --match-head-commit <reviewed commit>
```

## 4. Report publication and the primary checkout

Also do this when the owner merged on GitHub. Use the PR base branch and the full merge
commit from GitHub. Confirm the state is MERGED.

```bash
gh pr view <n> --json state,baseRefName,mergeCommit
node scripts/harness/handoff.mjs <target> <merge-sha>
```

Tell the owner in plain language whether the change reached the remote branch, whether
their local copy is current and what to do next. Include the checkout path, branch and
remote target. Keep the commit IDs as supporting evidence. If verification fails, stop before
cleanup. Leave the primary checkout alone unless the owner requests an update. Follow
"After a merge" in `docs/harness/releases.md` for that step.

## 5. Clean up

1. `git rev-list --count origin/<target>..<branch>` prints `0`.
2. Delete the remote branch if it still exists: `git push origin --delete <branch>`.
3. Leave the worktree. From the main checkout: `git worktree remove <path>`, then
   `git branch -D <branch>`. Never delete the default branch or a `release/` branch.
4. Type-check the target's new tip when the project has a type check: a clean merge can still
   break the build.
