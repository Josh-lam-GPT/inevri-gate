# Optional first-party receipt

The default server observer needs no browser script. Enable this adapter only on an HTML report you control. Use the first-party instance in place of the normal monitor for that response to avoid counting it twice.

```js
import { createFirstPartyMonitor } from './src/gate.mjs'

const reports = createFirstPartyMonitor()

export function beforeRender(request, headers, nonce, resource, bucket) {
  const metadata = new Response(null, { status: 200, headers })
  return reports.record(request, metadata, {
    group: 'report', bucket, resource
  }, nonce)
}

export function receipt(request) {
  return reports.handle(request)
}
```

1. For a successful GET of a private report, prepare the real response headers with `Content-Type: text/html` and `Cache-Control: private, no-store`. Use the per-response random nonce already allowed by your Content Security Policy. Do not loosen the policy to add this feature.
2. Call `beforeRender` before sending the HTML. It returns `event`, `host` and `script`. Keep the first two on the server. When `script` is present, append it just before the closing body tag. Never cache or share personalised markup.
3. Route same-origin `POST /api/inevri-observe` to `receipt` using the same instance. Leave normal access controls intact. If your routing or policy cannot support this, keep the default server-only mode.
4. Check `reports.snapshot().firstParty`. An HTTP 204 alone does not establish receipt acceptance. Multiple workers, expired tokens and browser policies can all result in missing observations.

Only eligible headless documents receive the optional script. A qualifying top-level browser declaring WebDriver sends an empty same-origin request with a short-lived, single-use observation token. Credentials and referrer are omitted. The token expires after 30 seconds. The endpoint never blocks the visitor's action.

The two indications are correlated. Neither a missing nor a received token identifies a person, a model or a provider. The host snapshot captures coarse, separate runtime hints. An unavailable field stays unknown. Use the existing host's privacy controls and minimise request logging.

The optional `host.chatgptDetection` field reports whether the Cloudflare runtime supplied detection ID `129220581` in `request.cf.botManagement.detectionIds`. A missing list yields `null`. This vendor hint cannot verify a provider or establish who directed the request. Gate keeps it separate from named host verification and automation scoring.
