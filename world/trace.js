// What the page says and shows after something changed: the sentence in the notice, and an outline
// of the cells an undo or a redo changed. Both stay until the person's next touch or key, however
// long that takes: nobody has to read against a clock.
// What came from elsewhere waits behind it (untold, in studio-ui.js).
let message = '',
  trace = null // { cells, came }: the cells on the outline, and whether what is there now came or went
function notifyEdit(text) {
  message = text
  trace = null
  request()
}
// The sentence in the notice. It is written in its parts, and a line breaks between two of them. A part that is longer
// than a line of a phone breaks anywhere, and the next one goes on behind it: there is room for three lines.
let written = ''
const LINE = 26 // letters
function writeSentence(text) {
  if (text === written) return
  written = text
  const parts = text.match(/[^・。：]+[・。：]*|[・。：]+[^・。：]*/g) ?? []
  $('instruction').replaceChildren(
    ...(parts.some((words) => words.length > LINE) ? [text] : parts).map((words) => {
      const span = document.createElement('span')
      span.textContent = words
      return span
    }),
  )
}
function wireTrace() {
  for (const kind of ['pointerdown', 'keydown'])
    addEventListener(
      kind,
      () => {
        heedTold()
        if (message || trace) notifyEdit('')
      },
      true,
    )
}

