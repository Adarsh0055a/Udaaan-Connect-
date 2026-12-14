# Udaaan Connect — Traditional & Artisan Marketplace

Static HTML storefront + Supabase (auth, Postgres, edge functions) + Razorpay payments.
No build step for the pages. Prices are always recomputed server-side.

## How it works

```
browser (HTML + inline JS)
  ├─ login.html ─────────────► Supabase Auth (email/password)
  ├─ products/cart ──────────► localStorage cartItems
  ├─ payment-address ────────► POST /functions/v1/payments {action:"create"}
  │                              └─ recomputes totals from products table
  │                              └─ inserts order, creates Razorpay order
  ├─ payment-process ────────► Razorpay checkout
  │                              └─ POST /functions/v1/payments {action:"verify"}
  │                                 └─ HMAC signature check → payment_status=paid
  └─ thankyou/ordersdetails ─► read own orders (RLS: user_id = auth.uid())
```

Client sends only `{ id, qty }` and the address. It never sends amounts.
`razorpay-webhook` is a fallback for users who close the tab after paying.

## Files

| File | Purpose |
|---|---|
| `index.html` | Landing page. |
| `home.html` | Alternate landing page. |
| `products.html` | Product listing; reads `products.json`, writes cart to localStorage. |
| `products.json` | Static catalog (id, name, price, category, image, unit). Mirrored into the `products` table by the migration. |
| `login.html` | Supabase sign-in / sign-up. Honors `?next=<page>.html`; redirects if already signed in. |
| `sell.html` | Seller submission form → `seller_submissions` (requires login). |
| `ordersdetails.html` | Buyer + seller order lists (requires login; RLS scopes rows). |
| `payment-method.html` | Choose Razorpay/COD; stores display totals and method in `checkoutData`. |
| `payment-address.html` | Delivery address; creates the order via the `payments` function. |
| `payment-process.html` | Opens Razorpay with the server-created order, then calls `verify`. |
| `thankyou.html` | Order confirmation; loads order by `?order=<order_id>` from the DB. |
| `config.js` | **Generated, committed**: public config (`window.APP_CONFIG`). Regenerate with `build-config.js`. |
| `auth.js` | Shared client (`window.sb`), `currentUser()`, `requireAuth()` (redirects to login with `?next=`), `signOut()`. Must load after supabase-js and before page scripts. |
| `build-config.js` | Zero-dependency `.env` → `config.js` generator. `--check` runs a self-test. |
| `.env.example` | Template for local secrets; copy to `.env` (git-ignored, never commit). |
| `supabase/migrations/001_init.sql` | Tables: `products` (seeded), `orders`, `seller_submissions`, `users`; RLS policies. |
| `supabase/functions/_shared/lib.js` | `computeTotals()` (GST 18%, shipping ₹50, COD ₹50) and `verifyRazorpaySignature()`. |
| `supabase/functions/_shared/lib.test.js` | `node:test` suite for the above. |
| `supabase/functions/payments/index.ts` | `create` (price server-side, insert order, create Razorpay order) and `verify` (signature → mark paid). JWT required. |
| `supabase/functions/razorpay-webhook/index.ts` | Verifies `x-razorpay-signature` over the raw body; marks still-unpaid orders paid. No JWT (Razorpay can't send one). |
| `supabase/config.toml` | Function JWT settings (`payments` on, `razorpay-webhook` off). |

## Environment

`.env` (local only — feeds `build-config.js`):

| Var | Secret? | Where used |
|---|---|---|
| `SUPABASE_URL` | no | `config.js`, functions |
| `SUPABASE_ANON_KEY` | no (public by design) | `config.js`, `auth.js` client |
| `SUPABASE_SERVICE_ROLE_KEY` | **yes** | edge functions only — bypasses RLS |
| `RAZORPAY_KEY_ID` | no (public) | `config.js`, functions |
| `RAZORPAY_KEY_SECRET` | **yes** | edge functions only |
| `RAZORPAY_WEBHOOK_SECRET` | **yes** | webhook function only |

Only URL, anon key, and Razorpay key id end up in `config.js`. The secrets go into Supabase function secrets, never into the static site.

## Deploy

Prereqs: Supabase CLI logged in (`supabase login`), project linked (`supabase link --project-ref <ref>`), Razorpay account (test keys work).

1. **Config**
   ```
   copy .env.example .env    # then fill values
   node build-config.js
   ```
2. **Database** — run `supabase/migrations/001_init.sql` in the Supabase SQL editor (or `supabase db push`). This seeds `products` and enables RLS. Orders created before this schema (no `user_id`) become invisible — intended.
3. **Function secrets**
   ```
   supabase secrets set SUPABASE_SERVICE_ROLE_KEY=... RAZORPAY_KEY_ID=... RAZORPAY_KEY_SECRET=... RAZORPAY_WEBHOOK_SECRET=...
   ```
   `SUPABASE_URL` and `SUPABASE_ANON_KEY` are injected automatically.
4. **Deploy functions**
   ```
   supabase functions deploy payments
   supabase functions deploy razorpay-webhook --no-verify-jwt
   ```
5. **Razorpay webhook** — Dashboard → Settings → Webhooks: URL `https://<project>.supabase.co/functions/v1/razorpay-webhook`, events `payment.captured` and `order.paid`, same secret as `RAZORPAY_WEBHOOK_SECRET`. Switch `rzp_test_` → `rzp_live_` keys (in `.env` + secrets) for production.
6. **Serve the pages** — any static host (GitHub Pages, Netlify, S3). `config.js` must ship with them.
7. **Verify**
   ```
   node build-config.js --check
   node --test supabase/functions/_shared/lib.test.js
   ```
   Manual smoke test: sign up → add to cart → COD checkout → appears in `ordersdetails.html`; repeat with Razorpay test card `4111 1111 1111 1111`.

## Security notes

- All totals are computed in `payments/index.ts` from the `products` table; tampering with localStorage changes nothing that is charged.
- Order reads are RLS-scoped to `user_id = auth.uid()`. There is deliberately no client INSERT/UPDATE policy on `orders`.
- Payment success requires a valid Razorpay HMAC signature (`verify` or webhook), not a client claim.
- Auth guards run on `sell`, `ordersdetails`, `payment-method`, `payment-address`, `payment-process`, `thankyou`.
- Known tradeoff: pages load Tailwind from the CDN — fine at this scale; switch to a compiled stylesheet if you need a strict CSP or offline builds.
