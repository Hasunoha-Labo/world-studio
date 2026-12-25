// Buildings in memory, spatial index, editing, eraser, stamps, drawing, works form, and play
// (issue #19, page unit 2 of 5; loaded only when ROOM_MEASURES is enabled in world/build.py).

const SAVING_USE_WORDS = {
  inn: '宿屋',
  house: '家',
  shop: 'お店',
  tavern: '酒場',
  smithy: 'かじ屋',
  storehouse: 'くら',
  chapel: '礼拝堂',
  guildhall: '役場',
}
const SAVING_USES = ['inn', 'house', 'shop', 'tavern', 'smithy', 'storehouse', 'chapel', 'guildhall']

// Temporary 5-button furniture mapping until unit 3 replaces the palette with the game catalog.
const OLD_PART_TO_PIECE = {
  [BED]: 'bed',
  [COUNTER]: 'reception_desk',
  [TABLE]: 'tavern_table',
  [RUG]: 'round_rug',
}
const PIECE_TO_OLD_PART = {
  bed: BED,
  reception_desk: COUNTER,
  tavern_table: TABLE,
  hearth: FIRE,
  campfire: FIRE,
  round_rug: RUG,
}
const OLD_GOAL_ORDER = ['reception_desk', 'bed', 'tavern_table', 'fire']

const catalogPieces = new Map(BuildingCatalog.furniture.pieces.map((p) => [p.id, p]))
const DEFAULT_STOREY_CLEAR_H = BuildingCatalog.furniture.storey?.clear ?? 1.125

// Single source of truth for buildings in memory (canonical v2 objects, immutable-on-write per step).
let worldBuildings = []
// Last committed/loaded snapshot of `worldBuildings`, used as fallback when commit() omits buildingsBefore.
let savingCommittedBuildings = worldBuildings
function savingSyncCommittedBuildings() {
  savingCommittedBuildings = worldBuildings
}

function savingMarkErrorMsg(error) {
  return error === 'bytes' ? BUILDING_FULL_MSG : error === 'world_bytes' ? WORLD_FULL_MSG : 'ここには置けません'
}

// Sample inn written down as v2 building data (temporary until unit 5 replaces it with game samples).
const SAMPLE_INN_BUILDING = {
  at: [0, 0],
  use: 'inn',
  storeys: [
    {
      rows: ['#w##w##w#', 'w.......w', '#.......#', '#.......#', 'w.......w', '#.......#', '#w##d##w#'],
      things: [
        { piece: 'bed', at: [1, 0], facing: 'south' },
        { piece: 'bed', at: [8, 1], facing: 'south' },
        { piece: 'bed', at: [0, 2], facing: 'south' },
        { piece: 'tavern_table', at: [4, 2], facing: 'south' },
        { piece: 'bed', at: [8, 2], facing: 'south' },
        { piece: 'round_rug', at: [4, 3], facing: 'south' },
        { piece: 'hearth', at: [8, 3], facing: 'west' },
        { piece: 'reception_desk', at: [0, 4], facing: 'south' },
        { piece: 'reception_desk', at: [2, 4], facing: 'south' },
        { piece: 'round_rug', at: [4, 4], facing: 'south' },
        { piece: 'tavern_table', at: [6, 4], facing: 'south' },
        { piece: 'round_rug', at: [4, 5], facing: 'south' },
      ],
    },
  ],
}

// ---- Small helpers ----------------------------------------------------------------------------

function savingUseWord(use) {
  return SAVING_USE_WORDS[use] ?? String(use || '家')
}

function savingWorkUse(work) {
  return work?.building?.use
}

function savingWorkRows(work) {
  return work?.building?.storeys[0].rows
}

function savingBuildingSize(b) {
  let w = 0
  let h = 0
  for (const st of b.storeys) {
    if (st.rows.length > h) h = st.rows.length
    for (const row of st.rows) w = max(w, [...row].length)
  }
  return [w, h]
}

function savingGoalWord(g) {
  if (g === 'fire' || g === 'hearth' || g === 'campfire') return partWord(FIRE)
  if (g in PIECE_TO_OLD_PART) return partWord(PIECE_TO_OLD_PART[g])
  return String(g)
}

function savingGoalIcon(g) {
  if (g === 'fire' || g === 'hearth' || g === 'campfire') return partIconOf(FIRE)
  if (g in PIECE_TO_OLD_PART) return partIconOf(PIECE_TO_OLD_PART[g])
  return partIconOf(TABLE)
}

function savingThingWord(pieceId) {
  if (pieceId in PIECE_TO_OLD_PART) return partWord(PIECE_TO_OLD_PART[pieceId])
  return pieceId
}

function savingPartWordAt(i) {
  const cluster = roomPlan().byCell.get(i)
  if (!cluster) return partWord(part || FLOOR)
  const things = cluster.thingsByCell.get(i)
  if (part >= BED && things?.length) {
    const wanted = part === FIRE ? null : OLD_PART_TO_PIECE[part]
    const hit = things.find((e) =>
      part === FIRE ? catalogPieces.get(e.thing.piece)?.kind === 'fire' : e.thing.piece === wanted,
    )
    if (hit) return savingThingWord(hit.thing.piece)
  }
  const top = savingTopOf(i)
  return top?.word ?? partWord(savingPartAt(i) || FLOOR)
}

function savingDirtyBuildingCells(b) {
  if (!b?.storeys?.[0]?.rows) return
  const [bx, bz] = b.at
  const rows = b.storeys[0].rows
  for (let lz = 0; lz < rows.length; lz++) {
    const chars = [...rows[lz]]
    for (let lx = 0; lx < chars.length; lx++) {
      if (chars[lx] === '_') continue
      const wx = bx + lx
      const wz = bz + lz
      if (wx >= 0 && wz >= 0 && wx < W && wz < H) dirty.add(cell(wx, wz))
    }
  }
}

function savingMarkAllBuildingCellsDirty(list = worldBuildings) {
  for (const b of list) savingDirtyBuildingCells(b)
}

// ---- Derived spatial index from `worldBuildings` (zero second copy) ---------------------------

