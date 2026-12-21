import { componentOf, discoverComponents } from "./components.mjs";
import { matchesAny } from "./lib.mjs";

const capabilities = ["web", "migrations"];
const sharedRoot = /^(?:harness\.config\.json|package(?:-lock)?\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-(?:lock|workspace)\.yaml|bun\.lockb?|pyproject\.toml|requirements[^/]*\.txt|setup\.py|(?:uv|poetry|Cargo)\.lock|go\.(?:mod|sum|work)|Cargo\.toml)$/;
const documentation = /^(?:docs\/.*\.(?:mdx?|rst|txt)|[^/]+\.(?:mdx?|rst))$/i;
const quote = s => "'" + s.replaceAll("'", "'\\''") + "'";
const sample = paths => paths.slice(0, 3).join(", ") + (paths.length > 3 ? ` (+${paths.length - 3} more)` : "");

/** Keep upgrades and setup previews consistent without rewriting a project's commands. */
export function postMergeSteps(gate, parent) {
  if ("postMerge" in gate) return gate.postMerge;
  for (const phase of ["pr", "release", "prePush"]) {
    const steps = gate[phase]?.filter(step => step.name === "typecheck");
    if (steps?.length) return steps;
  }
  return [{ name: "whitespace only (no postMerge or typecheck configured)", run: `git diff --check ${parent} HEAD --` }];
}

export function validatePostMergeSteps(steps) {
  if (!Array.isArray(steps) || !steps.length) throw new Error("Supply at least one gate.postMerge check.");
  for (const step of steps) {
    if (typeof step?.name !== "string" || !step.name.trim() || typeof step.run !== "string" || !step.run.trim()) {
      throw new Error("Give every gate.postMerge check a name and a command in run.");
    }
  }
}

function validateRoot(path) {
  if (path !== "." && (typeof path !== "string" || path.includes("\\") ||
      path.split("/").some(part => ["", ".", ".."].includes(part)))) {
    throw new Error(`Invalid component "${path}". Use a repository-relative directory or ".".`);
  }
}

// Keep inferred evidence and owner decisions separate. A command can name a
// directory even when it has no manifest or its last file was just deleted.
export function inspectProject(config, paths, baseline, { postMerge = false } = {}) {
  const { components = {}, shared = [] } = config.checkSelection ?? {};
  if (!components || typeof components !== "object" || Array.isArray(components)) {
    throw new Error("Use a directory map for checkSelection.components.");
  }
  const roots = new Map(Object.entries(components));
  for (const phase of ["pr", "release", "prePush", "preCommit", "postMerge"]) {
    for (const step of config.gate[phase] ?? []) {
      if (step.component !== undefined && !roots.has(step.component)) {
        // A narrower smoke check must not take files away from the existing gates.
        if (phase === "postMerge" && !postMerge) validateRoot(step.component);
        else roots.set(step.component, {});
      }
      if (step.capability !== undefined && !capabilities.includes(step.capability)) {
        throw new Error(`Unknown capability on ${step.name}. Use web or migrations.`);
      }
      if (step.requireTests !== undefined && typeof step.requireTests !== "boolean") {
        throw new Error(`Use true or false for requireTests on ${step.name}.`);
      }
    }
  }
  for (const [path, settings] of roots) {
    validateRoot(path);
    if (!settings || typeof settings !== "object" || Array.isArray(settings) ||
        Object.entries(settings).some(([key, value]) => !capabilities.includes(key) || typeof value !== "boolean")) {
      throw new Error(`Invalid settings for ${path}. Set web or migrations to true or false.`);
    }
  }
  if (!Array.isArray(shared) || shared.some(pattern => typeof pattern !== "string")) {
    throw new Error("Use an array of regular expressions for checkSelection.shared.");
  }
  const overrides = Object.fromEntries(roots);
  const current = discoverComponents(paths, overrides);
  const previous = new Map(baseline && discoverComponents(baseline, overrides).map(c => [c.path, c]));
  const notes = [];
  for (const component of current) {
    const { path } = component;
    const details = [];
    for (const key of capabilities) {
      const decision = roots.get(path)?.[key];
      const evidence = component[key];
      const before = previous.get(path)?.[key] ?? [];
      const state = decision === undefined ? (evidence.length ? "detected" : "no evidence")
        : decision ? "confirmed" : "disabled";
      details.push(`${key} ${state}${evidence.length ? " (" + sample(evidence) + ")" : ""}`);
      if (baseline && !before.length && evidence.length) {
        notes.push(`Review ${path} — first ${key === "web" ? "web entry" : "migration"} at ${evidence[0]}.`);
      } else if (before.length && !evidence.length) {
        notes.push(`Review ${path} — last ${key} evidence removed (${sample(before)}).`);
      }
    }
    notes.push(`Component ${path} — ${details.join(", ")}.`);
  }
  const directories = new Set(current.map(c => c.path));
  for (const [path, component] of previous) {
    if (directories.has(path)) continue;
    const lost = [...component.web, ...component.migrations];
    if (lost.length) notes.push(`Review ${path} — component removed or reassigned (${sample(lost)}).`);
  }
  return { notes, roots, directories, previous, shared: shared.map(pattern => new RegExp(pattern)) };
}

