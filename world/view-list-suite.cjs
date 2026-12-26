/* oxlint-disable no-await-in-loop -- one visitor presses one thing after another */
// The phone's list 「見かた」 (issue #36), as a visitor sees it: where the same ground is drawn before, during and
// after. Run in Chromium and WebKit, on the published page and with ROOM_MEASURES on, with generated views, sizes
// and presses.
const { expect } = require('@playwright/test')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const { seed, dice, samples } = require('./studio-kit.cjs')

const UPRIGHT = [390, 664],
  SIDEWAYS = [664, 390]
const SIZES = [
  UPRIGHT,
  SIDEWAYS,
  [844, 390],
  [390, 620], // the address bar comes
  [390, 718], // … and goes
  [390, 380], // the keyboard
  [844, 350],
  [320, 480],
  [375, 667],
  [740, 360],
]
const TURNS = ['#left', '#right', '#higher', '#lower', '#north'],
  MOVES = ['#goUp', '#goDown', '#goLeft', '#goRight', '#plus', '#minus'],
  VIEWS = ['outside', 'walk', 'plan'].map((view) => `#buildingViews button[data-view="${view}"]`).concat('#overhead')
const LIST = '#viewOpen'
// The three lists after each other: what is pressed until this one is open, and until all are closed.
const WAYS = [
  [[LIST], [LIST]],
  [['#toolsOpen', LIST], [LIST]],
  [['#menuOpen', LIST], [LIST]],
  [[LIST], ['#menuOpen', '#menuOpen']],
  [[LIST], ['#toolsOpen', '#toolsOpen']],
]
const pick = (roll, list) => list[Math.floor(roll(0, list.length))]
const inn = {
  format: 'goccha.building',
  version: 2,
  title: 'テストの宿',
  author: 'たろう',
  note: '',
  goals: ['bed'],
  building: {
    at: [0, 0],
    use: 'inn',
    storeys: [
      {
        rows: ['#######', '#.....#', '#.....#', '#.....#', '###d###'],
        things: [{ piece: 'bed', at: [2, 2], facing: 'south' }],
      },
    ],
  },
}

async function open(browser, file, room) {
  // A visitor of their own: two pages of one would follow each other's world.
  const page = await (await browser.newContext()).newPage()
  page.on('pageerror', (e) => {
    throw e
  })
  // Every press is a calm one, long after the last.
  await page.addInitScript(() =>
    addEventListener(
      'pointerdown',
      () => {
        for (const control of guard.seen.values()) control.since = control.moved = -Infinity
        guard.last = null
      },
      true,
    ),
  )
  await page.goto(pathToFileURL(path.join(__dirname, `Goccha-${room ? 'Room-' : ''}${file}.html`)).href)
  await expect(page.locator('#load')).toBeHidden()
  if (room) await page.waitForFunction(() => furnKit.state === 'ready')
  return page
}
// Until the view has stayed the same for some frames.
const still = (page) =>
  page.evaluate(
    () =>
      new Promise((done) => {
        let last = '',
          same = 0
        const look = () => {
          const now = JSON.stringify([camera, width, height])
          same = now === last ? same + 1 : 0
          last = now
          if (same > 5) done()
          else requestAnimationFrame(look)
        }
        look()
      }),
  )
async function resize(page, [width, height]) {
  await page.setViewportSize({ width, height })
  await page.waitForFunction(([w, h]) => canvas.clientWidth === w && canvas.clientHeight === h, [width, height])
  await still(page)
}
async function tap(page, selector) {
  await page.locator(selector).tap()
  await still(page)
}
const both = (pages, act) => Promise.all(pages.map(act))