function savingBuildCluster(b, bIdx, prevWallsByKey) {
  const [minX, minZ] = b.at
  const rows = b.storeys[0].rows
  const depthC = rows.length
  let widthC = 0
  for (const r of rows) widthC = max(widthC, [...r].length)
  const normRows = rows.map((r) => {
    const chars = [...r]
    return chars.length < widthC ? r + '_'.repeat(widthC - chars.length) : r
  })
  const key = normRows.join('\n')
  let compiled = prevWallsByKey?.get(key)
  if (!compiled) {
    const walls = readWalls(normRows, { maxSide: max(16, widthC, depthC) })
    compiled = walls.ok ? roomCompileCluster(normRows, walls) : null
  }
  if (!compiled) return null

  const cells = []
  const markByCell = new Map()
  for (let lz = 0; lz < depthC; lz++) {
    const chars = [...normRows[lz]]
    for (let lx = 0; lx < widthC; lx++) {
      const ch = chars[lx]
      if (ch === '_') continue
      const wx = minX + lx
      const wz = minZ + lz
      if (wx < 0 || wz < 0 || wx >= W || wz >= H) continue
      const i = cell(wx, wz)
      cells.push(i)
      markByCell.set(i, ch)
    }
  }

  const thingsByCell = new Map()
  const blockedCells = new Set()
  const fireCells = new Set()
  const things = Array.isArray(b.storeys[0].things) ? b.storeys[0].things : []
  for (let tIdx = 0; tIdx < things.length; tIdx++) {
    const thing = things[tIdx]
    const pRow = catalogPieces.get(thing.piece)
    const occ = pRow ? pieceCells(pRow, thing.at, thing.facing) : [thing.at]
    const isBlock = Boolean(pRow && pRow.blocks === true)
    const isFire = pRow?.kind === 'fire'
    for (let k = 0; k < occ.length; k++) {
      const wx = minX + occ[k][0]
      const wz = minZ + occ[k][1]
      if (wx < 0 || wz < 0 || wx >= W || wz >= H) continue
      const ci = cell(wx, wz)
      let arr = thingsByCell.get(ci)
      if (!arr) {
        arr = []
        thingsByCell.set(ci, arr)
      }
      arr.push({ thing, tIdx, primary: k === 0 })
      if (isBlock) blockedCells.add(ci)
      if (isFire) fireCells.add(ci)
    }
  }
  for (const stair of Array.isArray(b.stairs) ? b.stairs : []) {
    if (stair.storey !== 0) continue
    const sRow = catalogPieces.get(stair.piece)
    if (!sRow) continue
    for (const [lx, lz] of pieceCells(sRow, stair.at, stair.facing)) {
      const wx = minX + lx
      const wz = minZ + lz
      if (wx >= 0 && wz >= 0 && wx < W && wz < H) blockedCells.add(cell(wx, wz))
    }
  }

  return {
    key,
    compiled,
    cluster: {
      bIdx,
      building: b,
      minX,
      minZ,
      width: widthC,
      depth: depthC,
      rows: normRows,
      cells,
      markByCell,
      thingsByCell,
      blockedCells,
      fireCells,
      walls: compiled.walls,
      panels: compiled.panels,
      solids: compiled.solids,
    },
  }
}

function savingBuildPlan(buildingsList, prevWallsByKey) {
  const clusters = []
  const byCell = new Map()
  const wallsByKey = new Map()
  let cellCount = 0
  for (let bIdx = 0; bIdx < buildingsList.length; bIdx++) {
    const built = savingBuildCluster(buildingsList[bIdx], bIdx, prevWallsByKey)
    if (!built) continue
    wallsByKey.set(built.key, built.compiled)
    const { cluster } = built
    clusters.push(cluster)
    cellCount += cluster.cells.length
    for (const i of cluster.cells) byCell.set(i, cluster)
  }
  return { clusters, byCell, wallsByKey, cellCount }
}

function hasBuildingCell(i) {
  return roomPlan().byCell.has(i)
}

function savingChangedCellCount() {
  const plan = roomPlan()
  let extra = 0
  for (const i of draft.keys()) if (!plan.byCell.has(i)) extra++
  return plan.cellCount + extra
}

function savingPartAt(i) {
  const cluster = roomPlan().byCell.get(i)
  if (!cluster) return 0
  const ch = cluster.markByCell.get(i)
  if (ch === '#') return WALL
  if (ch === 'w') return WINDOW
  if (ch === 'd') return DOOR
  const list = cluster.thingsByCell.get(i)
  if (list && list.length > 0) {
    const solid = list.find((entry) => catalogPieces.get(entry.thing.piece)?.passes !== 'flat')
    const picked = solid ?? list[0]
    return PIECE_TO_OLD_PART[picked.thing.piece] ?? BED
  }
  return FLOOR
}

// ---- Rendering & Picking of game-format `things` (including 2-cell & tabletop pieces) ---------

function savingFacingRot(facing) {
  const idx = BUILDING_FACINGS.indexOf(facing)
  return idx >= 0 ? (idx * PI) / 2 : 0
}

function savingThingVisual(thing, minX, minZ) {
  const pRow = catalogPieces.get(thing.piece)
  const rot = savingFacingRot(thing.facing)
  if (thing.piece in PIECE_TO_OLD_PART) {
    const o = PIECE_TO_OLD_PART[thing.piece]
    if (thing.piece === 'campfire') {
      const key = 'rcampfire'
      if (!roomBoxCache.has(key)) {
        roomBoxCache.set(key, [
          [0, ROOM_FLOOR_H + 0.05, 0, 0.66, 0.1, 0.66, slate],
          [0, ROOM_FLOOR_H + 0.12, 0, 0.52, 0.12, 0.14, oak],
          [0, ROOM_FLOOR_H + 0.12, 0, 0.14, 0.12, 0.52, oak],
          [0, ROOM_FLOOR_H + 0.28, 0, 0.22, 0.34, 0.22, 0xffbb31],
          [0, ROOM_FLOOR_H + 0.21, 0.1, 0.14, 0.2, 0.14, 0xff6525],
        ])
      }
      return {
        key,
        boxes: roomBoxCache.get(key),
        wx: minX + thing.at[0] + 0.5,
        wz: minZ + thing.at[1] + 0.5,
        rot,
        ownerCell: cell(minX + thing.at[0], minZ + thing.at[1]),
      }
    }
    return {
      key: 'rfurn:' + o,
      boxes: roomFurnBoxes(o),
      wx: minX + thing.at[0] + 0.5,
      wz: minZ + thing.at[1] + 0.5,
      rot,
      ownerCell: cell(minX + thing.at[0], minZ + thing.at[1]),
    }
  }
  // Any other catalog piece (including 2-cell pieces like double_bed, long_table):
  // draw its exact catalog bounding box at its saved place and facing.
  const box = thingBox(pRow, thing.at, thing.facing, DEFAULT_STOREY_CLEAR_H)
  const bw = max(0.12, box[3] - box[0])
  const bh = max(0.06, box[4] - box[1])
  const bd = max(0.12, box[5] - box[2])
  const cx = minX + (box[0] + box[3]) / 2
  const cz = minZ + (box[2] + box[5]) / 2
  const cy = ROOM_FLOOR_H + (box[1] + box[4]) / 2
  const tone = pRow.mount === 'wall' ? honey : pRow.passes === 'flat' ? brick : 0xa58462
  const key = `rcat:${thing.piece}:${thing.facing}`
  if (!roomBoxCache.has(key)) {
    roomBoxCache.set(key, [[0, cy, 0, bw, bh, bd, tone]])
  }
  return {
    key,
    boxes: roomBoxCache.get(key),
    wx: cx,
    wz: cz,
    rot: 0,
    ownerCell: cell(minX + thing.at[0], minZ + thing.at[1]),
  }
}

