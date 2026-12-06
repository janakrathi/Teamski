// ==========================================
// PROMO CODES
// ==========================================
//
// A code gives one project the Team plan free for a
// few months (supabase/migrations/0040). The rules
// that don't need the database live here, so they're
// tested (tests/promo.test.ts).
//

// Codes look like K7QM-2XRP-9WDH-4TNB. "k7qm 2xrp…",
// "K7QM-2XRP-…" and "K7QM2XRP…" are the same code:
// what people type varies. Stored without dashes.
export function normalizeCode(input: unknown): string | null {
  if (typeof input !== "string") return null;

  const code = input.toUpperCase().replace(/[\s_-]+/g, "");

  return /^[A-Z0-9]{3,32}$/.test(code) ? code : null;
}


// The same day of the month, `months` later; the last
// day of that month when it's shorter (31 Aug + 6
// months is 28 or 29 Feb).
export function addMonths(from: Date, months: number): Date {
  const result = new Date(from.getTime());
  const day = result.getUTCDate();

  result.setUTCDate(1);
  result.setUTCMonth(result.getUTCMonth() + months);

  const lastDay = new Date(Date.UTC(result.getUTCFullYear(), result.getUTCMonth() + 1, 0)).getUTCDate();
  result.setUTCDate(Math.min(day, lastDay));

  return result;
}


// When the Team plan should end after redeeming:
// `months` from now, or the end the project already
// has if that's later (a code never shortens a plan).
export function promoPeriodEnd(existingEnd: string | null | undefined, months: number, now = new Date()): string {
  const fromCode = addMonths(now, months);
  const existing = existingEnd ? new Date(existingEnd) : null;

  return existing && !Number.isNaN(existing.getTime()) && existing > fromCode
    ? existing.toISOString()
    : fromCode.toISOString();
}


export type CodeRow = {
  code: string;
  label: string;
  months: number;
  max_redemptions: number;
  redeemed_count: number;
  expires_at: string | null;
  active: boolean;
};

// Why a code can't be used right now, or null when it
// can. Said to the person as it is.
export function codeProblem(row: CodeRow | null, now = new Date()): string | null {
  if (!row || !row.active) return "That code isn't valid. Check it and try again.";

  if (row.expires_at && new Date(row.expires_at) <= now) {
    return "That code has ended.";
  }

  if (row.redeemed_count >= row.max_redemptions) {
    return "That code has been used the most times it can be.";
  }

  return null;
}


// A project already paying for Team keeps its paid
// plan: a code is for free and trial projects.
export function isPaidAndActive(
  sub: { provider: string | null; current_period_end: string | null } | null,
  now = new Date()
) {
  return Boolean(
    sub &&
      sub.provider === "razorpay" &&
      sub.current_period_end &&
      new Date(sub.current_period_end) > now
  );
}
