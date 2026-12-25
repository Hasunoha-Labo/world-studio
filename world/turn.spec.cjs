// The phone is turned, or its browser's bars come and go. Safari tells the page of the size the scene has
// on the way (`resize`), and not of the one it keeps. Chrome always tells, so here it is kept from the
// page: that stands in for an iPhone, and is not one.
const { test, expect } = require('@playwright/test')
const { seed, dice, samples, fileEntry, visitor } = require('./studio-kit.cjs')
test.use({ channel: 'chrome', hasTouch: true, isMobile: true, actionTimeout: 6000 })

const untold = (page) =>
  page.addInitScript(() => {
    window.told = true
    const heard = (e) => {
      if (window.scrolls) document.dispatchEvent(new Event('scroll'))
      if (!window.told) e.stopImmediatePropagation()
    }
    addEventListener('resize', heard, true)
  })
const twoFrames = (page) =>
  page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(done))))) // prettier-ignore
// How the picture is shaped against the scene it fills, and what is drawn over the ground, as they stand.
const drawn = (page) =>
  page.evaluate(() => ({
    shape: Math.round((canvas.width / canvas.height / (canvas.clientWidth / canvas.clientHeight)) * 100) / 100,
    over: [...document.querySelectorAll('#ink path')].map((path) => path.getAttribute('d')),
    view: { ...camera },
  }))

