// Works: a building kept apart from the world it was built in, so it can be played, shared and
// built on. Whatever enters or leaves the page here (device storage, a file, the shelf, a link) is
// read with parseWork / parsePlay of shared/work.mjs. These files add no rule of their own about
// what a work or a play record is.
// studio.js: what is kept on the device, the mode switch, a building as rows, placing a work.

const partChar = Object.fromEntries(Object.entries(legend).map(([c, o]) => [o, c]))
const USE_WORDS = {
  inn: '宿屋',
  house: '家',
  shop: 'お店',
  tavern: '酒場',
  workshop: '工房',
  chapel: '礼拝堂',
  other: 'そのほか',
}
// The name a part has on its button in the building palette.
const partWord = (o) => $('parts').querySelector('[data-part="' + o + '"]').textContent
const goalWord = (g) => partWord(legend[g])
const goalWords = (goals) => goals.map(goalWord).join('と')

// Device storage can be missing or closed: a private window, or a browser that refuses it on file://.
const store = (() => {
  try {
    localStorage.getItem('goccha')
    return localStorage
  } catch {
    return null
  }
})()
const WORKS_KEY = 'goccha.works.1'
const WORLD_KEY = 'goccha.world.1.' + data.seed + '.' + data.revision
const KEPT_WORKS = 24 // works kept on one device
const KEPT_PLAYS = 8 // play records kept with each of them
const WORLD_CHARS = 1500000 // the world and its history together, well inside a browser's 5 MB