const GROUND_WORDS = { 0: '草地', 1: '道', 2: '土', 3: '水', 5: '岩はだ', 6: '車道', 7: '歩道' }
const groundWord = (g) => GROUND_WORDS[g] ?? '地面'
const toolWord = (o) => palette.find(([id]) => objects[id] === o)[1]
// What stands on a cell that holds value v, in the word on its button; '' for bare ground.
function thingWord(v) {
  const o = floor(v / 8)
  return o === 0 ? '' : o >= FLOOR ? partWord(o) : toolWord(o)
}
function formatChangeWords(came, went, ground, corners, undo) {
  // The floor something stood on is not news beside the thing itself: the shorter sentence is read.
  const floorOnly = [...came, ...went].every((word) => word === partWord(FLOOR))
  if (!floorOnly) for (const words of [came, went]) words.delete(partWord(FLOOR))
  const some = (words) => [...words].slice(0, 2).join('と') + (words.size > 2 ? 'など' : ''),
    parts = []
  if (went.size) parts.push(some(went) + (undo ? 'が消えました' : 'がまた消えました'))
  if (came.size) parts.push(some(came) + (undo ? 'がもどりました' : 'がまた出ました'))
  if (!parts.length && ground.size) parts.push('地面が' + some(ground) + (undo ? 'にもどりました' : 'になりました'))
  if (corners && parts.length < 2) parts.push('高さが' + (undo ? 'もどりました' : 'また変わりました'))
  return parts.join('・')
}
// The words of what an undo or a redo changed: `steps` are [cell, value before, value after].
function changeWords(steps, corners, undo) {
  const came = new Set(),
    went = new Set(),
    ground = new Set()
  for (const [i, before, after] of steps) {
    const [a, b] = [before ?? baseAt(i), after ?? baseAt(i)],
      [old, now] = [thingWord(a), thingWord(b)]
    if (old === now) ground.add(groundWord(b % 8))
    else {
      if (now) came.add(now)
      if (old) went.add(old)
      if (!now && a % 8 !== b % 8) ground.add(groundWord(b % 8))
    }
  }
  return formatChangeWords(came, went, ground, corners, undo)
}
// The cells beside the corners of the ground whose height changed.
function cellsAround(elevations) {
  const cells = new Set()
  for (const [j] of elevations) {
    const [x, z] = cornerPos(j)
    for (const [u, v] of [
      [x - 1, z - 1],
      [x, z - 1],
      [x - 1, z],
      [x, z],
    ])
      if (u >= 0 && v >= 0 && u < W && v < H) cells.add(cell(u, v))
  }
  return cells
}
// Every world cell a history step changed: ground/objects, height corners, and buildings.
function stepCells(step) {
  if (!step) return new Set()
  const cells = new Set([...step.diff.map(([i]) => i), ...cellsAround(step.elevations)])
  if (ROOM_MEASURES && step.buildings) {
    for (const [i] of savingBuildingCellsDiff(step.buildings.removed, step.buildings.added)) cells.add(i)
  }
  return cells
}
// After an undo or a redo: says what came or went, outlines where, and brings it into view when it
// is not. A step that was the reading of a file has its own view, which is there already.
function showStep(action, undo) {
  const steps = action.diff.map(([i, old, now]) => (undo ? [i, now, old] : [i, old, now]))
  const bTrace = ROOM_MEASURES && action.buildings ? savingStepTrace(action, undo) : null
  const cells = stepCells(action)
  const baseWords = changeWords(steps, action.elevations.length > 0, undo)
  const combinedWords =
    [bTrace?.words, baseWords].filter(Boolean).join('・') || '名前が' + (undo ? 'もどりました' : 'また変わりました')
  const words = action.views ? (undo ? '読みこむ前の世界にもどりました' : '読みこんだ世界になりました') : combinedWords
  // The bars are as they stay before it is measured what they leave free.
  drawEditor()
  const elsewhere = !action.views && cells.size > 0 && !bringIntoView(cells)
  notifyEdit((undo ? '1つもどす：' : '1つすすめる：') + words + (elsewhere ? '（ほかの所も）' : ''))
  if (cells.size) trace = { cells, came: Boolean(bTrace?.came) || steps.some(([, , now]) => (now ?? 0) >= 8) }
}
function boxOf(cells) {
  let [x0, z0, x1, z1] = [W, H, 0, 0]
  for (const i of cells) {
    const [x, z] = pos(i)
    x0 = min(x0, x)
    z0 = min(z0, z)
    x1 = max(x1, x + 1)
    z1 = max(z1, z + 1)
  }
  return [x0, z0, x1, z1]
}
// Whether the box is in the free part of the scene, near enough to be seen there.
function inView([x0, z0, x1, z1]) {
  measure()
  zoomY = verticalScale(camera.span)
  const [l, t, r, b] = freeScene()
  return (
    camera.span <= NEAR &&
    [
      [x0, z0],
      [x1, z0],
      [x0, z1],
      [x1, z1],
    ].every(([x, z]) => {
      const [u, v] = project(x, z)
      return u >= l && u <= r && v >= t && v <= b
    })
  )
}
// Brings the cells into view, near enough to be seen as cells. When they lie too far apart for one
// view, the ones around the nearest are shown. Returns whether all of them are in view then.
function bringIntoView(cells) {
  const all = boxOf(cells)
  if (inView(all)) return true
  const from = { ...camera },
    away = (i) => {
      const [x, z] = pos(i)
      return Math.hypot(x + 0.5 - camera.x, z + 0.5 - camera.z)
    }
  let whole = max(all[2] - all[0], all[3] - all[1]) < NEAR * 0.6 * min(aspect, 1),
    box = all
  if (!whole) {
    const nearest = [...cells].reduce((best, i) => (away(i) < away(best) ? i : best)),
      [x, z] = pos(nearest)
    box = boxOf([...cells].filter((i) => max(abs((i % W) - x), abs(floor(i / W) - z)) <= 4))
  }
  if (camera.span > NEAR) camera.span = WORKING
  showBox(...box, 2)
  whole = whole && inView(all)
  const to = { ...camera }
  Object.assign(camera, from)
  fly([to.x, to.z, to.span, to.a, to.p])
  return whole
}
// The outline of the traced cells as one path: every side of a cell that no traced cell shares.
function tracePath({ cells }) {
  // Of a great many cells only the box is drawn.
  const at = (x, z) => project(x, z, elevation(x, z) + 0.13).join(' ')
  if (cells.size > 1500) {
    const [x0, z0, x1, z1] = boxOf(cells)
    return 'M' + [at(x0, z0), at(x1, z0), at(x1, z1), at(x0, z1)].join('L') + 'Z'
  }
  let d = ''
  for (const i of cells) {
    const [x, z] = pos(i)
    if (!cells.has(i - W)) d += 'M' + at(x, z) + 'L' + at(x + 1, z)
    if (!cells.has(i + W)) d += 'M' + at(x, z + 1) + 'L' + at(x + 1, z + 1)
    if (x === 0 || !cells.has(i - 1)) d += 'M' + at(x, z) + 'L' + at(x, z + 1)
    if (x === W - 1 || !cells.has(i + 1)) d += 'M' + at(x + 1, z) + 'L' + at(x + 1, z + 1)
  }
  return d
}
function drawTrace() {
  $('trace').setAttribute('d', trace ? tracePath(trace) : '')
  $('trace').classList.toggle('went', Boolean(trace) && !trace.came)
}
