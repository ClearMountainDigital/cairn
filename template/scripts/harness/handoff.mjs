#!/usr/bin/env node
/** Verify publication from any worktree, then inspect the primary checkout. */
import { checkoutChanges, git, gitCommonDir, mainCheckout } from "./lib.mjs";

function handoff(target, commit, option, ...extra) {
  if (!target || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i.test(commit) ||
      (option !== undefined && option !== "--update") || extra.length ||
      git(["check-ref-format", `refs/heads/${target}`]) === null) {
    throw new Error("Usage: node scripts/harness/handoff.mjs <target-branch> <full-merge-sha> [--update]");
  }
  const remote = `origin/${target}`;
  const ref = `refs/remotes/${remote}`;
  git(["fetch", "--no-tags", "--no-write-fetch-head", "origin", `+refs/heads/${target}:${ref}`], { allowFail: false });
  const tip = git(["rev-parse", "--verify", `${ref}^{commit}`], { allowFail: false });
  if (git(["merge-base", "--is-ancestor", commit, tip]) === null) {
    throw new Error(`Cannot verify ${commit} on ${remote}. Check the merge commit and target before cleanup.`);
  }
  console.log(`Published: ${commit} on ${remote} (tip ${tip}).`);

  const cwd = mainCheckout();
  if (git(["rev-parse", "--show-toplevel"], { cwd }) !== cwd || gitCommonDir(cwd) !== gitCommonDir()) {
    throw new Error("Cannot identify the primary checkout. Inspect git worktree list.");
  }
  const run = (...args) => git(args, { cwd, allowFail: false });
  const branch = run("branch", "--show-current");
  const head = run("rev-parse", "--verify", "HEAD");
  const changes = checkoutChanges(cwd, { allowFail: false });
  const untracked = changes.split("\n").find(line => line.startsWith("?? "));
  let updateBlockReason;
  if (untracked) updateBlockReason = `local changes including untracked path ${untracked.slice(3)}. Preserve untracked work before updating.`;
  else if (changes) updateBlockReason = "local changes. Review git status and preserve your work first.";
  else if (branch !== target) updateBlockReason = `another branch or detached HEAD. Review before switching to ${target}.`;
  else if (head !== tip && git(["merge-base", "--is-ancestor", head, tip], { cwd }) === null) {
    updateBlockReason = "ahead or diverged. Review unpublished commits with git log before reconciling.";
  }
  const label = `Primary checkout ${cwd} (${branch || "detached HEAD"} at ${head}) vs ${remote}`;
  if (updateBlockReason) {
    if (option) throw new Error(`${label}: update stopped, ${updateBlockReason}`);
    console.log(`${label}: ${updateBlockReason}`);
    return;
  }
  if (head === tip) return console.log(`${label}: current.`);
  if (!option) return console.log(`${label}: clean but behind. Run again with --update to fast-forward.`);
  if (run("rev-parse", "HEAD") !== head || run("branch", "--show-current") !== branch) {
    throw new Error(`Primary checkout changed during inspection. Check ${cwd} before retrying.`);
  }
  try {
    run("merge", "--ff-only", "--no-autostash", "--no-overwrite-ignore", tip);
  } catch (error) {
    throw new Error(`Update stopped in ${cwd}. Inspect git status before retrying.\n${error.message}`);
  }
  if (run("rev-parse", "HEAD") !== tip || run("branch", "--show-current") !== target || checkoutChanges(cwd, { allowFail: false })) {
    throw new Error(`Inspect ${cwd}. Could not confirm ${target} at ${tip} after the update.`);
  }
  console.log(`Primary checkout ${cwd} (${branch}): fast-forwarded to ${remote} at ${tip}.`);
}

try {
  handoff(...process.argv.slice(2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
