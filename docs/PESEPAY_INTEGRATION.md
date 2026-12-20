# PesePay for PMS billing

Updated 20 December 2026. The PMS demo includes an optional **sandbox-only** PesePay checkout. Node.js 24 runs the standalone relay. Rust owns appointment access and settlement. No live merchant account or provider credentials were used during development.

## Appointment payments

Administrators and reception can select **Later**, **Cash**, **Medical insurance** or **PesePay** on a booking. Use **Payment** in the appointment agenda to collect later or check a saved request. The amount is the full visit fee in USD. Use fictional data only.

- Confirm cash receipt before saving. PMS records the payment and exposes a receipt in **Finance → Billing**.
- For insurance, supply the insurer and membership number. Record submission only once the claim has been submitted separately. Billing can record approval or denial. Approval leaves the amount outstanding until staff record reimbursement. A denied claim can be retried or paid by another method.
- For PesePay, save the request and open **Payment → Open PesePay checkout**. After returning, use **Check status**. Only verified sandbox success creates a demo receipt. No webhook writes directly to a desktop. The relay can retain a result while the desktop is closed. Reopen the appointment to reconcile it.
- Pending checkouts block changes to the invoice and cancellation until verified. A failed checkout allows a new attempt. A timeout *during initiation* with no remote reference needs operator reconciliation before retrying. Do not delete the reservation to retry blindly. Restoring a checkpoint cannot replace a pending or successful PesePay invoice. Cancelling a paid appointment does not issue a refund. Adjust the invoice in Billing according to clinic policy.

## Configure the optional sandbox relay

Use a dedicated sandbox application and a trusted machine. The desktop can save requests without a relay. Keep secret values outside the repository and out of Vite variables, logs and URLs.

