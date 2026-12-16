# Lessons

Each line here cost a real incident in an earlier project. They are true of agent-driven
development in general. Add this project's own as they happen, with the date.

## Git and branches

- **A merged pull request may never reach production.** "Merged" can mean merged into a branch
  that never merges onward. Check the target before every merge.
- **Check a pull request is still open before you push to its branch.** A push to a merged
  pull request's branch succeeds without a word and goes nowhere.
- **A clean merge can still break the build.** Two commits can each add the same line, and git
  keeps both. Run the type check on the target's new tip after a merge.
- **A tool that commits straight to `{{DEFAULT_BRANCH}}`** (an online editor, a bot) skips the
  release branch and every gate. Bring `{{DEFAULT_BRANCH}}` into the release branch after each.
- **Another session may be working on the same issue.** Search open pull requests before you
  start one.
- **The git stash is shared** by every worktree. Prefer a work-in-progress commit.

## Checks

- **An incremental type check can lie** after a dependency change. Run it with a forced rebuild.
- **A filtered test log hides unhandled errors.** Read the whole output.
- **Prove red at the real path.** A copy of an old file beside the real one may never run.
- **A dev server is not production.** Run the smoke test against the production build.
- **Two checkouts can fight over one port.** Let a test server pick a free port.
- **Never `source` a `.env` file in the shell.** Quoting rules differ, and a password with a
  special character arrives changed.

## Review loops

- **When each round finds the same kind of bug, the design is wrong.** Stop and redesign.
- **Fixes to a race condition stay narrow.** Compare each finding with the old code before you
  widen the change.
- **A check that guesses intent never converges.** A check keyed to facts (an allow-list) does.

## Data

- **Every live data repair is a script**: a backup table first, a dry run that reports every
  value it would change, a real run that checks the expected count, and an undo.
- **Write every migration so the live code still works after it.**
