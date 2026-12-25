// The key to a posted work. Two pages of one device do whatever their buttons offer, in generated
// orders, while a stand-in shelf answers late, in any order, or not at all. The shelf's own books say
// what is right: every work it holds and has told this device the key of can be taken down from here.
const { test, expect } = require('@playwright/test')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const { seed, dice, samples, visitor, fillStorage } = require('./studio-kit.cjs')
test.use({ channel: 'chrome', viewport: { width: 1280, height: 800 } })

const DIST = join(__dirname, '../site/dist')
const SITE = 'https://shelf.test/'
const fileOf = (path) => readFileSync(join(DIST, path === '/' ? 'index.html' : path))
const TYPES = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8' }
const json = (status, body) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })
const JUNK = { status: 502, contentType: 'text/html', body: '<h1>Bad gateway' }

// The site and its shelf for one device. What a page asks the shelf waits until answer() is called.
async function shelfFor(context) {
  const shelf = {
    works: [], // { id, key, work, up, told }: `told` once a page got the key
    plays: [], // the records it was sent
    waiting: [], // { page, method, id, act, route }
  }
  let made = 0
  // What the shelf does when it is asked. Returns its answer.
  const acts = {
    POST(id, body) {
      if (body.play) {
        shelf.plays.push(body.play)
        return json(201, {})
      }
      if (body.code !== 'あいことば') return json(403, { error: 'code' })
      const entry = { id: 'work' + ++made, key: 'key' + made, work: body.work, up: true, told: false }
      shelf.works.unshift(entry)
      return { ...json(201, { id: entry.id, key: entry.key }), entry }
    },
    DELETE(id, body, key) {
      const entry = shelf.works.find((w) => w.id === id)
      if (!entry) return json(404, { error: 'missing' })
      if (entry.key !== key) return entry.up ? json(403, { error: 'key' }) : json(404, { error: 'missing' })
      entry.up = false
      return { status: 204 }
    },
    // One work, or two to a page, whole, as the real one lists them.
    GET(id, body, key, before) {
      if (id) {
        const { work, up } = shelf.works.find((w) => w.id === id) ?? {}
        return up ? json(200, { work: { ...work, id, plays: 0, clears: 0 } }) : json(404, { error: 'missing' })
      }
      const from = shelf.works.filter((w) => w.up && (!before || Number(w.id.slice(4)) < before))
      const works = from.slice(0, 2).map((w) => Object.assign({}, w.work, { id: w.id, plays: 0 }))
      return json(200, { works, next: from.length > 2 ? Number(works[1].id.slice(4)) : null })
    },
  }
  await context.route(SITE + '**', async (route) => {
    const request = route.request(),
      url = new URL(request.url())
    if (!url.pathname.startsWith('/api/'))
      return route.fulfill({ contentType: TYPES[url.pathname.split('.')[1] ?? 'html'], body: fileOf(url.pathname) })
    const method = request.method(),
      id = url.pathname.split('/')[3],
      key = (await request.headerValue('authorization'))?.replace('Bearer ', ''),
      body = request.postDataJSON()
    shelf.waiting.push({
      page: request.frame().page(),
      method,
      id,
      body,
      act: () => acts[method](id, body, key, Number(url.searchParams.get('before'))),
      route,
    })
  })
  // How one question ends. `lost` before or after the shelf acted: no answer; `junk`: something in
  // front of the shelf answered in its place.
  // The page may be gone by the time it is answered.
  const over = () => null
  shelf.answer = (question, end = 'answer') => {
    shelf.waiting.splice(shelf.waiting.indexOf(question), 1)
    if (end === 'lost before') return question.route.abort().catch(over)
    if (end === 'busy') return question.route.fulfill(json(429, { error: 'busy' }))
    const { entry, ...given } = question.act()
    // The visitor deleted the work while it was asked for, and was told that it may be on the shelf.
    if (entry && question.letGo) entry.letGo = true
    if (end === 'lost after') return question.route.abort().catch(over)
    if (end === 'junk') return question.route.fulfill(JUNK)
    if (entry) entry.told = true
    return question.route.fulfill(given)
  }
  // A page is done with an answer when it asks about nothing that the shelf has not been told of.
  shelf.settled = (page) =>
    expect
      .poll(
        async () => (await page.evaluate(() => asking.size)) - shelf.waiting.filter((w) => w.page === page).length,
        {
          intervals: [5, 10, 20, 50],
        },
      )
      .toBe(0)
  return shelf
}
const kept = (page) => page.evaluate(() => JSON.parse(localStorage.getItem(WORKS_KEY) ?? '[]'))
const same = (a, b) => JSON.stringify([a.title, a.note, a.rows]) === JSON.stringify([b.title, b.note, b.rows])
// What the device keeps, seen alike by all its pages.
async function device(pages) {
  await expect
    .poll(async () => new Set((await Promise.all(pages.map(kept))).map((list) => JSON.stringify(list))).size, {
      intervals: [5, 10, 20, 50],
    })
    .toBe(1)
  return kept(pages[0])
}

