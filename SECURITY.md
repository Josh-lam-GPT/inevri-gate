# Security and privacy

Gate Community is an observational component. Keep authentication, authorisation, abuse controls and rate limits independent of its outputs. Use one monitor instance per site or tenant. Never expose a snapshot endpoint publicly.

## Trust boundaries

- Only a trusted ingress may supply a peer address or a verified host flag. Ignore arbitrary forwarded, client-IP and provider headers. Do not accept monitor context from a query string, form or request body.
- A user agent is self-declared. A network match describes a network. A generic signed-agent flag does not name the provider. A verified client can still be acting on instructions from someone else.
- Set `signedAgent` and `verifiedChatGPT` together only if your server has independently established that specific operator. The `verifyRegistered` hook must return true only after your verifier validates the covered request components, freshness and appropriate replay protections. Return false on insufficient evidence. Gate does not ship a provider key directory service.
- The core monitor performs no remote lookups. The optional updater contacts provider endpoints when an operator runs it. A custom verifier runs under the host's control. The optional browser integration sends only to your origin.
- Keep resource and visit keys opaque and short-lived. Aggregates persist until cleared or restarted. Recent reads use bounded in-memory state and expire lazily. A process restart or request routed to another worker can lose history.
- Protect logs, remove sensitive request fields and choose an appropriate retention period. The host controls any persistence and notification.

## Base44 installation

The visit cookie is a temporary grouping hint. Anyone able to copy a valid cookie could make reads appear related. Never use it to authenticate or establish identity. Keep cookie headers out of application logs. Keep the same-origin and private cache restrictions in place. Use the per-request opt-out where a visit key is inappropriate.

The dashboard relies on the standard Base44 server middleware and an authenticated app-level admin role. Keep the middleware and server-side check even if you change the navigation or layout. Never pass a role from the browser, render counters into public HTML or cache an admin response. A host with multiple tenants inside the same app needs separate monitors and authorization per tenant.

## Reporting an issue

Use the [INEVRI contact page](https://inevri.com/contact) to request a private security channel. Include the version and a minimal reproduction with synthetic inputs. Keep credentials, traffic captures and sensitive details out of public issues.
