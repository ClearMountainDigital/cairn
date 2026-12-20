# Cairn — what a code review checks

Claude Code's `/code-review` reads this file, and Codex reads it through `AGENTS.md`. It tells a
reviewer what matters in this repository beyond ordinary bugs.

## This project

- Verify new installs and upgrades with project edits, active hooks and both agent choices.
- Check the generated files against the template and the recorded distribution version.
- Review release changes against the exact revision tested on GitHub. Confirm that the
  previous release remains available for rollback.
- Apply the [project invariants](docs/harness/change-reviewer.md#the-invariants) to all changes.

<!-- harness:start — written by Cairn setup; edit the harness, not this block -->
## The rules every review checks

1. **What stops a merge.** Report a bug the change adds or makes worse as important. A bug that
   was there before the change is pre-existing: report it, and keep it apart from the change's
   own findings. The merge rules are in `docs/harness/releases.md`, "The review loop".
2. **Tests.** A changed or deleted test needs a `TEST-CHANGE:` block in the pull request body
   (`docs/harness/testing.md`). A deleted test needs its replacement in the same commit. A bulk
   snapshot update is a finding.
3. **End-goal test.** A behaviour change needs a test that drives the outer interface and checks
   what the user ends up with, proved red on the old code.
4. **Rules files.** A change to a hook, a check, `harness.config.json` or another rules file
   (`rulesFiles` in `harness.config.json`) is High risk. Report it when the pull request does not
   say so.
5. **Invariants.** When the change touches data, money or stock, check each invariant in
   `docs/harness/change-reviewer.md`, "The invariants".
6. **Pull request.** Confirm the motivation and key changes match the diff. Check that a reviewer
   can repeat the steps and see the expected result. Check edge cases, documentation and API
   updates, and flag stray debug logs, commented-out code or secrets.
7. **Wording.** Text a user reads follows `docs/harness/writing.md`.
<!-- harness:end -->
