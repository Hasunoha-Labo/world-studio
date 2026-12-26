// Saving in the game's form (issue #19, page unit 2 of 5 — no backward compatibility).
// Covers: real main-page leftover handling in 「開けないもの」, mutual refusal of old/new files
// and unknown fields/pieces, rich v4 round-trip (storeys/stairs/look/tabletops/2-cell/oversize),
// storage resilience (two tabs, full, closed, damaged work), point 12 side-contact merge property,
// points 13-16 editing fixes, point 17 regression guards (M02/M03/M08/M10/M12),
// and point 18 4x-CPU stroke + redraw speed & multi-building saveWorld timing.
const { test, expect } = require('@playwright/test')
const path = require('node:path')
const { seed, visitor } = require('./studio-kit.cjs')

test.use({ channel: 'chrome' })

const ORIGIN = 'https://saving.test/'
const WORLD_DIR = __dirname

async function mountPages(context) {
  await context.route(ORIGIN + '**', (route) => {
    const name = new URL(route.request().url()).pathname.slice(1)
    const allowed = ['3D', 'Sandbox', 'Build', 'Room-3D', 'Room-Sandbox', 'Room-Build']
    if (!allowed.includes(name)) return route.fulfill({ status: 404, body: '' })
    return route.fulfill({
      contentType: 'text/html; charset=utf-8',
      path: path.join(WORLD_DIR, `Goccha-${name}.html`),
    })
  })
}

const loaded = (page) => expect(page.locator('#load')).toBeHidden()

async function openMounted(page, name, { touch = true, spyOldKeys = false } = {}) {
  if (spyOldKeys) {
    await page.addInitScript(() => {
      window.oldKeyWrites = []
      for (const method of ['setItem', 'removeItem']) {
        const orig = Storage.prototype[method]
        Storage.prototype[method] = function (k, v) {
          if (/^goccha\.(world|works|plays)\.1(\.|$)/.test(String(k))) {
            window.oldKeyWrites.push({ method, key: String(k) })
          }
          return orig.call(this, k, v)
        }
      }
    })
  }
  const v = visitor(page, touch)
  await v.open(ORIGIN + name)
  return v
}

function summarizeMs(values) {
  const sorted = values.toSorted((a, b) => a - b)
  const median = sorted[Math.floor(sorted.length / 2)]
  return {
    median: Number(median.toFixed(2)),
    min: Number(sorted[0].toFixed(2)),
    max: Number(sorted.at(-1).toFixed(2)),
  }
}

