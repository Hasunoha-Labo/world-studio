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
  return !original && draft.has(cell(x, z))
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
  if (!original)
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
  for (const [i, v] of draft) {
    const o = floor(v / 8),
      [x, z] = pos(i)
    if (!o || x < x0 - 1 || x > x1 || z < z0 - 1 || z > z1) continue
    if (o >= FLOOR) {
      drawPart(o, x, z, span)
      continue
    }
    const variant = (x * 7 + z * 13) % 4
    if (o === TREE) {
      if (span < 600)
        groups
          .get(span < 42 ? 'pine' + variant : 'conifer')
          .list.push(x + 0.5, span < 42 ? elevation(x + 0.5, z + 0.5) / zoomY : -1, z + 0.5, variant * 1.57)
    } else {
      const key =
        o === HOUSE ? 'House' + variant : o === TOWER ? 'Landmark0' : o === FENCE ? 'Fence1' : 'Stones' + variant
      const j = x + z * (W + 1),
        y = min(heights[j], heights[j + 1], heights[j + W + 1], heights[j + W + 2])
      groups.get(key + '_0_0_0_0').list.push(x, span < 95 ? y : -1, z, 0)
    }
  }
  drawStampPreview(span)
}
function setCell(i, value) {
  if (value === undefined || value === baseAt(i)) draft.delete(i)
  else draft.set(i, value)
  dirty.add(i)
}
function commit(changes, levels = new Map(), views = null) {
  const elevations = heightDiff(levels)
  const diff = []
  for (const [i, old] of changes) if (old !== draft.get(i)) diff.push([i, old, draft.get(i)])
  const moved = views && Object.keys(views.before).some((k) => views.before[k] !== views.after[k])
  if (!moved && !elevations.length && !diff.length) return
  const faded = fade(diff)
  past.push({ diff, elevations, views, ...(faded.length && { faded }) })
  if (past.length > 100) past.shift()
  future.length = 0
  worldChanged()
  request()
}
function applyStep(action, undo) {
  for (const [i, old, v] of action.diff) setCell(i, undo ? old : v)
  for (const [j, old, v] of action.elevations) writeHeight(j, undo ? old : v)
  if (action.views) restoreView(undo ? action.views.before : action.views.after)
  if (action.faded) fadeStep(action.faded, undo)
  if (action.stamp) stampStep(action, undo)
}
function historyStep(undo) {
  if (stroke || aim || playing) return
  const action = (undo ? past : future).pop()
  if (!action) return
  compare(false)
  placed = null
  applyStep(action, undo)
  ;(undo ? future : past).push(action)
  worldChanged()
  steppedWith = inHand()
  showStep(action, undo)
}
function compare(on) {
  if (walker) buildingView('plan')
  if (original !== on) {
    heights = on ? baseHeights : planHeights
    for (const j of raised.keys()) dirtyHeight.add(j)
  }
  original = on
  hover = null
  for (const i of draft.keys()) dirty.add(i)
  $('compare').setAttribute('aria-pressed', on)
  $('compare').innerHTML = on ? 'いまの<wbr>地図' : 'はじめの<wbr>地図'
  document.querySelector('main').classList.toggle('moving', canNavigate())
  request()
}
// Geometric reachability only: four-neighbour distances with the surface tile
// rules from goccha-sim. No agent schedules, steering or live state are simulated.
function walkable(i) {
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
      if (next < 0 || !walkable(next)) continue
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
    !editing || original || (building ? viewMode === 'outside' || (viewMode === 'plan' && part === 0) : tool === 'move')
  )
}
function brushRadius() {
  return building ? 0 : tool in objects && tool !== 'tree' && tool !== 'stones' ? 0 : (+$('size').value - 1) / 2
}
function hit({ offsetX, offsetY }) {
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
// The eraser takes one thing at a time: first what stands on the ground, then the ground that was
// laid there. What comes back in the end is the map as it was at first.
function erased(i) {
  const v = draft.get(i)
  if (v === undefined) return
  const [g, o] = [v % 8, floor(v / 8)]
  return o && o !== floor(baseAt(i) / 8) && g !== baseCells[i] ? g : undefined
}
const erasingNow = () => (building ? part === REMOVE : tool === 'restore')
function valueFor(i) {
  if (tool === 'restore') return erased(i)
  if (tool in groundTools) return groundTools[tool]
  return addItem((draft.get(i) ?? baseAt(i)) % 8, objects[tool])
}
function paint(i) {
  if (partAt(i)) {
    stroke.message = '建物は、「建物」をえらぶと変えられます'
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
  // One stroke takes one thing from a cell, however often it passes there.
  if (tool === 'restore' && (stroke.cells.has(i) || justErased(i))) return
  const v = valueFor(i)
  if (v !== undefined && !allowed(i, v)) {
    stroke.message = tool === 'stones' ? 'とび石は、水の上にだけ置けます' : '平らな地面にだけ置けます'
    return
  }
  if (!draft.has(i) && draft.size >= MAX_CELLS && v !== undefined) {
    stroke.message = '変えられるのは 4,096 マスまでです。どこかを「けしゴム」で消してね'
    return
  }
  if (!stroke.cells.has(i)) stroke.cells.set(i, draft.get(i))
  setCell(i, v)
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
  if (camera.span > NEAR || (building && (walker || part === STAMP))) return 'tap'
  return 'draw'
}
function tap(e) {
  stop()
  if (camera.span > NEAR) {
    const [x, z] = ground(e.offsetX, e.offsetY)
    camera.x = x
    camera.z = z
    camera.span = WORKING
    camera.p = max(0.75, camera.p)
    bounds()
    request()
    sceneChanged()
    notifyEdit('近づきました。つくりたい所を、もう一度おしてね')
    return
  }
  const i = hit(e)
  if (i === null) return
  if (playing) playTap(i, e)
  else if (building && walker) walkTo(i)
  else if (building && part === STAMP && placing) moveStamp(i)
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
})
function beginStroke(e) {
  stop()
  const i = hit(e)
  if (i === null) return
  stroke = {
    ...blankStroke(),
    pointer: e.pointerId,
    start: i,
    reference: centerStep(i),
    amount: +$('amount').value,
    born: performance.now(),
    from: [e.offsetX, e.offsetY],
    reach: 0, // the farthest the pointer has been from where it began, px
  }
  if (building) stroke.screen = { x: e.offsetX, y: e.offsetY, dragging: false }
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
  if (building) dragParts(e)
  else {
    hover = hit(e)
    extendStroke(hover)
  }
}
// The cell under a mouse that is not pressed, where the next press would act.
function hoverAt(e) {
  if (canNavigate()) return
  const i = hit(e)
  if (hover !== i) {
    hover = i
    drawEditor()
  }
}
// What the eraser took last, and when: a second tap of the same finger is not yet the wish to take
// what was below as well.
let lastErased = { cells: new Map(), at: -Infinity }
const justErased = (i) => performance.now() - lastErased.at < READ && lastErased.cells.has(i)
// What an eraser took and what it left, said when the next press would take what is left.
function erasedWords(cells) {
  const things = new Set(),
    left = new Set()
  for (const [i, old] of cells) {
    const now = draft.get(i)
    if (now === undefined || now === old || !thingWord(old ?? 0) || (building && now < 8)) continue
    things.add(thingWord(old))
    left.add(now < 8 ? groundWord(now) : thingWord(now))
  }
  if (!things.size) return ''
  const some = (words) => [...words].slice(0, 2).join('と')
  return some(things) + 'を消しました。' + some(left) + 'はのこっています。もう一度おすと消えます'
}
// A press that changed nothing, because what it puts there is there already, or nothing is to be taken.
function sameWords({ track }) {
  if (activeTerrain() || !track.length) return ''
  const i = track.at(-1)
  if (erasingNow()) return justErased(i) ? '' : 'ここには、消せる物がありません'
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
  } else {
    const before = past.at(-1)
    commit(completed.cells, completed.levels)
    if (past.at(-1) === before) completed.message ||= sameWords(completed)
    if (completed.touch) rememberPlaced(completed, past.at(-1) === before ? null : past.at(-1))
  }
  const erasing = erasingNow()
  if (erasing) lastErased = { cells: completed.cells, at: performance.now() }
  notifyEdit(completed.message || (erasing ? erasedWords(completed.cells) : ''))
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
  if (!editing) return
  drawTrace()
  drawDock()
  $('undo').disabled = !past.length
  // What the page says in passing has the whole line; the count is there again afterwards.
  $('notice').classList.toggle('passing', Boolean(message))
  $('redo').disabled = !future.length
  $('count').textContent = raised.size
    ? '変えた所 ' + (draft.size ? draft.size + ' マス・' : '') + '高さ ' + raised.size + ' か所'
    : '変えた所 ' + draft.size + ' マス'
  if (building) {
    buildingHUD()
    return
  }
  const line =
    camera.span > NEAR && tool !== 'move'
      ? 'つくりたい所を' + say.press + 'すると近づきます'
      : canNudge() && tool !== 'move'
        ? NUDGE_LINE
        : activeTerrain()
          ? heightHint()
          : tool === 'move'
            ? say.view
            : tool === 'stones'
              ? '水の上に、とび石を置く・' + say.turn
              : tool === 'restore'
                ? 'おした物を消す・何もない所は、はじめの地面にもどる・' + say.turn
                : tool in objects
                  ? '平らな地面に置く・' + say.turn
                  : 'なぞってぬる・木やさくは消える・' + say.turn
  writeSentence(original ? 'はじめの地図です。つくるときは「いまの地図」をおしてね' : message || line)
  let d = ''
  if (hover !== null && !canNavigate() && camera.span <= NEAR) {
    eachTile(hover, (i) => {
      const [x, z] = pos(i)
      d += 'M' + [project(x, z), project(x + 1, z), project(x + 1, z + 1), project(x, z + 1)].join('L') + 'Z'
    })
    $('brush').style.stroke = (
      activeTerrain()
        ? corners(hover).every((j) => protectedCorner(j))
        : partAt(hover) || locked(hover) || (tool !== 'restore' && !allowed(hover, valueFor(hover)))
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
    // Above the cell; where a bar or the edge of the screen is in the way, the nearest place that is
    // clear of them and of the cell itself.
    const w = tag.offsetWidth,
      tall = tag.offsetHeight,
      gap = 6,
      inTheWay = [...bars(), [px - 14, py - 14, px + 14, py + 14]]
    const across = [px, w / 2 + gap, width - w / 2 - gap],
      down = [py - 22, tall + gap, height - gap]
    for (const [l, t, r, b] of inTheWay) {
      across.push(l - w / 2 - gap, r + w / 2 + gap)
      down.push(t - gap, b + tall + gap)
    }
    let spot = null,
      far = 130
    for (const u of across)
      for (const v of down) {
        const place = [u - w / 2 - gap + 1, v - tall - gap + 1, u + w / 2 + gap - 1, v + gap - 1],
          off = Math.hypot(u - px, v - (py - 22))
        if (off >= far || place[0] < 0 || place[1] < 0 || place[2] > width || place[3] > height) continue
        if (inTheWay.some((bar) => overlap(bar, place))) continue
        spot = [u, v]
        far = off
      }
    // Nowhere near the cell is free: the number would cover a control.
    tag.style.visibility = spot ? 'visible' : 'hidden'
    if (spot) {
      tag.style.left = spot[0] + 'px'
      tag.style.top = spot[1] + 'px'
    }
  }
}
// One name and one picture for taking away what was made here, in every mode.
const ERASER =
  '<path fill="#e5966e" stroke="#773826" stroke-width="2" d="M2 20 17 4l12 11-13 14h-5z"/><path fill="#ffe4ba" d="m4 20 6-6 10 9-5 5h-4z"/>'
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
  ['unearth', 'けしゴム', ERASER],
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
  ['restore', 'けしゴム', ERASER],
]
function selectTool(id) {
  if (stroke) return
  tool = id
  compare(false)
  notifyEdit('')
  for (const btn of $('palette').querySelectorAll('[data-tool]'))
    btn.setAttribute('aria-pressed', btn.dataset.tool === tool)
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
function replaceDraft(next, levels = new Map(), view = null) {
  const was = { ...camera }
  const previous = new Map(raised)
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
  compare(false)
  if (view) restoreView(view)
  commit(old, previous, view ? { before: was, after: { ...camera } } : null)
  $('project').close()
  request()
}
let readGeneration = 0
// The cells, heights and view of a saved design, or why it cannot be used on this map.
function readDesign(text) {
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
  replaceDraft(read.next, read.levels, read.view)
  notifyEdit('読みこみました。ちがったら「1つもどす」で前にもどせるよ')
}
// The question before everything is taken away, in the place of the button that asks for it.
function askReset(asked) {
  const run = () => {
    replaceDraft(new Map())
    notifyEdit('ぜんぶ消して、はじめの地図にしました。ちがったら「1つもどす」で前にもどせるよ')
  }
  const text = 'つくった建物も、地面も、高さも、ぜんぶ消して、はじめの地図にします。消す？'
  askInPlace($('reset'), $('resetSure'), asked && { text, run, stay: () => askReset(false) })
}
// A question in the place of the button that asks for it, or that button again.
function askInPlace(button, place, asked) {
  const box = asked ? [question({ ...asked, yes: '消す', end: otherEnd() })] : []
  $('error').textContent = ''
  button.hidden = Boolean(asked)
  place.replaceChildren(...box)
  if (asked) box[0].scrollIntoView({ block: 'nearest' })
}
// What lies on this device and cannot be opened here: the visitor may save it to a file, or let go of it.
function askLeft(asked) {
  const run = () => {
    dropLeft()
    showLeft()
    $('error').textContent = '開けないものを、この端末から消しました。'
  }
  const text =
    '開けないものを、この端末から消します。もとにもどせません。先にファイルに保存しておくと、あとでスタッフに見てもらえます。消す？'
  askInPlace($('leftDrop'), $('leftSure'), asked && { text, run, stay: () => askLeft(false) })
}
function showLeft() {
  askLeft(false)
  $('leftover').hidden = !anyLeft()
}
function saveFile(text, name) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }))
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 15000)
}
function setupEditor() {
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
    askReset(false)
    showLeft()
    openDialog($('project'))
  }
  $('save').onclick = () => saveFile(design(), 'goccha-seed' + data.seed + '-draft.json')
  $('leftSave').onclick = () => saveFile(leftText(), 'goccha-left.json')
  $('leftDrop').onclick = () => askLeft(true)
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
    if (file.size > 500000) {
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
    if (totalChanges()) askReset(true)
    else $('error').textContent = 'まだ何も作っていないので、はじめの地図のままです。'
  }
  $('compare').onclick = () => {
    if (!stroke) compare(!original)
  }
  $('undo').onclick = () => historyStep(true)
  $('redo').onclick = () => historyStep(false)
  canvas.onpointerleave = () => {
    hover = null
    drawEditor()
  }
  const restored = store ? readWorld(store.getItem(WORLD_KEY)) : null
  if (startEditing || sculpt) setEditing(true, true)
  setupBuilding(restored)
  setupStudio(restored)
}
