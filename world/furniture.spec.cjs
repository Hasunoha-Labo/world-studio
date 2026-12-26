// Game furniture in World Studio (issue #19, page unit 3 of 5):
// properties covering conditions 0-16, including deferred kit loading, 183 offered pieces x 4 facings,
// 3-press phone flow, 16 kind tabs, cutaway hiding, walking & goals, wall-edit undo, and 300-piece load.
const { test, expect } = require('@playwright/test')
const fs = require('node:fs')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const { visitor, fingers, openField } = require('./studio-kit.cjs')

test.use({ channel: 'chrome' })

const ROOM_BUILD_URL = pathToFileURL(path.join(__dirname, 'Goccha-Room-Build.html')).href
const ROOM_SANDBOX_URL = pathToFileURL(path.join(__dirname, 'Goccha-Room-Sandbox.html')).href
const MAIN_BUILD_URL = pathToFileURL(path.join(__dirname, 'Goccha-Build.html')).href
const BUILDING_ANSWERS = JSON.parse(
  fs.readFileSync(path.join(__dirname, '..', 'site', 'test', 'building-answers.json'), 'utf8'),
)

async function waitForKit(page) {
  await page.waitForFunction(() => furnKit.state === 'ready', null, { timeout: 15_000 })
}

test.describe('furniture (issue #19, page unit 3)', () => {
  test('conditions 0, 1, 2, 16: single writer, round-trip, 183x4 geometry, placed=saved=drawn=picked=walked=cleared, data-driven offer', async ({
    page,
  }) => {
    test.setTimeout(120_000)
    const v = visitor(page, false)
    await v.open(ROOM_BUILD_URL)
    await waitForKit(page)

    const result = await page.evaluate((recordedCases) => {
      // Condition 16: offer.json is data-driven (183 offered, 48 excluded; 180 in unit-3 picker).
      const allPieces = BuildingCatalog.furniture.pieces
      const offered = furnOfferedPieces()
      const picker = furnPickerPieces()
      const excluded = allPieces.length - offered.length
      const testOfferRemove = {
        ...FurnitureOffer,
        judged: { ...FurnitureOffer.judged, bed: 'test' },
      }
      const removedCount = allPieces.filter((r) => !furnOfferReason(r, testOfferRemove)).length
      const testOfferAdd = {
        ...FurnitureOffer,
        judged: {},
      }
      const addedCount = allPieces.filter((r) => !furnOfferReason(r, testOfferAdd)).length

      // Condition 2: compare against the game's recorded answers (site/test/building-answers.json)
      // AND verify every rendered game mesh from world/kit/furniture.json sits inside furnBox across all 4 facings.
      const clearH = BuildingCatalog.furniture.storey.clear
      let geoErrors = 0
      for (const c of recordedCases) {
        const got = checkBuilding(c.building, BuildingCatalog)
        if (Boolean(got.ok) !== Boolean(c.answer.ok)) geoErrors++
        if (!c.answer.ok && got.refused !== c.answer.refused) geoErrors++
      }
      for (const row of picker) {
        const mesh = furnPieceTriangles(row.id)
        if (!mesh || !mesh.length) {
          geoErrors++
          continue
        }
        for (let q = 0; q < 4; q++) {
          const facing = BUILDING_FACINGS[q]
          const thing = { piece: row.id, at: [2, 2], facing }
          const wBox = furnBox(thing)
          const tBox = thingBox(row, [2, 2], facing, clearH)
          for (let k = 0; k < 6; k++) if (Math.abs(wBox[k] - tBox[k]) > 1e-6) geoErrors++
          const [ox, oy, oz] = furnOrigin(thing)
          const rot = savingFacingRot(facing)
          const cr = Math.cos(rot)
          const sr = Math.sin(rot)
          const tol = FURN_LAP_M + 1e-3
          for (let i = 0; i < mesh.length; i += 9) {
            const wx = ox + cr * mesh[i] + sr * mesh[i + 2]
            const wy = oy + mesh[i + 1]
            const wz = oz - sr * mesh[i] + cr * mesh[i + 2]
            if (
              wx < wBox[0] - tol ||
              wx > wBox[3] + tol ||
              wy < wBox[1] - tol ||
              wy > wBox[4] + tol ||
              wz < wBox[2] - tol ||
              wz > wBox[5] + tol
            ) {
              geoErrors++
              break
            }
          }
        }
      }

      // Condition 0: every furniture mutation goes through savingCommitBuildings and round-trips identically.
      const rx = 740
      const rz = 740
      const lvl = baseHeights[corner(rx, rz)]
      for (let z = rz - 2; z <= rz + 8; z++) {
        for (let x = rx - 2; x <= rx + 8; x++) {
          writeHeight(corner(x, z), lvl)
          setCell(cell(x, z), 0)
        }
      }
      savingReplaceBuildings([
        {
          at: [rx, rz],
          use: 'inn',
          storeys: [{ rows: ['#w###w#', '#.....#', '#.....#', '#.....#', '#.....#', '###d###'], things: [] }],
        },
      ])
      past.length = future.length = 0
      setMode('build')
      buildingView('plan')
      Object.assign(camera, { x: rx + 3.5, z: rz + 3, span: 10, a: -0.785, p: 0.68 })
      bounds()
      render()

      let commitCalls = 0
      const origCommit = savingCommitBuildings
      savingCommitBuildings = (...args) => {
        commitCalls++
        return origCommit(...args)
      }

      const roundTripOk = () => {
        const txt = worldText()
        const read = worldIn(txt)
        return Boolean(read && JSON.stringify(read.buildings) === JSON.stringify(worldBuildings))
      }

      let rtFailures = 0
      const checkRt = () => {
        if (!roundTripOk()) rtFailures++
      }

      // Place: 2-cell floor (double_bed), 1-cell table (tavern_table), tabletop (clutter_candle),
      // wall standing (hearth), wall hanging (wall_lantern), curtain on window (window_curtains), flat rug (round_rug).
      const cl = () => roomPlan().clusters[0]
      const ops = [
        () => furnPlaceFloorOrWall(cl(), 'double_bed', 2, 2, 0),
        () => furnPlaceFloorOrWall(cl(), 'tavern_table', 5, 3, 0),
        () => furnPlaceOnTop(cl(), 1, 0, 'clutter_candle', 0),
        () => furnPlaceFloorOrWall(cl(), 'hearth', 3, 0, 0),
        () => furnPlaceFloorOrWall(cl(), 'wall_lantern', 4, 0, 0),
        () => furnPlaceFloorOrWall(cl(), 'window_curtains', 1, 0, 0),
        () => furnPlaceFloorOrWall(cl(), 'round_rug', 3, 4, 0),
      ]
      const opResults = []
      for (const fn of ops) {
        opResults.push(fn().ok)
        checkRt()
      }

      // Move and turn the placed double_bed via furnNudge & furnTurnSelected, and verify every offered move/turn works!
      const findIdx = (pieceId) => worldBuildings[0].storeys[0].things.findIndex((t) => t.piece === pieceId)
      furn.chosen = { bIdx: 0, tIdx: findIdx('double_bed'), onIdx: -1 }
      const entry0 = furnChosenEntry()
      const offeredMoves = ARROWS.filter(([, dx, dy]) => furnMoveTarget(entry0, dx, dy) !== null)
      let moveWorked = false
      if (offeredMoves.length) {
        const beforeAt = JSON.stringify(worldBuildings[0].storeys[0].things[findIdx('double_bed')].at)
        furnNudge(offeredMoves[0][1], offeredMoves[0][2])
        moveWorked = JSON.stringify(worldBuildings[0].storeys[0].things[findIdx('double_bed')].at) !== beforeAt
        checkRt()
      }
      const nextF = furnNextFacing(furnChosenEntry())
      let turnWorked = false
      if (nextF) {
        const beforeF = worldBuildings[0].storeys[0].things[findIdx('double_bed')].facing
        furnTurnSelected()
        turnWorked = worldBuildings[0].storeys[0].things[findIdx('double_bed')].facing !== beforeF
        checkRt()
      }

      // Check placed = drawn (pixel diff) = picked (furnThingAt) = walked around (blocks vs flat) = cleared away.
      render()
      const cw = canvas.width
      const ch = canvas.height
      const dpr = cw / canvas.clientWidth
      const readPx = () => {
        render()
        const buf = new Uint8Array(cw * ch * 4)
        gl.readPixels(0, 0, cw, ch, gl.RGBA, gl.UNSIGNED_BYTE, buf)
        return buf
      }
      const pxWith = readPx()
      const tblIdx = findIdx('tavern_table')
      const tableBox = furnBox(worldBuildings[0].storeys[0].things[tblIdx])
      const tableMid = furnProject3(cl(), [
        (tableBox[0] + tableBox[3]) / 2,
        (tableBox[1] + tableBox[4]) / 2,
        (tableBox[2] + tableBox[5]) / 2,
      ])
      const hitKey = (h) => (h ? { bIdx: h.bIdx, tIdx: h.tIdx, onIdx: h.onIdx } : null)
      const pickedTable = hitKey(furnHitsAt(tableMid[0], tableMid[1])[0])
      const candleBox = furnBox(
        worldBuildings[0].storeys[0].things[tblIdx],
        worldBuildings[0].storeys[0].things[tblIdx].on[0],
      )
      const candleMid = furnProject3(cl(), [
        (candleBox[0] + candleBox[3]) / 2,
        (candleBox[1] + candleBox[4]) / 2,
        (candleBox[2] + candleBox[5]) / 2,
      ])
      const pickedCandle = hitKey(furnHitsAt(candleMid[0], candleMid[1])[0])

      // Walking check: double_bed (blocks=true) blocks all its occupied cells; round_rug (blocks=false) is walkable!
      const bedThing = worldBuildings[0].storeys[0].things[findIdx('double_bed')]
      const bedCells = pieceCells(catalogPieces.get('double_bed'), bedThing.at, bedThing.facing)
      const bedBlocked = bedCells.every(([lx, lz]) => !walkable(cell(rx + lx, rz + lz)))
      const rugWalkable = walkable(cell(rx + 3, rz + 4))

      // Remove tabletop item then table -> verify pixels change (it really was drawn!) and cleared away cleanly.
      furn.chosen = { bIdx: 0, tIdx: tblIdx, onIdx: 0 }
      furnRemoveSelected()
      checkRt()
      furn.chosen = { bIdx: 0, tIdx: findIdx('tavern_table'), onIdx: -1 }
      furnRemoveSelected()
      checkRt()
      const pxWithoutTable = readPx()
      let changedPixels = 0
      const [u0, v0, u1, v1] = furnScreenBox(cl(), tableBox)
      const x0 = Math.max(0, Math.floor(u0 * dpr))
      const x1 = Math.min(cw - 1, Math.ceil(u1 * dpr))
      const y0 = Math.max(0, Math.floor((canvas.clientHeight - v1) * dpr))
      const y1 = Math.min(ch - 1, Math.ceil((canvas.clientHeight - v0) * dpr))
      for (let py = y0; py <= y1; py++) {
        for (let px = x0; px <= x1; px++) {
          const k = (py * cw + px) * 4
          const diff =
            Math.abs(pxWith[k] - pxWithoutTable[k]) +
            Math.abs(pxWith[k + 1] - pxWithoutTable[k + 1]) +
            Math.abs(pxWith[k + 2] - pxWithoutTable[k + 2])
          if (diff > 30) changedPixels++
        }
      }

      // Undo restores table & candle cleanly.
      historyStep(true)
      historyStep(true)
      const restoredTable = worldBuildings[0].storeys[0].things.some(
        (t) => t.piece === 'tavern_table' && t.on?.[0]?.piece === 'clutter_candle',
      )
      checkRt()

      savingCommitBuildings = origCommit
      return {
        allCount: allPieces.length,
        offeredCount: offered.length,
        excludedCount: excluded,
        pickerCount: picker.length,
        removedCount,
        addedCount,
        geoErrors,
        opResults,
        commitCalls,
        rtFailures,
        moveWorked,
        turnWorked,
        pickedTable,
        pickedCandle,
        tblIdx,
        bedBlocked,
        rugWalkable,
        changedPixels,
        restoredTable,
      }
    }, BUILDING_ANSWERS.cases)

    expect(result.allCount).toBe(231)
    expect(result.offeredCount).toBe(183)
    expect(result.excludedCount).toBe(48)
    expect(result.pickerCount).toBe(180)
    expect(result.removedCount).toBe(182)
    expect(result.addedCount).toBe(184)
    expect(result.geoErrors).toBe(0)
    expect(result.opResults.every(Boolean)).toBe(true)
    expect(result.moveWorked).toBe(true)
    expect(result.turnWorked).toBe(true)
    expect(result.commitCalls).toBe(11)
    expect(result.rtFailures).toBe(0)
    expect(result.pickedTable).toEqual({ bIdx: 0, tIdx: result.tblIdx, onIdx: -1 })
    expect(result.pickedCandle).toEqual({ bIdx: 0, tIdx: result.tblIdx, onIdx: 0 })
    expect(result.bedBlocked).toBe(true)
    expect(result.rugWalkable).toBe(true)
    expect(result.changedPixels).toBeGreaterThan(80)
    expect(result.restoredTable).toBe(true)
  })

  test('condition 3: refusals only for 3-2 reasons in 10-year-old Japanese sentences + 32KB work & world limits', async ({
    page,
  }) => {
    const v = visitor(page, false)
    await v.open(ROOM_BUILD_URL)
    await waitForKit(page)

    const out = await page.evaluate(() => {
      const rx = 740
      const rz = 740
      const lvl = baseHeights[corner(rx, rz)]
      for (let z = rz - 2; z <= rz + 8; z++) {
        for (let x = rx - 2; x <= rx + 8; x++) {
          writeHeight(corner(x, z), lvl)
          setCell(cell(x, z), 0)
        }
      }
      savingReplaceBuildings([
        {
          at: [rx, rz],
          use: 'inn',
          storeys: [
            {
              rows: ['#w###', '#.#.#', '#...#', '#..d#'],
              things: [
                {
                  piece: 'tavern_table',
                  at: [1, 2],
                  facing: 'south',
                  on: [{ piece: 'clutter_candle', top: 0, facing: 'south' }],
                },
                { piece: 'nightstand', at: [2, 2], facing: 'south' },
              ],
            },
          ],
        },
      ])
      const cl = roomPlan().clusters[0]
      const messages = {
        outside_floor: furnPlaceFloorOrWall(cl, 'bed', -1, 0, 0),
        collision: furnPlaceFloorOrWall(cl, 'bed', 1, 2, 0),
        across_wall: furnPlaceFloorOrWall(cl, 'double_bed', 1, 1, 0),
        needs_wall: furnPlaceFloorOrWall(cl, 'hearth', 2, 2, 0),
        curtain_needs_window: furnPlaceFloorOrWall(cl, 'window_curtains', 2, 0, 0),
        on_door: furnPlaceFloorOrWall(cl, 'hearth', 3, 3, 2),
        on_window: furnPlaceFloorOrWall(cl, 'hearth', 1, 0, 0),
        top_occupied: furnPlaceOnTop(cl, 0, 0, 'clutter_books', 0),
      }
      // Find a real top_overhang pair from the catalog (small top + large tabletop piece).
      const topPieces = furnPickerPieces().filter((r) => r.mount === 'top')
      const carriers = furnPickerPieces().filter(
        (r) => r.mount === 'floor' && Array.isArray(r.tops) && r.tops.length > 0,
      )
      let overhang = null
      for (const cRow of carriers) {
        const testB = {
          at: [rx, rz],
          use: 'inn',
          storeys: [
            { rows: ['#####', '#...#', '#...#', '##d##'], things: [{ piece: cRow.id, at: [2, 2], facing: 'south' }] },
          ],
        }
        const ctx = { storeys: testB.storeys, walls: [readWalls(testB.storeys[0].rows)], stairs: [] }
        for (const tp of topPieces) {
          const why = placeRefusal(
            ctx,
            { piece: tp.id, top: 0, facing: 'south', onThing: testB.storeys[0].things[0], storey: 0 },
            BuildingCatalog,
          )
          if (why?.refused === 'top_overhang') {
            overhang = { ok: false, refused: why.refused, error: furnRefusalWord(why) }
            break
          }
        }
        if (overhang) break
      }
      messages.top_overhang = overhang

      // All defined refusal words must be clean 10-year-old Japanese (no ASCII code/identifiers).
      const allRefusalWords = Object.values(FURN_REFUSAL_WORDS)

      // 32,768-byte work limit & world byte limit
      const bigThings = []
      for (let i = 0; i < 650; i++)
        bigThings.push({ piece: 'clutter_candle', at: [i % 14, Math.floor(i / 14) % 14], facing: 'south' })
      const oversizedBuilding = {
        at: [0, 0],
        use: 'inn',
        storeys: [{ rows: Array.from({ length: 16 }, () => '.'.repeat(16)), things: bigThings }],
      }
      const fitsWork = buildingRequestBytes(oversizedBuilding, BuildingCatalog).fits
      const workMsg = savingMarkErrorMsg('bytes')
      const worldMsg = savingMarkErrorMsg('world_bytes')
      return { messages, allRefusalWords, fitsWork, workMsg, worldMsg }
    })

    for (const [key, res] of Object.entries(out.messages)) {
      expect(res, key).not.toBeNull()
      expect(res.ok, key).toBe(false)
      expect(res.error, key).not.toMatch(/[A-Za-z_]|undefined|null/)
      expect(res.error.length, key).toBeGreaterThan(4)
    }
    for (const w of out.allRefusalWords) {
      expect(w).not.toMatch(/[A-Za-z_]|undefined|null/)
    }
    expect(out.fitsWork).toBe(false)
    expect(out.workMsg).not.toMatch(/[A-Za-z_]/)
    expect(out.worldMsg).not.toMatch(/[A-Za-z_]/)
  })

  test.describe('phone upright 390x664: conditions 4, 5, 6, 7, 12', () => {
    test.use({ viewport: { width: 390, height: 664 }, hasTouch: true, isMobile: true })

    test('3-press placement, tab/scroll memory, zero white tiles, 16 kinds, scroll never chooses, hand rotation & selective arrows', async ({
      page,
    }) => {
      test.setTimeout(90_000)
      const v = visitor(page, true)
      await v.open(ROOM_BUILD_URL)
      await waitForKit(page)

      // Condition 4: 3 presses from open page: 道具 -> picture tile -> floor cell (no confirm).
      const beforeCount = await page.evaluate(() => worldBuildings[0].storeys[0].things.length)
      await v.hit(page.locator('#toolsOpen')) // Press 1
      await expect(page.locator('#furnSheet')).toBeVisible()

      // Condition 5 (3-3 #5) & Condition 6 & 12: zero white empty tiles immediately on open, 16 tabs in 2 rows, >= 44px, zero visible text on tiles/tabs.
      const sheetAudit = await page.evaluate(() => {
        const sheet = $('furnSheet').getBoundingClientRect()
        const tabs = [...$('furnTabs').querySelectorAll('button')]
        const tabRects = tabs.map((b) => b.getBoundingClientRect())
        const tabMinSide = Math.min(...tabRects.map((r) => Math.min(r.width, r.height)))
        const tabRows = new Set(tabRects.map((r) => Math.round(r.top))).size
        const tabTexts = tabs.map((b) => b.textContent.trim()).filter(Boolean)
        const tiles = [...$('furnBody').querySelectorAll('button.tile')]
        const tileMinSide = Math.min(
          ...tiles.map((b) => Math.min(b.getBoundingClientRect().width, b.getBoundingClientRect().height)),
        )
        const tileTexts = tiles.map((b) => b.textContent.trim()).filter(Boolean)
        let blankTiles = 0
        for (const tile of tiles) {
          const c = tile.querySelector('canvas')
          const data = c.getContext('2d').getImageData(0, 0, c.width, c.height).data
          let alpha = 0
          for (let i = 3; i < data.length; i += 4) if (data[i] > 16) alpha++
          if (alpha < 20) blankTiles++
        }
        const header = document.querySelector('header').getBoundingClientRect()
        const hand = $('hand').getBoundingClientRect()
        const overlapsHeader = sheet.top < header.bottom - 0.5
        const overlapsHand = sheet.bottom > hand.top + 0.5
        return {
          tabCount: tabs.length,
          tabRows,
          tabMinSide,
          tabTexts,
          tileCount: tiles.length,
          tileMinSide,
          tileTexts,
          blankTiles,
          overlapsHeader,
          overlapsHand,
          sheetFitsWidth: sheet.left >= -1 && sheet.right <= innerWidth + 1,
        }
      })
      expect(sheetAudit.tabCount).toBe(16)
      expect(sheetAudit.tabRows).toBe(2)
      expect(sheetAudit.tabMinSide).toBeGreaterThanOrEqual(43.9)
      expect(sheetAudit.tabTexts).toEqual([])
      expect(sheetAudit.tileCount).toBeGreaterThan(0)
      expect(sheetAudit.tileMinSide).toBeGreaterThanOrEqual(43.9)
      expect(sheetAudit.tileTexts).toEqual([])
      expect(sheetAudit.blankTiles).toBe(0)
      expect(sheetAudit.overlapsHeader).toBe(false)
      expect(sheetAudit.overlapsHand).toBe(false)
      expect(sheetAudit.sheetFitsWidth).toBe(true)

      // Condition 6: scrolling the list with real touch drag never chooses a piece.
      const touch = await fingers(page)
      const tableTab = page.locator('#furnTabs button[data-kind="table"]')
      await v.hit(tableTab)
      const bodyBox = await page.locator('#furnBody').boundingBox()
      await touch.drag(
        [bodyBox.x + bodyBox.width / 2, bodyBox.y + bodyBox.height - 20],
        [bodyBox.x + bodyBox.width / 2, bodyBox.y + 15],
        8,
      )
      await expect(page.locator('#furnSheet')).toBeVisible()
      expect(await page.evaluate(() => furn.hand)).toBeNull()

      // Condition 6 (M09): finger slip (> 10 px) on a SHORT non-scrolling list (<= 4 pieces, 1 row, zero scroll event!) also never chooses!
      const shortKind = await page.evaluate(() => {
        const counts = new Map()
        for (const r of furnPickerPieces()) counts.set(r.kind, (counts.get(r.kind) ?? 0) + 1)
        return [...counts].find(([, n]) => n > 0 && n <= 4)?.[0]
      })
      expect(shortKind).toBeTruthy()
      await v.hit(page.locator(`#furnTabs button[data-kind="${shortKind}"]`))
      const shortTab = await page.evaluate(() => {
        const b = $('furnBody')
        return { scrollH: b.scrollHeight, clientH: b.clientHeight }
      })
      expect(shortTab.scrollH).toBeLessThanOrEqual(shortTab.clientH + 1)
      const firstTileBox = await page.locator('#furnBody button.tile').first().boundingBox()
      // A 13 px slip stays inside the same 80x84 tile so the browser fires click unless furn.scrolled (>10 px) cancels it!
      await page.mouse.move(firstTileBox.x + 12, firstTileBox.y + 12)
      await page.mouse.down()
      await page.mouse.move(firstTileBox.x + 25, firstTileBox.y + 14, { steps: 4 })
      await page.mouse.up()
      await expect(page.locator('#furnSheet')).toBeVisible()
      expect(await page.evaluate(() => furn.hand)).toBeNull()

      // Switch back to bed tab to complete the 3-press test (wait: reopen cleanly for exact 3-press count!).
      await v.hit(page.locator('#furnTabs button[data-kind="bed"]'))
      await v.hit(page.locator('#furnBody button[data-piece="bed"]')) // Press 2 (closes sheet!)
      await expect(page.locator('#furnSheet')).toBeHidden()
      await expect(page.locator('#instruction')).toContainText('ベッド')
      // Condition 12: #held shows only picture (no visible text).
      expect(await page.locator('#held').textContent()).toBe('')

      // Condition 7: pressing #held turns the held piece 90 degrees and changes its picture.
      const snapHeld = () =>
        page.evaluate(() => {
          const c = $('held').querySelector('canvas')
          return [furn.hand.facing, c.toDataURL()]
        })
      const [f0, img0] = await snapHeld()
      await v.hit(page.locator('#held'))
      const [f1, img1] = await snapHeld()
      expect(f1).toBe((f0 + 1) % 4)
      expect(img1).not.toBe(img0)

      // Press 3: tap an open floor cell inside the inn -> bed placed in 3 presses!
      const openCell = await page.evaluate(() => {
        const cl = roomPlan().clusters[0]
        return cell(cl.minX + 2, cl.minZ + 2)
      })
      await v.pressCell(openCell)
      expect(await page.evaluate(() => worldBuildings[0].storeys[0].things.length)).toBe(beforeCount + 1)

      // Condition 4: reopen sheet -> remembers tab and scroll position!
      await v.hit(page.locator('#toolsOpen'))
      await v.hit(page.locator('#furnTabs button[data-kind="storage"]'))
      await page.evaluate(() => {
        $('furnBody').scrollTop = 90
      })
      const savedScroll = await page.evaluate(() => $('furnBody').scrollTop)
      expect(savedScroll).toBeGreaterThan(20)
      await v.hit(page.locator('#furnBody button.tile').nth(8))
      await expect(page.locator('#furnSheet')).toBeHidden()
      await v.hit(page.locator('#toolsOpen'))
      const reopened = await page.evaluate(() => ({ tab: furn.tab, scroll: $('furnBody').scrollTop }))
      expect(reopened.tab).toBe('storage')
      expect(reopened.scroll).toBe(savedScroll)
      await v.hit(page.locator('#toolsOpen'))

      // Condition 7: selective arrows & turn/remove buttons only appear when valid.
      // Select a wall piece on a single-wall cell (hearth at [8,3] facing west on east wall) -> turn must be hidden (only 1 wall on that cell), blocked arrows hidden!
      const selAudit = await page.evaluate(() => {
        const cl = roomPlan().clusters[0]
        const hearthIdx = cl.building.storeys[0].things.findIndex((t) => t.piece === 'hearth')
        furnLookRound()
        furn.chosen = { bIdx: 0, tIdx: hearthIdx, onIdx: -1 }
        furn.focus = 'chosen'
        drawDock()
        const visibleArrows = ARROWS.filter(([id]) => !$(id).hidden).map(([id]) => id)
        const turnHidden = $('furnTurn').hidden
        const removeHidden = $('furnRemove').hidden
        // Also place a tabletop item and select it -> all 4 arrows hidden, turn & remove visible!
        const tblIdx = cl.building.storeys[0].things.findIndex((t) => t.piece === 'tavern_table')
        furnPlaceOnTop(cl, tblIdx, 0, 'clutter_candle', 0)
        furn.chosen = { bIdx: 0, tIdx: tblIdx, onIdx: 0 }
        furn.focus = 'chosen'
        drawDock()
        const topArrows = ARROWS.filter(([id]) => !$(id).hidden).map(([id]) => id)
        const topTurnHidden = $('furnTurn').hidden
        const topRemoveHidden = $('furnRemove').hidden
        return { visibleArrows, turnHidden, removeHidden, topArrows, topTurnHidden, topRemoveHidden }
      })
      expect(selAudit.visibleArrows.length).toBeLessThan(4)
      expect(selAudit.turnHidden).toBe(true)
      expect(selAudit.removeHidden).toBe(false)
      expect(selAudit.topArrows).toEqual([])
      expect(selAudit.topTurnHidden).toBe(false)
      expect(selAudit.topRemoveHidden).toBe(false)
      // Verify #furnTurn and #furnRemove are genuinely CSS-visible and >= 44px on screen (not hidden by CSS specificity).
      await expect(page.locator('#furnTurn')).toBeVisible()
      await expect(page.locator('#furnRemove')).toBeVisible()
      const turnBox = await page.locator('#furnTurn').boundingBox()
      const remBox = await page.locator('#furnRemove').boundingBox()
      expect(Math.min(turnBox.width, turnBox.height)).toBeGreaterThanOrEqual(43.9)
      expect(Math.min(remBox.width, remBox.height)).toBeGreaterThanOrEqual(43.9)
    })

    test('condition 5 (3-3 #7): 16x16 room keeps working spot visible beside open sheet without zooming out', async ({
      page,
    }) => {
      const v = visitor(page, true)
      await v.open(ROOM_SANDBOX_URL)
      await waitForKit(page)
      const check = await page.evaluate(() => {
        const rx = 740
        const rz = 740
        const lvl = baseHeights[corner(rx, rz)]
        for (let z = rz - 2; z <= rz + 17; z++) {
          for (let x = rx - 2; x <= rx + 17; x++) {
            writeHeight(corner(x, z), lvl)
            setCell(cell(x, z), 0)
          }
        }
        const rows = Array.from({ length: 16 }, (_row, z) =>
          Array.from({ length: 16 }, (_col, x) =>
            z === 0 || z === 15 || x === 0 || x === 15 ? (z === 15 && x === 8 ? 'd' : '#') : '.',
          ).join(''),
        )
        setEditing(true)
        setMode('build')
        savingReplaceBuildings([{ at: [rx, rz], use: 'inn', storeys: [{ rows, things: [] }] }])
        const cl = roomPlan().clusters[0]
        furnPlaceFloorOrWall(cl, 'bed', 12, 12, 0)
        Object.assign(camera, { x: rx + 12.5, z: rz + 12.5, span: 7.5, a: -0.785, p: 0.68 })
        bounds()
        render()
        const spanBefore = camera.span
        openSheet('tools')
        render()
        const spanAfter = camera.span
        const sheetRect = $('furnSheet').getBoundingClientRect()
        const [u, w] = project(rx + 12.5, rz + 12.5, elevation(rx + 12.5, rz + 12.5) + ROOM_FLOOR_H + 0.3)
        return {
          spanBefore,
          spanAfter,
          spotAboveSheet: w < sheetRect.top,
          spotInWidth: u >= 0 && u <= innerWidth,
        }
      })
      expect(check.spanAfter).toBeCloseTo(check.spanBefore, 2)
      expect(check.spotAboveSheet).toBe(true)
      expect(check.spotInWidth).toBe(true)
    })

    test('condition 8: real-press phone furnishing of 10 pieces (2 on tables, 2 on walls, 3 turned, 1 undone)', async ({
      page,
    }) => {
      test.setTimeout(120_000)
      const v = visitor(page, true)
      await v.open(ROOM_SANDBOX_URL)
      await waitForKit(page)

      // Set up an empty 7x6 furnished-ready room so we measure pure furnishing presses!
      const roomOrigin = await page.evaluate(() => {
        const rx = 740
        const rz = 740
        const lvl = baseHeights[corner(rx, rz)]
        for (let z = rz - 2; z <= rz + 8; z++) {
          for (let x = rx - 2; x <= rx + 9; x++) {
            writeHeight(corner(x, z), lvl)
            setCell(cell(x, z), 0)
          }
        }
        setEditing(true)
        setMode('build')
        savingReplaceBuildings([
          {
            at: [rx, rz],
            use: 'inn',
            storeys: [{ rows: ['#w###w#', '#.....#', '#.....#', '#.....#', '#.....#', '###d###'], things: [] }],
          },
        ])
        past.length = future.length = 0
        Object.assign(camera, { x: rx + 3.5, z: rz + 3, span: 10, a: -0.785, p: 0.68 })
        bounds()
        render()
        return [rx, rz]
      })
      const [rx, rz] = roomOrigin
      const pressLog = []
      const tapBtn = async (label, locator) => {
        await v.hit(locator)
        pressLog.push(label)
      }
      const chooseFromSheet = async (kind, pieceId) => {
        await tapBtn('道具', page.locator('#toolsOpen'))
        const needTab = await page.evaluate((k) => furn.tab !== k, kind)
        if (needTab) await tapBtn('tab:' + kind, page.locator(`#furnTabs button[data-kind="${kind}"]`))
        const tile = page.locator(`#furnBody button[data-piece="${pieceId}"]`)
        await tile.scrollIntoViewIfNeeded()
        await tapBtn('piece:' + pieceId, tile)
      }
      const tapRoomSpot = async (lx, lz, yOff = 0.15, label = '') => {
        const [u, w] = await page.evaluate(
          ([x, z, y]) => {
            const c = cell(x, z)
            return project(x + 0.5, z + 0.5, centerStep(c) * zoomY + ROOM_FLOOR_H + y)
          },
          [rx + lx, rz + lz, yOff],
        )
        await v.pressAt(u, w)
        pressLog.push(label || `cell:${lx},${lz}`)
      }
      const tapTopSpot = async (pieceIdx, label) => {
        const [u, w] = await page.evaluate((idx) => {
          const cl = roomPlan().clusters[0]
          const th = cl.building.storeys[0].things[idx]
          return furnProject3(cl, furnOrigin(th, { top: 0 }))
        }, pieceIdx)
        await v.pressAt(u, w)
        pressLog.push(label)
      }

      // 1. bed (turned once)
      await chooseFromSheet('bed', 'bed')
      await tapBtn('turn-hand', page.locator('#held'))
      await tapRoomSpot(1, 1, 0.15, 'place:bed')
      // 2. tavern_table #1
      await chooseFromSheet('table', 'tavern_table')
      await tapRoomSpot(3, 2, 0.15, 'place:tavern_table#1')
      // 3. tavern_table #2 (same held piece, 1 tap!)
      await tapRoomSpot(5, 2, 0.15, 'place:tavern_table#2')
      // 4. wood_chair (turned once)
      await chooseFromSheet('seat', 'wood_chair')
      await tapBtn('turn-hand', page.locator('#held'))
      await tapRoomSpot(3, 3, 0.15, 'place:wood_chair')
      // 5. round_rug
      await chooseFromSheet('rug', 'round_rug')
      await tapRoomSpot(4, 3, 0.05, 'place:round_rug')
      // 6. mistake placement -> undo with 1つもどす!
      await chooseFromSheet('goods', 'cargo_crate')
      await tapRoomSpot(2, 3, 0.15, 'place:mistake_crate')
      await tapBtn('undo', page.locator('#undo'))
      // 6 (real). writing_desk (turned once)
      await chooseFromSheet('table', 'writing_desk')
      await tapBtn('turn-hand', page.locator('#held'))
      await tapRoomSpot(5, 1, 0.15, 'place:writing_desk')
      // 7. wall #1: hearth on north wall [3, 0]
      await chooseFromSheet('fire', 'hearth')
      await tapRoomSpot(3, 0, 0.4, 'place:wall_hearth')
      // 8. wall #2: wall_lantern on north wall [4, 0]
      await chooseFromSheet('light', 'wall_lantern')
      await tapRoomSpot(4, 0, 0.65, 'place:wall_lantern')
      // 9. top #1: clutter_candle on tavern_table #1 (idx 1)
      await chooseFromSheet('tabletop', 'clutter_candle')
      await tapTopSpot(1, 'place:top_candle')
      // 10. top #2: clutter_books on tavern_table #2 (idx 2)
      await chooseFromSheet('tabletop', 'clutter_books')
      await tapTopSpot(2, 'place:top_books')

      const finalState = await page.evaluate(() => {
        const things = worldBuildings[0].storeys[0].things
        const tops = things.flatMap((t) => t.on ?? [])
        const wallCount = things.filter((t) => catalogPieces.get(t.piece)?.mount === 'wall').length
        const hasCrate = things.some((t) => t.piece === 'cargo_crate')
        return {
          totalPieces: things.length + tops.length,
          floorAndWall: things.length,
          topsCount: tops.length,
          wallCount,
          hasCrate,
        }
      })

      test.info().annotations.push({
        type: 'condition-8',
        description: `10 pieces furnished in ${pressLog.length} total real presses (including 3 turns + 1 mistake + 1 undo): ${pressLog.join(' -> ')}`,
      })
      expect(finalState.totalPieces).toBe(10)
      expect(finalState.topsCount).toBe(2)
      expect(finalState.wallCount).toBe(2)
      expect(finalState.hasCrate).toBe(false)
      expect(pressLog.length).toBeLessThanOrEqual(45)
    })
  })

  test.describe('phone narrow 320x568 and sideways 844x390: conditions 5 & 6', () => {
    test('narrow 320x568: overflow shows › button and reaches every kind in <= 2 presses', async ({ browser }) => {
      const ctx = await browser.newContext({ viewport: { width: 320, height: 568 }, hasTouch: true, isMobile: true })
      const page = await ctx.newPage()
      const v = visitor(page, true)
      await v.open(ROOM_BUILD_URL)
      await waitForKit(page)
      await v.hit(page.locator('#toolsOpen'))
      const narrow = await page.evaluate(() => {
        const more = $('furnTabsMore')
        const tabs = [...$('furnTabs').querySelectorAll('button')]
        const box = $('furnTabs').getBoundingClientRect()
        const visibleIn = () =>
          tabs.filter((b) => {
            const r = b.getBoundingClientRect()
            return r.left >= box.left - 1 && r.right <= box.right + 1
          })
        const firstSeen = new Set(visibleIn().map((b) => b.dataset.kind))
        const moreVisible = !more.hidden
        if (moreVisible) more.click()
        const secondSeen = new Set([...firstSeen, ...visibleIn().map((b) => b.dataset.kind)])
        return {
          total: tabs.length,
          moreVisible,
          firstCount: firstSeen.size,
          afterOneMore: secondSeen.size,
        }
      })
      expect(narrow.total).toBe(16)
      expect(narrow.moreVisible).toBe(true)
      expect(narrow.afterOneMore).toBe(16)
      await ctx.close()
    })

    test('sideways 844x390: sheet at right with 3-col tabs on left, all >= 44px, zero blank tiles', async ({
      browser,
    }) => {
      const ctx = await browser.newContext({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true })
      const page = await ctx.newPage()
      const v = visitor(page, true)
      await v.open(ROOM_BUILD_URL)
      await waitForKit(page)
      await v.hit(page.locator('#toolsOpen'))
      const side = await page.evaluate(() => {
        const sheet = $('furnSheet').getBoundingClientRect()
        const tabs = [...$('furnTabs').querySelectorAll('button')]
        const cols = new Set(tabs.map((b) => Math.round(b.getBoundingClientRect().left))).size
        const minTab = Math.min(
          ...tabs.map((b) => Math.min(b.getBoundingClientRect().width, b.getBoundingClientRect().height)),
        )
        const tiles = [...$('furnBody').querySelectorAll('button.tile')]
        let blank = 0
        for (const t of tiles) {
          const c = t.querySelector('canvas')
          const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data
          let a = 0
          for (let i = 3; i < d.length; i += 4) if (d[i] > 16) a++
          if (a < 20) blank++
        }
        const undoRect = $('undo').getBoundingClientRect()
        return {
          rightAligned: sheet.right <= undoRect.left + 2 && sheet.left > innerWidth * 0.35,
          tabCount: tabs.length,
          cols,
          minTab,
          blank,
        }
      })
      expect(side.rightAligned).toBe(true)
      expect(side.tabCount).toBe(16)
      expect(side.cols).toBe(3)
      expect(side.minTab).toBeGreaterThanOrEqual(43.9)
      expect(side.blank).toBe(0)
      await ctx.close()
    })
  })

  test('conditions 9, 10, 11: all 16 hanging pieces hide on cut walls, nothing sticks through, goals+play, wall-edit undo', async ({
    page,
  }) => {
    test.setTimeout(90_000)
    const v = visitor(page, false)
    await v.open(ROOM_SANDBOX_URL)
    await waitForKit(page)

    const report = await page.evaluate(() => {
      const rx = 740
      const rz = 740
      const lvl = baseHeights[corner(rx, rz)]
      for (let z = rz - 2; z <= rz + 8; z++) {
        for (let x = rx - 2; x <= rx + 8; x++) {
          writeHeight(corner(x, z), lvl)
          setCell(cell(x, z), 0)
        }
      }
      setEditing(true)
      setMode('build')
      buildingView('plan')

      // Condition 9: test ALL 16 hanging wall pieces on south cut wall (facing north = south backing wall is cut low when camera.a = -0.785).
      const hangingRows = BuildingCatalog.furniture.pieces.filter((r) => r.mount === 'wall' && r.box.min[1] > 0)
      let hiddenFailures = 0
      let pickFailures = 0
      let protrudeFailures = 0

      Object.assign(camera, { x: rx + 2.5, z: rz + 2.5, span: 9, a: -0.785, p: 0.68 })
      bounds()
      for (const hRow of hangingRows) {
        const isCurtain = hRow.id === 'window_curtains'
        const southRow = isCurtain ? '##w##' : '#####'
        savingReplaceBuildings([
          {
            at: [rx, rz],
            use: 'inn',
            storeys: [
              {
                rows: ['#####', '#...#', '#...#', southRow],
                things: [{ piece: hRow.id, at: [2, 3], facing: 'north' }],
              },
            ],
          },
        ])
        render()
        const cl = roomPlan().clusters[0]
        const th = cl.building.storeys[0].things[0]
        if (!furnThingHidden(cl, th, true)) hiddenFailures++
        const box = furnBox(th)
        const mid = furnProject3(cl, [(box[0] + box[3]) / 2, (box[1] + box[4]) / 2, (box[2] + box[5]) / 2])
        if (furnHitsAt(mid[0], mid[1]).length > 0) pickFailures++
        // Check on visible north wall (facing south): must not protrude outside building north face (z >= WALL_THICKNESS_IN).
        const northRow = isCurtain ? '##w##' : '#####'
        savingReplaceBuildings([
          {
            at: [rx, rz],
            use: 'inn',
            storeys: [
              {
                rows: [northRow, '#...#', '#...#', '##d##'],
                things: [{ piece: hRow.id, at: [2, 0], facing: 'south' }],
              },
            ],
          },
        ])
        const box2 = furnBox(roomPlan().clusters[0].building.storeys[0].things[0])
        if (box2[2] < WALL_THICKNESS_IN - 1e-4) protrudeFailures++
      }

      // Condition 10: goals include tabletop items; unreachable behind wall is refused; reachable succeeds.
      savingReplaceBuildings([
        {
          at: [rx, rz],
          use: 'inn',
          storeys: [
            {
              rows: ['#####', '#.#.#', '#####', '#.d.#'],
              things: [
                {
                  piece: 'tavern_table',
                  at: [1, 1],
                  facing: 'south',
                  on: [{ piece: 'clutter_candle', top: 0, facing: 'south' }],
                },
                { piece: 'bed', at: [3, 1], facing: 'south' },
              ],
            },
          ],
        },
      ])
      const b10 = worldBuildings[0]
      const presentGoals = savingPresentGoals(b10)
      const reach10 = reachBuilding(b10, BuildingCatalog)
      const candleReachableBehindWall = reach10.goalReached('clutter_candle')
      const bedReachableBehindWall = reach10.goalReached('bed')
      // Open the interior wall -> candle becomes reachable!
      const b10Open = structuredClone(b10)
      b10Open.storeys[0].rows = ['#####', '#...#', '#...#', '#.d.#']
      const reach10Open = reachBuilding(b10Open, BuildingCatalog)
      const candleReachableOpen = reach10Open.goalReached('clutter_candle')

      // Condition 11: editing a wall supporting hanging/standing furniture removes invalid pieces in 1 step,
      // reports exact removed count, and 1 undo restores walls + furniture + tabletops identically.
      savingReplaceBuildings([
        {
          at: [rx, rz],
          use: 'inn',
          storeys: [
            {
              rows: ['#####', '#...#', '#...#', '##d##'],
              things: [
                { piece: 'hearth', at: [2, 0], facing: 'south' },
                {
                  piece: 'tavern_table',
                  at: [2, 1],
                  facing: 'south',
                  on: [{ piece: 'clutter_candle', top: 0, facing: 'south' }],
                },
              ],
            },
          ],
        },
      ])
      past.length = future.length = 0
      const beforeUndoSnap = JSON.stringify(worldBuildings)
      // Turn the north wall cell [2,0] into a window -> hearth (cannot stand on window) is removed in 1 step!
      choosePart(WINDOW)
      const editCell = cell(rx + 2, rz)
      beginStroke({ offsetX: 0, offsetY: 0, pointerId: 1, timeStamp: 1000 }, editCell)
      endStroke({ pointerId: 1, type: 'pointerup', timeStamp: 1020 })
      const noticeAfterWallEdit = message
      const hearthGone = !worldBuildings[0].storeys[0].things.some((t) => t.piece === 'hearth')
      historyStep(true)
      const restoredExactly = JSON.stringify(worldBuildings) === beforeUndoSnap

      return {
        hangingCount: hangingRows.length,
        hiddenFailures,
        pickFailures,
        protrudeFailures,
        presentGoals,
        candleReachableBehindWall,
        bedReachableBehindWall,
        candleReachableOpen,
        noticeAfterWallEdit,
        hearthGone,
        restoredExactly,
      }
    })

    expect(report.hangingCount).toBe(16)
    expect(report.hiddenFailures).toBe(0)
    expect(report.pickFailures).toBe(0)
    expect(report.protrudeFailures).toBe(0)
    expect(report.presentGoals).toContain('clutter_candle')
    expect(report.candleReachableBehindWall).toBe(false)
    expect(report.bedReachableBehindWall).toBe(false)
    expect(report.candleReachableOpen).toBe(true)
    expect(report.hearthGone).toBe(true)
    expect(report.noticeAfterWallEdit).toContain('1')
    expect(report.restoredExactly).toBe(true)
  })

  test('condition 13: deferred loading after first paint, kit failure fallback & retry, 4x throttled load stats', async ({
    page,
  }) => {
    test.setTimeout(90_000)
    // 1. Verify kit starts AFTER first render (idle during initial draw AND in the immediate microtask before setTimeout(0)).
    await page.addInitScript(() => {
      window.firstRenderKitState = null
      window.afterFirstDrawMicrotaskState = null
      const origDraw = WebGL2RenderingContext.prototype.drawElements
      WebGL2RenderingContext.prototype.drawElements = function patchedDraw(...args) {
        if (window.firstRenderKitState === null && typeof furnKit !== 'undefined') {
          window.firstRenderKitState = furnKit.state
          queueMicrotask(() => {
            window.afterFirstDrawMicrotaskState = furnKit.state
          })
        }
        return origDraw.apply(this, args)
      }
    })
    const v = visitor(page, false)
    await v.open(ROOM_BUILD_URL)
    await waitForKit(page)
    const deferCheck = await page.evaluate(() => ({
      firstState: window.firstRenderKitState,
      microtaskState: window.afterFirstDrawMicrotaskState,
      readyState: furnKit.state,
      bytes: furnKit.bytes,
      loadMs: furnKit.loadMs,
    }))
    expect(deferCheck.firstState).toBe('idle')
    expect(deferCheck.microtaskState).toBe('idle')
    expect(deferCheck.readyState).toBe('ready')
    expect(deferCheck.bytes).toBeGreaterThan(100_000)

    // 2. Simulate failed kit arrival on a site route -> page stays usable with fallback boxes + clear message + working retry!
    const html = fs.readFileSync(path.join(__dirname, 'Goccha-Room-Build.html'), 'utf8')
    let failOnce = true
    const kitGzBytes = await page.evaluate(() => Array.from(bytes($('kit-furniture').textContent.trim())))
    const externalHtml = html
      .replace('const kitFiles={};', 'const kitFiles={"furniture":"/kit-furniture.json.gz"};')
      .replace('id="kit-furniture"', 'id="kit-furniture-unused"')
    await page.route('https://kit-test.local/', (route) =>
      route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: externalHtml }),
    )
    await page.route('https://kit-test.local/kit-furniture.json.gz', (route) => {
      if (failOnce) {
        failOnce = false
        return route.fulfill({ status: 500, body: 'offline' })
      }
      return route.fulfill({ status: 200, contentType: 'application/gzip', body: Buffer.from(kitGzBytes) })
    })
    await v.open('https://kit-test.local/')
    await page.waitForFunction(() => furnKit.state === 'failed', null, { timeout: 5_000 })
    await v.hit(page.locator('#furnOpen'))
    await expect(page.locator('#furnStatus')).toBeVisible()
    await expect(page.locator('#furnStatusText')).toContainText('読みこめませんでした')
    // Can still place furniture using fallback box while kit failed!
    const placedWhileFailed = await page.evaluate(() => {
      const cl = roomPlan().clusters[0]
      return furnPlaceFloorOrWall(cl, 'bed', 2, 2, 0).ok
    })
    expect(placedWhileFailed).toBe(true)
    // Retry succeeds and hides the error banner!
    await v.hit(page.locator('#furnRetry'))
    await waitForKit(page)
    await expect(page.locator('#furnStatus')).toBeHidden()

    // 3. 4x CPU throttled timing & bytes (3 runs, median & range).
    const cdp = await page.context().newCDPSession(page)
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 })
    const timings = []
    for (let r = 0; r < 3; r++) {
      await v.open(ROOM_BUILD_URL)
      await waitForKit(page)
      timings.push(await page.evaluate(() => ({ ms: Math.round(furnKit.loadMs), bytes: furnKit.bytes })))
    }
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 })
    const sorted = timings.map((t) => t.ms).toSorted((a, b) => a - b)
    test.info().annotations.push({
      type: 'condition-13',
      description: `4x CPU kit load (disk, 3 runs): median=${sorted[1]}ms, range=${sorted[0]}..${sorted[2]}ms, gzBytes=${timings[0].bytes}`,
    })
    expect(sorted[1]).toBeLessThan(8000)
  })

  test('condition 14: 20 furnished houses x 15 pieces = 300 pieces at 4x CPU throttle', async ({ page }) => {
    test.setTimeout(90_000)
    const v = visitor(page, false)
    await v.open(ROOM_SANDBOX_URL)
    await waitForKit(page)

    const setup = await page.evaluate(() => {
      setEditing(true)
      setMode('build')
      buildingView('plan')
      const pieces = [
        'bed',
        'tavern_table',
        'wood_chair',
        'wood_stool',
        'bookshelf',
        'hearth',
        'weapon_barrel',
        'cargo_crate',
        'wardrobe',
        'round_rug',
        'writing_desk',
        'nightstand',
        'workbench',
        'weapon_rack',
        'wall_lantern',
      ]
      const list = []
      const baseX = 720
      const baseZ = 720
      const lvl = baseHeights[corner(baseX, baseZ)]
      for (let z = baseZ - 1; z < baseZ + 32; z++) {
        for (let x = baseX - 1; x < baseX + 40; x++) {
          writeHeight(corner(x, z), lvl)
          setCell(cell(x, z), 0)
        }
      }
      for (let h = 0; h < 20; h++) {
        const hx = baseX + (h % 5) * 7
        const hz = baseZ + Math.floor(h / 5) * 7
        const things = [
          { piece: pieces[0], at: [1, 1], facing: 'south' },
          { piece: pieces[1], at: [3, 1], facing: 'south' },
          { piece: pieces[2], at: [4, 1], facing: 'west' },
          { piece: pieces[3], at: [3, 2], facing: 'north' },
          { piece: pieces[4], at: [2, 0], facing: 'south' },
          { piece: pieces[5], at: [4, 0], facing: 'south' },
          { piece: pieces[6], at: [1, 3], facing: 'south' },
          { piece: pieces[7], at: [2, 3], facing: 'south' },
          { piece: pieces[8], at: [1, 0], facing: 'south' },
          { piece: pieces[9], at: [2, 2], facing: 'south' },
          { piece: pieces[10], at: [4, 3], facing: 'north' },
          { piece: pieces[11], at: [1, 2], facing: 'east' },
          { piece: pieces[12], at: [4, 2], facing: 'west' },
          { piece: pieces[13], at: [0, 1], facing: 'east' },
          { piece: pieces[14], at: [3, 0], facing: 'south' },
        ]
        list.push({
          at: [hx, hz],
          use: 'inn',
          storeys: [{ rows: ['######', '#....#', '#....#', '#....#', '##d###'], things }],
        })
      }
      savingReplaceBuildings(list)
      Object.assign(camera, { x: baseX + 16, z: baseZ + 12, span: 28, a: -0.785, p: 0.68 })
      bounds()
      render()
      return {
        houses: worldBuildings.length,
        pieces: worldBuildings.reduce((s, b) => s + b.storeys[0].things.length, 0),
      }
    })
    expect(setup.houses).toBe(20)
    expect(setup.pieces).toBe(300)

    const cdp = await page.context().newCDPSession(page)
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 })
    const frameTimes = await page.evaluate(async () => {
      const times = []
      for (let i = 0; i < 24; i++) {
        const t0 = performance.now()
        camera.a += 0.08
        render()
        gl.finish()
        times.push(performance.now() - t0)
        await new Promise((r) => requestAnimationFrame(r))
      }
      return times
    })
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 })
    const sorted = frameTimes.toSorted((a, b) => a - b)
    const median = sorted[Math.floor(sorted.length / 2)]
    const longest = sorted.at(-1)
    test.info().annotations.push({
      type: 'condition-14',
      description: `300 pieces (20 houses x 15) at 4x CPU: median=${median.toFixed(1)}ms, longest=${longest.toFixed(1)}ms`,
    })
    expect(median).toBeLessThan(120)
    expect(longest).toBeLessThan(350)
  })

  test('condition 15: switch off keeps main page intact with zero furniture sheet/hooks active', async ({ page }) => {
    const v = visitor(page, false)
    await v.open(MAIN_BUILD_URL)
    const state = await page.evaluate(() => ({
      roomMeasures: ROOM_MEASURES,
      hasFurnSheet: Boolean(document.getElementById('furnSheet')),
      hasFurnOpen: Boolean(document.getElementById('furnOpen')),
      oldBedBtn: Boolean(document.querySelector('#parts [data-part="10"]')),
    }))
    expect(state.roomMeasures).toBe(false)
    expect(state.hasFurnSheet).toBe(false)
    expect(state.hasFurnOpen).toBe(false)
    expect(state.oldBedBtn).toBe(true)
  })

  test('round 2 properties: table-with-item move/turn, 1-step undo, floor paint keeps furniture, row-edit count includes tabletops', async ({
    page,
  }) => {
    test.setTimeout(90_000)
    const v = visitor(page, false)
    await v.open(ROOM_BUILD_URL)
    await waitForKit(page)

    const report = await page.evaluate(() => {
      const b0 = structuredClone(worldBuildings[0])
      b0.storeys[0].things = []
      savingCommitBuildings([b0], { allowShrink: true })
      past.length = future.length = 0
      Object.assign(camera, { a: -0.785, p: 0.681, span: 13 })
      bounds()
      render()

      // 1. A table with a tabletop item on it moves AND turns cleanly, carrying the item along.
      const cl0 = roomPlan().clusters[0]
      furnPlaceFloorOrWall(cl0, 'tavern_table', 3, 3, 0)
      furnPlaceOnTop(roomPlan().clusters[0], 0, 0, 'clutter_candle', 0)
      furn.chosen = { bIdx: 0, tIdx: 0, onIdx: -1 }
      furn.step = null
      furn.focus = 'chosen'
      const beforeTable = structuredClone(worldBuildings[0].storeys[0].things[0])
      const stepsBeforeMove = past.length
      furnNudge(1, 0)
      const afterMove = structuredClone(worldBuildings[0].storeys[0].things[0])
      furnTurnSelected()
      const afterTurn = structuredClone(worldBuildings[0].storeys[0].things[0])
      const stepsAfterMoveAndTurn = past.length
      // Choosing an existing piece, moving + turning it folds into ONE undo step!
      historyStep(true)
      const restoredAfterOneUndo =
        JSON.stringify(worldBuildings[0].storeys[0].things[0]) === JSON.stringify(beforeTable)

      // 2. Property: random place + move + turn + undo sequences always collapse to 1 step per piece.
      let seedVal = 20261225
      const nextRand = () => (seedVal = (seedVal * 1664525 + 1013904223) >>> 0) / 4294967296
      let undoStepFailures = 0
      const floorCoords = [
        [2, 2],
        [4, 2],
        [6, 2],
        [2, 4],
        [5, 4],
      ]
      for (let trial = 0; trial < 10; trial++) {
        const clean = structuredClone(worldBuildings[0])
        clean.storeys[0].things = []
        savingCommitBuildings([clean], { allowShrink: true })
        past.length = future.length = 0
        const beforeSnap = JSON.stringify(worldBuildings)
        const [lx, lz] = floorCoords[trial % floorCoords.length]
        const pid = trial % 2 === 0 ? 'tavern_table' : 'wood_chair'
        const res = furnPlaceFloorOrWall(roomPlan().clusters[0], pid, lx, lz, trial % 4)
        if (!res.ok) continue
        const nOps = 2 + Math.floor(nextRand() * 4)
        for (let op = 0; op < nOps; op++) {
          if (nextRand() < 0.5) furnTurnSelected()
          else {
            const [, dx, dy] = ARROWS[Math.floor(nextRand() * ARROWS.length)]
            if (furnMoveTarget(furnChosenEntry(), dx, dy)) furnNudge(dx, dy)
          }
        }
        if (past.length !== 1) undoStepFailures++
        historyStep(true)
        if (JSON.stringify(worldBuildings) !== beforeSnap) undoStepFailures++
      }

      // 3. Property (Item 2 & 8a M10): painting floor over floor keeps ALL furniture;
      //    every destructive row edit announces the EXACT count gone (small things on tables included!).
      const base = structuredClone(worldBuildings[0])
      const row0 = base.storeys[0].rows[0]
      const wallX = [...row0].findIndex((ch, x) => ch === '#' && x > 0 && x < row0.length - 1)
      base.storeys[0].things = [
        {
          piece: 'tavern_table',
          at: [3, 3],
          facing: 'south',
          on: [{ piece: 'clutter_candle', top: 0, facing: 'south' }],
        },
        { piece: 'wood_chair', at: [5, 3], facing: 'south' },
        { piece: 'wall_lantern', at: [wallX, 0], facing: 'south' },
      ]
      savingCommitBuildings([base], { allowShrink: true })
      past.length = future.length = 0
      const countAll = (list) =>
        list.reduce(
          (sum, b) =>
            sum +
            b.storeys[0].things.reduce((s, t) => s + 1 + (Array.isArray(t.on) ? t.on.length : 0), 0) +
            (b.stairs?.length ?? 0),
          0,
        )
      // Paint FLOOR over the cell holding tavern_table + candle -> 0 removed!
      const beforeFloorPaint = countAll(worldBuildings)
      choosePart(FLOOR)
      const tblCell = cell(base.at[0] + 3, base.at[1] + 3)
      beginStroke({ offsetX: 0, offsetY: 0, pointerId: 1, timeStamp: 100 }, tblCell)
      endStroke({ pointerId: 1, type: 'pointerup', timeStamp: 120 })
      const afterFloorPaint = countAll(worldBuildings)
      const floorPaintNotice = message

      // Now test destructive row edits: WALL on table+candle cell, WINDOW on wall_lantern cell, eraser on chair floor!
      const rowChecks = []
      const runRowEdit = (label, setupFn, editCell) => {
        savingCommitBuildings([structuredClone(base)], { allowShrink: true })
        past.length = future.length = 0
        const beforeN = countAll(worldBuildings)
        const snap = JSON.stringify(worldBuildings)
        setupFn()
        beginStroke({ offsetX: 0, offsetY: 0, pointerId: 1, timeStamp: 200 }, editCell)
        endStroke({ pointerId: 1, type: 'pointerup', timeStamp: 220 })
        const goneActual = beforeN - countAll(worldBuildings)
        const m = message.match(/(\d+)/)
        const announced = m ? Number(m[1]) : 0
        historyStep(true)
        const undone = JSON.stringify(worldBuildings) === snap
        rowChecks.push({ label, goneActual, announced, undone })
      }
      runRowEdit('wall-over-table-and-candle', () => choosePart(WALL), cell(base.at[0] + 3, base.at[1] + 3))
      runRowEdit('window-over-wall-lantern', () => choosePart(WINDOW), cell(base.at[0] + wallX, base.at[1]))
      runRowEdit(
        'erase-wall-under-wall-lantern',
        () => {
          takeEraser()
          roomPickedKind = 'panel'
          roomPickedBarrier = 'wall'
          roomPickedThing = null
        },
        cell(base.at[0] + wallX, base.at[1]),
      )

      return {
        movedAt: afterMove.at,
        beforeAt: beforeTable.at,
        candleCarriedOnMove: afterMove.on?.[0]?.piece === 'clutter_candle',
        turnedFacing: afterTurn.facing,
        beforeFacing: beforeTable.facing,
        candleTurnedWithTable: afterTurn.on?.[0]?.facing !== beforeTable.on[0].facing,
        stepsDelta: stepsAfterMoveAndTurn - stepsBeforeMove,
        restoredAfterOneUndo,
        undoStepFailures,
        beforeFloorPaint,
        afterFloorPaint,
        floorPaintNotice,
        rowChecks,
      }
    })

    expect(report.movedAt).not.toEqual(report.beforeAt)
    expect(report.candleCarriedOnMove).toBe(true)
    expect(report.turnedFacing).not.toBe(report.beforeFacing)
    expect(report.candleTurnedWithTable).toBe(true)
    expect(report.stepsDelta).toBe(1)
    expect(report.restoredAfterOneUndo).toBe(true)
    expect(report.undoStepFailures).toBe(0)
    expect(report.afterFloorPaint).toBe(report.beforeFloorPaint)
    expect(report.floorPaintNotice).not.toMatch(/消えました|はずれました/)
    for (const rc of report.rowChecks) {
      expect(rc.goneActual, rc.label).toBeGreaterThan(0)
      expect(rc.announced, `${rc.label}: announced === actual gone`).toBe(rc.goneActual)
      expect(rc.undone, `${rc.label}: 1 undo restores`).toBe(true)
    }
    expect(report.rowChecks[0].goneActual).toBe(2) // table + candle!
  })

  test('round 2 picking: tap priority table, occluded behind wall blocked, cycling tabletop & behind-tall', async ({
    page,
  }) => {
    test.setTimeout(90_000)
    const v = visitor(page, false)
    await v.open(ROOM_BUILD_URL)
    await waitForKit(page)

    const res = await page.evaluate(
      ([fx, fz]) => {
        // A. Occluded piece behind an uncut inner partition wall is never pickable (Item 13).
        const occ = {
          at: [fx, fz],
          use: 'house',
          storeys: [
            {
              rows: ['#######', '#.....#', '#..###.', '#.....#', '###d###'],
              things: [{ piece: 'wood_chair', at: [3, 1], facing: 'south' }],
            },
          ],
        }
        savingReplaceBuildings([occ])
        Object.assign(camera, { x: fx + 3.5, z: fz + 2.5, span: 9, a: 0, p: 0.62 })
        bounds()
        render()
        const oCl = roomPlan().clusters[0]
        const [ox, oy, oz] = furnBoxGeo(furnBox(oCl.building.storeys[0].things[0]))
        const [opx, opy] = furnProject3(oCl, [ox, oy, oz])
        const occTight = furnHitsAt(opx, opy).length
        const occTouch = furnHitsAt(opx, opy, { minTouch: 44 }).length
        furnTap({ offsetX: opx, offsetY: opy })
        const occChosen = furn.chosen

        // B. Tap priority table (Item 3) + cycling (Item 12).
        const b = {
          at: [fx, fz],
          use: 'inn',
          storeys: [
            {
              rows: ['#########', '#.......#', '#.......#', '#.......#', '#.......#', '#.......#', '####d####'],
              things: [
                { piece: 'canopy_bed', at: [2, 3], facing: 'south' },
                { piece: 'wood_stool', at: [2, 2], facing: 'south' },
                { piece: 'round_rug', at: [6, 2], facing: 'south' },
                { piece: 'tavern_table', at: [2, 5], facing: 'south' },
                { piece: 'wood_chair', at: [6, 4], facing: 'south' },
                { piece: 'wall_lantern', at: [4, 0], facing: 'south' },
              ],
            },
          ],
        }
        savingReplaceBuildings([b])
        Object.assign(camera, { x: fx + 4.5, z: fz + 3.5, span: 13, a: -0.785, p: 0.681 })
        bounds()
        render()
        const cl = () => roomPlan().clusters[0]
        const ptOf = (piece) => {
          const th = cl().building.storeys[0].things.find((t) => t.piece === piece)
          const [cx, cy, cz] = furnBoxGeo(furnBox(th))
          return furnProject3(cl(), [cx, cy, cz])
        }
        const nThings = () => cl().building.storeys[0].things.length

        // Table row 1: chair in hand, tap top of tall canopy_bed -> selects bed, 0 placed behind!
        furnChoosePiece('wood_chair')
        const bedBox = furnBox(cl().building.storeys[0].things[0])
        const [bx, by] = furnProject3(cl(), [(bedBox[0] + bedBox[3]) / 2, bedBox[4] - 0.1, (bedBox[2] + bedBox[5]) / 2])
        const n0 = nThings()
        furnTap({ offsetX: bx, offsetY: by })
        const chairOnTall = { delta: nThings() - n0, chosen: furnChosenEntry()?.thing.piece }

        // Table row 2: chair in hand, tap wall_lantern -> selects wall_lantern, 0 placed!
        furnChoosePiece('wood_chair')
        const [lx, ly] = ptOf('wall_lantern')
        const n1 = nThings()
        furnTap({ offsetX: lx, offsetY: ly })
        const chairOnWall = { delta: nThings() - n1, chosen: furnChosenEntry()?.thing.piece }

        // Table row 3: painting in hand, tap wall_lantern -> selects wall_lantern!
        furnChoosePiece('painting')
        const n1b = nThings()
        furnTap({ offsetX: lx, offsetY: ly })
        const wallOnWall = { delta: nThings() - n1b, chosen: furnChosenEntry()?.thing.piece }

        // Table row 4: chair in hand, tap round_rug -> places chair ONTO rug!
        furnChoosePiece('wood_chair')
        const [rx, ry] = ptOf('round_rug')
        const n2 = nThings()
        furnTap({ offsetX: rx, offsetY: ry })
        const chairOnRug = { delta: nThings() - n2, chosen: furnChosenEntry()?.thing.piece }

        // Table row 5: rug in hand, tap wood_chair -> places rug UNDER wood_chair!
        furnChoosePiece('round_rug')
        const chair = cl().building.storeys[0].things.find(
          (t) => t.piece === 'wood_chair' && t.at[0] === 6 && t.at[1] === 4,
        )
        const [ccx, ccy, ccz] = furnBoxGeo(furnBox(chair))
        const [chx, chy] = furnProject3(cl(), [ccx, ccy, ccz])
        const n3 = nThings()
        furnTap({ offsetX: chx, offsetY: chy })
        const rugUnderChair = {
          delta: nThings() - n3,
          chosen: furnChosenEntry()?.thing.piece,
          at: furnChosenEntry()?.thing.at,
        }

        // Table row 6: candle in hand, tap lit tavern_table -> places candle ONTO table!
        furnChoosePiece('clutter_candle')
        const tbl = cl().building.storeys[0].things.find((t) => t.piece === 'tavern_table')
        const [tx, ty] = furnProject3(cl(), furnOrigin(tbl, { top: 0 }))
        furnTap({ offsetX: tx, offsetY: ty })
        const candleOnTable = { chosen: furnChosenEntry()?.on?.piece }

        // Cycling 1 (tabletop): empty hand, two taps on table cycle between table and candle!
        furnLookRound()
        const [tbx, tby] = ptOf('tavern_table')
        furnTap({ offsetX: tbx, offsetY: tby })
        const cycT1 = (furnChosenEntry()?.on ?? furnChosenEntry()?.thing)?.piece
        furnTap({ offsetX: tbx, offsetY: tby })
        const cycT2 = (furnChosenEntry()?.on ?? furnChosenEntry()?.thing)?.piece

        // Cycling 2 (behind_tall): empty hand, two taps on overlapping canopy_bed/wood_stool reach wood_stool!
        furnLookRound()
        const [stx, sty] = ptOf('wood_stool')
        furnTap({ offsetX: stx, offsetY: sty })
        const cycB1 = furnChosenEntry()?.thing.piece
        furnTap({ offsetX: stx, offsetY: sty })
        const cycB2 = furnChosenEntry()?.thing.piece

        return {
          occTight,
          occTouch,
          occChosen,
          chairOnTall,
          chairOnWall,
          wallOnWall,
          chairOnRug,
          rugUnderChair,
          candleOnTable,
          cycT: [cycT1, cycT2],
          cycB: [cycB1, cycB2],
        }
      },
      openField(34, 30),
    )

    expect(res.occTight).toBe(0)
    expect(res.occTouch).toBe(0)
    expect(res.occChosen).toBeNull()
    expect(res.chairOnTall).toEqual({ delta: 0, chosen: 'canopy_bed' })
    expect(res.chairOnWall).toEqual({ delta: 0, chosen: 'wall_lantern' })
    expect(res.wallOnWall).toEqual({ delta: 0, chosen: 'wall_lantern' })
    expect(res.chairOnRug).toEqual({ delta: 1, chosen: 'wood_chair' })
    expect(res.rugUnderChair).toEqual({ delta: 1, chosen: 'round_rug', at: [6, 4] })
    expect(res.candleOnTable).toEqual({ chosen: 'clutter_candle' })
    expect(new Set(res.cycT)).toEqual(new Set(['tavern_table', 'clutter_candle']))
    expect(res.cycB).toContain('wood_stool')
  })

  test('round 2 UI properties: view stability, 320-430 tabs, ghost arrows, sentences, desktop 1280 + Escape, loading/44px', async ({
    browser,
  }) => {
    test.setTimeout(90_000)

    // 1. Phone 390x664: view stability across random states, ghost arrows property, sentences, loading/44px retry.
    const phoneCtx = await browser.newContext({ viewport: { width: 390, height: 664 }, hasTouch: true, isMobile: true })
    const pPage = await phoneCtx.newPage()
    const pv = visitor(pPage, true)
    await pv.open(ROOM_BUILD_URL)
    await waitForKit(pPage)

    const phoneReport = await pPage.evaluate(() => {
      const roll = (s) => {
        let x = s
        return () => (x = (x * 1664525 + 1013904223) >>> 0) / 4294967296
      }
      const rnd = roll(77)
      let maxDrift = 0
      const baseB = structuredClone(worldBuildings[0])
      // Test 6 random states: empty room, pan/zoom, after selecting, after placing!
      for (let k = 0; k < 6; k++) {
        if (k === 0) {
          const empty = structuredClone(baseB)
          empty.storeys[0].things = []
          savingCommitBuildings([empty], { allowShrink: true })
          furn.lastSpot = null
          furnClearChosen()
        } else if (k === 2) {
          furnPlaceFloorOrWall(roomPlan().clusters[0], 'wood_chair', 2, 2, 0)
        } else {
          camera.x = baseB.at[0] + 2 + rnd() * 4
          camera.z = baseB.at[1] + 2 + rnd() * 4
          camera.span = 10 + rnd() * 8
          camera.a = -Math.PI + rnd() * 2 * Math.PI
          bounds()
        }
        render()
        const before = { ...camera }
        for (let rep = 0; rep < 3; rep++) {
          furnOpenSheet()
          furnCloseSheet()
        }
        for (const key of ['x', 'z', 'span', 'a', 'p']) {
          maxDrift = Math.max(maxDrift, Math.abs(camera[key] - before[key]))
        }
      }
      // If visitor pans while open, closing preserves their panned view.
      furnOpenSheet()
      camera.x += 1.5
      bounds()
      const pannedX = camera.x
      furnCloseSheet()
      const preservedPan = Math.abs(camera.x - pannedX) < 1e-6

      // Property (Item 14): arrows NEVER belong to an unmarked wall across all tool switches (and never when part===0 even with stale placed).
      choosePart(WALL)
      const cCell = cell(baseB.at[0] + 1, baseB.at[1] + 2)
      beginStroke({ offsetX: 0, offsetY: 0, pointerId: 1, pointerType: 'touch', timeStamp: 300 }, cCell)
      stroke.touch = true
      endStroke({ pointerId: 1, pointerType: 'touch', type: 'pointerup', timeStamp: 320 })
      const stalePlaced = placed
      const hadWallArrows = Boolean(stalePlaced) && canNudge()
      const ghostChecks = []
      furnChoosePiece('wood_chair')
      drawDock()
      ghostChecks.push({ step: 'pick-chair', canNudge: canNudge(), placedNull: placed === null })
      placed = stalePlaced
      ghostChecks.push({ step: 'part0-guard', canNudge: canNudge(), placedNull: true })
      placed = null
      furnLookRound()
      drawDock()
      ghostChecks.push({ step: 'look-round', canNudge: canNudge(), placedNull: placed === null })
      furnPressHeld()
      drawDock()
      ghostChecks.push({ step: 'press-held', canNudge: canNudge(), placedNull: placed === null })

      // Sentences (Item 15): curtain name_ja, tabletop with no free tops, no two-line suffix while holding furniture.
      const curtainName = catalogPieces.get('window_curtains').name_ja
      furnChoosePiece('window_curtains')
      const curtainHand = furnMarks().line
      const curtainRefuse = furnRefusalWord('curtain_needs_window', 'window_curtains')
      const onlyEmpty = structuredClone(baseB)
      onlyEmpty.storeys[0].things = []
      savingCommitBuildings([onlyEmpty], { allowShrink: true })
      furnChoosePiece('clutter_candle')
      const noTopLine = furnMarks().line
      furnChoosePiece('wood_chair')
      const chairLine = furnMarks().line

      // Item 18: loading banner text & retry >= 44px on fail.
      const prevState = furnKit.state
      furnKit.state = 'loading'
      furnOpenSheet()
      const loadingBanner = {
        hidden: $('furnStatus').hidden,
        text: $('furnStatusText').textContent,
        retryHidden: $('furnRetry').hidden,
      }
      furnKit.state = 'failed'
      furnUpdateStatusBanner()
      const retryRect = $('furnRetry').getBoundingClientRect()
      furnKit.state = prevState
      furnUpdateStatusBanner()
      furnCloseSheet()

      // Item 16: 16th tab icon is colourful room-corner polygons (multiple colours, not grey mirror clone).
      furnOpenSheet()
      const buildTabPolys = $('furnTabs').querySelector('[data-kind="build"]').querySelectorAll('polygon').length
      furnCloseSheet()

      return {
        maxDrift,
        preservedPan,
        hadWallArrows,
        ghostChecks,
        curtainName,
        curtainHand,
        curtainRefuse,
        noTopLine,
        chairLine,
        loadingBanner,
        retryH: retryRect.height,
        buildTabPolys,
      }
    })

    expect(phoneReport.maxDrift).toBeLessThan(1e-6)
    expect(phoneReport.preservedPan).toBe(true)
    expect(phoneReport.hadWallArrows).toBe(true)
    for (const g of phoneReport.ghostChecks) {
      expect(g.canNudge, g.step).toBe(false)
      expect(g.placedNull, g.step).toBe(true)
    }
    expect(phoneReport.curtainHand).toContain(phoneReport.curtainName)
    expect(phoneReport.curtainHand).toContain('まどを')
    expect(phoneReport.curtainRefuse).toBe(phoneReport.curtainName + 'は、まどに付けます')
    expect(phoneReport.noTopLine).toContain('先に、テーブルや台を置いてね')
    expect(phoneReport.noTopLine).not.toContain('光っている')
    expect(phoneReport.chairLine).not.toContain('見まわすのは2本指')
    expect(phoneReport.loadingBanner).toEqual({ hidden: false, text: '家具の絵を読みこんでいます…', retryHidden: true })
    expect(phoneReport.retryH).toBeGreaterThanOrEqual(44)
    expect(phoneReport.buildTabPolys).toBeGreaterThanOrEqual(6)

    // 2. Widths 320..430: every width reaches both ends of #furnTabs (via › when overflowing, or already visible when wide);
    //    at 320px #nudge fits <= 320px.
    for (const w of [320, 340, 360, 375, 390, 430]) {
      await pPage.setViewportSize({ width: w, height: 568 })
      const tabRes = await pPage.evaluate(() => {
        furnOpenSheet()
        const tabs = $('furnTabs')
        const wrap = $('furnTabsWrap')
        const more = $('furnTabsMore')
        const overflows = tabs.scrollWidth > wrap.clientWidth + 2
        tabs.scrollLeft = 0
        let reachedEnd = !overflows
        let wrappedBack = !overflows
        if (overflows) {
          for (let step = 0; step < 12; step++) {
            if (tabs.scrollLeft + tabs.clientWidth >= tabs.scrollWidth - 2) {
              reachedEnd = true
              break
            }
            more.click()
          }
          more.click()
          wrappedBack = tabs.scrollLeft === 0
        }
        const btns = [...tabs.querySelectorAll('button')]
        const firstBox = btns[0].getBoundingClientRect()
        const lastBox = btns.at(-1).getBoundingClientRect()
        const wrapBox = wrap.getBoundingClientRect()
        const bothVisibleWithoutScroll = firstBox.left >= wrapBox.left - 1 && lastBox.right <= wrapBox.right + 1
        furnCloseSheet()
        return { overflows, moreHidden: more.hidden, reachedEnd, wrappedBack, bothVisibleWithoutScroll }
      })
      if (tabRes.overflows) {
        expect(tabRes.moreHidden, `w=${w}`).toBe(false)
        expect(tabRes.reachedEnd, `w=${w}`).toBe(true)
        expect(tabRes.wrappedBack, `w=${w}`).toBe(true)
      } else {
        expect(tabRes.moreHidden, `w=${w}`).toBe(true)
        expect(tabRes.bothVisibleWithoutScroll, `w=${w}`).toBe(true)
      }
    }
    await pPage.setViewportSize({ width: 320, height: 568 })
    const nudge320 = await pPage.evaluate(() => {
      const cl = roomPlan().clusters[0]
      furnPlaceFloorOrWall(cl, 'wood_chair', 3, 3, 0)
      drawDock()
      const r = $('nudge').getBoundingClientRect()
      return { left: r.left, right: r.right }
    })
    expect(nudge320.left).toBeGreaterThanOrEqual(0)
    expect(nudge320.right).toBeLessThanOrEqual(320)
    await phoneCtx.close()

    // 3. Desktop 1280x800 (Item 17): colourful chair icon, 15 tabs (no build tab), unclipped tiles, 4-level Escape.
    const deskCtx = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      hasTouch: false,
      isMobile: false,
    })
    const dPage = await deskCtx.newPage()
    const dv = visitor(dPage, false)
    await dv.open(ROOM_BUILD_URL)
    await waitForKit(dPage)
    const deskCheck = await dPage.evaluate(() => {
      const openPolys = $('furnOpen').querySelectorAll('polygon').length
      furnOpenSheet()
      const tabs = [...$('furnTabs').querySelectorAll('button')].map((b) => b.dataset.kind)
      const bodyRect = $('furnBody').getBoundingClientRect()
      const tileNodes = [...$('furnBody').querySelectorAll('button.tile')]
      const clipped = tileNodes.filter((b) => {
        const r = b.getBoundingClientRect()
        const c = b.querySelector('canvas')?.getBoundingClientRect()
        return (
          (r.top < bodyRect.bottom && r.bottom > bodyRect.bottom + 1) ||
          (c && (c.bottom > r.bottom + 0.5 || c.top < r.top - 0.5 || c.right > r.right + 0.5 || c.left < r.left - 0.5))
        )
      }).length
      return { openPolys, tabCount: tabs.length, hasBuildTab: tabs.includes('build'), clipped }
    })
    expect(deskCheck.openPolys).toBeGreaterThanOrEqual(6)
    expect(deskCheck.tabCount).toBe(15)
    expect(deskCheck.hasBuildTab).toBe(false)
    expect(deskCheck.clipped).toBe(0)
    // 4-level Escape: sheet -> hand -> chosen -> exit build!
    await dPage.evaluate(() => {
      furnChoosePiece('wood_chair')
      furnPlaceFloorOrWall(roomPlan().clusters[0], 'wood_chair', 2, 2, 0)
      furnOpenSheet()
    })
    await dPage.keyboard.press('Escape')
    expect(await dPage.evaluate(() => [furnSheetOpen(), furnHasHand(), Boolean(furnChosenEntry()), building])).toEqual([
      false,
      true,
      true,
      true,
    ])
    await dPage.keyboard.press('Escape')
    expect(await dPage.evaluate(() => [furnSheetOpen(), furnHasHand(), Boolean(furnChosenEntry()), building])).toEqual([
      false,
      false,
      false,
      true,
    ])
    await dPage.evaluate(() => {
      furn.chosen = { bIdx: 0, tIdx: 0, onIdx: -1 }
      furn.focus = 'chosen'
    })
    await dPage.keyboard.press('Escape')
    expect(await dPage.evaluate(() => [Boolean(furnChosenEntry()), building])).toEqual([false, true])
    await dPage.keyboard.press('Escape')
    expect(await dPage.evaluate(() => building)).toBe(false)
    await deskCtx.close()
  })

  test('round 2 Item 9 (Chromium): all 180 tiles and 16 kinds match single render pixel-for-pixel', async ({
    browser,
  }) => {
    test.setTimeout(90_000)
    const cCtx = await browser.newContext({ viewport: { width: 390, height: 664 }, hasTouch: true, isMobile: true })
    const cPage = await cCtx.newPage()
    await cPage.goto(ROOM_BUILD_URL)
    await cPage.waitForFunction(() => document.getElementById('load').hidden)
    await waitForKit(cPage)
    const res = await cPage.evaluate(() => {
      furnOpenSheet()
      const tabs = [...$('furnTabs').querySelectorAll('button')]
      let tileTotal = 0
      let tileMismatch = 0
      const badTiles = []
      let tabTotal = 0
      let tabMismatch = 0
      for (const tabBtn of tabs) {
        tabTotal++
        const kind = tabBtn.dataset.kind
        const tabCanvas = tabBtn.querySelector('canvas')
        if (tabCanvas) {
          const rep = furnTabsData().find((t) => t.id === kind)?.repId
          const single = document.createElement('canvas')
          single.width = single.height = tabCanvas.width
          single.getContext('2d').drawImage(furnCapturePieceImage(rep), 0, 0, single.width, single.height)
          const a = tabCanvas.getContext('2d').getImageData(0, 0, tabCanvas.width, tabCanvas.height).data
          const b = single.getContext('2d').getImageData(0, 0, single.width, single.height).data
          let diff = 0
          for (let i = 0; i < a.length; i += 4) {
            if (
              Math.abs(a[i] - b[i]) +
                Math.abs(a[i + 1] - b[i + 1]) +
                Math.abs(a[i + 2] - b[i + 2]) +
                Math.abs(a[i + 3] - b[i + 3]) >
              16
            )
              diff++
          }
          if (diff > 10) tabMismatch++
        }
        if (kind === 'build') continue
        tabBtn.click()
        for (const tileBtn of $('furnBody').querySelectorAll('button.tile')) {
          tileTotal++
          const id = tileBtn.dataset.piece
          const c = tileBtn.querySelector('canvas')
          const ref = furnCapturePieceImage(id)
          const a = c.getContext('2d').getImageData(0, 0, c.width, c.height).data
          const b = ref.getContext('2d').getImageData(0, 0, ref.width, ref.height).data
          let diff = 0
          for (let i = 0; i < a.length; i += 4) {
            if (
              Math.abs(a[i] - b[i]) +
                Math.abs(a[i + 1] - b[i + 1]) +
                Math.abs(a[i + 2] - b[i + 2]) +
                Math.abs(a[i + 3] - b[i + 3]) >
              16
            )
              diff++
          }
          if (diff > 10) {
            tileMismatch++
            badTiles.push(id)
          }
        }
      }
      furnCloseSheet()
      return { tileTotal, tileMismatch, tabTotal, tabMismatch, badTiles }
    })
    expect(res.tileTotal).toBe(180)
    expect(res.tabTotal).toBe(16)
    expect(res.tileMismatch, `bad=${res.badTiles}`).toBe(0)
    expect(res.tabMismatch).toBe(0)
    await cCtx.close()
  })

  test('round 3 point 1: eraser takes tabletop first anywhere on table; every removal names or counts all gone pieces', async ({
    page,
  }) => {
    test.setTimeout(90_000)
    const v = visitor(page, false)
    await v.open(ROOM_BUILD_URL)
    await waitForKit(page)

    const report = await page.evaluate(() => {
      const rx = 740
      const rz = 740
      const lvl = baseHeights[corner(rx, rz)]
      for (let z = rz - 2; z <= rz + 10; z++) {
        for (let x = rx - 2; x <= rx + 12; x++) {
          writeHeight(corner(x, z), lvl)
          setCell(cell(x, z), 0)
        }
      }
      const listAll = () => {
        const out = []
        for (const b of worldBuildings) {
          for (const th of b.storeys[0].things ?? []) {
            out.push(th.piece)
            for (const sm of th.on ?? []) out.push(sm.piece)
          }
        }
        return out
      }
      const diffRemoved = (before, after) => {
        const rem = after.slice()
        const gone = []
        for (const p of before) {
          const idx = rem.indexOf(p)
          if (idx >= 0) rem.splice(idx, 1)
          else gone.push(p)
        }
        return gone
      }
      const accounted = (gone, msg) => {
        if (!gone.length) return true
        const allNamed = gone.every((pid) => msg.includes(savingThingWord(pid)))
        const m = msg.match(/(\d+)\s*こ/)
        const counted = m && Number(m[1]) === gone.length
        return Boolean(allNamed || counted)
      }

      const checks = []
      const runCase = (label, setup, act) => {
        setup()
        past.length = future.length = 0
        Object.assign(camera, { x: rx + 4, z: rz + 3, span: 11, a: -0.785, p: 0.681 })
        bounds()
        render()
        const before = listAll()
        act()
        const after = listAll()
        const gone = diffRemoved(before, after)
        checks.push({ label, gone, msg: message, ok: accounted(gone, message) })
        return { gone, msg: message }
      }

      const loadedTableBuilding = () =>
        savingReplaceBuildings([
          {
            at: [rx, rz],
            use: 'inn',
            storeys: [
              {
                rows: ['#######', '#.....#', '#.....#', '#.....#', '###d###'],
                things: [
                  {
                    piece: 'tavern_table',
                    at: [3, 2],
                    facing: 'south',
                    on: [{ piece: 'clutter_candle', top: 0, facing: 'south' }],
                  },
                ],
              },
            ],
          },
        ])
      let bodyPt
      const erase1 = runCase('eraser-table-body-takes-candle-first', loadedTableBuilding, () => {
        takeEraser()
        const cl = roomPlan().clusters[0]
        const tb = furnBox(cl.building.storeys[0].things[0])
        bodyPt = furnProject3(cl, [(tb[0] + tb[3]) / 2, tb[1] + 0.12, (tb[2] + tb[5]) / 2])
        const c = hit({ offsetX: bodyPt[0], offsetY: bodyPt[1] })
        beginStroke({ offsetX: bodyPt[0], offsetY: bodyPt[1], pointerId: 1, timeStamp: 1000 }, c)
        endStroke({ pointerId: 1, type: 'pointerup', timeStamp: 1020 })
      })
      const before2 = listAll()
      lastErased = { cells: new Set(), at: -Infinity, said: '' }
      const c2 = hit({ offsetX: bodyPt[0], offsetY: bodyPt[1] })
      beginStroke({ offsetX: bodyPt[0], offsetY: bodyPt[1], pointerId: 1, timeStamp: 2000 }, c2)
      endStroke({ pointerId: 1, type: 'pointerup', timeStamp: 2020 })
      const gone2 = diffRemoved(before2, listAll())
      checks.push({
        label: 'eraser-table-second-press-takes-table',
        gone: gone2,
        msg: message,
        ok: accounted(gone2, message),
      })

      runCase(
        'clear-away-single-chair',
        () =>
          savingReplaceBuildings([
            {
              at: [rx, rz],
              use: 'inn',
              storeys: [
                {
                  rows: ['#######', '#.....#', '#.....#', '###d###'],
                  things: [{ piece: 'wood_chair', at: [2, 1], facing: 'south' }],
                },
              ],
            },
          ]),
        () => {
          furnLookRound()
          furn.chosen = { bIdx: 0, tIdx: 0, onIdx: -1 }
          furnRemoveSelected()
        },
      )
      runCase('clear-away-table-with-1-candle', loadedTableBuilding, () => {
        furnLookRound()
        furn.chosen = { bIdx: 0, tIdx: 0, onIdx: -1 }
        furnRemoveSelected()
      })
      runCase('clear-away-candle-alone', loadedTableBuilding, () => {
        furnLookRound()
        furn.chosen = { bIdx: 0, tIdx: 0, onIdx: 0 }
        furnRemoveSelected()
      })
      runCase('paint-wall-over-loaded-table', loadedTableBuilding, () => {
        choosePart(WALL)
        const c = cell(rx + 3, rz + 2)
        beginStroke({ offsetX: 0, offsetY: 0, pointerId: 1, timeStamp: 3000 }, c)
        endStroke({ pointerId: 1, type: 'pointerup', timeStamp: 3020 })
      })
      runCase(
        'join-buildings-drops-lantern',
        () =>
          savingReplaceBuildings([
            {
              at: [rx, rz],
              use: 'house',
              storeys: [
                {
                  rows: ['####', '#..#', '#..#', '#d##'],
                  things: [{ piece: 'wall_lantern', at: [2, 1], facing: 'west' }],
                },
              ],
            },
            {
              at: [rx + 5, rz],
              use: 'house',
              storeys: [{ rows: ['####', '#..#', '#..#', '##d#'], things: [] }],
            },
          ]),
        () => {
          choosePart(FLOOR)
          beginStroke({ offsetX: 0, offsetY: 0, pointerId: 1, timeStamp: 4000 }, cell(rx + 3, rz + 1))
          stroke.track.push(cell(rx + 4, rz + 1))
          paintPart(cell(rx + 4, rz + 1))
          endStroke({ pointerId: 1, type: 'pointerup', timeStamp: 4020 })
        },
      )
      runCase(
        'part-building-drops-wall-lanterns',
        () =>
          savingReplaceBuildings([
            {
              at: [rx, rz],
              use: 'house',
              storeys: [
                {
                  rows: ['####_####', '#..#.#..#', '####_####'],
                  things: [
                    { piece: 'wall_lantern', at: [2, 1], facing: 'west' },
                    { piece: 'wall_lantern', at: [4, 1], facing: 'east' },
                  ],
                },
              ],
            },
          ]),
        () => {
          takeEraser()
          roomPickedKind = 'panel'
          roomPickedBarrier = 'wall'
          roomPickedThing = null
          const c = cell(rx + 3, rz + 1)
          beginStroke({ offsetX: 0, offsetY: 0, pointerId: 1, timeStamp: 5000 }, c)
          endStroke({ pointerId: 1, type: 'pointerup', timeStamp: 5020 })
        },
      )

      return { erase1Gone: erase1.gone, gone2, checks }
    })

    expect(report.erase1Gone).toEqual(['clutter_candle'])
    expect(report.gone2).toEqual(['tavern_table'])
    for (const c of report.checks) {
      expect(c.gone.length, c.label).toBeGreaterThan(0)
      expect(c.ok, `${c.label}: gone=${JSON.stringify(c.gone)}, msg=${c.msg}`).toBe(true)
    }
  })

  test('round 3 point 2: all wall pieces x 4 facings x outer and inner walls sit flush (gap <= 1e-4) against DRAWN wall geometry', async ({
    page,
  }) => {
    test.setTimeout(90_000)
    const v = visitor(page, false)
    await v.open(ROOM_BUILD_URL)
    await waitForKit(page)

    const res = await page.evaluate(() => {
      const rx = 740
      const rz = 740
      const lvl = baseHeights[corner(rx, rz)]
      for (let z = rz - 1; z <= rz + 9; z++) {
        for (let x = rx - 1; x <= rx + 9; x++) {
          writeHeight(corner(x, z), lvl)
          setCell(cell(x, z), 0)
        }
      }
      // Measure wall face directly from the drawn WebGL body triangles (groups.get(key).geo, transformed by panel pose),
      // never from WALL_THICKNESS_IN. Exclude top rail/sill accents by taking vertices inside the wall body height band.
      const drawnWallFace = (cluster, panel, sideFacing) => {
        let face = sideFacing === 'south' || sideFacing === 'east' ? -Infinity : Infinity
        for (const slab of panel.slabs) {
          const key = roomSlabKey(panel.kind, false, panel.outSide < 0, slab.u0, slab.u1)
          const g = groups.get(key)
          if (!g || !g.geo) continue
          const cr = cos(slab.rot)
          const sr = sin(slab.rot)
          for (let i = 0; i < g.geo.length; i += 9) {
            if (abs(g.geo[i + 1] - ROOM_FLOOR_H) > 0.01) continue
            const lx = panel.mx + cr * g.geo[i] + sr * g.geo[i + 2]
            const lz = panel.mz - sr * g.geo[i] + cr * g.geo[i + 2]
            if (sideFacing === 'south') face = max(face, lz)
            else if (sideFacing === 'north') face = min(face, lz)
            else if (sideFacing === 'east') face = max(face, lx)
            else face = min(face, lx)
          }
        }
        return Number.isFinite(face) ? face : null
      }

      // House with outer walls on all 4 sides + a cross of inner walls (with inner windows too so curtains work on inner walls!).
      const rows = ['###w###', '#..#..#', '#..w..#', 'w#w#w#w', '#..w..#', '#..#..#', '###w###']
      savingReplaceBuildings([{ at: [rx, rz], use: 'house', storeys: [{ rows, things: [] }] }])
      Object.assign(camera, { x: rx + 3.5, z: rz + 3.5, span: 12, a: -0.785, p: 0.681 })
      bounds()
      // Draw with open=false so ALL outer + inner walls are built in full-height geometry groups!
      buildingView('outside')
      render()
      const cl = roomPlan().clusters[0]
      const wallPieces = furnPickerPieces().filter((r) => r.mount === 'wall')
      const findPanelSite = (isInner, facing, wantWin) => {
        const wantKind = wantWin ? 'window' : 'wall'
        const needAxis = facing === 'south' || facing === 'north' ? 0 : 1
        for (const pan of cl.panels) {
          if (pan.axis !== needAxis || pan.kind !== wantKind) continue
          if (pan.outSide < 0 !== isInner) continue
          const at =
            facing === 'south'
              ? [pan.lx, pan.ly]
              : facing === 'north'
                ? [pan.lx, pan.ly - 1]
                : facing === 'east'
                  ? [pan.lx, pan.ly]
                  : [pan.lx - 1, pan.ly]
          if (!cl.walls.covers(at[0], at[1])) continue
          if (cl.walls.isSolid(at[0], at[1])) continue
          return { pan, at }
        }
        return null
      }

      let checked = 0
      const diffs = []
      for (const isInner of [false, true]) {
        for (const facing of BUILDING_FACINGS) {
          for (const row of wallPieces) {
            const wantWin = furnNeedsWindow(row.id)
            const spot = findPanelSite(isInner, facing, wantWin)
            if (!spot) {
              diffs.push({ id: row.id, facing, isInner, reason: 'no_site' })
              continue
            }
            const face = drawnWallFace(cl, spot.pan, facing)
            const thing = { piece: row.id, at: spot.at, facing }
            const box = furnBox(thing)
            const pieceBack =
              facing === 'south' ? box[2] : facing === 'north' ? box[5] : facing === 'east' ? box[0] : box[3]
            const gap = face === null ? 999 : abs(pieceBack - face)
            checked++
            if (gap > 1e-4) diffs.push({ id: row.id, facing, isInner, pieceBack, face, gap })
          }
        }
      }
      return { wallPieceCount: wallPieces.length, checked, diffs }
    })

    expect(res.wallPieceCount).toBeGreaterThanOrEqual(35)
    expect(res.checked).toBe(res.wallPieceCount * 4 * 2)
    expect(res.diffs).toEqual([])
  })

  test('round 4 part 3: lost furniture is counted once from buildingsBefore vs after across auto-floor, wall/floor/door/window, join, part, and eraser', async ({
    page,
  }) => {
    test.setTimeout(90_000)
    const v = visitor(page, false)
    await v.open(ROOM_BUILD_URL)
    await waitForKit(page)

    const report = await page.evaluate(() => {
      const rx = 740
      const rz = 740
      const lvl = baseHeights[corner(rx, rz)]
      for (let z = rz - 2; z <= rz + 14; z++) {
        for (let x = rx - 2; x <= rx + 14; x++) {
          writeHeight(corner(x, z), lvl)
          setCell(cell(x, z), 0)
        }
      }
      const totalItems = () => {
        let n = 0
        for (const b of worldBuildings) {
          for (const st of b.storeys) {
            for (const th of st.things ?? []) n += 1 + (th.on?.length ?? 0)
          }
          n += b.stairs?.length ?? 0
        }
        return n
      }
      const saidCount = (msg) => {
        const m = msg.match(/家具など (\d+) こ/)
        return m ? Number(m[1]) : 0
      }

      // 1. Exact reviewer Silent Loss case: auto-flooring a new wing removes wall_lantern on the shared wall.
      draft.clear()
      savingReplaceBuildings([
        {
          at: [rx, rz],
          use: 'house',
          storeys: [
            {
              rows: ['####', '#..#', '#..#', '####'],
              things: [{ piece: 'wall_lantern', at: [3, 1], facing: 'west' }],
            },
          ],
        },
      ])
      choosePart(WALL)
      erasing = false
      const beforeSilent = totalItems()
      stroke = { ...blankStroke(), pointer: 1, start: cell(rx + 4, rz), track: [] }
      for (const [dx, dz] of [
        [4, 0],
        [5, 0],
        [6, 0],
        [6, 1],
        [6, 2],
        [6, 3],
        [5, 3],
        [4, 3],
      ]) {
        paintPart(cell(rx + dx, rz + dz))
      }
      endStroke({ pointerId: 1, type: 'pointerup', timeStamp: 1000 })
      const silentCase = {
        lost: beforeSilent - totalItems(),
        said: saidCount(message),
        message,
      }

      // 2. Random strokes across wall, window, door, floor, auto-floor ring, join, part, and eraser:
      // number said === number gone; nothing gone => nothing about furniture removal said.
      let s = 424242
      const rnd = () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296
      const mismatches = []
      let casesWithLoss = 0
      let casesWithoutLoss = 0
      let ts = 3000

      for (let trial = 0; trial < 40; trial++) {
        draft.clear()
        past.length = future.length = 0
        const mode = trial % 5
        if (mode === 0) {
          // Two houses 1 cell apart (joining stroke)
          savingReplaceBuildings([
            {
              at: [rx, rz],
              use: 'house',
              storeys: [
                {
                  rows: ['####', '#..#', '#..#', '####'],
                  things: [
                    { piece: 'wall_lantern', at: [3, 1], facing: 'west' },
                    { piece: 'wood_chair', at: [1, 1], facing: 'south' },
                  ],
                },
              ],
            },
            {
              at: [rx + 5, rz],
              use: 'house',
              storeys: [
                {
                  rows: ['####', '#..#', '#..#', '####'],
                  things: [{ piece: 'wall_lantern', at: [0, 2], facing: 'east' }],
                },
              ],
            },
          ])
        } else {
          // Single house with wall lantern, hearth, chair, and table+candle
          savingReplaceBuildings([
            {
              at: [rx, rz],
              use: 'house',
              storeys: [
                {
                  rows: ['######', '#....#', '#....#', '#....#', '######'],
                  things: [
                    { piece: 'wall_lantern', at: [5, 1], facing: 'west' },
                    { piece: 'wall_lantern', at: [1, 0], facing: 'south' },
                    {
                      piece: 'tavern_table',
                      at: [2, 2],
                      facing: 'south',
                      on: [{ top: 0, piece: 'clutter_candle', facing: 'south' }],
                    },
                    { piece: 'wood_chair', at: [4, 3], facing: 'north' },
                  ],
                },
              ],
            },
          ])
        }
        const before = totalItems()
        ts += 2000
        if (mode === 0) {
          // Bridge the two houses with a wall or floor
          choosePart(rnd() < 0.5 ? WALL : FLOOR)
          erasing = false
          beginStroke({ offsetX: 0, offsetY: 0, pointerId: 1, timeStamp: ts }, cell(rx + 4, rz + 1))
          paintPart(cell(rx + 4, rz + 2))
          endStroke({ pointerId: 1, type: 'pointerup', timeStamp: ts + 50 })
        } else if (mode === 1) {
          // Auto-floor wing attached on the east wall holding wall_lantern
          choosePart(WALL)
          erasing = false
          stroke = { ...blankStroke(), pointer: 1, start: cell(rx + 6, rz), track: [] }
          for (const [dx, dz] of [
            [6, 0],
            [7, 0],
            [8, 0],
            [8, 1],
            [8, 2],
            [8, 3],
            [8, 4],
            [7, 4],
            [6, 4],
          ]) {
            paintPart(cell(rx + dx, rz + dz))
          }
          endStroke({ pointerId: 1, type: 'pointerup', timeStamp: ts + 50 })
        } else if (mode === 2) {
          // Part house by erasing a middle column (floor/wall eraser)
          erasing = true
          roomPickedKind = ''
          roomPickedThing = null
          const col = 2 + Math.floor(rnd() * 3)
          beginStroke({ offsetX: 0, offsetY: 0, pointerId: 1, timeStamp: ts }, cell(rx + col, rz))
          for (let dz = 1; dz <= 4; dz++) eraseAt(cell(rx + col, rz + dz))
          const direct = stroke?.erased?.directThings ?? 0
          endStroke({ pointerId: 1, type: 'pointerup', timeStamp: ts + 50 })
          const gone = before - totalItems()
          const collateral = gone - direct
          const said = saidCount(message)
          if (collateral > 0) casesWithLoss++
          else casesWithoutLoss++
          if (said !== collateral) mismatches.push({ trial, mode, gone, direct, collateral, said, message })
          erasing = false
          continue
        } else {
          // Paint random wall/window/door/floor cells inside/on house perimeter
          const parts = [WALL, WINDOW, DOOR, FLOOR]
          choosePart(parts[Math.floor(rnd() * parts.length)])
          erasing = false
          const dx = Math.floor(rnd() * 6)
          const dz = Math.floor(rnd() * 5)
          beginStroke({ offsetX: 0, offsetY: 0, pointerId: 1, timeStamp: ts }, cell(rx + dx, rz + dz))
          if (rnd() < 0.5) paintPart(cell(rx + ((dx + 1) % 6), rz + dz))
          endStroke({ pointerId: 1, type: 'pointerup', timeStamp: ts + 50 })
        }
        const gone = before - totalItems()
        const said = saidCount(message)
        if (gone > 0) casesWithLoss++
        else casesWithoutLoss++
        if (said !== gone) mismatches.push({ trial, mode, gone, said, message })
      }
      return { silentCase, mismatches, casesWithLoss, casesWithoutLoss }
    })

    expect(report.silentCase.lost).toBe(1)
    expect(report.silentCase.said).toBe(1)
    expect(report.mismatches).toEqual([])
    expect(report.casesWithLoss).toBeGreaterThan(5)
    expect(report.casesWithoutLoss).toBeGreaterThan(5)
  })

  test('a house put down or a window moved beside furniture says what went with it, and only then', async ({
    page,
  }) => {
    const v = visitor(page, false)
    await v.open(ROOM_BUILD_URL)
    await waitForKit(page)
    const cases = await page.evaluate(() => {
      const [rx, rz] = [740, 740]
      const level = baseHeights[corner(rx, rz)]
      for (let z = rz - 6; z <= rz + 14; z++) for (let x = rx - 6; x <= rx + 14; x++) writeHeight(corner(x, z), level)
      const rows = ['####', '#..#', '#..#', '####']
      const items = () =>
        worldBuildings.reduce((n, b) => n + b.storeys[0].things.reduce((m, t) => m + 1 + (t.on?.length ?? 0), 0), 0)
      const said = () => Number(message.match(/家具など (\d+) こ/)?.[1] ?? 0)
      const lanterns = [
        { piece: 'wall_lantern', at: [0, 1], facing: 'east' },
        { piece: 'wall_lantern', at: [3, 1], facing: 'west' },
        { piece: 'wall_lantern', at: [1, 0], facing: 'south' },
        { piece: 'wall_lantern', at: [1, 3], facing: 'north' },
      ]
      const out = []
      // Beside each side of the house, touching it or one cell away, as the sample and as a work being placed.
      for (const [dx, dz] of [
        [4, 0],
        [-4, 0],
        [0, 4],
        [0, -4],
        [5, 0],
        [0, 5],
      ])
        for (const [asWork, own] of [
          [false, []],
          [true, []],
          [true, lanterns],
        ]) {
          savingReplaceBuildings([
            {
              at: [rx, rz],
              use: 'house',
              storeys: [
                {
                  rows,
                  things: [
                    { piece: 'wall_lantern', at: [3, 1], facing: 'west' },
                    { piece: 'wall_lantern', at: [1, 3], facing: 'north' },
                    { piece: 'wood_chair', at: [2, 2], facing: 'south' },
                  ],
                },
              ],
            },
          ])
          past.length = future.length = 0
          stamp.building = {
            at: [0, 0],
            use: 'house',
            storeys: [{ rows, things: own }],
          }
          stamp.rows = rows
          placing = asWork ? { id: 'w', title: 'いえ' } : null
          const before = items()
          savingPlaceInn(cell(rx + dx + 2, rz + dz + 2))
          const gone = before + own.length - items()
          const step = { gone, own: own.length, said: said(), message, steps: past.length }
          historyStep(true)
          out.push({ ...step, back: before - items() })
        }
      stopPlacing()
      // A window laid in a wall and moved along it by one cell: to where a lantern hangs, and to bare wall.
      buildingView('plan')
      for (const x of [2, 3]) {
        const hall = ['#####', '#...#', '#...#', '#...#', '#####']
        const things = [{ piece: 'wall_lantern', at: [x, 0], facing: 'south' }]
        savingReplaceBuildings([{ at: [rx, rz], use: 'house', storeys: [{ rows: hall, things }] }])
        past.length = future.length = 0
        camera.a = 0
        choosePart(WINDOW)
        beginStroke({ offsetX: 0, offsetY: 0, pointerId: 1, timeStamp: 1000 }, cell(rx + 1, rz))
        stroke.touch = true
        endStroke({ pointerId: 1, type: 'pointerup', timeStamp: 1050 })
        const before = items()
        nudge(1, 0)
        const gone = before - items()
        const row = worldBuildings[0].storeys[0].rows[0]
        const step = { gone, said: said(), message, steps: past.length, row }
        historyStep(true)
        out.push({ ...step, back: before - items() })
      }
      return out
    })
    for (const one of cases) {
      expect(one.said, JSON.stringify(one)).toBe(one.gone)
      expect(one.steps).toBe(1)
      expect(one.back).toBe(0)
    }
    expect(cases.slice(0, -2).some((one) => !one.own && one.gone > 0)).toBe(true)
    expect(cases.slice(0, -2).some((one) => one.own && one.gone > 0)).toBe(true)
    expect(cases.slice(0, -2).some((one) => one.gone === 0)).toBe(true)
    expect(cases.slice(-2).map((one) => [one.gone, one.row])).toEqual([
      [1, '##w##'],
      [0, '##w##'],
    ])
  })

  test('what is seen through an open doorway is what is pressed, and the door where only floor or ground is seen', async ({
    page,
  }) => {
    const v = visitor(page, false)
    await v.open(ROOM_BUILD_URL)
    await waitForKit(page)
    const seen = await page.evaluate(() => {
      const [rx, rz] = [740, 740]
      const level = baseHeights[corner(rx, rz)]
      for (let z = rz - 6; z <= rz + 14; z++) for (let x = rx - 6; x <= rx + 14; x++) writeHeight(corner(x, z), level)
      choosePart(0)
      buildingView('plan')
      const count = { piece: 0, door: 0, wrong: [] }
      for (const things of [[], [{ piece: 'tavern_table', at: [3, 2], facing: 'south' }]]) {
        // An inner doorway with room before and behind it, seen from the south.
        const rows = ['#######', '#.....#', '#.....#', '###d###', '#.....#', '#.....#', '#######']
        savingReplaceBuildings([{ at: [rx, rz], use: 'house', storeys: [{ rows, things }] }])
        for (const a of [-0.6, -0.3, 0, 0.3, 0.6]) {
          Object.assign(camera, {
            x: rx + 3.5,
            z: rz + 3.5,
            span: 9,
            a,
            p: 0.68,
          })
          measure()
          zoomY = verticalScale(camera.span)
          for (let u = -0.3; u <= 0.3; u += 0.1)
            for (let y = 0.2; y <= 1; y += 0.1) {
              const [px, py] = project(
                rx + 3.5 + u,
                rz + 3,
                centerStep(cell(rx + 3, rz + 3)) * zoomY + ROOM_FLOOR_H + y,
              )
              const [gx, gz] = ground(px, py)
              roomPickPart(px, py, gx, gz)
              // Behind the plane of the doorway: does the line of sight meet the table?
              const { ox, oz, vx, vz } = sightLine(px, py)
              const cluster = roomPlan().clusters.find((c) => c.building === worldBuildings[0])
              const thing = worldBuildings[0].storeys[0].things[0]
              let meets = false
              if (thing) {
                const [x0, y0, z0, x1, y1, z1] = furnBox(thing, null)
                const base = centerStep(cell(rx + 3, rz + 2)) * zoomY + ROOM_FLOOR_H
                for (let h = y0 + 0.02; h <= y1 - 0.02; h += 0.01) {
                  const [x, z] = [ox + vx * (base + h) - cluster.minX, oz + vz * (base + h) - cluster.minZ]
                  if (x > x0 + 0.03 && x < x1 - 0.03 && z > z0 + 0.03 && z < z1 - 0.03) meets = true
                }
              }
              // The frame is solid and stands in front; only the opening gives way to what is behind.
              if (meets && roomPickedKind === 'furniture') count.piece++
              else if (roomPickedDoorAir && !meets) count.door++
              else if (roomPickedDoorAir) count.wrong.push([a, u, y])
            }
        }
      }
      return count
    })
    expect(seen.wrong).toEqual([])
    expect(seen.piece).toBeGreaterThan(20)
    expect(seen.door).toBeGreaterThan(100)
  })

  test('round 4 part 4: appended note preserves existing stroke message (sandbox.js:556) and every drawn door/window opening stays centered on its edge', async ({
    page,
  }) => {
    test.setTimeout(90_000)
    const v = visitor(page, false)
    await v.open(ROOM_BUILD_URL)
    await waitForKit(page)

    const res = await page.evaluate(() => {
      const rx = 740
      const rz = 740
      const lvl = baseHeights[corner(rx, rz)]
      for (let z = rz - 2; z <= rz + 10; z++) {
        for (let x = rx - 2; x <= rx + 10; x++) {
          writeHeight(corner(x, z), lvl)
          setCell(cell(x, z), 0)
        }
      }
      // 1. Existing message + lost furniture in the same stroke (sandbox.js:556):
      // Put water next to a house; drag WINDOW over a wall holding wall_lantern AND into the water cell.
      setCell(cell(rx + 4, rz + 1), 3) // water (unsuitable)
      savingReplaceBuildings([
        {
          at: [rx, rz],
          use: 'house',
          storeys: [
            {
              rows: ['####', '#..#', '#..#', '####'],
              things: [{ piece: 'wall_lantern', at: [3, 1], facing: 'west' }],
            },
          ],
        },
      ])
      choosePart(WINDOW)
      erasing = false
      beginStroke({ offsetX: 0, offsetY: 0, pointerId: 1, timeStamp: 4000 }, cell(rx + 3, rz + 1))
      paintPart(cell(rx + 4, rz + 1)) // hits water -> sets stroke.message = '平らな空き地にだけ置けます'
      endStroke({ pointerId: 1, type: 'pointerup', timeStamp: 4050 })
      const appendedMsg = message

      // 2. Every drawn door and window opening (outer & inner, normal, trimmed by perpendicular walls, and extended at reflex corners)
      // stays centered at the exact midpoint of its edge (measured from drawn WebGL slab geometry).
      setCell(cell(rx + 4, rz + 1), 0)
      const rows = ['___#w##', '___d..w', '#w#d..#', '#..w..#', '#d###w#']
      savingReplaceBuildings([{ at: [rx, rz], use: 'house', storeys: [{ rows, things: [] }] }])
      Object.assign(camera, { x: rx + 3.5, z: rz + 2.5, span: 12, a: -0.785, p: 0.681 })
      bounds()
      buildingView('outside')
      render()
      const cl = roomPlan().clusters[0]
      let checkedOpenings = 0
      const offCenter = []
      for (const panel of cl.panels) {
        if (panel.kind !== 'door' && panel.kind !== 'window') continue
        const wantMid = panel.axis === 0 ? panel.mx : panel.mz
        for (const slab of panel.slabs) {
          if (slab.u1 <= 0 || slab.u0 >= 1) continue
          const key = roomSlabKey(panel.kind, false, panel.outSide < 0, slab.u0, slab.u1)
          const g = groups.get(key)
          if (!g || !g.geo) {
            offCenter.push({ panel, slab, reason: 'missing_geo' })
            continue
          }
          // Measure opening bounds directly from the drawn triangles at mid-opening height!
          const midY = ROOM_FLOOR_H + (panel.kind === 'door' ? ROOM_DOOR_H * 0.5 : (ROOM_WIN_LOW + ROOM_WIN_HIGH) * 0.5)
          const cr = cos(slab.rot)
          const sr = sin(slab.rot)
          const boxes = roomSlabBoxes(panel.kind, false, panel.outSide < 0, slab.u0, slab.u1)
          // Locate the two side pillars spanning midY along the edge axis (X for axis=0, Z for axis=1).
          const pillarRanges = []
          for (const [bx, by, bz, bw, bh, bd] of boxes) {
            if (by - bh / 2 >= midY || by + bh / 2 <= midY) continue
            // Exclude narrow glass/mullion boxes inside window opening (they have bd !== WALL_THICKNESS_IN).
            if (abs(bd - WALL_THICKNESS_IN) > 1e-5) continue
            const p0x = panel.mx + cr * (bx - bw / 2) + sr * bz
            const p1x = panel.mx + cr * (bx + bw / 2) + sr * bz
            const p0z = panel.mz - sr * (bx - bw / 2) + cr * bz
            const p1z = panel.mz - sr * (bx + bw / 2) + cr * bz
            const a0 = panel.axis === 0 ? min(p0x, p1x) : min(p0z, p1z)
            const a1 = panel.axis === 0 ? max(p0x, p1x) : max(p0z, p1z)
            pillarRanges.push([a0, a1])
          }
          pillarRanges.sort((a, b) => a[0] - b[0])
          if (pillarRanges.length !== 2) {
            offCenter.push({ panel, slab, reason: 'pillars', pillarRanges })
            continue
          }
          const openStart = pillarRanges[0][1]
          const openEnd = pillarRanges[1][0]
          const openMid = (openStart + openEnd) / 2
          const wantW = panel.kind === 'door' ? ROOM_DOOR_W : ROOM_WIN_W
          checkedOpenings++
          if (abs(openMid - wantMid) > 1e-4 || abs(openEnd - openStart - wantW) > 1e-4) {
            offCenter.push({
              panel: [panel.axis, panel.lx, panel.ly, panel.kind],
              slab,
              openMid,
              wantMid,
              openW: openEnd - openStart,
              wantW,
            })
          }
        }
      }
      return { appendedMsg, checkedOpenings, offCenter }
    })

    expect(res.appendedMsg).toContain('平らな空き地にだけ置けます')
    expect(res.appendedMsg).toContain('（かべが変わったため、家具など 1 こを片づけました）')
    expect(res.checkedOpenings).toBeGreaterThanOrEqual(8)
    expect(res.offCenter).toEqual([])
  })

  test('round 4 part 2: per-cell slab walls over 1,050+ plans across all high/low cutaway combinations have exact share union, zero overlap, zero uncovered spill, zero cap-rail colour conflict', async ({
    page,
  }) => {
    test.setTimeout(120_000)
    const v = visitor(page, false)
    await v.open(ROOM_BUILD_URL)
    await waitForKit(page)

    const report = await page.evaluate(() => {
      const namedPlans = [
        // Reviewer's exact 5 failing plans from round 3
        '###_###,#.#_#.#,###.###,#..#..#,#######'.split(','),
        '___####,___#..#,...####,...#..#,#######'.split(','),
        '___####,___#..#,####..#,#..#..#,#######'.split(','),
        '#######,#.....#,#..###.,#..#..#,#..#..#,#######'.split(','),
        '___####,___#..#,#######,#..#..#,#######'.split(','),
        // L, U, T, cross, courtyard, stub, posts, solid pockets, missing floors, doors & windows beside corners
        '#######,#..w..#,###d###,#..#..#,#######'.split(','),
        '#######,#.....#,#.###.#,#.#_#.#,#.###.#,#.....#,#######'.split(','),
        '####___,#..#___,#..####,#..d..#,###w###'.split(','),
        '#######,#..#..#,#..#..#,###.###'.split(','),
        '#######,#.....#,#..##.#,#.....#,#######'.split(','),
        '###d###,#..#..#,#..w..#,###.###,#.....#,#######'.split(','),
        '###,###,###'.split(','),
        '#####,#...#,#.#.#,#...#,#####'.split(','),
        'w#d,#.#,d#w'.split(','),
      ]
      // Generate 1,050 diverse valid plans (L, U, courtyards, missing floors, T, cross, stubs, posts, pockets, doors/windows).
      let s = 20261226
      const rnd = () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296
      const plans = [...namedPlans]
      const marks = ['#', '#', '#', '#', '.', '.', '.', 'w', 'd', '_']
      let attempts = 0
      while (plans.length < 1050 && attempts < 12000) {
        attempts++
        const w = 3 + Math.floor(rnd() * 5)
        const h = 3 + Math.floor(rnd() * 5)
        const grid = Array.from({ length: h }, () => Array.from({ length: w }, () => '_'))
        const style = attempts % 6
        if (style === 0) {
          // Random solid/floor mix
          for (let z = 0; z < h; z++) for (let x = 0; x < w; x++) grid[z][x] = marks[Math.floor(rnd() * marks.length)]
        } else if (style === 1) {
          // Box with cutout corner (L / U) + interior dividers
          for (let z = 0; z < h; z++)
            for (let x = 0; x < w; x++) {
              const border = x === 0 || z === 0 || x === w - 1 || z === h - 1
              grid[z][x] = border ? (rnd() < 0.75 ? '#' : rnd() < 0.5 ? 'w' : 'd') : '.'
            }
          const cutW = 1 + Math.floor(rnd() * Math.max(1, w - 2))
          const cutH = 1 + Math.floor(rnd() * Math.max(1, h - 2))
          const ox = rnd() < 0.5 ? 0 : w - cutW
          const oz = rnd() < 0.5 ? 0 : h - cutH
          for (let z = oz; z < oz + cutH; z++) for (let x = ox; x < ox + cutW; x++) grid[z][x] = '_'
          // Add inner stub/T/cross
          const ix = 1 + Math.floor(rnd() * Math.max(1, w - 2))
          const iz = 1 + Math.floor(rnd() * Math.max(1, h - 2))
          for (let x = 0; x < w; x++)
            if (grid[iz][x] === '.' && rnd() < 0.65) grid[iz][x] = rnd() < 0.7 ? '#' : rnd() < 0.5 ? 'd' : 'w'
          for (let z = 0; z < h; z++)
            if (grid[z][ix] === '.' && rnd() < 0.65) grid[z][ix] = rnd() < 0.7 ? '#' : rnd() < 0.5 ? 'd' : 'w'
        } else if (style === 2) {
          // Courtyard / donut / U with hole
          for (let z = 0; z < h; z++)
            for (let x = 0; x < w; x++) grid[z][x] = x === 0 || z === 0 || x === w - 1 || z === h - 1 ? '#' : '.'
          if (w >= 5 && h >= 5) {
            grid[2][2] = '_'
            if (rnd() < 0.5) grid[2][1] = '#'
            if (rnd() < 0.5) grid[1][2] = 'w'
          }
        } else if (style === 3) {
          // Bare walls / missing floors + posts + pockets
          for (let z = 0; z < h; z++)
            for (let x = 0; x < w; x++) grid[z][x] = rnd() < 0.55 ? '#' : rnd() < 0.25 ? 'w' : rnd() < 0.2 ? 'd' : '_'
        } else if (style === 4) {
          // Multi-room T / cross with doors and windows beside corners
          for (let z = 0; z < h; z++)
            for (let x = 0; x < w; x++) {
              const border = x === 0 || z === 0 || x === w - 1 || z === h - 1
              grid[z][x] = border ? (rnd() < 0.6 ? '#' : rnd() < 0.5 ? 'w' : 'd') : '.'
            }
          const mx = Math.floor(w / 2)
          const mz = Math.floor(h / 2)
          for (let x = 1; x < w - 1; x++) grid[mz][x] = rnd() < 0.5 ? '#' : rnd() < 0.5 ? 'd' : 'w'
          for (let z = 1; z < h - 1; z++) grid[z][mx] = rnd() < 0.5 ? '#' : rnd() < 0.5 ? 'd' : 'w'
        } else {
          // U-shape / stepped wings
          for (let z = 0; z < h; z++) for (let x = 0; x < w; x++) grid[z][x] = '.'
          const mid = Math.floor(w / 2)
          for (let z = 0; z < Math.max(1, h - 2); z++) grid[z][mid] = '_'
          for (let z = 0; z < h; z++)
            for (let x = 0; x < w; x++) {
              if (grid[z][x] === '_') continue
              const edge =
                x === 0 ||
                z === 0 ||
                x === w - 1 ||
                z === h - 1 ||
                grid[z]?.[x - 1] === '_' ||
                grid[z]?.[x + 1] === '_' ||
                grid[z - 1]?.[x] === '_' ||
                grid[z + 1]?.[x] === '_'
              if (edge && rnd() < 0.8) grid[z][x] = rnd() < 0.75 ? '#' : rnd() < 0.5 ? 'w' : 'd'
            }
        }
        const rows = grid.map((r) => r.join(''))
        const wRead = readWalls(rows)
        if (!wRead.ok) continue
        // Require at least 1 covered cell and 4-connected cluster
        let covered = 0
        for (let z = 0; z < h; z++) for (let x = 0; x < w; x++) if (wRead.covers(x, z)) covered++
        if (covered === 0) continue
        plans.push(rows)
      }

      const views = [
        { open: false, a: -PI / 4, p: 0.68 },
        { open: true, a: -PI / 4, p: 0.68 },
        { open: true, a: PI / 4, p: 0.68 },
        { open: true, a: (3 * PI) / 4, p: 0.68 },
        { open: true, a: -(3 * PI) / 4, p: 0.68 },
        { open: true, a: 0, p: 1.56 },
      ]
      const EPS = 1e-6
      const G = 8 // 0.125 m exact grid
      const savedCam = { ...camera }
      let stickOut = 0
      let gap = 0
      let overlap = 0
      let capConflict = 0
      let firstFail = null

      for (let pi = 0; pi < plans.length; pi++) {
        const rows = plans[pi]
        const wRead = readWalls(rows)
        const compiled = roomCompileCluster(rows, wRead)
        const w = wRead.width
        const h = wRead.depth
        const isRoom = (x, y) => x >= 0 && y >= 0 && x < w && y < h && wRead.covers(x, y) && !wRead.isSolid(x, y)

        for (const vw of views) {
          camera.a = vw.a
          camera.p = vw.p
          const bodyRects = []
          const allRects = []
          const capRects = []
          for (const panel of compiled.panels) {
            const cut = roomPanelCut(panel, vw.open)
            const partition = panel.outSide < 0
            for (const slab of panel.slabs) {
              const boxes = roomSlabBoxes(panel.kind, cut, partition, slab.u0, slab.u1)
              const cr = Math.round(cos(slab.rot))
              const sr = Math.round(sin(slab.rot))
              for (const [bx, by, bz, bw, bh, bd, col] of boxes) {
                const cx = panel.mx + cr * bx + sr * bz
                const cz = panel.mz - sr * bx + cr * bz
                const rx = (abs(cr) * bw + abs(sr) * bd) / 2
                const rz = (abs(sr) * bw + abs(cr) * bd) / 2
                const rect = [cx - rx, cz - rz, cx + rx, cz + rz, by - bh / 2, by + bh / 2, col]
                allRects.push(rect)
                // Main body footprint (touching floor, excluding door threshold which sits inside opening):
                if (abs(bd - WALL_THICKNESS_IN) < 1e-5 && abs(by - bh / 2 - ROOM_FLOOR_H) < 0.01) {
                  bodyRects.push(rect)
                }
                // Top rail / cap rail boxes (top face at wall/cut top):
                const topY = ROOM_FLOOR_H + (cut ? ROOM_CUT_H : ROOM_WALL_H)
                if (abs(by + bh / 2 - topY) < 0.005) {
                  capRects.push(rect)
                }
              }
            }
          }

          // 1. Nothing (body, rail, sill, mullion, threshold) lies in an uncovered cell.
          for (const [x0, z0, x1, z1] of allRects) {
            const gx0 = Math.floor(x0 + EPS)
            const gx1 = Math.floor(x1 - EPS)
            const gz0 = Math.floor(z0 + EPS)
            const gz1 = Math.floor(z1 - EPS)
            for (let cz = gz0; cz <= gz1; cz++) {
              for (let cx = gx0; cx <= gx1; cx++) {
                if (cx < 0 || cz < 0 || cx >= w || cz >= h || !wRead.covers(cx, cz)) {
                  stickOut++
                  firstFail ??= { kind: 'stickOut', pi, rows, vw, box: [x0, z0, x1, z1] }
                }
              }
            }
          }

          // 2. Cap rails: no coplanar overlap with different colours (nor any overlap at all).
          for (let i = 0; i < capRects.length; i++) {
            const a = capRects[i]
            for (let j = i + 1; j < capRects.length; j++) {
              const b = capRects[j]
              if (abs(a[5] - b[5]) > 1e-4) continue
              if (a[0] < b[2] - EPS && a[2] > b[0] + EPS && a[1] < b[3] - EPS && a[3] > b[1] + EPS) {
                capConflict++
                firstFail ??= { kind: 'capConflict', pi, rows, vw, a, b }
              }
            }
          }

          // 3. Exact 0.125 m share union & zero body overlap across EVERY high/low cutaway combination.
          for (let gz = 0; gz < h * G; gz++) {
            for (let gx = 0; gx < w * G; gx++) {
              const sx = (gx + 0.5) / G
              const sz = (gz + 0.5) / G
              const cx = Math.floor(sx)
              const cz = Math.floor(sz)
              const fx = gx - cx * G
              const fz = gz - cz * G
              let want = false
              if (isRoom(cx, cz)) {
                const nE = wRead.northEdge(cx, cz)
                const sE = wRead.northEdge(cx, cz + 1)
                const wE = wRead.westEdge(cx, cz)
                const eE = wRead.westEdge(cx + 1, cz)
                // Door opening is [0.15625, 0.84375]: sample centers at f=1..6 (0.1875..0.8125) lie inside the doorway.
                const inDoorGap = (edge, f) => edge === 'door' && f >= 1 && f <= 6
                if (fz === 0 && nE && !inDoorGap(nE, fx)) want = true
                if (fz === G - 1 && sE && !inDoorGap(sE, fx)) want = true
                if (fx === 0 && wE && !inDoorGap(wE, fz)) want = true
                if (fx === G - 1 && eE && !inDoorGap(eE, fz)) want = true
                // Reflex corner squares where cell has neither own wall at that corner, yet two perpendicular walls meet that vertex.
                if (
                  !want &&
                  fx === 0 &&
                  fz === 0 &&
                  !nE &&
                  !wE &&
                  wRead.northEdge(cx - 1, cz) &&
                  wRead.westEdge(cx, cz - 1)
                )
                  want = true
                if (
                  !want &&
                  fx === G - 1 &&
                  fz === 0 &&
                  !nE &&
                  !eE &&
                  wRead.northEdge(cx + 1, cz) &&
                  wRead.westEdge(cx + 1, cz - 1)
                )
                  want = true
                if (
                  !want &&
                  fx === 0 &&
                  fz === G - 1 &&
                  !sE &&
                  !wE &&
                  wRead.northEdge(cx - 1, cz + 1) &&
                  wRead.westEdge(cx, cz + 1)
                )
                  want = true
                if (
                  !want &&
                  fx === G - 1 &&
                  fz === G - 1 &&
                  !sE &&
                  !eE &&
                  wRead.northEdge(cx + 1, cz + 1) &&
                  wRead.westEdge(cx + 1, cz + 1)
                )
                  want = true
              }
              let count = 0
              for (const [x0, z0, x1, z1] of bodyRects) {
                if (sx > x0 + EPS && sx < x1 - EPS && sz > z0 + EPS && sz < z1 - EPS) count++
              }
              if (want && count === 0) {
                gap++
                firstFail ??= { kind: 'gap', pi, rows, vw, sx, sz }
              }
              if (!want && count > 0) {
                stickOut++
                firstFail ??= { kind: 'extraBody', pi, rows, vw, sx, sz }
              }
              if (count > 1) {
                overlap++
                firstFail ??= { kind: 'overlap', pi, rows, vw, sx, sz, count }
              }
            }
          }
        }
      }

      // 4. Verify sills and top rails are equally deep into the room on outer and inner walls.
      const outerWin = roomSlabBoxes('window', false, false, 0, 1)
      const innerWin = roomSlabBoxes('window', false, true, 0, 1)
      const sillOuter = outerWin.find((b) => abs(b[1] - (ROOM_FLOOR_H + ROOM_WIN_LOW)) < 1e-4)
      const sillInner = innerWin.find((b) => abs(b[1] - (ROOM_FLOOR_H + ROOM_WIN_LOW)) < 1e-4)
      const railOuter = outerWin.find((b) => abs(b[1] + b[4] / 2 - (ROOM_FLOOR_H + ROOM_WALL_H)) < 1e-4)
      const railInner = innerWin.find((b) => abs(b[1] + b[4] / 2 - (ROOM_FLOOR_H + ROOM_WALL_H)) < 1e-4)

      Object.assign(camera, savedCam)
      return {
        planCount: plans.length,
        stickOut,
        gap,
        overlap,
        capConflict,
        firstFail,
        sillDepthEqual: abs(sillOuter[5] - sillInner[5]) < 1e-6 && abs(sillOuter[2] - sillInner[2]) < 1e-6,
        railDepthEqual: abs(railOuter[5] - railInner[5]) < 1e-6 && abs(railOuter[5] - WALL_THICKNESS_IN) < 1e-6,
      }
    })

    expect(report.planCount).toBeGreaterThanOrEqual(1050)
    expect(report.firstFail).toBeNull()
    expect(report.stickOut).toBe(0)
    expect(report.gap).toBe(0)
    expect(report.overlap).toBe(0)
    expect(report.capConflict).toBe(0)
    expect(report.sillDepthEqual).toBe(true)
    expect(report.railDepthEqual).toBe(true)
  })

  test('round 3 points 3 & 4: 1-step undo holds at 99/100/101 past cap; move-away-and-back / 4-turns leave 0 no-op undo steps and stay fast on 20 houses', async ({
    page,
  }) => {
    test.setTimeout(90_000)
    const v = visitor(page, false)
    await v.open(ROOM_BUILD_URL)
    await waitForKit(page)

    const res = await page.evaluate(() => {
      const rx = 740
      const rz = 740
      const lvl = baseHeights[corner(rx, rz)]
      for (let z = rz - 2; z <= rz + 10; z++) {
        for (let x = rx - 2; x <= rx + 10; x++) {
          writeHeight(corner(x, z), lvl)
          setCell(cell(x, z), 0)
        }
      }
      const capChecks = []
      for (const fill of [99, 100, 101]) {
        savingReplaceBuildings([
          {
            at: [rx, rz],
            use: 'house',
            storeys: [{ rows: ['#######', '#.....#', '#.....#', '#.....#', '###d###'], things: [] }],
          },
        ])
        Object.assign(camera, { x: rx + 3.5, z: rz + 2.5, span: 12, a: 0, p: 0.681 })
        bounds()
        render()
        past.length = future.length = 0
        for (let k = 0; k < Math.min(fill, 100); k++) past.push({ diff: [], elevations: [], views: null })
        if (fill === 101) {
          // One more real commit at cap before placing our tracked chair.
          furnPlaceFloorOrWall(roomPlan().clusters[0], 'wood_stool', 1, 1, 0)
        }
        const beforeSnap = JSON.stringify(worldBuildings)
        const baseCount = worldBuildings[0].storeys[0].things.length
        furnPlaceFloorOrWall(roomPlan().clusters[0], 'wood_chair', 2, 2, 0)
        const stepSet = Boolean(furn.step)
        furnNudge(1, 0)
        furnTurnSelected()
        const movedAndTurned = worldBuildings[0].storeys[0].things.at(-1)
        historyStep(true)
        const afterUndoCount = worldBuildings[0].storeys[0].things.length
        const restored = JSON.stringify(worldBuildings) === beforeSnap
        capChecks.push({
          fill,
          stepSet,
          movedAt: movedAndTurned.at,
          turnedFacing: movedAndTurned.facing,
          baseCount,
          afterUndoCount,
          restored,
        })
      }

      // Point 4: moving away & back, or turning 4 times back, keeps 0 no-op steps and syncs saved world!
      savingReplaceBuildings([
        {
          at: [rx, rz],
          use: 'house',
          storeys: [
            {
              rows: ['#######', '#.....#', '#.....#', '#.....#', '###d###'],
              things: [{ piece: 'wood_chair', at: [2, 2], facing: 'south' }],
            },
          ],
        },
      ])
      Object.assign(camera, { x: rx + 3.5, z: rz + 2.5, span: 12, a: 0, p: 0.681 })
      bounds()
      render()
      past.length = future.length = 0
      furn.chosen = { bIdx: 0, tIdx: 0, onIdx: -1 }
      furn.step = null
      furnNudge(1, 0)
      const pastAfterOut = past.length
      furnNudge(-1, 0)
      const pastAfterBack = past.length
      const savedAfterBack = JSON.parse(worldText())
      const livePosBack = [...worldBuildings[0].storeys[0].things[0].at]

      furn.chosen = { bIdx: 0, tIdx: 0, onIdx: -1 }
      furn.step = null
      for (let t = 0; t < 4; t++) furnTurnSelected()
      const pastAfter4Turns = past.length

      // Benchmark diff cost on 20 furnished houses (15 pieces each).
      const houses20 = []
      const pool = furnPickerPieces()
        .filter((r) => r.mount === 'floor' && r.cells.length === 1)
        .slice(0, 15)
      for (let h = 0; h < 20; h++) {
        const hx = 100 + (h % 5) * 10
        const hz = 100 + floor(h / 5) * 10
        const things = pool.map((r, idx) => ({
          piece: r.id,
          at: [1 + (idx % 5), 1 + floor(idx / 5)],
          facing: 'south',
        }))
        houses20.push({
          at: [hx, hz],
          use: 'house',
          storeys: [{ rows: ['#######', '#.....#', '#.....#', '#.....#', '#.....#', '###d###'], things }],
        })
      }
      const nextSame = houses20.map((b, idx) => (idx === 0 ? structuredClone(b) : b))
      const nextChanged = houses20.map((b, idx) => {
        if (idx !== 0) return b
        const copy = structuredClone(b)
        copy.storeys[0].things[0].facing = 'east'
        return copy
      })
      const t0 = performance.now()
      let noopNulls = 0
      let changedHits = 0
      for (let k = 0; k < 50; k++) {
        if (savingDiffBuildings(houses20, nextSame) === null) noopNulls++
        if (savingDiffBuildings(houses20, nextChanged) !== null) changedHits++
      }
      const avgDiffMs = (performance.now() - t0) / 100

      return {
        capChecks,
        pastAfterOut,
        pastAfterBack,
        savedPastAfterBack: savedAfterBack.past.length,
        livePosBack,
        pastAfter4Turns,
        noopNulls,
        changedHits,
        avgDiffMs,
      }
    })

    for (const c of res.capChecks) {
      expect(c.stepSet, `fill=${c.fill}`).toBe(true)
      expect(c.movedAt, `fill=${c.fill}`).toEqual([3, 2])
      expect(c.turnedFacing, `fill=${c.fill}`).not.toBe('south')
      expect(c.afterUndoCount, `fill=${c.fill}`).toBe(c.baseCount)
      expect(c.restored, `fill=${c.fill}`).toBe(true)
    }
    expect(res.pastAfterOut).toBe(1)
    expect(res.pastAfterBack).toBe(0)
    expect(res.savedPastAfterBack).toBe(0)
    expect(res.livePosBack).toEqual([2, 2])
    expect(res.pastAfter4Turns).toBe(0)
    expect(res.noopNulls).toBe(50)
    expect(res.changedHits).toBe(50)
    expect(res.avgDiffMs).toBeLessThan(2)
  })

  test('round 3 point 5: every offered furniture triangle has outward CCW winding and renders solid under CULL_FACE', async ({
    page,
  }) => {
    test.setTimeout(90_000)
    const v = visitor(page, false)
    await v.open(ROOM_BUILD_URL)
    await waitForKit(page)

    const res = await page.evaluate(() => {
      let checkedTris = 0
      let invertedTris = 0
      for (const row of furnPickerPieces()) {
        const mesh = furnPieceTriangles(row.id)
        for (let i = 0; i < mesh.length; i += 27) {
          const [ax, ay, az, nx, ny, nz] = [mesh[i], mesh[i + 1], mesh[i + 2], mesh[i + 3], mesh[i + 4], mesh[i + 5]]
          const [bx, by, bz] = [mesh[i + 9], mesh[i + 10], mesh[i + 11]]
          const [cx, cy, cz] = [mesh[i + 18], mesh[i + 19], mesh[i + 20]]
          const [ux, uy, uz] = [bx - ax, by - ay, bz - az]
          const [vx, vy, vz] = [cx - ax, cy - ay, cz - az]
          const dot = (uy * vz - uz * vy) * nx + (uz * vx - ux * vz) * ny + (ux * vy - uy * vx) * nz
          checkedTris++
          if (dot <= 0) invertedTris++
        }
      }
      // Also verify real WebGL rendering of a solid piece under CULL_FACE matches CULL_FACE disabled pixel-for-pixel.
      const rx = 740
      const rz = 740
      const lvl = baseHeights[corner(rx, rz)]
      for (let z = rz - 1; z <= rz + 6; z++) {
        for (let x = rx - 1; x <= rx + 6; x++) {
          writeHeight(corner(x, z), lvl)
          setCell(cell(x, z), 0)
        }
      }
      savingReplaceBuildings([
        {
          at: [rx, rz],
          use: 'inn',
          storeys: [
            {
              rows: ['#####', '#...#', '#...#', '#...#', '##d##'],
              things: [{ piece: 'armchair', at: [2, 2], facing: 'south' }],
            },
          ],
        },
      ])
      Object.assign(camera, { x: rx + 2.5, z: rz + 2.5, span: 6, a: -0.785, p: 0.681 })
      bounds()
      const grab = () => {
        render()
        const buf = new Uint8Array(canvas.width * canvas.height * 4)
        gl.readPixels(0, 0, canvas.width, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, buf)
        return buf
      }
      const gKey = furnPieceGroup('armchair', 'inn')
      const g = groups.get(gKey)
      const withCull = grab()
      g.cull = false
      const withoutCull = grab()
      g.cull = true
      let diffPx = 0
      for (let i = 0; i < withCull.length; i += 4) {
        if (
          abs(withCull[i] - withoutCull[i]) +
            abs(withCull[i + 1] - withoutCull[i + 1]) +
            abs(withCull[i + 2] - withoutCull[i + 2]) >
          12
        )
          diffPx++
      }
      return { checkedTris, invertedTris, diffPx }
    })

    expect(res.checkedTris).toBeGreaterThan(50000)
    expect(res.invertedTris).toBe(0)
    expect(res.diffPx).toBeLessThan(50)
  })

  test('round 4 part 1 (Chromium): furniture list shifts picture only (never camera), pick matches draw, and switch-off matches main', async ({
    browser,
  }) => {
    test.setTimeout(120_000)
    const ctx = await browser.newContext({ viewport: { width: 390, height: 664 }, hasTouch: true, isMobile: true })
    const page = await ctx.newPage()
    await page.goto(ROOM_BUILD_URL)
    await page.waitForFunction(() => document.getElementById('load').hidden)
    await waitForKit(page)

    const runSeq = async (withList, seqSeed) => {
      let s = seqSeed
      const rnd = () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296
      const sizes = [
        { width: 390, height: 664 },
        { width: 664, height: 390 },
        { width: 390, height: 610 },
        { width: 844, height: 390 },
      ]
      const spans = [10, 12, 13.5, 11, 14]
      const startSpan = spans[seqSeed % spans.length]
      let curSize = 0
      await page.setViewportSize(sizes[0])
      await page.evaluate((sp) => {
        openSheet('')
        buildingView('plan')
        furnLookRound()
        furn.lastSpot = null
        Object.assign(camera, {
          x: pos(sampleSite)[0] + 0.5,
          z: pos(sampleSite)[1] + 0.5,
          span: sp,
          a: -0.785,
          p: 0.681,
        })
        bounds()
        resized()
        render()
      }, startSpan)
      const trace = []
      for (let step = 0; step < 14; step++) {
        const op = step === 0 ? 0 : step === 1 ? 3 : Math.floor(rnd() * 11)
        const dpx = Math.round((rnd() - 0.5) * 140)
        const dpy = Math.round((rnd() - 0.5) * 100)
        const factor = rnd() < 0.5 ? 0.85 : 1.18
        const angleDelta = (rnd() - 0.5) * 0.3
        if (op === 0) {
          if (withList) await page.evaluate(() => openSheet('tools'))
        } else if (op === 1) {
          if (withList) await page.evaluate(() => openSheet(''))
        } else if (op === 2) {
          curSize = (curSize + 1 + Math.floor(rnd() * 3)) % sizes.length
          await page.setViewportSize(sizes[curSize])
          await page.evaluate(() => resized())
        } else if (op === 3) {
          // Small height change (address bar) and back
          const base = sizes[curSize]
          await page.setViewportSize({ width: base.width, height: base.height - 54 })
          await page.evaluate(() => resized())
          await page.setViewportSize(base)
          await page.evaluate(() => resized())
        } else if (op === 4) {
          await page.evaluate(([dx, dy]) => pan(dx, dy), [dpx, dpy])
        } else if (op === 5) {
          // Wheel zoom anchored on the middle of the sample
          await page.evaluate((f) => {
            const [u, v] = project(pos(sampleSite)[0] + 0.5, pos(sampleSite)[1] + 0.5)
            zoom(f, u, v)
          }, factor)
        } else if (op === 6) {
          // Pinch around the middle of the sample
          await page.evaluate(
            ([f, ang]) => {
              const [u, v] = project(pos(sampleSite)[0] + 0.5, pos(sampleSite)[1] + 0.5)
              pinch({ x: u, y: v, spread: 100, angle: 0 }, { x: u, y: v, spread: 100 / f, angle: ang })
            },
            [factor, angleDelta],
          )
        } else if (op === 7) {
          await page.evaluate((useList) => {
            if (useList && !furnSheetOpen()) openSheet('tools')
            furnChoosePiece('wood_chair')
            if (useList) furnCloseSheet()
          }, withList)
        } else if (op === 8) {
          await page.evaluate(() => {
            buildingView('outside')
            buildingView('plan')
          })
        } else if (op === 9) {
          await page.evaluate(() => {
            buildingView('walk')
            buildingView('plan')
          })
        } else {
          // 道具 -> 見かた (must close furn sheet first and match opening 見かた directly) -> close
          await page.evaluate((useList) => {
            if (useList && !furnSheetOpen()) openSheet('tools')
            openSheet('view')
          }, withList)
          trace.push(await page.evaluate(() => ({ ...camera, furnOpen: furnSheetOpen() })))
          await page.evaluate(() => openSheet(''))
        }
        trace.push(await page.evaluate(() => ({ ...camera, furnOpen: false })))
      }
      if (withList) await page.evaluate(() => openSheet(''))
      return trace
    }

    for (const seqSeed of [548, 685, 1781, 101, 202]) {
      const noList = await runSeq(false, seqSeed)
      const withList = await runSeq(true, seqSeed)
      expect(withList.length).toBe(noList.length)
      for (let i = 0; i < noList.length; i++) {
        expect(withList[i].furnOpen, `seed=${seqSeed} step=${i} furnOpen`).toBe(false)
        for (const k of ['x', 'z', 'span', 'a', 'p']) {
          expect(withList[i][k], `seed=${seqSeed} step=${i} ${k}`).toBeCloseTo(noList[i][k], 4)
        }
      }
    }

    // Properties while offset != 0: working spot visible, resize-and-back leaves picture unchanged, pick matches draw,
    // and Cases A & B hold.
    await page.setViewportSize({ width: 390, height: 664 })
    const offsetCheck = await page.evaluate(() => {
      openSheet('')
      buildingView('plan')
      furnLookRound()
      Object.assign(camera, { x: pos(sampleSite)[0] + 0.5, z: pos(sampleSite)[1] + 0.5, span: 12, a: -0.785, p: 0.681 })
      bounds()
      resized()
      render()
      const cl = roomPlan().clusters[0]
      // Pick the piece lowest on screen (closest to bottom sheet) so opening the list produces a large pixel shift.
      let bestIdx = 0
      let bestV = -Infinity
      cl.building.storeys[0].things.forEach((th, idx) => {
        const [tx, ty, tz] = furnBoxGeo(furnBox(th))
        const [, tv] = project(
          cl.minX + tx,
          cl.minZ + tz,
          centerStep(cell(cl.minX + th.at[0], cl.minZ + th.at[1])) * zoomY + ROOM_FLOOR_H + ty,
        )
        if (tv > bestV) {
          bestV = tv
          bestIdx = idx
        }
      })
      const target = cl.building.storeys[0].things[bestIdx]
      const [bx, by, bz] = furnBoxGeo(furnBox(target))
      const wx = cl.minX + bx
      const wy = centerStep(cell(cl.minX + target.at[0], cl.minZ + target.at[1])) * zoomY + ROOM_FLOOR_H + by
      const wz = cl.minZ + bz
      // Frame slightly north so the chosen piece sits behind the bottom sheet before opening.
      camera.z -= 2.2
      bounds()
      const readPatch = (u, v) => {
        const rx = canvas.width / width
        const ry = canvas.height / height
        const px = Math.round(u * rx)
        const py = canvas.height - 1 - Math.round(v * ry)
        const buf = new Uint8Array(4)
        gl.readPixels(px, py, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, buf)
        return [...buf]
      }
      render()
      const [u0, v0] = project(wx, wz, wy)
      const pxBefore = readPatch(u0, v0)
      furn.chosen = { bIdx: cl.bIdx, tIdx: bestIdx, onIdx: -1 }
      furn.focus = 'chosen'
      openSheet('tools')
      render()
      const shift = [viewShift.x, viewShift.y]
      const [pu, pv] = project(wx, wz, wy)
      const pxShifted = readPatch(pu, pv)
      const pxAtOldSpot = readPatch(u0, v0)
      const [fl, ft, fr, fb] = freeScene()
      const inFree = pu >= fl && pu <= fr && pv >= ft && pv <= fb
      const [gx, gz] = ground(pu, pv)
      roomPickPart(pu, pv, gx, gz)
      const pickedSame = roomPickedThing && roomPickedThing.bIdx === cl.bIdx && roomPickedThing.tIdx === bestIdx
      // Check Case A: 道具 -> 見かた -> close
      const beforeA = { ...camera }
      openSheet('view')
      openSheet('')
      const driftA = Math.hypot(camera.x - beforeA.x, camera.z - beforeA.z)
      // Re-open for resize-and-back and Case B checks
      openSheet('tools')
      render()
      const ptBeforeResize = project(wx, wz, wy)
      return { shift, inFree, pickedSame, driftA, ptBeforeResize, pxBefore, pxShifted, pxAtOldSpot, wx, wy, wz }
    })
    expect(Math.hypot(...offsetCheck.shift)).toBeGreaterThan(10)
    expect(offsetCheck.inFree).toBe(true)
    expect(offsetCheck.pickedSame).toBe(true)
    expect(offsetCheck.driftA).toBeLessThan(1e-6)
    const rgbDist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
    expect(rgbDist(offsetCheck.pxShifted, offsetCheck.pxBefore)).toBeLessThan(20)

    // With nothing done, resize and back does not move the picture.
    await page.setViewportSize({ width: 390, height: 610 })
    await page.evaluate(() => resized())
    await page.setViewportSize({ width: 664, height: 390 })
    await page.evaluate(() => resized())
    await page.setViewportSize({ width: 390, height: 664 })
    const ptAfterBack = await page.evaluate(
      ([wx, wy, wz]) => {
        resized()
        render()
        return project(wx, wz, wy)
      },
      [offsetCheck.wx, offsetCheck.wy, offsetCheck.wz],
    )
    expect(
      Math.hypot(ptAfterBack[0] - offsetCheck.ptBeforeResize[0], ptAfterBack[1] - offsetCheck.ptBeforeResize[1]),
    ).toBeLessThan(1e-4)

    // Case B: pan while open, then height 664 -> 610 must not pull back to working spot.
    const camAfterPan = await page.evaluate(() => {
      pan(120, 80)
      render()
      return { ...camera }
    })
    await page.setViewportSize({ width: 390, height: 610 })
    const camAfterResizeB = await page.evaluate(() => {
      resized()
      render()
      return { ...camera }
    })
    expect(Math.hypot(camAfterResizeB.x - camAfterPan.x, camAfterResizeB.z - camAfterPan.z)).toBeLessThan(1e-6)

    // Cases C & D on switch-off page (Goccha-Build.html): watching/subject clear on close, no 34m pull, no resize drift.
    await page.setViewportSize({ width: 390, height: 664 })
    await page.goto(MAIN_BUILD_URL)
    await page.waitForFunction(() => document.getElementById('load').hidden)
    await page.evaluate(() => {
      Object.assign(camera, { x: pos(sampleSite)[0] + 0.5, z: pos(sampleSite)[1] + 0.5, span: 22 })
      render()
      openSheet('view')
      $('left').click()
    })
    await page.setViewportSize({ width: 664, height: 390 })
    const cMid = await page.evaluate(() => {
      resized()
      openSheet('')
      const st = { watching, hasSubject: Boolean(subject) }
      Object.assign(camera, { x: 730, z: 730, span: 15 })
      render()
      return st
    })
    expect(cMid).toEqual({ watching: false, hasSubject: false })
    await page.setViewportSize({ width: 664, height: 360 })
    const pullC = await page.evaluate(() => {
      resized()
      return Math.hypot(camera.x - 730, camera.z - 730)
    })
    expect(pullC).toBeLessThan(1e-6)

    // Case D: watching false (span 5.5), height 664 -> 620 -> 664 -> 0 drift.
    await page.setViewportSize({ width: 390, height: 664 })
    const dBefore = await page.evaluate(() => {
      Object.assign(camera, { x: pos(sampleSite)[0] + 0.5, z: pos(sampleSite)[1] + 0.5, span: 5.5 })
      render()
      openSheet('view')
      return { watching, cam: { ...camera } }
    })
    expect(dBefore.watching).toBe(false)
    await page.setViewportSize({ width: 390, height: 620 })
    await page.evaluate(() => resized())
    await page.setViewportSize({ width: 390, height: 664 })
    const dDrift = await page.evaluate((cam0) => {
      resized()
      return Math.hypot(camera.x - cam0.x, camera.z - cam0.z)
    }, dBefore.cam)
    expect(dDrift).toBeLessThan(1e-6)
    await ctx.close()
  })

  test('round 3 points 9, 10, 11: floor sentence on vs off, look-round exits walk/outside, free tables stay marked while another piece is chosen', async ({
    browser,
  }) => {
    test.setTimeout(90_000)
    // Switch-on checks (390x664 phone).
    const ctx = await browser.newContext({ viewport: { width: 390, height: 664 }, hasTouch: true, isMobile: true })
    const page = await ctx.newPage()
    await page.goto(ROOM_BUILD_URL)
    await page.waitForFunction(() => document.getElementById('load').hidden)
    await waitForKit(page)

    const onRes = await page.evaluate(
      ([fx, fz]) => {
        // Point 9: floor sentence with ROOM_MEASURES on.
        choosePart(FLOOR)
        buildingHUD()
        const floorOn = $('instruction').textContent

        // Point 10: pressing 「見まわす」 while outside or walking returns to building plan view.
        buildingView('outside')
        $('look').click()
        const fromOutside = { viewMode, walker: Boolean(walker) }
        buildingView('walk')
        const wasWalking = Boolean(walker)
        $('look').click()
        const fromWalk = { viewMode, walker: Boolean(walker) }

        // Point 11: holding small thing (clutter_candle), choosing another piece (wood_chair) keeps free table marked!
        savingReplaceBuildings([
          {
            at: [fx, fz],
            use: 'house',
            storeys: [
              {
                rows: ['#######', '#.....#', '#.....#', '#.....#', '###d###'],
                things: [
                  { piece: 'tavern_table', at: [2, 2], facing: 'south' },
                  { piece: 'wood_chair', at: [4, 2], facing: 'south' },
                ],
              },
            ],
          },
        ])
        Object.assign(camera, { x: fx + 3.5, z: fz + 2.5, span: 11, a: -0.785, p: 0.681 })
        bounds()
        render()
        furnChoosePiece('clutter_candle')
        const glowHand = furnMarks().d
        const cl = roomPlan().clusters[0]
        const chBox = furnBox(cl.building.storeys[0].things[1])
        const [cx, cy] = furnProject3(cl, [
          (chBox[0] + chBox[3]) / 2,
          (chBox[1] + chBox[4]) / 2,
          (chBox[2] + chBox[5]) / 2,
        ])
        furnTap({ offsetX: cx, offsetY: cy })
        const chosenPiece = furnChosenEntry()?.thing.piece
        const glowWhileChosen = furnMarks().d
        // Tapping the lit table while chair is chosen still places the candle on it!
        const [tx, ty] = furnProject3(cl, furnOrigin(cl.building.storeys[0].things[0], { top: 0 }))
        furnTap({ offsetX: tx, offsetY: ty })
        const placedCandle = worldBuildings[0].storeys[0].things[0].on?.[0]?.piece ?? null
        return { floorOn, fromOutside, wasWalking, fromWalk, glowHand, chosenPiece, glowWhileChosen, placedCandle }
      },
      openField(34, 30),
    )

    expect(onRes.floorOn).toBe('なぞってゆかをしく・かべもゆかになる')
    expect(onRes.fromOutside).toEqual({ viewMode: 'plan', walker: false })
    expect(onRes.wasWalking).toBe(true)
    expect(onRes.fromWalk).toEqual({ viewMode: 'plan', walker: false })
    expect(onRes.chosenPiece).toBe('wood_chair')
    expect(onRes.glowWhileChosen).toContain(onRes.glowHand)
    expect(onRes.glowWhileChosen.length).toBeGreaterThan(onRes.glowHand.length)
    expect(onRes.placedCandle).toBe('clutter_candle')
    await ctx.close()

    // Point 9 switch-off check: old floor sentence stays intact on Goccha-Build.html!
    const offCtx = await browser.newContext({ viewport: { width: 390, height: 664 }, hasTouch: true, isMobile: true })
    const offPage = await offCtx.newPage()
    await offPage.goto(MAIN_BUILD_URL)
    await offPage.waitForFunction(() => document.getElementById('load').hidden)
    const floorOff = await offPage.evaluate(() => {
      choosePart(FLOOR)
      buildingHUD()
      return $('instruction').textContent
    })
    expect(floorOff).toContain('なぞってゆかをしく・かべや家具もゆかになる・')
    await offCtx.close()
  })
})
