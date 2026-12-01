import { test } from "node:test";

import assert from "node:assert/strict";

import { normalizeMath } from "../lib/ui/math.ts";


test("dollar maths is left as it is", () => {
  const text = "Bessel's equation:\n\n$$\nx^2 y'' + x y' + (x^2 - n^2) y = 0\n$$\n\nwhere $n$ is the order.";

  assert.equal(normalizeMath(text), text);
});


test("\\( \\) and \\[ \\] become dollar maths", () => {
  assert.equal(normalizeMath("where \\( J_n(x) \\) is"), "where $J_n(x)$ is");
  assert.match(normalizeMath("so \\[ y = C_1 J_1(x) \\] holds"), /\n\$\$\ny = C_1 J_1\(x\)\n\$\$\n/);
});


test("a $$ equation written inside a sentence goes on its own lines", () => {
  const out = normalizeMath("The general form is: $$ x^2 y'' + y = 0 $$");

  assert.match(out, /is: \n\$\$\nx\^2 y'' \+ y = 0\n\$\$/);
});


test("prices are not read as maths", () => {
  assert.equal(normalizeMath("It costs $5 and $10 a month."), "It costs \\$5 and \\$10 a month.");
  assert.equal(normalizeMath("Pro is $40."), "Pro is \\$40.");
});


test("maths that starts with a number stays maths", () => {
  assert.equal(normalizeMath("so $5 + 3 = 8$ here"), "so $5 + 3 = 8$ here");
  assert.equal(normalizeMath("and $2x$ too"), "and $2x$ too");
});


test("code is never touched", () => {
  const code = "```python\nprice = '$5 and $10'\nx = '\\(a\\)'\n```";

  assert.equal(normalizeMath(code), code);
  assert.equal(normalizeMath("run `echo $5 $6`"), "run `echo $5 $6`");
});