function savingDrawClusterThings(cluster, x0, z0, x1, z1, span) {
  const { minX, minZ, building: b } = cluster
  const things = Array.isArray(b.storeys[0].things) ? b.storeys[0].things : []
  for (const thing of things) {
    const vis = savingThingVisual(thing, minX, minZ)
    if (vis.wx < x0 - 2 || vis.wx > x1 + 2 || vis.wz < z0 - 2 || vis.wz > z1 + 2) continue
    const y = span < 95 && valid(vis.ownerCell) ? centerStep(vis.ownerCell) : -1
    roomPushGroup(vis.key, vis.boxes, vis.wx, y, vis.wz, vis.rot)
  }
}

// ---- Mutation engine on `worldBuildings` (immutable-on-write, single truth) -------------------

function savingPrimaryScore(b) {
  let cells = 0
  for (const r of b.storeys[0].rows) for (const c of r) if (c !== '_') cells++
  return cells * 8 + (b.look ? 4 : 0) + (b.use !== 'house' ? 2 : 0)
}

function savingFindConnectedComponents(grid, width, height) {
  const seen = new Uint8Array(width * height)
  const comps = []
  const q = new Int32Array(width * height)
  for (let z = 0; z < height; z++) {
    for (let x = 0; x < width; x++) {
      const k = z * width + x
      if (seen[k] || grid[z][x] === '_') continue
      let head = 0
      let tail = 0
      seen[k] = 1
      q[tail++] = k
      const cells = []
      let minX = width
      let minZ = height
      let maxX = -1
      let maxZ = -1
      while (head < tail) {
        const cur = q[head++]
        const cx = cur % width
        const cz = (cur - cx) / width
        cells.push([cx, cz])
        if (cx < minX) minX = cx
        if (cz < minZ) minZ = cz
        if (cx > maxX) maxX = cx
        if (cz > maxZ) maxZ = cz
        for (const [dx, dz] of ROOM_SIDES) {
          const nx = cx + dx
          const nz = cz + dz
          if (nx < 0 || nz < 0 || nx >= width || nz >= height) continue
          const nk = nz * width + nx
          if (seen[nk] || grid[nz][nx] === '_') continue
          seen[nk] = 1
          q[tail++] = nk
        }
      }
      comps.push({ minX, minZ, maxX, maxZ, cells })
    }
  }
  comps.sort((a, b) => a.minZ - b.minZ || a.minX - b.minX)
  return comps
}

// Combines `touchedBuildings` (and optional storey-0 `cellMarks`) into one grid, splits by 4-connectivity,
// and runs `afterChange` from building.mjs on every resulting component (condition 15).
function savingRebuildGroup(touchedBuildings, cellMarks = null, { dropFloorThings = false } = {}) {
  let minX = W
  let minZ = H
  let maxX = -1
  let maxZ = -1
  for (const b of touchedBuildings) {
    const [bw, bh] = savingBuildingSize(b)
    minX = min(minX, b.at[0])
    minZ = min(minZ, b.at[1])
    maxX = max(maxX, b.at[0] + bw - 1)
    maxZ = max(maxZ, b.at[1] + bh - 1)
  }
  if (cellMarks) {
    for (const [i, ch] of cellMarks) {
      if (ch === '_') continue
      const [x, z] = pos(i)
      minX = min(minX, x)
      minZ = min(minZ, z)
      maxX = max(maxX, x)
      maxZ = max(maxZ, z)
    }
  }
  if (maxX < minX || maxZ < minZ) return { ok: true, buildings: [], removedCount: 0 }

  const gw = maxX - minX + 1
  const gh = maxZ - minZ + 1

  let primary = null
  let primaryScore = -1
  for (const b of touchedBuildings) {
    const score = savingPrimaryScore(b)
    if (score > primaryScore) {
      primaryScore = score
      primary = b
    }
  }

  let maxStoreys = 1
  for (const b of touchedBuildings) if (b.storeys.length > maxStoreys) maxStoreys = b.storeys.length
  const grids = Array.from({ length: maxStoreys }, () =>
    Array.from({ length: gh }, () => Array.from({ length: gw }, () => '_')),
  )

  const orderedSources = primary ? [...touchedBuildings.filter((b) => b !== primary), primary] : touchedBuildings
  const combinedThings = Array.from({ length: maxStoreys }, () => [])
  const combinedStairs = []
  const combinedOwn = []
  let hadStairsProp = false

  for (const b of orderedSources) {
    const dx = b.at[0] - minX
    const dz = b.at[1] - minZ
    for (let s = 0; s < b.storeys.length; s++) {
      const rows = b.storeys[s].rows
      for (let z = 0; z < rows.length; z++) {
        const chars = [...rows[z]]
        for (let x = 0; x < chars.length; x++) {
          if (chars[x] !== '_') grids[s][z + dz][x + dx] = chars[x]
        }
      }
      if (Array.isArray(b.storeys[s].things)) {
        for (const th of b.storeys[s].things) {
          const moved = structuredClone(th)
          moved.at = [th.at[0] + dx, th.at[1] + dz]
          if (s === 0 && dropFloorThings) {
            const pRow = catalogPieces.get(moved.piece)
            const occ = pRow ? pieceCells(pRow, moved.at, moved.facing) : [moved.at]
            if (occ.some(([ox, oz]) => cellMarks?.get(cell(minX + ox, minZ + oz)) === '.')) continue
          }
          combinedThings[s].push(moved)
        }
      }
    }
    if (Array.isArray(b.stairs)) {
      hadStairsProp = true
      for (const st of b.stairs) {
        const moved = structuredClone(st)
        moved.at = [st.at[0] + dx, st.at[1] + dz]
        combinedStairs.push(moved)
      }
    }
  }
  // Collect `look.own` with `primary` FIRST so when buildings merge and share a place (such as chimney 0),
  // the primary building (which keeps its own `look` and `use`) wins in `afterChange`.
  const lookOwnOrder = primary ? [primary, ...touchedBuildings.filter((b) => b !== primary)] : touchedBuildings
  for (const b of lookOwnOrder) {
    if (!Array.isArray(b.look?.own)) continue
    const dx = b.at[0] - minX
    const dz = b.at[1] - minZ
    for (const entry of b.look.own) {
      if (!entry || typeof entry !== 'object') continue
      const moved = structuredClone(entry)
      if (Array.isArray(moved.at)) moved.at = [moved.at[0] + dx, moved.at[1] + dz]
      combinedOwn.push(moved)
    }
  }

  if (cellMarks) {
    for (const [i, ch] of cellMarks) {
      const [x, z] = pos(i)
      if (x < minX || z < minZ || x > maxX || z > maxZ) continue
      grids[0][z - minZ][x - minX] = ch
    }
  }

  const comps = savingFindConnectedComponents(grids[0], gw, gh)
  const sourceBase = primary
    ? structuredClone(primary)
    : { at: [minX, minZ], use: 'house', storeys: [{ rows: ['.'], things: [] }] }
  sourceBase.at = [minX, minZ]
  sourceBase.storeys = grids.map((_, s) => ({ rows: [], things: combinedThings[s] }))
  if (hadStairsProp) sourceBase.stairs = combinedStairs
  if (sourceBase.look && combinedOwn.length) sourceBase.look = { ...sourceBase.look, own: combinedOwn }
  else if (!sourceBase.look && combinedOwn.length) sourceBase.look = { own: combinedOwn }

  const beforeThingsTotal = combinedThings.reduce((n, list) => n + list.length, 0) + combinedStairs.length
  const nextBuildings = []
  const maxSide = max(MAX_BUILDING_SIDE, gw, gh)

  for (const comp of comps) {
    const compSet = new Set(comp.cells.map(([cx, cz]) => cz * gw + cx))
    const nextStoreyRows = []
    for (let s = 0; s < maxStoreys; s++) {
      let hasAny = false
      const sRows = []
      for (let z = 0; z < gh; z++) {
        let line = ''
        for (let x = 0; x < gw; x++) {
          const ch = compSet.has(z * gw + x) ? grids[s][z][x] : '_'
          if (ch !== '_') hasAny = true
          line += ch
        }
        sRows.push(line)
      }
      if (s === 0 || hasAny) nextStoreyRows.push(sRows)
      else break
    }
    const res = afterChange(sourceBase, { storeys: nextStoreyRows, shift: [0, 0] }, BuildingCatalog, { maxSide })
    if (!res.ok) return { ok: false, buildings: [], removedCount: 0, error: res.refused }
    nextBuildings.push(res.building)
  }

  const afterThingsTotal = nextBuildings.reduce(
    (n, nb) =>
      n +
      nb.storeys.reduce((m, st) => m + (Array.isArray(st.things) ? st.things.length : 0), 0) +
      (Array.isArray(nb.stairs) ? nb.stairs.length : 0),
    0,
  )
  return { ok: true, buildings: nextBuildings, removedCount: max(0, beforeThingsTotal - afterThingsTotal) }
}

