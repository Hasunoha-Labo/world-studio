// Pure calculation tests for world/shared/game-map.mjs:
// Rust reference answers (site/test/game-map-answers.json, without cargo), exact byte parity with
// Map::read(studio save).write(), buildings + Building::read + Plan::walls parity, all 3 limits
// and 14+ name character classes judged by Rust, B5/B7, multi-error building refusals, seed/revision
// checks, arbitrary omitted world keys, fast reachability vs BFS,
// immutability, determinism, compat.json browser target, and classic-script inlining.

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'
import { transform } from 'esbuild'

import { readWalls } from '../../world/shared/building.mjs'
import {
  checkMapName,
  cleanMapName,
  fromGameMap,
  GAME_SUPPORT,
  isValidMapName,
  toGameMap,
} from '../../world/shared/game-map.mjs'
import { random } from './samples.mjs'

const KIT_DIR = fileURLToPath(new URL('../../world/kit/', import.meta.url))
const SHARED_DIR = fileURLToPath(new URL('../../world/shared/', import.meta.url))
const WORLD_DIR = fileURLToPath(new URL('../../world/', import.meta.url))
const ANSWERS_FILE = fileURLToPath(new URL('./game-map-answers.json', import.meta.url))

const furnitureKit = JSON.parse(readFileSync(join(KIT_DIR, 'furniture.json'), 'utf8'))
const exteriorKit = JSON.parse(readFileSync(join(KIT_DIR, 'exterior.json'), 'utf8'))
const answersData = JSON.parse(readFileSync(ANSWERS_FILE, 'utf8'))
const compatData = JSON.parse(readFileSync(join(WORLD_DIR, 'compat.json'), 'utf8'))

const catalog = { furniture: furnitureKit.catalog, exterior: exteriorKit.catalog }
const landsById = new Map(
  answersData.lands.map((l) => {
    if (!l.fill) return [l.id, l]
    const { width, height, fill } = l
    return [
      l.id,
      {
        ...l,
        heights: new Uint8Array((width + 1) * (height + 1)).fill(fill.height),
        ground: Array.from({ length: width * height }, () => fill.ground),
        standing: Array.from({ length: width * height }, () => fill.standing),
      },
    ]
  }),
)

const studioSeed7Land = {
  seed: 7,
  fingerprint: 'f3235e28b6a1725d',
  revision: 'da491378757b9a17',
  width: 1536,
  height: 1536,
  heightAt: () => 4,
  groundAt: () => 'grass',
  standingAt: () => 'none',
}

function expandLimitWorld(spec, land) {
  const w = land.width
  const heights = []
  const cells = []
  let title = ''
  if (spec.kind === 'cells') {
    const strideX = w - 4
    for (let i = 0; i < spec.count; i++) cells.push([2 + (i % strideX), 2 + Math.floor(i / strideX), 1, 0])
    for (let k = 0; k < (spec.noops ?? 0); k++) {
      cells.push([2 + (k % strideX), land.height - 2 - Math.floor(k / strideX), 0, 0])
    }
  } else if (spec.kind === 'corners') {
    const strideX = w - 4
    for (let i = 0; i < spec.count; i++) heights.push([2 + (i % strideX), 2 + Math.floor(i / strideX), 5])
    for (let k = 0; k < (spec.noops ?? 0); k++) {
      heights.push([2 + (k % strideX), land.height - 1 - Math.floor(k / strideX), 4])
    }
  } else if (spec.kind === 'bytes') {
    const strideX = w - 2
    const enc = new TextEncoder()
    const ground = []
    const standing = []
    let i = 0
    for (;;) {
      const x = 1 + (i % strideX)
      const z = 1 + Math.floor(i / strideX)
      cells.push([x, z, 0, 0])
      ground.push([x, z, 'grass'])
      standing.push([x, z, 'none'])
      i++
      if (i % 256 === 0) {
        const measure = () =>
          enc.encode(
            JSON.stringify({
              format: 'goccha.map',
              version: 1,
              title: '',
              author: '',
              land: { seed: land.seed, fingerprint: land.fingerprint },
              heights,
              ground,
              standing,
              buildings: [],
            }),
          ).length
        let size = measure()
        if (size >= spec.target - 50) {
          while (size > spec.target) {
            cells.pop()
            ground.pop()
            standing.pop()
            size = measure()
          }
          title = 'a'.repeat(spec.target - size)
          break
        }
      }
    }
  }
  return { world: { version: 4, seed: land.seed, heights, cells, buildings: [] }, title, author: '' }
}

