// WebKit 390x664 and 844x390 world-file round-trip, share sheet (AirDrop) path, and layout checks.
const { test, expect } = require('@playwright/test')
const { readFile } = require('node:fs/promises')
const { fileEntry, visitor } = require('./studio-kit.cjs')
const { keepTests, reasonTests } = require('./world-file-keep.cjs')

test.use({ browserName: 'webkit', viewport: { width: 390, height: 664 }, hasTouch: true, isMobile: true })

test('WebKit 390x664 invokes navigator.share (AirDrop) with valid goccha.map when offered', async ({ page }) => {
  test.setTimeout(90_000)
  await page.addInitScript(() => {
    window.webkitShared = []
    Object.defineProperty(navigator, 'share', {
      configurable: true,
      value: async (payload) => {
        const text = await payload.files[0].text()
        window.webkitShared.push({ name: payload.files[0].name, text })
      },
    })
  })
  const v = visitor(page, true)
  await v.open(fileEntry('Sandbox'))
  await page.evaluate(() => {
    setCell(cell(750, 750), addItem(5, 0))
    commit(new Map([[cell(750, 750), undefined]]), new Map())
  })
  await v.press('保存・読みこみ')
  await expect(page.locator('#project')).toBeVisible()
  await v.fits('webkit 390x664 project')
  await page.locator('#mapTitle').fill('ウェブキット共有')
  await page.locator('#mapAuthor').fill('みなと')
  await v.hit(page.locator('#save'))
  await expect.poll(() => page.evaluate(() => window.webkitShared.length)).toBe(1)
  const shared = await page.evaluate(() => window.webkitShared[0])
  expect(shared.name).toBe('ウェブキット共有.json')
  const map = JSON.parse(shared.text)
  expect(map.format).toBe('goccha.map')
  expect(map.title).toBe('ウェブキット共有')
  expect(map.author).toBe('みなと')
  expect(map.land.fingerprint).toBe('7e435707c2eea717')
  expect(map.ground).toContainEqual([750, 750, 'stone'])
})

test('WebKit 390x664 and 844x390 downloads and re-imports goccha.map when share is not offered', async ({ page }) => {
  test.setTimeout(90_000)
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'share', { configurable: true, value: undefined })
  })
  const v = visitor(page, true)
  await v.open(fileEntry('Sandbox'))
  await page.evaluate(() => {
    setCell(cell(750, 750), addItem(5, 0))
    writeHeight(corner(746, 746), baseHeights[corner(746, 746)] + 1)
    commit(new Map([[cell(750, 750), undefined]]), new Map([[corner(746, 746), undefined]]))
  })
  await v.press('保存・読みこみ')
  await expect(page.locator('#project')).toBeVisible()
  await v.fits('webkit 390x664 project fallback')
  await page.locator('#mapTitle').fill('ウェブキットの道')
  await page.locator('#mapAuthor').fill('みなと')
  const [dl] = await Promise.all([page.waitForEvent('download'), v.hit(page.locator('#save'))])
  const savedPath = await dl.path()
  const map = JSON.parse(await readFile(savedPath, 'utf8'))
  expect(map.format).toBe('goccha.map')
  expect(map.title).toBe('ウェブキットの道')
  expect(map.author).toBe('みなと')
  expect(map.land.fingerprint).toBe('7e435707c2eea717')
  expect(map.ground).toContainEqual([750, 750, 'stone'])

  await v.hit(page.locator('#reset'))
  await v.hit(page.locator('#resetSure button.danger'))
  await v.press('保存・読みこみ')
  await page.locator('#import').setInputFiles(savedPath)
  await expect(page.locator('#project')).toBeHidden()
  expect(await page.evaluate(() => draft.get(cell(750, 750)))).toBe(5)

  // Also check 844x390 landscape phone layout on WebKit.
  await page.setViewportSize({ width: 844, height: 390 })
  await v.press('保存・読みこみ')
  await expect(page.locator('#project')).toBeVisible()
  await v.fits('webkit 844x390 project')
})

keepTests({ files: 50, touch: true })

reasonTests()
