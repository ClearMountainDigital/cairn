#!/usr/bin/env node
/**
 * After a file edit (Claude Code Edit/Write, Codex apply_patch). Runs the gate.onEdit steps of
 * harness.config.json on the edited files, in the checkout that holds them, and reports a
 * failure back to the agent (exit 2). No onEdit steps: it does nothing.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve } from "node:path";
import { loadConfig, mainCheckout, matchesAny, repoRoot } from "../lib.mjs";

let payload = {};
try {
  payload = JSON.parse(readFileSync(0, "utf8") || "{}");
} catch {
  process.exit(0);
}
const cwd = payload.cwd || process.cwd();
const input = payload.tool_input ?? {};
const paths = new Set();
for (const key of ["file_path", "path", "notebook_path"]) if (typeof input[key] === "string") paths.add(input[key]);
const patch = typeof input.input === "string" ? input.input : typeof input.patch === "string" ? input.patch : typeof input.command === "string" ? input.command : "";
for (const m of patch.matchAll(/^\*\*\* (?:Add|Update) File: (.+)$/gm)) paths.add(m[1].trim());
if (paths.size === 0) process.exit(0);

const first = [...paths].map((p) => (isAbsolute(p) ? p : resolve(cwd, p))).find((p) => existsSync(p));
if (!first) process.exit(0);
const root = repoRoot(dirname(first));
const config = loadConfig(mainCheckout(root));
const steps = config.gate.onEdit ?? [];
if (steps.length === 0) process.exit(0);

const files = [...paths].map((p) => relative(root, isAbsolute(p) ? p : resolve(cwd, p))).filter((p) => !p.startsWith(".."));
const quote = (s) => `'${s.replace(/'/g, `'\\''`)}'`;
const failures = [];
for (const step of steps) {
  if (step.when && !files.some((f) => matchesAny(f, step.when))) continue;
  const picked = files.filter((f) => !step.files || new RegExp(step.files).test(f));
  if (step.run.includes("{files}") && picked.length === 0) continue;
  const command = step.run.replaceAll("{files}", picked.map(quote).join(" "));
  const r = spawnSync(command, { cwd: root, shell: true, encoding: "utf8", timeout: 170_000 });
  if (r.status !== 0) failures.push(`${step.name} — ${command}\n${`${r.stdout ?? ""}${r.stderr ?? ""}`.trim().slice(-4000)}`);
}
if (failures.length) {
  process.stderr.write(`${failures.join("\n\n")}\n\nFix this before the next edit.\n`);
  process.exit(2);
}
