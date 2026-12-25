import assert from 'node:assert/strict'
import { after, afterEach, before, beforeEach, describe, test } from 'node:test'
import { parsePlay, parseWork, unreachable } from '../../world/shared/work.mjs'
import { BODY_BYTES, PLAYS_KEPT, PLAYS_LISTED, PLAYS_PER_DAY, WORKS_PER_DAY, WORKS_PER_PAGE } from '../limits.mjs'
import { anyText, broken, plain, play, random, work } from './samples.mjs'
import { configs, startShelf } from './server.mjs'

const CODE = '合言葉 for tests'
const ADMIN = 'admin key for tests'
const SEED = Number(process.env.SEED ?? Math.floor(Math.random() * 1e9))

let shelf
before(async () => {
  shelf = await startShelf({ POST_CODE: CODE, ADMIN_KEY: ADMIN })
})
beforeEach(() => shelf.empty())
// Conditions 2 and 6, whatever the test was about. The time limit is for a log that never arrives.
afterEach(() => shelf.assertNoTraces(), { timeout: 10000 })
after(() => shelf.close())

const post = (sample, more) => shelf.call('POST', '/api/works', { body: { work: sample, code: CODE }, ...more })
const record = (id, sample, more) => shelf.call('POST', `/api/works/${id}/plays`, { body: { play: sample }, ...more })
const get = async (path) => (await shelf.call('GET', path)).json
const remove = (id, key) => shelf.call('DELETE', `/api/works/${id}`, { headers: { Authorization: `Bearer ${key}` } })
const walk = { v: 1, cleared: false, touch: true, ms: 9, goals: [], path: [[0, 0, 0]], misses: [] }
const add = async (more) => {
  const { status, json } = await post(plain(more))
  assert.equal(status, 201)
  return json
}
// What JSON does to a value on its way to the Worker.
const wire = (value) => JSON.parse(JSON.stringify(value))
const refusal = (answer) => [answer.status, answer.json]

// Runs `task` over `items`, a few at a time.
async function inBatches(items, size, task) {
  const answers = []
  for (let i = 0; i < items.length; i += size)
    // oxlint-disable-next-line no-await-in-loop -- one batch after the other is the point
    answers.push(...(await Promise.all(items.slice(i, i + size).map(task))))
  return answers
}

// Sends `send(i)` until the day's limit is passed. The last group goes out at once, starts below the
// limit and ends above it, whatever the number is: only then does a count that is not atomic show.
async function passLimit(limit, send) {
  const room = Math.min(30, limit)
  const numbers = Array.from({ length: limit + room + 10 }, (_, i) => i)
  const early = await inBatches(numbers.slice(0, limit - room), 100, send)
  assert.ok(early.every((a) => a.status === 201))
  const last = await Promise.all(numbers.slice(limit - room).map(send))
  for (const a of last) if (a.status !== 201) assert.deepEqual(refusal(a), [429, { error: 'busy' }])
  const accepted = [...early, ...last].filter((a) => a.status === 201)
  assert.equal(accepted.length, limit, 'accepted in one day')
  return accepted
}

