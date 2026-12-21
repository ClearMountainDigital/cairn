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
| Test rules | "A failing test is a finding": seven reasons for failing tests, optional evidence for new and strengthened cases, no bulk snapshot updates, end-goal tests proved red on the old code. |
| Agent hooks | The same four scripts for Claude Code and Codex: session start, a guard on every shell command, a check after each edit, and a reminder at stop. |
| Git hooks | `pre-commit` and `pre-push`, run for people and agents alike. |
| Skills | `pull-request`, `merge` and (in release flow) `release`, in `.agents/skills/` (Codex) and linked into `.claude/skills/` (Claude Code). |
| Reviewer agents | `change-reviewer` (the project's invariants) and `test-steward` (the test codes). |
| Two flows | **release**: work collects on `release/YYYY-MM-DD`, hotfixes go to `main`. **trunk**: all work goes to `main`. |

## Set up a project

Node 18.17 or newer. No packages to install. For an existing Git project, use the checkout root.

```bash
node /path/to/cairn/setup.mjs --target /path/to/project
```

It asks four questions (project name, owner, flow, default branch). To answer them up front:

```bash
node /path/to/cairn/setup.mjs --target /path/to/project --owner "the release lead" --flow release --yes
```

| Option | Meaning |
| --- | --- |
| `--owner <label>` | Role or name used in rules, skills and PR checklists. New projects default to `the owner`. Upgrades keep the configured label. |
| `--agents claude,codex` | Which agents to set up. Default: both. |
| `--flow release\|trunk` | Release branch per week, or straight to the default branch. |
| `--python-version 3.9` | Python version in a new Verify workflow. Default is 3.12. |
| `--ci-runner ubuntu-24.04` | Runner label in a new Verify workflow. Default is `ubuntu-24.04`. |
| `--version` | Print the installer version and a SHA-256 fingerprint of its source files. |
| `--update` | Upgrade a project: rewrite the harness's own files, keep the project's. |
| `--force` | Overwrite project files except a customized issue menu. |
| `--dry-run` | Preview the installation plan, including Git initialization and hook setup, without changing the project. |
| `--no-package-scripts` | Do not add `gate:pr` and the others to `package.json`. |
| `--no-git-hooks` | Leave Git hook registration alone in setup and new worktrees. |
| `--git-hooks` | Enable registration again where there is no existing hook setup. |
| `--package-scripts` | Add missing package scripts again after opting out. |

### Choose a public owner label

Setup leaves your Git identity out of generated project files. Use a role for
public repositories. To change an existing label, preview
`node /path/to/cairn/setup.mjs --update --owner "the owner" --dry-run` in the project.
Review the changes, then repeat without `--dry-run`. Check project-owned text such
as the project facts in `AGENTS.md` and earlier decision records separately.
If setup copied skills because it could not create links, also check
`.claude/skills/` for the previous label. Updates leave those copies in place.

The target branch determines the required PR heading until the change merges.
Use its current heading for the change itself. After it lands, refresh open PRs
against the updated template. The label does not grant permissions or change
`ownerGitHubLogin`.

### Review detected checks

Setup combines checks for every detected stack at the repository root. These can include
Node scripts such as `check`, `test` and `test:browser`, Python pytest or unittest, Go vet
and tests, and Rust Cargo checks. The preview groups commands by stack and flags gaps.
Review custom commands separately. A custom command may cover multiple languages.

In Git projects, review the paths that suggest web or migration work. Use the
[check selection guide](../template/docs/harness/checks.md) to confirm or override
those choices and preview the PR and release gates. Existing commands keep their scope
unless you configure a component or capability.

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
   `docs/harness/change-reviewer.md`.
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

Start in a clean checkout. Review a preview before applying an upgrade.

```bash
node /path/to/cairn/setup.mjs --target /path/to/project --update --dry-run
node /path/to/cairn/setup.mjs --target /path/to/project --update
```

### Moving to 2.0

1. Review the agent, Git hook and package script choices in the preview. Setup saves these
   under `installation` in `harness.config.json`. Older installations have no such record,
   so setup infers these choices from existing files and Git configuration. Pass explicit
   options to correct them. Opting out prevents new registration. It does not uninstall
   earlier integrations.
2. Inspect every preservation warning. Setup tracks the content it installed and updates
   unmodified managed files. It keeps skipped or edited files for you to reconcile. For
   older installations it compares files to known original templates when available in
   the Cairn clone. A known older version needs its original commit in the installer’s
   Git history. The preview reports missing history. Use a full clone before applying
   the upgrade. Verify the PR template, scripts and skills
   work together before relying on the new rules. Avoid `--force` to resolve conflicts.
3. Set the project invariants in `docs/harness/change-reviewer.md`. Both agents read this
   file. Check any custom Claude reviewer against it. Setup keeps your text outside
   the managed blocks in `AGENTS.md`, `CLAUDE.md` and `REVIEW.md`.
4. Check both `gate.pr` and `gate.release`. Existing gate commands and Verify workflows
   stay in place. Add any missing checks for other languages. PRs must run at least
   one check. For documentation-only changes, add a real check such as a link checker
   with `"when": ["[.]md$"]`. File filters select commands. Check the test runner's own
   output to confirm which tests ran. Choose a quick [post-merge check](../template/docs/harness/checks.md#post-merge-checks)
   in `gate.postMerge`. Existing installations keep their commands. The new settings
   apply to merges after they land on the target. Agent hooks prefer the primary
   checkout's scripts. Update that checkout to 3.3.0 on request before relying on
   the hook to enforce the pause across linked worktrees.
5. Update open pull requests. Run the gate again on the clean task commit with origin
   available. Use the full commit ID in the [Gate and Review lines](../template/docs/harness/pull-requests.md)
   and add a separate declaration for each modified or deleted test. Refresh owner
   approvals as needed. For [old-code tests](../template/docs/harness/testing.md#end-goal-tests),
   pass the runner and its arguments separately. A setup error no longer counts as proof.

When switching to trunk, preview `--update --flow trunk`. Cairn lists the release workflow,
skill and link it can retire. Inspect edited copies that it leaves behind. Commit the
installation record with the rest of the changes so future checkouts retain your choices.

Compare `node setup.mjs --version` with `harnessVersion` and `harnessRevision` in the
project's `harness.config.json`. The fingerprint identifies the installer and templates used
for setup or upgrade. A regular setup rerun preserves a previously recorded identity. Projects
installed before Cairn 1.1.0 gain a fingerprint on their next upgrade.

### Upgrading to Cairn 3

Cairn 3 introduces version 2 of the PR body while retaining Cairn 2’s evidence checks. After upgrading, migrate open PRs using the
[section guide](../template/docs/harness/pull-requests.md) before editing or merging them.
The validator rejects version 1 bodies. Existing installations keep their old rules until upgraded.

### Moving to 3.1

Preview the update. On a project without issue templates, setup adds four GitHub forms
under `.github/ISSUE_TEMPLATE/`. Existing forms, a menu configuration or a legacy issue
template keep the project's entire menu in place. Editing, adding or deleting a form also
preserves the menu on subsequent upgrades, even with `--force`. Compare the
[stock forms](../template/.github/ISSUE_TEMPLATE/) and adopt questions by hand if needed.
The [readiness guide](../template/docs/harness/issues.md) works with any tracker.

The hybrid PR format remains version 2. Its documented Issues field is now checked on
open and merge. Correct existing answers using the [checklist examples](../template/docs/harness/pull-requests.md#9-checklist).
The validator runs offline and never changes a ticket, assigns a label or creates a board.

## Optional GitHub Projects tracking in 3.4.0

Setup installs the [tracker command and guide](../template/docs/harness/tracker.md).
It leaves board access off unless the project enables it in `harness.config.json`.
Existing settings, issue forms, local checks and workflows stay under project control.
Preview an upgrade with `--update --dry-run` and review preserved files. If you
customized the PR validator, compare its Issues grammar with `scripts/harness/pr-body.mjs`.
The tracker reads the shared hybrid format independently of a custom validator.

See [the optional skills decision](tracker-design.md) for the upstream install
and upgrade paths. No extra agent or background job is needed.

## Version Cairn

Cairn uses stable [Semantic Versioning 2.0.0](https://semver.org/) for its documented setup
flags, configuration fields, installed commands, and workflow interfaces. Update the version
in `package.json` and `package-lock.json` with changes to the installer, libraries, or templates. Use a patch for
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
