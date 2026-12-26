// Building tiles share the draft's validation, undo log and ground layer.
const FLOOR = 6,
  WALL = 7,
  WINDOW = 8,
  DOOR = 9,
  BED = 10,
  COUNTER = 11,
  TABLE = 12,
  FIRE = 13,
  RUG = 14,
  STAMP = -2
let building = false,
  part = 0,
  viewMode = 'plan',
  walker = null
function partAt(i, previous) {
  if (ROOM_MEASURES) return savingPartAt(i)
  const v = previous?.has(i) ? previous.get(i) : draft.get(i)
  const o = floor((v || 0) / 8)
  return o >= FLOOR ? o : 0
}
const piece = (x, z, previous) => (x >= 0 && x < W && z >= 0 && z < H ? partAt(cell(x, z), previous) : 0)
const isWall = (o) => o >= WALL && o <= DOOR
const footprint = ['#w##w##w#', 'wb.....bw', '#b..t..b#', '#...r..f#', 'wcc.r.t.w', '#...r...#', '#w##d##w#']
const legend = { '#': WALL, w: WINDOW, d: DOOR, '.': FLOOR, b: BED, c: COUNTER, t: TABLE, r: RUG, f: FIRE }
const sampleSite = cell(...data.lot)
// What the stamp puts down: the inn sample where a tap lands, or the rows of a work the visitor is
// placing. A work is shown at `at` first, the cell it would stand on, and put down from its bar.
const stamp = { rows: footprint, at: null }
function suitable(i) {
  const v = draft.get(i) ?? baseAt(i)
  return (v < 8 || v >= FLOOR * 8 || (ROOM_MEASURES && hasBuildingCell(i))) && allowed(i, addItem(v % 8, FLOOR))
}
function paintPart(i) {
  if (ROOM_MEASURES) {
    savingPaintPart(i)
    return
  }
  const g = (draft.get(i) ?? baseAt(i)) % 8
  if (!suitable(i)) {
    stroke.message = walkProtected.get(i) ?? '平らな空き地にだけ置けます'
    return
  }
  if (!draft.has(i) && draft.size >= MAX_CELLS) {
    stroke.message = FULL_MAP
    return
  }
  if (!stroke.cells.has(i)) stroke.cells.set(i, draft.get(i))
  setCell(i, addItem(g, part))
}
// Where the stamp lies when its middle is on cell i: [left, top, columns, rows].
function stampFrame(i) {
  const [x, z] = pos(i)
  const [w, h] = ROOM_MEASURES ? savingStampSize() : [stamp.rows[0].length, stamp.rows.length]
  return [x - (w >> 1), z - (h >> 1), w, h]
}
function innPlan(i) {
  if (ROOM_MEASURES) return savingInnPlan(i)
  const [left, top, w, h] = stampFrame(i),
    plan = new Map()
  if (left < 0 || top < 0 || left + w > W || top + h > H) return null
  let count = draft.size
  for (let r = 0; r < h; r++)
    for (let c = 0; c < w; c++) {
      const o = legend[stamp.rows[r][c]]
      // Open ground inside a work's frame stays as it is.
      if (!o) continue
      const t = cell(left + c, top + r)
      if (partAt(t) || !suitable(t) || (!draft.has(t) && ++count > MAX_CELLS)) return null
      plan.set(t, addItem((draft.get(t) ?? baseAt(t)) % 8, o))
    }
  return plan
}
function focusInn(i) {
  if (ROOM_MEASURES) {
    roomFocusInn(i)
    return
  }
  const [x, z] = pos(i)
  Object.assign(camera, {
    x: x + 0.5,
    z: z + 0.5,
    a: -0.32,
    span: max(canvas.clientWidth > 800 ? 15.5 : 17, 14.5 / aspect),
    p: 1.03,
  })
  // On a phone as near as the work and some ground around it allow.
  if (phone.matches) {
    const [left, top, w, h] = stampFrame(i)
    bringNear([left, top, left + w, top + h])
  }
}
function placeInn(i) {
  if (ROOM_MEASURES) {
    savingPlaceInn(i)
    return
  }
  const plan = innPlan(i)
  if (!plan) {
    notifyEdit('ここには置けません（' + stampSize() + ' マスの平らな空き地が必要です）')
    return
  }
  const changes = new Map()
  for (const [j, v] of plan) {
    changes.set(j, draft.get(j))
    setCell(j, v)
  }
  commit(changes)
  const [left, top, w, h] = stampFrame(i)
  // Someone who chose the place keeps the direction they looked from.
  if (!placing) focusInn(i)
  part = 0
  buildingView('plan')
  stamped(i)
  // The bars are as they stay before it is measured what they leave free.
  drawEditor()
  showBox(left, top, left + w, top + h, 2.6)
}
// Walls, floors and rugs join along the sides of a cell, not over its corner. A line that passes a
// corner within a pixel enters neither cell beside it, so one of them is laid too: on free ground
// only, because the finger was not on it. Returns that cell.
function joinCorner(from, to) {
  const [a, b] = pos(from),
    [x, z] = pos(to)
  if (!(isWall(part) || part === FLOOR || part === RUG) || abs(x - a) !== 1 || abs(z - b) !== 1) return
  const beside = [cell(x, b), cell(a, z)]
  if (beside.some((i) => partAt(i) === part)) return
  const free = beside.find((i) => !partAt(i) && suitable(i))
  if (free !== undefined) lay(free)
  return free
}
// The work on the stamp, drawn where it would stand: its place and which way it faces can be seen
// before it is put down. Cells that hold a part already keep showing that part.
function drawStampPreview(span) {
  if (ROOM_MEASURES) {
    roomDrawStampPreview(span)
    return
  }
  if (!placing || stamp.at === null || part !== STAMP || viewMode !== 'plan' || walker) return
  const [left, top, w, h] = stampFrame(stamp.at),
    ghost = new Map()
  for (let r = 0; r < h; r++)
    for (let c = 0; c < w; c++) {
      const o = legend[stamp.rows[r][c]],
        x = left + c,
        z = top + r
      if (o && x >= 0 && z >= 0 && x < W && z < H && !partAt(cell(x, z))) ghost.set(cell(x, z), addItem(0, o))
    }
  for (const [i, v] of ghost) drawPart(floor(v / 8), ...pos(i), ghost)
}
// Shows the stamp at cell i, or as near to it as the whole work is on the map, with all of it in the
// free part of the scene.
function moveStamp(i) {
  const [x, z] = pos(i)
  const [, , w, h] = stampFrame(i)
  const [u, v] = [w >> 1, h >> 1]
  stamp.at = cell(clamp(x, u, W - w + u), clamp(z, v, H - h + v))
  const [left, top] = stampFrame(stamp.at)
  // The words that stay are on the page before its free part is measured: longer ones that came once
  // a passing message had gone would lie over the work.
  notifyEdit('')
  drawEditor()
  showSubject(() => [left, top, left + w, top + h, 2.6])
}
// The cell nearest to the middle of the free scene where the work on the stamp can stand.
function stampSpot() {
  const [l, t, r, b] = freeScene(),
    [gx, gz] = ground((l + r) / 2, (t + b) / 2)
  const x = clamp(floor(gx < 0 ? camera.x : gx), 0, W - 1),
    z = clamp(floor(gz < 0 ? camera.z : gz), 0, H - 1)
  for (let ring = 0; ring <= 24; ring++)
    for (let u = -ring; u <= ring; u++)
      for (let v = -ring; v <= ring; v++) {
        if (max(abs(u), abs(v)) !== ring || x + u < 0 || x + u >= W || z + v < 0 || z + v >= H) continue
        if (innPlan(cell(x + u, z + v))) return cell(x + u, z + v)
      }
  return cell(x, z)
}
function toggleBuilding(on) {
  if (stroke) return
  stop()
  const entering = on && !building
  if (!on) {
    giveUpPlacing()
    if (ROOM_MEASURES) {
      furnCloseSheet(true)
      furnClearChosen()
      if (furn.hand) furn.hand.active = false
    }
  }
  building = on
  walker = null
  hover = null
  compare(false)
  $('buildingViews').hidden = !on
  $('parts').hidden = true
  document.querySelector('main').classList.toggle('building', on)
  document.querySelector('header strong').textContent = on ? '建物をつくる' : 'つくる'
  if (on) {
    part = 0
    viewMode = ''
    if (ROOM_MEASURES && entering) camera.a = ROOM_YAW
    buildingView('plan')
    if (ROOM_MEASURES && sheet === 'tools') furnOpenSheet()
  } else {
    selectTool('move')
    notifyEdit('')
  }
  syncModes()
}
function choosePart(id) {
  if (stroke) return
  part = id
  erasing = false
  if (ROOM_MEASURES && id !== 0) {
    if (furn.hand) furn.hand.active = false
    furnClearChosen()
  }
  notifyEdit('')
  compare(false)
  showHeld()
}
function buildingView(mode) {
  if (stroke) return
  const gaveUp = mode !== 'plan' && giveUpPlacing()
  if (ROOM_MEASURES && mode !== 'plan') {
    furnCloseSheet()
    furnClearChosen()
  }
  walker = null
  erasing = false
  stop()
  notifyEdit('')
  compare(false)
  hover = null
  const failed = mode === 'walk' && !startWalk()
  if (failed) mode = 'plan'
  if (viewMode !== mode) {
    camera.p = ROOM_MEASURES
      ? mode === 'outside'
        ? 0.6
        : ROOM_PITCH
      : mode === 'outside'
        ? 0.6
        : mode === 'walk'
          ? 0.89
          : 1.03
  }
  viewMode = mode
  $('parts').hidden = mode !== 'plan'
  $('overhead').hidden = mode !== 'plan'
  planAngle = null
  for (const b of $('buildingViews').querySelectorAll('[data-view]'))
    b.setAttribute('aria-pressed', b.dataset.view === mode)
  document.querySelector('main').classList.toggle('moving', canNavigate())
  if (mode === 'plan') choosePart(part)
  if (failed) notifyEdit('建物と、その周りに歩ける場所が必要です')
  else if (gaveUp) notifyEdit(GAVE_UP)
  request()
}
let planAngle = null
function updateAngleButton() {
  const straight = camera.p > 1.54
  $('overhead').innerHTML = straight ? 'ななめ<wbr>から' : '真上<wbr>から'
  $('overhead').setAttribute('aria-pressed', straight)
}
function toggleAngle() {
  if (stroke) return
  stop()
  if (camera.p > 1.54) {
    Object.assign(camera, planAngle || (ROOM_MEASURES ? { a: ROOM_YAW, p: ROOM_PITCH } : { a: -0.32, p: 1.03 }))
    planAngle = null
  } else {
    planAngle = { a: camera.a, p: camera.p }
    camera.a = 0
    camera.p = 1.56
  }
  hover = null
  request()
}
function buildingHUD() {
  updateAngleButton()
  $('altitude').hidden = true
  let d = '',
    line = ''
  if (original) line = FIRST_MAP
  else if (viewMode === 'outside') line = say.view
  else {
    if (playing) line = playLine()
    else if (walker) line = (indoors(walker.at) ? '建物の中　' : '外　') + say.walk
    else if (ROOM_MEASURES && part === 0) {
      const m = furnMarks()
      d = m.d
      line = m.line
      $('brush').style.stroke = m.stroke
    } else if (part === 0) line = say.view
    else if (part === STAMP) line = stampLine()
    else if (nudgeLine()) line = NUDGE_LINE
    else
      line =
        part === FLOOR
          ? ROOM_MEASURES
            ? 'なぞってゆかをしく・かべもゆかになる'
            : 'なぞってゆかをしく・かべや家具もゆかになる・' + say.turn
          : say.press + 'で置く・なぞると続けて置く・' + say.turn
    // A work being placed is outlined where it would stand; anything else, where the pointer is.
    const stamping = !walker && part === STAMP,
      spot = stamping && placing ? stamp.at : hover
    if (camera.span > NEAR && !canNavigate()) line = 'つくりたい所を' + say.press + 'すると近づきます'
    else if (spot !== null && !canNavigate() && (!walker || spot !== walker.at) && !(ROOM_MEASURES && part === 0)) {
      const [x, z] = pos(spot),
        [left, top, w, h] = stamping ? stampFrame(spot) : [x, z, 1, 1]
      const ok = walker ? walkable(spot) : stamping ? innPlan(spot) : suitable(spot)
      const y = elevation(x + 0.5, z + 0.5) + 0.13
      d =
        'M' +
        [
          [left, top],
          [left + w, top],
          [left + w, top + h],
          [left, top + h],
        ]
          .map(([a, b]) => project(a, b, y))
          .join('L') +
        'Z'
      $('brush').style.stroke = ok ? '#ffea77' : '#ff6940'
    }
  }
  $('brush').setAttribute('d', d)
  writeSentence(original ? line : message || waited() || line)
  $('stampBar').hidden = !placing || part !== STAMP
  if (placing) {
    // It is put down only where it is seen to stand; from anywhere else the way back to it is shown.
    const seen = stampSeen()
    $('stampPut').hidden = !seen
    $('stampSee').hidden = seen
    $('stampPut').setAttribute('aria-disabled', !innPlan(stamp.at))
    $('stampTurn').hidden = ROOM_MEASURES && (stamp.validTurns?.length ?? 1) <= 1
  }
  document.querySelector('main').classList.toggle('placing', !$('stampBar').hidden)
}
const stampSize = () => {
  const [w, h] = ROOM_MEASURES ? savingStampSize() : [stamp.rows[0].length, stamp.rows.length]
  return w + ' × ' + h
}
function stampLine() {
  if (!placing) return '宿屋を置く所を' + say.press + '（' + stampSize() + ' マス）'
  if (!stampSeen()) return '置く所が見えていません。「置く所を見る」をおしてね'
  return stamp.at !== null && !innPlan(stamp.at)
    ? 'ここには置けません（' + stampSize() + ' マスの平らな空き地が必要です）'
    : say.press + 'で場所を選び「ここに置く」（' + stampSize() + ' マス）'
}
// Inside a building: on one of its parts, or on ground its walls close in.
function indoors(i) {
  return !!partAt(i) || !walker.exterior(i)
}
// Only non-building ground reachable from the surrounding perimeter counts
// as exterior. Missing floor tiles in a closed room stay inside.
function exteriorGround(lot) {
  let left = W,
    right = 0,
    top = H,
    bottom = 0
  for (const i of lot) {
    const [x, z] = pos(i)
    left = min(left, x)
    right = max(right, x)
    top = min(top, z)
    bottom = max(bottom, z)
  }
  // Leave room for adjacent terrain barriers instead of seeding the flood
  // directly on the candidate squares beside the walls.
  const margin = 4
  left = max(0, left - margin)
  right = min(W - 1, right + margin)
  top = max(0, top - margin)
  bottom = min(H - 1, bottom + margin)
  const stride = right - left + 1,
    n = stride * (bottom - top + 1)
  const visited = new Uint8Array(n),
    queue = new Uint32Array(n)
  let end = 0
  function visit(x, z) {
    const k = x - left + stride * (z - top)
    if (visited[k]) return
    const i = cell(x, z)
    if (partAt(i) || !walkable(i)) {
      visited[k] = 2
      return
    }
    visited[k] = 1
    queue[end++] = i
  }
  for (let x = left; x <= right; x++) {
    visit(x, top)
    visit(x, bottom)
  }
  for (let z = top; z <= bottom; z++) {
    visit(left, z)
    visit(right, z)
  }
  for (let j = 0; j < end; j++) {
    const [x, z] = pos(queue[j])
    if (x > left) visit(x - 1, z)
    if (x < right) visit(x + 1, z)
    if (z > top) visit(x, z - 1)
    if (z < bottom) visit(x, z + 1)
  }
  return (i) => {
    const [x, z] = pos(i)
    return x < left || x > right || z < top || z > bottom || visited[x - left + stride * (z - top)] === 1
  }
}
// A freestanding furnishing can be the closest part to the camera. Include
// surrounding wall loops even when no floor connects them to the furnishing.
// Diagonally touching walls also seal a four-directional walking route.
function nearbyFootprint() {
  if (ROOM_MEASURES) return roomNearbyFootprint()
  const remaining = new Set()
  let anchor,
    best = Infinity
  for (const [i, v] of draft) {
    if (v < FLOOR * 8) continue
    remaining.add(i)
    const [x, z] = pos(i),
      score = Math.hypot(x + 0.5 - camera.x, z + 0.5 - camera.z)
    if (score < best) {
      best = score
      anchor = i
    }
  }
  const lot = new Set()
  if (anchor === undefined) return lot
  const [ax, az] = pos(anchor)
  for (const seed of remaining) {
    const group = new Set([seed])
    let left = W,
      right = 0,
      top = H,
      bottom = 0
    remaining.delete(seed)
    for (const i of group) {
      const [x, z] = pos(i)
      left = min(left, x)
      right = max(right, x)
      top = min(top, z)
      bottom = max(bottom, z)
      for (let u = max(0, x - 1); u <= min(W - 1, x + 1); u++)
        for (let v = max(0, z - 1); v <= min(H - 1, z + 1); v++) {
          const j = cell(u, v)
          if (remaining.delete(j)) group.add(j)
        }
    }
    if (ax >= left && ax <= right && az >= top && az <= bottom) for (const i of group) lot.add(i)
  }
  return lot
}
function startWalk() {
  const lot = nearbyFootprint()
  if (!lot.size) return false
  const neighbours = (i) => [i + W, i - W, i + 1, i - 1].filter((j) => valid(j) && abs((j % W) - (i % W)) <= 1)
  const exterior = exteriorGround(lot)
  let score = Infinity,
    at,
    beside
  for (const i of lot)
    for (const j of neighbours(i)) {
      if (!exterior(j) || !neighbours(j).some((k) => walkable(k))) continue
      const [x, z] = pos(j)
      const doorWay = partAt(i) === DOOR && (!ROOM_MEASURES || roomCanCross(j, i))
      const d = Math.hypot(x + 0.5 - camera.x, z + 0.5 - camera.z) + (doorWay ? 0 : W + H)
      if (d < score) {
        score = d
        at = j
        beside = i
      }
    }
  if (at === undefined) return false
  const [x, z] = pos(at)
  if (Math.hypot(x + 0.5 - camera.x, z + 0.5 - camera.z) > min(8, camera.span * min(aspect, 1) * 0.38)) {
    camera.x = x + 0.5
    camera.z = z + 0.5
  }
  walker = { at, path: [at], start: 0, strideStart: 0, angle: 0, exterior, beside }
  return true
}
const STEP_MS = 230
const stepMs = () => (ROOM_MEASURES ? ROOM_STEP_MS : STEP_MS)
function walkTo(i) {
  const w = walker
  if (!valid(i) || !walkable(i)) {
    notifyEdit('そこには入れません')
    return
  }
  const [x, z] = pos(w.at),
    [a, b] = pos(i)
  if (max(abs(x - a), abs(z - b)) > 48) {
    notifyEdit('遠すぎます。もっと近くをえらんでね')
    return
  }
  // Keep the current segment and its clock. Replace only the remaining route.
  const pace = stepMs(),
    now = performance.now(),
    j = min(floor((now - w.start) / pace), w.path.length - 1)
  const midStep = j + 1 < w.path.length
  const path = pathfind([w.path[midStep ? j + 1 : j], i])
  if (!path.length) {
    notifyEdit('そこまで通れる道がありません')
    return
  }
  if (midStep) {
    w.path = [w.path[j], ...path]
    w.start += j * pace
  } else {
    w.path = path
    w.start = now
    w.strideStart = now
  }
  notifyEdit('')
}
function walkKey(e) {
  if (!walker) return false
  if (e.key === 'Escape') {
    buildingView('plan')
    return true
  }
  const dir = { ArrowUp: 0, w: 0, ArrowRight: 1, d: 1, ArrowDown: 2, s: 2, ArrowLeft: 3, a: 3 }[e.key]
  if (dir === undefined || e.metaKey || e.ctrlKey) return false
  e.preventDefault()
  if (walker.path.length > 1) return true
  const [x, z] = pos(walker.at),
    a = ((dir + round(camera.a / (PI / 2))) * PI) / 2
  const u = x + round(sin(a)),
    v = z - round(cos(a))
  if (u >= 0 && u < W && v >= 0 && v < H) {
    const next = cell(u, v)
    if (ROOM_MEASURES && !roomCanCross(walker.at, next)) notifyEdit('そこには入れません')
    else walkTo(next)
  }
  return true
}
function drawWalker() {
  const w = walker,
    pace = stepMs(),
    now = performance.now(),
    t = (now - w.start) / pace,
    j = min(floor(t), w.path.length - 1)
  w.at = w.path[j]
  const moving = j < w.path.length - 1,
    [x, z] = pos(w.at),
    [a, b] = pos(moving ? w.path[j + 1] : w.at)
  const u = x + 0.5 + (a - x) * (t - j),
    v = z + 0.5 + (b - z) * (t - j)
  if (moving) {
    // The figure stays in the part of the scene no bar lies over. In a play that is all it takes:
    // a room that was in view stays where it is. On a walk of one's own, there is room to see ahead.
    const [px, py] = project(u, v),
      [left, top, right, low] = freeScene(),
      body = ((ROOM_MEASURES ? 1.05 : 2.2) * cos(camera.p) * height) / camera.span
    const [x0, x1, y0, y1] = playing
      ? [left + 20, right - 20, top + body, low - 12]
      : [left + (right - left) * 0.17, right - (right - left) * 0.17, top + (low - top) * 0.3, low - (low - top) * 0.19]
    let [qx, qy] = [clamp(px, min(x0, x1), max(x0, x1)), clamp(py, min(y0, y1), max(y0, y1))]
    if (qx !== px || qy !== py) {
      // Where little motion is asked for, the view does not run along: it moves on once, by enough.
      if (calm()) [qx, qy] = [(x0 + x1) / 2, (y0 + y1) / 2]
      const [dx, dz] = delta(px - qx, py - qy)
      camera.x += dx
      camera.z += dz
      bounds()
    }
    w.angle = Math.atan2(a - x, b - z)
    request()
  } else w.path = [w.at]
  const base = elevation(u, v) + (piece(floor(u), floor(v)) ? (ROOM_MEASURES ? ROOM_FLOOR_H : 0.137) : 0.008)
  const frame = floor(((now - w.strideStart) * (ROOM_MEASURES ? ROOM_STRIDE_FRAMES : 6)) / pace) % 10
  groups.get(moving ? 'stride' + frame : 'traveler').list.push(u, base / zoomY, v, w.angle)
}
// Each reusable component is a list of cuboids. Dimensions are in world metres.
// The toolbar projects the same parts as the scene.
const oak = 0x65412c,
  honey = 0xbe8150,
  cream = 0xffe1ad,
  brick = 0xae4730,
  slate = 0x655950,
  teal = 0x23807b
