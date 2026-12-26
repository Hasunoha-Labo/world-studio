// Several pages of the studio on one device: two tabs of a phone, or the three pages of the
// exhibition PC. They share what the device keeps, and none loses what another one saved.
const { test, expect } = require('@playwright/test')
const { seed, dice, samples, fileEntry, visitor, leave, comeBack } = require('./studio-kit.cjs')
test.use({ channel: 'chrome', viewport: { width: 1280, height: 800 } })

const TOOLS = {
  地面: ['道', '草地', '岩はだ', '水', '松の木', 'さく'],
  高さ: ['高くする', '低くする'],
  建物: ['ゆか', 'かべ', 'まど', '入口', 'ベッド', 'テーブル', 'だんろ'],
}
// A visitor on a new page of the same device.
async function pageOf(context, name) {
  const page = await context.newPage()
  const v = { ...visitor(page, false), page }
  await v.open(fileEntry(name))
  return v
}
// What the device keeps of the world: the text, and what it says without the view it was left with.
const keptWorld = (v) => v.page.evaluate(() => localStorage.getItem(WORLD_KEY))
const sansView = (text) => {
  const world = JSON.parse(text)
  return world && JSON.stringify({ ...world, design: { ...JSON.parse(world.design), camera: null } })
}
// Waits until the device keeps the world as this page has it.
const saved = (v) =>
  expect
    .poll(async () => {
      const [kept, now, untouched] = await v.page.evaluate(() => [
        localStorage.getItem(WORLD_KEY),
        worldText(),
        !totalChanges() && !past.length && !future.length,
      ])
      return kept === null ? untouched : sansView(kept) === sansView(now)
    })
    .toBe(true)
// One edit with a tool of a mode, at a free point of the scene.
async function edit(v, roll) {
  const pick = (list) => list[Math.floor(roll(0, list.length))]
  const mode = pick(Object.keys(TOOLS))
  const tool = pick(TOOLS[mode])
  await v.press(mode)
  await v.press(tool)
  await v.pressAt(...(await v.freePoint(roll)))
  return mode + ' ' + tool
}
const FOLLOWED = 'ほかの画面で作ったつづきに合わせました'

test('C2: a work kept, played or deleted on one page is so on the other, whatever each did', async ({ context }) => {
  test.setTimeout(240_000)
  const { plain } = await samples()
  const roll = dice(900)
  const pages = [await pageOf(context, 'Sandbox'), await pageOf(context, 'Build')]
  for (const v of pages) await v.press('作品')
  // The works of the device, newest first, as one list that both pages change: [title, plays].
  const model = []
  const done = []
  const cards = (v) => v.works.locator('.card:not(.gone) strong').allTextContents()
  const stored = () =>
    pages[0].page.evaluate(() =>
      JSON.parse(localStorage.getItem(WORKS_KEY) ?? '[]').map((item) => [item.work.title, item.plays.length]),
    )
  for (let n = 0; n < 16; n++) {
    const who = Math.floor(roll(0, 2))
    const v = pages[who]
    const kind = model.length ? ['keep', 'keep', 'drop', 'play'][Math.floor(roll(0, 4))] : 'keep'
    const at = Math.floor(roll(0, model.length))
    done.push(`page ${who} ${kind}${kind === 'keep' ? '' : ' ' + model[at][0]}`)
    const said = `after ${done.join(', ')} (SEED=${seed})`
    if (kind === 'keep') {
      expect(await v.readFile(plain({ title: '作品' + n })), said).toBe('detail')
      model.unshift(['作品' + n, 0])
    } else {
      await v.hit(v.works.locator('.card:not(.gone)').nth(at))
      await expect(v.page.locator('#worksTitle'), said).toHaveText(model[at][0])
      if (kind === 'drop') {
        await v.choose('この端末から消す')
        await v.choose('消す')
        model.splice(at, 1)
      } else {
        await v.choose('あそぶ')
        await v.hit(v.page.locator('#playQuit'))
        await v.choose('やめる')
        await v.choose('おわる')
        model[at][1] = Math.min(model[at][1] + 1, 8)
      }
    }
    if (kind !== 'drop') await v.choose('もどる')
    expect(await stored(), said + ': what the device keeps').toEqual(model)
    for (const each of pages)
      await expect.poll(() => cards(each), said + ': what each page shows').toEqual(model.map(([title]) => title))
  }
  expect(new Set(done.map((line) => line.slice(0, 6))).size, `both pages did something (SEED=${seed})`).toBe(2)
  // A page opened afterwards finds the same.
  for (const v of pages) {
    await v.page.reload()
    await expect(v.page.locator('#load')).toBeHidden()
    await v.press('作品')
    expect(await cards(v), `after a reload (SEED=${seed})`).toEqual(model.map(([title]) => title))
  }
  expect(await stored(), `after a reload (SEED=${seed})`).toEqual(model)
  const played = model.findIndex(([, plays]) => plays > 0)
  if (played >= 0) {
    const [v] = pages
    await v.hit(v.works.locator('.card:not(.gone)').nth(played))
    await v.choose('みんなの歩き方を見る')
    await expect(v.works).toContainText(model[played][1] + ' 回分の記録')
  }
})

