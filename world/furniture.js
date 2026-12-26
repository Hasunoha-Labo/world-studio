// Game furniture choosing, placing, moving, turning, tabletops, wall hanging, and selection HUD
// (issue #19, page unit 3 of 5). Loaded only when ROOM_MEASURES is enabled in world/build.py.

const FURN_BUILD_TAB = 'build'
const FURN_STRUCT_PARTS = [FLOOR, WALL, WINDOW, DOOR, STAMP]
const FURN_SVG_NS = 'http://www.w3.org/2000/svg'

const furn = {
  hand: null, // { piece: string, facing: 0..3, active: boolean } | null
  chosen: null, // { bIdx: number, tIdx: number, onIdx: number } | null
  focus: '', // 'chosen' | 'hand' | ''
  open: false,
  tab: '',
  scrollByTab: new Map(),
  lastSpot: null, // [wx, wz]
  heldSign: '',
  prewarmTimer: 0,
  scrolled: false,
  step: null, // past entry amended while the same chosen piece is moved or turned
  openedCam: null, // camera snapshot at sheet open, solely to detect visitor view motion during resize
}

const furnCtx = (cluster) => ({
  storeys: cluster.building.storeys,
  walls: [cluster.walls],
  stairs: cluster.building.stairs ?? [],
})
const furnReplaceB = (bIdx, nextB) => worldBuildings.map((item, idx) => (idx === bIdx ? nextB : item))
const furnIsFlat = (pieceId) => catalogPieces.get(pieceId)?.passes === 'flat'

// ---- Exact geometry & visibility helpers (single source of truth in building.mjs).

function furnBackingSide(facing) {
  const idx = typeof facing === 'number' ? facing : BUILDING_FACINGS.indexOf(facing)
  return (idx + 2) % 4
}

function furnBackingPanel(cluster, thing) {
  if (!cluster?.panels) return null
  const [lx, lz] = thing.at
  const side = furnBackingSide(thing.facing)
  const [axis, px, py] =
    side === 0 ? [0, lx, lz + 1] : side === 1 ? [1, lx + 1, lz] : side === 2 ? [0, lx, lz] : [1, lx, lz]
  return cluster.panels.find((p) => p.axis === axis && p.lx === px && p.ly === py) ?? null
}

// Condition 9 & design 3-3 condition 1: nothing floats on cut walls, nothing hidden can be pressed.
// Every wall-mounted piece with box.min[1] > 0 (hangs above the floor) hides whenever its backing panel is cut low.
function furnThingHidden(cluster, thing, open) {
  if (!open) return false
  const row = catalogPieces.get(thing.piece)
  if (!row) return false
  if (row.mount === 'ceiling') return true
  if (row.mount === 'wall' && row.box.min[1] > 0) {
    const panel = furnBackingPanel(cluster, thing)
    return panel ? roomPanelCut(panel, open) : roomCutSide(furnBackingSide(thing.facing))
  }
  return false
}

// Single source of truth for origin and bounding box (delegates to building.mjs).
function furnOrigin(thing, item = null) {
  const row = catalogPieces.get(thing.piece)
  if (!row) return [thing.at[0] + 0.5, 0, thing.at[1] + 0.5]
  return item
    ? smallOrigin(row, thing.at, thing.facing, item.top, DEFAULT_STOREY_CLEAR_H)
    : standOrigin(row, thing.at, thing.facing, DEFAULT_STOREY_CLEAR_H)
}

function furnBox(thing, item = null) {
  const row = catalogPieces.get(thing.piece)
  if (!row) return [0, 0, 0, 0, 0, 0]
  if (item) {
    const sRow = catalogPieces.get(item.piece)
    return sRow ? boxAtPoint(sRow, furnOrigin(thing, item), item.facing) : [0, 0, 0, 0, 0, 0]
  }
  return thingBox(row, thing.at, thing.facing, DEFAULT_STOREY_CLEAR_H)
}

// Converts [x0, y0, z0, x1, y1, z1] to [cx, cy, cz, w, h, d] in one place.
function furnBoxGeo(box) {
  return [
    (box[0] + box[3]) / 2,
    (box[1] + box[4]) / 2,
    (box[2] + box[5]) / 2,
    box[3] - box[0],
    box[4] - box[1],
    box[5] - box[2],
  ]
}

function furnTowardViewer() {
  let best = 0
  let bestDot = -Infinity
  for (let k = 0; k < 4; k++) {
    const [dx, dz] = ROOM_SIDES[k]
    const dot = -sin(camera.a) * dx + cos(camera.a) * dz
    if (dot > bestDot) {
      bestDot = dot
      best = k
    }
  }
  return best
}

// ---- Refusal messages (design 3-2 / condition 3: one short sentence in words of a 10-year-old).

const FURN_REFUSAL_WORDS = {
  outside_floor: 'ゆかの上にだけ置けます',
  solid_cell: 'かべの中や柱の上には置けません',
  across_wall: 'かべをまたいでは置けません',
  curtain_needs_window: 'まどに付けます',
  needs_wall: 'かべの前のマスに付けられます',
  on_door: '入口の前には付けられません',
  on_window: 'まどの前には付けられません',
  collision: 'ほかの物とぶつかります',
  no_top: 'この台の上にはのせられません',
  top_occupied: 'この台には、もう別の物がのっています',
  top_overhang: 'この台からはみ出すので、のせられません',
  stair_opening: '階段の吹きぬけの上には置けません',
  wrong_mount: 'この場所には置けません',
  unknown_part: 'この家具は使えません',
}

// Asks the single placement rules engine whether a wall piece requires a window (never names piece IDs here).
const furnNeedsWindowCache = new Map()
function furnNeedsWindow(pieceId) {
  let cached = furnNeedsWindowCache.get(pieceId)
  if (cached === undefined) {
    const rows = ['###', '#.#', '###']
    const res = placeRefusal(
      { storeys: [{ rows, things: [] }], walls: [readWalls(rows)], stairs: [] },
      { piece: pieceId, at: [1, 0], facing: 'south', storey: 0 },
      BuildingCatalog,
    )
    cached = res?.refused === 'curtain_needs_window'
    furnNeedsWindowCache.set(pieceId, cached)
  }
  return cached
}

function furnRefusalWord(refused, pieceId = '') {
  if (!refused) return ''
  const code = typeof refused === 'string' ? refused : refused.refused
  if (code === 'curtain_needs_window') {
    const label = catalogPieces.get(pieceId)?.name_ja
    return label ? label + 'は、まどに付けます' : 'まどに付けます'
  }
  return FURN_REFUSAL_WORDS[code] ?? 'ここには置けません'
}

// ---- Live selection lookup (always validated against live worldBuildings & wall cutaway).

function furnChosenEntry() {
  if (!furn.chosen || !building || viewMode !== 'plan' || walker || playing || original || erasing) return null
  const { bIdx, tIdx, onIdx } = furn.chosen
  const plan = roomPlan()
  const cluster = plan.clusters.find((c) => c.bIdx === bIdx)
  if (!cluster) return null
  const things = cluster.building.storeys[0].things
  if (!Array.isArray(things) || tIdx < 0 || tIdx >= things.length) return null
  const thing = things[tIdx]
  if (furnThingHidden(cluster, thing, partsOpen())) return null
  if (onIdx >= 0) {
    if (!Array.isArray(thing.on) || onIdx >= thing.on.length) return null
    return { cluster, bIdx, tIdx, onIdx, thing, on: thing.on[onIdx] }
  }
  return { cluster, bIdx, tIdx, onIdx: -1, thing, on: null }
}

function furnClearChosen() {
  furn.chosen = null
  furn.step = null
  if (furn.focus === 'chosen') furn.focus = furn.hand?.active ? 'hand' : ''
}

