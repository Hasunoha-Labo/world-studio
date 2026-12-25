// Pure calculations for buildings in the game's shape (world/shared/building.mjs):
// walls (against wall-plans.json), places and validation (against site/test/building-answers.json and studio
// additions), afterChange updates, quarter turns, reachability, worst-case request bytes against
// site/limits.mjs, and classic-script inlining.

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

import { BODY_BYTES } from '../limits.mjs'
import {
  BUILDING_FACINGS,
  BUILDING_USES,
  MAX_BUILDING_SIDE,
  MAX_BUILDING_STOREYS,
  WORK_BODY_BYTES,
  afterChange,
  buildingMaxSide,
  buildingRequestBytes,
  checkBuilding,
  goalMatchesPiece,
  pieceCells,
  placeRefusal,
  reachBuilding,
  readStoreysWalls,
  readWalls,
  thingBox,
  turnBuilding,
  validTurns,
} from '../../world/shared/building.mjs'
import { LIMITS, cleanText } from '../../world/shared/work.mjs'

const KIT_DIR = fileURLToPath(new URL('../../world/kit/', import.meta.url))
const SHARED_DIR = fileURLToPath(new URL('../../world/shared/', import.meta.url))
const LOCK_FILE = fileURLToPath(new URL('../../world/game.lock.json', import.meta.url))
const ANSWERS_FILE = fileURLToPath(new URL('./building-answers.json', import.meta.url))

const furnitureKit = JSON.parse(readFileSync(join(KIT_DIR, 'furniture.json'), 'utf8'))
const exteriorKit = JSON.parse(readFileSync(join(KIT_DIR, 'exterior.json'), 'utf8'))
const wallPlansKit = JSON.parse(readFileSync(join(KIT_DIR, 'wall-plans.json'), 'utf8'))
const buildingAnswers = JSON.parse(readFileSync(ANSWERS_FILE, 'utf8'))
const lockData = JSON.parse(readFileSync(LOCK_FILE, 'utf8'))

const catalog = { furniture: furnitureKit.catalog, exterior: exteriorKit.catalog }
const piecesById = new Map(furnitureKit.catalog.pieces.map((p) => [p.id, p]))

describe('walls (readWalls and readStoreysWalls)', () => {
  test('agrees on every sample of the game (wall-plans.json), including edges, standable cells, crossings and refusals', () => {
    const entries = Object.entries(wallPlansKit.plans)
    assert.ok(entries.length >= 25)
    for (const [name, sample] of entries) {
      const storeysRows = sample.storeys.map((s) => s.rows)
      const got = readStoreysWalls(storeysRows)
      if (sample.refused) {
        assert.equal(got.ok, false, `${name}: expected refusal ${sample.refused}`)
        assert.equal(got.refused, sample.refused, `${name}: refusal code`)
        assert.deepEqual(got.at, sample.at, `${name}: refusal cell`)
      } else {
        assert.equal(got.ok, true, `${name}: unexpected refusal ${JSON.stringify(got)}`)
        assert.equal(got.storeys.length, sample.storeys.length)
        for (let i = 0; i < sample.storeys.length; i++) {
          const exp = sample.storeys[i]
          const st = got.storeys[i]
          assert.deepEqual(st.north, exp.north, `${name} storey ${i} north`)
          assert.deepEqual(st.west, exp.west, `${name} storey ${i} west`)
          assert.deepEqual(st.solid, exp.solid, `${name} storey ${i} solid`)

          for (let z = 0; z < st.depth; z++) {
            for (let x = 0; x < st.width; x++) {
              assert.equal(st.isSolid(x, z), exp.solid[z][x] === '#', `${name} isSolid(${x},${z})`)
              assert.equal(st.standable(x, z), st.covers(x, z) && !st.isSolid(x, z))
              const toWord = (ch) => (ch === '#' ? 'wall' : ch === 'w' ? 'window' : ch === 'd' ? 'door' : null)
              assert.equal(st.edge(x, z, 'north'), toWord(exp.north[z][x]))
              assert.equal(st.edge(x, z, 'south'), toWord(exp.north[z + 1][x]))
              assert.equal(st.edge(x, z, 'west'), toWord(exp.west[z][x]))
              assert.equal(st.edge(x, z, 'east'), toWord(exp.west[z][x + 1]))
              if (x + 1 < st.width) {
                const face = exp.west[z][x + 1]
                assert.equal(st.between(x, z, x + 1, z), toWord(face))
                const expectedCross = !st.isSolid(x, z) && !st.isSolid(x + 1, z) && (face === '.' || face === 'd')
                assert.equal(st.canCross(x, z, x + 1, z), expectedCross)
              }
            }
          }
        }
      }
    }
  })

  test('checks marks in code points before size, allows trailing outside, and refuses strict legacy marks', () => {
    const markPastSize = readWalls([`${'#'.repeat(16)}😀`])
    assert.equal(markPastSize.ok, false)
    assert.equal(markPastSize.refused, 'plan_mark')
    assert.deepEqual(markPastSize.at, [16, 0])

    const emojiCol = readWalls(['###😀'])
    assert.equal(emojiCol.refused, 'plan_mark')
    assert.deepEqual(emojiCol.at, [3, 0])

    const trailingOutside = readWalls([`###${'_'.repeat(20)}`, `#.#${'_'.repeat(20)}`, `###${'_'.repeat(20)}`], {
      strictMarks: true,
    })
    assert.equal(trailingOutside.ok, true)

    assert.equal(readWalls(['###', '#b#', '###']).ok, true)
    assert.equal(readWalls(['###', '#b#', '###'], { strictMarks: true }).refused, 'plan_mark')
    assert.equal(readStoreysWalls([]).refused, 'building_empty')
    assert.equal(readStoreysWalls([['###'], ['###'], ['###'], ['###']]).refused, 'building_size')
  })
})

