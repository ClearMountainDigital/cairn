import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";

// Isolate simulated runner output from the test suite's own summary.
function run(commands, requireTests = false, options) {
  const script = [
    'import { runCheck } from "./template/scripts/harness/run-check.mjs";',
    "const results = [];",
    "for (const command of " + JSON.stringify(commands) + ") {",
    "  results.push(await runCheck({ requireTests: " + requireTests + " }, command, " + JSON.stringify(options) + "));",
    "}",
    'console.log("\\nRESULTS " + JSON.stringify(results));',
  ].join("\n");
  const result = spawnSync(process.execPath, ["--input-type=module", "--eval", script], {
    env: { ...process.env, SAMPLE_VALUE: "gate fixture" }, input: "fixture\n", encoding: "utf8", maxBuffer: 4 * 1024 * 1024,
  });
  assert.equal(result.status, 0, result.stderr);
  const [stdout, data] = result.stdout.split("\nRESULTS ");
  const results = JSON.parse(data);
  for (const item of results) assert.equal(typeof item.reason, "string");
  return { stdout, stderr: result.stderr, results, statuses: results.map(item => item.status) };
}

test("commands retain the shell, environment, and separate stdout and stderr streams", () => {
  const result = run(['printf "%s" "$SAMPLE_VALUE" && printf "a warning" >&2']);
  assert.deepEqual(result.statuses, ["passed"]);
  assert.equal(result.stdout, "gate fixture");
  assert.equal(result.stderr, "a warning");
});

test("bounded checks use the supplied checkout and environment without consuming input", t => {
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), "cairn-check-")));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const result = run(['if read line; then exit 1; fi; pwd; printf "%s%s" "$SAMPLE_VALUE" "$CHECK_VALUE"; printf "CAIRN_TESTS=1" >&2'],
    true, { cwd, env: { CHECK_VALUE: "isolated" }, timeoutMs: 5000 });
  assert.deepEqual(result.statuses, ["passed"]);
  assert.equal(result.stdout, cwd + "\nisolated");
});

