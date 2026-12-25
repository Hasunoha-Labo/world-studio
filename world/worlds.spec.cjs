// One world is kept for the device, and two pages have it open. Whatever is pressed on them, in whatever order:
// only a change that the visitor of a page made lets that page write over a world it has not shown yet.
// Watched is each write and removal of the kept world, not what is there in the end. Which control is pressed
// is drawn from those that are on the screen; the ones that led to a screen that was seldom seen come first.
const { test, expect } = require('@playwright/test')
const { seed, dice, samples, visitor, leave, comeBack } = require('./studio-kit.cjs')
test.use({ channel: 'chrome' })

const SITE = 'https://shelf.test/'
const CASES = Number(process.env.WORLD_CASES ?? 5),
  STEPS = 160,
  ROUND = 40
// A phone has controls that a wide screen has not, and the other way round.
const SCREENS = [{ width: 390, height: 844 }, { width: 1280, height: 800 }] // prettier-ignore
// Where the visitors of the pages are at the beginning, and again after each ROUND of doings: then a page is
// put back to the map, looked away from and looked at again first.
const BEGIN = {
  'at the map': () => null,
  'with a wall in the hand': () => (setMode('build'), choosePart(WALL)),
  'walking through it': () => (setMode('build'), buildingView('walk')),
  'at the first map': () => compare(true),
  'in a play': () => kept.length && startPlay(keptSource(kept[0])),
}

// Told from outside: every write of the kept world with what was there before, and every word of another page's.
const watched = (context) =>
  context.addInitScript(() => {
    window.writes = []
    window.heard = [] // the kept worlds this page has been told of
    // Nothing here is about how the scene looks.
    for (const kind of ['drawElements', 'drawElementsInstanced']) WebGL2RenderingContext.prototype[kind] = () => null
    const isWorld = (name) => /^goccha\.world\.1\.[^.]+\.[^.]+$/.test(name)
    for (const kind of ['setItem', 'removeItem']) {
      const real = Storage.prototype[kind]
      Storage.prototype[kind] = function (name, value) {
        const before = this.getItem(name)
        real.call(this, name, value)
        const after = this.getItem(name)
        if (!isWorld(name) || before === after) return
        window.writes.push([before, after])
        window.heard.push(after)
      }
    }
    addEventListener('storage', (e) => isWorld(e.key ?? '') && window.heard.push(e.newValue))
    if (location.protocol !== 'about:')
      window.heard.push(Object.entries(localStorage).find(([name]) => isWorld(name))?.[1] ?? null)
  })
// So much time goes by, a few pictures of it drawn.
const pass = async (page, ms) => {
  for (let k = 0; k < 4; k++) {
    await page.clock.fastForward(Math.floor(ms / 4))
    await page.clock.runFor(17)
  }
}
// What a kept text says of the world, without the view it was left with. A world nobody touched is none.
const NONE = 'none'
const said = (text) => {
  if (text === null) return NONE
  try {
    const world = JSON.parse(text),
      design = JSON.parse(world.design)
    if (!design.cells.length && !design.heights.length && !world.past.length && !world.future.length) return NONE
    return JSON.stringify({ ...world, design: { ...design, camera: null } })
  } catch {
    return 'unreadable ' + text
  }
}
const look = async (page) => {
  const now = await page.evaluate(() => ({
    text: playing || stroke ? null : worldText(),
    kept: localStorage.getItem(WORLD_KEY),
    playing: Boolean(playing),
    stroke: Boolean(stroke),
    hidden: document.hidden,
    where: [playing && 'play', walker && 'walk', original && 'first map', $('project').open && 'file', $('works').open ? shown?.name : sheet, shown?.confirm].filter(Boolean).join(' '),
  })) // prettier-ignore
  return { ...now, world: now.text === null ? null : said(now.text), kept: said(now.kept) }
}
// The controls that can be pressed now, each with a place on it.
const controls = (page) =>
  page.evaluate(() => {
    const root = document.querySelector('dialog[open]') ?? document.querySelector('main'),
      out = []
    for (const node of root.querySelectorAll('button')) {
      const label = node.getAttribute('aria-label') ?? node.textContent.trim()
      if (node.disabled || node.closest('#pins') || !node.checkVisibility({ visibilityProperty: true })) continue
      // What asks for a file, or gives one, has nothing to do with the world that is kept.
      if (/ファイル/.test(label)) continue
      if (root.matches('dialog')) node.scrollIntoView({ block: 'nearest' })
      const { left, top, width, height } = node.getBoundingClientRect(),
        at = [left + width / 2, top + height / 2]
      if (node.contains(document.elementFromPoint(...at))) out.push({ label, at, scrolls: root.id })
    }
    return out
  })

