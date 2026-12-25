// How the parts of a building's outside join: from its outline and its look to placements, default trade looks,
// and refusal reasons. Pure JavaScript with no I/O, no DOM and no global state, usable in the page and Worker.
// Top-level helpers implement choice/validation, roof levels, collision fitting and wall runs; `assembleExterior`
// runs the steps of `tools/art/exterior/plan.py: assemble` in execution order, with a `plan.py: <name>` marker
// directly above each rule where it is implemented. Numbers, clashes and part boxes come from `catalog`.

const CELL = 32
const HALF = 16
const QUARTER = 8
const FAR_AWAY = 1000

// Turns that take a part facing +z to a side: south (0), east (1), north (2), west (3).
const SIDES = [
  [0, 1],
  [1, 0],
  [0, -1],
  [-1, 0],
]
const ALONG = [
  [1, 0],
  [0, -1],
  [-1, 0],
  [0, 1],
]
export const EXTERIOR_SIDES = Object.freeze(['south', 'east', 'north', 'west'])

const VALID_MARKS = new Set(['#', 'w', 'd', '.', '_'])

const isRecord = (value) => typeof value === 'object' && value !== null && !Array.isArray(value)
const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key)
const isPresent = (obj, key) => hasOwn(obj, key) && obj[key] !== undefined
const floorDiv = (a, b) => Math.floor(a / b) | 0
const posMod = (a, b) => (((a % b) + b) % b) | 0

function compareLists(a, b) {
  const len = Math.min(a.length, b.length)
  for (let i = 0; i < len; i++) {
    if (a[i] !== b[i]) return a[i] - b[i]
  }
  return a.length - b.length
}

// --- repeatable choice (plan.py: pick) ---------------------------------------------------------

export function exteriorPick(seed, salt, count) {
  let n = (Math.imul(seed >>> 0, 73856093) ^ Math.imul(salt | 0, 19349663)) >>> 0
  n = Math.imul(n ^ (n >>> 13), 1274126177) >>> 0
  return (((n ^ (n >>> 16)) >>> 3) % count) | 0
}

// --- default looks, field choices & validation (looks.py: look; plan.py: choice, own_of, refusals) ---

export function exteriorLook(use, seed, catalog) {
  const trades = catalog.trades
  if (!hasOwn(trades, use)) {
    throw new RangeError(`there is no use ${JSON.stringify(use)}`)
  }
  const picked = {}
  const groups = trades[use].groups
  for (let i = 0; i < groups.length; i++) {
    const group = groups[i]
    Object.assign(picked, group[exteriorPick(seed, i, group.length)])
  }
  const out = {}
  for (const [field, about] of Object.entries(catalog.look)) {
    const value = hasOwn(picked, field) ? picked[field] : about.default
    out[field] = Array.isArray(value) ? [...value] : value
  }
  return out
}

function makeClashMap(clashes) {
  const map = new Map()
  for (const clash of clashes) {
    let list = map.get(clash.hides)
    if (!list) {
      list = []
      map.set(clash.hides, list)
    }
    list.push(Object.entries(clash.when))
  }
  return map
}

// plan.py: choice
function resolveChoice(catalog, clashMap, look, field, storey, own) {
  const entries = isPresent(look, 'own') ? look.own : null
  const given = own >= 0 && Array.isArray(entries) && isRecord(entries[own]) ? entries[own] : null
  let value
  if (given && isPresent(given, field)) {
    value = given[field]
  } else {
    const about = catalog.look[field]
    value = isPresent(look, field) ? look[field] : about.default
    if (about.storeys) value = value[Math.min(storey, value.length - 1)]
  }
  const rules = clashMap.get(field)
  if (rules) {
    for (const conditions of rules) {
      if (
        conditions.every(([name, allowed]) =>
          allowed.includes(resolveChoice(catalog, clashMap, look, name, storey, own)),
        )
      ) {
        return null
      }
    }
  }
  return value
}

export function exteriorChoice(catalog, look, field, storey = 0, own = -1) {
  if (!hasOwn(catalog.look, field)) {
    throw new RangeError(`there is no look field ${JSON.stringify(field)}`)
  }
  const safeLook = look === undefined ? {} : look
  if (!isRecord(safeLook)) {
    throw new TypeError('look is not a set of choices')
  }
  const about = catalog.look[field]
  if (
    about.storeys &&
    isPresent(safeLook, field) &&
    (!Array.isArray(safeLook[field]) || safeLook[field].length === 0)
  ) {
    throw new RangeError(`look.${field} is not a list`)
  }
  return resolveChoice(catalog, makeClashMap(catalog.clashes), safeLook, field, storey, own)
}

// plan.py: own_of
function ownOf(look, storey, x, z, side) {
  const entries = isPresent(look, 'own') ? look.own : null
  if (!Array.isArray(entries)) return -1
  let anySide = -1
  const sideName = EXTERIOR_SIDES[side]
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i]
    if (entry.storey === storey && Array.isArray(entry.at) && entry.at[0] === x && entry.at[1] === z) {
      if (entry.side === sideName) return i
      if (!isPresent(entry, 'side')) anySide = i
    }
  }
  return anySide
}

// plan.py: whole, _place, _own_place
function wholeInRange(value, low, high) {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < low || value > high) return null
  return value | 0
}

function parseCellPair(at, low, high) {
  if (!Array.isArray(at) || at.length !== 2) return null
  const x = wholeInRange(at[0], low, high)
  const z = wholeInRange(at[1], low, high)
  return x === null || z === null ? null : [x, z]
}

function ownPlaceKey(entry, largest, highest) {
  if (!isRecord(entry)) return null
  if (isPresent(entry, 'chimney')) {
    const chimney = wholeInRange(entry.chimney, 0, 1)
    return chimney === null ? null : `c:${chimney}`
  }
  const storey = wholeInRange(entry.storey, 0, highest - 1)
  const at = parseCellPair(entry.at, 0, largest - 1)
  const sideValue = isPresent(entry, 'side') ? entry.side : 'south'
  if (storey === null || at === null || !EXTERIOR_SIDES.includes(sideValue)) return null
  return `o:${storey}:${at[0]}:${at[1]}:${isPresent(entry, 'side') ? entry.side : 'any'}`
}

function unknownChoice(catalog, about, value) {
  if (value === null) return about.optional ? '' : 'this cannot be left out'
  let allowed = about.choices
  if (typeof allowed === 'string') {
    allowed = allowed === 'colours' ? catalog.colours : catalog.choices[allowed]
  }
  if (typeof value === 'string') {
    const present = Array.isArray(allowed) ? allowed.includes(value) : hasOwn(allowed, value)
    return present ? '' : `there is no ${value}`
  }
  const whole = wholeInRange(value, 0, 99)
  return whole !== null && Array.isArray(allowed) && allowed.includes(whole) ? '' : 'this is no choice'
}

function rawCellsOf(rows) {
  const found = []
  for (let z = 0; z < rows.length; z++) {
    const row = rows[z]
    for (let x = 0; x < row.length; x++) {
      if (row[x] !== '_') found.push([x, z])
    }
  }
  found.sort((a, b) => a[0] - b[0] || a[1] - b[1])
  return found
}

export function exteriorRefusals(building, catalog, options = {}) {
  if (!isRecord(building)) return ['storeys is not a list']
  const { largest: ruleLargest, highest } = catalog.rules
  const largest = Number.isInteger(options?.maxSide) && options.maxSide > 0 ? options.maxSide : ruleLargest
  const storeys = building.storeys
  if (!Array.isArray(storeys)) return ['storeys is not a list']
  if (storeys.length < 1 || storeys.length > highest) {
    return [`${storeys.length} storeys; a building has 1 to ${highest}`]
  }
  for (let k = 0; k < storeys.length; k++) {
    const rows = isRecord(storeys[k]) ? storeys[k].rows : null
    if (!Array.isArray(rows) || !rows.every((row) => typeof row === 'string')) {
      return [`storey ${k} has no rows`]
    }
  }
  for (let k = 0; k < storeys.length; k++) {
    for (const row of storeys[k].rows) {
      for (let i = 0; i < row.length; i++) {
        if (!VALID_MARKS.has(row[i])) return ['a row holds a mark other than # w d . _']
      }
    }
  }

  const wrong = []
  let belowSet = null
  for (let k = 0; k < storeys.length; k++) {
    const cells = rawCellsOf(storeys[k].rows)
    if (cells.length === 0) {
      wrong.push(`storey ${k} has no cell`)
    } else if (cells.some(([x, z]) => x >= largest || z >= largest)) {
      wrong.push(`storey ${k} is longer than ${largest} cells`)
    }
    if (belowSet !== null) {
      const escaped = cells.find(([x, z]) => !belowSet.has(`${x},${z}`))
      if (escaped) wrong.push(`storey ${k} reaches past the storey below at (${escaped[0]}, ${escaped[1]})`)
    }
    belowSet = new Set(cells.map(([x, z]) => `${x},${z}`))
  }

  const beside = isPresent(building, 'beside') ? building.beside : []
  if (!Array.isArray(beside) || !beside.every((cell) => parseCellPair(cell, -largest, 2 * largest) !== null)) {
    wrong.push('beside is not a list of cells')
  }
  const fires = isPresent(building, 'fires') ? building.fires : []
  if (!Array.isArray(fires) || !fires.every((cell) => parseCellPair(cell, 0, largest - 1) !== null)) {
    wrong.push('fires is not a list of cells')
  }

  const look = isPresent(building, 'look') ? building.look : {}
  if (!isRecord(look)) {
    wrong.push('look is not a set of choices')
    return wrong
  }
  for (const [field, value] of Object.entries(look)) {
    if (value === undefined || field === 'own') continue
    if (!hasOwn(catalog.look, field)) {
      wrong.push(`look.${field} is not a field`)
      continue
    }
    const about = catalog.look[field]
    if (about.storeys && (!Array.isArray(value) || value.length === 0)) {
      wrong.push(`look.${field} is not a list`)
      continue
    }
    for (const one of about.storeys ? value : [value]) {
      const said = unknownChoice(catalog, about, one)
      if (said) wrong.push(`look.${field}: ${said}`)
    }
  }

  const entries = isPresent(look, 'own') ? look.own : []
  if (!Array.isArray(entries)) {
    wrong.push('look.own is not a list')
    return wrong
  }
  const places = []
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i]
    const place = ownPlaceKey(entry, largest, highest)
    if (place === null) {
      wrong.push(`look.own ${i} names no place`)
      places.push(null)
      continue
    }
    const earlier = places.indexOf(place)
    if (earlier >= 0) wrong.push(`look.own ${i} names the place of ${earlier} again`)
    places.push(place)

    const isChimney = isPresent(entry, 'chimney')
    const allowedKeys = isChimney ? ['chimney'] : ['storey', 'at', 'side']
    const allowedScopes = isChimney ? ['chimney'] : ['window', 'door']
    for (const [field, value] of Object.entries(entry)) {
      if (value === undefined || allowedKeys.includes(field)) continue
      const about = hasOwn(catalog.look, field) ? catalog.look[field] : null
      if (!about || !allowedScopes.includes(about.own)) {
        wrong.push(`look.own ${i}: ${field} is not a choice for this place`)
      } else {
        const said = unknownChoice(catalog, about, value)
        if (said) wrong.push(`look.own ${i}.${field}: ${said}`)
      }
    }
  }
  return wrong
}

