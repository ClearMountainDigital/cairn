#!/usr/bin/env node
/**
 * Stop (Claude Code and Codex). Prints the acceptance list, so no session ends thinking it is
 * done before the checks ran. It never blocks.
 */
import { readFileSync } from "node:fs";
try {
  readFileSync(0);
} catch {}
process.stderr.write(`────────────────────────────────────────────────────────────
ACCEPTANCE — docs/harness/releases.md. Nothing is done until the gate passes.

  node scripts/harness/gate.mjs pr --catch-up   (before every pull request)

  [ ] TEST-CHANGE: block for every changed or deleted test
  [ ] end-goal test proved red (node scripts/harness/prove-red.mjs)

Never: bulk snapshot update · delete a test without its replacement ·
add an accessibility exclusion · skip a hook · tick an owner's box
────────────────────────────────────────────────────────────
`);
process.exit(0);