describe('condition 1: only what work.mjs accepts, as work.mjs returns it', () => {
  test('works: the answer is the one parseWork and unreachable give', async () => {
    const r = random(SEED)
    const inputs = Array.from({ length: WORKS_PER_DAY - 50 }, (_, i) => {
      const sample = work(r, { junk: `sentinel-${i}` })
      // Every fifth without a door, so that some goals are certainly out of reach.
      if (i % 5 === 1) sample.rows = sample.rows.map((row) => row.replaceAll('d', '#'))
      return i % 3 ? sample : broken(r, sample)
    })
    const accepted = new Map()
    const seen = { 201: 0, 400: 0, 422: 0 }
    await inBatches(inputs, 25, async (input) => {
      const answer = await post(input)
      const hint = `SEED=${SEED} ${JSON.stringify(input)} -> ${answer.status} ${answer.text}`
      const { work: parsed, error } = parseWork(wire(input))
      const missing = parsed ? unreachable(parsed) : []
      if (error) assert.deepEqual(refusal(answer), [400, { error: 'invalid', detail: error }], hint)
      else if (missing.length) assert.deepEqual(refusal(answer), [422, { error: 'unreachable', missing }], hint)
      else {
        assert.equal(answer.status, 201, hint)
        accepted.set(answer.json.id, parsed)
      }
      seen[answer.status]++
    })
    assert.ok(Math.min(...Object.values(seen)) > 0, `SEED=${SEED} every kind of answer: ${JSON.stringify(seen)}`)

    const { works } = await get('/api/works')
    assert.equal(works.length, Math.min(accepted.size, WORKS_PER_PAGE))
    await inBatches([...accepted], 25, async ([id, parsed]) => {
      const { work: stored } = await get(`/api/works/${id}`)
      const { created } = stored
      assert.ok(Number.isInteger(created) && Math.abs(Date.now() - created) < 60000)
      // Exactly these fields: a parent that does not exist has become null.
      assert.deepEqual(stored, { ...parsed, id, created, parent: null, parentTitle: null, plays: 0, clears: 0 })
      // The page can read what it gets back.
      assert.deepEqual(parseWork(stored), { work: { ...parsed, parent: null } })
      const listed = works.find((w) => w.id === id)
      // Whole, with everything the visitor wrote: whoever looks through the shelf reads it there.
      if (listed) assert.deepEqual(listed, stored)
    })
    assert.doesNotMatch(await shelf.dump(), /sentinel/)
  })

  test('play records: the answer is the one parsePlay gives', async () => {
    const r = random(SEED)
    const { id } = await add()
    const { work: target } = await get(`/api/works/${id}`)
    const accepted = []
    let refused = 0
    for (let i = 0; i < PLAYS_LISTED + 20; i++) {
      const sample = { ...play(r, target), junk: `sentinel-${i}` }
      const input = i % 3 ? sample : broken(r, sample)
      // oxlint-disable-next-line no-await-in-loop -- the order of arrival is checked below
      const answer = await record(id, input)
      const { play: parsed, error } = parsePlay(wire(input), target)
      const hint = `SEED=${SEED} ${JSON.stringify(input)} -> ${answer.status} ${answer.text}`
      if (error) assert.deepEqual(refusal(answer), [400, { error: 'invalid', detail: error }], hint)
      else assert.deepEqual(refusal(answer), [201, {}], hint)
      if (error) refused++
      else accepted.unshift(parsed)
    }
    assert.ok(refused > 0 && accepted.length > 0, `SEED=${SEED}`)

    const { plays } = await get(`/api/works/${id}/plays`)
    assert.deepEqual(
      plays.map(({ id: _id, created: _created, ...rest }) => rest),
      accepted.slice(0, PLAYS_LISTED),
    )
    assert.equal(new Set(plays.map((p) => p.id)).size, plays.length)
    assert.ok(plays.every((p) => Math.abs(Date.now() - p.created) < 60000))
    const { work: counted } = await get(`/api/works/${id}`)
    assert.equal(counted.plays, accepted.length)
    assert.equal(counted.clears, accepted.filter((p) => p.cleared).length)
    assert.doesNotMatch(await shelf.dump(), /sentinel/)
  })

  test('a title reads the same wherever the shelf shows it', async () => {
    const r = random(SEED)
    const titles = Array.from({ length: WORKS_PER_DAY / 2 }, (_, i) => anyText(r, 6) + (i % 5 ? '' : '塔\ud800'))
    const accepted = await inBatches(titles, 25, async (title) => {
      const parent = await post(plain({ title }))
      const { work: parsed } = parseWork(plain({ title }))
      assert.equal(parent.status, parsed ? 201 : 400, `SEED=${SEED} ${JSON.stringify(title)}`)
      if (!parsed) return false
      const child = await add({ parent: parent.json.id })
      const shown = (await get(`/api/works/${parent.json.id}`)).work.title
      const { parentTitle } = (await get(`/api/works/${child.id}`)).work
      assert.deepEqual([shown, parentTitle], [parsed.title, parsed.title], `SEED=${SEED} ${JSON.stringify(title)}`)
      return true
    })
    assert.ok(accepted.includes(true) && accepted.includes(false), `SEED=${SEED}`)
  })

  test('bodies that are not the expected object are refused', async () => {
    const { id } = await add()
    const untouched = await shelf.dump()
    for (const body of ['', '{', 'null', '[]', '"x"', '1', '{}', '\ufffd{', '['.repeat(20000)]) {
      // oxlint-disable-next-line no-await-in-loop -- few and quick
      const answers = [
        await shelf.call('POST', '/api/works', { body }),
        await shelf.call('POST', `/api/works/${id}/plays`, { body }),
      ]
      assert.ok(
        answers.every((a) => a.status === 400 || a.json.error === 'code'),
        `${body.slice(0, 20)}: ${answers.map((a) => a.text)}`,
      )
    }
    assert.equal(await shelf.dump(), untouched)
  })
})

