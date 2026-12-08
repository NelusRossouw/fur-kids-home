# Fur Kids Home Sitters website

The website for **Fur Kids Home Sitters**, trusted pet sitters across the Eastern Cape (based in Gqeberha).
Live address: https://www.furkidshome.co.za (plain furkidshome.co.za forwards to it, see
`redirect/` below). The Cloudflare address https://fur-kids-home.pages.dev also still works.

It's a plain static site: HTML, CSS and a little JavaScript. There's nothing to install
and no framework to update, so it's cheap and simple to host.

## What's in here

```
public/                 The website itself (this is what gets hosted)
  index.html            Home
  how-it-works.html     How it works, plus FAQ
  services.html         Services and guide prices
  book.html             Book a sitter (request form)
  become-a-sitter.html  Sitter application form
  about.html            Trust and vetting, about us
  sitters.html          Our sitters, filterable by town and suburb (approved sitters who agreed to be shown)
  review.html           "How did we do?" page that sends clients to your Google review link
  contact.html          Contact details and message form
  terms.html            Terms (placeholder, needs an attorney's review)
  privacy.html          POPIA privacy notice (placeholder, needs review)
  404.html              Page not found
  admin/index.html      Private admin dashboard (sign-in only, not linked from the site)
  sitter/index.html     Sitter portal: approved sitters see their bookings and check in
  my/index.html         Owner portal: pet owners see their bookings, sitter and live check-ins
  css/styles.css        All styles and brand colours
  js/settings.js        WhatsApp number, emails, social links  <- edit this
  js/site.js            Menu, WhatsApp/email links
  js/forms.js           Sends the forms to Supabase
  js/admin.js           The admin dashboard (including the Calendar tab: bookings and sitter days off by date)
  js/sitters.js         Loads the public sitter list for sitters.html
  js/address.js         Address lookup on the booking and sitter forms (Geoapify)
  js/pets.js            Pet list (name, type, age, photo) on the booking form
  js/photos.js          Shrinks and uploads photos to private storage
  js/sitter-portal.js   The sitter portal
  js/owner-portal.js    The owner portal
  js/config.example.js  Example of the generated Supabase config
  img/                  Logos and the social sharing image
  _headers              Security headers (Cloudflare Pages / Netlify)
scripts/build-config.mjs  Writes js/config.js from the host's environment variables
supabase/schema.sql       Database tables and security rules
supabase/migrations/      Changes to apply to the live project, in date order
supabase/make-admin.sql   Gives your login access to the admin dashboard
supabase/functions/       Edge Functions (notify-checkin: check-in emails via Resend;
                          pay, admin-payments, yoco-webhook: payments and Zoho invoices)
```

## Everyday changes

- **WhatsApp number:** `whatsappNumber` in `public/js/settings.js`, digits only in international
  format. It is `"27799439793"` (079 943 9793). Change it there and every WhatsApp button and the
  footer number update. Left empty, every WhatsApp button falls back to email and the floating
  WhatsApp button is hidden. The footers also have the number typed in (`data-wa-number`) for
  visitors without JavaScript, so update those too.
