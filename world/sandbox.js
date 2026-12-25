// The seed is immutable. Each draft entry encodes a ground type and one optional object.
const cell = (x, z) => x + W * z,
  pos = (i) => [i % W, floor(i / W)],
  valid = (i) => Number.isInteger(i) && i >= 0 && i < W * H
const addItem = (k, obj) => k + 8 * obj
const TREE = 1,
  HOUSE = 2,
  TOWER = 3,
  FENCE = 4,
  STONES = 5
const groundTools = { grass: 0, road: 1, water: 3, paving: 5 }
const objects = { tree: TREE, house: HOUSE, tower: TOWER, fence: FENCE, stones: STONES }
const draft = new Map(),
  fixed = new Map(),
  dirty = new Set(),
  past = [],
  future = []
let baseCells,
  baseColor,
  trees,
  editing = false,
  original = false,
  // Every mode opens with the tool that only moves the view: a look around changes nothing.
  tool = 'move',
  hover = null,
  stroke = null
const [hx, hz, sx, sz] = data.commute
const MAX_CELLS = 4096
// How much of the ground, in cells from the top of the screen to its foot, is seen at most when cells
// are worked on, and how much a view shows that is brought near for it.
const NEAR = 64,
  WORKING = 42
const tint = [[147, 189, 119], [193, 114, 64], [203, 168, 103], [31, 154, 179], [], [157, 151, 135]]
function initializeDraft(forest, t) {
  initHeights()
  baseCells = soil.slice()
  baseColor = new Uint8Array(t.buffer)
  trees = forest
  for (const [x, z, , key] of data.features) fixed.set(cell(x, z), key.replace(/[0-9].*$/, ''))
}
function baseAt(i) {
  return addItem(baseCells[i], trees[i] ? TREE : fixed.get(i) === 'Stones' ? STONES : 0)
}
function locked(i) {
  return fixed.has(i) && fixed.get(i) !== 'Stones'
}
function replaced(x, z) {
  const i = cell(x, z)
  return !original && (draft.has(i) || (ROOM_MEASURES && hasBuildingCell(i)))
}
function flatness(i, field = planHeights) {
  const [x, z] = pos(i),
    j = x + z * (W + 1),
    a = field[j],
    b = field[j + 1],
    c = field[j + W + 1],
    d = field[j + W + 2]
  return max(abs(a - b), abs(c - d), abs(a - c), abs(b - d))
}
function allowed(i, v, field = planHeights) {
  if (!valid(i) || locked(i) || !Number.isInteger(v) || v < 0) return false
  const g = v % 8,
    o = floor(v / 8)
  if (o === STONES) return g === 3
  if (![0, 1, 2, 3, 5].includes(g) || o > RUG) return false
  if (o === 0) return true
  return g !== 3 && flatness(i, field) <= (o === TREE ? 1 : 0)
}
function syncDraft() {
  syncHeights()
  if (!dirty.size) return
  let left = W,
    right = 0,
    top = H,
    bottom = 0
  for (const i of dirty) {
    const [x, z] = pos(i)
    farBlocks.delete(blockKey(x, z))
    left = min(left, x)
    top = min(top, z)
    right = max(right, x)
    bottom = max(bottom, z)
  }
  const w = right - left + 1,
    h = bottom - top + 1,
    colors = new Uint8Array(w * h * 4)
  for (let z = top; z <= bottom; z++) {
    const start = 4 * cell(left, z)
    colors.set(baseColor.subarray(start, start + 4 * w), (z - top) * 4 * w)
  }
  for (const i of dirty) soil[i] = baseCells[i]
  if (!original) {
    for (const [i, v] of draft) {
      const [x, z] = pos(i)
      if (x < left || x > right || z < top || z > bottom) continue
      soil[i] = v % 8
      const o = floor(v / 8)
      colors.set(
        o >= FLOOR
          ? [168, 97, 57]
          : o === TREE
            ? [42, 108, 79]
            : o === HOUSE
              ? [161, 69, 38]
              : o === TOWER
                ? [30, 79, 75]
                : tint[v % 8],
        ((z - top) * w + x - left) * 4,
      )
    }
    if (ROOM_MEASURES) savingSyncDraftColors(left, top, right, bottom, w, colors)
  }
  for (const unit of [1, 2]) {
    gl.activeTexture(gl.TEXTURE0 + unit)
    gl.bindTexture(gl.TEXTURE_2D, textures[unit])
    gl.pixelStorei(gl.UNPACK_ROW_LENGTH, unit === 2 ? W : 0)
    gl.texSubImage2D(
      gl.TEXTURE_2D,
      0,
      left,
      top,
      w,
      h,
      unit === 1 ? gl.RGBA : gl.RED,
      gl.UNSIGNED_BYTE,
      unit === 1 ? colors : soil,
      unit === 1 ? 0 : cell(left, top),
    )
    gl.pixelStorei(gl.UNPACK_ROW_LENGTH, 0)
    gl.generateMipmap(gl.TEXTURE_2D)
  }
  dirty.clear()
}
function drawDraft(x0, z0, x1, z1, span) {
  if (original) return
  if (ROOM_MEASURES) roomDrawBuildings(x0, z0, x1, z1, span)
  for (const [i, v] of draft) {
    const o = floor(v / 8),
      [x, z] = pos(i)
    if (!o || x < x0 - 1 || x > x1 || z < z0 - 1 || z > z1) continue
    if (o >= FLOOR) {
      if (!ROOM_MEASURES) drawPart(o, x, z, span)
      continue
    }
    if (o === TREE && span >= 600) continue
    const [key, ...spot] = ownModel(o, i, span)
    groups.get(key).list.push(...spot)
  }
  drawStampPreview(span)
}
// How an object that was put on cell i is drawn: [shape, x, height, z, turn], the height in steps, or -1 for
// the ground there. The eraser finds it by the same.
function ownModel(o, i, span) {
  const [x, z] = pos(i),
    variant = (x * 7 + z * 13) % 4
  if (o === TREE) {
    const [u, w] = [x + 0.5, z + 0.5]
    return [span < 42 ? 'pine' + variant : 'conifer', u, span < 42 ? elevation(u, w) / zoomY : -1, w, variant * 1.57]
  }
  const key = o === HOUSE ? 'House' + variant : o === TOWER ? 'Landmark0' : o === FENCE ? 'Fence1' : 'Stones' + variant
  return [key + '_0_0_0_0', x, span < 95 ? min(...corners(i).map((j) => heights[j])) : -1, z, 0]
}
function setCell(i, value) {
  if (ROOM_MEASURES && savingSetCell(i, value)) return
  if (value === undefined || value === baseAt(i)) draft.delete(i)
  else draft.set(i, value)
  dirty.add(i)
}
function commit(changes, levels = new Map(), views = null, buildingsBefore = null) {
  const elevations = heightDiff(levels)
  const diff = []
  for (const [i, old] of changes) if (old !== draft.get(i)) diff.push([i, old, draft.get(i)])
  const buildingsPatch = ROOM_MEASURES
    ? savingDiffBuildings(buildingsBefore ?? savingCommittedBuildings, worldBuildings)
    : null
  const moved = views && Object.keys(views.before).some((k) => views.before[k] !== views.after[k])
  if (!moved && !elevations.length && !diff.length && !buildingsPatch) return
  if (ROOM_MEASURES) savingSyncCommittedBuildings()
  const faded = fade(diff, buildingsPatch)
  past.push({
    diff,
    elevations,
    views,
    ...(buildingsPatch && { buildings: buildingsPatch }),
    ...(faded.length && { faded }),
  })
  if (past.length > 100) past.shift()
  future.length = 0
  worldChanged()
  request()
}
function applyStep(action, undo) {
  for (const [i, old, v] of action.diff) setCell(i, undo ? old : v)
  for (const [j, old, v] of action.elevations) writeHeight(j, undo ? old : v)
  if (ROOM_MEASURES && action.buildings) savingApplyBuildingsStep(action.buildings, undo)
  if (action.views) restoreView(undo ? action.views.before : action.views.after)
  if (action.faded) fadeStep(action.faded, undo)
  if (action.stamp) stampStep(action, undo)
}
let pressFollowed = false // whether another page's world has come since the press under way began (followWorld)
function historyStep(undo) {
  if (stroke || aim || playing) return
  compare(false)
  // The step that was to be undone is not there any more where another page's world has just come.
  if (pressFollowed) {
    pressFollowed = false
    return
  }
  const action = (undo ? past : future).pop()
  if (!action) return
  placed = null
  applyStep(action, undo)
  ;(undo ? future : past).push(action)
  worldChanged()
  steppedWith = inHand()
  showStep(action, undo)
}
const FIRST_MAP = 'はじめの地図です。つくった物はそのままです。「いまの地図」でもどります'
const FULL_MAP = '変えられるのは 4,096 マスまでです。先に、作った物を「けしゴム」で消してね'
function compare(on) {
  if (walker) buildingView('plan')
  if (original !== on) {
    heights = on ? baseHeights : planHeights
    for (const j of raised.keys()) dirtyHeight.add(j)
  }
  original = on
  hover = null
  for (const i of draft.keys()) dirty.add(i)
  if (ROOM_MEASURES) savingMarkAllBuildingCellsDirty()
  $('compare').setAttribute('aria-pressed', on)
  $('compare').innerHTML = on ? 'いまの<wbr>地図' : 'はじめの<wbr>地図'
  document.querySelector('main').classList.toggle('moving', canNavigate())
  request()
  followWorld() // one that had to wait until now
}
// Geometric reachability only: four-neighbour distances with the surface tile
// rules from goccha-sim. No agent schedules, steering or live state are simulated.
function walkable(i) {
  if (ROOM_MEASURES) return roomWalkable(i)
  const v = draft.get(i) ?? baseAt(i),
    o = floor(v / 8),
    g = v % 8
  if (locked(i) && fixed.get(i) !== 'Entrance') return false
  // A visitor playing a work stays on its stage.
  if (playing && !onStage(i)) return false
  return (
    (g !== 3 || o === STONES) &&
    g !== 4 &&
    (o === 0 || o === STONES || o === FLOOR || o === DOOR || o === RUG) &&
    flatness(i, planHeights) <= 1
  )
}
function pathfind([a, b]) {
  const [ax, az] = pos(a),
    [bx, bz] = pos(b)
  if (!walkable(a) || !walkable(b)) return []
  const x0 = max(0, min(ax, bx) - 24),
    z0 = max(0, min(az, bz) - 24)
  const x1 = min(W - 1, max(ax, bx) + 24),
    z1 = min(H - 1, max(az, bz) + 24)
  // Among equally short routes, prefer streets and paving to grass.
  const queue = [a],
    parent = new Map([[a, -1]]),
    cost = new Map([[a, 0]])
  const weight = (x1 - x0 + 1) * (z1 - z0 + 1) + 1
  for (let j = 0; j < queue.length; j++) {
    const i = queue[j]
    if (i === b) {
      const path = []
      for (let t = b; t !== -1; t = parent.get(t)) path.push(t)
      return path.toReversed()
    }
    const [x, z] = pos(i)
    for (const next of [x < x1 ? i + 1 : -1, z > z0 ? i - W : -1, x > x0 ? i - 1 : -1, z < z1 ? i + W : -1]) {
      if (next < 0 || !walkable(next) || (ROOM_MEASURES && !roomCanCross(i, next))) continue
      const g = (draft.get(next) ?? baseAt(next)) % 8
      const alt = cost.get(i) + weight + (g === 1 || g === 5 ? 0 : 1)
      if (parent.has(next) && cost.get(next) <= alt) continue
      if (!parent.has(next)) queue.push(next)
      cost.set(next, alt)
      parent.set(next, i)
    }
  }
  return []
}
function centerOf(i) {
  const [x, z] = pos(i)
  return project(x + 0.5, z + 0.5)
}