// Single gate for EVERY building change (strokes, furniture, inn, stamp, arrows, eraser, auto-floor).
// Establishes the invariant "two buildings that touch by a side are one", guarantees every new or changed
// building passes the reader's own `savingCheckBuilding` (same `checkBuilding` + `maxSide` + world bounds),
// and enforces both per-building (`buildingRequestBytes`) and whole-world (`savingWorldFits`) byte limits.
function savingCommitBuildings(candidateList, { allowShrink = false } = {}) {
  const prevSet = new Set(worldBuildings)
  const n = candidateList.length
  const parent = Array.from({ length: n }, (_, k) => k)
  const find = (k) => {
    while (parent[k] !== k) {
      parent[k] = parent[parent[k]]
      k = parent[k]
    }
    return k
  }
  const unite = (a, b) => {
    const ra = find(a)
    const rb = find(b)
    if (ra === rb) return
    if (ra < rb) parent[rb] = ra
    else parent[ra] = rb
  }

  const ownerByCell = new Map()
  for (let idx = 0; idx < n; idx++) {
    const b = candidateList[idx]
    const [bx, bz] = b.at
    const rows = b.storeys[0].rows
    for (let lz = 0; lz < rows.length; lz++) {
      const chars = [...rows[lz]]
      for (let lx = 0; lx < chars.length; lx++) {
        if (chars[lx] === '_') continue
        const wx = bx + lx
        const wz = bz + lz
        if (wx < 0 || wz < 0 || wx >= W || wz >= H) continue
        const ci = cell(wx, wz)
        const prevOwner = ownerByCell.get(ci)
        if (prevOwner !== undefined) unite(prevOwner, idx)
        else ownerByCell.set(ci, idx)
        for (const [dx, dz] of ROOM_SIDES) {
          const nx = wx + dx
          const nz = wz + dz
          if (nx < 0 || nz < 0 || nx >= W || nz >= H) continue
          const nbOwner = ownerByCell.get(cell(nx, nz))
          if (nbOwner !== undefined) unite(nbOwner, idx)
        }
      }
    }
  }

  const groupsByRoot = new Map()
  for (let idx = 0; idx < n; idx++) {
    const r = find(idx)
    let arr = groupsByRoot.get(r)
    if (!arr) {
      arr = []
      groupsByRoot.set(r, arr)
    }
    arr.push(idx)
  }

  const finalList = []
  let removedCount = 0
  for (let idx = 0; idx < n; idx++) {
    const group = groupsByRoot.get(idx)
    if (!group) continue
    if (group.length === 1) {
      finalList.push(candidateList[idx])
      continue
    }
    const merged = savingRebuildGroup(group.map((gIdx) => candidateList[gIdx]))
    if (!merged.ok) return { ok: false, removedCount: 0, error: merged.error }
    removedCount += merged.removedCount
    for (const mb of merged.buildings) finalList.push(mb)
  }

  const addedOrChanged = []
  for (const b of finalList) {
    if (prevSet.has(b)) continue
    if (!savingCheckBuilding(b, true)) return { ok: false, removedCount: 0, error: 'bad_building' }
    addedOrChanged.push(b)
  }

  const beforeBytes = allowShrink ? worldBuildings.reduce((sum, b) => sum + savingBuildingJsonBytes(b), 0) : Infinity
  const afterBytes = allowShrink ? finalList.reduce((sum, b) => sum + savingBuildingJsonBytes(b), 0) : Infinity
  const shrank = allowShrink && afterBytes < beforeBytes

  if (!shrank) {
    for (const b of addedOrChanged) {
      if (!buildingRequestBytes(b, BuildingCatalog).fits) {
        return { ok: false, removedCount: 0, error: 'bytes' }
      }
    }
    if (!savingWorldFits(finalList)) {
      return { ok: false, removedCount: 0, error: 'world_bytes' }
    }
  }

  const nextSet = new Set(finalList)
  for (const b of worldBuildings) if (!nextSet.has(b)) savingDirtyBuildingCells(b)
  for (const b of addedOrChanged) savingDirtyBuildingCells(b)
  worldBuildings = finalList
  roomMarkDirty()
  return { ok: true, removedCount }
}

// Applies a set of storey-0 cell mark updates `cellMarks` (Map<cellId, '_'|'.'|'#'|'w'|'d'>)
// across `worldBuildings` through `savingRebuildGroup` + `savingCommitBuildings`.
function savingApplyRowMarks(cellMarks, { dropFloorThings = false, allowShrink = false } = {}) {
  const plan = roomPlan()
  const touchedIdxSet = new Set()
  for (const [i, ch] of cellMarks) {
    const c = plan.byCell.get(i)
    if (c) touchedIdxSet.add(c.bIdx)
    if (ch !== '_') {
      const [x, z] = pos(i)
      for (const [dx, dz] of ROOM_SIDES) {
        const nx = x + dx
        const nz = z + dz
        if (nx < 0 || nz < 0 || nx >= W || nz >= H) continue
        const nc = plan.byCell.get(cell(nx, nz))
        if (nc) touchedIdxSet.add(nc.bIdx)
      }
    }
  }

  const touchedIndices = [...touchedIdxSet].toSorted((a, b) => a - b)
  const touchedBuildings = touchedIndices.map((idx) => worldBuildings[idx])
  const rebuilt = savingRebuildGroup(touchedBuildings, cellMarks, { dropFloorThings })
  if (!rebuilt.ok) return { ok: false, removedCount: 0, error: rebuilt.error }

  const insertAt = touchedIndices.length ? touchedIndices[0] : worldBuildings.length
  const removeSet = new Set(touchedIndices)
  const updated = []
  let inserted = false
  for (let idx = 0; idx < worldBuildings.length; idx++) {
    if (idx === insertAt && !inserted) {
      updated.push(...rebuilt.buildings)
      inserted = true
    }
    if (!removeSet.has(idx)) updated.push(worldBuildings[idx])
  }
  if (!inserted) updated.push(...rebuilt.buildings)

  const res = savingCommitBuildings(updated, { allowShrink })
  if (!res.ok) return res
  return { ok: true, removedCount: rebuilt.removedCount + res.removedCount }
}

