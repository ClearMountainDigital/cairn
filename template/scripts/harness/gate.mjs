#!/usr/bin/env node
/**
 * The gates — docs/harness/releases.md "Two gates". The steps come from harness.config.json.
 *
 *   gate.mjs pr [--catch-up]   before every pull request: what this branch changed since it left
 *                              its target. Stops at the first failure. --catch-up merges the
 *                              newest target first instead of stopping when the branch is behind.
 *   gate.mjs release           every check, on the release candidate. Runs every step, then
 *                              lists the failures.
 *   gate.mjs pre-push          the pre-push hook: the prePush steps, skipped when the PR gate
 *                              passed on exactly the commits being pushed (read from stdin).
 *   gate.mjs pre-commit        the pre-commit hook: the preCommit steps on the staged files.
 *
 * A step is { "name", "run", "when"?: [regex], "files"?: regex }. "when" runs the step only when
 * a changed file matches. "{files}" in "run" becomes the changed (or staged) files that match
 * "files"; a step with "{files}" and no matching file is skipped.
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  changedFiles,
  currentBranch,
  fetchTargets,
  git,
  gitCommonDir,
  loadConfig,
  matchesAny,
  repoRoot,
  resolveTargetRef,
  targetFor,
  workspaceStart,
} from "./lib.mjs";

const [mode = "pr", ...rest] = process.argv.slice(2);
const flags = new Set(rest);
const root = repoRoot();
process.chdir(root);
const config = loadConfig(root);
const passFile = join(gitCommonDir(), "harness", "gate-pass");
// Passes checked against a target that was not fetched. The Stop reminder reads them; the
// pre-push hook does not, so a push still runs its own checks.
const localPassFile = join(gitCommonDir(), "harness", "gate-pass-local");

const quote = (s) => `'${s.replace(/'/g, `'\\''`)}'`;

/** Decides whether a step runs, and fills in {files}. Returns the command, or null to skip. */
function prepare(step, files, allFiles) {
  if (!allFiles && step.when && files && !files.some((f) => matchesAny(f, step.when))) return null;
  if (!step.run.includes("{files}")) return step.run;
  const picked = (files ?? []).filter((f) => !step.files || new RegExp(step.files).test(f));
  if (picked.length === 0) return null;
  return step.run.replaceAll("{files}", picked.map(quote).join(" "));
}

/** Runs one step in the shell, prints its time, and returns whether it passed. */
function run(step, command) {
  process.stdout.write(`\n▶ ${step.name}\n  ${command}\n`);
  const started = Date.now();
  const { status } = spawnSync(command, { shell: true, stdio: "inherit", env: process.env });
  const seconds = Math.round((Date.now() - started) / 1000);
  process.stdout.write(`${status === 0 ? "✔" : "✘"} ${step.name} (${seconds}s)\n`);
  return status === 0;
}

function runSteps(steps, files, { keepGoing = false, allFiles = false } = {}) {
  const failed = [];
  let ran = 0;
  for (const step of steps) {
    const command = prepare(step, files, allFiles);
    if (command === null) {
      process.stdout.write(`\n– ${step.name}: skipped (no matching ${allFiles ? "tracked" : "changed"} files)\n`);
      continue;
    }
    ran += 1;
    if (!run(step, command)) {
      failed.push(step.name);
      if (!keepGoing) break;
    }
  }
  return { failed, ran };
}

const clean = () => (git(["status", "--porcelain"]) ?? "x") === "";

function recordPass(head, file = passFile) {
  mkdirSync(join(gitCommonDir(), "harness"), { recursive: true });
  let passes = [];
  try {
    passes = readFileSync(file, "utf8").split("\n").filter(Boolean);
  } catch {}
  writeFileSync(file, [...new Set([head, ...passes])].slice(0, 50).join("\n") + "\n");
}

