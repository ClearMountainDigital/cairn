# agent-harness

The rules, gates, hooks and skills that run agent-driven development on Makers Manager, made
ready for any project. One setup command installs them into a repository for **Claude Code**,
**Codex**, or both.

## What you get

| Part | What it does |
| --- | --- |
| `AGENTS.md` | One rule file for every agent. Codex reads it directly; Claude Code reads it through `CLAUDE.md` (`@AGENTS.md`). |
| Branch rules | `feat/871-what-changed` names, checked before a push. No tool names, no codenames. |
| Two local gates | The PR gate (what the branch changed, against the newest target) and the release gate (everything). CI runs only at a release tag. |
| Pull request format | One body format with a "Needs \<owner\>" checklist only the owner ticks, checked before `gh pr create` and before every merge. |
| Merge rules | When an agent may merge its own pull request, the review loop that must come clean first, and the merges only the owner makes. |
| Test rules | "A failing test is a finding": seven `TEST-CHANGE` codes, no bulk snapshot updates, end-goal tests proved red on the old code. |
| Agent hooks | The same four scripts for Claude Code and Codex: session start, a guard on every shell command, a check after each edit, and a reminder at stop. |
| Git hooks | `pre-commit` and `pre-push`, run for people and agents alike. |
| Skills | `pull-request`, `merge` and `release`, in `.agents/skills/` (Codex) and linked into `.claude/skills/` (Claude Code). |
| Reviewer agents | `change-reviewer` (the project's invariants) and `test-steward` (the test codes). |
| Two flows | **release**: work collects on `release/YYYY-MM-DD`, hotfixes go to `main`. **trunk**: all work goes to `main`. |

## Set up a project

Node 18 or newer. No packages to install.

```bash
node /path/to/agent-harness/setup.mjs --target /path/to/project
```

It asks four questions (project name, owner, flow, default branch). To answer them up front:

```bash
node /path/to/agent-harness/setup.mjs --target /path/to/project --owner Chris --flow release --yes
```

| Option | Meaning |
| --- | --- |
| `--agents claude,codex` | Which agents to set up. Default: both. |
| `--flow release\|trunk` | Release branch per week, or straight to the default branch. |
| `--update` | Upgrade a project: rewrite the harness's own files, keep the project's. |
| `--force` | Overwrite every file, the project's own included. |
| `--dry-run` | Print what would change. |
| `--no-package-scripts` | Do not add `gate:pr` and the others to `package.json`. |
| `--no-git-hooks` | Do not set `core.hooksPath`. |

Setup reads the project to pick its gate steps: `package.json` scripts and ESLint/Vitest for
Node, Ruff/mypy/pytest for Python, `go vet`/`go test` for Go, `cargo` for Rust. Check them in
`harness.config.json` afterwards.

A project that already has an `AGENTS.md`, `CLAUDE.md` or `.claude/settings.json` keeps it: setup
adds a marked harness block to the first two and merges its hooks into the third.

### After setup

1. Read `harness.config.json`. Make the gate steps match the project's real checks.
2. Fill in "Project facts" in `AGENTS.md`, the words in `CONTEXT.md`, and the invariants in
   `.claude/agents/change-reviewer.md`.
3. Run the PR gate once: `node scripts/harness/gate.mjs pr`.
4. Commit the harness on a branch such as `chore/install-agent-harness`.
5. **Codex only:** open Codex in the project and run `/hooks` to trust the project hooks. Codex
   runs no project hook until you do, and asks again whenever a hook file changes.
6. **Release flow only:** open the first release branch (`docs/harness/releases.md`).

## Upgrade a project

```bash
node /path/to/agent-harness/setup.mjs --target /path/to/project --update --yes
```

It rewrites `scripts/harness/`, `.githooks/`, `.agents/skills/`, `docs/harness/` (not
`decisions.md` or `lessons.md`), the pull request template and the CI workflow. It replaces only
the marked block in `AGENTS.md` and `CLAUDE.md`, keeps every value in `harness.config.json`, and
adds the keys a newer version brings.

## More

- [docs/how-it-works.md](docs/how-it-works.md) — the design, and why each part exists.
- [docs/from-makers-manager.md](docs/from-makers-manager.md) — what came from Makers Manager,
  what changed, and what was left behind.
- `npm test` — installs the harness into throwaway projects and drives every script (23 tests).
