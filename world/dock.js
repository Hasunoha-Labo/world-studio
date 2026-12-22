// The phone's arrangement. While someone builds, the screen holds what they need for that and no
// more: the way to look round, the tool in the hand, one step back, and three named buttons that
// open the rest. What such a button opens lies over the scene until it has been used.
const phone = matchMedia('(max-width: 680px), (max-height: 560px)')
const SHEETS = { tools: 'toolsOpen', view: 'viewOpen', menu: 'menuOpen' }
let sheet = '' // the one that is open
// The middle of what can be seen of the scene.
function middle() {
  if (!phone.matches) return [width / 2, height / 2]
  const [l, t, r, b] = freeScene()
  return [(l + r) / 2, (t + b) / 2]
}
// Turns or tilts the view about that middle: what the visitor looks at stays there, beside the list.
function aroundMiddle(move) {
  const held = grip(...middle()),
    whole = watching && subject
  move()
  if (!phone.matches) return
  subject = whole || null
  lookAt(...held)
}
// Brings the map point (x, z) to (u, v), and then all of what is being looked at into the free scene:
// as near as it was looked at before, or as far away as that takes.
function lookAt(x, z, u, v) {
  if (subject) camera.span = subject.span
  anchor(x, z, u, v)
  if (subject) showBox(...subject.box())
  request()
}
// The list of ways to look lies over a part of the scene. A building that was wholly in view when it
// was opened stays so while the view is turned, until the visitor moves the view elsewhere.
// Opened and closed again, the list leaves the view as it was.
let watching = false,
  fromView = null // { before, after }: the view when the list was opened, and beside it
function watchBuilding() {
  const lot = editing && !playing && !subject ? nearbyFootprint() : new Set()
  watching = lot.size > 0 && inView(boxOf(lot))
  if (watching) subject = { box: () => [...boxOf(lot), viewMode === 'plan' ? 2 : 4], span: camera.span }
}
const sameView = (a, b) => Object.keys(a).every((key) => a[key] === b[key])
function openSheet(name) {
  if (name === sheet) return
  const looks = name === 'view' || sheet === 'view',
    was = middle(),
    [x, z, u, v] = grip(...was)
  const before = { ...camera }
  if (name === 'view' && phone.matches) watchBuilding()
  sheet = name
  for (const [kind, button] of Object.entries(SHEETS)) {
    document.querySelector('main').classList.toggle('sheet-' + kind, kind === name)
    $(button).setAttribute('aria-expanded', kind === name)
  }
  // What was in the middle is in the middle of what the list of ways to look leaves free, and back.
  if (looks && phone.matches) {
    const now = middle()
    lookAt(x, z, u + now[0] - was[0], v + now[1] - was[1])
  }
  if (name === 'view') fromView = { before, after: { ...camera } }
  else if (fromView) {
    if (sameView(fromView.after, before)) Object.assign(camera, fromView.before)
    fromView = null
    if (watching) subject = null
    watching = false
  }
  request()
}
// The tools and the menu are for one choice, and close with it. The way to look round stays: whoever
// turns the view with one thumb goes on building beside it.
const closeSheet = () => {
  if (sheet !== 'tools' && sheet !== 'menu') return false
  openSheet('')
  return true
}
// The tool that was in the hand last, to be taken up again with one press after a look round.
let lastTool = null // { mode, id }
const holds = () => editing && (building ? part !== 0 && part !== STAMP : tool !== 'move')
const heldButton = () =>
  building ? $('parts').querySelector(`[data-part="${part}"]`) : $('palette').querySelector(`[data-tool="${tool}"]`)