// Places one of the 5 old furniture tools onto cell `i`.
function savingPlaceOldFurniture(i, partCode) {
  const [x, z] = pos(i)
  const beforeSnap = worldBuildings.slice()
  let plan = roomPlan()
  let cluster = plan.byCell.get(i)

  if (!cluster) {
    const laid = savingApplyRowMarks(new Map([[i, '.']]))
    if (!laid.ok) {
      stroke.message = savingMarkErrorMsg(laid.error)
      return
    }
    plan = roomPlan()
    cluster = plan.byCell.get(i)
    if (!cluster) return
  }

  const bIdx = cluster.bIdx
  const b = worldBuildings[bIdx]
  const lx = x - b.at[0]
  const lz = z - b.at[1]
  const walls = cluster.walls

  let newThing
  if (partCode === FIRE) {
    const wallSide = [2, 3, 1, 0].find((sd) => walls.edge(lx, lz, sd) === 'wall')
    newThing =
      wallSide !== undefined
        ? { piece: 'hearth', at: [lx, lz], facing: BUILDING_FACINGS[(wallSide + 2) % 4] }
        : { piece: 'campfire', at: [lx, lz], facing: 'south' }
  } else {
    newThing = { piece: OLD_PART_TO_PIECE[partCode], at: [lx, lz], facing: 'south' }
  }

  const oldThings = Array.isArray(b.storeys[0].things) ? b.storeys[0].things : []
  if (
    oldThings.some(
      (t) => t.piece === newThing.piece && t.at[0] === lx && t.at[1] === lz && t.facing === newThing.facing,
    )
  ) {
    return
  }

  const newFlat = catalogPieces.get(newThing.piece)?.passes === 'flat'
  const filteredThings = oldThings.filter((t) => {
    const tRow = catalogPieces.get(t.piece)
    const tFlat = tRow?.passes === 'flat'
    if (tFlat !== newFlat) return true
    const occ = tRow ? pieceCells(tRow, t.at, t.facing) : [t.at]
    return !occ.some(([ox, oz]) => ox === lx && oz === lz)
  })

  const candidateStoreys = b.storeys.map((st, s) => (s === 0 ? { ...st, things: filteredThings } : st))
  const refusal = placeRefusal(
    { storeys: candidateStoreys, walls: [walls], stairs: b.stairs ?? [] },
    { ...newThing, storey: 0 },
    BuildingCatalog,
  )
  if (refusal) {
    savingRollbackBuildings(beforeSnap)
    dirty.add(i)
    stroke.message = 'ここには置けません'
    return
  }

  const nextB = structuredClone(b)
  nextB.storeys[0].things = [...filteredThings.map((t) => structuredClone(t)), newThing]
  const nextList = worldBuildings.map((item, idx) => (idx === bIdx ? nextB : item))
  const res = savingCommitBuildings(nextList)
  if (!res.ok) {
    savingRollbackBuildings(beforeSnap)
    dirty.add(i)
    stroke.message = savingMarkErrorMsg(res.error)
    return
  }
  dirty.add(i)
}

function savingPaintPart(i) {
  if (!suitable(i)) {
    stroke.message = '平らな空き地にだけ置けます'
    return
  }
  const plan = roomPlan()
  if (!plan.byCell.has(i) && !draft.has(i) && savingChangedCellCount() >= MAX_CELLS) {
    stroke.message = FULL_MAP
    return
  }
  if (part >= BED) {
    savingPlaceOldFurniture(i, part)
    return
  }
  const ch = partChar[part]
  if (!ch) return
  const cluster = plan.byCell.get(i)
  if (cluster && cluster.markByCell.get(i) === ch && (part !== FLOOR || !cluster.thingsByCell.has(i))) return
  const res = savingApplyRowMarks(new Map([[i, ch]]), { dropFloorThings: part === FLOOR })
  if (!res.ok) {
    stroke.message = savingMarkErrorMsg(res.error)
    return
  }
  if (res.removedCount > 0) stroke.removedThings = (stroke.removedThings ?? 0) + res.removedCount
}

// Compatibility bridge when a test or helper calls `setCell(i, value)` directly with `o >= FLOOR`
// or `setCell(i, undefined)` on a building cell. Never puts `o >= FLOOR` into `draft`.
function savingSetCell(i, value) {
  const o = value === undefined ? 0 : floor(value / 8)
  const g = value === undefined ? baseCells[i] : value % 8
  if (o >= FLOOR) {
    const groundOnly = g === baseAt(i) ? undefined : g
    if (groundOnly === undefined) draft.delete(i)
    else draft.set(i, groundOnly)
    const ch = partChar[o]
    if (o >= BED) {
      const dummyStroke = stroke ?? { message: '' }
      const savedStroke = stroke
      stroke = dummyStroke
      savingPlaceOldFurniture(i, o)
      stroke = savedStroke
    } else if (ch) {
      savingApplyRowMarks(new Map([[i, ch]]), { dropFloorThings: o === FLOOR })
    }
    dirty.add(i)
    return true
  }
  if (value === undefined && hasBuildingCell(i)) {
    savingApplyRowMarks(new Map([[i, '_']]), { allowShrink: true })
  }
  return false
}

// ---- Eraser integration for `worldBuildings` --------------------------------------------------

