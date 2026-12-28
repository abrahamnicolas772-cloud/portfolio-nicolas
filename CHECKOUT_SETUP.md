# Coding from Zero checkout setup

The ebook landing page stays on GitHub Pages. The `/api` handlers run as Vercel serverless functions. Payment creation uses Tranzak's server API, and the signed `payment.success` webhook sends the buyer's download links through Brevo's transactional email API.

## Required server environment values

Set these in the Vercel project settings for Production and Preview. Do not place real values in the repository, a browser script, or a chat message.

| Variable | Value |
| --- | --- |
| `TRANZAK_API_KEY` | API key from the Tranzak website configured for this checkout |
| `TRANZAK_WEBHOOK_SECRET` | Tranzak webhook secret for the same website |
| `BREVO_API_KEY` | Brevo API key for sending transactional purchase emails |
| `EMAIL_FROM` | Verified Brevo sender, for example `NicoLabs <ebook@nicolabs.space>` |
| `EBOOK_PDF_URL` | Download URL for the finished Kreyòl PDF |
| `COMPLETE_BUNDLE_URL` | Download URL for the finished complete ZIP bundle |

Checkout returns an unavailable message until the required payment and delivery variables exist for the selected package. In Brevo, create an API key and register/verify the sender address and sending domain before sending. See [Brevo's transactional email guide](https://developers.brevo.com/docs/send-a-transactional-email). The webhook checks Tranzak's raw-body HMAC signature and confirms the amount and currency before it sends an email.

## Tranzak dashboard

In Developer → Websites, configure the webhook URL as `https://api.nicolabs.space/api/tranzak-webhook` and copy the matching webhook secret to Vercel. Set the return URL to `https://nicolabs.space/ebook.html`. Start with Tranzak sandbox credentials and test transactions. Switch to live credentials only after Tranzak enables live payments and both download files and email delivery are ready.

## Site checkout endpoint

The public ebook page calls `https://api.nicolabs.space/api/checkout`. The Vercel project uses this verified custom API domain so the website can reach the backend while Vercel SSO stays enabled on deployment URLs.

Payment methods are `moncash`, `natcash`, and `card`. Prices are selected and enforced on the server: USD 15 for the PDF and USD 30 for the complete bundle.

After Tranzak confirms payment, Brevo attaches the purchased file to the email: the PDF for the $15 package, or the complete ZIP for the $30 package. The complete ZIP already contains the PDF, so it is the only attachment for that package. The download environment values must be HTTPS URLs that Brevo can fetch when the email is sent. Keep the paid files out of the public GitHub Pages repository; use private storage and short-lived signed download URLs.
