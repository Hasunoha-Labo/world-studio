// Playing a work as a visitor: it stands on a flat stage that is laid over the world for the
// length of the play and taken away afterwards, so the visitor's own world is untouched.
// The walk is recorded in the work's own frame (column, row, milliseconds), as parsePlay reads it.

const STAGE_EDGE = 6 // open ground around the work, in cells
// The kinds of a tap that led nowhere, numbered as MISS_KINDS in work.mjs lists them.
const MISS_WALL = 0,
  MISS_ROOF = 1,
  MISS_BLOCKED = 2,
  MISS_NO_ROUTE = 3
const MISS_WORDS = [
  'そこはかべで、通れないよ。',
  '屋根の下は、外からは見えないよ。',
  'そこには行けないよ。べつの場所をえらんでね。',
  'そこまで行ける道がないよ。べつの道をさがそう。',
]
// How to get in, said to a visitor who is still outside. Not every work has a door.
const WAY_IN_WORDS = {
  door: { go: '入口から中に入ろう', roof: '入口から入ってみよう。', wall: '入口をさがそう。' },
  open: {
    go: 'かべのないところから中に入ろう',
    roof: 'かべのないところから入ってみよう。',
    wall: 'かべのないところをさがそう。',
  },
}
const wayIn = () =>
  WAY_IN_WORDS[
    (ROOM_MEASURES ? savingWorkRows(playing.work) : playing.work.rows).some((row) => row.includes('d'))
      ? 'door'
      : 'open'
  ]

// A play in progress:
// { source, work, back, ground, at, walked, left, found, path, misses, plan, touch, t0, roof, result }
let playing = null

// How much would have to be hidden to lay a stage here; Infinity where the game's own buildings stand.
function stageCost(left, top, size, limit) {
  if (left < 1 || top < 1 || left + size >= W || top + size >= H) return Infinity
  let cost = 0,
    low = Infinity,
    high = -Infinity
  for (let z = top - 1; z <= top + size; z++)
    for (let x = left - 1; x <= left + size; x++) {
      const i = cell(x, z)
      if (locked(i) || walkProtected.has(i)) return Infinity
      cost += Number(baseCells[i] !== 0) + trees[i] + 2 * Number(draft.has(i) || (ROOM_MEASURES && hasBuildingCell(i)))
      low = min(low, baseHeights[corner(x, z)])
      high = max(high, baseHeights[corner(x, z)])
      if (cost + 8 * (high - low) >= limit) return Infinity
    }
  return cost + 8 * (high - low)
}
// The flattest free square near the town: its top-left cell.
function stageSite(size) {
  const [cx, cz] = pos(sampleSite)
  let best = null,
    least = Infinity
  for (let ring = 0; ring <= 40 && least > 0; ring++)
    for (let u = -ring; u <= ring; u++)
      for (let v = -ring; v <= ring; v++) {
        if (max(abs(u), abs(v)) !== ring) continue
        const left = cx + u * 6 - (size >> 1),
          top = cz + v * 6 - (size >> 1)
        const cost = stageCost(left, top, size, least)
        if (cost < least) {
          least = cost
          best = [left, top]
        }
      }
  return best
}
// Lays level grass and the work on it. Returns where: { left, top, size, x, z }, (x, z) being the
// world cell of the work's column 0, row 0.
function layStage(work) {
  const [w, h] = ROOM_MEASURES ? savingBuildingSize(work.building) : [work.rows[0].length, work.rows.length]
  const size = max(LIMITS.size, w, h) + 2 * STAGE_EDGE
  const site = stageSite(size)
  if (!site) return null
  const [left, top] = site
  const tally = new Map()
  for (let z = top; z <= top + size; z++)
    for (let x = left; x <= left + size; x++) {
      const v = baseHeights[corner(x, z)]
      tally.set(v, (tally.get(v) ?? 0) + 1)
    }
  const [level] = [...tally].reduce((a, b) => (b[1] > a[1] ? b : a))
  for (let z = top; z <= top + size; z++) for (let x = left; x <= left + size; x++) writeHeight(corner(x, z), level)
  if (ROOM_MEASURES) savingReplaceBuildings([])
  for (let z = top; z < top + size; z++) for (let x = left; x < left + size; x++) setCell(cell(x, z), 0)
  const x = left + ((size - w) >> 1),
    z = top + ((size - h) >> 1)
  if (ROOM_MEASURES) savingStageBuilding(work.building, x, z)
  else
    work.rows.forEach((row, r) =>
      [...row].forEach((c, k) => {
        if (legend[c]) setCell(cell(x + k, z + r), addItem(0, legend[c]))
      }),
    )
  return { left, top, size, x, z, w, h }
}
// Takes the stage away: cells and heights exactly as they were, in the order they were made.
function liftStage(back) {
  if (ROOM_MEASURES) savingReplaceBuildings([])
  for (const i of draft.keys()) setCell(i)
  for (const [i, v] of back.draft) setCell(i, v)
  for (const j of raised.keys()) writeHeight(j)
  for (const [j, v] of back.raised) writeHeight(j, v)
  if (ROOM_MEASURES) savingRollbackBuildings(back.buildings)
}
function onStage(i) {
  const { left, top, size } = playing.ground,
    [x, z] = pos(i)
  return valid(i) && x >= left && x < left + size && z >= top && z < top + size
}
const playTime = (at = performance.now()) => round(at - playing.t0)
const inFrame = (i) => [(i % W) - playing.ground.x, floor(i / W) - playing.ground.z]

