// One press, one meaning. A finger that comes down twice, or shakes, never answers a question that
// has only just come under it. Time stands still between the presses here, and moves on by as much
// as the test says; nothing else in the tests of this page presses this fast (see `patient`).
const { test, expect } = require('@playwright/test')
const { isRoomTest, SIZES, seed, dice, samples, filePath, fileEntry, fingers, visitor } = require('./studio-kit.cjs')
test.use({ channel: 'chrome' })

const kept = (page) =>
  page.evaluate(() => JSON.parse(localStorage.getItem(WORKS_KEY) ?? '[]').map(({ work, id }) => [work.title, id]))

for (const [size, screen] of SIZES)
  test.describe(size, () => {
    test.use(screen)
    test('D1: pressing twice on what leads to a question never answers it', async ({ page, hasTouch }) => {
      test.setTimeout(120_000)
      const { plain } = await samples()
      await page.clock.install()
      const v = visitor(page, hasTouch)
      await v.open(fileEntry('Sandbox'), true)
      await page.clock.pauseAt(Date.now() + 60_000)
      const roll = dice(1400)
      const press = (x, y) => (hasTouch ? page.touchscreen.tap(x, y) : page.mouse.click(x, y))
      const wait = (ms) => page.clock.runFor(ms)
      const box = (name) => v.works.getByRole('button', { name, exact: true }).boundingBox()
      const asked = v.works.locator('.sure')
      // Not on the shelf, and as if on it: the questions differ in length, and so in what comes where.
      for (const id of [null, 'abcdefgh'])
        for (let n = 0; n < 10; n++) {
          await page.evaluate(
            ([work, at]) => {
              localStorage.removeItem(WORKS_KEY)
              keepWork((ROOM_MEASURES ? savingReadWork(work) : parseWork(work)).work)
              Object.assign(kept[0], { id: at, key: at && 'k' })
              writeKept()
              showWorks('detail', { source: keptSource(kept[0]) })
            },
            [plain(), id],
          )
          await wait(5000)
          await v.works.getByRole('button', { name: 'この端末から消す', exact: true }).scrollIntoViewIfNeeded()
          await wait(5000)
          const from = await box('この端末から消す')
          // Everywhere on the button, its ends included, and again at once, up to four times. Its corners
          // are round: a press there is not one on the button.
          const corner = n % 9 ? 4 : 14
          const [x, y] = [from.x + 2 + (from.width - 4) * (n / 9), from.y + roll(corner, from.height - corner)]
          const gaps = Array.from({ length: 1 + Math.floor(roll(0, 4)) }, () => roll(30, 390))
          const said = `${id ? 'on the shelf' : 'here'}, ${Math.round(x - from.x)} px from its left, again after ${gaps.map(Math.round)} ms (SEED=${seed})`
          await press(x, y)
          await expect(asked, said + ': the question came').toHaveCount(1)
          for (const gap of gaps) {
            await wait(gap)
            await press(x + roll(-6, 6), y + roll(-4, 4))
          }
          expect(await kept(page), said).toEqual([['灯台の宿', id]])
          await expect(asked, said + ': the question is still there to be read').toHaveCount(1)
          // Read, and answered: one press is enough.
          await wait(1700)
          await v.works.getByRole('button', { name: '消す', exact: true }).scrollIntoViewIfNeeded()
          await wait(300)
          const yes = await box('消す')
          await press(yes.x + yes.width / 2, yes.y + yes.height / 2)
          expect(await kept(page), said + ': and then it is deleted').toEqual([])
        }
    })
  })

