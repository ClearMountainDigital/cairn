import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { distributionIdentity } from "../lib/distribution.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const read = (dir, path) => readFileSync(join(dir, path), "utf8");
const config = (dir) => JSON.parse(read(dir, "harness.config.json"));

test("Cairn offers issue intake without requiring a board or reporter-selected priority", () => {
  const paths = Object.keys(config(root).installation.files);
  for (const type of ["bug", "improvement", "engineering", "parent"]) {
    const path = `.github/ISSUE_TEMPLATE/${type}.yml`;
    assert.ok(paths.includes(path), `Missing installed form: ${path}`);
    const form = read(root, path);
    assert.match(form, /^name: .+/m);
    assert.match(form, /^description: .+/m);
    assert.match(form, /required: true/);
    assert.doesNotMatch(form, /^(projects|labels|assignees):|label: .*priority/im);
  }
  assert.ok(paths.includes("docs/harness/issues.md"));
});

test("Cairn runs the same checks it installs for a fresh trunk project", t => {
  assert.ok(existsSync(join(root, "harness.config.json")), "Cairn needs its own installation");
  const installed = config(root);
  const { version, revision } = distributionIdentity(root);
  assert.equal(JSON.parse(read(root, "package-lock.json")).version, version);
  assert.equal(installed.harnessVersion, version);
  assert.equal(installed.harnessRevision, revision, "Run node setup.mjs --target . --update --yes");
  assert.equal(installed.project, "Cairn");
  assert.equal(installed.flow, "trunk");
  assert.equal(installed.defaultBranch, "main");
  const fresh = mkdtempSync(join(tmpdir(), "cairn-self-"));
  t.after(() => rmSync(fresh, { recursive: true, force: true }));
  execFileSync(process.execPath, [join(root, "setup.mjs"), "--name", "Cairn", "--owner", installed.owner,
    "--default-branch", "main", "--flow", "trunk", "--yes", "--no-package-scripts"], {
    cwd: fresh, stdio: "pipe", env: Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_"))),
  });
  assert.deepEqual(installed.installation, config(fresh).installation);
  for (const path of Object.keys(installed.installation.files)) {
    assert.equal(read(root, path), read(fresh, path), path + " differs from the shipped copy");
  }
  for (const path of ["AGENTS.md", "CLAUDE.md", "REVIEW.md"]) {
    const rules = read(fresh, path).match(/<!-- harness:start[\s\S]*?<!-- harness:end -->/)[0];
    assert.ok(read(root, path).includes(rules), path + " has stale rules");
  }
  for (const path of [".codex/hooks.json", ".claude/settings.json"]) {
    assert.deepEqual(JSON.parse(read(root, path)).hooks, JSON.parse(read(fresh, path)).hooks, path);
  }
  for (const stage of ["pr", "release", "prePush"]) {
    const commands = installed.gate[stage].map(step => step.run);
    assert.ok(commands.includes("npm run test"), stage + " must run the unit tests");
    assert.ok(commands.includes("npm run test:browser"), stage + " must run the browser tests");
  }
  assert.match(read(root, ".github/workflows/test.yml"), /uses: \.\/\.github\/workflows\/verify\.yml/);
  assert.match(read(root, ".github/workflows/verify.yml"), /run: node scripts\/harness\/gate\.mjs release/);
});
