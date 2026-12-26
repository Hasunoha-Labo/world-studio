// The record of the game's land and the script that takes it (world/land.py), without the game: what the lock
// says of world/data.json, and what `drift` tells of another commit, asked of a small made-up repository.
// What the land and its town are like on the page is in world/land-tests.cjs.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('../..', import.meta.url))
const FILES = ['data.json', 'land.lock.json', 'meshes.gz']
const read = (path) => JSON.parse(readFileSync(path, 'utf8'))
const data = read(join(ROOT, 'world/data.json'))
const lock = read(join(ROOT, 'world/land.lock.json'))

// What the game builds its houses from, besides the shapes and colours of their parts.
const HOUSES = [
  'client/furniture/catalog.json',
  'content/houses/houses.json',
  'crates/map/src/building.rs',
  'crates/sim/definitions/src/house.rs',
  'crates/sim/src/explore/area/buildings.rs',
  'crates/sim/src/explore/house.rs',
]

const temps = []
after(() => {
  for (const dir of temps) rmSync(dir, { recursive: true, force: true })
})
// Copies of the three files, and `land.py` run on them. No checkout of the game is ever found.
function copies() {
  const dir = mkdtempSync(join(tmpdir(), 'goccha-land-'))
  temps.push(dir)
  for (const name of FILES) copyFileSync(join(ROOT, 'world', name), join(dir, name))
  const at = (name) => join(dir, name)
  const run = (action, ...rest) =>
    spawnSync(
      'python3',
      [join(ROOT, 'world/land.py'), action, ...rest, '--data', at('data.json'), '--lock', at('land.lock.json'), '--meshes', at('meshes.gz')],
      { encoding: 'utf8', env: { ...process.env, GOCCHA_V2: join(dir, 'nowhere') } },
    ) // prettier-ignore
  return { dir, at, run }
}

test('check: the record is what the lock says, without the game', () => {
  const { run } = copies()
  const { status, stdout, stderr } = run('check')
  assert.equal(status, 0, stderr)
  assert.ok(stdout.includes(data.land.fingerprint) && stdout.includes(`${data.buildings.length} buildings`), stdout)
  assert.equal(data.town.buildings.length, data.buildings.length)
})

test('check: another byte, another lock, or a link in the place of a file is refused in words', () => {
  const broken = {
    'a byte of the land': ({ at }) => {
      const raw = readFileSync(at('data.json'))
      raw[raw.length >> 1] ^= 1
      writeFileSync(at('data.json'), raw)
    },
    'a byte of the shapes': ({ at }) => {
      const raw = readFileSync(at('meshes.gz'))
      raw[raw.length >> 1] ^= 1
      writeFileSync(at('meshes.gz'), raw)
    },
    'the fingerprint of the lock': ({ at }) => {
      const other = { ...lock, land: { ...lock.land, fingerprint: '0'.repeat(16) } }
      writeFileSync(at('land.lock.json'), JSON.stringify(other))
    },
    'a link for the lock': ({ at }) => {
      rmSync(at('land.lock.json'))
      symlinkSync(join(ROOT, 'world/land.lock.json'), at('land.lock.json'))
    },
    'no land at all': ({ at }) => rmSync(at('data.json')),
  }
  for (const [what, spoil] of Object.entries(broken)) {
    const copy = copies()
    spoil(copy)
    const { status, stderr } = copy.run('check')
    assert.notEqual(status, 0, what)
    assert.match(stderr, /^land\.py: /, what)
    assert.doesNotMatch(stderr, /Traceback/, what)
  }
})

test('drift: says in words what another commit of the game changes, and nothing when nothing did', () => {
  const { dir, at, run } = copies()
  const game = join(dir, 'some game')
  const who = ['-c', 'user.name=test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false']
  const git = (...args) => {
    const { status, stdout, stderr } = spawnSync('git', ['-C', game, ...who, ...args], { encoding: 'utf8' })
    assert.equal(status, 0, stderr)
    return stdout.trim()
  }
  const commit = (files) => {
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(join(game, path)), { recursive: true })
      writeFileSync(join(game, path), text)
    }
    git('add', '-A')
    git('commit', '-qm', 'x')
    return git('rev-parse', 'HEAD')
  }
  mkdirSync(game)
  git('init', '-q')
  const land = { ...data.land, size: data.size }
  const first = commit({
    'crates/map/land.json': JSON.stringify(land),
    'crates/map/src/draw.rs': 'rules',
    'client/exterior/roofs.json': 'tiles',
    'client/assets/v2/terrain/tile_setts.png': 'setts',
    ...Object.fromEntries(HOUSES.map((path) => [path, 'one storey'])),
  })
  writeFileSync(at('land.lock.json'), JSON.stringify({ ...lock, commit: first }))
  const same = run('drift', game, 'HEAD')
  assert.equal(same.status, 0, same.stderr)
  assert.match(same.stdout, /^no land changes/)

  // Each of these alone changes the houses `take` brings, and leaves the land as it is.
  for (const path of HOUSES) {
    commit({ [path]: 'two storeys' })
    const { stdout } = run('drift', game, 'HEAD')
    assert.match(stdout, /^land changes/, path)
    assert.ok(stdout.includes(path), `${path} in ${stdout}`)
    commit({ [path]: 'one storey' })
  }

  const [x, z] = land.start
  commit({
    'crates/map/land.json': JSON.stringify({
      ...land,
      fingerprint: 'f'.repeat(16),
      start: [x + 1, z],
      sites: [...land.sites, { at: [1, 1], door: [1, 1], kind: 'observatory', duty: 'none' }],
    }),
    'crates/map/src/draw.rs': 'other rules',
    'client/exterior/roofs.json': 'other tiles',
    'client/assets/v2/terrain/tile_setts.png': 'other setts',
  })
  const { status, stdout, stderr } = run('drift', game, 'HEAD')
  assert.equal(status, 0, stderr)
  for (const said of [
    'f'.repeat(16),
    `${x + 1}, ${z}`,
    'observatory: 0 -> 1',
    'draw.rs',
    'roofs.json',
    'tile_setts.png',
  ])
    assert.ok(stdout.includes(said), `${said} in ${stdout}`)
})