// A page with one work, on the shelf, that can be begun at any of its screens again and again. What the shelf is
// asked for is noted and not answered. Time stands still between the presses.
async function shelfScreens(page, touch) {
  const { plain } = await samples()
  await page.route('https://shelf.test/', (route) =>
    route.fulfill({ contentType: 'text/html; charset=utf-8', path: filePath('Sandbox') }),
  )
  await page.clock.install()
  const v = visitor(page, touch)
  await v.open('https://shelf.test/', true)
  await page.clock.pauseAt(Date.now() + 60_000)
  const wait = async (ms) => {
    await page.clock.runFor(Math.min(ms, 120))
    if (ms > 120) await page.clock.fastForward(Math.round(ms) - 120)
    await page.clock.runFor(20)
  }
  await page.evaluate((work) => {
    render = () => null // nothing here is about the scene
    window.asked = []
    shelfCall = (method, path, { key } = {}) => {
      if (method !== 'GET') window.asked.push([method, path, key ?? null])
      return Promise.resolve({ problem: 'offline', goals: [] })
    }
    window.beginAt = (name) => {
      if ($('works').open) $('works').close()
      shown = null
      if (playing) leavePlay()
      for (const all of [asking, news, gone, sending]) all.clear()
      localStorage.clear()
      readKept()
      const { item } = keepWork((ROOM_MEASURES ? savingReadWork(work) : parseWork(work)).work)
      Object.assign(item, { id: 'abcdefgh', key: 'k' })
      writeKept()
      const source = keptSource(item)
      if (name === 'a work') showWorks('detail', { source })
      else startPlay(source)
      if (name === 'the result') quitPlay()
      if (name === 'the question') askQuit()
    }
  }, plain())
  const LEADS = { 'a work': '棚からおろす', 'the result': '歩いた記録を棚に送る' }
  // A place on that button, or anywhere on the screen.
  const placeOn = (label, share, slid) =>
    page.evaluate(
      ([text, [u, w], by]) => {
        const node = [...document.querySelectorAll('dialog[open] button')].find((one) => one.textContent === text)
        if (!node) return [4 + u * (innerWidth - 8), 4 + w * (innerHeight - 8)]
        node.scrollIntoView({ block: 'nearest' })
        $('worksBody').scrollTop += by
        const box = node.getBoundingClientRect(),
          list = $('worksBody').getBoundingClientRect(),
          top = Math.max(box.top, list.top),
          bottom = Math.max(Math.min(box.bottom, list.bottom), top)
        return [box.left + box.width * u, top + (bottom - top) * w]
      },
      [label, share, slid],
    )
  return { v, wait, placeOn, LEADS }
}
// What the shelf was asked for cannot be taken back: the question is all that guards it. Rows of presses at one
// place, from any place of the screens that lead there, in any rhythm, also where the list slides meanwhile.
for (const [width, height] of [
  [568, 256],
  [320, 454],
  [390, 844],
])
  // prettier-ignore
  test.describe(`rows of presses, ${width}x${height}`, () => {
    test.use({ viewport: { width, height }, hasTouch: true, isMobile: true })
    test('D1: a row of presses at one place takes no work off the shelf and sends no walk', async ({ page }) => {
      test.setTimeout(300_000)
      const { v, wait, placeOn, LEADS } = await shelfScreens(page, true)
      const roll = dice(1900 + width + height)
      let came = 0
      for (let n = 0; n < 28; n++) {
        const name = ['a work', 'the result', 'a work', 'the result', 'a walk', 'the question'][n % 6]
        await page.evaluate((where) => beginAt(where), name)
        if (roll() < 0.4) await page.evaluate((size) => sizeText(size), roll(1, 2))
        await wait(roll(300, 3000))
        const [x, y] = await placeOn(roll() < 0.85 ? LEADS[name] : '', [roll(0.03, 0.97), roll(0.1, 0.9)], n % 3 ? roll(-120, 120) : 0) // prettier-ignore
        await wait(roll(20, 2500))
        const beat = roll() < 0.6 ? roll(30, 700) : roll(700, 3500),
          slides = roll() < 0.4,
          trail = []
        for (let k = 0; k < 10; k++) {
          const at = [x, y].map((c, axis) => Math.min([width, height][axis] - 1, Math.max(0, c + (k && roll(-14, 14)))))
          await v.pressAt(...at)
          trail.push(at.map(Math.round))
          await wait(beat * roll(0.7, 1.3))
          if (slides) await page.evaluate((by) => ($('worksBody').scrollTop += by), Math.round(roll(-150, 150)))
          const now = await page.evaluate(() => [window.asked.splice(0), ['lower', 'send'].includes(shown?.confirm)])
          came += now[1]
          expect(now[0], `${name}, every ${Math.round(beat)} ms at ${JSON.stringify(trail)} (SEED=${seed})`).toEqual([])
        }
      }
      expect(came, 'the questions were come to').toBeGreaterThan(20)
      // Read, and answered: one press is enough, and it asks at once.
      for (const [name, yes, what] of [
        ['a work', 'おろす', ['DELETE', '/abcdefgh', 'k']],
        ['the result', '送る', ['POST', '/abcdefgh/plays', null]],
      ]) {
        await page.evaluate((where) => beginAt(where), name)
        for (const button of [LEADS[name], yes]) {
          await wait(2000)
          expect(await page.evaluate(() => window.asked)).toEqual([])
          await v.pressAt(...(await placeOn(button, [0.5, 0.5], 0)))
        }
        expect(await page.evaluate(() => window.asked.splice(0)), name).toEqual([what])
      }
    })
  })

