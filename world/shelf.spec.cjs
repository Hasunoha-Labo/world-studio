// The shared shelf: the page as the site serves it (site/dist/ with its Content-Security-Policy)
// against the real Worker and a local D1. The file has one site, so its tests run one after another.
const { test, expect } = require('@playwright/test')
const { SIZES, LAYOUT_SIZES, seed, dice, rules, samples, visitor, fillStorage } = require('./studio-kit.cjs')
test.use({ channel: 'chrome' })
test.describe.configure({ mode: 'default' })

const CODE = 'みなとの合言葉'
let site
test.beforeAll(async () => {
  const { startSite } = await import('./studio-site.mjs')
  site = await startSite({ POST_CODE: CODE })
})
test.afterAll(() => site.close())
test.beforeEach(() => site.empty())

const today = () => new Date().toISOString().slice(0, 10)
// Holds back what the shelf is asked with `method` at `address` until release() is called, and
// counts the requests. The shelf answers each of them itself, afterwards.
async function hold(page, address, method) {
  const gate = Promise.withResolvers()
  let asked = 0
  const handler = async (route) => {
    if (route.request().method() !== method) return route.fallback()
    asked++
    await gate.promise
    return route.fallback()
  }
  await page.route(address, handler)
  return {
    asked: () => asked,
    async release() {
      gate.resolve()
      await page.unroute(address, handler)
    },
  }
}
// What the device keeps of its works: [title, whether it has an id of the shelf, whether it has the key].
const keptWorks = (page) =>
  page.evaluate(() =>
    JSON.parse(localStorage.getItem(WORKS_KEY) ?? '[]').map((item) => [
      item.work.title,
      typeof item.id === 'string',
      typeof item.key === 'string',
    ]),
  )
const onShelf = async () => (await site.call('GET', '/api/works')).json.works.map((row) => row.title)
const sentences = (page) => page.evaluate(() => SHELF_WORDS)

// Everything a page asks of the network, and everything its policy refuses.
async function watch(page) {
  const asked = []
  page.on('request', (request) => asked.push(request))
  await page.addInitScript(() => {
    globalThis.refusedByPolicy = []
    document.addEventListener('securitypolicyviolation', (e) =>
      globalThis.refusedByPolicy.push(e.violatedDirective + ' ' + e.blockedURI),
    )
  })
  return asked
}
// Conditions H and I on what one visitor's page did: every request, and what the device keeps.
const QUIET_HEADERS =
  /^(accept|accept-encoding|accept-language|cache-control|connection|content-length|content-type|host|origin|pragma|priority|user-agent|sec-.*)$/
async function nothingIdentifying(page, asked, { key = null } = {}) {
  const { parseWork } = await rules()
  const origin = new URL(site.url).origin
  const calls = []
  for (const request of asked) {
    const url = new URL(request.url())
    if (['blob:', 'data:'].includes(url.protocol)) continue
    expect(url.origin, 'every request goes to the site itself').toBe(origin)
    if (!url.pathname.startsWith('/api/')) continue
    const method = request.method()
    const headers = await request.allHeaders()
    const mayCarryKey = method === 'DELETE'
    expect(
      Object.keys(headers).filter((name) => !QUIET_HEADERS.test(name) && !name.startsWith(':')),
      method + ' ' + url.pathname + ': no header beyond what a request needs',
    ).toEqual(mayCarryKey ? ['authorization'] : [])
    expect(headers.referer, 'no address of the page').toBeUndefined()
    expect(headers.cookie, 'no cookie').toBeUndefined()
    const body = request.postData() === null ? null : JSON.parse(request.postData())
    if (method === 'POST' && url.pathname === '/api/works') {
      expect(Object.keys(body), 'a work and the pass phrase, nothing else').toEqual(['work', 'code'])
      expect(parseWork(body.work), 'the work as parseWork returns it').toEqual({ work: body.work })
    }
    if (method === 'POST' && url.pathname.endsWith('/plays')) {
      expect(Object.keys(body), 'a play record, nothing else').toEqual(['play'])
      expect(Object.keys(body.play)).toEqual(['v', 'cleared', 'touch', 'ms', 'goals', 'path', 'misses'])
    }
    if (method !== 'POST') expect(body, method + ' sends no body').toBeNull()
    expect(url.search, 'nothing rides on the address').toMatch(/^(\?before=\d+)?$/)
    if (key && !mayCarryKey) expect(JSON.stringify([url.href, headers, body]), "the author's key").not.toContain(key)
    calls.push(method + ' ' + url.pathname.replace(/[a-z0-9]{8}/, ':id'))
  }
  const device = await page.evaluate(async () => ({
    kept: Object.keys(localStorage).filter(
      (name) => !/^goccha\.(works\.1|plays\.1|world\.1\.\d+\.[a-z0-9]+)$/.test(name),
    ),
    session: sessionStorage.length,
    cookie: document.cookie,
    databases: (await indexedDB.databases()).length,
    walks: localStorage.getItem(PLAYS_KEY) ?? '',
    fields: Object.keys(JSON.parse(localStorage.getItem(WORKS_KEY) ?? '[]')[0] ?? {}),
    refused: globalThis.refusedByPolicy,
    shows: document.documentElement.outerHTML + [...document.querySelectorAll('input')].map((i) => i.value).join(),
  }))
  expect(await page.context().cookies(), 'no cookie').toEqual([])
  expect([device.kept, device.session, device.cookie, device.databases], 'nothing else on the device').toEqual([
    [],
    0,
    '',
    0,
  ])
  expect(['work', 'id', 'key', 'from', 'plays', 'asked', 'back'], 'a kept work holds only these').toEqual(
    expect.arrayContaining(device.fields),
  )
  if (key) expect(device.walks, "a walk is kept without the author's key").not.toContain(key)
  expect(device.walks, 'nor the pass phrase').not.toContain(CODE)
  expect(device.refused, "the page asks nothing its site's policy refuses").toEqual([])
  if (key) expect(device.shows.includes(key), "the author's key is never shown").toBe(false)
  return calls
}

