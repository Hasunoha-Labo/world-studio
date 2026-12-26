// End-to-end properties for rooms in the game's measures (issue #19, page unit 1).
// Repeatable by SEED (see justfile). Exercises real presses, drags, keys, rendered pixels,
// and compares rendered measures directly against world/kit/.
const { test, expect } = require('@playwright/test')
const fs = require('node:fs')
const { pathToFileURL } = require('node:url')
const { seed, dice, openField } = require('./studio-kit.cjs')

test.use({ channel: 'chrome', actionTimeout: 15_000 })

const pageUrl = (name) => pathToFileURL(__dirname + '/Goccha-' + name + '.html').href
const buildingRules = () => import('./shared/building.mjs')
const workRules = () => import('./shared/work.mjs')

// Derive the game's own wall height and wall thickness directly from world/kit/.
function readKitWallMeasures() {
  const furniture = JSON.parse(fs.readFileSync(__dirname + '/kit/furniture.json', 'utf8'))
  const exterior = JSON.parse(fs.readFileSync(__dirname + '/kit/exterior.json', 'utf8'))
  const unit = exterior.catalog.unit
  const storeyHeight = furniture.catalog.storey.height
  const exteriorHeight = exterior.catalog.storey * unit
  const quads = exterior.sets.walls.parts.wall_frame_plain
  let minY = Infinity
  let maxY = -Infinity
  let minZ = Infinity
  let maxZ = -Infinity
  for (let i = 0; i < quads.length; i += 7) {
    const [face, plane, u, v, w, h] = quads.slice(i, i + 7)
    const axis = Math.floor(face / 2)
    const a1 = (axis + 1) % 3
    const a2 = (axis + 2) % 3
    const check = (ax, val) => {
      if (ax === 1) {
        minY = Math.min(minY, val)
        maxY = Math.max(maxY, val)
      } else if (ax === 2) {
        minZ = Math.min(minZ, val)
        maxZ = Math.max(maxZ, val)
      }
    }
    check(axis, plane)
    check(a1, u)
    check(a1, u + w)
    check(a2, v)
    check(a2, v + h)
  }
  return {
    storeyHeight,
    exteriorHeight,
    wallHeight: (maxY - minY) * unit,
    wallThickness: (maxZ - minZ) * unit,
    maxSide: exterior.catalog.rules.largest,
  }
}

// Seeded generators for all 8 building families: ragged outlines, courtyards, inner walls,
// L-shapes, corridors, garden walls, one-cell rooms, and posts/pockets.
function generateHouse(kind, roll) {
  const pick = (arr) => arr[Math.floor(roll(0, arr.length))]
  const blank = (w, h) => Array.from({ length: h }, () => Array.from({ length: w }, () => '_'))
  const border = (g, x0, z0, x1, z1, fill = '.') => {
    for (let z = z0; z <= z1; z++) {
      for (let x = x0; x <= x1; x++) {
        const edge = x === x0 || x === x1 || z === z0 || z === z1
        g[z][x] = edge ? (roll() < 0.22 ? 'w' : '#') : fill
      }
    }
  }
  const addDoor = (g, side) => {
    const h = g.length
    const w = g[0].length
    const candidates = []
    for (let z = 0; z < h; z++) {
      for (let x = 0; x < w; x++) {
        if (!'#w'.includes(g[z][x])) continue
        const atSide =
          (side === 0 && z === h - 1 && x > 0 && x < w - 1) ||
          (side === 1 && x === w - 1 && z > 0 && z < h - 1) ||
          (side === 2 && z === 0 && x > 0 && x < w - 1) ||
          (side === 3 && x === 0 && z > 0 && z < h - 1)
        if (atSide) candidates.push([x, z])
      }
    }
    if (candidates.length) {
      const [dx, dz] = pick(candidates)
      g[dz][dx] = 'd'
    }
  }
  const putGoal = (g, ch = 'b') => {
    const spots = []
    for (let z = 0; z < g.length; z++) {
      for (let x = 0; x < g[0].length; x++) if (g[z][x] === '.') spots.push([x, z])
    }
    if (spots.length) {
      const [gx, gz] = pick(spots)
      g[gz][gx] = ch
    }
  }

  if (kind === 'ragged') {
    const w = 6 + Math.floor(roll(0, 4))
    const h = 5 + Math.floor(roll(0, 4))
    const g = blank(w, h)
    border(g, 0, 0, w - 1, h - 1)
    const nw = 2 + Math.floor(roll(0, 2))
    const nh = 2 + Math.floor(roll(0, 2))
    for (let z = 0; z < nh; z++) for (let x = w - nw; x < w; x++) g[z][x] = '_'
    for (let z = 0; z <= nh; z++) if (g[z][w - nw - 1] === '.') g[z][w - nw - 1] = '#'
    for (let x = w - nw - 1; x < w; x++) if (g[nh]?.[x] === '.') g[nh][x] = '#'
    addDoor(g, 0)
    putGoal(g, pick(['b', 'c', 't', 'f']))
    return g.map((r) => r.join(''))
  }
  if (kind === 'courtyard') {
    const w = 7 + Math.floor(roll(0, 3))
    const h = 7 + Math.floor(roll(0, 3))
    const g = blank(w, h)
    border(g, 0, 0, w - 1, h - 1)
    for (let z = 2; z < h - 2; z++) for (let x = 2; x < w - 2; x++) g[z][x] = '_'
    addDoor(g, 0)
    putGoal(g, pick(['b', 't', 'f']))
    return g.map((r) => r.join(''))
  }
  if (kind === 'innerWall') {
    const w = 7 + Math.floor(roll(0, 3))
    const h = 5 + Math.floor(roll(0, 3))
    const g = blank(w, h)
    border(g, 0, 0, w - 1, h - 1)
    const split = 2 + Math.floor(roll(0, w - 4))
    const gap = 1 + Math.floor(roll(0, h - 2))
    for (let z = 1; z < h - 1; z++) g[z][split] = z === gap ? (roll() < 0.5 ? 'd' : '.') : '#'
    addDoor(g, 0)
    putGoal(g, 'b')
    putGoal(g, 't')
    return g.map((r) => r.join(''))
  }
  if (kind === 'lShape') {
    const w = 7 + Math.floor(roll(0, 3))
    const h = 6 + Math.floor(roll(0, 3))
    const g = blank(w, h)
    const cutX = 3 + Math.floor(roll(0, 2))
    const cutZ = 2 + Math.floor(roll(0, 2))
    for (let z = 0; z < h; z++) {
      for (let x = 0; x < w; x++) {
        if (x >= cutX && z < cutZ) continue
        const edge =
          x === 0 ||
          z === h - 1 ||
          (z === 0 && x < cutX) ||
          (x === w - 1 && z >= cutZ) ||
          (x === cutX - 1 && z < cutZ) ||
          (z === cutZ && x >= cutX)
        g[z][x] = edge ? (roll() < 0.2 ? 'w' : '#') : '.'
      }
    }
    addDoor(g, 0)
    putGoal(g, pick(['b', 'c', 'f']))
    return g.map((r) => r.join(''))
  }
  if (kind === 'corridor') {
    const g = blank(9, 5)
    border(g, 0, 0, 3, 4)
    border(g, 5, 0, 8, 4)
    g[1][4] = '#'
    g[2][3] = 'd'
    g[2][4] = '.'
    g[2][5] = 'd'
    g[3][4] = '#'
    g[4][1] = 'd'
    g[1][7] = 'b'
    return g.map((r) => r.join(''))
  }
  if (kind === 'gardenWall') {
    const mode = Math.floor(roll(0, 3))
    if (mode === 0) return ['#####']
    if (mode === 1) return ['####', '#__#', '#__#', '####']
    return ['#w##d', '#___#', '####_']
  }
  if (kind === 'oneCellRoom') {
    const mode = Math.floor(roll(0, 3))
    if (mode === 0) return ['###', '#b#', '#d#']
    if (mode === 1) return ['##d', '#.#', '###']
    return ['###', '#.#', '#d#']
  }
  const mode = Math.floor(roll(0, 4))
  if (mode === 0) return ['#']
  if (mode === 1) return ['w']
  if (mode === 2) return ['d']
  return ['##', '##']
}

const FAMILIES = ['ragged', 'courtyard', 'innerWall', 'lShape', 'corridor', 'gardenWall', 'oneCellRoom', 'posts']

// An open field of the land, found in its data; the page knows it by the same names.
const [FX, FZ] = openField(34, 30).map((at) => at - 2)

async function openRoomPage(page, name = 'Room-Build', viewport = { width: 390, height: 664 }) {
  await page.setViewportSize(viewport)
  await page.goto(pageUrl(name), { waitUntil: 'load' })
  await page.waitForFunction(() => typeof draft !== 'undefined' && typeof camera !== 'undefined')
  await page.evaluate(([x, z]) => Object.assign(globalThis, { FX: x, FZ: z }), [FX, FZ])
}

async function clearFlatSite(page, ox = 710, oz = 710, w = 8, h = 8) {
  await page.evaluate(
    ([left, top, sw, sh]) => {
      for (const i of draft.keys()) setCell(i)
      if (ROOM_MEASURES) savingReplaceBuildings([])
      for (const j of raised.keys()) writeHeight(j)
      const level = baseHeights[corner(left, top)]
      for (let z = top - 2; z <= top + sh + 2; z++) {
        for (let x = left - 2; x <= left + sw + 2; x++) {
          writeHeight(corner(x, z), level)
          if (z < top + sh + 2 && x < left + sw + 2) setCell(cell(x, z), 0)
        }
      }
      past.length = future.length = 0
      lastErased.at = -Infinity
      if (!editing) setEditing(true)
      if (!building) toggleBuilding(true)
      openSheet('')
      erasing = false
      walker = null
      part = 0
      viewMode = 'plan'
      camera.a = ROOM_YAW
      camera.p = ROOM_PITCH
      roomFitBox(left, top, left + sw, top + sh)
      stop()
      render()
    },
    [ox, oz, w, h],
  )
}