test('C2: a page that has not heard of the other one yet does not undo what it kept', async ({ context }) => {
  test.setTimeout(120_000)
  // The word from the other page can be late: here it never comes.
  await context.addInitScript(() => {
    addEventListener('storage', (event) => event.stopImmediatePropagation(), true)
  })
  const { plain } = await samples()
  const pages = [await pageOf(context, 'Sandbox'), await pageOf(context, 'Build')]
  const stored = () =>
    pages[0].page.evaluate(() => JSON.parse(localStorage.getItem(WORKS_KEY) ?? '[]').map((item) => item.work.title))
  for (const v of pages) await v.press('作品')
  const titles = []
  for (let n = 0; n < 4; n++) {
    const v = pages[n % 2]
    expect(await v.readFile(plain({ title: '作品' + n }))).toBe('detail')
    titles.unshift('作品' + n)
    expect(await stored(), 'after ' + titles[0]).toEqual(titles)
    await v.choose('もどる')
  }
})

test('C2: a page the browser brings back as it was shows what another one did in the meantime', async ({ context }) => {
  // A page that was put aside is told of nothing.
  await context.addInitScript(() => addEventListener('storage', (event) => event.stopImmediatePropagation(), true))
  const { plain } = await samples()
  const [a, b] = [await pageOf(context, 'Build'), await pageOf(context, 'Build')]
  await a.press('作品')
  await b.readFile(plain({ title: 'るすのあいだの宿' }))
  await b.page.evaluate(() => closeWorks())
  await b.press('地面')
  await b.press('岩はだ')
  const steps = () => b.page.evaluate(() => past.length),
    opened = await steps()
  await b.pressAt(...(await b.freeLand(dice(960))))
  expect(await steps(), `something was laid (SEED=${seed})`).toBe(opened + 1)
  await b.page.evaluate(() => saveWorld())
  // What one page wrote reaches the other a moment later: it was away for longer than that.
  const stored = (v) => v.page.evaluate(() => localStorage.getItem(WORLD_KEY))
  await expect.poll(() => stored(a)).toBe(await stored(b))
  await a.page.evaluate(() => dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })))
  await expect(a.works.locator('.card strong')).toHaveText(['るすのあいだの宿'])
  expect(await a.page.evaluate(() => JSON.stringify([...draft]))).toBe(
    await b.page.evaluate(() => JSON.stringify([...draft])),
  )
  expect(await a.page.evaluate(() => past.length)).toBe(opened + 1)
})

