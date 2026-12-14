// POST /functions/v1/razorpay-webhook  (verify_jwt = false)
// Razorpay calls this on payment.captured / order.paid. Signature is checked
// against RAZORPAY_WEBHOOK_SECRET, then the matching order is marked paid.
// This covers users who close the tab before the client-side verify call.
import { createClient } from "npm:@supabase/supabase-js@2";
import { hmacSha256Hex, timingSafeEqual } from "../_shared/lib.js";

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });

  const raw = await req.text();
  const signature = req.headers.get("x-razorpay-signature") ?? "";
  const secret = Deno.env.get("RAZORPAY_WEBHOOK_SECRET")!;

  const expected = await hmacSha256Hex(secret, raw);
  if (!timingSafeEqual(expected, signature)) {
    return new Response("Invalid signature", { status: 400 });
  }

  const event = JSON.parse(raw);
  const payment = event?.payload?.payment?.entity;
  const order = event?.payload?.order?.entity;
  const rzpOrderId = payment?.order_id ?? order?.id;
  if (!rzpOrderId) return new Response("ignored", { status: 200 });

  const admin = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
  );

  // Only flip orders that are still awaiting payment.
  await admin
    .from("orders")
    .update({
      payment_status: "paid",
      order_status: "confirmed",
      razorpay_payment_id: payment?.id ?? null,
    })
    .eq("razorpay_order_id", rzpOrderId)
    .eq("payment_status", "created");

  return new Response("ok", { status: 200 });
});
