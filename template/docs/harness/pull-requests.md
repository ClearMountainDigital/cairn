# Pull requests

Every pull request uses one format. Agents write and merge most pull requests, so {{OWNER}}
often reads one after it merged. The pull request is the record of the work: what the user sees
now, the proof that it works, and what {{OWNER}} must still check.

The template is `.github/PULL_REQUEST_TEMPLATE.md`. The check is `scripts/harness/pr-check.mjs`.
This page is the source of truth for both.

## How to open one

The `pull-request` skill runs these steps in order. The short version:

1. Run `node scripts/harness/gate.mjs pr --catch-up`. Its first lines name the target branch.
2. Copy the template to a file outside the repository and fill in every part.
3. Check it: `node scripts/harness/pr-check.mjs --body-file <file> --base <target>`. Fix every problem it lists.
4. Open the pull request as one command, alone, with every value written out:
   `gh pr create --base <target> --title "<title>" --body-file /full/path/pr-body.md`.

## One rule for `gh pr` commands

Open, edit and merge a pull request with one `gh` command, alone: no `cd`, no `&&`, no `$( … )`,
no variable before it. The agent hook (`scripts/harness/hooks/guard-bash.mjs`) refuses anything
else, because a checker that tries to read every way a shell line can be written always misses
the next one.

| Command | The hook requires | The hook refuses |
| --- | --- | --- |
| `gh pr create` | `--body-file`, and a body that passes the check | `--body`, `--fill`, `--web`, `--template`, `--editor`, standard input |
| `gh pr edit` | a new body only from `--body-file`, and it passes the check | `--body` |
| `gh pr merge` | `--match-head-commit`, and the merge check passes | `--admin`, `--auto` |
| `gh api` | — | a write that creates, edits or merges a pull request |

**What the hook cannot stop.** It reads one command's text. It cannot see a script written to a
file and run in the next command. It guards against an agent that drifts from the process, not
one set on getting around it. The code review and the "Needs {{OWNER}}" list are the other two
guards.

## The parts, in order

Start with `<!-- harness-pr: 2 -->`. Keep all ten headings below in order. Use the template
for the exact labels. If a checklist item does not apply, write "None" and explain why.
Reserve checkboxes for decisions in Needs {{OWNER}}.

To migrate an open version 1 PR, copy its evidence into the current template. Add the reason,
change bullets and repeatable test steps. Move five checklist answers into Risk & Rollback.
Fill in all technical fields, update screen evidence and run the check again. Preserve the
issue relationship. Ask for fresh decisions if the commit changes.

### 1. Summary

`**Before:**` what the user saw, and `**Now:**` what they see now. No file, function, table or
package names. For tooling work, the "user" is whoever uses the tool: {{OWNER}} or an agent.

### 2. Motivation & Context

Explain why the change matters and why you chose this approach. Link any relevant design
decision or discussion. Keep issue closing words on the Issues line.

### 3. Key Changes

Use one or more `-` or `*` bullets to guide the reviewer through the implementation.
Name the components and explain how their behavior changed.

### 4. Proof

The first line is `Screen change: yes`, or `Screen change: no, <the reason>`. A screen change
needs screenshots (desktop and phone width; before and after when the screen existed) and a
short walkthrough of the end-goal test. Store pictures where a link keeps working after the
branch is deleted: a commit-pinned URL, or an image host. Every picture has alt text.
Use the [PR capture command](pr-media.md) to make screenshots, record a walkthrough, and
save the media in the project's repository.

Use Markdown images with "desktop" or "phone" in each description. Include a line beginning
`**Walkthrough:**` with the action and observed result. For example, open the cart on a phone
and report whether the checkout button stayed visible. Include a recording link if useful.

### 5. How to Test

Give prerequisites and numbered steps starting with `1.` that another person can repeat.
Finish with `**Expected result:**` and an observable outcome on the same line. For documentation,
describe how to check the rendered page or follow the updated instructions. Record actual
results separately in QA/QC.

### 6. Needs {{OWNER}}

"None", or one line `For commit: <head commit>` and one checkbox per thing that waits for
{{OWNER}}, with numbered steps under it. Only four kinds of work go here:

1. **Going to users.** A merge that puts work in front of users that is {{OWNER}}'s to make:
   `- [ ] {{OWNER}} merges: <why>`. An agent never merges a pull request with such a box,
   ticked or not.
2. **Steps only {{OWNER}} can do.** A check on their own device, a secret, a payment setting.
3. **Security and money.** Sign-in, who can see what, billing and payments. These are High risk.
4. **A change to the rules.** Any file in `rulesFiles` (`harness.config.json`): the harness, its
   hooks and scripts, the agent rule files, this page. High risk.

A High risk pull request always has `- [ ] Read and approve: <why it is High risk>`.

**Each box applies to the commit on the `For commit:` line.** After any
new commit, the agent unticks every box, sets `For commit:` to the new head, and asks again.
Push before you name the commit.

**An agent never ticks a box.** The check refuses a ticked box when an agent opens a pull
request or changes its body.

The box records a decision. GitHub's PR body does not identify who ticked it.
To require a separate GitHub review for a PR with owner boxes, set `ownerGitHubLogin` in
`harness.config.json` to the owner's login without `@`. Use a reviewer account distinct
from the PR author. For an agent merge, the latest decision from that account must be an
approval on the current commit. A new commit needs a new approval, even for a carried review.
Configure `highRiskPaths` for files that should always require a decision. The agent and
reviewer must still recognise other changes to billing, access or sign-in.

An optional `## For {{OWNER}} to look at` section may follow, with plain points (never
checkboxes) worth a look that do not stop the merge.