async function layTestRows(page, rows, ox = 710, oz = 710) {
  await page.evaluate(
    ([r, left, top]) => {
      for (const i of draft.keys()) setCell(i)
      if (ROOM_MEASURES) savingReplaceBuildings([])
      for (const j of raised.keys()) writeHeight(j)
      const level = baseHeights[corner(left, top)]
      for (let z = top - 2; z <= top + r.length + 2; z++) {
        for (let x = left - 2; x <= left + r[0].length + 2; x++) {
          writeHeight(corner(x, z), level)
          if (z < top + r.length + 2 && x < left + r[0].length + 2) setCell(cell(x, z), 0)
        }
      }
      const furnCells = []
      r.forEach((line, rz) => {
        ;[...line].forEach((ch, cx) => {
          if (!legend[ch]) return
          const o = legend[ch]
          if (o >= BED) {
            setCell(cell(left + cx, top + rz), addItem(0, FLOOR))
            furnCells.push([cx, rz, o === RUG ? 'round_rug' : 'bed'])
          } else {
            setCell(cell(left + cx, top + rz), addItem(0, o))
          }
        })
      })
      for (const [cx, rz, piece] of furnCells) {
        const cl = roomPlan().byCell.get(cell(left + cx, top + rz))
        if (cl) furnPlaceFloorOrWall(cl, piece, left + cx - cl.minX, top + rz - cl.minZ, 0)
      }
      past.length = future.length = 0
      lastErased.at = -Infinity
      if (!editing) setEditing(true)
      if (!building) toggleBuilding(true)
      openSheet('')
      erasing = false
      walker = null
      part = 0
      viewMode = 'plan'
      camera.a = ROOM_YAW
      camera.p = ROOM_PITCH
      drawEditor()
      roomFitBox(left, top, left + r[0].length, top + r.length)
      stop()
      render()
    },
    [rows, ox, oz],
  )
}

function projectPoint(page, wx, wz, up = 0) {
  return page.evaluate(
    ([x, z, y]) => {
      const [px, py] = project(x, z, elevation(x, z) + y)
      const rect = canvas.getBoundingClientRect()
      return [rect.left + px, rect.top + py]
    },
    [wx, wz, up],
  )
}

function sampleCanvasRgb(page, x, y) {
  return page.evaluate(
    ([cx, cy]) => {
      render()
      const rect = canvas.getBoundingClientRect()
      const dpr = canvas.width / rect.width
      const px = Math.round((cx - rect.left) * dpr)
      const py = canvas.height - 1 - Math.round((cy - rect.top) * dpr)
      const buf = new Uint8Array(4)
      gl.readPixels(px, py, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, buf)
      return [buf[0], buf[1], buf[2]]
    },
    [x, y],
  )
}

test.describe('switch isolation, save round-trip, kit measures, and view entry', () => {
  test('switch stays off in published build, saves round-trip without adding floor, and rendered geometry & stride match world/kit', async ({
    browser,
  }) => {
    const kit = readKitWallMeasures()
    expect(kit.wallHeight).toBeCloseTo(kit.storeyHeight, 5)
    expect(kit.exteriorHeight).toBeCloseTo(kit.storeyHeight, 5)

    const ctxOff = await browser.newContext({ viewport: { width: 390, height: 664 }, hasTouch: true, isMobile: true })
    const pageOff = await ctxOff.newPage()
    await pageOff.goto(pageUrl('Build') + '?room=1&ROOM_MEASURES=1&measures=game', { waitUntil: 'load' })
    await pageOff.waitForFunction(() => typeof building !== 'undefined' && building)
    expect(await pageOff.evaluate(() => [ROOM_MEASURES, typeof roomPlan])).toEqual([false, 'undefined'])

    // Build + play + save with switch ON.
    const ctxOn = await browser.newContext({ viewport: { width: 390, height: 664 }, hasTouch: true, isMobile: true })
    const pageOn = await ctxOn.newPage()
    await openRoomPage(pageOn, 'Room-Build')

    const house = ['#w##w#', 'w....#', '#..b.w', 'w....#', '#wdww#']
    await layTestRows(pageOn, house)

    // Measure actual WebGL geometry built for walls, figure height, pace, and stride cadence from drawWalker().
    const geom = await pageOn.evaluate(() => {
      render()
      const boundsOf = (key) => {
        const geo = groups.get(key)?.geo
        if (!geo) return null
        let x0 = Infinity
        let x1 = -Infinity
        let y0 = Infinity
        let y1 = -Infinity
        let z0 = Infinity
        let z1 = -Infinity
        for (let k = 0; k < geo.length; k += 9) {
          x0 = Math.min(x0, geo[k])
          x1 = Math.max(x1, geo[k])
          y0 = Math.min(y0, geo[k + 1])
          y1 = Math.max(y1, geo[k + 1])
          z0 = Math.min(z0, geo[k + 2])
          z1 = Math.max(z1, geo[k + 2])
        }
        return { w: x1 - x0, h: y1 - y0, d: z1 - z0, y0, y1 }
      }
      const wallKey = [...groups.keys()].find((k) => k.startsWith('rp:wall:0:0:0.0000:1.0000'))
      const wallBox = boundsOf(wallKey)
      // Wall body thickness (vertices strictly below the top cap rail, which has a 5 mm decorative overhang).
      const wallGeo = groups.get(wallKey)?.geo
      let bodyZ0 = Infinity
      let bodyZ1 = -Infinity
      if (wallGeo && wallBox) {
        for (let k = 0; k < wallGeo.length; k += 9) {
          const y = wallGeo[k + 1]
          if (y < wallBox.y1 - 0.14) {
            bodyZ0 = Math.min(bodyZ0, wallGeo[k + 2])
            bodyZ1 = Math.max(bodyZ1, wallGeo[k + 2])
          }
        }
      }
      const travBox = boundsOf('traveler')

      // Measure how many stride frames drawWalker() actually cycles across 1 cell (one pace interval).
      const oldWalker = walker
      const c0 = cell(710 + 2, 710 + 2)
      const c1 = cell(710 + 3, 710 + 2)
      const pace = stepMs()
      const now = performance.now()
      const pickedFrames = []
      for (let s = 0; s < 10; s++) {
        const t = (s + 0.5) / 10
        walker = {
          at: c0,
          path: [c0, c1],
          start: now - t * pace,
          strideStart: now - t * pace,
          angle: 0,
          exterior: () => false,
          beside: c0,
        }
        for (let f = 0; f < 10; f++) groups.get('stride' + f).list.length = 0
        drawWalker()
        const idx = Array.from({ length: 10 }, (_, f) => f).find((f) => groups.get('stride' + f).list.length > 0)
        pickedFrames.push(idx)
      }
      walker = oldWalker
      // Count forward frame transitions across one full cell (10 samples over 1 cell).
      let advances = 0
      for (let k = 1; k < pickedFrames.length; k++) {
        advances += (pickedFrames[k] - pickedFrames[k - 1] + 10) % 10
      }

      return {
        wallHeight: wallBox ? Number(wallBox.h.toFixed(4)) : null,
        wallThickness: Number.isFinite(bodyZ0) ? Number((bodyZ1 - bodyZ0).toFixed(4)) : null,
        figHeight: travBox ? Number(travBox.h.toFixed(3)) : null,
        paceMs: Number(pace.toFixed(2)),
        strideAdvancePerCell: advances,
      }
    })

    expect(geom.wallHeight, 'rendered wall height matches world/kit/').toBeCloseTo(kit.wallHeight, 3)
    expect(geom.wallThickness, 'rendered wall thickness matches world/kit/').toBeCloseTo(kit.wallThickness, 3)
    expect(geom.figHeight).toBeGreaterThan(0.75)
    expect(geom.figHeight).toBeLessThan(0.95)
    expect(geom.paceMs).toBeCloseTo(1000 / 2.4, 1)
    // At 16.5 frames/cell, 0.9 of a cell advances ~15 frames; old stride 6 only advances ~5 frames.
    expect(geom.strideAdvancePerCell, 'stride advances at ~16.5 frames/m, not 6').toBeGreaterThanOrEqual(12)

    // Save with switch ON, verify switch-off refuses v4/v2, and verify opening a floorless v4 ring adds no floor.
    const saved = await pageOn.evaluate(() => {
      const worldJson = design()
      const work = {
        format: 'goccha.building',
        version: 2,
        title: '保存テスト',
        author: 'テスター',
        note: '',
        goals: ['bed'],
        parent: null,
        building: {
          at: [0, 0],
          use: 'house',
          storeys: [
            {
              rows: ['#w##w#', 'w....#', '#....w', 'w....#', '#wdww#'],
              things: [{ piece: 'bed', at: [3, 2], facing: 'south' }],
            },
          ],
        },
      }
      startPlay({ kind: 'kept', work, id: null, key: null, plays: [] })
      const door = cell(playing.ground.x + 2, playing.ground.z + 4)
      const beside = cell(playing.ground.x + 2, playing.ground.z + 2)
      arrive(door, playing.t0 + 500)
      arrive(beside, playing.t0 + 1400)
      const playRecord = playing.result?.play ?? null
      leavePlay()
      return { worldJson, work, playRecord }
    })

    const { parsePlay } = await workRules()
    expect(saved.playRecord?.cleared).toBe(true)
    expect(parsePlay(saved.playRecord, saved.work).play).toEqual(saved.playRecord)

    const openedOff = await pageOff.evaluate(({ worldJson, work }) => {
      const read = readDesign(worldJson)
      const checkedWork = parseWork(work)
      return {
        designError: read.error ?? null,
        cellCount: read.next?.size ?? 0,
        workError: checkedWork.error ?? null,
      }
    }, saved)
    // Unit 2 writes v4 worlds & v2 works: switch-off (main's page) refuses both with its own sentences.
    expect(openedOff).toEqual({
      designError: 'ちがう版のスタジオでつくった世界のため、この画面では開けませんでした（いまの世界はそのままです）。',
      cellCount: 0,
      workError: 'format',
    })
    const openedOn = await pageOn.evaluate((worldJson) => {
      const read = readDesign(worldJson)
      return {
        designError: read.error ?? null,
        buildings: read.buildings?.length ?? 0,
        version: JSON.parse(worldJson).version,
      }
    }, saved.worldJson)
    expect(openedOn).toEqual({ designError: null, buildings: 1, version: 4 })

    // Opening a saved v4 world containing a closed ring without floor must add NO floor by itself.
    const openedRing = await pageOn.evaluate(() => {
      const ox = FX
      const oz = FZ
      const ringJson = JSON.stringify({
        version: 4,
        heights: [],
        seed: data.seed,
        revision: data.revision,
        cells: [],
        buildings: [{ at: [ox, oz], use: 'house', storeys: [{ rows: ['####', '#__#', '#__#', '####'], things: [] }] }],
      })
      const read = readDesign(ringJson)
      replaceDraft(read.next, read.levels, null, read.buildings)
      let interiorFloors = 0
      let wallCells = 0
      for (let z = 0; z < 4; z++) {
        for (let x = 0; x < 4; x++) {
          const p = partAt(cell(ox + x, oz + z))
          if (x === 0 || z === 0 || x === 3 || z === 3) {
            if (p === WALL) wallCells++
          } else if (p) {
            interiorFloors++
          }
        }
      }
      return { error: read.error ?? null, wallCells, interiorFloors }
    })
    expect(openedRing).toEqual({ error: null, wallCells: 12, interiorFloors: 0 })

    // Point 4: Entering 「建物」 from another mode turns to -45° yaw and 39° pitch;
    // switching plan / outside / walk inside 「建物」 keeps the user's horizontal direction.
    const viewCheck = await pageOn.evaluate(() => {
      setMode('ground')
      camera.a = 0.65
      camera.p = 1.05
      setMode('build')
      const enterA = camera.a
      const enterP = camera.p
      // User turns horizontally inside 「建物」.
      camera.a = 0.42
      buildingView('outside')
      const outA = camera.a
      buildingView('walk')
      const walkA = camera.a
      buildingView('plan')
      const planA = camera.a
      return { enterA, enterP, outA, walkA, planA }
    })
    expect(viewCheck.enterA).toBeCloseTo(-Math.PI / 4, 3)
    expect(viewCheck.enterP).toBeCloseTo((39 * Math.PI) / 180, 3)
    expect(viewCheck.outA).toBeCloseTo(0.42, 3)
    expect(viewCheck.walkA).toBeCloseTo(0.42, 3)
    expect(viewCheck.planA).toBeCloseTo(0.42, 3)

    // 16x16 room stays >= 40 px/m, leaning arrows align, stamp preview uses thin panels.
    const room16 = Array.from({ length: 16 }, (_, z) =>
      Array.from({ length: 16 }, (_v, x) => (x === 0 || x === 15 || z === 0 || z === 15 ? '#' : '.')).join(''),
    )
    await layTestRows(pageOn, room16)
    const framing = await pageOn.evaluate(() => {
      const px16 = height / camera.span
      const arrowErrs = []
      for (let q = 0; q < 4; q++) {
        camera.a = ROOM_YAW + (q * PI) / 2
        camera.p = ROOM_PITCH
        turnArrows()
        const [x0, y0] = project(camera.x, camera.z, 0)
        for (const [id, dx, dy] of ARROWS) {
          const [u, v] = stepOnMap(dx, dy)
          const [x1, y1] = project(camera.x + u, camera.z + v, 0)
          const want = Math.atan2(y1 - y0, x1 - x0)
          const m = /rotate\(([-\d.]+)rad\)/.exec($(id).firstElementChild.style.transform)
          const got = Number(m[1]) + Math.atan2(dy, dx)
          const diff = Math.abs(Math.atan2(Math.sin(got - want), Math.cos(got - want)))
          if (diff > 0.02) arrowErrs.push([q, id, diff])
        }
      }
      return { px16, arrowErrs }
    })
    expect(framing.px16).toBeGreaterThanOrEqual(39.9)
    expect(framing.arrowErrs).toEqual([])

    await ctxOn.close()
    await ctxOff.close()
  })
})

