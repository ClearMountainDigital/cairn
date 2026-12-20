// End-to-end tests: install the harness into throwaway projects and drive every script.
// Run: npm test   (node --test test/)
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SETUP = join(ROOT, "setup.mjs");
const work = mkdtempSync(join(tmpdir(), "harness-test-"));
after(() => rmSync(work, { recursive: true, force: true }));

const env = { ...process.env, GIT_AUTHOR_NAME: "T", GIT_AUTHOR_EMAIL: "t@e.x", GIT_COMMITTER_NAME: "T", GIT_COMMITTER_EMAIL: "t@e.x" };
// Fixture hooks must check their own branch, independent of the outer CI job.
delete env.GITHUB_HEAD_REF;
delete env.BRANCH_NAME;
delete env.NODE_TEST_CONTEXT; // the projects run node --test themselves
for (const k of Object.keys(env)) if (k.startsWith("GIT_DIR") || k === "GIT_INDEX_FILE" || k === "GIT_WORK_TREE") delete env[k];
const sh = (cwd, cmd, args, opts = {}) => spawnSync(cmd, args, { cwd, env, encoding: "utf8", ...opts });
const git = (cwd, ...args) => execFileSync("git", args, { cwd, env, encoding: "utf8" }).trim();
const node = (cwd, ...args) => sh(cwd, process.execPath, args);

/** A project with an origin, a passing test, and (release flow) a release branch. */
function makeProject(name, { flow = "release", files = {} } = {}) {
  const dir = join(work, name);
  mkdirSync(dir);
  git(dir, "init", "-q", "--bare", "origin.git");
  const app = join(dir, "app");
  mkdirSync(join(app, "test"), { recursive: true });
  writeFileSync(join(app, "package.json"), JSON.stringify({ name, scripts: { typecheck: "node -e 0", lint: "node -e 0", test: "node --test" } }, null, 2));
  writeFileSync(join(app, "add.mjs"), "export const add = (a, b) => a + b;\n");
  writeFileSync(join(app, "test/add.test.mjs"), 'import t from "node:test"; import a from "node:assert"; import { add } from "../add.mjs"; t("adds", () => a.equal(add(2, 2), 4));\n');
  for (const [f, c] of Object.entries(files)) {
    mkdirSync(dirname(join(app, f)), { recursive: true });
    writeFileSync(join(app, f), c);
  }
  git(app, "init", "-q", "-b", "main");
  git(app, "add", "-A");
  git(app, "commit", "-qm", "init");
  git(app, "remote", "add", "origin", join(dir, "origin.git"));
  git(app, "push", "-q", "origin", "main");
  if (flow === "release") git(app, "push", "-q", "origin", "main:refs/heads/release/2027-01-04");
  const r = node(app, SETUP, "--yes", "--flow", flow, "--owner", "Chris", "--name", name);
  assert.equal(r.status, 0, r.stderr + r.stdout);
  return app;
}

const GOOD_BODY = `<!-- harness-pr: 2 -->

## Summary

**Before:** The total was wrong.
**Now:** The total is right.

## Motivation & Context

Customers need the correct amount before they pay.

## Key Changes

- Correct the sum calculation.

## Proof

Screen change: no, a calculation only

## How to Test

1. \`npm test\`

**Expected result:** The sum test passes.

## Needs Chris

None

## Risk & Rollback

- **Risk:** Low, one function.
- **Undo:** Revert this PR.
- **Release steps:** None
- **Live check:** None
- **What could break:** None

## QA/QC

### Checked by machine

- PR gate passed.

### Checked by the agent

- Read the output.

## Checklist

- **Requirements and proof:** the sum test proves it.
- **Security and privacy:** None
- **Works with what users run:** yes
- **Speed:** None
- **Accessibility:** None
- **Packages:** None
- **Docs and announcement:** None
- **Known limits:** None
- **Database changes:** None
- **Issues:** Fixes #12

## Technical details

<details>
<summary>Cause, change, tests and review</summary>

**Cause:** a typo.

**Change:** fixed it.

**Tests:** one.

**Gate:** passed on abc1234.

**Review:** clean on abc1234.

</details>
`;