for (const [size, screen] of SIZES) {
  test.describe(size, () => {
    test.use(screen)

    test('4, 5, 6: a work goes on the shelf, is played from its link, and is built on', async ({
      page,
      browser,
      hasTouch,
    }, info) => {
      test.setTimeout(240_000)
      const { parseWork, parsePlay } = await rules()
      const shot = async (who, name) => {
        await who.frame()
        await who.page.screenshot({ path: info.outputPath(name + '.png') })
      }
      // ---- The author makes a work of the inn and puts it on the shelf.
      const author = { ...visitor(page, hasTouch), page }
      const authorAsked = await watch(page)
      await author.open(site.url + '?v=build')
      await expect(page.locator('#count')).toHaveText('変えた所 63 マス')
      const words = await sentences(page)
      const authorsWorld = await author.world()
      await author.press('作品')
      await author.choose('＋ いまの建物を作品にする')
      await page.getByLabel('題名').fill('灯台の宿')
      await page.getByLabel('なまえ').fill('みなと')
      await page.getByLabel('ひとこと').fill('暖炉のそばがあたたかいよ')
      await author.choose('この端末に残す')
      await author.choose('みんなの棚に出す')
      await author.fits('pass phrase')
      await shot(author, '21-pass-phrase')
      await page.getByLabel('合言葉').fill('ちがう言葉')
      await author.choose('棚に出す')
      await expect(author.works.getByRole('alert')).toHaveText(words.code)
      await author.fits('wrong pass phrase')
      await shot(author, '22-wrong-pass-phrase')
      await page.getByLabel('合言葉').fill(CODE)
      await author.choose('棚に出す')
      await expect(author.works.getByRole('status')).toContainText('棚に出しました')
      await author.fits('on the shelf')
      await shot(author, '23-on-the-shelf')
      const mine = await page.evaluate(() => kept[0])
      const link = await page.getByLabel('この作品のリンク').inputValue()
      expect(link).toBe(new URL('/?w=' + mine.id, site.url).href)
      const there = await site.call('GET', '/api/works/' + mine.id)
      expect(parseWork(there.json.work), 'the shelf holds the work the page kept').toEqual({ work: mine.work })
      await author.choose('コピー')
      await expect(author.works.getByRole('status')).toHaveText(/^リンクを(コピーしました。|えらびました。)/)
      const saving = page.waitForEvent('download')
      await author.choose('ファイルに保存')
      const file = require('node:fs').readFileSync(await (await saving).path(), 'utf8')
      expect(JSON.parse(file), 'the file is the work and nothing else').toEqual(mine.work)

      // ---- A guest on another device opens the link, plays, and sends the record.
      const context = await browser.newContext({ ...screen, locale: 'ja-JP' })
      const guestPage = await context.newPage()
      const guest = { ...visitor(guestPage, hasTouch), page: guestPage }
      const guestAsked = await watch(guestPage)
      await guest.open(link)
      await expect(guestPage.locator('#worksTitle')).toHaveText('灯台の宿')
      await expect(guest.works).toContainText('みなと さん・宿屋')
      await expect(guest.works).toContainText('暖炉のそばがあたたかいよ')
      await guest.fits('a work from a link')
      await shot(guest, '24-from-a-link')
      await guest.choose('あそぶ')
      await guest.walkIn()
      for (let taps = 0; !(await guest.towardsGoal()); taps++) expect(taps).toBeLessThan(6)
      await expect(guestPage.locator('#worksTitle')).toHaveText('クリア！')
      await guest.fits('result, to be sent')
      await shot(guest, '25-result')
      const play = await guestPage.evaluate(() => playing.result.play)
      const again = guest.works.getByRole('button', { name: 'もう一度あそぶ', exact: true })
      const next = await again.boundingBox()
      await guest.choose('歩いた記録を棚に送る')
      await guest.choose('送る')
      await expect(guest.works.getByRole('status')).toContainText('送りました')
      expect(await again.boundingBox(), 'the next button does not come under the finger that sent it').toEqual(next)
      await guest.fits('result, sent')
      await shot(guest, '26-result-sent')
      const walks = await site.call('GET', '/api/works/' + mine.id + '/plays')
      expect(
        walks.json.plays.map((row) => parsePlay(row, mine.work).play),
        'the shelf holds the play the page recorded',
      ).toEqual([play])
      await guest.choose('おわる')
      // The guest was looking at the whole region, not editing: that is where they are again.
      expect(await guestPage.evaluate(() => [editing, draft.size, past.length])).toEqual([false, 0, 0])
      await guest.choose('みんなの歩き方を見る')
      await expect(guest.works).toContainText('1 回分の記録・そのうちクリア 1 回')
      await guest.fits('walks from the shelf')
      await shot(guest, '27-walks')

      // ---- The guest finds the work on the shelf, puts it in their world, changes it, and posts that.
      await guest.choose('もどる')
      await guest.choose('もどる')
      await expect(guest.works.locator('.card')).toHaveCount(1)
      await guest.fits('the shelf')
      await shot(guest, '28-shelf')
      await guest.hit(guest.works.locator('.card'))
      await expect(guest.works).toContainText('送られた記録 1 回分・そのうちクリア 1 回')
      await guest.choose('自分のワールドに置く')
      const { site: place, frame } = await guest.roomForStamp()
      await guest.putDown(place)
      await expect(guestPage.locator('#count')).toHaveText('変えた所 63 マス')
      await guest.press('テーブル')
      const floor = await guestPage.evaluate(([left, top, w, h]) => {
        for (let z = top; z < top + h; z++)
          for (let x = left; x < left + w; x++) if (partAt(cell(x, z)) === FLOOR) return cell(x, z)
        return null
      }, frame)
      await guest.lookDownOn(floor)
      await guest.pressCell(floor)
      expect(await guestPage.evaluate((i) => partAt(i) === TABLE, floor)).toBe(true)
      await guest.press('作品')
      await guest.choose('じぶんの作品')
      await guest.choose('＋ いまの建物を作品にする')
      await expect(guest.works).toContainText('「灯台の宿」をもとにした作品として残ります。')
      await guest.fits('a work made of another')
      await shot(guest, '29-built-on')
      await guestPage.getByLabel('題名').fill('テーブルの多い宿')
      await guestPage.getByLabel('なまえ').fill('うみ')
      await guest.choose('この端末に残す')
      await guest.choose('みんなの棚に出す')
      await guestPage.getByLabel('合言葉').fill(CODE)
      await guest.choose('棚に出す')
      await expect(guest.works.getByRole('status')).toContainText('棚に出しました')
      const theirs = await guestPage.evaluate(() => kept[0])
      expect(theirs.work.parent, 'the new work names the one it came from').toBe(mine.id)
      const child = await site.call('GET', '/api/works/' + theirs.id)
      expect([child.json.work.parent, child.json.work.parentTitle]).toEqual([mine.id, '灯台の宿'])
      await guest.choose('もどる')
      await guest.choose('みんなの棚')
      await expect(guest.works.locator('.card')).toHaveCount(2)
      await guest.hit(guest.works.locator('.card').first())
      await expect(guest.works).toContainText('「灯台の宿」をもとに作られました')
      await guest.fits('a work on the shelf that names its origin')
      await shot(guest, '30-names-its-origin')

      // ---- The author sees how the guest walked, and takes the work off the shelf.
      await author.choose('みんなの歩き方を見る')
      await expect(author.works).toContainText('1 回分の記録・そのうちクリア 1 回')
      await author.choose('もどる')
      await author.choose('棚からおろす')
      await author.fits('take it off the shelf?')
      await shot(author, '31-off-the-shelf')
      await author.choose('おろす')
      await expect(author.works.getByRole('status')).toContainText('棚からおろしました')
      expect((await site.call('GET', '/api/works/' + mine.id)).status).toBe(404)
      expect(await page.evaluate(() => [kept[0].id, kept[0].key, kept[0].work.title])).toEqual([null, null, '灯台の宿'])
      await guestPage.goto(link)
      await expect(guest.works).toContainText(words.missing)
      await guest.fits('a link to a work that is gone')
      await shot(guest, '32-gone')

      expect(await author.world(), "the shelf changed nothing in the author's world").toEqual(authorsWorld)

      // ---- What went over the network, and what stayed on each device.
      expect(await nothingIdentifying(page, authorAsked, { key: mine.key })).toEqual([
        'POST /api/works',
        'POST /api/works',
        'GET /api/works/:id/plays',
        'DELETE /api/works/:id',
      ])
      const guestCalls = await nothingIdentifying(guestPage, guestAsked, { key: theirs.key })
      expect(guestCalls.slice(0, 3)).toEqual([
        'GET /api/works/:id',
        'POST /api/works/:id/plays',
        'GET /api/works/:id/plays',
      ])
      await context.close()
    })
  })
}

