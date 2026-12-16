#!/usr/bin/env node
/**
 * Session start (Claude Code and Codex). docs/harness/hooks.md.
 *
 * 1. In the release flow, moves a fresh session branch onto the release branch with
 *    `git reset --keep`. Fresh: a named branch that is not the default, release/ or hotfix/,
 *    is not on origin, holds no commit the default branch lacks, and has no edited file.
 * 2. In a linked worktree, runs worktree-setup.mjs (git hooks, .env, packages).
 * 3. Tells the agent which branch its work merges into.
 *
 * It never blocks a session. Any failure leaves the branch where it was.
 */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { currentBranch, fetchTargets, git, loadConfig, mainCheckout, repoRoot, targetFor } from "../lib.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
let payload = {};
try {
  payload = JSON.parse(readFileSync(0, "utf8") || "{}");
} catch {}
const cwd = repoRoot(payload.cwd || process.cwd());
const config = loadConfig(mainCheckout(cwd));
const main = config.defaultBranch;
const notes = [];

const fetched = fetchTargets(config, cwd);
const branch = currentBranch(cwd);
const target = targetFor(branch || "feat/x", config, cwd);
const startup = !payload.source || payload.source === "startup";

if (config.flow === "release" && startup && branch && target !== main) {
  const fresh =
    branch !== main &&
    !branch.startsWith("release/") &&
    !branch.startsWith("hotfix/") &&
    git(["rev-parse", "--verify", "--quiet", `refs/remotes/origin/${branch}`], { cwd }) === null &&
    git(["rev-list", "--count", `origin/${main}..HEAD`], { cwd }) === "0" &&
    git(["status", "--porcelain", "--untracked-files=no"], { cwd }) === "";
  const onTarget = git(["merge-base", "--is-ancestor", `origin/${target}`, "HEAD"], { cwd }) !== null;
  if (fresh && !onTarget) {
    if (git(["reset", "--keep", `origin/${target}`], { cwd }) !== null) {
      git(["branch", "--unset-upstream"], { cwd });
      notes.push(`This session's branch ${branch} now starts from ${target}, the release branch, where all work goes.`);
    } else {
      notes.push(`Could not move ${branch} onto ${target}. Run: git fetch origin && git reset --keep origin/${target}`);
    }
  }
}

const gitDir = git(["rev-parse", "--absolute-git-dir"], { cwd }) ?? "";
if (gitDir.includes("/worktrees/")) {
  const r = spawnSync(process.execPath, [join(HERE, "..", "worktree-setup.mjs")], { cwd, encoding: "utf8", timeout: 120_000 });
  const out = `${r.stdout ?? ""}${r.stderr ?? ""}`.trim();
  if (out) notes.push(`Worktree setup:\n${out}`);
}

const hotfix = config.flow === "release" ? ` For a hotfix instead: \`git reset --keep origin/${main}\`, rename the branch \`hotfix/<what-broke>\`, and open the pull request against ${main}.` : "";
notes.push(`Work on ${branch || "this branch"} merges into ${target}. Open its pull request with --base ${target}.${hotfix}`);
if (!fetched) notes.push("Could not fetch origin, so the target is as last fetched.");
notes.push("Before a pull request: node scripts/harness/gate.mjs pr --catch-up. Rules: AGENTS.md.");

process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: notes.join("\n\n") } }));
