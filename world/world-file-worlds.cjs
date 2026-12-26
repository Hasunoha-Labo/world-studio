// Worlds drawn at random with the tools of the page itself, for the tests of the world's file and for whoever
// asks the game about many of them. Nothing here knows a rule of a file: a tool that may not act does nothing,
// what is shown is read from what the page draws, and the file is the one the save button hands over.

// `file` gives files written by hand instead, most of them with something wrong in them.

// Runs in the page. Gives window.worlds: { draw, line, file, missing, shown, save, open, read, clear, places }.
function worldTools() {
  const NAMES = ['none', 'tree', 'house', 'tower', 'fence', 'stones']
  const GROUND = ['grass', 'road', 'dirt', 'water', 'rock', 'stone', 'cartway', 'footway']
  const START = data.land.start
  let state = 1
  const next = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 2 ** 32
  }
  const roll = (low, high) => low + floor(next() * (high - low + 1))
  const pick = (list) => list[roll(0, list.length - 1)]
  const inside = (x, z) => [clamp(x, 0, W - 1), clamp(z, 0, H - 1)]
  const values = (id) => [...$(id).options].map((o) => o.value)

  // Every kind of place there is: where the land keeps something, where it has a ground no tool has, and the rest.
  const cellsOf = (test) => {
    const found = []
    for (let i = 0; i < W * H; i += 1) if (test(i)) found.push(pos(i))
    return found
  }
  const doors = (duty) => data.land.sites.filter((s) => s.duty === duty).map((s) => s.door)
  const PLACES = {
    start: [START],
    goods: data.land.goods,
    town: cellsOf((i) => baseCells[i] === 7).filter(([x, z]) => Math.hypot(x - START[0], z - START[1]) < 90),
    street: cellsOf((i) => baseCells[i] === 6),
    rock: cellsOf((i) => baseCells[i] === 4),
    water: cellsOf((i) => baseCells[i] === 3 || fixed.get(i) === 'Stones'),
    slope: cellsOf((i) => trees[i] && flatness(i, baseHeights) === 1),
    camp: doors('stand'),
    reach: doors('reach'),
    told: doors('tell'),
  }
  const place = (name) => {
    if (name === 'edge')
      return pick([
        [0, roll(0, H - 1)],
        [W - 1, roll(0, H - 1)],
        [roll(0, W - 1), 0],
        [roll(0, W - 1), H - 1],
      ])
    if (name === 'anywhere') return [roll(0, W - 1), roll(0, H - 1)]
    const [x, z] = pick(PLACES[name])
    return inside(x + roll(-6, 6), z + roll(-6, 6))
  }

  // One line with one tool, as a finger that comes down on `from` and goes over `steps` more cells.
  function line(id, from, steps, wide) {
    const high = sculptTools.has(id)
    if (id !== 'eraser') setPalette(high)
    selectTool(id === 'eraser' ? 'move' : id)
    erasing = id === 'eraser'
    $('size').value = wide ?? pick(values('size'))
    $('amount').value = pick(values('amount'))
    lastErased.at = -Infinity
    let [x, z] = from
    beginStroke({ pointerId: 1, offsetX: 0, offsetY: 0, timeStamp: performance.now() }, cell(x, z))
    const [dx, dz] = pick([
      [1, 0],
      [0, 1],
      [-1, 0],
      [0, -1],
      [1, 1],
      [-1, 1],
    ])
    for (let n = 0; n < steps; n++) {
      ;[x, z] = inside(x + dx + (next() < 0.2 ? roll(-1, 1) : 0), z + dz + (next() < 0.2 ? roll(-1, 1) : 0))
      extendStroke(cell(x, z))
    }
    endStroke({ pointerId: 1, type: 'pointerup', timeStamp: performance.now() })
    erasing = false
  }
  // An inn on level ground, which a file of the game leaves out.
  function inn([x, z]) {
    for (let n = 0; n < 40; n++) {
      const i = cell(...inside(x + roll(-n, n), z + roll(-n, n)))
      if (!innPlan(i)) continue
      placeInn(i)
      return
    }
  }
  const TOOLS = [...Object.keys(groundTools), ...Object.keys(objects), ...sculptTools, 'eraser']

  // What one world is made of: how much, and where. `cells` and `corners` go on until the page takes no more.
  function draw(seed) {
    clear()
    state = (seed * 7919 + 12345) >>> 0
    for (let n = 0; n < 4; n++) next()
    const much = ['none', 'some', 'some', 'some', 'some', 'some', 'some', 'many', 'many', 'many'][seed % 10]
    const kind = seed % 100 === 37 ? 'cells' : seed % 100 === 73 ? 'corners' : much
    const where = pick([...Object.keys(PLACES), 'edge', 'anywhere'])
    const used = []
    const go = (id, from, steps, wide) => {
      line(id, from, steps, wide)
      used.push(id)
    }
    if (kind === 'some') for (let n = roll(1, 6); n > 0; n--) go(pick(TOOLS), place(where), roll(0, 8))
    if (kind === 'many') {
      for (let n = roll(20, 60); n > 0; n--) go(pick(TOOLS), place(next() < 0.6 ? where : 'anywhere'), roll(0, 24))
    }
    if (kind === 'cells' || kind === 'corners') {
      const widest = values('size').at(-1)
      const full = () => (kind === 'cells' ? draft.size >= MAX_CELLS : raised.size >= MAX_CORNERS)
      for (let n = 0; n < 900 && !full(); n++) {
        go(kind === 'cells' ? pick(['road', 'paving', 'water']) : 'raise', place('anywhere'), 60, widest)
      }
    }
    if (seed % 6 === 5 && kind !== 'cells') {
      inn(place(where))
      used.push('inn')
    }
    render()
    return { much: kind, where, used: [...new Set(used)], cells: draft.size, corners: raised.size }
  }
  function clear() {
    replaceDraft(new Map(), new Map())
    past.length = future.length = 0
    render()
  }

  // Every cell and corner in which what the page draws now is not the land: its ground and heights as the pictures
  // are given them, and what stands there. Goes over the whole land, and asks neither the draft nor the file.
  // The parts of buildings are told apart from the rest: where one lies, nothing else stands.
  function shown() {
    const cells = [],
      corners = [],
      rooms = ROOM_MEASURES ? structuredClone(worldBuildings) : []
    for (let i = 0; i < W * H; i++) {
      const o = floor(valueNow(i) / 8),
        roofed = ROOM_MEASURES ? worldBuildings.length > 0 && hasBuildingCell(i) : o >= FLOOR
      if (roofed && !ROOM_MEASURES) rooms.push([...pos(i), o])
      const now = roofed ? 'none' : NAMES[o],
        was = NAMES[floor(baseAt(i) / 8)]
      if (soil[i] !== baseCells[i] || now !== was) cells.push([...pos(i), GROUND[soil[i]], now])
    }
    for (let j = 0; j < heights.length; j++) {
      if (heights[j] !== baseHeights[j]) corners.push([j % STRIDE, floor(j / STRIDE), heights[j]])
    }
    return { cells, corners, rooms }
  }
  // ---- Files nobody made with the tools: rows near everything the land keeps, and damage of every kind.
  const KEPT = { tree: [], house: [] }
  for (const [i, kind] of fixed) (KEPT[kind] ??= []).push(pos(i))
  for (let i = 0; i < W * H; i += 3) if (trees[i] && baseCells[i] !== 4) KEPT.tree.push(pos(i))
  // The town's houses as the land's data has them, whatever the page makes of them.
  for (const { at, storeys } of data.buildings)
    storeys[0].rows.forEach((row, z) => {
      for (let x = 0; x < row.length; x++) if (row[x] !== '_') KEPT.house.push([at[0] + x, at[1] + z])
    })
  const NOT_NAMES = ['constructor', '__proto__', 'toString', 'hasOwnProperty', 'valueOf', '', 'Grass', '0']
  const NOT_VALUES = [null, -1, 1.5, 2 ** 40, 'x', '1', [], {}, true]
  // One thing wrong in the file, written into it: what it is.
  const HURTS = {
    'a name of no ground': (d) => (pick(d.ground)[2] = pick([...NOT_NAMES, 'rock', 'cartway', 'lava'])),
    'a name of nothing that stands': (d) => (pick(d.standing)[2] = pick([...NOT_NAMES, 'entrance', 'dragon'])),
    'a value of another type in a row': (d) => {
      const row = pick(pick([d.heights, d.ground, d.standing]))
      row[roll(0, row.length - 1)] = pick(NOT_VALUES)
    },
    'a row that is none': (d) => {
      const rows = pick([d.heights, d.ground, d.standing])
      rows[roll(0, rows.length - 1)] = pick([...NOT_VALUES, [1, 2], [1, 2, 3, 4]])
    },
    'a list that is none': (d) =>
      (d[pick(['heights', 'ground', 'standing', 'buildings', 'land'])] = pick([null, 1.5, 'x', true, { length: 1 }])),
    'a place outside the land': (d) => (pick(pick([d.heights, d.ground, d.standing]))[roll(0, 1)] = pick([-1, 1537])),
    'a height there is not': (d) => (pick(d.heights)[2] = pick([-1, 21, 255])),
    'a row twice': (d) => {
      const rows = pick([d.heights, d.ground, d.standing])
      rows.push([...pick(rows)])
    },
    'a name the game cannot write': (d) =>
      (d[pick(['title', 'author'])] = pick(['a\u202eb', 'あ'.repeat(61), 7, null, {}])),
    'a field nobody knows': (d) => (d[pick(['extra', 'constructor', 'toString', 'cells'])] = 1),
    'another version': (d) => (d.version = pick([0, 2, '1', null, -1])),
    'another land': (d) => (d.land = pick([{ seed: 8 }, { ...d.land, seed: '7' }, { ...d.land, fingerprint: '0' }])),
  }
  // The same rows as the studio writes them.
  function asStudio(d) {
    const cells = new Map()
    for (const [x, z, name] of d.ground)
      cells.set(x + ',' + z, [x, z, GROUND.indexOf(name), floor(baseAt(cell(x, z)) / 8)])
    for (const [x, z, name] of d.standing) {
      const row = cells.get(x + ',' + z) ?? [x, z, baseCells[cell(x, z)]]
      cells.set(x + ',' + z, [...row.slice(0, 3), NAMES.indexOf(name)])
    }
    const { seed: land, revision } = data
    const out = {
      format: 'goccha.studio',
      version: 2,
      seed: land,
      revision,
      heights: d.heights,
      cells: [...cells.values()],
    }
    return Object.assign(out, { title: d.title, author: d.author }, ROOM_MEASURES && { version: 4, buildings: [] })
  }
  const HURTS_STUDIO = {
    'a value of another type in a row': (d) => (pick(d.cells)[roll(0, 3)] = pick([...NOT_VALUES, ...NOT_NAMES])),
    'a thing there is not': (d) => (pick(d.cells)[3] = pick([-1, 6, 99])),
    'a row twice': (d) => d.cells.push([...pick(d.cells)]),
    'a field nobody knows': (d) => (d[pick(['extra', 'constructor', 'route'])] = 1),
    'a list that is none': (d) => (d[pick(['heights', 'cells'])] = pick([null, 'x', { length: 1 }])),
    'a name nobody may have': (d) => (d.title = pick(['a\u202eb', 'あ'.repeat(201), 7])),
    'another version': (d) => (d.version = pick([0, 9, '2'])),
  }
  // File `n`: { text, kind, near, hurt }. As many as the land takes, and one more, where n % 50 is 11, 12, 13 or 14.
  function file(n) {
    state = (n * 7919 + 54321) >>> 0
    for (let k = 0; k < 4; k++) next()
    const rows = { heights: [], ground: [], standing: [] }
    const limit = { 11: 0, 12: 1, 13: 0, 14: 1 }[n % 50],
      damaged = limit === undefined && next() < 0.4,
      near =
        limit === undefined ? pick([...Object.keys(KEPT), 'edge', 'anywhere', ...Object.keys(PLACES)]) : 'the limit'
    if (limit !== undefined && n % 50 < 13) {
      const free = (i) => baseCells[i] === 0 && !trees[i] && !fixed.has(i)
      for (let i = roll(0, W * H - 1); rows.ground.length < MAX_CELLS + limit; i = (i + 1) % (W * H))
        if (free(i)) rows.ground.push([...pos(i), 'road'])
    } else if (limit !== undefined) {
      const free = (j) => {
        const [x, z] = [j % STRIDE, floor(j / STRIDE)]
        return x > 0 && z > 0 && x < W && z < H && !protectedCorner(j)
      }
      for (let j = roll(0, STRIDE * H); rows.heights.length < MAX_CORNERS + limit; j = (j + 1) % (STRIDE * H))
        if (free(j)) rows.heights.push([j % STRIDE, floor(j / STRIDE), baseHeights[j] + (baseHeights[j] < 20 ? 1 : -1)])
    } else {
      const [cx, cz] = KEPT[near] ? pick(KEPT[near]) : place(near),
        r = roll(0, 3)
      const some = (list, most, value) => {
        const seen = new Set()
        for (let k = damaged ? roll(1, 3) : roll(0, 2); k > 0; k--) {
          const [x, z] = [clamp(cx + roll(-r, r), 0, most), clamp(cz + roll(-r, r), 0, most)]
          if (!seen.has(x + ',' + z)) list.push([x, z, value(x, z)])
          seen.add(x + ',' + z)
        }
      }
      some(rows.heights, W, (x, z) => clamp(baseHeights[corner(x, z)] + roll(-1, 2), 0, 20))
      some(rows.ground, W - 1, () => pick(['grass', 'road', 'dirt', 'water', 'stone']))
      some(rows.standing, W - 1, () => pick(['none', 'none', 'tree', 'fence', 'stones', 'house', 'tower']))
    }
    const land = { seed: data.seed, fingerprint: data.land.fingerprint }
    const map = {
      format: 'goccha.map',
      version: 1,
      title: '友だちの' + n,
      author: 'けん',
      land,
      ...rows,
      buildings: [],
    }
    const studio = next() < 0.35,
      made = studio ? asStudio(map) : map
    const hurts = studio ? HURTS_STUDIO : HURTS
    const hurt = damaged ? pick(Object.keys(hurts)) : null
    if (hurt) hurts[hurt](made)
    let text = JSON.stringify(made)
    // JSON.stringify leaves out a field of this name, and a parser puts it in.
    if (!hurt && limit === undefined && next() < 0.05) text = text.replace('{', '{"__proto__":{"title":"x"},')
    const torn = !hurt && limit === undefined && next() < 0.05
    return { text: torn ? text.slice(0, -roll(1, 9)) : text, kind: studio ? 'studio' : 'game', near, limit, hurt, rows }
  }
  // The rows of a file that what the page draws does not show.
  function missing({ heights: up, ground, standing }) {
    // A file may say of a house of the land that a house stands there: that is no change, and the land's is shown.
    const LANDS = { House: 'house', Fence: 'fence', Landmark: 'tower', Entrance: 'entrance' }
    const stands = (i) => LANDS[fixed.get(i)] ?? NAMES[floor(valueNow(i) / 8)]
    return [
      ...up.filter(([x, z, h]) => heights[corner(x, z)] !== h),
      ...ground.filter(([x, z, g]) => soil[cell(x, z)] !== GROUND.indexOf(g)),
      ...standing.filter(([x, z, s]) => stands(cell(x, z)) !== s),
    ]
  }
  // Reads a text in the dialog, over the world there is: the sentence the dialog says, or ''.
  function read(text) {
    openWorldFileDialog()
    $('json').value = text
    loadDesign()
    const said = $('error').textContent
    $('project').close()
    render()
    return said
  }
  // Opens a file on the first map, as somebody does who was sent it: what the page says, and what it shows then.
  function open(text) {
    clear()
    return { said: read(text), shown: shown() }
  }

  // Presses save, and gives what was handed over: a file, or the sentence that says why there is none.
  let handed = null
  saveFile = (text, name) => {
    handed = { text, name }
  }
  async function save(title = '', author = '') {
    openWorldFileDialog()
    for (const [id, name] of Object.entries({ mapTitle: title, mapAuthor: author })) {
      $(id).value = name
      $(id).oninput({ target: $(id) })
    }
    handed = null
    const refusal = $('mapRefusal').hidden ? null : $('mapRefusalText').textContent
    const reasons = evaluateWorldForDialog(false).refusals.map((r) => r.reason)
    const pressable = !$('save').disabled
    await $('save').onclick()
    const game = handed
    handed = null
    await $('saveStudio').onclick()
    const studio = handed
    $('project').close()
    return { open: pressable, refusal, reasons, game, studio }
  }
  window.worlds = {
    draw,
    line,
    file,
    missing,
    shown,
    save,
    open,
    read,
    clear,
    places: Object.fromEntries(Object.entries(PLACES).map(([k, v]) => [k, v.length])),
  }
}

module.exports = { worldTools }
