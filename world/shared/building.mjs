// Reading buildings in the game's shape: thin walls on cell sides, furniture and stair placement checks,
// updates after drawing or erasing walls, quarter turns, reachability, and worst-case request byte size.
// Pure JavaScript with no DOM, no I/O and no mutable state, usable inlined in the studio pages and
// imported by the Cloudflare Worker.

import { exteriorRefusals } from './exterior.mjs'

export const MAX_BUILDING_SIDE = 16
export const MAX_BUILDING_STOREYS = 3
export const WORK_BODY_BYTES = 32 * 1024
export const WORK_PASS_CODE_CHARS = 64
export const BUILDING_FACINGS = Object.freeze(['south', 'east', 'north', 'west'])
export const BUILDING_USES = Object.freeze([
  'chapel',
  'guildhall',
  'house',
  'inn',
  'shop',
  'smithy',
  'storehouse',
  'tavern',
])

// Outward step [dx, dz] for south (0), east (1), north (2), west (3).
const FACING_STEPS = [
  [0, 1],
  [1, 0],
  [0, -1],
  [-1, 0],
]
const WALL_NEXT_STEPS = [
  [0, -1],
  [-1, 0],
  [1, 0],
  [0, 1],
]
const WALL_DIAG_STEPS = [
  [-1, -1],
  [1, -1],
  [-1, 1],
  [1, 1],
]

const MARK_OUTSIDE = 0
const MARK_FLOOR = 1
const MARK_DOOR = 2
const MARK_WINDOW = 3
const MARK_WALL = 4

const BARRIER_WORDS = [null, 'door', 'window', 'wall']
const BARRIER_LETTERS = ['.', 'd', 'w', '#']
const STRICT_MARKS = new Set(['_', '.', '#', 'w', 'd'])
const OLD_ROOM_MARKS = new Set(['.', 'b', 'c', 't', 'f', 'r'])

export const WALL_THICKNESS_IN = 0.125
const DEFAULT_STOREY_CLEAR = 1.125
const COLLISION_EPS = 1e-4
const MAX_I32 = 2147483647
const MIN_I32 = -2147483648
const MAX_FOUR_BYTE_CHAR = '\u{1f3e0}'
const WORK_TEXT_LIMITS = { title: 20, author: 12, note: 80, goals: 3 }
const UTF8 = new TextEncoder()

const BUILDING_KEYS = new Set(['at', 'use', 'storeys', 'stairs', 'look'])
const STOREY_KEYS = new Set(['rows', 'things'])
const THING_KEYS = new Set(['piece', 'at', 'facing', 'on'])
const SMALL_KEYS = new Set(['piece', 'top', 'facing'])
const STAIR_KEYS = new Set(['piece', 'storey', 'at', 'facing'])

const isPlainObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v)
const ownsProp = (obj, prop) => Object.prototype.hasOwnProperty.call(obj, prop)
const hasDefinedProp = (obj, prop) => ownsProp(obj, prop) && obj[prop] !== undefined
const isI32 = (n) => typeof n === 'number' && Number.isInteger(n) && n >= MIN_I32 && n <= MAX_I32
const isNonNegInt = (n) => typeof n === 'number' && Number.isInteger(n) && n >= 0
const isCellPairI32 = (at) => Array.isArray(at) && at.length === 2 && isI32(at[0]) && isI32(at[1])
const onlyAllowedKeys = (obj, allowed) => Object.keys(obj).every((k) => allowed.has(k))
const facingIndex = (facing) => (typeof facing === 'string' ? BUILDING_FACINGS.indexOf(facing) : -1)
const turnSideCW = (sideIdx, cwTurns) => (((sideIdx - cwTurns) % 4) + 4) % 4

export function turnVecCCW(vec, facingIdx) {
  const [x, z] = vec
  const k = ((facingIdx % 4) + 4) % 4
  if (k === 0) return [x, z]
  if (k === 1) return [z, -x]
  if (k === 2) return [-x, -z]
  return [-z, x]
}

function turnCellCW([x, z], width, height, cwTurns) {
  const k = ((cwTurns % 4) + 4) % 4
  if (k === 0) return [x, z]
  if (k === 1) return [height - 1 - z, x]
  if (k === 2) return [width - 1 - x, height - 1 - z]
  return [z, width - 1 - x]
}

function envelopeSize(storeys) {
  let width = 0
  let height = 0
  for (const storey of storeys) {
    if (storey.rows.length > height) height = storey.rows.length
    for (const row of storey.rows) width = Math.max(width, [...row].length)
  }
  return [width, height]
}

export function buildingMaxSide(building, limit = Infinity) {
  if (!isPlainObject(building) || !Array.isArray(building.storeys)) return null
  let maxSide = MAX_BUILDING_SIDE
  for (const storey of building.storeys) {
    if (!isPlainObject(storey) || !Array.isArray(storey.rows)) return null
    if (storey.rows.length > maxSide) maxSide = storey.rows.length
    for (const row of storey.rows) {
      if (typeof row !== 'string') return null
      const len = [...row].length
      if (len > maxSide) maxSide = len
    }
  }
  return maxSide <= limit ? maxSide : null
}

// Single catalog shape: { furniture, exterior } where both are the catalog objects from world/kit/.
const catalogCache = new WeakMap()

function requireCatalog(catalog) {
  if (!isPlainObject(catalog) || !isPlainObject(catalog.furniture) || !isPlainObject(catalog.exterior)) {
    throw new TypeError('catalog must be { furniture, exterior }')
  }
  const furn = catalog.furniture
  const ext = catalog.exterior
  if (!Array.isArray(furn.pieces) || furn.pieces.length === 0) {
    throw new TypeError('catalog.furniture.pieces is missing')
  }
  if (!isPlainObject(ext.trades) || !isPlainObject(ext.look)) {
    throw new TypeError('catalog.exterior is missing trades or look')
  }
  let cached = catalogCache.get(furn)
  if (!cached) {
    const pieces = new Map()
    const placeableIds = []
    for (const row of furn.pieces) {
      pieces.set(row.id, row)
      if (row.kind !== 'stair' && ['floor', 'wall', 'ceiling', 'top'].includes(row.mount)) placeableIds.push(row.id)
    }
    placeableIds.sort((a, b) => b.length - a.length || (a < b ? -1 : a > b ? 1 : 0))
    const topCatalogGoals = placeableIds.slice(0, WORK_TEXT_LIMITS.goals)
    const clear = typeof furn.storey?.clear === 'number' ? furn.storey.clear : DEFAULT_STOREY_CLEAR
    cached = { pieces, clear, topCatalogGoals, wrapperCache: new Map() }
    catalogCache.set(furn, cached)
  }
  return {
    pieces: cached.pieces,
    clear: cached.clear,
    topCatalogGoals: cached.topCatalogGoals,
    wrapperCache: cached.wrapperCache,
    furniture: furn,
    exterior: ext,
  }
}

// Row cropper for afterChange (strict v2 marks).
function cropStoreyRows(rawStoreys) {
  let minX = Infinity
  let minZ = Infinity
  let maxX = -1
  let maxZ = -1
  const grids = []
  for (let s = 0; s < rawStoreys.length; s++) {
    const grid = []
    for (let z = 0; z < rawStoreys[s].length; z++) {
      const chars = [...rawStoreys[s][z]]
      for (let x = 0; x < chars.length; x++) {
        const ch = chars[x]
        if (!STRICT_MARKS.has(ch)) return { ok: false, refused: 'plan_mark', at: [x, z], storey: s }
        if (ch !== '_') {
          if (x < minX) minX = x
          if (x > maxX) maxX = x
          if (z < minZ) minZ = z
          if (z > maxZ) maxZ = z
        }
      }
      grid.push(chars)
    }
    grids.push(grid)
  }
  if (maxX < 0) return { ok: true, empty: true, minX: 0, minZ: 0, storeysRows: rawStoreys.map(() => []) }
  const storeysRows = grids.map((grid) => {
    const out = []
    for (let z = minZ; z <= maxZ; z++) {
      let line = ''
      for (let x = minX; x <= maxX; x++) line += grid[z]?.[x] ?? '_'
      out.push(line)
    }
    return out
  })
  return { ok: true, empty: false, minX, minZ, storeysRows }
}

