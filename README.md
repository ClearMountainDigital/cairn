# ![Cairn](docs/assets/cairn.jpg)

<p align="center">
  <strong>Trail markers for AI coding agents</strong>
</p>

<p align="center">
  <a href="package.json"><img src="docs/assets/node.svg" alt="Node.js 18.17 or newer"></a>
  <a href="docs/how-it-works.md"><img src="docs/assets/claude.svg" alt="Claude Code"></a>
  <a href="docs/how-it-works.md"><img src="docs/assets/codex.svg" alt="OpenAI Codex"></a>
</p>

**Cairn helps you decide when an AI coding agent’s work is ready to use.** It’s a set of
rules and automatic checks you install in a Git repository for Claude Code or Codex.

Say you ask an agent to fix a checkout button that disappears on phones. It replies, “Fixed.
All tests pass.” Did it try the screen size that broke? Can you see the result? Is there
anything you need to check yourself?

With Cairn, you put those expectations in the project once. You can start a fresh chat or
switch tools without explaining your review process all over again. Here’s what the rules
ask the agent to do.

- **Test the fix.** Run the checks you chose for your project.
- **Show the result.** Open a pull request (a proposal to add the change) with a
  before-and-after summary, test results and screenshots of the fix.
- **Flag decisions for you.** Put anything that needs your attention on a checklist
  with your name. Ask again if the code changes after you approve it.

