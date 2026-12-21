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

Check the PR branch, head and owner checklist with
`gh pr view <n> --json baseRefName,headRefName,headRefOid,body`. Work in the checkout of that
head. Stop for an owner-only merge. If a decision is outstanding on the current revision, tell
the owner what waits for them. If earlier checks or approvals cover an older revision, refresh
the evidence below before asking again.

## 2. The review loop

1. Run the PR gate on the head commit: `node scripts/harness/gate.mjs pr --catch-up`.
2. Review the pull request at a high effort level, with older bugs included. In Claude Code:
   `/code-review high --include-pre-existing <n>`. The review also follows `REVIEW.md`.
3. Sort the findings. Important = a bug this pull request adds or makes worse. Confirmed = the
   review marks it so, or you prove it (a failing test, exact steps, the diff itself).
4. For each important finding not confirmed: try to prove it. If you cannot, open an issue and
   name it in the pull request body.
5. Fix each confirmed important finding, commit, and go back to 1. Push after the gate passes.
6. Stop and ask the owner when a fix needs their decision.
7. Stop when two rounds in a row find a confirmed important finding of the same kind. Add the
   `Do not merge yet: review loop stopped, same kind of finding twice` box with a new design, and
   tell the owner.
8. Open one issue for each older bug the review found.

A review can carry over when the only change is merging the target. Record the earlier
commit as `**Review:** carried from <full SHA>`. The merge check runs the target's
`review-still-valid.mjs` and refuses an invalid carry-over. If it refuses, review again.

## 3. Merge

Push any new commits. Use `git rev-parse HEAD` for the full current commit ID below.
Confirm it matches the PR head. Update stale Gate, Review and test declarations in a body
file using [the PR format](../../../docs/harness/pull-requests.md). If you need to change the
body, clear the owner boxes, update the commit, and ask for fresh approval. Never tick a box.

```bash
node scripts/harness/pr-check.mjs --pr <n> --merge --head-commit <sha>
```

If the target moved, repeat step 2 against the refreshed target. If an owner check is
outstanding, tell the owner what is needed and wait. Resolve any other errors and rerun
the check. On success, merge immediately with the same full head ID in one command:

```bash
gh pr merge <n> --merge --match-head-commit <sha>
```

## 4. Verify the merged result before cleanup

Never add `--delete-branch` or `-d` to the merge command. Even when the owner merged on
GitHub, check the result before deleting anything.

```bash
gh pr view <n> --json state,baseRefName,mergeCommit
```

Wait for `MERGED`. Use `baseRefName` as the target and the full `mergeCommit.oid` as the
merge SHA. Keep this ID for retries.

```bash
node scripts/harness/handoff.mjs <target> <merge-sha>
```

Report three results to the owner. Did the merge reach the remote target? Which checks
ran on its latest commit and what passed? Is the primary checkout current? Include
the commit IDs, checkout path, branch and next step.

Stop on a failed or unverified result or any nonzero exit. Keep the task branch and
worktree. Follow [After a merge](../../../docs/harness/releases.md#after-a-merge)
to recover or to update the primary checkout if the owner explicitly asks.

## 5. Clean up

Only after step 4 passes, clean up this task alone. Never delete the default branch or a
`release/` branch. Leave all other worktrees intact.

1. Confirm `git status --porcelain --untracked-files=all` is empty in the task worktree
   and `git rev-list --count origin/<target>..<branch>` prints `0`. Otherwise stop.
2. If the remote branch still points to the reviewed head, delete it with
   `git push origin --delete <branch>`. Stop if it moved.
3. Leave the worktree. From the main checkout, run `git worktree remove <path>`, then
   `git branch -D <branch>` only if removal succeeded.
