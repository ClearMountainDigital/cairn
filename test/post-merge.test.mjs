import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const setup = fileURLToPath(new URL("../setup.mjs", import.meta.url));
const env = { ...process.env, GIT_AUTHOR_NAME: "Test", GIT_AUTHOR_EMAIL: "test@example.com",
  GIT_COMMITTER_NAME: "Test", GIT_COMMITTER_EMAIL: "test@example.com" };
for (const name of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GITHUB_HEAD_REF", "BRANCH_NAME", "NODE_TEST_CONTEXT", "GATE_BASE"]) delete env[name];
const run = (cwd, program, ...args) => execFileSync(program, args, { cwd, env, encoding: "utf8", stdio: "pipe" }).trim();
const git = (cwd, ...args) => run(cwd, "git", ...args);
const head = cwd => git(cwd, "rev-parse", "HEAD");
const write = (cwd, file, content) => writeFileSync(join(cwd, file), content);
function commit(cwd, message) {
  git(cwd, "add", "-A");
  git(cwd, "commit", "-qm", message);
  return head(cwd);
}

// The owner merges outside the developer's clone, leaving its remote-tracking ref stale.
function project(t, step, { incompatible = false, initial = false, legacy = false, nested = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "cairn-handoff-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const app = join(dir, "app");
  const task = join(dir, "consume-api");
  const owner = join(dir, "owner");
  const origin = join(dir, "origin.git");
  mkdirSync(app);
  git(app, "init", "-qb", "main");
  run(app, process.execPath, setup, "--yes", "--flow", "trunk");
  const config = JSON.parse(readFileSync(join(app, "harness.config.json")));
  if (nested) config.gate.pr = [{ name: "app tests", component: "app", run: "node --check {files}" }];
  if (legacy) config.gate.pr = [{ name: "typecheck", ...step }];
  else config.gate.postMerge = Array.isArray(step) ? step : [{ name: "integrated check", ...step }];
  if (initial) rmSync(join(app, "harness.config.json"));
  else write(app, "harness.config.json", JSON.stringify(config));
  write(app, "api.cjs", "exports.legacy = () => 1;");
  write(app, "consumer.cjs", "require('./api.cjs');");
  const base = commit(app, "install and configure Cairn");
  git(app, "clone", "--quiet", "--bare", "--no-local", ".", origin);
  git(app, "remote", "add", "origin", origin);
  git(app, "fetch", "-q", "origin", "main");
  git(app, "worktree", "add", "-qb", "feat/consume-api", task);
  write(task, "consumer.cjs", "require('./api.cjs').legacy();");
  if (nested) {
    mkdirSync(join(task, "app", "client"), { recursive: true });
    write(task, "app/client/entry.cjs", "module.exports = 1;");
  }
  if (initial) write(task, "harness.config.json", JSON.stringify(config));
  if (incompatible) {
    // The proposed change also tries to replace the target's check.
    config.gate.postMerge = [{ name: "weaker", run: "exit 0" }];
    write(task, "harness.config.json", JSON.stringify(config));
  }
  const taskHead = commit(task, "call legacy API");
  git(task, "push", "-q", "origin", "HEAD");
  git(app, "clone", "--quiet", "--no-local", origin, owner);
  if (incompatible) {
    write(owner, "api.cjs", "exports.current = () => 2;");
    commit(owner, "rename API");
    for (const cwd of [owner, task]) run(cwd, process.execPath, "consumer.cjs");
  }
  git(owner, "merge", "--quiet", "--no-ff", "-m", "owner merge", "origin/feat/consume-api");
  const merge = head(owner);
  git(owner, "push", "-q", "origin", "main");
  function handoff(cwd, ...flags) {
    const result = spawnSync(process.execPath, ["scripts/harness/handoff.mjs", "main", merge, ...flags],
      { cwd, env, encoding: "utf8" });
    assert.ifError(result.error);
    const output = result.stdout + result.stderr;
    assert.match(output, /origin\/main/);
    assert.ok(output.includes(merge), output);
    return { status: result.status, output };
  }
  return { app, task, owner, base, taskHead, merge, handoff };
}

test("1. Keep both worktrees after a broken combined build, then verify the repaired tip before updating", t => {
  const { app, task, owner, base, taskHead, merge, handoff } = project(t, { run: "node consumer.cjs" }, { incompatible: true });
  const other = join(app, "..", "other-notes");
  git(app, "worktree", "add", "-qb", "docs/other-notes", other);
  write(other, "notes", "private edit");
  const before = git(app, "worktree", "list", "--porcelain");
  const broken = handoff(task, "--update");
  assert.equal(broken.status, 1, broken.output);
  assert.match(broken.output, /failed/i);
  assert.match(broken.output, /integrated check/);
  const report = () => JSON.parse(readFileSync(broken.output.match(/Report: (.+\.json)/)[1]));
  assert.equal(report().merge, merge);
  assert.equal(report().tip, merge);
  assert.equal(report().status, "failed");
  assert.equal(head(app), base);
  assert.equal(head(task), taskHead);
  assert.equal(git(app, "worktree", "list", "--porcelain"), before);

  write(owner, "consumer.cjs", "require('./api.cjs').current();");
  const repaired = commit(owner, "repair the combined build");
  git(owner, "push", "-q", "origin", "main");
  const wrongRetry = spawnSync(process.execPath, ["scripts/harness/handoff.mjs", "main", repaired], { cwd: task, env, encoding: "utf8" });
  assert.equal(wrongRetry.status, 1);
  assert.ok(wrongRetry.stderr.includes(merge), wrongRetry.stderr);
  const verified = handoff(task);
  assert.equal(verified.status, 0, verified.output);
  assert.match(verified.output, /passed/i);
  assert.match(verified.output, /integrated check/);
  assert.ok(verified.output.includes(repaired), verified.output);
  assert.equal(report().merge, merge);
  assert.equal(report().tip, repaired);
  assert.equal(report().status, "passed");
  assert.equal(head(app), base);
  const update = handoff(task, "--update");
  assert.equal(update.status, 0, update.output);
  assert.equal(head(app), repaired);
  assert.equal(head(task), taskHead);
  assert.equal(readFileSync(join(other, "notes"), "utf8"), "private edit");
});

for (const [reason, run] of [["missing runner", "cairn-absent-post-merge-runner"], ["empty suite", "echo CAIRN_TESTS=0"]]) {
  test("2. Preserve the task and stop the update for an unverified " + reason, t => {
    const { app, task, taskHead, base, handoff } = project(t, { run, requireTests: true });
    const result = handoff(task, "--update");
    assert.equal(result.status, 1, result.output);
    assert.match(result.output, /unverified/i);
    assert.equal(head(app), base);
    assert.equal(head(task), taskHead);
  });
}

test("3. Verify an owner merge in isolation and refuse to update over hidden untracked files", t => {
  const { app, task, base, handoff } = project(t, { run: "test ! -f notes && node consumer.cjs" });
  git(app, "config", "status.showUntrackedFiles", "no");
  for (const cwd of [app, task]) write(cwd, "notes", "unfinished");
  const report = handoff(app);
  assert.equal(report.status, 0, report.output);
  assert.match(report.output, /passed/i);
  const update = handoff(app, "--update");
  assert.equal(update.status, 1, update.output);
  assert.match(update.output, /untracked.*notes/i);
  assert.equal(head(app), base);
  for (const cwd of [app, task]) assert.equal(readFileSync(join(cwd, "notes"), "utf8"), "unfinished");
});

test("4. A target that advances during verification needs a new check before updating", t => {
  const { app, task, owner, taskHead, base, handoff } = project(t, { run: "node advance.cjs" });
  write(owner, "advance.cjs", "require('node:child_process').execFileSync('git', ['-C', " +
    JSON.stringify(owner) + ", 'push', '-q', 'origin', 'main']);");
  const start = commit(owner, "install a one-time target advance");
  git(owner, "push", "-q", "origin", "main");
  write(owner, "next", "new tip");
  const next = commit(owner, "another change arrives during verification");
  const result = handoff(task, "--update");
  assert.equal(result.status, 1, result.output);
  assert.match(result.output, /unverified/i);
  for (const sha of [start, next]) assert.ok(result.output.includes(sha), result.output);
  assert.equal(head(app), base);
  assert.equal(head(task), taskHead);
});

test("5. An initial installation uses the built-in check without trusting commands it just added", t => {
  const { task, handoff } = project(t, { run: "exit 1" }, { initial: true });
  const result = handoff(task);
  assert.equal(result.status, 0, result.output);
  assert.match(result.output, /whitespace only/);
});

test("6. An upgraded project keeps its typecheck and rejects a topic commit as the merge", t => {
  const { task, taskHead, handoff } = project(t, { run: "exit 1" }, { legacy: true });
  const side = spawnSync(process.execPath, ["scripts/harness/handoff.mjs", "main", taskHead], { cwd: task, env, encoding: "utf8" });
  assert.equal(side.status, 1);
  assert.match(side.stderr, /Cannot verify/);
  const result = handoff(task);
  assert.equal(result.status, 1, result.output);
  assert.match(result.output, /typecheck failed/);
});

test("7. A step cannot rewrite the merged files for later checks", t => {
  const { task, handoff } = project(t, [
    { name: "rewrite", run: "echo patched > consumer.cjs" },
    { name: "check", run: "grep patched consumer.cjs" },
  ]);
  const result = handoff(task);
  assert.equal(result.status, 1, result.output);
  assert.match(result.output, /unverified/i);
  assert.match(result.output, /changed.*tracked/i);
});

test("8. An explicit empty list cannot silently pass through the default check", t => {
  const { task, handoff } = project(t, []);
  const result = handoff(task);
  assert.equal(result.status, 1, result.output);
  assert.match(result.output, /unverified/i);
  assert.match(result.output, /gate\.postMerge/);
});

test("9. Setup shows and preserves the project's post-merge command on upgrade", t => {
  const app = mkdtempSync(join(tmpdir(), "cairn-preview-"));
  t.after(() => rmSync(app, { recursive: true, force: true }));
  git(app, "init", "-qb", "main");
  const install = (...args) => run(app, process.execPath, setup, "--yes", "--flow", "trunk", ...args);
  write(app, "package.json", JSON.stringify({ scripts: { typecheck: "node -e 0" } }));
  assert.match(install(), /postMerge.*npm run typecheck/);
  const settings = () => JSON.parse(readFileSync(join(app, "harness.config.json")));
  const config = settings();
  config.gate.postMerge = [{ name: "smoke", run: "node smoke.cjs" }];
  write(app, "harness.config.json", JSON.stringify(config));
  for (const flags of [["--dry-run"], []]) {
    assert.match(install("--update", ...flags), /postMerge.*node smoke\.cjs/);
    assert.deepEqual(settings().gate, config.gate);
  }
});

test("10. A nested post-merge check keeps the parent component's PR coverage", t => {
  const { task, handoff } = project(t, {
    component: "app/client", run: "test {files} = app/client/entry.cjs",
  }, { nested: true });
  const preview = spawnSync(process.execPath, ["scripts/harness/gate.mjs", "pr", "--preview"], { cwd: task, env, encoding: "utf8" });
  assert.equal(preview.status, 0, preview.stdout + preview.stderr);
  assert.match(preview.stdout, /RUN app tests/);
  assert.match(preview.stdout, /node --check 'app\/client\/entry.cjs'/);
  const result = handoff(task);
  assert.equal(result.status, 0, result.output);
  assert.match(result.output, /integrated check passed/);
});

test("11. The gates catch an unusable post-merge policy before it lands", t => {
  const { task } = project(t, { run: "node consumer.cjs" });
  const config = JSON.parse(readFileSync(join(task, "harness.config.json")));
  config.gate.pr = [{ name: "build", run: "node --check consumer.cjs" }];
  for (const steps of [[], [{ name: "empty command", run: " " }], [{ run: "node consumer.cjs" }]]) {
    config.gate.postMerge = steps;
    write(task, "harness.config.json", JSON.stringify(config));
    for (const phase of ["pr", "release"]) {
      const result = spawnSync(process.execPath, ["scripts/harness/gate.mjs", phase, "--preview"], { cwd: task, env, encoding: "utf8" });
      assert.equal(result.status, 1, result.stdout);
      assert.match(result.stderr, /gate\.postMerge/);
    }
  }
});
