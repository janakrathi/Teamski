import { test } from "node:test";

import assert from "node:assert/strict";

import {
  addMonths,
  codeProblem,
  isPaidAndActive,
  normalizeCode,
  promoPeriodEnd,
  type CodeRow,
} from "../lib/promo/codes.ts";


const row = (patch: Partial<CodeRow> = {}): CodeRow => ({
  code: "HACKODISHA6",
  label: "HackOdisha 6.0",
  months: 6,
  max_redemptions: 3000,
  redeemed_count: 0,
  expires_at: "2026-12-31T18:29:59.000Z",
  active: true,
  ...patch,
});


test("codes are read the way people type them", () => {
  assert.equal(normalizeCode("HACKODISHA6"), "HACKODISHA6");
  assert.equal(normalizeCode(" hackodisha 6 "), "HACKODISHA6");
  assert.equal(normalizeCode("HackOdisha-6"), "HACKODISHA6");
  assert.equal(normalizeCode(""), null);
  assert.equal(normalizeCode("ab"), null);
  assert.equal(normalizeCode("drop table;"), null);
  assert.equal(normalizeCode(42), null);
});


test("six months lands on the same day, or the month's last day", () => {
  assert.equal(addMonths(new Date("2026-12-11T10:00:00Z"), 6).toISOString(), "2027-06-11T10:00:00.000Z");
  assert.equal(addMonths(new Date("2026-08-31T00:00:00Z"), 6).toISOString(), "2027-02-28T00:00:00.000Z");
});


test("a code never shortens a plan the project already has", () => {
  const now = new Date("2026-12-11T00:00:00Z");

  // A fresh 2-month trial: the code's 6 months win.
  assert.equal(promoPeriodEnd("2027-02-09T00:00:00Z", 6, now), "2027-06-11T00:00:00.000Z");

  // Nothing yet, or garbage: 6 months from now.
  assert.equal(promoPeriodEnd(null, 6, now), "2027-06-11T00:00:00.000Z");
  assert.equal(promoPeriodEnd("nonsense", 6, now), "2027-06-11T00:00:00.000Z");

  // Already longer: kept.
  assert.equal(promoPeriodEnd("2027-09-01T00:00:00.000Z", 6, now), "2027-09-01T00:00:00.000Z");
});


test("a code can be used only while it's on, open and under its cap", () => {
  const now = new Date("2026-12-11T00:00:00Z");

  assert.equal(codeProblem(row(), now), null);
  assert.match(codeProblem(null, now) ?? "", /isn't valid/);
  assert.match(codeProblem(row({ active: false }), now) ?? "", /isn't valid/);
  assert.match(codeProblem(row(), new Date("2027-01-01T00:00:00Z")) ?? "", /ended/);
  assert.match(codeProblem(row({ redeemed_count: 3000 }), now) ?? "", /most times/);
});


test("a project already paying keeps its paid plan", () => {
  const now = new Date("2026-12-11T00:00:00Z");

  assert.equal(isPaidAndActive({ provider: "razorpay", current_period_end: "2027-01-01T00:00:00Z" }, now), true);
  assert.equal(isPaidAndActive({ provider: "razorpay", current_period_end: "2026-12-01T00:00:00Z" }, now), false);
  assert.equal(isPaidAndActive({ provider: "promo", current_period_end: "2027-01-01T00:00:00Z" }, now), false);
  assert.equal(isPaidAndActive(null, now), false);
});


test("random codes are read with or without dashes", () => {
  assert.equal(normalizeCode("K7QM-2XRP-9WDH-4TNB"), "K7QM2XRP9WDH4TNB");
  assert.equal(normalizeCode("k7qm 2xrp 9wdh 4tnb"), "K7QM2XRP9WDH4TNB");
  assert.equal(normalizeCode("K7QM2XRP9WDH4TNB"), "K7QM2XRP9WDH4TNB");
});
