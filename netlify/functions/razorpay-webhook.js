// ═══════ RAZORPAY WEBHOOK — automatic payment confirmation ═══════
// Before this existed, "Subscribe" only ever marked someone "pending"
// client-side (see index.html's markSubscribed()) — there was no way to
// know if a payment actually succeeded without manually checking
// Razorpay's dashboard and typing the person's email into admin.js by
// hand. This closes that gap.
//
// What it does, in order:
//   1. Verifies the request really came from Razorpay (HMAC signature
//      check against RAZORPAY_WEBHOOK_SECRET) — without this, anyone
//      could POST a fake "payment succeeded" and grant themselves access.
//   2. On a genuine payment.captured event, works out which plan was
//      paid for from the amount (Razorpay sends amount, not a plan name).
//   3. Writes access into the SAME "vaara-subscriptions" Netlify Blobs
//      store admin.js already reads — so a successful payment shows up
//      on the admin dashboard automatically, no separate system to check.
//
// KNOWN LIMITATION, on purpose, not an oversight: matching happens by the
// email the customer types into Razorpay's own checkout page. If someone
// pays with a different email than the one they used in Vaara, this
// can't auto-match them — that still needs a manual grant via admin.js.
// Fixing that fully means prefilling the user's Vaara email into the
// Razorpay link before they click it, which is a separate, bigger build.
const crypto = require("crypto");
const { getStore } = require("@netlify/blobs");

// Live amounts as of Aug 2026 — India/Razorpay only. Amounts are in the
// smallest currency unit (paise for INR), which is how Razorpay sends them.
// 5 Oct 2026: the monthly entry here (19900 = ₹199) never matched the live
// Razorpay monthly page, which actually charges 9900 paise = ₹99 -- Pawan
// confirmed ₹99 is the correct price. Every real ₹99 monthly payment was
// hitting the "unrecognized_amount_logged" branch below instead of being
// auto-granted, silently requiring a manual grant via admin.js every time.
const PLAN_MAP = [
  { amountPaise: 4900, plan: "weekly", days: 7 },
  { amountPaise: 9900, plan: "monthly", days: 30 },
  { amountPaise: 29900, plan: "quarterly", days: 90 },
];

function normalizeEmail(email) {
  return (email || "").trim().toLowerCase();
}

