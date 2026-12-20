# Capture media for a pull request

Start the app preview with example data. Install Playwright and its Chromium browser if the
project lacks them. An existing `playwright` or `@playwright/test` installation works.

```bash
npm install -D playwright
npx playwright install chromium
```

Capture the after views from the project root:

```bash
node scripts/harness/capture.mjs --url http://127.0.0.1:8765
```

On npm projects where setup added package scripts, `npm run pr:capture -- --url <url>`
runs the same command.

Use `--before-url` with a separate preview of the previous commit. Use `--video` to record the
after views as silent WebM videos. Cairn captures both desktop (1440 × 900) and phone (390 × 844). Override
either size with `--desktop` or `--phone`. Run with `--help` for the complete option list.

## Record an interaction

Save a scenario as an ES module. Cairn opens the preview first, then runs the scenario once
per view. The `phase` value is `before` or `after`. Use it when a step applies to one version.

```js
export default async function openReport({ page, phase }) {
  if (phase === "after") {
    await page.getByRole("button", { name: "Open report" }).click();
    await page.getByRole("heading", { name: "Report details" }).waitFor();
  }
}
```

```bash
node scripts/harness/capture.mjs --url http://127.0.0.1:8765 \
  --before-url http://127.0.0.1:8766 --scenario ./open-report.mjs --video
```

For a simple page, use `--ready` with a CSS selector that becomes visible once the page
is ready to capture.

## Attach the proof

Each run writes PNG screenshots, any WebM videos, and a `proof.md` draft under
`docs/pr-proof/` in this repository. Use `--out docs/pr-proof/<change>` to name a new
directory. Cairn gives each default run its own directory and rejects an existing output
directory.

Review the artifacts, commit the files you want to keep, and use links pinned to that commit
in the PR's **Proof** section. Replace the relative links in `proof.md` with those links,
keep "desktop" and "phone" in the image descriptions and fill in the `**Walkthrough:**`
line with the steps and observed result. Put independent reproduction steps in How to Test.