describe('condition 2: nothing about the visitor is kept', () => {
  // Every request of every test carries a marked address, user agent, cookie and location (server.mjs), and
  // afterEach looks for the marks. This one takes every way through the Worker.
  test('address, user agent, cookies and location reach neither the database nor the log', async () => {
    const { id, key } = await add()
    const answers = [
      await record(id, walk),
      await record(id, { v: 0 }),
      await shelf.call('GET', '/api/works'),
      await shelf.call('GET', '/api/works?limit=x'),
      await shelf.call('GET', `/api/works/${id}`),
      await shelf.call('GET', `/api/works/${id}/plays`),
      await shelf.call('GET', '/api/nope'),
      await shelf.call('PUT', '/api/works', { body: {} }),
      await shelf.call('POST', '/api/works', { type: 'text/plain', body: '' }),
      await shelf.call('POST', '/api/works', { body: {} }),
      await shelf.call('DELETE', `/api/works/${id}`),
      await remove(id, key),
    ]
    assert.deepEqual(
      answers.map((a) => a.status),
      [201, 400, 200, 400, 200, 200, 404, 405, 415, 403, 403, 204],
    )
  })

  test('a failure is logged without anything the visitor sent', async () => {
    const db = await shelf.database()
    await db.prepare('DROP TABLE usage').run()
    const answer = await post(plain({ title: 'sentinel-title' }))
    assert.deepEqual(refusal(answer), [500, { error: 'server' }])
    assert.match(shelf.logs(), /shelf:/)
    assert.doesNotMatch(shelf.logs(), /sentinel/)
  })

  // Invocation logs and traces hold the address. `observability` is compared as a whole: `logs`, `traces` and
  // `issues` each have a switch of their own that works although `enabled` beside them is false.
  test('no log or trace of a request is kept or passed on by the deployed Worker', () => {
    for (const { observability, logpush, tail_consumers, streaming_tail_consumers } of configs) {
      assert.deepEqual(observability, { enabled: false })
      assert.ok(!logpush, 'logpush')
      assert.deepEqual(tail_consumers ?? [], [])
      assert.deepEqual(streaming_tail_consumers ?? [], [])
    }
  })

  test('the key of a work is not stored', async () => {
    const { key } = await add()
    assert.ok(!(await shelf.dump()).includes(key))
  })
})