exports.handler = async (event) => {
  const WEBHOOK_SECRET = process.env.RAZORPAY_WEBHOOK_SECRET;
  if (!WEBHOOK_SECRET) {
    return { statusCode: 500, body: "server_not_configured" };
  }

  const signature = event.headers["x-razorpay-signature"];
  const rawBody = event.body;
  if (!signature || !rawBody) {
    return { statusCode: 400, body: "missing_signature_or_body" };
  }

  const expectedSignature = crypto
    .createHmac("sha256", WEBHOOK_SECRET)
    .update(rawBody)
    .digest("hex");

  // Constant-time compare, so the signature can't be guessed a character at a time from response timing.
  const sigA = Buffer.from(expectedSignature), sigB = Buffer.from(String(signature));
  if (sigA.length !== sigB.length || !crypto.timingSafeEqual(sigA, sigB)) {
    // Not a genuine Razorpay request — reject without processing anything.
    return { statusCode: 401, body: "invalid_signature" };
  }

  let payload;
  try {
    payload = JSON.parse(rawBody);
  } catch (e) {
    return { statusCode: 400, body: "invalid_json" };
  }

  if (payload.event === "payment.failed") {
    // Real gap found while going through the checklist: failed payments
    // were being acknowledged and completely ignored -- no record, no
    // notification, nothing. A full customer-facing dunning email system
    // is disproportionate at zero paying users; what actually matters at
    // this stage is that a real, in-progress payment failure gets NOTICED
    // so it can be followed up personally. Writing it into the same event
    // store track.js uses, so it surfaces automatically in both the stats
    // page and the daily usage digest's issue list -- no separate
    // notification system needed, reuses what already exists.
    try {
      const failedPayment = payload.payload && payload.payload.payment && payload.payload.payment.entity;
      const store = getStore({
        name: "vaara-events",
        siteID: process.env.NETLIFY_SITE_ID,
        token: process.env.NETLIFY_TOKEN,
      });
      const ts = new Date().toISOString();
      const day = ts.slice(0, 10);
      const dayKey = `events-${day}`;
      const existing = (await store.get(dayKey, { type: "json" })) || [];
      existing.push({
        event: "payment_failed",
        ts,
        email: failedPayment && failedPayment.email,
        amount: failedPayment && failedPayment.amount,
        errorReason: failedPayment && failedPayment.error_reason,
        message: (failedPayment && failedPayment.error_description) || "Payment failed",
      });
      await store.setJSON(dayKey, existing);
    } catch (e) {
      // Even if recording the failure fails, don't let that break the
      // webhook response -- Razorpay still needs its 200 either way.
    }
    return { statusCode: 200, body: "payment_failed_recorded" };
  }

  if (payload.event !== "payment.captured") {
    // Acknowledge anything else without acting on it -- Razorpay expects
    // a 200 or it will keep retrying the webhook.
    return { statusCode: 200, body: "ignored_event" };
  }

  const paymentEntity = payload.payload && payload.payload.payment && payload.payload.payment.entity;
  if (!paymentEntity) {
    return { statusCode: 400, body: "missing_payment_entity" };
  }

  const amountPaise = paymentEntity.amount;
  const currency = paymentEntity.currency;
  const email = normalizeEmail(paymentEntity.email);

  if (currency !== "INR") {
    // Outside-India plans run through PayPal, not Razorpay — nothing to do here.
    return { statusCode: 200, body: "non_inr_ignored" };
  }

  // 4 Dec 2026: ₹49 and ₹99 are now the 2027 calendar's two prices. The meal planner's Razorpay pages
  // were switched off on 27 Nov 2026, so a payment of these amounts is a calendar purchase: keep it for
  // the calendar's payment check (cal27-pay.js) and do not grant a meal-plan subscription for it.
  // If the meal planner is ever sold again at ₹49 or ₹99, this needs a way to tell the two apart.
  if (amountPaise === 4900 || amountPaise === 9900) {
    try {
      await require("./cal27-pay.js").record(paymentEntity);
      console.log("razorpay-webhook: 2027 calendar payment kept", { paymentId: paymentEntity.id, amountPaise });
      return { statusCode: 200, body: "cal27_recorded" };
    } catch (err) {
      // A 5xx makes Razorpay send it again, which is what we want: the person is waiting for their files.
      console.error("razorpay-webhook: could not keep 2027 calendar payment", paymentEntity.id, err.message);
      return { statusCode: 500, body: "cal27_write_failed" };
    }
  }

  const matchedPlan = PLAN_MAP.find(p => p.amountPaise === amountPaise);
  if (!matchedPlan) {
    // A real payment came in but the amount doesn't match any known plan —
    // don't silently drop it. Log it so it's visible, even if it can't be
    // auto-granted.
    console.error("razorpay-webhook: payment.captured with unrecognized amount", { amountPaise, email, paymentId: paymentEntity.id });
    return { statusCode: 200, body: "unrecognized_amount_logged" };
  }

  if (!email) {
    console.error("razorpay-webhook: payment.captured with no email — needs manual grant via admin.js", { paymentId: paymentEntity.id, plan: matchedPlan.plan });
    return { statusCode: 200, body: "no_email_logged" };
  }

  try {
    const subStore = getStore({ name: "vaara-subscriptions", siteID: process.env.NETLIFY_SITE_ID, token: process.env.NETLIFY_TOKEN });
    const key = `sub-${email}`;
    const existing = await subStore.get(key, { type: "json" });

    // Extend from the later of "now" or their current expiry, so a renewal
    // stacks on top of remaining time instead of overwriting it.
    const base = (existing && existing.until && new Date(existing.until) > new Date())
      ? new Date(existing.until)
      : new Date();
    base.setDate(base.getDate() + matchedPlan.days);

    await subStore.set(key, JSON.stringify({
      until: base.toISOString(),
      plan: matchedPlan.plan,
      lastPaymentId: paymentEntity.id,
      grantedVia: "razorpay_webhook",
    }));

    console.log("razorpay-webhook: granted access", { email, plan: matchedPlan.plan, until: base.toISOString(), paymentId: paymentEntity.id });

    return { statusCode: 200, body: "access_granted" };
  } catch (err) {
    console.error("razorpay-webhook: failed to write subscription", err.message);
    // Still return 200 — the payment is real and captured regardless of
    // whether our storage write succeeded; a 5xx here just makes Razorpay
    // retry the webhook, it doesn't retry the missing grant logic itself.
    // The paymentId is logged above either way, so it's recoverable by hand.
    return { statusCode: 200, body: "grant_write_failed_logged" };
  }
};
