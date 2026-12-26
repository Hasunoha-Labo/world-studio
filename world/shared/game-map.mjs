// Convert between a World Studio world and goccha.map v1.
// Pure JavaScript, no DOM, no I/O, no input mutation. Every refusal is found before writing text.

import { checkBuilding, readStoreysWalls } from './building.mjs'

// Single place tracking what goccha-v2 (main 29e1dbf4) does not accept or render yet.
// When goccha-v2#235 Unit 3 (first floor) lands: set `buildings: true`, flip newly enforced
// building-on-land/touch/footprint/mark rules from `notInGameYet: true` to `false`, and refresh
// `site/test/game-map-answers.json` via `world/game-map-answers.py`.
export const GAME_SUPPORT = Object.freeze({ buildings: false })

export const MAX_MAP_BYTES = 500_000
export const MAX_MAP_CELLS = 4_096
export const MAX_MAP_CORNERS = 16_384
export const MAX_MAP_NAME = 60
const MAX_BYTES = MAX_MAP_BYTES
const MAX_CELLS = MAX_MAP_CELLS
const MAX_CORNERS = MAX_MAP_CORNERS
const MAX_NAME = MAX_MAP_NAME
const MAX_HEIGHT = 20
export const ALL_GROUNDS = ['grass', 'road', 'dirt', 'water', 'rock', 'stone', 'cartway', 'footway']
export const ALL_STANDING = ['none', 'tree', 'house', 'fence', 'stones', 'tower', 'entrance']
// The studio's numbers for the grounds are the game's. A map may paint these (`PAINTED` in crates/map/src/tile.rs);
// rock, cartway and footway stay where the land has them.
const PAINTED = new Set([0, 1, 2, 3, 5])
// What the studio's things are among ALL_STANDING: nothing, tree, house, tower, fence, stones.
export const THING_STANDING = [0, 1, 2, 5, 3, 4]
const GAME_MAP_KEYS = new Set([
  'format',
  'version',
  'title',
  'author',
  'land',
  'heights',
  'ground',
  'standing',
  'buildings',
])
const GAME_MAP_LAND_KEYS = new Set(['seed', 'fingerprint'])
const KNOWN_WORLD_KEYS = new Set(['version', 'seed', 'revision', 'fingerprint', 'heights', 'cells', 'buildings'])
// Matches crates/map/src/file.rs `name` (Cc + Bidi_Control + Zl/Zp) plus lone surrogates (Cs).
const BAD_NAME_RE = /[\p{Cc}\p{Cs}\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]/u
const BAD_NAME_GLOBAL_RE = /[\p{Cc}\p{Cs}\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]/gu
const MAP_UTF8 = new TextEncoder()
const STEP4 = [
  [0, -1],
  [1, 0],
  [0, 1],
  [-1, 0],
]
const CORNER4 = [
  [-1, -1],
  [0, -1],
  [-1, 0],
  [0, 0],
]

const isMapObj = (v) => typeof v === 'object' && v !== null && !Array.isArray(v)
const ownsKey = (o, k) => Object.prototype.hasOwnProperty.call(o, k)
const cmpXY = (a, b) => a[0] - b[0] || a[1] - b[1]
const isRows = (list, long) =>
  Array.isArray(list) && list.every((row) => Array.isArray(row) && row.length === long && row.every(Number.isInteger))

export function isValidMapName(text) {
  return typeof text === 'string' && [...text].length <= MAX_NAME && !BAD_NAME_RE.test(text)
}

export function checkMapName(text) {
  if (typeof text !== 'string') return { ok: false, length: 0, tooLong: false, badChars: true }
  const length = [...text].length
  const tooLong = length > MAX_NAME
  const badChars = BAD_NAME_RE.test(text)
  return { ok: !tooLong && !badChars, length, tooLong, badChars }
}

export function cleanMapName(text) {
  if (typeof text !== 'string') return { text: '', removed: true }
  const cleaned = text.replace(BAD_NAME_GLOBAL_RE, '')
  return { text: cleaned, removed: cleaned !== text }
}

function sortJsonKeys(v) {
  if (Array.isArray(v)) return v.map(sortJsonKeys)
  if (!isMapObj(v)) return v
  const out = {}
  for (const k of Object.keys(v).toSorted()) if (v[k] !== undefined) out[k] = sortJsonKeys(v[k])
  return out
}

