// POST /functions/v1/payments
// Body: { action: "create", items: [{id, qty}], address, paymentMethod: "razorpay"|"cod" }
//    or { action: "verify", razorpay_order_id, razorpay_payment_id, razorpay_signature }
// Requires the caller's Supabase session (verify_jwt). All prices are computed
// here from the products table; the client never sends amounts.
import { createClient } from "npm:@supabase/supabase-js@2";
import { computeTotals, verifyRazorpaySignature } from "../_shared/lib.js";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json" },
  });
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const url = Deno.env.get("SUPABASE_URL")!;
  const anon = Deno.env.get("SUPABASE_ANON_KEY")!;
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const rzpKey = Deno.env.get("RAZORPAY_KEY_ID")!;
  const rzpSecret = Deno.env.get("RAZORPAY_KEY_SECRET")!;

  const userClient = createClient(url, anon, {
    global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } },
  });
  const { data: auth } = await userClient.auth.getUser();
  if (!auth?.user) return json({ error: "Not signed in" }, 401);

  const admin = createClient(url, service);

  let body: any;
  try {
    body = await req.json();
  } catch {
    return json({ error: "Invalid JSON" }, 400);
  }

  try {
    if (body.action === "create") {
      return await createOrder(body, auth.user.id, admin, rzpKey, rzpSecret);
    }
    if (body.action === "verify") {
      return await verifyPayment(body, auth.user.id, admin, rzpSecret);
    }
    return json({ error: "Unknown action" }, 400);
  } catch (e) {
    console.error(e);
    return json({ error: (e as Error).message }, 400);
  }
});

async function createOrder(body: any, userId: string, admin: any, rzpKey: string, rzpSecret: string) {
  const { items, address, paymentMethod } = body;
  if (!Array.isArray(items) || !address?.fullName || !["razorpay", "cod"].includes(paymentMethod)) {
    throw new Error("items, address and paymentMethod ('razorpay'|'cod') are required");
  }

  const ids = [...new Set(items.map((i: any) => Number(i.id)))];
  const { data: products, error } = await admin
    .from("products")
    .select("id, name, price")
    .in("id", ids)
    .eq("active", true);
  if (error) throw error;

  const totals = computeTotals(products ?? [], items, paymentMethod);
  const orderId =
    "ORD" +
    Date.now().toString(36).toUpperCase() +
    Math.random().toString(36).slice(2, 6).toUpperCase();

  const row = {
    order_id: orderId,
    user_id: userId,
    customer_name: address.fullName,
    customer_email: address.email || null,
    customer_phone: address.mobileNumber,
    delivery_address: {
      line1: address.addressLine1,
      line2: address.addressLine2 || "",
      city: address.city,
      state: address.state,
      pincode: address.pincode,
      country: address.country || "India",
      instructions: address.deliveryInstructions || "",
    },
    items: totals.lineItems,
    subtotal: totals.subtotal,
    tax_amount: totals.tax,
    shipping_charge: totals.shipping,
    cod_fee: totals.codFee,
    total_amount: totals.total,
    payment_method: paymentMethod,
    payment_status: paymentMethod === "cod" ? "pending" : "created",
    order_status: paymentMethod === "cod" ? "confirmed" : "pending",
    order_date: new Date().toISOString(),
    estimated_delivery: new Date(
      Date.now() + (paymentMethod === "cod" ? 5 : 3) * 86400000
    ).toISOString(),
  };

  const { data: saved, error: insErr } = await admin.from("orders").insert(row).select().single();
  if (insErr) throw insErr;

  if (paymentMethod === "cod") {
    return json({ orderId, databaseId: saved.id, breakdown: totals, razorpay: null });
  }

  const rzpRes = await fetch("https://api.razorpay.com/v1/orders", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Basic " + btoa(`${rzpKey}:${rzpSecret}`),
    },
    body: JSON.stringify({
      amount: totals.total * 100, // paise
      currency: "INR",
      receipt: orderId,
      notes: { order_id: orderId },
    }),
  });
  if (!rzpRes.ok) {
    await admin.from("orders").delete().eq("id", saved.id);
    throw new Error("Razorpay order failed: " + (await rzpRes.text()));
  }
  const rzp = await rzpRes.json();
  await admin.from("orders").update({ razorpay_order_id: rzp.id }).eq("id", saved.id);

  return json({
    orderId,
    databaseId: saved.id,
    breakdown: totals,
    razorpay: { orderId: rzp.id, keyId: rzpKey, amount: totals.total * 100 },
  });
}

async function verifyPayment(body: any, userId: string, admin: any, secret: string) {
  const ok = await verifyRazorpaySignature(secret, {
    orderId: body.razorpay_order_id,
    paymentId: body.razorpay_payment_id,
    signature: body.razorpay_signature,
  });
  if (!ok) return json({ error: "Invalid payment signature" }, 400);

  const { data, error } = await admin
    .from("orders")
    .update({
      payment_status: "paid",
      razorpay_payment_id: body.razorpay_payment_id,
      order_status: "confirmed",
    })
    .eq("razorpay_order_id", body.razorpay_order_id)
    .eq("user_id", userId)
    .select("order_id")
    .single();
  if (error) throw error;

  return json({ ok: true, orderId: data.order_id });
}