describe('places and building validation (pieceCells, thingBox, placeRefusal, checkBuilding)', () => {
  test('matches every game building-answers.json case without letting through any game refusal', () => {
    assert.match(buildingAnswers.commit, /^[0-9a-f]{40}$/)
    assert.equal(buildingAnswers.commit, lockData.commit)
    assert.ok(buildingAnswers.cases.length >= 40)
    for (const c of buildingAnswers.cases) {
      const got = checkBuilding(c.building, catalog)
      if (!c.answer.ok) {
        assert.equal(got.ok, false, `${c.name}: must not accept what game refused (${c.answer.refused})`)
        assert.equal(got.refused, c.answer.refused, `${c.name}: refusal code`)
        assert.deepEqual(got.at, c.answer.at, `${c.name}: refusal land cell`)
      } else {
        assert.equal(got.ok, true, `${c.name}: expected ok, got ${JSON.stringify(got)}`)
      }
    }
  })

  test('computes multi-cell footprints and 3D boxes across facings and mount types', () => {
    const doubleBed = piecesById.get('double_bed')
    assert.deepEqual(pieceCells(doubleBed, [2, 2], 'south'), [
      [2, 2],
      [3, 2],
    ])
    assert.deepEqual(pieceCells(doubleBed, [2, 2], 'east'), [
      [2, 2],
      [2, 1],
    ])
    assert.deepEqual(pieceCells(doubleBed, [2, 2], 'north'), [
      [2, 2],
      [1, 2],
    ])
    assert.deepEqual(pieceCells(doubleBed, [2, 2], 'west'), [
      [2, 2],
      [2, 3],
    ])

    const lantern = piecesById.get('wall_lantern')
    const eastBox = thingBox(lantern, [0, 1], 'east')
    assert.ok(eastBox[0] < 0.3, 'wall mount shifts back toward west wall when facing east')
    const lamp = piecesById.get('candle_ring')
    const ceilBox = thingBox(lamp, [2, 2], 'south')
    assert.ok(ceilBox[4] > 1.0, 'ceiling mount hangs from storey clear height')
  })

  test('enforces all studio placement rules: second cells, inner walls, solid cells, wall mounts, tabletops, ceiling height, and stairs', () => {
    const twoStorey = {
      at: [0, 0],
      use: 'inn',
      storeys: [
        { rows: ['##w###', '#....#', 'w....w', '#....#', '#d####'], things: [] },
        { rows: ['######', '#....#', '#....#', '#....#', '######'], things: [] },
      ],
      stairs: [],
    }

    // Second cell outside floor & straddling an inner wall.
    assert.equal(
      placeRefusal(twoStorey, { piece: 'double_bed', at: [5, 2], facing: 'south', storey: 0 }, catalog)?.refused,
      'outside_floor',
    )
    const splitHall = {
      at: [0, 0],
      use: 'house',
      storeys: [{ rows: ['######', '#.#..#', '#.#..#', '#.d..#', '######'], things: [] }],
    }
    assert.equal(
      placeRefusal(splitHall, { piece: 'double_bed', at: [1, 1], facing: 'south', storey: 0 }, catalog)?.refused,
      'across_wall',
    )

    // Wall pieces: wall vs window vs door vs curtain vs bare floor.
    assert.equal(
      placeRefusal(twoStorey, { piece: 'wall_lantern', at: [2, 2], facing: 'south', storey: 0 }, catalog)?.refused,
      'needs_wall',
    )
    assert.equal(
      placeRefusal(twoStorey, { piece: 'wall_lantern', at: [2, 0], facing: 'south', storey: 0 }, catalog)?.refused,
      'on_window',
    )
    assert.equal(
      placeRefusal(twoStorey, { piece: 'wall_lantern', at: [1, 4], facing: 'north', storey: 0 }, catalog)?.refused,
      'on_door',
    )
    assert.equal(
      placeRefusal(twoStorey, { piece: 'window_curtains', at: [2, 0], facing: 'south', storey: 0 }, catalog),
      null,
    )
    assert.equal(
      placeRefusal(twoStorey, { piece: 'window_curtains', at: [1, 0], facing: 'south', storey: 0 }, catalog)?.refused,
      'curtain_needs_window',
    )

    // Tabletops: 1 per top, rect overhang, ceiling clear height (M12), and 3D collision against room items (M3).
    const altar = { piece: 'altar', at: [2, 0], facing: 'south', on: [] }
    const hanging = { piece: 'hanging_lantern', at: [2, 0], facing: 'south' }
    const room = {
      at: [0, 0],
      use: 'house',
      storeys: [{ rows: ['#####', '#...#', '#...#', '#d###'], things: [altar] }],
    }
    assert.equal(
      placeRefusal(room, { piece: 'clutter_vase', top: 0, facing: 'south', onThing: altar, storey: 0 }, catalog),
      null,
    )
    // M12: tabletop topY + small.box.max[1] exceeding storey.clear must be refused.
    const lowClearCatalog = {
      furniture: { ...catalog.furniture, storey: { ...catalog.furniture.storey, clear: 0.5 } },
      exterior: catalog.exterior,
    }
    assert.equal(
      placeRefusal(room, { piece: 'clutter_vase', top: 0, facing: 'south', onThing: altar, storey: 0 }, lowClearCatalog)
        ?.refused,
      'top_overhang',
    )
    // M3: hanging_lantern shares cell [2,0] cleanly with bare altar, but collides in 3D with clutter_vase on altar's top.
    assert.equal(placeRefusal(room, { ...hanging, storey: 0 }, catalog), null)
    room.storeys[0].things.push(hanging)
    assert.equal(
      placeRefusal(room, { piece: 'clutter_vase', top: 0, facing: 'south', onThing: altar, storey: 0 }, catalog)
        ?.refused,
      'collision',
    )

    // N1: direct solid-cell check on isolated wall post.
    const postRoom = { at: [0, 0], use: 'house', storeys: [{ rows: ['.....', '.#.#.', '.....'], things: [] }] }
    assert.equal(
      placeRefusal(postRoom, { piece: 'bed', at: [1, 1], facing: 'south', storey: 0 }, catalog)?.refused,
      'solid_cell',
    )

    // N5: flat rug on flat rug collides, whereas bed on top of a flat rug is allowed.
    const rugRoom = {
      at: [0, 0],
      use: 'house',
      storeys: [
        { rows: ['#####', '#...#', '#...#', '#d###'], things: [{ piece: 'round_rug', at: [2, 2], facing: 'south' }] },
      ],
    }
    assert.equal(
      placeRefusal(rugRoom, { piece: 'round_rug', at: [2, 2], facing: 'south', storey: 0 }, catalog)?.refused,
      'collision',
    )
    assert.equal(placeRefusal(rugRoom, { piece: 'bed', at: [2, 2], facing: 'south', storey: 0 }, catalog), null)

    // Pedestal rect overhang, top_occupied, and N6 (validating attached candidate.on when placing a carrier).
    const ped = { piece: 'pedestal', at: [2, 2], facing: 'south', on: [] }
    room.storeys[0].things.push(ped)
    const pedRect = piecesById.get('pedestal').tops[0].rect
    const wideTop = catalog.furniture.pieces.find(
      (p) => p.mount === 'top' && p.box.max[0] - p.box.min[0] > pedRect[2] - pedRect[0],
    )
    assert.ok(wideTop)
    assert.equal(
      placeRefusal(room, { piece: wideTop.id, top: 0, facing: 'south', onThing: ped, storey: 0 }, catalog)?.refused,
      'top_overhang',
    )
    assert.equal(
      placeRefusal(
        room,
        {
          piece: 'pedestal',
          at: [3, 2],
          facing: 'south',
          storey: 0,
          on: [{ piece: wideTop.id, top: 0, facing: 'south' }],
        },
        catalog,
      )?.refused,
      'top_overhang',
    )
    ped.on.push({ piece: 'clutter_candle', top: 0, facing: 'south' })
    assert.equal(
      placeRefusal(room, { piece: 'clutter_candle', top: 0, facing: 'south', onThing: ped, storey: 0 }, catalog)
        ?.refused,
      'top_occupied',
    )

    // Stairs: upper floor check (N4), lower collision (N3), stair-over-stair (M4), stair-under-stair (N2), stair-under-thing (M5).
    const threeStorey = {
      at: [0, 0],
      use: 'inn',
      storeys: [
        { rows: ['######', '#....#', '#....#', '#....#', '#d####'], things: [] },
        { rows: ['######', '#....#', '#....#', '#....#', '######'], things: [] },
        { rows: ['######', '#....#', '#....#', '#....#', '######'], things: [] },
      ],
      stairs: [{ piece: 'stairs_wood', storey: 0, at: [2, 2], facing: 'south' }],
    }
    assert.equal(checkBuilding(threeStorey, catalog).ok, true)
    // M4: stacking a storey-1 stair right over storey-0's stairwell opening [2,1..3] must be refused.
    assert.equal(
      placeRefusal(
        threeStorey,
        { slot: 'stair', piece: 'stairs_wood', storey: 1, at: [2, 2], facing: 'south' },
        catalog,
      )?.refused,
      'stair_opening',
    )
    // N2: placing a storey-0 stair whose opening cuts under an existing stair on storey 1 must be refused.
    const upperStair = structuredClone(threeStorey)
    upperStair.stairs = [{ piece: 'stairs_wood', storey: 1, at: [2, 3], facing: 'south' }]
    assert.equal(
      placeRefusal(upperStair, { slot: 'stair', piece: 'stairs_wood', storey: 0, at: [2, 2], facing: 'south' }, catalog)
        ?.refused,
      'stair_opening',
    )
    // N3: stair colliding with an existing lower-storey piece on its own storey must be refused.
    const lowerBusy = structuredClone(threeStorey)
    lowerBusy.stairs = []
    lowerBusy.storeys[0].things.push({ piece: 'bed', at: [2, 2], facing: 'south' })
    assert.equal(
      placeRefusal(lowerBusy, { slot: 'stair', piece: 'stairs_wood', storey: 0, at: [2, 2], facing: 'south' }, catalog)
        ?.refused,
      'collision',
    )
    // N4: stair whose upper-storey footprint falls outside a smaller upper storey must be refused.
    const smallUpper = {
      at: [0, 0],
      use: 'inn',
      storeys: [
        { rows: ['######', '#....#', '#....#', '#....#', '#d####'], things: [] },
        { rows: ['###___', '#.#___', '###___', '______', '______'], things: [] },
      ],
      stairs: [],
    }
    assert.equal(
      placeRefusal(smallUpper, { slot: 'stair', piece: 'stairs_wood', storey: 0, at: [4, 2], facing: 'south' }, catalog)
        ?.refused,
      'outside_floor',
    )
    // Placing a floor piece over storey-0's upper opening cell [2, 3] is refused, while ceiling light is allowed.
    assert.equal(
      placeRefusal(threeStorey, { piece: 'bed', at: [2, 3], facing: 'south', storey: 1 }, catalog)?.refused,
      'stair_opening',
    )
    assert.equal(
      placeRefusal(threeStorey, { piece: 'candle_ring', at: [2, 3], facing: 'south', storey: 1 }, catalog),
      null,
    )
    // M5: placing a new stair on storey 0 whose opening cuts under an existing floor bed on storey 1 must be refused.
    const upperOccupied = structuredClone(threeStorey)
    upperOccupied.stairs = []
    upperOccupied.storeys[1].things.push({ piece: 'bed', at: [2, 3], facing: 'south' })
    assert.equal(
      placeRefusal(
        upperOccupied,
        { slot: 'stair', piece: 'stairs_wood', storey: 0, at: [2, 2], facing: 'south' },
        catalog,
      )?.refused,
      'stair_opening',
    )
  })
})

