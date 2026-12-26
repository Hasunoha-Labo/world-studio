// World file saving (goccha.map v1), AirDrop share path, rooms handling, whole-map refusals,
// limits, name sanitization, import refusal sentences, and phone/desktop layout.
const { test, expect } = require('@playwright/test')
const { readFile } = require('node:fs/promises')
const { isRoomTest, seed, fileEntry, visitor } = require('./studio-kit.cjs')
const { worldTools } = require('./world-file-worlds.cjs')
test.use({ channel: 'chrome' })

const loaded = (page) => expect(page.locator('#load')).toBeHidden()

const landOf = (page) => page.evaluate(() => data.land)

async function openProject(page, v) {
  await v.press('保存・読みこみ')
  await expect(page.locator('#project')).toBeVisible()
}

for (const [label, screen] of [
  ['desktop', { viewport: { width: 1280, height: 800 }, hasTouch: false, isMobile: false }],
  ['phone upright 390x664', { viewport: { width: 390, height: 664 }, hasTouch: true, isMobile: true }],
  ['phone sideways 844x390', { viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true }],
]) {
  test.describe(`world file (${label})`, () => {
    test.use(screen)

    test('saves goccha.map v1 with title/author (filled and empty), keeps the names with the world, and opens back intact', async ({
      page,
      hasTouch,
    }) => {
      test.setTimeout(90_000)
      const v = visitor(page, hasTouch)
      await v.open(fileEntry('Sandbox'))
      await page.evaluate(() => localStorage.clear())
      await page.reload()
      await loaded(page)
      const landMeta = await landOf(page)

      // Draw heights, ground, tree, fence, water + stones, and clear a base tree.
      const drawn = await page.evaluate(() => {
        let baseTree = null
        for (let z = 720; z < 790 && !baseTree; z++) {
          for (let x = 720; x < 790 && !baseTree; x++) {
            const i = cell(x, z)
            if (trees[i] && !fixed.has(i)) baseTree = [x, z]
          }
        }
        const edits = [
          [750, 750, 1, 0], // road
          [751, 750, 5, 0], // stone
          [752, 750, 0, 1], // tree
          [753, 750, 0, 4], // fence
          [754, 750, 3, 5], // water + stones
        ]
        if (baseTree) edits.push([baseTree[0], baseTree[1], baseCells[cell(baseTree[0], baseTree[1])], 0])
        const cellDiff = new Map()
        for (const [x, z, g, o] of edits) {
          const i = cell(x, z)
          cellDiff.set(i, draft.get(i))
          setCell(i, addItem(g, o))
        }
        const hCorner = corner(745, 745)
        const levelDiff = new Map([[hCorner, raised.get(hCorner)]])
        writeHeight(hCorner, baseHeights[hCorner] + 1)
        commit(cellDiff, levelDiff)
        saveWorld()
        return {
          baseTree,
          cells: [...draft].toSorted((a, b) => a[0] - b[0]),
          heights: [...raised].toSorted((a, b) => a[0] - b[0]),
        }
      })

      // 1. Save with empty title and author.
      await openProject(page, v)
      await v.fits('project normal empty')
      await expect(page.locator('#mapRooms')).toBeHidden()
      await expect(page.locator('#mapRefusal')).toBeHidden()
      await expect(page.locator('#saveStudio')).toBeHidden()
      await expect(page.locator('#save')).toHaveText('ファイルに保存')
      const [dlEmpty] = await Promise.all([page.waitForEvent('download'), v.hit(page.locator('#save'))])
      expect(dlEmpty.suggestedFilename()).toMatch(/\.json$/)
      const mapEmpty = JSON.parse(await readFile(await dlEmpty.path(), 'utf8'))
      expect(mapEmpty.format).toBe('goccha.map')
      expect(mapEmpty.version).toBe(1)
      expect(mapEmpty.title).toBe('')
      expect(mapEmpty.author).toBe('')
      expect(mapEmpty.land).toEqual({ seed: 7, fingerprint: landMeta.fingerprint })
      expect(mapEmpty.buildings).toEqual([])
      expect(mapEmpty.heights.length).toBe(1)
      expect(mapEmpty.standing).toContainEqual([753, 750, 'fence'])
      expect(mapEmpty.standing).toContainEqual([754, 750, 'stones'])
      if (drawn.baseTree) expect(mapEmpty.standing).toContainEqual([drawn.baseTree[0], drawn.baseTree[1], 'none'])

      // 2. Save with title and author, verify remembered on reload (device-local only).
      await page.locator('#mapTitle').fill('みなとの道')
      await page.locator('#mapAuthor').fill('みなと')
      const [dlNamed] = await Promise.all([page.waitForEvent('download'), v.hit(page.locator('#save'))])
      const namedPath = await dlNamed.path()
      const mapNamed = JSON.parse(await readFile(namedPath, 'utf8'))
      expect(mapNamed.title).toBe('みなとの道')
      expect(mapNamed.author).toBe('みなと')

      // The names are part of the world: kept with it over a reload, gone when it is cleared away, and back with it.
      await page.evaluate(() => saveWorld())
      await page.reload()
      await loaded(page)
      await openProject(page, v)
      const names = async (title, author) => {
        await expect(page.locator('#mapTitle')).toHaveValue(title)
        await expect(page.locator('#mapAuthor')).toHaveValue(author)
      }
      await names('みなとの道', 'みなと')
      await v.hit(page.locator('#reset'))
      await v.hit(page.locator('#resetSure button.danger'))
      await openProject(page, v)
      await names('', '')
      await page.locator('#import').setInputFiles(namedPath)
      await expect(page.locator('#project')).toBeHidden()

      const restored = await page.evaluate(() => ({
        cells: [...draft].toSorted((a, b) => a[0] - b[0]),
        heights: [...raised].toSorted((a, b) => a[0] - b[0]),
      }))
      expect(restored.cells).toEqual(drawn.cells)
      expect(restored.heights).toEqual(drawn.heights)

      await openProject(page, v)
      await names('みなとの道', 'みなと')
    })

    test('handles worlds with rooms honestly (game map without houses + full studio file) in both switch modes', async ({
      page,
      hasTouch,
    }) => {
      test.setTimeout(90_000)
      const v = visitor(page, hasTouch)
      await v.open(fileEntry('Sandbox'))
      const landMeta = await landOf(page)

      // Build a room on flat grass plus changed ground, height, and a removed base tree under/around it.
      const extra = await page.evaluate(() => {
        // Find a clear flat 5x5 grass patch near the town.
        let bx = 740
        let bz = 740
        outer: for (let z = 720; z < 790; z++) {
          for (let x = 720; x < 790; x++) {
            let ok = true
            for (let dz = 0; dz < 5 && ok; dz++) {
              for (let dx = 0; dx < 5 && ok; dx++) {
                const i = cell(x + dx, z + dz)
                if (baseCells[i] !== 0 || locked(i) || flatness(i) > 0) ok = false
              }
            }
            if (ok) {
              bx = x
              bz = z
              break outer
            }
          }
        }
        let baseTree = null
        for (let z = 720; z < 790 && !baseTree; z++) {
          for (let x = 720; x < 790 && !baseTree; x++) {
            const i = cell(x, z)
            if (trees[i] && !fixed.has(i) && flatness(i) === 0 && baseCells[i] === 0) {
              baseTree = [x, z]
            }
          }
        }
        const cellDiff = new Map()
        const roadCell = cell(bx - 2, bz)
        cellDiff.set(roadCell, draft.get(roadCell))
        setCell(roadCell, addItem(1, 0))
        const hCorner = corner(bx - 4, bz - 4)
        const levelDiff = new Map([[hCorner, raised.get(hCorner)]])
        writeHeight(hCorner, baseHeights[hCorner] + 1)
        if (ROOM_MEASURES) {
          const b = {
            at: [bx, bz],
            use: 'house',
            storeys: [{ rows: ['####', '#..#', '#..#', '#d##'], things: [] }],
          }
          if (baseTree) {
            // Put a second building right on top of the base tree cell to test removed tree under building.
            const tb = {
              at: [baseTree[0], baseTree[1]],
              use: 'house',
              storeys: [{ rows: ['###', '#d#'], things: [] }],
            }
            savingReplaceBuildings([b, tb])
          } else {
            savingReplaceBuildings([b])
          }
        } else {
          const rows = ['####', '#..#', '#..#', '#d##']
          for (let rz = 0; rz < rows.length; rz++) {
            for (let rx = 0; rx < rows[rz].length; rx++) {
              const i = cell(bx + rx, bz + rz)
              cellDiff.set(i, draft.get(i))
              setCell(i, addItem(0, legend[rows[rz][rx]]))
            }
          }
          if (baseTree) {
            const ti = cell(baseTree[0], baseTree[1])
            cellDiff.set(ti, draft.get(ti))
            setCell(ti, addItem(5, FLOOR))
          }
        }
        commit(cellDiff, levelDiff)
        return { bx, bz, baseTree, hasRooms: worldHasRooms() }
      })
      expect(extra.hasRooms).toBe(true)

      await openProject(page, v)
      await v.fits('project with rooms')
      await expect(page.locator('#mapRooms')).toBeVisible()
      await expect(page.locator('#mapRooms')).toContainText('まだゲームに入りません')
      await expect(page.locator('#save')).toHaveText('ゲーム用に保存（建物なし）')
      await expect(page.locator('#saveStudio')).toBeVisible()
      await expect(page.locator('#saveStudio')).toHaveText('建物ごと保存（つづき用）')

      // 1. Game map file: valid goccha.map with buildings:[], no room parts, keeping ground/heights/removed tree.
      const [dlGame] = await Promise.all([page.waitForEvent('download'), v.hit(page.locator('#save'))])
      const gameMap = JSON.parse(await readFile(await dlGame.path(), 'utf8'))
      expect(gameMap.format).toBe('goccha.map')
      expect(gameMap.land).toEqual({ seed: 7, fingerprint: landMeta.fingerprint })
      expect(gameMap.buildings).toEqual([])
      expect(gameMap.ground).toContainEqual([extra.bx - 2, extra.bz, 'road'])
      expect(gameMap.heights.some(([x, z]) => x === extra.bx - 4 && z === extra.bz - 4)).toBe(true)
      if (extra.baseTree) {
        expect(gameMap.standing).toContainEqual([extra.baseTree[0], extra.baseTree[1], 'none'])
        if (!isRoomTest) expect(gameMap.ground).toContainEqual([extra.baseTree[0], extra.baseTree[1], 'stone'])
      }

      // 2. Studio file: keeps all rooms and view whole.
      const [dlStudio] = await Promise.all([page.waitForEvent('download'), v.hit(page.locator('#saveStudio'))])
      const studioPath = await dlStudio.path()
      const studioJson = JSON.parse(await readFile(studioPath, 'utf8'))
      expect(studioJson.version).toBe(isRoomTest ? 4 : 3)
      // Two files that lie side by side are told apart by their names, and the game lists only its own: a file of
      // another format it leaves alone (its own answer: `listed` in site/test/game-map-answers.json).
      expect(studioJson.format).toBe('goccha.studio')
      expect(dlGame.suggestedFilename()).toBe('goccha-map.json')
      expect(dlStudio.suggestedFilename()).toBe('goccha-map-つづき用.json')
      expect(Array.isArray(studioJson.camera)).toBe(true)

      await v.hit(page.locator('#reset'))
      await v.hit(page.locator('#resetSure button.danger'))
      expect(await page.evaluate(() => worldHasRooms())).toBe(false)

      await openProject(page, v)
      await page.locator('#import').setInputFiles(studioPath)
      await expect(page.locator('#project')).toBeHidden()
      expect(await page.evaluate(() => worldHasRooms())).toBe(true)
    })

    test('enforces name limits & bad chars, whole-map refusals with spot jump, and strict import errors', async ({
      page,
      hasTouch,
    }) => {
      test.setTimeout(90_000)
      const v = visitor(page, hasTouch)
      await v.open(fileEntry('Sandbox'))
      const landMeta = await landOf(page)

      // 1. Name sanitization on input + 60-codepoint limit (including emoji).
      await openProject(page, v)
      await page.locator('#mapTitle').fill('みなと\u202eの\x07地図\u200e')
      await expect(page.locator('#mapTitle')).toHaveValue('みなとの地図')
      await expect(page.locator('#error')).toContainText('取りのぞきました')
      await expect(page.locator('#save')).toBeEnabled()

      await page.locator('#mapTitle').fill('🏠'.repeat(61))
      await expect(page.locator('#mapRefusal')).toBeVisible()
      await expect(page.locator('#mapRefusalText')).toContainText('60 文字まで')
      await expect(page.locator('#save')).toBeDisabled()
      await expect(page.locator('#saveStudio')).toBeVisible()
      await page.locator('#mapTitle').fill('🏠'.repeat(60))
      await expect(page.locator('#mapRefusal')).toBeHidden()
      await expect(page.locator('#save')).toBeEnabled()
      await page.locator('#mapTitle').fill('')
      await page.locator('#project form button').click()

      // 2. Whole-map refusal: block start -> refused with reason + その場所を見る + つづき用に保存.
      const [sx, sz] = landMeta.start
      await page.evaluate(
        ([x, z]) => {
          setCell(cell(x, z), addItem(3, 0)) // water on start
          commit(new Map([[cell(x, z), undefined]]), new Map())
        },
        [sx, sz],
      )
      await openProject(page, v)
      await v.fits('project start_blocked refusal')
      await expect(page.locator('#mapRefusal')).toBeVisible()
      await expect(page.locator('#mapRefusalText')).toContainText('出発する場所')
      await expect(page.locator('#save')).toBeDisabled()
      await expect(page.locator('#saveStudio')).toBeVisible()
      await expect(page.locator('#mapShowSpot')).toBeVisible()
      await v.hit(page.locator('#mapShowSpot'))
      await expect(page.locator('#project')).toBeHidden()
      const spotted = await page.evaluate(() => ({
        hasTrace: Boolean(trace && trace.cells.size > 0),
        notice: $('instruction').textContent,
      }))
      expect(spotted.hasTrace).toBe(true)
      expect(spotted.notice).toContain('出発する場所')

      // 3. Whole-map refusal: goods_buried.
      const [gx, gz] = landMeta.goods[0]
      await page.evaluate(
        ([sx0, sz0, x, z]) => {
          setCell(cell(sx0, sz0), undefined)
          setCell(cell(x, z), addItem(3, 0))
          commit(new Map(), new Map())
        },
        [sx, sz, gx, gz],
      )
      await openProject(page, v)
      await expect(page.locator('#mapRefusalText')).toContainText('石がうまっています')
      await expect(page.locator('#save')).toBeDisabled()
      await page.locator('#project form button').click()

      // 4. Whole-map refusal: tomb_cut_off (ring around start + goods, avoiding any stand sites).
      await page.evaluate(
        ([sx0, sz0, gx0, gz0]) => {
          setCell(cell(gx0, gz0), undefined)
          const minX = Math.min(sx0, gx0) - 1
          const maxX = Math.max(sx0, gx0) + 1
          const minZ = Math.min(sz0, gz0) - 1
          const maxZ = Math.max(sz0, gz0) + 1
          for (let z = minZ; z <= maxZ; z++) {
            for (let x = minX; x <= maxX; x++) {
              if (x > minX && x < maxX && z > minZ && z < maxZ) continue
              const i = cell(x, z)
              if (!locked(i)) setCell(i, addItem(3, 0))
            }
          }
          commit(new Map(), new Map())
        },
        [sx, sz, gx, gz],
      )
      await openProject(page, v)
      await expect(page.locator('#mapRefusal')).toBeVisible()
      await expect(page.locator('#mapRefusalText')).toContainText('最初の墓所')
      await expect(page.locator('#save')).toBeDisabled()
      await v.hit(page.locator('#mapShowSpot'))
      // What is shown is what shuts the way, and it is in sight: not the crypt at the far end of it.
      const shut = await page.evaluate(() => ({ shown: [...trace.cells], mine: [...draft.keys()] }))
      expect(shut.shown.length).toBeGreaterThan(0)
      expect(shut.mine).toEqual(expect.arrayContaining(shut.shown))
      const hidden = () =>
        page.evaluate(() =>
          [...trace.cells].filter((i) => {
            const [x, y] = centerOf(i)
            return document.elementFromPoint(x, y)?.id !== 'gl'
          }),
        )
      await expect.poll(hidden).toEqual([])
      await openProject(page, v)
      // Can still save studio file even while refused!
      const [dlFallback] = await Promise.all([page.waitForEvent('download'), v.hit(page.locator('#saveStudio'))])
      expect(JSON.parse(await readFile(await dlFallback.path(), 'utf8')).seed).toBe(7)

      // 5. Painted cartway/footway onto grass is refused before handing over a file.
      await page.evaluate(() => {
        for (const i of draft.keys()) setCell(i, undefined)
        const target = cell(740, 740)
        draft.set(target, addItem(6, 0)) // cartway on grass, which no tool of this page paints
        commit(new Map(), new Map())
      })
      await page.locator('#project form button').click()
      await openProject(page, v)
      await expect(page.locator('#mapRefusalText')).toContainText('車道や歩道')
      await expect(page.locator('#save')).toBeDisabled()
      await expect(page.locator('#mapShowSpot')).toBeVisible()

      // 4. Import error cases (condition 7): each gets one plain sentence, and today's world stays.
      const beforeImport = await page.evaluate(() => JSON.stringify([...draft]))
      const badPayloads = [
        [
          'old land goccha.map',
          JSON.stringify({ format: 'goccha.map', version: 1, land: { seed: 7, fingerprint: '0000000000000000' } }),
          /前の土地|別の地図/,
        ],
        [
          'old land studio',
          JSON.stringify({ version: 2, seed: 7, revision: '0000000000000000', heights: [], cells: [] }),
          /前の土地|別の地図/,
        ],
        ['damaged JSON', '{こわれた', /こわれていて読めませんでした/],
        ['another program', JSON.stringify({ app: 'other', items: [1, 2] }), /別のソフト/],
        [
          'work instead of world',
          JSON.stringify({
            format: 'goccha.building',
            version: 1,
            title: '宿',
            author: '人',
            use: 'inn',
            rows: ['#d#'],
            goals: [],
          }),
          /作品/,
        ],
        [
          'unknown field goccha.map',
          JSON.stringify({
            format: 'goccha.map',
            version: 1,
            land: { seed: 7, fingerprint: landMeta.fingerprint },
            extra: 1,
          }),
          /読めない内容/,
        ],
        [
          'unknown ground goccha.map',
          JSON.stringify({
            format: 'goccha.map',
            version: 1,
            land: { seed: 7, fingerprint: landMeta.fingerprint },
            ground: [[750, 750, 'lava']],
          }),
          /地面の種類/,
        ],
        [
          'unknown standing goccha.map',
          JSON.stringify({
            format: 'goccha.map',
            version: 1,
            land: { seed: 7, fingerprint: landMeta.fingerprint },
            standing: [[750, 750, 'dragon']],
          }),
          /置かれた物/,
        ],
      ]
      if (!isRoomTest) {
        badPayloads.push([
          'buildings in shipped page',
          JSON.stringify({
            format: 'goccha.map',
            version: 1,
            land: { seed: 7, fingerprint: landMeta.fingerprint },
            buildings: [{ at: [750, 750], use: 'house', storeys: [{ rows: ['###', '#d#'] }] }],
          }),
          /建物/,
        ])
      }
      for (const [kind, body, pattern] of badPayloads) {
        await page.evaluate(() => ($('error').textContent = ''))
        await page
          .locator('#import')
          .setInputFiles({ name: 'test.json', mimeType: 'application/json', buffer: Buffer.from(body) })
        await expect(page.locator('#error'), kind).toHaveText(pattern)
        const err = await page.locator('#error').textContent()
        expect(err, `${kind}: one sentence`).toMatch(/^[^。]+。$/)
        expect(err, `${kind}: says world stays`).toContain('いまの世界はそのままです')
        expect(await page.evaluate(() => JSON.stringify([...draft])), `${kind}: world untouched`).toBe(beforeImport)
      }

      // 5. Hand-edited minimal goccha.map (with dirt, omitted optional fields) opens cleanly.
      const handEdited = JSON.stringify({
        format: 'goccha.map',
        version: 1,
        land: { seed: 7, fingerprint: landMeta.fingerprint },
        ground: [[750, 750, 'dirt']],
      })
      await page
        .locator('#import')
        .setInputFiles({ name: 'hand.json', mimeType: 'application/json', buffer: Buffer.from(handEdited) })
      await expect(page.locator('#project')).toBeHidden()
      expect(await page.evaluate(() => draft.get(cell(750, 750)))).toBe(2)
    })
  })
}

