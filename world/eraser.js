// The eraser: one tool for everything. What is pressed is what is seen there, and one press takes one
// thing of it, from the top down. What a press would take is asked in one place (topOf): the outline and
// the name beside the finger, the press itself, and what is said to stay all come from its answer.
let erasing = false // whether it is in the hand; what was held before stays the tool of its list

// What can lie on a cell, from the top down. Each says of cell i, whose value is v, what of its kind is
// there: { word, value } with what the cell is without it, or { word, corners } with the corners that go
// back to their first height; null when there is none. A new kind of thing is one more line here.
const LAYERS = {
  thing(i, v) {
    const o = floor(v / 8)
    if (!o || o === FLOOR) return null
    // With the stones goes the water, where it alone would shut a place the game keeps free.
    const below = o === STONES && walkProtected.has(i) ? baseCells[i] : v % 8
    // A part of a building stands on a floor of its own cell.
    return { word: thingWord(v), value: addItem(below, o > FLOOR ? FLOOR : 0) }
  },
  floor: (i, v) => (floor(v / 8) === FLOOR ? { word: thingWord(v), value: v % 8 } : null),
  // Below what was laid is the ground of the first map: without the tree that grew there, for no eraser puts a
  // thing. A rock is ground of its own kind, and is there again.
  ground: (i, v) => (v % 8 === baseCells[i] ? null : { word: groundWord(v % 8), value: baseCells[i] }),
  height(i) {
    const moved = corners(i).filter((j) => raised.has(j))
    if (!moved.length) return null
    const up = moved.reduce((sum, j) => sum + raised.get(j) - baseHeights[j], 0),
      word = up < 0 ? '低くした所' : '高くした所',
      // What one press may not do alone, a finger that goes over the whole hill can.
      free = [i, ...(stroke?.hills ?? [])].flatMap(corners).filter((j) => raised.has(j) && !protectedCorner(j)),
      { go, holders } = goBack([...new Set(free)])
    if (go.length) return { word, corners: go }
    const things = !free.length || holders.flatMap(corners).some((j) => raised.has(j) && protectedCorner(j))
    return { word, why: things ? THING_FIRST : TOGETHER }
  },
}
const THING_FIRST = 'となりの物を先に消すと、ここも消せます'
const TOGETHER = 'ここだけだと急な坂になるので、まわりもなぞって消してね'
// The topmost thing of cell i: { layer, word, value or corners }. Or, with `why`, the reason it stays.
function topOf(i) {
  if (ROOM_MEASURES) {
    const bTop = savingTopOf(i)
    if (bTop) return bTop
  }
  const v = valueNow(i)
  for (const [layer, find] of Object.entries(LAYERS)) {
    const found = find(i, v)
    if (!found) continue
    // Without its stepping stones a place the game keeps free may be water.
    const blocks =
      walkProtected.has(i) && 'value' in found && found.value !== baseAt(i) && allowed(i, v) && !allowed(i, found.value)
    return { layer, ...found, ...(blocks && { why: walkProtected.get(i) }) }
  }
  // Of what the map has of itself a rock is the only thing no value of a cell can take away.
  const stands = FIRST_THINGS[fixed.get(i)] ?? (baseCells[i] === ROCK && wildAt(i) ? '岩' : undefined)
  return { word: stands, why: 'はじめからある' + (stands || groundWord(v % 8)) + 'は、消せません' }
}
const ROCK = 4 // the ground that rocks stand on
const FIRST_THINGS = { House: '家', Landmark: 'とう', Entrance: '入口', Fence: 'さく' }
const canTake = (top) => !top.why

