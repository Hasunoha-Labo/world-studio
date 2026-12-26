// Rooms in the game's measures (issue #19, page unit 1).
// Loaded only when ROOM_MEASURES is enabled in world/build.py.
// Single source of truth for wall reading: readWalls in world/shared/building.mjs.
//
// Dimensions at locked goccha-v2 commit ff264023bbcddf980dcce0443c209728bb8ff9d5:
//   - Storey / wall height: 1.25 m (40/32 m) — tools/art/exterior/plan.py (CELL=32, STOREY=40),
//     tools/art/exterior/parts.py (HEIGHT=40), world/kit/furniture.json (catalog.storey.height=1.25).
//   - Wall thickness: 0.125 m (4/32 m) — tools/art/exterior/parts.py (SKIN=4 in _wall),
//     world/shared/building.mjs (WALL_THICKNESS_IN=0.125).
//   - Cut height (near walls in open view): 0.25 m (8/32 m) — lower rail height y<8 in
//     tools/art/exterior/sets/walls.py (_rails), strictly below every window sill y>=10 in
//     tools/art/exterior/sets/openings.py (compare cave_look.gd LOW=0.29 which would clip sills).
//   - Door opening: width 22/32 m (0.6875 m), height 32/32 m (1.0 m) — tools/art/exterior/parts.py (DOORWAY=(11,32)).
//   - Window opening: width 14/32 m (0.4375 m), y 12/32..29/32 m (0.375..0.90625 m) — tools/art/exterior/sets/windows.py.
//   - Initial room view: yaw -45 deg, pitch 39 deg down — client/explore/free_camera.gd (QUARTER_YAW, QUARTER_PITCH).
//   - Walking speed: 2.4 m/s (2400 mm/s, 416.67 ms/cell) — crates/sim/src/explore/surface.rs (SurfaceTuning::STANDARD).
//   - Figure scale: 1 / 2.1 of the baked studio mesh — world/wanderer.py baked vertices at *2.1.

const ROOM_FLOOR_H = 2 / 32 // 0.0625 m: crisp raised plank surface above grass
const ROOM_WALL_H = 40 / 32 // 1.25 m: tools/art/exterior/parts.py HEIGHT=40
const ROOM_CUT_H = 8 / 32 // 0.25 m: tools/art/exterior/sets/walls.py _rails y<8
const ROOM_DOOR_W = 22 / 32 // 0.6875 m: tools/art/exterior/parts.py DOORWAY=(11, 32)
const ROOM_DOOR_H = 32 / 32 // 1.0 m: tools/art/exterior/parts.py DOORWAY=(11, 32)
const ROOM_WIN_W = 14 / 32 // 0.4375 m: tools/art/exterior/sets/windows.py
const ROOM_WIN_LOW = 12 / 32 // 0.375 m
const ROOM_WIN_HIGH = 29 / 32 // 0.90625 m

const ROOM_YAW = -PI / 4 // -45 deg: client/explore/free_camera.gd QUARTER_YAW
const ROOM_PITCH = (39 * PI) / 180 // 39 deg: client/explore/free_camera.gd QUARTER_PITCH
const ROOM_MIN_PX_PER_M = 40 // design 3-3: never smaller than 40 px per metre

const ROOM_FIGURE_SCALE = 1 / 2.1
const ROOM_WALK_SPEED_MPS = 2.4 // crates/sim/src/explore/surface.rs SurfaceTuning::STANDARD.walk_mm_per_second = 2400
const ROOM_STEP_MS = 1000 / ROOM_WALK_SPEED_MPS // 416.67 ms per 1 m cell
// Measured from stride0..stride9 in world/data.json at 1/2.1 scale: planted foot sweeps ~0.060 m/frame
// in mid-stance (0.476 m peak-to-peak over 10 frames) -> 16.5 frames/m keeps the planted foot still on the floor.
const ROOM_STRIDE_FRAMES = 16.5

const ROOM_ROOF_DROP = 2.35 - (ROOM_FLOOR_H + ROOM_WALL_H) // seats today's roof onto 1.25 m walls (temporary until unit 4)

const ROOM_SIDES = [
  [0, 1], // 0: south
  [1, 0], // 1: east
  [0, -1], // 2: north
  [-1, 0], // 3: west
]

const ROOM_BARRIER_RANK = { d: 1, w: 2, '#': 3 }

// Result of the most recent roomPickPart call: distinguishes floor vs wall panel vs solid post vs furniture vs roof.
let roomPickedKind = '' // 'floor' | 'panel' | 'solid' | 'furniture' | 'roof' | ''
let roomPickedBarrier = '' // 'wall' | 'window' | 'door' | ''
let roomPickedThing = null // { bIdx, tIdx, thing } | null
let roomPickedWallDepth = -Infinity // camera depth of closest wall/solid/roof hit at last pick
let roomPickedHits = [] // all unoccluded furniture/tabletop ray hits at last pick, front-to-back
let roomPickedDoorAir = false // true when last pick fell back to open doorway air (only floor/ground behind)

// ---- Startup: scale figure meshes and create secondary eraser preview SVG path.
let roomScaledFigures = false
function roomInit() {
  if (!roomScaledFigures) {
    roomScaledFigures = true
    for (const [key, group] of groups) {
      if (!/^(traveler|stride\d)$/.test(key)) continue
      const scaled = new Float32Array(group.geo)
      for (let k = 0; k < scaled.length; k += 9) {
        scaled[k] *= ROOM_FIGURE_SCALE
        scaled[k + 1] *= ROOM_FIGURE_SCALE
        scaled[k + 2] *= ROOM_FIGURE_SCALE
      }
      buildGroup(key, scaled)
    }
  }
  if ($('ink') && !$('roomShift')) {
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path')
    path.id = 'roomShift'
    $('ink').append(path)
  }
}

function roomFocusY() {
  return viewMode === 'outside' ? 1.15 : viewMode === 'walk' ? 0.52 : 0.44
}

// ---- Cached 4-connected building clusters (one per building in worldBuildings).
let roomCache = null // { clusters, byCell, wallsByKey }
let roomDirty = true
let roomDiffCache = null // { plan, key, diff }

function roomMarkDirty() {
  roomDirty = true
  roomDiffCache = null
}

