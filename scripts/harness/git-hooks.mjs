// One policy for the installer (including its preview) and every subsequent checkout.
import { spawnSync } from "node:child_process";
import { accessSync, constants, existsSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

function git(cwd, ...args) {
  const r = spawnSync("git", args, { cwd, encoding: "utf8" });
  if (r.status === 0) return r.stdout.trim();
  if (args[0] === "config" && args.includes("--get") && r.status === 1) return null;
  throw new Error(r.stderr?.trim() || "Could not read Git configuration.");
}

function activeHooks(path) {
  if (!path || !existsSync(path)) return false;
  return readdirSync(path).some((file) => {
    if (file.endsWith(".sample")) return false;
    const hook = join(path, file);
    try {
      accessSync(hook, constants.X_OK);
      return statSync(hook).isFile();
    } catch (e) {
      if (e.code === "EACCES" || e.code === "ENOENT") return false;
      throw e;
    }
  });
}

export function hookState(root, initialize = false) {
  let active = git(root, "config", "--get", "core.hooksPath");
  let hooks;
  if (initialize) {
    const template = process.env.GIT_TEMPLATE_DIR ?? git(root, "config", "--path", "--get", "init.templateDir")
      ?? resolve(git(root, "--exec-path"), "../../share/git-core/templates");
    const config = resolve(root, template, "config");
    if (template && existsSync(config)) {
      active = git(root, "config", "--includes", "--file", config, "--get", "core.hooksPath") ?? active;
    }
    hooks = template && resolve(root, template, "hooks");
  } else {
    hooks = resolve(root, git(root, "rev-parse", "--git-path", "hooks"));
  }
  if (active === ".githooks") return { enabled: true };
  if (active !== null || activeHooks(hooks)) {
    const path = active ?? ".git/hooks";
    return { path, warning: `Existing Git hooks are active at ${path}. Add Cairn to those hooks or switch to .githooks after reviewing them.` };
  }
  return { enabled: false };
}

export function enableGitHooks(root) {
  // Recheck after git init copied its templates or if another process changed the config.
  const state = hookState(root);
  if (state.enabled || state.warning) return state.warning;
  try {
    const linked = git(root, "rev-parse", "--absolute-git-dir") !== git(root, "rev-parse", "--path-format=absolute", "--git-common-dir");
    if (linked) git(root, "config", "--local", "extensions.worktreeConfig", "true");
    git(root, "config", linked ? "--worktree" : "--local", "core.hooksPath", ".githooks");
    if (!hookState(root).enabled) throw new Error("Git did not select .githooks.");
  } catch (e) {
    throw new Error(`Could not enable Git hooks. ${e.message}`, { cause: e });
  }
}