test.describe('on any screen', () => {
  test.use({ viewport: { width: 1280, height: 800 } })

  test('I: the site serves the page under its policy, and the page needs nothing the policy refuses', async ({
    page,
  }) => {
    const v = visitor(page, false)
    const answer = await fetch(site.url)
    const policy = answer.headers.get('content-security-policy')
    expect(policy).toContain("default-src 'none'")
    expect(policy).toContain("script-src 'self'")
    expect(policy).toContain("connect-src 'self'")
    expect(policy).not.toMatch(/unsafe|https?:|\*/)
    const asked = await watch(page)
    const { plain } = await samples()
    for (const start of ['', '?v=sandbox', '?v=build']) {
      await v.open(site.url + start)
      await expect(page.locator('#modes')).toBeVisible({ visible: start !== '' })
    }
    // Every screen of the works dialog, and a play, under the policy.
    await v.press('作品')
    await v.choose('＋ いまの建物を作品にする')
    await page.getByLabel('題名').fill('宿')
    await page.getByLabel('なまえ').fill('みなと')
    await v.choose('この端末に残す')
    await v.choose('みんなの棚に出す')
    await v.choose('もどる')
    expect(await v.readFile(plain())).toBe('detail')
    await v.choose('あそぶ')
    await v.walkIn()
    for (let taps = 0; !(await v.towardsGoal()); taps++) expect(taps).toBeLessThan(6)
    await v.choose('おわる')
    await v.choose('みんなの歩き方を見る')
    await v.choose('もどる')
    await v.choose('自分のワールドに置く')
    await v.press('向きを変える')
    await v.press('作品')
    await v.choose('みんなの棚')
    await expect(v.works).toContainText('棚には、まだ作品がありません。')
    await nothingIdentifying(page, asked)
  })

  test('A, D: what the shelf holds loads in the page, and what the page posts the shelf judges by the same rules', async ({
    page,
  }) => {
    test.setTimeout(240_000)
    const v = visitor(page, false)
    const { random, work, play } = await samples()
    const { parseWork, parsePlay, unreachable } = await rules()
    // ---- Shelf → page: works other visitors posted, two pages of them, with every kind of text.
    const there = []
    for (let n = 0; there.length < 34; n++) {
      const sample = work(random(seed + 500 + n))
      const read = parseWork(JSON.parse(JSON.stringify(sample)))
      const answer = await site.call('POST', '/api/works', { work: sample, code: CODE })
      if (!read.work) {
        // Text the shared rule refuses: the shelf refuses it by the same rule.
        expect(answer.status, `work ${n} (SEED=${seed})`).toBe(400)
        continue
      }
      expect(answer.status, `work ${n} (SEED=${seed})`).toBe(unreachable(read.work).length ? 422 : 201)
      if (answer.status === 201) there.unshift({ id: answer.json.id, work: read.work })
    }
    await v.open(site.url + '?v=sandbox')
    await v.press('作品')
    await v.choose('みんなの棚')
    await expect(v.works.locator('.card')).toHaveCount(30)
    // Reading on from the end of the list keeps the visitor's place in it.
    const last = v.works.locator('.card').nth(29)
    await last.scrollIntoViewIfNeeded()
    const place = (await last.boundingBox()).y
    await v.choose('もっと見る')
    await expect(v.works.locator('.card')).toHaveCount(34)
    expect(Math.abs((await last.boundingBox()).y - place), 'the card that was being read stays put').toBeLessThan(2)
    // Every work of the shelf is listed, newest first, by its title and who made it.
    expect(await v.works.locator('.card strong').allTextContents(), `SEED=${seed}`).toEqual(
      there.map(({ work: w }) => w.title),
    )
    expect(await page.evaluate(() => document.querySelectorAll('#works :is(img, script, b, iframe)').length)).toBe(0)
    for (const { id, work: w } of there.slice(0, 3)) {
      await page.goto(site.url + '?w=' + id)
      await expect.poll(() => page.evaluate(() => shown?.name)).toBe('detail')
      expect(await page.evaluate(() => JSON.stringify(shown.source.work)), `SEED=${seed}`).toBe(JSON.stringify(w))
      expect(await page.evaluate(() => document.querySelectorAll('#works :is(img, script, b, iframe)').length)).toBe(0)
    }
    // ---- Shelf → page: play records other visitors sent.
    const [{ id, work: played }] = there
    const walks = []
    for (let n = 0; n < 12; n++) {
      const record = play(random(seed + 700 + n), played)
      expect((await site.call('POST', '/api/works/' + id + '/plays', { play: record })).status).toBe(201)
      walks.unshift(parsePlay(record, played).play)
    }
    await page.goto(site.url + '?w=' + id)
    await v.choose('みんなの歩き方を見る')
    await expect(v.works).toContainText('12 回分の記録')
    expect(await page.evaluate(() => JSON.stringify(shown.plays)), `SEED=${seed}`).toBe(JSON.stringify(walks))

    // ---- Page → shelf: works read from files, posted with the page's own button.
    for (let n = 0; n < 10; n++) {
      // Files the page refuses are the subject of studio.spec; here, the next case the rule accepts.
      let sample, read
      for (let k = 600 + n; !read?.work; k += 1000) {
        sample = work(random(seed + k))
        read = parseWork(JSON.parse(JSON.stringify(sample)))
      }
      const lost = unreachable(read.work)
      const said = `post ${n} (SEED=${seed}) ${JSON.stringify(sample)}`
      expect(await v.readFile(sample), said).toBe('detail')
      await v.choose('みんなの棚に出す')
      await page.getByLabel('合言葉').fill(CODE)
      await v.choose('棚に出す')
      if (lost.length) {
        const sentence = await page.evaluate((goals) => shelfWords({ problem: 'unreachable', goals }), lost)
        await expect(v.works.getByRole('alert'), said).toHaveText(sentence)
        expect(await page.evaluate(() => kept[0].id), said).toBeNull()
      } else {
        await expect(v.works.getByRole('status'), said).toContainText('棚に出しました')
        const kept = await page.evaluate(() => JSON.stringify(kept[0]))
        const stored = await site.call('GET', '/api/works/' + JSON.parse(kept).id)
        expect(JSON.stringify(parseWork(stored.json.work).work), said).toBe(JSON.stringify(read.work))
        expect(JSON.stringify(JSON.parse(kept).work), said).toBe(JSON.stringify(read.work))
      }
      await page.evaluate(() => dropWork(kept[0]))
    }
  })

  test('C: each way the shelf says no is told in its own sentence, and the work stays on the device', async ({
    page,
  }) => {
    test.setTimeout(120_000)
    const v = visitor(page, false)
    const { plain } = await samples()
    const { WORKS_PER_DAY, PLAYS_PER_DAY } = await import('../site/limits.mjs')
    await v.open(site.url + '?v=sandbox')
    const words = await sentences(page)
    const told = []
    const post = async (code = CODE) => {
      await v.choose('みんなの棚に出す')
      await page.getByLabel('合言葉').fill(code)
      await v.choose('棚に出す')
    }
    const refused = async (sentence) => {
      await expect(v.works.getByRole('alert')).toHaveText(sentence)
      told.push(sentence)
      expect(await page.evaluate(() => [kept.length, kept[0].id])).toEqual([1, null])
      await v.choose('もどる')
    }
    expect(await v.readFile(plain())).toBe('detail')

    await post('まちがい')
    await refused(words.code)

    await site.run("INSERT INTO usage (day, kind, used) VALUES (?1, 'works', ?2)", today(), WORKS_PER_DAY)
    await post()
    await refused(words.busy)
    await site.empty()

    await page.route('**/api/works', (route) =>
      route.fulfill({ status: 400, contentType: 'application/json', body: '{"error":"invalid","detail":"rows"}' }),
    )
    await post()
    await refused(words.invalid)
    await page.unroute('**/api/works')

    await page.route('**/api/works', (route) =>
      route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"server"}' }),
    )
    await post()
    await refused(words.unsure)
    await page.unroute('**/api/works')

    // No connection: the shelf says so at once, and the visitor's own works go on working.
    await page.route('**/api/**', (route) => route.abort())
    // The page wants to see first whether the work is there by now, and cannot.
    await post()
    await refused(words.offline)
    await v.choose('もどる')
    await v.choose('みんなの棚')
    await expect(v.works.getByRole('alert')).toHaveText(words.offline)
    await v.choose('じぶんの作品')
    await v.hit(v.works.locator('.card'))
    await v.choose('あそぶ')
    await v.walkIn()
    for (let taps = 0; !(await v.towardsGoal()); taps++) expect(taps).toBeLessThan(6)
    await v.choose('おわる')
    await v.choose('みんなの歩き方を見る')
    await expect(v.works).toContainText('1 回分の記録・そのうちクリア 1 回')
    await v.choose('もどる')
    await v.choose('もどる')
    await v.choose('みんなの棚')
    // The shelf is asked as soon as its list is opened: its answer is on screen before the network is back.
    await expect(v.works.getByRole('alert')).toHaveText(words.offline)
    await page.unroute('**/api/**')
    await v.choose('もう一度ためす')
    await expect(v.works).toContainText('棚には、まだ作品がありません。')
    await v.choose('じぶんの作品')
    await v.hit(v.works.locator('.card'))

    // On the shelf now. A play record on a day that is full, and a key that is not the author's.
    await post()
    await expect(v.works.getByRole('status')).toContainText('棚に出しました')
    await site.run("INSERT INTO usage (day, kind, used) VALUES (?1, 'plays', ?2)", today(), PLAYS_PER_DAY)
    await v.choose('あそぶ')
    await v.hit(page.locator('#playQuit'))
    await v.choose('やめる')
    await v.choose('歩いた記録を棚に送る')
    await v.choose('送る')
    await expect(v.works.getByRole('alert')).toHaveText(words.busy)
    await v.choose('おわる')
    await page.evaluate(() => {
      kept[0].key = 'f'.repeat(64)
    })
    await v.choose('棚からおろす')
    await v.choose('おろす')
    await expect(v.works.getByRole('alert')).toHaveText(words.key)
    told.push(words.key)
    expect(await page.evaluate(() => typeof kept[0].id)).toBe('string')

    await page.goto(site.url + '?w=zzzzzzzz')
    await expect(v.works).toContainText(words.missing)
    told.push(words.missing)
    await page.goto(site.url + '?w=' + encodeURIComponent('../../<b>'))
    await expect(v.works).toContainText(words.missing)

    // A shelf that takes no new works: a site without the pass phrase set.
    const { startSite } = await import('./studio-site.mjs')
    const closed = await startSite({})
    try {
      await v.open(closed.url + '?v=sandbox')
      expect(await v.readFile(plain())).toBe('detail')
      await post('なんでも')
      await refused(words.closed)
    } finally {
      await closed.close()
    }
    expect(new Set(told).size, 'each refusal has its own sentence').toBe(told.length)
  })

  test('C1: a work the shelf took can be taken down from this device, whatever was done while the answer was on its way', async ({
    page,
  }) => {
    test.setTimeout(300_000)
    const v = visitor(page, false)
    const { plain } = await samples()
    await v.open(site.url + '?v=build')
    const words = await sentences(page)
    const back = () => v.choose('もどる')
    const close = () => v.hit(page.locator('#worksClose'))
    // What a visitor may do while the shelf has not answered yet, and what brings them back to
    // the works dialog afterwards.
    const WHILE = {
      'waiting on the same screen': [() => null, () => null],
      'going back': [back, () => null],
      'going back to the list': [() => back().then(back), () => null],
      'looking at the shelf': [
        () =>
          back()
            .then(back)
            .then(() => v.choose('みんなの棚')),
        () => v.choose('じぶんの作品'),
      ],
      'closing the dialog': [close, () => v.press('作品')],
      'switching mode': [() => close().then(() => v.press('高さ')), () => v.press('作品')],
      'starting a play': [
        () => back().then(() => v.choose('あそぶ')),
        async () => {
          await v.hit(page.locator('#playQuit'))
          await v.choose('やめる')
          await v.choose('おわる')
        },
      ],
      'putting it down in the world': [
        () => back().then(() => v.choose('自分のワールドに置く')),
        async () => {
          await v.press('ここに置く')
          await v.press('作品')
        },
      ],
      'reading another work from a file': [
        async () => expect(await v.readFile(plain({ title: 'べつの作品' }))).toBe('detail'),
        back,
      ],
      'posting another work': [
        async () => {
          expect(await v.readFile(plain({ title: 'べつの作品' }))).toBe('detail')
          await v.choose('みんなの棚に出す')
          await page.getByLabel('合言葉').fill(CODE)
          await v.choose('棚に出す')
        },
        async () => {
          await expect(page.locator('#worksTitle')).toHaveText('べつの作品')
          await back()
        },
      ],
    }
    const roll = dice(800)
    const ways = Object.keys(WHILE).toSorted(() => roll() - 0.5)
    for (const [n, way] of ways.entries()) {
      // Now and then the shelf says no: that answer, too, reaches the visitor wherever they went.
      const refused = roll() < 0.25
      const title = 'たなの宿' + n
      const said = `${way}, ${refused ? 'refused' : 'taken'} (SEED=${seed})`
      await site.empty()
      await page.evaluate(() => localStorage.clear())
      await page.reload()
      await expect(page.locator('#load')).toBeHidden()
      expect(await v.readFile(plain({ title })), said).toBe('detail')
      await v.choose('みんなの棚に出す')
      await page.getByLabel('合言葉').fill(refused ? 'ちがう言葉' : CODE)
      const posts = await hold(page, '**/api/works', 'POST')
      await v.choose('棚に出す')
      await expect.poll(posts.asked, said).toBe(1)
      const [during, after] = WHILE[way]
      await during()
      await posts.release()
      // Whatever is on screen: the device has the key as soon as the shelf has the work.
      const both = way === 'posting another work'
      await expect
        .poll(onShelf, said)
        .toEqual(refused ? (both ? ['べつの作品'] : []) : [...(both ? ['べつの作品'] : []), title])
      await expect
        .poll(async () => (await keptWorks(page)).find((work) => work[0] === title), said + ': what the device keeps')
        .toEqual([title, !refused, !refused])
      // At the work, there already or back at it, the visitor is told what became of it.
      await after()
      const heading = await page.locator('#worksTitle').textContent()
      if (![title, '棚に出す'].includes(heading)) await v.hit(v.works.locator('.card', { hasText: title }))
      if (refused) {
        await expect(v.works.getByRole('alert'), said).toHaveText(words.code)
        if (heading === '棚に出す') await back()
        await expect(v.works.getByRole('button', { name: 'みんなの棚に出す' }), said).toBeVisible()
        continue
      }
      await expect(page.locator('#worksTitle'), said).toHaveText(title)
      await expect(v.works.getByRole('status'), said).toContainText('棚に出しました')
      await v.choose('棚からおろす')
      await v.choose('おろす')
      await expect(v.works.getByRole('status'), said).toContainText('棚からおろしました')
      expect(await onShelf(), said + ': taken down').toEqual(both ? ['べつの作品'] : [])
    }
  })

  test('C1: an answer that comes just as the works are closed does not open them again', async ({ page }) => {
    const v = visitor(page, false)
    const { plain } = await samples()
    await v.open(site.url + '?v=build')
    for (const code of [CODE, 'ちがう言葉']) {
      await site.empty()
      await page.evaluate(() => localStorage.clear())
      expect(await v.readFile(plain())).toBe('detail')
      await v.choose('みんなの棚に出す')
      await page.getByLabel('合言葉').fill(code)
      const posts = await hold(page, '**/api/works', 'POST')
      await v.choose('棚に出す')
      await expect.poll(posts.asked).toBe(1)
      // A browser says that a dialog was closed a moment after it was. Here that moment lasts.
      await page.evaluate(() => {
        addEventListener('close', (e) => e.stopImmediatePropagation(), { capture: true, once: true })
        document.getElementById('worksClose').click()
      })
      const answered = page.waitForResponse('**/api/works')
      await posts.release()
      await answered
      await v.frame()
      await expect(page.locator('#works'), 'after ' + code).toBeHidden()
      await page.reload()
      await expect(page.locator('#load')).toBeHidden()
    }
  })

  test('C4: a work looks the same and saves the same file, whichever way it was opened', async ({ page }) => {
    test.setTimeout(240_000)
    const v = visitor(page, false)
    const { random, work } = await samples()
    const { parseWork, unreachable } = await rules()
    // Works other visitors posted, each with something to say.
    const there = []
    for (let n = 0; there.length < 4; n++) {
      const sample = { ...work(random(seed + 820 + n)), note: 'ひとこと' + n + '：暖炉のそばがあたたかいよ' }
      const read = parseWork(JSON.parse(JSON.stringify(sample)))
      if (!read.work || unreachable(read.work).length) continue
      const answer = await site.call('POST', '/api/works', { work: sample, code: CODE })
      expect(answer.status, `work ${n} (SEED=${seed})`).toBe(201)
      there.unshift({ id: answer.json.id, work: read.work })
    }
    await v.open(site.url + '?v=sandbox')
    // What a visitor sees of the work in front of them, and the file they get of it.
    const seen = async () => {
      await expect.poll(() => page.evaluate(() => shown?.name)).toBe('detail')
      const looks = await page.evaluate(() => ({
        title: document.getElementById('worksTitle').textContent,
        // How often it was played is the shelf's to say, and changes: everything else is the work.
        facts: [...document.querySelectorAll('#works .about p')]
          .map((p) => p.textContent)
          .filter((text) => !text.startsWith('送られた記録')),
        note: document.querySelector('#works .note')?.textContent ?? null,
        plan: document.querySelector('#works .about canvas').toDataURL(),
      }))
      const saving = page.waitForEvent('download')
      await v.choose('ファイルに保存')
      const file = JSON.parse(require('node:fs').readFileSync(await (await saving).path(), 'utf8'))
      return { looks, file }
    }
    for (const [n, { id, work: w }] of there.entries()) {
      const said = `work ${n} (SEED=${seed}) ${JSON.stringify(w)}`
      await page.goto(site.url + '?w=' + id)
      const linked = await seen()
      expect(linked.file, said + ': the file from a link').toEqual(w)
      expect(linked.looks.note, said + ': what its maker said is shown').toBe(w.note)
      // From the list of the shelf.
      await v.choose('もどる')
      await v.choose('みんなの棚')
      await v.hit(v.works.locator('.card').nth(n))
      const listed = await seen()
      expect(listed, said + ': from the list of the shelf').toEqual(linked)
      // Kept on the device from that file, and opened there.
      expect(await v.readFile(listed.file), said).toBe('detail')
      expect(await seen(), said + ': from the device').toEqual(linked)
      await page.evaluate(() => dropWork(kept[0]))
    }
  })

  test('C8: before a work on the shelf can no longer be taken down from here, the page says so', async ({
    page,
    browser,
  }) => {
    test.setTimeout(240_000)
    const v = visitor(page, false)
    const { plain } = await samples()
    await v.open(site.url + '?v=sandbox')
    const words = await page.evaluate(() => ({ ...SHELF_WORDS, ...KEEP_WORDS }))
    const post = async () => {
      await v.choose('みんなの棚に出す')
      await page.getByLabel('合言葉').fill(CODE)
      await v.choose('棚に出す')
    }
    const question = v.works.locator('.sure p')
    expect(await v.readFile(plain({ title: 'みなとの宿' }))).toBe('detail')
    // Not on the shelf: deleting it loses the work, and nothing else.
    await v.choose('この端末から消す')
    await expect(question).toHaveText('消しても、このページを閉じるまではもどせます。消す？')
    await v.choose('やめておく')
    // Before it goes up: who can take it down, and who will see it.
    await v.choose('みんなの棚に出す')
    await expect(v.works).toContainText('自分で棚からおろせるのは、出したときと同じ端末の、同じブラウザからだけです。')
    await expect(v.works).toContainText('題名・なまえ・ひとことも、みんなに見えます。')

    // A device that is full has no room for the key: the work does not go up at all.
    const asked = []
    page.on('request', (request) => asked.push(request.method() + ' ' + new URL(request.url()).pathname))
    const makeRoom = await fillStorage(page)
    await page.getByLabel('合言葉').fill(CODE)
    await v.choose('棚に出す')
    await expect(v.works.getByRole('alert')).toHaveText(words.shelf)
    await expect(page.getByLabel('合言葉'), 'what was typed stays').toHaveValue(CODE)
    expect(asked, 'the shelf was not asked').toEqual([])
    expect(await onShelf()).toEqual([])
    await makeRoom()
    // The device fills up while the shelf answers: the page says what that means, and what to do
    // now. The work can still be taken down from this page.
    const posts = await hold(page, '**/api/works', 'POST')
    await v.choose('棚に出す')
    await expect.poll(posts.asked).toBe(1)
    await fillStorage(page)
    await posts.release()
    await expect(v.works.getByRole('alert')).toHaveText(words.key)
    expect(await onShelf()).toEqual(['みなとの宿'])
    await v.choose('棚からおろす')
    await v.choose('おろす')
    await expect.poll(onShelf).toEqual([])
    await makeRoom()
    await expect(v.works.getByRole('button', { name: 'みんなの棚に出す' })).toBeVisible()

    // On the shelf: taking it down says what stays with others; deleting it says the shelf keeps it.
    await post()
    await expect(v.works.getByRole('status')).toContainText('棚に出しました')
    await v.choose('棚からおろす')
    await expect(question).toHaveText(
      '棚からおろすと、棚では見られなくなり、送られた記録も消えます。もう自分のワールドに置いた人や、ファイルに保存した人の手もとには残ります。おろす？',
    )
    await v.choose('やめておく')
    await v.choose('この端末から消す')
    await expect(question).toHaveText(
      'この作品は、棚に出してあります。この端末から消してページを閉じると、棚には残ったまま、自分ではおろせなくなります。おろしたいときは、先に「棚からおろす」をおしてね。それでも消す？',
    )
    await v.choose('やめておく')
    expect(await keptWorks(page), 'still here, with its key').toEqual([['みなとの宿', true, true]])
    // What the sentence says is what happens.
    await v.choose('この端末から消す')
    await v.choose('消す')
    await expect(v.works.getByRole('alert')).toHaveText(
      '「みなとの宿」をこの端末から消しました。みんなの棚には残っています。',
    )
    expect(await keptWorks(page)).toEqual([])
    expect(await onShelf(), 'the shelf keeps it').toEqual(['みなとの宿'])

    // A browser that keeps nothing: said before the work goes up.
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'ja-JP' })
    const forgetful = await context.newPage()
    await forgetful.addInitScript(() => {
      Storage.prototype.getItem = () => {
        throw new DOMException('denied', 'SecurityError')
      }
    })
    const w = visitor(forgetful, false)
    await w.open(site.url + '?v=sandbox')
    expect(await w.readFile(plain({ title: 'わすれる宿' }))).toBe('detail')
    await w.choose('みんなの棚に出す')
    await expect(w.works).toContainText(
      'このブラウザは作品をおぼえておけないので、このページを閉じると、自分では棚からおろせなくなります。',
    )
    await context.close()
  })

  test('C2: a work posted on one page of a device can be taken down on another, and neither loses a key', async ({
    context,
  }) => {
    test.setTimeout(120_000)
    const { plain } = await samples()
    const open = async () => {
      const page = await context.newPage()
      const v = { ...visitor(page, false), page }
      await v.open(site.url + '?v=sandbox')
      return v
    }
    // Both pages are open before either does anything.
    const a = await open()
    const b = await open()
    await b.press('作品')
    expect(await a.readFile(plain({ title: 'Aの宿' }))).toBe('detail')
    await a.choose('みんなの棚に出す')
    await a.page.getByLabel('合言葉').fill(CODE)
    await a.choose('棚に出す')
    await expect(a.works.getByRole('status')).toContainText('棚に出しました')
    // The other page keeps a work of its own, and posts it.
    expect(await b.readFile(plain({ title: 'Bの宿' }))).toBe('detail')
    await b.choose('みんなの棚に出す')
    await b.page.getByLabel('合言葉').fill(CODE)
    await b.choose('棚に出す')
    await expect(b.works.getByRole('status')).toContainText('棚に出しました')
    expect(await keptWorks(a.page), 'the device has both works, each with its key').toEqual([
      ['Bの宿', true, true],
      ['Aの宿', true, true],
    ])
    // Each is taken down from the page that did not post it.
    for (const [v, title, left] of [
      [b, 'Aの宿', ['Bの宿']],
      [a, 'Bの宿', []],
    ]) {
      await v.choose('もどる')
      await v.hit(v.works.locator('.card', { hasText: title }))
      await v.choose('棚からおろす')
      await v.choose('おろす')
      await expect(v.works.getByRole('status'), title).toContainText('棚からおろしました')
      expect(await onShelf(), title).toEqual(left)
    }
    expect(await keptWorks(b.page)).toEqual([
      ['Bの宿', false, false],
      ['Aの宿', false, false],
    ])
  })

  test("C: an answer that is not the shelf's own is told in a sentence that is true, wherever it comes", async ({
    page,
  }) => {
    test.setTimeout(240_000)
    const v = visitor(page, false)
    const { plain } = await samples()
    await v.open(site.url + '?v=sandbox')
    const words = await sentences(page)
    // What stands in for the shelf's answer, and what the visitor is told.
    const HTML = '<!doctype html><title>429</title><p>Too many requests'
    const ANSWERS = [
      [200, 'null', 'other'],
      [200, '[]', 'other'],
      [200, '7', 'other'],
      [200, '"works"', 'other'],
      [200, '', 'other'],
      [200, HTML, 'other'],
      [200, '{"works":null,"work":null,"plays":7}', 'other'],
      [404, 'null', 'other'],
      [503, HTML, 'other'],
      [429, HTML, 'busy'],
      [429, '{"error":"busy"}', 'busy'],
      [429, 'null', 'busy'],
    ]
    const answerWith = (address, [status, body]) =>
      page.route(address, (route) => route.fulfill({ status, contentType: 'text/html', body }))
    const posted = await site.call('POST', '/api/works', { work: plain({ title: '棚の宿' }), code: CODE })
    const { id } = posted.json
    const roll = dice(830)
    for (const [n, answer] of ANSWERS.entries()) {
      const said = `${answer[0]} ${answer[1].slice(0, 20)} (SEED=${seed})`
      const sentence = words[answer[2]]
      const waiting = v.works.getByText('読みこんでいます')
      // The list of the shelf.
      await page.goto(site.url + '?v=sandbox')
      await expect(page.locator('#load')).toBeHidden()
      await answerWith('**/api/works', answer)
      await v.press('作品')
      await v.choose('みんなの棚')
      await expect(v.works.getByRole('alert'), said + ': the list').toHaveText(sentence)
      await expect(waiting, said + ': the list').toHaveCount(0)
      await page.unroute('**/api/works')
      // A link to a work.
      await answerWith('**/api/works/' + id, answer)
      await page.goto(site.url + '?w=' + id)
      await expect(v.works, said + ': a link').toContainText(sentence)
      await expect(waiting, said + ': a link').toHaveCount(0)
      await page.unroute('**/api/works/' + id)
      // How others walked: without an answer nothing is said about there being no walks.
      await page.goto(site.url + '?w=' + id)
      await expect(page.locator('#worksTitle')).toHaveText('棚の宿')
      await answerWith('**/api/works/*/plays', answer)
      await v.choose('みんなの歩き方を見る')
      await expect(v.works.getByRole('alert'), said + ': walks').toHaveText(sentence)
      await expect(waiting, said + ': walks').toHaveCount(0)
      await expect(v.works, said + ': walks').not.toContainText('まだ歩いた記録がありません')
      // Sending a walk, with one of the answers.
      // An answer that says yes in the shelf's own way is taken as a yes.
      if ((roll() < 0.4 || n === 0) && !(answer[0] === 200 && answer[1].startsWith('{'))) {
        await v.choose('もどる')
        await v.choose('あそぶ')
        await v.hit(page.locator('#playQuit'))
        await v.choose('やめる')
        await v.choose('歩いた記録を棚に送る')
        await v.choose('送る')
        await expect(v.works.getByRole('alert'), said + ': sending a walk').toHaveText(
          answer[2] === 'other' ? words.resend : sentence,
        )
        await expect(v.works, said + ': sending a walk').not.toContainText('送りました')
      }
      await page.unroute('**/api/works/*/plays')
    }
    // A work of the device whose walks the shelf does not give: those of the device are shown, and said to be only those.
    await page.goto(site.url + '?v=sandbox')
    await expect(page.locator('#load')).toBeHidden()
    expect(await v.readFile(plain({ title: 'じぶんの宿' }))).toBe('detail')
    await v.choose('みんなの棚に出す')
    await page.getByLabel('合言葉').fill(CODE)
    await v.choose('棚に出す')
    await expect(v.works.getByRole('status')).toContainText('棚に出しました')
    await v.choose('あそぶ')
    await v.hit(page.locator('#playQuit'))
    await v.choose('やめる')
    await v.choose('おわる')
    await page.route('**/api/works/*/plays', (route) => route.abort())
    await v.choose('みんなの歩き方を見る')
    await expect(v.works.getByRole('alert')).toHaveText(words.offline)
    await expect(v.works).toContainText('この端末にある記録だけを出しています。')
    await expect(v.works).toContainText('1 回分の記録')
    await expect(v.works).not.toContainText('まだ歩いた記録がありません')
  })

  test('the key a keyboard calls "send" sends the pass phrase, once, and not while a word is being chosen', async ({
    page,
  }) => {
    const v = visitor(page, false)
    const { plain } = await samples()
    await v.open(site.url + '?v=sandbox')
    const posts = []
    page.on('request', (request) => request.method() === 'POST' && posts.push(new URL(request.url()).pathname))
    expect(await v.readFile(plain())).toBe('detail')
    await v.choose('みんなの棚に出す')
    const field = page.getByLabel('合言葉')
    await expect(field).toHaveAttribute('enterkeyhint', 'send')
    await field.focus()
    await page.keyboard.type(CODE)
    // While a word is being chosen the key chooses the word. Some browsers send that press as
    // key 229, after the choosing has ended.
    for (const during of [{ isComposing: true }, { keyCode: 229 }])
      await field.evaluate(
        (node, more) => node.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, ...more })),
        during,
      )
    await expect(page.locator('#worksTitle')).toHaveText('棚に出す')
    expect(posts, 'nothing was sent').toEqual([])
    // Pressed, and pressed again before the answer is there.
    const held = await hold(page, '**/api/works', 'POST')
    await page.keyboard.press('Enter')
    await page.keyboard.press('Enter')
    await expect.poll(held.asked).toBe(1)
    await held.release()
    await expect(v.works.getByRole('status')).toContainText('棚に出しました')
    expect(posts, 'sent once').toEqual(['/api/works'])
    expect(await onShelf()).toEqual(['灯台の宿'])
  })

  test('C7: on the site, a page opens as its address names it, whatever was kept from before', async ({ page }) => {
    test.setTimeout(120_000)
    const v = visitor(page, false)
    const OPENS = { '': null, '?v=sandbox': '地面', '?v=build': '建物' }
    const roll = dice(840)
    for (const [first, left] of [
      ['?v=sandbox', '高さ'],
      ['?v=build', '地面'],
      ['?v=sandbox', '建物'],
    ]) {
      // An earlier visit that left something made, in some mode.
      await v.open(site.url + first)
      await v.press('高さ')
      await v.press('高くする')
      await v.pressAt(...(await v.freeLand(roll)))
      await v.press(left)
      await v.saved()
      const world = await v.world()
      expect(world.heights.length, `raised (SEED=${seed})`).toBeGreaterThan(0)
      for (const address of Object.keys(OPENS).toSorted(() => roll() - 0.5)) {
        const said = `${address || 'no address'} after ${first} left in ${left} (SEED=${seed})`
        await page.goto(site.url + address)
        await expect(page.locator('#load')).toBeHidden()
        const mode = OPENS[address]
        await expect(page.locator('#modes'), said).toBeVisible({ visible: Boolean(mode) })
        if (mode) await expect(page.locator('#modes button[aria-pressed="true"]'), said).toHaveText(mode)
        else await expect(page.locator('#all'), said).toHaveAttribute('aria-pressed', 'true')
        expect((await v.world()).heights, said + ': what was made is there').toEqual(world.heights)
      }
      await page.evaluate(() => localStorage.clear())
    }
  })
})