// The same of presses anywhere: with two thumbs in turn, at places that were pressed before or never, and while the
// phone is turned. As long as each comes sooner after the one before than it takes to read, none of them asks the
// shelf for anything; and the first one after such a pause does.
const PLACES = {
  // Mostly what leads there, and the answer as soon as it is there.
  'on the way': [0.45, 0.4, 0.05],
  'back and forth': [0.4, 0.25, 0.25],
  anywhere: [0.2, 0.3, 0.05],
}
for (const [width, height] of [
  [568, 256],
  [320, 454],
  [390, 664],
  [1100, 760],
])
  // prettier-ignore
  test.describe(`rows of presses anywhere, ${width}x${height}`, () => {
    const touch = width < 1000
    test.use({ viewport: { width, height }, hasTouch: touch, isMobile: touch })
    test('D1: no row of quick presses asks the shelf for anything, and one press after a pause does', async ({ page }) => {
      test.setTimeout(300_000)
      const { v, wait, placeOn, LEADS } = await shelfScreens(page, touch)
      const roll = dice(2100 + width + height),
        ANSWERS = { 'a work': 'おろす', 'the result': '送る', 'a walk': '送る', 'the question': '送る' },
        ASKED = { おろす: ['DELETE', '/abcdefgh', 'k'], 送る: ['POST', '/abcdefgh/plays', null] }
      const asked = () => page.evaluate(() => window.asked.splice(0))
      // What stands on the screen, as far as it leads there.
      const seen = () => page.evaluate(() => [...document.querySelectorAll('dialog[open] button')].map((node) => node.textContent)) // prettier-ignore
      const pale = () => page.evaluate(() => Boolean(document.querySelector('.sure .notyet:not(.stay)')))
      const count = { early: 0, long: 0, turned: 0 }
      for (let n = 0; n < 24; n++) {
        const name = ['a work', 'the result', 'a work', 'a walk', 'a work', 'the question'][n % 6],
          yes = ANSWERS[name],
          [how, [toYes, toLead, toStay]] = Object.entries(PLACES)[Math.floor(roll(0, 3))]
        await page.setViewportSize({ width, height })
        await page.evaluate((where) => beginAt(where), name)
        if (roll() < 0.3) await page.evaluate((size) => sizeText(size), roll(1, 2))
        await wait(roll(20, 3000))
        const trail = [],
          quick = roll(60, 779)
        let since = 0
        for (let k = 0; k < 14; k++) {
          const there = await seen(),
            chance = roll(),
            lead = [LEADS[name] ?? LEADS['the result'], 'やめる'].find((text) => there.includes(text)),
            open = there.includes(yes)
          const label =
            open && chance < toYes ? yes : lead && chance < toYes + toLead ? lead : open && chance > 1 - toStay ? (yes === '送る' ? '送らない' : 'やめておく') : '' // prettier-ignore
          let at = await placeOn(label, [roll(0.1, 0.9), roll(0.15, 0.85)], 0)
          if (!label && trail.length && roll() < 0.5) at = trail[Math.floor(roll(0, trail.length))].at
          at = at.map((c, axis) => Math.min(page.viewportSize()[['width', 'height'][axis]] - 1, Math.max(0, c)))
          await v.pressAt(...at)
          trail.push({ label, at })
          const said = `${name}, ${how}: ${JSON.stringify(trail.map((one) => [one.label, one.at.map(Math.round)]))} (SEED=${seed})`
          expect(await asked(), said).toEqual([])
          since = open ? since : 0
          if (label === yes) {
            count.early++
            count.long += Number(since > 1700)
            expect(await pale(), said + ': it is seen not to answer yet').toBe(true)
          }
          // Each `wait` lets 20 ms more go by than it is told to.
          const gap = Math.min(779, quick * roll(0.6, 1.4))
          await wait(gap)
          since += gap + 20
          if (roll() < 0.1) {
            const { width: wide, height: tall } = page.viewportSize()
            await page.setViewportSize({ width: tall, height: wide })
            await expect.poll(() => page.evaluate(() => guard.size === sceneSize())).toBe(true)
            count.turned++
          }
        }
        // The question is there, whatever the row came to: a press on it that is too early, and one that is not.
        if (!(await seen()).includes(yes)) {
          const at = name === 'a work' ? name : 'the result'
          await page.evaluate((where) => beginAt(where), at)
          await wait(1700)
          await v.pressAt(...(await placeOn(LEADS[at], [0.5, 0.5], 0)))
        }
        await expect.poll(seen).toContain(yes)
        await v.pressAt(...(await placeOn(yes, [0.5, 0.5], 0)))
        await wait(700)
        expect([await asked(), await pale()], `${name}, 720 ms after a press (SEED=${seed})`).toEqual([[], true])
        await wait(70)
        expect(await pale(), `${name}, 810 ms after it (SEED=${seed})`).toBe(false)
        await v.pressAt(...(await placeOn(yes, [roll(0.1, 0.9), 0.5], 0)))
        await expect.poll(() => page.evaluate(() => window.asked), `${name}, 810 ms after it (SEED=${seed})`).toEqual([ASKED[yes]]) // prettier-ignore
        await asked()
      }
      expect(count.early, 'the answer was pressed too early').toBeGreaterThan(20)
      expect(count.long, 'and late in a row').toBeGreaterThan(1)
      expect(count.turned, 'the phone was turned').toBeGreaterThan(5)
    })
  })