// Builds panel & solid descriptors once per unique cluster rows string, derived solely from readWalls.
function roomCompileCluster(rows, walls) {
  const w = walls.width
  const h = walls.depth
  const panels = []
  const solids = []

  const markAt = (lx, lz) => (lx >= 0 && lz >= 0 && lx < w && lz < h ? rows[lz][lx] : '_')
  const bareWalls = rows.every((r) => [...r].every((ch) => ch === '_' || ch === '#' || ch === 'w' || ch === 'd'))
  const ownerOf = (ax, az, bx, bz) => {
    const aRank = ROOM_BARRIER_RANK[markAt(ax, az)] ?? 0
    const bRank = ROOM_BARRIER_RANK[markAt(bx, bz)] ?? 0
    if (aRank > bRank) return [ax, az]
    if (bRank > aRank) return [bx, bz]
    // Equal rank (both same barrier): prefer the cell on the north/west side in readWalls convention (bx, bz).
    return walls.covers(bx, bz) ? [bx, bz] : [ax, az]
  }

  const T = WALL_THICKNESS_IN
  const isRoom = (x, y) => walls.covers(x, y) && !walls.isSolid(x, y)

  // Each covered non-solid cell draws its own 0.125 m slab along each bounded wall edge (outer wall = 1 slab,
  // inner wall = 2 back-to-back slabs, solid cells get none, uncovered cells never get any).
  // One ownership rule for corners: horizontal (N/S) edges own every 0.125 m corner square they meet — both
  // inside a cell (where vertical W/E slabs start behind N/S) and at reflex corners (where a cell has neither
  // adjacent wall of its own, yet two perpendicular walls meet that vertex). The corner square inherits that
  // horizontal panel's cut height, colour, and owner cell.

  // North edges: horizontal border at z = ly, x in [lx, lx + 1].
  for (let ly = 0; ly <= h; ly++) {
    for (let lx = 0; lx < w; lx++) {
      const kind = walls.northEdge(lx, ly)
      if (!kind) continue
      const northCov = walls.covers(lx, ly - 1)
      const southCov = walls.covers(lx, ly)
      const outSide = !northCov && southCov ? 2 : northCov && !southCov ? 0 : -1
      const [ox, oz] = ownerOf(lx, ly - 1, lx, ly)
      const slabs = []
      const sw =
        isRoom(lx - 1, ly) &&
        !walls.northEdge(lx - 1, ly) &&
        !walls.westEdge(lx, ly) &&
        Boolean(walls.westEdge(lx, ly - 1))
      const se =
        isRoom(lx + 1, ly) &&
        !walls.northEdge(lx + 1, ly) &&
        !walls.westEdge(lx + 1, ly) &&
        Boolean(walls.westEdge(lx + 1, ly - 1))
      if (isRoom(lx, ly)) {
        slabs.push({ rot: 0, u0: sw ? -T : 0, u1: se ? 1 + T : 1 })
      } else {
        if (sw) slabs.push({ rot: 0, u0: -T, u1: 0 })
        if (se) slabs.push({ rot: 0, u0: 1, u1: 1 + T })
      }
      const nw =
        isRoom(lx - 1, ly - 1) &&
        !walls.northEdge(lx - 1, ly) &&
        !walls.westEdge(lx, ly - 1) &&
        Boolean(walls.westEdge(lx, ly))
      const ne =
        isRoom(lx + 1, ly - 1) &&
        !walls.northEdge(lx + 1, ly) &&
        !walls.westEdge(lx + 1, ly - 1) &&
        Boolean(walls.westEdge(lx + 1, ly))
      if (isRoom(lx, ly - 1)) {
        slabs.push({ rot: PI, u0: ne ? -T : 0, u1: nw ? 1 + T : 1 })
      } else {
        if (ne) slabs.push({ rot: PI, u0: -T, u1: 0 })
        if (nw) slabs.push({ rot: PI, u0: 1, u1: 1 + T })
      }
      panels.push({
        axis: 0,
        lx,
        ly,
        mx: lx + 0.5,
        mz: ly,
        kind,
        outSide,
        bareInner: bareWalls && ly > 0 && ly < h,
        ox,
        oz,
        slabs,
      })
    }
  }

  // West edges: vertical border at x = lx, z in [ly, ly + 1].
  for (let ly = 0; ly < h; ly++) {
    for (let lx = 0; lx <= w; lx++) {
      const kind = walls.westEdge(lx, ly)
      if (!kind) continue
      const westCov = walls.covers(lx - 1, ly)
      const eastCov = walls.covers(lx, ly)
      const outSide = !westCov && eastCov ? 3 : westCov && !eastCov ? 1 : -1
      const [ox, oz] = ownerOf(lx - 1, ly, lx, ly)
      const slabs = []
      if (isRoom(lx, ly)) {
        const trimN = Boolean(walls.northEdge(lx, ly))
        const trimS = Boolean(walls.northEdge(lx, ly + 1))
        slabs.push({ rot: PI / 2, u0: trimS ? T : 0, u1: trimN ? 1 - T : 1 })
      }
      if (isRoom(lx - 1, ly)) {
        const trimN = Boolean(walls.northEdge(lx - 1, ly))
        const trimS = Boolean(walls.northEdge(lx - 1, ly + 1))
        slabs.push({ rot: -PI / 2, u0: trimN ? T : 0, u1: trimS ? 1 - T : 1 })
      }
      panels.push({
        axis: 1,
        lx,
        ly,
        mx: lx,
        mz: ly + 0.5,
        kind,
        outSide,
        bareInner: bareWalls && lx > 0 && lx < w,
        ox,
        oz,
        slabs,
      })
    }
  }

  // Solid cells (lone posts and closed wall pockets from readWalls).
  for (let lz = 0; lz < h; lz++) {
    for (let lx = 0; lx < w; lx++) {
      if (!walls.isSolid(lx, lz)) continue
      const hasEdge = Boolean(
        walls.northEdge(lx, lz) || walls.northEdge(lx, lz + 1) || walls.westEdge(lx, lz) || walls.westEdge(lx + 1, lz),
      )
      // Outward sides touching outside, so a solid pocket on a near outer wall cuts cleanly with its wall.
      const outSides = []
      for (let sd = 0; sd < 4; sd++) {
        const [dx, dz] = ROOM_SIDES[sd]
        if (!walls.covers(lx + dx, lz + dz)) outSides.push(sd)
      }
      solids.push({ lx, lz, mark: markAt(lx, lz), pocket: hasEdge, outSides })
    }
  }

  return { walls, panels, solids }
}

function roomPlan(overrideBuildings = null) {
  if (overrideBuildings) return savingBuildPlan(overrideBuildings, roomCache?.wallsByKey)
  if (!roomDirty && roomCache) return roomCache
  roomCache = savingBuildPlan(worldBuildings, roomCache?.wallsByKey)
  roomDirty = false
  return roomCache
}

// ---- Cutaway policy (conditions 8 & 16).
function roomCutSide(side) {
  if (camera.p > 1.54) return true
  if (side < 0) return false
  const [dx, dz] = ROOM_SIDES[side]
  return -sin(camera.a) * dx + cos(camera.a) * dz > 0.2
}

function roomPanelCut(panel, open) {
  return open && (panel.bareInner || roomCutSide(panel.outSide))
}

function roomSolidCut(solid, open) {
  if (!open) return false
  if (camera.p > 1.54) return true
  return solid.pocket && solid.outSides.some(roomCutSide)
}

// ---- Geometry (boxes in local frame, shared by drawing, picking, and eraser outline).
const roomBoxCache = new Map()

function roomFloorBoxes() {
  const key = 'rfloor'
  if (roomBoxCache.has(key)) return roomBoxCache.get(key)
  const boxes = [[0, ROOM_FLOOR_H / 2, 0, 1, ROOM_FLOOR_H, 1, oak]]
  const plankH = 0.022
  const plankY = ROOM_FLOOR_H - plankH / 2 + 0.002
  for (let k = 0; k < 4; k++) {
    boxes.push([0, plankY, k * 0.25 - 0.375, 0.985, plankH, 0.236, [0xd8985f, 0xc98d58, 0xe1a76b, 0xcb8951][k]])
  }
  roomBoxCache.set(key, boxes)
  return boxes
}

