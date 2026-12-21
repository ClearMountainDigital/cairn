/** Projects v2 transport. Only setStatus sends a mutation. */
import { execFileSync } from "node:child_process";
import { isDeepStrictEqual } from "node:util";

const projectFields = `
  id
  action: field(name: $nextActionField) {
    ... on ProjectV2Field { id name dataType }
  }
  field(name: $statusField) {
    ... on ProjectV2SingleSelectField { id name options { id name } }
  }`;
const itemFields = `
  id updatedAt isArchived
  status: fieldValueByName(name: $statusField) {
    ... on ProjectV2ItemFieldSingleSelectValue {
      optionId name field { ... on ProjectV2SingleSelectField { id } }
    }
  }
  nextAction: fieldValueByName(name: $nextActionField) {
    ... on ProjectV2ItemFieldTextValue { text }
  }
  content {
    __typename
    ... on Issue {
      id number state stateReason updatedAt repository { nameWithOwner }
      labels(first: 100) { nodes { name } pageInfo { hasNextPage } }
      parent { number repository { nameWithOwner } }
      issueDependenciesSummary { blockedBy totalBlockedBy }
      blockedBy(first: 100) { nodes { number state repository { nameWithOwner } } pageInfo { hasNextPage } }
      timelineItems(last: 1, itemTypes: [REOPENED_EVENT]) { nodes { ... on ReopenedEvent { createdAt } } }
      decisions: timelineItems(last: 100, itemTypes: [LABELED_EVENT]) {
        nodes { ... on LabeledEvent { createdAt label { name } } }
      }
    }
  }`;
const boardQuery = `query Board($projectId: ID!, $statusField: String!, $nextActionField: String!, $cursor: String) {
  node(id: $projectId) { ... on ProjectV2 {
    ${projectFields}
    items(first: 50, after: $cursor) { nodes { ${itemFields} } pageInfo { hasNextPage endCursor } }
  } }
}`;
const pullsQuery = `query Pulls($owner: String!, $repo: String!, $cursor: String) {
  repository(owner: $owner, name: $repo) {
    pullRequests(first: 100, after: $cursor, states: [OPEN, CLOSED, MERGED]) {
      nodes { number state body isDraft updatedAt mergedAt mergeCommit { oid } baseRefName }
      pageInfo { hasNextPage endCursor }
    }
  }
}`;
const releasesQuery = `query Releases($owner: String!, $repo: String!, $cursor: String) {
  repository(owner: $owner, name: $repo) {
    releases(first: 100, after: $cursor) {
      nodes { tagName isDraft isPrerelease publishedAt tagCommit { oid } }
      pageInfo { hasNextPage endCursor }
    }
  }
}`;
const itemQuery = `query Item($itemId: ID!, $statusField: String!, $nextActionField: String!) {
  node(id: $itemId) { ... on ProjectV2Item { project { ${projectFields} } ${itemFields} } }
}`;
const setStatusMutation = `mutation SetStatus($projectId: ID!, $itemId: ID!, $fieldId: ID!, $optionId: String!, $statusField: String!) {
  updateProjectV2ItemFieldValue(input: {
    projectId: $projectId, itemId: $itemId, fieldId: $fieldId, value: { singleSelectOptionId: $optionId }
  }) {
    projectV2Item {
      id
      status: fieldValueByName(name: $statusField) {
        ... on ProjectV2ItemFieldSingleSelectValue { optionId field { ... on ProjectV2SingleSelectField { id } } }
      }
    }
  }
}`;

function github(query, variables) {
  let result;
  try {
    result = JSON.parse(execFileSync("gh", ["api", "graphql", "--input", "-"], {
      input: JSON.stringify({ query, variables }), encoding: "utf8", stdio: "pipe",
      timeout: 60_000, maxBuffer: 16 * 1024 * 1024,
    }));
  } catch {
    throw new Error("GitHub request failed. Check gh access and preview again.");
  }
  if (!result?.data || result.errors?.length) throw new Error("Incomplete GitHub response. Check permissions and preview again.");
  return result.data;
}

function checkPage(page, nested = false) {
  if (!Array.isArray(page?.nodes) || page.nodes.includes(null) || typeof page.pageInfo?.hasNextPage !== "boolean" ||
      (nested && page.pageInfo.hasNextPage)) throw new Error("Missing or truncated GitHub data. Cannot reconcile this project.");
}

