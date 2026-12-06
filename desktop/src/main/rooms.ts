import os from "node:os";

import type { CodeRequest, RemoteMode, SharedLink, UiItem } from "../shared/types.ts";
import type { Session } from "./agent.ts";

// ==========================================
// SHARED SESSIONS
// ==========================================
//
// A session can be shared with a Teamski project. The
// code, the agent and the model keys stay here; this
// computer is the host. teamski.in only relays:
//
//   - this computer checks in every half minute, so
//     teammates can see it's online and ask to start a
//     session on it (the person here accepts and picks
//     the folder, or declines);
//   - each shared session sends what changed about once
//     a second and picks up teammates' requests, which
//     the agent works through one at a time.
//
// Every change the agent makes for a teammate is
// approved here, on this computer (agent.ts asks with
// the stricter of the person's own mode and the
// session's remote mode, never full-auto). What is
// sent: the transcript (minus the model's reasoning),
// the task list and what's waiting for approval. Only
// the folder's name, never its path.
//

const CHECK_IN_MS = 30_000;
const SYNC_MS = 1_200;
const MAX_ITEMS = 200;

export type TeamskiResponse = { ok: boolean; status: number; data: Record<string, unknown> };

export type RoomsDeps = {
  // A call to teamski.in as the signed-in person.
  request: (pathname: string, body?: unknown) => Promise<TeamskiResponse>;
  signedIn: () => boolean;
  deviceKey: () => string;
  version: string;
  // The app's state changed (requests).
  changed: () => void;
  // A session's sharing status changed.
  refresh: (session: Session) => void;
};

function cut(text: string | undefined, max: number) {
  if (!text) return undefined;
  return text.length > max ? `${text.slice(0, max)}\n…` : text;
}

// What teammates see of a session.
export function snapshot(session: Session) {
  const view = session.view();

  const items = view.items
    .filter((item): item is Exclude<UiItem, { kind: "thinking" }> => item.kind !== "thinking")
    .slice(-MAX_ITEMS)
    .map((item) =>
      item.kind === "tool"
        ? {
            kind: "tool",
            name: item.name,
            summary: item.summary,
            status: item.status,
            note: item.note,
            output: cut(item.output, 4_000),
            diff: cut(item.diff, 12_000),
          }
        : item.kind === "user"
          ? { kind: "user", text: cut(item.text, 20_000), author: item.author }
          : item.kind === "assistant"
            ? { kind: "assistant", text: cut(item.text, 40_000) }
            : { kind: "notice", text: item.text, tone: item.tone }
    );

  return {
    title: view.title,
    model: view.model,
    running: view.running,
    items,
    todos: view.todos,
    approval: view.approval
      ? {
          title: view.approval.title,
          detail: cut(view.approval.detail, 12_000),
          detailKind: view.approval.detailKind,
          askedBy: view.approval.askedBy,
        }
      : null,
    queued: view.queued,
  };
}

export function deviceName() {
  const kind = process.platform === "darwin" ? "Mac" : process.platform === "win32" ? "Windows" : "Linux";
  return `${kind} · ${os.hostname()}`.slice(0, 60);
}

function folderBase(folder: string) {
  const parts = folder.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] ?? "";
}

function errorOf(response: TeamskiResponse, fallback: string) {
  return typeof response.data.error === "string" ? response.data.error : fallback;
}


class Link {
  status: SharedLink["status"] = "connecting";
  error?: string;

  private timer: ReturnType<typeof setTimeout> | null = null;
  private lastSent = "";
  private failures = 0;
  private stopped = false;
  private pendingMode: RemoteMode | null = null;

  private rooms: Rooms;
  readonly session: Session;

  constructor(rooms: Rooms, session: Session) {
    this.rooms = rooms;
    this.session = session;
  }

  start() {
    this.schedule(0);
  }

  stop() {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
  }

  setMode(mode: RemoteMode) {
    this.pendingMode = mode;
    this.schedule(0);
  }