// A piece of a panel that only fills a corner beside its edge has no share of the edge's door or window.
const roomSlabKind = (panel, { u0, u1 }) => (u1 <= 0 || u0 >= 1 ? 'wall' : panel.kind)
const roomSlabKey = (kind, cut, partition, u0, u1) =>
  `rp:${kind}:${cut ? 1 : 0}:${partition ? 1 : 0}:${u0.toFixed(4)}:${u1.toFixed(4)}`

// Boxes for one per-cell wall slab of depth WALL_THICKNESS_IN (0.125 m) in local frame:
// X in [u0 - 0.5, u1 - 0.5] (opening always centered at X = 0), Z in [0, WALL_THICKNESS_IN] (0 = border, +Z = room interior).
// Top/cap rails match slab depth exactly (zero overhang -> zero coplanar overlap and zero protrusion into uncovered cells).
// Window sills, mullions, glass, and door thresholds stay flush on Z = 0 and extend only into the room (+Z).
function roomSlabBoxes(kind, cut, partition = false, u0 = 0, u1 = 1) {
  const skind = roomSlabKind({ kind }, { u0, u1 })
  const t = WALL_THICKNESS_IN
  const zMid = t / 2
  const f = ROOM_FLOOR_H
  const key = roomSlabKey(skind, cut, partition, u0, u1)
  if (roomBoxCache.has(key)) return roomBoxCache.get(key)
  const boxes = []
  const body = partition ? 0xe8d0a4 : cream
  const trim = partition ? 0x9c6e46 : oak
  const ledge = partition ? 0xc49562 : honey
  const x0 = u0 - 0.5
  const x1 = u1 - 0.5
  const len = x1 - x0
  const xMid = (x0 + x1) / 2
  const pushSplit = (openW, yMid, h, color) => {
    const leftW = -openW / 2 - x0
    const rightW = x1 - openW / 2
    if (leftW > 0.005) boxes.push([x0 + leftW / 2, yMid, zMid, leftW, h, t, color])
    if (rightW > 0.005) boxes.push([x1 - rightW / 2, yMid, zMid, rightW, h, t, color])
  }

  if (cut) {
    const h = ROOM_CUT_H
    const capH = 0.05
    if (skind === 'door') {
      pushSplit(ROOM_DOOR_W, f + h / 2, h, trim)
      boxes.push([0, f + 0.02, zMid + 0.003, ROOM_DOOR_W, 0.04, t + 0.006, 0x9e4b36])
    } else {
      boxes.push([xMid, f + (h - capH) / 2, zMid, len, h - capH, t, trim])
      if (skind === 'window') {
        const w0 = max(x0, -0.5)
        const w1 = min(x1, 0.5)
        boxes.push([(w0 + w1) / 2, f + h - capH / 2, zMid, w1 - w0, capH, t, 0x4b7799])
        if (x0 < -0.5 - 0.005) boxes.push([(x0 - 0.5) / 2, f + h - capH / 2, zMid, -0.5 - x0, capH, t, ledge])
        if (x1 > 0.5 + 0.005) boxes.push([(0.5 + x1) / 2, f + h - capH / 2, zMid, x1 - 0.5, capH, t, ledge])
      } else {
        boxes.push([xMid, f + h - capH / 2, zMid, len, capH, t, ledge])
      }
    }
    roomBoxCache.set(key, boxes)
    return boxes
  }

  const H = ROOM_WALL_H
  const baseH = 5 / 32 // tools/art/exterior/parts.py BASE=5
  const topRailH = 4 / 32
  if (skind === 'wall') {
    boxes.push([xMid, f + baseH / 2, zMid, len, baseH, t, trim])
    boxes.push([xMid, f + baseH + (H - baseH - topRailH) / 2, zMid, len, H - baseH - topRailH, t, body])
    boxes.push([xMid, f + H - topRailH / 2, zMid, len, topRailH, t, trim])
  } else if (skind === 'window') {
    boxes.push([xMid, f + baseH / 2, zMid, len, baseH, t, trim])
    boxes.push([xMid, f + (baseH + ROOM_WIN_LOW) / 2, zMid, len, ROOM_WIN_LOW - baseH, t, body])
    const openH = ROOM_WIN_HIGH - ROOM_WIN_LOW
    pushSplit(ROOM_WIN_W, f + ROOM_WIN_LOW + openH / 2, openH, body)
    const headH = H - topRailH - ROOM_WIN_HIGH
    boxes.push([xMid, f + ROOM_WIN_HIGH + headH / 2, zMid, len, headH, t, body])
    boxes.push([xMid, f + H - topRailH / 2, zMid, len, topRailH, t, trim])
    boxes.push([0, f + ROOM_WIN_LOW + openH / 2, t * 0.275, ROOM_WIN_W, openH, t * 0.55, 0x3b6787])
    boxes.push([0, f + ROOM_WIN_LOW + openH / 2, zMid + 0.005, 0.04, openH, t + 0.01, trim])
    boxes.push([0, f + ROOM_WIN_LOW + openH / 2, zMid + 0.005, ROOM_WIN_W, 0.04, t + 0.01, trim])
    boxes.push([0, f + ROOM_WIN_LOW, zMid + 0.015, ROOM_WIN_W + 0.08, 0.055, t + 0.03, ledge])
  } else {
    pushSplit(ROOM_DOOR_W, f + ROOM_DOOR_H / 2, ROOM_DOOR_H, trim)
    const lintelH = H - ROOM_DOOR_H
    boxes.push([xMid, f + ROOM_DOOR_H + lintelH / 2, zMid, len, lintelH, t, trim])
    boxes.push([0, f + 0.02, zMid + 0.003, ROOM_DOOR_W, 0.04, t + 0.006, 0x9e4b36])
  }
  roomBoxCache.set(key, boxes)
  return boxes
}

// Solid cell (lone post or solid pocket cell).
function roomSolidBoxes(solid, cut) {
  const key = `rsolid:${solid.mark}:${solid.pocket ? 1 : 0}:${cut ? 1 : 0}`
  if (roomBoxCache.has(key)) return roomBoxCache.get(key)
  const f = ROOM_FLOOR_H
  const h = cut ? ROOM_CUT_H : ROOM_WALL_H
  const capH = 0.06
  const w = solid.pocket ? 0.994 : 0.44
  const accent = solid.mark === 'w' ? 0x4b7799 : solid.mark === 'd' ? 0x9e4b36 : honey
  const boxes = [
    [0, f + (h - capH) / 2, 0, w, h - capH, w, oak],
    [0, f + h - capH / 2, 0, solid.pocket ? w : w + 0.03, capH, solid.pocket ? w : w + 0.03, accent],
  ]
  if (!cut && !solid.pocket) {
    boxes.push([0, f + (h - capH) * 0.5, 0, w + 0.008, (h - capH) * 0.62, w + 0.008, cream])
  }
  roomBoxCache.set(key, boxes)
  return boxes
}

