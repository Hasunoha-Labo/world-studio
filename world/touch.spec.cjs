// A phone: one finger does what the tool does, two fingers always move the view.
const { test, expect } = require('@playwright/test')
const { patient, seed, dice, samples, fileEntry, visitor, fingers } = require('./studio-kit.cjs')
test.use({ channel: 'chrome', viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
const entry = fileEntry('Sandbox')
// The full check runs at background priority, where a frame takes several times as long.
test.describe.configure({ timeout: 120_000 })

const view = (page) => page.evaluate(() => ({ ...camera }))
// A gesture of two fingers that holds the map: never both of them straight up or down, which tilts.
const sideStep = (roll, far) => {
  const dx = roll(-far, far)
  return [dx, dx * roll(-1.2, 1.2)]
}
// Two fingers do nothing until they have gone far enough to tell a tilt from the rest: 6 px each, or
// one of them 24. `make` is asked for a gesture until it is one of those.
function gesture(from, make) {
  const to = make(),
    end = ({ x, y, spread, angle }, side) => [x + (side * Math.cos(angle) * spread) / 2, y + (side * Math.sin(angle) * spread) / 2], // prettier-ignore
    [near, far] = [1, -1].map((side) => Math.hypot(...end(to, side).map((v, k) => v - end(from, side)[k]))).toSorted((p, q) => p - q) // prettier-ignore
  return near >= 7 || far >= 25 ? to : gesture(from, make)
}
const state = (page) =>
  page.evaluate(() => ({
    cells: draft.size + (ROOM_MEASURES ? roomPlan().byCell.size : 0),
    heights: raised.size,
    undo: past.length,
  }))

test.beforeEach(async ({ page }) => {
  page.on('pageerror', (e) => {
    throw e
  })
  await patient(page)
  await page.goto(entry)
  await expect(page.locator('#load')).toBeHidden()
  await expect(page.locator('#count')).toHaveText('変えた所 0 マス')
})

test('two fingers carry the map point between them, whatever the tool', async ({ page }) => {
  const touch = await fingers(page)
  // 高くする is in the other tool set, behind the 高さ switch.
  for (const [n, tool] of ['見まわす', '道', '松の木', '高くする'].entries()) {
    const roll = dice(n)
    if (tool === '高くする') await visitor(page, true).press('高さ')
    const say = (what) => `${tool}: ${what} (SEED=${seed})`
    await visitor(page, true).press(tool)
    const from = { x: roll(120, 270), y: roll(300, 520), spread: roll(90, 150), angle: roll(-3, 3) }
    const to = gesture(from, () => {
      const [dx, dy] = sideStep(roll, 60)
      return {
        x: from.x + dx,
        y: from.y + dy,
        spread: from.spread * roll(0.6, 1.7),
        angle: from.angle + roll(-1, 1),
      }
    })
    const before = await view(page)
    const held = await page.evaluate(([x, y]) => ground(x, y), [from.x, from.y])
    await touch.two(from, to)
    const after = await view(page)
    const [u, v] = await page.evaluate(([x, z]) => project(x, z), held)
    expect(Math.hypot(u - to.x, v - to.y), say('the held point stays under the fingers')).toBeLessThan(3)
    expect(after.span / before.span, say('the view scales with the fingers')).toBeCloseTo(from.spread / to.spread, 1)
    expect(after.a - before.a, say('the view turns with the fingers')).toBeCloseTo(from.angle - to.angle, 1)
    expect(await state(page), say('nothing is drawn')).toEqual({ cells: 0, heights: 0, undo: 0 })
  }
})

test('a finger that draws right beside a bar does not press the button next to it', async ({ page }) => {
  const touch = await fingers(page)
  const v = visitor(page, true)
  await v.press('道')
  await page.evaluate(() => {
    window.clicked = []
    addEventListener('click', (e) => window.clicked.push(e.target.closest('button')?.id), true)
  })
  const looks = page.locator('#look')
  let tried = 0
  for (const viewport of [
    { width: 390, height: 844 },
    { width: 844, height: 390 },
  ]) {
    await page.setViewportSize(viewport)
    await v.frame()
    // The points of the scene 2 px beside a bar, next to each of its buttons.
    const points = await page.evaluate(() => {
      const out = []
      for (const node of document.querySelectorAll('#bars button')) {
        const bar = (node.closest('.float') ?? node).getBoundingClientRect(),
          { left, top, width: w, height: h } = node.getBoundingClientRect()
        if (!w) continue
        for (const [x, y] of [
          [left + w / 2, bar.top - 2],
          [bar.left - 2, top + h / 2],
          [bar.right + 2, top + h / 2],
        ])
          if (document.elementFromPoint(x, y)?.id === 'gl') out.push([x, y, node.id])
      }
      return out
    })
    for (const [x, y, name] of points) {
      tried++
      await touch.start([[x, y]])
      await touch.move([[x + 3, y]])
      await touch.end()
      // A press of its own afterwards: a click the touch caused would have come before it.
      await looks.tap()
      await expect.poll(() => page.evaluate(() => window.clicked.length)).toBeGreaterThan(0)
      expect(await page.evaluate(() => window.clicked.splice(0)), 'after a touch beside ' + name).toEqual(['look'])
      await v.press('道')
      await page.evaluate(() => window.clicked.splice(0))
    }
  }
  expect(tried, 'places beside a button').toBeGreaterThan(5)
})

test('one finger draws with a drawing tool and moves the map with the move tool', async ({ page }) => {
  const touch = await fingers(page)
  await visitor(page, true).press('道')
  const before = await view(page)
  await touch.drag([150, 420], [240, 470])
  expect((await state(page)).cells).toBeGreaterThan(0)
  expect(await view(page)).toEqual(before)

  await visitor(page, true).press('見まわす')
  const drawn = await state(page)
  const held = await page.evaluate(() => ground(150, 420))
  await touch.drag([150, 420], [240, 470])
  const [u, v] = await page.evaluate(([x, z]) => project(x, z), held)
  // The finger is lifted while still moving, so the map may slide a little further the same way.
  expect(u).toBeGreaterThan(236)
  expect(v).toBeGreaterThan(466)
  expect(await state(page)).toEqual(drawn)
})

test('a second finger does not undo a stroke that is well under way', async ({ page }) => {
  const touch = await fingers(page)
  await visitor(page, true).press('道')
  await touch.start([[150, 420]])
  for (let i = 1; i <= 10; i++) await touch.move([[150 + i * 9, 420]])
  await page.evaluate(() => (stroke.born -= 1000))
  const before = await view(page)
  await touch.start([
    [240, 420],
    [300, 600],
  ])
  await touch.move([
    [240, 420],
    [320, 640],
  ])
  await touch.end()
  expect((await state(page)).cells).toBeGreaterThan(0)
  expect(await view(page)).toEqual(before)
})

// A tablet has the round control; a phone has buttons for the same (aim.spec.cjs, L4).
test('the round control looks from any side and from level to straight down', async ({ page }) => {
  await page.setViewportSize({ width: 810, height: 1010 })
  const box = await page.locator('#orbit').boundingBox()
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2]
  const touch = await fingers(page)
  const start = await view(page)
  await touch.drag([x, y], [x + 90, y], 6)
  const turned = await view(page)
  expect(Math.abs(turned.a - start.a)).toBeGreaterThan(0.9)
  expect(turned.p).toBeCloseTo(start.p, 5)
  await touch.drag([x, y], [x, y + 400], 10)
  expect((await view(page)).p).toBeCloseTo(1.56, 5)
  await touch.drag([x, y], [x, y - 400], 10)
  expect((await view(page)).p).toBeCloseTo(await page.evaluate(() => PITCH_LOW), 5)
  expect(await page.evaluate(() => gl.getError())).toBe(0)
  const drawn = await page.evaluate(() => {
    render()
    const pixel = new Uint8Array(4)
    gl.readPixels(canvas.width / 2, canvas.height / 2, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel)
    return pixel[3]
  })
  expect(drawn).toBeGreaterThan(0)
})

// The states that works added: a work on the stamp, and a play seen from outside and from inside.
for (const [held, viewport] of [
  ['upright', { width: 390, height: 844 }],
  ['sideways', { width: 844, height: 390 }],
]) {
  test.describe('a phone held ' + held, () => {
    test.use({ viewport })
    test('two fingers move the view while a work is placed and during a play, and do nothing else', async ({
      page,
    }) => {
      const touch = await fingers(page)
      const { walkIn, frame } = visitor(page, true)
      const inn = () =>
        (ROOM_MEASURES
          ? savingReadWork({
              format: 'goccha.building',
              version: 2,
              title: '宿',
              author: 'みなと',
              note: '',
              goals: ['bed'],
              building: structuredClone(SAMPLE_INN_BUILDING),
            })
          : parseWork({
              format: 'goccha.building',
              version: 1,
              title: '宿',
              author: 'みなと',
              use: 'inn',
              rows: footprint,
              goals: ['b'],
            })
        ).work
      const STATES = [
        ['a work on the stamp', () => page.evaluate(`startPlacing({ id: null, work: (${inn})() })`)],
        [
          'a play, outside',
          () => page.evaluate(`cancelPlacing(), startPlay({ id: null, kept: null, work: (${inn})() })`),
        ],
        ['a play, inside', walkIn],
      ]
      // What a gesture must leave alone: the world, the stamp, and the record of the play.
      const untouched = () =>
        page.evaluate(() => [
          draft.size,
          raised.size,
          past.length,
          Boolean(placing),
          playing && [playing.at, playing.path.length, playing.misses.length, playing.plan.length],
        ])
      for (const [n, [name, enter]] of STATES.entries()) {
        const roll = dice(10 + n)
        const say = (what) => `${name}: ${what} (SEED=${seed})`
        await enter()
        // The controls of the new state are on the screen once it has been drawn.
        await frame()
        // Both fingers come down on the scene, wherever this screen leaves it free.
        const tries = Array.from({ length: 60 }, () => ({
          x: roll(60, viewport.width - 60),
          y: roll(60, viewport.height - 60),
          spread: roll(70, 120),
          angle: roll(-3, 3),
        }))
        const free = await page.evaluate(
          (list) =>
            list.filter(({ x, y, spread, angle }) =>
              [1, -1].every(
                (side) =>
                  document.elementFromPoint(
                    x + (side * Math.cos(angle) * spread) / 2,
                    y + (side * Math.sin(angle) * spread) / 2,
                  )?.id === 'gl',
              ),
            ),
          tries,
        )
        expect(free.length, say('there is room for two fingers')).toBeGreaterThan(0)
        const [from] = free
        const to = gesture(from, () => {
          const [dx, dy] = sideStep(roll, 30)
          return {
            x: from.x + dx,
            y: from.y + dy,
            spread: from.spread * roll(0.7, 1.5),
            angle: from.angle + roll(-0.8, 0.8),
          }
        })
        const before = await view(page)
        const was = await untouched()
        const point = await page.evaluate(([x, y]) => ground(x, y), [from.x, from.y])
        await touch.two(from, to)
        const after = await view(page)
        const [u, v] = await page.evaluate(([x, z]) => project(x, z), point)
        expect(Math.hypot(u - to.x, v - to.y), say('the held point stays under the fingers')).toBeLessThan(3)
        expect(after.span / before.span, say('the view scales with the fingers')).toBeCloseTo(
          from.spread / to.spread,
          1,
        )
        expect(after.a - before.a, say('the view turns with the fingers')).toBeCloseTo(from.angle - to.angle, 1)
        expect(await untouched(), say('nothing else happens')).toEqual(was)
      }
    })
  })
}

// ---- What a finger must never do, wherever it comes down.
const inn = () =>
  (ROOM_MEASURES
    ? savingReadWork({
        format: 'goccha.building',
        version: 2,
        title: '宿',
        author: 'みなと',
        note: '',
        goals: ['bed'],
        building: structuredClone(SAMPLE_INN_BUILDING),
      })
    : parseWork({
        format: 'goccha.building',
        version: 1,
        title: '宿',
        author: 'みなと',
        use: 'inn',
        rows: footprint,
        goals: ['b'],
      })
  ).work
const drawn = (page) =>
  page.evaluate(() =>
    JSON.stringify([
      [...draft],
      [...raised],
      past.length,
      future.length,
      stamps,
      [...theirs],
      ...(ROOM_MEASURES ? [worldBuildings] : []),
    ]),
  )
const zoom = (page) => page.evaluate(() => [visualViewport.scale, visualViewport.width === innerWidth])

for (const [held, viewport] of [
  ['upright', { width: 390, height: 699 }],
  ['sideways', { width: 750, height: 280 }],
]) {
  test.describe('a phone held ' + held, () => {
    test.use({ viewport })

    test('two fingers, wherever each comes down, never draw and never zoom the page itself', async ({ page }) => {
      test.setTimeout(240_000)
      const touch = await fingers(page)
      const v = visitor(page, true)
      // Screens with every kind of surface: the scene, tool rows, panels, and both dialogs.
      const SCREENS = [
        ['地面 with 道', () => v.press('道')],
        ['高さ with 高くする', async () => (await v.press('高さ'), v.press('高くする'))],
        ['建物 with かべ', async () => (await v.press('建物'), await v.press('宿屋の見本'), v.press('かべ'))],
        ['建物, with the list of tools open', () => v.press('道具')],
        ['建物, with the ways to look open', () => v.press('見かた')],
        ['a work on the stamp', () => page.evaluate(`startPlacing({ id: null, work: (${inn})() })`)],
        [
          'the form of a work',
          async () => (
            await page.evaluate(() => cancelPlacing()),
            await v.press('作品'),
            v.choose('＋ いまの建物を作品にする')
          ),
        ],
        ['the design dialog', async () => (await page.evaluate(() => closeWorks()), v.press('保存・読みこみ'))],
      ]
      for (const [n, [name, enter]] of SCREENS.entries()) {
        const roll = dice(30 + n)
        await enter()
        await v.frame()
        const points = Array.from({ length: 80 }, () => [roll(12, viewport.width - 12), roll(12, viewport.height - 12)])
        const onScene = await page.evaluate(
          (list) => list.map(([x, y]) => document.elementFromPoint(x, y)?.id === 'gl'),
          points,
        )
        const scene = points.filter((_p, k) => onScene[k]),
          other = points.filter((_p, k) => !onScene[k])
        expect(other.length, name + ': some of the screen is not scene').toBeGreaterThan(0)
        // Each finger on the scene or off it; put down together, or one just after the other.
        const kinds = [
          [other, other, 'both off the scene'],
          [other, scene, 'the first off the scene'],
          [scene, other, 'the second off the scene'],
          [scene, scene, 'both on the scene'],
        ]
        for (const [first, second, where] of kinds) {
          if (!first.length || !second.length) continue
          for (let turn = 0; turn < 2; turn++) {
            const a = first[Math.floor(roll(0, first.length))],
              b = second[Math.floor(roll(0, second.length))]
            // The fingers spread apart, as they do to make something larger.
            const away = (p, q) => {
              const far = Math.hypot(p[0] - q[0], p[1] - q[1]) || 1
              const push = roll(40, 90)
              return [
                Math.min(Math.max(p[0] + ((p[0] - q[0]) / far) * push, 4), viewport.width - 4),
                Math.min(Math.max(p[1] + ((p[1] - q[1]) / far) * push, 4), viewport.height - 4),
              ]
            }
            const ways = [
              [a, away(a, b)],
              [b, away(b, a)],
            ]
            const together = roll() < 0.5
            const said = `${name}, ${where}, ${together ? 'together' : 'one after the other'}: ${[a, b].map((p) => p.map(Math.round))} (SEED=${seed})`
            const before = await drawn(page)
            if (together) {
              await touch.start([a, b])
              for (let i = 1; i <= 5; i++)
                await touch.move(
                  ways.map(([p, to]) => [p[0] + ((to[0] - p[0]) * i) / 5, p[1] + ((to[1] - p[1]) * i) / 5]),
                )
              await touch.end()
            } else await touch.each(...ways, 5)
            await v.frame()
            expect(await drawn(page), said + ': nothing is drawn').toBe(before)
            expect(await zoom(page), said + ': the page is as large as it was').toEqual([1, true])
          }
        }
      }
    })
  })
}

test('a visitor who only looks around changes nothing: every mode opens with the tool that moves the view', async ({
  page,
}) => {
  const touch = await fingers(page)
  const v = visitor(page, true)
  const { plain } = await samples()
  // A stroke with one finger, across what stands in the middle of the view.
  const lookAround = async (said, roll) => {
    await v.frame()
    const before = await drawn(page)
    const from = await v.freePoint(roll),
      to = await v.freePoint(roll)
    const was = await view(page)
    await touch.drag(from, to, 4)
    expect(await drawn(page), said + ': nothing is changed').toBe(before)
    const now = await view(page)
    if (Math.hypot(from[0] - to[0], from[1] - to[1]) > 20)
      expect([now.x, now.z], said + ': the view moved').not.toEqual([was.x, was.z])
  }
  // Every way into a mode: a page being opened, the mode switch, and coming back from somewhere.
  const WAYS = {
    'the sandbox page': () => v.open(entry),
    'the building page': () => v.open(fileEntry('Build')),
    'the wide view, then つくる': async () => (await v.open(fileEntry('3D')), v.press('つくる')),
    地面: () => v.press('地面'),
    高さ: () => v.press('高さ'),
    建物: () => v.press('建物'),
    'the inn sample': async () => (await v.press('建物'), v.press('宿屋の見本')),
    'a play that was left': async () => {
      expect(await v.readFile(plain())).toBe('detail')
      await v.choose('あそぶ')
      await v.hit(page.locator('#playQuit'))
      await v.choose('やめる')
      await v.hit(page.locator('#worksClose'))
      await page.waitForFunction(() => !playing)
    },
    'a work that was put down': async () => {
      expect(await v.readFile(plain())).toBe('detail')
      await v.choose('自分のワールドに置く')
      await v.press('ここに置く')
      await expect(page.locator('#stampBar')).toBeHidden()
    },
    'a work that was not put down': async () => {
      expect(await v.readFile(plain())).toBe('detail')
      await v.choose('自分のワールドに置く')
      await v.press('置くのをやめる')
    },
  }
  const TOOLS = { 地面: ['道', '水', '草地'], 高さ: ['高くする', '低くする'], 建物: ['ゆか', 'かべ', 'けしゴム'] }
  const roll = dice(50)
  const names = Object.keys(WAYS)
  const modeName = () => page.locator('#modes button[aria-pressed="true"]').textContent()
  const done = []
  for (let n = 0; n < 16; n++) {
    // The first three are the pages themselves; after that, any way in, in any order.
    const name = n < 3 ? names[n] : names[3 + Math.floor(roll(0, names.length - 3))]
    // The mode the visitor is already in is not entered by pressing its name again.
    if (name === (await modeName())) continue
    done.push(name)
    const said = `after ${done.join(' → ')} (SEED=${seed})`
    await WAYS[name]()
    await lookAround(said, roll)
    // The visitor then picks a tool of the mode they are in and uses it, as the next way in finds it.
    const mode = await modeName()
    const tool = TOOLS[mode][Math.floor(roll(0, TOOLS[mode].length))]
    done.push(tool)
    await v.press(tool)
    await touch.drag(await v.freePoint(roll), await v.freePoint(roll), 3)
  }
  expect(JSON.parse(await drawn(page))[2], `the tools do draw once they are chosen (SEED=${seed})`).toBeGreaterThan(0)
})

test('a line in a building is as whole when the finger is fast as when it is slow', async ({ page }) => {
  const touch = await fingers(page)
  const v = visitor(page, true)
  await v.press('建物')
  // The cells of the line that are joined to its first cell, by steps to a neighbour, corners included.
  const joined = (list) =>
    page.evaluate((cells) => {
      const todo = new Set(cells)
      const walk = [cells[0]]
      todo.delete(cells[0])
      while (walk.length) {
        const [x, z] = pos(walk.pop())
        for (let u = -1; u <= 1; u++)
          for (let w = -1; w <= 1; w++) if (todo.delete(cell(x + u, z + w))) walk.push(cell(x + u, z + w))
      }
      return cells.length - todo.size
    }, list)
  // Where a line passes from one cell to the next over a corner, although a cell beside it was free:
  // walls, floors and rugs do not meet there.
  const cornerGaps = (lists) =>
    page.evaluate(
      (all) =>
        all.map((cells) => {
          const line = new Set(cells)
          return cells.filter((i) => {
            const [x, z] = pos(i)
            return [-1, 1].some(
              (u) =>
                line.has(cell(x + u, z + 1)) &&
                [cell(x + u, z), cell(x, z + 1)].every((k) => !line.has(k)) &&
                [cell(x + u, z), cell(x, z + 1)].some((k) => suitable(k)),
            )
          }).length
        }),
      lists,
    )
  // Whether nothing can be in the way between two points: every cell on the line, and every one
  // around it, takes a part. A finger heard of less often may pass over a cell beside the line.
  const isClear = (from, to) =>
    page.evaluate(
      ([[x0, y0], [x1, y1]]) =>
        Array.from({ length: 101 }, (_v, k) => ground(x0 + ((x1 - x0) * k) / 100, y0 + ((y1 - y0) * k) / 100)).every(
          ([x, z]) =>
            [-1, 0, 1].every((u) => [-1, 0, 1].every((w) => suitable(cell(Math.floor(x) + u, Math.floor(z) + w)))),
        ),
      [from, to],
    )
  async function someLine(roll, clear) {
    const from = await v.freePoint(roll),
      to = await v.freePoint(roll)
    const long = Math.hypot(from[0] - to[0], from[1] - to[1]) > 80
    return long && (!clear || (await isClear(from, to))) ? [from, to] : someLine(roll, clear)
  }
  for (const [n, [tool, clear]] of [
    ['かべ', true],
    ['ゆか', true],
    ['かべ', false],
    ['ゆか', false],
    ['かべ', false],
    ['ゆか', false],
  ].entries()) {
    const roll = dice(60 + n)
    await v.press(tool)
    const [from, to] = await someLine(roll, clear)
    const said = `${tool} from ${from.map(Math.round)} to ${to.map(Math.round)} (SEED=${seed})`
    const lines = []
    // The same line, from a finger that the page hears of once, a few times, and at every step.
    for (const steps of [40, 1, 2, 5]) {
      await touch.drag(from, to, steps)
      lines.push(
        await page.evaluate(() =>
          [...(ROOM_MEASURES ? roomPlan().byCell.keys() : draft.keys())].toSorted((a, b) => a - b),
        ),
      )
      if (!(await v.button('1つもどす').isDisabled())) await v.press('1つもどす')
      await expect(page.locator('#count')).toHaveText('変えた所 0 マス')
    }
    expect(await cornerGaps(lines), said + ': cells that meet only at a corner, each line').toEqual([0, 0, 0, 0])
    if (!clear) continue
    // With nothing in the way every line is whole, and a faster one as long as the slow one.
    for (const [k, line] of lines.entries()) {
      expect(line.length, said + ': as long, line ' + k).toBeGreaterThanOrEqual(Math.max(4, lines[0].length - 2))
      expect(await joined(line), said + ': no gap, line ' + k).toBe(line.length)
    }
  }
  // Lines that pass right beside a tree or the water, where a cell on the way takes no part. A finger
  // seldom meets a corner there, so the page is told of the cells it would enter.
  const roll = dice(70)
  const turns = Array.from({ length: 4000 }, () => Array.from({ length: 12 }, () => roll()))
  for (const tool of ['かべ', 'ゆか']) {
    await v.press(tool)
    const laid = await page.evaluate((all) => {
      const blocked = []
      for (let i = 0; i < W * H; i++) if (!suitable(i)) blocked.push(i)
      return all.map(([where, u, w, slant, flip, ...steps]) => {
        const [x0, z0] = pos(blocked[Math.floor(where * blocked.length)])
        // One cell further with every step, straight on or over a corner, as a straight line goes.
        const [ahead, aside] = [u < 0.5 ? 1 : -1, w < 0.5 ? 1 : -1]
        stroke = { ...blankStroke(), pointer: 1 }
        let side = Math.floor(slant * 5) - 2
        for (const [k, step] of steps.entries()) {
          if (step < 0.5) side += aside
          const [x, z] = flip < 0.5 ? [x0 + ahead * (k - 3), z0 + side] : [x0 + side, z0 + ahead * (k - 3)]
          if (x >= 0 && z >= 0 && x < W && z < H) extendStroke(cell(x, z))
        }
        const line = [...(ROOM_MEASURES ? roomPlan().byCell.keys() : draft.keys())]
        endStroke({ pointerId: 1, type: 'pointercancel' })
        return line
      })
    }, turns)
    expect(laid.filter((line) => line.length > 3).length, `${tool}: lines were laid (SEED=${seed})`).toBeGreaterThan(
      500,
    )
    const open = await cornerGaps(laid)
    const at = open.findIndex((n) => n > 0)
    expect(laid[at], `${tool}: meets only at a corner (SEED=${seed})`).toBeUndefined()
  }
})

test('D10: a road, water and a fence are whole along the sides of their cells, whichever way they are drawn', async ({
  page,
}) => {
  const v = visitor(page, true)
  await v.press('地面')
  const roll = dice(75)
  const lines = Array.from({ length: 600 }, () => Array.from({ length: 4 }, () => roll()))
  await page.evaluate(() => ($('size').value = 1))
  for (const name of ['道', '石だたみ', '水', 'さく']) {
    await v.press(name)
    const { cut, drawn: count } = await page.evaluate((all) => {
      const open = []
      let whole = 0
      for (const turns of all) {
        // Two points in the town, as a fast finger is heard of.
        const points = [0, 2].map((k) => [745 + Math.floor(turns[k] * 30), 745 + Math.floor(turns[k + 1] * 30)])
        stroke = { ...blankStroke(), pointer: 1 }
        for (const [x, z] of points) extendStroke(cell(x, z))
        const is = (i) => (draft.get(i) ?? baseAt(i)) === valueFor(i)
        for (const i of stroke.cells.keys()) {
          const [x, z] = pos(i)
          for (const u of [-1, 1]) {
            const beside = [cell(x + u, z), cell(x, z + 1)]
            if (!is(i) || !stroke.cells.has(cell(x + u, z + 1)) || !is(cell(x + u, z + 1)) || beside.some(is)) continue
            if (beside.some((k) => (draft.get(k) ?? baseAt(k)) < 8 && !locked(k) && allowed(k, valueFor(k))))
              open.push([x, z])
          }
        }
        if (stroke.cells.size > 10) whole++
        endStroke({ pointerId: 1, type: 'pointercancel' })
      }
      return { cut: open, drawn: whole }
    }, lines)
    expect(count, `${name}: lines were drawn (SEED=${seed})`).toBeGreaterThan(300)
    expect(cut, `${name}: cells that meet only at a corner (SEED=${seed})`).toEqual([])
  }
})

test('a button that was touched does not go on looking chosen', async ({ page }) => {
  const v = visitor(page, true)
  const { plain } = await samples()
  // How the button looks under the finger that touched it, and how a button just like it looks
  // that no finger touched; and whether the browser holds the button to be under a finger still.
  const looks = (button) =>
    button.evaluate((node) => {
      const look = (one) => {
        const { backgroundColor, color, borderColor, boxShadow, opacity } = getComputedStyle(one)
        return [backgroundColor, color, borderColor, boxShadow, opacity].join(' / ')
      }
      const twin = node.cloneNode(true)
      node.after(twin)
      const out = { touched: look(node), untouched: look(twin), held: node.matches(':hover') }
      twin.remove()
      return out
    })
  let held = 0
  const touch = async (button, said) => {
    await button.tap()
    // For a moment every pressed button lights up, whatever the finger does, and that hides the rest.
    await expect(page.locator('.pressed')).toHaveCount(0)
    held += Number((await looks(button)).held)
    // A change of colour may take a moment to end.
    await expect
      .poll(async () => {
        const { touched, untouched } = await looks(button)
        return touched === untouched ? 'the same' : touched + ' ≠ ' + untouched
      }, said + ': as a button no finger touched')
      .toBe('the same')
  }
  const roll = dice(70)
  const bars = page.locator('#bars button')
  const LISTS = ['道具', '見かた', 'メニュー']
  for (const [m, mode] of ['地面', '高さ', '建物', '地面', '高さ', '建物'].entries()) {
    const list = LISTS[(m + (m > 2 ? 1 : 0)) % 3]
    const open = async () => {
      await v.press(mode)
      if ((await v.button(list).getAttribute('aria-expanded')) === 'false') await v.press(list)
    }
    // A few of them each run; every one of them over the runs. What can be pressed is looked up before
    // each touch: the one before may have undone the last step, and there is nothing to undo then.
    for (let turn = 0; turn < 4; turn++) {
      await open()
      const found = await bars.evaluateAll((nodes) =>
        nodes
          .map((node, k) => [k, node.id || node.textContent, node.checkVisibility({ visibilityProperty: true })])
          // The rest lead to another screen, or cannot be pressed now.
          .filter(
            ([k, name, seen]) => seen && !nodes[k].disabled && !['worksOpen', 'files', 'back', 'tour'].includes(name),
          ),
      )
      expect(found.length, mode).toBeGreaterThan(5)
      const [k, name] = found[Math.floor(roll(0, found.length))]
      await touch(bars.nth(k), `${mode} ${name} (SEED=${seed})`)
    }
  }
  // In the works dialog: a button that stays where it is when it is pressed.
  expect(await v.readFile(plain())).toBe('detail')
  await touch(v.works.getByRole('button', { name: 'ファイルに保存', exact: true }), 'ファイルに保存')
  expect(held, 'this browser does hold a touched button to be under the finger').toBeGreaterThan(0)
})

test.describe('after a play', () => {
  test.use({ viewport: { width: 390, height: 664 }, hasTouch: true, isMobile: true })
  test('the ways to look open and close again, on every page', async ({ page }) => {
    const { plain } = await samples()
    const v = visitor(page, true)
    for (const name of ['Sandbox', 'Build', '3D']) {
      await v.open(fileEntry(name))
      await page.evaluate((work) => {
        startPlay(keptSource(keepWork((ROOM_MEASURES ? savingReadWork(work) : parseWork(work)).work).item))
        quitPlay()
      }, plain())
      await v.choose('おわる')
      await v.hit(page.locator('#worksClose'))
      // Its words say whether an earlier page left a world to go on with.
      if (name === '3D') await v.hit(page.locator('#studio'))
      await v.hit(page.locator('#viewOpen'))
      await expect(page.locator('#viewOpen'), name).toHaveAttribute('aria-expanded', 'true')
      await expect(page.locator('#left'), name).toBeVisible()
      await v.hit(page.locator('#viewOpen'))
      await expect(page.locator('#viewOpen'), name).toHaveAttribute('aria-expanded', 'false')
    }
  })
})