// ---- 1. Walls (crates/map/src/walls.rs) -------------------------------------------------------

function readGridPlan(rows, strictMarks, maxSide) {
  if (!Array.isArray(rows)) return { ok: false, refused: 'unreadable', at: null }
  const grid = new Uint8Array(maxSide * maxSide)
  let wide = 0
  let hasCovered = false
  for (let y = 0; y < rows.length; y++) {
    const row = rows[y]
    if (typeof row !== 'string') return { ok: false, refused: 'unreadable', at: null }
    let x = 0
    for (const ch of row) {
      let mark = -1
      if (ch === '_') mark = MARK_OUTSIDE
      else if (ch === '.' || (!strictMarks && OLD_ROOM_MARKS.has(ch))) mark = MARK_FLOOR
      else if (ch === '#') mark = MARK_WALL
      else if (ch === 'w') mark = MARK_WINDOW
      else if (ch === 'd') mark = MARK_DOOR
      if (mark < 0) return { ok: false, refused: 'plan_mark', at: [x, y] }
      if (x < maxSide && y < maxSide) {
        grid[y * maxSide + x] = mark
        if (mark !== MARK_OUTSIDE) hasCovered = true
      } else if (mark !== MARK_OUTSIDE) {
        return { ok: false, refused: 'building_size', at: [x, y] }
      }
      x++
    }
    if (x > wide) wide = x
  }
  if (!hasCovered) return { ok: false, refused: 'building_empty', at: null }

  const deep = rows.length
  const stride = maxSide + 1
  const linesX = new Uint8Array(stride * stride)
  const linesY = new Uint8Array(stride * stride)
  const northGrid = new Uint8Array(stride * stride)
  const westGrid = new Uint8Array(stride * stride)
  const solidGrid = new Uint8Array(maxSide * maxSide)

  const markAt = (x, y) => (x >= 0 && y >= 0 && x < maxSide && y < maxSide ? grid[y * maxSide + x] : MARK_OUTSIDE)
  const covers = (x, y) => markAt(x, y) !== MARK_OUTSIDE
  const barrierAt = (x, y) => {
    const m = markAt(x, y)
    return m >= MARK_DOOR ? m - 1 : 0
  }

  const drawStraight = (a, b) => {
    const along = a[1] === b[1] ? 0 : 1
    const lo = Math.min(a[along], b[along])
    const hi = Math.max(a[along], b[along])
    const target = along === 0 ? linesX : linesY
    for (let step = lo; step < hi; step++) {
      const px = along === 0 ? step : a[0]
      const py = along === 0 ? a[1] : step
      target[py * stride + px] = 1
    }
  }

  const drawAround = (a, b) => {
    const mid = [b[0], a[1]]
    drawStraight(a, mid)
    drawStraight(mid, b)
  }

  const cornerOf = (x, y) => {
    const isOut = (dx, dy) => !covers(x + dx, y + dy)
    const notch = (dx, dy) => isOut(dx, dy) && !isOut(dx, 0) && !isOut(0, dy)
    const chooseAxis = (low, high, lowNotch, highNotch) => {
      if (low) return [0, true]
      if (high) return [1, true]
      if (highNotch && !lowNotch) return [1, true]
      return [0, lowNotch && !highNotch]
    }
    const [cx, xOuter] = chooseAxis(
      isOut(-1, 0),
      isOut(1, 0),
      notch(-1, -1) || notch(-1, 1),
      notch(1, -1) || notch(1, 1),
    )
    const [cy, yOuter] = chooseAxis(
      isOut(0, -1),
      isOut(0, 1),
      notch(-1, -1) || notch(1, -1),
      notch(-1, 1) || notch(1, 1),
    )
    return { at: [x + cx, y + cy], outer: [xOuter, yOuter] }
  }

  const connect = (x, y, dx, dy) => {
    const nx = x + dx
    const ny = y + dy
    const from = cornerOf(x, y)
    const to = cornerOf(nx, ny)
    if (dx !== 0 && dy !== 0) {
      const shared = [x + 1, y + (dy > 0 ? 1 : 0)]
      drawAround(from.at, shared)
      drawAround(shared, to.at)
      return
    }
    const along = dx === 0 ? 1 : 0
    const across = 1 - along
    let turnCoord = along === 0 ? nx : ny
    if (from.outer[across] && !to.outer[across]) turnCoord = from.at[along]
    else if (!from.outer[across] && to.outer[across]) turnCoord = to.at[along]
    const first = [from.at[0], from.at[1]]
    const second = [to.at[0], to.at[1]]
    first[along] = turnCoord
    second[along] = turnCoord
    drawStraight(from.at, first)
    drawStraight(first, second)
    drawStraight(second, to.at)
  }

  for (let y = 0; y < maxSide; y++) {
    for (let x = 0; x < maxSide; x++) {
      if (!barrierAt(x, y)) continue
      const straight = []
      for (const [dx, dy] of WALL_NEXT_STEPS) {
        if (barrierAt(x + dx, y + dy)) straight.push([dx, dy])
      }
      const slanted = []
      for (const [dx, dy] of WALL_DIAG_STEPS) {
        if (barrierAt(x + dx, y + dy) && !barrierAt(x + dx, y) && !barrierAt(x, y + dy)) {
          slanted.push([dx, dy])
        }
      }
      for (const [dx, dy] of [...straight, ...slanted]) {
        if (dx > 0 || (dx === 0 && dy > 0)) connect(x, y, dx, dy)
      }
      if (slanted.length === 0 && straight.length === 1) {
        const [sx] = straight[0]
        const c = cornerOf(x, y).at
        const along = sx === 0 ? 1 : 0
        const from = [x, y]
        from[1 - along] = c[1 - along]
        const to = [from[0], from[1]]
        to[along] += 1
        drawStraight(from, to)
      }
      if (straight.length === 0 && slanted.length === 0) {
        solidGrid[y * maxSide + x] = 1
      }
    }
  }

  for (let y = 0; y <= maxSide; y++) {
    for (let x = 0; x <= maxSide; x++) {
      const idx = y * stride + x
      if (linesX[idx]) northGrid[idx] = Math.max(barrierAt(x, y), barrierAt(x, y - 1))
      if (linesY[idx]) westGrid[idx] = Math.max(barrierAt(x, y), barrierAt(x - 1, y))
    }
  }

  const northCode = (x, y) => (x >= 0 && y >= 0 && x <= maxSide && y <= maxSide ? northGrid[y * stride + x] : 0)
  const westCode = (x, y) => (x >= 0 && y >= 0 && x <= maxSide && y <= maxSide ? westGrid[y * stride + x] : 0)
  const isSolid = (x, y) => x >= 0 && y >= 0 && x < maxSide && y < maxSide && solidGrid[y * maxSide + x] === 1
  const betweenCode = (x0, y0, x1, y1) => {
    const fx = Math.max(x0, x1)
    const fy = Math.max(y0, y1)
    return x0 === x1 ? northCode(fx, fy) : westCode(fx, fy)
  }

  // Plan::fill_pockets
  const seen = Uint8Array.from(solidGrid)
  const pocketX = new Int32Array(maxSide * maxSide)
  const pocketY = new Int32Array(maxSide * maxSide)
  for (let sy = 0; sy < maxSide; sy++) {
    for (let sx = 0; sx < maxSide; sx++) {
      if (!barrierAt(sx, sy) || seen[sy * maxSide + sx]) continue
      pocketX[0] = sx
      pocketY[0] = sy
      seen[sy * maxSide + sx] = 1
      let done = 0
      let found = 1
      let closed = true
      while (done < found) {
        const cx = pocketX[done]
        const cy = pocketY[done]
        done++
        if (markAt(cx, cy) === MARK_DOOR) closed = false
        for (const [dx, dy] of WALL_NEXT_STEPS) {
          const nx = cx + dx
          const ny = cy + dy
          if (betweenCode(cx, cy, nx, ny) !== 0 || isSolid(nx, ny)) continue
          if (!barrierAt(nx, ny)) {
            closed = false
          } else if (!seen[ny * maxSide + nx]) {
            seen[ny * maxSide + nx] = 1
            pocketX[found] = nx
            pocketY[found] = ny
            found++
          }
        }
      }
      if (closed) {
        for (let i = 0; i < found; i++) {
          solidGrid[pocketY[i] * maxSide + pocketX[i]] = 1
        }
      }
    }
  }

  const north = []
  for (let y = 0; y <= deep; y++) {
    let lineText = ''
    for (let x = 0; x < wide; x++) lineText += BARRIER_LETTERS[northCode(x, y)]
    north.push(lineText)
  }
  const west = []
  for (let y = 0; y < deep; y++) {
    let lineText = ''
    for (let x = 0; x <= wide; x++) lineText += BARRIER_LETTERS[westCode(x, y)]
    west.push(lineText)
  }
  const solid = []
  for (let y = 0; y < deep; y++) {
    let lineText = ''
    for (let x = 0; x < wide; x++) lineText += isSolid(x, y) ? '#' : '.'
    solid.push(lineText)
  }

  const northEdge = (x, z) => BARRIER_WORDS[northCode(x, z)]
  const westEdge = (x, z) => BARRIER_WORDS[westCode(x, z)]
  const standable = (x, z) => covers(x, z) && !isSolid(x, z)
  const edge = (x, z, side) => {
    const idx = typeof side === 'number' ? side : facingIndex(side)
    if (idx === 0) return northEdge(x, z + 1)
    if (idx === 1) return westEdge(x + 1, z)
    if (idx === 2) return northEdge(x, z)
    if (idx === 3) return westEdge(x, z)
    throw new RangeError(`unknown cell side ${JSON.stringify(side)}`)
  }
  const between = (x0, z0, x1, z1) => {
    if (Math.abs(x0 - x1) + Math.abs(z0 - z1) !== 1) {
      throw new RangeError(`cells [${x0},${z0}] and [${x1},${z1}] do not share a side`)
    }
    return BARRIER_WORDS[betweenCode(x0, z0, x1, z1)]
  }
  const canCross = (x0, z0, x1, z1) => {
    if (Math.abs(x0 - x1) + Math.abs(z0 - z1) !== 1) return false
    if (isSolid(x0, z0) || isSolid(x1, z1)) return false
    const code = betweenCode(x0, z0, x1, z1)
    return code === 0 || code === 1
  }

  return {
    ok: true,
    width: wide,
    depth: deep,
    north,
    west,
    solid,
    covers,
    isSolid,
    standable,
    northEdge,
    westEdge,
    edge,
    between,
    canCross,
  }
}