export const nameRefusals = (names) =>
  ['title', 'author']
    .filter((field) => !isValidMapName(names[field]))
    .map((field) => ({ reason: 'name', field, cells: [], notInGameYet: false }))

export function wrapLand(land) {
  if (typeof land.own === 'function') return land
  const { width, height, seed, fingerprint } = land
  const stride = width + 1
  const inCells = (x, z) => x >= 0 && x < width && z >= 0 && z < height
  const inCorners = (x, z) => x >= 0 && x <= width && z >= 0 && z <= height
  const code = (v, list) => (typeof v === 'number' ? v : list.indexOf(v))
  const readGrid = (fn, arr, list) =>
    typeof fn === 'function'
      ? (x, z) => code(fn(x, z), list)
      : ArrayBuffer.isView(arr)
        ? (x, z) => arr[z * width + x]
        : (x, z) => code(arr[z * width + x], list)
  const hRaw = typeof land.heightAt === 'function' ? land.heightAt : (x, z) => land.heights[z * stride + x]
  const gRaw = readGrid(land.groundAt, land.ground, ALL_GROUNDS)
  const sRaw = readGrid(land.standingAt, land.standing, ALL_STANDING)
  const sCodeAt = (x, z) => (inCells(x, z) ? sRaw(x, z) : 0)
  // Where somebody has to be able to stand: { why, door, at }. Before any other door the game allows all.
  const kept = [
    ...(land.start ? [land.start] : []).map((at) => ({ why: 'start_blocked', door: at, at })),
    ...(land.goods ?? []).map((at) => ({ why: 'goods_buried', door: at, at })),
    ...(land.sites ?? []).flatMap(({ duty, door, at }) =>
      duty === 'stand' ? [{ why: 'place_blocked', door, at }] : [],
    ),
  ]
  return {
    seed,
    fingerprint,
    revision: typeof land.revision === 'string' ? land.revision : null,
    width,
    height,
    stride,
    inCells,
    inCorners,
    heightAt: (x, z) => (inCorners(x, z) ? hRaw(x, z) : 0),
    gCodeAt: (x, z) => (inCells(x, z) ? gRaw(x, z) : 0),
    sCodeAt,
    kept,
    own: (x, z) => inCells(x, z) && ![0, 1, 4].includes(sCodeAt(x, z)),
    start: Array.isArray(land.start) && land.start.length === 2 ? land.start : null,
    goods: Array.isArray(land.goods) ? land.goods : null,
    sites: Array.isArray(land.sites) ? land.sites : null,
  }
}

// ---- What a world may hold on a land. This is the one description of it: for the tools of the page, for a file that
// is read, for what the device kept, and for the file for the game.

const slopeOf = (at, x, z) => {
  const [nw, ne, sw, se] = [at(x, z), at(x + 1, z), at(x, z + 1), at(x + 1, z + 1)]
  return Math.max(Math.abs(nw - ne), Math.abs(sw - se), Math.abs(nw - sw), Math.abs(ne - se))
}

// Whether a cell whose corners differ by `slope` is too steep to be walked.
export const tooSteep = (slope) => slope > 1

// Whether somebody can stand on ground `g` with standing `s`.
export const stands = (g, s, slope) =>
  ((g !== 3 && g !== 4) || (g === 3 && s === 4)) && ![1, 2, 3, 5].includes(s) && !tooSteep(slope)

// Why ground `g` with standing `s` may not be on a cell whose corners differ by `slope`, or null.
export function cellRefusal(land, x, z, g, s, slope) {
  if (land.own(x, z)) return 'protected'
  if (!PAINTED.has(g) && g !== land.gCodeAt(x, z)) return 'ground'
  if (s === 0) return null
  if (s === 4) return g === 3 ? null : 'unsupported'
  const newHere = land.sCodeAt(x, z) !== s
  return g === 3 || g === 4 || (newHere && slope > (s === 1 ? 1 : 0)) ? 'unsupported' : null
}

