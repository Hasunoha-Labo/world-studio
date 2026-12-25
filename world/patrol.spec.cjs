// The look-through of the shelf from a phone (patrol.js), against the real Worker and a local D1: who can
// take what down, where the key is, and that no new work is passed over. The keys are made up here.
const { test, expect } = require('@playwright/test')
const { LAYOUT_SIZES, seed, dice, samples, visitor, leave, comeBack } = require('./studio-kit.cjs')
test.use({ channel: 'chrome' })
test.describe.configure({ mode: 'default' })

const CODE = 'みなとの合言葉'
const KEY = 'made-up-admin-key-0123456789abcdef'
let site, keyless
test.beforeAll(async () => {
  const { startSite } = await import('./studio-site.mjs')
  site = await startSite({ POST_CODE: CODE, ADMIN_KEY: KEY })
  keyless = await startSite({ POST_CODE: CODE })
})
test.afterAll(() => Promise.all([site.close(), keyless.close()]))
test.beforeEach(() => Promise.all([site.empty(), keyless.empty()]))

const post = async (work = {}, at = site) => {
  const { plain } = await samples()
  const { status, json } = await at.call('POST', '/api/works', { work: plain(work), code: CODE })
  expect(status).toBe(201)
  return json.id
}
const inOrder = (items, step) => items.reduce((before, item) => before.then(() => step(item)), Promise.resolve())
const titles = async (at = site) => (await at.call('GET', '/api/works')).json.works.map((row) => row.title)

// The steps of the member of staff.
function staff(page, touch) {
  const v = visitor(page, touch)
  const cards = v.works.locator('.card')
  const field = page.locator('#works input[type="password"]')
  return {
    ...v,
    cards,
    field,
    names: () => cards.locator('strong').allTextContents(),
    async start(url = site.url) {
      await v.open(url + '?v=patrol')
      await expect(v.works).not.toContainText('読みこんでいます')
    },
    async askFor(title) {
      await v.hit(cards.filter({ has: page.getByText(title, { exact: true }) }))
      await v.choose('棚からおろす')
    },
    async takeDown(title, key) {
      await this.askFor(title)
      await field.fill(key)
      await v.choose('おろす')
    },
  }
}

for (const [size, screen] of LAYOUT_SIZES) {
  test.describe(size, () => {
    test.use(screen)
    test('1: everything a visitor wrote is read, and one work is taken down with the key', async ({
      page,
      hasTouch,
    }) => {
      const s = staff(page, hasTouch)
      const long = { title: '塔'.repeat(20), author: '港'.repeat(10), note: '海'.repeat(80) }
      const parent = await post({ title: 'もとの宿' })
      await post({ ...long, parent })
      await post({ title: '<b>宿</b>', author: 'そら' })
      await s.start()
      expect(await s.names()).toEqual(['<b>宿</b>', long.title, 'もとの宿'])
      for (const text of Object.values(long)) await expect(s.cards.nth(1)).toContainText(text)
      await s.fits('the list')
      await s.hit(s.cards.nth(1))
      await expect(s.works.locator('.note')).toHaveText(long.note)
      await expect(s.works).toContainText('「もとの宿」をもとに')
      await s.fits('one work')
      await s.choose('棚からおろす')
      await expect(s.works.locator('.sure')).toContainText(long.title)
      await expect(s.works.locator('.sure')).toContainText(long.author)
      // Asked like the other questions whose answer cannot be taken back from here (press.spec.cjs).
      await expect(s.works.getByRole('button', { name: 'おろす', exact: true })).toHaveAttribute('data-final', '')
      await s.fits('take it down?')
      await s.field.fill('wrong')
      await s.choose('おろす')
      await expect(s.works.getByRole('alert')).toHaveText('鍵がちがいます。')
      await s.fits('a wrong key')
      expect(await titles(), 'a wrong key takes nothing down').toHaveLength(3)
      await s.field.fill(KEY)
      await s.choose('おろす')
      await expect(s.works.getByRole('status')).toHaveText('「' + long.title + '」をおろしました。')
      await s.fits('taken down')
      expect(await s.names()).toEqual(['<b>宿</b>', 'もとの宿'])
      expect(await titles()).toEqual(['<b>宿</b>', 'もとの宿'])
    })
  })
}

