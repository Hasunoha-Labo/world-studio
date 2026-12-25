// What happens later than a press: an answer of the shelf, a word from another page,
// another size. By then the visitor may be anywhere, and in the middle of something. It may say what came
// of it, and opens, closes and changes no screen, takes no focus and no typed word.
const { test, expect } = require('@playwright/test')
const { seed, dice, samples, visitor, fillStorage, fingers } = require('./studio-kit.cjs')
test.use({ channel: 'chrome', actionTimeout: 15_000 })

const SITE = 'https://shelf.test/'
const SCREENS = [[320, 568], [390, 664], [844, 390]] // prettier-ignore
const onScreen = ([width, height]) => ({ viewport: { width, height }, hasTouch: true, isMobile: true })

// A shelf that answers when it is told to: each request waits in `asked`, and `answer` lets the next one go.
async function slowShelf(page) {
  const asked = []
  await page.route(SITE + '**', (route) => {
    const request = route.request(),
      { pathname } = new URL(request.url())
    if (!pathname.startsWith('/api/'))
      return route.fulfill({ contentType: 'text/html; charset=utf-8', path: `${__dirname}/Goccha-Sandbox.html` })
    if (request.method() === 'GET') return route.fulfill({ status: 503, body: '' })
    return new Promise((done) =>
      asked.push({ method: request.method(), body: request.postDataJSON(), go: (how) => done(route.fulfill(how)) }),
    )
  })
  return {
    asked,
    async answer(how) {
      await expect.poll(() => asked.length).toBeGreaterThan(0)
      await asked.shift().go(how)
    },
  }
}
const YES = { status: 201, json: { id: 'newnewne', key: 'new key' } },
  NO = { status: 429, json: { error: 'busy' } },
  LOST = { status: 502, body: 'a page of something in between' }

// Three works, the first of them on the shelf, and a building in the world.
const begin = (page, work) =>
  page.evaluate((w) => {
    if ($('works').open) closeWorks()
    if ($('project').open) $('project').close()
    if (playing) leavePlay()
    asking.clear()
    news.clear()
    gone.clear()
    localStorage.clear()
    if (!editing) setEditing(true)
    openSheet('')
    untold = ''
    readKept()
    for (const title of ['さん', 'に', 'いち']) keepWork(parseWork({ ...w, title }).work)
    Object.assign(kept[0], { id: 'abcdefgh', key: 'its key' })
    writeKept()
    const rows = w.rows,
      cells = new Map()
    rows.forEach((row, r) => [...row].forEach((c, k) => legend[c] && cells.set(cell(735 + k, 735 + r), addItem(0, legend[c]))))
    replaceDraft(cells)
    saveWorld()
    Object.assign(camera, { x: 735 + rows[0].length / 2, z: 735 + rows.length / 2, span: 24 })
  }, work) // prettier-ignore
const pressIn = (page, name) =>
  page.evaluate((text) => {
    const node = [...document.querySelectorAll('#worksBody button')].find((other) => other.textContent === text)
    if (!node) throw Error('no button ' + text)
    node.click()
  }, name)

// The result is closed, which ends the play a moment later.
const closed = async (page) => {
  await page.evaluate(() => closeWorks())
  await page.waitForFunction(() => !playing)
}

// Where a visitor can be by then. Each leaves something that could be lost there.
const PLACES = {
  'writing a work': async (page) => {
    await page.evaluate(() => {
      if (!$('works').open) openWorks()
      makeWork()
    })
    const fields = page.locator('#works input[type=text]')
    await fields.nth(0).fill('ながいだいめい')
    await fields.nth(2).fill('ひとことをていねいに書いた')
    await page.locator('#worksBody').evaluate((node) => (node.scrollTop = 60))
  },
  building: async (page) => {
    await page.evaluate(() => {
      closeWorks()
      setMode('build')
      choosePart(BED)
      openSheet('tools')
    })
  },
  'walking through it': async (page) => {
    await page.evaluate(() => {
      closeWorks()
      setMode('build')
      buildingView('walk')
    })
  },
  'looking at the first map': async (page) => {
    await page.evaluate(() => {
      closeWorks()
      compare(true)
    })
  },
  playing: async (page) => {
    await page.evaluate(() => startPlay(keptSource(kept.find(({ work }) => work.title === 'に'))))
  },
  'asked whether to stop': async (page) => {
    await PLACES.playing(page)
    await page.evaluate(() => askQuit())
  },
  'the result': async (page) => {
    await PLACES.playing(page)
    await page.evaluate(() => quitPlay())
  },
  'a pass phrase': async (page) => {
    await page.evaluate(() => showWorks('post', { source: keptSource(kept.find(({ work }) => work.title === 'に')) }))
    await page.getByLabel('合言葉').fill('あいことば')
  },
  'a question about another work': async (page) => {
    await page.evaluate(() => {
      const item = kept.find(({ work }) => work.title === 'に')
      showWorks('detail', { source: keptSource(item), confirm: 'drop', about: standing(item) })
    })
  },
  'the list': async (page) => {
    await page.evaluate(() => {
      showWorks('list')
      $('worksBody').scrollTop = 40
    })
  },
  'the world’s file': async (page) => {
    await page.evaluate(() => {
      closeWorks()
      $('files').onclick()
      $('project').querySelector('details').open = true
    })
    await page.locator('#json').fill('はりつけた文')
  },
}
// All that belongs to the screen the visitor is on. Not what is said there, nor what is in the lists.
const here = (page) =>
  page.evaluate(() => ({
    dialogs: [...document.querySelectorAll('dialog[open]')].map(({ id }) => id),
    view: onScreen() && [shown.name, shown.source?.work.title, shown.confirm],
    typed: [...document.querySelectorAll('input[type=text]:not([readonly]), textarea')].map(({ value }) => value),
    focus: [document.activeElement.id, document.activeElement.name],
    scrolled: $('worksBody').scrollTop,
    play: playing && [playing.work.title, Boolean(playing.result)],
    hand: [sheet, modeNow(), part, tool, original, Boolean(walker), viewMode],
  })) // prettier-ignore
