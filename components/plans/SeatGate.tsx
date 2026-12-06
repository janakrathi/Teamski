"use client";

import { useCallback, useEffect, useState } from "react";

import { planPrice, useCurrency } from "@/components/plans/PlanCards";

import { buyPro } from "@/components/settings/PlanSection";


// ==========================================
// THE PRO POPUP
// ==========================================
//
// In a Pro project, everyone who works in it needs Pro
// (lib/payments/seats.ts). When someone's free trial
// has ended, this asks them to choose:
//   a member: buy Pro, or leave the project;
//   the owner: buy Pro, or switch the project to Free.
// The server refuses their posts either way, so this
// is the explanation, not the lock.
//

type Gate = { needsSeat: true; isOwner: boolean } | { willStartTrial: true } | null;

export default function SeatGate({ projectId, projectName }: { projectId: string | null; projectName: string | null }) {
  const [gate, setGate] = useState<Gate>(null);
  const [busy, setBusy] = useState<"buy" | "leave" | "free" | null>(null);
  const [note, setNote] = useState("");
  const { currency } = useCurrency();

  const check = useCallback(async () => {
    if (!projectId) {
      setGate(null);
      return;
    }

    try {
      const response = await fetch(`/api/billing?projectId=${projectId}`, { cache: "no-store" });
      if (!response.ok) return;
      const data = (await response.json()) as { gate?: Gate };
      setGate(data.gate ?? null);
    } catch {
      // Offline: check again later.
    }
  }, [projectId]);

  useEffect(() => {
    void Promise.resolve().then(check);

    // A trial can end while the page is open.
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void check();
    }, 60_000);

    const onFocus = () => void check();
    window.addEventListener("focus", onFocus);

    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", onFocus);
    };
  }, [check]);

  if (!projectId || !gate || !("needsSeat" in gate)) return null;

  const price = planPrice("team", currency);

  const buy = async () => {
    setBusy("buy");
    setNote("");
    const result = await buyPro(currency);
    if (result.message) setNote(result.message);
    await check();
    setBusy(null);
  };

  const leave = async () => {
    setBusy("leave");
    setNote("");

    try {
      const me = await fetch("/api/profile", { cache: "no-store" }).then((r) => r.json());
      const userId = me?.profile?.id as string | undefined;

      if (!userId) throw new Error();

      const response = await fetch(`/api/projects/${projectId}/members?userId=${encodeURIComponent(userId)}`, {
        method: "DELETE",
      });

      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        setNote(data.error ?? "Couldn't leave the project. Try again.");
        setBusy(null);
        return;
      }

      // Back to the projects that are left.
      window.location.reload();
    } catch {
      setNote("Couldn't leave the project. Try again.");
      setBusy(null);
    }
  };

  const switchToFree = async () => {
    setBusy("free");
    setNote("");

    const response = await fetch("/api/billing/project", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ projectId, pro: false }),
    }).catch(() => null);

    if (!response?.ok) setNote("Couldn't switch the project. Try again.");

    await check();
    setBusy(null);
  };

  const owner = gate.isOwner;

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 p-4">
      <div role="alertdialog" aria-modal="true" aria-labelledby="seat-title" className="w-full max-w-md rounded-2xl border border-[var(--border)] bg-[var(--bg)] p-6 shadow-2xl">
        <h2 id="seat-title" className="text-[17px] font-medium text-[var(--text)]">
          {owner ? "Your Pro has ended" : "Your free trial has ended"}
        </h2>

        <p className="mt-2 text-[13.5px] leading-relaxed text-[var(--text-muted)]">
          {projectName ? `“${projectName}”` : "This project"} is a Pro project: everyone who works in it needs Pro.{" "}
          {owner
            ? "Buy Pro to keep using it as a Pro project, or switch it to Free so everyone can keep working without Pro."
            : "Buy Pro to keep working here, or leave the project."}
        </p>

        <div className="mt-4 flex items-baseline gap-2 rounded-lg border border-[var(--border)] bg-[var(--bg-raised)] px-3 py-2.5">
          <span className="text-[14px] font-medium text-[var(--text)]">Pro</span>
          <span className="ml-auto text-[14px] text-[var(--text)] tabular-nums">{price.big}</span>
          <span className="text-[11px] text-[var(--text-faint)]">{price.per}</span>
        </div>

        {price.charge && <p className="mt-1 text-[11px] text-[var(--text-faint)]">{price.charge}</p>}

        <div className="mt-5 flex flex-col gap-2 sm:flex-row-reverse">
          <button
            type="button"
            disabled={busy !== null}
            onClick={() => void buy()}
            className="flex-1 rounded-lg bg-[var(--accent)] px-4 py-2 text-[13px] font-medium text-[var(--bg)] transition hover:opacity-90 disabled:opacity-50"
          >
            {busy === "buy" ? "Starting checkout…" : "Buy Pro"}
          </button>

          <button
            type="button"
            disabled={busy !== null}
            onClick={() => void (owner ? switchToFree() : leave())}
            className="flex-1 rounded-lg border border-[var(--border)] px-4 py-2 text-[13px] text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)] disabled:opacity-50"
          >
            {owner
              ? busy === "free"
                ? "Switching…"
                : "Switch project to Free"
              : busy === "leave"
                ? "Leaving…"
                : "Leave project"}
          </button>
        </div>

        {note && <p className="mt-3 text-[12px] leading-relaxed text-amber-200">{note}</p>}
      </div>
    </div>
  );
}
