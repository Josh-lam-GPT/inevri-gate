// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createGate, gateSnapshot, observeReport } from '../examples/base44.mjs'

const site = 'https://reports.example.invalid'
const path = '/private-canary?t=query-canary'
const name = '__Host-inevri-gate'
const software = { 'user-agent': 'node', accept: '*/*', 'sec-fetch-mode': 'cors' }
const privateHeaders = { 'cache-control': 'private, no-store' }
const cookie = response => response.headers.getSetCookie().find(c => c.startsWith(name + '='))?.split(';')[0]

function read(gate, resource, { origin = site, method = 'GET', headers = software, credentials,
    response = new globalThis.Response('sample', { headers: privateHeaders }), ...options } = {}) {
  const request = new globalThis.Request(origin + path, { method, headers, credentials })
  const result = gate.observeReport(request, response, { resource, ...options })
  assert.strictEqual(result.response, response)
  assert.equal(response.bodyUsed, false)
  assert.equal(request.bodyUsed, false)
  if (result.event) assert.equal(result.event.enforcement, 'none')
  return result
}

test('the singleton appends one short-lived host cookie and preserves the original response', async () => {
  const response = new globalThis.Response('report', {
    headers: { ...privateHeaders, 'set-cookie': 'app=keep; Path=/; Secure', 'x-safe': 'preserve' },
  })
  const { event } = read({ observeReport }, 'catalogue', { response })
  assert.equal(event.distinct60, 1)
  const values = response.headers.getSetCookie()
  assert.equal(values.length, 2)
  assert.equal(values[0], 'app=keep; Path=/; Secure')
  assert.match(values[1], /^__Host-inevri-gate=[0-9a-f-]{36}; Max-Age=600; Path=\/; Secure; HttpOnly; SameSite=Lax$/)
  assert.equal(response.headers.get('x-safe'), 'preserve')
  assert.equal(response.headers.get('cache-control'), 'private, no-store')
  assert.equal(response.status, 200)
  assert.equal(await response.text(), 'report')
  assert.equal(gateSnapshot().visits.issued, 1)
})

test('returned cookies group distinct reports without turning a software hint into AI attribution', () => {
  const gate = createGate()
  const first = read(gate, 'item-canary')
  const pair = cookie(first.response)
  const headers = { ...software, cookie: 'app=app-canary; ' + pair + '; theme=light',
    authorization: 'Bearer auth-canary', 'x-forwarded-for': '192.0.2.1' }
  const next = ['item-canary', 'item-b', 'item-c', 'item-d'].map(id => read(gate, id, { headers }))
  const events = [first, ...next].map(result => result.event)
  assert.deepEqual(events.map(e => e.distinct60), [1, 1, 2, 3, 4])
  assert.deepEqual(events.map(e => e.newAlert), [false, false, false, true, false])
  assert.equal(events[3].signal, 'short_reads')
  for (const result of next) assert.equal(result.response.headers.has('set-cookie'), false)
  const snapshot = gate.snapshot()
  assert.deepEqual(snapshot.visits, { issued: 1, resumed: 4, active: 1, expired: 0, evicted: 0, rejected: 0 })
  assert.equal(snapshot.responses, 5)
  assert.equal(snapshot.softwareResponses, 5)
  assert.equal(snapshot.evidence.unknown, 5)
  assert.equal(snapshot.flaggedResponses, 2)
  assert.equal(snapshot.alerts, 1)
  assert.equal(snapshot.ungrouped, 0)
  assert.equal(snapshot.skipped, 0)
  const output = JSON.stringify([events, snapshot])
  for (const marker of ['canary', name, pair.split('=')[1], site, '192.0.2.1'])
    assert.equal(output.includes(marker), false)
  snapshot.visits.issued = 0
  assert.equal(gate.snapshot().visits.issued, 1)
})

test('cookie-less clients with identical headers never join, two returning clients stay separate', () => {
  const gate = createGate()
  const requests = ['a', 'b', 'c'].map(id => read(gate, id))
  assert.deepEqual(requests.map(r => r.event.distinct60), [1, 1, 1])
  const pairs = requests.map(r => cookie(r.response))
  assert.equal(new Set(pairs).size, 3)
  for (const pair of pairs.slice(0, 2)) {
    const { event } = read(gate, 'd', { headers: { ...software, cookie: pair } })
    assert.equal(event.distinct60, 2)
  }
  assert.equal(gate.snapshot().alerts, 0)
})

