// What the tests of works, plays and the shelf share: the three screens they run on, one seed,
// and single steps of a visit. What is right about a work or a play record is asked of
// world/shared/work.mjs, and generated ones come from site/test/samples.mjs.
const { expect } = require('@playwright/test')
const { readFileSync } = require('node:fs')
const { pathToFileURL } = require('node:url')
const { gunzipSync } = require('node:zlib')

const SIZES = [
  ['phone upright', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }],
  ['phone sideways', { viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true }],
  ['desktop', { viewport: { width: 1280, height: 800 }, hasTouch: false, isMobile: false }],
]

// What a phone's own bars leave of those screens: upright with the address bar, and sideways with
// one tab and with several. Layout is measured on these too.
const LAYOUT_SIZES = [
  ...SIZES,
  ['phone upright, browser bars', { viewport: { width: 390, height: 664 }, hasTouch: true, isMobile: true }],
  ['phone sideways, one tab', { viewport: { width: 844, height: 326 }, hasTouch: true, isMobile: true }],
  ['phone sideways, several tabs', { viewport: { width: 844, height: 280 }, hasTouch: true, isMobile: true }],
  ['small phone sideways', { viewport: { width: 667, height: 331 }, hasTouch: true, isMobile: true }],
]

// Where things are on the land of world/data.json. The land is taken from the game again and again, so a
// test asks here for a place that serves it, and writes down only how its own things lie to each other.
const data = JSON.parse(readFileSync(__dirname + '/data.json', 'utf8'))
const [W, H] = data.size
const cellAt = (x, z) => z * W + x
const { level, taken } = (() => {
  const raw = gunzipSync(Buffer.from(data.raw, 'base64'))
  const corners = (W + 1) * (H + 1)
  const busy = new Uint8Array(raw.subarray(corners, corners + W * H))
  for (let k = corners + 2 * W * H; k < raw.length; k += 6)
    busy[cellAt(raw.readUInt16LE(k), raw.readUInt16LE(k + 2))] = 1
  for (const [x, z] of data.features) busy[cellAt(x, z)] = 1
  for (const { at, storeys } of data.buildings)
    storeys[0].rows.forEach((row, z) =>
      [...row].forEach((c, x) => c !== '_' && (busy[cellAt(at[0] + x, at[1] + z)] = 1)),
    )
  for (const [x, z] of [data.land.start, ...data.land.goods, ...data.land.sites.map((s) => s.door)])
    busy[cellAt(x, z)] = 1
  return { level: (x, z) => raw[z * (W + 1) + x], taken: (x, z) => busy[cellAt(x, z)] !== 0 }
})()
// The middle of the nearest w x h cells to the town where nothing stands or was laid and all is level.
function openField(w, h) {
  const [cx, cz] = data.lot
  for (let far = 0; far < 200; far++)
    for (let dz = -far; dz <= far; dz++)
      for (const dx of Math.abs(dz) === far ? Array.from({ length: 2 * far + 1 }, (_, k) => k - far) : [-far, far]) {
        const [left, top] = [cx + dx - (w >> 1), cz + dz - (h >> 1)]
        let open = true
        for (let z = top; open && z <= top + h; z++)
          for (let x = left; open && x <= left + w; x++)
            open = level(x, z) === level(left, top) && (z === top + h || x === left + w || !taken(x, z))
        if (open) return [cx + dx, cz + dz]
      }
  throw Error(`no open field of ${w} x ${h} near the town`)
}

