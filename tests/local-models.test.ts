import { test } from "node:test";
import assert from "node:assert/strict";
import { extraLocalModels } from "../lib/ai/providers/index.ts";

test("extra local models come from OLLAMA_EXTRA_MODELS, labelled, without the default or duplicates", () => {
  assert.deepEqual(
    extraLocalModels("qwen3.8:27b=Qwen 3.8 27B (slower · reads images), qwen3:4b, qwen3:1.7b, qwen3:4b, groq/x, ", "qwen3:1.7b").map((m) => [m.id, m.label]),
    [
      ["qwen3.8:27b", "Qwen 3.8 27B (slower · reads images)"],
      ["qwen3:4b", "qwen3:4b (local)"],
    ]
  );
  assert.deepEqual(extraLocalModels("", "qwen3:1.7b"), []);
});
