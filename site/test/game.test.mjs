// Taking over the game's furniture, exterior parts, shades and expected exterior answers (world/game.py):
// plain-text line-oriented JSON files without inner commit hashes, minimal checked lockfile, clock-shifted
// byte-identical takes, upstream consistency guards, byte-for-byte tamper/symlink/permission checks without
// tracebacks, and complete drift reports with no raw JSON.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  chmodSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { after, before, describe, test } from 'node:test'

const ROOT = fileURLToPath(new URL('../..', import.meta.url))
const GAME_PY = join(ROOT, 'world/game.py')
const LOCK_FILE = join(ROOT, 'world/game.lock.json')
const KIT_DIR = join(ROOT, 'world/kit')

function runGame(args, env = {}) {
  return spawnSync('python3', [GAME_PY, ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    env: { ...process.env, GOCCHA_V2: '/nonexistent-goccha-v2', ...env },
  })
}

function runGameWithShiftedClock(args, shiftSeconds) {
  const code = `
import datetime, runpy, sys, time
real_time = time.time
real_ns = time.time_ns
time.time = lambda: real_time() + ${shiftSeconds}
time.time_ns = lambda: real_ns() + ${shiftSeconds} * 1_000_000_000
class ShiftedDateTime(datetime.datetime):
    @classmethod
    def now(cls, tz=None):
        return super().fromtimestamp(time.time(), tz=tz)
    @classmethod
    def utcnow(cls):
        return super().fromtimestamp(time.time(), tz=datetime.timezone.utc).replace(tzinfo=None)
datetime.datetime = ShiftedDateTime
sys.argv = [sys.argv[1], *sys.argv[2:]]
runpy.run_path(sys.argv[0], run_name="__main__")
`
  return spawnSync('python3', ['-c', code, GAME_PY, ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    env: { ...process.env, GOCCHA_V2: '/nonexistent-goccha-v2', PYTHONHASHSEED: '4242' },
  })
}

function git(repo, ...args) {
  const out = spawnSync('git', ['-C', repo, ...args], {
    encoding: 'utf8',
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'Test',
      GIT_AUTHOR_EMAIL: 'test@example.invalid',
      GIT_COMMITTER_NAME: 'Test',
      GIT_COMMITTER_EMAIL: 'test@example.invalid',
    },
  })
  assert.equal(out.status, 0, out.stderr || out.stdout)
  return out.stdout.trim()
}

function writeText(root, relPath, text) {
  const full = join(root, relPath)
  mkdirSync(dirname(full), { recursive: true })
  writeFileSync(full, text)
}

function writeJson(root, relPath, value) {
  writeText(root, relPath, JSON.stringify(value, null, 2) + '\n')
}

function commitToOrigin(repo, message) {
  git(repo, 'add', '-A')
  git(repo, 'commit', '-m', message)
  const head = git(repo, 'rev-parse', 'HEAD')
  git(repo, 'update-ref', 'refs/remotes/origin/main', head)
  return head
}

