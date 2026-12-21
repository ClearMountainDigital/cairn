import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { gitCommonDir } from "./lib.mjs";

// All linked worktrees share the pause. Branches can contain slashes or differ only in case.
function reportPath(target) {
  const key = createHash("sha256").update(target).digest("hex");
  return join(gitCommonDir(), "harness", "post-merge", key + ".json");
}

function readReport(file, target) {
  try {
    const record = JSON.parse(readFileSync(file, "utf8"));
    const sha = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
    if (record.target === target && sha.test(record.merge) && (record.status !== "passed" ||
        (sha.test(record.tip) && sha.test(record.parent) && record.checks?.length &&
         record.checks.every(check => check.status === "passed")))) return record;
  } catch (error) {
    if (error.code === "ENOENT") return null;
  }
  throw new Error(`Automated merges paused for ${target}. Inspect the unreadable post-merge record at ${file}.`);
}

function pause(record) {
  return `Automated merges paused for ${record.target}. Keep the worktree. Repair the target or restore the runner, then retry handoff.mjs for ${record.target} with merge ${record.merge}.`;
}

export function requireVerifiedTarget(target) {
  const file = reportPath(target);
  const record = readReport(file, target);
  if (existsSync(file + ".lock")) throw new Error(`Automated merges paused for ${target}. Check the verification lock at ${file}.lock.`);
  if (record && record.status !== "passed") throw new Error(pause(record));
}

// Publish the pause before fetching. A killed check must never leave a previous pass in effect.
export async function recordVerification(target, merge, verify) {
  const file = reportPath(target);
  mkdirSync(dirname(file), { recursive: true });
  const lock = file + ".lock";
  try {
    writeFileSync(lock, String(process.pid), { flag: "wx" });
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
    throw new Error(`Verification already started for ${target}. Keep the worktree and check ${lock}.`);
  }
  try {
    const previous = readReport(file, target);
    // Once publication is established, a later merge cannot substitute a weaker policy.
    const pending = previous?.status !== "passed" && previous?.parent;
    if (pending && previous.merge !== merge) throw new Error(pause(previous));
    const record = { target, merge, parent: pending || null, tip: null, status: "unverified", checks: [] };
    const save = () => {
      writeFileSync(file + ".tmp", JSON.stringify(record, null, 2) + "\n");
      renameSync(file + ".tmp", file);
    };
    save();
    try {
      record.status = await verify(record, save);
    } catch (error) {
      console.error(error.message);
    }
    save();
    console.log(`Post-merge ${record.status} for origin/${target} at ${record.tip ?? "unknown tip"}. Report: ${file}`);
    if (record.status !== "passed") throw new Error(pause(record));
    return record.tip;
  } finally {
    unlinkSync(lock);
  }
}
