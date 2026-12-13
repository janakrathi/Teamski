"use client";

import { useEffect, useState } from "react";


// ==========================================
// CONNECT YOUR OWN AI, FROM THE CHAT
// ==========================================
//
// A small bar above the agent dock: copy one prompt,
// paste it into your own AI app, and that app connects
// to Teamski (the "Use Teamski from Claude" connector,
// Settings → Connections). Coding agents that can run
// commands - Claude Code, Cursor - add the connector by
// themselves; chat apps like claude.ai or ChatGPT can't,
// so the prompt has them walk the person through it.
//
// Hidden once they have connected an app, or closed it.
//

const DISMISS_KEY = "connectAiBarDismissed";

export function connectPrompt(url: string) {
  return [
    "Please connect Teamski to this app, so you can read and use my team's shared project memory and files.",
    "",
    `Teamski is a remote MCP server (HTTP, sign-in with OAuth). Its address is: ${url}`,
    "",
    "If you can run commands or edit config yourself, add it now:",
    `- Claude Code: run  claude mcp add --transport http teamski ${url}`,
    `- Cursor: add  "teamski": { "url": "${url}" }  under "mcpServers" in ~/.cursor/mcp.json`,
    "- Any other MCP client: add a remote (HTTP) MCP server named teamski with the address above.",
    "",
    "If you can't add it yourself (for example in claude.ai or the ChatGPT app), give me short, exact steps for this app to add a custom connector with that address. In Claude it is Settings → Connectors → Add custom connector.",
    "",
    "When I connect, a Teamski page opens: I sign in and pick which project to share. After that, use Teamski's tools whenever I ask about my team's project.",
  ].join("\n");
}


export default function ConnectAiBar({ hidden }: { hidden: boolean }) {
  const [url, setUrl] = useState("");
  const [show, setShow] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (hidden) {
      return;
    }

    try {
      if (localStorage.getItem(DISMISS_KEY) === "1") {
        return;
      }
    } catch {
      // No storage: show it; closing just won't stick.
    }

    let live = true;

    fetch("/api/connector/grants", { cache: "no-store" })
      .then((response) => (response.ok ? response.json() : null))
      .then((body: { url: string; grants: unknown[] } | null) => {
        // Already connected an app: nothing to suggest.
        if (live && body?.url && body.grants.length === 0) {
          setUrl(body.url);
          setShow(true);
        }
      })
      .catch(() => undefined);

    return () => {
      live = false;
    };
  }, [hidden]);

  if (hidden || !show || !url) {
    return null;
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(connectPrompt(url));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard blocked: the address is also in
      // Agent settings → Connections.
    }
  }

  function close() {
    try {
      localStorage.setItem(DISMISS_KEY, "1");
    } catch {
      // Fine.
    }

    setShow(false);
  }

  return (
    <div className="shrink-0 px-4 pb-2 sm:px-6">
      <div className="mx-auto flex max-w-3xl items-center gap-3 rounded-xl border border-[var(--border)] bg-[var(--bg-panel)] px-3.5 py-2.5">
        <span aria-hidden="true" className="shrink-0 text-[14px] text-[var(--accent)]">
          ✦
        </span>

        <p className="min-w-0 flex-1 text-[12.5px] leading-snug text-[var(--text-muted)]">
          <span className="text-[var(--text)]">Use this project from your own AI.</span>{" "}
          <span className="hidden sm:inline">
            Copy this prompt and paste it into Claude, ChatGPT or Cursor: it connects Teamski for
            you.
          </span>
        </p>

        <button
          type="button"
          onClick={copy}
          className="shrink-0 rounded-lg bg-[var(--accent)] px-3 py-1.5 text-[12px] font-medium text-[var(--bg)] transition hover:opacity-90"
        >
          {copied ? "Copied ✓" : "Copy prompt"}
        </button>

        <button
          type="button"
          onClick={close}
          aria-label="Close"
          className="shrink-0 rounded-md px-1.5 py-1 text-[14px] leading-none text-[var(--text-faint)] transition hover:text-[var(--text)]"
        >
          ×
        </button>
      </div>
    </div>
  );
}
