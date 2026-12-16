import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join, relative, sep } from "node:path";

export const distributionPaths = ["package.json", "setup.mjs", "lib/", "template/"];

export function walkFiles(dir, base = dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    return entry.isDirectory() ? walkFiles(path, base) : [relative(base, path)];
  });
}

export function distributionIdentity(root) {
  const { version } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  const files = distributionPaths.flatMap((path) => path.endsWith("/")
    ? walkFiles(join(root, path), root)
    : [path]);
  const hash = createHash("sha256");
  for (const path of files.map((file) => file.split(sep).join("/")).sort()) {
    const bytes = readFileSync(join(root, path));
    hash.update(JSON.stringify([path, bytes.length]) + "\n");
    hash.update(bytes);
  }
  return { version, revision: `sha256:${hash.digest("hex")}` };
}