const withoutLocks = (context) =>
  context.addInitScript(() => Object.defineProperty(navigator, 'locks', { value: undefined }))
// What a visitor may be after with a work: the buttons that lead there, the last one first.
const POST = ['棚に出す', 'みんなの棚に出す']
const LOWER = ['おろす', '棚からおろす']
const DROP = ['消す', 'この端末から消す']
for (const [how, locks] of [
  ['', true],
  [' (a browser that has no locks)', false],
])
  for (let part = 0; part < (locks ? 4 : 2); part++)
    test(`D2: whatever two pages do, no key is lost and no work is posted twice${how}, part ${part}`, async ({
      context,
    }) => {
      test.setTimeout(120_000)
      const { plain } = await samples()
      const roll = dice(1100 + part + (locks ? 0 : 50))
      const pick = (list) => list[Math.floor(roll(0, list.length))]
      const shelf = await shelfFor(context)
      if (!locks) await withoutLocks(context)
      const pages = []
      for (let n = 0; n < 2; n++) {
        const page = await context.newPage()
        await visitor(page, false).open(SITE + '?v=sandbox')
        await page.evaluate(() => openWorks())
        pages.push(page)
      }
      const works = ['ひとつめ', 'ふたつめ'].map((title) => plain({ title }))
      const done = []
      // How many copies of each work the device is to have, and the ids the visitor let go of after
      // being told what that means.
      const copies = works.map(() => 0)
      const letGo = new Set()
      const aims = pages.map(() => null)
      const tally = { taken: 0, back: 0, dropped: 0, lowered: 0, lost: 0 }
      for (let step = 0; step < 90; step++) {
        const said = () => `after ${done.slice(-14).join(' | ')} (step ${step}, SEED=${seed})`
        const before = await device(pages)
        // Often the page that acts is not the one whose answer is on its way.
        const busy = shelf.waiting.find((w) => w.method === 'POST')
        const page = busy && roll() < 0.6 ? pages.find((each) => each !== busy.page) : pick(pages),
          who = 'page ' + pages.indexOf(page)
        const question = roll() < [0, 0.2, 0.5][Math.min(shelf.waiting.length, 2)] ? pick(shelf.waiting) : null
        let back = null
        if (question) {
          const end = roll() < 0.7 ? 'answer' : pick(['lost before', 'lost after', 'junk', 'busy'])
          const asked = question.method + ' ' + (question.id ?? question.body?.work.title ?? 'list')
          done.push(`${asked} of page ${pages.indexOf(question.page)}: ${end}`)
          const count = shelf.works.length
          await shelf.answer(question, end)
          if (end !== 'answer') tally.lost++
          if (end === 'answer' && shelf.works.length > count) {
            tally.taken++
            const [{ id, work }] = shelf.works
            // Deleted here since: it has to come back for its key.
            if (!before.some((item) => !item.id && same(item.work, work))) {
              copies[works.findIndex((w) => same(w, work))]++
              // It says so, unless another copy is here: then two pages without locks both put it up, and
              // this is the key of the second one, of which nobody deleted anything.
              if (!before.some((item) => same(item.work, work))) back = id
              tally.back++
            }
          }
          await shelf.settled(question.page)
        } else if (roll() < 0.04) {
          // The page is loaded anew. What it had asked may have reached the shelf, or not.
          done.push(who + ' reloads')
          for (const open of shelf.waiting.filter((w) => w.page === page))
            await shelf.answer(open, pick(['lost before', 'lost after']))
          await page.reload()
          await expect(page.locator('#load')).toBeHidden()
          await page.evaluate(() => openWorks())
        } else if (before.length < 4 && (roll() < 0.1 || !before.length)) {
          const at = Math.floor(roll(0, works.length))
          done.push(`${who} reads ${works[at].title}`)
          copies[at]++
          expect(await visitor(page, false).readFile(works[at])).toBe('detail')
        } else {
          // Each page is after something and gets one press nearer, on what is on its screen at that
          // moment. More often than not it is after a work the shelf is being asked about.
          const n = pages.indexOf(page)
          const some = pick(before)
          aims[n] ??=
            busy && busy.page !== page && roll() < 0.7
              ? { title: busy.body.work.title, way: pick([POST, DROP]) }
              : { title: some.work.title, way: roll() < 0.1 ? DROP : some.id ? LOWER : POST }
          const pressed = await page.evaluate(
            ([{ title, way }, stray]) => {
              const buttons = () =>
                [...document.querySelectorAll('#works button')].filter((b) => !b.disabled && isShown(b))
              const named = (text) => buttons().find((b) => b.textContent === text)
              const goes = () =>
                [title, '棚に出す'].includes(document.getElementById('worksTitle').textContent)
                  ? way.map(named).find(Boolean)
                  : undefined
              const card = () =>
                buttons().find((b) => b.className === 'card' && b.querySelector('strong').textContent === title)
              for (let steps = 0; steps < 3 && !goes(); steps++) (card() ?? named('もどる'))?.click()
              const node = (stray && named('やめておく')) || goes()
              if (!node) return null
              const code = document.querySelector('#works input[name="search-code"]')
              if (code) code.value = stray ? 'ちがう' : 'あいことば'
              const asked = document.querySelector('#works .sure p')?.textContent ?? ''
              const { kept: item } = shown.source
              const was = { text: node.textContent, asked, title: item.work.title }
              node.click()
              return { ...was, gone: !kept.includes(item) }
            },
            [aims[n], roll() < 0.1],
          )
          if (!pressed || pressed.text === aims[n].way[0] || roll() < 0.1) aims[n] = null
          if (!pressed) {
            await page.evaluate(() => openWorks())
            continue
          }
          done.push(`${who} ${pressed.text} at ${pressed.title}`)
          if (pressed.text === '消す' && pressed.gone) {
            tally.dropped++
            const after = await kept(page)
            const gone = before.filter((item) => !after.some((left) => left.id === item.id)).map((item) => item.id)
            // The visitor was told what it means for a work that is on the shelf.
            for (const id of gone.filter(Boolean)) {
              expect(pressed.asked, said()).toContain('棚に出してあります')
              letGo.add(id)
            }
            // Or for one that the shelf may have without having been heard to say so.
            if (pressed.asked.includes('もう棚に出ているかもしれません')) {
              for (const { id, told, work } of shelf.works) if (!told && work.title === pressed.title) letGo.add(id)
              for (const open of shelf.waiting) if (open.body?.work?.title === pressed.title) open.letGo = true
            }
            copies[works.findIndex((w) => w.title === pressed.title)]--
          }
          await shelf.settled(page)
        }
        const now = await device(pages)
        for (const entry of shelf.works) if (entry.letGo && !entry.told) letGo.add(entry.id)
        const ids = now.map((item) => item.id).filter(Boolean)
        expect(new Set(ids).size, said() + ': no id is there twice').toBe(ids.length)
        for (const { id, key, up, told, work } of shelf.works) {
          const item = now.find((each) => each.id === id)
          if (up && told && !letGo.has(id)) expect(item?.key, `${said()}: the key of ${id}`).toBe(key)
          if (item) expect([item.key ?? key, same(item.work, work)], `${said()}: ${id}`).toEqual([key, true])
        }
        expect(
          works.map((w) => now.filter((item) => same(item.work, w)).length),
          said() + ': no work comes or goes by itself',
        ).toEqual(copies)
        if (back) expect(now.find((item) => item.id === back).back, said() + ': and it says so').toBe(true)
        // Up twice only where the visitor let go of the first one, or where two pages asked at the same time
        // and nothing could keep them apart.
        if (locks)
          for (const w of works)
            expect(
              shelf.works.filter((entry) => entry.up && !letGo.has(entry.id) && same(entry.work, w)).length,
              said() + ': up once',
            ).toBeLessThan(2)
        tally.lowered = shelf.works.filter((entry) => !entry.up).length
      }
      test.info().annotations.push({ type: 'tally', description: JSON.stringify(tally) })
      expect(tally.taken, `works were taken (SEED=${seed})`).toBeGreaterThan(0)
    })