// The sentence the visitor sees that is not of the screen itself.
const said = (page) =>
  page.evaluate(() =>
    ['worksSay', 'error', 'instruction']
      .map($)
      .filter((node) => node.checkVisibility({ visibilityProperty: true, opacityProperty: true }))
      .filter((node) => !document.querySelector('dialog[open]') || node.closest('dialog[open]'))
      .map((node) => node.textContent)
      .join('|'),
  )

// Where something lies over the line for it, it is said as soon as that is put away.
async function toldThere(v, place, word, name) {
  const { page } = v
  if ((await said(page)).includes(word)) return // beside the list, where there is room for both
  if (place === 'building')
    await page.evaluate(() => {
      choosePart(BED) // which takes away what was said before it
      openSheet('')
    })
  if (place === 'looking at the first map') await page.evaluate(() => compare(false))
  await v.wait(100)
  await expect.poll(() => said(page), name).toContain(word)
}

// What comes later: how it begins, on the work 'いち', and what then happens, with what must be said of it.
const lowering = async (page) => {
  await page.evaluate(() => showWorks('detail', { source: keptSource(kept[0]) }))
  await pressIn(page, '棚からおろす')
  await pressIn(page, 'おろす')
}
const posting = async (page) => {
  await page.evaluate(() => {
    Object.assign(kept[0], { id: null, key: null })
    writeKept()
    showWorks('post', { source: keptSource(kept[0]) })
  })
  await page.getByLabel('合言葉').fill('あいことば')
  await pressIn(page, '棚に出す')
}
const elsewhere = (page, change) =>
  page.evaluate((what) => {
    const list = JSON.parse(localStorage.getItem(WORKS_KEY)),
      old = localStorage.getItem(WORKS_KEY)
    if (what === 'deleted') list.splice(0, 1)
    if (what === 'posted') Object.assign(list[1], { id: 'mnopqrst', key: 'k' })
    if (what === 'added') list.unshift({ ...list[1], work: { ...list[1].work, title: 'よん' } })
    localStorage.setItem(WORKS_KEY, JSON.stringify(list))
    dispatchEvent(new StorageEvent('storage', { key: WORKS_KEY, oldValue: old, newValue: JSON.stringify(list) }))
  }, change)
const LATER = {
  'a work that is taken down': [lowering, (_v, shelf) => shelf.answer({ status: 200, json: {} })],
  'a work that is to be taken down, and no answer': [lowering, (_v, shelf) => shelf.answer(LOST), '「いち」'],
  'a work that is taken': [posting, (_v, shelf) => shelf.answer(YES)],
  'a work that is refused': [posting, (_v, shelf) => shelf.answer(NO), '「いち」'],
  'a work with no answer': [posting, (_v, shelf) => shelf.answer(LOST), '「いち」'],
  'deleted on another page': [() => null, (v) => elsewhere(v.page, 'deleted')],
  'posted on another page': [() => null, (v) => elsewhere(v.page, 'posted')],
  'added on another page': [() => null, (v) => elsewhere(v.page, 'added')],
  'another page’s world': [() => null, (v) =>
    v.page.evaluate(() => {
      const text = JSON.stringify({ design: design(), stamps: [], theirs: [], past: [], future: [], cut: false }).replace('735,735', '735,736'),
        old = localStorage.getItem(WORLD_KEY)
      localStorage.setItem(WORLD_KEY, text)
      dispatchEvent(new StorageEvent('storage', { key: WORLD_KEY, oldValue: old, newValue: text }))
    })],
  'another size': [() => null, async (v) => {
    const { width, height } = v.page.viewportSize(),
      heard = () => expect.poll(() => v.page.evaluate(() => guard.size === sceneSize())).toBe(true)
    await v.page.setViewportSize({ width, height: height - 40 })
    await heard()
    await v.wait(300)
    await v.page.setViewportSize({ width, height })
    await heard()
  }],
  'a link that was copied': [async (page) => {
    await page.evaluate(() => {
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: () => new Promise((done) => (globalThis.copied = done)) } })
      showWorks('detail', { source: keptSource(kept[0]) })
    })
    await pressIn(page, 'コピー')
  }, (v) => v.page.evaluate(() => copied())],
  'a file that was read': [async (page) => {
    await page.evaluate(() => {
      showWorks('list')
      const text = JSON.stringify({ ...kept[0].work, title: 'ファイルの家' })
      readWorkFile({ target: { value: '', files: [{ size: 9, text: () => new Promise((done) => (globalThis.fileRead = () => done(text))) }] } }) // prettier-ignore
    })
  }, (v) => v.page.evaluate(() => fileRead())],
} // prettier-ignore