// `just` gives the seed: always the same one, or a new one for `just explore`. SEED=… repeats a failing run.
// Every message of a generated case carries it.
const seed = Number(process.env.SEED) || Math.floor(Math.random() * 2 ** 31)
const isRoomTest = process.env.TEST_ROOM_MEASURES === '1'
const V1_PIECE = { b: 'bed', t: 'tavern_table', c: 'reception_desk', f: 'campfire', r: 'round_rug' }
const V1_GOAL = { b: 'bed', t: 'tavern_table', c: 'reception_desk', f: 'campfire' }
const V1_USE = { workshop: 'smithy', other: 'house' }
function v1WorkToV2(w) {
  const things = []
  const rows = (w.rows ?? []).map((row, z) =>
    [...row]
      .map((ch, x) => {
        const piece = V1_PIECE[ch]
        if (!piece) return ch
        things.push({ piece, at: [x, z], facing: 'south' })
        return '.'
      })
      .join(''),
  )
  const goals = (w.goals ?? []).map((g) => V1_GOAL[g] ?? g)
  const out = {
    format: 'goccha.building',
    version: 2,
    title: w.title,
    author: w.author,
    note: w.note ?? '',
    goals,
    building: { at: [0, 0], use: V1_USE[w.use] ?? w.use ?? 'inn', storeys: [{ rows, things }] },
  }
  if (w.parent !== undefined) out.parent = w.parent
  return out
}
let roomCatalog
const getRoomCatalog = () => {
  if (!roomCatalog) {
    const fs = require('node:fs')
    roomCatalog = {
      furniture: JSON.parse(fs.readFileSync(__dirname + '/kit/furniture.json', 'utf8')).catalog,
      exterior: JSON.parse(fs.readFileSync(__dirname + '/kit/exterior.json', 'utf8')).catalog,
    }
  }
  return roomCatalog
}
const rules = async () => {
  const mod = await import('./shared/work.mjs')
  if (!isRoomTest) return mod
  const b = await import('./shared/building.mjs')
  const cat = getRoomCatalog()
  const pieces = new Set(cat.furniture.pieces.map((p) => p.id))
  const parseWork = (input) => {
    if (!input || typeof input !== 'object' || Array.isArray(input)) return { error: 'shape' }
    if (input.format !== 'goccha.building' || input.version !== 2) return { error: 'format' }
    const title = mod.cleanText(input.title, mod.LIMITS.title, 1)
    const author = mod.cleanText(input.author, mod.LIMITS.author, 1)
    const note = mod.cleanText(input.note ?? '', mod.LIMITS.note)
    if (title === null || author === null || note === null) return { error: 'text' }
    if (!Array.isArray(input.goals) || input.goals.length < 1 || input.goals.length > mod.LIMITS.goals)
      return { error: 'goals' }
    if (!input.goals.every((g) => typeof g === 'string' && pieces.has(g))) return { error: 'goals' }
    if (!b.checkBuilding(input.building, cat).ok) return { error: 'rows' }
    return {
      work: {
        format: 'goccha.building',
        version: 2,
        title,
        author,
        note,
        goals: [...input.goals],
        parent: input.parent ?? null,
        building: input.building,
      },
    }
  }
  const unreachable = (w) => {
    const r = b.reachBuilding(w.building, cat)
    if (!r.ok) return [...w.goals]
    return w.goals.filter((g) => !r.goalReached(g))
  }
  return { ...mod, parseWork, unreachable }
}
const samples = async () => {
  const mod = await import('../site/test/samples.mjs')
  if (!isRoomTest) return mod
  return {
    ...mod,
    plain: (more = {}) => v1WorkToV2(mod.plain(more)),
    work: (r, more = {}) => v1WorkToV2(mod.work(r, more)),
  }
}
const roomPrefix = isRoomTest ? 'Room-' : ''
const filePath = (name) => __dirname + '/Goccha-' + roomPrefix + name + '.html'
const fileEntry = (name) => pathToFileURL(filePath(name)).href
// A stream of numbers for case n of a run: roll(low, high).
function dice(n) {
  let state = (seed + n * 7919) >>> 0
  return (low = 0, high = 1) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return low + (state / 2 ** 32) * (high - low)
  }
}

// Drawn on the scene and part of it: place names, and the brush of the editor.
const ON_SCENE = '#pins, #ink'

// A tab that goes to the background and comes back, as the page is told of it.
const lookedAt = (page, on) =>
  page.evaluate((visible) => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => !visible })
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => (visible ? 'visible' : 'hidden'),
    })
    document.dispatchEvent(new Event('visibilitychange'))
  }, on)
const leave = (page) => lookedAt(page, false)
const comeBack = (page) => lookedAt(page, true)