// What fingers do: the places of all of them at each step, 16 ms apart. They rest before they are lifted, so that the
// map does not slide on. WebKit's driver has no second finger: there the page gets the events of the pointers.
async function fingers(page, steps) {
  if (page.context().browser().browserType().name() === 'chromium') {
    const cdp = await page.context().newCDPSession(page),
      born = Date.now() / 1000
    const send = (type, points, at) =>
      cdp.send('Input.dispatchTouchEvent', {
        type,
        timestamp: born + at,
        touchPoints: points.map(([x, y], id) => ({ x, y, id })),
      })
    for (const [k, points] of steps.entries()) await send(k ? 'touchMove' : 'touchStart', points, k * 0.016)
    await send('touchEnd', [], steps.length * 0.016 + 0.3)
    await cdp.detach()
  } else
    await page.evaluate((all) => {
      canvas.setPointerCapture = Boolean // there is no such pointer to capture
      const send = (type, points, at) => {
        for (const [i, [clientX, clientY]] of points.entries()) {
          const event = new PointerEvent(type, {
            clientX,
            clientY,
            pointerId: 50 + i,
            pointerType: 'touch',
            bubbles: true,
          })
          Object.defineProperty(event, 'timeStamp', { value: at })
          canvas.dispatchEvent(event)
        }
      }
      const born = performance.now()
      for (const [k, points] of all.entries()) send(k ? 'pointermove' : 'pointerdown', points, born + k * 16)
      send('pointerup', all.at(-1), born + all.length * 16 + 300)
    }, steps)
  await still(page)
}
const between = (from, to, act) => [0, 0.25, 0.5, 0.75, 1].map((k) => act(from.map((v, i) => v + (to[i] - v) * k)))
const drag = (page, from, to) =>
  fingers(
    page,
    between(from, to, (at) => [at]),
  )
// Two fingers, given by their midpoint, distance and angle.
const two = (page, from, to) =>
  fingers(
    page,
    between(from, to, ([x, y, far, angle]) => {
      const [u, v] = [(Math.cos(angle) * far) / 2, (Math.sin(angle) * far) / 2]
      return [
        [x + u, y + v],
        [x - u, y - v],
      ]
    }),
  )

// A view of the inn, all lists closed: `whole` keeps it wholly in the free scene, pushed from its middle as far
// as that goes; else it is pushed wherever `push` says.
const start = (page, view) =>
  page.evaluate(({ whole, push: [dx, dy], span, a, p }) => {
    openSheet('')
    if (!building) toggleBuilding(true)
    buildingView('plan')
    Object.assign(camera, { x: 760.5, z: 756.5, span, a, p })
    const lot = boxOf(nearbyFootprint())
    if (whole) showBox(...lot, ROOM_MEASURES ? 1.35 : 2)
    const middle = { ...camera }
    for (let k = 1; k > 0; k -= 0.1) {
      Object.assign(camera, middle)
      shift(dx * k * width, dy * k * height)
      if (!whole || inView(lot)) break
    }
    render()
  }, view)
const someView = (roll, whole = roll() < 0.6) => ({
  whole,
  push: [roll(-0.4, 0.4), roll(-0.4, 0.4)],
  span: roll(9, 24),
  a: roll(-3, 3),
  p: roll(0.7, 1.3),
})
// Where the corners of the inn are drawn, what is free of bars, and the map point in the middle of that.
const look = (page) =>
  page.evaluate(() => {
    render()
    const [x0, z0, x1, z1] = boxOf(nearbyFootprint()),
      tall = viewMode === 'plan' ? (ROOM_MEASURES ? 1.35 : 2) : ROOM_MEASURES ? 2.6 : 4,
      points = [0, tall].flatMap((up) =>
        [
          [x0, z0],
          [x1, z0],
          [x0, z1],
          [x1, z1],
        ].map(([x, z]) => project(x, z, elevation(x, z) + up)),
      ),
      [us, vs] = [0, 1].map((i) => points.map((point) => point[i])),
      free = freeScene(),
      box = [min(...us), min(...vs), max(...us), max(...vs)]
    return {
      points,
      free,
      box,
      out: max(free[0] - box[0], free[1] - box[1], box[2] - free[2], box[3] - free[3], 0),
      middle: middle(),
      held: ground(...middle()),
      span: camera.span,
      list: sheet,
      covered: points.slice(0, 4).filter(([u, v]) => document.elementFromPoint(u, v)?.id !== 'gl'),
    }
  })