for (const screen of SCREENS)
  test.describe(`${screen[0]}x${screen[1]}`, () => {
    test.use(onScreen(screen))
    const opened = async (page) => {
      const shelf = await slowShelf(page)
      await page.clock.install()
      const v = visitor(page, true)
      await v.open(SITE, true)
      await page.clock.pauseAt(Date.now() + 60_000)
      return { shelf, v: { ...v, page, wait: (ms) => page.clock.runFor(ms) } }
    }

    for (const [what, [start, later, word]] of Object.entries(LATER))
      test(`${what}: the visitor stays where they are by then`, async ({ page }) => {
        test.setTimeout(120_000)
        const { plain } = await samples()
        const { v, shelf } = await opened(page)
        for (const [place, go] of Object.entries(PLACES)) {
          await begin(page, plain())
          shelf.asked.length = 0
          await start(page)
          await v.wait(300)
          await go(page)
          await v.wait(300)
          const before = await here(page)
          // The screen that waits for it goes on to it, and a question that is not true any more is withdrawn.
          if (what === 'a file that was read' && place === 'the list') continue
          if (what === 'posted on another page' && place === 'a question about another work') before.view[2] = null
          await later(v, shelf)
          await v.wait(300)
          await expect.poll(() => page.evaluate(() => asking.size)).toBe(0)
          await v.wait(300)
          expect(await here(page), `${what}: ${place}`).toEqual(before)
          if (word) await toldThere(v, place, word, `${what}: ${place}`)
        }
      })

    test('a record that is on its way when the walk is left: whether it went is said wherever the visitor is by then', async ({
      page,
    }) => {
      test.setTimeout(240_000)
      const { plain } = await samples()
      const { v, shelf } = await opened(page)
      for (const [k, place] of Object.keys(PLACES).entries())
        for (const [out, own] of [
          ['おわる', true],
          ['もう一度あそぶ', false],
          ['閉じる', k % 2 === 0],
        ]) {
          const [how, word] = [[YES, '歩いた記録を送りました。'], [NO, '歩いた記録を送れませんでした。'], [LOST, '歩いた記録を送れたか、分かりませんでした。']][(k + out.length) % 3] // prettier-ignore
          await begin(page, plain())
          shelf.asked.length = 0
          await page.evaluate((mine) => {
            startPlay(mine ? keptSource(kept[0]) : { work: kept[0].work, id: 'zzzzzzzz', kept: null, played: 0, cleared: 0 })
            playing.misses.push([0, 1, 0, 0])
            quitPlay()
          }, own) // prettier-ignore
          await pressIn(page, '歩いた記録を棚に送る')
          await pressIn(page, '送る')
          if (out === '閉じる') await closed(page)
          else await pressIn(page, out)
          await expect.poll(() => shelf.asked.length, `${out}: it was sent`).toBe(1)
          if (out === 'もう一度あそぶ') await page.evaluate(() => leavePlay())
          await PLACES[place](page)
          await v.wait(300)
          const before = await here(page)
          await shelf.answer(how)
          await v.wait(300)
          const name = `${out}, then ${place}`
          expect(await here(page), name).toEqual(before)
          await toldThere(v, place, word, name)
        }
      // Outside the editor too, where nothing else is said.
      await begin(page, plain())
      await page.evaluate(() => {
        setEditing(false)
        startPlay(keptSource(kept[0]))
        quitPlay()
      })
      await pressIn(page, '歩いた記録を棚に送る')
      await pressIn(page, '送る')
      await closed(page)
      await shelf.answer(NO)
      await v.wait(300)
      await expect(page.locator('#instruction')).toBeInViewport({ ratio: 1 })
      await expect(page.locator('#instruction')).toHaveText('歩いた記録を送れませんでした。')
      await v.wait(900) // it has been read
      await v.pressAt(screen[0] / 2, screen[1] / 2)
      await v.wait(300)
      await expect(page.locator('#instruction')).toBeHidden()
    })

    test('a walk that comes to its end behind the question whether to stop shows its result after the answer', async ({
      page,
    }) => {
      const { plain } = await samples()
      const { v } = await opened(page)
      for (const answer of ['つづける', 'やめる', '閉じる']) {
        await begin(page, plain())
        const steps = await page.evaluate(() => {
          startPlay(keptSource(kept[0]))
          const goal = [...draft.keys()].find((i) => onStage(i) && playing.left.includes(partChar[partAt(i)]))
          playing.left = [partChar[partAt(goal)]]
          playing.roof = false // the furniture is pressed, not the roof over it
          playTap(goal, { pointerType: 'touch' })
          askQuit()
          return playing.plan.length
        })
        expect(steps, 'on the way to the last thing to find').toBeGreaterThan(1)
        await v.wait(steps * 230 + 2000)
        await expect(v.works, 'the question stays').toContainText('ここでやめる？')
        if (answer === '閉じる') await page.evaluate(() => closeWorks())
        else await pressIn(page, answer)
        await expect.poll(async () => {
          await v.wait(100)
          return v.works.textContent()
        }, answer).toContain('クリア！') // prettier-ignore
      }
    })

    test('a walk that goes on after its record was sent says each time that it may be on the shelf already', async ({
      page,
    }) => {
      const { plain } = await samples()
      const { v, shelf } = await opened(page)
      await begin(page, plain())
      await page.evaluate(() => {
        startPlay(keptSource(kept[0]))
        quitPlay()
      })
      const WARNED = /2つになるかもしれません/
      const send = async (how) => {
        await pressIn(page, '歩いた記録を棚に送る')
        await pressIn(page, '送る')
        await shelf.answer(how)
        await v.wait(200)
      }
      const goOn = async () => {
        await pressIn(page, 'つづける')
        await v.wait(1000)
        await page.evaluate(() => askQuit())
        await pressIn(page, 'やめる')
      }
      await send(NO)
      await goOn()
      await expect(v.works, 'after a no it is not there').not.toContainText(WARNED)
      await send(LOST)
      await expect(v.works).toContainText(WARNED)
      for (let n = 0; n < 2; n++) {
        await goOn()
        await expect(v.works, `gone on ${n + 1} times`).toContainText(WARNED)
      }
      await pressIn(page, '歩いた記録を棚に送る')
      await expect(v.works, 'while it is asked').toContainText(WARNED)
      await pressIn(page, '送る')
      await shelf.answer(YES)
      await expect(v.works.getByRole('status')).toContainText('送りました')
      await expect(v.works).not.toContainText(WARNED)
    })

    test('all that was deleted comes back, in any order, each with its key, also when the device is full', async ({
      page,
    }) => {
      test.setTimeout(180_000)
      const { plain } = await samples()
      const { v } = await opened(page)
      const roll = dice(9100 + screen[0])
      const stored = () => page.evaluate(() => JSON.parse(localStorage.getItem(WORKS_KEY)))
      const shownNow = () => page.locator('#works .card').evaluateAll((all) => all.map((node) => [node.querySelector('strong').textContent, node.matches('.gone')])) // prettier-ignore
      for (let n = 0; n < 8; n++) {
        await begin(page, plain())
        const count = 3 + Math.floor(roll(0, 4))
        await page.evaluate(
          ([work, many]) => {
            for (let k = 3; k < many; k++) keepWork(parseWork({ ...work, title: '家' + k }).work)
            for (const [k, item] of kept.entries()) if (k % 2 === 0) Object.assign(item, { id: 'abcdefg' + k, key: 'key ' + k }) // prettier-ignore
            writeKept()
            showWorks('list')
          },
          [plain(), count],
        )
        const all = await stored(),
          titles = all.map(({ work }) => work.title)
        const full = n % 4 === 3
        let free = null
        const away = new Set(),
          done = []
        const name = () => `${done.join(', ')} (SEED=${seed})`
        for (let k = 0; k < 14; k++) {
          const at = Math.floor(roll(0, count)),
            title = titles[at]
          if (full && k === 5) free = await fillStorage(page)
          const back = away.has(title)
          done.push(`${back ? 'back' : 'delete'} ${title}`)
          const card = page.locator('#works .card').nth(at)
          await v.wait(2000)
          await v.hit(card)
          if (!back) {
            await v.wait(2000)
            await v.hit(v.works.getByRole('button', { name: 'この端末から消す', exact: true }))
            await v.wait(2000)
            await v.hit(v.works.getByRole('button', { name: '消す', exact: true }))
          }
          // Without room it says so, and is still there to be brought back.
          if (!back || !(await v.works.textContent()).includes('この端末がいっぱい')) {
            if (back) away.delete(title)
            else away.add(title)
          } else expect(full, name()).toBe(true)
          expect(await shownNow(), name()).toEqual(titles.map((each) => [each, away.has(each)]))
          expect(await stored(), name()).toEqual(all.filter(({ work }) => !away.has(work.title)))
        }
        await free?.()
        for (const title of [...away].toReversed()) {
          await v.wait(2000)
          await v.hit(page.locator('#works .card.gone').filter({ has: page.getByText(title, { exact: true }) }))
        }
        expect(await stored(), name() + ', and all of them back').toEqual(all)
      }
    })

    test('all that could not be opened comes back, however often some of it was let go of', async ({ page }) => {
      test.setTimeout(120_000)
      const { plain } = await samples()
      const { v } = await opened(page)
      const roll = dice(9200 + screen[0])
      const things = () =>
        page.evaluate(() => [
          ...Object.entries(localStorage).filter(([name]) => name !== WORKS_KEY && name !== WORLD_KEY).map(([, text]) => text),
          ...JSON.parse(localStorage.getItem(WORKS_KEY)).map((item) => JSON.stringify(item)),
        ].toSorted()) // prettier-ignore
      for (let n = 0; n < 5; n++) {
        await begin(page, plain())
        const all = new Set(await things())
        for (let k = 0; k < 2 + n; k++) {
          await page.evaluate(
            ([kind, nth]) => {
              if (kind === 0) localStorage.setItem(WORLD_KEY.replace(data.revision, '0123456789abcdef'), 'map ' + nth)
              if (kind === 1) localStorage.setItem(WORKS_KEY + '.left.1', '[{"work":' + nth)
              if (kind === 2) {
                readKept()
                strange = [...strange, { work: { version: 9 }, key: 'key ' + nth }]
                writeKept()
              }
            },
            [Math.floor(roll(0, 3)), k],
          )
          for (const thing of await things()) all.add(thing)
          await page.evaluate(() => $('files').onclick())
          await v.wait(2000)
          await v.hit(page.locator('#leftDrop'))
          await v.wait(2000)
          await v.hit(page.locator('#leftSure .danger'))
          await page.evaluate(() => $('project').close())
        }
        await page.evaluate(() => $('files').onclick())
        await v.wait(2000)
        await v.hit(page.locator('#leftBack'))
        await v.wait(100)
        expect(await things(), `round ${n} (SEED=${seed})`).toEqual([...all].toSorted())
        await expect(page.locator('#leftBack')).toBeHidden()
      }
    })
  })