// ---- What a press or a stroke does. A stroke takes one kind of thing only, the kind it took first: the
// finger that goes over the furniture of a room leaves the floor between it.
function eraseAt(i) {
  if (justErased(i) || (ROOM_MEASURES && stroke.erased?.cells.has(i))) return
  const top = topOf(i)
  if (top.layer === 'height' && (stroke.erased?.layer ?? 'height') === 'height') stroke.hills.add(i)
  if (!canTake(top)) {
    stroke.message ||= top.why
    return
  }
  stroke.erased ??= { layer: top.layer, words: new Set(), cells: new Set() }
  const { layer, words, cells } = stroke.erased
  if (top.layer !== layer) return
  if (ROOM_MEASURES && top.bErase) {
    const taken = savingEraseBuilding(top)
    if (!taken) return
    for (const c of taken) cells.add(c)
  } else if (top.corners)
    for (const j of top.corners) {
      if (!stroke.levels.has(j)) stroke.levels.set(j, raised.get(j))
      writeHeight(j)
    }
  else {
    // A tree of the first map that goes is one more cell that is not as it was.
    if (!draft.has(i) && (ROOM_MEASURES ? savingChangedCellCount() : draft.size) >= MAX_CELLS) {
      stroke.message = FULL_MAP
      return
    }
    const prev = draft.get(i)
    stroke.cells.set(i, prev)
    setCell(i, top.value)
    if (ROOM_MEASURES && !savingWorldFits()) {
      setCell(i, prev)
      stroke.message = WORLD_FULL_MSG
      return
    }
  }
  words.add(top.word)
  cells.add(i)
}
// What the eraser took last, and when that was seen: a finger that comes down once more at that place, or on
// one of those cells, before anyone can have looked does not mean what was below or behind.
let lastErased = { cells: new Set(), at: -Infinity, said: '' }
const tooSoon = (at) => at - lastErased.at < READ
// Told by when the finger came down, also while it still lies there: what is shown then is what lifting it does.
const justErased = (i) =>
  tooSoon(stroke?.pressed ?? aim?.event.timeStamp ?? performance.now()) && lastErased.cells.has(i)
const wordsOf = (words) => [...words].slice(0, 2).join('と') + (words.size > 2 ? 'など' : '')
// Says what a press or a stroke did, in the words on the buttons.
function erasedWords({ erased, message, track, hills }) {
  if (erased?.words.size) {
    const rest = erased.layer === 'height' && [...hills].map(topOf).find(({ why, layer }) => why && layer === 'height')
    const left = new Set([...erased.cells].map(topOf).filter(canTake).map(({ word }) => word)) // prettier-ignore
    const said = rest
      ? wordsOf(erased.words) + 'を、すこしだけ消しました。' + rest.why
      : wordsOf(erased.words) + 'を消しました' + (left.size ? '。' + wordsOf(left) + 'はのこっています' : '')
    lastErased = { cells: erased.cells, at: performance.now(), said }
    // The outline of what is there now comes when it can be pressed.
    setTimeout(request, READ)
    return said
  }
  if (message || !track.length) return message
  const top = topOf(track.at(-1))
  return canTake(top) ? 'つづけておしたので、' + top.word + 'はのこしました' : lastErased.said
}

// ---- Taking it up and putting it down.
function takeEraser() {
  if (stroke || playing) return
  const gaveUp = giveUpPlacing()
  if (building && (viewMode !== 'plan' || walker)) buildingView('plan')
  if (ROOM_MEASURES) {
    if (furn.hand) furn.hand.active = false
    furnClearChosen()
  }
  erasing = true
  placed = null // the arrows are for what a tool put down
  notifyEdit(gaveUp ? GAVE_UP : '')
  compare(false)
  showHeld()
}
// Which button is down: that of the tool in the hand.
function showHeld() {
  for (const b of $('palette').querySelectorAll('[data-tool]'))
    b.setAttribute('aria-pressed', !erasing && b.dataset.tool === tool)
  // While a work is on the stamp, the inn's button is not what is being placed.
  for (const b of $('parts').children) b.setAttribute('aria-pressed', !erasing && +b.dataset.part === part && !placing)
}

