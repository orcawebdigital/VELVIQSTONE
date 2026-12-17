# VELVIQSTONE – Artificial & Fashion Jewellery Store (Node.js)

Full e-commerce website: storefront, customer accounts, admin panel, WhatsApp ordering, Razorpay-ready payments and Cloudinary-ready image storage.
Stack: Node.js 18+, Express, EJS (server-rendered, SEO friendly), SQLite (single file, no database server needed).

## 1. Run it (5 minutes)
```bash
npm install
cp .env.example .env        # Windows: copy .env.example .env
npm start                   # opens on http://localhost:3000
```
First start creates the database in `./data` and loads 24 jewellery products (from your photos), 3 categories, 4 collections, 17 policy/info pages, 8 blog articles, home-page sections and 5 **inactive** sample coupons.

### Create the admin account (first time only)
1. Open `http://localhost:3000/admin/setup`.
2. Enter the **one-time setup code** printed in the terminal (or set `ADMIN_SETUP_KEY` in `.env`), your email and a password (10+ characters).
3. After that, sign in at `/admin/login`. There is no default password. Setup closes itself once an admin exists.

## 2. What you can change from the admin panel (no code)
Products (multiple images, MRP/price/% off, stock, variants, SEO, scheduling, CSV import/export, bulk actions) · Categories · Collections · Coupons · Orders (status, tracking, notes, invoice, packing slip, refunds, manual orders) · Inventory with history · Customers · Reviews moderation · Returns · Support tickets · Grievances · Newsletter subscribers · Homepage sections (order, show/hide, text, images, buttons) · Pages & policies (HTML, revision history) · Blog · Menu, announcement bar, popup · Logo, colours, fonts, animation on/off · Business details, social links, shipping, WhatsApp templates · Media library · Staff roles · Activity log · Integrations status · Launch checklist (dashboard).

## 2b. Website Editor, live preview, search, background
- **Admin → Website Editor**: one page linking everything editable. Editing a homepage section, page, blog post, category, collection or any Settings tab shows a **live preview beside the editor** (your unsaved changes on the real site; nothing goes live until Save).
- **Visual Editor** (Admin → Visual Editor): your website opens inside the admin. Hover anything (gold dashed outline) and tap it to open its editor: text, pictures, sections, products, menu, announcement bar, reels, footer, pages. The same tap-to-edit works in the live preview next to every editor (switch it off with "Click to edit"). If you hide a preview, use the "Show preview" button to bring it back.
- **Search**: press `Ctrl+K` (or `/`) in admin, type what you want (English or Hinglish: "logo badlo", "kapda", "gem chota", "add product", an order number…) and press Enter to jump straight to the exact field.
- **Admin → Background & Effects**: silk video loop (upload your own MP4), still image, darkness, scroll effect, animations on/off.
- **Admin → Hero Video**: HD landscape loop behind the homepage hero (plus a lighter 720p file for phones). **Admin → Reels & Posts**: 4 vertical reels shown side by side, all playing together (phones use the `-sd.mp4` versions of the built-in reels). Posts are shown 4:5.
- **Header menu**: Admin → Navigation & Header → "How many menu links show in the header bar" (rest go under More).
- Built-in assets: `public/media/bg/` (silk), `public/media/hero/`, `public/media/reels/`.

## 3. Cloudinary (add later)
Put the keys in `.env`, restart:
```
CLOUDINARY_CLOUD_NAME= CLOUDINARY_API_KEY= CLOUDINARY_API_SECRET= CLOUDINARY_FOLDER=velviqstone
```
Until then images are stored in `public/uploads`. After adding keys: Admin → Integrations → **Migrate local images**, or run `npm run migrate-media`. It uploads every local image, saves the Cloudinary public IDs and URLs, skips images already uploaded and keeps product-image links. All new uploads go to Cloudinary automatically (folders `velviqstone/products`, `…/banners`, etc.). Uploads are signed on the server; the secret never reaches the browser.

## 4. Razorpay (add later)
1. Add `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `NEXT_PUBLIC_RAZORPAY_KEY_ID` (same as key id) and `RAZORPAY_WEBHOOK_SECRET` to `.env`, restart.
2. In the Razorpay Dashboard add webhook `https://YOUR-DOMAIN/webhooks/razorpay` with events `payment.captured`, `payment.failed`, `order.paid`, `refund.processed` and use the same secret.
3. Use `rzp_test_…` keys first (test mode), then `rzp_live_…`.
Until keys exist, the "Pay online" option is shown as unavailable and WhatsApp ordering keeps working. Orders become **Paid only after server-side signature + payment status verification** (or a verified webhook). Webhooks are idempotent. Refunds (full/partial) can be issued from the order page.