test.describe('readWalls truth, rendered pixels, cutaway, and what-is-seen-is-pressed', () => {
  test('properties hold over generated houses, pixels confirm drawing & cutaway, and drags/clicks hit far walls & doors', async ({
    page,
  }) => {
    test.setTimeout(90_000)
    const { readWalls } = await buildingRules()
    const roll = dice(9100)
    await openRoomPage(page, 'Room-Build')

    // 1. Rendered pixel proof: building actually renders AND near wall is cut away in open view.
    await clearFlatSite(page, 710, 710, 5, 5)
    const floorCenterPt = await projectPoint(page, 710 + 2.5, 710 + 2.5, 0.06)
    const grassBefore = await sampleCanvasRgb(page, floorCenterPt[0], floorCenterPt[1])

    await layTestRows(page, ['#####', '#...#', '#...#', '#...#', '##d##'])
    const floorAfter = await sampleCanvasRgb(page, floorCenterPt[0], floorCenterPt[1])
    // Grass is greenish (G > R); wood plank floor is warm oak (R > G > B).
    expect(grassBefore[1], 'site starts as grass').toBeGreaterThan(grassBefore[0])
    expect(floorAfter[0], 'rendered building floor is warm oak (not empty roomDrawBuildings)').toBeGreaterThan(
      floorAfter[1] + 15,
    )

    // Probe a pixel on the upper half (y = 0.75 m) of the near south wall at (x = 710 + 1.5, z = 710 + 4.94).
    // With near wall CUT to 0.25 m, this pixel sees the warm oak floor inside (R - B > 60).
    // With near wall UNCUT (1.25 m), it sees pale cream wall plaster (brighter, lower saturation / much higher B).
    const nearUpperPt = await projectPoint(page, 710 + 1.5, 710 + 4.94, 0.75)
    const cutPixel = await sampleCanvasRgb(page, nearUpperPt[0], nearUpperPt[1])
    // Compare against the upper half of the UNCUT far north wall at the exact same height (y = 0.75 m).
    const farUpperPt = await projectPoint(page, 710 + 2.5, 710 + 0.06, 0.75)
    const uncutWallPixel = await sampleCanvasRgb(page, farUpperPt[0], farUpperPt[1])
    // In open plan view, cutPixel sees warm oak floor behind the cut wall (not the cream wall plaster colour).
    const colorDist = Math.hypot(
      cutPixel[0] - uncutWallPixel[0],
      cutPixel[1] - uncutWallPixel[1],
      cutPixel[2] - uncutWallPixel[2],
    )
    expect(colorDist, 'upper zone of near wall is cut away and differs from uncut cream wall').toBeGreaterThan(35)
    expect(cutPixel[2], 'cut-away near wall exposes warm oak floor, not bright cream wall').toBeLessThan(120)

    // 2. Point 2: real mouse drag with WINDOW tool across upper half of far north wall paints THAT wall, never grass behind.
    await page.evaluate(() => {
      choosePart(WINDOW)
      render()
    })
    const dragA = await projectPoint(page, 710 + 1.5, 710 + 0.06, 0.75)
    const dragB = await projectPoint(page, 710 + 3.5, 710 + 0.06, 0.75)
    await page.mouse.move(dragA[0], dragA[1])
    await page.mouse.down()
    for (let s = 1; s <= 12; s++) {
      await page.mouse.move(dragA[0] + ((dragB[0] - dragA[0]) * s) / 12, dragA[1] + ((dragB[1] - dragA[1]) * s) / 12)
    }
    await page.mouse.up()
    const dragResult = await page.evaluate(() => {
      const northParts = [1, 2, 3].map((x) => partAt(cell(710 + x, 710)))
      let behindOutside = 0
      for (let z = -2; z < 0; z++) for (let x = 0; x < 5; x++) if (partAt(cell(710 + x, 710 + z))) behindOutside++
      return { northParts, behindOutside }
    })
    expect(dragResult.northParts, 'drag over far wall replaces the far wall with windows').toEqual([8, 8, 8])
    expect(dragResult.behindOutside, 'no windows leak onto grass behind far wall').toBe(0)

    // 3. Point 2: clicking the open doorway of a door on a FAR wall belongs to that door (for building tool & eraser).
    await layTestRows(page, ['##d##', '#...#', '#...#', '#...#', '#####'])
    const farDoorOpeningPt = await projectPoint(page, 710 + 2.5, 710 + 0.06, 0.55)
    await page.evaluate(() => {
      takeEraser()
      render()
    })
    await page.mouse.click(farDoorOpeningPt[0], farDoorOpeningPt[1])
    const doorErased = await page.evaluate(() => ({
      doorCellPart: partAt(cell(710 + 2, 710)),
      behindChanged: draft.has(cell(710 + 2, 710 - 1)) && draft.get(cell(710 + 2, 710 - 1)) !== 0,
    }))
    expect(doorErased.doorCellPart, 'clicking far doorway opening with eraser erases the door to floor').toBe(6)
    expect(doorErased.behindChanged).toBe(false)

    // Same doorway opening with WALL tool turns door into wall instead of painting grass behind.
    await layTestRows(page, ['##d##', '#...#', '#...#', '#...#', '#####'])
    await page.evaluate(() => {
      choosePart(WALL)
      render()
    })
    await page.mouse.click(farDoorOpeningPt[0], farDoorOpeningPt[1])
    const doorReplaced = await page.evaluate(() => ({
      doorCellPart: partAt(cell(710 + 2, 710)),
      behindPart: partAt(cell(710 + 2, 710 - 1)),
    }))
    expect(doorReplaced).toEqual({ doorCellPart: 7, behindPart: 0 })

    // 4. Generated houses across all 8 families + oversize 18x5: readWalls agreement, standability (posts NOT walkable!),
    // cutaway air never picked, and 4-connected diagonal split.
    const cases = []
    for (let k = 0; k < 2; k++) {
      for (const fam of FAMILIES) cases.push([`${fam}#${k}`, generateHouse(fam, roll)])
    }
    cases.push(
      [
        'oversize-18x5',
        ['#w###w###w###w###w', 'w................#', '#................w', 'w................#', '####d########w####'],
      ],
      ['finished-courtyard-l', ['####___', '#..#___', '#..####', '#..#__#', '#..#__#', '#######']],
      ['finished-garden-wall', ['####___', '#..####', '#..#___', '####___']],
      ['unfinished-u-5x5', ['#___#', '#___#', '#___#', '#___#', '#####']],
    )

    for (const [label, rows] of cases) {
      const said = `${label} (SEED=${seed})`
      const expected = readWalls(rows, { maxSide: Math.max(16, rows[0].length, rows.length) })
      expect(expected.ok, said).toBe(true)

      await layTestRows(page, rows)
      const check = await page.evaluate(
        ([ox, oz, w, h]) => {
          const plan = roomPlan()
          const north = []
          const west = []
          const solid = []
          const standErr = []
          const crossErr = []
          const cluster = plan.byCell.get(cell(ox, oz)) ?? plan.clusters[0]
          const northGrid = Array.from({ length: h + 1 }, () => Array.from({ length: w }, () => '.'))
          const westGrid = Array.from({ length: h }, () => Array.from({ length: w + 1 }, () => '.'))
          const solidGrid = Array.from({ length: h }, () => Array.from({ length: w }, () => '.'))
          const sym = (k) => (k === 'wall' ? '#' : k === 'window' ? 'w' : k === 'door' ? 'd' : '.')
          for (const p of cluster.panels) {
            if (p.axis === 0) northGrid[p.ly][p.lx] = sym(p.kind)
            else westGrid[p.ly][p.lx] = sym(p.kind)
          }
          for (const s of cluster.solids) solidGrid[s.lz][s.lx] = '#'
          for (const r of northGrid) north.push(r.join(''))
          for (const r of westGrid) west.push(r.join(''))
          for (const r of solidGrid) solid.push(r.join(''))
          for (let lz = 0; lz < h; lz++) {
            for (let lx = 0; lx < w; lx++) {
              const c = cell(ox + lx, oz + lz)
              const o = partAt(c)
              const hasSolidThing = cluster.thingsByCell
                .get(c)
                ?.some((th) => catalogPieces.get(th.piece)?.passes !== 'flat')
              // Non-furniture building cells must match readWalls.standable (posts/pockets are NOT walkable!).
              if (o >= FLOOR && !hasSolidThing) {
                const wantStand = cluster.walls.standable(lx, lz)
                if (walkable(c) !== wantStand) standErr.push(`${lx},${lz}:got=${walkable(c)}:want=${wantStand}`)
              }
              if (lx + 1 < w) {
                const want = cluster.walls.canCross(lx, lz, lx + 1, lz)
                if (roomCanCross(c, cell(ox + lx + 1, oz + lz)) !== want) crossErr.push(`E@${lx},${lz}`)
              }
              if (lz + 1 < h) {
                const want = cluster.walls.canCross(lx, lz, lx, lz + 1)
                if (roomCanCross(c, cell(ox + lx, oz + lz + 1)) !== want) crossErr.push(`S@${lx},${lz}`)
              }
            }
          }
          // Cutaway safety: no cut box extends above ROOM_CUT_H, picking cut-away air does not hit that panel,
          // finished houses match outSide-only cutaway across all angles, and unfinished rings keep inner panels low at all 360° (no 23° popup).
          const floating = []
          const cutPicked = []
          const cutRuleErr = []
          const hasFloor = cluster.rows.some((r) => [...r].some((ch) => !'_#wd'.includes(ch)))
          const savedA = camera.a
          for (let deg = 0; deg < 360; deg += 15) {
            camera.a = (deg * PI) / 180
            for (const p of cluster.panels) {
              const got = roomPanelCut(p, true)
              const inner = (p.axis === 0 && p.ly > 0 && p.ly < h) || (p.axis === 1 && p.lx > 0 && p.lx < w)
              const want = hasFloor ? roomCutSide(p.outSide) : inner || roomCutSide(p.outSide)
              if (got !== want) cutRuleErr.push(`${deg}deg:${p.axis}:${p.lx},${p.ly}:got=${got}:want=${want}`)
            }
          }
          camera.a = savedA
          for (const p of cluster.panels) {
            if (!roomPanelCut(p, true)) continue
            for (const slab of p.slabs) {
              const boxes = roomSlabBoxes(p.kind, true, p.outSide < 0, slab.u0, slab.u1)
              for (const [, by, , , bh] of boxes) {
                if (by - bh / 2 < ROOM_FLOOR_H - 1e-4 || by + bh / 2 > ROOM_FLOOR_H + ROOM_CUT_H + 1e-4) {
                  floating.push([p.kind, by, bh])
                }
              }
            }
            const wx = cluster.minX + p.mx
            const wz = cluster.minZ + p.mz
            const ownerC = cell(cluster.minX + p.ox, cluster.minZ + p.oz)
            const base = centerStep(ownerC) * zoomY
            const [px, py] = project(wx, wz, base + ROOM_FLOOR_H + 0.75)
            const [gx, gz] = ground(px, py)
            const hitCell = roomPickPart(px, py, gx, gz)
            if (hitCell === ownerC && roomPickedKind === 'panel' && pickedAt - base > ROOM_FLOOR_H + 0.65) {
              cutPicked.push([p.lx, p.ly, pickedAt - base])
            }
          }
          return { north, west, solid, standErr, crossErr, floating, cutPicked, cutRuleErr }
        },
        [710, 710, rows[0].length, rows.length],
      )

      expect(check.north, said + ' north').toEqual(expected.north)
      expect(check.west, said + ' west').toEqual(expected.west)
      expect(check.solid, said + ' solid').toEqual(expected.solid)
      expect(check.standErr, said + ' standable (posts/pockets must block)').toEqual([])
      expect(check.crossErr, said + ' cross').toEqual([])
      expect(check.floating, said + ' floating cut boxes').toEqual([])
      expect(check.cutPicked, said + ' picked cut-away air').toEqual([])
      expect(
        check.cutRuleErr,
        said + ' cutaway matches outSide on finished houses & stays low without popup on unfinished',
      ).toEqual([])
    }

    // Diagonal corner touch remains 2 separate clusters (4-connected).
    const cornerSplit = await page.evaluate(() => {
      for (const i of draft.keys()) setCell(i)
      if (ROOM_MEASURES) savingReplaceBuildings([])
      const ox = FX
      const oz = FZ
      for (const [x, z] of [
        [0, 0],
        [1, 0],
        [0, 1],
        [1, 1],
        [2, 2],
        [3, 2],
        [2, 3],
        [3, 3],
      ]) {
        setCell(cell(ox + x, oz + z), addItem(0, WALL))
      }
      const plan = roomPlan()
      camera.x = ox + 0.5
      camera.z = oz + 0.5
      return { clusters: plan.clusters.length, nearSize: nearbyFootprint().size }
    })
    expect(cornerSplit).toEqual({ clusters: 2, nearSize: 4 })
  })
})

