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
 *   --force                 overwrite project files except a customized issue menu
 *   --version               print the installer version and source fingerprint
 *   --dry-run               preview file and Git changes, write nothing
 *   --no-package-scripts    do not add npm scripts to package.json
 *   --no-git-hooks          do not set core.hooksPath
 *   --git-hooks             allow registration after an earlier opt-out
 *   --package-scripts       allow adding npm scripts after an earlier opt-out
 *   --yes, -y               ask nothing; use the options and defaults
 *
 * Run again with --update to upgrade a project to a newer harness.
 */
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";
import { describeChecks, detect } from "./lib/detect.mjs";
import { distributionIdentity } from "./lib/distribution.mjs";
import { git, installedAgents, planInstallation, readSettings } from "./lib/installation-plan.mjs";
import { inspectProject, postMergeSteps } from "./template/scripts/harness/check-plan.mjs";
import { checkoutFiles } from "./template/scripts/harness/lib.mjs";

export { render, mergeBlock, mergeHooks } from "./lib/installation-plan.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const TEMPLATE = join(HERE, "template");
const { version: VERSION, revision: REVISION } = distributionIdentity(HERE);

function parseArgs(argv) {
  const o = {};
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
    else if (a === "--git-hooks") o.gitHooks = true;
    else if (a === "--package-scripts") o.packageScripts = true;
    else if (a === "--yes" || a === "-y") o.yes = true;
    else if (a === "--help" || a === "-h") o.help = true;
    else throw new Error(`Unknown option ${a}. Run with --help.`);
  }
  return o;
}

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
  return { ...answers, agents };
}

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
  const settings = readSettings(targetDir, "harness.config.json");
  const saved = settings?.value.installation;
  const legacy = !saved && settings?.value.harnessVersion;
  if (legacy) {
    // Carry forward the visible integrations rather than introducing a second client.
    const clients = installedAgents(targetDir);
    if (clients.length) o.agents ??= clients.join(",");
    o.gitHooks ??= git(targetDir, ["config", "--get", "core.hooksPath"]) === ".githooks";
    o.packageScripts ??= Boolean(readSettings(targetDir, "package.json")?.value.scripts?.["gate:pr"]);
  }
  o.agents ??= saved?.agents?.join(",") ?? "claude,codex";
  o.packageScripts ??= saved?.packageScripts ?? true;
  o.gitHooks ??= saved?.gitHooks ?? true;
  const a = await ask(o, settings?.value);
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

  const plan = planInstallation({
    targetDir,
    templateDir: TEMPLATE,
    options: o,
    answers: a,
    vars,
    settings,
    gate: detected.gate,
    identity: { harnessVersion: VERSION, harnessRevision: REVISION },
  });
  const project = gitRoot && inspectProject(plan.config, checkoutFiles(targetDir));
  const postMerge = postMergeSteps(plan.config.gate, "<pre-merge-commit>");
  const report = plan.run({ dryRun: o.dryRun });

  const list = (title, items) => items.length && process.stdout.write(`\n${title}\n${items.map((i) => `  ${i}`).join("\n")}\n`);
  process.stdout.write(`\nCairn v${VERSION} → ${targetDir}${o.dryRun ? "  (dry run: nothing written)" : ""}\n`);
  process.stdout.write(`Project ${a.name} · owner ${a.owner} · ${a.flow} flow · default branch ${a.defaultBranch} · agents ${[...a.agents].join(", ")} · stack ${detected.stack}\n`);
  process.stdout.write(`Git hooks: ${plan.hookSummary} · Add npm scripts: ${o.packageScripts ? "yes" : "no"}\n`);
  process.stdout.write(describeChecks(detected, plan.config.gate) + "\n");
  if (Array.isArray(postMerge) && postMerge.length) {
    list("Once these settings reach the target", postMerge.map(step => `postMerge  ${step.run} (${step.name})`));
  } else console.warn("No post-merge check can run. Set gate.postMerge before merging.");
  if (project) list("Review components in docs/harness/checks.md", project.notes);
  list("Written:", report.written);
  list("Updated:", report.updated);
  list("Removed:", report.removed);
  list("Left unchanged:", report.skipped);
  for (const warning of report.warnings) console.warn(warning);
  process.stdout.write(`
Next:
  1. Read harness.config.json. Check the gate steps match this project's real checks.
  2. Fill in "Project facts" in AGENTS.md, the words in CONTEXT.md, and the invariants in
     docs/harness/change-reviewer.md.
  3. Preview with node scripts/harness/gate.mjs pr --preview, then run node scripts/harness/gate.mjs pr.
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
