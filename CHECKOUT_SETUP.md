# Coding from Zero checkout setup

The ebook landing page stays on GitHub Pages. The `/api` handlers run as Vercel serverless functions. Payment creation uses Tranzak's server API, and Gmail SMTP sends purchase and download-verification emails after the signed `payment.success` webhook is validated.

## Required server environment values

Set these in the Vercel project settings for Production and Preview. Do not place real values in the repository, a browser script, or a chat message.

| Variable | Value |
| --- | --- |
| `TRANZAK_API_KEY` | API key from the Tranzak website configured for this checkout |
| `TRANZAK_WEBHOOK_SECRET` | Tranzak webhook secret for the same website |
| `GMAIL_APP_PASSWORD` | A Google App Password for the Gmail sender account; create one after enabling 2-Step Verification |
| `DOWNLOAD_LINK_SECRET` | Random server-side secret used to encrypt private ebook links and sign short-lived verification challenges |
| `EMAIL_FROM` | Gmail sender authorized by the app password, for example `NicoLabs <abrahamnicolas772@gmail.com>` |
| `BLOB_READ_WRITE_TOKEN` | Automatically connected when the private Vercel Blob store is attached to the project |

Checkout returns an unavailable message until the required payment and delivery variables exist for the selected package. Purchase and verification messages use Gmail SMTP. Google App Passwords require 2-Step Verification. The webhook checks Tranzak's raw-body HMAC signature and confirms the amount and currency before sending the purchase email.

## Tranzak dashboard

In Developer → Websites, register the domain and configure the webhook URL as `https://api.nicolabs.space/api/tranzak-webhook`; use `https://nicolabs.space/ebook.html` as the return URL. Create a test API key and copy that website's webhook secret into Vercel. Tranzak's test key is available before identity verification, so the sandbox integration can be exercised while live approval is pending. Switch only `TRANZAK_API_KEY` to a live key after Tranzak approves identity verification.

## Site checkout endpoint

The public ebook page calls `https://api.nicolabs.space/api/checkout`. The Vercel project uses this verified custom API domain so the website can reach the backend while Vercel SSO stays enabled on deployment URLs.

The Tranzak website's Return URL should be `https://nicolabs.space/ebook.html`. Turn off **Use Tranzak's default success page** so completed customers return to this URL. The ebook page forwards the signed return query to `https://api.nicolabs.space/api/payment-return`; the server verifies the return signature and fetches payment details directly from Tranzak before sending the ebook email. The signed `payment.success` webhook uses the same delivery path as a backup. A private Blob claim prevents both paths from sending duplicate email for one transaction.

Payment methods are `moncash`, `natcash`, and `card`, using Tranzak hosted checkout sessions so every method returns a secure payment URL. Prices are selected and enforced on the server: USD 20 for the PDF and USD 30 for the complete bundle. MonCash and NatCash charge HTG; the webhook validates Tranzak's USD-to-HTG conversion metadata before delivery.

After Tranzak confirms payment, the function emails an encrypted download link for the private Vercel Blob file: the PDF for the $20 package, or the complete ZIP for the $30 package. The paid files remain outside the public GitHub Pages repository. Links expire after seven days and are bound to the email address used at checkout. The buyer must request a six-digit code sent to that address before downloading. Codes expire after ten minutes, and the first verified download creates a private Vercel Blob redemption marker so the same purchase link cannot be redeemed twice. Opening a link only shows a confirmation page, so email scanners do not consume it. A purchaser who needs another download must contact support for a replacement link.