test.describe('real walking, arrow keys, play taps, and goal reachability', () => {
  test('real clicks and arrow keys obey walls, panels, furniture crossing, and reachability', async ({ page }) => {
    test.setTimeout(90_000)
    const { reach } = await workRules()
    const roll = dice(9200)
    await openRoomPage(page, 'Room-Build')

    // 1. Walk mode via real clicks and real keyboard arrows on a room with an interior wall & door.
    await layTestRows(page, ['#####', '#...#', '#.#.#', '#...#', '##d##'])
    await page.evaluate(() => {
      buildingView('walk')
      // Place walker right outside the south-west wall cell (710 + 1, 710 + 5) so moving north hits the south wall!
      const start = cell(710 + 1, 710 + 5)
      walker.at = start
      walker.path = [start]
      camera.a = 0
      camera.p = ROOM_PITCH
      camera.x = 710 + 2.5
      camera.z = 710 + 2.5
      camera.span = 11
      bounds()
      render()
    })

    // Real ArrowUp key tries to cross straight north through the south wall -> must refuse!
    await page.keyboard.press('ArrowUp')
    const keyBlocked = await page.evaluate(() => ({
      at: walker.at,
      pathLen: walker.path.length,
      msg: message,
    }))
    expect(keyBlocked.at).toBe(710 + 1 + 1536 * (710 + 5))
    expect(keyBlocked.pathLen).toBe(1)
    expect(keyBlocked.msg).toContain('入れません')

    // Now set view to -45°/39° so north wall is uncut and clearly visible.
    await page.evaluate(() => {
      camera.a = ROOM_YAW
      camera.p = ROOM_PITCH
      roomFitBox(710, 710, 710 + 5, 710 + 6)
      stop()
      render()
    })

    // Real click on the UPPER PANEL of north wall cell (710 + 2, 710) -> tap() panel check refuses!
    const wallPanelPt = await projectPoint(page, 710 + 2.5, 710 + 0.06, 0.75)
    await page.mouse.click(wallPanelPt[0], wallPanelPt[1])
    const tappedWall = await page.evaluate(() => ({ pathLen: walker.path.length, msg: message }))
    expect(tappedWall.pathLen, 'tapping wall panel in walk mode does not start a walk').toBe(1)
    expect(tappedWall.msg).toContain('入れません')

    // Real click on the FLOOR of that SAME north wall cell (710 + 2, 710 + 0.75) -> pathfinds via the door!
    const wallFloorPt = await projectPoint(page, 710 + 2.5, 710 + 0.75, 0.06)
    await page.mouse.click(wallFloorPt[0], wallFloorPt[1])
    const walkedToWallFloor = await page.evaluate(() => {
      const p = [...walker.path]
      const illegal = []
      for (let k = 1; k < p.length; k++) {
        if (!roomCanCross(p[k - 1], p[k])) illegal.push([p[k - 1], p[k]])
      }
      const doorCell = cell(710 + 2, 710 + 4)
      return {
        dest: p.at(-1),
        wantDest: cell(710 + 2, 710),
        passedDoor: p.includes(doorCell),
        illegal,
      }
    })
    expect(walkedToWallFloor.dest, 'floor of wall cell is walkable via real click').toBe(walkedToWallFloor.wantDest)
    expect(walkedToWallFloor.passedDoor, 'path goes through door, never through solid wall').toBe(true)
    expect(walkedToWallFloor.illegal).toEqual([])

    // 2. Play mode via real clicks: old wall rule would reject wall-cell floor; missing crossing check would walk to wrong side of bed!
    await page.evaluate(() => {
      const work = {
        format: 'goccha.building',
        version: 2,
        title: 'あそび検証',
        author: 'テスト',
        note: '',
        goals: ['bed'],
        parent: null,
        building: {
          at: [0, 0],
          use: 'house',
          storeys: [
            {
              rows: ['#####', '#.#.#', '#.#.#', '#...#', '##d##'],
              things: [{ piece: 'bed', at: [1, 1], facing: 'south' }],
            },
          ],
        },
      }
      startPlay({ kind: 'kept', work, id: null, key: null, plays: [] })
      // Enter through the door onto (2, 1) — separated from bed 'b' at (1, 1) by the interior wall at (2, 1)'s west edge!
      const gx = playing.ground.x
      const gz = playing.ground.z
      const behindWall = cell(gx + 2, gz + 1)
      arrive(cell(gx + 2, gz + 4), playing.t0 + 200)
      arrive(behindWall, playing.t0 + 600)
      walker.at = behindWall
      walker.path = [behindWall]
      playing.plan = []
      camera.a = ROOM_YAW
      camera.p = ROOM_PITCH
      roomFitBox(gx, gz, gx + 5, gz + 5)
      stop()
      render()
    })

    // Goal must NOT be found through the interior wall!
    expect(await page.evaluate(() => playing.left)).toEqual(['bed'])

    // Click the FLOOR of wall cell (3, 0) inside the room -> MUST walk there (fails if playTap uses old `isWall(o) && o !== DOOR`!).
    const playWallFloorPt = await page.evaluate(() => {
      const wx = playing.ground.x + 3.5
      const wz = playing.ground.z + 0.75
      const [px, py] = project(wx, wz, elevation(wx, wz) + 0.06)
      const r = canvas.getBoundingClientRect()
      return [r.left + px, r.top + py]
    })
    await page.mouse.click(playWallFloorPt[0], playWallFloorPt[1])
    const playFloorWalk = await page.evaluate(() => ({
      dest: walker.path.at(-1),
      want: cell(playing.ground.x + 3, playing.ground.z),
      misses: playing.misses.length,
    }))
    expect(playFloorWalk.dest, 'playTap walks onto floor of wall cell').toBe(playFloorWalk.want)
    expect(playFloorWalk.misses).toBe(0)

    // Reset walker back to (2, 1) right across the wall from bed 'b' at (1, 1), turn view to +45° so the bed
    // is unobstructed in front of the interior wall, then click the BED directly!
    // playTap MUST route around the wall to (1, 2) (south of bed), NEVER stay at (2, 1) across the wall!
    await page.evaluate(() => {
      const gx = playing.ground.x
      const gz = playing.ground.z
      const behindWall = cell(gx + 2, gz + 1)
      walker.at = behindWall
      walker.path = [behindWall]
      playing.at = behindWall
      playing.plan = []
      camera.a = PI / 4
      camera.p = ROOM_PITCH
      roomFitBox(gx, gz, gx + 5, gz + 5)
      stop()
      render()
    })
    const bedPt = await page.evaluate(() => {
      const [bx, bz] = playing.work.building.storeys[0].things[0].at
      const wx = playing.ground.x + bx + 0.5
      const wz = playing.ground.z + bz + 0.5
      const [px, py] = project(wx, wz, elevation(wx, wz) + 0.35)
      const r = canvas.getBoundingClientRect()
      return [r.left + px, r.top + py]
    })
    await page.mouse.click(bedPt[0], bedPt[1])
    const bedRoute = await page.evaluate(() => {
      const gx = playing.ground.x
      const gz = playing.ground.z
      const [bx, bz] = playing.work.building.storeys[0].things[0].at
      const dest = walker.path.at(-1)
      const openSide = cell(gx + bx, gz + bz + 1)
      const behindWall = cell(gx + 2, gz + 1)
      const badStep = walker.path.some((c, k) => k > 0 && !roomCanCross(walker.path[k - 1], c))
      return { dest, openSide, behindWall, badStep }
    })
    expect(bedRoute.dest, 'clicking bed routes to its open south side, never across the wall').toBe(bedRoute.openSide)
    expect(bedRoute.badStep).toBe(false)
    await page.evaluate(() => leavePlay())

    // 3. Over 24 generated houses, every goal `work.mjs` reach() calls reachable (barring isolated-door posts) can be found.
    const playableFamilies = ['ragged', 'courtyard', 'innerWall', 'lShape', 'corridor', 'oneCellRoom']
    let checkedGoals = 0
    for (let n = 0; n < 24; n++) {
      const fam = playableFamilies[n % playableFamilies.length]
      const rows = generateHouse(fam, roll)
      const oldReach = reach(rows)
      const goals = [...oldReach.found]
      if (!goals.length) continue
      checkedGoals += goals.length
      const pieceOf = { b: 'bed', c: 'reception_desk', t: 'tavern_table', f: 'campfire', r: 'round_rug' }
      const goalOf = { b: 'bed', c: 'reception_desk', t: 'tavern_table', f: 'campfire' }
      const things = []
      const cleanRows = rows.map((row, rz) =>
        [...row]
          .map((ch, rx) => {
            if (pieceOf[ch]) {
              things.push({ piece: pieceOf[ch], at: [rx, rz], facing: 'south' })
              return '.'
            }
            return ch
          })
          .join(''),
      )
      const work = {
        format: 'goccha.building',
        version: 2,
        title: `家${n}`,
        author: 'テスト',
        note: '',
        goals: goals.map((g) => goalOf[g] ?? g),
        parent: null,
        building: { at: [0, 0], use: 'house', storeys: [{ rows: cleanRows, things }] },
      }
      const reached = await page.evaluate(
        ({ w, rawRows, rawGoals }) => {
          startPlay({ kind: 'kept', work: w, id: null, key: null, plays: [] })
          const start = walker.at
          const gx0 = playing.ground.x
          const gz0 = playing.ground.z
          const missing = []
          for (const g of rawGoals) {
            let foundGoal = false
            for (let rz = 0; rz < rawRows.length && !foundGoal; rz++) {
              for (let rx = 0; rx < rawRows[0].length && !foundGoal; rx++) {
                if (rawRows[rz][rx] !== g) continue
                const gc = cell(gx0 + rx, gz0 + rz)
                for (const nb of [gc + 1, gc - 1, gc + W, gc - W]) {
                  if (!walkable(nb) || !roomCanCross(nb, gc)) continue
                  if (nb === start || pathfind([start, nb]).length > 0) {
                    foundGoal = true
                    break
                  }
                }
              }
            }
            if (!foundGoal) missing.push(g)
          }
          leavePlay()
          return missing
        },
        { w: work, rawRows: rows, rawGoals: goals },
      )
      expect(reached, `${fam}#${n} (SEED=${seed}) rows=${rows.join('/')}`).toEqual([])
    }
    expect(checkedGoals).toBeGreaterThan(15)
  })
})