for (const [phone, short, long, bars] of [
  ['iPhone 17e', 390, 844, 664],
  ['small', 320, 568, 454],
  ['large', 430, 932, 739],
])
  // prettier-ignore
  test.describe(phone, () => {
    test.use({ viewport: { width: short, height: bars } })
    test('the first tap lands under the finger and the frame is on the ground, though nobody told of the size', async ({
      page,
    }) => {
      test.setTimeout(120_000)
      const { plain } = await samples()
      const roll = dice(8000 + long)
      await untold(page)
      const v = visitor(page, true)
      await v.open(fileEntry('Build'))
      // Each state of the hand, with what may be drawn over the ground in it.
      const STATES = {
        'a table in the hand': () => choosePart(TABLE),
        'a work to be put down': (work) => startPlacing({ work: parseWork(work).work, id: null, kept: null }),
      }
      for (let n = 0; n < 8; n++) {
        const [state, begin] = Object.entries(STATES)[n % 2],
          sideways = n % 4 < 2
        const wide = sideways ? long : short,
          tall = sideways ? short : bars
        // On its way the scene is lower, or higher, than it is in the end.
        const between = Math.round(tall * roll(0.6, 0.85)),
          end = Math.round(tall * roll(0.72, 1)),
          said = `${state}, ${wide}x${between} and then ${end} (SEED=${seed})`
        await page.evaluate(() => {
          window.told = true
          if (placing) cancelPlacing()
          openSheet('')
        })
        await page.evaluate(begin, plain())
        await page.setViewportSize({ width: wide, height: between })
        await twoFrames(page)
        await page.evaluate(() => (window.told = false))
        await page.setViewportSize({ width: wide, height: end })
        await twoFrames(page)
        const now = await drawn(page)
        expect(now.shape, said + ': the picture has the shape of the scene').toBeCloseTo(1, 1)
        if (state !== 'a table in the hand')
          expect(now.over.join('').length, said + ': a frame is drawn').toBeGreaterThan(9)
        // Drawn once more, it is what it was: it had been drawn for this size.
        await page.evaluate(() => render())
        expect(await drawn(page), said).toEqual(now)
      }
    })

    test('the first tap after it is on the cell that was seen there', async ({ page }) => {
      test.setTimeout(120_000)
      const roll = dice(8100 + long)
      await untold(page)
      const v = visitor(page, true)
      await v.open(fileEntry('Build'))
      let taps = 0
      for (let n = 0; n < 10; n++) {
        const sideways = n % 2 === 0
        const wide = sideways ? long : short,
          tall = sideways ? short : bars
        const end = Math.round(tall * roll(0.72, 1))
        await page.evaluate(() => {
          window.told = true
          choosePart(TABLE)
        })
        await page.setViewportSize({ width: wide, height: Math.round(end * roll(0.7, 0.9)) })
        await twoFrames(page)
        await page.evaluate(() => (window.told = false))
        await page.setViewportSize({ width: wide, height: end })
        await twoFrames(page)
        // Where nothing lies on the ground, by the picture alone: the page is asked for no cell before the tap.
        const point = await page.evaluate(
          (shares) =>
            shares
              .map(([a, b]) => [a * innerWidth, b * innerHeight])
              .find(([x, y]) => document.elementFromPoint(x, y) === canvas),
          Array.from({ length: 60 }, () => [roll(0.1, 0.9), roll(0.1, 0.9)]),
        )
        const before = await page.evaluate(() => [...draft])
        await v.pressAt(...point)
        const said = `${wide}x${end}, at ${point.map(Math.round)} (SEED=${seed})`
        const [got, meant] = await page.evaluate(
          ([was, [x, y]]) => {
            const old = new Map(was),
              made = [...draft.keys()].filter((i) => draft.get(i) !== old.get(i))
            // Taken back, so that the thing itself is not what is hit there.
            if (made.length) historyStep(true)
            measure()
            return [made, hit({ offsetX: x, offsetY: y })]
          },
          [before, point],
        )
        if (!got.length) continue
        taps++
        expect(got, said).toEqual([meant])
      }
      expect(taps, 'most taps put something down').toBeGreaterThan(4)
    })

    test('an open question that was in view is so at the new size, and its answers need their time there', async ({
      page,
    }) => {
      test.setTimeout(120_000)
      const { plain } = await samples()
      const roll = dice(8200 + long)
      await untold(page)
      await page.route('https://shelf.test/', (route) =>
        route.fulfill({ contentType: 'text/html; charset=utf-8', path: __dirname + '/Goccha-Sandbox.html' }),
      )
      await page.clock.install()
      const v = visitor(page, true)
      await v.open('https://shelf.test/', true)
      await page.clock.pauseAt(Date.now() + 60_000)
      const wait = (ms) => page.clock.runFor(ms)
      await page.evaluate((work) => {
        window.asked = []
        shelfCall = (method) => {
          if (method !== 'GET') window.asked.push(method)
          return Promise.resolve({ problem: 'offline', goals: [] })
        }
        const { item } = keepWork(parseWork({ ...work, note: 'ひとこと'.repeat(8) }).work)
        Object.assign(item, { id: 'abcdefgh', key: 'k' })
        writeKept()
        localStorage.setItem('goccha.works.0', 'older')
        window.press = (name) => [...document.querySelectorAll('dialog[open] button')].find((node) => node.textContent === name).click() // prettier-ignore
      }, plain())
      const ASKED = {
        おろす: () => (showWorks('detail', { source: keptSource(kept[0]) }), window.press('棚からおろす')),
        消す: () => (showWorks('detail', { source: keptSource(kept[0]) }), window.press('この端末から消す')),
        やめる: () => (startPlay(keptSource(kept[0])), askQuit()),
        送る: () => (startPlay(keptSource(kept[0])), quitPlay(), window.press('歩いた記録を棚に送る')),
        'the world’s file': () => ($('files').onclick(), $('leftDrop').click()),
      }
      const inView = () =>
        page.evaluate(() => {
          const sure = document.querySelector('dialog[open] .sure'),
            list = sure.closest('#worksBody, #projectBody').getBoundingClientRect(),
            top = Math.max(list.top, 0),
            bottom = Math.min(list.bottom, innerHeight),
            within = (node) => {
              const box = node.getBoundingClientRect()
              return box.top >= top - 1 && box.bottom <= bottom + 1
            }
          const room = sure.offsetHeight <= bottom - top
          return { answers: within(sure.lastElementChild), question: within(sure) || !room }
        })
      const listTop = () =>
        page.evaluate(() => document.querySelector('dialog[open] .sure').closest('#worksBody, #projectBody').scrollTop)
      const SEEN = { answers: true, question: true }
      let gone = 0,
        moves = 0
      for (let n = 0; n < 15; n++) {
        const [name, ask] = Object.entries(ASKED)[n % 5],
          sizes = [[short, bars], [long, short], [long, Math.round(short * 0.72)], [short, long]].toSorted(() => roll(-1, 1)) // prettier-ignore
        const resize = async ([wide, tall]) => {
          await page.evaluate(() => (window.told = true))
          await page.setViewportSize({ width: wide, height: Math.round(tall * roll(0.7, 0.9)) })
          await wait(50)
          // A list may be heard to scroll before it is known that the screen has another size.
          await page.evaluate((first) => Object.assign(window, { told: false, scrolls: first }), roll() < 0.5)
          await page.setViewportSize({ width: wide, height: tall })
          await wait(50)
          await expect.poll(() => page.evaluate(() => guard.size === sceneSize())).toBe(true)
        }
        await page.evaluate(() => {
          for (const id of ['works', 'project']) if ($(id).open) $(id).close()
          shown = null
          if (playing) leavePlay()
        })
        await resize(sizes[0])
        await page.evaluate(ask)
        await wait(100)
        const scrolled = await listTop()
        expect(await inView(), `${name} at ${sizes[0]} (SEED=${seed})`).toEqual(SEEN)
        for (const [k, size] of sizes.slice(1).entries()) {
          await wait(roll(20, 2000))
          await resize(size)
          const said = `${name}, ${sizes.slice(0, k + 2).join(' then ')} (SEED=${seed})`
          expect(await inView(), said).toEqual(SEEN)
        }
        // It has moved: it is read where it is now, before it answers.
        if (['おろす', '送る'].includes(name)) {
          const at = async () => {
            const { x, y, width, height } = await v.works.getByRole('button', { name, exact: true }).boundingBox()
            return [x + width / 2, y + height / 2]
          }
          await wait(2000)
          const was = await at()
          await resize(sizes[0])
          expect(await listTop(), `${name} back at ${sizes[0]} (SEED=${seed})`).toBe(scrolled)
          await wait(roll(20, 600))
          const now = await at()
          if (Math.hypot(now[0] - was[0], now[1] - was[1]) > 9) {
            moves++
            await v.pressAt(...now)
            expect(await page.evaluate(() => window.asked), name + ': just moved').toEqual([])
          }
          await wait(810)
          await v.pressAt(...(await at()))
          await expect.poll(() => page.evaluate(() => window.asked.length), name).toBe(1)
          await page.evaluate(() => (window.asked = []))
          continue
        }
        // Scrolled away from, or beside a field that is typed in, it is left where it is.
        await resize(sizes[0])
        expect(await listTop(), `${name} back at ${sizes[0]} (SEED=${seed})`).toBe(scrolled)
        const field = name === 'the world’s file'
        const moved = await page.evaluate((typing) => {
          const list = document.querySelector('dialog[open] .sure').closest('#worksBody, #projectBody')
          if (typing) {
            $('project').querySelector('details').open = true
            $('json').focus({ preventScroll: true })
          } else list.scrollTop = 0
          return list.scrollTop
        }, field)
        await wait(100)
        const away = await page.evaluate(() => {
          const box = document.querySelector('dialog[open] .answers').getBoundingClientRect(),
            list = document.querySelector('dialog[open] .answers').closest('#worksBody, #projectBody').getBoundingClientRect() // prettier-ignore
          return (box.top + box.bottom) / 2 > list.bottom
        })
        if (!away && !field) continue
        if (away) await expect.poll(() => page.evaluate(() => guard.answers)).toBe(null)
        gone++
        await resize([sizes[0][0], sizes[0][1] - 30])
        expect(await listTop(), name + ': the list has not been moved').toBe(moved)
      }
      expect(moves, 'the answer was moved').toBeGreaterThan(2)
      expect(gone, 'it was scrolled away from').toBeGreaterThan(2)
    })
  })
