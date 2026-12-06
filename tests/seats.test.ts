import { test } from "node:test";

import assert from "node:assert/strict";

import { gateFor, paidUntil, seatFrom } from "../lib/payments/seats.ts";

import { PLAN_LABELS, TEAM_PRICE, TRIAL_DAYS } from "../lib/plans.ts";


const now = new Date("2026-12-10T00:00:00Z");

const noSeat = seatFrom(null, now);


test("Pro is ₹369 per person, shown as Pro, with a 7-day trial", () => {
  assert.equal(TEAM_PRICE.INR.base, 369);
  assert.equal(PLAN_LABELS.team, "Pro");
  assert.equal(TRIAL_DAYS, 7);
});


test("a seat is active until its end, and a started trial stays used", () => {
  assert.deepEqual(noSeat, { active: false, provider: null, until: null, trialUsed: false });

  const trial = seatFrom(
    { plan: "team", current_period_end: "2026-12-15T00:00:00Z", provider: "trial", trial_started_at: "2026-12-08T00:00:00Z" },
    now
  );
  assert.equal(trial.active, true);
  assert.equal(trial.trialUsed, true);

  const ended = seatFrom(
    { plan: "team", current_period_end: "2026-12-09T00:00:00Z", provider: "trial", trial_started_at: "2026-12-02T00:00:00Z" },
    now
  );
  assert.equal(ended.active, false);
  assert.equal(ended.trialUsed, true);

  // Set by hand with no end: active.
  assert.equal(seatFrom({ plan: "team", current_period_end: null, provider: null, trial_started_at: null }, now).active, true);
  assert.equal(seatFrom({ plan: "free", current_period_end: null, provider: null, trial_started_at: null }, now).active, false);
});


test("who may post in a project", () => {
  const active = { active: true, provider: "razorpay", until: "2027-01-01T00:00:00Z", trialUsed: true };
  const used = { active: false, provider: "trial", until: "2026-12-01T00:00:00Z", trialUsed: true };

  // Free projects, and projects still on the old plan: anyone.
  assert.deepEqual(gateFor({ pro: false, legacy: false, seat: used, isOwner: false }), { ok: true });
  assert.deepEqual(gateFor({ pro: true, legacy: true, seat: used, isOwner: false }), { ok: true });

  // A Pro project: Pro, or the trial the first time.
  assert.deepEqual(gateFor({ pro: true, legacy: false, seat: active, isOwner: false }), { ok: true });
  assert.deepEqual(gateFor({ pro: true, legacy: false, seat: noSeat, isOwner: false }), { ok: "start_trial" });

  // Trial over: buy or leave (owner: buy or switch to Free).
  assert.deepEqual(gateFor({ pro: true, legacy: false, seat: used, isOwner: false }), { ok: false, reason: "needs_seat", isOwner: false });
  assert.deepEqual(gateFor({ pro: true, legacy: false, seat: used, isOwner: true }), { ok: false, reason: "needs_seat", isOwner: true });
});


test("paying adds a month to time already held, never loses it", () => {
  assert.equal(paidUntil(null, now), "2027-01-10T00:00:00.000Z");
  assert.equal(paidUntil("2026-12-14T00:00:00Z", now), "2027-01-14T00:00:00.000Z");
  assert.equal(paidUntil("2026-11-01T00:00:00Z", now), "2027-01-10T00:00:00.000Z");
  assert.equal(paidUntil("2027-01-31T00:00:00Z", now), "2027-02-28T00:00:00.000Z");
});