// --- outline grids & roof levels (plan.py: cells_of, edges_of, openings_of, rectangles, levels, _wing) ---

const packBeside = (x, z) => ((x + 64) << 8) | (z + 64)

function parseGrid(rows, size) {
  const marks = new Uint8Array(size * size)
  const list = []
  for (let z = 0; z < rows.length; z++) {
    const row = rows[z]
    for (let x = 0; x < row.length; x++) {
      const code = row.charCodeAt(x)
      if (code !== 95 && x < size && z < size) {
        marks[x * size + z] = code
      }
    }
  }
  for (let x = 0; x < size; x++) {
    for (let z = 0; z < size; z++) {
      if (marks[x * size + z] !== 0) list.push([x, z])
    }
  }
  return { marks, list, has: (x, z) => x >= 0 && z >= 0 && x < size && z < size && marks[x * size + z] !== 0 }
}

function edgesOf(grid) {
  const edges = []
  for (const [x, z] of grid.list) {
    for (let side = 0; side < 4; side++) {
      const [dx, dz] = SIDES[side]
      if (!grid.has(x + dx, z + dz)) edges.push([x, z, side])
    }
  }
  return edges
}

function openingsOf(grid, besideSet, size) {
  // Edge key: (x * size + z) * 4 + side -> '' | 'window' | 'door'
  const map = new Map()
  for (const [x, z, side] of edgesOf(grid)) {
    const code = grid.marks[x * size + z]
    if (code === 119) {
      map.set((x * size + z) * 4 + side, 'window')
    } else if (code === 100) {
      const [dx, dz] = SIDES[side]
      if (!besideSet.has(packBeside(x + dx, z + dz))) {
        map.set((x * size + z) * 4 + side, 'door')
      }
    }
  }
  return map
}

function maximalRectangles(bareHas, bareList) {
  const candidates = []
  const seen = new Set()
  for (const [x, z] of bareList) {
    let right = 1 << 20
    let z1 = z
    while (bareHas(x, z1)) {
      let run = x
      while (run < right && bareHas(run, z1)) run++
      right = Math.min(right, run)
      z1++
      // Emit only when row z1 cannot continue downward with the same width `right`.
      let nextRun = x
      while (nextRun < right && bareHas(nextRun, z1)) nextRun++
      if (nextRun < right) {
        const key = (((((x << 6) | z) << 6) | right) << 6) | z1
        if (!seen.has(key)) {
          seen.add(key)
          candidates.push([x, z, right, z1])
        }
      }
    }
  }
  const kept = candidates.filter(
    (a) => !candidates.some((b) => b !== a && b[0] <= a[0] && b[1] <= a[1] && b[2] >= a[2] && b[3] >= a[3]),
  )
  kept.sort(compareLists)
  return kept
}

const withinRect = (a, b) => b[0] <= a[0] && b[1] <= a[1] && b[2] >= a[2] && b[3] >= a[3]
const rectsMeet = (a, b) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3]

function beforeEdgePoints(x, z, side, out) {
  const [dx, dz] = SIDES[side]
  const [ax, az] = ALONG[side]
  const cx = 2 * x + 1 + (1 + out) * dx
  const cz = 2 * z + 1 + (1 + out) * dz
  const pts = []
  for (let step = -1 - out; step <= 1 + out; step++) {
    pts.push([cx + ax * step, cz + az * step])
  }
  return pts
}

function heightsOf(rises, largest, farFrom, farRise) {
  const heights = [0]
  for (let i = 0; i < 2 * largest; i++) {
    const step = i >= farFrom ? farRise : rises[Math.min(i, rises.length - 1)]
    heights.push((heights[heights.length - 1] + step) | 0)
  }
  return heights
}

function skirts(bareList, above) {
  if (above.list.length === 0) return false
  for (const [x, z] of bareList) {
    let near = false
    for (let dx = -1; dx <= 1 && !near; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        if (above.has(x + dx, z + dz)) {
          near = true
          break
        }
      }
    }
    if (!near) return false
  }
  return true
}

