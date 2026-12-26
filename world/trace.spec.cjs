// What a person can tell after something changed: what an undo brought back and where, what an eraser
// took and left, why something was refused, that a press was taken, and that the view keeps still
// for someone who asks for little motion.
const { test, expect } = require('@playwright/test')
const { SIZES, seed, dice, fileEntry, visitor, data, cellAt, openField } = require('./studio-kit.cjs')
test.use({ channel: 'chrome' })

const sentence = (page) => page.locator('#instruction')
// Changes made the way the page makes them, chosen by `roll`: the words of the thing are its button's.
const change = (page, numbers) =>
  page.evaluate((r) => {
    const kinds = [
      ['build', FLOOR],
      ['build', WALL],
      ['build', BED],
      ['build', RUG], // prettier-ignore
      ['surface', 'tree'],
      ['surface', 'house'],
      ['surface', 'paving'],
      ['surface', 'water'], // prettier-ignore
      ['height', 'raise'],
    ]
    const [mode, what] = kinds[Math.floor(r[0] * kinds.length)]
    const free = []
    for (let z = 700; z < 820; z++)
      for (let x = 700; x < 820; x++) {
        const i = cell(x, z)
        if (!draft.has(i) && baseAt(i) === 0 && flatness(i) === 0 && !corners(i).some((j) => raised.has(j)))
          free.push(i)
      }
    const i = free[Math.floor(r[1] * free.length)]
    if (mode === 'height') {
      const j = corners(i)[0]
      if (protectedCorner(j)) return null
      writeHeight(j, planHeights[j] + 1)
      commit([], new Map([[j, undefined]]))
      return { word: '高さ', cells: [i] }
    }
    const v = mode === 'build' ? addItem(0, what) : what in objects ? addItem(0, objects[what]) : groundTools[what]
    setCell(i, v)
    commit([[i, undefined]])
    const button = document.querySelector(mode === 'build' ? `[data-part="${what}"]` : `[data-tool="${what}"]`)
    return { word: v < 8 ? '草地' : button.textContent, redone: button.textContent, cells: [i] }
  }, numbers)

for (const [size, screen] of SIZES)
  test.describe(size, () => {
    test.use(screen)
    test('M1: after an undo or a redo what came or went is said, outlined and in view', async ({ page, hasTouch }) => {
      test.setTimeout(120_000)
      await page.emulateMedia({ reducedMotion: 'reduce' })
      const v = visitor(page, hasTouch)
      await v.open(fileEntry('Sandbox'))
      const roll = dice(2100)
      for (let n = 0; n < 12; n++) {
        const made = await change(page, [roll(), roll()])
        if (!made) continue
        const mode = ['surface', 'height', 'build'][n % 3]
        // Near by, far away, seen from afar, or just behind a bar.
        await page.evaluate(
          ([to, [i], [a, b, c, d]]) => {
            setMode(to)
            const [x, z] = pos(i)
            Object.assign(camera, [
              { x, z, span: 20 + 40 * a },
              { x: x + 60 + 300 * a, z: z - 300 * b, span: 12 + 50 * c },
              { x: x + 40 * a, z: z + 40 * b, span: 70 + 600 * c },
              { x: x + 18 * (a - 0.5), z: z + 18 * (b - 0.5), span: 18 + 10 * c },
            ][Math.floor(d * 4)], { a: 6 * a, p: 0.5 + b }) // prettier-ignore
            bounds()
            render()
          },
          [mode, made.cells, [roll(), roll(), roll(), roll()]],
        )
        for (const button of ['1つもどす', '1つすすめる']) {
          const said = `${button}, ${made.word} in ${mode}, case ${n} (SEED=${seed})`
          await v.press(button)
          await v.frame()
          await expect(sentence(page), said).toContainText(button)
          await expect(sentence(page), said).toContainText(
            button === '1つもどす' ? made.word : (made.redone ?? made.word),
          )
          const [i] = made.cells
          const [x, z] = await page.evaluate((at) => pos(at), i)
          expect(await v.hiddenOf([x + 0.2, z + 0.2, x + 0.8, z + 0.8]), said + ': in view').toEqual([])
          expect(await page.evaluate(() => camera.span), said + ': near enough').toBeLessThanOrEqual(64)
          const box = await page.locator('#trace').boundingBox()
          const [u, w] = await page.evaluate((at) => centerOf(at), i)
          expect(box.x < u && box.y < w && box.x + box.width > u && box.y + box.height > w, said + ': outlined').toBe(
            true,
          )
        }
        await v.press('1つもどす')
      }
    })
  })

