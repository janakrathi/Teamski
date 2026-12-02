import { useEffect, useState } from "react";

import type { AppState, CodeRequest, RemoteMode, SessionView } from "../shared/types.ts";
import { api } from "./api.ts";
import { useOutside } from "./parts.tsx";

// ==========================================
// SHARING A SESSION WITH A TEAMSKI PROJECT
// ==========================================
//
// The code and the agent stay on this computer.
// Teammates in the project watch the session and send
// it requests from teamski.in; every change the agent
// makes for them is approved here.
//

function message(cause: unknown) {
  return ((cause as Error)?.message ?? "Something went wrong.").replace(/^Error invoking remote method '[^']+': (Error: )?/, "");
}

const REMOTE_MODES: { id: RemoteMode; label: string; desc: string }[] = [
  { id: "ask", label: "Ask me before every change", desc: "Each edit and command from a teammate's request waits for you." },
  { id: "auto-edit", label: "Edits go ahead, commands ask me", desc: "File edits for teammates go ahead; every command still waits for you." },
];


export function ShareDialog({
  session,
  onClose,
  onShared,
}: {
  session: SessionView;
  onClose: () => void;
  onShared: (view: SessionView) => void;
}) {
  const [projects, setProjects] = useState<{ id: string; name: string }[] | null>(null);
  const [projectId, setProjectId] = useState("");
  const [mode, setMode] = useState<RemoteMode>("ask");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void api()
      .shareProjects()
      .then((result) => {
        setProjects(result.projects);
        setProjectId(result.projects[0]?.id ?? "");
        if (result.error) setError(result.error);
      });
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const share = async () => {
    if (!projectId) return;
    setBusy(true);
    setError("");

    try {
      onShared(await api().share(session.id, projectId, mode));
      onClose();
    } catch (cause) {
      setError(message(cause));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="overlay" onClick={onClose}>
      <div className="modal" onClick={(event) => event.stopPropagation()}>
        <h2>Share with a Teamski project</h2>
        <p className="lead">
          Everyone in the project can watch this session on teamski.in and send the agent requests. The code, the agent
          and your keys stay on this computer, and you approve every change it makes for them here.
        </p>

        <h3>Project</h3>
        {projects === null ? (
          <p className="muted">Loading your projects…</p>
        ) : projects.length === 0 ? (
          <p className="muted">
            You don&apos;t have a project where you can use the agent yet. Create one in the Workspace tab first.
          </p>
        ) : (
          <select className="select" value={projectId} onChange={(event) => setProjectId(event.target.value)}>
            {projects.map((project) => (
              <option key={project.id} value={project.id}>
                {project.name}
              </option>
            ))}
          </select>
        )}

        <h3>Teammates&apos; requests</h3>
        <div className="choices">
          {REMOTE_MODES.map((entry) => (
            <label key={entry.id} className={`choice ${mode === entry.id ? "on" : ""}`}>
              <input type="radio" name="remote-mode" checked={mode === entry.id} onChange={() => setMode(entry.id)} />
              <span>
                {entry.label}
                <span className="desc">{entry.desc}</span>
              </span>
            </label>
          ))}
        </div>

        <p className="muted small">
          Teammates see this session&apos;s conversation so far, the changes and command output, and the folder&apos;s
          name ({session.folder.split(/[\\/]/).filter(Boolean).pop()}), not where it is on your computer. Your own
          permission mode still applies, and teammates&apos; requests never run in Full auto.
        </p>

        {error && <div className="notice error">{error}</div>}

        <div className="modal-actions">
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" disabled={!projectId || busy} onClick={() => void share()}>
            {busy ? "Sharing…" : "Share"}
          </button>
        </div>
      </div>
    </div>
  );
}


// The topbar control: Share, or the shared state with
// its settings.
export function ShareControl({
  session,
  onShare,
  onView,
}: {
  session: SessionView;
  onShare: () => void;
  onView: (view: SessionView) => void;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const ref = useOutside(() => setOpen(false));
  const shared = session.shared;

  if (!shared) {
    return (
      <button className="btn ghost" onClick={onShare} title="Share this session with a Teamski project">
        Share
      </button>
    );
  }

  const live = shared.status === "live";

  return (
    <div className="menu-wrap" ref={ref}>
      <button
        className="btn ghost shared-pill"
        onClick={() => setOpen(!open)}
        title={shared.error ?? `Shared with ${shared.projectName}`}
      >
        <span className={`dot ${live ? "live" : "waiting"}`} />
        {shared.projectName}
      </button>

      {open && (
        <div className="menu down share-menu">
          <div className="share-status">
            {live ? `Shared with ${shared.projectName}. Teammates can watch and send requests.` : shared.error ?? "Connecting to teamski.in…"}
          </div>
          <div className="share-label">Teammates&apos; requests</div>
          {REMOTE_MODES.map((entry) => (
            <button
              key={entry.id}
              className={`item ${shared.remoteMode === entry.id ? "on" : ""}`}
              onClick={async () => {
                const view = await api().setRemoteMode(session.id, entry.id);
                if (view) onView(view);
                setOpen(false);
              }}
            >
              <span>
                {entry.label}
                <span className="desc">{entry.desc}</span>
              </span>
            </button>
          ))}
          <button
            className="item danger"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              const view = await api().unshare(session.id);
              setBusy(false);
              setOpen(false);
              if (view) onView(view);
            }}
          >
            <span>{busy ? "Stopping…" : "Stop sharing"}</span>
          </button>
        </div>
      )}
    </div>
  );
}


// Teammates asking to start a session on this computer.
export function Requests({
  state,
  onOpened,
  onState,
}: {
  state: AppState;
  onOpened: (view: SessionView) => void;
  onState: (state: AppState) => void;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");

  if (!state.requests.length) return null;

  const accept = async (request: CodeRequest) => {
    setBusy(request.roomId);
    setError("");

    try {
      const view = await api().acceptRequest(request.roomId);
      if (view) onOpened(view);
      onState(await api().getState());
    } catch (cause) {
      setError(message(cause));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="requests">
      {state.requests.map((request) => (
        <div key={request.roomId} className="request">
          <div style={{ flex: 1, minWidth: 0 }}>
            <strong>
              {request.requestedBy} wants to start &ldquo;{request.title}&rdquo; on this computer
            </strong>
            <p>
              In {request.projectName}. You pick the folder; the code stays here and you approve every change the agent
              makes.
            </p>
          </div>
          <button className="btn primary" disabled={busy !== null} onClick={() => void accept(request)}>
            {busy === request.roomId ? "Starting…" : "Choose folder"}
          </button>
          <button
            className="btn"
            disabled={busy !== null}
            onClick={async () => onState(await api().declineRequest(request.roomId))}
          >
            Decline
          </button>
        </div>
      ))}
      {error && <div className="notice error">{error}</div>}
    </div>
  );
}
