// What a world's file promises beyond one save: what opens here opens again, the file is made of the world as it is
// at the press, and the names go with the world. Run in Chrome and in WebKit (world-file-keep*.spec.cjs).
const { test, expect } = require('@playwright/test')
const { seed, fileEntry, visitor, fillStorage } = require('./studio-kit.cjs')
const { worldTools } = require('./world-file-worlds.cjs')

const ONE_SENTENCE = /^[^。]+（いまの世界はそのままです）。$/
const STALE = 'ほかの画面で、この世界が変わりました'

async function openProject(page, v) {
  await v.press('保存・読みこみ')
  await expect(page.locator('#project')).toBeVisible()
}
const shut = (page) => page.evaluate(() => $('project').close())
// The files are taken from the page itself, and no share sheet of the machine opens.
const takeFiles = (page) =>
  page.evaluate(() => {
    Object.defineProperty(navigator, 'canShare', { configurable: true, value: undefined })
    window.handed = []
    saveFile = (text, name) => window.handed.push({ text, name })
  })
const taken = async (page, what) => {
  await expect.poll(() => page.evaluate(() => window.handed.length), what).toBe(1)
  return page.evaluate(() => window.handed.pop().text)
}
// One step back at once, though the page has just followed another one.
const stepBack = (page) =>
  page.evaluate(() => {
    pressFollowed = false
    historyStep(true)
    future.length = 0
    saveWorld()
  })
// What one page wrote reaches the storage of another one a moment later.
async function arrived(page, from) {
  const kept = (at) => at.evaluate(() => localStorage.getItem(WORLD_KEY))
  const text = await kept(from)
  await expect.poll(() => kept(page)).toBe(text)
}
async function follow(page, from) {
  await arrived(page, from)
  await page.evaluate(() => {
    followWorld()
    render()
  })
}
// Another page of the same visitor. It reads what the device keeps as a page that opens does.
async function secondPage(context, touch) {
  const page = await context.newPage()
  const v = visitor(page, touch)
  await v.open(fileEntry('Sandbox'))
  return [page, v]
}
const names = (page) => page.evaluate(() => [worldNames.title, worldNames.author])
// The world with its names, in an order of its own.
const whole = (page) =>
  page.evaluate(() => {
    const rows = (map) => [...map].toSorted((a, b) => a[0] - b[0])
    return JSON.stringify([rows(draft), rows(raised), worldNames, ROOM_MEASURES ? worldBuildings : []])
  })
const paint = (page, x, z, ground, thing = 0) =>
  page.evaluate(
    ([a, b, g, o]) => {
      const i = cell(a, b),
        was = draft.get(i)
      setCell(i, addItem(g, o))
      commit(new Map([[i, was]]))
      saveWorld()
    },
    [x, z, ground, thing],
  )
const nameIt = async (page, v, title, author) => {
  await openProject(page, v)
  await page.locator('#mapTitle').fill(title)
  await page.locator('#mapAuthor').fill(author)
  await shut(page)
  await page.evaluate(() => saveWorld())
}
const friendsMap = (page) =>
  page.evaluate(() =>
    JSON.stringify({
      format: 'goccha.map',
      version: 1,
      title: 'けんの島',
      author: 'けん',
      land: { seed: data.seed, fingerprint: data.land.fingerprint },
      ground: [[700, 700, 'stone']],
    }),
  )
const readText = async (page, text) => {
  await page.locator('#import').setInputFiles({
    name: 'map.json',
    mimeType: 'application/json',
    buffer: Buffer.from(text),
  })
}
// An inn, as a finger puts it down on level ground.
const buildInn = (page) =>
  page.evaluate(() => {
    for (let z = 720; z < 790; z++)
      for (let x = 720; x < 790; x++)
        if (innPlan(cell(x, z))) {
          placeInn(cell(x, z))
          saveWorld()
          return worldHasRooms()
        }
    return false
  })