describe('after a change (afterChange)', () => {
  test('taking away nothing changes nothing, and reversible edits (including multi-storey north/west growth) restore exact building', () => {
    const start = {
      at: [20, 30],
      use: 'inn',
      storeys: [
        {
          rows: ['##w###', '#....#', 'w....w', '#....#', '#d####'],
          things: [
            { piece: 'window_curtains', at: [2, 0], facing: 'south' },
            { piece: 'wall_lantern', at: [0, 1], facing: 'east' },
            {
              piece: 'tavern_table',
              at: [4, 2],
              facing: 'south',
              on: [{ piece: 'clutter_candle', top: 0, facing: 'south' }],
            },
          ],
        },
        {
          rows: ['#####_', '#...#_', '#...#_', '#####_', '______'],
          things: [{ piece: 'hearth', at: [1, 0], facing: 'south' }],
        },
      ],
      stairs: [{ piece: 'stairs_wood', storey: 0, at: [2, 2], facing: 'south' }],
      look: {
        own: [{ storey: 0, at: [2, 0], side: 'north', frame: 'blocks' }],
      },
    }
    assert.equal(checkBuilding(start, catalog).ok, true)

    // No-op change leaves building identical and removes nothing.
    const noop = afterChange(start, { storeys: start.storeys.map((s) => s.rows) }, catalog)
    assert.equal(noop.ok, true)
    assert.equal(noop.removed.all.length, 0)
    assert.deepEqual(noop.building, start)

    // Grow both storeys north and west by 1 cell in the single canonical { storeys, shift } frame, then shrink back.
    const grown0 = ['###w###', '#.....#', '#.....#', '#w....w', '##....#', '##d####']
    const grown1 = ['_______', '_#####_', '_#...#_', '_#...#_', '_#####_', '_______']
    const grown = afterChange(start, { storeys: [grown0, grown1], shift: [1, 1] }, catalog)
    assert.equal(grown.ok, true)
    assert.deepEqual(grown.building.at, [19, 29])
    assert.deepEqual(grown.shift, [1, 1])
    // Storey 1 hearth shifts cleanly by [1,1] to [2,1] and stays against storey 1's north wall!
    assert.deepEqual(grown.building.storeys[1].things, [{ piece: 'hearth', at: [2, 1], facing: 'south' }])
    assert.equal(checkBuilding(grown.building, catalog).ok, true)

    const back = afterChange(grown.building, { storeys: start.storeys.map((s) => s.rows), shift: [-1, -1] }, catalog)
    assert.equal(back.ok, true)
    assert.deepEqual(back.building.at, start.at)
    assert.deepEqual(back.building.storeys[0].rows, start.storeys[0].rows)
    assert.deepEqual(back.building.storeys[1].things, start.storeys[1].things)
  })

  test('reports every removed item: things, tops, wall pieces, curtains, stairs, removed-storey items, and partial look.own fields', () => {
    const start = {
      at: [10, 10],
      use: 'inn',
      storeys: [
        {
          rows: ['##w###', '#....#', 'w....w', '#....#', '#d####'],
          things: [
            { piece: 'window_curtains', at: [2, 0], facing: 'south' },
            { piece: 'wall_lantern', at: [0, 1], facing: 'east' },
            { piece: 'bed', at: [4, 2], facing: 'south' },
          ],
        },
        {
          rows: ['######', '#....#', '#....#', '#....#', '######'],
          things: [
            {
              piece: 'tavern_table',
              at: [4, 2],
              facing: 'south',
              on: [{ piece: 'clutter_candle', top: 0, facing: 'south' }],
            },
          ],
        },
      ],
      stairs: [{ piece: 'stairs_wood', storey: 0, at: [2, 2], facing: 'south' }],
      look: {
        own: [
          { storey: 0, at: [2, 0], side: 'north', frame: 'blocks', door_colour: 'tan' },
          { storey: 0, at: [0, 2], side: 'west', frame: 'blocks' },
        ],
      },
    }

    // Remove storey 1 completely, turn [2,0] window into door (partial look.own field drop + curtain drop),
    // turn [0,2] window into wall (full look.own entry drop), and shrink east column so bed at [4,2] falls out.
    const res = afterChange(start, { storeys: [['##d#', '#..#', '#..#', '#..#', '#d##']] }, catalog)
    assert.equal(res.ok, true)
    // B3: removed-storey table AND its tabletop candle are both reported!
    assert.ok(
      res.removed.things.some(
        (r) => r.storey === 1 && r.item.piece === 'tavern_table' && r.refused === 'storey_removed',
      ),
    )
    assert.ok(
      res.removed.tops.some(
        (r) => r.storey === 1 && r.item.piece === 'clutter_candle' && r.refused === 'storey_removed',
      ),
    )
    assert.ok(res.removed.things.some((r) => r.storey === 0 && r.item.piece === 'bed'))
    assert.ok(res.removed.wallPieces.some((r) => r.item.piece === 'window_curtains'))
    assert.ok(res.removed.stairs.some((r) => r.item.piece === 'stairs_wood'))
    // B3 + M7: window->door on mixed look.own keeps door_colour AND reports dropped `frame` field!
    assert.ok(
      res.removed.windowLooks.some(
        (r) => r.refused === 'opening_changed' && r.item.at[0] === 2 && r.item.frame === 'blocks',
      ),
    )
    assert.ok(
      res.removed.windowLooks.some((r) => r.refused === 'no_opening' && r.item.at[0] === 0 && r.item.at[1] === 2),
    )
    assert.deepEqual(res.building.look.own, [{ storey: 0, at: [2, 0], side: 'north', door_colour: 'tan' }])
    assert.equal(checkBuilding(res.building, catalog).ok, true)

    // N7: corner window with explicit side='west' drops when growing west closes the west side while north stays open.
    const cornerWin = {
      at: [10, 10],
      use: 'house',
      storeys: [{ rows: ['w###', '#..#', '#d##'], things: [] }],
      look: { own: [{ storey: 0, at: [0, 0], side: 'west', frame: 'blocks' }] },
    }
    const grownWest = afterChange(cornerWin, { storeys: [['#w###', '#...#', '##d##']], shift: [1, 0] }, catalog)
    assert.equal(grownWest.ok, true)
    assert.equal(grownWest.removed.windowLooks.length, 1)
    assert.equal(grownWest.removed.windowLooks[0].refused, 'no_opening')
    assert.equal(grownWest.building.look.own, undefined)
  })
})

