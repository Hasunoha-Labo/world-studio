// One press, one meaning. A finger that comes down twice, or shakes, never answers a question that
// has only just come under it. Time stands still between the presses here, and moves on by as much
// as the test says; nothing else in the tests of this page presses this fast (see `patient`).
const { test, expect } = require('@playwright/test')
const { SIZES, seed, dice, samples, fileEntry, visitor } = require('./studio-kit.cjs')
test.use({ channel: 'chrome' })

const kept = (page) =>
  page.evaluate(() => JSON.parse(localStorage.getItem(WORKS_KEY) ?? '[]').map(({ work, id }) => [work.title, id]))

for (const [size, screen] of SIZES)
  test.describe(size, () => {
    test.use(screen)
    test('D1: pressing twice on what leads to a question never answers it', async ({ page, hasTouch }) => {
      test.setTimeout(120_000)
      const { plain } = await samples()
      await page.clock.install()
      const v = visitor(page, hasTouch)
      await v.open(fileEntry('Sandbox'), true)
      await page.clock.pauseAt(Date.now() + 60_000)
      const roll = dice(1400)
      const press = (x, y) => (hasTouch ? page.touchscreen.tap(x, y) : page.mouse.click(x, y))
      const wait = (ms) => page.clock.runFor(ms)
      const box = (name) => v.works.getByRole('button', { name, exact: true }).boundingBox()
      const asked = v.works.locator('.sure')
      // Not on the shelf, and as if on it: the questions differ in length, and so in what comes where.
      for (const id of [null, 'abcdefgh'])
        for (let n = 0; n < 10; n++) {
          await page.evaluate(
            ([work, at]) => {
              localStorage.removeItem(WORKS_KEY)
              keepWork(parseWork(work).work)
              Object.assign(kept[0], { id: at, key: at && 'k' })
              writeKept()
              showWorks('detail', { source: keptSource(kept[0]) })
            },
            [plain(), id],
          )
          await wait(5000)
          await v.works.getByRole('button', { name: 'この端末から消す', exact: true }).scrollIntoViewIfNeeded()
          await wait(5000)
          const from = await box('この端末から消す')
          // Everywhere on the button, its ends included, and again at once, up to four times. Its corners
          // are round: a press there is not one on the button.
          const corner = n % 9 ? 4 : 14
          const [x, y] = [from.x + 2 + (from.width - 4) * (n / 9), from.y + roll(corner, from.height - corner)]
          const gaps = Array.from({ length: 1 + Math.floor(roll(0, 4)) }, () => roll(30, 390))
          const said = `${id ? 'on the shelf' : 'here'}, ${Math.round(x - from.x)} px from its left, again after ${gaps.map(Math.round)} ms (SEED=${seed})`
          await press(x, y)
          await expect(asked, said + ': the question came').toHaveCount(1)
          for (const gap of gaps) {
            await wait(gap)
            await press(x + roll(-6, 6), y + roll(-4, 4))
          }
          expect(await kept(page), said).toEqual([['灯台の宿', id]])
          await expect(asked, said + ': the question is still there to be read').toHaveCount(1)
          // Read, and answered: one press is enough.
          await wait(1700)
          await v.works.getByRole('button', { name: '消す', exact: true }).scrollIntoViewIfNeeded()
          await wait(300)
          const yes = await box('消す')
          await press(yes.x + yes.width / 2, yes.y + yes.height / 2)
          expect(await kept(page), said + ': and then it is deleted').toEqual([])
        }
    })
  })

test('D1: a key that is held down, or pressed twice, does not answer the question it opened', async ({ page }) => {
  const { plain } = await samples()
  const v = visitor(page, false)
  await v.open(fileEntry('Sandbox'), true)
  expect(await v.readFile(plain())).toBe('detail')
  await v.works.getByRole('button', { name: 'この端末から消す', exact: true }).focus()
  await page.keyboard.down('Enter')
  for (let n = 0; n < 5; n++) await page.keyboard.down('Enter')
  await page.keyboard.up('Enter')
  await page.keyboard.press('Enter')
  await page.keyboard.press(' ')
  await expect(v.works.locator('.sure')).toHaveCount(1)
  expect(await kept(page)).toHaveLength(1)
})

