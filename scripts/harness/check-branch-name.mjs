#!/usr/bin/env node
/**
 * Branch-name check — docs/harness/branch-naming.md.
 *
 * The name under test: argv[2], else $GITHUB_HEAD_REF, else $BRANCH_NAME, else the current
 * branch. Exit 1 on any violation. A worktree folder that does not match the slug is a warning.
 */
import { basename } from "node:path";
import { currentBranch, git, isReleaseBranch, loadConfig, RELEASE_PREFIX, repoRoot } from "./lib.mjs";

const CODENAME_WORDS = new Set(
  ("admiring amazing awesome blissful brave charming clever cool eager elegant epic fancy " +
    "festive friendly gifted gracious happy heuristic hopeful jolly keen loving lucid magic mighty nifty " +
    "nostalgic optimistic quirky serene silly sleepy stoic sweet tender vibrant witty wonderful zealous")
    .split(" "),
);

const config = loadConfig();
const rules = config.branches;
const branch = process.argv[2] || process.env.GITHUB_HEAD_REF || process.env.BRANCH_NAME || currentBranch();

if (!branch) {
  console.error("check-branch-name: could not find a branch name (detached HEAD?).");
  process.exit(1);
}
if (branch === config.defaultBranch || branch === "HEAD") {
  console.log(`Branch "${branch}" is exempt.`);
  process.exit(0);
}
if (rules.exemptPrefixes.some((p) => branch.startsWith(p))) {
  console.log(`Branch "${branch}" is named by a tool and is exempt.`);
  process.exit(0);
}
if (config.flow === "release" && branch.startsWith(RELEASE_PREFIX)) {
  if (isReleaseBranch(branch)) {
    console.log(`Branch "${branch}" is a release branch.`);
    process.exit(0);
  }
  console.error(`\nBranch "${branch}": a release branch is release/YYYY-MM-DD (a real date), or release/YYYY-MM-DD-2.\n`);
  process.exit(1);
}

const errors = [];
const fail = (message, fix) => errors.push({ message, fix });

const banned = rules.bannedWords.find((w) => branch.toLowerCase().includes(w));
if (banned) fail(`the word "${banned}". A branch is named after the change, never the tool that wrote it.`, "fix/sales-order-footer-wrap");

const prefix = rules.prefixes.find((p) => branch.startsWith(p));
if (!prefix) fail("no known prefix.", `Start with one of: ${rules.prefixes.join(" ")}`);

const slug = prefix ? branch.slice(prefix.length) : branch;
if (!slug) fail("nothing after the prefix.", "Add what changed after the prefix.");
if (slug.includes("/")) fail("more than one slash.", "One prefix, then one hyphenated slug.");
if (branch !== branch.toLowerCase()) fail("capital letters.", "Use lowercase only.");
if (/[^a-z0-9/-]/i.test(branch)) fail("characters other than a-z, 0-9 and hyphens.", "Replace them with hyphens.");
if (slug.startsWith("-") || slug.endsWith("-") || slug.includes("--")) fail("a leading, trailing or doubled hyphen.", "Single hyphens between words.");
if (slug.length > rules.maxSlugLength) fail(`a slug of ${slug.length} characters (limit ${rules.maxSlugLength}).`, "Shorten it.");

const words = slug.split("-").filter(Boolean).filter((w) => !/^\d+$/.test(w) && !/^[0-9a-f]{6,}$/.test(w));
if (words.length < 2) fail("fewer than two descriptive words.", "Name the work: fix/sales-order-footer-wrap");
const codename = words.find((w) => CODENAME_WORDS.has(w));
if (codename) fail(`the generated codename word "${codename}".`, "Describe the change instead.");

const gitDir = git(["rev-parse", "--absolute-git-dir"]) ?? "";
if (gitDir.includes("/worktrees/")) {
  const dir = basename(repoRoot());
  if (prefix && dir !== slug) console.warn(`warning: worktree folder "${dir}" does not match the slug "${slug}".`);
}

if (errors.length === 0) {
  console.log(`Branch "${branch}" follows docs/harness/branch-naming.md.`);
  process.exit(0);
}
console.error(`\nBranch "${branch}" breaks docs/harness/branch-naming.md:\n`);
for (const e of errors) console.error(`  - ${e.message}\n    ${e.fix}`);
console.error(`\nRename it:\n  git branch -m ${prefix || "feat/"}<what-changed>\n`);
process.exit(1);
