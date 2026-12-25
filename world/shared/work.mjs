// A building as a work of its own: independent of the seed, the terrain and the place it stands on.
// The page and the Worker both read works and play records through this file and nothing else.

export const LEGEND = '#wd.bctfr_' // wall, window, door, floor, bed, counter, table, fire, rug, open ground
export const GOALS = 'cbtf' // furniture a visitor can be asked to find
export const USES = ['inn', 'house', 'shop', 'tavern', 'workshop', 'chapel', 'other']
export const LIMITS = {
  size: 16,
  title: 20,
  author: 12,
  note: 80,
  goals: 3,
  path: 600,
  misses: 100,
  ms: 1800000,
  reach: 64,
}
export const MISS_KINDS = 4 // 0 wall, 1 under a roof, 2 blocked, 3 no route
const WALKABLE = '.dr_'
const ID = /^[a-z0-9]{8}$/

const integer = (v, low, high) => Number.isInteger(v) && v >= low && v <= high

const LONE_SURROGATE = /\p{Cs}/u
// More text than this is refused unread, in UTF-16 units. Putting text in its composed form takes time that grows
// with the square of its length for some of it (thousands of combining marks). The longest line there is, 80 code
// points, has at most 640 units with every character written in its parts: four of them, of two units each.
const RAW = 1000
const VISIBLE = /[^\p{White_Space}\p{Default_Ignorable_Code_Point}\p{M}\p{Noncharacter_Code_Point}]/u

// One line, counted in code points; control and formatting characters become spaces. Refused:
// half of a surrogate pair, which UTF-8 cannot carry, and text without one character that shows by
// itself (only fillers, joiners or combining marks). A few symbols are drawn blank although Unicode
// has no property that says so (U+2800, the empty braille cell); those still pass.
export function cleanText(value, max, min = 0) {
  if (typeof value !== 'string' || value.length > RAW || LONE_SURROGATE.test(value)) return null
  const text = value
    .normalize('NFC')
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
  if (text && !VISIBLE.test(text)) return null
  const length = [...text].length
  return length >= min && length <= max ? text : null
}

// Drop empty rows and columns around the building so equal buildings have equal rows.
export function crop(rows) {
  let top = Infinity,
    bottom = -1,
    left = Infinity,
    right = -1
  rows.forEach((row, z) =>
    [...row].forEach((c, x) => {
      if (c === '_') return
      top = Math.min(top, z)
      bottom = Math.max(bottom, z)
      left = Math.min(left, x)
      right = Math.max(right, x)
    }),
  )
  return bottom < 0 ? [] : rows.slice(top, bottom + 1).map((r) => r.slice(left, right + 1))
}

// A quarter turn clockwise, seen from above (north up).
export function rotate(rows) {
  const out = []
  for (let x = 0; x < rows[0].length; x++) {
    let line = ''
    for (let z = rows.length - 1; z >= 0; z--) line += rows[z][x]
    out.push(line)
  }
  return out
}

// Where a visitor can walk, starting on the ground around the building.
// A kind of furniture is reached when a walkable cell beside one of its pieces is.
export function reach(rows) {
  const w = rows[0].length + 2,
    h = rows.length + 2
  const at = (x, z) => (x < 1 || z < 1 || x >= w - 1 || z >= h - 1 ? '_' : rows[z - 1][x - 1])
  const seen = new Uint8Array(w * h),
    queue = [0]
  seen[0] = 1
  const found = new Set()
  for (let j = 0; j < queue.length; j++) {
    const x = queue[j] % w,
      z = (queue[j] - x) / w
    for (const [u, v] of [
      [x + 1, z],
      [x - 1, z],
      [x, z + 1],
      [x, z - 1],
    ]) {
      if (u < 0 || v < 0 || u >= w || v >= h) continue
      const c = at(u, v)
      if (GOALS.includes(c)) found.add(c)
      if (seen[u + v * w] || !WALKABLE.includes(c)) continue
      seen[u + v * w] = 1
      queue.push(u + v * w)
    }
  }
  return { found, open: (x, z) => seen[x + 1 + (z + 1) * w] === 1 }
}