// Today's roof seated onto 1.25 m walls (temporary until unit 4).
function roomRoofOver(x, z) {
  let a = 0
  let b = 0
  while (a < 4 && piece(x, z - a - 1)) a++
  while (b < 4 && piece(x, z + b + 1)) b++
  const key = `rroof:${a}-${b}`
  if (!roomBoxCache.has(key)) {
    roomBoxCache.set(
      key,
      roofBoxes(a, b).map(([bx, by, bz, w, h, d, c]) => [bx, by - ROOM_ROOF_DROP, bz, w, h, d, c]),
    )
  }
  return [key, roomBoxCache.get(key)]
}

function roomChimneyBoxes() {
  const key = 'rchimney'
  if (roomBoxCache.has(key)) return roomBoxCache.get(key)
  const boxes = [
    [0, 3.38 - ROOM_ROOF_DROP, -0.1, 0.56, 2.2, 0.51, 0x987d69],
    [0, 4.51 - ROOM_ROOF_DROP, -0.1, 0.7, 0.19, 0.64, slate],
    [0, 4.61 - ROOM_ROOF_DROP, -0.1, 0.42, 0.04, 0.38, 0x372e26],
  ]
  roomBoxCache.set(key, boxes)
  return boxes
}

// ---- Drawing.
function roomPushGroup(key, boxes, x, y, z, rot = 0) {
  if (!groups.has(key)) buildGroup(key, triangles(boxes))
  groups.get(key).list.push(x, y, z, rot)
}

function roomDrawCluster(cluster, x0, z0, x1, z1, span, open) {
  const { minX, minZ, width: cw, depth: ch } = cluster
  if (minX + cw < x0 - 1 || minX > x1 + 1 || minZ + ch < z0 - 1 || minZ > z1 + 1) return

  if (span >= 75 && !open) {
    const distantBox = [[0, 0.9, 0, 1, 1.8, 1, brick]]
    for (const i of cluster.cells) {
      const [x, z] = pos(i)
      if (x < x0 - 1 || x > x1 || z < z0 - 1 || z > z1) continue
      roomPushGroup('rdistant', distantBox, x + 0.5, -1, z + 0.5, 0)
    }
    return
  }

  const floorB = roomFloorBoxes()
  for (const i of cluster.cells) {
    const [x, z] = pos(i)
    if (x < x0 - 1 || x > x1 || z < z0 - 1 || z > z1) continue
    const y = span < 95 ? centerStep(i) : -1
    roomPushGroup('rfloor', floorB, x + 0.5, y, z + 0.5, 0)
    if (!open) {
      const [rKey, rBoxes] = roomRoofOver(x, z)
      roomPushGroup(rKey, rBoxes, x + 0.5, y, z + 0.5, 0)
      if (cluster.fireCells.has(i)) roomPushGroup('rchimney', roomChimneyBoxes(), x + 0.5, y, z + 0.5, 0)
    }
  }
  furnDrawClusterThings(cluster, x0, z0, x1, z1, span, open)

  for (const panel of cluster.panels) {
    const wx = minX + panel.mx
    const wz = minZ + panel.mz
    if (wx < x0 - 1.5 || wx > x1 + 1.5 || wz < z0 - 1.5 || wz > z1 + 1.5) continue
    const cut = roomPanelCut(panel, open)
    const partition = panel.outSide < 0
    const ownerCell = cell(minX + panel.ox, minZ + panel.oz)
    const y = span < 95 ? centerStep(ownerCell) : -1
    for (const slab of panel.slabs) {
      const skind = roomSlabKind(panel, slab)
      const boxes = roomSlabBoxes(skind, cut, partition, slab.u0, slab.u1)
      roomPushGroup(roomSlabKey(skind, cut, partition, slab.u0, slab.u1), boxes, wx, y, wz, slab.rot)
    }
  }

  for (const solid of cluster.solids) {
    const wx = minX + solid.lx
    const wz = minZ + solid.lz
    if (wx < x0 - 1 || wx > x1 || wz < z0 - 1 || wz > z1) continue
    const cut = roomSolidCut(solid, open)
    const y = span < 95 ? centerStep(cell(wx, wz)) : -1
    const boxes = roomSolidBoxes(solid, cut)
    const key = `rsolid:${solid.mark}:${solid.pocket ? 1 : 0}:${cut ? 1 : 0}`
    roomPushGroup(key, boxes, wx + 0.5, y, wz + 0.5, 0)
  }
}

function roomDrawBuildings(x0, z0, x1, z1, span) {
  const plan = roomPlan()
  const open = partsOpen()
  for (const cluster of plan.clusters) {
    roomDrawCluster(cluster, x0, z0, x1, z1, span, open)
  }
}

function roomDrawStampPreview(span) {
  if (!placing || stamp.at === null || part !== STAMP || viewMode !== 'plan' || walker) return
  const [left, top, w, h] = stampFrame(stamp.at)
  const preview = { ...structuredClone(savingStampBuilding()), at: [left, top] }
  const plan = roomPlan([preview])
  for (const cluster of plan.clusters) {
    roomDrawCluster(cluster, left - 2, top - 2, left + w + 2, top + h + 2, span, true)
  }
}

function roomCamDepth(wx, wy, wz) {
  return wy * sin(camera.p) + (-wx * sin(camera.a) + wz * cos(camera.a)) * cos(camera.p)
}

function roomRayBoxesTop(boxes, cx, base, cz, rot, ox, oz, vx, vz, minY) {
  let best = -Infinity
  const c = cos(rot)
  const s = sin(rot)
  for (const [bx, by, bz, w, h, d] of boxes) {
    let low = max(minY, base + by - h / 2)
    let top = base + by + h / 2
    if (top <= low) continue
    const u = cx + (c * bx + s * bz) - ox
    const v = cz + (-s * bx + c * bz) - oz
    const rx = (abs(c) * w + abs(s) * d) / 2
    const rz = (abs(s) * w + abs(c) * d) / 2
    if (abs(vx) < 1e-10) {
      if (abs(u) > rx) continue
    } else {
      const near = (u - rx) / vx
      const far = (u + rx) / vx
      low = max(low, min(near, far))
      top = min(top, max(near, far))
    }
    if (abs(vz) < 1e-10) {
      if (abs(v) > rz) continue
    } else {
      const near = (v - rz) / vz
      const far = (v + rz) / vz
      low = max(low, min(near, far))
      top = min(top, max(near, far))
    }
    if (top >= low && top > best) best = top
  }
  return best
}

const ROOM_DOOR_PICK_BOX = [
  [0, ROOM_FLOOR_H + ROOM_DOOR_H / 2, WALL_THICKNESS_IN / 2, ROOM_DOOR_W, ROOM_DOOR_H, WALL_THICKNESS_IN],
]

