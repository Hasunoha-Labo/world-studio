// Deployed Worker entry (see wrangler.jsonc). Static Assets serves site/dist/ directly; this script runs
// only for /api/* (run_worker_first) and for paths that match no file. Rules about works and play records
// live in world/shared/work.mjs, SQL in ./shelf.mjs, limits in ./limits.mjs.
import { parsePlay, parseWork, unreachable } from '../world/shared/work.mjs'
import { BODY_BYTES, WORKS_PER_PAGE } from './limits.mjs'
import { addPlay, addWork, findOwner, findWork, hideWork, listPlays, listWorks } from './shelf.mjs'

const HEADERS = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }

const answer = (status, body, extra) =>
  new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { ...HEADERS, ...(body !== undefined && { 'Content-Type': 'application/json; charset=utf-8' }), ...extra },
  })
const refuse = (status, error, more) => answer(status, { error, ...more })
const missing = () => refuse(404, 'missing')

// Refusals from readJson are thrown as finished answers; fetch() returns them.
async function readJson(request) {
  const type = (request.headers.get('Content-Type') ?? '').split(';')[0].trim().toLowerCase()
  if (type !== 'application/json') throw refuse(415, 'type')
  // Counted while reading: Content-Length can be absent.
  const bytes = new Uint8Array(BODY_BYTES)
  let size = 0
  for await (const chunk of request.body ?? []) {
    if (size + chunk.length > BODY_BYTES) throw refuse(413, 'size')
    bytes.set(chunk, size)
    size += chunk.length
  }
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, size)))
  } catch {
    throw refuse(400, 'invalid', { detail: 'json' })
  }
}

const encode = (text) => new TextEncoder().encode(text)
const sha256 = async (text) => new Uint8Array(await crypto.subtle.digest('SHA-256', encode(text))).toHex()
// Compares two hashes, so neither the length nor the first difference of a secret shows in the timing.
const same = (a, b) => crypto.subtle.timingSafeEqual(encode(a), encode(b))

function newId() {
  const letters = 'abcdefghijklmnopqrstuvwxyz0123456789'
  let id = ''
  while (id.length < 8) {
    const [byte] = crypto.getRandomValues(new Uint8Array(1))
    if (byte < 252) id += letters[byte % 36] // 252 = 7 * 36: every letter is equally likely
  }
  return id
}

async function getWorks(url, env) {
  const number = (name, fallback) => {
    const text = url.searchParams.get(name)
    if (text === null) return fallback
    if (!/^[1-9]\d{0,14}$/.test(text)) throw refuse(400, 'invalid', { detail: name })
    return Number(text)
  }
  const before = number('before', Number.MAX_SAFE_INTEGER)
  const { works, next } = await listWorks(env.DB, before, Math.min(number('limit', WORKS_PER_PAGE), WORKS_PER_PAGE))
  for (const work of works) delete work.note
  return answer(200, { works, next })
}

async function getWork(id, env) {
  const work = await findWork(env.DB, id)
  return work ? answer(200, { work }) : missing()
}

async function postWork(request, env) {
  const body = await readJson(request)
  if (!env.POST_CODE) return refuse(403, 'closed')
  const code = typeof body?.code === 'string' ? body.code : ''
  if (!same(await sha256(code), await sha256(env.POST_CODE))) return refuse(403, 'code')
  const { work, error } = parseWork(body.work)
  if (error) return refuse(400, 'invalid', { detail: error })
  const goals = unreachable(work)
  if (goals.length) return refuse(422, 'unreachable', { missing: goals })
  const id = newId()
  const key = crypto.getRandomValues(new Uint8Array(32)).toHex()
  return (await addWork(env.DB, id, await sha256(key), work)) ? answer(201, { id, key }) : refuse(429, 'busy')
}

async function deleteWork(id, request, env) {
  const owner = await findOwner(env.DB, id)
  if (!owner) return missing()
  const bearer = /^Bearer (.+)$/i.exec(request.headers.get('Authorization') ?? '')?.[1] ?? ''
  const given = await sha256(bearer)
  const byAuthor = same(given, owner.keyHash)
  const byAdmin = Boolean(env.ADMIN_KEY) && same(given, await sha256(env.ADMIN_KEY))
  // Without the key, a hidden work looks like one that never existed.
  if (!byAuthor && !byAdmin) return owner.hidden ? missing() : refuse(403, 'key')
  await hideWork(env.DB, id)
  return answer(204)
}

async function getPlays(id, env) {
  const plays = await listPlays(env.DB, id)
  if (plays === null) return missing()
  return new Response(plays, { headers: { ...HEADERS, 'Content-Type': 'application/json; charset=utf-8' } })
}

async function postPlay(id, request, env) {
  const body = await readJson(request)
  const work = await findWork(env.DB, id)
  if (!work) return missing()
  const { play, error } = parsePlay(body?.play, work)
  if (error) return refuse(400, 'invalid', { detail: error })
  return (await addPlay(env.DB, id, play)) ? answer(201, {}) : refuse(429, 'busy')
}

function route(request, env) {
  const url = new URL(request.url)
  // A person who mistyped the address of the page ends up here too.
  if (!url.pathname.startsWith('/api/'))
    return new Response('ページが見つかりません。', {
      status: 404,
      headers: { ...HEADERS, 'Content-Type': 'text/plain; charset=utf-8' },
    })
  const match = /^\/api\/works(?:\/([^/]+)(\/plays)?)?$/.exec(url.pathname)
  if (!match) return missing()
  const [, id, plays] = match
  let methods = { GET: () => getWorks(url, env), POST: () => postWork(request, env) }
  if (plays) methods = { GET: () => getPlays(id, env), POST: () => postPlay(id, request, env) }
  else if (id) methods = { GET: () => getWork(id, env), DELETE: () => deleteWork(id, request, env) }
  if (!Object.hasOwn(methods, request.method))
    return answer(405, { error: 'method' }, { Allow: Object.keys(methods).join(', ') })
  return methods[request.method]()
}

export default {
  async fetch(request, env) {
    try {
      return await route(request, env)
    } catch (thrown) {
      if (thrown instanceof Response) return thrown
      // Only the message: nothing about the request or the visitor.
      // oxlint-disable-next-line no-console -- the only trace of a failure; read it with `wrangler tail`
      console.error('shelf:', thrown?.message)
      return refuse(500, 'server')
    }
  },
}
