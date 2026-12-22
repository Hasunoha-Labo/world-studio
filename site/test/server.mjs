// The real Worker (wrangler.jsonc, site/worker.mjs, site/migrations/) on local workerd and local D1.
// Only the static files are a stub, and secrets are given here: no build, no .dev.vars, no login.
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createTestHarness, unstable_readConfig } from 'wrangler'

const repository = fileURLToPath(new URL('../../', import.meta.url))
// No build output and no .dev.vars beside it: the tests do not depend on what this checkout holds.
const stub = fileURLToPath(new URL('stub/', import.meta.url))
const configFor = (env) => unstable_readConfig({ config: join(repository, 'wrangler.jsonc'), env })
export const config = configFor()
// The settings of every Worker this file can deploy: the one without a name and each named environment.
export const configs = [config, ...(config.definedEnvironments ?? []).map(configFor)]

// What Cloudflare tells a Worker about the visitor, marked. It goes with every request, so a trace of
// it can be found whatever the test is about.
const MARK = 'sentinel-visitor'
const marked = (names) => Object.fromEntries(names.map((name) => [name, `${MARK}-${name}`]))
const VISITOR = {
  headers: {
    ...marked(['User-Agent', 'Accept-Language', 'Cookie', 'Referer', 'Sec-CH-UA', 'X-Real-IP', 'True-Client-IP']),
    ...marked(['CF-Connecting-IP', 'CF-IPCountry', 'CF-Ray', 'X-Forwarded-For', 'X-Unheard-Of']),
  },
  cf: {
    ...marked(['city', 'region', 'regionCode', 'postalCode', 'country', 'continent', 'latitude', 'longitude']),
    ...marked(['timezone', 'colo', 'asn', 'asOrganization', 'tlsClientRandom', 'unheardOf']),
    botManagement: marked(['ja3Hash', 'ja4']),
  },
}

export async function startShelf(secrets, files = stub) {
  const { name, main, compatibility_date, observability, assets, d1_databases } = config
  const [shelfDatabase] = d1_databases
  const server = createTestHarness({
    root: stub,
    workers: [
      {
        config: {
          name,
          main,
          compatibility_date,
          observability,
          assets: { ...assets, directory: files },
          d1_databases: [{ ...shelfDatabase, migrations_dir: join(repository, shelfDatabase.migrations_dir) }],
          vars: secrets,
        },
      },
    ],
  })
  await server.listen()
  await server.getWorker().applyD1Migrations('DB')
  const database = async () => (await server.getWorker().getEnv()).DB

  // What must never be read back, in an answer, the log or the database.
  const hidden = [MARK, ...Object.values(secrets).filter(Boolean)]

  // Every answer of the API is checked here for conditions 2, 5, 6 and 7, whatever the test is about.
  async function call(method, path, { body, type = 'application/json', headers = {}, ...more } = {}) {
    const response = await server.fetch(path, {
      method,
      headers: { ...VISITOR.headers, ...(body !== undefined && type !== null && { 'Content-Type': type }), ...headers },
      cf: VISITOR.cf,
      body: typeof body === 'object' && !(body instanceof ReadableStream) ? JSON.stringify(body) : body,
      ...more,
    })
    const text = await response.text()
    assert.equal(response.headers.get('Cache-Control'), 'no-store', path)
    assert.equal(response.headers.get('X-Content-Type-Options'), 'nosniff', path)
    assert.deepEqual(
      [...response.headers.keys()].filter((h) => h.startsWith('access-control-')),
      [],
      path,
    )
    // Opened directly, an answer of another type can become a page of this origin, with a visitor's text in it.
    const answered = response.headers.get('Content-Type')
    assert.equal(answered, text ? 'application/json; charset=utf-8' : null, `${method} ${path}: the type of the answer`)
    for (const secret of hidden) assert.ok(!text.includes(secret), `${method} ${path} answers with ${secret}`)
    const json = text && JSON.parse(text)
    if (json.key) hidden.push(json.key)
    return { status: response.status, headers: response.headers, text, json }
  }

  const logs = () => JSON.stringify(server.getLogs())
  // Everything that is stored, as text.
  async function dump() {
    const db = await database()
    const { results } = await db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '\\_cf%' ESCAPE '\\'")
      .all()
    const tables = await Promise.all(results.map(({ name: table }) => db.prepare(`SELECT * FROM "${table}"`).all()))
    return JSON.stringify(tables.map((t) => t.results))
  }

  return {
    call,
    fetch: server.fetch,
    logs,
    database,
    dump,
    // Ends the use of this database: fails when a mark of the visitor or a secret is in it or in the log.
    async assertNoTraces() {
      const stored = await dump()
      // The log arrives apart from the answers, in order. Once this last failure is in it, all of it is.
      await (await database()).prepare('ALTER TABLE works RENAME TO gone').run()
      await call('GET', '/api/works')
      while (!logs().includes('no such table: works')) await new Promise(setImmediate)
      for (const secret of hidden) {
        assert.ok(!stored.includes(secret), `the database holds ${secret}`)
        assert.ok(!logs().includes(secret), `the log holds ${secret}: ${logs()}`)
      }
    },
    async empty() {
      await server.reset()
      await server.getWorker().applyD1Migrations('DB')
    },
    close: () => server.close(),
  }
}
