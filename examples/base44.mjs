// SPDX-License-Identifier: MIT
// Server-only helper for a Fetch-compatible Base44 route. Copy this file and
// src/gate.mjs into the same folder layout inside your server code.
import { createFetchMonitor } from '../src/gate.mjs'

const cookieName = '__Host-inevri-gate'
const emptyVisits = () => ({ issued: 0, resumed: 0, expired: 0, evicted: 0, rejected: 0 })

function responseCookies(headers) {
  return headers.getSetCookie?.().join(', ') ?? headers.get('set-cookie') ?? ''
}

// Accept a narrow cache policy. A shared response must never carry a visit key.
function privateReport(headers) {
  const policy = headers.get('cache-control')?.toLowerCase().split(',').map(s => s.trim())
  if (!policy?.includes('private') || !policy.includes('no-store') ||
      !policy.every(s => /^(?:private|no-store|no-cache|max-age=0|must-revalidate|no-transform)$/.test(s))) return false
  return !['cdn-cache-control', 'surrogate-control', 'cloudflare-cdn-cache-control',
    'vercel-cdn-cache-control'].some(name => headers.has(name))
}

function eligibleOrigin(request, response, resource) {
  const { headers } = request
  if (request.method !== 'GET' || request.credentials === 'omit' ||
      !Number.isInteger(response.status) || response.status < 200 ||
      response.status >= 300 || response.status === 204 || response.status === 205 ||
      typeof resource !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(resource) ||
      /preview|prefetch|prerender/i.test([headers.get('purpose'), headers.get('sec-purpose')].join(' ')) ||
      !privateReport(response.headers) ||
      /(?:^|,)\s*__Host-inevri-gate\s*=/i.test(responseCookies(response.headers))) return null
  const url = new globalThis.URL(request.url)
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  if (url.username || url.password || url.hash ||
      (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) ||
      ![null, 'none', 'same-origin'].includes(headers.get('sec-fetch-site')) ||
      ![null, url.origin].includes(headers.get('origin'))) return null
  return url.origin
}

// null means absent. Any ambiguous or malformed value must stay ungrouped.
function readCookie(header) {
  if (header === null) return null
  if (header.length > 16384 || header.includes(',')) return false
  let token = null
  for (const part of header.split(';')) {
    const pair = part.trim()
    const at = pair.indexOf('=')
    const name = pair.slice(0, at)
    if (at < 1 || !/^[!#$%&'*+.^_`|~\w-]+$/.test(name)) return false
    const value = pair.slice(at + 1)
    if (name.toLowerCase() !== cookieName.toLowerCase()) {
      const bare = value.length >= 2 && value.startsWith('"') && value.endsWith('"') ? value.slice(1, -1) : value
      if (/[^\x21\x23-\x2b\x2d-\x3a\x3c-\x5b\x5d-\x7e]/.test(bare)) return false
      continue
    }
    if (name !== cookieName || token !== null) return false
    token = value
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(token)) return false
  }
  return token
}

// Install once per site, outside the handler. Scope is one live process.
// A cookie is only a lookup key for local history. It has no identity or access privileges.
export function createGate({ automatic = true, capacity = 4096, visitSeconds = 600 } = {}) {
  if (typeof automatic !== 'boolean' || !Number.isInteger(visitSeconds) ||
      visitSeconds < 1 || visitSeconds > 1800) throw TypeError('Invalid visit options')
  const monitor = createFetchMonitor({ groups: ['report'], capacity })
  const visits = new Map()
  const ttl = visitSeconds * 1000
  let totals = emptyVisits(), skipped = 0, since = Date.now()

  function expire(now) {
    // Fixed lifetimes keep insertion order equal to expiration order.
    for (const [key, visit] of visits) {
      if (visit.until > now && visit.until <= now + ttl) break
      visits.delete(key)
      totals.expired++
    }
  }

  function visitBucket(request, response, resource) {
    const origin = eligibleOrigin(request, response, resource)
    if (!origin) return
    const now = Date.now()
    if (!Number.isSafeInteger(now) || now < 0) return
    expire(now)
    const token = readCookie(request.headers.get('cookie'))
    if (token !== null) {
      const visit = visits.get(token)
      if (!visit || visit.origin !== origin || visit.until <= now || visit.until > now + ttl) {
        totals.rejected++
        return
      }
      totals.resumed++
      return visit.bucket
    }

    const key = globalThis.crypto.randomUUID()
    const bucket = globalThis.crypto.randomUUID()
    const pair = cookieName + '=' + key
    const cookie = pair + '; Max-Age=' + visitSeconds + '; Path=/; Secure; HttpOnly; SameSite=Lax'
    // Immutable or filtering headers must not create a phantom visit.
    response.headers.append('set-cookie', cookie)
    if (!responseCookies(response.headers).includes(cookie)) {
      totals.rejected++
      return
    }
    if (visits.size >= capacity) {
      visits.delete(visits.keys().next().value)
      totals.evicted++
    }
    visits.set(key, { origin, bucket, until: now + ttl })
    totals.issued++
    return bucket
  }

  function observeReport(request, response, options = {}) {
    let resource, bucket
    try {
      resource = options.resource
      bucket = options.bucket
      if (automatic && bucket === undefined &&
          (options.automatic === undefined || options.automatic === true)) {
        bucket = visitBucket(request, response, resource)
      }
    } catch {
      // Observation must not prevent a response, even without Web Crypto or writable headers.
      totals.rejected++
    }
    const event = monitor.record(request, response, { group: 'report', resource, bucket })
    if (!event) skipped++
    return { response, event }
  }

  function snapshot() {
    expire(Date.now())
    return { ...monitor.snapshot(), since, skipped, visits: { ...totals, active: visits.size } }
  }

  function clear() {
    monitor.clear()
    visits.clear()
    totals = emptyVisits()
    skipped = 0
    since = Date.now()
  }

  return Object.freeze({ observeReport, snapshot, clear })
}

const gate = createGate()
export const observeReport = gate.observeReport
export const gateSnapshot = gate.snapshot
