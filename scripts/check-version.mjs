import { execFileSync } from "node:child_process";
import { distributionPaths } from "../lib/distribution.mjs";

const git = (...args) => execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

function parts(version) {
  if (typeof version !== "string" || !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version)) {
    throw new Error(`Expected a stable Cairn version in package.json, found ${version}.`);
  }
  return version.split(".").map(BigInt);
}

try {
  const [base] = process.argv.slice(2);
  if (!base) throw new Error("Usage: node scripts/check-version.mjs <base-commit>");
  const commit = git("rev-parse", "--verify", "--end-of-options", `${base}^{commit}`);
  const changed = git("diff", "--name-only", commit, "HEAD", "--", ...distributionPaths);
  if (changed) {
    const previous = JSON.parse(git("show", `${commit}:package.json`)).version;
    const current = JSON.parse(git("show", "HEAD:package.json")).version;
    const oldParts = parts(previous);
    const newParts = parts(current);
    const firstChange = newParts.findIndex((part, index) => part !== oldParts[index]);
    if (firstChange < 0 || newParts[firstChange] < oldParts[firstChange]) {
      throw new Error(`Cairn distribution files changed. Increase the version in package.json above ${previous}.`);
    }
    process.stdout.write(`Cairn version advanced from ${previous} to ${current}.\n`);
  } else {
    process.stdout.write("Cairn distribution files are unchanged.\n");
  }
} catch (error) {
  console.error(error.stderr?.trim() || error.message);
  process.exitCode = 1;
}
