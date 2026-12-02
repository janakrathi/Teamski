"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

import Markdown from "@/components/chat/Markdown";

import { ArrowUp, Close } from "@/components/ui/Icons";

import type { SharedItem, SharedState } from "@/lib/code/shared";


// ==========================================
// SHARED TEAMSKI CODE, IN THE PROJECT
// ==========================================
//
// A Teamski Code session runs on one teammate's
// computer (the host), in a folder there. Here the
// rest of the project picks whose computer a new
// session runs on, watches it live, and sends it
// requests. The host approves every change the agent
// makes, on their own computer.
//

type RoomSummary = {
  id: string;
  title: string;
  folderName: string;
  status: "requested" | "live" | "declined" | "closed";
  hostName: string;
  isHost: boolean;
  requestedBy: string | null;
  online: boolean;
  updatedAt: string;
};

type Device = {
  id: string;
  name: string;
  platform: string;
  ownerName: string;
  isMine: boolean;
};

type RoomMeta = {
  id: string;
  title: string;
  folderName: string;
  status: RoomSummary["status"];
  remoteMode: "ask" | "auto-edit";
  hostName: string;
  isHost: boolean;
  online: boolean;
  version: number;
  canSend: boolean;
  canClose: boolean;
};


async function readJson<T>(response: Response): Promise<T & { error?: string }> {
  return (await response.json().catch(() => ({}))) as T & { error?: string };
}


function StatusPill({ status, online }: { status: RoomSummary["status"]; online: boolean }) {
  const [label, tone] =
    status === "requested"
      ? ["Waiting to start", "text-amber-300 border-amber-900/60"]
      : status === "live"
        ? online
          ? ["Live", "text-emerald-300 border-emerald-900/60"]
          : ["Computer offline", "text-[var(--text-muted)] border-[var(--border)]"]
        : status === "declined"
          ? ["Declined", "text-[var(--text-muted)] border-[var(--border)]"]
          : ["Ended", "text-[var(--text-muted)] border-[var(--border)]"];

  return <span className={`shrink-0 rounded-full border px-2 py-0.5 text-[11px] ${tone}`}>{label}</span>;
}


// ------------------------------------------
// THE LIST: SESSIONS AND COMPUTERS
// ------------------------------------------

