#!/usr/bin/env node
/**
 * Cairn setup — installs the harness into a project, for Claude Code, Codex or both.
 *
 *   node setup.mjs [--target <dir>] [options]
 *
 * Options:
 *   --target <dir>          the project (default: the current folder)
 *   --name <text>           the project's name (default: the folder name)
 *   --owner <name>          who decides and merges what agents may not (default: git user.name)
 *   --flow release|trunk    release: work collects on release/YYYY-MM-DD; trunk: work goes to the default branch
 *   --default-branch <name> default: main
 *   --agents claude,codex   which agents to set up (default: both)
 *   --python-version <v>   Python version for GitHub Actions (default: 3.12)
 *   --ci-runner <label>     GitHub Actions runner (default: ubuntu-24.04)
 *   --update                rewrite the harness's own files from this version; keep the project's
 *   --force                 overwrite every file, the project's own included
 *   --version               print the installer version and source fingerprint
 *   --dry-run               print what would change, write nothing
 *   --no-package-scripts    do not add npm scripts to package.json
 *   --no-git-hooks          do not set core.hooksPath
 *   --yes, -y               ask nothing; use the options and defaults
 *
 * Run again with --update to upgrade a project to a newer harness.
 */
import { execFileSync } from "node:child_process";
import {
  chmodSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";
import { detect } from "./lib/detect.mjs";
import { distributionIdentity, walkFiles } from "./lib/distribution.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const TEMPLATE = join(HERE, "template");
const { version: VERSION, revision: REVISION } = distributionIdentity(HERE);

// The harness owns these: --update rewrites them. Every other file is the project's own.
const HARNESS_OWNED = [
  /^scripts\/harness\//,
  /^\.githooks\//,
  /^\.agents\/skills\//,
  /^docs\/harness\/(?!decisions\.md$|lessons\.md$)/,
  /^\.claude\/agents\/test-steward\.md$/,
  /^\.github\/PULL_REQUEST_TEMPLATE\.md$/,
];
// Files with a marked block: the block is the harness's, the rest is the project's.
const BLOCK_FILES = new Set(["AGENTS.md", "CLAUDE.md"]);
const START = /<!-- harness:start[^>]*-->/;
const END = "<!-- harness:end -->";

const RULES_FILES = [
  "AGENTS.md",
  "CLAUDE.md",
  "harness.config.json",
  ".claude/settings.json",
  ".claude/agents/",
  ".codex/",
  ".agents/skills/merge/",
  "scripts/harness/",
  ".githooks/",
  ".github/PULL_REQUEST_TEMPLATE.md",
  ".github/workflows/",
  "docs/harness/releases.md",
  "docs/harness/pull-requests.md",
  "docs/harness/hooks.md",
];

// ---------- options ----------

function parseArgs(argv) {
  const o = { agents: "claude,codex", packageScripts: true, gitHooks: true };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => {
      const value = argv[++i];
      if (!value || value.startsWith("--")) throw new Error(`${a} needs a value. Run with --help.`);
      return value;
    };
    if (a === "--target") o.target = next();
    else if (a === "--name") o.name = next();
    else if (a === "--owner") o.owner = next();
    else if (a === "--flow") o.flow = next();
    else if (a === "--default-branch") o.defaultBranch = next();
    else if (a === "--agents") o.agents = next();
    else if (a === "--python-version") o.pythonVersion = next();
    else if (a === "--ci-runner") o.ciRunner = next();
    else if (a === "--update") o.update = true;
    else if (a === "--force") o.force = true;
    else if (a === "--version" || a === "-V") o.version = true;
    else if (a === "--dry-run") o.dryRun = true;
    else if (a === "--no-package-scripts") o.packageScripts = false;
    else if (a === "--no-git-hooks") o.gitHooks = false;
    else if (a === "--yes" || a === "-y") o.yes = true;
    else if (a === "--help" || a === "-h") o.help = true;
    else throw new Error(`Unknown option ${a}. Run with --help.`);
  }
  return o;
}

const git = (cwd, args) => {
  try {
    return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return null;
  }
};

