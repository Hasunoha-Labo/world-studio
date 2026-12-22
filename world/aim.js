// Building with a finger. A finger hides the cell it points at and is wider than the cell, so what
// it does is decided when it is lifted, and what it made can be moved over by one cell with a press
// for as long as nothing else has been made. A finger that moved on draws; one that only rests, or
// that a second finger joins, makes nothing.
const REST = 1200, // ms: a finger that lay still for this long is not pressing
  LEAVE = 12 // px: how far a finger goes before it draws
// Of these one drag puts down one, where the finger is lifted; everything else is laid along the way.
const SINGLE_PARTS = new Set([BED, TABLE, FIRE, DOOR]),
  SINGLE_TOOLS = new Set(['house', 'tower'])
const carries = () => (building ? SINGLE_PARTS.has(part) : SINGLE_TOOLS.has(tool))
let aim = null // the finger on the scene that has made nothing yet: { id, at: {offsetX, offsetY}, born }
function beginAim(e) {
  const { offsetX, offsetY, pointerId, button } = e
  aim = { id: pointerId, event: { offsetX, offsetY, pointerId, button }, born: e.timeStamp }
  hover = hit(e)
  drawEditor()
}
function dropAim() {
  aim = null
  hover = null
  request()
}
// Told by the time of the finger, not of the page, which may be busy drawing.
const rested = (e) => e.timeStamp - aim.born > REST
function moveAim(e) {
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
  const { event } = aim,
    still = rested(e)
  dropAim()
  if (e.type !== 'pointerup') return
  if (still) {
    notifyEdit('長くおしていたので、何も置いていません。軽くおすと置けます')
    return
  }
  beginStroke(event)
  if (!stroke) return
  stroke.touch = true
  endStroke({ pointerId: stroke.pointer, type: 'pointerup' })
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
function takeBack({ cells, levels, track }) {
  rollbackHeights(levels)
  for (const [i, v] of cells) setCell(i, v)
  cells.clear()
  levels.clear()
  track.length = 0
}
// Does what the tool does on cell i, and writes down that it was done there.
function lay(i) {
  stroke.track.push(i)
  if (building) paintPart(i)
  else eachTile(i, paint)
}

// ---- What a finger made last, until something else is made: { track, tool, part, step }.
let placed = null
const NUDGE_LINE = 'ずれたら、矢印で直せます'
const canNudge = () =>
  placed !== null &&
  past.at(-1) === placed.step &&
  !stroke &&
  !original &&
  editing &&
  !walker &&
  modeNow() === placed.mode
// Not what the eraser took: moving that would bring one thing back and take another.
function rememberPlaced(done, step) {
  const made = step && done.track.length && tool !== 'ramp' && !erasingNow()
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
    [now, held] = [[tool, part], placed]
  const moved = track.map((i) => besideOnScreen(i, dx, dy))
  if (moved.includes(null)) return
  past.pop()
  applyStep(step, true)
  ;[tool, part] = [placed.tool, placed.part]
  stroke = { ...blankStroke(), start: track[0], reference: centerStep(moved[0]), amount: placed.amount }
  for (const i of moved) lay(i)
  const same =
    [...stroke.cells].every(([i, old]) => old === draft.get(i)) &&
    [...stroke.levels].every(([j, old]) => old === raised.get(j))
  const refused = Boolean(stroke.message) || same
  if (refused) {
    takeBack(stroke)
    applyStep(step, false)
    past.push(step)
    placed = held
  } else commit(stroke.cells, stroke.levels)
  const done = stroke
  stroke = null
  if (!refused) rememberPlaced(done, past.at(-1))
  ;[tool, part] = now
  notifyEdit(refused ? done.message || 'そっちには動かせません' : '')
  if (!refused) keepInView(moved)
}
// A piece that is moved under a bar or off the screen takes the view with it.
function keepInView(cells) {
  const box = boxOf(cells)
  if (!inView(box) && max(box[2] - box[0], box[3] - box[1]) < 8) showBox(...box, 0.5)
}
