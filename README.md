# INEVRI Gate Community

A self-hosted monitor for Fetch-compatible servers. Gate records signs of automated browsing and leaves the visitor's response unchanged. The default integration runs on your server without browser code, cookies, challenges or a vendor account.

**Passive beta 1** · MIT · JavaScript ES modules · Node.js 24 for the examples · No runtime dependencies

This is the first release of the passive package, `inevri-gate-passive`. Install it alongside your existing handler. Earlier disclosure demos have a different API. This package does not prompt visitors or enforce access decisions.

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

### Base44 server routes

Use a server-side route that receives a Fetch Request and produces a Fetch Response. Copy the two files `src/gate.mjs` and `examples/base44.mjs` into your server project, retaining their relative layout. Never import the monitor in a React component. Adapt the completed response step of your handler.

```js
import { observeReport } from './examples/base44.mjs'

export function finishReport(request, response) {
  const { response: original } = observeReport(request, response, {
    resource: 'catalogue'
  })
  return original
}
```

No new routes or secrets are needed for the default integration. If your project only exposes client-side code, install the monitor in the upstream server instead.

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
