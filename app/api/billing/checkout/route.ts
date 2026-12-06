import { createClient } from "@/lib/supabase/server";

import {
  DEFAULT_CURRENCY,
  asCurrency,
  teamMonthlyPriceINR,
  SELF_HOSTED,
} from "@/lib/plans";

import {
  createOrder,
  paymentsConfigured,
  razorpayKeyId,
} from "@/lib/payments/razorpay";

export const dynamic = "force-dynamic";


// ==========================================
// START A CHECKOUT
// ==========================================
//
// Creates a Razorpay order for a month of the
// signed-in person's Pro and hands the browser what it
// needs to open the checkout. It never grants Pro -
// that happens only once the payment is confirmed
// (verify) or the webhook arrives.
//

export async function POST(request: Request) {
  if (SELF_HOSTED) {
    return Response.json(
      { error: "Payments are off on a self-hosted copy: every project already has everything." },
      { status: 404 }
    );
  }

  const db = await createClient();

  const {
    data: { user },
  } = await db.auth.getUser();

  if (!user) {
    return Response.json(
      { error: "You must be logged in." },
      { status: 401 }
    );
  }

  if (!paymentsConfigured()) {
    return Response.json(
      {
        error:
          "Payments are not switched on yet. Nothing has been charged.",
        notConfigured: true,
      },
      { status: 501 }
    );
  }

  const body = (await request
    .json()
    .catch(() => ({}))) as {
    currency?: string;
  };

  // Pro is per person: this buys a month of the
  // signed-in person's own Pro (lib/payments/seats.ts).
  // The price is decided here, never by the browser.
  const currency =
    asCurrency(body.currency ?? DEFAULT_CURRENCY) ??
    DEFAULT_CURRENCY;

  const rupees = teamMonthlyPriceINR(currency);

  const result = await createOrder({
    amountPaise: rupees * 100,
    receipt: `pro_${user.id.slice(0, 8)}_${Date.now()}`,
    notes: {
      kind: "seat",
      userId: user.id,
      shownCurrency: currency,
    },
  });

  if ("error" in result) {
    return Response.json(
      {
        error:
          "Could not start checkout. Nothing has been charged.",
      },
      { status: 502 }
    );
  }

  return Response.json({
    orderId: result.order.id,
    amount: result.order.amount,
    currency: result.order.currency,
    keyId: razorpayKeyId(),
  });
}
