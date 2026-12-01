// ==========================================
// MATHS IN MODEL REPLIES
// ==========================================
//
// Replies are rendered with remark-math + KaTeX, which
// read $...$ (inline) and $$...$$ (on its own). Models
// also write \( ... \) and \[ ... \], and both forms
// showed up as raw backslashes and dollar signs. This
// turns the bracket forms into dollar forms, and keeps
// prices like "$5 and $10" from being read as maths.
// Code - fenced or inline - is left exactly as written.
//

const CODE = /(```[\s\S]*?```|`[^`\n]*`)/g;


export function normalizeMath(text: string) {
  return text
    .split(CODE)
    .map((part) => (part.startsWith("`") ? part : prose(part)))
    .join("");
}


function prose(part: string) {
  return (
    part
      // \[ ... \] -> $$ ... $$ on lines of its own, so it
      // renders as a block.
      .replace(/\\\[([\s\S]+?)\\\]/g, (_, body: string) => `\n$$\n${body.trim()}\n$$\n`)

      // \( ... \) -> $ ... $
      .replace(/\\\(([\s\S]+?)\\\)/g, (_, body: string) => `$${body.trim()}$`)

      // $$ ... $$ written inline in a sentence: put it on
      // lines of its own, which is how remark-math knows
      // it is a block.
      .replace(/([^\n])\$\$([^$\n]+?)\$\$/g, (_, before: string, body: string) => `${before}\n$$\n${body.trim()}\n$$\n`)
      .replace(/^\$\$([^$\n]+?)\$\$[ \t]*(?=\S)/gm, (_, body: string) => `$$\n${body.trim()}\n$$\n`)

      // "$$ x^2 ... $$" alone on one line reads as inline
      // maths; on three lines it is an equation block.
      .replace(/^[ \t]*\$\$([^$\n]+?)\$\$[ \t]*$/gm, (_, body: string) => `$$\n${body.trim()}\n$$`)
      .split("\n")
      .map(escapePrices)
      .join("\n")
  );
}


// A single $ straight before a number is a price unless
// it opens maths - and maths closes on a $ that touches
// what came before it ("$5 + 3 = 8$"). In "$5 and $10"
// the next $ follows a space, and with no next $ at all
// there is nothing to close: both are prices, escaped so
// the dollar sign shows.

function escapePrices(line: string) {
  let out = "";

  for (let i = 0; i < line.length; i++) {
    const char = line[i];

    if (char === "\\") {
      out += char + (line[i + 1] ?? "");
      i++;
      continue;
    }

    if (char !== "$") {
      out += char;
      continue;
    }

    // $$ is display maths, never a price.
    if (line[i + 1] === "$") {
      out += "$$";
      i++;
      continue;
    }

    if (!/\d/.test(line[i + 1] ?? "")) {
      out += char;
      continue;
    }

    const close = line.indexOf("$", i + 1);

    const isPrice = close === -1 || /\s/.test(line[close - 1]);

    out += isPrice ? "\\$" : char;
  }

  return out;
}