function defaultBranch(target) {
  const remote = git(target, ["symbolic-ref", "--short", "refs/remotes/origin/HEAD"]);
  if (remote) return remote.replace(/^origin\//, "");
  const branches = (git(target, ["for-each-ref", "--format=%(refname:short)", "refs/heads"]) ?? "")
    .split("\n").filter(Boolean);
  for (const candidate of ["main", "master"]) if (branches.includes(candidate)) return candidate;
  if (branches.length === 1) return branches[0];
  if (branches.length === 0) {
    const current = git(target, ["symbolic-ref", "--quiet", "--short", "HEAD"]);
    if (current) return current;
  }
  return "main";
}

async function ask(o, existing) {
  const target = resolve(o.target ?? process.cwd());
  const defaults = {
    name: existing?.project ?? basename(target),
    owner: existing?.owner ?? git(target, ["config", "user.name"])?.split(" ")[0] ?? "the owner",
    flow: existing?.flow ?? "trunk",
    defaultBranch: existing?.defaultBranch ?? defaultBranch(target),
  };
  const answers = { name: o.name, owner: o.owner, flow: o.flow, defaultBranch: o.defaultBranch, agents: o.agents };
  if (!o.yes && process.stdin.isTTY) {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    const q = async (key, text, def) => {
      if (answers[key]) return;
      const a = (await rl.question(`${text} [${def}]: `)).trim();
      answers[key] = a || def;
    };
    await q("name", "Project name", defaults.name);
    await q("owner", "Owner (decides what agents may not; written as \"Needs <owner>\")", defaults.owner);
    await q("flow", "Flow: release (weekly release branch, hotfixes to main) or trunk (all work into main)", defaults.flow);
    await q("defaultBranch", "Default branch", defaults.defaultBranch);
    rl.close();
  }
  for (const k of Object.keys(defaults)) answers[k] ??= defaults[k];
  if (!["release", "trunk"].includes(answers.flow)) throw new Error(`--flow must be release or trunk, not "${answers.flow}".`);
  const agents = new Set(answers.agents.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean));
  for (const a of agents) if (!["claude", "codex"].includes(a)) throw new Error(`Unknown agent "${a}". Use claude, codex or both.`);
  return { ...answers, agents, target };
}

// ---------- rendering ----------

/** Fills the {{VARS}} and keeps only the blocks for the chosen flow. */
export function render(text, vars, flow) {
  const other = flow === "release" ? "trunk" : "release";
  return text
    .replace(new RegExp(`<!-- flow:${other} -->[\\s\\S]*?<!-- /flow:${other} -->\\n?`, "g"), "")
    .replace(new RegExp(`<!-- /?flow:${flow} -->\\n?`, "g"), "")
    .replace(/\{\{([A-Z_]+)\}\}/g, (m, k) => (k in vars ? vars[k] : m));
}

/** Puts the template's marked block into an existing file: replaces the old block, or appends. */
export function mergeBlock(existing, rendered) {
  const s = rendered.search(START);
  const e = rendered.indexOf(END);
  if (s < 0 || e < 0) return existing;
  const block = rendered.slice(s, e + END.length);
  const os = existing.search(START);
  const oe = existing.indexOf(END);
  if (os >= 0 && oe > os) return existing.slice(0, os) + block + existing.slice(oe + END.length);
  return `${existing.replace(/\s*$/, "")}\n\n${block}\n`;
}

// ---------- hook registration ----------

/** A hook command that runs the main checkout's copy of a hook, else this checkout's. */
function hookCommand(name) {
  const rel = `scripts/harness/hooks/${name}.mjs`;
  return (
    `f="$(git rev-parse --path-format=absolute --git-common-dir 2>/dev/null)/../${rel}"; ` +
    `[ -f "$f" ] || f="$(git rev-parse --show-toplevel 2>/dev/null)/${rel}"; ` +
    `if [ -f "$f" ]; then exec node "$f"; fi; cat >/dev/null`
  );
}

function harnessHooks(editMatcher, withTimeout) {
  // Codex's hook entries take no timeout field (its documented examples have none).
  const entry = (name, timeout, matcher) => ({
    ...(matcher ? { matcher } : {}),
    hooks: [{ type: "command", command: hookCommand(name), ...(withTimeout ? { timeout } : {}) }],
  });
  return {
    SessionStart: [entry("session-start", 120)],
    PreToolUse: [entry("guard-bash", 180, "Bash")],
    PostToolUse: [entry("post-edit", 180, editMatcher)],
    Stop: [entry("stop-reminder", 15)],
  };
}

