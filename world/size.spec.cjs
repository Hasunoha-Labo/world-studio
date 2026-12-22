// The page stays at its size. Chrome does not enlarge a page as Safari does, so what is looked at
// here is what Safari goes by (seen on an iPhone, iOS 27.2): two quick taps enlarge the page wherever
// nothing answers a click, and where something does unless `touch-action` forbids it. And the way
// back, for a page that is enlarged all the same.
const { test, expect } = require('@playwright/test')
const { LAYOUT_SIZES, seed, dice, samples, fileEntry, visitor } = require('./studio-kit.cjs')
test.use({ channel: 'chrome' })

// Makes every element remember that it was told to answer clicks.
const noteClicks = (page) =>
  page.addInitScript(() => {
    window.answering = new WeakSet()
    const add = EventTarget.prototype.addEventListener
    EventTarget.prototype.addEventListener = function (kind, ...rest) {
      if (kind === 'click' && this instanceof Element) window.answering.add(this)
      return add.call(this, kind, ...rest)
    }
  })
// The places where two quick taps would enlarge the page: of the middle of everything that is on the
// screen, whether it can be pressed or not, and of generated ones.
const enlarging = (page, places) =>
  page.evaluate((shares) => {
    const middles = [...document.querySelectorAll('body *')]
      .filter((node) => node.checkVisibility({ visibilityProperty: true }))
      .map((node) => node.getBoundingClientRect())
      .map(({ left, top, width, height }) => [left + width / 2, top + height / 2])
    const points = [...middles, ...shares.map(([a, b]) => [a * innerWidth, b * innerHeight])]
    const out = new Set()
    let looked = 0
    for (const [x, y] of points) {
      const at = document.elementFromPoint(x, y)
      if (!at) continue
      looked++
      const chain = []
      for (let up = at; up; up = up.parentElement) chain.push(up)
      const name = at.id || at.tagName + ' ' + at.textContent.trim().slice(0, 12)
      if (!chain.some((node) => node.onclick || window.answering.has(node))) out.add(name + ': nothing answers a click')
      if (chain.every((node) => ['auto', 'pinch-zoom'].includes(getComputedStyle(node).touchAction)))
        out.add(name + ': two taps are not forbidden')
    }
    return { looked, wrong: [...out] }
  }, places)

for (const [size, screen] of LAYOUT_SIZES.filter(([, { hasTouch }]) => hasTouch))
  test.describe(size, () => {
    test.use(screen)
    test('two quick taps enlarge the page nowhere, whatever is on the screen', async ({ page }) => {
      test.setTimeout(120_000)
      const { plain } = await samples()
      const roll = dice(4200 + screen.viewport.height)
      const v = visitor(page, true)
      await noteClicks(page)
      const look = async (state) => {
        const places = Array.from({ length: 60 }, () => [roll(), roll()])
        const { looked, wrong } = await enlarging(page, places)
        expect(looked, state).toBeGreaterThan(60)
        expect(wrong, `${state} (SEED=${seed})`).toEqual([])
      }
      for (const name of ['3D', 'Sandbox']) {
        await v.open(fileEntry(name))
        await look(name)
      }
      await v.open(fileEntry('Build'))
      await page.evaluate(() => {
        while (past.length) historyStep(true)
      })
      await expect(page.locator('#undo')).toBeDisabled()
      await look('nothing to take back')
      for (const list of ['build', 'view', 'menu']) {
        await page.evaluate((which) => openSheet(which), list)
        await look('the list ' + list)
      }
      await page.evaluate(() => openSheet(''))
      await v.press('保存・読みこみ')
      await look('the world’s file')
      await page.evaluate(() => $('project').close())
      expect(await v.readFile(plain())).toBe('detail')
      await look('a work')
      await v.choose('この端末から消す')
      await look('a question')
      await page.evaluate(() => showWorks('post', { source: keptSource(kept[0]) }))
      await look('the pass phrase')
      await page.evaluate(() => startPlay(keptSource(kept[0])))
      await look('a play')
      await page.evaluate(() => finishPlay())
      await look('its end')
    })
  })

test.describe('a page that is enlarged all the same', () => {
  test.use({ viewport: { width: 390, height: 664 }, hasTouch: true, isMobile: true })
  test('goes back to its size after a touch, and not while something is typed', async ({ page }) => {
    await page.clock.install()
    const v = visitor(page, true)
    await v.open(fileEntry('Build'))
    const roll = dice(4300)
    const usual = await page.evaluate(() => {
      const meta = document.querySelector('meta[name="viewport"]')
      window.sizes = []
      new MutationObserver(() => window.sizes.push(meta.content)).observe(meta, { attributes: true })
      return meta.content
    })
    const enlarge = (scale) =>
      page.evaluate((now) => {
        window.sizes.length = 0
        Object.defineProperty(visualViewport, 'scale', { configurable: true, get: () => now })
        visualViewport.dispatchEvent(new Event('resize'))
      }, scale)
    const sizes = () => page.evaluate(() => window.sizes)
    for (let n = 0; n < 6; n++) {
      const scale = roll(1.05, 5)
      await v.pressAt(...(await v.freePoint(roll)))
      await enlarge(scale)
      const said = `enlarged ${scale} times (SEED=${seed})`
      await expect.poll(async () => (await sizes()).length, said).toBe(2)
      const [held, after] = await sizes()
      // The smallest size allowed is, for a moment, no smaller than the one it is at.
      expect(Number(/minimum-scale=([\d.]+)/.exec(held)?.[1]), said).toBeGreaterThanOrEqual(scale)
      expect(after, said).toBe(usual)
    }
    await enlarge(1)
    await v.press('作品')
    await v.choose('＋ いまの建物を作品にする')
    await page.getByLabel('題名').tap()
    await page.clock.pauseAt(Date.now() + 60_000)
    await enlarge(1.6)
    // The page would have gone back by now.
    await page.clock.runFor(1000)
    expect(await sizes(), 'while a name is typed').toEqual([])
    await page.getByLabel('題名').blur()
    await page.clock.resume()
    await expect.poll(async () => (await sizes()).length, 'and when it has been typed').toBe(2)
  })
})
