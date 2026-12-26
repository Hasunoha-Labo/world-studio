// What a visitor meets who is quick, or comes back, or was asked something: each test here failed on the
// page as it was before the first unit after the shelf. Only what can be seen or is on the device is asked.
const { test, expect } = require('@playwright/test')
const {
  isRoomTest,
  seed,
  dice,
  samples,
  visitor,
  leave,
  comeBack,
  filePath,
  fileEntry,
  fingers,
} = require('./studio-kit.cjs')
test.use({ channel: 'chrome', actionTimeout: 20_000 })

const SCREENS = [[320, 568], [390, 664], [390, 844], [844, 390], [820, 1180], [1280, 800]] // prettier-ignore
// A phone, upright or sideways: there what was put down is moved by arrows.
const hasArrows = ([width, height]) => width < 900 && (width < 700 || height < 500)
const onScreen = ([width, height]) => ({
  viewport: { width, height },
  hasTouch: width < 1000,
  isMobile: width < 1000,
})
// From a site: what has to do with the shelf is only offered there. `shelf` answers what the page asks of it.
const SITE = 'https://shelf.test/'
const serve = (page, { name = 'Sandbox', shelf = () => null } = {}) =>
  page.route(SITE + '**', (route) => {
    const request = route.request(),
      { pathname } = new URL(request.url())
    if (!pathname.startsWith('/api/'))
      return route.fulfill({ contentType: 'text/html; charset=utf-8', path: filePath(name) })
    const json = shelf(request.method(), pathname.slice('/api/works'.length), request.postDataJSON())
    return json ? route.fulfill({ json }) : route.fulfill({ status: 503, body: '' })
  })
const reloaded = async (page) => {
  await page.reload()
  await expect(page.locator('#load')).toBeHidden()
}
// A world of three floors, as the page saves it.
const madeWorld = (page) =>
  page.evaluate(() => {
    for (let k = 0; k < 3; k++) {
      setCell(cell(735 + k, 735), addItem(0, FLOOR))
      commit(new Map([[cell(735 + k, 735), undefined]]), new Map())
    }
    saveWorld()
    return localStorage.getItem(WORLD_KEY)
  })
// A work of this device that is on the shelf.
const madeWork = (page, work, [id, key] = ['abcdefgh', 'its key']) =>
  page.evaluate(
    ([w, i, k]) => {
      Object.assign(keepWork((ROOM_MEASURES ? savingReadWork(w) : parseWork(w)).work).item, { id: i, key: k })
      writeKept()
    },
    [work, id, key],
  )

// The words of every button on the screen against what is painted below them, 1 to 21 (WCAG 2.2, 1.4.3).
const faint = (page, among) =>
  page.evaluate((selector) => {
    const c = document.createElement('canvas').getContext('2d', { willReadFrequently: true })
    const over = (colors) => {
      c.fillStyle = 'white'
      c.fillRect(0, 0, 1, 1)
      for (const [color, alpha] of colors) {
        c.globalAlpha = alpha
        c.fillStyle = color
        c.fillRect(0, 0, 1, 1)
      }
      c.globalAlpha = 1
      const [r, g, b] = [...c.getImageData(0, 0, 1, 1).data].map((n) => n / 255).map((n) => (n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4)) // prettier-ignore
      return 0.2126 * r + 0.7152 * g + 0.0722 * b
    }
    const out = []
    for (const node of document.querySelectorAll(selector)) {
      if (!node.checkVisibility({ visibilityProperty: true }) || node.disabled || !node.textContent.trim()) continue
      const papers = []
      for (let up = node; up; up = up.parentElement) {
        const look = getComputedStyle(up)
        papers.unshift([look.backgroundColor, Number(look.opacity)])
      }
      const paper = over(papers),
        ink = over([...papers, [getComputedStyle(node).color, 1]])
      const contrast = (Math.max(ink, paper) + 0.05) / (Math.min(ink, paper) + 0.05)
      if (contrast < 4.5) out.push(`${node.textContent}: ${contrast.toFixed(2)}`)
    }
    return out
  }, among)

