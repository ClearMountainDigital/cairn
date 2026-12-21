#!/usr/bin/env node
/**
 * The gates — docs/harness/releases.md "Two gates". The steps come from harness.config.json.
 *
 *   gate.mjs pr [--catch-up]   before every pull request: what this branch changed since it left
 *                              its target. Stops at the first failure. --catch-up merges the
 *                              newest target first instead of stopping when the branch is behind.
 *   gate.mjs release           every check, on the release candidate. Runs every step, then
 *                              lists the failures.
 *   gate.mjs pre-push          the pre-push hook: each prePush step is skipped only if it
 *                              passed for all the commits being pushed (read from stdin).
 *   gate.mjs pre-commit        the pre-commit hook: the preCommit steps on the staged files.
 *
 * Use --preview with pr or release to inspect the local plan without running checks.
 * See docs/harness/checks.md for step options and evidence requirements.
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { inspectProject, planChecks, validatePostMergeSteps } from "./check-plan.mjs";
import { runCheck } from "./run-check.mjs";
import {
  changedFiles,
  checkoutFiles,
  currentBranch,
  fetchTargets,
  git,
  gitCommonDir,
  gitPaths,
  loadConfig,
  repoRoot,
  resolveTargetRef,
  targetFor,
  workspaceStart,
} from "./lib.mjs";

const args = process.argv.slice(2);
const mode = args[0] === "--preview" ? "pr" : args.shift() ?? "pr";
const flags = new Set(args);
const preview = flags.has("--preview");
if (args.some(flag => !(flag === "--catch-up" && mode === "pr") &&
    !(flag === "--preview" && ["pr", "release"].includes(mode)))) {
  console.error("Use pr [--preview] [--catch-up], release [--preview], pre-commit or pre-push.");
  process.exit(2);
}
const root = repoRoot();
process.chdir(root);
const state = join(gitCommonDir(), "harness");
const passFile = join(state, "gate-pass");
const evidenceDir = join(state, "gate-evidence");
const evidenceFile = (head) => join(evidenceDir, `${head}.json`);
// Passes checked against a target that was not fetched. The Stop reminder reads them; the
// pre-push hook does not, so a push still runs its own checks.
const localPassFile = join(state, "gate-pass-local");

async function runSteps(steps, files, { base, keepGoing = false, allFiles = false } = {}) {
  const hook = mode.startsWith("pre-");
  if (!hook && "postMerge" in config.gate) validatePostMergeSteps(config.gate.postMerge);
  let inventory = files;
  if (mode === "pr") inventory = checkoutFiles();
  if (mode === "pre-commit" && steps.some(step => step.component)) inventory = trackedFiles();
  const project = inspectProject(config, inventory, base && gitPaths(["ls-tree", "-rz", "--name-only", base]));
  const tracked = mode === "pr" && steps.some(step => step.component && step.run.includes("{files}"))
    ? trackedFiles() : [];
  const { plan, broad } = planChecks(steps, files, project, { allFiles, tracked });
  if (!hook) {
    for (const note of project.notes) console.log(note);
    if (broad) console.log(`Considering all components — ${broad}. Project filters still apply.`);
  }
  for (const { step, command, reason } of plan) {
    console.log(`${command ? "RUN" : "INAPPLICABLE"} ${step.name} — ${reason}`);
    if (command && preview) console.log(`  ${command}`);
  }
  const selected = plan.filter(entry => entry.command);
  const commands = selected.map(entry => entry.command);
  const failed = [];
  const counts = { passed: 0, failed: 0, unverified: 0, inapplicable: plan.length - selected.length };
  if (!preview) {
    for (const { step, command } of selected) {
      if (failed.length && !keepGoing) {
        counts.unverified++;
        console.log(`unverified ${step.name} — stopped after ${failed[0]}.`);
        continue;
      }
      console.log(`\n▶ ${step.name}\n  ${command}`);
      const started = Date.now();
      const { status, reason } = await runCheck(step, command);
      counts[status]++;
      if (status !== "passed") failed.push(step.name);
      const seconds = Math.round((Date.now() - started) / 1000);
      console.log(`${status === "passed" ? "✔" : "✘"} ${status} ${step.name} (${seconds}s) — ${reason}`);
    }
    console.log(Object.entries(counts).map(([status, count]) => `${count} ${status}`).join(", "));
  }
  return { failed, ran: selected.length, commands };
}

const clean = () => (git(["status", "--porcelain"]) ?? "x") === "";

// The Stop hook reads the compact lists. Merge and pre-push also need the target and
// commands from the last successful run, and must never reuse a superseded pass.
function readPasses(file) {
  try {
    return readFileSync(file, "utf8").split("\n").filter(Boolean);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    return [];
  }
}

function invalidatePass(head) {
  if (!head) return;
  rmSync(evidenceFile(head), { force: true });
  for (const file of [passFile, localPassFile]) {
    const passes = readPasses(file);
    if (passes.includes(head)) writeFileSync(file, passes.filter((sha) => sha !== head).join("\n") + "\n");
  }
}

function recordPass(head, evidence) {
  const file = evidence ? passFile : localPassFile;
  mkdirSync(state, { recursive: true });
  const passes = [...new Set([head, ...readPasses(file)])];
  if (evidence) {
    mkdirSync(evidenceDir, { recursive: true });
    for (const expired of passes.slice(50)) {
      if (/^[a-f0-9]{40,64}$/.test(expired)) rmSync(evidenceFile(expired), { force: true });
    }
    writeFileSync(evidenceFile(head), JSON.stringify(evidence) + "\n");
  }
  writeFileSync(file, passes.slice(0, 50).join("\n") + "\n");
}

const head = git(["rev-parse", "--verify", "--quiet", "HEAD"]);
if (preview) console.log("Preview only. Using local Git refs. No checks will run or passes change.");
if (mode === "pr" && !preview) invalidatePass(head);
const config = loadConfig(root);

async function gatePr() {
  const branch = currentBranch();
  const hasOrigin = git(["remote", "get-url", "origin"]) !== null;
  const fetched = !preview && hasOrigin && fetchTargets(config);
  const target = process.env.GATE_BASE || targetFor(branch, config);
  process.stdout.write(`Branch ${branch || "(detached)"} merges into ${target}.\n`);
  const targetRef = resolveTargetRef(target);
  if (!hasOrigin) process.stdout.write(`No origin remote. Using the local ${target} baseline when available.\n`);
  else if (!preview && !fetched) process.stdout.write(`Could not fetch origin. Using ${targetRef} as available locally.\n`);
  if (!head) process.stdout.write("No commits yet. Checking the files in this checkout without recording a commit pass.\n");
  else if (!git(["rev-parse", "--verify", "--quiet", `${targetRef}^{commit}`])) {
    console.error(`No target branch ${targetRef}. Check defaultBranch in harness.config.json or fetch the intended base.\n`);
    process.exit(1);
  }

  if (head && git(["merge-base", "--is-ancestor", targetRef, "HEAD"]) === null) {
    if (preview || !flags.has("--catch-up")) {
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
    // The incoming commit may change both the checks and the gate itself. Restart once
    // without --catch-up so another target update stops rather than merging in a loop.
    const rerun = spawnSync(process.execPath, [process.argv[1], "pr"], { stdio: "inherit" });
    process.exit(rerun.status ?? 1);
  }

  const cleanBeforeChecks = !preview && clean();
  const base = head ? git(["merge-base", targetRef, "HEAD"], { allowFail: false }) : null;
  const files = changedFiles(base);
  process.stdout.write(`${files.length} ${head ? `changed file(s) since ${targetRef}` : "file(s) in the checkout"}.\n`);
  const { failed, ran, commands } = await runSteps(config.gate.pr, files, { base });
  if (config.gate.pr.length === 0) {
    console.error("\nharness.config.json has no gate.pr steps. Add the project's checks there.\n");
    process.exit(1);
  }
  if (ran === 0) {
    console.error(`PR gate ${preview ? "would run" : "ran"} no checks. Review the file filters in harness.config.json. For documentation-only changes, configure a documentation check.`);
    process.exit(1);
  }
  if (preview) return;
  if (failed.length) {
    console.error(`\nPR gate FAILED at: ${failed[0]}\n`);
    process.exit(1);
  }
  if (!head) {
    process.stdout.write("\nPR gate PASSED before the first commit. Run it again after committing.\n");
    return;
  }
  if (!cleanBeforeChecks || !clean() || head !== git(["rev-parse", "HEAD"]) || branch !== currentBranch()) {
    process.stdout.write("\nWorking-tree checks passed. A pull request needs a clean, unchanged task commit. Run the gate again on that commit.\n");
    return;
  }
  if (!branch || branch === target) {
    process.stdout.write("\nWorking-tree checks passed. Run the gate from the task branch before opening its pull request.\n");
    return;
  }
  if (git(["diff", "--quiet", targetRef, head, "--"]) !== null) {
    process.stdout.write(`\nWorking-tree checks passed. This branch has no changes to propose against ${target}.\n`);
    return;
  }
  if (fetched) {
    if (!base || base !== git(["rev-parse", "--verify", `refs/remotes/origin/${target}^{commit}`])) {
      console.error("The target changed or could not be verified. Fetch the target and rerun the PR gate.");
      process.exit(1);
    }
    recordPass(head, { head, target, base, commands });
  } else {
    recordPass(head);
    process.stdout.write("Offline results are not recorded for the pre-push hook.\n");
  }
  const next = fetched ? `Push now and open the pull request against ${target}.` : "Verify the remote target before opening a pull request.";
  process.stdout.write(`\nPR gate PASSED on ${head.slice(0, 12)}. ${next}\n`);
}

function trackedFiles() {
  return gitPaths(["ls-files", "-z"]);
}

async function gateRelease() {
  const steps = config.gate.release.length ? config.gate.release : config.gate.pr;
  if (steps.length === 0) {
    console.error("Release gate has no configured checks. Add gate.release or gate.pr steps to harness.config.json.");
    process.exit(1);
  }
  const files = trackedFiles();
  const { failed, ran } = await runSteps(steps, files, { keepGoing: true, allFiles: true });
  if (ran === 0) {
    console.error(`Release gate ${preview ? "would run" : "ran"} no checks. Check the file filters in harness.config.json.`);
    process.exit(1);
  }
  if (preview) return;
  process.stdout.write("\n──── release gate ────\n");
  if (failed.length) {
    for (const name of failed) process.stdout.write(`✘ ${name}\n`);
    process.stdout.write(`\nRelease gate FAILED: ${failed.length} of ${ran} step(s).\n`);
    process.exit(1);
  }
  process.stdout.write(`All ${ran} step(s) passed.\n`);
}

async function gatePrePush() {
  let input = "";
  try {
    input = readFileSync(0, "utf8");
  } catch {}
  const pushed = input
    .split("\n")
    .map((line) => line.split(" ")[1])
    .filter((sha) => sha && !/^0+$/.test(sha));
  const receipts = pushed.map((sha) => {
    if (!/^[a-f0-9]{40,64}$/.test(sha)) return [];
    try {
      const evidence = JSON.parse(readFileSync(evidenceFile(sha), "utf8"));
      return evidence.head === sha && Array.isArray(evidence.commands) ? evidence.commands : [];
    } catch {
      return [];
    }
  });
  // A raw command receipt cannot prove component scope or a stricter test requirement.
  const remaining = config.gate.prePush.filter((step) =>
    step.component || step.capability || step.requireTests || !receipts.length ||
    config.gate.pr.some(pr => pr.run === step.run && (pr.component || pr.capability)) ||
    !receipts.every((commands) => commands.includes(step.run))
  );
  if (remaining.length < config.gate.prePush.length) {
    process.stdout.write("pre-push: matching PR gate steps are skipped.\n");
  }
  // Push input may cover several refs. File-scoped checks use the tracked checkout, like release checks.
  if (!remaining.length) return;
  const { failed } = await runSteps(remaining, trackedFiles(), { allFiles: true });
  if (failed.length) {
    console.error(`\npre-push: ${failed[0]} failed. Fix it, then push. (Agents never use --no-verify.)\n`);
    process.exit(1);
  }
}

async function gatePreCommit() {
  if (!config.gate.preCommit.length) return;
  const staged = gitPaths(["diff", "-z", "--cached", "--name-only", "--diff-filter=ACMR"]);
  if (staged.length === 0) return;
  const { failed } = await runSteps(config.gate.preCommit, staged);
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
try {
  await modes[mode]();
} catch (error) {
  console.error(`Could not check ${mode} — ${error.message}`);
  process.exitCode = 1;
}
