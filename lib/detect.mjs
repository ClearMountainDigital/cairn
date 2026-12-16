/**
 * Detects a project's stack and proposes its gate steps and CI install step.
 * Every proposal is a starting point: the project edits harness.config.json afterwards.
 */
import { existsSync, readFileSync } from "node:fs";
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
  if (deps.vitest) {
    pr.push({ name: "unit tests (related to the changed files)", run: `${x} vitest related --run --passWithNoTests {files}`, files: "\\.(ts|tsx|js|jsx|mjs|cjs)$" });
  } else if (scripts.test && !/no test specified/.test(scripts.test)) {
    pr.push({ name: "unit tests", run: runScript("test") });
  }
  if (scripts.test && !/no test specified/.test(scripts.test)) release.push({ name: "unit tests", run: runScript("test") });
  if (scripts.build) {
    pr.push({ name: "build", run: runScript("build") });
    release.push({ name: "build", run: runScript("build") });
  }
  for (const name of ["test:e2e", "e2e", "test:integration"]) {
    if (scripts[name]) release.push({ name, run: runScript(name) });
  }
  const install = { npm: "npm ci", pnpm: "corepack enable && pnpm install --frozen-lockfile", yarn: "corepack enable && yarn install --frozen-lockfile", bun: "npm i -g bun && bun install" }[pm];
  return { stack: `node (${pm})`, gate: { pr, release, prePush, preCommit, onEdit }, ci: [`      - run: ${install}`] };
}

function python(root) {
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
  pr.push({ name: "tests", run: "python -m pytest -q" });
  const ci = [
    "      - uses: actions/setup-python@v5",
    "        with:",
    "          python-version: '3.12'",
    existsSync(join(root, "pyproject.toml"))
      ? "      - run: pip install -e '.[dev]' || pip install -e ."
      : "      - run: pip install -r requirements.txt",
  ];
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
export function detect(root) {
  if (existsSync(join(root, "package.json"))) return node(root);
  if (["pyproject.toml", "requirements.txt", "setup.py"].some((f) => existsSync(join(root, f)))) return python(root);
  if (existsSync(join(root, "go.mod"))) return go(root);
  if (existsSync(join(root, "Cargo.toml"))) return rust(root);
  const todo = { name: "add this project's checks", run: "echo 'Add the checks to harness.config.json, gate.pr' && exit 1" };
  return { stack: "unknown", gate: { pr: [todo], release: [todo], prePush: [], preCommit: [], onEdit: [] }, ci: ["      # Add the steps that install this project's tools here."] };
}
