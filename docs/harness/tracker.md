# Reconcile a GitHub project

Use this optional command to see which approved issues can start, which PRs need review
and what still needs release or acceptance. It reads one repository on an existing
GitHub Projects board. Setup, PR checks, merges and releases never call it. Leave out
`tracker` to keep using the [issue guide](issues.md) offline.

## Decide who owns each field

First agree who can approve work under your triage policy. Keep the project's label names.
Only map a decision to a label if your team controls who may apply it. Cairn reads the
label as evidence. It cannot establish the authority of the person who added it.

| Source | Decision |
| --- | --- |
| Maintainer's ready label | Approves scope, acceptance criteria, proof and delivery conditions. An open blocker still pauses eligibility. |
| Assignee's active label | Records work before a PR exists. Remove it when work is abandoned. |
| Owner's acceptance label | Records acceptance for the current work. A previous decision does not accept a new merge. |
| GitHub Issues | Supplies open or closed state, native parent, blocking issues and reopen history. |
| Project team | Maintains priority, milestones, normal Status, assignees, the next action and all other fields. |
| Cairn | May update one dedicated single-select progress field on existing project items when explicitly asked. |

Cairn never creates, closes or reopens an issue, adds a project item, edits labels or
assigns milestones. Keep project automations that change approval or close issues
separate from the progress field. GitHub can still close an issue with a closing
keyword on the default branch. Use `Part of` for incomplete work.

## Opt in

1. Use a trusted checkout with Node.js 18.17 or later and the GitHub CLI. Follow
   [GitHub's Projects API guide](https://docs.github.com/en/issues/planning-and-tracking-with-projects/automating-your-project/using-the-api-to-manage-projects?tool=cli).
   Give the account read access to the repository, linked blockers and board.
   The CLI needs `read:project` for preview and weekly reports. Apply needs `project`
   and permission to edit the board. Keep credentials out of project files.
2. Read the project node ID with `gh project view 7 --owner team --format json --jq .id`.
   Replace the example number and owner. Add a dedicated single-select field and
   choose an existing text field for next actions. Keep both names unique.
3. Add this key to the project's existing `harness.config.json`. Replace the IDs,
   names and labels with the team's values. Keep all other settings.

```json
{
  "tracker": {
    "enabled": true,
    "repository": "team/app",
    "projectId": "PVT_demo",
    "statusField": "Engineering progress",
    "nextActionField": "Next step",
    "labels": {
      "ready": "approved",
      "active": "building",
      "accepted": "signed off"
    },
    "options": { "ready": "Cleared" },
    "staleDays": 7
  }
}
```

The nine option keys and defaults are `triage` (Triage), `blocked` (Blocked),
`ready` (Ready), `active` (Active), `review` (Review), `unreleased` (Unreleased),
`acceptance` (Acceptance), `delivered` (Delivered) and `closed` (Closed). Map only
the names that differ. In this example the board needs **Cleared** in place of
**Ready**. Use one distinct value for each state. An extra option already selected
on a card is preserved and reported for review. Filter the ready queue by the
mapped ready option. A label alone does not account for blockers.

## Preview, apply and review the week

```sh
node scripts/harness/tracker.mjs preview
node scripts/harness/tracker.mjs apply <preview-id>
node scripts/harness/tracker.mjs weekly
```

Preview is the default. Inspect each issue's `old`, `proposed`, `eligible` and
`evidence` in the JSON output and read any warnings. Replace `<preview-id>`
with the 64 characters in `preview`. The command recomputes the plan from GitHub
and local history. Changed input invalidates the ID. A fresh preview and apply
after a successful update report zero writes when nothing else has changed.

Apply rechecks each item and its field just before writing, then confirms the result.
GitHub supplies no atomic check and update across the board. Avoid concurrent editors.
If a request fails, check the number of confirmed updates, inspect the board and
preview again. A lost response can leave a change on GitHub. To stop using the
command, set `enabled` to `false`. That leaves existing board values intact.

Run `weekly` manually or from a read-only scheduled job. It reports unfinished work
with an open blocker, a blank next action or no issue or relevant PR activity for
at least `staleDays` days (seven by default). It never accepts an apply argument.

## How progress is calculated

- Only unarchived issues in the configured repository are candidates. Draft notes,
  PR cards and other repositories stay untouched. Restricted access, incomplete
  pages or more than 100 labels or blockers on one issue can stop a run. Check
  visibility of linked issues before retrying.
- Open blockers come first, including when GitHub closed a linked issue on merge.
  Review takes precedence over a draft. The report lists every active draft, review,
  abandoned PR and unreleased merge separately. A closed, unmerged PR supplies no
  completion evidence. A reopened issue starts a new cycle for merged work.
- Cairn reads the [hybrid PR Issues line](pull-requests.md#9-checklist). Only
  `Fixes` can complete an issue. A partial PR can show work in progress. It cannot
  complete the parent. Check warnings before applying. If a PR has ambiguous
  Markdown, such as an unfinished code block or a test path split by an example,
  Cairn ignores its links even when the Issues line looks correct. The warning
  points to the first line to fix. Correct the PR and preview again.
- A completed change needs a published GitHub Release that contains each relevant
  merge. Drafts and prereleases do not count. An exact tag commit works directly.
  For other commits, fetch the history and tags into the checkout so Git can prove
  ancestry. A release branch name, an issue closure or a missing commit leaves
  delivery pending. A squash or backport that drops ancestry needs manual review.
- After release, **Acceptance** waits for the current acceptance label and a matching
  label event at or after the latest merge. Cairn checks the last 100 label additions.
  If the evidence is missing, ask the owner to review the current change. **Delivered**
  means both checks passed. **Closed** covers duplicate or abandoned issues and
  manual closures without a completing PR. It supplies no release evidence.

## Worked example

A reporter says a CSV omits the last day. Triage keeps the report in intake while
the maintainer records a short spec for #40. Include both selected dates in the
workspace time zone and exclude the next midnight. Scheduled exports stay outside
scope. Make #41 and #42 native sub-issues of #40.

1. Test the date boundary in #41 with one row at the end of the range and one at
   midnight. Test #42 independently by downloading a CSV and checking the actual
   rows and headings. Link #41 as a blocker of #42. Record the Help impact and
   verification steps, then have the maintainer decide readiness.
2. With the example mapping, an approved #42 moves from Blocked to Cleared when
   #41 closes. Reopen #41 and preview again. The proposed value returns to Blocked.
   The approval label, manual priority and milestone stay put.
3. Resolve #41. Open a draft with `Fixes #42, Part of #40` and map each criterion
   to proof in the PR. The board shows Active, then Review when ready. Merge
   into a release branch and [verify the target](releases.md#after-a-merge).
   Progress remains Unreleased. The parent still needs its own review.
4. Publish a release containing the merge. Review the download and record the
   owner's acceptance with `signed off`. Preview and apply after each event to
   see Acceptance and then Delivered. A repeat run has no changes.