  private schedule(ms: number) {
    if (this.stopped) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.tick(), ms);
  }

  private setStatus(status: SharedLink["status"], error?: string) {
    if (status !== this.status || error !== this.error) {
      this.status = status;
      this.error = error;
      this.rooms.deps.refresh(this.session);
    }
  }

  private async tick() {
    this.timer = null;
    if (this.stopped) return;

    const shared = this.session.data.shared;

    if (!shared) {
      this.rooms.forget(this.session.data.id);
      return;
    }

    if (!this.rooms.deps.signedIn()) {
      this.setStatus("connecting", "Sign in to Teamski to keep sharing.");
      this.schedule(5_000);
      return;
    }

    const deviceId = this.rooms.deviceId ?? (await this.rooms.checkIn());

    if (!deviceId) {
      this.setStatus("connecting", "Can't reach teamski.in.");
      this.schedule(5_000);
      return;
    }

    const state = snapshot(this.session);
    const json = JSON.stringify(state);
    const mode = this.pendingMode;

    let response: TeamskiResponse;

    try {
      response = await this.rooms.deps.request(`/api/code/rooms/${shared.roomId}/host`, {
        deviceId,
        after: shared.after,
        ...(json !== this.lastSent ? { state } : {}),
        ...(mode ? { remoteMode: mode } : {}),
      });
    } catch {
      response = { ok: false, status: 0, data: {} };
    }

    if (this.stopped) return;

    if (!response.ok) {
      if (response.status === 404 || response.status === 403) {
        this.rooms.end(this.session, "Sharing ended: this session isn't shared with the project any more.");
        return;
      }

      this.failures++;
      this.setStatus("connecting", response.status === 0 ? "Can't reach teamski.in. Retrying…" : errorOf(response, "teamski.in had a problem. Retrying…"));
      this.schedule(Math.min(10_000, SYNC_MS * 2 ** this.failures));
      return;
    }

    this.failures = 0;
    this.lastSent = json;
    if (mode && this.pendingMode === mode) this.pendingMode = null;

    const status = response.data.status;

    if (status === "closed" || status === "declined") {
      this.rooms.end(this.session, "Sharing ended from the project.");
      return;
    }

    this.setStatus("live");

    const messages = Array.isArray(response.data.messages)
      ? (response.data.messages as { id: number; author: string; text: string }[])
      : [];

    if (messages.length) {
      const after = Math.max(shared.after, ...messages.map((message) => Number(message.id) || 0));
      this.session.setShared({ ...shared, after });

      for (const message of messages) {
        if (typeof message.text === "string" && message.text.trim()) {
          this.session.sendRemote(message.text, typeof message.author === "string" ? message.author : "A teammate");
        }
      }
    }

    this.schedule(messages.length ? 300 : SYNC_MS);
  }
}


export class Rooms {
  deviceId: string | null = null;
  requests: CodeRequest[] = [];

  private links = new Map<string, Link>();
  private projectIds = new Map<string, string>();
  private checkTimer: ReturnType<typeof setInterval> | null = null;
  private checking: Promise<string | null> | null = null;

  readonly deps: RoomsDeps;

  constructor(deps: RoomsDeps) {
    this.deps = deps;
  }

  start() {
    void this.checkIn();
    this.checkTimer = setInterval(() => void this.checkIn(), CHECK_IN_MS);
  }

  stopAll() {
    if (this.checkTimer) clearInterval(this.checkTimer);
    for (const link of this.links.values()) link.stop();
    this.links.clear();
  }

  // Tell teamski.in this computer is here; learn what
  // teammates asked to start on it.
  checkIn(): Promise<string | null> {
    if (this.checking) return this.checking;

    const run = (async () => {
      try {
        if (!this.deps.signedIn()) {
          if (this.requests.length) {
            this.requests = [];
            this.deps.changed();
          }
          return null;
        }

        const response = await this.deps.request("/api/code/devices", {
          deviceKey: this.deps.deviceKey(),
          name: deviceName(),
          platform: process.platform,
          version: this.deps.version,
        });

        if (!response.ok) return this.deviceId;

        this.deviceId = typeof response.data.deviceId === "string" ? response.data.deviceId : this.deviceId;

        const raw = Array.isArray(response.data.requests)
          ? (response.data.requests as (CodeRequest & { projectId: string })[])
          : [];

        for (const request of raw) this.projectIds.set(request.roomId, request.projectId);

        const requests: CodeRequest[] = raw.map((request) => ({
          roomId: request.roomId,
          projectName: request.projectName,
          requestedBy: request.requestedBy,
          title: request.title,
          createdAt: request.createdAt,
        }));

        if (JSON.stringify(requests) !== JSON.stringify(this.requests)) {
          this.requests = requests;
          this.deps.changed();
        }

        return this.deviceId;
      } catch {
        return this.deviceId;
      }
    })();

    // Cleared once it has settled - after it's been
    // stored, even when it finished straight away
    // (signed out), so the next check-in isn't stuck.
    this.checking = run;
    void run.finally(() => {
      if (this.checking === run) this.checking = null;
    });

    return run;
  }