test.describe('saving in the game form (v4 world / v2 work, no backward compatibility)', () => {
  test.use({ viewport: { width: 390, height: 664 }, hasTouch: true, isMobile: true })

  test('condition 8 & main leftovers: old keys appear only in 開けないもの without copy/deletion; old and new files refuse each other and unknown fields/pieces', async ({
    browser,
  }) => {
    test.setTimeout(120_000)
    const ctx = await browser.newContext({ viewport: { width: 390, height: 664 }, hasTouch: true, isMobile: true })
    await mountPages(ctx)

    // 1. Produce real v1/v3 data on main's page (switch OFF) through its real UI.
    const oldPage = await ctx.newPage()
    const vOld = await openMounted(oldPage, 'Build')
    await oldPage.evaluate(() => localStorage.clear())
    await oldPage.reload()
    await loaded(oldPage)

    const oldData = await oldPage.evaluate(() => {
      const level = baseHeights[corner(712, 712)]
      for (let z = 710; z <= 724; z++) {
        for (let x = 710; x <= 724; x++) {
          writeHeight(corner(x, z), level)
          setCell(cell(x, z), 0)
        }
      }
      const house = ['##w##', '#b.f#', '#c.t#', '#.r.#', '##d##']
      house.forEach((row, rz) => {
        ;[...row].forEach((ch, cx) => setCell(cell(712 + cx, 712 + rz), addItem(0, legend[ch])))
      })
      setCell(cell(720, 720), 1)
      commit(new Map([[cell(720, 720), undefined]]), new Map())
      saveWorld()
      return { worldKey: WORLD_KEY, v3Text: design() }
    })

    await vOld.press('作品')
    await vOld.choose('＋ いまの建物を作品にする')
    await oldPage.getByLabel('題名').fill('まえのやど')
    await oldPage.getByLabel('なまえ').fill('たろう')
    await oldPage.getByLabel('何の建物？').selectOption('inn')
    await vOld.choose('この端末に残す')
    await expect(vOld.works).toContainText('この端末に残しました')

    await vOld.choose('あそぶ')
    await oldPage.evaluate(() => {
      playing.path.push([2, 4, 400])
      playing.misses.push([0, 4, 600, 0])
      finishPlay()
    })
    await vOld.choose('おわる')
    await oldPage.locator('#works').evaluate((el) => el.close())

    const oldSnapshot = await oldPage.evaluate(() => {
      const out = {}
      for (const k of Object.keys(localStorage)) out[k] = localStorage.getItem(k)
      // Also write a real goccha.plays.1 record to verify all three domains surface in 開けないもの.
      localStorage.setItem('goccha.plays.1', JSON.stringify([['ab12cd34', []]]))
      out['goccha.plays.1'] = localStorage.getItem('goccha.plays.1')
      const v1WorkText = JSON.stringify(JSON.parse(out['goccha.works.1'])[0].work)
      return { store: out, v1WorkText }
    })
    await oldPage.close()

    // 2. Open new page (switch ON) with main's real storage.
    const newPage = await ctx.newPage()
    const vNew = await openMounted(newPage, 'Room-Build', { spyOldKeys: true })

    // Old keys stay completely untouched; only main's 開けないもの notice is shown (no migration notice).
    const newCheck = await newPage.evaluate((expectedOld) => {
      const intact = Object.entries(expectedOld).every(([k, v]) => localStorage.getItem(k) === v)
      const left = leftNames()
      const leftPayload = JSON.parse(leftText())
      return {
        oldKeyWrites: window.oldKeyWrites,
        intact,
        notice: message || $('notice').textContent,
        worldBuildingsCount: worldBuildings.length,
        hasNewWorld: localStorage.getItem(WORLD_KEY) !== null,
        hasNewWorks: localStorage.getItem(WORKS_KEY) !== null,
        hasMigratedKey: localStorage.getItem('goccha.migrated.2') !== null,
        left,
        leftMap: Object.fromEntries(leftPayload.names),
      }
    }, oldSnapshot.store)

    expect(newCheck.oldKeyWrites).toEqual([])
    expect(newCheck.intact).toBe(true)
    // Room-Build opens with only the default sample inn (never the old page's house).
    expect(newCheck.worldBuildingsCount).toBe(1)
    expect(newCheck.hasNewWorld).toBe(false)
    expect(newCheck.hasNewWorks).toBe(false)
    expect(newCheck.hasMigratedKey).toBe(false)
    expect(newCheck.notice).toContain('前につくったものを、いまは開けません。消えてはいません。')
    expect(newCheck.notice).not.toContain('前の形から開')
    expect(newCheck.left).toContain(oldData.worldKey)
    expect(newCheck.left).toContain('goccha.works.1')
    expect(newCheck.left).toContain('goccha.plays.1')
    for (const k of [oldData.worldKey, 'goccha.works.1', 'goccha.plays.1']) {
      expect(newCheck.leftMap[k]).toBe(oldSnapshot.store[k])
    }

    // 開けないもの UI appears in 保存・読みこみ dialog with save & let-go actions (and nothing else about old data).
    await vNew.press('メニュー')
    await newPage.locator('#files').click()
    await expect(newPage.locator('#project')).toContainText('開けないもの')
    await expect(newPage.locator('#project')).toContainText('それをファイルに保存')
    await expect(newPage.locator('#project')).toContainText('それを消す')
    await newPage.locator('#project').evaluate((el) => el.close())

    // 3. Build a real v4 house + v2 work on the new page, then verify mutual refusal + unknown-field/piece refusal.
    const newData = await newPage.evaluate(() => {
      const level = baseHeights[corner(712, 712)]
      for (let z = 710; z <= 724; z++) {
        for (let x = 710; x <= 724; x++) {
          writeHeight(corner(x, z), level)
          setCell(cell(x, z), 0)
        }
      }
      const b = {
        at: [712, 712],
        use: 'house',
        storeys: [
          {
            rows: ['#####', '#...#', '#...#', '##d##'],
            things: [{ piece: 'bed', at: [1, 1], facing: 'south' }],
          },
        ],
      }
      savingReplaceBuildings([b])
      commit(new Map(), new Map(), null, [])
      saveWorld()
      const work = {
        format: 'goccha.building',
        version: 2,
        title: 'あたらしい家',
        author: 'はなこ',
        note: '',
        goals: ['bed'],
        parent: null,
        building: { ...b, at: [0, 0] },
      }
      keepWork(work)
      return { v4Text: design(), v2WorkText: JSON.stringify(work) }
    })

    // New page refuses v1/v2/v3 world files, unknown top-level field, unknown building field, unknown piece, unknown row mark —
    // AND refuses v1 work files & unknown-field/piece v2 work files, leaving open world & kept works untouched.
    const newRefusals = await newPage.evaluate(
      ({ v3Text, v1WorkText, v4Text, v2WorkText }) => {
        const beforeWorld = design()
        const beforeWorks = JSON.stringify(kept.map((k) => k.work))
        const v1World = JSON.stringify({ version: 1, seed: data.seed, revision: data.revision, cells: [] })
        const v2World = JSON.stringify({ version: 2, seed: data.seed, revision: data.revision, heights: [], cells: [] })
        const badTop = JSON.stringify({ ...JSON.parse(v4Text), unknownTop: 1 })
        const badBldKey = JSON.parse(v4Text)
        badBldKey.buildings[0].unknownField = true
        const badPiece = JSON.parse(v4Text)
        badPiece.buildings[0].storeys[0].things.push({ piece: 'future_mystery', at: [3, 1], facing: 'south' })
        const badMark = JSON.parse(v4Text)
        badMark.buildings[0].storeys[0].rows[1] = '#?#.#'
        const badWorkTop = { ...JSON.parse(v2WorkText), extraKey: 1 }
        const badWorkPiece = JSON.parse(v2WorkText)
        badWorkPiece.building.storeys[0].things.push({ piece: 'unknown_lamp', at: [3, 1], facing: 'south' })
        const badWorkGoal = { ...JSON.parse(v2WorkText), goals: ['unknown_goal'] }

        const worldErrors = [
          v1World,
          v2World,
          v3Text,
          badTop,
          JSON.stringify(badBldKey),
          JSON.stringify(badPiece),
          JSON.stringify(badMark),
        ].map((txt) => readDesign(txt).error)
        const workErrors = [JSON.parse(v1WorkText), badWorkTop, badWorkPiece, badWorkGoal].map(
          (w) => savingReadWork(w).error,
        )
        return {
          worldErrors,
          workErrors,
          worldUntouched: design() === beforeWorld,
          worksUntouched: JSON.stringify(kept.map((k) => k.work)) === beforeWorks,
        }
      },
      { ...oldData, ...oldSnapshot, ...newData },
    )

    for (const err of newRefusals.worldErrors) {
      expect(typeof err).toBe('string')
      expect(err).toContain('いまの世界はそのままです')
    }
    for (const err of newRefusals.workErrors) expect(typeof err).toBe('string')
    expect(newRefusals.worldUntouched).toBe(true)
    expect(newRefusals.worksUntouched).toBe(true)
    await newPage.close()

    // 4. Old page refuses new v4 world file and v2 work file, leaving its own world untouched.
    const oldPage2 = await ctx.newPage()
    await openMounted(oldPage2, 'Build')
    const oldRefusal = await oldPage2.evaluate(({ v4Text, v2WorkText }) => {
      const before = design()
      const wErr = readDesign(v4Text).error
      const kErr = parseWork(JSON.parse(v2WorkText)).error
      return { wErr, kErr, untouched: design() === before }
    }, newData)
    expect(oldRefusal.wErr).toContain('いまの世界はそのままです')
    expect(oldRefusal.kErr).toBe('format')
    expect(oldRefusal.untouched).toBe(true)

    await ctx.close()
  })

  test('conditions 6, 10, 11, 12: generated rich v4 worlds (storeys, stairs, look, tabletops, 2-cell, oversize, garden ring) round-trip verbatim; plays lie where walked; oversize send/export refused', async ({
    browser,
  }) => {
    test.setTimeout(120_000)
    const ctx = await browser.newContext({ viewport: { width: 390, height: 664 }, hasTouch: true, isMobile: true })
    await mountPages(ctx)
    const page = await ctx.newPage()
    const v = await openMounted(page, 'Room-Build')

    // Generate 16 rich v4 worlds covering storeys (1-3), stairs, look + look.own, tabletop `on`, 2-cell pieces,
    // unfloored garden wall ring (condition 12), painted ground, heights, and oversize (>16) building (condition 11).
    const roundTrip = await page.evaluate((s) => {
      let state = s >>> 0
      const nextInt = (n) => {
        state = (Math.imul(state, 1664525) + 1013904223) >>> 0
        return state % n
      }
      const uses = ['inn', 'house', 'shop', 'tavern', 'smithy', 'storehouse', 'chapel', 'guildhall']
      const looks = [
        { form: 'gable', cover: 'tile', ridge_way: 'wide', walls: ['smooth'], roof_colour: 'slate' },
        {
          form: 'hip',
          cover: 'shingle',
          walls: ['boards', 'smooth'],
          own: [{ storey: 0, at: [2, 0], side: 'north', sill: 'sill' }],
        },
        { form: 'half_hip', cover: 'thatch', walls: ['ashlar'] },
      ]

      const level = baseHeights[corner(712, 712)]
      for (let z = 700; z <= 740; z++) {
        for (let x = 700; x <= 740; x++) {
          writeHeight(corner(x, z), level)
          setCell(cell(x, z), 0)
        }
      }

      const results = []
      for (let idx = 0; idx < 16; idx++) {
        const use = uses[idx % uses.length]
        const look = looks[idx % looks.length]
        const twoStorey = idx % 2 === 0
        const b1 = {
          at: [704, 704],
          use,
          storeys: [
            {
              rows: ['##w###', '#....#', '#....#', '#....#', '##d###'],
              things: [
                {
                  piece: 'tavern_table',
                  at: [1, 1],
                  facing: 'south',
                  on: [{ piece: 'clutter_candle', top: 0, facing: 'east' }],
                },
                { piece: 'double_bed', at: [3, 1], facing: 'south' },
                { piece: 'round_rug', at: [2, 2], facing: 'south' },
              ],
            },
            ...(twoStorey
              ? [
                  {
                    rows: ['######', '#....#', '#....#', '#....#', '######'],
                    things: [{ piece: 'bed', at: [1, 2], facing: 'west' }],
                  },
                ]
              : []),
          ],
          ...(twoStorey ? { stairs: [{ piece: 'stairs_wood', storey: 0, at: [4, 3], facing: 'west' }] } : {}),
          look,
        }
        // Unfloored garden wall ring (condition 12: opening must NEVER lay floor inside).
        const garden = {
          at: [714, 704],
          use: 'house',
          storeys: [{ rows: ['####', '#__#', '#__#', '####'], things: [] }],
        }
        // Oversize 18x3 building (condition 11: opens, stays on device, refused on send/export).
        const over = {
          at: [704, 714],
          use: 'storehouse',
          storeys: [
            {
              rows: ['#'.repeat(18), '#' + '.'.repeat(16) + '#', '########d#########'],
              things: [{ piece: 'bed', at: [2, 1], facing: 'south' }],
            },
          ],
        }
        const cells = [[722 + nextInt(4), 722 + nextInt(4), 1, 0]]
        const heightsArr = [[725, 725, Math.min(HEIGHT_LIMIT, level + 1 + nextInt(3))]]
        const payload = JSON.stringify({
          version: 4,
          heights: heightsArr,
          seed: data.seed,
          revision: data.revision,
          cells,
          buildings: [b1, garden, over],
          camera: [712, 712, 18, -0.78, 0.68],
        })

        const read1 = readDesign(payload)
        if (read1.error) return { failedAt: idx, error: read1.error }
        replaceDraft(read1.next, read1.levels, read1.view, read1.buildings)
        saveWorld()
        const saved = localStorage.getItem(WORLD_KEY)
        // Simulate close + fresh reload through readWorld.
        readWorld(saved)
        const reopened = JSON.parse(design())
        results.push({
          idx,
          sameBuildings: JSON.stringify(reopened.buildings) === JSON.stringify([b1, garden, over]),
          sameCells: JSON.stringify(reopened.cells) === JSON.stringify(cells),
          sameHeights: JSON.stringify(reopened.heights) === JSON.stringify(heightsArr),
          gardenStillUnfloored: reopened.buildings[1].storeys[0].rows[1] === '#__#',
          overSendRefusal: savingPublishRefusal(over, { goals: ['bed'] }),
          okSendRefusal: savingPublishRefusal(b1, { goals: ['tavern_table'] }),
        })
      }
      return { results }
    }, seed)

    expect(roundTrip.failedAt).toBeUndefined()
    for (const r of roundTrip.results) {
      expect(r.sameBuildings, `case ${r.idx} buildings round-trip`).toBe(true)
      expect(r.sameCells, `case ${r.idx} cells round-trip`).toBe(true)
      expect(r.sameHeights, `case ${r.idx} heights round-trip`).toBe(true)
      expect(r.gardenStillUnfloored, `case ${r.idx} no floor laid on open`).toBe(true)
      expect(r.overSendRefusal).toContain('16 マスより大きい建物は')
      expect(r.okSendRefusal).toBeNull()
    }

    // Condition 10: plays lie where people walked on a v2 work.
    await page.evaluate(() => {
      const work = {
        format: 'goccha.building',
        version: 2,
        title: 'あるく家',
        author: 'はなこ',
        note: '',
        goals: ['bed'],
        parent: null,
        building: {
          at: [0, 0],
          use: 'house',
          storeys: [
            { rows: ['#####', '#...#', '#...#', '##d##'], things: [{ piece: 'bed', at: [1, 1], facing: 'south' }] },
          ],
        },
      }
      keepWork(work)
    })
    await v.press('作品')
    await page
      .locator('#works')
      .getByRole('button', { name: /あるく家/ })
      .click()
    await v.choose('あそぶ')
    const playRes = await page.evaluate(() => {
      const startAt = [...inFrame(walker.at)]
      const doorWorld = cell(playing.ground.x + 2, playing.ground.z + 3)
      const insideWorld = cell(playing.ground.x + 2, playing.ground.z + 2)
      const besideBed = cell(playing.ground.x + 2, playing.ground.z + 1)
      arrive(doorWorld, 300)
      arrive(insideWorld, 700)
      arrive(besideBed, 1100)
      const savedPlay = kept[0].plays[0]
      const canvas = walksOf(kept[0].work, kept[0].plays)
      return {
        startAt,
        cleared: savedPlay.cleared,
        path: savedPlay.path.map(([c, r]) => [c, r]),
        canvasW: canvas.width,
        canvasH: canvas.height,
      }
    })
    expect(playRes.cleared).toBe(true)
    expect(playRes.path).toContainEqual([2, 3])
    expect(playRes.path).toContainEqual([2, 2])
    expect(playRes.path).toContainEqual([2, 1])
    expect(playRes.canvasW).toBeGreaterThan(0)
    expect(playRes.canvasH).toBeGreaterThan(0)

    await ctx.close()
  })

  test('condition 3: two tabs, storage full (with actionable advice), storage closed, and one damaged work among good ones', async ({
    browser,
  }) => {
    test.setTimeout(120_000)
    const ctx = await browser.newContext({ viewport: { width: 390, height: 664 }, hasTouch: true, isMobile: true })
    await mountPages(ctx)

    // 1. Two tabs: tab A saves a v4 building, tab B follows it cleanly on focus/visibility without losing it.
    const tabA = await ctx.newPage()
    const tabB = await ctx.newPage()
    await openMounted(tabA, 'Room-Build')
    await openMounted(tabB, 'Room-Build')

    await tabA.evaluate(() => {
      const lvl = baseHeights[corner(714, 714)]
      for (let z = 712; z <= 718; z++) {
        for (let x = 712; x <= 718; x++) {
          writeHeight(corner(x, z), lvl)
          setCell(cell(x, z), 0)
        }
      }
      savingReplaceBuildings([{ at: [713, 713], use: 'shop', storeys: [{ rows: ['###', '#.#', '#d#'], things: [] }] }])
      commit(new Map(), new Map(), null, [])
      saveWorld()
    })
    const followed = await tabB.evaluate(() => {
      followWorld()
      return worldBuildings.map((b) => ({ at: b.at, use: b.use }))
    })
    expect(followed).toEqual([{ at: [713, 713], use: 'shop' }])
    await tabB.close()

    // 2. Storage full: QuotaExceededError keeps world in memory and notice advises an action the visitor can take.
    const fullCheck = await tabA.evaluate(() => {
      const origSet = Storage.prototype.setItem
      Storage.prototype.setItem = function () {
        throw new DOMException('full', 'QuotaExceededError')
      }
      try {
        savingApplyRowMarks(new Map([[cell(717, 713), '#']]))
        commit(new Map(), new Map(), null, [])
        saveWorld()
        return {
          notice: message,
          worldFull,
          buildingsInMemory: worldBuildings.length,
          worldFullMsg: WORLD_FULL_MSG,
          buildingFullMsg: BUILDING_FULL_MSG,
        }
      } finally {
        Storage.prototype.setItem = origSet
      }
    })
    expect(fullCheck.worldFull).toBe(true)
    expect(fullCheck.buildingsInMemory).toBe(2)
    expect(fullCheck.notice).toContain('ファイルに保存してね')
    expect(fullCheck.worldFullMsg).toContain('少し消して')
    expect(fullCheck.buildingFullMsg).toContain('少し消して')

    // 3. One damaged work among good v2 works: good work stays readable, damaged work stays in strange/開けないもの.
    //    Also damaged WORLD_KEY text stays untouched in storage and appears in leftNames().
    const damagedRes = await tabA.evaluate(() => {
      const goodWork = {
        format: 'goccha.building',
        version: 2,
        title: 'よい家',
        author: 'ペン',
        note: '',
        goals: ['bed'],
        parent: null,
        building: {
          at: [0, 0],
          use: 'house',
          storeys: [{ rows: ['###', '#.#', '#d#'], things: [{ piece: 'bed', at: [1, 1], facing: 'south' }] }],
        },
      }
      const badEntry = { work: { format: 'goccha.building', version: 2, broken: true }, id: 'deadbeef' }
      localStorage.setItem(WORKS_KEY, JSON.stringify([{ work: goodWork, plays: [] }, badEntry]))
      readKept()
      const goodTitles = kept.map((k) => k.work.title)
      const strangeCount = strange.length
      // Saving kept works preserves strange entry verbatim.
      writeKept()
      const storedAfter = JSON.parse(localStorage.getItem(WORKS_KEY))

      // Damaged WORLD_KEY stays untouched in storage and is listed in leftNames().
      const brokenWorld = '{not-valid-json'
      localStorage.setItem(WORLD_KEY, brokenWorld)
      const worldInRes = worldIn(localStorage.getItem(WORLD_KEY))
      const left = leftNames()
      return {
        goodTitles,
        strangeCount,
        preservedBad: storedAfter.some((e) => e.id === 'deadbeef'),
        worldInNull: worldInRes === null,
        brokenStays: localStorage.getItem(WORLD_KEY) === brokenWorld,
        worldInLeft: left.includes(WORLD_KEY),
      }
    })
    expect(damagedRes.goodTitles).toEqual(['よい家'])
    expect(damagedRes.strangeCount).toBe(1)
    expect(damagedRes.preservedBad).toBe(true)
    expect(damagedRes.worldInNull).toBe(true)
    expect(damagedRes.brokenStays).toBe(true)
    expect(damagedRes.worldInLeft).toBe(true)
    await tabA.close()

    // 4. Storage closed (localStorage throws SecurityError): page opens, builds, saves work in memory without crashing.
    const closedCtx = await browser.newContext({
      viewport: { width: 390, height: 664 },
      hasTouch: true,
      isMobile: true,
    })
    await mountPages(closedCtx)
    const closedPage = await closedCtx.newPage()
    await closedPage.addInitScript(() => {
      Object.defineProperty(window, 'localStorage', {
        get() {
          throw new DOMException('closed', 'SecurityError')
        },
      })
    })
    await openMounted(closedPage, 'Room-Build')
    const closedOk = await closedPage.evaluate(() => {
      const lvl = baseHeights[corner(714, 714)]
      for (let z = 712; z <= 718; z++) {
        for (let x = 712; x <= 718; x++) {
          writeHeight(corner(x, z), lvl)
          setCell(cell(x, z), 0)
        }
      }
      choosePart(WALL)
      const initialCount = worldBuildings.length
      beginStroke({ offsetX: 0, offsetY: 0, pointerId: 1, timeStamp: 1 }, cell(714, 714))
      endStroke({ pointerId: 1, type: 'pointerup', timeStamp: 20 })
      const countBeforeUndo = worldBuildings.length
      historyStep(true)
      const countAfterUndo = worldBuildings.length
      return {
        storeNull: store === null,
        added: countBeforeUndo - initialCount,
        restored: countAfterUndo === initialCount,
      }
    })
    expect(closedOk).toEqual({ storeNull: true, added: 1, restored: true })

    await closedCtx.close()
    await ctx.close()
  })

  test('Part A & point 12 property: every step (strokes, furniture, inn, inner-wall stamps + valid turns, arrows, eraser, joining, parting, undo, redo, rich looks, >16 cells) reads back identically and keeps touching buildings as one', async ({
    browser,
  }) => {
    test.setTimeout(180_000)
    const ctx = await browser.newContext({ viewport: { width: 390, height: 664 }, hasTouch: true, isMobile: true })
    await mountPages(ctx)
    const page = await ctx.newPage()
    await openMounted(page, 'Room-Build')

    const prop = await page.evaluate((baseSeed) => {
      let state = (baseSeed ^ 0x51a7f3) >>> 0
      const rand = (n) => {
        state = (Math.imul(state, 1664525) + 1013904223) >>> 0
        return state % n
      }

      // 1) Side-contact + 4-connectivity invariant: no two buildings overlap or touch by a side, each is 4-connected.
      // 2) Part A read-back invariant: after EVERY step, worldText() -> worldIn() -> readDesign(),
      //    savingReadSteps() (past & future), and storedWorks() ALL succeed and give the exact same state.
      const checkEveryStep = (seq, step) => {
        const owners = new Map()
        for (let bi = 0; bi < worldBuildings.length; bi++) {
          const b = worldBuildings[bi]
          const [bx, bz] = b.at
          const rows = b.storeys[0].rows
          const cells = []
          for (let z = 0; z < rows.length; z++) {
            const chars = [...rows[z]]
            for (let x = 0; x < chars.length; x++) {
              if (chars[x] === '_') continue
              const key = `${bx + x},${bz + z}`
              if (owners.has(key)) return `seq ${seq} step ${step}: overlap at ${key}`
              owners.set(key, bi)
              cells.push([bx + x, bz + z])
            }
          }
          if (cells.length > 0) {
            const seen = new Set([`${cells[0][0]},${cells[0][1]}`])
            const q = [cells[0]]
            const ownSet = new Set(cells.map(([x, z]) => `${x},${z}`))
            for (let k = 0; k < q.length; k++) {
              const [cx, cz] = q[k]
              for (const [dx, dz] of ROOM_SIDES) {
                const nk = `${cx + dx},${cz + dz}`
                if (ownSet.has(nk) && !seen.has(nk)) {
                  seen.add(nk)
                  q.push([cx + dx, cz + dz])
                }
              }
            }
            if (seen.size !== cells.length) return `seq ${seq} step ${step}: building ${bi} disconnected`
          }
        }
        for (const [key, bi] of owners) {
          const [x, z] = key.split(',').map(Number)
          for (const [dx, dz] of ROOM_SIDES) {
            const nb = owners.get(`${x + dx},${z + dz}`)
            if (nb !== undefined && nb !== bi) {
              return `seq ${seq} step ${step}: buildings ${bi} and ${nb} touch by a side at (${x},${z})-(${x + dx},${z + dz})`
            }
          }
        }

        const wt = worldText()
        const parsedWorld = worldIn(wt)
        if (!parsedWorld) return `seq ${seq} step ${step}: worldIn refused page's own worldText()`
        const rd = readDesign(parsedWorld.saved.design)
        if (rd.error) return `seq ${seq} step ${step}: readDesign refused: ${rd.error}`
        if (JSON.stringify(rd.buildings) !== JSON.stringify(worldBuildings)) {
          return `seq ${seq} step ${step}: buildings read-back mismatch`
        }
        const liveCells = [...draft].toSorted((a, b) => a[0] - b[0])
        const readCells = [...rd.next].toSorted((a, b) => a[0] - b[0])
        if (JSON.stringify(readCells) !== JSON.stringify(liveCells)) {
          return `seq ${seq} step ${step}: cells read-back mismatch`
        }
        const liveLevels = [...raised].toSorted((a, b) => a[0] - b[0])
        const readLevels = [...rd.levels].toSorted((a, b) => a[0] - b[0])
        if (JSON.stringify(readLevels) !== JSON.stringify(liveLevels)) {
          return `seq ${seq} step ${step}: heights read-back mismatch`
        }
        const pastBack = savingReadSteps(parsedWorld.saved.past, 2, 1)
        if (pastBack.length !== parsedWorld.saved.past.length) {
          return `seq ${seq} step ${step}: past read-back lost steps (${pastBack.length}/${parsedWorld.saved.past.length})`
        }
        const futureBack = savingReadSteps(parsedWorld.saved.future, 1, 2)
        if (futureBack.length !== parsedWorld.saved.future.length) {
          return `seq ${seq} step ${step}: future read-back lost steps (${futureBack.length}/${parsedWorld.saved.future.length})`
        }
        const sw = storedWorks()
        if (!sw || sw.strange.length > 0) {
          return `seq ${seq} step ${step}: storedWorks refused or marked strange (${sw?.strange?.length})`
        }
        if (JSON.stringify(sw.works.map((k) => k.work)) !== JSON.stringify(kept.map((k) => k.work))) {
          return `seq ${seq} step ${step}: works read-back mismatch`
        }
        return null
      }

      // Prepare flat 36x36 arena around (680, 680) away from protected town cells/corners so oversize (>16) buildings and joins fit cleanly.
      const ox = 680
      const oz = 680
      for (const i of draft.keys()) setCell(i)
      savingReplaceBuildings([])
      const lvl = baseHeights[corner(ox, oz)]
      for (let z = oz - 2; z <= oz + 36; z++) {
        for (let x = ox - 2; x <= ox + 36; x++) {
          const j = corner(x, z)
          if (!protectedCorner(j)) writeHeight(j, lvl)
          const ci = cell(x, z)
          if (!locked(ci) && allowed(ci, 0)) setCell(ci, 0)
        }
      }
      past.length = future.length = 0
      localStorage.clear()
      readKept()

      // Stamps with inner walls + wall-mounted hearth (including review's exact asymmetric examples).
      const workStamps = [
        {
          id: null,
          work: {
            format: 'goccha.building',
            version: 2,
            title: '仕切り暖炉の宿',
            author: 'みなと',
            note: '',
            goals: ['hearth'],
            parent: null,
            building: {
              at: [0, 0],
              use: 'house',
              storeys: [
                {
                  rows: ['#####', '#..##', '#.#.#', '#...#', '##d##'],
                  things: [{ piece: 'hearth', at: [2, 1], facing: 'west' }],
                },
              ],
            },
          },
        },
        {
          id: null,
          work: {
            format: 'goccha.building',
            version: 2,
            title: '中壁暖炉',
            author: 'みなと',
            note: '',
            goals: ['hearth'],
            parent: null,
            building: {
              at: [0, 0],
              use: 'house',
              storeys: [
                {
                  rows: ['.....', '.###.', '.....'],
                  things: [{ piece: 'hearth', at: [1, 0], facing: 'north' }],
                },
              ],
            },
          },
        },
        {
          id: 'st123456',
          work: {
            format: 'goccha.building',
            version: 2,
            title: '小さい家',
            author: 'ペン',
            note: '',
            goals: ['bed'],
            parent: null,
            building: {
              at: [0, 0],
              use: 'shop',
              storeys: [{ rows: ['###', '#.#', '#d#'], things: [{ piece: 'bed', at: [1, 1], facing: 'south' }] }],
              look: { own: [{ chimney: 0, stack: 'round' }] },
            },
          },
        },
      ]

      // Verify validTurns + #stampTurn hiding + exact turnBuilding from base + never removing furniture.
      const turnAudit = workStamps.map((ws) => {
        startPlacing(ws)
        const vTurns = [...stamp.validTurns]
        const btnHidden = $('stampTurn').hidden
        const orig = ws.work.building
        const origThings = orig.storeys[0].things.length
        const seenThingsCounts = []
        const seenTurnMatches = []
        const presses = vTurns.length === 1 ? 2 : vTurns.length
        for (let press = 1; press <= presses; press++) {
          turnStamp()
          const expected = turnBuilding(orig, vTurns[press % vTurns.length])
          seenTurnMatches.push(JSON.stringify(stamp.building) === JSON.stringify(expected))
          seenThingsCounts.push(stamp.building.storeys[0].things.length)
        }
        stopPlacing()
        return { title: ws.work.title, vTurns, btnHidden, origThings, seenThingsCounts, seenTurnMatches }
      })

      // Direct single-building invalid rejection test on savingCommitBuildings.
      const beforeInvalidGate = JSON.stringify(worldBuildings)
      const invalidSingle = {
        at: [ox + 2, oz + 2],
        use: 'house',
        storeys: [
          {
            rows: ['...', '.#.', '.#.', '.#.', '...'],
            things: [{ piece: 'hearth', at: [2, 1], facing: 'east' }],
          },
        ],
      }
      const singleGateRes = savingCommitBuildings([invalidSingle])
      const singleGateUntouched = JSON.stringify(worldBuildings) === beforeInvalidGate

      let totalSteps = 0
      let innMerges = 0
      let stampMerges = 0
      let nudgeMerges = 0
      let chimneyJoins = 0
      let oversizeEdits = 0

      const seedRichWorld = (variant) => {
        savingReplaceBuildings([])
        past.length = future.length = 0
        placed = null
        erasing = false
        if (variant === 0) {
          savingReplaceBuildings([
            {
              at: [ox + 2, oz + 2],
              use: 'inn',
              storeys: [
                {
                  rows: ['##w###', '#....#', 'w....w', '#....#', '#d####'],
                  things: [
                    {
                      piece: 'tavern_table',
                      at: [1, 2],
                      facing: 'east',
                      on: [{ piece: 'clutter_candle', top: 0, facing: 'north' }],
                    },
                  ],
                },
                {
                  rows: ['####__', '#..#__', '#..#__', '####__', '______'],
                  things: [{ piece: 'bed', at: [1, 1], facing: 'west' }],
                },
              ],
              stairs: [{ piece: 'stairs_wood', storey: 0, at: [2, 3], facing: 'south' }],
              look: {
                own: [
                  { chimney: 0, stack: 'round' },
                  { storey: 0, at: [2, 0], side: 'north', windows: 'square' },
                ],
              },
            },
            {
              at: [ox + 9, oz + 2],
              use: 'house',
              storeys: [{ rows: ['#w#', '#.#', '#d#'], things: [] }],
              look: {
                own: [
                  { chimney: 0, stack: 'square' },
                  { storey: 0, at: [1, 0], side: 'north', windows: 'arched' },
                ],
              },
            },
          ])
        } else if (variant === 1) {
          savingReplaceBuildings([
            {
              at: [ox + 4, oz + 4],
              use: 'tavern',
              storeys: [
                {
                  rows: ['#'.repeat(13) + 'w#', '#' + '.'.repeat(13) + '#', '#######d#######'],
                  things: [{ piece: 'bed', at: [2, 1], facing: 'south' }],
                },
              ],
              look: {
                own: [
                  { storey: 0, at: [13, 0], side: 'north', windows: 'square' },
                  { chimney: 0, stack: 'square' },
                ],
              },
            },
          ])
        } else if (variant === 2) {
          savingReplaceBuildings([
            {
              at: [ox + 2, oz + 6],
              use: 'guildhall',
              storeys: [
                {
                  rows: ['#'.repeat(16) + 'w#', '#' + '.'.repeat(16) + '#', '########d#########'],
                  things: [{ piece: 'bed', at: [1, 1], facing: 'south' }],
                },
              ],
              look: {
                own: [
                  { storey: 0, at: [16, 0], side: 'north', windows: 'square' },
                  { chimney: 0, stack: 'round' },
                ],
              },
            },
          ])
        }
      }

      for (let seq = 0; seq < 32; seq++) {
        if (seq === 0) {
          seedRichWorld(0)
          choosePart(WALL)
          beginStroke({ offsetX: 0, offsetY: 0, pointerId: 1, timeStamp: 10 }, cell(ox + 8, oz + 3))
          endStroke({ pointerId: 1, type: 'pointerup', timeStamp: 20 })
          totalSteps++
          const errJoin = checkEveryStep(seq, 0)
          if (errJoin) return { err: errJoin }
          if (worldBuildings.length !== 1)
            return { err: `chimney join expected 1 building, got ${worldBuildings.length}` }
          const chEntry = worldBuildings[0].look?.own?.find((e) => e.chimney === 0)
          if (chEntry?.stack !== 'round') return { err: `primary chimney should win, got ${JSON.stringify(chEntry)}` }
          chimneyJoins++
          historyStep(true)
          totalSteps++
          const errUndo = checkEveryStep(seq, 1)
          if (errUndo) return { err: errUndo }
          if (worldBuildings.length !== 2)
            return { err: `undo bridge expected 2 buildings, got ${worldBuildings.length}` }
          historyStep(false)
          totalSteps++
          const errRedo = checkEveryStep(seq, 2)
          if (errRedo) return { err: errRedo }
          if (worldBuildings.length !== 1)
            return { err: `redo bridge expected 1 building, got ${worldBuildings.length}` }
          savingReplaceBuildings([
            { at: [ox + 2, oz + 2], use: 'house', storeys: [{ rows: ['###', '#.#', '#d#'], things: [] }] },
            { at: [ox + 14, oz + 5], use: 'tavern', storeys: [{ rows: ['###', '#.#', '#d#'], things: [] }] },
          ])
          past.length = future.length = 0
          stopPlacing()
          placeInn(cell(ox + 5 + 4, oz + 2 + 3))
          totalSteps++
          const errInn = checkEveryStep(seq, 3)
          if (errInn) return { err: errInn }
          if (worldBuildings.length !== 1)
            return { err: `bridge inn expected 1 building, got ${worldBuildings.length}` }
          innMerges++
          continue
        }

        if (seq === 1) {
          seedRichWorld(1)
          choosePart(WALL)
          beginStroke({ offsetX: 0, offsetY: 0, pointerId: 1, timeStamp: 10 }, cell(ox + 3, oz + 4))
          extendStroke(cell(ox + 2, oz + 4))
          extendStroke(cell(ox + 1, oz + 4))
          endStroke({ pointerId: 1, type: 'pointerup', timeStamp: 20 })
          totalSteps++
          const errGrow = checkEveryStep(seq, 0)
          if (errGrow) return { err: errGrow }
          const [gw] = savingBuildingSize(worldBuildings[0])
          if (gw <= 16) return { err: `expected >16 width after west grow, got ${gw}` }
          oversizeEdits++
          continue
        }

        seedRichWorld(seq % 4)
        const errInit = checkEveryStep(seq, -1)
        if (errInit) return { err: errInit }

        for (let step = 0; step < 24; step++) {
          totalSteps++
          const op = rand(11)
          const tx = ox + 2 + rand(22)
          const tz = oz + 2 + rand(16)
          const c = cell(tx, tz)

          if (op < 3) {
            erasing = false
            stopPlacing()
            choosePart([FLOOR, WALL, WINDOW, DOOR][rand(4)])
            let sx = tx
            let sz = tz
            if (worldBuildings.length > 0 && rand(2) === 0) {
              const b = worldBuildings[rand(worldBuildings.length)]
              const [bw, bh] = savingBuildingSize(b)
              sx = b.at[0] + (rand(2) === 0 ? -1 : bw)
              sz = b.at[1] + rand(bh)
            }
            beginStroke(
              { offsetX: 0, offsetY: 0, pointerId: 1, timeStamp: totalSteps * 20, pointerType: 'touch' },
              cell(sx, sz),
            )
            const [dx, dz] = ROOM_SIDES[rand(4)]
            extendStroke(cell(sx + dx, sz + dz))
            endStroke({ pointerId: 1, type: 'pointerup', timeStamp: totalSteps * 20 + 10 })
            if (worldBuildings.some((b) => Math.max(...savingBuildingSize(b)) > 16)) oversizeEdits++
          } else if (op < 5) {
            erasing = false
            stopPlacing()
            const pieces = ['bed', 'reception_desk', 'tavern_table', 'campfire', 'round_rug', 'wood_chair']
            const cl = roomPlan().byCell.get(c)
            if (cl) {
              const [cx, cz] = pos(c)
              furnPlaceFloorOrWall(cl, pieces[rand(pieces.length)], cx - cl.minX, cz - cl.minZ, rand(4))
            }
          } else if (op === 5) {
            erasing = false
            stopPlacing()
            let spot = c
            if (worldBuildings.length > 0 && rand(2) === 0) {
              const b = worldBuildings[rand(worldBuildings.length)]
              const [bw] = savingBuildingSize(b)
              spot = cell(b.at[0] + bw + 4, b.at[1] + 2)
            }
            const beforeN = worldBuildings.length
            placeInn(spot)
            if (worldBuildings.length <= beforeN && beforeN > 0) innMerges++
          } else if (op === 6) {
            erasing = false
            const ws = workStamps[rand(workStamps.length)]
            startPlacing(ws)
            const turnsToPress = rand(4)
            for (let t = 0; t < turnsToPress; t++) turnStamp()
            let spot = c
            if (worldBuildings.length > 0 && rand(2) === 0) {
              const b = worldBuildings[rand(worldBuildings.length)]
              const [, bh] = savingBuildingSize(b)
              spot = cell(b.at[0] + 1, b.at[1] + bh + 2)
            }
            const beforeN = worldBuildings.length
            placeInn(spot)
            stopPlacing()
            if (worldBuildings.length <= beforeN && beforeN > 0) stampMerges++
          } else if (op === 7 && placed) {
            const [dx, dy] = ROOM_SIDES[rand(4)]
            const beforeN = worldBuildings.length
            nudge(dx, dy)
            if (worldBuildings.length < beforeN) nudgeMerges++
          } else if (op === 8) {
            stopPlacing()
            erasing = true
            let target = c
            if (worldBuildings.length) {
              const b = worldBuildings[rand(worldBuildings.length)]
              const [bw, bh] = savingBuildingSize(b)
              target = cell(b.at[0] + rand(bw), b.at[1] + rand(bh))
            }
            beginStroke({ offsetX: 0, offsetY: 0, pointerId: 1, timeStamp: totalSteps * 20 + 5000 }, target)
            endStroke({ pointerId: 1, type: 'pointerup', timeStamp: totalSteps * 20 + 5010 })
            erasing = false
          } else if (op === 9) {
            if (past.length && rand(3) < 2) historyStep(true)
            else if (future.length) historyStep(false)
          } else if (op === 10 && kept.length < 3) {
            keepWork(workStamps[rand(workStamps.length)].work)
          }

          const err = checkEveryStep(seq, step)
          if (err) return { err }
        }
      }

      // Byte limit check on merge: placing a work stamp beside a near-32KB building refuses cleanly with BUILDING_FULL_MSG.
      savingReplaceBuildings([])
      past.length = future.length = 0
      const huge = {
        at: [ox + 2, oz + 2],
        use: 'house',
        storeys: [
          {
            rows: Array.from({ length: 16 }, (_, z) =>
              z === 0 || z === 15 ? '########d#######' : '#' + '.'.repeat(14) + '#',
            ),
            things: [],
          },
        ],
      }
      outer: for (let z = 1; z <= 14; z++) {
        for (let x = 1; x <= 14; x++) {
          if (buildingRequestBytes(huge, BuildingCatalog).remaining < 600) break outer
          huge.storeys[0].things.push({ piece: 'round_rug', at: [x, z], facing: 'south' })
          if (buildingRequestBytes(huge, BuildingCatalog).remaining < 600) break outer
          huge.storeys[0].things.push({
            piece: 'tavern_table',
            at: [x, z],
            facing: 'south',
            on: [{ piece: 'clutter_candle', top: 0, facing: 'south' }],
          })
        }
      }
      savingReplaceBuildings([huge])
      const beforeHuge = JSON.stringify(worldBuildings)
      stopPlacing()
      placeInn(cell(ox + 18 + 4, oz + 2 + 3))
      const mergeRefusedMsg = message
      const hugeUntouched = JSON.stringify(worldBuildings) === beforeHuge

      return {
        err: null,
        seedUsed: baseSeed,
        totalSteps,
        innMerges,
        stampMerges,
        nudgeMerges,
        chimneyJoins,
        oversizeEdits,
        turnAudit,
        singleGateRes,
        singleGateUntouched,
        mergeRefusedMsg,
        hugeUntouched,
      }
    }, seed)

    test.info().annotations.push({
      type: 'property',
      description: JSON.stringify({
        seed: prop.seedUsed,
        sequences: 32,
        totalSteps: prop.totalSteps,
        innMerges: prop.innMerges,
        stampMerges: prop.stampMerges,
        chimneyJoins: prop.chimneyJoins,
        oversizeEdits: prop.oversizeEdits,
      }),
    })

    expect(prop.err).toBeNull()
    expect(prop.totalSteps).toBeGreaterThan(700)
    expect(prop.innMerges).toBeGreaterThan(0)
    expect(prop.chimneyJoins).toBeGreaterThan(0)
    expect(prop.oversizeEdits).toBeGreaterThan(0)
    expect(prop.singleGateRes.ok).toBe(false)
    expect(prop.singleGateUntouched).toBe(true)
    for (const ta of prop.turnAudit) {
      expect(ta.btnHidden, `${ta.title}: #stampTurn hidden iff <=1 valid turn`).toBe(ta.vTurns.length <= 1)
      expect(
        ta.seenTurnMatches.every(Boolean),
        `${ta.title}: each press matches turnBuilding(orig, turns[press % len])`,
      ).toBe(true)
      expect(ta.seenThingsCounts, `${ta.title}: turning never drops furniture`).toEqual(
        Array(ta.seenThingsCounts.length).fill(ta.origThings),
      )
    }
    expect(prop.turnAudit[0].vTurns).toEqual([0])
    expect(prop.turnAudit[0].btnHidden).toBe(true)
    expect(prop.turnAudit[1].vTurns).toEqual([0, 3])
    expect(prop.turnAudit[1].btnHidden).toBe(false)
    expect(prop.turnAudit[2].vTurns).toEqual([0, 1, 2, 3])
    expect(prop.turnAudit[2].btnHidden).toBe(false)
    expect(prop.mergeRefusedMsg).toBe('この建物がいっぱいで、これ以上ふやせません。べつの建物にするか、少し消してね')
    expect(prop.hugeUntouched).toBe(true)

    await ctx.close()
  })

  test('points 13, 14, 15, 16: sameWords, rug+furniture undo trace, 2-cell eraser drag leaving rug below, and north/west eraser outline rotation', async ({
    browser,
  }) => {
    test.setTimeout(120_000)
    const ctx = await browser.newContext({ viewport: { width: 390, height: 664 }, hasTouch: true, isMobile: true })
    await mountPages(ctx)
    const page = await ctx.newPage()
    await openMounted(page, 'Room-Build')

    const res = await page.evaluate(async () => {
      const lvl = baseHeights[corner(714, 714)]
      for (let z = 710; z <= 724; z++) {
        for (let x = 710; x <= 724; x++) {
          writeHeight(corner(x, z), lvl)
          setCell(cell(x, z), 0)
        }
      }
      savingReplaceBuildings([])
      past.length = future.length = 0

      // Point 13: second press with the same part names the part (never 「ここは、もうです」).
      const pressOnce = (p, c, ts) => {
        erasing = false
        choosePart(p)
        beginStroke({ offsetX: 0, offsetY: 0, pointerId: 1, timeStamp: ts }, c)
        endStroke({ pointerId: 1, type: 'pointerup', timeStamp: ts + 10 })
        return message
      }
      pressOnce(WALL, cell(712, 712), 10)
      const sameWall = pressOnce(WALL, cell(712, 712), 40)
      pressOnce(FLOOR, cell(713, 713), 70)
      const sameFloor = pressOnce(FLOOR, cell(713, 713), 100)
      const cl713 = () => roomPlan().byCell.get(cell(713, 713))
      const placePiece = (piece) => {
        const cl = cl713()
        return furnPlaceFloorOrWall(cl, piece, 713 - cl.minX, 713 - cl.minZ, 0)
      }
      placePiece('round_rug')
      const sameRug = placePiece('round_rug').error
      placePiece('bed')
      const sameBed = placePiece('bed').error
      const sameRugUnderBed = placePiece('round_rug').error

      // Point 14: undo after placing furniture (bed) on top of a rug says 「1つもどす：ベッドが消えました」.
      historyStep(true)
      const undoBedOnRug = message
      historyStep(false)
      const redoBedOnRug = message

      // Point 15: ONE eraser drag across a 2-cell double_bed over rugs takes ONLY the double_bed, leaving rugs below!
      savingReplaceBuildings([
        {
          at: [712, 712],
          use: 'house',
          storeys: [
            {
              rows: ['#####', '#...#', '#...#', '##d##'],
              things: [
                { piece: 'round_rug', at: [1, 1], facing: 'south' },
                { piece: 'round_rug', at: [2, 1], facing: 'south' },
                { piece: 'double_bed', at: [1, 1], facing: 'south' }, // occupies (713,713) & (714,713)
              ],
            },
          ],
        },
      ])
      past.length = future.length = 0
      // Drag direction A: cell 1 -> cell 2 -> cell 1
      erasing = true
      beginStroke({ offsetX: 0, offsetY: 0, pointerId: 2, timeStamp: 5000 }, cell(713, 713))
      extendStroke(cell(714, 713))
      extendStroke(cell(713, 713))
      endStroke({ pointerId: 2, type: 'pointerup', timeStamp: 5050 })
      const afterDragA = worldBuildings[0].storeys[0].things.map((t) => `${t.piece}@${t.at.join(',')}`)

      // Undo and test drag direction B: cell 2 -> cell 1 -> cell 2
      historyStep(true)
      beginStroke({ offsetX: 0, offsetY: 0, pointerId: 3, timeStamp: 9000 }, cell(714, 713))
      extendStroke(cell(713, 713))
      extendStroke(cell(714, 713))
      endStroke({ pointerId: 3, type: 'pointerup', timeStamp: 9050 })
      const afterDragB = worldBuildings[0].storeys[0].things.map((t) => `${t.piece}@${t.at.join(',')}`)

      // Second deliberate tap after cooldown erases the rug cleanly.
      beginStroke({ offsetX: 0, offsetY: 0, pointerId: 4, timeStamp: 13000 }, cell(714, 713))
      endStroke({ pointerId: 4, type: 'pointerup', timeStamp: 13050 })
      const afterSecondTap = worldBuildings[0].storeys[0].things.map((t) => `${t.piece}@${t.at.join(',')}`)
      erasing = false

      // Point 16 (item 6): compare roomProjectBoxCorners against where the piece is REALLY drawn in WebGL across all 4 facings!
      // Use a rectangular `reception_desk` (wide along local X, shallow along local Z) viewed straight down;
      // compare the actual rendered WebGL pixel bounding box WITH vs WITHOUT the piece against roomProjectBoxCorners!
      const facingChecks = []
      const lvlPx = baseHeights[corner(714, 714)]
      for (let z = 711; z <= 717; z++) {
        for (let x = 711; x <= 717; x++) {
          writeHeight(corner(x, z), lvlPx)
          setCell(cell(x, z), 0)
        }
      }
      Object.assign(camera, { x: 714.5, z: 714.5, span: 4, a: 0, p: 1.56 })
      bounds()
      measure()
      zoomY = verticalScale(camera.span)
      const baseH = centerStep(cell(714, 714)) * zoomY
      const cw = canvas.width
      const ch = canvas.height
      const dpr = cw / width
      const origDrawInst = gl.drawArraysInstanced
      const origUniform1f = gl.uniform1f
      const shadeLoc = model('shade')
      let inShade = 0
      gl.uniform1f = (at, val) => {
        if (at === shadeLoc) inShade = val
        origUniform1f.call(gl, at, val)
      }
      gl.drawArraysInstanced = (...args) => inShade || origDrawInst.apply(gl, args)
      const snapPixels = () => {
        render()
        const buf = new Uint8Array(cw * ch * 4)
        gl.readPixels(0, 0, cw, ch, gl.RGBA, gl.UNSIGNED_BYTE, buf)
        return buf
      }
      for (const facing of ['south', 'east', 'north', 'west']) {
        const roomWithout = { at: [713, 713], use: 'house', storeys: [{ rows: ['###', '#.#', '#d#'], things: [] }] }
        const thing = { piece: 'reception_desk', at: [1, 1], facing }
        const roomWith = { at: [713, 713], use: 'house', storeys: [{ rows: ['###', '#.#', '#d#'], things: [thing] }] }
        savingReplaceBuildings([roomWithout])
        const pxWithout = snapPixels()
        savingReplaceBuildings([roomWith])
        const pxWith = snapPixels()

        let count = 0
        let minPx = Infinity
        let maxPx = -Infinity
        let minPy = Infinity
        let maxPy = -Infinity
        for (let py = 0; py < ch; py++) {
          for (let px = 0; px < cw; px++) {
            const k = (py * cw + px) * 4
            const diff =
              abs(pxWith[k] - pxWithout[k]) +
              abs(pxWith[k + 1] - pxWithout[k + 1]) +
              abs(pxWith[k + 2] - pxWithout[k + 2])
            if (diff > 36) {
              const cssX = px / dpr
              const cssY = (ch - 1 - py) / dpr
              count++
              if (cssX < minPx) minPx = cssX
              if (cssX > maxPx) maxPx = cssX
              if (cssY < minPy) minPy = cssY
              if (cssY > maxPy) maxPy = cssY
            }
          }
        }
        const box = furnBox(thing)
        let oMinX = Infinity
        let oMaxX = -Infinity
        let oMinY = Infinity
        let oMaxY = -Infinity
        for (let k = 0; k < 8; k++) {
          const [sx, sy] = project(
            713 + (k & 1 ? box[3] : box[0]),
            713 + (k & 4 ? box[5] : box[2]),
            baseH + ROOM_FLOOR_H + (k & 2 ? box[4] : box[1]),
          )
          if (sx < oMinX) oMinX = sx
          if (sx > oMaxX) oMaxX = sx
          if (sy < oMinY) oMinY = sy
          if (sy > oMaxY) oMaxY = sy
        }
        const inter =
          Math.max(0, Math.min(maxPx, oMaxX) - Math.max(minPx, oMinX)) *
          Math.max(0, Math.min(maxPy, oMaxY) - Math.max(minPy, oMinY))
        const areaA = Math.max(1, (maxPx - minPx) * (maxPy - minPy))
        const areaB = Math.max(1, (oMaxX - oMinX) * (oMaxY - oMinY))
        const iou = inter / (areaA + areaB - inter)
        const drawnWide = maxPx - minPx > maxPy - minPy
        const outlineWide = oMaxX - oMinX > oMaxY - oMinY
        facingChecks.push({ facing, pixelCount: count, iou, drawnWide, outlineWide })
      }
      gl.drawArraysInstanced = origDrawInst
      gl.uniform1f = origUniform1f

      // Item 4: showMade() outside building mode flies to the last building step, NOT town!
      savingReplaceBuildings([])
      past.length = future.length = 0
      placed = null
      const farX = 882
      const farZ = 850
      const farLvl = baseHeights[corner(farX, farZ)]
      for (let z = farZ - 2; z <= farZ + 4; z++) {
        for (let x = farX - 2; x <= farX + 4; x++) {
          writeHeight(corner(x, z), farLvl)
          setCell(cell(x, z), 0)
        }
      }
      setMode('build')
      choosePart(WALL)
      beginStroke({ offsetX: 0, offsetY: 0, pointerId: 10, timeStamp: 15000 }, cell(farX, farZ))
      extendStroke(cell(farX + 1, farZ))
      endStroke({ pointerId: 10, type: 'pointerup', timeStamp: 15020 })
      setMode('surface')
      Object.assign(camera, { x: 768.5, z: 756.75, span: 40, a: -0.32, p: 1.03 })
      let flewTo = null
      const origFly = fly
      fly = (target) => {
        flewTo = target
      }
      showMade()
      fly = origFly
      const showMadeDistToHouse = flewTo ? Math.hypot(flewTo[0] - (farX + 1), flewTo[1] - (farZ + 0.5)) : Infinity

      // Item 5: carryTo resets stroke.removedThings so moving away from a wall supporting a hearth gives no bogus notice.
      setMode('build')
      savingReplaceBuildings([
        {
          at: [713, 713],
          use: 'house',
          storeys: [
            {
              rows: ['###', '#.#', '#d#'],
              things: [{ piece: 'hearth', at: [1, 0], facing: 'south' }],
            },
          ],
        },
      ])
      past.length = future.length = 0
      choosePart(WINDOW)
      beginStroke({ offsetX: 0, offsetY: 0, pointerId: 11, timeStamp: 16000 }, cell(714, 713))
      stroke.carried = true
      const removedOnWall = savingLostThingsCount(savingDiffBuildings(stroke.buildingsBefore, worldBuildings))
      carryTo(cell(718, 718))
      const removedAfterCarry = savingLostThingsCount(savingDiffBuildings(stroke.buildingsBefore, worldBuildings))
      endStroke({ pointerId: 11, type: 'pointerup', timeStamp: 16050 })
      const carryNotice = message
      const carryHearthStillThere = worldBuildings.some((b) => b.storeys[0].things?.some((t) => t.piece === 'hearth'))

      // Item 6: savingArriveGoals collects a walkable goal stood ON (`collect(i)`), not only neighbors!
      savingReplaceBuildings([
        {
          at: [713, 713],
          use: 'house',
          storeys: [
            {
              rows: ['###', '#.#', '#d#'],
              things: [{ piece: 'round_rug', at: [1, 1], facing: 'south' }],
            },
          ],
        },
      ])
      const arriveStandingOnRug = savingArriveGoals(cell(714, 714), ['round_rug'])

      // Item 9: studio-ui.js:326 hint for old public-page works under `goccha.works.1`,
      // and studio-shelf.js:79 preserves v2 goal IDs in `json.missing`.
      localStorage.clear()
      localStorage.setItem('goccha.works.1', JSON.stringify([{ work: { version: 1, title: '旧作' } }]))
      readKept()
      showWorks('list')
      const mineListText = $('worksBody').textContent
      closeWorks()
      localStorage.removeItem('goccha.works.1')

      const fakeMissing = await shelfAnswer(
        Promise.resolve(
          new Response(JSON.stringify({ error: 'unreachable', missing: ['bed', 'hearth', 'not_a_piece'] }), {
            status: 422,
            headers: { 'Content-Type': 'application/json' },
          }),
        ),
      )

      return {
        sameWall,
        sameFloor,
        sameRug,
        sameBed,
        sameRugUnderBed,
        undoBedOnRug,
        redoBedOnRug,
        afterDragA,
        afterDragB,
        afterSecondTap,
        facingChecks,
        showMadeDistToHouse,
        removedOnWall,
        removedAfterCarry,
        carryNotice,
        carryHearthStillThere,
        arriveStandingOnRug,
        mineListText,
        fakeMissing,
        fakeMissingWords: shelfWords(fakeMissing),
      }
    })

    expect(res.sameWall).toBe('ここは、もうかべです')
    expect(res.sameFloor).toBe('ここは、もうゆかです')
    expect(res.sameRug).toBe('ほかの物とぶつかります')
    expect(res.sameBed).toBe('ほかの物とぶつかります')
    expect(res.sameRugUnderBed).toBe('ほかの物とぶつかります')
    expect(res.undoBedOnRug).toBe('1つもどす：ベッドが消えました')
    expect(res.redoBedOnRug).toBe('1つすすめる：ベッドがまた出ました')
    expect(res.afterDragA).toEqual(['round_rug@1,1', 'round_rug@2,1'])
    expect(res.afterDragB).toEqual(['round_rug@1,1', 'round_rug@2,1'])
    expect(res.afterSecondTap).toEqual(['round_rug@1,1'])
    for (const fc of res.facingChecks) {
      expect(fc.pixelCount, `${fc.facing}: real rendered pixels`).toBeGreaterThan(20)
      expect(fc.outlineWide, `${fc.facing}: outline orientation matches drawn reception_desk`).toBe(fc.drawnWide)
      expect(fc.iou, `${fc.facing}: outline bbox IoU against drawn pixels`).toBeGreaterThan(0.7)
    }
    expect(res.showMadeDistToHouse).toBeLessThan(2)
    expect(res.removedOnWall).toBe(1)
    expect(res.removedAfterCarry).toBe(0)
    expect(res.carryNotice).not.toContain('片づけました')
    expect(res.carryHearthStillThere).toBe(true)
    expect(res.arriveStandingOnRug).toEqual(['round_rug'])
    expect(res.mineListText).toContain('いまの画面では開けない作品が残っています')
    expect(res.fakeMissing.goals).toEqual(['bed', 'hearth'])
    expect(res.fakeMissingWords).toContain('ベッドと石の暖炉まで歩いて行けない')

    await ctx.close()
  })

  test('point 17 (M02, M03, M08, M10, M12): every previously-missed break is caught', async ({ browser }) => {
    test.setTimeout(120_000)
    const ctx = await browser.newContext({ viewport: { width: 390, height: 664 }, hasTouch: true, isMobile: true })
    await mountPages(ctx)
    const page = await ctx.newPage()
    await openMounted(page, 'Room-Build')

    const res = await page.evaluate(() => {
      const lvl = baseHeights[corner(714, 714)]
      for (let z = 710; z <= 730; z++) {
        for (let x = 710; x <= 730; x++) {
          writeHeight(corner(x, z), lvl)
          setCell(cell(x, z), 0)
        }
      }

      // M02: history whose buildings do not fit the current worldBuildings must be truncated by savingReadSteps.
      const realB = { at: [712, 712], use: 'house', storeys: [{ rows: ['###', '#.#', '#d#'], things: [] }] }
      const wrongB = { at: [712, 712], use: 'shop', storeys: [{ rows: ['###', '#.#', '#d#'], things: [] }] }
      savingReplaceBuildings([realB])
      const badSteps = [{ diff: [], elevations: [], views: null, buildings: { removed: [], added: [[0, wrongB]] } }]
      const m02Loaded = savingReadSteps(badSteps, 2, 1)

      // M03: eraser on a wall supporting a wall-mounted piece (hearth) runs afterChange atomically; 1 undo brings back both!
      const hearthHouse = {
        at: [712, 712],
        use: 'house',
        storeys: [
          {
            rows: ['#####', '#...#', '#...#', '##d##'],
            things: [{ piece: 'hearth', at: [2, 0], facing: 'south' }],
          },
        ],
      }
      savingReplaceBuildings([hearthHouse])
      past.length = future.length = 0
      erasing = true
      roomPickedKind = 'panel'
      roomPickedBarrier = 'wall'
      beginStroke({ offsetX: 0, offsetY: 0, pointerId: 10, timeStamp: 20000 }, cell(714, 712))
      endStroke({ pointerId: 10, type: 'pointerup', timeStamp: 20020 })
      const m03AfterErase = {
        mark: worldBuildings[0].storeys[0].rows[0][2],
        thingsCount: worldBuildings[0].storeys[0].things.length,
        notice: message,
      }
      historyStep(true)
      const m03AfterUndo = {
        mark: worldBuildings[0].storeys[0].rows[0][2],
        thingsCount: worldBuildings[0].storeys[0].things.length,
      }
      erasing = false

      // M08: picking the SECOND cell of a 2-cell piece (double_bed) in 3D screen space hits & erases the double_bed!
      const twoCellHouse = {
        at: [712, 712],
        use: 'house',
        storeys: [
          {
            rows: ['#####', '#...#', '#...#', '##d##'],
            things: [{ piece: 'double_bed', at: [1, 1], facing: 'south' }], // occupies (713,713) & (714,713)
          },
        ],
      }
      savingReplaceBuildings([twoCellHouse])
      Object.assign(camera, { x: 714.5, z: 713.5, span: 10, a: -PI / 4, p: 0.7 })
      bounds()
      render()
      // Project center of the SECOND cell (714.5, 713.5) at mid-bed height.
      const secondCellCenterY = centerStep(cell(714, 713)) * zoomY + ROOM_FLOOR_H + 0.2
      const [sx, sy] = project(714.5, 713.5, secondCellCenterY)
      erasing = true
      const pickedCell = foremost(sx, sy)
      const m08Pick = {
        pickedCell,
        expectedOwner: cell(713, 713),
        pickedKind: roomPickedKind,
        pickedPiece: roomPickedThing?.thing?.piece ?? null,
      }
      const top = topOf(pickedCell)
      beginStroke({ offsetX: sx, offsetY: sy, pointerId: 11, timeStamp: 25000 }, pickedCell)
      endStroke({ pointerId: 11, type: 'pointerup', timeStamp: 25020 })
      const m08Remaining = worldBuildings[0].storeys[0].things.length
      erasing = false

      // M10: byte limit (WORK_BODY_BYTES) refuses BOTH wall and floor strokes when building is at the limit!
      const atCap = {
        at: [712, 712],
        use: 'house',
        storeys: [
          {
            rows: Array.from({ length: 16 }, (_, z) =>
              z === 0 || z === 15 ? '########d#######' : '#' + '.'.repeat(14) + '#',
            ),
            things: [],
          },
        ],
      }
      outer: for (let z = 1; z <= 14; z++) {
        for (let x = 1; x <= 14; x++) {
          if (buildingRequestBytes(atCap, BuildingCatalog).remaining < 60) break outer
          atCap.storeys[0].things.push({ piece: 'round_rug', at: [x, z], facing: 'south' })
          if (buildingRequestBytes(atCap, BuildingCatalog).remaining < 60) break outer
          atCap.storeys[0].things.push({
            piece: 'tavern_table',
            at: [x, z],
            facing: 'south',
            on: [{ piece: 'clutter_candle', top: 0, facing: 'south' }],
          })
        }
      }
      savingReplaceBuildings([atCap])
      const beforeCap = JSON.stringify(worldBuildings)
      // Adding a wall attached to the east side (extends every row by 16 bytes -> > 60 bytes -> must refuse!).
      choosePart(WALL)
      beginStroke({ offsetX: 0, offsetY: 0, pointerId: 12, timeStamp: 30000 }, cell(728, 713))
      endStroke({ pointerId: 12, type: 'pointerup', timeStamp: 30020 })
      const m10WallMsg = message
      const m10WallUntouched = JSON.stringify(worldBuildings) === beforeCap
      // Adding a floor attached to the east side must ALSO refuse!
      choosePart(FLOOR)
      beginStroke({ offsetX: 0, offsetY: 0, pointerId: 13, timeStamp: 30100 }, cell(728, 713))
      endStroke({ pointerId: 13, type: 'pointerup', timeStamp: 30120 })
      const m10FloorMsg = message
      const m10FloorUntouched = JSON.stringify(worldBuildings) === beforeCap

      // M12: pointercancel rolls back worldBuildings completely without adding a history step.
      savingReplaceBuildings([realB])
      past.length = future.length = 0
      const beforeCancel = JSON.stringify(worldBuildings)
      choosePart(WALL)
      beginStroke({ offsetX: 0, offsetY: 0, pointerId: 14, timeStamp: 35000 }, cell(715, 712))
      extendStroke(cell(716, 712))
      const changedDuringStroke = JSON.stringify(worldBuildings) !== beforeCancel
      endStroke({ pointerId: 14, type: 'pointercancel', timeStamp: 35020 })
      const m12AfterCancel = JSON.stringify(worldBuildings) === beforeCancel
      const m12PastLen = past.length

      return {
        m02Len: m02Loaded.length,
        m03AfterErase,
        m03AfterUndo,
        m08Pick,
        m08TopWord: top.word,
        m08Remaining,
        m10WallMsg,
        m10WallUntouched,
        m10FloorMsg,
        m10FloorUntouched,
        changedDuringStroke,
        m12AfterCancel,
        m12PastLen,
      }
    })

    expect(res.m02Len).toBe(0)
    expect(res.m03AfterErase.mark).toBe('.')
    expect(res.m03AfterErase.thingsCount).toBe(0)
    expect(res.m03AfterErase.notice).toContain('1 こも片づけました')
    expect(res.m03AfterUndo).toEqual({ mark: '#', thingsCount: 1 })
    expect(res.m08Pick.pickedKind).toBe('furniture')
    expect(res.m08Pick.pickedPiece).toBe('double_bed')
    expect(res.m08Pick.pickedCell).toBe(res.m08Pick.expectedOwner)
    expect(res.m08TopWord).toBe('二人用のベッド')
    expect(res.m08Remaining).toBe(0)
    expect(res.m10WallMsg).toBe('この建物がいっぱいで、これ以上ふやせません。べつの建物にするか、少し消してね')
    expect(res.m10WallUntouched).toBe(true)
    expect(res.m10FloorMsg).toBe('この建物がいっぱいで、これ以上ふやせません。べつの建物にするか、少し消してね')
    expect(res.m10FloorUntouched).toBe(true)
    expect(res.changedDuringStroke).toBe(true)
    expect(res.m12AfterCancel).toBe(true)
    expect(res.m12PastLen).toBe(0)

    await ctx.close()
  })

  test('conditions 14 & 16 & point 18: 4x CPU stroke+redraw speed, 16-building saveWorld timing (v3 vs v4), and single DESIGN_V4_LIMIT gate', async ({
    browser,
  }) => {
    test.setTimeout(120_000)
    const ctx = await browser.newContext({ viewport: { width: 390, height: 664 }, hasTouch: true, isMobile: true })
    await mountPages(ctx)

    // Part A / Point 18: stroke + real `render()` redraw speed under 4x CPU throttle across 1, 16, and 60 buildings.
    const pageOn = await ctx.newPage()
    await openMounted(pageOn, 'Room-Build')
    const cdp = await ctx.newCDPSession(pageOn)
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 })
    const strokeByCount = {}
    for (const count of [1, 16, 60]) {
      const samplesMs = await pageOn.evaluate((nBuildings) => {
        for (const i of draft.keys()) setCell(i)
        savingReplaceBuildings([])
        const lvl = baseHeights[corner(680, 680)]
        for (let z = 676; z <= 770; z++) {
          for (let x = 676; x <= 770; x++) {
            writeHeight(corner(x, z), lvl)
            setCell(cell(x, z), 0)
          }
        }
        const list = []
        for (let k = 0; k < nBuildings; k++) {
          const bx = 680 + (k % 10) * 8
          const bz = 680 + Math.floor(k / 10) * 8
          list.push({
            at: [bx, bz],
            use: 'house',
            storeys: [
              {
                rows: ['#w##w#', '#....#', '#....#', '##d###'],
                things: [
                  { piece: 'bed', at: [1, 1], facing: 'south' },
                  { piece: 'tavern_table', at: [4, 1], facing: 'south' },
                ],
              },
            ],
          })
        }
        savingReplaceBuildings(list)
        Object.assign(camera, { x: 688, z: 750, span: 14, a: -PI / 4, p: 0.7 })
        bounds()
        render()
        choosePart(WALL)
        const out = []
        beginStroke({ offsetX: 0, offsetY: 0, pointerId: 1, timeStamp: 1 }, cell(682, 750))
        for (let k = 1; k <= 15; k++) {
          const t0 = performance.now()
          extendStroke(cell(682 + k, 750))
          render()
          out.push(performance.now() - t0)
        }
        endStroke({ pointerId: 1, type: 'pointerup', timeStamp: 100 })
        return out
      }, count)
      strokeByCount['b' + count] = summarizeMs(samplesMs)
    }
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 })
    const stepStats = strokeByCount.b1

    // Condition 16: saveWorld() after a stroke on a world with 16 buildings (switch OFF v3 vs switch ON v4).
    const measureSaves = (page) =>
      page.evaluate(() => {
        localStorage.clear()
        for (const i of draft.keys()) setCell(i)
        if (ROOM_MEASURES) savingReplaceBuildings([])
        const lvl = baseHeights[corner(680, 680)]
        for (let z = 678; z <= 740; z++) {
          for (let x = 678; x <= 740; x++) {
            writeHeight(corner(x, z), lvl)
            setCell(cell(x, z), 0)
          }
        }
        for (let gy = 0; gy < 4; gy++) {
          for (let gx = 0; gx < 4; gx++) {
            const ox = 680 + gx * 8
            const oz = 680 + gy * 8
            const rows = ['#w##w#', '#b..f#', '#....#', '#c..t#', '#..r.#', '##d###']
            rows.forEach((r, rz) => {
              ;[...r].forEach((ch, cx) => setCell(cell(ox + cx, oz + rz), addItem(0, legend[ch])))
            })
          }
        }
        past.length = future.length = 0
        saveWorld()
        const times = []
        choosePart(WALL)
        for (let k = 0; k < 15; k++) {
          const target = cell(686 + (k % 2), 682 + Math.floor(k / 2))
          beginStroke({ offsetX: 0, offsetY: 0, pointerId: 10 + k, timeStamp: k * 50 }, target)
          endStroke({ pointerId: 10 + k, type: 'pointerup', timeStamp: k * 50 + 20 })
          const t0 = performance.now()
          saveWorld()
          times.push(performance.now() - t0)
        }
        return { times, storedBytes: localStorage.getItem(WORLD_KEY).length }
      })

    const pageOff = await ctx.newPage()
    await openMounted(pageOff, 'Build')
    const offMeas = await measureSaves(pageOff)
    const onMeas = await measureSaves(pageOn)
    const offStats = summarizeMs(offMeas.times)
    const onStats = summarizeMs(onMeas.times)

    // Single limit gate (`savingWorldFits` / `DESIGN_V4_LIMIT`): max v4 world fits & round-trips, overflow refused!
    const limitRes = await pageOn.evaluate(() => {
      const buildings = []
      const cells = []
      const heightsArr = []
      // Every second cell where the game lets something be built.
      const sites = []
      for (let k = 0; sites.length < 8192; k++) {
        const at = [400 + (k % 64) * 2, 400 + Math.floor(k / 64) * 2]
        if (!locked(cell(...at)) && !walkProtected.has(cell(...at))) sites.push(at)
      }
      for (let k = 0; k < 4096; k++) {
        const [bx, bz] = sites[k]
        buildings.push({
          at: [bx, bz],
          use: 'house',
          storeys: [
            {
              rows: ['.'],
              things: [
                { piece: 'round_rug', at: [0, 0], facing: 'south' },
                { piece: 'tavern_table', at: [0, 0], facing: 'south' },
              ],
            },
          ],
        })
        cells.push([bx, bz, 1, 0])
      }
      for (let k = 0; k < 16384; k++) {
        const x = 100 + (k % 200)
        const z = 100 + Math.floor(k / 200)
        if (!protectedCorner(corner(x, z))) heightsArr.push([x, z, 5])
      }
      const text = JSON.stringify({
        version: 4,
        heights: heightsArr,
        seed: data.seed,
        revision: data.revision,
        cells,
        buildings,
        camera: [712, 712, 20, -0.78, 0.68],
      })
      const readMax = readDesign(text)
      const overText = text + ' '.repeat(DESIGN_V4_LIMIT - text.length + 10)
      // File whose data sits between DESIGN_V4_DATA_LIMIT and DESIGN_V4_LIMIT must be refused on read,
      // and a world accepted right below DESIGN_V4_DATA_LIMIT must stay readable after long camera floats.
      const baseDataBytes = SAVING_UTF8.encode(
        JSON.stringify({
          version: 4,
          heights: heightsArr,
          seed: data.seed,
          revision: data.revision,
          cells,
          buildings,
        }),
      ).length
      const extraBuildings = buildings.slice()
      let dataBytes = baseDataBytes
      let nextIdx = 4096
      while (dataBytes <= DESIGN_V4_DATA_LIMIT) {
        const b = { at: sites[nextIdx], use: 'house', storeys: [{ rows: ['.'] }] }
        const addLen = SAVING_UTF8.encode(JSON.stringify(b)).length + 1
        if (dataBytes + addLen > DESIGN_V4_LIMIT - 30) break
        extraBuildings.push(b)
        dataBytes += addLen
        nextIdx++
      }
      const gapText = JSON.stringify({
        version: 4,
        heights: heightsArr,
        seed: data.seed,
        revision: data.revision,
        cells,
        buildings: extraBuildings,
        camera: [0, 0, 5, 0, 1],
      })
      const readGap = readDesign(gapText)
      const fitBuildings = extraBuildings.slice(0, -1)
      const fitText = JSON.stringify({
        version: 4,
        heights: heightsArr,
        seed: data.seed,
        revision: data.revision,
        cells,
        buildings: fitBuildings,
        camera: [0, 0, 5, 0, 1],
      })
      const readFit = readDesign(fitText)
      let afterMoveOk = false
      if (!readFit.error) {
        const savedCam = { ...camera }
        Object.assign(camera, {
          x: 1234.567890123456,
          z: 1234.567890123456,
          span: 1234.567890123456,
          a: -2.123456789012345,
          p: 1.234567890123456,
        })
        const savedAfterMove = JSON.stringify({
          ...savingDesignPayload(readFit.buildings, readFit.levels, readFit.next),
          camera: savingFormatCamera(),
        })
        afterMoveOk = !readDesign(savedAfterMove).error
        Object.assign(camera, savedCam)
      }
      return {
        limit: DESIGN_V4_LIMIT,
        maxBytes: text.length,
        maxFits: savingWorldFits(text),
        maxReadOk: !readMax.error,
        overFitsNumber: savingWorldFits(DESIGN_V4_LIMIT + 1),
        overFitsText: savingWorldFits(overText),
        overReadError: readDesign(overText).error,
        gapUnderHardLimit: gapText.length <= DESIGN_V4_LIMIT,
        gapDataOverLimit: dataBytes > DESIGN_V4_DATA_LIMIT,
        gapReadRefused: Boolean(readGap.error),
        fitReadOk: !readFit.error,
        afterMoveOk,
      }
    })

    test.info().annotations.push({
      type: 'perf',
      description: JSON.stringify({
        cpu4xStrokePlusRedrawMs: strokeByCount,
        saveWorld16BuildingsOffMs: offStats,
        saveWorld16BuildingsOnMs: onStats,
        storedCharsOff: offMeas.storedBytes,
        storedCharsOn: onMeas.storedBytes,
        maxV4Bytes: limitRes.maxBytes,
      }),
    })

    expect(stepStats.median, `4x CPU 1-building stroke+redraw median: ${JSON.stringify(stepStats)}`).toBeLessThan(60)
    expect(
      strokeByCount.b16.median,
      `4x CPU 16-building stroke+redraw median: ${JSON.stringify(strokeByCount.b16)}`,
    ).toBeLessThan(60)
    expect(
      strokeByCount.b60.median,
      `4x CPU 60-building stroke+redraw median: ${JSON.stringify(strokeByCount.b60)}`,
    ).toBeLessThan(60)
    expect(onStats.median, `v4 saveWorld median: ${JSON.stringify(onStats)}`).toBeLessThan(50)
    expect(limitRes.limit).toBe(1_150_000)
    expect(limitRes.maxFits).toBe(true)
    expect(limitRes.maxReadOk).toBe(true)
    expect(limitRes.overFitsNumber).toBe(false)
    expect(limitRes.overFitsText).toBe(false)
    expect(limitRes.overReadError).toContain('いまの世界はそのままです')
    expect(limitRes.gapUnderHardLimit).toBe(true)
    expect(limitRes.gapDataOverLimit).toBe(true)
    expect(limitRes.gapReadRefused).toBe(true)
    expect(limitRes.fitReadOk).toBe(true)
    expect(limitRes.afterMoveOk).toBe(true)

    await ctx.close()
  })

  test('turning property: turnStamp visits only validTurns from base building across generated [0], [0,1], [0,3], and [0,1,2,3] inner-wall works', async ({
    browser,
  }) => {
    test.setTimeout(120_000)
    const ctx = await browser.newContext({ viewport: { width: 390, height: 664 }, hasTouch: true, isMobile: true })
    await mountPages(ctx)
    const page = await ctx.newPage()
    await openMounted(page, 'Room-Build')

    const res = await page.evaluate((baseSeed) => {
      let st = (baseSeed ^ 0x51a7c3) >>> 0
      const rand = (n) => {
        st = (Math.imul(st, 1664525) + 1013904223) >>> 0
        return st % n
      }
      const rotCellCW = (x, z, w, h, k) => {
        if (k === 0) return [x, z]
        if (k === 1) return [h - 1 - z, x]
        if (k === 2) return [w - 1 - x, h - 1 - z]
        return [z, w - 1 - x]
      }
      const rotSideCW = (side, k) => (((side - k) % 4) + 4) % 4
      const wallGlyphs = ['#', '#', '#', 'w', 'd']
      const uses = ['house', 'inn', 'shop', 'tavern']
      const wanted = ['0', '0,1', '0,3', '0,1,2,3']
      const targetPerClass = 6
      const byClass = Object.fromEntries(wanted.map((k) => [k, []]))
      const seenJson = new Set()

      const needMore = () => wanted.some((k) => byClass[k].length < targetPerClass)
      for (let attempt = 0; attempt < 4000 && needMore(); attempt++) {
        const w = 4 + rand(4)
        const h = 4 + rand(4)
        const enclosed = rand(4) === 0
        const grid = Array.from({ length: h }, (_r, z) =>
          Array.from({ length: w }, (_c, x) =>
            enclosed && (x === 0 || z === 0 || x === w - 1 || z === h - 1) ? '#' : '.',
          ),
        )
        if (enclosed) grid[h - 1][1 + rand(w - 2)] = 'd'

        // Draw 1 to 3 inner wall segments (horizontal or vertical) to generate all valid-turn classes.
        const segCount = 1 + rand(3)
        for (let s = 0; s < segCount; s++) {
          const horiz = rand(2) === 0
          const len = 1 + rand(Math.max(1, (horiz ? w : h) - 2))
          const x0 = 1 + rand(Math.max(1, w - 2 - (horiz ? len - 1 : 0)))
          const z0 = 1 + rand(Math.max(1, h - 2 - (horiz ? 0 : len - 1)))
          for (let j = 0; j < len; j++) {
            const x = x0 + (horiz ? j : 0)
            const z = z0 + (horiz ? 0 : j)
            if (x > 0 && x < w - 1 && z > 0 && z < h - 1) grid[z][x] = wallGlyphs[rand(wallGlyphs.length)]
          }
        }

        const rows = grid.map((r) => r.join(''))
        const building = { at: [0, 0], use: uses[rand(uses.length)], storeys: [{ rows, things: [] }] }

        // Optionally place a bed/chair on an open floor cell or a wall-mounted hearth beside a wall.
        const floorCells = []
        for (let z = 0; z < h; z++) {
          for (let x = 0; x < w; x++) {
            if (grid[z][x] === '.') floorCells.push([x, z])
          }
        }
        if (floorCells.length > 0 && rand(3) > 0) {
          const [fx, fz] = floorCells[rand(floorCells.length)]
          const piece = rand(2) === 0 ? 'hearth' : rand(2) === 0 ? 'bed' : 'chair'
          const facing = BUILDING_FACINGS[rand(4)]
          const cand = structuredClone(building)
          cand.storeys[0].things.push({ piece, at: [fx, fz], facing })
          if (checkBuilding(cand, BuildingCatalog, { maxSide: buildingMaxSide(cand) }).ok) {
            building.storeys[0].things = cand.storeys[0].things
          }
        }
        if (!checkBuilding(building, BuildingCatalog, { maxSide: buildingMaxSide(building) }).ok) continue

        const turns = validTurns(building, BuildingCatalog)
        const key = turns.join(',')
        if (!byClass[key] || byClass[key].length >= targetPerClass) continue
        const sig = JSON.stringify(building)
        if (seenJson.has(sig)) continue
        seenJson.add(sig)
        byClass[key].push({ building, turns })
      }

      const counts = Object.fromEntries(wanted.map((k) => [k, byClass[k].length]))
      const failures = []
      let checkedWorks = 0
      let checkedPresses = 0

      for (const cls of wanted) {
        for (let idx = 0; idx < byClass[cls].length; idx++) {
          const { building: orig, turns } = byClass[cls][idx]
          const origJson = JSON.stringify(orig)
          const maxSide = buildingMaxSide(orig)
          const origWalls = readStoreysWalls(
            orig.storeys.map((s) => s.rows),
            { strictMarks: true, maxSide },
          )
          const origW = origWalls.storeys[0]
          const w = origW.width
          const h = origW.depth

          const ws = {
            id: `gen_${cls.replaceAll(',', '')}_${idx}`,
            work: {
              format: 'goccha.building',
              version: 2,
              title: `生成${cls}_${idx}`,
              author: '検証',
              note: '',
              goals: [],
              parent: null,
              building: structuredClone(orig),
            },
          }
          startPlacing(ws)
          checkedWorks++

          const btnHidden = $('stampTurn').hidden
          if (btnHidden !== turns.length <= 1) {
            failures.push({ cls, idx, reason: `stampTurn.hidden=${btnHidden} for turns=[${cls}]` })
          }
          if (btnHidden) {
            const barRect = $('stampBar').getBoundingClientRect()
            const visBtns = [...$('stampBar').querySelectorAll('button')].filter((b) => !b.hidden)
            const lastRect = visBtns.at(-1)?.getBoundingClientRect()
            if (visBtns.length !== 2 || !lastRect || barRect.right - lastRect.right > 16) {
              failures.push({
                cls,
                idx,
                reason: `stampBar empty trailing column when stampTurn hidden: vis=${visBtns.length}, gap=${lastRect ? barRect.right - lastRect.right : 'none'}`,
              })
            }
          }

          const presses = turns.length === 1 ? 2 : turns.length
          for (let press = 1; press <= presses; press++) {
            checkedPresses++
            turnStamp()
            const k = turns[press % turns.length]
            const expected = turnBuilding(orig, k)
            const expectedJson = JSON.stringify(expected)
            const actualJson = JSON.stringify(stamp.building)
            if (actualJson !== expectedJson) {
              failures.push({
                cls,
                idx,
                press,
                expectedTurn: k,
                reason: 'stamp.building !== turnBuilding(orig, turns[press % len])',
              })
              break
            }
            if (JSON.stringify(stamp.rows) !== JSON.stringify(expected.storeys[0].rows)) {
              failures.push({ cls, idx, press, expectedTurn: k, reason: 'stamp.rows mismatch' })
              break
            }
            const curMax = buildingMaxSide(stamp.building)
            const chk = checkBuilding(stamp.building, BuildingCatalog, { maxSide: curMax })
            if (!chk.ok) {
              failures.push({ cls, idx, press, expectedTurn: k, reason: `checkBuilding refused: ${chk.refused}` })
              break
            }
            const curWalls = readStoreysWalls(
              stamp.building.storeys.map((s) => s.rows),
              { strictMarks: true, maxSide: curMax },
            )
            if (!curWalls.ok) {
              failures.push({ cls, idx, press, expectedTurn: k, reason: 'readStoreysWalls failed' })
              break
            }
            const curW = curWalls.storeys[0]
            let wallsMatch = true
            for (let z = 0; z < h && wallsMatch; z++) {
              for (let x = 0; x < w && wallsMatch; x++) {
                const [tx, tz] = rotCellCW(x, z, w, h, k)
                if (origW.covers(x, z) !== curW.covers(tx, tz) || origW.isSolid(x, z) !== curW.isSolid(tx, tz)) {
                  wallsMatch = false
                  break
                }
                for (let side = 0; side < 4; side++) {
                  if (origW.edge(x, z, side) !== curW.edge(tx, tz, rotSideCW(side, k))) {
                    wallsMatch = false
                    break
                  }
                }
              }
            }
            if (!wallsMatch) {
              failures.push({ cls, idx, press, expectedTurn: k, reason: 'rotated walls do not match original' })
              break
            }
            if (stamp.building.storeys[0].things.length !== orig.storeys[0].things.length) {
              failures.push({ cls, idx, press, expectedTurn: k, reason: 'furniture count changed' })
              break
            }
            if (press === turns.length && actualJson !== origJson) {
              failures.push({ cls, idx, press, expectedTurn: k, reason: 'full cycle did not return to original' })
              break
            }
          }
          stopPlacing()
        }
      }

      return { seedUsed: baseSeed, counts, checkedWorks, checkedPresses, failures }
    }, seed)

    test.info().annotations.push({
      type: 'turning-property',
      description: JSON.stringify({
        seed: res.seedUsed,
        counts: res.counts,
        checkedWorks: res.checkedWorks,
        checkedPresses: res.checkedPresses,
      }),
    })

    expect(res.counts['0']).toBeGreaterThanOrEqual(6)
    expect(res.counts['0,1']).toBeGreaterThanOrEqual(6)
    expect(res.counts['0,3']).toBeGreaterThanOrEqual(6)
    expect(res.counts['0,1,2,3']).toBeGreaterThanOrEqual(6)
    expect(res.failures, `turning property failures: ${JSON.stringify(res.failures.slice(0, 5))}`).toEqual([])

    await ctx.close()
  })

  test('switch off: showMade flies to the raised area after a height-only step', async ({ browser }) => {
    test.setTimeout(60_000)
    const ctx = await browser.newContext({ viewport: { width: 390, height: 664 }, hasTouch: true, isMobile: true })
    await mountPages(ctx)
    const page = await ctx.newPage()
    await openMounted(page, 'Build')

    const res = await page.evaluate(() => {
      const town = townView()
      // Pick an unprotected ground cell well away from townView().
      let farX = null
      let farZ = null
      outer: for (let z = 840; z <= 900; z += 4) {
        for (let x = 840; x <= 900; x += 4) {
          if (Math.hypot(x - town[0], z - town[1]) < 60) continue
          const cs = corners(cell(x, z))
          if (cs.every((c) => !protectedCorner(c) && baseHeights[c] + 1 <= HEIGHT_LIMIT)) {
            farX = x
            farZ = z
            break outer
          }
        }
      }
      past.length = future.length = 0
      placed = null
      toggleBuilding(false)
      setPalette(true)
      erasing = false
      selectTool('raise')
      beginStroke({ offsetX: 0, offsetY: 0, pointerId: 1, timeStamp: 10 }, cell(farX, farZ))
      endStroke({ pointerId: 1, type: 'pointerup', timeStamp: 20 })
      // Undo and redo so `placed` is cleared and showMade() relies on stepCells(past.at(-1)).
      historyStep(true)
      historyStep(false)

      const lastStep = past.at(-1)
      Object.assign(camera, { x: town[0], z: town[1], span: town[2], a: town[3], p: town[4] })
      const origFly = fly
      let goal = null
      fly = (to, id) => {
        goal = [...to]
        return origFly(to, id)
      }
      try {
        showMade()
      } finally {
        fly = origFly
      }
      return {
        roomMeasures: ROOM_MEASURES,
        farX,
        farZ,
        town: [town[0], town[1]],
        placedIsNull: placed === null,
        diffCount: lastStep?.diff.length ?? -1,
        elevCount: lastStep?.elevations.length ?? -1,
        goal,
        distToRaised: goal ? Math.hypot(goal[0] - farX, goal[1] - farZ) : Infinity,
        distToTown: goal ? Math.hypot(goal[0] - town[0], goal[1] - town[1]) : Infinity,
      }
    })

    expect(res.roomMeasures).toBe(false)
    expect(res.farX).not.toBeNull()
    expect(res.placedIsNull).toBe(true)
    expect(res.diffCount).toBe(0)
    expect(res.elevCount).toBeGreaterThan(0)
    expect(res.goal).not.toBeNull()
    expect(res.distToRaised).toBeLessThan(3)
    expect(res.distToTown).toBeGreaterThan(50)

    await ctx.close()
  })
})
