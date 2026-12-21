import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  cpSync, existsSync, lstatSync, realpathSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { digest } from "../lib/install-record.mjs";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const scratch = mkdtempSync(join(tmpdir(), "cairn-install-"));
after(() => rmSync(scratch, { recursive: true, force: true }));
const env = {
  ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_"))),
  GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_AUTHOR_NAME: "Test", GIT_AUTHOR_EMAIL: "t@example.test",
  GIT_COMMITTER_NAME: "Test", GIT_COMMITTER_EMAIL: "t@example.test",
};
const git = (cwd, ...args) => execFileSync("git", args, { cwd, env, encoding: "utf8" }).trim();
const run = (cwd, ...args) => {
  const r = spawnSync(process.execPath, args, { cwd, env, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  return r;
};
const install = (cwd, ...args) => run(cwd, join(root, "setup.mjs"), "--yes", ...args);
const config = "harness.config.json";
const read = (dir, path) => readFileSync(join(dir, path), "utf8");
function write(dir, path, data) {
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), data, { mode: 0o755 });
}
function project() {
  const dir = mkdtempSync(join(scratch, "project-"));
  git(dir, "init", "-q", "-b", "main");
  return dir;
}

const menu = ".github/ISSUE_TEMPLATE";
const forms = ["bug", "improvement", "engineering", "parent"].map(name => menu + "/" + name + ".yml");

