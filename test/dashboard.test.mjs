// SPDX-License-Identifier: MIT
import test from 'node:test'
import assert from 'node:assert/strict'
import { adminSummary } from '../base44/summary.server.mjs'
import { createGate } from '../examples/base44.mjs'

test('a missing identity, a normal member and a caller role hint cannot read any snapshot', () => {
  let reads = 0
  for (const caller of [null, undefined, {}, { id:'member', role:'user', admin:true },
    { id:'member', role:'Admin' }, { role:'admin' }, { id:'', role:'admin' }]) {
    assert.equal(adminSummary(caller, () => { reads++ }), null)
  }
  assert.equal(reads, 0)
})

test('a verified admin sees totals, separate alerts, and explicit unknowns with no raw data', () => {
  const g = createGate()
  const admin = {role:'admin', id:'operator-secret'}
  const read = () => adminSummary(admin, g.snapshot)
  const empty = read()
  assert.equal(empty.responses, 0)
  const headers = {'user-agent':'node', 'sec-fetch-mode':'cors', accept:'*/*'}
  for (const resource of ['a','b','c','d']) {
    const req = new Request('https://example.test/sensitive', {headers})
    const res = new Response('ok', {headers:{'cache-control':'private, no-store'}})
    const {event} = g.observeReport(req, res, {resource})
    assert.equal(event.enforcement,'none')
    if (!headers.cookie) headers.cookie = res.headers.get('set-cookie').split(';')[0]
  }
  g.observeReport(new Request('https://example.test'), new Response(), { resource: 'a' })
  g.observeReport(new Request('https://example.test'), new Response(null, {status:404}), {resource:'b'})
  const {updatedAt, since, ...data} = read()
  assert.ok(updatedAt >= since && since === empty.since)
  assert.deepEqual(data, {responses:5, visits:1, grouped:4, ungrouped:1,
    softwareResponses:4, flaggedResponses:2, alerts:1, unknown:5, skipped:1, errors:0})
  g.clear()
  assert.equal(read().alerts,0)
  assert.equal(read().responses,0)
})