function furnHasHand() {
  return Boolean(furn.hand?.active) && building && viewMode === 'plan' && !walker && !playing && !original && !erasing
}

function furnHandlesTap(e) {
  return (
    editing &&
    building &&
    !original &&
    !playing &&
    !erasing &&
    !walker &&
    viewMode === 'plan' &&
    part === 0 &&
    e.button === 0 &&
    !e.shiftKey &&
    !e.altKey
  )
}

function furnSheetOpen() {
  return furn.open && editing && building && !playing && !original
}

// ---- Drawing all placed game furniture (and tabletop items) in a cluster.

function furnDrawClusterThings(cluster, x0, z0, x1, z1, span, open) {
  const { minX, minZ, building: b } = cluster
  const things = Array.isArray(b.storeys[0].things) ? b.storeys[0].things : []
  const pad = (height * 2.5) / span
  for (let tIdx = 0; tIdx < things.length; tIdx++) {
    const thing = things[tIdx]
    if (furnThingHidden(cluster, thing, open)) continue
    const [ox, oy, oz] = furnOrigin(thing)
    const wx = minX + ox
    const wz = minZ + oz
    if (wx < x0 - 2 || wx > x1 + 2 || wz < z0 - 2 || wz > z1 + 2) continue
    const [su, sv] = project(wx, wz, elevation(wx, wz))
    if (su < -pad || su > width + pad || sv < -pad || sv > height + pad) continue
    const ownerCell = cell(minX + thing.at[0], minZ + thing.at[1])
    if (!valid(ownerCell)) continue
    const yBase = span < 95 ? centerStep(ownerCell) + (ROOM_FLOOR_H + oy) / zoomY : -1
    const gKey = furnPieceGroup(thing.piece, b.use)
    if (gKey) groups.get(gKey).list.push(wx, yBase, wz, savingFacingRot(thing.facing))
    const onList = Array.isArray(thing.on) ? thing.on : []
    for (let onIdx = 0; onIdx < onList.length; onIdx++) {
      const item = onList[onIdx]
      const [ix, iy, iz] = furnOrigin(thing, item)
      const iKey = furnPieceGroup(item.piece, b.use)
      if (!iKey) continue
      const iyBase = span < 95 ? centerStep(ownerCell) + (ROOM_FLOOR_H + iy) / zoomY : -1
      groups.get(iKey).list.push(minX + ix, iyBase, minZ + iz, savingFacingRot(item.facing))
    }
  }
}

// ---- Picking & projection helpers.

function furnProject3(cluster, [lx, ly, lz]) {
  const cx = clamp(cluster.minX + floor(lx), 0, W - 1)
  const cz = clamp(cluster.minZ + floor(lz), 0, H - 1)
  const c = cell(cx, cz)
  const base = valid(c) ? centerStep(c) * zoomY : elevation(cluster.minX + lx, cluster.minZ + lz)
  return project(cluster.minX + lx, cluster.minZ + lz, base + ROOM_FLOOR_H + ly)
}

function furnScreenBox(cluster, box) {
  let u0 = Infinity
  let v0 = Infinity
  let u1 = -Infinity
  let v1 = -Infinity
  for (let k = 0; k < 8; k++) {
    const [u, v] = furnProject3(cluster, [box[k & 1 ? 3 : 0], box[k & 2 ? 4 : 1], box[k & 4 ? 5 : 2]])
    if (u < u0) u0 = u
    if (v < v0) v0 = v
    if (u > u1) u1 = u
    if (v > v1) v1 = v
  }
  return [u0, v0, u1, v1]
}

// Whether `box` sits behind an opaque wall/solid/roof from the camera (never pickable through walls).
function furnBoxOccluded(cluster, thing, box) {
  const ownerCell = cell(cluster.minX + thing.at[0], cluster.minZ + thing.at[1])
  const base = valid(ownerCell) ? centerStep(ownerCell) * zoomY : 0
  const [cx, cy, cz] = furnBoxGeo(box)
  const wx = cluster.minX + cx
  const wz = cluster.minZ + cz
  const wy = base + ROOM_FLOOR_H + cy
  const topY = base + ROOM_FLOOR_H + box[4]
  if (roomPickedWallDepth > -Infinity && roomCamDepth(wx, topY, wz) < roomPickedWallDepth - 0.04) return true
  return roomWallBlocksPoint(wx, wy, wz) && roomWallBlocksPoint(wx, topY, wz)
}

// Ordered, depth-checked visible furniture & tabletop hits under screen point (px, py).
// Never includes cut-away wall hangings or anything occluded behind an opaque wall/solid/roof.
function furnHitsAt(px, py, { minTouch = 0 } = {}) {
  const [gx, gz] = ground(px, py)
  roomPickPart(px, py, gx, gz)
  const plan = roomPlan()
  const byBIdx = new Map(plan.clusters.map((c) => [c.bIdx, c]))
  const open = partsOpen()
  const out = []
  const seen = new Set()
  const push = (cluster, bIdx, tIdx, onIdx, thing, on) => {
    const key = `${bIdx}:${tIdx}:${onIdx}`
    if (seen.has(key)) return
    seen.add(key)
    out.push({ cluster, bIdx, tIdx, onIdx, thing, on, piece: (on ?? thing).piece })
  }
  const pushTabletops = (cluster, bIdx, tIdx, thing) => {
    if (minTouch <= 0 || !Array.isArray(thing.on)) return
    for (let onIdx = 0; onIdx < thing.on.length; onIdx++) {
      const item = thing.on[onIdx]
      if (!furnBoxOccluded(cluster, thing, furnBox(thing, item))) push(cluster, bIdx, tIdx, onIdx, thing, item)
    }
  }
  for (const h of roomPickedHits) {
    const cluster = byBIdx.get(h.bIdx)
    if (!cluster) continue
    push(cluster, h.bIdx, h.tIdx, h.onIdx ?? -1, h.thing, h.on ?? null)
    if ((h.onIdx ?? -1) < 0) pushTabletops(cluster, h.bIdx, h.tIdx, h.thing)
  }
  if (minTouch <= 0) return out
  // Depth-checked 44 px min touch zone fallback (empty hand only: helps small pieces without stealing adjacent floor taps).
  const near = []
  for (const cluster of plan.clusters) {
    const things = Array.isArray(cluster.building.storeys[0].things) ? cluster.building.storeys[0].things : []
    for (let tIdx = 0; tIdx < things.length; tIdx++) {
      const thing = things[tIdx]
      if (furnThingHidden(cluster, thing, open)) continue
      const test = (box, onIdx, on, bias) => {
        if (seen.has(`${cluster.bIdx}:${tIdx}:${onIdx}`)) return
        const [u0, v0, u1, v1] = furnScreenBox(cluster, box)
        const padX = max(4, (minTouch - (u1 - u0)) / 2)
        const padY = max(4, (minTouch - (v1 - v0)) / 2)
        if (px < u0 - padX || px > u1 + padX || py < v0 - padY || py > v1 + padY) return
        if (furnBoxOccluded(cluster, thing, box)) return
        const dist = Math.hypot(px - (u0 + u1) / 2, py - (v0 + v1) / 2) * bias
        near.push({ cluster, bIdx: cluster.bIdx, tIdx, onIdx, thing, on, dist })
      }
      test(furnBox(thing), -1, null, 1)
      const onList = Array.isArray(thing.on) ? thing.on : []
      for (let onIdx = 0; onIdx < onList.length; onIdx++)
        test(furnBox(thing, onList[onIdx]), onIdx, onList[onIdx], 0.85)
    }
  }
  for (const h of near.toSorted((a, b) => a.dist - b.dist)) {
    push(h.cluster, h.bIdx, h.tIdx, h.onIdx, h.thing, h.on)
    if (h.onIdx < 0) pushTabletops(h.cluster, h.bIdx, h.tIdx, h.thing)
  }
  return out
}