test('D1: a key that is held down on a button presses it once', async ({ page }) => {
  const v = visitor(page, false)
  await v.open(fileEntry('Build'))
  await page.evaluate(() => {
    choosePart(BED)
    for (let n = 0; n < 6; n++) {
      setCell(cell(735 + n, 735), addItem(0, FLOOR))
      commit(new Map([[cell(735 + n, 735), undefined]]), new Map())
    }
  })
  const steps = () => page.evaluate(() => past.length)
  const before = await steps()
  for (const key of ['Enter', ' ']) {
    const now = await steps()
    await page.locator('#undo').focus()
    for (let n = 0; n < 5; n++) await page.keyboard.down(key)
    await page.keyboard.up(key)
    expect(await steps(), key + ': one step').toBe(now - 1)
  }
  expect(before).toBeGreaterThan(5)
})

// ---- What takes something away or gives it to others is never at the place of the press that led to
// it. Time does not come into it here: the page lets every press through.
const ASKING_SIZES = [[320, 480], [375, 553], [390, 844], [430, 739], [568, 256], [667, 331], [844, 280], [844, 390], [1280, 800]] // prettier-ignore
for (const [width, height] of ASKING_SIZES)
  test.describe(`one place, ${width}x${height}`, () => {
    test.use({ viewport: { width, height }, hasTouch: width < 1000, isMobile: width < 1000 })
    test('pressing on at one place takes nothing away and posts nothing', async ({ page, hasTouch }) => {
      test.setTimeout(240_000)
      const { plain } = await samples()
      const v = visitor(page, hasTouch)
      // From a site: taking a work off the shelf is only offered there.
      await page.route('https://shelf.test/', (route) =>
        route.fulfill({ contentType: 'text/html; charset=utf-8', path: __dirname + '/Goccha-Sandbox.html' }),
      )
      await v.open('https://shelf.test/')
      const roll = dice(1700 + width + height)
      await page.evaluate((work) => {
        // As if every control had been there for a long time.
        judgePress = () => (guard.press = null)
        window.lost = []
        const { item } = keepWork(parseWork(work).work)
        // What a visitor would be sorry for: noted, and not done.
        dropWork = () => window.lost.push('a work was deleted')
        lowerWork = () => window.lost.push('a work was taken off the shelf')
        sendPlay = () => window.lost.push('a walk was sent')
        quitPlay = () => window.lost.push('a play was ended')
        replaceDraft = () => window.lost.push('the world was taken away')
        shelfCall = (method) => {
          if (method !== 'GET') window.lost.push('the shelf was told to ' + method)
          return Promise.resolve({ problem: 'offline', goals: [] })
        }
        const source = keptSource(item)
        const stands = (id, key, asked) => {
          Object.assign(item, { id, key, asked })
          showWorks('detail', { source: keptSource(item) })
        }
        const playNow = () => {
          startPlay(source)
          closeWorks()
        }
        window.SCREENS = {
          'the scene': () => openSheet(''),
          'the menu': () => openSheet('menu'),
          'the world’s file': () => $('files').onclick(),
          'the works': () => showWorks('list'),
          'a work': () => stands(null, null, null),
          'a work on the shelf': () => stands('abcdefgh', 'k', null),
          'a work that may be on the shelf': () => stands(null, null, 'k'),
          'a work on the shelf without its key': () => stands('abcdefgh', null, null),
          'the pass phrase': () => showWorks('post', { source }),
          'a play': playNow,
          'its end': () => {
            playNow()
            playing.source = { ...source, id: 'abcdefgh' }
            playing.result = { play: { v: 1, cleared: false, touch: true, ms: 1000, goals: [], path: [[0, 8, 0]], misses: [] }, sent: false, kept: null } // prettier-ignore
            showWorks('result')
          },
        }
      }, plain())
      const reset = (name) =>
        page.evaluate((screen) => {
          for (const id of ['works', 'project']) if ($(id).open) $(id).close()
          shown = null
          if (playing) leavePlay()
          openSheet('')
          // Something to be sorry for, whatever was undone before.
          if (!totalChanges()) {
            setCell(cell(735, 735), addItem(0, FLOOR))
            commit(new Map([[cell(735, 735), undefined]]), new Map())
          }
          window.SCREENS[screen]()
        }, name)
      // Everything of the screen that can be pressed, and is not one of the answers themselves.
      const controls = () =>
        page.evaluate(() => {
          const root = document.querySelector('dialog[open]') ?? document.querySelector('main')
          window.pressable = [...root.querySelectorAll('button, summary')].filter(
            (node) => node.checkVisibility({ visibilityProperty: true }) && !node.disabled && !node.closest('.sure .danger, #pins'),
          )
          return window.pressable.map((node) => node.getAttribute('aria-label') ?? node.textContent.trim())
        }) // prettier-ignore
      const leads = /消す|おろす|棚に|やめる|保存・読みこみ|メニュー|さいしょ|ぜんぶ/
      const asked = new Set()
      for (const name of await page.evaluate(() => Object.keys(window.SCREENS))) {
        await reset(name)
        const all = await controls()
        // Every one that may lead to a question, at its middle, its ends and anywhere; two of the rest.
        const first = all.flatMap((label, k) => (leads.test(label) ? [k, k, k, k] : []))
        for (const [n, k] of [...first, ...[0, 1].map(() => Math.floor(roll(0, all.length)))].entries()) {
          await reset(name)
          await controls()
          const size = roll() < 0.5 ? roll(1, 2) : 1
          const from = await page.evaluate(
            ([index, text, share]) => {
              if (document.querySelector('dialog[open]')) sizeText(text)
              const node = window.pressable[index]
              if (!node?.isConnected) return null
              node.scrollIntoView({ block: 'nearest' })
              // Wherever the list happens to be scrolled to, as long as some of the button is seen.
              const list = node.closest('#worksBody, #projectBody')
              if (list) list.scrollTop += share * 200
              const box = node.getBoundingClientRect(),
                within = list?.getBoundingClientRect() ?? { top: 0, bottom: innerHeight }
              const top = Math.max(box.top, within.top),
                bottom = Math.min(box.bottom, within.bottom)
              return bottom - top < 8 ? null : { left: box.left, width: box.width, top, height: bottom - top }
            },
            [k, size, n % 4 ? roll(-1, 1) : 0],
          )
          if (!from) continue
          const share = n % 4 === 0 ? 0.5 : n % 4 === 1 ? 0.04 : n % 4 === 2 ? 0.96 : roll(0.05, 0.95)
          const x = from.left + from.width * share,
            y = from.top + 4 + (from.height - 8) * roll()
          const done = []
          for (let press = 0; press < 5; press++) {
            const [px, py] = press ? [x + roll(-12, 12), y + roll(-12, 12)] : [x, y]
            done.push([Math.round(px), Math.round(py)])
            await v.pressAt(Math.min(width - 1, Math.max(0, px)), Math.min(height - 1, Math.max(0, py)))
            const { lost, question } = await page.evaluate(() => ({
              lost: window.lost.splice(0),
              question: document.querySelector('dialog[open] .sure .danger, dialog[open] .sure .main')?.closest('dialog').id + ' ' + shown?.name + ' ' + (shown?.confirm ?? ''),
              })) // prettier-ignore
            asked.add(question)
            expect(lost, `${name}, “${all[k]}”, text ${size}, at ${JSON.stringify(done)} (SEED=${seed})`).toEqual([])
          }
        }
      }
      // Each of the questions was come to.
      for (const question of ['works detail drop', 'works detail lower', 'works quit ', 'works result send', 'project undefined '])
        expect([...asked], question).toContain(question) // prettier-ignore
    })
  })

