import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const root = fileURLToPath(new URL("../../", import.meta.url));
const exec = promisify(execFile);
const require = createRequire(import.meta.url);

async function project(t) {
  const cwd = mkdtempSync(join(tmpdir(), "cairn-browser-proof-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  writeFileSync(join(cwd, "package.json"), JSON.stringify({ private: true }));
  execFileSync(process.execPath, [join(root, "setup.mjs"), "--yes", "--no-git-hooks"], { cwd });
  const installed = JSON.parse(readFileSync(join(cwd, "package.json"), "utf8"));
  assert.equal(installed.scripts["pr:capture"], "node scripts/harness/capture.mjs");
  const capture = (...args) => exec(process.execPath, ["scripts/harness/capture.mjs", ...args], {
    cwd, timeout: 60_000,
    env: { ...process.env, NODE_PATH: dirname(dirname(require.resolve("playwright/package.json"))) },
  });
  return { cwd, capture };
}

async function preview(t, readVideo = () => null) {
  const server = createServer((req, res) => {
    if (req.url.split("?")[0] === "/video") {
      const video = readVideo();
      res.writeHead(video ? 200 : 404, { "Content-Type": "video/webm" });
      res.end(video);
    } else if (req.url === "/missing") {
      res.writeHead(404).end("not found");
    } else {
      res.writeHead(200, { "Content-Type": "text/html" });
      res.end(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">
        <main><h1>Report ready</h1><button>Open report</button></main>
        <script>document.querySelector('button').onclick = () => {
          document.querySelector('h1').textContent = 'Report opened';
          document.body.style.background = '#228b22';
        }</script>`);
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}`;
}

test("records before and after screenshots and playable walkthroughs in the project repository", async (t) => {
  const { cwd, capture } = await project(t);
  let video;
  const url = await preview(t, () => video);
  writeFileSync(join(cwd, "scene.mjs"), `export default async ({ page, phase }) => {
    if (phase === "after") {
      await page.getByRole("button", { name: "Open report" }).click();
      await page.getByRole("heading", { name: "Report opened" }).waitFor();
    }
  };`);
  await capture("--url", url, "--before-url", url, "--scenario", "scene.mjs", "--video");
  const store = join(cwd, "docs", "pr-proof");
  const [entry] = readdirSync(store);
  const output = join(store, entry);
  assert.deepEqual(readdirSync(output).sort(), [
    "after-desktop.png", "after-desktop.webm", "after-phone.png", "after-phone.webm",
    "before-desktop.png", "before-phone.png", "proof.md",
  ]);
  for (const [name, width, height] of [["desktop", 1440, 900], ["phone", 390, 844]]) {
    const before = readFileSync(join(output, `before-${name}.png`));
    const after = readFileSync(join(output, `after-${name}.png`));
    assert.deepEqual([after.readUInt32BE(16), after.readUInt32BE(20)], [width, height]);
    assert.notDeepEqual(before, after);
    assert.match(readFileSync(join(output, "proof.md"), "utf8"), new RegExp(`after-${name}\\.webm`));
  }
  const browser = await require("playwright").chromium.launch();
  try {
    const page = await browser.newPage();
    await page.goto(url);
    for (const name of ["desktop", "phone"]) {
      video = readFileSync(join(output, `after-${name}.webm`));
      const dimensions = await page.evaluate(async (device) => {
        const player = document.createElement("video");
        player.muted = true;
        player.src = `/video?device=${device}`;
        await player.play();
        return [player.videoWidth, player.videoHeight];
      }, name);
      assert.ok(dimensions.every((value) => value > 0));
    }
  } finally {
    await browser.close();
  }
});

test("a failed preview leaves the requested proof directory available for a retry", async (t) => {
  const { cwd, capture } = await project(t);
  const url = await preview(t);
  const path = join(cwd, "docs/pr-proof/retry");
  await assert.rejects(capture("--url", `${url}/missing`, "--out", "docs/pr-proof/retry"), /HTTP 404/);
  assert.ok(!existsSync(path));
  await capture("--url", url, "--out", "docs/pr-proof/retry");
  const expected = readFileSync(join(path, "after-desktop.png"));
  await assert.rejects(capture("--url", url, "--out", "docs/pr-proof/retry"), /already exists/);
  assert.deepEqual(readFileSync(join(path, "after-desktop.png")), expected);
});
