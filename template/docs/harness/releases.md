# Releases, gates and merges

Run the local gate before a pull request. The release gate runs the full suite on a
clean checkout. Check the project's other workflows for additional checks on pull
requests, branches and tags.

## Two gates

Both run locally. Their steps are in `harness.config.json` (`gate.pr` and `gate.release`).
Add `--preview` to either command below to [see which checks apply and why](checks.md).

**The PR gate** runs before every pull request:

```bash
node scripts/harness/gate.mjs pr --catch-up
```

1. It fetches from `origin` before choosing the target branch. It stops when the branch lacks
   the newest available target, or merges the target first with `--catch-up` on a clean task
   branch with its own commits. If a checkout also contains work from another task, use the
   [workspace command](branch-naming.md#worktrees) to preserve those edits. A project without a
   remote can use its local target branch or run checks before the first commit.
2. It lists the files the branch changed since it left the target, committed or not.
3. It runs the applicable steps in `gate.pr`. A step with `when` runs only when a changed
   file matches one of its patterns. The `files` pattern filters the paths passed to `{files}`.
4. It stops at the first failed or unverified step. If all steps were skipped, the gate fails.
   Add a documentation check for documentation-only changes when needed.
5. After a successful fetch, a pass on a clean task commit saves the head, target, base
   commit and commands under `.git/harness/gate-evidence/`. A rerun clears the old result.
   Pre-push skips a command only when it passed on every commit being pushed.
   A local-only result cannot authorise a merge. Run the gate again on the clean task
   commit with origin available.

**The release gate** runs all enabled release checks on the release candidate:

```bash
node scripts/harness/gate.mjs release
```

It lists every failed or unverified step. File-scoped steps use tracked files.
The gate requires at least one check to run.

**CI** (`.github/workflows/verify.yml`) runs the release gate on a clean checkout when a
release tag is pushed or the workflow is dispatched.

<!-- flow:release -->
Merging a release branch into the default branch also tags the merge, verifies that tag,
and publishes a GitHub Release. See [Tags](#tags).
<!-- /flow:release -->

<!-- flow:release -->
## The release branch

Work for the next release collects on one branch, `release/YYYY-MM-DD`, named for the day it
ships. `{{DEFAULT_BRANCH}}` stays equal to what customers have, so a hotfix ships from
`{{DEFAULT_BRANCH}}` alone, without the week's unfinished work.

| Branch | Starts from | Merges into |
| --- | --- | --- |
| every work branch (`feat/`, `fix/`, `chore/` …) | the release branch | the release branch |
| `hotfix/` | `{{DEFAULT_BRANCH}}` | `{{DEFAULT_BRANCH}}` |
| `release/YYYY-MM-DD` | `{{DEFAULT_BRANCH}}` | `{{DEFAULT_BRANCH}}`, on release day |

`node scripts/harness/target-branch.mjs` prints the newest release branch on `origin`, or
`{{DEFAULT_BRANCH}}` when there is none. A pull request merged into a branch that never reaches
`{{DEFAULT_BRANCH}}` never ships, so check the target before every merge.

### Open a release branch

```bash
git fetch origin
node scripts/harness/check-branch-name.mjs release/2027-01-04
git push origin origin/{{DEFAULT_BRANCH}}:refs/heads/release/2027-01-04
```

Use `node scripts/harness/target-branch.mjs --release` before starting a release.
It stops if the fetch fails or no dated release branch exists.

### Check the release candidate

Follow the [release skill](../../.agents/skills/release/SKILL.md). Record both commit IDs
before testing. If a fix lands or either branch moves, rerun the release gate and review,
then get fresh approval for the updated candidate. Check the body and open the pull request
from the same clean release worktree. The checker uses the files in that checkout to find
changed and deleted tests, even when the command names a separate head branch.

### Open the next release

After the owner merges and publication succeeds, the release skill uses the published
merge commit ID to open the next branch. Replace the placeholder with the full ID.

```bash
node scripts/harness/next-release.mjs <published-merge-sha> release/2027-01-11
```

This command fetches the default branch, confirms it includes the merge and opens the
new branch from that refreshed tip. It leaves the current checkout in place.

### Hotfix

1. `git switch -c hotfix/<what-broke> origin/{{DEFAULT_BRANCH}}`.
2. Run the PR gate and open the pull request against `{{DEFAULT_BRANCH}}`.
3. Merge when "Who merges" allows it. Tell {{OWNER}} it waits for the deploy.
4. Bring the fix into the release branch with a pull request from `{{DEFAULT_BRANCH}}` into the
   release branch. Ask {{OWNER}} to merge it. If it has a conflict, make a `chore/` branch from
   the release branch, merge `origin/{{DEFAULT_BRANCH}}` into it, resolve, and open that instead.
   This `chore/` branch is the one exception to "never merge `{{DEFAULT_BRANCH}}` into a branch
   that targets the release branch".

### One shared database

When customers run `{{DEFAULT_BRANCH}}` against a database that a release-branch migration
changes, write every migration so the code on `{{DEFAULT_BRANCH}}` still works after it: add
columns, tables and functions; drop or rename them only in a later release. Give each migration
a rollback file that undoes it.
<!-- /flow:release -->
<!-- flow:trunk -->
## Trunk flow

Every branch starts from `{{DEFAULT_BRANCH}}` and merges into `{{DEFAULT_BRANCH}}`. A release is
a tag on `{{DEFAULT_BRANCH}}`. To move to a release branch later, set `"flow": "release"` in
`harness.config.json` and run setup again with `--update`.
<!-- /flow:trunk -->

## Who merges

An agent merges its own pull request when all of these hold:

<!-- flow:release -->
1. The target is the current release branch, or the pull request is a `hotfix/` branch into
   `{{DEFAULT_BRANCH}}`.
<!-- /flow:release -->
<!-- flow:trunk -->
1. The target is `{{DEFAULT_BRANCH}}`.
<!-- /flow:trunk -->
2. The PR gate passed on the head commit.
3. A code review ran on the head commit, and none of its important findings is confirmed (see
   "The review loop"). A review of an earlier commit counts only when
   `scripts/harness/review-still-valid.mjs`, taken from the target branch, prints
   `review still valid`. The check compares all paths in the original and final changes,
   including paths that disappeared during conflict resolution.
4. Every "Needs {{OWNER}}" box is ticked by {{OWNER}} on GitHub, and the `For commit:` line names
   the head commit. If `ownerGitHubLogin` is configured and there are boxes, the named
   account must also have approved that commit on GitHub.
5. `node scripts/harness/pr-check.mjs --pr <n> --merge --head-commit <sha>` passes. The agent hook runs it on every
   `gh pr merge`.

Leave the following merges to {{OWNER}}.

<!-- flow:release -->
- The release branch into `{{DEFAULT_BRANCH}}`.
- The pull request from `{{DEFAULT_BRANCH}}` into the release branch after a hotfix, and the
  `chore/` branch that replaces it after a conflict.
- Any work branch into `{{DEFAULT_BRANCH}}` (only `hotfix/` goes there).
<!-- /flow:release -->
- A pull request with a `- [ ] {{OWNER}} merges: <why>` box.
- A pull request whose risk is High, until {{OWNER}} ticks its `Read and approve` box.

Right before the merge, check that the branch still holds the newest target:

```bash
git fetch origin
git merge-base --is-ancestor origin/<target> <reviewed commit>
```

Exit `0` means it does. Exit `1` means the target moved: merge it in, run the gate again, and
review again (or carry the review over with `review-still-valid.mjs`). Then merge at once, naming
the commit the gate and the review passed on, so GitHub refuses the merge if the branch moved:

```bash
gh pr merge <n> --merge --match-head-commit <reviewed commit>
```

## The review loop

1. Run a code review of the pull request at a high effort level, with older bugs included. In
   Claude Code: `/code-review high --include-pre-existing <pull request>`. Without the option,
   the review leaves out bugs that were there before the change, and step 8 finds nothing.
2. An **important** finding is a bug the pull request adds or makes worse. Only a **confirmed**
   important finding stops the merge: the review marks it confirmed, or you prove it with a
   failing test, the exact steps that make it happen, or the diff itself.
3. Try to prove each important finding that is not marked confirmed. When you cannot, open an
   issue for it, name the issue in the pull request body, and let it pass.
4. Fix every confirmed important finding, commit, push, and run the PR gate again.
5. Go back to step 1. The number of rounds has no limit.
6. Stop and ask {{OWNER}} when a fix needs a decision that is {{OWNER}}'s.
7. Stop when two rounds in a row each find a confirmed important finding of the same kind (the
   same gap in the same rule or code). The design is wrong, so more rounds will not fix it. Add
   `- [ ] Do not merge yet: review loop stopped, same kind of finding twice` to "Needs {{OWNER}}",
   with the findings and a new design under it, and tell {{OWNER}}.
8. Open one issue for each older bug the review finds. Do not fix it in this pull request.

## After a merge

Use a merge commit so its first parent holds the settings from before the change.
Rebasing several commits can put new settings in that parent. From any worktree
with Cairn installed, including after a merge on GitHub, run
`gh pr view <n> --json state,baseRefName,mergeCommit`. Check for `MERGED`. Use
`baseRefName` as the target and `mergeCommit.oid` as the full merge SHA.

```bash
node scripts/harness/handoff.mjs <target> <merge-sha>
```

Report three results separately. Include both commit IDs, the checkout path, branch and
next step. Verify any tag or GitHub Release separately under [Tags](#tags).

1. **Remote target.** Cairn fetches `origin/<target>` and looks for the merge on the
   target's own line of commits (its first-parent history).
2. **Merged result.** Cairn runs the [post-merge checks](checks.md#post-merge-checks)
   on the latest target commit, which may be newer than the merge. It fetches again
   after the checks. If the target moved during the run, the result is unverified.
3. **Primary checkout.** By default Cairn reports its status and leaves its branch,
   index and files alone.

### If verification stops

On any nonzero exit, keep the task branch and worktree. A failed or unverified check
blocks cleanup and local updates. Cairn records the result per target under
`.git/harness/post-merge/` in the shared Git directory. The merge checker pauses
automated merges into that target across worktrees in this clone.

Tell {{OWNER}} what failed. Restore the runner if a check could not run. If the merged
code broke, have {{OWNER}} land a repair on the target. If the target moved, check
the new tip. In each case rerun the command above with the **original merge SHA**.
A pass on the current target clears the pause.

For example, a merge at `a12b345` reached `origin/main`. Another change landed
at `c67d890`. If the build fails at `c67d890`, report the failure there. Keep the
worktree and retry with the full ID of `a12b345` after the repair. A successful
check of the repaired tip allows cleanup even if the primary checkout stays behind.

If an interrupted run left a `.lock` file, check the process ID in it. Only after
confirming that run has stopped, remove that lock and repeat the handoff.
Keep the JSON report so the original merge still determines which checks run.

If the original settings themselves cannot run, keep the pause in place. Only
{{OWNER}} can approve replacement checks. Have {{OWNER}} land the corrected
settings and verify a subsequent merge against them in a separate clone. After
confirming that pass on the current target, {{OWNER}} can archive the affected
target's JSON report outside the shared directory and repeat that handoff here
with the subsequent merge ID. Keep both reports and the original task until the
new check passes here too.

### Update only on request

Only when {{OWNER}} asks and no other session is changing the primary checkout,
repeat the command with `--update`. After verification it can fast-forward a clean
primary checkout already on the target, moving it directly to the verified commit.
If refused, review the branch, `git status` and unpublished commits with {{OWNER}}.
Never automatically switch branches, stash, reset or discard local work. A failed
write can leave partial changes. Inspect status and permissions before retrying.

After an update, compare `git rev-parse HEAD` with `git rev-parse refs/remotes/origin/<target>`
in the primary checkout. Both must print the verified commit.

### Clean up only after success

Follow the [merge skill](../../.agents/skills/merge/SKILL.md#5-clean-up). Keep any task
with local edits, untracked files or unmerged commits. Leave the primary checkout,
unrelated worktrees, `{{DEFAULT_BRANCH}}` and all `release/` branches intact.

## Tags

Use `release-YYYY-MM-DD`, with `-2` for a second release that day.

<!-- flow:release -->
**Publish release merge** runs when a release pull request from this repository merges into
`{{DEFAULT_BRANCH}}`. It converts the branch name into a tag on that pull request's merge
commit. It publishes a GitHub Release with generated notes after **verify** passes on that commit.
The workflow dispatches **verify** at the tag because a tag push made with GitHub's
workflow token does not start another push workflow. [GitHub workflow triggers](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/trigger-a-workflow)

If tagging, dispatch, or publishing fails, rerun **Publish release merge**. It reuses an
existing tag on the same commit and a published release on that tag. If verification finds a
code defect, use the hotfix path and release again. Keep published tags on their original commits.

The date identifies a release cut. If the project declares a software version, maintain that
version separately from the dated tag.
<!-- /flow:release -->
<!-- flow:trunk -->
Push the tag to start `verify.yml`. If verification fails, fix the problem and release again.
<!-- /flow:trunk -->

## Paid reviews

Never approve a paid review or spend credits on one. Ask {{OWNER}}.
