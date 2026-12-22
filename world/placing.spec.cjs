// A work is put down only where the visitor sees it stand (D6), and what they see then is not turned
// under their hands (D10). The ways the view is moved in between are generated.
const { test, expect } = require('@playwright/test')
const { SIZES, seed, dice, samples, fileEntry, visitor } = require('./studio-kit.cjs')
test.use({ channel: 'chrome', actionTimeout: 6000 })

const SCREENS = [
  ...SIZES,
  ['small phone', { viewport: { width: 375, height: 553 }, hasTouch: true, isMobile: true }],
  ['small phone sideways', { viewport: { width: 667, height: 331 }, hasTouch: true, isMobile: true }],
]
for (const [n, [size, screen]] of SCREENS.entries())
  test.describe(size, () => {
    test.use(screen)
    test('D6: "put it here" is there only while all of the place is seen', async ({ page, hasTouch }) => {
      test.setTimeout(90_000)
      const v = visitor(page, hasTouch),
        roll = dice(3600 + n)
      const { plain } = await samples()
      await v.open(fileEntry('Build'))
      const frame = () =>
        page.evaluate(() => {
          const [left, top, w, h] = stampFrame(stamp.at)
          return [left, top, left + w, top + h]
        })
      const put = page.locator('#stampPut'),
        see = page.locator('#stampSee')
      expect(await v.readFile(plain())).toBe('detail')
      await v.choose('自分のワールドに置く')
      let away = 0
      for (let k = 0; k < 14; k++) {
        // The view goes somewhere, near or far, as fingers, the wheel and the buttons may take it.
        const by = [roll(-1, 1), roll(-1, 1), roll(0.5, 2.6), roll(-3, 3), roll(0.2, 1.56)]
        await page.evaluate(([dx, dz, wide, a, p]) => {
          stop()
          camera.x += dx * camera.span * 0.5
          camera.z += dz * camera.span * 0.5
          camera.span *= wide
          Object.assign(camera, { a, p })
          bounds()
          render()
        }, by)
        const said = `move ${k}: ${by.map((x) => x.toFixed(2))} (SEED=${seed})`,
          hidden = await v.hiddenOf(await frame()),
          before = await v.world()
        await expect(put.or(see).filter({ visible: true }), said + ': one of the two').toHaveCount(1)
        if (hidden.length) await expect(put, said + ': ' + JSON.stringify(hidden)).toBeHidden()
        if (await put.isVisible()) continue
        away++
        // The key and the script of the page do not put it down either.
        await page.evaluate(() => putStamp())
        await v.hit(see)
        await v.frame()
        expect(await v.world(), said + ': nothing was put down').toEqual(before)
        await expect(put, said + ': the place is shown').toBeVisible()
        expect(await v.hiddenOf(await frame()), said).toEqual([])
      }
      expect(away, `the place was out of sight some times (SEED=${seed})`).toBeGreaterThan(2)
      // Put down: all of it is seen, from where the visitor looked.
      const place = await page.evaluate(() => {
        const [x, z] = pos(sampleSite)
        for (let ring = 12; ring < 90; ring++)
          for (const i of [cell(x + ring, z), cell(x - ring, z), cell(x, z + ring)]) if (innPlan(i)) return i
        return null
      })
      await page.evaluate(([i, a, p]) => (Object.assign(camera, { a, p }), moveStamp(i), render()), [place, roll(-3, 3), roll(0.7, 1.4)]) // prettier-ignore
      const box = await frame(),
        view = await v.view()
      await v.press('ここに置く')
      await v.frame()
      const after = await v.view()
      expect([after.a, after.p], `the view is not turned (SEED=${seed})`).toEqual([view.a, view.p])
      expect(await v.hiddenOf(box), `all of it is seen (SEED=${seed})`).toEqual([])
    })
  })

test('D6: whoever goes on to another mode or view is not left with a work half placed', async ({ page }) => {
  test.setTimeout(90_000)
  await page.setViewportSize({ width: 1280, height: 800 })
  const v = visitor(page, false)
  const { plain } = await samples()
  await v.open(fileEntry('Build'))
  const GO = ['地面', '高さ', '外から見る', '歩いてみる', '地図を見る', '宿屋の見本', '作品']
  for (const name of GO) {
    await page.evaluate((w) => startPlacing({ id: null, work: parseWork(w).work }), plain())
    await expect(page.locator('#stampBar')).toBeVisible()
    const before = (await v.world()).stamps
    await v.press(name)
    await v.frame()
    expect(await page.evaluate(() => [placing, stamp.at]), name).toEqual([null, null])
    await expect(page.locator('#stampBar'), name).toBeHidden()
    if (GO.indexOf(name) < 4) await expect(page.locator('#instruction'), name).toHaveText('作品を置くのをやめました')
    await page.evaluate(() => {
      closeWorks()
      if (!editing) setEditing(true)
    })
    expect((await v.world()).stamps, name + ': nothing was put down').toBe(before)
  }
  // The first map lies over it for a while: it cannot be put down unseen, and is still there after.
  await page.evaluate((w) => startPlacing({ id: null, work: parseWork(w).work }), plain())
  await v.press('はじめの地図')
  await expect(page.locator('#stampPut')).toBeHidden()
  await v.press('いまの地図')
  await expect(page.locator('#stampPut')).toBeVisible()
})
