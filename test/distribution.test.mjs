import assert from 'node:assert/strict'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'
import { createFetchMonitor, createFirstPartyMonitor, identifyProvider } from '../src/gate.mjs'

const origin = 'https://example.invalid'
const report = { group: 'report', bucket: 'bucket-canary', resource: 'item-canary' }
const nonce = 'syntheticNonceForTestsOnly'

function documentRequest() {
  return new Request(origin + '/catalogue', {
    headers: {
      'user-agent': 'HeadlessChrome/120.0',
      'sec-ch-ua': '"HeadlessChrome";v="120"',
      'sec-fetch-mode': 'navigate',
      'sec-fetch-dest': 'document',
      'sec-fetch-site': 'none',
    },
  })
}

function documentResponse(cache = 'private, no-store') {
  return new Response('<p>Catalogue</p>', {
    headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': cache },
  })
}

test('record leaves the application request and response intact', async () => {
  const monitor = createFetchMonitor()
  const request = new Request(origin + '/items', { method: 'POST', body: 'sample' })
  const response = new Response('saved', {
    status: 201,
    headers: { 'content-length': '5', 'x-example': 'unchanged' },
  })
  const before = [[...request.headers], [...response.headers]]
  const event = monitor.record(request, response, { ...report, group: 'api' })
  assert.equal(event.enforcement, 'none')
  assert.equal(response.status, 201)
  assert.deepEqual([[...request.headers], [...response.headers]], before)
  assert.equal(request.bodyUsed, false)
  assert.equal(response.bodyUsed, false)
  assert.equal(await request.text(), 'sample')
  assert.equal(await response.text(), 'saved')
  assert.equal(monitor.snapshot().bodyBytes, 5)
})

test('aggregate counters contain no raw visitor or application values', () => {
  const monitor = createFirstPartyMonitor()
  const request = new Request(origin + '/path-canary?q=query-canary', {
    headers: {
      'user-agent': 'canary-client/1',
      cookie: 'example=cookie-canary',
      authorization: 'Bearer auth-canary',
      'x-forwarded-for': '192.0.2.1',
    },
  })
  const result = monitor.record(request, documentResponse(), {
    ...report, trustedIp: '198.51.100.2',
  }, nonce)
  const summary = monitor.snapshot()
  assert.equal(summary.responses, 1)
  assert.equal(summary.evidence.unknown, 1)
  assert.equal(result.script, '')
  const output = JSON.stringify([summary, result.event, result.host])
  for (const marker of ['canary', nonce, origin, '192.0.2.1', '198.51.100.2']) {
    assert.equal(output.includes(marker), false, 'unexpected value in output: ' + marker)
  }
})

test('client declarations and signature fields alone cannot establish provider identity', async () => {
  const userAgent = 'GPTBot/1.0'
  assert.equal(identifyProvider({ userAgent }).verified, false)
  assert.equal(identifyProvider({ userAgent: 'ExampleClient/1.0' }).provider, null)
  const request = new Request(origin + '/items', {
    headers: {
      'user-agent': userAgent,
      'x-signed-agent': 'true',
      'x-verified-bot': 'true',
      'cf-connecting-ip': '203.0.113.3',
      signature: 'example=:AA==:',
      'signature-input': 'example=("@method")',
    },
  })
  const response = documentResponse()
  const event = await createFetchMonitor().recordVerified(request, response, report)
  assert.equal(event.agentEvidence, 'unknown')
  const { host } = createFirstPartyMonitor().record(request, response, report, nonce)
  assert.equal(host.nativeSigned, null)
  assert.equal(host.verifiedBot, null)
  assert.equal(host.hostSigned, null)
  assert.equal(host.hostProvider, null)
  assert.equal(host.networkClient, null)
})

