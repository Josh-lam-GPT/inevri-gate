// SPDX-License-Identifier: MIT
// INEVRI Gate Community. Server-side ESM. No remote requests on import.
// Optional network tables are generated locally by scripts/refresh-feeds.py.
const feeds = {}

// Offline, informational provider attribution. Only pass the transport peer
// address or an address authenticated by a trusted ingress. Never use a
// visitor-supplied header, a forwarded chain or a browser-provided address.

const products = new Map()
function register(kind, names) {
  for (const provider of names) {
    const feed = ['ClaudeBot', 'Claude-SearchBot'].includes(provider)
      ? 'AnthropicCrawlers' : provider
    products.set(provider.toLowerCase(), {provider, kind, feed})
  }
}
register('training', ['GPTBot', 'ClaudeBot', 'MistralAI-Training'])
register('search', ['OAI-SearchBot', 'PerplexityBot', 'Claude-SearchBot', 'MistralAI-Index'])
register('assistant', ['ChatGPT-User', 'Perplexity-User', 'Claude-User', 'Claude-Agent', 'MistralAI-User'])
register('crawler', ['OAI-AdsBot'])
// Generic clients are always claims. They can be ordinary user-driven tools.
register('crawler', ['Googlebot', 'bingbot', 'CCBot', 'Wget', 'Scrapy', 'curl',
  'python-requests', 'python-httpx', 'Python-urllib', 'Go-http-client', 'HTTrack'])

function ipv4(s) {
  const bytes = s.split('.')
  if (bytes.length !== 4) return null
  let value = 0
  for (const byte of bytes) {
    if (!/^(?:0|[1-9]\d{0,2})$/.test(byte) || +byte > 255) return null
    value = value * 256 + +byte
  }
  return {bits: 32, value: BigInt(value)}
}

function address(s) {
  if (typeof s !== 'string' || !s.length || s.length > 45 || /[^0-9a-fA-F:.]/.test(s)) return null
  if (!s.includes(':')) return ipv4(s)
  if (s.includes('.')) {
    const last = s.lastIndexOf(':') + 1
    const v4 = ipv4(s.slice(last))
    if (!v4) return null
    s = s.slice(0, last) + (v4.value >> 16n).toString(16) + ':' + (v4.value & 65535n).toString(16)
  }
  const [head, tail, extra] = s.split('::')
  if (extra !== undefined) return null
  const left = head ? head.split(':') : []
  const right = tail ? tail.split(':') : []
  const missing = 8 - left.length - right.length
  if (tail === undefined ? missing !== 0 : missing < 1) return null
  let value = 0n
  for (const part of [...left, ...Array(missing).fill('0'), ...right]) {
    if (!/^[0-9a-fA-F]{1,4}$/.test(part)) return null
    value = (value << 16n) | BigInt('0x' + part)
  }
  // Node may expose IPv4 clients as ::ffff:a.b.c.d on dual-stack listeners.
  if ((value >> 32n) === 65535n) return {bits: 32, value: value & 0xffffffffn}
  return {bits: 128, value}
}

// Shared with the offline updater. Reject the whole feed on malformed,
// excessively broad or non-network entries. Index once per isolate.
function compileRanges(prefixes) {
  if (!Array.isArray(prefixes) || !prefixes.length || prefixes.length > 10000) return null
  const index = {32: new Map(), 128: new Map()}
  for (const entry of prefixes) {
    if (typeof entry !== 'string' || entry.length > 49) return null
    const [literal, length, extra] = entry.split('/')
    const ip = address(literal)
    if (!ip || extra !== undefined || !/^[1-9]\d{0,2}$/.test(length) ||
        (ip.bits === 32 && literal.includes(':')) ||
        +length > ip.bits || +length < (ip.bits === 32 ? 8 : 16)) return null
    const shift = BigInt(ip.bits - +length)
    const network = ip.value >> shift
    if ((network << shift) !== ip.value) return null
    const byMask = index[ip.bits]
    if (!byMask.has(shift)) byMask.set(shift, new Set())
    byMask.get(shift).add(network)
  }
  return literal => {
    const ip = address(literal)
    if (!ip) return null
    for (const [shift, networks] of index[ip.bits]) {
      if (networks.has(ip.value >> shift)) return true
    }
    return false
  }
}