// The land with rows laid over it: [x, z, step], [x, z, ground] and [x, z, standing]. A row outside the land, a second
// one for the same place and one of no kind there is are only told of.
function layOver(land, heights, ground, standing) {
  const bad = { height: [], invalid: [] }
  const lay = (rows, per, inside, most, wrong) => {
    const over = new Map()
    for (const [x, z, v] of rows) {
      if (!inside(x, z) || v < 0 || v > most || over.has(z * per + x)) wrong.push([x, z])
      else over.set(z * per + x, v)
    }
    return over
  }
  const h = lay(heights, land.stride, land.inCorners, MAX_HEIGHT, bad.height)
  const g = lay(ground, land.width, land.inCells, ALL_GROUNDS.length - 1, bad.invalid)
  const s = lay(standing, land.width, land.inCells, 5, bad.invalid)
  const after = (over, per, was) => (x, z) => (over.size ? over.get(z * per + x) : undefined) ?? was(x, z)
  const afterH = after(h, land.stride, land.heightAt)
  return {
    h,
    g,
    s,
    bad,
    afterH,
    afterG: after(g, land.width, land.gCodeAt),
    afterS: after(s, land.width, land.sCodeAt),
    slope: (x, z) => slopeOf(afterH, x, z),
  }
}

// What the rows change, and every rule that breaks, in the order the game asks: { corners, cells, broken }.
function judge(land, { h, g, s, bad, afterH, afterG, afterS, slope }) {
  const places = (keys, per, changed) =>
    [...new Set(keys)]
      .map((k) => [k % per, Math.floor(k / per)])
      .filter(([x, z]) => changed(x, z))
      .toSorted(cmpXY)
  const corners = places(h.keys(), land.stride, (x, z) => afterH(x, z) !== land.heightAt(x, z))
  const cells = places(
    [...g.keys(), ...s.keys()],
    land.width,
    (x, z) => afterG(x, z) !== land.gCodeAt(x, z) || afterS(x, z) !== land.sCodeAt(x, z),
  )
  const found = { ground: [], protected: [], unsupported: [] }
  for (const [cx, cz] of corners)
    for (const [dx, dz] of CORNER4) if (land.own(cx + dx, cz + dz)) found.protected.push([cx + dx, cz + dz])
  for (const [x, z] of cells) {
    const why = cellRefusal(land, x, z, afterG(x, z), afterS(x, z), slope(x, z))
    if (why) found[why].push([x, z])
  }
  const once = (list) => [...new Map(list.map((at) => [String(at), at])).values()]
  const tell = (reason, list, extra) =>
    list.length ? [{ reason, cells: once(list), notInGameYet: false, ...extra }] : []
  const full = (kind, list, most) =>
    list.length > most ? [{ reason: 'too_large', kind, cells: [], notInGameYet: false }] : []
  const broken = [
    ...tell('height', bad.height),
    ...tell('invalid', bad.invalid),
    ...tell('invalid', found.ground, { detail: 'ground' }),
    ...full('corners', corners, MAX_CORNERS),
    ...full('cells', cells, MAX_CELLS),
    ...tell('protected', found.protected),
    ...tell('unsupported', found.unsupported),
  ]
  return { corners, cells, broken }
}

// The first rule a world of the studio breaks, or null: `heights` are its rows [x, z, step], `cells` [x, z, ground,
// thing]. `things` is the last thing there is; one after the stones is a part of a building, and stands as a house does.
export function worldRefusal(land, heights, cells, things = 5) {
  if (!isRows(heights, 3) || !isRows(cells, 4)) return { reason: 'unreadable' }
  // Nothing is laid on what the land keeps for itself, not even what is there already.
  const wrong = cells.find(([x, z, , o]) => o < 0 || o > things || land.own(x, z))
  if (wrong) return { reason: 'invalid', cells: [wrong.slice(0, 2)] }
  const standing = cells.map(([x, z, , o]) => [x, z, THING_STANDING[o] ?? 2])
  return judge(land, layOver(land, heights, cells, standing)).broken[0] ?? null
}