test('runtime fields and host hints stay separate from document observations', () => {
  const plain = createFirstPartyMonitor().record(documentRequest(), documentResponse(), report, nonce)
  const request = documentRequest()
  // Synthetic server-side metadata. No HTTP field carries these flags.
  request.cf = {
    botManagement: { signedAgent: true, verifiedBot: false },
    verifiedBotCategory: 'AI Assistant',
  }
  const annotated = createFirstPartyMonitor().record(request, documentResponse(),
    { ...report, signedAgent: true }, nonce)
  assert.equal(annotated.host.nativeSigned, true)
  assert.equal(annotated.host.verifiedBot, false)
  assert.equal(annotated.host.category, 'ai_assistant')
  assert.equal(annotated.host.hostSigned, true)
  assert.equal(annotated.host.hostProvider, null)
  assert.equal(annotated.event.agentEvidence, 'unknown')
  assert.deepEqual(annotated.event, plain.event)
  assert.ok(plain.script && annotated.script)
})

test('only an opted-in, non-cacheable report can issue a receipt', () => {
  const monitor = createFirstPartyMonitor()
  const request = documentRequest()
  const page = { ...report, group: 'page' }
  assert.equal(monitor.record(request, documentResponse(), page, nonce).script, '')
  assert.equal(monitor.record(request, documentResponse(), report).script, '')
  assert.equal(monitor.record(request, documentResponse('public'), report, nonce).script, '')
  assert.equal(monitor.snapshot().firstParty.pending, 0)
})

// Exercise the package's generated snippet with a local substitute for fetch.
// The test only constructs Request objects and never opens a connection.
function captureReceipt(script, webdriver) {
  const prefix = `<script nonce="${nonce}">`
  const suffix = '</script>'
  assert.ok(script.startsWith(prefix) && script.endsWith(suffix))
  const body = script.slice(prefix.length, -suffix.length)
  assert.ok(!body.includes('<'))
  const window = {}
  window.top = window
  let onLoad
  let call
  runInNewContext(body, {
    window,
    document: { prerendering: false },
    navigator: { webdriver },
    addEventListener(name, callback) { if (name === 'load') onLoad = callback },
    async fetch(path, options) { call = { path, options } },
  }, { timeout: 1000 })
  assert.equal(call, undefined)
  onLoad?.()
  if (!webdriver) {
    assert.equal(call, undefined)
    return
  }
  assert.equal(call.options.method, 'POST')
  assert.equal(call.options.mode, 'same-origin')
  assert.equal(call.options.credentials, 'omit')
  assert.equal(call.options.referrerPolicy, 'no-referrer')
  const url = new URL(call.path, origin)
  assert.equal(url.origin, origin)
  return new Request(url, {
    method: call.options.method,
    headers: {
      ...call.options.headers,
      origin,
      'sec-fetch-site': 'same-origin',
      'sec-fetch-mode': 'same-origin',
      'sec-fetch-dest': 'empty',
    },
  })
}

test('receipts are single-use and clearing one installation cannot reset another', () => {
  const left = createFirstPartyMonitor()
  const right = createFirstPartyMonitor()
  const initial = left.snapshot()
  const issue = monitor => monitor.record(documentRequest(), documentResponse(), report, nonce).script
  const script = issue(left)
  captureReceipt(script, false)
  const first = captureReceipt(script, true)
  const second = captureReceipt(issue(right), true)
  assert.equal(right.handle(first).status, 204)
  assert.equal(right.snapshot().firstParty.browserAutomation, 0)
  assert.equal(left.handle(first).status, 204)
  assert.equal(left.handle(first).status, 204)
  assert.equal(left.snapshot().firstParty.browserAutomation, 1)
  assert.equal(left.snapshot().firstParty.pending, 0)
  const outstanding = captureReceipt(issue(left), true)
  left.clear()
  left.handle(outstanding)
  assert.deepEqual(left.snapshot(), initial)
  assert.equal(right.snapshot().firstParty.pending, 1)
  right.handle(second)
  const summary = right.snapshot()
  assert.equal(summary.responses, 1)
  assert.equal(summary.firstParty.browserAutomation, 1)
  assert.equal(summary.evidence.unknown, 1)
  right.clear()
  assert.deepEqual(right.snapshot(), initial)
})

