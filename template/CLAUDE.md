@AGENTS.md

<!-- harness:start — written by Cairn setup -->
# Claude Code notes

Everything above comes from `AGENTS.md`, the shared rule file. Add a rule there, not here. This
part holds only what is true for Claude Code alone.

- The project hooks are in `.claude/settings.json`. They run the scripts in
  `scripts/harness/hooks/` from the main checkout, so a branch cannot loosen its own hooks: a
  change to a hook is live only after it merges into `{{DEFAULT_BRANCH}}` and the main checkout
  pulls it.
- The skills in `.claude/skills/` are links to `.agents/skills/`. Edit the files in
  `.agents/skills/`.
- The reviewer agents are in `.claude/agents/`: `change-reviewer` (the project's invariants) and
  `test-steward` (the `TEST-CHANGE` codes). Use them beside the code review, never instead of it.
- Claude Code can create and enter a worktree with `--worktree` or `EnterWorktree`. Use the
  [shared workspace commands](docs/harness/branch-naming.md#worktrees) to check that worktree
  and start the task branch.
<!-- harness:end -->