const ranges = new Map()
for (const [name, feed] of Object.entries(feeds)) {
  const maxSeconds = ['Claude-Agent', 'AnthropicCrawlers'].includes(name) ? 3600 : 48 * 3600
  const {fetchedAt, ttlSeconds, ageSeconds} = feed
  const valid = Number.isSafeInteger(fetchedAt) && fetchedAt > 0 &&
    Number.isSafeInteger(ttlSeconds) && ttlSeconds > 0 &&
    Number.isSafeInteger(ageSeconds) && ageSeconds >= 0
  const expiresAt = fetchedAt + (Math.min(ttlSeconds, maxSeconds) - ageSeconds) * 1000
  ranges.set(name, {fetchedAt, expiresAt, check: valid && compileRanges(feed.prefixes)})
}

function unknown(reason = 'unknown') {
  return {provider: null, kind: 'unknown', verified: false, reason}
}

function identifyProvider({userAgent, trustedIp, now = Date.now()} = {}) {
  if (typeof userAgent !== 'string' || !userAgent || userAgent.length > 512 ||
      /[^\x20-\x7e]/.test(userAgent)) return unknown()
  let claim
  for (const word of userAgent.split(/[ ();]+/)) {
    const product = /^([A-Za-z0-9-]+)(?:\/[0-9]+(?:\.[0-9]+)*)?$/.exec(word)
    if (!product) continue
    const match = products.get(product[1].toLowerCase())
    if (!match) continue
    if (claim && claim !== match) return unknown('ambiguous')
    claim = match
  }
  if (!claim) return unknown()
  const {provider, kind, feed} = claim
  const result = reason => ({provider, kind, verified: reason === 'range-match', reason})
  const range = ranges.get(feed)
  if (!range) return result('claim-only')
  if (!range.check || !Number.isSafeInteger(now) ||
      now < range.fetchedAt || now >= range.expiresAt) return result('stale-ranges')
  const matches = range.check(trustedIp)
  if (matches === null) return result('untrusted-ip')
  return result(matches ? 'range-match' : 'range-mismatch')
}