// A page of the device, at a work that was read there from a file.
async function pageAt(context, work = null) {
  const page = await context.newPage()
  const v = { ...visitor(page, false), page }
  await v.open(SITE + '?v=sandbox')
  if (work) expect(await v.readFile(work)).toBe('detail')
  return v
}
const post = async (v) => {
  await v.choose('みんなの棚に出す')
  await v.page.getByLabel('合言葉').fill('あいことば')
  await v.choose('棚に出す')
}
const waits = (shelf, count = 1) => expect.poll(() => shelf.waiting.length).toBe(count)

test('D2: a page that shows a work follows what another page does with it on the shelf', async ({ context }) => {
  const { plain } = await samples()
  const shelf = await shelfFor(context)
  const a = await pageAt(context, plain({ title: 'みなとの宿' }))
  const b = await pageAt(context)
  const open = async (v) => {
    await v.page.evaluate(() => openWorks())
    await v.hit(v.works.locator('.card'))
  }
  // One is about to post it, the other one does.
  await open(b)
  await b.choose('みんなの棚に出す')
  await b.page.getByLabel('合言葉').fill('あいことば')
  await post(a)
  await waits(shelf)
  await expect(b.page.getByLabel('合言葉'), 'what was typed stays for as long as it is of use').toHaveValue(
    'あいことば',
  )
  await b.choose('棚に出す')
  await expect(b.works.getByRole('alert')).toHaveText(/ほかの画面から棚に出しているところです/)
  await shelf.answer(shelf.waiting[0])
  await expect(b.works.getByRole('status')).toHaveText('この作品は、もう棚に出してあります。')
  await expect(b.page.getByLabel('合言葉'), 'and also afterwards').toHaveValue('あいことば')
  await b.choose('もどる')
  await expect(b.works.getByRole('button', { name: '棚からおろす' })).toBeVisible()
  // One is asked whether to delete a work that is on the shelf, the other one takes it down: the
  // question is no longer true, and goes.
  await b.choose('この端末から消す')
  await expect(b.works.locator('.sure')).toContainText('棚に出してあります')
  await a.choose('棚からおろす')
  await a.choose('おろす')
  await waits(shelf)
  await expect(a.works, 'nothing is asked or offered about it meanwhile').toContainText('棚からおろしているところです')
  await expect(a.works.getByRole('button', { name: /この端末から消す|棚からおろす/ })).toHaveCount(0)
  await shelf.answer(shelf.waiting[0])
  await expect(a.works.getByRole('status')).toHaveText(
    '棚からおろしました。この端末には残っています。「みんなの棚に出す」で、また出せます。',
  )
  await expect(b.works.locator('.sure')).toHaveCount(0)
  await expect(b.works.getByRole('button', { name: 'みんなの棚に出す' })).toBeVisible()
  // One looks at it, the other one deletes it.
  await a.choose('この端末から消す')
  await a.choose('消す')
  await expect(b.works.getByRole('alert')).toHaveText('この作品は、ほかの画面でこの端末から消されました。')
  await expect(b.works.getByRole('button', { name: 'あそぶ' }), 'the screen is the same one').toBeVisible()
  await expect(b.works.getByRole('button', { name: /棚に出す|おろす|消す/ })).toHaveCount(0)
})

