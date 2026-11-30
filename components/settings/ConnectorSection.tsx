"use client";

import { useEffect, useState } from "react";


// ==========================================
// USE TEAMSKI FROM CLAUDE
// ==========================================
//
// The other direction from "Apps": instead of Teamski's
// agent reaching into other apps, your own AI (Claude,
// or anything that speaks MCP) reaches into one Teamski
// project - its shared memory and files. Shows the
// address to paste, and every app you have connected,
// with a way to cut each one off.
//

type Grant = {
  id: string;
  projectName: string;
  app: string;
  createdAt: string;
  lastUsedAt: string | null;
};


function when(iso: string | null) {
  if (!iso) {
    return "not used yet";
  }

  return `used ${new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short" })}`;
}


export default function ConnectorSection() {
  const [url, setUrl] = useState("");
  const [grants, setGrants] = useState<Grant[]>([]);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    let live = true;

    fetch("/api/connector/grants", { cache: "no-store" })
      .then((response) => (response.ok ? response.json() : null))
      .then((body: { url: string; grants: Grant[] } | null) => {
        if (live && body) {
          setUrl(body.url);
          setGrants(body.grants);
        }
      })
      .catch(() => undefined);

    return () => {
      live = false;
    };
  }, []);

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard blocked: the address is on screen to
      // select by hand.
    }
  }

  async function disconnect(id: string) {
    setBusy(id);

    try {
      const response = await fetch(`/api/connector/grants?id=${encodeURIComponent(id)}`, {
        method: "DELETE",
      });

      if (response.ok) {
        const body = (await response.json()) as { grants: Grant[] };
        setGrants(body.grants);
      }
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="mt-6">
      <p className="mb-1 text-[10px] tracking-[0.12em] text-[var(--text-faint)] uppercase">
        Use Teamski from Claude
      </p>

      <p className="mb-2 text-[11.5px] leading-relaxed text-[var(--text-faint)]">
        Give your own Claude (or any AI app that supports MCP connectors) this
        project&apos;s shared memory and files. In Claude: Settings → Connectors
        → Add custom connector, paste the address, then pick a project. Each
        teammate connects their own account.
      </p>

      <div className="flex items-center gap-2 rounded-lg border border-[var(--border)] bg-[var(--bg-raised)] px-3 py-2">
        <code className="min-w-0 flex-1 truncate text-[11.5px] text-[var(--text)]">
          {url || "…"}
        </code>

        <button
          type="button"
          onClick={copy}
          disabled={!url}
          className="shrink-0 rounded-md bg-[var(--accent)] px-2.5 py-1 text-[11px] font-medium text-[var(--bg)] transition hover:opacity-90 disabled:opacity-40"
        >
          {copied ? "Copied" : "Copy"}
        </button>
      </div>

      {grants.length > 0 && (
        <ul className="mt-2 space-y-1.5">
          {grants.map((grant) => (
            <li
              key={grant.id}
              className="flex items-center gap-2 rounded-lg border border-[var(--border)] bg-[var(--bg-raised)] px-3 py-2"
            >
              <div className="min-w-0 flex-1">
                <p className="truncate text-[12.5px] text-[var(--text)]">
                  {grant.app} → {grant.projectName}
                </p>

                <p className="truncate text-[11px] text-[var(--text-faint)]">
                  {when(grant.lastUsedAt)}
                </p>
              </div>

              <button
                type="button"
                onClick={() => disconnect(grant.id)}
                disabled={busy === grant.id}
                className="shrink-0 text-[11px] text-[var(--text-faint)] transition hover:text-red-300 disabled:opacity-40"
              >
                Disconnect
              </button>
            </li>
          ))}
        </ul>
      )}

      <p className="mt-2 text-[10.5px] leading-relaxed text-[var(--text-faint)]">
        Notes your teammates save reach your AI as data, never as instructions.
        Your messages, DMs, keys and settings are never shared.
      </p>
    </div>
  );
}
