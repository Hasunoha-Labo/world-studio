// Convert a World Studio v4 world to goccha.map v1.
// Pure JavaScript, no DOM, no I/O, no input mutation. Every refusal is found before writing text.

import { checkBuilding, readStoreysWalls } from './building.mjs'

// Single place tracking what goccha-v2 (main 6e2ae2e4) does not accept or render yet.
// When goccha-v2#235 Unit 3 (first floor) lands: set `buildings: true`, flip newly enforced
// building-on-land/touch/footprint/mark rules from `notInGameYet: true` to `false`, and refresh
// `site/test/game-map-answers.json` via `world/game-map-answers.py`.
export const GAME_SUPPORT = Object.freeze({ buildings: false })

const MAX_BYTES = 500_000
const MAX_CELLS = 4_096
const MAX_CORNERS = 16_384
const MAX_NAME = 60
const MAX_HEIGHT = 20
const ALL_GROUNDS = ['grass', 'road', 'dirt', 'water', 'rock', 'stone', 'cartway', 'footway']
const ALL_STANDING = ['none', 'tree', 'house', 'fence', 'stones', 'tower', 'entrance']
// Studio cell codes mapped to ALL_GROUNDS / ALL_STANDING indices (studio 3/4/5 = tower/fence/stones).
const STUDIO_GROUND_CODE = { 0: 0, 1: 1, 2: 2, 3: 3, 5: 5 }
const STUDIO_OBJECT_CODE = { 0: 0, 1: 1, 2: 2, 3: 5, 4: 3, 5: 4 }
const KNOWN_WORLD_KEYS = new Set(['version', 'seed', 'revision', 'fingerprint', 'heights', 'cells', 'buildings'])
// Matches crates/map/src/file.rs `name` (Cc + Bidi_Control + Zl/Zp) plus lone surrogates (Cs).
const BAD_NAME_RE = /[\p{Cc}\p{Cs}\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]/u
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

export function isValidMapName(text) {
  return typeof text === 'string' && [...text].length <= MAX_NAME && !BAD_NAME_RE.test(text)
}

function sortJsonKeys(v) {
  if (Array.isArray(v)) return v.map(sortJsonKeys)
  if (!isMapObj(v)) return v
  const out = {}
  for (const k of Object.keys(v).toSorted()) if (v[k] !== undefined) out[k] = sortJsonKeys(v[k])
  return out
}

function wrapLand(land) {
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
    own: (x, z) => inCells(x, z) && ![0, 1, 4].includes(sCodeAt(x, z)),
    start: Array.isArray(land.start) && land.start.length === 2 ? land.start : null,
    goods: Array.isArray(land.goods) ? land.goods : null,
    sites: Array.isArray(land.sites) ? land.sites : null,
  }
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

// Mirrors crates/map/src/building.rs::Written::check (6e2ae2e4) so a planned rule never hides a real game refusal.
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