const place = (page, [x, z]) => page.evaluate((at) => project(...at), [x, z])
const away = ([x, y], [u, v]) => Math.hypot(x - u, y - v)
// How far the picture of one page is from the other's, px.
const apart = (a, b) => Math.max(...a.points.map((point, i) => away(point, b.points[i])))
async function expectAlike(pages, tag) {
  const [a, b] = await both(pages, look)
  expect(apart(a, b), `${tag}: px between the two pages`).toBeLessThan(0.05)
}
// Nothing of a list that was closed is left: elsewhere, another size leaves the view alone.
async function expectNothingLeft(page, tag) {
  await page.evaluate(() => {
    stop()
    Object.assign(camera, { x: 730, z: 730, span: 15 })
  })
  await resize(page, SIDEWAYS)
  const left = await page.evaluate(() => {
    const [u, v] = project(camera.x, camera.z, focusY())
    return [camera.x, camera.z, camera.span, u - width / 2, v - height / 2, sheet]
  })
  expect(left, `${tag}: nothing is left behind`).toEqual([730, 730, 15, 0, 0, ''])
}

function registerViewListSuite(test, engine) {
  for (const room of [false, true])
    test.describe(`${engine}, ROOM_MEASURES ${room ? 'on' : 'off'}`, () => {
      test.setTimeout(120_000)
      const tagOf = (...words) => `${words.flat().join(' ')} (SEED=${seed})`
      const play = async (page) => {
        const { plain } = await samples()
        await page.evaluate(
          (work) =>
            startPlay({
              work: (ROOM_MEASURES ? savingReadWork(work) : parseWork(work)).work,
              id: null,
              kept: null,
              played: null,
              cleared: null,
            }),
          room ? inn : plain(),
        )
        await still(page)
      }

      const visitors = (browser, file = 'Build') => Promise.all([open(browser, file, room), open(browser, file, room)])

      test('opened and closed, it is as if it had never been there, whatever the sizes between', async ({
        browser,
      }) => {
        const roll = dice(room ? 3611 : 3601),
          pages = await visitors(browser),
          [page] = pages
        const cases = [[SIDEWAYS], [SIDEWAYS, UPRIGHT], [[390, 380], UPRIGHT], [[390, 620], UPRIGHT]]
        while (cases.length < 14) cases.push(Array.from({ length: 1 + (cases.length % 3) }, () => pick(roll, SIZES)))
        for (const [n, sizes] of cases.entries()) {
          const scene = n < 10 ? 'plan' : ['walk', 'play'][n % 2],
            from = n < 4 || scene === 'play' ? UPRIGHT : pick(roll, SIZES),
            // What is pressed before the sizes, and after them.
            [opens, closes] = n < 4 || scene !== 'plan' ? [[LIST], [LIST]] : pick(roll, WAYS),
            view = someView(roll, n % 3 !== 2),
            tag = tagOf(scene, opens, from, 'to', sizes.join(' to '), closes)
          await both(pages, (p) => resize(p, from))
          await both(pages, (p) => start(p, view))
          if (scene === 'walk') await both(pages, (p) => p.evaluate(() => buildingView('walk')))
          if (scene === 'play') await both(pages, play)
          for (const press of opens) await tap(page, press)
          expect((await look(page)).list, tag).toBe('view')
          for (const size of sizes) await both(pages, (p) => resize(p, size))
          for (const press of closes) await tap(page, press)
          await expectAlike(pages, tag)
          if (scene === 'play') await both(pages, (p) => p.evaluate(() => leavePlay()))
          else await expectNothingLeft(page, tag)
        }
      })

      test('a building that was wholly in view stays so beside the list, turned, tilted and in another size', async ({
        browser,
      }) => {
        const roll = dice(room ? 3621 : 3602),
          page = await open(browser, 'Build', room)
        for (let round = 0; round < 6; round++) {
          const from = pick(roll, SIZES)
          await resize(page, from)
          await start(page, someView(roll, true))
          expect(await page.evaluate(() => inView(boxOf(nearbyFootprint()))), tagOf(from)).toBe(true)
          await tap(page, LIST)
          const done = [from.join('x')]
          for (let k = 0; k < 8; k++) {
            const { free, box, span, covered } = await look(page),
              tag = tagOf(done)
            // The view may not go farther away than span 64: what is too large even then is shown by its middle.
            for (const [low, high] of [
              [0, 2],
              [1, 3],
            ])
              if (box[high] - box[low] <= free[high] - free[low] - 12) {
                expect(box[low], tag).toBeGreaterThan(free[low] - 0.5)
                expect(box[high], tag).toBeLessThan(free[high] + 0.5)
              } else {
                expect(span, tag).toBeGreaterThan(63.9)
                expect(Math.abs(box[low] + box[high] - free[low] - free[high]), tag).toBeLessThan(3)
              }
            if (span < 63.9) expect(covered, `${tag}: corners under a bar`).toEqual([])
            const next = roll() < 0.4 ? pick(roll, SIZES) : pick(roll, TURNS)
            done.push(Array.isArray(next) ? next.join('x') : next)
            if (Array.isArray(next)) await resize(page, next)
            else await tap(page, next)
          }
        }
      })

      test('what the visitor chose beside the list is kept: at once, there and back, and when it closes', async ({
        browser,
      }) => {
        const roll = dice(room ? 3631 : 3603),
          pages = await visitors(browser),
          [page, other] = pages
        const first = [...MOVES.slice(0, 5), 'drag', 'two', ...TURNS.slice(0, 3)]
        for (const [n, press] of first.entries()) {
          const from = pick(roll, SIZES),
            [near, back] = [pick(roll, SIZES), pick(roll, SIZES)],
            view = someView(roll, n % 4 !== 3)
          await both(pages, (p) => resize(p, from))
          await both(pages, (p) => start(p, view))
          const { span } = await look(page)
          await both(pages, (p) => tap(p, LIST))
          const before = await look(page),
            [x, y] = before.middle,
            far = 0.22 * Math.min(...from),
            [wide, high] = [before.free[2] - before.free[0], before.free[3] - before.free[1]],
            // Fingers go, and two lie, along the longer side of what is free.
            pull = wide > high ? [roll(20, 40), roll(-9, 9)] : [roll(-9, 9), roll(20, 40)],
            pair = [x, y, Math.max(wide, high) * 0.5, wide > high ? 0 : Math.PI / 2]
          // How far the map goes with the press, where that is what it does.
          const goes = {
            '#goUp': [0, far],
            '#goDown': [0, -far],
            '#goLeft': [far, 0],
            '#goRight': [-far, 0],
            '#plus': [0, 0],
            two: [0, 0],
            drag: pull,
          }[press]
          await both(pages, (p) => {
            if (press === 'drag') return drag(p, [x - pull[0], y - pull[1]], [x, y])
            if (press === 'two') return two(p, pair, [x, y, pair[2] * 1.2, pair[3] + 0.3])
            return tap(p, press)
          })
          const tag = tagOf(press, from, 'to', near, 'to', back)
          if (goes)
            expect(
              away(await place(page, before.held), [x + goes[0], y + goes[1]]),
              `${tag}: px off, at the press`,
            ).toBeLessThan(press === 'two' ? 4 : 1.5)
          // Back to the very view the list opened with is a view that was not moved.
          if (press !== '#higher' && roll() < 0.5) await both(pages, (p) => tap(p, '#lower'))
          const chosen = await look(page)
          await tap(other, LIST) // the other visitor closes it first
          await both(pages, (p) => resize(p, near))
          await resize(page, from)
          // A turned building that is too large beside the list is shown from farther away, about the middle of the
          // canvas: what is in the middle of the free part goes by as much of its way from there.
          const slack = goes
            ? 0
            : away(
                chosen.middle,
                from.map((v) => v / 2),
              ) * Math.max(0, 1 - span / chosen.span)
          expect(apart(await look(page), chosen), `${tag}: px off, there and back`).toBeLessThan(slack + 0.05)
          await both(pages, (p) => resize(p, back))
          const beside = await look(page)
          await tap(page, LIST)
          const closed = await look(page)
          if (goes) {
            const moved = away(await place(page, beside.held), closed.middle)
            expect(moved, `${tag}: px from the middle, after closing`).toBeLessThan(1)
            await expectAlike(pages, `${tag}, closed before the sizes or after`)
          } else if (beside.out < 0.5) expect(closed.out, `${tag}: px of the building cut by closing`).toBeLessThan(0.5)
          await expectNothingLeft(page, tag)
        }
      })

      test('each button of the list after a drag: what is in view stays so when the list closes', async ({
        browser,
      }) => {
        const roll = dice(room ? 3641 : 3604),
          page = await open(browser, 'Build', room)
        for (const [n, press] of [...TURNS, ...MOVES, '#goMade', ...VIEWS].entries()) {
          const size = [UPRIGHT, [844, 390]][n % 2]
          await resize(page, size)
          await start(page, { ...someView(roll, true), push: [0, 0], span: roll(13, 20) })
          const { free, middle } = await look(page)
          const far = [0, 1].map((i) => (free[i + 2] - free[i]) * roll(-0.2, 0.2))
          await drag(
            page,
            middle.map((v, i) => v - far[i]),
            middle,
          )
          const watched = await page.evaluate(() => inView(boxOf(nearbyFootprint()))),
            tag = tagOf(press, 'at', size, 'after a drag of', far.map(Math.round))
          await tap(page, LIST)
          await tap(page, press)
          const pressed = await look(page)
          if (pressed.list) await tap(page, LIST)
          if (watched && (!pressed.list || pressed.out < 0.5))
            expect((await look(page)).out, `${tag}: px of the building cut`).toBeLessThan(1)
          await expectNothingLeft(page, tag)
        }
      })

      test('a step back and on again is shown in the free part, with the list open', async ({ browser }) => {
        const roll = dice(room ? 3651 : 3605),
          page = await open(browser, 'Build', room)
        for (let n = 0; n < 8; n++) {
          const size = [UPRIGHT, [844, 390], [390, 620], SIDEWAYS][n % 4],
            spot = [760 + Math.round(roll(-24, 24)), 756 + Math.round(roll(12, 24)) * (roll() < 0.5 ? 1 : -1)]
          await resize(page, size)
          await start(page, someView(roll))
          await page.evaluate(([x, z]) => {
            const i = cell(x, z),
              was = new Map([[i, draft.get(i)]])
            setCell(i, addItem(0, WALL))
            commit(was)
          }, spot)
          await tap(page, LIST)
          for (const step of ['back', 'on', 'back']) {
            const tag = tagOf(step, 'at', size, 'for', spot)
            if (step === 'on') {
              await page.keyboard.press('Control+Shift+z')
              await still(page)
            } else await tap(page, '#undo')
            const [u, v] = await place(page, [spot[0] + 0.5, spot[1] + 0.5]),
              { free, list } = await look(page)
            expect(list, tag).toBe('view')
            expect([u > free[0], u < free[2], v > free[1], v < free[3]], `${tag}: ${[u, v]} in ${free}`).toEqual(
              Array(4).fill(true),
            )
            expect(await page.evaluate((at) => document.elementFromPoint(...at)?.id, [u, v]), tag).toBe('gl')
          }
        }
      })

      test('past the size of a phone the list is closed, and stays so', async ({ browser }) => {
        const pages = await visitors(browser),
          [page] = pages,
          roll = dice(room ? 3661 : 3606)
        for (const [small, large] of [
          [UPRIGHT, [681, 561]],
          [
            [800, 560],
            [800, 561],
          ],
          [
            [680, 700],
            [1024, 768],
          ],
        ])
          for (const press of [null, '#goUp']) {
            const tag = tagOf(small, 'to', large, press ?? ''),
              view = someView(roll, true)
            await both(pages, (p) => resize(p, small))
            await both(pages, (p) => start(p, view))
            await tap(page, LIST)
            if (press) await tap(page, press)
            await both(pages, (p) => resize(p, large))
            expect((await look(page)).list, tag).toBe('')
            if (!press) await expectAlike(pages, tag)
            if (room && !press && large[0] > 1000) {
              // The list of furniture beside the scene moves the picture for itself, as ever.
              await both(pages, (p) => tap(p, '#furnOpen'))
              await both(pages, (p) => resize(p, [964, 728]))
              await expectAlike(pages, `${tag}, with the furniture`)
              await both(pages, (p) => tap(p, '#furnOpen'))
            }
            await both(pages, (p) => resize(p, small))
            expect((await look(page)).list, tag).toBe('')
            if (!press) await expectAlike(pages, tag)
            await expectNothingLeft(page, tag)
          }
      })

      test('the whole map, and つくる pressed with the list open', async ({ browser }) => {
        const pages = await visitors(browser, '3D'),
          [page, other] = pages
        await tap(page, LIST)
        for (const size of [SIDEWAYS, [390, 620], [844, 390]]) await both(pages, (p) => resize(p, size))
        await tap(other, LIST)
        await expectAlike(pages, tagOf('whole map, the list opened before the sizes or after'))
        await both(pages, (p) => tap(p, LIST))
        await expectAlike(pages, tagOf('whole map, closed'))
        for (const size of [UPRIGHT, SIDEWAYS]) {
          await resize(page, size)
          await page.evaluate(() => {
            setEditing(false)
            fly(shots.all())
          })
          await still(page)
          await tap(page, LIST)
          await tap(page, '#studio')
          const { held } = await look(page)
          await tap(page, LIST)
          expect(away(await place(page, held), (await look(page)).middle), tagOf('つくる', size)).toBeLessThan(1)
        }
      })

      test('the bars change while the list is open, and then the size: what was chosen is kept', async ({
        browser,
      }) => {
        const roll = dice(room ? 3671 : 3607)
        for (const [file, press] of [
          ['3D', '#studio'],
          ['Build', '#undo'],
        ]) {
          const pages = await visitors(browser, file),
            [page, other] = pages
          // As Safari does it: no word of the new size, and a frame is drawn in it before the page finds out.
          await page.evaluate(() => {
            addEventListener('resize', (e) => e.stopImmediatePropagation(), true)
            const draw = () => {
              render()
              requestAnimationFrame(draw)
            }
            draw()
          })
          for (const [from, to] of [
            [SIDEWAYS, UPRIGHT],
            [UPRIGHT, SIDEWAYS],
            [
              [320, 480],
              [844, 350],
            ],
          ]) {
            const move = pick(roll, MOVES),
              view = someView(roll, false),
              tag = tagOf(press, move, from, 'to', to)
            await both(pages, (p) => resize(p, from))
            if (file === '3D') await both(pages, (p) => p.evaluate(() => setEditing(false)))
            else {
              await both(pages, (p) => start(p, view))
              await both(pages, (p) =>
                p.evaluate(() => {
                  const i = cell(762, 760),
                    was = new Map([[i, draft.get(i)]])
                  setCell(i, addItem(0, WALL))
                  commit(was)
                }),
              )
            }
            for (const next of [LIST, press, move]) await both(pages, (p) => tap(p, next))
            const chosen = await look(page)
            await tap(other, LIST)
            await both(pages, (p) => resize(p, to))
            await resize(page, from)
            expect(apart(await look(page), chosen), `${tag}: px off, there and back`).toBeLessThan(0.05)
            await resize(page, to)
            await tap(page, LIST)
            await expectAlike(pages, `${tag}, closed before the size or after`)
          }
        }
      })
    })
}

module.exports = { registerViewListSuite }