// A world that another page saved is not followed while the visitor walks, or looks at the first map. Whatever they
// do next, it is there: on this page and on the device.
const NEXT = {
  '1つもどす': () => historyStep(true),
  '1つすすめる': () => historyStep(false),
  中をつくる: () => (compare(false), buildingView('plan')),
  外から見る: () => buildingView('outside'),
  地面: () => (compare(false), setMode('surface')),
  高さ: () => (compare(false), setMode('height')),
  地図を見る: () => setEditing(false),
  宿屋の見本: () => $('sample').click(),
  'a play': () => {
    startPlay(keptSource(kept[1]))
    quitPlay()
    closeWorks()
    if (playing) leavePlay()
  },
  'a work that is put down': () => {
    startPlacing(keptSource(kept[1]))
    putStamp()
  },
}
test('a world of another page that had to wait is taken over by whatever is done next', async ({ page }) => {
  test.setTimeout(120_000)
  const { plain } = await samples()
  const shelf = await slowShelf(page)
  expect(shelf.asked).toEqual([])
  const v = visitor(page, false)
  await page.clock.install()
  await v.open(SITE, true)
  await page.clock.pauseAt(Date.now() + 60_000)
  for (const meanwhile of ['walking through it', 'looking at the first map'])
    for (const [name, next] of Object.entries(NEXT).flatMap((each) => [
      each,
      [each[0] + ', after a flight', each[1]],
    ])) {
      await begin(page, plain())
      await PLACES[meanwhile](page)
      const mark = await page.evaluate(() => {
        const i = cell(735, 760),
          old = localStorage.getItem(WORLD_KEY)
        setCell(i, addItem(0, legend['#'] ?? FLOOR))
        const text = JSON.stringify({ design: design(), stamps: [], theirs: [], past: [], future: [], cut: false })
        setCell(i)
        localStorage.setItem(WORLD_KEY, text)
        dispatchEvent(new StorageEvent('storage', { key: WORLD_KEY, oldValue: old, newValue: text }))
        return i
      })
      expect(await page.evaluate((i) => draft.has(i), mark), 'not yet').toBe(false)
      if (name.endsWith('flight')) await page.evaluate(() => $('goMade').click())
      await page.clock.runFor(2000)
      await page.evaluate(next)
      await page.waitForFunction(() => !playing)
      const there = () =>
        page.evaluate((i) => {
          saveWorld()
          const now = draft.has(i)
          readWorld(localStorage.getItem(WORLD_KEY))
          return [now, draft.has(i)]
        }, mark)
      expect.soft(await there(), `${meanwhile}, then ${name}: [on this page, on the device]`).toEqual([true, true])
    }
})

