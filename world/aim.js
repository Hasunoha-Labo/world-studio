// Building with a finger. A finger hides the cell it points at and is wider than the cell, so what
// it does is decided when it is lifted, and what it made can be moved over by one cell with a press
// for as long as nothing else has been made. A finger that moved on draws; one that only rests, or
// that a second finger joins, makes nothing.
const REST = 1200, // ms: a finger that lay still for this long is not pressing
  LEAVE = 20, // px: how far a finger goes before it draws: one that only pressed slips by up to 9, seldom more
  TREMBLE = 9, // px: how far from its first tap the second one lands of a finger that comes down twice,
  STEADY = 3 // … and of a mouse
// Of these one drag puts down one, where the finger is lifted; everything else is laid along the way.
const SINGLE_PARTS = new Set([BED, TABLE, FIRE, DOOR]),
  SINGLE_TOOLS = new Set(['house', 'tower'])
const carries = () => !erasing && (building ? SINGLE_PARTS.has(part) : SINGLE_TOOLS.has(tool))
const aimView = () => ({ ...camera, size: sceneSize() })
let aim = null // the finger on the scene that has made nothing yet: { id, view, event, born }
function beginAim(e) {
  const { offsetX, offsetY, pointerId, button } = e
  aim = {
    id: pointerId,
    view: aimView(),
    event: { offsetX, offsetY, pointerId, button, timeStamp: e.timeStamp },
    born: e.timeStamp,
  }
  hover = meant(e)
  drawEditor()
  setTimeout(request, REST + 20) // from then on lifting it does nothing, and nothing is outlined
}
let tapped = null // the last press that was no line: { cell, from: [x, y], at, view }
function rememberTap({ start, from, reach }, at) {
  if (reach <= TREMBLE) tapped = { cell: start, from, at, view: { ...camera } }
}
// Whoever presses twice meant one cell, though the second press is over the next one, or over what stood
// behind the thing that the first one took away: it does there what the first did, which changes nothing
// where the thing stands already, or is gone. A height goes on by one step with every press, the second
// of two quick ones too: that is how it is made higher. With the eraser it takes nothing (justErased).
function meant(e) {
  const again =
    tapped &&
    (e.timeStamp - tapped.at < STILL || (erasing && tooSoon(e.timeStamp))) &&
    Math.hypot(e.offsetX - tapped.from[0], e.offsetY - tapped.from[1]) <=
      (e.pointerType === 'mouse' ? STEADY : TREMBLE) &&
    sameView(camera, tapped.view)
  return again ? tapped.cell : hit(e)
}
function dropAim() {
  aim = null
  hover = null
  request()
}
// Told by the time of the finger, not of the page, which may be busy drawing.
const rested = (e) => e.timeStamp - aim.born > REST
const restedNow = () => performance.now() - aim.born > REST
// Whether the finger still points at what was shown when it came down.
function aimed() {
  if (!aim) return false
  if (!sameView(aimView(), aim.view)) {
    dropAim()
    return false
  }
  if (restedNow()) hover = null
  return true
}
function moveAim(e) {
  if (!aimed()) return
  const { event } = aim
  if (Math.hypot(e.offsetX - event.offsetX, e.offsetY - event.offsetY) < LEAVE || rested(e)) return
  aim = null
  beginStroke(event)
  if (!stroke) return
  stroke.touch = true
  stroke.carried = carries()
  moveStroke(e)
}
function endAim(e) {
  if (!aimed()) return
  const { event } = aim,
    still = rested(e)
  dropAim()
  if (e.type !== 'pointerup') return
  if (still) {
    notifyEdit(
      erasing
        ? '長くおしていたので、何も消していません。軽くおすと消せます'
        : '長くおしていたので、何も置いていません。軽くおすと置けます',
    )
    return
  }
  beginStroke(event, meant(event))
  if (!stroke) return
  stroke.touch = true
  endStroke({ pointerId: stroke.pointer, type: 'pointerup', timeStamp: e.timeStamp })
}
// The one thing in the hand goes with the finger: it is taken up from where it was, and put down here.
function carryTo(i) {
  if (i === null || i === stroke.last) return
  takeBack(stroke)
  stroke.message = ''
  lay(i)
  stroke.last = i
  request()
}
function takeBack(s) {
  const { cells, levels, track, buildingsBefore } = s
  rollbackHeights(levels)
  for (const [i, v] of cells) setCell(i, v)
  if (ROOM_MEASURES) savingRollbackBuildings(buildingsBefore)
  cells.clear()
  levels.clear()
  track.length = 0
}
// Does what the tool does on cell i, and writes down that it was done there.
function lay(i) {
  stroke.track.push(i)
  if (erasing) eraseAt(i)
  else if (building) paintPart(i)
  else eachTile(i, paint)
}