function startPlay(source) {
  if (stroke || playing) return
  openSheet('')
  closeWorks()
  compare(false) // the stage is laid on the world as it is kept now
  saveWorld()
  stop()
  touring(false)
  stopPlacing()
  const back = {
    editing,
    building,
    viewMode,
    planAngle,
    heading: document.querySelector('header strong').textContent,
    camera: { ...camera },
    draft: [...draft],
    raised: [...raised],
    ...(ROOM_MEASURES && { buildings: worldBuildings.slice() }),
  }
  if (!editing) setEditing(true)
  if (!building) toggleBuilding(true)
  const { work } = source
  const { goals } = work
  const ground = layStage(work)
  if (ground) {
    // startWalk stands the walker outside, beside the door nearest the middle of the view.
    camera.x = ground.x + ground.w / 2
    camera.z = ground.z + ground.h / 2
    buildingView('walk')
  }
  if (!walker) {
    liftStage(back)
    leaveStage(back)
    // Said where the visitor came from: outside the editor there is no line for notices.
    showWorks('detail', { source, problem: 'この作品をあそぶ場所を用意できませんでした。' })
    return
  }
  // Two steps back from the door, facing it, with the door on the near side of the view.
  const [x, z] = pos(walker.at),
    [u, v] = pos(walker.beside),
    dx = x - u,
    dz = z - v
  for (let k = 1; k <= 2; k++) {
    const next = cell(x + dx * k, z + dz * k)
    if (!walkable(next) || !walker.exterior(next)) break
    walker.at = next
  }
  walker.path = [walker.at]
  walker.angle = Math.atan2(-dx, -dz)
  Object.assign(camera, {
    a: Math.atan2(-dx, dz) - 0.32,
    p: 0.72,
    span: max((ground.w + 6) / aspect, ground.h + 9, 14),
  })
  bounds()
  playing = {
    source,
    work,
    back,
    ground,
    at: walker.at, // the cell the walker reached last
    walked: 0, // the time on the walker's clock when it reached that cell
    left: [...goals], // goals not found yet
    found: [], // when each goal was found, ms
    path: [],
    misses: [],
    plan: [], // cells the walker is on the way to, with the time it reaches each
    touch: false,
    t0: performance.now(),
    roof: true,
    doubt: false, // whether a record of it was sent, and may be on the shelf
    result: null,
  }
  playing.path.push([...inFrame(walker.at), 0])
  document.querySelector('main').classList.add('playing')
  document.querySelector('header strong').textContent = 'あそぶ'
  $('playTitle').textContent = work.title
  $('playBy').textContent = work.author + ' さん'
  drawGoals()
  notifyEdit('')
  // The whole work, roof and all, and the visitor's figure in front of it, clear of every bar.
  drawEditor()
  showSubject(() => {
    const [wx, wz] = pos(walker.at)
    return [
      min(ground.x, wx),
      min(ground.z, wz),
      max(ground.x + ground.w, wx + 1),
      max(ground.z + ground.h, wz + 1),
      ROOM_MEASURES ? 2.6 : 5,
    ]
  })
}
// Back to the mode, the tool and the view the visitor was in.
function leaveStage(back) {
  walker = null
  subject = null // the stage that was looked at is gone
  if (back.building) {
    part = 0
    buildingView(back.viewMode === 'walk' ? 'plan' : back.viewMode)
  } else toggleBuilding(false)
  if (!back.editing) setEditing(false)
  planAngle = back.planAngle
  document.querySelector('header strong').textContent = back.heading
  Object.assign(camera, back.camera)
  request()
}
function leavePlay() {
  const { back } = playing
  playing = null
  document.querySelector('main').classList.remove('playing')
  notifyEdit('')
  liftStage(back)
  leaveStage(back)
  // What another page saved while the scene held the stage.
  followWorld()
}
function drawGoals() {
  const chips = playing.work.goals.map((g) => {
    const chip = document.createElement('span')
    const found = !playing.left.includes(g)
    chip.className = found ? 'found' : ''
    chip.append(ROOM_MEASURES ? furnGoalIcon(g) : partIconOf(legend[g]), goalWord(g) + (found ? ' ✓' : ''))
    return chip
  })
  $('playGoals').replaceChildren(...chips)
}
function playLine() {
  if (!playing.left.length) return 'ぜんぶ見つけた！'
  if (playing.roof) return wayIn().go + '　' + say.walk
  return goalWords(playing.left) + 'をさがそう'
}