for (const screen of SCREENS)
  test.describe(`${screen[0]}x${screen[1]}`, () => {
    test.use(onScreen(screen))

    test('P3: whatever one press takes away from this device without being read comes back', async ({
      page,
      hasTouch,
    }) => {
      test.setTimeout(240_000)
      const { plain } = await samples()
      const sent = []
      await serve(page, {
        shelf: (method) => {
          if (method !== 'GET') sent.push(method)
          return null
        },
      })
      await page.clock.install()
      const v = visitor(page, hasTouch)
      await v.open(SITE, true)
      await page.clock.pauseAt(Date.now() + 60_000)
      const wait = (ms) => page.clock.runFor(ms)
      const roll = dice(6000 + screen[0] + screen[1])
      const [width, height] = screen
      // Something to be sorry for: a world, a work on the shelf with its key and walks, and what cannot be read.
      const start = (which) =>
        page.evaluate(
          ([work, name]) => {
            for (const id of ['works', 'project']) if ($(id).open) $(id).close()
            if (playing) leavePlay()
            localStorage.clear()
            gone.clear()
            leftGone = null
            readKept()
            kept = []
            for (const title of ['いち', 'に', 'さん'])
              keepWork((ROOM_MEASURES ? savingReadWork({ ...work, title }) : parseWork({ ...work, title })).work)
            Object.assign(kept[1], { id: 'abcdefgh', key: 'its key' })
            kept[1].plays = [{ v: 1, cleared: false, touch: true, ms: 1000, goals: [], path: [[0, 8, 0]], misses: [] }]
            strange = [{ work: { version: 9 }, key: 'another key' }]
            writeKept()
            localStorage.setItem(WORLD_KEY.replace(data.revision, '0123456789abcdef'), 'an older map')
            localStorage.setItem(WORKS_KEY + '.left.1', '[{"work":')
            replaceDraft(new Map([[cell(735, 735), addItem(0, FLOOR)]]))
            saveWorld()
            openSheet('')
            if (name === 'a walk') {
              startPlay(keptSource(kept[1]))
              playing.misses.push([0, 1, 0, 0])
            }
            if (name === 'the works') showWorks('detail', { source: keptSource(kept[1]) })
            if (name === 'the world’s file') $('files').onclick()
          },
          [plain(), which],
        )
      // All that is on the device, in any order: the names under which it lies do not matter.
      const things = () =>
        page.evaluate(() => ({
          works: localStorage.getItem(WORKS_KEY),
          rest: Object.entries(localStorage).filter(([name]) => name !== WORKS_KEY && name !== WORLD_KEY).map(([, text]) => text).toSorted(),
          world: playing ? null : [...draft],
          walk: playing && !playing.result ? [playing.at, playing.left, playing.misses.length] : null,
        })) // prettier-ignore
      // What can be pressed now, each with what it says, at a place on it.
      const ways = (share) =>
        page.evaluate((at) => {
          const root = document.querySelector('dialog[open]') ?? $('playHead'),
            list = root.querySelector('#worksBody, #projectBody')
          const { top, bottom } = (list ?? root).getBoundingClientRect()
          return [...(list ?? root).querySelectorAll('button')]
            .filter((node) => node.checkVisibility() && !node.disabled && /消|おろ|やめ|送|もどす|つづける|に、|に /.test(node.textContent))
            .map((node) => [node.textContent, node.getBoundingClientRect(), Boolean(node.closest('.sure')) && !node.matches('.stay')])
            .filter(([, box]) => box.width && box.top >= top - 1 && box.bottom <= bottom + 1)
            .map(([text, box, does]) => ({ text, does, x: box.left + 4 + (box.width - 8) * at, y: box.top + box.height / 2 }))
        }, share) // prettier-ignore
      // What brings each of them back, wherever that stands: pressed as a visitor would who looks for it.
      const BACK = { 消す: 'もどす', やめる: 'つづける' }
      const done = new Set()
      for (const which of ['the world’s file', 'the works', 'a walk'])
        for (let n = 0; n < 9; n++) {
          await start(which)
          sent.length = 0
          await wait(3000)
          const trail = []
          for (let k = 0; k < 10; k++) {
            const list = page.locator('dialog[open] :is(#worksBody, #projectBody)')
            if ((await list.count()) && roll() < 0.4) {
              await list.evaluate((node, share) => (node.scrollTop = share * node.scrollHeight), roll())
              await wait(20)
            }
            // What the shelf is asked for does not come back: press.spec has that.
            const open = (await ways(roll() < 0.4 ? roll(0, 1) : roll() < 0.5 ? 0.05 : 0.95)).filter(
              ({ text, does }) => !does || !/^(おろす|送る)$/.test(text),
            )
            if (!open.length) continue
            const asked = open.filter(({ text, does }) => does || /消|おろす|送|やめる/.test(text))
            const { x, y } = asked.length ? asked[Math.floor(roll(0, asked.length))] : open[0]
            const before = await things()
            trail.push([x, y].map(Math.round))
            // What the press is on, found out as the page does: a press that is not taken does nothing.
            const target = open.find((way) => way.x === x && way.y === y)
            const work = which === 'the world’s file' ? 'file' : 'works'
            await v.pressAt(Math.min(width - 1, x), Math.min(height - 1, y))
            await wait(Math.round(roll(20, 1800)))
            const said = `${which}, case ${n}, “${target.text}” last: ${JSON.stringify(trail)} (SEED=${seed})`
            if (!target.does) continue
            const after = await things()
            if (JSON.stringify(after) === JSON.stringify(before)) continue // too early: not taken
            done.add(`${work} ${target.text}`)
            await wait(2000)
            const reset = await page.evaluate(() => !$('project').open && !$('works').open && !playing)
            if (reset) await page.evaluate(() => $('undo').click())
            else {
              const name = target.text === '消す' && work === 'file' ? '消したものをもどす' : BACK[target.text]
              const back = page.locator('dialog[open]').getByRole('button', { name: new RegExp(name + '$') })
              await expect(back, said + ': it is seen at once').toBeInViewport({ ratio: 1 })
              await wait(1700)
              await v.hit(back)
            }
            await wait(100)
            expect(await things(), said).toEqual(before)
            await wait(9000)
            expect(sent, said + ': nothing went out').toEqual([])
            break
          }
        }
      expect([...done].toSorted(), 'what was taken away').toEqual(['file 消す', 'works やめる', 'works 消す'])
    })

    test('a question stands still, on one line, for somebody who asks calmly three times', async ({
      page,
      hasTouch,
    }) => {
      const { plain } = await samples()
      await serve(page)
      const v = visitor(page, hasTouch)
      await v.open(SITE)
      await madeWork(page, plain())
      for (const [name, asks] of [
        ['この端末から消す', '消す'],
        ['棚からおろす', 'おろす'],
      ]) {
        const places = []
        for (let n = 0; n < 3; n++) {
          await page.evaluate(() => showWorks('detail', { source: keptSource(kept[0]) }))
          await v.choose(name)
          const [does, stays] = await Promise.all([asks, 'やめておく'].map((text) => v.works.getByRole('button', { name: text, exact: true }).boundingBox())) // prettier-ignore
          expect(does.y, name + ': on one line').toBeCloseTo(stays.y, 0)
          places.push([does, stays].flatMap((box) => [box.x, box.y].map(Math.round)))
          await v.choose('やめておく')
        }
        expect(places[1], name).toEqual(places[0])
        expect(places[2], name).toEqual(places[0])
      }
    })

    test('what is asked of the shelf goes there at the press, with the id and the key as they were then', async ({
      page,
      hasTouch,
    }) => {
      const { plain } = await samples()
      const sent = []
      await serve(page, { shelf: (method) => (method === 'GET' ? null : (sent.push(method), {})) })
      const keys = []
      page.on('request', (request) => request.method() === 'DELETE' && keys.push([request.url(), request.headers().authorization])) // prettier-ignore
      await page.clock.install()
      const v = visitor(page, hasTouch)
      await v.open(SITE, true)
      await page.clock.pauseAt(Date.now() + 60_000)
      const wait = (ms) => page.clock.runFor(ms)
      const calmly = async (name) => {
        await wait(2000)
        await v.choose(name)
        await wait(50)
      }
      await madeWork(page, plain())
      await page.evaluate(() => {
        startPlay(keptSource(kept[0]))
        quitPlay()
      })
      await calmly('歩いた記録を棚に送る')
      expect(sent, 'asked first').toEqual([])
      await calmly('送る')
      await expect.poll(() => sent).toEqual(['POST'])
      await calmly('おわる')
      await calmly('棚からおろす')
      expect(sent, 'asked first').toEqual(['POST'])
      await wait(2000)
      // What becomes of the work after the press changes nothing of what was asked for.
      await page.evaluate(() => {
        const { id, key } = kept[0]
        $('worksBody').querySelector('.sure .danger').click()
        Object.assign(kept[0], { id: 'another1', key: 'another key' })
        Object.assign(kept[0], { id, key })
      })
      await expect.poll(() => sent).toEqual(['POST', 'DELETE'])
      expect(keys).toEqual([[SITE + 'api/works/abcdefgh', 'Bearer its key']])
      await expect(v.works.getByRole('status')).toContainText('棚からおろしました')
    })

    test('P1: every answer of every question can be read', async ({ page, hasTouch }) => {
      const { plain } = await samples()
      await serve(page)
      const v = visitor(page, hasTouch)
      await v.open(SITE)
      await madeWorld(page)
      await page.evaluate(() => localStorage.setItem(WORLD_KEY.replace(data.revision, '0123456789abcdef'), 'older'))
      await madeWork(page, plain())
      const ASKED = {
        'a work': () => showWorks('detail', { source: keptSource(Object.assign(kept[0], { id: null, key: null })), confirm: 'drop' }),
        'a work on the shelf': () => showWorks('detail', { source: keptSource(Object.assign(kept[0], { id: 'abcdefgh', key: 'k' })), confirm: 'drop' }),
        'off the shelf': () => showWorks('detail', { source: keptSource(kept[0]), confirm: 'lower' }),
        'without its key': () => showWorks('detail', { source: keptSource(Object.assign(kept[0], { key: null })), confirm: 'drop' }),
        'perhaps on it': () => showWorks('detail', { source: keptSource(Object.assign(kept[0], { id: null, asked: true })), confirm: 'drop' }),
        'the end of a play': () => {
          closeWorks()
          startPlay({ work: kept[0].work, id: 'abcdefgh', kept: null, played: 0, cleared: 0 })
          askQuit()
        },
        'sending a walk': () => {
          quitPlay()
          showWorks('result', { confirm: 'send' })
        },
        'the whole world': () => {
          closeWorks()
          leavePlay()
          $('files').onclick()
          $('reset').onclick()
        },
        'what cannot be read': () => $('leftDrop').onclick(),
      } // prettier-ignore
      for (const [name, ask] of Object.entries(ASKED)) {
        await page.evaluate(ask)
        const answers = page.locator('dialog[open] .sure button')
        expect(await answers.count(), name).toBe(2)
        expect(await faint(page, 'dialog[open] button'), name).toEqual([])
        // And under a mouse, or a finger that is held on it.
        for (let k = 0; k < 2; k++) {
          await answers.nth(k).hover()
          expect(await faint(page, 'dialog[open] button'), name + ': pointed at').toEqual([])
          await answers.nth(k).focus()
          expect(await faint(page, 'dialog[open] button'), name + ': come to with a key').toEqual([])
        }
      }
    })

    test('P2: the question about what cannot be read says when a work could not be taken off the shelf any more', async ({
      page,
      hasTouch,
    }) => {
      const { plain } = await samples()
      await serve(page)
      const v = visitor(page, hasTouch)
      await v.open(SITE)
      const strange = (key) => ({ work: { ...plain(), version: 9 }, id: 'newer678', key, plays: [] })
      const good = { work: plain(), id: 'abcdefgh', key: 'its key', from: null, plays: [], asked: false, back: false }
      // [what lies there besides one good work, whether a key goes with it]
      const CASES = {
        'a work of a newer page': [{ list: [good, strange('another key')] }, true],
        'one that never was on the shelf': [{ list: [good, strange(null)] }, false],
        'a world of an older map': [{ list: [good], older: 'an older map' }, false],
        'a list that was cut off': [{ list: [good], left: JSON.stringify([good, strange('another key')]).slice(0, -9) }, true],
        'one with only what is here too': [{ list: [good], left: JSON.stringify([good]).slice(0, -9) }, false],
      } // prettier-ignore
      for (const [name, [there, goes]] of Object.entries(CASES)) {
        await page.evaluate(({ list, older, left }) => {
          saveWorld = () => null
          localStorage.clear()
          localStorage.setItem(WORKS_KEY, JSON.stringify(list))
          if (older) localStorage.setItem(WORLD_KEY.replace(data.revision, '0123456789abcdef'), older)
          if (left) localStorage.setItem(WORKS_KEY + '.left.1', left)
        }, there)
        await reloaded(page)
        await v.press('保存・読みこみ')
        await v.press('それを消す')
        const question = page.locator('dialog[open] .sure p')
        await expect(question, name).toContainText('もとにもどせません')
        if (goes) await expect(question, name).toContainText('自分ではおろせなくなります')
        else await expect(question, name).not.toContainText('おろせなく')
        await v.press('消す')
        const now = await page.evaluate(() => JSON.parse(localStorage.getItem(WORKS_KEY)).map(({ key }) => key))
        expect(now, name + ': the key of the work that can be read').toEqual(['its key'])
      }
    })

    test('P2, P5: letting go of what cannot be read on one page keeps the works, keys and world of the other', async ({
      page,
      context,
      hasTouch,
    }) => {
      test.setTimeout(150_000)
      const { plain } = await samples()
      const v = visitor(page, hasTouch)
      for (const state of ['looked at', 'in the background', 'played on']) {
        const second = await context.newPage()
        for (const p of [page, second]) await serve(p)
        await v.open(SITE)
        await page.evaluate(() => localStorage.clear())
        await reloaded(page)
        await madeWorld(page)
        await madeWork(page, plain())
        const { cells } = await v.world(),
          said = `the first page is ${state}`
        if (state === 'in the background') await leave(page)
        if (state === 'played on') await v.play(plain())
        const other = visitor(second, hasTouch)
        await other.open(SITE)
        await second.evaluate(() => {
          saveWorld = () => null
          localStorage.setItem(WORLD_KEY, 'damaged')
          localStorage.setItem(WORKS_KEY, '[{"work":')
        })
        // A page that never saw the works.
        await reloaded(second)
        // It keeps one of its own, which takes no other away.
        await madeWork(second, plain({ title: 'もう1つ' }), ['mnopqrst', 'another key'])
        await other.press('保存・読みこみ')
        await other.press('それを消す')
        await other.press('消す')
        await expect(second.locator('#error'), said).toContainText('消しました')
        await second.close()
        if (state === 'played on') {
          await v.press('やめる')
          await v.choose('やめる')
          await v.choose('おわる')
          await v.saved()
        }
        // The first page is closed by the phone, without a word.
        await page.evaluate(() => (saveWorld = () => null))
        await reloaded(page)
        expect((await v.world()).cells, said).toEqual(cells)
        expect(await page.evaluate(() => kept.map(({ key }) => key).toSorted()), said).toEqual([
          'another key',
          'its key',
        ])
      }
    })

    test('P2, P5: the world of the page that lets go stays, whatever the pages behind it have', async ({
      page,
      context,
      hasTouch,
    }) => {
      test.setTimeout(150_000)
      const v = visitor(page, hasTouch)
      for (const there of ['nothing', 'an older world']) {
        const behind = await context.newPage()
        for (const p of [page, behind]) await serve(p)
        const other = visitor(behind, hasTouch)
        await v.open(SITE)
        await page.evaluate(() => localStorage.clear())
        await reloaded(page)
        if (there === 'an older world') await madeWorld(page)
        await other.open(SITE)
        await leave(behind)
        await page.evaluate(() => {
          const i = cell(750, 735)
          setCell(i, addItem(0, FLOOR))
          commit(new Map([[i, undefined]]), new Map())
          saveWorld()
        })
        const { cells } = await v.world()
        await page.evaluate(() => localStorage.setItem(WORLD_KEY, 'damaged'))
        // The page behind is told of what comes in the place of it, after it did what it does then.
        await behind.evaluate(() =>
          addEventListener('storage', (e) => {
            if (e.key === WORLD_KEY && e.oldValue !== null && e.newValue !== 'damaged')
              window.told ??= { gap: e.newValue === null }
          }),
        )
        await v.press('保存・読みこみ')
        await v.press('それを消す')
        await v.press('消す')
        await expect(page.locator('#error'), there).toContainText('消しました')
        const told = await behind.waitForFunction(() => window.told, null, { polling: 50 })
        expect((await told.jsonValue()).gap, there + ' behind: it is told of a gap it could fill').toBe(false)
        await behind.close()
        await page.evaluate(() => (saveWorld = () => null))
        await reloaded(page)
        expect((await v.world()).cells, there + ' behind').toEqual(cells)
      }
    })

    test('P4: a walk through a work of the shelf that was not sent is still here', async ({ page, hasTouch }) => {
      test.setTimeout(90_000)
      const { plain } = await samples()
      const sent = []
      await serve(page, {
        shelf: (method, path, body) => {
          if (method === 'POST') sent.unshift(body.play)
          if (path.endsWith('/plays')) return { plays: sent }
          return path ? { work: { ...plain(), id: 'abcdefgh', plays: sent.length, clears: 0 } } : null
        },
      })
      const v = visitor(page, hasTouch)
      await v.open(SITE + '?w=abcdefgh')
      await v.choose('あそぶ')
      let walks = 0
      const stop = async () => {
        // Two walks of the same length to the millisecond, without a step, would be one and the same record.
        await page.evaluate((nth) => playing.misses.push([0, nth, 0, 0]), walks++)
        await v.press('やめる')
        await v.choose('やめる')
      }
      const seen = async (count) => {
        await v.choose('みんなの歩き方を見る')
        await expect(v.works).toContainText(count + ' 回分の記録')
        await v.works.getByRole('button', { name: 'もどる' }).click()
      }
      // Left with each of the two ways out, and by a page that is gone.
      await stop()
      await v.choose('もう一度あそぶ')
      await stop()
      await v.choose('おわる')
      await seen(2)
      await reloaded(page)
      await seen(2)
      // One that is sent is not here twice, nor told to be here only.
      await v.choose('あそぶ')
      await stop()
      await v.choose('歩いた記録を棚に送る')
      await v.choose('送る')
      await expect(v.works.getByRole('status')).toContainText('送りました')
      await v.choose('おわる')
      await seen(3)
      expect(sent).toHaveLength(1)
      const text = await page.evaluate(() => Object.entries(localStorage).filter(([name]) => name.includes('plays')).map(([, words]) => JSON.parse(words).flatMap(([, plays]) => plays).length)) // prettier-ignore
      expect(text, 'the two that were not sent').toEqual([2])
    })

    test('only a record that was not sent is said not to have been, whatever has come to the shelf since', async ({
      page,
      hasTouch,
    }) => {
      test.setTimeout(120_000)
      const { plain } = await samples()
      const roll = dice(6700 + screen[0] + screen[1])
      let shelf = [],
        answer = 'yes'
      await page.route(SITE + '**', (route) => {
        const request = route.request(),
          { pathname } = new URL(request.url())
        if (!pathname.startsWith('/api/'))
          return route.fulfill({ contentType: 'text/html; charset=utf-8', path: filePath('Sandbox') })
        if (request.method() === 'POST') {
          // 'lost' got there, and 'away' did not: this page is told the same of both.
          if (!['no', 'away'].includes(answer)) shelf.unshift(request.postDataJSON().play)
          if (answer === 'no') return route.fulfill({ status: 429, json: { error: 'busy' } })
          if (answer !== 'yes') return route.fulfill({ status: 502, body: 'a page of something in between' })
          return route.fulfill({ status: 201, json: {} })
        }
        return pathname.endsWith('/plays') ? route.fulfill({ json: { plays: shelf.slice(0, 50) } }) : route.fulfill({ status: 503, body: '' }) // prettier-ignore
      })
      const v = visitor(page, hasTouch)
      for (let n = 0; n < 8; n++) {
        const own = n % 2 === 0
        shelf = []
        await v.open(SITE)
        await page.evaluate(() => localStorage.clear())
        await reloaded(page)
        if (own) await madeWork(page, plain())
        const walks = Array.from({ length: 1 + Math.floor(roll(0, 5)) }, () => ['yes', 'no', 'lost', 'kept', 'away'][Math.floor(roll(0, 5))]) // prettier-ignore
        if (n < 2) walks.push('yes')
        if (n > 5) walks.push('away')
        for (const [k, fate] of walks.entries()) {
          answer = fate
          await page.evaluate(
            async ([mine, work, nth, sends]) => {
              const source = mine
                ? keptSource(kept[0])
                : {
                    work: (ROOM_MEASURES ? savingReadWork(work) : parseWork(work)).work,
                    id: 'abcdefgh',
                    kept: null,
                    played: 0,
                    cleared: 0,
                  }
              startPlay(source)
              playing.misses.push([0, nth, 0, 0])
              quitPlay()
              if (sends) await sendPlay()
              leavePlay()
              closeWorks()
            },
            [own, plain(), k, fate !== 'kept'],
          )
        }
        const others = n < 2 ? 50 : Math.floor(roll(0, n > 5 ? 30 : 70))
        const [one] = shelf
        for (let k = 0; k < others; k++) shelf.unshift({ ...(one ?? { v: 1, cleared: false, touch: true, goals: [], path: [[0, 8, 0]], misses: [] }), ms: 5000 + k }) // prettier-ignore
        await reloaded(page)
        await page.evaluate(
          ([mine, work]) =>
            showWorks('plays', {
              source: mine
                ? keptSource(kept[0])
                : {
                    work: (ROOM_MEASURES ? savingReadWork(work) : parseWork(work)).work,
                    id: 'abcdefgh',
                    kept: null,
                    played: 0,
                    cleared: 0,
                  },
            }),
          [own, plain()],
        )
        // A full list may have gone on without one that got there: then nothing is said of it.
        const sure = shelf.length < 50 ? ['kept', 'no', 'away'] : ['kept', 'no']
        const unsent = walks.filter((fate) => sure.includes(fate)).length,
          said = `${own ? 'own work' : 'another’s'}: ${walks}, then ${others} others (SEED=${seed})`
        if (shelf.length + unsent) await expect(v.works, said).toContainText('回分の記録')
        else await expect(v.works, said).toContainText('まだ歩いた記録がありません')
        const text = await v.works.textContent()
        expect(Number(text.match(/送っていない記録 (\d+) つ/)?.[1] ?? 0), said).toBe(unsent)
      }
    })

    test('P5: what cannot be read stays named, and a history that came short is said to be', async ({
      page,
      hasTouch,
    }) => {
      const { plain } = await samples()
      await serve(page)
      const v = visitor(page, hasTouch)
      await v.open(SITE)
      await page.evaluate(() => {
        localStorage.clear()
        localStorage.setItem(WORKS_KEY, '[{"work":')
      })
      await reloaded(page)
      for (let n = 0; n < 2; n++) {
        await v.press('作品')
        await expect(v.works, `works kept since: ${n}`).toContainText('開けない作品が残っています')
        await v.hit(page.locator('#worksClose'))
        await madeWork(page, plain({ title: 'あたらしい' }), [null, null])
      }
      const good = await madeWorld(page)
      for (const short of [false, true]) {
        const world = JSON.parse(good)
        if (short) world.past[0] = { diff: 7 }
        await page.evaluate((text) => {
          saveWorld = () => null
          localStorage.setItem(WORLD_KEY, text)
        }, JSON.stringify(world))
        await reloaded(page)
        const said = page.locator('#instruction')
        await expect(said).toContainText('前のつづきから始めます')
        await expect(said).toContainText(short ? 'とちゅうまで' : /^(?!.*とちゅう)/)
      }
      // More history than there is room for: the oldest steps go, and that is said, too.
      await page.evaluate(() => {
        for (let n = 0; n < 40; n++) {
          const was = new Map()
          for (let k = 0; k < 3000; k++) {
            const i = cell(700 + (k % 60), 1000 + Math.floor(k / 60))
            was.set(i, draft.get(i))
            setCell(i, n % 2 ? undefined : addItem(5, 0))
          }
          commit(was)
        }
        saveWorld()
      })
      await reloaded(page)
      await expect(page.locator('#instruction')).toContainText('とちゅうまで')
    })

    // Time stands still between these presses and moves on by as much as the test says.
    const hurried = async (page, hasTouch, name = 'Build') => {
      await page.clock.install()
      const v = visitor(page, hasTouch)
      await v.open(fileEntry(name), true)
      await page.clock.pauseAt(Date.now() + 60_000)
      await page.clock.runFor(3000)
      return { ...v, wait: (ms) => page.clock.runFor(ms) }
    }
    // Free land seen from above, each cell about 30 px wide: the middles of the cells round the middle of
    // the scene that a finger can reach, the nearest first.
    const land = (page) =>
      page.evaluate(() => {
        const [mx, my] = middle(),
          site = [742, 722]
        Object.assign(camera, { x: site[0], z: site[1], a: 0, p: 1.56, span: Math.min(40, height / 30) })
        bounds()
        render()
        const out = []
        for (let z = site[1] - 6; z <= site[1] + 6; z++)
          for (let x = site[0] - 6; x <= site[0] + 6; x++) {
            const i = cell(x, z),
              [u, w] = project(x + 0.5, z + 0.5, elevation(x + 0.5, z + 0.5))
            if (document.elementFromPoint(u, w)?.id === 'gl' && suitable(i) && !partAt(i)) out.push({ i, u, w, far: Math.hypot(u - mx, w - my) })
          }
        return out.toSorted((a, b) => a.far - b.far)
      }) // prettier-ignore
    const laid = (page, cells) => page.evaluate((all) => all.filter((i) => partAt(i)), cells)

    test('F1: one press after another each puts something down, and a finger that comes down twice does it once', async ({
      page,
      hasTouch,
    }) => {
      test.setTimeout(90_000)
      const v = await hurried(page, hasTouch)
      const roll = dice(6100 + screen[0])
      for (let n = 0; n < 5; n++) {
        await page.evaluate(() => {
          for (const i of draft.keys()) setCell(i)
          if (ROOM_MEASURES) savingReplaceBuildings([])
          past.length = 0
          placed = null
          choosePart(FLOOR)
        })
        await v.wait(2000)
        const cells = await land(page)
        const near = cells.slice(0, 9).toSorted(() => roll(-1, 1)),
          gaps = []
        for (const { u, w } of near) {
          await v.pressAt(u + roll(-3, 3), w + roll(-3, 3))
          gaps.push(Math.round(roll(120, 600)))
          await v.wait(gaps.at(-1))
        }
        const want = near.map(({ i }) => i).toSorted()
        expect((await laid(page, want)).toSorted(), `after ${gaps} ms (SEED=${seed})`).toEqual(want)
      }
      if (!hasTouch) return
      // On the border of two cells, again at once and a little beside it.
      for (let n = 0; n < 6; n++) {
        await page.evaluate(() => {
          for (const i of draft.keys()) setCell(i)
          if (ROOM_MEASURES) savingReplaceBuildings([])
          past.length = 0
          placed = null
          choosePart(ROOM_MEASURES ? FLOOR : BED)
        })
        await v.wait(2000)
        const cells = await land(page),
          a = cells[n],
          b = cells.find(({ i }) => i === a.i + 1)
        if (!b) continue
        const x = (a.u + b.u) / 2,
          gap = roll(30, 390)
        await v.pressAt(x - 2, a.w)
        await v.wait(gap)
        await v.pressAt(x + roll(1, 6), a.w + roll(-3, 3))
        expect(
          await page.evaluate(() => (ROOM_MEASURES ? totalChanges() : draft.size)),
          `again after ${Math.round(gap)} ms (SEED=${seed})`,
        ).toBe(1)
      }
      // What is made higher goes on by a step with every tap: there a second quick one is meant.
      await page.evaluate(() => {
        setMode('height')
        selectTool('raise')
      })
      await v.wait(2000)
      const [{ u, w }] = await land(page)
      const steps = await page.evaluate(() => past.length)
      await v.pressAt(u, w)
      await v.wait(200)
      await v.pressAt(u + 2, w + 1)
      expect(await page.evaluate(() => [tool, activeTerrain(), past.length]), 'made higher').toEqual([
        'raise',
        true,
        steps + 2,
      ])
    })

    // Everything that one press puts down, and every tool there is, as [mode, tool].
    const EVERY_TOOL = () => {
      const buttons = (list, name) => [...$(list).querySelectorAll(`[data-${name}]`)].map((node) => node.dataset[name])
      const outside = buttons('palette', 'tool').filter((id) => id !== 'move')
      return [
        ['surface', 'eraser'],
        ...outside.map((id) => [sculptTools.has(id) ? 'height' : 'surface', id]),
        ...buttons('parts', 'part').map(Number).filter((id) => id && id !== STAMP).map((id) => ['build', id]),
      ]
    } // prettier-ignore
    const hold = (page, [mode, id]) =>
      page.evaluate(
        ([m, t]) => {
          setMode(m)
          if (t === 'eraser') takeEraser()
          else if (m === 'build') choosePart(t)
          else selectTool(t)
        },
        [mode, id],
      )

    if (hasArrows(screen))
      test('a second press that changes nothing leaves the arrows, for all that can be put down, whatever was held before', async ({
        page,
        hasTouch,
      }) => {
        test.setTimeout(240_000)
        const v = await hurried(page, hasTouch, 'Sandbox')
        await page.evaluate(() => $('studio').onclick())
        const roll = dice(6400 + screen[0] + screen[1])
        const tools = await page.evaluate(EVERY_TOOL),
          pick = (list) => list[Math.floor(roll(0, list.length))]
        // Not the eraser, and not what lies on water only.
        const things = tools.filter(([mode, id]) => mode !== 'height' && !['eraser', 'stones'].includes(id))
        let seen = 0
        for (const [n, thing] of things.entries()) {
          await page.evaluate(() => {
            replaceDraft(new Map())
            past.length = future.length = 0
          })
          const before = n % 3 === 0 ? ['height', 'ramp'] : pick(tools)
          await hold(page, before)
          await hold(page, thing)
          await v.wait(2500)
          const cells = await land(page),
            { i, u, w } = cells[Math.floor(roll(0, 6))]
          // Grass is put where something else is.
          if (thing[1] === 'grass')
            await page.evaluate((at) => {
              for (let k = -3; k < 4; k++) setCell(at + k, 1)
            }, i)
          const gap = Math.round(roll() < 0.6 ? roll(60, 390) : roll(400, 2500)),
            way = roll(0, 2 * Math.PI),
            said = `${thing} after ${before}, again after ${gap} ms (SEED=${seed})`
          await v.pressAt(u, w)
          const steps = await page.evaluate(() => past.length)
          expect(steps, said + ': it was put down').toBe(1)
          await v.wait(gap)
          await v.pressAt(u + Math.cos(way) * roll(0, 6), w + Math.sin(way) * roll(0, 6))
          expect(await page.evaluate(() => past.length), said).toBe(1)
          await expect(page.locator('#nudgeRight'), said).toBeVisible()
          await v.wait(1000)
          const was = await page.evaluate(() =>
            ROOM_MEASURES ? [...new Set([...draft.keys(), ...roomPlan().byCell.keys()])] : [...draft.keys()],
          )
          if (thing[1] !== 'grass') expect(was, said).toContain(i)
          await v.hit(page.locator('#nudgeRight'))
          const now = await page.evaluate(() =>
            ROOM_MEASURES ? [...new Set([...draft.keys(), ...roomPlan().byCell.keys()])] : [...draft.keys()],
          )
          expect(now, said + ': it was moved').toHaveLength(was.length)
          expect(now.toSorted(), said + ': it was moved').not.toEqual(was.toSorted())
          seen++
        }
        expect(seen, 'the things that were put down').toBeGreaterThan(isRoomTest ? 10 : 15)
      })

    test('two quick presses with the eraser take one thing, from whichever side it is seen', async ({
      page,
      hasTouch,
    }) => {
      test.setTimeout(120_000)
      const v = await hurried(page, hasTouch)
      const roll = dice(6500 + screen[0] + screen[1])
      let behind = 0
      for (let n = 0; n < 14; n++) {
        const gap = Math.round(roll(60, 390))
        const [point, other] = await page.evaluate(
          ([a, p, span, shares]) => {
            replaceDraft(new Map())
            for (let z = 719; z < 726; z++)
              for (let x = 739; x < 746; x++)
                setCell(cell(x, z), addItem(0, (x + z) % 3 ? 7 : ROOM_MEASURES ? WALL : BED))
            choosePart(FLOOR)
            takeEraser()
            Object.assign(camera, { x: 742.5, z: 722.5, a, p, span })
            bounds()
            render()
            const [l, t, r, b] = freeScene()
            const at = shares.map(([c, d]) => [l + (r - l) * c, t + (b - t) * d]).filter(([x, y]) => document.elementFromPoint(x, y) === canvas)
            // Best a place where something else comes to light when the first thing is gone.
            const under = ([x, y]) => {
              const i = hit({ offsetX: x, offsetY: y })
              if (ROOM_MEASURES) {
                const top = topOf(i)
                if (!top?.bErase || top.bErase.kind === 'floor') return null
                const snap = worldBuildings.slice()
                savingEraseBuilding(top)
                const next = hit({ offsetX: x, offsetY: y })
                savingRollbackBuildings(snap)
                return next !== i
              }
              const old = draft.get(i)
              if (!(old >= 8)) return null
              setCell(i, addItem(0, FLOOR))
              const next = hit({ offsetX: x, offsetY: y })
              setCell(i, old)
              return next !== i
            }
            const found = at.find((q) => under(q)) ?? at.find((q) => under(q) === false)
            return [found, Boolean(found && under(found))]
          },
          [roll(-3, 3), roll(0.45, 1.2), roll(9, 16), Array.from({ length: 80 }, () => [roll(0.05, 0.95), roll(0.05, 0.95)])],
        ) // prettier-ignore
        behind += Number(other)
        await v.wait(2500)
        const things = () =>
          page.evaluate(() =>
            ROOM_MEASURES
              ? [...roomPlan().byCell.keys()].filter((ci) => partAt(ci) > FLOOR).length
              : [...draft].filter(([, value]) => Math.floor(value / 8) > FLOOR).length,
          )
        const before = await things()
        await v.pressAt(...point)
        await v.wait(gap)
        await v.pressAt(point[0] + roll(-2, 2), point[1] + roll(-2, 2))
        expect(await things(), `case ${n}, after ${gap} ms (SEED=${seed})`).toBe(before - 1)
        await v.wait(1500)
        await v.pressAt(...point)
        expect(await things(), `case ${n}: a press that is meant goes on (SEED=${seed})`).toBeLessThan(before)
      }
      expect(behind, 'places where another thing was behind').toBeGreaterThan(3)
    })

    test('a press on the scene that changes nothing says so, with every tool, on the map and beside it', async ({
      page,
      hasTouch,
    }) => {
      test.setTimeout(240_000)
      const v = await hurried(page, hasTouch, 'Sandbox')
      await page.evaluate(() => $('studio').onclick())
      const roll = dice(6600 + screen[0] + screen[1])
      const quiet = { map: 0, beside: 0 }
      for (const tool of await page.evaluate(EVERY_TOOL))
        for (const where of ['map', 'beside']) {
          await page.evaluate(() => {
            replaceDraft(new Map())
            past.length = future.length = 0
          })
          await hold(page, tool)
          await land(page)
          if (where === 'beside')
            await page.evaluate(
              ([k, span]) => {
                Object.assign(camera, [{ x: 0, z: 700 }, { x: W, z: 700 }, { x: 700, z: 0 }, { x: 700, z: H }][k], { span })
                bounds()
                render()
              },
              [Math.floor(roll(0, 4)), roll(20, 120)],
            ) // prettier-ignore
          for (let n = 0; n < 4; n++) {
            await v.wait(2500)
            const [x, y] = await page.evaluate(
              (shares) => {
                const [l, t, r, b] = freeScene()
                return shares
                  .map(([c, d]) => [l + (r - l) * c, t + (b - t) * d])
                  .find(([a, c]) => document.elementFromPoint(a, c) === canvas)
              },
              Array.from({ length: 40 }, () => [roll(0.02, 0.98), roll(0.02, 0.98)]),
            )
            const state = () => page.evaluate(() => [past.length, camera.x, camera.z, camera.span].join())
            const before = await state()
            // On the map twice at one place: the second one often finds nothing to do.
            for (let k = 0; k < 2; k++) {
              // The arrows for what the first one put down may have come under the finger.
              if (!(await page.evaluate(([a, c]) => document.elementFromPoint(a, c) === canvas, [x, y]))) break
              const was = await state()
              await v.pressAt(x, y)
              if ((await state()) === was) {
                quiet[where]++
                expect(await page.evaluate(() => message), `${tool}, ${where}, press ${k} at ${Math.round(x)}, ${Math.round(y)} (SEED=${seed})`).not.toBe('') // prettier-ignore
              }
              await v.wait(1200)
            }
            if (where === 'beside' && (await state()) !== before) break
          }
        }
      // A slope drawn over ground that is level already.
      await hold(page, ['height', 'ramp'])
      const flat = await land(page)
      const from = flat[0],
        to = flat.find(({ i }) => i === from.i + 4) ?? flat.find(({ i }) => i === from.i - 4)
      await page.evaluate((at) => {
        for (let k = -8; k < 9; k++) for (const j of corners(at + k)) writeHeight(j, 4)
      }, from.i)
      await v.wait(2500)
      const steps = await page.evaluate(() => past.length)
      if (hasTouch) await (await fingers(page)).drag([from.u, from.w], [to.u, to.w])
      else {
        await page.mouse.move(from.u, from.w)
        await page.mouse.down()
        await page.mouse.move(to.u, to.w, { steps: 8 })
        await page.mouse.up()
      }
      expect(await page.evaluate(() => [past.length, message !== '']), 'a slope over level ground').toEqual([
        steps,
        true,
      ])
      expect(quiet.map, 'presses that changed nothing').toBeGreaterThan(20)
      expect(quiet.beside, 'presses beside the map').toBeGreaterThan(20)
    })

    test('F1: a press that is not taken says why, and the next one is taken', async ({ page, hasTouch }) => {
      const v = await hurried(page, hasTouch)
      await page.evaluate(() => choosePart(FLOOR))
      const [{ i }] = await land(page)
      // From far away the first press comes near. A second one at once belongs to it.
      await page.evaluate((at) => {
        const [x, z] = pos(at)
        Object.assign(camera, { x, z, span: 150 })
        bounds()
        render()
      }, i)
      await v.wait(2000)
      const [x, y] = await page.evaluate(() => middle())
      const before = await page.evaluate(() => (ROOM_MEASURES ? totalChanges() : draft.size))
      const said = page.locator('#instruction')
      await v.pressAt(x, y)
      await v.wait(250)
      await v.pressAt(x, y)
      await v.wait(20)
      expect(await page.evaluate(() => (ROOM_MEASURES ? totalChanges() : draft.size))).toBe(before)
      await expect(said).toContainText('もう一度おしてね')
      await v.wait(420)
      await v.pressAt(x, y)
      expect(await page.evaluate(() => (ROOM_MEASURES ? totalChanges() : draft.size)), 'the next one is taken').toBe(
        before + 1,
      )
      if (!hasTouch) return
      // One finger rests on the sentence, another presses the scene.
      const hand = await fingers(page)
      const box = await page.locator('#notice').boundingBox()
      await v.wait(2000)
      const other = [x + 60, y + 40]
      await hand.start([[box.x + 5, box.y + 5]])
      await hand.start([[box.x + 5, box.y + 5], other])
      await hand.move([[box.x + 5, box.y + 5], other])
      await hand.end()
      await v.wait(50)
      expect(await page.evaluate(() => (ROOM_MEASURES ? totalChanges() : draft.size))).toBe(before + 1)
      await expect(said).toContainText('指1本で')
    })

    if (isRoomTest && hasArrows(screen)) {
      test('F1 (room furniture): fast presses place separate pieces and arrows move a chosen piece in one undo step', async ({
        page,
        hasTouch,
      }) => {
        const v = visitor(page, hasTouch)
        await v.open(fileEntry('Build'))
        await page.waitForFunction(() => furnKit.state === 'ready')
        await page.evaluate(() => {
          const b = structuredClone(worldBuildings[0])
          b.storeys[0].things = []
          savingCommitBuildings([b], { allowShrink: true })
          past.length = future.length = 0
          Object.assign(camera, { a: -0.785, p: 0.681, span: 12 })
          bounds()
          furnChoosePiece('wood_chair')
          render()
        })
        const pts = await page.evaluate(() => {
          const cl = roomPlan().clusters[0]
          return [
            [2, 2],
            [4, 2],
            [3, 4],
          ].map(([lx, lz]) => furnProject3(cl, [lx + 0.5, 0.05, lz + 0.5]))
        })
        // Three fast presses place 3 separate chairs (never blocked by fresh arrows).
        for (const [x, y] of pts) await v.pressAt(x, y)
        expect(await page.evaluate(() => worldBuildings[0].storeys[0].things.length)).toBe(3)
        // After 430 ms the arrows move the last placed chair and fold into its single undo step.
        const stepsBefore = await page.evaluate(() => past.length)
        const atBefore = await page.evaluate(() => [...furnChosenEntry().thing.at])
        const arrowId = await page.evaluate(() => ARROWS.find(([id]) => !$(id).hidden)?.[0])
        expect(arrowId).toBeTruthy()
        await v.hit(page.locator('#' + arrowId))
        const atAfter = await page.evaluate(() => [...furnChosenEntry().thing.at])
        expect(atAfter).not.toEqual(atBefore)
        expect(await page.evaluate(() => past.length)).toBe(stepsBefore)
        await v.press('1つもどす')
        expect(await page.evaluate(() => worldBuildings[0].storeys[0].things.length)).toBe(2)
      })
    }

    if (hasArrows(screen)) {
      test('F1: the arrows answer half a second after a thing was put down beside them', async ({ page, hasTouch }) => {
        const v = await hurried(page, hasTouch)
        await page.evaluate(() => choosePart(ROOM_MEASURES ? FLOOR : BED))
        // The free cell that is nearest to where the arrows come.
        const cells = await land(page)
        const count = () => page.evaluate(() => (ROOM_MEASURES ? totalChanges() : draft.size))
        const before = await count()
        await v.pressAt(cells[0].u, cells[0].w)
        await v.wait(1000)
        const arrow = await page.locator('#nudgeRight').boundingBox(),
          at = [arrow.x + arrow.width / 2, arrow.y + arrow.height / 2]
        await page.evaluate(() => {
          historyStep(true)
          future.length = 0
          steppedWith = ''
          choosePart(ROOM_MEASURES ? FLOOR : BED)
        })
        await v.wait(2000)
        const again = await land(page)
        const there = new Set(
          await page.evaluate(() =>
            ROOM_MEASURES ? [...new Set([...draft.keys(), ...roomPlan().byCell.keys()])] : [...draft.keys()],
          ),
        )
        const [near] = again.toSorted((a, b) => Math.hypot(a.u - at[0], a.w - at[1]) - Math.hypot(b.u - at[0], b.w - at[1])) // prettier-ignore
        // At first a finger that goes on building there builds: they are not in its way.
        await v.pressAt(cells[0].u, cells[0].w)
        await v.wait(150)
        await v.pressAt(near.u, near.w)
        expect(await count(), 'a second thing where the arrows are').toBe(before + 2)
        await page.evaluate(() => {
          for (let n = 0; n < 2; n++) historyStep(true)
          future.length = 0
          steppedWith = ''
          choosePart(ROOM_MEASURES ? FLOOR : BED)
        })
        await v.wait(2000)
        await land(page)
        await v.pressAt(near.u, near.w)
        await v.wait(430)
        await v.pressAt(...at)
        await v.wait(50)
        const now = (
          await page.evaluate(() =>
            ROOM_MEASURES ? [...new Set([...draft.keys(), ...roomPlan().byCell.keys()])] : [...draft.keys()],
          )
        ).filter((i) => !there.has(i))
        expect(now).toHaveLength(1)
        expect(now[0], 'it was moved').not.toBe(near.i)
      })

      test('F2: what is moved stays as it was made, whatever is set since', async ({ page, hasTouch }) => {
        test.setTimeout(90_000)
        const v = visitor(page, hasTouch)
        await v.open(fileEntry('Sandbox'))
        const roll = dice(6200 + screen[0])
        const TOOLS = { 地面: ['道', '岩はだ', '松の木'], 高さ: ['高くする', '低くする'] }
        const all = Object.entries(TOOLS).flatMap(([mode, tools]) => tools.map((tool) => [mode, tool]))
        const made = () =>
          page.evaluate(() => {
            const out = [...draft, ...raised].map(([, value]) => value)
            return [draft.size, raised.size, out.length, JSON.stringify(past.at(-1).elevations.map(([, old, now]) => (now ?? 0) - (old ?? 0)).toSorted())] // prettier-ignore
          })
        for (const [mode, tool] of all) {
          await page.evaluate(() => {
            replaceDraft(new Map())
            past.length = future.length = 0
          })
          await v.press(mode)
          const pick = (list) => list[Math.floor(roll(0, list.length))]
          const set = async (size, amount) => {
            await v.press('道具')
            await page.locator('#size').selectOption(size)
            if (mode === '高さ') await page.locator('#amount').selectOption(amount)
            await v.press('道具')
          }
          await v.press(tool)
          const first = pick(['1', '3', '5']),
            then = pick(['1', '3', '5'].filter((size) => size !== first))
          await set(first, '2')
          const spot = await page.evaluate(() => {
            const at = cell(742, 722)
            const [x, z] = pos(at)
            Object.assign(camera, { x: x + 0.5, z: z + 0.5, a: 0, p: 1.56, span: 40 })
            bounds()
            render()
            return project(x + 0.5, z + 0.5, elevation(x + 0.5, z + 0.5))
          })
          await v.pressAt(...spot)
          const before = await made()
          await set(then, '5')
          await v.hit(page.locator('#nudgeRight'))
          const said = `${tool}, ${first} wide, then set to ${then} (SEED=${seed})`
          if (mode === '地面') expect((await made())[0], said).toBe(before[0])
          else expect((await made())[3], said).toBe(before[3])
        }
      })

      test('F4: the map as it was at first says that nothing is lost, and the way back is at hand', async ({
        page,
        hasTouch,
      }) => {
        const v = visitor(page, hasTouch)
        await v.open(fileEntry('Build'))
        await madeWorld(page)
        await v.press('はじめの地図')
        const back = page.getByRole('button', { name: 'いまの地図', exact: true })
        await expect(back, 'without opening anything').toBeInViewport({ ratio: 1 })
        await expect(page.locator('#instruction')).toContainText('そのまま')
        await v.hit(back)
        await expect(page.locator('#instruction')).not.toContainText('はじめの地図')
        expect(await page.evaluate(() => original)).toBe(false)
        await v.press('メニュー')
        await expect(page.locator('#history').getByRole('button', { name: 'はじめの地図' })).toBeVisible()
      })

      test('F7: one step on can be pressed while the tools or the menu are open', async ({ page, hasTouch }) => {
        const v = visitor(page, hasTouch)
        await v.open(fileEntry('Build'))
        await madeWorld(page)
        for (const [list, tool] of [['道具'], ['道具', 'ベッド'], ['メニュー']]) {
          await v.press('1つもどす')
          if (tool) await v.press(tool)
          const redo = page.getByRole('button', { name: '1つすすめる', exact: true })
          await v.hit(v.button(list))
          await expect(redo, list).toBeInViewport({ ratio: 1 })
          const before = await page.evaluate(() => past.length)
          await v.hit(redo)
          expect(await page.evaluate(() => past.length), list).toBe(before + 1)
          await page.evaluate(() => openSheet(''))
        }
      })
    }

    if (screen[0] < 1000)
      test('F6: a finger that slips puts down one thing', async ({ page }) => {
        const v = visitor(page, true)
        await v.open(fileEntry('Build'))
        const hand = await fingers(page),
          roll = dice(6300 + screen[0])
        await v.press('ゆか')
        // As near as a phone shows the building at first, which is where a cell is smallest.
        for (const far of [4, 9, 12, 14, 16]) {
          await page.evaluate(() => {
            for (const i of draft.keys()) setCell(i)
            if (ROOM_MEASURES) savingReplaceBuildings([])
          })
          const [{ u, w }] = await land(page)
          // Over the border to the next cell, wherever in the cell the finger came down.
          const from = u + roll(4, 11)
          await hand.drag([from, w], [from + far, w + roll(-2, 2)], 4)
          expect(
            await page.evaluate(() => (ROOM_MEASURES ? totalChanges() : draft.size)),
            `${far} px (SEED=${seed})`,
          ).toBe(1)
        }
      })

    test('what the list of works says to press is there, on the page of the large map too', async ({
      page,
      hasTouch,
    }) => {
      const v = visitor(page, hasTouch)
      for (const name of ['3D', 'Sandbox', 'Build'])
        for (const making of [false, true]) {
          await v.open(fileEntry(name))
          await page.evaluate((on) => {
            // Something that cannot be read here is told of in the same list.
            localStorage.setItem(WORKS_KEY + '.left.1', '[{"work":')
            setEditing(on)
            openWorks()
          }, making)
          const text = (await v.works.locator('.hint').allTextContents()).join(' '),
            said = `${name}, ${making ? 'making' : 'looking'}: ${text}`
          expect(text).toContain('まだ作品がありません')
          expect(text).toContain('開けない作品が残っています')
          const names = [...text.matchAll(/(?:道具の|メニューの)?「([^」]*)」/g)].map(([words, button]) => [
            words,
            button,
          ])
          expect(names.length, said).toBeGreaterThan(0)
          for (const [words, button] of names) {
            // In the dialog itself, or on the page it lies over; what is in the list of tools, behind its button.
            const own = v.works.getByRole('button', { name: new RegExp(button) })
            if (await own.count()) continue
            await page.evaluate(() => closeWorks())
            if (words.startsWith('道具の')) await v.hit(page.locator('#toolsOpen'))
            if (words.startsWith('メニューの')) await v.hit(page.locator('#menuOpen'))
            await expect(
              page.locator('#bars').getByRole('button', { name: button, exact: true }),
              said,
            ).toBeInViewport()
            await page.evaluate(() => {
              openSheet('')
              openWorks()
            })
          }
        }
    })

    test('F3: no sentence names a control that is not on the screen', async ({ page, hasTouch }) => {
      test.setTimeout(150_000)
      const v = visitor(page, hasTouch)
      await v.open(fileEntry('Build'))
      const absent = () =>
        page.evaluate(() => {
          const text = $('instruction').textContent,
            bars = [...document.querySelectorAll('#bars button')].filter((node) => node.checkVisibility({ visibilityProperty: true })),
            seen = new Set(bars.map((node) => node.textContent.trim()))
          const out = [...text.matchAll(/(道具の|メニューの)?「([^」]*)」/g)]
            .filter(([, list, name]) => !seen.has(list ? list.slice(0, -1) : name))
            .map(([words]) => words)
          if (text.includes('矢印') && !bars.some((node) => node.closest('#nudge'))) out.push('矢印')
          return out.length ? [out, text] : null
        }) // prettier-ignore
      const TOOLS = { 地面: ['道', '岩はだ', '水', 'とび石', '松の木', '家', 'けしゴム'], 高さ: ['高くする', '坂道', 'けしゴム'], 建物: ['ゆか', 'かべ', 'ベッド', 'けしゴム'] } // prettier-ignore
      for (const [mode, tools] of Object.entries(TOOLS)) {
        await v.press(mode)
        await v.frame()
        expect(await absent(), mode).toBeNull()
        for (const tool of tools) {
          await v.press(tool)
          await v.frame()
          expect(await absent(), tool).toBeNull()
          await v.pressAt(...(await v.freePoint(dice(6400 + tool.length))))
          await v.frame()
          expect(await absent(), tool + ', used').toBeNull()
          await v.pressAt(...(await v.freePoint(dice(6450 + tool.length))))
          await v.frame()
          expect(await absent(), tool + ', used again').toBeNull()
        }
      }
      await page.evaluate(() => compare(true))
      await v.frame()
      expect(await absent(), 'the map as it was at first').toBeNull()
      await page.evaluate(() => {
        compare(false)
        localStorage.setItem(WORLD_KEY.replace(data.revision, '0123456789abcdef'), 'older')
        leftTold = false
        tellLeft()
      })
      await v.frame()
      expect(await absent(), 'something that cannot be read').toBeNull()
    })
  })

