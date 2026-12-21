# From report to verified outcome

Use this guide for {{PROJECT}} with GitHub, another tracker or a local task list.
Follow the project's existing rules for who can approve work. Without a separate
triage policy, {{OWNER}} chooses priority and decides when a ticket is Ready.
Cairn checks the PR's issue references offline. Only the optional
[project tracker](tracker.md) can update a board field on request. It never grants approval.

## Intake

Use the project's templates if present. With the default forms, choose one of the following.
Use the same questions when filing from a CLI or through an agent.

| Form | Example title | What to capture |
| --- | --- | --- |
| Bug | Download drops the last day of a range | Expected and actual result, affected task, steps or sanitized evidence and affected version if known |
| Improvement | Export only the selected dates | Who needs the change, what gets in the way and an example of success |
| Engineering | Measure slow export queries | Current cost or risk, the deliverable or decision and what must keep working |
| Parent | Make exports reliable across time zones | Shared outcome, decision owner, scope boundaries, independently verifiable children and final acceptance |

Never include secrets, personal data or live customer records in examples.
Incomplete reports belong in triage. A reporter describes impact. A maintainer determines priority.
Keep small changes in one ticket. For larger work link the spec, children and blockers using
native relationships where available.

## Before moving to Ready

Reuse facts already in the report. Add only what is missing.

```md
## Scope
Included —
Excluded —

## Acceptance
- [ ] A1 — Given ___, when ___, then ___.
- [ ] A2 — At the relevant boundary or failure, ___.

## Verification
A1 — How to observe the outcome.
A2 — How to test the boundary.

## Dependencies and delivery
Parent and blockers —
Help or engineering impact —
Release or acceptance condition —
```

One observable criterion may be enough. Add relevant edge cases. For a bug, include a
reproduction or a bounded investigation with a clear stopping point. For performance,
record the workload, baseline, target and measurement method. Identify any required
compatibility, accessibility or recovery checks.

Work is eligible when scope, proof and delivery are clear, blockers are resolved and the
maintainer has approved it. If a blocker reopens, pause the affected work and keep the
maintainer's priority. An agent must never promote its own report to Ready.

## Example

Parent #40 covers accurate exports. Child #41 defines inclusive date boundaries in the
workspace time zone. Child #42 connects that filter to the download dialog. Scheduled
exports are outside #42. Wait for #41 and the maintainer's decision before starting #42.

| Acceptance for #42 | Evidence in the PR |
| --- | --- |
| A1 — Selecting May 1–3 includes May 3 and excludes April 30 and May 4. | Download a CSV from a synthetic workspace and check its rows in a browser test. |
| A2 — A range with no orders returns a file with headings only. | Parse an empty-range download and check the headings and row count. |

In **Requirements and proof**, map A1 and A2 to the actual checks and results. In
**Docs and announcement**, identify the Help example and engineering note about time zones.
In **Issues**, write `Fixes #42, Part of #40` if the PR completes #42. See the
[checklist rules](pull-requests.md#9-checklist).

A partial PR never completes the parent. GitHub can close a linked issue on merge into
the default branch. If owner acceptance or deployment is outstanding, describe remaining
work and use `Part of` until the project considers it complete. Verify release contents
and the agreed outcome separately. A merged PR alone cannot establish delivery.
