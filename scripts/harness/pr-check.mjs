#!/usr/bin/env node
/**
 * The pull request check — docs/harness/pull-requests.md.
 *
 *   pr-check.mjs --body-file <file> [--base <target>]   before gh pr create / gh pr edit
 *   pr-check.mjs --pr <n>                               the body on GitHub, as above
 *   pr-check.mjs --pr <n> --merge --head-commit <sha> before an agent merge
 *
 * Exit 0 passes, 1 fails (each problem printed), 2 could not check.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { carryReview, changedPaths, evidenceProblems, mergeEvidence, targetConfig } from "./pr-evidence.mjs";
import { git, isRulesFile, loadConfig, matchesAny, repoRoot, currentBranch, targetFor } from "./lib.mjs";

const FORMAT_LINE = "<!-- harness-pr: 2 -->";
const CASE_CODES = ["NEW-COVERAGE", "MAINTENANCE"];
const TEST_CODES = [
  "S-EXPECTED", "SELECTOR-DRIFT", "COUNTER-STANDARD", "BEHAVIOUR-CHANGED",
  "FIXTURE-DRIFT", "OWNER-DECISION", "REGRESSION", ...CASE_CODES,
];
const FIELDS = {
  "Risk & Rollback": ["Risk", "What could break", "Undo", "Release steps", "Live check"],
  Checklist: [
    "Requirements and proof", "Security and privacy", "Works with what users run", "Speed",
    "Accessibility", "Packages", "Docs and announcement", "Known limits", "Database changes", "Issues",
  ],
};
const NEVER_NONE = new Set(["Requirements and proof", "Undo"]);

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Read plain lines and a small set of explicit examples. Never splice evidence across a sample. */
export function visibleText(body, inline = "", problems = []) {
  let block;
  const lines = body.replace(/\r\n?/g, "\n").split("\n");
  const visible = lines.map((line, index) => {
    const number = index + 1;
    const reject = message => {
      problems.push("Line " + number + ": " + message);
      return "";
    };
    // Only a literal closing marker ends the current block. Read it before
    // interpreting any comments, escapes or inline examples.
    const fence = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (block?.marker) {
      if (fence && fence[1].startsWith(block.marker) && /^[ \t]*$/.test(fence[2])) block = undefined;
      return "";
    }
    if (block) {
      const end = line.indexOf("-->");
      if (end !== -1) {
        block = undefined;
        if (line.slice(end + 3).trim()) return reject("Put text after a comment on a new line.");
      }
      return "";
    }
    if (fence && !(fence[1][0] === "`" && fence[2].includes("`"))) {
      block = { marker: fence[1], number };
      return "";
    }

    // Inline examples must close on this line. Removing a comment must
    // preserve the surrounding words, including owner-only decisions.
    const tokens = /<!--|`+/g;
    let text = "", start = 0, token;
    while ((token = tokens.exec(line))) {
      text += line.slice(start, token.index);
      if (line[token.index - 1] === "\\") {
        return reject("Put escaped backticks or comment markers in a fenced example.");
      }
      if (token[0] === "<!--") {
        if (/^-?>/.test(line.slice(tokens.lastIndex))) return reject("Use a complete HTML comment or a fenced example.");
        const end = line.indexOf("-->", tokens.lastIndex);
        if (end === -1) {
          if (!/^ {0,3}$/.test(line.slice(0, token.index))) return reject("Start a multiline HTML comment on its own line.");
          block = { number };
          return "";
        }
        start = tokens.lastIndex = end + 3;
      } else {
        const from = tokens.lastIndex;
        let close;
        do { close = tokens.exec(line); } while (close && close[0] !== token[0]);
        if (!close) return reject("Close inline code with matching backticks on this line or use a fenced example.");
        const value = line.slice(from, close.index);
        text += /^[a-f0-9]{7,40}$/.test(value) ? value : inline;
        start = tokens.lastIndex;
      }
    }
    return text + line.slice(start);
  });
  if (block) problems.push("Line " + block.number + ": Close the " + (block.marker ? "code fence" : "HTML comment") + " before the end of the pull request.");
  // Never credit a header or path assembled from fragments around a sample.
  for (const [index, text] of visible.entries()) {
    if (!/^\s*TEST-CHANGE:/.test(text)) continue;
    if (text !== lines[index]) problems.push("Line " + (index + 1) + ": Write the TEST-CHANGE header in plain text.");
    if (visible[index + 1] !== lines[index + 1]) {
      problems.push("Line " + (index + 2) + ": Write the exact test path in plain text.");
      visible[index + 1] = "";
    }
  }
  return visible.join("\n");
}

/** Splits a body into its ## sections, in order. */
function sections(text) {
  const out = [];
  let current = null;
  for (const line of text.split("\n")) {
    const heading = /^## (.+?)\s*$/.exec(line);
    if (heading) {
      current = { title: heading[1], lines: [] };
      out.push(current);
    } else if (current) current.lines.push(line);
  }
  return out.map((s) => ({ title: s.title, text: s.lines.join("\n").trim() }));
}

/** The checkboxes in a piece of text: { ticked, label }. */
export function boxes(text) {
  return [...text.matchAll(/^\s*[-*] \[( |x|X)\] +(.+)$/gm)].map((m) => ({ ticked: m[1] !== " ", label: m[2].replace(/[*_`]/g, "").trim() }));
}