test('B: after everything was taken away the page says so, and one step back brings it all back', async ({ page }) => {
  const v = visitor(page, false)
  await v.open(fileEntry('Sandbox'))
  const clear = async () => {
    await v.press('保存・読みこみ')
    await v.press('ぜんぶ消して、はじめの地図にする')
  }
  await clear()
  await expect(page.locator('#error'), 'nothing to take away').toContainText('まだ何も作っていない')
  await expect(page.locator('.sure')).toHaveCount(0)
  await page.evaluate(() => {
    $('project').close()
    setCell(cell(735, 735), addItem(0, FLOOR))
    commit(new Map([[cell(735, 735), undefined]]), new Map())
  })
  const { cells } = await v.world()
  await clear()
  await v.press('やめておく')
  expect((await v.world()).cells).toEqual(cells)
  // A question that was left open is not there the next time.
  await v.press('ぜんぶ消して、はじめの地図にする')
  await page.evaluate(() => $('project').close())
  await clear()
  await v.press('消す')
  expect((await v.world()).cells).toEqual([])
  await expect(page.locator('#project')).toBeHidden()
  await expect(page.locator('#instruction')).toContainText('「1つもどす」で前にもどせるよ')
  await v.press('1つもどす')
  expect((await v.world()).cells).toEqual(cells)
})