function savingTopOf(i) {
  const plan = roomPlan()
  const cluster = plan.byCell.get(i)
  if (!cluster) return null
  const ch = cluster.markByCell.get(i)
  const things = cluster.thingsByCell.get(i)

  // If the ray specifically hit a wall/window/door panel (e.g. a wall panel behind a hearth), erase the wall.
  if (roomPickedKind === 'panel' && (ch === '#' || ch === 'w' || ch === 'd')) {
    return {
      layer: 'thing',
      word: partWord(legend[ch]),
      bErase: { kind: 'wall', bIdx: cluster.bIdx, cell: i },
    }
  }
  // Otherwise, furniture on this cell comes before the wall/floor under it (non-flat always before flat rug).
  if (things && things.length > 0) {
    const solid = things.filter((e) => catalogPieces.get(e.thing.piece)?.passes !== 'flat')
    const pool = solid.length ? solid : things
    let entry =
      roomPickedKind === 'furniture' && roomPickedThing && roomPickedThing.bIdx === cluster.bIdx
        ? pool.find((e) => e.tIdx === roomPickedThing.tIdx)
        : null
    if (!entry) entry = pool[0]
    return {
      layer: 'thing',
      word: savingThingWord(entry.thing.piece),
      bErase: { kind: 'thing', bIdx: cluster.bIdx, tIdx: entry.tIdx, thing: entry.thing },
    }
  }
  if (ch === '#' || ch === 'w' || ch === 'd') {
    return {
      layer: 'thing',
      word: partWord(legend[ch]),
      bErase: { kind: 'wall', bIdx: cluster.bIdx, cell: i },
    }
  }
  return {
    layer: 'floor',
    word: partWord(FLOOR),
    bErase: { kind: 'floor', bIdx: cluster.bIdx, cell: i },
  }
}

// Erases the targeted building part and returns the array of affected world cells (or null on failure).
function savingEraseBuilding(top) {
  const act = top.bErase
  if (act.kind === 'thing') {
    const b = worldBuildings[act.bIdx]
    if (!b) return null
    const nextB = structuredClone(b)
    const oldThings = Array.isArray(nextB.storeys[0].things) ? nextB.storeys[0].things : []
    if (act.tIdx < 0 || act.tIdx >= oldThings.length) return null
    const [removed] = oldThings.splice(act.tIdx, 1)
    const nextList = worldBuildings.map((item, idx) => (idx === act.bIdx ? nextB : item))
    const res = savingCommitBuildings(nextList, { allowShrink: true })
    if (!res.ok) {
      stroke.message = savingMarkErrorMsg(res.error)
      return null
    }
    const pRow = catalogPieces.get(removed.piece)
    const occ = pRow ? pieceCells(pRow, removed.at, removed.facing) : [removed.at]
    const cells = []
    for (const [lx, lz] of occ) {
      const wx = b.at[0] + lx
      const wz = b.at[1] + lz
      if (wx >= 0 && wz >= 0 && wx < W && wz < H) cells.push(cell(wx, wz))
    }
    return cells
  }
  const ch = act.kind === 'wall' ? '.' : '_'
  const res = savingApplyRowMarks(new Map([[act.cell, ch]]), { allowShrink: true })
  if (!res.ok) {
    stroke.message = res.error === 'bytes' ? BUILDING_FULL_MSG : res.error === 'world_bytes' ? WORLD_FULL_MSG : ''
    return null
  }
  if (res.removedCount > 0) stroke.removedThings = (stroke.removedThings ?? 0) + res.removedCount
  return [act.cell]
}

// ---- Undo / Redo / History Serialization for `worldBuildings` ---------------------------------

function savingDiffBuildings(beforeList, afterList) {
  const afterSet = new Set(afterList)
  const beforeSet = new Set(beforeList)
  const removed = []
  const added = []
  for (let i = 0; i < beforeList.length; i++) {
    if (!afterSet.has(beforeList[i])) removed.push([i, beforeList[i]])
  }
  for (let i = 0; i < afterList.length; i++) {
    if (!beforeSet.has(afterList[i])) added.push([i, afterList[i]])
  }
  if (!removed.length && !added.length) return null
  return { removed, added }
}

function savingApplyBuildingsStep(patch, undo) {
  if (!patch) return
  const takeOut = undo ? patch.added : patch.removed
  const putIn = undo ? patch.removed : patch.added
  const next = worldBuildings.slice()
  for (let k = takeOut.length - 1; k >= 0; k--) {
    const [idx, b] = takeOut[k]
    savingDirtyBuildingCells(b)
    next.splice(idx, 1)
  }
  for (let k = 0; k < putIn.length; k++) {
    const [idx, b] = putIn[k]
    const copy = structuredClone(b)
    savingDirtyBuildingCells(copy)
    next.splice(idx, 0, copy)
  }
  worldBuildings = next
  savingSyncCommittedBuildings()
  roomMarkDirty()
}

// Compute per-cell building changes between `removedPairs` and `addedPairs` (for `theirs`/`fade` and `trace`).
function savingBuildingCellsDiff(removedPairs, addedPairs) {
  const cellState = (pairs) => {
    const m = new Map()
    const entryOf = (ci) => {
      let rec = m.get(ci)
      if (!rec) {
        rec = { mark: '', things: [] }
        m.set(ci, rec)
      }
      return rec
    }
    for (const [, b] of pairs) {
      const [bx, bz] = b.at
      const rows = b.storeys[0].rows
      for (let z = 0; z < rows.length; z++) {
        const chars = [...rows[z]]
        for (let x = 0; x < chars.length; x++) {
          if (chars[x] !== '_') entryOf(cell(bx + x, bz + z)).mark = chars[x]
        }
      }
      for (const th of Array.isArray(b.storeys[0].things) ? b.storeys[0].things : []) {
        const pRow = catalogPieces.get(th.piece)
        const occ = pRow ? pieceCells(pRow, th.at, th.facing) : [th.at]
        const sig = th.piece + '@' + th.facing
        for (const [lx, lz] of occ) {
          const wx = bx + lx
          const wz = bz + lz
          if (wx >= 0 && wz >= 0 && wx < W && wz < H) entryOf(cell(wx, wz)).things.push(sig)
        }
      }
    }
    for (const rec of m.values()) rec.things.sort()
    return m
  }
  const sameRec = (a, b) =>
    (a?.mark ?? '') === (b?.mark ?? '') &&
    (a?.things.length ?? 0) === (b?.things.length ?? 0) &&
    (a?.things ?? []).every((v, idx) => v === b.things[idx])
  const before = cellState(removedPairs)
  const after = cellState(addedPairs)
  const changed = []
  for (const ci of new Set([...before.keys(), ...after.keys()])) {
    const oldRec = before.get(ci)
    const newRec = after.get(ci)
    if (!sameRec(oldRec, newRec)) changed.push([ci, oldRec ?? null, newRec ?? null])
  }
  return changed
}

function savingStepTrace(action, undo) {
  if (!action.buildings) return null
  const beforePairs = undo ? action.buildings.added : action.buildings.removed
  const afterPairs = undo ? action.buildings.removed : action.buildings.added
  const changes = savingBuildingCellsDiff(beforePairs, afterPairs)
  const came = new Set()
  const went = new Set()
  for (const [, oldRec, newRec] of changes) {
    const oldMark = oldRec?.mark ?? ''
    const newMark = newRec?.mark ?? ''
    if (oldMark !== newMark) {
      if (newMark) came.add(partWord(legend[newMark] ?? FLOOR))
      if (oldMark) went.add(partWord(legend[oldMark] ?? FLOOR))
    }
    const oldThings = [...(oldRec?.things ?? [])]
    const newThings = [...(newRec?.things ?? [])]
    for (const sig of newThings) {
      const match = oldThings.indexOf(sig)
      if (match >= 0) oldThings.splice(match, 1)
      else came.add(savingThingWord(sig.split('@')[0]))
    }
    for (const sig of oldThings) went.add(savingThingWord(sig.split('@')[0]))
  }
  const words = formatChangeWords(came, went, new Set(), false, undo)
  return { words, came: came.size > 0 }
}

