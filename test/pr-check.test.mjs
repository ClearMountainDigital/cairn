import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { checkBody, mergeProblems } from "../template/scripts/harness/pr-check.mjs";

const owner = "Alex";
const head = "a".repeat(40);
const base = "b".repeat(40);

function body(sha = head, options = {}) {
  return readFileSync("template/.github/PULL_REQUEST_TEMPLATE.md", "utf8")
    .replace(/<!--(?! harness-pr:)[\s\S]*?-->/g, "")
    .replace("**Before:**", "**Before:** Total was wrong.")
    .replace("**Now:**", "**Now:** Total is correct.")
    .replace("## Motivation & Context", "## Motivation & Context\nCustomers need accurate totals.")
    .replace(/^-$/m, "- Correct the rounding calculation.")
    .replace("1.\n\n**Expected result:**", "1. Open checkout.\n\n**Expected result:** The total matches the cart.")
    .replace("**Cause:**", "**Cause:** Rounding error.")
    .replace("**Change:**", "**Change:** Round after summing.")
    .replace("**Tests:**", "**Tests:** Checkout totals.")
    .replace("Screen change:", "Screen change: no, rounding fix.")
    .replace("## Needs {{OWNER}}", "## Needs Alex\n" + (options.needs ?? "None"))
    .replace("### Checked by machine", "### Checked by machine\n- Ran tests.")
    .replace("### Checked by the agent", "### Checked by the agent\n- Read output.")
    .replace("- **Risk:**", "- **Risk:** Low, rounding.")
    .replace("- **Issues:**", "- **Issues:** " + (options.issues ?? "Fixes #12"))
    .replace(/^(- \*\*[^\n]+:\*\*)$/gm, "$1 Covered in review.")
    .replace("**Gate:**", "**Gate:** passed on " + sha + ".")
    .replace("**Review:**", "**Review:** " + (options.review ?? "clean on " + sha) + ".")
    .replace("</details>", (options.block ?? "") + "\n</details>");
}

test("keeping the template's checklist instructions does not add a closing reference", () => {
  const template = readFileSync("template/.github/PULL_REQUEST_TEMPLATE.md", "utf8");
  const instructions = template.split("## Checklist")[1].split("- **Requirements and proof:**")[0];
  const completed = body().replace("## Checklist", "## Checklist" + instructions);
  assert.deepEqual(checkBody(completed, { owner }).problems, []);
});

test("PR issue links distinguish finished work, partial work and a reason for no issue", () => {
  for (const [issues, fixes, partOf, reason] of [
    ["Fixes #12", [12], [], null],
    ["Part of #6", [], [6], null],
    ["Fixes #12, Part of #6, Fixes #14", [12, 14], [6], null],
    ["None (Small wording change, requested in review)", [], [], "Small wording change, requested in review"],
  ]) {
    for (const mode of ["open", "merge"]) {
      const { problems, info } = checkBody(body(head, { issues }).replaceAll("\n", "\r\n"), { owner, mode });
      assert.deepEqual(problems, [], issues);
      assert.deepEqual(info.issues, { fixes, partOf, reason });
    }
  }
});

test("PR issue links require one explicit relationship per issue or a standalone explanation", () => {
  for (const issues of [
    "TBD", "None", "None ()", "None (   )", "None (why)", "None (TBD)", "None (<reason>)", "None (Fixes #12)",
    "None (https://example.com)", "None (no issue), Part of #12", "Fixes #1, None (typo)", "#1", "Closes #1",
    "Fixes #0", "Fixes #-1", "Fixes #001", "Fixes #9007199254740993", "Fixes #1, #2",
    "Fixes #1, Fixes #1", "Part of #1, Fixes #1", "Part of #12,", "Fixes #1 and #2",
    "Fixes #1\n  Part of #2", "Part of #2\n- **Issues:** Part of #3", "Fixes #12\n  - **Issues:** Part of #12",
    "Fixes #1 <!-- Fixes #2 -->", "Fixes #1 `Part of #2`",
  ]) {
    for (const mode of ["open", "merge"]) {
      assert.match(checkBody(body(head, { issues }), { owner, mode }).problems.join(), /Issues/, issues);
    }
  }
});

