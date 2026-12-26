// One eraser takes what the visitor sees, whatever it was made with and in whichever list the eraser was taken up.
// What is seen is asked of the picture itself: the pixels that change when the thing is not drawn. What is below is
// what was there before the tool that made the thing was used. Neither asks the page what the eraser would do.
const { test, expect } = require('@playwright/test')
const { seed, dice, visitor, reach, fileEntry, fingers } = require('./studio-kit.cjs')
test.use({ channel: 'chrome', actionTimeout: 20_000 })

const SCREENS = [[320, 568], [390, 664], [844, 390], [1280, 800]] // prettier-ignore
const onScreen = ([width, height]) => ({
  viewport: { width, height },
  hasTouch: width < 1000,
  isMobile: width < 1000,
})
// The list that is open, and the view of a building, when the eraser is taken up.
const HOLDS = [['地面'], ['高さ'], ['建物', 'plan'], ['建物', 'outside'], ['建物', 'walk']]
const says = (page) => page.locator('#instruction')
const NOTHING = /ありません|何もない/

// What the tests do on the page itself.
const inPage = () => {
  // Shadows are not things: a pixel only the shadow of a thing falls on does not show it.
  const { drawArraysInstanced, uniform1f } = gl,
    shades = model('shade')
  let shade = 0
  gl.uniform1f = (at, value) => {
    if (at === shades) shade = value
    uniform1f.call(gl, at, value)
  }
  gl.drawArraysInstanced = (...args) => shade || drawArraysInstanced.apply(gl, args)
  // Drawn without blending the edges of triangles into the pixels next to them, so each pixel answers for its own middle.
  const sheet = gl.createFramebuffer(),
    color = gl.createRenderbuffer(),
    depth = gl.createRenderbuffer()
  let sheetSize = ''
  const picture = () => {
    measure()
    const ratio = min(devicePixelRatio || 1, 2, 2100 / width),
      [w, h] = [round(width * ratio), round(height * ratio)],
      key = w + 'x' + h
    gl.bindFramebuffer(gl.FRAMEBUFFER, sheet)
    if (sheetSize !== key) {
      sheetSize = key
      gl.bindRenderbuffer(gl.RENDERBUFFER, color)
      gl.renderbufferStorage(gl.RENDERBUFFER, gl.RGBA8, w, h)
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, color)
      gl.bindRenderbuffer(gl.RENDERBUFFER, depth)
      gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH24_STENCIL8, w, h)
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_STENCIL_ATTACHMENT, gl.RENDERBUFFER, depth)
    }
    render()
    const pixels = new Uint8Array(canvas.width * canvas.height * 4)
    gl.readPixels(0, 0, canvas.width, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    return pixels
  }
  // The ground a finger's breadth from a thing takes a little of its colour: that does not show the thing.
  const other = (a, b, k) => abs(a[k] - b[k]) + abs(a[k + 1] - b[k + 1]) + abs(a[k + 2] - b[k + 2]) > 24
  const state = () => {
    if (!ROOM_MEASURES) return { cells: [...draft], heights: [...raised] }
    const merged = new Map(draft)
    for (const i of roomPlan().byCell.keys()) {
      const g = (draft.get(i) ?? baseCells[i]) % 8
      merged.set(i, addItem(g, partAt(i)))
    }
    return { cells: [...merged], heights: [...raised] }
  }
  // Lays a state over the page without a word or a step. Only for a picture, and to begin with.
  const show = ({ cells, heights: levels }) => {
    for (const j of raised.keys()) writeHeight(j)
    for (const i of draft.keys()) setCell(i)
    if (ROOM_MEASURES) savingReplaceBuildings([])
    for (const [j, h] of levels) writeHeight(j, h)
    for (const [i, v] of cells) {
      if (ROOM_MEASURES && floor(v / 8) >= FLOOR) {
        setCell(i, v)
      } else {
        draft.set(i, v)
        dirty.add(i)
      }
    }
    if (ROOM_MEASURES) savingSyncCommittedBuildings()
  }
  const free = (x, y) => document.elementFromPoint(x, y) === canvas
  const use = (i, to = i) => {
    beginStroke({ offsetX: 0, offsetY: 0, pointerId: 1, timeStamp: performance.now() }, i)
    if (to !== i) extendStroke(to)
    endStroke({ pointerId: 1, type: 'pointerup', timeStamp: performance.now() })
  }
  const holdTool = ([mode, id]) => {
    setMode(mode)
    if (mode === 'build') choosePart(Number(id))
    else selectTool(id)
  }
  window.lab = {
    state,
    show,
    free,
    // Everything a visitor can make, from the lists themselves.
    tools() {
      const all = (list, name) => [...$(list).querySelectorAll(`[data-${name}]`)].filter((node) => !/けしゴム|見まわす|宿屋/.test(node.textContent)).map((node) => [node.dataset[name], node.textContent.trim()]) // prettier-ignore
      return [
        ...all('palette', 'tool').map(([id, word]) => [
          sculptTools.has(id) ? 'height' : id in groundTools ? 'ground' : 'thing',
          id,
          word,
        ]),
        ...all('parts', 'part').map(([id, word]) => ['part', id, word]),
      ]
    },
    fresh() {
      show({ cells: [], heights: [] })
      past.length = future.length = 0
    },
    // Uses a tool on cell i as a press does. Returns what was there before, or null when the tool did nothing.
    make([kind, id], i) {
      const before = state()
      holdTool([kind === 'height' ? 'height' : kind === 'part' ? 'build' : 'surface', id])
      if (id === 'level' || id === 'ramp') {
        selectTool('raise')
        $('amount').value = '2'
        use(id === 'level' ? i + 3 : i)
        $('amount').value = '1'
        selectTool(id)
        if (id === 'level') use(i + 3, i)
        else use(i, i + 4)
      } else use(i)
      const after = state()
      return JSON.stringify(after) === JSON.stringify(before) ? null : before
    },
    look([a, p, span], i, [u, w]) {
      const [x, z] = pos(i)
      Object.assign(camera, { x: x + 0.5, z: z + 0.5, a, p, span })
      bounds()
      render()
      const [l, t, r, b] = freeScene()
      anchor(x + 0.5, z + 0.5, l + (r - l) * u, t + (b - t) * w)
      render()
    },
    // Where a finger can come down on what `without` lacks of the world as it is now. What a door beside a wall looks
    // like depends on the wall: a pixel shows a thing when it has the colour it has where the thing is all there is.
    seen(without, shares) {
      const now = state(),
        full = picture()
      show(without)
      const less = picture()
      const own = now.cells.filter(([k, value]) => !without.cells.some(([j, was]) => j === k && was === value))
      show({ cells: [], heights: now.heights })
      const none = picture()
      show({ cells: own, heights: now.heights })
      const alone = picture()
      show(now)
      render()
      const [wide, high] = [canvas.width, canvas.height],
        ratio = wide / canvas.clientWidth
      const differs = (x, y) => {
        const k = ((high - 1 - y) * wide + x) * 4
        return other(full, less, k) && other(alone, none, k) && !other(full, alone, k)
      }
      const found = []
      for (let y = 2; y < high - 2; y++)
        for (let x = 2; x < wide - 2; x++)
          if ([[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1], [2, 0], [-2, 0], [0, 2], [0, -2]].every(([u, v]) => differs(x + u, y + v)) && free(x / ratio, y / ratio)) found.push([(x + 0.5) / ratio, (y + 0.5) / ratio]) // prettier-ignore
      return found.length ? shares.map((share) => found[floor(share * found.length)]) : null
    },
    // Points between two parts of what stands on cell i, a few pixels from both, where it is not itself seen.
    gaps(i, without, shares) {
      const now = state(),
        full = picture()
      show(without)
      const less = picture()
      show(now)
      render()
      const [wide, high] = [canvas.width, canvas.height],
        ratio = wide / canvas.clientWidth,
        aside = round(3 * ratio)
      const on = (x, y) => other(full, less, ((high - 1 - y) * wide + x) * 4)
      const found = []
      for (let y = aside + 1; y < high - aside - 1; y++)
        for (let x = aside + 1; x < wide - aside - 1; x++)
          if (![[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]].some(([u, w]) => on(x + u, y + w)) && on(x - aside, y) && on(x + aside, y) && free(x / ratio, y / ratio)) found.push([(x + 0.5) / ratio, (y + 0.5) / ratio]) // prettier-ignore
      return found.length ? shares.map((share) => found[floor(share * found.length)]) : []
    },
    // Where a finger can come down on what the first map has on cell i: what changes when it is not drawn.
    first(i, share) {
      const now = state(),
        full = picture(),
        was = replaced,
        built = drawTownHouse,
        house = townByCell.get(i)
      replaced = (x, z) => cell(x, z) === i || was(x, z)
      if (house) drawTownHouse = (e, chunks, mask) => (e !== house || !mask) && built(e, chunks, mask)
      farBlocks.clear()
      const less = picture()
      replaced = was
      drawTownHouse = built
      farBlocks.clear()
      let alone = null
      if (now.cells.length) {
        show({ cells: [], heights: now.heights })
        alone = picture()
        show(now)
      }
      render()
      const [wide, high] = [canvas.width, canvas.height],
        ratio = wide / canvas.clientWidth,
        found = [],
        differs = (x, y) => {
          const k = ((high - 1 - y) * wide + x) * 4
          return other(full, less, k) && (!alone || !other(full, alone, k))
        }
      const ring =
        camera.span >= 42
          ? [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]
          : [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1], [2, 0], [-2, 0], [0, 2], [0, -2]] // prettier-ignore
      for (let y = 2; y < high - 2; y++)
        for (let x = 2; x < wide - 2; x++)
          if (ring.every(([u, v]) => differs(x + u, y + v)) && free(x / ratio, y / ratio)) found.push([(x + 0.5) / ratio, (y + 0.5) / ratio]) // prettier-ignore
      if (Array.isArray(share)) return found.length ? share.map((s) => found[floor(s * found.length)]) : []
      return found[floor(share * found.length)] ?? null
    },
    // A point of the ground of cell i of the first map, with no thing before it.
    wild(i, [u, w]) {
      const [x, z] = pos(i),
        at = project(x + 0.2 + 0.6 * u, z + 0.2 + 0.6 * w)
      const [gx, gz] = ground(...at)
      if (cell(floor(gx), floor(gz)) !== i || !free(...at)) return null
      // The sight line goes up from here: nothing stands in the cells below it.
      const { ox, oz, vx, vz } = sightLine(...at),
        low = elevation(gx, gz)
      for (let h = 0; h < 14; h += 0.2) {
        const [a, b] = [floor(ox + vx * (low + h)), floor(oz + vz * (low + h))]
        for (let p = -1; p <= 1; p++) for (let q = -1; q <= 1; q++) {
          const j = cell(a + p, b + q)
          if (a + p < 0 || b + q < 0 || a + p >= W || b + q >= H || fixed.has(j) || baseCells[j] === 4 || (draft.get(j) ?? baseAt(j)) >= 8 || (ROOM_MEASURES && partAt(j))) return null
        }
      }
      return at
    }, // prettier-ignore
    // A point of the ground of cell i with nothing before it: it looks the same without all that stands round it.
    // `alone`: nor is the ground a finger's breadth from it that of a cell something stands on.
    bare(i, [u, w], alone) {
      const [x, z] = pos(i),
        at = project(x + 0.2 + 0.6 * u, z + 0.2 + 0.6 * w)
      const [gx, gz] = ground(...at)
      if (cell(floor(gx), floor(gz)) !== i || !free(...at)) return null
      const now = state(),
        full = picture()
      show({ ...now, cells: now.cells.filter(([k]) => k === i) })
      const single = picture()
      show(now)
      render()
      const ratio = canvas.width / canvas.clientWidth
      for (let dx = -10; dx <= 10; dx++)
        for (let dy = -10; dy <= 10; dy++) {
          const k = ((canvas.height - 1 - floor((at[1] + dy) * ratio)) * canvas.width + floor((at[0] + dx) * ratio)) * 4
          if (other(full, single, k)) return null
        }
      for (const du of [-9, 0, 9])
        for (const dw of [-9, 0, 9])
          if (alone && valueNow(cell(...ground(at[0] + du, at[1] + dw).map(floor))) >= 8) return null
      return at
    },
    // The polygon drawn over the scene for what the next press takes, or null when none is shown.
    outline() {
      const d = $('brush').getAttribute('d') || ''
      const ring = d
        ? [...d.matchAll(/(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/g)].map(([, u, v]) => [Number(u), Number(v)])
        : null
      lab.lastRing = ring
      return ring
    },
    // Whether `ring` is drawn round cell i, or round the whole house of the town it belongs to, and not round more.
    encloses(ring, i) {
      if (!ring || ring.length < 3) return false
      const inside = ([px, py]) => {
        let plus = 0,
          minus = 0
        for (let k = 0; k < ring.length; k++) {
          const [x0, y0] = ring[k],
            [x1, y1] = ring[(k + 1) % ring.length],
            cross = (x1 - x0) * (py - y0) - (y1 - y0) * (px - x0)
          if (cross > 0.5) plus++
          if (cross < -0.5) minus++
        }
        return !plus || !minus
      }
      const house = townByCell.get(i),
        ground = (house?.cells ?? [i]).map(pos),
        [ax, az] = [0, 1].map((k) => min(...ground.map((at) => at[k]))),
        [bx, bz] = [0, 1].map((k) => max(...ground.map((at) => at[k])) + 1),
        eaves = house ? 1 : 0.35,
        corners = [[ax, az], [bx, az], [bx, bz], [ax, bz]].map(([u, w]) => project(u, w)), // prettier-ignore
        [xs, ys] = [corners.map(([u]) => u), corners.map(([, v]) => v)],
        [rxs, rys] = [ring.map(([u]) => u), ring.map(([, v]) => v)],
        unit = height / camera.span,
        foot = (flatness(i) * step + (fixed.get(i) === 'Entrance' ? 0.75 : 0.25)) * unit
      return (
        corners.every(inside) &&
        min(...rxs) >= min(...xs) - eaves * unit &&
        max(...rxs) <= max(...xs) + eaves * unit &&
        max(...rys) <= max(...ys) + foot + (house ? unit : 0)
      )
    },
    openCell(share, stone) {
      if (!lab.openPool) {
        const L = 545,
          S = 470,
          N = S + 1,
          far = new Int32Array(N * N),
          bare = new Int32Array(N * N),
          paved = new Int32Array(N * N)
        for (let z = 0; z < S; z++)
          for (let x = 0; x < S; x++) {
            const i = cell(L + x, L + z),
              b = baseAt(i),
              h = baseHeights[corner(L + x, L + z)],
              flat = flatness(i, baseHeights) === 0 && h >= 2 && h <= HEIGHT_LIMIT - 3,
              k = (z + 1) * N + x + 1
            // Beside a place the game keeps free a hill does not go cell by cell: land-tests.cjs looks at that.
            far[k] = (b >= 8 || fixed.has(i) || walkProtected.has(i) ? 1 : 0) + far[k - 1] + far[k - N] - far[k - N - 1]
            bare[k] = (b !== 0 || !flat ? 1 : 0) + bare[k - 1] + bare[k - N] - bare[k - N - 1]
            paved[k] = (![0, 1, 3, 5].includes(b) || !flat ? 1 : 0) + paved[k - 1] + paved[k - N] - paved[k - N - 1]
          }
        const box = (sum, x0, z0, x1, z1) =>
          sum[(z1 - L + 1) * N + x1 - L + 1] -
          sum[(z0 - L) * N + x1 - L + 1] -
          sum[(z1 - L + 1) * N + x0 - L] +
          sum[(z0 - L) * N + x0 - L]
        lab.openPool = [[], []]
        for (let z = 560; z < 1000; z++)
          for (let x = 560; x < 1000; x++) {
            if (box(far, x - 14, z - 14, x + 14, z + 14)) continue
            const i = cell(x, z),
              p = baseCells[i] !== 0
            if (!p && !box(bare, x - 6, z - 6, x + 6, z + 6)) lab.openPool[0].push(i)
            if (p && !box(paved, x - 6, z - 6, x + 6, z + 6)) lab.openPool[1].push(i)
          }
      }
      const list = lab.openPool[stone ? 1 : 0]
      return list[floor(share * list.length)]
    },
    firstCell(what, share) {
      lab.firstPools ??= new Map()
      if (!lab.firstPools.has(what)) {
        const inside = (j, edge = 150) => {
          const [x, z] = pos(j)
          return x > edge && x < W - edge && z > edge && z < H - edge
        }
        const clear = (j, r, rocks = true) => {
          const [x, z] = pos(j)
          for (let dz = -r; dz <= r; dz++)
            for (let dx = -r; dx <= r; dx++) {
              if (!dx && !dz) continue
              const m = cell(x + dx, z + dz)
              if (fixed.has(m) || (rocks && baseCells[m] === 4) || baseAt(m) >= 8) return false
            }
          return true
        }
        let all
        if (what === 'tree')
          all = [...trees.keys()].filter((j) => trees[j] && inside(j) && flatness(j, baseHeights) <= 1 && clear(j, 2))
        else if (what === 'rock')
          all = [...baseCells.keys()].filter(
            (j) =>
              baseCells[j] === 4 &&
              Boolean(wildAt(j)) &&
              inside(j) &&
              flatness(j, baseHeights) <= 1 &&
              clear(j, 2, false),
          )
        else if (typeof what === 'string')
          all = [...fixed].filter(([j, name]) => name === what && inside(j, 100)).map(([j]) => j)
        else {
          all = []
          const stepBy = what === 0 ? 4 : 1
          for (let z = 150; z < H - 150; z += stepBy)
            for (let x = 150; x < W - 150; x += stepBy) {
              const j = cell(x, z)
              if (baseCells[j] === what && baseAt(j) < 8 && !fixed.has(j) && clear(j, 3)) all.push(j)
            }
        }
        lab.firstPools.set(what, all)
      }
      const list = lab.firstPools.get(what)
      return list[floor(share * list.length)]
    },
  }
}