function collect(query, variables, select) {
  const nodes = [], seen = new Set();
  let cursor = null;
  for (;;) {
    const page = select(github(query, { ...variables, cursor }));
    checkPage(page);
    nodes.push(...page.nodes);
    if (!page.pageInfo.hasNextPage) return nodes;
    cursor = page.pageInfo.endCursor;
    if (!cursor || seen.has(cursor)) throw new Error("GitHub returned an invalid page cursor.");
    seen.add(cursor);
  }
}

function issueItem(raw, policy, field) {
  const { isArchived, content, ...fields } = raw;
  if (isArchived || ["DraftIssue", "PullRequest"].includes(content?.__typename)) return null;
  if (isArchived !== false || content?.__typename !== "Issue" || !content.repository?.nameWithOwner) {
    throw new Error("Cannot read a project item. Check repository access.");
  }
  const { __typename, ...issue } = content;
  if (issue.repository.nameWithOwner.toLowerCase() !== policy.repository.toLowerCase()) return null;
  checkPage(issue.labels, true);
  checkPage(issue.blockedBy, true);
  const summary = issue.issueDependenciesSummary;
  const blockers = issue.blockedBy.nodes;
  if (summary?.totalBlockedBy !== blockers.length || summary.blockedBy !== blockers.filter(b => b.state === "OPEN").length) {
    throw new Error(`Cannot verify all blockers for #${issue.number}. Check access to linked issues.`);
  }
  const reopens = issue.timelineItems?.nodes;
  if (!Array.isArray(reopens) || reopens.length > 1 || reopens.some(event => !event?.createdAt)) {
    throw new Error("Missing issue reopen history. Check repository access.");
  }
  const { status, nextAction } = fields;
  if (status !== null && (status?.field?.id !== field.id ||
      !field.options.some(o => o.id === status.optionId && o.name === status.name))) {
    throw new Error("Unknown project status. Check the field mapping and preview again.");
  }
  if (nextAction !== null && typeof nextAction?.text !== "string") throw new Error("Next action must be a text field.");
  return { ...fields, content: issue };
}

export function readBoard(policy) {
  const { projectId, statusField, nextActionField } = policy;
  const [owner, repo] = policy.repository.split("/");
  let field;
  const rows = collect(boardQuery, { projectId, statusField, nextActionField }, ({ node }) => {
    if (node?.action?.name !== nextActionField || node.action.dataType !== "TEXT") {
      throw new Error("Check the configured next action text field.");
    }
    if (node?.id !== projectId || !node.field?.id || node.field.name !== statusField ||
        !Array.isArray(node.field.options) || !node.field.options.length ||
        node.field.options.some(o => !o?.id || !o.name)) {
      throw new Error("Cannot read the configured project and single-select status field.");
    }
    if (field && !isDeepStrictEqual(field, node.field)) throw new Error("Project fields changed. Preview again.");
    field = node.field;
    return node.items;
  });
  const items = rows.map(row => issueItem(row, policy, field)).filter(Boolean);
  const pulls = collect(pullsQuery, { owner, repo }, data => data.repository?.pullRequests);
  const releases = collect(releasesQuery, { owner, repo }, data => data.repository?.releases);
  return { field, items, pulls, releases };
}

export function setStatus(policy, field, item, optionId) {
  const { projectId, statusField, nextActionField } = policy;
  const itemId = item.id;
  if (!field.options.some(option => option.id === optionId)) throw new Error("Unknown status option.");
  if (item.status?.optionId === optionId) return;
  // Projects has no conditional mutation. Check the item and field again immediately before writing.
  const { project, ...raw } = github(itemQuery, { itemId, statusField, nextActionField }).node ?? {};
  if (project?.id !== projectId || project.action?.name !== nextActionField || project.action.dataType !== "TEXT" ||
      !isDeepStrictEqual(project.field, field) ||
      !isDeepStrictEqual(issueItem(raw, policy, field), item)) {
    throw new Error(`Stale project item for #${item.content.number}. Preview again.`);
  }
  const reply = github(setStatusMutation, { projectId, itemId, fieldId: field.id, optionId, statusField });
  const saved = reply.updateProjectV2ItemFieldValue?.projectV2Item;
  if (saved?.id !== itemId || saved.status?.field?.id !== field.id || saved.status.optionId !== optionId) {
    throw new Error(`Could not confirm the update for #${item.content.number}. Preview again.`);
  }
}
