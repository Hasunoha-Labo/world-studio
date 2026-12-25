// Every screen of the studio on every size it is used at: a finger can use each control, nothing
// lies on a control or on a sentence, what the page answers is seen at once, and what the visitor
// is acting on (a work being put down, a room being played) is on the free scene.
const { test, expect } = require('@playwright/test')
const { LAYOUT_SIZES, seed, dice, samples, fileEntry, visitor, fingers } = require('./studio-kit.cjs')
test.use({ channel: 'chrome' })

for (const [size, screen] of LAYOUT_SIZES) {
  test.describe(size, () => {
    test.use(screen)

    test('the wide view and the editor: every bar, in every mode', async ({ page, hasTouch }) => {
      test.setTimeout(120_000)
      const v = visitor(page, hasTouch)
      await v.open(fileEntry('3D'))
      await v.fits('the wide view')
      await v.press('つくる')
      await v.fits('the editor, entered from the wide view')
      await v.open(fileEntry('Sandbox'))
      for (const [mode, tool] of [
        ['地面', '道'],
        ['高さ', '高くする'],
        ['建物', 'かべ'],
      ]) {
        await v.press(mode)
        await v.fits(mode)
        await v.press(tool)
        await v.pressAt(...(await v.freePoint(dice(940))))
        await v.fits(mode + ', after ' + tool)
      }
      for (const view of ['外から見る', '歩いてみる', '中をつくる']) {
        await v.press(view)
        await v.fits('建物, ' + view)
      }
      await v.press('保存・読みこみ')
      await v.fits('the design dialog')
    })

    test('no control moves when the page says something else', async ({ page, hasTouch }) => {
      const v = visitor(page, hasTouch)
      const roll = dice(943)
      await v.open(fileEntry('Sandbox'))
      for (const [mode, tool] of [
        ['地面', '道'],
        ['高さ', '高くする'],
        ['建物', 'かべ'],
      ]) {
        await v.press(mode)
        await v.press(tool)
        await v.frame()
        const lengths = [0, 1, 40, ...Array.from({ length: 30 }, () => Math.floor(roll(1, 40)))]
        const moved = await page.evaluate((all) => {
          const said = document.getElementById('instruction')
          const places = () =>
            [...document.querySelectorAll('button, select')]
              .filter((control) => control.checkVisibility())
              .map((control) => {
                const { x, y } = control.getBoundingClientRect()
                return `${control.textContent.trim().slice(0, 8)} ${Math.round(x)} ${Math.round(y)}`
              })
          const was = said.textContent
          const before = places()
          const out = all.flatMap((length) => {
            said.textContent = '高'.repeat(length)
            return places()
              .filter((place, k) => place !== before[k])
              .map((place) => `${length} letters: ${place}`)
          })
          said.textContent = was
          return out
        }, lengths)
        expect(moved, `${mode} (SEED=${seed})`).toEqual([])
      }
    })

    test('the height of the pressed cell is told beside it, clear of every bar', async ({ page, hasTouch }) => {
      const v = visitor(page, hasTouch)
      const touch = hasTouch ? await fingers(page) : null
      const roll = dice(942)
      await v.open(fileEntry('Sandbox'))
      await v.press('高さ')
      await v.press('高くする')
      let told = 0
      const points = 12
      for (let n = 0; n < points; n++) {
        const [x, y] = await v.freePoint(roll)
        // A mouse shows it wherever it points, a finger while it draws.
        if (touch) {
          await touch.start([[x, y]])
          await touch.move([[x + 6, y]])
          await touch.move([[x + 12, y]])
        } else await v.pressAt(x, y)
        await v.frame()
        expect(await v.covered(), 'pressed at ' + [x, y]).toEqual([])
        if (await page.locator('#altitude').isVisible()) told++
        await touch?.end()
      }
      // Hidden only where nothing near the cell is free.
      expect(told, 'of ' + points + ' presses').toBeGreaterThan(points * 0.7)
    })

    test('works: making one, each refusal, and each question before something is lost', async ({ page, hasTouch }) => {
      test.setTimeout(120_000)
      const v = visitor(page, hasTouch)
      const { plain } = await samples()
      // A visitor presses a button wherever it is on the screen, also at the very edge of it.
      const chooseAt = async (edge, name) => {
        await v.works
          .getByRole('button', { name, exact: true })
          .evaluate((node, block) => node.scrollIntoView({ block }), edge)
        await v.choose(name)
      }
      // What the page says is seen without looking for it: all of it, but for a fraction of a pixel.
      const says = async (told, text) => {
        await expect(told).toContainText(text)
        await expect(told, 'in view: ' + text).toBeInViewport({ ratio: 0.95 })
      }
      await v.open(fileEntry('Build'))
      await v.press('作品')
      await v.fits('works, none yet')
      await v.choose('＋ いまの建物を作品にする')
      await v.fits('the form')
      // Refused for what is missing at the top of the form: the sentence is seen where the page stands.
      await chooseAt('start', 'この端末に残す')
      await says(v.works.getByRole('alert'), '題名を 1〜20 文字で入れてね。')
      await v.fits('the form, no title')
      await page.getByLabel('題名').fill('灯台の見える宿')
      await chooseAt('end', 'この端末に残す')
      await says(v.works.getByRole('alert'), 'なまえを 1〜12 文字で入れてね。')
      await v.fits('the form, no name')
      // Refused for one choice too many, in the middle of the form.
      for (const edge of ['start', 'end']) {
        await chooseAt(edge, 'だんろ')
        await says(v.works.getByRole('alert'), 'さがすものを 1つから 3つ えらんでね。')
      }
      await v.fits('the form, a fourth goal')
      // A sideways phone's keyboard leaves a band about 50 high: a field and its name fit in it together.
      if (page.viewportSize().height < 480)
        for (const name of ['題名', 'なまえ', 'ひとこと']) {
          const field = page.getByLabel(name)
          await field.focus()
          const tall = await field.evaluate((node) => {
            const label = node.closest('label').querySelector('span').getBoundingClientRect()
            const box = node.getBoundingClientRect()
            return Math.max(label.bottom, box.bottom) - Math.min(label.top, box.top)
          })
          expect(tall, name + ': the field and its name, together').toBeLessThanOrEqual(50)
        }
      await page.getByLabel('なまえ').fill('みなと')
      await v.choose('この端末に残す')
      await says(v.works.getByRole('status'), 'この端末に残しました')
      await v.fits('a work')
      await chooseAt('end', 'この端末から消す')
      await says(v.works.locator('.sure'), 'このページを閉じるまではもどせます')
      await v.fits('delete it?')
      await v.choose('やめておく')
      await v.choose('みんなの歩き方を見る')
      await v.fits('walks, none yet')
      await v.choose('もどる')
      await v.choose('もどる')
      await v.fits('works, one kept')
      // A file that is no work: refused on the list.
      expect(await v.readFile({ ...plain(), rows: ['<'] })).toBe('list')
      await v.fits('a file that is no work')
    })

    test('a play: the room being played is on the free scene, outside and inside', async ({ page, hasTouch }) => {
      test.setTimeout(120_000)
      const v = visitor(page, hasTouch)
      const { plain } = await samples()
      await v.open(fileEntry('Sandbox'))
      // The largest work the rules allow, and a small one.
      const SIDE = 16
      const hall = [
        '#'.repeat(SIDE),
        ...Array.from(
          { length: SIDE - 2 },
          (_r, r) => '#' + (r ? '.'.repeat(SIDE - 2) : 'b' + '.'.repeat(SIDE - 3)) + '#',
        ),
        '#'.repeat(SIDE / 2) + 'd' + '#'.repeat(SIDE / 2 - 1),
      ]
      for (const [name, work] of [
        ['a small work', plain()],
        ['the largest work', plain({ rows: hall, goals: ['b'] })],
      ]) {
        expect(await v.readFile(work), name).toBe('detail')
        await v.choose('あそぶ')
        const room = () =>
          page.evaluate(() => {
            const { x, z } = playing.ground,
              { rows } = playing.work
            const [wx, wz] = pos(walker.at)
            return { box: [x, z, x + rows[0].length, z + rows.length], walker: [wx, wz, wx + 1, wz + 1] }
          })
        const outside = await room()
        expect(await v.hiddenOf(outside.box), name + ': the building, from outside').toEqual([])
        expect(await v.hiddenOf(outside.walker), name + ': the visitor, outside').toEqual([])
        await v.fits(name + ', play outside')
        await v.walkIn()
        await v.frame()
        const inside = await room()
        expect(await v.hiddenOf(inside.walker), name + ': the visitor, inside').toEqual([])
        await v.fits(name + ', play inside')
        await v.hit(page.locator('#playQuit'))
        await v.fits(name + ', stop here?')
        await v.choose('やめる')
        await v.fits(name + ', result')
        await v.choose('おわる')
        await v.fits(name + ', after the play')
        await v.choose('この端末から消す')
        await v.choose('消す')
      }
    })

    test('putting a work down: where it will stand is on the free scene, also turned and moved', async ({
      page,
      hasTouch,
    }) => {
      test.setTimeout(120_000)
      const v = visitor(page, hasTouch)
      const { plain } = await samples()
      await v.open(fileEntry('Build'))
      const frame = () =>
        page.evaluate(() => {
          const [left, top, w, h] = stampFrame(stamp.at)
          return [left, top, left + w, top + h]
        })
      for (const [name, work] of [
        ['a small work', plain()],
        [
          'a long work',
          plain({
            rows: ['#'.repeat(16), '#b' + '.'.repeat(13) + '#', '#'.repeat(8) + 'd' + '#'.repeat(7)],
            goals: ['b'],
          }),
        ],
      ]) {
        expect(await v.readFile(work), name).toBe('detail')
        await v.choose('自分のワールドに置く')
        await expect(page.locator('#stampBar')).toBeVisible()
        expect(await v.hiddenOf(await frame()), name + ': where it will stand').toEqual([])
        await v.fits(name + ', placing')
        for (let turn = 1; turn <= 4; turn++) {
          await v.press('向きを変える')
          expect(await v.hiddenOf(await frame()), name + ': turned ' + turn + ' times').toEqual([])
          await v.fits(name + ', turned ' + turn + ' times')
        }
        // Moved by presses on the scene, wherever it is free: its outermost places, where a bar is
        // nearest, and some between them.
        const roll = dice(941)
        for (const at of [...(await v.sceneEnds()), await v.freePoint(roll), await v.freePoint(roll)]) {
          await v.pressAt(...at)
          await v.frame()
          expect(await v.hiddenOf(await frame()), name + ': moved to ' + at).toEqual([])
          await v.fits(name + ', moved to ' + at)
        }
        // And wherever else on the map it is moved to, its edges and corners first: too many to press.
        // The page may be saying something in passing, which then goes and leaves its lasting words.
        for (const side of ['along', 'across']) {
          const cells = [0, 0.5, 1].flatMap((x) => [0, 0.5, 1].map((z) => [x, z]))
          for (let n = 0; n < 40; n++)
            cells.push([roll(), roll()], [Math.round(roll()), roll()], [roll(), Math.round(roll())])
          const places = await page.evaluate(
            (all) =>
              all.map(([x, z]) => {
                notifyEdit('…')
                moveStamp(cell(Math.floor(x * (W - 1)), Math.floor(z * (H - 1))))
                notifyEdit('')
                drawEditor()
                const [left, top, w, h] = stampFrame(stamp.at)
                const shown = [
                  [left, top],
                  [left + w, top],
                  [left, top + h],
                  [left + w, top + h],
                ].every((corner) => {
                  const [u, t] = project(...corner, elevation(...corner))
                  return document.elementFromPoint(u, t)?.id === 'gl'
                })
                return { left, top, shown, onMap: left >= 0 && top >= 0 && left + w <= W && top + h <= H }
              }),
            cells,
          )
          expect(
            places.filter((place) => !place.shown || !place.onMap),
            `${name}, ${side}: hidden, or not all of it on the map (SEED=${seed})`,
          ).toEqual([])
          await v.press('向きを変える')
        }
        await v.press('置くのをやめる')
        await v.fits(name + ', not placed')
        await v.press('作品')
        await v.hit(v.works.locator('.card:not(.gone)').first())
        await v.choose('この端末から消す')
        await v.choose('消す')
      }
    })
  })
}
