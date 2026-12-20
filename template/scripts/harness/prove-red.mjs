#!/usr/bin/env node
/**
 * Proves a test red on the old code (docs/harness/testing.md, "End-goal tests").
 *
 *   node scripts/harness/prove-red.mjs [--expect-failure <text>] <test file> [more files] -- <program> [args...]
 *
 * It makes a throwaway worktree at the merge base of this branch and its target, copies the
 * named test files (and any helpers you name) from this checkout into it, links node_modules,
 * and runs the command there. RED (exit 0) needs a failing assertion or specified failure
 * message. NOT RED (exit 1) means the command passed. Exit 2 means inconclusive.
 *
 * Set PROVE_RED_BASE=<ref> to test against another commit.
 */
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { currentBranch, git, loadConfig, repoRoot, targetFor } from "./lib.mjs";

const argv = process.argv.slice(2);
const inconclusive = (message) => {
  console.error(`INCONCLUSIVE: ${message}`);
  process.exit(2);
};
const expected = argv[0] === "--expect-failure" ? argv.splice(0, 2)[1] : null;
if (expected !== null && !expected?.trim()) inconclusive("--expect-failure needs the expected assertion message.");
const sep = argv.indexOf("--");
if (sep < 1 || sep === argv.length - 1) {
  console.error("Usage: prove-red.mjs [--expect-failure <text>] <test file> [more] -- <program> [args...]");
  process.exit(2);
}
const files = argv.slice(0, sep);
const [program, ...args] = argv.slice(sep + 1);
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
let result;
try {
  git(["worktree", "add", "--detach", dir, base], { allowFail: false });
  for (const f of files) {
    if (!existsSync(join(root, f))) throw new Error(`${f} is not in this checkout.`);
    mkdirSync(dirname(join(dir, f)), { recursive: true });
    cpSync(join(root, f), join(dir, f), { recursive: true });
  }
  if (existsSync(join(root, "node_modules")) && !existsSync(join(dir, "node_modules"))) symlinkSync(join(root, "node_modules"), join(dir, "node_modules"));
  for (const env of config.envFiles ?? [".env"]) if (existsSync(join(root, env))) cpSync(join(root, env), join(dir, env));
  console.log(`Running on the old code (${base.slice(0, 10)}, the merge base with ${ref}):\n  ${[program, ...args].join(" ")}\n`);
  result = spawnSync(program, args, { cwd: dir, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
} catch (error) {
  result = { error };
} finally {
  git(["worktree", "remove", "--force", dir]);
  rmSync(dirname(dir), { recursive: true, force: true });
}
if (result.stdout) process.stdout.write(result.stdout);
if (result.stderr) process.stderr.write(result.stderr);
if (result.error) inconclusive(result.error.message);
if (result.signal) inconclusive(`The test runner stopped with ${result.signal}.`);
if (result.status === 0) {
  console.log("\nNOT RED: the tests pass on the old code, so they do not prove this change.");
  process.exit(1);
}
const output = [result.stdout, result.stderr].join("\n");
// Node TAP identifies hook failures explicitly. The spec reporter prints the
// TestHook stack instead. In either case the goal assertion remains unproved.
if (/failureType:\s*['"]?hookFailed\b|\bTestHook\.run(?:InAsyncScope)?\b/.test(output)) {
  inconclusive("A test hook failed. Fix setup or teardown and repeat the test.");
}
const matched = expected
  ? output.includes(expected)
  : /AssertionError \[ERR_ASSERTION\]|\bcode:\s*['"]ERR_ASSERTION['"]/.test(output);
// Runners differ in how they signal failed tests (for example Cargo uses 101).
// Reserve command-launch failures even when a wrapper prints our expected text.
if (!matched || [126, 127].includes(result.status) || (!expected && result.status !== 1)) {
  inconclusive("No matching assertion failure. Inspect the runner output. For other runners use --expect-failure with the expected assertion text.");
}
console.log("\nRED: the failure matched on the old code. Confirm it is in the goal step and run the tests on the change.");