// Going one step on again is at hand from an undo until another tool is taken up: that long it may be
// wanted next. Afterwards it is in the menu, for as long as there is a step to go on to.
let steppedWith = '' // what was in the hand at the last undo or redo
const inHand = () => modeNow() + ' ' + (building ? part : tool)
function placeRedo() {
  if (holds() && inHand() !== steppedWith) steppedWith = ''
  const home = !phone.matches || (steppedWith && future.length) ? $('steps') : $('worksOpen').parentElement
  if ($('redo').parentElement === home) return
  if (home === $('steps')) home.append($('redo'))
  else $('sum').before($('redo'))
}
function takeUp({ mode, id }) {
  setMode(mode)
  if (mode !== 'build') selectTool(id)
  else {
    if (viewMode !== 'plan' || walker) buildingView('plan')
    choosePart(id)
  }
}
function lookRound() {
  if (building) choosePart(0)
  else selectTool('move')
}
function drawDock() {
  const main = document.querySelector('main'),
    held = holds() && !original
  if (held) {
    const id = building ? part : tool
    if (lastTool?.id !== id || lastTool.mode !== modeNow()) {
      lastTool = { mode: modeNow(), id }
      const name = heldButton().textContent.trim(),
        line = document.createElement('span')
      // A long name has two lines here.
      if (name.length > 4) line.append(name.slice(0, 3), document.createElement('wbr'), name.slice(3))
      else line.append(name)
      $('held').replaceChildren(heldButton().firstElementChild.cloneNode(true), line)
    }
  }
  $('held').hidden = !lastTool
  $('held').setAttribute('aria-pressed', held && !canNavigate())
  $('look').setAttribute('aria-pressed', editing && !held && (building ? viewMode === 'plan' && !walker : true))
  main.classList.toggle('armed', held && !canNavigate())
  placeRedo()
  main.classList.toggle('canNudge', canNudge())
  if (canNudge()) turnArrows()
  $('sum').textContent = $('count').textContent
}
// Turning, tilting, moving and coming nearer, each by one press.
function wireDock() {
  $('look').onclick = lookRound
  $('held').onclick = () => takeUp(lastTool)
  for (const [kind, button] of Object.entries(SHEETS))
    $(button).onclick = () => {
      if (kind === 'tools' && building && (viewMode !== 'plan' || walker)) buildingView('plan')
      openSheet(sheet === kind ? '' : kind)
    }
  for (const node of [$('palette'), $('parts'), $('history')])
    node.addEventListener('click', (e) => e.target.closest('button:not(.more)') && closeSheet())
  // Another view of the building is looked at at once, on the whole screen.
  $('buildingViews').addEventListener('click', () => openSheet(''))
  for (const [id, a, p] of [
    ['left', -0.35, 0],
    ['right', 0.35, 0],
    ['higher', 0, 0.17],
    ['lower', 0, -0.17],
  ])
    $(id).onclick = () => aroundMiddle(() => turn(a, p))
  $('north').onclick = () => aroundMiddle(() => turn(-camera.a))
  $('plus').onclick = () => zoom(0.65, ...middle())
  $('minus').onclick = () => zoom(1 / 0.65, ...middle())
  const far = () => 0.22 * min(width, height)
  $('goUp').onclick = () => pan(0, far())
  $('goDown').onclick = () => pan(0, -far())
  $('goLeft').onclick = () => pan(far(), 0)
  $('goRight').onclick = () => pan(-far(), 0)
  $('goMade').onclick = showMade
  for (const [id, dx, dy] of ARROWS) $(id).onclick = () => nudge(dx, dy)
}
// The cells of the map lie at an angle on the screen. Each arrow is drawn the way it moves a thing.
const ARROWS = [
  ['nudgeLeft', -1, 0],
  ['nudgeUp', 0, -1],
  ['nudgeDown', 0, 1],
  ['nudgeRight', 1, 0],
]
function turnArrows() {
  const [x, y] = project(camera.x, camera.z, 0)
  for (const [id, dx, dy] of ARROWS) {
    const [u, v] = stepOnMap(dx, dy),
      [x1, y1] = project(camera.x + u, camera.z + v, 0)
    const off = Math.atan2(y1 - y, x1 - x) - Math.atan2(dy, dx)
    $(id).firstElementChild.style.transform = 'rotate(' + off.toFixed(3) + 'rad)'
  }
}
// Back to what is being made, from wherever the view has gone: what was made last, or the building
// beside the view, or else the town.
function showMade() {
  const lot = placed && past.at(-1) === placed.step ? new Set(placed.track) : building ? nearbyFootprint() : new Set()
  const cells = lot.size ? lot : new Set(past.at(-1)?.diff.map(([i]) => i) ?? [])
  stop()
  subject = null
  const from = { ...camera }
  Object.assign(camera, { a: -0.32, p: 1.03 })
  if (cells.size && bringNear(boxOf(cells))) {
    const to = { ...camera }
    Object.assign(camera, from)
    fly([to.x, to.z, to.span, to.a, to.p])
  } else fly(townView())
}
// As near to the box as all of it and a cell of ground around it are in the free scene.
function bringNear([x0, z0, x1, z1]) {
  if (max(x1 - x0, z1 - z0) > NEAR / 2) return false
  Object.assign(camera, { x: (x0 + x1) / 2, z: (z0 + z1) / 2, span: 9 })
  showBox(x0 - 1, z0 - 1, x1 + 1, z1 + 1, 0.4)
  return true
}