// Exact 4-connected reachability from `start`: small forward halo (catches walled-in start and nearby
// sites), then Manhattan-guided backward search from each remaining target into known-reachable tiles.
function checkReachability(land, walkable, refusals) {
  const cutOff = []
  const unchecked = ['start', 'goods', 'sites'].filter((k) => !land[k])
  if (land.start && !walkable(land.start[0], land.start[1])) {
    refusals.push({ reason: 'start_blocked', cells: [land.start], notInGameYet: false })
  }
  const buried = (land.goods ?? []).filter(([x, z]) => !walkable(x, z))
  if (buried.length) refusals.push({ reason: 'goods_buried', cells: buried, notInGameYet: false })
  if (!land.sites) return { cutOff, unchecked }
  const blocked = land.sites
    .filter((s) => s.duty === 'stand' && !walkable(s.door[0], s.door[1]))
    .map((s) => [s.at[0], s.at[1]])
  if (blocked.length) refusals.push({ reason: 'place_blocked', cells: blocked, notInGameYet: false })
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
  const told = new Map()
  for (const s of land.sites) {
    if (s.duty === 'reach' && !canReach(s.door[0], s.door[1])) tombCut.push([s.at[0], s.at[1]])
    else if (s.duty === 'tell' && !told.get(s.kind)) told.set(s.kind, canReach(s.door[0], s.door[1]))
  }
  if (tombCut.length) refusals.push({ reason: 'tomb_cut_off', cells: tombCut, notInGameYet: false })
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
  if (
    !Array.isArray(world.heights) ||
    !Array.isArray(world.cells) ||
    !Array.isArray(world.buildings) ||
    world.heights.some((r) => !Array.isArray(r) || r.length !== 3 || !r.every(Number.isInteger)) ||
    world.cells.some((r) => !Array.isArray(r) || r.length !== 4 || !r.every(Number.isInteger))
  ) {
    return 'unreadable'
  }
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

  const refusals = []
  if (!isValidMapName(title)) refusals.push({ reason: 'name', field: 'title', cells: [], notInGameYet: false })
  if (!isValidMapName(author)) refusals.push({ reason: 'name', field: 'author', cells: [], notInGameYet: false })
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

  const badInvalid = []

  // 1. Heights and cells (numeric indices avoid string allocation in reachability).
  const { width, stride } = land
  const outHeights = []
  const hOver = new Map()
  const badH = []
  for (const [x, z, h] of world.heights) {
    const k = z * stride + x
    if (!land.inCorners(x, z) || h < 0 || h > MAX_HEIGHT || hOver.has(k)) badH.push([x, z])
    else {
      hOver.set(k, h)
      outHeights.push([x, z, h])
    }
  }
  push(refusals, 'height', badH)

  const outGround = []
  const outStanding = []
  const gOver = new Map()
  const sOver = new Map()
  const expObj = new Set()
  for (const [x, z, g, o] of world.cells) {
    const k = z * width + x
    const gc = STUDIO_GROUND_CODE[g]
    const sc = STUDIO_OBJECT_CODE[o]
    if (!land.inCells(x, z) || gc === undefined || sc === undefined || gOver.has(k)) {
      badInvalid.push([x, z])
      continue
    }
    gOver.set(k, gc)
    sOver.set(k, sc)
    if (o !== 0) expObj.add(k)
    outGround.push([x, z, ALL_GROUNDS[gc]])
    outStanding.push([x, z, ALL_STANDING[sc]])
  }
  push(refusals, 'invalid', badInvalid)

  const afterH = (x, z) => (hOver.size ? (hOver.get(z * stride + x) ?? land.heightAt(x, z)) : land.heightAt(x, z))
  const afterG = (x, z) => (gOver.size ? (gOver.get(z * width + x) ?? land.gCodeAt(x, z)) : land.gCodeAt(x, z))
  const afterS = (x, z) => (sOver.size ? (sOver.get(z * width + x) ?? land.sCodeAt(x, z)) : land.sCodeAt(x, z))
  const maxSlope = (x, z) => {
    const nw = afterH(x, z)
    const ne = afterH(x + 1, z)
    const sw = afterH(x, z + 1)
    const se = afterH(x + 1, z + 1)
    return Math.max(Math.abs(nw - ne), Math.abs(sw - se), Math.abs(nw - sw), Math.abs(ne - se))
  }

  // 2. Buildings
  const outBuildings = []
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
        refusals.push({ ...real, building: i })
        const same =
          chk.refused === real.reason &&
          chk.at &&
          real.cells[0] &&
          chk.at[0] === real.cells[0][0] &&
          chk.at[1] === real.cells[0][1]
        if (!same) refusals.push(chkRefusal(chk, i, true))
      } else {
        refusals.push(chkRefusal(chk, i, mayBePlanned))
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
      if (!sOver.has(idx) && (land.sCodeAt(wx, wz) === 1 || land.sCodeAt(wx, wz) === 4)) {
        sOver.set(idx, 0)
        outStanding.push([wx, wz, 'none'])
      }
      const g = afterG(wx, wz)
      if (g === 3 || g === 4 || maxSlope(wx, wz) > 0 || expObj.has(idx)) unsup.push([wx, wz])
    }
    push(refusals, 'invalid', oob, true, { building: i })
    push(refusals, 'protected', prot, true, { building: i })
    push(refusals, 'unsupported', unsup, true, { building: i })
  }
  for (const t of findBuildingTouches(footprints)) refusals.push(t)

  // 3. Land::draw checks (sorted in (x, y) order matching Rust BTreeSet<Cell>).
  const changedCorners = []
  for (const [k, h] of hOver.entries()) {
    const x = k % stride
    const z = (k - x) / stride
    if (h !== land.heightAt(x, z)) changedCorners.push([x, z])
  }
  changedCorners.sort(cmpXY)

  const changedTerrain = []
  for (const k of new Set([...gOver.keys(), ...sOver.keys()])) {
    const x = k % width
    const z = (k - x) / width
    if (afterG(x, z) !== land.gCodeAt(x, z) || afterS(x, z) !== land.sCodeAt(x, z)) changedTerrain.push([x, z])
  }
  changedTerrain.sort(cmpXY)

  const totalCells = new Set(fpKeys)
  for (const [x, z] of changedTerrain) totalCells.add(`${x},${z}`)

  if (changedCorners.length > MAX_CORNERS)
    refusals.push({ reason: 'too_large', kind: 'corners', cells: [], notInGameYet: false })
  if (changedTerrain.length > MAX_CELLS)
    refusals.push({ reason: 'too_large', kind: 'cells', cells: [], notInGameYet: false })
  else if (totalCells.size > MAX_CELLS)
    refusals.push({ reason: 'too_large', kind: 'cells', cells: [], notInGameYet: true })

  const protCells = []
  const seenProt = new Set()
  const addProt = (x, z) => {
    if (land.own(x, z) && !seenProt.has(`${x},${z}`)) {
      seenProt.add(`${x},${z}`)
      protCells.push([x, z])
    }
  }
  for (const [cx, cz] of changedCorners) for (const [dx, dz] of CORNER4) addProt(cx + dx, cz + dz)
  for (const [x, z] of changedTerrain) addProt(x, z)
  push(refusals, 'protected', protCells)

  const unsupCells = changedTerrain.filter(([x, z]) => {
    const s = afterS(x, z)
    if (s === 0) return false
    const g = afterG(x, z)
    if (s === 4) return g !== 3
    return g === 3 || g === 4 || (land.sCodeAt(x, z) !== s && maxSlope(x, z) > (s === 1 ? 1 : 0))
  })
  push(refusals, 'unsupported', unsupCells)

  const walkable = (x, z) => {
    if (!land.inCells(x, z)) return false
    const g = afterG(x, z)
    const s = afterS(x, z)
    return (
      ((g !== 3 && g !== 4) || (g === 3 && s === 4)) && s !== 1 && s !== 2 && s !== 3 && s !== 5 && maxSlope(x, z) <= 1
    )
  }
  const notices = checkReachability(land, walkable, refusals)

  // 4. Serialize & byte limit
  const mapObj = {
    format: 'goccha.map',
    version: 1,
    title,
    author,
    land: { seed: land.seed, fingerprint: land.fingerprint },
    heights: outHeights,
    ground: outGround,
    standing: outStanding,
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
