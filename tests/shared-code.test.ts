import { test } from "node:test";

import assert from "node:assert/strict";

import {
  ONLINE_MS,
  cleanDeviceName,
  cleanRequest,
  cleanState,
  displayName,
  folderName,
  isOnline,
} from "../lib/code/shared.ts";


test("a session from the host's app is checked and trimmed", () => {
  const state = cleanState({
    title: "Calculator",
    model: "groq::openai/gpt-oss-120b",
    running: true,
    items: [
      { kind: "user", text: "build a calculator", author: "Asha" },
      { kind: "thinking", text: "private reasoning" },
      { kind: "assistant", text: "On it." },
      { kind: "tool", name: "write_file", summary: "Create calc.js", status: "weird", output: "x".repeat(10_000) },
      { kind: "notice", text: "Stopped.", tone: "error" },
      { kind: "script", text: "<script>" },
      null,
    ],
    todos: [{ content: "Write tests", status: "in_progress" }, { content: "" }],
    approval: { title: "Run npm test", detail: "npm test", detailKind: "command", askedBy: "Asha" },
    queued: [{ author: "Ravi", text: "add dark mode" }],
    extra: "ignored",
  });

  assert.ok(state);
  assert.equal(state.items.length, 4);
  assert.deepEqual(state.items[0], { kind: "user", text: "build a calculator", author: "Asha" });
  assert.equal(state.items.some((item) => (item as { text?: string }).text === "private reasoning"), false);

  const tool = state.items[2] as { status: string; output: string };
  assert.equal(tool.status, "ok");
  assert.ok(tool.output.length < 4_100);

  assert.equal(state.todos.length, 1);
  assert.equal(state.approval?.askedBy, "Asha");
  assert.equal(state.queued[0].text, "add dark mode");
  assert.equal((state as Record<string, unknown>).extra, undefined);
});


test("anything that isn't a session is refused", () => {
  assert.equal(cleanState(null), null);
  assert.equal(cleanState("hi"), null);
  assert.equal(cleanState([]) !== null, true);
});


test("a huge session is cut to fit, oldest first", () => {
  const items = Array.from({ length: 200 }, (_, index) => ({ kind: "assistant", text: `${index} ${"y".repeat(30_000)}` }));

  const state = cleanState({ items });

  assert.ok(state);
  assert.ok(JSON.stringify(state).length <= 500_000);
  assert.match((state.items[state.items.length - 1] as { text: string }).text, /^199 /);
});


test("teammates' requests are trimmed and capped", () => {
  assert.equal(cleanRequest("   "), null);
  assert.equal(cleanRequest(42), null);
  assert.equal(cleanRequest("  add tests \u0000 "), "add tests");
  assert.equal(cleanRequest("a".repeat(9_000))?.length, 8_000);
});


test("a computer is online while it checks in", () => {
  const now = Date.now();

  assert.equal(isOnline(new Date(now - 5_000).toISOString(), now), true);
  assert.equal(isOnline(new Date(now - ONLINE_MS - 1).toISOString(), now), false);
  assert.equal(isOnline(null, now), false);
  assert.equal(isOnline("not a date", now), false);
});


test("only the folder's name leaves the computer, never its path", () => {
  assert.equal(folderName("C:\\Users\\janak\\projects\\calc"), "calc");
  assert.equal(folderName("/Users/asha/code/site/"), "site");
  assert.equal(folderName(undefined), "");
});


test("names for computers and people", () => {
  assert.equal(cleanDeviceName("  JANAK-LAPTOP\n "), "JANAK-LAPTOP");
  assert.equal(cleanDeviceName(""), "A computer");
  assert.equal(displayName({ display_name: "", username: null, email: "asha@x.com" }), "asha");
  assert.equal(displayName(null), "A teammate");
});