test('D2: a slow answer is waited for, and its key is kept', async ({ page, context }) => {
  const { plain } = await samples()
  const shelf = await shelfFor(context)
  await page.clock.install()
  const v = visitor(page, false)
  await v.open(SITE + '?v=sandbox')
  expect(await v.readFile(plain())).toBe('detail')
  await post({ ...v, page })
  await waits(shelf)
  await page.clock.fastForward(60_000)
  await expect(v.works.getByRole('alert')).toHaveText(/まだ返事がとどきません。とどくまで、このページを開いたまま/)
  await expect(v.works.getByRole('button', { name: '棚に出す' }), 'not a second time').toBeDisabled()
  await v.choose('もどる')
  await expect(v.works).toContainText('まだ返事がとどきません')
  await expect(v.works.getByRole('button', { name: /この端末から消す|みんなの棚に出す/ })).toHaveCount(0)
  await shelf.answer(shelf.waiting[0])
  await expect(v.works.getByRole('status')).toContainText('棚に出しました')
  expect((await kept(page)).map((item) => [item.id, item.key])).toEqual([['work1', 'key1']])
})

for (const end of ['closed', 'lost after', 'junk'])
  test(`D2: when no answer came (${end}), the page looks on the shelf before it posts again`, async ({ context }) => {
    const { plain } = await samples()
    const shelf = await shelfFor(context)
    const title = 'みなとの宿 ' + end
    const v = await pageAt(context, plain({ title, note: 'ひとこと' }))
    await post(v)
    await waits(shelf)
    const [question] = shelf.waiting
    if (end === 'closed') await v.page.close()
    await shelf.answer(question, end === 'closed' ? 'lost after' : end)
    if (end !== 'closed') {
      await expect(v.works.getByRole('alert')).toHaveText(/出せたかどうか分かりませんでした.*二つ目は出しません/)
      await v.page.close()
    }
    // Others post in the meantime: the work is not on the first page of the list any more.
    for (let n = 0; n < 3; n++)
      shelf.works.unshift({ id: 'work' + (900 + n), key: 'x', work: plain({ title: 'よその' + n }), up: true })
    const later = await pageAt(context)
    await later.page.evaluate(() => openWorks())
    await later.hit(later.works.locator('.card', { hasText: title }))
    await expect(later.works).toContainText('もう出ているかもしれません')
    await later.choose('この端末から消す')
    await expect(later.works.locator('.sure')).toContainText('もう棚に出ているかもしれません')
    await later.choose('やめておく')
    await post(later)
    for (let pages = 0; pages < 2; pages++) {
      await waits(shelf)
      expect(shelf.waiting[0].method, 'it looks, and does not post').toBe('GET')
      await shelf.answer(shelf.waiting[0])
    }
    await expect(later.works.getByRole('status')).toHaveText('この作品は、もう棚に出ていました。')
    await expect(later.works).toContainText('ここからはおろせません')
    await expect(later.works.getByRole('button', { name: /棚からおろす|みんなの棚に出す/ })).toHaveCount(0)
    expect(shelf.works.filter((w) => w.work.title === title)).toHaveLength(1)
    await later.page.close()
  })