describe("setup", () => {
  let app;
  before(() => {
    app = makeProject("install");
  });

  test("writes every part, renders the flow, and links the skills", () => {
    for (const f of ["AGENTS.md", "CLAUDE.md", "harness.config.json", ".claude/settings.json", ".codex/hooks.json", ".githooks/pre-push", "scripts/harness/gate.mjs", ".agents/skills/release/SKILL.md", ".claude/skills/merge/SKILL.md"]) {
      assert.ok(existsSync(join(app, f)), f);
    }
    const agents = readFileSync(join(app, "AGENTS.md"), "utf8");
    assert.match(agents, /Ordinary work targets the current release branch, or `main` when no release/);
    assert.match(agents, /workspace\.mjs status/);
    assert.doesNotMatch(agents, /flow:|\{\{[A-Z_]+\}\}/);
    assert.equal(git(app, "config", "core.hooksPath"), ".githooks");
    const pkg = JSON.parse(readFileSync(join(app, "package.json"), "utf8"));
    assert.equal(pkg.scripts["gate:pr"], "node scripts/harness/gate.mjs pr --catch-up");
  });

  test("registers Claude Code permission rules, a fail-closed guard, and Codex hooks without Claude-only fields", () => {
    const claude = JSON.parse(readFileSync(join(app, ".claude/settings.json"), "utf8"));
    assert.equal(claude.$schema, "https://json.schemastore.org/claude-code-settings.json");
    for (const rule of ["Bash(git push --no-verify *)", "Bash(git commit -n *)", "Bash(git push origin main *)"]) {
      assert.ok(claude.permissions.deny.includes(rule), rule);
    }
    for (const rule of ["Bash(git status *)", "Bash(node scripts/harness/gate.mjs *)"]) assert.ok(claude.permissions.allow.includes(rule), rule);
    assert.ok(!claude.permissions.allow.some((rule) => /tag-release|capture/.test(rule)));
    const guard = claude.hooks.PreToolUse[0];
    assert.equal(guard.matcher, "Bash|Monitor");
    assert.equal(guard.hooks[0].onFailure, "block");
    assert.ok(guard.hooks[0].statusMessage);
    assert.match(claude.hooks.Stop[0].hooks[0].command, /exec node "\$f" --claude;/);
    const codex = JSON.parse(readFileSync(join(app, ".codex/hooks.json"), "utf8"));
    assert.equal(codex.permissions, undefined);
    assert.equal(codex.hooks.PreToolUse[0].matcher, "Bash");
    for (const hooks of Object.values(codex.hooks)) {
      for (const key of ["timeout", "statusMessage", "onFailure"]) assert.equal(hooks[0].hooks[0][key], undefined, key);
    }
    assert.doesNotMatch(codex.hooks.Stop[0].hooks[0].command, /--claude/);
  });

  test("installs REVIEW.md, .worktreeinclude, and a release skill only a person starts", () => {
    const review = readFileSync(join(app, "REVIEW.md"), "utf8");
    assert.match(review, /<!-- harness:start/);
    assert.match(review, /TEST-CHANGE:/);
    assert.match(readFileSync(join(app, "AGENTS.md"), "utf8"), /`REVIEW\.md`/);
    assert.match(readFileSync(join(app, ".worktreeinclude"), "utf8"), /^\.env$/m);
    assert.match(readFileSync(join(app, ".agents/skills/release/SKILL.md"), "utf8"), /^disable-model-invocation: true$/m);
    assert.match(readFileSync(join(app, ".agents/skills/release/agents/openai.yaml"), "utf8"), /allow_implicit_invocation: false/);
    assert.match(readFileSync(join(app, ".agents/skills/merge/SKILL.md"), "utf8"), /--include-pre-existing/);
  });

  test("a mixed project can run its existing checks before its first commit", () => {
    const dir = join(work, "mixed-no-remote");
    mkdirSync(dir);
    writeFileSync(join(dir, "app.py"), "print('hello')\n");
    writeFileSync(join(dir, "package.json"), JSON.stringify({
      scripts: { check: "node -e 0", "test:browser": "node -e 0" },
      devDependencies: { playwright: "1.65.1" },
    }));

    const install = node(dir, SETUP, "--target", dir, "--yes", "--python-version", "3.9");
    assert.equal(install.status, 0, install.stderr + install.stdout);
    assert.match(install.stderr, /No origin remote/);
    const workflow = readFileSync(join(dir, ".github/workflows/verify.yml"), "utf8");
    assert.match(workflow, /runs-on: ubuntu-24\.04/);
    assert.match(workflow, /python-version: '3\.9'/);
    assert.match(workflow, /actions\/checkout@v7/);
    assert.match(workflow, /actions\/setup-node@v7/);
    assert.match(workflow, /actions\/setup-python@v7/);
    assert.match(workflow, /run: npm install\n/);
    assert.match(workflow, /playwright install --with-deps chromium/);

    const result = node(dir, "scripts/harness/gate.mjs", "pr", "--catch-up");
    assert.equal(result.status, 0, result.stderr + result.stdout);
    assert.match(result.stdout, /npm run check/);
    assert.match(result.stdout, /npm run test:browser/);
    assert.match(result.stdout, /No commits yet/);
    assert.ok(!existsSync(join(dir, ".git/harness/gate-pass")));

    git(dir, "add", "-A");
    git(dir, "commit", "-qm", "baseline");
    const offline = node(dir, "scripts/harness/gate.mjs", "pr");
    assert.equal(offline.status, 0, offline.stderr + offline.stdout);
    assert.match(offline.stdout, /No origin remote.*local main baseline/);
    assert.ok(!existsSync(join(dir, ".git/harness/gate-pass")));
  });

  test("a standard library Python project needs neither pip nor pytest", () => {
    const dir = join(work, "python-standard-library");
    mkdirSync(join(dir, "tests"), { recursive: true });
    writeFileSync(join(dir, "tests/test_example.py"), "import unittest\nclass Example(unittest.TestCase):\n    def test_sum(self):\n        self.assertEqual(1 + 1, 2)\n");
    const install = node(dir, SETUP, "--yes", "--ci-runner", "ubuntu-22.04");
    assert.equal(install.status, 0, install.stderr + install.stdout);
    const workflow = readFileSync(join(dir, ".github/workflows/verify.yml"), "utf8");
    assert.match(workflow, /runs-on: ubuntu-22\.04/);
    assert.match(workflow, /setup-python/);
    assert.doesNotMatch(workflow, /pip install|npm install|npm ci/);
    const result = node(dir, "scripts/harness/gate.mjs", "release");
    assert.equal(result.status, 0, result.stderr + result.stdout);
    assert.match(result.stderr, /Ran 1 test/);
  });

  test("setup leaves an existing Git hook path active", () => {
    const dir = join(work, "existing-git-hooks");
    mkdirSync(dir);
    git(dir, "init", "-q", "-b", "main");
    git(dir, "config", "core.hooksPath", "my-hooks");
    const preview = node(dir, SETUP, "--yes", "--dry-run");
    assert.equal(preview.status, 0, preview.stderr);
    assert.match(preview.stderr, /Existing Git hooks are active at my-hooks/);
    assert.ok(!existsSync(join(dir, "AGENTS.md")));
    const install = node(dir, SETUP, "--yes");
    assert.equal(install.status, 0, install.stderr + install.stdout);
    assert.equal(git(dir, "config", "core.hooksPath"), "my-hooks");
    assert.match(install.stderr, /Existing Git hooks are active at my-hooks/);
    assert.equal(preview.stdout.replace("  (dry run: nothing written)", ""), install.stdout);
    assert.equal(preview.stderr, install.stderr);
  });

  test("a fresh preview includes Git initialization and hook registration without writing", () => {
    const dir = join(work, "fresh-preview");
    mkdirSync(dir);
    const preview = node(dir, SETUP, "--yes", "--dry-run");
    assert.equal(preview.status, 0, preview.stderr);
    assert.match(preview.stdout, /\(git init\)/);
    assert.match(preview.stdout, /\(set core\.hooksPath to \.githooks\)/);
    for (const file of [".git", ".githooks", ".claude/skills", "AGENTS.md", "harness.config.json"]) {
      assert.ok(!existsSync(join(dir, file)), file);
    }
    const install = node(dir, SETUP, "--yes");
    assert.equal(install.status, 0, install.stderr);
    assert.equal(preview.stdout.replace("  (dry run: nothing written)", ""), install.stdout);
    assert.equal(git(dir, "config", "--local", "core.hooksPath"), ".githooks");
  });

  test("invalid hook settings stop setup before any writes", () => {
    const dir = join(work, "invalid-hook-settings");
    mkdirSync(join(dir, ".codex"), { recursive: true });
    const settings = join(dir, ".codex/hooks.json");
    for (const invalid of ["{invalid", '{"hooks": 1}']) {
      writeFileSync(settings, invalid);
      for (const flags of [["--dry-run"], []]) {
        const result = node(dir, SETUP, "--yes", ...flags);
        assert.equal(result.status, 1, result.stderr);
        assert.match(result.stderr, /\.codex\/hooks\.json/);
        for (const file of [".git", "AGENTS.md", "harness.config.json", ".claude/settings.json"]) {
          assert.ok(!existsSync(join(dir, file)), file);
        }
        assert.equal(readFileSync(settings, "utf8"), invalid);
      }
    }
    writeFileSync(settings, "{}");
    const retry = node(dir, SETUP, "--yes");
    assert.equal(retry.status, 0, retry.stderr);
    assert.ok(existsSync(join(dir, "harness.config.json")));
  });

  test("setup previews and preserves active hooks copied from Git templates", () => {
    const dir = join(work, "project-with-git-template");
    const template = join(work, "git-template");
    mkdirSync(dir);
    mkdirSync(join(template, "hooks"), { recursive: true });
    writeFileSync(join(template, "hooks/pre-commit"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
    const setup = (...flags) => sh(dir, process.execPath, [SETUP, "--yes", ...flags], {
      env: { ...env, GIT_TEMPLATE_DIR: template },
    });
    const preview = setup("--dry-run");
    assert.equal(preview.status, 0, preview.stderr);
    assert.match(preview.stderr, /Existing Git hooks are active at \.git\/hooks/);
    assert.doesNotMatch(preview.stdout, /set core\.hooksPath/);
    assert.ok(!existsSync(join(dir, ".git")));
    const install = setup();
    assert.equal(install.status, 0, install.stderr);
    assert.equal(install.stderr, preview.stderr);
    assert.ok(existsSync(join(dir, ".git/hooks/pre-commit")));
    assert.equal(sh(dir, "git", ["config", "--local", "--get", "core.hooksPath"]).status, 1);
  });

  test("setup identifies an apply failure and can finish on a rerun", () => {
    const dir = join(work, "retry-setup");
    mkdirSync(dir);
    const rules = join(dir, "AGENTS.md");
    symlinkSync(join(dir, "missing", "rules.md"), rules);
    const first = node(dir, SETUP, "--yes");
    assert.equal(first.status, 1, first.stderr);
    assert.match(first.stderr, /Could not complete AGENTS\.md/);
    const installedHook = join(dir, ".githooks/pre-commit");
    const hook = readFileSync(installedHook, "utf8");
    assert.ok(!existsSync(join(dir, "harness.config.json")));
    rmSync(rules);
    const retry = node(dir, SETUP, "--yes");
    assert.equal(retry.status, 0, retry.stderr);
    assert.ok(existsSync(join(dir, "harness.config.json")));
    assert.equal(readFileSync(installedHook, "utf8"), hook);
    assert.equal(git(dir, "config", "--local", "core.hooksPath"), ".githooks");
  });

  test("setup uses the existing default branch in a local repository", () => {
    const dir = join(work, "local-default");
    mkdirSync(dir);
    git(dir, "init", "-q", "-b", "develop");
    const install = node(dir, SETUP, "--yes");
    assert.equal(install.status, 0, install.stderr + install.stdout);
    assert.equal(JSON.parse(readFileSync(join(dir, "harness.config.json"), "utf8")).defaultBranch, "develop");
  });

  test("setup in a subdirectory leaves the enclosing checkout alone", () => {
    const dir = join(work, "enclosing");
    const child = join(dir, "packages", "app");
    mkdirSync(child, { recursive: true });
    git(dir, "init", "-q", "-b", "main");
    const install = node(child, SETUP, "--yes");
    assert.equal(install.status, 1, install.stderr + install.stdout);
    assert.match(install.stderr, /run setup at the checkout root/i);
    assert.equal(sh(dir, "git", ["config", "--get", "core.hooksPath"]).status, 1);
    assert.ok(!existsSync(join(child, "harness.config.json")));
  });

  test("upgrading keeps a project's customized verify workflow", () => {
    const dir = makeProject("custom-workflow", { flow: "trunk" });
    const path = join(dir, ".github/workflows/verify.yml");
    const custom = readFileSync(path, "utf8").replace("ubuntu-latest", "ubuntu-22.04")
      .replace("ubuntu-24.04", "ubuntu-22.04");
    writeFileSync(path, custom);
    const update = node(dir, SETUP, "--yes", "--update");
    assert.equal(update.status, 0, update.stderr + update.stdout);
    assert.equal(readFileSync(path, "utf8"), custom);
  });

  test("a second run with --update changes nothing", () => {
    const r = node(app, SETUP, "--yes", "--update");
    assert.equal(r.status, 0, r.stderr);
    assert.doesNotMatch(r.stdout, /Updated:/);
  });

  test("keeps a project's own AGENTS.md and hooks, adding the harness beside them", () => {
    const dir = join(work, "existing");
    mkdirSync(join(dir, ".claude"), { recursive: true });
    git(dir, "init", "-q", "-b", "main");
    writeFileSync(join(dir, "AGENTS.md"), "# Mine\n\nKeep this line.\n");
    writeFileSync(join(dir, "CLAUDE.md"), "My Claude notes.\n");
    writeFileSync(join(dir, ".claude/settings.json"), JSON.stringify({ model: "opus", permissions: { allow: ["Bash(make *)"], deny: ["Bash(git status *)"] }, hooks: { Stop: [{ hooks: [{ type: "command", command: "echo mine" }] }] } }));
    writeFileSync(join(dir, ".worktreeinclude"), "node_modules\n");
    writeFileSync(join(dir, "REVIEW.md"), "# Review\n\nCheck the money maths.\n");
    const r = node(dir, SETUP, "--yes", "--owner", "Chris");
    assert.equal(r.status, 0, r.stderr);
    const agents = readFileSync(join(dir, "AGENTS.md"), "utf8");
    assert.match(agents, /Keep this line\./);
    assert.match(agents, /<!-- harness:start/);
    assert.match(readFileSync(join(dir, "CLAUDE.md"), "utf8"), /^@AGENTS\.md\n\nMy Claude notes\./);
    const settings = JSON.parse(readFileSync(join(dir, ".claude/settings.json"), "utf8"));
    assert.equal(settings.model, "opus");
    assert.equal(settings.hooks.Stop.length, 2);
    assert.equal(settings.permissions.allow[0], "Bash(make *)");
    assert.ok(settings.permissions.deny.includes("Bash(git status *)"));
    assert.equal(readFileSync(join(dir, ".worktreeinclude"), "utf8"), "node_modules\n.env\n");
    const review = readFileSync(join(dir, "REVIEW.md"), "utf8");
    assert.match(review, /Check the money maths\./);
    assert.match(review, /<!-- harness:start/);
    // Running again adds neither the harness hooks nor its rules twice.
    node(dir, SETUP, "--yes", "--update");
    const again = JSON.parse(readFileSync(join(dir, ".claude/settings.json"), "utf8"));
    assert.equal(again.hooks.PreToolUse.length, 1);
    assert.deepEqual(again.permissions, settings.permissions);
    assert.equal(readFileSync(join(dir, ".worktreeinclude"), "utf8"), "node_modules\n.env\n");
  });

  test("trunk flow leaves out the release parts", () => {
    const t = makeProject("trunk", { flow: "trunk" });
    assert.ok(!existsSync(join(t, ".agents/skills/release")));
    assert.match(readFileSync(join(t, "AGENTS.md"), "utf8"), /Every branch starts from `main`/);
    assert.equal(node(t, "scripts/harness/target-branch.mjs").stdout.trim(), "main");
  });
});

describe("branches and the gate", () => {
  let app;
  before(() => {
    app = makeProject("gate");
  });

  test("branch names", () => {
    const ok = (n) => node(app, "scripts/harness/check-branch-name.mjs", n).status === 0;
    assert.ok(ok("feat/871-supply-order-drawer"));
    assert.ok(ok("release/2027-01-04"));
    assert.ok(!ok("release/2027-02-30"));
    assert.ok(!ok("claude/fix-the-thing"));
    assert.ok(!ok("fix/codex-made-this"));
    assert.ok(!ok("feat/friendly-raman"));
    assert.ok(!ok("feat/x"));
    assert.ok(!ok("Feat/Upper-Case"));
  });

  test("the target branch", () => {
    assert.equal(node(app, "scripts/harness/target-branch.mjs").stdout.trim(), "release/2027-01-04");
    assert.equal(node(app, "scripts/harness/target-branch.mjs", "--for", "hotfix/broken-total").stdout.trim(), "main");
  });

  test("the PR gate passes, records the commit, and the pre-push hook skips its steps", () => {
    git(app, "switch", "-q", "-c", "fix/total-rounding");
    git(app, "add", "-A");
    git(app, "commit", "-qm", "harness");
    const r = node(app, "scripts/harness/gate.mjs", "pr");
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /PR gate PASSED/);
    const push = sh(app, "git", ["push", "-q", "-u", "origin", "fix/total-rounding"]);
    assert.equal(push.status, 0, push.stderr);
    assert.match(push.stdout + push.stderr, /steps are skipped/);
  });

  test("the PR gate stops when the target moved, and --catch-up merges it", () => {
    const other = join(work, "gate", "other");
    git(join(work, "gate"), "clone", "-q", "-b", "release/2027-01-04", join(work, "gate", "origin.git"), other);
    writeFileSync(join(other, "notes.txt"), "new\n");
    git(other, "add", "-A");
    git(other, "commit", "-qm", "move the target");
    git(other, "push", "-q", "origin", "HEAD:release/2027-01-04");
    const stop = node(app, "scripts/harness/gate.mjs", "pr");
    assert.equal(stop.status, 1);
    assert.match(stop.stderr, /does not hold the newest/);
    const go = node(app, "scripts/harness/gate.mjs", "pr", "--catch-up");
    assert.equal(go.status, 0, go.stdout + go.stderr);
    assert.ok(existsSync(join(app, "notes.txt")));
  });

  test("the first gate fetches a release branch before choosing its base", () => {
    const project = makeProject("fresh-release", { flow: "trunk" });
    git(project, "switch", "-qc", "fix/use-first-release");
    git(project, "add", "-A");
    git(project, "commit", "-qm", "install");
    const path = join(project, "harness.config.json");
    const config = JSON.parse(readFileSync(path, "utf8"));
    config.flow = "release";
    writeFileSync(path, JSON.stringify(config));
    git(project, "add", path);
    git(project, "commit", "-qm", "change flow");
    const origin = git(project, "remote", "get-url", "origin");
    git(origin, "branch", "release/2027-01-04", "main");
    assert.equal(sh(project, "git", ["show-ref", "--verify", "--quiet", "refs/remotes/origin/release/2027-01-04"]).status, 1);

    const result = node(project, "scripts/harness/gate.mjs", "pr");
    assert.equal(result.status, 0, result.stderr + result.stdout);
    assert.match(result.stdout, /merges into release\/2027-01-04/);
  });

  test("a release gate with no configured checks fails", () => {
    const project = makeProject("empty-gates", { flow: "trunk" });
    const path = join(project, "harness.config.json");
    const config = JSON.parse(readFileSync(path, "utf8"));
    config.gate.pr = [];
    config.gate.release = [];
    writeFileSync(path, JSON.stringify(config));
    const result = node(project, "scripts/harness/gate.mjs", "release");
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(result.stderr, /no.*checks/i);
  });

  test("a release runs file-scoped checks against tracked files", () => {
    const project = makeProject("release-files", { flow: "trunk" });
    const path = join(project, "harness.config.json");
    const config = JSON.parse(readFileSync(path, "utf8"));
    config.gate.release = [{ name: "file check", run: "printf '%s\\n' {files}", files: "^add[.]mjs$" }];
    writeFileSync(path, JSON.stringify(config));
    const result = node(project, "scripts/harness/gate.mjs", "release");
    assert.equal(result.status, 0, result.stderr + result.stdout);
    assert.match(result.stdout, /^add\.mjs$/m);

    config.gate.release[0].files = "^missing$";
    writeFileSync(path, JSON.stringify(config));
    const skipped = node(project, "scripts/harness/gate.mjs", "release");
    assert.equal(skipped.status, 1, skipped.stdout + skipped.stderr);
    assert.match(skipped.stderr, /ran no checks/i);
  });

  test("a failing step fails the gate", () => {
    const config = JSON.parse(readFileSync(join(app, "harness.config.json"), "utf8"));
    config.gate.pr.push({ name: "always fails", run: "exit 3" });
    writeFileSync(join(app, "harness.config.json"), JSON.stringify(config));
    const r = node(app, "scripts/harness/gate.mjs", "pr");
    assert.equal(r.status, 1);
    assert.match(r.stderr, /FAILED at: always fails/);
    git(app, "checkout", "harness.config.json");
  });
});

describe("pull request check", () => {
  let app;
  let file;
  before(() => {
    app = makeProject("prcheck");
    file = join(work, "body.md");
  });
  const check = (body, ...extra) => {
    writeFileSync(file, body);
    return node(app, "scripts/harness/pr-check.mjs", "--body-file", file, ...extra);
  };

  test("a good body passes", () => {
    const r = check(GOOD_BODY);
    assert.equal(r.status, 0, r.stderr);
  });

  test("hybrid sections require substantive answers in the right place", () => {
    for (const [from, to, expected] of [
      ["harness-pr: 2", "harness-pr: 1", /harness-pr: 2/],
      ["Customers need the correct amount before they pay.", "<!-- why -->", /Motivation/],
      ["- Correct the sum calculation.", "None", /Key Changes/],
      ["1. `npm test`", "Run checks", /How to Test/],
      ["The sum test passes.", "", /Expected result/],
      ["Low, one function.", "Medium, totals.", /Live check/],
      ["Low, one function.", "Low", /Risk/],
      ["**Cause:** a typo.", "**Cause:**", /Cause/],
      ["**Change:** fixed it.", "**Change:**", /Change/],
      ["**Tests:** one.", "**Tests:**", /Tests/],
      ["## QA/QC", "## Checklist\n\n## QA/QC", /in this order/],
      ["- Read the output.", "- [ ] Read the output.", /checkboxes/],
    ]) assert.match(check(GOOD_BODY.replace(from, to)).stderr, expected);
    const misplaced = GOOD_BODY.replace("- **Undo:** Revert this PR.", "")
      .replace("## Checklist", "## Checklist\n- **Undo:** Revert this PR.");
    assert.match(check(misplaced).stderr, /Undo/);
  });

  test("screen proof needs both widths and a walkthrough", () => {
    const proof = GOOD_BODY.replace("Screen change: no, a calculation only", `Screen change: yes

![After at desktop width](https://example.org/d.png)
![After at phone width](https://example.org/p.png)
**Walkthrough:** Open checkout and see the total.`);
    assert.equal(check(proof.replaceAll("\n", "\r\n")).status, 0);
    assert.match(check(proof.replace("Screen change: yes", "Screen change: yes\nScreen change: no, duplicate")).stderr, /Screen change/);
    assert.match(check(proof.replace("phone", "desktop")).stderr, /phone/);
    assert.match(check(proof.replace("**Walkthrough:**", "")).stderr, /Walkthrough/);
  });

  test("Cairn publishes the installed template with its own paths and runs the same check", () => {
    const template = ".github/PULL_REQUEST_TEMPLATE.md";
    const installed = readFileSync(join(app, template), "utf8");
    assert.equal(readFileSync(join(ROOT, template), "utf8"), installed
      .replace("docs/harness/pull-requests.md", "template/docs/harness/pull-requests.md")
      .replace("scripts/harness/pr-check.mjs", "scripts/check-pr.mjs"));
    const run = (flag, input, ...args) => {
      writeFileSync(file, input);
      return node(app, join(ROOT, "scripts/check-pr.mjs"), flag, file, ...args);
    };
    const valid = run("--body-file", GOOD_BODY);
    assert.equal(valid.status, 0, valid.stderr);
    assert.equal(run("--body-file", installed).status, 1);
    const event = (body) => JSON.stringify({ pull_request: { body, base: { sha: git(app, "rev-parse", "HEAD") },
      head: { sha: "abc1234def" } } });
    const approved = GOOD_BODY.replace("## Needs Chris\n\nNone", "## Needs Chris\n\nFor commit: abc1234\n- [x] Check totals");
    assert.equal(run("--event", event(approved)).status, 0);
    assert.match(run("--event", event(approved.replace("For commit: abc1234", "For commit: ffffffff"))).stderr, /current head/);
    assert.equal(run("--event", event(null)).status, 1);
  });

  test("the template itself fails until it is filled in", () => {
    const r = check(readFileSync(join(app, ".github/PULL_REQUEST_TEMPLATE.md"), "utf8"));
    assert.equal(r.status, 1);
    assert.match(r.stderr, /Before/);
  });

  test("refuses a ticked box, High risk without approval, and a stray closing word", () => {
    let r = check(GOOD_BODY.replace("## Needs Chris\n\nNone", "## Needs Chris\n\nFor commit: abc1234\n- [x] Check on a phone"));
    assert.match(r.stderr, /is ticked/);
    r = check(GOOD_BODY.replace("Low, one function.", "High, billing."));
    assert.match(r.stderr, /Read and approve/);
    r = check(GOOD_BODY.replace("**Change:** fixed it.", "**Change:** this fixes #9 too."));
    assert.match(r.stderr, /would close that issue/);
    r = check(GOOD_BODY.replace("- **Undo:** Revert this PR.", "- **Undo:** None"));
    assert.match(r.stderr, /never "None"/);
  });

  test("a changed test needs a TEST-CHANGE block", () => {
    git(app, "switch", "-q", "-c", "fix/sum-check");
    writeFileSync(join(app, "test/add.test.mjs"), 'import t from "node:test"; t("changed", () => {});\n');
    let r = check(GOOD_BODY.replace("**Tests:** one.", "**Tests:** test/add.test.mjs"));
    assert.match(r.stderr, /TEST-CHANGE/);
    r = check(GOOD_BODY);
    assert.match(r.stderr, /test\/add\.test\.mjs changed/);
    r = check(GOOD_BODY.replace("</details>", "TEST-CHANGE: BEHAVIOUR-CHANGED (#12)\n  test/add.test.mjs\n  It now checks nothing.\n\n</details>"));
    assert.equal(r.status, 0, r.stderr);
    r = check(GOOD_BODY.replace("</details>", "TEST-CHANGE: WHATEVER\n  test/add.test.mjs\n\n</details>"));
    assert.match(r.stderr, /not one of/);
    git(app, "checkout", "test/add.test.mjs");
  });

  test("merge rules", async () => {
    const { mergeProblems, checkBody } = await import(join(app, "scripts/harness/pr-check.mjs"));
    const config = JSON.parse(readFileSync(join(app, "harness.config.json"), "utf8"));
    const pr = { baseRefName: "release/2027-01-04", headRefName: "fix/total-rounding", headRefOid: "abc1234def", state: "OPEN", files: [{ path: "add.mjs" }] };
    const clean = checkBody(GOOD_BODY, { owner: "Chris", mode: "merge" }).info;
    assert.deepEqual(mergeProblems({ pr, info: clean, config, headCommit: "abc1234def" }), []);
    assert.match(mergeProblems({ pr, info: clean, config }).join(), /match-head-commit/);
    assert.match(mergeProblems({ pr: { ...pr, baseRefName: "main" }, info: clean, config, headCommit: "abc1234def" }).join(), /Only a hotfix/);
    assert.match(mergeProblems({ pr: { ...pr, files: [{ path: "scripts/harness/gate.mjs" }] }, info: clean, config, headCommit: "abc1234def" }).join(), /rules files/);
    const boxed = checkBody(GOOD_BODY.replace("## Needs Chris\n\nNone", "## Needs Chris\n\nFor commit: abc1234\n- [ ] Check on a phone"), { owner: "Chris", mode: "merge" }).info;
    assert.match(mergeProblems({ pr, info: boxed, config, headCommit: "abc1234def" }).join(), /not ticked/);
    const owners = checkBody(GOOD_BODY.replace("## Needs Chris\n\nNone", "## Needs Chris\n\nFor commit: abc1234\n- [x] Chris merges: it goes live"), { owner: "Chris", mode: "merge" }).info;
    assert.match(mergeProblems({ pr, info: owners, config, headCommit: "abc1234def" }).join(), /Chris merges this one/);
  });
});

describe("agent hook", () => {
  let app;
  let judge;
  let config;
  before(async () => {
    app = makeProject("hook");
    ({ judge } = await import(join(app, "scripts/harness/hooks/guard-bash.mjs")));
    config = JSON.parse(readFileSync(join(app, "harness.config.json"), "utf8"));
  });
  const refused = (cmd) => judge(cmd, app, config) !== null;

  test("refuses what the rules forbid", () => {
    assert.ok(refused("npx vitest -u"));
    assert.ok(refused("npx playwright test --update-snapshots"));
    assert.ok(refused("git commit --no-verify -m x"));
    assert.ok(refused("git push origin main"));
    assert.ok(refused("git push origin HEAD:release/2027-01-04"));
    assert.ok(refused("cd x && gh pr create --base main --title t --body-file b.md"));
    assert.ok(refused("gh pr create --base main --title t --body 'x'"));
    assert.ok(refused("gh pr create --fill"));
    assert.ok(refused("gh pr merge 12 --merge"));
    assert.ok(refused("gh pr merge 12 --merge --admin --match-head-commit abc"));
    assert.ok(refused("gh api -X PUT repos/o/r/pulls/12/merge"));
    assert.ok(refused("gh alias set m 'pr merge'"));
  });

  test("lets ordinary work through", () => {
    assert.ok(!refused("npm test"));
    assert.ok(!refused("git push -u origin fix/total-rounding"));
    assert.ok(!refused("git push origin origin/main:refs/heads/release/2027-01-11"));
    assert.ok(!refused("git push origin release-2027-01-04"));
    assert.ok(!refused("gh pr view 12 --json body"));
    assert.ok(!refused("gh api repos/o/r/pulls/12"));
  });

  test("runs the body check on gh pr create", () => {
    const body = join(work, "hook-body.md");
    writeFileSync(body, GOOD_BODY);
    assert.equal(judge(`gh pr create --base release/2027-01-04 --title "Fix total" --body-file ${body}`, app, config), null);
    writeFileSync(body, "nothing");
    assert.match(judge(`gh pr create --base release/2027-01-04 --title "Fix total" --body-file ${body}`, app, config), /fails the check/);
  });

  test("exits 2 with the reason, as Claude Code and Codex expect", () => {
    const payload = JSON.stringify({ tool_name: "Bash", tool_input: { command: "git push origin main" }, cwd: app });
    const r = sh(app, process.execPath, ["scripts/harness/hooks/guard-bash.mjs"], { input: payload });
    assert.equal(r.status, 2);
    assert.match(r.stderr, /REFUSED/);
  });

  test("checks commands run by the Monitor tool", () => {
    const payload = JSON.stringify({ tool_name: "Monitor", tool_input: { command: "git push origin main", description: "push" }, cwd: app });
    const r = sh(app, process.execPath, ["scripts/harness/hooks/guard-bash.mjs"], { input: payload });
    assert.equal(r.status, 2, r.stderr);
  });

  test("fails closed on input it cannot read", () => {
    const r = sh(app, process.execPath, ["scripts/harness/hooks/guard-bash.mjs"], { input: "not json" });
    assert.equal(r.status, 1);
    assert.match(r.stderr, /not valid JSON/);
  });

  test("a missing guard script blocks in Claude Code and passes in Codex", () => {
    const bare = join(work, "no-scripts");
    mkdirSync(bare);
    git(bare, "init", "-q");
    const payload = JSON.stringify({ tool_name: "Bash", tool_input: { command: "ls" }, cwd: bare });
    const claude = JSON.parse(readFileSync(join(app, ".claude/settings.json"), "utf8")).hooks.PreToolUse[0].hooks[0].command;
    const codex = JSON.parse(readFileSync(join(app, ".codex/hooks.json"), "utf8")).hooks.PreToolUse[0].hooks[0].command;
    const blocked = sh(bare, "sh", ["-c", claude], { input: payload });
    assert.equal(blocked.status, 1);
    assert.match(blocked.stderr, /guard-bash\.mjs is missing\. Run setup\.mjs --update/);
    assert.equal(sh(bare, "sh", ["-c", codex], { input: payload }).status, 0);
  });

  test("the registered hook command finds and runs the hook", () => {
    const settings = JSON.parse(readFileSync(join(app, ".claude/settings.json"), "utf8"));
    const command = settings.hooks.PreToolUse[0].hooks[0].command;
    const payload = JSON.stringify({ tool_name: "Bash", tool_input: { command: "npx jest -u" }, cwd: app });
    const r = sh(app, "sh", ["-c", command], { input: payload });
    assert.equal(r.status, 2, r.stderr);
  });

});

describe("stop reminder", () => {
  let app;
  const stop = (extra = {}, args = ["--claude"]) =>
    sh(app, process.execPath, ["scripts/harness/hooks/stop-reminder.mjs", ...args], { input: JSON.stringify({ cwd: app, ...extra }) });
  before(() => {
    app = makeProject("stop", { flow: "trunk" });
  });

  test("Codex gets the list on stderr after every turn", () => {
    const r = stop({}, []);
    assert.equal(r.status, 0);
    assert.match(r.stderr, /ACCEPTANCE/);
    assert.equal(r.stdout, "");
  });

  test("Claude Code gets the list as context only while work is unchecked", () => {
    // Setup's own files are uncommitted.
    const dirty = stop();
    assert.equal(dirty.status, 0);
    const out = JSON.parse(dirty.stdout);
    assert.equal(out.hookSpecificOutput.hookEventName, "Stop");
    assert.match(out.hookSpecificOutput.additionalContext, /ACCEPTANCE/);
    assert.equal(dirty.stderr, "");
    // Never twice in a row.
    assert.equal(stop({ stop_hook_active: true }).stdout, "");
    // Committed on a branch, ahead of the target, no gate pass: still reminded.
    git(app, "switch", "-q", "-c", "chore/install-cairn");
    git(app, "add", "-A");
    git(app, "commit", "-qm", "harness");
    assert.match(stop().stdout, /additionalContext/);
    // The real PR gate passed on this commit: quiet.
    const gate = node(app, "scripts/harness/gate.mjs", "pr");
    assert.equal(gate.status, 0, gate.stdout + gate.stderr);
    assert.match(gate.stdout, /PR gate PASSED/);
    assert.equal(stop().stdout, "");
    // Nothing ahead of the target: quiet.
    git(app, "switch", "-q", "main");
    assert.equal(stop().stdout, "");
  });

  test("the reminder tells Claude to wait when it asked the user something", () => {
    git(app, "switch", "-q", "chore/install-cairn");
    writeFileSync(join(app, "question.txt"), "unsaved\n");
    try {
      const out = JSON.parse(stop({ last_assistant_message: "Option A or option B?" }).stdout);
      assert.match(out.hookSpecificOutput.additionalContext, /waiting for the user's answer or approval, end your turn and take no action/);
    } finally {
      rmSync(join(app, "question.txt"));
    }
  });

  test("a gate pass without a remote clears the reminder but not the pre-push hook", () => {
    const project = makeProject("stop-offline", { flow: "trunk" });
    git(project, "remote", "remove", "origin");
    git(project, "switch", "-q", "-c", "chore/install-cairn");
    git(project, "add", "-A");
    git(project, "commit", "-qm", "harness");
    const run = () => sh(project, process.execPath, ["scripts/harness/hooks/stop-reminder.mjs", "--claude"], { input: JSON.stringify({ cwd: project }) });
    assert.match(run().stdout, /additionalContext/);
    const gate = node(project, "scripts/harness/gate.mjs", "pr");
    assert.equal(gate.status, 0, gate.stdout + gate.stderr);
    assert.match(gate.stdout, /Offline results are not recorded/);
    assert.equal(run().stdout, "");
    assert.ok(!existsSync(join(project, ".git/harness/gate-pass")));
  });

  test("a release branch is reminded of unpushed commits and changes, never of the PR gate", () => {
    const project = makeProject("stop-release", { flow: "release" });
    git(project, "switch", "-q", "-c", "release/2027-01-04", "--track", "origin/release/2027-01-04");
    git(project, "add", "-A");
    git(project, "commit", "-qm", "harness");
    const run = () => sh(project, process.execPath, ["scripts/harness/hooks/stop-reminder.mjs", "--claude"], { input: JSON.stringify({ cwd: project }) });
    // Ahead of origin/release: reminded.
    assert.match(run().stdout, /additionalContext/);
    // Pushed: ahead of main with no PR gate pass, and still quiet.
    git(project, "push", "-q", "origin", "release/2027-01-04");
    assert.equal(run().stdout, "");
    writeFileSync(join(project, "notes.txt"), "draft\n");
    assert.match(run().stdout, /additionalContext/);
  });

  test("a commit made straight on the default branch is reminded until it is on origin", () => {
    const project = makeProject("stop-main", { flow: "trunk" });
    const run = () => sh(project, process.execPath, ["scripts/harness/hooks/stop-reminder.mjs", "--claude"], { input: JSON.stringify({ cwd: project }) });
    git(project, "add", "-A");
    git(project, "commit", "-qm", "harness");
    assert.match(run().stdout, /additionalContext/);
    git(project, "update-ref", "refs/remotes/origin/main", "HEAD");
    assert.equal(run().stdout, "");
  });
});

describe("starting work", () => {
  function setupWorkspace(name, flow = "release") {
    const app = makeProject(name, { flow });
    git(app, "add", "-A");
    git(app, "commit", "-qm", "install Cairn");
    git(app, "push", "-q", "origin", "main");
    if (flow === "release") {
      git(app, "push", "-q", "origin", "main:refs/heads/release/2027-01-04");
      git(app, "switch", "-q", "-c", "release/2027-01-11");
      writeFileSync(join(app, "release-notes.md"), "# Next release\n");
      git(app, "add", "release-notes.md");
      git(app, "commit", "-qm", "advance the release");
      git(app, "push", "-q", "origin", "release/2027-01-11");
      git(app, "switch", "-q", "main");
    }
    return app;
  }

  function startup(app, cwd = app) {
    const r = sh(app, process.execPath, ["scripts/harness/hooks/session-start.mjs"], {
      input: JSON.stringify({ source: "startup", cwd }),
    });
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout).hookSpecificOutput.additionalContext;
  }

  function start(app, branch) {
    const r = node(app, "scripts/harness/workspace.mjs", "start", branch);
    assert.equal(r.status, 0, r.stderr + r.stdout);
    return JSON.parse(r.stdout);
  }

  test("startup and PR gate send fresh work away from a dirty branch already in main", () => {
    const app = setupWorkspace("dirty-start", "trunk");
    git(app, "switch", "-q", "-c", "chore/previous-change");
    writeFileSync(join(app, "README.md"), "# Previously merged\n");
    git(app, "add", "README.md");
    git(app, "commit", "-qm", "previous task");
    const original = git(app, "rev-parse", "HEAD");
    git(app, "switch", "-q", "main");
    git(app, "merge", "-q", "--ff-only", "chore/previous-change");
    git(app, "commit", "--allow-empty", "-qm", "advance main");
    git(app, "push", "-q", "origin", "main");
    git(app, "switch", "-q", "chore/previous-change");
    writeFileSync(join(app, "README.md"), "# Someone else's new edit\n");
    git(app, "add", "README.md");
    writeFileSync(join(app, "README.md"), "# Someone else's unstaged edit\n");
    writeFileSync(join(app, "local.txt"), "untracked notes\n");
    const pending = git(app, "status", "--porcelain");

    const advice = startup(app);
    assert.match(advice, /uncommitted changes/);
    assert.match(advice, /already part of main/);
    assert.match(advice, /workspace\.mjs start/);
    assert.doesNotMatch(advice, /Open its pull request/);

    const gate = node(app, "scripts/harness/gate.mjs", "pr", "--catch-up");
    assert.equal(gate.status, 1, gate.stdout + gate.stderr);
    assert.match(gate.stderr, /workspace\.mjs start/);
    assert.doesNotMatch(gate.stderr, /Commit first/);

    const workspace = start(app, "docs/readme-refresh");
    assert.equal(workspace.target, "main");
    assert.equal(workspace.reusedWorktree, false);
    assert.equal(git(workspace.path, "branch", "--show-current"), "docs/readme-refresh");
    assert.equal(git(workspace.path, "rev-parse", "HEAD"), git(app, "rev-parse", "origin/main"));
    assert.equal(readFileSync(join(workspace.path, "README.md"), "utf8"), "# Previously merged\n");
    assert.equal(existsSync(join(workspace.path, "local.txt")), false);
    assert.equal(git(app, "rev-parse", "HEAD"), original);
    assert.equal(git(app, "status", "--porcelain"), pending);
    assert.equal(git(app, "show", ":README.md"), "# Someone else's new edit");
    assert.equal(readFileSync(join(app, "README.md"), "utf8"), "# Someone else's unstaged edit\n");
  });

  test("startup leaves a clean native worktree alone and explicit start uses the same directory", () => {
    const app = setupWorkspace("native-worktree");
    writeFileSync(join(app, ".env"), "EXAMPLE=local-only\n");
    const initial = git(app, "rev-parse", "HEAD");
    for (const native of ["detached", "named"]) {
      const path = join(dirname(app), native);
      const flags = native === "detached" ? ["--detach"] : ["-b", "worktree-sample"];
      git(app, "worktree", "add", "-q", ...flags, path, "main");
      const worktrees = git(app, "worktree", "list");
      const advice = startup(app, path);
      assert.match(advice, /workspace\.mjs start/);
      assert.equal(existsSync(join(path, "release-notes.md")), false);
      assert.equal(existsSync(join(path, ".env")), false);
      assert.equal(git(app, "worktree", "list"), worktrees);

      const workspace = start(path, `fix/${native}-workspace`);
      assert.equal(git(workspace.path, "rev-parse", "--show-toplevel"), git(path, "rev-parse", "--show-toplevel"));
      assert.equal(workspace.reusedWorktree, true);
      assert.equal(workspace.target, "release/2027-01-11");
      assert.equal(git(path, "rev-parse", "HEAD"), git(app, "rev-parse", "origin/release/2027-01-11"));
      assert.equal(existsSync(join(path, ".env")), false);
      assert.equal(git(app, "rev-parse", "HEAD"), initial);
    }
    assert.equal(git(app, "rev-parse", "worktree-sample"), initial);
  });

  test("a native worktree with carried edits is preserved and hotfixes start from main", () => {
    const app = setupWorkspace("carried-edits");
    const path = join(dirname(app), "native");
    git(app, "worktree", "add", "-q", "--detach", path, "main");
    writeFileSync(join(path, "add.mjs"), "// existing Codex work\n");
    const workspace = start(path, "hotfix/broken-total");
    assert.equal(workspace.reusedWorktree, false);
    assert.equal(workspace.target, "main");
    assert.equal(git(workspace.path, "rev-parse", "HEAD"), git(app, "rev-parse", "origin/main"));
    assert.equal(readFileSync(join(path, "add.mjs"), "utf8"), "// existing Codex work\n");
    assert.equal(git(path, "branch", "--show-current"), "");
  });

  test("a clean native worktree with unique commits is left on its original head", () => {
    const app = setupWorkspace("native-with-commits");
    const path = join(dirname(app), "detached");
    git(app, "worktree", "add", "-q", "--detach", path, "main");
    git(path, "commit", "--allow-empty", "-qm", "unpublished native commit");
    const head = git(path, "rev-parse", "HEAD");
    const workspace = start(path, "docs/independent-notes");
    assert.equal(workspace.reusedWorktree, false);
    assert.equal(git(workspace.path, "rev-parse", "HEAD"), git(app, "rev-parse", "origin/release/2027-01-11"));
    assert.equal(git(path, "rev-parse", "HEAD"), head);
    assert.equal(git(path, "branch", "--show-current"), "");
  });

  test("preserves the checkout when the requested name exists remotely or the target is unreachable", () => {
    const app = setupWorkspace("start-collisions", "trunk");
    git(app, "push", "-q", "origin", "main:refs/heads/docs/existing-task");
    const worktrees = git(app, "worktree", "list");
    const nameCheck = node(app, "scripts/harness/workspace.mjs", "start", "docs/existing-task");
    assert.equal(nameCheck.status, 1);
    assert.match(nameCheck.stderr, /already exists on origin/);
    git(app, "remote", "set-url", "origin", join(dirname(app), "missing.git"));
    const status = node(app, "scripts/harness/workspace.mjs", "status");
    assert.equal(status.status, 0, status.stderr);
    assert.match(status.stdout, /Target from local Git refs: main/);
    const offline = node(app, "scripts/harness/workspace.mjs", "start", "docs/offline-task");
    assert.equal(offline.status, 1);
    assert.match(offline.stderr, /Could not refresh origin/);
    assert.equal(git(app, "worktree", "list"), worktrees);
    assert.equal(git(app, "branch", "--list", "docs/*"), "");
  });

  test("an ignored worktree directory keeps a fallback inside the project", () => {
    const app = setupWorkspace("local-worktree-root", "trunk");
    git(app, "remote", "remove", "origin");
    writeFileSync(join(app, ".git/info/exclude"), "\n/.worktrees/\n");
    const workspace = start(app, "docs/local-workspace");
    assert.equal(workspace.target, "main");
    assert.equal(git(workspace.path, "rev-parse", "--show-toplevel"), join(git(app, "rev-parse", "--show-toplevel"), ".worktrees", "local-workspace"));
    assert.equal(git(app, "status", "--porcelain"), "");
  });

  test("a clean branch with no changes to propose never gets push guidance", () => {
    const app = setupWorkspace("empty-pr-gate", "trunk");
    git(app, "switch", "-q", "-c", "docs/already-merged");
    const r = node(app, "scripts/harness/gate.mjs", "pr", "--catch-up");
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /no changes to propose against main/);
    assert.doesNotMatch(r.stdout, /Push now/);
  });

  test("--catch-up leaves an already-merged branch at its original commit", () => {
    const app = setupWorkspace("merged-pr-gate", "trunk");
    const original = git(app, "rev-parse", "HEAD");
    git(app, "branch", "chore/previous-task");
    git(app, "commit", "--allow-empty", "-qm", "advance main");
    git(app, "push", "-q", "origin", "main");
    git(app, "switch", "-q", "chore/previous-task");
    const r = node(app, "scripts/harness/gate.mjs", "pr", "--catch-up");
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.match(r.stderr, /no commits outside main/);
    assert.equal(git(app, "rev-parse", "HEAD"), original);
  });

  test("a dirty check on the current target reports a local result without inviting a push", () => {
    const app = setupWorkspace("dirty-local-gate", "trunk");
    git(app, "switch", "-q", "-c", "fix/example-total");
    writeFileSync(join(app, "notes.txt"), "untracked work\n");
    const r = node(app, "scripts/harness/gate.mjs", "pr", "--catch-up");
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /Working-tree checks passed/);
    assert.doesNotMatch(r.stdout, /Push now/);
  });
});