// ---- The visitor's works on this device, newest first.
// Each is { work, id, key, from, plays, asked, back }: the work, its id and author's key on the
// shelf once it is there, the title of the work it was built from, the plays recorded on this
// device, whether the shelf was asked to take it and has not been heard to say yes or no, and
// whether it was deleted here and came back with its key.
// Storage is what counts: another page of the studio on the same device writes there too. So a
// change is always made to what storage holds at that moment and written at once, never to the
// list this page read when it opened.
let kept = []
// Entries of the list that cannot be read here, each as it was found. They are written back with the rest.
let strange = []
// What storage holds: { works, strange }, or null when it is no list at all.
function storedWorks() {
  let list = []
  try {
    list = JSON.parse(store.getItem(WORKS_KEY) ?? '[]')
  } catch {
    return null
  }
  if (!Array.isArray(list)) return null
  const works = [],
    others = []
  // Nothing readable is left out for being one too many: it may hold the key of a work on the shelf.
  for (const item of list) {
    const { work } = parseWork(item?.work)
    if (!work) {
      if (item !== null && typeof item === 'object') others.push(item)
      continue
    }
    const text = (v) => (typeof v === 'string' ? v : null)
    const plays = [],
      odd = []
    for (const row of [item.plays, item.odd].flatMap((rows) => (Array.isArray(rows) ? rows : []))) {
      const { play } = parsePlay(row, work)
      if (play) plays.push(play)
      else odd.push(row)
    }
    works.push({
      work,
      id: text(item.id),
      key: text(item.key),
      from: cleanText(item.from, LIMITS.title, 1),
      plays: plays.slice(0, KEPT_PLAYS),
      asked: item.asked === true,
      back: item.back === true,
      odd: odd.length ? odd : undefined, // plays that cannot be read here
    })
  }
  return { works, strange: others }
}
// A shelf id and key that storage had no room for. They stay with the page until a write succeeds.
const unsaved = new Set()
// The ids and keys this page was given in the last moments: id → { item, key, since }. Two pages that
// write at the same moment do not see each other's words yet, and the later one writes over what the
// other had just been given. So each looks at what the other wrote, and puts back what is missing.
const given = new Map()
const MOMENT = 5000 // ms: far longer than it takes until every page sees what one of them wrote
function mendKeys(written) {
  for (const [id, { item, key, since }] of given) {
    if (performance.now() - since > MOMENT) given.delete(id)
    else if (!(written ?? '').includes(JSON.stringify(id))) {
      const at = item.id && item.id !== id ? { ...item } : item
      Object.assign(at, { id, key, asked: false })
      given.set(id, { item: at, key, since })
      unsaved.add(at)
      if (!kept.includes(at)) kept.unshift(at)
    }
  }
}
// A work that is let go of on purpose is not put back: every page is told of its id beforehand.
const LET_GO = WORKS_KEY + '.gone'
function letGo(id) {
  given.delete(id)
  if (!store || !id) return
  try {
    store.setItem(LET_GO, id)
    store.removeItem(LET_GO)
  } catch {
    // No room for a word of eight letters: the page that was given the key a moment ago puts it back.
  }
}
// Makes `kept` what storage holds. A work this page already had stays the same object, so a
// screen that shows it goes on showing that work.
function readKept() {
  if (!store) return
  const pool = [...kept]
  const face = (item) => JSON.stringify([item.work, item.from])
  const take = (same) => {
    const k = pool.findIndex(same)
    return k < 0 ? null : pool.splice(k, 1)[0]
  }
  const stored = storedWorks()
  // A damaged list says nothing about the works this page has.
  if (!stored) return
  const fresh = stored.works
  strange = stored.strange
  const exact = fresh.map((entry) => take((old) => old.id === entry.id && face(old) === face(entry)))
  kept = fresh.map((entry, k) => {
    const old = exact[k] ?? take((other) => face(other) === face(entry) && !(entry.id && unsaved.has(other)))
    if (!old) return entry
    const { id, key } = old
    Object.assign(old, entry, unsaved.has(old) && { id, key, asked: false })
    return old
  })
  // A work whose key is nowhere but here is not let go of, whatever another page wrote.
  kept.unshift(...pool.filter((old) => unsaved.has(old)))
}
function writeKept() {
  if (!store) return true // kept until the page is closed; the works list says so
  if (!storedWorks() && !setAside(WORKS_KEY)) return false
  try {
    store.setItem(WORKS_KEY, JSON.stringify([...kept, ...strange]))
    unsaved.clear()
    return true
  } catch {
    return false
  }
}
// Whether storage has room for the id and key the shelf gives a work.
function roomForKey() {
  if (!store) return true
  try {
    store.setItem(WORKS_KEY + '.room', '-'.repeat(160))
    store.removeItem(WORKS_KEY + '.room')
    return true
  } catch {
    return false
  }
}
// Adds a work to the device. Returns the kept item, or the reason it could not be kept.
function keepWork(work, from = null) {
  readKept()
  if (kept.length >= KEPT_WORKS) return { problem: 'many' }
  // That the shelf may have a work is known of every copy of it, whichever of them is deleted later.
  const asked = kept.some((k) => k.asked && sameWork(k.work, work))
  const item = { work, id: null, key: null, from, plays: [], asked, back: false }
  kept.unshift(item)
  if (writeKept()) return { item }
  kept.shift()
  return { problem: 'full' }
}
// How a work stands with the shelf, as far as this device knows: what a question about it rests on.
const standing = ({ id, asked }) => (id ? 'on ' + id : asked ? 'asked' : 'here')
// Deletes a work, unless it stands otherwise with the shelf than the visitor was told (`told`) when
// they were asked. Returns whether it is gone.
function dropWork(item, told) {
  readKept()
  if (kept.includes(item) && standing(item) !== told) return false
  unsaved.delete(item)
  letGo(item.id)
  kept = kept.filter((k) => k !== item)
  writeKept()
  return true
}
// Returns 'kept', or why the play is not with the work: 'full', or 'gone' when the work is no longer here.
function keepPlay(item, play) {
  readKept()
  if (!kept.includes(item)) return 'gone'
  const before = item.plays
  item.plays = [play, ...before].slice(0, KEPT_PLAYS)
  if (writeKept()) return 'kept'
  item.plays = before
  return 'full'
}
// The shelf took a work: its id and key are kept, and never at the cost of another id and key. A
// work deleted here while the answer was on its way comes back with them, because without the key
// nobody on this device could take it off the shelf again.
// Returns the kept work that has them now, and whether storage has them too.
function posted(item, id, key) {
  readKept()
  const here = kept.includes(item)
  let at = here && !item.id ? item : kept.find((k) => !k.id && sameWork(k.work, item.work))
  if (!at) {
    at = here ? { ...item } : Object.assign(item, { back: true })
    kept.unshift(at)
  }
  for (const k of kept) if (sameWork(k.work, item.work)) k.asked = false
  Object.assign(at, { id, key })
  const saved = writeKept()
  if (!saved) unsaved.add(at)
  given.set(id, { item: at, key, since: performance.now() })
  return { item: at, saved }
}
// The shelf let go of the work it had under `id`. A work that was put there anew since has another one.
function lowered(id) {
  readKept()
  letGo(id)
  for (const item of kept)
    if (item.id === id) {
      Object.assign(item, { id: null, key: null, back: false })
      unsaved.delete(item)
    }
  writeKept()
}
// Whether two works are the same one. The shelf's list leaves notes out: `noted` false compares without.
function sameWork(a, b, noted = true) {
  const face = ({ title, author, use, note, rows, goals }) =>
    JSON.stringify([title, author, use, noted && note, rows, goals])
  return face(a) === face(b)
}