// What the review of the unit before found, where it found it: a list that was scrolled between two presses.
const FOUND = {
  '320x568': ['この端末から消す', 'もどす', (page) => page.evaluate(() => showWorks('detail', { source: keptSource(kept[0]) }))],
} // prettier-ignore
for (const [size, [asks, back, begin]] of Object.entries(FOUND))
  test.describe(`found on ${size}`, () => {
    test.use(onScreen(size.split('x').map(Number)))
    test('the first place pressed again after the list was scrolled: what that does comes back', async ({ page }) => {
      const { plain } = await samples()
      const sent = []
      await serve(page, { shelf: (method) => (method === 'GET' ? null : (sent.push(method), {})) })
      await page.clock.install()
      const v = visitor(page, true)
      await v.open(SITE, true)
      await page.clock.pauseAt(Date.now() + 60_000)
      const wait = (ms) => page.clock.runFor(ms)
      await madeWork(page, plain())
      const all = () => page.evaluate(() => JSON.stringify([localStorage.getItem(WORKS_KEY), playsStored({ id: 'mnopqrst' })])) // prettier-ignore
      // The end of the button that asks, with the list where the visitor has it.
      const end = (share) =>
        page.evaluate(
          ([text, right]) => {
            const node = [...$('worksBody').querySelectorAll('button')].find((other) => other.textContent === text)
            node.scrollIntoView({ block: 'nearest' })
            const { left, width: wide, top, height: tall } = node.getBoundingClientRect()
            return [left + (right ? wide - 20 : 20), top + tall / 2]
          },
          [asks, share],
        )
      const button = (name) => v.works.getByRole('button', { name: new RegExp(name + '$') })
      let taken = 0
      for (const up of [0, 20, 40, 60, 90]) {
        await page.evaluate(() => {
          closeWorks()
          if (playing) leavePlay()
        })
        await begin(page)
        await wait(2000)
        const before = await all()
        await end(false)
        await page.evaluate((by) => ($('worksBody').scrollTop -= by), up)
        const [x, y] = await end(false)
        await v.pressAt(x, y)
        await wait(1700)
        await v.hit(button('やめておく|送らない'))
        await wait(1700)
        await v.pressAt(...(await end(true)))
        await wait(1700)
        // The list is moved until the answer is where the first press was.
        const there = await page.evaluate(
          ([u, w]) => {
            const node = $('worksBody').querySelector('.sure button:not(.stay)'),
              { top, height: tall } = node.getBoundingClientRect()
            $('worksBody').scrollTop += top + tall / 2 - w
            return document.elementFromPoint(u, w) === node
          },
          [x, y],
        )
        await wait(1700)
        if (!there) continue
        taken++
        await v.pressAt(x, y)
        await wait(1700)
        await expect(button(back), 'it is seen at once').toBeInViewport({ ratio: 1 })
        await v.hit(button(back))
        await wait(9000)
        expect(await all(), `the list ${up} px up`).toBe(before)
        expect(sent, `the list ${up} px up`).toEqual([])
      }
      expect(taken, 'times the answer was at the first place').toBeGreaterThan(0)
    })
  })

