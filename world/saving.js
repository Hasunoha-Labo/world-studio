// Saving in the game's form (issue #19, page unit 2 of 5).
// Loaded only when ROOM_MEASURES is enabled in world/build.py.
//
// Single source of truth in memory when ROOM_MEASURES is on:
//   - Land & outdoor objects (0..STONES): `draft` + `raised` (never holds building tiles FLOOR..RUG).
//   - Buildings: `worldBuildings` — array of canonical game-format v2 buildings
//     { at: [bx, bz], use, storeys: [{ rows, things }], stairs?, look? }.
//   - Storage keys: goccha.world.2.<seed>.<rev>, goccha.works.2, goccha.plays.2.
//   - No backward compatibility: v1-v3 worlds, v1 works, unknown fields and unknown pieces are refused as a whole.

const BUILDING_FULL_MSG = 'この建物がいっぱいで、これ以上ふやせません。べつの建物にするか、少し消してね'
const WORLD_FULL_MSG = 'この世界のデータがいっぱいで、これ以上ふやせません。少し消してからためしてね'
const OVERSIZE_SEND_MSG = '16 マスより大きい建物は、小さくするまで棚に出せません。'
// Single size limit for v4 worlds across stroke checks, reading, storage, and file import.
// Max v4 world (4,096 buildings + 4,096 grounds + 16,384 heights) needs ~1.02-1.15 MB;
// worst-case quote expansion inside worldText() (~1.21x) + stamps/theirs (~55 KB) stays <= WORLD_CHARS (1,500,000).
const DESIGN_V4_LIMIT = 1_150_000
const DESIGN_V4_CAMERA_MARGIN = 256
const SAVING_UTF8 = new TextEncoder()

const DESIGN_V4_KEYS = new Set(['version', 'heights', 'seed', 'revision', 'cells', 'buildings', 'camera'])
const WORK_V2_KEYS = new Set(['format', 'version', 'title', 'author', 'note', 'goals', 'parent', 'building'])
const WORK_ID_RE = /^[a-z0-9]{8}$/

// O(1) cached UTF-8 byte length per immutable building object so stroke checks stay fast at 4x CPU throttle.
const buildingJsonBytesCache = new WeakMap()
function savingBuildingJsonBytes(b) {
  let n = buildingJsonBytesCache.get(b)
  if (n === undefined) {
    n = SAVING_UTF8.encode(JSON.stringify(b)).length
    buildingJsonBytesCache.set(b, n)
  }
  return n
}

// Single limit gate used by every edit, storage write/read, and file import.
// Live edits keep DESIGN_V4_CAMERA_MARGIN headroom so camera float formatting never pushes a saved world over DESIGN_V4_LIMIT.
function savingWorldFits(input = worldBuildings) {
  if (typeof input === 'number') return input <= DESIGN_V4_LIMIT
  if (typeof input === 'string') {
    return input.length <= DESIGN_V4_LIMIT && SAVING_UTF8.encode(input).length <= DESIGN_V4_LIMIT
  }
  let bBytes = 2
  for (let i = 0; i < input.length; i++) bBytes += savingBuildingJsonBytes(input[i]) + 1
  const est = bBytes + raised.size * 15 + draft.size * 16 + 256
  if (est <= DESIGN_V4_LIMIT - 4096) return true
  return SAVING_UTF8.encode(savingDesign(input)).length <= DESIGN_V4_LIMIT - DESIGN_V4_CAMERA_MARGIN
}

// One building check shared by both the write gate (`savingCommitBuildings`) and readers (`savingReadBuilding` / `savingReadDesign`).
function savingCheckBuilding(raw, checkWorldBounds = false) {
  const maxSide = buildingMaxSide(raw, max(W, H))
  if (!maxSide) return false
  if (!checkBuilding(raw, BuildingCatalog, { maxSide }).ok) return false
  if (!checkWorldBounds) return true
  const [bx, bz] = raw.at
  const rows = raw.storeys[0].rows
  for (let lz = 0; lz < rows.length; lz++) {
    const chars = [...rows[lz]]
    for (let lx = 0; lx < chars.length; lx++) {
      if (chars[lx] === '_') continue
      const wx = bx + lx
      const wz = bz + lz
      if (wx < 0 || wz < 0 || wx >= W || wz >= H) return false
    }
  }
  return true
}