// ---- What cannot be read here is not thrown away: it is damaged, or was made on another version of
// the map or by a newer page. A world of another map lies under a name of its own. Anything else is
// moved to one before this page writes in its place. It stays until the visitor lets go of it, in the
// dialog of the world's file.
const LEFT = '.left.'
const otherNames = () =>
  Object.keys(store ?? {}).filter(
    (name) =>
      /^goccha\.(world|works)\./.test(name) && ![WORLD_KEY, WORKS_KEY, LET_GO, WORKS_KEY + '.room'].includes(name),
  )
// Returns whether what is kept under `name` is safe under another one now.
function setAside(name) {
  const text = store.getItem(name)
  if (otherNames().some((other) => other.startsWith(name + LEFT) && store.getItem(other) === text)) return true
  let n = 1
  while (store.getItem(name + LEFT + n) !== null) n++
  try {
    store.setItem(name + LEFT + n, text)
    return true
  } catch {
    return false
  }
}
// The names under which something lies that cannot be read here.
function leftNames() {
  const names = otherNames(),
    world = store?.getItem(WORLD_KEY) ?? null
  if (world !== null && !worldIn(world)) names.push(WORLD_KEY)
  if (store && !storedWorks()) names.push(WORKS_KEY)
  return names
}
// What cannot be read inside the list of works: whole entries, and plays of works that can be.
const leftEntries = () => [...strange, ...kept.filter((item) => item.odd).map(({ work, odd }) => ({ work, odd }))]
const anyLeft = () => leftNames().length + leftEntries().length > 0
const leftText = () =>
  JSON.stringify({
    format: 'goccha.left',
    version: 1,
    names: leftNames().map((name) => [name, store.getItem(name)]),
    entries: leftEntries(),
  })
function dropLeft() {
  // Read before anything goes: beside a damaged list, the works this page has are the only ones.
  readKept()
  for (const name of leftNames()) store.removeItem(name)
  strange = []
  for (const item of kept) item.odd = undefined
  writeKept()
  followWorld()
}
// Said once on a page, when there is no world to go on with, or when this page writes over one.
let leftTold = false
function tellLeft() {
  if (leftTold || !anyLeft()) return
  leftTold = true
  notifyEdit('前につくったものを、いまは開けません。消えてはいません。「保存・読みこみ」を見てね')
}

// ---- The unfinished world: what `design()` writes, the undo history, and which cells came from
// whose work. It comes back after a reload through the same checks as a design file.
// One world is kept for the device, and several pages may have it open. A page that changed
// nothing since it last read or wrote storage follows what another page saved (followWorld) and
// never writes over it. A page that did change something writes: of two pages that both changed
// the world, the one changed last is kept, and the other one follows it and says so.
let stamps = [] // [left, top, columns, rows, shelf id or null, title, number] of each work put down here
const theirs = new Map() // cell → number of the stamp whose cell it still is, unchanged since
let worldTimer = 0,
  worldFull = false,
  worldSeen = null, // the text this page last read from or wrote to storage
  worldShut = null, // the last text there that could not be read here
  worldDirty = false // whether the world was changed here since