function partBoxes(o, cut = false) {
  const boxes = [],
    box = (...args) => boxes.push(args)
  box(0, 0.037, 0, 1, 0.074, 1, oak)
  for (let k = 0; k < 4; k++)
    box(0, 0.092, k * 0.25 - 0.375, 0.987, 0.052, 0.236, [0xd8985f, 0xc98d58, 0xe1a76b, 0xcb8951][k])
  if (isWall(o)) {
    for (const s of [-1, 1]) box(0.425 * s, cut ? 0.32 : 1.28, 0, 0.15, cut ? 0.42 : 2.36, 0.32, oak)
    if (o !== DOOR) box(0, 0.28, 0, 0.74, 0.35, 0.26, oak)
    else box(0, 0.13, 0, 0.71, 0.04, 0.92, 0xe2ba86)
    if (cut) {
      if (o !== DOOR) box(0, 0.465, 0, 0.7, 0.08, 0.27, o === WINDOW ? 0xffc750 : honey)
      return boxes
    }
    box(0, 2.29, 0, 1, 0.33, 0.35, oak)
    box(0, 2.4, 0, 1, 0.115, 0.46, honey)
    if (o === WALL) {
      box(0, 1.28, 0, 0.71, 1.69, 0.22, cream)
      box(0, 0.63, 0, 0.71, 0.085, 0.256, honey)
      box(0, 2.01, 0, 0.71, 0.08, 0.256, honey)
    }
    if (o === WINDOW) {
      box(0, 0.66, 0, 0.71, 0.43, 0.24, cream)
      box(0, 1.99, 0, 0.71, 0.28, 0.24, cream)
      box(0, 1.37, 0, 0.7, 1, 0.17, 0xffc155)
      box(0, 1.37, 0, 0.07, 1, 0.24, oak)
      box(0, 1.42, 0, 0.72, 0.07, 0.24, oak)
      box(0, 0.87, 0, 0.87, 0.12, 0.51, honey)
      box(0, 1.93, 0, 0.91, 0.09, 0.52, oak)
      for (const t of [-1, 1]) {
        box(0, 0.79, t * 0.274, 0.73, 0.16, 0.18, 0x995834)
        for (let k = -2; k <= 2; k++) {
          box(0.14 * k, 0.916, t * 0.275, 0.14, k % 2 ? 0.14 : 0.22, 0.16, 0x487040)
          if (k % 2 === 0) box(0.14 * k, 1.038, t * 0.286, 0.098, 0.105, 0.11, k === 0 ? 0xffb733 : 0xe76140)
        }
      }
      box(0, 1.85, 0, 0.8, 0.1, 0.34, oak)
    }
    if (o === DOOR)
      for (const s of [-1, 1]) {
        box(0.403 * s, 1.71, 0.21, 0.12, 0.4, 0.14, oak)
        box(0.403 * s, 1.72, 0.24, 0.14, 0.25, 0.16, 0xffc343)
        box(0, 2.28, 0.2 * s, 0.82, 0.3, 0.09, honey)
        box(0, 2.38, 0.37 * s, 1, 0.13, 0.26, teal)
        box(0, 2.27, 0.46 * s, 1, 0.12, 0.08, 0x11524b)
        for (const x of [-0.4, -0.2, 0, 0.2, 0.4]) box(x, 2.18, 0.46 * s, 0.16, 0.07, 0.08, 0xffcf70)
        for (let j = -1; j <= 1; j++) box(0.19 * j, 2.28, 0.26 * s, 0.1, 0.14, 0.05, 0xffdf7b)
      }
  } else if (o === BED) {
    box(0, 0.265, 0, 0.86, 0.3, 0.95, oak)
    box(0, 0.47, 0, 0.8, 0.16, 0.91, 0xfff5ce)
    box(0, 0.59, -0.28, 0.61, 0.14, 0.29, cream)
    box(0, 0.55, 0.18, 0.85, 0.16, 0.58, teal)
    box(0, 0.64, 0.01, 0.84, 0.025, 0.07, 0x9ad6ac)
  } else if (o === COUNTER || o === TABLE) {
    const counter = o === COUNTER,
      h = counter ? 1.01 : 0.73
    for (const s of [-1, 1]) for (const t of [-1, 1]) box(s * 0.31, h / 2, t * 0.27, 0.13, h, 0.14, oak)
    if (counter) {
      box(0, 0.54, 0, 0.98, 0.78, 0.63, honey)
      for (let j = -1; j <= 1; j++) box(j * 0.3, 0.56, 0, 0.21, 0.52, 0.67, oak)
    }
    box(0, h, 0, counter ? 1 : 0.86, 0.13, 0.81, oak)
    box(0, h + 0.08, 0, counter ? 1 : 0.88, 0.058, 0.82, 0xe2a25b)
    box(-0.17, h + 0.17, 0.06, 0.31, 0.12, 0.22, cream)
    box(0.18, h + 0.23, -0.11, 0.16, 0.24, 0.16, teal)
    box(0.18, h + 0.37, -0.11, 0.08, 0.07, 0.08, oak)
  } else if (o === FIRE) {
    box(0, 0.19, 0, 0.94, 0.14, 0.84, slate)
    for (const s of [-1, 1]) box(0.345 * s, 0.52, 0, 0.2, 0.68, 0.71, 0x978675)
    box(0, 0.51, -0.25, 0.55, 0.69, 0.16, 0x45382c)
    for (let j = -1; j <= 1; j++) box(j * 0.15, 0.37, 0.11, 0.14, j ? 0.25 : 0.49, 0.28, j ? 0xff6525 : 0xffbb31)
    box(0, 0.92, 0, 0.99, 0.23, 0.81, slate)
    box(0, 1.74, -0.1, 0.56, 1.46, 0.51, 0x8c7664)
  } else if (o === RUG) {
    box(0, 0.133, 0, 0.95, 0.028, 1, brick)
    for (const s of [-1, 1]) box(s * 0.375, 0.15, 0, 0.053, 0.013, 1, 0xffc557)
    box(0, 0.15, 0, 0.21, 0.013, 0.21, 0xffc557)
  }
  return boxes
}
function roofBoxes(north, south) {
  const boxes = []
  for (let j = 0; j < 4; j++) {
    const z = (j + 0.5) / 4,
      d = min(north + z, south + 1 - z),
      h = 2.43 + 0.47 * d
    boxes.push([0, (h + 2.35) / 2, z - 0.5, 0.998, h - 2.35, 0.25, 0x80452d])
    boxes.push([0, h, z - 0.5, 1, 0.15, 0.265, j % 2 ? 0xba4e32 : 0xc85b38])
    for (const s of [-1, 1]) boxes.push([s * 0.25, h + 0.076, z - 0.5, 0.46, 0.028, 0.23, j % 2 ? 0xd76a42 : 0xc85b3b])
  }
  if (north === south) boxes.push([0, 2.53 + 0.47 * (north + 0.5), 0, 1, 0.18, 0.22, 0x873625])
  return boxes
}
function triangles(boxes) {
  const out = []
  for (const [x, y, z, w, h, d, c] of boxes) {
    const rgb = [(c >> 16) / 255, ((c >> 8) & 255) / 255, (c & 255) / 255]
    for (let axis = 0; axis < 3; axis++)
      for (const sign of [-1, 1]) {
        const n = [0, 0, 0]
        n[axis] = sign
        for (const corner of [0, 1, 3, 0, 3, 2]) {
          const v = n.slice()
          v[(axis + 1) % 3] = corner & 1 ? 1 : -1
          v[(axis + 2) % 3] = corner & 2 ? 1 : -1
          out.push(x + (w * v[0]) / 2, y + (h * v[1]) / 2, z + (d * v[2]) / 2, ...n, ...rgb)
        }
      }
  }
  return new Float32Array(out)
}
// Open: walls nearest the camera are cut low and the roof is off, so the inside can be seen and reached.
// Closed: the building as it looks from outside, and while a visitor of a work has not gone in yet.
// With the eraser in the hand they are open wherever it was taken up: it takes nothing that a roof hides.
const partsOpen = () => erasing || (building && viewMode !== 'outside' && !(playing && playing.roof))
// Drawing and picking must agree on wall cutaways, rotated bays and joints.
const componentGeometry = new Map()
function partLayers(o, x, z, open, emit, previous) {
  function add(key, create, rot = 0) {
    if (!componentGeometry.has(key)) componentGeometry.set(key, create())
    emit(key, componentGeometry.get(key), rot)
  }
  const l = piece(x - 1, z, previous),
    r = piece(x + 1, z, previous),
    n = piece(x, z - 1, previous),
    s = piece(x, z + 1, previous)
  const horizontal = isWall(l) || isWall(r),
    vertical = isWall(n) || isWall(s)
  const cut =
    open &&
    isWall(o) &&
    (camera.p > 1.54 ||
      (cos(camera.a) > 0.2 && !s) ||
      (cos(camera.a) < -0.2 && !n) ||
      (sin(camera.a) < -0.2 && !r) ||
      (sin(camera.a) > 0.2 && !l))
  const key = 'build' + o + (cut ? 'cut' : '')
  add(key, () => partBoxes(o, cut), isWall(o) && vertical && !horizontal ? PI / 2 : 0)
  if (o === WALL && horizontal && vertical) add('joint' + cut, () => partBoxes(WALL, cut).slice(5), PI / 2)
}
// The piece of roof over one cell: its name and boxes. It slopes up from the nearest eaves.
function roofOver(x, z) {
  let a = 0,
    b = 0
  while (a < 4 && piece(x, z - a - 1)) a++
  while (b < 4 && piece(x, z + b + 1)) b++
  const roof = 'roof' + a + '-' + b
  if (!componentGeometry.has(roof)) componentGeometry.set(roof, roofBoxes(a, b))
  return [roof, componentGeometry.get(roof)]
}
function drawPart(o, x, z, plan) {
  // Its own height from afar too: that of the land is smoothed there, and beside a slope tears the roof apart.
  const y = centerStep(cell(x, z))
  function add(key, boxes, rot = 0) {
    if (!groups.has(key)) buildGroup(key, triangles(boxes))
    groups.get(key).list.push(x + 0.5, y, z + 0.5, rot)
  }
  const open = partsOpen()
  partLayers(o, x, z, open, add, plan)
  if (open) return
  add(...roofOver(x, z))
  if (o === FIRE)
    add('chimney', [
      [0, 3.38, -0.1, 0.56, 2.2, 0.51, 0x987d69],
      [0, 4.51, -0.1, 0.7, 0.19, 0.64, slate],
      [0, 4.61, -0.1, 0.42, 0.04, 0.38, 0x372e26],
    ])
}
// Whether the last pick landed on a roof.
let pickedRoof = false,
  pickedAt = 0 // … and how high it met what it landed on