function canonicalBuilding(b) {
  const out = {
    at: [b.at[0], b.at[1]],
    use: b.use,
    storeys: b.storeys.map((st) => ({
      rows: [...st.rows],
      ...(st.things?.length
        ? {
            things: st.things.map((t) => ({
              piece: t.piece,
              at: [t.at[0], t.at[1]],
              facing: t.facing,
              ...(t.on?.length ? { on: t.on.map((m) => ({ piece: m.piece, top: m.top, facing: m.facing })) } : {}),
            })),
          }
        : {}),
    })),
  }
  if (b.stairs?.length)
    out.stairs = b.stairs.map((s) => ({ piece: s.piece, storey: s.storey, at: [s.at[0], s.at[1]], facing: s.facing }))
  if (isMapObj(b.look)) {
    const sorted = sortJsonKeys(b.look)
    if (Object.keys(sorted).length) out.look = sorted
  }
  return out
}

// Mirrors crates/map/src/building.rs::Written::check so a planned rule never hides a real game refusal.
function gameBuildingRefusal(b, catalog) {
  const [bx, bz] = b.at
  const ref = (reason, local, storey) => ({
    reason,
    cells: [local ? [bx + local[0], bz + local[1]] : [bx, bz]],
    notInGameYet: false,
    storey,
  })
  const wallsRes = readStoreysWalls(
    b.storeys.map((s) => s.rows),
    { strictMarks: false },
  )
  if (!wallsRes.ok) return ref(wallsRes.refused, wallsRes.at, wallsRes.storey)
  const pieces = new Map(catalog.furniture.pieces.map((p) => [p.id, p]))
  for (let s = 0; s < b.storeys.length; s++) {
    const plan = wallsRes.storeys[s]
    for (const t of b.storeys[s].things ?? []) {
      const p = pieces.get(t.piece)
      if (!p) return ref('unknown_part', t.at, s)
      if (!['floor', 'wall', 'ceiling'].includes(p.mount) || p.kind === 'stair') return ref('part_place', t.at, s)
      for (const sm of t.on ?? []) {
        const sp = pieces.get(sm.piece)
        if (!sp) return ref('unknown_part', t.at, s)
        if (sp.mount !== 'top' || sm.top >= p.tops.length) return ref('part_place', t.at, s)
      }
      if (!plan.covers(t.at[0], t.at[1]) || plan.isSolid(t.at[0], t.at[1])) return ref('part_place', t.at, s)
    }
  }
  for (const st of b.stairs ?? []) {
    const p = pieces.get(st.piece)
    if (!p) return ref('unknown_part', st.at, st.storey)
    if (
      p.kind !== 'stair' ||
      !wallsRes.storeys[st.storey]?.covers(st.at[0], st.at[1]) ||
      st.storey + 1 >= wallsRes.storeys.length
    ) {
      return ref('part_place', st.at, st.storey)
    }
  }
  return null
}

function buildingFootprint(b) {
  const cells = []
  const seen = new Set()
  if (!isMapObj(b) || !Array.isArray(b.at) || b.at.length !== 2 || !Array.isArray(b.storeys)) return cells
  const [bx, bz] = b.at
  if (!Number.isInteger(bx) || !Number.isInteger(bz)) return cells
  for (const st of b.storeys) {
    if (!isMapObj(st) || !Array.isArray(st.rows)) continue
    for (let z = 0; z < st.rows.length; z++) {
      if (typeof st.rows[z] !== 'string') continue
      let x = 0
      for (const ch of st.rows[z]) {
        if (ch !== '_' && !seen.has(`${bx + x},${bz + z}`)) {
          seen.add(`${bx + x},${bz + z}`)
          cells.push([bx + x, bz + z])
        }
        x++
      }
    }
  }
  return cells
}

function findBuildingTouches(footprints) {
  const owners = new Map()
  for (let i = 0; i < footprints.length; i++) {
    for (const [x, z] of footprints[i]) {
      const k = `${x},${z}`
      if (owners.has(k)) owners.get(k).push(i)
      else owners.set(k, [i])
    }
  }
  const rank = { corner: 1, side: 2, overlap: 3 }
  const pairs = new Map()
  for (let i = 0; i < footprints.length; i++) {
    for (const [x, z] of footprints[i]) {
      for (let dz = -1; dz <= 1; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          for (const j of owners.get(`${x + dx},${z + dz}`) ?? []) {
            if (j <= i) continue
            const contact = dx === 0 && dz === 0 ? 'overlap' : dx === 0 || dz === 0 ? 'side' : 'corner'
            const cells =
              contact === 'overlap'
                ? [[x, z]]
                : [
                    [x, z],
                    [x + dx, z + dz],
                  ]
            const prev = pairs.get(`${i}:${j}`)
            if (!prev || rank[contact] > rank[prev.contact]) {
              pairs.set(`${i}:${j}`, {
                reason: 'building_touch',
                buildings: [i, j],
                contact,
                cells,
                notInGameYet: true,
              })
            }
          }
        }
      }
    }
  }
  return [...pairs.values()].toSorted((a, b) => a.buildings[0] - b.buildings[0] || a.buildings[1] - b.buildings[1])
}