// ---- Works form & 2D plan drawing -------------------------------------------------------------

function savingBuildingForWork() {
  const plan = roomPlan()
  if (!plan.clusters.length) return { problem: 'none' }
  let best = null
  let bestDist = Infinity
  for (const cluster of plan.clusters) {
    for (const i of cluster.cells) {
      const [x, z] = pos(i)
      const d = Math.hypot(x + 0.5 - camera.x, z + 0.5 - camera.z)
      if (d < bestDist) {
        bestDist = d
        best = cluster
      }
    }
  }
  if (!best) return { problem: 'none' }
  const left = best.minX
  const top = best.minZ
  const w = best.width
  const h = best.depth
  const far = max(camera.span * max(aspect, 1), 24)
  if (Math.hypot(left + w / 2 - camera.x, top + h / 2 - camera.z) > far) return { problem: 'far' }
  if (w > LIMITS.size || h > LIMITS.size) return { problem: 'large' }
  if (!buildingRequestBytes(best.building, BuildingCatalog).fits) return { problem: 'bytes' }
  return { rows: best.rows, left, top, building: structuredClone(best.building) }
}

function savingPresentGoals(building) {
  const found = new Set()
  const things = Array.isArray(building.storeys[0].things) ? building.storeys[0].things : []
  for (const th of things) {
    const pRow = catalogPieces.get(th.piece)
    if (pRow?.kind === 'fire') found.add('fire')
    else if (pRow?.passes === 'flat' || pRow?.kind === 'stair') continue
    else found.add(th.piece)
  }
  const ordered = OLD_GOAL_ORDER.filter((g) => found.has(g))
  for (const g of found) if (!ordered.includes(g)) ordered.push(g)
  return ordered
}

// 2D plan drawing for v2 buildings (thin walls from readWalls + furniture at saved positions/footprints).
function savingDrawPlan(canvas, work, { unit = 8, edge = 0, plays = [] } = {}) {
  const b = work.building
  const rows = b.storeys[0].rows
  const [w, h] = savingBuildingSize(b)
  const walls = readWalls(rows, { maxSide: max(16, w, h) })
  canvas.width = (w + 2 * edge) * unit
  canvas.height = (h + 2 * edge) * unit
  const c = canvas.getContext('2d')
  c.fillStyle = '#a9cf8c'
  c.fillRect(0, 0, canvas.width, canvas.height)

  const box = (k, r, color, x0 = 0, z0 = 0, x1 = 1, z1 = 1) => {
    c.fillStyle = color
    c.fillRect((k + edge + x0) * unit, (r + edge + z0) * unit, (x1 - x0) * unit, (z1 - z0) * unit)
  }
  for (let r = 0; r < h; r++) {
    const chars = [...(rows[r] ?? '')]
    for (let k = 0; k < chars.length; k++) {
      if (chars[k] !== '_') box(k, r, '#d99a62')
    }
  }
  const things = Array.isArray(b.storeys[0].things) ? b.storeys[0].things : []
  const orderedThings = [
    ...things.filter((t) => catalogPieces.get(t.piece)?.passes === 'flat'),
    ...things.filter((t) => catalogPieces.get(t.piece)?.passes !== 'flat'),
  ]
  for (const th of orderedThings) {
    const pRow = catalogPieces.get(th.piece)
    const occ = pRow ? pieceCells(pRow, th.at, th.facing) : [th.at]
    for (const [k, r] of occ) {
      if (th.piece === 'bed') {
        box(k, r, '#fff5ce', 0.12, 0.06, 0.88, 0.94)
        box(k, r, '#23807b', 0.12, 0.4, 0.88, 0.94)
      } else if (th.piece === 'reception_desk' || th.piece === 'tavern_table') {
        const inset = th.piece === 'reception_desk' ? 0 : 0.14
        box(k, r, '#8b5a35', inset, 0.14, 1 - inset, 0.86)
        box(k, r, '#e9b877', inset + 0.07, 0.21, 0.93 - inset, 0.79)
      } else if (th.piece === 'hearth' || th.piece === 'campfire' || pRow?.kind === 'fire') {
        box(k, r, '#655950', 0.05, 0.05, 0.95, 0.95)
        box(k, r, '#ff6525', 0.28, 0.28, 0.72, 0.72)
        box(k, r, '#ffbb31', 0.4, 0.4, 0.6, 0.6)
      } else if (th.piece === 'round_rug' || pRow?.passes === 'flat') {
        box(k, r, '#ae4730', 0.03, 0, 0.97, 1)
        box(k, r, '#ffc557', 0.12, 0, 0.2, 1)
        box(k, r, '#ffc557', 0.8, 0, 0.88, 1)
      } else {
        box(k, r, '#8b6f4e', 0.12, 0.12, 0.88, 0.88)
      }
    }
  }
  if (walls.ok) {
    const t = max(1.5, unit * 0.16)
    const segColor = (kind) => (kind === 'wall' ? '#65412c' : kind === 'window' ? '#4b7799' : '#f6e3b8')
    for (let ly = 0; ly <= h; ly++) {
      for (let lx = 0; lx < w; lx++) {
        const kind = walls.northEdge(lx, ly)
        if (!kind) continue
        c.fillStyle = segColor(kind)
        c.fillRect((lx + edge) * unit, (ly + edge) * unit - t / 2, unit, t)
      }
    }
    for (let ly = 0; ly < h; ly++) {
      for (let lx = 0; lx <= w; lx++) {
        const kind = walls.westEdge(lx, ly)
        if (!kind) continue
        c.fillStyle = segColor(kind)
        c.fillRect((lx + edge) * unit - t / 2, (ly + edge) * unit, t, unit)
      }
    }
    for (let ly = 0; ly < h; ly++) {
      for (let lx = 0; lx < w; lx++) {
        if (walls.isSolid(lx, ly)) box(lx, ly, '#65412c', 0.25, 0.25, 0.75, 0.75)
      }
    }
  }
  const at = (col, row) => [(col + edge + 0.5) * unit, (row + edge + 0.5) * unit]
  const stroke2 = (lw, color) => {
    c.lineWidth = lw * unit
    c.strokeStyle = color
    c.stroke()
  }
  c.lineJoin = c.lineCap = 'round'
  for (const play of plays) {
    c.beginPath()
    for (const [col, row] of play.path) c.lineTo(...at(col, row))
    stroke2(0.34, '#ffffffaa')
    stroke2(0.16, '#104446cc')
  }
  for (const play of plays) {
    const [x, z] = at(...play.path.at(-1))
    const half = unit * 0.3
    c.beginPath()
    if (play.cleared) c.arc(x, z, half, 0, 2 * PI)
    else c.rect(x - half, z - half, 2 * half, 2 * half)
    c.fillStyle = play.cleared ? '#104446' : '#f08a24'
    c.fill()
    stroke2(0.08, '#fff')
    for (const [col, row] of play.misses) {
      const [u, v] = at(col, row)
      c.beginPath()
      c.moveTo(u - half, v - half)
      c.lineTo(u + half, v + half)
      c.moveTo(u + half, v - half)
      c.lineTo(u - half, v + half)
      stroke2(0.2, '#fff')
      stroke2(0.11, '#d8431c')
    }
  }
}