const modeNow = () => (!editing ? 'view' : building ? 'build' : sculpt ? 'height' : 'surface')
function worldChanged() {
  worldDirty = true
  clearTimeout(worldTimer)
  worldTimer = setTimeout(saveWorld, 400)
}
function worldText() {
  const world = { design: design(), stamps, theirs: [...theirs], past, future }
  let text = JSON.stringify(world),
    keep = past.length
  // History is the part that can grow large. The oldest steps go first, as they do in memory.
  while (text.length > WORLD_CHARS && (world.future.length || keep)) {
    world.future = []
    keep >>= 1
    world.past = past.slice(past.length - keep)
    text = JSON.stringify(world)
  }
  return text
}
function saveWorld() {
  clearTimeout(worldTimer)
  // During a play the scene holds the stage, and during a stroke a half-drawn line: neither is the world.
  if (!store || playing || stroke) return
  // Unchanged here: only an editor's view is worth writing, and only over what this page last saw.
  if (!worldDirty && (!editing || store.getItem(WORLD_KEY) !== worldSeen)) return
  const untouched = !totalChanges() && !past.length && !future.length
  const text = untouched ? null : worldText()
  const there = store.getItem(WORLD_KEY),
    strangers = there !== null && there !== worldSeen && !worldIn(there)
  try {
    if (strangers && !setAside(WORLD_KEY)) throw Error()
    if (untouched) store.removeItem(WORLD_KEY)
    else store.setItem(WORLD_KEY, text)
    worldSeen = text
    worldShut = null
    worldDirty = worldFull = false
    if (strangers) tellLeft()
  } catch {
    if (!worldFull)
      notifyEdit('この端末がいっぱいで、つづきを残せませんでした。「保存・読みこみ」でファイルに保存してね')
    worldFull = true
  }
}
// What a kept text says of the world, without the view it was left with.
function worldOf(text) {
  try {
    const saved = JSON.parse(text)
    return JSON.stringify({ ...saved, design: { ...JSON.parse(saved.design), camera: null } })
  } catch {
    return text
  }
}
// Takes over the world another page saved, when this page has nothing of its own to lose by it.
function followWorld() {
  if (!store || playing || stroke || worldDirty || document.hidden) return
  const text = store.getItem(WORLD_KEY)
  if (text === worldSeen || text === worldShut) return
  // Nothing to take over. It is set aside before this page writes (saveWorld).
  if (text !== null && !worldIn(text)) {
    worldShut = text
    return
  }
  const letGoOf = worldShut !== null && text === null
  worldShut = null
  // Only what could not be read was let go of. The world that is open here takes its place.
  if (letGoOf) {
    worldDirty = true
    saveWorld()
    return
  }
  // Another page only looked at the same world from elsewhere: there is nothing to take over.
  if (worldOf(text) === worldOf(worldSeen)) {
    worldSeen = text
    return
  }
  compare(false)
  hover = null
  for (const j of raised.keys()) writeHeight(j)
  for (const i of draft.keys()) setCell(i)
  past.length = future.length = 0
  readWorld(text)
  request()
  notifyEdit('ほかの画面で作ったつづきに合わせました')
}
// One undo step as it was saved, or an exception when it is not one.
function readStep(step) {
  const changes = (list, isPlace, isValue) => {
    if (!Array.isArray(list)) throw Error()
    return list.map((row) => {
      if (!Array.isArray(row) || row.length !== 3) throw Error()
      // JSON has no `undefined`; an absent value was written as null.
      const [at, old, now] = [row[0], row[1] ?? undefined, row[2] ?? undefined]
      if (!isPlace(at) || !isValue(old) || !isValue(now)) throw Error()
      return [at, old, now]
    })
  }
  const isCellValue = (v) =>
    v === undefined || (Number.isInteger(v) && v >= 0 && v < 8 * (RUG + 1) && [0, 1, 2, 3, 5].includes(v % 8))
  const isLevel = (v) => v === undefined || (Number.isInteger(v) && v >= 0 && v <= HEIGHT_LIMIT)
  const isCorner = (j) => Number.isInteger(j) && j >= 0 && j < STRIDE * (H + 1)
  const view = (v) => {
    const { x, z, span, a, p } = v
    if (![x, z, span, a, p].every(Number.isFinite)) throw Error()
    return { x, z, span, a, p }
  }
  const [stamp] = readStamps([step.stamp])
  const faded = readTheirs(step.faded)
  return {
    diff: changes(step.diff, valid, isCellValue),
    elevations: changes(step.elevations, isCorner, isLevel),
    views: step.views === null ? null : { before: view(step.views.before), after: view(step.views.after) },
    ...(stamp && { stamp }),
    ...(faded.length && { faded }),
  }
}
// The newest steps of a kept history, back to the first that cannot be read or does not lead from the
// world as it is now: going through it would build a world that never was. `was` and `next`: which
// value of a row the world has before the step is gone through, and which one after.
function readSteps(list, was, next) {
  const out = [],
    cells = new Map(),
    levels = new Map()
  for (const row of (Array.isArray(list) ? list : []).slice(-100).toReversed()) {
    let step = null
    try {
      step = readStep(row)
    } catch {
      break
    }
    const rows = [
      ...step.diff.map((change) => [change, cells, draft]),
      ...step.elevations.map((change) => [change, levels, raised]),
    ]
    if (rows.some(([change, seen, live]) => (seen.has(change[0]) ? seen : live).get(change[0]) !== change[was])) break
    for (const [change, seen] of rows) seen.set(change[0], change[next])
    out.unshift(step)
  }
  return out
}
function readStamps(list) {
  if (!Array.isArray(list)) return []
  const out = []
  for (const row of list.slice(-32)) {
    if (!Array.isArray(row) || row.length !== 7 || ![0, 1, 2, 3, 6].every((k) => Number.isInteger(row[k]))) continue
    const title = cleanText(row[5], LIMITS.title, 1)
    if (title !== null) out.push([...row.slice(0, 4), typeof row[4] === 'string' ? row[4] : null, title, row[6]])
  }
  return out
}
// Pairs of a cell and the number of a stamp, as `theirs` and a step's `faded` are saved.
function readTheirs(list) {
  if (!Array.isArray(list)) return []
  return list.filter((row) => Array.isArray(row) && row.length === 2 && valid(row[0]) && Number.isInteger(row[1]))
}
// The world saved as `text`: { saved, next, levels, view }, or null when it cannot be read here.
function worldIn(text) {
  try {
    const saved = JSON.parse(text),
      read = readDesign(saved.design)
    return read.error ? null : { saved, ...read }
  } catch {
    return null
  }
}
// Lays the world saved as `text` over the untouched one. Returns its view, or null when there is none.
function readWorld(text) {
  const found = text === null ? null : worldIn(text)
  worldSeen = found && text
  worldDirty = false
  stamps = []
  theirs.clear()
  if (!found) return null
  const { saved } = found
  for (const [j, v] of found.levels) writeHeight(j, v)
  for (const [i, v] of found.next) setCell(i, v)
  stamps = readStamps(saved.stamps)
  for (const [i, n] of readTheirs(saved.theirs)) if (partAt(i)) theirs.set(i, n)
  past.push(...readSteps(saved.past, 2, 1))
  future.push(...readSteps(saved.future, 1, 2))
  return found.view
}