// Where the way between two cells is shut: the cells that were walkable on the land alone and are not any more, at
// the edge of whichever side is closed in. Both sides are flooded in step, so the smaller one ends the search.
function findBarrier(land, walkable, wasWalkable, from, to) {
  const { width, height } = land
  const sides = [from, to].map(([x, z]) => {
    const seen = new Uint8Array(width * height)
    const queue = walkable(x, z) ? [z * width + x] : []
    if (queue.length) seen[queue[0]] = 1
    return { seen, queue, head: 0, edge: walkable(x, z) ? [] : [[x, z]] }
  })
  for (;;) {
    for (const side of sides) {
      if (side.head === side.queue.length) return side.edge.filter(([x, z]) => wasWalkable(x, z)).toSorted(cmpXY)
      const i = side.queue[side.head++]
      const x = i % width
      const z = (i - x) / width
      for (const [dx, dz] of STEP4) {
        const [nx, nz] = [x + dx, z + dz]
        const ni = nz * width + nx
        if (!land.inCells(nx, nz) || side.seen[ni]) continue
        side.seen[ni] = 1
        if (walkable(nx, nz)) side.queue.push(ni)
        else side.edge.push([nx, nz])
      }
    }
  }
}

// Exact 4-connected reachability from `start`: small forward halo (catches walled-in start and nearby
// sites), then Manhattan-guided backward search from each remaining target into known-reachable tiles.
function checkReachability(land, walkable, wasWalkable, refusals) {
  const cutOff = []
  const unchecked = ['start', 'goods', 'sites'].filter((k) => !land[k])
  for (const reason of ['start_blocked', 'goods_buried', 'place_blocked']) {
    const cells = land.kept.filter(({ why, door }) => why === reason && !walkable(...door)).map(({ at }) => at)
    if (cells.length) refusals.push({ reason, cells, notInGameYet: false })
  }
  if (!land.sites) return { cutOff, unchecked }
  if (!land.start || !land.sites.some((s) => s.duty === 'reach' || s.duty === 'tell')) return { cutOff, unchecked }

  const { width, height } = land
  const [sx, sz] = land.start
  // 0 = unseen, 1 = reachable from start, 2 = unreachable, 3 = in current search.
  const state = new Uint8Array(width * height)
  let complete = true

  if (land.inCells(sx, sz) && walkable(sx, sz)) {
    const halo = [sz * width + sx]
    state[halo[0]] = 1
    let head = 0
    while (head < halo.length && halo.length < 512) {
      const idx = halo[head++]
      const cx = idx % width
      const cz = (idx - cx) / width
      for (const [dx, dz] of STEP4) {
        const nx = cx + dx
        const nz = cz + dz
        if (land.inCells(nx, nz) && state[nz * width + nx] === 0 && walkable(nx, nz)) {
          state[nz * width + nx] = 1
          halo.push(nz * width + nx)
        }
      }
    }
    complete = head === halo.length
  }

  const canReach = (tx, tz) => {
    if (!land.inCells(tx, tz)) return false
    const startIdx = tz * width + tx
    if (state[startIdx] === 1) return true
    if (complete || state[startIdx] === 2 || !walkable(tx, tz)) return false

    const d0 = Math.abs(tx - sx) + Math.abs(tz - sz)
    const buckets = []
    buckets[d0] = [startIdx]
    let minD = d0
    let maxD = d0
    const touched = [startIdx]
    state[startIdx] = 3
    let found = false

    search: while (minD <= maxD) {
      if (!buckets[minD]?.length) {
        minD++
        continue
      }
      const idx = buckets[minD].pop()
      const cx = idx % width
      const cz = (idx - cx) / width
      for (const [dx, dz] of STEP4) {
        const nx = cx + dx
        const nz = cz + dz
        if (!land.inCells(nx, nz)) continue
        const ni = nz * width + nx
        if (state[ni] === 1) {
          found = true
          break search
        }
        if (state[ni] !== 0 || !walkable(nx, nz)) continue
        state[ni] = 3
        touched.push(ni)
        const nd = Math.abs(nx - sx) + Math.abs(nz - sz)
        ;(buckets[nd] ??= []).push(ni)
        if (nd < minD) minD = nd
        if (nd > maxD) maxD = nd
      }
    }
    const mark = found ? 1 : 2
    for (let k = 0; k < touched.length; k++) state[touched[k]] = mark
    return found
  }

  const tombCut = []
  let shutDoor = null
  const told = new Map()
  for (const s of land.sites) {
    if (s.duty === 'reach' && !canReach(s.door[0], s.door[1])) {
      tombCut.push([s.at[0], s.at[1]])
      shutDoor ??= s.door
    } else if (s.duty === 'tell' && !told.get(s.kind)) told.set(s.kind, canReach(s.door[0], s.door[1]))
  }
  if (tombCut.length) {
    const barrier = findBarrier(land, walkable, wasWalkable, land.start, shutDoor)
    refusals.push({ reason: 'tomb_cut_off', cells: tombCut, barrier, notInGameYet: false })
  }
  for (const [kind, open] of [...told.entries()].toSorted((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))) {
    if (!open) cutOff.push(kind)
  }
  return { cutOff, unchecked }
}