function keepTests({ files, touch }) {
  for (const part of [0, 1])
    test(`any file at all (${part + 1}): one sentence and the world as it was, or a world that is the same when it is opened again`, async ({
      page,
      context,
    }) => {
      const first = seed + part * 1000

      test.setTimeout(300_000)
      const v = visitor(page, touch)
      await v.open(fileEntry('Sandbox'))
      await page.evaluate(worldTools)
      await page.evaluate(() => {
        worlds.draw(3)
        past.length = future.length = 0
        worldNames = { title: 'わたしの道', author: 'みなと' }
        commit(new Map([[cell(700, 720), (setCell(cell(700, 720), 5), undefined)]]))
        saveWorld()
      })
      const mine = await whole(page)
      const [second] = await secondPage(context, touch)
      await second.evaluate(worldTools)
      const seen = { opened: 0, refused: 0 }
      for (let n = first; n < first + files; n++) {
        const got = await page.evaluate((k) => {
          const f = worlds.file(k)
          const before = worldText()
          const said = worlds.read(f.text)
          const still = worldText() === before
          saveWorld()
          return { ...f, said, still, rows: null, missing: said ? [] : worlds.missing(f.rows), shown: worlds.shown() }
        }, n)
        const told = `file ${n}: ${got.kind}, ${got.near}, ${got.hurt} (SEED=${seed}) ${got.text.slice(0, 400)}`
        if (got.limit !== undefined) expect(got.said !== '', told).toBe(got.limit === 1)
        if (got.said) {
          seen.refused++
          expect(got.said, told).toMatch(ONE_SENTENCE)
          expect(got.still, told).toBe(true)
          continue
        }
        seen.opened++
        expect(got.hurt, told).toBe(null)
        expect(got.missing, told).toEqual([])
        const now = await whole(page)
        await follow(second, page)
        const again = await second.evaluate(() => ({ shown: worlds.shown(), shut: worldShut, past: past.length }))
        expect(again, told).toEqual({ shown: got.shown, shut: null, past: 2 })
        expect(await whole(second), told).toBe(now)
        // And the world from before is one step away on the page that opened it later, and goes over to this one.
        await stepBack(second)
        expect(await whole(second), told).toBe(mine)
        await follow(page, second)
        expect(await whole(page), told).toBe(mine)
      }
      expect(seen.opened, `files that open (SEED=${seed})`).toBeGreaterThan(files / 10)
      expect(seen.refused, `files that do not (SEED=${seed})`).toBeGreaterThan(files / 10)
      // Not only the second page: this one too, when it is opened anew with a file it read.
      let n = first
      while (await page.evaluate((k) => worlds.read(worlds.file(k).text), n)) n++
      await page.evaluate(() => saveWorld())
      const last = await whole(page)
      await page.reload()
      await expect(page.locator('#load')).toBeHidden()
      expect(await whole(page), `file ${n} after a reload`).toBe(last)
    })

  test('ground raised beside every stepping stone of the land, as the game takes it, opens and opens again', async ({
    page,
    context,
  }) => {
    const v = visitor(page, touch)
    await v.open(fileEntry('Sandbox'))
    const [second] = await secondPage(context, touch)
    const heights = await page.evaluate(() => {
      const near = new Set([...fixed].flatMap(([i, kind]) => (kind === 'Stones' ? corners(i) : [])))
      return [...near].filter((j) => !protectedCorner(j)).map((j) => cornerPos(j).concat(baseHeights[j] + 1))
    })
    expect(heights.length).toBeGreaterThan(20)
    await openProject(page, v)
    await readText(page, JSON.stringify({ ...JSON.parse(await friendsMap(page)), heights }))
    await expect(page.locator('#project')).toBeHidden()
    await page.evaluate(() => saveWorld())
    const now = await whole(page)
    expect(await page.evaluate(() => raised.size)).toBe(heights.length)
    await follow(second, page)
    expect(await whole(second)).toBe(now)
    await page.reload()
    await expect(page.locator('#load')).toBeHidden()
    expect(await whole(page)).toBe(now)
  })

  test('a map in which nobody can start or stand opens all the same, and says so when it is to be saved', async ({
    page,
  }) => {
    const v = visitor(page, touch)
    await v.open(fileEntry('Sandbox'))
    // The land's data, not the page's list of what its tools leave free.
    const places = await page.evaluate(() => {
      const camps = data.land.sites.filter(({ duty, door }) => duty === 'stand' && !fixed.has(cell(...door)))
      return [
        ['出発する場所に', data.land.start],
        ['石がうまっています', data.land.goods[0]],
        ...camps.map(({ door }) => ['ゲームで使う場所', door]),
      ]
    })
    expect(places.length).toBeGreaterThan(3)
    for (const [words, [x, z]] of places.slice(0, 6)) {
      await openProject(page, v)
      await readText(page, JSON.stringify({ ...JSON.parse(await friendsMap(page)), ground: [[x, z, 'water']] }))
      await expect(page.locator('#project'), `${words} ${x},${z}`).toBeHidden()
      await openProject(page, v)
      await expect(page.locator('#mapRefusalText'), `${x},${z}`).toContainText(words)
      await expect(page.locator('#save')).toBeDisabled()
      await expect(page.locator('#saveStudio')).toBeEnabled()
      await shut(page)
      // No tool of the page does it.
      expect(await page.evaluate(([a, b]) => allowed(cell(a, b), 3), [x, z])).toBe(false)
    }
    // One that is too steep there can be put right with the tools, one step of the way after the other.
    await page.evaluate(worldTools)
    for (const [, [x, z]] of places.slice(0, 6)) {
      const got = await page.evaluate(
        ([map, a, b]) => {
          const i = cell(a, b),
            j = corner(a, b),
            steep = () => evaluateWorldForDialog().refusals.length > 0
          if (protectedCorner(j)) return null
          const heights = [[a, b, baseHeights[j] > 9 ? baseHeights[j] - 5 : baseHeights[j] + 5]]
          const load = () => {
            worlds.clear()
            return worlds.read(JSON.stringify({ ...JSON.parse(map), heights }))
          }
          const said = load(),
            before = steep()
          worlds.line('level', [a, b], 0, '1')
          const flat = flatness(i)
          load()
          for (let n = 0; n < 3; n++) worlds.line('eraser', [a, b], 0, '1')
          return { said, before, flat, after: steep() }
        },
        [await friendsMap(page), x, z],
      )
      if (got) expect(got, `${x},${z}`).toEqual({ said: '', before: true, flat: 0, after: false })
    }
  })

  test('stepping stones over water may lie where the game needs a place, and go again with their water', async ({
    page,
  }) => {
    const v = visitor(page, touch)
    await v.open(fileEntry('Sandbox'))
    await page.evaluate(worldTools)
    const got = await page.evaluate(() => {
      const camps = data.land.sites.filter((s) => s.duty === 'stand').map((s) => s.door)
      const places = [data.land.start, ...data.land.goods, ...camps.filter((_, n) => n % 4 === 0)]
      const wrong = []
      let laid = 0
      for (const at of places) {
        const i = cell(...at)
        if (locked(i)) continue
        worlds.clear()
        worlds.line('stones', at, 0, '1')
        const stood = draft.get(i) === addItem(3, STONES)
        const refused = evaluateWorldForDialog().refusals.map(({ reason }) => reason)
        // Water alone is still not for any tool there.
        worlds.line('water', at, 0, '1')
        const kept = draft.get(i) === addItem(3, STONES)
        worlds.line('eraser', at, 0, '1')
        if (!stood || !kept || refused.length || draft.size) wrong.push([at, stood, kept, refused, [...draft]])
        laid += 1
      }
      worlds.clear()
      return { laid, wrong }
    })
    expect(got.wrong).toEqual([])
    expect(got.laid).toBeGreaterThan(50)
  })

  test('a title alone, and an author alone, is kept on the device', async ({ page }) => {
    const v = visitor(page, touch)
    await v.open(fileEntry('Sandbox'))
    for (const [title, author] of [
      ['みなとの道', ''],
      ['', 'みなと'],
      ['', ''],
    ]) {
      await nameIt(page, v, title, author)
      expect((await v.world()).cells).toEqual([])
      await page.reload()
      await expect(page.locator('#load')).toBeHidden()
      expect(await names(page)).toEqual([title, author])
    }
  })

  test('a kept world whose names have signs no game takes is not opened, and is not lost', async ({ page }) => {
    const v = visitor(page, touch)
    await v.open(fileEntry('Sandbox'))
    await paint(page, 750, 750, 5)
    for (const [field, sign] of [
      ['title', '\u202e'],
      ['author', '\u2066'],
      ['title', '\u0007'],
      ['author', '\n'],
      ['title', '\ud800'],
    ]) {
      const said = `${field} with ${JSON.stringify(sign)}`
      const text = await page.evaluate(
        ([name, bad]) => {
          const kept = JSON.parse(worldText())
          kept.design = JSON.stringify({
            ...JSON.parse(kept.design),
            title: '',
            author: '',
            [name]: 'みな' + bad + 'と',
          })
          // The page that is left writes nothing more over it.
          saveWorld = () => null
          localStorage.clear()
          localStorage.setItem(WORLD_KEY, JSON.stringify(kept))
          return localStorage.getItem(WORLD_KEY)
        },
        [field, sign],
      )
      await page.reload()
      await expect(page.locator('#load')).toBeHidden()
      expect(await names(page), said).toEqual(['', ''])
      expect((await v.world()).cells, said).toEqual([])
      await paint(page, 750, 750, 5)
      await v.saved()
      expect(await page.evaluate(() => Object.values(localStorage)), said).toContain(text)
    }
  })

  test('a tree that was cleared for a building does not come back in the file for the game', async ({ page }) => {
    const v = visitor(page, touch)
    await v.open(fileEntry('Sandbox'))
    // Woods, cleared as the eraser does it, with an inn where trees were.
    const cleared = await page.evaluate(() => {
      const built = (i) => (ROOM_MEASURES ? hasBuildingCell(i) : partAt(i))
      for (let z = 600; z < 900; z += 5)
        for (let x = 600; x < 900; x += 5) {
          const wood = []
          for (let b = z - 9; b <= z + 9; b++) for (let a = x - 9; a <= x + 9; a++) if (trees[cell(a, b)] && !locked(cell(a, b))) wood.push(cell(a, b)) // prettier-ignore
          if (wood.length < 12) continue
          for (const i of wood) setCell(i, baseCells[i])
          commit(new Map(wood.map((i) => [i, undefined])))
          if (innPlan(cell(x, z))) {
            placeInn(cell(x, z))
            if (wood.filter(built).length > 2) return { all: wood.map(pos), under: wood.filter(built).map(pos) }
            historyStep(true)
          }
          historyStep(true)
        }
      return null
    })
    expect(cleared, 'an inn fits where trees were').not.toBeNull()
    await openProject(page, v)
    await takeFiles(page)
    await v.hit(page.locator('#save'))
    const file = JSON.parse(await taken(page))
    const now = new Map(file.standing.map(([x, z, thing]) => [`${x},${z}`, thing]))
    expect(
      cleared.under.filter((at) => now.get(at.join()) !== 'none'),
      'under the inn',
    ).toEqual([])
    expect(
      cleared.all.filter((at) => now.get(at.join()) !== 'none'),
      'beside it',
    ).toEqual([])
  })

  test('a place that cannot be walked to any more is told by its name, and the file is handed over all the same', async ({
    page,
  }) => {
    const v = visitor(page, touch)
    await v.open(fileEntry('Sandbox'))
    await openProject(page, v)
    await expect(page.locator('#mapNotice')).toBeHidden()
    await shut(page)
    for (const [kind, words] of [
      ['ruins', '遺跡（いせき）'],
      ['watchtower', '見張り塔（みはりとう）'],
      ['abandoned_mine', '廃鉱（はいこう）'],
    ]) {
      // The nearest ring of water round its door that lies all the way, but where something stands or flows already.
      const ringed = await page.evaluate((name) => {
        const { door: [x, z] } = data.land.sites.find((s) => s.duty === 'tell' && s.kind.endsWith(name)) // prettier-ignore
        for (let r = 1; r < 12; r++) {
          const ring = []
          for (let b = z - r; b <= z + r; b++) for (let a = x - r; a <= x + r; a++) if (max(abs(a - x), abs(b - z)) === r) ring.push(cell(a, b)) // prettier-ignore
          const closed = (i) =>
            (locked(i) && fixed.get(i) !== 'Entrance') || (baseCells[i] === 3 && fixed.get(i) !== 'Stones')
          const open = ring.filter((i) => !closed(i))
          if (!open.every((i) => allowed(i, 3))) continue
          for (const i of open) setCell(i, 3)
          commit(new Map(open.map((i) => [i, undefined])))
          return true
        }
        return false
      }, kind)
      expect(ringed, kind).toBe(true)
      await openProject(page, v)
      await expect(page.locator('#mapNotice'), kind).toBeVisible()
      await expect(page.locator('#mapNoticeText'), kind).toHaveText(
        words + 'へは歩いて行けなくなっています。このままでもゲームで遊べます。',
      )
      await expect(page.locator('#mapRefusal'), kind).toBeHidden()
      await takeFiles(page)
      await v.hit(page.locator('#save'))
      expect(JSON.parse(await taken(page)).ground.length, kind).toBeGreaterThan(3)
      await shut(page)
      await page.evaluate(() => historyStep(true))
    }
  })

  test('the file is of the world at the press: what another page changed meanwhile is told first', async ({
    page,
    context,
  }) => {
    test.setTimeout(90_000)
    const v = visitor(page, touch)
    await v.open(fileEntry('Sandbox'))
    await takeFiles(page)
    const [second] = await secondPage(context, touch)
    await paint(page, 750, 750, 5)
    await follow(second, page)
    const start = await page.evaluate(() => data.land.start)
    // Every thing the dialog says of a world: a building in it, a reason against the game, its names, and each back.
    const changes = [
      ['a building', () => buildInn(second), () => expect(page.locator('#mapRooms')).toBeVisible()],
      ['no building', () => stepBack(second), () => expect(page.locator('#mapRooms')).toBeHidden()],
      ['a refusal', () => paint(second, ...start, 3), () => expect(page.locator('#mapRefusal')).toBeVisible()],
      ['no refusal', () => stepBack(second), () => expect(page.locator('#mapRefusal')).toBeHidden()],
      [
        'a name',
        () => second.evaluate(() => ((worldNames = { title: '橋の村', author: '' }), saveWorld())),
        () => expect(page.locator('#mapTitle')).toHaveValue('橋の村'),
      ],
    ]
    for (const [what, change, told] of changes) {
      await openProject(page, v)
      await change()
      await arrived(page, second)
      // The button that hands something over now, whichever it is.
      const button = page.locator((await page.locator('#save').isEnabled()) ? '#save' : '#saveStudio')
      await v.hit(button)
      await expect(page.locator('#error'), what).toContainText(STALE)
      expect(await page.evaluate(() => window.handed), what + ': nothing is handed over').toEqual([])
      await told()
      const open = page.locator((await page.locator('#save').isEnabled()) ? '#save' : '#saveStudio')
      await v.hit(open)
      const file = await taken(page, what)
      expect(await page.evaluate((text) => readDesign(text).error, file), what).toBeUndefined()
      await shut(page)
    }
    // Also while this page shows the first map, where the other's world waits until it is left.
    await page.evaluate(() => compare(true))
    await openProject(page, v)
    expect(await buildInn(second)).toBe(true)
    await arrived(page, second)
    await v.hit(page.locator('#save'))
    await expect(page.locator('#error')).toContainText(STALE)
    await expect(page.locator('#mapRooms')).toBeVisible()
    expect(await page.evaluate(() => window.handed)).toEqual([])
    await shut(page)
    await stepBack(second)
    await follow(page, second)
    // A change the dialog says nothing of needs no second press, and is in the file.
    await openProject(page, v)
    await paint(second, 752, 752, 1)
    await arrived(page, second)
    await v.hit(page.locator('#save'))
    expect(JSON.parse(await taken(page)).ground).toContainEqual([752, 752, 'road'])
  })

  test('title and author go with their world: back and forward, after a reload, on another page, in the studio file', async ({
    page,
    context,
  }) => {
    test.setTimeout(90_000)
    const v = visitor(page, touch)
    await v.open(fileEntry('Sandbox'))
    await paint(page, 750, 750, 5)
    await nameIt(page, v, 'わたしの道', 'みなと')
    const [second, w] = await secondPage(context, touch)
    expect(await names(second)).toEqual(['わたしの道', 'みなと'])
    const go = async (at, by, button) => {
      await by.press(button)
      await at.evaluate(() => saveWorld())
    }
    await openProject(page, v)
    await readText(page, await friendsMap(page))
    await expect(page.locator('#project')).toBeHidden()
    await page.evaluate(() => saveWorld())
    expect(await names(page)).toEqual(['けんの島', 'けん'])
    await follow(second, page)
    expect(await names(second)).toEqual(['けんの島', 'けん'])
    // A name typed over the friend's comes back with going forward.
    await nameIt(page, v, 'けんとみなとの島', 'けん')
    await go(page, v, '1つもどす')
    expect(await names(page)).toEqual(['わたしの道', 'みなと'])
    await go(page, v, '1つすすめる')
    expect(await names(page)).toEqual(['けんとみなとの島', 'けん'])
    await page.reload()
    await expect(page.locator('#load')).toBeHidden()
    expect(await names(page)).toEqual(['けんとみなとの島', 'けん'])
    await go(page, v, '1つもどす')
    expect(await names(page)).toEqual(['わたしの道', 'みなと'])
    await follow(second, page)
    expect(await names(second)).toEqual(['わたしの道', 'みなと'])
    await go(second, w, '1つすすめる')
    expect(await names(second)).toEqual(['けんとみなとの島', 'けん'])
    // A name that is being written is a change like any other: another page's world does not take its place.
    const typed = await second.evaluate(() => {
      const other = JSON.parse(worldText())
      other.design = JSON.stringify({ ...JSON.parse(other.design), title: 'ほかの画面の名前' })
      openWorldFileDialog()
      $('mapTitle').value = 'いま書いた名前'
      $('mapTitle').oninput({ target: $('mapTitle') })
      localStorage.setItem(WORLD_KEY, JSON.stringify(other))
      followWorld()
      $('project').close()
      return worldNames.title
    })
    expect(typed).toBe('いま書いた名前')
    // In the file to go on with, also when only the names are there, and one that is too long for the game.
    const long = '長'.repeat(61)
    await nameIt(second, w, long, 'みなと')
    await openProject(second, w)
    await takeFiles(second)
    await w.hit(second.locator('#saveStudio'))
    const file = await taken(second)
    await shut(second)
    await second.evaluate(() => {
      replaceDraft(new Map())
      past.length = future.length = 0
    })
    expect(await names(second)).toEqual(['', ''])
    await openProject(second, w)
    await readText(second, file)
    await expect(second.locator('#project')).toBeHidden()
    expect(await names(second)).toEqual([long, 'みなと'])
  })

  test('small promises: the same map again, a second press, a browser that cannot share, more to put right', async ({
    page,
  }) => {
    test.setTimeout(90_000)
    await page.addInitScript(() => {
      window.shares = []
      window.mayShare = true
      const match = window.matchMedia.bind(window)
      window.matchMedia = (query) => (query === '(pointer:coarse)' ? { matches: true } : match(query))
      const own = (name, value) => Object.defineProperty(navigator, name, { configurable: true, value })
      own('canShare', () => window.mayShare)
      own('share', () => new Promise((done, fail) => window.shares.push({ done, fail })))
    })
    const v = visitor(page, touch)
    await v.open(fileEntry('Sandbox'))
    await page.evaluate(() => {
      saveFile = (text) => (window.handed ??= []).push(text)
    })
    const counts = () => page.evaluate(() => [window.shares.length, window.handed?.length ?? 0])

    // The map that is open already is no step, and no advice to go back takes away the last one that was.
    await openProject(page, v)
    await readText(page, await friendsMap(page))
    await expect(page.locator('#project')).toBeHidden()
    await expect(page.locator('#instruction')).toContainText('1つもどす')
    const steps = await page.evaluate(() => past.length)
    await openProject(page, v)
    await readText(page, await friendsMap(page))
    await expect(page.locator('#project')).toBeHidden()
    await expect(page.locator('#instruction')).toContainText('いまの世界と同じ')
    await expect(page.locator('#instruction')).not.toContainText('1つもどす')
    expect(await page.evaluate(() => past.length)).toBe(steps)

    // While the share sheet is open the button does nothing; after it, it does again.
    await openProject(page, v)
    await v.hit(page.locator('#save'))
    await expect.poll(counts).toEqual([1, 0])
    await page.evaluate(() => $('save').onclick())
    expect(await counts()).toEqual([1, 0])
    await page.evaluate(() => window.shares[0].fail(new DOMException('closed', 'AbortError')))
    await v.hit(page.locator('#save'))
    await expect.poll(counts).toEqual([2, 0])
    await page.evaluate(() => window.shares[1].done())
    // A browser that says it cannot share a file is not asked to.
    await page.evaluate(() => (window.mayShare = false))
    await v.hit(page.locator('#save'))
    await expect.poll(counts).toEqual([2, 1])
    await shut(page)

    // One place to put right, and then two that lie apart.
    const [start, goods] = await page.evaluate(() => [data.land.start, data.land.goods[0]])
    await paint(page, ...start, 3)
    await openProject(page, v)
    await expect(page.locator('#mapRefusalText')).toContainText('出発する場所')
    await expect(page.locator('#mapRefusalText')).not.toContainText('ほかにも')
    await shut(page)
    await paint(page, ...goods, 3)
    await page.evaluate(() => {
      draft.set(cell(600, 700), addItem(6, 0)) // a cartway where the land has none, which no tool paints
      commit(new Map([[cell(600, 700), undefined]]))
    })
    await openProject(page, v)
    await expect(page.locator('#mapRefusalText')).toContainText('なおす所は、ほかにもあります。')
    await shut(page)
  })

  test('words a child may not read come with their reading, and a field nobody knows is never dropped', async ({
    page,
  }) => {
    const v = visitor(page, touch)
    await v.open(fileEntry('Sandbox'))
    const said = await page.evaluate(() => [...Object.values(REFUSAL_WORDS), ...Object.values(CUT_OFF_WORDS)])
    for (const word of ['墓所', '野営地', '集落', '廃鉱', '遺跡', '漁村', '見張り塔']) {
      const holds = said.filter((line) => line.includes(word))
      expect(holds.length, word).toBeGreaterThan(0)
      for (const line of holds) expect(line).toMatch(new RegExp(word + '（[ぁ-ん]+）'))
    }
    // Written by a page of the studio, and with one thing more than this one knows.
    await paint(page, 750, 750, 5)
    const file = await page.evaluate(() => ({ format: STUDIO_FORMAT, ...JSON.parse(design()) }))
    const before = await whole(page)
    await openProject(page, v)
    for (const more of ['route', 'constructor', ...(await page.evaluate(() => (ROOM_MEASURES ? [] : ['buildings'])))]) {
      await page.evaluate(() => ($('error').textContent = ''))
      await readText(page, JSON.stringify({ ...file, [more]: [] }))
      await expect(page.locator('#error'), more).toHaveText(ONE_SENTENCE)
      expect(await whole(page), more).toBe(before)
    }
  })

  test('the dialog says whether the world is kept here, also when the device is full', async ({ page }) => {
    test.setTimeout(90_000)
    const v = visitor(page, touch)
    await v.open(fileEntry('Sandbox'))
    await paint(page, 750, 750, 5)
    await openProject(page, v)
    await expect(page.locator('#keeps')).toContainText('自動で残ります')
    await shut(page)
    const empty = await fillStorage(page)
    await page.evaluate(() => {
      const changes = new Map()
      for (let x = 600; x < 700; x++)
        for (let z = 640; z < 660; z++) {
          const i = cell(x, z)
          if (!allowed(i, 1)) continue
          changes.set(i, undefined)
          setCell(i, 1)
        }
      commit(changes)
      saveWorld()
    })
    await openProject(page, v)
    await expect(page.locator('#keeps')).toContainText('残せていません')
    await expect(page.locator('#keeps')).not.toContainText('自動で残ります')
    // A name typed there is in the world all the same, and not gone with the dialog.
    await page.locator('#mapTitle').fill('みなとの道')
    await shut(page)
    await openProject(page, v)
    await expect(page.locator('#mapTitle')).toHaveValue('みなとの道')
    await shut(page)
    await empty()
    await page.evaluate(() => saveWorld())
    await openProject(page, v)
    await expect(page.locator('#keeps')).toContainText('自動で残ります')
  })

  test('while the dialog is open it says as soon as the world is not kept any more, and when it is again', async ({
    page,
  }) => {
    test.setTimeout(90_000)
    const v = visitor(page, touch)
    await v.open(fileEntry('Sandbox'))
    await paint(page, 750, 750, 5)
    await page.evaluate(() => saveWorld())
    const empty = await fillStorage(page)
    await openProject(page, v)
    await expect(page.locator('#keeps')).toHaveText('つづきはこの端末に自動で残ります。')
    await page.locator('#mapTitle').fill('道'.repeat(200))
    await expect(page.locator('#keeps')).toHaveText(
      'いまは、つづきをこの端末に残せていません。ページを閉じる前に、ファイルに保存してください。',
    )
    await empty()
    await page.locator('#mapTitle').fill('みなとの道')
    await expect(page.locator('#keeps')).toHaveText('つづきはこの端末に自動で残ります。')
    await page.reload()
    await expect(page.locator('#load')).toBeHidden()
    expect(await names(page)).toEqual(['みなとの道', ''])
  })

  test('the question before all goes names the title and the author, where there is one', async ({ page }) => {
    const v = visitor(page, touch)
    await v.open(fileEntry('Sandbox'))
    await paint(page, 750, 750, 5)
    await openProject(page, v)
    const asked = page.locator('#resetSure')
    for (const [title, author, words] of [
      ['', '', ''],
      ['みなとの道', '', '地図の名前も、'],
      ['', 'みなと', '作者も、'],
      ['みなとの道', 'みなと', '地図の名前も、作者も、'],
    ]) {
      // A question that is there while a name is typed says another thing than what would go: it is asked anew.
      await page.locator('#mapTitle').fill(title)
      await page.locator('#mapAuthor').fill(author)
      await expect(asked).toBeEmpty()
      await v.hit(page.locator('#reset'))
      await expect(asked).toContainText(
        'つくった建物も、地面も、高さも、' + words + 'ぜんぶ消して、はじめの地図にします。消す？',
      )
    }
    await v.hit(asked.getByRole('button', { name: '消す', exact: true }))
    await expect(page.locator('#project')).toBeHidden()
    expect(await names(page)).toEqual(['', ''])
    await stepBack(page)
    expect(await names(page)).toEqual(['みなとの道', 'みなと'])
  })

  test('what an opened map changed is in sight, wherever the view was', async ({ page }) => {
    const v = visitor(page, touch)
    await v.open(fileEntry('Sandbox'))
    const text = await friendsMap(page)
    for (const [x, z] of [
      [400, 1100],
      [1200, 300],
    ]) {
      await v.lookDownOn(z * 1536 + x)
      await openProject(page, v)
      await readText(page, text)
      await expect(page.locator('#project')).toBeHidden()
      await expect
        .poll(() =>
          page.evaluate(() => {
            const [u, w] = centerOf(cell(700, 700))
            return document.elementFromPoint(u, w)?.id
          }),
        )
        .toBe('gl')
      await page.evaluate(() => {
        replaceDraft(new Map())
        past.length = 0
      })
    }
  })

  test("the houses of the town stand as the land's data has them: no tool and no file touches one", async ({
    page,
  }) => {
    const v = visitor(page, touch)
    await v.open(fileEntry('Sandbox'))
    await page.evaluate(worldTools)
    const got = await page.evaluate(() => {
      const out = { cells: 0, tools: [], files: [], said: new Set() }
      for (const { at, storeys } of data.buildings) {
        const cells = storeys[0].rows.flatMap((row, z) =>
          [...row].flatMap((mark, x) => (mark === '_' ? [] : [[at[0] + x, at[1] + z]])),
        )
        out.cells += cells.length
        for (const [x, z] of cells) {
          const i = cell(x, z)
          for (let v2 = 0; v2 < 8 * (RUG + 1); v2++) if (allowed(i, v2)) out.tools.push([x, z, v2])
          for (const j of corners(i)) if (!protectedCorner(j)) out.tools.push([x, z, 'corner'])
        }
        const [x, z] = cells[floor(cells.length / 2)]
        const land = { seed: data.seed, fingerprint: data.land.fingerprint }
        for (const rows of [
          { ground: [[x, z, 'stone']] },
          { standing: [[x, z, 'none']] },
          { heights: [[x, z, baseHeights[corner(x, z)] === 20 ? 19 : baseHeights[corner(x, z)] + 1]] },
        ]) {
          const said = worlds.read(JSON.stringify({ format: 'goccha.map', version: 1, land, ...rows }))
          if (!said.startsWith('もとからある建物')) out.files.push([x, z, said])
        }
        if (ROOM_MEASURES) {
          const over = { at: [x - 1, z - 1], use: 'house', storeys: [{ rows: ['####', '#..#', '#..#', '#d##'] }] }
          const said = worlds.read(JSON.stringify({ ...JSON.parse(design()), buildings: [over] }))
          if (!said.startsWith('つくった世界として読めません')) out.files.push([x, z, 'a building', said])
        }
      }
      return { ...out, houses: data.buildings.length }
    })
    expect(got.houses).toBeGreaterThan(5)
    expect(got.cells).toBeGreaterThan(100)
    expect([got.tools, got.files]).toEqual([[], []])
  })
}