function deepFreeze(obj) {
  if (obj && typeof obj === 'object') {
    Object.freeze(obj)
    for (const val of Object.values(obj)) deepFreeze(val)
  }
  return obj
}

function flatLand(width = 32, height = 32, overrides = {}) {
  return {
    seed: 42,
    fingerprint: '0123456789abcdef',
    width,
    height,
    heights: new Uint8Array((width + 1) * (height + 1)).fill(4),
    ground: new Uint8Array(width * height).fill(0),
    standing: new Uint8Array(width * height).fill(0),
    start: [0, 0],
    goods: [[1, 0]],
    sites: [],
    ...overrides,
  }
}

describe('game answers (site/test/game-map-answers.json)', () => {
  test('matches every Rust answer (studio saves, terrain, B5/B7, 3 limits, 14+ name chars, buildings, multi-error, seed/revision)', () => {
    assert.ok(answersData.cases.length >= 60)
    for (const c of answersData.cases) {
      const land = c.land_id === 'studio-stub' ? studioSeed7Land : landsById.get(c.land_id)
      const expanded = c.limit_case ? expandLimitWorld(c.limit_case, land) : null
      const world = expanded ? expanded.world : c.world
      const title = expanded ? expanded.title : (c.title ?? '')
      const author = expanded ? expanded.author : (c.author ?? '')
      const got = toGameMap(world, { land, catalog, title, author })
      const ans = c.answer

      if (c.studio_parity) {
        if (ans.studio_write.ok) {
          assert.equal(got.ok, true, `${c.name}: expected ok`)
          if (title === '' && author === '') {
            assert.equal(got.text, ans.studio_write.written, `${c.name}: byte-for-byte parity with Map::read.write()`)
          } else {
            const expected = ans.studio_write.written.replace(
              '"title":"","author":""',
              `"title":${JSON.stringify(title)},"author":${JSON.stringify(author)}`,
            )
            assert.equal(got.text, expected, `${c.name}: parity aside from title and author`)
          }
        } else {
          assert.equal(got.ok, false, `${c.name}: expected refusal ${ans.studio_write.refused}`)
          assert.equal(got.text, null, `${c.name}: refused studio save returns no text`)
          assert.ok(
            got.refusals.some((r) => r.reason === ans.studio_write.refused && r.notInGameYet === false),
            `${c.name}: expected ${ans.studio_write.refused}, got ${JSON.stringify(got.refusals)}`,
          )
        }
        continue
      }

      if (c.name.startsWith('building-')) {
        assert.equal(ans.full.stage, 'read', `${c.name}: Rust refuses whole file with buildings today`)
        assert.equal(ans.full.result.refused, 'not_yet', `${c.name}: Rust reason is not_yet`)
        assert.equal(ans.stripped.stage, 'ok', `${c.name}: Rust accepts stripped map on land`)
        assert.equal(got.ok, true, `${c.name}: toGameMap ok`)
        assert.equal(got.gameAcceptsToday, false, `${c.name}: gameAcceptsToday false until game supports buildings`)
        assert.equal(got.text, c.map_text, `${c.name}: deterministic text`)
        assert.ok(
          got.notYet.some((n) => n.kind === 'buildings' && n.reason === 'not_yet'),
          `${c.name}: notYet includes buildings`,
        )
        assert.equal(got.map.buildings.length, ans.buildings.length)
        for (let bi = 0; bi < ans.buildings.length; bi++) {
          assert.equal(ans.buildings[bi].ok, true, `${c.name} building ${bi}: Building::read ok`)
          const b = got.map.buildings[bi]
          for (let si = 0; si < b.storeys.length; si++) {
            const studioWalls = readWalls(b.storeys[si].rows, { strictMarks: true })
            assert.equal(studioWalls.ok, true)
            assert.deepEqual(studioWalls.north, ans.buildings[bi].walls[si].north, `${c.name} b${bi} s${si} north`)
            assert.deepEqual(studioWalls.west, ans.buildings[bi].walls[si].west, `${c.name} b${bi} s${si} west`)
            assert.deepEqual(studioWalls.solid, ans.buildings[bi].walls[si].solid, `${c.name} b${bi} s${si} solid`)
          }
        }
        continue
      }

      if (c.name.startsWith('refuse-building-')) {
        assert.equal(got.ok, false, `${c.name}: expected refusal`)
        assert.equal(got.text, null, `${c.name}: refused map returns no text`)
        const rustB = ans.buildings[0]
        assert.equal(rustB.ok, false, `${c.name}: Rust Building::read refused`)
        const match = got.refusals.find((r) => r.reason === rustB.refused && r.notInGameYet === false)
        assert.ok(match, `${c.name}: expected real refusal ${rustB.refused}, got ${JSON.stringify(got.refusals)}`)
        if (rustB.at) assert.deepEqual(match.cells[0], rustB.at, `${c.name}: refusal cell`)
        continue
      }

      if (c.name.startsWith('planned-')) {
        assert.equal(got.ok, false, `${c.name}: expected planned refusal`)
        assert.equal(got.text, null, `${c.name}: planned refusal returns no text`)
        assert.ok(
          ans.buildings.every((b) => b.ok === true),
          `${c.name}: Rust Building::read accepts individually today`,
        )
        assert.ok(
          got.refusals.some((r) => r.notInGameYet === true),
          `${c.name}: refusal marked notInGameYet: true`,
        )
        continue
      }

      // General terrain / limit / name cases: judged strictly by Rust's recorded answer.
      if (ans.full.stage === 'ok') {
        assert.equal(got.ok, true, `${c.name}: expected ok (got ${JSON.stringify(got.refusals)})`)
        assert.equal(got.gameAcceptsToday, true, `${c.name}: gameAcceptsToday`)
        assert.deepEqual(got.notices.cutOff, ans.full.result.cut_off, `${c.name}: cut_off`)
        if (c.map_text) assert.equal(got.text, c.map_text, `${c.name}: deterministic text`)
      } else {
        assert.equal(got.ok, false, `${c.name}: expected refusal ${ans.full.result.refused}`)
        assert.equal(got.text, null, `${c.name}: refused map returns no text`)
        const rustReason = ans.full.result.refused
        const match = got.refusals.find((r) => r.reason === rustReason && r.notInGameYet === false)
        assert.ok(match, `${c.name}: expected game refusal ${rustReason}, got ${JSON.stringify(got.refusals)}`)
        if (ans.full.result.at) assert.deepEqual(match.cells[0], ans.full.result.at, `${c.name}: refusal cell`)
      }
    }
  })
})

