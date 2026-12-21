import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join, relative, sep } from "node:path";

export const distributionPaths = ["package.json", "setup.mjs", "lib/", "template/"];

export function walkFiles(dir, base = dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    // Both installer ownership rules and distribution fingerprints use repository paths.
    return entry.isDirectory() ? walkFiles(path, base) : [relative(base, path).split(sep).join("/")];
  });
}

export function distributionIdentity(root) {
  const { version } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  const files = distributionPaths.flatMap((path) => path.endsWith("/")
    ? walkFiles(join(root, path), root)
    : [path]);
  const hash = createHash("sha256");
  for (const path of files.sort()) {
    const bytes = readFileSync(join(root, path));
    hash.update(JSON.stringify([path, bytes.length]) + "\n");
    hash.update(bytes);
  }
  return { version, revision: `sha256:${hash.digest("hex")}` };
}

function parts(version) {
  if (typeof version !== "string" || !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version)) {
    throw new Error(`Expected a stable Cairn version in package.json, found ${version}.`);
  }
  return version.split(".").map(BigInt);
}

export function assertVersionBump(previous, current) {
  const oldParts = parts(previous);
  const newParts = parts(current);
  const firstChange = newParts.findIndex((part, index) => part !== oldParts[index]);
  if (firstChange < 0 || newParts[firstChange] < oldParts[firstChange]) {
    throw new Error(`Cairn distribution files changed. Increase the version in package.json above ${previous}.`);
  }
}