test('M1: a view that shows what came back already stays as it is', async ({ page }) => {
  const v = visitor(page, false)
  await v.open(fileEntry('Build'))
  await page.evaluate(() => {
    const i = sampleSite + W
    setCell(i, addItem(0, BED))
    commit([[i, addItem(0, RUG)]])
  })
  const before = await v.view()
  await v.press('1つもどす')
  await v.frame()
  expect(await v.view()).toEqual(before)
  await expect(sentence(page)).toHaveText('1つもどす：ベッドが消えました・じゅうたんがもどりました')
})

test('M2: an eraser takes one thing, leaves what was below it, and says so', async ({ page }) => {
  test.setTimeout(120_000)
  const v = visitor(page, false)
  await v.open(fileEntry('Build'))
  const roll = dice(2200)
  // Every cell with what is drawn on it, the low cut of a wall included.
  const drawn = () =>
    page.evaluate(() => {
      const out = {}
      for (const [i, value] of draft) {
        const layers = []
        if (partAt(i)) partLayers(partAt(i), ...pos(i), true, (key) => layers.push(key))
        out[i] = [value, ...layers].join(' ')
      }
      return out
    })
  await v.press('けしゴム')
  const cells = await page.evaluate(() => [...draft].filter(([i]) => partAt(i) !== FLOOR).map(([i]) => i))
  for (let n = 0; n < 16; n++) {
    const [i] = cells.splice(Math.floor(roll(0, cells.length)), 1)
    const before = await drawn(),
      word = await page.evaluate((at) => thingWord(draft.get(at)), i)
    await page.evaluate((at) => {
      lastErased.at = -Infinity
      stroke = { ...blankStroke(), pointer: 1 }
      extendStroke(at)
      // The finger trembles, and passes the cell once more.
      extendStroke(at + 1000 * W)
      extendStroke(at)
      endStroke({ pointerId: 1, type: 'pointerup' })
    }, i)
    const after = await drawn(),
      said = `${word}, case ${n} (SEED=${seed})`
    expect(after[i], said + ': its floor stays').toBe('48 build6')
    // A wall that stood next to one that is gone loses the joint to it, and nothing else.
    const rest = (all) =>
      Object.fromEntries(Object.entries({ ...all, [i]: '' }).map(([at, what]) => [at, what.replace(/ joint\w+/, '')]))
    if (['かべ', 'まど', '入口'].includes(word))
      expect(rest(after), said + ': nothing else changes').toEqual(rest(before))
    else expect({ ...after, [i]: 0 }, said + ': nothing else changes').toEqual({ ...before, [i]: 0 })
    await expect(sentence(page), said).toHaveText(`${word}を消しました。ゆかはのこっています`)
  }
})

