const { test, expect } = require('@playwright/test')
const { pathToFileURL } = require('node:url')
const { patient, named, reach } = require('./studio-kit.cjs')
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
const at = (p, x, z) => p.evaluate(([u, v]) => project(u + 0.5, v + 0.5), [x, z])
const tile = async (p, x, z) => p.mouse.click(...(await at(p, x, z)))
const changes = (p, n) => expect(p.locator('#count')).toHaveText('変えた所 ' + n + ' マス')
const glOK = async (p) => expect(await p.evaluate(() => gl.getError())).toBe(0)
// Steps from Mina's door to the shop, over the ground as it is drawn now; none when no way is left.
const steps = (p) =>
  expect.poll(() =>
    p.evaluate(() => {
      const [hx, hz, sx, sz] = data.commute
      return pathfind([cell(hx, hz), cell(sx, sz)]).length - 1
    }),
  )
const canal = async (p) => {
  await click(p, '水')
  await dragTile(p, 763, 757, 773, 757)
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
})
test('cross water, compare, undo, save and import safely', async ({ page: p }, info) => {
  await steps(p).toBe(14)
  await canal(p)
  await steps(p).toBe(24)
  await glOK(p)
  await p.screenshot({ path: info.outputPath('canal.png') })
  await click(p, 'とび石')
  await tile(p, 768, 757)
  await steps(p).toBe(14)
  await p.screenshot({ path: info.outputPath('crossing.png') })
  await click(p, '1つもどす')
  await steps(p).toBe(24)
  await click(p, '1つすすめる')
  await steps(p).toBe(14)
  await click(p, 'はじめの地図')
  await expect.poll(() => p.evaluate(() => soil[cell(768, 757)])).toBe(1)
  await click(p, 'いまの地図')
  await expect.poll(() => p.evaluate(() => soil[cell(768, 757)])).toBe(3)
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
  expect(d.cells).toContainEqual([768, 757, 3, 5])
  d.cells.push([1536, 768, 1, 0])
  await code.fill(JSON.stringify(d))
  await click(p, 'はりつけた文字を読む')
  await expect(p.locator('#error')).toContainText('そのまま')
  await click(p, '閉じる')
  await changes(p, 11)
  await glOK(p)
})
test('draw a whole stroke, place props and protect original buildings', async ({ page: p }) => {
  await click(p, '道')
  const [x, y] = await at(p, 761, 754)
  await p.mouse.move(x, y)
  await p.mouse.down()
  await p.mouse.move(...(await at(p, 765, 754)), { steps: 12 })
  await p.mouse.up()
  await changes(p, 5)
  await p.keyboard.press('Meta+z')
  await changes(p, 0)
  for (const [j, name] of ['家', 'とう', '松の木', 'さく', '石だたみ'].entries()) {
    await click(p, name)
    await tile(p, 762 + (j % 2), 754 + j)
    await changes(p, j + 1)
    await glOK(p)
  }
  await click(p, '草地')
  await tile(p, 766, 756)
  await changes(p, 5)
  await click(p, 'けしゴム')
  await tile(p, 762, 754)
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
  await click(p, '道')
  await tile(p, 766, 760)
  await changes(p, 1)
  await find(p, 'けしゴム')
  await expect(button(p, 'けしゴム')).toBeInViewport()
  await find(p, '保存・読みこみ')
  await expect(button(p, '保存・読みこみ')).toBeInViewport()
  await glOK(p)
})
const elevationAt = (p, x, z) => p.evaluate(([u, v]) => corners(cell(u, v)).map((i) => heights[i]), [x, z])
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
  await tile(p, 768, 757)
  await expect(p.locator('#count')).toContainText('高さ 4 か所')
  await steps(p).toBe(18)
  expect(await elevationAt(p, 768, 757)).toEqual([7, 7, 7, 7])
  await p.screenshot({ path: info.outputPath('hill.png') })
  await click(p, 'はじめの地図')
  expect(await elevationAt(p, 768, 757)).toEqual([4, 4, 4, 4])
  await click(p, 'いまの地図')
  await click(p, '坂道')
  await dragTile(p, 768, 757, 768, 753)
  await dragTile(p, 768, 757, 768, 761)
  await p.screenshot({ path: info.outputPath('ramps.png') })
  await steps(p).toBe(14)
  expect(await elevationAt(p, 768, 756)).toEqual([6, 6, 7, 7])
  expect(await elevationAt(p, 768, 758)).toEqual([7, 7, 6, 6])
  await click(p, '1つもどす')
  expect(await elevationAt(p, 768, 758)).toEqual([7, 7, 4, 4])
  await click(p, '1つすすめる')
  await openFiles(p)
  const saved = JSON.parse(await p.getByLabel('つくった世界の文字').inputValue())
  // A file saved when the page still had a walking test names two places: it is read as before.
  saved.route = [
    [768, 757],
    [768, 759],
  ]
  expect(saved.heights.length).toBe(12)
  await click(p, 'ぜんぶ消して、はじめの地図にする')
  await click(p, '消す')
  await changes(p, 0)
  expect(await elevationAt(p, 768, 757)).toEqual([4, 4, 4, 4])
  await openFiles(p)
  const code = p.getByLabel('つくった世界の文字')
  await code.fill(JSON.stringify({ ...saved, heights: [[766, 756, 9]] }))
  await click(p, 'はりつけた文字を読む')
  await expect(p.locator('#error')).toContainText('そのまま')
  await code.fill(JSON.stringify(saved))
  await click(p, 'はりつけた文字を読む')
  await expect(p.locator('#project')).toBeHidden()
  expect(await elevationAt(p, 768, 756)).toEqual([6, 6, 7, 7])
  await openFiles(p)
  await code.fill(JSON.stringify({ ...saved, version: 1, heights: undefined, cells: [[768, 757, 3, 0]] }))
  await click(p, 'はりつけた文字を読む')
  await changes(p, 1)
  expect(await elevationAt(p, 768, 757)).toEqual([4, 4, 4, 4])
  await click(p, '1つもどす')
  expect(await elevationAt(p, 768, 757)).toEqual([7, 7, 7, 7])
  await glOK(p)
})
test('shared corners move once per stroke, flatten, protect and restore', async ({ page: p }, info) => {
  await click(p, '高さ')
  await click(p, '高くする')
  await p.getByLabel('1回の高さ').selectOption('2')
  await dragTile(p, 762, 754, 762, 758)
  await expect(p.locator('#count')).toContainText('高さ 12 か所')
  expect(await elevationAt(p, 762, 755)).toEqual([6, 6, 6, 6])
  await click(p, '低くする')
  await tile(p, 762, 755)
  expect(await elevationAt(p, 762, 755)).toEqual([4, 4, 4, 4])
  await click(p, '平らにする')
  await dragTile(p, 762, 757, 762, 755)
  expect(await elevationAt(p, 762, 755)).toEqual([6, 6, 6, 6])
  await click(p, 'けしゴム')
  await dragTile(p, 762, 754, 762, 758)
  await changes(p, 0)
  await click(p, '高くする')
  await tile(p, 766, 756)
  expect(await elevationAt(p, 766, 756)).toEqual([4, 4, 4, 4])
  await glOK(p)
  await p.setViewportSize({ width: 390, height: 700 })
  await find(p, 'けしゴム')
  await expect(button(p, 'けしゴム')).toBeInViewport()
  await expect(p.getByLabel('1回の高さ')).toBeInViewport()
  await p.screenshot({ path: info.outputPath('phone.png') })
})
const getPart = (p, x, z) => p.evaluate(([u, v]) => partAt(cell(u, v)), [x, z])
test('inn draft, roof, movement, collisions and round trip', async ({ page: p }, info) => {
  await p.goto(entry.replace('Sandbox', 'Build'))
  await changes(p, 63)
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
  await tile(p, 760, 756)
  await expect.poll(() => p.evaluate(() => pos(walker.at))).toEqual([760, 756])
  await expect(p.locator('#instruction')).toContainText('建物の中')
  await p.screenshot({ path: info.outputPath('inside.png') })
  await tile(p, 760, 755)
  await expect(p.locator('#instruction')).toContainText('入れません')
  await p.keyboard.press('ArrowRight')
  await expect.poll(() => p.evaluate(() => pos(walker.at))).toEqual([761, 756])
  await click(p, '中をつくる')
  await click(p, 'かべ')
  await tile(p, 760, 759)
  expect(await getPart(p, 760, 759)).toBe(7)
  expect(await p.evaluate(() => pathfind([cell(760, 760), cell(760, 756)]))).toEqual([])
  await click(p, '歩いてみる')
  await expect(p.locator('#instruction')).toContainText('外')
  await tile(p, 760, 756)
  await expect(p.locator('#instruction')).toContainText('通れる道がありません')
  await click(p, '1つもどす')
  expect(await getPart(p, 760, 759)).toBe(9)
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
  expect(await getPart(p, 760, 759)).toBe(9)
  await click(p, 'はじめの地図')
  await expect.poll(() => p.evaluate(() => groups.get('build6').list.length)).toBe(0)
  await click(p, 'いまの地図')
  await click(p, '地面')
  await click(p, '水')
  await tile(p, 760, 756)
  expect(await getPart(p, 760, 756)).toBe(14)
  await glOK(p)
})
test('free building and atomic template placement', async ({ page: p }) => {
  await click(p, '建物')
  await click(p, '宿屋の見本')
  await changes(p, 63)
  await click(p, '1つもどす')
  await changes(p, 0)
  await click(p, 'ゆか')
  await dragTile(p, 758, 756, 762, 756)
  await changes(p, 5)
  for (const [i, name] of ['まど', 'かべ', '入口', 'ベッド', 'だんろ'].entries()) {
    await click(p, name)
    await tile(p, 758 + i, 756)
    expect(await getPart(p, 758 + i, 756)).toBe([8, 7, 9, 10, 13][i])
  }
  await click(p, '宿屋')
  await tile(p, 760, 756)
  await changes(p, 5)
  await expect(p.locator('#instruction')).toContainText('9 × 7')
  await click(p, 'けしゴム')
  await dragTile(p, 758, 756, 762, 756)
  await changes(p, 5)
  expect(await getPart(p, 758, 756)).toBe(6)
  await dragTile(p, 758, 756, 762, 756)
  await changes(p, 0)
  await click(p, '宿屋')
  await tile(p, 759, 756)
  await changes(p, 63)
  await click(p, '1つもどす')
  await changes(p, 0)
  await click(p, '1つすすめる')
  await changes(p, 63)
  await glOK(p)
})
test('small screen building and terrain stay in sync', async ({ page: p }) => {
  await p.setViewportSize({ width: 360, height: 690 })
  await p.goto(entry.replace('Sandbox', 'Build'))
  await changes(p, 63)
  await find(p, 'じゅうたん')
  await expect(button(p, 'じゅうたん')).toBeInViewport()
  expect(await p.evaluate(() => document.body.scrollWidth <= innerWidth)).toBe(true)
  await click(p, '真上から')
  await expect(p.locator('#overhead')).toHaveText('ななめから')
  await find(p, 'ななめから')
  await expect(button(p, 'ななめから')).toBeVisible()
  await click(p, 'だんろ')
  await tile(p, 760, 756)
  await click(p, 'ななめから')
  expect(await getPart(p, 760, 756)).toBe(13)
  await click(p, '地面')
  await click(p, '高さ')
  await click(p, '高くする')
  const before = await elevationAt(p, 760, 756)
  await tile(p, 760, 756)
  expect(await elevationAt(p, 760, 756)).toEqual(before)
  await click(p, '建物')
  await click(p, '外から見る')
  await click(p, '歩いてみる')
  await tile(p, 760, 757)
  await expect.poll(() => p.evaluate(() => pos(walker.at))).toEqual([760, 757])
  await glOK(p)
})

