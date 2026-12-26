// Lists what the game's own houses are built of, for world/town.js to put together on the page.
// Invoked by world/land.py: { buildings, catalog, sets, shades } as JSON on stdin, the page's
// `data.town` on stdout.
//
// The plan of every house comes from planExterior, the same function that draws a visitor's house.
// A part of the kit is written once however often it is used, so the whole town at the game's full
// detail (1/32 m) is smaller than one flat picture of it would be.

import { readFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import { exteriorChoice, planExterior } from './shared/exterior.mjs'

const DOWN = 3 // a face nobody can see from above
// What town.js draws, in this order for every house: walls and all that is not roof, the roof tile by
// tile, the roof as smooth shells, and all else as shells.
const CHUNKS = ['body', 'roof', 'cover', 'hull']

function columns(rows, width) {
  const all = Buffer.alloc(rows.length * width * 2)
  // One column after the other, low bytes before high ones: neighbours are alike, which packs best.
  rows.forEach((row, i) => {
    for (let c = 0; c < width; c++) {
      const v = row[c] & 0xffff
      all[c * 2 * rows.length + i] = v & 255
      all[(c * 2 + 1) * rows.length + i] = v >> 8
    }
  })
  const gz = gzipSync(all, { level: 9 })
  gz.fill(0, 4, 8)
  gz[9] = 3 // the same bytes whichever system packs them
  return gz.toString('base64')
}

function colourOf(cat, look, key, storey, own) {
  let hex, glow
  if (Object.hasOwn(cat.fixed, key)) [hex, glow] = cat.fixed[key]
  else {
    const [slot, shade = ''] = key.split('_')
    const colour = cat.colours[exteriorChoice(cat, look, cat.slots[slot], storey, own)]
    hex = colour.shades[shade]
    glow = colour.glow
  }
  const n = Number.parseInt(hex, 16)
  return [n >> 16, (n >> 8) & 255, n & 255, Math.round((Math.min(glow, 2) / 2) * 255)]
}

function ids() {
  const known = new Map()
  const list = []
  return {
    list,
    of(value, key = JSON.stringify(value)) {
      if (!known.has(key)) known.set(key, list.push(value) - 1)
      return known.get(key)
    },
  }
}

// Two opposite corners of a rectangle of a part, where the part stands: [x, y, z] each.
function cornersOf([face, plane, u, v, w, h], turns, at) {
  const axis = face >> 1
  return [
    [0, 0],
    [w, h],
  ].map(([du, dv]) => {
    const p = [0, 0, 0]
    p[axis] = plane
    p[(axis + 1) % 3] = u + du
    p[(axis + 2) % 3] = v + dv
    for (let q = 0; q < turns; q++) [p[0], p[2]] = [p[2], -p[0]]
    return p.map((n, k) => n + at[k])
  })
}

// The colour a roof has as a whole from above: of what is seen of it, not of what lies under other tiles.
function seenFromAbove(tops) {
  const seen = new Map()
  for (const { corners, colour } of tops) {
    const [[ax, y, az], [bx, , bz]] = corners
    for (let x = Math.min(ax, bx); x < Math.max(ax, bx); x++)
      for (let z = Math.min(az, bz); z < Math.max(az, bz); z++) {
        const i = x * 65536 + z
        if (!(seen.get(i)?.y >= y)) seen.set(i, { y, colour })
      }
  }
  const sum = [0, 0, 0, 0]
  for (const { colour } of seen.values()) colour.forEach((n, k) => (sum[k] += n))
  return sum.map((n) => Math.round(n / seen.size))
}

const { buildings, catalog: cat, sets, shades } = JSON.parse(readFileSync(0, 'utf8'))
const kit = new Map()
for (const { keys, parts } of Object.values(sets))
  for (const [name, raw] of Object.entries(parts)) kit.set(name, { keys, raw })

const palette = ids()
const paints = ids()
const parts = ids()

// A part, with the names of its colours in the order its quads count them.
function partOf(name, raw, stride, names) {
  const used = []
  const quads = []
  for (let i = 0; i < raw.length; i += stride) {
    if (raw[i] === DOWN) continue
    const key = names ? names[raw[i + 6]] : ''
    if (!used.includes(key)) used.push(key)
    quads.push([...raw.slice(i, i + 6), used.indexOf(key)])
  }
  // Like beside like packs better; the order of the quads of a part means nothing.
  quads.sort(
    (a, b) => a[0] - b[0] || a[6] - b[6] || a[4] - b[4] || a[5] - b[5] || a[1] - b[1] || a[2] - b[2] || a[3] - b[3],
  )
  return { quads, used, id: parts.of({ quads, used }, name) }
}

const placed = []
const houses = buildings.map((b) => {
  const look = b.look ?? {}
  const plan = planExterior(
    // Always told, as the game does: a house without a fire has no chimney, where none told would let it choose.
    { use: b.use, place: b.at, storeys: b.storeys, look, fires: b.fires ?? [] },
    cat,
  )
  if (plan.refusals.length)
    throw new Error(`planExterior refuses the house at ${b.at}: ${JSON.stringify(plan.refusals)}`)
  const cover = exteriorChoice(cat, look, 'cover')
  const box = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]
  const chunks = Object.fromEntries(CHUNKS.map((c) => [c, []]))
  const tops = [] // what of the roof looks up

  for (const p of plan.placements) {
    const roof = p.layer === 'roof'
    const full = kit.get(p.part)
    if (full) {
      const part = partOf(p.part, full.raw, 7, full.keys)
      const colours = part.used.map((key) => colourOf(cat, look, key, p.storey, p.own))
      chunks[roof ? 'roof' : 'body'].push([part.id, p.turns, ...p.at, paints.of(colours.map((c) => palette.of(c)))])
      for (const quad of part.quads) {
        const corners = cornersOf(quad, p.turns, p.at)
        for (const corner of corners)
          corner.forEach((n, k) => {
            box[k] = Math.min(box[k], n)
            box[k + 3] = Math.max(box[k + 3], n)
          })
        if (roof && quad[0] === 2) tops.push({ corners, colour: colours[quad[6]] })
      }
    }
    const shell = shades[p.layer === 'roof' && p.part.startsWith(cover) ? p.part.slice(cover.length) : p.part]
    if (shell) {
      const { id } = partOf(`shell ${p.part}`, shell, 6)
      const key = ['roof', 'edge'].includes(p.layer) ? null : p.layer === 'top' ? 'stack' : 'plaster'
      chunks[roof ? 'cover' : 'hull'].push([id, p.turns, ...p.at, key && colourOf(cat, look, key, p.storey, -1)])
    }
  }
  // From afar a roof has the colour its tiles have together, so that it does not change on the way there.
  const tiles = tops.length ? seenFromAbove(tops) : colourOf(cat, look, 'roof', 0, -1)
  for (const row of [...chunks.cover, ...chunks.hull]) row[5] = paints.of([palette.of(row[5] ?? tiles)])
  for (const name of CHUNKS) placed.push(...chunks[name])
  return {
    at: b.at,
    height: b.height,
    box: box.map((n) => n * cat.unit),
    placed: CHUNKS.map((name) => chunks[name].length),
  }
})

process.stdout.write(
  JSON.stringify({
    unit: cat.unit,
    palette: palette.list,
    paints: paints.list,
    parts: parts.list.map((p) => p.quads.length),
    quads: columns(
      parts.list.flatMap((p) => p.quads),
      7,
    ),
    placed: columns(placed, 6),
    buildings: houses,
  }),
)
