import { posix } from "node:path";

// Git lists repository-relative paths with forward slashes on every platform.
const MANIFESTS = new Set([
  "package.json", "pyproject.toml", "requirements.txt", "requirements-dev.txt", "setup.py", "go.mod", "Cargo.toml",
]);
const IGNORED = new Set([
  "", ".", "..",
  "node_modules", "vendor", ".venv", "venv", "dist", "build", "target", "coverage", "docs", "report", "reports",
  "test", "tests", "__tests__", "testdata", "fixtures", "fixture", "__fixtures__", "e2e", "playwright-report", "test-results",
]);

const WEB = [
  /^(?:src\/|public\/|templates\/)?index\.html$/,
  /^(?:src\/)?(?:main|index)\.[jt]sx$/,
  /^(?:src\/)?(?:app\/(?:[^/]+\/)*page|pages\/index)\.[jt]sx?$/,
  /^src\/(?:App\.(?:[jt]sx|vue|svelte)|routes\/\+page\.svelte)$/,
];

const MIGRATIONS = [
  /(^|\/)migrations\/(?:[^/]+\.sql|[^/]+\/migration\.sql|\d[^/]*\.(?:[cm]?[jt]s|py|php))$/,
  /(^|\/)(?:alembic|migrations)\/versions\/[a-zA-Z0-9][^/]*\.py$/,
  /(^|\/)db\/(?:migrate\/\d[^/]*\.rb|migration\/[^/]+\.sql)$/,
  /(^|\/)drizzle\/\d[^/]*\.sql$/,
];

export function componentOf(file, roots) {
  let dir = posix.dirname(file);
  while (dir !== "." && !roots.has(dir)) dir = posix.dirname(dir);
  return dir;
}

/** Report evidence separately from project decisions. A configured path also defines a component. */
export function discoverComponents(paths, overrides = {}) {
  const files = [...new Set(paths)].filter(file => !file.split("/").some(part => IGNORED.has(part.toLowerCase())));
  const roots = new Set(Object.keys(overrides));
  for (const file of files) {
    if (MANIFESTS.has(posix.basename(file))) roots.add(posix.dirname(file));
  }
  roots.delete(".");
  const ordered = [...roots].sort();
  ordered.unshift(".");
  const components = new Map(ordered.map(path => [path, { path, web: [], migrations: [] }]));
  for (const file of files) {
    const dir = componentOf(file, components);
    const component = components.get(dir);
    const local = dir === "." ? file : file.slice(dir.length + 1);
    const entry = local.replace(/^(?:web|frontend|client|ui|site)\//, "");
    if (WEB.some(pattern => pattern.test(entry))) component.web.push(file);
    if (MIGRATIONS.some(pattern => pattern.test(file))) component.migrations.push(file);
  }
  for (const { web, migrations } of components.values()) {
    web.sort();
    migrations.sort();
  }
  return [...components.values()];
}