test.describe('worlds drawn at random with the tools of the page', () => {
  test.use({ viewport: { width: 1280, height: 800 } })
  // The game was asked about many more of these than are drawn here (world/world-file-worlds.cjs).
  const WORLDS = 24

  test('what is drawn comes back from both files as it was, also after the page was left', async ({ page }) => {
    test.setTimeout(120_000)
    const v = visitor(page, false)
    await v.open(fileEntry('Sandbox'))
    await page.evaluate(worldTools)
    const seen = { handed: 0, refused: 0, rooms: 0 }
    const trip = (n) =>
      page.evaluate(async (k) => {
        // What a file of the game says of a world: no building, and of a house put on a house of the town nothing,
        // for there is one already.
        const inGame = ({ cells, corners }) => ({
          cells: cells.filter(([x, z]) => !locked(cell(x, z))),
          corners,
          rooms: [],
        })
        worlds.draw(k)
        const drawn = worlds.shown()
        const saved = await worlds.save('道', '')
        const studio = worlds.open(saved.studio.text)
        const game = saved.game && worlds.open(saved.game.text)
        return { drawn, land: inGame(drawn), saved, studio, game: game && { ...game, shown: inGame(game.shown) } }
      }, n)
    for (let k = 0; k < WORLDS; k++) {
      const got = await trip(seed + k)
      const told = `world ${seed + k} (SEED=${seed})`
      expect(got.studio, told).toEqual({ said: '', shown: got.drawn })
      // A file of the game, or the reason there is none: never both, never neither.
      expect(got.saved.open, told).toBe(got.saved.game !== null)
      expect(got.saved.refusal === null, told).toBe(got.saved.game !== null)
      if (got.game) expect(got.game, told).toEqual({ said: '', shown: got.land })
      seen[got.game ? 'handed' : 'refused']++
      if (got.drawn.rooms.length) seen.rooms++
    }
    expect(seen.handed, `worlds with a file (SEED=${seed})`).toBeGreaterThan(WORLDS / 3)
    expect(seen.rooms, `worlds with a building (SEED=${seed})`).toBeGreaterThan(0)

    // What was opened last is on the device like anything drawn there.
    const last = await page.evaluate(() => {
      saveWorld()
      return worlds.shown()
    })
    await page.reload()
    await loaded(page)
    await page.evaluate(worldTools)
    expect(await page.evaluate(() => worlds.shown())).toEqual(last)
  })
})

