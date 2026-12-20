# Setup reference

The technical companion to the [README](../README.md): every part Cairn installs, every setup
option, and how upgrades work.

## What you get

| Part | What it does |
| --- | --- |
| `AGENTS.md` | One rule file for every agent. Codex reads it directly; Claude Code reads it through `CLAUDE.md` (`@AGENTS.md`). |
| Branch rules | `feat/871-what-changed` names, checked before a push. No tool names, no codenames. |
| Two local gates | The PR gate (what the branch changed, against the newest target) and the release gate (everything). Hosted verification runs on release tags and manual runs. |
| Release publishing | In release flow, a release pull request merged into the default branch tags the exact merge commit, verifies that tag, and publishes a GitHub Release. |
| PR media | The [capture command](../template/docs/harness/pr-media.md) saves desktop and phone screenshots and optional walkthrough videos in the project repository. |
| Pull request format | One body format with a "Needs \<owner\>" checklist only the owner ticks, checked before `gh pr create` and before every merge. |
| Merge rules | When an agent may merge its own pull request, the review loop that must come clean first, and the merges only the owner makes. |
| Test rules | "A failing test is a finding": seven `TEST-CHANGE` codes, no bulk snapshot updates, end-goal tests proved red on the old code. |
| Agent hooks | The same four scripts for Claude Code and Codex: session start, a guard on every shell command, a check after each edit, and a reminder at stop. |
| Git hooks | `pre-commit` and `pre-push`, run for people and agents alike. |
| Skills | `pull-request`, `merge` and `release`, in `.agents/skills/` (Codex) and linked into `.claude/skills/` (Claude Code). |
| Reviewer agents | `change-reviewer` (the project's invariants) and `test-steward` (the test codes). |
| Two flows | **release**: work collects on `release/YYYY-MM-DD`, hotfixes go to `main`. **trunk**: all work goes to `main`. |

## Set up a project

Node 18.17 or newer. No packages to install. For an existing Git project, use the checkout root.

```bash
node /path/to/cairn/setup.mjs --target /path/to/project
```

It asks four questions (project name, owner, flow, default branch). To answer them up front:

```bash
node /path/to/cairn/setup.mjs --target /path/to/project --owner Chris --flow release --yes
```

| Option | Meaning |
| --- | --- |
| `--agents claude,codex` | Which agents to set up. Default: both. |
| `--flow release\|trunk` | Release branch per week, or straight to the default branch. |
| `--python-version 3.9` | Python version in a new Verify workflow. Default is 3.12. |
| `--ci-runner ubuntu-24.04` | Runner label in a new Verify workflow. Default is `ubuntu-24.04`. |
| `--version` | Print the installer version and a SHA-256 fingerprint of its source files. |
| `--update` | Upgrade a project: rewrite the harness's own files, keep the project's. |
| `--force` | Overwrite every file, the project's own included. |
| `--dry-run` | Preview the installation plan, including Git initialization and hook setup, without changing the project. |
| `--no-package-scripts` | Do not add `gate:pr` and the others to `package.json`. |
| `--no-git-hooks` | Do not set `core.hooksPath`. |

Setup uses existing Node scripts such as `check`, `test`, and `test:browser`. If a Node project
also has Python files or packaging metadata, the workflow installs both runtimes. For Python-only
projects, setup recognizes pytest configuration and conventional unittest files. It proposes
`go vet` and `go test` for Go, and Cargo checks for Rust.

Check `harness.config.json` against the project's real commands. Check the runner and runtime
versions in `.github/workflows/verify.yml`. The GitHub actions use Node.js 24 internally. The workflow's Node and Python inputs choose the versions used by your checks. If a project already has GitHub workflows, reconcile
their triggers and tool setup before relying on hosted checks. Verify any extra services, browser
engines, or package managers your project needs. Existing hook directories remain active. Add
Cairn to those hooks or switch to `.githooks` after reviewing them.

A project that already has an `AGENTS.md`, `CLAUDE.md`, `REVIEW.md` or `.claude/settings.json`
keeps it: setup adds a marked harness block to the first three, and merges its hooks and
permission rules into the fourth. An existing `.worktreeinclude` gets the missing `envFiles`
lines added.

Setup checks the project settings before writing files. If an operation fails during installation,
setup identifies the failed operation. Correct the reported problem and rerun setup to finish.

### After setup

1. Read `harness.config.json`. Make the gate steps match the project's real checks.
2. Fill in "Project facts" in `AGENTS.md`, the words in `CONTEXT.md`, and the invariants in
   `.claude/agents/change-reviewer.md`.
3. Run `node scripts/harness/gate.mjs pr`. A fresh repository can run checks before its first
   commit. A local repository can check against its local base before it has an `origin`.
4. With a baseline commit in place, use the branch-name check before creating an installation
   branch such as `chore/install-cairn`. Commit the harness changes. Connect the intended Git
   remote, then run the gate again before opening a pull request.
5. **Codex only:** open Codex in the project and run `/hooks` to trust the project hooks. Codex
   runs no project hook until you do, and asks again whenever a hook file changes.
6. After the installation merges, use GitHub's **Run workflow** on the default branch. Confirm
   that the fresh runner installs the dependencies and passes the release gate. In release flow,
   follow `docs/harness/releases.md` to open the first release branch.

## Upgrade a project

```bash
node /path/to/cairn/setup.mjs --target /path/to/project --update --yes
```

It rewrites `scripts/harness/`, `.githooks/`, `.agents/skills/`, `docs/harness/` (not
`decisions.md` or `lessons.md`), and the pull request template. It replaces the marked block in `AGENTS.md` and `CLAUDE.md`.
It preserves the existing Verify workflow and project gate commands. Edit the runner and
dependency setup in that workflow when upgrading a project's tools.

Compare `node setup.mjs --version` with `harnessVersion` and `harnessRevision` in the
project's `harness.config.json`. The fingerprint identifies the installer and templates used
for setup or upgrade. A regular setup rerun preserves a previously recorded identity. Projects
installed before Cairn 1.1.0 gain a fingerprint on their next upgrade.

### Upgrading to Cairn 2

Version 2 changes the required PR body. After upgrading, migrate open PRs using the
[section guide](../template/docs/harness/pull-requests.md) before editing or merging them.
The validator rejects version 1 bodies. Existing installations keep their old rules until upgraded.

## Version Cairn

Cairn uses stable [Semantic Versioning 2.0.0](https://semver.org/) for its documented setup
flags, configuration fields, installed commands, and workflow interfaces. Update the version
in `package.json` with changes to the installer, libraries, or templates. Use a patch for
compatible fixes, a minor version for compatible features, and a major version for breaking
changes. Documentation and tests outside the distribution can change independently.

Run `npm run check:version -- origin/main` after committing. GitHub checks the version on
pull requests and pushes to `main`. When the version increases and both test jobs pass on
`main`, Cairn tags the tested commit with `v<version>` and publishes a GitHub Release with
generated notes. The version in the manifest has no `v` prefix. Published tags keep their
original commits.

## More

- [how-it-works.md](how-it-works.md) — the design, and why each part exists.
- `npm test` — installs the harness into throwaway projects and drives the generated commands and hooks.