// Where every control of the open dialog is, by its name; two of one name are counted.
const places = (page) =>
  page.evaluate(() => {
    const out = {}
    for (const node of document.querySelectorAll('dialog[open] :is(button, input, select, summary, textarea)')) {
      if (!node.getClientRects().length) continue
      let name = node.getAttribute('aria-label') ?? (node.textContent || node.name || node.id)
      while (name in out) name += "'"
      const { left, top } = node.getBoundingClientRect()
      out[name] = [Math.round(left), Math.round(top)]
    }
    return out
  })
// The controls that are in both, and are not in the same place.
const moved = (before, after) =>
  Object.keys(before)
    .filter((name) => name in after && before[name].some((at, k) => Math.abs(at - after[name][k]) > 1))
    .map((name) => [name, before[name], after[name]])

const DIALOG_SIZES = [[320, 480], [375, 553], [430, 739], [667, 331], [844, 280], [1280, 800]] // prettier-ignore
for (const [width, height] of DIALOG_SIZES)
  test.describe(`sentences, ${width}x${height}`, () => {
    test.use({ viewport: { width, height }, hasTouch: width < 1000, isMobile: width < 1000 })
    test('S7: no button of a dialog moves when a sentence comes, changes or goes', async ({ page, hasTouch }) => {
      test.setTimeout(90_000)
      const { plain } = await samples()
      const v = visitor(page, hasTouch)
      await v.open(fileEntry('Build'))
      const roll = dice(1500 + width)
      await page.evaluate((work) => {
        const { item } = keepWork(parseWork(work).work)
        const play = (n) => ({ v: 1, cleared: n > 0, touch: true, ms: 1000 * n, goals: [], path: [[0, 8 + n]], misses: [] }) // prettier-ignore
        item.plays = [play(0), play(1), play(2)]
        window.SCREENS = {
          'the list': () => showWorks('list'),
          'the form': () => makeWork(),
          'a work': () => showWorks('detail', { source: keptSource(item) }),
          'its walks': () => showWorks('plays', { source: keptSource(item) }),
          'one walk': () => showWorks('plays', { source: keptSource(item), pick: 1 }),
          'the pass phrase': () => showWorks('post', { source: keptSource(item) }),
          'waiting': () => showWorks('wait', { tab: 'mine' }),
        } // prettier-ignore
      }, plain())
      const names = await page.evaluate(() => Object.keys(window.SCREENS))
      const sentences = await page.evaluate(() => [
        ...[SHELF_WORDS, WORK_WORDS, KEEP_WORDS, BUILDING_WORDS].flatMap(Object.values),
        SHELF_LATE,
      ])
      for (const name of names)
        for (let n = 0; n < 4; n++) {
          await page.evaluate(
            ([screen, share]) => {
              if ($('works').open) $('works').close()
              shown = null
              window.SCREENS[screen]()
              $('worksBody').scrollTop = share * $('worksBody').scrollHeight
            },
            [name, n === 0 ? 0 : n === 1 ? 1 : roll()],
          )
          let before = await places(page)
          expect(Object.keys(before).length, name).toBeGreaterThan(1)
          for (let k = 0; k < 4; k++) {
            const text = k === 3 ? '' : sentences[Math.floor(roll(0, sentences.length))]
            await page.evaluate(
              ([words, kind]) => sayWorks({ text: words, kind }),
              [text, roll() < 0.5 ? 'good' : 'problem'],
            )
            const now = await places(page),
              said = `${name}, case ${n}: “${text}” (SEED=${seed})`
            expect(moved(before, now), said).toEqual([])
            if (text) await expect(v.works.locator('#worksSay'), said).toBeInViewport({ ratio: 1 })
            before = now
            // The visitor goes on to the end of the list, and then the sentence goes.
            if (k === 2) {
              await page.evaluate(() => ($('worksBody').scrollTop = $('worksBody').scrollHeight))
              before = await places(page)
            }
          }
          // No screen says anything among its buttons.
          await expect(page.locator('#worksBody output'), name).toHaveCount(0)
        }
      await page.evaluate(() => closeWorks())
      // The dialog of the world's file.
      await v.press('保存・読みこみ')
      await page.evaluate(() => ($('project').querySelector('details').open = true))
      const before = await places(page)
      await page.evaluate(() => {
        $('json').value = 'これはちがう'
        loadDesign()
      })
      await expect(page.locator('#error')).toContainText('読めませんでした')
      await expect(page.locator('#error')).toBeInViewport({ ratio: 1 })
      expect(moved(before, await places(page)), 'the file of the world').toEqual([])
    })

    test('S7: what a visitor presses stays under the finger when the page answers', async ({ page, hasTouch }) => {
      const { plain } = await samples()
      const v = visitor(page, hasTouch)
      await v.open(fileEntry('Build'))
      // Presses the button where it is, and tells what moved that is still there.
      const answered = async (name) => {
        await v.works.getByRole('button', { name, exact: true }).scrollIntoViewIfNeeded()
        const before = await places(page)
        await v.choose(name)
        await expect(v.works.locator('#worksSay')).not.toBeEmpty()
        return moved(before, await places(page))
      }
      await v.press('作品')
      await v.choose('＋ いまの建物を作品にする')
      expect(await answered('だんろ'), 'one goal too many').toEqual([])
      expect(await answered('この端末に残す'), 'no title').toEqual([])
      await page.evaluate((work) => {
        postWork = (item) => Promise.resolve({ item, problem: 'code', goals: [] })
        const { item } = keepWork(parseWork(work).work)
        const play = (n) => ({ v: 1, cleared: n > 0, touch: true, ms: 70_000 * n, goals: [], path: [[0, 8 + 3 * n]], misses: [] }) // prettier-ignore
        item.plays = [play(0), play(1), play(2)]
        showWorks('post', { source: keptSource(item) })
      }, plain())
      expect(await answered('棚に出す'), 'a pass phrase that is not right').toEqual([])
      // From one walk to the next, with a plan of another height each time.
      await page.evaluate(() => showWorks('plays', { source: keptSource(kept[0]) }))
      const pager = await places(page)
      for (let n = 0; n < 4; n++) {
        await v.choose('つぎの記録 ›')
        expect(moved(pager, await places(page)), 'walk ' + n).toEqual([])
      }
    })
  })
