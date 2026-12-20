import { execFileSync } from "node:child_process";
import {
  chmodSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { walkFiles } from "./distribution.mjs";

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
const BLOCK_FILES = new Set(["AGENTS.md", "CLAUDE.md", "REVIEW.md"]);
const START = /<!-- harness:start[^>]*-->/;
const END = "<!-- harness:end -->";

const RULES_FILES = [
  "AGENTS.md",
  "CLAUDE.md",
  "REVIEW.md",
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

export const git = (cwd, args) => {
  try {
    return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return null;
  }
};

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

/**
 * A hook command that runs the main checkout's copy of a hook, else this checkout's.
 * failClosed: when neither copy exists, exit 1 with a repair message (Claude Code's
 * onFailure "block" then refuses the action) instead of letting it through.
 */
function hookCommand(name, { args = "", failClosed = false } = {}) {
  const rel = `scripts/harness/hooks/${name}.mjs`;
  const missing = failClosed
    ? `cat >/dev/null; echo "Cairn: ${rel} is missing. Run setup.mjs --update in this project." >&2; exit 1`
    : "cat >/dev/null";
  return (
    `f="$(git rev-parse --path-format=absolute --git-common-dir 2>/dev/null)/../${rel}"; ` +
    `[ -f "$f" ] || f="$(git rev-parse --show-toplevel 2>/dev/null)/${rel}"; ` +
    `if [ -f "$f" ]; then exec node "$f"${args ? ` ${args}` : ""}; fi; ${missing}`
  );
}

/**
 * The hook entries for one agent. Claude Code gets timeouts, status messages, the Monitor tool
 * on the guard, and onFailure "block" on the guard (Claude Code 2.1.295 or later). Codex's hook
 * entries take none of these fields (its documented examples have none).
 */
export function harnessHooks(agent) {
  const claude = agent === "claude";
  const entry = (name, { timeout, matcher, statusMessage, guard = false, args = "" }) => ({
    ...(matcher ? { matcher } : {}),
    hooks: [{
      type: "command",
      command: hookCommand(name, { args, failClosed: claude && guard }),
      ...(claude ? { timeout } : {}),
      ...(claude && statusMessage ? { statusMessage } : {}),
      ...(claude && guard ? { onFailure: "block" } : {}),
    }],
  });
  return {
    SessionStart: [entry("session-start", { timeout: 120 })],
    PreToolUse: [entry("guard-bash", {
      timeout: 180,
      matcher: claude ? "Bash|Monitor" : "Bash",
      statusMessage: "Cairn: checking the command",
      guard: true,
    })],
    PostToolUse: [entry("post-edit", {
      timeout: 180,
      matcher: claude ? "Edit|Write|MultiEdit" : "apply_patch|Edit|Write",
      statusMessage: "Cairn: checking the edited file",
    })],
    Stop: [entry("stop-reminder", { timeout: 15, args: claude ? "--claude" : "" })],
  };
}

const SETTINGS_SCHEMA = "https://json.schemastore.org/claude-code-settings.json";

/**
 * Claude Code permission rules. Deny rules hold in every permission mode and no hook can
 * override them, but they match only the plain form of a command, so guard-bash stays for the
 * rest. Allow rules spare a prompt for the read-only commands every Cairn skill runs; Claude
 * Code applies a project's allow rules only after the folder is trusted.
 */
export function harnessPermissions(defaultBranch) {
  return {
    deny: [
      "Bash(git push --no-verify *)",
      "Bash(git commit --no-verify *)",
      "Bash(git commit -n *)",
      `Bash(git push origin ${defaultBranch} *)`,
      "Bash(gh alias set *)",
    ],
    allow: [
      "Bash(git status *)",
      "Bash(git diff *)",
      "Bash(git log *)",
      "Bash(node scripts/harness/check-branch-name.mjs *)",
      "Bash(node scripts/harness/gate.mjs *)",
      "Bash(node scripts/harness/pr-check.mjs *)",
      "Bash(node scripts/harness/review-still-valid.mjs *)",
      "Bash(node scripts/harness/target-branch.mjs *)",
      "Bash(node scripts/harness/workspace.mjs status *)",
    ],
  };
}

/** Adds the harness permission rules to a Claude Code settings object, keeping the project's own. */
export function mergePermissions(settings, rules) {
  const current = settings.permissions ?? {};
  if (typeof current !== "object" || Array.isArray(current)) throw new Error("Expected permissions to be an object.");
  const permissions = { ...current };
  for (const [kind, list] of Object.entries(rules)) {
    const have = permissions[kind] ?? [];
    if (!Array.isArray(have)) throw new Error(`Expected permissions.${kind} to be a list.`);
    permissions[kind] = [...have, ...list.filter((rule) => !have.includes(rule))];
  }
  const { $schema, ...rest } = settings;
  return { $schema: $schema ?? SETTINGS_SCHEMA, ...rest, permissions };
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

export function readSettings(targetDir, rel) {
  const path = join(targetDir, rel);
  if (!existsSync(path)) return null;
  try {
    const raw = readFileSync(path, "utf8");
    const value = JSON.parse(raw);
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Expected a JSON object.");
    return { raw, value };
  } catch (error) {
    throw new Error(`${rel}: ${error.message}`, { cause: error });
  }
}

function pathEntryExists(path) {
  try {
    lstatSync(path);
    return true;
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    return false;
  }
}

function gitHookState(targetDir, initializeGit) {
  let activePath = git(targetDir, ["config", "--get", "core.hooksPath"]);
  let defaultHooks = git(targetDir, ["rev-parse", "--git-path", "hooks"]);
  let localPath = git(targetDir, ["config", "--local", "--get", "core.hooksPath"]);
  if (initializeGit) {
    const template = process.env.GIT_TEMPLATE_DIR ?? git(targetDir, ["config", "--path", "--get", "init.templateDir"]);
    const execPath = template === null ? git(targetDir, ["--exec-path"]) : null;
    const templateDir = template ?? (execPath && resolve(execPath, "../../share/git-core/templates"));
    const templateConfig = templateDir && resolve(targetDir, templateDir, "config");
    if (templateConfig && existsSync(templateConfig)) {
      localPath = git(targetDir, ["config", "--includes", "--file", templateConfig, "--get", "core.hooksPath"]);
      activePath = localPath ?? activePath;
    }
    defaultHooks = templateDir && join(templateDir, "hooks");
  }
  const hasDefaultHook = !activePath && defaultHooks &&
    ["pre-commit", "pre-push"].some((name) => existsSync(resolve(targetDir, defaultHooks, name)));
  let existing = null;
  if (activePath && activePath !== ".githooks") existing = activePath;
  else if (hasDefaultHook) existing = initializeGit ? ".git/hooks" : defaultHooks;
  return {
    existing,
    cairnEnabled: localPath === ".githooks",
  };
}

function existingHooksNotice(path) {
  return `Existing Git hooks are active at ${path}. Add Cairn to those hooks or switch to .githooks after reviewing them.`;
}

/** Build the complete installation plan using reads only. */
export function planInstallation({ targetDir, templateDir, options: o, answers: a, vars, settings, gate, identity }) {
  const existingConfig = settings?.value;
  const operations = [];
  const skipped = [];
  const warnings = [];
  const schedule = (kind, label, apply) => operations.push({ kind, label, apply });
  const write = (rel, content, kind = "written") => {
    schedule(kind, rel, () => {
      const path = join(targetDir, rel);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, content);
      if (rel.startsWith(".githooks/") || /\.mjs$/.test(rel)) chmodSync(path, 0o755);
    });
  };

  const initializeGit = git(targetDir, ["rev-parse", "--git-dir"]) === null;
  if (initializeGit) {
    if (git(targetDir, ["check-ref-format", "--branch", a.defaultBranch]) !== a.defaultBranch) {
      throw new Error(`Invalid default branch "${a.defaultBranch}".`);
    }
    schedule("written", "(git init)", () => execFileSync("git", ["init", "-q", "-b", a.defaultBranch], { cwd: targetDir }));
  }

  // 1. Template files.
  for (const rel of walkFiles(templateDir)) {
    if (!a.agents.has("claude") && (rel.startsWith(".claude/") || rel === "CLAUDE.md")) continue;
    if (!a.agents.has("codex") && rel.startsWith(".codex/")) continue;
    if (a.flow !== "release" && (rel.startsWith(".agents/skills/release/") || rel === ".github/workflows/release-tag.yml")) continue;
    const content = render(readFileSync(join(templateDir, rel), "utf8"), vars, a.flow);
    const dest = join(targetDir, rel);
    const exists = existsSync(dest);
    const owned = HARNESS_OWNED.some((r) => r.test(rel));
    if (!exists || o.force) write(rel, content, exists ? "updated" : "written");
    else if (BLOCK_FILES.has(rel)) {
      const old = readFileSync(dest, "utf8");
      let merged = mergeBlock(old, content);
      if (rel === "CLAUDE.md" && !/^@AGENTS\.md\s*$/m.test(merged)) merged = `@AGENTS.md\n\n${merged}`;
      if (merged !== old) write(rel, merged, "updated");
    } else if (owned && o.update) {
      if (readFileSync(dest, "utf8") !== content) write(rel, content, "updated");
    } else skipped.push(rel);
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
    gate,
    envFiles: [".env"],
    rulesFiles: RULES_FILES,
    highRiskPaths: [],
    ownerMergesHeads: [],
    blockSnapshotUpdates: true,
  };
  const config = existingConfig
    ? { ...fresh, ...existingConfig, project: a.name, owner: a.owner, flow: a.flow, defaultBranch: a.defaultBranch }
    : { ...fresh, ...identity };
  if (existingConfig) {
    config.branches = { ...fresh.branches, ...existingConfig.branches };
    if (o.update || o.force) Object.assign(config, identity);
    else if (existingConfig.harnessRevision !== identity.harnessRevision) {
      warnings.push("This project records a different Cairn build. Use --update to replace its installed harness files.");
    }
  }
  const configText = `${JSON.stringify(config, null, 2)}\n`;
  if (!existingConfig) write("harness.config.json", configText);
  else if (settings.raw !== configText) write("harness.config.json", configText, "updated");

  // 3. Agent hook registration.
  const registerHooks = (rel, agent) => {
    const current = readSettings(targetDir, rel);
    let next;
    try {
      const hooks = current?.value.hooks;
      if (hooks != null && (typeof hooks !== "object" || Array.isArray(hooks))) {
        throw new Error("Expected hooks to be an object keyed by event.");
      }
      next = mergeHooks(current?.value ?? {}, harnessHooks(agent));
      if (agent === "claude") next = mergePermissions(next, harnessPermissions(a.defaultBranch));
    } catch (error) {
      throw new Error(`${rel}: ${error.message}`, { cause: error });
    }
    const text = `${JSON.stringify(next, null, 2)}\n`;
    if (!current) write(rel, text);
    else if (current.raw !== text) write(rel, text, "updated");
  };
  if (a.agents.has("claude")) registerHooks(".claude/settings.json", "claude");
  if (a.agents.has("codex")) registerHooks(".codex/hooks.json", "codex");

  // Claude Code copies the git-ignored files named in .worktreeinclude into the worktrees it
  // makes. worktree-setup.mjs copies the same files for Codex and for worktrees made by hand.
  if (a.agents.has("claude")) {
    const path = join(targetDir, ".worktreeinclude");
    const old = existsSync(path) ? readFileSync(path, "utf8") : null;
    const have = new Set((old ?? "").split("\n").map((line) => line.trim()));
    const add = (config.envFiles ?? []).filter((name) => !have.has(name));
    if (add.length) {
      const text = old === null
        ? `# Git-ignored files Claude Code copies into a new worktree (Cairn: harness.config.json envFiles).\n${add.join("\n")}\n`
        : `${old.replace(/\s*$/, "")}\n${add.join("\n")}\n`;
      write(".worktreeinclude", text, old === null ? "written" : "updated");
    }
  }

  // 4. Claude Code reads the shared skills through links.
  if (a.agents.has("claude")) {
    for (const skill of readdirSync(join(templateDir, ".agents/skills"))) {
      if (a.flow !== "release" && skill === "release") continue;
      const rel = `.claude/skills/${skill}`;
      const link = join(targetDir, rel);
      if (pathEntryExists(link)) continue;
      schedule("written", `${rel} → .agents/skills/${skill}`, () => {
        mkdirSync(dirname(link), { recursive: true });
        try {
          symlinkSync(join("..", "..", ".agents", "skills", skill), link, "dir");
        } catch (error) {
          if (error.code === "EEXIST") throw error;
          cpSync(join(targetDir, ".agents/skills", skill), link, { recursive: true });
        }
      });
    }
  }

  // 5. package.json scripts.
  if (o.packageScripts && existsSync(join(targetDir, "package.json"))) {
    const { raw, value: pkg } = readSettings(targetDir, "package.json");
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

  // 6. Git hook registration.
  if (o.gitHooks) {
    const hooks = gitHookState(targetDir, initializeGit);
    if (hooks.existing) warnings.push(existingHooksNotice(hooks.existing));
    else if (!hooks.cairnEnabled) {
      schedule("updated", "(set core.hooksPath to .githooks)", () => {
        // Recheck after Git copies its templates and in case the config changed during setup.
        const current = gitHookState(targetDir, false);
        if (current.existing) return existingHooksNotice(current.existing);
        if (!current.cairnEnabled && git(targetDir, ["config", "--local", "core.hooksPath", ".githooks"]) === null) {
          return "Could not enable Git hooks. Run git config core.hooksPath .githooks in the project when you have write access.";
        }
      });
    }
  }

  if (!config.gate?.pr?.length) warnings.push("No PR checks detected. Add the project's existing checks to gate.pr in harness.config.json before opening a pull request.");
  if (git(targetDir, ["remote", "get-url", "origin"]) === null) {
    warnings.push("No origin remote. You can verify locally. Connect the intended remote before pushing or opening a pull request.");
  }
  const workflows = join(targetDir, ".github", "workflows");
  if (existsSync(workflows) && readdirSync(workflows).some((file) => /\.ya?ml$/.test(file) && file !== "verify.yml")) {
    warnings.push("Existing GitHub workflows were kept. Review their triggers and runtimes alongside verify.yml before relying on hosted checks.");
  }

  return {
    run({ dryRun }) {
      const report = { written: [], updated: [], skipped, warnings: [...warnings] };
      for (const { kind, label, apply } of operations) {
        if (!dryRun) {
          try {
            const warning = apply();
            if (typeof warning === "string") {
              report.warnings.push(warning);
              continue;
            }
          } catch (error) {
            throw new Error(`Could not complete ${label}: ${error.message}`, { cause: error });
          }
        }
        report[kind].push(label);
      }
      return report;
    },
  };
}