describe('turning (turnBuilding and validTurns)', () => {
  test('turning four times restores the exact building, rotates look.own.side (M8), and swaps look.ridge_way (B5)', () => {
    const b = {
      at: [5, 8],
      use: 'inn',
      storeys: [
        {
          rows: ['##w###', '#....#', 'w....w', '#....#', '#d####'],
          things: [
            { piece: 'window_curtains', at: [2, 0], facing: 'south' },
            { piece: 'double_bed', at: [3, 1], facing: 'south' },
            {
              piece: 'tavern_table',
              at: [1, 2],
              facing: 'east',
              on: [{ piece: 'clutter_candle', top: 0, facing: 'north' }],
            },
          ],
        },
        {
          rows: ['####__', '#..#__', '#..#__', '####__', '______'],
          things: [{ piece: 'bed', at: [1, 1], facing: 'west' }],
        },
      ],
      stairs: [{ piece: 'stairs_wood', storey: 0, at: [2, 3], facing: 'south' }],
      look: {
        ridge_way: 'wide',
        own: [{ storey: 0, at: [2, 0], side: 'north', frame: 'blocks' }],
      },
    }
    assert.equal(checkBuilding(b, catalog).ok, true)

    // M8 + B5 + N8: 1 quarter turn CW turns north -> east, swaps ridge_way wide -> deep, and rotates tabletop small.facing!
    const t1 = turnBuilding(b, 1)
    assert.equal(t1.look.ridge_way, 'deep')
    assert.equal(t1.look.own[0].side, 'east')
    assert.deepEqual(t1.look.own[0].at, [4, 2])
    assert.equal(t1.storeys[0].things[2].on[0].facing, 'east')
    assert.equal(checkBuilding(t1, catalog).ok, true)

    const t2 = turnBuilding(b, 2)
    assert.equal(t2.look.ridge_way, 'wide')
    assert.equal(t2.look.own[0].side, 'south')
    assert.equal(t2.storeys[0].things[2].on[0].facing, 'south')
    assert.equal(checkBuilding(t2, catalog).ok, true)

    const t3 = turnBuilding(b, 3)
    assert.equal(t3.look.ridge_way, 'deep')
    assert.equal(t3.look.own[0].side, 'west')
    assert.equal(t3.storeys[0].things[2].on[0].facing, 'west')
    assert.equal(checkBuilding(t3, catalog).ok, true)

    // Turning 4 times step-by-step returns the exact original building.
    let cur = b
    for (let i = 0; i < 4; i++) cur = turnBuilding(cur, 1)
    assert.deepEqual(cur, b)
    assert.deepEqual(turnBuilding(b, 4), b)
    assert.deepEqual(turnBuilding(b, -1), t3)
  })

  test('validTurns identifies which quarter turns keep walls, rooms and things identical', () => {
    const plainHall = {
      at: [0, 0],
      use: 'house',
      storeys: [{ rows: ['####', '#..#', '#..#', '#d##'], things: [{ piece: 'bed', at: [1, 1], facing: 'south' }] }],
    }
    assert.deepEqual(validTurns(plainHall, catalog), [0, 1, 2, 3])

    // Inner partition wall is west-biased in walls.rs, so 180-degree turn shifts which cell faces it.
    const partitioned = {
      at: [0, 0],
      use: 'house',
      storeys: [{ rows: ['#####', '#.#.#', '#.d.#', '#.#.#', '##d##'], things: [] }],
    }
    const allowed = validTurns(partitioned, catalog)
    assert.ok(allowed.includes(0))
    assert.ok(allowed.length < 4, 'asymmetric inner partition cannot keep walls identical under all 4 turns')
  })
})