function RoomList({
  projectId,
  onOpen,
}: {
  projectId: string;
  onOpen: (id: string) => void;
}) {
  const [rooms, setRooms] = useState<RoomSummary[]>([]);
  const [devices, setDevices] = useState<Device[]>([]);
  const [canStart, setCanStart] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [sent, setSent] = useState("");

  const load = useCallback(async () => {
    try {
      const response = await fetch(`/api/projects/${projectId}/code`, { cache: "no-store" });
      const data = await readJson<{ rooms: RoomSummary[]; devices: Device[]; canStart: boolean }>(response);

      if (!response.ok) {
        setError(data.error ?? "Couldn't load shared sessions.");
      } else {
        setError("");
        setRooms(data.rooms ?? []);
        setDevices(data.devices ?? []);
        setCanStart(Boolean(data.canStart));
      }
    } catch {
      setError("You seem to be offline.");
    } finally {
      setLoaded(true);
    }
  }, [projectId]);

  useEffect(() => {
    let alive = true;

    const tick = () => {
      if (alive && document.visibilityState === "visible") void load();
    };

    // The first load, then a light poll: computers come
    // and go, and requests get accepted.
    const first = setTimeout(tick, 0);
    const timer = setInterval(tick, 5_000);

    return () => {
      alive = false;
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [load]);

  const start = async (device: Device) => {
    setBusy(device.id);
    setSent("");
    setError("");

    try {
      const response = await fetch(`/api/projects/${projectId}/code`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ deviceId: device.id, title: title.trim() || undefined }),
      });

      const data = await readJson<{ roomId: string }>(response);

      if (!response.ok) {
        setError(data.error ?? "Couldn't send the request.");
      } else {
        setTitle("");
        setSent(
          device.isMine
            ? "Sent. Open Teamski on that computer to pick the folder."
            : `Sent. ${device.ownerName} picks the folder on their computer, then it shows here as Live.`
        );
        void load();
      }
    } finally {
      setBusy(null);
    }
  };

  const active = rooms.filter((room) => room.status === "live" || room.status === "requested");
  const ended = rooms.filter((room) => room.status === "closed");

  return (
    <div className="space-y-6">
      <p className="text-[13px] leading-relaxed text-[var(--text-muted)]">
        Teamski Code runs on one teammate&apos;s computer, in a folder there. Everyone in the project can watch it
        and send it requests, and the person whose computer it is approves every change the agent makes.
      </p>

      {error && (
        <div className="rounded-lg border border-rose-900/50 bg-rose-950/30 px-3 py-2 text-[12.5px] text-rose-200">
          {error}
        </div>
      )}

      <section>
        <h3 className="mb-2 text-[11px] font-medium uppercase tracking-wider text-[var(--text-faint,var(--text-muted))]">
          Sessions
        </h3>

        {!loaded ? (
          <p className="text-[13px] text-[var(--text-muted)]">Loading…</p>
        ) : active.length === 0 ? (
          <p className="text-[13px] text-[var(--text-muted)]">No shared sessions right now.</p>
        ) : (
          <div className="space-y-1.5">
            {active.map((room) => (
              <button
                key={room.id}
                type="button"
                onClick={() => onOpen(room.id)}
                className="flex w-full items-center gap-3 rounded-lg border border-[var(--border)] bg-[var(--bg-raised)] px-3 py-2.5 text-left transition hover:bg-[var(--bg-hover)]"
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13.5px] text-[var(--text)]">{room.title}</span>
                  <span className="block truncate text-[12px] text-[var(--text-muted)]">
                    {room.status === "requested"
                      ? `Waiting for ${room.isHost ? "you" : room.hostName} to accept${room.requestedBy ? ` · asked by ${room.requestedBy}` : ""}`
                      : `On ${room.isHost ? "your" : `${room.hostName}'s`} computer${room.folderName ? ` · ${room.folderName}` : ""}`}
                  </span>
                </span>
                <StatusPill status={room.status} online={room.online} />
              </button>
            ))}
          </div>
        )}
      </section>

      {canStart && (
        <section>
          <h3 className="mb-2 text-[11px] font-medium uppercase tracking-wider text-[var(--text-faint,var(--text-muted))]">
            Start a session on a computer
          </h3>

          {devices.length === 0 ? (
            <p className="text-[13px] leading-relaxed text-[var(--text-muted)]">
              No one here has Teamski desktop open right now. Whoever&apos;s computer should hold the code opens{" "}
              <a href="/download" className="text-[var(--accent)] hover:underline">
                Teamski for Windows or Mac
              </a>{" "}
              and signs in; their computer shows up here.
            </p>
          ) : (
            <div className="space-y-3">
              <input
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                maxLength={120}
                placeholder="What is it? e.g. Calculator app"
                className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-[13.5px] text-[var(--text)] outline-none focus:border-[var(--accent)]"
              />

              <div className="space-y-1.5">
                {devices.map((device) => (
                  <div
                    key={device.id}
                    className="flex items-center gap-3 rounded-lg border border-[var(--border)] bg-[var(--bg-raised)] px-3 py-2.5"
                  >
                    <span className="h-2 w-2 shrink-0 rounded-full bg-emerald-400" title="Online" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13.5px] text-[var(--text)]">
                        {device.isMine ? "Your computer" : `${device.ownerName}'s computer`}
                      </span>
                      <span className="block truncate text-[12px] text-[var(--text-muted)]">{device.name}</span>
                    </span>
                    <button
                      type="button"
                      disabled={busy !== null}
                      onClick={() => void start(device)}
                      className="shrink-0 rounded-md bg-[var(--accent)] px-3 py-1.5 text-[12.5px] font-medium text-white transition hover:brightness-110 disabled:opacity-50"
                    >
                      {busy === device.id ? "Sending…" : device.isMine ? "Start here" : `Ask ${device.ownerName.split(" ")[0]}`}
                    </button>
                  </div>
                ))}
              </div>

              {sent && <p className="text-[12.5px] text-emerald-300">{sent}</p>}
            </div>
          )}
        </section>
      )}

      {ended.length > 0 && (
        <section>
          <h3 className="mb-2 text-[11px] font-medium uppercase tracking-wider text-[var(--text-faint,var(--text-muted))]">
            Ended this week
          </h3>
          <div className="space-y-1">
            {ended.slice(0, 8).map((room) => (
              <button
                key={room.id}
                type="button"
                onClick={() => onOpen(room.id)}
                className="flex w-full items-center gap-3 rounded-md px-3 py-2 text-left text-[13px] text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)]"
              >
                <span className="min-w-0 flex-1 truncate">{room.title}</span>
                <span className="text-[12px]">{room.hostName}</span>
              </button>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}


// ------------------------------------------
// ONE SESSION, LIVE
// ------------------------------------------

function ToolLine({ item }: { item: Extract<SharedItem, { kind: "tool" }> }) {
  const [open, setOpen] = useState(false);
  const body = item.diff || item.output;

  const dot =
    item.status === "running"
      ? "bg-[var(--accent)] animate-pulse"
      : item.status === "ok"
        ? "bg-emerald-400"
        : item.status === "denied"
          ? "bg-amber-400"
          : "bg-rose-400";

  return (
    <div className="rounded-lg border border-[var(--border)] bg-[var(--bg-raised)]">
      <button
        type="button"
        onClick={() => body && setOpen(!open)}
        className="flex w-full items-center gap-2 px-3 py-2 text-left text-[12.5px]"
      >
        <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${dot}`} />
        <span className="min-w-0 flex-1 truncate font-mono text-[var(--text)]">{item.summary || item.name}</span>
        {item.status === "denied" && <span className="text-[11.5px] text-amber-300">declined</span>}
        {item.note && <span className="text-[11.5px] text-[var(--text-muted)]">{item.note}</span>}
      </button>
      {open && body && (
        <pre className="max-h-80 overflow-auto border-t border-[var(--border)] px-3 py-2 font-mono text-[11.5px] leading-relaxed text-[var(--text-muted)]">
          {body}
        </pre>
      )}
    </div>
  );
}


function RoomView({ roomId, onBack }: { roomId: string; onBack: () => void }) {
  const [meta, setMeta] = useState<RoomMeta | null>(null);
  const [state, setState] = useState<SharedState | null>(null);
  const [error, setError] = useState("");
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [note, setNote] = useState("");
  const version = useRef(-1);
  const scroller = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);

  const load = useCallback(async () => {
    try {
      const response = await fetch(`/api/code/rooms/${roomId}?v=${version.current}`, { cache: "no-store" });
      const data = await readJson<{ room: RoomMeta; state?: SharedState | null; unchanged?: boolean }>(response);

      if (!response.ok) {
        setError(data.error ?? "Couldn't load this session.");
        return;
      }

      setError("");
      setMeta(data.room);

      if (!data.unchanged) {
        version.current = data.room.version;
        setState(data.state ?? null);
      }
    } catch {
      setError("You seem to be offline.");
    }
  }, [roomId]);

  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;

    // Faster while the agent works, slower while idle.
    const tick = async () => {
      if (!alive) return;
      if (document.visibilityState === "visible") await load();
      timer = setTimeout(tick, 1_500);
    };

    void tick();

    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [load]);

  useLayoutEffect(() => {
    const element = scroller.current;
    if (element && pinned.current) element.scrollTop = element.scrollHeight;
  }, [state]);

  const send = async () => {
    const text = draft.trim();
    if (!text || sending) return;

    setSending(true);
    setNote("");

    try {
      const response = await fetch(`/api/code/rooms/${roomId}/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text }),
      });

      const data = await readJson<{ ok: boolean }>(response);

      if (!response.ok) {
        setNote(data.error ?? "Couldn't send it.");
      } else {
        setDraft("");
        pinned.current = true;
        setNote(meta && !meta.isHost ? `Sent. ${meta.hostName} approves each change on their computer.` : "Sent.");
      }
    } finally {
      setSending(false);
    }
  };

  const end = async () => {
    if (!window.confirm("End sharing for everyone? The session stays on the host's computer.")) return;

    await fetch(`/api/code/rooms/${roomId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ close: true }),
    });

    void load();
  };

  const live = meta?.status === "live";

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center gap-3 border-b border-[var(--border)] px-5 py-3">
        <button
          type="button"
          onClick={onBack}
          className="rounded-md px-2 py-1 text-[12.5px] text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]"
        >
          ← All sessions
        </button>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[14px] text-[var(--text)]">{meta?.title ?? "Loading…"}</span>
          {meta && (
            <span className="block truncate text-[12px] text-[var(--text-muted)]">
              On {meta.isHost ? "your" : `${meta.hostName}'s`} computer
              {meta.folderName ? ` · ${meta.folderName}` : ""}
              {state?.model ? ` · ${state.model.split("::").pop()}` : ""}
            </span>
          )}
        </span>
        {meta && <StatusPill status={meta.status} online={meta.online} />}
        {meta?.canClose && (meta.status === "live" || meta.status === "requested") && (
          <button
            type="button"
            onClick={() => void end()}
            className="rounded-md px-2 py-1 text-[12px] text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-rose-300"
          >
            End sharing
          </button>
        )}
      </div>

      <div
        ref={scroller}
        onScroll={(event) => {
          const element = event.currentTarget;
          pinned.current = element.scrollHeight - element.scrollTop - element.clientHeight < 80;
        }}
        className="min-h-0 flex-1 overflow-y-auto px-5 py-4"
      >
        <div className="mx-auto max-w-3xl space-y-3">
          {error && (
            <div className="rounded-lg border border-rose-900/50 bg-rose-950/30 px-3 py-2 text-[12.5px] text-rose-200">
              {error}
            </div>
          )}

          {meta?.status === "requested" && (
            <p className="text-[13px] text-[var(--text-muted)]">
              Waiting for {meta.isHost ? "you" : meta.hostName} to accept in Teamski desktop and pick the folder.
            </p>
          )}

          {meta && meta.status === "live" && !state?.items.length && (
            <p className="text-[13px] text-[var(--text-muted)]">
              Nothing yet. Send the first request below: what should the agent build or fix?
            </p>
          )}

          {state?.items.map((item, index) => {
            switch (item.kind) {
              case "user":
                return (
                  <div key={index} className="flex flex-col items-end gap-1">
                    <span className="text-[11.5px] text-[var(--text-muted)]">{item.author ?? meta?.hostName ?? "Host"}</span>
                    <div className="max-w-[85%] whitespace-pre-wrap rounded-xl bg-[var(--bg-raised)] px-3.5 py-2 text-[13.5px] text-[var(--text)]">
                      {item.text}
                    </div>
                  </div>
                );
              case "assistant":
                return (
                  <div key={index} className="text-[13.5px]">
                    <Markdown content={item.text} />
                  </div>
                );
              case "tool":
                return <ToolLine key={index} item={item} />;
              case "notice":
                return (
                  <div
                    key={index}
                    className={`rounded-lg border px-3 py-2 text-[12.5px] ${
                      item.tone === "error"
                        ? "border-rose-900/50 bg-rose-950/30 text-rose-200"
                        : "border-[var(--border)] text-[var(--text-muted)]"
                    }`}
                  >
                    {item.text}
                  </div>
                );
            }
          })}

          {state?.running && !state.approval && live && meta?.online && (
            <p className="flex items-center gap-2 text-[12.5px] text-[var(--text-muted)]">
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[var(--accent)]" /> Working…
            </p>
          )}
        </div>
      </div>

      <div className="border-t border-[var(--border)] px-5 py-3">
        <div className="mx-auto max-w-3xl space-y-2">
          {state?.todos && state.todos.length > 0 && (
            <div className="rounded-lg border border-[var(--border)] px-3 py-2 text-[12.5px]">
              {state.todos.map((todo, index) => (
                <div
                  key={index}
                  className={
                    todo.status === "completed"
                      ? "text-[var(--text-muted)] line-through"
                      : todo.status === "in_progress"
                        ? "text-[var(--text)]"
                        : "text-[var(--text-muted)]"
                  }
                >
                  {todo.status === "completed" ? "✓" : todo.status === "in_progress" ? "▸" : "○"} {todo.content}
                </div>
              ))}
            </div>
          )}

          {state?.approval && live && (
            <div className="rounded-lg border border-amber-900/60 bg-amber-950/20 px-3 py-2">
              <p className="text-[12.5px] text-amber-200">
                Waiting for {meta?.isHost ? "you (in Teamski desktop)" : meta?.hostName} to approve:{" "}
                <span className="font-mono">{state.approval.title}</span>
                {state.approval.askedBy ? ` · for ${state.approval.askedBy}` : ""}
              </p>
              {state.approval.detail && (
                <pre className="mt-2 max-h-56 overflow-auto font-mono text-[11.5px] leading-relaxed text-[var(--text-muted)]">
                  {state.approval.detail}
                </pre>
              )}
            </div>
          )}

          {state?.queued && state.queued.length > 0 && (
            <p className="text-[12px] text-[var(--text-muted)]">
              Up next: {state.queued.map((entry) => `${entry.author}: "${entry.text.slice(0, 60)}"`).join(" · ")}
            </p>
          )}

          {meta?.canSend ? (
            <>
              <div className="flex items-end gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg-raised)] px-3 py-2 focus-within:border-[var(--accent)]">
                <textarea
                  value={draft}
                  rows={1}
                  disabled={!meta.online}
                  onChange={(event) => setDraft(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                      event.preventDefault();
                      void send();
                    }
                  }}
                  placeholder={
                    meta.online
                      ? `Ask the agent on ${meta.isHost ? "your" : `${meta.hostName}'s`} computer to build, fix or explain something`
                      : "The computer running this session is offline"
                  }
                  className="max-h-40 min-h-[24px] flex-1 resize-none bg-transparent text-[13.5px] text-[var(--text)] outline-none placeholder:text-[var(--text-muted)]"
                />
                <button
                  type="button"
                  onClick={() => void send()}
                  disabled={!draft.trim() || sending || !meta.online}
                  className="rounded-lg bg-[var(--accent)] p-1.5 text-white transition hover:brightness-110 disabled:opacity-40"
                  aria-label="Send"
                >
                  <ArrowUp className="h-4 w-4" />
                </button>
              </div>
              {note && <p className="text-[12px] text-[var(--text-muted)]">{note}</p>}
            </>
          ) : meta && meta.status === "live" ? (
            <p className="text-center text-[12.5px] text-[var(--text-muted)]">You can watch this session, but viewers can&apos;t send requests.</p>
          ) : null}
        </div>
      </div>
    </div>
  );
}


