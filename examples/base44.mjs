// SPDX-License-Identifier: MIT
// Server-only helper for a Fetch-compatible Base44 route. Copy this file and
// src/gate.mjs into the same folder layout inside your server code.
import { createFetchMonitor } from '../src/gate.mjs'

const monitor = createFetchMonitor({ groups: ['report'] })

export function observeReport(request, response, { resource, bucket } = {}) {
  const event = monitor.record(request, response, { group: 'report', resource, bucket })
  return { response, event }
}