// ---- The three modes of the editor, shown as where the visitor is.
function setMode(mode) {
  if (stroke || playing || mode === modeNow()) return
  const gaveUp = giveUpPlacing()
  if (mode === 'build') toggleBuilding(true)
  else {
    if (building) toggleBuilding(false)
    if (sculpt !== (mode === 'height')) setPalette(mode === 'height')
  }
  if (gaveUp) notifyEdit(GAVE_UP)
}
function syncModes() {
  for (const b of $('modes').children) b.setAttribute('aria-pressed', b.dataset.mode === modeNow())
}

// ---- A building as rows.
// The building nearest the middle of the view: { rows, left, top }, or the reason there is none.
function buildingRows() {
  const lot = nearbyFootprint()
  if (!lot.size) return { problem: 'none' }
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
  const w = right - left + 1,
    h = bottom - top + 1
  const far = max(camera.span * max(aspect, 1), 24)
  if (Math.hypot(left + w / 2 - camera.x, top + h / 2 - camera.z) > far) return { problem: 'far' }
  if (w > LIMITS.size || h > LIMITS.size) return { problem: 'large' }
  const rows = Array.from({ length: h }, (_, r) =>
    Array.from({ length: w }, (_c, c) =>
      lot.has(cell(left + c, top + r)) ? partChar[partAt(cell(left + c, top + r))] : '_',
    ).join(''),
  )
  return { rows, left, top }
}
// The work this building was made from: the one most of whose cells are still in it, as they were
// put down. A building none of those cells is left in is the visitor's own.
function originOf({ rows, left, top }) {
  const shared = new Map()
  rows.forEach((row, r) =>
    [...row].forEach((c, k) => {
      const n = c === '_' ? undefined : theirs.get(cell(left + k, top + r))
      if (n !== undefined) shared.set(n, (shared.get(n) ?? 0) + 1)
    }),
  )
  let best = null,
    most = 0
  for (const [, , , , id, title, n] of stamps)
    if ((shared.get(n) ?? 0) > most) {
      most = shared.get(n)
      best = { id, title }
    }
  return best
}
// commit calls this with the cells a step changed. A cell of a placed work whose part was changed
// or taken away is the visitor's own from then on. Returns what the step took, so undo gives it back.
function fade(diff) {
  const faded = []
  for (const [i, old, now] of diff) {
    if (!theirs.has(i) || floor((old ?? 0) / 8) === floor((now ?? 0) / 8)) continue
    faded.push([i, theirs.get(i)])
    theirs.delete(i)
  }
  return faded
}
function fadeStep(faded, undo) {
  for (const [i, n] of faded) {
    if (undo) theirs.set(i, n)
    else theirs.delete(i)
  }
}