// Visits every opaque barrier (roofs when closed, panels, uncut door openings, solids) in [x0..x1, z0..z1].
// Returning true from `visit` stops early (used by roomWallBlocksPoint); roomPickPart scans all.
function roomEachBarrier(plan, x0, z0, x1, z1, open, visit) {
  for (const cluster of plan.clusters) {
    const { minX, minZ, width: cw, depth: ch } = cluster
    if (minX + cw < x0 || minX > x1 || minZ + ch < z0 || minZ > z1) continue
    if (!open) {
      for (const i of cluster.cells) {
        const [x, z] = pos(i)
        if (x < x0 || x > x1 || z < z0 || z > z1) continue
        if (visit(roomRoofOver(x, z)[1], x + 0.5, centerStep(i) * zoomY, z + 0.5, 0, i, 'roof', '', true)) return true
      }
    }
    for (const panel of cluster.panels) {
      const wx = minX + panel.mx
      const wz = minZ + panel.mz
      if (wx < x0 - 1 || wx > x1 + 1 || wz < z0 - 1 || wz > z1 + 1) continue
      const cut = roomPanelCut(panel, open)
      const ownerCell = cell(minX + panel.ox, minZ + panel.oz)
      const base = centerStep(ownerCell) * zoomY
      const partition = panel.outSide < 0
      for (const slab of panel.slabs) {
        const skind = roomSlabKind(panel, slab)
        const boxes = roomSlabBoxes(skind, cut, partition, slab.u0, slab.u1)
        if (visit(boxes, wx, base, wz, slab.rot, ownerCell, 'panel', panel.kind, false)) return true
        if (!cut && skind === 'door') {
          if (visit(ROOM_DOOR_PICK_BOX, wx, base, wz, slab.rot, ownerCell, 'door-air', 'door', false)) return true
        }
      }
    }
    for (const solid of cluster.solids) {
      const wx = minX + solid.lx
      const wz = minZ + solid.lz
      if (wx < x0 || wx > x1 || wz < z0 || wz > z1) continue
      const solidCell = cell(wx, wz)
      const base = centerStep(solidCell) * zoomY
      if (
        visit(
          roomSolidBoxes(solid, roomSolidCut(solid, open)),
          wx + 0.5,
          base,
          wz + 0.5,
          0,
          solidCell,
          'solid',
          solid.mark,
          false,
        )
      )
        return true
    }
  }
  return false
}

// Whether an opaque wall/window/door panel, solid post, or roof stands strictly between (wx, wy, wz) and the camera.
function roomWallBlocksPoint(wx, wy, wz) {
  const open = partsOpen()
  const vx = (-sin(camera.a) * cos(camera.p)) / sin(camera.p)
  const vz = (cos(camera.a) * cos(camera.p)) / sin(camera.p)
  const ox = wx - vx * wy
  const oz = wz - vz * wy
  const minY = wy + 0.03
  const high = HEIGHT_LIMIT * step + (open ? 2 : 4.2)
  const x0 = max(0, floor(min(ox + vx * minY, ox + vx * high)) - 1)
  const x1 = min(W - 1, floor(max(ox + vx * minY, ox + vx * high)) + 1)
  const z0 = max(0, floor(min(oz + vz * minY, oz + vz * high)) - 1)
  const z1 = min(H - 1, floor(max(oz + vz * minY, oz + vz * high)) + 1)
  return roomEachBarrier(
    roomPlan(),
    x0,
    z0,
    x1,
    z1,
    open,
    (boxes, cx, base, cz, rot, _cellId, kind) =>
      kind !== 'door-air' && roomRayBoxesTop(boxes, cx, base, cz, rot, ox, oz, vx, vz, minY) > minY,
  )
}

// ---- Ray picking: uses the exact boxes drawn, never hits cut-away air.
function roomPickPart(px, py, gx, gz) {
  const { ox, oz, vx, vz } = sightLine(px, py)
  const groundFront = gx < 0 || gz < 0 ? 0 : elevation(gx, gz)
  let front = groundFront
  let wallFront = -Infinity
  let owner = null
  const open = partsOpen()
  const high = HEIGHT_LIMIT * step + (open ? 2 : 4.2)
  pickedRoof = false
  roomPickedKind = ''
  roomPickedBarrier = ''
  roomPickedThing = null
  roomPickedWallDepth = -Infinity
  roomPickedHits = []
  roomPickedDoorAir = false
  const furnHits = []
  let doorAir = null

  const plan = stroke?.roomPlan ?? roomPlan()
  const x0 = max(0, floor(min(ox + vx * front, ox + vx * high)) - 1)
  const x1 = min(W - 1, floor(max(ox + vx * front, ox + vx * high)) + 1)
  const z0 = max(0, floor(min(oz + vz * front, oz + vz * high)) - 1)
  const z1 = min(H - 1, floor(max(oz + vz * front, oz + vz * high)) + 1)

  const testBoxes = (boxes, cx, base, cz, rot, cellId, kind, barrier = '', roof = false, thingHit = null) => {
    if (kind === 'door-air') {
      const top = roomRayBoxesTop(boxes, cx, base, cz, rot, ox, oz, vx, vz, groundFront)
      if (top > groundFront && (!doorAir || top > doorAir.top)) doorAir = { cellId, top }
      return
    }
    const minY = kind === 'floor' ? front : groundFront
    const top = roomRayBoxesTop(boxes, cx, base, cz, rot, ox, oz, vx, vz, minY)
    if (top <= minY) return
    if (kind === 'panel' || kind === 'solid' || kind === 'roof') {
      if (top > wallFront) wallFront = top
    } else if (kind === 'furniture' && thingHit) {
      furnHits.push({ ...thingHit, top })
    }
    if (top > front) {
      front = top
      owner = cellId
      pickedRoof = roof
      roomPickedKind = kind
      roomPickedBarrier = barrier
      roomPickedThing = thingHit
    }
  }

  const floorB = roomFloorBoxes()
  for (const cluster of plan.clusters) {
    const { minX, minZ, width: cw, depth: ch } = cluster
    if (minX + cw < x0 || minX > x1 || minZ + ch < z0 || minZ > z1) continue

    // Floors.
    for (const i of cluster.cells) {
      const [x, z] = pos(i)
      if (x < x0 || x > x1 || z < z0 || z > z1) continue
      testBoxes(floorB, x + 0.5, centerStep(i) * zoomY, z + 0.5, 0, i, 'floor')
    }

    // Furniture things (single-cell, multi-cell, wall-mounted, and tabletop items).
    // Hidden wall hangings behind cut-low walls are never pickable (condition 9 / 3-3 condition 1).
    const things = Array.isArray(cluster.building.storeys[0].things) ? cluster.building.storeys[0].things : []
    for (let tIdx = 0; tIdx < things.length; tIdx++) {
      const thing = things[tIdx]
      if (furnThingHidden(cluster, thing, open)) continue
      const ownerCell = cell(minX + thing.at[0], minZ + thing.at[1])
      if (!valid(ownerCell)) continue
      const [bx, by, bz, bw, bh, bd] = furnBoxGeo(furnBox(thing))
      const cx = minX + bx
      const cz = minZ + bz
      if (cx < x0 - 2 || cx > x1 + 2 || cz < z0 - 2 || cz > z1 + 2) continue
      const base = centerStep(ownerCell) * zoomY
      testBoxes(
        [[0, ROOM_FLOOR_H + by, 0, max(0.08, bw), max(0.04, bh), max(0.08, bd)]],
        cx,
        base,
        cz,
        0,
        ownerCell,
        'furniture',
        '',
        false,
        {
          bIdx: cluster.bIdx,
          tIdx,
          onIdx: -1,
          thing,
          on: null,
        },
      )
      const onList = Array.isArray(thing.on) ? thing.on : []
      for (let onIdx = 0; onIdx < onList.length; onIdx++) {
        const item = onList[onIdx]
        const [ix, iy, iz, iw, ih, id] = furnBoxGeo(furnBox(thing, item))
        testBoxes(
          [[0, ROOM_FLOOR_H + iy, 0, max(0.06, iw), max(0.04, ih), max(0.06, id)]],
          minX + ix,
          base,
          minZ + iz,
          0,
          ownerCell,
          'furniture',
          '',
          false,
          { bIdx: cluster.bIdx, tIdx, onIdx, thing, on: item },
        )
      }
    }
  }
  roomEachBarrier(plan, x0, z0, x1, z1, open, testBoxes)
  if (doorAir && (owner === null || roomPickedKind === 'floor')) {
    owner = doorAir.cellId
    front = doorAir.top
    roomPickedKind = 'panel'
    roomPickedBarrier = 'door'
    roomPickedDoorAir = true
  }

  if (wallFront > -Infinity) {
    roomPickedWallDepth = roomCamDepth(ox + vx * wallFront, wallFront, oz + vz * wallFront)
  }
  roomPickedHits = furnHits.filter((h) => h.top >= wallFront - 0.01).toSorted((a, b) => b.top - a.top)
  pickedAt = front
  return owner
}