describe('planned goccha-v2#235 rules and studio invariants', () => {
  test('counts overlapping building footprint cells once toward 4,096 and marks footprint-caused overflow as notInGameYet', () => {
    const land = flatLand(100, 100)
    const cells4096 = []
    for (let i = 0; i < 4096; i++) cells4096.push([2 + (i % 90), 2 + Math.floor(i / 90), 1, 0])

    const overlapB = { at: [2, 2], use: 'house', storeys: [{ rows: ['###', '#.#', '#d#'] }] }
    const overlapRes = toGameMap(
      { version: 4, seed: land.seed, heights: [], cells: cells4096, buildings: [overlapB] },
      { land, catalog },
    )
    assert.equal(overlapRes.ok, true)

    const disjointB = { at: [2, 92], use: 'house', storeys: [{ rows: ['###', '#.#', '#d#'] }] }
    const overWithB = toGameMap(
      { version: 4, seed: land.seed, heights: [], cells: cells4096.slice(0, 4091), buildings: [disjointB] },
      { land, catalog },
    )
    assert.equal(overWithB.ok, false)
    const ref = overWithB.refusals.find((r) => r.reason === 'too_large' && r.kind === 'cells')
    assert.ok(ref)
    assert.equal(ref.notInGameYet, true)
  })

  test('distinguishes overlap, side touch, corner touch, and non-touching interlocking L-shapes', () => {
    const land = flatLand(30, 30)
    const side = toGameMap(
      {
        version: 4,
        seed: land.seed,
        heights: [],
        cells: [],
        buildings: [
          { at: [4, 4], use: 'house', storeys: [{ rows: ['###', '#.#', '#d#'] }] },
          { at: [7, 4], use: 'house', storeys: [{ rows: ['###', '#.#', '#d#'] }] },
        ],
      },
      { land, catalog },
    )
    assert.equal(side.ok, false)
    assert.equal(side.refusals[0].reason, 'building_touch')
    assert.equal(side.refusals[0].contact, 'side')
    assert.deepEqual(side.refusals[0].buildings, [0, 1])
    assert.equal(side.refusals[0].notInGameYet, true)

    const corner = toGameMap(
      {
        version: 4,
        seed: land.seed,
        heights: [],
        cells: [],
        buildings: [
          { at: [4, 4], use: 'house', storeys: [{ rows: ['###', '#.#', '#d#'] }] },
          { at: [7, 7], use: 'house', storeys: [{ rows: ['###', '#.#', '#d#'] }] },
        ],
      },
      { land, catalog },
    )
    assert.equal(corner.ok, false)
    assert.equal(corner.refusals[0].contact, 'corner')
    assert.deepEqual(corner.refusals[0].cells, [
      [6, 6],
      [7, 7],
    ])

    const overlap = toGameMap(
      {
        version: 4,
        seed: land.seed,
        heights: [],
        cells: [],
        buildings: [
          { at: [4, 4], use: 'house', storeys: [{ rows: ['###', '#.#', '#d#'] }] },
          { at: [6, 6], use: 'house', storeys: [{ rows: ['###', '#.#', '#d#'] }] },
        ],
      },
      { land, catalog },
    )
    assert.equal(overlap.ok, false)
    assert.equal(overlap.refusals[0].contact, 'overlap')
    assert.deepEqual(overlap.refusals[0].cells, [[6, 6]])

    const nested = toGameMap(
      {
        version: 4,
        seed: land.seed,
        heights: [],
        cells: [],
        buildings: [
          {
            at: [4, 4],
            use: 'house',
            storeys: [{ rows: ['###____', '#.#____', '#.#____', '#.#####', '#.....#', '#d#####'] }],
          },
          { at: [8, 4], use: 'shop', storeys: [{ rows: ['###', '#d#'] }] },
        ],
      },
      { land, catalog },
    )
    assert.equal(nested.ok, true, `unexpected refusals: ${JSON.stringify(nested.refusals)}`)
  })

  test('catches buildings out of land bounds, on protected features, water, rock, slope, or explicit outdoor objects', () => {
    const land = flatLand(20, 20)
    land.standing[5 * 20 + 5] = 2
    land.ground[8 * 20 + 8] = 3
    land.ground[12 * 20 + 12] = 4
    land.heights[15 * 21 + 15] = 5

    const res = toGameMap(
      {
        version: 4,
        seed: land.seed,
        heights: [],
        cells: [[3, 14, 0, 1]],
        buildings: [
          { at: [18, 2], use: 'house', storeys: [{ rows: ['###', '#d#'] }] },
          { at: [4, 4], use: 'house', storeys: [{ rows: ['###', '#d#'] }] },
          { at: [7, 7], use: 'house', storeys: [{ rows: ['###', '#d#'] }] },
          { at: [11, 11], use: 'house', storeys: [{ rows: ['###', '#d#'] }] },
          { at: [14, 14], use: 'house', storeys: [{ rows: ['###', '#d#'] }] },
          { at: [2, 13], use: 'house', storeys: [{ rows: ['###', '#d#'] }] },
        ],
      },
      { land, catalog },
    )
    assert.equal(res.ok, false)
    assert.ok(res.refusals.some((r) => r.reason === 'invalid' && r.building === 0 && r.notInGameYet))
    assert.ok(res.refusals.some((r) => r.reason === 'protected' && r.building === 1 && r.notInGameYet))
    assert.ok(res.refusals.some((r) => r.reason === 'unsupported' && r.building === 2 && r.notInGameYet))
    assert.ok(res.refusals.some((r) => r.reason === 'unsupported' && r.building === 3 && r.notInGameYet))
    assert.ok(res.refusals.some((r) => r.reason === 'unsupported' && r.building === 4 && r.notInGameYet))
    assert.ok(res.refusals.some((r) => r.reason === 'unsupported' && r.building === 5 && r.notInGameYet))
  })

  test('preserves ground, heights, and base tree removal under buildings; reports ANY extra world key in omitted', () => {
    const land = flatLand(20, 20)
    land.standing[6 * 20 + 6] = 1
    land.standing[6 * 20 + 11] = 1

    const v4 = {
      version: 4,
      seed: land.seed,
      heights: [[12, 12, 6]],
      cells: [
        [5, 5, 1, 0],
        [4, 5, 5, 0],
        [11, 6, 0, 0],
      ],
      buildings: [
        {
          at: [5, 5],
          use: 'house',
          storeys: [{ rows: ['###', '#.#', '#d#'], things: [] }],
        },
      ],
      camera: [6, 6, 20, 0, 1],
      route: [
        [0, 0],
        [1, 1],
      ],
      stamps: [[5, 5, 3, 3, null, 'house', 1]],
      theirs: [[105, 1]],
      past: [{ diff: [] }],
      title: 'ignored-world-title',
      customFlag: true,
    }

    const fromV4 = toGameMap(v4, { land, catalog, title: '家', author: '作者' })
    assert.equal(fromV4.ok, true)
    assert.deepEqual(fromV4.map.heights, [[12, 12, 6]])
    assert.ok(fromV4.map.ground.some(([x, z, g]) => x === 5 && z === 5 && g === 'road'))
    assert.ok(fromV4.map.ground.some(([x, z, g]) => x === 4 && z === 5 && g === 'stone'))
    assert.ok(fromV4.map.standing.some(([x, z, s]) => x === 6 && z === 6 && s === 'none'))
    assert.ok(fromV4.map.standing.some(([x, z, s]) => x === 11 && z === 6 && s === 'none'))

    assert.deepEqual(
      fromV4.omitted.map((o) => o.kind),
      ['camera', 'customFlag', 'past', 'route', 'stamps', 'theirs', 'title'],
    )
  })

  test('fast backward reachability matches textbook full BFS on 50 random maze/island/cut-off grids', () => {
    const r = random(987654)
    const W = 24
    const H = 24
    for (let t = 0; t < 50; t++) {
      const land = flatLand(W, H, {
        start: [1, 1],
        goods: [[1, 2]],
        sites: [
          { at: [22, 22], door: [22, 22], kind: 'tomb', duty: 'reach' },
          { at: [22, 1], door: [22, 1], kind: 'ruins', duty: 'tell' },
          { at: [1, 22], door: [1, 22], kind: 'ruins', duty: 'tell' },
          { at: [12, 12], door: [12, 12], kind: 'hamlet', duty: 'tell' },
        ],
      })
      const cells = []
      for (let z = 0; z < H; z++) {
        for (let x = 0; x < W; x++) {
          if ((x === 1 && z === 1) || (x === 1 && z === 2)) continue
          if (r.chance(0.32)) cells.push([x, z, 3, 0])
        }
      }
      const res = toGameMap({ version: 4, seed: land.seed, heights: [], cells, buildings: [] }, { land, catalog })
      // Textbook full BFS over the same edited grid
      const waterSet = new Set(cells.map(([x, z]) => `${x},${z}`))
      const okTile = (x, z) => x >= 0 && x < W && z >= 0 && z < H && !waterSet.has(`${x},${z}`)
      const vis = new Set(['1,1'])
      const q = [[1, 1]]
      for (let i = 0; i < q.length; i++) {
        const [cx, cz] = q[i]
        for (const [dx, dz] of [
          [0, -1],
          [1, 0],
          [0, 1],
          [-1, 0],
        ]) {
          const nx = cx + dx
          const nz = cz + dz
          const k = `${nx},${nz}`
          if (okTile(nx, nz) && !vis.has(k)) {
            vis.add(k)
            q.push([nx, nz])
          }
        }
      }
      const tombOpen = vis.has('22,22')
      assert.equal(
        res.refusals.some((x) => x.reason === 'tomb_cut_off'),
        !tombOpen,
        `maze ${t}: tomb reachability mismatch`,
      )
      const expCut = []
      if (!vis.has('12,12')) expCut.push('hamlet')
      if (!vis.has('22,1') && !vis.has('1,22')) expCut.push('ruins')
      assert.deepEqual(res.notices.cutOff, expCut, `maze ${t}: tell cutOff mismatch`)
    }
  })
})

