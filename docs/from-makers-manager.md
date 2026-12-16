# From Makers Manager

This harness is the Makers Manager harness (December 2026) with every Makers Manager fact taken
out. This page says what came across, what changed, and what stayed behind.

## Came across, the same

| Makers Manager | Here |
| --- | --- |
| `docs/branch-naming.md`, `scripts/check-branch-name.mjs` | `docs/harness/branch-naming.md`, `check-branch-name.mjs` |
| The release branch, hotfixes to `main` (`docs/releases.md`) | `flow: "release"` |
| `gate:pr` against the newest target, `--catch-up`, the recorded pass the pre-push hook trusts | `gate.mjs pr` |
| `gate:release`: every step runs, failures listed at the end | `gate.mjs release` |
| CI only at a release tag or by hand | `verify.yml` |
| The PR format: Summary, Pictures, Needs Chris, QA/QC, Checklist, Technical details | the same, with "Pictures" renamed "Proof" and "Needs Chris" → "Needs \<owner\>" |
| `pr-check.mjs` and the `pr-body-check` hook: one lone `gh pr` command, `--body-file`, no ticked boxes, merge mode | `pr-check.mjs` and `guard-bash.mjs` |
| Who merges, the review loop, "same kind of finding twice" | `docs/harness/releases.md`, the `merge` skill |
| `review-still-valid.mjs`, run from the target branch | the same |
| Rules files need `Read and approve` | `rulesFiles` in the config |
| The test strategy, the seven `TEST-CHANGE` codes, the three things nobody does | `docs/harness/testing.md` |
| End-goal tests proved red (`e2e:red`) | `prove-red.mjs`, for any test command |
| The bulk-snapshot refusal hook | `guard-bash.mjs` |
| The acceptance block at Stop | `stop-reminder.mjs` |
| Lint and typecheck after each edit (`check-edit.sh`) | `post-edit.mjs` with `gate.onEdit` (off by default: it is slow on a large project) |
| The SessionStart hook | `session-start.mjs` reports the workspace and target. Use `workspace.mjs start` to start from that target. |
| `worktree-setup.mjs`: hooks, `.env`, cloned `node_modules` | the same |
| Hooks run from the main checkout | the same |
| `change-reviewer` and `test-steward` agents | the same, with the Makers Manager invariants replaced by a template |
| The wait-what gate and the talking contract (`~/.claude/CLAUDE.md`) | `docs/harness/writing.md` and "Talking to \<owner\>" in `AGENTS.md` |
| `docs/plain-language.md` | the user half of `docs/harness/writing.md` |
| Lessons from memory (merged PR never reached main, push to a merged PR, clean merge breaks the build, `--force` typecheck, filtered logs, `.env` sourcing, diverging review loops, narrow race fixes, scripted repairs) | `docs/harness/lessons.md` |

## Changed

- **One rule file for both agents.** Makers Manager kept `CLAUDE.md` and a smaller `AGENTS.md`.
  Here `AGENTS.md` holds every rule and `CLAUDE.md` imports it.
- **Gate steps are data.** Makers Manager's gate is code that knows Vitest, Playwright, Supabase
  and Deno. Here the steps live in `harness.config.json`, with `when` and `{files}`.
- **Codex gets the same hooks.** Codex reads `.codex/hooks.json` in the same format as Claude
  Code. Makers Manager had no Codex hooks.
- **Skills are shared.** `.agents/skills/` for Codex, linked into `.claude/skills/`.
- **More refusals in the hook:** `--no-verify`, a change to `core.hooksPath`, and a push straight
  to the default or a release branch. Makers Manager relied on its rules for these.
- **The shell parser is smaller.** Makers Manager's hook reads heredocs and "inert" lines so a
  commit message may mention `gh pr merge`. Here any line with `gh pr create|edit|merge` must be
  that command alone; put such text in a file and use `git commit -F`.
- **The merge check reads files from `gh pr view`,** not file-by-file from the API.

## Left behind (Makers Manager only)

- Lovable, Supabase, Bento, Cloudflare uploads, Relume, the media system and its walkthrough
  videos, the Installed App standard and passed list, Help articles and the content editor.
- The migration-version check across branches, rollback-file enforcement, the edge-function
  merge rule, beta branches, CodeRabbit labels, issue status labels and milestones
  (`track-issues.mjs`, `close-issues.mjs`), the post-merge typecheck hook, hook-drift warnings.
- The soap-maths and stock invariants (they now live in Makers Manager's own `change-reviewer`).

Any of these can come back as a project's own: add a gate step, a `highRiskPaths` entry, a line
in `change-reviewer.md`, or a skill.
