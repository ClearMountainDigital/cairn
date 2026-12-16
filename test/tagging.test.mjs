import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const identity = {
  GIT_AUTHOR_NAME: "Cairn test", GIT_AUTHOR_EMAIL: "cairn@example.invalid",
  GIT_COMMITTER_NAME: "Cairn test", GIT_COMMITTER_EMAIL: "cairn@example.invalid",
};

function repository(t) {
  const cwd = mkdtempSync(join(tmpdir(), "cairn-tags-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const env = { ...process.env, ...identity };
  const git = (...args) => execFileSync("git", args, { cwd, env, encoding: "utf8" }).trim();
  const node = (script, args = [], options = {}) =>
    spawnSync(process.execPath, [script, ...args], { cwd, env: { ...env, ...options }, encoding: "utf8" });
  git("init", "-q", "-b", "main");
  git("init", "-q", "--bare", "remote.git");
  git("remote", "add", "origin", join(cwd, "remote.git"));
  const remoteTag = (tag) => git("ls-remote", "--tags", "origin", `refs/tags/${tag}^{}`).split(/\s+/)[0];
  const commitVersion = (version) => {
    writeFileSync(join(cwd, "package.json"), JSON.stringify({ version }));
    git("add", "package.json");
    git("commit", "-qm", `Version ${version}`);
    return git("rev-parse", "HEAD");
  };
  return { cwd, git, node, remoteTag, commitVersion };
}

test("a version increase publishes an annotated tag for the exact commit", (t) => {
  const { git, node, remoteTag, commitVersion } = repository(t);
  const base = commitVersion("1.1.0");
  const changed = commitVersion("1.2.0");
  const script = join(root, "scripts", "tag-version.mjs");
  const publish = () => node(script, [base]);

  let result = publish();
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.equal(remoteTag("v1.2.0"), changed);
  const original = git("ls-remote", "origin", "refs/tags/v1.2.0");

  result = publish();
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.equal(git("ls-remote", "origin", "refs/tags/v1.2.0"), original);

  git("commit", "--allow-empty", "-qm", "Docs without a version change");
  result = node(script, [changed]);
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.match(result.stdout, /version is unchanged/i);
  result = publish();
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.match(result.stderr, /already points/);
  assert.equal(remoteTag("v1.2.0"), changed);
});

test("a merged release branch tags its merge commit and starts verification at that tag", (t) => {
  const { cwd, git, node, remoteTag, commitVersion } = repository(t);
  const mergeCommit = commitVersion("1.0.0");
  const install = node(join(root, "setup.mjs"), ["--flow", "release", "--yes"]);
  assert.equal(install.status, 0, install.stderr + install.stdout);
  const workflow = readFileSync(join(cwd, ".github/workflows/release-tag.yml"), "utf8");
  assert.match(workflow, /types: \[closed\]/);
  assert.match(workflow, /pull_request\.merge_commit_sha/);

  const bin = join(cwd, "fake-bin");
  mkdirSync(bin);
  const gh = join(bin, "gh");
  const log = join(cwd, "dispatch.log");
  writeFileSync(gh, "#!/bin/sh\nprintf '%s\\n' \"$@\" > \"$DISPATCH_LOG\"\n");
  chmodSync(gh, 0o755);
  const eventPath = join(cwd, "event.json");
  const repo = "owner/repo";
  const event = {
    action: "closed",
    repository: { full_name: repo, default_branch: "main" },
    pull_request: {
      merged: true, merge_commit_sha: mergeCommit,
      head: { ref: "release/2027-01-04-2", repo: { full_name: repo } },
      base: { ref: "main", repo: { full_name: repo } },
    },
  };
  const run = () => {
    writeFileSync(eventPath, JSON.stringify(event));
    return node("scripts/harness/tag-release.mjs", [], {
      GITHUB_EVENT_PATH: eventPath, PATH: `${bin}:${process.env.PATH}`, DISPATCH_LOG: log,
    });
  };
  event.pull_request.head.repo.full_name = "fork/repo";
  const fork = run();
  assert.equal(fork.status, 0, fork.stderr + fork.stdout);
  assert.equal(remoteTag("release-2027-01-04-2"), "");
  assert.ok(!existsSync(log));

  event.pull_request.head.repo.full_name = repo;
  event.pull_request.base.ref = "staging";
  const wrongBase = run();
  assert.equal(wrongBase.status, 0, wrongBase.stderr + wrongBase.stdout);
  assert.equal(remoteTag("release-2027-01-04-2"), "");

  event.pull_request.base.ref = "main";
  event.pull_request.merged = false;
  const closed = run();
  assert.equal(closed.status, 0, closed.stderr + closed.stdout);
  assert.equal(remoteTag("release-2027-01-04-2"), "");

  event.pull_request.merged = true;
  event.pull_request.merge_commit_sha = "0".repeat(40);
  const wrongCommit = run();
  assert.equal(wrongCommit.status, 1, wrongCommit.stderr + wrongCommit.stdout);
  assert.match(wrongCommit.stderr, /Expected the release merge commit/);
  assert.equal(remoteTag("release-2027-01-04-2"), "");

  event.pull_request.merge_commit_sha = mergeCommit;
  const merged = run();
  assert.equal(merged.status, 0, merged.stderr + merged.stdout);
  assert.equal(remoteTag("release-2027-01-04-2"), mergeCommit);
  assert.deepEqual(readFileSync(log, "utf8").trim().split("\n"),
    ["workflow", "run", "verify.yml", "--ref", "release-2027-01-04-2", "--repo", repo]);
  assert.equal(git("rev-parse", "HEAD"), mergeCommit);
});

test("trunk setup leaves out the release branch tagging workflow", (t) => {
  const { cwd, node } = repository(t);
  const install = node(join(root, "setup.mjs"), ["--yes", "--flow", "trunk"]);
  assert.equal(install.status, 0, install.stderr);
  assert.ok(!existsSync(join(cwd, ".github/workflows/release-tag.yml")));
});