describe('reachability (reachBuilding and goalMatchesPiece)', () => {
  test('matches fire pieces and checks walkability through doors, corridors, and rugs', () => {
    const firePieces = catalog.furniture.pieces.filter((p) => p.kind === 'fire')
    assert.ok(firePieces.length >= 7)
    for (const fp of firePieces) assert.equal(goalMatchesPiece('fire', fp.id, catalog), true)
    assert.equal(goalMatchesPiece('fire', 'candle_ring', catalog), false)
    assert.equal(goalMatchesPiece('bed', 'bed', catalog), true)
    assert.equal(goalMatchesPiece('bed', 'double_bed', catalog), false)

    const sealed = {
      at: [0, 0],
      use: 'house',
      storeys: [{ rows: ['##w##', 'w...w', '#####'], things: [{ piece: 'bed', at: [2, 0], facing: 'south' }] }],
    }
    assert.equal(reachBuilding(sealed, catalog).goalReached('bed'), false)

    const blockedCorridor = {
      at: [0, 0],
      use: 'house',
      storeys: [
        {
          rows: ['#####', 'd...#', '#####'],
          things: [
            { piece: 'tavern_table', at: [2, 0], facing: 'south' },
            { piece: 'tavern_table', at: [2, 1], facing: 'south' },
            { piece: 'tavern_table', at: [2, 2], facing: 'south' },
            { piece: 'bed', at: [3, 1], facing: 'south' },
          ],
        },
      ],
    }
    assert.equal(checkBuilding(blockedCorridor, catalog).ok, true)
    assert.equal(reachBuilding(blockedCorridor, catalog).goalReached('bed'), false)

    const passableCorridor = {
      at: [0, 0],
      use: 'house',
      storeys: [
        {
          rows: ['#####', 'd...#', '#####'],
          things: [
            { piece: 'hearth', at: [2, 0], facing: 'south' },
            { piece: 'round_rug', at: [2, 1], facing: 'south' },
            { piece: 'hearth', at: [2, 2], facing: 'north' },
            { piece: 'bed', at: [3, 1], facing: 'south' },
          ],
        },
      ],
    }
    assert.equal(checkBuilding(passableCorridor, catalog).ok, true)
    assert.equal(reachBuilding(passableCorridor, catalog).goalReached('bed'), true)
  })
})