test('a page writes over a world it has not shown only for what its own visitor changed', async ({ browser }) => {
  test.setTimeout(900_000)
  const { plain } = await samples()
  const seen = new Map(), // screen → how often something was done on it
    leads = new Map(), // control on a screen → the screen it led to last
    wrong = [],
    count = { doings: 0, writes: 0, waited: 0 }
  for (let n = 0; n < CASES; n++) {
    const context = await browser.newContext({ viewport: SCREENS[n % 4 === 3 ? 1 : 0] }),
      roll = dice(7300 + n),
      pick = (list) => list[Math.floor(roll(0, list.length))],
      trail = []
    await watched(context)
    // From a site: of two files Chrome now and then gives one a storage of its own.
    await context.route(SITE + '**', (route) => {
      const name = new URL(route.request().url()).pathname.slice(1)
      return ['3D', 'Build', 'Sandbox'].includes(name)
        ? route.fulfill({ contentType: 'text/html; charset=utf-8', path: `${__dirname}/Goccha-${name}.html` })
        : route.fulfill({ status: 503, body: '' })
    })
    await context.clock.install()
    // What is on the device before: nothing, or what a newer page left there.
    const newer = (k) => JSON.stringify({ design: JSON.stringify({ version: 9, made: k }), past: [], future: [] })
    const tabs = []
    const open = async (name) => {
      const page = await context.newPage(),
        v = visitor(page, false)
      await v.open(SITE + name)
      tabs.push({ name: `${tabs.length ? 'B' : 'A'} (${name})`, page, v, seen: NONE, mine: false, last: NONE, held: false }) // prettier-ignore
      return page
    }
    const third = await context.newPage()
    await third.goto(SITE + '3D')
    await expect(third.locator('#load')).toBeHidden()
    expect(await third.evaluate((work) => keepWork(parseWork(work).work).problem, plain())).toBeFalsy()
    const byAnother = async (k) => {
      trail.push('a newer page writes')
      await third.evaluate((text) => localStorage.setItem(WORLD_KEY, text), newer(k))
      await told(third)
    }
    const flag = (what) => wrong.push(`${what}\n  case ${n} (SEED=${seed}): ${trail.slice(-14).join(' → ')}`)
    // Takes in what a page wrote and shows after `doing`. `own`: whether that was its visitor's.
    const takeIn = async (tab, own, doing = '') => {
      const before = tab.seen,
        waits = !tab.mine && tab.keptBefore !== undefined && tab.keptBefore !== before && !/^unread|^none/.test(tab.keptBefore) // prettier-ignore
      const writes = await tab.page.evaluate(() => window.writes.splice(0)),
        now = await look(tab.page)
      for (const [from, to] of writes.map((pair) => pair.map(said))) {
        count.writes++
        const letGo = from.startsWith('unreadable') && doing === '消す'
        if (from !== to && from !== NONE && from !== tab.seen && !tab.mine && !letGo)
          flag(`${tab.name} wrote over a world it had not shown, and its visitor had changed nothing`)
        tab.seen = to
        tab.mine = false
      }
      if (now.world !== null) {
        if (now.world === now.kept) {
          tab.seen = now.kept
          tab.mine = false
        } else if (now.world !== tab.last) {
          if (own) tab.mine = true
          else flag(`${tab.name} changed by itself`)
        }
        tab.last = now.world
      }
      if (own && tab.mine && (now.playing || now.hidden || now.stroke))
        flag(`${tab.name} writes nothing now, and what its visitor changed is not written`)
      if (own && waits) count.waited++
      if (
        own &&
        waits &&
        doing.startsWith('1つ') &&
        now.world !== null &&
        now.world !== tab.keptBefore &&
        now.world !== tab.worldBefore
      )
        flag(`${tab.name}: one press took another page's world over and went on in it`)
      if (writes.length) await told(tab.page)
      return now
    }
    // The other pages have heard of what was written.
    const told = async (from) => {
      for (const tab of tabs)
        if (tab.page !== from) {
          await expect
            .poll(() => tab.page.evaluate(() => window.heard.includes(localStorage.getItem(WORLD_KEY))))
            .toBe(true)
          await takeIn(tab, false)
        }
    }
    if (n % 5 === 3) await byAnother('before')
    for (const name of n % 2 ? ['Sandbox', 'Build'] : ['Build', 'Sandbox']) await open(name)
    await context.clock.pauseAt(Date.now() + 60_000)
    // What it opened with, and a sample the page put there by itself, is no change.
    for (const tab of tabs) {
      tab.last = said(await tab.page.evaluate(() => worldText()))
      await takeIn(tab, false)
    }
    const begin = async (tab, where) => {
      if (tab.held) await tab.page.mouse.up()
      tab.held = false
      if (await tab.page.evaluate(() => document.hidden)) await comeBack(tab.page)
      await tab.page.evaluate(() => {
        for (const id of ['works', 'project']) if ($(id).open) $(id).close()
        if (playing) leavePlay()
        compare(false)
        if (!editing) setEditing(true)
      })
      await takeIn(tab, true)
      await leave(tab.page)
      await takeIn(tab, true)
      await comeBack(tab.page)
      await takeIn(tab, true)
      trail.push(`${tab.name[0]} goes on from there, is looked away from, and is ${where}`)
      await tab.page.evaluate(BEGIN[where])
      await takeIn(tab, true)
    }
    for (let k = 0; k < STEPS; k++) {
      if (k % ROUND === 0)
        for (const [i, tab] of tabs.entries())
          await begin(tab, i === (n + k / ROUND) % 2 ? 'with a wall in the hand' : pick(Object.keys(BEGIN)))
      const tab = pick(tabs),
        { page, v } = tab,
        { where, hidden, world, kept } = await look(page)
      Object.assign(tab, { keptBefore: kept, worldBefore: world })
      let doing = '',
        key = ''
      seen.set(where, (seen.get(where) ?? 0) + 1)
      const chance = roll()
      if (hidden) {
        doing = 'comes back'
        await comeBack(page)
      } else if (tab.held) {
        doing = 'lets go'
        tab.held = false
        await page.mouse.up()
      } else if (chance < 0.1) {
        doing = 'goes to the background'
        await leave(page)
      } else if (chance < 0.12) {
        await byAnother(k)
        continue
      } else if (chance < (where === '' ? 0.5 : 0.25) && !/file|list|detail|form|plays|quit|result|post/.test(where)) {
        const at = await v.freePoint(roll)
        await page.mouse.move(...at)
        await page.mouse.down()
        if (roll() < 0.4) {
          doing = 'presses on the map and holds'
          tab.held = true
        } else {
          doing = 'presses on the map'
          await page.mouse.up()
        }
      } else {
        const all = await controls(page)
        if (!all.length) continue
        const keyOf = ({ label }) => where + ' / ' + label,
          share = all.map((one) => 1 / (1 + (seen.get(leads.get(keyOf(one)) ?? where) ?? 0)))
        let left = roll() * share.reduce((a, b) => a + b, 0)
        const one = all[share.findIndex((part) => (left -= part) <= 0)] ?? all.at(-1)
        key = keyOf(one)
        doing = one.label
        await v.pressAt(...(await controls(page)).find(({ label }) => label === one.label).at)
      }
      count.doings++
      trail.push(`${tab.name[0]} ${doing}`)
      const after = await takeIn(tab, true, doing)
      if (key) leads.set(key, after.where)
      const ms = pick([0, 40, 300, 500, 1000, 2500])
      if (ms) trail.push(ms + ' ms')
      for (const each of tabs) {
        if (ms) await pass(each.page, ms)
        await takeIn(each, false)
      }
    }
    await context.close()
  }
  test.info().annotations.push({
    type: 'world',
    description: JSON.stringify({ ...count, controls: leads.size, screens: seen.size }),
  })
  expect(wrong, wrong.length + ' in all').toEqual([])
  expect(count.waited, 'another page’s world was there to be written over').toBeGreaterThan(CASES)
})