describe('immutability, determinism, versions, edge inputs, and compat.json browser support', () => {
  test('never mutates input world (deep-frozen) and gives identical text regardless of look key order', () => {
    const land = flatLand(20, 20)
    const makeWorld = (look) =>
      deepFreeze({
        version: 4,
        seed: land.seed,
        heights: [[10, 10, 5]],
        cells: [[2, 2, 1, 0]],
        buildings: [
          {
            at: [5, 5],
            use: 'house',
            storeys: [{ rows: ['###', '#.#', '#d#'], things: [{ piece: 'bed', at: [1, 1], facing: 'south' }] }],
            look,
          },
        ],
      })
    const resA = toGameMap(makeWorld({ cover: 'tile', form: 'gable', roof_colour: 'slate' }), {
      land,
      catalog,
      title: '家',
      author: '人',
    })
    const resB = toGameMap(makeWorld({ roof_colour: 'slate', form: 'gable', cover: 'tile' }), {
      land,
      catalog,
      title: '家',
      author: '人',
    })
    assert.equal(resA.ok, true)
    assert.equal(resA.text, resB.text)
  })

  test('refuses versions 1 to 3 and unknown versions; checks lone surrogate, malformed shapes, missing seed, and partial land', () => {
    const land = flatLand(12, 12)
    assert.equal(isValidMapName('a\ud800b'), false)

    for (const oldVer of [1, 2, 3, 9]) {
      assert.equal(
        toGameMap({ version: oldVer, seed: land.seed, heights: [], cells: [], buildings: [] }, { land, catalog })
          .refusals[0].reason,
        'version',
        `version ${oldVer} refused`,
      )
    }
    assert.equal(
      toGameMap({ version: 4, heights: [], cells: [], buildings: [] }, { land, catalog }).refusals[0].reason,
      'unreadable',
    )
    assert.equal(
      toGameMap(
        { version: 4, seed: land.seed, revision: 123, heights: [], cells: [], buildings: [] },
        { land, catalog },
      ).refusals[0].reason,
      'other_land',
    )
    assert.equal(
      toGameMap({ version: 4, seed: land.seed, heights: 'bad', cells: [], buildings: [] }, { land, catalog })
        .refusals[0].reason,
      'unreadable',
    )

    const partial = toGameMap(
      { version: 4, seed: land.seed, heights: [], cells: [], buildings: [] },
      {
        land: {
          seed: land.seed,
          fingerprint: land.fingerprint,
          width: 8,
          height: 8,
          heightAt: () => 4,
          groundAt: () => 'grass',
          standingAt: () => 'none',
        },
        catalog,
      },
    )
    assert.equal(partial.ok, true)
    assert.deepEqual(partial.notices.unchecked, ['start', 'goods', 'sites'])
  })

  test('uses no syntax newer than world/compat.json floor, freezes GAME_SUPPORT, and runs inlined in a classic script', async () => {
    assert.equal(Object.isFrozen(GAME_SUPPORT), true)

    const targets = Object.entries(compatData.floor).map(
      ([browser, version]) => (browser === 'safari_ios' ? 'ios' : browser) + version,
    )
    const source = readFileSync(join(SHARED_DIR, 'game-map.mjs'), 'utf8').replaceAll('\\p{', 'p{')
    const [plain, old] = await Promise.all(
      ['esnext', targets].map((target) => transform(source, { loader: 'js', target, logLevel: 'silent' })),
    )
    assert.equal(old.code, plain.code, 'game-map.mjs uses syntax newer than compat.json floor')

    const stripEsm = (file) =>
      readFileSync(join(SHARED_DIR, file), 'utf8')
        .replace(/^import [^\n]*\n/gm, '')
        .replace(/^export /gm, '')
    const combined = [
      stripEsm('work.mjs'),
      stripEsm('exterior.mjs'),
      stripEsm('building.mjs'),
      stripEsm('game-map.mjs'),
    ].join('\n')
    const sandbox = vm.createContext({ structuredClone, TextEncoder })
    const api = vm.runInContext(`'use strict';\n${combined}\n({ toGameMap, isValidMapName, GAME_SUPPORT })`, sandbox, {
      filename: 'combined-game-map.js',
    })
    const land = flatLand(12, 12)
    const out = api.toGameMap(
      { version: 4, seed: land.seed, heights: [], cells: [[3, 3, 1, 0]], buildings: [] },
      { land, catalog, title: '試作', author: '作者' },
    )
    assert.equal(out.ok, true)
    assert.equal(api.isValidMapName('テスト'), true)
  })
})

