# Review: Cairn against Claude Code, December 2026

Date: 2026-12-20. Cairn version: 1.5.0. Claude Code on this machine: 2.1.348.

Status: all ten built in Cairn 1.6.0. Live checks in Claude Code 2.1.348 and Codex 0.178.0
confirmed findings 1 and 4 before the fix (see "Live checks" at the end).

## What was checked

- The Claude Code changelog, from 2.1.317 (3 November 2026) to 2.1.353 (18 December 2026).
  Older entries were not read.
- The current Claude Code docs: hooks, settings, permissions, skills, subagents, memory
  (CLAUDE.md and AGENTS.md), plugins and best practices.
- Cairn's template: the hook registration in `lib/installation-plan.mjs`, the four hook scripts,
  the three skills, the two reviewer agents, `AGENTS.md`, `CLAUDE.md` and `docs/harness/`.

Each finding says what is wrong or missing, why it matters, and the fix. Codex is not changed by
any fix here unless the finding says so.

## Summary

| # | Finding | Kind | Size |
| --- | --- | --- | --- |
| 1 | The Stop reminder never reaches Claude | Broken | Small |
| 2 | The review loop no longer sees older bugs | Broken | Small |
| 3 | A broken guard hook lets every command through | Weak | Small |
| 4 | Commands run by the Monitor tool may skip the guard | Weak, to check | Small |
| 5 | Back the guard with deny rules | New feature | Small |
| 6 | Install a `REVIEW.md` for the built-in code review | New feature | Medium |
| 7 | Write `.worktreeinclude` so new worktrees get the `.env` | New feature | Small |
| 8 | Only a person starts the release skill | New feature | Small |
| 9 | Allow the harness's own read-only commands | New feature | Small |
| 10 | Small tidy-ups: `$schema`, `statusMessage` | Tidy | Small |

## Fix first: things that do less than they look

### 1. The Stop reminder never reaches Claude

`stop-reminder.mjs` writes the acceptance list to stderr and exits 0. The hooks reference says
that on exit 0, "Stderr is not shown to Claude". So in Claude Code the list goes to the debug
log, and the agent never reads it. The rule "no session ends thinking it is done" holds only in
Codex, if at all.

Fix: for Claude Code, print JSON on stdout instead:
`{"hookSpecificOutput": {"hookEventName": "Stop", "additionalContext": "..."}}`. The docs
describe this as feedback shown "at the end of the turn so Claude can act on it", without
blocking. Test it in a live session first: it must not start a new turn after every reply. Keep
the stderr text for Codex. The hook command can pass a `--claude` flag so the one script knows
which form to use.

### 2. The review loop no longer sees older bugs

Since 2.1.348, `/code-review` on Opus 5.5 and Fable hides two kinds of finding unless you ask
for them: small points, and bugs that were there before the change. Step 8 of the merge skill
says "Open one issue for each older bug the review found". The review now finds none, so the
step never runs, and nothing says so.

Fix: in the merge skill and in `docs/harness/releases.md`, name the Claude Code command in
full: `/code-review high --include-pre-existing <pull request>`.

### 3. A broken guard hook lets every command through

The guard is the hook that stops `--no-verify`, pushes to the main branch and unchecked pull
requests. Today it fails open in three ways:

- The script is missing: the hook command reads its input and exits 0.
- The script crashes: any exit code other than 2 is "non-blocking", so the command runs.
- The input is not valid JSON: the script exits 0.

The hooks reference says: use `onFailure: "block"` for policy hooks "so a missing script doesn't
silently allow actions". This needs Claude Code 2.1.295 or later.

Fix: add `"onFailure": "block"` to the Claude Code `PreToolUse` entry only. Make the missing
script case exit 1 with a message that says how to repair it (run `setup.mjs --update`). Leave
the Codex entry as it is; its hook format has no such field.

### 4. Commands run by the Monitor tool may skip the guard

Since 2.1.314, Claude Code sends Monitor tool calls through hooks that match `Bash`. The guard
then checks the tool name, and lets through anything not named `Bash`, `shell`, `local_shell`,
`exec_command` or `container.exec`. If a Monitor call arrives named `Monitor`, its command is
never judged.

Fix: confirm the tool name and input field a Monitor call sends. If it is `Monitor` with a
`command`, add it to the list, with a test.

## Add: new Claude Code features that make Cairn stronger

### 5. Back the guard with deny rules

The permissions docs say to "use the permission system rather than a hook to enforce an allow or
deny". Deny rules apply in every permission mode, apply before the folder is trusted, and no
hook can override them. Their limit: they match the start of a command, so
`git -c x push --no-verify` gets past them. That is why the hook stays.

Fix: setup writes a `permissions.deny` list into `.claude/settings.json` beside the hooks, for
the plain cases: `Bash(git push --no-verify *)`, `Bash(git commit --no-verify *)`,
`Bash(git config core.hooksPath *)`, `Bash(gh alias set *)`, and a push straight to the default
branch (`Bash(git push origin <default branch>)` and the same with ` *`). The hook keeps every
case a rule cannot express.

### 6. Install a `REVIEW.md` for the built-in code review