describe('condition 3: what is refused before it is parsed', () => {
  // Spaces after the JSON change its size and nothing else.
  const sized = (value, bytes) => {
    const body = JSON.stringify(value)
    return body + ' '.repeat(bytes - Buffer.byteLength(body))
  }
  const stream = (body) => ({ body: new Blob([body]).stream(), duplex: 'half' }) // no Content-Length

  test('a body over the limit', async () => {
    const { id } = await add()
    const targets = [
      ['/api/works', { work: plain(), code: CODE }],
      [`/api/works/${id}/plays`, { play: walk }],
    ]
    for (const [path, value] of targets)
      for (const send of [(body) => ({ body }), stream]) {
        const at = (bytes) => shelf.call('POST', path, send(sized(value, bytes)))
        // oxlint-disable-next-line no-await-in-loop -- few and quick
        assert.equal((await at(BODY_BYTES)).status, 201)
        // oxlint-disable-next-line no-await-in-loop -- few and quick
        assert.deepEqual(refusal(await at(BODY_BYTES + 1)), [413, { error: 'size' }])
        // Not JSON at all, and still refused for its size: it was not parsed.
        // oxlint-disable-next-line no-await-in-loop -- few and quick
        assert.equal((await shelf.call('POST', path, send('{'.repeat(BODY_BYTES * 8)))).status, 413)
      }
  })

  // Code that reads a body to its end before looking at its size never answers these. The time limit is what
  // fails then; it is no wait. (Only for bodies the Worker reads: when it answers without touching one, no
  // answer was seen here before the body ended. rules/no-unbounded-body.yml covers those.)
  test('a body over the limit that never ends', { timeout: 10000 }, async (t) => {
    const { id } = await add()
    for (const path of ['/api/works', `/api/works/${id}/plays`]) {
      const body = new ReadableStream({ start: (c) => c.enqueue(new Uint8Array(BODY_BYTES + 1).fill(0x20)) })
      const answer = await shelf.call('POST', path, { body, duplex: 'half', signal: t.signal })
      assert.deepEqual(refusal(answer), [413, { error: 'size' }], path)
    }
  })

  test('a body that is not application/json', async () => {
    const { id } = await add()
    const targets = [
      ['/api/works', { work: plain(), code: CODE }],
      [`/api/works/${id}/plays`, { play: walk }],
    ]
    for (const [path, value] of targets) {
      const send = (type, body) => shelf.call('POST', path, { type, body })
      // oxlint-disable-next-line no-await-in-loop -- few and quick
      for (const type of [
        'text/plain',
        'application/x-www-form-urlencoded',
        'application/jsonp',
        'text/plain; application/json',
        '',
      ])
        for (const body of [JSON.stringify(value), '{'])
          // oxlint-disable-next-line no-await-in-loop -- few and quick
          assert.deepEqual(refusal(await send(type, body)), [415, { error: 'type' }], type)
      for (const type of ['application/json; charset=utf-8', 'Application/JSON'])
        // oxlint-disable-next-line no-await-in-loop -- few and quick
        assert.equal((await send(type, JSON.stringify(value))).status, 201, type)
    }
  })

  test('a pass phrase that is nearly right', async () => {
    const wrong = [
      CODE.slice(0, -1),
      CODE + ' ',
      CODE.toUpperCase(),
      '',
      'undefined',
      null,
      1,
      [CODE],
      { code: CODE },
      undefined,
    ]
    const answers = await Promise.all(
      wrong.map((code) => shelf.call('POST', '/api/works', { body: { work: plain(), code } })),
    )
    for (const answer of answers) assert.deepEqual(refusal(answer), [403, { error: 'code' }])
    assert.deepEqual(await get('/api/works'), { works: [], next: null })
  })
})