// Every touch is a press, also one the browser tells of in another way because it is busy with a gesture: while a
// finger slides the list, another one that comes down is told of by `touchstart` alone.
for (const [width, height] of [
  [568, 256],
  [320, 454],
  [390, 664],
])
  test.describe(`a finger beside a gesture, ${width}x${height}`, () => {
    test.use({ viewport: { width, height }, hasTouch: true, isMobile: true })
    test('D1: whatever a finger touches while others slide or spread counts as a press', async ({ page }) => {
      test.setTimeout(300_000)
      const { v, wait, placeOn, LEADS } = await shelfScreens(page, true)
      const hand = await fingers(page),
        roll = dice(2300 + width + height)
      await page.evaluate(() => {
        window.unheard = 0 // touches without a `pointerdown`
        addEventListener('pointerdown', () => window.unheard--, true)
        addEventListener('touchstart', (e) => (window.unheard += e.changedTouches.length), true)
      })
      const asked = () => page.evaluate(() => window.asked.splice(0))
      const pale = () => page.evaluate(() => Boolean(document.querySelector('.sure .notyet:not(.stay)')))
      let alone = 0
      for (let n = 0; n < 24; n++) {
        const [name, yes, what] = [
          ['a work', 'おろす', ['DELETE', '/abcdefgh', 'k']],
          ['the result', '送る', ['POST', '/abcdefgh/plays', null]],
        ][n % 2]
        // Then the answer is pressed too early, or the other one is, or nothing was touched beside the gesture.
        const then = ['early', 'early', 'other', 'calm'][Math.floor(n / 2) % 4]
        await page.evaluate((where) => beginAt(where), name)
        await wait(2000)
        await v.pressAt(...(await placeOn(LEADS[name], [0.5, 0.5], 0)))
        const stay = await page.evaluate(() => document.querySelector('.sure .stay').textContent)
        // Long enough for the question to be read, before the gesture and again before the other finger.
        await wait(roll(800, 2000))
        // One finger slides, or two spread. They come to rest, and stay down.
        const spreads = roll() < 0.25,
          angle = roll(0, 2 * Math.PI),
          [dx, dy] = [Math.cos(angle) * 60, Math.sin(angle) * 60],
          [x, y] = [width * roll(0.35, 0.65), height * roll(0.45, 0.55)]
        const at = (k) => [
          [x + dx * k, y + dy * k, 0],
          [x - dx * (k + 0.5), y - dy * (k + 0.5), 1],
        ].slice(0, spreads ? 2 : 1) // prettier-ignore
        const born = Date.now() / 1000 - 0.5
        await hand.start(at(0), born)
        for (let k = 1; k <= 12; k++) await hand.move(at(k / 12), born + k * 0.016)
        await wait(roll(800, 2000))
        // Another finger, anywhere or on the question, as often and as fast as it likes.
        const taps = then === 'calm' ? 0 : Math.floor(roll(1, 5)),
          trail = []
        await page.evaluate(() => (window.unheard = 0))
        for (let k = 0; k < taps; k++) {
          if (k) await wait(roll(30, 1500))
          const tap = [...(await placeOn(['', '', yes, stay][Math.floor(roll(0, 4))], [roll(0.1, 0.9), roll(0.1, 0.9)], 0)), 2] // prettier-ignore
          await hand.start([...at(1), tap])
          await hand.end([tap])
          trail.push(tap.map(Math.round))
        }
        alone += await page.evaluate(() => window.unheard)
        await hand.end()
        // Each `wait` lets 20 ms more go by than it is told to.
        const gap = roll(0, 750),
          said = `${name}, ${spreads ? 'two spread' : 'one slides'}, tapped at ${JSON.stringify(trail)}, ${Math.round(gap)} ms before (SEED=${seed})` // prettier-ignore
        await wait(gap)
        expect(await asked(), said).toEqual([])
        if (then === 'other') {
          // Any other button answers as fast as ever.
          await v.pressAt(...(await placeOn(stay, [0.5, 0.5], 0)))
          await expect(v.works.locator('.sure'), said + ': the other answer').toHaveCount(0)
          continue
        }
        if (then === 'early') {
          await v.pressAt(...(await placeOn(yes, [roll(0.1, 0.9), 0.5], 0)))
          expect([await asked(), await pale()], said + ': too early').toEqual([[], true])
          await wait(790)
        }
        await v.pressAt(...(await placeOn(yes, [roll(0.1, 0.9), 0.5], 0)))
        await expect.poll(() => page.evaluate(() => window.asked), said + ': and after a pause').toEqual([what])
        await asked()
      }
      expect(alone, 'touches the browser told of by `touchstart` alone').toBeGreaterThan(10)
    })
  })

