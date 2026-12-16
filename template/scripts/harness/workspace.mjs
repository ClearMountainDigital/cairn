#!/usr/bin/env node
/** Inspect a checkout before edits, or explicitly start a new task from its target. */
import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  currentBranch, fetchTargets, git, gitCommonDir, isReleaseBranch, loadConfig,
  mainCheckout, repoRoot, resolveTargetRef, targetFor, workspaceAdvice,
} from "./lib.mjs";

function gitWrite(cwd, args) {
  const result = spawnSync("git", args, { cwd, encoding: "utf8", timeout: 60_000 });
  if (result.status !== 0) throw new Error(result.stderr?.trim() || result.error?.message || "Git could not start the workspace.");
}

function validateBranch(cwd, config, branch) {
  if (!config.branches.prefixes.some((prefix) => branch.startsWith(prefix)) ||
      branch === config.defaultBranch || isReleaseBranch(branch)) {
    throw new Error("Choose a new task branch, such as docs/readme-refresh.");
  }
  const checker = fileURLToPath(new URL("./check-branch-name.mjs", import.meta.url));
  const check = spawnSync(process.execPath, [checker, branch], { cwd: mainCheckout(cwd), encoding: "utf8" });
  if (check.status !== 0) throw new Error(check.stderr?.trim() || "The branch-name check did not run.");
  if (git(["show-ref", "--verify", "--quiet", `refs/heads/${branch}`], { cwd }) !== null) {
    throw new Error(`Branch ${branch} already exists locally. Continue it in its worktree or choose a new name.`);
  }
}

function checkRemoteName(cwd, branch) {
  const check = spawnSync("git", ["ls-remote", "--heads", "--exit-code", "origin", `refs/heads/${branch}`], {
    cwd, encoding: "utf8", timeout: 60_000,
  });
  if (check.status === 0) throw new Error(`Branch ${branch} already exists on origin. Choose a new name.`);
  if (check.status !== 2) throw new Error("Could not check whether the branch name is available on origin.");
}

function canReuseWorktree(cwd, base) {
  const gitDir = git(["rev-parse", "--absolute-git-dir"], { cwd });
  const branch = currentBranch(cwd);
  if (!gitDir || gitDir === gitCommonDir(cwd) || (branch && !branch.startsWith("worktree-"))) return false;
  if (["MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD", "rebase-merge", "rebase-apply", "sequencer", "BISECT_START"]
    .some((name) => existsSync(join(gitDir, name)))) return false;
  return git(["--no-optional-locks", "status", "--porcelain", "--untracked-files=normal", "--ignore-submodules=none"], { cwd }) === "" &&
    git(["merge-base", "--is-ancestor", "HEAD", base], { cwd }) !== null;
}

function start(cwd, config, branch, hasOrigin) {
  validateBranch(cwd, config, branch);
  const target = targetFor(branch, config, cwd);
  const targetRef = resolveTargetRef(target, cwd);
  if (hasOrigin) checkRemoteName(cwd, branch);
  const qualifiedRef = targetRef === target ? `refs/heads/${target}` : `refs/remotes/${targetRef}`;
  const base = git(["rev-parse", "--verify", `${qualifiedRef}^{commit}`], { cwd });
  if (!base || (hasOrigin && targetRef === target)) throw new Error(`No usable ${targetRef} target. Check the repository's default branch and release settings.`);

  const reusedWorktree = canReuseWorktree(cwd, base);
  let path = cwd;
  if (reusedWorktree) {
    gitWrite(cwd, ["switch", "--quiet", "--no-track", "--no-overwrite-ignore", "-c", branch, base]);
  } else {
    const main = mainCheckout(cwd);
    const ignored = git(["check-ignore", "-q", "--", ".worktrees/"], { cwd: main }) !== null;
    const parent = ignored ? join(main, ".worktrees") : join(dirname(main), `${basename(main)}-worktrees`);
    const slug = branch.slice(branch.indexOf("/") + 1);
    path = join(parent, slug);
    mkdirSync(parent, { recursive: true });
    if (!lstatSync(parent).isDirectory() || existsSync(path)) {
      throw new Error(`Choose a different workspace name. The path is occupied: ${path}`);
    }
    gitWrite(cwd, ["worktree", "add", "--quiet", "--no-track", "-b", branch, path, base]);
  }
  if (git(["rev-parse", "--verify", "HEAD"], { cwd: path }) !== base || currentBranch(path) !== branch ||
      git(["--no-optional-locks", "status", "--porcelain", "--untracked-files=normal", "--ignore-submodules=none"], { cwd: path }) !== "") {
    throw new Error(`The task branch was created at ${path}, but the checkout changed during setup. Inspect it before editing.`);
  }
  return { path, branch, target, base, reusedWorktree };
}

try {
  const args = process.argv.slice(2);
  if (!(args.length === 1 && args[0] === "status") && !(args.length === 2 && args[0] === "start")) {
    throw new Error("Usage: node scripts/harness/workspace.mjs status | start <prefix/slug>");
  }
  if (git(["rev-parse", "--is-inside-work-tree"]) !== "true") throw new Error("Run this command in a Git checkout.");
  const cwd = repoRoot();
  const config = loadConfig(mainCheckout(cwd));
  const hasOrigin = git(["remote", "get-url", "origin"], { cwd }) !== null;
  if (args[0] === "status") {
    console.log(workspaceAdvice(cwd, config));
  } else {
    if (hasOrigin && !fetchTargets(config, cwd)) {
      throw new Error("Could not refresh origin. Restore access before starting from the remote target.");
    }
    console.log(JSON.stringify(start(cwd, config, args[1], hasOrigin)));
    console.error("Run all task edits and checks from the reported path. Use your agent's worktree setup or run worktree-setup.mjs there if needed.");
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