1. Set server-only environment variables `PESEPAY_SANDBOX_INTEGRATION_KEY`, `PESEPAY_SANDBOX_ENCRYPTION_KEY` and `PESEPAY_SANDBOX_APP_ID` from the [sandbox application](https://developers.pesepay.com/getting-started/onboarding/). Set `PMS_GATEWAY_DATABASE` to an absolute, private SQLite file outside this project. The relay stores references and checkout links. Restrict access to the service account.
2. Set `PMS_PUBLIC_ORIGIN` to the external HTTPS origin without a trailing slash. Reverse-proxy GET `/return` and POST `/result` to the relay, preserving the Authorization header. Restrict POST `/checkout` to the PMS workstation. Use HTTPS for remote access.
3. Set `PMS_GATEWAY_TOKEN` to the same randomly generated secret of at least 32 characters on both hosts. This separate token authenticates the workstation to the relay. Run `node scripts/pesepay-sandbox.mjs` from the project root. It listens on 127.0.0.1, port 8095 by default, configurable via `PORT`.
4. Start PMS with `PMS_GATEWAY_TOKEN` and `PMS_GATEWAY_URL` set. The URL must include `/checkout`, e.g. `http://127.0.0.1:8095/checkout` on the same host, or an HTTPS endpoint on a trusted host. The desktop never requires merchant keys.
5. Run `node scripts/test-pesepay.mjs` for offline contract checks. For an actual sandbox test use [PesePay test details](https://developers.pesepay.com/testing/sandbox-environment/) and verify the receipt in Billing. The relay uses the documented [encrypted payload](https://developers.pesepay.com/security/encryption/) and fixed sandbox API address.

## Production considerations

The demo relay trusts the authorized workstation for the amount. It is unsuitable for live payments. A production service must independently authorize the invoice and amount, manage merchant and workstation identities, and support reconciliation and refunds. The production design below remains future work.

[Hosted checkout](https://developers.pesepay.com/payments/redirect-flow/) handles payment method selection and card data. The [method table](https://developers.pesepay.com/resources/payment-method-codes/) lists USD options including EcoCash, InnBucks and Omari. Verify which methods the merchant account enables. Supporting local currency later requires currency-aware invoice balances and reporting. The [currency model](https://developers.pesepay.com/resources/currency-model/) uses different local currency codes depending on the payment method.

## Where the integration belongs

- The billing screen in `src/management/Operations.tsx` lists invoices and records manual payments. Add checkout and status controls there. Keep merchant credentials out of React, the distributed Tauri application and its SQLite files.
- PMS currently stores department snapshots locally. A small hosted Rust service needs an authenticated billing API, a durable invoice and payment ledger, and a public HTTPS callback endpoint. Use sandbox fixtures until the server can independently verify staff access, invoice ownership and the outstanding amount. A restored desktop checkpoint must never erase or duplicate a settled payment.
- The existing `billing.payment` logic in `src-tauri/src/management/operations.rs` validates USD cents, references and balance limits. Reuse these rules when posting a verified settlement. The current duplicate check only scans the current snapshot. Keep a server-side uniqueness constraint per environment, merchant and provider reference. Enforce the posting and balance update in one database transaction.
- Maintain separate sandbox and production [keys](https://developers.pesepay.com/security/api-keys/). Follow the [API introduction](https://developers.pesepay.com/api/introduction/) for the authorization header and encrypted payload format. Use a maintained library and test against provider examples. Exclude keys, authorization headers, full checkout URLs and raw payloads from logs.

## Payment lifecycle

1. Staff select an invoice. The backend checks the billing role and department, calculates the outstanding amount in cents and creates a durable attempt with an opaque ID. Reuse any unresolved attempt on double-click. Avoid blind retries after an ambiguous initiation timeout.
2. [Initiate the transaction](https://developers.pesepay.com/api/initiate-transaction/) with `POST /payments/initiate`. Convert cents to exact decimal USD at the boundary. Use the attempt ID as `merchantReference`, a generic reason, a browser `returnUrl` and a server `resultUrl`. Keep names, MRNs, diagnoses and service details out of provider fields and URLs. Store the returned `referenceNumber` before exposing the HTTPS `redirectUrl` to the payer.
3. Display **Checking payment** on return. The [callback is unsigned](https://developers.pesepay.com/webhooks/verifying-callbacks/). Check its authorization header, match a known attempt, then [query status](https://developers.pesepay.com/api/check-payment-status/) from the server with `GET /payments/check-payment?referenceNumber=…` using the configured provider host. Reconcile unresolved attempts periodically to recover from missed callbacks.
4. Only post on verified `SUCCESS`. Compare the expected provider reference, application, `amountDetails.amount` and `amountDetails.currencyCode` with the stored attempt. [Fees and merchant proceeds](https://developers.pesepay.com/webhooks/result-callback/) are separate from the invoice amount. If the balance changed during checkout, retain the verified receipt for reconciliation and alert billing staff. Avoid automatic over-credit or a second charge.
5. Keep `PENDING`, `PROCESSING` and `PARTIALLY_PAID` open. A provider partial payment can represent an unfinished multi-leg transaction. For [terminal failures, cancellations and reversals](https://developers.pesepay.com/resources/transaction-statuses/), retain the outcome without crediting the invoice. The existing PMS Refund entry is a bookkeeping event. Confirm the provider’s refund process separately before offering automated refunds.

## Sandbox acceptance checks

Use fictional invoices and [sandbox credentials](https://developers.pesepay.com/testing/sandbox-environment/). Verify success, cancellation, decline, abandoned checkout, partial payment, reversal, timeout and retry. Repeat callbacks, deliver them out of order, omit one and restart the desktop. Test incorrect authorization, unknown references, wrong amounts and currencies, concurrent manual payments, cross-department access and checkpoint restore. Assert one ledger entry and one receipt per verified payment. Reconcile the invoice balance with the financial report.

Before live use, complete the [provider checklist](https://developers.pesepay.com/getting-started/go-live-checklist/), confirm merchant approval and enabled methods, and agree on fees, settlement and refund handling with the merchant.
