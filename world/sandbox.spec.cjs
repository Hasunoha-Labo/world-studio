const { test, expect } = require('@playwright/test')
const { pathToFileURL } = require('node:url')
const { patient, named, reach, data, cellAt, level, taken, openField } = require('./studio-kit.cjs')
test.use({ channel: 'chrome', viewport: { width: 904, height: 660 } })
const entry = pathToFileURL(__dirname + '/Goccha-Sandbox.html').href
const button = named
const find = (p, name) => reach(p, name, (target) => target.click())
const click = async (p, name) => {
  await find(p, name)
  await button(p, name).click()
}
// The dialog of the world's file, with the part for pasted text open.
const openFiles = async (p) => {
  await click(p, '保存・読みこみ')
  await p.locator('#project summary').click()
}
// Places are counted from `here`: the middle of an open field by the town, or of the sample on 「建物をつくる」.
const FIELD = openField(15, 13)
const GROUND = level(...FIELD)
let here = FIELD
// The first house of the town that has a free cell at its corner.
const house = data.buildings.find(
  ({ at: [x, z] }) => Math.hypot(x - FIELD[0], z - FIELD[1]) < 40 && !taken(x - 1, z - 1),
)
const there = (x, z) => [here[0] + x, here[1] + z]
const spot = (x, z) => cellAt(...there(x, z))
const lookAt = (p, [x, z]) =>
  p.evaluate(
    ([u, v]) => {
      Object.assign(camera, { x: u + 0.5, z: v + 0.5 })
      bounds()
      render()
    },
    [x, z],
  )
const at = (p, x, z) => p.evaluate(([u, v]) => project(u + 0.5, v + 0.5), there(x, z))
const tile = async (p, x, z) => p.mouse.click(...(await at(p, x, z)))
const changes = (p, n) => expect(p.locator('#count')).toHaveText('変えた所 ' + n + ' マス')
const glOK = async (p) => expect(await p.evaluate(() => gl.getError())).toBe(0)
// Steps from one end of the field to the other, over the ground as it is drawn now; none when no way is left.
const steps = (p) =>
  expect.poll(() => p.evaluate(([from, to]) => pathfind([from, to]).length - 1, [spot(0, -6), spot(0, 6)]))