// ---- What is seen under a point of the scene.
// What the map has of itself on cell i, as it is drawn: [shape, x, height, z, turn], or null. The height is in m.
const wild = new Map() // block → cell → what grows or lies there: [x, z, shape, turn, whether it is a tree]
function wildAt(i) {
  const key = blockKey(...pos(i))
  if (!wild.has(key)) wild.set(key, new Map((chunks.get(key) ?? []).map((row) => [cell(floor(row[0]), floor(row[1])), row])))
  return wild.get(key).get(i)
} // prettier-ignore
function firstModel(i) {
  if (fixed.has(i)) {
    if (fixed.get(i) === 'House') return null
    const row = data.features.find(([u, v]) => cell(u, v) === i)
    if (!row) return null
    const [x, z, , key] = row
    return [key, x, footOf(i) * zoomY, z, 0]
  }
  const found = wildAt(i)
  if (!found) return null
  const [x, z, key, turn, pine] = found
  return [camera.span < 42 ? key : pine ? 'conifer' : 'ridge', x, elevation(x, z), z, turn]
}
// The model on cell i, which is not a part of a building. `previous`: what the cells of a stroke were before it.
function modelAt(i, previous) {
  if (ROOM_MEASURES && (previous ? stroke?.roomPlan?.byCell.has(i) : hasBuildingCell(i))) return null
  const v = previous?.has(i) ? previous.get(i) : draft.get(i)
  if (v === undefined) return firstModel(i)
  const o = floor(v / 8)
  if (!o || o >= FLOOR) return null
  const [key, x, y, z, turn] = ownModel(o, i, camera.span)
  return [key, x, y < 0 ? elevation(x, z) : y * zoomY, z, turn]
}
// The box round a model: [x0, y0, z0, x1, y1, z1]. Found once.
function boxAround(key) {
  const group = groups.get(key)
  if (group.box) return group.box
  const box = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]
  for (let k = 0; k < group.geo.length; k += 9)
    for (let axis = 0; axis < 3; axis++) {
      box[axis] = min(box[axis], group.geo[k + axis])
      box[axis + 3] = max(box[axis + 3], group.geo[k + axis])
    }
  return (group.box = box)
}
// Where the sight line meets the model, as the height above the ground of the map, or -Infinity. The line is
// at (ox + vx * h, oz + vz * h) at height h.
function meets([key, x, y, z, turn], { ox, oz, vx, vz }) {
  const { geo } = groups.get(key),
    [c, s] = [cos(turn), sin(turn)]
  // The line seen from the model.
  const [px, pz] = [ox + vx * y - x, oz + vz * y - z],
    [ax, az, dx, dz] = [c * px - s * pz, s * px + c * pz, c * vx - s * vz, s * vx + c * vz]
  // Most lines pass beside the box: then none of its triangles, which may be hundreds, is looked at.
  const [left, foot, near, right, top, far] = boxAround(key)
  let [low, high] = [foot, top]
  for (const [from, by, a, b] of [
    [ax, dx, left, right],
    [az, dz, near, far],
  ]) {
    if (abs(by) < 1e-9) {
      if (from < a || from > b) return -Infinity
      continue
    }
    low = max(low, min((a - from) / by, (b - from) / by))
    high = min(high, max((a - from) / by, (b - from) / by))
  }
  if (low > high + 1e-9) return -Infinity
  let best = -Infinity
  for (let k = 0; k < geo.length; k += 27) {
    const [x0, y0, z0] = [geo[k], geo[k + 1], geo[k + 2]],
      [x1, y1, z1] = [geo[k + 9] - x0, geo[k + 10] - y0, geo[k + 11] - z0],
      [x2, y2, z2] = [geo[k + 18] - x0, geo[k + 19] - y0, geo[k + 20] - z0]
    const [nx, ny, nz] = [z2 - dz * y2, dz * x2 - dx * z2, dx * y2 - x2],
      det = x1 * nx + y1 * ny + z1 * nz
    if (abs(det) < 1e-12) continue
    const [tx, ty, tz] = [ax - x0, -y0, az - z0],
      u = (tx * nx + ty * ny + tz * nz) / det
    if (u < 0 || u > 1) continue
    const [qx, qy, qz] = [ty * z1 - tz * y1, tz * x1 - tx * z1, tx * y1 - ty * x1],
      v = (dx * qx + qy + dz * qz) / det
    if (v < 0 || u + v > 1) continue
    best = max(best, y + (x2 * qx + y2 * qy + z2 * qz) / det)
  }
  return best
}
const TALLEST = 9 // m: a tower
const SLACK = [4, 8].flatMap((r) => [[r, 0], [0, -r], [r * 0.7, -r * 0.7], [r * 0.7, r * 0.7]]) // prettier-ignore
// The cell a press at a point of the scene is for. A finger on a fence is between its rails as often as on one:
// what is there on both sides of the point is meant, and where there is nothing but land, a thing right beside
// it too. Not while a line is drawn.
function pickSeen({ offsetX, offsetY }) {
  const i = foremost(offsetX, offsetY)
  if (i === null || stroke?.screen.dragging) return i
  const top = topOf(i)
  if (top.layer ? top.layer === 'thing' : top.word) return i
  const thingAt = (dx, dy) => {
    const j = foremost(offsetX + dx, offsetY + dy)
    return j !== null && topOf(j).layer === 'thing' ? j : null
  }
  const sides = SLACK.map(([dx, dy]) => [thingAt(dx, dy), thingAt(-dx, -dy)])
  const between = sides.find(([j, k]) => j !== null && j === k)
  return between?.[0] ?? (canTake(top) ? null : sides.flat().find((j) => j !== null)) ?? i
}
// The cell of the foremost thing at a point, whatever kind it is, or of the ground there.
function foremost(offsetX, offsetY) {
  const levels = stroke?.levelsWere ?? heights,
    [gx, gz] = pickGround(offsetX, offsetY, levels),
    line = sightLine(offsetX, offsetY),
    inside = gx >= 0 && gz >= 0 && gx < W && gz < H
  let front = inside ? elevation(gx, gz, levels) : 0,
    owner = inside ? cell(floor(gx), floor(gz)) : null
  const part = pickPart(offsetX, offsetY, gx, gz)
  if (part !== null) {
    owner = part
    if (!ROOM_MEASURES || !roomPickedDoorAir) front = pickedAt
  }
  const townHit = pickTown(line, front)
  if (townHit) [front, owner] = [townHit.at, townHit.cell]
  const { ox, oz, vx, vz } = line,
    high = HEIGHT_LIMIT * step + TALLEST,
    long = Math.hypot(vx, vz)
  const [xs, zs] = [
    [ox + vx * front, ox + vx * high],
    [oz + vz * front, oz + vz * high],
  ]
  for (let z = max(0, floor(min(...zs)) - 1); z <= min(H - 1, floor(max(...zs)) + 1); z++)
    for (let x = max(0, floor(min(...xs)) - 1); x <= min(W - 1, floor(max(...xs)) + 1); x++) {
      // Every model stays within a step of its cell.
      if (long > 1e-6 && abs((x + 0.5 - ox) * vz - (z + 0.5 - oz) * vx) > long * 1.5) continue
      const i = cell(x, z),
        found = modelAt(i, stroke?.cells),
        at = found ? meets(found, line) : -Infinity
      if (at > front) [front, owner] = [at, i]
    }
  return owner
}

