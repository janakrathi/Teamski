"use client";

import { useCallback, useEffect, useState } from "react";

import { Check } from "@/components/ui/Icons";

import {
  planPrice,
  useCurrency,
} from "@/components/plans/PlanCards";


// ==========================================
// PLAN
// ==========================================
//
// Pro is per person (lib/payments/seats.ts): your own
// Pro (paid, the 7-day trial, or a code), and whether
// this project is a Pro project, where everyone who
// works in it needs Pro. Prices and features come from
// the server, which is also what enforces them.
//

type Plan = "free" | "team";

type Offer = {
  plan: Plan;
  label: string;
  blurb: string;
  features: string[];
};

type ProjectPlan = {
  plan: Plan;
  planLabel: string;
  owner: string | null;
  youOwn: boolean;
  renews: string | null;
  trial?: boolean;
  pro: boolean;
  legacy: boolean;
};

export type SeatInfo = {
  active: boolean;
  provider: string | null;
  until: string | null;
  trialUsed: boolean;
  trialDays: number;
};


// Razorpay's checkout is a script it drops a global
// onto; loaded once, on demand, so it costs nothing
// until someone actually pays.

declare global {
  interface Window {
    Razorpay: new (options: Record<string, unknown>) => {
      open: () => void;
    };
  }
}

function loadRazorpay(): Promise<void> {
  return new Promise((resolve, reject) => {
    if (typeof window !== "undefined" && window.Razorpay) {
      resolve();
      return;
    }

    const script = document.createElement("script");
    script.src = "https://checkout.razorpay.com/v1/checkout.js";
    script.onload = () => resolve();
    script.onerror = () => reject(new Error("Could not load checkout."));
    document.body.appendChild(script);
  });
}


// Buy a month of your own Pro. Used here and by the
// popup in a Pro project (components/plans/SeatGate).
export async function buyPro(currency: string): Promise<{ ok: boolean; message?: string }> {
  try {
    const response = await fetch("/api/billing/checkout", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ currency }),
    });

    const data = await response.json();

    if (!response.ok) {
      return { ok: false, message: data.error || "Could not start checkout. Nothing has been charged." };
    }

    await loadRazorpay();

    return await new Promise((resolve) => {
      const checkout = new window.Razorpay({
        key: data.keyId,
        order_id: data.orderId,
        amount: data.amount,
        currency: data.currency,
        name: "Teamski",
        description: "Pro — one month",

        // Razorpay calls this when the payment goes
        // through; it's confirmed server-side. The
        // webhook is the backstop if this doesn't land.
        handler: async (resp: { razorpay_order_id: string; razorpay_payment_id: string; razorpay_signature: string }) => {
          const verify = await fetch("/api/billing/verify", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              orderId: resp.razorpay_order_id,
              paymentId: resp.razorpay_payment_id,
              signature: resp.razorpay_signature,
            }),
          }).catch(() => null);

          resolve(
            verify?.ok
              ? { ok: true }
              : { ok: true, message: "Payment received — Pro will show in a moment." }
          );
        },

        modal: { ondismiss: () => resolve({ ok: false }) },

        theme: { color: "#c96442" },
      });

      checkout.open();
    });
  } catch {
    return { ok: false, message: "Could not start checkout. Nothing has been charged." };
  }
}


function seatLine(seat: SeatInfo) {
  const until = seat.until ? new Date(seat.until).toLocaleDateString() : null;

  if (!seat.active) {
    return seat.trialUsed
      ? "Your Pro has ended."
      : `You haven't started Pro. You get ${seat.trialDays} days free the first time you work in a Pro project.`;
  }

  if (seat.provider === "trial") return `Free trial${until ? ` until ${until}` : ""}.`;
  if (seat.provider === "promo") return `Free with a code${until ? ` until ${until}` : ""}.`;
  return until ? `Paid until ${until}.` : "Active.";
}