// The goals a visitor cannot walk to. A work is ready for the shelf when this is empty.
export function unreachable(work) {
  const { found } = reach(work.rows)
  return work.goals.filter((g) => !found.has(g))
}

export function parseWork(input) {
  const fail = (error) => ({ error })
  if (!input || typeof input !== 'object' || Array.isArray(input)) return fail('shape')
  if (input.format !== 'goccha.building' || input.version !== 1) return fail('format')
  const title = cleanText(input.title, LIMITS.title, 1)
  const author = cleanText(input.author, LIMITS.author, 1)
  const note = cleanText(input.note ?? '', LIMITS.note)
  if (title === null) return fail('title')
  if (author === null) return fail('author')
  if (note === null) return fail('note')
  if (!USES.includes(input.use)) return fail('use')
  const raw = input.rows
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > LIMITS.size) return fail('rows')
  if (
    !raw.every((r) => typeof r === 'string' && r.length === raw[0].length && r.length >= 1 && r.length <= LIMITS.size)
  )
    return fail('rows')
  if (!raw.every((r) => [...r].every((c) => LEGEND.includes(c)))) return fail('rows')
  const rows = crop(raw)
  if (!rows.length) return fail('rows')
  const goals = input.goals
  if (!Array.isArray(goals) || goals.length < 1 || goals.length > LIMITS.goals) return fail('goals')
  if (!goals.every((g, i) => typeof g === 'string' && g.length === 1 && GOALS.includes(g) && goals.indexOf(g) === i))
    return fail('goals')
  if (!goals.every((g) => rows.some((r) => r.includes(g)))) return fail('goals')
  const parent = input.parent ?? null
  if (parent !== null && !(typeof parent === 'string' && ID.test(parent))) return fail('parent')
  return {
    work: {
      format: 'goccha.building',
      version: 1,
      title,
      author,
      use: input.use,
      note,
      rows,
      goals: [...goals],
      parent,
    },
  }
}

// One visit: the cells walked and the taps that failed, in the building's own frame
// (column, row, milliseconds since the start), so the record fits wherever the work stands.
export function parsePlay(input, work) {
  const fail = (error) => ({ error })
  if (!input || typeof input !== 'object' || Array.isArray(input) || input.v !== 1) return fail('shape')
  if (typeof input.cleared !== 'boolean' || typeof input.touch !== 'boolean') return fail('shape')
  if (!integer(input.ms, 0, LIMITS.ms)) return fail('ms')
  const far = LIMITS.reach
  const steps = (list, max, extra) =>
    Array.isArray(list) &&
    list.length <= max &&
    list.every(
      (p, i) =>
        Array.isArray(p) &&
        p.length === (extra ? 4 : 3) &&
        integer(p[0], -far, far + LIMITS.size) &&
        integer(p[1], -far, far + LIMITS.size) &&
        integer(p[2], 0, input.ms) &&
        (i === 0 || p[2] >= list[i - 1][2]) &&
        (!extra || integer(p[3], 0, MISS_KINDS - 1)),
    )
  if (!steps(input.path, LIMITS.path, false) || input.path.length < 1) return fail('path')
  if (!steps(input.misses, LIMITS.misses, true)) return fail('misses')
  const goals = input.goals
  if (!Array.isArray(goals) || goals.length > work.goals.length) return fail('goals')
  if (!goals.every((t, i) => integer(t, 0, input.ms) && (i === 0 || t >= goals[i - 1]))) return fail('goals')
  if (input.cleared !== (goals.length === work.goals.length)) return fail('goals')
  return {
    play: {
      v: 1,
      cleared: input.cleared,
      touch: input.touch,
      ms: input.ms,
      goals: [...goals],
      path: input.path.map((p) => [...p]),
      misses: input.misses.map((p) => [...p]),
    },
  }
}
