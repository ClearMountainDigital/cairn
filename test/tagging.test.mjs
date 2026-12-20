import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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
  // Fixture hooks must check their own branch, independent of the outer CI job.
  delete env.GITHUB_HEAD_REF;
  delete env.BRANCH_NAME;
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

function fakeGitHub(cwd) {
  const bin = join(cwd, "fake-bin");
  mkdirSync(bin);
  const log = join(cwd, "gh.log");
  writeFileSync(join(bin, "gh"), `#!/usr/bin/env node
const { appendFileSync, existsSync, writeFileSync } = require("node:fs");
const args = process.argv.slice(2);
appendFileSync(process.env.CAIRN_GH_LOG, JSON.stringify(args) + "\\n");
const published = process.env.CAIRN_GH_LOG + ".published";
if (args[0] === "release" && args[1] === "create") {
  writeFileSync(published, args[2]);
  console.log("https://example.invalid/releases/" + args[2]);
} else if (args.some((arg) => arg.includes("/releases/tags/"))) {
  if (existsSync(published)) console.log(JSON.stringify({ draft: false, html_url: "https://example.invalid/release" }));
  else { console.error("gh: Not Found (HTTP 404)"); process.exitCode = 1; }
} else if (args.some((arg) => arg.endsWith("/dispatches"))) {
  console.log(JSON.stringify({ workflow_run_id: 42 }));
} else if (args.some((arg) => arg.endsWith("/actions/runs/42"))) {
  console.log(JSON.stringify({ status: "completed", conclusion: process.env.CAIRN_VERIFY_RESULT, head_sha: process.env.CAIRN_VERIFY_HEAD }));
} else {
  console.error("Unexpected gh call: " + JSON.stringify(args));
  process.exitCode = 1;
}
`, { mode: 0o755 });
  return {
    env: { PATH: `${bin}:${process.env.PATH}`, CAIRN_GH_LOG: log, GITHUB_REPOSITORY: "owner/repo" },
    calls: () => existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").map(JSON.parse) : [],
  };
}

test("a version increase publishes one GitHub release from the exact annotated tag", (t) => {
  const { cwd, git, node, remoteTag, commitVersion } = repository(t);
  const gh = fakeGitHub(cwd);
  const base = commitVersion("1.1.0");
  const changed = commitVersion("1.2.0");
  const script = join(root, "scripts", "tag-version.mjs");
  const publish = () => node(script, [base], gh.env);

  let result = publish();
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.equal(remoteTag("v1.2.0"), changed);
  const creates = () => gh.calls().filter((args) => args.slice(0, 2).join(" ") === "release create");
  assert.equal(creates().length, 1);
  assert.deepEqual(creates()[0].slice(2, 4), ["v1.2.0", "--verify-tag"]);
  const original = git("ls-remote", "origin", "refs/tags/v1.2.0");

  result = publish();
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.equal(git("ls-remote", "origin", "refs/tags/v1.2.0"), original);
  assert.equal(creates().length, 1);

  git("commit", "--allow-empty", "-qm", "Docs without a version change");
  result = node(script, [changed], gh.env);
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.match(result.stdout, /version is unchanged/i);
  result = publish();
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.match(result.stderr, /already points/);
  assert.equal(remoteTag("v1.2.0"), changed);
});

test("a merged release publishes only after verification passes on the tagged merge commit", (t) => {
  const { cwd, git, node, remoteTag, commitVersion } = repository(t);
  const mergeCommit = commitVersion("1.0.0");
  const install = node(join(root, "setup.mjs"), ["--flow", "release", "--yes"]);
  assert.equal(install.status, 0, install.stderr + install.stdout);
  const workflow = readFileSync(join(cwd, ".github/workflows/release-tag.yml"), "utf8");
  assert.match(workflow, /types: \[closed\]/);
  assert.match(workflow, /pull_request\.merge_commit_sha/);

  const gh = fakeGitHub(cwd);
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
  const run = (conclusion = "success", head = mergeCommit) => {
    writeFileSync(eventPath, JSON.stringify(event));
    return node("scripts/harness/tag-release.mjs", [], {
      ...gh.env, GITHUB_EVENT_PATH: eventPath, CAIRN_VERIFY_RESULT: conclusion, CAIRN_VERIFY_HEAD: head,
    });
  };
  event.pull_request.head.repo.full_name = "fork/repo";
  const fork = run();
  assert.equal(fork.status, 0, fork.stderr + fork.stdout);
  assert.equal(remoteTag("release-2027-01-04-2"), "");
  assert.deepEqual(gh.calls(), []);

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
  const creates = () => gh.calls().filter((args) => args.slice(0, 2).join(" ") === "release create");
  const failed = run("failure");
  assert.equal(failed.status, 1, failed.stderr + failed.stdout);
  assert.match(failed.stderr, /Verify run 42 finished with failure/);
  assert.equal(remoteTag("release-2027-01-04-2"), mergeCommit);
  assert.equal(creates().length, 0);

  const wrongRun = run("success", "0".repeat(40));
  assert.equal(wrongRun.status, 1, wrongRun.stderr + wrongRun.stdout);
  assert.match(wrongRun.stderr, /expected tagged commit/);
  assert.equal(creates().length, 0);

  const merged = run();
  assert.equal(merged.status, 0, merged.stderr + merged.stdout);
  assert.deepEqual(creates()[0].slice(2, 4), ["release-2027-01-04-2", "--verify-tag"]);
  const dispatch = gh.calls().find((args) => args.some((arg) => arg.endsWith("/dispatches")));
  assert.ok(dispatch.includes("ref=release-2027-01-04-2"));
  assert.equal(run().status, 0);
  assert.equal(creates().length, 1);
  assert.equal(git("rev-parse", "HEAD"), mergeCommit);
});

test("trunk setup leaves out the release branch tagging workflow", (t) => {
  const { cwd, node } = repository(t);
  const install = node(join(root, "setup.mjs"), ["--yes", "--flow", "trunk"]);
  assert.equal(install.status, 0, install.stderr);
  assert.ok(!existsSync(join(cwd, ".github/workflows/release-tag.yml")));
});