// Words on the buttons, measured as they are drawn: at least 12 px, and inside the button.
for (const [width, height] of [
  [320, 568],
  [360, 640],
  [375, 553],
  [390, 844],
  [430, 739],
  [568, 320],
  [667, 331],
  [844, 280],
  [844, 390],
  [932, 350],
])
  // prettier-ignore
  test.describe(`words on buttons, ${width}x${height}`, () => {
    test.use(onScreen([width, height]))
    test('F5: every word on a button is inside it, large and dark enough to be read', async ({ page }) => {
      test.setTimeout(90_000)
      const { plain } = await samples()
      const v = visitor(page, true)
      await v.open(fileEntry('Build'))
      const wrong = () =>
        page.evaluate(() => {
          const out = []
          for (const button of document.querySelectorAll('#bars :is(button, select, #playHead, #playGoals span)')) {
            if (!button.checkVisibility({ visibilityProperty: true })) continue
            const box = button.getBoundingClientRect(),
              words = document.createTreeWalker(button, NodeFilter.SHOW_TEXT)
            while (words.nextNode()) {
              const node = words.currentNode
              if (!node.data.trim() || node.parentElement.closest('select, [aria-hidden]')) continue
              const range = document.createRange()
              range.selectNodeContents(node)
              const size = parseFloat(getComputedStyle(node.parentElement).fontSize)
              const name = button.textContent.trim().slice(0, 9)
              if (size < 12) out.push(`${name}: ${size} px`)
              for (const at of range.getClientRects())
                if (at.width && (at.left < box.left || at.right > box.right || at.top < box.top || at.bottom > box.bottom))
                  out.push(`${name} is out by ${Math.max(box.left - at.left, at.right - box.right, box.top - at.top, at.bottom - box.bottom).toFixed(1)} px`)
            }
          }
          return [...new Set(out)]
        }) // prettier-ignore
      const found = {}
      const look = async (state) => {
        await v.frame()
        const list = [...(await wrong()), ...(await faint(page, '#bars button'))]
        if (list.length) found[state] = list
      }
      const lists = async (state) => {
        for (const kind of ['', 'tools', 'view', 'menu']) {
          await page.evaluate((name) => openSheet(name), kind)
          await look(state + ' ' + kind)
        }
        await page.evaluate(() => openSheet(''))
      }
      const HOLD = { surface: ['paving', 'stones', 'tree', 'eraser'], height: ['raise', 'level', 'eraser'], build: ['BED', 'TABLE', 'eraser'] } // prettier-ignore
      for (const [mode, tools] of Object.entries(HOLD)) {
        await page.evaluate((name) => setMode(name), mode)
        await lists(mode)
        for (const tool of tools) {
          await page.evaluate(
            ([name, id]) =>
              id === 'eraser'
                ? takeEraser()
                : name === 'build'
                  ? ROOM_MEASURES
                    ? furnChoosePiece(id === 'BED' ? 'bed' : 'tavern_table')
                    : choosePart({ BED, TABLE }[id])
                  : selectTool(id),
            [mode, tool],
          )
          await look(mode + ' ' + tool)
        }
      }
      await page.evaluate(() => compare(true))
      await look('the first map')
      await page.evaluate(() => compare(false))
      await page.evaluate(
        (work) => startPlacing({ id: null, work: (ROOM_MEASURES ? savingReadWork(work) : parseWork(work)).work }),
        plain(),
      )
      await look('placing')
      await page.evaluate(() => {
        camera.x += 200
        bounds()
        request()
      })
      await look('placing, out of sight')
      await page.evaluate(() => cancelPlacing())
      await v.play(plain())
      await lists('a play')
      await page.evaluate(() => {
        playing.result = {}
        leavePlay()
        setEditing(false)
      })
      await lists('the wide view')
      expect(found).toEqual({})
    })
  })

