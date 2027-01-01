// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, realpathSync,
  renameSync, rmSync, symlinkSync, writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, parse, resolve } from 'node:path'
import { test } from 'node:test'

const release = resolve(import.meta.dirname, '..')
const installer = join(release, 'scripts/install-base44.mjs')
const authRoute = 'src/routes/_authed.jsx'
const dashboard = 'src/routes/_authed/gate-dashboard.jsx'
const demo = 'src/routes/api/gate-demo/$report.js'
const core = 'src/lib/inevri-gate/src/gate.mjs'
const helper = 'src/lib/inevri-gate/examples/base44.mjs'
const contents = path => readFileSync(path, 'utf8')
const write = (path, text) => {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text)
}

// Include empty directories and links. Never follow a link into another tree.
function snapshot(root, prefix = '', state = new Map()) {
  for (const entry of readdirSync(join(root, prefix), { withFileTypes: true })) {
    const key = prefix + entry.name
    const path = join(root, key)
    if (entry.isSymbolicLink()) state.set(key, 'link:' + readlinkSync(path))
    else if (entry.isDirectory()) {
      state.set(key, 'directory')
      snapshot(root, key + '/', state)
    } else state.set(key, 'file:' + contents(path))
  }
  return state
}

function unchanged(before, after, allowAdditions = false) {
  if (!allowAdditions) assert.deepEqual([...after.keys()].sort(), [...before.keys()].sort())
  for (const [key, value] of before) assert.ok(after.get(key) === value, 'Changed ' + key)
}

