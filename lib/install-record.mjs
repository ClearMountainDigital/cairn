// Legacy installations have no per-file baseline. Only adopt files that exactly match
// the original rendered templates, using known Cairn commits from the installer's clone.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";

const legacySources = {
  "1.7.0": "abb8cb3183364a1afaade9a22a8b1e81fceca799",
  "1.6.0": "b8a96b9cd3f7840e0889ce10a177cd12654876e7",
  "1.5.0": "6c6700f3876871b33f27084c6f7a9b47a47df37c",
  "1.4.2": "2bc0dfb0246792bc670bfd646240442d4ef18e2d",
  "1.4.1": "f400d32ff0c8b495a9f0e3a2e478b999229a9700",
  "1.4.0": "6d16b619bbf54cfa2a0245b880ed0e374a05533d",
  "1.3.0": "aa3b3498a97c8bf6c0aa1fcadf70e739639ae325",
  "1.2.0": "f6bc9adc4e030efbe3390990524b3e26f4a016ae",
  "1.1.0": "f86e8461e1bdcd36254ca3ed0984d4d35ba4321a",
  "1.0.0": "06faeaafc1383c8a22e3d48c2b35af69c1fea26f",
};

export const digest = (content) => createHash("sha256").update(content).digest("hex");

export function installRecord({ targetDir, templateDir, existing, render, choices }) {
  const previous = existing?.installation;
  const files = { ...previous?.files };
  const record = { ...choices, files };
  const legacy = !previous && existing?.harnessVersion;
  const source = Object.hasOwn(legacySources, legacy) && legacySources[legacy];
  const vars = {
    PROJECT: existing?.project,
    OWNER: existing?.owner,
    DEFAULT_BRANCH: existing?.defaultBranch,
    FLOW: existing?.flow,
    HARNESS_VERSION: `v${legacy}`,
  };
  const installer = join(templateDir, "..");
  const options = { cwd: installer, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] };
  function hasHistory() {
    if (!source || !existsSync(join(installer, ".git"))) return false;
    try {
      execFileSync("git", ["cat-file", "-e", `${source}^{commit}`], options);
      return true;
    } catch {
      return false;
    }
  }
  const history = hasHistory();
  const missingHistory = source && !history
    ? `Cairn ${legacy} is missing from this installer’s history. Run setup from a full Git clone of Cairn to verify the original files before upgrading.`
    : null;
  function stock(rel, content) {
    const matches = (template) => render(template, vars, existing.flow) === content;
    if (matches(readFileSync(join(templateDir, rel), "utf8"))) return true;
    if (!history) return false;
    try {
      return matches(execFileSync("git", ["show", `${source}:template/${rel}`], options));
    } catch {
      return false;
    }
  }
  function unchanged(rel, file = rel) {
    const path = join(targetDir, file);
    if (!lstatSync(path).isFile()) return false;
    const data = readFileSync(path);
    const fingerprint = digest(data);
    if (legacy && stock(rel, data.toString("utf8"))) {
      if (file === rel) files[rel] = fingerprint;
      return true;
    }
    return files[rel] === fingerprint;
  }
  return { record, unchanged, legacy, missingHistory };
}
