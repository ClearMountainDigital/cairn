import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const setup = fileURLToPath(new URL("../setup.mjs", import.meta.url));
const env = {
  ...process.env, GIT_AUTHOR_NAME: "Test", GIT_COMMITTER_NAME: "Test",
  GIT_AUTHOR_EMAIL: "test@example.invalid", GIT_COMMITTER_EMAIL: "test@example.invalid",
};
// Fixture hooks must check their own branch, independent of the outer CI job.
delete env.GITHUB_HEAD_REF;
delete env.BRANCH_NAME;

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), "cairn-continuity-"));
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  const git = (cwd, ...args) => execFileSync("git", args, { cwd, env, encoding: "utf8" }).trim();
  const node = (cwd, ...args) => spawnSync(process.execPath, args, { cwd, env, encoding: "utf8" });
  const write = (cwd, file, value) => writeFileSync(join(cwd, file), value);
  return { dir, git, node, write };
}

test("release selection stops before a gate with no release, even if a stale ref is cached", t => {
  const { dir, git, node } = fixture(t);
  git(dir, "init", "-q", "-b", "main");
  const installed = node(dir, setup, "--yes", "--flow", "release");
  assert.equal(installed.status, 0, installed.stderr);
  git(dir, "add", ".");
  git(dir, "commit", "-qm", "Install");
  git(dir, "init", "--bare", "-q", "remote.git");
  git(dir, "remote", "add", "origin", join(dir, "remote.git"));
  git(dir, "push", "-q", "origin", "main");
  const select = () => node(dir, "scripts/harness/target-branch.mjs", "--release");
  assert.equal(select().status, 1);
  const name = "release/2027-01-04";
  git(dir, "push", "-q", "origin", "main:refs/heads/" + name);
  assert.equal(select().stdout.trim(), name);
  git(dir, "remote", "set-url", "origin", join(dir, "offline.git"));
  assert.equal(select().status, 1);
  assert.equal(select().stdout, "");
});

test("the next release starts from the refreshed default, only after the published merge", t => {
  const { dir, git, node, write } = fixture(t);
  const remote = join(dir, "origin.git");
  const owner = join(dir, "owner");
  const operator = join(dir, "operator");
  git(dir, "init", "-q", "--bare", "-b", "stable", remote);
  git(dir, "init", "-q", "-b", "stable", owner);
  git(owner, "remote", "add", "origin", remote);
  const installed = node(owner, setup, "--yes", "--flow", "release", "--default-branch", "stable");
  assert.equal(installed.status, 0, installed.stderr);
  git(owner, "add", ".");
  git(owner, "commit", "-qm", "Install");
  git(owner, "switch", "-qc", "release/2027-01-04");
  write(owner, "shipped", "new");
  git(owner, "add", "shipped");
  git(owner, "commit", "-qm", "Work");
  git(owner, "push", "-q", "origin", "stable", "HEAD");
  git(dir, "clone", "-q", remote, operator);
  const before = git(operator, "rev-parse", "origin/stable");
  git(owner, "switch", "-q", "stable");
  git(owner, "merge", "--no-ff", "-qm", "Release", "release/2027-01-04");
  const merge = git(owner, "rev-parse", "HEAD");
  const next = "release/2027-01-11";
  const start = (sha, branch = next) => node(operator, "scripts/harness/next-release.mjs", sha, branch);
  assert.notEqual(start(merge).status, 0);
  assert.equal(git(remote, "branch", "--list", next), "");
  git(owner, "commit", "-qm", "Later fix", "--allow-empty");
  git(owner, "push", "-q", "origin", "stable");
  assert.equal(git(operator, "rev-parse", "origin/stable"), before);
  assert.notEqual(start(before.slice(0, 8)).status, 0);
  assert.notEqual(start(merge, "main").status, 0);
  const result = start(merge);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(git(remote, "rev-parse", next), git(owner, "rev-parse", "HEAD"));
  assert.equal(git(remote, "show", next + ":shipped"), "new");
  assert.equal(git(operator, "rev-parse", "HEAD"), before);
  assert.notEqual(start(merge).status, 0);
  git(operator, "remote", "set-url", "origin", join(dir, "offline.git"));
  assert.notEqual(start(merge, "release/2027-01-18").status, 0);
  const skill = readFileSync(join(operator, ".agents/skills/release/SKILL.md"), "utf8");
  assert.match(skill, /target-branch\.mjs --release/);
  assert.match(skill, /next-release\.mjs/);
});

test("carry-over rejects a reviewed file dropped during conflict resolution", t => {
  const { dir, git, node, write } = fixture(t);
  git(dir, "init", "-q", "-b", "main");
  const file = " reviewed [file].txt";
  write(dir, file, "original");
  git(dir, "add", ".");
  git(dir, "commit", "-qm", "Base");
  git(dir, "switch", "-qc", "feat/two-files");
  write(dir, "kept", "unchanged since review");
  write(dir, file, "reviewed");
  git(dir, "add", ".");
  git(dir, "commit", "-qm", "Reviewed both");
  const reviewed = git(dir, "rev-parse", "HEAD");
  git(dir, "switch", "-q", "main");
  write(dir, file, "upstream");
  git(dir, "commit", "-qam", "Upstream");
  git(dir, "update-ref", "refs/remotes/origin/main", "HEAD");
  git(dir, "switch", "-q", "feat/two-files");
  assert.equal(spawnSync("git", ["merge", "main"], { cwd: dir, env }).status, 1);
  git(dir, "restore", "--source=main", "--", file);
  git(dir, "add", ".");
  git(dir, "commit", "-qm", "Keep target for one file");
  const script = fileURLToPath(new URL("../template/scripts/harness/review-still-valid.mjs", import.meta.url));
  const result = node(dir, script, reviewed, "HEAD", "main");
  assert.equal(result.status, 1, result.stdout);
  assert.ok(result.stdout.includes(file), result.stdout);
});