// ---- What the next press takes is outlined, with its name beside it, before the finger is lifted.
// The corners, in world metres, of all that is drawn of what stands on cell i.
function bodyOf(i) {
  const [x, z] = pos(i),
    o = partAt(i),
    out = []
  const add = ([x0, y0, z0, x1, y1, z1], [u, y, w, turn]) => {
    for (const a of [x0, x1]) for (const b of [z0, z1]) for (const h of [y0, y1]) out.push([u + cos(turn) * a + sin(turn) * b, w + cos(turn) * b - sin(turn) * a, y + h]) // prettier-ignore
  }
  if (o) {
    if (ROOM_MEASURES) return roomBodyOf(i)
    const at = [x + 0.5, centerStep(i) * zoomY, z + 0.5]
    partLayers(o, x, z, true, (_, boxes, turn) => {
      for (const [bx, by, bz, w, h, d] of boxes)
        add([bx - w / 2, by - h / 2, bz - d / 2, bx + w / 2, by + h / 2, bz + d / 2], [...at, turn])
    })
    return out
  }
  const townBox = fixed.get(i) === 'House' ? townBodyOf(i) : null
  if (townBox) return townBox
  const found = modelAt(i)
  if (!found) return null
  const [key, u, y, w, turn] = found
  add(boxAround(key), [u, max(y, 0), w, turn])
  return out
}
// The line round points of the screen.
function around(points) {
  const sorted = points.toSorted((a, b) => a[0] - b[0] || a[1] - b[1])
  const half = (list) => {
    const out = []
    for (const [x, y] of list) {
      while (out.length > 1) {
        const [[a, b], [c, d]] = out.slice(-2)
        if ((c - a) * (y - b) - (d - b) * (x - a) > 0) break
        out.pop()
      }
      out.push([x, y])
    }
    return out.slice(0, -1)
  }
  return [...half(sorted), ...half(sorted.toReversed())]
}
// Where a mouse is on the scene. What is under it changes also when it lies still: a thing goes, the view turns.
let resting = null
function restsAt({ offsetX, offsetY, pointerType }) {
  if (pointerType !== 'touch') resting = { offsetX, offsetY, pointerType }
}
function drawEraser() {
  if (building) updateAngleButton()
  writeSentence(
    message || waited() || (camera.span > NEAR ? '消したい所を' + say.press + 'すると近づきます' : 'おした物が消える・' + say.turn),
  ) // prettier-ignore
  const near = camera.span <= NEAR && hover !== null,
    top = near ? topOf(hover) : null
  // Where nothing is but the land, or where a press would come too soon, nothing is shown.
  const shows = top && !stroke && !justErased(hover) && (canTake(top) || top.word)
  const tag = $('altitude')
  tag.hidden = !shows
  tag.classList.toggle('steep', Boolean(shows) && !canTake(top))
  if (!shows) {
    $('brush').setAttribute('d', '')
    if (ROOM_MEASURES) roomClearShift()
    return
  }
  const [x, z] = pos(hover),
    square = [[x, z], [x + 1, z], [x + 1, z + 1], [x, z + 1]] // prettier-ignore
  const body = ['ground', 'height'].includes(top.layer) ? null : bodyOf(hover)
  const line = around([...(body ?? []).map(([u, w, y]) => project(u, w, y)), ...square.map(([u, w]) => project(u, w))])
  $('brush').setAttribute('d', 'M' + line.join('L') + 'Z')
  $('brush').style.stroke = canTake(top) ? '#ffea77' : '#ff734d'
  if (ROOM_MEASURES) roomDrawShiftPreview(hover, top)
  tag.textContent = canTake(top) ? top.word + 'を消す' : '消せません'
  const [us, vs] = [line.map(([u]) => u), line.map(([, v]) => v)],
    box = [min(...us), min(...vs), max(...us), max(...vs)]
  // Clear of the thing and of the finger, which hides what is below it. What fills the scene has no such
  // place: there the name lies over the thing.
  const [l, t, r, b] = freeScene(),
    { offsetX: u, offsetY: v } = aim?.event ?? {},
    finger = aim ? [[u - 30, v - 34, u + 30, v + 30]] : [],
    at = [min(max((box[0] + box[2]) / 2, l), r), min(max(min(box[1], ...finger.map(([, y]) => y)) - 8, t + 40), b)]
  if (!placeTag(tag, ...at, [box, ...finger])) placeTag(tag, ...at, finger)
}