describe('size (buildingRequestBytes) and classic-script inlining', () => {
  test('counts worst-case 4-byte UTF-8 wrapper dynamically from catalog and building pieces against site/limits.mjs BODY_BYTES (M11)', () => {
    assert.equal(WORK_BODY_BYTES, BODY_BYTES)
    assert.equal(WORK_BODY_BYTES, 32768)

    const emoji = '\u{1f3e0}'
    assert.equal(cleanText(emoji.repeat(LIMITS.title), LIMITS.title, 1), emoji.repeat(LIMITS.title))
    assert.equal(cleanText(emoji.repeat(LIMITS.author), LIMITS.author, 1), emoji.repeat(LIMITS.author))
    assert.equal(cleanText(emoji.repeat(LIMITS.note), LIMITS.note, 0), emoji.repeat(LIMITS.note))

    const small = { at: [0, 0], use: 'house', storeys: [{ rows: ['###', '#.#', '#d#'], things: [] }] }
    const measured = buildingRequestBytes(small, catalog)
    assert.equal(measured.fits, true)
    assert.equal(measured.limit, BODY_BYTES)

    // Wrapper length must match top-3 longest placeable piece IDs from catalog (no hardcoded piece names or 895).
    const top3Catalog = catalog.furniture.pieces
      .filter((p) => p.kind !== 'stair' && ['floor', 'wall', 'ceiling', 'top'].includes(p.mount))
      .map((p) => p.id)
      .toSorted((a, b) => b.length - a.length || (a < b ? -1 : a > b ? 1 : 0))
      .slice(0, LIMITS.goals)
    const manualPayload = {
      work: {
        format: 'goccha.building',
        version: 2,
        title: emoji.repeat(LIMITS.title),
        author: emoji.repeat(LIMITS.author),
        note: emoji.repeat(LIMITS.note),
        goals: top3Catalog,
        parent: '00000000',
        building: small,
      },
      code: emoji.repeat(64),
    }
    assert.equal(measured.bytes, new TextEncoder().encode(JSON.stringify(manualPayload)).length)

    // M11: a piece name inside `building` longer than any catalog piece increases wrapperBytes accordingly.
    const longName = 'x'.repeat(top3Catalog[0].length + 12)
    const withLongPiece = {
      at: [0, 0],
      use: 'house',
      storeys: [{ rows: ['###', '#.#', '#d#'], things: [{ piece: longName, at: [1, 1], facing: 'south' }] }],
    }
    const longMeasured = buildingRequestBytes(withLongPiece, catalog)
    assert.equal(longMeasured.wrapperBytes - measured.wrapperBytes, longName.length - top3Catalog[2].length)

    // Exact 32,768-byte boundary check.
    const big = { at: [0, 0], use: 'guildhall', storeys: [{ rows: ['####', '#..#', '#d##'], things: [] }] }
    while (buildingRequestBytes(big, catalog).remaining > 60) {
      big.storeys[0].things.push({ piece: 'bed', at: [1, 1], facing: 'south' })
    }
    const atLimit = buildingRequestBytes(big, catalog)
    assert.equal(atLimit.fits, true)
    big.storeys[0].things.push({ piece: 'bed', at: [1, 1], facing: 'south' })
    big.storeys[0].things.push({ piece: 'bed', at: [1, 1], facing: 'south' })
    assert.equal(buildingRequestBytes(big, catalog).fits, false)
  })

  test('checkBuilding and afterChange support maxSide for oversize buildings (>16) including look.own, and afterChange always yields a checkBuilding-valid building (Part A property)', () => {
    const big18 = {
      at: [0, 0],
      use: 'house',
      storeys: [{ rows: ['#'.repeat(16) + 'w#', '#' + '.'.repeat(16) + '#', '########d#########'], things: [] }],
      look: {
        own: [
          { storey: 0, at: [16, 0], side: 'north', windows: 'square' },
          { chimney: 0, stack: 'square' },
        ],
      },
    }
    assert.equal(buildingMaxSide(big18), 18)
    assert.equal(checkBuilding(big18, catalog).refused, 'unknown_part')
    assert.equal(checkBuilding(big18, catalog, { maxSide: 18 }).ok, true)
    assert.deepEqual(validTurns(big18, catalog), [0, 1, 2, 3])
    const shrunk17 = afterChange(
      big18,
      { storeys: [['#'.repeat(16) + 'w_', '#' + '.'.repeat(15) + '#_', '########d########_']] },
      catalog,
      { maxSide: 18 },
    )
    assert.equal(shrunk17.ok, true)
    assert.equal(shrunk17.building.storeys[0].rows[0].length, 17)
    assert.equal(checkBuilding(shrunk17.building, catalog, { maxSide: buildingMaxSide(shrunk17.building) }).ok, true)

    // Duplicate chimney and duplicate opening look.own entries: first entry wins, result passes checkBuilding.
    const dupOwn = {
      at: [0, 0],
      use: 'inn',
      storeys: [{ rows: ['##w#', '#..#', '#d##'], things: [] }],
      look: {
        own: [
          { chimney: 0, stack: 'round' },
          { chimney: 0, stack: 'square' },
          { storey: 0, at: [2, 0], side: 'north', windows: 'square' },
          { storey: 0, at: [2, 0], side: 'north', windows: 'arched' },
        ],
      },
    }
    const deduped = afterChange(dupOwn, { storeys: [dupOwn.storeys[0].rows] }, catalog)
    assert.equal(deduped.ok, true)
    assert.deepEqual(deduped.building.look.own, [
      { chimney: 0, stack: 'round' },
      { storey: 0, at: [2, 0], side: 'north', windows: 'square' },
    ])
    assert.equal(checkBuilding(deduped.building, catalog, { maxSide: buildingMaxSide(deduped.building) }).ok, true)

    // Property over 120 random mutations with rich looks, duplicate chimneys, storeys, stairs, and >16 widths.
    let s = 20261225 >>> 0
    const nextInt = (n) => {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0
      return s % n
    }
    const marks = ['_', '.', '#', 'w', 'd']
    let okCount = 0
    for (let trial = 0; trial < 120; trial++) {
      const wide = 4 + nextInt(17) // 4..20 (crosses 16)
      const deep = 3 + nextInt(5)
      const rows = Array.from({ length: deep }, (_r, z) =>
        Array.from({ length: wide }, (_c, x) =>
          z === 0 || z === deep - 1 || x === 0 || x === wide - 1
            ? x === 1 && z === deep - 1
              ? 'd'
              : x === wide - 2 && z === 0
                ? 'w'
                : '#'
            : '.',
        ).join(''),
      )
      const src = {
        at: [10, 10],
        use: BUILDING_USES[nextInt(BUILDING_USES.length)],
        storeys: [
          {
            rows,
            things: [
              { piece: 'bed', at: [1, 1], facing: 'south' },
              { piece: 'hearth', at: [2, 0], facing: 'south' },
              {
                piece: 'tavern_table',
                at: [Math.min(3, wide - 2), 1],
                facing: 'east',
                on: [{ piece: 'clutter_candle', top: 0, facing: 'north' }],
              },
            ],
          },
        ],
        look: {
          own: [
            { chimney: 0, stack: 'square' },
            ...(nextInt(2) === 0 ? [{ chimney: 0, stack: 'round' }] : []),
            { storey: 0, at: [wide - 2, 0], side: 'north', windows: 'square' },
            ...(nextInt(2) === 0 ? [{ storey: 0, at: [wide - 2, 0], side: 'north', windows: 'arched' }] : []),
          ],
        },
      }
      const nextRows = rows.map((r) => Array.from(r))
      for (let m = 0; m < 4; m++) {
        nextRows[nextInt(deep)][nextInt(wide)] = marks[nextInt(marks.length)]
      }
      const maxSide = Math.max(MAX_BUILDING_SIDE, wide, deep)
      const res = afterChange(src, { storeys: [nextRows.map((r) => r.join(''))] }, catalog, { maxSide })
      if (res.ok) {
        okCount++
        const mSide = buildingMaxSide(res.building)
        assert.ok(mSide !== null, `trial ${trial}: buildingMaxSide`)
        const chk = checkBuilding(res.building, catalog, { maxSide: mSide })
        assert.equal(chk.ok, true, `trial ${trial}: checkBuilding refused ${JSON.stringify(chk)}`)
      }
    }
    assert.ok(okCount > 50, `expected >50 ok trials, got ${okCount}`)
  })

  test('exported lists are frozen and building.mjs runs inlined with work.mjs and exterior.mjs in a classic script context', () => {
    assert.equal(Object.isFrozen(BUILDING_FACINGS), true)
    assert.equal(Object.isFrozen(BUILDING_USES), true)
    assert.equal(MAX_BUILDING_SIDE, 16)
    assert.equal(MAX_BUILDING_STOREYS, 3)

    const stripEsm = (file) =>
      readFileSync(join(SHARED_DIR, file), 'utf8')
        .replace(/^import [^\n]*\n/gm, '')
        .replace(/^export /gm, '')
    const combined = [stripEsm('work.mjs'), stripEsm('exterior.mjs'), stripEsm('building.mjs')].join('\n')
    const sandbox = vm.createContext({ structuredClone, TextEncoder })
    const api = vm.runInContext(
      `'use strict';\n${combined}\n({ readWalls, checkBuilding, afterChange, buildingRequestBytes })`,
      sandbox,
      { filename: 'combined-shared.js' },
    )
    const sample = { at: [0, 0], use: 'house', storeys: [{ rows: ['####', '#..#', '#d##'], things: [] }] }
    assert.equal(api.checkBuilding(sample, catalog).ok, true)
    assert.equal(api.readWalls(['###', '#.#', '#d#'], { strictMarks: true }).ok, true)
    assert.equal(api.buildingRequestBytes(sample, catalog).fits, true)
  })
})