test('ordinary browser reads can group without producing an automation flag', () => {
  const gate = createGate()
  const headers = { 'user-agent': 'ExampleBrowser/1', 'sec-fetch-site': 'same-origin', origin: site }
  headers.cookie = cookie(read(gate, 'item0', { headers }).response)
  for (let index = 1; index <= 8; index++) {
    const { event } = read(gate, 'item' + index, { headers })
    assert.equal(event.distinct60, index + 1)
    assert.equal(event.agentEvidence, 'unknown')
  }
  assert.equal(gate.snapshot().softwareResponses, 0)
  assert.equal(gate.snapshot().flaggedResponses, 0)
})

test('opt-out bypasses cookie use, while a host-provided bucket takes precedence', () => {
  const gate = createGate()
  const off = createGate({ automatic: false })
  const headers = { ...software, cookie: cookie(read(gate, 'first').response) }
  for (const [instance, options] of [[gate, { automatic: false }], [off, { automatic: true }]]) {
    for (const input of [headers, software]) {
      const { event, response } = read(instance, 'next', { ...options, headers: input })
      assert.equal(event.distinct60, null)
      assert.equal(response.headers.has('set-cookie'), false)
    }
    for (const [index, resource] of ['a', 'b', 'c'].entries()) {
      const { event, response } = read(instance, resource, { headers, bucket: 'server-bucket' })
      assert.equal(event.distinct60, index + 1)
      assert.equal(response.headers.has('set-cookie'), false)
    }
    assert.equal(instance.snapshot().visits.resumed, 0)
    assert.equal(instance.snapshot().visits.rejected, 0)
  }
  assert.equal(read(gate, 'next', { bucket: 'bad bucket' }).event.distinct60, null)
})

test('ambiguous, foreign, malformed and unknown cookies cannot resume a visit', () => {
  const gate = createGate()
  const pair = cookie(read(gate, 'first').response)
  const foreign = cookie(read(createGate(), 'other').response)
  const forged = name + '=' + globalThis.crypto.randomUUID()
  const wrong = [pair + '; ' + pair, pair + ', ' + forged, forged, foreign, name + '=', name,
    name + '=guest', pair.toLowerCase(), pair + 'extra', name + ' =bogus', 'bad; ' + pair,
    'app=this is invalid; ' + pair, 'app="unterminated; ' + pair]
  for (const value of wrong) {
    const { event, response } = read(gate, 'next', { headers: { ...software, cookie: value } })
    assert.equal(event.distinct60, null)
    assert.equal(response.headers.has('set-cookie'), false)
  }
  const headers = { ...software, cookie: pair }
  assert.equal(read(gate, 'next', { headers, origin: site + ':8443' }).event.distinct60, null)
  assert.equal(read(gate, 'next', { headers, origin: 'https://other.example.invalid' }).event.distinct60, null)
  assert.equal(gate.snapshot().visits.rejected, wrong.length + 2)
  assert.equal(read(gate, 'next', { headers }).event.distinct60, 2)
})

test('a fixed expiry, bounded capacity and clear each invalidate old keys', t => {
  let now = 100000
  t.mock.method(Date, 'now', () => now)
  const gate = createGate({ capacity: 2, visitSeconds: 5 })
  const issue = () => ({ ...software, cookie: cookie(read(gate, 'a').response) })
  const first = issue()
  now += 1000
  const second = issue()
  now += 1000
  const third = issue()
  assert.equal(gate.snapshot().visits.active, 2)
  assert.equal(gate.snapshot().visits.evicted, 1)
  assert.equal(read(gate, 'b', { headers: first }).event.distinct60, null)
  now += 3999
  assert.equal(read(gate, 'b', { headers: second }).event.distinct60, 2)
  now += 1
  assert.equal(read(gate, 'c', { headers: second }).event.distinct60, null)
  assert.equal(gate.snapshot().visits.expired, 1)
  assert.equal(gate.snapshot().visits.active, 1)
  assert.equal(gate.snapshot().since, 100000)
  gate.clear()
  assert.deepEqual(gate.snapshot(), createGate().snapshot())
  assert.equal(gate.snapshot().since, now)
  assert.equal(read(gate, 'b', { headers: third }).event.distinct60, null)
  assert.equal(gate.snapshot().visits.active, 0)
})