test("an extra Issues line cannot hide closing words outside the checklist", () => {
  const duplicate = body(head, { issues: "Part of #12" }).replace("## Key Changes", "## Key Changes\n- **Issues:** Part of #42");
  assert.match(checkBody(duplicate, { owner }).problems.join(), /Issues/);
  for (const link of ["fixes #1", "closes org/repo#1", "resolved https://github.com/org/repo/issues/1"]) {
    const text = body().replace("Round after summing.", "This " + link);
    assert.match(checkBody(text, { owner }).problems.join(), /would close that issue/, link);
  }
});

test("a changed test needs a code, exact path and explanation within Technical details", () => {
  const path = "tests/total.test.js";
  const check = (block) => checkBody(body(head, { block }), { owner, changedTests: [path] }).problems;
  const valid = "TEST-CHANGE: BEHAVIOUR-CHANGED (#12)\n  " + path + "\n  Fixed the expected total.";
  assert.deepEqual(check(valid), []);
  for (const block of [
    "**Tests:** " + path, valid.replace(path, path + "x"), valid.replace("Fixed the expected total.", "`sample only`"), valid.replace("Fixed the expected total.", ""),
    valid.replace(" (#12)", ""), "<!-- " + valid + " -->", valid.replace("BEHAVIOUR-CHANGED", "UNLISTED"),
  ]) assert.match(check(block).join(), /TEST-CHANGE/, block);
  const elsewhere = body().replace("## QA/QC", valid + "\n## QA/QC");
  assert.match(checkBody(elsewhere, { owner, changedTests: [path] }).problems.join(), /TEST-CHANGE/);
});

function decision({ text = body(), pr = {}, config = {}, ...overrides } = {}) {
  const { problems, info } = checkBody(text, { owner, mode: "merge" });
  return [...problems, ...mergeProblems({
    pr: { state: "OPEN", headRefName: "fix/total-error", baseRefName: "main", headRefOid: head, baseRefOid: base, files: [], ...pr },
    config: { owner, defaultBranch: "main", flow: "trunk", ...config },
    headCommit: head, info, expectedTarget: "main", gateEvidence: { head, target: "main", base }, ...overrides,
  })].join("\n");
}

test("merge requires evidence for the current head, target and target commit", () => {
  assert.equal(decision(), "");
  assert.match(decision({ pr: { baseRefName: "feat/other-task" } }), /target/);
  assert.match(decision({ config: { flow: "release" }, expectedTarget: "release\/2027-01-04" }), /target/);
  assert.match(decision({ headCommit: head.slice(0, 8) }), /--head-commit/);
  assert.match(decision({ gateEvidence: null }), /gate/i);
  for (const change of [{ base: head }, { target: "old" }, { head: base }]) {
    assert.match(decision({ gateEvidence: { head, target: "main", base, ...change } }), /gate/i);
  }
  assert.match(decision({ text: body().replace("passed on " + head, "passed on " + base) }), /Gate/);
  assert.match(decision({ text: body().replace("clean on " + head, "clean on " + base) }), /Review/);
  assert.match(decision({ text: body().replace("passed on " + head, "failed on " + head) }), /Gate/);
  assert.match(decision({ text: body().replace("clean on " + head, "clean") }), /Review/);
});

test("a named owner must approve the current revision when a checklist requires them", () => {
  const config = { ownerGitHubLogin: "alex" };
  const text = body(head, { needs: "For commit: " + head + "\n- [x] Check on phone" });
  const approval = { author: { login: "Alex" }, state: "APPROVED", commit: { oid: head } };
  const check = (...reviews) => decision({ text, config, pr: { reviews } });
  assert.equal(decision({ text }), "");
  assert.equal(decision({ config }), "");
  assert.equal(check(approval), "");
  for (const reviews of [[], [{ ...approval, commit: { oid: base } }], [{ ...approval, author: { login: "someone" } }],
    [approval, { ...approval, state: "CHANGES_REQUESTED" }], [{ ...approval, state: "DISMISSED" }]]) {
    assert.match(check(...reviews), /approval/i);
  }
});