// The screens that only the site has, on what a phone's own bars leave of its screen.
for (const [size, screen] of LAYOUT_SIZES.slice(SIZES.length)) {
  test.describe(size, () => {
    test.use(screen)

    test('the shelf: each answer and each question is seen at once, and a finger can use every control', async ({
      page,
      hasTouch,
    }) => {
      test.setTimeout(120_000)
      const v = visitor(page, hasTouch)
      const { plain } = await samples()
      await v.open(site.url + '?v=sandbox')
      const words = await sentences(page)
      expect(await v.readFile(plain())).toBe('detail')
      await v.choose('みんなの棚に出す')
      await v.fits('the pass phrase')
      await page.getByLabel('合言葉').fill('ちがう言葉')
      await v.choose('棚に出す')
      await expect(v.works.getByRole('alert')).toHaveText(words.code)
      await v.fits('a wrong pass phrase')
      await page.getByLabel('合言葉').fill(CODE)
      await v.choose('棚に出す')
      await expect(v.works.getByRole('status')).toContainText('棚に出しました')
      await v.fits('on the shelf')
      await v.choose('この端末から消す')
      await expect(v.works.locator('.sure')).toContainText('自分ではおろせなくなります')
      await v.fits('delete a work that is on the shelf?')
      await v.choose('やめておく')
      await v.choose('棚からおろす')
      await expect(v.works.locator('.sure')).toContainText('棚では見られなくなり、送られた記録も消えます')
      await v.fits('take it off the shelf?')
      await v.choose('やめておく')
      await v.choose('あそぶ')
      await v.hit(page.locator('#playQuit'))
      await v.choose('やめる')
      await v.fits('a walk to send')
      await page.route('**/api/works/*/plays', (route) => route.abort())
      await v.choose('歩いた記録を棚に送る')
      await v.choose('送る')
      await expect(v.works.getByRole('alert')).toHaveText(words.resend)
      await v.fits('a walk that could not be sent')
      await page.unroute('**/api/works/*/plays')
      await v.choose('歩いた記録を棚に送る')
      await v.choose('送る')
      await expect(v.works.getByRole('status')).toContainText('送りました')
      await v.fits('a walk that was sent')
      await v.choose('おわる')
      await v.choose('もどる')
      await v.choose('みんなの棚')
      await expect(v.works.locator('.card')).toHaveCount(1)
      await v.fits('the shelf')
    })
  })
}