function canNavigate() {
  return (
    !editing ||
    original ||
    (!erasing && (building ? viewMode === 'outside' || (viewMode === 'plan' && part === 0) : tool === 'move'))
  )
}
// What was begun, or is moved, goes on as wide as it was; the setting is for what comes next.
function brushRadius() {
  const one = building || (tool in objects && tool !== 'tree' && tool !== 'stones')
  return one ? 0 : ((stroke?.size ?? +$('size').value) - 1) / 2
}
function hit({ offsetX, offsetY }) {
  if (erasing && camera.span <= NEAR) return pickSeen({ offsetX, offsetY })
  const [x, z] = ground(offsetX, offsetY)
  if (building && camera.span <= NEAR && (walker || part !== STAMP)) {
    const owner = pickPart(offsetX, offsetY, x, z)
    if (owner !== null) return owner
  }
  return x >= 0 && z >= 0 && x < W && z < H ? cell(floor(x), floor(z)) : null
}
function eachTile(i, fn) {
  const [x, z] = pos(i),
    r = brushRadius()
  for (let j = max(0, z - r); j <= min(H - 1, z + r); j++)
    for (let k = max(0, x - r); k <= min(W - 1, x + r); k++) fn(cell(k, j))
}
function valueFor(i) {
  if (tool in groundTools) return groundTools[tool]
  return addItem((draft.get(i) ?? baseAt(i)) % 8, objects[tool])
}
function paint(i) {
  if (partAt(i)) {
    stroke.message = '建物は、' + named('tools', '建物') + 'をえらぶと変えられます'
    return
  }
  if (activeTerrain()) {
    heightPaint(i)
    return
  }
  if (locked(i)) {
    stroke.message = 'もとからある建物と入口は、変えられません'
    return
  }
  const v = valueFor(i)
  if (!allowed(i, v)) {
    stroke.message = tool === 'stones' ? 'とび石は、水の上にだけ置けます' : '平らな地面にだけ置けます'
    return
  }
  if (!draft.has(i) && (ROOM_MEASURES ? savingChangedCellCount() : draft.size) >= MAX_CELLS) {
    stroke.message = FULL_MAP
    return
  }
  const prev = draft.get(i)
  if (!stroke.cells.has(i)) stroke.cells.set(i, prev)
  setCell(i, v)
  if (ROOM_MEASURES && !savingWorldFits()) {
    setCell(i, prev)
    stroke.message = WORLD_FULL_MSG
  }
}
// A road, water or a fence one cell wide goes on along the sides of a cell: over its corner it would
// look cut. So one of the two cells beside the corner belongs to the line too, one that is free.
const PATHS = new Set(['road', 'paving', 'water', 'fence'])
function joinPath(to) {
  const from = stroke.end
  if (from === null || !PATHS.has(tool) || activeTerrain() || brushRadius()) return
  const [a, b] = pos(from),
    [x, z] = pos(to)
  if (abs(a - x) !== 1 || abs(b - z) !== 1 || !takes(to)) return
  const beside = [cell(x, b), cell(a, z)]
  if (beside.some((i) => valueNow(i) === valueFor(i))) return
  const free = beside.find((i) => valueNow(i) < 8 && takes(i))
  if (free !== undefined) lay(free)
}
const valueNow = (i) => draft.get(i) ?? baseAt(i)
const takes = (i) => !partAt(i) && !locked(i) && allowed(i, valueFor(i))
function extendStroke(i) {
  if (i === null) {
    stroke.last = stroke.end = null
    return
  }
  if (i === stroke.last) return
  if (stroke.carried) {
    carryTo(i)
    return
  }
  if (erasing) {
    lay(i)
    stroke.last = i
    request()
    return
  }
  if (building) {
    const beside = stroke.last === null ? undefined : joinCorner(stroke.last, i)
    lay(i)
    // The line goes on from the last cell it was laid on, so it also joins past a tree.
    for (const laid of [beside, i]) if (laid !== undefined && partAt(laid) === part) stroke.last = laid
    request()
    return
  }
  const [x, z] = pos(i),
    [a, b] = pos(stroke.last ?? i),
    n = max(abs(a - x), abs(b - z), 1)
  if (tool === 'ramp') rampTo(i)
  else
    for (let j = 1; j <= n; j++) {
      const next = cell(round(a + ((x - a) * j) / n), round(b + ((z - b) * j) / n))
      joinPath(next)
      lay(next)
      // The line goes on from the last cell that took it, so it is also whole past a house.
      if (takes(next)) stroke.end = next
    }
  stroke.last = i
  request()
}
// What a press on the scene does in the current mode. 'view' moves the camera. 'tap' acts when the
// pointer is released without having moved, and a drag moves the camera. 'draw' starts a stroke.
function pressKind(e) {
  if (canNavigate() || e.button !== 0 || e.shiftKey || e.altKey) return 'view'
  if (camera.span > NEAR || (building && !erasing && (walker || part === STAMP))) return 'tap'
  return 'draw'
}
function tap(e) {
  stop()
  if (camera.span > NEAR) {
    const [x, z] = ground(e.offsetX, e.offsetY)
    if (hit(e) === null) {
      notifyEdit(OUTSIDE)
      return
    }
    camera.x = x
    camera.z = z
    camera.span = WORKING
    camera.p = max(0.75, camera.p)
    bounds()
    request()
    sceneChanged()
    notifyEdit('近づきました。' + (erasing ? '消したい' : 'つくりたい') + '所を、もう一度おしてね')
    return
  }
  const i = hit(e)
  if (i === null) notifyEdit(OUTSIDE)
  else if (playing) playTap(i, e)
  else if (building && walker) {
    if (ROOM_MEASURES && roomTapHitsBarrier(i)) notifyEdit('そこには入れません')
    else walkTo(i)
  } else if (building && part === STAMP && placing) moveStamp(i)
  else if (building && part === STAMP) placeInn(i)
}
// What one press or one line does to the map: the cells and corners it changed with what they were,
// and `track`, where the tool was used, in order.
const blankStroke = () => ({
  pointer: null,
  cells: new Map(),
  levels: new Map(),
  track: [],
  last: null,
  end: null,
  message: '',
  ...(ROOM_MEASURES ? { buildingsBefore: worldBuildings.slice() } : {}),
})
const OUTSIDE = 'ここは、地図の外です'
function beginStroke(e, i = hit(e)) {
  stop()
  if (i === null) {
    notifyEdit(OUTSIDE)
    return
  }
  if (worldMine()) saveWorld() // nothing is written while the stroke goes on
  stroke = {
    ...blankStroke(),
    pointer: e.pointerId,
    start: i,
    reference: centerStep(i),
    amount: +$('amount').value,
    size: +$('size').value,
    born: performance.now(),
    pressed: e.timeStamp,
    from: [e.offsetX, e.offsetY],
    reach: 0, // the farthest the pointer has been from where it began, px
  }
  if (building || erasing) stroke.screen = { x: e.offsetX, y: e.offsetY, dragging: false }
  // What falls while the finger goes over a hill does not bring what was behind it under the finger.
  if (erasing) stroke.levelsWere = heights.slice()
  if (ROOM_MEASURES) stroke.roomPlan = roomPlan()
  hover = i
  extendStroke(i)
}
// A second finger that lands just after the first means the first was never meant to draw.
function strokeIsYoung() {
  return performance.now() - stroke.born < 350 && stroke.reach < 24
}
function cancelStroke() {
  if (stroke) endStroke({ pointerId: stroke.pointer, type: 'pointercancel' })
}
// Adjacent pixels on a silhouette can be metres apart on the map. Sample the
// pointer path in screen space and never interpolate through occluded cells.
function dragParts(e) {
  const s = stroke.screen,
    dx = e.offsetX - s.x,
    dy = e.offsetY - s.y
  const distance = Math.hypot(dx, dy)
  if (!s.dragging && distance < 3) return
  s.dragging = true
  const count = Math.ceil(distance)
  for (let j = 1; j <= count; j++) {
    hover = hit({ offsetX: s.x + (dx * j) / count, offsetY: s.y + (dy * j) / count })
    extendStroke(hover)
  }
  s.x = e.offsetX
  s.y = e.offsetY
}
function moveStroke(e) {
  stroke.reach = max(stroke.reach, Math.hypot(e.offsetX - stroke.from[0], e.offsetY - stroke.from[1]))
  if (stroke.screen) dragParts(e)
  else {
    hover = hit(e)
    extendStroke(hover)
  }
}
// The cell under a mouse that is not pressed, where the next press would act.
function hoverAt() {
  if (!canNavigate()) drawEditor()
}
// A press that changed nothing, because what it puts there is there already.
function sameWords({ track }) {
  if (activeTerrain()) return 'ここは、もうその高さです'
  if (!track.length) return ''
  const i = track.at(-1)
  if (ROOM_MEASURES && building) return 'ここは、もう' + savingPartWordAt(i) + 'です'
  const v = valueNow(i)
  return 'ここは、もう' + (building || tool in objects ? thingWord(v) : groundWord(v % 8)) + 'です'
}
function endStroke(e) {
  if (!stroke || stroke.pointer !== e.pointerId) return
  const completed = stroke
  stroke = null
  if (e.type === 'pointercancel') {
    rollbackHeights(completed.levels)
    for (const [i, v] of completed.cells) setCell(i, v)
    if (ROOM_MEASURES) savingRollbackBuildings(completed.buildingsBefore)
  } else {
    if (ROOM_MEASURES && building && !erasing && isWall(part)) roomFillEnclosedRings(completed)
    const before = past.at(-1)
    commit(completed.cells, completed.levels, null, completed.buildingsBefore)
    if (erasing) {
      completed.message = erasedWords(completed)
      if (ROOM_MEASURES && completed.removedThings > 0) {
        completed.message += '（関連する家具など ' + completed.removedThings + ' こも片づけました）'
      }
    } else if (past.at(-1) === before) completed.message ||= sameWords(completed)
    else {
      if (ROOM_MEASURES && completed.removedThings > 0 && !completed.message) {
        completed.message = 'かべが変わったため、家具など ' + completed.removedThings + ' こを片づけました'
      }
      // What changed nothing takes nothing away either: what was made last can still be moved.
      if (completed.touch) rememberPlaced(completed, past.at(-1))
    }
    rememberTap(completed, e.timeStamp)
  }
  notifyEdit(completed.message)
}
function editorKey(e) {
  if (!editing) return false
  if (playing) return playKey(e)
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
    e.preventDefault()
    $('files').click()
    return true
  }
  if (building && walkKey(e)) return true
  if (e.key === 'Escape') {
    if (building) toggleBuilding(false)
    else setEditing(false)
    return true
  }
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
    e.preventDefault()
    historyStep(!e.shiftKey)
    return true
  }
  return false
}
function drawEditor() {
  tellUntold()
  if (!editing) return
  aimed()
  // The same question the press will ask, at this moment.
  if (resting && !stroke && !aim && !canNavigate()) hover = meant({ ...resting, timeStamp: performance.now() })
  drawTrace()
  drawDock()
  $('undo').disabled = !past.length
  // What the page says in passing has the whole line; the count is there again afterwards.
  $('notice').classList.toggle('passing', Boolean(message || waited()))
  $('redo').disabled = !future.length
  const changedCount = ROOM_MEASURES ? savingChangedCellCount() : draft.size
  $('count').textContent = raised.size
    ? '変えた所 ' + (changedCount ? changedCount + ' マス・' : '') + '高さ ' + raised.size + ' か所'
    : '変えた所 ' + changedCount + ' マス'
  if (erasing && !original) {
    drawEraser()
    return
  }
  if (ROOM_MEASURES) roomClearShift()
  if (building) {
    buildingHUD()
    return
  }
  const line =
    camera.span > NEAR && tool !== 'move'
      ? 'つくりたい所を' + say.press + 'すると近づきます'
      : nudgeLine() && tool !== 'move'
        ? NUDGE_LINE
        : activeTerrain()
          ? heightHint()
          : tool === 'move'
            ? say.view
            : tool === 'stones'
              ? '水の上に、とび石を置く・' + say.turn
              : tool in objects
                ? '平らな地面に置く・' + say.turn
                : 'なぞってぬる・木やさくは消える・' + say.turn
  writeSentence(original ? FIRST_MAP : message || waited() || line)
  let d = ''
  if (hover !== null && !canNavigate() && camera.span <= NEAR) {
    eachTile(hover, (i) => {
      const [x, z] = pos(i)
      d += 'M' + [project(x, z), project(x + 1, z), project(x + 1, z + 1), project(x, z + 1)].join('L') + 'Z'
    })
    $('brush').style.stroke = (
      activeTerrain()
        ? corners(hover).every((j) => protectedCorner(j))
        : partAt(hover) || locked(hover) || !allowed(hover, valueFor(hover))
    )
      ? '#ff734d'
      : '#ffe984'
  }
  $('brush').setAttribute('d', d)
  const tag = $('altitude')
  tag.hidden = !(d && activeTerrain())
  if (!tag.hidden) {
    const [x, z] = pos(hover),
      [px, py] = centerOf(hover)
    const h = elevation(x + 0.5, z + 0.5),
      base = elevation(x + 0.5, z + 0.5, baseHeights)
    const change = round((h - base) * 100)
    tag.textContent = Number(h.toFixed(2)) + ' m' + (change ? '　' + (change > 0 ? '+' : '') + change + ' cm' : '')
    tag.classList.toggle('steep', flatness(hover) > 1)
    placeTag(tag, px, py - 22, [[px - 14, py - 14, px + 14, py + 14]])
  }
}
// Puts the tag above (x, y); where a bar, the edge of the screen or a box to be `clear` of is in the way, at the
// nearest place that is free of them.
function placeTag(tag, x, y, clear) {
  const w = tag.offsetWidth,
    tall = tag.offsetHeight,
    gap = 6,
    inTheWay = [...bars(), ...clear]
  const across = [x, w / 2 + gap, width - w / 2 - gap],
    down = [y, tall + gap, height - gap]
  for (const [l, t, r, b] of inTheWay) {
    across.push(l - w / 2 - gap, r + w / 2 + gap)
    down.push(t - gap, b + tall + gap)
  }
  let spot = null,
    far = 130
  for (const u of across)
    for (const v of down) {
      const place = [u - w / 2 - gap + 1, v - tall - gap + 1, u + w / 2 + gap - 1, v + gap - 1],
        off = Math.hypot(u - x, v - y)
      if (off >= far || place[0] < 0 || place[1] < 0 || place[2] > width || place[3] > height) continue
      if (inTheWay.some((bar) => overlap(bar, place))) continue
      spot = [u, v]
      far = off
    }
  // Nowhere near is free: the tag would cover a control.
  tag.style.visibility = spot ? 'visible' : 'hidden'
  if (spot) {
    tag.style.left = spot[0] + 'px'
    tag.style.top = spot[1] + 'px'
  }
  return spot !== null
}
const palette = [
  [
    'raise',
    '高くする',
    '<path fill="#69aa6b" d="M1 26L10 12H22L31 26Z"/><path stroke="currentColor" fill="none" stroke-width="2.6" d="M16 20V3m-6 6 6-6 6 6"/>',
  ],
  [
    'lower',
    '低くする',
    '<path fill="#bc8a56" d="M0 14L10 27H22L32 14H26L20 21H12L6 14Z"/><path stroke="currentColor" fill="none" stroke-width="2.6" d="M16 2v16m-6-6 6 6 6-6"/>',
  ],
  [
    'level',
    '平らにする',
    '<path fill="#8db86b" d="M1 17H31V24H1Z"/><path stroke="currentColor" stroke-width="2.6" d="M1 13H31M7 9H24"/>',
  ],
  ['ramp', '坂道', '<path fill="#ac8751" d="M2 25L29 6V25Z"/><path stroke="#84b964" stroke-width="4" d="M2 23L29 5"/>'],
  [
    'move',
    '見まわす',
    '<path stroke="currentColor" stroke-width="2" fill="none" d="M4 16h24M16 4v24M9 11l-5 5 5 5m14-10 5 5-5 5M11 9l5-5 5 5M11 23l5 5 5-5"/>',
  ],
  ['road', '道', 1],
  ['grass', '草地', 0],
  ['paving', '石だたみ', 4],
  [
    'water',
    '水',
    '<path fill="#207994" d="M1 12l15-8 15 8v8l-15 8-15-8z"/><path fill="#47bfc9" d="M1 12l15-8 15 8-15 8z"/><path stroke="#deffff" stroke-width="1.6" d="M9 13l7-4m0 6 6-3"/>',
  ],
  [
    'stones',
    'とび石',
    '<path fill="#389aae" d="M0 16l16-9 16 9-16 9z"/><g fill="#c1b3a1" stroke="#62594f"><ellipse cx="7" cy="13" rx="5" ry="3"/><ellipse cx="16" cy="17" rx="5" ry="3"/><ellipse cx="24" cy="21" rx="5" ry="3"/></g>',
  ],
  [
    'tree',
    '松の木',
    '<path fill="#814e2d" d="M14 19h4v11h-4z"/><path fill="#24573e" d="M16 3L5 23l11 4 11-4z"/><path fill="#45864b" d="M16 3L5 23l11 4z"/><path fill="#75a94e" d="M16 1L9 14l7 3z"/>',
  ],
  [
    'house',
    '家',
    '<path fill="#d5ad6f" d="M5 13h22v11l-13 5-9-5z"/><path fill="#f0d7a4" d="M5 13l5-6 5 8v14L5 24z"/><path fill="#9c3726" d="M2 14l8-9 12-3 9 11-16 5-5-9-5 7z"/><path fill="#de6d42" d="M10 5l12-3 9 11-15 4z"/><path fill="#60402f" d="M8 18l4 2v7l-4-2zM18 19l6-2v5l-6 2z"/>',
  ],
  [
    'tower',
    'とう',
    '<path fill="#93633a" d="M9 10h14v18l-7 3-7-3z"/><path fill="#e8d5a6" d="M11 11h4v17l-4-2zM17 11h4v15l-4 2z"/><path fill="#20565a" d="M16 1L5 10l11 4 11-4z"/><path stroke="#765533" stroke-width="2" d="M10 16l6 2 6-2m-12 5 6 2 6-2"/>',
  ],
  ['fence', 'さく', '<path stroke="#895532" stroke-width="4" d="M6 10v18M25 4v17M2 16l28-9M2 23l28-9"/>'],
]
function selectTool(id) {
  if (stroke) return
  tool = id
  erasing = false
  notifyEdit('')
  compare(false)
  showHeld()
  $('amount').disabled = !['raise', 'lower'].includes(tool)
  $('size').disabled = tool === 'move' || ['house', 'tower', 'fence'].includes(tool)
}
// The streets by the home of the commute, where building starts.
const townView = () => [
  (hx + sx + 1) / 2,
  (hz + sz + 1) / 2 + 0.25,
  aspect < 0.95 ? max(27, 19.5 / aspect) : 23,
  -0.95,
  1.06,
]
function setEditing(on, direct = false) {
  if (stroke) return
  if (building) toggleBuilding(false)
  stop()
  touring(false)
  editing = on
  erasing = false
  compare(false)
  document.querySelector('main').classList.toggle('editing', on)
  document.querySelector('header strong').textContent = on ? 'つくる' : '地図'
  if (on) {
    selectTool('move')
    if (direct || (camera.span > 500 && abs(camera.x - W / 2) < 1 && abs(camera.z - H / 2) < 1)) {
      const [x, z, span, a, p] = townView()
      Object.assign(camera, { x, z, span, a, p })
    } else if (camera.span > NEAR) {
      camera.span = 46
      camera.p = max(0.7, camera.p)
    }
  } else {
    hover = null
    $('studio').textContent = totalChanges() ? 'つづきをつくる' : 'つくる'
  }
  syncModes()
  request()
}

