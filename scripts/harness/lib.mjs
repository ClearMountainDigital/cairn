/**
 * Shared helpers for the harness scripts: the config, git, and the target branch.
 * No dependencies: Node 18 or newer.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

export const DEFAULTS = {
  project: "this project",
  owner: "the owner",
  defaultBranch: "main",
  flow: "trunk",
  branches: {
    prefixes: ["feat/", "fix/", "hotfix/", "chore/", "docs/", "refactor/", "perf/", "test/", "build/", "ci/"],
    exemptPrefixes: ["dependabot/", "renovate/", "revert/"],
    bannedWords: ["claude", "codex"],
    maxSlugLength: 50,
  },
  gate: { pr: [], release: [], prePush: [], preCommit: [], onEdit: [] },
  rulesFiles: [],
  highRiskPaths: [],
  blockSnapshotUpdates: true,
};

/** Runs git and returns trimmed stdout, or null when it fails. */
export function git(args, { cwd = process.cwd(), allowFail = true, timeout = 60_000 } = {}) {
  try {
    return execFileSync("git", args, {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      timeout,
    }).trim();
  } catch (error) {
    if (allowFail) return null;
    throw error;
  }
}

/** The top of the checkout the command runs in. */
export function repoRoot(cwd = process.cwd()) {
  return git(["rev-parse", "--show-toplevel"], { cwd }) ?? cwd;
}