describe("prove-red and review-still-valid", () => {
  let app;
  before(() => {
    app = makeProject("red");
    git(app, "add", "-A");
    git(app, "commit", "-qm", "harness");
    git(app, "push", "-q", "origin", "main", "main:release/2027-01-04");
    git(app, "switch", "-q", "-c", "feat/subtract-numbers", "origin/release/2027-01-04");
    writeFileSync(join(app, "add.mjs"), "export const add = (a, b) => a + b;\nexport const sub = (a, b) => a - b;\n");
    writeFileSync(join(app, "test/sub.test.mjs"), 'import t from "node:test"; import a from "node:assert"; import { sub } from "../add.mjs"; t("subtracts", () => a.equal(sub(5, 2), 3));\n');
    git(app, "add", "-A");
    git(app, "commit", "-qm", "sub");
  });

  test("a new test is RED on the old code", () => {
    const r = node(app, "scripts/harness/prove-red.mjs", "test/sub.test.mjs", "--", "node --test test/sub.test.mjs");
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /RED:/);
  });

  test("a test that passes on the old code is NOT RED", () => {
    const r = node(app, "scripts/harness/prove-red.mjs", "test/add.test.mjs", "--", "node --test test/add.test.mjs");
    assert.equal(r.status, 1);
    assert.match(r.stdout, /NOT RED/);
  });

  test("a review carries over a merge of the target, not a new commit", () => {
    const reviewed = git(app, "rev-parse", "HEAD");
    const other = join(work, "red", "other");
    git(join(work, "red"), "clone", "-q", "-b", "release/2027-01-04", join(work, "red", "origin.git"), other);
    writeFileSync(join(other, "elsewhere.txt"), "x\n");
    git(other, "add", "-A");
    git(other, "commit", "-qm", "elsewhere");
    git(other, "push", "-q", "origin", "HEAD:release/2027-01-04");
    git(app, "fetch", "-q", "origin");
    git(app, "merge", "-q", "--no-edit", "origin/release/2027-01-04");
    let r = node(app, "scripts/harness/review-still-valid.mjs", reviewed, "HEAD", "release/2027-01-04");
    assert.equal(r.stdout.trim(), "review still valid", r.stdout + r.stderr);
    writeFileSync(join(app, "add.mjs"), "export const add = (a, b) => a + b + 0;\nexport const sub = (a, b) => a - b;\n");
    git(app, "commit", "-qam", "change after review");
    r = node(app, "scripts/harness/review-still-valid.mjs", reviewed, "HEAD", "release/2027-01-04");
    assert.equal(r.status, 1);
  });
});