  // Keep a shared session in sync (on open, and when
  // the app starts with one).
  link(session: Session) {
    if (!session.data.shared || this.links.has(session.data.id)) return;

    const link = new Link(this, session);
    this.links.set(session.data.id, link);
    link.start();
  }

  forget(sessionId: string) {
    this.links.get(sessionId)?.stop();
    this.links.delete(sessionId);
  }

  status(session: Session): SharedLink | null {
    const shared = session.data.shared;
    if (!shared) return null;

    const link = this.links.get(session.data.id);

    return {
      roomId: shared.roomId,
      projectId: shared.projectId,
      projectName: shared.projectName,
      remoteMode: shared.remoteMode,
      status: link?.status ?? "connecting",
      ...(link?.error ? { error: link.error } : {}),
    };
  }

  // Sharing is over: stop syncing, drop teammates'
  // waiting requests, say so in the session.
  end(session: Session, note: string) {
    this.forget(session.data.id);
    session.setShared(undefined, note);
    this.deps.refresh(session);
    this.deps.changed();
  }

  async projects(): Promise<{ projects: { id: string; name: string }[]; error?: string }> {
    try {
      const response = await this.deps.request("/api/code/rooms");

      if (!response.ok) return { projects: [], error: errorOf(response, "Couldn't load your projects.") };

      const projects = Array.isArray(response.data.projects) ? (response.data.projects as { id: string; name: string }[]) : [];
      return { projects };
    } catch {
      return { projects: [], error: "Can't reach teamski.in." };
    }
  }

  async share(session: Session, project: { id: string; name: string }, remoteMode: RemoteMode) {
    if (session.data.shared) return;

    const deviceId = this.deviceId ?? (await this.checkIn());
    if (!deviceId) throw new Error("Can't reach teamski.in. Check your connection and that you're signed in.");

    const response = await this.deps.request("/api/code/rooms", {
      projectId: project.id,
      deviceId,
      title: session.data.title === "New session" ? folderBase(session.data.folder) : session.data.title,
      folder: folderBase(session.data.folder),
      remoteMode,
    });

    if (!response.ok || typeof response.data.roomId !== "string") {
      throw new Error(errorOf(response, "Couldn't share the session."));
    }

    session.setShared(
      { roomId: response.data.roomId, projectId: project.id, projectName: project.name, remoteMode, after: 0 },
      `Shared with ${project.name}. Teammates there can watch and send requests; you approve every change here.`
    );

    this.link(session);
    this.deps.changed();
  }

  async unshare(session: Session) {
    const shared = session.data.shared;
    if (!shared) return;

    const deviceId = this.deviceId ?? (await this.checkIn());

    if (deviceId) {
      await this.deps
        .request(`/api/code/rooms/${shared.roomId}/host`, { deviceId, close: true })
        .catch(() => undefined);
    }

    this.end(session, `Stopped sharing with ${shared.projectName}.`);
  }

  setRemoteMode(session: Session, mode: RemoteMode) {
    const shared = session.data.shared;
    if (!shared) return;

    session.setShared({ ...shared, remoteMode: mode });
    this.links.get(session.data.id)?.setMode(mode);
  }

  // A teammate's request to start here, accepted: the
  // session (already made, in the folder the person
  // picked) joins the project.
  async accept(roomId: string, session: Session) {
    const request = this.requests.find((entry) => entry.roomId === roomId);
    const projectId = this.projectIds.get(roomId);

    if (!request || !projectId) throw new Error("That request is gone.");

    const deviceId = this.deviceId ?? (await this.checkIn());
    if (!deviceId) throw new Error("Can't reach teamski.in.");

    const response = await this.deps.request(`/api/code/rooms/${roomId}/host`, {
      deviceId,
      accept: { folder: folderBase(session.data.folder), title: request.title },
    });

    if (!response.ok || response.data.status !== "live") {
      throw new Error(response.ok ? "That request was withdrawn." : errorOf(response, "Couldn't start the session."));
    }

    session.setShared(
      { roomId, projectId, projectName: request.projectName, remoteMode: "ask", after: 0 },
      `${request.requestedBy} asked for this session in ${request.projectName}. Teammates there can watch and send requests; you approve every change here.`
    );

    this.requests = this.requests.filter((entry) => entry.roomId !== roomId);
    this.link(session);
    this.deps.changed();
  }

  async decline(roomId: string) {
    const deviceId = this.deviceId ?? (await this.checkIn());

    if (deviceId) {
      await this.deps.request(`/api/code/rooms/${roomId}/host`, { deviceId, decline: true }).catch(() => undefined);
    }

    this.requests = this.requests.filter((entry) => entry.roomId !== roomId);
    this.deps.changed();
  }
}