// Valid free tops across all buildings where `pieceId` can actually be placed (condition 0).
function furnFreeTops(pieceId, preferredFacing = 0) {
  const out = []
  const plan = roomPlan()
  const open = partsOpen()
  for (const cluster of plan.clusters) {
    const b = cluster.building
    const things = Array.isArray(b.storeys[0].things) ? b.storeys[0].things : []
    const ctx = furnCtx(cluster)
    for (let tIdx = 0; tIdx < things.length; tIdx++) {
      const thing = things[tIdx]
      if (furnThingHidden(cluster, thing, open)) continue
      const row = catalogPieces.get(thing.piece)
      if (!row?.tops?.length) continue
      for (let top = 0; top < row.tops.length; top++) {
        let validFacing = -1
        for (let k = 0; k < 4; k++) {
          const f = (preferredFacing + k) % 4
          const why = placeRefusal(
            ctx,
            { piece: pieceId, top, facing: BUILDING_FACINGS[f], onThing: thing, storey: 0 },
            BuildingCatalog,
          )
          if (!why) {
            validFacing = f
            break
          }
        }
        if (validFacing >= 0) out.push({ cluster, bIdx: cluster.bIdx, tIdx, thing, top, facing: validFacing })
      }
    }
  }
  return out
}

// ---- Core mutations: every change goes through savingCommitBuildings + commit() (condition 0).

function furnResolveChosen(spec) {
  if (!spec) return null
  const bIdx = worldBuildings.findIndex((b) => b.at[0] === spec.atB[0] && b.at[1] === spec.atB[1])
  if (bIdx < 0) return null
  const things = worldBuildings[bIdx].storeys[0].things
  if (!Array.isArray(things)) return null
  const tIdx = things.findIndex(
    (t) => t.piece === spec.piece && t.at[0] === spec.at[0] && t.at[1] === spec.at[1] && t.facing === spec.facing,
  )
  if (tIdx < 0) return null
  let onIdx = -1
  if (spec.onTop !== undefined && spec.onTop >= 0) {
    const onList = Array.isArray(things[tIdx].on) ? things[tIdx].on : []
    onIdx = onList.findIndex((sm) => sm.top === spec.onTop)
    if (onIdx < 0) return null
  }
  return { bIdx, tIdx, onIdx }
}

function furnSelectHit(hit) {
  if (!hit) {
    furnClearChosen()
    notifyEdit('')
    request()
    return
  }
  furn.chosen = { bIdx: hit.bIdx, tIdx: hit.tIdx, onIdx: hit.onIdx }
  furn.step = null
  furn.focus = 'chosen'
  const entry = furnChosenEntry()
  if (entry) furn.lastSpot = [entry.cluster.minX + entry.thing.at[0], entry.cluster.minZ + entry.thing.at[1]]
  notifyEdit('')
  drawDock()
  request()
}

function furnCommitChange(nextList, { allowShrink = false, nextChosen = null, spot = null, amend = false } = {}) {
  const canAmend = amend && furn.step && past.at(-1) === furn.step
  let prevStep = null
  if (canAmend) {
    prevStep = past.pop()
    applyStep(prevStep, true)
  }
  const beforeBuildings = worldBuildings.slice()
  const res = savingCommitBuildings(nextList, { allowShrink })
  if (!res.ok) {
    if (prevStep) {
      applyStep(prevStep, false)
      past.push(prevStep)
    }
    return { ok: false, error: savingMarkErrorMsg(res.error) }
  }
  const beforeTop = past.at(-1)
  commit(new Map(), new Map(), null, beforeBuildings)
  const pushed = past.at(-1) !== beforeTop
  if (prevStep && !pushed) {
    savingSyncCommittedBuildings()
    worldChanged()
  }
  placed = null
  furn.chosen = furnResolveChosen(nextChosen)
  furn.step = furn.chosen && pushed ? past.at(-1) : null
  if (spot) furn.lastSpot = spot
  drawDock()
  request()
  return { ok: true }
}

// Programmatic & tap-backed placement for floor/wall pieces at (cluster, lx, lz, facingIdx).
function furnPlaceFloorOrWall(cluster, pieceId, lx, lz, facingIdx) {
  const b = worldBuildings[cluster.bIdx]
  if (!b) return { ok: false, error: FURN_REFUSAL_WORDS.outside_floor }
  const candidate = { piece: pieceId, at: [lx, lz], facing: BUILDING_FACINGS[facingIdx] }
  const refused = placeRefusal(furnCtx(cluster), { ...candidate, storey: 0 }, BuildingCatalog)
  if (refused) return { ok: false, error: furnRefusalWord(refused, pieceId), refused: refused.refused }
  const nextB = structuredClone(b)
  ;(nextB.storeys[0].things ??= []).push(candidate)
  return furnCommitChange(furnReplaceB(cluster.bIdx, nextB), {
    nextChosen: { atB: b.at, piece: candidate.piece, at: candidate.at, facing: candidate.facing },
    spot: [b.at[0] + lx, b.at[1] + lz],
  })
}

// Programmatic & tap-backed placement for tabletop pieces.
function furnPlaceOnTop(cluster, tIdx, top, pieceId, facingIdx) {
  const b = worldBuildings[cluster.bIdx]
  const carrier = b?.storeys[0].things?.[tIdx]
  if (!b) return { ok: false, error: '先に、テーブルや台を置いてね' }
  if (!carrier) return { ok: false, error: 'この台の上にはのせられません' }
  const candidate = { piece: pieceId, top, facing: BUILDING_FACINGS[facingIdx] }
  const refused = placeRefusal(furnCtx(cluster), { ...candidate, onThing: carrier, storey: 0 }, BuildingCatalog)
  if (refused) return { ok: false, error: furnRefusalWord(refused, pieceId), refused: refused.refused }
  const nextB = structuredClone(b)
  ;(nextB.storeys[0].things[tIdx].on ??= []).push(candidate)
  return furnCommitChange(furnReplaceB(cluster.bIdx, nextB), {
    nextChosen: { atB: b.at, piece: carrier.piece, at: carrier.at, facing: carrier.facing, onTop: top },
    spot: [b.at[0] + carrier.at[0], b.at[1] + carrier.at[1]],
  })
}

function furnNearestSpot(list, px, py, within) {
  let best = null
  let least = within
  for (const [what, [u, v], tie = 0] of list) {
    const d = Math.hypot(u - px, v - py) - tie
    if (d < least) {
      least = d
      best = what
    }
  }
  return best
}