// Why a world cannot be handed over is said once more in the strip under the scene, where the place is shown.
function reasonTests() {
  for (const [width, height] of [
    [390, 664],
    [844, 390],
  ])
    test.describe(`a phone of ${width}x${height}`, () => {
      test.use({ viewport: { width, height }, hasTouch: true, isMobile: true })
      test('every reason fits in its strip, and no line begins with what ends a sentence', async ({ page }) => {
        const v = visitor(page, true)
        await v.open(fileEntry('Sandbox'))
        const camp = await page.evaluate(() => data.land.sites.find((s) => s.duty === 'stand').door)
        await paint(page, ...camp, 3)
        await openProject(page, v)
        await expect(page.locator('#mapRefusalText')).toContainText('野営地（やえいち）')
        const told = await page.locator('#mapRefusalText').textContent()
        await v.hit(page.locator('#mapShowSpot'))
        await expect(page.locator('#project')).toBeHidden()
        await expect(page.locator('#instruction')).toHaveText(told)
        // Browsers of two years ago do not even the lines out.
        const wrongWith = (wrap) =>
          page.evaluate((how) => {
            $('instruction').style.textWrap = how
            const linesOf = (node) => {
              const lines = []
              const texts = document.createTreeWalker(node, NodeFilter.SHOW_TEXT)
              for (let text; (text = texts.nextNode());)
                for (let k = 0; k < text.data.length; k++) {
                  const letter = document.createRange()
                  letter.setStart(text, k)
                  letter.setEnd(text, k + 1)
                  const { top, bottom } = letter.getBoundingClientRect()
                  const line = lines.find((one) => abs(one.top - top) < 4)
                  if (line) line.words += text.data[k]
                  else lines.push({ top, bottom, words: text.data[k] })
                }
              return lines
            }
            const fits = (words) => {
              const { top, bottom } = $('notice').getBoundingClientRect()
              const lines = linesOf($('instruction'))
              return (
                lines.map((line) => line.words).join('') === words &&
                lines.every(
                  (line) => line.top > top - 0.5 && line.bottom < bottom + 0.5 && !/^[。、）」]/.test(line.words),
                )
              )
            }
            const reasons = [
              ...Object.keys(REFUSAL_WORDS).map((reason) => ({ reason })),
              { reason: 'of another kind' },
              { reason: 'name', field: 'title' },
              { reason: 'name', field: 'author' },
            ].map(refusalWords)
            const shown = $('instruction').textContent
            return [shown, ...reasons, ...reasons.map((words) => words + 'なおす所は、ほかにもあります。')].filter(
              (words, k) => {
                if (k) notifyEdit(words)
                drawEditor()
                return !fits(words)
              },
            )
          }, wrap)
        expect(await wrongWith('')).toEqual([])
        expect(await wrongWith('wrap')).toEqual([])
      })
    })
}

module.exports = { keepTests, reasonTests }