describe("distribution versions", () => {
  test("setup reports the source and updates the installed identity only on upgrade", () => {
    const app = makeProject("versioned-install", { flow: "trunk" });
    const reported = node(app, SETUP, "--version");
    assert.equal(reported.status, 0, reported.stderr);
    const match = /^Cairn (\d+\.\d+\.\d+) \((sha256:[0-9a-f]{64})\)$/m.exec(reported.stdout);
    assert.ok(match, reported.stdout);
    const path = join(app, "harness.config.json");
    const installed = () => JSON.parse(readFileSync(path, "utf8"));
    assert.equal(installed().harnessVersion, match[1]);
    assert.equal(installed().harnessRevision, match[2]);
    const previous = installed();
    previous.harnessVersion = "1.0.0";
    delete previous.harnessRevision;
    previous.gate.pr = [{ name: "project check", run: "node -e 0" }];
    writeFileSync(path, JSON.stringify(previous));

    const repeat = node(app, SETUP, "--yes");
    assert.equal(repeat.status, 0, repeat.stderr);
    assert.equal(installed().harnessVersion, "1.0.0");
    assert.equal(installed().harnessRevision, undefined);

    const update = node(app, SETUP, "--yes", "--update");
    assert.equal(update.status, 0, update.stderr);
    assert.equal(installed().harnessVersion, match[1]);
    assert.equal(installed().harnessRevision, match[2]);
    assert.deepEqual(installed().gate.pr, previous.gate.pr);
  });

  test("the version check requires a higher version for shipped changes", () => {
    const project = join(work, "version-check");
    mkdirSync(join(project, "template"), { recursive: true });
    git(project, "init", "-q", "-b", "main");
    const manifest = join(project, "package.json");
    writeFileSync(manifest, JSON.stringify({ version: "1.0.0" }));
    const gate = join(project, "template/gate.mjs");
    writeFileSync(gate, "export {};\n");
    const commit = () => {
      git(project, "add", "-A");
      git(project, "commit", "-qm", "fixture");
    };
    commit();
    const base = git(project, "rev-parse", "HEAD");
    const check = () => node(project, join(ROOT, "scripts/check-version.mjs"), base);

    writeFileSync(join(project, "README.md"), "# Docs only\n");
    commit();
    assert.equal(check().status, 0);

    writeFileSync(gate, "export const fixed = true;\n");
    commit();
    const unchanged = check();
    assert.equal(unchanged.status, 1);
    assert.match(unchanged.stderr, /increase.*version/i);

    writeFileSync(manifest, JSON.stringify({ version: "1.0.01" }));
    commit();
    const leadingZero = check();
    assert.equal(leadingZero.status, 1);
    assert.match(leadingZero.stderr, /Expected a stable Cairn version/);

    writeFileSync(manifest, JSON.stringify({ version: "0.9.9" }));
    commit();
    assert.equal(check().status, 1);

    writeFileSync(manifest, JSON.stringify({ version: "1.0.1" }));
    commit();
    assert.equal(check().status, 0);
  });
});

