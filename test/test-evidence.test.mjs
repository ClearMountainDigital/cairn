import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const path = "cart.test.mjs";
const addition = `TEST-CHANGE: NEW-COVERAGE
  cart.test.mjs
  Cover an empty cart.
  Case: empty cart
  Catches: Charging a delivery fee without an order.
  Proof: The empty cart cost zero.`;
const maintenance = `TEST-CHANGE: MAINTENANCE
  cart.test.mjs
  Check the charge in cents.
  Case: one item
  Catches: Dropping the delivery fee.
  Baseline: The original check passed even when the fee was missing.
  Proof: The exact total caught a missing fee and passed with the fee included.`;

function project(t, change = "both") {
  const dir = mkdtempSync(join(tmpdir(), "cairn-evidence-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const env = { ...process.env };
  for (const key of ["GITHUB_HEAD_REF", "BRANCH_NAME", "NODE_TEST_CONTEXT", "GIT_DIR", "GIT_INDEX_FILE", "GIT_WORK_TREE"]) delete env[key];
  const options = { cwd: dir, env, encoding: "utf8", stdio: "pipe" };
  const git = (...args) => execFileSync("git", args, options).trim();
  const write = (file, text) => writeFileSync(join(dir, file), text);
  git("init", "-q", "-b", "main");
  git("config", "user.name", "Test");
  git("config", "user.email", "test@example.invalid");
  execFileSync(process.execPath, [join(root, "setup.mjs"), "--yes", "--owner", "Alex", "--flow", "trunk"], options);
  write("cart.mjs", "export const total = n => n ? n * 100 + 25 : 0;\n");
  const start = 'import test from "node:test"; import assert from "node:assert/strict"; import { total } from "./cart.mjs";\n';
  const original = 'test("one item", () => assert.ok(total(1) > 0));\n';
  if (change !== "new file") write(path, start + original);
  const commit = () => {
    git("add", ".");
    git("commit", "-qm", "Cart tests");
    return git("rev-parse", "HEAD");
  };
  const base = commit();
  git("switch", "-qc", "test/cart-totals");
  // One item at 100 cents plus 25 cents delivery costs 125. An empty cart costs zero.
  const exact = 'test("one item", () => assert.equal(total(1), 125));\n';
  const empty = 'test("empty cart", () => assert.equal(total(0), 0));\n';
  const previous = change === "new file" ? "" : change === "NEW-COVERAGE" ? original : exact;
  write(path, start + previous + (change === "MAINTENANCE" ? "" : empty));
  const template = readFileSync(join(dir, ".github/PULL_REQUEST_TEMPLATE.md"), "utf8");
  function body(block, head) {
    return template.replace(/<!--(?! harness-pr:)[\s\S]*?-->/g, "")
      .replace("**Before:**", "**Before:** No check for empty carts.")
      .replace("**Now:**", "**Now:** The empty cart has a test.")
      .replace("## Motivation & Context", "## Motivation & Context\nAvoid extra charges.")
      .replace(/^-$/m, "- Check delivery.")
      .replace("Screen change:", "Screen change: no, tests only.")
      .replace("1.\n\n**Expected result:**", "1. Run the cart tests.\n\n**Expected result:** Both totals match.")
      .replace("## Needs Alex", "## Needs Alex\nNone")
      .replace("### Checked by machine", "### Checked by machine\n- Checked totals.")
      .replace("### Checked by the agent", "### Checked by the agent\n- Reviewed the fees.")
      .replace("- **Risk:**", "- **Risk:** Low, cart tests.")
      .replace("- **Issues:**", "- **Issues:** None (requested directly)")
      .replace(/^(- \*\*[^\n]+:\*\*)$/gm, "$1 Reviewed the cart tests.")
      .replace("**Gate:**", "**Gate:** passed on " + head)
      .replace("**Review:**", "**Review:** clean on " + head)
      .replace(/^\*\*(Cause|Change|Tests):\*\*$/gm, "$& Check the cart total.")
      .replace("</details>", block + "\n</details>");
  }
  function check(block, head) {
    if (head) {
      write("event.json", JSON.stringify({ pull_request: { body: body(block, head),
        base: { ref: "main", sha: base }, head: { ref: "test/cart-totals", sha: head } } }));
      return spawnSync(process.execPath, [join(root, "scripts/check-pr.mjs"), "--event", "event.json"], options);
    }
    write("draft.md", body(block, base));
    return spawnSync(process.execPath, ["scripts/harness/pr-check.mjs", "--body-file", "draft.md", "--base", "main"], options);
  }
  return { dir, check, commit, git };
}

function accepted(result, code) {
  // The installed command returns 0 on acceptance. A format error returns 1.
  assert.equal(result.status, 0, "Complete " + code + " evidence was refused\n" + result.stderr);
  assert.match(result.stdout, /the body passes|PR format passed/);
}
function refused(result, reason) {
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.match(result.stderr, reason);
}

for (const [code, block] of [["NEW-COVERAGE", addition], ["MAINTENANCE", maintenance]]) {
  test("1. Accept complete " + code + " evidence and refuse missing proof in drafts and GitHub events", t => {
    const { check, commit } = project(t, code);
    const head = commit();
    for (const revision of [undefined, head]) {
      accepted(check(block, revision), code);
      const unresolved = block + "\n\nTEST-CHANGE: REGRESSION\n  cart.test.mjs\n  The receipt still omits delivery.";
      if (revision) refused(check(unresolved, revision), /REGRESSION must be resolved/);
      refused(check(block + "\n\nTEST-CHANGE: BEHAVIOUR-CHANGED\n  cart.test.mjs\n  Include delivery.", revision), /issue number/);
      const fields = ["Case", "Catches", "Proof"];
      if (code === "MAINTENANCE") fields.push("Baseline");
      for (const field of fields) {
        const missing = block.replace(new RegExp("  " + field + ": .*"), "  " + field + ": TBD");
        refused(check(missing, revision), new RegExp("cart\\.test\\.mjs.*" + field));
      }
      refused(check(block.replace("  Proof:", "  Proof: repeated\n  Proof:"), revision), /Proof:/);
      refused(check(block.replace(/  Case: .*/, "  Case: None"), revision), /Case:/);
      refused(check(block.replace("  cart.test.mjs", "  missing.test.mjs"), revision), /cart\.test\.mjs/);
    }
  });
}

test("2. New coverage may name a new file, while maintenance requires an existing test", t => {
  const { git, check, commit } = project(t, "new file");
  accepted(check(addition), "new file");
  refused(check(maintenance), /cart\.test\.mjs.*NEW-COVERAGE/);
  git("add", path);
  accepted(check(addition), "staged file");
  refused(check(maintenance), /cart\.test\.mjs.*NEW-COVERAGE/);
  const head = commit();
  accepted(check(addition, head), "new file");
  refused(check(maintenance, head), /cart\.test\.mjs.*NEW-COVERAGE/);
});

test("3. Neither new code can justify a deleted file or replace a missing declaration", t => {
  const { dir, check, commit } = project(t);
  accepted(check(addition + "\n\n" + maintenance), "combined");
  refused(check(""), /cart\.test\.mjs/);
  refused(check(addition.replace("NEW-COVERAGE", "UNLISTED")), /not one of/);
  for (const placeholder of ["None given.", "TBD", "<reason>"]) {
    refused(check(maintenance.replace("Check the charge in cents.", placeholder)), /reason/);
  }
  refused(check(addition + "\n\n" + addition.replace(path, "unchanged.test.mjs")), /unchanged\.test\.mjs/);
  refused(check(addition + "\n  Replaces: one item -> cart.test.mjs::empty cart"), /Replaces:/);
  refused(check(addition.replace("  Cover an empty cart.", "")), /reason/);
  refused(check(maintenance.replace("  Check the charge in cents.\n", "")), /reason/);
  refused(check("  ~~~example\n" + addition + "\n  ~~~"), /cart\.test\.mjs/);
  unlinkSync(join(dir, path));
  const head = commit();
  for (const block of [addition, maintenance]) {
    refused(check(block), /cart\.test\.mjs.*(delet|remov)/i);
    refused(check(block, head), /cart\.test\.mjs.*(delet|remov)/i);
  }
});

test("4. Inline text cannot hide a regression and fenced examples cannot supply evidence", t => {
  const { check, commit } = project(t, "MAINTENANCE");
  const head = commit();
  const declared = maintenance.replace("MAINTENANCE", "COUNTER-STANDARD");
  const regression = "TEST-CHANGE: REGRESSION\n  cart.test.mjs\n  Delivery is missing.";
  const withNote = note => check(declared + "\n\n" + note + "\n" + regression, head);
  // 1. A same-line code span ends before the visible regression.
  refused(withNote("```title```"), /REGRESSION must be resolved/);
  // 2. Closing a real example restores validation on the very next line.
  for (const marker of ["```", "~~~"]) {
    const example = "  " + marker + "text\n" + regression + "\n  " + marker + marker[0];
    accepted(check(declared + "\n\n" + example, head), "fenced example");
    refused(withNote(example), /REGRESSION must be resolved/);
    refused(check(example.replace(regression, declared), head), /cart\.test\.mjs/);
    refused(withNote(marker + "text"), /fence/i);
  }
});

test("5. Treat HTML comments in code samples literally and still check the text after them", t => {
  const { check, commit } = project(t, "MAINTENANCE");
  const head = commit();
  const declared = "TEST-CHANGE: COUNTER-STANDARD\n  cart.test.mjs\n  The new rule requires exact cents.";
  const regression = "TEST-CHANGE: REGRESSION\n  cart.test.mjs\n  Delivery is missing.";
  // 1. A closing marker followed by a comment is part of the sample.
  for (const marker of ["```", "~~~"]) {
    for (const indent of ["  ", ""]) {
      const literal = indent + marker + "<!-- example -->";
      const sample = [marker + "md", literal, declared, literal, marker].join("\n");
      refused(check(sample, head), /cart\.test\.mjs.*TEST-CHANGE/);
      accepted(check(sample + "\n" + declared, head), "visible declaration");
    }
  }
  // 2. Neither a literal comment opener nor a fence inside a comment hides the next line.
  for (const note of ["`<!--`", "```md\n<!--\n```", "<!--\n```md\n-->"]) {
    accepted(check(declared + "\n" + note, head), "literal example");
    refused(check(declared + "\n" + note + "\n" + regression, head), /REGRESSION must be resolved/);
  }
  refused(check(declared + "\n<!--\n" + regression, head), /close.*comment/i);
});

test("6. Report ambiguous Markdown at the source line instead of accepting hidden evidence", t => {
  const { check, commit } = project(t, "MAINTENANCE");
  const head = commit();
  const declared = "TEST-CHANGE: COUNTER-STANDARD\n  cart.test.mjs\n  The rule requires exact cents.";
  // 1. Escaped backticks do not start a code span around a comment opener.
  const escaped = "Sample \\`<!--\\`\n" + declared + "\n-->";
  for (const revision of [undefined, head]) {
    refused(check(escaped, revision), /Line \d+.*backtick/i);
    // 2. Neither malformed markup nor fragments on either side of a sample count.
    for (const note of ["Text <!-- open\nend -->", "`unterminated", "<!-- unfinished", "~~~example",
      "<!-->\nTEST-CHANGE: REGRESSION\n-->", "<!-- note -->TEST-CHANGE: REGRESSION"]) {
      refused(check(declared + "\n" + note, revision), /Line \d+/);
    }
    refused(check(declared.replace("COUNTER", "COU`sample`NTER"), revision), /TEST-CHANGE|not one of/);
    refused(check(declared.replace("cart.", "cart<!-- example -->."), revision), /cart\.test\.mjs/);
    // 3. Clear examples, inline commands and ordinary comments still work.
    const notes = ["``a ` and <!--``", "Sample `<!--`", "Details <!-- note -->", "<!-- instruction\nend -->"];
    accepted(check(notes.join("\n") + "\n" + declared, revision), "unambiguous text");
  }
});

test("7. Require literal headers and paths even when a test file name contains a space", t => {
  const { dir, check, commit } = project(t, "MAINTENANCE");
  const spaced = "cart test.test.mjs";
  writeFileSync(join(dir, spaced), readFileSync(join(dir, path)));
  const head = commit();
  const complete = maintenance + "\n\n" + addition.replace(path, spaced);
  for (const revision of [undefined, head]) {
    // 1. The literal file name works in drafts and committed changes.
    accepted(check(complete, revision), "literal path");
    // 2. A sample cannot supply a required space in either line.
    for (const sample of ["<!-- note -->", "`example`"]) {
      refused(check(complete.replace(spaced, spaced.replace(" ", sample)), revision), /Line \d+.*path/i);
      refused(check(complete.replace(": NEW", ":" + sample + "NEW"), revision), /Line \d+.*header/i);
    }
  }
});