// The walker reaches cell i at time `at`.
function arrive(i, at) {
  const p = playing,
    ms = playTime(at)
  if (ms > LIMITS.ms) {
    finishPlay()
    return
  }
  p.at = i
  p.walked = at
  p.path.push([...inFrame(i), max(ms, p.path.at(-1)[2])])
  const roof = !indoors(i)
  if (roof !== p.roof) {
    p.roof = roof
    hover = null
    request()
  }
  // A goal is found from a cell beside it (or stood on, for non-blocking pieces like hearth), with no wall between.
  const seen = ROOM_MEASURES
    ? savingArriveGoals(i, p.left)
    : p.left.filter((g) =>
        [i + 1, i - 1, i + W, i - W]
          .filter((n) => valid(n) && abs((n % W) - (i % W)) <= 1)
          .some((n) => partChar[partAt(n)] === g),
      )
  if (seen.length) {
    p.left = p.left.filter((g) => !seen.includes(g))
    for (let k = 0; k < seen.length; k++) p.found.push(p.path.at(-1)[2])
    drawGoals()
    notifyEdit(goalWords(seen) + 'を見つけた！' + (p.left.length ? '　あと ' + p.left.length + ' つ' : ''))
  }
  if (!p.left.length || p.path.length >= LIMITS.path) finishPlay()
}
// Called for every frame: the cells whose time has come are walked.
function trackPlay() {
  const p = playing
  while (!p.result && p.plan.length && p.plan[0][1] <= performance.now()) arrive(...p.plan.shift())
}
// The cells of the walker's route it has not reached yet, with the time it reaches each. It can
// be called at any time, also when the route did not change: a cell is never planned twice.
function planRoute() {
  const pace = stepMs()
  playing.plan = walker.path
    .map((i, k) => [i, walker.start + k * pace])
    // The first cell is the one stood on, unless the walker stepped off it this very moment.
    .filter(([i, at], k) => at > playing.walked && (k > 0 || i !== playing.at))
}
// A tap outside the stage is recorded at the edge of the stage nearest to it: the record is in the
// work's frame, and parsePlay reads no cell further out than the stage reaches.
function missAt(i) {
  const { left, top, size } = playing.ground,
    [x, z] = pos(i)
  return inFrame(cell(clamp(x, left, left + size - 1), clamp(z, top, top + size - 1)))
}
function playTap(i, e) {
  const p = playing
  trackPlay()
  if (p.result) return
  if (playTime() > LIMITS.ms) {
    finishPlay()
    return
  }
  if (e.pointerType === 'touch') p.touch = true
  // Where a new route starts: the cell being stepped onto, or the one stood on.
  const here = p.plan.length ? p.plan[0][0] : p.at
  const canReach = (t) => t === here || pathfind([here, t]).length > 0
  const o = partAt(i)
  let kind = -1,
    goal = i
  // From outside, what can be tapped is what can be seen: the walls, the roof, and the way in.
  if (o && p.roof && pickedRoof) kind = MISS_ROOF
  else if (ROOM_MEASURES ? roomTapHitsBarrier(i) : isWall(o) && o !== DOOR) kind = MISS_WALL
  else if (!onStage(i)) kind = MISS_BLOCKED
  else if (walkable(i)) kind = canReach(i) ? -1 : MISS_NO_ROUTE
  else {
    // Furniture: walk up to the nearest free side of it (with no wall between).
    const sides = [i + 1, i - 1, i + W, i - W].filter(
      (n) => onStage(n) && walkable(n) && (!ROOM_MEASURES || roomCanCross(n, i)),
    )
    const routes = sides.filter(canReach).map((n) => [n, n === here ? 0 : pathfind([here, n]).length])
    if (routes.length) [goal] = routes.reduce((a, b) => (b[1] < a[1] ? b : a))
    else kind = sides.length ? MISS_NO_ROUTE : MISS_BLOCKED
  }
  if (kind >= 0) {
    if (p.misses.length < LIMITS.misses) p.misses.push([...missAt(i), playTime(), kind])
    const more = kind === MISS_ROOF ? wayIn().roof : kind === MISS_WALL && p.roof ? wayIn().wall : ''
    notifyEdit(MISS_WORDS[kind] + more)
    return
  }
  if (goal !== here || p.plan.length > 1) {
    walkTo(goal)
    planRoute()
  }
}
function playKey(e) {
  if (e.key === 'Escape') {
    askQuit()
    return true
  }
  // The cells whose time has come are walked before the route can change under them.
  trackPlay()
  if (!playing.result && walkKey(e)) {
    planRoute()
    return true
  }
  // No saving or undoing while the scene holds the stage.
  if ((e.metaKey || e.ctrlKey) && ['s', 'z'].includes(e.key.toLowerCase())) {
    e.preventDefault()
    return true
  }
  return false
}
// The visitor stops here.
function quitPlay() {
  trackPlay()
  if (!playing.result) finishPlay()
}
// The play goes on where it was ended, on its clock too, and what was recorded of it is not kept.
function takeBackEnd() {
  const { source, result } = playing
  if (result.kept === 'kept') takeRecord(source, result.play, result.last)
  playing.t0 += performance.now() - result.at
  playing.result = null
  // The visitor's figure went to the end of its way meanwhile.
  planRoute()
  request()
}
// Ends the play and shows what was recorded. The record is whatever parsePlay makes of it.
function finishPlay() {
  const p = playing
  const ms = min(LIMITS.ms, max(playTime(), p.path.at(-1)[2], p.misses.at(-1)?.[2] ?? 0))
  const { play } = parsePlay(
    { v: 1, cleared: !p.left.length, touch: p.touch, ms, goals: p.found, path: p.path, misses: p.misses },
    p.work,
  )
  p.plan = []
  const last = playsStored(p.source)[KEPT_PLAYS - 1]
  // `kept`: whether the record is on this device. `at` and `last`: for a play that goes on after all.
  p.result = { play: play ?? null, sent: false, kept: play && keepRecord(p.source, play), at: performance.now(), last }
  request()
  notifyEdit('') // what was found last is behind the result
  showWorks('result')
}