`/code-review` reads a `REVIEW.md` in the repository, and since 2.1.347 it labels the findings
that come from it. `/eval-builder` can test the review against past pull requests and show
whether a `REVIEW.md` change helps. Cairn's review rules live in `releases.md` and the merge
skill, which the built-in review does not read.

Fix: setup installs a short `REVIEW.md` with what the review must look for: a bug the change
adds or makes worse, a changed test without a `TEST-CHANGE:` block, a deleted test without its
replacement, a change to a hook or a check, and the project's invariants (the list the
`change-reviewer` agent holds today). Codex reads review guidance from `AGENTS.md`, so
`AGENTS.md` points to the same file.

### 7. Write `.worktreeinclude` so new worktrees get the `.env`

When Claude Code makes a worktree itself (`claude -w`, or the `EnterWorktree` tool), it copies
the git-ignored files listed in `.worktreeinclude`. Cairn copies the files named in
`harness.config.json` `envFiles` only when someone runs `worktree-setup.mjs`.

Fix: setup writes `.worktreeinclude` from `envFiles`. `worktree-setup.mjs` stays for Codex and
for worktrees made by hand.

### 8. Only a person starts the release skill

The skills docs recommend `disable-model-invocation: true` for workflows with side effects,
"such as a release". Today an agent can start the release skill by itself when a message looks
like a release request.

Fix: add `disable-model-invocation: true` to the release skill's frontmatter. Leave the merge
and pull-request skills as they are: agents start those by design. Check first that Codex
ignores the field and does not reject the skill.

### 9. Allow the harness's own read-only commands

Since 2.1.349, `git status`, `git diff` and `git log` ask for permission outside auto mode.
Every Cairn skill and review runs them many times.

Fix: setup adds `permissions.allow` entries for `Bash(git status *)`, `Bash(git diff *)`,
`Bash(git log *)` and `Bash(node scripts/harness/*)`. Allow rules from a project apply only
after the folder is trusted.

### 10. Small tidy-ups

- Add `"$schema": "https://json.schemastore.org/claude-code-settings.json"` to the settings file
  setup writes, so editors check it.
- Add a `statusMessage` to the guard hook (it can run the pull request check) and the edit hook,
  so the person sees why the agent waits.

## Checked, and already right

- **One rule file.** Claude Code reads `AGENTS.md` by itself since 2.1.277, but only when there
  is no `CLAUDE.md`. Cairn's `CLAUDE.md` starts with `@AGENTS.md`, which the memory docs name as
  the way to have both.
- **Rule file size.** `AGENTS.md` (86 lines) and `CLAUDE.md` (20 lines) are well under the
  200 lines the docs advise.
- **Skills as links.** The docs say a skill folder in `.claude/skills/` can be a link to a
  folder elsewhere. Claude Code does not read `.agents/skills/` itself, so the links are needed.
- **Hooks in worktrees.** The docs say `CLAUDE_PROJECT_DIR` stays at the starting folder when
  the session moves into a worktree, and to use the `cwd` field. Cairn's hooks use `cwd`.
- **Session start.** It returns `additionalContext` in JSON, the documented form.
- **Edit hook.** On exit 2 a `PostToolUse` hook's stderr reaches Claude, as the edit hook needs.
- **Reviewer agents.** Short descriptions and a limited tool list, as the docs advise.

## Considered, and not recommended now

- **Ship Cairn as a Claude Code plugin.** A plugin updates in one place for every project. But
  Codex cannot use it, so Cairn would have two install paths, and each project still needs its
  own gate steps. Look again if Cairn runs in many Claude-only projects.
- **Path-scoped rules in `.claude/rules/`.** They load a rule only when Claude touches matching
  files. Codex does not read them, so the one rule file would split in two.
- **The hook `if` field.** It narrows a hook to commands that match one permission rule. The
  guard covers many commands, and the docs call the filter "best-effort".
- **Prompt and agent hooks.** They ask a model to judge. That costs tokens on every command and
  gives different answers on different runs.

## Not covered

- Changelog entries before 2.1.317 (before 3 November 2026).
- The settings reference in detail: the exact values for `worktree.*`, `attribution` and the
  sandbox settings.

## Live checks

Run on 2026-12-20 in throwaway projects, with `claude -p` and `codex exec`.

- **Finding 1.** A Stop hook that returns `additionalContext` reaches Claude, and Claude takes
  one more turn to act on it. So the reminder now goes only to a checkout with work the PR gate
  has not passed. In the live run, Claude ran the gate and reported the work as local, with its
  blocker.
- **Finding 4.** A Monitor call reaches hooks as tool `Monitor`, with the command in
  `tool_input.command`. With the new matcher `Bash|Monitor`, the guard refused
  `git push origin main` sent through Monitor.
- **Finding 3.** With the guard script removed, Claude Code refused `ls`: "blocking because
  onFailure is \"block\"", with Cairn's repair message.
- **Finding 5.** With every hook turned off, the deny rule still refused
  `git push --no-verify origin main`.
- **Finding 8.** Codex 0.178.0 loads the release skill and lists it as started only when the
  user asks (`agents/openai.yaml`). The `disable-model-invocation` line does not stop Codex
  from loading it.