// ---- What a finger made last, until something else is made: { track, tool, part, step }.
let placed = null
const NUDGE_LINE = 'ずれたら、矢印で直せます'
// The arrows are there on a phone only, and not beside the list of ways to look.
const nudgeLine = () => canNudge() && phone.matches && sheet !== 'view'
const canNudge = () =>
  placed !== null &&
  past.at(-1) === placed.step &&
  !stroke &&
  !original &&
  editing &&
  !walker &&
  modeNow() === placed.mode &&
  !(ROOM_MEASURES && building && part === 0)
// Not a slope, which is laid from one place to another.
function rememberPlaced(done, step) {
  const made = done.track.length && (building || tool !== 'ramp')
  placed = made ? { ...done, step, mode: modeNow(), tool, part } : null
}
// One step on the screen as one on the map: of the four there are, the one that is nearest to it. All
// four arrows go by the same quarter turn, so they always lead four different ways.
function stepOnMap(dx, dy) {
  const quarter = round(camera.a / (PI / 2)) * (PI / 2)
  return [round(cos(quarter) * dx - sin(quarter) * dy), round(sin(quarter) * dx + cos(quarter) * dy)]
}
// The cell beside i on the screen: dx to the right, dy down, whichever way the view is turned.
function besideOnScreen(i, dx, dy) {
  const [x, z] = pos(i),
    [du, dv] = stepOnMap(dx, dy),
    [u, v] = [x + du, z + dv]
  return u >= 0 && v >= 0 && u < W && v < H ? cell(u, v) : null
}
// Moves what was made last by one cell. It is still the same step: one undo takes it back.
function nudge(dx, dy) {
  if (!canNudge()) return
  const { track, step } = placed,
    now = [tool, part]
  const moved = track.map((i) => besideOnScreen(i, dx, dy))
  if (moved.includes(null)) return
  past.pop()
  applyStep(step, true)
  ;[tool, part] = [placed.tool, placed.part]
  const { amount, size } = placed
  stroke = {
    ...blankStroke(),
    start: track[0],
    reference: centerStep(moved[0]),
    amount,
    size,
  }
  for (const i of moved) lay(i)
  if (ROOM_MEASURES && building && !stroke.message && isWall(part)) roomFillEnclosedRings(stroke)
  const same =
    [...stroke.cells].every(([i, old]) => old === draft.get(i)) &&
    [...stroke.levels].every(([j, old]) => old === raised.get(j)) &&
    (!ROOM_MEASURES || !savingDiffBuildings(stroke.buildingsBefore, worldBuildings))
  const refused = Boolean(stroke.message) || same
  let lost = 0
  if (refused) {
    takeBack(stroke)
    applyStep(step, false)
    past.push(step)
  } else lost = commit(stroke.cells, stroke.levels, null, stroke.buildingsBefore)
  const done = stroke
  stroke = null
  if (!refused) rememberPlaced(done, past.at(-1))
  ;[tool, part] = now
  notifyEdit(refused ? done.message || 'そっちには動かせません' : lost > 0 ? savingLostNote(lost) : '')
  if (!refused) keepInView(moved)
}
// A piece that is moved under a bar or off the screen takes the view with it.
function keepInView(cells) {
  const box = boxOf(cells)
  if (!inView(box) && max(box[2] - box[0], box[3] - box[1]) < 8) showBox(...box, 0.5)
}