// ---- Stamping a v2 building (work or sample inn) ----------------------------------------------

function savingStampBuilding() {
  return stamp.building ?? SAMPLE_INN_BUILDING
}

function savingStampSize() {
  const [w, h] = savingBuildingSize(savingStampBuilding())
  return [w, h]
}

function savingInnPlan(i) {
  const b = savingStampBuilding()
  const [left, top, w, h] = stampFrame(i)
  if (left < 0 || top < 0 || left + w > W || top + h > H) return null
  const plan = roomPlan()
  let added = 0
  const cells = []
  const rows = b.storeys[0].rows
  for (let r = 0; r < rows.length; r++) {
    const chars = [...rows[r]]
    for (let c = 0; c < chars.length; c++) {
      if (chars[c] === '_') continue
      const t = cell(left + c, top + r)
      if (plan.byCell.has(t) || !suitable(t)) return null
      if (!draft.has(t)) added++
      cells.push(t)
    }
  }
  if (savingChangedCellCount() + added > MAX_CELLS) return null
  return { left, top, w, h, cells, building: { ...structuredClone(b), at: [left, top] } }
}

function savingPlaceInn(i) {
  const info = savingInnPlan(i)
  if (!info) {
    notifyEdit('ここには置けません（' + stampSize() + ' マスの平らな空き地が必要です）')
    return
  }
  const beforeBuildings = worldBuildings.slice()
  const res = savingCommitBuildings([...worldBuildings, info.building])
  if (!res.ok) {
    notifyEdit(savingMarkErrorMsg(res.error))
    return
  }
  commit(new Map(), new Map(), null, beforeBuildings)
  if (!placing) focusInn(i)
  part = 0
  buildingView('plan')
  stamped(i, info.cells)
  drawEditor()
  roomFitBox(info.left, info.top, info.left + info.w, info.top + info.h)
}

// ---- Thin page-hook helpers (keeps switch-off published script growth minimal) ----------------

function savingSyncDraftColors(left, top, right, bottom, w, colors) {
  for (const i of roomPlan().byCell.keys()) {
    const [x, z] = pos(i)
    if (x < left || x > right || z < top || z > bottom) continue
    colors.set([168, 97, 57], ((z - top) * w + x - left) * 4)
  }
}

function savingRollbackBuildings(beforeList) {
  if (!beforeList) return
  savingMarkAllBuildingCellsDirty(worldBuildings)
  worldBuildings = beforeList.slice()
  savingSyncCommittedBuildings()
  roomMarkDirty()
  savingMarkAllBuildingCellsDirty(worldBuildings)
}

function savingReplaceBuildings(nextBuildings) {
  savingMarkAllBuildingCellsDirty(worldBuildings)
  worldBuildings = (nextBuildings ?? []).map((b) => structuredClone(b))
  savingSyncCommittedBuildings()
  roomMarkDirty()
  savingMarkAllBuildingCellsDirty(worldBuildings)
}

function savingFadeBuildings(buildingsPatch, faded) {
  if (!buildingsPatch) return
  for (const [i] of savingBuildingCellsDiff(buildingsPatch.removed, buildingsPatch.added)) {
    if (!theirs.has(i)) continue
    faded.push([i, theirs.get(i)])
    theirs.delete(i)
  }
}

function savingStageBuilding(b, x, z) {
  const staged = { ...structuredClone(b), at: [x, z] }
  worldBuildings = [staged]
  savingSyncCommittedBuildings()
  roomMarkDirty()
  savingDirtyBuildingCells(staged)
}

function savingArriveGoals(i, leftGoals) {
  const plan = roomPlan()
  const pieceIds = new Set()
  const collect = (c) => {
    const cl = plan.byCell.get(c)
    const list = cl?.thingsByCell.get(c)
    if (list) for (const entry of list) pieceIds.add(entry.thing.piece)
  }
  collect(i)
  for (const n of [i + 1, i - 1, i + W, i - W]) {
    if (valid(n) && abs((n % W) - (i % W)) <= 1 && roomCanCross(i, n)) collect(n)
  }
  return leftGoals.filter((g) => [...pieceIds].some((pid) => goalMatchesPiece(g, pid, BuildingCatalog)))
}

function savingMakeWork() {
  const made = buildingRows()
  const present = made.problem ? [] : savingPresentGoals(made.building)
  const msg =
    BUILDING_WORDS[made.problem]?.() ??
    (present.length
      ? null
      : OLD_GOAL_ORDER.map(goalWord).join('・') + 'のどれかを置くと、作品にできます。あそぶ人がそれをさがします。')
  if (msg) {
    showWorks('list', { message: msg })
    return
  }
  const reached = reachBuilding(made.building, BuildingCatalog)
  const canReach = (g) => reached.ok && reached.goalReached(g)
  showWorks('form', {
    rows: made.rows,
    building: made.building,
    present,
    found: { has: canReach },
    origin: originOf(made),
    title: '',
    author: kept[0]?.work.author ?? '',
    use: SAVING_USES.includes(made.building.use) ? made.building.use : SAVING_USES[0],
    note: '',
    goals: present.filter(canReach).slice(0, LIMITS.goals),
  })
}

function savingSaveForm(v) {
  const fail = (problem) => showWorks('form', { ...v, problem })
  const draw = (parent) =>
    savingReadWork({
      format: 'goccha.building',
      version: 2,
      title: v.title,
      author: v.author,
      note: v.note,
      goals: v.goals,
      parent,
      building: { ...structuredClone(v.building), at: [0, 0], use: v.use },
    })
  let parsed = draw(v.origin?.id ?? null)
  if (parsed.error === 'parent') parsed = draw(null)
  if (parsed.error) return fail(WORK_WORDS[parsed.error] ?? WORK_WORDS.other)
  if (!buildingRequestBytes(parsed.work.building, BuildingCatalog).fits) return fail(BUILDING_FULL_MSG)
  const reached = reachBuilding(parsed.work.building, BuildingCatalog)
  const lost = parsed.work.goals.filter((g) => !reached.ok || !reached.goalReached(g))
  if (lost.length)
    return fail(goalWords(lost) + 'まで歩いて行けないよ。入口を付けるか、通り道を空けてから、もう一度ためしてね。')
  const { item, problem } = keepWork(parsed.work, v.origin?.title ?? null)
  if (problem) return fail(KEEP_WORDS[problem])
  return showWorks('detail', {
    source: keptSource(item),
    message: store
      ? 'この端末に残しました。あそんで、たしかめてみよう。'
      : '作品ができました。このページを閉じると消えるので、「ファイルに保存」もしてね。',
  })
}
