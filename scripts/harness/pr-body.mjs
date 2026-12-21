/** Removes comments, fenced code and inline code, so samples are not read as the body. */
export function visibleText(body, inline = "") {
  // A fence can be indented up to three spaces. A shorter marker in a
  // nested example cannot end it, and an unfinished example runs to EOF.
  let fence = "";
  return body.replace(/\r\n?/g, "\n")
    .replace(/`([a-f0-9]{7,40})`/g, "$1")
    .replace(/<!--[\s\S]*?-->/g, "")
    .split("\n").filter(line => {
      const match = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
      if (fence) {
        if (match && match[1].startsWith(fence) && !match[2].trim()) fence = "";
        return false;
      }
      if (!match || (match[1][0] === "`" && match[2].includes("`"))) return true;
      fence = match[1];
      return false;
    }).join("\n")
    .replace(/`[^`\n]*`/g, inline);
}

/** Splits a body into its ## sections, in order. */
export function sections(text) {
  const out = [];
  let current = null;
  for (const line of text.split("\n")) {
    const heading = /^## (.+?)\s*$/.exec(line);
    if (heading) {
      current = { title: heading[1], lines: [] };
      out.push(current);
    } else if (current) current.lines.push(line);
  }
  return out.map((s) => ({ title: s.title, text: s.lines.join("\n").trim() }));
}

/** Parse a complete Issues answer. Never return a partial set of issue numbers. */
export function parseIssues(answer) {
  if (typeof answer !== "string" || /[\r\n]/.test(answer)) return null;
  const reason = /^None \(([^()]+)\)$/.exec(answer)?.[1].trim();
  if (reason) {
    const placeholder = /^(?:why|reason|tbd|todo|none|n\/a|<[^>]+>)$/i;
    if (!/\p{L}/u.test(reason) || placeholder.test(reason) || /#\d+|\/issues\/\d+|https?:\/\//i.test(reason)) return null;
    return { fixes: [], partOf: [], reason };
  }
  const issues = { fixes: [], partOf: [], reason: null };
  const seen = new Set();
  for (const item of answer.split(",")) {
    const match = /^(Fixes|Part of) #([1-9]\d*)$/.exec(item.trim());
    if (!match) return null;
    const number = Number(match[2]);
    if (!Number.isSafeInteger(number) || seen.has(number)) return null;
    seen.add(number);
    if (match[1] === "Fixes") issues.fixes.push(number);
    else issues.partOf.push(number);
  }
  return issues;
}

/** Read the same visible, unambiguous Checklist relationship in the validator and tracker. */
export function issueLinks(body, checklist) {
  if (checklist === undefined) {
    const matches = sections(visibleText(body)).filter(s => s.title === "Checklist");
    if (matches.length !== 1) return { issues: null };
    checklist = matches[0].text;
  }
  const answer = /^- \*\*Issues:\*\*[ \t]*(.*)$/m.exec(checklist)?.[1].trim();
  // Exempt exactly the Issues row we read in Checklist. A second row or hidden
  // text on that line would make the visible answer ambiguous.
  const issueRow = /^[ \t]*- \*\*Issues:\*\*[ \t]*(.*)$/gm;
  const rows = [...body.matchAll(issueRow)];
  const continued = /^- \*\*Issues:\*\*.*\n\s*(?!- \*\*)\S/m.test(checklist);
  const issues = rows.length === 1 && rows[0][1].trim() === answer && !continued
    ? parseIssues(answer) : null;
  const withoutIssues = body.replace(issueRow, "");
  const closing = /\b(close[sd]?|fix(?:e[sd])?|resolve[sd]?)(?:[ \t]*:)?\s+(?:(?:[\w.-]+\/[\w.-]+)?#|https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/issues\/)\d+/i.exec(withoutIssues);
  return { issues, closing };
}