- **Social links:** `facebookUrl`, `instagramUrl` and `tiktokUrl` (https://www.tiktok.com/@fur.kids.home.sitt) in the same file.
- **Google reviews:** `googleReviewUrl` in the same file is the Google Business Profile's
  **Ask for reviews** link (`https://g.page/r/CR1HdTkbCkVuEBM/review`). It shows the "Leave us a
  Google review" links, and owners who give 4 or 5 stars are asked to copy their review to Google.
  Left empty, those links stay hidden and `/review.html` asks for feedback by the contact form.
- **Prices and text:** edit the HTML pages directly. Prices show as "from" prices: the
  final price depends on the extras in the quote.
- **Areas (province > town or city > suburb):** the list lives in `public/js/areas-data.js`
  and in the Supabase tables `provinces`, `towns` and `suburbs`. The site shows the live
  Supabase list when it can, and the file otherwise, so add a new town or suburb in both:
  add it to the file, then run `node scripts/build-areas-sql.mjs` and paste the output in the
  SQL Editor (it only adds or updates rows). Only the Eastern Cape is switched on. To open
  another province later: `update public.provinces set active = true where code = 'western-cape';`,
  set `active: true` on it in the file, and add its towns.

## Hosting (free): Cloudflare Pages

Recommended because it's free with no bandwidth limit, has servers in Johannesburg and
Cape Town, and redeploys automatically every time a change is merged on GitHub.

1. Sign up at https://dash.cloudflare.com (free plan).
2. **Workers & Pages > Create > Pages > Connect to Git**, and pick `fur-kids-home`.
3. Build settings:
   - Framework preset: **None**
   - Build command: `node scripts/build-config.mjs`
   - Build output directory: `public`
4. Under **Environment variables**, add (once Supabase exists, see below):
   - `SUPABASE_URL` = your project URL, e.g. `https://abcd1234.supabase.co`
   - `SUPABASE_ANON_KEY` = the **publishable** key, starting `sb_publishable_` (Project Settings >
     API Keys). Never the secret key (`sb_secret_...`) or the `service_role` key.
   - `GEOAPIFY_KEY` (optional) = turns on the address lookup on the booking form. Free account at
     https://www.geoapify.com (3,000 lookups a day, no card). In its dashboard, restrict the key to
     your domains (`www.furkidshome.co.za`, `fur-kids-home.pages.dev`). Without it, the address box is
     a normal text box.
5. Deploy. You get a free `*.pages.dev` address to check before the domain is live.
6. **Custom domains**: `www.furkidshome.co.za` is set up (a CNAME at Vox pointing to
   `fur-kids-home.pages.dev`). The DNS stays at Vox, and the Vox MX and TXT records stay as
   they are so email keeps working.
7. **Plain furkidshome.co.za** still points to Vox shared hosting (it can't be a CNAME at Vox).
   `redirect/.htaccess` and `redirect/index.html` from this repo are uploaded to that hosting's
   web folder (`www/html`), and it forwards every visit to `https://www.furkidshome.co.za`.
   A free Let's Encrypt certificate is installed there for `furkidshome.co.za`. The `.htaccess`
   leaves `/.well-known/` alone so the certificate can renew by itself every 90 days.
8. `siteUrl` in `public/js/settings.js` is the address used in every link we send (payment,
   review and portal links), whichever address the admin is opened on.

Netlify or Vercel work too, with the same build command and `public` as the output folder.

## Supabase (form data)

The forms write straight into Supabase. Until it's set up, the forms still work: they
open a ready-filled WhatsApp message or email instead, so no request is lost.

The live project is **Fur Kids Home Sitters** (`https://mmqwewexsrddughczwhw.supabase.co`), and
`supabase/schema.sql` has already been applied to it, including the two private storage buckets.
To set up a fresh project from scratch:

1. Create a free project at https://supabase.com.
2. Open **SQL Editor > New query**, paste all of `supabase/schema.sql`, and click **Run**.
3. In **Project Settings > API**, copy the project URL and the publishable (anon) key into the
   hosting environment variables above, then redeploy.
4. New requests appear in **Table Editor** under `booking_requests`, `sitter_applications`
   and `contact_messages`. Use the `status` and `admin_notes` columns to track each one.

### What the security rules do

- Row Level Security is on for every table.
- The website (anon key) can only **add** rows to the three form tables, and only the
  columns a visitor fills in. It can't read anything back, so nobody can download your
  customer list with the key that's in the browser.
- The step 2 tables (profiles, owners, sitters, pets, bookings, visits, reviews, payouts,
  sitter documents) are only for logged-in users later: owners see only their own pets and
  bookings, sitters see only bookings assigned to them, and only admins see sitter documents
  and can change prices, statuses and vetting.
- Never store keys, alarm codes or gate codes in the database.
- The free tier has no automatic backups: export the tables weekly.

## Admin dashboard

Go to `/admin/` on the site (https://www.furkidshome.co.za/admin/) and sign in.
It shows every booking request, sitter application and contact message, and lets you:

- move a booking from **new > contacted > matched > quoted > paid > completed**
- pick the sitter (approved sitters within their travel distance, or who cover that town and suburb, and offer the service, are listed first)
- record the price quoted, the Yoco reference and the date the owner paid
- record the sitter's payout, the EFT date and reference, and see what you keep
- tick off sitter vetting (ID, references, interview, criminal check) and approve sitters
- open WhatsApp, call or email anyone with one tap, with a ready-written first line
- export any tab to CSV (do this weekly: the free tier has no automatic backups)

**Showing a sitter on the website:** open the sitter, tick **Show on the website** (only once
they've agreed), optionally set the name shown (for example "Thandi M.") and a short intro, and
make sure their status is **approved**. They then appear on `/sitters.html` under every town and suburb
they cover. Only their display name, intro, areas, services, pets and completed vetting checks
are public, never their phone, email or full name.

**Allocating a sitter:** each booking shows every approved sitter with their approximate
distance from the owner's house (straight line), nearest first, and flags anyone outside the
travel distance they gave (sitters choose up to 100 km from home), or who doesn't offer that service.
It also shows each sitter's preferred starting rate for that service, from their application.
Without a map pin, sitters are matched on the towns and suburbs they cover. Pet photos, the emergency vet and
the sitter's photo and home address show in the booking and sitter views. Photos are private:
they're shown to you through links that expire after an hour.

**After a completed sit:** open the booking and use **Ask for a review on WhatsApp** to send the
owner a ready-written message with your review link.

**One-time setup**

1. Supabase > **Authentication > Sign In / Providers**: turn off **Allow new users to sign up**,
   so only accounts you create can sign in.
2. **Authentication > Users > Add user > Create new user**: your email and a strong password,
   with **Auto Confirm User** ticked.
3. **SQL Editor**: run `supabase/make-admin.sql` with your email filled in.

Security: the page uses the same public key as the forms. What protects the data is Row Level
Security: only a login marked `admin` in `profiles` can read or change anything. The page is
hidden from search engines and never cached.

## Sitter portal

Approved sitters sign in at `/sitter/` to see the bookings you've assigned them. The address,
owner's number, pets (with photos), care notes and vet appear once the booking is **paid**. At
each visit they tap one-tap status buttons (Arrived at the house, Fed, Walked, Medicine given, All
well, Leaving the house, Running late) or send a photo and note: the kind, the time, their phone's location (if they allow it; not for running late), a photo and a note
are saved, and show in the owner portal and on the booking in your admin with how far from the house
they were. Nothing is sent on WhatsApp.

**Changing the sitter's photo.** The photo from the application is the sitter's profile photo. Owners
see it in the owner portal once a booking is paid, and on the Our sitters page if the sitter is shown
there. Two ways to change it:
- The sitter: in the portal, **Change photo** under their name, then **Take a selfie** or **Choose from
  gallery**, then **Save photo**.
- You: open the sitter in the admin, **Change photo** (or **Add a photo**) near the bottom, choose the
  file, **Save photo**.
The photo is shrunk and its location data removed before upload, and the old photo is deleted. Setup:
run `supabase/migrations/20261128n_sitter_photo.sql` once in the Supabase SQL Editor.

**One-time setup** (Supabase > Authentication > URL Configuration):
- Site URL: `https://www.furkidshome.co.za`
- Redirect URLs: `https://www.furkidshome.co.za/sitter/`, `https://www.furkidshome.co.za/my/`,
  `https://fur-kids-home.pages.dev/sitter/` and `https://fur-kids-home.pages.dev/my/`

**Giving a sitter a login:** approve them in the admin, then in Supabase go to **Authentication >
Users > Invite user** and enter the email from their application. They get an email, set a
password, and their login links to their application automatically. If they forget their
password, they use "Forgot your password?" on the portal. (Supabase's built-in emails are limited
to a few an hour on the free plan; that's plenty for invites.)

**Check-in emails** to you and the owner are built (`supabase/functions/notify-checkin`) but stay
off until email is set up:
1. Create a free account at https://resend.com and add the domain `furkidshome.co.za`; add the DNS
   records it shows at Vox (done: TXT `resend._domainkey`, CNAMEs `rsend` and `send`, TXT `_dmarc`
   `v=DMARC1; p=none;`; Vox wants TXT values in quotes). Once Resend says **Verified**, create an
   API key with **Sending access** for `furkidshome.co.za` only.
2. Supabase > Edge Functions: deploy `notify-checkin` (or ask Claude), then under **Secrets** add
   `RESEND_API_KEY`, `NOTIFY_FROM` = `Fur Kids Home Sitters <bookings@furkidshome.co.za>` and
   `ADMIN_EMAIL` = `bookings@furkidshome.co.za`.

## Owner portal (pet owners)

Pet owners sign in at `/my/` (linked as "Pet owner sign in" in every page footer). They see:

- every booking linked to their customer record, with its status and, while it's waiting for payment, a **Pay now** button
- once a booking is **paid**: the sitter's name, photo, short intro, completed checks, rating (from the minimum number of reviews), and Call / WhatsApp buttons
- every check-in: date, time, the sitter's note, the photo, and whether the sitter was at the house. The page checks for new check-ins every 30 seconds while it's open (and straight away when the owner comes back to it), so there's no need to WhatsApp the owner after each visit
- after a completed booking: a **Rate your sitter** button (until they've left a review)

They can tap a check-in's location badge to see on a map where it was recorded (check-ins only happen during their own paid booking). They never see the sitter's payout or home address, or any admin notes. Everything comes through the
`claim_customer_profile()` and `my_bookings()` database functions, which only return that owner's own bookings.
The owner portal can be installed on a phone like the sitter app ("Fur Kids").

**Setup:** run `supabase/migrations/20261128l_owner_portal.sql` and then `20261128m_owner_portal_links.sql` once in the
Supabase SQL Editor (in the project files both are in `run-in-supabase-owner-portal.sql`), then run the audit trail SQL again.

**Giving an owner access: the private link (no Supabase needed).** Open the booking (quoted, paid or completed) or the
customer in the admin and press **Create owner portal link**. Send it with the ready-written **Owner portal link**
WhatsApp, usually right after payment. Tapping `/my/#k=<key>` signs the owner in straight away: no email, no password.

- The key is 32 random characters (128 bits). Behind it is a login that only exists for that link, with a made-up email
  (`owner-<customer id>@links.furkidshome.co.za`) that is never mailed; the key is its password. `owner_link_login(key)`
  swaps a valid key for that email and the page signs in with the two. After that the normal owner rules apply.
- It works until 60 days after the customer's last booking ends (at least 60 days). Opening a newer booking moves the
  date out and keeps the same link, so old messages still work.
- **Make a new link** replaces it and **Turn off link** ends it: the old link, and anyone signed in with it, stop at once.
- Only admins can create, see or turn off links (`owner_portal_link()`, `revoke_owner_portal_link()`).

**Optional: email and password login.** Supabase > **Authentication > Users > Invite user** with the email on their
customer record still works; the login links to the customer by email. For invites and password resets, add
`https://fur-kids-home.pages.dev/my/` and `https://www.furkidshome.co.za/my/` to the Redirect URLs (Authentication > URL
Configuration). Invite emails that open the home page are passed on to `/my/`; a sitter's login that lands there is
handed on to `/sitter/`. The customer card shows whether they have an email login, with **Unlink email login**.

## Rates (prices, extras, sitter share, travel)

Prices live in the database, not in the pages. Change them in the admin dashboard on the **Rates** tab:

- **Sitter share and travel**: the sitter's share of the price (70% to start; the rest is commission), their share of cancellation fees, the travel charge per km, the free km, whether the drive there and back is charged, and whether the sitter keeps all of the travel charge.
- **Service prices**: the price and the "Charged" text (for example "per night") for each service. Untick "Offered" to stop showing a service.
- **Extras and surcharges**: rand amounts, surcharge percentages or free items. Untick "In use" to hide one.

The Services page, the home page and the booking form read these prices when they load, through the `public_rates()` database function. The commission is never shown publicly. If the database can't be reached, the pages show the standard prices that are written into the HTML.

When you allocate a sitter to a booking, the dashboard shows each sitter's travel charge and a suggested price and payout (base price × nights, days or visits, plus travel). Press "Use these amounts" to fill them in, then add any extras by hand. Distances are measured in a straight line, so they slightly under-count the real drive.

Setup: run `supabase/migrations/20261128e_rates.sql` once in the Supabase SQL Editor.

## Sitter bank details and pay run

**Bank details.** Sitters add their bank details in the sitter portal (under "Bank details for payouts"). They only ever see the last 4 digits back. Only admins can see the full details, on the sitter's page in the dashboard and on the Pay run tab. Before the first payout, phone the sitter to confirm the details, then press **Mark as checked**. If a sitter changes their details later, they show as not checked again. This protects against someone changing the account after getting into a sitter's login.

**Pay run** (admin dashboard, Pay run tab). It lists every payout owed: the owner has paid, a sitter payout is set, and no EFT has been recorded yet. Payouts are **due now** once the sitting has ended or is marked completed. Each sitter gets one total, with their bank details. To pay:

1. Press **Export pay run (CSV)** for a list with bank, branch code, account number, amount and reference. You can use it for your bank's bulk payment import, or to capture the payments by hand.
2. Pay each sitter by EFT in your banking app.
3. Back in the Pay run, set the date and reference and press **Mark … as paid**. Sitters see "Paid" and the date in their portal.

Setup: run `supabase/migrations/20261128f_bank_details_pay_run.sql` once in the Supabase SQL Editor (after the rates file).

## Customers

Every booking request is linked to a customer automatically: first by email (capitals don't matter), otherwise by phone number (`082 123 4567` and `+27 82 123 4567` count as the same). The **Customers** tab in the dashboard lists every customer, with their pets, contact details, total paid, and full history: each booking, its status, sitter, price, payment and number of check-ins. You can keep private notes per customer. Search finds customers by name, email, phone or pet name.

If someone books with a new email and a new phone number, they become a new customer.

Setup: run `supabase/migrations/20261128g_customers.sql` once in the Supabase SQL Editor. It also links all existing bookings.

## Owner reviews on the website

Separate from Google reviews. After a sitting is marked **completed**, open the booking in the dashboard and press **Ask for a review on WhatsApp** (or by email). The owner gets a private link to `/leave-a-review.html`, where they give 1 to 5 stars, a comment and the name to show, and choose whether it may be shown on the website. One review per booking.

New reviews wait on the **Reviews** tab (marked "To approve"). Approve one to show it on the home page ("What pet owners say") and as a star rating on the sitter's card on the Our sitters page. A review the owner didn't agree to share can't be approved, so keep it as private feedback. You can shorten the name shown, but don't edit what owners wrote: hide a review instead. If the Google review link is set in `settings.js`, owners who give 4 or 5 stars are also invited to copy their review to Google.

Setup: run `supabase/migrations/20261128h_reviews.sql` once (after the customers file).

## Statistics

The **Statistics** tab in the dashboard shows, for the last 3, 6 or 12 months or all time:
- booking requests, paid bookings and conversion
- revenue, your commission and what was paid to sitters
- repeat customers
- revenue month by month, as a chart and a table
- where requests are now (new, quoted, paid and so on)
- results by service, by town and by suburb
- each sitter's paid bookings, payouts, check-ins and rating

It's worked out from the data already in the dashboard, so it needs no setup. Revenue counts the quoted price of paid bookings, in the month the owner paid.

## Editing records and the history (audit trail)

In the dashboard you can add, edit and delete:
- **Bookings:** "+ New booking" for phone or WhatsApp bookings. In a booking, open **Edit the request** to change the owner's details, dates, address, pets (add, remove or rename) and vet.
- **Sitters:** "+ Add sitter" for someone who applied another way. In a sitter, open **Edit their details** for contact details, address, areas, services and pets. Bank details can be added or edited by the admin too; saving marks them as not checked.
- **Customers:** "+ Add customer", and edit name, email, phone and notes.

Each record has a **Delete** button at the bottom, which asks first, and a **Change history** section.

The **History** tab shows every add, change and delete, with the date and time, who did it (their login email, "Website form", or "System" for the SQL editor and payment updates), and each changed field's old and new value. The database records this itself, so nothing can skip it, and nobody can edit or delete the history. Only admins can see it.

**Undoing a delete:** on the History tab, press **Restore** on the deleted record. Everything deleted with it comes back too, such as a sitter's bank details and check-ins, and the links to bookings are put back. One exception: a restored booking gets a new payment link.

Setup: run `supabase/migrations/20261128j_audit_trail.sql` once. Changes are recorded from then on.

## Phone apps (admin and sitter)

The admin dashboard and the sitter portal can be installed on a phone like an app, with their own icon, full screen and no browser bar. They're the same pages as the website, so every change to the site reaches the apps straight away. There's nothing to download from an app store.

- **Android (Chrome):** open `/admin/` or `/sitter/`. An "Install" bar appears at the bottom; or use the browser menu > **Install app** (or **Add to Home screen**).
- **iPhone (Safari):** open the page, tap **Share** (the square with an arrow), then **Add to Home Screen**. A bar on the page explains this too.
- On a computer (Chrome or Edge) there's an install icon in the address bar.

After installing, sign in once in the app. (On iPhone the app keeps its own login, separate from Safari.) Invite and password-reset emails open in the browser: set the password there, then sign in in the app.

Camera check-ins work the same in the app. Without a connection, the app still opens and shows an offline notice, but loading bookings and saving need signal. Logins, bookings, photos and other data are never stored by the app (`public/admin/sw.js`, `public/sitter/sw.js`): only the site's own pages, styles and scripts are kept for opening offline.

## WhatsApp messages

Ready-written WhatsApp messages, filled in from the booking. A button opens WhatsApp (on your phone or WhatsApp Web) with the message ready; you check it, change it if you like, and press send. Nothing is sent automatically, and it costs nothing.

- **In a booking:** a message to the owner (the dashboard picks one to suit the status, such as the quote with the payment link once it's quoted, or the review request once it's completed) and, once a sitter is chosen, a message to the sitter (asking if they're free, or confirming the booking).
- **In the pay run:** "Tell <sitter> on WhatsApp" sends the payout amount and EFT reference.
- **In a sitter's details:** the sitter portal invite, for approved sitters.
- **Not from sitters:** sitters don't WhatsApp owners about visits any more. In the sitter portal they tap one-tap status buttons (Arrived at the house, Fed, Walked, Medicine given, All well, Leaving the house, Running late) and it shows in the owner portal and on the booking in the admin (`20261128o_sitter_updates_in_portal.sql`, `20261128p_sitter_status_buttons.sql`).

The wording is in `public/js/wa-templates.js`. To change it without editing code, use the **WhatsApp** tab in the dashboard: edit any message, switch it off, add your own, or go back to the built-in wording. Placeholders like `{owner_name}`, `{pet_names}`, `{dates}`, `{amount}` and `{payment_link}` are filled in from the booking (the tab lists them all). A line whose placeholder has no value yet is left out, so a message never shows `{payment_link}` before there is one.

Setup: the built-in messages work straight away. To edit them on the WhatsApp tab, run `supabase/migrations/20261128i_message_templates.sql` once.

Sending messages automatically (without pressing send) needs the WhatsApp Business Cloud API from Meta, with a business number and approved templates, and costs per message. That's a possible later step.

## Backups

A nightly GitHub Action backs up the whole database and every stored photo, encrypted with your own passphrase. It needs four GitHub secrets to start working. See [docs/BACKUP-AND-RESTORE.md](docs/BACKUP-AND-RESTORE.md) for setup, how to open a backup, and how to restore.
## Payments (Yoco card + EFT) and invoices (Zoho Invoice)

Each booking gets one payment link, `/pay/?t=...`. The owner sees the service, dates and amount,
and chooses **card** (Yoco's hosted checkout) or **EFT** (your bank details plus the booking's
reference, e.g. `FK-7Q4M2`). Card payments mark the booking paid automatically through a Yoco
webhook. For EFT, open the booking in the admin and use **Record a bank transfer**. Either way,
Zoho Invoice gets the payment recorded against the invoice.

In the admin, open a booking, save the price quoted, then press **Send payment link**. It creates
or updates the Zoho invoice, emails it with the PDF, and gives you a ready WhatsApp message.

Everything stays off until it's set up. Each part works on its own:

1. Run `supabase/migrations/20261128z_payments_invoices.sql` in the SQL Editor.
2. Deploy the functions (or ask Claude): `pay` and `yoco-webhook` with JWT verification **off**
   (`--no-verify-jwt`, since owners and Yoco aren't signed in), and `admin-payments` normally.
   They share code in `supabase/functions/_shared/`.
3. Supabase > Edge Functions > **Secrets**:
   - `SITE_URL`: `https://www.furkidshome.co.za` (also the default if it isn't set)
   - Card: `YOCO_SECRET_KEY` (`sk_test_...` first, `sk_live_...` when ready), from the Yoco portal
     under Selling online > Payment Gateway. Then press **Connect Yoco** under Payment setup in any
     booking, which registers the webhook and stores its secret. Press it again after switching to
     the live key.
   - EFT: `EFT_BANK`, `EFT_ACCOUNT_NAME`, `EFT_ACCOUNT_NUMBER`, `EFT_BRANCH_CODE`, `EFT_ACCOUNT_TYPE`
   - Zoho: `ZOHO_CLIENT_ID`, `ZOHO_CLIENT_SECRET` (api-console.zoho.com > Self Client) and `ZOHO_DC`
     (`com`, `eu`, `in`, `com.au`, `jp`, `ca` or `sa`: the end of the address when you're signed in to
     Zoho). Then in Payment setup, copy the scopes into the Self Client's Generate Code tab, and paste
     the code into **Connect Zoho** within 10 minutes.
   - Only once VAT registered: `ZOHO_TAX_ID` (the 15% tax's id in Zoho). Prices are then treated as
     VAT inclusive.
4. In Zoho Invoice, switch on the payment thank-you email if you want owners to get a receipt.

Safety: keys live only in Supabase secrets. Webhooks are checked against Yoco's signature and
rejected after 3 minutes, repeats are ignored, and the amount must match. The pay link shows only a
first name, service, dates, area and amount. Tests for the signature check:
`deno test supabase/functions/tests/`.

## Keys and secrets

`public/js/config.js` is created at deploy time and is ignored by git. Never commit it,
and never put the `service_role` / secret key anywhere in this project.

## Previewing on your PC

From this folder run `npx serve public` (or `python -m http.server -d public`) and open the
address it prints. To test the forms against Supabase locally, copy
`public/js/config.example.js` to `public/js/config.js` and fill it in.

## Ratings (both ways) and sitter ID photos

Run `supabase/migrations/20261128k_ratings_and_sitter_id.sql` once in the Supabase SQL Editor (safe to run again).

**Ratings**
- Owners rate their sitter through their private review link, as before.
- Sitters rate the owner (1 to 5 stars, optional comment) on each completed sitting in the sitter portal, and can change it later.
- An average is only shown once someone has at least 3 ratings: on the sitter's card on the website, and to sitters for an owner. Change the number on **Rates > Ratings needed before an average is shown**.
- The sitter's website average counts every owner rating that isn't hidden (not only reviews approved for the home page). Sitters never see who gave a rating or the comments.
- Admins see all ratings: the **Owner ratings** tab (sitters rating owners), the **Reviews** tab (owners rating sitters), on each customer and sitter, and in the "Sitters by distance" table when allocating. Stars can be corrected, a rating can be left out of the average or deleted, and every change is in the History.

**Sitter ID photos (POPIA)**
- The sitter application asks for a photo of the ID front and back (or ID book / passport page). They go to the private `sitter-ids` storage bucket. The website can only upload; only admins can open or delete them.
- In the sitter's record, **Show ID photos** opens them and writes a "viewed" line to the History (filter: ID photos viewed). **Delete ID photos** removes the files for good and keeps the date. The record reminds you once the ID and criminal checks are ticked, or the application was rejected.
- Admins can also upload ID photos for a sitter who applied before this.