// Single tap-priority table (design 3-3 conditions 4 & 7):
// 1. Empty hand: select unoccluded piece under finger (44 px min touch zone); tapping an already-chosen
//    piece cycles through overlapping hits (tabletop items and pieces behind tall furniture).
// 2. Holding tabletop piece: place on nearest free lit top within reach; else select a tapped tabletop
//    item; else explain why a tapped carrier cannot hold it; else select a tapped piece or tell why not.
// 3. Holding wall piece: select a placed piece under finger; else hang on nearest valid visible wall
//    spot within reach; else ask placeRefusal on the pressed wall/cell.
// 4. Holding floor piece: select a placed piece under finger, except the two rug overlaps
//    (non-flat floor piece onto a flat rug; flat rug under a non-flat floor piece when allowed).
//    Otherwise place on the ground cell.
function furnTap(e) {
  const px = e.offsetX
  const py = e.offsetY
  const hand = furnHasHand() ? furn.hand : null
  if (!hand) {
    const hits = furnHitsAt(px, py, { minTouch: 44 })
    if (!hits.length) return furnSelectHit(null)
    const cur = furn.chosen
      ? hits.findIndex(
          (h) => h.bIdx === furn.chosen.bIdx && h.tIdx === furn.chosen.tIdx && h.onIdx === furn.chosen.onIdx,
        )
      : -1
    return furnSelectHit(cur >= 0 && hits.length > 1 ? hits[(cur + 1) % hits.length] : hits[0])
  }
  const row = catalogPieces.get(hand.piece)
  if (!row) return
  const hits = furnHitsAt(px, py)
  const under = hits[0] ?? null

  // Case 2: Tabletop piece (wanted exception: small thing onto a lit table).
  if (row.mount === 'top') {
    const spots = furnFreeTops(hand.piece, hand.facing).map((spot) => [
      spot,
      furnProject3(spot.cluster, furnOrigin(spot.thing, { top: spot.top })),
    ])
    const spot = furnNearestSpot(spots, px, py, 56)
    if (spot) {
      const res = furnPlaceOnTop(spot.cluster, spot.tIdx, spot.top, hand.piece, spot.facing)
      if (res.ok) furn.focus = 'hand'
      return notifyEdit(res.ok ? '' : res.error)
    }
    if (under) {
      if (under.onIdx >= 0) return furnSelectHit(under)
      if (catalogPieces.get(under.thing.piece)?.tops?.length) {
        const refused = placeRefusal(
          furnCtx(under.cluster),
          { piece: hand.piece, top: 0, facing: BUILDING_FACINGS[hand.facing], onThing: under.thing, storey: 0 },
          BuildingCatalog,
        )
        if (refused) return notifyEdit(furnRefusalWord(refused))
      }
      return furnSelectHit(under)
    }
    return notifyEdit(spots.length ? '光っている台を' + say.press + 'してね' : '先に、テーブルや台を置いてね')
  }

  // Case 3: Wall-mounted piece.
  if (row.mount === 'wall') {
    if (under && !furnIsFlat(under.piece)) return furnSelectHit(under)
    const plan = roomPlan()
    const open = partsOpen()
    const spots = []
    for (const cluster of plan.clusters) {
      const ctx = furnCtx(cluster)
      for (let lz = 0; lz < cluster.depth; lz++) {
        for (let lx = 0; lx < cluster.width; lx++) {
          if (!cluster.walls.covers(lx, lz)) continue
          for (let f = 0; f < 4; f++) {
            const cand = { piece: hand.piece, at: [lx, lz], facing: BUILDING_FACINGS[f] }
            if (furnThingHidden(cluster, cand, open) || placeRefusal(ctx, { ...cand, storey: 0 }, BuildingCatalog))
              continue
            const [cx, cy, cz] = furnBoxGeo(furnBox(cand))
            spots.push([{ cluster, lx, lz, facing: f }, furnProject3(cluster, [cx, cy, cz]), f === hand.facing ? 2 : 0])
          }
        }
      }
    }
    const spot = furnNearestSpot(spots, px, py, 64)
    if (spot) {
      const res = furnPlaceFloorOrWall(spot.cluster, hand.piece, spot.lx, spot.lz, spot.facing)
      if (res.ok) furn.focus = 'hand'
      return notifyEdit(res.ok ? '' : res.error)
    }
    const [gx, gz] = ground(px, py)
    const hitCell = roomPickPart(px, py, gx, gz)
    const cl = hitCell !== null ? plan.byCell.get(hitCell) : null
    if (cl) {
      const [hx, hz] = pos(hitCell)
      const lx = hx - cl.minX
      const lz = hz - cl.minZ
      let f = hand.facing
      if (roomPickedKind === 'panel' && roomPickedBarrier) {
        for (let k = 0; k < 4; k++) {
          if (cl.walls.edge(lx, lz, furnBackingSide(k)) === roomPickedBarrier) {
            f = k
            break
          }
        }
      }
      const refused = placeRefusal(
        furnCtx(cl),
        { piece: hand.piece, at: [lx, lz], facing: BUILDING_FACINGS[f], storey: 0 },
        BuildingCatalog,
      )
      if (refused) return notifyEdit(furnRefusalWord(refused, hand.piece))
    }
    const bare = placeRefusal(
      { storeys: [{ rows: ['.'], things: [] }] },
      { piece: hand.piece, at: [0, 0], facing: BUILDING_FACINGS[hand.facing], storey: 0 },
      BuildingCatalog,
    )
    return notifyEdit(furnRefusalWord(bare, hand.piece))
  }

  // Case 4: Floor piece (what is under the finger decides first, except the two rug overlaps).
  const handFlat = furnIsFlat(hand.piece)
  if (under) {
    const hitFlat = furnIsFlat(under.piece)
    if (handFlat && !hitFlat && under.onIdx < 0 && catalogPieces.get(under.piece)?.mount === 'floor') {
      const res = furnPlaceFloorOrWall(under.cluster, hand.piece, under.thing.at[0], under.thing.at[1], hand.facing)
      if (res.ok) {
        furn.focus = 'hand'
        return notifyEdit('')
      }
      return furnSelectHit(under)
    }
    if (handFlat) return furnSelectHit(under)
    const solid = hits.find((h) => !furnIsFlat(h.piece))
    if (solid) return furnSelectHit(solid)
  }
  const [gx, gz] = ground(px, py)
  const hitCell = gx >= 0 && gz >= 0 && gx < W && gz < H ? cell(floor(gx), floor(gz)) : null
  const cluster = hitCell !== null ? roomPlan().byCell.get(hitCell) : null
  if (!cluster) return notifyEdit(FURN_REFUSAL_WORDS.outside_floor)
  const [hx, hz] = pos(hitCell)
  const res = furnPlaceFloorOrWall(cluster, hand.piece, hx - cluster.minX, hz - cluster.minZ, hand.facing)
  if (res.ok) {
    furn.focus = 'hand'
    return notifyEdit('')
  }
  notifyEdit(res.error)
}

// ---- Arrow moves, turn, clear away (each checks actual feasibility first so buttons never lie!).

const furnShiftOn = (onList, delta) =>
  onList.map((sm) => ({ ...sm, facing: BUILDING_FACINGS[(BUILDING_FACINGS.indexOf(sm.facing) + delta) % 4] }))

function furnMoveTarget(entry, dx, dy) {
  if (!entry || entry.on) return null
  const { cluster, thing } = entry
  const [u, v] = stepOnMap(dx, dy)
  const [nx, nz] = [thing.at[0] + u, thing.at[1] + v]
  const ctx = furnCtx(cluster)
  const open = partsOpen()
  const curF = BUILDING_FACINGS.indexOf(thing.facing)
  const tryFacings =
    catalogPieces.get(thing.piece)?.mount === 'wall' ? [curF, (curF + 1) % 4, (curF + 3) % 4, (curF + 2) % 4] : [curF]
  const onList = Array.isArray(thing.on) ? thing.on : []
  for (const f of tryFacings) {
    const moved = { ...thing, at: [nx, nz], facing: BUILDING_FACINGS[f] }
    if (onList.length) moved.on = furnShiftOn(onList, (f - curF + 4) % 4)
    if (furnThingHidden(cluster, moved, open)) continue
    if (!placeRefusal(ctx, { ...moved, storey: 0 }, BuildingCatalog, { ignore: thing })) return moved
  }
  return null
}