export function readWalls(rows, options = {}) {
  const strictMarks = options?.strictMarks === true
  const maxSide = isNonNegInt(options?.maxSide) && options.maxSide > 0 ? options.maxSide : MAX_BUILDING_SIDE
  return readGridPlan(rows, strictMarks, maxSide)
}

export function readStoreysWalls(storeysRows, options = {}) {
  if (!Array.isArray(storeysRows)) return { ok: false, refused: 'unreadable', at: null }
  if (storeysRows.length === 0) return { ok: false, refused: 'building_empty', at: null }
  if (storeysRows.length > MAX_BUILDING_STOREYS) return { ok: false, refused: 'building_size', at: null }

  const out = []
  for (let i = 0; i < storeysRows.length; i++) {
    const read = readWalls(storeysRows[i], options)
    if (!read.ok) return { ...read, storey: i }
    if (i > 0) {
      const below = out[i - 1]
      for (let y = 0; y < read.depth; y++) {
        for (let x = 0; x < read.width; x++) {
          if (read.covers(x, y) && !below.covers(x, y)) {
            return { ok: false, refused: 'overhang', at: [x, y], storey: i }
          }
        }
      }
    }
    out.push(read)
  }
  return { ok: true, storeys: out }
}

// ---- 2. Places & Building Validation (crates/map/src/building.rs + studio checks) -------------

export function pieceCells(pieceRow, at, facing) {
  const fIdx = typeof facing === 'number' ? facing : facingIndex(facing)
  const cells = Array.isArray(pieceRow?.cells) && pieceRow.cells.length > 0 ? pieceRow.cells : [[0, 0]]
  return cells.map((offset) => {
    const [dx, dz] = turnVecCCW(offset, fIdx)
    return [at[0] + dx, at[1] + dz]
  })
}

export function standOrigin(pieceRow, at, facing, storeyClear = DEFAULT_STOREY_CLEAR) {
  const fIdx = typeof facing === 'number' ? facing : facingIndex(facing)
  const [dx, dz] = FACING_STEPS[fIdx >= 0 ? fIdx : 0]
  const back = pieceRow.mount === 'wall' ? 0.5 - WALL_THICKNESS_IN : 0
  return [at[0] + 0.5 - dx * back, pieceRow.mount === 'ceiling' ? storeyClear : 0, at[1] + 0.5 - dz * back]
}

export function boxAtPoint(pieceRow, origin, facing) {
  const fIdx = typeof facing === 'number' ? facing : facingIndex(facing)
  const low = pieceRow.box.min
  const high = pieceRow.box.max
  const a = turnVecCCW([low[0], low[2]], fIdx >= 0 ? fIdx : 0)
  const b = turnVecCCW([high[0], high[2]], fIdx >= 0 ? fIdx : 0)
  return [
    origin[0] + Math.min(a[0], b[0]),
    origin[1] + low[1],
    origin[2] + Math.min(a[1], b[1]),
    origin[0] + Math.max(a[0], b[0]),
    origin[1] + high[1],
    origin[2] + Math.max(a[1], b[1]),
  ]
}

export function thingBox(pieceRow, at, facing, storeyClear = DEFAULT_STOREY_CLEAR) {
  const fIdx = typeof facing === 'number' ? facing : facingIndex(facing)
  return boxAtPoint(pieceRow, standOrigin(pieceRow, at, fIdx, storeyClear), fIdx)
}

export function smallOrigin(belowRow, belowAt, belowFacing, smallTop, storeyClear = DEFAULT_STOREY_CLEAR) {
  const belowFIdx = typeof belowFacing === 'number' ? belowFacing : facingIndex(belowFacing)
  const topSpec = belowRow.tops[smallTop]
  const base = standOrigin(belowRow, belowAt, belowFIdx, storeyClear)
  const [u, v] = turnVecCCW(
    [(topSpec.rect[0] + topSpec.rect[2]) / 2, (topSpec.rect[1] + topSpec.rect[3]) / 2],
    belowFIdx >= 0 ? belowFIdx : 0,
  )
  return [base[0] + u, base[1] + topSpec.height, base[2] + v]
}

function boxesCollide(boxA, flatA, boxB, flatB) {
  if (flatA !== flatB) return false
  return (
    boxA[0] < boxB[3] - COLLISION_EPS &&
    boxB[0] < boxA[3] - COLLISION_EPS &&
    boxA[1] < boxB[4] - COLLISION_EPS &&
    boxB[1] < boxA[4] - COLLISION_EPS &&
    boxA[2] < boxB[5] - COLLISION_EPS &&
    boxB[2] < boxA[5] - COLLISION_EPS
  )
}

function stairOpeningCells(stairRow, at, fIdx) {
  const offsets = Array.isArray(stairRow?.storey?.opening) ? stairRow.storey.opening : stairRow.cells
  return offsets.map((offset) => {
    const [dx, dz] = turnVecCCW(offset, fIdx)
    return [at[0] + dx, at[1] + dz]
  })
}