/** The main checkout of this repository (the parent of the shared .git folder). */
export function mainCheckout(cwd = process.cwd()) {
  const common = git(["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd });
  return common ? resolve(common, "..") : repoRoot(cwd);
}

/** The shared .git folder, where the harness keeps its own state. */
export function gitCommonDir(cwd = process.cwd()) {
  return git(["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd }) ?? join(repoRoot(cwd), ".git");
}

function merge(base, extra) {
  const out = { ...base };
  for (const [key, value] of Object.entries(extra ?? {})) {
    out[key] =
      value && typeof value === "object" && !Array.isArray(value) && base[key] && typeof base[key] === "object"
        ? merge(base[key], value)
        : value;
  }
  return out;
}

/** Reads harness.config.json from a checkout, filled in with the defaults. */
export function loadConfig(root = repoRoot()) {
  const file = join(root, "harness.config.json");
  if (!existsSync(file)) return merge(DEFAULTS, {});
  return merge(DEFAULTS, JSON.parse(readFileSync(file, "utf8")));
}

// release/2027-01-04, or release/2027-01-04-2 for a second release the same day.
const RELEASE_SLUG = /^(\d{4})-(\d{2})-(\d{2})(?:-([2-9]|[1-9]\d+))?$/;
export const RELEASE_PREFIX = "release/";

/** Says whether a name is release/ plus a real date, with an optional -2, -3 … suffix. */
export function isReleaseBranch(name) {
  if (!name.startsWith(RELEASE_PREFIX)) return false;
  const match = RELEASE_SLUG.exec(name.slice(RELEASE_PREFIX.length));
  if (!match) return false;
  const [, y, m, d] = match.map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}

/** The newest release branch in a list, by date then suffix, or null. */
export function newestReleaseBranch(names) {
  const key = (n) => {
    const [, y, m, d, s] = RELEASE_SLUG.exec(n.slice(RELEASE_PREFIX.length));
    return [`${y}${m}${d}`, Number(s ?? 1)];
  };
  return names.filter(isReleaseBranch).reduce((best, n) => {
    if (!best) return n;
    const [a, an] = key(best);
    const [b, bn] = key(n);
    return b > a || (b === a && bn > an) ? n : best;
  }, null);
}

/** Fetches the default branch and the release branches, dropping deleted ones. */
export function fetchTargets(config, cwd = process.cwd()) {
  const refs = [`+refs/heads/${config.defaultBranch}:refs/remotes/origin/${config.defaultBranch}`];
  if (config.flow === "release") refs.push(`+refs/heads/${RELEASE_PREFIX}*:refs/remotes/origin/${RELEASE_PREFIX}*`);
  return git(["fetch", "--quiet", "--prune", "origin", ...refs], { cwd }) !== null;
}

/** The release branches on origin, as last fetched. */
export function remoteReleaseBranches(cwd = process.cwd()) {
  const out = git(["for-each-ref", "--format=%(refname:lstrip=3)", `refs/remotes/origin/${RELEASE_PREFIX}`], { cwd });
  return out ? out.split("\n").filter(Boolean) : [];
}

/**
 * The branch a branch merges into. Trunk flow: the default branch. Release flow: the default
 * branch for itself, hotfix/ and release/ branches; else the newest release branch, else default.
 */
export function targetFor(branch, config, cwd = process.cwd()) {
  const main = config.defaultBranch;
  if (config.flow !== "release") return main;
  if (branch === main || branch.startsWith("hotfix/") || branch.startsWith(RELEASE_PREFIX)) return main;
  return newestReleaseBranch(remoteReleaseBranches(cwd)) ?? main;
}

/** The current branch name, or "" when detached. */
export function currentBranch(cwd = process.cwd()) {
  return git(["symbolic-ref", "--quiet", "--short", "HEAD"], { cwd }) ?? "";
}

/** Inspect tracked and untracked work without refreshing the index. */
export function checkoutChanges(cwd, { allowFail = true } = {}) {
  return git(["--no-optional-locks", "status", "--porcelain", "--untracked-files=normal", "--ignore-submodules=none"], { cwd, allowFail });
}

/** Use the remote target when present, and the local branch for local-only projects. */
export function resolveTargetRef(target, cwd = process.cwd()) {
  return git(["rev-parse", "--verify", "--quiet", `refs/remotes/origin/${target}^{commit}`], { cwd })
    ? `origin/${target}`
    : target;
}

export const workspaceStart = "node scripts/harness/workspace.mjs start <prefix/slug>";

/** Describe the checkout without assuming who owns its edits or commits. */
export function workspaceAdvice(cwd, config) {
  const branch = currentBranch(cwd);
  const target = targetFor(branch, config, cwd);
  const ref = resolveTargetRef(target, cwd);
  const changes = checkoutChanges(cwd);
  const head = git(["rev-parse", "--verify", "HEAD"], { cwd });
  if (!head) return "This repository has no first commit. Use the initial checkout for setup.";

  const notes = [`Current checkout: ${cwd}. Branch: ${branch || "(detached)"}. Target from local Git refs: ${target}.`];
  if (changes === null) notes.push("Git could not determine whether the checkout has uncommitted changes.");
  else if (changes) notes.push("This checkout has uncommitted changes. Continue only when they belong to the same task.");
  const protectedBranch = branch === config.defaultBranch || isReleaseBranch(branch);
  if (branch && !protectedBranch && git(["merge-base", "--is-ancestor", head, ref], { cwd }) !== null) {
    notes.push(`This branch's commits are already part of ${target}. It may be a fresh branch or a completed branch.`);
  }
  notes.push(`For a new independent task, use ${workspaceStart} and use its reported path for edits and checks.`);
  if (protectedBranch) notes.push("Start independent work on a task branch before editing.");
  return notes.join("\n");
}

// Keep whitespace and embedded newlines. A failed inventory must never look like an empty diff.
export function gitPaths(args, cwd = process.cwd()) {
  return execFileSync("git", ["--no-optional-locks", ...args], {
    cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 * 1024 * 1024, timeout: 60_000,
  }).split("\0").filter(Boolean);
}

export function checkoutFiles(cwd = process.cwd()) {
  const deleted = new Set(gitPaths(["ls-files", "-z", "--deleted"], cwd));
  return gitPaths(["ls-files", "-z", "--cached", "--others", "--exclude-standard"], cwd)
    .filter(file => !deleted.has(file));
}

/** Every file changed since base, committed or not. A rename counts as both paths. */
export function changedFiles(base, cwd = process.cwd()) {
  const tracked = base
    ? gitPaths(["diff", "-z", "--name-only", "--no-renames", base, "--"], cwd)
    : gitPaths(["ls-files", "-z", "--cached"], cwd);
  const untracked = gitPaths(["ls-files", "-z", "--others", "--exclude-standard"], cwd);
  return [...new Set([...tracked, ...untracked])];
}

/** Says whether a path is one of the rules files (an entry ending in / is a folder). */
export function isRulesFile(path, config) {
  return config.rulesFiles.some((entry) => (entry.endsWith("/") ? path.startsWith(entry) : path === entry));
}

/** Says whether a path matches a list of regular expression strings. */
export function matchesAny(path, patterns = []) {
  return patterns.some((p) => new RegExp(p).test(path));
}