function roofLevels(cells, above, upperRooms, form, deep, heights, rules, size) {
  const hSize = 2 * size
  const pStride = hSize + 1
  const half = new Uint8Array(hSize * hSize)
  const stands = new Uint8Array(hSize * hSize)
  const inside = new Uint8Array(hSize * hSize)
  const hasPoint = new Uint8Array(pStride * pStride)
  const level = new Int16Array(pStride * pStride)

  const bareMask = new Uint8Array(size * size)
  const bareList = []
  for (const [x, z] of cells.list) {
    if (!above.has(x, z)) {
      bareMask[x * size + z] = 1
      bareList.push([x, z])
      for (let i = 0; i < 2; i++) {
        for (let j = 0; j < 2; j++) {
          const hx = 2 * x + i
          const hz = 2 * z + j
          half[hx * hSize + hz] = 1
          inside[hx * hSize + hz] = 1
          hasPoint[hx * pStride + hz] = 1
          hasPoint[(hx + 1) * pStride + hz] = 1
          hasPoint[hx * pStride + (hz + 1)] = 1
          hasPoint[(hx + 1) * pStride + (hz + 1)] = 1
        }
      }
    }
  }
  for (const [x, z] of above.list) {
    for (let i = 0; i < 2; i++) {
      for (let j = 0; j < 2; j++) {
        const idx = (2 * x + i) * hSize + (2 * z + j)
        stands[idx] = 1
        inside[idx] = 1
      }
    }
  }

  const bareHas = (x, z) => x >= 0 && z >= 0 && x < size && z < size && bareMask[x * size + z] === 1
  const halfHas = (hx, hz) => hx >= 0 && hz >= 0 && hx < hSize && hz < hSize && half[hx * hSize + hz] === 1
  const insideHas = (hx, hz) => hx >= 0 && hz >= 0 && hx < hSize && hz < hSize && inside[hx * hSize + hz] === 1

  const pointList = []
  for (let px = 0; px < pStride; px++) {
    for (let pz = 0; pz < pStride; pz++) {
      if (hasPoint[px * pStride + pz]) pointList.push([px, pz])
    }
  }

  if (form === 'hip') {
    let front = []
    const seen = new Uint8Array(pStride * pStride)
    for (const [px, pz] of pointList) {
      if (!insideHas(px - 1, pz - 1) || !insideHas(px - 1, pz) || !insideHas(px, pz - 1) || !insideHas(px, pz)) {
        front.push([px, pz])
        seen[px * pStride + pz] = 1
      }
    }
    let depth = 0
    while (front.length > 0) {
      depth++
      const next = []
      for (const [px, pz] of front) {
        for (let dx = -1; dx <= 1; dx++) {
          for (let dz = -1; dz <= 1; dz++) {
            const nx = px + dx
            const nz = pz + dz
            if (nx >= 0 && nz >= 0 && nx < pStride && nz < pStride) {
              const idx = nx * pStride + nz
              if (hasPoint[idx] && !seen[idx]) {
                seen[idx] = 1
                level[idx] = depth
                next.push([nx, nz])
              }
            }
          }
        }
      }
      front = next
    }
  } else {
    // plan.py: _wing
    const wings = maximalRectangles(bareHas, bareList)
    const lift = form === 'half_hip' ? rules.hipped_from : null
    for (const rect of wings) {
      const [x0, z0, x1, z1] = rect
      const flat = x1 - x0 > z1 - z0 || (x1 - x0 === z1 - z0 && !deep)
      const classify = (cellsBeside) => {
        if (cellsBeside.every(([cx, cz]) => !bareHas(cx, cz) && !above.has(cx, cz))) return 'open'
        return cellsBeside.every(([cx, cz]) => above.has(cx, cz)) ? 'wall' : 'mixed'
      }
      const westCells = []
      const eastCells = []
      for (let z = z0; z < z1; z++) {
        westCells.push([x0 - 1, z])
        eastCells.push([x1, z])
      }
      const northCells = []
      const southCells = []
      for (let x = x0; x < x1; x++) {
        northCells.push([x, z0 - 1])
        southCells.push([x, z1])
      }
      const west = classify(westCells)
      const east = classify(eastCells)
      const north = classify(northCells)
      const south = classify(southCells)
      const eaves = flat ? [north, south] : [west, east]
      const rawEnds = flat ? [west, east] : [north, south]
      const width = Math.min(x1 - x0, z1 - z0)
      const tips = flat
        ? [
            [x0, z0, x0 + 1, z1],
            [x1 - 1, z0, x1, z1],
          ]
        : [
            [x0, z0, x1, z0 + 1],
            [x0, z1 - 1, x1, z1],
          ]
      const ends = rawEnds.map((kind, idx) =>
        wings.some((w) => {
          if (w === rect) return false
          const wWidth = Math.min(w[2] - w[0], w[3] - w[1])
          return wWidth >= width && (withinRect(tips[idx], w) || (width === 1 && wWidth > 1 && rectsMeet(rect, w)))
        })
          ? 'mixed'
          : kind,
      )

      for (let px = 2 * x0; px <= 2 * x1; px++) {
        for (let pz = 2 * z0; pz <= 2 * z1; pz++) {
          const u = [px - 2 * x0, 2 * x1 - px]
          const v = [pz - 2 * z0, 2 * z1 - pz]
          const across = flat ? v : u
          const along = flat ? u : v
          let reach = -1
          for (let i = 0; i < 2; i++) {
            if (eaves[i] !== 'wall') reach = reach < 0 ? across[i] : Math.min(reach, across[i])
          }
          for (let i = 0; i < 2; i++) {
            let d = -1
            if (ends[i] === 'mixed' || (ends[i] === 'open' && reach < 0)) d = along[i]
            else if (ends[i] === 'open' && lift !== null) d = along[i] + lift
            if (d >= 0) reach = reach < 0 ? d : Math.min(reach, d)
          }
          const idx = px * pStride + pz
          const val = reach < 0 ? 0 : reach
          if (val > level[idx]) level[idx] = val
        }
      }
    }
  }

  // Cap levels beside the next storey's walls and openings (plan.py: levels, _straight, _before).
  const caps = new Int16Array(pStride * pStride).fill(heights.length)
  const capAt = (px, pz, most) => {
    if (px >= 0 && pz >= 0 && px < pStride && pz < pStride) {
      const idx = px * pStride + pz
      if (most < caps[idx]) caps[idx] = most
    }
  }
  const highestWithin = (room) => {
    let cap = 0
    while (cap + 1 < heights.length && heights[cap + 1] <= room) cap++
    return cap
  }

  if (above.list.length > 0) {
    const besideEdges = []
    const besideEdgeSet = new Set()
    for (const [x, z, side] of edgesOf(above)) {
      const [dx, dz] = SIDES[side]
      if (bareHas(x + dx, z + dz)) {
        const key = (x * size + z) * 4 + side
        besideEdges.push([x, z, side, key])
        besideEdgeSet.add(key)
      }
    }
    for (const [x, z, side, key] of besideEdges) {
      const [ax, az] = ALONG[side]
      let room = upperRooms.has(key) ? upperRooms.get(key) : rules.below_wall
      for (const way of [1, -1]) {
        let step = way
        while (true) {
          const nx = x + step * ax
          const nz = z + step * az
          if (nx < 0 || nz < 0 || nx >= size || nz >= size) break
          const nKey = (nx * size + nz) * 4 + side
          if (!besideEdgeSet.has(nKey)) break
          const r = upperRooms.has(nKey) ? upperRooms.get(nKey) : rules.below_wall
          if (r < room) room = r
          step += way
        }
      }
      const cap = highestWithin(room)
      const out = cap + (heights[cap] + heights[cap + 1] <= 2 * rules.below_eaves ? 1 : 0)
      for (const [px, pz] of beforeEdgePoints(x, z, side, 0)) capAt(px, pz, cap)
      for (const [px, pz] of beforeEdgePoints(x, z, side, 1)) capAt(px, pz, out)
    }
    for (const [key, room] of upperRooms.entries()) {
      const side = key & 3
      const cellIdx = key >> 2
      const x = floorDiv(cellIdx, size)
      const z = cellIdx % size
      const [dx, dz] = SIDES[side]
      if (bareHas(x + dx, z + dz)) {
        const cap = highestWithin(room)
        for (const [px, pz] of beforeEdgePoints(x, z, side, 1)) capAt(px, pz, cap)
      }
    }
  }

  let maxLevel = 0
  const maxAllowed = heights.length - 1
  for (const [px, pz] of pointList) {
    const idx = px * pStride + pz
    const clamped = Math.min(level[idx], maxAllowed, caps[idx])
    level[idx] = clamped
    if (clamped > maxLevel) maxLevel = clamped
  }

  // No surface climbs more than one level across a half cell.
  for (let low = 0; low < maxLevel; low++) {
    const layerPoints = []
    for (const [px, pz] of pointList) {
      if (level[px * pStride + pz] === low) layerPoints.push([px, pz])
    }
    for (const [px, pz] of layerPoints) {
      for (let di = -1; di <= 0; di++) {
        for (let dj = -1; dj <= 0; dj++) {
          const hx = px + di
          const hz = pz + dj
          if (halfHas(hx, hz)) {
            const limit = low + 1
            if (level[hx * pStride + hz] > limit) level[hx * pStride + hz] = limit
            if (level[(hx + 1) * pStride + hz] > limit) level[(hx + 1) * pStride + hz] = limit
            if (level[hx * pStride + (hz + 1)] > limit) level[hx * pStride + (hz + 1)] = limit
            if (level[(hx + 1) * pStride + (hz + 1)] > limit) level[(hx + 1) * pStride + (hz + 1)] = limit
          }
        }
      }
    }
  }

  const halfList = []
  for (let hx = 0; hx < hSize; hx++) {
    for (let hz = 0; hz < hSize; hz++) {
      if (half[hx * hSize + hz]) halfList.push([hx, hz])
    }
  }

  return {
    levelAt: (px, pz) =>
      px >= 0 && pz >= 0 && px < pStride && pz < pStride && hasPoint[px * pStride + pz] ? level[px * pStride + pz] : -1,
    levelOrZero: (px, pz) =>
      px >= 0 && pz >= 0 && px < pStride && pz < pStride && hasPoint[px * pStride + pz] ? level[px * pStride + pz] : 0,
    pointList,
    halfList,
    halfHas,
    standsHas: (hx, hz) => hx >= 0 && hz >= 0 && hx < hSize && hz < hSize && stands[hx * hSize + hz] === 1,
    insideHas,
  }
}

// --- collision fitting (plan.py: Fit, _moved, _overlap) ----------------------------------------

function moveBox(box, off, at, turns) {
  let x0 = box[off]
  const y0 = box[off + 1]
  let z0 = box[off + 2]
  let x1 = box[off + 3]
  const y1 = box[off + 4]
  let z1 = box[off + 5]
  for (let t = 0; t < turns; t++) {
    const nx0 = z0
    const nz0 = -x1
    const nx1 = z1
    const nz1 = -x0
    x0 = nx0
    z0 = nz0
    x1 = nx1
    z1 = nz1
  }
  return [(x0 + at[0]) | 0, (y0 + at[1]) | 0, (z0 + at[2]) | 0, (x1 + at[0]) | 0, (y1 + at[1]) | 0, (z1 + at[2]) | 0]
}

const boxesOverlap = (a, b) => a[0] < b[3] && b[0] < a[3] && a[1] < b[4] && b[1] < a[4] && a[2] < b[5] && b[2] < a[5]

function spotKey(at, turns) {
  return `${at[0]},${at[1]},${at[2]},${turns}`
}

function isSignBoard(partName) {
  return partName.startsWith('sign_') && (partName.endsWith('_board') || partName.endsWith('_plate'))
}

function createFit(placed, besideList, takenCatalog) {
  const taken = besideList.map(([x, z]) => ({
    box: [(CELL * x) | 0, -FAR_AWAY, (CELL * z) | 0, (CELL * (x + 1)) | 0, FAR_AWAY, (CELL * (z + 1)) | 0],
    owner: null,
  }))

  const hit = (box, part) => {
    const mine = isSignBoard(part.part) ? null : spotKey(part.at, part.turns)
    for (let i = 0; i < taken.length; i++) {
      const other = taken[i]
      if (boxesOverlap(box, other.box) && (other.owner === null || other.owner !== mine)) return true
    }
    return false
  }

  return {
    placed,
    taken,
    keepFlat(flatBoxes, at, turns) {
      const owner = spotKey(at, turns)
      for (let i = 0; i < flatBoxes.length; i += 6) {
        taken.push({ box: moveBox(flatBoxes, i, at, turns), owner })
      }
    },
    place(ways, freeFlat = null) {
      for (const way of ways) {
        const candidateBoxes = []
        let fits = true
        for (const p of way) {
          const partBoxes = takenCatalog[p.part]
          if (partBoxes) {
            for (let i = 0; i < partBoxes.length; i += 6) {
              const moved = moveBox(partBoxes, i, p.at, p.turns)
              if (hit(moved, p)) {
                fits = false
                break
              }
              candidateBoxes.push(moved)
            }
          }
          if (!fits) break
          if (freeFlat) {
            for (let i = 0; i < freeFlat.length; i += 6) {
              const moved = moveBox(freeFlat, i, p.at, p.turns)
              if (hit(moved, p)) {
                fits = false
                break
              }
              candidateBoxes.push(moved)
            }
          }
          if (!fits) break
        }
        if (fits) {
          for (const p of way) placed.push(p)
          for (const box of candidateBoxes) taken.push({ box, owner: null })
          return way
        }
      }
      return []
    },
  }
}

function partBounds(flatBoxes) {
  let minX = FAR_AWAY
  let minY = FAR_AWAY
  let minZ = FAR_AWAY
  let maxX = -FAR_AWAY
  let maxY = -FAR_AWAY
  let maxZ = -FAR_AWAY
  for (let i = 0; i < flatBoxes.length; i += 6) {
    if (flatBoxes[i] < minX) minX = flatBoxes[i]
    if (flatBoxes[i + 1] < minY) minY = flatBoxes[i + 1]
    if (flatBoxes[i + 2] < minZ) minZ = flatBoxes[i + 2]
    if (flatBoxes[i + 3] > maxX) maxX = flatBoxes[i + 3]
    if (flatBoxes[i + 4] > maxY) maxY = flatBoxes[i + 4]
    if (flatBoxes[i + 5] > maxZ) maxZ = flatBoxes[i + 5]
  }
  return { minX, minY, minZ, maxX, maxY, maxZ }
}

