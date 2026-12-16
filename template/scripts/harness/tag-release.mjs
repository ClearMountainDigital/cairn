import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { git, isReleaseBranch, loadConfig } from "./lib.mjs";

function remoteCommit(tag) {
  const ref = `refs/tags/${tag}`;
  const resolved = `${ref}^{}`;
  const refs = new Map(
    git(["ls-remote", "--tags", "origin", ref, resolved], { allowFail: false })
      .split("\n").filter(Boolean).map((line) => {
        const [object, name] = line.split("\t");
        return [name, object];
      }),
  );
  return refs.get(resolved) ?? refs.get(ref);
}

export function publishTag(tag, commit) {
  const ref = `refs/tags/${tag}`;
  const existing = remoteCommit(tag);
  if (existing) {
    if (existing !== commit) throw new Error(`${tag} already points to ${existing}, expected ${commit}.`);
    process.stdout.write(`${tag} already points to ${commit}.\n`);
    return;
  }
  const local = git(["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]);
  if (local && local !== commit) throw new Error(`Local tag ${tag} already points to ${local}, expected ${commit}.`);
  if (!local) {
    git(["-c", "user.name=Cairn release", "-c", "user.email=41898282+github-actions[bot]@users.noreply.github.com",
      "tag", "-a", "-m", tag, "--", tag, commit], { allowFail: false });
  }
  try {
    git(["push", "origin", ref], { allowFail: false });
  } catch (error) {
    if (remoteCommit(tag) !== commit) throw error;
  }
  process.stdout.write(`Published ${tag} at ${commit}.\n`);
}

function tagRelease() {
  const config = loadConfig();
  const event = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, "utf8"));
  const pr = event.pull_request;
  const repository = event.repository.full_name;
  if (config.flow !== "release" || event.action !== "closed" || !pr?.merged ||
      pr.base.ref !== config.defaultBranch || pr.base.ref !== event.repository.default_branch ||
      pr.head.repo?.full_name !== repository || pr.base.repo?.full_name !== repository ||
      !isReleaseBranch(pr.head.ref)) {
    process.stdout.write("This event does not merge a release branch into its own default branch.\n");
    return;
  }
  const commit = git(["rev-parse", "HEAD"], { allowFail: false });
  if (commit !== pr.merge_commit_sha) throw new Error(`Expected the release merge commit ${pr.merge_commit_sha}.`);
  const tag = pr.head.ref.replace(/^release\//, "release-");
  publishTag(tag, commit);
  execFileSync("gh", ["workflow", "run", "verify.yml", "--ref", tag, "--repo", repository], { stdio: "inherit" });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    tagRelease();
  } catch (error) {
    console.error(error.stderr?.trim() || error.message);
    process.exitCode = 1;
  }
}
