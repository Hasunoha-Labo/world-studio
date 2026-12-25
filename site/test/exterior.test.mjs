// The game's exterior calculation (world/shared/exterior.mjs): judged against every entry of the game's
// own plans.json (plans, looks and damaged), boundary/rule checks for every public and subtle rule,
// `undefined` vs `null` handling, frozen exports, classic-script execution in an empty global scope, and seeded invariants.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, test } from 'node:test'
import vm from 'node:vm'
import {
  EXTERIOR_SIDES,
  assembleExterior,
  exteriorChoice,
  exteriorLook,
  exteriorPick,
  exteriorRefusals,
  planExterior,
} from '../../world/shared/exterior.mjs'
import { random } from './samples.mjs'

const SEED = Number(process.env.SEED ?? Math.floor(Math.random() * 1e9))
const KIT_DIR = fileURLToPath(new URL('../../world/kit/', import.meta.url))
const EXTERIOR_MJS = fileURLToPath(new URL('../../world/shared/exterior.mjs', import.meta.url))

const exteriorKit = JSON.parse(readFileSync(KIT_DIR + 'exterior.json', 'utf8'))
const plansKit = JSON.parse(readFileSync(KIT_DIR + 'exterior-plans.json', 'utf8'))
const catalog = exteriorKit.catalog

const knownParts = new Set(Object.values(catalog.sets).flatMap((set) => set.parts))
const knownLayers = new Set(Object.keys(catalog.layers))
const tradeNames = Object.keys(catalog.trades)

function digestPlacements(placements) {
  const lines = placements
    .map((p) => `${p.part} ${p.at[0]} ${p.at[1]} ${p.at[2]} ${p.turns} ${p.storey} ${p.layer} ${p.own}`)
    .toSorted()
  return createHash('sha256').update(lines.join('\n')).digest('hex')
}

function decodeSpecial(value) {
  if (Array.isArray(value)) return value.map(decodeSpecial)
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, decodeSpecial(v)]))
  }
  if (value === '@nan') return Number.NaN
  if (value === '@inf') return Number.POSITIVE_INFINITY
  if (value === '@-inf') return Number.NEGATIVE_INFINITY
  return value
}

function makeRows(r, cells) {
  let maxX = 0
  let maxZ = 0
  for (const [x, z] of cells) {
    if (x > maxX) maxX = x
    if (z > maxZ) maxZ = z
  }
  const set = new Set(cells.map(([x, z]) => `${x},${z}`))
  const rows = []
  for (let z = 0; z <= maxZ; z++) {
    let line = ''
    for (let x = 0; x <= maxX; x++) {
      if (!set.has(`${x},${z}`)) line += '_'
      else if (r.chance(0.18)) line += 'd'
      else if (r.chance(0.45)) line += 'w'
      else line += r.chance(0.8) ? '#' : '.'
    }
    rows.push(line)
  }
  return rows
}

function randomOutline(r, kind) {
  const cells = []
  if (kind === 0) {
    const w = 1 + r.below(16)
    const h = 1 + r.below(16)
    for (let x = 0; x < w; x++) for (let z = 0; z < h; z++) cells.push([x, z])
  } else if (kind === 1) {
    const w = 3 + r.below(12)
    const h = 3 + r.below(12)
    const aw = 1 + r.below(w - 1)
    const ah = 1 + r.below(h - 1)
    for (let x = 0; x < w; x++) {
      for (let z = 0; z < h; z++) {
        if (x < aw || z < ah) cells.push([x, z])
      }
    }
  } else if (kind === 2) {
    const w = 4 + r.below(11)
    const h = 4 + r.below(11)
    const hx0 = 1 + r.below(w - 2)
    const hz0 = 1 + r.below(h - 2)
    const hx1 = hx0 + 1 + r.below(Math.max(1, w - 1 - hx0))
    const hz1 = hz0 + 1 + r.below(Math.max(1, h - 1 - hz0))
    for (let x = 0; x < w; x++) {
      for (let z = 0; z < h; z++) {
        if (x < hx0 || x >= hx1 || z < hz0 || z >= hz1) cells.push([x, z])
      }
    }
  } else {
    const w = 3 + r.below(12)
    const h = 3 + r.below(12)
    const mx = 1 + r.below(w - 2)
    const mz = 1 + r.below(h - 2)
    const seen = new Set()
    for (let x = 0; x < w; x++) {
      seen.add(`${x},${mz}`)
      cells.push([x, mz])
    }
    for (let z = 0; z < h; z++) {
      if (!seen.has(`${mx},${z}`)) cells.push([mx, z])
    }
  }
  return cells
}