describe('condition 4: an unattended shelf stays bounded', () => {
  // Midnight UTC, seen from the database: what was counted today was counted yesterday.
  const nextDay = async () => (await shelf.database()).prepare("UPDATE usage SET day = date(day, '-1 day')").run()

  test('new works per day', async () => {
    const accepted = await passLimit(WORKS_PER_DAY, () => post(plain()))
    // Taking a work down does not make room for another one.
    assert.equal((await remove(accepted[0].json.id, accepted[0].json.key)).status, 204)
    assert.equal((await post(plain())).status, 429)
    // Visits are counted apart.
    assert.equal((await record(accepted[1].json.id, walk)).status, 201)
    await nextDay()
    assert.equal((await post(plain())).status, 201)
  })

  test('new play records per day, over all works and including the trimmed ones', async () => {
    const works = await Promise.all([add(), add(), add()])
    await passLimit(PLAYS_PER_DAY, (i) => record(works[i % works.length].id, walk))
    const { works: listed } = await get('/api/works')
    assert.equal(
      listed.reduce((sum, w) => sum + w.plays, 0),
      PLAYS_PER_DAY,
    )
    const { results } = await (
      await shelf.database()
    )
      .prepare('SELECT work, COUNT(*) AS kept FROM plays GROUP BY work')
      .all()
    assert.deepEqual(
      Object.fromEntries(results.map((row) => [row.work, row.kept])),
      Object.fromEntries(listed.map((w) => [w.id, Math.min(w.plays, PLAYS_KEPT)])),
    )
    assert.equal((await post(plain())).status, 201)
    await nextDay()
    assert.equal((await record(works[0].id, walk)).status, 201)
  })

  // A count that is not atomic lets some through only when the requests happen to overlap, so the limit is
  // crossed several times, each time by one group that starts below it.
  test('the limits hold however often a crowd arrives just before them', async () => {
    const { id } = await add()
    const db = await shelf.database()
    const kinds = [
      ['works', WORKS_PER_DAY, () => post(plain())],
      ['plays', PLAYS_PER_DAY, () => record(id, walk)],
    ]
    for (const [kind, limit, send] of kinds) {
      const room = Math.min(30, limit)
      const left = db
        .prepare("INSERT OR REPLACE INTO usage (day, kind, used) VALUES (date('now'), ?1, ?2)")
        .bind(kind, limit - room)
      for (let round = 1; round <= 8; round++) {
        await left.run()
        const answers = await Promise.all(Array.from({ length: 2 * room + 10 }, send))
        const accepted = answers.filter((a) => a.status === 201)
        assert.equal(accepted.length, room, `${kind}, round ${round}: accepted with room for ${room}`)
      }
    }
  })

  test('play records kept for each work: its own newest ones, however the visits mix', async () => {
    const r = random(SEED)
    // Two works over the limit, one under it, and one visited only before all the others.
    const counts = [PLAYS_KEPT + 7, PLAYS_KEPT + 3, 5, 1]
    const works = await Promise.all(counts.map(() => add()))
    const mixed = counts
      .slice(0, -1)
      .flatMap((n, w) => Array.from({ length: n }, () => [r.below(1e9), w]))
      .toSorted(([a], [b]) => a - b)
    const order = [counts.length - 1, ...mixed.map(([, w]) => w)]
    const sent = counts.map(() => [])
    for (const [ms, w] of order.entries()) {
      assert.equal((await record(works[w].id, { ...walk, ms })).status, 201)
      sent[w].unshift(ms)
    }
    const db = await shelf.database()
    for (const [w, { id }] of works.entries()) {
      const hint = `SEED=${SEED} the work with ${counts[w]} records`
      const { plays } = await get(`/api/works/${id}/plays`)
      assert.deepEqual(
        plays.map((p) => p.ms),
        sent[w].slice(0, Math.min(PLAYS_KEPT, PLAYS_LISTED)),
        hint,
      )
      // A client sees only the first of them, so the rest is counted in the database.
      const { results } = await db.prepare('SELECT body FROM plays WHERE work = ?1 ORDER BY id DESC').bind(id).all()
      assert.deepEqual(
        results.map((row) => JSON.parse(row.body).ms),
        sent[w].slice(0, PLAYS_KEPT),
        hint,
      )
      assert.equal((await get(`/api/works/${id}`)).work.plays, counts[w])
    }
  })
})