function furnNextFacing(entry) {
  if (!entry) return null
  const { cluster, thing, on } = entry
  const ctx = furnCtx(cluster)
  if (on) {
    const cur = BUILDING_FACINGS.indexOf(on.facing)
    for (let k = 1; k < 4; k++) {
      const nextF = BUILDING_FACINGS[(cur + k) % 4]
      if (
        !placeRefusal(
          ctx,
          { piece: on.piece, top: on.top, facing: nextF, onThing: thing, storey: 0 },
          BuildingCatalog,
          { ignore: on },
        )
      )
        return nextF
    }
    return null
  }
  const open = partsOpen()
  const cur = BUILDING_FACINGS.indexOf(thing.facing)
  const onList = Array.isArray(thing.on) ? thing.on : []
  for (let k = 1; k < 4; k++) {
    const nextF = BUILDING_FACINGS[(cur + k) % 4]
    const turned = onList.length ? { ...thing, facing: nextF, on: furnShiftOn(onList, k) } : { ...thing, facing: nextF }
    if (
      !furnThingHidden(cluster, turned, open) &&
      !placeRefusal(ctx, { ...turned, storey: 0 }, BuildingCatalog, { ignore: thing })
    )
      return nextF
  }
  return null
}

function furnNudge(dx, dy) {
  const entry = furnChosenEntry()
  if (!entry || entry.on) return
  const moved = furnMoveTarget(entry, dx, dy)
  if (!moved) return notifyEdit('そっちには動かせません')
  const { bIdx, tIdx } = entry
  const nextB = structuredClone(worldBuildings[bIdx])
  Object.assign(nextB.storeys[0].things[tIdx], { at: moved.at, facing: moved.facing })
  if (moved.on) nextB.storeys[0].things[tIdx].on = moved.on
  const res = furnCommitChange(furnReplaceB(bIdx, nextB), {
    amend: true,
    nextChosen: { atB: nextB.at, piece: moved.piece, at: moved.at, facing: moved.facing },
    spot: [nextB.at[0] + moved.at[0], nextB.at[1] + moved.at[1]],
  })
  if (!res.ok) return notifyEdit(res.error)
  furn.focus = 'chosen'
  notifyEdit('')
  const cells = pieceCells(catalogPieces.get(moved.piece), moved.at, moved.facing).map(([lx, lz]) =>
    cell(nextB.at[0] + lx, nextB.at[1] + lz),
  )
  keepInView(cells.filter(valid))
}

function furnTurnSelected() {
  const entry = furnChosenEntry()
  const nextF = furnNextFacing(entry)
  if (!entry || !nextF) return
  const { bIdx, tIdx, onIdx } = entry
  const nextB = structuredClone(worldBuildings[bIdx])
  const target = nextB.storeys[0].things[tIdx]
  if (onIdx >= 0) target.on[onIdx].facing = nextF
  else {
    const delta = (BUILDING_FACINGS.indexOf(nextF) - BUILDING_FACINGS.indexOf(target.facing) + 4) % 4
    target.facing = nextF
    if (Array.isArray(target.on)) target.on = furnShiftOn(target.on, delta)
  }
  const res = furnCommitChange(furnReplaceB(bIdx, nextB), {
    amend: true,
    nextChosen: {
      atB: nextB.at,
      piece: entry.thing.piece,
      at: entry.thing.at,
      facing: onIdx >= 0 ? entry.thing.facing : nextF,
      onTop: onIdx >= 0 ? entry.on.top : -1,
    },
    spot: [nextB.at[0] + entry.thing.at[0], nextB.at[1] + entry.thing.at[1]],
  })
  if (!res.ok) return notifyEdit(res.error)
  furn.focus = 'chosen'
  notifyEdit('')
}

function furnRemoveSelected() {
  const entry = furnChosenEntry()
  if (!entry) return
  const { bIdx, tIdx, onIdx, thing, on } = entry
  const nextB = structuredClone(worldBuildings[bIdx])
  if (onIdx >= 0) {
    const list = nextB.storeys[0].things[tIdx].on
    list.splice(onIdx, 1)
    if (!list.length) delete nextB.storeys[0].things[tIdx].on
  } else nextB.storeys[0].things.splice(tIdx, 1)
  const res = furnCommitChange(furnReplaceB(bIdx, nextB), { allowShrink: true, nextChosen: null })
  if (!res.ok) return notifyEdit(res.error)
  furn.focus = furn.hand?.active ? 'hand' : ''
  const onList = onIdx < 0 && Array.isArray(thing.on) ? thing.on : []
  const msg = on
    ? savingThingWord(on.piece) + 'を片づけました'
    : onList.length === 1
      ? savingThingWord(thing.piece) + 'と' + savingThingWord(onList[0].piece) + 'を片づけました'
      : onList.length > 1
        ? savingThingWord(thing.piece) + 'と上の物（計 ' + (1 + onList.length) + ' こ）を片づけました'
        : savingThingWord(thing.piece) + 'を片づけました'
  notifyEdit(msg)
}

// ---- Selection overlay (foot outline + front arrowhead + free tops glow) and one-sentence HUD.

function furnMarks() {
  const path = (corners) => 'M' + corners.map((pt) => pt.join(',')).join('L') + 'Z'
  const flat = ([x0, , z0, x1, , z1], y) => [
    [x0, y, z0],
    [x1, y, z0],
    [x1, y, z1],
    [x0, y, z1],
  ]
  const hand = furnHasHand() ? furn.hand : null
  const liveChosen = furnChosenEntry()
  if (!liveChosen && furn.chosen) furnClearChosen()
  const chosen = furnSheetOpen() ? null : liveChosen
  const freeTops = hand && catalogPieces.get(hand.piece)?.mount === 'top' ? furnFreeTops(hand.piece, hand.facing) : []
  let d = ''
  if (freeTops.length) {
    for (const { cluster, thing, top } of freeTops) {
      const topSpec = catalogPieces.get(thing.piece).tops[top]
      const [sx, sy, sz] = furnOrigin(thing)
      const fIdx = BUILDING_FACINGS.indexOf(thing.facing)
      const a = turnVecCCW([topSpec.rect[0], topSpec.rect[1]], fIdx)
      const b = turnVecCCW([topSpec.rect[2], topSpec.rect[3]], fIdx)
      const rectBox = [sx + min(a[0], b[0]), 0, sz + min(a[1], b[1]), sx + max(a[0], b[0]), 0, sz + max(a[1], b[1])]
      d += path(flat(rectBox, sy + topSpec.height + 0.015).map((pt) => furnProject3(cluster, pt)))
    }
  }
  if (chosen) {
    const { cluster, thing, on } = chosen
    const box = furnBox(thing, on)
    const y = on ? furnOrigin(thing, on)[1] + 0.01 : 0.015
    const fIdx = BUILDING_FACINGS.indexOf((on ?? thing).facing)
    const [fx, fz] = ROOM_SIDES[fIdx >= 0 ? fIdx : 0]
    const midX = (box[0] + box[3]) / 2 + (fx * (box[3] - box[0])) / 2
    const midZ = (box[2] + box[5]) / 2 + (fz * (box[5] - box[2])) / 2
    const head = (out, side) => furnProject3(cluster, [midX + fx * out + fz * side, y, midZ + fz * out - fx * side])
    const corners = flat(box, y).map((pt) => furnProject3(cluster, pt))
    const [nearX, nearZ] = [-sin(camera.a), cos(camera.a)]
    const place =
      camera.p > 1.3
        ? path(corners)
        : [
            [0, -1],
            [1, 0],
            [0, 1],
            [-1, 0],
          ]
            .map(([nx, nz], idx) =>
              nx * nearX + nz * nearZ > 0.05 ? 'M' + corners[idx] + 'L' + corners[(idx + 1) % 4] : '',
            )
            .join('')
    d += place + 'M' + [head(0.08, -0.15), head(0.24, 0), head(0.08, 0.15)].join('L')
  }
  let line = ''
  if (chosen && (furn.focus === 'chosen' || !hand)) {
    const pieceName = catalogPieces.get((chosen.on ?? chosen.thing).piece)?.name_ja ?? ''
    const hasMove = !chosen.on && ARROWS.some(([, dx, dy]) => furnMoveTarget(chosen, dx, dy) !== null)
    line =
      pieceName +
      '・' +
      (hasMove ? '矢印で動かす' : furnNextFacing(chosen) !== null ? '向きを変えるか片づけられます' : '片づけられます')
  } else if (hand) {
    const row = catalogPieces.get(hand.piece)
    line =
      (row?.name_ja ?? '') +
      '・' +
      (row?.mount === 'top'
        ? freeTops.length
          ? '光っている台にのせる'
          : '先に、テーブルや台を置いてね'
        : row?.mount === 'wall'
          ? (furnNeedsWindow(hand.piece) ? 'まどを' : 'かべを') + say.press + 'して付ける'
          : say.press + 'した所に置く')
  } else {
    line = (phone.matches ? '「道具」' : '「家具」') + 'から家具をえらぶ・置いた物は' + say.press + 'でえらぶ'
  }
  return { d, stroke: '#ffea77', line }
}