function savingReadBuilding(raw, checkWorldBounds = false) {
  return savingCheckBuilding(raw, checkWorldBounds) ? structuredClone(raw) : null
}

function savingReadBuildingsPatch(raw) {
  if (raw === undefined) return null
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw Error()
  const readPairs = (list) => {
    if (!Array.isArray(list)) throw Error()
    return list.map((pair) => {
      if (!Array.isArray(pair) || pair.length !== 2 || !Number.isInteger(pair[0]) || pair[0] < 0) throw Error()
      const b = savingReadBuilding(pair[1])
      if (!b) throw Error()
      return [pair[0], b]
    })
  }
  return { removed: readPairs(raw.removed), added: readPairs(raw.added) }
}

function savingReadSteps(list, was, next) {
  const out = []
  const cells = new Map()
  const levels = new Map()
  let curBuildings = worldBuildings.slice()
  const sameJson = (a, b) => JSON.stringify(a) === JSON.stringify(b)

  for (const row of (Array.isArray(list) ? list : []).slice(-100).toReversed()) {
    let step = null
    try {
      step = readStep(row)
    } catch {
      break
    }
    const rows = [
      ...step.diff.map((change) => [change, cells, draft]),
      ...step.elevations.map((change) => [change, levels, raised]),
    ]
    if (rows.some(([change, seen, live]) => (seen.has(change[0]) ? seen : live).get(change[0]) !== change[was])) break

    if (step.buildings) {
      const expectedNow = was === 2 ? step.buildings.added : step.buildings.removed
      const replacement = was === 2 ? step.buildings.removed : step.buildings.added
      let ok = true
      const nextB = curBuildings.slice()
      for (let k = expectedNow.length - 1; k >= 0; k--) {
        const [idx, b] = expectedNow[k]
        if (idx >= nextB.length || !sameJson(nextB[idx], b)) {
          ok = false
          break
        }
        nextB.splice(idx, 1)
      }
      if (!ok) break
      for (let k = 0; k < replacement.length; k++) {
        const [idx, b] = replacement[k]
        if (idx > nextB.length) {
          ok = false
          break
        }
        nextB.splice(idx, 0, b)
      }
      if (!ok) break
      curBuildings = nextB
    }

    for (const [change, seen] of rows) seen.set(change[0], change[next])
    out.unshift(step)
  }
  return out
}

// ---- World v4 Serialization & Reading (Conditions 6, 8, 11, 12) -------------------------------

function savingDesign(buildings = worldBuildings) {
  return JSON.stringify({
    version: 4,
    heights: Array.from(raised, ([j, h]) => cornerPos(j).concat(h)),
    seed: data.seed,
    revision: data.revision,
    cells: Array.from(draft, ([i, v]) => pos(i).concat(v % 8, floor(v / 8))),
    buildings,
    camera: [camera.x, camera.z, camera.span, camera.a, camera.p],
  })
}

function savingReadDesign(text) {
  try {
    if (typeof text !== 'string' || !savingWorldFits(text)) throw Error()
    const d = JSON.parse(text)
    if (!d || typeof d !== 'object' || Array.isArray(d)) throw Error()
    if (!Object.keys(d).every((k) => DESIGN_V4_KEYS.has(k))) throw Error()
    if (d.version !== 4) throw Error()
    if (d.seed !== data.seed || d.revision !== data.revision) {
      return { error: '別の地図でつくった世界なので、ここでは読めません。いまの世界はそのままです。' }
    }
    const levels = new Map()
    const candidate = baseHeights.slice()
    const empty = new Map()
    if (!Array.isArray(d.heights) || d.heights.length > MAX_CORNERS) throw Error()
    for (const row of d.heights) {
      if (!Array.isArray(row) || row.length !== 3 || !row.every(Number.isInteger)) throw Error()
      const [x, z, h] = row
      const j = corner(x, z)
      if (x < 0 || x > W || z < 0 || z > H || h < 0 || h > HEIGHT_LIMIT || levels.has(j) || protectedCorner(j, empty)) {
        throw Error()
      }
      levels.set(j, h)
      candidate[j] = h
    }
    const okCoord = (x, z) => Number.isInteger(x) && Number.isInteger(z) && x >= 0 && x < W && z >= 0 && z < H
    if (!Array.isArray(d.cells) || d.cells.length > MAX_CELLS) throw Error()
    const next = new Map()
    for (const row of d.cells) {
      if (!Array.isArray(row) || row.length !== 4) throw Error()
      const [x, z, g, o] = row
      const i = cell(x, z)
      if (!okCoord(x, z) || !Number.isInteger(g) || g < 0 || g > 5 || !Number.isInteger(o) || o < 0 || o > STONES) {
        throw Error()
      }
      const v = addItem(g, o)
      if (next.has(i) || !allowed(i, v, candidate)) throw Error()
      next.set(i, v)
    }
    if (!Array.isArray(d.buildings)) throw Error()
    const buildings = []
    for (const rawB of d.buildings) {
      const b = savingReadBuilding(rawB, true)
      if (!b) throw Error()
      buildings.push(b)
    }
    const seen = Array.isArray(d.camera) && d.camera.length === 5 && d.camera.every(Number.isFinite)
    const [cx, cz, span, a, p] = seen ? d.camera : townView()
    return { next, levels, buildings, view: { x: cx, z: cz, span, a: a % (2 * PI), p } }
  } catch {
    return { error: 'つくった世界として読めませんでした。いまの世界はそのままです。' }
  }
}

