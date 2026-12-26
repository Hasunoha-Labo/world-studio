// The promises of a world's file (world-file-keep.cjs) in Chrome, with a mouse, and what the keyboard of a phone held
// sideways leaves of its dialog.
const { test, expect } = require('@playwright/test')
const { seed, dice, fileEntry, visitor } = require('./studio-kit.cjs')
const { keepTests, reasonTests } = require('./world-file-keep.cjs')
test.use({ channel: 'chrome' })

test.describe('with a mouse', () => {
  test.use({ viewport: { width: 1280, height: 800 } })
  keepTests({ files: 100, touch: false })
})

test.describe('a phone held sideways', () => {
  test.use({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true })
  test('the strip a keyboard leaves shows the name that is typed and what it is', async ({ page }) => {
    const v = visitor(page, true)
    await v.open(fileEntry('Sandbox'))
    const roll = dice(3800)
    await v.press('保存・読みこみ')
    const keyboard = (left) =>
      page.evaluate((height) => {
        if (height === null) delete visualViewport.height
        else Object.defineProperty(visualViewport, 'height', { configurable: true, get: () => height })
        visualViewport.dispatchEvent(new Event('resize'))
      }, left)
    const inSight = (node, left) =>
      node.evaluate((el, height) => {
        const { left: x0, right, top, bottom } = el.getBoundingClientRect()
        if (!el.getClientRects().length || top < -1 || bottom > height + 1) return false
        const at = document.elementFromPoint((x0 + right) / 2, (top + bottom) / 2)
        return el === at || el.contains(at) || at?.contains(el)
      }, left)
    for (const [id, text] of [
      ['#mapTitle', 'みなとの道'],
      ['#mapAuthor', 'みなと'],
    ]) {
      const field = page.locator(id)
      await field.tap()
      const left = Math.round(roll(60, 200)),
        said = `${id}, ${left} px left (SEED=${seed})`
      await keyboard(left)
      expect(await inSight(field, left), said).toBe(true)
      expect(await inSight(page.locator('#project .typed span'), left), said + ': its name').toBe(true)
      await page.keyboard.insertText(text)
      await page.keyboard.press('Enter')
      await keyboard(null)
      await expect(field).toHaveValue(text)
      await expect(page.locator('#project')).not.toHaveClass(/typing/)
    }
    await expect(page.locator('#save')).toBeEnabled()
  })
})

reasonTests()
