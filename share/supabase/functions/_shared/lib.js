// Pricing + Razorpay signature helpers. Pure ESM: runs on Deno (edge functions)
// and Node 18+ (tests use the same WebCrypto).

export const TAX_RATE = 0.18;
export const SHIPPING = 50;
export const COD_FEE = 50;

// products: [{ id, name, price }]  items: [{ id, qty }]
export function computeTotals(products, items, paymentMethod) {
  const byId = new Map(products.map((p) => [Number(p.id), p]));
  const lineItems = [];
  let subtotal = 0;

  for (const item of items) {
    const p = byId.get(Number(item.id));
    const qty = Number(item.qty);
    if (!p) throw new Error("Unknown product: " + item.id);
    if (!Number.isInteger(qty) || qty < 1 || qty > 99) {
      throw new Error("Invalid quantity for product " + item.id);
    }
    subtotal += p.price * qty;
    lineItems.push({
      product_id: p.id,
      product_name: p.name,
      price: p.price,
      quantity: qty,
    });
  }
  if (lineItems.length === 0) throw new Error("Empty cart");

  const tax = Math.round(subtotal * TAX_RATE);
  const codFee = paymentMethod === "cod" ? COD_FEE : 0;
  return {
    lineItems,
    subtotal,
    tax,
    shipping: SHIPPING,
    codFee,
    total: subtotal + tax + SHIPPING + codFee,
  };
}

export async function hmacSha256Hex(secret, message) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(message));
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export function timingSafeEqual(a, b) {
  a = String(a);
  b = String(b);
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function verifyRazorpaySignature(secret, { orderId, paymentId, signature }) {
  if (!orderId || !paymentId || !signature) return false;
  const expected = await hmacSha256Hex(secret, orderId + "|" + paymentId);
  return timingSafeEqual(expected, signature);
}