/** Adds the harness hooks to a settings object, replacing older harness entries and keeping the rest. */
export function mergeHooks(settings, hooks) {
  const out = { ...settings, hooks: { ...(settings.hooks ?? {}) } };
  const ours = (group) => group.hooks?.some((h) => String(h.command ?? "").includes("scripts/harness/hooks/"));
  for (const [event, groups] of Object.entries(out.hooks)) out.hooks[event] = groups.filter((g) => !ours(g));
  for (const [event, groups] of Object.entries(hooks)) out.hooks[event] = [...(out.hooks[event] ?? []), ...groups];
  for (const [event, groups] of Object.entries(out.hooks)) if (groups.length === 0) delete out.hooks[event];
  return out;
}

// ---------- main ----------

async function main() {
  const o = parseArgs(process.argv.slice(2));
  if (o.version) {
    process.stdout.write(`Cairn ${VERSION} (${REVISION})\n`);
    return;
  }
  if (o.help) {
    const src = readFileSync(fileURLToPath(import.meta.url), "utf8");
    process.stdout.write(`${src.slice(src.indexOf("/**") + 4, src.indexOf("*/")).replace(/^ \* ?/gm, "")}\n`);
    return;
  }
  const targetDir = resolve(o.target ?? process.cwd());
  if (!existsSync(targetDir)) throw new Error(`${targetDir} does not exist.`);
  const gitRoot = git(targetDir, ["rev-parse", "--show-toplevel"]);
  if (gitRoot && realpathSync(gitRoot) !== realpathSync(targetDir)) {
    throw new Error(`${targetDir} is inside the Git checkout at ${gitRoot}. Run setup at the checkout root.`);
  }
  if (!gitRoot && git(targetDir, ["rev-parse", "--is-bare-repository"]) === "true") {
    throw new Error("Set up Cairn in a Git working tree rather than a bare repository.");
  }
  const configPath = join(targetDir, "harness.config.json");
  const existingConfig = existsSync(configPath) ? JSON.parse(readFileSync(configPath, "utf8")) : null;
  const a = await ask(o, existingConfig);
  const today = new Date().toISOString().slice(0, 10);
  const vars = {
    PROJECT: a.name,
    OWNER: a.owner,
    DEFAULT_BRANCH: a.defaultBranch,
    FLOW: a.flow,
    TODAY: today,
    HARNESS_VERSION: `v${VERSION}`,
  };
  const pythonVersion = o.pythonVersion ?? "3.12";
  const ciRunner = o.ciRunner ?? "ubuntu-24.04";
  if (!/^\d+\.\d+(?:\.\d+)?$/.test(pythonVersion)) throw new Error("--python-version must be a version such as 3.9 or 3.13.2.");
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(ciRunner)) throw new Error("--ci-runner must be one runner label.");
  const detected = detect(targetDir, { pythonVersion });
  vars.CI_RUNNER = ciRunner;
  vars.CI_SETUP = detected.ci.join("\n");

  const report = { written: [], updated: [], kept: [], skipped: [] };
  const write = (rel, content, kind = "written") => {
    const p = join(targetDir, rel);
    report[kind].push(rel);
    if (o.dryRun) return;
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, content);
    if (rel.startsWith(".githooks/") || /\.mjs$/.test(rel)) chmodSync(p, 0o755);
  };

  if (!git(targetDir, ["rev-parse", "--git-dir"])) {
    if (o.dryRun) report.written.push("(git init)");
    else execFileSync("git", ["init", "-q", "-b", a.defaultBranch], { cwd: targetDir });
  }

  // 1. Template files.
  for (const rel of walkFiles(TEMPLATE)) {
    if (!a.agents.has("claude") && (rel.startsWith(".claude/") || rel === "CLAUDE.md")) continue;
    if (!a.agents.has("codex") && rel.startsWith(".codex/")) continue;
    if (a.flow !== "release" && (rel.startsWith(".agents/skills/release/") || rel === ".github/workflows/release-tag.yml")) continue;
    const content = render(readFileSync(join(TEMPLATE, rel), "utf8"), vars, a.flow);
    const dest = join(targetDir, rel);
    const exists = existsSync(dest);
    const owned = HARNESS_OWNED.some((r) => r.test(rel));
    if (!exists || o.force) write(rel, content, exists ? "updated" : "written");
    else if (BLOCK_FILES.has(rel)) {
      const old = readFileSync(dest, "utf8");
      let merged = mergeBlock(old, content);
      if (rel === "CLAUDE.md" && !/^@AGENTS\.md\s*$/m.test(merged)) merged = `@AGENTS.md\n\n${merged}`;
      if (merged !== old) write(rel, merged, "updated");
      else report.kept.push(rel);
    } else if (owned && o.update) {
      if (readFileSync(dest, "utf8") !== content) write(rel, content, "updated");
      else report.kept.push(rel);
    } else report.skipped.push(rel);
  }

  // 2. harness.config.json: the project's values win; new keys are added.
  const fresh = {
    $comment: "Cairn settings. Docs: docs/harness/README.md. A change here is High risk.",
    project: a.name,
    owner: a.owner,
    defaultBranch: a.defaultBranch,
    flow: a.flow,
    branches: {
      prefixes: ["feat/", "fix/", "hotfix/", "chore/", "docs/", "refactor/", "perf/", "test/", "build/", "ci/"],
      exemptPrefixes: ["dependabot/", "renovate/", "revert/"],
      bannedWords: ["claude", "codex"],
      maxSlugLength: 50,
    },
    gate: detected.gate,
    envFiles: [".env"],
    rulesFiles: RULES_FILES,
    highRiskPaths: [],
    ownerMergesHeads: [],
    blockSnapshotUpdates: true,
  };
  const identity = { harnessVersion: VERSION, harnessRevision: REVISION };
  const config = existingConfig
    ? { ...fresh, ...existingConfig, project: a.name, owner: a.owner, flow: a.flow, defaultBranch: a.defaultBranch }
    : { ...fresh, ...identity };
  if (existingConfig) {
    config.branches = { ...fresh.branches, ...existingConfig.branches };
    if (o.update || o.force) Object.assign(config, identity);
    else if (existingConfig.harnessRevision !== REVISION) {
      console.warn("This project records a different Cairn build. Use --update to replace its installed harness files.");
    }
  }
  const configText = `${JSON.stringify(config, null, 2)}\n`;
  if (!existingConfig) write("harness.config.json", configText);
  else if (readFileSync(configPath, "utf8") !== configText) write("harness.config.json", configText, "updated");
  else report.kept.push("harness.config.json");

  // 3. Agent hook registration.
  const jsonMerge = (rel, editMatcher, withTimeout) => {
    const p = join(targetDir, rel);
    const old = existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : {};
    const next = mergeHooks(old, harnessHooks(editMatcher, withTimeout));
    const text = `${JSON.stringify(next, null, 2)}\n`;
    if (!existsSync(p)) write(rel, text);
    else if (readFileSync(p, "utf8") !== text) write(rel, text, "updated");
    else report.kept.push(rel);
  };
  if (a.agents.has("claude")) jsonMerge(".claude/settings.json", "Edit|Write|MultiEdit", true);
  if (a.agents.has("codex")) jsonMerge(".codex/hooks.json", "apply_patch|Edit|Write", false);

  // 4. Claude Code reads the shared skills through links.
  if (a.agents.has("claude")) {
    for (const skill of readdirSync(join(TEMPLATE, ".agents/skills"))) {
      if (a.flow !== "release" && skill === "release") continue;
      const link = join(targetDir, ".claude/skills", skill);
      let present = false;
      try {
        lstatSync(link);
        present = true;
      } catch {}
      if (present) {
        report.kept.push(`.claude/skills/${skill}`);
        continue;
      }
      report.written.push(`.claude/skills/${skill} → .agents/skills/${skill}`);
      if (o.dryRun) continue;
      mkdirSync(dirname(link), { recursive: true });
      try {
        symlinkSync(join("..", "..", ".agents", "skills", skill), link, "dir");
      } catch {
        cpSync(join(targetDir, ".agents/skills", skill), link, { recursive: true });
      }
    }
  }

  // 5. package.json scripts.
  const pkgPath = join(targetDir, "package.json");
  if (o.packageScripts && existsSync(pkgPath)) {
    const raw = readFileSync(pkgPath, "utf8");
    const pkg = JSON.parse(raw);
    pkg.scripts ??= {};
    const add = {
      "gate:pr": "node scripts/harness/gate.mjs pr --catch-up",
      "gate:release": "node scripts/harness/gate.mjs release",
      "pr:capture": "node scripts/harness/capture.mjs",
      "pr:check": "node scripts/harness/pr-check.mjs",
      "check-branch-name": "node scripts/harness/check-branch-name.mjs",
      "worktree:setup": "node scripts/harness/worktree-setup.mjs",
      "prove-red": "node scripts/harness/prove-red.mjs",
    };
    let changed = false;
    for (const [k, v] of Object.entries(add)) if (!pkg.scripts[k]) (pkg.scripts[k] = v), (changed = true);
    if (changed) write("package.json", `${JSON.stringify(pkg, null, raw.match(/^( +)"/m)?.[1].length ?? 2)}\n`, "updated");
  }

  // 6. Git hooks on, while retaining any active project hook directory.
  if (o.gitHooks && !o.dryRun) {
    const hooksPath = git(targetDir, ["config", "--get", "core.hooksPath"]);
    const defaultHooks = git(targetDir, ["rev-parse", "--git-path", "hooks"]);
    const hasDefaultHook = !hooksPath && defaultHooks &&
      ["pre-commit", "pre-push"].some((name) => existsSync(resolve(targetDir, defaultHooks, name)));
    if ((hooksPath && hooksPath !== ".githooks") || hasDefaultHook) {
      console.warn(`Existing Git hooks are active at ${hooksPath || defaultHooks}. Add Cairn to those hooks or switch to .githooks after reviewing them.`);
    } else if (git(targetDir, ["config", "core.hooksPath", ".githooks"]) === null) {
      console.warn("Could not enable Git hooks. Run git config core.hooksPath .githooks in the project when you have write access.");
    }
  }

  // ---------- report ----------
  const list = (title, items) => items.length && process.stdout.write(`\n${title}\n${items.map((i) => `  ${i}`).join("\n")}\n`);
  process.stdout.write(`\nCairn v${VERSION} → ${targetDir}${o.dryRun ? "  (dry run: nothing written)" : ""}\n`);
  process.stdout.write(`Project ${a.name} · owner ${a.owner} · ${a.flow} flow · default branch ${a.defaultBranch} · agents ${[...a.agents].join(", ")} · stack ${detected.stack}\n`);
  list("Written:", report.written);
  list("Updated:", report.updated);
  list("Left as they were (the project's own; --update rewrites only the harness's files, --force everything):", report.skipped);
  if (!config.gate?.pr?.length) console.warn("No PR checks detected. Add the project's existing checks to gate.pr in harness.config.json before opening a pull request.");
  const hasOrigin = git(targetDir, ["remote", "get-url", "origin"]) !== null;
  if (!hasOrigin) console.warn("No origin remote. You can verify locally. Connect the intended remote before pushing or opening a pull request.");
  const workflows = join(targetDir, ".github", "workflows");
  const otherWorkflows = existsSync(workflows) ? readdirSync(workflows) : [];
  if (otherWorkflows?.some((file) => /\.ya?ml$/.test(file) && file !== "verify.yml")) {
    console.warn("Existing GitHub workflows were kept. Review their triggers and runtimes alongside verify.yml before relying on hosted checks.");
  }
  process.stdout.write(`
Next:
  1. Read harness.config.json. Check the gate steps match this project's real checks.
  2. Fill in "Project facts" in AGENTS.md, the words in CONTEXT.md, and the invariants in
     .claude/agents/change-reviewer.md.
  3. Run the PR gate once: node scripts/harness/gate.mjs pr
  4. With a baseline commit, run node scripts/harness/check-branch-name.mjs chore/install-cairn
     before creating the install branch. Commit only the harness changes.${
    a.agents.has("codex") ? "\n  5. Codex: open Codex in this folder and run /hooks to trust the project hooks." : ""
  }${a.flow === "release" ? `\n  ${a.agents.has("codex") ? 6 : 5}. After the install merges and origin is connected, see docs/harness/releases.md to open the first release branch.` : ""}
`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(`setup: ${error.message}`);
    process.exit(1);
  });
}
