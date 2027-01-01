// SPDX-License-Identifier: MIT
import { useEffect, useState } from 'react'
import './dashboard.css'

const counts = ['responses', 'softwareResponses', 'flaggedResponses', 'alerts',
  'ungrouped', 'grouped', 'visits', 'skipped', 'errors', 'unknown']

// Keep only the expected counters in component state. A failed response must
// never appear as an empty monitor or expose a server error to the browser UI.
function readSnapshot(data) {
  const snapshot = {}
  for (const key of counts) {
    if (!Number.isSafeInteger(data[key]) || data[key] < 0) throw Error()
    snapshot[key] = data[key]
  }
  for (const key of ['since', 'updatedAt']) {
    const value = data[key]
    if (value !== null && (!Number.isSafeInteger(value) || value < 0 || value > 8.64e15)) throw Error()
    snapshot[key] = value
  }
  return snapshot
}

const number = new Intl.NumberFormat('en')
const timestamp = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric', month: 'short', year: 'numeric',
  hour: '2-digit', minute: '2-digit', second: '2-digit', timeZoneName: 'short'
})

export function Metric({ label, count, note }) {
  return (
    <div className="ig-metric">
      <dt>{label}</dt>
      <dd>{number.format(count)}</dd>
      <dd className="ig-note">{note}</dd>
    </div>
  )
}

export function Row({ label, count }) {
  return <div className="ig-row"><dt>{label}</dt><dd>{number.format(count)}</dd></div>
}

export function Summary({ data }) {
  return (
    <>
      <div className="ig-times">
        <span>{data.since === null ? 'Start time unavailable' : 'Counting since ' + timestamp.format(data.since)}</span>
        <span>{data.updatedAt === null ? 'Update time unavailable' : 'Updated ' + timestamp.format(data.updatedAt)}</span>
      </div>
      {data.responses === 0 && (
        <div className="ig-empty">
          <strong>No responses observed yet</strong>
          <p>Open a monitored page, then refresh this view. Only eligible responses are counted.</p>
        </div>
      )}
      <dl className="ig-summary">
        <Metric label="Responses" count={data.responses} note="Eligible responses observed" />
        <Metric label="Visits started" count={data.visits} note="One person can start multiple visits" />
        <Metric label="Alerts" count={data.alerts} note="Repeat alerts are suppressed" />
      </dl>
      <div className="ig-details">
        <section>
          <h2>Response signals</h2>
          <dl>
            <Row label="Software signal" count={data.softwareResponses} />
            <Row label="Possible automation" count={data.flaggedResponses} />
            <Row label="Unknown provider evidence" count={data.unknown} />
          </dl>
          <p>Signals can overlap. A software hint or automation flag cannot verify AI use or provider identity.</p>
        </section>
        <section>
          <h2>Visit grouping</h2>
          <dl>
            <Row label="Grouped responses" count={data.grouped} />
            <Row label="Ungrouped responses" count={data.ungrouped} />
          </dl>
          {data.responses > 0 && (
            <meter min={0} max={data.responses} value={data.grouped} aria-label="Share of responses grouped" />
          )}
          <p>Ungrouped responses count toward the total. Gate cannot connect them to other reads in a visit.</p>
        </section>
      </div>
      <div className="ig-health">
        <dl>
          <Row label="Skipped" count={data.skipped} />
          <Row label="Errors" count={data.errors} />
        </dl>
        <p>Only the current server worker is shown. Counters reset when it restarts.</p>
      </div>
    </>
  )
}

// The host must authorize every load on the server and disable response caching.
// Fetch on entry and manual refresh only. Drop hidden or expired snapshots.
export default function GateDashboard({ load }) {
  const [attempt, setAttempt] = useState(0)
  const [result, setResult] = useState(null)
  const current = result?.load === load && result?.attempt === attempt ? result : null

  useEffect(() => {
    let active = true
    let timer
    function discard(status) {
      if (!active) return
      active = false
      clearTimeout(timer)
      setResult({ load, attempt, status })
    }
    function hide() { discard('expired') }
    function visibility() { if (document.hidden) hide() }
    window.addEventListener('pagehide', hide)
    document.addEventListener('visibilitychange', visibility)
    timer = setTimeout(() => discard('unavailable'), 15000)
    // Defer the request so a development Strict Mode remount cannot double it.
    Promise.resolve().then(async () => {
      if (!active) return
      try {
        const data = readSnapshot(await load())
        if (!active) return
        clearTimeout(timer)
        setResult({ load, attempt, status: 'ready', data })
        timer = setTimeout(hide, 5 * 60 * 1000)
      } catch {
        discard('unavailable')
      }
    })
    return () => {
      active = false
      clearTimeout(timer)
      window.removeEventListener('pagehide', hide)
      document.removeEventListener('visibilitychange', visibility)
    }
  }, [load, attempt])

  return (
    <section className="ig-dashboard" aria-label="INEVRI Gate">
      <header>
        <div>
          <div className="ig-brand">INEVRI Gate <span>Private</span></div>
          <h1>Visit overview</h1>
        </div>
        <button type="button" disabled={!current} onClick={() => {
          setResult(null)
          setAttempt(n => n + 1)
        }}>
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor"
            strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M20 11a8 8 0 1 0-1.4 5.6M20 4v7h-7" />
          </svg>
          Refresh
        </button>
      </header>
      <div role="status">
        {!current && <p>Checking access and loading counters…</p>}
        {current?.status === 'expired' && <p>Private snapshot cleared. Refresh to check access and load new counts.</p>}
        {current?.status === 'unavailable' && <p>Dashboard unavailable. Check your sign-in and permissions, then refresh.</p>}
        {current?.status === 'ready' && <span className="ig-sr">Counters updated.</span>}
      </div>
      {current?.status === 'ready' && <Summary data={current.data} />}
    </section>
  )
}
