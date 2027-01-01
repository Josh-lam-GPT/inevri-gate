// SPDX-License-Identifier: MIT
// Local example. Use a separate monitor per site, outside the request handler.
import { createServer } from 'node:http'
import { createFetchMonitor } from '../src/gate.mjs'

const gate = createFetchMonitor()
const routes = new Map([['/','home'],['/catalogue','catalogue'],['/about','about']])

export function observe(request, response, resource, bucket) {
  const event = gate.record(request, response, { group: 'page', resource, bucket })
  if (event) {
    // Log only the coarse result. No path, headers or identifier enter the output.
    console.log(JSON.stringify({ assessment: event.assessment, software: event.clientSignal,
      evidence: event.agentEvidence, alert: event.newAlert }))
  }
  return response
}

const server = createServer(async (incoming, outgoing) => {
  const path = incoming.url.split('?')[0]
  const resource = routes.get(path)
  if (!resource || incoming.method !== 'GET') {
    outgoing.writeHead(404).end('Missing page')
    return
  }
  const response = new Response('Hello from ' + resource + '\n', {
    headers: { 'content-type': 'text/plain; charset=utf-8' }
  })
  // This example has no session key. Missing buckets disable read-pattern analysis.
  const request = new Request('http://127.0.0.1' + path, { headers: incoming.headers })
  const result = observe(request, response, resource)
  outgoing.writeHead(result.status, Object.fromEntries(result.headers))
  outgoing.end(await result.text())
})
server.listen(0, '127.0.0.1', () => {
  console.log('Local demo at http://127.0.0.1:' + server.address().port)
})