// Fills what the device can keep to the last character. Returns the way to make room again.
async function fillStorage(page) {
  await page.evaluate(() => {
    let chunk = 'x'.repeat(1 << 20)
    for (let n = 0; chunk;) {
      try {
        localStorage.setItem('full.' + n, chunk)
        n++
      } catch {
        chunk = chunk.slice(0, chunk.length >> 1)
      }
    }
  })
  return () =>
    page.evaluate(() => {
      for (const name of Object.keys(localStorage)) if (name.startsWith('full.')) localStorage.removeItem(name)
    })
}

// Fingers on a phone's screen, one or several at a time.
async function fingers(page) {
  const cdp = await page.context().newCDPSession(page)
  // `at`: when the finger did it, in s. A busy page hears of it later, and is told the same time.
  const send = (type, points, at) =>
    cdp.send('Input.dispatchTouchEvent', {
      type,
      timestamp: at,
      touchPoints: points.map(([x, y, id], k) => ({ x, y, id: id ?? k, radiusX: 4, radiusY: 4, force: 1 })),
    })
  // Two fingers given by their midpoint, distance and angle.
  const pair = ({ x, y, spread, angle }) => [
    [x + (Math.cos(angle) * spread) / 2, y + (Math.sin(angle) * spread) / 2],
    [x - (Math.cos(angle) * spread) / 2, y - (Math.sin(angle) * spread) / 2],
  ]
  const blend = (a, b, k) => Object.fromEntries(Object.keys(a).map((key) => [key, a[key] + (b[key] - a[key]) * k]))
  const between = ([x0, y0], [x1, y1], k) => [x0 + (x1 - x0) * k, y0 + (y1 - y0) * k]
  // Steps 1 to `count`, each told to the page before the next.
  const inTurn = (count, step) =>
    Array.from({ length: count }, (_v, i) => i + 1).reduce(
      (earlier, i) => earlier.then(() => step(i)),
      Promise.resolve(),
    )
  return {
    start: (points, at) => send('touchStart', points, at),
    move: (points, at) => send('touchMove', points, at),
    // Lifts these fingers, each [x, y, which], or all of them.
    end: (points = []) => send('touchEnd', points),
    async two(from, to, steps = 24) {
      await send('touchStart', pair(from))
      await inTurn(steps, (i) => send('touchMove', pair(blend(from, to, i / steps))))
      await send('touchEnd', [])
    },
    async drag(from, to, steps = 12) {
      const born = Date.now() / 1000
      await send('touchStart', [from], born)
      await inTurn(steps, (i) => send('touchMove', [between(from, to, i / steps)], born + i * 0.016))
      await send('touchEnd', [], born + (steps + 1) * 0.016)
    },
    // Two fingers that are put down one after the other, each moving its own way.
    async each([a0, a1], [b0, b1], steps = 12) {
      await send('touchStart', [a0])
      await send('touchStart', [a0, b0])
      await inTurn(steps, (i) => send('touchMove', [between(a0, a1, i / steps), between(b0, b1, i / steps)]))
      await send('touchEnd', [])
    },
  }
}

// The browser as an iPhone of 2022 has it, as far as Chrome can be made to: without what a newer one
// has of things the page's names could stand for. compat.spec.cjs sees the names, this what they are.
const { absent } = require('./compat.json')
const oldBrowser = (page) =>
  page.addInitScript((paths) => {
    for (const path of paths) {
      const [name, member] = path.replace(/^api\.|^javascript\.builtins\./, '').split('.')
      if (!member) delete globalThis[name]
      const own = member?.replace(/_static$/, '').replace(/^(.*)_event$/, 'on$1')
      for (const holder of [globalThis[name], globalThis[name]?.prototype])
        if (own && holder && name !== 'Window') delete holder[own]
    }
  }, absent)

// A test presses faster than anyone reads. For it, whatever is on the screen has been there long
// enough each time it presses; the tests of "one press, one meaning" do without this.
const patient = (page) =>
  page.addInitScript(() =>
    addEventListener(
      'pointerdown',
      () => {
        for (const control of guard.seen.values()) control.since = control.moved = -Infinity
        guard.last = null
        if (waited()) toldSince = -Infinity
        lastErased.at = -Infinity
      },
      true,
    ),
  )