// ---- Putting a work down in the world, with the stamp that also places the inn sample.
let placing = null // the work on the stamp: { id, title }
function startPlacing(source) {
  if (stroke || playing) return
  openSheet('')
  closeWorks()
  if (!editing) setEditing(true)
  if (!building) toggleBuilding(true)
  else buildingView('plan')
  placing = { id: source.id, title: source.work.title }
  stamp.rows = source.work.rows
  choosePart(STAMP)
  drawEditor()
  moveStamp(stampSpot())
}
function stopPlacing() {
  $('stampBar').hidden = true
  document.querySelector('main').classList.remove('placing')
  placing = null
  stamp.rows = footprint
  stamp.at = null
}
// Whether all of the ground the work would stand on is in the free part of the scene.
function stampSeen() {
  if (stamp.at === null || original) return false
  const [left, top, w, h] = stampFrame(stamp.at)
  return inView([left, top, left + w, top + h])
}
function putStamp() {
  if (placing && !stroke && stampSeen()) placeInn(stamp.at)
}
function seeStamp() {
  if (!placing || stroke) return
  compare(false)
  if (camera.span > NEAR) camera.span = WORKING
  moveStamp(stamp.at)
}
// Whoever goes on to something else is no longer placing the work, and is told so.
const GAVE_UP = '作品を置くのをやめました'
function giveUpPlacing() {
  if (!placing) return false
  stopPlacing()
  part = 0
  return true
}
// A step that put a work down is undone or done again. The cells it changed are the work's cells.
function stampStep(step, undo) {
  const row = step.stamp
  stamps = stamps.filter((s) => s[6] !== row[6])
  for (const [i] of step.diff) theirs.delete(i)
  if (undo) return
  stamps = [...stamps, row].slice(-32)
  for (const [i] of step.diff) theirs.set(i, row[6])
}
function turnStamp() {
  if (!placing || stroke) return
  stamp.rows = rotate(stamp.rows)
  hover = null
  if (stamp.at !== null) moveStamp(stamp.at)
  request()
}
// placeInn calls this once the stamp is down. The undo step that holds the cells holds the note of
// where the work stands too, so undoing the step takes both away.
function stamped(i) {
  if (!placing) return
  const [left, top, w, h] = stampFrame(i)
  // A number no stamp has that this world or its history still names.
  let number = Math.max(0, ...theirs.values())
  for (const step of [...past, ...future])
    for (const [, n] of [...(step.faded ?? []), [0, step.stamp?.[6] ?? 0]]) number = max(number, n)
  for (const row of stamps) number = max(number, row[6])
  number++
  past.at(-1).stamp = [left, top, w, h, placing.id, placing.title, number]
  stampStep(past.at(-1), false)
  stopPlacing()
  choosePart(part)
  worldChanged()
  notifyEdit('置きました。ちがったら「1つもどす」で取り消せるよ')
}