// Orthographic ray parameterized by world height. The highest intersection
// above the terrain is the foremost visible box, including at the map edge.
function sightLine(px, py) {
  const { a, p, span } = camera
  const [dx, dz] = delta(px - viewCenterX(), py - viewCenterY() - (focusY() * cos(p) * height) / span)
  return { ox: camera.x + dx, oz: camera.z + dz, vx: (-sin(a) * cos(p)) / sin(p), vz: (cos(a) * cos(p)) / sin(p) }
}
function pickPart(px, py, gx, gz) {
  if (ROOM_MEASURES) return roomPickPart(px, py, gx, gz)
  const { ox, oz, vx, vz } = sightLine(px, py)
  let front = gx < 0 || gz < 0 ? 0 : elevation(gx, gz),
    owner = null
  // Bound the search by the tallest component: a wall when the building is open, the chimney when not.
  const open = partsOpen(),
    high = HEIGHT_LIMIT * step + (open ? 3 : 5)
  pickedRoof = false
  // A drag picks against its starting geometry so a newly removed object
  // cannot expose another target under the same pointer mid-stroke.
  const previous = stroke?.cells
  const x0 = max(0, floor(min(ox + vx * front, ox + vx * high))),
    x1 = min(W - 1, floor(max(ox + vx * front, ox + vx * high)))
  const z0 = max(0, floor(min(oz + vz * front, oz + vz * high))),
    z1 = min(H - 1, floor(max(oz + vz * front, oz + vz * high)))
  for (let z = z0; z <= z1; z++)
    for (let x = x0; x <= x1; x++) {
      const i = cell(x, z),
        o = partAt(i, previous)
      if (!o) continue
      const base = centerStep(i) * zoomY
      // All layers are axis-aligned or rotated by one quarter turn.
      const test = (boxes, rot, roof = false) => {
        for (const [cx, cy, cz, w, h, d] of boxes) {
          let low = max(front, base + cy - h / 2),
            top = base + cy + h / 2
          if (top <= low) continue
          const u = x + 0.5 + (rot ? cz : cx) - ox,
            v = z + 0.5 + (rot ? -cx : cz) - oz
          const rx = (rot ? d : w) / 2,
            rz = (rot ? w : d) / 2
          if (abs(vx) < 1e-10) {
            if (abs(u) > rx) continue
          } else {
            const near = (u - rx) / vx,
              far = (u + rx) / vx
            low = max(low, min(near, far))
            top = min(top, max(near, far))
          }
          if (abs(vz) < 1e-10) {
            if (abs(v) > rz) continue
          } else {
            const near = (v - rz) / vz,
              far = (v + rz) / vz
            low = max(low, min(near, far))
            top = min(top, max(near, far))
          }
          if (top >= low && top > front) {
            front = top
            owner = i
            pickedRoof = roof
          }
        }
      }
      let turned = 0
      partLayers(
        o,
        x,
        z,
        open,
        (_, boxes, rot) => {
          turned = rot
          test(boxes, rot)
        },
        previous,
      )
      if (open) continue
      // Seen from outside, a doorway is the way in, not a hole onto the floor behind it.
      if (o === DOOR) test([[0, 1.2, 0, 0.72, 2.2, 0.3]], turned)
      test(roofOver(x, z)[1], 0, true)
    }
  pickedAt = front
  return owner
}
function partIcon(o) {
  if (o === 0 || o === STAMP) return palette.find(([k]) => k === (o ? 'house' : 'move'))[2]
  const boxes = partBoxes(o),
    faces = [],
    scale = isWall(o) || o === FIRE ? 9.6 : 17
  const point = (x, y, z) => [
    16 + scale * (x * 0.88 - z * 0.46),
    isWall(o) || o === FIRE
      ? 27 - scale * (y * 0.91 - z * 0.34 - x * 0.18)
      : 22 - scale * (y * 0.82 - z * 0.49 - x * 0.26),
  ]
  for (const [x, y, z, w, h, d, c] of boxes) {
    const points = Array.from({ length: 8 }, (_, i) =>
      point(x + (i & 1 ? w : -w) / 2, y + (i & 2 ? h : -h) / 2, z + (i & 4 ? d : -d) / 2),
    )
    for (const [ix, k] of [
      ['4576', 0.86],
      ['1375', 0.67],
      ['2376', 1.1],
    ]) {
      const rgb = [c >> 16, (c >> 8) & 255, c & 255].map((v) => min(255, round(v * k)))
      faces.push([
        x * 0.4 + y * 0.6 + z,
        '<polygon fill="rgb(' + rgb + ')" points="' + [...ix].map((i) => points[i]).join(' ') + '"/>',
      ])
    }
  }
  return faces
    .toSorted((a, b) => a[0] - b[0])
    .map((f) => f[1])
    .join('')
}
function setupBuilding(restored) {
  $('overhead').onclick = toggleAngle
  const names = ROOM_MEASURES
    ? [
        [0, '見まわす'],
        [FLOOR, 'ゆか'],
        [WALL, 'かべ'],
        [WINDOW, 'まど'],
        [DOOR, '入口'],
        [STAMP, '宿屋'],
      ]
    : [
        [0, '見まわす'],
        [FLOOR, 'ゆか'],
        [WALL, 'かべ'],
        [WINDOW, 'まど'],
        [DOOR, '入口'],
        [BED, 'ベッド'],
        [COUNTER, '受付'],
        [TABLE, 'テーブル'],
        [FIRE, 'だんろ'],
        [RUG, 'じゅうたん'],
        [STAMP, '宿屋'],
      ]
  for (const [id, name] of names) {
    const btn = document.createElement('button')
    btn.dataset.part = id
    btn.innerHTML = '<svg viewBox="0 0 32 32" aria-hidden="true">' + partIcon(id) + '</svg>' + name
    btn.onclick = () => {
      stopPlacing()
      choosePart(id)
    }
    $('parts').append(btn)
  }
  if (ROOM_MEASURES) furnSetupBuilding()
  for (const btn of $('buildingViews').querySelectorAll('[data-view]'))
    btn.onclick = () => buildingView(btn.dataset.view)
  $('sample').onclick = () => {
    if (stroke) return
    stopPlacing()
    compare(false)
    if (innPlan(sampleSite)) placeInn(sampleSite)
    else if (partAt(sampleSite)) {
      focusInn(sampleSite)
      part = 0
      buildingView('plan')
    } else {
      buildingView('plan')
      choosePart(STAMP)
      notifyEdit('見本を置く所がふさがっています。ほかの空き地をえらんでね')
    }
  }
  if (startView === 'build') {
    document.title = 'goccha ｜ 建物をつくる'
    toggleBuilding(true)
    // A visitor who comes back finds the world they left, not a second sample.
    if (!restored) $('sample').click()
  }
}