function fixture(t, { verify = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "cairn-pr-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const app = join(dir, "app");
  mkdirSync(app);
  const git = (...args) => execFileSync("git", args, { cwd: app, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  git("init", "-q", "-b", "main");
  git("config", "user.email", "test@example.com");
  git("config", "user.name", "Cairn");
  git("init", "--bare", "-q", join(dir, "origin.git"));
  git("remote", "add", "origin", join(dir, "origin.git"));
  cpSync("template/scripts", join(app, "scripts"), { recursive: true });
  const ready = join(dir, "ready");
  const postMerge = verify ? [{ name: "runner", run: `test -f "${ready}" || exit 75` }] : undefined;
  writeFileSync(join(app, "harness.config.json"), JSON.stringify({ owner, highRiskPaths: ["^prices[.]csv$"], gate: { pr: [{ name: "check", run: "node -e 0" }], postMerge } }));
  writeFileSync(join(app, "prices.csv"), "price");
  writeFileSync(join(app, "left.test.mjs"), "old");
  writeFileSync(join(app, "right.test.mjs"), "old");
  git("add", ".");
  git("commit", "-qm", "base");
  if (verify) git("commit", "--allow-empty", "-qm", "owner merge");
  const baseRefOid = git("rev-parse", "HEAD");
  git("push", "-q", "origin", "main");
  git("switch", "-qc", "fix/check-total");
  writeFileSync(join(app, "left.test.mjs"), "new");
  unlinkSync(join(app, "right.test.mjs"));
  writeFileSync(join(app, "extra.test.mjs"), "new");
  git("add", ".");
  git("commit", "-qm", "test changes");
  const headRefOid = git("rev-parse", "HEAD");
  const block = ["left", "right"].map((n) => "TEST-CHANGE: FIXTURE-DRIFT\n  " + n + ".test.mjs\n  Updated data for the new API.").join("\n\n");
  const pr = {
    state: "OPEN", headRefName: "fix/check-total", baseRefName: "main", baseRefOid, headRefOid,
    body: body(headRefOid, { block }),
    files: [{ path: "left.test.mjs", changeType: "MODIFIED" }, { path: "right.test.mjs", changeType: "DELETED" }, { path: "extra.test.mjs", changeType: "ADDED" }],
  };
  writeFileSync(join(dir, "gh"), '#!/bin/sh\ncat "$PR_DATA"\n', { mode: 0o755 });
  const command = readFileSync("template/.agents/skills/merge/SKILL.md", "utf8")
    .match(/node scripts\/harness\/pr-check\.mjs --pr <n> --merge(?: --head-commit <sha>)?/)[0];
  const check = (options = {}) => {
    const data = join(dir, "pr.json");
    writeFileSync(data, JSON.stringify({ ...pr, ...options }));
    return spawnSync(process.execPath, command.replace("<n>", "1").replace("<sha>", options.headRefOid ?? headRefOid).split(" ").slice(1), {
      cwd: app, encoding: "utf8", env: { ...process.env, PATH: dir + ":" + process.env.PATH, PR_DATA: data },
    });
  };
  const gate = () => execFileSync(process.execPath, ["scripts/harness/gate.mjs", "pr"], { cwd: app, encoding: "utf8" });
  return { git, app, check, gate, pr, block, ready };
}

test("a post-merge pause follows the target across linked worktrees until a successful retry", t => {
  const { git, app, gate, check, pr, ready } = fixture(t, { verify: true });
  const sibling = join(app, "..", "sibling");
  const release = "release/2026-12-23";
  git("push", "-q", "origin", "main:refs/heads/" + release);
  git("worktree", "add", "-q", "--detach", sibling, pr.baseRefOid);
  const handoff = target => spawnSync(process.execPath, ["scripts/harness/handoff.mjs", target, pr.baseRefOid],
    { cwd: sibling, encoding: "utf8" });
  gate();
  assert.equal(handoff(release).status, 1);
  assert.equal(check().status, 0);
  assert.equal(handoff("main").status, 1);
  gate();
  const paused = check();
  assert.notEqual(paused.status, 0);
  assert.match(paused.stderr, /paused.*main/i);
  assert.ok(paused.stderr.includes(pr.baseRefOid));
  writeFileSync(ready, "");
  assert.equal(handoff("main").status, 0);
  const retried = check();
  assert.equal(retried.status, 0, retried.stderr);
});

test("the merge hook rejects branch deletion before the handoff", t => {
  const { app, gate, check, pr } = fixture(t);
  gate();
  assert.equal(check().status, 0);
  const dir = join(app, "..");
  for (const flag of ["--delete-branch", "-d"]) {
    const command = `gh pr merge 1 --merge --match-head-commit ${pr.headRefOid} ${flag}`;
    const result = spawnSync(process.execPath, ["scripts/harness/hooks/guard-bash.mjs"], {
      cwd: app, encoding: "utf8", env: { ...process.env, PATH: dir + ":" + process.env.PATH, PR_DATA: join(dir, "pr.json") },
      input: JSON.stringify({ tool_name: "Bash", tool_input: { command }, cwd: app }),
    });
    assert.equal(result.status, 2, result.stderr);
    assert.match(result.stderr, /not allowed|handoff/i);
  }
});

test("the documented merge command checks gate evidence and changed and deleted tests", (t) => {
  const { check, gate, pr } = fixture(t);
  assert.match(check().stderr, /gate/i);
  gate();
  const result = check();
  assert.equal(result.status, 0, result.stderr);
  assert.match(check({ body: pr.body.replace("Fixes #12", "Part of #12, Fixes #12") }).stderr, /Issues/);
  for (const name of ["left", "right"]) {
    assert.match(check({ body: pr.body.replace(name + ".test.mjs", "unrelated.test.mjs") }).stderr, new RegExp(name + ".test.mjs"));
  }
  assert.match(check({ baseRefOid: head }).stderr, /base|target/i);
});

test("only a trusted target review check can carry a review onto the new head", (t) => {
  const { git, app, pr, gate, block, check } = fixture(t);
  git("switch", "-q", "main");
  writeFileSync(join(app, "other.txt"), "unrelated work");
  git("add", ".");
  git("commit", "-qm", "unrelated");
  git("push", "-q", "origin", "main");
  const baseRefOid = git("rev-parse", "HEAD");
  git("switch", "-q", "fix/check-total");
  assert.match(check().stderr, /target|base/i);
  git("merge", "-q", "--no-edit", "main");
  gate();
  const headRefOid = git("rev-parse", "HEAD");
  const text = body(headRefOid, { block, review: "carried from " + pr.headRefOid });
  const valid = check({ baseRefOid, headRefOid, body: text });
  assert.equal(valid.status, 0, valid.stderr);
  writeFileSync(join(app, "scripts/harness/review-still-valid.mjs"), 'console.log("review still valid")');
  const stale = check({ baseRefOid, headRefOid, body: text.replace(pr.headRefOid, pr.baseRefOid) });
  assert.match(stale.stderr, /Review/);
});

test("only an owner-only PR may report failed checks, and an agent cannot merge it", () => {
  const failure = body(head, { needs: "For commit: " + head + "\n- [ ] Alex merges: the release" })
    .replace("passed on", "failed on").replace("clean on", "failed on");
  assert.deepEqual(checkBody(failure, { owner }).problems, []);
  assert.match(checkBody(failure.replace("Alex merges:", "Review:"), { owner }).problems.join(), /Gate/);
  assert.match(decision({ text: failure.replace("[ ]", "[x]") }), /Gate/);
  assert.match(decision({ info: {} }), /Gate/);
});

test("the merge check reads the PR target's configuration before the proposed changes", (t) => {
  const { check, gate, git, app, pr, block } = fixture(t);
  writeFileSync(join(app, "harness.config.json"), JSON.stringify({ owner: "Another owner", gate: { pr: [{ name: "check", run: "node -e 0" }] } }));
  git("add", ".");
  git("commit", "-qm", "change project owner");
  gate();
  const headRefOid = git("rev-parse", "HEAD");
  const text = body(headRefOid, { block, needs: "For commit: " + headRefOid + "\n- [x] Read and approve: owner change" });
  const files = [...pr.files, { path: "harness.config.json", changeType: "MODIFIED" }];
  const result = check({ headRefOid, files, body: text });
  assert.equal(result.status, 0, result.stderr);
  const wrongOwner = check({ headRefOid, files, body: text.replace("Alex", "Another owner") });
  assert.match(wrongOwner.stderr, /Needs Alex/);
});

test("an explicit --base must resolve and match the task target", (t) => {
  const { app, git, pr } = fixture(t);
  git("branch", "feat/other-task", "main");
  const file = join(app, "body.md");
  writeFileSync(file, pr.body);
  const check = (target) => spawnSync(process.execPath,
    ["scripts/harness/pr-check.mjs", "--body-file", file, "--base", target], { cwd: app, encoding: "utf8" });
  assert.equal(check("main").status, 0);
  assert.match(check("missing").stderr, /target/);
  assert.match(check("feat/other-task").stderr, /target/);
});

test("the full merge diff includes both sides of a rename when checking sensitive paths", t => {
  const { git, gate, check, block } = fixture(t);
  git("mv", "prices.csv", "catalogue.csv");
  git("commit", "-qm", "Move prices");
  const headRefOid = git("rev-parse", "HEAD");
  gate();
  const files = [{ path: "catalogue.csv", changeType: "RENAMED" }];
  const result = check({ files, headRefOid, body: body(headRefOid, { block }) });
  assert.match(result.stderr, /high-risk paths.*prices\.csv/);
  const needs = "For commit: " + headRefOid + "\n- [x] Read and approve: renamed prices";
  const approved = check({ files, headRefOid, body: body(headRefOid, { block, needs }) });
  assert.equal(approved.status, 0, approved.stderr);
});

test("a declared regression prevents an agent merge", () => {
  const block = "TEST-CHANGE: REGRESSION\n  test/total.mjs\n  The product returns the wrong total.";
  assert.match(decision({ text: body(head, { block }) }), /REGRESSION/);
});

test("the GitHub format job checks target policy, test declarations and the current revision", (t) => {
  const { app, pr } = fixture(t);
  const event = join(app, "event.json");
  const check = (text) => {
    writeFileSync(event, JSON.stringify({ pull_request: {
      body: text, base: { sha: pr.baseRefOid, ref: "main" }, head: { sha: pr.headRefOid, ref: pr.headRefName },
    } }));
    return spawnSync(process.execPath, [join(process.cwd(), "scripts/check-pr.mjs"), "--event", event],
      { cwd: app, encoding: "utf8" });
  };
  const valid = check(pr.body);
  assert.equal(valid.status, 0, valid.stderr);
  assert.match(check(pr.body.replace("Fixes #12", "None")).stderr, /Issues/);
  assert.match(check(pr.body.replace("Needs Alex", "Needs the owner")).stderr, /Needs Alex/);
  assert.match(check(pr.body.replace("right.test.mjs", "other.test.mjs")).stderr, /right.test.mjs/);
  assert.match(check(pr.body.replace("passed on " + pr.headRefOid, "passed on " + base)).stderr, /Gate/);
  assert.match(check(pr.body.replace("clean on " + pr.headRefOid, "clean on " + base)).stderr, /Review/);
  const approved = pr.body.replace("## Needs Alex\nNone", "## Needs Alex\nFor commit: " + pr.headRefOid + "\n- [x] Check the total");
  assert.equal(check(approved).status, 0);
  assert.match(check(approved.replace("For commit: " + pr.headRefOid, "For commit: " + base)).stderr, /For commit/);
  assert.equal(check(null).status, 1);
});