function gatePr() {
  const branch = currentBranch();
  const hasOrigin = git(["remote", "get-url", "origin"]) !== null;
  const fetched = hasOrigin && fetchTargets(config);
  const target = process.env.GATE_BASE || targetFor(branch, config);
  process.stdout.write(`Branch ${branch || "(detached)"} merges into ${target}.\n`);
  const targetRef = resolveTargetRef(target);
  const head = git(["rev-parse", "--verify", "--quiet", "HEAD"]);
  if (!hasOrigin) process.stdout.write(`No origin remote. Using the local ${target} baseline when available.\n`);
  else if (!fetched) process.stdout.write(`Could not fetch origin. Using ${targetRef} as available locally.\n`);
  if (!head) process.stdout.write("No commits yet. Checking the files in this checkout without recording a commit pass.\n");
  else if (!git(["rev-parse", "--verify", "--quiet", `${targetRef}^{commit}`])) {
    console.error(`No target branch ${targetRef}. Check defaultBranch in harness.config.json or fetch the intended base.\n`);
    process.exit(1);
  }

  if (head && git(["merge-base", "--is-ancestor", targetRef, "HEAD"]) === null) {
    if (!flags.has("--catch-up")) {
      console.error(
        `\nThis branch does not hold the newest ${targetRef}. Tests here would not cover what the merge makes.\n` +
          `Merge it and run the gate again:\n  git merge ${targetRef}\nor run the gate with --catch-up.\n`,
      );
      process.exit(1);
    }
    if (!clean()) {
      console.error(
        "\n--catch-up needs a clean checkout. If all changes belong to this task, commit its files and run the gate again.\n" +
        `For separate work, leave this checkout as it is and run: ${workspaceStart}\n`,
      );
      process.exit(1);
    }
    if (!branch || branch === target) {
      console.error(`\nRun --catch-up from the task branch. To start one, run: ${workspaceStart}\n`);
      process.exit(1);
    }
    if (git(["merge-base", "--is-ancestor", head, targetRef]) !== null) {
      console.error(`\nThis branch has no commits outside ${target}. Start new work with: ${workspaceStart}\n`);
      process.exit(1);
    }
    process.stdout.write(`\nMerging ${targetRef} into ${branch} (--catch-up).\n`);
    const { status } = spawnSync("git", ["merge", "--no-edit", targetRef], { stdio: "inherit" });
    if (status !== 0) {
      console.error("\nThe merge has conflicts. Resolve them, commit, and run the gate again.\n");
      process.exit(1);
    }
  }

  const checkedHead = head && git(["rev-parse", "HEAD"]);
  const cleanBeforeChecks = clean();
  const base = head ? git(["merge-base", targetRef, "HEAD"]) : null;
  const files = changedFiles(base);
  process.stdout.write(`${files.length} ${head ? `changed file(s) since ${targetRef}` : "file(s) in the checkout"}.\n`);
  if (config.gate.pr.length === 0) {
    console.error("\nharness.config.json has no gate.pr steps. Add the project's checks there.\n");
    process.exit(1);
  }
  const { failed } = runSteps(config.gate.pr, files);
  if (failed.length) {
    console.error(`\nPR gate FAILED at: ${failed[0]}\n`);
    process.exit(1);
  }
  if (!head) {
    process.stdout.write("\nPR gate PASSED before the first commit. Run it again after committing.\n");
    return;
  }
  if (!cleanBeforeChecks || !clean() || checkedHead !== git(["rev-parse", "HEAD"]) || branch !== currentBranch()) {
    process.stdout.write("\nWorking-tree checks passed. A pull request needs a clean, unchanged task commit. Run the gate again on that commit.\n");
    return;
  }
  if (!branch || branch === target) {
    process.stdout.write("\nWorking-tree checks passed. Run the gate from the task branch before opening its pull request.\n");
    return;
  }
  if (git(["diff", "--quiet", targetRef, checkedHead, "--"]) !== null) {
    process.stdout.write(`\nWorking-tree checks passed. This branch has no changes to propose against ${target}.\n`);
    return;
  }
  if (fetched) recordPass(checkedHead);
  else {
    recordPass(checkedHead, localPassFile);
    process.stdout.write("Offline results are not recorded for the pre-push hook.\n");
  }
  const next = fetched ? `Push now and open the pull request against ${target}.` : "Verify the remote target before opening a pull request.";
  process.stdout.write(`\nPR gate PASSED on ${checkedHead.slice(0, 12)}. ${next}\n`);
}

function gateRelease() {
  const steps = config.gate.release.length ? config.gate.release : config.gate.pr;
  if (steps.length === 0) {
    console.error("Release gate has no configured checks. Add gate.release or gate.pr steps to harness.config.json.");
    process.exit(1);
  }
  const files = (git(["-c", "core.quotePath=false", "ls-files"]) ?? "").split("\n").filter(Boolean);
  const { failed, ran } = runSteps(steps, files, { keepGoing: true, allFiles: true });
  if (ran === 0) {
    console.error("Release gate ran no checks. Check the file filters in harness.config.json.");
    process.exit(1);
  }
  process.stdout.write("\n──── release gate ────\n");
  if (failed.length) {
    for (const name of failed) process.stdout.write(`✘ ${name}\n`);
    process.stdout.write(`\nRelease gate FAILED: ${failed.length} of ${ran} step(s).\n`);
    process.exit(1);
  }
  process.stdout.write(`All ${ran} step(s) passed.\n`);
}

function gatePrePush() {
  let input = "";
  try {
    input = readFileSync(0, "utf8");
  } catch {}
  const pushed = input
    .split("\n")
    .map((line) => line.split(" ")[1])
    .filter((sha) => sha && !/^0+$/.test(sha));
  let passes = new Set();
  try {
    passes = new Set(readFileSync(passFile, "utf8").split("\n").filter(Boolean));
  } catch {}
  if (pushed.length && pushed.every((sha) => passes.has(sha))) {
    process.stdout.write("pre-push: the PR gate passed on this commit, so the pre-push steps are skipped.\n");
    return;
  }
  const { failed } = runSteps(config.gate.prePush, null);
  if (failed.length) {
    console.error(`\npre-push: ${failed[0]} failed. Fix it, then push. (Agents never use --no-verify.)\n`);
    process.exit(1);
  }
}

function gatePreCommit() {
  const staged = (git(["-c", "core.quotePath=false", "diff", "--cached", "--name-only", "--diff-filter=ACMR"]) ?? "")
    .split("\n")
    .filter(Boolean);
  if (staged.length === 0) return;
  const { failed } = runSteps(config.gate.preCommit, staged);
  if (failed.length) {
    console.error(`\npre-commit: ${failed[0]} failed on the staged files.\n`);
    process.exit(1);
  }
}

const modes = { pr: gatePr, release: gateRelease, "pre-push": gatePrePush, "pre-commit": gatePreCommit };
if (!modes[mode]) {
  console.error(`Unknown mode "${mode}". Use one of: ${Object.keys(modes).join(", ")}.`);
  process.exit(2);
}
modes[mode]();