function makePlacement(part, x, y, z, turns, storey, layer, own = -1) {
  return { part, at: [x | 0, y | 0, z | 0], turns: turns | 0, storey: storey | 0, layer, own: own | 0 }
}

const edgeMiddle = (x, z, side) => [
  (CELL * x + 16 + 16 * SIDES[side][0]) | 0,
  (CELL * z + 16 + 16 * SIDES[side][1]) | 0,
]

// --- wall midpoints, straight wall runs & sign board sizes (plan.py: _middle, _runs, _board) ---

function wallRuns(grid, side) {
  const stepX = Math.abs(ALONG[side][0])
  const stepZ = Math.abs(ALONG[side][1])
  const [dx, dz] = SIDES[side]
  const ours = new Set()
  const list = []
  for (const [x, z] of grid.list) {
    if (!grid.has(x + dx, z + dz)) {
      ours.add((x << 8) | z)
      list.push([x, z])
    }
  }
  const found = []
  for (const [x, z] of list) {
    if (!ours.has(((x - stepX) << 8) | (z - stepZ))) {
      const run = [[x, z]]
      while (true) {
        const last = run[run.length - 1]
        const nx = last[0] + stepX
        const nz = last[1] + stepZ
        if (!ours.has((nx << 8) | nz)) break
        run.push([nx, nz])
      }
      found.push(run)
    }
  }
  return found
}

function sortedWallRuns(grid, side) {
  const runs = wallRuns(grid, side)
  runs.sort((a, b) => b.length - a.length || a[0][0] - b[0][0] || a[0][1] - b[0][1])
  return runs
}

function boardSize(grid, x, z, side) {
  const [dx, dz] = SIDES[side]
  const [ax, az] = ALONG[side]
  return grid.has(x - ax + dx, z - az + dz) || grid.has(x + ax + dx, z + az + dz) ? 'plate' : 'board'
}

// --- assembly, in execution order (plan.py: assemble) ------------------------------------------