// ---- Work v2 Reading, Play Validation, Stored Works, and Publish/Export Refusals --------------

function savingReadWork(input) {
  const fail = (error) => ({ error })
  if (!input || typeof input !== 'object' || Array.isArray(input)) return fail('shape')
  if (!Object.keys(input).every((k) => WORK_V2_KEYS.has(k))) return fail('shape')
  if (input.format !== 'goccha.building' || input.version !== 2) return fail('format')
  const title = cleanText(input.title, LIMITS.title, 1)
  const author = cleanText(input.author, LIMITS.author, 1)
  const note = cleanText(input.note ?? '', LIMITS.note)
  if (title === null) return fail('title')
  if (author === null) return fail('author')
  if (note === null) return fail('note')
  const parent = input.parent ?? null
  if (parent !== null && !(typeof parent === 'string' && WORK_ID_RE.test(parent))) return fail('parent')
  if (!Array.isArray(input.goals) || input.goals.length < 1 || input.goals.length > LIMITS.goals) return fail('goals')
  const goals = []
  for (const g of input.goals) {
    if (typeof g !== 'string' || !g.length || (g !== 'fire' && !catalogPieces.has(g)) || goals.includes(g)) {
      return fail('goals')
    }
    goals.push(g)
  }
  const building = savingReadBuilding(input.building)
  if (!building) return fail('rows')
  const work = { format: 'goccha.building', version: 2, title, author, note, goals, parent, building }
  const [bw, bh] = savingBuildingSize(building)
  return {
    work,
    notices: { oversize: bw > MAX_BUILDING_SIDE || bh > MAX_BUILDING_SIDE, size: [bw, bh] },
  }
}

// Refusal check before sending a v2 work to the shelf (condition 11).
// Uses real `checkBuilding` (with real `exteriorRefusals`) and `buildingRequestBytes`.
function savingPublishRefusal(building, { goals = null } = {}) {
  const [bw, bh] = savingBuildingSize(building)
  if (bw > MAX_BUILDING_SIDE || bh > MAX_BUILDING_SIDE) return OVERSIZE_SEND_MSG
  if (!buildingRequestBytes(building, BuildingCatalog).fits) return BUILDING_FULL_MSG
  if (!checkBuilding(building, BuildingCatalog).ok) {
    return 'いまの形では棚に出せません。建物を直してから、もう一度ためしてね。'
  }
  if (Array.isArray(goals) && goals.length) {
    const reached = reachBuilding(building, BuildingCatalog)
    if (reached.ok) {
      const missing = goals.filter((g) => !reached.goalReached(g))
      if (missing.length) {
        return (
          goalWords(missing) +
          'まで歩いて行けないので、まだ棚に出せません。入口や通り道を作ってから、もう一度出してね。'
        )
      }
    }
  }
  return null
}

function savingSameWork(a, b) {
  const face = (w) => JSON.stringify([w?.title, w?.author, w?.note, w?.goals, w?.building])
  return face(a) === face(b)
}