const handoff = (cwd, commit, ...options) =>
  node(cwd, "scripts/harness/handoff.mjs", "main", commit, ...options);

function mergedTask(name) {
  const app = makeProject(name, { flow: "trunk" });
  git(app, "add", "-A");
  git(app, "commit", "-qm", "install Cairn");
  const task = join(work, name, "task");
  git(app, "worktree", "add", "-q", "-b", "fix/order-total", task);
  writeFileSync(join(task, "total.txt"), "published\n");
  git(task, "add", "total.txt");
  git(task, "commit", "-qm", "fix total");
  git(task, "push", "-q", "--no-verify", "origin", "HEAD:main");
  return { app, task, commit: git(task, "rev-parse", "HEAD") };
}

test("handoff separates publication from the dirty primary checkout and preserves its state", () => {
  const { app, task, commit } = mergedTask("dirty-handoff");
  git(app, "switch", "-qc", "docs/previous-task");
  writeFileSync(join(app, "total.txt"), "published\n");
  git(app, "add", "total.txt");
  writeFileSync(join(app, "total.txt"), "new edit\n");
  writeFileSync(join(app, "notes"), "private\n");
  const head = git(app, "rev-parse", "HEAD");
  const index = join(app, ".git/index");
  const before = readFileSync(index);
  const report = handoff(task, commit);
  assert.equal(report.status, 0, report.stderr);
  assert.match(report.stdout, /Published.*origin\/main/);
  assert.match(report.stdout, /Primary checkout.*docs\/previous-task.*local changes/);
  const update = handoff(task, commit, "--update");
  assert.equal(update.status, 1);
  assert.match(update.stderr, /local changes/);
  assert.equal(git(app, "branch", "--show-current"), "docs/previous-task");
  assert.equal(git(app, "rev-parse", "HEAD"), head);
  assert.deepEqual(readFileSync(index), before);
  assert.equal(readFileSync(join(app, "total.txt"), "utf8"), "new edit\n");
  assert.equal(readFileSync(join(app, "notes"), "utf8"), "private\n");
});