test.describe('on a phone', () => {
  test.use(LAYOUT_SIZES[0][1])

  test('1: no key, a wrong one, and any key where the server has none take nothing down', async ({ page }) => {
    const s = staff(page, true)
    await Promise.all([post({ title: '宿' }), post({ title: '宿' }, keyless)])
    const sent = []
    page.on('request', (request) => request.method() === 'DELETE' && sent.push(request.url()))
    await s.start()
    await s.askFor('宿')
    await s.choose('おろす')
    await expect(s.works.getByRole('alert')).toHaveText('鍵を入れてから、もう一度おしてください。')
    // One that no header can carry would otherwise be told as a lost connection.
    await s.field.fill('かぎ')
    await s.choose('おろす')
    await expect(s.works.getByRole('alert')).toHaveText('鍵がちがいます。')
    expect(sent, 'nothing is asked of the shelf for these').toEqual([])
    await s.field.fill(KEY.toUpperCase())
    await s.choose('おろす')
    await expect.poll(() => sent.length).toBe(1)
    await expect(s.works.getByRole('alert')).toHaveText('鍵がちがいます。')
    await s.start(keyless.url)
    await s.takeDown('宿', KEY)
    await expect(s.works.getByRole('alert')).toHaveText('鍵がちがいます。')
    expect([await titles(), await titles(keyless)]).toEqual([['宿'], ['宿']])
  })

  test('1: nothing on the page of a visitor leads to the look-through or offers to take down a work of others', async ({
    page,
  }) => {
    const s = staff(page, true)
    const id = await post({ title: '宿' })
    const nothing = async (where) =>
      expect(await page.evaluate(() => document.documentElement.outerHTML), where).not.toMatch(
        /patrol|見回り|type="password"/,
      )
    await inOrder(['', '?v=sandbox', '?v=build', '?w=' + id], async (address) => {
      await s.open(site.url + address)
      if (!address) {
        await nothing('the map')
        return
      }
      if (address.startsWith('?v=')) {
        await s.press('作品')
        await nothing('the works of this device')
        await s.choose('みんなの棚')
        await expect(s.cards).toHaveCount(1)
        await nothing('the shelf')
        await s.hit(s.cards.first())
      }
      await expect(s.works.getByRole('button', { name: 'あそぶ' })).toBeVisible()
      await expect(s.works.getByRole('button', { name: 'おろす' })).toHaveCount(0)
      await nothing('a work, ' + address)
    })
  })

  test('2: the key is in the header of the one request, and nowhere else', async ({ page, context }) => {
    const s = staff(page, true)
    await post({ title: '宿' })
    await post({ title: '家' })
    const asked = [],
      said = []
    page.on('request', (request) => asked.push(request))
    page.on('console', (message) => said.push(message.text()))
    const traces = async () =>
      JSON.stringify([
        said,
        page.url(),
        await context.storageState({ indexedDB: true }),
        await page.evaluate(() => [
          document.documentElement.outerHTML,
          [...document.querySelectorAll('input')].map((i) => i.value),
          { ...sessionStorage },
          history.state,
          JSON.stringify([shown, patrol]),
        ]),
      ])
    await s.start()
    // A lost answer, a no and a yes.
    await page.route('**/api/works/*', (route) => route.abort())
    await s.takeDown('宿', KEY)
    await expect(s.works.getByRole('alert')).toContainText('返事がありませんでした')
    expect(await traces(), 'after a lost answer').not.toContain(KEY)
    await page.unroute('**/api/works/*')
    await s.field.fill(KEY)
    await s.choose('おろす')
    await expect(s.works.getByRole('status')).toContainText('おろしました')
    expect(await traces(), 'after a yes').not.toContain(KEY)
    const carried = await Promise.all(
      asked.map(async (request) => {
        const { authorization, ...headers } = await request.allHeaders()
        expect(JSON.stringify([request.url(), headers, request.postData()])).not.toContain(KEY)
        return authorization && request.method() + ' ' + authorization
      }),
    )
    expect(carried.filter(Boolean)).toEqual(['DELETE Bearer ' + KEY, 'DELETE Bearer ' + KEY])
    expect(await page.evaluate(() => Object.keys(localStorage).filter((name) => /patrol/.test(name)))).toEqual([])
    // The next work asks for it again.
    await s.askFor('家')
    await expect(s.field).toHaveValue('')
  })

  test('2: a key that was typed and not sent goes when the phone is put away or the work is left', async ({ page }) => {
    const s = staff(page, true)
    await post({ title: '宿' })
    await s.start()
    await s.askFor('宿')
    await s.field.fill(KEY)
    await leave(page)
    await comeBack(page)
    await expect(s.field).toHaveValue('')
    await s.field.fill(KEY)
    await page.evaluate(() => dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })))
    await expect(s.field).toHaveValue('')
    await s.field.fill(KEY)
    await s.choose('やめておく')
    await s.choose('棚からおろす')
    await expect(s.field).toHaveValue('')
    await s.field.fill(KEY)
    // A phone's gesture for "back" does what this key does: it closes a dialog.
    const typed = await s.field.elementHandle()
    await page.keyboard.press('Escape')
    await expect(page.locator('#worksTitle')).toHaveText('見回り')
    await expect(s.cards).toHaveCount(1)
    expect(await typed.evaluate((node) => node.value)).toBe('')
    await expect(s.works.getByRole('button', { name: '作品を閉じる' })).toBeHidden()
  })

  test('1: what is new is told from what was looked at, and nothing unseen counts as seen', async ({ page }) => {
    const s = staff(page, true)
    const roll = dice(31)
    const names = Array.from({ length: 33 }, (_v, k) => '宿' + (k + 1))
    await inOrder(names, (title) => post({ title }))
    const newest = names.toReversed()
    const isNew = () =>
      page.evaluate(() => {
        const nodes = [...document.querySelectorAll('#worksBody > *')]
        const end = nodes.findIndex((node) => node.textContent === '前に見た作品')
        return nodes
          .slice(0, end < 0 ? nodes.length : end)
          .filter((node) => node.matches('.card'))
          .map((node) => node.querySelector('strong').textContent)
      })
    const done = s.works.getByRole('button', { name: 'ここまで見た' })
    await s.start()
    expect(await isNew()).toEqual(newest.slice(0, 30))
    await expect(done, 'three new works are not in the list yet').toHaveCount(0)
    await s.choose('もっと見る')
    await expect(s.cards).toHaveCount(33)
    // One that comes while the list is read is new the next time.
    await post({ title: 'あとから' })
    await s.choose('ここまで見た')
    await expect(s.works).toContainText('新しい作品はありません。')
    await s.start()
    expect(await isNew()).toEqual(['あとから'])
    // The newest one that was seen is taken down: the others stay seen.
    await s.takeDown('宿33', KEY)
    await expect(s.works.getByRole('status')).toHaveText('「宿33」をおろしました。')
    await s.start()
    expect(await isNew()).toEqual(['あとから'])
    const more = Array.from({ length: 1 + Math.floor(roll(0, 4)) }, (_v, k) => '家' + k)
    await inOrder(more, (title) => post({ title }))
    await s.start()
    expect(await isNew(), `SEED=${seed}`).toEqual([...more.toReversed(), 'あとから'])
  })

  test('5: going back to the list keeps the place and asks nothing; a page kept for days asks once', async ({
    page,
  }) => {
    const s = staff(page, true)
    await inOrder(
      Array.from({ length: 32 }, (_v, k) => '宿' + k),
      (title) => post({ title }),
    )
    const asked = []
    page.on('request', (request) => request.url().includes('/api/') && asked.push(request.method()))
    await s.start()
    await s.choose('もっと見る')
    await expect(s.cards).toHaveCount(32)
    expect(asked, 'one request for each 30 works').toEqual(['GET', 'GET'])
    await s.cards.nth(25).scrollIntoViewIfNeeded()
    const top = () => page.evaluate(() => document.querySelector('#worksBody').scrollTop)
    const before = await top()
    expect(before).toBeGreaterThan(500)
    await s.hit(s.cards.nth(25))
    await s.choose('もどる')
    expect(await top()).toBe(before)
    await leave(page)
    await comeBack(page)
    expect(asked).toHaveLength(2)
    await post({ title: 'きょうの宿' })
    await leave(page)
    await page.evaluate(() => (patrol.at -= 86400000))
    await comeBack(page)
    await expect(s.cards.first()).toContainText('きょうの宿')
    expect(asked).toHaveLength(3)
  })

  // Time stands still between the presses, as in press.spec.cjs, and nothing makes them count as patient ones.
  test('3: however often a finger taps where the answer is, only a press after a pause takes the work down', async ({
    page,
  }) => {
    const s = staff(page, true)
    const roll = dice(77)
    await post({ title: '宿' })
    const sent = []
    page.on('request', (request) => request.method() === 'DELETE' && sent.push(request.url()))
    await page.clock.install()
    await s.open(site.url + '?v=patrol', true)
    await page.clock.pauseAt(Date.now() + 60_000)
    const wait = (ms) => page.clock.runFor(ms)
    const middle = async (target) => {
      const { x, y, width, height } = await target.boundingBox()
      return [x + width / 2, y + height / 2]
    }
    await expect(s.cards).toHaveCount(1)
    await wait(2000)
    await s.pressAt(...(await middle(s.cards.first())))
    await wait(2000)
    await s.pressAt(...(await middle(s.works.getByRole('button', { name: '棚からおろす' }))))
    await s.field.fill(KEY)
    const yes = await middle(s.works.getByRole('button', { name: 'おろす', exact: true }))
    const gaps = Array.from({ length: 12 }, () => Math.round(roll(30, 750)))
    await inOrder(gaps, async (gap) => {
      await s.pressAt(...yes)
      await wait(gap)
    })
    await expect(s.field, `taps with ${gaps} ms between them (SEED=${seed})`).toHaveValue(KEY)
    expect(sent).toEqual([])
    await wait(900)
    await s.pressAt(...yes)
    await expect.poll(titles).toEqual([])
    expect(sent).toHaveLength(1)
  })

  test('an answer that comes later changes no other screen, and a work that is gone already is told so', async ({
    page,
  }) => {
    const s = staff(page, true)
    const id = await post({ title: '宿' })
    await post({ title: '家' })
    await s.start()
    const gate = Promise.withResolvers()
    await page.route('**/api/works/*', async (route) => {
      await gate.promise
      await route.fallback()
    })
    await s.takeDown('宿', KEY)
    await expect(s.works.getByRole('status')).toHaveText('おろしています…')
    await s.choose('もどる')
    await s.hit(s.cards.first())
    gate.resolve()
    await expect(s.works.getByRole('status')).toHaveText('「宿」をおろしました。')
    await expect(page.locator('#worksTitle')).toHaveText('家')
    await s.choose('もどる')
    expect(await s.names()).toEqual(['家'])
    expect((await site.call('GET', '/api/works/' + id)).status).toBe(404)
    // Meanwhile the row was removed for good.
    await site.run('DELETE FROM works')
    await s.takeDown('家', KEY)
    await expect(s.works.getByRole('status')).toHaveText('「家」は、もう棚にありません。')
    expect(await s.names()).toEqual([])
  })
})
