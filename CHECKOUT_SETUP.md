# Coding from Zero checkout setup

The ebook landing page stays on GitHub Pages. The `/api` handlers run as Vercel serverless functions. Payment creation uses Tranzak's server API, and the signed `payment.success` webhook sends the buyer the files through Resend.

## Required server environment values

Set these in the Vercel project settings for Production and Preview. Do not place real values in the repository, a browser script, or a chat message.

| Variable | Value |
| --- | --- |
| `TRANZAK_API_KEY` | API key from the Tranzak website configured for this checkout |
| `TRANZAK_WEBHOOK_SECRET` | Tranzak webhook secret for the same website |
| `RESEND_API_KEY` | Resend API key for sending purchase emails |
| `EMAIL_FROM` | Verified sender, for example `NicoLabs <ebook@nicolabs.space>` |
| `EBOOK_PDF_URL` | Download URL for the finished Kreyòl PDF |
| `COMPLETE_BUNDLE_URL` | Download URL for the finished complete ZIP bundle |
| `DASHBOARD_USER` | Private username for `ebook-sales.html` |
| `DASHBOARD_PASSWORD` | Long, unique private password for the sales dashboard |

Checkout returns an unavailable message until all required payment and delivery variables exist. The webhook checks Tranzak's raw-body HMAC signature and confirms the amount and currency before it sends an email.

## Private sales dashboard

Open `https://nicolabs.space/ebook-sales.html` and sign in with `DASHBOARD_USER` and `DASHBOARD_PASSWORD`. The Vercel API at `https://api.nicolabs.space/api/admin-dashboard` checks those credentials and reads completed payments from Tranzak. It only returns orders whose references begin with `CFZ-` and whose package metadata matches this ebook. The page does not save the credentials in browser storage.

## Tranzak dashboard

In Developer → Websites, configure the webhook URL as `https://api.nicolabs.space/api/tranzak-webhook` and copy the matching webhook secret to Vercel. Set the return URL to `https://nicolabs.space/ebook.html`. Start with Tranzak sandbox credentials and test transactions. Switch to live credentials only after Tranzak enables live payments and both download files and email delivery are ready.

## Site checkout endpoint

The public ebook page calls `https://api.nicolabs.space/api/checkout`. The Vercel project uses this verified custom API domain so the website can reach the backend while Vercel SSO stays enabled on deployment URLs.

Payment methods are `moncash`, `natcash`, and `card`. Prices are selected and enforced on the server: USD 15 for the PDF and USD 30 for the complete bundle.
