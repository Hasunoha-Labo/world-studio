// WebKit (iPhone) verification for game furniture (issue #19, page unit 3, round 2 item 9):
// every one of the 180 tiles and 16 kind tabs shows its own piece (pixel-compared against a single
// rendering), and one full touch furnishing from the list to the floor succeeds in WebKit.
const { test, expect } = require('@playwright/test')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const { openField } = require('./studio-kit.cjs')

test.use({
  browserName: 'webkit',
  viewport: { width: 390, height: 664 },
  hasTouch: true,
  isMobile: true,
})

const ROOM_BUILD_URL = pathToFileURL(path.join(__dirname, 'Goccha-Room-Build.html')).href

test('WebKit: all 180 tiles and 16 kinds match single render pixel-for-pixel + touch furnishing from list to floor', async ({
  page,
}) => {
  test.setTimeout(120_000)
  await page.goto(ROOM_BUILD_URL)
  await page.waitForFunction(() => document.getElementById('load').hidden)
  await page.waitForFunction(() => furnKit.state === 'ready', null, { timeout: 15_000 })

  const res = await page.evaluate(() => {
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
  expect(res.tileMismatch, `WebKit bad=${res.badTiles}`).toBe(0)
  expect(res.tabMismatch).toBe(0)

  // Real touch furnishing in WebKit: list -> wood_chair -> floor!
  const waitCalm = () =>
    page.waitForFunction(() => [...guard.seen.values()].every((entry) => performance.now() - entry.moved >= READ + 50))
  const floorPt = await page.evaluate(() => {
    const b = structuredClone(worldBuildings[0])
    b.storeys[0].things = []
    savingCommitBuildings([b], { allowShrink: true })
    Object.assign(camera, { a: -0.785, p: 0.681, span: 12 })
    bounds()
    render()
    return furnProject3(roomPlan().clusters[0], [3.5, 0.05, 3.5])
  })
  await waitCalm()
  await page.locator('#toolsOpen').tap()
  await expect(page.locator('#furnSheet')).toBeVisible()
  await waitCalm()
  await page.locator('#furnTabs button[data-kind="seat"]').tap()
  await waitCalm()
  await page.locator('#furnBody button[data-piece="wood_chair"]').tap()
  await expect(page.locator('#furnSheet')).toBeHidden()
  await waitCalm()
  await page.touchscreen.tap(floorPt[0], floorPt[1])
  const placedInWebKit = await page.evaluate(() => worldBuildings[0].storeys[0].things.map((t) => t.piece))
  expect(placedInWebKit).toEqual(['wood_chair'])
})

test('WebKit (round 4 part 1): furniture list shifts picture only (never camera), pick matches draw, resize-and-back stays put', async ({
  page,
}) => {
  test.setTimeout(120_000)
  await page.goto(ROOM_BUILD_URL)
  await page.waitForFunction(() => document.getElementById('load').hidden)
  await page.waitForFunction(() => furnKit.state === 'ready', null, { timeout: 15_000 })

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
      Object.assign(camera, { x: pos(sampleSite)[0] + 0.5, z: pos(sampleSite)[1] + 0.5, span: sp, a: -0.785, p: 0.681 })
      bounds()
      resized()
      render()
    }, startSpan)
    const trace = []
    for (let step = 0; step < 12; step++) {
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
        const base = sizes[curSize]
        await page.setViewportSize({ width: base.width, height: base.height - 54 })
        await page.evaluate(() => resized())
        await page.setViewportSize(base)
        await page.evaluate(() => resized())
      } else if (op === 4) {
        await page.evaluate(([dx, dy]) => pan(dx, dy), [dpx, dpy])
      } else if (op === 5) {
        await page.evaluate((f) => {
          const [u, v] = project(pos(sampleSite)[0] + 0.5, pos(sampleSite)[1] + 0.5)
          zoom(f, u, v)
        }, factor)
      } else if (op === 6) {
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

  for (const seqSeed of [548, 685, 1781]) {
    const noList = await runSeq(false, seqSeed)
    const withList = await runSeq(true, seqSeed)
    for (let i = 0; i < noList.length; i++) {
      expect(withList[i].furnOpen, `webkit seed=${seqSeed} step=${i} furnOpen`).toBe(false)
      for (const k of ['x', 'z', 'span', 'a', 'p']) {
        expect(withList[i][k], `webkit seed=${seqSeed} step=${i} ${k}`).toBeCloseTo(noList[i][k], 4)
      }
    }
  }

  await page.setViewportSize({ width: 390, height: 664 })
  const check = await page.evaluate(() => {
    openSheet('')
    buildingView('plan')
    furnLookRound()
    Object.assign(camera, { x: pos(sampleSite)[0] + 0.5, z: pos(sampleSite)[1] + 0.5, span: 12, a: -0.785, p: 0.681 })
    bounds()
    resized()
    render()
    const cl = roomPlan().clusters[0]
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
    camera.z -= 2.2
    bounds()
    render()
    furn.chosen = { bIdx: cl.bIdx, tIdx: bestIdx, onIdx: -1 }
    furn.focus = 'chosen'
    openSheet('tools')
    render()
    const [pu, pv] = project(wx, wz, wy)
    const [fl, ft, fr, fb] = freeScene()
    const [gx, gz] = ground(pu, pv)
    roomPickPart(pu, pv, gx, gz)
    return {
      shiftMag: Math.hypot(viewShift.x, viewShift.y),
      inFree: pu >= fl && pu <= fr && pv >= ft && pv <= fb,
      pickedSame: Boolean(roomPickedThing && roomPickedThing.bIdx === cl.bIdx && roomPickedThing.tIdx === bestIdx),
      pt: [pu, pv],
      wx,
      wy,
      wz,
    }
  })
  expect(check.shiftMag).toBeGreaterThan(10)
  expect(check.inFree).toBe(true)
  expect(check.pickedSame).toBe(true)
  await page.setViewportSize({ width: 390, height: 610 })
  await page.evaluate(() => resized())
  await page.setViewportSize({ width: 390, height: 664 })
  const ptBack = await page.evaluate(
    ([wx, wy, wz]) => {
      resized()
      render()
      return project(wx, wz, wy)
    },
    [check.wx, check.wy, check.wz],
  )
  expect(Math.hypot(ptBack[0] - check.pt[0], ptBack[1] - check.pt[1])).toBeLessThan(1e-4)
})

test('WebKit (round 3 points 9, 10, 11): floor sentence, look-round exits walk/outside, free table stays marked while chosen', async ({
  page,
}) => {
  test.setTimeout(90_000)
  await page.goto(ROOM_BUILD_URL)
  await page.waitForFunction(() => document.getElementById('load').hidden)
  await page.waitForFunction(() => furnKit.state === 'ready', null, { timeout: 15_000 })

  const waitCalm = () =>
    page.waitForFunction(() => [...guard.seen.values()].every((entry) => performance.now() - entry.moved >= READ + 50))
  await page.evaluate(() => {
    choosePart(FLOOR)
    buildingHUD()
  })
  expect(await page.locator('#instruction').textContent()).toBe('なぞってゆかをしく・かべもゆかになる')

  await page.evaluate(() => buildingView('outside'))
  await waitCalm()
  await page.locator('#look').tap()
  expect(await page.evaluate(() => [viewMode, Boolean(walker)])).toEqual(['plan', false])

  await page.evaluate(() => buildingView('walk'))
  expect(await page.evaluate(() => Boolean(walker))).toBe(true)
  await waitCalm()
  await page.locator('#look').tap()
  expect(await page.evaluate(() => [viewMode, Boolean(walker)])).toEqual(['plan', false])

  const pts = await page.evaluate(
    ([fx, fz]) => {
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
      const cl = roomPlan().clusters[0]
      const chBox = furnBox(cl.building.storeys[0].things[1])
      return {
        glowHand: furnMarks().d,
        chairPt: furnProject3(cl, [(chBox[0] + chBox[3]) / 2, (chBox[1] + chBox[4]) / 2, (chBox[2] + chBox[5]) / 2]),
        tablePt: furnProject3(cl, furnOrigin(cl.building.storeys[0].things[0], { top: 0 })),
      }
    },
    openField(34, 30),
  )
  await waitCalm()
  await page.touchscreen.tap(pts.chairPt[0], pts.chairPt[1])
  const afterChair = await page.evaluate(() => ({
    chosen: furnChosenEntry()?.thing.piece,
    glow: furnMarks().d,
  }))
  expect(afterChair.chosen).toBe('wood_chair')
  expect(afterChair.glow).toContain(pts.glowHand)
  await waitCalm()
  await page.touchscreen.tap(pts.tablePt[0], pts.tablePt[1])
  expect(await page.evaluate(() => worldBuildings[0].storeys[0].things[0].on?.[0]?.piece)).toBe('clutter_candle')
})
