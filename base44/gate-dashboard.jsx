// SPDX-License-Identifier: MIT
import { createElement } from 'react'
import { createFileRoute } from '@tanstack/react-router'
import { useAuth } from '@/lib/AuthContext'
import GateDashboard from '@/lib/inevri-gate/base44/dashboard'
import { loadGateSummary } from '@/lib/inevri-gate/base44/server-fns'

export const Route = createFileRoute('/_authed/gate-dashboard')({
  ssr: false,
  head: () => ({ meta: [{ title: 'Visit overview · INEVRI Gate' }, { name: 'robots', content: 'noindex' }] }),
  component: PrivateGate,
})

function PrivateGate() {
  const { user } = useAuth()
  if (user?.role !== 'admin') return <main role="status" className="ig-dashboard">An app administrator account is required.</main>
  return createElement(GateDashboard, { key: user.id, load: loadGateSummary })
}
