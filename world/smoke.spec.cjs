// The one browser check cheap enough for every CI run, where WebGL is drawn in software:
// each page loads, draws the world and reports no error. The behaviour tests are in
// sandbox.spec.cjs and run on a machine with a GPU (`just test-studio`).
const { test, expect } = require('@playwright/test')
const { pathToFileURL } = require('node:url')
test.use({ channel: 'chrome', viewport: { width: 904, height: 660 } })

for (const name of ['3D', 'Sandbox', 'Build'])
  test(`@smoke the ${name} page draws the world`, async ({ page }) => {
    const errors = []
    page.on('pageerror', (e) => errors.push(String(e)))
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text())
    })
    await page.goto(pathToFileURL(`${__dirname}/Goccha-${name}.html`).href)
    await expect(page.locator('#load')).toBeHidden()
    const drawn = await page.evaluate(() => {
      // Drawn and read in one task: the drawing buffer is cleared once the frame is shown.
      render()
      const pixels = new Uint8Array(canvas.width * canvas.height * 4)
      gl.readPixels(0, 0, canvas.width, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
      let covered = 0
      for (let i = 3; i < pixels.length; i += 4) if (pixels[i]) covered++
      return { share: covered / (canvas.width * canvas.height), error: gl.getError() }
    })
    expect(drawn.error).toBe(0)
    // The wide view shows the whole island with sky around it (about 0.3); a canvas nothing was drawn on is 0.
    expect(drawn.share).toBeGreaterThan(0.1)
    expect(errors).toEqual([])
  })
