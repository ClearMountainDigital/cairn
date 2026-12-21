#!/usr/bin/env node
/** Optional GitHub Projects reconciliation. This command is never part of a gate or hook. */
import { createHash } from "node:crypto";
import { git, loadConfig } from "./lib.mjs";
import { issueLinks } from "./pr-body.mjs";
import { readBoard, setStatus } from "./tracker-github.mjs";

const defaults = {
  triage: "Triage", ready: "Ready", blocked: "Blocked", active: "Active", review: "Review",
  unreleased: "Unreleased", acceptance: "Acceptance", delivered: "Delivered", closed: "Closed",
};
const text = value => typeof value === "string" && value.trim().length > 0;
const distinct = values => values.every(text) && new Set(values.map(v => v.trim().toLowerCase())).size === values.length;
const number = n => Number.isSafeInteger(n) && n > 0;
const date = value => {
  const time = Date.parse(value);
  if (!Number.isFinite(time)) throw new Error("Missing or invalid GitHub timestamp.");
  return time;
};

function settings(config) {
  const { repository, projectId, statusField, nextActionField, labels, staleDays = 7 } = config;
  if (!text(repository) || !/^[\w.-]+\/[\w.-]+$/.test(repository) || !text(projectId) ||
      !distinct([statusField, nextActionField]) || !number(staleDays)) {
    throw new Error("Check tracker repository, projectId, statusField, nextActionField and staleDays.");
  }
  if (!distinct([labels?.ready, labels?.active, labels?.accepted])) {
    throw new Error("Set distinct tracker labels for ready, active and accepted.");
  }
  const options = { ...defaults, ...config.options };
  if (!distinct(Object.values(options)) || Object.keys(options).some(key => !Object.hasOwn(defaults, key))) {
    throw new Error("Check tracker options. Use a different option for each documented status.");
  }
  return { repository, projectId, statusField, nextActionField, labels, staleDays, options };
}

// Do not trust branch names, merge dates or issue closure as release evidence.
// GitHub identifies the published tag's commit. A shallow clone can only prove known ancestry.
function releaseFor(pr, releases) {
  const sha = pr.mergeCommit?.oid;
  const full = value => /^[a-f0-9]{40}$/.test(value);
  if (!full(sha)) return null;
  return releases.find(r => {
    const tip = r.tagCommit?.oid;
    return r.isDraft === false && r.isPrerelease === false && text(r.tagName) && full(tip) &&
      r.publishedAt && date(r.publishedAt) >= date(pr.mergedAt) &&
      (tip === sha || git(["--no-replace-objects", "merge-base", "--is-ancestor", sha, tip]) !== null);
  })?.tagName ?? null;
}

function indexPulls(board, warnings) {
  const byIssue = new Map(board.items.map(i => [i.content.number, []]));
  if (byIssue.size !== board.items.length) throw new Error("Duplicate issue on project pages. Preview again.");
  const seen = new Set();
  for (const pr of board.pulls) {
    if (!number(pr.number) || seen.has(pr.number) || !["MERGED", "CLOSED", "OPEN"].includes(pr.state) ||
        typeof pr.isDraft !== "boolean" || typeof pr.body !== "string") throw new Error("Invalid or repeated pull request.");
    seen.add(pr.number);
    if (pr.body.trimStart().split(/\r?\n/, 1)[0].trimEnd() !== "<!-- harness-pr: 2 -->") continue;
    const { issues, closing, problem } = issueLinks(pr.body);
    if (!issues || closing) {
      warnings.push(`Ignored PR #${pr.number}. ${problem ?? "Check the Issues line and closing references."}`);
      continue;
    }
    let release;
    for (const [relation, numbers] of [["Fixes", issues.fixes], ["Part of", issues.partOf]]) {
      for (const n of numbers) {
        if (!byIssue.has(n)) continue;
        if (pr.state === "MERGED" && release === undefined) {
          date(pr.mergedAt);
          release = releaseFor(pr, board.releases);
        }
        byIssue.get(n).push({ pr, relation, release });
      }
    }
  }
  return byIssue;
}

function reference(issue) {
  if (!text(issue?.repository?.nameWithOwner) || !number(issue.number)) throw new Error("Incomplete issue relationship.");
  return `${issue.repository.nameWithOwner}#${issue.number}`;
}

