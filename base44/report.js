// SPDX-License-Identifier: MIT
// Optional synthetic documents for a private installation check.
import { createFileRoute } from '@tanstack/react-router'
import { observeReport } from '@/lib/inevri-gate/examples/base44.mjs'

const reports = [
  ['harbour', 'Harbour footfall', '1,280', 'people visited the waterfront in June.'],
  ['market', 'Market attendance', '840', 'visitors stopped at the weekend market.'],
  ['gallery', 'Gallery entries', '315', 'entries were recorded at the exhibition.'],
  ['park', 'Park usage', '2,140', 'visits were recorded along the park trail.'],
]

function serve({ request, params }) {
  const index = reports.findIndex(([label]) => label === params.report)
  if (index === -1) return new Response('Report unavailable', { status: 404 })
  const [resource, title, count, description] = reports[index]
  const next = reports[(index + 1) % reports.length][0]
  const body = `<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} · Field notes</title>
<style>body{margin:0;background:#f6f7f2;color:#173c38;font:18px/1.55 system-ui}
main{max-width:37rem;margin:8vh auto;padding:24px}small{font-size:12px;font-weight:650;letter-spacing:.13em}
h1{line-height:1.1;font-size:clamp(32px,6vw,50px);letter-spacing:-.04em;margin:2rem 0}
article{padding:28px;background:white;border:1px solid #d7e2da;border-radius:18px}
b{display:block;font-size:48px;letter-spacing:-.04em;color:#067464}
nav{display:flex;gap:18px;align-items:center;flex-wrap:wrap;margin-top:28px}
a{color:#154d47;text-underline-offset:4px}a:first-child{background:#12564e;color:white;
text-decoration:none;padding:12px 20px;border-radius:12px}</style>
<main><small>FIELD NOTES &nbsp; / &nbsp; 0${index + 1} OF 04</small>
<h1>${title}</h1><article><b>${count}</b>${description}</article>
<nav><a href="/api/gate-demo/${next}">Next report →</a><a href="/">Home</a></nav>
<p>Sample data for a private demonstration.</p></main></html>`
  const response = new Response(body, { headers: {
    'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'private, no-store',
  } })
  return observeReport(request, response, { resource }).response
}

export const Route = createFileRoute('/api/gate-demo/$report')({
  server: { handlers: { GET: serve } },
})
