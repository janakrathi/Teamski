import { test } from "node:test";

import assert from "node:assert/strict";

import {
  bareBase64,
  stripThinking,
  traitsFromShow,
} from "../lib/ai/ollama.ts";

import { nextStreamed } from "../lib/ai/stream.ts";


// ------------------------------------------
// IMAGES TO OLLAMA
// ------------------------------------------

test("images go to Ollama as bare base64, not data URLs", () => {
  assert.equal(bareBase64("data:image/png;base64,iVBORw0KGgo="), "iVBORw0KGgo=");
  assert.equal(bareBase64("iVBORw0KGgo="), "iVBORw0KGgo=");
});


// ------------------------------------------
// WHAT /api/show SAYS ABOUT A MODEL
// ------------------------------------------

// Trimmed from Ollama 0.33's real templates.
const HYBRID_QWEN3 =
  '{{- if and $.IsThinkSet (eq $i $lastUserIdx) }}{{- if $.Think -}} /think{{- else }} /no_think{{- end }}{{ if and $.IsThinkSet (not $.Think) -}}<think>\n\n</think>';

const THINKING_ONLY_QWEN3 =
  "{{ if (and $.IsThinkSet (and .Thinking (or $last (gt $i $lastUserIdx)))) -}}<think>{{ .Thinking }}</think>{{ end }}<|im_start|>assistant\n<think>";

test("a model that can turn thinking off is left alone", () => {
  assert.deepEqual(
    traitsFromShow({ capabilities: ["completion", "tools", "thinking"], template: HYBRID_QWEN3 }),
    { alwaysThinks: false, vision: false }
  );
});

test("a model that always thinks (qwen3:4b 2507) is recognised", () => {
  assert.deepEqual(
    traitsFromShow({ capabilities: ["completion", "tools", "thinking"], template: THINKING_ONLY_QWEN3 }),
    { alwaysThinks: true, vision: false }
  );
});

test("a vision model is recognised, and a plain one does not think", () => {
  assert.deepEqual(
    traitsFromShow({ capabilities: ["completion", "vision"], template: "{{ .Prompt }}" }),
    { alwaysThinks: false, vision: true }
  );
  assert.deepEqual(traitsFromShow({}), { alwaysThinks: false, vision: false });
});


// ------------------------------------------
// REASONING THAT LEAKS INTO THE REPLY
// ------------------------------------------

// What qwen3:4b actually returned for "hi" with think:false.
const LEAKED =
  'Okay, the user said "hi". I need to respond appropriately.\n\nI think "Hello! How can I help you today?" is good.</think>\n\nHello! 👋 How can I help you today?';

test("reasoning before a lone closing think tag is removed", () => {
  assert.equal(stripThinking(LEAKED), "Hello! 👋 How can I help you today?");
});

test("tagged thinking is still removed, and plain replies are untouched", () => {
  assert.equal(stripThinking("<think>hmm</think>\n\nHi there"), "Hi there");
  assert.equal(stripThinking("Hi there, no tags here."), "Hi there, no tags here.");
  assert.equal(stripThinking("<think>still going"), "");
});

test("while streaming, the reasoning is replaced by the answer once the tag arrives", () => {
  const before = nextStreamed("", 'Okay, the user said "hi".');

  assert.equal(before.text, 'Okay, the user said "hi".');

  const after = nextStreamed(before.sent, LEAKED);

  assert.equal(after.reset, true);
  assert.equal(after.text, "Hello! 👋 How can I help you today?");
});