test('a generic signed client has no named provider or assistant classification', () => {
  const event = createFetchMonitor().record(new Request(origin), documentResponse(),
    { ...report, signedAgent: true })
  assert.equal(event.source, 'signed_agent')
  assert.equal(event.kind, 'unknown')
  assert.equal(event.provider, 'Signed agent')
  assert.equal(event.enforcement, 'none')
})

test('the Base44 helper returns the original response and does not join ungrouped visitors', async () => {
  const { observeReport } = await import('../examples/base44.mjs')
  const input = new Request(origin)
  const output = documentResponse()
  for (const resource of ['item-a', 'item-b', 'item-c']) {
    const { response, event } = observeReport(input, output, { resource, automatic: false })
    assert.strictEqual(response, output)
    assert.equal(event.distinct60, null)
    assert.equal(event.newAlert, false)
  }
  assert.equal(output.bodyUsed, false)
})

test('separate deployments do not share short-lived reading history', () => {
  const first = createFetchMonitor(), second = createFetchMonitor()
  const req = new Request(origin, { headers: { 'user-agent':'node', accept:'*/*', 'sec-fetch-mode':'cors' } })
  const res = documentResponse()
  const sample = (monitor,resource) => monitor.record(req, res, { ...report, resource })
  sample(first,'one')
  sample(first,'two')
  assert.equal(sample(second,'three').newAlert,false)
  const last = sample(first,'three')
  assert.equal(last.newAlert,true)
  assert.equal(last.agentEvidence,'unknown')
  assert.equal(last.enforcement,'none')
})

test('optional receipts require an explicitly private, unshared response', () => {
  const cases = [
    ['no-store', null, false],
    ['private', null, false],
    ['private, no-store, public', null, false],
    ['private, no-store, s-maxage=60', null, false],
    ...['cdn-cache-control', 'surrogate-control', 'cloudflare-cdn-cache-control',
      'vercel-cdn-cache-control'].map(header => ['private, no-store', header, false]),
    ['PRIVATE, NO-STORE, max-age=0', null, true],
    ['no-store, private', null, true],
  ]
  for (const [policy, override, allowed] of cases) {
    const monitor = createFirstPartyMonitor()
    const response = documentResponse(policy)
    if (override) response.headers.set(override, 'max-age=60')
    const before = [...response.headers]
    const { script, event } = monitor.record(documentRequest(), response, report, nonce)
    assert.equal(Boolean(script), allowed, override || policy)
    assert.equal(monitor.snapshot().firstParty.pending, Number(allowed))
    assert.equal(monitor.snapshot().responses, 1)
    assert.equal(event.enforcement, 'none')
    assert.equal(event.agentEvidence, 'unknown')
    assert.deepEqual([...response.headers], before)
    assert.equal(response.bodyUsed, false)
  }
})

test('non-empty receipts stay uncounted without reading the body or consuming a pending token', () => {
  const monitor = createFirstPartyMonitor()
  const { script } = monitor.record(documentRequest(), documentResponse(), report, nonce)
  const receipt = captureReceipt(script, true)
  const withBody = new Request(receipt.url, {
    method: 'POST', headers: receipt.headers, body: new Uint8Array([1]),
  })
  assert.equal(monitor.handle(withBody).status, 204)
  assert.equal(withBody.bodyUsed, false)
  assert.equal(monitor.snapshot().firstParty.browserAutomation, 0)
  assert.equal(monitor.snapshot().firstParty.pending, 1)
  assert.equal(monitor.handle(receipt).status, 204)
  assert.equal(monitor.snapshot().firstParty.browserAutomation, 1)
})