// ---- Action bar (#nudge) and hand button (#held) integration.

function furnDrawDock() {
  const main = document.querySelector('main')
  const chosen = furnChosenEntry()
  const hasChosen = Boolean(chosen) && !furnSheetOpen()
  if (hasChosen && !main.classList.contains('furnChosen')) {
    main.classList.add('fresh')
    clearTimeout(freshTimer)
    freshTimer = setTimeout(() => main.classList.remove('fresh'), STILL)
  }
  main.classList.toggle('furnChosen', hasChosen)
  const turnBtn = $('furnTurn')
  const remBtn = $('furnRemove')
  if (hasChosen) {
    turnArrows()
    for (const [id, dx, dy] of ARROWS) $(id).hidden = chosen.on !== null || furnMoveTarget(chosen, dx, dy) === null
    if (turnBtn) turnBtn.hidden = furnNextFacing(chosen) === null
    if (remBtn) remBtn.hidden = false
  } else {
    for (const [id] of ARROWS) $(id).hidden = false
    if (turnBtn) turnBtn.hidden = true
    if (remBtn) remBtn.hidden = true
  }
  const held = $('held')
  const showFurnHand = Boolean(furn.hand) && !lastTool && building && !original && (part === 0 || furn.hand.active)
  held.classList.toggle('furn', showFurnHand)
  if (showFurnHand) {
    const active = furnHasHand()
    held.hidden = false
    held.setAttribute('aria-pressed', active)
    held.setAttribute(
      'aria-label',
      (catalogPieces.get(furn.hand.piece)?.name_ja ?? '') + '。もう一度おすと向きが変わる',
    )
    const sign = [furn.hand.piece, furn.hand.facing, round(camera.a * 8), round(camera.p * 8), furnKit.state].join()
    if (sign !== furn.heldSign || !held.querySelector('canvas')) {
      furn.heldSign = sign
      const c = held.querySelector('canvas') ?? el('canvas', { width: FURN_THUMB_SIZE, height: FURN_THUMB_SIZE })
      if (!c.parentElement) held.replaceChildren(c)
      furnRenderPieceToCanvas(c, furn.hand.piece, { a: camera.a, p: max(0.5, camera.p - 0.25), rot: furn.hand.facing })
    }
    $('look').setAttribute('aria-pressed', !active && !erasing && viewMode === 'plan' && !walker)
    main.classList.toggle('armed', (active || erasing) && !original)
  } else {
    if (furn.heldSign) held.removeAttribute('aria-label')
    furn.heldSign = ''
  }
  $('furnOpen')?.setAttribute('aria-expanded', String(furnSheetOpen()))
}

function furnPressHeld() {
  if (!furn.hand || lastTool || !building || part !== 0) return false
  furnCloseSheet()
  if (viewMode !== 'plan' || walker) buildingView('plan')
  erasing = false
  placed = null
  if (furn.hand.active) furn.hand.facing = (furn.hand.facing + 1) % 4
  else furn.hand.active = true
  furnClearChosen()
  furn.focus = 'hand'
  notifyEdit('')
  showHeld()
  drawDock()
  request()
  return true
}

function furnLookRound() {
  if (viewMode !== 'plan' || walker) buildingView('plan')
  if (furn.hand) furn.hand.active = false
  placed = null
  furnClearChosen()
  furn.focus = ''
  part = 0
  erasing = false
  notifyEdit('')
  showHeld()
  drawDock()
  request()
}

function furnHandleEscape() {
  if (furnSheetOpen()) return furnCloseSheet()
  if (furnHasHand()) {
    furnLookRound()
    return true
  }
  if (!furnChosenEntry()) return false
  furnClearChosen()
  notifyEdit('')
  request()
  return true
}

// ---- Framing the room / working spot beside the open sheet (design 3-3 condition 7).

function furnSheetRect() {
  if (!furnSheetOpen()) return null
  const elNode = $('furnSheet')
  return elNode && isShown(elNode) ? elNode.getBoundingClientRect() : null
}

function furnWorkingBox() {
  const chosen = furnChosenEntry()
  if (chosen) {
    const b = furnBox(chosen.thing, chosen.on)
    return [
      chosen.cluster.minX + b[0] - 0.5,
      chosen.cluster.minZ + b[2] - 0.5,
      chosen.cluster.minX + b[3] + 0.5,
      chosen.cluster.minZ + b[5] + 0.5,
    ]
  }
  if (furn.lastSpot)
    return [furn.lastSpot[0] - 0.5, furn.lastSpot[1] - 0.5, furn.lastSpot[0] + 1.5, furn.lastSpot[1] + 1.5]
  const near = roomNearbyCluster()
  const [mx, mz] = near ? [near.minX + near.width / 2, near.minZ + near.depth / 2] : [camera.x, camera.z]
  return [mx - 1, mz - 1, mx + 1, mz + 1]
}

function furnUpdateViewOffset() {
  if (!furnSheetOpen() || viewMode !== 'plan' || walker) {
    viewShift.x = 0
    viewShift.y = 0
    return
  }
  measure()
  const [l, t, r, b] = freeScene()
  const [fl, ft, fr, fb] = [l + 6, t + 6, r - 6, b - 6]
  if (fr <= fl || fb <= ft) return
  if (furn.openedCam && !sameView(furn.openedCam, camera)) {
    viewShift.x = clamp(viewShift.x, fl - width * 0.5, fr - width * 0.5)
    viewShift.y = clamp(viewShift.y, ft - height * 0.5, fb - height * 0.5)
    return
  }
  viewShift.x = 0
  viewShift.y = 0
  const projectBox = ([x0, z0, x1, z1], tall) => {
    let [u0, v0, u1, v1] = [Infinity, Infinity, -Infinity, -Infinity]
    for (const [x, z] of [
      [x0, z0],
      [x1, z0],
      [x0, z1],
      [x1, z1],
    ]) {
      for (const up of [0, tall]) {
        const [u, v] = project(x, z, elevation(x, z) + up)
        u0 = min(u0, u)
        v0 = min(v0, v)
        u1 = max(u1, u)
        v1 = max(v1, v)
      }
    }
    return [u0, v0, u1, v1]
  }
  const into = (low, high, from, to) => (low < from ? from - low : high > to ? to - high : 0)
  const lot = nearbyFootprint()
  if (lot.size) {
    const [u0, v0, u1, v1] = projectBox(boxOf(lot), ROOM_WALL_H)
    if (u1 - u0 <= fr - fl && v1 - v0 <= fb - ft) {
      viewShift.x = into(u0, u1, fl, fr)
      viewShift.y = into(v0, v1, ft, fb)
      return
    }
  }
  const [wu0, wv0, wu1, wv1] = projectBox(furnWorkingBox(), 1.0)
  viewShift.x = wu1 - wu0 > fr - fl ? (fl + fr - wu0 - wu1) / 2 : into(wu0, wu1, fl, fr)
  viewShift.y = wv1 - wv0 > fb - ft ? (ft + fb - wv0 - wv1) / 2 : into(wv0, wv1, ft, fb)
}

