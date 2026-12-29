# Coding from Zero checkout setup

The ebook landing page stays on GitHub Pages. The `/api` handlers run as Vercel serverless functions. Payment creation uses Tranzak's server API, and the signed `payment.success` webhook sends the buyer's download links through Brevo's transactional email API.

## Required server environment values

Set these in the Vercel project settings for Production and Preview. Do not place real values in the repository, a browser script, or a chat message.

| Variable | Value |
| --- | --- |
| `TRANZAK_API_KEY` | API key from the Tranzak website configured for this checkout |
| `TRANZAK_WEBHOOK_SECRET` | Tranzak webhook secret for the same website |
| `GMAIL_APP_PASSWORD` | A Google App Password for the Gmail sender account; create one after enabling 2-Step Verification |
| `EMAIL_FROM` | Gmail address authorized by the app password, for example `NicoLabs <abrahamnicolas772@gmail.com>` |
| `BLOB_READ_WRITE_TOKEN` | Automatically connected when the private Vercel Blob store is attached to the project |

Checkout returns an unavailable message until the required payment and delivery variables exist for the selected package. Email delivery uses Gmail SMTP from the verified Gmail address in `EMAIL_FROM`. Google App Passwords require 2-Step Verification; add the generated password to Vercel as `GMAIL_APP_PASSWORD`. Gmail permits up to 25 MB of attachments for personal accounts, which covers the current ebook bundles. The webhook checks Tranzak's raw-body HMAC signature and confirms the amount and currency before sending the email.

## Tranzak dashboard

In Developer → Websites, register the domain and configure the webhook URL as `https://api.nicolabs.space/api/tranzak-webhook`; use `https://nicolabs.space/ebook.html` as the return URL. Create a test API key and copy that website's webhook secret into Vercel. Tranzak's test key is available before identity verification, so the sandbox integration can be exercised while live approval is pending. Switch only `TRANZAK_API_KEY` to a live key after Tranzak approves identity verification.

## Site checkout endpoint

The public ebook page calls `https://api.nicolabs.space/api/checkout`. The Vercel project uses this verified custom API domain so the website can reach the backend while Vercel SSO stays enabled on deployment URLs.

Payment methods are `moncash`, `natcash`, and `card`, using Tranzak hosted checkout sessions so every method returns a secure payment URL. Prices are selected and enforced on the server: USD 15 for the PDF and USD 30 for the complete bundle. MonCash and NatCash charge HTG; the webhook validates Tranzak's USD-to-HTG conversion metadata before delivery.

After Tranzak confirms payment, the function reads the purchased file from private Vercel Blob and attaches it to the Gmail email: the PDF for the $15 package, or the complete ZIP for the $30 package. The complete ZIP already contains the PDF, so it is the only attachment for that package. The paid files remain outside the public GitHub Pages repository.