// Whatever it was that let another page's world in: the page says so, for as long as it takes to read and where it
// can be read, and once.
const AT = {
  'at the map': () => setMode('surface'),
  'with a tool in the hand': () => (setMode('surface'), selectTool('road')),
  building: () => (setMode('build'), choosePart(BED)),
  'walking through it': () => (setMode('build'), buildingView('walk')),
  'looking at the first map': () => compare(true),
  'in the tools': () => openSheet('tools'),
  'in the menu': () => openSheet('menu'),
  'putting a work down': () => startPlacing(keptSource(kept[1])),
  playing: () => startPlay(keptSource(kept[1])),
  'asked whether to stop': () => (startPlay(keptSource(kept[1])), askQuit()),
  'the result': () => (startPlay(keptSource(kept[1])), quitPlay()),
  'the works': () => openWorks(),
  'a work': () => showWorks('detail', { source: keptSource(kept[1]) }),
  'the world’s file': () => $('files').onclick(),
  'outside the editor': () => setEditing(false),
}
for (const [width, height] of [
  [320, 454],
  [390, 664],
  [568, 256],
  [1100, 760],
])
  // prettier-ignore
  test.describe(`another page's world, ${width}x${height}`, () => {
    const touch = width < 1000
    test.use({ viewport: { width, height }, hasTouch: touch, isMobile: touch })
    test('that a world was taken over is said once, and can be read, whatever led to it', async ({ page }) => {
      test.setTimeout(300_000)
      const { plain } = await samples()
      await slowShelf(page)
      const v = visitor(page, touch),
        hand = touch ? await fingers(page) : null
      await page.clock.install()
      await v.open(SITE, true)
      await page.clock.pauseAt(Date.now() + 60_000)
      await page.evaluate((words) => {
        // Nothing here is about how the scene looks.
        for (const kind of ['drawElements', 'drawElementsInstanced']) WebGL2RenderingContext.prototype[kind] = () => null
        window.taken = 0
        const real = readWorld
        readWorld = (text) => {
          window.taken++
          return real(text)
        }
        // Each time it could be read: [from, until] on the page's clock.
        window.stood = []
        let on = false
        // As it is after each picture was drawn.
        const look = () => {
          const line = $('instruction'),
            now = !document.querySelector('dialog[open]') && line.textContent.includes(words) && line.checkVisibility({ visibilityProperty: true, opacityProperty: true }) // prettier-ignore
          if (now && !on) window.stood.push([performance.now(), 0])
          if (now) window.stood.at(-1)[1] = performance.now()
          on = now
        }
        const next = () =>
          requestAnimationFrame(() => {
            setTimeout(look, 1)
            next()
          })
        next()
        window.presses = []
        for (const kind of ['pointerdown', 'keydown']) addEventListener(kind, () => window.presses.push(performance.now()), true) // prettier-ignore
      }, 'ほかの画面で作ったつづきに合わせました')
      const roll = dice(9300 + width + height),
        wait = (ms) => page.clock.runFor(Math.round(ms)),
        ways = new Set()
      // A place to press, of a control or of the scene, wherever that is now.
      const somewhere = () =>
        page.evaluate(
          ([pick, onScene, u, w]) => {
            const root = document.querySelector('dialog[open]') ?? document.querySelector('main')
            const free = (at) => document.elementFromPoint(...at)
            const all = [...root.querySelectorAll('button')].flatMap((node) => {
              if (node.disabled || node.closest('#pins, #links') || /ファイル|歩き方|リンク|コピー/.test(node.textContent)) return []
              const box = node.getBoundingClientRect(),
                at = [box.left + box.width / 2, box.top + box.height / 2]
              return box.width && node.contains(free(at)) ? [[node.getAttribute('aria-label') ?? node.textContent.trim(), at]] : []
            })
            const at = [u * innerWidth, w * innerHeight]
            if (onScene && free(at) === canvas) return ['the scene', at]
            return all[Math.floor(pick * all.length)] ?? ['', at]
          },
          [roll(), roll() < 0.3, roll(), roll()],
        ) // prettier-ignore
      const press = async () => {
        const [label, at] = await somewhere(),
          held = roll(20, 160)
        await (hand ? hand.start([at]) : page.mouse.move(...at).then(() => page.mouse.down()))
        await wait(held)
        await (hand ? hand.end() : page.mouse.up())
        await wait(20)
        return label
      }
      const names = Object.keys(AT)
      for (let n = 0; n < 3 * names.length; n++) {
        const where = names[n % names.length],
          told = roll() < 0.5 || (n >= 2 * names.length && !ways.has(where)),
          trail = [where, told ? 'told of it' : 'finds it out']
        await begin(page, plain())
        await wait(1000)
        await page.evaluate(AT[where])
        // Now and then something else stands on the line already, and has been read.
        if (n % 4 === 1) await page.evaluate(() => tellLater('まえからの文。'))
        await wait(1000)
        await page.evaluate((says) => {
          const old = localStorage.getItem(WORLD_KEY),
            i = cell(735, 760),
            was = draft.get(i)
          // Read again as it was kept, with one more cell: what the scene shows now may be a stage.
          const world = JSON.parse(old),
            made = JSON.parse(world.design)
          made.cells.push([...pos(i), 1, 0])
          const text = JSON.stringify({ ...world, design: JSON.stringify(made), past: [], future: [] })
          if (was !== undefined) throw Error('the place is taken')
          window.taken = 0
          window.stood = []
          window.presses = []
          localStorage.setItem(WORLD_KEY, text)
          if (says) dispatchEvent(new StorageEvent('storage', { key: WORLD_KEY, oldValue: old, newValue: text }))
        }, told)
        const taken = () => page.evaluate(() => window.taken)
        await wait(roll() < 0.5 ? 0 : roll(0, 600))
        for (let k = 0; k < 7; k++) {
          const before = await taken()
          trail.push(await press())
          if (!before && (await taken())) ways.add(where)
          const gap = [0, 60, 300, 500, 1000][Math.floor(roll(0, 5))]
          await wait(gap)
          trail.push(gap)
        }
        // Everything that lies over the line is put away, and one key lets go of what was said last.
        await page.evaluate(() => {
          for (const id of ['works', 'project']) if ($(id).open) $(id).close()
        })
        await wait(50)
        await page.evaluate(() => {
          if (playing) leavePlay()
          compare(false)
          openSheet('')
        })
        await wait(50)
        for (let k = 0; k < 2; k++) {
          await page.keyboard.press('Shift')
          await wait(1000)
        }
        const { times, stood, presses } = await page.evaluate(() => ({ times: window.taken, stood: window.stood, presses: window.presses })) // prettier-ignore
        const all = `${trail.join(' → ')}, seen ${JSON.stringify(stood)} (SEED=${seed})`
        if (!times) continue
        if (told) ways.add(where)
        // Looked at once in a picture, of which one is drawn every 16 ms: a press may be so much nearer to the 800 ms
        // than it seems, and what is there for a single look was not drawn. What is missing in a single look may
        // have been drawn all the time, or not: it counts as read, and may stay for as long as it takes once more.
        const after = (ms, spans) => presses.find((at) => spans.some(([from, until]) => at - from >= ms && at <= until + 20))
        const whole = []
        for (const [from, until] of stood)
          if (from - whole.at(-1)?.[1] < 40) whole.at(-1)[1] = until
          else whole.push([from, until])
        expect(after(780, whole), 'it could be read: ' + all).toBeDefined()
        const read = after(820, stood) ?? Infinity,
          again = stood.filter(([from, until]) => until > read + 40 && until - from > 20)
        if (times === 1) expect(again, `and is not said again after ${read}: ${all}`).toEqual([])
      }
      expect([...ways].toSorted(), 'where a world was taken over').toEqual(names.toSorted())
    })
  })