for (const agents of ["codex", "claude", "claude,codex"]) {
  test("review instructions resolve in an installation for " + agents, t => {
    const { dir, node, write } = fixture(t);
    const installed = node(dir, setup, "--yes", "--agents", agents, "--flow", "release");
    assert.equal(installed.status, 0, installed.stderr);
    const shared = "docs/harness/change-reviewer.md";
    assert.ok(installed.stdout.includes(shared), installed.stdout);
    assert.match(readFileSync(join(dir, shared), "utf8"), /## The invariants/);
    assert.equal(existsSync(join(dir, ".claude")), agents.includes("claude"));
    assert.equal(existsSync(join(dir, ".codex")), agents.includes("codex"));
    const instructions = ["REVIEW.md", ".agents/skills/pull-request/SKILL.md"];
    if (agents.includes("claude")) instructions.push(".claude/agents/change-reviewer.md");
    for (const name of instructions) {
      const text = readFileSync(join(dir, name), "utf8");
      assert.ok(text.includes(shared), name);
      for (const [, file] of text.matchAll(/`((?:docs\/harness|\.claude\/agents)\/[\w/-]+\.md)`/g)) {
        assert.ok(existsSync(join(dir, file)), name + " refers to missing " + file);
      }
    }
    write(dir, shared, "Our custom rules");
    assert.equal(node(dir, setup, "--yes", "--update").status, 0);
    assert.equal(readFileSync(join(dir, shared), "utf8"), "Our custom rules");
  });
}

test("upgrading a legacy reviewer carries the project's invariants into the shared instructions", t => {
  const { dir, node, write } = fixture(t);
  const initial = node(dir, setup, "--yes");
  assert.equal(initial.status, 0, initial.stderr);
  const reviewer = ".claude/agents/change-reviewer.md";
  const old = "---\nname: change-reviewer\n---\n\n## The invariants\n\n1. Orders must balance.\n";
  write(dir, reviewer, old);
  const shared = join(dir, "docs/harness/change-reviewer.md");
  rmSync(shared);
  const config = JSON.parse(readFileSync(join(dir, "harness.config.json"), "utf8"));
  delete config.installation;
  config.harnessVersion = "1.6.0";
  config.rulesFiles = config.rulesFiles.filter(path => path !== "docs/harness/change-reviewer.md");
  write(dir, "harness.config.json", JSON.stringify(config));
  const update = node(dir, setup, "--yes", "--update");
  assert.equal(update.status, 0, update.stderr);
  assert.match(readFileSync(shared, "utf8"), /Orders must balance/);
  assert.equal(readFileSync(join(dir, reviewer), "utf8"), old);
  const updated = JSON.parse(readFileSync(join(dir, "harness.config.json"), "utf8"));
  assert.ok(updated.rulesFiles.includes("docs/harness/change-reviewer.md"));
});

test("release instructions recheck fixes and validate test declarations in the checked worktree", t => {
  const { dir, git, node, write } = fixture(t);
  git(dir, "init", "-q", "-b", "main");
  git(dir, "init", "-q", "--bare", "origin.git");
  git(dir, "remote", "add", "origin", join(dir, "origin.git"));
  const installed = node(dir, setup, "--yes", "--owner", "Alex", "--flow", "release");
  assert.equal(installed.status, 0, installed.stderr);
  const skill = readFileSync(join(dir, ".agents/skills/release/SKILL.md"), "utf8");
  const beforeApproval = skill.slice(skill.indexOf("## 5."), skill.indexOf("## 6."));
  assert.match(beforeApproval, /repeat steps 1 through 4/i);
  const ship = skill.slice(skill.indexOf("## 7."));
  assert.match(ship, /from the checked release worktree/i);
  assert.match(ship, /git rev-parse HEAD[\s\S]*gh pr create/);
  const check = ship.match(/node scripts\/harness\/pr-check\.mjs --body-file <file> --base <default>/);
  assert.ok(check, "Validate the release body against the default branch before opening the PR.");

  write(dir, "total.test.mjs", "original");
  git(dir, "add", "total.test.mjs", "harness.config.json", "scripts");
  git(dir, "commit", "-qm", "Install");
  git(dir, "push", "-q", "origin", "main");
  const release = "release/2027-01-04";
  git(dir, "switch", "-qc", release);
  write(dir, "total.test.mjs", "updated");
  git(dir, "commit", "-qam", "Fix the total");
  git(dir, "push", "-q", "origin", release);
  git(dir, "switch", "-q", "main");
  const candidate = join(dir, "candidate");
  git(dir, "worktree", "add", "-q", "--detach", candidate, "origin/" + release);
  const sha = git(candidate, "rev-parse", "HEAD");
  assert.equal(sha, git(dir, "rev-parse", "origin/" + release));
  const path = join(dir, "pr.md");
  write(dir, "pr.md", "<!-- harness-pr: 1 -->\n## Needs Alex\nFor commit: " + sha + "\n- [ ] Alex merges: the release");
  const args = check[0].split(" ").slice(1).map(word => word === "<file>" ? path : word === "<default>" ? "main" : word);
  // The incomplete body also has other errors. Only the candidate can see the changed test.
  assert.doesNotMatch(node(dir, ...args).stderr, /total\.test\.mjs changed/);
  assert.match(node(candidate, ...args).stderr, /total\.test\.mjs changed/);
});
