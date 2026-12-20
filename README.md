# ![Cairn](docs/assets/cairn.jpg)

<p align="center">
  <strong>Trail markers for AI coding agents</strong>
</p>

<p align="center">
  <a href="package.json"><img src="docs/assets/node.svg" alt="Node.js 18.17 or newer"></a>
  <a href="docs/how-it-works.md"><img src="docs/assets/claude.svg" alt="Claude Code"></a>
  <a href="docs/how-it-works.md"><img src="docs/assets/codex.svg" alt="OpenAI Codex"></a>
</p>

Cairn gives **Claude Code and Codex** the same rules for working in your repository.
It installs Git hooks, agent instructions and local checks. Each pull request tells you
what changed, how the agent tested it and which decisions still need you.

[Quick start](#quick-start) · [Example pull request](#what-you-see-in-review) · [How it works](docs/how-it-works.md) · [Test runs](https://github.com/ClearMountainDigital/cairn/actions/workflows/test.yml)

## Quick start

You need Git and Node.js 18.17 or later. The installer has no package dependencies.
Run these commands from the directory that contains your project. Replace `my-project`
with your project's directory name.

```bash
git clone https://github.com/ClearMountainDigital/cairn.git
node cairn/setup.mjs --target ./my-project --dry-run
```

Review the proposed files and hooks. To install, run the same command without `--dry-run`.

```bash
node cairn/setup.mjs --target ./my-project
```

Setup asks for the project name, owner, [branching flow](#choose-a-branching-flow)
and default branch. It detects Node.js, Python, Go and Rust projects and suggests checks.

1. **Check the commands** in `harness.config.json` against the ones your project uses.
2. **Add project context** in `AGENTS.md` and your team's vocabulary in `CONTEXT.md`.
3. **If you use Codex**, run `/hooks` in the project and review the hooks before trusting them.
   Codex asks again when a hook changes.
4. **Run the pull request checks** from your project root.

```bash
cd my-project
node scripts/harness/gate.mjs pr
```

Follow the [setup checklist](docs/setup-reference.md#after-setup) to commit the installation
and verify it on a clean GitHub runner. If you already have Git hooks, setup leaves their
directory active. Review how to integrate Cairn before relying on those checks.

## What you see in review

Suppose you ask an agent to fix a checkout button that disappears on small screens.
Here's an excerpt from the pull request you might get.

> **Before:** On a phone, the order total covered the checkout button.
>
> **Now:** The button stays visible below the total, even with a long product name.
>
> **Proof:** The browser test failed on the old layout and passed on the new one.
> Desktop and phone screenshots are attached.
>
> **Needs Alex**
>
> For commit: `a3c8e12`
>
> - [ ] Check that you can reach the button on your phone with the keyboard open.

Alex is the project owner in this example. The agent must wait for Alex to check the box.
If the agent pushes another commit, the earlier approval no longer covers the change.

See the [full pull request template](template/.github/PULL_REQUEST_TEMPLATE.md)
and [how to capture screenshots and video](template/docs/harness/pr-media.md).

## From a task to a merge

| Stage | What happens |
| --- | --- |
| **Start** | The agent selects the target branch and names its work after the change, such as `fix/checkout-button`. |
| **Prove** | For a change in behaviour, the agent writes a test that fails on the old version and passes on the new one. |
| **Open** | The agent runs your local checks. Cairn checks the pull request format and rejects owner boxes that are already ticked. |
| **Review** | The agent fixes confirmed bugs the change introduces or worsens, reruns checks and reviews again. It tracks older bugs separately. |
| **Merge** | The agent can merge routine work after the checks pass. Releases, changes to sign-in or payments, and edits to the rules need the owner. |

Some steps depend on the agent's judgement. A hook can reject a command that skips checks.
A reviewer still has to decide whether the test proves the right thing. The
[hook guide](template/docs/harness/hooks.md) explains what each tool can enforce.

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

To upgrade, use an updated copy of Cairn and run this from the parent directory.

```bash
node cairn/setup.mjs --target ./my-project --update
```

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
Cairn grew out of [Makers Manager](https://makersmanager.com), where agents write and
merge most of the code. [Read how those rules became Cairn](docs/from-makers-manager.md).