for (const when of ['before it was posted', 'after that'])
  test(`D2: a copy read ${when} knows as well that the work may be on the shelf`, async ({ context }) => {
    const { plain } = await samples()
    const shelf = await shelfFor(context)
    const work = plain({ title: 'みなとの宿' })
    const v = await pageAt(context, work)
    if (when === 'before it was posted') expect(await v.readFile(work)).toBe('detail')
    await post(v)
    await waits(shelf)
    await shelf.answer(shelf.waiting[0], 'lost after')
    await expect(v.works.getByRole('alert')).toHaveText(/出せたかどうか分かりませんでした/)
    if (when === 'after that') expect(await v.readFile(work)).toBe('detail')
    // The one that was posted goes: it is the newest, unless the copy came after it.
    await v.page.evaluate(() => openWorks())
    await expect(v.works.locator('.card')).toHaveCount(2)
    await v.hit(v.works.locator('.card').nth(when === 'after that' ? 1 : 0))
    await v.choose('この端末から消す')
    await v.choose('消す')
    await v.page.evaluate(() => openWorks())
    await v.hit(v.works.locator('.card:not(.gone)'))
    await post(v)
    await waits(shelf)
    expect(shelf.waiting[0].method, 'it looks, and does not post').toBe('GET')
    await shelf.answer(shelf.waiting[0])
    await expect(v.works.getByRole('status')).toHaveText('この作品は、もう棚に出ていました。')
    expect(shelf.works).toHaveLength(1)
  })

