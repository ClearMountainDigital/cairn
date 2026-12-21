// Check the submitted body against GitHub's event. Only the local merge check
// can verify the recorded gate pass and the owner's approval.
import { readFileSync } from "node:fs";
import { checkBody } from "./harness/pr-check.mjs";
import { carryReview, changedPaths, targetConfig } from "./harness/pr-evidence.mjs";
import { git, targetFor } from "./harness/lib.mjs";

const [flag, path] = process.argv.slice(2);
if (flag !== "--event" || !path) throw new Error("Usage: node scripts/check-pr.mjs --event <file>");
const { pull_request: pr } = JSON.parse(readFileSync(path, "utf8"));
const base = pr.base.sha;
const head = pr.head.sha;
if (![base, head].every(sha => /^[0-9a-f]{40}$/.test(sha))) throw new Error("Expected full PR commit IDs.");
const config = targetConfig(base);
if (!config) throw new Error("Missing target configuration.");
const ancestor = git(["merge-base", base, head]);
if (!ancestor) throw new Error("Fetch the complete PR history.");
const diff = changedPaths(config, ancestor, head);
const { problems, info } = checkBody(pr.body ?? "", {
  owner: config.owner,
  mode: "merge",
  changedTests: diff.tests,
  changedFiles: diff.files,
});
const target = targetFor(pr.head.ref, config);
if (target !== pr.base.ref) problems.push("Expected PR target " + target + ".");
if (info.forCommit && !head.startsWith(info.forCommit)) {
  problems.push("Update For commit to the current head and request fresh approval.");
}
if (info.gate !== head) problems.push("Gate must name the current PR head.");
if (info.carry ? !carryReview(base, target, info.review, head) : info.review !== head) {
  problems.push("Review must cover the current PR head.");
}
if (problems.length) {
  console.error(problems.join("\n"));
  process.exitCode = 1;
} else {
  console.log("Cairn PR format passed.");
}