describe('the game’s own expected answers (plans.json)', () => {
  test('every entry of plans agrees in refusal check, placement count and sha256', () => {
    assert.ok(plansKit.plans.length >= 105)
    for (let i = 0; i < plansKit.plans.length; i++) {
      const [building, expectedCount, expectedSha] = plansKit.plans[i]
      const { placements, refusals } = planExterior(building, catalog)
      assert.deepEqual(refusals, [], `plans[${i}] was refused`)
      assert.equal(placements.length, expectedCount, `plans[${i}] count`)
      assert.equal(digestPlacements(placements), expectedSha, `plans[${i}] sha256`)
    }
  })

  test('every entry of looks agrees, shares no mutable state, and rejects unknown uses', () => {
    assert.ok(plansKit.looks.length >= 40)
    for (let i = 0; i < plansKit.looks.length; i++) {
      const [use, seed, expectedLook] = plansKit.looks[i]
      const first = exteriorLook(use, seed, catalog)
      assert.deepEqual(first, expectedLook, `looks[${i}] (${use}, ${seed})`)
      for (const value of Object.values(first)) {
        if (Array.isArray(value)) value.push('mutated')
      }
      first.form = 'mutated'
      assert.deepEqual(exteriorLook(use, seed, catalog), expectedLook, `looks[${i}] shared state`)
    }
    assert.throws(() => exteriorLook('spaceship', 0, catalog), RangeError)
  })

  test('every entry of damaged agrees in exact refusal words and in sha256 where accepted', () => {
    assert.ok(plansKit.damaged.length >= 507)
    let refusedCount = 0
    let acceptedCount = 0
    for (let i = 0; i < plansKit.damaged.length; i++) {
      const [rawBuilding, expectedReasons, expectedSha] = plansKit.damaged[i]
      const building = decodeSpecial(rawBuilding)
      const { placements, refusals } = planExterior(building, catalog)
      assert.deepEqual(refusals, expectedReasons, `damaged[${i}] reasons`)
      if (expectedReasons.length === 0) {
        assert.equal(digestPlacements(placements), expectedSha, `damaged[${i}] sha256`)
        acceptedCount++
      } else {
        assert.deepEqual(placements, [])
        refusedCount++
      }
    }
    assert.ok(refusedCount > 300 && acceptedCount > 20)
    for (const bad of [null, undefined, [], '###', 42]) {
      assert.deepEqual(exteriorRefusals(bad, catalog), ['storeys is not a list'])
    }
  })
})