function seedFixtureGame(repo, variant = 'v1') {
  const isV2 = variant === 'v2'
  const pieces = [
    {
      id: 'bed',
      name_ja: 'ベッド',
      kind: 'bed',
      mount: 'floor',
      file: 'pieces/bed.json',
      cells: [[0, 0]],
      colour: { table: 'material', slot: 'timber', choices: ['wood'], default: 'wood' },
    },
    {
      id: 'table',
      name_ja: isV2 ? '大きな卓' : '卓',
      kind: 'table',
      mount: 'floor',
      file: 'pieces/table.json',
      cells: [[0, 0]],
      colour: null,
    },
    ...(isV2
      ? [
          {
            id: 'lamp',
            name_ja: '置き灯り',
            kind: 'light',
            mount: 'top',
            file: 'pieces/lamp.json',
            cells: [[0, 0]],
            colour: null,
          },
        ]
      : [
          {
            id: 'stool',
            name_ja: '丸椅子',
            kind: 'seat',
            mount: 'floor',
            file: 'pieces/stool.json',
            cells: [[0, 0]],
            colour: null,
          },
        ]),
  ]

  writeJson(repo, 'client/furniture/catalog.json', {
    schema: 'goccha.furniture',
    version: 1,
    geometry: isV2 ? 'quads and loose' : 'quads only',
    swatch: isV2 ? 'sRGB, metalness, roughness, glow, opacity' : 'sRGB, metalness, roughness, glow',
    walker_width: 0.640625,
    storey: { height: 1.25 },
    mounts: { floor: '床置き', top: '天板の上' },
    kinds: { bed: '寝具', table: '卓と机', seat: '腰掛け', light: '灯り' },
    rooms: { inn: { timber: 'wood' }, tavern: { timber: 'wood' } },
    colours: {
      material: {
        wood: { name_ja: '木', keys: { mat_primary_matte: [isV2 ? 'aa7744' : '996633', 0, 0.94, 0] } },
      },
    },
    ...(isV2 ? { physics: { gravity: 9.8 } } : {}),
    pieces,
  })
  // Shape-only change on `bed` in v2 (catalog row for `bed` stays identical).
  writeJson(repo, 'client/furniture/pieces/bed.json', {
    id: 'bed',
    unit: 0.03125,
    origin: [0, 0, 0],
    keys: [{ key: 'mat_primary_matte', fixed: null }],
    quads: [2, isV2 ? 10 : 8, 0, 0, 16, 16, 0],
  })
  // Catalog-only change on `table` in v2 (shape for `table` stays identical).
  writeJson(repo, 'client/furniture/pieces/table.json', {
    id: 'table',
    unit: 0.03125,
    origin: [0, 0, 0],
    keys: [{ key: 'oak', fixed: ['774411', 0, 0.94, 0] }],
    quads: [2, 12, 0, 0, 16, 16, 0],
  })
  if (isV2) {
    unlinkSync(join(repo, 'client/furniture/pieces/stool.json'))
    writeJson(repo, 'client/furniture/pieces/lamp.json', {
      id: 'lamp',
      unit: 0.03125,
      origin: [0, 0, 0],
      keys: [{ key: 'warm', fixed: ['ffd98a', 0, 0.94, 2] }],
      quads: [2, 4, 0, 0, 4, 4, 0],
    })
  } else {
    writeJson(repo, 'client/furniture/pieces/stool.json', {
      id: 'stool',
      unit: 0.03125,
      origin: [0, 0, 0],
      keys: [{ key: 'oak', fixed: ['885522', 0, 0.94, 0] }],
      quads: [2, 6, 0, 0, 8, 8, 0],
    })
  }

  // `wall_slot_only` keeps identical raw rects in v1 and v2 while its resolved colour slot changes (`plaster` -> `trim`).
  const wallParts = isV2
    ? {
        wall_smooth_plain: [4, 0, -12, 0, 24, 40, 1],
        wall_slot_only: [4, 0, -16, 0, 32, 40, 0],
        wall_smooth_door: [4, 0, -12, 0, 4, 40, 1],
      }
    : {
        wall_smooth_plain: [4, 0, -16, 0, 32, 40, 0],
        wall_slot_only: [4, 0, -16, 0, 32, 40, 0],
      }
  writeJson(repo, 'client/exterior/catalog.json', {
    schema: 'goccha.exterior',
    version: 1,
    unit: 0.03125,
    storey: 40,
    layers: { wall: 0, roof: 2 },
    groups: { wall: '壁' },
    pictures: { wall: '壁の 1 マス' },
    rules: { largest: 16, highest: 3, apart: isV2 ? 12 : 10 },
    slots: { plaster: 'wall_colour', trim: 'trim_colour' },
    fixed: { cream: ['efe0bd', 0] },
    look: {
      wall_colour: {
        group: 'wall',
        name_ja: '壁の色',
        choices: 'colours',
        default: isV2 ? 'ochre' : 'cream',
        optional: false,
        storeys: true,
        own: null,
      },
    },
    clashes: isV2
      ? [{ hides: 'shutters', when: { windows: ['wide', 'arched'] } }]
      : [{ hides: 'shutters', when: { windows: ['wide'] } }],
    coverings: {},
    runs: {},
    taken: {},
    free: {},
    choices: { walls: { smooth: '漆喰' } },
    colours: {
      cream: { name_ja: '生成り', tone: 'warm', glow: 0, shades: { '': 'efe0bd', d: 'd7caaa' } },
      ...(isV2 ? { ochre: { name_ja: '黄土', tone: 'warm', glow: 0, shades: { '': 'c99a4e', d: 'b58b46' } } } : {}),
    },
    trades: {
      inn: { name_ja: '宿屋', groups: [[{ wall_colour: [isV2 ? 'ochre' : 'cream'] }]] },
    },
    ...(isV2 ? {} : { legacy: { old_flag: true } }),
    sets: {
      walls: { file: 'parts/walls.json', bytes: 100, parts: Object.keys(wallParts) },
    },
  })
  writeJson(repo, 'client/exterior/parts/walls.json', {
    keys: isV2 ? ['trim', 'plaster'] : ['plaster'],
    parts: wallParts,
  })
  writeJson(repo, 'client/exterior/shades.json', {
    parts: {
      wall_smooth_plain: [4, 0, -16, 0, 32, isV2 ? 38 : 40],
    },
  })
  // Duplicate-input damaged entries: v1 has two identical `{}` cases; v2 removes one of the duplicates.
  const dupDamaged = [{}, ['storeys is not a list'], '']
  writeJson(repo, 'client/exterior/tests/plans.json', {
    note: isV2 ? 'fixture plans v2' : 'fixture plans v1',
    plans: [[{ storeys: [{ rows: ['#'] }] }, isV2 ? 5 : 4, isV2 ? 'bbb' : 'aaa']],
    looks: [['inn', 0, { wall_colour: [isV2 ? 'ochre' : 'cream'] }]],
    damaged: isV2 ? [dupDamaged] : [dupDamaged, dupDamaged],
  })

  writeText(repo, 'tools/art/exterior/plan.py', isV2 ? '# plan v2\n' : '# plan v1\n')
  writeText(repo, 'tools/art/exterior/looks.py', '# looks v1\n')
  writeText(repo, 'client/exterior/exterior_plan.gd', isV2 ? '# gd plan v2\n' : '# gd plan v1\n')
  writeText(repo, 'client/exterior/exterior.gd', '# gd exterior v1\n')
  writeText(repo, 'crates/map/src/walls.rs', isV2 ? '// walls v2\n' : '// walls v1\n')
  writeText(repo, 'crates/map/src/building.rs', '// building v1\n')

  writeJson(repo, 'tools/map-samples/walls/plans.json', {
    format: 'goccha.wall-answers',
    version: 1,
    ...(isV2 ? { note: 'updated wall note' } : {}),
    plans: {
      house: {
        about: 'fixture wall sample',
        storeys: [
          {
            rows: ['###', '#.#', isV2 ? '###' : '#d#'],
            north: ['###', '...', '...', isV2 ? '###' : '#d#'],
            west: ['#..#', '#..#', '#..#'],
            solid: ['...', '...', '...'],
          },
        ],
      },
    },
  })
}