for (const who of ['this page', 'another page'])
  test(`D2: a key that found no room is kept as soon as ${who} makes room`, async ({ context }) => {
    const { plain } = await samples()
    const shelf = await shelfFor(context)
    const a = await pageAt(context, plain({ title: 'いらない', note: 'あ'.repeat(40) }))
    const b = await pageAt(context)
    expect(await a.readFile(plain({ title: 'みなとの宿' }))).toBe('detail')
    await post(a)
    await waits(shelf)
    await fillStorage(a.page)
    await shelf.answer(shelf.waiting[0])
    await expect(a.works.getByRole('alert'), who).toHaveText(/このページを閉じると自分ではおろせなくなります/)
    expect((await kept(a.page))[0].key, who + ': no room yet').toBeNull()
    // What the sentence advises.
    const v = who === 'this page' ? a : b
    await v.page.evaluate(() => openWorks())
    await v.hit(v.works.locator('.card', { hasText: 'いらない' }))
    await v.choose('この端末から消す')
    await v.choose('消す')
    await expect.poll(async () => (await kept(a.page)).map((item) => item.key), who).toEqual([shelf.works[0].key])
  })

test('D2: an answer that comes during a play is there when the play is over', async ({ context }) => {
  const { plain } = await samples()
  const shelf = await shelfFor(context)
  const v = await pageAt(context, plain())
  await post(v)
  await waits(shelf)
  await v.choose('もどる')
  await v.choose('あそぶ')
  await shelf.answer(shelf.waiting[0])
  await expect.poll(async () => (await kept(v.page))[0].id).toBe('work1')
  await v.hit(v.page.locator('#playQuit'))
  await v.choose('やめる')
  await expect(v.works.getByRole('button', { name: '歩いた記録を棚に送る' }), 'it can be sent by now').toBeVisible()
  await v.choose('おわる')
  await expect(v.works.getByRole('status')).toContainText('リンクをわたすと')
  await expect(v.works.getByLabel('この作品のリンク')).toHaveValue(/\?w=work1$/)
})

test('C4: a work of this device is the same one from its link, also when what it was built on is gone', async ({
  context,
}) => {
  const { plain } = await samples()
  const shelf = await shelfFor(context)
  const v = await pageAt(context)
  // Kept with the title and the id of a work the shelf no longer shows.
  await v.page.evaluate((work) => keepWork(work, 'もとの宿'), { ...plain(), parent: 'abcdefgh' })
  await v.page.evaluate(() => openWorks())
  await v.hit(v.works.locator('.card'))
  await post(v)
  await waits(shelf)
  await shelf.answer(shelf.waiting[0])
  const seen = async () => {
    await expect(v.works).toContainText('「もとの宿」をもとに作られました')
    const saving = v.page.waitForEvent('download')
    await v.choose('ファイルに保存')
    return readFileSync(await (await saving).path(), 'utf8')
  }
  const own = await seen()
  shelf.works[0].work.parent = null
  await v.page.goto(SITE + '?w=work1')
  await waits(shelf)
  await shelf.answer(shelf.waiting[0])
  expect(await seen()).toBe(own)
})

