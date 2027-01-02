# Release notes

## 1.0.0-beta.3 · Community security hardening

- Harden updater and installer file handling and receipt validation.
- Preserve the original detection threshold, alert suppression and passive behavior.
- Keep provider identity unknown without independent evidence.

## 1.0.0-beta.2 · Community prerelease

- Group eligible Base44 reports automatically through a short-lived, host-only cookie. Keep existing host buckets and support an explicit cookieless mode.
- Install an admin-only aggregate dashboard with the standard Base44 login gate. Include a separate optional four-report sample.
- Make the core module compatible with the stock Base44 lint rules. Keep the original scoring, windows, alert suppression and attribution logic.

## 1.0.0-beta.1 · Passive Community

First prerelease of the self-hosted passive package. This is a separate package from the earlier action-disclosure demo.

- Observe completed Fetch responses without blocking visitors.
- Keep software signals, recent read patterns and host evidence distinct.
- Use local counters, optional network checks and opt-in first-party receipts.
- Try the Node.js example or integrate the Base44 server helper.

The package uses in-memory state. Results may differ across processes. Provider network lookups need fresh operator-managed lists. The package cannot establish human identity or reliably distinguish AI-directed traffic from conventional automation. No session records or research results are distributed.