function broadImpact(files, project) {
  const isShared = file => sharedRoot.test(file) || project.shared.some(re => re.test(file));
  const shared = files.find(isShared);
  const unknown = files.find(file => {
    if (documentation.test(file) || isShared(file)) return false;
    const owner = componentOf(file, project.directories);
    return owner === "." || !project.roots.has(owner);
  });
  return [shared && `shared change ${shared}`, unknown && `unknown impact for ${unknown}`].filter(Boolean).join(", ");
}

/** One decision per step. Preview and execution consume the same expanded commands. */
export function planChecks(steps, files, project, { allFiles = false, tracked = [] } = {}) {
  const broad = !allFiles && project.directories.size > 1 && broadImpact(files, project);
  const plan = steps.map(step => {
    const { component = ".", capability, when, run } = step;
    const skip = reason => ({ step, reason, command: null });
    if (!run?.trim()) throw new Error(`Missing command for ${step.name}.`);
    if (capability && project.roots.get(component)?.[capability] === false) {
      return skip(`${capability} disabled for ${component} in checkSelection`);
    }
    const scoped = component !== ".";
    // Check both owners when a manifest changes the boundary of a component.
    const belongs = file => componentOf(file, project.directories) === component ||
      (project.previous.size && componentOf(file, project.previous) === component);
    const local = scoped ? files.filter(belongs) : files;
    const reasons = [];
    if (allFiles) reasons.push(`full check of ${component}`);
    else {
      if (scoped && !broad && !local.length) return skip(`no changes in ${component}`);
      if (scoped) reasons.push(broad || `${component} changed (${sample(local)})`);
      if (when) {
        const match = (broad ? files : local).find(file => matchesAny(file, when));
        if (!match) return skip(`no change in ${component} matched when ${JSON.stringify(when)}`);
        reasons.push(`when matched ${match}`);
      }
      if (!scoped && !when) reasons.push("configured for every change");
    }
    if (capability) reasons.push(`${capability} check for ${component}`);
    if (step.requireTests) reasons.push("requires a positive test count");
    let command = run;
    if (run.includes("{files}")) {
      // The index alone omits deleted paths and files that have yet to be added.
      const candidates = scoped && broad ? [...new Set([...local, ...tracked.filter(belongs)])] : local;
      const pattern = step.files && new RegExp(step.files);
      const picked = candidates.filter(file => !pattern || pattern.test(file));
      if (!picked.length) return skip(`no matching files in ${component}${pattern ? " for " + pattern : ""}`);
      reasons.push(`files matched ${sample(picked)}`);
      command = run.replaceAll("{files}", () => picked.map(quote).join(" "));
    }
    return { step, command, reason: reasons.join(", ") };
  });
  return { plan, broad };
}