test("handoff refreshes a stale target after an outside merge and fast-forwards only on request", () => {
  const { app, task, commit } = mergedTask("outside-merge");
  const original = git(app, "rev-parse", "HEAD");
  git(app, "update-ref", "refs/remotes/origin/main", original);
  assert.match(handoff(app, commit).stdout, /clean but behind/);
  assert.equal(git(app, "rev-parse", "HEAD"), original);
  const update = handoff(task, commit, "--update");
  assert.equal(update.status, 0, update.stderr);
  assert.equal(git(app, "rev-parse", "HEAD"), commit);
  assert.match(handoff(app, commit).stdout, /: current/);
});

test("handoff refuses another branch, untracked collisions, failed writes and divergent history", () => {
  const { app, task, commit } = mergedTask("blocked-handoff");
  const update = () => {
    const result = handoff(task, commit, "--update");
    assert.equal(result.status, 1, result.stdout);
    return result.stderr;
  };
  git(app, "switch", "-qc", "docs/previous-task");
  assert.match(update(), /another branch/);
  git(app, "switch", "-q", "main");
  const file = join(app, "total.txt");
  writeFileSync(file, "untracked\n");
  assert.match(update(), /untracked.*total\.txt/);
  assert.equal(readFileSync(file, "utf8"), "untracked\n");
  rmSync(file);
  const lock = join(app, ".git/index.lock");
  writeFileSync(lock, "");
  assert.match(update(), /index.lock/);
  rmSync(lock);
  assert.equal(existsSync(file), false);
  git(app, "commit", "--allow-empty", "-qm", "unpublished");
  const local = git(app, "rev-parse", "HEAD");
  assert.match(update(), /diverged/);
  assert.equal(git(app, "rev-parse", "HEAD"), local);
  const missing = handoff(task, local);
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /Cannot verify/);
  assert.doesNotMatch(missing.stdout, /Published/);
});
