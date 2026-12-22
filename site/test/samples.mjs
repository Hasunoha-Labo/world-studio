// Generated works and play records: valid ones, and ones broken at random. What is right about them is
// asked of world/shared/work.mjs, never written down here.
import { GOALS, LEGEND, LIMITS, USES } from '../../world/shared/work.mjs'

export function random(seed) {
  let state = seed
  const next = () => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  const below = (n) => Math.floor(next() * n)
  return { below, pick: (list) => list[below(list.length)], chance: (p) => next() < p }
}

const LETTERS = ['宿', 'の', 'が', 'か\u3099', 'a', 'Z', ' ', '"', '\\', "'", '<', '\u0000', '\n', '\u200b', '🏠']
// Refused by the shared rule, so only now and then.
const UNFIT = ['\ud800', '\udc00', '塔\udbff宿', '\u3164', '\u115f\u1160', '\ufe0f', '\u0301']
const text = (r, max) =>
  r.chance(0.05) ? r.pick(UNFIT) : '塔' + Array.from({ length: r.below(max) }, () => r.pick(LETTERS)).join('')

// Any text at all, by code point: from a few everyday blocks or from the whole of Unicode, halves of
// surrogate pairs and code points without a meaning included.
export const anyText = (r, max) =>
  String.fromCodePoint(
    ...Array.from({ length: 1 + r.below(max) }, () =>
      r.chance(0.5) ? r.below(r.pick([0x80, 0x3100, 0x10000])) : r.below(0x110000),
    ),
  )

// A walled room with a door, furniture inside, and now and then more walls in the way.
export function work(r, more = {}) {
  const w = 4 + r.below(LIMITS.size - 3)
  const h = 4 + r.below(LIMITS.size - 3)
  const cells = Array.from({ length: h }, (_z, z) =>
    Array.from({ length: w }, (_x, x) => (x === 0 || z === 0 || x === w - 1 || z === h - 1 ? '#' : '.')),
  )
  cells[h - 1][1 + r.below(w - 2)] = 'd'
  const inside = () => [1 + r.below(h - 2), 1 + r.below(w - 2)]
  for (let i = r.below(12); i > 0; i--) {
    const [z, x] = inside()
    cells[z][x] = r.pick([...LEGEND])
  }
  const [z, x] = inside()
  cells[z][x] = r.pick([...GOALS])
  const present = [...GOALS].filter((g) => cells.some((row) => row.includes(g)))
  return {
    format: 'goccha.building',
    version: 1,
    title: text(r, 12),
    author: text(r, 8),
    use: r.pick(USES),
    note: r.chance(0.5) ? text(r, 40) : '',
    rows: cells.map((row) => row.join('')),
    goals: present.slice(0, 1 + r.below(LIMITS.goals)),
    ...more,
  }
}

// One that is certainly accepted, for tests about something else.
export const plain = (more = {}) => ({
  format: 'goccha.building',
  version: 1,
  title: '灯台の宿',
  author: 'みなと',
  use: 'inn',
  note: '',
  rows: ['####', '#bt#', '#..#', '#d##'],
  goals: ['b', 't'],
  ...more,
})

export function play(r, { goals }) {
  const ms = 1 + r.below(LIMITS.ms)
  const times = (n) => Array.from({ length: n }, () => r.below(ms + 1)).toSorted((a, b) => a - b)
  const cell = () => r.below(2 * LIMITS.reach) - LIMITS.reach
  const reached = r.chance(0.5) ? goals.length : r.below(goals.length)
  return {
    v: 1,
    cleared: reached === goals.length,
    touch: r.chance(0.5),
    ms,
    goals: times(reached),
    path: times(1 + r.below(40)).map((t) => [cell(), cell(), t]),
    misses: times(r.below(10)).map((t) => [cell(), cell(), t, r.below(4)]),
  }
}

const JUNK = [null, true, -1, 0.5, 1e9, '', 'x', 'あ'.repeat(200), [], [[]], {}, ['####'], [1, 2, 3], '../../etc']

// Drops, replaces or lengthens one field.
export function broken(r, sample) {
  const copy = structuredClone(sample)
  const field = r.pick(Object.keys(copy))
  if (r.chance(0.3)) delete copy[field]
  else if (Array.isArray(copy[field]) && r.chance(0.5)) copy[field].push(...copy[field], r.pick(JUNK))
  else copy[field] = r.pick(JUNK)
  return copy
}
