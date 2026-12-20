#!/usr/bin/env node
/**
 * Says whether a code review of an earlier commit still covers the head commit
 * (docs/harness/releases.md, "Who merges"). Run the TARGET branch's copy, never the pull
 * request's own:
 *
 *   dir="$(mktemp -d)" && git show origin/<target>:scripts/harness/review-still-valid.mjs > "$dir/r.mjs" \
 *     && node "$dir/r.mjs" <reviewed commit> <head commit> <target>; rm -rf "$dir"
 *
 * It prints "review still valid" and exits 0 only when every commit after the reviewed one
 * merges the target in, and no file the pull request changes differs from the reviewed commit.
 * Anything else needs a new review.
 */
import { execFileSync } from "node:child_process";

const run = (args) => execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const [reviewed, head, target] = process.argv.slice(2);
if (!reviewed || !head || !target) {
  console.error("Usage: review-still-valid.mjs <reviewed commit> <head commit> <target branch>");
  process.exit(2);
}
const no = (why) => {
  console.log(`review does not carry over: ${why}`);
  process.exit(1);
};
try {
  const targetRef = `origin/${target}`;
  run(["merge-base", "--is-ancestor", reviewed, head]);
  const commits = run(["rev-list", "--first-parent", `${reviewed}..${head}`]).split("\n").filter(Boolean);
  for (const c of commits) {
    const parents = run(["rev-list", "--parents", "-n", "1", c]).split(" ").slice(1);
    if (parents.length < 2) no(`${c.slice(0, 10)} is not a merge.`);
    const brought = parents.slice(1).every((p) => {
      try {
        run(["merge-base", "--is-ancestor", p, targetRef]);
        return true;
      } catch {
        return false;
      }
    });
    if (!brought) no(`${c.slice(0, 10)} merges something other than ${targetRef}.`);
  }
  // A conflict resolution can silently discard a reviewed file. Compare both sets of
  // paths, including both sides of renames. NUL separation preserves unusual names.
  const changed = (a, b) => execFileSync("git", ["diff", "--name-only", "-z", "--no-renames", a, b, "--"],
    { encoding: "utf8" }).split("\0").filter(Boolean);
  const paths = new Set();
  for (const commit of [reviewed, head]) {
    const base = run(["merge-base", targetRef, commit]);
    for (const file of changed(base, commit)) paths.add(file);
  }
  const moved = changed(reviewed, head).filter(file => paths.has(file));
  if (moved.length) no(`these pull request files changed since the review: ${moved.join(", ")}.`);
} catch (error) {
  no(error.message.split("\n")[0]);
}
console.log("review still valid");
