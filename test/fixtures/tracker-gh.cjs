#!/usr/bin/env node
// A disposable Projects board. Refuse any operation outside the tracker contract.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = process.env.TEST_BOARD;
const board = JSON.parse(fs.readFileSync(path));
const { query, variables: v } = JSON.parse(fs.readFileSync(0));
const operation = query.match(/\b(?:query|mutation)\s+(\w+)/)[1];
fs.appendFileSync(path + ".calls", operation + "\n");
const page = nodes => ({ nodes, pageInfo: { hasNextPage: false, endCursor: null } });
const project = { id: "PVT_demo", field: board.field, action: { id: "next", name: "Next step", dataType: "TEXT" } };
const item = board.items.find(i => i.id === v.itemId);
let data;
if (operation === "Board") {
  assert.equal(v.projectId, project.id);
  assert.equal(v.statusField, "Engineering progress");
  assert.equal(v.nextActionField, "Next step");
  const items = page(board.items);
  if (board.paginate) {
    items.nodes = v.cursor ? board.items.slice(1) : board.items.slice(0, 1);
    if (!v.cursor) items.pageInfo = { hasNextPage: true, endCursor: "more" };
  }
  data = { node: { ...project, items } };
} else if (operation === "Pulls" || operation === "Releases") {
  assert.equal(v.owner + "/" + v.repo, "team/app");
  data = { repository: { pullRequests: page(board.pulls), releases: page(board.releases) } };
} else if (operation === "Item") {
  data = { node: { ...item, project } };
  if (board.race === item.id) data.node.updatedAt = "2026-02-11T09:00:00Z";
} else if (operation === "SetStatus") {
  assert.equal(v.projectId, project.id);
  assert.equal(v.fieldId, project.field.id);
  assert.match(query, /updateProjectV2ItemFieldValue/);
  assert.doesNotMatch(query, /updateIssue|closeIssue|addLabels|deleteProject/);
  const option = project.field.options.find(o => o.id === v.optionId);
  assert.ok(option);
  item.status = { name: option.name, optionId: option.id, field: { id: v.fieldId } };
  board.writes.push({ item: item.id, field: v.fieldId, value: option.name });
  fs.writeFileSync(path, JSON.stringify(board));
  data = { updateProjectV2ItemFieldValue: { projectV2Item: { id: item.id, status: item.status } } };
} else throw new Error(operation);
process.stdout.write(JSON.stringify(board.error ? { data, errors: [{ message: "No access" }] } : { data }));
