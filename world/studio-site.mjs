// The site as a visitor gets it, on this machine: site/dist/ with its _headers, the real Worker
// (site/worker.mjs) and local D1. `python3 world/build.py --web` must have run (`just test-studio` does).
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createTestHarness } from 'wrangler'
import { config } from '../site/test/server.mjs'

const repository = fileURLToPath(new URL('../', import.meta.url))

export async function startSite(secrets) {
  const { name, main, compatibility_date, observability, assets, d1_databases } = config
  const [shelfDatabase] = d1_databases
  const directory = join(repository, assets.directory)
  const server = createTestHarness({
    root: directory,
    workers: [
      {
        config: {
          name,
          main,
          compatibility_date,
          observability,
          assets: { ...assets, directory },
          d1_databases: [{ ...shelfDatabase, migrations_dir: join(repository, shelfDatabase.migrations_dir) }],
          vars: secrets,
        },
      },
    ],
  })
  const { url } = await server.listen()
  await server.getWorker().applyD1Migrations('DB')
  // The API as another visitor's browser would call it.
  async function call(method, path, body, headers = {}) {
    const answer = await fetch(new URL(path, url), {
      method,
      headers: { ...(body !== undefined && { 'Content-Type': 'application/json' }), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    const text = await answer.text()
    return { status: answer.status, json: text ? JSON.parse(text) : null }
  }
  return {
    url: url.href,
    call,
    // Statements against the shelf's database, for states a test cannot reach by visiting: a full day.
    async run(sql, ...values) {
      const { DB } = await server.getWorker().getEnv()
      return DB.prepare(sql)
        .bind(...values)
        .run()
    },
    // The address stays the same, so the rows go and the server stays.
    async empty() {
      const { DB } = await server.getWorker().getEnv()
      await DB.batch(['plays', 'works', 'usage'].map((table) => DB.prepare('DELETE FROM ' + table)))
    },
    close: () => server.close(),
  }
}
