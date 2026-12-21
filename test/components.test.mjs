import assert from "node:assert/strict";
import { test } from "node:test";
import { discoverComponents } from "../template/scripts/harness/components.mjs";

const component = (path, web = [], migrations = []) => ({ path, web, migrations });

test("tools, fixtures, reports and isolated SQL do not imply a web app or migrations", () => {
  for (const paths of [
    [],
    ["package.json", "src/index.ts", "playwright.config.ts", "scripts/capture.mjs", "query.sql"],
    ["tests/ui/package.json", "test/fixtures/index.html", "src/__tests__/migrations/001.sql"],
    ["api/testdata/go.mod", "api/testdata/migrations/001.sql", "venv/site-packages/demo/setup.py"],
    ["playwright-report/index.html", "coverage/index.html", "reports/index.html", "docs/index.html"],
    ["vendor/lib/go.mod", "vendor/lib/migrations/001.sql", "node_modules/demo/package.json"],
    ["docs/tutorial/package.json", "fixtures/Cargo.toml", "dist/index.html", "build/index.html"],
    ["scripts/report.html", "notes.sql", "db/seed.sql", "prisma/schema.prisma", "migrations/README.md"],
    ["/outside/index.html", "../package.json", "./tests/package.json", "unrelated/../migrations/file.sql"],
  ]) assert.deepEqual(discoverComponents(paths), [component(".")], paths.join(", "));
});

test("common web entry points and migration layouts give repository paths as evidence", () => {
  const web = ["index.html", "public/index.html", "src/main.tsx", "src/index.jsx", "app/page.tsx",
    "src/pages/index.tsx", "src/app/account/page.tsx", "src/routes/+page.svelte", "src/App.vue",
    "templates/index.html", "frontend/src/main.jsx", "src/App.tsx"];
  const migrations = ["supabase/migrations/20270101_initial.sql", "prisma/migrations/001_users/migration.sql",
    "db/migrations/001_create.up.sql", "migrations/20260101_add_users.ts", "users/migrations/0001_initial.py",
    "alembic/versions/abc123_users.py", "db/migrate/20270101_add_users.rb", "db/migration/V1__users.sql",
    "drizzle/0001_users.sql"];
  const paths = Object.freeze([...web, ...migrations, web[0], migrations[0]]);
  assert.deepEqual(discoverComponents(paths), [component(".", web.sort(), migrations.sort())]);
});

test("mixed repositories assign each signal to the nearest component independent of input order", () => {
  const paths = [
    "apps/site/src/main.tsx", "apps/site/api/alembic/versions/abc_users.py", "apps/site/api/pyproject.toml",
    "apps/site/package.json", "apps/site-tools/go.mod", "apps/site-tools/migrations/001.sql",
    "worker/Cargo.toml", "package.json", "index.html", "services/requirements.txt", "scripts/setup.py",
  ];
  const expected = [
    component(".", ["index.html"]),
    component("apps/site", ["apps/site/src/main.tsx"]),
    component("apps/site-tools", [], ["apps/site-tools/migrations/001.sql"]),
    component("apps/site/api", [], ["apps/site/api/alembic/versions/abc_users.py"]),
    component("scripts"), component("services"), component("worker"),
  ];
  assert.deepEqual(discoverComponents(paths), expected);
  assert.deepEqual(discoverComponents(paths.reverse()), expected);
});

test("configured roots work without manifests and keep evidence even when a flag is off", () => {
  const overrides = { "custom app": { web: false, migrations: false }, cli: { web: true }, ".": {} };
  const paths = ["custom app/index.html", "custom app/migrations/001.sql", "cli/launch"];
  assert.deepEqual(discoverComponents(paths, overrides), [
    component("."), component("cli"), component("custom app", ["custom app/index.html"], ["custom app/migrations/001.sql"]),
  ]);
});

test("a package within the migrations directory still owns its migration evidence", () => {
  const sql = "db/migrations/001.sql";
  assert.deepEqual(discoverComponents([sql, "db/migrations/package.json"]), [
    component("."), component("db/migrations", [], [sql]),
  ]);
});