describe('condition 6: secrets', () => {
  // Random to look at. That the bytes come from a good source is checked by rules/new-keys-are-random.yml, and
  // that secrets are compared without a hint in the timing by rules/secrets-are-hashed.yml.
  test('the key of every work is new, and no part of it is fixed', async () => {
    const answers = await inBatches(Array.from({ length: 40 }), 20, () => add())
    const keys = answers.map((a) => a.key)
    for (const key of keys) assert.match(key, /^[0-9a-f]{64}$/)
    assert.equal(new Set(keys).size, keys.length)
    // Of 16 digits, 40 random keys show about 15 at each place; fewer than 5 is a chance of 1 in 10^20.
    for (let i = 0; i < 64; i++)
      assert.ok(new Set(keys.map((key) => key[i])).size >= 5, `digit ${i} hardly changes: ${keys.slice(0, 3)}`)
  })
})

describe('the shelf', () => {
  test('pages hold every visible work once, newest first', async () => {
    const r = random(SEED)
    // Posted together, so that several fall into the same millisecond.
    const ids = (await Promise.all(Array.from({ length: 65 }, () => add()))).map((a) => a.id)
    const hidden = ids.filter(() => r.chance(0.1))
    await Promise.all(hidden.map((id) => remove(id, ADMIN)))
    const visible = ids.filter((id) => !hidden.includes(id)).toSorted()
    for (const limit of [undefined, 1 + r.below(WORKS_PER_PAGE), visible.length, 1000]) {
      const seen = []
      let next = null
      do {
        const query = new URLSearchParams({ ...(limit && { limit }), ...(next && { before: next }) })
        // oxlint-disable-next-line no-await-in-loop -- each page names the next one
        const page = await get(`/api/works?${query}`)
        assert.ok(page.works.length > 0 && page.works.length <= Math.min(limit ?? WORKS_PER_PAGE, WORKS_PER_PAGE))
        seen.push(...page.works)
        next = page.next
      } while (next !== null)
      assert.deepEqual(seen.map((w) => w.id).toSorted(), visible, `SEED=${SEED} limit=${limit}`)
      assert.ok(seen.every((w, i) => i === 0 || w.created < seen[i - 1].created))
    }
  })

  test('a page number that is not a positive integer is refused', async () => {
    const queries = [
      'before=x',
      'before=',
      'before=-1',
      'before=1.5',
      'before=1e3',
      'limit=0',
      'limit=NaN',
      "limit=1'--",
    ]
    const answers = await Promise.all(queries.map((q) => shelf.call('GET', `/api/works?${q}`)))
    answers.forEach((a, i) =>
      assert.deepEqual(refusal(a), [400, { error: 'invalid', detail: queries[i].split('=')[0] }], queries[i]),
    )
  })

  test('a remix names its parent while the parent is visible', async () => {
    const parent = await add({ title: '元の宿' })
    const child = await add({ parent: parent.id })
    const shown = async () => {
      const { work: one } = await get(`/api/works/${child.id}`)
      const listed = (await get('/api/works')).works.find((w) => w.id === child.id)
      assert.deepEqual([listed.parent, listed.parentTitle], [one.parent, one.parentTitle])
      return [one.parent, one.parentTitle]
    }
    assert.deepEqual(await shown(), [parent.id, '元の宿'])
    await remove(parent.id, parent.key)
    assert.deepEqual(await shown(), [null, null])
    const late = await add({ parent: parent.id })
    assert.equal((await get(`/api/works/${late.id}`)).work.parent, null)
  })

  test('a work is hidden by its own key or the admin key, and by nothing else', async () => {
    const [mine, other] = await Promise.all([add(), add()])
    assert.match(mine.id, /^[a-z0-9]{8}$/)
    assert.notEqual(mine.key, other.key)
    const wrong = [other.key, mine.key.slice(1), mine.key.toUpperCase(), '', 'undefined', ADMIN.slice(1), mine.id]
    const answers = await Promise.all([
      ...wrong.map((k) => remove(mine.id, k)),
      shelf.call('DELETE', `/api/works/${mine.id}`),
    ])
    for (const a of answers) assert.deepEqual(refusal(a), [403, { error: 'key' }])
    assert.equal((await get('/api/works')).works.length, 2)

    assert.equal((await remove(mine.id, mine.key)).status, 204)
    assert.equal((await remove(other.id, ADMIN)).status, 204)
    assert.deepEqual(await get('/api/works'), { works: [], next: null })
    const gone = await Promise.all([
      shelf.call('GET', `/api/works/${mine.id}`),
      shelf.call('GET', `/api/works/${mine.id}/plays`),
      record(mine.id, walk),
      remove(mine.id, other.key),
      remove('zzzzzzzz', ADMIN),
    ])
    for (const a of gone) assert.deepEqual(refusal(a), [404, { error: 'missing' }])
    // The answer to the first request may have been lost: asking again is fine. The row stays, and is not
    // written again: a trigger of the database would refuse it.
    const db = await shelf.database()
    await db.prepare("CREATE TRIGGER once BEFORE UPDATE ON works BEGIN SELECT RAISE(ABORT, 'written again'); END").run()
    assert.equal((await remove(mine.id, mine.key)).status, 204)
    assert.equal((await remove(other.id, ADMIN)).status, 204)
    assert.ok((await shelf.dump()).includes(mine.id))
  })

  test('without a pass phrase the shelf takes no works, and without an admin key nobody is the admin', async () => {
    const [closed, blank, unowned] = await Promise.all([
      startShelf({}),
      startShelf({ POST_CODE: '', ADMIN_KEY: '' }),
      startShelf({ POST_CODE: CODE }),
    ])
    try {
      const codes = ['', 'undefined', CODE, undefined]
      const answers = await Promise.all(
        [closed, blank].flatMap((s) =>
          codes.map((code) => s.call('POST', '/api/works', { body: { work: plain(), code } })),
        ),
      )
      for (const a of answers) assert.deepEqual(refusal(a), [403, { error: 'closed' }])
      const { json } = await unowned.call('POST', '/api/works', { body: { work: plain(), code: CODE } })
      const keys = ['', 'undefined', 'null', ADMIN]
      const tries = await Promise.all(
        keys.map((k) => unowned.call('DELETE', `/api/works/${json.id}`, { headers: { Authorization: `Bearer ${k}` } })),
      )
      for (const a of tries) assert.equal(a.status, 403)
    } finally {
      await Promise.all([closed.close(), blank.close(), unowned.close()])
    }
  })

  test('unknown paths, ids and methods', async () => {
    const { id } = await add()
    const paths = [
      '/api/',
      '/api/nope',
      '/api/works/',
      '/api/works/zzzzzzzz',
      `/api/works/${id}/`,
      `/api/works/${id}/plays/1`,
      "/api/works/' OR 1=1 --",
      '/api/works/%00',
      '/api/worksX',
    ]
    const answers = await Promise.all(paths.map((p) => shelf.call('GET', p)))
    answers.forEach((a, i) => assert.deepEqual(refusal(a), [404, { error: 'missing' }], paths[i]))
    const methods = await Promise.all([
      shelf.call('DELETE', '/api/works'),
      shelf.call('PUT', `/api/works/${id}`, { body: {} }),
      shelf.call('OPTIONS', `/api/works/${id}/plays`, { headers: { Origin: 'https://example.com' } }),
    ])
    assert.deepEqual(
      methods.map((a) => [a.status, a.headers.get('Allow')]),
      [
        [405, 'GET, POST'],
        [405, 'GET, DELETE'],
        [405, 'GET, POST'],
      ],
    )
  })

  test('the page is a static file and any other path is a 404', async () => {
    const page = await shelf.fetch('/?v=abc')
    assert.deepEqual([page.status, (await page.text()).includes('stub')], [200, true])
    const nowhere = await shelf.fetch('/nowhere/<script>')
    assert.equal(nowhere.status, 404)
    assert.equal(nowhere.headers.get('Content-Type'), 'text/plain; charset=utf-8')
    assert.equal(nowhere.headers.get('X-Content-Type-Options'), 'nosniff')
    assert.doesNotMatch(await nowhere.text(), /script/)
  })
})