test.describe('eraser outline, shift preview, diff cache, and ground-only non-dirty', () => {
  test('hovering middle of wall line outlines all 3 disappearing panels, shows post footprints, and caches diff across resting & ground edits', async ({
    page,
  }) => {
    await openRoomPage(page, 'Room-Build')
    await layTestRows(page, ['###'])
    await page.evaluate(() => {
      takeEraser()
      render()
    })

    // Hover real mouse over the middle wall panel of '###'.
    const midPt = await projectPoint(page, 710 + 1.5, 710 + 0.06, 0.7)
    const leftEdgePt = await projectPoint(page, 710 + 0.1, 710 + 0.06, 0.7)
    const rightEdgePt = await projectPoint(page, 710 + 2.9, 710 + 0.06, 0.7)
    await page.mouse.move(midPt[0], midPt[1])
    await page.evaluate(() => render())

    const eraserUi = await page.evaluate(() => {
      const brushBox = $('brush').getBBox()
      const shiftD = $('roomShift')?.getAttribute('d') ?? ''
      const plan0 = roomPlan()
      const diff0 = roomDiffCache?.diff ?? null
      // Resting render: neither plan nor diff should recompute.
      render()
      const samePlanAfterRest = roomPlan() === plan0
      const sameDiffAfterRest = roomDiffCache?.diff === diff0
      // Ground-only edit outside the building: syncDraft must NOT mark buildings dirty!
      setCell(cell(710 - 2, 710 - 2), 1)
      render()
      const samePlanAfterGround = roomPlan() === plan0
      return {
        brushLeft: brushBox.x,
        brushRight: brushBox.x + brushBox.width,
        shiftHasTwoPosts: (shiftD.match(/Z/g) ?? []).length === 2,
        samePlanAfterRest,
        sameDiffAfterRest,
        samePlanAfterGround,
      }
    })
    const expectedSpan = Math.abs(rightEdgePt[0] - leftEdgePt[0])
    expect(
      eraserUi.brushRight - eraserUi.brushLeft,
      'eraser outline spans all 3 disappearing wall panels (requires roomBodyOf)',
    ).toBeGreaterThan(expectedSpan * 0.85)
    expect(eraserUi.shiftHasTwoPosts, 'shift preview shows 2 post footprints').toBe(true)
    expect(eraserUi.samePlanAfterRest).toBe(true)
    expect(eraserUi.sameDiffAfterRest).toBe(true)
    expect(eraserUi.samePlanAfterGround).toBe(true)

    // Hovering a room corner (which moves 2 wall panels inward without creating posts) must draw 2 open foot lines in #roomShift.
    await layTestRows(page, ['#####', '#...#', '#...#', '#...#', '##d##'])
    await page.evaluate(() => {
      takeEraser()
      render()
    })
    const cornerPt = await projectPoint(page, 710 + 0.5, 710 + 0.06, 0.7)
    await page.mouse.move(cornerPt[0], cornerPt[1])
    await page.evaluate(() => render())
    const footLines = await page.evaluate(() => {
      const shiftD = $('roomShift')?.getAttribute('d') ?? ''
      return {
        segments: (shiftD.match(/M/g) ?? []).length,
        closedPolys: (shiftD.match(/Z/g) ?? []).length,
      }
    })
    expect(footLines, 'eraser preview draws 2 open wall foot lines (not post outlines only)').toEqual({
      segments: 2,
      closedPolys: 0,
    })
  })
})