test('F: a page that is left during a play keeps the world, not the stage of the play', async ({ context }) => {
  const { plain } = await samples()
  const v = await pageOf(context, 'Build')
  await v.press('地面')
  await v.press('岩はだ')
  await v.pressAt(...(await v.freePoint(dice(961))))
  await v.page.evaluate(() => saveWorld())
  const before = sansView(await keptWorld(v))
  await v.readFile(plain())
  await v.choose('あそぶ')
  await expect(v.page.locator('#playQuit')).toBeVisible()
  await v.page.evaluate(() => dispatchEvent(new PageTransitionEvent('pagehide')))
  expect(sansView(await keptWorld(v))).toBe(before)
})

test('F: what was made a moment before a play is kept before the play begins', async ({ context }) => {
  const { plain } = await samples()
  const v = await pageOf(context, 'Build')
  await v.readFile(plain())
  const made = await v.page.evaluate(() => {
    setCell(cell(735, 735), addItem(0, FLOOR))
    commit(new Map([[cell(735, 735), undefined]]), new Map())
    const text = worldText()
    const play = [...document.querySelectorAll('dialog[open] button')].find((one) => one.textContent === 'あそぶ')
    play.click()
    return text
  })
  await expect(v.page.locator('#playQuit')).toBeVisible()
  expect(sansView(await keptWorld(v))).toBe(sansView(made))
})

test('C2: a list that changes under the visitor stays where they were reading', async ({ context }) => {
  test.setTimeout(120_000)
  const { plain } = await samples()
  const reader = await pageOf(context, 'Sandbox'),
    other = await pageOf(context, 'Build')
  await other.press('作品')
  for (let n = 0; n < 14; n++) {
    expect(await other.readFile(plain({ title: '作品' + n }))).toBe('detail')
    await other.choose('もどる')
  }
  await reader.press('作品')
  const cards = reader.works.locator('.card')
  await expect(cards).toHaveCount(14)
  const place = () => reader.page.evaluate(() => $('worksBody').scrollTop)
  await cards.last().scrollIntoViewIfNeeded()
  const reading = await place()
  expect(reading, 'the list is longer than the screen').toBeGreaterThan(0)
  expect(await other.readFile(plain({ title: 'あたらしい作品' }))).toBe('detail')
  await expect(cards).toHaveCount(15)
  expect(await place()).toBe(reading)
})

test('C2: a page that only looked never writes over the world another page made, and follows it', async ({
  context,
}) => {
  test.setTimeout(120_000)
  // An old tab that changed nothing, in front when the new tab makes its world.
  const old = await pageOf(context, 'Sandbox')
  const fresh = await pageOf(context, 'Build')
  await expect(fresh.page.locator('#count')).toHaveText('変えた所 63 マス')
  await saved(fresh)
  const made = await keptWorld(fresh)
  const world = await fresh.world()
  expect(made).not.toBeNull()
  // The old tab follows while it is looked at, goes to the background, comes back, and is closed.
  await expect.poll(() => old.world()).toEqual(world)
  await expect(old.page.locator('#instruction')).toHaveText(FOLLOWED)
  await leave(old.page)
  expect(sansView(await keptWorld(fresh)), 'a tab going to the background').toBe(sansView(made))
  await comeBack(old.page)
  await old.page.close()
  expect(sansView(await keptWorld(fresh)), 'a tab being closed').toBe(sansView(made))
  // The page that made the world has nothing to follow: nothing of its world was changed.
  await expect(fresh.page.locator('#instruction')).not.toHaveText(FOLLOWED)
  expect(await fresh.world()).toEqual(world)

  // An old tab that was in the background all the while: it writes nothing, and follows once it is looked at.
  const behind = await pageOf(context, '3D')
  await leave(behind.page)
  const roll = dice(901)
  const done = []
  for (let k = 0; k < 3; k++) done.push(await edit(fresh, roll))
  await saved(fresh)
  const later = await keptWorld(fresh)
  const said = `${done.join(', ')} (SEED=${seed})`
  expect(sansView(later), said + ': something was made').not.toBe(sansView(made))
  await leave(behind.page)
  expect(await keptWorld(fresh), said + ': hidden again').toBe(later)
  await comeBack(behind.page)
  await expect.poll(() => behind.world(), said).toEqual(await fresh.world())
  expect(sansView(await keptWorld(fresh)), said + ': looked at again').toBe(sansView(later))
  await behind.page.close()
  expect(sansView(await keptWorld(fresh)), said + ': closed').toBe(sansView(later))
})