test('D1: a key that is held down, or pressed twice, does not answer the question it opened', async ({ page }) => {
  const { plain } = await samples()
  const v = visitor(page, false)
  await v.open(fileEntry('Sandbox'), true)
  expect(await v.readFile(plain())).toBe('detail')
  await v.works.getByRole('button', { name: 'この端末から消す', exact: true }).focus()
  await page.keyboard.down('Enter')
  for (let n = 0; n < 5; n++) await page.keyboard.down('Enter')
  await page.keyboard.up('Enter')
  await page.keyboard.press('Enter')
  await page.keyboard.press(' ')
  await expect(v.works.locator('.sure')).toHaveCount(1)
  expect(await kept(page)).toHaveLength(1)
})

test('D1: a key that is held down on a button presses it once', async ({ page }) => {
  const v = visitor(page, false)
  await v.open(fileEntry('Build'))
  await page.evaluate(() => {
    choosePart(ROOM_MEASURES ? FLOOR : BED)
    for (let n = 0; n < 6; n++) {
      setCell(cell(735 + n, 735), addItem(0, FLOOR))
      commit(new Map([[cell(735 + n, 735), undefined]]), new Map())
    }
  })
  const steps = () => page.evaluate(() => past.length)
  const before = await steps()
  for (const key of ['Enter', ' ']) {
    const now = await steps()
    await page.locator('#undo').focus()
    for (let n = 0; n < 5; n++) await page.keyboard.down(key)
    await page.keyboard.up(key)
    expect(await steps(), key + ': one step').toBe(now - 1)
  }
  expect(before).toBeGreaterThan(5)
})