test('a map written by hand opens whole, is kept on the device, and is saved again as the same map', async ({
  page,
}) => {
  const v = visitor(page, false)
  await v.open(fileEntry('Sandbox'))
  // What the game lets a file change and no tool here does: a fence on a footway, dirt, the ground around a tree of
  // the land that ends up on a steep slope.
  const text = await page.evaluate(() => {
    const free = (i) => !locked(i)
    const find = (fits) => {
      for (let i = 0; i < W * H; i++) if (free(i) && fits(i)) return pos(i)
      return null
    }
    const footway = find((i) => baseCells[i] === 7 && !baseStanding(i) && flatness(i) === 0)
    const cartway = find((i) => baseCells[i] === 6 && !baseStanding(i) && flatness(i) === 0)
    const [tx, tz] = find((i) => trees[i] && flatness(i) === 0 && pos(i)[0] > 0 && !protectedCorner(corners(i)[1]))
    const up = baseHeights[corner(tx + 1, tz)] + 2
    return JSON.stringify({
      format: 'goccha.map',
      version: 1,
      land: { seed: data.seed, fingerprint: data.land.fingerprint },
      heights: [
        [tx + 1, tz, up],
        [tx + 1, tz + 1, up],
      ],
      ground: [[tx, tz, 'dirt']],
      standing: [
        [...footway, 'fence'],
        [...cartway, 'fence'],
      ],
    })
  })
  const opened = await page.evaluate((map) => {
    $('files').click()
    $('json').value = map
    loadDesign()
    render()
    saveWorld()
    return {
      said: $('error').textContent,
      cells: [...draft],
      corners: [...raised],
      text: evaluateWorldForDialog().text,
    }
  }, text)
  expect(opened.said).toBe('')
  expect([opened.cells.length, opened.corners.length]).toEqual([3, 2])
  const [asked, got] = [JSON.parse(text), JSON.parse(opened.text)]
  expect(got.heights).toEqual(expect.arrayContaining(asked.heights))
  expect(got.ground).toEqual(expect.arrayContaining(asked.ground))
  expect(got.standing).toEqual(expect.arrayContaining(asked.standing))
  await page.reload()
  await loaded(page)
  const kept = await page.evaluate(() => ({ cells: [...draft], corners: [...raised] }))
  expect(new Map(kept.cells)).toEqual(new Map(opened.cells))
  expect(new Map(kept.corners)).toEqual(new Map(opened.corners))
})