test('C2: pages that change the world in turn all end with the same world and the same history', async ({
  context,
}) => {
  test.setTimeout(240_000)
  const roll = dice(902)
  const pages = [await pageOf(context, 'Sandbox'), await pageOf(context, 'Sandbox')]
  const hidden = [false, false]
  const done = []
  for (let n = 0; n < 14; n++) {
    const who = Math.floor(roll(0, 2))
    const other = 1 - who
    const v = pages[who]
    // The other page is in front or behind, as tabs are; the page that acts is in front.
    if (hidden[who]) await comeBack(v.page)
    hidden[who] = false
    if (roll() < 0.5) {
      await (hidden[other] ? comeBack : leave)(pages[other].page)
      hidden[other] = !hidden[other]
    }
    const what = roll() < 0.75 ? await edit(v, roll) : roll() < 0.5 ? '1つもどす' : '1つすすめる'
    if (!what.includes(' ') && !(await v.button(what).isDisabled())) await v.press(what)
    done.push(`page ${who}${hidden[other] ? ' (other behind)' : ''}: ${what}`)
    const said = `after ${done.join(', ')} (SEED=${seed})`
    await saved(v)
    if (hidden[other]) continue
    await expect.poll(() => pages[other].world(), said).toEqual(await v.world())
  }
  // Everything either page did is there: on both, in what the device keeps, and after a reload.
  for (const [k, v] of pages.entries()) if (hidden[k]) await comeBack(v.page)
  const [a, b] = pages
  await expect.poll(() => b.world(), `SEED=${seed}`).toEqual(await a.world())
  await expect.poll(() => a.world(), `SEED=${seed}`).toEqual(await b.world())
  const world = await a.world()
  expect(JSON.parse(world.past).length, `something was done (SEED=${seed})`).toBeGreaterThan(0)
  await b.page.reload()
  await expect(b.page.locator('#load')).toBeHidden()
  expect(await b.world(), `after a reload (SEED=${seed})`).toEqual(world)
})

test('C2: when two pages both changed the world, the one changed last is kept and the other is told', async ({
  context,
}) => {
  const [a, b] = [await pageOf(context, 'Sandbox'), await pageOf(context, 'Sandbox')]
  const roll = dice(903)
  for (const v of [a, b]) await v.press('道')
  // Page a is in the middle of a stroke while page b draws and saves.
  const [x, y] = await a.freeLand(roll)
  await a.page.mouse.move(x, y)
  await a.page.mouse.down()
  await b.pressAt(...(await b.freeLand(roll)))
  await saved(b)
  const fromB = (await b.world()).cells
  expect(fromB.length).toBeGreaterThan(0)
  // Page a ends its stroke: it changed the world last.
  await a.page.mouse.up()
  await saved(a)
  const fromA = await a.world()
  expect(fromA.cells.length).toBeGreaterThan(0)
  await expect.poll(() => b.world(), `SEED=${seed}`).toEqual(fromA)
  await expect(b.page.locator('#instruction'), 'the page whose change is not kept says so').toHaveText(FOLLOWED)
  expect(JSON.parse(JSON.parse(await keptWorld(a)).design).cells.length).toBe(fromA.cells.length)
})