**Pages Razorpay reviewers usually check** (all present, linked in footer, editable): About Us, Contact Us (email, phone, address), Privacy Policy, Terms & Conditions, Shipping & Delivery, Returns/Refunds/Exchange, Cancellation, Payment Policy, plus clear INR pricing, working checkout, grievance page. Before applying: add your **legal business name, full address + PIN, GSTIN if applicable and grievance officer** in Admin → Store Settings. Approval is decided by Razorpay and is not guaranteed.

## 5. WhatsApp ordering
Number `+91 62658 07575` (editable). From product page, bag or checkout the customer chooses **Order via WhatsApp**: the order is saved first (Pending Confirmation, Unpaid, stock reserved), a preview of exactly what will be shared is shown, then WhatsApp opens with the pre-filled message (all items, coupon, shipping, total, address). Opening WhatsApp never confirms or pays the order. Message templates are editable (Settings → Payments & WhatsApp).

## 6. Email (optional)
Set `SMTP_*` in `.env` for order emails, account verification and password reset. Without SMTP, accounts are auto-verified and password-reset links are printed in the server console.

## 7. Deploy
Any VPS or Node host (Render, Railway, DigitalOcean, etc.): set `NODE_ENV=production`, `APP_URL=https://your-domain`, a long random `AUTH_SECRET`, run behind HTTPS (cookies are `secure` in production), `npm start`. SQLite needs a **persistent disk** for the `data/` and `public/uploads/` folders (or use Cloudinary for images). Back up with: `cp data/velviqstone.db backups/velviqstone-$(date +%F).db` (schedule daily with cron). Restore by stopping the app and copying the file back.

## 8. Tests
`npm test` (37 pages load) and `node scripts/flow-test.js` (cart, coupon, WhatsApp order, tracking, accounts, admin setup, product upload, sanitising, webhook signature & idempotency, CSRF).

## 9. Before you go live (checklist is also on the admin dashboard)
- Enter legal name, address, PIN, GSTIN (if any), grievance officer.
- **Replace sample stock (10 each), prices and MRPs.** Seed prices/MRP are suggestions made from the photos and must be verified. Add real specifications; none are published that you did not enter.
- Review every policy page. Set Instagram / Facebook / YouTube links (icons appear as links only when filled).
- Configure Razorpay, Cloudinary, SMTP; make a test order on test mode.
- Turn on coupons you want (all 5 samples are inactive).

## 10. Honest scope notes
Included and tested: everything above. **Not included:** Google login, phone-OTP login, admin 2FA, live courier tracking/aggregator integration (tracking numbers and links are entered manually), compare-products page, pincode serviceability list (delivery is India-wide with flat charge). Conversion rate is not shown because it needs visitor tracking (connect Google Analytics via Admin → SEO; it only loads after cookie consent). Reviews are never auto-generated; only customers with a delivered order can review.


## Sign-in with Google, email code (OTP) and email link
Customers can sign in with Google, a 6-digit email code, an emailed link, or a password. Turn each on or off in **Admin → Google & Login**.
1. **Google:** Google Cloud Console → APIs & Services → Credentials → Create credentials → OAuth client ID → *Web application*. Under *Authorized redirect URIs* add `https://YOUR-DOMAIN/account/google/callback` (and `http://localhost:3000/account/google/callback` for testing). Put `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` in `.env` (or paste them in Admin → Google & Login), set `APP_URL` to your site address, restart. Admin → Integrations has a "Test" button.
2. **Email code and link:** these need SMTP so the code can be emailed. For Gmail use `SMTP_HOST=smtp.gmail.com`, `SMTP_PORT=587`, `SMTP_USER=you@gmail.com` and a Google **App Password** as `SMTP_PASS`. Codes and links are stored only as hashes, work once, expire (code: 10 min, link: 15 min), allow 5 wrong tries, and are limited to 5 requests per email per hour. Set a long random `AUTH_SECRET` in `.env`.
3. Only customer accounts can use these. Staff sign in at `/admin/login` with their password.

## Shiprocket (courier) and other integrations
- **Shiprocket:** create an API user in Shiprocket (Settings → API), then set `SHIPROCKET_EMAIL` and `SHIPROCKET_PASSWORD` in `.env`. In Admin → Shiprocket settings enter your pickup location name (exactly as in Shiprocket) and parcel size. Open any order and press **Ship with Shiprocket**: it creates the order, assigns a courier, schedules pickup, saves the tracking number and emails the customer. For automatic delivery updates add the webhook `https://YOUR-DOMAIN/webhooks/shiprocket` in Shiprocket with the same value as `SHIPROCKET_WEBHOOK_TOKEN` (sent as the `x-api-key` header). "Refresh courier status" on an order also pulls the latest status.
- **Razorpay, Cloudinary, SMTP, WhatsApp:** already built in; see Admin → Integrations for live status and test buttons.
- **Full interactive demo:** `velviqstone-full-demo.html` (sent separately) simulates all of the above in the browser. It needs no keys; your live site needs the real keys.