// ---- What takes something away or gives it to others is never at the place of the press that led to
// it. Time does not come into it here: the page lets every press through.
const ASKING_SIZES = [[320, 454], [320, 480], [375, 553], [390, 844], [430, 739], [568, 256], [667, 331], [844, 280], [844, 390], [1280, 800]] // prettier-ignore
for (const [width, height] of ASKING_SIZES)
  test.describe(`one place, ${width}x${height}`, () => {
    test.use({ viewport: { width, height }, hasTouch: width < 1000, isMobile: width < 1000 })
    test('pressing on at one place takes nothing away and posts nothing', async ({ page, hasTouch }) => {
      test.setTimeout(240_000)
      const { plain } = await samples()
      const v = visitor(page, hasTouch)
      // From a site: taking a work off the shelf is only offered there.
      await page.route('https://shelf.test/', (route) =>
        route.fulfill({ contentType: 'text/html; charset=utf-8', path: filePath('Sandbox') }),
      )
      await v.open('https://shelf.test/')
      const roll = dice(1700 + width + height)
      await page.evaluate((work) => {
        // As if every control had been there for a long time.
        judgePress = () => (guard.press = null)
        window.lost = []
        const { item } = keepWork((ROOM_MEASURES ? savingReadWork(work) : parseWork(work)).work)
        // What a visitor would be sorry for: noted, and not done.
        dropWork = () => window.lost.push('a work was deleted')
        lowerWork = () => window.lost.push('a work was taken off the shelf')
        sendPlay = () => window.lost.push('a walk was sent')
        quitPlay = () => window.lost.push('a play was ended')
        replaceDraft = () => window.lost.push('the world was taken away')
        shelfCall = (method) => {
          if (method !== 'GET') window.lost.push('the shelf was told to ' + method)
          return Promise.resolve({ problem: 'offline', goals: [] })
        }
        const source = keptSource(item)
        const stands = (id, key, asked) => {
          Object.assign(item, { id, key, asked })
          showWorks('detail', { source: keptSource(item) })
        }
        const playNow = () => {
          startPlay(source)
          closeWorks()
        }
        window.SCREENS = {
          'the scene': () => openSheet(''),
          'the menu': () => openSheet('menu'),
          'the world’s file': () => $('files').onclick(),
          'the works': () => showWorks('list'),
          'a work': () => stands(null, null, null),
          'a work on the shelf': () => stands('abcdefgh', 'k', null),
          'a work that may be on the shelf': () => stands(null, null, 'k'),
          'a work on the shelf without its key': () => stands('abcdefgh', null, null),
          'the pass phrase': () => showWorks('post', { source }),
          'a play': playNow,
          'its end': () => {
            playNow()
            playing.source = { ...source, id: 'abcdefgh' }
            playing.result = { play: { v: 1, cleared: false, touch: true, ms: 1000, goals: [], path: [[0, 8, 0]], misses: [] }, sent: false, kept: null } // prettier-ignore
            showWorks('result')
          },
        }
      }, plain())
      const reset = (name) =>
        page.evaluate((screen) => {
          for (const id of ['works', 'project']) if ($(id).open) $(id).close()
          shown = null
          if (playing) leavePlay()
          openSheet('')
          // Something to be sorry for, whatever was undone before.
          if (!totalChanges()) {
            setCell(cell(735, 735), addItem(0, FLOOR))
            commit(new Map([[cell(735, 735), undefined]]), new Map())
          }
          window.SCREENS[screen]()
        }, name)
      // Everything of the screen that can be pressed, and is not one of the answers themselves.
      const controls = () =>
        page.evaluate(() => {
          const root = document.querySelector('dialog[open]') ?? document.querySelector('main')
          window.pressable = [...root.querySelectorAll('button, summary')].filter(
            (node) => node.checkVisibility({ visibilityProperty: true }) && !node.disabled && !node.closest('.sure .danger, #pins'),
          )
          return window.pressable.map((node) => node.getAttribute('aria-label') ?? node.textContent.trim())
        }) // prettier-ignore
      const leads = /消す|おろす|棚に|やめる|保存・読みこみ|メニュー|さいしょ|ぜんぶ/
      const asked = new Set()
      for (const name of await page.evaluate(() => Object.keys(window.SCREENS))) {
        await reset(name)
        const all = await controls()
        // Every one that may lead to a question, at its middle, its ends and anywhere; two of the rest.
        const first = all.flatMap((label, k) => (leads.test(label) ? [k, k, k, k] : []))
        for (const [n, k] of [...first, ...[0, 1].map(() => Math.floor(roll(0, all.length)))].entries()) {
          await reset(name)
          await controls()
          const size = roll() < 0.5 ? roll(1, 2) : 1
          const from = await page.evaluate(
            ([index, text, share]) => {
              if (document.querySelector('dialog[open]')) sizeText(text)
              const node = window.pressable[index]
              if (!node?.isConnected) return null
              node.scrollIntoView({ block: 'nearest' })
              // Wherever the list happens to be scrolled to, as long as some of the button is seen.
              const list = node.closest('#worksBody, #projectBody')
              if (list) list.scrollTop += share * 200
              const box = node.getBoundingClientRect(),
                within = list?.getBoundingClientRect() ?? { top: 0, bottom: innerHeight }
              const top = Math.max(box.top, within.top),
                bottom = Math.min(box.bottom, within.bottom)
              return bottom - top < 8 ? null : { left: box.left, width: box.width, top, height: bottom - top }
            },
            [k, size, n % 4 ? roll(-1, 1) : 0],
          )
          if (!from) continue
          const share = n % 4 === 0 ? 0.5 : n % 4 === 1 ? 0.04 : n % 4 === 2 ? 0.96 : roll(0.05, 0.95)
          const x = from.left + from.width * share,
            y = from.top + 4 + (from.height - 8) * roll()
          const done = []
          for (let press = 0; press < 5; press++) {
            const [px, py] = press ? [x + roll(-12, 12), y + roll(-12, 12)] : [x, y]
            done.push([Math.round(px), Math.round(py)])
            await v.pressAt(Math.min(width - 1, Math.max(0, px)), Math.min(height - 1, Math.max(0, py)))
            const { lost, question } = await page.evaluate(() => ({
              lost: window.lost.splice(0),
              question: document.querySelector('dialog[open] .sure .danger, dialog[open] .sure .main')?.closest('dialog').id + ' ' + shown?.name + ' ' + (shown?.confirm ?? ''),
              })) // prettier-ignore
            asked.add(question)
            expect(lost, `${name}, “${all[k]}”, text ${size}, at ${JSON.stringify(done)} (SEED=${seed})`).toEqual([])
          }
        }
      }
      // Each of the questions was come to.
      for (const question of ['works detail drop', 'works detail lower', 'works quit ', 'works result send', 'project undefined '])
        expect([...asked], question).toContain(question) // prettier-ignore
    })
  })

