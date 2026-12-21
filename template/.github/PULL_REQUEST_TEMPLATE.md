<!-- harness-pr: 2 -->
<!-- See docs/harness/pull-requests.md. Check with node scripts/harness/pr-check.mjs --body-file <file> -->

## Summary

<!-- Describe the difference in the user's words. -->
**Before:**
**Now:**

## Motivation & Context

<!-- Why is this needed? Explain the approach and link relevant decisions. -->

## Key Changes

<!-- Use bullets to guide the reviewer through the diff. -->
-

## Proof

<!-- Write "Screen change: no, <reason>" or "Screen change: yes".
     For yes, include desktop and phone screenshots with the width in each alt text.
     Show before and after for existing screens. Add **Walkthrough:** with steps and what you saw. -->
Screen change:

## How to Test

<!-- Include setup and numbered steps another person can repeat. -->
1.

**Expected result:**

## Needs {{OWNER}}

<!-- Write "None" or name the head commit and list decisions for {{OWNER}}.
For commit: <head commit>
- [ ] Check on a phone
  1. Open …
- [ ] {{OWNER}} merges: <why>
- [ ] Read and approve: <required for High risk, explain why>
Only {{OWNER}} ticks boxes on GitHub. -->

## Risk & Rollback

<!-- Start Risk with Low, Medium or High and explain why. Always give undo steps.
     Include a live check for Medium and High risk. -->
- **Risk:**
- **What could break:**
- **Undo:**
- **Release steps:**
- **Live check:**

## QA/QC

### Checked by machine

<!-- List checks and results, including tests for new behavior and edge cases. -->

### Checked by the agent

<!-- Describe what you inspected, including the diff, screens, widths and output. -->

## Checklist

<!-- Give a short answer on every line. Explain "None" where inapplicable.
     Issues takes one line, e.g. "Fixes #<n>, Part of #<m>" or "None (editorial correction without a ticket)".
     List each issue once. Map acceptance criteria to evidence in Requirements and proof. -->
- **Requirements and proof:**
- **Security and privacy:**
- **Works with what users run:**
- **Speed:**
- **Accessibility:**
- **Packages:**
- **Docs and announcement:**
- **Known limits:**
- **Database changes:**
- **Issues:**

## Technical details

<details>
<summary>Cause, change, tests and review</summary>

**Cause:**

**Change:**

**Tests:**

<!-- Use the full output of git rev-parse HEAD in both lines.
     Gate format is "passed on <full SHA>".
     Review format is "clean on <full SHA>" or "carried from <earlier full SHA>".
     Report any outstanding failures honestly and wait for a new check. -->
**Gate:**

**Review:**

<!-- Include a separate block for each changed or deleted test (docs/harness/testing.md).
TEST-CHANGE: FIXTURE-DRIFT
  tests/example.test.js
  Updated the fixture to match the new response.

For NEW-COVERAGE and MAINTENANCE, follow docs/harness/testing.md.
Add indented Case:, Catches: and Proof: lines after the reason.
MAINTENANCE also needs Baseline:. Neither code covers a deleted file. -->

</details>