function describe(item, links, policy) {
  const issue = item.content;
  const { labels, options } = policy;
  if (!text(item.id) || !text(issue.id) || !number(issue.number) || !["OPEN", "CLOSED"].includes(issue.state) ||
      !Array.isArray(issue.timelineItems?.nodes) || issue.timelineItems.nodes.length > 1 ||
      issue.labels.nodes.some(label => !text(label.name))) throw new Error("Incomplete project issue.");
  const evidence = [];
  const has = label => issue.labels.nodes.some(l => l.name.toLowerCase() === label.toLowerCase());
  const approved = has(labels.ready);
  evidence.push(`Issue ${issue.state}. ${labels.ready} ${approved ? "present" : "absent"}.`);
  if (issue.parent) evidence.push("Parent " + reference(issue.parent));
  const blockedBy = [];
  for (const blocker of issue.blockedBy.nodes) {
    if (!["CLOSED", "OPEN"].includes(blocker.state)) throw new Error("Unknown blocker state.");
    const ref = reference(blocker);
    if (blocker.state === "OPEN") blockedBy.push(ref);
    evidence.push(`Blocker ${ref} ${blocker.state}`);
  }
  const reopens = issue.timelineItems.nodes;
  const reopened = reopens.length ? date(reopens[0]?.createdAt) : 0;
  if (reopened) evidence.push("Reopened " + reopens[0].createdAt);
  let updated = date(issue.updatedAt);
  const active = [], review = [], abandoned = [], unreleased = [];
  let completed = false, latestMerge = 0;
  for (const { pr, relation, release } of links) {
    const ref = `PR #${pr.number} (${relation}, ${pr.baseRefName})`;
    if (pr.state === "MERGED") {
      if (date(pr.mergedAt) <= reopened) {
        evidence.push(ref + " predates reopening");
        continue;
      }
      if (relation === "Fixes") completed = true;
      latestMerge = Math.max(latestMerge, date(pr.mergedAt));
      if (!release) unreleased.push(pr.number);
      evidence.push(`${ref} merged ${pr.mergeCommit?.oid ?? "(commit unknown)"}, ${release ?? "release pending"}`);
    } else if (pr.state === "CLOSED") {
      abandoned.push(pr.number);
      evidence.push(ref + " closed without merge");
    } else {
      (pr.isDraft ? active : review).push(pr.number);
      evidence.push(ref + (pr.isDraft ? " draft" : " awaiting review"));
    }
    updated = Math.max(updated, date(pr.updatedAt));
  }

  // Multiple PRs can be in different phases. A single progress option must not hide that evidence.
  const closed = issue.state === "CLOSED";
  const blocked = blockedBy.length > 0;
  const started = has(labels.active);
  if (started) evidence.push("Work label " + labels.active);
  // An old label left on a reopened issue cannot sign off a later revision.
  const accepted = has(labels.accepted) && issue.decisions?.nodes?.some(event =>
    event?.label?.name?.toLowerCase() === labels.accepted.toLowerCase() && date(event.createdAt) >= latestMerge);
  if (completed) evidence.push(`${labels.accepted} ${accepted ? "confirmed" : "not confirmed for this change"}`);
  let state;
  if (closed && (["NOT_PLANNED", "DUPLICATE"].includes(issue.stateReason) || !completed)) state = "closed";
  else if (blocked) state = "blocked";
  else if (review.length) state = "review";
  else if (active.length) state = "active";
  else if (completed) state = unreleased.length ? "unreleased" : accepted ? "delivered" : "acceptance";
  else if (started) state = "active";
  else state = approved ? "ready" : "triage";

  const flags = [];
  if (!["closed", "delivered"].includes(state)) {
    if (blocked) flags.push("blocked");
    if (Date.now() - updated >= policy.staleDays * 86_400_000) flags.push("stale");
    if (!item.nextAction?.text?.trim()) flags.push("missing next action");
  }
  return {
    number: issue.number, old: item.status?.name ?? null, proposed: options[state],
    eligible: state === "ready", blockedBy, active, review, abandoned, unreleased, evidence, flags,
  };
}

function reconcile(policy, mode, expected) {
  const board = readBoard(policy);
  const { field, items } = board;
  const options = new Map(field.options.map(o => [o.name, o.id]));
  if (options.size !== field.options.length || Object.values(policy.options).some(name => !options.has(name))) {
    throw new Error("Check progress field options against tracker.options before applying.");
  }
  const warnings = [];
  const links = indexPulls(board, warnings);
  const rows = items.map(item => describe(item, links.get(item.content.number), policy));
  const report = { mode, repository: policy.repository, field: field.name, warnings, writes: 0, items: rows };
  const changes = [];
  for (const [index, row] of rows.entries()) {
    if (row.old === row.proposed) continue;
    if (row.old && !Object.values(policy.options).includes(row.old)) {
      warnings.push(`Preserved unmapped value on #${row.number}.`);
      row.eligible = false;
      row.evidence.push("Manual board value preserved. Review the mapping.");
      continue;
    }
    changes.push({ item: items[index], optionId: options.get(row.proposed) });
  }
  if (mode === "weekly") return { ...report, items: rows.filter(row => row.flags.length) };
  // Bind the preview to the source snapshot, the configured ownership and the actual proposals.
  // Weekly age flags can change with the clock and never affect what we write.
  report.preview = createHash("sha256").update(JSON.stringify({ policy, board, changes })).digest("hex");
  report.changes = changes.length;
  if (mode === "apply") {
    if (expected !== report.preview) throw new Error("Stale tracker preview. Preview again before applying.");
    for (const { item, optionId } of changes) {
      try {
        setStatus(policy, field, item, optionId);
        report.writes++;
      } catch (error) {
        throw new Error(`${report.writes} update(s) confirmed. ${error.message}`);
      }
    }
  }
  return report;
}

function main([mode = "preview", expected, ...other]) {
  if (!["preview", "weekly", "apply"].includes(mode) || other.length ||
      (mode === "apply" ? !/^[a-f0-9]{64}$/.test(expected) : expected !== undefined)) {
    throw new Error("Usage: tracker.mjs [preview | weekly | apply <preview-id>]");
  }
  const { tracker } = loadConfig();
  if (tracker?.enabled !== true) {
    if (mode === "apply") throw new Error("Tracker is disabled.");
    return { enabled: false, writes: 0, message: "Tracker is off. See docs/harness/tracker.md to opt in." };
  }
  return reconcile(settings(tracker), mode, expected);
}

try {
  console.log(JSON.stringify(main(process.argv.slice(2)), null, 2));
} catch (error) {
  console.error("tracker: " + error.message);
  process.exitCode = 1;
}
