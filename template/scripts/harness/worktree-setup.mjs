#!/usr/bin/env node
/**
 * Sets up a checkout for work (docs/harness/hooks.md): run it in every new worktree.
 *
 * 1. Git hooks: points core.hooksPath at .githooks (worktree-scoped in a linked worktree).
 * 2. Env files: copies each file named in harness.config.json "envFiles" (default [".env"])
 *    from the main checkout when this checkout has none.
 * 3. Node packages: when there is a package.json and no node_modules, and the main checkout has
 *    node_modules for the same lock file, clones them (copy-on-write where the disk allows).
 *    Otherwise it prints the install command.
 */
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { git, loadConfig, mainCheckout, repoRoot } from "./lib.mjs";

const root = repoRoot();
const main = mainCheckout(root);
const config = loadConfig(root);
const linked = (git(["rev-parse", "--absolute-git-dir"], { cwd: root }) ?? "").includes("/worktrees/");
const say = (s) => process.stdout.write(`${s}\n`);

if (existsSync(join(root, ".githooks"))) {
  if (linked) {
    git(["config", "extensions.worktreeConfig", "true"], { cwd: root });
    git(["config", "--worktree", "core.hooksPath", ".githooks"], { cwd: root });
  } else {
    git(["config", "core.hooksPath", ".githooks"], { cwd: root });
  }
  say("git hooks: on (.githooks)");
}

for (const name of config.envFiles ?? [".env"]) {
  const here = join(root, name);
  const there = join(main, name);
  if (!existsSync(here) && root !== main && existsSync(there)) {
    copyFileSync(there, here);
    say(`${name}: copied from the main checkout`);
  }
}

if (existsSync(join(root, "package.json")) && !existsSync(join(root, "node_modules"))) {
  const lock = ["package-lock.json", "pnpm-lock.yaml", "yarn.lock", "bun.lockb"].find((f) => existsSync(join(root, f)));
  const same =
    lock &&
    root !== main &&
    existsSync(join(main, "node_modules")) &&
    existsSync(join(main, lock)) &&
    readFileSync(join(root, lock)).equals(readFileSync(join(main, lock)));
  if (same) {
    const args = process.platform === "darwin" ? ["-cR"] : ["-R", "--reflink=auto"];
    const r = spawnSync("cp", [...args, join(main, "node_modules"), join(root, "node_modules")]);
    say(r.status === 0 ? "node_modules: cloned from the main checkout (same lock file)" : "node_modules: clone failed; run your package install");
  } else {
    const install = { "pnpm-lock.yaml": "pnpm install --frozen-lockfile", "yarn.lock": "yarn install --frozen-lockfile", "bun.lockb": "bun install" }[lock] ?? "npm ci";
    say(`node_modules: missing. Run: ${install}`);
  }
}