// ---- Eraser diff preview (condition 11: no surprise when removing a cell moves neighboring walls).
function roomClearShift() {
  const node = $('roomShift')
  if (node) node.setAttribute('d', '')
}

function roomProjectBoxCorners(boxes, cx, base, cz, rot, out) {
  const c = cos(rot)
  const s = sin(rot)
  for (const [bx, by, bz, w, h, d] of boxes) {
    for (const a of [bx - w / 2, bx + w / 2]) {
      for (const b of [bz - d / 2, bz + d / 2]) {
        for (const y of [by - h / 2, by + h / 2]) {
          out.push([cx + c * a + s * b, cz + c * b - s * a, base + y])
        }
      }
    }
  }
}

function roomPanelKey(minX, minZ, p) {
  return `${p.axis}:${minX + p.lx}:${minZ + p.ly}:${p.kind}:${p.outSide}`
}

function roomSolidKey(minX, minZ, s) {
  return `${minX + s.lx}:${minZ + s.lz}:${s.pocket ? 1 : 0}:${s.mark}`
}

// Computes which panels/solids disappear and which appear/move when cell i changes to top.value.
// Cached per (plan, i, layer, value) so one look computes the diff once, never twice and never while resting.
function roomEraseDiff(i, top) {
  const plan = roomPlan()
  const cluster = plan.byCell.get(i)
  const act = top?.bErase
  if (!cluster || !act || top.why || act.kind === 'thing') {
    return { gone: [], added: [] }
  }
  const cacheKey = act.kind + ':' + act.cell
  if (roomDiffCache && roomDiffCache.plan === plan && roomDiffCache.key === cacheKey) {
    return roomDiffCache.diff
  }
  const grid = Array.from({ length: cluster.depth }, (_, z) => {
    const chars = [...(cluster.building.storeys[0].rows[z] ?? '')]
    return Array.from({ length: cluster.width }, (_c, x) => chars[x] ?? '_')
  })
  const [ix, iz] = pos(i)
  grid[iz - cluster.minZ][ix - cluster.minX] = act.kind === 'wall' ? '.' : '_'
  const comps = savingFindConnectedComponents(grid, cluster.width, cluster.depth)
  const nextBuildings = comps.map((comp) => {
    const compSet = new Set(comp.cells.map(([cx, cz]) => cz * cluster.width + cx))
    const rows = []
    for (let z = comp.minZ; z <= comp.maxZ; z++) {
      let line = ''
      for (let x = comp.minX; x <= comp.maxX; x++) {
        line += compSet.has(z * cluster.width + x) ? grid[z][x] : '_'
      }
      rows.push(line)
    }
    return { at: [cluster.minX + comp.minX, cluster.minZ + comp.minZ], use: 'house', storeys: [{ rows, things: [] }] }
  })
  const nextPlan = savingBuildPlan(nextBuildings, plan.wallsByKey)

  const beforePanels = new Map()
  for (const p of cluster.panels) beforePanels.set(roomPanelKey(cluster.minX, cluster.minZ, p), { cluster, p })
  const beforeSolids = new Map()
  for (const s of cluster.solids) beforeSolids.set(roomSolidKey(cluster.minX, cluster.minZ, s), { cluster, s })

  const afterPanels = new Map()
  const afterSolids = new Map()
  for (const nc of nextPlan.clusters) {
    for (const p of nc.panels) afterPanels.set(roomPanelKey(nc.minX, nc.minZ, p), { cluster: nc, p })
    for (const s of nc.solids) afterSolids.set(roomSolidKey(nc.minX, nc.minZ, s), { cluster: nc, s })
  }

  const gone = []
  const added = []
  for (const [k, rec] of beforePanels) if (!afterPanels.has(k)) gone.push({ kind: 'panel', ...rec })
  for (const [k, rec] of beforeSolids) if (!afterSolids.has(k)) gone.push({ kind: 'solid', ...rec })
  for (const [k, rec] of afterPanels) if (!beforePanels.has(k)) added.push({ kind: 'panel', ...rec })
  for (const [k, rec] of afterSolids) if (!beforeSolids.has(k)) added.push({ kind: 'solid', ...rec })
  const diff = { gone, added }
  roomDiffCache = { plan, key: cacheKey, diff }
  return diff
}

function roomCornersOfItem(item, open) {
  const out = []
  const { cluster } = item
  if (item.kind === 'panel') {
    const p = item.p
    const ownerCell = cell(cluster.minX + p.ox, cluster.minZ + p.oz)
    const base = centerStep(ownerCell) * zoomY
    const cut = roomPanelCut(p, open)
    const partition = p.outSide < 0
    for (const slab of p.slabs) {
      const boxes = roomSlabBoxes(p.kind, cut, partition, slab.u0, slab.u1)
      roomProjectBoxCorners(boxes, cluster.minX + p.mx, base, cluster.minZ + p.mz, slab.rot, out)
    }
  } else {
    const s = item.s
    const c = cell(cluster.minX + s.lx, cluster.minZ + s.lz)
    const base = centerStep(c) * zoomY
    const boxes = roomSolidBoxes(s, roomSolidCut(s, open))
    roomProjectBoxCorners(boxes, cluster.minX + s.lx + 0.5, base, cluster.minZ + s.lz + 0.5, 0, out)
  }
  return out
}