test('M2: a tap that comes twice does not take the floor as well, a second one later does', async ({ page }) => {
  await page.clock.install()
  const v = visitor(page, false)
  await v.open(fileEntry('Build'), true)
  await page.clock.pauseAt(Date.now() + 60_000)
  const roll = dice(2300)
  await page.clock.runFor(3000)
  await page.evaluate(() => takeEraser())
  for (const [x, z] of [
    [-3, -2],
    [3, 0],
    [0, 1],
    [0, -3],
  ].map(([dx, dz]) => [data.lot[0] + dx, data.lot[1] + dz])) {
    // prettier-ignore
    await v.lookDownOn(await page.evaluate(([a, b]) => cell(a, b), [x, z]))
    await page.clock.runFor(2000)
    const part = () => page.evaluate(([a, b]) => partAt(cell(a, b)), [x, z])
    const { width, height } = page.viewportSize()
    const press = () => page.mouse.click(width / 2 + roll(-3, 3), height / 2 + roll(-3, 3))
    await press()
    expect(await part()).toBe(6)
    await page.clock.runFor(roll(30, 700))
    await press()
    expect(await part(), `at ${x}, ${z} (SEED=${seed})`).toBe(6)
    await page.clock.runFor(1000)
    await press()
    expect(await part()).toBe(0)
  }
})

test('M2: on the ground, what stands there goes before the ground that was laid', async ({ page }) => {
  const v = visitor(page, false)
  await v.open(fileEntry('Sandbox'))
  await v.press('岩はだ')
  const i = cellAt(...openField(3, 3))
  await v.lookDownOn(i)
  const value = () => page.evaluate((at) => draft.get(at), i)
  await v.pressCell(i)
  for (const thing of ['家', '松の木', 'さく']) {
    await v.press(thing)
    await v.pressCell(i)
    await v.press('けしゴム')
    await v.pressCell(i)
    expect(await value(), thing).toBe(5)
    await expect(sentence(page)).toHaveText(`${thing}を消しました。岩はだはのこっています`)
  }
  await v.pressCell(i)
  expect(await value()).toBe(undefined)
})

test('M3: a press that finds the same thing there already says so', async ({ page }) => {
  const v = visitor(page, false)
  await v.open(fileEntry('Sandbox'))
  const i = await page.evaluate(() => cell(735, 735))
  for (const [mode, tools] of Object.entries({
    地面: ['道', '岩はだ', '松の木', '家', 'さく'],
    建物: ['ゆか', 'かべ', 'テーブル', 'だんろ'],
  })) {
    await v.press(mode)
    for (const name of tools) {
      await v.press(name)
      await v.lookDownOn(i)
      await v.pressCell(i)
      const steps = await page.evaluate(() => past.length)
      await v.pressCell(i)
      await expect(sentence(page), name).toHaveText(`ここは、もう${name}です`)
      expect(await page.evaluate(() => past.length), name).toBe(steps)
      await page.evaluate(() => historyStep(true))
    }
    await v.press('けしゴム')
    await v.lookDownOn(i)
    await v.pressCell(i)
    await expect(sentence(page)).toHaveText(/^はじめからある.+は、消せません$/)
  }
})

