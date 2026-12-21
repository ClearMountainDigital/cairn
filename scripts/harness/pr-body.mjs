/** Read plain lines and a small set of explicit examples. Never splice evidence across a sample. */
export function visibleText(body, inline = "", problems = []) {
  let block;
  const lines = body.replace(/\r\n?/g, "\n").split("\n");
  const visible = lines.map((line, index) => {
    const number = index + 1;
    const reject = message => {
      problems.push("Line " + number + ": " + message);
      return "";
    };
    // Only a literal closing marker ends the current block. Read it before
    // interpreting any comments, escapes or inline examples.
    const fence = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (block?.marker) {
      if (fence && fence[1].startsWith(block.marker) && /^[ \t]*$/.test(fence[2])) block = undefined;
      return "";
    }
    if (block) {
      const end = line.indexOf("-->");
      if (end !== -1) {
        block = undefined;
        if (line.slice(end + 3).trim()) return reject("Put text after a comment on a new line.");
      }
      return "";
    }
    if (fence && !(fence[1][0] === "`" && fence[2].includes("`"))) {
      block = { marker: fence[1], number };
      return "";
    }

    // Inline examples must close on this line. Removing a comment must
    // preserve the surrounding words, including owner-only decisions.
    const tokens = /<!--|`+/g;
    let text = "", start = 0, token;
    while ((token = tokens.exec(line))) {
      text += line.slice(start, token.index);
      if (line[token.index - 1] === "\\") {
        return reject("Put escaped backticks or comment markers in a fenced example.");
      }
      if (token[0] === "<!--") {
        if (/^-?>/.test(line.slice(tokens.lastIndex))) return reject("Use a complete HTML comment or a fenced example.");
        const end = line.indexOf("-->", tokens.lastIndex);
        if (end === -1) {
          if (!/^ {0,3}$/.test(line.slice(0, token.index))) return reject("Start a multiline HTML comment on its own line.");
          block = { number };
          return "";
        }
        start = tokens.lastIndex = end + 3;
      } else {
        const from = tokens.lastIndex;
        let close;
        do { close = tokens.exec(line); } while (close && close[0] !== token[0]);
        if (!close) return reject("Close inline code with matching backticks on this line or use a fenced example.");
        const value = line.slice(from, close.index);
        text += /^[a-f0-9]{7,40}$/.test(value) ? value : inline;
        start = tokens.lastIndex;
      }
    }
    return text + line.slice(start);
  });
  if (block) problems.push("Line " + block.number + ": Close the " + (block.marker ? "code fence" : "HTML comment") + " before the end of the pull request.");
  // Never credit a header or path assembled from fragments around a sample.
  for (const [index, text] of visible.entries()) {
    if (!/^\s*TEST-CHANGE:/.test(text)) continue;
    if (text !== lines[index]) problems.push("Line " + (index + 1) + ": Write the TEST-CHANGE header in plain text.");
    if (visible[index + 1] !== lines[index + 1]) {
      problems.push("Line " + (index + 2) + ": Write the exact test path in plain text.");
      visible[index + 1] = "";
    }
  }
  return visible.join("\n");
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
    const problems = [];
    const matches = sections(visibleText(body, "", problems)).filter(s => s.title === "Checklist");
    if (problems.length) return { issues: null, problem: problems[0] };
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