export function assembleExterior(building, catalog) {
  const look = isPresent(building, 'look') ? building.look : {}
  const rules = catalog.rules
  const storeyHeight = catalog.storey | 0
  const size = rules.largest | 0
  const clashMap = makeClashMap(catalog.clashes)
  const say = (field, storey = 0, own = -1) => resolveChoice(catalog, clashMap, look, field, storey, own)

  const besideSet = new Set()
  const besideList = []
  for (const cell of isPresent(building, 'beside') ? building.beside : []) {
    const x = cell[0] | 0
    const z = cell[1] | 0
    const key = packBeside(x, z)
    if (!besideSet.has(key)) {
      besideSet.add(key)
      besideList.push([x, z])
    }
  }
  besideList.sort((a, b) => a[0] - b[0] || a[1] - b[1])

  const grids = building.storeys.map((s) => parseGrid(s.rows, size))
  const openings = grids.map((g) => openingsOf(g, besideSet, size))
  const emptyGrid = { marks: new Uint8Array(0), list: [], has: () => false }
  const emptyMap = new Map()

  const placed = []
  const fit = createFit(placed, besideList, catalog.taken)
  const doors = []
  const hung = []
  const gables = []

  // Ground-storey outer walls that hold a door (plan.py: _doors_in(ground)).
  const groundDoorWalls = new Map()
  for (let side = 0; side < 4; side++) {
    for (const run of wallRuns(grids[0], side)) {
      const hasDoor = run.some(([cx, cz]) => openings[0].get((cx * size + cz) * 4 + side) === 'door')
      for (const [cx, cz] of run) {
        groundDoorWalls.set((cx * size + cz) * 4 + side, hasDoor)
      }
    }
  }

  let topRoof = null

  for (let k = 0; k < grids.length; k++) {
    const cells = grids[k]
    const open = openings[k]
    const above = k + 1 < grids.length ? grids[k + 1] : emptyGrid
    const upper = k + 1 < openings.length ? openings[k + 1] : emptyMap
    const overNext = k + 2 < openings.length ? openings[k + 2] : emptyMap

    // 1. Shell walls, seams, posts and corners (plan.py: _walls).
    const y = k * storeyHeight
    const wallStyle = say('walls', k)
    const wallOver = hasOwn(catalog.runs, wallStyle) ? catalog.runs[wallStyle] | 0 : 0
    const wallName = (along) =>
      wallOver ? `wall_${wallStyle}_${posMod(floorDiv(along, CELL), wallOver)}` : `wall_${wallStyle}`
    const cornerName = `corner_${say('corner', k)}`
    const courseName = k === 0 ? `feet_${say('foot', k)}` : `bands_${say('band', k)}`
    const postSpacing = say('posts', k)

    const putWall = (part, x, z, turns, layer) => {
      placed.push(makePlacement(part, x, y, z, posMod(turns, 4), k, layer))
    }

    const seamMap = new Map()
    for (const [x, z, side] of edgesOf(cells)) {
      const [ax, az] = ALONG[side]
      const [dx, dz] = SIDES[side]
      const [mx, mz] = edgeMiddle(x, z, side)
      const opening = open.get((x * size + z) * 4 + side)
      const leftTurned = !cells.has(x - ax, z - az) || cells.has(x - ax + dx, z - az + dz)
      const rightTurned = !cells.has(x + ax, z + az) || cells.has(x + ax + dx, z + az + dz)

      let kind = 'plain'
      if (opening === 'window') {
        kind = say('windows', k, ownOf(look, k, x, z, side))
      } else if (opening === 'door') {
        kind = 'door'
      } else if (!wallOver && leftTurned !== rightTurned) {
        kind = leftTurned ? 'near_left' : 'near_right'
      }
      putWall(`${wallName(mx * ax + mz * az - HALF)}_${kind}`, mx, mz, side, 'wall')
      if (opening !== 'door') putWall(`${courseName}_bay`, mx, mz, side, 'trim')

      for (const [i, turned] of [
        [-1, leftTurned],
        [1, rightTurned],
      ]) {
        if (!turned) {
          const vx = mx + 16 * i * ax
          const vz = mz + 16 * i * az
          const coord = ax !== 0 ? vx : vz
          const marked = opening === 'door' || posMod(floorDiv(coord, CELL), 2) === 0
          const key = `${vx},${vz},${side}`
          const prev = seamMap.get(key)
          seamMap.set(key, { vx, vz, side, marked: Boolean(prev?.marked || marked) })
        }
      }
    }

    const seams = [...seamMap.values()].toSorted((a, b) => a.vx - b.vx || a.vz - b.vz || a.side - b.side)
    for (const { vx, vz, side, marked } of seams) {
      const [ax, az] = ALONG[side]
      putWall(`${wallName(vx * ax + vz * az - CELL)}_seam`, vx, vz, side, 'wall')
      putWall(`${courseName}_seam`, vx, vz, side, 'trim')
      if (postSpacing === 'every' || (postSpacing === 'other' && marked)) {
        putWall(`${cornerName}_post`, vx, vz, side, 'trim')
      }
    }

    const vStride = size + 1
    const vertexSeen = new Uint8Array(vStride * vStride)
    const vertices = []
    for (const [x, z] of cells.list) {
      for (let i = 0; i < 2; i++) {
        for (let j = 0; j < 2; j++) {
          const idx = (x + i) * vStride + (z + j)
          if (!vertexSeen[idx]) {
            vertexSeen[idx] = 1
            vertices.push([x + i, z + j])
          }
        }
      }
    }
    vertices.sort((a, b) => a[0] - b[0] || a[1] - b[1])

    for (const [vx, vz] of vertices) {
      const near = [cells.has(vx - 1, vz - 1), cells.has(vx - 1, vz), cells.has(vx, vz), cells.has(vx, vz - 1)]
      for (let turn = 0; turn < 4; turn++) {
        const here = near[turn]
        const after = near[(turn + 1) & 3]
        const far = near[(turn + 2) & 3]
        const before = near[(turn + 3) & 3]
        if (here && !before && !after) {
          putWall(`${cornerName}_outer`, CELL * vx, CELL * vz, turn, 'trim')
          putWall(`${courseName}_outer`, CELL * vx, CELL * vz, turn, 'trim')
        }
        if (!here && before && after && far) {
          putWall(`${cornerName}_nook`, CELL * vx, CELL * vz, turn + 2, 'trim')
          putWall(`${courseName}_nook`, CELL * vx, CELL * vz, turn + 2, 'trim')
        }
      }
    }

    // 2. Roof over any cells of storey k not covered by storey k + 1 (plan.py: _roof, _rim).
    if (cells.list.some(([x, z]) => !above.has(x, z))) {
      const cover = say('cover', k)
      let slope = say('slope', k)
      let form = say('form', k)
      const spire = say('spire', k)
      if (spire && k > 0 && above.list.length === 0 && cells.list.length <= rules.spire_cells) {
        slope = spire
        form = 'hip'
      }
      let rises = rules.slopes[slope]
      const bareOnly = cells.list.filter(([x, z]) => !above.has(x, z))
      if (skirts(bareOnly, above)) {
        rises = rules.skirt
        form = 'hip'
      }
      const heights = heightsOf(rises, size, rules.far[0], rules.far[1])
      const riseAt = (low) => heights[low + 1] - heights[low]

      const upperRooms = new Map()
      for (const [edgeKey, kind] of upper.entries()) {
        const uSide = edgeKey & 3
        const uCell = edgeKey >> 2
        const ux = floorDiv(uCell, size)
        const uz = uCell % size
        const hole = kind === 'door' ? 'door' : say('windows', k + 1, ownOf(look, k + 1, ux, uz, uSide))
        upperRooms.set(edgeKey, rules.room_below[hole])
      }

      let deep = say('ridge_way', k) === 'deep'
      const goods = say('attic', k) === 'hoist' && say('hoists', k) === 'door'
      if (goods) {
        let minDoorSide = 4
        for (const [edgeKey, hasDoor] of groundDoorWalls.entries()) {
          if (hasDoor && (edgeKey & 3) < minDoorSide) minDoorSide = edgeKey & 3
        }
        if (minDoorSide < 4) deep = minDoorSide % 2 === 0
      }

      const roof = roofLevels(cells, above, upperRooms, form, deep, heights, rules, size)
      const base = (k + 1) * storeyHeight
      const putRoof = (part, x, ry, z, turns, layer = 'roof', own = -1) => {
        placed.push(makePlacement(part, x, ry, z, turns, k, layer, own))
      }

      // Eaves, verges and gable walls (plan.py: _rim).
      const gableStyle = say('gable', k)
      const barge = say('barge', k)
      const under = say('eaves', k)
      const apex = say('apex', k)
      const attic = say('attic', k)
      const lit = say('dormer_every', k) === 'one'

      const hKey = (hx, hz, s) => ((hx << 10) | (hz << 2) | s) >>> 0
      const sidesMap = new Map()
      const sideOrder = []
      for (const [hx, hz] of roof.halfList) {
        for (let side = 0; side < 4; side++) {
          const [dx, dz] = SIDES[side]
          if (!roof.insideHas(hx + dx, hz + dz)) {
            const [ax, az] = ALONG[side]
            const cx = 2 * hx + 1 + dx
            const cz = 2 * hz + 1 + dz
            const left = roof.levelAt(floorDiv(cx - ax, 2), floorDiv(cz - az, 2))
            const right = roof.levelAt(floorDiv(cx + ax, 2), floorDiv(cz + az, 2))
            sidesMap.set(hKey(hx, hz, side), [left, right])
            sideOrder.push([hx, hz, side, left, right])
          }
        }
      }
      const builtOn = (hx, hz) => besideSet.has(packBeside(floorDiv(hx, 2), floorDiv(hz, 2)))
      const bared = new Set()

      for (const [hx, hz, side, left, right] of sideOrder) {
        const [dx, dz] = SIDES[side]
        const [ax, az] = ALONG[side]
        const mx = HALF * hx + 8 + 8 * dx
        const mz = HALF * hz + 8 + 8 * dz
        const low = Math.min(left, right)
        const eave = left === 0 && right === 0
        const first = posMod(ax !== 0 ? hx : hz, 2) === (ax + az > 0 ? 0 : 1)

        for (let band = 0; band < low; band++) {
          putRoof(
            `gable_${gableStyle}_${first ? 'b' : 'a'}_${riseAt(band)}`,
            mx,
            base + heights[band],
            mz,
            side,
            'gable',
          )
        }
        if (left !== right) {
          putRoof(
            `gable_${gableStyle}_${left < right ? 'up' : 'down'}_${riseAt(low)}`,
            mx,
            base + heights[low],
            mz,
            side,
            'gable',
          )
        }
        if (builtOn(hx + dx, hz + dz)) {
          bared.add((hx << 8) | hz)
          continue
        }
        for (const i of [-1, 1]) {
          const acX = hx + i * ax + dx
          const acZ = hz + i * az + dz
          if (roof.insideHas(acX, acZ)) {
            const otherSide = posMod(side - i, 4)
            const theirs = sidesMap.get(hKey(acX, acZ, otherSide))
            if (theirs !== undefined) {
              const theirEave = theirs[0] === 0 && theirs[1] === 0
              if (eave && theirEave) {
                if (i < 0) {
                  putRoof(`${cover}_eave_in`, mx - 8 * ax, base, mz - 8 * az, side, 'roof')
                  if (under) putRoof(`eaves_${under}_in`, mx - 8 * ax, base, mz - 8 * az, side, 'edge')
                }
                continue
              }
              if ((eave && !theirEave) || (eave === theirEave && side > otherSide)) {
                bared.add((hx << 8) | hz)
                continue
              }
            }
          }
          const atX = mx + 4 * i * ax
          const atY = base + heights[low]
          const atZ = mz + 4 * i * az
          if (eave) {
            putRoof(`${cover}_eave`, atX, atY, atZ, side, 'roof')
            if (under) putRoof(`eaves_${under}`, atX, atY, atZ, side, 'edge')
            continue
          }
          let vergePart = 'flat'
          if (left !== right) {
            const near = i < 0 === left < right ? 'near' : 'far'
            vergePart = `${left < right ? 'up' : 'down'}_${near}_${riseAt(low)}`
          }
          putRoof(`${cover}_verge_${vergePart}`, atX, atY, atZ, side, 'roof')
          if (barge) putRoof(`barge_${barge}_${vergePart}`, atX, atY, atZ, side, 'edge')
        }

        const beyond = sidesMap.get(hKey(hx + ax, hz + az, side))
        if (left < right && beyond !== undefined && beyond[1] < beyond[0] && !builtOn(hx + ax + dx, hz + az + dz)) {
          const atX = mx + 8 * ax
          const atY = base + heights[right]
          const atZ = mz + 8 * az
          if (apex) {
            const back = barge ? 0 : 1
            gables.push([makePlacement(`apex_${apex}`, atX - back * dx, atY, atZ - back * dz, side, k, 'edge'), 0])
          }
          if (attic && heights[right] >= rules.attic_from && !lit) {
            gables.push([makePlacement(`attic_${attic}`, atX, base, atZ, side, k, 'attic'), 0])
          }
        }

        if (lit && attic && left < right && heights[right] >= rules.attic_from) {
          let n = 1
          while (true) {
            const seg = sidesMap.get(hKey(hx + n * ax, hz + n * az, side))
            if (!seg || seg[0] !== right || seg[1] !== right) break
            n++
          }
          const end = sidesMap.get(hKey(hx + n * ax, hz + n * az, side))
          if (end && end[0] === right && end[1] < right) {
            let blocked = false
            for (let step = 0; step <= n; step++) {
              if (builtOn(hx + step * ax + dx, hz + step * az + dz)) {
                blocked = true
                break
              }
            }
            if (!blocked) {
              const cellDoorKey = (floorDiv(hx, 2) * size + floorDiv(hz, 2)) * 4 + side
              const shown = goods && !groundDoorWalls.get(cellDoorKey) ? 'vent' : attic
              const bounds = partBounds(catalog.taken[`attic_${shown}`])
              const past = Math.max(0, bounds.maxX - 8 * (n - 1))
              const roofY = heights[right] + floorDiv(-past * riseAt(right - 1), HALF)
              const spare = Math.max(0, roofY - bounds.maxY)
              const halfSpare = floorDiv(spare, 2)
              gables.push([
                makePlacement(`attic_${shown}`, mx + 8 * n * ax, base + halfSpare, mz + 8 * n * az, side, k, 'attic'),
                spare - halfSpare,
              ])
            }
          }
        }

        const after = sidesMap.get(hKey(hx, hz, (side + 1) & 3))
        const diagX = hx + ax + dx
        const diagZ = hz + az + dz
        if (
          after !== undefined &&
          !roof.insideHas(diagX, diagZ) &&
          !builtOn(diagX, diagZ) &&
          !builtOn(hx + ax, hz + az)
        ) {
          const afterEave = after[0] === 0 && after[1] === 0
          const word = `${eave ? 'eave' : 'verge'}_${afterEave ? 'eave' : 'verge'}`
          const atX = mx + 8 * ax
          const atY = base + heights[right]
          const atZ = mz + 8 * az
          putRoof(`${cover}_out_${word}`, atX, atY, atZ, side, 'roof')
          if (under && (eave || afterEave)) {
            const hungCorner = eave && afterEave ? 'out' : eave ? 'right' : 'left'
            putRoof(`eaves_${under}_${hungCorner}`, atX, atY, atZ, side, 'edge')
          }
        }
      }

      // Roof tiles over each half cell.
      const tiles = new Map()
      for (const [hx, hz] of roof.halfList) {
        const c0 = roof.levelAt(hx, hz + 1)
        const c1 = roof.levelAt(hx + 1, hz + 1)
        const c2 = roof.levelAt(hx + 1, hz)
        const c3 = roof.levelAt(hx, hz)
        const low = Math.min(c0, c1, c2, c3)
        const up = [c0 - low, c1 - low, c2 - low, c3 - low]
        const sum = up[0] + up[1] + up[2] + up[3]
        let shape = 'slope'
        let turns = 0
        if (sum === 0) {
          shape = 'flat'
        } else if (sum === 1) {
          shape = 'hip'
          turns = (up.indexOf(1) + 1) & 3
        } else if (sum === 3) {
          shape = 'valley'
          turns = (up.indexOf(0) + 3) & 3
        } else if (up[0] === up[2]) {
          shape = 'saddle'
          turns = up[1] ? 0 : 1
        } else {
          while (up[turns] || up[(turns + 1) & 3]) turns++
        }
        tiles.set((hx << 8) | hz, [hx, hz, shape, turns, low])
      }

      for (const [tileKey, [hx, hz, shape, tileTurns, low]] of tiles.entries()) {
        let name = `${cover}_${shape}_${riseAt(low)}`
        let turns = tileTurns
        // plan.py: _onward
        if (shape === 'flat') {
          const ways = []
          for (let side = 0; side < 4; side++) {
            const [dx, dz] = SIDES[side]
            let tx = hx
            let tz = hz
            let far = 0
            while (tiles.get((tx << 8) | tz)?.[2] === 'flat') {
              tx += dx
              tz += dz
              far++
            }
            const hit = tiles.get((tx << 8) | tz)
            const hitShape = hit ? hit[2] : roof.standsHas(tx, tz) ? 'wall' : 'edge'
            const hitTurns = hit ? hit[3] : 0
            if (hitShape === 'edge' || (hitShape === 'slope' && hitTurns === side)) {
              ways.push([0, far, side, side])
            } else if (hitShape === 'slope' && hitTurns === ((side + 2) & 3)) {
              ways.push([1, far, side, hitTurns])
            }
          }
          if (ways.length === 0) {
            name = `${cover}_flat`
            turns = 0
          } else {
            ways.sort(compareLists)
            const bestFar = ways[0][1]
            const near = ways.filter((w) => w[0] === 0 && w[1] === bestFar).map((w) => w[2])
            if (near.length === 2 && (near[1] - near[0]) % 2 !== 0) {
              name = `${cover}_hip_0`
              turns = near[0] === 0 && near[1] === 3 ? 3 : near[0]
            } else {
              name = `${cover}_flat`
              turns = ways[0][3]
            }
          }
        }
        putRoof(name + (bared.has(tileKey) ? '_open' : ''), HALF * hx + 8, base + heights[low], HALF * hz + 8, turns)
      }

      // Ridges along level lattice edges where both sides fall away.
      const beforePoints = new Set()
      for (const edgeMap of [upper, overNext]) {
        for (const edgeKey of edgeMap.keys()) {
          const eSide = edgeKey & 3
          const eCell = edgeKey >> 2
          const ex = floorDiv(eCell, size)
          const ez = eCell % size
          for (const out of [0, 1]) {
            for (const [px, pz] of beforeEdgePoints(ex, ez, eSide, out)) {
              beforePoints.add((px << 8) | pz)
            }
          }
        }
      }
      const ridgeStyle = say('ridge', k)
      for (const [px, pz] of roof.pointList) {
        const here = roof.levelAt(px, pz)
        if (here <= 0) continue
        for (let turns = 0; turns < 2; turns++) {
          const ux = 1 - turns
          const uz = turns
          const ox = px + ux
          const oz = pz + uz
          if (roof.levelAt(ox, oz) !== here || !roof.halfHas(px, pz) || !roof.halfHas(px - uz, pz - ux)) continue
          if (
            roof.levelAt(px - uz, pz - ux) < here &&
            roof.levelAt(ox - uz, oz - ux) < here &&
            roof.levelAt(px + uz, pz + ux) < here &&
            roof.levelAt(ox + uz, oz + ux) < here
          ) {
            const plain = beforePoints.has((px << 8) | pz) || beforePoints.has((ox << 8) | oz)
            putRoof(
              plain ? 'ridge_cap' : `ridge_${ridgeStyle}`,
              HALF * px + 8 * ux,
              base + heights[here],
              HALF * pz + 8 * uz,
              turns,
              'edge',
            )
          }
        }
      }

      topRoof = { k, roof, cells, open, base, heights }
    }

    // 3. Windows, doors, doorsteps, porches and door lanterns (plan.py: _openings, Door, _ways, _bracket).
    for (const [vx, vz] of vertices) {
      const a = cells.has(vx - 1, vz - 1)
      const b = cells.has(vx - 1, vz)
      const c = cells.has(vx, vz)
      const d = cells.has(vx, vz - 1)
      if (a === c && b === d && a !== b) {
        const cx = CELL * vx
        const cy = storeyHeight * k
        const cz = CELL * vz
        const out = rules.corner_out
        fit.taken.push({
          box: [cx - out, cy, cz - out, cx + out, cy + storeyHeight, cz + out],
          owner: null,
        })
      }
    }

    const sortedOpenings = [...open.entries()]
      .map(([edgeKey, kind]) => {
        const side = edgeKey & 3
        const cellIdx = edgeKey >> 2
        return [floorDiv(cellIdx, size), cellIdx % size, side, kind]
      })
      .toSorted((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2])

    for (const [x, z, side, kind] of sortedOpenings) {
      const [dx, dz] = SIDES[side]
      const [ax, az] = ALONG[side]
      const own = ownOf(look, k, x, z, side)
      const door = {
        k,
        x,
        z,
        side,
        own,
        cells,
        open,
        upper,
        porch: [],
        lights: [],
        say: (field) => say(field, k, own),
        asks: (...fields) => own >= 0 && fields.some((f) => isPresent(look.own[own], f)),
        part(name, layer, along = 0, up = 0) {
          const [mx, mz] = edgeMiddle(x, z, side)
          return makePlacement(name, mx + along * ax, k * storeyHeight + up, mz + along * az, side, k, layer, own)
        },
        straight(steps) {
          const step = steps > 0 ? 1 : -1
          for (let n = step; n !== steps + step; n += step) {
            const cx = x + n * ax
            const cz = z + n * az
            if (!cells.has(cx, cz) || cells.has(cx + dx, cz + dz)) return false
          }
          return true
        },
        beyond(steps) {
          const cx = x + steps * ax
          const cz = z + steps * az
          if (cx < 0 || cz < 0 || cx >= size || cz >= size) return ''
          return open.get((cx * size + cz) * 4 + side) ?? ''
        },
      }

      const hole = kind === 'window' ? door.say('windows') : 'door'
      const frame = door.part(`frame_${door.say(kind === 'window' ? 'frame' : 'door_frame')}_${hole}`, 'trim')
      placed.push(frame)
      placed.push(
        door.part(kind === 'window' ? `panes_${door.say('panes')}_${hole}` : `door_${door.say('door')}`, 'trim'),
      )

      if (besideSet.has(packBeside(x + dx, z + dz))) continue
      fit.keepFlat(catalog.free[hole], frame.at, side)
      if (catalog.taken[frame.part]) fit.keepFlat(catalog.taken[frame.part], frame.at, side)

      if (kind === 'window') {
        for (const field of ['shutters', 'sill']) {
          const val = door.say(field)
          if (val) hung.push([door.part(`${field}_${val}_${hole}`, 'extra')])
        }
        continue
      }

      let earlierCornerDoor = false
      let cornerWindow = false
      for (const i of [-1, 1]) {
        const cx = x + i * ax + dx
        const cz = z + i * az + dz
        const cSide = posMod(side - i, 4)
        if (cx >= 0 && cz >= 0 && cx < size && cz < size) {
          const otherKind = open.get((cx * size + cz) * 4 + cSide)
          if (otherKind === 'door' && compareLists([cx, cz, cSide], [x, z, side]) < 0) earlierCornerDoor = true
          if (otherKind === 'window') cornerWindow = true
        }
      }
      if (earlierCornerDoor) continue

      if (k === 0 && door.say('doorstep')) {
        placed.push(door.part(`doorstep_${door.say('doorstep')}`, 'extra'))
      }
      doors.push(door)

      const ways = [1, -1].filter((i) => door.straight(i) && door.beyond(i) !== 'door')
      const doorWays = ways.length > 0 ? ways : [1, -1]
      const onBracket =
        Boolean(door.say('sign')) &&
        (door.say('sign_hang') === 'bracket' || upper.get((x * size + z) * 4 + side) === 'door')
      if (door.say('porch') && !cornerWindow && (ways.length > 0 || !onBracket)) {
        door.porch = [door.part(`porch_${door.say('porch')}${k > 0 ? '_high' : ''}`, 'extra')]
      }
      if (door.say('lantern')) {
        const firstWay = -doorWays[0]
        for (const i of [firstWay, -firstWay]) {
          for (const off of rules.lanterns) {
            if (off === rules.lanterns[0] || door.straight(i)) {
              door.lights.push([door.part(`lantern_${door.say('lantern')}`, 'extra', i * off)])
            }
          }
        }
      }
    }
  }

  for (const door of doors) {
    if (door.porch.length > 0) fit.place([door.porch])
  }

  // plan.py: _in_the_gable
  const placeInGable = (p, most) => {
    if (p.layer !== 'attic') {
      fit.place([[p]])
      return
    }
    const bounds = partBounds(catalog.taken[p.part])
    const low = bounds.minY
    const wide = bounds.maxX
    const high = bounds.maxY
    for (let up = 0; up <= most; up++) {
      const at = [p.at[0], (p.at[1] + up) | 0, p.at[2]]
      const strip = moveBox([-wide - HALF, low - HALF, 0, wide + HALF, high, rules.clear], 0, at, p.turns)
      const foot = p.part.includes('hoist') ? -at[1] : low
      const before = moveBox([-wide, foot, 0, wide, high, rules.clear], 0, at, p.turns)
      let free = true
      for (const other of fit.taken) {
        if (boxesOverlap(other.owner === null ? before : strip, other.box)) {
          free = false
          break
        }
      }
      if (free) {
        if (fit.place([[{ ...p, at }]]).length > 0) {
          fit.taken.push({ box: before, owner: null })
        }
        return
      }
    }
  }

  const lit = say('dormer_every', 0) === 'one'
  if (lit) {
    for (const [p, most] of gables) {
      if (p.layer === 'attic') placeInGable(p, most)
    }
    for (const [p, most] of gables) {
      if (p.layer !== 'attic') placeInGable(p, most)
    }
    for (const part of hung) fit.place([part])
  } else {
    for (const part of hung) fit.place([part])
    for (const [p] of gables) fit.place([[p]])
  }

  // plan.py: _front
  const groundDoors = doors.filter((d) => d.k === 0)
  const signedGroundDoors = groundDoors.filter((d) => Boolean(d.say('sign')))
  const frontPool = signedGroundDoors.length > 0 ? signedGroundDoors : groundDoors
  const front = frontPool.length > 0 ? Math.min(...frontPool.map((d) => d.side)) : 0

  // plan.py: _for_the_building
  const forTheBuilding = (door) => say('sign_hang', 0) === 'ends' && !door.asks('sign', 'sign_hang')

  // plan.py: _sign
  const signWays = (door) => {
    const signName = door.say('sign')
    if (!signName) return []
    const straightWays = [1, -1].filter((i) => door.straight(i) && door.beyond(i) !== 'door')
    const ways = straightWays.length > 0 ? straightWays : [1, -1]
    const off = door.straight(ways[0]) && door.beyond(ways[0]) !== 'door' ? rules.sign_beside : rules.sign_close
    const brackets = ways.map((way) => [door.part(`sign_${signName}`, 'extra', off * way, rules.sign_up)])
    const onBracket =
      door.say('sign_hang') === 'bracket' || door.upper.get((door.x * size + door.z) * 4 + door.side) === 'door'
    if (onBracket) return brackets

    const steps = [0]
    for (let far = 1; far <= rules.sign_far; far++) steps.push(far, -far)
    const boards = []
    const [ax, az] = ALONG[door.side]
    for (const step of steps) {
      if (step === 0 || (door.straight(step) && door.beyond(step) !== 'door')) {
        const bSize = boardSize(door.cells, door.x + step * ax, door.z + step * az, door.side)
        for (const arms of ['arms', 'arms_high']) {
          boards.push([
            door.part(`sign_${signName}_${bSize}`, 'top', CELL * step),
            door.part(`${arms}_${bSize}`, 'top', CELL * step),
          ])
        }
      }
    }
    return [...boards, ...brackets]
  }

  // plan.py: _round_the_corner
  const roundTheCorner = (door, field) => {
    const alone = (one) => one.asks(field, `${field}_hang`) && isPresent(look.own[one.own], 'side')
    if (alone(door)) return [door]
    const cellDoors = doors.filter((one) => one.k === door.k && one.x === door.x && one.z === door.z && !alone(one))
    const first = []
    for (const one of cellDoors) {
      if (!first.some((other) => (one.side - other.side) % 2 !== 0)) first.push(one)
    }
    if (!first.includes(door)) return []
    const shared = [door]
    for (const one of cellDoors) {
      if (!first.includes(one)) {
        const owner = first.find((o) => (one.side - o.side) % 2 !== 0)
        if (owner === door) shared.push(one)
      }
    }
    return shared
  }

  // plan.py: _signs_of_the_building
  const placeBuildingSigns = () => {
    const middleDist = new Map()
    for (let side = 0; side < 4; side++) {
      for (const run of wallRuns(grids[0], side)) {
        for (let i = 0; i < run.length; i++) {
          const [cx, cz] = run[i]
          middleDist.set((cx * size + cz) * 4 + side, Math.abs(2 * i + 1 - run.length))
        }
      }
    }
    const waysIn = doors
      .filter((d) => d.k === 0 && Boolean(d.say('sign')))
      .toSorted(
        (a, b) =>
          a.side - b.side ||
          middleDist.get((a.x * size + a.z) * 4 + a.side) - middleDist.get((b.x * size + b.z) * 4 + b.side) ||
          a.x - b.x ||
          a.z - b.z,
      )
    let hungSide = null
    for (const door of waysIn) {
      if ((hungSide === null || door.side === ((hungSide + 2) & 3)) && forTheBuilding(door)) {
        const ways = roundTheCorner(door, 'sign').flatMap((one) => signWays(one))
        const candidates = hungSide === null ? ways : ways.filter((way) => way.length === 1)
        const chosen = fit.place(candidates)
        if (chosen.length > 0) {
          if (hungSide !== null) return
          hungSide = chosen[0].turns
        }
      } else if (hungSide === null) {
        return
      }
    }
  }

  if (!lit) placeBuildingSigns()

  // Topmost roof: dormers, chimneys and crest (plan.py: _on_the_roof).
  if (topRoof) {
    const { k: rk, roof, cells, open, base, heights } = topRoof
    const place = say('place', rk) | 0
    const steep = heights[1]
    const stacks = say('stacks', rk)

    let peak = 0
    for (const [px, pz] of roof.pointList) {
      const lv = roof.levelAt(px, pz)
      if (lv > peak) peak = lv
    }
    const peaks = roof.pointList.filter(([px, pz]) => roof.levelAt(px, pz) === peak)
    const topY = base + heights[peak]
    const roofPart = (name, x, ry, z, turns = 0, own = -1) => makePlacement(name, x, ry, z, turns, rk, 'top', own)

    // plan.py: _off_the_ridge, _apart, _in_line
    const offTheRidge = (px, pz) => {
      const here = roof.levelAt(px, pz)
      let slope = false
      for (const [ax, az] of [
        [1, 0],
        [0, 1],
      ]) {
        const before = roof.levelOrZero(px - ax, pz - az) - here
        const after = roof.levelOrZero(px + ax, pz + az) - here
        if (before < 0 && after < 0) return 0
        if (before === 0 && after === 0) slope = true
      }
      return slope ? 1 : 2
    }

    const apart = (p, q) => Math.max(Math.abs(p[0] - q[0]), Math.abs(p[1] - q[1]))
    const inLine = (spot, dormers) =>
      dormers.filter(([dx, dz, dSide]) => Math.abs(ALONG[dSide][0] !== 0 ? spot[0] - dx : spot[1] - dz) < 2).length

    const buildChimney = (idx, spot, kind = null, more = 0) => {
      const entries = isPresent(look, 'own') ? look.own : []
      let own = -1
      for (let n = 0; n < entries.length; n++) {
        if (entries[n].chimney === idx) {
          own = n
          break
        }
      }
      const lookForStack = kind ? { ...look, stack: kind } : look
      const stack = `stack_${resolveChoice(catalog, clashMap, lookForStack, 'stack', 0, own)}`
      const stackTop = resolveChoice(catalog, clashMap, look, 'stack_top', 0, own)
      const x = HALF * spot[0]
      const z = HALF * spot[1]
      const low = base + heights[Math.max(roof.levelAt(spot[0], spot[1]) - 1, 0)]
      const parts = []
      let cy = low
      while (cy < topY + 12 + more) {
        parts.push(roofPart(stack, x, cy, z, 0, own))
        cy += 8
      }
      parts.push(roofPart(`${stack}_${stackTop}`, x, cy, z, 0, own))
      return parts
    }

    const fires = isPresent(building, 'fires') ? building.fires : null
    let takenSpots = []
    if (fires !== null) {
      for (let i = 0; i < fires.length; i++) {
        const fx = fires[i][0] | 0
        const fz = fires[i][1] | 0
        const over = []
        for (let dx = 0; dx < 3; dx++) {
          for (let dz = 0; dz < 3; dz++) {
            const px = 2 * fx + dx
            const pz = 2 * fz + dz
            if (
              roof.levelOrZero(px, pz) > 0 &&
              roof.halfHas(px - 1, pz - 1) &&
              roof.halfHas(px - 1, pz) &&
              roof.halfHas(px, pz - 1) &&
              roof.halfHas(px, pz) &&
              offTheRidge(px, pz) === 0
            ) {
              over.push([px, pz])
            }
          }
        }
        over.sort(
          (a, b) =>
            Math.abs(a[0] - 2 * fx - 1) +
              Math.abs(a[1] - 2 * fz - 1) -
              (Math.abs(b[0] - 2 * fx - 1) + Math.abs(b[1] - 2 * fz - 1)) ||
            a[0] - b[0] ||
            a[1] - b[1],
        )
        for (const spot of over) {
          if (fit.place([buildChimney(i, spot)]).length > 0) {
            takenSpots.push(spot)
            break
          }
        }
      }
    }

    const dormers = []
    const dormerStyle = say('dormer', rk)
    if (dormerStyle && heights[2] === 2 * steep && rules.dormer_rises.includes(steep)) {
      const name = `dormer_${dormerStyle}_${steep}`
      const bounds = partBounds(catalog.taken[name])
      const deep = Math.max(3, -floorDiv(bounds.minZ, HALF))
      const every = say('dormer_every', rk)
      const one = every === 'one'
      const freeFlat = one ? [-bounds.maxX, QUARTER, 0, bounds.maxX, bounds.maxY, rules.clear] : null

      // plan.py: _under_a_ridge
      const underARidge = (px, pz, side) => {
        const [dx, dz] = SIDES[side]
        const [ax, az] = ALONG[side]
        let cx = px
        let cz = pz
        while (roof.levelOrZero(cx - dx, cz - dz) > roof.levelAt(cx, cz)) {
          cx -= dx
          cz -= dz
        }
        const topLv = roof.levelAt(cx, cz)
        return (
          roof.levelOrZero(cx - dx, cz - dz) < topLv &&
          (roof.levelAt(cx + ax, cz + az) === topLv || roof.levelAt(cx - ax, cz - az) === topLv)
        )
      }

      for (let side = 0; side < 4; side++) {
        const [dx, dz] = SIDES[side]
        const [ax, az] = ALONG[side]
        const stands = (px, pz) => {
          let valley = false
          for (let d = 0; d <= deep; d++) {
            for (let i = -3; i <= 3; i++) {
              const lv = roof.levelAt(px - d * dx + i * ax, pz - d * dz + i * az)
              if (Math.abs(i) < 3) {
                if (lv !== d) return false
              } else if (lv > d) {
                valley = true
              }
            }
          }
          if (!one) return true
          return !valley && (peaks.length > 1 ? underARidge(px, pz, side) : posMod(side - front, 2) === 0)
        }

        // plan.py: _dormer_ways, _dormer_spots
        let ways
        if (one) {
          ways = []
          for (const run of sortedWallRuns(cells, side)) {
            const atLines = []
            const atSet = new Set()
            const doorLines = []
            for (let i = 0; i < run.length; i++) {
              const [cx, cz] = run[i]
              const kind = open.get((cx * size + cz) * 4 + side)
              if (kind) {
                atLines.push(2 * i + 1)
                atSet.add(2 * i + 1)
                if (kind === 'door') doorLines.push(2 * i + 1)
              }
            }
            const rankLines = (lines, twiceMiddle, out = 1) =>
              lines.toSorted((a, b) => {
                const aDoor = doorLines.some((d) => Math.abs(a - d) < 2) ? 1 : 0
                const bDoor = doorLines.some((d) => Math.abs(b - d) < 2) ? 1 : 0
                if (aDoor !== bDoor) return aDoor - bDoor
                const aDist = Math.abs(2 * a - twiceMiddle)
                const bDist = Math.abs(2 * b - twiceMiddle)
                if (aDist !== bDist) return aDist - bDist
                const aNotIn = atSet.has(a) ? 0 : 1
                const bNotIn = atSet.has(b) ? 0 : 1
                if (aNotIn !== bNotIn) return aNotIn - bNotIn
                return out * a - out * b
              })

            const singleCandidates = [...atLines]
            for (let i = 1; i < atLines.length; i++) {
              singleCandidates.push(floorDiv(atLines[i - 1] + atLines[i], 2))
            }
            if (singleCandidates.length === 0) singleCandidates.push(run.length)

            let found = rankLines(singleCandidates, 2 * run.length).map((n) => [n])
            if (run.length >= rules.apart) {
              const near = rankLines(
                atLines.filter((n) => n < run.length),
                run.length,
              )
              const far = rankLines(
                atLines.filter((n) => n > run.length),
                3 * run.length,
                -1,
              )
              const pairs = []
              for (let i = 0; i < near.length; i++) {
                for (let j = 0; j < far.length; j++) {
                  if (far[j] - near[i] >= rules.apart) pairs.push([i + j, i, near[i], far[j]])
                }
              }
              pairs.sort(compareLists)
              found = [...pairs.map(([, , a, b]) => [a, b]), ...found]
            }
            const [rx, rz] = run[0]
            for (const way of found) {
              ways.push(
                way.map((n) => [ax !== 0 ? 2 * rx + n : 2 * rx + 1 + dx, az !== 0 ? 2 * rz + n : 2 * rz + 1 + dz]),
              )
            }
          }
        } else {
          const step = every === 'two' ? 2 : 3
          ways = edgesOf(cells)
            .filter(([cx, cz, s]) => s === side && posMod(dx !== 0 ? cz : cx, step) === posMod(place, step))
            .map(([cx, cz]) => [[2 * cx + 1 + dx, 2 * cz + 1 + dz]])
        }

        for (const way of ways) {
          const asDormers = way.map(([px, pz]) => [px, pz, side])
          const clearOfChimneys = !takenSpots.some((q) => inLine(q, asDormers) > 0)
          if (
            clearOfChimneys &&
            way.every(([px, pz]) => stands(px, pz)) &&
            fit.place([way.map(([px, pz]) => roofPart(name, HALF * px, base, HALF * pz, side))], freeFlat).length > 0
          ) {
            dormers.push(...asDormers)
            if (one) break
          }
        }
      }
    }

    // plan.py: _on_the_roof (crown, merit, ends, fit pair, stacks)
    const crest = []
    const crestStyle = say('crest', rk)
    const crown = (chimneys) => {
      const spots = peaks
        .filter((p) => chimneys.every((q) => apart(p, q) > 1))
        .toSorted((a, b) => {
          const minA = chimneys.length > 0 ? Math.min(...chimneys.map((q) => apart(a, q))) : 0
          const minB = chimneys.length > 0 ? Math.min(...chimneys.map((q) => apart(b, q))) : 0
          return minB - minA || a[0] - b[0] || a[1] - b[1]
        })
      for (const [px, pz] of spots) {
        if (fit.place([[roofPart(`crest_${crestStyle}`, HALF * px, topY + rules.crest_up, HALF * pz)]]).length > 0) {
          crest.push([px, pz])
          break
        }
      }
    }

    if (fires !== null) {
      if (crestStyle) crown(takenSpots)
    } else {
      if (crestStyle && stacks !== 'fit') crown([])

      let within = roof.pointList.filter(
        ([px, pz]) =>
          roof.levelAt(px, pz) >= 1 &&
          roof.halfHas(px - 1, pz - 1) &&
          roof.halfHas(px - 1, pz) &&
          roof.halfHas(px, pz - 1) &&
          roof.halfHas(px, pz) &&
          crest.every((q) => apart([px, pz], q) > 1),
      )
      if (stacks === 'fit') within = within.filter(([px, pz]) => offTheRidge(px, pz) === 0)

      const meritMap = new Map()
      for (const p of within) {
        const nearCrest = crest.filter((q) => apart(p, q) < 3).length
        meritMap.set(p, [offTheRidge(p[0], p[1]), 2 * inLine(p, dormers) + nearCrest, peak - roof.levelAt(p[0], p[1])])
      }

      let lowX = peaks[0][0]
      let lowZ = peaks[0][1]
      let highX = peaks[0][0]
      let highZ = peaks[0][1]
      for (const [px, pz] of peaks) {
        if (px < lowX) lowX = px
        if (pz < lowZ) lowZ = pz
        if (px > highX) highX = px
        if (pz > highZ) highZ = pz
      }
      const midX = lowX + highX
      const midZ = lowZ + highZ

      const ends = within.toSorted((a, b) => {
        const mDiff = compareLists(meritMap.get(a), meritMap.get(b))
        if (mDiff !== 0) return mDiff
        const aEnd = Math.abs(2 * a[0] - midX) + Math.abs(2 * a[1] - midZ)
        const bEnd = Math.abs(2 * b[0] - midX) + Math.abs(2 * b[1] - midZ)
        return bEnd - aEnd || a[0] - b[0] || a[1] - b[1]
      })

      if (stacks === 'fit') {
        const named = say('stack', rk)
        const broad = (stackName) => partBounds(catalog.taken[`stack_${stackName}`]).maxX
        const [thick, thin] = 2 * broad(named) > broad('wide') + broad('square') ? [named, 'square'] : ['wide', named]
        const clear = within.filter((p) => meritMap.get(p)[1] === 0)
        const pairs = []
        for (const p of clear) {
          for (const q of clear) {
            if (apart(p, q) >= rules.apart) {
              const off =
                Math.abs(4 * p[0] - 3 * lowX - highX) +
                Math.abs(4 * p[1] - 3 * lowZ - highZ) +
                Math.abs(4 * q[0] - lowX - 3 * highX) +
                Math.abs(4 * q[1] - lowZ - 3 * highZ)
              pairs.push([meritMap.get(p)[2] + meritMap.get(q)[2], off, p[0], p[1], q[0], q[1], p, q])
            }
          }
        }
        pairs.sort((a, b) => compareLists(a.slice(0, 6), b.slice(0, 6)))
        for (const pair of pairs) {
          const p = pair[6]
          const q = pair[7]
          if (fit.place([[...buildChimney(0, p, thick, rules.kitchen), ...buildChimney(1, q, thin)]]).length > 0) {
            takenSpots = [p, q]
            break
          }
        }
      }

      const needed = takenSpots.length > 0 ? 0 : stacks === 'fit' ? 1 : stacks | 0
      for (let i = 0; i < needed; i++) {
        let spots
        if (stacks === 2) {
          spots = ends.filter((p) => takenSpots.every((q) => apart(p, q) >= 2))
          if (takenSpots.length > 0) {
            spots.sort((a, b) => {
              const mDiff = compareLists(meritMap.get(a), meritMap.get(b))
              if (mDiff !== 0) return mDiff
              return apart(b, takenSpots[0]) - apart(a, takenSpots[0]) || a[0] - b[0] || a[1] - b[1]
            })
          }
        } else if (ends.length === 0) {
          spots = []
        } else {
          const bestMerit = meritMap.get(ends[0])
          let best = within.filter((p) => compareLists(meritMap.get(p), bestMerit) === 0)
          if (stacks === 'fit' && crestStyle) {
            const roomy = best.filter((p) => peaks.some((q) => apart(p, q) > 1))
            if (roomy.length > 0) best = roomy
          }
          const first = exteriorPick(place, 5, best.length)
          const bestSet = new Set(best)
          spots = [...best.slice(first), ...best.slice(0, first), ...ends.filter((p) => !bestSet.has(p))]
        }
        for (const spot of spots) {
          if (fit.place([buildChimney(i, spot)]).length > 0) {
            takenSpots.push(spot)
            break
          }
        }
      }

      if (crestStyle && stacks === 'fit') crown(takenSpots)
    }
  }

  if (lit) placeBuildingSigns()

  for (const door of doors) {
    if (!forTheBuilding(door)) {
      fit.place(roundTheCorner(door, 'sign').flatMap((one) => signWays(one)))
    }
    fit.place(roundTheCorner(door, 'lantern').flatMap((one) => one.lights))
  }

  // For `round`: a sign board on every side of the ground storey without a door (plan.py: _all_round).
  const allRoundSign = say('sign', 0)
  if (allRoundSign && say('sign_hang', 0) === 'round') {
    const sidesWithDoors = new Set(doors.filter((d) => d.k === 0).map((d) => d.side))
    for (let side = 0; side < 4; side++) {
      if (sidesWithDoors.has(side)) continue
      const ways = []
      for (const run of sortedWallRuns(grids[0], side)) {
        const half = floorDiv(run.length, 2)
        const indices = Array.from({ length: run.length }, (_, idx) => idx).toSorted(
          (a, b) => Math.abs(a - half) - Math.abs(b - half) || a - b,
        )
        for (const idx of indices) {
          const [x, z] = run[idx]
          const [mx, mz] = edgeMiddle(x, z, side)
          const bSize = run.length > 1 ? boardSize(grids[0], x, z, side) : 'plate'
          for (const arms of ['arms', 'arms_high']) {
            ways.push([
              makePlacement(`sign_${allRoundSign}_${bSize}`, mx, 0, mz, side, 0, 'top'),
              makePlacement(`${arms}_${bSize}`, mx, 0, mz, side, 0, 'top'),
            ])
          }
        }
      }
      fit.place(ways)
    }
  }

  return placed
}

// Single pure entry point: refuses invalid input with reasons, or assembles placements.
export function planExterior(building, catalog) {
  const refusals = exteriorRefusals(building, catalog)
  if (refusals.length > 0) return { placements: [], refusals }
  return { placements: assembleExterior(building, catalog), refusals: [] }
}
