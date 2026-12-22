// Typing with a phone held sideways. A browser under test has no keyboard on the screen, so the page
// is told of one: the part of it that can be seen (visualViewport) becomes as low as a keyboard
// leaves it. What Safari itself does then only an iPhone shows.
const { test, expect } = require('@playwright/test')
const { seed, dice, samples, fileEntry, visitor, fingers } = require('./studio-kit.cjs')
test.use({ channel: 'chrome', hasTouch: true, isMobile: true })

const FIELD = 44
async function keyboard(page, height, offsetTop = 0) {
  await page.evaluate(
    ([seen, top]) => {
      for (const [name, value] of Object.entries({ height: seen, offsetTop: top }))
        if (value === null) delete visualViewport[name]
        else Object.defineProperty(visualViewport, name, { configurable: true, get: () => value })
      visualViewport.dispatchEvent(new Event('resize'))
    },
    [height, offsetTop],
  )
}
// Whether all of a node is in what the keyboard leaves to be seen, and nothing lies on it.
const seenIn = (locator) =>
  locator.evaluate((node) => {
    const { left, right, top, bottom } = node.getBoundingClientRect(),
      { height, offsetTop } = visualViewport
    if (!node.getClientRects().length || top < offsetTop - 1 || bottom > offsetTop + height + 1) return false
    const at = document.elementFromPoint((left + right) / 2, (top + bottom) / 2)
    return node === at || node.contains(at) || at.contains(node)
  })

const SCREENS = [[667, 331], [844, 280], [932, 350], [568, 256]] // prettier-ignore
for (const [width, height] of SCREENS)
  test.describe(`${width}x${height}`, () => {
    test.use({ viewport: { width, height } })
    test('M7: a work is named and posted without turning the phone', async ({ page }) => {
      test.setTimeout(60_000)
      const { plain } = await samples()
      const v = visitor(page, true)
      await v.open(fileEntry('Build'))
      const roll = dice(2500 + width)
      await v.press('作品')
      await v.choose('＋ いまの建物を作品にする')
      const names = { 題名: 'みなとの宿', なまえ: 'みなと', ひとこと: 'だんろのそばがあたたかいよ' }
      for (const [name, text] of Object.entries(names)) {
        const field = page.getByLabel(name)
        await field.tap()
        const left = Math.round(roll(FIELD + 8, 200)),
          top = Math.round(roll(0, 30))
        await keyboard(page, left, top)
        const said = `${name}, ${left} px left of the page at ${top} (SEED=${seed})`
        expect(await seenIn(field), said).toBe(true)
        expect(await seenIn(page.locator('.typed span')), said + ': its name').toBe(true)
        await page.keyboard.insertText(text)
        await page.keyboard.press('Enter')
        await expect(field, said + ': the keyboard is put away').not.toBeFocused()
        await keyboard(page, null)
        await expect(field).toHaveValue(text)
        expect(await seenIn(field), said + ': what was typed is seen').toBe(true)
      }
      await v.choose('この端末に残す')
      await page.evaluate((work) => {
        // The shelf is not here: it refuses once, and then takes the work.
        const answers = [{ problem: 'code' }, {}]
        postWork = (item, code) => {
          window.sent = [...(window.sent ?? []), code]
          const answer = answers.shift()
          if (!answer.problem) Object.assign(item, { id: 'abcdefgh', key: 'k' })
          return Promise.resolve({ item, ...answer })
        }
        return work
      }, plain())
      await page.evaluate(() => showWorks('post', { source: keptSource(kept[0]) }))
      const code = page.getByLabel('合言葉')
      await code.tap()
      await keyboard(page, 90)
      expect(await seenIn(code)).toBe(true)
      await page.keyboard.insertText('ちがう')
      await page.keyboard.press('Enter')
      await expect(code).not.toBeFocused()
      await keyboard(page, null)
      const refusal = v.works.getByRole('alert')
      await expect(refusal).not.toBeEmpty()
      expect(await seenIn(refusal), 'why it was refused is seen').toBe(true)
      // Typed once more, the reason still beside it.
      await code.tap()
      await keyboard(page, 110)
      expect(await seenIn(code)).toBe(true)
      expect(await seenIn(refusal), 'and is seen while it is put right').toBe(true)
      await code.fill('うみ')
      await page.keyboard.press('Enter')
      await expect(page.locator('#worksTitle')).not.toHaveText('棚に出す')
      expect(await page.evaluate(() => window.sent)).toEqual(['ちがう', 'うみ'])
    })

    test('M7: words that cannot be seen are replaced, never typed into', async ({ page }) => {
      const v = visitor(page, true)
      await v.open(fileEntry('Build'))
      await v.press('作品')
      await v.choose('＋ いまの建物を作品にする')
      const field = page.getByLabel('題名')
      await field.fill('むかしの題名')
      await field.blur()
      await field.tap()
      await keyboard(page, Math.round(dice(2600)(0, FIELD - 4)))
      await page.keyboard.insertText('あ')
      await page.keyboard.insertText('い')
      await expect(field).toHaveValue('あい')
      // Where it is seen, the finger puts the words where it wants them.
      await field.blur()
      await keyboard(page, null)
      await field.tap()
      await keyboard(page, 120)
      await field.press('End')
      await page.keyboard.insertText('う')
      await expect(field).toHaveValue('あいう')
    })
  })

