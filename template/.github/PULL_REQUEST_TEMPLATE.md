<!-- harness-pr: 1 -->
<!-- The format and the reason for each part: docs/harness/pull-requests.md.
     Check a body before you open the PR: node scripts/harness/pr-check.mjs --body-file <file>
     Text inside comment marks is guidance; the check ignores it. -->

## Summary

<!-- In the user's words. No file, function or table names. -->
**Before:**
**Now:**

## Proof

<!-- "Screen change: no, <the reason>", or "Screen change: yes" and then screenshots
     (desktop and phone, before and after) and a short walkthrough of the end-goal test. -->
Screen change:

## Needs {{OWNER}}

<!-- "None", or the head commit and one checkbox per thing that waits for {{OWNER}}:
For commit: <the pull request's head commit>
- [ ] Check on a phone
  1. Open …
     A merge that is {{OWNER}}'s own: "- [ ] {{OWNER}} merges: <why>".
     A High risk PR always has "- [ ] Read and approve: <why it is High risk>".
     Never tick a box: only {{OWNER}} ticks, on GitHub. -->

## QA/QC

### Checked by machine

<!-- Each check and its result: the PR gate, the new or changed tests, the review. -->

### Checked by the agent

<!-- What the agent looked at itself: each screen, each width, each output. -->

## Checklist

<!-- One line each. "None" when it does not apply, with a few words of reason.
     Risk: "Low, <the reason>". Issues: "Fixes #<n>", "Part of #<n>" or "None (why)". -->
- **Requirements and proof:**
- **Risk:**
- **Security and privacy:**
- **Works with what users run:**
- **Undo:**
- **Speed:**
- **Accessibility:**
- **Packages:**
- **Release steps:**
- **Live check:**
- **Docs and announcement:**
- **Known limits:**
- **What could break:**
- **Database changes:**
- **Issues:**

## Technical details

<details>
<summary>Cause, change, tests and review</summary>

**Cause:**

**Change:**

**Tests:**

**Gate:**

**Review:**

<!-- A TEST-CHANGE: block goes here when the PR changes or deletes a test
     (docs/harness/testing.md). -->

</details>