const canal = async (p) => {
  await click(p, '水')
  await dragTile(p, -5, 0, 5, 0)
  await changes(p, 11)
}
test.beforeEach(async ({ page: p }) => {
  p.on('pageerror', (e) => {
    throw e
  })
  await patient(p)
  await p.goto(entry)
  await expect(p.locator('#load')).toBeHidden()
  await changes(p, 0)
  here = FIELD
  await lookAt(p, here)
})
test('cross water, compare, undo, save and import safely', async ({ page: p }, info) => {
  await steps(p).toBe(12)
  await canal(p)
  await steps(p).toBe(24)
  await glOK(p)
  await p.screenshot({ path: info.outputPath('canal.png') })
  await click(p, 'とび石')
  await tile(p, 0, 0)
  await steps(p).toBe(12)
  await p.screenshot({ path: info.outputPath('crossing.png') })
  await click(p, '1つもどす')
  await steps(p).toBe(24)
  await click(p, '1つすすめる')
  await steps(p).toBe(12)
  await click(p, 'はじめの地図')
  await expect.poll(() => p.evaluate((i) => soil[i], spot(0, 0))).toBe(0)
  await click(p, 'いまの地図')
  await expect.poll(() => p.evaluate((i) => soil[i], spot(0, 0))).toBe(3)
  await openFiles(p)
  const downloaded = p.waitForEvent('download')
  await click(p, 'ファイルに保存')
  const file = await (await downloaded).path()
  await click(p, 'ぜんぶ消して、はじめの地図にする')
  await click(p, '消す')
  await changes(p, 0)
  await openFiles(p)
  await p.locator('#import').setInputFiles(file)
  await changes(p, 11)
  await openFiles(p)
  const code = p.getByLabel('つくった世界の文字')
  const d = JSON.parse(await code.inputValue())
  expect(d.format).toBe('goccha.map')
  expect(d.ground).toContainEqual([...there(0, 0), 'water'])
  expect(d.standing).toContainEqual([...there(0, 0), 'stones'])
  d.ground.push([data.size[0], 768, 'road'])
  await code.fill(JSON.stringify(d))
  await click(p, 'はりつけた文字を読む')
  await expect(p.locator('#error')).toContainText('そのまま')
  await click(p, '閉じる')
  await changes(p, 11)
  await glOK(p)
})
test('draw a whole stroke, place props and protect original buildings', async ({ page: p }) => {
  await click(p, '道')
  const [x, y] = await at(p, -7, -3)
  await p.mouse.move(x, y)
  await p.mouse.down()
  await p.mouse.move(...(await at(p, -3, -3)), { steps: 12 })
  await p.mouse.up()
  await changes(p, 5)
  await p.keyboard.press('Meta+z')
  await changes(p, 0)
  for (const [j, name] of ['家', 'とう', '松の木', 'さく', '岩はだ'].entries()) {
    await click(p, name)
    await tile(p, -6 + (j % 2), -3 + j)
    await changes(p, j + 1)
    await glOK(p)
  }
  await click(p, '草地')
  await tile(p, -2, -1)
  await changes(p, 5)
  await click(p, 'けしゴム')
  await tile(p, -6, -3)
  await changes(p, 4)
  await click(p, '地図を見る')
  await click(p, 'つづきをつくる')
  await changes(p, 4)
  await glOK(p)
})
test('narrow screen and existing viewer', async ({ page: p }) => {
  await p.setViewportSize({ width: 390, height: 700 })
  await p.goto(entry.replace('Sandbox', '3D'))
  await click(p, 'つくる')
  await lookAt(p, here)
  await click(p, '道')
  await tile(p, -2, 3)
  await changes(p, 1)
  await find(p, 'けしゴム')
  await expect(button(p, 'けしゴム')).toBeInViewport()
  await find(p, '保存・読みこみ')
  await expect(button(p, '保存・読みこみ')).toBeInViewport()
  await glOK(p)
})
// How far the four corners of a cell are above the field.
const elevationAt = (p, x, z) => p.evaluate(([i, low]) => corners(i).map((j) => heights[j] - low), [spot(x, z), GROUND])
const dragTile = async (p, x, z, u, v) => {
  const a = await at(p, x, z),
    b = await at(p, u, v)
  await p.mouse.move(...a)
  await p.mouse.down()
  await p.mouse.move(...b, { steps: 12 })
  await p.mouse.up()
}
test('hill detour, two ramps and versioned save', async ({ page: p }, info) => {
  await click(p, '高さ')
  await click(p, '高くする')
  await p.getByLabel('1回の高さ').selectOption('3')
  await tile(p, 0, 0)
  await expect(p.locator('#count')).toContainText('高さ 4 か所')
  await steps(p).toBe(16)
  expect(await elevationAt(p, 0, 0)).toEqual([3, 3, 3, 3])
  await p.screenshot({ path: info.outputPath('hill.png') })
  await click(p, 'はじめの地図')
  expect(await elevationAt(p, 0, 0)).toEqual([0, 0, 0, 0])
  await click(p, 'いまの地図')
  await click(p, '坂道')
  await dragTile(p, 0, 0, 0, -4)
  await dragTile(p, 0, 0, 0, 4)
  await p.screenshot({ path: info.outputPath('ramps.png') })
  await steps(p).toBe(12)
  expect(await elevationAt(p, 0, -1)).toEqual([2, 2, 3, 3])
  expect(await elevationAt(p, 0, 1)).toEqual([3, 3, 2, 2])
  await click(p, '1つもどす')
  expect(await elevationAt(p, 0, 1)).toEqual([3, 3, 0, 0])
  await click(p, '1つすすめる')
  await openFiles(p)
  const saved = JSON.parse(await p.getByLabel('つくった世界の文字').inputValue())
  const studioSaved = await p.evaluate(() => JSON.parse(design()))
  // A file saved when the page still had a walking test names two places: it is read as before.
  expect(saved.format).toBe('goccha.map')
  expect(saved.heights.length).toBe(12)
  await click(p, 'ぜんぶ消して、はじめの地図にする')
  await click(p, '消す')
  await changes(p, 0)
  expect(await elevationAt(p, 0, 0)).toEqual([0, 0, 0, 0])
  await openFiles(p)
  const code = p.getByLabel('つくった世界の文字')
  await code.fill(JSON.stringify({ ...studioSaved, heights: [[...house.at, level(...house.at) + 1]] }))
  await click(p, 'はりつけた文字を読む')
  await expect(p.locator('#error')).toContainText('そのまま')
  await code.fill(JSON.stringify(saved))
  await click(p, 'はりつけた文字を読む')
  await expect(p.locator('#project')).toBeHidden()
  expect(await elevationAt(p, 0, -1)).toEqual([2, 2, 3, 3])
  await openFiles(p)
  await code.fill(JSON.stringify({ ...studioSaved, version: 1, heights: undefined, cells: [[...there(0, 0), 3, 0]] }))
  await click(p, 'はりつけた文字を読む')
  await changes(p, 1)
  expect(await elevationAt(p, 0, 0)).toEqual([0, 0, 0, 0])
  await click(p, '1つもどす')
  expect(await elevationAt(p, 0, 0)).toEqual([3, 3, 3, 3])
  await glOK(p)
})
test('shared corners move once per stroke, flatten, protect and restore', async ({ page: p }, info) => {
  await click(p, '高さ')
  await click(p, '高くする')
  await p.getByLabel('1回の高さ').selectOption('2')
  await dragTile(p, -6, -3, -6, 1)
  await expect(p.locator('#count')).toContainText('高さ 12 か所')
  expect(await elevationAt(p, -6, -2)).toEqual([2, 2, 2, 2])
  await click(p, '低くする')
  await tile(p, -6, -2)
  expect(await elevationAt(p, -6, -2)).toEqual([0, 0, 0, 0])
  await click(p, '平らにする')
  await dragTile(p, -6, 0, -6, -2)
  expect(await elevationAt(p, -6, -2)).toEqual([2, 2, 2, 2])
  await click(p, 'けしゴム')
  await dragTile(p, -6, -3, -6, 1)
  await changes(p, 0)
  await click(p, '高くする')
  // A corner of a house of the town does not move, whichever cell beside it is pressed.
  here = house.at
  await lookAt(p, here)
  await tile(p, -1, -1)
  await changes(p, 0)
  await expect(p.locator('#instruction')).toContainText('高さを変えられません')
  await glOK(p)
  await p.setViewportSize({ width: 390, height: 700 })
  // The eraser moves to the bar with the next frame; the amount is in the list of tools.
  await expect(p.locator('#hand #eraser')).toBeInViewport()
  await p.locator('#toolsOpen').click()
  await expect(p.getByLabel('1回の高さ')).toBeInViewport()
  await p.screenshot({ path: info.outputPath('phone.png') })
})
const getPart = (p, x, z) => p.evaluate((i) => partAt(i), spot(x, z))
test('inn draft, roof, movement, collisions and round trip', async ({ page: p }, info) => {
  await openInn(p)
  await p.screenshot({ path: info.outputPath('plan.png') })
  await click(p, '外から見る')
  await expect
    .poll(() =>
      p.evaluate(() =>
        [...groups].filter(([k]) => k.startsWith('roof')).reduce((sum, [, g]) => sum + g.list.length / 4, 0),
      ),
    )
    .toBe(63)
  await p.screenshot({ path: info.outputPath('outside.png') })
  await click(p, '歩いてみる')
  await expect(p.locator('#instruction')).toContainText('外')
  await p.screenshot({ path: info.outputPath('start.png') })
  await tile(p, 0, 0)
  await expect.poll(() => p.evaluate(() => pos(walker.at))).toEqual(there(0, 0))
  await expect(p.locator('#instruction')).toContainText('建物の中')
  await p.screenshot({ path: info.outputPath('inside.png') })
  await tile(p, 0, -1)
  await expect(p.locator('#instruction')).toContainText('入れません')
  await p.keyboard.press('ArrowRight')
  await expect.poll(() => p.evaluate(() => pos(walker.at))).toEqual(there(1, 0))
  await click(p, '中をつくる')
  await click(p, 'かべ')
  await tile(p, 0, 3)
  expect(await getPart(p, 0, 3)).toBe(7)
  expect(await p.evaluate(([a, b]) => pathfind([a, b]), [spot(0, 4), spot(0, 0)])).toEqual([])
  await click(p, '歩いてみる')
  await expect(p.locator('#instruction')).toContainText('外')
  await tile(p, 0, 0)
  await expect(p.locator('#instruction')).toContainText('通れる道がありません')
  await click(p, '1つもどす')
  expect(await getPart(p, 0, 3)).toBe(9)
  await openFiles(p)
  const code = await p.locator('#json').inputValue()
  expect(JSON.parse(code).version).toBe(3)
  await click(p, 'ぜんぶ消して、はじめの地図にする')
  await click(p, '消す')
  await changes(p, 0)
  await openFiles(p)
  await p.locator('#json').fill(code)
  await click(p, 'はりつけた文字を読む')
  await changes(p, 63)
  expect(await getPart(p, 0, 3)).toBe(9)
  await click(p, 'はじめの地図')
  await expect.poll(() => p.evaluate(() => groups.get('build6').list.length)).toBe(0)
  await click(p, 'いまの地図')
  await click(p, '地面')
  await click(p, '水')
  await tile(p, 0, 0)
  expect(await getPart(p, 0, 0)).toBe(14)
  await glOK(p)
})
test('free building and atomic template placement', async ({ page: p }) => {
  here = data.lot
  await click(p, '建物')
  await click(p, '宿屋の見本')
  await changes(p, 63)
  await click(p, '1つもどす')
  await changes(p, 0)
  await click(p, 'ゆか')
  await dragTile(p, -2, 0, 2, 0)
  await changes(p, 5)
  for (const [i, name] of ['まど', 'かべ', '入口', 'ベッド', 'だんろ'].entries()) {
    await click(p, name)
    await tile(p, -2 + i, 0)
    expect(await getPart(p, -2 + i, 0)).toBe([8, 7, 9, 10, 13][i])
  }
  await click(p, '宿屋')
  await tile(p, 0, 0)
  await changes(p, 5)
  await expect(p.locator('#instruction')).toContainText('9 × 7')
  await click(p, 'けしゴム')
  await dragTile(p, -2, 0, 2, 0)
  await changes(p, 5)
  expect(await getPart(p, -2, 0)).toBe(6)
  await dragTile(p, -2, 0, 2, 0)
  await changes(p, 0)
  await click(p, '宿屋')
  await tile(p, -1, 0)
  await changes(p, 63)
  await click(p, '1つもどす')
  await changes(p, 0)
  await click(p, '1つすすめる')
  await changes(p, 63)
  await glOK(p)
})
test('small screen building and terrain stay in sync', async ({ page: p }) => {
  await p.setViewportSize({ width: 360, height: 690 })
  await openInn(p)
  await find(p, 'じゅうたん')
  await expect(button(p, 'じゅうたん')).toBeInViewport()
  expect(await p.evaluate(() => document.body.scrollWidth <= innerWidth)).toBe(true)
  await click(p, '真上から')
  await expect(p.locator('#overhead')).toHaveText('ななめから')
  await find(p, 'ななめから')
  await expect(button(p, 'ななめから')).toBeVisible()
  await click(p, 'だんろ')
  await tile(p, 0, 0)
  await click(p, 'ななめから')
  expect(await getPart(p, 0, 0)).toBe(13)
  await click(p, '地面')
  await click(p, '高さ')
  await click(p, '高くする')
  const before = await elevationAt(p, 0, 0)
  await tile(p, 0, 0)
  expect(await elevationAt(p, 0, 0)).toEqual(before)
  await click(p, '建物')
  await click(p, '外から見る')
  await click(p, '歩いてみる')
  await tile(p, 0, 1)
  await expect.poll(() => p.evaluate(() => pos(walker.at))).toEqual(there(0, 1))
  await glOK(p)
})