async function begin(page, hasTouch) {
  await page.clock.install()
  const v = visitor(page, hasTouch)
  await v.open(fileEntry('Sandbox'), true)
  await page.clock.pauseAt(Date.now() + 60_000)
  await page.clock.runFor(3000)
  await page.evaluate(inPage)
  const wait = (ms) => page.clock.runFor(ms)
  // The eraser is taken up by its name, from the list and the view the case names. A building stands a little way
  // off, for the views that need one.
  const slowly = async (name) => {
    await wait(2500)
    await reach(page, name, v.hit)
    await wait(2500)
    await v.hit(v.button(name))
    await wait(2500)
  }
  const takeUp = async ([mode, view]) => {
    await slowly(mode)
    if (view && view !== 'plan') await page.evaluate((name) => buildingView(name), view)
    await slowly('けしゴム')
  }
  const hand = hasTouch ? await fingers(page) : null
  // One press, and what is said beside the finger while it is down, just before it is lifted (or beside the mouse
  // before it is pressed). Without a point the mouse stays where it is.
  const pressing = async (point, held = 40, cellAt = null) => {
    if (hand) await hand.start([point])
    else if (point) await page.mouse.move(...point)
    await wait(held)
    const [tag, ring] = await page.evaluate(() => [
      isShown($('altitude')) ? $('altitude').textContent : '',
      lab.outline(),
    ])
    if (cellAt !== null)
      expect(
        tag ? await page.evaluate(([r, at]) => lab.encloses(r, at), [ring, cellAt]) : ring === null,
        `outline at ${cellAt} for “${tag}” (SEED=${seed})`,
      ).toBe(true)
    if (hand) await hand.end()
    else {
      await page.mouse.down()
      await page.mouse.up()
    }
    await wait(40)
    return tag
  }
  return { ...v, wait, slowly, takeUp, pressing, hand }
}
const state = (page) => page.evaluate(() => lab.state())
const sorted = ({ cells, heights }) => ({
  cells: cells.toSorted((a, b) => a[0] - b[0]),
  heights: heights.toSorted((a, b) => a[0] - b[0]),
})
// A cell of open land, flat and with nothing round it, chosen by `roll`. `paved`: one that is a road, paving or water.
const openCell = (page, roll, paved) => page.evaluate(([share, other]) => lab.openCell(share, other), [roll(), paved])