function checkFootprintOnWalls(cells, walls) {
  for (const [cx, cz] of cells) {
    if (!walls.covers(cx, cz)) return { refused: 'outside_floor', at: [cx, cz] }
    if (walls.isSolid(cx, cz)) return { refused: 'solid_cell', at: [cx, cz] }
  }
  for (let i = 0; i < cells.length; i++) {
    for (let j = i + 1; j < cells.length; j++) {
      const [x0, z0] = cells[i]
      const [x1, z1] = cells[j]
      if (Math.abs(x0 - x1) + Math.abs(z0 - z1) === 1 && walls.between(x0, z0, x1, z1) !== null) {
        return { refused: 'across_wall', at: [x1, z1] }
      }
    }
  }
  return null
}

function makeEmptyTrackers(countStoreys) {
  return Array.from({ length: countStoreys }, () => ({ boxes: [], openingKeys: new Set() }))
}

function recordStairOnTrackers(trackers, stair, pieces, clear) {
  const sRow = pieces.get(stair.piece)
  const sFIdx = facingIndex(stair.facing)
  if (!sRow || sFIdx < 0 || !isCellPairI32(stair.at)) return
  if (stair.storey >= 0 && stair.storey < trackers.length) {
    trackers[stair.storey].boxes.push({ box: thingBox(sRow, stair.at, sFIdx, clear), flat: false, owner: stair })
  }
  if (stair.storey + 1 < trackers.length) {
    for (const [ox, oz] of stairOpeningCells(sRow, stair.at, sFIdx)) {
      trackers[stair.storey + 1].openingKeys.add(`${ox},${oz}`)
    }
  }
}

function recordThingOnTracker(tracker, thing, pieces, clear) {
  const tRow = pieces.get(thing.piece)
  const tFIdx = facingIndex(thing.facing)
  if (!tRow || tFIdx < 0 || !isCellPairI32(thing.at)) return
  tracker.boxes.push({ box: thingBox(tRow, thing.at, tFIdx, clear), flat: tRow.passes === 'flat', owner: thing })
}

function recordSmallOnTracker(tracker, below, small, pieces, clear) {
  const tRow = pieces.get(below.piece)
  const tFIdx = facingIndex(below.facing)
  const smRow = pieces.get(small.piece)
  const smFIdx = facingIndex(small.facing)
  if (!tRow || tFIdx < 0 || !smRow || smFIdx < 0 || !isNonNegInt(small.top) || small.top >= tRow.tops.length) return
  tracker.boxes.push({
    box: boxAtPoint(smRow, smallOrigin(tRow, below.at, tFIdx, small.top, clear), smFIdx),
    flat: false,
    owner: below,
  })
}

function buildTrackers(storeys, stairs, pieces, clear, ignoreItem) {
  const trackers = makeEmptyTrackers(storeys.length)
  for (const stair of stairs) {
    if (stair && stair !== ignoreItem) recordStairOnTrackers(trackers, stair, pieces, clear)
  }
  for (let s = 0; s < storeys.length; s++) {
    for (const thing of Array.isArray(storeys[s].things) ? storeys[s].things : []) {
      if (!thing || thing === ignoreItem) continue
      recordThingOnTracker(trackers[s], thing, pieces, clear)
      for (const small of Array.isArray(thing.on) ? thing.on : []) {
        if (small && small !== ignoreItem) recordSmallOnTracker(trackers[s], thing, small, pieces, clear)
      }
    }
  }
  return trackers
}

export function placeRefusal(context, candidate, catalog, options = {}) {
  const norm = requireCatalog(catalog)
  if (!isPlainObject(context) || !Array.isArray(context.storeys)) return { refused: 'unreadable', at: null }
  if (!isPlainObject(candidate) || typeof candidate.piece !== 'string') return { refused: 'unreadable', at: null }
  const fIdx = facingIndex(candidate.facing)
  if (fIdx < 0) return { refused: 'unreadable', at: null }

  const { pieces, clear } = norm
  const row = pieces.get(candidate.piece)
  const ignoreItem = options?.ignore ?? null
  const storeyIdx = isNonNegInt(candidate.storey) ? candidate.storey : 0

  const walls = Array.isArray(context.walls)
    ? context.walls
    : (() => {
        const read = readStoreysWalls(
          context.storeys.map((s) => s.rows),
          { strictMarks: true },
        )
        return read.ok ? read.storeys : read
      })()
  if (!Array.isArray(walls)) return { refused: walls.refused, at: walls.at }
  const stairs = Array.isArray(context.stairs) ? context.stairs : []

  if (!row) return { refused: 'unknown_part', at: isCellPairI32(candidate.at) ? candidate.at : null }

  const trackers = Array.isArray(options?.trackers)
    ? options.trackers
    : buildTrackers(context.storeys, stairs, pieces, clear, ignoreItem)

  // Case A: Tabletop small piece on a carrier thing.
  if (hasDefinedProp(candidate, 'onThing')) {
    if (!isNonNegInt(candidate.top) || !context.storeys[storeyIdx]) return { refused: 'unreadable', at: null }
    const below = candidate.onThing
    if (!isPlainObject(below) || !isCellPairI32(below.at)) return { refused: 'unreadable', at: null }
    if (row.mount !== 'top') return { refused: 'wrong_mount', at: below.at }
    const belowRow = pieces.get(below.piece)
    const belowFIdx = facingIndex(below.facing)
    if (!belowRow || belowFIdx < 0) return { refused: 'unknown_part', at: below.at }
    if (candidate.top >= belowRow.tops.length) return { refused: 'no_top', at: below.at }

    for (const other of Array.isArray(below.on) ? below.on : []) {
      if (other !== ignoreItem && isPlainObject(other) && other.top === candidate.top) {
        return { refused: 'top_occupied', at: below.at }
      }
    }

    const topSpec = belowRow.tops[candidate.top]
    const [rx0, rz0, rx1, rz1] = topSpec.rect
    const relTurns = (fIdx - belowFIdx + 4) % 4
    const localBox = boxAtPoint(row, [(rx0 + rx1) / 2, topSpec.height, (rz0 + rz1) / 2], relTurns)
    if (
      localBox[0] < rx0 - COLLISION_EPS ||
      localBox[3] > rx1 + COLLISION_EPS ||
      localBox[2] < rz0 - COLLISION_EPS ||
      localBox[5] > rz1 + COLLISION_EPS ||
      localBox[4] > clear + COLLISION_EPS
    ) {
      return { refused: 'top_overhang', at: below.at }
    }

    const worldBox = boxAtPoint(row, smallOrigin(belowRow, below.at, belowFIdx, candidate.top, clear), fIdx)
    for (const obs of trackers[storeyIdx].boxes) {
      if (obs.owner === below) continue
      if (boxesCollide(worldBox, false, obs.box, obs.flat)) return { refused: 'collision', at: below.at }
    }
    return null
  }

  if (!isCellPairI32(candidate.at)) return { refused: 'unreadable', at: null }

  // Case B: Stair between storeyIdx and storeyIdx + 1.
  if (candidate.slot === 'stair' || row.kind === 'stair') {
    if (row.kind !== 'stair') return { refused: 'wrong_mount', at: candidate.at }
    if (candidate.slot !== 'stair') return { refused: 'wrong_mount', at: candidate.at }
    if (storeyIdx + 1 >= context.storeys.length) {
      return { refused: 'no_upper_storey', at: candidate.at }
    }
    const cells = pieceCells(row, candidate.at, fIdx)
    const lowerCheck = checkFootprintOnWalls(cells, walls[storeyIdx])
    if (lowerCheck) return lowerCheck
    const upperCheck = checkFootprintOnWalls(cells, walls[storeyIdx + 1])
    if (upperCheck) return upperCheck

    const lowerObs = trackers[storeyIdx]
    for (const [cx, cz] of cells) {
      if (lowerObs.openingKeys.has(`${cx},${cz}`)) return { refused: 'stair_opening', at: [cx, cz] }
    }
    const sBox = thingBox(row, candidate.at, fIdx, clear)
    for (const obs of lowerObs.boxes) {
      if (boxesCollide(sBox, false, obs.box, obs.flat)) return { refused: 'collision', at: candidate.at }
    }

    const openingSet = new Set(stairOpeningCells(row, candidate.at, fIdx).map(([ox, oz]) => `${ox},${oz}`))
    for (const ut of Array.isArray(context.storeys[storeyIdx + 1].things)
      ? context.storeys[storeyIdx + 1].things
      : []) {
      const utRow = pieces.get(ut?.piece)
      const utFIdx = facingIndex(ut?.facing)
      if (!utRow || utFIdx < 0 || !isCellPairI32(ut.at) || utRow.mount === 'ceiling') continue
      for (const [ux, uz] of pieceCells(utRow, ut.at, utFIdx)) {
        if (openingSet.has(`${ux},${uz}`)) return { refused: 'stair_opening', at: [ux, uz] }
      }
    }
    for (const otherStair of stairs) {
      if (!otherStair || otherStair === ignoreItem || otherStair.storey !== storeyIdx + 1) continue
      const osRow = pieces.get(otherStair.piece)
      const osFIdx = facingIndex(otherStair.facing)
      if (!osRow || osFIdx < 0 || !isCellPairI32(otherStair.at)) continue
      for (const [ux, uz] of pieceCells(osRow, otherStair.at, osFIdx)) {
        if (openingSet.has(`${ux},${uz}`)) return { refused: 'stair_opening', at: [ux, uz] }
      }
    }
    return null
  }

  // Case C: Regular thing in storey.things (floor, wall, ceiling).
  if (!['floor', 'wall', 'ceiling'].includes(row.mount)) return { refused: 'wrong_mount', at: candidate.at }
  if (storeyIdx >= context.storeys.length) return { refused: 'outside_floor', at: candidate.at }
  const w = walls[storeyIdx]
  const cells = pieceCells(row, candidate.at, fIdx)
  const footprintCheck = checkFootprintOnWalls(cells, w)
  if (footprintCheck) return footprintCheck

  const { boxes, openingKeys } = trackers[storeyIdx]
  if (row.mount !== 'ceiling') {
    for (const [cx, cz] of cells) {
      if (openingKeys.has(`${cx},${cz}`)) return { refused: 'stair_opening', at: [cx, cz] }
    }
  }

  if (row.mount === 'wall') {
    const backEdge = w.edge(candidate.at[0], candidate.at[1], (fIdx + 2) % 4)
    const isCurtain = row.id === 'window_curtains'
    if (isCurtain && backEdge !== 'window') return { refused: 'curtain_needs_window', at: candidate.at }
    if (!backEdge) return { refused: 'needs_wall', at: candidate.at }
    if (backEdge === 'door') return { refused: 'on_door', at: candidate.at }
    if (backEdge === 'window' && !isCurtain) return { refused: 'on_window', at: candidate.at }
  }

  const candidateBox = thingBox(row, candidate.at, fIdx, clear)
  const candidateFlat = row.passes === 'flat'
  for (const obs of boxes) {
    if (boxesCollide(candidateBox, candidateFlat, obs.box, obs.flat)) return { refused: 'collision', at: candidate.at }
  }

  if (Array.isArray(candidate.on) && candidate.on.length > 0) {
    const carrierCopy = { piece: candidate.piece, at: candidate.at, facing: candidate.facing, on: [] }
    for (const small of candidate.on) {
      if (!isPlainObject(small)) return { refused: 'unreadable', at: candidate.at }
      const smallCheck = placeRefusal(
        { storeys: context.storeys, walls, stairs },
        { piece: small.piece, top: small.top, facing: small.facing, onThing: carrierCopy, storey: storeyIdx },
        catalog,
        { ignore: ignoreItem, trackers },
      )
      if (smallCheck) return smallCheck
      carrierCopy.on.push(small)
    }
  }
  return null
}