test('what is said behind something that has been read is there to be read, too', async ({ page }) => {
  const { plain } = await samples()
  await slowShelf(page)
  await page.clock.install()
  const v = visitor(page, false),
    wait = (ms) => page.clock.runFor(ms),
    line = page.locator('#instruction')
  await v.open(SITE, true)
  await page.clock.pauseAt(Date.now() + 60_000)
  for (const second of ['あとの文。', 'まえの文。あとの文。']) {
    await begin(page, plain())
    await page.evaluate(() => tellLater('まえの文。'))
    await wait(900)
    await page.evaluate((text) => tellLater(text), second)
    await wait(100)
    await page.keyboard.press('Shift')
    await wait(100)
    await expect(line, 'not read yet').toHaveText('まえの文。あとの文。')
    // Said once more, it is nothing new.
    await page.evaluate(() => tellLater('あとの文。'))
    await wait(700)
    await page.keyboard.press('Shift')
    await wait(100)
    await expect(line, 'read').not.toContainText('文。')
  }
})

// A phone's own way back closes a list without a press or a key that the page is told of.
test('what was said begins to be read anew when a list that lay over it is put away', async ({ page }) => {
  const { plain } = await samples()
  await slowShelf(page)
  await page.clock.install()
  const v = visitor(page, false),
    wait = (ms) => page.clock.runFor(ms),
    line = page.locator('#instruction')
  await v.open(SITE, true)
  await page.clock.pauseAt(Date.now() + 60_000)
  for (const [name, over] of Object.entries({
    'the works': () => openWorks(),
    'the files': () => $('files').onclick(),
    'the question at the end of a walk': () => askQuit(),
  })) {
    await begin(page, plain())
    if (name.includes('walk')) await page.evaluate(() => startPlay(keptSource(kept[0])))
    await wait(1000)
    await page.evaluate(() => tellLater('よそからの文。'))
    await wait(500)
    await expect(line, name).toContainText('よそからの文。')
    await page.evaluate(over)
    await wait(1000)
    // The page is told of it a moment later, on no clock.
    await page.evaluate(() => {
      const dialog = document.querySelector('dialog[open]')
      return new Promise((done) => {
        dialog.addEventListener('close', () => done(), { once: true })
        dialog.close()
      })
    })
    await wait(100)
    await page.keyboard.press('Shift')
    await wait(100)
    await expect(line, name + ': not read yet').toContainText('よそからの文。')
    await wait(800)
    await page.keyboard.press('Shift')
    await wait(100)
    await expect(line, name + ': read').not.toContainText('よそからの文。')
  }
})