// Every way to be told "not here": how it comes about, and a word of the reason.
const REFUSED = {
  'a wall on a house of the town': ['Build', () => [choosePart(WALL), [...fixed].find(([, k]) => k !== 'Stones')[0]], '空き地'],
  'a tree in the water': ['Sandbox', () => [selectTool('tree'), soil.indexOf(3)], '平らな地面'],
  'a stone on land': ['Sandbox', () => [selectTool('stones'), openLand()], '水の上'],
  'grass on a house of the town': ['Sandbox', () => [selectTool('grass'), [...fixed].find(([, k]) => k !== 'Stones')[0]], 'もとからある'],
  'height under a house': ['Sandbox', () => [(setMode('height'), selectTool('raise')), [...fixed].find(([, k]) => k !== 'Stones')[0]], '高さを変えられません'],
  'the ground below zero': ['Sandbox', () => { setMode('height'); selectTool('lower'); $('amount').value = '5'; return [0, openLand()] }, '低く'],
  'an inn on an inn': ['Build', () => [choosePart(STAMP), sampleSite], '平らな空き地が必要'],
} // prettier-ignore
for (const [size, screen] of SIZES)
  test.describe(size, () => {
    test.use(screen)
    test('M3: the reason for a refusal stays until the next touch, and nothing covers it', async ({ page, hasTouch }) => {
      test.setTimeout(120_000)
      await page.clock.install()
      for (const [name, [entry, make, reason]] of Object.entries(REFUSED)) {
        const v = visitor(page, hasTouch)
        await v.open(fileEntry(entry))
        const i = await page.evaluate(`{
          const openLand = () => soil.findIndex((g, i) => g === 0 && !draft.has(i) && baseAt(i) === 0 && flatness(i) === 0 && !corners(i).some((j) => protectedCorner(j)) && ![-1, 0, 1].some((a) => [-1, 0, 1].some((b) => walkProtected.has(i + a + b * W))));
          (${make})()[1]
        }`)
        await v.lookDownOn(i)
        await page.evaluate(() => {
          const [x, y] = freeScene()
          const [, , r, b] = freeScene()
          anchor(camera.x, camera.z, (x + r) / 2, (y + b) / 2)
          render()
        })
        await v.pressCell(i, 0)
        await expect(sentence(page), name).toContainText(reason)
        await page.clock.runFor(90_000)
        await expect(sentence(page), name + ', after a minute and a half').toContainText(reason)
        expect((await v.covered()).filter((what) => what.includes('instruction')), name).toEqual([])
        const words = await sentence(page).evaluate((node) => node.scrollWidth <= node.clientWidth + 1 || getComputedStyle(node).display === 'inline')
        expect(words, name + ': all of it is on the screen').toBe(true)
        const [x, y] = await v.freePoint(dice(2400))
        await page.evaluate(() => (building ? choosePart(0) : (tool = 'move')))
        await page.evaluate((text) => notifyEdit(text), await sentence(page).textContent())
        await v.pressAt(x, y)
        await v.frame()
        await expect(sentence(page), name + ': gone with the next touch').not.toContainText(reason)
      }
    })

    test('M6: a press is seen while the finger is down, on every control', async ({ page, hasTouch }) => {
      test.setTimeout(120_000)
      const v = visitor(page, hasTouch)
      await v.open(fileEntry('Build'))
      const look = (at) =>
        page.evaluate((k) => {
          const node = [...document.querySelectorAll('.under-test')][k]
          const { backgroundColor, outlineStyle } = getComputedStyle(node)
          return [backgroundColor, outlineStyle]
        }, at)
      for (const show of [() => setMode('build'), () => setMode('surface'), () => setMode('height'), () => setEditing(false), () => openWorks()]) {
        await page.evaluate(show)
        const count = await page.evaluate(() => {
          for (const node of document.querySelectorAll('.under-test')) node.classList.remove('under-test')
          const root = document.querySelector('dialog[open]') ?? document
          const nodes = [...root.querySelectorAll('button')].filter((node) => {
            const q = node.getBoundingClientRect()
            return isShown(node) && !node.disabled && !node.closest('#pins') && node.contains(document.elementFromPoint((q.left + q.right) / 2, (q.top + q.bottom) / 2))
          })
          for (const node of nodes) node.classList.add('under-test')
          return nodes.length
        })
        expect(count).toBeGreaterThan(3)
        const before = await page.evaluate(() => [...document.querySelectorAll('.under-test')].map((node) => getComputedStyle(node).backgroundColor))
        for (let k = 0; k < count; k++) {
          const name = await page.evaluate((at) => {
            const node = document.querySelectorAll('.under-test')[at],
              q = node.getBoundingClientRect(),
              e = { bubbles: true, pointerId: 1, pointerType: 'touch', clientX: (q.left + q.right) / 2, clientY: (q.top + q.bottom) / 2 }
            node.dispatchEvent(new PointerEvent('pointerdown', e))
            return node.textContent
          }, k)
          const during = await look(k)
          expect(during[0], name + ': its colour').not.toBe(before[k])
          expect(during[1], name + ': a ring').toBe('solid')
          await page.evaluate((at) => document.querySelectorAll('.under-test')[at].dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 1 })), k)
        }
        await expect(page.locator('.pressed'), 'and gone again').toHaveCount(0)
      }
    })
  }) // prettier-ignore

