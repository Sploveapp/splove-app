/** Split CREATE TABLE definitions at commas outside literals and nested expressions. */
function* splitColumnDefs(body) {
  let token = "";
  let depth = 0;
  let brackets = 0;
  let quote = "";
  let escapeString = false;
  let dollarTag = "";
  let blockCommentDepth = 0;

  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    const next = body[i + 1];

    if (blockCommentDepth) {
      if (ch === "/" && next === "*") {
        blockCommentDepth++;
        i++;
      } else if (ch === "*" && next === "/") {
        blockCommentDepth--;
        i++;
      }
      continue;
    }
    if (dollarTag) {
      if (body.startsWith(dollarTag, i)) {
        token += dollarTag;
        i += dollarTag.length - 1;
        dollarTag = "";
      } else token += ch;
      continue;
    }
    if (quote) {
      token += ch;
      if (escapeString && ch === "\\" && next !== undefined) {
        token += next;
        i++;
      } else if (ch === quote) {
        if (next === quote) {
          token += next;
          i++;
        } else {
          quote = "";
          escapeString = false;
        }
      }
      continue;
    }

    if (ch === "-" && next === "-") {
      const newline = body.indexOf("\n", i);
      token += " ";
      if (newline === -1) break;
      i = newline;
      continue;
    }
    if (ch === "/" && next === "*") {
      token += " ";
      blockCommentDepth = 1;
      i++;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      escapeString = ch === "'" && /(?:^|[^a-z0-9_$])e$/i.test(token);
    } else if (ch === "$" && (i === 0 || !/[a-z0-9_$]/i.test(body[i - 1]))) {
      const tag = body.slice(i).match(/^\$(?:[a-z_][a-z0-9_]*)?\$/i)?.[0];
      if (tag) {
        dollarTag = tag;
        token += tag;
        i += tag.length - 1;
        continue;
      }
    } else if (ch === "(") depth++;
    else if (ch === ")") depth--;
    else if (ch === "[") brackets++;
    else if (ch === "]") brackets--;
    else if (ch === "," && depth === 0 && brackets === 0) {
      yield token.trim();
      token = "";
      continue;
    }
    token += ch;
  }
  if (token.trim()) yield token.trim();
}

export function parseColumnDefs(body, colSet) {
  for (const definition of splitColumnDefs(body)) {
    if (/^(CONSTRAINT|PRIMARY|UNIQUE|CHECK|FOREIGN|REFERENCES|EXCLUDE|LIKE)\b/i.test(definition)) continue;
    const match = definition.match(/^([a-z_][a-z0-9_]*)\s+/i);
    if (match) colSet.add(match[1].toLowerCase());
  }
}
