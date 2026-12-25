// What stands on the screen of a phone that is as low as its browser's bars leave it: every button can be
// read and pressed, and one that has been there stays where it is and answers.
const { test, expect } = require('@playwright/test')
const { seed, dice, samples, fileEntry, visitor } = require('./studio-kit.cjs')
test.use({ channel: 'chrome', hasTouch: true, isMobile: true, actionTimeout: 6000 })

const LOW = [[320, 454], [320, 490], [375, 553], [390, 664], [568, 256], [568, 320], [667, 331], [844, 280], [844, 390]] // prettier-ignore
for (const [width, height] of LOW)
  test.describe(`${width}x${height}`, () => {
    test.use({ viewport: { width, height } })

    test('every button can be read and pressed with the tools open, whatever stands beside them', async ({ page }) => {
      test.setTimeout(90_000)
      const v = visitor(page, true)
      await v.open(fileEntry('Sandbox'))
      await page.evaluate(() => $('studio').onclick())
      for (const mode of ['surface', 'height', 'build'])
        for (const beside of ['nothing', 'one step on', 'the map as it was']) {
          await page.evaluate(
            ([m, b]) => {
              replaceDraft(new Map())
              for (const i of [cell(735, 735), cell(736, 735)]) {
                setCell(i, addItem(0, FLOOR))
                commit(new Map([[i, undefined]]), new Map())
              }
              setMode(m)
              openSheet('')
              if (b === 'one step on') historyStep(true)
              if (b === 'the map as it was') compare(true)
              openSheet('tools')
              render()
            },
            [mode, beside],
          )
          const name = { nothing: null, 'one step on': '1つすすめる', 'the map as it was': 'いまの地図' }[beside]
          if (name) await expect(v.button(name), `${mode}, ${name}`).toBeInViewport({ ratio: 1 })
          await v.fits(`${mode}, tools open, ${beside}`)
          if (name) await v.hit(v.button(name))
          if (name) expect(await page.evaluate(() => [future.length, original]), `${mode}, ${name}`).toEqual([0, false])
        }
    })

    test('what is to be found stands on its board, found or not', async ({ page }) => {
      const { plain } = await samples()
      const v = visitor(page, true)
      await v.open(fileEntry('Sandbox'))
      await v.play(plain())
      const goals = await page.evaluate(() => [...GOALS])
      for (let n = 0; n < goals.length; n++)
        for (const found of [false, true]) {
          const out = await page.evaluate(
            ([some, all]) => {
              playing.work = { ...playing.work, goals: some }
              playing.left = all ? [] : some
              drawGoals()
              const board = $('playGoals').getBoundingClientRect()
              return [...$('playGoals').children]
                .map((node) => [node.textContent, node.getBoundingClientRect()])
                .filter(([, q]) => q.left < board.left || q.right > board.right || q.top < board.top || q.bottom > board.bottom)
                .map(([text]) => text)
            },
            [[0, 1, 2].map((k) => goals[(n + k) % goals.length]), found],
          ) // prettier-ignore
          expect(out, `${goals[n]} first, found: ${found}`).toEqual([])
        }
    })

    test('a button that has been on the screen answers, though another one came beside it', async ({ page }) => {
      test.setTimeout(90_000)
      await page.clock.install()
      const v = visitor(page, true)
      await v.open(fileEntry('Sandbox'), true)
      await page.clock.pauseAt(Date.now() + 60_000)
      const wait = (ms) => page.clock.runFor(ms),
        roll = dice(8300 + width + height)
      await wait(3000)
      const names = ['見まわす', '道具', '見かた', 'メニュー']
      for (let n = 0; n < 14; n++) {
        const tool = await page.evaluate((share) => {
          // As on a page that was just opened: nothing has been in the hand yet.
          setEditing(false)
          setEditing(true)
          lastTool = null
          setMode(['surface', 'height', 'build'][Math.floor(share * 3)])
          openSheet('')
          const all = [...$(building ? 'parts' : 'palette').querySelectorAll('button:not([hidden], [data-tool=move], [data-part="0"], [data-part="-2"])')] // prettier-ignore
          return all[Math.floor(((share * 97) % 1) * all.length)].id || all[Math.floor(((share * 97) % 1) * all.length)].textContent // prettier-ignore
        }, roll())
        await wait(3000)
        await v.hit(page.locator('#toolsOpen'))
        await wait(2000)
        const before = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll('#look, #toolsOpen, #viewOpen, #menuOpen')].map((node) => [node.id, node.getBoundingClientRect().toJSON()]))) // prettier-ignore
        const node = page.locator('#palette button, #parts button').filter({ hasText: tool, visible: true }).first()
        await node.scrollIntoViewIfNeeded()
        const at = await node.boundingBox()
        await v.pressAt(at.x + at.width / 2, at.y + at.height / 2)
        const gap = Math.round([60, 250, 500, 900][n % 4] + roll(0, 60)),
          name = names[Math.floor(roll(0, names.length))],
          said = `${tool}, then ${name} after ${gap} ms (SEED=${seed})`
        await wait(gap)
        const now = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll('#look, #toolsOpen, #viewOpen, #menuOpen')].map((other) => [other.id, other.getBoundingClientRect().toJSON()]))) // prettier-ignore
        expect(now, said + ': none has moved').toEqual(before)
        await v.hit(page.getByRole('button', { name, exact: true }))
        expect(await page.evaluate(() => [guard.refused > performance.now() - 40, document.querySelector('.notyet')?.id]), said).toEqual([false, undefined]) // prettier-ignore
        expect(await page.evaluate(() => [sheet, tool === 'move' || part === 0]), said).toEqual(name === '見まわす' ? ['', true] : [{ 道具: 'tools', 見かた: 'view', メニュー: 'menu' }[name], expect.any(Boolean)]) // prettier-ignore
      }
    })

    if (width > height)
      test('held sideways, an empty hand takes no more of the scene than its buttons', async ({ page }) => {
        const v = visitor(page, true)
        await v.open(fileEntry('Sandbox'))
        await page.evaluate(() => $('studio').onclick())
        const [board, ...inIt] = await page.evaluate(() => [$('hand'), $('look'), $('eraser'), $('toolsOpen')].map((node) => node.getBoundingClientRect().toJSON())) // prettier-ignore
        const between = Math.max(...inIt.map(({ bottom }) => bottom)) - Math.min(...inIt.map(({ top }) => top))
        expect(
          between - inIt.reduce((sum, { height: high }) => sum + high, 0),
          'between its three buttons',
        ).toBeLessThan(12)
        expect(board.height - between, 'above and below them').toBeLessThan(12)
      })

    test('a button that was moved by the bars of the browser answers at its new place', async ({ page }) => {
      await page.clock.install()
      const v = visitor(page, true)
      await v.open(fileEntry('Sandbox'), true)
      await page.clock.pauseAt(Date.now() + 60_000)
      const wait = (ms) => page.clock.runFor(ms),
        roll = dice(8400 + width + height)
      await page.evaluate(() => $('studio').onclick())
      await wait(3000)
      for (let n = 0; n < 8; n++) {
        const other = height + Math.round(roll(10, 70)) * (n % 2 ? 0 : 1),
          gap = Math.round(roll(30, 700))
        const [id, open] = [['toolsOpen', 'tools'], ['viewOpen', 'view'], ['menuOpen', 'menu']][Math.floor(roll(0, 3))] // prettier-ignore
        await page.evaluate(() => {
          openSheet('')
          // Whoever was here last pressed the scene, a while ago.
          guard.last = { x: innerWidth / 2, y: 60, at: performance.now() - 3000 }
        })
        await wait(2500)
        const was = await page.locator('#' + id).boundingBox()
        await page.setViewportSize({ width, height: other })
        await expect.poll(async () => (await page.locator('#' + id).boundingBox()).y === was.y).toBe(false)
        await expect.poll(() => page.evaluate(() => canvas.clientHeight === height)).toBe(true)
        await wait(gap)
        await v.hit(page.locator('#' + id))
        expect(await page.evaluate(() => sheet), `${id}, ${gap} ms after ${height} became ${other} (SEED=${seed})`).toBe(open) // prettier-ignore
      }
    })
  })