/** Reads the risk level from the Risk line; the highest level named at its start counts. */
export function riskLevel(answer) {
  const head = answer.toLowerCase().split(/[.;]/)[0];
  const words = head.match(/\b(low|medium|high)\b/g) ?? [];
  if (words.includes("high")) return "High";
  if (words.includes("medium")) return "Medium";
  if (words.includes("low")) return "Low";
  return null;
}

/** Parse a complete Issues answer. Never return a partial set of issue numbers. */
export function parseIssues(answer) {
  if (typeof answer !== "string" || /[\r\n]/.test(answer)) return null;
  const reason = /^None \(([^()]+)\)$/.exec(answer)?.[1].trim();
  if (reason) {
    const placeholder = /^(?:why|reason|tbd|todo|none|n\/a|<[^>]+>)$/i;
    if (!/\p{L}/u.test(reason) || placeholder.test(reason) || /#\d+|\/issues\/\d+|https?:\/\//i.test(reason)) return null;
    return { fixes: [], partOf: [], reason };
  }
  const issues = { fixes: [], partOf: [], reason: null };
  const seen = new Set();
  for (const item of answer.split(",")) {
    const match = /^(Fixes|Part of) #([1-9]\d*)$/.exec(item.trim());
    if (!match) return null;
    const number = Number(match[2]);
    if (!Number.isSafeInteger(number) || seen.has(number)) return null;
    seen.add(number);
    if (match[1] === "Fixes") issues.fixes.push(number);
    else issues.partOf.push(number);
  }
  return issues;
}

function hasAnswer(value) {
  return value && /[\p{L}\p{N}]/u.test(value) && !/^(?:none|tbd|todo|n\/a|<[^>]+>)[.!]?$/i.test(value);
}

// The two additional codes describe added coverage and work on passing
// tests. Neither can account for losing a file or changing a failing test.
function caseEvidence(lines, start, code, path, status, add) {
  const problem = message => add(`TEST-CHANGE: ${path} — ${message}`);
  if (status === "D") problem(`${code} cannot explain a deleted file.`);
  else if (status !== "M" && status !== "A") problem("Name a changed or added file in this pull request.");
  else if (status === "A" && code === "MAINTENANCE") problem("MAINTENANCE requires an existing file. Use NEW-COVERAGE for additions.");

  const fields = new Map();
  for (let i = start; /^[ \t]+\S/.test(lines[i] ?? ""); i++) {
    const [, label, value] = /^(Case|Catches|Proof|Baseline|Replaces):[ \t]*(.*)$/.exec(lines[i].trim()) ?? [];
    if (!label) continue;
    if (label === "Replaces") problem(`A Replaces: line cannot be used with ${code}.`);
    if (fields.has(label)) problem(`Give each case a separate block with one ${label}: line.`);
    fields.set(label, value);
  }
  const required = ["Case", "Catches", "Proof"];
  if (code === "MAINTENANCE") required.push("Baseline");
  for (const key of required) {
    if (!hasAnswer(fields.get(key))) problem(`Give a concrete ${key}: value.`);
  }
}

/**
 * Checks a body. mode: "open" (no ticked box allowed) or "merge" (every box must be ticked).
 * Returns { problems, info }.
 */
export function checkBody(body, { owner, mode = "open", changedTests = [], changedFiles = [] }) {
  const problems = [];
  const add = (p) => problems.push(p);
  if (body.trimStart().split(/\r?\n/, 1)[0].trimEnd() !== FORMAT_LINE) add(`The body must start with the line ${FORMAT_LINE}.`);

  const text = visibleText(body, "", problems);
  const all = sections(text);
  const needsTitle = `Needs ${owner}`;
  const lookTitle = `For ${owner} to look at`;
  const order = ["Summary", "Motivation & Context", "Key Changes", "Proof", "How to Test",
    needsTitle, "Risk & Rollback", "QA/QC", "Checklist", "Technical details"];
  const titles = all.map((s) => s.title);
  if (titles.includes(lookTitle)) order.splice(order.indexOf(needsTitle) + 1, 0, lookTitle);
  if (titles.join("|") !== order.join("|")) {
    add(`The sections must be, in this order: ${order.map((t) => `"## ${t}"`).join(", ")}` +
      ` (optional "## ${lookTitle}" after "${needsTitle}"). Found: ${titles.map((t) => `"${t}"`).join(", ") || "none"}.`);
  }
  const get = (title) => all.find((s) => s.title === title)?.text ?? "";
  for (const t of order) if (all.some((s) => s.title === t) && get(t) === "") add(`"## ${t}" is empty. Fill in the section.`);

  const summary = get("Summary");
  for (const label of ["Before", "Now"]) {
    if (!new RegExp(`\\*\\*${label}:\\*\\*[ \\t]*\\S`).test(summary)) add(`Summary needs a "**${label}:**" line with text after it.`);
  }

  if (/^None\b/i.test(get("Motivation & Context"))) add("Motivation & Context needs a reason.");
  if (!/^[-*] +(?!None\b)\S/im.test(get("Key Changes"))) add("Key Changes needs a bullet describing the change.");
  // A numbered step can consist solely of an inline command. Leave the evidence parser unchanged.
  const steps = sections(visibleText(body, "inline-code")).find(s => s.title === "How to Test")?.text ?? "";
  if (!/^1\. +(?!None\b)\S/im.test(steps)) add("How to Test needs numbered steps starting at 1.");
  if (!/^\*\*Expected result:\*\*[ \t]+(?!None\b)\S/im.test(steps)) add("How to Test needs **Expected result:** with an observable outcome.");

  const proof = get("Proof");
  if (!/^Screen change: (yes|no, \S.*)$/m.test(proof) || (proof.match(/^Screen change:/gm) ?? []).length !== 1) add('Proof must have the line "Screen change: yes" or "Screen change: no, <the reason>".');

  if (/^Screen change: yes$/m.test(proof)) {
    const images = [...proof.matchAll(/!\[([^\]\n]+)\]\(\S+?\)/g)].map((m) => m[1]);
    if (images.length < 2) add("Proof needs separate desktop and phone screenshots.");
    for (const width of ["desktop", "phone"]) {
      if (!images.some((alt) => new RegExp(`\\b${width}\\b`, "i").test(alt))) {
        add(`Proof needs a Markdown screenshot with "${width}" in its alt text.`);
      }
    }
    if (!/^\*\*Walkthrough:\*\*[ \t]+(?!None\b)\S/im.test(proof)) add("Proof needs **Walkthrough:** with steps and the observed result.");
  }

  const needs = get(needsTitle);
  const needBoxes = boxes(needs);
  const info = { boxes: needBoxes, forCommit: null, risk: null };
  if (needs && !/^None\b/i.test(needs) && needBoxes.length === 0) add(`"${needsTitle}" must say "None" or list checkboxes.`);
  if (needBoxes.length) {
    const fc = /^For commit:\s*`?([0-9a-f]{7,40})`?\s*$/m.exec(needs);
    if (!fc) add(`"${needsTitle}" has boxes, so it needs a "For commit: <head commit>" line.`);
    else info.forCommit = fc[1];
  }
  for (const section of all) {
    if (section.title !== needsTitle && boxes(section.text).length) add(`Only "${needsTitle}" may contain checkboxes.`);
  }
  const merges = new RegExp(`^${escape(owner)} merges\\b`, "i");
  for (const b of needBoxes) {
    if (!merges.test(b.label) && new RegExp(`${escape(owner)} merges`, "i").test(b.label)) {
      add(`A box names "${owner} merges" but does not start with it: "${b.label}".`);
    }
  }

  const qa = get("QA/QC");
  for (const h of ["Checked by machine", "Checked by the agent"]) {
    const m = new RegExp(`^### ${h}[ \\t]*(?:\\n|$)([\\s\\S]*?)(?=^### |$(?![\\s\\S]))`, "m").exec(qa);
    if (!m) add(`QA/QC needs a "### ${h}" list.`);
    else if (!m[1].trim()) add(`"### ${h}" is empty.`);
  }

  const answers = {};
  for (const [section, items] of Object.entries(FIELDS)) {
    for (const item of items) {
      const m = new RegExp(`^- \\*\\*${escape(item)}:\\*\\*[ \\t]*(.*)$`, "m").exec(get(section));
      if (!m || !m[1].trim()) {
        add(`${section}: "- **${item}:**" needs an answer.`);
        continue;
      }
      answers[item] = m[1].trim();
      if (NEVER_NONE.has(item) && /^None\b/i.test(answers[item])) add(`${section}: "${item}" is never "None".`);
    }
  }
  if (answers.Risk) {
    info.risk = riskLevel(answers.Risk);
    if (!/^(Low|Medium|High)\b[\s,:.()-]+\w/i.test(answers.Risk)) add('Risk & Rollback: "Risk" starts with Low, Medium or High, then the reason.');
    if (info.risk === "High" && !needBoxes.some((b) => /^Read and approve\b/i.test(b.label))) {
      add(`Risk is High, so "${needsTitle}" needs a "- [ ] Read and approve: <why>" box.`);
    }
    if (info.risk !== "Low" && answers["Live check"] && /^None\b/i.test(answers["Live check"])) {
      add('Risk & Rollback: "Live check" is required for Medium and High risk.');
    }
  }

  const tech = get("Technical details");
  for (const label of ["Cause", "Change", "Tests"]) {
    if (!new RegExp(`\\*\\*${label}:\\*\\*[ \\t]*\\S`).test(tech)) add(`Technical details needs a "**${label}:**" line with text.`);
  }

  const gate = [...tech.matchAll(/^\*\*Gate:\*\*[ \t]*([^\n]*)$/gm)];
  const review = [...tech.matchAll(/^\*\*Review:\*\*[ \t]*([^\n]*)$/gm)];
  const gateResult = /^passed on ([a-f0-9]{40})\.?$/i.exec(gate[0]?.[1].trim());
  const reviewResult = /^(clean on|carried from) ([a-f0-9]{40})\.?$/i.exec(review[0]?.[1].trim());
  info.gate = gateResult?.[1];
  info.review = reviewResult?.[2];
  info.carry = reviewResult?.[1].toLowerCase() === "carried from";
  const ownerOnly = mode === "open" && needBoxes.some((b) => merges.test(b.label));
  const reportedFailure = (line) => ownerOnly && /^failed on [a-f0-9]{40}\.?$/i.test(line?.[1].trim());
  if (gate.length !== 1 || (!info.gate && !reportedFailure(gate[0]))) add("Technical details needs one **Gate:** passed on <full SHA> line.");
  if (review.length !== 1 || (!info.review && !reportedFailure(review[0]))) add("Technical details needs one **Review:** clean on <full SHA> or carried from <full SHA> line.");

  // Exempt exactly the Issues row we read in Checklist. A second row or hidden
  // text on that line would make the visible answer ambiguous.
  const issueRow = /^[ \t]*- \*\*Issues:\*\*[ \t]*(.*)$/gm;
  const rows = [...body.matchAll(issueRow)];
  const continued = /^- \*\*Issues:\*\*.*\n\s*(?!- \*\*)\S/m.test(get("Checklist"));
  info.issues = rows.length === 1 && rows[0][1].trim() === answers.Issues && !continued
    ? parseIssues(answers.Issues) : null;
  if (!info.issues) {
    add('Checklist: use one Issues line. List each issue once, e.g. "Fixes #12, Part of #34", or explain the omission, e.g. "None (editorial correction without a ticket)".');
  }
  const withoutIssues = body.replace(issueRow, "");
  const closing = /\b(close[sd]?|fix(?:e[sd])?|resolve[sd]?)(?:[ \t]*:)?\s+(?:(?:[\w.-]+\/[\w.-]+)?#|https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/issues\/)\d+/i.exec(withoutIssues);
  if (closing) add(`"${closing[0]}" outside the Issues line would close that issue. Write "follow-up #<n>" or move it to Issues.`);

  // A filename in the summary or Tests line is not an explanation of a change.
  const status = new Map(changedFiles.map(file => [file.path, file.status]));
  const declared = new Set();
  const lines = tech.split("\n");
  for (const [index, line] of lines.entries()) {
    if (!/^TEST-CHANGE:/.test(line)) continue;
    const [, code, issue] = /^TEST-CHANGE:[ \t]+([A-Z-]+)(?:[ \t]+\(#(\d+)\))?\s*$/.exec(line) ?? [];
    if (!TEST_CODES.includes(code)) {
      add(`"${line}" is not one of: ${TEST_CODES.join(", ")}.`);
      continue;
    }
    if (mode === "merge" && code === "REGRESSION") add("A REGRESSION must be resolved before merging.");
    if (code === "BEHAVIOUR-CHANGED" && !issue) add("TEST-CHANGE: BEHAVIOUR-CHANGED needs an issue number (#123).");
    const path = /^\s+(\S.*)$/.exec(lines[index + 1] ?? "")?.[1].trim();
    const reason = /^\s+(\S.*)$/.exec(lines[index + 2] ?? "")?.[1].trim();
    const detailed = CASE_CODES.includes(code);
    if (!path || !reason || /^None\b/i.test(reason) || changedTests.includes(reason) ||
        (detailed && (!hasAnswer(reason) || /^(Case|Catches|Proof|Baseline|Replaces):/.test(reason) || status.has(reason)))) {
      add("Each TEST-CHANGE: block needs an indented test path and an indented reason on separate lines.");
      continue;
    }
    if (detailed) caseEvidence(lines, index + 3, code, path, status.get(path), add);
    declared.add(path);
  }
  for (const file of changedTests) {
    if (!declared.has(file)) add(`The test ${file} changed or was deleted, so a TEST-CHANGE: block must name it (docs/harness/testing.md).`);
  }

  for (const b of needBoxes) {
    if (mode === "open" && b.ticked) add(`The box "${b.label}" is ticked. Only ${owner} ticks a box, on GitHub.`);
  }
  return { problems, info };
}

function gh(args) {
  return execFileSync("gh", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 60_000 });
}

/** The merge rules: returns the problems that make this merge the owner's. */
export function mergeProblems(options) {
  const { pr, config } = options;
  const info = options.info ?? {};
  const owner = config.owner;
  const problems = evidenceProblems({ ...options, info });
  if (!Array.isArray(info.boxes) || !info.risk) return [...problems, "Missing PR checklist or risk assessment."];
  const add = (p) => problems.push(p);
  const base = pr.baseRefName;
  const head = pr.headRefName;
  const main = config.defaultBranch;
  if (pr.state && pr.state !== "OPEN") add(`The pull request is ${pr.state}, not open.`);
  for (const b of info.boxes) {
    if (new RegExp(`^${escape(owner)} merges\\b`, "i").test(b.label)) add(`"${b.label}": ${owner} merges this one.`);
    else if (!b.ticked) add(`The box "${b.label}" is not ticked. Tell ${owner} and wait.`);
  }
  if (info.boxes.length && (!info.forCommit || !pr.headRefOid.startsWith(info.forCommit))) {
    add(`"For commit: ${info.forCommit}" is not the head commit ${pr.headRefOid}. Untick, update the line, and ask ${owner} again.`);
  }
  const files = (pr.files ?? []).map((f) => f.path);
  const rules = files.filter((f) => isRulesFile(f, config));
  const approved = info.boxes.some((b) => /^Read and approve\b/i.test(b.label) && b.ticked);
  if ((info.risk === "High" || rules.length) && !approved) {
    add(`${info.risk === "High" ? "Risk is High" : `It changes rules files (${rules.join(", ")})`}, so ${owner} must tick "Read and approve".`);
  }
  const risky = files.filter((f) => matchesAny(f, config.highRiskPaths));
  if (risky.length && !approved) add(`It changes high-risk paths (${risky.join(", ")}), so ${owner} must tick "Read and approve".`);
  if (config.flow === "release") {
    if (head === main) add(`${main} into ${base}: ${owner} merges this one.`);
    if (base === main && !head.startsWith("hotfix/")) add(`Only a hotfix/ branch merges into ${main} by an agent. ${owner} merges ${head}.`);
    if (base.startsWith("release/") && head.startsWith("release/")) add(`A release branch into another: ${owner} merges this one.`);
  }
  for (const extra of config.ownerMergesHeads ?? []) {
    if (new RegExp(extra).test(head)) add(`Branches matching ${extra} are merged by ${owner}.`);
  }
  return problems;
}

function main() {
  const args = process.argv.slice(2);
  const value = (flag) => {
    const i = args.indexOf(flag);
    return i >= 0 ? args[i + 1] : undefined;
  };
  const root = repoRoot();
  let config;
  const bodyFile = value("--body-file");
  const prNumber = value("--pr");
  const merge = args.includes("--merge");
  const problems = [];
  let body;
  let pr = null;

  try {
    if (prNumber) {
      const fields = "body,headRefOid,baseRefOid,baseRefName,headRefName,state";
      pr = JSON.parse(gh(["pr", "view", prNumber, "--json", merge ? fields + ",reviews" : fields]));
      body = pr.body;
    } else if (bodyFile) {
      body = readFileSync(bodyFile, "utf8");
    } else {
      console.error("Usage: pr-check.mjs --body-file <file> | --pr <n> [--merge --head-commit <sha>]");
      process.exit(2);
    }
  } catch (error) {
    console.error(`pr-check: could not read the pull request body: ${error.message.split("\n")[0]}`);
    process.exit(2);
  }

  process.chdir(root); // Resolve relative body paths first, then compare from the repository root.
  if (pr && ![pr.baseRefOid, pr.headRefOid].every(sha => /^[0-9a-f]{40}$/.test(sha))) {
    throw new Error("Missing full PR base or head.");
  }
  if (pr && value("--base") && value("--base") !== pr.baseRefName) throw new Error("--base must match the PR target.");
  let diff = { files: [], tests: [] };
  let evidence;
  let expectedTarget;
  if (merge) {
    if (!pr) throw new Error("--merge needs --pr <n>.");
    evidence = mergeEvidence(pr);
    config = evidence.config;
    // Compare the exact GitHub commits. This also covers deleted paths and large file lists.
    diff = changedPaths(config, pr.baseRefOid, pr.headRefOid);
    pr.files = diff.files;
  } else {
    config = loadConfig(root);
    const branch = pr?.headRefName ?? currentBranch();
    const target = value("--base") ?? pr?.baseRefName ?? targetFor(branch, config);
    const resolve = (ref) => git(["rev-parse", "--verify", "--quiet", "--end-of-options", ref + "^{commit}"]);
    const targetCommit = pr?.baseRefOid ?? resolve("refs/remotes/origin/" + target) ?? resolve("refs/heads/" + target);
    if (value("--base") && !targetCommit) throw new Error("Fetch the requested target before checking this PR.");
    if (targetCommit) config = targetConfig(targetCommit) ?? config;
    expectedTarget = targetFor(branch, config);
    const base = targetCommit && git(["merge-base", targetCommit, pr?.headRefOid ?? "HEAD"]);
    if (targetCommit && !base) throw new Error("Fetch the pull request and target history before checking tests.");
    if (base) diff = changedPaths(config, base, pr?.headRefOid);
  }

  const { problems: bodyProblems, info } = checkBody(body, {
    owner: config.owner, mode: merge ? "merge" : "open", changedTests: diff.tests, changedFiles: diff.files,
  });
  problems.push(...bodyProblems);
  if (!merge && value("--base") && value("--base") !== expectedTarget) {
    // The owner takes release backports and merges from a separate checkout.
    const ownerMerge = info.boxes.some((box) => new RegExp(`^${escape(config.owner)} merges\\b`, "i").test(box.label));
    if (!ownerMerge || config.flow !== "release") problems.push("Expected PR target " + expectedTarget + ".");
  }
  if (merge) {
    const reviewCarried = info.carry && carryReview(pr.baseRefOid, evidence.expectedTarget, info.review, pr.headRefOid);
    problems.push(...mergeProblems({ pr, info, headCommit: value("--head-commit"), reviewCarried, ...evidence }));
  }

  if (problems.length) {
    console.error(`pr-check: ${problems.length} problem(s) (docs/harness/pull-requests.md):`);
    for (const p of problems) console.error(`  - ${p}`);
    process.exit(1);
  }
  console.log(merge ? "pr-check: the merge is allowed." : "pr-check: the body passes.");
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith("pr-check.mjs")) {
  try {
    main();
  } catch (error) {
    console.error("pr-check: " + error.message);
    process.exitCode = 2;
  }
}