test('F: what was drawn a moment before a reload, a closed tab or a switch of tabs is there afterwards', async ({
  context,
}) => {
  test.setTimeout(120_000)
  const roll = dice(904)
  let v = await pageOf(context, 'Sandbox')
  let cells = 0
  for (const [n, way] of ['reload', 'close', 'reload', 'behind', 'close', 'reload'].entries()) {
    const did = await edit(v, roll)
    const drawn = await v.world()
    const said = `${n}: ${did}, then ${way} (SEED=${seed})`
    // Not every tool changes every place; the cases that count are those where something was drawn.
    if (drawn.cells.length + drawn.heights.length > cells) cells = drawn.cells.length + drawn.heights.length
    if (way === 'reload') await v.page.reload()
    if (way === 'behind') {
      await leave(v.page)
      expect(JSON.parse(JSON.parse(await keptWorld(v)).design).cells.length, said).toBe(drawn.cells.length)
      await comeBack(v.page)
      continue
    }
    if (way === 'close') {
      await v.page.close()
      v = await pageOf(context, 'Sandbox')
    }
    await expect(v.page.locator('#load')).toBeHidden()
    expect(await v.world(), said).toEqual(drawn)
  }
  expect(cells, `something was drawn (SEED=${seed})`).toBeGreaterThan(0)
})

test('F: a kept step that does not lead to the kept world is left out, and the world still comes back', async ({
  page,
}) => {
  test.setTimeout(240_000)
  const v = { ...visitor(page, false), page }
  await v.open(fileEntry('Sandbox'))
  // What is wrong with the kept history: nothing; its last step ends in a value the world does not
  // have; a step to do again that was never undone.
  const KINDS = ['none', 'now', 'future']
  for (const [n, kind] of [...KINDS, ...KINDS, ...KINDS].entries()) {
    const roll = dice(910 + n)
    await page.evaluate(() => localStorage.clear())
    await page.reload()
    await expect(page.locator('#count')).toHaveText('変えた所 0 マス')
    const done = []
    for (let k = 0; k < 5; k++) done.push(await edit(v, roll))
    await saved(v)
    const before = await v.world()
    const said = `${kind} after ${done.join(', ')} (SEED=${seed})`
    expect(JSON.parse(before.past).length, said + ': something was done').toBeGreaterThan(0)
    const changed = await page.evaluate(
      ([what, at]) => {
        const world = JSON.parse(localStorage.getItem(WORLD_KEY))
        const step = world.past.at(-1)
        const list = step.diff.length ? step.diff : step.elevations
        const row = list[Math.floor(at * list.length)]
        // A value the rules allow there, and not the one the world has.
        const fresh = (step.diff.length ? [1, 3, 5, 0] : [0, 1, 2, 3]).find((value) => value !== row[2])
        if (what === 'now') row[2] = fresh
        if (what === 'future') world.future.push(world.past[0])
        localStorage.setItem(WORLD_KEY, JSON.stringify(world))
        return JSON.stringify(row)
      },
      [kind, roll()],
    )
    await page.reload()
    await expect(page.locator('#load')).toBeHidden()
    const back = await v.world()
    expect([back.cells, back.heights], said + ': the world, with ' + changed).toEqual([before.cells, before.heights])
    if (kind === 'none') {
      expect([back.past, back.future], said + ': a history that fits is kept').toEqual([before.past, before.future])
      continue
    }
    // No step is offered that would build a world that never was.
    if (kind === 'now') await expect(v.button('1つもどす'), said).toBeDisabled()
    else expect(back.past, said + ': the steps that fit are kept').toEqual(before.past)
    await expect(v.button('1つすすめる'), said).toBeDisabled()
  }
})