function design() {
  if (ROOM_MEASURES) return savingDesign()
  return JSON.stringify({
    version: [...draft.values()].some((v) => v >= 8 * FLOOR) ? 3 : 2,
    heights: Array.from(raised, ([j, h]) => cornerPos(j).concat(h)),
    seed: data.seed,
    revision: data.revision,
    cells: Array.from(draft, ([i, v]) => pos(i).concat(v % 8, floor(v / 8))),
    camera: [camera.x, camera.z, camera.span, camera.a, camera.p],
  })
}
function restoreView(view) {
  stop()
  planAngle = null
  Object.assign(camera, view)
  bounds()
}
function replaceDraft(next, levels = new Map(), view = null, nextBuildings = []) {
  compare(false)
  const was = { ...camera }
  const previous = new Map(raised)
  const buildingsBefore = ROOM_MEASURES ? worldBuildings.slice() : null
  for (const j of raised.keys()) writeHeight(j)
  for (const [j, v] of levels) {
    if (!previous.has(j)) previous.set(j, undefined)
    writeHeight(j, v)
  }
  const old = new Map(draft)
  for (const i of draft.keys()) setCell(i, undefined)
  for (const [i, v] of next) {
    if (!old.has(i)) old.set(i, undefined)
    setCell(i, v)
  }
  if (ROOM_MEASURES) savingReplaceBuildings(nextBuildings)
  if (view) restoreView(view)
  commit(old, previous, view ? { before: was, after: { ...camera } } : null, buildingsBefore)
  $('project').close()
  request()
}
let readGeneration = 0
// The cells, heights and view of a saved design, or why it cannot be used on this map.
function readDesign(text) {
  if (ROOM_MEASURES) return savingReadDesign(text)
  try {
    if (text.length > 500000) throw Error()
    const d = JSON.parse(text),
      next = new Map()
    if (![1, 2, 3].includes(d.version) || d.seed !== data.seed || d.revision !== data.revision) {
      return { error: '別の地図でつくった世界なので、ここでは読めません。いまの世界はそのままです。' }
    }
    const levels = new Map(),
      candidate = baseHeights.slice(),
      empty = new Map()
    const rows = d.version === 1 ? [] : d.heights
    if (!Array.isArray(rows) || rows.length > MAX_CORNERS) throw Error()
    for (const row of rows) {
      if (!Array.isArray(row) || row.length !== 3 || !row.every(Number.isInteger)) throw Error()
      const [x, z, h] = row,
        j = corner(x, z)
      if (x < 0 || x > W || z < 0 || z > H || h < 0 || h > HEIGHT_LIMIT || levels.has(j) || protectedCorner(j, empty))
        throw Error()
      levels.set(j, h)
      candidate[j] = h
    }
    const ok = (x, z) => Number.isInteger(x) && Number.isInteger(z) && x >= 0 && x < W && z >= 0 && z < H
    if (!Array.isArray(d.cells) || d.cells.length > MAX_CELLS) throw Error()
    for (const row of d.cells) {
      if (!Array.isArray(row) || row.length !== 4) throw Error()
      const [x, z, g, o] = row,
        i = cell(x, z)
      if (
        !ok(x, z) ||
        !Number.isInteger(g) ||
        g < 0 ||
        g > 5 ||
        !Number.isInteger(o) ||
        o < 0 ||
        o > (d.version === 3 ? RUG : STONES)
      )
        throw Error()
      const v = addItem(g, o)
      if (next.has(i) || !allowed(i, v, candidate)) throw Error()
      next.set(i, v)
    }
    // The view never decides whether a world can be read. bounds() brings it where it may be.
    const seen = Array.isArray(d.camera) && d.camera.length === 5 && d.camera.every(Number.isFinite)
    const [x, z, span, a, p] = seen ? d.camera : townView()
    return { next, levels, view: { x, z, span, a: a % (2 * PI), p } }
  } catch {
    return { error: 'つくった世界として読めませんでした。いまの世界はそのままです。' }
  }
}
function loadDesign() {
  if (stroke || !$('project').open) return
  ++readGeneration
  const read = readDesign($('json').value)
  if (read.error) {
    $('error').textContent = read.error
    return
  }
  replaceDraft(read.next, read.levels, read.view, read.buildings ?? [])
  notifyEdit('読みこみました。ちがったら「1つもどす」で前にもどせるよ')
}
// The questions of the dialog of the world's file, each in the place of the button that asks for it.
// `leftDrop` is about what lies on this device and cannot be opened here.
const PROJECT_ASKS = {
  reset: {
    text: () => 'つくった建物も、地面も、高さも、ぜんぶ消して、はじめの地図にします。消す？',
    run: () => {
      replaceDraft(new Map())
      notifyEdit('ぜんぶ消して、はじめの地図にしました。ちがったら「1つもどす」で前にもどせるよ')
    },
  },
  leftDrop: {
    text: () =>
      '開けないものを、この端末から消します。このページを閉じたあとは、もとにもどせません。' +
      (leftKeys() ? '棚に出してある作品は、自分ではおろせなくなります。' : '') +
      '先にファイルに保存しておくと、あとでスタッフに見てもらえます。消す？',
    run: () => {
      dropLeft()
      showLeft()
      $('error').textContent = '開けないものを、この端末から消しました。'
      $('leftBack').scrollIntoView({ block: 'center' })
    },
  },
}
// Asks one of them, or none: another one that was open is closed by it, so none moves under a finger.
function askProject(name = '') {
  $('error').textContent = ''
  for (const [id, { text, run }] of Object.entries(PROJECT_ASKS)) {
    const place = $(id === 'reset' ? 'resetSure' : 'leftSure')
    $(id).hidden = id === name
    place.replaceChildren(
      ...(id === name ? [question({ text: text(), yes: '消す', run, stay: () => askProject() })] : []),
    )
  }
  $('project').querySelector('.sure')?.scrollIntoView({ block: 'nearest' })
}
function showLeft() {
  askProject()
  const left = anyLeft()
  $('leftover').hidden = !left && !leftGone
  $('leftWords').hidden = $('leftSave').hidden = $('leftDrop').hidden = !left
  $('leftBack').hidden = !leftGone
}
function returnLeft() {
  const back = bringBackLeft()
  showLeft()
  $('error').textContent = back
    ? ''
    : 'この端末がいっぱいで、もどせませんでした。いらない作品を消してから、もう一度ためしてね。'
}
function saveFile(text, name) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }))
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 15000)
}
function setupEditor() {
  const restored = store ? readWorld(store.getItem(WORLD_KEY)) : null // before anything that would follow it
  $('palette').innerHTML =
    palette
      .map(
        ([id, name, icon]) =>
          '<button data-tool="' +
          id +
          '">' +
          (typeof icon === 'number'
            ? '<img draggable="false" alt="" src="' + data.tiles[icon] + '">'
            : '<svg viewBox="0 0 32 32" aria-hidden="true">' + icon + '</svg>') +
          name +
          '</button>',
      )
      .join('') +
    '<select id="amount" aria-label="1回の高さ"><option value="1">0.3 m</option><option value="2">0.6 m</option><option value="3">0.9 m</option><option value="5">1.5 m</option></select><select id="size" aria-label="筆の太さ"><option value="1">1マス</option><option value="3">3マス</option><option value="5">5マス</option></select>'
  for (const b of $('palette').querySelectorAll('[data-tool]')) b.onclick = () => selectTool(b.dataset.tool)
  setPalette(location.hash === '#height')
  $('life').onclick = (e) => {
    if (!totalChanges()) return
    e.preventDefault()
    window.open($('life').href, '_blank', 'noopener')
  }
  $('studio').onclick = () => {
    setEditing(true)
    if (worldSeen === null) tellLeft()
    else if (worldShort) notifyEdit('前のつづきです' + shortWords())
  }
  $('back').onclick = () => setEditing(false)
  $('size').onchange = request
  $('files').onclick = () => {
    if (stroke) return
    ++readGeneration
    stop()
    $('json').value = design()
    $('error').textContent = ''
    $('keeps').textContent =
      store && !worldFull
        ? 'つづきはこの端末に自動で残ります。別の端末で使うときは、ファイルに保存してください。'
        : 'いまは、つづきをこの端末に残せていません。ページを閉じる前に、ファイルに保存してください。'
    $('project').querySelector('details').open = false
    showLeft()
    openDialog($('project'))
  }
  $('save').onclick = () => saveFile(design(), 'goccha-seed' + data.seed + '-draft.json')
  $('leftSave').onclick = () => saveFile(leftText(), 'goccha-left.json')
  $('leftDrop').onclick = () => askProject('leftDrop')
  $('leftBack').onclick = returnLeft
  $('json').oninput = () => {
    ++readGeneration
  }
  $('read').onclick = loadDesign
  $('open').onclick = () => $('import').click()
  $('import').onchange = async (e) => {
    const file = e.target.files[0]
    e.target.value = ''
    if (!file) return
    if (!$('project').open || stroke) return
    const ticket = ++readGeneration
    const current = () => ticket === readGeneration && $('project').open && !stroke
    if (ROOM_MEASURES ? !savingWorldFits(file.size) : file.size > 500000) {
      $('error').textContent = 'このファイルは大きすぎて読めません。'
      return
    }
    try {
      const json = await file.text()
      if (!current()) return
      $('json').value = json
      loadDesign()
    } catch {
      if (current()) $('error').textContent = 'ファイルを読めませんでした。'
    }
  }
  $('reset').onclick = () => {
    if (totalChanges()) askProject('reset')
    else $('error').textContent = 'まだ何も作っていないので、はじめの地図のままです。'
  }
  $('compare').onclick = () => {
    if (!stroke) compare(!original)
  }
  $('undo').onclick = () => historyStep(true)
  $('redo').onclick = () => historyStep(false)
  canvas.onpointerleave = () => {
    resting = null
    hover = null
    drawEditor()
  }
  if (startEditing || sculpt) setEditing(true, true)
  setupBuilding(restored)
  setupStudio(restored)
  worldSteps = worldEnds() // the sample a new visitor finds is put there by the page
}
