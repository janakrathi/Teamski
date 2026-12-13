"use client";

import { useEffect, useRef, useState } from "react";


// ==========================================
// BRING YOUR OWN FREE KEY
// ==========================================
//
// Out of the box Teamski answers on the models its own
// server runs - private, but slow. Teamski hands out no
// hosted models of its own, so a person's own free key
// is how they get fast, capable ones: Gemini (Google AI
// Studio) or Groq. Both take about two minutes and no
// card.
//
// Shown when someone sends their first message (the
// chat sends "teamski:message-sent"), once, and only if
// they have neither key. Dismissing it or connecting
// means it does not come back; the built-in models keep
// working either way.
//

const DISMISS_KEY = "ownKeyPromptDismissed";

type Service = "google" | "groq";

const SERVICES: Record<
  Service,
  {
    name: string;
    url: string;
    open: string;
    steps: string[];
    prefix: string;
    gets: string;
  }
> = {
  google: {
    name: "Gemini",
    url: "https://aistudio.google.com/apikey",
    open: "Open Google AI Studio",
    steps: [
      "Sign in with any Google account.",
      "Click “Create API key” and copy it (it starts with AIza).",
    ],
    prefix: "AIza…",
    gets: "Gemini Flash: fast, smart, and it reads pictures.",
  },
  groq: {
    name: "Groq",
    url: "https://console.groq.com/keys",
    open: "Open Groq",
    steps: [
      "Sign in with Google or email.",
      "Click “Create API Key” and copy it (it starts with gsk_).",
    ],
    prefix: "gsk_…",
    gets: "GPT-OSS 120B and Qwen 3.8 27B: very fast open models.",
  },
};


