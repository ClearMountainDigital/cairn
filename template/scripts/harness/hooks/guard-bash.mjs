#!/usr/bin/env node
/**
 * Before a shell command (Claude Code PreToolUse "Bash|Monitor", Codex PreToolUse "Bash").
 * docs/harness/hooks.md. Exit 2 with the reason on stderr refuses the command.
 *
 * Refuses:
 *   - bulk snapshot updates (docs/harness/testing.md)
 *   - skipping git hooks: --no-verify, -c core.hooksPath=…, changing core.hooksPath
 *   - a push straight to the default branch or a release branch
 *   - gh pr create / edit / merge that is not one command alone, or whose body or merge fails
 *     scripts/harness/pr-check.mjs
 *   - gh api writes to pull requests, and gh alias set
 *
 * It reads one command's text. It guards against drift, not against an agent set on getting
 * around it (docs/harness/pull-requests.md, "What the hook cannot stop").
 */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { currentBranch, isReleaseBranch, loadConfig, mainCheckout } from "../lib.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));

/** Splits a shell line into words. meta is true when an unquoted operator or substitution is used. */
export function tokenize(cmd) {
  const tokens = [];
  let cur = null;
  let meta = false;
  let i = 0;
  const push = () => {
    if (cur !== null) tokens.push(cur);
    cur = null;
  };
  while (i < cmd.length) {
    const c = cmd[i];
    if (c === "'") {
      const end = cmd.indexOf("'", i + 1);
      cur = (cur ?? "") + cmd.slice(i + 1, end < 0 ? cmd.length : end);
      i = end < 0 ? cmd.length : end + 1;
    } else if (c === '"') {
      let j = i + 1;
      let s = "";
      while (j < cmd.length && cmd[j] !== '"') {
        if (cmd[j] === "\\" && j + 1 < cmd.length) {
          s += cmd[j + 1];
          j += 2;
          continue;
        }
        if (cmd[j] === "$" || cmd[j] === "`") meta = true;
        s += cmd[j++];
      }
      cur = (cur ?? "") + s;
      i = j + 1;
    } else if (c === "\\" && i + 1 < cmd.length) {
      cur = (cur ?? "") + cmd[i + 1];
      i += 2;
    } else if (/\s/.test(c)) {
      if (c === "\n") meta = true;
      push();
      i++;
    } else if (/[;&|<>()`${}*?]/.test(c)) {
      meta = true;
      cur = (cur ?? "") + c;
      i++;
    } else {
      cur = (cur ?? "") + c;
      i++;
    }
  }
  push();
  return { tokens, meta };
}

const ALLOWED = {
  create: ["--base", "-B", "--head", "-H", "--title", "-t", "--body-file", "-F", "--draft", "-d", "--label", "-l",
    "--assignee", "-a", "--reviewer", "-r", "--milestone", "-m", "--project", "-p", "--no-maintainer-edit", "--dry-run", "--repo", "-R"],
  edit: ["--title", "-t", "--body-file", "-F", "--base", "-B", "--add-label", "--remove-label", "--add-assignee",
    "--remove-assignee", "--add-reviewer", "--remove-reviewer", "--add-project", "--remove-project", "--milestone",
    "-m", "--remove-milestone", "--repo", "-R"],
  merge: ["--merge", "-m", "--squash", "-s", "--rebase", "-r", "--match-head-commit", "--disable-auto",
    "--subject", "-t", "--body", "-b", "--body-file", "-F", "--author-email", "-A", "--repo", "-R"],
};
const TAKES_VALUE = new Set(["--base", "-B", "--head", "-H", "--title", "-t", "--body-file", "-F", "--label", "-l",
  "--assignee", "-a", "--reviewer", "-r", "--milestone", "-m", "--project", "-p", "--repo", "-R", "--add-label",
  "--remove-label", "--add-assignee", "--remove-assignee", "--add-reviewer", "--remove-reviewer", "--add-project",
  "--remove-project", "--match-head-commit", "--subject", "--body", "-b", "--author-email", "-A"]);

/** Reads the flags of a lone gh pr command. Returns { error } or { flags: Map, positional: [] }. */
function readFlags(words, sub) {
  const allowed = new Set(ALLOWED[sub === "new" ? "create" : sub]);
  const flags = new Map();
  const positional = [];
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (!w.startsWith("-")) {
      positional.push(w);
      continue;
    }
    const [name, inline] = w.includes("=") ? [w.slice(0, w.indexOf("=")), w.slice(w.indexOf("=") + 1)] : [w, undefined];
    // In a merge, -m/-r are --merge/--rebase and take no value.
    const takes = TAKES_VALUE.has(name) && !(sub === "merge" && ["-m", "-r"].includes(name));
    if (sub === "merge" && ["--delete-branch", "-d"].includes(name)) return { error: "Keep the branch until the post-merge handoff passes." };
    if (!allowed.has(name)) return { error: `the flag ${name} is not allowed on gh pr ${sub}.` };
    if (takes && inline === undefined) flags.set(name, words[++i]);
    else flags.set(name, inline ?? true);
  }
  return { flags, positional };
}

function refuse(message) {
  process.stderr.write(`REFUSED by the harness (docs/harness/hooks.md):\n\n${message}\n`);
  process.exit(2);
}

/** Runs the main checkout's pr-check (else this checkout's) in the session's folder. */
function prCheck(args, cwd) {
  const candidates = [join(mainCheckout(cwd), "scripts/harness/pr-check.mjs"), join(HERE, "..", "pr-check.mjs")];
  const script = candidates.find((f) => {
    try {
      readFileSync(f);
      return true;
    } catch {
      return false;
    }
  });
  const r = spawnSync(process.execPath, [script, ...args], { cwd, encoding: "utf8", timeout: 120_000 });
  return { ok: r.status === 0, out: `${r.stdout ?? ""}${r.stderr ?? ""}`.trim() };
}

export function judge(cmd, cwd, config) {
  const lower = cmd.toLowerCase();

  if (config.blockSnapshotUpdates) {
    const bulk = [
      /\b(vitest|jest)\b[^|;&\n]*\s(-u|--update|--updatesnapshot)(\s|$)/,
      /\bplaywright\b[^|;&\n]*--update-snapshots/,
      /--snapshot-update\b/,
      /\bcargo\s+insta\s+accept\b/,
      /\bupdate[_-]?snapshots?=/,
    ];
    if (bulk.some((r) => r.test(lower))) {
      return `Bulk snapshot update:\n\n  ${cmd}\n\nA bulk update turns every regression into a committed expectation in one keystroke.\nUpdate one file at a time, read its diff, and classify it in a TEST-CHANGE: block (docs/harness/testing.md).`;
    }
  }

  if (/\bgit\b[^|;&\n]*\s--no-verify\b/.test(cmd) || /\bgit\b[^|;&\n]*\scommit\b[^|;&\n]*\s-n(\s|$)/.test(cmd)) {
    return "Skipping git hooks (--no-verify). Agents never skip a hook. Fix what the hook reports.";
  }
  if (/\bgit\s+-c\s+core\.hookspath/i.test(cmd) || (/\bgit\s+config\b[^|;&\n]*core\.hookspath/i.test(cmd) && !/core\.hookspath\s+\.githooks\b/i.test(cmd) && !/--(get|unset)/.test(cmd))) {
    return "Changing core.hooksPath. The hooks live in .githooks; setup and worktree-setup.mjs set it.";
  }

  // A push straight to the default branch or a release branch.
  const push = /\bgit\s+push\b([^|;&\n]*)/.exec(cmd);
  if (push) {
    const { tokens } = tokenize(push[1]);
    const args = tokens.filter((t) => !t.startsWith("-"));
    const refspecs = args.slice(1);
    const protectedName = (n) => n === config.defaultBranch || isReleaseBranch(n);
    for (const spec of refspecs) {
      const [src, dst = src] = spec.replace(/^\+/, "").split(":");
      let name = dst.replace(/^refs\/heads\//, "");
      if (name === "HEAD") name = currentBranch(cwd);
      if (src === "" || spec.startsWith(":") || tokens.includes("--delete") || tokens.includes("-d")) {
        if (protectedName(name)) return `Deleting ${name} on the remote. ${config.owner} does that, if anyone.`;
        continue;
      }
      // Opening a release branch at the default branch is allowed (docs/harness/releases.md).
      if (isReleaseBranch(name) && src === `origin/${config.defaultBranch}`) continue;
      if (protectedName(name)) return `A push straight to ${name}. Work reaches ${name} through a pull request.`;
    }
    if (refspecs.length === 0 && !tokens.includes("--tags")) {
      const branch = currentBranch(cwd);
      if (protectedName(branch)) return `A push from ${branch} straight to the remote. Work reaches ${branch} through a pull request.`;
    }
  }

  if (/\bgh\s+alias\s+set\b/.test(cmd)) return "gh alias set: an alias could hide a pull request command.";

  if (/\bgh\s+api\b/.test(cmd)) {
    const pulls = /pulls|pullrequest|pull_request/i.test(cmd);
    const write = /(-X|--method)\s*=?\s*(POST|PUT|PATCH|DELETE)\b|\s(-f|-F|--field|--raw-field|--input)\b/i.test(cmd);
    if ((pulls && write) || /mutation[\s\S]*(mergePullRequest|updatePullRequest|createPullRequest|enablePullRequestAutoMerge)/i.test(cmd)) {
      return "Writing to a pull request through gh api. Use one lone gh pr create / edit / merge command, so the check runs.";
    }
  }

  const prCmd = /\bgh\s+pr\s+(create|new|edit|merge)\b/.exec(cmd);
  if (!prCmd) return null;
  const sub = prCmd[1];
  const { tokens, meta } = tokenize(cmd.trim());
  if (meta || tokens[0] !== "gh" || tokens[1] !== "pr" || tokens[2] !== sub) {
    return `gh pr ${sub} must be one command, alone: no cd, &&, ;, pipes, variables or $( … ) (docs/harness/pull-requests.md).\nIf this text is in a commit message, write the message to a file and use git commit -F <file>.`;
  }
  const parsed = readFlags(tokens.slice(3), sub);
  if (parsed.error) return `${parsed.error} See the allowed flags in docs/harness/pull-requests.md.`;
  const { flags, positional } = parsed;

  if (sub === "create" || sub === "new" || sub === "edit") {
    const file = flags.get("--body-file") ?? flags.get("-F");
    if (sub !== "edit" && !file) return "gh pr create needs --body-file <file>: a finished body the check can read.";
    if (file === "-") return "A body from standard input cannot be checked. Write it to a file.";
    if (file) {
      const path = isAbsolute(file) ? file : resolve(cwd, file);
      const args = ["--body-file", path];
      const base = flags.get("--base") ?? flags.get("-B");
      if (base && sub !== "edit") args.push("--base", base);
      const r = prCheck(args, cwd);
      if (!r.ok) return `The pull request body fails the check:\n\n${r.out}`;
    }
    return null;
  }

  // merge
  const number = positional[0];
  if (!number || !/^\d+$/.test(number)) return "Name the pull request number: gh pr merge <n> --merge --match-head-commit <sha>.";
  const head = flags.get("--match-head-commit");
  if (!head || head === true) return "Every agent merge names the reviewed commit: --match-head-commit <sha>.";
  const r = prCheck(["--pr", number, "--merge", "--head-commit", head], cwd);
  if (!r.ok) return `The merge is not the agent's to make:\n\n${r.out}`;
  return null;
}

function main() {
  let payload = {};
  try {
    payload = JSON.parse(readFileSync(0, "utf8") || "{}");
  } catch {
    // Fail closed: Claude Code blocks the command on this exit (onFailure "block").
    process.stderr.write("guard-bash: the hook input is not valid JSON, so the command was not checked.\n");
    process.exit(1);
  }
  const tool = payload.tool_name ?? "";
  // Monitor runs a shell command too, and Claude Code sends it through the Bash hooks.
  if (!/^(Bash|Monitor|shell|local_shell|exec_command|container\.exec)$/i.test(tool)) process.exit(0);
  let cmd = payload.tool_input?.command ?? payload.tool_input?.cmd ?? "";
  if (Array.isArray(cmd)) cmd = cmd.at(-1) ?? "";
  if (!cmd) process.exit(0);
  const cwd = payload.cwd || process.cwd();
  const config = loadConfig(mainCheckout(cwd));
  const reason = judge(String(cmd), cwd, config);
  if (reason) refuse(reason);
  process.exit(0);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) main();