// The button of that name, not counting the one that shows what is in the hand: it is called like the
// tool it stands for.
const named = (page, name) => page.getByRole('button', { name, exact: true }).and(page.locator('button:not(#held)'))
// On a phone most buttons are in a list that one other button opens. Opens the list the button of
// this name is in now, as someone would who looks for it; `hit` is how they press.
async function reach(page, name, hit) {
  const step = await page.evaluate((wanted) => {
    if (document.querySelector('dialog[open]')) return null
    // Its name as it is read out: without the picture beside the words.
    const nameOf = (node) => {
      const words = node.cloneNode(true)
      for (const picture of words.querySelectorAll('[aria-hidden]')) picture.remove()
      return (node.getAttribute('aria-label') ?? words.textContent).trim()
    }
    const all = [...document.querySelectorAll('#bars button:not(#held)')].filter((node) => nameOf(node) === wanted)
    if (all.some(isShown)) return null
    if (ROOM_MEASURES && building) {
      const structNames = [...document.querySelectorAll('#parts [data-part]')].map(nameOf)
      if (structNames.includes(wanted)) {
        return { furn: true, tab: FURN_BUILD_TAB, openId: phone.matches ? 'toolsOpen' : 'furnOpen' }
      }
      const piece = furnPickerPieces().find((r) => r.name_ja === wanted)
      if (piece) {
        return { furn: true, tab: piece.kind, openId: phone.matches ? 'toolsOpen' : 'furnOpen' }
      }
    }
    const LISTS = { toolsOpen: '#modes, #palette, #parts', viewOpen: 'aside, #buildingViews', menuOpen: '#history' }
    for (const node of all) {
      if (node.closest('[hidden]') || (node.closest('#palette') && building)) continue
      for (const [id, list] of Object.entries(LISTS)) if (node.closest(list)) return { opener: id }
    }
    // In no list: then an open one may lie over it, and the button that opened that one puts it away.
    return all.length && sheet ? { opener: SHEETS[sheet] } : null
  }, name)
  if (!step) return
  if (step.opener) {
    await hit(page.locator('#' + step.opener))
    return
  }
  if (step.furn) {
    const open = await page.evaluate(() => furnSheetOpen())
    if (!open) await hit(page.locator('#' + step.openId))
    const needTab = await page.evaluate((tab) => furn.tab !== tab, step.tab)
    if (needTab) {
      await page.evaluate((tab) => {
        const node = $('furnTabs')?.querySelector(`[data-kind="${tab}"]`)
        if (node) node.scrollIntoView({ block: 'nearest', inline: 'nearest' })
      }, step.tab)
      await hit(page.locator(`#furnTabs button[data-kind="${step.tab}"]`))
    }
  }
}

