// Cairn distributes the harness but has no installed harness.config.json of its own.
import { readFileSync } from "node:fs";
import { changedTestFiles, checkBody } from "../template/scripts/harness/pr-check.mjs";

const [flag, path, base] = process.argv.slice(2);
if (!["--body-file", "--event"].includes(flag) || !path) {
  console.error("Usage: node scripts/check-pr.mjs --body-file <file> [base-commit]");
  process.exit(2);
}
const input = readFileSync(path, "utf8");
const pr = flag === "--event" ? JSON.parse(input).pull_request : null;
const comparison = pr ? pr.base.sha : base;
const { problems, info } = checkBody(pr ? pr.body ?? "" : input, {
  owner: "Chris",
  // GitHub bodies can already contain owner decisions. This check does not authorize a merge.
  mode: pr ? "merge" : "open",
  changedTests: comparison ? changedTestFiles({}, comparison) : [],
});
if (pr && info.forCommit && !pr.head.sha.startsWith(info.forCommit)) {
  problems.push("Update For commit to the current head and request fresh approval.");
}
if (problems.length) {
  console.error(problems.join("\n"));
  process.exitCode = 1;
} else {
  console.log("Cairn PR format passed.");
}