function assertCleanFailure(res, pattern) {
  assert.notEqual(res.status, 0, `expected failure, got stdout: ${res.stdout}`)
  assert.equal(res.stderr.includes('Traceback'), false, `unexpected traceback:\n${res.stderr}`)
  assert.match(res.stderr, pattern)
}

function initFixtureRepo(dir) {
  mkdirSync(dir, { recursive: true })
  git(dir, 'init', '-b', 'main')
  seedFixtureGame(dir, 'v1')
  commitToOrigin(dir, 'first assets')
  return dir
}

let scratch
before(() => {
  scratch = mkdtempSync(join(tmpdir(), 'game-take-test-'))
})
after(() => {
  if (scratch) rmSync(scratch, { recursive: true, force: true })
})

describe('game assets locked in this repository', () => {
  test('check succeeds offline without goccha-v2; files are line-oriented plain JSON without inner commit hashes', () => {
    const res = runGame(['check'])
    assert.equal(res.status, 0, res.stderr || res.stdout)
    assert.match(res.stdout, /^kits match game\.lock\.json at [0-9a-f]{8} \(4 files, /)

    const lock = JSON.parse(readFileSync(LOCK_FILE, 'utf8'))
    assert.deepEqual(Object.keys(lock).toSorted(), ['commit', 'files'])

    const rawFurniture = readFileSync(join(KIT_DIR, 'furniture.json'), 'utf8')
    const rawExterior = readFileSync(join(KIT_DIR, 'exterior.json'), 'utf8')
    const rawPlans = readFileSync(join(KIT_DIR, 'exterior-plans.json'), 'utf8')
    const rawWalls = readFileSync(join(KIT_DIR, 'wall-plans.json'), 'utf8')

    const furniture = JSON.parse(rawFurniture)
    const exterior = JSON.parse(rawExterior)
    const plans = JSON.parse(rawPlans)
    const walls = JSON.parse(rawWalls)

    assert.equal('commit' in furniture, false)
    assert.equal('commit' in exterior, false)
    assert.equal('commit' in plans, false)
    assert.equal('commit' in walls, false)

    assert.equal(walls.format, 'goccha.wall-answers')
    assert.ok(Object.keys(walls.plans).length >= 25)
    assert.ok(rawWalls.split('\n').length > Object.keys(walls.plans).length)

    assert.ok(furniture.catalog.pieces.length >= 231)
    assert.equal(Object.keys(furniture.pieces).length, furniture.catalog.pieces.length)
    assert.ok(rawFurniture.split('\n').length > furniture.catalog.pieces.length * 2)

    assert.ok(Object.keys(exterior.catalog.look).length >= 53)
    assert.ok(Object.keys(exterior.sets).length >= 18)
    assert.ok(Object.keys(exterior.shades.parts).length > 1000)
    assert.ok(rawExterior.split('\n').length > 4000)

    assert.ok(plans.plans.length >= 105)
    assert.ok(plans.looks.length >= 40)
    assert.ok(plans.damaged.length >= 507)
    assert.ok(rawPlans.split('\n').length >= plans.plans.length + plans.looks.length + plans.damaged.length)
  })
})

describe('game.py take, check and drift', () => {
  test('take rejects unlisted files, missing exterior set parts, broken or dangling loose lists, and malformed assets without tracebacks', () => {
    const baseRepo = initFixtureRepo(join(scratch, 'guard-repo'))
    const lockPath = join(scratch, 'guard.lock.json')
    const kitDir = join(scratch, 'guard-kit')

    const mutateAndTake = (name, mutate, pattern) => {
      git(baseRepo, 'checkout', '-B', name, 'main')
      mutate(baseRepo)
      const ref = commitToOrigin(baseRepo, name)
      assertCleanFailure(runGame(['take', '--lock', lockPath, '--kit', kitDir, baseRepo, ref]), pattern)
      git(baseRepo, 'checkout', 'main')
    }

    mutateAndTake(
      'unlisted-piece',
      (r) => writeJson(r, 'client/furniture/pieces/orphan.json', { id: 'orphan', quads: [] }),
      /furniture catalog and pieces\/ disagree on client\/furniture\/pieces\/orphan\.json/,
    )
    mutateAndTake(
      'unlisted-set',
      (r) => writeJson(r, 'client/exterior/parts/orphan.json', { keys: [], parts: {} }),
      /exterior catalog and parts\/ disagree on client\/exterior\/parts\/orphan\.json/,
    )
    mutateAndTake(
      'missing-exterior-part',
      (r) => {
        const cat = JSON.parse(readFileSync(join(r, 'client/exterior/catalog.json'), 'utf8'))
        cat.sets.walls.parts.push('ghost_part')
        writeJson(r, 'client/exterior/catalog.json', cat)
      },
      /exterior set walls part list disagrees with catalog/,
    )
    mutateAndTake(
      'missing-loose-piece',
      (r) => {
        const bed = JSON.parse(readFileSync(join(r, 'client/furniture/pieces/bed.json'), 'utf8'))
        bed.loose = [['ghost_piece', 0, 0, 0, 0, 0, 0, 1, 1]]
        writeJson(r, 'client/furniture/pieces/bed.json', bed)
      },
      /furniture piece bed names missing loose piece ghost_piece/,
    )
    mutateAndTake(
      'empty-loose-entry',
      (r) => {
        const bed = JSON.parse(readFileSync(join(r, 'client/furniture/pieces/bed.json'), 'utf8'))
        bed.loose = [[]]
        writeJson(r, 'client/furniture/pieces/bed.json', bed)
      },
      /furniture piece bed has invalid loose entry/,
    )
    mutateAndTake(
      'non-list-loose',
      (r) => {
        const bed = JSON.parse(readFileSync(join(r, 'client/furniture/pieces/bed.json'), 'utf8'))
        bed.loose = 'not-a-list'
        writeJson(r, 'client/furniture/pieces/bed.json', bed)
      },
      /furniture piece bed has invalid loose list/,
    )
    mutateAndTake(
      'malformed-shades',
      (r) => writeJson(r, 'client/exterior/shades.json', { parts: null }),
      /malformed game assets/,
    )
    mutateAndTake(
      'malformed-wall-plans',
      (r) => writeJson(r, 'tools/map-samples/walls/plans.json', { format: 'goccha.wall-answers', plans: {} }),
      /malformed game assets/,
    )
  })

  test('clock-shifted take is byte-identical, check catches tampering, symlinks and unreadable permissions cleanly, and drift reports every byte change without raw JSON', () => {
    const repo = initFixtureRepo(join(scratch, 'game-repo'))
    const lockPath = join(scratch, 'game.lock.json')
    const kitDir = join(scratch, 'kit')

    // Dirty the working tree: take must read via git show/ls-tree only.
    writeFileSync(join(repo, 'client/furniture/catalog.json'), 'not valid json')

    const take1 = runGame(['take', '--lock', lockPath, '--kit', kitDir, repo, 'origin/main'])
    assert.equal(take1.status, 0, take1.stderr)
    const snap1 = {
      lock: readFileSync(lockPath),
      furniture: readFileSync(join(kitDir, 'furniture.json')),
      exterior: readFileSync(join(kitDir, 'exterior.json')),
      plans: readFileSync(join(kitDir, 'exterior-plans.json')),
      walls: readFileSync(join(kitDir, 'wall-plans.json')),
    }

    // Plant stale file, hidden dotfile and subdirectory before second take, and advance clock by +100,000s.
    writeFileSync(join(kitDir, 'stale.json'), '{}')
    writeFileSync(join(kitDir, '.hidden_stale.json'), '{}')
    mkdirSync(join(kitDir, 'stale_dir'), { recursive: true })
    writeFileSync(join(kitDir, 'stale_dir/nested.json'), '{}')

    const take2 = runGameWithShiftedClock(['take', '--lock', lockPath, '--kit', kitDir, repo, 'origin/main'], 100000)
    assert.equal(take2.status, 0, take2.stderr)
    assert.equal(Buffer.compare(snap1.lock, readFileSync(lockPath)), 0)
    assert.equal(Buffer.compare(snap1.furniture, readFileSync(join(kitDir, 'furniture.json'))), 0)
    assert.equal(Buffer.compare(snap1.exterior, readFileSync(join(kitDir, 'exterior.json'))), 0)
    assert.equal(Buffer.compare(snap1.plans, readFileSync(join(kitDir, 'exterior-plans.json'))), 0)
    assert.equal(Buffer.compare(snap1.walls, readFileSync(join(kitDir, 'wall-plans.json'))), 0)
    assert.equal(runGame(['check', '--lock', lockPath, '--kit', kitDir]).status, 0)

    const sameDrift = runGame(['drift', '--lock', lockPath, '--kit', kitDir, repo, 'origin/main'])
    assert.equal(sameDrift.status, 0, sameDrift.stderr)
    assert.match(
      sameDrift.stdout,
      /^no changes between locked .* rule files unchanged \(plan\.py, looks\.py, exterior_plan\.gd, exterior\.gd, walls\.rs, building\.rs\)/,
    )

    // Tamper checks on kit/ entries: extras, dotfiles, subdir, dangling symlink, size/hash, symlinked kit file/dir/lock, unreadable chmod 000.
    for (const extraName of ['extra.json', '.hidden_extra.json']) {
      const p = join(kitDir, extraName)
      writeFileSync(p, '{}')
      assertCleanFailure(runGame(['check', '--lock', lockPath, '--kit', kitDir]), /unrecorded entries/)
      unlinkSync(p)
    }
    mkdirSync(join(kitDir, 'extra_subdir'))
    assertCleanFailure(runGame(['check', '--lock', lockPath, '--kit', kitDir]), /unrecorded entries/)
    rmSync(join(kitDir, 'extra_subdir'), { recursive: true })
    symlinkSync('/nonexistent-target', join(kitDir, 'dangling'))
    assertCleanFailure(runGame(['check', '--lock', lockPath, '--kit', kitDir]), /unrecorded entries/)
    unlinkSync(join(kitDir, 'dangling'))

    // Symlinked kit file pointing outside kit/, symlinked kit dir, symlinked lock file.
    const outsideCopy = join(scratch, 'outside-furniture.json')
    copyFileSync(join(kitDir, 'furniture.json'), outsideCopy)
    unlinkSync(join(kitDir, 'furniture.json'))
    symlinkSync(outsideCopy, join(kitDir, 'furniture.json'))
    assertCleanFailure(runGame(['check', '--lock', lockPath, '--kit', kitDir]), /furniture\.json is not a regular file/)
    unlinkSync(join(kitDir, 'furniture.json'))
    mkdirSync(join(kitDir, 'furniture.json'))
    assertCleanFailure(runGame(['check', '--lock', lockPath, '--kit', kitDir]), /furniture\.json is not a regular file/)
    rmSync(join(kitDir, 'furniture.json'), { recursive: true })
    writeFileSync(join(kitDir, 'furniture.json'), snap1.furniture)

    const linkedKit = join(scratch, 'kit-link')
    symlinkSync(kitDir, linkedKit)
    assertCleanFailure(runGame(['check', '--lock', lockPath, '--kit', linkedKit]), /missing kit folder/)
    unlinkSync(linkedKit)

    const linkedLock = join(scratch, 'lock-link.json')
    symlinkSync(lockPath, linkedLock)
    assertCleanFailure(runGame(['check', '--lock', linkedLock, '--kit', kitDir]), /missing lock file/)
    unlinkSync(linkedLock)

    // Unreadable file and directory must fail in one sentence, never with a traceback.
    const furnPath = join(kitDir, 'furniture.json')
    try {
      chmodSync(furnPath, 0o000)
      assertCleanFailure(runGame(['check', '--lock', lockPath, '--kit', kitDir]), /furniture\.json:/)
    } finally {
      chmodSync(furnPath, 0o644)
    }
    try {
      chmodSync(kitDir, 0o000)
      assertCleanFailure(runGame(['check', '--lock', lockPath, '--kit', kitDir]), /cannot read kit folder/)
    } finally {
      chmodSync(kitDir, 0o755)
    }
    try {
      chmodSync(lockPath, 0o000)
      assertCleanFailure(runGame(['check', '--lock', lockPath, '--kit', kitDir]), /invalid lock file/)
    } finally {
      chmodSync(lockPath, 0o644)
    }

    writeFileSync(furnPath, Buffer.concat([snap1.furniture, Buffer.from(' ')]))
    assertCleanFailure(runGame(['check', '--lock', lockPath, '--kit', kitDir]), /expected .* bytes/)
    const sameLenTamper = Buffer.from(snap1.furniture)
    sameLenTamper[10] = sameLenTamper[10] === 0x20 ? 0x0a : 0x20
    writeFileSync(furnPath, sameLenTamper)
    assertCleanFailure(runGame(['check', '--lock', lockPath, '--kit', kitDir]), /sha256 does not match/)
    unlinkSync(furnPath)
    assertCleanFailure(runGame(['check', '--lock', lockPath, '--kit', kitDir]), /missing kit files/)
    writeFileSync(furnPath, snap1.furniture)

    // Tamper checks on game.lock.json (non-object roots, invalid JSON/UTF-8, extra fields, bad commit, bad types).
    const parsedLock = JSON.parse(snap1.lock.toString('utf8'))
    writeFileSync(lockPath, Buffer.from([0xff, 0xfe]))
    assertCleanFailure(runGame(['check', '--lock', lockPath, '--kit', kitDir]), /^game\.py: invalid lock file/)
    for (const badLockText of [
      '{broken',
      '[]',
      '42',
      'null',
      JSON.stringify({ ...parsedLock, repository: 'other/repo' }),
      JSON.stringify({ ...parsedLock, trees: {} }),
      JSON.stringify({ ...parsedLock, commit: 'not-40-hex' }),
      JSON.stringify({ ...parsedLock, commit: parsedLock.commit.toUpperCase() }),
      JSON.stringify({
        ...parsedLock,
        files: { ...parsedLock.files, 'furniture.json': { ...parsedLock.files['furniture.json'], bytes: true } },
      }),
      JSON.stringify({
        ...parsedLock,
        files: { ...parsedLock.files, 'furniture.json': { ...parsedLock.files['furniture.json'], bytes: -1 } },
      }),
      JSON.stringify({
        ...parsedLock,
        files: { ...parsedLock.files, 'furniture.json': { ...parsedLock.files['furniture.json'], bytes: 1.5 } },
      }),
      JSON.stringify({
        ...parsedLock,
        files: { ...parsedLock.files, 'furniture.json': { ...parsedLock.files['furniture.json'], sha256: 'bad' } },
      }),
    ]) {
      writeFileSync(lockPath, badLockText)
      assertCleanFailure(runGame(['check', '--lock', lockPath, '--kit', kitDir]), /^game\.py: /)
    }

    // Restore valid lock and check.
    writeFileSync(lockPath, snap1.lock)
    assert.equal(runGame(['check', '--lock', lockPath, '--kit', kitDir]).status, 0)

    // Advance synthetic game repo (v2): geometry/swatch, new & removed dict sections, clashes, trades,
    // colour-slot-only part change (`wall_slot_only`), duplicate damaged removal, note change, and 2 rule files.
    git(repo, 'checkout', '--', '.')
    seedFixtureGame(repo, 'v2')
    commitToOrigin(repo, 'second assets and rules')

    const driftV2 = runGame(['drift', '--lock', lockPath, '--kit', kitDir, repo, 'origin/main'])
    assert.equal(driftV2.status, 0, driftV2.stderr)
    assert.equal(/[{}]/.test(driftV2.stdout), false, `raw JSON leaked into drift output:\n${driftV2.stdout}`)
    assert.equal(/exterior part sets/.test(driftV2.stdout), false, `false set change:\n${driftV2.stdout}`)
    for (const expected of [
      /furniture pieces added \(1\): lamp \(置き灯り\)/,
      /furniture pieces removed \(1\): stool \(丸椅子\)/,
      /furniture pieces changed \(2\): bed \(shape\), table \(catalog\)/,
      /furniture colours\.material changed \(1\): wood/,
      /furniture geometry changed/,
      /furniture swatch changed/,
      /furniture physics added \(1\): gravity/,
      /exterior clashes \(1 -> 1\): 1 changed/,
      /exterior legacy removed \(1\): old_flag/,
      /exterior rules changed \(1\): apart/,
      /exterior look fields changed \(1\): wall_colour \(壁の色\)/,
      /exterior colours added \(1\): ochre \(黄土\)/,
      /exterior trades changed \(1\): inn \(宿屋\)/,
      /exterior part shapes added \(1\): wall_smooth_door/,
      /exterior part shapes changed \(2\): wall_slot_only, wall_smooth_plain/,
      /exterior shadow shapes changed \(1\): wall_smooth_plain/,
      /exterior expected plans \(1 -> 1\): 1 changed/,
      /exterior expected looks \(1 -> 1\): 1 changed/,
      /exterior expected damaged \(2 -> 1\): 1 removed/,
      /exterior plans note changed/,
      /wall plans note added/,
      /wall sample plans changed \(1\): house/,
      /rule files changed \(3\): exterior_plan\.gd, plan\.py, walls\.rs/,
    ]) {
      assert.match(driftV2.stdout, expected)
    }

    // Take v2, then make a pure key-order change in `furniture/catalog.json` (`rooms` keys swapped):
    // `take` would change bytes, so `drift` must not be silent and must name the entry.
    assert.equal(runGame(['take', '--lock', lockPath, '--kit', kitDir, repo, 'origin/main']).status, 0)
    const furnCat = JSON.parse(readFileSync(join(repo, 'client/furniture/catalog.json'), 'utf8'))
    furnCat.rooms = { tavern: furnCat.rooms.tavern, inn: furnCat.rooms.inn }
    writeJson(repo, 'client/furniture/catalog.json', furnCat)
    const wallPlans = JSON.parse(readFileSync(join(repo, 'tools/map-samples/walls/plans.json'), 'utf8'))
    writeJson(repo, 'tools/map-samples/walls/plans.json', {
      version: wallPlans.version,
      format: wallPlans.format,
      note: wallPlans.note,
      plans: wallPlans.plans,
    })
    commitToOrigin(repo, 'reorder furniture rooms and wall-plans keys')

    const driftOrder = runGame(['drift', '--lock', lockPath, '--kit', kitDir, repo, 'origin/main'])
    assert.equal(driftOrder.status, 0, driftOrder.stderr)
    assert.equal(driftOrder.stdout.startsWith('no changes'), false, `drift missed byte change:\n${driftOrder.stdout}`)
    assert.match(driftOrder.stdout, /furniture\.json changed: catalog\.rooms/)
    assert.match(driftOrder.stdout, /wall-plans\.json changed/)

    // Take that commit, then advance ONLY a rule file (`looks.py`) without touching any asset JSON.
    assert.equal(runGame(['take', '--lock', lockPath, '--kit', kitDir, repo, 'origin/main']).status, 0)
    writeText(repo, 'tools/art/exterior/looks.py', '# looks v3\n')
    commitToOrigin(repo, 'rule-only change')

    const driftV3 = runGame(['drift', '--lock', lockPath, '--kit', kitDir, repo, 'origin/main'])
    assert.equal(driftV3.status, 0, driftV3.stderr)
    assert.match(driftV3.stdout, /assets and expected answers: unchanged/)
    assert.match(driftV3.stdout, /rule files changed \(1\): looks\.py/)
  })
})