Cairn can stop an agent from merging while a checklist item is still open. You get a
record of the fix without digging through a chat to find out what happened. [See the checkout example](#what-you-see-in-review).

[Quick start](#quick-start) · [How a change gets merged](#from-a-task-to-a-merge) · [How it works](docs/how-it-works.md) · [Test runs](https://github.com/ClearMountainDigital/cairn/actions/workflows/test.yml)

## Quick start

The installer needs Git and Node.js 18.17 or later. To open and merge pull requests,
the agent also needs the [GitHub CLI](https://cli.github.com/) signed in to GitHub.

Run these commands from the directory that contains your project. Replace `my-project`
with your project's directory name.

```bash
git clone https://github.com/ClearMountainDigital/cairn.git
node cairn/setup.mjs --target ./my-project --dry-run
```

Review the proposed files and hooks (scripts that run automatically). If your project
already uses Git hooks, add `--no-git-hooks` to keep the current hook directory active
during installation. Otherwise, install with the command below.

```bash
node cairn/setup.mjs --target ./my-project
```

Setup asks for the project name, owner, [branching flow](#choose-a-branching-flow)
and default branch. It detects Node.js, Python, Go and Rust projects and suggests checks.

1. **Check the commands** in `harness.config.json`. Compare both `gate.pr` and `gate.release`
   with the tests and build commands you use for each language in your project.
2. **Add project context** in `AGENTS.md` and your team's vocabulary in `CONTEXT.md`.
3. **If you use Codex**, run `/hooks` in the project and review the hooks before trusting them.
   Codex asks again when a hook changes.
4. **Run the pull request checks** from your project root.

```bash
cd my-project
node scripts/harness/gate.mjs pr
```

Follow the [setup checklist](docs/setup-reference.md#after-setup) to commit the installation
and verify it on a clean GitHub runner. If you kept your existing hooks,
review how to integrate Cairn before relying on those checks.

## What you see in review

Here’s what the agent might write about the checkout fix.

> **Before:** On a phone, the order total covered the checkout button.
>
> **Now:** The button stays visible below the total, even with a long product name.
>
> **Proof:** The browser test failed on the old layout and passed on the new one.
> Desktop and phone screenshots are attached.
>
> **Needs Alex**
>
> For commit: a3c8e12
>
> - [ ] Check that you can reach the button on your phone with the keyboard open.

Alex is the project owner in this example. The agent must wait for Alex to check the box.
If the agent pushes another commit, the earlier approval no longer covers the change.

See the [full pull request template](template/.github/PULL_REQUEST_TEMPLATE.md)
and [how to capture screenshots and video](template/docs/harness/pr-media.md).

## Contributing to Cairn

Cairn uses the [same PR format](.github/PULL_REQUEST_TEMPLATE.md) it installs.
Follow the [section guide](template/docs/harness/pull-requests.md), using Chris as the owner.
Run `npm test` and check the completed body from the repository root before opening a PR.

```bash
npm run check:pr -- /path/to/pr-body.md origin/main
```

Pass the target commit or branch to include changed and deleted test checks. Omit it for a
format-only preview. GitHub checks the body on open, edit, reopen, new commits and readiness
for review. This check permits existing owner ticks tied to the current commit. It checks
format only and does not grant merge approval.

## From a task to a merge

| Stage | What happens |
| --- | --- |
| **Start** | The agent selects the target branch and names its work after the change, such as `fix/checkout-button`. |
| **Prove** | For a change in behaviour, the agent writes a test that fails on the old version and passes on the new one. |
| **Open** | The agent runs your local checks. Cairn checks the pull request format and rejects owner boxes that are already ticked. |
| **Review** | The agent fixes confirmed bugs the change introduces or worsens, reruns checks and reviews again. It tracks older bugs separately. |
| **Merge** | The agent can merge routine work after the checks pass. Releases, changes to sign-in or payments, and edits to the rules need the owner. |

**What Cairn checks.** When the agent uses the GitHub CLI, Cairn checks the pull request
format, the boxes and the commit they refer to. It relies on the agent to flag sensitive
work and on the reviewer to judge the evidence. Add paths that always need your review,
such as billing code, to [`highRiskPaths`](docs/how-it-works.md#the-rules-files).
See [what the hooks enforce](template/docs/harness/hooks.md).

## Choose a branching flow

**Trunk** works well when you want each reviewed change to land on the default branch.
The full release checks run on GitHub when you push a release tag or start verification manually.

**Release** lets you collect changes on a dated branch such as `release/2026-12-18`.
An urgent fix can go straight to the default branch without taking unfinished work with it.
When the owner merges the release pull request, the installed workflow tags that commit,
verifies it and publishes a GitHub Release if verification passes.

<details>
<summary>How does an urgent fix reach both branches?</summary>

In release flow, a hotfix starts from the default branch. After it lands, the owner
merges the default branch back into the release branch so the fix ships with the next release too.

```mermaid
gitGraph
    commit id: "Live"
    branch release
    commit id: "Next feature"
    checkout main
    branch hotfix
    commit id: "Urgent fix"
    checkout main
    merge hotfix id: "Ship fix"
    checkout release
    merge main id: "Bring fix forward"
    checkout main
    merge release id: "Release" type: HIGHLIGHT
```

</details>

## Maintain your installation

If you already have `AGENTS.md`, `CLAUDE.md` or `REVIEW.md`, setup adds a marked section
and keeps your own instructions. It merges hooks into existing Claude Code settings.

Before upgrading, save your work and preview the update from the parent directory.
Repeat any setup options you want to keep, such as `--agents codex` or `--no-git-hooks`.

```bash
node cairn/setup.mjs --target ./my-project --update --dry-run
```

Check the list for files you maintain yourself, especially Git hooks and the pull request
template. An update can replace those files even if setup originally left them alone.
When you’re happy with the plan, repeat the command without `--dry-run`.

Setup preserves your project's gate commands and existing Verify workflow.
Use `node cairn/setup.mjs --version` to compare the installer version and fingerprint
with the values in your project's `harness.config.json`.

| Guide | What you'll find |
| --- | --- |
| [Setup reference](docs/setup-reference.md) | Installer options, existing configuration and upgrades |
| [How it works](docs/how-it-works.md) | Git hooks, agent hooks and differences between Claude Code and Codex |
| [Testing rules](template/docs/harness/testing.md) | What to do when an existing test fails |
| [Review and release rules](template/docs/harness/releases.md) | When to stop a review, ask the owner or publish a release |

To test Cairn itself, run `npm test` in the Cairn checkout. The suite installs Cairn
in temporary projects and exercises the checks.

---

<p align="center">
  <a href="docs/assets/cairn.svg"><img src="docs/assets/cairn.svg" width="64" height="64" alt="Cairn logo"></a>
</p>

On a mountain trail, a stack of stones marks the way when the path gets hard to see.
Cairn grew out of Makers Manager.