// Passive evidence only. Nothing in this module can modify an HTTP response.
// Supply a stable, opaque per-visitor bucket and opaque resource tokens.
// Do not use account IDs, full URLs, credentials or raw addresses as tokens.
const blank = () => ({responses:0, measuredResponses:0, bodyBytes:0, flaggedResponses:0})
const validToken = s => typeof s === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(s)
const delay = 300000
const longWindow = 1800000
const anonymous = Object.freeze({kind:'unknown',provider:null,verified:false,reason:'no_match'})
// Generic software hints are untrusted. They cannot establish who is using
// a browser or whether an AI or a person is responsible for a request.
function clientHint(ua) {
  if(typeof ua!=='string' || ua.length>512 || /[^\x20-\x7e]/.test(ua))return 'none'
  if(/(?:^|[ ();])HeadlessChrome\/\d+(?:\.\d+)*(?=$|[ ();])/i.test(ua))return 'headless_browser'
  if(/^node(?:\/\d+(?:\.\d+)*)?$/i.test(ua))return 'http_runtime'
  return 'none'
}
// An explicitly declared client is a software observation only. Never promote
// two fields supplied by the same browser to a verified operator or model.
function software(e,hint,source,match) {
  if(source==='signed_agent'||source==='provider_match')return source
  if(hint==='headless_browser' && e.fetchMode==='navigate' && e.fetchDest==='document'
      && typeof e.brands==='string' && e.brands.length<=512 && !/[^\x20-\x7e]/.test(e.brands)){
    const version=/(?:^|[ ();])HeadlessChrome\/(\d{1,4})(?:\.\d+)*(?=$|[ ();])/i.exec(e.userAgent)?.[1]
    const claims=e.brands.split(',').filter(v=>/^\s*"HeadlessChrome"/i.test(v))
    const declared=claims.length===1 && /^\s*"HeadlessChrome"\s*;\s*v="(\d{1,4})"\s*$/i.exec(claims[0])?.[1]
    if(version && declared===version)return 'headless_document'
  }
  if(hint==='http_runtime' && e.fetchMode==='cors' && !e.fetchDest && e.accept==='*/*')return 'http_client'
  if(source==='claimed' && ['Scrapy','Wget'].includes(match.provider))return 'crawler_claim'
  if(typeof e.userAgent==='string' && e.userAgent.length<=512 &&
    /^Node\/simplecrawler \d+\.\d+\.\d+(?: |$)/.test(e.userAgent))return 'crawler_claim'
  return 'none'
}
// Per-request provenance is independent of the reading rule. These are
// observations, not grants, denials, model names or proof of a scrape.
function pageContext(e,clientSignal) {
  if(e.method!=='GET' || clientSignal!=='headless_document')return 'none'
  if(e.fetchSite==='same-origin')return 'same_origin_headless'
  if(e.fetchSite==='none')return 'direct_headless'
  return 'none'
}
function emptyEvidence() {
  return {registered_key:0,signed_agent:0,provider_network:0,unknown:0}
}
function emptyDocuments(){
  return {same_origin_headless:0,direct_headless:0,none:0}
}
function accumulate(target,bytes,flagged) {
  target.responses++
  if(Number.isSafeInteger(bytes) && bytes>=0) {
    target.measuredResponses++
    target.bodyBytes+=bytes
  }
  if(flagged)target.flaggedResponses++
}
function createObserver({identifyProvider=()=>anonymous, groups=['page','report','api','file'], capacity=4096}={}) {
  if (!Number.isInteger(capacity) || capacity<1 || capacity>50000 ||
      !Array.isArray(groups) || !groups.length || groups.length>64 || !groups.every(validToken) ||
      typeof identifyProvider!=='function') throw TypeError('Invalid monitor options')
  const allowed=new Set(groups)
  const ordinary=new Map(), declared=new Map(), counts=new Map()
  let evidence=emptyEvidence(),documents=emptyDocuments()
  let total=blank(), ungrouped=0,evictions=0,errors=0,alerts=0,softwareResponses=0
  function trim(map,cutoff) {
    for(const [key,item] of map){
      if(item.last>cutoff)break
      map.delete(key)
    }
  }
  function expire(t) {
    trim(ordinary,t-delay)
    trim(declared,t-longWindow)
  }
  function assess(bucket,group,item,now,client,method) {
    expire(now)
    const none={signal:'none',newAlert:false,distinct60:null,readPattern:'none'}
    if(!validToken(bucket)||!validToken(item)) {
      ungrouped++
      return none
    }
    const supported=client!=='none'
    const activity=supported?declared:ordinary
    const key=[bucket,group,client,method].join('|')
    const prior=activity.get(key)
    activity.delete(key)
    if(ordinary.size+declared.size>=capacity){
      const first=ordinary.keys().next().value
      const second=declared.keys().next().value
      if(first!==undefined && (second===undefined || ordinary.get(first).last<=declared.get(second).last))
        ordinary.delete(first)
      else declared.delete(second)
      evictions++
    }
    const ttl=supported?longWindow:delay
    const continuous=prior && now>=prior.last && now-prior.last<ttl
    const rows=continuous?prior.rows.filter(e=>e.time>now-ttl).slice(-63):[]
    rows.push({time:now,id:item})
    const distinct=xs=>new Set(xs.map(e=>e.id)).size
    const minute=rows.filter(e=>e.time>now-60000)
    const distinct60=distinct(minute)
    const five=rows.filter(e=>e.time>now-delay)
    const rapid=minute.filter(e=>e.time>now-10000)
    const readPattern=distinct60>=8?'wide_1m':distinct(five)>=16?'wide_5m':
      rapid.length>=20?'burst_10s':'none'
    // Volume alone never flags a person. Require multiple distinct items.
    let signal='none'
    if(supported){
      if(readPattern!=='none' && distinct60>=3)signal=readPattern
      else if(method==='GET'){
        const unique=distinct(rows)
        if(unique>=8 && now-rows[0].time>=120000 && unique/rows.length>=0.85)
          signal='sustained_reads'
        else if(client!=='crawler_claim' && distinct(minute.filter(e=>e.time>now-15000))>=3)
          signal='short_reads'
      }
    }
    const lastFlag=continuous?prior.lastFlag:null
    const newAlert=signal!=='none' && (lastFlag==null || now-lastFlag>=delay)
    activity.set(key,{rows,last:now,lastFlag:signal==='none'?lastFlag:now})
    if(newAlert)alerts++
    return {signal,newAlert,distinct60,readPattern}
  }
  function observe(e={}) {
    try {
      if(!['GET','POST'].includes(e.method) || !Number.isInteger(e.status) || e.status<200 ||
        e.status>=300 || e.status===204 || e.speculative || !allowed.has(e.group))return null
      const now=e.now??Date.now()
      if(!Number.isSafeInteger(now)||now<0) return null
      const match=identifyProvider({userAgent:e.userAgent,trustedIp:e.trustedIp,now})||anonymous
      const verified=e.signedAgent===true
      const hint=clientHint(e.userAgent)
      const source=verified?'signed_agent':match.verified?'provider_match':match.provider?'claimed':'unknown'
      const provider=verified?(e.verifiedChatGPT===true?'ChatGPT':'Signed agent'):match.provider||'Unknown'
      const kind=verified?(e.verifiedChatGPT===true?'assistant':'unknown'):match.kind
      const clientSignal=software(e,hint,source,match)
      if(clientSignal!=='none')softwareResponses++
      const measured=assess(e.bucket,e.group,e.resource,now,clientSignal,e.method)
      const flagged=measured.signal!=='none'
      const documentEvidence=pageContext(e,clientSignal)
      const agentEvidence=e.registeredProof===true?'registered_key':verified?'signed_agent':
        source==='provider_match'?'provider_network':'unknown'
      evidence[agentEvidence]++
      documents[documentEvidence]++
      const key=JSON.stringify([e.group,source,provider,kind,hint,clientSignal])
      if(!counts.has(key))counts.set(key,{group:e.group,source,provider,kind,clientHint:hint,clientSignal,...blank()})
      accumulate(total,e.bytes,flagged)
      accumulate(counts.get(key),e.bytes,flagged)
      return Object.freeze({group:e.group,source,provider,kind,clientHint:hint,clientSignal,agentEvidence,documentEvidence,...measured,
        assessment:flagged?'possible_automation':'no_pattern', enforcement:'none'})
    } catch { errors++;return null }
  }
  function snapshot() {
    return {...total,evidence:{...evidence},documents:{...documents},alerts,softwareResponses,ungrouped,evictions,errors,breakdown:[...counts.values()].map(row=>({...row}))}
  }
  function clear(){evidence=emptyEvidence();documents=emptyDocuments();ordinary.clear();declared.clear();counts.clear();total=blank();ungrouped=evictions=alerts=errors=softwareResponses=0}
  return Object.freeze({observe,snapshot,clear,expire:()=>expire(Date.now())})
}