describe('undefined vs null, boundary rules, and isolated exterior rules', () => {
  test('undefined optional fields count as absent while null is still refused in the game’s words', () => {
    const base = { storeys: [{ rows: ['#w#', 'w.w', '#d#'] }] }
    const expected = planExterior(base, catalog)
    assert.deepEqual(expected.refusals, [])
    assert.ok(expected.placements.length > 100)

    const withUndefined = {
      storeys: base.storeys,
      fires: undefined,
      beside: undefined,
      look: {
        cover: undefined,
        walls: undefined,
        own: [
          {
            storey: 0,
            at: [1, 0],
            side: undefined,
            shutters: undefined,
            chimney: undefined,
          },
        ],
      },
    }
    const omittedOwnKeys = planExterior({ storeys: base.storeys, look: { own: [{ storey: 0, at: [1, 0] }] } }, catalog)
    assert.deepEqual(planExterior(withUndefined, catalog), omittedOwnKeys)
    assert.deepEqual(assembleExterior(withUndefined, catalog), omittedOwnKeys.placements)
    assert.deepEqual(
      planExterior({ storeys: base.storeys, look: undefined, fires: undefined, beside: undefined }, catalog),
      expected,
    )
    assert.deepEqual(
      assembleExterior({ storeys: base.storeys, look: undefined, fires: undefined, beside: undefined }, catalog),
      expected.placements,
    )
    assert.deepEqual(planExterior({ storeys: base.storeys, look: { own: undefined } }, catalog), expected)

    // `null` in any of those positions must still be refused with the game's exact words.
    assert.deepEqual(exteriorRefusals({ storeys: base.storeys, fires: null }, catalog), [
      'fires is not a list of cells',
    ])
    assert.deepEqual(exteriorRefusals({ storeys: base.storeys, beside: null }, catalog), [
      'beside is not a list of cells',
    ])
    assert.deepEqual(exteriorRefusals({ storeys: base.storeys, look: null }, catalog), ['look is not a set of choices'])
    assert.deepEqual(exteriorRefusals({ storeys: base.storeys, look: { own: null } }, catalog), [
      'look.own is not a list',
    ])
    assert.deepEqual(exteriorRefusals({ storeys: base.storeys, look: { cover: null } }, catalog), [
      'look.cover: this cannot be left out',
    ])
    assert.deepEqual(
      exteriorRefusals({ storeys: base.storeys, look: { own: [{ storey: 0, at: [1, 0], side: null }] } }, catalog),
      ['look.own 0 names no place'],
    )
  })

  test('exteriorChoice honours storey and own clashes, and exteriorPick handles finite and non-finite seeds', () => {
    const look = {
      windows: ['square', 'wide'],
      shutters: 'louvre',
      own: [{ storey: 1, at: [1, 0], windows: 'square', shutters: 'heart' }],
    }
    assert.equal(exteriorChoice(catalog, look, 'shutters', 0, -1), 'louvre')
    // On storey 1, `wide` windows hide `shutters`, except on `own` 0 where `windows` is overridden back to `square`.
    assert.equal(exteriorChoice(catalog, look, 'shutters', 1, -1), null)
    assert.equal(exteriorChoice(catalog, look, 'shutters', 1, 0), 'heart')
    assert.equal(exteriorChoice(catalog, undefined, 'cover'), catalog.look.cover.default)

    assert.throws(() => exteriorChoice(catalog, look, 'no_such_field'), RangeError)
    assert.throws(() => exteriorChoice(catalog, { walls: [] }, 'walls'), RangeError)
    assert.throws(() => exteriorChoice(catalog, null, 'cover'), TypeError)

    assert.equal(exteriorPick(2 ** 40 + 5, 0, 11), exteriorPick(5, 0, 11))
    assert.equal(exteriorPick(-1, 2, 7), exteriorPick(0xffffffff, 2, 7))
    assert.ok(Number.isInteger(exteriorPick(Number.NaN, 0, 4)))
  })

  test('beside and fires bounds match catalog.rules.largest exactly', () => {
    const { largest } = catalog.rules
    const hut = { storeys: [{ rows: ['#'] }] }
    assert.deepEqual(exteriorRefusals({ ...hut, beside: [[-largest, 2 * largest]] }, catalog), [])
    assert.deepEqual(exteriorRefusals({ ...hut, beside: [[-largest - 1, 0]] }, catalog), [
      'beside is not a list of cells',
    ])
    assert.deepEqual(exteriorRefusals({ ...hut, beside: [[0, 2 * largest + 1]] }, catalog), [
      'beside is not a list of cells',
    ])

    assert.deepEqual(exteriorRefusals({ ...hut, fires: [[0, largest - 1]] }, catalog), [])
    assert.deepEqual(exteriorRefusals({ ...hut, fires: [[-1, 0]] }, catalog), ['fires is not a list of cells'])
    assert.deepEqual(exteriorRefusals({ ...hut, fires: [[0, largest]] }, catalog), ['fires is not a list of cells'])
  })

  test('round signs, spire cell limit, hoist gable orientation, and corner-door shared signs obey the reference rules', () => {
    // 1. `_all_round`: a 1-cell doorless outer wall takes `plate`, while a 2-cell straight doorless wall takes `board`.
    const round1x2 = planExterior(
      { storeys: [{ rows: ['#', 'd'] }], look: { sign: 'key', sign_hang: 'round' } },
      catalog,
    )
    const northSigns1x2 = round1x2.placements.filter((p) => p.part.startsWith('sign_key_') && p.turns === 2)
    assert.deepEqual(
      northSigns1x2.map((p) => p.part),
      ['sign_key_plate'],
    )
    const round2x2 = planExterior(
      { storeys: [{ rows: ['##', '#d'] }], look: { sign: 'key', sign_hang: 'round' } },
      catalog,
    )
    const northSigns2x2 = round2x2.placements.filter((p) => p.part.startsWith('sign_key_') && p.turns === 2)
    assert.deepEqual(
      northSigns2x2.map((p) => p.part),
      ['sign_key_board'],
    )

    // 2. `spire_cells`: an upper storey of `spire_cells` (9) cells takes the hipped spire; `spire_cells + 1` (10) keeps its gable.
    const base5x5 = { rows: ['#####', '#####', '#####', '#####', '#####'] }
    const spireLook = { form: 'gable', slope: 'low', spire: 'sharp' }
    const atLimit = planExterior({ storeys: [base5x5, { rows: ['###', '###', '###'] }], look: spireLook }, catalog)
    const overLimit = planExterior({ storeys: [base5x5, { rows: ['#####', '#####'] }], look: spireLook }, catalog)
    assert.equal(
      atLimit.placements.some((p) => p.storey === 1 && p.part.startsWith('gable_')),
      false,
    )
    assert.equal(
      overLimit.placements.some((p) => p.storey === 1 && p.part.startsWith('gable_')),
      true,
    )

    // 3. `attic: 'hoist'` + `hoists: 'door'` turns a square roof's ridge so the hoist stands over the door.
    const squareSouthDoor = [{ rows: ['###', '###', '#d#'] }]
    const hoistOverDoor = planExterior(
      { storeys: squareSouthDoor, look: { form: 'gable', ridge_way: 'wide', attic: 'hoist', hoists: 'door' } },
      catalog,
    )
    const hoistAny = planExterior(
      { storeys: squareSouthDoor, look: { form: 'gable', ridge_way: 'wide', attic: 'hoist', hoists: 'any' } },
      catalog,
    )
    assert.deepEqual(
      hoistOverDoor.placements.filter((p) => p.part === 'attic_hoist').map((p) => p.turns),
      [0],
    )
    assert.deepEqual(
      hoistAny.placements
        .filter((p) => p.part === 'attic_hoist')
        .map((p) => p.turns)
        .toSorted(),
      [1, 3],
    )

    // 4. `_round_the_corner`: an `own` entry without `side` on a corner door cell shares one sign; with `side` it does not.
    const cornerDoorRows = [{ rows: ['###', '#.#', 'd##'] }]
    const sharedCorner = planExterior(
      {
        storeys: cornerDoorRows,
        look: { sign: 'key', sign_hang: 'board', own: [{ storey: 0, at: [0, 2], sign: 'mug' }] },
      },
      catalog,
    )
    const splitCorner = planExterior(
      {
        storeys: cornerDoorRows,
        look: { sign: 'key', sign_hang: 'board', own: [{ storey: 0, at: [0, 2], side: 'south', sign: 'mug' }] },
      },
      catalog,
    )
    assert.equal(sharedCorner.placements.filter((p) => p.part.startsWith('sign_')).length, 1)
    assert.equal(splitCorner.placements.filter((p) => p.part.startsWith('sign_')).length, 2)

    // 5. `_in_the_gable`: an attic hoist reserves free space down to the ground (`-at[1]`), blocking the flower sill below.
    const hoistBuilding = {
      storeys: [{ rows: ['#w#', '#.#', '#d#'] }],
      look: {
        form: 'gable',
        slope: 'steep',
        ridge_way: 'deep',
        dormer_every: 'one',
        attic: 'hoist',
        hoists: 'any',
        shutters: 'louvre',
        sill: 'flowers',
        sign: 'mug',
        sign_hang: 'board',
      },
    }
    const hoistResult = planExterior(hoistBuilding, catalog)
    assert.deepEqual(hoistResult.refusals, [])
    assert.equal(hoistResult.placements.length, 203)
    assert.equal(
      digestPlacements(hoistResult.placements),
      'c104ddfd416f65852faa10fa8006f067e2f44d5fa9e0bd6ac9768a0b2cb165bb',
    )
    assert.deepEqual(
      hoistResult.placements.filter((p) => p.part.startsWith('sill_')),
      [],
    )

    // 6. `_dormer_ways`: adjacent windows closer than `rules.apart` on a 10-cell wall take one dormer, not two.
    const dormerPairBuilding = {
      storeys: [{ rows: ['####ww####', '#........#', '#........#', '#........#', '####d#####'] }],
      look: { form: 'gable', slope: 'mid', dormer: 'gabled', dormer_every: 'one' },
    }
    const dormerResult = planExterior(dormerPairBuilding, catalog)
    assert.deepEqual(dormerResult.refusals, [])
    assert.equal(dormerResult.placements.length, 586)
    assert.equal(
      digestPlacements(dormerResult.placements),
      'f6171c2b9cf676720bbc62d5b5b4c88ccb2732f59700757ff7120712feb18f67',
    )
    assert.deepEqual(
      dormerResult.placements.filter((p) => p.part.startsWith('dormer_') && p.turns === 2).map((p) => p.at),
      [[160, 40, 0]],
    )
  })
})

