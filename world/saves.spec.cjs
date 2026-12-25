// What the device keeps can be read back, from whatever state the page was left in; and what cannot
// be read here is never thrown away without the visitor.
const { test, expect } = require('@playwright/test')
const { readFile } = require('node:fs/promises')
const { seed, dice, samples, fileEntry, visitor, fingers } = require('./studio-kit.cjs')
test.use({ channel: 'chrome' })

const SCREENS = [
  ['phone upright', { viewport: { width: 390, height: 664 }, hasTouch: true, isMobile: true }],
  ['phone sideways', { viewport: { width: 750, height: 280 }, hasTouch: true, isMobile: true }],
  ['desktop', { viewport: { width: 1280, height: 800 }, hasTouch: false, isMobile: false }],
]
const TOOLS = {
  地面: ['道', '水', '石だたみ', '松の木'],
  高さ: ['高くする', '低くする'],
  建物: ['ゆか', 'かべ', 'まど', 'ベッド'],
}
const WAYS = ['left', 'right', 'higher', 'lower', 'plus', 'minus', 'goUp', 'goDown', 'goLeft', 'goRight']
const loaded = (page) => expect(page.locator('#load')).toBeHidden()
const stored = (page) => page.evaluate(() => localStorage.getItem(WORLD_KEY))
// Whether the view is where the page lets it be.
const allowed = (page) =>
  page.evaluate(() => {
    const was = JSON.stringify(camera)
    bounds()
    return JSON.stringify(camera) === was
  })

for (const [size, screen] of SCREENS)
  test.describe(size, () => {
    test.use(screen)
    test('a world comes back after a reload, on a second page and from its file, wherever the view was', async ({
      page,
      context,
      hasTouch,
    }) => {
      test.setTimeout(180_000)
      const { plain } = await samples()
      const v = visitor(page, hasTouch)
      const hand = hasTouch && (await fingers(page))
      let outside = 0
      for (let n = 0; n < 4; n++) {
        const roll = dice(5100 + n + screen.viewport.width)
        const pick = (list) => list[Math.floor(roll(0, list.length))]
        const name = pick(['Sandbox', 'Build'])
        await v.open(fileEntry(name))
        await page.evaluate(() => localStorage.clear())
        await page.reload()
        await loaded(page)
        // Near an edge of the map or in the town; what is built there is far from the other places.
        const spot = [pick(['0', 'W', '768']), pick(['0', 'H', '768'])]
        await page.evaluate(([x, z]) => {
          Object.assign(camera, { x: { 0: 6, W: W - 6, 768: 768 }[x], z: { 0: 6, H: H - 6, 768: 768 }[z], span: 40 })
          bounds()
          request()
        }, spot)
        const done = [name, spot.join()]
        const { width, height } = screen.viewport
        for (let k = 0; k < 8; k++) {
          const what = k < 2 ? 'build' : pick(['build', 'drag', 'drag', 'spread', 'turn', 'place', 'size', 'undo'])
          done.push(what)
          if (what === 'build') {
            // While a work is being placed there are no tools.
            if (await page.locator('#stampBar').isVisible()) await v.press('置くのをやめる')
            const mode = pick(Object.keys(TOOLS))
            await v.press(mode)
            await v.press(pick(TOOLS[mode]))
            await v.pressAt(...(await v.freePoint(roll)))
          }
          if (what === 'drag') {
            const way = [roll(-1, 1) * width, roll(-1, 1) * height],
              x = width / 2,
              y = height / 2
            if (hand)
              await hand.two({ x, y, spread: 90, angle: 0 }, { x: x + way[0] / 2, y: y + way[1] / 2, spread: 90, angle: 0 }, 5) // prettier-ignore
            else {
              await page.evaluate(() => lookRound())
              await page.mouse.move(x, y)
              await page.mouse.down()
              await page.mouse.move(x + way[0] / 2, y + way[1] / 2, { steps: 4 })
              await page.mouse.up()
            }
          }
          if (what === 'spread') {
            if (hand) {
              const [near, far] = [roll(50, 90), roll(120, 200)]
              const pair = (spread) => ({ x: width / 2, y: height / 2, spread, angle: 1 })
              if (roll() < 0.7) await hand.two(pair(far), pair(near), 5)
              else await hand.two(pair(near), pair(far), 5)
            } else {
              await page.mouse.move(width / 2, height / 2)
              await page.mouse.wheel(0, roll(-600, 900))
            }
          }
          if (what === 'turn') await page.evaluate((id) => $(id).click(), pick(WAYS))
          if (what === 'place') {
            await page.evaluate(
              ([work, share]) => {
                startPlacing({ id: null, work: (ROOM_MEASURES ? savingReadWork(work) : parseWork(work)).work })
                camera.x += share * camera.span
                bounds()
                if (share > 0.4 && innPlan(stamp.at)) placeInn(stamp.at)
              },
              [plain(), roll(-1, 1)],
            )
          }
          if (what === 'size')
            await page.setViewportSize(roll() < 0.5 ? { width: height, height: width } : { width, height })
          if (what === 'undo') await page.evaluate(() => historyStep(true))
        }
        await page.setViewportSize({ width, height })
        // As far out as the page lets the view go.
        if (n === 0) {
          await page.evaluate(() => {
            camera.x = -W
            bounds()
          })
        }
        await page.evaluate(() => saveWorld())
        const now = await v.world(),
          [x, z, out] = await page.evaluate(() => [
            camera.x,
            camera.z,
            camera.x < 0 || camera.z < 0 || camera.x > W || camera.z > H,
          ]),
          said = `case ${n}: ${done.join(', ')}, seen from ${x}, ${z} (SEED=${seed})`
        if (out) outside++
        // From its file.
        const file = await page.evaluate(() => readDesign(design()).error ?? 'read')
        expect(file, said + ': from its file').toBe('read')
        const second = await context.newPage()
        const other = visitor(second, hasTouch)
        await other.open(fileEntry('Sandbox'))
        expect(await other.world(), said + ': on a second page').toEqual(now)
        await second.close()
        await page.reload()
        await loaded(page)
        expect(await v.world(), said + ': after a reload').toEqual(now)
        expect(await allowed(page), said + ': the view is where it may be').toBe(true)
      }
      expect(outside, `some were seen from outside the map (SEED=${seed})`).toBeGreaterThan(0)
    })
  })