// ---- The furniture sheet UI (16 kinds, zero white empty boxes, scroll never chooses).

function furnSvgIcon(pathD) {
  const svg = document.createElementNS(FURN_SVG_NS, 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('aria-hidden', 'true')
  const path = document.createElementNS(FURN_SVG_NS, 'path')
  path.setAttribute('d', pathD)
  svg.append(path)
  return svg
}

function furnMakeSheetDOM() {
  if ($('furnSheet')) return
  const sheetEl = el('div', { id: 'furnSheet', className: 'float', 'aria-label': '家具の一覧' })
  sheetEl.setAttribute('role', 'region')
  const tabsWrap = el('div', { id: 'furnTabsWrap' })
  const tabsEl = el('div', { id: 'furnTabs', 'aria-label': '家具の種類' })
  tabsEl.setAttribute('role', 'group')
  const moreBtn = el('button', {
    id: 'furnTabsMore',
    type: 'button',
    hidden: true,
    text: '›',
    onclick: furnSlideTabs,
    'aria-label': 'ほかの種類を見る',
  })
  tabsWrap.append(tabsEl, moreBtn)

  const statusEl = el('div', { id: 'furnStatus', hidden: true })
  const statusMsg = el('span', { id: 'furnStatusText' })
  const retryBtn = el('button', {
    id: 'furnRetry',
    type: 'button',
    text: 'もう一度読みこむ',
    onclick: async () => {
      statusMsg.textContent = '家具の絵を読みこんでいます…'
      retryBtn.disabled = true
      await furnRetryKit()
      retryBtn.disabled = false
    },
  })
  statusEl.append(statusMsg, retryBtn)
  const bodyEl = el('div', { id: 'furnBody', className: 'tiles' })

  // Condition 6: scrolling the list never chooses a piece or tab.
  let downPos = null
  let downScroll = null
  sheetEl.addEventListener(
    'pointerdown',
    (e) => {
      furn.scrolled = false
      downPos = [e.clientX, e.clientY]
      downScroll = [bodyEl.scrollTop, tabsEl.scrollLeft, tabsEl.scrollTop]
    },
    true,
  )
  sheetEl.addEventListener(
    'pointermove',
    (e) => {
      if (downPos && Math.hypot(e.clientX - downPos[0], e.clientY - downPos[1]) > 10) furn.scrolled = true
    },
    true,
  )
  sheetEl.addEventListener(
    'scroll',
    () => {
      if (
        downScroll &&
        (abs(bodyEl.scrollTop - downScroll[0]) > 2 ||
          abs(tabsEl.scrollLeft - downScroll[1]) > 2 ||
          abs(tabsEl.scrollTop - downScroll[2]) > 2)
      )
        furn.scrolled = true
      if (furn.open && furn.tab) furn.scrollByTab.set(furn.tab, bodyEl.scrollTop)
    },
    true,
  )
  sheetEl.addEventListener(
    'click',
    (e) => {
      if (!furn.scrolled) return
      furn.scrolled = false
      e.preventDefault()
      e.stopImmediatePropagation()
    },
    true,
  )

  sheetEl.append(tabsWrap, statusEl, bodyEl)
  $('bars').append(sheetEl)
  if (!$('furnTurn')) {
    $('nudge').append(
      el(
        'button',
        { id: 'furnTurn', type: 'button', hidden: true, onclick: furnTurnSelected, 'aria-label': '向きを変える' },
        furnSvgIcon('M19 12a7 7 0 1 1-2.6-5.4M19 4v5h-5'),
      ),
    )
  }
  if (!$('furnRemove')) {
    $('nudge').append(
      el(
        'button',
        { id: 'furnRemove', type: 'button', hidden: true, onclick: furnRemoveSelected, 'aria-label': 'かたづける' },
        furnSvgIcon('M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13'),
      ),
    )
  }
}

function furnPolyIcon(shapes) {
  const svg = document.createElementNS(FURN_SVG_NS, 'svg')
  svg.setAttribute('viewBox', '0 0 32 32')
  svg.setAttribute('aria-hidden', 'true')
  for (const [points, fill] of shapes) {
    const p = document.createElementNS(FURN_SVG_NS, 'polygon')
    p.setAttribute('points', points)
    p.setAttribute('fill', fill)
    svg.append(p)
  }
  return svg
}

// Isometric corner of two walls with a window and a wooden plank floor (reads as "walls and floor").
function furnRoomCornerIcon() {
  return furnPolyIcon([
    ['16,16 29,22.5 16,29 3,22.5', '#d99a62'],
    ['16,19.2 26,24.2 16,29 6,24.2', '#c88952'],
    ['3,10 16,3.5 16,16 3,22.5', '#efe2c8'],
    ['16,3.5 29,10 29,22.5 16,16', '#d8c7a7'],
    ['3,8.5 16,2 29,8.5 29,10.5 16,4 3,10.5', '#875734'],
    ['3,20.5 16,14 16,16 3,22.5', '#875734'],
    ['16,14 29,20.5 29,22.5 16,16', '#6e4527'],
    ['7,11.5 12.5,8.7 12.5,14.5 7,17.3', '#4b7799'],
    ['19.5,8.7 25,11.5 25,17.3 19.5,14.5', '#4b7799'],
  ])
}

// Colourful isometric wooden armchair matching #parts' palette (never a black silhouette).
function furnChairIcon() {
  return furnPolyIcon([
    ['7,22 9,23 9,28 7,27', '#734929'],
    ['23,23 25,22 25,27 23,28', '#5e3b20'],
    ['15,26 17,27 17,30 15,29', '#734929'],
    ['6,17 16,22 26,17 16,12', '#c85b48'],
    ['6,17 16,22 16,26 6,21', '#a56f42'],
    ['16,22 26,17 26,21 16,26', '#865833'],
    ['6,10 16,5 20,7 10,12', '#b98353'],
    ['6,10 10,12 10,19 6,17', '#946239'],
    ['10,12 20,7 20,14 10,19', '#c99361'],
  ])
}

function furnFitTabsMore() {
  const tabsWrap = $('furnTabsWrap')
  const tabsEl = $('furnTabs')
  const moreBtn = $('furnTabsMore')
  if (!tabsWrap || !tabsEl || !moreBtn) return
  const style = getComputedStyle(tabsEl)
  const horiz = style.overflowX === 'auto' && tabsEl.scrollWidth > tabsWrap.clientWidth + 2
  const vert = style.overflowY === 'auto' && tabsEl.scrollHeight > tabsWrap.clientHeight + 2
  moreBtn.hidden = !(horiz || vert)
  moreBtn.textContent = vert && !horiz ? '⌄' : '›'
}

function furnSlideTabs() {
  const tabsEl = $('furnTabs')
  if (!tabsEl) return
  const maxL = max(0, tabsEl.scrollWidth - tabsEl.clientWidth)
  const maxT = max(0, tabsEl.scrollHeight - tabsEl.clientHeight)
  if (maxL > 2) {
    tabsEl.scrollLeft =
      tabsEl.scrollLeft >= maxL - 2 ? 0 : min(maxL, tabsEl.scrollLeft + max(88, tabsEl.clientWidth - 46))
  } else if (maxT > 2) {
    tabsEl.scrollTop =
      tabsEl.scrollTop >= maxT - 2 ? 0 : min(maxT, tabsEl.scrollTop + max(88, tabsEl.clientHeight - 46))
  }
}

function furnUpdateStatusBanner() {
  const statusEl = $('furnStatus')
  const msgEl = $('furnStatusText')
  if (!statusEl || !msgEl) return
  const failed = furnKit.state === 'failed'
  const loading = furnKit.state === 'loading'
  statusEl.hidden = !(failed || loading)
  if (failed) msgEl.textContent = '家具の絵を読みこめませんでした。箱の形で置けます'
  else if (loading) msgEl.textContent = '家具の絵を読みこんでいます…'
  if ($('furnRetry')) $('furnRetry').hidden = !failed
}

// 16 tabs on phone (15 furniture kinds + walls/floor); 15 furniture kinds on desktop where #parts already shows walls/floor.
function furnTabsData() {
  const picker = furnPickerPieces()
  const kinds = furnKindList()
  const list = kinds.map((kind) => ({
    id: kind,
    label: BuildingCatalog.furniture.kinds[kind] ?? kind,
    repId: picker.find((r) => r.kind === kind)?.id ?? null,
  }))
  if (phone.matches) list.push({ id: FURN_BUILD_TAB, label: 'かべとゆか', repId: null })
  return list
}

function furnRenderTabs() {
  const tabsEl = $('furnTabs')
  if (!tabsEl) return
  const [prevLeft, prevTop] = [tabsEl.scrollLeft, tabsEl.scrollTop]
  const list = furnTabsData()
  if (!furn.tab || !list.some((t) => t.id === furn.tab)) furn.tab = list[0]?.id ?? FURN_BUILD_TAB
  tabsEl.replaceChildren(
    ...list.map((item) => {
      const btn = el('button', {
        type: 'button',
        'aria-label': item.label,
        'aria-pressed': String(item.id === furn.tab),
      })
      btn.dataset.kind = item.id
      if (item.repId) {
        const c = el('canvas', { width: 80, height: 80 })
        furnBlitThumb(c, item.repId)
        btn.append(c)
      } else btn.append(furnRoomCornerIcon())
      btn.onclick = () => {
        if (furn.tab === item.id) return
        furn.scrollByTab.set(furn.tab, $('furnBody').scrollTop)
        furn.tab = item.id
        furnRenderSheet()
      }
      return btn
    }),
  )
  furnFitTabsMore()
  tabsEl.scrollLeft = prevLeft
  tabsEl.scrollTop = prevTop
}

function furnRenderBody() {
  const bodyEl = $('furnBody')
  if (!bodyEl) return
  if (furn.tab === FURN_BUILD_TAB) {
    bodyEl.className = 'struct'
    bodyEl.replaceChildren(
      ...FURN_STRUCT_PARTS.map((id) => {
        const orig = $('parts')?.querySelector(`[data-part="${id}"]`)
        const btn = el(
          'button',
          { type: 'button', className: 'struct-btn', 'aria-pressed': String(!erasing && part === id && !placing) },
          orig?.querySelector('svg')?.cloneNode(true),
          el('span', { text: orig ? orig.textContent.trim() : '' }),
        )
        btn.dataset.structPart = String(id)
        btn.onclick = () => {
          stopPlacing()
          if (furn.hand) furn.hand.active = false
          furnClearChosen()
          furn.focus = ''
          choosePart(id)
          furnCloseSheet()
        }
        return btn
      }),
    )
    bodyEl.scrollTop = furn.scrollByTab.get(furn.tab) ?? 0
    return
  }
  bodyEl.className = 'tiles'
  // Design 3-3 condition 5: never open with white empty boxes — paint every tile before appending it!
  const fragment = document.createDocumentFragment()
  for (const row of furnPickerPieces().filter((r) => r.kind === furn.tab)) {
    const c = el('canvas', { width: FURN_THUMB_SIZE, height: FURN_THUMB_SIZE })
    furnBlitThumb(c, row.id)
    const btn = el(
      'button',
      {
        type: 'button',
        className: 'tile',
        'aria-label': row.name_ja,
        'aria-pressed': String(furn.hand?.piece === row.id && furn.hand.active),
      },
      c,
    )
    btn.dataset.piece = row.id
    btn.onclick = () => {
      furnChoosePiece(row.id)
      furnCloseSheet()
    }
    fragment.append(btn)
  }
  bodyEl.replaceChildren(fragment)
  bodyEl.scrollTop = furn.scrollByTab.get(furn.tab) ?? 0
}

function furnRenderSheet() {
  furnMakeSheetDOM()
  furnUpdateStatusBanner()
  furnRenderTabs()
  furnRenderBody()
  seeControls()
}

function furnChoosePiece(pieceId) {
  const row = catalogPieces.get(pieceId)
  if (!row) return
  stopPlacing()
  erasing = false
  placed = null
  part = 0
  lastTool = null
  if (viewMode !== 'plan' || walker) buildingView('plan')
  furn.hand = { piece: pieceId, facing: furnTowardViewer(), active: true }
  furnClearChosen()
  furn.focus = 'hand'
  furn.heldSign = ''
  compare(false)
  showHeld()
  notifyEdit('')
  request()
}

function furnOpenSheet() {
  if (stroke || playing || !editing || !building) return
  if (viewMode !== 'plan' || walker) buildingView('plan')
  furn.open = true
  document.querySelector('main').classList.add('furn-sheet')
  furnRenderSheet()
  furn.openedCam = { ...camera }
  furnUpdateViewOffset()
  request()
}

function furnCloseSheet(keepToolsSheet = false) {
  if (!furn.open) return false
  if (furn.tab && $('furnBody')) furn.scrollByTab.set(furn.tab, $('furnBody').scrollTop)
  furn.open = false
  viewShift.x = 0
  viewShift.y = 0
  furn.openedCam = null
  document.querySelector('main').classList.remove('furn-sheet')
  if (!keepToolsSheet && sheet === 'tools' && building) openSheet('')
  request()
  return true
}

function furnToggleSheet() {
  if (furn.open) furnCloseSheet()
  else furnOpenSheet()
}

function furnSchedulePrewarm() {
  clearTimeout(furn.prewarmTimer)
  const tabs = furnTabsData()
  const firstTab = furn.tab || tabs[0]?.id || ''
  const unique = [
    ...new Set([
      ...tabs.map((t) => t.repId).filter(Boolean),
      ...furnPickerPieces()
        .filter((r) => r.kind === firstTab)
        .map((r) => r.id),
    ]),
  ]
  let idx = 0
  const step = () => {
    const deadline = performance.now() + 4
    while (idx < unique.length && performance.now() < deadline) furnThumbCanvas(unique[idx++])
    if (idx < unique.length) furn.prewarmTimer = setTimeout(step, 16)
  }
  furn.prewarmTimer = setTimeout(step, 0)
}

function furnOnKitLoaded() {
  furnThumbCache.clear()
  furn.heldSign = ''
  if (furn.open) furnRenderSheet()
  furnSchedulePrewarm()
  request()
}

function furnOnKitFailed() {
  if (furn.open) furnRenderSheet()
  if (building) notifyEdit('家具の絵を読みこめませんでした。箱の形で表示します')
}

function furnGoalIcon(goal) {
  const c = el('canvas', { width: 48, height: 48, className: 'goal-pic', 'aria-hidden': 'true' })
  if (catalogPieces.has(goal)) furnBlitThumb(c, goal)
  return c
}

function furnSetupBuilding() {
  furnMakeSheetDOM()
  if ($('furnOpen')) return
  $('parts').append(
    el(
      'button',
      {
        id: 'furnOpen',
        type: 'button',
        'aria-expanded': 'false',
        onclick: () => {
          stopPlacing()
          furnToggleSheet()
        },
      },
      furnChairIcon(),
      document.createTextNode('家具'),
    ),
  )
}