test('a work that was taken off the shelf elsewhere is not said to be there after it was brought back', async ({
  context,
}) => {
  const { plain } = await samples()
  const [a, b] = await Promise.all([context.newPage(), context.newPage()])
  const [shelf] = await Promise.all([a, b].map(slowShelf))
  const [one, two] = [visitor(a, false), visitor(b, false)]
  await one.open(SITE)
  await begin(a, plain())
  await two.open(SITE)
  await lowering(a)
  await b.evaluate(() => openWorks())
  await two.hit(two.works.locator('.card').first())
  await two.choose('この端末から消す')
  await two.choose('消す')
  await shelf.answer({ status: 200, json: {} })
  await expect.poll(() => a.evaluate(() => asking.size)).toBe(0)
  await two.hit(two.works.locator('.card.gone'))
  await expect(two.works.locator('.card')).toHaveCount(3)
  await expect(two.works.locator('.card').first()).toContainText('いち')
  await expect(two.works).not.toContainText('棚に出してあります')
  const stored = await b.evaluate(() => JSON.parse(localStorage.getItem(WORKS_KEY)).map(({ id, key }) => [id, key]))
  expect(stored).toEqual([[null, null], [null, null], [null, null]]) // prettier-ignore
})

test('two answers that come one after the other are both said, wherever the visitor is by then', async ({ page }) => {
  test.setTimeout(120_000)
  const { plain } = await samples()
  const shelf = await slowShelf(page)
  await page.clock.install()
  const v = { ...visitor(page, false), page, wait: (ms) => page.clock.runFor(ms) }
  await v.open(SITE, true)
  await page.clock.pauseAt(Date.now() + 60_000)
  for (const [place, go] of Object.entries(PLACES)) {
    await begin(page, plain())
    shelf.asked.length = 0
    await lowering(page)
    await page.evaluate(() => {
      startPlay(keptSource(kept[1]))
      playing.source = { ...playing.source, id: 'mnopqrst' }
      quitPlay()
    })
    await pressIn(page, '歩いた記録を棚に送る')
    await pressIn(page, '送る')
    await closed(page)
    await go(page)
    await v.wait(300)
    await shelf.answer(LOST)
    await v.wait(300)
    await shelf.answer(NO)
    await v.wait(300)
    await toldThere(v, place, '「いち」', place)
    await toldThere(v, place, '歩いた記録を送れませんでした。', place)
  }
})

