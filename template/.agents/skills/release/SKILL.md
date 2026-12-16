---
name: release
description: Prepare and ship a release of this project. Runs the release gate on the release branch, reviews the whole release, writes a release report with every failure and its fix, waits for the owner's approval, then opens the release pull request, confirms tagging and verification, and opens the next release branch. Use when someone asks to cut, check, ship or tag a release, or asks whether the release branch is ready.
---

# Release

The flow is in `docs/harness/releases.md`. Nothing goes in front of users without the owner's
approval in chat. Run a release only in the owner's main checkout.

## 1. Gate in a checkout of its own

```bash
git fetch origin
release="$(node scripts/harness/target-branch.mjs)"
git worktree add --detach .claude/worktrees/gate-$release origin/$release
```

Then, in that worktree: `node scripts/harness/worktree-setup.mjs` and
`node scripts/harness/gate.mjs release`. Run it in the background: it can take a long time.

## 2. List what ships

```bash
git log --merges --first-parent --format='%h %s' origin/<default>..origin/<release>
```

Read each pull request's Summary. Hotfixes merged into the default branch since the last release
are already live: list them apart.

## 3. Review the whole release

Run a code review and a security review of `origin/<default>...origin/<release>`. Sort the
findings as the review loop does (`docs/harness/releases.md`).

## 4. Report

Write one report for the owner: every failed gate step, every confirmed finding, the fix each
needs, and the release notes drafted from the Summaries in plain words
(`docs/harness/writing.md`). Ask which fixes to make.

## 5. Fix

Each fix is its own pull request into the release branch, through the `pull-request` and `merge`
skills.

## 6. Approve

Ask the owner, in one line, to approve the release in its current state. Record each failure
they accept.

## 7. Ship

1. Open the release pull request:
   `gh pr create --base <default> --head <release> --title "Release <date>" --body-file <file>`,
   with a `- [ ] <owner> merges: the release` box. The owner merges it, with a merge commit.
2. Wait for **Tag release merge** to create the release tag and start **verify** at that tag.
   Continue when the tag points to the merge commit and verification passes. For a failed tag
   or dispatch, see [Tags](../../../docs/harness/releases.md#tags).

3. Open next week's release branch at the default branch:
   `git push origin origin/<default>:refs/heads/release/<date + 7 days>`.
4. Deploy, if the project's deploy is a step the agent may take. Otherwise tell the owner it waits
   for them.
5. Remove the gate worktree.