test("owner labels 1. Fresh installs keep the Git author's name out of project rules and skills", () => {
  for (const flow of ["trunk", "release"]) {
    const dir = project();
    git(dir, "config", "user.name", "LocalAuthor Example");
    const preview = install(dir, "--flow", flow, "--dry-run");
    assert.doesNotMatch(preview.stdout, /LocalAuthor/);
    assert.ok(!existsSync(join(dir, config)));
    install(dir, "--flow", flow);
    const settings = JSON.parse(read(dir, config));
    assert.equal(settings.owner, "the owner");
    // Include project-owned files and both clients. Claude's skills can be directory links.
    for (const path of git(dir, "ls-files", "--others", "-z").split("\0").filter(Boolean)) {
      const file = lstatSync(join(dir, path)).isSymbolicLink() ? path + "/SKILL.md" : path;
      assert.doesNotMatch(read(dir, file), /LocalAuthor/, file);
    }
    assert.match(read(dir, ".github/PULL_REQUEST_TEMPLATE.md"), /^## Needs the owner$/m);
    assert.match(read(dir, "AGENTS.md"), /Only the owner ticks/);
    assert.match(read(dir, "docs/harness/pull-requests.md"), /Needs the owner/);
    install(dir, "--update", "--owner", "Release lead");
    install(dir, "--update");
    assert.equal(JSON.parse(read(dir, config)).owner, "Release lead");
    assert.match(read(dir, ".github/PULL_REQUEST_TEMPLATE.md"), /^## Needs Release lead$/m);
    assert.match(read(dir, "AGENTS.md"), /Only Release lead ticks/);
  }
});

test("owner labels 2. Cairn's public checkout uses the same role as a fresh install", () => {
  assert.equal(JSON.parse(read(root, config)).owner, "the owner");
  assert.match(read(root, ".github/PULL_REQUEST_TEMPLATE.md"), /^## Needs the owner$/m);
  assert.match(read(root, "AGENTS.md"), /^## Talking to the owner$/m);
});

test("setup previews and installs the issue forms together and updates unchanged copies", () => {
  const dir = project();
  const preview = install(dir, "--dry-run");
  for (const file of forms) assert.ok(preview.stdout.includes(file));
  assert.ok(!existsSync(join(dir, menu)));
  install(dir);
  const settings = JSON.parse(read(dir, config));
  for (const file of forms) {
    assert.equal(settings.installation.files[file], digest(read(dir, file)));
  }
  const original = read(dir, forms[0]);
  write(dir, forms[0], "previous version");
  settings.installation.files[forms[0]] = digest("previous version");
  write(dir, config, JSON.stringify(settings));
  install(dir, "--update", "--flow", "release");
  assert.equal(read(dir, forms[0]), original);
});

test("a project issue menu, even just a config or a legacy file, keeps its own choices", () => {
  for (const path of [menu + "/config.yml", menu + "/idea.yaml", forms[0], "ISSUE_TEMPLATE.md",
    "docs/ISSUE_TEMPLATE.md", ".github/ISSUE_TEMPLATE.md"]) {
    const dir = project();
    write(dir, path, "project issue template\r\n");
    install(dir);
    const { stderr } = install(dir, "--update");
    assert.match(stderr, /issue template/i);
    assert.equal(read(dir, path), "project issue template\r\n");
    assert.ok(existsSync(join(dir, "docs/harness/issues.md")));
    const files = JSON.parse(read(dir, config)).installation.files;
    for (const file of forms) {
      assert.equal(existsSync(join(dir, file)), file === path);
      assert.ok(!Object.hasOwn(files, file));
    }
  }
});

test("editing one issue form keeps the entire menu, even with --force", () => {
  const dir = project();
  install(dir);
  write(dir, forms[0], "project questions");
  const settings = JSON.parse(read(dir, config));
  write(dir, forms[1], "previous version");
  settings.installation.files[forms[1]] = digest("previous version");
  write(dir, config, JSON.stringify(settings));
  for (const mode of ["--update", "--force"]) {
    install(dir, mode);
    assert.equal(read(dir, forms[0]), "project questions");
    assert.equal(read(dir, forms[1]), "previous version");
  }
});

test("upgrades leave removed issue forms out of the menu", () => {
  const dir = project();
  install(dir);
  rmSync(join(dir, forms[1]));
  for (let i = 0; i < 2; i++) {
    install(dir, "--update");
    assert.ok(!existsSync(join(dir, forms[1])));
  }
  rmSync(join(dir, menu), { recursive: true });
  install(dir, "--update");
  assert.ok(!existsSync(join(dir, menu)));
});

test("setup leaves a linked issue menu alone", () => {
  const dir = project();
  const outside = project();
  mkdirSync(join(dir, ".github"));
  symlinkSync(outside, join(dir, menu), "dir");
  install(dir);
  assert.ok(lstatSync(join(dir, menu)).isSymbolicLink());
  for (const file of forms) assert.ok(!existsSync(join(dir, file)));
  const linkedFile = project();
  mkdirSync(join(linkedFile, menu), { recursive: true });
  symlinkSync(join(outside, "missing.yml"), join(linkedFile, forms[0]));
  install(linkedFile, "--update");
  assert.ok(!existsSync(join(outside, "missing.yml")));
  assert.ok(!existsSync(join(linkedFile, forms[1])));
});

test("skipped project files and edited installed files survive two upgrades", () => {
  const dir = project();
  const skipped = [".github/PULL_REQUEST_TEMPLATE.md", ".githooks/pre-commit"];
  for (const path of skipped) write(dir, path, "custom file\r\n");
  install(dir);
  const changed = "scripts/harness/gate.mjs";
  write(dir, changed, "local edit\n");
  for (let i = 0; i < 2; i++) {
    const { stderr } = install(dir, "--update");
    for (const path of skipped) assert.equal(read(dir, path), "custom file\r\n");
    assert.equal(read(dir, changed), "local edit\n");
    assert.match(stderr, /gate\.mjs/);
  }
});

test("legacy installation adopts stock files without taking ownership of custom files", () => {
  const dir = project();
  const path = ".github/PULL_REQUEST_TEMPLATE.md";
  install(dir, "--owner", "Old");
  const settings = JSON.parse(read(dir, config));
  delete settings.installation;
  write(dir, config, JSON.stringify(settings));
  write(dir, ".githooks/pre-commit", "project command\n");
  install(dir, "--owner", "New", "--update");
  assert.equal(read(dir, ".githooks/pre-commit"), "project command\n");
  assert.match(read(dir, path), /Needs New/);
  install(dir, "--owner", "Next", "--update");
  assert.match(read(dir, path), /Needs Next/);
  assert.equal(read(dir, ".githooks/pre-commit"), "project command\n");
});

test("upgrades keep project commands in mixed agent hook groups", () => {
  const dir = project();
  install(dir);
  for (const path of [".claude/settings.json", ".codex/hooks.json"]) {
    const settings = JSON.parse(read(dir, path));
    settings.hooks.PostToolUse[0].hooks.push({ type: "command", command: "npm run format" });
    write(dir, path, JSON.stringify(settings));
  }
  install(dir, "--update");
  install(dir, "--update");
  for (const path of [".claude/settings.json", ".codex/hooks.json"]) {
    const hooks = JSON.parse(read(dir, path)).hooks.PostToolUse;
    assert.equal(hooks.flatMap((g) => g.hooks).length, 2);
    assert.equal(hooks[0].hooks[0].command, "npm run format");
    assert.match(hooks[0].matcher, /Edit/);
  }
});

for (const custom of [false, true]) {
  test(`existing ${custom ? "custom" : "default"} commit-msg hook runs in both checkouts after setup`, () => {
    const dir = project();
    const hooks = custom ? ".my-hooks" : ".git/hooks";
    if (custom) git(dir, "config", "core.hooksPath", hooks);
    write(dir, hooks + "/commit-msg", "#!/bin/sh\necho checked >> hook-runs\n");
    const preview = install(dir, "--dry-run");
    assert.match(preview.stderr, /Existing Git hooks/);
    install(dir);
    install(dir, "--update");
    git(dir, "add", "-A");
    git(dir, "commit", "-qm", "install");
    assert.equal(read(dir, "hook-runs"), "checked\n");
    const linked = dir + "-linked";
    git(dir, "worktree", "add", "-q", "--detach", linked);
    const report = run(linked, "scripts/harness/worktree-setup.mjs");
    assert.match(report.stdout + report.stderr, /Existing Git hooks/);
    git(linked, "commit", "-qm", "linked", "--allow-empty");
    assert.equal(read(linked, "hook-runs"), "checked\n");
  });
}

test("worktree setup never claims success after a Git config write failure", () => {
  const dir = project();
  install(dir);
  git(dir, "config", "--unset", "core.hooksPath");
  write(dir, ".git/config.lock", "");
  const result = spawnSync(process.execPath, ["scripts/harness/worktree-setup.mjs"], { cwd: dir, env, encoding: "utf8" });
  assert.notEqual(result.status, 0);
  assert.doesNotMatch(result.stdout, /git hooks: on/);
  assert.match(result.stderr, /Could not enable Git hooks/);
});

test("updates and worktree setup keep a Codex-only installation with npm scripts and Git hooks off", () => {
  const dir = project();
  write(dir, "package.json", "{}\n");
  install(dir, "--agents", "codex", "--no-git-hooks", "--no-package-scripts");
  install(dir, "--update");
  install(dir, "--update");
  run(dir, "scripts/harness/worktree-setup.mjs");
  assert.equal(existsSync(join(dir, ".claude")), false);
  assert.equal(read(dir, "package.json"), "{}\n");
  assert.doesNotMatch(git(dir, "config", "--list"), /core.hookspath/);
  const preview = install(dir, "--update", "--agents", "claude,codex", "--git-hooks", "--package-scripts", "--dry-run");
  assert.match(preview.stdout, /claude, codex/);
  assert.match(preview.stdout, /set core.hooksPath/);
  assert.match(preview.stdout, /package.json/);
  assert.equal(existsSync(join(dir, ".claude")), false);
  assert.equal(read(dir, "package.json"), "{}\n");
  assert.doesNotMatch(git(dir, "config", "--list"), /core.hookspath/);
});

const workflow = ".github/workflows/release-tag.yml";
const skill = ".agents/skills/release";
const link = ".claude/skills/release";
test("changing to trunk previews and retires unmodified release artifacts", () => {
  const dir = project();
  install(dir, "--flow", "release");
  const preview = install(dir, "--update", "--flow", "trunk", "--dry-run");
  assert.match(preview.stdout, /Removed:/);
  for (const path of [skill, workflow, link]) assert.ok(existsSync(join(dir, path)));
  const actual = install(dir, "--update", "--flow", "trunk");
  assert.equal(preview.stdout.replace("  (dry run: nothing written)", ""), actual.stdout);
  for (const path of [skill, workflow, link]) assert.equal(lstatSync(join(dir, path), { throwIfNoEntry: false }), undefined);
  install(dir, "--update", "--flow", "release");
  for (const path of [skill, workflow, link]) assert.ok(existsSync(join(dir, path)));
});

test("trunk cleanup reports edited release assets and preserves project files", () => {
  const dir = project();
  install(dir, "--flow", "release");
  const custom = [workflow, skill + "/SKILL.md", skill + "/notes.md"];
  for (const path of custom) write(dir, path, "project edits\n");
  rmSync(join(dir, link));
  symlinkSync("../../.agents/skills/merge", join(dir, link));
  const { stderr } = install(dir, "--update", "--flow", "trunk");
  for (const path of custom) assert.equal(read(dir, path), "project edits\n");
  assert.ok(existsSync(join(dir, link)));
  assert.match(stderr, /release-tag.yml/);
  assert.match(stderr, /release\/SKILL.md/);
  assert.match(stderr, /\.claude\/skills\/release/);
});

test("trunk cleanup also handles Claude's copy fallback, leaving unrelated files alone", () => {
  const dir = project();
  install(dir, "--flow", "release");
  rmSync(join(dir, link));
  for (const name of ["SKILL.md", "agents/openai.yaml"]) write(dir, link + "/" + name, read(dir, skill + "/" + name));
  write(dir, link + "/notes.md", "owner's notes");
  const { stderr } = install(dir, "--update", "--flow", "trunk");
  assert.equal(read(dir, link + "/notes.md"), "owner's notes");
  assert.equal(existsSync(join(dir, link, "SKILL.md")), false);
  assert.doesNotMatch(stderr, /Existing GitHub workflows were kept/);
});

test("legacy client selection ignores a settings file that belongs only to the project", () => {
  const dir = project();
  write(dir, ".claude/settings.json", '{"model":"opus"}');
  install(dir, "--agents", "codex");
  const settings = JSON.parse(read(dir, config));
  delete settings.installation;
  write(dir, config, JSON.stringify(settings));
  install(dir, "--update");
  assert.equal(read(dir, ".claude/settings.json"), '{"model":"opus"}');
  assert.equal(existsSync(join(dir, "CLAUDE.md")), false);
});

test("the preview reports a project-owned hook path instead of claiming it will register Git hooks", () => {
  const dir = project();
  git(dir, "config", "core.hooksPath", "hooks");
  const preview = install(dir, "--dry-run");
  assert.doesNotMatch(preview.stdout, /Register Git hooks: yes/);
  assert.match(preview.stdout, /Git hooks: .*hooks/);
});

test("a legacy project keeps its original baseline until an installer with history is available", () => {
  const dir = project();
  install(dir, "--owner", "First");
  const settings = JSON.parse(read(dir, config));
  delete settings.installation;
  settings.harnessVersion = "1.6.0";
  write(dir, config, JSON.stringify(settings));
  const before = read(dir, config);
  const archive = mkdtempSync(join(scratch, "archive-"));
  for (const file of ["setup.mjs", "lib", "template", "package.json"]) {
    cpSync(join(root, file), join(archive, file), { recursive: true });
  }
  const attempt = (...args) => spawnSync(process.execPath, [realpathSync(join(archive, "setup.mjs")), "--yes", "--owner", "Next", ...args],
    { cwd: dir, env, encoding: "utf8" });
  const preview = attempt("--update", "--dry-run");
  assert.equal(preview.status, 0);
  assert.match(preview.stderr, /full Git clone/);
  for (const args of [[], ["--update"]]) {
    const result = attempt(...args);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /full Git clone/);
    assert.equal(read(dir, config), before);
    assert.match(read(dir, ".github/PULL_REQUEST_TEMPLATE.md"), /Needs First/);
  }
});

test("project commands wrapping a Cairn hook survive repeated upgrades", () => {
  const dir = project();
  install(dir);
  const path = ".claude/settings.json";
  const settings = JSON.parse(read(dir, path));
  const command = "npm run format && node scripts/harness/hooks/post-edit.mjs";
  settings.hooks.PostToolUse[0].hooks.push({ type: "command", command });
  write(dir, path, JSON.stringify(settings));
  for (let i = 0; i < 2; i++) {
    const result = install(dir, "--update");
    assert.match(result.stderr, /custom.*PostToolUse/i);
    const commands = JSON.parse(read(dir, path)).hooks.PostToolUse.flatMap((g) => g.hooks.map((h) => h.command));
    assert.equal(commands.length, 2);
    assert.ok(commands.includes(command));
  }
});