test('D2: where nothing can keep two pages apart, both keys are kept', async ({ context }) => {
  const { plain } = await samples()
  await withoutLocks(context)
  const shelf = await shelfFor(context)
  const a = await pageAt(context, plain())
  const b = await pageAt(context)
  await b.page.evaluate(() => openWorks())
  await b.hit(b.works.locator('.card'))
  await b.choose('みんなの棚に出す')
  await b.page.getByLabel('合言葉').fill('あいことば')
  await post(a)
  await waits(shelf)
  await b.choose('棚に出す')
  await waits(shelf, 2)
  // The second page looks first, and the shelf does not have the work yet.
  await shelf.answer(shelf.waiting.find((w) => w.method === 'GET'))
  await expect.poll(() => shelf.waiting.filter((w) => w.method === 'POST').length).toBe(2)
  for (const _ of 'ab') await shelf.answer(shelf.waiting[0])
  await expect
    .poll(async () => (await kept(a.page)).map((item) => [item.id, item.key]).toSorted())
    .toEqual([
      ['work1', 'key1'],
      ['work2', 'key2'],
    ])
})

for (const [how, locks] of [
  ['', true],
  [' (a browser that has no locks)', false],
])
  test(`D2: a work deleted while the shelf was taking it comes back with its key, and says so${how}`, async ({
    context,
  }) => {
    const { plain } = await samples()
    const shelf = await shelfFor(context)
    if (!locks) await withoutLocks(context)
    const a = await pageAt(context, plain())
    const b = await pageAt(context)
    expect(await a.page.evaluate(() => Boolean(navigator.locks))).toBe(locks)
    await post(a)
    await waits(shelf)
    await expect.poll(async () => (await kept(b.page)).map((item) => item.asked)).toEqual([true])
    await b.page.evaluate(() => openWorks())
    await b.hit(b.works.locator('.card'))
    await b.choose('この端末から消す')
    await b.choose('消す')
    await expect.poll(() => kept(a.page)).toEqual([])
    await shelf.answer(shelf.waiting[0])
    const stands = async () => (await kept(b.page)).map((item) => [item.id, item.key, item.back])
    await expect.poll(stands).toEqual([['work1', 'key1', true]])
    await b.page.evaluate(() => openWorks())
    // Once: what is back already is not offered as something to bring back.
    await expect(b.works.locator('.card')).toHaveCount(1)
    await expect(b.works.locator('.card')).toContainText('もどってきました')
    // A copy of it that is deleted later is another one: that one is offered, with what was walked in it.
    expect(await b.readFile(plain())).toBe('detail')
    await b.choose('あそぶ')
    await b.hit(b.page.locator('#playQuit'))
    await b.choose('やめる')
    await b.choose('おわる')
    const before = await kept(b.page)
    expect(before.map((item) => [item.id, item.plays.length])).toEqual([
      [null, 1],
      ['work1', 0],
    ])
    await b.choose('この端末から消す')
    await b.choose('消す')
    await expect(b.works.locator('.card')).toHaveCount(2)
    await b.hit(b.works.locator('.card.gone'))
    await expect.poll(() => kept(b.page)).toEqual(before)
  })

test('D2: a page that wrote at the same moment does not cost a key, and one that took a work away is followed', async ({
  context,
}) => {
  const { plain } = await samples()
  const shelf = await shelfFor(context)
  const a = await pageAt(context, plain())
  await post(a)
  await waits(shelf)
  const early = await a.page.evaluate(() => localStorage.getItem(WORKS_KEY))
  await shelf.answer(shelf.waiting[0])
  await expect.poll(async () => (await kept(a.page))[0].key).toBe('key1')
  // Another page's writes: the browser tells this page of each of them.
  const heard = (key, text) =>
    a.page.evaluate(
      ([name, newValue]) => {
        if (newValue) localStorage.setItem(name, newValue)
        else localStorage.removeItem(name)
        dispatchEvent(new StorageEvent('storage', { key: name, newValue }))
      },
      [key, text],
    )
  const [LIST, GONE] = await a.page.evaluate(() => [WORKS_KEY, LET_GO])
  const wrote = (list) => heard(LIST, JSON.stringify(list))
  const keys = async () => (await kept(a.page)).map((item) => [item.id, item.key]).toSorted()
  const [mine] = JSON.parse(early),
    theirs = { ...mine, id: 'work2', key: 'key2' }
  // It kept another work, or put the same one on the shelf, before it heard of this key.
  await wrote([{ ...mine, work: plain({ title: 'べつの宿' }) }, mine])
  expect(await keys()).toEqual([[null, null], ['work1', 'key1']].toSorted()) // prettier-ignore
  await wrote([theirs])
  expect(await keys()).toEqual([['work1', 'key1'], ['work2', 'key2']]) // prettier-ignore
  // It let go of the work, and said so: the work stays gone, whatever is written afterwards.
  await heard(GONE, 'work1')
  await heard(GONE, null)
  for (let n = 0; n < 2; n++) {
    await wrote([theirs])
    expect(await keys()).toEqual([['work2', 'key2']])
  }
})

