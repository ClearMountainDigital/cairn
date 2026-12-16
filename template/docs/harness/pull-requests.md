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
3. Check it: `node scripts/harness/pr-check.mjs --body-file <file>`. Fix every problem it lists.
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

The body starts with `<!-- harness-pr: 1 -->`. Then six sections, each a `## ` heading, in this
order. A part that does not apply says "None". It is never left out: a missing part looks the
same as a forgotten one, and "None" is a statement the agent stands behind.

### 1. Summary

`**Before:**` what the user saw, and `**Now:**` what they see now. No file, function, table or
package names. For tooling work, the "user" is whoever uses the tool: {{OWNER}} or an agent.

### 2. Proof

The first line is `Screen change: yes`, or `Screen change: no, <the reason>`. A screen change
needs screenshots (desktop and phone width; before and after when the screen existed) and a
short walkthrough of the end-goal test. Store pictures where a link keeps working after the
branch is deleted: a commit-pinned URL, or an image host. Every picture has alt text.
Use the [PR capture command](pr-media.md) to make screenshots, record a walkthrough, and
save the media in the project's repository.

### 3. Needs {{OWNER}}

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

**A ticked box is {{OWNER}}'s approval, for the commit the `For commit:` line names.** After any
new commit, the agent unticks every box, sets `For commit:` to the new head, and asks again.
Push before you name the commit.

**An agent never ticks a box.** The check refuses a ticked box when an agent opens a pull
request or changes its body.

An optional `## For {{OWNER}} to look at` section may follow, with plain points (never
checkboxes) worth a look that do not stop the merge.

### 4. QA/QC

- `### Checked by machine`: each check and its result.
- `### Checked by the agent`: what the agent looked at itself.

### 5. Checklist

One line each, `- **<item>:** <answer>`.

| Item | What it says |
| --- | --- |
| Requirements and proof | Each thing the issue asked for, and the test or picture that proves it. Never "None". |
| Risk | Low, Medium or High, then the reason. High: sign-in, access rules, billing, or a rules file. |
| Security and privacy | Sign-in, access rules, billing, secrets or new personal data it touches, or "None". |
| Works with what users run | Can the live code still run against any changed database or API? |
| Undo | How to undo it after release. Never "None". |
| Speed | Bundle size change, any new slow query. |
| Accessibility | For a screen change: the automated result and a keyboard check. |
| Packages | Each new or updated package, and that the lock file changed with it. |
| Release steps | What must happen at deploy: a migration, a secret, a scheduled job. |
| Live check | How we know it works once live. Required for Medium and High risk. |
| Docs and announcement | Docs to update, and whether it is worth announcing. |
| Known limits | What it does not do, each follow-up as `follow-up #<n>`. |
| What could break | Other screens and flows that use the changed code. |
| Database changes | Each migration, and whether it is applied yet. |
| Issues | `Fixes #<n>`, `Part of #<n>`, or `None (why)`. |

A closing word (fix, close, resolve) before an issue number anywhere but the Issues line is
refused, because GitHub would close that issue.

### 6. Technical details

Folded shut in `<details>`. `**Cause:**`, `**Change:**`, `**Tests:**`, `**Gate:**` and
`**Review:**`. Gate and Review are required. A `TEST-CHANGE:` block goes here when the pull
request changes or deletes a test (`docs/harness/testing.md`). Never write that the gate passed
when you did not run it.

## The check

```bash
node scripts/harness/pr-check.mjs --body-file <file>   # before gh pr create / edit
node scripts/harness/pr-check.mjs --pr <n> --merge     # before an agent merge
```

Merge mode reads the body, branches, head commit and changed files from GitHub, and refuses
when: the body fails the format; a box is not ticked; a box says `{{OWNER}} merges`; the
`For commit:` line is not the head commit; the risk is High, or a rules file changed, and
`Read and approve` is not ticked; or the merge is one {{OWNER}} makes personally
(`docs/harness/releases.md`, "Who merges").

The check reads the body only. It cannot tell whether a screenshot shows the right screen. The
code review reads the pull request for that.
