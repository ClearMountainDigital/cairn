import { spawn, spawnSync } from "node:child_process";
import { StringDecoder } from "node:string_decoder";
import { stripVTControlCharacters } from "node:util";

// Only count complete reporter lines. Keep stdout and stderr separate and drop
// oversized lines from analysis without truncating what the user sees.
function forward(source, destination, inspect) {
  const decoder = new StringDecoder();
  let pending = "";
  source.pipe(destination, { end: false });
  source.on("data", chunk => {
    const parts = decoder.write(chunk).split(/[\r\n]/);
    for (const [index, part] of parts.entries()) {
      if (pending !== null) pending = pending.length + part.length > 4096 ? null : pending + part;
      if (index === parts.length - 1) break;
      if (pending) inspect(pending);
      pending = "";
    }
  });
  source.once("end", () => {
    if (pending) inspect(pending + decoder.end());
  });
}

// True for an executed suite, false for an empty suite, null for other logs.
// A Go or Rust command may report many packages, including empty ones.
function resultCounts(line) {
  const go = /^--- (PASS|SKIP): \S+ \([\d.]+s\)$/.exec(line);
  if (go) return go[1] === "PASS";
  const rust = /^test result: ok\. (\d+) passed; \d+ failed;/.exec(line);
  if (rust) return Number(rust[1]) > 0;

  // Jest, Vitest, Mocha, Playwright and pytest.
  if (!/^(?:\d|Tests|=)/.test(line)) return null;
  const counts = line.replace(/^(?:=+ |Tests:?\s+)/, "")
    .replace(/ =+$/, "")
    .replace(/ (?:\(\d+\)|\([\d.]+(?:ms|s|m|h)\)|in [\d.]+s)$/, "")
    .split(/, | \| /);
  if (!counts.every(item => /^\d+ (?:passed|passing|skipped|todo|pending|total|deselected|warnings?)$/.test(item))) return null;
  if (counts.every(item => / (?:total|warnings?)$/.test(item) || /^0 (?:skipped|pending|todo|deselected)$/.test(item))) return null;
  return counts.some(item => /^[1-9]\d* pass(?:ed|ing)$/.test(item));
}

function testSummary() {
  let ran = false;
  let empty = false;
  let skipped = false;
  let goPackage = false;
  let emptyGoPackage = false;
  let total;
  let passed;
  let excluded = 0;

  // Finalize each multiline TAP, Node or unittest summary before reading another.
  function nextSuite(count) {
    if (total !== undefined) {
      if ((passed ?? total - excluded) > 0) ran = true;
      else empty = true;
    }
    total = count;
    passed = undefined;
    excluded = 0;
  }

  function inspect(raw) {
    const line = stripVTControlCharacters(raw).trim();
    let match;
    if ((match = /^CAIRN_TESTS=(\d+)$/.exec(line))) {
      if (Number(match[1]) > 0) ran = true;
      else empty = true;
    } else if (/^(?:Error: )?No (?:test files|tests) found(?:, exiting with code 0|\.)?$/i.test(line) ||
               /^(?:=+ )?(?:no|0) tests ran(?: in [\d.]+s)?(?: =+)?$/i.test(line) ||
               /^Tests:?\s+(?:0 total|no tests)$/.test(line)) {
      empty = true;
    } else if (/^\?\s+\S+\s+\[no test files\]$/.test(line) ||
               /^ok\s+\S+\s+(?:[\d.]+s|\(cached\))\s+\[no tests to run\]$/.test(line)) {
      emptyGoPackage = true;
    } else if (/^ok\s+\S+\s+(?:[\d.]+s|\(cached\))$/.test(line)) {
      // A non-verbose Go package can be successful even when every test skipped.
      goPackage = true;
    } else if ((match = /^(?:#|ℹ) (tests|pass|skipped|todo) (\d+)$/.exec(line))) {
      // Node TAP and spec reporters include skipped tests in the total.
      const count = Number(match[2]);
      if (match[1] === "tests") nextSuite(count);
      else if (match[1] === "pass") passed = count;
      else excluded += count;
    } else if ((match = /^Ran (\d+) tests? in [\d.]+s$/.exec(line))) {
      nextSuite(Number(match[1]));
    } else if ((match = /^OK \(skipped=(\d+)\)$/.exec(line))) {
      excluded = Number(match[1]);
    } else {
      const hasPass = resultCounts(line);
      if (hasPass === true) ran = true;
      if (hasPass === false) {
        if (/^Tests|^\d+ passing\b|^(?:=+ )?\d+ .* in [\d.]+s/.test(line)) empty = true;
        else skipped = true; // Package results and Playwright counts can span multiple lines.
      }
    }
  }

  function result(requireTests) {
    nextSuite();
    if (emptyGoPackage && !goPackage) skipped = true;
    if (empty || (skipped && !ran)) return { status: "unverified", reason: "No tests ran or all tests were skipped." };
    if (requireTests && !ran) {
      return { status: "unverified", reason: "No test count reported. Print CAIRN_TESTS=<n> with the number of tests run." };
    }
    return { status: "passed", reason: ran ? "Tests ran and the command succeeded." : "Command succeeded." };
  }
  return { inspect, result };
}

function stopCheck(child) {
  if (process.platform === "win32") {
    if (child.exitCode === null && child.signalCode === null) {
      spawnSync("taskkill", ["/pid", String(child.pid), "/t", "/f"], { stdio: "ignore", timeout: 5000 });
      child.kill();
    }
  } else {
    // A background process can hold the pipes open after the shell exits.
    try { process.kill(-child.pid, "SIGKILL"); } catch { child.kill("SIGKILL"); }
  }
  child.stdout.destroy();
  child.stderr.destroy();
}

/** Run one gate command, forwarding both streams while checking for evidence. */
export async function runCheck(step, command, { cwd, env = process.env, timeoutMs } = {}) {
  const summary = testSummary();
  const bounded = timeoutMs !== undefined;
  let timer;
  let timedOut = false;
  try {
    const child = spawn(command, {
      shell: true, cwd, env, stdio: [bounded ? "ignore" : "inherit", "pipe", "pipe"],
      detached: bounded && process.platform !== "win32",
    });
    forward(child.stdout, process.stdout, summary.inspect);
    forward(child.stderr, process.stderr, summary.inspect);
    const [code, signal] = await new Promise((resolve, reject) => {
      child.once("error", reject);
      child.once("close", (...args) => resolve(args));
      if (bounded) timer = setTimeout(() => {
        timedOut = true;
        stopCheck(child);
      }, timeoutMs);
    });
    if (timedOut) return { status: "unverified", reason: "Command timed out after " + timeoutMs + " ms." };
    if (signal) return { status: "failed", reason: "Command stopped by " + signal + "." };
    if ([75, 126, 127].includes(code)) return { status: "unverified", reason: "Runner unavailable (exit " + code + ")." };
    if (code !== 0) return { status: "failed", reason: "Command exited with code " + code + "." };
    return summary.result(step.requireTests);
  } catch (error) {
    return { status: "unverified", reason: "Could not run command: " + error.message };
  } finally {
    clearTimeout(timer);
  }
}
