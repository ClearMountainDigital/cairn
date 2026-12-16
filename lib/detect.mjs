/**
 * Detects a project's stack and proposes its gate steps and CI install step.
 * Every proposal is a starting point: the project edits harness.config.json afterwards.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const read = (root, f) => {
  try {
    return readFileSync(join(root, f), "utf8");
  } catch {
    return "";
  }
};

function node(root) {
  const pkg = JSON.parse(read(root, "package.json") || "{}");
  const scripts = pkg.scripts ?? {};
  const deps = { ...pkg.dependencies, ...pkg.devDependencies };
  const pm = existsSync(join(root, "pnpm-lock.yaml")) ? "pnpm" : existsSync(join(root, "yarn.lock")) ? "yarn" : existsSync(join(root, "bun.lockb")) || existsSync(join(root, "bun.lock")) ? "bun" : "npm";
  const runScript = (name) => (pm === "npm" ? `npm run ${name}` : `${pm} run ${name}`);
  const x = pm === "npm" ? "npx --no-install" : pm === "pnpm" ? "pnpm exec" : pm === "yarn" ? "yarn" : "bunx";
  const pr = [];
  const release = [];
  const prePush = [];
  const preCommit = [];
  const onEdit = [];

  const typecheck = scripts.typecheck ? runScript("typecheck") : existsSync(join(root, "tsconfig.json")) ? `${x} tsc --noEmit` : null;
  if (typecheck) {
    pr.push({ name: "typecheck", run: typecheck });
    release.push({ name: "typecheck", run: typecheck });
    prePush.push({ name: "typecheck", run: typecheck });
  }
  const lint = scripts.lint ? runScript("lint") : deps.eslint ? `${x} eslint .` : null;
  if (lint) {
    pr.push({ name: "lint", run: lint });
    release.push({ name: "lint", run: lint });
  }
  if (deps.eslint) {
    const files = "\\.(ts|tsx|js|jsx|mjs|cjs)$";
    preCommit.push({ name: "eslint (staged)", run: `${x} eslint --no-warn-ignored {files}`, files });
    onEdit.push({ name: "eslint (edited file)", run: `${x} eslint --no-warn-ignored {files}`, files });
  }
  const test = scripts.test && !/no test specified/.test(scripts.test) ? "test" : null;
  if (scripts.check) {
    pr.unshift({ name: "project checks", run: runScript("check") });
    release.unshift({ name: "project checks", run: runScript("check") });
  }
  if (deps.vitest) {
    pr.push({ name: "unit tests (related to the changed files)", run: `${x} vitest related --run --passWithNoTests {files}`, files: "\\.(ts|tsx|js|jsx|mjs|cjs)$" });
  } else if (test) {
    pr.push({ name: "unit tests", run: runScript(test) });
  }
  if (test || deps.vitest) release.push({ name: "unit tests", run: test ? runScript(test) : `${x} vitest run` });
  if (scripts.build) {
    pr.push({ name: "build", run: runScript("build") });
    release.push({ name: "build", run: runScript("build") });
  }
  for (const name of ["test:e2e", "e2e", "test:integration"]) {
    if (scripts[name]) release.push({ name, run: runScript(name) });
  }
  if (scripts["test:browser"]) {
    pr.push({ name: "browser tests", run: runScript("test:browser") });
    release.push({ name: "browser tests", run: runScript("test:browser") });
  }
  const npmLocked = ["package-lock.json", "npm-shrinkwrap.json"].some((file) => existsSync(join(root, file)));
  const install = { npm: npmLocked ? "npm ci" : "npm install", pnpm: "corepack enable && pnpm install --frozen-lockfile", yarn: "corepack enable && yarn install --frozen-lockfile", bun: "npm i -g bun && bun install" }[pm];
  const ci = [`      - run: ${install}`];
  if ((deps.playwright || deps["@playwright/test"]) && ["test:browser", "test:e2e", "e2e"].some((name) => scripts[name])) {
    ci.push(`      - run: ${x} playwright install --with-deps chromium`);
  }
  return { stack: `node (${pm})`, gate: { pr, release, prePush, preCommit, onEdit }, ci };
}

function pythonSetup(version) {
  return [
    "      - uses: actions/setup-python@v7",
    "        with:",
    `          python-version: '${version}'`,
  ];
}

const containsFiles = (dir, pattern) => existsSync(dir) && statSync(dir).isDirectory() &&
  readdirSync(dir, { withFileTypes: true }).some((entry) => entry.isFile() && pattern.test(entry.name));

function python(root, version) {
  const text = read(root, "pyproject.toml") + read(root, "requirements.txt") + read(root, "requirements-dev.txt");
  const pr = [];
  const prePush = [];
  const preCommit = [];
  if (/\bruff\b/.test(text)) {
    pr.push({ name: "ruff", run: "ruff check ." });
    preCommit.push({ name: "ruff (staged)", run: "ruff check {files}", files: "\\.py$" });
    prePush.push({ name: "ruff", run: "ruff check ." });
  }
  if (/\bmypy\b/.test(text)) pr.push({ name: "mypy", run: "mypy ." });
  if (/\bpyright\b/.test(text)) pr.push({ name: "pyright", run: "pyright" });
  const packaged = existsSync(join(root, "setup.py")) || /^\[(project|tool\.poetry)\]/m.test(read(root, "pyproject.toml"));
  const pytest = /\bpytest\b/.test(text) || existsSync(join(root, "pytest.ini"));
  const testDir = ["tests", "test", "."].find((dir) => containsFiles(join(root, dir), /^test_.*\.py$/));
  if (pytest) pr.push({ name: "tests", run: "python3 -m pytest -q" });
  else if (testDir) pr.push({ name: "tests", run: `python3 -m unittest discover -s ${testDir}` });
  const ci = pythonSetup(version);
  if (existsSync(join(root, "requirements.txt"))) ci.push("      - run: python3 -m pip install -r requirements.txt");
  if (existsSync(join(root, "requirements-dev.txt"))) ci.push("      - run: python3 -m pip install -r requirements-dev.txt");
  if (packaged) ci.push("      - run: python3 -m pip install -e '.[dev]'");
  return { stack: "python", gate: { pr, release: [...pr], prePush, preCommit, onEdit: [] }, ci };
}

function go() {
  const pr = [
    { name: "go vet", run: "go vet ./..." },
    { name: "go test", run: "go test ./..." },
  ];
  return {
    stack: "go",
    gate: { pr, release: [...pr, { name: "go test -race", run: "go test -race ./..." }], prePush: [{ name: "go build", run: "go build ./..." }], preCommit: [{ name: "gofmt (staged)", run: "test -z \"$(gofmt -l {files})\"", files: "\\.go$" }], onEdit: [] },
    ci: ["      - uses: actions/setup-go@v5", "        with:", "          go-version-file: go.mod"],
  };
}

function rust() {
  const pr = [
    { name: "cargo fmt", run: "cargo fmt --check" },
    { name: "cargo clippy", run: "cargo clippy --all-targets -- -D warnings" },
    { name: "cargo test", run: "cargo test" },
  ];
  return { stack: "rust", gate: { pr, release: [...pr], prePush: [{ name: "cargo check", run: "cargo check" }], preCommit: [], onEdit: [] }, ci: [] };
}

/** Returns { stack, gate, ci } for the project at root. */
export function detect(root, { pythonVersion = "3.12" } = {}) {
  const pythonProject = ["pyproject.toml", "requirements.txt", "requirements-dev.txt", "setup.py"]
    .some((file) => existsSync(join(root, file))) ||
    [root, join(root, "tests"), join(root, "test")].some((dir) => containsFiles(dir, /\.py$/));
  if (existsSync(join(root, "package.json"))) {
    const result = node(root);
    if (pythonProject) {
      result.stack += " + python";
      const pythonConfig = python(root, pythonVersion);
      result.ci.unshift(...pythonConfig.ci);
      if (!result.gate.pr.length) result.gate = pythonConfig.gate;
    }
    return result;
  }
  if (pythonProject) return python(root, pythonVersion);
  if (existsSync(join(root, "go.mod"))) return go();
  if (existsSync(join(root, "Cargo.toml"))) return rust();
  return {
    stack: "unknown",
    gate: { pr: [], release: [], prePush: [], preCommit: [], onEdit: [] },
    ci: ["      # Add the steps that install this project's tools here."],
  };
}