// For Fetch runtimes. Call on an already produced response or in a host
// completion hook. No body reads, remote lookups, header changes or I/O.
// bucket and resource are host-issued opaque tokens. No cross-site keys.
function createFetchMonitor({capacity,groups,verifyRegistered}={}) {
  if(verifyRegistered!==undefined && typeof verifyRegistered!=='function')throw TypeError('Bad verifier')
  const observer=createObserver({capacity,groups,identifyProvider})
  let faults=0,epoch=0
  function collect(req,res,context,registeredProof,now) {
    try {
      if(!context || !res || !req) return null
      const {bucket,group,resource,trustedIp,signedAgent,verifiedChatGPT}=context
      const speculative=/prefetch|prerender/i.test([req.headers.get('sec-purpose'),req.headers.get('purpose')].join(' '))
      const length=res.headers.get('content-length')
      const userAgent=req.headers.get('user-agent')
      return observer.observe({group,resource,bucket,registeredProof,now,trustedIp,userAgent,speculative,
        fetchSite:req.headers.get('sec-fetch-site'),brands:req.headers.get('sec-ch-ua'),fetchMode:req.headers.get('sec-fetch-mode'),
        fetchDest:req.headers.get('sec-fetch-dest'),accept:req.headers.get('accept'),
        method:req.method,status:res.status,bytes:length===null?undefined:Number(length),
        verifiedChatGPT:verifiedChatGPT===true && signedAgent===true,
        signedAgent:signedAgent===true || req.cf?.botManagement?.signedAgent===true})
    }catch{faults++;return null}
  }
  function record(req,res,context) {return collect(req,res,context,false)}
  // Optional. Schedule this instead of record on the host's response-complete
  // hook. Only a configured local verifier can supply a registered key result.
  async function recordVerified(req,res,context) {
    const version=epoch
    const now=Date.now()
    let proof=false
    try{
      if(!req || !res || !context || req.method!=='GET' || res.status<200 ||
          res.status>=300 || res.status===204 ||
          /prefetch|prerender/i.test([req.headers.get('sec-purpose'),req.headers.get('purpose')].join(' ')))return record(req,res,context)
      if(verifyRegistered && req.headers.has('signature') && req.headers.has('signature-input')){
        proof=(await verifyRegistered(req))===true
      }
    }catch{if(version===epoch)faults++}
    if(version!==epoch)return null
    return collect(req,res,context,proof,now)
  }
  function clear(){epoch++;observer.clear();faults=0}
  return Object.freeze({record,recordVerified,clear,snapshot:()=>{observer.expire();return {...observer.snapshot(),faults}}})
}