// Single staged-placement runner shared by checkBuilding (stop on first refusal) and afterChange (drop & record).
function stagePlacements({
  sourceStoreys,
  sourceStairs,
  nextRows,
  walls,
  shiftAt,
  catalog,
  norm,
  onRefuse,
  preserveEmptyThings,
}) {
  const nextStoreys = nextRows.map((rows, i) =>
    preserveEmptyThings && sourceStoreys[i] && hasDefinedProp(sourceStoreys[i], 'things')
      ? { rows, things: [] }
      : { rows },
  )
  const keptStairs = []
  const trackers = makeEmptyTrackers(nextStoreys.length)
  const ctx = { storeys: nextStoreys, walls, stairs: keptStairs }

  for (const stair of sourceStairs) {
    const moved = {
      piece: stair.piece,
      storey: stair.storey,
      at: shiftAt(stair.at),
      facing: stair.facing,
    }
    const why =
      moved.storey >= nextStoreys.length
        ? { refused: 'no_upper_storey', at: moved.at }
        : placeRefusal(ctx, { ...moved, slot: 'stair' }, catalog, { trackers })
    if (why) {
      const stop = onRefuse('stair', moved.storey, moved, why, null)
      if (stop) return stop
    } else {
      keptStairs.push(moved)
      recordStairOnTrackers(trackers, moved, norm.pieces, norm.clear)
    }
  }

  for (let s = 0; s < nextStoreys.length; s++) {
    const list = sourceStoreys[s] && Array.isArray(sourceStoreys[s].things) ? sourceStoreys[s].things : []
    for (const thing of list) {
      const moved = {
        piece: thing.piece,
        at: shiftAt(thing.at),
        facing: thing.facing,
      }
      const why = placeRefusal(ctx, { ...moved, storey: s }, catalog, { trackers })
      if (why) {
        const stop = onRefuse('thing', s, moved, why, thing)
        if (stop) return stop
        continue
      }
      const kept = hasDefinedProp(thing, 'on') ? { ...moved, on: [] } : moved
      nextStoreys[s].things ??= []
      nextStoreys[s].things.push(kept)
      recordThingOnTracker(trackers[s], kept, norm.pieces, norm.clear)
      for (const small of Array.isArray(thing.on) ? thing.on : []) {
        const movedSmall = { piece: small.piece, top: small.top, facing: small.facing }
        const smallWhy = placeRefusal(ctx, { ...movedSmall, onThing: kept, storey: s }, catalog, { trackers })
        if (smallWhy) {
          const stop = onRefuse('top', s, movedSmall, smallWhy, kept)
          if (stop) return stop
        } else {
          kept.on.push(movedSmall)
          recordSmallOnTracker(trackers[s], kept, movedSmall, norm.pieces, norm.clear)
        }
      }
    }
  }

  // Things and tops on storeys removed altogether by a change.
  for (let s = nextStoreys.length; s < sourceStoreys.length; s++) {
    for (const thing of Array.isArray(sourceStoreys[s]?.things) ? sourceStoreys[s].things : []) {
      const moved = { piece: thing.piece, at: shiftAt(thing.at), facing: thing.facing }
      onRefuse('thing', s, moved, { refused: 'storey_removed', at: moved.at }, thing)
    }
  }

  return { ok: true, storeys: nextStoreys, stairs: keptStairs }
}