function checkInputShape(world, land) {
  if (!isMapObj(world) || !Number.isInteger(world.version) || world.version < 0) return 'unreadable'
  if (!ownsKey(world, 'seed') || world.seed === undefined) return 'unreadable'
  if (world.version !== 4) return 'version'
  if (land.revision !== null && (!ownsKey(world, 'revision') || world.revision === undefined)) return 'unreadable'
  if (ownsKey(world, 'fingerprint') && world.fingerprint !== undefined && typeof world.fingerprint !== 'string')
    return 'unreadable'
  if (!isRows(world.heights, 3) || !isRows(world.cells, 4) || !Array.isArray(world.buildings)) return 'unreadable'
  return null
}

export function toGameMap(world, { land: rawLand, catalog, title = '', author = '' }) {
  const land = wrapLand(rawLand)
  const omitted = isMapObj(world)
    ? Object.keys(world)
        .filter((k) => !KNOWN_WORLD_KEYS.has(k) && world[k] !== undefined)
        .toSorted()
        .map((k) => (Array.isArray(world[k]) ? { kind: k, count: world[k].length } : { kind: k }))
    : []
  const push = (list, reason, cells, notInGameYet = false, extra = null) => {
    if (cells.length) list.push({ reason, cells, notInGameYet, ...extra })
  }

  const shapeErr = checkInputShape(world, land)
  if (shapeErr) {
    return {
      ok: false,
      gameAcceptsToday: false,
      text: null,
      map: null,
      refusals: [{ reason: shapeErr, cells: [], notInGameYet: false }],
      notYet: [],
      omitted,
      notices: { cutOff: [], unchecked: ['start', 'goods', 'sites'].filter((k) => !land[k]) },
    }
  }

  const refusals = nameRefusals({ title, author })
  const hasRev = ownsKey(world, 'revision') && world.revision !== undefined
  const badRev =
    hasRev && (typeof world.revision !== 'string' || (land.revision !== null && world.revision !== land.revision))
  if (
    world.seed !== land.seed ||
    badRev ||
    (typeof world.fingerprint === 'string' && world.fingerprint !== land.fingerprint)
  ) {
    refusals.push({ reason: 'other_land', cells: [], notInGameYet: false })
  }

  // 1. The land with the world's heights and cells over it.
  const { width } = land
  const laid = layOver(
    land,
    world.heights,
    world.cells,
    world.cells.map(([x, z, , o]) => [x, z, THING_STANDING[o] ?? -1]),
  )
  const { afterG, afterS, slope: maxSlope } = laid

  // 2. Buildings
  const outBuildings = []
  const ofBuildings = []
  const footprints = []
  const fpKeys = new Set()
  const chkRefusal = (chk, i, planned) => ({
    reason: chk.refused,
    building: i,
    cells: chk.at ? [chk.at] : [],
    notInGameYet: planned,
    ...(chk.detail ? { detail: chk.detail } : {}),
    ...(chk.storey !== undefined ? { storey: chk.storey } : {}),
  })
  for (let i = 0; i < world.buildings.length; i++) {
    const b = world.buildings[i]
    const chk = checkBuilding(b, catalog)
    if (!chk.ok) {
      const mayBePlanned = chk.refused === 'plan_mark' || chk.refused === 'part_place'
      const real = mayBePlanned ? gameBuildingRefusal(b, catalog) : null
      if (real) {
        ofBuildings.push({ ...real, building: i })
        const same =
          chk.refused === real.reason &&
          chk.at &&
          real.cells[0] &&
          chk.at[0] === real.cells[0][0] &&
          chk.at[1] === real.cells[0][1]
        if (!same) ofBuildings.push(chkRefusal(chk, i, true))
      } else {
        ofBuildings.push(chkRefusal(chk, i, mayBePlanned))
      }
    } else {
      outBuildings.push(canonicalBuilding(b))
    }

    const cells = buildingFootprint(b)
    footprints.push(cells)
    const oob = []
    const prot = []
    const unsup = []
    for (const [wx, wz] of cells) {
      fpKeys.add(`${wx},${wz}`)
      if (!land.inCells(wx, wz)) {
        oob.push([wx, wz])
        continue
      }
      if (land.own(wx, wz)) {
        prot.push([wx, wz])
        continue
      }
      const idx = wz * width + wx
      const placed = laid.s.get(idx) > 0
      if (!laid.s.has(idx) && [1, 4].includes(land.sCodeAt(wx, wz))) laid.s.set(idx, 0)
      const g = afterG(wx, wz)
      if (g === 3 || g === 4 || maxSlope(wx, wz) > 0 || placed) unsup.push([wx, wz])
    }
    push(ofBuildings, 'invalid', oob, true, { building: i })
    push(ofBuildings, 'protected', prot, true, { building: i })
    push(ofBuildings, 'unsupported', unsup, true, { building: i })
  }
  for (const t of findBuildingTouches(footprints)) ofBuildings.push(t)

  // 3. Land::draw checks
  const { cells: changed, broken } = judge(land, laid)
  const parsing = broken.filter((r) => ['height', 'invalid'].includes(r.reason))
  refusals.push(...parsing, ...ofBuildings, ...broken.slice(parsing.length))
  const totalCells = new Set([...fpKeys, ...changed.map(([x, z]) => `${x},${z}`)])
  if (changed.length <= MAX_CELLS && totalCells.size > MAX_CELLS)
    refusals.push({ reason: 'too_large', kind: 'cells', cells: [], notInGameYet: true })

  const walkable = (x, z) => land.inCells(x, z) && stands(afterG(x, z), afterS(x, z), maxSlope(x, z))
  const wasWalkable = (x, z) => stands(land.gCodeAt(x, z), land.sCodeAt(x, z), slopeOf(land.heightAt, x, z))
  const notices = checkReachability(land, walkable, wasWalkable, refusals)

  // 4. Serialize & byte limit
  const rows = (over, names) => [...over].map(([k, v]) => [k % width, Math.floor(k / width), names[v]])
  const mapObj = {
    format: 'goccha.map',
    version: 1,
    title,
    author,
    land: { seed: land.seed, fingerprint: land.fingerprint },
    heights: [...laid.h].map(([k, v]) => [k % land.stride, Math.floor(k / land.stride), v]),
    ground: rows(
      [...laid.g].filter(([, g]) => PAINTED.has(g)),
      ALL_GROUNDS,
    ),
    standing: rows(laid.s, ALL_STANDING),
    buildings: outBuildings,
  }
  const candidate = JSON.stringify(mapObj)
  if (MAP_UTF8.encode(candidate).length > MAX_BYTES) {
    refusals.push({ reason: 'too_large', kind: 'bytes', cells: [], notInGameYet: false })
  }

  const notYet =
    !GAME_SUPPORT.buildings && outBuildings.length
      ? [{ reason: 'not_yet', kind: 'buildings', count: outBuildings.length, cells: outBuildings.map((b) => b.at) }]
      : []
  const ok = refusals.length === 0
  return {
    ok,
    gameAcceptsToday: ok && notYet.length === 0,
    text: ok ? candidate : null,
    map: ok ? mapObj : null,
    refusals,
    notYet,
    omitted,
    notices,
  }
}

