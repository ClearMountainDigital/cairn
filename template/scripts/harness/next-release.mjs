#!/usr/bin/env node
// Called after the owner merges and publication succeeds. The operator's own branch
// and working tree can be behind the server and must stay untouched.
import { fetchTargets, git, isReleaseBranch, loadConfig, newestReleaseBranch, remoteReleaseBranches } from "./lib.mjs";

function openNext(config, merge, branch) {
  if (config.flow !== "release" || !/^[a-f0-9]{40}$/.test(merge ?? "") ||
      !isReleaseBranch(branch ?? "") || process.argv.length !== 4) {
    throw new Error("In release flow use: node scripts/harness/next-release.mjs <published merge SHA> release/YYYY-MM-DD");
  }
  if (!fetchTargets(config)) throw new Error("Could not refresh origin. No branch was created.");
  const ref = `refs/remotes/origin/${config.defaultBranch}`;
  const tip = git(["rev-parse", "--verify", `${ref}^{commit}`]);
  if (!tip || git(["merge-base", "--is-ancestor", merge, tip]) === null) {
    throw new Error(`The refreshed origin/${config.defaultBranch} does not contain ${merge}. Check the published merge.`);
  }
  const releases = remoteReleaseBranches();
  if (releases.includes(branch) || newestReleaseBranch([...releases, branch]) !== branch) {
    throw new Error("Choose a new release branch later than the current one.");
  }
  // An empty lease only allows creation, even if another operator opens the same branch.
  const destination = `refs/heads/${branch}`;
  git(["push", `--force-with-lease=${destination}:`, "origin", `${tip}:${destination}`], { allowFail: false });
  console.log(`Opened ${branch} at ${tip} with published merge ${merge}.`);
}

try {
  openNext(loadConfig(), process.argv[2], process.argv[3]);
} catch (error) {
  console.error(error.stderr?.trim() || error.message);
  process.exitCode = 1;
}