export function checkBuilding(building, catalog, options = {}) {
  const norm = requireCatalog(catalog)
  const maxSide = isNonNegInt(options?.maxSide) && options.maxSide > 0 ? options.maxSide : MAX_BUILDING_SIDE
  if (!isPlainObject(building) || !onlyAllowedKeys(building, BUILDING_KEYS)) {
    return { ok: false, refused: 'unreadable', at: null }
  }
  if (!isCellPairI32(building.at) || typeof building.use !== 'string' || !Array.isArray(building.storeys)) {
    return { ok: false, refused: 'unreadable', at: null }
  }
  if (hasDefinedProp(building, 'stairs') && !Array.isArray(building.stairs)) {
    return { ok: false, refused: 'unreadable', at: null }
  }
  if (hasDefinedProp(building, 'look') && !isPlainObject(building.look)) {
    return { ok: false, refused: 'unreadable', at: null }
  }

  for (const storey of building.storeys) {
    if (
      !isPlainObject(storey) ||
      !onlyAllowedKeys(storey, STOREY_KEYS) ||
      !Array.isArray(storey.rows) ||
      !storey.rows.every((r) => typeof r === 'string')
    ) {
      return { ok: false, refused: 'unreadable', at: null }
    }
    if (hasDefinedProp(storey, 'things')) {
      if (!Array.isArray(storey.things)) return { ok: false, refused: 'unreadable', at: null }
      for (const thing of storey.things) {
        if (
          !isPlainObject(thing) ||
          !onlyAllowedKeys(thing, THING_KEYS) ||
          typeof thing.piece !== 'string' ||
          !isCellPairI32(thing.at) ||
          facingIndex(thing.facing) < 0
        ) {
          return { ok: false, refused: 'unreadable', at: null }
        }
        if (hasDefinedProp(thing, 'on')) {
          if (!Array.isArray(thing.on)) return { ok: false, refused: 'unreadable', at: null }
          for (const small of thing.on) {
            if (
              !isPlainObject(small) ||
              !onlyAllowedKeys(small, SMALL_KEYS) ||
              typeof small.piece !== 'string' ||
              !isNonNegInt(small.top) ||
              facingIndex(small.facing) < 0
            ) {
              return { ok: false, refused: 'unreadable', at: null }
            }
          }
        }
      }
    }
  }

  const stairs = hasDefinedProp(building, 'stairs') ? building.stairs : []
  for (const stair of stairs) {
    if (
      !isPlainObject(stair) ||
      !onlyAllowedKeys(stair, STAIR_KEYS) ||
      typeof stair.piece !== 'string' ||
      !isNonNegInt(stair.storey) ||
      !isCellPairI32(stair.at) ||
      facingIndex(stair.facing) < 0
    ) {
      return { ok: false, refused: 'unreadable', at: null }
    }
  }

  const [bx, bz] = building.at
  const landAt = (local) => (local ? [bx + local[0], bz + local[1]] : [bx, bz])
  const lookErrors = hasDefinedProp(building, 'look')
    ? exteriorRefusals({ storeys: [{ rows: ['#'] }], look: building.look }, norm.exterior, { maxSide })
    : []
  if (!ownsProp(norm.exterior.trades, building.use) || lookErrors.length > 0) {
    return { ok: false, refused: 'unknown_part', at: landAt(null), localAt: null }
  }
  const wallsRes = readStoreysWalls(
    building.storeys.map((s) => s.rows),
    { strictMarks: true, maxSide },
  )
  if (!wallsRes.ok) {
    return {
      ok: false,
      refused: wallsRes.refused,
      at: landAt(wallsRes.at),
      localAt: wallsRes.at,
      storey: wallsRes.storey,
    }
  }

  // Match building.rs: check unknown piece names before placement details.
  for (let s = 0; s < building.storeys.length; s++) {
    for (const thing of hasDefinedProp(building.storeys[s], 'things') ? building.storeys[s].things : []) {
      if (!norm.pieces.has(thing.piece)) {
        return { ok: false, refused: 'unknown_part', at: landAt(thing.at), localAt: thing.at, storey: s }
      }
      for (const small of Array.isArray(thing.on) ? thing.on : []) {
        if (!norm.pieces.has(small.piece)) {
          return { ok: false, refused: 'unknown_part', at: landAt(thing.at), localAt: thing.at, storey: s }
        }
      }
    }
  }
  for (const stair of stairs) {
    if (!norm.pieces.has(stair.piece)) {
      return { ok: false, refused: 'unknown_part', at: landAt(stair.at), localAt: stair.at, storey: stair.storey }
    }
  }

  const staged = stagePlacements({
    sourceStoreys: building.storeys,
    sourceStairs: stairs,
    nextRows: building.storeys.map((s) => s.rows),
    walls: wallsRes.storeys,
    shiftAt: (at) => at,
    catalog,
    norm,
    preserveEmptyThings: false,
    onRefuse: (kind, storey, item, why, extra) => {
      const origin = kind === 'top' ? extra.at : item.at
      return {
        ok: false,
        refused: 'part_place',
        detail: why.refused,
        at: landAt(origin),
        localAt: kind === 'top' ? origin : (why.at ?? origin),
        storey,
      }
    },
  })
  if (!staged.ok) return staged
  return { ok: true, storeys: wallsRes.storeys }
}

// ---- 3. After a change ------------------------------------------------------------------------

function outerOpeningKind(rows, walls, x, z, sideName) {
  const ch = [...(rows[z] ?? '')][x] ?? '_'
  if (ch !== 'w' && ch !== 'd') return null
  const kind = ch === 'w' ? 'window' : 'door'
  if (sideName !== undefined) {
    const sIdx = facingIndex(sideName)
    if (sIdx < 0) return null
    const [dx, dz] = FACING_STEPS[sIdx]
    return !walls.covers(x + dx, z + dz) ? kind : null
  }
  return FACING_STEPS.some(([dx, dz]) => !walls.covers(x + dx, z + dz)) ? kind : null
}

