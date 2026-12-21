/** Evidence for the exact PR revision and target an agent proposes to merge. */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DEFAULTS, fetchTargets, git, gitCommonDir, gitPaths, targetFor } from "./lib.mjs";
import { requireVerifiedTarget } from "./post-merge-state.mjs";

const FULL_SHA = /^[0-9a-f]{40}$/;
const TEST_FILES = "(^|/)(__tests__|tests?|e2e|spec)/|\\.(test|spec)\\.[a-z0-9]+$|_test\\.(go|py)$|(^|/)test_[^/]*\\.py$";

/** Use the complete diff for risk and test declarations, including both sides of renames. */
export function changedPaths(config, base, head) {
  const entries = gitPaths(["diff", "--no-renames", "--name-status", "-z", base, ...(head ? [head] : []), "--"]);
  const pattern = new RegExp(config.testFiles ?? TEST_FILES);
  const files = [];
  const tests = [];
  for (let i = 0; i + 1 < entries.length; i += 2) {
    const path = entries[i + 1];
    files.push({ path, status: entries[i] });
    if (entries[i] !== "A" && pattern.test(path)) tests.push(path);
  }
  // A draft can name new cases before staging. Never include the local
  // working tree when checking a submitted revision.
  if (!head) {
    const tracked = new Set(files.map(file => file.path));
    for (const path of gitPaths(["ls-files", "-z", "--others", "--exclude-standard"])) {
      if (!tracked.has(path)) files.push({ path, status: "A" });
    }
  }
  return { files, tests };
}

// Use the script from the freshly fetched base, even when the task edited its own copy.
export function carryReview(base, target, reviewed, head) {
  if (reviewed === head) return false;
  const script = git(["show", base + ":scripts/harness/review-still-valid.mjs"]);
  if (!script) return false;
  try {
    const result = execFileSync(process.execPath, ["--input-type=module", "-", reviewed, head, target],
      { input: script, encoding: "utf8", stdio: "pipe", timeout: 60_000 });
    return result.trim() === "review still valid";
  } catch {
    return false;
  }
}

// Only rules on the target govern its merge, including a PR that changes the owner.
export function targetConfig(commit) {
  const source = git(["show", commit + ":harness.config.json"]);
  return source === null ? null : { ...DEFAULTS, ...JSON.parse(source) };
}

export function mergeEvidence(pr) {
  if (!FULL_SHA.test(pr.baseRefOid) || !FULL_SHA.test(pr.headRefOid)) throw new Error("Missing full PR base or head.");
  const config = targetConfig(pr.baseRefOid);
  if (!config) throw new Error("Fetch the target first. The owner must merge an initial installation when the target has no Cairn configuration.");
  if (!fetchTargets(config)) throw new Error("Could not refresh origin. Verify the target before merging.");
  const expectedTarget = targetFor(pr.headRefName, config);
  if (pr.baseRefName !== expectedTarget) throw new Error("Expected target " + expectedTarget + ", found " + pr.baseRefName + ".");
  requireVerifiedTarget(expectedTarget);
  const base = git(["rev-parse", "--verify", "refs/remotes/origin/" + expectedTarget + "^{commit}"]);
  const head = pr.headRefOid;
  if (!base || base !== pr.baseRefOid) throw new Error("The GitHub base differs from the refreshed target. Check the PR and retry.");
  if (git(["merge-base", "--is-ancestor", base, head]) === null) {
    throw new Error("Fetch the PR head, bring it up to date with " + expectedTarget + " and run the gate again.");
  }
  let gateEvidence;
  try {
    gateEvidence = JSON.parse(readFileSync(join(gitCommonDir(), "harness", "gate-evidence", head + ".json"), "utf8"));
  } catch {
    // The merge decision gives the same recovery instructions for a missing or unusable record.
  }
  return { expectedTarget, gateEvidence, config };
}

export function evidenceProblems({ pr, info, config, headCommit, expectedTarget, gateEvidence, reviewCarried }) {
  const problems = [];
  const head = pr.headRefOid;
  if (!FULL_SHA.test(head) || headCommit !== head) {
    problems.push("Use --head-commit <sha> with the full PR head for this check. Use --match-head-commit <sha> for gh pr merge.");
  }
  if (!expectedTarget || pr.baseRefName !== expectedTarget) problems.push("The PR target must match the project's current target.");
  if (!FULL_SHA.test(pr.baseRefOid) || gateEvidence?.head !== head || gateEvidence?.target !== expectedTarget || gateEvidence?.base !== pr.baseRefOid) {
    problems.push("No matching local gate result. Run node scripts/harness/gate.mjs pr on the current clean PR branch with origin available.");
  }
  if (info.gate !== head) problems.push("Gate must name the current PR head.");
  if (!FULL_SHA.test(info.review) || (info.carry ? !reviewCarried : info.review !== head)) problems.push("Review must cover the current PR head. Run a new review.");
  if (config.ownerGitHubLogin && info.boxes?.length) {
    const login = config.ownerGitHubLogin.toLowerCase();
    const decisions = (pr.reviews ?? []).filter((r) => r.author?.login?.toLowerCase() === login &&
      ["APPROVED", "CHANGES_REQUESTED", "DISMISSED"].includes(r.state));
    const latest = decisions.at(-1);
    if (latest?.state !== "APPROVED" || latest.commit?.oid !== head) {
      problems.push("This checklist needs a GitHub approval by " + config.ownerGitHubLogin + " on the current PR head.");
    }
  }
  return problems;
}