test("a timeout stops children even after a successful shell exit and test report", async t => {
  const cwd = mkdtempSync(join(tmpdir(), "cairn-timeout-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const marker = join(cwd, "late");
  const result = run(["printf 'CAIRN_TESTS=1\n'; (sleep 0.3; printf late > \"$MARKER\") & exit 0"],
    true, { env: { PATH: process.env.PATH, MARKER: marker }, timeoutMs: 100 });
  assert.deepEqual(result.statuses, ["unverified"]);
  assert.match(result.results[0].reason, /timed out.*100/i);
  await delay(350);
  assert.equal(existsSync(marker), false);
});

test("runner availability and test failures have distinct outcomes", () => {
  const { statuses } = run(["exit 75", "exit 126", "cairn-absent-runner-fixture", "exit 1",
    "printf 'CAIRN_TESTS=7\n'; exit 2", "printf 'No tests found\n'; exit 1", "bad\0command"]);
  assert.deepEqual(statuses, ["unverified", "unverified", "unverified", "failed", "failed", "failed", "unverified"]);
});

test("empty and wholly skipped suites never earn a pass, even with exit zero", () => {
  const commands = [
    "printf 'No tests found, exiting with code 0\n' >&2",
    "printf '# tests 0\n'",
    "printf '0 tests ran\n'",
    "printf 'ℹ tests 2\nℹ pass 0\nℹ skipped 2\n'",
    "printf '# tests 2\n# skipped 2\n'",
    "printf 'Tests: 2 skipped, 2 total\n'",
    "printf 'Tests:       0 total\n'",
    "printf '  Tests  2 skipped (2)\n'",
    "printf '  Tests  no tests\n'",
    "printf '0 passing (3ms)\n'",
    "printf 'Ran 2 tests in 0.001s\n\nOK (skipped=2)\n' >&2",
    "printf '======= no tests ran in 0.01s =======\n'",
    "printf '1 skipped, 2 deselected in 0.7s\n'",
    "printf '2 skipped\\r\\n'",
    "printf 'CAIRN_TESTS=0'",
  ];
  assert.deepEqual(run(commands).statuses, commands.map(() => "unverified"));
});

test("test checks require actual results, ordinary commands may rely on the exit code", () => {
  const incidental = [
    "true",
    "printf 'README: No tests found is an error.\n'",
    "printf 'Example: CAIRN_TESTS=1\n'",
    "printf 'Running 4 tests using 2 workers\n'",
    "printf '3 total\n'",
    "printf 'Tests: 4 total\n'",
    "printf '2 warnings\n'",
    "printf '0 skipped\n'",
    "printf '0 pending\n'",
    "printf 'const text = \"# tests 0\";\n'",
  ];
  assert.deepEqual(run(incidental).statuses, incidental.map(() => "passed"));
  assert.deepEqual(run(incidental, true).statuses, incidental.map(() => "unverified"));
  const verified = [
    "printf 'CAIRN_TESTS=12'",
    "printf '# tests 3\n# pass 2\n# skipped 1\n'",
    "printf 'ℹ tests 1\nℹ pass 1\n'",
    "printf '  Tests  2 passed | 1 skipped (3)\n'",
    "printf 'Tests:       1 skipped, 3 passed, 4 total\n' >&2",
    "printf 'Ran 1 test in 0.03s\n\nOK\n' >&2",
    "printf '======= 4 passed, 1 skipped in 0.11s =======\n'",
    "printf '1 passed, 2 warnings in 0.07s\n'",
    "printf '1 passed, 5 deselected in 0.07s\n'",
    "printf '1 passed (1.3m)\n'",
    "printf '1 passing (3ms)\n'",
    "printf '1 skipped\n  2 passed (9.1s)\n'",
    "printf '\\033[32m1 passed\\033[0m\\r\\n'",
  ];
  assert.deepEqual(run(verified, true).statuses, verified.map(() => "passed"));
});

test("an executed suite cannot mask a separate empty suite in the same command", () => {
  const commands = [
    "printf '# tests 0\n# pass 0\n# tests 2\n# pass 2\n'",
    "printf 'ℹ tests 2\nℹ pass 2\nℹ tests 1\nℹ pass 0\nℹ skipped 1\n'",
    "printf 'Ran 1 test in 0.01s\nOK (skipped=1)\nRan 2 tests in 0.02s\nOK\n'",
    "printf 'Tests  1 skipped (1)\nTests  1 passed (1)\n'",
    "printf '1 skipped in 0.01s\n1 passed in 0.02s\n'",
    "printf '0 passing (3ms)\n1 passing (3ms)\n'",
  ];
  assert.deepEqual(run(commands).statuses, commands.map(() => "unverified"));
});

test("Go and Rust can report empty packages alongside executed tests", () => {
  const emptyGo = "?   example/project   [no test files]\n";
  const emptyRust = "test result: ok. 0 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s\n";
  const reports = [
    emptyGo,
    "ok  example/tool  0.001s [no tests to run]\n" + emptyGo,
    emptyRust,
    emptyGo + "ok\texample/tool\t0.012s\n",
    "ok  example/tool  (cached)\n" + emptyGo,
    emptyRust.replace("0 passed", "2 passed") + emptyRust,
  ];
  const commands = reports.map(text => "printf '" + text + "'");
  assert.deepEqual(run(commands).statuses, ["unverified", "unverified", "unverified", "passed", "passed", "passed"]);
  // A plain Go package success can include only skips. Strict checks need a test result.
  assert.deepEqual(run(commands, true).statuses, ["unverified", "unverified", "unverified", "unverified", "unverified", "passed"]);
  const skipped = "--- SKIP: TestFoo (0.00s)\nPASS\nok\texample/tool\t0.001s\n";
  const passed = "--- PASS: TestBar (0.01s)\nPASS\nok\texample/other\t(cached)\n";
  for (const strict of [false, true]) {
    assert.deepEqual(run([skipped, skipped + passed, passed + skipped].map(text => "printf '%s' '" + text + "'"), strict).statuses,
      ["unverified", "passed", "passed"]);
  }
});

test("a large line is forwarded intact without turning its suffix into evidence", () => {
  const command = "node -e 'process.stdout.write(\"x\".repeat(1500000) + \"CAIRN_TESTS=2\\n\")'";
  const result = run([command, command + " && printf 'CAIRN_TESTS=1'"], true);
  assert.deepEqual(result.statuses, ["unverified", "passed"]);
  assert.equal(result.stdout, ("x".repeat(1500000) + "CAIRN_TESTS=2\n").repeat(2) + "CAIRN_TESTS=1");
});
