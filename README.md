# Cairn

**Trail markers for AI coding agents.**

On a mountain trail, a cairn is a small stack of stones that hikers leave to show the way. It
does not carry anyone. It just keeps people on the path, especially where the path is easy to
lose.

Cairn does the same for AI coding agents, such as Claude Code and Codex. You install it into a
software project once. From then on, every agent that works in the project follows the same
path: it checks its work before it asks for a review, it writes up what it did in the same way
every time, and it stops and asks you before anything goes in front of your customers.

Cairn grew out of [Makers Manager](https://makersmanager.com), where agents write and merge most
of the code. These are the rules that made that safe, with everything specific to Makers Manager
taken out.

---

## Contents

- [Why you might want it](#why-you-might-want-it)
- [The big idea](#the-big-idea)
- [The life of a change](#the-life-of-a-change)
- [Who does what](#who-does-what)
- [The rules, in plain words](#the-rules-in-plain-words)
- [How Cairn keeps agents on the path](#how-cairn-keeps-agents-on-the-path)
- [Two ways to ship: release or trunk](#two-ways-to-ship-release-or-trunk)
- [Set it up](#set-it-up)
- [Use it day to day](#use-it-day-to-day)
- [Questions](#questions)
- [Learn more](#learn-more)

---

## Why you might want it

AI agents are fast and capable, but on their own they drift. A few things go wrong again and
again:

- An agent says "all tests pass" when it never ran them.
- A test fails, and the agent changes the test instead of fixing the bug.
- Two agents work on the same thing, or one agent's work lands where it will never ship.
- A change goes live before anyone who is responsible for the product has looked at it.
- You read a pull request a week later and cannot tell what changed or why.

Cairn is a set of written rules plus small automatic checks that catch each of these at the
moment it happens.

## The big idea

Cairn rests on three promises.

| | Promise | What it means for you |
| --- | --- | --- |
| 1 | **Check early, check cheaply** | Each mistake is caught at the cheapest point: a bad branch name before it is shared, a broken build before a review, the full test run once per release. No paying for a cloud server to rerun tests on every small change. |
| 2 | **Every change tells its story** | Every pull request (a request to add a change to the project) uses the same layout: what the user saw before, what they see now, the proof, and anything that waits for you. You can read one in a minute, months later. |
| 3 | **You hold the keys** | Agents may finish and merge everyday work by themselves. Anything that goes to customers, touches sign-in or money, or changes the rules themselves waits for your tick. |

## The life of a change

This is the path every piece of work takes. The coloured boxes are where Cairn steps in.

```mermaid
flowchart TD
    A["You ask for a change<br/>(or an issue describes it)"] --> B["The agent starts a branch<br/>(its own copy to work in)"]
    B --> C["The agent makes the change<br/>and writes a test that proves it"]
    C --> D{"The PR gate<br/>(the agent's own checks)"}
    D -- "something fails" --> C
    D -- "all pass" --> E["The agent opens a pull request<br/>in the standard layout"]
    E --> F{"Review loop<br/>(an automatic code review)"}
    F -- "real bug found" --> C
    F -- "clean" --> G{"Anything waiting<br/>for the owner?"}
    G -- "yes" --> H["You read it and tick the box"]
    H --> I["The change merges"]
    G -- "no" --> I
    I --> J["Release day:<br/>full checks, your approval,<br/>then it goes live"]

    classDef cairn fill:#e8f0e8,stroke:#4a6b4a,color:#1d2b1d
    classDef you fill:#f3e8f0,stroke:#7a4a6b,color:#2b1d27
    class D,F,G cairn
    class H,J you
```

## Who does what

Most of the work is the agent's. A few decisions are always yours.

| The agent does | You do |
| --- | --- |
| Names the branch after the change | Decide what to build |
| Writes the change and a test that proves it | Tick the boxes in "Needs you" when you agree |
| Proves the test fails on the old code and passes on the new | Approve anything that touches sign-in, money or the rules |
| Runs the checks before asking for review | Approve each release before it goes live |
| Reviews its own work until no real bug is left | Merge the release itself |
| Writes the pull request in plain words | |
| Merges everyday work once all of the above is true | |
| Cleans up after itself | |

When a pull request needs you, it says so in a section called **Needs \<your name\>**. Each item
is a checkbox with the steps to check it. Only you tick a box, and only on GitHub. An agent
cannot tick one for you: Cairn refuses any pull request text that arrives with a box already
ticked.

```mermaid
sequenceDiagram
    participant A as Agent
    participant G as GitHub
    participant Y as You
    A->>G: Opens the pull request with "Needs you: check it on a phone"
    A->>Y: "This one waits for you: one check on your phone."
    Y->>G: Checks it, then ticks the box
    A->>G: Tries to merge
    G-->>A: Cairn checks: every box ticked, for this exact version
    A->>G: Merges
    Note over A,G: If the agent adds anything after your tick,<br/>the tick no longer counts and it asks again.
```

## The rules, in plain words

These are the rules every agent follows in a project that uses Cairn. The full versions live in
each project's `docs/harness/` folder.

**Working**

1. **Name the work, not the worker.** A branch is named after what it changes, such as
   `fix/order-total-rounding`. Never after the tool that wrote it, and never a random nickname.
2. **Start from the right place.** Work starts from the branch that holds the next release, so
   it ships when that release ships.
3. **Use the project's own words.** Each project keeps a short glossary (`CONTEXT.md`). Agents
   use those words, not new ones.

**Proving**

4. **Check before you ask.** Before a pull request, the agent runs the project's checks on what
   it changed. It never says the checks passed when it did not run them.
5. **Prove the goal, not the code.** Every change to what the product does comes with a test
   that uses the product the way a person would and checks what they end up with.
6. **A test must fail first.** That test is run against the old version and must fail there.
   A test that never failed proves nothing.
7. **A failing test is a finding.** When an old test breaks, the agent may not just "fix" the
   test. It must say which of seven things happened, from "this was the intended change" to
   "this is a real bug, stop".
8. **No shortcuts on tests.** No updating hundreds of saved test results with one command, no
   deleting a test without its replacement, no switching off an accessibility check.

**Reviewing and merging**

9. **Review until clean.** The agent reviews its own pull request, fixes every real bug the
   review finds, and reviews again, as many times as it takes.
10. **Know when to stop.** If each review round finds the same kind of problem, the design is
    wrong. The agent stops and brings you a new design instead of patching forever.
11. **Merge only what is yours to merge.** Everyday work: the agent merges. Releases, sign-in,
    money and rule changes: you do, or you approve first.
12. **Never loosen your own rules.** A change to the rules or to Cairn itself always needs your
    approval. An agent never switches off a check to get its own work through.

**Talking**

13. **Lead with the outcome.** Every message to you starts with what changed, whether it worked
    and what you need to do. Technical words are explained the first time.
14. **Two options at most.** When you have a decision to make, the agent gives you at most two
    choices and says which one it recommends, and why.

## How Cairn keeps agents on the path

Written rules are only half of it. Cairn also installs small automatic checks that run at the
right moments. Think of them as the stones on the trail.

```mermaid
flowchart TD
    S["<b>A session starts</b><br/>Cairn puts the agent's branch in the right place<br/>and tells it where its work goes"]
    C["<b>Before every command</b><br/>Cairn stops forbidden shortcuts"]
    E["<b>After every edit</b><br/>An optional quick check of the edited file"]
    P["<b>Before work is shared</b><br/>Cairn checks the branch name and the build"]
    R["<b>Before a merge</b><br/>Cairn checks the pull request and the owner's ticks"]
    S --> C --> E --> P --> R
    classDef cairn fill:#e8f0e8,stroke:#4a6b4a,color:#1d2b1d
    class S,C,E,P,R cairn
```

Here is what happens when an agent tries something it should not:

| If an agent tries to… | Cairn… |
| --- | --- |
| Skip the project's automatic checks | Refuses the command |
| Update every saved test result at once | Refuses, and asks for one file at a time with a reason |
| Send its work straight to the live branch | Refuses: work arrives through a pull request |
| Open a pull request that is missing a part | Refuses, and lists what is missing |
| Open a pull request with your box already ticked | Refuses: only you tick boxes |
| Merge something that waits for you | Refuses, and tells it to ask you |
| Merge after adding work you have not seen | Refuses: your tick was for the earlier version |
| Merge a change to the rules | Refuses until you approve it |

These checks run the same way in **Claude Code** and in **Codex**. They catch an agent that
drifts. They are not a lock against an agent set on getting around them. For that, the code
review and your own eyes are the other two guards.

## Two ways to ship: release or trunk

When you set Cairn up, you pick how work reaches your customers.

**Release** (the Makers Manager way). Work for the week collects on a release branch. Your live
product stays exactly as it is until release day, when you approve and it all goes out together.
An urgent fix (a "hotfix") can still go straight out on its own.

```mermaid
gitGraph
    commit id: "live today"
    branch release
    checkout release
    branch feature
    checkout feature
    commit id: "new screen"
    checkout release
    merge feature id: "agent merges"
    checkout main
    branch hotfix
    checkout hotfix
    commit id: "urgent fix"
    checkout main
    merge hotfix id: "fix goes live"
    checkout release
    merge main id: "fix copied in"
    checkout main
    merge release id: "release day" type: HIGHLIGHT
```

Choose **release** when real customers use the product and you want one calm, checked release at
a time.

**Trunk.** Every piece of work goes straight into the main branch once it passes. Simpler, and a
good fit for a new project, a tool or a library that has no live customers yet.

You can switch from trunk to release later.

## Set it up

You need [Node.js](https://nodejs.org) 18.17 or newer and [git](https://git-scm.com). Cairn needs
nothing else.

**1. Get Cairn.**

```bash
git clone https://github.com/ClearMountainDigital/cairn.git
```

**2. Install it into your project.**

```bash
node cairn/setup.mjs --target path/to/your-project
```

It asks four short questions:

| Question | What to answer |
| --- | --- |
| Project name | The name people know it by |
| Owner | Your first name. Pull requests will say "Needs \<name\>" |
| Flow | `release` or `trunk` (see above) |
| Default branch | Usually `main` |

Cairn looks at your project to see what kind it is (a Node, Python, Go or Rust project) and picks
a sensible set of checks for it.

**3. Verify the installation.**

1. Open `harness.config.json` in your project and check that the listed checks are the ones you
   really use.
2. Open `AGENTS.md` and fill in "Project facts": where the app runs, which services it uses.
3. Add your product's key words to `CONTEXT.md`.
4. Follow the [setup checks](docs/setup-reference.md#after-setup) to run the local gate, connect your remote, and verify the workflow on a hosted runner.
5. **If you use Codex:** open Codex in the project and type `/hooks`, then trust Cairn's checks.
   Codex will not run a project's checks until you do.

That's it. The next time an agent starts in the project, it reads the rules and the checks are
active. With release flow, merging a release branch tags the merge commit and publishes a GitHub Release after Verify passes.

**Upgrading later.** When Cairn gets better, run setup again with `--update`. It replaces Cairn's
own files and preserves your gate commands and installed Verify workflow. Compare
`node cairn/setup.mjs --version` with the version and fingerprint in the project's
`harness.config.json`.

```bash
node cairn/setup.mjs --target path/to/your-project --update
```

## Use it day to day

For a screen change, [capture PR media](template/docs/harness/pr-media.md) from the project
preview. Cairn saves desktop and phone screenshots, optional walkthrough videos, and a proof
draft under `docs/pr-proof/` in the project's repository.

You talk to the agent the way you always do. Cairn adds three named routines ("skills") that the
agent knows how to follow:

| You say something like… | The agent… |
| --- | --- |
| "Fix the rounding on order totals" | Starts a branch, makes the fix, proves it with a test that fails on the old code |
| "Open a pull request" | Runs the checks, reviews its own work, writes the pull request in the standard layout |
| "Merge it" | Checks it is allowed to, runs the review loop until clean, merges, cleans up |
| "Get the release ready" | Runs every check on the release, writes you a report, and waits for your approval |

What you will see:

- **A pull request you can read in a minute.** "Before" and "Now" at the top, in plain words.
  Then the proof, then anything that needs you.
- **Short messages that lead with the outcome.** What changed, whether it worked, what you need
  to do.
- **A clear "this waits for you"** whenever a decision is yours, and silence when it is not.

## Questions

**Does it work with Claude Code, Codex, or both?**
Both, at the same time if you like. They read the same rules file and run the same checks.

**Does it cost anything to run?**
No. The checks run on your own computer. A cloud check runs only when you tag a release, or when
you start one by hand.

**Will it slow my agents down?**
A little, on purpose, at the moments that matter: before a pull request and before a merge.
Most checks take seconds.

**Can I change the rules?**
Yes. They are plain text files in your project. Changing them is a change like any other, and
it always needs your approval, so an agent cannot quietly loosen them.

**What if my project already has an `AGENTS.md` or `CLAUDE.md`?**
Cairn keeps your text and adds its own clearly marked section. Running setup again only
replaces that section.

**Can people use it too, not just agents?**
Yes. The branch-name and build checks run for everyone. The rest is good practice for people
as well.

## Learn more

| Page | For |
| --- | --- |
| [Setup reference](docs/setup-reference.md) | Every file Cairn installs and every setup option |
| [How it works](docs/how-it-works.md) | The design in technical detail, and Claude Code and Codex side by side |
| [From Makers Manager](docs/from-makers-manager.md) | What came from Makers Manager, and what was left behind |
| `docs/harness/` in your project | The full rules, installed with Cairn |

To check Cairn itself works on your computer, run `npm test` in the Cairn folder. It installs
Cairn into throwaway projects and tries every check.
