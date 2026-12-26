// The phone's arrangement. While someone builds, the screen holds what they need for that and no
// more: the way to look round, the tool in the hand, one step back, and three named buttons that
// open the rest. What such a button opens lies over the scene until it has been used.
const phone = matchMedia('(max-width: 680px), (max-height: 560px)')
const SHEETS = { tools: 'toolsOpen', view: 'viewOpen', menu: 'menuOpen' }
let sheet = '' // the one that is open
// The name of a button that is in a list on a phone: with the button that opens the list.
const named = (kind, name) => (phone.matches ? { tools: '道具の', menu: 'メニューの' }[kind] : '') + '「' + name + '」'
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
// Opened and closed again, the list leaves the view as it was, also when the scene had another size between.
let watching = false,
  fromView = null // what viewsNow gave last, while the list is open
const viewsNow = (before, moved = false) => ({
  before, // the view without the list, and beside it
  after: { ...camera },
  ...middlesNow(),
  size: [width, height],
  moved, // whether the visitor has moved the view since the list was opened
})
// The middle of what can be seen of the scene without that list, and beside it.
function middlesNow() {
  const now = middle()
  sheet = ''
  const was = middle()
  sheet = 'view'
  return { was, now }
}
// What a press or a new sentence did to the bars since. After a change of size it is too late: besideList needs
// what was there before.
function noteMiddles() {
  if (sheet === 'view' && fromView.size[0] === width && fromView.size[1] === height)
    Object.assign(fromView, middlesNow())
}
function watchBuilding() {
  const lot = editing && !playing && !subject ? nearbyFootprint() : new Set()
  watching = lot.size > 0 && inView(boxOf(lot))
  if (watching)
    subject = {
      box: () => [...boxOf(lot), viewMode === 'plan' ? (ROOM_MEASURES ? 1.35 : 2) : ROOM_MEASURES ? 2.6 : 4],
      span: camera.span,
    }
}
const sameView = (a, b) => Object.keys(a).every((key) => a[key] === b[key])
function openSheet(name) {
  if (name === sheet) return
  if (ROOM_MEASURES && building && name !== 'tools') furnCloseSheet(true)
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
  if (name === 'view') fromView = viewsNow(before)
  else if (fromView) {
    if (!fromView.moved && sameView(fromView.after, before)) Object.assign(camera, fromView.before)
    fromView = null
    if (watching) subject = null
    watching = false
  }
  if (ROOM_MEASURES && building && name === 'tools') furnOpenSheet()
  request()
}
// The scene has another size: `change` fits the view to it. While that list is open, it is the view without the
// list that goes through the change, as if the list were not there, and the view beside it is found from it again.
function besideList(change) {
  if (sheet !== 'view') {
    change()
    return
  }
  const whole = watching && subject
  let { before, moved } = fromView
  if (!sameView(fromView.after, camera)) {
    // The view the visitor chose, without the list: as closing it would have left it, in the size it had.
    const { was, now } = fromView
    ;[width, height] = fromView.size
    aspect = width / height
    const [x, z, u, v] = grip(...now)
    anchor(x, z, u + was[0] - now[0], v + was[1] - now[1])
    measure()
    before = { ...camera }
    moved = true
  }
  Object.assign(camera, before)
  if (whole) subject = null
  sheet = ''
  change()
  const was = middle(),
    [x, z, u, v] = grip(...was)
  before = { ...camera }
  sheet = 'view'
  if (whole) subject = whole
  const now = middle()
  lookAt(x, z, u + now[0] - was[0], v + now[1] - was[1])
  fromView = viewsNow(before, moved)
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
const holds = () => editing && !erasing && (building ? part !== 0 && part !== STAMP : tool !== 'move')
const heldButton = () =>
  building ? $('parts').querySelector(`[data-part="${part}"]`) : $('palette').querySelector(`[data-tool="${tool}"]`)
// Going one step on again is at hand from an undo until another tool is taken up: that long it may be
// wanted next. Afterwards it is in the menu, for as long as there is a step to go on to.
let steppedWith = '' // what was in the hand at the last undo or redo
const inHand = () => (erasing ? 'eraser' : modeNow() + ' ' + (building ? part : tool))
function placeRedo() {
  if ((holds() || erasing) && inHand() !== steppedWith) steppedWith = ''
  const near = (steppedWith || sheet === 'tools') && future.length && sheet !== 'menu' && !original
  place('redo', !phone.matches || near ? 'steps' : 'sum')
}
// The way back from the map as it was at first is at hand for as long as that map is looked at.
const placeCompare = () => place('compare', phone.matches && original && sheet !== 'menu' ? 'steps' : 'files')
// The eraser is always in view: on a phone beside the tool in the hand, elsewhere beside the lists of tools.
function placeEraser() {
  const home = $(phone.matches ? 'hand' : 'modes')
  if ($('eraser').parentElement === home) return
  if (phone.matches) $('toolsOpen').before($('eraser'))
  else home.append($('eraser'))
}
// Puts a button at the end of the steps, or before another one in the menu.
function place(id, at) {
  const home = at === 'steps' ? $('steps') : $(at).parentElement
  if ($(id).parentElement === home) return
  if (at === 'steps') home.append($(id))
  else $(at).before($(id))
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
let freshTimer = 0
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
  $('eraser').setAttribute('aria-pressed', erasing && !original)
  $('look').setAttribute(
    'aria-pressed',
    editing && !held && !erasing && (building ? viewMode === 'plan' && !walker : true),
  )
  main.classList.toggle('armed', (held || erasing) && !canNavigate())
  placeRedo()
  placeCompare()
  placeEraser()
  // Arrows that have just come are not in the way of a finger that goes on building there.
  if (canNudge() && !main.classList.contains('canNudge')) {
    main.classList.add('fresh')
    clearTimeout(freshTimer)
    freshTimer = setTimeout(() => main.classList.remove('fresh'), STILL)
  }
  main.classList.toggle('canNudge', canNudge())
  if (canNudge()) turnArrows()
  if (ROOM_MEASURES) furnDrawDock()
  $('sum').textContent = $('count').textContent
}
// Turning, tilting, moving and coming nearer, each by one press.
function wireDock() {
  $('look').onclick = () => {
    if (ROOM_MEASURES && building) {
      furnLookRound()
      return
    }
    lookRound()
  }
  $('held').onclick = () => {
    if (ROOM_MEASURES && furnPressHeld()) return
    takeUp(lastTool)
  }
  $('eraser').onclick = () => {
    closeSheet()
    takeEraser()
  }
  // The empty place of the tool in the hand leads to the tools.
  $('hand').onclick = (e) =>
    e.target === $('hand') && !lastTool && !(ROOM_MEASURES && furn.hand) && $('toolsOpen').click()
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
  for (const [id, dx, dy] of ARROWS)
    $(id).onclick = () => {
      if (ROOM_MEASURES && furnChosenEntry()) {
        furnNudge(dx, dy)
        return
      }
      nudge(dx, dy)
    }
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
  const cells = lot.size ? lot : stepCells(past.at(-1))
  stop()
  subject = null
  const from = { ...camera }
  Object.assign(camera, ROOM_MEASURES && building ? { a: ROOM_YAW, p: ROOM_PITCH } : { a: -0.32, p: 1.03 })
  if (cells.size && (ROOM_MEASURES && building ? (roomFitBox(...boxOf(cells)), true) : bringNear(boxOf(cells)))) {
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