export {createFetchMonitor,identifyProvider}

// Separate observation channel. Only the runtime and a trusted host integration
// may provide these fields. Neither HTTP headers nor query labels are trusted.
// No raw address, arbitrary category, provider claim or header is retained.
function hostSnapshot(request, context={}) {
  let signed=null, hostProvider=null
  const tri = value => typeof value==='boolean' ? value : null
  let cf, bm, category, nativeSigned=null, verifiedBot=null, detection=null
  try {
    cf = request.cf
    bm = cf?.botManagement
    nativeSigned = tri(bm?.signedAgent)
    verifiedBot = tri(bm?.verifiedBot)
    category = cf?.verifiedBotCategory
    if (Array.isArray(bm?.detectionIds))
      detection = bm.detectionIds.includes(129220581)
  } catch { /* unavailable fields are unknown */ }
  const kind = category==='AI Assistant'?'ai_assistant':category==='AI Crawler'?'ai_crawler':
    typeof category==='string' && category.trim()?'other':null
  try {
    signed=tri(context?.signedAgent)
    hostProvider=signed===true && context?.verifiedChatGPT===true?'ChatGPT':null
  } catch { /* Missing host evidence stays unknown. */ }
  let network = 'unknown', networkClient=null
  try {
    const matched = identifyProvider({userAgent:request.headers.get('user-agent'),
      trustedIp:context?.trustedIp})
    if (matched.verified) { network = 'range-match'; networkClient=matched.provider }
    else if (['range-mismatch','untrusted-ip','stale-ranges'].includes(matched.reason))
      network=matched.reason
  } catch { /* Missing host evidence stays unknown. */ }
  return Object.freeze({nativeSigned,verifiedBot,category:kind,chatgptDetection:detection,
    hostSigned:signed,hostProvider,
    network,networkClient})
}

// Untrusted software telemetry. No agent identity, permission or risk decisions.
// Render at the end of a private, non-cacheable report. Never reuse a script.


const endpoint = '/api/inevri-observe'
const ttl = 30000
const limit = 1024
const empty = () => ({ eligible: 0, browserAutomation: 0, expired: 0, dropped: 0 })

// The browser sends only an ephemeral single-page receipt. A positive requires
// the existing headless document evidence AND an explicit WebDriver declaration.
// The two observations are correlated. Neither is proof of AI or of scraping.
function scriptFor(nonce, token) {
  return `<script nonce="${nonce}">(()=>{try{
if(navigator.webdriver!==true||document.prerendering||window.top!==window)return;
addEventListener("load",()=>{try{
fetch("${endpoint}",{method:"POST",mode:"same-origin",credentials:"omit",referrerPolicy:"no-referrer",redirect:"error",cache:"no-store",priority:"low",headers:{"X-Gate-Observation":"${token}"}}).catch(()=>{})
}catch{}},{once:true})
}catch{}})()</script>`
}