describe('fromGameMap, cleanMapName, checkMapName, and cartway/footway handling', () => {
  test('cleanMapName strips forbidden control/bidi/surrogate chars and checkMapName counts code points', () => {
    assert.deepEqual(checkMapName(''), { ok: true, length: 0, tooLong: false, badChars: false })
    assert.deepEqual(checkMapName('🏠'.repeat(60)), { ok: true, length: 60, tooLong: false, badChars: false })
    assert.deepEqual(checkMapName('🏠'.repeat(61)), { ok: false, length: 61, tooLong: true, badChars: false })
    const dirty = 'みなと\u202eの\x07地図\u200e\u2066\ud800'
    assert.equal(checkMapName(dirty).badChars, true)
    const cleaned = cleanMapName(dirty)
    assert.equal(cleaned.removed, true)
    assert.equal(cleaned.text, 'みなとの地図')
    assert.equal(isValidMapName(cleaned.text), true)
    assert.deepEqual(cleanMapName('そのままの題名'), { text: 'そのままの題名', removed: false })
  })

  test('fromGameMap round-trips every accepted goccha.map from game-map-answers.json and handles omitted optional fields', () => {
    const newLand = landsById.get('new-land-town')
    assert.ok(newLand, 'new-land-town land exists')
    const rtCases = answersData.cases.filter(
      (c) => !c.studio_parity && !c.name.startsWith('building-') && c.answer.full?.stage === 'ok' && c.map_text,
    )
    assert.ok(rtCases.length >= 6)
    for (const c of rtCases) {
      const land = landsById.get(c.land_id)
      const parsed = fromGameMap(c.map_text, { land })
      assert.equal(parsed.ok, true, `${c.name}: fromGameMap failed: ${JSON.stringify(parsed)}`)
      const again = toGameMap(
        { version: 4, seed: land.seed, heights: parsed.heights, cells: parsed.cells, buildings: [] },
        { land, catalog, title: parsed.title, author: parsed.author },
      )
      assert.equal(again.ok, true, `${c.name}: re-export failed: ${JSON.stringify(again.refusals)}`)
      assert.equal(again.gameAcceptsToday, true)
    }

    // Minimal hand-edited goccha.map (omits title, author, heights, ground, standing, buildings).
    const minimal = JSON.stringify({
      format: 'goccha.map',
      version: 1,
      land: { seed: newLand.seed, fingerprint: newLand.fingerprint },
      ground: [[4, 4, 'dirt']],
    })
    const resMin = fromGameMap(minimal, { land: newLand })
    assert.equal(resMin.ok, true)
    assert.equal(resMin.title, '')
    assert.equal(resMin.author, '')
    assert.deepEqual(resMin.heights, [])
    assert.deepEqual(resMin.cells, [[4, 4, 2, 0]])
  })

  // The studio opens what the game plays, as the game has it, and nothing the game would not read or not draw.
  test('files written by hand: opened and refused as the game does, and what is opened is the same map', () => {
    assert.ok(answersData.files.length >= 20)
    const taken = answersData.files.filter((f) => f.answer.stage === 'ok')
    assert.ok(taken.length >= 6 && taken.length < answersData.files.length)
    for (const file of answersData.files) {
      const land = landsById.get(file.land_id)
      const got = fromGameMap(file.text, { land })
      assert.equal(got.ok, file.answer.stage === 'ok', `${file.name}: ${JSON.stringify(got)}`)
      if (!got.ok) continue
      const { changed_cells: cells, changed_corners: corners } = file.answer.result
      assert.deepEqual([got.cells.length, got.heights.length], [cells, corners], file.name)
      const again = toGameMap(
        { version: 4, seed: land.seed, heights: got.heights, cells: got.cells, buildings: [] },
        { land, catalog, title: got.title, author: got.author },
      )
      assert.equal(again.gameAcceptsToday, true, `${file.name}: ${JSON.stringify(again.refusals)}`)
      const back = fromGameMap(again.text, { land })
      assert.deepEqual(back, got, `${file.name}: the same map a second time`)
    }
  })

  test('the file for the studio alone is of a format the game leaves off its list of maps', () => {
    const { listed } = answersData.files.find((f) => f.name === 'kept-by-the-studio').answer
    const bare = answersData.files.find((f) => f.name === 'kept-by-the-studio-without-its-format').answer
    assert.deepEqual([listed, bare.listed], [false, true])
  })

  test('a way that is shut: names what shuts it, all of it the visitor’s own, and each cell of a thin wall opens it', () => {
    const between = (dice, low, high) => low + dice.below(high - low + 1)
    const r = random(20261226)
    for (let t = 0; t < 60; t++) {
      const target = [between(r, 20, 28), between(r, 20, 28)]
      const land = flatLand(32, 32, {
        start: [4, 4],
        goods: [[4, 5]],
        sites: [{ at: target, door: target, kind: 'crypt', duty: 'reach' }],
      })
      const [cx, cz] = r.chance(0.5) ? land.start : target
      const [left, top, right, bottom] = [
        cx - between(r, 1, 3),
        cz - between(r, 1, 3),
        cx + between(r, 1, 3),
        cz + between(r, 2, 3),
      ]
      const ring = []
      for (let z = top; z <= bottom; z++)
        for (let x = left; x <= right; x++)
          if (x === left || x === right || z === top || z === bottom) ring.push([x, z, ...r.pick([[3, 0], [0, 4], [1, 1]])]) // prettier-ignore
      // Something elsewhere that shuts nothing.
      const cells = [...ring, [12, 14, 3, 0], [13, 14, 3, 0]]
      const map = (some) =>
        toGameMap({ version: 4, seed: land.seed, heights: [], cells: some, buildings: [] }, { land, catalog })
      const refusal = map(cells).refusals.find((x) => x.reason === 'tomb_cut_off')
      assert.ok(refusal, `ring ${t} shuts the way`)
      const sides = ring.filter(([x, z]) => !((x === left || x === right) && (z === top || z === bottom)))
      assert.deepEqual(new Set(refusal.barrier.map(String)), new Set(sides.map(([x, z]) => `${x},${z}`)), `ring ${t}`)
      const [ox, oz] = r.pick(refusal.barrier)
      const opened = map(cells.filter(([x, z]) => x !== ox || z !== oz))
      assert.deepEqual(opened.refusals, [], `ring ${t} opened at ${ox},${oz}`)
    }
  })

  test('fromGameMap refuses damaged, work, non-map, old-land, unknown fields, buildings, unknown ground/standing, protected, unsupported', () => {
    const land = landsById.get('new-land-town')
    const base = {
      format: 'goccha.map',
      version: 1,
      title: 'テスト',
      author: 'みなと',
      land: { seed: land.seed, fingerprint: land.fingerprint },
      heights: [],
      ground: [],
      standing: [],
      buildings: [],
    }
    const read = (obj, opts = {}) => fromGameMap(typeof obj === 'string' ? obj : JSON.stringify(obj), { land, ...opts })

    assert.equal(read('{broken').reason, 'damaged')
    assert.equal(read('[]').reason, 'damaged')
    assert.equal(read({ format: 'goccha.building', version: 1 }).reason, 'work_file')
    assert.equal(read({ hello: 'world' }).reason, 'not_map')
    assert.equal(read({ ...base, version: 2 }).reason, 'version')
    assert.equal(read({ ...base, extra: 1 }).reason, 'unknown_field')
    assert.equal(read({ ...base, land: { seed: land.seed, fingerprint: '0000000000000000' } }).reason, 'other_land')
    assert.equal(read({ ...base, title: 'a'.repeat(61) }).reason, 'name')
    assert.equal(read({ ...base, author: 'a\u202eb' }).reason, 'name')
    assert.equal(
      read({ ...base, buildings: [{ at: [2, 2], use: 'house', storeys: [{ rows: ['###', '#d#'] }] }] }).reason,
      'buildings_unsupported',
    )
    assert.equal(read({ ...base, ground: [[4, 4, 'cartway']] }).reason, 'unknown_ground')
    assert.equal(read({ ...base, ground: [[4, 4, 'lava']] }).reason, 'unknown_ground')
    assert.equal(read({ ...base, standing: [[4, 4, 'entrance']] }).reason, 'unknown_standing')
    // What every object of JavaScript has is no name either, and neither is a number that a list would take.
    for (const name of ['constructor', '__proto__', 'toString', 'hasOwnProperty', 'valueOf', '0', '']) {
      assert.equal(read({ ...base, ground: [[4, 4, name]] }).reason, 'unknown_ground', name)
      assert.equal(read({ ...base, standing: [[4, 4, name]] }).reason, 'unknown_standing', name)
    }
    for (const value of [0, 1, null, ['road'], {}, true]) {
      assert.equal(read({ ...base, ground: [[4, 4, value]] }).reason, 'unreadable')
      assert.equal(read({ ...base, standing: [[4, 4, value]] }).reason, 'unreadable')
    }
    assert.equal(read({ ...base, ground: [[8, 8, 'road']] }).reason, 'protected')
    assert.equal(read({ ...base, heights: [[8, 8, 5]] }).reason, 'protected')
    assert.equal(read({ ...base, standing: [[4, 4, 'stones']] }).reason, 'unsupported')
    assert.equal(read({ ...base, ground: [[4, 4, 'water']], standing: [[4, 4, 'tree']] }).reason, 'unsupported')
    assert.equal(read('x'.repeat(500_001)).reason, 'too_large')
  })
})