test.describe('what cannot be read here', () => {
  test.use({ viewport: { width: 390, height: 664 }, hasTouch: true, isMobile: true })
  // A world as this page keeps it, with `cells` floors.
  const madeWorld = (page, cells = 3) =>
    page.evaluate((count) => {
      for (let k = 0; k < count; k++) {
        const i = cell(735 + k, 735)
        setCell(i, addItem(0, FLOOR))
        commit(new Map([[i, undefined]]), new Map())
      }
      saveWorld()
      return localStorage.getItem(WORLD_KEY)
    }, cells)
  const build = (page) =>
    page.evaluate(() => {
      const i = cell(745, 745)
      setCell(i, addItem(1, 0))
      commit(new Map([[i, undefined]]), new Map())
      saveWorld()
    })
  // Everything the device keeps, whatever it is called.
  const everything = (page) => page.evaluate(() => Object.values(localStorage))
  const altered = (text, change) => {
    const world = JSON.parse(text),
      design = JSON.parse(world.design)
    change(design, world)
    return JSON.stringify({ ...world, design: JSON.stringify(design) })
  }
  const UNREADABLE = {
    'cut off': (text, roll) => text.slice(0, Math.floor(roll(1, text.length - 1))),
    'no JSON': () => 'こわれた',
    empty: () => '',
    'no world in it': () => '{"stamps":[]}',
    'another map': (text) => altered(text, (d) => (d.seed += 1)),
    'another version of the map': (text) => altered(text, (d) => (d.revision = '0123456789abcdef')),
    'a newer page': (text) => altered(text, (d) => (d.version = 9)),
    'too long': (text) => altered(text, (d) => (d.more = 'x'.repeat(d.version === 4 ? 1_150_001 : 500_001))),
    'one cell that cannot be': (text) =>
      altered(text, (d) => (d.version === 4 ? d.cells.push([735, 735, 0, 99]) : (d.cells[1][3] = 99))),
  }
  for (const name of ['Sandbox', 'Build', '3D'])
    test(`a world that cannot be opened stays until the visitor lets go of it: ${name}`, async ({ page }) => {
      test.setTimeout(180_000)
      const v = visitor(page, true)
      await v.open(fileEntry(name))
      const roll = dice(5300 + name.length)
      const good = await madeWorld(page)
      const cases = Object.entries(UNREADABLE).map(([kind, spoil]) => [kind, spoil(good, roll), false])
      // A world of an earlier map lies under the name of that map.
      cases.push(['the map was changed', good, true])
      // Every way on one page; on the others the changed map and three more, other ones each time.
      const some = name === 'Sandbox' ? 0 : cases.length - 4
      for (let k = 0; k < some; k++) cases.splice(Math.floor(roll(0, cases.length - 1)), 1)
      for (const [kind, text, elsewhere] of cases) {
        const said = `${kind} (SEED=${seed})`
        // As another page would leave it: this one says nothing more when it goes.
        await page.evaluate(
          ([words, away]) => {
            localStorage.clear()
            saveWorld = () => null
            localStorage.setItem(away ? WORLD_KEY.replace(data.revision, '0123456789abcdef') : WORLD_KEY, words)
          },
          [text, elsewhere],
        )
        await page.reload()
        await loaded(page)
        expect(await everything(page), said + ': after opening the page').toContain(text)
        if (name === '3D') await v.press('つくる')
        await expect(page.locator('#instruction'), said).toContainText('消えてはいません。')
        await build(page)
        await build(page)
        expect(await everything(page), said + ': after something was built').toContain(text)
        const now = await v.world()
        await page.reload()
        await loaded(page)
        expect((await v.world()).cells, said + ': what was built since comes back').toEqual(now.cells)
        if (name === '3D') await v.press('つくる')
        await v.press('保存・読みこみ')
        const [download] = await Promise.all([page.waitForEvent('download'), v.press('それをファイルに保存')])
        const file = JSON.parse(await readFile(await download.path(), 'utf8'))
        expect(
          file.names.map(([, words]) => words),
          said + ': in the file',
        ).toContain(text)
        await v.press('それを消す')
        const looks = page.locator('#leftSure button').evaluateAll((all) => all.map((n) => getComputedStyle(n)).map((s) => [s.color, s.backgroundColor])) // prettier-ignore
        for (const [ink, paper] of await looks) expect(ink, said + ': each answer can be read').not.toBe(paper)
        await v.press('やめておく')
        expect(await everything(page), said + ': not let go of').toContain(text)
        await v.press('それを消す')
        await v.press('消す')
        await expect(page.locator('#error'), said).toContainText('消しました')
        // It is not there any more; the one thing left to press there brings it back.
        await expect(page.locator('#leftover button:visible'), said).toHaveText(['消したものをもどす'])
        expect(await everything(page), said + ': let go of').not.toContain(text)
        expect((await v.world()).cells, said + ': and nothing else').toEqual(now.cells)
        await page.reload()
        await loaded(page)
        expect((await v.world()).cells, said + ': and nothing else, after a reload').toEqual(now.cells)
        // Nothing is left, and nothing is said of it.
        await expect(page.locator('#instruction'), said).not.toContainText('消えてはいません。')
        await expect(page.locator('#leftover'), said).toBeHidden()
      }
    })

  test('the view a world was saved with never decides whether it opens', async ({ page }) => {
    test.setTimeout(120_000)
    const v = visitor(page, true)
    await v.open(fileEntry('Build'))
    const roll = dice(5400)
    const good = await madeWorld(page)
    const cells = (await v.world()).cells
    const any = () => roll(-1, 1) * 10 ** roll(0, 9)
    const views = [null, [], 'x', [1, 2, 3], [null, 1, 1, 1, 1], [-16, -16, 40, 0, 1], [1e300, 1e300, 1e300, 1e300, 1e300]] // prettier-ignore
    for (let n = 0; n < 6; n++) views.push([any(), any(), any(), any(), any()])
    for (const view of views) {
      const text = altered(good, (d) => (d.camera = view)),
        said = `${JSON.stringify(view)} (SEED=${seed})`
      await page.evaluate((words) => {
        saveWorld = () => null
        localStorage.setItem(WORLD_KEY, words)
      }, text)
      await page.reload()
      await loaded(page)
      expect((await v.world()).cells, said).toEqual(cells)
      expect(await allowed(page), said + ': the view is where it may be').toBe(true)
      expect(await page.evaluate((words) => readDesign(words).error, JSON.parse(text).design), said).toBeUndefined()
    }
  })

  test('a page that is open is not emptied by a world it cannot read', async ({ page, context }) => {
    const v = visitor(page, true)
    await v.open(fileEntry('Sandbox'))
    const good = await madeWorld(page)
    const now = await v.world()
    const newer = altered(good, (d) => (d.version = 9))
    const second = await context.newPage()
    await visitor(second, true).open(fileEntry('Sandbox'))
    await second.evaluate((text) => localStorage.setItem(WORLD_KEY, text), newer)
    await v.pressAt(...(await v.freePoint(dice(5500))))
    expect(await v.world()).toEqual(now)
    expect(await stored(page), 'and does not write over it for being looked at').toBe(newer)
    await build(page)
    expect(await everything(page), 'nor when something is built').toContain(newer)
    // No room to put it aside: what was there stays there, and the visitor is told.
    await page.evaluate((text) => {
      localStorage.clear()
      localStorage.setItem(WORLD_KEY, text)
      const set = Storage.prototype.setItem
      Storage.prototype.setItem = function (name, value) {
        if (name.includes('.left.')) throw new DOMException('full', 'QuotaExceededError')
        set.call(this, name, value)
      }
    }, newer + ' ')
    await build(page)
    await page.evaluate(() => saveWorld())
    expect(await stored(page)).toBe(newer + ' ')
    await expect(page.locator('#instruction')).toContainText('つづきを残せませんでした')
  })

  test('letting go of what cannot be read leaves what is open: the world, the works and their keys', async ({
    page,
    context,
  }) => {
    test.setTimeout(150_000)
    const { plain } = await samples()
    const v = visitor(page, true)
    // Let go of here, or on the other page; there the world is what this page has too, or nothing.
    for (const [n, where] of ['here', 'there', 'here', 'there'].entries()) {
      await v.open(fileEntry('Sandbox'))
      await page.evaluate(() => localStorage.clear())
      await page.reload()
      await loaded(page)
      const good = await madeWorld(page)
      await page.evaluate((work) => {
        Object.assign(keepWork((ROOM_MEASURES ? savingReadWork(work) : parseWork(work)).work).item, {
          id: 'abcdefgh',
          key: 'its key',
        })
        writeKept()
      }, plain())
      const now = await v.world(),
        said = `let go of ${where}, case ${n}`
      const second = await context.newPage()
      const other = visitor(second, true)
      const newer = altered(good, (d) => (d.version = 9))
      await other.open(fileEntry('Sandbox'))
      await second.evaluate(
        ([world, works]) => {
          localStorage.setItem(WORLD_KEY, world)
          if (works) localStorage.setItem(WORKS_KEY, works)
        },
        [newer, where === 'here' ? '[{"work":' : null],
      )
      if (n > 1) {
        await second.reload()
        await loaded(second)
      }
      // This page has seen that there is something it cannot read.
      await v.pressAt(...(await v.freePoint(dice(5550 + n))))
      const [at, by] = where === 'here' ? [page, v] : [second, other]
      await by.press('保存・読みこみ')
      await by.press('それを消す')
      await by.press('消す')
      await expect(at.locator('#error'), said).toContainText('消しました')
      await at.evaluate(() => $('project').close())
      expect(await everything(page), said).not.toContain(newer)
      // The page goes on, or is left at once.
      if (n !== 2) await v.pressAt(...(await v.freePoint(dice(5560 + n))))
      expect(await v.world(), said).toEqual(now)
      await second.close()
      await page.reload()
      await loaded(page)
      expect((await v.world()).cells, said + ': after a reload').toEqual(now.cells)
      expect(await page.evaluate(() => kept.map(({ id, key }) => [id, key])), said).toEqual([['abcdefgh', 'its key']])
    }
  })

  test('one entry that cannot be read takes no other with it: works, keys, plays', async ({ page }) => {
    test.setTimeout(120_000)
    const { random, work, broken, plain } = await samples()
    const v = visitor(page, true)
    await v.open(fileEntry('Sandbox'))
    const list = () => page.evaluate(() => JSON.parse(localStorage.getItem(WORKS_KEY)))
    for (let n = 0; n < 5; n++) {
      const r = random(seed + 5600 + n),
        said = `case ${n} (SEED=${seed})`
      // Words the rules take: a generated one may have nothing in it that can be seen.
      const right = Array.from({ length: 4 }, (_v, k) => ({ work: { ...work(r), title: '作品' + k, author: 'みなと', note: '' }, id: 'id' + k, key: 'key' + k, from: null, plays: [], asked: false, back: false })) // prettier-ignore
      // A work of a newer page, one that is damaged, and a play that is.
      const wrong = [
        { work: { ...work(r), version: 9 }, id: 'newer', key: 'its key', plays: [] },
        { work: { ...broken(r, work(r)), rows: r.pick([null, 7, ['<'], [], 'x']) }, id: 'broken', key: 'its key too' },
      ].map((item) => JSON.parse(JSON.stringify(item)))
      const play = { v: 9, n }
      const at = Math.floor(n % right.length)
      right[at].plays = [play]
      const all = [...right, ...wrong].toSorted(() => (r.chance(0.5) ? 1 : -1))
      await page.evaluate((items) => localStorage.setItem(WORKS_KEY, JSON.stringify(items)), all)
      await page.reload()
      await loaded(page)
      await v.press('作品')
      await expect(v.works.locator('.card'), said).toHaveCount(4)
      await expect(v.works, said).toContainText('開けない作品が残っています')
      // The list is written anew by whatever is done.
      expect(await v.readFile(plain({ title: 'あたらしい' }))).toBe('detail')
      await page.evaluate(
        (title) =>
          dropWork(
            kept.find((item) => item.work.title === title),
            'on id' + title.slice(2),
          ),
        '作品' + ((at + 1) % 4),
      )
      const now = await list()
      for (const item of wrong) expect(now, said).toContainEqual(item)
      expect(now.filter((item) => item.key).length, said + ': the keys').toBe(5)
      expect(JSON.stringify(now), said + ': the play').toContain(JSON.stringify(play))
      await page.evaluate(() => closeWorks())
    }
    // A list that is damaged as a whole.
    for (const text of ['[{"work":', '{}', '7']) {
      await page.evaluate((words) => {
        localStorage.clear()
        localStorage.setItem(WORKS_KEY, words)
      }, text)
      await page.reload()
      await loaded(page)
      expect(await v.readFile(plain())).toBe('detail')
      expect(await list()).toHaveLength(1)
      expect(await everything(page)).toContain(text)
    }
  })

  test('one step of the history that cannot be read leaves the newer ones', async ({ page }) => {
    const v = visitor(page, true)
    await v.open(fileEntry('Sandbox'))
    const roll = dice(5700)
    for (let n = 0; n < 6; n++) {
      await page.evaluate(() => {
        localStorage.clear()
        replaceDraft(new Map())
        past.length = future.length = 0
      })
      const good = await madeWorld(page, 7)
      const at = Math.floor(roll(0, 7)),
        said = `step ${at} of 7 (SEED=${seed})`
      await page.evaluate(
        (text) => {
          saveWorld = () => null
          localStorage.setItem(WORLD_KEY, text)
        },
        altered(good, (_d, world) => (world.past[at] = n % 2 ? { diff: 7 } : null)),
      )
      const cells = await page.evaluate(() =>
        ROOM_MEASURES ? [...roomPlan().byCell.keys()].toSorted((a, b) => a - b) : [...draft],
      )
      await page.reload()
      await loaded(page)
      expect(
        await page.evaluate(() =>
          ROOM_MEASURES ? [...roomPlan().byCell.keys()].toSorted((a, b) => a - b) : [...draft],
        ),
        said,
      ).toEqual(cells)
      expect(await page.evaluate(() => past.length), said).toBe(6 - at)
      await page.evaluate(() => {
        while (past.length) historyStep(true)
      })
      expect(
        await page.evaluate(() =>
          ROOM_MEASURES ? [...roomPlan().byCell.keys()].toSorted((a, b) => a - b) : [...draft],
        ),
        said + ': each step that is left can be taken',
      ).toEqual(cells.slice(0, at + 1))
    }
  })
})