test('that no answer comes is said whatever stands on the line for it, and not when it has come', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 664 })
  const { plain } = await samples()
  const shelf = await slowShelf(page)
  await page.clock.install()
  const v = { ...visitor(page, false), page, wait: (ms) => page.clock.runFor(ms) }
  await v.open(SITE, true)
  await page.clock.pauseAt(Date.now() + 60_000)
  const FULL = 'この端末がいっぱいで、この記録は残せませんでした。',
    LATE = 'まだ返事がとどきません',
    OTHER = '「に」：いまは棚がお休みです。'
  for (const stands of ['nothing', FULL, OTHER])
    for (const [how, end] of [[YES, '送りました。'], [NO, '今日はもう棚がいっぱいです。'], [LOST, '送れたかどうか分かりませんでした。']]) {
      const name = `${stands}, then ${end}`
      await begin(page, plain())
      const free = stands === FULL ? await fillStorage(page) : () => null
      await page.evaluate(() => {
        startPlay(keptSource(kept[0]))
        quitPlay()
      })
      const say = page.locator('#worksSay')
      if (stands === FULL) await expect(say).toHaveText(FULL)
      await pressIn(page, '歩いた記録を棚に送る')
      await pressIn(page, '送る')
      await expect.poll(() => shelf.asked.length).toBe(1)
      await v.wait(3000)
      if (stands === OTHER) await page.evaluate((text) => aside(text), OTHER)
      await expect(say, name).not.toContainText(LATE)
      await v.wait(13_000)
      await expect(say, name).toContainText(LATE)
      if (stands === OTHER) await expect(say, name).toContainText(OTHER)
      await shelf.answer(how)
      await expect(say, name).toContainText(end)
      await expect(say, name).not.toContainText(LATE)
      if (stands === OTHER) await expect(say, name).toContainText(OTHER)
      await free()
    } // prettier-ignore
})
