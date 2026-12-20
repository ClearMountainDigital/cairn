---
name: pull-request
description: Open a pull request in this repository, from a finished change to `gh pr create`. Runs the PR gate, the review loop, writes the body in the harness format, checks it and opens the pull request. Use whenever work is ready for a pull request, or someone asks to open one or write its body.
---

# Pull request

`docs/harness/pull-requests.md` is the source of truth for the format and the check. Read it
once per session before step 5. Each step ends on a criterion: move on only when it holds.

**One commit carries all the proof.** The gate, the review and the merge all name the same head
commit. Any commit after step 3 sends you back to step 3.

## 1. Target

Run `node scripts/harness/target-branch.mjs --for "$(git branch --show-current)"`. A `hotfix/`
branch targets the default branch; other work targets what it prints.

If this checkout also holds unrelated work, move the task to an
[isolated workspace](../../../docs/harness/branch-naming.md#worktrees) and check its diff
against the target. Carry over only the task changes and verify any claims that depend on
unpublished work.

**Done when** you can name the target and every changed file on the task branch belongs to
the requested work.

## 2. Proof

- Every behaviour change has an end-goal test, proved red with
  `node scripts/harness/prove-red.mjs` (`docs/harness/testing.md`). Keep both results.
- For a screen change, use [PR media](../../../docs/harness/pr-media.md) to capture desktop and phone screenshots and a short walkthrough.
- Every changed or deleted test has a `TEST-CHANGE:` block ready.

**Done when** each thing the issue asked for has a test or a picture that proves it.

## 3. Gate

```bash
node scripts/harness/gate.mjs pr --catch-up
```

Commit only the task's files. Run the gate on a clean checkout of that commit. Push after the
gate records the pass.

**Done when** the gate passed on the head commit, and the head is pushed.

## 4. Review

Run a code review of the branch against its target at a high effort level. It follows
`REVIEW.md`. For a change to data,
money or the project's invariants, also run the `change-reviewer` agent (Claude Code) or follow
`docs/harness/change-reviewer.md` yourself (Codex). Fix each confirmed important finding and go
back to step 3. The full loop is in `docs/harness/releases.md`, "The review loop".

**Done when** a review of the head commit has no confirmed important finding.

## 5. Body

Copy `.github/PULL_REQUEST_TEMPLATE.md` to a file outside the repository. Fill in every part.
Explain the motivation and list the key changes. Give numbered steps and the expected result
for independent testing. Record actual results in QA/QC. Describe risk and rollback separately.
Check the diff for edge-case coverage, documentation and API updates, debug output, commented-out
code and secrets. Record the review outcome in Technical details.

Get the full head commit with `git rev-parse HEAD`. Write `**Gate:** passed on <full SHA>`
and `**Review:** clean on <full SHA>` after both pass. Use that same commit in `For commit:`
when "Needs <owner>" has boxes. For each changed or deleted test, include its own
`TEST-CHANGE:` code, exact path and reason in Technical details. Then:

```bash
node scripts/harness/pr-check.mjs --body-file <full path> --base <target>
```

**Done when** the check passes.

## 6. Open

One command, alone, every value written out:

```bash
gh pr create --base <target> --title "<title>" --body-file <full path>
```

**Done when** GitHub returns a pull request URL for the task branch and target. Give the owner
that URL, what the pull request does, and whether it waits for them. To merge it, use the
`merge` skill.