test('D2: what a question said is looked at once more when it is answered', async ({ context }) => {
  const { plain } = await samples()
  // The word from the other page can be late: here it never comes.
  await context.addInitScript(() => addEventListener('storage', (event) => event.stopImmediatePropagation(), true))
  const shelf = await shelfFor(context)
  const a = await pageAt(context, plain())
  const b = await pageAt(context)
  await b.page.evaluate(() => openWorks())
  await b.hit(b.works.locator('.card'))
  await b.choose('この端末から消す')
  await expect(b.works.locator('.sure')).toContainText('このページを閉じるまではもどせます。')
  await post(a)
  await waits(shelf)
  await shelf.answer(shelf.waiting[0])
  await expect(a.works.getByRole('status')).toContainText('棚に出しました')
  await b.choose('消す')
  await expect(b.works.getByRole('alert')).toHaveText('棚のようすが、いま変わりました。もう一度たしかめてね。')
  expect((await kept(b.page)).map((item) => item.key)).toEqual(['key1'])
  await b.choose('この端末から消す')
  await expect(b.works.locator('.sure')).toContainText('棚に出してあります')
})

test('D8: a record that is slow to be taken is sent once, and counted once it is there', async ({ page, context }) => {
  const { plain } = await samples()
  const shelf = await shelfFor(context)
  shelf.works.push({ id: 'work900', key: 'x', work: plain(), up: true })
  await page.clock.install()
  const v = visitor(page, false)
  await v.open(SITE + '?w=work900')
  await waits(shelf)
  await shelf.answer(shelf.waiting[0])
  await expect(v.works).toContainText('送られた記録 0 回分')
  for (const [n, end] of ['answer', 'lost after', 'junk'].entries()) {
    await v.choose('あそぶ')
    await v.hit(page.locator('#playQuit'))
    await v.choose('やめる')
    await v.choose('歩いた記録を棚に送る')
    await v.choose('送る')
    await waits(shelf)
    const send = v.works.getByRole('button', { name: '歩いた記録を棚に送る' })
    await page.clock.fastForward(60_000)
    await expect(v.works.getByRole('alert')).toHaveText(/まだ返事がとどきません/)
    await expect(send).toBeDisabled()
    await shelf.answer(shelf.waiting[0], end)
    if (end === 'answer') {
      await expect(v.works.getByRole('status')).toContainText('送りました')
      await expect(send).toHaveCount(0)
    } else {
      await expect(v.works.getByRole('alert')).toHaveText(/送れたかどうか分かりませんでした.*2つになるかもしれません/)
      await expect(send).toBeEnabled()
    }
    await v.choose('おわる')
    await expect(v.works).toContainText('送られた記録 1 回分・そのうちクリア 0 回')
    expect(shelf.plays).toHaveLength(n + 1)
  }
})

test('D2: an answer is added to what the device keeps by then, not to what the page last saw', async ({ context }) => {
  const { plain } = await samples()
  await context.addInitScript(() => addEventListener('storage', (event) => event.stopImmediatePropagation(), true))
  const shelf = await shelfFor(context)
  const a = await pageAt(context, plain({ title: 'みなとの宿' }))
  const b = await pageAt(context)
  await post(a)
  await waits(shelf)
  expect(await b.readFile(plain({ title: 'べつの宿' }))).toBe('detail')
  await shelf.answer(shelf.waiting[0])
  await expect(a.works.getByRole('status')).toContainText('棚に出しました')
  expect((await kept(a.page)).map((item) => [item.work.title, item.key])).toEqual([
    ['べつの宿', null],
    ['みなとの宿', 'key1'],
  ])
})