export default function ConnectGroq({
  enabled,
}: {
  // The parent turns this on once the person has a
  // project to talk in.
  enabled: boolean;
}) {
  const [show, setShow] = useState(false);
  const [service, setService] = useState<Service>("google");
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);

  // Asked once per page load at most.
  const checked = useRef(false);

  useEffect(() => {
    if (!enabled) {
      return;
    }

    const onSent = async () => {
      if (checked.current) {
        return;
      }

      checked.current = true;

      try {
        if (localStorage.getItem(DISMISS_KEY) === "1") {
          return;
        }
      } catch {
        // No storage: let the key check decide.
      }

      // Already brought a free key? Nothing to ask.
      try {
        const response = await fetch("/api/models/keys", { cache: "no-store" });

        const data = await response.json();

        const connected = (data.connected as { service: string }[] | undefined) ?? [];

        const hasFreeKey = connected.some(
          (entry) => entry.service === "groq" || entry.service === "google"
        );

        if (!hasFreeKey) {
          setShow(true);
        }
      } catch {
        // If we cannot tell, do not nag.
      }
    };

    window.addEventListener("teamski:message-sent", onSent);

    return () => window.removeEventListener("teamski:message-sent", onSent);
  }, [enabled]);


  function dismiss() {
    try {
      localStorage.setItem(DISMISS_KEY, "1");
    } catch {
      // Fine - it just may ask again next time.
    }

    setShow(false);
  }


  async function connect() {
    const value = key.trim();

    if (!value || busy) {
      return;
    }

    setBusy(true);
    setError("");

    try {
      const response = await fetch("/api/models/keys", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ service, key: value }),
      });

      const data = await response.json();

      if (!response.ok) {
        setError(data.error || `That key did not work. Copy it again from ${SERVICES[service].name}.`);
        return;
      }

      try {
        localStorage.setItem(DISMISS_KEY, "1");
      } catch {
        // Fine.
      }

      setDone(true);
    } catch {
      setError("Could not reach the server. Try again in a moment.");
    } finally {
      setBusy(false);
    }
  }


  if (!show) {
    return null;
  }

  const chosen = SERVICES[service];

  return (
    <div className="t-overlay fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="own-key-title"
        className="t-modal max-h-[90vh] w-full max-w-[440px] overflow-y-auto rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-panel)] p-6 shadow-2xl shadow-black/50"
      >
        {done ? (
          <>
            <h2 id="own-key-title" className="text-[18px] font-semibold text-[var(--text)]">
              Connected ⚡
            </h2>

            <p className="mt-2 text-[13.5px] leading-relaxed text-[var(--text-muted)]">
              Your AI now runs on your own free {chosen.name} key: faster, and on your own daily
              limit.
            </p>

            <button
              type="button"
              onClick={() => {
                setShow(false);
                // Reload so the model list picks up the
                // new key cleanly.
                window.location.reload();
              }}
              className="mt-5 w-full rounded-lg bg-[var(--accent)] px-4 py-2 text-[13.5px] font-medium text-[var(--bg)] transition hover:opacity-90"
            >
              Done
            </button>
          </>
        ) : (
          <>
            <h2 id="own-key-title" className="text-[18px] font-semibold text-[var(--text)]">
              Get faster answers, free
            </h2>

            <p className="mt-2 text-[13.5px] leading-relaxed text-[var(--text-muted)]">
              Teamski&apos;s built-in models run on our own server, so they can be slow. We
              suggest bringing your own free key from Gemini or Groq. It takes about two minutes
              and needs no card.
            </p>

            {/* Gemini or Groq */}
            <div role="tablist" aria-label="Which free key" className="mt-4 grid grid-cols-2 gap-1 rounded-lg bg-[var(--bg-raised)] p-1">
              {(Object.keys(SERVICES) as Service[]).map((id) => (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={service === id}
                  disabled={busy}
                  onClick={() => {
                    setService(id);
                    setError("");
                  }}
                  className={`rounded-md px-3 py-1.5 text-[12.5px] font-medium transition ${
                    service === id
                      ? "bg-[var(--bg-hover)] text-[var(--text)]"
                      : "text-[var(--text-faint)] hover:text-[var(--text-muted)]"
                  }`}
                >
                  {SERVICES[id].name}
                  {id === "google" && (
                    <span className="ml-1.5 text-[10.5px] font-normal text-[var(--text-faint)]">
                      recommended
                    </span>
                  )}
                </button>
              ))}
            </div>

            <p className="mt-2 text-[11.5px] leading-relaxed text-[var(--text-faint)]">
              {chosen.gets}
            </p>

            <ol className="mt-4 space-y-3">
              <li className="flex gap-2.5">
                <Step n={1} />

                <div className="min-w-0 flex-1">
                  <p className="text-[13px] text-[var(--text)]">Get your free {chosen.name} key</p>

                  <ul className="mt-0.5 space-y-0.5 text-[11.5px] leading-relaxed text-[var(--text-faint)]">
                    {chosen.steps.map((step) => (
                      <li key={step}>{step}</li>
                    ))}
                  </ul>

                  <a
                    href={chosen.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mt-2 inline-flex items-center gap-1 rounded-lg border border-[var(--border-strong)] px-3 py-1.5 text-[12.5px] font-medium text-[var(--text)] transition hover:bg-[var(--bg-hover)]"
                  >
                    {chosen.open}
                    <span aria-hidden="true">↗</span>
                  </a>
                </div>
              </li>

              <li className="flex gap-2.5">
                <Step n={2} />

                <div className="min-w-0 flex-1">
                  <p className="text-[13px] text-[var(--text)]">Paste it here</p>

                  <input
                    type="text"
                    value={key}
                    disabled={busy}
                    onChange={(event) => setKey(event.target.value)}
                    placeholder={chosen.prefix}
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    aria-label={`Your ${chosen.name} key`}
                    className="mt-1.5 w-full rounded-lg border border-[var(--border)] bg-[var(--bg-raised)] px-3 py-2 font-mono text-[12.5px] text-[var(--text)] outline-none transition placeholder:text-[var(--text-faint)] focus:border-[var(--border-strong)]"
                  />
                </div>
              </li>
            </ol>

            {error && (
              <p className="mt-3 rounded-lg border border-red-900/40 bg-red-950/20 px-3 py-2 text-[12px] leading-relaxed text-red-200">
                {error}
              </p>
            )}

            <button
              type="button"
              disabled={busy || !key.trim()}
              onClick={connect}
              className="mt-4 w-full rounded-lg bg-[var(--accent)] px-4 py-2 text-[13.5px] font-medium text-[var(--bg)] transition hover:opacity-90 disabled:opacity-40"
            >
              {busy ? "Connecting…" : `Connect ${chosen.name}`}
            </button>

            <p className="mt-2 text-center text-[11px] leading-relaxed text-[var(--text-faint)]">
              You can add the other one later in Agent settings → AI.
            </p>

            <button
              type="button"
              onClick={dismiss}
              className="mt-1 w-full rounded-lg px-4 py-2 text-[12.5px] text-[var(--text-faint)] transition hover:text-[var(--text-muted)]"
            >
              Maybe later, keep the built-in models
            </button>
          </>
        )}
      </div>
    </div>
  );
}


function Step({ n }: { n: number }) {
  return (
    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[var(--bg-raised)] text-[11px] font-semibold text-[var(--text-muted)]">
      {n}
    </span>
  );
}
