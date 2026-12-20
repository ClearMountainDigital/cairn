#!/usr/bin/env node
/**
 * Prints the branch new work merges into (docs/harness/releases.md).
 *
 *   node scripts/harness/target-branch.mjs                 the target for new work
 *   node scripts/harness/target-branch.mjs --for <branch>  the target of that branch
 *
 * It fetches the default branch and the release branches first; offline, it reads origin as
 * last fetched.
 */
import { fetchTargets, isReleaseBranch, loadConfig, targetFor } from "./lib.mjs";

const args = process.argv.slice(2);
const forIndex = args.indexOf("--for");
const branch = forIndex >= 0 ? args[forIndex + 1] ?? "" : "feat/new-work";
const config = loadConfig();
const refreshed = fetchTargets(config);
const target = targetFor(branch, config);
if (args.includes("--release") && (!refreshed || config.flow !== "release" || !isReleaseBranch(target))) {
  console.error(refreshed ? "No active release branch. Open a dated release branch first." : "Could not refresh origin. Stop release preparation.");
  process.exit(1);
}
console.log(target);