test('skipped, speculative, insecure and cross-origin requests cannot issue cookies', () => {
  const gate = createGate()
  for (const options of [
    { method: 'HEAD' }, { method: 'PUT' }, { headers: { purpose: 'prefetch' } },
    { headers: { 'sec-purpose': 'prerender' } },
    ...[204, 302, 404, 500].map(status => ({
      response: new globalThis.Response(null, { status, headers: privateHeaders }),
    })),
  ]) {
    const { event, response } = read(gate, 'item', options)
    assert.equal(event, null)
    assert.equal(response.headers.has('set-cookie'), false)
  }
  assert.equal(gate.snapshot().skipped, 8)
  for (const options of [
    { method: 'POST' }, { headers: { purpose: 'preview' } }, { credentials: 'omit' },
    { origin: 'http://reports.example.invalid', headers: { 'x-forwarded-proto': 'https' } },
    { headers: { 'sec-fetch-site': 'cross-site' } }, { headers: { origin: 'https://other.example.invalid' } },
    { resource: '' }, { resource: 'a/b' }, { resource: 'x'.repeat(65) }, { resource: null },
  ]) {
    const { event, response } = read(gate, 'item', options)
    assert.equal(event?.distinct60, null)
    assert.equal(response.headers.has('set-cookie'), false)
  }
  assert.equal(gate.snapshot().visits.active, 0)
  for (const origin of ['http://localhost:3000', 'http://127.0.0.1:8080', 'http://[::1]']) {
    assert.ok(cookie(read(gate, 'item', { origin }).response))
  }
})

test('cacheable or conflicting output headers prevent both issue and reuse', () => {
  const gate = createGate()
  const pair = cookie(read(gate, 'item').response)
  for (const output of [
    {}, ...['private', 'no-store', 'public, no-store', 'private, no-store, public',
      'private, no-store, s-maxage=10', 'private, no-store, max-age=60', 'x="private, no-store, x"']
      .map(value => ({ 'cache-control': value })),
    { ...privateHeaders, 'cdn-cache-control': 'public' },
    { ...privateHeaders, 'surrogate-control': 'max-age=60' },
    { ...privateHeaders, 'set-cookie': name + '=app; HttpOnly' },
  ]) {
    for (const headers of [software, { ...software, cookie: pair }]) {
      const response = new globalThis.Response('report', { headers: output })
      const before = [...response.headers]
      assert.equal(read(gate, 'item2', { response, headers }).event.distinct60, null)
      assert.deepEqual([...response.headers], before)
    }
  }
  assert.equal(gate.snapshot().visits.issued, 1)
  assert.equal(gate.snapshot().visits.resumed, 0)
})

test('read-only and silently filtering headers never leave a phantom visit', () => {
  const gate = createGate()
  for (const append of [() => { throw TypeError('Immutable') }, () => undefined]) {
    const response = new globalThis.Response('report', { headers: privateHeaders })
    response.headers.append = append
    const { event } = read(gate, 'item', { response })
    assert.equal(event.distinct60, null)
    assert.equal(response.headers.has('set-cookie'), false)
  }
  assert.equal(gate.snapshot().visits.rejected, 2)
  assert.equal(gate.snapshot().visits.active, 0)
  assert.equal(gate.snapshot().visits.issued, 0)
  assert.equal(gate.snapshot().ungrouped, 2)
})

test('malformed integration data never interrupts delivery and invalid configuration fails at setup', () => {
  const gate = createGate()
  const response = new globalThis.Response('sample', { headers: privateHeaders })
  for (const request of [null, {}, { method: 'GET', url: 'bad', headers: new globalThis.Headers() }]) {
    const result = gate.observeReport(request, response, { resource: 'item' })
    assert.strictEqual(result.response, response)
    assert.equal(response.headers.has('set-cookie'), false)
  }
  const request = new globalThis.Request(site)
  assert.equal(gate.observeReport(request, response, null).event.distinct60, null)
  assert.equal(gate.observeReport(request, null).event, null)
  assert.equal(gate.snapshot().visits.active, 0)
  for (const options of [{ capacity: 0 }, { visitSeconds: 0 }, { visitSeconds: 1801 },
    { visitSeconds: 1.5 }, { automatic: 'false' }]) assert.throws(() => createGate(options), TypeError)
})
