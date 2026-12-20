#!/usr/bin/env node
/**
 * The pull request check — docs/harness/pull-requests.md.
 *
 *   pr-check.mjs --body-file <file> [--base <target>]   before gh pr create / gh pr edit
 *   pr-check.mjs --pr <n>                               the body on GitHub, as above
 *   pr-check.mjs --pr <n> --merge [--head-commit <sha>] before an agent merge
 *
 * Exit 0 passes, 1 fails (each problem printed), 2 could not check.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { git, isRulesFile, loadConfig, matchesAny, repoRoot, currentBranch, targetFor } from "./lib.mjs";

const FORMAT_LINE = "<!-- harness-pr: 2 -->";
const TEST_CODES = ["S-EXPECTED", "SELECTOR-DRIFT", "COUNTER-STANDARD", "BEHAVIOUR-CHANGED", "FIXTURE-DRIFT", "OWNER-DECISION", "REGRESSION"];
const DEFAULT_TEST_FILES = "(^|/)(__tests__|tests?|e2e|spec)/|\\.(test|spec)\\.[a-z0-9]+$|_test\\.(go|py)$|(^|/)test_[^/]*\\.py$";
const FIELDS = {
  "Risk & Rollback": ["Risk", "What could break", "Undo", "Release steps", "Live check"],
  Checklist: [
    "Requirements and proof", "Security and privacy", "Works with what users run", "Speed",
    "Accessibility", "Packages", "Docs and announcement", "Known limits", "Database changes", "Issues",
  ],
};
const NEVER_NONE = new Set(["Requirements and proof", "Undo"]);

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Removes comments, fenced code and inline code, so samples are not read as the body. */
export function visibleText(body, inline = "") {
  return body
    .replace(/\r\n?/g, "\n")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/^(```|~~~)[\s\S]*?^\1[^\n]*$/gm, "")
    .replace(/`[^`\n]*`/g, inline);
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

/**
 * Checks a body. mode: "open" (no ticked box allowed) or "merge" (every box must be ticked).
 * Returns { problems, info }.
 */
export function checkBody(body, { owner, mode = "open", changedTests = [] }) {
  const problems = [];
  const add = (p) => problems.push(p);
  if (body.trimStart().split(/\r?\n/, 1)[0].trimEnd() !== FORMAT_LINE) add(`The body must start with the line ${FORMAT_LINE}.`);

  // Keep inline commands as content without treating their examples as headings or boxes.
  const text = visibleText(body, "inline-code");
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
  const steps = get("How to Test");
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
  for (const label of ["Cause", "Change", "Tests", "Gate", "Review"]) {
    if (!new RegExp(`\\*\\*${label}:\\*\\*[ \\t]*\\S`).test(tech)) add(`Technical details needs a "**${label}:**" line with text.`);
  }

  // A closing word before an issue number closes it on GitHub; only the Issues line may do that.
  const withoutIssues = body.replace(/^- \*\*Issues:\*\*.*$/m, "");
  const closing = /\b(close[sd]?|fix(?:e[sd])?|resolve[sd]?)\s*:?\s+#\d+/i.exec(withoutIssues);
  if (closing) add(`"${closing[0]}" outside the Issues line would close that issue. Write "follow-up #<n>" or move it to Issues.`);

  // TEST-CHANGE blocks.
  const declared = [...tech.matchAll(/TEST-CHANGE:\s*([A-Z-]+)/g)].map((m) => m[1]);
  for (const code of declared) if (!TEST_CODES.includes(code)) add(`"TEST-CHANGE: ${code}" is not one of: ${TEST_CODES.join(", ")}.`);
  for (const file of changedTests) {
    if (!declared.length || !tech.includes(file)) add(`The test ${file} changed or was deleted, so a TEST-CHANGE: block must name it (docs/harness/testing.md).`);
  }

  for (const b of needBoxes) {
    if (mode === "open" && b.ticked) add(`The box "${b.label}" is ticked. Only ${owner} ticks a box, on GitHub.`);
  }
  return { problems, info };
}

/** The tests the branch changed or deleted (not added) since it left its target. */
export function changedTestFiles(config, base) {
  const out = git(["-c", "core.quotePath=false", "diff", "--name-only", "--diff-filter=MDR", "--end-of-options", base, "--"], { allowFail: false });
  const pattern = config.testFiles ?? DEFAULT_TEST_FILES;
  return out.split("\n").filter(Boolean).filter((f) => new RegExp(pattern).test(f));
}

function gh(args) {
  return execFileSync("gh", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 60_000 });
}

/** The merge rules: returns the problems that make this merge the owner's. */
export function mergeProblems({ pr, info, config, headCommit }) {
  const owner = config.owner;
  const problems = [];
  const add = (p) => problems.push(p);
  const base = pr.baseRefName;
  const head = pr.headRefName;
  const main = config.defaultBranch;
  if (pr.state && pr.state !== "OPEN") add(`The pull request is ${pr.state}, not open.`);
  if (!headCommit) add("Every agent merge names the reviewed commit: add --match-head-commit <sha>.");
  else if (!pr.headRefOid.startsWith(headCommit) && !headCommit.startsWith(pr.headRefOid)) {
    add(`--match-head-commit ${headCommit} is not the pull request's head commit ${pr.headRefOid}.`);
  }
  for (const b of info.boxes) {
    if (new RegExp(`^${escape(owner)} merges\\b`, "i").test(b.label)) add(`"${b.label}": ${owner} merges this one.`);
    else if (!b.ticked) add(`The box "${b.label}" is not ticked. Tell ${owner} and wait.`);
  }
  if (info.boxes.length && info.forCommit && !pr.headRefOid.startsWith(info.forCommit)) {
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
  const config = loadConfig(root);
  const bodyFile = value("--body-file");
  const prNumber = value("--pr");
  const merge = args.includes("--merge");
  const problems = [];
  let body;
  let pr = null;

  try {
    if (prNumber) {
      pr = JSON.parse(gh(["pr", "view", prNumber, "--json", "body,headRefOid,baseRefName,headRefName,files,state"]));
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

  let changedTests = [];
  if (!merge) {
    const branch = pr?.headRefName ?? currentBranch();
    const target = value("--base") ?? pr?.baseRefName ?? targetFor(branch, config);
    const ref = git(["rev-parse", "--verify", "--quiet", `origin/${target}`]) ? `origin/${target}` : target;
    const base = git(["merge-base", ref, "HEAD"]);
    if (base && (!pr || currentBranch() === pr.headRefName)) changedTests = changedTestFiles(config, base);
  }

  const { problems: bodyProblems, info } = checkBody(body, { owner: config.owner, mode: merge ? "merge" : "open", changedTests });
  problems.push(...bodyProblems);
  if (merge) {
    if (!pr) {
      console.error("pr-check: --merge needs --pr <n>.");
      process.exit(2);
    }
    problems.push(...mergeProblems({ pr, info, config, headCommit: value("--head-commit") }));
  }

  if (problems.length) {
    console.error(`pr-check: ${problems.length} problem(s) (docs/harness/pull-requests.md):`);
    for (const p of problems) console.error(`  - ${p}`);
    process.exit(1);
  }
  console.log(merge ? "pr-check: the merge is allowed." : "pr-check: the body passes.");
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith("pr-check.mjs")) main();