test('the page as it opens, with its inn, can be saved for the game: the inn is left out, and takes nothing with it', async ({
  page,
}) => {
  const v = visitor(page, false)
  await v.open(fileEntry('Build'))
  expect(await page.evaluate(() => worldHasRooms())).toBe(true)
  await openProject(page, v)
  await expect(page.locator('#mapRefusal')).toBeHidden()
  const [dl] = await Promise.all([page.waitForEvent('download'), v.hit(page.locator('#save'))])
  const map = JSON.parse(await readFile(await dl.path(), 'utf8'))
  expect([map.heights, map.ground, map.standing, map.buildings]).toEqual([[], [], [], []])
})

test('every place of the game that can be cut off has a name in the dialog', async ({ page }) => {
  const v = visitor(page, false)
  await v.open(fileEntry('Sandbox'))
  const kinds = await page.evaluate(() => [
    ...new Set(gameLand.sites.flatMap((s) => (s.duty === 'tell' ? [s.kind] : []))),
  ])
  expect(kinds.length).toBeGreaterThan(5)
  expect(await page.evaluate((list) => list.filter((kind) => !CUT_OFF_WORDS[kind]), kinds)).toEqual([])
})

test('text pasted to be read stays while a title is written, and nothing is sent anywhere', async ({ page }) => {
  const sent = []
  page.on('request', (request) => {
    if (!/^(file|blob|data):/.test(request.url())) sent.push(request.url())
  })
  const v = visitor(page, false)
  await v.open(fileEntry('Sandbox'))
  await openProject(page, v)
  await page.locator('#project details summary').click()
  await page.locator('#json').fill('友だちの世界')
  await page.locator('#mapTitle').fill('みなとの道')
  await page.locator('#mapAuthor').fill('みなと')
  await expect(page.locator('#json')).toHaveValue('友だちの世界')
  await Promise.all([page.waitForEvent('download'), v.hit(page.locator('#save'))])
  expect(sent).toEqual([])
})