// ------------------------------------------
// THE PANEL
// ------------------------------------------

export default function CodePanel({
  open,
  projectId,
  projectName,
  onClose,
}: {
  open: boolean;
  projectId: string | null;
  projectName: string | null;
  onClose: () => void;
}) {
  const [roomId, setRoomId] = useState<string | null>(null);

  // A different project starts at its own list.
  const [shownFor, setShownFor] = useState(projectId);

  if (shownFor !== projectId) {
    setShownFor(projectId);
    setRoomId(null);
  }

  useEffect(() => {
    if (!open) return;

    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };

    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open || !projectId) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-stretch justify-center bg-black/50 p-0 md:p-6" onClick={onClose}>
      <div
        role="dialog"
        aria-label="Teamski Code"
        onClick={(event) => event.stopPropagation()}
        className="flex h-full w-full max-w-4xl flex-col overflow-hidden border border-[var(--border)] bg-[var(--bg)] md:rounded-2xl"
      >
        {roomId ? (
          <RoomView roomId={roomId} onBack={() => setRoomId(null)} />
        ) : (
          <>
            <div className="flex items-center gap-3 border-b border-[var(--border)] px-5 py-3">
              <span className="min-w-0 flex-1">
                <span className="block text-[14px] text-[var(--text)]">Teamski Code</span>
                <span className="block truncate text-[12px] text-[var(--text-muted)]">{projectName}</span>
              </span>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close"
                className="rounded-md p-1.5 text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]"
              >
                <Close className="h-4 w-4" />
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5">
              <RoomList projectId={projectId} onOpen={setRoomId} />
            </div>
          </>
        )}
      </div>
    </div>
  );
}
