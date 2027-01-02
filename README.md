# INEVRI Gate Community

Gate observes completed responses on your own server. It never challenges, blocks or redirects visitors. The core runs without cookies. The Base44 helper adds a short-lived first-party cookie on eligible private reports for automatic visit grouping.

**Community beta 3** · MIT · JavaScript modules · Node.js 24 for examples and installation · No additional runtime packages

A software signal can support an automation alert. Provider identity and AI involvement remain unknown without separate evidence.

## Try it locally

Extract the release ZIP and open its top-level directory. No package installation is required.

```sh
npm test
npm run demo
```

Open the loopback URL printed by the demo. Try the home page, `/catalogue` and `/about`. The terminal shows coarse observations. The demo deliberately has no session identifier, so visits remain ungrouped. Stop it with Ctrl+C.

## Add it to a server

Copy `src/gate.mjs` into your server project. Create one monitor per site, outside the request handler. Observe a completed response and return the original object.

```js
import { createFetchMonitor } from './src/gate.mjs'

const gate = createFetchMonitor()

export function observePage(request, response, resource, bucket) {
  const event = gate.record(request, response, {
    group: 'page', resource, bucket
  })
  if (event?.newAlert) console.info(event.assessment)
  return response
}
```

- `resource` is a short opaque label for one resource, such as `catalogue`. Use a different label for each resource you want to distinguish.
- `bucket` is optional. Supply a random, short-lived server-side token scoped to the visit to group reads. Omit it when a trustworthy token is unavailable. A shared placeholder would combine unrelated visitors.
- Both tokens accept 1–64 letters, digits, underscores or hyphens. Keep raw URLs, IP addresses, credentials, email addresses and account identifiers out of both.
- Choose `page`, `report`, `api` or `file` for the default groups. The monitor ignores unsupported groups, speculative reads, non-success responses and unsupported methods. A null result means no observation.
- Use `gate.snapshot()` for local counters and `gate.clear()` to reset them. Counters and recent read histories live in the current process. Keep snapshots behind your own administrative controls.

## Install on Base44

Use a Base44 TanStack Start app with the standard auth middleware and AuthGate. Extract this ZIP **outside** the app. From the extracted directory run the installer with the target app path. Use a fresh private app for the optional four-report demo.

```sh
node scripts/install-base44.mjs /path/to/app --demo
cd /path/to/app
npm run lint
npm run build
```

1. Open the private app preview in its own tab. Sign in with an app admin account and open `/gate-dashboard`. A new worker starts at zero.
2. Visit `/api/gate-demo/harbour`, then choose **Next report** three times. Return to the dashboard and choose **Refresh**. With cookies enabled on one worker, expect four more responses and one visit started. A normal browser need not trigger an alert.
3. For a controlled software check, use a cookie-preserving client with access to the private app. A supported HTTP client reading three distinct reports within 15 seconds should trigger one alert. A fourth qualifying read can increase the flagged response total without a second alert. Keep the existing access controls in place.
4. Omit `--demo` for a normal installation. To remove an installed demo, delete only the sample route `src/routes/api/gate-demo/$report.js`. The installer leaves the home page, auth configuration and existing handlers alone. It refuses conflicting files. It makes no network calls and never publishes.

### Connect your own reports

In a **server** route, call the installed helper once, after your handler makes the successful response. Use a different opaque resource label for each report. The dashboard reads this same module. Only routes you connect are measured.

```js
import { observeReport } from '@/lib/inevri-gate/examples/base44.mjs'

export function finishReport(request, response, resource) {
  return observeReport(request, response, { resource }).response
}
```

Automatic grouping requires a same-origin or direct GET over HTTPS (loopback HTTP for development), a valid label and a writable, unshared response with `Cache-Control: private, no-store`. The helper adds one random `__Host-inevri-gate` cookie with a fixed 600-second life, Secure, HttpOnly, SameSite=Lax, Path=/ and no Domain. Status, body and existing cookies stay intact. Do not change the cache policy of shared content to enable grouping.

A returned cookie must match a live entry from the same origin and worker. Missing cookies start separate visits. A blocked cookie can inflate visits started. Invalid, expired and foreign keys stay ungrouped. Gate never guesses continuity from a shared address or browser type. Pass `automatic: false` on every call to disable cookie use, or pass your existing trusted opaque `bucket`. For a custom instance use `createGate({ automatic: false })` and wire its snapshot into the server reader as well. Review your privacy disclosure and applicable consent choices before enabling visit storage.

### Private dashboard

The signed-in page uses the app's login gate. Every load and refresh also requires a Base44 app administrator on the server. The server returns only aggregate counters with private, no-store caching. Refresh after returning to a hidden tab or after five minutes. This view covers the current worker since it started. Restarts reset the counters. Requests routed to different workers can produce incomplete counts. There is no central collection or history database.

**Upgrading from beta.1** · Remove the two old imports after reconnecting their routes to the installed helper. Do not run both versions on one response. Remove stale copies after reviewing local changes. Keep the existing host auth checks. A client-only app needs an upstream server.

## Interpret the evidence

| Field | Interpretation |
| --- | --- |
| `clientSignal` | Software or transport indication, including an explicitly identified HTTP client. |
| `assessment` | `possible_automation` when the reading rules fire, otherwise `no_pattern`. |
| `source` | A declaration, a network match, a host-supplied signed-agent observation or unknown. Inspect this before displaying a name. |
| `agentEvidence` | What supports the observation. `unknown` leaves the operator unresolved. |
| `newAlert` | A new occurrence after local suppression. It is separate from a software hint. |
| `enforcement` | Always `none`. |

A conventional script and an AI-directed browser can exhibit the same behaviour. A name from a user agent is a claim. A supported network or signed-client observation alone cannot establish which model or person made a decision. An absent alert says nothing about whether a visitor is human or safe.

## Optional capabilities

**Network corroboration.** The archive starts without copied IP lists. Extract a second copy of the ZIP outside your Git checkout for this step. The updater writes live provider lists into `src/gate.mjs`. Keep that copy local to your runtime. Never commit it or include it in a release. Python 3.11+ and curl 7.83+ are required for the updater.

```sh
python3 scripts/refresh-feeds.py --check
python3 scripts/refresh-feeds.py
```

Reload the updated module. All 11 tables must pass validation before a replacement. Two tables use a shared SAIL document and expire within one hour. The others have a maximum life of 48 hours. HTTP age reduces these windows. No automatic refresh is installed. A missing or stale list cannot produce a network match. Use only a trusted ingress for `trustedIp`. The `verified` field from `identifyProvider` describes network agreement alone. Review provider terms before reusing their data.

**Signature integration.** A trusted host may provide a signed-agent result or configure its own local verifier with `createFetchMonitor({ verifyRegistered })`. Call `recordVerified` instead of `record` on a completion hook. A positive callback confirms only what that host verified. A callback must check the request and signature itself. No client registration is required. See [SECURITY.md](SECURITY.md).

**Optional browser observation.** See [the first-party guide](FIRST_PARTY.md) for the separate, opt-in WebDriver receipt. It has no role in authorisation.

## Release integrity

Check the downloaded ZIP against the SHA-256 value on the release page. The named ZIP is the distribution artifact. GitHub's automatically generated source archives are different containers. Run `npm run archive` in a clean source checkout with Python 3.11+ to reproduce the named archive and checksum. The archive builder refuses hydrated network tables.

[Licence](LICENSE) · [Change log](CHANGELOG.md) · [Contributing](CONTRIBUTING.md)