test.describe('iPhone AirDrop share sheet & WebKit 390x664 round-trip', () => {
  test.use({ viewport: { width: 390, height: 664 }, hasTouch: true, isMobile: true })

  test('uses navigator.share when browser offers file sharing, respects AbortError, and falls back on other errors', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      window.sharedCalls = []
      window.shareBehavior = 'ok'
      Object.defineProperty(navigator, 'canShare', {
        configurable: true,
        value: (data) => Array.isArray(data?.files) && data.files.length === 1,
      })
      Object.defineProperty(navigator, 'share', {
        configurable: true,
        value: async (data) => {
          const text = await data.files[0].text()
          window.sharedCalls.push({ name: data.files[0].name, text })
          if (window.shareBehavior === 'abort') throw new DOMException('cancelled', 'AbortError')
          if (window.shareBehavior === 'fail') throw new Error('share failed')
        },
      })
    })
    const v = visitor(page, true)
    await v.open(fileEntry('Sandbox'))
    await page.evaluate(() => {
      setCell(cell(750, 750), addItem(1, 0))
      commit(new Map([[cell(750, 750), undefined]]), new Map())
    })
    await openProject(page, v)
    await page.locator('#mapTitle').fill('エアドロ地図')

    // 1. Successful share (no download event).
    let downloads = 0
    page.on('download', () => downloads++)
    await v.hit(page.locator('#save'))
    await expect.poll(() => page.evaluate(() => window.sharedCalls.length)).toBe(1)
    const call = await page.evaluate(() => window.sharedCalls[0])
    expect(call.name).toBe('エアドロ地図.json')
    expect(JSON.parse(call.text).format).toBe('goccha.map')
    expect(JSON.parse(call.text).title).toBe('エアドロ地図')
    expect(downloads).toBe(0)

    // 2. AbortError: does not fall back to download.
    await page.evaluate(() => (window.shareBehavior = 'abort'))
    await v.hit(page.locator('#save'))
    await expect.poll(() => page.evaluate(() => window.sharedCalls.length)).toBe(2)
    expect(downloads).toBe(0)

    // 3. Other error: falls back to file download.
    await page.evaluate(() => (window.shareBehavior = 'fail'))
    const [dl] = await Promise.all([page.waitForEvent('download'), v.hit(page.locator('#save'))])
    expect(JSON.parse(await readFile(await dl.path(), 'utf8')).title).toBe('エアドロ地図')
  })
})
