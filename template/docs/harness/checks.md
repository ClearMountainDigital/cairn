# Choose checks for a change

From the project root, preview which checks would run and why.

```bash
node scripts/harness/gate.mjs pr --preview
node scripts/harness/gate.mjs release --preview
```

A preview never fetches, merges, runs checks or changes a saved pass. The PR preview
uses the local copy of the target. If your branch is behind, it stops even with
`--catch-up`. Refresh the target and bring your branch up to date before trying again.

## Review what Cairn found

In a Git project, setup lists evidence of a web interface or database migrations.
Review the paths before choosing checks. For example, `src/main.tsx` suggests a web
app. A project might use Playwright only for screenshots. Discovery installs no
runner and adds no checks of its own.

A component groups files for checks. Each file belongs to the nearest folder named
in `checkSelection.components` or a check's `component` field, or containing a Node,
Python, Go or Rust package manifest. Other files belong to the repository root (`.`).

Keep existing checks. To record decisions, add an optional top-level setting to
`harness.config.json`. For example, this project has a web app and an API that
delegates migrations to another project.

```json
{
  "checkSelection": {
    "components": {
      "apps/web": { "web": true },
      "apps/api": { "migrations": false }
    },
    "shared": ["^packages/common/"]
  }
}
```

Add a step like this to `gate.pr` or `gate.release`. Use the project's real command.
All commands still start in the repository root.

```json
{
  "name": "Checkout journey",
  "run": "npm --prefix apps/web run test:browser",
  "component": "apps/web",
  "capability": "web",
  "requireTests": true
}
```

- `component` selects the files that can trigger the step. Omitting it or using `.`
  covers the whole repository.
- `capability` can be `web` or `migrations`. A matching `false` skips only steps tagged
  for that component and capability. `true` confirms the choice. With no decision,
  a missing signal never skips a configured check.
- Root dependency files, `harness.config.json` and paths matching `shared` expand
  coverage to every component. Cairn also reports unknown impact and considers
  every component for paths outside configured components, except recognized docs.
  Patterns are regular expressions on repository paths.
- PR `when` patterns still match the actual changes. A move counts at both the old
  and new paths. Shared or unknown changes expand a scoped `{files}` list to include
  tracked files in that component. The `files` pattern still filters the list.
  Release checks ignore `when` and use tracked files. Pre-commit uses staged files only.

When a PR adds the first web entry point or migration, Cairn asks the maintainer to
review the evidence. Confirm the capability, disable it or leave it undecided.
The notice alone never blocks a pass. Review the command coverage with the project
owner when the last signal disappears or a component moves.

## Verify that tests ran

Use `requireTests: true` for a test step. Cairn needs a successful command and a
recognized report showing tests ran. A custom runner can print `CAIRN_TESTS=<n>` on
its own line with the actual number run. Leave this option out for builds and linters.
For Go, use `go test -v ./...` with this option. A package can print `ok` even when
every test was skipped. Verbose output shows which tests passed.

A recognized empty or entirely skipped suite is **unverified**, even on exit 0.
Exit codes 75, 126 and 127 also mean unverified. Check the runner and its output,
then rerun the [gate](releases.md#two-gates). An unverified step blocks a pass.

## Post-merge checks

Choose a quick check that exercises the combined code. For example, a Node project
can add `postMerge` to its existing `gate` object in `harness.config.json`.

```json
{
  "postMerge": [
    { "name": "Start the app", "run": "node --test test/start.test.mjs", "requireTests": true }
  ]
}
```

The [handoff](releases.md#after-a-merge) reads the target's settings from just before
the merge (its first parent). Without `gate.postMerge`, Cairn uses the target's
steps named `typecheck` from the first phase that has them, in order of `pr`,
`release` and `prePush`. If there are none, including on an initial installation,
it runs `git diff --check` from that parent to the current target. This fallback
checks whitespace only. Add a project check to catch build or behaviour changes.

Each step needs `name` and `run`. Optional `component` and `capability` use the same
full-project selection as the release gate. A component named only in `postMerge`
affects only that phase. Use `requireTests` for tests. PR and release gates reject
an empty list or a missing name or command. At least one check must run during
handoff. If all checks are skipped, the result stays unverified.

Cairn runs each command locally with a 60-second limit in a temporary checkout of the
exact target commit. It reuses no PR or CI results. Choose commands that can run
without installed project dependencies, local environment files, secrets or the
original checkout's Git settings. Keep tracked files unchanged. A command can
write temporary build output. Exit 75 if a prerequisite is unavailable.
