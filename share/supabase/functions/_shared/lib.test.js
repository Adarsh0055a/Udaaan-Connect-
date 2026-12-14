// Run: node --test supabase/functions/_shared/lib.test.js
import test from "node:test";
import assert from "node:assert/strict";
import {
  computeTotals,
  hmacSha256Hex,
  timingSafeEqual,
  verifyRazorpaySignature,
} from "./lib.js";

const products = [
  { id: 1, name: "Mango Pickle", price: 180 },
  { id: 2, name: "Honey", price: 450 },
];

test("totals: buys 2x180 + 1x450, GST 18%, shipping 50, no COD fee", () => {
  const t = computeTotals(products, [{ id: 1, qty: 2 }, { id: 2, qty: 1 }], "razorpay");
  assert.equal(t.subtotal, 810);
  assert.equal(t.tax, 146); // 145.8 rounded
  assert.equal(t.shipping, 50);
  assert.equal(t.codFee, 0);
  assert.equal(t.total, 1006);
  assert.equal(t.lineItems.length, 2);
});

test("totals: COD adds the fee", () => {
  const t = computeTotals(products, [{ id: 2, qty: 1 }], "cod");
  assert.equal(t.codFee, 50);
  assert.equal(t.total, 450 + 81 + 50 + 50);
});

test("totals: rejects unknown products, bad qty and empty cart", () => {
  assert.throws(() => computeTotals(products, [{ id: 99, qty: 1 }], "cod"), /Unknown product/);
  assert.throws(() => computeTotals(products, [{ id: 1, qty: 0 }], "cod"), /Invalid quantity/);
  assert.throws(() => computeTotals(products, [{ id: 1, qty: 1.5 }], "cod"), /Invalid quantity/);
  assert.throws(() => computeTotals(products, [], "cod"), /Empty cart/);
});

test("signature: verifies real HMAC and rejects tampering", async () => {
  const secret = "test_secret";
  const orderId = "order_ABC";
  const paymentId = "pay_XYZ";
  const signature = await hmacSha256Hex(secret, orderId + "|" + paymentId);

  assert.equal(await verifyRazorpaySignature(secret, { orderId, paymentId, signature }), true);
  assert.equal(await verifyRazorpaySignature(secret, { orderId, paymentId, signature: signature.replace(/^./, "0") }), false);
  assert.equal(await verifyRazorpaySignature("wrong", { orderId, paymentId, signature }), false);
  assert.equal(await verifyRazorpaySignature(secret, { orderId, paymentId, signature: "" }), false);
  assert.equal(timingSafeEqual("abc", "abc"), true);
  assert.equal(timingSafeEqual("abc", "abd"), false);
  assert.equal(timingSafeEqual("abc", "abcd"), false);
});
