import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const setup = fileURLToPath(new URL("../setup.mjs", import.meta.url));
const policy = {
  enabled: true, repository: "team/app", projectId: "PVT_demo",
  statusField: "Engineering progress", nextActionField: "Next step",
  labels: { ready: "approved", active: "building", accepted: "signed off" },
  options: { ready: "Cleared" }, staleDays: 7,
};
const field = {
  id: "progress", name: policy.statusField,
  options: ["Triage", "Blocked", "Cleared", "Active", "Review", "Unreleased", "Acceptance", "Delivered", "Closed"]
    .map(name => ({ name, id: "opt-" + name })),
};
const date = "2025-01-02T00:00:00Z";
const repo = { nameWithOwner: policy.repository };
const page = nodes => ({ nodes, pageInfo: { hasNextPage: false } });
const issue = (number, labels = []) => ({
  id: "item" + number, updatedAt: date, isArchived: false,
  status: null, nextAction: null,
  content: {
    __typename: "Issue", id: "issue" + number, number, state: "OPEN", stateReason: null,
    updatedAt: date, repository: repo, parent: null,
    blockedBy: page([]), issueDependenciesSummary: { blockedBy: 0, totalBlockedBy: 0 },
    labels: page(labels.map(name => ({ name }))), timelineItems: { nodes: [] }, decisions: { nodes: [] },
  },
});
const pull = (number, links, state = "OPEN", oid = null) => ({
  number, state, updatedAt: date, isDraft: false, baseRefName: "release/2025-01-02",
  mergedAt: state === "MERGED" ? date : null, mergeCommit: oid && { oid },
  body: "<!-- harness-pr: 2 -->\n## Checklist\n- **Issues:** " + links + "\n\n## Technical details\n",
});