test.describe('owner decision: closed ring of walls gets its floor', () => {
  test('closing a ring lays floor, one undo reverts both, courtyard stays away, nudges move both, and garden walls stay unfloored', async ({
    browser,
  }) => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 664 }, hasTouch: true, isMobile: true })
    const page = await ctx.newPage()
    await openRoomPage(page, 'Room-Build')

    const countInterior = (ox, oz, w, h, expectedPart) =>
      page.evaluate(
        ([lx, lz, sw, sh, p]) => {
          let n = 0
          for (let z = 1; z < sh - 1; z++) {
            for (let x = 1; x < sw - 1; x++) if (partAt(cell(lx + x, lz + z)) === p) n++
          }
          return n
        },
        [ox, oz, w, h, expectedPart],
      )

    // 1. Close a 4x4 ring with real mouse drags -> 4 interior cells get FLOOR; ONE 「1つもどす」 removes wall & floor!
    await clearFlatSite(page, FX, FZ, 6, 6)
    await page.evaluate(() => {
      choosePart(WALL)
      render()
    })
    const dragCells = async (coords) => {
      const pts = []
      for (const [dx, dz] of coords) pts.push(await projectPoint(page, FX + dx + 0.5, FZ + dz + 0.5, 0.05))
      await page.mouse.move(pts[0][0], pts[0][1])
      await page.mouse.down()
      for (let k = 1; k < pts.length; k++) await page.mouse.move(pts[k][0], pts[k][1], { steps: 4 })
      await page.mouse.up()
    }
    // Draw U-shape (3 sides) -> still open, 0 interior floor.
    await dragCells([
      [0, 3],
      [0, 2],
      [0, 1],
      [0, 0],
      [1, 0],
      [2, 0],
      [3, 0],
      [3, 1],
      [3, 2],
      [3, 3],
    ])
    expect(await countInterior(FX, FZ, 4, 4, 6), 'open U-ring gets no floor').toBe(0)
    // Close south wall -> 2x2 = 4 interior floor cells appear automatically!
    await dragCells([
      [0, 3],
      [1, 3],
      [2, 3],
      [3, 3],
    ])
    expect(await countInterior(FX, FZ, 4, 4, 6), 'closed 4x4 ring auto-floors all 4 interior cells').toBe(4)

    // ONE click on 「1つもどす」 removes both the closing south wall AND all 4 auto-floor cells.
    await page.locator('#undo').click()
    expect(await countInterior(FX, FZ, 4, 4, 6), 'one undo takes back auto-floor').toBe(0)
    expect(
      await page.evaluate(() => [1, 2].map((x) => partAt(cell(FX + x, FZ + 3)))),
      'one undo takes back closing wall line too',
    ).toEqual([0, 0])

    // 2. Closing a 1-cell gap beside the near corner by clicking the CENTER of the gap with WINDOW, then undo + DOOR, lays floor.
    await dragCells([
      [0, 3],
      [1, 3],
    ])
    expect(await countInterior(FX, FZ, 4, 4, 6)).toBe(0)
    const gapCenterPt = await projectPoint(page, FX + 2.5, FZ + 3.5, 0.05)
    await page.evaluate(() => {
      choosePart(WINDOW)
      render()
    })
    await page.mouse.click(gapCenterPt[0], gapCenterPt[1])
    expect(await countInterior(FX, FZ, 4, 4, 6), 'single tap of WINDOW at gap center lays floor').toBe(4)
    expect(await page.evaluate(() => [partAt(cell(FX + 2, FZ + 3)), partAt(cell(FX + 3, FZ + 3))])).toEqual([8, 7])

    // Undo and re-close the same near-corner gap at its exact center with DOOR.
    await page.locator('#undo').click()
    expect(await countInterior(FX, FZ, 4, 4, 6)).toBe(0)
    await page.evaluate(() => {
      choosePart(DOOR)
      render()
    })
    await page.mouse.click(gapCenterPt[0], gapCenterPt[1])
    expect(await countInterior(FX, FZ, 4, 4, 6), 'single tap of DOOR at gap center lays floor').toBe(4)
    expect(await page.evaluate(() => [partAt(cell(FX + 2, FZ + 3)), partAt(cell(FX + 3, FZ + 3))])).toEqual([9, 7])

    // 2b. Dragging the FAR (north) side of a 5x5 U-shape from (0,0) to (4,0) must not skip (3,0) and must close & floor.
    await clearFlatSite(page, 710, 710, 5, 5)
    await page.evaluate(() => {
      for (let z = 1; z < 5; z++) setCell(cell(710, 710 + z), addItem(0, WALL))
      for (let z = 1; z < 5; z++) setCell(cell(710 + 4, 710 + z), addItem(0, WALL))
      for (let x = 0; x < 5; x++) setCell(cell(710 + x, 710 + 4), addItem(0, WALL))
      choosePart(WALL)
      roomFitBox(710, 710, 715, 715)
      stop()
      render()
    })
    const farPts = []
    for (let x = 0; x < 5; x++) farPts.push(await projectPoint(page, 710 + x + 0.5, 710 + 0.5, 0.05))
    await page.mouse.move(farPts[0][0], farPts[0][1])
    await page.mouse.down()
    for (let k = 1; k < farPts.length; k++) await page.mouse.move(farPts[k][0], farPts[k][1], { steps: 6 })
    await page.mouse.up()
    expect(
      await page.evaluate(() => ({
        northRow: [0, 1, 2, 3, 4].map((x) => partAt(cell(710 + x, 710))),
        interiorFloors: (() => {
          let n = 0
          for (let z = 1; z <= 3; z++) for (let x = 1; x <= 3; x++) if (partAt(cell(710 + x, 710 + z)) === FLOOR) n++
          return n
        })(),
      })),
      'dragging far side of 5x5 U closes without skipping (3,0) and lays all 9 floor cells',
    ).toEqual({ northRow: [7, 7, 7, 7, 7], interiorFloors: 9 })

    // Restore the 4x4 closed ring at (FX, FZ) for courtyard persistence check below.
    await clearFlatSite(page, FX, FZ, 6, 6)
    await page.evaluate(() => {
      for (let z = 0; z < 4; z++) {
        for (let x = 0; x < 4; x++) {
          const edge = x === 0 || x === 3 || z === 0 || z === 3
          setCell(cell(FX + x, FZ + z), addItem(0, edge ? WALL : FLOOR))
        }
      }
      roomFitBox(FX, FZ, FX + 4, FZ + 4)
      stop()
      render()
    })

    // 3. Erase floor inside to make a courtyard; changing a wall elsewhere later must NOT re-fill the courtyard!
    await page.evaluate(() => {
      takeEraser()
      render()
    })
    const floorPt = await projectPoint(page, FX + 1.5, FZ + 1.5, 0.06)
    await page.mouse.click(floorPt[0], floorPt[1])
    expect(await page.evaluate(() => partAt(cell(FX + 1, FZ + 1)))).toBe(0)

    await page.evaluate(() => {
      choosePart(WINDOW)
      render()
    })
    const northWallPt = await projectPoint(page, FX + 1.5, FZ + 0.06, 0.7)
    await page.mouse.click(northWallPt[0], northWallPt[1])
    expect(
      await page.evaluate(() => ({
        winPlaced: partAt(cell(FX + 1, FZ)) === WINDOW,
        courtyardStillEmpty: partAt(cell(FX + 1, FZ + 1)) === 0,
      })),
    ).toEqual({ winPlaced: true, courtyardStillEmpty: true })

    // 4. Touch nudge arrows move a closed ring's walls and floor together, and nudging a piece into a gap closes & floors!
    await clearFlatSite(page, FX, FZ, 7, 7)
    const nudgeRes = await page.evaluate(() => {
      choosePart(WALL)
      // Simulate one touch stroke drawing a closed 3x3 ring at (FX..FX + 2, FZ..FZ + 2).
      const ring = [
        [0, 0],
        [1, 0],
        [2, 0],
        [2, 1],
        [2, 2],
        [1, 2],
        [0, 2],
        [0, 1],
      ].map(([x, z]) => cell(FX + x, FZ + z))
      beginStroke({ offsetX: 0, offsetY: 0, pointerId: 1, timeStamp: performance.now() }, ring[0])
      stroke.touch = true
      for (let k = 1; k < ring.length; k++) extendStroke(ring[k])
      endStroke({ pointerId: 1, type: 'pointerup', timeStamp: performance.now() })
      const beforeCenter = partAt(cell(FX + 1, FZ + 1))
      // Nudge once using stepOnMap(1, 0) -> moves walls AND floor together!
      const [du, dv] = stepOnMap(1, 0)
      nudge(1, 0)
      const oldCenter = partAt(cell(FX + 1, FZ + 1))
      const newCenter = partAt(cell(FX + 1 + du, FZ + 1 + dv))
      const newWall = partAt(cell(FX + du, FZ + dv))
      historyStep(true)
      const afterUndo = partAt(cell(FX + 1 + du, FZ + 1 + dv))
      return { beforeCenter, oldCenter, newCenter, newWall, afterUndo }
    })
    expect(nudgeRes).toEqual({ beforeCenter: 6, oldCenter: 7, newCenter: 6, newWall: 7, afterUndo: 0 })

    // Nudging a single piece INTO a 1-cell gap closes the ring and lays floor!
    await clearFlatSite(page, FX, FZ, 7, 7)
    const gapNudge = await page.evaluate(() => {
      choosePart(WALL)
      // Lay 3x3 ring missing (FX + 1, FZ + 2) at bottom middle.
      for (const [x, z] of [
        [0, 0],
        [1, 0],
        [2, 0],
        [2, 1],
        [2, 2],
        [0, 2],
        [0, 1],
      ]) {
        setCell(cell(FX + x, FZ + z), addItem(0, WALL))
      }
      // Place 1 piece 1 step away from the gap, then nudge it into the gap!
      const [du, dv] = stepOnMap(0, -1)
      const startC = cell(FX + 1 - du, FZ + 2 - dv)
      beginStroke({ offsetX: 0, offsetY: 0, pointerId: 2, timeStamp: performance.now() }, startC)
      stroke.touch = true
      endStroke({ pointerId: 2, type: 'pointerup', timeStamp: performance.now() })
      const beforeNudge = partAt(cell(FX + 1, FZ + 1))
      nudge(0, -1)
      const afterNudge = partAt(cell(FX + 1, FZ + 1))
      return { beforeNudge, afterNudge }
    })
    expect(gapNudge).toEqual({ beforeNudge: 0, afterNudge: 6 })

    // 5. Garden wall refusals: water, slope, tree standing inside, ring > 16 wide, full map -> NO floor at all, nothing removed!
    // Also an existing bed inside stays untouched while empty cells around it DO get floored.
    const refusals = await page.evaluate(() => {
      const closeRing = (ox, oz, w, h) => {
        choosePart(WALL)
        for (let z = 0; z < h; z++) {
          for (let x = 0; x < w; x++) {
            const edge = x === 0 || z === 0 || x === w - 1 || z === h - 1
            if (edge && !(z === h - 1 && x === 1)) setCell(cell(ox + x, oz + z), addItem(0, WALL))
          }
        }
        const closeCell = cell(ox + 1, oz + h - 1)
        beginStroke({ offsetX: 0, offsetY: 0, pointerId: 3, timeStamp: performance.now() }, closeCell)
        endStroke({ pointerId: 3, type: 'pointerup', timeStamp: performance.now() })
      }
      const resetArea = (ox, oz, w, h) => {
        for (const i of draft.keys()) setCell(i)
        if (ROOM_MEASURES) savingReplaceBuildings([])
        for (const j of raised.keys()) writeHeight(j)
        const level = baseHeights[corner(ox, oz)]
        for (let z = oz - 1; z <= oz + h + 1; z++) {
          for (let x = ox - 1; x <= ox + w + 1; x++) {
            writeHeight(corner(x, z), level)
            if (z < oz + h + 1 && x < ox + w + 1) setCell(cell(x, z), 0)
          }
        }
      }
      const countFloor = (ox, oz, w, h) => {
        let n = 0
        for (let z = 1; z < h - 1; z++) for (let x = 1; x < w - 1; x++) if (partAt(cell(ox + x, oz + z)) === FLOOR) n++
        return n
      }

      // (a) Water inside
      resetArea(FX, FZ, 4, 4)
      setCell(cell(FX + 1, FZ + 1), 3) // water
      closeRing(FX, FZ, 4, 4)
      const waterFloors = countFloor(FX, FZ, 4, 4)

      // (b) Slope inside
      resetArea(FX, FZ, 4, 4)
      writeHeight(corner(FX + 1, FZ + 1), baseHeights[corner(FX, FZ)] + 1)
      closeRing(FX, FZ, 4, 4)
      const slopeFloors = countFloor(FX, FZ, 4, 4)

      // (c) Tree standing inside: tree stays AND no floor
      resetArea(FX, FZ, 4, 4)
      setCell(cell(FX + 1, FZ + 1), addItem(0, TREE))
      closeRing(FX, FZ, 4, 4)
      const treeFloors = countFloor(FX, FZ, 4, 4)
      const treeKept = Math.floor(valueNow(cell(FX + 1, FZ + 1)) / 8) === TREE

      // (d) Ring wider or deeper than 16 (17x4 and 4x17)
      resetArea(FX - 8, FZ, 17, 4)
      closeRing(FX - 8, FZ, 17, 4)
      const wideFloors = countFloor(FX - 8, FZ, 17, 4)

      resetArea(710, 708, 4, 17)
      closeRing(710, 708, 4, 17)
      const tallFloors = countFloor(710, 708, 4, 17)

      // (d2) Pre-stroke building hanging together only by corner floor tiles:
      // two wall L-arms bridged by floor at (4,0) and (0,4) already 4-enclose the 3x3 courtyard;
      // adding an outer wall nib must NOT treat them as separate pre-stroke walls or floor the courtyard!
      resetArea(710, 710, 7, 7)
      const cornerBridgeRows = ['####.', '#___#', '#___#', '#___#', '.####']
      cornerBridgeRows.forEach((row, rz) => {
        ;[...row].forEach((ch, cx) => {
          if (ch !== '_') setCell(cell(711 + cx, 711 + rz), addItem(0, legend[ch]))
        })
      })
      const nibCell = cell(713, 710)
      beginStroke({ offsetX: 0, offsetY: 0, pointerId: 3, timeStamp: performance.now() }, nibCell)
      endStroke({ pointerId: 3, type: 'pointerup', timeStamp: performance.now() })
      const cornerFloorBridgeFloors = countFloor(711, 711, 5, 5)

      // (e) Existing bed inside: bed stays AND the other 3 cells get floored!
      resetArea(FX, FZ, 4, 4)
      setCell(cell(FX + 1, FZ + 1), addItem(0, FLOOR))
      const bedCluster = roomPlan().byCell.get(cell(FX + 1, FZ + 1))
      furnPlaceFloorOrWall(bedCluster, 'bed', FX + 1 - bedCluster.minX, FZ + 1 - bedCluster.minZ, 0)
      closeRing(FX, FZ, 4, 4)
      const bedKept = Boolean(
        roomPlan()
          .byCell.get(cell(FX + 1, FZ + 1))
          ?.thingsByCell.has(cell(FX + 1, FZ + 1)),
      )
      const aroundBedFloors = countFloor(FX, FZ, 4, 4)

      // (f) Full map (4096 cap): only 2 slots free for 4 interior cells -> lays 0 floor (no partial floor!).
      resetArea(FX, FZ, 4, 4)
      // Fill distant dummy road cells until draft.size === MAX_CELLS - 3 (1 for closeCell, leaving only 2 free < 4).
      for (let z = 0; z < 4; z++) {
        for (let x = 0; x < 4; x++) {
          const edge = x === 0 || z === 0 || x === 3 || z === 3
          if (edge && !(z === 3 && x === 1)) setCell(cell(FX + x, FZ + z), addItem(0, WALL))
        }
      }
      // Make interior cells untouched (delete from draft so adding FLOOR needs 4 new draft slots).
      for (let z = 1; z <= 2; z++) for (let x = 1; x <= 2; x++) draft.delete(cell(FX + x, FZ + z))
      let fillX = 10
      let fillZ = 10
      while ((ROOM_MEASURES ? savingChangedCellCount() : draft.size) < MAX_CELLS - 3) {
        const c = cell(fillX, fillZ)
        if (!draft.has(c) && !locked(c) && allowed(c, 1)) draft.set(c, 1)
        fillX++
        if (fillX > 200) {
          fillX = 10
          fillZ++
        }
      }
      const closeCell = cell(FX + 1, FZ + 3)
      beginStroke({ offsetX: 0, offsetY: 0, pointerId: 4, timeStamp: performance.now() }, closeCell)
      endStroke({ pointerId: 4, type: 'pointerup', timeStamp: performance.now() })
      const fullMapFloors = countFloor(FX, FZ, 4, 4)

      // (g) Ring around a pre-existing floorless 3x3 ring (712..714 inside 710..716):
      // outer moat gets 16 floor cells; inner courtyard (713, 713) stays unfloored.
      resetArea(710, 710, 7, 7)
      for (let z = 2; z <= 4; z++) {
        for (let x = 2; x <= 4; x++) {
          if (x === 2 || x === 4 || z === 2 || z === 4) setCell(cell(710 + x, 710 + z), addItem(0, WALL))
        }
      }
      closeRing(710, 710, 7, 7)
      const ringInRingMoat = countFloor(710, 710, 7, 7)
      const ringInRingInner = partAt(cell(713, 713))

      // (h) Same ring-in-ring with WATER inside the inner courtyard (713, 713):
      // water inside the inner ring must NOT prevent the newly closed outer moat from getting its 16 floor cells.
      resetArea(710, 710, 7, 7)
      for (let z = 2; z <= 4; z++) {
        for (let x = 2; x <= 4; x++) {
          if (x === 2 || x === 4 || z === 2 || z === 4) setCell(cell(710 + x, 710 + z), addItem(0, WALL))
        }
      }
      setCell(cell(713, 713), 3) // water inside inner ring
      closeRing(710, 710, 7, 7)
      const ringInRingWaterMoat = countFloor(710, 710, 7, 7)

      return {
        waterFloors,
        slopeFloors,
        treeFloors,
        treeKept,
        wideFloors,
        tallFloors,
        cornerFloorBridgeFloors,
        bedKept,
        aroundBedFloors,
        fullMapFloors,
        ringInRingMoat,
        ringInRingInner,
        ringInRingWaterMoat,
      }
    })
    expect(refusals).toEqual({
      waterFloors: 0,
      slopeFloors: 0,
      treeFloors: 0,
      treeKept: true,
      wideFloors: 0,
      tallFloors: 0,
      cornerFloorBridgeFloors: 0,
      bedKept: true,
      aroundBedFloors: 4,
      fullMapFloors: 0,
      ringInRingMoat: 16,
      ringInRingInner: 0,
      ringInRingWaterMoat: 16,
    })

    // 5b. Property over 60 seeded multi-building groups (rectangles, L-shapes, garden walls, arms,
    // rings in rings, all 4 rotations and the L-notch):
    // - no cell beside/in an open gap is floored,
    // - no two buildings that lay beside each other become one,
    // - no building grows wider or deeper than before auto-floor,
    // - courtyards of other buildings stay as before, while genuinely closed rings DO get floored.
    const rollGroups = dice(9500)
    const groupSeeds = Array.from({ length: 60 }, () => Math.floor(rollGroups(0, 1e9)))
    const multiBuildingErrs = await page.evaluate((seeds) => {
      const ox0 = 700
      const oz0 = 700
      const level = baseHeights[corner(ox0, oz0)]
      const resetFlat = () => {
        for (const i of draft.keys()) setCell(i)
        if (ROOM_MEASURES) savingReplaceBuildings([])
        for (const j of raised.keys()) writeHeight(j)
        for (let z = oz0 - 2; z <= oz0 + 28; z++) {
          for (let x = ox0 - 2; x <= ox0 + 28; x++) {
            writeHeight(corner(x, z), level)
            if (z < oz0 + 28 && x < ox0 + 28) setCell(cell(x, z), 0)
          }
        }
      }
      const rotPt = ([x, z], q) => (q === 0 ? [x, z] : q === 1 ? [-z, x] : q === 2 ? [-x, -z] : [z, -x])
      const fams = [
        'rect-in-l-notch',
        'l-arm-in-frame',
        'rect-beside-gap',
        'garden-wall-beside-gap',
        'ring-in-ring',
        'closed-ring-with-neighbor',
      ]
      const errs = []
      for (let idx = 0; idx < seeds.length; idx++) {
        let s = seeds[idx] >>> 0
        const ri = (a, b) => {
          s = (s * 1664525 + 1013904223) >>> 0
          return a + (s % (b - a + 1))
        }
        const fam = fams[idx % fams.length]
        const famIdx = Math.floor(idx / fams.length)
        const q = famIdx % 4
        const rawPre = []
        const rawStroke = []
        const rawGap = []
        const rawOtherCourtyard = []
        const rawNeighbor = []
        const rawExpectFloor = []
        let expectMerged = false

        if (fam === 'rect-in-l-notch') {
          const w = ri(8, 11)
          const h = ri(8, 11)
          const cutX = ri(4, w - 4)
          const cutZ = ri(4, h - 4)
          const openGap = [cutX + 1, cutZ]
          const closeGap = [2, h - 1]
          for (let z = 0; z < h; z++) {
            for (let x = 0; x < w; x++) {
              if (x >= cutX && z < cutZ) continue
              const edge =
                x === 0 ||
                z === h - 1 ||
                (z === 0 && x < cutX) ||
                (x === w - 1 && z >= cutZ) ||
                (x === cutX - 1 && z < cutZ) ||
                (z === cutZ && x >= cutX)
              if (!edge) continue
              if ((x === openGap[0] && z === openGap[1]) || (x === closeGap[0] && z === closeGap[1])) continue
              rawPre.push([x, z, addItem(0, WALL)])
            }
          }
          rawStroke.push([closeGap[0], closeGap[1], WALL])
          rawGap.push(openGap, [cutX + 1, cutZ + 1], [1, h - 2])
          const nw = ri(3, 5)
          for (let z = 0; z <= cutZ - 2; z++) {
            for (let x = cutX + 1; x < cutX + 1 + nw; x++) {
              const edge = x === cutX + 1 || x === cutX + nw || z === 0 || z === cutZ - 2
              rawPre.push([x, z, addItem(0, edge ? WALL : FLOOR)])
              rawNeighbor.push([x, z])
            }
          }
          rawPre.push([openGap[0], cutZ - 1, addItem(0, WALL)])
          rawNeighbor.push([openGap[0], cutZ - 1])
        } else if (fam === 'l-arm-in-frame') {
          const bw = ri(5, 7)
          const bh = ri(5, 7)
          const armLen = ri(3, 5)
          const openGap = [bw - 1, 2]
          const closeGap = [0, 2]
          for (let z = 0; z < bh; z++) {
            for (let x = 0; x < bw; x++) {
              const edge = x === 0 || x === bw - 1 || z === 0 || z === bh - 1
              if (!edge) continue
              if ((x === openGap[0] && z === openGap[1]) || (x === closeGap[0] && z === closeGap[1])) continue
              rawPre.push([x, z, addItem(0, WALL)])
            }
          }
          for (let k = 1; k <= armLen; k++) rawPre.push([bw - 1 + k, bh - 1, addItem(0, WALL)])
          rawStroke.push([closeGap[0], closeGap[1], WALL])
          rawGap.push(openGap, [bw - 2, 2], [2, 2])
          const nh = Math.max(3, bh - 2)
          for (let z = 0; z < nh; z++) {
            for (let x = bw + 1; x <= bw + 3; x++) {
              const edge = x === bw + 1 || x === bw + 3 || z === 0 || z === nh - 1
              rawPre.push([x, z, addItem(0, edge ? WALL : FLOOR)])
              rawNeighbor.push([x, z])
            }
          }
          rawPre.push([bw, 2, addItem(0, WALL)])
          rawNeighbor.push([bw, 2])
        } else if (fam === 'rect-beside-gap') {
          const bw = ri(4, 6)
          const bh = ri(4, 6)
          const openGap = [2, 0]
          const closeGap = [2, bh - 1]
          for (let z = 0; z < bh; z++) {
            for (let x = 0; x < bw; x++) {
              const edge = x === 0 || x === bw - 1 || z === 0 || z === bh - 1
              if (!edge) continue
              if ((x === openGap[0] && z === openGap[1]) || (x === closeGap[0] && z === closeGap[1])) continue
              rawPre.push([x, z, addItem(0, WALL)])
            }
          }
          rawStroke.push([closeGap[0], closeGap[1], WALL])
          rawGap.push(openGap, [2, 1])
          const aw = ri(5, 12)
          for (let z = -4; z <= -2; z++) {
            for (let x = 0; x < aw; x++) {
              const edge = x === 0 || x === aw - 1 || z === -4 || z === -2
              rawPre.push([x, z, addItem(0, edge ? WALL : FLOOR)])
              rawNeighbor.push([x, z])
            }
          }
          rawPre.push([2, -1, addItem(0, WALL)])
          rawNeighbor.push([2, -1])
        } else if (fam === 'garden-wall-beside-gap') {
          const w = ri(7, 10)
          const h = ri(7, 10)
          const cutX = 4
          const cutZ = 4
          const openGap = [cutX - 1, 1]
          const closeGap = [1, h - 1]
          for (let z = 0; z < h; z++) {
            for (let x = 0; x < w; x++) {
              if (x >= cutX && z < cutZ) continue
              const edge =
                x === 0 ||
                z === h - 1 ||
                (z === 0 && x < cutX) ||
                (x === w - 1 && z >= cutZ) ||
                (x === cutX - 1 && z < cutZ) ||
                (z === cutZ && x >= cutX)
              if (!edge) continue
              if ((x === openGap[0] && z === openGap[1]) || (x === closeGap[0] && z === closeGap[1])) continue
              rawPre.push([x, z, addItem(0, WALL)])
            }
          }
          rawStroke.push([closeGap[0], closeGap[1], WALL])
          rawGap.push(openGap, [cutX - 2, 1], [1, 1])
          for (let z = 0; z <= 2; z++) {
            rawPre.push([cutX + 1, z, addItem(0, WALL)])
            rawNeighbor.push([cutX + 1, z])
          }
          rawPre.push([cutX, 1, addItem(0, WALL)])
          rawNeighbor.push([cutX, 1])
        } else if (fam === 'ring-in-ring') {
          const iw = ri(3, 4)
          const ih = ri(3, 4)
          const ow = iw + 4
          const oh = ih + 4
          const hasWater = famIdx % 2 === 0
          for (let z = 2; z < 2 + ih; z++) {
            for (let x = 2; x < 2 + iw; x++) {
              const edge = x === 2 || x === 1 + iw || z === 2 || z === 1 + ih
              if (edge) rawPre.push([x, z, addItem(0, WALL)])
              else {
                rawOtherCourtyard.push([x, z])
                if (hasWater && x === 3 && z === 3) rawPre.push([x, z, 3])
              }
            }
          }
          const closeGap = [Math.floor(ow / 2), oh - 1]
          for (let z = 0; z < oh; z++) {
            for (let x = 0; x < ow; x++) {
              const edge = x === 0 || x === ow - 1 || z === 0 || z === oh - 1
              if (!edge) continue
              if (x === closeGap[0] && z === closeGap[1]) continue
              rawPre.push([x, z, addItem(0, WALL)])
            }
          }
          rawStroke.push([closeGap[0], closeGap[1], [WALL, WINDOW, DOOR][idx % 3]])
          rawExpectFloor.push([1, 1], [ow - 2, oh - 2])
          expectMerged = true
        } else {
          const w = ri(8, 10)
          const h = ri(8, 10)
          const cutX = 4
          const cutZ = 4
          const closeGap = [cutX + 1, cutZ]
          for (let z = 0; z < h; z++) {
            for (let x = 0; x < w; x++) {
              if (x >= cutX && z < cutZ) continue
              const edge =
                x === 0 ||
                z === h - 1 ||
                (z === 0 && x < cutX) ||
                (x === w - 1 && z >= cutZ) ||
                (x === cutX - 1 && z < cutZ) ||
                (z === cutZ && x >= cutX)
              if (!edge) {
                rawExpectFloor.push([x, z])
                continue
              }
              if (x === closeGap[0] && z === closeGap[1]) continue
              rawPre.push([x, z, addItem(0, WALL)])
            }
          }
          rawStroke.push([closeGap[0], closeGap[1], [WALL, WINDOW, DOOR][idx % 3]])
          // Neighbor 3x3 closed ring with an unfloored courtyard at (cutX + 2, 1):
          // half the cases stand 1 cell away; the other half have a wall stub directly in front of closeGap
          // (so the gap counted as open beforehand and closing it with an own wall must still lay the L's floor
          // while leaving the neighbor's unfloored courtyard untouched).
          for (let z = 0; z <= 2; z++) {
            for (let x = cutX + 1; x <= cutX + 3; x++) {
              const edge = x === cutX + 1 || x === cutX + 3 || z === 0 || z === 2
              if (edge) {
                rawPre.push([x, z, addItem(0, WALL)])
                rawNeighbor.push([x, z])
              } else {
                rawOtherCourtyard.push([x, z])
              }
            }
          }
          if (famIdx % 2 === 1) {
            rawPre.push([closeGap[0], cutZ - 1, addItem(0, WALL)])
            rawNeighbor.push([closeGap[0], cutZ - 1])
            expectMerged = true
          }
        }

        const allPts = [...rawPre.map(([x, z]) => rotPt([x, z], q)), ...rawStroke.map(([x, z]) => rotPt([x, z], q))]
        let minX = Infinity
        let minZ = Infinity
        for (const [x, z] of allPts) {
          if (x < minX) minX = x
          if (z < minZ) minZ = z
        }
        const shift = ([x, z]) => {
          const [rx, rz] = rotPt([x, z], q)
          return [ox0 + 2 + rx - minX, oz0 + 2 + rz - minZ]
        }

        resetFlat()
        for (const [x, z, v] of rawPre) {
          const [sx, sz] = shift([x, z])
          setCell(cell(sx, sz), v)
        }
        const completed = {
          cells: new Map(),
          ...(ROOM_MEASURES && { buildingsBefore: worldBuildings.slice() }),
        }
        for (const [x, z, p] of rawStroke) {
          const [sx, sz] = shift([x, z])
          const c = cell(sx, sz)
          if (!completed.cells.has(c)) completed.cells.set(c, draft.get(c))
          setCell(c, addItem(0, p))
        }
        const beforePlan = roomPlan()
        const [tx, tz] = shift(rawStroke[0])
        const targetCell = cell(tx, tz)
        const beforeTarget = beforePlan.byCell.get(targetCell)
        const beforeW = beforeTarget.width
        const beforeH = beforeTarget.depth
        const beforeClusters = beforePlan.clusters.length

        roomFillEnclosedRings(completed)

        const afterPlan = roomPlan()
        const afterTarget = afterPlan.byCell.get(targetCell)
        for (const pt of rawGap) {
          const [sx, sz] = shift(pt)
          if (partAt(cell(sx, sz)) === FLOOR) errs.push(`${fam}#${idx}:gapFloored`)
        }
        for (const pt of rawOtherCourtyard) {
          const [sx, sz] = shift(pt)
          if (partAt(cell(sx, sz)) === FLOOR) errs.push(`${fam}#${idx}:otherCourtyardFloored`)
        }
        if (!expectMerged && rawNeighbor.length) {
          const [nx, nz] = shift(rawNeighbor[0])
          if (afterPlan.byCell.get(cell(nx, nz)) === afterTarget || afterPlan.clusters.length < beforeClusters) {
            errs.push(`${fam}#${idx}:mergedNeighbor`)
          }
        }
        if (afterTarget.width > beforeW || afterTarget.depth > beforeH) {
          errs.push(`${fam}#${idx}:grew(${beforeW}x${beforeH}->${afterTarget.width}x${afterTarget.depth})`)
        }
        for (const pt of rawExpectFloor) {
          const [sx, sz] = shift(pt)
          if (partAt(cell(sx, sz)) !== FLOOR) errs.push(`${fam}#${idx}:missingFloor`)
        }
      }
      return errs.slice(0, 10)
    }, groupSeeds)
    expect(multiBuildingErrs, `multi-building groups (SEED=${seed})`).toEqual([])

    // 6. Switch OFF (Goccha-Build.html): closing a ring of walls lays NO floor.
    const pageOff = await ctx.newPage()
    await openRoomPage(pageOff, 'Build')
    const offFloors = await pageOff.evaluate(() => {
      for (const i of draft.keys()) setCell(i)
      for (const j of raised.keys()) writeHeight(j)
      const level = baseHeights[corner(FX, FZ)]
      for (let z = FZ - 1; z <= FZ + 5; z++) {
        for (let x = FX - 1; x <= FX + 5; x++) {
          writeHeight(corner(x, z), level)
          setCell(cell(x, z), 0)
        }
      }
      choosePart(WALL)
      for (let z = 0; z < 4; z++) {
        for (let x = 0; x < 4; x++) {
          const edge = x === 0 || z === 0 || x === 3 || z === 3
          if (edge && !(z === 3 && x === 1)) setCell(cell(FX + x, FZ + z), addItem(0, WALL))
        }
      }
      beginStroke({ offsetX: 0, offsetY: 0, pointerId: 5, timeStamp: performance.now() }, cell(FX + 1, FZ + 3))
      endStroke({ pointerId: 5, type: 'pointerup', timeStamp: performance.now() })
      let f = 0
      for (let z = 1; z <= 2; z++) for (let x = 1; x <= 2; x++) if (partAt(cell(FX + x, FZ + z)) === FLOOR) f++
      return f
    })
    expect(offFloors, 'switch off must never auto-floor').toBe(0)

    await ctx.close()
  })
})
