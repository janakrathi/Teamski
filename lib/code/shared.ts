// ==========================================
// SHARED TEAMSKI CODE
// ==========================================
//
// A Teamski Code session can be shared with a
// project. The code, the agent and the model keys
// stay on the host's computer; the host's app sends
// the session as it goes (a transcript, the task
// list, what is waiting for approval) and picks up
// teammates' requests. Every edit and command is
// still approved on the host's computer.
//
// Everything here is pure, so it is tested
// (tests/shared-code.test.ts). What the host's app
// sends is checked and trimmed: it is input from a
// client like any other.
//

// A computer counts as online while its app has
// checked in this recently.
export const ONLINE_MS = 90_000;

// The longest request a teammate can send.
export const MAX_REQUEST = 8_000;

// What one shared session may weigh, stored.
const MAX_STATE_CHARS = 500_000;

const MAX_ITEMS = 200;

export type SharedItem =
  | { kind: "user"; text: string; author?: string }
  | { kind: "assistant"; text: string }
  | {
      kind: "tool";
      name: string;
      summary: string;
      status: "running" | "ok" | "error" | "denied";
      note?: string;
      output?: string;
      diff?: string;
    }
  | { kind: "notice"; text: string; tone: "info" | "error" };

export type SharedApproval = {
  title: string;
  detail?: string;
  detailKind: "diff" | "command" | "text";
  // The teammate whose request led here, if not the
  // host.
  askedBy?: string;
};

export type SharedTodo = {
  content: string;
  status: "pending" | "in_progress" | "completed";
};

export type SharedState = {
  title: string;
  model: string;
  running: boolean;
  items: SharedItem[];
  todos: SharedTodo[];
  approval: SharedApproval | null;
  // Teammates' requests waiting for the current task
  // to finish.
  queued: { author: string; text: string }[];
};


function str(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  return value.length > max ? `${value.slice(0, max)}\n…` : value;
}

function optional(value: unknown, max: number): string | undefined {
  const text = str(value, max);
  return text ? text : undefined;
}

function oneOf<T extends string>(value: unknown, options: readonly T[], fallback: T): T {
  return options.includes(value as T) ? (value as T) : fallback;
}

function cleanItem(raw: unknown): SharedItem | null {
  if (!raw || typeof raw !== "object") return null;

  const item = raw as Record<string, unknown>;

  switch (item.kind) {
    case "user":
      return { kind: "user", text: str(item.text, 20_000), author: optional(item.author, 80) };

    case "assistant":
      return { kind: "assistant", text: str(item.text, 40_000) };

    case "tool":
      return {
        kind: "tool",
        name: str(item.name, 80),
        summary: str(item.summary, 300),
        status: oneOf(item.status, ["running", "ok", "error", "denied"] as const, "ok"),
        note: optional(item.note, 80),
        output: optional(item.output, 4_000),
        diff: optional(item.diff, 12_000),
      };

    case "notice":
      return { kind: "notice", text: str(item.text, 2_000), tone: item.tone === "error" ? "error" : "info" };

    default:
      // Thinking and anything unknown stay on the host.
      return null;
  }
}


// The host's session as it may be stored and shown,
// or null when it isn't one.
export function cleanState(raw: unknown): SharedState | null {
  if (!raw || typeof raw !== "object") return null;

  const input = raw as Record<string, unknown>;

  const items = (Array.isArray(input.items) ? input.items : [])
    .slice(-MAX_ITEMS)
    .map(cleanItem)
    .filter((item): item is SharedItem => item !== null);

  const todos = (Array.isArray(input.todos) ? input.todos : [])
    .slice(0, 50)
    .map((todo) => {
      const t = (todo ?? {}) as Record<string, unknown>;
      return {
        content: str(t.content, 300),
        status: oneOf(t.status, ["pending", "in_progress", "completed"] as const, "pending"),
      };
    })
    .filter((todo) => todo.content);

  let approval: SharedApproval | null = null;

  if (input.approval && typeof input.approval === "object") {
    const a = input.approval as Record<string, unknown>;
    approval = {
      title: str(a.title, 300),
      detail: optional(a.detail, 12_000),
      detailKind: oneOf(a.detailKind, ["diff", "command", "text"] as const, "text"),
      askedBy: optional(a.askedBy, 80),
    };
  }

  const queued = (Array.isArray(input.queued) ? input.queued : []).slice(0, 20).map((entry) => {
    const q = (entry ?? {}) as Record<string, unknown>;
    return { author: str(q.author, 80), text: str(q.text, 2_000) };
  });

  const state: SharedState = {
    title: str(input.title, 120) || "Shared session",
    model: str(input.model, 120),
    running: input.running === true,
    items,
    todos,
    approval,
    queued,
  };

  // Too heavy to keep: drop the oldest of the
  // transcript until it fits.
  while (state.items.length > 1 && JSON.stringify(state).length > MAX_STATE_CHARS) {
    state.items.splice(0, Math.ceil(state.items.length / 10));
  }

  return state;
}


// A teammate's request, or null when there's
// nothing to send.
export function cleanRequest(text: unknown): string | null {
  if (typeof text !== "string") return null;

  const trimmed = text.replace(/\u0000/g, "").trim();
  if (!trimmed) return null;

  return trimmed.slice(0, MAX_REQUEST);
}


export function isOnline(lastSeen: string | null | undefined, now = Date.now()) {
  if (!lastSeen) return false;

  const at = Date.parse(lastSeen);
  return Number.isFinite(at) && now - at < ONLINE_MS;
}


export function cleanDeviceName(name: unknown) {
  const text = typeof name === "string" ? name.replace(/[\u0000-\u001f]/g, "").trim() : "";
  return text.slice(0, 60) || "A computer";
}


// Only the folder's own name ever leaves the host's
// computer, never the path to it.
export function folderName(value: unknown) {
  const text = typeof value === "string" ? value : "";
  const parts = text.split(/[\\/]/).filter(Boolean);
  return (parts[parts.length - 1] ?? "").slice(0, 120);
}


export function displayName(profile: { display_name?: string | null; username?: string | null; email?: string | null } | null | undefined) {
  return (
    profile?.display_name?.trim() ||
    profile?.username?.trim() ||
    profile?.email?.split("@")[0] ||
    "A teammate"
  );
}
