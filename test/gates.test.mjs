import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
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

function project(t, pkg = {}, files = {}, gate = {}, checkSelection) {
  const dir = mkdtempSync(join(tmpdir(), "cairn-gates-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const cwd = join(dir, "app");
  mkdirSync(cwd);
  const write = (file, text) => {
    mkdirSync(dirname(join(cwd, file)), { recursive: true });
    writeFileSync(join(cwd, file), text);
  };
  const git = (...args) => execFileSync("git", args, { cwd, env, encoding: "utf8", stdio: "pipe" }).trim();
  const node = (...args) => spawnSync(process.execPath, args, { cwd, env, encoding: "utf8" });
  const check = (...args) => node("scripts/harness/gate.mjs", ...args);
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
  if (checkSelection) config.checkSelection = checkSelection;
  // Use the installer's formatting so an update alone doesn't change the shared configuration.
  write("harness.config.json", JSON.stringify(config, null, 2) + "\n");
  const base = commit();
  git("clone", "--quiet", "--bare", ".", join(dir, "origin.git"));
  git("remote", "add", "origin", join(dir, "origin.git"));
  git("switch", "-qc", "feat/order-totals");
  return { cwd, node, write, git, commit, base, check, config };
}

const decisions = result => result.stdout.split("\n").filter(line => /^(RUN|INAPPLICABLE) /.test(line));

test("check selection 1. Preview a capture CLI without running commands or changing a pass", (t) => {
  const { cwd, write, git, commit, check } = project(t, { devDependencies: { playwright: "1" } }, {}, {
    pr: [{ name: "capture", run: "echo invoked >> .git/calls" }],
  });
  write("cli.js", "const capture = true;");
  const head = commit();
  const preview = check("pr", "--preview", "--catch-up");
  assert.equal(preview.status, 0, preview.stderr);
  assert.equal(existsSync(join(cwd, ".git/calls")), false);
  assert.equal(existsSync(join(cwd, ".git/FETCH_HEAD")), false);
  assert.match(preview.stdout, /web.*no evidence/i);
  assert.doesNotMatch(preview.stdout, /PASSED|Review .*web/);
  const run = check("pr");
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(decisions(preview), decisions(run));
  const read = file => readFileSync(join(cwd, ".git", file), "utf8");
  const state = () => [read("calls"), read("harness/gate-pass"), read("harness/gate-evidence/" + head + ".json")];
  const before = state();
  assert.equal(before[0], "invoked\n");
  assert.equal(check("pr", "--preview").status, 0);
  assert.deepEqual(state(), before);
  assert.equal(git("status", "--porcelain"), "");
});

test("check selection 2. Keep project policy on update, show evidence and honor opt-outs", (t) => {
  const { cwd, node, write, config, check } = project(t, {}, {
    "apps/web/package.json": "{}", "apps/web/src/main.tsx": "", "apps/api/pyproject.toml": "",
  }, { pr: [
    { name: "custom", run: "echo existing" },
    { name: "frontend", component: "apps/web", capability: "web", run: "echo web" },
    { name: "database", component: "apps/api", capability: "migrations", run: "exit 1" },
    { name: "backend", component: "apps/api", run: "echo api" },
  ] }, { components: { "apps/web": { web: true }, "apps/api": { migrations: false } } });
  write("apps/api/migrations/001.sql", "");
  for (const args of [["--dry-run"], [], []]) {
    const update = node(setup, "--yes", "--update", ...args);
    assert.equal(update.status, 0, update.stderr);
    assert.match(update.stdout, /apps\/web\/src\/main\.tsx/);
    assert.match(update.stdout, /apps\/api\/migrations\/001\.sql/);
    const saved = JSON.parse(readFileSync(join(cwd, "harness.config.json")));
    assert.deepEqual(saved.gate, config.gate);
    assert.deepEqual(saved.checkSelection, config.checkSelection);
  }
  const preview = check("pr", "--preview");
  const run = check("pr");
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(decisions(preview), decisions(run));
  assert.match(run.stdout, /apps\/web.*web.*confirmed.*src\/main\.tsx/);
  assert.match(run.stdout, /RUN custom/);
  assert.match(run.stdout, /INAPPLICABLE frontend/);
  assert.match(run.stdout, /INAPPLICABLE database.*disabled/);
  assert.match(run.stdout, /RUN backend.*apps\/api\/migrations/);
  const release = check("release", "--preview");
  assert.match(release.stdout, /RUN frontend/);
  assert.match(release.stdout, /INAPPLICABLE database/);
  assert.deepEqual(decisions(release), decisions(check("release")));
});

test("check selection 3. Explain new capabilities, shared dependencies, unknown impact and docs", (t) => {
  const { check, write, cwd } = project(t, {}, {}, { pr: [
    { name: "docs", run: "echo docs", when: ["^docs/"] },
    { name: "store", component: "store", run: "echo store" },
    { name: "api", component: "api", run: "echo api" },
  ] }, { shared: ["^common/"] });
  for (const [path, reason] of [
    ["docs/help.md", /RUN docs.*docs\/help.md/],
    ["package-lock.json", /shared.*package-lock\.json/i],
    ["common/schema.ts", /shared.*common\/schema/i],
    ["mystery/file.bin", /unknown impact.*mystery\/file/i],
  ]) {
    write(path, "");
    const preview = check("pr", "--preview");
    const run = check("pr");
    assert.equal(run.status, 0, run.stderr);
    assert.deepEqual(decisions(preview), decisions(run));
    assert.match(run.stdout, reason);
    for (const step of ["store", "api"]) {
      assert.ok(decisions(run).some(line => line.startsWith((path.startsWith("docs/") ? "INAPPLICABLE " : "RUN ") + step)));
    }
    rmSync(join(cwd, path));
  }
  write("store/index.html", "");
  write("api/db/migrations/001.sql", "");
  const preview = check("pr", "--preview");
  assert.match(preview.stdout, /Review .*first web.*store\/index\.html/i);
  assert.match(preview.stdout, /Review .*first migration.*api\/db\/migrations\/001\.sql/i);
});

test("check selection 4. Count both sides of moves and removed paths with literal file arguments", (t) => {
  const { git, check, commit, write } = project(t, {}, { "front/index.html": "", "api/old.js": "" }, {
    pr: ["front", "api"].map(component => ({
      name: component, component, run: "printf '%s\\n' {files}", files: "\\.(html|js)$",
    })),
  });
  git("mv", "front/index.html", "api/a $&.html");
  git("rm", "api/old.js");
  commit();
  const preview = check("pr", "--preview");
  const run = check("pr");
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(decisions(preview), decisions(run));
  assert.match(preview.stdout, /RUN front.*front\/index\.html/);
  assert.match(preview.stdout, /RUN api.*api\/a \$&\.html/);
  for (const path of ["front/index.html", "api/a $&.html", "api/old.js"]) {
    assert.equal(run.stdout.split("\n").filter(line => line === path).length, 1);
  }
  write("package-lock.json", "{}");
  write("api/untracked.js", "");
  const shared = check("pr");
  assert.deepEqual(decisions(check("pr", "--preview")), decisions(shared));
  for (const path of ["front/index.html", "api/a $&.html", "api/old.js", "api/untracked.js"]) {
    assert.equal(shared.stdout.split("\n").filter(line => line === path).length, 1, path);
  }
});

test("check selection 5. Withhold merge evidence when required checks cannot verify behavior", (t) => {
  const { cwd, check, write, commit } = project(t, {}, {}, { pr: [
    { name: "lint", run: "echo lint" },
    { name: "docs", run: "echo docs", when: ["^docs/"] },
    { name: "suite", requireTests: true, run: "sh .git/suite.sh" },
    { name: "build", run: "echo compiled" },
  ] });
  write("index.js", "");
  const head = commit();
  const receipt = join(cwd, ".git/harness/gate-evidence", head + ".json");
  for (const command of ["missing-cairn-program", "exit 75", "echo CAIRN_TESTS=0", "echo '# tests 0'", "echo nothing", "exit 1"]) {
    // Change only the external runner's response. Every run checks the same clean commit.
    write(".git/suite.sh", "echo CAIRN_TESTS=2");
    assert.equal(check("pr").status, 0);
    assert.ok(existsSync(receipt));
    write(".git/suite.sh", command);
    const failed = check("pr");
    assert.equal(failed.status, 1, command);
    assert.match(failed.stdout, /passed.*lint/);
    assert.match(failed.stdout, /INAPPLICABLE docs/);
    assert.match(failed.stdout, command === "exit 1" ? /failed.*suite/ : /unverified.*suite/);
    assert.match(failed.stdout, /unverified.*build/);
    assert.equal(existsSync(receipt), false);
  }
});

test("check selection 6. Reassign files when a nested package disappears", (t) => {
  const { git, check, write } = project(t, {}, {
    "api/package.json": "{}", "api/db/package.json": "{}", "api/db/migrations/001.sql": "",
  }, { pr: [
    { name: "general", run: "echo lint" },
    { name: "api", component: "api", when: ["\\.sql$"], run: "echo {files}", files: "\\.sql$" },
  ] });
  git("rm", "api/db/package.json");
  write("api/db/migrations/001.sql", "select 1;");
  const preview = check("pr", "--preview");
  assert.match(preview.stdout, /RUN api.*api\/db\/migrations\/001.sql/);
  assert.deepEqual(decisions(preview), decisions(check("pr")));
});

test("check selection 7. Refuse an outdated preview without merging, even with catch-up", (t) => {
  const { git, check, write, commit } = project(t, {}, {}, { pr: [{ name: "one", run: "echo executed" }] });
  write("feature.js", "");
  const before = commit();
  git("switch", "-q", "main");
  write("addition.js", "");
  commit();
  git("push", "-q", "origin", "main");
  git("switch", "-q", "feat/order-totals");
  const result = check("pr", "--catch-up", "--preview");
  assert.equal(result.status, 1);
  assert.match(result.stderr, /newest origin\/main/);
  assert.equal(git("rev-parse", "HEAD"), before);
});

test("check selection 8. Limit a component's pre-commit file arguments to staged paths", (t) => {
  const { cwd, git, check, write } = project(t, {}, { "app/untouched.js": "", "app/change.js": "" }, {
    preCommit: [{ name: "lint", component: "app", run: "printf '%s\\n' {files} > .git/lint-files", files: "\\.js$" }],
  });
  write("app/change.js", "const changed = true;");
  write("other/staged.js", "");
  write("package-lock.json", "{}");
  git("add", "package-lock.json", "app/change.js", "other/staged.js");
  const result = check("pre-commit");
  assert.equal(result.status, 0, result.stderr);
  assert.equal(readFileSync(join(cwd, ".git/lint-files"), "utf8"), "app/change.js\n");
});

test("check selection 9. A passing shell command cannot skip a stricter test requirement on push", (t) => {
  const command = { name: "project", run: "echo plain" };
  const { cwd, write, commit, check } = project(t, {}, {}, {
    pr: [command], prePush: [{ ...command, requireTests: true }],
  });
  write("main.js", "");
  commit();
  assert.equal(check("pr").status, 0);
  const push = spawnSync("git", ["push", "-q", "origin", "HEAD"], { cwd, env, encoding: "utf8" });
  assert.notEqual(push.status, 0);
  assert.match(push.stdout + push.stderr, /unverified project/);
});

test("check selection 10. A successful Go package with only skipped tests earns no pass", (t) => {
  const { cwd, write, commit, check } = project(t, {}, {}, { pr: [
    { name: "Go suite", requireTests: true, run: "cat .git/report" },
    { name: "build", run: "echo '0 skipped'" },
  ] });
  write("main.go", "package main");
  const head = commit();
  const receipt = join(cwd, ".git/harness/gate-evidence", head + ".json");
  for (const status of ["SKIP", "PASS", "SKIP"]) {
    write(".git/report", "=== RUN   TestFoo\n--- " + status + ": TestFoo (0.00s)\nPASS\nok\texample/tool\t0.001s\n");
    const result = check("pr");
    assert.equal(result.status, status === "PASS" ? 0 : 1, result.stdout);
    assert.equal(existsSync(receipt), status === "PASS");
    assert.match(result.stdout, status === "PASS" ? /passed build/ : /unverified Go suite/);
  }
});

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