// The steps of one visitor on one page.
function visitor(page, touch) {
  const button = (name) => named(page, name)
  // A finger where there is one, a mouse where there is none: nothing here hovers or types a key.
  const hit = (target) => (touch ? target.tap() : target.click())
  const press = async (name) => {
    await reach(page, name, hit)
    await hit(button(name))
  }
  // The works dialog has buttons that are named like ones behind it (やめる, ベッド).
  const works = page.locator('#works')
  const choose = (name) => hit(works.getByRole('button', { name, exact: true }))
  const pressAt = (x, y) => (touch ? page.touchscreen.tap(x, y) : page.mouse.click(x, y))
  const frame = () =>
    page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))

  async function open(url, hurried = false) {
    await oldBrowser(page)
    if (!hurried) await patient(page)
    page.on('pageerror', (e) => {
      throw e
    })
    await page.goto(url)
    await expect(page.locator('#load')).toBeHidden()
  }
  // Everything condition F names: cells, heights and history, in their order.
  const world = () =>
    page.evaluate(() => ({
      cells: [...draft],
      heights: [...raised],
      past: JSON.stringify(past),
      future: JSON.stringify(future),
      stamps: JSON.stringify(stamps),
      theirs: JSON.stringify([...theirs].toSorted((a, b) => a[0] - b[0])),
      ...(ROOM_MEASURES && { buildings: JSON.stringify(worldBuildings) }),
    }))
  const view = () => page.evaluate(() => ({ ...camera }))
  // Waits until the world is on the device as it is on the page. Not the view: that may still be on its
  // way to where the mode looks from, and is written when the page is left.
  const saved = () =>
    expect.poll(() => page.evaluate(() => worldOf(localStorage.getItem(WORLD_KEY)) === worldOf(worldText()))).toBe(true)

  // Taps cell i of the world at height `up` above its ground. The point must be free scene.
  async function pressCell(i, up = 0.1) {
    const [x, y, under] = await page.evaluate(
      ([at, lift]) => {
        const [cx, cz] = pos(at)
        const [u, v] = project(cx + 0.5, cz + 0.5, elevation(cx + 0.5, cz + 0.5) + lift)
        return [u, v, document.elementFromPoint(u, v)?.id]
      },
      [i, up],
    )
    expect(under, `the cell to tap is not under a control (SEED=${seed})`).toBe('gl')
    await pressAt(x, y)
  }
  // Looks straight down on cell i, as the round control lets a visitor do.
  const lookDownOn = (i) =>
    page.evaluate((at) => {
      const [x, z] = pos(at)
      Object.assign(camera, { x: x + 0.5, z: z + 0.5, a: 0, p: 1.56 })
      bounds()
      render()
    }, i)

  // ---- A play.
  // The visitor walks in through the door they were put in front of.
  async function walkIn() {
    const door = await page.evaluate(() => (partAt(walker.beside) === DOOR ? walker.beside : null))
    expect(door, 'the play starts in front of a door').not.toBeNull()
    // A visitor who moved the view until the door went under a control would drag it back out.
    await page.evaluate((at) => {
      const [x, z] = pos(at)
      const [u, v] = project(x + 0.5, z + 0.5, elevation(x + 0.5, z + 0.5) + 0.6)
      if (document.elementFromPoint(u, v)?.id === 'gl') return
      anchor(x + 0.5, z + 0.5, width / 2, height / 2)
      render()
    }, door)
    await pressCell(door, 0.6)
    await page.waitForFunction(() => !playing.roof && !playing.plan.length)
  }
  // One tap towards the next goal: a free cell beside it. Returns true once the play is over.
  async function towardsGoal() {
    // A goal beside the door is found on the way in.
    if (await page.evaluate(() => Boolean(playing.result))) return true
    const target = await page.evaluate(() => {
      const routes = []
      if (ROOM_MEASURES) {
        const plan = roomPlan()
        for (const cl of plan.clusters) {
          for (const [i, list] of cl.thingsByCell) {
            if (!onStage(i) || !list.some((e) => goalMatchesPiece(playing.left[0], e.thing.piece))) continue
            const cands = walkable(i) ? [i] : []
            for (const n of [i + 1, i - 1, i + W, i - W]) {
              if (walkable(n) && roomCanCross(n, i)) cands.push(n)
            }
            for (const n of cands) {
              const steps = n === playing.at ? 1 : pathfind([playing.at, n]).length
              if (steps) routes.push([steps, n])
            }
          }
        }
      } else {
        for (const [i, v] of draft) {
          if (!onStage(i) || partChar[Math.floor(v / 8)] !== playing.left[0]) continue
          for (const n of [i + 1, i - 1, i + W, i - W]) {
            if (!walkable(n, true)) continue
            const steps = n === playing.at ? 1 : pathfind([playing.at, n]).length
            if (steps) routes.push([steps, n])
          }
        }
      }
      routes.sort((a, b) => a[0] - b[0] || a[1] - b[1])
      return routes.length ? routes[0][1] : null
    })
    expect(target, `a goal that can be reached has a free cell beside it (SEED=${seed})`).not.toBeNull()
    await lookDownOn(target)
    await pressCell(target)
    await page.waitForFunction((at) => playing.result || (playing.at === at && !playing.plan.length), target)
    return page.evaluate(() => Boolean(playing.result))
  }
  // Starts a play of a work that is not kept anywhere, as a work opened from a link is.
  const play = (work) =>
    page.evaluate(
      (w) =>
        startPlay({
          work: (ROOM_MEASURES ? savingReadWork(w) : parseWork(w)).work,
          id: null,
          kept: null,
          played: null,
          cleared: null,
        }),
      work,
    )

  // Gives the page a work file and waits for its answer: 'detail' when it was kept, 'list' when refused.
  async function readFile(work) {
    await page.evaluate(() => showWorks('wait', {}))
    await page
      .locator('#workFile')
      .setInputFiles({ name: 'work.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(work)) })
    await expect.poll(() => page.evaluate(() => shown.name)).not.toBe('wait')
    return page.evaluate(() => shown.name)
  }
  // A place near the town where the work on the stamp fits, `far` or more cells away.
  const roomForStamp = (far = 12) =>
    page.evaluate((from) => {
      const [x, z] = pos(sampleSite)
      const effectiveRows = () => {
        if (!ROOM_MEASURES) return stamp.rows
        return savingStampBuilding().storeys[0].rows
      }
      for (let ring = from; ring < from + 80; ring++)
        for (const i of [cell(x + ring, z), cell(x - ring, z), cell(x, z + ring), cell(x, z - ring)])
          if (innPlan(i)) return { site: i, rows: effectiveRows(), frame: stampFrame(i) }
      return null
    }, far)

  // Puts the work on the stamp down on cell `site`: a press shows it there, its bar puts it down.
  async function putDown(site) {
    await lookDownOn(site)
    await pressCell(site)
    expect(await page.evaluate(() => stamp.at), 'the work is shown where the visitor pressed').toBe(site)
    await press('ここに置く')
  }

  // ---- Layout: what can be measured of "a finger can use it" and "it can be read".
  // Every control a visitor can see, with its box and the size of its text.
  const controls = () =>
    page.evaluate(() => {
      const dialog = document.querySelector('dialog[open]')
      const out = []
      for (const node of (dialog ?? document.body).querySelectorAll('button, input, select, a, textarea')) {
        if (!node.checkVisibility({ visibilityProperty: true })) continue
        const { width, height } = node.getBoundingClientRect()
        out.push({
          name: (node.getAttribute('aria-label') ?? node.textContent.trim().slice(0, 14)) || node.id || node.tagName,
          width: Math.round(width * 10) / 10,
          height: Math.round(height * 10) / 10,
          typed: node.matches('textarea, input:not([type=range], [type=file], [type=checkbox], [type=radio])'),
          chosen: node.matches('select'),
          inDialog: Boolean(dialog),
          font: parseFloat(getComputedStyle(node).fontSize),
        })
      }
      return out
    })
  // Every control and every line of text on the screen that something else lies on, or that
  // leaves the screen. What can be scrolled to inside a list is not counted as gone.
  const covered = () =>
    page.evaluate((onScene) => {
      // Paint order is asked of the browser's own hit test, for everything it draws. The rule is
      // given as a sheet of its own: a site's policy refuses a style element written into the page.
      const everything = new CSSStyleSheet()
      everything.replaceSync('* { pointer-events: auto !important }')
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, everything]
      const root = document.querySelector('dialog[open]') ?? document.body
      const seen = (node) => node.checkVisibility({ visibilityProperty: true, opacityProperty: true })
      const nameOf = (node) =>
        (node.id ? '#' + node.id : node.tagName.toLowerCase()) + ' “' + node.textContent.trim().slice(0, 12) + '”'
      const linesOf = (node) => {
        const out = []
        for (const child of node.childNodes) {
          if (child.nodeType !== Node.TEXT_NODE || !child.data.trim()) continue
          const range = document.createRange()
          range.selectNodeContents(child)
          out.push(...range.getClientRects())
        }
        return out
      }
      // What a node can be seen through: the screen, cut by every box around it that scrolls or
      // clips. `scrolls`: the innermost of them scrolls, so what it cuts off can be scrolled to.
      const frameOf = (node, own) => {
        let [left, top, right, bottom] = [0, 0, innerWidth, innerHeight]
        let scrolls = null
        for (let up = own ? node : node.parentElement; up && up !== document.body; up = up.parentElement) {
          const { overflowX, overflowY } = getComputedStyle(up)
          if (overflowX === 'visible' && overflowY === 'visible') continue
          const box = up.getBoundingClientRect()
          if (overflowX !== 'visible') [left, right] = [Math.max(left, box.left), Math.min(right, box.right)]
          if (overflowY !== 'visible') [top, bottom] = [Math.max(top, box.top), Math.min(bottom, box.bottom)]
          // A line that is cut short by its own box (a long title) is cut on purpose.
          scrolls ??= up === node || /auto|scroll/.test(overflowX + overflowY)
        }
        return { left, top, right, bottom, scrolls }
      }
      // Nothing is drawn of it where there is no text of its own.
      const clear = (node) => {
        const look = getComputedStyle(node)
        return (
          !node.matches('canvas, img, input, select, textarea, button, svg *') &&
          look.backgroundImage === 'none' &&
          /, 0\)$|^transparent$/.test(look.backgroundColor)
        )
      }
      const problems = new Set()
      const check = (node, box, what, own = false) => {
        const seenIn = frameOf(node, own)
        const points = [
          [(box.left + box.right) / 2, (box.top + box.bottom) / 2],
          [box.left + 3, (box.top + box.bottom) / 2],
          [box.right - 3, (box.top + box.bottom) / 2],
          [(box.left + box.right) / 2, box.top + 3],
          [(box.left + box.right) / 2, box.bottom - 3],
        ]
        for (const [x, y] of points) {
          // Where a list ends between two pixels, the browser gives the last one to what comes after it.
          const edge = seenIn.scrolls ? 1 : 0
          const outside =
            x < seenIn.left + edge || y < seenIn.top + edge || x > seenIn.right - edge || y > seenIn.bottom - edge
          // Out of a list that scrolls: it can be scrolled to. Out of the screen, or of a box that
          // only cuts: it is gone.
          if (outside && seenIn.scrolls) continue
          if (outside) {
            problems.add(what + ' leaves the screen')
            continue
          }
          for (const over of document.elementsFromPoint(x, y)) {
            if (node.contains(over) || over.contains(node)) break
            if (over.closest(onScene)) continue
            const text = linesOf(over).some((r) => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom)
            if (clear(over) && !text) continue
            problems.add(what + ' is under ' + nameOf(over))
            break
          }
        }
      }
      for (const node of root.querySelectorAll('*')) {
        if (node.closest(onScene) || node.closest('select') || !seen(node)) continue
        const box = node.getBoundingClientRect()
        if (box.width < 1 || box.height < 1) continue
        if (node.matches('button, input, select, a, textarea')) check(node, box, nameOf(node))
        else if (!node.closest('button, a'))
          for (const lineBox of linesOf(node)) check(node, lineBox, nameOf(node), true)
        // A list that scrolls is all on the screen itself: its far end can be scrolled to.
        const { overflowX, overflowY } = getComputedStyle(node)
        if (
          /auto|scroll/.test(overflowX + overflowY) &&
          !frameOf(node, false).scrolls &&
          (box.left < -0.5 || box.top < -0.5 || box.right > innerWidth + 0.5 || box.bottom > innerHeight + 0.5)
        )
          problems.add(nameOf(node) + ' scrolls, and leaves the screen')
      }
      document.adoptedStyleSheets = document.adoptedStyleSheets.filter((sheet) => sheet !== everything)
      return [...problems]
    }, ON_SCENE)
  // What the page says in answer to the visitor: sentences of refusal and questions before
  // something is lost. Each is inside what can be seen of the dialog, without scrolling.
  const answers = () =>
    page.evaluate(() => {
      const out = []
      for (const node of document.querySelectorAll('dialog[open] :is(output:not(:empty), .sure)')) {
        const box = node.getBoundingClientRect()
        const within = node.parentElement.getBoundingClientRect()
        const top = Math.max(within.top, 0),
          bottom = Math.min(within.bottom, innerHeight)
        if (box.top < top - 0.5 || box.bottom > bottom + 0.5)
          out.push(node.textContent.slice(0, 20) + ' is at ' + [box.top, box.bottom] + ', seen ' + [top, bottom])
      }
      return out
    })
  // The screen as it is now: a finger can use every control, text fields do not make a phone zoom
  // in, nothing lies on anything else, and what the page answered can be read without scrolling.
  async function fits(state) {
    const found = await controls()
    expect(found.length, state + ': there are controls to measure').toBeGreaterThan(0)
    expect(
      touch ? found.filter((c) => c.width < 43.95 || c.height < 43.95) : [],
      state + ': every control is at least 44 × 44',
    ).toEqual([])
    expect(
      found.filter((c) => (c.typed || (c.inDialog && c.chosen)) && c.font < 16),
      state + ': text fields do not make a phone zoom in',
    ).toEqual([])
    expect(await covered(), state + ': nothing lies on a control or on a sentence, and none leaves the screen').toEqual(
      [],
    )
    expect(await answers(), state + ': what the page answered is seen without scrolling').toEqual([])
  }

  // The corners and the middle of a box of world cells [x0, z0, x1, z1] that are not on the free
  // scene: off the screen, or under a control.
  const hiddenOf = (box) =>
    page.evaluate(([x0, z0, x1, z1]) => {
      const out = []
      for (const [x, z] of [
        [x0, z0],
        [x1, z0],
        [x0, z1],
        [x1, z1],
        [(x0 + x1) / 2, (z0 + z1) / 2],
      ]) {
        const [u, v] = project(x, z, elevation(x, z))
        const under = document.elementFromPoint(u, v)
        if (under?.id !== 'gl')
          out.push([x, z, Math.round(u), Math.round(v), under?.id || under?.tagName || 'off screen'])
      }
      return out
    }, box)

  // A free point of the scene, chosen by `roll`: no control lies on it.
  const freePoint = (roll) => freeOf(roll, 40, false)
  // One whose ground can be drawn on, raised and lowered: not the feet of something that stands
  // there, which the page keeps as they are.
  const freeLand = (roll) => freeOf(roll, 200, true)
  async function freeOf(roll, count, land) {
    const { width, height } = page.viewportSize()
    const tries = Array.from({ length: count }, () => [roll(8, width - 8), roll(8, height - 8)])
    const free = await page.evaluate(
      ([points, onLand]) =>
        points.filter(([offsetX, offsetY]) => {
          if (document.elementFromPoint(offsetX, offsetY)?.id !== 'gl') return false
          if (!onLand) return true
          const i = hit({ offsetX, offsetY })
          return i !== null && baseAt(i) === 0 && !partAt(i) && !corners(i).some((j) => protectedCorner(j))
        }),
      [tries, land],
    )
    expect(free.length, `some of the scene is free of controls (SEED=${seed})`).toBeGreaterThan(0)
    return free[0]
  }
  // The free places of the scene that are farthest up, down, left and right.
  function sceneEnds() {
    return page.evaluate(() => {
      const free = []
      for (let y = 8; y < innerHeight; y += 12)
        for (let x = 8; x < innerWidth; x += 12) if (document.elementFromPoint(x, y)?.id === 'gl') free.push([x, y])
      const far = (score) => free.reduce((best, point) => (score(point) > score(best) ? point : best))
      return [far(([, y]) => -y), far(([, y]) => y), far(([x]) => -x), far(([x]) => x)]
    })
  }

  return {
    button,
    hit,
    press,
    works,
    choose,
    pressAt,
    frame,
    open,
    world,
    view,
    saved,
    pressCell,
    lookDownOn,
    walkIn,
    towardsGoal,
    play,
    readFile,
    roomForStamp,
    putDown,
    controls,
    covered,
    hiddenOf,
    fits,
    freePoint,
    freeLand,
    sceneEnds,
  }
}

module.exports = {
  data,
  cellAt,
  openField,
  level,
  taken,
  isRoomTest,
  named,
  reach,
  patient,
  SIZES,
  LAYOUT_SIZES,
  seed,
  dice,
  rules,
  samples,
  filePath,
  fileEntry,
  visitor,
  leave,
  comeBack,
  fillStorage,
  fingers,
}