const openInn = async (p) => {
  here = data.lot
  await p.goto(entry.replace('Sandbox', 'Build'))
  await changes(p, 63)
}
const pointOnPart = (p, x, z, h) =>
  p.evaluate(([u, v, up]) => project(u + 0.5, v + 0.5, elevation(u + 0.5, v + 0.5) + up), [...there(x, z), h])
test('review: pick the visible fireplace and window, not the ground behind them', async ({ page: p }) => {
  await openInn(p)
  await click(p, 'けしゴム')
  const pt = await pointOnPart(p, 3, 0, 1.36)
  await p.mouse.move(...pt)
  await expect.poll(() => p.evaluate(() => (hover === null ? null : pos(hover)))).toEqual(there(3, 0))
  await p.mouse.down()
  await p.mouse.move(pt[0] + 1, pt[1])
  await p.mouse.up()
  expect(await getPart(p, 3, 0)).toBe(6)
  expect(await getPart(p, 3, -1)).toBe(10)
  await click(p, 'かべ')
  await p.mouse.click(...(await pointOnPart(p, 0, -3, 1.38)))
  expect(await getPart(p, 0, -3)).toBe(7)
  expect(await getPart(p, 0, -4)).toBe(0)
  await glOK(p)
})
test('review: an enclosed gap is not an exterior spawn', async ({ page: p }) => {
  await openInn(p)
  await click(p, 'かべ')
  await tile(p, 0, 3)
  await click(p, 'けしゴム')
  await tile(p, 0, 0)
  await changes(p, 63)
  await tile(p, 0, 0)
  await changes(p, 62)
  await click(p, '歩いてみる')
  await expect(p.locator('#instruction')).toContainText('外')
  expect(await p.evaluate((i) => pathfind([i, walker.at]).length, spot(0, 4))).toBeGreaterThan(0)
  await tile(p, 0, 1)
  await expect(p.locator('#instruction')).toContainText('道がありません')
})
test('review: canceled file read cannot overwrite an active edit', async ({ page: p }) => {
  await openInn(p)
  await openFiles(p)
  const empty = { ...JSON.parse(await p.locator('#json').inputValue()), cells: [] }
  await p.evaluate(() => {
    const read = File.prototype.text
    File.prototype.text = function () {
      const text = read.call(this)
      return new Promise((resolve) => {
        window.completeRead = () => text.then(resolve)
      })
    }
  })
  await p
    .locator('#import')
    .setInputFiles({ name: 'empty.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(empty)) })
  await p.waitForFunction(() => !!window.completeRead)
  await click(p, '閉じる')
  await click(p, 'かべ')
  await p.mouse.move(...(await at(p, 0, 0)))
  await p.mouse.down()
  await p.evaluate(() => window.completeRead())
  await p.mouse.up()
  expect(await getPart(p, 0, 0)).toBe(7)
  await changes(p, 63)
  await click(p, '1つもどす')
  expect(await getPart(p, 0, 0)).toBe(14)
  await changes(p, 63)
})
test('review: building palette fits laptop and follows resizing', async ({ page: p }) => {
  await p.setViewportSize({ width: 1366, height: 768 })
  await openInn(p)
  for (const [width, height] of [
    [1366, 768],
    [1280, 640],
  ]) {
    await p.setViewportSize({ width, height })
    await find(p, 'だんろ')
    await expect(button(p, 'だんろ')).toBeInViewport({ ratio: 1 })
    await expect.poll(() => p.evaluate(() => document.documentElement.scrollHeight)).toBe(height)
  }
})
test('review: with the ground tools open the eraser takes the rug first, and then the floor', async ({ page: p }) => {
  await openInn(p)
  await click(p, '真上から')
  await click(p, '地面')
  await click(p, 'けしゴム')
  expect(await getPart(p, 0, 0)).toBe(14)
  await tile(p, 0, 0)
  expect(await getPart(p, 0, 0)).toBe(6)
  await changes(p, 63)
  await tile(p, 0, 0)
  await changes(p, 62)
})
test('review: undo and redo restore the imported view even for camera-only imports', async ({ page: p }) => {
  await openInn(p)
  const view = () => p.evaluate(() => JSON.parse(design()).camera)
  const before = await view(),
    away = [1150, 1100, 23, 0.45, 1.02]
  for (const keep of [true, false]) {
    await openFiles(p)
    const code = p.locator('#json'),
      d = JSON.parse(await code.inputValue())
    await code.fill(JSON.stringify({ ...d, camera: away, cells: keep ? d.cells : [] }))
    await click(p, 'はりつけた文字を読む')
    expect(await view()).toEqual(away)
    await click(p, '1つもどす')
    await changes(p, 63)
    expect(await view()).toEqual(before)
    await click(p, '1つすすめる')
    await changes(p, keep ? 63 : 0)
    expect(await view()).toEqual(away)
    await click(p, '1つもどす')
  }
})
test('review: empty walk explains why it cannot start', async ({ page: p }) => {
  await click(p, '建物')
  await click(p, '歩いてみる')
  await expect(p.locator('#instruction')).toContainText('歩ける場所が必要')
  await expect(button(p, '中をつくる')).toHaveAttribute('aria-pressed', 'true')
})
test('review: changing destination preserves the current stride', async ({ page: p }) => {
  await openInn(p)
  await click(p, '歩いてみる')
  // Sample two rendered positions at the same instant, independent of host frame rate.
  const sample = await p.evaluate(
    ([first, second]) => {
      const time = performance.now.bind(performance)
      let now = time()
      const z = () => [...groups].find(([k, g]) => k.startsWith('stride') && g.list.length)[1].list[2]
      try {
        performance.now = () => now
        walkTo(first)
        now += 160
        render()
        const before = z()
        walkTo(second)
        render()
        return [before, z()]
      } finally {
        delete performance.now
      }
    },
    [spot(0, 0), spot(1, 1)],
  )
  expect(sample[1]).toBeCloseTo(sample[0], 5)
  await expect.poll(() => p.evaluate(() => pos(walker.at))).toEqual(there(1, 1))
})
test('review: a detached table inside a sealed shell is not a separate exterior lot', async ({ page: p }) => {
  await openInn(p)
  await openFiles(p)
  const json = p.locator('#json'),
    d = JSON.parse(await json.inputValue())
  const [left, top] = there(-4, -3)
  d.cells = d.cells.filter(([x, z]) => x === left || x === left + 8 || z === top || z === top + 6)
  for (const row of d.cells) if (row[3] === 9) row[3] = 7
  d.cells.push([...there(0, 0), 0, 12])
  await json.fill(JSON.stringify(d))
  await click(p, 'はりつけた文字を読む')
  await changes(p, 29)
  await click(p, '歩いてみる')
  await expect(p.locator('#instruction')).toContainText('外')
  expect(await p.evaluate((i) => pathfind([i, walker.at]).length, spot(0, 4))).toBeGreaterThan(0)
  await tile(p, 0, 1)
  await expect(p.locator('#instruction')).toContainText('道がありません')
})

test('recheck: crossing the fireplace edge never deletes the hidden bed', async ({ page: p }) => {
  await openInn(p)
  await click(p, 'けしゴム')
  // The highest pixel of the fireplace over the middle of its cell: one further up, the bed is hit.
  const edge = () =>
    p.evaluate(
      (fire) => {
        const [fx, fz] = pos(fire).map((n) => n + 0.5),
          [u, v] = project(fx, fz, elevation(fx, fz) + 0.3)
        const x = Math.round(u)
        let y = Math.round(v)
        while (hit({ offsetX: x, offsetY: y - 1 }) === fire) y--
        return [x, y]
      },
      spot(3, 0),
    )
  let [x, y] = await edge()
  await p.mouse.move(x, y)
  await p.mouse.down()
  await p.mouse.move(x, y - 1)
  await p.mouse.up()
  expect(await getPart(p, 3, 0)).toBe(6)
  expect(await getPart(p, 3, -1)).toBe(10)
  await changes(p, 63)
  await click(p, '1つもどす')
  ;[x, y] = await edge()
  await p.mouse.move(x, y)
  await p.mouse.down()
  await p.mouse.move(x, y - 7)
  await p.mouse.up()
  expect(await getPart(p, 3, 0)).toBe(6)
  expect(await getPart(p, 3, -1)).toBe(10)
  // The floor behind them is not what the line began with.
  expect(await getPart(p, 2, -2)).toBe(6)
})
test('recheck: avoid the isolated patch between water and the inn', async ({ page: p }) => {
  await openInn(p)
  await click(p, 'かべ')
  await tile(p, 0, 3)
  await click(p, '地面')
  await click(p, '水')
  for (const [x, z] of [
    [0, -5],
    [-1, -4],
    [1, -4],
  ])
    await tile(p, x, z)
  await changes(p, 66)
  await click(p, '建物')
  await click(p, '歩いてみる')
  await expect(p.locator('#instruction')).toContainText('外')
  expect(await p.evaluate((i) => pathfind([walker.at, i]).length, spot(0, 6))).toBeGreaterThan(0)
})
test('recheck: redirecting on the second step keeps the rendered pose', async ({ page: p }) => {
  await openInn(p)
  await click(p, '歩いてみる')
  const poses = await p.evaluate(
    ([first, second]) => {
      let now = performance.now() - 390
      const pose = () => [...groups].find(([k, g]) => k.startsWith('stride') && g.list.length)[0]
      try {
        performance.now = () => now
        walkTo(first)
        now += 390
        render()
        const before = pose()
        walkTo(second)
        render()
        return [before, pose()]
      } finally {
        delete performance.now
      }
    },
    [spot(0, 0), spot(1, 1)],
  )
  expect(poses[1]).toBe(poses[0])
  await expect.poll(() => p.evaluate(() => pos(walker.at))).toEqual(there(1, 1))
})
test('moving an unpressed mouse updates the outline without redrawing the scene', async ({ page: p }) => {
  await openInn(p)
  await p.evaluate(() => {
    window.sceneDraws = 0
    const orig = render
    render = function () {
      window.sceneDraws++
      return orig()
    }
  })
  const settle = () =>
    p.evaluate(
      () =>
        new Promise((resolve) =>
          requestAnimationFrame(() =>
            requestAnimationFrame(() => {
              window.sceneDraws = 0
              resolve()
            }),
          ),
        ),
    )
  const checkOutline = (pt, wantTag) =>
    p.evaluate(
      ([x, y, tag]) =>
        new Promise((resolve) =>
          requestAnimationFrame(() => {
            const d = $('brush').getAttribute('d') || '',
              ring = [...d.matchAll(/(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/g)].map(([, u, v]) => [Number(u), Number(v)]),
              under = hit({ offsetX: x, offsetY: y }),
              [ux, uz] = under === null ? [0, 0] : pos(under),
              up = building ? 0.13 : 0,
              [cx, cy] = under === null ? [0, 0] : project(ux + 0.5, uz + 0.5, elevation(ux + 0.5, uz + 0.5) + up),
              xs = ring.map(([u]) => u),
              ys = ring.map(([, v]) => v),
              encloses =
                ring.length >= 3 && cx >= min(...xs) && cx <= max(...xs) && cy >= min(...ys) && cy <= max(...ys),
              alt = $('altitude'),
              shown = !alt.hidden && alt.textContent
            resolve({
              draws: window.sceneDraws,
              hover,
              under,
              encloses,
              shown,
              expectedTag: tag === 'eraser' && under !== null ? topOf(under).word + 'を消す' : null,
            })
          }),
        ),
      [pt[0], pt[1], wantTag],
    )
  // 1. Ground tool (road), 2. Building part (wall), 3. Height tool (raise)
  const cells = [
    [-2, -4],
    [-1, -4],
    [0, -4],
    [1, -4],
    [2, -4],
  ]
  for (const [label, arm, tag] of [
    ['road', async () => (await click(p, '地面'), await click(p, '道')), null],
    ['wall', async () => (await click(p, '建物'), await click(p, 'かべ')), null],
    ['raise', async () => (await click(p, '高さ'), await click(p, '高くする')), 'height'],
  ]) {
    await arm()
    await settle()
    const seen = new Set()
    for (const [x, z] of cells) {
      const pt = await at(p, x, z)
      await p.mouse.move(...pt)
      const res = await checkOutline(pt, tag)
      expect(res.draws, `${label} at (${x},${z}) must not redraw scene`).toBe(0)
      expect(res.hover, `${label} hover cell`).toBe(res.under)
      expect(res.encloses, `${label} outline encloses cell`).toBe(true)
      if (tag === 'height') expect(res.shown, `${label} altitude tag`).toMatch(/\d+(\.\d+)? m/)
      seen.add(res.hover)
    }
    expect(seen.size, `${label} outlined all cells`).toBe(cells.length)
  }
  // 4. Eraser across inn parts (floor, fireplace, bed, wall)
  await click(p, 'けしゴム')
  await settle()
  const targets = [
    await pointOnPart(p, 0, 0, 0.1),
    await pointOnPart(p, 3, 0, 1.36),
    await pointOnPart(p, -3, -1, 0.45),
    await pointOnPart(p, 0, -3, 1.38),
  ]
  const erasedHover = new Set()
  for (const pt of targets) {
    await p.mouse.move(...pt)
    const res = await checkOutline(pt, 'eraser')
    expect(res.draws, 'eraser must not redraw scene').toBe(0)
    expect(res.hover, 'eraser hover cell').toBe(res.under)
    expect(res.encloses, 'eraser outline encloses cell').toBe(true)
    expect(res.shown, 'eraser tag matches topOf').toBe(res.expectedTag)
    erasedHover.add(res.hover)
  }
  expect(erasedHover.size, 'eraser outlined all 4 targets').toBe(targets.length)
  await glOK(p)
})