test.describe('reading', () => {
  test.use({ hasTouch: true, isMobile: true })
  for (const [width, height] of [
    [320, 480],
    [375, 553],
    [667, 331],
    [932, 350],
  ])
    test(`L7: two fingers make the text of a dialog larger, never the page, ${width}x${height}`, async ({ page }) => {
      test.setTimeout(60_000)
      await page.setViewportSize({ width, height })
      const v = visitor(page, true)
      const { plain } = await samples()
      await v.open(fileEntry('Build'))
      const hand = await fingers(page),
        roll = dice(3500 + width)
      const page1 = () => page.evaluate(() => [visualViewport.scale, innerWidth, document.body.scrollWidth])
      const usual = await page1(),
        world = await v.world()
      const DIALOGS = {
        'the form': ['#worksBody', () => page.evaluate(() => (openWorks(), makeWork()))],
        'a work': ['#worksBody', async () => expect(await v.readFile(plain())).toBe('detail')],
        'the file of the world': ['#project', () => v.press('保存・読みこみ')],
      }
      for (const [name, [list, open]] of Object.entries(DIALOGS)) {
        await open()
        // How tall the letters are on the screen, and what does not fit in the width.
        const letters = () =>
          page.locator(list).evaluate((node) => {
            const small = [...node.querySelectorAll('small, p')].find((one) => one.textContent && one.offsetHeight)
            const range = document.createRange()
            range.setStart(small.firstChild, 0)
            range.setEnd(small.firstChild, 1)
            const box = node.getBoundingClientRect()
            const wide = [...node.querySelectorAll('button, input:not([type=file]), p, small, textarea, select')]
              .map((one) => [one.id || one.textContent.slice(0, 12), one.getBoundingClientRect()])
              .filter(([, r]) => r.width && (r.right > box.right + 1 || r.left < box.left - 1))
              .map(([what]) => what)
            return { tall: range.getBoundingClientRect().height, wide }
          })
        const plainly = await letters()
        let size = 1
        for (let n = 0; n < 5; n++) {
          const factor = n === 0 ? 1.6 : roll(0.5, 2.2),
            apart = roll(70, 110)
          const from = {
            x: width / 2 + roll(-20, 20),
            y: height / 2 + roll(-20, 20),
            spread: apart,
            angle: roll(-0.6, 0.6),
          }
          await hand.two(from, { ...from, spread: apart * factor }, 6)
          size = Math.min(2, Math.max(1, size * factor))
          const now = await letters(),
            said = `${name}, ${n}: ×${factor.toFixed(2)} → ${size.toFixed(2)} (SEED=${seed})`
          expect(now.tall / plainly.tall, said).toBeGreaterThan(size * 0.9)
          expect(now.tall / plainly.tall, said).toBeLessThan(size * 1.1)
          expect(now.wide, said + ': nothing is wider than the dialog').toEqual([])
          expect(await page1(), said + ': the page is as large as before').toEqual(usual)
        }
        await page.evaluate(() => sizeText(2))
        await v.hit(page.locator('dialog[open]').locator('#worksClose, form button'))
        await expect(page.locator('dialog[open]')).toHaveCount(0)
        expect(await page1(), name + ': after closing').toEqual(usual)
        await open()
        expect((await letters()).tall, name + ': as before when it opens again').toBeCloseTo(plainly.tall, 1)
        await v.hit(page.locator('dialog[open]').locator('#worksClose, form button'))
      }
      expect(await v.world()).toEqual(world)
    })
})

test('D10: a dialog opens with nothing in it chosen, and the keyboard goes through it from its first button', async ({
  page,
}) => {
  const v = visitor(page, true)
  await v.open(fileEntry('Sandbox'))
  const ringed = () =>
    page.evaluate(
      () =>
      [...document.querySelectorAll('dialog, dialog *')].filter((n) => n.matches(':focus-visible') && getComputedStyle(n).outlineStyle !== 'none').map((n) => n.id || n.textContent), // prettier-ignore
    )
  for (const [dialog, first] of [
    ['works', 'worksClose'],
    ['project', null],
  ]) {
    // Also when the page was last used with the keyboard: the ring is for what was gone to with it.
    for (const key of [null, 'Tab']) {
      if (key) await page.keyboard.press(key)
      await page.evaluate((id) => (id === 'works' ? openWorks() : openDialog($(id))), dialog)
      expect(await ringed(), dialog).toEqual([])
      expect(await page.evaluate(() => document.activeElement.id), dialog).toBe(dialog)
      await page.keyboard.press('Tab')
      const [node] = await ringed()
      if (first) expect(node, dialog).toBe(first)
      else expect(node, dialog).toBeTruthy()
      await page.keyboard.press('Escape')
      await expect(page.locator('#' + dialog)).toBeHidden()
    }
  }
})

test('D10: a list to choose from is as high as it is told to be, also in Safari', async ({ page }) => {
  await visitor(page, true).open(fileEntry('Build'))
  // iOS Safari gives the list of the system a height of its own; only one that is drawn here obeys.
  expect(
    await page.locator('select').evaluateAll((all) => all.filter((n) => getComputedStyle(n).appearance !== 'none').length), // prettier-ignore
  ).toBe(0)
})

test('D11: no field asks the browser for the names and addresses it knows', async ({ page }) => {
  const v = visitor(page, true)
  const { plain } = await samples()
  await v.open(fileEntry('Build'))
  const fields = () =>
    v.works
      .locator('input[type="text"]:not([readonly]), textarea')
      .evaluateAll((all) => all.map((node) => node.autocomplete))
  await v.press('宿屋の見本')
  await v.press('作品')
  await v.choose('＋ いまの建物を作品にする')
  const form = await fields()
  expect(form.length).toBeGreaterThan(2)
  expect(new Set(form)).toEqual(new Set(['off']))
  await page.evaluate(() => closeWorks())
  await v.readFile(plain())
  expect((await fields()).every((value) => value === 'off')).toBe(true)
})