// One canonical change shape: { storeys: string[][], shift?: [dx, dz] } (all storeys in the new frame).
export function afterChange(building, change, catalog, options = {}) {
  const norm = requireCatalog(catalog)
  if (
    !isPlainObject(building) ||
    !Array.isArray(building.storeys) ||
    !isCellPairI32(building.at) ||
    typeof building.use !== 'string' ||
    !ownsProp(norm.exterior.trades, building.use) ||
    !isPlainObject(change) ||
    !Array.isArray(change.storeys) ||
    !change.storeys.every((rows) => Array.isArray(rows) && rows.every((r) => typeof r === 'string'))
  ) {
    return { ok: false, refused: 'unreadable', at: null }
  }
  const shift = hasDefinedProp(change, 'shift') ? change.shift : [0, 0]
  if (!isCellPairI32(shift)) return { ok: false, refused: 'unreadable', at: null }
  const maxSide = isNonNegInt(options?.maxSide) && options.maxSide > 0 ? options.maxSide : MAX_BUILDING_SIDE

  const cropped = cropStoreyRows(change.storeys)
  if (!cropped.ok) return cropped
  if (cropped.empty) return { ok: false, refused: 'building_empty', at: null }

  const wallsRes = readStoreysWalls(cropped.storeysRows, { strictMarks: true, maxSide })
  if (!wallsRes.ok) return { ok: false, refused: wallsRes.refused, at: wallsRes.at, storey: wallsRes.storey }

  const offsetX = shift[0] - cropped.minX
  const offsetZ = shift[1] - cropped.minZ
  const shiftAt = ([x, z]) => [x + offsetX, z + offsetZ]

  const removed = { things: [], tops: [], wallPieces: [], windowLooks: [], stairs: [], all: [] }
  const drop = (bucket, rec) => {
    removed[bucket].push(rec)
    removed.all.push(rec)
  }

  const staged = stagePlacements({
    sourceStoreys: building.storeys,
    sourceStairs: Array.isArray(building.stairs) ? building.stairs : [],
    nextRows: cropped.storeysRows,
    walls: wallsRes.storeys,
    shiftAt,
    catalog,
    norm,
    preserveEmptyThings: true,
    onRefuse: (kind, storey, item, why, extra) => {
      if (kind === 'stair') {
        drop('stairs', { kind: 'stair', storey, item, refused: why.refused })
      } else if (kind === 'thing') {
        const isWall = norm.pieces.get(item.piece)?.mount === 'wall'
        drop(isWall ? 'wallPieces' : 'things', {
          kind: isWall ? 'wall_piece' : 'thing',
          storey,
          item,
          refused: why.refused,
        })
        const topReason = why.refused === 'storey_removed' ? 'storey_removed' : 'carrier_removed'
        for (const small of Array.isArray(extra?.on) ? extra.on : []) {
          drop('tops', {
            kind: 'top',
            storey,
            carrier: item.piece,
            at: item.at,
            item: { piece: small.piece, top: small.top, facing: small.facing },
            refused: topReason,
          })
        }
      } else {
        drop('tops', { kind: 'top', storey, carrier: extra.piece, at: extra.at, item, refused: why.refused })
      }
      return null
    },
  })

  let nextLook
  if (hasDefinedProp(building, 'look') && isPlainObject(building.look)) {
    nextLook = structuredClone(building.look)
    if (Array.isArray(building.look.own)) {
      const keptOwn = []
      const seenPlaces = new Set()
      for (const entry of building.look.own) {
        if (!isPlainObject(entry)) continue
        if (ownsProp(entry, 'chimney')) {
          const ch = entry.chimney
          if (!isNonNegInt(ch) || ch > 1) {
            drop('windowLooks', { kind: 'window_look', storey: 0, item: structuredClone(entry), refused: 'no_opening' })
            continue
          }
          const placeKey = `c:${ch}`
          if (seenPlaces.has(placeKey)) {
            drop('windowLooks', {
              kind: 'window_look',
              storey: 0,
              item: structuredClone(entry),
              refused: 'duplicate_place',
            })
            continue
          }
          seenPlaces.add(placeKey)
          keptOwn.push(structuredClone(entry))
          continue
        }
        if (!isCellPairI32(entry.at)) {
          drop('windowLooks', { kind: 'window_look', storey: 0, item: structuredClone(entry), refused: 'no_opening' })
          continue
        }
        const moved = { ...structuredClone(entry), at: shiftAt(entry.at) }
        const st = moved.storey
        const [ox, oz] = moved.at
        const side = hasDefinedProp(moved, 'side') ? moved.side : undefined
        const inBounds =
          isNonNegInt(st) && st < staged.storeys.length && ox >= 0 && oz >= 0 && ox < maxSide && oz < maxSide
        const newKind = inBounds ? outerOpeningKind(staged.storeys[st].rows, wallsRes.storeys[st], ox, oz, side) : null
        if (!newKind) {
          drop('windowLooks', { kind: 'window_look', storey: st, item: moved, refused: 'no_opening' })
          continue
        }
        const placeKey = `o:${st}:${ox}:${oz}:${side !== undefined ? side : 'any'}`
        if (seenPlaces.has(placeKey)) {
          drop('windowLooks', { kind: 'window_look', storey: st, item: moved, refused: 'duplicate_place' })
          continue
        }
        seenPlaces.add(placeKey)
        const chosen = Object.keys(moved).filter((f) => f !== 'storey' && f !== 'at' && f !== 'side')
        const matched = chosen.filter((f) => norm.exterior.look[f]?.own === newKind)
        const droppedFields = chosen.filter((f) => norm.exterior.look[f]?.own !== newKind)
        const baseOwn = { storey: st, at: moved.at, ...(side !== undefined ? { side } : {}) }
        if (droppedFields.length > 0) {
          drop('windowLooks', {
            kind: 'window_look',
            storey: st,
            item: { ...baseOwn, ...Object.fromEntries(droppedFields.map((f) => [f, moved[f]])) },
            refused: 'opening_changed',
          })
        }
        if (matched.length > 0 || chosen.length === 0) {
          keptOwn.push({ ...baseOwn, ...Object.fromEntries(matched.map((f) => [f, moved[f]])) })
        }
      }
      if (keptOwn.length > 0 || building.look.own.length === 0) nextLook.own = keptOwn
      else delete nextLook.own
    }
    if (exteriorRefusals({ storeys: [{ rows: ['#'] }], look: nextLook }, norm.exterior, { maxSide }).length > 0) {
      return { ok: false, refused: 'unknown_part', at: null }
    }
  }

  const nextAt = [building.at[0] - offsetX, building.at[1] - offsetZ]
  if (!isCellPairI32(nextAt)) return { ok: false, refused: 'unreadable', at: null }

  return {
    ok: true,
    building: {
      at: nextAt,
      use: building.use,
      storeys: staged.storeys,
      ...(hasDefinedProp(building, 'stairs') ? { stairs: staged.stairs } : {}),
      ...(nextLook !== undefined ? { look: nextLook } : {}),
    },
    shift: [offsetX, offsetZ],
    removed,
  }
}

// ---- 4. Turning -------------------------------------------------------------------------------

function turnFacingNameCW(facing, cwTurns) {
  return BUILDING_FACINGS[turnSideCW(facingIndex(facing), cwTurns)]
}

export function turnBuilding(building, turns = 1) {
  if (!isPlainObject(building) || !Array.isArray(building.storeys) || !isCellPairI32(building.at)) {
    throw new TypeError('building is not readable')
  }
  if (!Number.isInteger(turns)) throw new RangeError('turns must be an integer')
  const k = ((turns % 4) + 4) % 4
  if (k === 0) return structuredClone(building)

  const [width, height] = envelopeSize(building.storeys)
  const newW = k % 2 === 1 ? height : width
  const newH = k % 2 === 1 ? width : height
  const rotAt = (at) => turnCellCW(at, width, height, k)

  const nextStoreys = building.storeys.map((storey) => {
    const src = storey.rows.map((r) => [...r])
    const grid = Array.from({ length: newH }, () => Array.from({ length: newW }, () => '_'))
    for (let z = 0; z < height; z++) {
      for (let x = 0; x < width; x++) {
        const [nx, nz] = rotAt([x, z])
        grid[nz][nx] = src[z]?.[x] ?? '_'
      }
    }
    const out = { rows: grid.map((r) => r.join('')) }
    if (hasDefinedProp(storey, 'things')) {
      out.things = storey.things.map((thing) => ({
        piece: thing.piece,
        at: rotAt(thing.at),
        facing: turnFacingNameCW(thing.facing, k),
        ...(hasDefinedProp(thing, 'on')
          ? {
              on: thing.on.map((small) => ({
                piece: small.piece,
                top: small.top,
                facing: turnFacingNameCW(small.facing, k),
              })),
            }
          : {}),
      }))
    }
    return out
  })

  const out = {
    at: [...building.at],
    use: building.use,
    storeys: nextStoreys,
  }

  if (hasDefinedProp(building, 'stairs')) {
    out.stairs = building.stairs.map((stair) => ({
      piece: stair.piece,
      storey: stair.storey,
      at: rotAt(stair.at),
      facing: turnFacingNameCW(stair.facing, k),
    }))
  }

  if (hasDefinedProp(building, 'look') && isPlainObject(building.look)) {
    const nextLook = structuredClone(building.look)
    if (k % 2 === 1 && (nextLook.ridge_way === 'wide' || nextLook.ridge_way === 'deep')) {
      nextLook.ridge_way = nextLook.ridge_way === 'wide' ? 'deep' : 'wide'
    }
    if (Array.isArray(nextLook.own)) {
      for (const entry of nextLook.own) {
        if (!isPlainObject(entry) || ownsProp(entry, 'chimney')) continue
        entry.at = rotAt(entry.at)
        if (hasDefinedProp(entry, 'side')) entry.side = turnFacingNameCW(entry.side, k)
      }
    }
    out.look = nextLook
  }

  return out
}

