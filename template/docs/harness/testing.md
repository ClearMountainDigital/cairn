# Testing

## The one rule

> **A failing test is a finding. You may change a test only in the pull request that broke it,
> and you must say which of seven things happened.**

The danger is not a red test. It is the agent that makes red go away.

## Additional test evidence

The validator can read two more declarations when a project adopts stricter
testing rules. Follow the rules on the target branch. Accepting a declaration
does not authorize changing an expectation, removing a test or ignoring a failure.

- `NEW-COVERAGE` describes a new case or file. Keep the existing checks intact.
- `MAINTENANCE` describes a stronger check or independent setup for a passing
  case in an existing file. Record the original result and show which mistake
  the revised case catches. Keep the promised behaviour unchanged.

Use the [case evidence format](pull-requests.md#10-technical-details). Neither
code applies to a deleted file. Review the actual assertions and verify that
each claimed result came from the named case. For a broken test, continue to
use one of [the seven codes](#the-seven-codes) below.

The validator checks whether the named file changed and how Git records
the change. Reviewers check that the file contains the stated test, including
when the project uses a custom test location.

## Test classes

| Class | Example | Expected to break? | Who may change it |
| --- | --- | --- | --- |
| **L — Logic** | calculations, conversions, reducers | **No.** A break means behaviour changed | An assertion only under `BEHAVIOUR-CHANGED`; fakes under `FIXTURE-DRIFT` |
| **B — Behaviour** | "clicking archive opens the confirm" | Rarely: a label or role moved | Any session, with a reason |
| **S — Snapshot** | serialized markup | When the markup changes on purpose | One file at a time, diff read |
| **A — Accessibility** | axe runs, target sizes | **No. It may only improve** | Nobody adds an exclusion |
| **E — End to end** | a user journey in the browser | Via selectors or stale fakes | Any session |
| **G — Guards** | tests that scan the source for a rule | Only when the rule changes | The PR that changes the rule |

## The seven codes

For a failing test, name the reason in the pull request's technical details.

```
TEST-CHANGE: S-EXPECTED
  src/components/__tests__/Table.test.tsx
  Snapshot regenerated. Diff is the row padding py-2 → py-3. No text, role or handler changed.
```

- **`S-EXPECTED`** — the change is exactly what the pull request was meant to do. Regenerate,
  read the diff, state what moved in one sentence. If you cannot, it is not this code.
- **`SELECTOR-DRIFT`** — the test found an element by class name, position or an attribute the
  pull request removed. The assertion is still right. Fix the query to a role and name, or a
  test id. Never weaken the assertion.
- **`COUNTER-STANDARD`** — the test asserts an old design or rule that was replaced on purpose.
  Rewrite it to assert the new rule. Never delete it.
- **`BEHAVIOUR-CHANGED (#<issue>)`** — the test asserts what the app used to do, and the pull
  request changes that on purpose: a user or {{OWNER}} asked for it, or it was a bug already on
  record before the work began. Name that issue. The rewritten test asserts the new behaviour as
  strictly as the old. An issue an agent opened for its own change does not count.
- **`FIXTURE-DRIFT`** — the test fakes the database or server, and the app now reads something
  the fakes do not carry. Repair the fakes, name the commit that changed what the app reads, and
  prove the test reaches its real assertion.
- **`OWNER-DECISION`** — the test pins the words on a marketing page, and the pull request
  changes those words. Delete it and name the words it checked. A test of how such a page
  behaves (links, structured data) stays.
- **`REGRESSION`** — anything else. Stop. Revert the test, open an issue, do not merge. Every one
  of these finds a real bug.

## Three things nobody does

1. **No bulk snapshot update.** Not `vitest -u`, `jest -u`, `pytest --snapshot-update` or
   Playwright `--update-snapshots`. One keystroke turns every regression into a committed
   expectation. The agent hook refuses them.
2. **No test deleted without its replacement in the same commit.** Except `OWNER-DECISION`.
3. **No new accessibility exclusion.** If a change makes an accessibility test fail, the change
   is wrong.

## End-goal tests

Every change to what the product does carries a test that proves the **end goal**: what the user
ends up with. It drives the real product the way a user does, so it still holds when the code
underneath is rewritten.

An end-goal test:

1. **Drives the outer interface**: the screens, the API, the CLI. Nothing it touches is a mock.
2. **Checks the outcome**, never which function ran.
3. **States its goals first**, as numbered sentences a user would agree with, one named step
   each.
4. **Works out every expected number by hand**, in a comment above the check.
5. **Is proved red.** Commit the change, then run it against the code from before:

   ```bash
   node scripts/harness/prove-red.mjs "test/order total.test.mjs" -- node --test "test/order total.test.mjs"
   ```

   The command copies the named tests and helpers into a temporary checkout of the merge base.
   After `--`, pass the program and each argument separately. Quote individual paths with spaces.
   The helper checks for a Node assertion failure by default. For a different runner, or to
   specify the exact assertion, name a distinctive fragment of the expected failure message.

   ```bash
   node scripts/harness/prove-red.mjs --expect-failure "AssertionError: 4 != 5" test_totals.py -- python3 -m unittest test_totals
   ```

   **RED** (exit 0) means the command failed and its output matched. Read that output to
   confirm the failure occurred at the intended goal. A failure in setup proves nothing.
   **NOT RED** (exit 1) means the command passed on the old code. **INCONCLUSIVE** (exit 2)
   means the runner could not start, the command failed without a matching assertion, or
   the result could not be checked. Fix that problem and repeat. Run the same test on
   the change, confirm it passes and put both results in the pull request.
   A test that never failed proves nothing.

Unit tests stay welcome beside it, never in place of it. When one cannot be written (a third
party the test cannot reach), say so in the pull request and name what stays unproved.

## Before you trust a green run

- Read the whole output, not a filtered tail: an unhandled error can print above a passing
  summary.
- A test that reads files from disk is not found by "tests related to the changed files". Run
  it by name.
- A test that depends on today's date or the machine's time zone passes until it does not.
  Freeze the clock.