test('M6: a press the page does not take is not shown as taken', async ({ page }) => {
  const v = visitor(page, false)
  await v.open(fileEntry('Build'), true)
  await page.evaluate(() => {
    const [name, control] = [...guard.seen].find(([key]) => key === 'plus')
    guard.seen.set(name, { ...control, since: performance.now(), wait: 60_000 })
  })
  const before = await v.view()
  await page.locator('#plus').hover()
  await page.mouse.down()
  await expect(page.locator('.pressed')).toHaveCount(0)
  await page.mouse.up()
  expect(await v.view()).toEqual(before)
})

test('M5: for someone who asks for little motion the view goes to a place at once and stays', async ({ page }) => {
  test.setTimeout(120_000)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.clock.install()
  const v = visitor(page, false)
  await v.open(fileEntry('3D'))
  await page.clock.pauseAt(Date.now() + 60_000)
  // Counts how often the view is another one than a frame before, for `ms`.
  const moves = async (ms) => {
    await page.evaluate(() => {
      const say = () => JSON.stringify(camera)
      window.count = 0
      let last = say()
      const turn = (window.turn = {})
      requestAnimationFrame(function look() {
        if (window.turn !== turn) return
        if (say() !== last) window.count++
        last = say()
        requestAnimationFrame(look)
      })
    })
    await page.clock.runFor(ms)
    return page.evaluate(() => {
      window.turn = null
      return window.count
    })
  }
  const pins = await page.evaluate(() => pins.length)
  const ways = {
    ...Object.fromEntries(['river', 'town', 'wood', 'mountain', 'all'].map((id) => [id, () => page.locator('#' + id).click()])),
    ...Object.fromEntries(Array.from({ length: pins }, (_v, k) => ['place ' + k, () => page.evaluate((n) => pins[n][3].click(), k)])),
    'the small map': () => page.locator('#radar').click({ position: { x: 30, y: 40 } }),
    'a double click': () => page.mouse.dblclick(500, 400),
    'the round tour': () => page.locator('#tour').click(),
    'the round tour again': () => page.locator('#tour').click(),
  } // prettier-ignore
  for (const [name, go] of Object.entries(ways)) {
    const before = await v.view()
    await go()
    expect(await v.view(), name + ': it goes there').not.toEqual(before)
    expect(await moves(20_000), name + ': and stays').toBe(0)
  }
  // With the finger, or the mouse, the view moves as ever.
  const before = await v.view()
  await page.mouse.move(500, 400)
  await page.mouse.down()
  await page.mouse.move(560, 430)
  expect(await v.view()).not.toEqual(before)
  await page.mouse.up()
})

test('M5: on a walk the view moves on in single steps', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const v = visitor(page, false)
  await v.open(fileEntry('Build'))
  await v.press('歩いてみる')
  const { steps, turns } = await page.evaluate(() => {
    let moved = 0,
      now = performance.now()
    const clock = performance.now
    performance.now = () => now
    const from = walker.at
    const [x, z] = pos(from)
    for (let far = 40; far > 5 && walker.path.length < 2; far--)
      for (const to of [cell(x + far, z), cell(x - far, z), cell(x, z + far)])
        if (walker.path.length < 2 && walkable(to)) walkTo(to)
    const way = walker.path.length
    for (let k = 0; k < way * 12; k++) {
      const last = [camera.x, camera.z]
      now += STEP_MS / 10
      render()
      if (camera.x !== last[0] || camera.z !== last[1]) moved++
    }
    performance.now = clock
    return { steps: way, turns: moved }
  })
  expect(steps).toBeGreaterThan(12)
  expect(turns, 'the view moved').toBeGreaterThan(0)
  expect(turns, 'and far more seldom than the walker').toBeLessThan(steps / 3)
})

