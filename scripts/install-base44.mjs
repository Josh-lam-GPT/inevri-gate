// SPDX-License-Identifier: MIT
// Additive installation only. Preflight all paths before writing anything.
import { lstatSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

function install(args) {
  const [target, option] = args
  if (!target || target.startsWith('-') || args.length > 2 || (option && option !== '--demo')) {
    throw Error('Usage: node scripts/install-base44.mjs /path/to/app [--demo]')
  }
  const root = resolve(target)
  const source = fileURLToPath(new URL('../', import.meta.url))
  if (root !== realpathSync(root)) throw Error('Use the real path of the Base44 app')
  function inspect(name) {
    let path = root
    for (const part of name.split('/')) {
      path = join(path, part)
      const stat = lstatSync(path, { throwIfNoEntry: false })
      if (!stat) return null
      if (stat.isSymbolicLink()) throw Error('Refusing a symlink in ' + name)
      if (path !== join(root, name) && !stat.isDirectory()) throw Error('Path conflict at ' + path)
      if (path === join(root, name) && !stat.isFile()) throw Error('Expected a regular file at ' + path)
    }
    return readFileSync(path, 'utf8')
  }
  const deps = JSON.parse(inspect('package.json') || '{}').dependencies || {}
  if (!deps['@tanstack/react-start'] || !deps['@base44/sdk'] ||
      ['src/routes/__root.jsx', 'src/lib/auth-middleware.js', 'src/components/auth/AuthGate.jsx']
        .some(name => inspect(name) === null)) throw Error('Expected a Base44 TanStack Start app with the standard auth helpers')
  const sources = [
    'src/gate.mjs', 'examples/base44.mjs', 'base44/dashboard.jsx', 'base44/dashboard.css',
    'base44/summary.server.mjs', 'base44/server-fns.js',
  ]
  const files = sources.map(name => [name, 'src/lib/inevri-gate/' + name])
  files.push(['base44/gate-dashboard.jsx', 'src/routes/_authed/gate-dashboard.jsx'])
  const auth = inspect('src/routes/_authed.jsx')
  if (auth === null) files.push(['base44/authed.jsx', 'src/routes/_authed.jsx'])
  else if (!auth.includes('requireSignedIn')) throw Error('Review your custom _authed layout before adding the dashboard')
  if (option) files.push(['base44/report.js', 'src/routes/api/gate-demo/$report.js'])
  const pending = []
  for (const [from, to] of files) {
    const path = join(source, from)
    if (!realpathSync(path).startsWith(resolve(source) + sep)) throw Error('Unexpected source file')
    const content = readFileSync(path, 'utf8')
    const existing = inspect(to)
    if (existing === null) pending.push([join(root, to), content])
    else if (existing !== content) throw Error('Refusing to replace ' + to)
  }
  for (const [file, content] of pending) {
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, content, { flag: 'wx' })
  }
  console.log('Files added:', pending.length)
  console.log('Connect your report handler as shown in README.md. Open /gate-dashboard as an app admin.')
  if (option) console.log('Private demo starts at /api/gate-demo/harbour')
}

try { install(process.argv.slice(2)) }
catch (err) { console.error(err.message); process.exitCode = 1 }