test('B: after everything was taken away the page says so, and one step back brings it all back', async ({ page }) => {
  const v = visitor(page, false)
  await v.open(fileEntry('Sandbox'))
  const clear = async () => {
    await v.press('保存・読みこみ')
    await v.press('ぜんぶ消して、はじめの地図にする')
  }
  await clear()
  await expect(page.locator('#error'), 'nothing to take away').toContainText('まだ何も作っていない')
  await expect(page.locator('.sure')).toHaveCount(0)
  await page.evaluate(() => {
    $('project').close()
    setCell(cell(735, 735), addItem(0, FLOOR))
    commit(new Map([[cell(735, 735), undefined]]), new Map())
  })
  const { cells } = await v.world()
  await clear()
  await v.press('やめておく')
  expect((await v.world()).cells).toEqual(cells)
  // A question that was left open is not there the next time.
  await v.press('ぜんぶ消して、はじめの地図にする')
  await page.evaluate(() => $('project').close())
  await clear()
  await v.press('消す')
  expect((await v.world()).cells).toEqual([])
  await expect(page.locator('#project')).toBeHidden()
  await expect(page.locator('#instruction')).toContainText('「1つもどす」で前にもどせるよ')
  await v.press('1つもどす')
  expect((await v.world()).cells).toEqual(cells)
})

// Where every control of the open dialog is, by its name; two of one name are counted.
const places = (page) =>
  page.evaluate(() => {
    const out = {}
    for (const node of document.querySelectorAll('dialog[open] :is(button, input, select, summary, textarea)')) {
      if (!node.getClientRects().length) continue
      let name = node.getAttribute('aria-label') ?? (node.textContent || node.name || node.id)
      while (name in out) name += "'"
      const { left, top } = node.getBoundingClientRect()
      out[name] = [Math.round(left), Math.round(top)]
    }
    return out
  })
// The controls that are in both, and are not in the same place.
const moved = (before, after) =>
  Object.keys(before)
    .filter((name) => name in after && before[name].some((at, k) => Math.abs(at - after[name][k]) > 1))
    .map((name) => [name, before[name], after[name]])

