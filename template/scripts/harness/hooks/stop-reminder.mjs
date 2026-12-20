#!/usr/bin/env node
/**
 * Stop (Claude Code and Codex). Reminds the agent of the acceptance list, so no session ends
 * thinking it is done before the checks ran. It never blocks.
 *
 * Codex: prints the list on stderr after every turn.
 *
 * Claude Code (--claude): Claude Code does not show a hook's stderr to the agent when the hook
 * exits 0, so the list goes back as JSON additionalContext instead. Claude reads it and takes one
 * more turn, so the list is sent only when the checkout holds work the PR gate has not passed:
 * uncommitted changes, or commits ahead of the target without a gate pass on HEAD. A pass the
 * gate ran without the remote (gate-pass-local) counts too. The PR gate does not run on the
 * default branch or a release branch, so there it counts commits not yet pushed to origin
 * instead. It is never sent twice in a row (stop_hook_active). It tells Claude to take no action
 * while it waits for the user's answer.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  currentBranch,
  git,
  gitCommonDir,
  isReleaseBranch,
  loadConfig,
  mainCheckout,
  repoRoot,
  resolveTargetRef,
  targetFor,
} from "../lib.mjs";

const LIST = `ACCEPTANCE — docs/harness/releases.md

  If the task calls for a pull request, report its GitHub URL when it opens.
  If the work is still local, say so and give the specific blocker.

  node scripts/harness/gate.mjs pr --catch-up   (before every pull request)

  [ ] TEST-CHANGE: block for every changed or deleted test
  [ ] end-goal test proved red (node scripts/harness/prove-red.mjs)

Never: bulk snapshot update · delete a test without its replacement ·
add an accessibility exclusion · skip a hook · tick an owner's box`;

/** The commits the PR gate passed on, with and without the remote. */
function gatePasses(cwd) {
  const dir = join(gitCommonDir(cwd), "harness");
  return ["gate-pass", "gate-pass-local"].flatMap((name) => {
    try {
      return readFileSync(join(dir, name), "utf8").split("\n").filter(Boolean);
    } catch {
      return [];
    }
  });
}

/** True when this checkout holds work the PR gate has not passed. */
function unfinishedWork(cwd) {
  if (git(["rev-parse", "--is-inside-work-tree"], { cwd }) !== "true") return false;
  if (git(["status", "--porcelain"], { cwd })) return true;
  const head = git(["rev-parse", "HEAD"], { cwd });
  if (!head) return false;
  const config = loadConfig(mainCheckout(cwd));
  const branch = currentBranch(cwd);
  // The PR gate does not run on these, so no pass can clear them. Commits not yet on origin are
  // work that belongs on a task branch, or a release step not finished.
  if (branch === config.defaultBranch || isReleaseBranch(branch)) {
    const upstream = `refs/remotes/origin/${branch}`;
    if (!git(["rev-parse", "--verify", "--quiet", upstream], { cwd })) return false;
    return Number(git(["rev-list", "--count", `${upstream}..HEAD`], { cwd }) ?? 0) > 0;
  }
  const ref = resolveTargetRef(targetFor(branch, config, cwd), cwd);
  if (Number(git(["rev-list", "--count", `${ref}..HEAD`], { cwd }) ?? 0) === 0) return false;
  return !gatePasses(cwd).includes(head);
}

let payload = {};
try {
  payload = JSON.parse(readFileSync(0, "utf8") || "{}");
} catch {}

if (!process.argv.includes("--claude")) {
  const rule = "─".repeat(60);
  process.stderr.write(`${rule}\n${LIST}\n${rule}\n`);
  process.exit(0);
}

if (payload.stop_hook_active) process.exit(0);
const cwd = repoRoot(payload.cwd || process.cwd());
if (!unfinishedWork(cwd)) process.exit(0);
process.stdout.write(JSON.stringify({
  hookSpecificOutput: {
    hookEventName: "Stop",
    additionalContext:
      "This checkout has work the PR gate has not passed on this commit. If you are waiting for the " +
      `user's answer or approval, end your turn and take no action.\n\n${LIST}`,
  },
}));
process.exit(0);