test.describe('two pages', () => {
  test.use(onScreen([1280, 800]))
  test('what another page saved never takes the place of what is being made or walked here', async ({ page }) => {
    const { plain } = await samples()
    const v = visitor(page, false)
    await v.open(fileEntry('Build'))
    await page.evaluate(() => localStorage.clear())
    await reloaded(page)
    const theirs = await madeWorld(page),
      other = await page.evaluate(() =>
        [...(ROOM_MEASURES ? roomPlan().byCell.keys() : draft.keys())].toSorted((a, b) => a - b),
      )
    await page.evaluate(() => localStorage.clear())
    await reloaded(page)
    const cells = () =>
      page.evaluate(() => [...(ROOM_MEASURES ? roomPlan().byCell.keys() : draft.keys())].toSorted((a, b) => a - b))
    // The other page writes, and this one is told of it.
    const told = (text) => {
      localStorage.setItem(WORLD_KEY, text)
      dispatchEvent(new StorageEvent('storage', { key: WORLD_KEY, newValue: text }))
    }
    await page.evaluate(`globalThis.told = ${told}`)

    // Made a moment ago, and not on the device yet.
    const mine = await page.evaluate((text) => {
      const i = cell(750, 735)
      setCell(i, addItem(0, FLOOR))
      commit(new Map([[i, undefined]]), new Map())
      globalThis.told(text)
      return i
    }, theirs)
    expect(await cells(), 'just made').toContain(mine)
    await v.saved()

    // Under the finger.
    await page.evaluate(() => choosePart(FLOOR))
    await v.lookDownOn(mine)
    const [x, y] = await page.evaluate((i) => project(pos(i)[0] + 2.5, pos(i)[1] + 2.5, 0), mine)
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + 90, y, { steps: 6 })
    await page.evaluate((text) => globalThis.told(text), theirs)
    await page.mouse.up()
    expect(await cells(), 'being drawn').toContain(mine)
    expect((await cells()).length, 'being drawn').toBeGreaterThan(2)
    await v.saved()

    const drawn = await page.evaluate(() => localStorage.getItem(WORLD_KEY))

    // Behind a walk: it is taken over when the walk is over, and said then.
    await v.play(plain())
    const before = await cells()
    // First what cannot be read was let go of on a page that had nothing, and then something was made there.
    await page.evaluate((text) => {
      localStorage.removeItem(WORLD_KEY)
      dispatchEvent(new StorageEvent('storage', { key: WORLD_KEY, oldValue: 'damaged', newValue: null }))
      globalThis.told(text)
    }, theirs)
    expect(await cells(), 'behind a walk').toEqual(before)
    await page.evaluate(() => leavePlay())
    await expect.poll(cells, 'after it').toEqual(other)

    // In the background: it waits until someone looks, so that what is said of it is seen.
    await leave(page)
    await page.evaluate((text) => globalThis.told(text), drawn)
    expect(await cells(), 'in the background').toEqual(other)
    // Of several pages that could fill a gap, one does.
    const filled = await page.evaluate(() => {
      dispatchEvent(new StorageEvent('storage', { key: WORLD_KEY, oldValue: 'damaged', newValue: null }))
      return localStorage.getItem(WORLD_KEY)
    })
    expect(filled, 'after a gap that is filled').toBe(drawn)
    await comeBack(page)
    await expect(page.locator('#instruction')).toContainText('ほかの画面で作ったつづきに合わせました')
    expect(await cells(), 'looked at again').toContain(mine)
  })
})
