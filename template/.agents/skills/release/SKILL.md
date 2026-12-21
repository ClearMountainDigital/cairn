---
name: release
description: Prepare and ship a release of this project. Runs the release gate on the release branch, reviews the whole release, writes a release report with every failure and its fix, waits for the owner's approval, then opens the release pull request, confirms publication, and opens the next release branch. Use when someone asks to cut, check, ship or tag a release, or asks whether the release branch is ready.
disable-model-invocation: true
---

# Release

The flow is in `docs/harness/releases.md`. Nothing goes in front of users without the owner's
approval in chat. Start in the owner's main checkout. Check and review the candidate in its
own detached worktree, and open the release pull request there.

## 1. Gate in a checkout of its own

```bash
release="$(node scripts/harness/target-branch.mjs --release)" &&
git worktree add --detach "../gate-${release#release/}" "origin/$release"
```

Stop if either command fails. In the new worktree run `node scripts/harness/worktree-setup.mjs`.
Record the full IDs of `HEAD` and `origin/<default>` with `git rev-parse HEAD origin/<default>`.
Check `git merge-base --is-ancestor origin/<default> HEAD`. If the default branch has changes
missing from this candidate, bring them into the release through a pull request first.
Run `node scripts/harness/gate.mjs release` and wait for its results before reporting.

## 2. List what ships

```bash
git log --merges --first-parent --format='%h %s' origin/<default>..HEAD
```

Read each pull request's Summary. Hotfixes merged into the default branch since the last release
are already live: list them apart.

## 3. Review the whole release

Run a code review and a security review of `origin/<default>...HEAD`. Sort the
findings as the review loop does (`docs/harness/releases.md`).

## 4. Report

Write one report for the owner: every failed gate step, every confirmed finding, the fix each
needs, and the release notes drafted from the Summaries in plain words
(`docs/harness/writing.md`). Ask which fixes to make.

## 5. Fix

Each fix is its own pull request into the release branch, through the `pull-request` and `merge`
skills. After fixes merge, repeat steps 1 through 4 on the updated candidate. Remove only
your own clean gate worktree from the main checkout before recreating it. If it contains
unexpected edits, stop and preserve them. Run the full release gate and review again.

## 6. Approve

Refresh with `node scripts/harness/target-branch.mjs --release`. Confirm the branch still
matches and `git rev-parse origin/<release> origin/<default>` prints the two IDs recorded
in step 1. Stop on a fetch error. If either branch moved, repeat the checks and review
before asking the owner to approve this exact candidate. Record each failure they accept.

## 7. Ship

1. From the checked release worktree, repeat the branch and commit checks in step 6.
   Confirm `git rev-parse HEAD` matches the approved candidate and `git status --porcelain`
   is empty. If the candidate or target changed, repeat the gate, review and approval.
   Prepare the [PR body](../../../docs/harness/pull-requests.md) outside the worktree.
   Use the approved candidate ID, declare all changed or deleted tests, and include
   `- [ ] <owner> merges: the release`. Check the body and then open the PR in separate commands.

   ```bash
   node scripts/harness/pr-check.mjs --body-file <file> --base <default>
   ```

   ```bash
   gh pr create --base <default> --head <release> --title "Release <date>" --body-file <file>
   ```

   Check `gh pr view <n> --json headRefOid,baseRefOid` against the same two IDs before asking
   the owner to merge with a merge commit. If either changed, stop and repeat the checks.
2. After the owner merges, [verify the merged result](../../../docs/harness/releases.md#after-a-merge).
   Stop and keep the gate worktree on any nonzero exit. Leave the primary checkout alone
   unless the owner asks for an update.
   Wait for **Publish release merge**. Continue when the tag points to the merge commit,
   **verify** passes there, and the GitHub Release is published. For a failure, see
   [Tags](../../../docs/harness/releases.md#tags).

3. Return to the owner's main checkout. Use the published merge commit ID and the next date.
   `node scripts/harness/next-release.mjs <published-merge-sha> release/YYYY-MM-DD`.
   This fetches the default branch again and verifies that it includes the merge.
   Stop if it fails. Never create the next branch from a cached remote reference.
4. Deploy, if the project's deploy is a step the agent may take. Otherwise tell the owner it waits
   for them.
5. Remove the gate worktree.