const openInn = async (p) => {
  await p.goto(entry.replace('Sandbox', 'Build'))
  await changes(p, 63)
}
const pointOnPart = (p, x, z, h) =>
  p.evaluate(([u, v, up]) => project(u + 0.5, v + 0.5, elevation(u + 0.5, v + 0.5) + up), [x, z, h])
test('review: pick the visible fireplace and window, not the ground behind them', async ({ page: p }) => {
  await openInn(p)
  await click(p, 'けしゴム')
  const pt = await pointOnPart(p, 763, 756, 1.36)
  await p.mouse.move(...pt)
  await expect.poll(() => p.evaluate(() => (hover === null ? null : pos(hover)))).toEqual([763, 756])
  await p.mouse.down()
  await p.mouse.move(pt[0] + 1, pt[1])
  await p.mouse.up()
  expect(await getPart(p, 763, 756)).toBe(6)
  expect(await getPart(p, 763, 755)).toBe(10)
  await click(p, 'かべ')
  await p.mouse.click(...(await pointOnPart(p, 760, 753, 1.38)))
  expect(await getPart(p, 760, 753)).toBe(7)
  expect(await getPart(p, 760, 752)).toBe(0)
  await glOK(p)
})
test('review: an enclosed gap is not an exterior spawn', async ({ page: p }) => {
  await openInn(p)
  await click(p, 'かべ')
  await tile(p, 760, 759)
  await click(p, 'けしゴム')
  await tile(p, 760, 756)
  await changes(p, 63)
  await tile(p, 760, 756)
  await changes(p, 62)
  await click(p, '歩いてみる')
  await expect(p.locator('#instruction')).toContainText('外')
  expect(await p.evaluate(() => pathfind([cell(760, 760), walker.at]).length)).toBeGreaterThan(0)
  await tile(p, 760, 757)
  await expect(p.locator('#instruction')).toContainText('道がありません')
})
test('review: canceled file read cannot overwrite an active edit', async ({ page: p }) => {
  await openInn(p)
  await openFiles(p)
  const empty = { ...JSON.parse(await p.locator('#json').inputValue()), cells: [] }
  await p.evaluate(() => {
    const read = File.prototype.text
    File.prototype.text = function () {
      const data = read.call(this)
      return new Promise((resolve) => {
        window.completeRead = () => data.then(resolve)
      })
    }
  })
  await p
    .locator('#import')
    .setInputFiles({ name: 'empty.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(empty)) })
  await p.waitForFunction(() => !!window.completeRead)
  await click(p, '閉じる')
  await click(p, 'かべ')
  await p.mouse.move(...(await at(p, 760, 756)))
  await p.mouse.down()
  await p.evaluate(() => window.completeRead())
  await p.mouse.up()
  expect(await getPart(p, 760, 756)).toBe(7)
  await changes(p, 63)
  await click(p, '1つもどす')
  expect(await getPart(p, 760, 756)).toBe(14)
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
  expect(await getPart(p, 760, 756)).toBe(14)
  await tile(p, 760, 756)
  expect(await getPart(p, 760, 756)).toBe(6)
  await changes(p, 63)
  await tile(p, 760, 756)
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
  const sample = await p.evaluate(() => {
    const time = performance.now.bind(performance)
    let now = time()
    const z = () => [...groups].find(([k, g]) => k.startsWith('stride') && g.list.length)[1].list[2]
    try {
      performance.now = () => now
      walkTo(cell(760, 756))
      now += 160
      render()
      const before = z()
      walkTo(cell(761, 757))
      render()
      return [before, z()]
    } finally {
      delete performance.now
    }
  })
  expect(sample[1]).toBeCloseTo(sample[0], 5)
  await expect.poll(() => p.evaluate(() => pos(walker.at))).toEqual([761, 757])
})
test('review: a detached table inside a sealed shell is not a separate exterior lot', async ({ page: p }) => {
  await openInn(p)
  await openFiles(p)
  const json = p.locator('#json'),
    d = JSON.parse(await json.inputValue())
  d.cells = d.cells.filter(([x, z]) => x === 756 || x === 764 || z === 753 || z === 759)
  for (const row of d.cells) if (row[3] === 9) row[3] = 7
  d.cells.push([760, 756, 0, 12])
  await json.fill(JSON.stringify(d))
  await click(p, 'はりつけた文字を読む')
  await changes(p, 29)
  await click(p, '歩いてみる')
  await expect(p.locator('#instruction')).toContainText('外')
  expect(await p.evaluate(() => pathfind([cell(760, 760), walker.at]).length)).toBeGreaterThan(0)
  await tile(p, 760, 757)
  await expect(p.locator('#instruction')).toContainText('道がありません')
})

test('recheck: crossing the fireplace edge never deletes the hidden bed', async ({ page: p }) => {
  await openInn(p)
  await click(p, 'けしゴム')
  // The highest pixel of the fireplace over the middle of its cell: one further up, the bed is hit.
  const edge = () =>
    p.evaluate(() => {
      const fire = cell(763, 756),
        [u, v] = project(763.5, 756.5, elevation(763.5, 756.5) + 0.3)
      const x = Math.round(u)
      let y = Math.round(v)
      while (hit({ offsetX: x, offsetY: y - 1 }) === fire) y--
      return [x, y]
    })
  let [x, y] = await edge()
  await p.mouse.move(x, y)
  await p.mouse.down()
  await p.mouse.move(x, y - 1)
  await p.mouse.up()
  expect(await getPart(p, 763, 756)).toBe(6)
  expect(await getPart(p, 763, 755)).toBe(10)
  await changes(p, 63)
  await click(p, '1つもどす')
  ;[x, y] = await edge()
  await p.mouse.move(x, y)
  await p.mouse.down()
  await p.mouse.move(x, y - 7)
  await p.mouse.up()
  expect(await getPart(p, 763, 756)).toBe(6)
  expect(await getPart(p, 763, 755)).toBe(10)
  // The floor behind them is not what the line began with.
  expect(await getPart(p, 762, 754)).toBe(6)
})
test('recheck: avoid the isolated patch between water and the inn', async ({ page: p }) => {
  await openInn(p)
  await click(p, 'かべ')
  await tile(p, 760, 759)
  await click(p, '地面')
  await click(p, '水')
  for (const [x, z] of [
    [760, 751],
    [759, 752],
    [761, 752],
  ])
    await tile(p, x, z)
  await changes(p, 66)
  await click(p, '建物')
  await click(p, '歩いてみる')
  await expect(p.locator('#instruction')).toContainText('外')
  expect(await p.evaluate(() => pathfind([walker.at, cell(760, 762)]).length)).toBeGreaterThan(0)
})
test('recheck: redirecting on the second step keeps the rendered pose', async ({ page: p }) => {
  await openInn(p)
  await click(p, '歩いてみる')
  const poses = await p.evaluate(() => {
    let now = performance.now() - 390
    const pose = () => [...groups].find(([k, g]) => k.startsWith('stride') && g.list.length)[0]
    try {
      performance.now = () => now
      walkTo(cell(760, 756))
      now += 390
      render()
      const before = pose()
      walkTo(cell(761, 757))
      render()
      return [before, pose()]
    } finally {
      delete performance.now
    }
  })
  expect(poses[1]).toBe(poses[0])
  await expect.poll(() => p.evaluate(() => pos(walker.at))).toEqual([761, 757])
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
    [758, 752],
    [759, 752],
    [760, 752],
    [761, 752],
    [762, 752],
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
    await pointOnPart(p, 760, 756, 0.1),
    await pointOnPart(p, 763, 756, 1.36),
    await pointOnPart(p, 757, 755, 0.45),
    await pointOnPart(p, 760, 753, 1.38),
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
