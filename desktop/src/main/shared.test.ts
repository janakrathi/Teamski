import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import type { SessionView } from "../shared/types.ts";
import { Session, newSessionData, remoteModeFor, type AgentDeps } from "./agent.ts";
import type { StreamEvent, StreamRequest } from "./models.ts";
import { snapshot } from "./rooms.ts";

// ==========================================
// SHARED SESSIONS: TEAMMATES' REQUESTS
// ==========================================

function project() {
  const root = mkdtempSync(path.join(os.tmpdir(), "teamski-shared-"));
  writeFileSync(path.join(root, "a.txt"), "one\n");
  return root;
}

function scripted(steps: StreamEvent[][]) {
  const seen: StreamRequest[] = [];
  let index = 0;

  async function* stream(request: StreamRequest): AsyncGenerator<StreamEvent> {
    seen.push({ ...request, messages: [...request.messages] });
    for (const event of steps[index++] ?? [{ type: "text", delta: "done" }]) yield event;
  }

  return { stream, seen };
}

const call = (id: string, name: string, args: unknown): StreamEvent => ({
  type: "tool-call",
  call: { id, name, arguments: JSON.stringify(args) },
});

function deps(stream: AgentDeps["stream"], extra: Partial<AgentDeps> = {}): AgentDeps {
  return {
    resolveModel: () => ({ provider: "groq", kind: "openai", baseUrl: "http://x", key: "k", model: "m" }),
    mode: () => "full-auto",
    showThinking: () => false,
    sandbox: async () => ({ enabled: false, strong: false }),
    save: () => {},
    emit: () => {},
    stream,
    prompt: async () => "system",
    ...extra,
  };
}

const idle = (session: Session) =>
  new Promise<void>((resolve) => {
    const check = () => (session.running ? setTimeout(check, 5) : resolve());
    check();
  });


test("teammates' requests never run in full auto", () => {
  assert.equal(remoteModeFor("full-auto", "ask"), "ask");
  assert.equal(remoteModeFor("full-auto", "auto-edit"), "auto-edit");
  assert.equal(remoteModeFor("auto-edit", "auto-edit"), "auto-edit");
  assert.equal(remoteModeFor("ask", "auto-edit"), "ask");
});


