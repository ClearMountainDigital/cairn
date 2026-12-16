import { assertVersionBump } from "../lib/distribution.mjs";
import { git } from "../template/scripts/harness/lib.mjs";
import { publishGitHubRelease, publishTag } from "../template/scripts/harness/tag-release.mjs";

try {
  const [base] = process.argv.slice(2);
  if (!base) throw new Error("Usage: node scripts/tag-version.mjs <base-commit>");
  const commit = git(["rev-parse", "--verify", "HEAD"], { allowFail: false });
  const before = git(["rev-parse", "--verify", "--end-of-options", `${base}^{commit}`], { allowFail: false });
  const previous = JSON.parse(git(["show", `${before}:package.json`], { allowFail: false })).version;
  const current = JSON.parse(git(["show", `${commit}:package.json`], { allowFail: false })).version;
  if (current === previous) {
    process.stdout.write(`Cairn version is unchanged at ${current}.\n`);
  } else {
    assertVersionBump(previous, current);
    const tag = `v${current}`;
    publishTag(tag, commit);
    publishGitHubRelease(process.env.GITHUB_REPOSITORY, tag, commit, `Cairn ${current}`);
  }
} catch (error) {
  console.error(error.stderr?.trim() || error.message);
  process.exitCode = 1;
}
