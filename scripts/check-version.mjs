import { execFileSync } from "node:child_process";
import { assertVersionBump, distributionPaths } from "../lib/distribution.mjs";

const git = (...args) => execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

try {
  const [base] = process.argv.slice(2);
  if (!base) throw new Error("Usage: node scripts/check-version.mjs <base-commit>");
  const commit = git("rev-parse", "--verify", "--end-of-options", `${base}^{commit}`);
  const changed = git("diff", "--name-only", commit, "HEAD", "--", ...distributionPaths);
  if (changed) {
    const previous = JSON.parse(git("show", `${commit}:package.json`)).version;
    const current = JSON.parse(git("show", "HEAD:package.json")).version;
    assertVersionBump(previous, current);
    process.stdout.write(`Cairn version advanced from ${previous} to ${current}.\n`);
  } else {
    process.stdout.write("Cairn distribution files are unchanged.\n");
  }
} catch (error) {
  console.error(error.stderr?.trim() || error.message);
  process.exitCode = 1;
}