test("an edit for a teammate waits for the host, even when the host runs in full auto", async () => {
  const root = project();

  try {
    const { stream, seen } = scripted([
      [call("0", "read_file", { path: "a.txt" })],
      [{ type: "text", delta: "Read it." }],
      [call("1", "edit_file", { path: "a.txt", old_string: "one", new_string: "two" })],
      [{ type: "text", delta: "Done." }],
    ]);

    const views: SessionView[] = [];
    const data = newSessionData(root, "groq::m");
    data.shared = { roomId: "r", projectId: "p", projectName: "Team", remoteMode: "ask", after: 0 };

    const session = new Session(data, deps(stream, { emit: (view) => views.push(view) }));

    // The file is read first, as edits require.
    await session.send("look at a.txt");
    session.sendRemote("change one to two", "Asha");

    // Wait for the approval card.
    while (!session.approval) await new Promise((resolve) => setTimeout(resolve, 5));

    assert.equal(session.approval.askedBy, "Asha");
    assert.equal(readFileSync(path.join(root, "a.txt"), "utf8"), "one\n");

    session.respond(session.approval.requestId, { kind: "allow" });
    await idle(session);

    assert.equal(readFileSync(path.join(root, "a.txt"), "utf8"), "two\n");

    const asked = session.data.items.find((item) => item.kind === "user" && item.author === "Asha");
    assert.ok(asked);

    // The model is told who asked.
    const last = seen[seen.length - 1].messages.find((message) => message.role === "user" && message.content.includes("change one to two"));
    assert.match(last?.content ?? "", /A request from Asha, a teammate/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});


test("requests wait their turn, and run one after another", async () => {
  const root = project();

  try {
    const { stream, seen } = scripted([[{ type: "text", delta: "first" }], [{ type: "text", delta: "second" }]]);

    const data = newSessionData(root, "groq::m");
    data.shared = { roomId: "r", projectId: "p", projectName: "Team", remoteMode: "ask", after: 0 };
    const session = new Session(data, deps(stream));

    session.sendRemote("one", "Asha");
    session.sendRemote("two", "Ravi");

    assert.deepEqual(session.view().queued, [{ author: "Ravi", text: "two" }]);

    await idle(session);
    while (session.data.items.filter((item) => item.kind === "user").length < 2 || session.running) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }

    const users = session.data.items.filter((item) => item.kind === "user");
    assert.deepEqual(
      users.map((item) => (item.kind === "user" ? item.author : "")),
      ["Asha", "Ravi"]
    );
    assert.equal(seen.length, 2);
    assert.deepEqual(session.view().queued, []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});


test("allowing something for your own work doesn't allow it for teammates", async () => {
  const root = project();

  try {
    const { stream } = scripted([
      [call("1", "read_file", { path: "a.txt" })],
      [call("2", "edit_file", { path: "a.txt", old_string: "one", new_string: "two" })],
      [{ type: "text", delta: "ok" }],
      [call("3", "edit_file", { path: "a.txt", old_string: "two", new_string: "three" })],
      [{ type: "text", delta: "ok" }],
    ]);

    const data = newSessionData(root, "groq::m");
    data.shared = { roomId: "r", projectId: "p", projectName: "Team", remoteMode: "ask", after: 0 };
    const session = new Session(data, deps(stream, { mode: () => "ask" }));

    // The host allows all edits for their own work.
    const own = session.send("edit it");
    while (!session.approval) await new Promise((resolve) => setTimeout(resolve, 5));
    session.respond(session.approval.requestId, { kind: "allow-session" });
    await own;

    assert.equal(readFileSync(path.join(root, "a.txt"), "utf8"), "two\n");

    // A teammate's edit still asks.
    session.sendRemote("edit it again", "Asha");
    while (!session.approval) await new Promise((resolve) => setTimeout(resolve, 5));
    assert.equal(session.approval.askedBy, "Asha");

    session.respond(session.approval.requestId, { kind: "deny" });
    await idle(session);

    assert.equal(readFileSync(path.join(root, "a.txt"), "utf8"), "two\n");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});


test("ending sharing drops waiting requests", () => {
  const root = project();

  try {
    const data = newSessionData(root, "groq::m");
    data.shared = { roomId: "r", projectId: "p", projectName: "Team", remoteMode: "ask", after: 0 };
    const session = new Session(data, deps(scripted([]).stream));

    session.running = true; // something is running
    session.sendRemote("later", "Asha");
    assert.equal(session.view().queued.length, 1);

    session.setShared(undefined, "Stopped sharing.");
    assert.equal(session.view().queued.length, 0);
    assert.equal(session.data.shared, undefined);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});


test("what teammates see leaves out the model's reasoning", () => {
  const root = project();

  try {
    const data = newSessionData(root, "groq::m");
    data.items = [
      { kind: "user", text: "hi" },
      { kind: "thinking", text: "secret reasoning" },
      { kind: "assistant", text: "hello" },
      { kind: "tool", id: "1", name: "run_command", summary: "Run npm test", status: "ok", output: "x".repeat(9_000) },
    ];

    const shared = snapshot(new Session(data, deps(scripted([]).stream)));

    assert.equal(shared.items.length, 3);
    assert.ok(!JSON.stringify(shared).includes("secret reasoning"));
    assert.ok(((shared.items[2] as { output?: string }).output ?? "").length < 4_100);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});


test("signing in after the app started signed out still checks in", async () => {
  const { Rooms } = await import("./rooms.ts");

  let signedIn = false;
  const calls: string[] = [];

  const rooms = new Rooms({
    request: async (pathname) => {
      calls.push(pathname);
      return { ok: true, status: 200, data: { deviceId: "d1", requests: [] } };
    },
    signedIn: () => signedIn,
    deviceKey: () => "k".repeat(20),
    version: "0.0.0",
    changed: () => {},
    refresh: () => {},
  });

  assert.equal(await rooms.checkIn(), null);
  assert.deepEqual(calls, []);

  signedIn = true;

  assert.equal(await rooms.checkIn(), "d1");
  assert.deepEqual(calls, ["/api/code/devices"]);
});