function fixture(t) {
  const scratch = existsSync(tmpdir()) ? tmpdir() : process.cwd()
  const directory = mkdtempSync(join(realpathSync(scratch), 'gate-install-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const app = join(directory, 'fresh app')
  const put = (name, text) => write(join(app, name), text)
  put('package.json', JSON.stringify({
    name: 'local-fixture', private: true, type: 'module',
    dependencies: { '@tanstack/react-start': '^1.0.0', '@base44/sdk': '^0.8.0' },
  }))
  put('src/routes/__root.jsx', 'export const Route = {}\n')
  put('src/lib/auth-middleware.js', 'export const requireUser = () => {}\n')
  put('src/components/auth/AuthGate.jsx', 'export const requireSignedIn = () => {}\nexport const AuthGateError = () => null\n')
  put('src/lib/AuthContext.jsx', 'export const useAuth = () => ({ user: null })\n')
  put('src/routes/index.jsx', 'export default function Home() { return "Existing site" }\n')
  put('src/lib/unrelated.js', 'export const example = "untouched"\n')

  function run(target, ...args) {
    assert.ok(existsSync(installer), 'Missing installer in release')
    const result = spawnSync(process.execPath, [installer, target, ...args], {
      cwd: directory, encoding: 'utf8', timeout: 15000,
    })
    assert.ifError(result.error)
    assert.equal(result.signal, null)
    return result
  }
  function install(...args) {
    const result = run(app, ...args)
    assert.equal(result.status, 0, result.stderr || result.stdout)
  }
  function refuse(target, ...args) {
    const before = snapshot(directory)
    const result = run(target, ...args)
    assert.notEqual(result.status, 0, 'Expected refusal for ' + [target, ...args].join(' '))
    unchanged(before, snapshot(directory))
  }
  return { directory, app, put, install, refuse, run }
}

test('default install copies the release into a fresh app, preserves existing files and is repeatable', t => {
  const { app, install } = fixture(t)
  const initial = snapshot(app)
  install()
  const first = snapshot(app)
  unchanged(initial, first, true)
  assert.equal(contents(join(app, core)), contents(join(release, 'src/gate.mjs')))
  assert.equal(contents(join(app, helper)), contents(join(release, 'examples/base44.mjs')))
  assert.match(contents(join(app, authRoute)), /\brequireSignedIn\b/)
  assert.equal(contents(join(app, dashboard)), contents(join(release, 'base44/gate-dashboard.jsx')))
  for (const name of ['dashboard.jsx', 'dashboard.css', 'server-fns.js', 'summary.server.mjs']) {
    assert.equal(contents(join(app, 'src/lib/inevri-gate/base44', name)), contents(join(release, 'base44', name)))
  }
  assert.equal(existsSync(join(app, demo)), false)
  install()
  unchanged(first, snapshot(app))
})

test('a signed-in layout is preserved when adding the optional demo to an existing installation', t => {
  const { app, put, install } = fixture(t)
  put(authRoute, [
    "import { createFileRoute } from '@tanstack/react-router'",
    "import { requireSignedIn } from '@/components/auth/AuthGate'",
    "export const Route = createFileRoute('/_authed')({",
    '  beforeLoad: requireSignedIn,',
    '  component: () => <main>Existing private layout</main>,',
    '})',
  ].join('\n'))
  const initial = snapshot(app)
  install()
  const first = snapshot(app)
  unchanged(initial, first, true)
  install('--demo')
  const second = snapshot(app)
  unchanged(first, second, true)
  assert.equal(contents(join(app, demo)), contents(join(release, 'base44/report.js')))
  install('--demo')
  unchanged(second, snapshot(app))
})

test('a pre-existing incompatible route stops the entire installation', t => {
  const { app, put, refuse } = fixture(t)
  put(authRoute, 'export const Route = { public: true }\n')
  refuse(app, '--demo')
})

test('conflicting helper, dashboard and demo files never cause overwrites or partial writes', t => {
  for (const path of [core, helper, dashboard, demo]) {
    const { app, put, refuse } = fixture(t)
    put(path, '/* Existing application code */\n')
    refuse(app, '--demo')
  }
})

test('the installer rejects linked directories and leaves both trees unchanged', t => {
  const { app, directory, refuse } = fixture(t)
  const kind = process.platform === 'win32' ? 'junction' : 'dir'
  const alias = join(directory, 'alias')
  symlinkSync(app, alias, kind)
  refuse(alias, '--demo')
  const other = join(directory, 'other')
  write(join(other, 'preserved.js'), 'export const original = true\n')
  symlinkSync(other, join(app, 'src/lib/inevri-gate'), kind)
  refuse(app, '--demo')
})

test('the installer rejects linked files even when the contents match the release', {
  skip: process.platform === 'win32' && 'File symlinks can require elevated Windows privileges',
}, t => {
  const { app, directory, refuse } = fixture(t)
  const other = join(directory, 'other.mjs')
  write(other, contents(join(release, 'src/gate.mjs')))
  mkdirSync(dirname(join(app, core)), { recursive: true })
  symlinkSync(other, join(app, core), 'file')
  refuse(app, '--demo')
})

test('an unrecognised option or unsupported project leaves the app unchanged', t => {
  const { app, put, refuse } = fixture(t)
  refuse(app, '--unknown')
  put('package.json', JSON.stringify({ name: 'different-app', dependencies: {} }))
  refuse(app)
})

test('explicit app selection confines files to the selected project, even with spaces', t => {
  const { directory, app, run } = fixture(t)
  const before = readdirSync(directory)
  const result = run('./fresh app', '--demo')
  assert.equal(result.status, 0, result.stderr)
  assert.equal(contents(join(app, demo)), contents(join(release, 'base44/report.js')))
  assert.deepEqual(readdirSync(directory), before)
  const first = snapshot(directory)
  assert.equal(run(app, '--demo').status, 0)
  unchanged(first, snapshot(directory))
})

test('rejects filesystem roots, parent traversal and non-directory targets before writing', t => {
  const { app, refuse } = fixture(t)
  refuse(parse(app).root)
  refuse('fresh app/../fresh app', '--demo')
  refuse(app + '/src/..')
  refuse(join(app, 'package.json'))
})

test('rejects references through an ancestor alias or a linked prerequisite directory', t => {
  const { directory, app, refuse } = fixture(t)
  const kind = process.platform === 'win32' ? 'junction' : 'dir'
  const alias = join(directory, 'alias')
  symlinkSync(directory, alias, kind)
  refuse(join(alias, 'fresh app'), '--demo')
  const auth = join(app, 'src/components/auth')
  const moved = join(directory, 'auth')
  renameSync(auth, moved)
  symlinkSync(moved, auth, kind)
  refuse(app, '--demo')
})
