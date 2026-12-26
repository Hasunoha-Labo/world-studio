// Corner heights use the same NW-SE triangulation and units as the expedition.
// Base and proposed heights stay separate for routing, comparison and file validation.
const STRIDE = W + 1,
  HEIGHT_LIMIT = 20,
  MAX_CORNERS = 16384
const raised = new Map(),
  dirtyHeight = new Set()
const sculptTools = new Set(['raise', 'lower', 'level', 'ramp'])
let baseHeights,
  planHeights,
  sculpt = false
const corner = (x, z) => z * STRIDE + x,
  cornerPos = (j) => [j % STRIDE, floor(j / STRIDE)]
function initHeights() {
  baseHeights = heights
  planHeights = heights.slice()
  heights = planHeights
}
function corners(i) {
  const [x, z] = pos(i),
    j = corner(x, z)
  return [j, j + 1, j + STRIDE, j + STRIDE + 1]
}
// Whether a tool leaves a corner alone: beside what the land keeps for itself, and beside what somebody put down.
function protectedCorner(j) {
  const [x, z] = cornerPos(j)
  for (let b = max(z - 1, 0); b <= min(z, H - 1); b++)
    for (let a = max(x - 1, 0); a <= min(x, W - 1); a++) {
      const i = cell(a, b)
      if (locked(i) || (draft.get(i) ?? 0) >= 8 || (ROOM_MEASURES && hasBuildingCell(i))) return true
    }
  return false
}
function writeHeight(j, v) {
  if (v === undefined || v === baseHeights[j]) raised.delete(j)
  else raised.set(j, v)
  planHeights[j] = raised.get(j) ?? baseHeights[j]
  dirtyHeight.add(j)
}
function syncHeights() {
  if (!dirtyHeight.size) return
  let x0 = W,
    z0 = H,
    x1 = 0,
    z1 = 0
  for (const j of dirtyHeight) {
    const [x, z] = cornerPos(j)
    x0 = min(x, x0)
    x1 = max(x, x1)
    z0 = min(z, z0)
    z1 = max(z, z1)
  }
  gl.activeTexture(gl.TEXTURE0)
  gl.bindTexture(gl.TEXTURE_2D, textures[0])
  gl.pixelStorei(gl.UNPACK_ROW_LENGTH, STRIDE)
  gl.texSubImage2D(
    gl.TEXTURE_2D,
    0,
    x0,
    z0,
    x1 - x0 + 1,
    z1 - z0 + 1,
    gl.RED,
    gl.UNSIGNED_BYTE,
    heights,
    corner(x0, z0),
  )
  gl.pixelStorei(gl.UNPACK_ROW_LENGTH, 0)
  gl.generateMipmap(gl.TEXTURE_2D)
  dirtyHeight.clear()
}
// The places the game keeps free beside this corner.
function keptBeside(j) {
  const [x, z] = cornerPos(j),
    out = []
  for (let b = max(z - 1, 0); b <= min(z, H - 1); b++)
    for (let a = max(x - 1, 0); a <= min(x, W - 1); a++) if (walkProtected.has(cell(a, b))) out.push(cell(a, b))
  return out
}
// Whether one of them would be too steep to step on.
const steepWalkProtected = (j, field = planHeights) => keptBeside(j).some((i) => tooSteep(flatness(i, field)))
// Which of these corners go back to their first height, all in one move, and the kept places that hold the others:
// those would become too steep. One that is so already holds nothing, so that it can be put right.
function goBack(list) {
  const was = new Map(list.map((j) => [j, planHeights[j]])),
    go = new Set(list),
    near = new Set(list.flatMap(keptBeside).filter((i) => !tooSteep(flatness(i)))),
    holders = new Set()
  for (const j of go) planHeights[j] = baseHeights[j]
  // A place that keeps its corners can make the one beside it steep: until none is.
  for (let steep; (steep = [...near].find((i) => tooSteep(flatness(i)))) !== undefined; near.delete(steep)) {
    holders.add(steep)
    for (const j of corners(steep)) if (go.delete(j)) planHeights[j] = was.get(j)
  }
  for (const [j, h] of was) planHeights[j] = h
  return { go: [...go], holders: [...holders] }
}
function cornerEdit(j, v) {
  if (protectedCorner(j)) {
    stroke.message = 'ここは高さを変えられません。建物や入口、置いた物の下です'
    return
  }
  const clamped = clamp(v, 0, HEIGHT_LIMIT)
  const before = planHeights[j]
  // A world that was opened may be too steep there already: then it is put right one corner after the other.
  const steep = steepWalkProtected(j)
  planHeights[j] = clamped
  const blocksWalk = !steep && steepWalkProtected(j)
  planHeights[j] = before
  if (blocksWalk) {
    stroke.message = 'ここはゲームの中で使う場所なので、歩けない坂にはできません'
    return
  }
  if (!raised.has(j) && raised.size >= MAX_CORNERS && clamped !== baseHeights[j]) {
    stroke.message = '高さを変えられるのは、ここまでです。先に、高さを変えた所を「けしゴム」で消してね'
    return
  }
  const prev = raised.get(j)
  if (!stroke.levels.has(j)) stroke.levels.set(j, prev)
  writeHeight(j, clamped)
  if (ROOM_MEASURES && !savingWorldFits()) {
    writeHeight(j, prev)
    stroke.message = WORLD_FULL_MSG
  }
}
function heightPaint(i) {
  for (const j of corners(i)) {
    // Adjacent brush samples share corners. Apply the step only once per gesture.
    if (stroke.levels.has(j)) continue
    let v = planHeights[j]
    if (tool === 'level') v = stroke.reference
    else v += stroke.amount * (tool === 'raise' ? 1 : -1)
    if (v < 0) stroke.message = 'これより低くはできません'
    if (v > HEIGHT_LIMIT) stroke.message = '6 m より高くはできません'
    cornerEdit(j, v)
  }
}
function centerStep(i, field = planHeights) {
  const [j] = corners(i)
  return round((field[j] + field[j + STRIDE + 1]) / 2)
}
function rollbackHeights(changes) {
  for (const [j, h] of changes) writeHeight(j, h)
}
// Drag along the dominant grid axis. End tiles stay level. Round each
// intermediate cross-section independently so the two ends always meet.
function rampTo(i) {
  rollbackHeights(stroke.levels)
  stroke.levels.clear()
  stroke.message = ''
  const [x, z] = pos(stroke.start),
    [u, v] = pos(i)
  const horizontal = abs(u - x) > abs(v - z)
  const dx = horizontal ? Math.sign(u - x) : 0,
    dz = horizontal ? 0 : Math.sign(v - z)
  const length = max(abs(u - x), abs(v - z))
  if (length < 2) {
    stroke.message = '高い所から低い所へ、2マス以上なぞってね'
    return
  }
  const a = stroke.reference,
    b = centerStep(cell(x + dx * length, z + dz * length)),
    r = brushRadius()
  for (let t = 0; t <= length + 1; t++) {
    const value = round(a + (b - a) * clamp((t - 1) / (length - 1), 0, 1))
    for (let w = -r; w <= r + 1; w++) {
      const cx = x + (horizontal ? dx * t + (dx < 0 ? 1 : 0) : w)
      const cz = z + (horizontal ? w : dz * t + (dz < 0 ? 1 : 0))
      if (cx >= 0 && cx <= W && cz >= 0 && cz <= H) cornerEdit(corner(cx, cz), value)
    }
  }
  if (abs(a - b) > length - 1) stroke.message = '急すぎて歩けません。もっと長くなぞると、ゆるやかになります'
}
function heightDiff(changes) {
  const diff = []
  for (const [j, old] of changes) if (old !== raised.get(j)) diff.push([j, old, raised.get(j)])
  return diff
}
function heightHint() {
  const hints = {
    raise: 'なぞった所を高くする',
    lower: 'なぞった所を低くする',
    level: 'おしはじめた所と同じ高さにする',
    ramp: '高い所から低い所へ、まっすぐなぞる',
  }
  if (hover === null) return hints[tool] + '・オレンジ色の坂は歩けない・' + say.turn
  if (corners(hover).every((j) => protectedCorner(j))) return 'ここは高さを変えられません。建物や入口、置いた物の下です'
  return tooSteep(flatness(hover, heights))
    ? '急で歩けません。となりとの差が 30 cm までなら歩けます'
    : hints[tool] + '・オレンジ色の坂は歩けない'
}
function totalChanges() {
  return (ROOM_MEASURES ? savingChangedCellCount() : draft.size) + raised.size
}
function activeTerrain() {
  return sculpt && !building && !erasing && sculptTools.has(tool) && !original
}
function setPalette(on) {
  if (stroke) return
  sculpt = on
  $('palette').classList.toggle('terrain', on)
  for (const b of $('palette').querySelectorAll('[data-tool]')) {
    b.hidden = b.dataset.tool !== 'move' && sculptTools.has(b.dataset.tool) !== on
  }
  $('amount').hidden = !on
  $('size').value = '1'
  selectTool('move')
  syncModes()
}
// Intersect the sight line with the front-most terrain triangle. Split the ray
// at cell edges and NW-SE diagonals, where the elevation gradient changes.
// `field`: the heights to go by, where they are not those of now.
function pickGround(px, py, field = heights) {
  const { x, z, span, p } = camera
  function at(h) {
    const [dx, dz] = delta(px - viewCenterX(), py - viewCenterY() + ((h * step - focusY()) * cos(p) * height) / span)
    return [x + dx, z + dz]
  }
  const [a, b] = at(HEIGHT_LIMIT),
    [c, d] = at(0),
    times = [0, 1]
  function split(start, end) {
    for (let k = floor(min(start, end)) + 1; k < max(start, end); k++) times.push((k - start) / (end - start))
  }
  split(a, c)
  split(b, d)
  split(a - b, c - d)
  times.sort((u, v) => u - v)
  let last = 0,
    gap = 0
  for (const t of times) {
    const u = a + (c - a) * t,
      v = b + (d - b) * t
    const next = (1 - t) * HEIGHT_LIMIT * step - elevation(u, v, field)
    if (next <= 1e-7) {
      const f = gap > 0 ? last + ((t - last) * gap) / (gap - next) : t
      const tx = a + (c - a) * f,
        tz = b + (d - b) * f
      if (tx >= 0 && tz >= 0 && tx <= W && tz <= H) return [tx, tz]
    }
    last = t
    gap = next
  }
  return [-1, -1]
}