// Read a goccha.map v1 text back into World Studio cells, heights, buildings, title and author.
// Validates every field, name, limit and Land::draw structural rule so nothing is silently dropped. A text that is
// something else comes back with what it says (`other`), if it is no longer than `limit` bytes.
export function fromGameMap(
  text,
  { land: rawLand, allowBuildings = false, checkBuildingFn = null, limit = MAX_BYTES } = {},
) {
  const fail = (reason, extra = null) => ({ ok: false, reason, ...extra })
  if (typeof text !== 'string') return fail('damaged')
  const bytes = MAP_UTF8.encode(text).length
  if (bytes > limit) return fail('too_large')
  let d
  try {
    d = JSON.parse(text)
  } catch {
    return fail('damaged')
  }
  if (!isMapObj(d)) return fail('damaged')
  if (d.format === 'goccha.building') return fail('work_file')
  if (d.format !== 'goccha.map') return fail('not_map', { other: d })
  if (bytes > MAX_BYTES) return fail('too_large')
  if (!Number.isInteger(d.version) || d.version < 0) return fail('damaged')
  if (d.version !== 1) return fail('version')
  if (!Object.keys(d).every((k) => GAME_MAP_KEYS.has(k))) return fail('unknown_field')
  // JSON.parse keeps the last of two fields of one name and drops the other in silence; the game refuses the file.
  // Inside a title a quote is written \", so what is counted here are names of fields only.
  for (const k of [...GAME_MAP_KEYS, ...GAME_MAP_LAND_KEYS]) {
    if (
      text
        .split('"' + k + '"')
        .slice(1)
        .filter((rest) => /^\s*:/.test(rest)).length > 1
    )
      return fail('unreadable')
  }

  const land = wrapLand(rawLand)
  if (!isMapObj(d.land) || !Object.keys(d.land).every((k) => GAME_MAP_LAND_KEYS.has(k))) return fail('unreadable')
  if (!Number.isInteger(d.land.seed) || d.land.seed < 0 || typeof d.land.fingerprint !== 'string') {
    return fail('unreadable')
  }
  if (d.land.seed !== land.seed || d.land.fingerprint !== land.fingerprint) return fail('other_land')

  const { title = '', author = '', heights = [], ground = [], standing = [], buildings: rawBuildings = [] } = d
  if (nameRefusals({ title, author }).length) return fail('name')
  const named = (list) => Array.isArray(list) && list.every((row) => Array.isArray(row) && typeof row[2] === 'string')
  if (!named(ground) || !named(standing) || !Array.isArray(rawBuildings)) return fail('unreadable')

  const outBuildings = []
  if (rawBuildings.length) {
    if (!allowBuildings) return fail('buildings_unsupported', { count: rawBuildings.length })
    for (const rawB of rawBuildings) {
      const checked = checkBuildingFn ? checkBuildingFn(rawB) : null
      if (!checked) return fail('building_invalid')
      outBuildings.push(checked)
    }
  }

  // A map names what it paints and puts down; what no map may name is of no kind the studio knows.
  const coded = (list, names) => list.map(([x, z, name, ...more]) => [x, z, names.indexOf(name), ...more])
  const [paint, things] = [coded(ground, ALL_GROUNDS), coded(standing, ALL_STANDING)]
  if (!isRows(heights, 3) || !isRows(paint, 3) || !isRows(things, 3)) return fail('unreadable')
  if (!paint.every(([, , g]) => PAINTED.has(g))) return fail('unknown_ground')
  if (!things.every(([, , s]) => THING_STANDING.includes(s))) return fail('unknown_standing')

  const laid = layOver(land, heights, paint, things)
  const { corners, cells, broken } = judge(land, laid)
  if (broken.length) return fail(broken[0].reason, broken[0])
  return {
    ok: true,
    title,
    author,
    heights: corners.map(([x, z]) => [x, z, laid.afterH(x, z)]),
    cells: cells.map(([x, z]) => [x, z, laid.afterG(x, z), THING_STANDING.indexOf(laid.afterS(x, z))]),
    buildings: outBuildings,
  }
}