function project(t, items, pulls = []) {
  const dir = mkdtempSync(join(tmpdir(), "cairn-tracker-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const cwd = join(dir, "app");
  mkdirSync(cwd);
  writeFileSync(join(dir, "gh"), readFileSync(new URL("fixtures/tracker-gh.cjs", import.meta.url)), { mode: 0o755 });
  const file = join(dir, "board.json");
  const config = join(cwd, "harness.config.json");
  const cmd = "scripts/harness/tracker.mjs";
  const env = {
    ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_"))),
    PATH: dir + ":" + process.env.PATH, TEST_BOARD: file, GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_NAME: "Test", GIT_AUTHOR_EMAIL: "test@example.com",
    GIT_COMMITTER_NAME: "Test", GIT_COMMITTER_EMAIL: "test@example.com",
  };
  const read = path => JSON.parse(readFileSync(path, "utf8"));
  const write = (path, obj) => writeFileSync(path, JSON.stringify(obj, null, 2) + "\n");
  const save = b => write(file, b);
  const run = (...args) => spawnSync(process.execPath, args, { cwd, env, encoding: "utf8" });
  const ok = (...args) => {
    const r = run(...args);
    assert.equal(r.status, 0, r.stderr);
    return r.stdout;
  };
  const git = (...args) => execFileSync("git", args, { cwd, env, encoding: "utf8" }).trim();
  git("init", "-qb", "main");
  ok(setup, "--yes");
  assert.ok(existsSync(join(cwd, cmd)), "Setup did not install the optional tracker command");
  save({ field, items, pulls, releases: [], writes: [] });
  const configure = (tracker = policy) => write(config, { ...read(config), tracker });
  const track = (...args) => JSON.parse(ok(cmd, ...args));
  return { cwd, cmd, file, config, read, write, ok, run, git, track, configure, save, board: () => read(file) };
}

test("tracker 1. Preview a disposable board, reject stale decisions and write only changed progress", t => {
  const child = issue(42, ["approved"]);
  child.content.parent = { number: 40, repository: repo };
  child.content.blockedBy = page([{ number: 41, state: "CLOSED", repository: repo }]);
  child.content.issueDependenciesSummary.totalBlockedBy = 1;
  child.priority = "P1";
  child.milestone = "May";
  const p = project(t, [child]);
  p.configure();
  const before = p.board();
  const first = p.track("preview");
  assert.equal(first.items[0].old, null);
  assert.equal(first.items[0].proposed, "Cleared");
  assert.equal(first.items[0].eligible, true);
  assert.match(first.items[0].evidence.join(" "), /#40/);
  assert.deepEqual(p.board(), before);
  const edited = p.board();
  edited.items[0].priority = "P0";
  edited.items[0].updatedAt = "2025-02-01T00:00:00Z";
  p.save(edited);
  assert.match(p.run(p.cmd, "apply", first.preview).stderr, /stale/i);
  assert.deepEqual(p.board(), edited);
  const ready = p.track();
  assert.equal(p.track("apply", ready.preview).writes, 1);
  assert.equal(p.track("apply", p.track().preview).writes, 0);
  const reopened = p.board();
  reopened.items[0].content.blockedBy.nodes[0].state = "OPEN";
  reopened.items[0].content.issueDependenciesSummary.blockedBy = 1;
  p.save(reopened);
  const blocked = p.track();
  assert.equal(blocked.items[0].old, "Cleared");
  assert.equal(blocked.items[0].proposed, "Blocked");
  assert.equal(blocked.items[0].eligible, false);
  assert.match(blocked.items[0].evidence.join(" "), /#41/);
  assert.equal(p.track("apply", blocked.preview).writes, 1);
  const actual = p.board();
  assert.deepEqual(actual.writes.map(w => w.value), ["Cleared", "Blocked"]);
  assert.equal(actual.items[0].priority, "P0");
  assert.equal(actual.items[0].milestone, "May");
  assert.deepEqual(actual.items[0].content, reopened.items[0].content);
});

test("tracker 2. Follow multiple PRs through review, release and acceptance without completing a partial parent", t => {
  const p = project(t, [issue(40), issue(42, ["approved"]), issue(43, ["building"]), issue(44)]);
  p.configure();
  p.git("commit", "--allow-empty", "-qm", "Merge on the release branch");
  const merge = p.git("rev-parse", "HEAD");
  const b = p.board();
  b.paginate = true;
  b.pulls = [pull(1, "Fixes #42, Part of #40", "MERGED", merge), pull(2, "Fixes #42"),
    { ...pull(3, "Part of #42"), isDraft: true }, pull(4, "Fixes #42", "CLOSED"),
    pull(5, "Fixes #44, Part of #44"), pull(6, "Part of #44", "CLOSED")];
  p.save(b);
  const report = p.track();
  const child = report.items.find(i => i.number === 42);
  assert.equal(child.proposed, "Review");
  assert.deepEqual(child.active, [3]);
  assert.deepEqual(child.review, [2]);
  assert.deepEqual(child.unreleased, [1]);
  assert.deepEqual(child.abandoned, [4]);
  assert.equal(report.items.find(i => i.number === 43).proposed, "Active");
  assert.equal(report.items.find(i => i.number === 44).proposed, "Triage");
  assert.ok(report.warnings.some(w => w.includes("#5")));
  b.pulls.splice(1, 2);
  b.items[1].content.state = "CLOSED";
  const state = () => { p.save(b); return p.track().items.find(i => i.number === 42); };
  assert.equal(state().proposed, "Unreleased");
  b.releases = [{ tagName: "v1", tagCommit: { oid: "a".repeat(40) }, isDraft: false, isPrerelease: false, publishedAt: date }];
  assert.equal(state().proposed, "Unreleased");
  p.git("commit", "--allow-empty", "-qm", "Publish");
  b.releases[0].tagCommit.oid = p.git("rev-parse", "HEAD");
  b.releases[0].isPrerelease = true;
  assert.equal(state().proposed, "Unreleased");
  b.releases[0].isPrerelease = false;
  assert.equal(state().proposed, "Acceptance");
  b.items[1].content.labels.nodes.push({ name: "signed off" });
  b.items[1].content.decisions.nodes.push({ label: { name: "signed off" }, createdAt: date });
  assert.equal(state().proposed, "Delivered");
  const complete = p.track();
  assert.equal(complete.items.find(i => i.number === 40).proposed, "Triage");
  p.track("apply", complete.preview);
  assert.equal(p.board().items[0].content.state, "OPEN");
  assert.deepEqual(p.board().items[1].content.labels, b.items[1].content.labels);
  b.items[1].content.state = "OPEN";
  b.items[1].content.timelineItems.nodes.push({ createdAt: "2025-01-03T01:00:00Z" });
  b.pulls[0].updatedAt = new Date().toISOString();
  assert.equal(state().proposed, "Cleared");
  assert.ok(state().flags.includes("stale"));
  b.pulls.push({ ...pull(7, "Fixes #42", "MERGED", merge), mergedAt: "2025-01-04T00:00:00Z" });
  b.releases[0].publishedAt = "2025-01-05T00:00:00Z";
  assert.equal(state().proposed, "Acceptance");
  b.items[1].content.state = "CLOSED";
  b.items[1].content.blockedBy.nodes.push({ number: 41, state: "OPEN", repository: repo });
  b.items[1].content.issueDependenciesSummary = { blockedBy: 1, totalBlockedBy: 1 };
  assert.equal(state().proposed, "Blocked");
  b.items[1].content.stateReason = "DUPLICATE";
  assert.equal(state().proposed, "Closed");
});

test("tracker 3. Weekly flags stale or blocked work and missing actions without writing", t => {
  const a = issue(42, ["approved"]);
  a.content.blockedBy.nodes.push({ number: 9, repository: { nameWithOwner: "team/other" }, state: "OPEN" });
  a.content.issueDependenciesSummary = { blockedBy: 1, totalBlockedBy: 1 };
  const b = issue(43);
  b.content.updatedAt = new Date().toISOString();
  b.nextAction = { text: "Check the file" };
  const p = project(t, [a, b]);
  p.configure();
  const before = p.board();
  const report = p.track("weekly");
  assert.deepEqual(report.items.map(i => i.number), [42]);
  assert.deepEqual(report.items[0].flags.sort(), ["blocked", "missing next action", "stale"]);
  assert.match(report.items[0].evidence.join(" "), /team\/other#9/);
  assert.equal(p.run(p.cmd, "weekly", "apply").status, 1);
  assert.deepEqual(p.board(), before);
  assert.doesNotMatch(readFileSync(p.file + ".calls", "utf8"), /SetStatus/);
});

test("tracker 4. Preserve project policy across adoption and updates, with no tracker calls for ordinary work", t => {
  const p = project(t, []);
  assert.equal(p.track().enabled, false);
  assert.notEqual(p.run(p.cmd, "apply", "invalid").status, 0);
  assert.ok(!existsSync(p.file + ".calls"));
  const config = p.read(p.config);
  assert.equal(config.tracker, undefined);
  config.tracker = { ...policy, teamSetting: "preserve this" };
  config.gate.pr = [{ name: "local suite", run: "npm run my-tests" }];
  p.write(p.config, config);
  const guide = join(p.cwd, "docs/harness/tracker.md");
  const validator = join(p.cwd, "scripts/harness/pr-check.mjs");
  writeFileSync(validator, 'console.log("Local validator");\n');
  writeFileSync(guide, "Local policy\n");
  for (const flags of [["--dry-run"], [], []]) {
    p.ok(setup, "--yes", "--update", ...flags);
    assert.deepEqual(p.read(p.config), config);
    assert.equal(readFileSync(guide, "utf8"), "Local policy\n");
    assert.equal(p.ok(validator).trim(), "Local validator");
  }
  assert.ok(!existsSync(p.file + ".calls"));
  assert.deepEqual(p.track().items, []);
});

test("tracker 5. Reject incomplete reads, wrong options, stale approvals and changes during apply", t => {
  const p = project(t, [issue(42)]);
  p.configure();
  const first = p.track().preview;
  const b = p.board();
  b.items[0].content.labels.nodes.push({ name: "approved" });
  p.save(b);
  assert.match(p.run(p.cmd, "apply", first).stderr, /stale/i);
  const latest = p.track().preview;
  b.race = "item42";
  p.save(b);
  assert.match(p.run(p.cmd, "apply", latest).stderr, /stale/i);
  for (const bad of [{ error: true }, { field: { ...field, options: [] } }]) {
    p.save({ ...b, ...bad });
    assert.notEqual(p.run(p.cmd, "apply", latest).status, 0);
  }
  b.items[0].content.blockedBy.pageInfo.hasNextPage = true;
  p.save(b);
  assert.notEqual(p.run(p.cmd, "preview").status, 0);
  b.items[0].content.blockedBy.pageInfo.hasNextPage = false;
  b.items[0].content.issueDependenciesSummary = { blockedBy: 1, totalBlockedBy: 1 };
  p.save(b);
  assert.match(p.run(p.cmd, "preview").stderr, /verify all blockers/);
  assert.deepEqual(p.board().writes, []);
  assert.doesNotMatch(readFileSync(p.file + ".calls", "utf8"), /SetStatus/);
});

test("tracker 6. Keep manual values, other repositories and archived items out of the write set", t => {
  const held = issue(42, ["approved"]);
  held.status = { name: "On hold", optionId: "manual", field: { id: field.id } };
  const foreign = issue(43);
  foreign.content.repository = { nameWithOwner: "another/app" };
  const archived = { ...issue(44), isArchived: true };
  const p = project(t, [held, foreign, archived, issue(45), issue(46)]);
  p.configure();
  const b = p.board();
  b.field.options.push({ id: "manual", name: "On hold" });
  b.race = "item46";
  p.save(b);
  const plan = p.track();
  assert.deepEqual(plan.items.map(i => i.number), [42, 45, 46]);
  assert.equal(plan.changes, 2);
  assert.equal(plan.items[0].eligible, false);
  assert.ok(plan.warnings.some(w => w.includes("#42")));
  const partial = p.run(p.cmd, "apply", plan.preview);
  assert.notEqual(partial.status, 0);
  assert.match(partial.stderr, /1 update.*confirmed.*stale/i);
  const saved = p.board();
  assert.deepEqual(saved.writes.map(w => w.item), ["item45"]);
  assert.deepEqual(saved.items.slice(0, 3), b.items.slice(0, 3));
  delete saved.race;
  p.save(saved);
  assert.match(p.run(p.cmd, "apply", plan.preview).stderr, /stale/i);
  assert.equal(p.track("apply", p.track().preview).writes, 1);
  assert.deepEqual(p.board().writes.map(w => w.item), ["item45", "item46"]);
});

test("tracker 7. Hidden links and incomplete release evidence cannot establish delivery", t => {
  const p = project(t, [issue(42, ["approved"])]);
  p.configure();
  const b = p.board();
  const valid = pull(5, "Fixes #42", "MERGED");
  b.pulls = [
    { ...valid, number: 1, body: valid.body.replace("Fixes #42", "<!-- Fixes #42 -->") },
    { ...valid, number: 2, body: valid.body + "\nFixes #43" },
    { ...valid, number: 3, body: valid.body + "\n## Checklist\n" },
    { ...valid, number: 4, body: "Fixes #42" },
  ];
  p.save(b);
  assert.equal(p.track().items[0].proposed, "Cleared");
  b.pulls.push(valid);
  b.releases.push({ tagName: "v1", isDraft: false, isPrerelease: false, publishedAt: date, tagCommit: null });
  p.save(b);
  const plan = p.track();
  assert.equal(plan.items[0].proposed, "Unreleased");
  assert.deepEqual(plan.items[0].unreleased, [5]);
  p.configure({ ...policy, options: { ready: "Review" } });
  assert.match(p.run(p.cmd, "apply", plan.preview).stderr, /options/);
  assert.deepEqual(p.board().writes, []);
});

test("tracker 8. An indented or unfinished fenced example cannot supply a board decision", t => {
  const example = "## Checklist\n- **Issues:** Fixes #42\n## Technical details\n";
  const p = project(t, [issue(42, ["approved"])], [
    { ...pull(1, ""), body: "<!-- harness-pr: 2 -->\n   ```md\n" + example + "   ```\n" },
    { ...pull(2, ""), body: "<!-- harness-pr: 2 -->\n ~~~\n" + example },
    { ...pull(3, ""), body: "<!-- harness-pr: 2 -->\n````\n```\n" + example + "````\n" },
    { ...pull(4, ""), body: "<!-- harness-pr: 2 -->\n```md\n   ```<!-- example -->\n" + example + "```\n" },
  ]);
  p.configure();
  const result = p.track();
  assert.deepEqual(result.items[0].review, [], "An example created a false review request");
  assert.equal(result.items[0].proposed, "Cleared");
  assert.deepEqual(p.board().writes, []);
  const b = p.board();
  b.pulls = [{ ...pull(5, ""), body: "<!-- harness-pr: 2 -->\n<!--\n```md\n-->\n" + example }];
  p.save(b);
  assert.deepEqual(p.track().items[0].review, [5], "A hidden fence cannot swallow a visible relationship");
});

test("tracker 9. An unclosed fence or comment after the checklist invalidates the issue link", t => {
  const sample = (number, note) => {
    const pr = pull(number, "Fixes #42");
    return { ...pr, body: pr.body + note };
  };
  const p = project(t, [issue(42, ["approved"])], [
    sample(1, "   ```md\nunfinished"), sample(2, "~~~\nunfinished"), sample(3, "<!-- unfinished"),
  ]);
  p.configure();
  const result = p.track();
  assert.deepEqual(result.items[0].review, [], "A malformed pull request moved the issue to review");
  assert.equal(result.items[0].proposed, "Cleared");
  // The five lines through Technical details precede the unfinished example.
  assert.match(result.warnings.join("\n"), /Ignored PR #1\. Line 6: Close the code fence/);
  assert.match(result.warnings.join("\n"), /Ignored PR #3\. Line 6: Close the HTML comment/);
  const b = p.board();
  b.pulls.push(sample(4, "   ```md\nexample\n   ```"), sample(5, "<!-- example -->"), sample(6, "`<!--`"));
  p.save(b);
  assert.deepEqual(p.track().items[0].review, [4, 5, 6]);
  assert.deepEqual(p.board().writes, []);
});

test("tracker 10. Reject ambiguous Markdown but keep a checklist after an inline example", t => {
  const hidden = pull(1, "Fixes #42");
  hidden.body = hidden.body.replace("## Checklist", "Sample \\`<!--\\`\n## Checklist") + "-->";
  const visible = pull(2, "Fixes #42");
  visible.body = visible.body.replace("## Checklist", "Sample `<!--`\n## Checklist");
  const truncated = pull(3, "Fixes #42");
  truncated.body += "<!-->\nTEST-CHANGE: REGRESSION\n-->";
  const misplaced = pull(4, "Fixes #42");
  misplaced.body += "<!-- note -->TEST-CHANGE: REGRESSION";
  const p = project(t, [issue(42, ["approved"])], [hidden, visible, truncated, misplaced]);
  p.configure();
  assert.deepEqual(p.track().items[0].review, [2]);
  assert.deepEqual(p.board().writes, []);
});

test("tracker 11. A pull request with examples inside a test header or path cannot move an issue to review", t => {
  const sample = (number, headerGap, pathGap) => {
    const pr = pull(number, "Fixes #42");
    pr.body += "TEST-CHANGE:" + headerGap + "NEW-COVERAGE\n  cart" + pathGap + "test.test.mjs\n";
    return pr;
  };
  const p = project(t, [issue(42, ["approved"])], [
    sample(1, " ", " "), sample(2, "<!-- note -->", " "), sample(3, " ", "`example`"),
  ]);
  p.configure();
  const report = p.track();
  assert.deepEqual(report.items[0].review, [1]);
  // The header follows the five-line body. The path is one line later.
  assert.match(report.warnings.join("\n"), /Ignored PR #2\. Line 6: Write the TEST-CHANGE header/);
  assert.match(report.warnings.join("\n"), /Ignored PR #3\. Line 7: Write the exact test path/);
  assert.deepEqual(p.board().writes, []);
});
