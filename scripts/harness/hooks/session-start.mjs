#!/usr/bin/env node
/** Surface workspace and target guidance without changing the session checkout. */
import { readFileSync } from "node:fs";
import { git, loadConfig, mainCheckout, repoRoot, workspaceAdvice } from "../lib.mjs";

let payload = {};
try {
  payload = JSON.parse(readFileSync(0, "utf8") || "{}");
} catch {}
const cwd = repoRoot(payload.cwd || process.cwd());
if (git(["rev-parse", "--is-inside-work-tree"], { cwd }) !== "true") process.exit(0);

const config = loadConfig(mainCheckout(cwd));
const notes = ["Before the first task edit, run: node scripts/harness/workspace.mjs status."];
notes.push(workspaceAdvice(cwd, config));
notes.push("Before a pull request: node scripts/harness/gate.mjs pr --catch-up. Rules: AGENTS.md.");

process.stdout.write(JSON.stringify({
  hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: notes.join("\n\n") },
}));
