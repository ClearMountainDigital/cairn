import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inspectProject, planChecks, postMergeSteps } from "./check-plan.mjs";
import { git, gitPaths, repoRoot } from "./lib.mjs";
import { recordVerification } from "./post-merge-state.mjs";
import { runCheck } from "./run-check.mjs";

function fetchTip(target) {
  const ref = "refs/remotes/origin/" + target;
  git(["fetch", "--no-tags", "--no-write-fetch-head", "origin", `+refs/heads/${target}:${ref}`], { allowFail: false });
  return git(["rev-parse", "--verify", ref + "^{commit}"], { allowFail: false });
}

async function runIsolated(record, config, dir) {
  const { tip, parent, checks } = record;
  const steps = postMergeSteps(config.gate, parent);
  if (!Array.isArray(steps) || !steps.length) throw new Error("Supply at least one gate.postMerge check.");
  const cwd = join(dir, "checkout");
  const env = { HOME: dir, TMPDIR: dir, TEMP: dir, TMP: dir, GIT_TERMINAL_PROMPT: "0" };
  for (const key of ["PATH", "SystemRoot", "ComSpec", "PATHEXT", "LANG"]) {
    if (process.env[key]) env[key] = process.env[key];
  }
  // Fetch just the two trees locally. No linked index, remotes, hook settings or copied env files.
  const local = (...args) => execFileSync("git", args, { cwd: dir, env, stdio: "pipe", encoding: "utf8", timeout: 60_000 }).trim();
  const format = tip.length === 64 ? ["--object-format=sha256"] : [];
  local("init", "-q", ...format, cwd);
  local("-C", cwd, "fetch", "--quiet", "--no-tags", "--depth=1", repoRoot(), tip, parent);
  local("-C", cwd, "checkout", "--quiet", "--detach", tip);
  const paths = gitPaths(["ls-tree", "-rz", "--full-tree", "--name-only", tip]);
  const project = inspectProject(config, paths);
  const { plan } = planChecks(steps, paths, project, { allFiles: true, tracked: paths });
  for (const { step, command, reason } of plan) {
    if (!step.name?.trim()) throw new Error("Give every post-merge check a name.");
    console.log(`${command ? "Run" : "Skip"} ${step.name} — ${reason}`);
    if (!command) continue;
    const result = await runCheck(step, command, { cwd, env, timeoutMs: 60_000 });
    if (result.status === "passed" && (local("-C", cwd, "rev-parse", "HEAD") !== tip ||
        local("-C", cwd, "status", "--porcelain", "--untracked-files=no", "--ignore-submodules=none"))) {
      throw new Error(`${step.name} changed the revision or tracked files under test.`);
    }
    checks.push({ name: step.name, status: result.status });
    console.log(`${step.name} ${result.status} at ${tip}. ${result.reason}`);
    if (result.status !== "passed") return result.status;
  }
  if (!checks.length) throw new Error("No post-merge checks ran.");
  return "passed";
}

async function verify(record, save) {
  const { target, merge } = record;
  const tip = fetchTip(target);
  record.tip = tip;
  const parent = git(["rev-parse", "--verify", merge + "^1"]);
  // An arbitrary commit from a topic branch cannot supply the trusted check settings.
  const history = parent && git(["rev-list", "--first-parent", parent + ".." + tip, "--"]);
  if (!history?.split("\n").includes(merge)) {
    throw new Error(`Cannot verify ${merge} on origin/${target}. Check the merge commit, target and available history before cleanup.`);
  }
  record.parent = parent;
  save();
  console.log(`Published: ${merge} on origin/${target} (tip ${tip}). Check settings from ${parent}.`);
  if (merge !== tip) console.log(`The target advanced after the merge. Results apply to the later tip ${tip} only.`);
  // An owner can merge the initial installation. Only a genuinely absent file gets defaults.
  const installed = git(["ls-tree", "--full-tree", parent, "--", "harness.config.json"], { allowFail: false });
  const config = installed ? JSON.parse(git(["show", parent + ":harness.config.json"], { allowFail: false })) : {};
  if (!config || typeof config !== "object" || Array.isArray(config)) throw new Error("Invalid harness.config.json on the target.");
  if (!("gate" in config)) config.gate = {};
  const dir = mkdtempSync(join(tmpdir(), "cairn-post-merge-"));
  let status;
  try {
    status = await runIsolated(record, config, dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  const latest = fetchTip(target);
  if (tip !== latest) {
    record.latest = latest;
    throw new Error(`origin/${target} moved from ${tip} to ${latest} during verification. The new tip has not been checked.`);
  }
  return status;
}

export function verifyMerge(target, merge) {
  return recordVerification(target, merge, verify);
}
