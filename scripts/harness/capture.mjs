#!/usr/bin/env node
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { setTimeout as hold } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { repoRoot } from "./lib.mjs";

const help = `Capture screenshots and browser walkthroughs for a pull request.

Usage: node scripts/harness/capture.mjs --url <http-url> [options]

  --before-url <http-url>   Capture the same views of the previous build.
  --video                   Record the after views as WebM videos.
  --scenario <file.mjs>     Run its default export with { page, phase, viewport }.
  --ready <selector>        Wait for this selector to be visible before capture.
  --desktop <width>x<height>  Desktop viewport (default 1440x900).
  --phone <width>x<height>     Phone viewport (default 390x844).
  --out <directory>         New output directory (default docs/pr-proof/capture-*).
  --help                    Show this message.
`;

const options = {
  url: { type: "string" },
  "before-url": { type: "string" },
  video: { type: "boolean" },
  scenario: { type: "string" },
  ready: { type: "string" },
  desktop: { type: "string", default: "1440x900" },
  phone: { type: "string", default: "390x844" },
  out: { type: "string" },
  help: { type: "boolean", short: "h" },
};

function webUrl(value, flag) {
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error(`${flag} needs an absolute HTTP or HTTPS URL.`);
  }
  if (!["http:", "https:"].includes(parsed.protocol) || parsed.username || parsed.password) {
    throw new Error(`${flag} needs an HTTP or HTTPS URL without embedded credentials.`);
  }
  return parsed.href;
}

function dimensions(value, name) {
  const match = /^(\d{1,4})x(\d{1,4})$/.exec(value);
  const width = Number(match?.[1]);
  const height = Number(match?.[2]);
  if (!(width >= 2 && height >= 2 && width <= 4096 && height <= 4096)) {
    throw new Error(`--${name} needs dimensions such as 390x844 (2–4096 pixels per side).`);
  }
  return { width, height };
}

function chromium() {
  const require = createRequire(import.meta.url);
  for (const pkg of ["playwright", "@playwright/test"]) {
    let entry;
    try {
      entry = require.resolve(pkg);
    } catch (error) {
      if (error.code !== "MODULE_NOT_FOUND") throw error;
      continue;
    }
    return require(entry).chromium;
  }
  throw new Error("Install Playwright in this project (npm install -D playwright), then run npx playwright install chromium.");
}

async function outputDirectory(path) {
  if (path !== undefined) {
    const output = resolve(path);
    await mkdir(dirname(output), { recursive: true });
    try {
      await mkdir(output, { mode: 0o700 });
    } catch (error) {
      if (error.code === "EEXIST") throw new Error(`Output directory already exists: ${output}`);
      throw error;
    }
    return output;
  }
  const root = repoRoot(fileURLToPath(new URL("../..", import.meta.url)));
  const evidence = join(root, "docs", "pr-proof");
  await mkdir(evidence, { recursive: true });
  return mkdtemp(join(evidence, "capture-"));
}

async function capture(browser, output, view, phase, url, { video, scenario, ready }) {
  const name = `${phase}-${view.name}`;
  const record = video && phase === "after";
  const recordings = record ? await mkdtemp(join(output, ".recording-")) : undefined;
  const { width, height } = view.viewport;
  try {
    const context = await browser.newContext({
      viewport: { width, height },
      deviceScaleFactor: 1,
      isMobile: view.name === "phone",
      hasTouch: view.name === "phone",
      reducedMotion: "reduce",
      serviceWorkers: "block",
      ...(record ? {
        recordVideo: { dir: recordings, size: { width: width + width % 2, height: height + height % 2 } },
      } : {}),
    });
    let recording;
    try {
      const page = await context.newPage();
      recording = page.video();
      const response = await page.goto(url, { waitUntil: "load" });
      if (!response || response.status() >= 400) {
        throw new Error(`${name} preview returned ${response ? `HTTP ${response.status()}` : "no response"}.`);
      }
      if (ready) await page.locator(ready).waitFor({ state: "visible" });
      if (scenario) await scenario({ page, phase, viewport: view.name });
      await page.screenshot({ path: join(output, `${name}.png`), animations: "disabled", scale: "css" });
      if (record) await hold(750); // Keep the final view on screen long enough to read.
    } finally {
      await context.close();
    }
    if (recording) await recording.saveAs(join(output, `${name}.webm`));
  } finally {
    if (recordings) await rm(recordings, { recursive: true, force: true });
  }
}

function proof(views, before, video) {
  const lines = ["Screen change: yes", "", "**Walkthrough:** <!-- Add the end-goal test steps and what the user sees. -->", ""];
  for (const { name } of views) {
    if (before) lines.push(`![Before at ${name} width](./before-${name}.png)`, "");
    lines.push(`![After at ${name} width](./after-${name}.png)`, "");
    if (video) lines.push(`[Watch the ${name} walkthrough](./after-${name}.webm)`, "");
  }
  return lines.join("\n");
}

async function main() {
  const { values } = parseArgs({ options });
  if (values.help) {
    process.stdout.write(help);
    return;
  }
  if (!values.url) throw new Error("Pass --url to capture a preview. Run with --help for options.");
  const after = webUrl(values.url, "--url");
  const before = values["before-url"] === undefined ? null : webUrl(values["before-url"], "--before-url");
  const views = ["desktop", "phone"].map((name) => ({ name, viewport: dimensions(values[name], name) }));
  const scenario = values.scenario ? (await import(pathToFileURL(resolve(values.scenario)).href)).default : null;
  if (values.scenario && typeof scenario !== "function") throw new Error("The scenario needs a default function export.");

  const engine = chromium();
  const output = await outputDirectory(values.out);
  try {
    const browser = await engine.launch();
    try {
      for (const [phase, url] of [["before", before], ["after", after]]) {
        if (!url) continue;
        for (const view of views) {
          await capture(browser, output, view, phase, url, { video: values.video, scenario, ready: values.ready });
        }
      }
    } finally {
      await browser.close();
    }
    await writeFile(join(output, "proof.md"), proof(views, before, values.video));
  } catch (error) {
    await rm(output, { recursive: true, force: true });
    throw error;
  }
  process.stdout.write(`Saved PR evidence in ${output}\n`);
}

main().catch((error) => {
  console.error(`capture: ${error.message}`);
  process.exitCode = 1;
});
