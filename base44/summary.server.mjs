// SPDX-License-Identifier: MIT
import { gateSnapshot } from '../examples/base44.mjs'

// Supply only the trusted user from Base44's server-side requireUser middleware.
// Keep the wire format small. No raw events, keys, paths or user details.
export function adminSummary(user, read = gateSnapshot) {
  if (user?.role !== 'admin' || typeof user.id !== 'string' || !user.id) return null
  const s = read()
  return {
    since: s.since, updatedAt: Date.now(), responses: s.responses,
    visits: s.visits.issued, grouped: s.responses - s.ungrouped,
    ungrouped: s.ungrouped, softwareResponses: s.softwareResponses,
    flaggedResponses: s.flaggedResponses, alerts: s.alerts,
    unknown: s.evidence.unknown, skipped: s.skipped, errors: s.errors + s.faults,
  }
}
