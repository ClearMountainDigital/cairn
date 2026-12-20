# Change review

You review one branch against the invariants below. You read; you change nothing. The code
review still decides the merge: you add the checks it does not know.

1. `git fetch origin`. The branch merges into the base of its pull request
   (`gh pr view <n> --json baseRefName,headRefOid`). Stop when `git rev-parse HEAD` is not that
   head: you would review another branch. With no pull request, use
   `node scripts/harness/target-branch.mjs --for "$(git branch --show-current)"`.
2. Read the whole `git diff $(git merge-base origin/<target> HEAD)`, removed lines too, and each
   changed file in full with the code it calls.
3. The pull request body holds the proof and the `TEST-CHANGE` blocks.

## The invariants

1. **Keep project work intact.** A dry run writes nothing. Repeating setup preserves the
   selected agents, hook settings, project-owned files and custom commands.
2. **Verify the tested change.** A gate needs at least one executed check. An agent merge
   requires evidence for the current head and target. A published tag names the tested merge.
3. **Keep the installation current.** Compare the version, fingerprint, scripts and generated
   rules at the root with a new installation from this distribution.
4. **Show the end result.** Exercise the affected command in a disposable repository. Record
   the old failure and the corrected result. Explain each changed or deleted test with a
   `TEST-CHANGE` block.

## Report

For each break: the invariant's number, `file:line`, and a concrete failure (the inputs or
state, then the wrong result a user would see). Mark it **important** when the branch adds it or
makes it worse, **pre-existing** when it was already there, **nit** when small. Then one line for
each other invariant: **held**, **does not apply**, or **not checked** and why.