function roomBodyOf(i) {
  const plan = roomPlan()
  const cluster = plan.byCell.get(i)
  if (!cluster) return null
  const [x, z] = pos(i)
  const base = centerStep(i) * zoomY
  const out = []
  const top = topOf(i)
  if (top?.bErase?.kind === 'thing') {
    const [bx, by, bz, bw, bh, bd] = furnBoxGeo(furnBox(top.bErase.thing, top.bErase.on ?? null))
    const ownerCell = cell(cluster.minX + top.bErase.thing.at[0], cluster.minZ + top.bErase.thing.at[1])
    const tBase = valid(ownerCell) ? centerStep(ownerCell) * zoomY : base
    roomProjectBoxCorners(
      [[0, ROOM_FLOOR_H + by, 0, max(0.08, bw), max(0.04, bh), max(0.08, bd)]],
      cluster.minX + bx,
      tBase,
      cluster.minZ + bz,
      0,
      out,
    )
    return out
  }
  const { gone } = roomEraseDiff(i, top)
  if (top?.bErase?.kind === 'floor') {
    roomProjectBoxCorners(roomFloorBoxes(), x + 0.5, base, z + 0.5, 0, out)
    for (const item of gone) out.push(...roomCornersOfItem(item, true))
    return out
  }
  for (const item of gone) out.push(...roomCornersOfItem(item, true))
  if (!out.length) roomProjectBoxCorners(roomFloorBoxes(), x + 0.5, base, z + 0.5, 0, out)
  return out
}

function roomDrawShiftPreview(i, top) {
  const node = $('roomShift')
  if (!node) return
  if (!top || top.why || !partAt(i)) {
    node.setAttribute('d', '')
    return
  }
  const { added } = roomEraseDiff(i, top)
  if (!added.length) {
    node.setAttribute('d', '')
    return
  }
  let d = ''
  for (const item of added) {
    const { cluster } = item
    if (item.kind === 'panel') {
      const p = item.p
      const ownerCell = cell(cluster.minX + p.ox, cluster.minZ + p.oz)
      const y = centerStep(ownerCell) * zoomY + ROOM_FLOOR_H + 0.04
      const mx = cluster.minX + p.mx
      const mz = cluster.minZ + p.mz
      const a = p.axis ? project(mx, mz - 0.5, y) : project(mx - 0.5, mz, y)
      const b = p.axis ? project(mx, mz + 0.5, y) : project(mx + 0.5, mz, y)
      d += 'M' + a + 'L' + b
    } else {
      const s = item.s
      const wx = cluster.minX + s.lx
      const wz = cluster.minZ + s.lz
      const y = centerStep(cell(wx, wz)) * zoomY + ROOM_FLOOR_H + 0.04
      const r = (s.pocket ? 0.96 : 0.44) / 2
      const ring = [
        project(wx + 0.5 - r, wz + 0.5 - r, y),
        project(wx + 0.5 + r, wz + 0.5 - r, y),
        project(wx + 0.5 + r, wz + 0.5 + r, y),
        project(wx + 0.5 - r, wz + 0.5 + r, y),
      ]
      d += 'M' + ring.join('L') + 'Z'
    }
  }
  node.setAttribute('d', d)
}

// ---- 4-connected nearby building cluster (shared by roomNearbyFootprint, savingBuildingForWork, and furnWorkingBox).
function roomNearbyCluster() {
  const plan = roomPlan()
  if (!plan.clusters.length) return null
  let bestCluster = null
  let bestDist = Infinity
  for (const cluster of plan.clusters) {
    for (const i of cluster.cells) {
      const [x, z] = pos(i)
      const d = Math.hypot(x + 0.5 - camera.x, z + 0.5 - camera.z)
      if (d < bestDist) {
        bestDist = d
        bestCluster = cluster
      }
    }
  }
  return bestCluster
}

function roomNearbyFootprint() {
  const bestCluster = roomNearbyCluster()
  return bestCluster ? new Set(bestCluster.cells) : new Set()
}

// ---- Walking & crossing (conditions 12, 13, 14).
function roomWalkable(i) {
  const v = draft.get(i) ?? baseAt(i)
  const o = floor(v / 8)
  const g = v % 8
  if (locked(i) && fixed.get(i) !== 'Entrance') return false
  if (playing && !onStage(i)) return false
  if (g === 4 || (g === 3 && o !== STONES) || tooSteep(flatness(i, planHeights))) return false
  const cluster = roomPlan().byCell.get(i)
  if (cluster) {
    if (cluster.blockedCells.has(i)) return false
    const [x, z] = pos(i)
    return cluster.walls.standable(x - cluster.minX, z - cluster.minZ)
  }
  return o === 0 || o === STONES
}

function roomCanCross(a, b) {
  const [ax, az] = pos(a)
  const [bx, bz] = pos(b)
  if (abs(ax - bx) + abs(az - bz) !== 1) return false
  const plan = roomPlan()
  const cA = plan.byCell.get(a)
  const cB = plan.byCell.get(b)
  if (cA && !cA.walls.canCross(ax - cA.minX, az - cA.minZ, bx - cA.minX, bz - cA.minZ)) return false
  if (cB && cB !== cA && !cB.walls.canCross(ax - cB.minX, az - cB.minZ, bx - cB.minX, bz - cB.minZ)) return false
  return true
}

// Whether the last tap landed on a blocking wall/window panel or solid post (not on the floor of a wall cell, nor a door).
function roomTapHitsBarrier(i) {
  if (roomPickedKind === 'solid') return true
  if (roomPickedKind === 'panel' && (roomPickedBarrier === 'wall' || roomPickedBarrier === 'window')) return true
  // Fallback for synthetic/non-ray taps when cell itself is solid.
  const cluster = roomPlan().byCell.get(i)
  if (cluster) {
    const [x, z] = pos(i)
    if (cluster.walls.isSolid(x - cluster.minX, z - cluster.minZ)) return true
  }
  return false
}

// ---- Room framing (condition 16: 45 deg yaw, 39 deg pitch, fit room, never less than 40 px/m).
function roomFitBox(x0, z0, x1, z1, tall = ROOM_WALL_H + ROOM_FLOOR_H) {
  measure()
  const [l, t, r, b] = freeScene()
  const edge = 8
  const freeW = max(1, r - l - 2 * edge)
  const freeH = max(1, b - t - 2 * edge)
  const maxSpan = max(5, height / ROOM_MIN_PX_PER_M)
  camera.x = (x0 + x1) / 2
  camera.z = (z0 + z1) / 2
  camera.span = min(maxSpan, max(5, 10))
  bounds()
  for (let pass = 0; pass < 4; pass++) {
    zoomY = verticalScale(camera.span)
    let u0 = Infinity
    let v0 = Infinity
    let u1 = -Infinity
    let v1 = -Infinity
    for (const [x, z] of [
      [x0, z0],
      [x1, z0],
      [x0, z1],
      [x1, z1],
    ]) {
      for (const up of [0, tall]) {
        const [u, v] = project(x, z, elevation(x, z) + up)
        u0 = min(u0, u)
        u1 = max(u1, u)
        v0 = min(v0, v)
        v1 = max(v1, v)
      }
    }
    const grow = max((u1 - u0) / freeW, (v1 - v0) / freeH)
    const targetSpan = clamp(camera.span * grow * 1.04, 5, maxSpan)
    if (abs(targetSpan - camera.span) > 0.05) {
      camera.span = targetSpan
      bounds()
      continue
    }
    const along = (low, high, from, to) =>
      high - low > to - from ? (from + to - low - high) / 2 : low < from ? from - low : high > to ? to - high : 0
    const du = along(u0, u1, l + edge, r - edge)
    const dv = along(v0, v1, t + edge, b - edge)
    if (abs(du) < 0.5 && abs(dv) < 0.5) break
    shift(du, dv)
  }
  request()
}