test('C7: each page opens as what it is named for, whatever another page or an earlier visitor left', async ({
  page,
}) => {
  test.setTimeout(240_000)
  const v = { ...visitor(page, false), page }
  const OPENS = {
    '3D': { heading: '地図', mode: null },
    Sandbox: { heading: 'つくる', mode: '地面' },
    Build: { heading: '建物をつくる', mode: '建物' },
  }
  const names = Object.keys(OPENS)
  for (let n = 0; n < 4; n++) {
    const roll = dice(920 + n)
    const pick = (list) => list[Math.floor(roll(0, list.length))]
    // An earlier visitor on any of the pages, who leaves it in any mode with something made.
    const first = pick(names)
    await v.open(fileEntry(first))
    if (first === '3D') await v.press('つくる')
    const done = [first]
    // Whatever was pressed, something is left: a press on a house of the town makes nothing.
    for (let k = 0; k < 3 || (await v.world()).past.length === 0; k++) done.push(await edit(v, roll))
    const left = pick(Object.keys(TOOLS))
    await v.press(left)
    await saved(v)
    const world = await v.world()
    const said = `left in ${left} after ${done.join(', ')} (SEED=${seed})`
    for (const name of names.toSorted(() => roll() - 0.5)) {
      await page.goto(fileEntry(name))
      await expect(page.locator('#load')).toBeHidden()
      const { heading, mode } = OPENS[name]
      await expect(page.locator('header strong'), said + ': ' + name).toHaveText(heading)
      await expect(page.locator('#modes'), said + ': ' + name).toBeVisible({ visible: Boolean(mode) })
      if (mode) {
        await expect(page.locator('#modes button[aria-pressed="true"]'), said + ': ' + name).toHaveText(mode)
        await expect(v.button('見まわす'), said + ': ' + name).toHaveAttribute('aria-pressed', 'true')
      } else {
        // The whole region, as a first visitor sees it.
        await expect(page.locator('#all'), said + ': ' + name).toHaveAttribute('aria-pressed', 'true')
        expect(await page.evaluate(() => camera.span > 500), said + ': ' + name).toBe(true)
      }
      // What was made is kept, on every page.
      const now = await v.world()
      expect([now.cells, now.heights, now.past], said + ': ' + name).toEqual([world.cells, world.heights, world.past])
    }
    await page.evaluate(() => localStorage.clear())
  }
})

test('a press on 「1つもどす」 that first takes over the world of another page does not undo a step of it', async ({
  context,
}) => {
  // The word from the other page is late: it is found when something is pressed.
  await context.addInitScript(() => {
    addEventListener('storage', (event) => event.stopImmediatePropagation(), true)
  })
  const [a, b] = [await pageOf(context, 'Sandbox'), await pageOf(context, 'Sandbox')]
  const make = (v, n) =>
    v.page.evaluate((k) => {
      setCell(cell(735 + k, 735), addItem(0, FLOOR))
      commit(new Map([[cell(735 + k, 735), undefined]]), new Map())
      saveWorld()
      return localStorage.getItem(WORLD_KEY)
    }, n)
  const cells = (v) => v.page.evaluate(() => draft.size)
  await make(b, 0)
  const PLACES = {
    'at the map': () => null,
    'at the first map': () => compare(true),
    'walking through it': () => (setMode('build'), buildingView('walk')),
  }
  const WAYS = [() => b.press('1つもどす'), () => b.page.keyboard.press('Control+z')]
  let n = 0
  for (const [place, go] of Object.entries(PLACES))
    for (const undo of WAYS) {
      const at = `${place}, way ${n % 2}`
      await a.page.evaluate(() => followWorld())
      await b.page.evaluate(go)
      const text = await make(a, ++n),
        made = await cells(a)
      await expect.poll(() => keptWorld(b)).toBe(text)
      await undo()
      expect(await cells(b), at + ': it is there, whole').toBe(made)
      await b.frame()
      await expect(b.page.locator('#instruction'), at).toContainText(FOLLOWED)
      await undo()
      expect(await cells(b), at + ': and the next press undoes').toBe(made - 1)
      await b.page.evaluate(() => saveWorld())
      const now = await keptWorld(b)
      await expect.poll(() => keptWorld(a)).toBe(now)
    }
})