export function validTurns(building, catalog) {
  requireCatalog(catalog)
  const maxSide = buildingMaxSide(building)
  if (!maxSide) return []
  const baseWalls = readStoreysWalls(
    building.storeys.map((s) => s.rows),
    { strictMarks: true, maxSide },
  )
  if (!baseWalls.ok || !checkBuilding(building, catalog, { maxSide }).ok) return []

  const [width, height] = envelopeSize(building.storeys)
  const valid = [0]
  for (let k = 1; k < 4; k++) {
    const turned = turnBuilding(building, k)
    const turnedWalls = readStoreysWalls(
      turned.storeys.map((s) => s.rows),
      { strictMarks: true, maxSide },
    )
    if (!turnedWalls.ok) continue

    let sameWalls = true
    for (let s = 0; s < baseWalls.storeys.length && sameWalls; s++) {
      const origW = baseWalls.storeys[s]
      const nextW = turnedWalls.storeys[s]
      for (let z = 0; z < height && sameWalls; z++) {
        for (let x = 0; x < width && sameWalls; x++) {
          const [tx, tz] = turnCellCW([x, z], width, height, k)
          if (origW.covers(x, z) !== nextW.covers(tx, tz) || origW.isSolid(x, z) !== nextW.isSolid(tx, tz)) {
            sameWalls = false
            break
          }
          for (let side = 0; side < 4; side++) {
            if (origW.edge(x, z, side) !== nextW.edge(tx, tz, turnSideCW(side, k))) {
              sameWalls = false
              break
            }
          }
        }
      }
    }
    if (sameWalls && checkBuilding(turned, catalog, { maxSide }).ok) valid.push(k)
  }
  return valid
}

// ---- 5. Reachability --------------------------------------------------------------------------

export function goalMatchesPiece(goal, pieceId) {
  return typeof goal === 'string' && typeof pieceId === 'string' && goal === pieceId
}

export function reachBuilding(building, catalog) {
  const { pieces } = requireCatalog(catalog)
  const wallsRes = readStoreysWalls(
    building.storeys.map((s) => s.rows),
    { maxSide: 64 },
  )
  if (!wallsRes.ok) return { ok: false, refused: wallsRes.refused }
  const walls = wallsRes.storeys[0]
  const rows = building.storeys[0].rows
  const w = walls.width
  const h = walls.depth

  const blockedCells = new Set()
  const things = Array.isArray(building.storeys[0].things) ? building.storeys[0].things : []
  for (const thing of things) {
    const row = pieces.get(thing.piece)
    if (row && row.blocks === true) {
      for (const [cx, cz] of pieceCells(row, thing.at, thing.facing)) blockedCells.add(`${cx},${cz}`)
    }
  }
  for (const stair of Array.isArray(building.stairs) ? building.stairs : []) {
    if (stair.storey !== 0) continue
    const row = pieces.get(stair.piece)
    if (row) {
      for (const [cx, cz] of pieceCells(row, stair.at, stair.facing)) blockedCells.add(`${cx},${cz}`)
    }
  }

  const canStand = (x, z) =>
    x >= -1 &&
    z >= -1 &&
    x <= w &&
    z <= h &&
    !walls.isSolid(x, z) &&
    !(walls.covers(x, z) && blockedCells.has(`${x},${z}`))

  const stride = w + 2
  const visited = new Uint8Array(stride * (h + 2))
  const queue = [0]
  visited[0] = 1
  for (let i = 0; i < queue.length; i++) {
    const idx = queue[i]
    const qx = (idx % stride) - 1
    const qz = ((idx / stride) | 0) - 1
    for (const [dx, dz] of FACING_STEPS) {
      const nx = qx + dx
      const nz = qz + dz
      if (!canStand(nx, nz)) continue
      const nIdx = (nz + 1) * stride + (nx + 1)
      if (visited[nIdx] || !walls.canCross(qx, qz, nx, nz)) continue
      visited[nIdx] = 1
      queue.push(nIdx)
    }
  }

  const open = (x, z) => (x < -1 || z < -1 || x > w || z > h ? true : visited[(z + 1) * stride + (x + 1)] === 1)
  const reachedThings = []
  const reachedPieces = new Set()
  for (let tIdx = 0; tIdx < things.length; tIdx++) {
    const thing = things[tIdx]
    const row = pieces.get(thing.piece)
    const cells = row ? pieceCells(row, thing.at, thing.facing) : [thing.at]
    const reachable = cells.some(
      ([cx, cz]) =>
        open(cx, cz) ||
        FACING_STEPS.some(([dx, dz]) => open(cx + dx, cz + dz) && walls.canCross(cx + dx, cz + dz, cx, cz)),
    )
    if (reachable) {
      reachedThings.push(tIdx)
      reachedPieces.add(thing.piece)
      for (const sm of Array.isArray(thing.on) ? thing.on : []) reachedPieces.add(sm.piece)
    }
  }

  const goalReached = (goal) => {
    for (const pid of reachedPieces) {
      if (goalMatchesPiece(goal, pid)) return true
    }
    return false
  }
  return { ok: true, rows, open, reachedThings, reachedPieces, goalReached }
}

// ---- 6. Size (worst-case POST /api/works request bytes against site/limits.mjs) ---------------

function longestGoalNames(building, topCatalogGoals) {
  const minLen =
    topCatalogGoals.length >= WORK_TEXT_LIMITS.goals ? topCatalogGoals[WORK_TEXT_LIMITS.goals - 1].length : 0
  let extras = null
  for (const st of building.storeys) {
    for (const th of Array.isArray(st.things) ? st.things : []) {
      if (typeof th.piece === 'string' && th.piece.length >= minLen && !topCatalogGoals.includes(th.piece)) {
        extras ??= new Set(topCatalogGoals)
        extras.add(th.piece)
      }
      for (const sm of Array.isArray(th.on) ? th.on : []) {
        if (typeof sm.piece === 'string' && sm.piece.length >= minLen && !topCatalogGoals.includes(sm.piece)) {
          extras ??= new Set(topCatalogGoals)
          extras.add(sm.piece)
        }
      }
    }
  }
  if (!extras) return topCatalogGoals
  return [...extras]
    .toSorted((a, b) => b.length - a.length || (a < b ? -1 : a > b ? 1 : 0))
    .slice(0, WORK_TEXT_LIMITS.goals)
}

function wrapperByteLength(goals, maxCodeChars, wrapperCache) {
  const key = `${maxCodeChars}:${goals.join('\0')}`
  const cached = wrapperCache.get(key)
  if (cached !== undefined) return cached
  const emptyPayload = {
    work: {
      format: 'goccha.building',
      version: 2,
      title: MAX_FOUR_BYTE_CHAR.repeat(WORK_TEXT_LIMITS.title),
      author: MAX_FOUR_BYTE_CHAR.repeat(WORK_TEXT_LIMITS.author),
      note: MAX_FOUR_BYTE_CHAR.repeat(WORK_TEXT_LIMITS.note),
      goals,
      parent: '00000000',
      building: null,
    },
    code: MAX_FOUR_BYTE_CHAR.repeat(maxCodeChars),
  }
  // Subtract the 4 bytes of `null` so adding `buildingBytes` gives the exact full JSON byte length.
  const len = UTF8.encode(JSON.stringify(emptyPayload)).length - 4
  if (wrapperCache.size < 32) wrapperCache.set(key, len)
  return len
}

export function buildingRequestBytes(building, catalog, options = {}) {
  const { topCatalogGoals, wrapperCache } = requireCatalog(catalog)
  const limit = isNonNegInt(options?.limit) && options.limit > 0 ? options.limit : WORK_BODY_BYTES
  const maxCodeChars = isNonNegInt(options?.maxCodeChars) ? options.maxCodeChars : WORK_PASS_CODE_CHARS
  const buildingBytes = UTF8.encode(JSON.stringify(building)).length
  const goals = longestGoalNames(building, topCatalogGoals)
  const wrapperBytes = wrapperByteLength(goals, maxCodeChars, wrapperCache)
  const bytes = buildingBytes + wrapperBytes
  return {
    bytes,
    buildingBytes,
    wrapperBytes,
    limit,
    remaining: limit - bytes,
    fits: bytes <= limit,
  }
}