function roomFocusInn(i) {
  const [left, top, w, h] = stampFrame(i)
  Object.assign(camera, { a: ROOM_YAW, p: ROOM_PITCH })
  roomFitBox(left, top, left + w, top + h)
}

// ---- Auto-floor when a press, line, or nudge newly closes a ring of walls (owner decision, round 2).
// One definition of "closed": ground is floored when ONE cluster's own walls enclose it now, no single
// building's own walls enclosed it before this stroke, and the ground (divided by all walls, whoever
// owns them) touches one of that cluster's own walls. Nothing standing inside is removed; any unfloorable
// cell (water, slope, map house, tree/object, rock, full map) or a building wider than MAX_BUILDING_SIDE (16)
// stays unfloored.
function roomFillEnclosedRings(completed) {
  const beforePlan = completed.buildingsBefore ? roomPlan(completed.buildingsBefore) : null
  const plan = roomPlan()
  const isWallMark = (ch) => ch === '#' || ch === 'w' || ch === 'd'
  const hasWallBefore = (c) => {
    if (!beforePlan) return false
    const cl = beforePlan.byCell.get(c)
    return Boolean(cl && isWallMark(cl.markByCell.get(c)))
  }
  const hasBuildingBefore = (c) => Boolean(beforePlan && beforePlan.byCell.has(c))

  const hitClusters = new Set()
  for (const cluster of plan.clusters) {
    for (const c of cluster.cells) {
      if (isWallMark(cluster.markByCell.get(c)) && !hasWallBefore(c)) {
        hitClusters.add(cluster)
        break
      }
    }
  }
  if (!hitClusters.size) return

  for (const cluster of hitClusters) {
    if (cluster.width > MAX_BUILDING_SIDE || cluster.depth > MAX_BUILDING_SIDE) continue
    const ownCells = new Set(cluster.cells)
    const gw = cluster.width + 2
    const gh = cluster.depth + 2
    const ox = cluster.minX - 1
    const oz = cluster.minZ - 1
    const gridCells = gw * gh
    const queue = new Int32Array(gridCells)
    const worldCell = (k) => {
      const px = k % gw
      const wx = ox + px
      const wz = oz + (k - px) / gw
      return wx >= 0 && wz >= 0 && wx < W && wz < H ? cell(wx, wz) : -1
    }
    const flood = (start, marks, isBlocked) => {
      let head = 0
      let tail = 0
      marks[start] = 1
      queue[tail++] = start
      while (head < tail) {
        const k = queue[head++]
        const px = k % gw
        const pz = (k - px) / gw
        for (const [dx, dz] of ROOM_SIDES) {
          const nx = px + dx
          const nz = pz + dz
          if (nx < 0 || nz < 0 || nx >= gw || nz >= gh) continue
          const nk = nx + nz * gw
          if (marks[nk] || isBlocked(nk)) continue
          marks[nk] = 1
          queue[tail++] = nk
        }
      }
      return queue.subarray(0, tail)
    }

    const ownWallNow = (k) => {
      const c = worldCell(k)
      return c >= 0 && ownCells.has(c) && isWallMark(cluster.markByCell.get(c))
    }
    const anyWallNow = (k) => {
      const c = worldCell(k)
      if (c < 0) return false
      const cl = plan.byCell.get(c)
      return Boolean(cl && isWallMark(cl.markByCell.get(c)))
    }

    const extNow = new Uint8Array(gridCells)
    flood(0, extNow, ownWallNow)

    // Check each pre-stroke building (4-connected component of pre-stroke building cells inside this cluster)
    // separately, so closing a gap that a neighbor's wall stood directly in front of still counts as newly closed
    // while that neighbor's own pre-existing unfloored courtyard stays unfloored — and pre-stroke parts connected
    // only through floor tiles stay one building.
    const enclosedBefore = new Uint8Array(gridCells)
    const preSeen = new Uint8Array(gridCells)
    const compWalls = new Uint16Array(gridCells)
    const extBefore = new Uint8Array(gridCells)
    let compId = 0
    for (let pz = 1; pz <= cluster.depth; pz++) {
      for (let px = 1; px <= cluster.width; px++) {
        const start = px + pz * gw
        if (preSeen[start]) continue
        const sc = worldCell(start)
        if (sc < 0 || !ownCells.has(sc) || !hasBuildingBefore(sc)) continue
        const preComp = flood(start, preSeen, (k) => {
          const c = worldCell(k)
          return c < 0 || !ownCells.has(c) || !hasBuildingBefore(c)
        })
        compId++
        let hasWall = false
        for (let m = 0; m < preComp.length; m++) {
          const k = preComp[m]
          if (hasWallBefore(worldCell(k))) {
            compWalls[k] = compId
            hasWall = true
          }
        }
        if (!hasWall) continue
        extBefore.fill(0)
        flood(0, extBefore, (k) => compWalls[k] === compId)
        for (let k = 0; k < gridCells; k++) if (!extBefore[k]) enclosedBefore[k] = 1
      }
    }

    const allToFloor = new Map()
    let addedInCluster = 0
    const seen = new Uint8Array(extNow)
    for (let pz = 1; pz <= cluster.depth; pz++) {
      for (let px = 1; px <= cluster.width; px++) {
        const start = px + pz * gw
        if (seen[start] || anyWallNow(start)) continue
        const comp = flood(start, seen, anyWallNow)
        const toFloor = []
        let newlyClosed = false
        let touchesOwn = false
        for (let m = 0; m < comp.length; m++) {
          const k = comp[m]
          const cx = k % gw
          const cz = (k - cx) / gw
          if (!touchesOwn) {
            for (const [dx, dz] of ROOM_SIDES) {
              if (ownWallNow(cx + dx + (cz + dz) * gw)) {
                touchesOwn = true
                break
              }
            }
          }
          const c = worldCell(k)
          if (c < 0 || plan.byCell.has(c)) continue
          toFloor.push(c)
          if (!enclosedBefore[k]) newlyClosed = true
        }
        if (!toFloor.length || !newlyClosed || !touchesOwn) continue
        if (toFloor.some((c) => valueNow(c) >= 8 || !suitable(c))) continue
        const added = toFloor.reduce((n, c) => n + Number(!draft.has(c) && !allToFloor.has(c)), 0)
        if (savingChangedCellCount() + addedInCluster + added > MAX_CELLS) continue
        addedInCluster += added
        for (const c of toFloor) allToFloor.set(c, '.')
      }
    }
    if (allToFloor.size > 0) savingApplyRowMarks(allToFloor)
  }
}