test('M1: a thing that came or went is named alone, not the floor below it as well', async ({ page }) => {
  const v = visitor(page, false)
  await v.open(fileEntry('Build'))
  // Every part there is: those that are something to build with, and not a tool.
  const parts = await page.evaluate(() =>
    [...$('parts').children].filter((b) => +b.dataset.part >= FLOOR).map((b) => b.textContent),
  )
  expect(parts.length).toBeGreaterThan(7)
  for (const name of parts) {
    // On a floor; the floor itself on bare ground.
    await page.evaluate((word) => {
      const o = +[...$('parts').children].find((b) => b.textContent === word).dataset.part,
        i = cell(735, 735)
      setCell(i, word === 'ゆか' ? undefined : addItem(0, FLOOR))
      const was = draft.get(i)
      setCell(i, addItem(0, o))
      commit(new Map([[i, was]]), new Map())
    }, name)
    await v.press('1つもどす')
    await expect(sentence(page)).toHaveText(`1つもどす：${name}が消えました`)
    await v.press('1つすすめる')
    await expect(sentence(page)).toHaveText(`1つすすめる：${name}がまた出ました`)
  }
})

test.describe('on a phone', () => {
  test.use({ hasTouch: true, isMobile: true })
  for (const [width, height] of [
    [375, 553],
    [667, 331],
  ])
    // prettier-ignore
    test(`one step on is at hand after an undo, and in the menu afterwards, ${width}x${height}`, async ({ page }) => {
      test.setTimeout(60_000)
      await page.setViewportSize({ width, height })
      const v = visitor(page, true)
      await v.open(fileEntry('Build'))
      const roll = dice(2700 + width)
      const onScene = page.locator('#steps #redo'),
        arrow = page.locator('#nudgeLeft')
      const count = () => page.evaluate(() => [past.length, future.length])
      // What was in the hand at the last undo or redo, until another tool is.
      const LOOKING = 0
      let stepped = null
      const hand = () => page.evaluate(() => part)
      for (let n = 0; n < 20; n++) {
        const what = ['tool', 'put', 'undo', 'undo', 'redo', 'look', 'sample'][Math.floor(roll(0, 7))]
        const before = await count()
        if (what === 'tool') {
          await v.press(roll() < 0.5 ? 'ベッド' : 'テーブル')
        }
        if (what === 'put') {
          await page.evaluate(() => {
            const i = cell(730 + Math.floor(past.length % 9), 735)
            stroke = { ...blankStroke(), pointer: 1, start: i, touch: true, last: i }
            if (part <= 0) part = BED
            lay(i)
            endStroke({ pointerId: 1, type: 'pointerup' })
          })
        }
        if (what === 'undo' && before[0]) {
          await v.press('1つもどす')
          stepped = await hand()
        }
        if (what === 'redo' && before[1]) {
          await v.press('1つすすめる')
          expect(await count(), 'from wherever it is').toEqual([before[0] + 1, before[1] - 1])
          stepped = await hand()
        }
        if (what === 'look') await v.press('見まわす')
        if (what === 'sample') await v.press('宿屋の見本')
        const held = await hand()
        if (held !== LOOKING && held !== stepped) stepped = null
        await v.frame()
        const [, ahead] = await count(),
          near = stepped !== null && ahead > 0,
          said = `${n} ${what}, ${ahead} to go on to (SEED=${seed})`
        await expect(onScene, said).toBeVisible({ visible: near })
        if (near) await expect(arrow, said).toBeHidden()
        else {
          await v.press('メニュー')
          await expect(page.locator('#history #redo'), said).toBeVisible()
          await expect(page.locator('#history #redo'), said).toBeEnabled({ enabled: ahead > 0 })
          await v.press('メニュー')
        }
      }
    })
})