### 7. Risk & Rollback

Use one `- **<item>:** <answer>` line per item. Include flags and their defaults where relevant.

| Item | What it says |
| --- | --- |
| Risk | Low, Medium or High, then the reason. High: sign-in, access rules, billing, or a rules file. |
| What could break | Other screens and flows that use the changed code. |
| Undo | How to undo it after release. Never "None". |
| Release steps | What must happen at deploy: a migration, a secret, a scheduled job. |
| Live check | How we know it works once live. Required for Medium and High risk. |

### 8. QA/QC

- `### Checked by machine`: each check and its result.
- `### Checked by the agent`: the screens, outputs and diff the agent inspected.

### 9. Checklist

One line each, `- **<item>:** <answer>`.

| Item | What it says |
| --- | --- |
| Requirements and proof | Each thing the issue asked for, and the test or picture that proves it. Never "None". |
| Security and privacy | Sign-in, access rules, billing, secrets or new personal data it touches, or "None". |
| Works with what users run | Can the live code still run against any changed database or API? |
| Speed | Bundle size change, any new slow query. |
| Accessibility | For a screen change: the automated result and a keyboard check. |
| Packages | Each new or updated package, and that the lock file changed with it. |
| Docs and announcement | Docs and API specifications updated, and whether it is worth announcing. |
| Known limits | What it does not do, each follow-up as `follow-up #<n>`. |
| Database changes | Each migration, and whether it is applied yet. |
| Issues | `Fixes #<n>`, `Part of #<n>`, or `None (why)`. |

Use one plain-text Issues line. Separate relationships with commas and name each
positive issue number once. Use the exact wording and capitalization shown below.

- `Fixes #12, Part of #34` finishes the child and leaves its parent open.
- `Part of #34` advances an issue without claiming completion.
- `None (editorial correction without a ticket)` gives a reason when no issue applies.

On an existing PR, replace placeholders, bare `None` or conflicting links such as
`Fixes #12, Part of #12`. Do not put links in a no-issue reason. Keep closing
keywords such as fix, close and resolve away from issue numbers elsewhere in the body.
The check reads the text offline. It cannot verify issue existence or determine
whether a change shipped. Use [the issue guide](issues.md) to map criteria to proof.

### 10. Technical details

Fill in `**Cause:**`, `**Change:**` and `**Tests:**` on separate lines in `<details>`. Use the full 40-character commit ID
from `git rev-parse HEAD` in the following lines after the checks and review pass.

```markdown
**Gate:** passed on <full SHA>
**Review:** clean on <full SHA>
```

If {{OWNER}} will merge a release personally and accepts an outstanding failure, keep the
`{{OWNER}} merges:` box and use `failed on <full SHA>` for the affected Gate or Review line.
Describe each failure and the owner's decision in QA/QC. An agent cannot merge this PR.

If the only change since review was merging the target, you can write
`**Review:** carried from <earlier full SHA>`. The merge check runs the target branch's
`review-still-valid.mjs` on both commits. A fresh gate pass is always required.
The Review line records the agent's report. A person still needs to judge the quality of
the review and whether the evidence proves the result.

For every changed or deleted test, write a separate block in Technical details.
Choose a [test code](testing.md). Put the exact repository path and an
explanation on separate indented lines. Use the old path for a renamed test.
Write the block as plain text outside code fences and comments.
Keep the header at the left margin. Put examples with escaped backticks or
comment markers in a fenced code block. Close inline code on the same line.
Start multiline HTML comments on a separate line and put any following text
on a new line. If the checker cannot tell where an example ends, it reports
the line to correct. A sample cannot supply part of a path or declaration.

```text
TEST-CHANGE: BEHAVIOUR-CHANGED (#12)
  tests/total.test.js
  The expected amount now includes the delivery fee requested in issue #12.
```

Projects adopting [additional test evidence](testing.md#additional-test-evidence)
can use the following block for a new case. Keep the reason, case name, fault
and observed result on separate indented lines. Repeat the block for each case.

```text
TEST-CHANGE: NEW-COVERAGE
  tests/total.test.js
  Check delivery on an empty cart.
  Case: empty cart
  Catches: Charging delivery without an order.
  Proof: The empty cart returned zero, including delivery.
```

For `MAINTENANCE`, add an indented `Baseline:` line with the original result.
Name an existing file changed by the pull request. Neither code can explain
a deletion. The local check includes untracked additions in drafts. A GitHub
check uses only the submitted commits. Existing declarations remain valid.
Keep the current format until the primary checkout has the updated validator.

## The check

```bash
node scripts/harness/pr-check.mjs --body-file <file> --base <target>
node scripts/harness/pr-check.mjs --pr <n> --merge --head-commit <sha>
```

The first command checks the proposed body and local test changes against the named branch. The second needs GitHub CLI
access and a checkout containing the PR head. It reads the PR from GitHub, refreshes the target
from origin, compares the actual test changes between the two commits and checks that the head
includes the current target. The rules and owner come from the target commit, even if the
PR changes them. The owner merges Cairn's initial installation when the target has no rules yet. It also checks the gate result for those exact commits in the
shared Git directory, the Review line and the [owner's decisions](releases.md#who-merges).

The format check looks for screenshot markup for both widths and a walkthrough when the
screen changed. Reviewers verify the links, image contents, before and after coverage,
test reproducibility and accuracy of reported results. A format pass cannot establish these.

If the local record is missing, run the PR gate again on the clean PR branch with origin
available. Refresh stale evidence before asking for approval. After the check passes,
use `gh pr merge <n> --merge --match-head-commit <sha>` with the same full PR head.
