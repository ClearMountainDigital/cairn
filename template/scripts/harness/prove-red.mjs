#!/usr/bin/env node
/**
 * Proves a test red on the old code (docs/harness/testing.md, "End-goal tests").
 *
 *   node scripts/harness/prove-red.mjs <test file> [more files] -- <command that runs them>
 *
 * It makes a throwaway worktree at the merge base of this branch and its target, copies the
 * named test files (and any helpers you name) from this checkout into it, links node_modules,
 * and runs the command there. RED (exit 0) when the command fails on the old code. NOT RED
 * (exit 1) when it passes: then the test does not prove the change. Read which step failed:
 * a failure in set-up proves nothing.
 *
 * Set PROVE_RED_BASE=<ref> to test against another commit.
 */
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { currentBranch, git, loadConfig, repoRoot, targetFor } from "./lib.mjs";

const argv = process.argv.slice(2);
const sep = argv.indexOf("--");
if (sep < 1 || sep === argv.length - 1) {
  console.error("Usage: prove-red.mjs <test file> [more] -- <command>");
  process.exit(2);
}
const files = argv.slice(0, sep);
const command = argv.slice(sep + 1).join(" ");
const root = repoRoot();
process.chdir(root);
const config = loadConfig(root);
const target = targetFor(currentBranch(), config);
const ref = git(["rev-parse", "--verify", "--quiet", `origin/${target}`]) ? `origin/${target}` : target;
const base = process.env.PROVE_RED_BASE || git(["merge-base", ref, "HEAD"]);
if (!base) {
  console.error(`Could not find the merge base with ${ref}.`);
  process.exit(2);
}

const dir = join(mkdtempSync(join(tmpdir(), "prove-red-")), "old");
git(["worktree", "add", "--detach", dir, base], { allowFail: false });
let status;
try {
  for (const f of files) {
    if (!existsSync(join(root, f))) throw new Error(`${f} is not in this checkout.`);
    mkdirSync(dirname(join(dir, f)), { recursive: true });
    cpSync(join(root, f), join(dir, f), { recursive: true });
  }
  if (existsSync(join(root, "node_modules")) && !existsSync(join(dir, "node_modules"))) symlinkSync(join(root, "node_modules"), join(dir, "node_modules"));
  for (const env of config.envFiles ?? [".env"]) if (existsSync(join(root, env))) cpSync(join(root, env), join(dir, env));
  console.log(`Running on the old code (${base.slice(0, 10)}, the merge base with ${ref}):\n  ${command}\n`);
  status = spawnSync(command, { cwd: dir, shell: true, stdio: "inherit" }).status;
} finally {
  git(["worktree", "remove", "--force", dir]);
  rmSync(dirname(dir), { recursive: true, force: true });
}
if (status === 0) {
  console.log("\nNOT RED: the tests pass on the old code, so they do not prove this change.");
  process.exit(1);
}
console.log("\nRED: the tests fail on the old code. Check that the failure is in a goal step, then run them on the change.");