export default function PlanSection({ projectId }: { projectId: string | null }) {
  const [plan, setPlan] = useState<Plan | null>(null);
  const { currency } = useCurrency();
  const [offers, setOffers] = useState<Offer[]>([]);
  const [error, setError] = useState("");
  const [project, setProject] = useState<ProjectPlan | null>(null);
  const [seat, setSeat] = useState<SeatInfo | null>(null);
  const [today, setToday] = useState<{ used: number; limit: number } | null>(null);

  const [buying, setBuying] = useState(false);
  const [buyNote, setBuyNote] = useState("");

  const [switching, setSwitching] = useState(false);
  const [projectNote, setProjectNote] = useState("");

  // A partner's promo code (lib/promo/codes.ts).
  const [code, setCode] = useState("");
  const [redeeming, setRedeeming] = useState(false);
  const [codeNote, setCodeNote] = useState<{ ok: boolean; text: string } | null>(null);

  const load = useCallback(async () => {
    try {
      const response = await fetch(projectId ? `/api/billing?projectId=${projectId}` : "/api/billing", {
        cache: "no-store",
      });

      const data = await response.json();

      if (!response.ok) throw new Error(data.error || "Could not load your plan.");

      setPlan(data.plan);
      setOffers(data.offers ?? []);
      setProject(data.project ?? null);
      setSeat(data.seat ?? null);
      setToday(data.today ?? null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load your plan.");
    }
  }, [projectId]);

  useEffect(() => {
    void Promise.resolve().then(load);
  }, [load]);

  async function buy() {
    setBuying(true);
    setBuyNote("");
    const result = await buyPro(currency);
    if (result.message) setBuyNote(result.message);
    await load();
    setBuying(false);
  }

  async function setProjectPro(pro: boolean) {
    if (!projectId) return;
    setSwitching(true);
    setProjectNote("");

    try {
      const response = await fetch("/api/billing/project", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId, pro }),
      });

      const data = (await response.json().catch(() => ({}))) as { error?: string; trialStarted?: boolean; trialDays?: number };

      setProjectNote(
        !response.ok
          ? (data.error ?? "That didn't work. Try again.")
          : pro
            ? data.trialStarted
              ? `This is now a Pro project, and your ${data.trialDays}-day free trial has started.`
              : "This is now a Pro project."
            : "This project is on Free now. Anyone in it can keep working without Pro."
      );

      await load();
    } finally {
      setSwitching(false);
    }
  }

  async function redeem() {
    if (!code.trim() || redeeming) return;
    setRedeeming(true);
    setCodeNote(null);

    try {
      const response = await fetch("/api/promo/redeem", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code, projectId }),
      });

      const data = (await response.json().catch(() => ({}))) as {
        error?: string;
        label?: string;
        months?: number;
        until?: string;
        projectNowPro?: boolean;
      };

      if (!response.ok) {
        setCodeNote({ ok: false, text: data.error ?? "That didn't work. Try again." });
      } else {
        setCodeNote({
          ok: true,
          text: `${data.label ? `${data.label}: ` : ""}you have Pro free until ${
            data.until ? new Date(data.until).toLocaleDateString() : `${data.months} months from now`
          }${data.projectNowPro ? ", and this is now a Pro project" : ""}.`,
        });
        setCode("");
        void load();
      }
    } catch {
      setCodeNote({ ok: false, text: "You seem to be offline." });
    } finally {
      setRedeeming(false);
    }
  }

  if (error) {
    return (
      <p className="rounded-lg border border-red-900/40 bg-red-950/20 px-3 py-2 text-[12px] leading-relaxed text-red-200">
        {error}
      </p>
    );
  }

  if (!plan || !seat) {
    return <p className="text-[12px] text-[var(--text-faint)]">Loading…</p>;
  }

  const pro = offers.find((offer) => offer.plan === "team");
  const price = planPrice("team", currency);
  const paid = seat.active && seat.provider === "razorpay";

  const label = "mb-1.5 text-[10px] tracking-[0.12em] text-[var(--text-faint)] uppercase";
  const box = "rounded-lg border border-[var(--border)] bg-[var(--bg-raised)] px-3 py-2.5";
  const button =
    "rounded-md bg-[var(--accent)] px-3 py-1.5 text-[12px] font-medium text-[var(--bg)] transition hover:opacity-90 disabled:opacity-40";
  const quiet =
    "rounded-md border border-[var(--border)] px-3 py-1.5 text-[12px] text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)] disabled:opacity-40";

  return (
    <div>
      {today && (
        <p className="mb-5 flex items-baseline gap-2 text-[11.5px] text-[var(--text-muted)]">
          <span className="min-w-0 flex-1">Built-in AI messages today</span>
          <span className="shrink-0 text-[var(--text)] tabular-nums">
            {Math.min(today.used, today.limit)} / {today.limit}
          </span>
        </p>
      )}

      {/* YOUR PRO */}

      <p className={label}>Your Pro</p>

      <div className={`mb-5 ${box}`}>
        <div className="flex items-baseline gap-2">
          <span className="text-[14px] font-medium text-[var(--text)]">{seat.active ? "Pro" : "Free"}</span>
          <span className="ml-auto text-[13px] text-[var(--text)] tabular-nums">{price.big}</span>
        </div>

        <div className="mt-0.5 flex items-baseline gap-2">
          <span className="min-w-0 flex-1 text-[11.5px] text-[var(--text-faint)]">{seatLine(seat)}</span>
          <span className="shrink-0 text-[10.5px] text-[var(--text-faint)]">{price.per}</span>
        </div>

        {price.charge && <p className="mt-0.5 text-[10.5px] text-[var(--text-faint)]">{price.charge}</p>}

        {pro && (
          <ul className="mt-2 space-y-1">
            {pro.features.map((feature) => (
              <li key={feature} className="flex items-start gap-1.5 text-[12px] leading-relaxed text-[var(--text-muted)]">
                <Check className="mt-[3px] h-3 w-3 shrink-0 text-emerald-400" />
                <span>{feature}</span>
              </li>
            ))}
          </ul>
        )}

        <button type="button" disabled={buying} onClick={() => void buy()} className={`mt-3 w-full ${button}`}>
          {buying ? "Starting checkout…" : paid ? "Add another month" : "Buy Pro"}
        </button>

        {buyNote && (
          <p className="mt-2 rounded-md border border-amber-900/40 bg-amber-950/20 px-2.5 py-1.5 text-[11.5px] leading-relaxed text-amber-200">
            {buyNote}
          </p>
        )}
      </div>

      {/* THIS PROJECT */}

      {project && (
        <div className="mb-5">
          <p className={label}>This project</p>

          <div className={box}>
            <div className="flex items-baseline gap-2">
              <span className="text-[14px] font-medium text-[var(--text)]">
                {project.pro ? "Pro project" : "Free project"}
              </span>
              {!project.youOwn && (
                <span className="ml-auto text-[11px] text-[var(--text-faint)]">Owner: {project.owner ?? "someone else"}</span>
              )}
            </div>

            <p className="mt-1 text-[11.5px] leading-relaxed text-[var(--text-faint)]">
              {project.legacy
                ? `On the earlier Team plan${project.renews ? ` until ${new Date(project.renews).toLocaleDateString()}` : ""}. After that, everyone working in it needs Pro.`
                : project.pro
                  ? "Everyone who works in a Pro project needs Pro. New people get a free trial first."
                  : "Anyone can work in a Free project, Pro or not."}
            </p>

            {project.youOwn && !project.legacy && (
              <button
                type="button"
                disabled={switching}
                onClick={() => void setProjectPro(!project.pro)}
                className={`mt-2.5 ${project.pro ? quiet : button}`}
              >
                {switching
                  ? "Changing…"
                  : project.pro
                    ? "Switch to Free"
                    : seat.active
                      ? "Make it a Pro project"
                      : seat.trialUsed
                        ? "Make it Pro (needs Pro)"
                        : `Make it Pro · start ${seat.trialDays} days free`}
              </button>
            )}

            {projectNote && <p className="mt-1.5 text-[11.5px] leading-relaxed text-[var(--text-muted)]">{projectNote}</p>}
          </div>
        </div>
      )}

      {/* A PROMO CODE */}

      <div className="mb-5">
        <p className={label}>Have a code?</p>

        <form
          className="flex gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void redeem();
          }}
        >
          <input
            value={code}
            onChange={(event) => setCode(event.target.value)}
            placeholder="XXXX-XXXX-XXXX-XXXX"
            maxLength={40}
            autoComplete="off"
            spellCheck={false}
            className="min-w-0 flex-1 rounded-md border border-[var(--border)] bg-[var(--bg)] px-2.5 py-1.5 font-mono text-[12.5px] text-[var(--text)] uppercase outline-none focus:border-[var(--accent)]"
          />
          <button type="submit" disabled={!code.trim() || redeeming} className={`shrink-0 ${button}`}>
            {redeeming ? "Applying…" : "Apply"}
          </button>
        </form>

        {codeNote && (
          <p className={`mt-1.5 text-[11.5px] leading-relaxed ${codeNote.ok ? "text-emerald-300" : "text-rose-300"}`}>
            {codeNote.text}
          </p>
        )}

        <p className="mt-1.5 text-[10.5px] leading-relaxed text-[var(--text-faint)]">
          A code gives you Pro for free for a while. Each person can use a code once.
        </p>
      </div>
    </div>
  );
}