for (const screen of SCREENS)
  test.describe(`${screen[0]}x${screen[1]}`, () => {
    test.use(onScreen(screen))

    test('what is seen at a point is what the eraser points at there, on every slope and behind everything', async ({
      page,
      hasTouch,
    }) => {
      await begin(page, hasTouch)
      await page.evaluate(() => editing || $('studio').onclick())
      const roll = dice(7300 + screen[0]),
        tools = await page.evaluate(() => lab.tools()),
        of = (...kinds) => tools.filter(([k]) => kinds.includes(k)),
        pick = (list) => list[Math.floor(roll(0, list.length))]
      let asked = 0
      const bad = []
      for (let n = 0; n < 24; n++) {
        await page.evaluate(() => lab.fresh())
        const i = await openCell(page, roll, false),
          lead =
            n % 4 === 3 ? ['thing', 'tree', '松の木'] : pick(of('thing', 'part').filter(([, id]) => id !== 'stones'))
        await page.evaluate(([t, j]) => lab.make(t, j), [lead, i])
        for (let k = 0; k < 4; k++) {
          const at = i + Math.round(roll(-3, 3)) + 1536 * Math.round(roll(-3, 3))
          await page.evaluate(([t, j]) => lab.make(t, j), [pick(of('height')), at])
        }
        for (let k = 1; k < 14; k++) {
          const at = i + Math.round(roll(-3, 3)) + 1536 * Math.round(roll(-3, 3))
          await page.evaluate(([t, j]) => draft.has(j) || lab.make(t, j), [pick(of('thing', 'part')), at])
        }
        await page.evaluate(() => $('eraser').onclick())
        const view = [roll(-3, 3), roll(0.5, 1.45), roll(9, 40)]
        const { wrong, count } = await page.evaluate(
          ([look, at, shares]) => {
            lab.look(look, at, [0.5, 0.5])
            const now = lab.state()
            const out = [],
              things = now.cells.filter(([, v]) => v >= 8)
            let sum = 0
            for (const [j, v] of things) {
              const points = lab.seen({ ...now, cells: now.cells.filter(([k]) => k !== j) }, shares) ?? []
              for (const [x, y] of points) {
                sum++
                const picked = pickSeen({ offsetX: x, offsetY: y })
                // A floor seen through the frame of a window: there the window is meant.
                if (floor(v / 8) === FLOOR && picked !== j && foremost(x, y) === j) continue
                if (picked !== j) out.push([thingWord(v), ...pos(j), 'at', x, y, 'taken for', thingWord(valueNow(picked)) || 'ground', ...pos(picked)].join(' ')) // prettier-ignore
              }
            }
            return { wrong: out, count: sum }
          },
          [view, i, Array.from({ length: 12 }, () => roll())],
        )
        asked += count
        bad.push(...wrong)
      }
      // Turned shapes of the first map (rocks and pines) with floors round them, seen low from near and as silhouettes from afar.
      const turned = await page.evaluate(() => {
        const rocks = [],
          pines = []
        const alone = (j) => {
          for (let dz = -2; dz <= 2; dz++)
            for (let dx = -2; dx <= 2; dx++)
              if ((dx || dz) && (fixed.has(j + dx + dz * W) || baseCells[j + dx + dz * W] === 4)) return false
          return true
        }
        for (let j = 300 * W; j < 1200 * W && (rocks.length < 3 || pines.length < 3); j++) {
          if (pos(j)[0] < 300 || pos(j)[0] > 1200 || flatness(j, baseHeights) > 0 || baseHeights[corner(...pos(j))] < 2)
            continue
          const found = wildAt(j)
          if (!found || found[3] < 1.5 || !alone(j)) continue
          if (!found[4] && rocks.length < 3) rocks.push(j)
          if (found[4] && pines.length < 3) pines.push(j)
        }
        return [...rocks, ...pines]
      })
      expect(turned.length).toBe(6)
      for (const [k, j] of turned.entries())
        for (const far of k < 3 ? [false] : [false, true]) {
          const { wrong, count } = await page.evaluate(
            ([at, look, isFar, shares]) => {
              lab.fresh()
              for (let u = -4; u <= 4; u++)
                for (let w = -4; w <= 4; w++) {
                  const m = at + u + w * W
                  if (m !== at && !locked(m) && baseCells[m] !== 4 && baseAt(m) >= 8) setCell(m, baseCells[m])
                }
              const around = isFar
                ? []
                : [at - 1, at + 1, at - W, at + W].filter((m) => !locked(m) && baseCells[m] !== 4 && suitable(m))
              for (const m of around) setCell(m, addItem(baseCells[m], ROOM_MEASURES ? WALL : BED))
              takeEraser()
              lab.look(look, at, [0.5, 0.55])
              const now = lab.state(),
                out = []
              let sum = 0
              const pts = lab.first(at, shares)
              for (const [x, y] of pts) {
                sum++
                const picked = pickSeen({ offsetX: x, offsetY: y })
                if (picked !== at) out.push(['wild', ...pos(at), 'at', x, y, 'taken for', ...pos(picked)].join(' '))
              }
              for (const m of around)
                for (const [x, y] of lab.seen({ ...now, cells: now.cells.filter(([c]) => c !== m) }, shares) ?? []) {
                  sum++
                  const picked = pickSeen({ offsetX: x, offsetY: y })
                  if (picked !== m)
                    out.push(['bed beside wild', ...pos(m), 'at', x, y, 'taken for', ...pos(picked)].join(' '))
                }
              return { wrong: out, count: sum, seenWild: pts.length }
            },
            [
              j,
              [k * 1.1 - 1.5, far ? roll(0.6, 0.95) : roll(0.35, 0.52), far ? roll(43, 50) : roll(7, 11)],
              far,
              Array.from({ length: 16 }, () => roll()),
            ],
          )
          expect(count).toBeGreaterThan(0)
          asked += count
          bad.push(...wrong)
        }
      expect(bad, `of ${asked} points (SEED=${seed})`).toEqual([])
      expect(asked).toBeGreaterThan(1000)
    })

    test('a press between the parts of a thing is for the thing, and its name is there however near it is', async ({
      page,
      hasTouch,
    }) => {
      const v = await begin(page, hasTouch)
      await page.evaluate(() => editing || $('studio').onclick())
      const roll = dice(7200 + screen[0]),
        tools = await page.evaluate(() => lab.tools()),
        things = tools.filter(([kind]) => kind === 'thing' || kind === 'part')
      let between = 0
      for (const tool of things) {
        await page.evaluate(() => lab.fresh())
        const i = await openCell(page, roll, false),
          bare = await page.evaluate((at) => {
            // On a paving of one's own: what is seen through the gap could go as well.
            setCell(at, 5)
            return lab.state()
          }, i)
        if (!(await page.evaluate(([t, at]) => lab.make(t, at), [tool, i]))) continue
        await page.evaluate(() => takeEraser())
        for (let n = 0; n < 6; n++) {
          const view = [
            (n * Math.PI) / 6 + roll(-0.18, 0.18),
            n < 2 ? roll(0.55, 0.85) : roll(0.5, 1.4),
            n < 2 ? roll(12, 18) : roll(14, 34),
          ]
          await page.evaluate(([look, at]) => lab.look(look, at, [0.5, 0.6]), [view, i])
          const wrong = await page.evaluate(
            ([at, less, shares]) => {
              const points = lab.gaps(at, less, shares)
              return [points.length, points.filter(([x, y]) => pickSeen({ offsetX: x, offsetY: y }) !== at)]
            },
            [i, bare, [roll(), roll(), roll(), roll()]],
          )
          between += wrong[0]
          expect(wrong[1], `between the parts of ${tool[2]} at ${i} (SEED=${seed})`).toEqual([])
        }
        // As near as the view goes, a tower is higher than the screen.
        await page.evaluate(([view, at]) => lab.look(view, at, [0.5, 0.9]), [[roll(-3, 3), 0.5, 5], i])
        const [point] = (await page.evaluate(([less, shares]) => lab.seen(less, shares), [bare, [roll()]])) ?? []
        expect(point, tool[2]).toBeTruthy()
        await v.wait(2500)
        expect(await v.pressing(point, 40, i), `${tool[2]}, from near (SEED=${seed})`).toBe(tool[2] + 'を消す')
      }
      expect(between).toBeGreaterThan(8)
    })

    test('whatever was made goes when it is pressed where it is seen: one thing for one press, from the top down', async ({
      page,
      hasTouch,
    }) => {
      test.setTimeout(400_000)
      const v = await begin(page, hasTouch)
      await page.evaluate(() => editing || $('studio').onclick())
      const roll = dice(7100 + screen[0]),
        pick = (list) => list[Math.floor(roll(0, list.length))]
      const tools = await page.evaluate(() => lab.tools())
      const of = (kind) => tools.filter(([k]) => k === kind)
      const made = new Set()
      let presses = 0,
        promised = 0,
        multi = 0
      const dryGrounds = of('ground').filter(([, id]) => id !== 'water'),
        water = of('ground').find(([, id]) => id === 'water'),
        stonesTool = of('thing').find(([, id]) => id === 'stones'),
        dryTops = [...of('thing').filter(([, id]) => id !== 'stones'), ...of('part')]
      const cases = tools.flatMap((tool, n) => [
        [tool, HOLDS[n % HOLDS.length]],
        [tool, HOLDS[(n + 2) % HOLDS.length]],
      ])
      for (const [n, [first, held]] of cases.entries()) {
        // The one that is asked for, on or under others: height, ground, and something on it, compatible by construction.
        await page.evaluate(() => lab.fresh())
        const i = await openCell(page, roll, first[1] === 'grass'),
          base = await page.evaluate((at) => baseCells[at], i),
          otherDry = dryGrounds.filter(([, id]) => ({ grass: 0, road: 1, paving: 5 })[id] !== base),
          more = n % 2 === 0 || roll() < 0.6
        const stack = (
          first[0] === 'height'
            ? [first, more ? pick(otherDry) : null, roll() < 0.6 ? pick(dryTops) : null]
            : first[1] === 'water'
              ? [roll() < 0.4 ? pick(of('height')) : null, first, more ? stonesTool : null]
              : first[0] === 'ground'
                ? [roll() < 0.4 ? pick(of('height')) : null, first, more ? pick(dryTops) : null]
                : first[1] === 'stones'
                  ? [roll() < 0.4 ? pick(of('height')) : null, water, first]
                  : [roll() < 0.4 ? pick(of('height')) : null, more ? pick(otherDry) : null, first]
        ).filter(Boolean)
        const layers = []
        let there = false
        for (const tool of stack) {
          const below = await page.evaluate(([t, at]) => lab.make(t, at), [tool, i])
          if (!below) continue
          made.add(tool[2])
          there ||= tool === first
          // Every part has a floor of its own.
          if (tool[0] === 'part' && tool[2] !== 'ゆか') {
            layers.push({ word: 'ゆか', below })
            const value = (below.cells.find(([at]) => at === i)?.[1] ?? base) % 8
            const onFloor = { ...below, cells: [...below.cells.filter(([at]) => at !== i), [i, value + 48]] }
            layers.push({ word: tool[2], below: onFloor })
          } else if (tool[0] === 'height') {
            // One press is one cell: of a longer slope the rest stays.
            const mine = new Set([0, 1, 1537, 1538].map((k) => i + Math.floor(i / 1536) + k))
            const rest = (await state(page)).heights.filter(([j]) => !mine.has(j))
            layers.push({ word: null, below: { ...below, heights: rest } })
          } else layers.push({ word: tool[2], below })
        }
        expect(there, `${first[2]} was made (SEED=${seed})`).toBe(true)
        // Others stand round it, before and behind; what touches the hill or the wall would be a part of it.
        const near = stack[0][0] === 'height' || stack.at(-1)[0] === 'part' ? 2 : 1
        const others = []
        for (let k = 0; k < 5; k++) {
          const [u, w] = [Math.round(roll(-4, 4)), Math.round(roll(-4, 4))]
          if (Math.max(Math.abs(u), Math.abs(w)) < near || (u > 0 && w === 0)) continue
          others.push([pick([...of('thing'), ...of('part')]), i + u + 1536 * w])
        }
        others.push([of('part').find(([, , word]) => word === 'かべ'), i + 5 * 1536])
        const [bare, full] = await page.evaluate(
          ([all]) => {
            const before = lab.state()
            for (const [tool, at] of all) if (!draft.has(at) && (!ROOM_MEASURES || !partAt(at))) lab.make(tool, at)
            past.length = 0
            return [before, lab.state()]
          },
          [others],
        )
        const beside = full.cells.filter(([at]) => !bare.cells.some(([k]) => k === at))
        for (const layer of layers) layer.below = { ...layer.below, cells: [...layer.below.cells, ...beside] }
        await v.takeUp(held)
        const steps = []
        while (layers.length) {
          const { word, below } = layers.pop(),
            before = await state(page)
          let point = null
          for (let k = 0; !point && k < 40; k++) {
            await page.evaluate(
              ([view, at, share]) => lab.look(view, at, share),
              [
                k > 6 ? [roll(-3, 3), 1.5, 12] : [roll(-3, 3), k > 3 ? 1.4 : roll(0.5, 1.45), roll(9, 24)],
                i,
                k > 6 ? [0.5, 0.5] : [roll(0.3, 0.7), roll(0.4, 0.7)],
              ],
            )
            const solid = Boolean(word) && !of('ground').some(([, , name]) => name === word)
            point = solid
              ? ((await page.evaluate(([less, shares]) => lab.seen(less, shares), [below, [roll()]])) ?? [null])[0]
              : await page.evaluate(([at, share]) => lab.bare(at, share), [i, [roll(), roll()]])
          }
          const name = word ?? '高さ',
            said = `${name} of ${stack.map((t) => t[2])} at ${i}, eraser from ${held}, case ${n} (SEED=${seed})`
          expect(point, said + ': it can be seen').not.toBeNull()
          const tag = await v.pressing(point, 40, i)
          presses++
          const heard = `at ${point}, “${tag}”, “${await says(page).textContent()}”`
          expect(sorted(await state(page)), `${said}, ${heard}: it goes, and nothing else`).toEqual(sorted(below))
          steps.push(before)
          const sentence = await says(page).textContent()
          expect(sentence, said).not.toMatch(NOTHING)
          expect(sentence, said).toContain((word ?? '') + 'を消しました')
          if (word) expect(tag, said + ': named while it is pressed').toBe(word + 'を消す')
          else expect(tag, said + ': named while it is pressed').toMatch(/^(高|低)くした所を消す$/)
          // What stays is named, and nothing is said to stay that does not.
          const next = layers.at(-1)
          if (next) expect(sentence, said + ': what stays').toContain((next.word ?? 'くした所') + 'はのこっています')
          else expect(sentence, said + ': nothing stays').not.toContain('のこ')
          // The same finger comes down again, before or after anyone can have read that, and lies there for a while.
          // Whenever it is lifted, what is named beside it goes, and nothing goes that is not named.
          const late = layers.length > 0 && multi++ % 2 === 0,
            gap = Math.round(late ? roll(860, 1150) : roll(30, 560)),
            lies = Math.round(roll(40, late || v.hand ? 900 : Math.min(600, 650 - gap))),
            still = !v.hand && roll() < 0.6,
            slip = late ? 0.5 : 2,
            again = `${said}, again after ${gap} ms, held for ${lies} ms${still ? ', not moved' : ''}`
          await v.wait(gap)
          const second = await v.pressing(
            still ? null : [point[0] + roll(-slip, slip), point[1] + roll(-slip, slip)],
            lies,
          )
          const then = await state(page),
            heardThen = await says(page).textContent()
          if (second.endsWith('を消す')) {
            promised++
            expect(sorted(then), again + ': what is named goes').not.toEqual(sorted(below))
            const outlined = await page.evaluate(
              ([was, now]) => {
                const oldCells = new Map(was.cells),
                  nowCells = new Map(now.cells),
                  oldHeights = new Map(was.heights),
                  nowHeights = new Map(now.heights)
                const touched = [...new Set([...oldCells.keys(), ...nowCells.keys()])].filter(
                  (c) => oldCells.get(c) !== nowCells.get(c),
                )
                for (const c of new Set([...oldHeights.keys(), ...nowHeights.keys()]))
                  if (oldHeights.get(c) !== nowHeights.get(c)) {
                    const [cx, cz] = cornerPos(c)
                    for (const [dx, dz] of [
                      [0, 0],
                      [-1, 0],
                      [0, -1],
                      [-1, -1],
                    ])
                      if (cx + dx >= 0 && cz + dz >= 0 && cx + dx < W && cz + dz < H)
                        touched.push(cell(cx + dx, cz + dz))
                  }
                lab.show(was)
                render()
                const ok = touched.some((c) => lab.encloses(lab.lastRing, c))
                lab.show(now)
                render()
                return ok
              },
              [below, then],
            )
            expect(outlined, again + ': the outline was on what went').toBe(true)
            // Where a thing beside it holds a part of a height, only the rest goes.
            const went = second.replace(/を消す$/, '')
            expect([went + 'を消しました', went + 'を、すこしだけ消しました'].some((words) => heardThen.includes(words)), `${again}: ${heardThen}`).toBe(true) // prettier-ignore
            await page.evaluate(() => historyStep(true))
          } else {
            expect(Boolean(await page.evaluate(() => lab.lastRing)), again + ': outline matches tag').toBe(
              Boolean(second),
            )
            expect(sorted(then), `${again}, “${heardThen}”: nothing was named`).toEqual(sorted(below))
          }
          // A finger that comes down so soon takes nothing. A mouse is asked when it is pressed, at the end of the wait.
          if (gap + (v.hand ? 0 : lies) < 700) {
            expect(second, again + ': a quick second press is no promise').not.toMatch(/を消す$/)
            expect(heardThen, again + ': and says so').toMatch(/消しました|のこしました/)
          }
          expect(sorted(await state(page)), again).toEqual(sorted(below))
          await v.wait(1200)
          if (v.hand) await expect(page.locator('#altitude'), again + ': no finger, no name').toBeHidden()
        }
        // What is left is the map as it was, and that is what is said of it.
        const [last] = [await page.evaluate(([at, share]) => lab.bare(at, share, true), [i, [0.5, 0.5]])]
        if (last) {
          const before = await state(page)
          await v.pressing(last)
          expect(sorted(await state(page))).toEqual(sorted(before))
          await expect(says(page)).toHaveText(/^はじめからある.+は、消せません$/)
        }
        // Every press is one step back, also after the page was closed.
        if (n % 9 === 0) {
          await page.evaluate(() => saveWorld())
          await page.reload()
          await expect(page.locator('#load')).toBeHidden()
          await page.evaluate(inPage)
          await v.wait(3000)
        }
        for (const before of steps.toReversed()) {
          await v.slowly('1つもどす')
          expect(sorted(await state(page)), `one step back (SEED=${seed})`).toEqual(sorted(before))
        }
      }
      expect([...made].toSorted(), 'everything there is a button for was made').toEqual(tools.map(([, , word]) => word).toSorted()) // prettier-ignore
      expect(presses).toBeGreaterThan(60)
      expect(promised, 'second presses that were late enough').toBeGreaterThan(8)
    })

    test('what the first map has: trees and stepping stones go and stay away, all else says that it stays', async ({
      page,
      hasTouch,
    }) => {
      test.setTimeout(240_000)
      const v = await begin(page, hasTouch)
      await page.evaluate(() => editing || $('studio').onclick())
      const roll = dice(7500 + screen[0])
      const FIRST = [
        ['家', 'House'],
        ['とう', 'Landmark'],
        ['入口', 'Entrance'],
        ['さく', 'Fence'],
        ['とび石', 'Stones'],
        ['松の木', 'tree'],
        ['松の木', 'tree', true],
        ['岩', 'rock'],
        ['岩', 'rock', true],
        ['道', 1],
        ['水', 3],
        ['岩はだ', 5],
        ['車道', 6],
        ['歩道', 7],
        ['草地', 0],
      ]
      for (const [n, [word, kind, far]] of FIRST.entries()) {
        const held = HOLDS[(n + screen[0]) % HOLDS.length]
        await v.takeUp(held)
        const goes = ['とび石', '松の木'].includes(word)
        let point = null,
          i = null
        for (let k = 0; !point && k < 20; k++) {
          i = await page.evaluate(([what, share]) => lab.firstCell(what, share), [kind, roll()])
          const pitch =
              k > 8
                ? 1.54
                : typeof kind === 'number'
                  ? k > 2
                    ? 1.48
                    : roll(1.22, 1.5)
                  : kind === 'Stones'
                    ? k > 2
                      ? 1.42
                      : roll(0.95, 1.5)
                    : far
                      ? k > 2
                        ? 1.35
                        : roll(0.65, 1.4)
                      : k > 2
                        ? 1.35
                        : roll(0.6, 1.5),
            span = far
              ? roll(43, 52)
              : kind === 'Stones'
                ? roll(8, 14)
                : typeof kind === 'number'
                  ? roll(10, 16)
                  : roll(9, 20)
          await page.evaluate(
            ([view, at, share]) => lab.look(view, at, share),
            [[k > 2 ? -1.5 : roll(-3, 3), pitch, span], i, k > 2 ? [0.5, 0.55] : [roll(0.4, 0.6), roll(0.4, 0.7)]],
          )
          point =
            typeof kind === 'string'
              ? await page.evaluate(([at, share]) => lab.first(at, share), [i, roll()])
              : await page.evaluate(([at, share]) => lab.wild(at, share), [i, k > 2 ? [0.5, 0.5] : [roll(), roll()]]) // prettier-ignore
        }
        const said = `${word}${far ? ' from afar' : ''} at ${i}, eraser from ${held} (SEED=${seed})`
        expect(point, said + ': it can be seen').not.toBeNull()
        await v.wait(2500)
        const tag = await v.pressing(point, 40, i)
        const ground = await page.evaluate((at) => groundWord(baseCells[at]), i)
        if (goes) {
          expect(tag, said).toBe(word + 'を消す')
          await expect(says(page), said).toHaveText(word + 'を消しました')
          const gone = { cells: [[i, await page.evaluate((at) => baseCells[at], i)]], heights: [] }
          expect(await state(page), said).toEqual(gone)
          // Pressed again it does not come back, and what is there now stays.
          await v.wait(1500)
          const bare = await page.evaluate(([at, share]) => lab.wild(at, share), [i, [0.5, 0.5]])
          if (bare) {
            await v.pressing(bare)
            expect(await state(page), said).toEqual(gone)
            await expect(says(page), said).toHaveText(`はじめからある${ground}は、消せません`)
          }
          await v.slowly('1つもどす')
        } else {
          expect(tag, said).toBe(typeof kind === 'string' ? '消せません' : '')
          await expect(says(page), said).toHaveText(`はじめからある${word}は、消せません`)
        }
        expect(await state(page), said).toEqual({ cells: [], heights: [] })
      }
    })

    test('what is taken from where the first map had something leaves the ground: no tree, and a rock is one', async ({
      page,
      hasTouch,
    }) => {
      const v = await begin(page, hasTouch)
      await page.evaluate(() => editing || $('studio').onclick())
      const roll = dice(7600 + screen[0])
      for (const [n, tool] of ['road', 'paving', 'house', 'tree', 'road', 'paving'].entries()) {
        const onRock = n > 3,
          word = { road: '道', paving: '岩はだ', house: '家', tree: '松の木' }[tool]
        const i = await page.evaluate(
          ([share, rock]) => {
            const all = [...baseCells.keys()].filter((j) => {
              const [x, z] = pos(j)
              if (x < 150 || x > W - 150 || z < 150 || z > H - 150 || locked(j) || flatness(j) !== 0) return false
              if (!(rock ? baseCells[j] === 4 && Boolean(wildAt(j)) : trees[j])) return false
              return [-1, 1, -W, W].every((d) => !trees[j + d] && !fixed.has(j + d))
            })
            return all[floor(share * all.length)]
          },
          [roll(), onRock],
        )
        const start = await state(page)
        await page.evaluate(([t, at]) => lab.make(['thing', t], at), [tool, i])
        const made = await state(page)
        if (tool !== 'tree') expect(made).not.toEqual(start)
        await page.evaluate((at) => {
          takeEraser()
          lab.look([0.4, 1.5, 9], at, [0.5, 0.6])
        }, i)
        await v.wait(2500)
        const at = await page.evaluate((cellAt) => { const [x, z] = pos(cellAt); return project(x + 0.5, z + 0.5, elevation(x + 0.5, z + 0.5) + 0.1) }, i) // prettier-ignore
        expect(await v.pressing(at, 40, i), `${tool} at ${i} (SEED=${seed})`).toBe(word + 'を消す')
        // Nothing that cannot be erased is said to stay: a rock is the map itself, not one more layer to take.
        await expect(says(page), `${tool} at ${i} (SEED=${seed})`).toHaveText(word + 'を消しました')
        expect(await state(page), `${tool} at ${i} (SEED=${seed})`).toEqual({
          cells: onRock ? [] : [[i, 0]],
          heights: [],
        })
        await v.slowly('1つもどす')
        expect(await state(page)).toEqual(made)
        await page.evaluate(() => lab.fresh())
      }
    })

    test('a height that things beside it stand on says so, and goes when they are gone', async ({ page, hasTouch }) => {
      test.setTimeout(120_000)
      const v = await begin(page, hasTouch)
      await page.evaluate(() => editing || $('studio').onclick())
      const roll = dice(7700 + screen[0])
      let kept = 0
      const ALL_AROUND = [-1537, -1536, -1535, -1, 1, 1535, 1536, 1537],
        FULL_COVERS = [
          [-1, 1],
          [-1536, 1536],
          [-1537, -1535, 1535, 1537],
          [-1537, -1535, 1536],
          [1535, 1537, -1536],
          [-1537, 1535, 1],
          [-1535, 1537, -1],
        ]
      for (let n = 0; n < 8; n++) {
        await page.evaluate(() => lab.fresh())
        const i = await openCell(page, roll, false)
        const round =
          n === 0
            ? []
            : n === 1
              ? FULL_COVERS[Math.floor(roll(0, FULL_COVERS.length))]
              : n === 2
                ? [ALL_AROUND[Math.floor(roll(0, ALL_AROUND.length))]]
                : ALL_AROUND.filter(() => roll() < 0.4)
        await page.evaluate(
          ([at, beside]) => {
            for (let u = -2; u < 3; u++) for (let w = -2; w < 3; w++) for (const j of corners(at + u + w * W)) writeHeight(j, baseHeights[j] + 3)
            for (const d of beside) setCell(at + d, addItem(0, FLOOR))
          },
          [i, round],
        ) // prettier-ignore
        // The corners of the cell under something.
        const under = await page.evaluate(([at, beside]) => corners(at).filter((j) => beside.some((d) => corners(at + d).includes(j))), [i, round]) // prettier-ignore
        await v.takeUp(HOLDS[n % 3])
        const aimAt = async () => {
          for (let k = 0; k < 20; k++) {
            await page.evaluate(
              ([view, at]) => lab.look(view, at, [0.5, 0.5]),
              [k > 8 ? [0, 1.55, 8] : [roll(-3, 3), roll(1.2, 1.5), roll(9, 16)], i],
            )
            const at = await page.evaluate(([cellAt, share]) => lab.bare(cellAt, share), [i, [0.5, 0.5]])
            if (at) return at
          }
        }
        const before = await state(page),
          said = `things at ${round} (SEED=${seed})`
        if (under.length === 4) {
          // A height that cannot be taken yet is not said to stay when what lay on it goes.
          await page.evaluate((at) => setCell(at, 5), i)
          expect(await v.pressing(await aimAt(), 40, i), said).toBe('岩はだを消す')
          await expect(says(page), said).toHaveText('岩はだを消しました')
          await v.wait(1500)
        }
        const tag = await v.pressing(await aimAt(), 40, i)
        const all = await page.evaluate((at) => corners(at), i)
        const left = { ...before, heights: before.heights.filter(([j]) => !all.includes(j) || under.includes(j)) }
        expect(sorted(await state(page)), said).toEqual(sorted(left))
        if (under.length === 4) {
          kept++
          expect(tag, said).toBe('消せません')
          await expect(says(page), said).toHaveText('となりの物を先に消すと、ここも消せます')
          await page.evaluate((beside) => { for (const at of beside) setCell(at) }, round.map((d) => i + d)) // prettier-ignore
          await v.wait(1500)
          expect(await v.pressing(await aimAt(), 40, i), said).toBe('高くした所を消す')
          await expect(says(page), said).toHaveText('高くした所を消しました')
        } else {
          expect(tag, said).toBe('高くした所を消す')
          // Something of it is left, held by what is beside it: that is not hidden.
          await expect(says(page), said).toHaveText(
            under.length
              ? '高くした所を、すこしだけ消しました。となりの物を先に消すと、ここも消せます'
              : '高くした所を消しました',
          )
        }
      }
      expect(kept).toBeGreaterThan(0)
    })

    test('a line takes one kind of thing, one layer of each cell, and is one step back', async ({ page, hasTouch }) => {
      test.setTimeout(240_000)
      const v = await begin(page, hasTouch)
      await page.evaluate(() => editing || $('studio').onclick())
      const roll = dice(7900 + screen[0]),
        tools = await page.evaluate(() => lab.tools()),
        pick = (list) => list[Math.floor(roll(0, list.length))]
      // How often each kind is on a cell. The hill has nothing on it.
      const FIELDS = [
        { ground: 0.9, thing: 0.1 },
        { height: 0.15, ground: 0.35, floor: 0.9, part: 0.2 },
        { height: 0.15, ground: 0.35, thing: 0.4, floor: 0.35, part: 0.5 },
        {},
      ]
      const kinds = new Set()
      for (let n = 0; n < 16; n++) {
        const which = n % 4
        await page.evaluate(() => lab.fresh())
        const i = await openCell(page, roll, false)
        // A high hill, which falls away under the finger that goes over it.
        const hill = which === 3
        if (hill)
          await page.evaluate((at) => {
            for (let u = -4; u <= 4; u++) for (let w = -3; w <= 3; w++) for (const j of corners(at + u + w * W)) writeHeight(j, baseHeights[j] + 8)
          }, i) // prettier-ignore
        else
        // Or a field of what a visitor makes: often nothing, often more than one thing on a cell.
        {
          for (let u = -4; u <= 4; u++)
            for (let w = -1; w <= 1; w++)
              for (const kind of ['height', 'ground', 'thing', 'floor', 'part'])
                if (roll() < (FIELDS[which][kind] ?? 0))
                  await page.evaluate(([t, at]) => { if (t[0] !== 'part' || ((!ROOM_MEASURES || !partAt(at)) && (draft.get(at) === undefined || draft.get(at) < 8))) lab.make(t, at) }, [pick(tools.filter(([k, id, word]) => (kind === 'floor' ? word === 'ゆか' : k === kind && !['stones', 'level', 'ramp'].includes(id)))), i + u + w * 1536]) // prettier-ignore
          // Each of the other three kinds starts at least one line by construction, where the drag begins (i - 4).
          if (n < 3) {
            const lead =
              n === 0
                ? pick(tools.filter(([k, id]) => k === 'ground' && id !== 'grass'))
                : n === 1
                  ? tools.find(([, , word]) => word === 'ゆか')
                  : pick(
                      tools.filter(
                        ([k, id, word]) => (k === 'thing' || k === 'part') && word !== 'ゆか' && id !== 'stones',
                      ),
                    )
            await page.evaluate(
              ([t, at, kind]) => {
                for (const w of [-1, 0, 1])
                  for (const u of [-4, -3]) {
                    const c = at + u + w * W
                    if (w !== 0 || kind === 'ground') setCell(c)
                    else if (kind === 'floor') setCell(c, (draft.get(c) ?? baseCells[c]) % 8)
                  }
                for (const c of [at - 4, at - 3]) lab.make(t, c)
              },
              [lead, i, ['ground', 'floor', 'thing'][n]],
            )
          }
        }
        await v.takeUp(HOLDS[n % HOLDS.length])
        const [from, to] = await page.evaluate(
          ([at, view]) => {
            lab.look(view, at, [0.5, 0.5])
            const [x, z] = pos(at)
            return [-3.5, 4.5].map((u) => project(x + u, z + 0.5))
          },
          [i, [roll(-0.3, 0.3), roll(0.7, 1.5), 22]],
        )
        const before = await state(page)
        await page.evaluate(() => (past.length = 0))
        // What the line passes over, as it is before anything goes. The place of a finger is told to the pixel.
        const rows = await page.evaluate(
          ([[x0, y0], [x1, y1]]) =>
            [-1, -0.75, -0.5, -0.25, 0, 0.25, 0.5, 0.75, 1].map((off) => Array.from({ length: 1001 }, (_, k) => (k ? foremost(x0 + ((x1 - x0) * k) / 1000, y0 + off + ((y1 - y0) * k) / 1000) : pickSeen({ offsetX: x0, offsetY: y0 })))),
          [from, to],
        ) // prettier-ignore
        const under = rows.flat(),
          fivePixels = 5000 / Math.hypot(to[0] - from[0], to[1] - from[1])
        if (hasTouch) await v.hand.drag(from, to, 40)
        else {
          await page.mouse.move(...from)
          await page.mouse.down()
          await page.mouse.move(...to, { steps: 40 })
          await page.mouse.up()
        }
        await v.wait(100)
        const after = await state(page),
          said = `line ${n} at ${i} (SEED=${seed})`
        const was = new Map(before.cells),
          now = new Map(after.cells)
        const took = new Set(),
          passed = new Set(under)
        for (const [at, value] of was) {
          const left = now.get(at) ?? 0
          if (left === value) continue
          // Of a cell behind something a hair may be all that is seen: then it is looked for closely.
          if (!passed.has(at)) {
            const hair = await page.evaluate(
              ([[x0, y0], [x1, y1], j, start, end]) => {
                lab.show(start)
                let found = false
                for (let k = 0; !found && k <= 20_000; k++)
                  for (const off of [-0.1, -0.05, 0, 0.05, 0.1]) found ||= foremost(x0 + ((x1 - x0) * k) / 20_000, y0 + off + ((y1 - y0) * k) / 20_000) === j
                lab.show(end)
                render()
                return found
              },
              [from, to, at, before, after],
            ) // prettier-ignore
            expect(hair, said + ': the line passed over it').toBe(true)
          }
          const thing = Math.floor(value / 8)
          // One layer: a thing or a part leaves its ground or its floor, a floor its ground, and ground the first map.
          if (thing > 6) {
            if (process.env.TEST_ROOM_MEASURES === '1')
              expect([(value % 8) + 48, (value % 8) + 112], said).toContain(left)
            else expect(left, said).toBe((value % 8) + 48)
          } else if (thing) expect(left, said).toBe(value % 8)
          else expect(left, said).toBe(0)
          took.add(thing === 6 ? 'floor' : thing ? 'thing' : 'ground')
        }
        expect(
          [...now.keys()].filter((at) => !was.has(at)),
          said + ': nothing is put anywhere',
        ).toEqual([])
        // Of that kind all goes that the line went over for more than a moment.
        const [only] = took
        for (const [at, value] of was) {
          const thing = Math.floor(value / 8),
            kind = thing === 6 ? 'floor' : thing ? 'thing' : 'ground'
          const long = rows.every((row) => row.filter((other) => other === at).length > fivePixels)
          if (kind === only && long) expect(now.get(at), said + ': it goes with the line').not.toBe(value)
        }
        if (after.heights.length !== before.heights.length) {
          took.add('height')
          const kept = new Set(after.heights.map(([j]) => j)),
            over = new Set(under.flatMap((at) => [0, 1, 1537, 1538].map((k) => at + Math.floor(at / 1536) + k)))
          expect(before.heights.filter(([j]) => !kept.has(j) && !over.has(j)), said + ': the line passed over it').toEqual([]) // prettier-ignore
        }
        expect(after.heights.every((level) => before.heights.some((old) => String(old) === String(level))), said).toBe(true) // prettier-ignore
        expect(took.size, `${said}: ${[...took]}`).toBeLessThanOrEqual(1)
        for (const kind of took) kinds.add(kind)
        expect(await page.evaluate(() => past.length), said).toBe(took.size)
        if (!took.size) continue
        await v.slowly('1つもどす')
        expect(sorted(await state(page)), said + ': one step back').toEqual(sorted(before))
      }
      expect([...kinds].toSorted()).toEqual(['floor', 'ground', 'height', 'thing'])
    })

    test('what is outlined is what lifting the finger does; what the eraser cannot do it says', async ({
      page,
      hasTouch,
    }) => {
      const v = await begin(page, hasTouch)
      await page.evaluate(() => editing || $('studio').onclick())
      const roll = dice(8100 + screen[0]),
        i = await openCell(page, roll, false),
        shown = () => page.evaluate(() => [isShown($('altitude')), Boolean($('brush').getAttribute('d'))])
      await page.evaluate((at) => {
        setCell(at, addItem(0, TREE))
        lab.look([0.4, 1, 14], at, [0.5, 0.6])
      }, i)
      for (const [mode] of HOLDS) {
        await v.slowly(mode)
        await expect(page.locator('#eraser'), 'it is in view, whatever is open').toBeInViewport({ ratio: 1 })
      }
      if (v.hand) {
        // The arrows are for what a tool put down: with the eraser in the hand they are not there.
        await page.evaluate((k) => {
          openSheet('')
          choosePart(ROOM_MEASURES ? WALL : BED)
          lab.look([0.4, 1.4, 14], k, [0.5, 0.5])
        }, i + 4)
        await v.wait(2500)
        await v.pressCell(i + 4)
        await v.wait(100)
        await expect(page.locator('#nudgeLeft'), 'beside what was put down').toBeVisible()
        await v.slowly('けしゴム')
        await expect(page.locator('#nudgeLeft')).toBeHidden()
        await page.evaluate(
          ([own, k]) => {
            setCell(k)
            lab.look([0.4, 1, 14], own, [0.5, 0.6])
          },
          [i, i + 4],
        )
      }
      await v.takeUp(HOLDS[0])
      const at = (await page.evaluate((share) => lab.seen({ cells: [], heights: [] }, [share]), roll()))[0]
      if (v.hand) {
        // A finger that rests takes and puts nothing, and from then on nothing is outlined.
        for (const [label, arm, beforeRest] of [
          ['eraser', () => takeEraser(), [true, true]],
          ['wall', () => (setMode('build'), choosePart(WALL)), [false, true]],
          ['raise', () => (setMode('height'), selectTool('raise')), [true, true]],
        ]) {
          await page.evaluate(arm)
          await v.wait(2500)
          const before = await state(page)
          await v.hand.start([at], Date.now() / 1000)
          await v.wait(100)
          expect(await shown(), label + ': while pressing').toEqual(beforeRest)
          await v.wait(1300)
          expect(await shown(), label + ': once rested').toEqual([false, false])
          await v.hand.end()
          await v.wait(100)
          expect(sorted(await state(page)), label).toEqual(sorted(before))
          await expect(says(page), label).toContainText('長くおしていた')
        }
        // When the view moves while the finger is down (the screen is turned, a bar grows or shrinks, a key
        // moves or zooms the view), no outline and no promise stay, and lifting or sliding changes nothing:
        // neither the pine that was outlined nor a wall that came under that point, nor when building.
        const MOVES = [
          ['turned', () => page.setViewportSize({ width: screen[1], height: screen[0] })],
          ['bar', () => page.setViewportSize({ width: screen[0], height: screen[1] - 44 })],
          ['key pan', () => page.keyboard.press('ArrowDown')],
          ['key turn', () => page.keyboard.press('q')],
          ['zoomed out', () => page.evaluate(() => (Object.assign(camera, { span: 80 }), bounds(), request()))],
        ]
        const armScene = (kind) =>
          page.evaluate(
            ([own, what]) => {
              lab.fresh()
              const [cx, cz] = pos(own)
              Object.assign(camera, { x: cx - 0.8, z: cz + 1.5, a: 0, p: 1.56, span: 14 })
              bounds()
              render()
              setCell(own, addItem(0, TREE))
              // Put walls on the cells around, where the same screen coordinates land after a turn or a pan.
              for (const d of [-4 - 2 * W, -3 + 2 * W, 1 + 2 * W, 1 + 3 * W, -2 + 3 * W])
                setCell(own + d, addItem(0, WALL))
              if (what === 'eraser') takeEraser()
              else if (what === 'wall') {
                setMode('build')
                choosePart(WALL)
              } else {
                setMode('surface')
                selectTool('road')
              }
              openSheet('')
              render()
              return project(cx + 0.5, cz + 0.5, elevation(cx + 0.5, cz + 0.5) + 0.3)
            },
            [i, kind],
          )
        for (const label of ['eraser', 'wall', 'road'])
          for (const [how, changeView] of MOVES) {
            await page.setViewportSize({ width: screen[0], height: screen[1] })
            await expect.poll(() => page.evaluate(() => guard.size === sceneSize())).toBe(true)
            await v.wait(100)
            const spot = await armScene(label)
            await v.wait(2500)
            const before = await state(page),
              why = `${label}, ${how} (SEED=${seed})`
            await v.hand.start([spot])
            await v.wait(60)
            expect((await shown())[1], why + ': outlined at first').toBe(true)
            await changeView()
            await expect
              .poll(async () => (await v.wait(40), shown()), why + ': no outline and no promise once the view moved')
              .toEqual([false, false])
            if (how === 'key pan') await v.hand.move([[spot[0] + 32, spot[1] + 10]])
            await v.hand.end()
            await v.wait(60)
            expect(sorted(await state(page)), why + ': nothing changed').toEqual(sorted(before))
          }
        await page.setViewportSize({ width: screen[0], height: screen[1] })
        await expect.poll(() => page.evaluate(() => guard.size === sceneSize())).toBe(true)
        // Also when the finger is lifted or moved on in the very moment the view changes, before a frame is drawn.
        for (const label of ['eraser', 'wall', 'road'])
          for (const slide of [false, true]) {
            const spot = await armScene(label)
            await v.wait(2500)
            const before = await state(page),
              why = `${label}, ${slide ? 'drag' : 'lift'} before frame`
            await v.hand.start([spot])
            await v.wait(40)
            expect((await shown())[1], why).toBe(true)
            await page.keyboard.press('ArrowDown')
            if (slide) await v.hand.move([[spot[0] + 36, spot[1] + 12]])
            await v.hand.end()
            await v.wait(60)
            expect(await shown(), why + ': outline gone').toEqual([false, false])
            expect(sorted(await state(page)), why + ': nothing changed').toEqual(sorted(before))
          }
        await page.evaluate((own) => {
          lab.fresh()
          setCell(own, addItem(0, TREE))
          takeEraser()
          lab.look([0.4, 1, 14], own, [0.5, 0.6])
        }, i)
        await v.wait(2500)
      } else {
        // Under a mouse or a pen that lies still, the outline follows the view for every tool and matches the click.
        const cdp = await page.context().newCDPSession(page)
        for (const pointerType of ['mouse', 'pen'])
          for (const kind of ['eraser', 'wall', 'house', 'road', 'raise', 'stamp']) {
            const spot = await page.evaluate(
              ([own, what]) => {
                lab.fresh()
                const [cx, cz] = pos(own)
                Object.assign(camera, { x: cx + 0.5, z: cz + 0.5, a: 0, p: 1.1, span: 18 })
                bounds()
                if (what === 'eraser') {
                  for (let dz = -6; dz <= 6; dz++)
                    for (let dx = -6; dx <= 6; dx++) setCell(own + dx + dz * W, addItem(0, TREE))
                  takeEraser()
                  lastErased = { cells: new Set(), at: -Infinity, said: '' }
                } else if (what === 'wall') {
                  setMode('build')
                  choosePart(WALL)
                } else if (what === 'stamp') {
                  setMode('build')
                  choosePart(STAMP)
                } else if (what === 'house') {
                  setMode('surface')
                  selectTool('house')
                } else if (what === 'raise') {
                  setMode('height')
                  selectTool('raise')
                } else {
                  setMode('surface')
                  selectTool('road')
                }
                render()
                return project(cx + 0.5, cz + 0.5, elevation(cx + 0.5, cz + 0.5) + 0.1)
              },
              [i, kind],
            )
            await v.wait(2500)
            if (pointerType === 'mouse') await page.mouse.move(...spot)
            else
              await cdp.send('Input.dispatchMouseEvent', {
                type: 'mouseMoved',
                x: spot[0],
                y: spot[1],
                pointerType: 'pen',
                button: 'none',
                buttons: 0,
              })
            await v.wait(60)
            const firstHover = await page.evaluate(() => hover)
            await page.keyboard.press('ArrowDown')
            await v.wait(60)
            const check = await page.evaluate(
              ([px, py, old]) => {
                const under = hit({ offsetX: px, offsetY: py }),
                  ring = lab.outline(),
                  [ux, uz] = pos(under),
                  [ox, oz] = pos(old),
                  up = building ? 0.13 : 0,
                  [cx, cy] = project(ux + 0.5, uz + 0.5, elevation(ux + 0.5, uz + 0.5) + up),
                  [px0, py0] = project(ox + 0.5, oz + 0.5, elevation(ox + 0.5, oz + 0.5) + up),
                  xs = (ring ?? []).map(([u]) => u),
                  ys = (ring ?? []).map(([, w]) => w),
                  inRing = ([u, w]) =>
                    ring !== null && u >= min(...xs) && u <= max(...xs) && w >= min(...ys) && w <= max(...ys)
                return {
                  hover,
                  under,
                  moved: under !== old,
                  onNew: inRing([cx, cy]),
                  center: [cx, cy],
                  old: [px0, py0],
                }
              },
              [spot[0], spot[1], firstHover],
            )
            const why = `${pointerType}, ${kind}`
            expect(check.moved, why + ': view moved to another cell').toBe(true)
            expect(check.hover, why + ': outline followed the view').toBe(check.under)
            expect(check.onNew, why + ': polygon encloses new cell').toBe(true)
            const before = await state(page)
            if (pointerType === 'mouse') {
              await page.mouse.down()
              await page.mouse.up()
            } else {
              await cdp.send('Input.dispatchMouseEvent', {
                type: 'mousePressed',
                x: spot[0],
                y: spot[1],
                pointerType: 'pen',
                button: 'left',
                buttons: 1,
                clickCount: 1,
              })
              await cdp.send('Input.dispatchMouseEvent', {
                type: 'mouseReleased',
                x: spot[0],
                y: spot[1],
                pointerType: 'pen',
                button: 'left',
                buttons: 0,
                clickCount: 1,
              })
            }
            await v.wait(60)
            const after = await state(page),
              wasCells = new Map(before.cells),
              wasHeights = new Map(before.heights),
              changedCells = [...new Set([...wasCells.keys(), ...after.cells.map(([c]) => c)])].filter(
                (c) => wasCells.get(c) !== new Map(after.cells).get(c),
              ),
              changedHeights = after.heights.filter(([c, h]) => wasHeights.get(c) !== h).map(([c]) => c)
            if (kind === 'raise') {
              const expected = await page.evaluate((c) => corners(c), check.under)
              expect(
                changedHeights.toSorted((a, b) => a - b),
                why,
              ).toEqual(expected.toSorted((a, b) => a - b))
            } else if (kind === 'stamp') {
              expect(changedCells.includes(check.under), why).toBe(true)
            } else expect(changedCells, why).toEqual([check.under])
          }
        await page.evaluate((own) => {
          lab.fresh()
          setCell(own, addItem(0, TREE))
          takeEraser()
          lab.look([0.4, 1, 14], own, [0.5, 0.6])
        }, i)
        await v.wait(2500)
      }
      // The world is full: a tree of the first map that goes would be one more change. What was made still goes.
      const ownAt = (await page.evaluate((share) => lab.seen({ cells: [], heights: [] }, [share]), roll()))[0]
      await page.evaluate((own) => {
        const all = new Map([[own, addItem(0, TREE)]])
        for (let j = 0; all.size < MAX_CELLS; j++) if (!locked(j) && baseAt(j) === 0) all.set(j, 1)
        replaceDraft(all)
      }, i)
      await v.wait(2500)
      await v.pressing(ownAt, 40, i)
      expect(await page.evaluate((own) => [draft.has(own), draft.size], i)).toEqual([false, 4095])
      await page.evaluate(() =>
        setCell(
          [...baseCells.keys()].find((j) => baseAt(j) === 0 && !draft.has(j)),
          1,
        ),
      )
      const wild = await page.evaluate(() => lab.firstCell('tree', 0.5))
      let point = null
      for (let k = 0; !point && k < 20; k++) {
        await page.evaluate(([view, j]) => lab.look(view, j, [0.5, 0.6]), [[roll(-3, 3), 1.3, 12], wild])
        point = await page.evaluate((j) => {
          const [x, z] = pos(j),
            q = project(x + 0.5, z + 0.5, elevation(x + 0.5, z + 0.5) + 0.8)
          return lab.free(...q) && pickSeen({ offsetX: q[0], offsetY: q[1] }) === j ? q : null
        }, wild)
      }
      await v.wait(2500)
      await v.pressing(point)
      expect(await page.evaluate((j) => draft.has(j), wild)).toBe(false)
      await expect(says(page)).toContainText('4,096 マスまで')
    })

    test('during a walk with the view following, a tap elsewhere changes the way', async ({ page, hasTouch }) => {
      const v = await begin(page, hasTouch)
      await page.evaluate(() => editing || $('studio').onclick())
      const roll = dice(8300 + screen[0]),
        i = await openCell(page, roll, false)
      const dest2 = await page.evaluate((own) => {
        lab.fresh()
        const [x, z] = pos(own)
        for (let k = -2; k <= 14; k++) setCell(cell(x + k, z + 1), 1)
        for (let m = 0; m <= 5; m++) setCell(cell(x + 4, z - m), 1)
        setCell(own, addItem(0, DOOR))
        setMode('build')
        Object.assign(camera, { x: x + 0.5, z: z + 0.5, span: 16, a: 0, p: 0.89 })
        bounds()
        openSheet('')
        buildingView('walk')
        render()
        walkTo(cell(x + 14, z + 1))
        return cell(x + 4, z - 4)
      }, i)
      let following = false
      for (let s = 0; s < 30; s++) {
        const c0 = await page.evaluate(() => camera.x)
        await v.wait(80)
        const c1 = await page.evaluate(() => camera.x)
        if (c1 !== c0) {
          following = true
          break
        }
      }
      expect(following, 'the view is following the walker').toBe(true)
      const [tx, ty] = await page.evaluate((target) => {
        const [x, z] = pos(target)
        return project(x + 0.5, z + 0.5, elevation(x + 0.5, z + 0.5) + 0.1)
      }, dest2)
      const camBefore = await page.evaluate(() => camera.x)
      if (v.hand) await v.hand.start([[tx, ty]])
      else {
        await page.mouse.move(tx, ty)
        await page.mouse.down()
      }
      await v.wait(80)
      const camDuring = await page.evaluate(() => camera.x)
      if (v.hand) await v.hand.end()
      else await page.mouse.up()
      await v.wait(40)
      expect(camDuring, 'the view moved while the press was down').not.toBe(camBefore)
      expect(await page.evaluate(() => walker.path.at(-1))).toBe(dest2)
    })

    if (process.env.TEST_ROOM_MEASURES === '1' && (screen[0] === 390 || screen[0] === 1280)) {
      test('game furniture (floor, 2-cell, wall hanging, tabletop) is erased in one layer and restored by undo', async ({
        page,
        hasTouch,
      }) => {
        const v = await begin(page, hasTouch)
        await page.evaluate(() => editing || $('studio').onclick())
        await page.waitForFunction(() => furnKit.state === 'ready')
        await page.evaluate(() => {
          lab.fresh()
          const rx = 740
          const rz = 740
          const lvl = baseHeights[corner(rx, rz)]
          for (let z = rz - 1; z <= rz + 7; z++) {
            for (let x = rx - 1; x <= rx + 8; x++) {
              writeHeight(corner(x, z), lvl)
              setCell(cell(x, z), 0)
            }
          }
          savingReplaceBuildings([
            {
              at: [rx, rz],
              use: 'inn',
              storeys: [
                {
                  rows: ['########', '#......#', '#......#', '#......#', '#......#', '###d####'],
                  things: [
                    { piece: 'wood_chair', at: [1, 2], facing: 'south' },
                    { piece: 'double_bed', at: [4, 2], facing: 'south' },
                    { piece: 'wall_lantern', at: [3, 0], facing: 'south' },
                    {
                      piece: 'tavern_table',
                      at: [2, 4],
                      facing: 'south',
                      on: [{ piece: 'clutter_candle', top: 0, facing: 'south' }],
                    },
                  ],
                },
              ],
            },
          ])
          past.length = future.length = 0
          setMode('build')
          buildingView('plan')
          Object.assign(camera, { x: rx + 4, z: rz + 3, a: -0.785, p: 0.681, span: 12 })
          bounds()
          render()
        })
        await v.takeUp(['建物', 'plan'])
        for (const pieceId of ['clutter_candle', 'wood_chair', 'double_bed', 'wall_lantern']) {
          const pt = await page.evaluate((pid) => {
            const cl = roomPlan().clusters[0]
            for (const th of cl.building.storeys[0].things) {
              if (th.piece === pid) {
                const [cx, cy, cz] = furnBoxGeo(furnBox(th))
                return furnProject3(cl, [cx, cy, cz])
              }
              const sm = (th.on ?? []).find((x) => x.piece === pid)
              if (sm) {
                const [cx, cy, cz] = furnBoxGeo(furnBox(th, sm))
                return furnProject3(cl, [cx, cy, cz])
              }
            }
            return null
          }, pieceId)
          expect(pt, pieceId).toBeTruthy()
          const beforeJson = await page.evaluate(() => JSON.stringify(worldBuildings))
          if (v.hand) {
            await v.hand.start([pt])
            await v.wait(40)
            await v.hand.end()
          } else {
            await page.mouse.move(pt[0], pt[1])
            await page.mouse.down()
            await page.mouse.up()
          }
          const gone = await page.evaluate((pid) => {
            const list = worldBuildings[0].storeys[0].things
            return !list.some((t) => t.piece === pid || (t.on ?? []).some((s) => s.piece === pid))
          }, pieceId)
          expect(gone, `${pieceId} erased`).toBe(true)
          expect(await page.evaluate(() => roomPlan().clusters[0].cells.length)).toBeGreaterThan(20)
          await v.slowly('1つもどす')
          expect(await page.evaluate(() => JSON.stringify(worldBuildings)), `${pieceId} restored`).toBe(beforeJson)
        }
      })
    }
  })
