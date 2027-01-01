// SPDX-License-Identifier: MIT
// Additive installation only. Preflight all paths before writing anything.
import { closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { join, parse, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

// The CLI argument selects the application directory exactly once. Only fixed
// package-relative names are ever passed to the target file operations below.
function enterApp(target) {
  const requested = resolve(target)
  if (requested === parse(requested).root || target.split(/[\\/]/).includes('..')) {
    throw Error('Specify a Base44 app directory without parent traversal')
  }
  const canonical = realpathSync(requested)
  if (canonical !== requested) throw Error('Use the real path of the Base44 app')
  process.chdir(canonical)
  if (process.cwd() !== canonical || realpathSync('.') !== canonical) throw Error('App directory changed')
}

// Open first. Validate the handle, then read through that same handle.
// O_NONBLOCK prevents a non-regular file from hanging the installer.
function readRegular(path) {
  let fd
  try {
    fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0))
  } catch (error) {
    if (error.code === 'ENOENT' && !lstatSync(path, { throwIfNoEntry: false })) return null
    throw error
  }
  try {
    const file = fstatSync(fd, { bigint: true })
    const entry = lstatSync(path, { bigint: true })
    if (!file.isFile() || !entry.isFile() || entry.dev !== file.dev || entry.ino !== file.ino ||
        realpathSync(path) !== resolve(path)) throw Error('Expected a stable regular file at ' + path)
    return readFileSync(fd, 'utf8')
  } finally { closeSync(fd) }
}

// Check each parent during both preflight and installation.
function inspect(name, createParents = false) {
  const parts = name.split('/')
  if (parts.some(part => !/^[a-zA-Z0-9_$-][a-zA-Z0-9_$.-]*$/.test(part))) throw Error('Invalid install path')
  const leaf = parts.pop()
  let parent = ''
  for (const part of parts) {
    parent = join(parent, part)
    let stat = lstatSync(parent, { throwIfNoEntry: false })
    if (!stat && createParents) {
      mkdirSync(parent)
      stat = lstatSync(parent)
    }
    if (!stat) return null
    if (!stat.isDirectory() || realpathSync(parent) !== resolve(parent)) {
      throw Error('Expected a real directory at ' + parent)
    }
  }
  return readRegular(join(parent, leaf))
}

function install(args) {
  const [target, option] = args
  if (!target || target.startsWith('-') || args.length > 2 || (option && option !== '--demo')) {
    throw Error('Usage: node scripts/install-base44.mjs /path/to/app [--demo]')
  }
  const source = fileURLToPath(new URL('../', import.meta.url))
  enterApp(target)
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
    const content = readRegular(path)
    if (content === null) throw Error('Missing source file at ' + from)
    const existing = inspect(to)
    if (existing === null) pending.push([to, content])
    else if (existing !== content) throw Error('Refusing to replace ' + to)
  }
  for (const [file, content] of pending) {
    if (inspect(file, true) !== null) throw Error('Refusing to replace ' + file)
    writeFileSync(file, content, { flag: 'wx' })
  }
  console.log('Files added:', pending.length)
  console.log('Connect your report handler as shown in README.md. Open /gate-dashboard as an app admin.')
  if (option) console.log('Private demo starts at /api/gate-demo/harbour')
}

const initialDirectory = process.cwd()
try { install(process.argv.slice(2)) }
catch (err) { console.error(err.message); process.exitCode = 1 }
finally { process.chdir(initialDirectory) }
