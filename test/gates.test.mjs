import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import * as detection from "../lib/detect.mjs";

const setup = fileURLToPath(new URL("../setup.mjs", import.meta.url));
const env = { ...process.env, GIT_AUTHOR_NAME: "Test", GIT_AUTHOR_EMAIL: "test@example.com",
  GIT_COMMITTER_NAME: "Test", GIT_COMMITTER_EMAIL: "test@example.com", PYTHONDONTWRITEBYTECODE: "1" };
// Fixture hooks must check their own branch, independent of the outer CI job.
delete env.GITHUB_HEAD_REF;
delete env.BRANCH_NAME;

for (const name of ["GIT_DIR", "GIT_INDEX_FILE", "GIT_WORK_TREE", "NODE_TEST_CONTEXT", "GATE_BASE"]) delete env[name];

function project(t, pkg = {}, files = {}, gate = {}) {
  const dir = mkdtempSync(join(tmpdir(), "cairn-gates-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const cwd = join(dir, "app");
  mkdirSync(cwd);
  const write = (file, text) => writeFileSync(join(cwd, file), text);
  const git = (...args) => execFileSync("git", args, { cwd, env, encoding: "utf8", stdio: "pipe" }).trim();
  const node = (...args) => spawnSync(process.execPath, args, { cwd, env, encoding: "utf8" });
  const check = (mode) => node("scripts/harness/gate.mjs", mode);
  const commit = () => {
    git("add", "-A");
    git("commit", "-qm", "fixture");
    return git("rev-parse", "HEAD");
  };
  write("package.json", JSON.stringify(pkg));
  for (const [path, text] of Object.entries(files)) write(path, text);
  git("init", "-q", "-b", "main");
  const result = node(setup, "--yes", "--flow", "trunk");
  assert.equal(result.status, 0, result.stderr);
  const config = JSON.parse(readFileSync(join(cwd, "harness.config.json"), "utf8"));
  Object.assign(config.gate, gate);
  write("harness.config.json", JSON.stringify(config));
  const base = commit();
  git("clone", "--quiet", "--bare", ".", join(dir, "origin.git"));
  git("remote", "add", "origin", join(dir, "origin.git"));
  git("switch", "-qc", "feat/order-totals");
  return { cwd, node, write, git, commit, base, check, config };
}

test("a filtered PR runs no checks and earns no pass, even with a live local origin", (t) => {
  const { cwd, write, git, commit, check } = project(t, { devDependencies: { vitest: "1" } }, {}, {
    prePush: [{ name: "independent", run: "node -e 'process.exit(1)'" }],
  });
  write("notes.md", "Only documentation.");
  const head = commit();
  const result = check("pr");
  assert.equal(result.status, 1, result.stdout);
  assert.match(result.stderr, /ran no checks/i);
  assert.doesNotMatch(result.stdout, /PASSED/);
  assert.equal(existsSync(join(cwd, ".git/harness/gate-pass")), false);
  assert.equal(existsSync(join(cwd, ".git/harness/gate-evidence", head + ".json")), false);
  assert.throws(() => git("push", "-q", "origin", "HEAD"), /independent failed/);
});

test("Vitest detects TypeScript modules and CommonJS sources", (t) => {
  const { config } = project(t, { devDependencies: { vitest: "1" } });
  assert.match(config.gate.pr[0].run, /vitest related --run/);
  assert.doesNotMatch(config.gate.pr[0].run, /--passWithNoTests/);
  const matcher = new RegExp(config.gate.pr[0].files);
  for (const source of ["index.mts", "index.cts"]) assert.match(source, matcher);
});

test("a matching pass skips only equivalent push commands and is invalidated before a failed rerun", (t) => {
  const common = { name: "syntax", run: "node --check index.js" };
  const { cwd, base, write, commit, check } = project(t, {}, {}, {
    pr: [common], prePush: [common, { name: "extra", run: "node -e 'process.exit(1)'" }],
  });
  write("index.js", "const n = 1;");
  const head = commit();
  const evidence = join(cwd, ".git/harness/gate-evidence", head + ".json");
  const run = check("pr");
  assert.equal(run.status, 0, run.stderr);
  const result = JSON.parse(readFileSync(evidence));
  assert.deepEqual([result.head, result.target, result.base], [head, "main", base]);
  const push = spawnSync("git", ["push", "-q", "origin", "HEAD"], { cwd, env, encoding: "utf8" });
  assert.notEqual(push.status, 0);
  assert.match(push.stderr, /extra failed/);
  assert.doesNotMatch(push.stdout + push.stderr, /▶ syntax/);
  write("index.js", "const n = ;");
  assert.equal(check("pr").status, 1);
  assert.equal(existsSync(evidence), false);
  assert.ok(!readFileSync(join(cwd, ".git/harness/gate-pass"), "utf8").includes(head));
});

test("a separate file-scoped check still runs during push", (t) => {
  const { git, write, check, commit } = project(t, {}, {}, {
    pr: [{ name: "package", run: "node -p 'require(\"./package.json\").name'" }],
    prePush: [{ name: "check files", run: "node --check {files}", files: "\\.js$" }],
  });
  write("index.js", "const n = ;");
  commit();
  assert.equal(check("pr").status, 0);
  assert.throws(() => git("push", "-q", "origin", "HEAD"), /check files failed/);
});

test("a mixed project's Node and Python checks both gate pull requests and releases", (t) => {
  const testFile = (expected) => `import unittest
class TestTotals(unittest.TestCase):
    def test_sum(self): self.assertEqual(2 + 2, ${expected})
`;
  const { cwd, write, check, config } = project(t, { scripts: { build: "node --check index.js" } }, {
    "index.js": "const n = 1;", "test_totals.py": testFile(5),
  });
  for (const mode of ["pr", "release"]) {
    const result = check(mode);
    assert.equal(result.status, 1, result.stdout);
    assert.match(result.stderr, /AssertionError/);
  }
  write("test_totals.py", testFile(4));
  write("index.js", "const n = ;");
  for (const mode of ["pr", "release"]) assert.equal(check(mode).status, 1);
  write("index.js", "const n = 1;");
  assert.equal(check("release").status, 0);
  const detected = detection.detect(cwd);
  const report = detection.describeChecks(detected, config.gate);
  assert.match(report, /node .*npm run build/is);
  assert.match(report, /python.*python3 -m unittest/is);
  const customised = { pr: [{ run: "my-custom-check" }], release: [] };
  const actual = detection.describeChecks(detected, customised);
  assert.match(actual, /my-custom-check/);
  assert.doesNotMatch(actual, /npm run build/);
  assert.match(actual, /no .*python|python.*no /i);
});

test("prove-red keeps file arguments intact and separates setup failures from assertion failures", (t) => {
  const { node, write } = project(t);
  const file = "my test.mjs";
  const prove = (...command) => node("scripts/harness/prove-red.mjs", file, "--", ...command);
  const testWith = (assertion) => write(file, `import test from "node:test";
import assert from "node:assert/strict";
test("a total", () => { ${assertion} });
`);
  testWith("assert.equal(2 + 2, 4)");
  assert.equal(prove("node", "--test", file).status, 1);
  assert.equal(prove("missing-cairn-runner").status, 2);
  assert.equal(prove("node", "--test", "missing.test.mjs").status, 2);
  testWith("throw new Error('setup failed')");
  assert.equal(prove("node", "--test", file).status, 2);
  testWith("assert.equal(2 + 2, 5)");
  const failure = prove("node", "--test", file);
  assert.equal(failure.status, 0, failure.stderr + failure.stdout);
  assert.match(failure.stdout, /RED:/);
  const custom = (expected) => node("scripts/harness/prove-red.mjs", "--expect-failure", expected, file,
    "--", "node", "-e", "console.error('Total expected 5 but got 4'); process.exit(1)");
  assert.equal(custom("Total expected 5 but got 4").status, 0);
  assert.equal(custom("Different failure").status, 2);
  assert.equal(node("scripts/harness/prove-red.mjs", "--expect-failure", "left = 4, right = 5", file,
    "--", "node", "-e", "console.error('left = 4, right = 5'); process.exit(101)").status, 0);
});

test("prove-red treats a failed Node test hook as inconclusive even when its assertion matches", (t) => {
  const { node, write } = project(t);
  const file = "total.test.mjs";
  write(file, `import test, { before } from "node:test";
import assert from "node:assert/strict";
before(() => assert.equal(1, 2, "fixture mismatch"));
test("the order total", () => assert.equal(2 + 2, 4));
`);
  for (const flags of [[], ["--expect-failure", "fixture mismatch"]]) {
    const result = node("scripts/harness/prove-red.mjs", ...flags, file, "--", "node", "--test", file);
    assert.equal(result.status, 2, result.stdout + result.stderr);
    assert.match(result.stderr, /INCONCLUSIVE: .*hook/i);
    assert.doesNotMatch(result.stdout, /^RED:/m);
  }
});

test("--catch-up checks the configuration brought in by the merge before recording evidence", (t) => {
  const { cwd, write, node, git, commit, config } = project(t, {}, {}, {
    pr: [{ name: "old", run: "node -e 0" }],
  });
  write("total.js", "const total = 4;");
  commit();
  git("switch", "-q", "main");
  config.gate.pr = [{ name: "new", run: "node -e 'process.exit(1)'" }];
  write("harness.config.json", JSON.stringify(config));
  commit();
  git("push", "-q", "origin", "main");
  git("switch", "-q", "feat/order-totals");
  const result = node("scripts/harness/gate.mjs", "pr", "--catch-up");
  assert.equal(result.status, 1, result.stdout);
  assert.match(result.stderr, /FAILED at: new/);
  const head = git("rev-parse", "HEAD");
  assert.equal(existsSync(join(cwd, ".git/harness/gate-evidence", head + ".json")), false);
});