// Accept a narrow cache policy. Shared responses must never carry receipt tokens or visit keys.
export function privateReport(headers) {
  const policy = headers.get('cache-control')?.toLowerCase().split(',').map(s => s.trim())
  if (!policy?.includes('private') || !policy.includes('no-store') ||
      !policy.every(s => /^(?:private|no-store|no-cache|max-age=0|must-revalidate|no-transform)$/.test(s))) return false
  return !['cdn-cache-control', 'surrogate-control', 'cloudflare-cdn-cache-control',
    'vercel-cdn-cache-control'].some(name => headers.has(name))
}

export function createFirstPartyMonitor({capacity, groups} = {}) {
  const monitor = createFetchMonitor({capacity, groups})
  const pending = new Map()
  let totals = empty()
  function expire(now) {
    for (const [token, entry] of pending) {
      if (entry.until > now && entry.until <= now + ttl) break
      pending.delete(token)
      totals.expired++
    }
  }

  // Call once for each completed read, before serializing the optional script.
  // Host metadata is kept separate. It cannot suppress a receipt or change scoring.
  function record(req, res, context, nonce) {
    let event = null
    let host = null
    try { host=hostSnapshot(req,context) } catch { /* Missing host evidence stays unknown. */ }
    const skip = () => ({event, host, script: ''})
    try {
      const {group, resource, bucket} = context
      const {method, headers} = req
      event = monitor.record({method, headers}, res, {group, resource, bucket})
      if (group !== 'report' || method !== 'GET' || res.status !== 200 ||
          event?.clientSignal !== 'headless_document' ||
          !['same_origin_headless', 'direct_headless'].includes(event.documentEvidence) ||
          !/^text\/html(?:\s*;|$)/i.test(res.headers.get('content-type') || '') ||
          !privateReport(res.headers) ||
          res.headers.has('content-disposition') ||
          /preview|prefetch|prerender/i.test([headers.get('purpose'),headers.get('sec-purpose')].join(' ')) ||
          typeof nonce !== 'string' || !/^[A-Za-z0-9+/_=-]{16,128}$/.test(nonce)) return skip()
      const origin = new globalThis.URL(req.url).origin
      if (origin === 'null') return skip()
      const now = Date.now()
      expire(now)
      totals.eligible++
      if (pending.size >= limit) { totals.dropped++; return skip() }
      const token = globalThis.crypto.randomUUID()
      pending.set(token, {origin, until:now + ttl})
      return {event, host, script:scriptFor(nonce, token)}
    } catch { return skip() }
  }

  // One use, one origin, one process. An expired or lost receipt is inconclusive.
  // No association with an account, other pages, or an alert bucket is retained.
  function receive(req) {
    try {
      const h = req.headers
      const token = h.get('x-gate-observation')
      if (req.method !== 'POST' || req.body != null || !token || token.length !== 36 ||
          h.get('sec-fetch-site') !== 'same-origin' || h.get('sec-fetch-mode') !== 'same-origin' ||
          h.get('sec-fetch-dest') !== 'empty' || h.has('cookie') || h.has('authorization') ||
          h.has('referer') || h.has('transfer-encoding') || h.has('content-type') ||
          (h.has('content-length') && h.get('content-length') !== '0')) return
      const now = Date.now()
      expire(now)
      const entry = pending.get(token)
      if (!entry || entry.until <= now || entry.until > now + ttl ||
          req.url !== entry.origin + endpoint || h.get('origin') !== entry.origin) return
      pending.delete(token)
      totals.browserAutomation++
    } catch { /* A missing observation never affects the page. */ }
  }
  function handle(req) {
    receive(req)
    return new globalThis.Response(null, {status:204, headers:{'Cache-Control':'no-store'}})
  }
  function snapshot() {
    expire(Date.now())
    return {...monitor.snapshot(), firstParty:{...totals, pending:pending.size}}
  }
  function clear() {
    monitor.clear()
    pending.clear()
    totals = empty()
  }
  return Object.freeze({record, handle, snapshot, clear})
}
