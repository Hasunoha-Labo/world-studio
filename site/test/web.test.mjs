// What a visitor's browser receives from a deploy: the build command of wrangler.jsonc runs here, in a copy, and
// the folder wrangler.jsonc gives out is served from that copy by Cloudflare's own asset server, with the
// settings of wrangler.jsonc. The checkout's own site/dist/ is not looked at.
import assert from 'node:assert/strict'
import { execSync } from 'node:child_process'
import { cpSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { after, before, describe, test } from 'node:test'
import { config, configs, startShelf } from './server.mjs'

let copy
let site
let paths
before(async () => {
  copy = mkdtempSync(join(tmpdir(), 'shelf-web-'))
  cpSync(fileURLToPath(new URL('../../world', import.meta.url)), join(copy, 'world'), { recursive: true })
  execSync(config.build.command, { cwd: join(copy, config.build.cwd ?? '.'), stdio: 'pipe' })
  const dist = resolve(copy, config.assets.directory)
  const files = readdirSync(dist, { recursive: true, withFileTypes: true }).filter((f) => f.isFile())
  paths = files.map((f) => join(f.parentPath, f.name).slice(dist.length)).filter((path) => path !== '/_headers')
  site = await startShelf({}, dist)
})
after(async () => {
  await site?.close()
  if (copy) rmSync(copy, { recursive: true })
})

// The directive a browser goes by when the one it looks for is not there (CSP Level 3, "directive fallback").
const FALLBACK = {
  'script-src-elem': ['script-src', 'default-src'],
  'script-src-attr': ['script-src', 'default-src'],
  'worker-src': ['child-src', 'script-src', 'default-src'],
  'frame-src': ['child-src', 'default-src'],
  'style-src-elem': ['style-src', 'default-src'],
  'style-src-attr': ['style-src', 'default-src'],
  'base-uri': [],
  'form-action': [],
  'frame-ancestors': [],
}
const OWN = /^'(none|self)'$/
const ALLOWED = {
  // Code, and whatever could bring code or lead the visitor away: from this site or not at all. That leaves out
  // inline script, eval, hashes, nonces, data: and every other host.
  ...Object.fromEntries(
    ['script-src', 'script-src-elem', 'script-src-attr', 'worker-src', 'object-src', 'frame-src', 'manifest-src']
      .concat(['connect-src', 'font-src', 'media-src', 'base-uri', 'form-action', 'frame-ancestors'])
      .map((directive) => [directive, OWN]),
  ),
  // The build's own style block, by its hash.
  'style-src': /^'(none|self|sha256-[\w+/=]+)'$/,
  'style-src-elem': /^'(none|self|sha256-[\w+/=]+)'$/,
  'style-src-attr': /^'(none|self|sha256-[\w+/=]+)'$/,
  'img-src': /^('none'|'self'|data:|blob:)$/,
}

// What the policy lets a browser do although it should not, as a list of `directive source`.
function tooMuch(header) {
  if (!header) return ['no Content-Security-Policy']
  const policy = new Map()
  for (const part of header.split(';')) {
    const [name, ...sources] = part.trim().toLowerCase().split(/\s+/)
    if (name && !policy.has(name)) policy.set(name, sources) // the first of two counts
  }
  return Object.entries(ALLOWED).flatMap(([directive, allowed]) => {
    const names = [directive, ...(FALLBACK[directive] ?? ['default-src'])]
    const sources = policy.get(names.find((name) => policy.has(name))) ?? ['anything (not set)']
    return sources.filter((source) => !allowed.test(source)).map((source) => `${directive} ${source}`)
  })
}

describe('condition 7: a page of the web build runs only its own scripts', () => {
  test('every Worker this file can deploy builds and gives out the same files', () => {
    for (const { build, assets } of configs) assert.deepEqual([build, assets], [config.build, config.assets])
  })

  test('every file is sent with a policy that lets in no other script', async () => {
    assert.ok(paths.includes('/index.html') && paths.some((path) => path.endsWith('.js')), `${paths}`)
    for (const path of ['/', '/?v=build', ...paths]) {
      const response = await site.fetch(path)
      await response.arrayBuffer()
      assert.equal(response.status, 200, path)
      assert.deepEqual(tooMuch(response.headers.get('Content-Security-Policy')), [], path)
      assert.equal(response.headers.get('X-Content-Type-Options'), 'nosniff', path)
    }
  })
})