describe('seeded buildings, frozen exports, and module hygiene', () => {
  test('generated 1–3 storey buildings with wings, holes, single-window overrides and fires place valid parts deterministically', () => {
    const r = random(SEED)
    const windowChoices = Object.keys(catalog.choices.windows)
    const shutterChoices = Object.keys(catalog.choices.shutters)
    const stackChoices = Object.keys(catalog.choices.stacks)

    for (let i = 0; i < 160; i++) {
      let cells = randomOutline(r, i % 4)
      const storeyCount = 1 + (i % 3)
      const storeys = [{ rows: makeRows(r, cells) }]
      for (let k = 1; k < storeyCount; k++) {
        const sub = cells.filter(() => r.chance(0.75))
        cells = sub.length > 0 ? sub : [cells[0]]
        storeys.push({ rows: makeRows(r, cells) })
      }

      const look = exteriorLook(r.pick(tradeNames), r.below(1 << 30), catalog)
      const [wx, wz] = randomOutline(r, 0)[0]
      look.own = [
        {
          storey: 0,
          at: [Math.min(wx, 15), Math.min(wz, 15)],
          side: r.pick(EXTERIOR_SIDES),
          windows: r.pick(windowChoices),
          shutters: r.chance(0.3) ? null : r.pick(shutterChoices),
        },
        {
          chimney: 0,
          stack: r.pick(stackChoices),
        },
      ]

      const building = { storeys, look }
      if (i % 5 === 0) {
        building.fires = []
      } else if (i % 3 === 0) {
        building.fires = Array.from({ length: 1 + r.below(4) }, () => [r.below(4), r.below(4)])
      }

      const snapshot = structuredClone(building)
      const first = planExterior(building, catalog)
      assert.deepEqual(first.refusals, [], `SEED=${SEED} case ${i}: ${first.refusals}`)
      assert.deepEqual(building, snapshot, `SEED=${SEED} case ${i} mutated input`)
      assert.deepEqual(
        assembleExterior(building, catalog),
        first.placements,
        `SEED=${SEED} case ${i} non-deterministic`,
      )

      if (Array.isArray(building.fires) && building.fires.length === 0) {
        assert.equal(
          first.placements.some((p) => p.part.startsWith('stack_')),
          false,
          `SEED=${SEED} case ${i} placed chimney with fires=[]`,
        )
      }

      for (const p of first.placements) {
        assert.ok(knownParts.has(p.part), `SEED=${SEED} unknown part ${p.part}`)
        assert.ok(knownLayers.has(p.layer), `SEED=${SEED} unknown layer ${p.layer}`)
        assert.ok(Number.isInteger(p.turns) && p.turns >= 0 && p.turns < 4)
        assert.ok(Number.isInteger(p.storey) && p.storey >= 0 && p.storey < storeyCount)
        assert.ok(p.own === -1 || (p.own >= 0 && p.own < look.own.length))
        for (const coord of p.at) {
          assert.ok(Number.isInteger(coord) && !Object.is(coord, -0))
        }
      }
    }
  })

  test('exported lists are frozen and the module runs in an empty global scope as a classic script once export is removed', () => {
    assert.equal(Object.isFrozen(EXTERIOR_SIDES), true)
    assert.throws(() => {
      EXTERIOR_SIDES[0] = 'up'
    }, TypeError)

    const inlined = readFileSync(EXTERIOR_MJS, 'utf8').replace(/^export /gm, '')
    const sandbox = vm.createContext(Object.create(null))
    const api = vm.runInContext(
      `'use strict';\n${inlined}\n({ EXTERIOR_SIDES, assembleExterior, exteriorChoice, exteriorLook, exteriorPick, exteriorRefusals, planExterior })`,
      sandbox,
      { filename: 'exterior.mjs' },
    )
    assert.equal(Object.isFrozen(api.EXTERIOR_SIDES), true)

    const [building, expectedCount, expectedSha] = plansKit.plans[0]
    const planOut = structuredClone(api.planExterior(building, catalog))
    assert.deepEqual(planOut.refusals, [])
    assert.equal(planOut.placements.length, expectedCount)
    assert.equal(digestPlacements(planOut.placements), expectedSha)

    const [use, seed, expectedLook] = plansKit.looks[0]
    assert.deepEqual(structuredClone(api.exteriorLook(use, seed, catalog)), expectedLook)
    assert.deepEqual(structuredClone(api.exteriorRefusals(null, catalog)), ['storeys is not a list'])
  })
})
