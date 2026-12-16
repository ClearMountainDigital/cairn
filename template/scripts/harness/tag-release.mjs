import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { setTimeout } from "node:timers/promises";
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

function ghJson(...args) {
  return JSON.parse(execFileSync("gh", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }));
}

function existingRelease(repository, tag) {
  try {
    return ghJson("api", `repos/${repository}/releases/tags/${encodeURIComponent(tag)}`);
  } catch (error) {
    if (/\bHTTP 404\b/.test(error.stderr ?? "")) return null;
    throw error;
  }
}

export function publishGitHubRelease(repository, tag, commit, title = tag) {
  if (!repository) throw new Error("A GitHub repository is required to publish a release.");
  if (remoteCommit(tag) !== commit) throw new Error(`Expected remote tag ${tag} at ${commit} before publishing.`);
  const existing = existingRelease(repository, tag);
  if (existing) {
    if (existing.draft) throw new Error(`A draft already exists for ${tag}. Review that draft before publishing.`);
    process.stdout.write(`Release ${tag} is already published at ${existing.html_url}.\n`);
    return;
  }
  try {
    execFileSync("gh", ["release", "create", tag, "--verify-tag", "--generate-notes",
      "--title", title, "--repo", repository], { stdio: "inherit" });
  } catch (error) {
    const created = existingRelease(repository, tag);
    if (!created || created.draft) throw error;
  }
}

async function verifyTag(repository, tag, commit) {
  const endpoint = `repos/${repository}/actions`;
  const dispatch = ghJson("api", "--method", "POST", "-H", "X-GitHub-Api-Version: 2026-03-10",
    `${endpoint}/workflows/verify.yml/dispatches`, "-f", `ref=${tag}`);
  const id = dispatch.workflow_run_id;
  if (!Number.isSafeInteger(id) || id <= 0) throw new Error("GitHub did not return the Verify run ID.");
  process.stdout.write(`Waiting for Verify run ${id} at ${tag}.\n`);
  const deadline = Date.now() + 30 * 60_000;
  while (Date.now() < deadline) {
    const run = ghJson("api", `${endpoint}/runs/${id}`);
    if (run.head_sha !== commit) throw new Error(`Verify run ${id} does not use the expected tagged commit ${commit}.`);
    if (run.status === "completed") {
      if (run.conclusion !== "success") throw new Error(`Verify run ${id} finished with ${run.conclusion}.`);
      return;
    }
    await setTimeout(10_000);
  }
  throw new Error(`Verify run ${id} did not finish within 30 minutes.`);
}

async function tagRelease() {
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
  const release = existingRelease(repository, tag);
  if (release?.draft) throw new Error(`A draft already exists for ${tag}. Review that draft before publishing.`);
  if (release) {
    process.stdout.write(`Release ${tag} is already published at ${release.html_url}.\n`);
    return;
  }
  await verifyTag(repository, tag, commit);
  publishGitHubRelease(repository, tag, commit);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    await tagRelease();
  } catch (error) {
    console.error(error.stderr?.trim() || error.message);
    process.exitCode = 1;
  }
}
