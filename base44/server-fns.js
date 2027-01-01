// SPDX-License-Identifier: MIT
import { createServerFn } from '@tanstack/react-start'
import { setResponseHeader, setResponseStatus } from '@tanstack/react-start/server'
import { requireUser } from '@/lib/auth-middleware'
import { adminSummary } from './summary.server.mjs'

export const loadGateSummary = createServerFn({ method: 'POST' })
  .middleware([requireUser])
  .handler(({ context }) => {
    setResponseHeader('Cache-Control', 'private, no-store')
    const data = adminSummary(context.user)
    if (!data) setResponseStatus(403)
    return data
  })