const DIALOG_SIZES = [[320, 480], [375, 553], [430, 739], [667, 331], [844, 280], [1280, 800]] // prettier-ignore
for (const [width, height] of DIALOG_SIZES)
  test.describe(`sentences, ${width}x${height}`, () => {
    test.use({ viewport: { width, height }, hasTouch: width < 1000, isMobile: width < 1000 })
    test('S7: no button of a dialog moves when a sentence comes, changes or goes', async ({ page, hasTouch }) => {
      test.setTimeout(90_000)
      const { plain } = await samples()
      const v = visitor(page, hasTouch)
      await v.open(fileEntry('Build'))
      const roll = dice(1500 + width)
      await page.evaluate((work) => {
        const { item } = keepWork((ROOM_MEASURES ? savingReadWork(work) : parseWork(work)).work)
        const play = (n) => ({ v: 1, cleared: n > 0, touch: true, ms: 1000 * n, goals: [], path: [[0, 8 + n]], misses: [] }) // prettier-ignore
        item.plays = [play(0), play(1), play(2)]
        window.SCREENS = {
          'the list': () => showWorks('list'),
          'the form': () => makeWork(),
          'a work': () => showWorks('detail', { source: keptSource(item) }),
          'its walks': () => showWorks('plays', { source: keptSource(item) }),
          'one walk': () => showWorks('plays', { source: keptSource(item), pick: 1 }),
          'the pass phrase': () => showWorks('post', { source: keptSource(item) }),
          'waiting': () => showWorks('wait', { tab: 'mine' }),
        } // prettier-ignore
      }, plain())
      const names = await page.evaluate(() => Object.keys(window.SCREENS))
      const sentences = await page.evaluate(() => [
        ...[SHELF_WORDS, WORK_WORDS, KEEP_WORDS, BUILDING_WORDS].flatMap(Object.values),
        SHELF_LATE,
      ])
      for (const name of names)
        for (let n = 0; n < 4; n++) {
          await page.evaluate(
            ([screen, share]) => {
              if ($('works').open) $('works').close()
              shown = null
              window.SCREENS[screen]()
              $('worksBody').scrollTop = share * $('worksBody').scrollHeight
            },
            [name, n === 0 ? 0 : n === 1 ? 1 : roll()],
          )
          let before = await places(page)
          expect(Object.keys(before).length, name).toBeGreaterThan(1)
          for (let k = 0; k < 4; k++) {
            const text = k === 3 ? '' : sentences[Math.floor(roll(0, sentences.length))]
            await page.evaluate(
              ([words, kind]) => sayWorks({ text: words, kind }),
              [text, roll() < 0.5 ? 'good' : 'problem'],
            )
            const now = await places(page),
              said = `${name}, case ${n}: “${text}” (SEED=${seed})`
            expect(moved(before, now), said).toEqual([])
            if (text) await expect(v.works.locator('#worksSay'), said).toBeInViewport({ ratio: 1 })
            before = now
            // The visitor goes on to the end of the list, and then the sentence goes.
            if (k === 2) {
              await page.evaluate(() => ($('worksBody').scrollTop = $('worksBody').scrollHeight))
              before = await places(page)
            }
          }
          // No screen says anything among its buttons.
          await expect(page.locator('#worksBody output'), name).toHaveCount(0)
        }
      await page.evaluate(() => closeWorks())
      // The dialog of the world's file.
      await v.press('保存・読みこみ')
      await page.evaluate(() => ($('project').querySelector('details').open = true))
      const before = await places(page)
      await page.evaluate(() => {
        $('json').value = 'これはちがう'
        loadDesign()
      })
      await expect(page.locator('#error')).toContainText('読めませんでした')
      await expect(page.locator('#error')).toBeInViewport({ ratio: 1 })
      expect(moved(before, await places(page)), 'the file of the world').toEqual([])
    })

    test('S7: what a visitor presses stays under the finger when the page answers', async ({ page, hasTouch }) => {
      const { plain } = await samples()
      const v = visitor(page, hasTouch)
      await v.open(fileEntry('Build'))
      // Presses the button where it is, and tells what moved that is still there.
      const answered = async (name) => {
        await v.works.getByRole('button', { name, exact: true }).scrollIntoViewIfNeeded()
        const before = await places(page)
        await v.choose(name)
        await expect(v.works.locator('#worksSay')).not.toBeEmpty()
        return moved(before, await places(page))
      }
      await v.press('作品')
      await v.choose('＋ いまの建物を作品にする')
      expect(await answered(isRoomTest ? '石の暖炉' : 'だんろ'), 'one goal too many').toEqual([])
      expect(await answered('この端末に残す'), 'no title').toEqual([])
      await page.evaluate((work) => {
        postWork = (item) => Promise.resolve({ item, problem: 'code', goals: [] })
        const { item } = keepWork((ROOM_MEASURES ? savingReadWork(work) : parseWork(work)).work)
        const play = (n) => ({ v: 1, cleared: n > 0, touch: true, ms: 70_000 * n, goals: [], path: [[0, 8 + 3 * n]], misses: [] }) // prettier-ignore
        item.plays = [play(0), play(1), play(2)]
        showWorks('post', { source: keptSource(item) })
      }, plain())
      expect(await answered('棚に出す'), 'a pass phrase that is not right').toEqual([])
      // From one walk to the next, with a plan of another height each time.
      await page.evaluate(() => showWorks('plays', { source: keptSource(kept[0]) }))
      const pager = await places(page)
      for (let n = 0; n < 4; n++) {
        await v.choose('つぎの記録 ›')
        expect(moved(pager, await places(page)), 'walk ' + n).toEqual([])
      }
    })
  })
