// What is drawn is the world as it is now, after any run of changes to it and to what is looked at. Some of it is
// not made anew for every frame, so it can be old: the small map, which is not drawn while nobody sees it, and the
// forest far off, which is kept by the block.
const { test, expect } = require('@playwright/test')
const { seed, dice, samples, fileEntry, visitor } = require('./studio-kit.cjs')
// Little motion: a press on a place shows it at once.
test.use({ channel: 'chrome', reducedMotion: 'reduce' })

// Where trees stand near the town: most changes are made there.
const woods = (page) =>
  page.evaluate(() => {
    const found = []
    for (const cells of chunks.values())
      for (const [x, z, , , pine] of cells) if (pine && x > 620 && x < 900 && z > 600 && z < 1100) found.push([x, z])
    return found
  })
// One thing a visitor may do, drawn by lot. Returns its name. `ground` keeps where the last change was made,
// and which steps are still to come: each comes once before any comes again.
async function step(page, v, roll, works, ground) {
  const any = (list) => list[Math.floor(roll(0, list.length))]
  const near = () => {
    const size = Math.floor(roll(2, 9)),
      [x, z] = any(ground.woods)
    ground.last = [x, z]
    return [Math.floor(x - roll(0, size)), Math.floor(z - roll(0, size)), size]
  }
  const steps = {
    // A patch of the ground is laid anew: what stood on it is gone, or a tree or a floor stands there.
    edit: () =>
      page.evaluate(
        ([[x, z, size], value]) => {
          const old = new Map()
          for (let b = z; b < z + size; b++)
            for (let a = x; a < x + size; a++) {
              const i = cell(a, b)
              if (locked(i)) continue
              old.set(i, draft.get(i))
              setCell(i, value)
            }
          commit(old)
        },
        [near(), any([0, 0, 1, 8, 48])],
      ),
    raise: () =>
      page.evaluate(
        ([[x, z, size], to]) => {
          const old = new Map()
          for (let b = z; b <= z + size; b++)
            for (let a = x; a <= x + size; a++) {
              const j = corner(a, b)
              old.set(j, raised.get(j))
              writeHeight(j, to)
            }
          commit(new Map(), old)
        },
        [near(), Math.floor(roll(0, 21))],
      ),
    undo: () => page.evaluate(() => historyStep(true)),
    redo: () => page.evaluate(() => historyStep(false)),
    compare: () => page.evaluate(() => compare(!original)),
    read: () =>
      page.evaluate(
        ([x, z, size]) => replaceDraft(new Map(Array.from({ length: size }, (_, k) => [cell(x + k, z), 1]))),
        near(),
      ),
    editing: () => page.evaluate(() => setEditing(!editing)),
    mode: () => page.evaluate((mode) => editing && setMode(mode), any(['surface', 'height', 'build'])),
    look: () =>
      page.evaluate(
        ([x, z, span, a, p]) => {
          stop()
          Object.assign(camera, { x, z, span, a, p })
          bounds()
          request()
        },
        [roll(500, 1300), roll(500, 1300), roll(20, 700), roll(-3, 3), roll(0.2, 1.5)],
      ),
    place: () => page.evaluate((id) => $(id).click(), any(['all', 'river', 'town', 'wood', 'mountain'])),
    turn: () => {
      const { width, height } = page.viewportSize()
      return page.setViewportSize({ width: height, height: width })
    },
    play: async () => {
      await v.play(works.plain())
      return 'leave'
    },
  }
  const playing = await page.evaluate(() => Boolean(playing))
  if (!ground.deck?.length) {
    ground.deck = Object.keys(steps)
    for (let k = ground.deck.length - 1; k > 0; k--) {
      const other = Math.floor(roll(0, k + 1))
      ;[ground.deck[k], ground.deck[other]] = [ground.deck[other], ground.deck[k]]
    }
  }
  const name = playing ? any(['look', 'turn', 'leave']) : ground.deck.pop()
  if (name === 'leave') await page.evaluate(() => leavePlay())
  else await steps[name]()
  return name
}
// The frame the page asked for by itself has been drawn.
const drawnByItself = (page) =>
  page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(done))))) // prettier-ignore

for (const [screen, viewport, touch] of [
  ['phone', { width: 390, height: 664 }, true],
  ['desktop', { width: 1000, height: 700 }, false],
])
  // prettier-ignore
  test.describe(screen, () => {
    test.use({ viewport, hasTouch: touch, isMobile: touch })
    test('whenever the small map is seen, it shows the world as it is', async ({ page }) => {
      test.setTimeout(90_000)
      const works = await samples(),
        v = visitor(page, touch)
      let looked = 0
      for (let run = 0; run < 4; run++) {
        const roll = dice(9100 + run + (touch ? 50 : 0)),
          done = []
        await v.open(fileEntry(run % 2 ? 'Sandbox' : '3D'))
        const ground = { woods: await woods(page) }
        for (let n = 0; n < 25; n++) {
          done.push(await step(page, v, roll, works, ground))
          await drawnByItself(page)
          const said = `${done.join(', ')} (SEED=${seed})`
          const now = await page.evaluate(() => {
            const copy = Object.assign(document.createElement('canvas'), { width: 340, height: 340 }),
              c = copy.getContext('2d', { willReadFrequently: true })
            const picture = () => {
              c.clearRect(0, 0, 340, 340)
              c.drawImage($('radar'), 0, 0)
              return c.getImageData(0, 0, 340, 340).data
            }
            const shown = isShown($('radar')),
              was = picture()
            drawSmallMap()
            const right = picture(),
              // The browser smooths the edges of a mark a little differently from one drawing to the next (4 of 255 seen).
              old = was.filter((level, k) => Math.abs(level - right[k]) > 16).length
            // The buttons of the places say which is looked at, whether or not the map is seen.
            render()
            const pressed = Object.keys(shots).filter((id) => $(id).getAttribute('aria-pressed') === 'true')
            return { shown, old, blank: was.every((level) => level === 0), pressed, active }
          })
          expect(now.pressed, said).toEqual(now.active ? [now.active] : [])
          if (!now.shown) continue
          looked++
          expect(now, said).toMatchObject({ old: 0, blank: false })
        }
      }
      expect(looked, `the map was seen (SEED=${seed})`).toBeGreaterThan(20)
    })
    test('the forest seen from far off is made of the trees that stand, each of them', async ({ page }) => {
      test.setTimeout(90_000)
      const works = await samples(),
        v = visitor(page, touch)
      let withTrees = 0
      for (let run = 0; run < 3; run++) {
        const roll = dice(9300 + run + (touch ? 50 : 0)),
          done = []
        await v.open(fileEntry('Sandbox'))
        const ground = { woods: await woods(page) }
        ground.last = ground.woods[0]
        for (let n = 0; n < 30; n++) {
          done.push(await step(page, v, roll, works, ground))
          if (roll() < 0.5) await drawnByItself(page)
          // Mostly where the last change was made, near enough to tell one tree. Else anywhere trees are drawn far off:
          // there, on the hills, in the forest and at the end of the map.
          const close = roll() < 0.6,
            [x, z] = close ? ground.last : [ground.last, [237, 1058], [1179, 1120], [10, 1530]][Math.floor(roll(0, 4))]
          const look = close
            ? [x + roll(-9, 9), z + roll(-9, 9), roll(42, 130), roll(-3, 3), roll(0.5, 1.56)]
            : [x + roll(-60, 60), z + roll(-60, 60), 42 * (599 / 42) ** roll(), roll(-3, 3), roll(0.2, 1.56)]
          const said = `${done.join(', ')}, seen from ${look.map((k) => k.toFixed(2))} (SEED=${seed})`
          const now = await page.evaluate((from) => {
            const before = { ...camera }
            ;[camera.x, camera.z, camera.span, camera.a, camera.p] = from
            bounds()
            const picture = () => {
              render()
              const pixels = new Uint32Array(canvas.width * canvas.height)
              gl.readPixels(0, 0, canvas.width, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(pixels.buffer))
              return pixels
            }
            const was = picture(),
              trees = groups.get('conifer').blocks.length > 0
            // The same picture by the rule alone: every tree and rock of the map that no change covers, one by one,
            // none left out for being out of sight.
            const known = [...chunks],
              real = drawDraft
            chunks.clear()
            window.drawDraft = (x0, z0, x1, z1, span) => {
              real(x0, z0, x1, z1, span)
              const inRange = ([key]) => {
                const [i, j] = [key % 65536, Math.floor(key / 65536)]
                return i >= floor(x0 / 32) && i <= floor(x1 / 32) && j >= floor(z0 / 32) && j <= floor(z1 / 32)
              }
              for (const [, cells] of known.filter(inRange).toSorted(([a], [b]) => a - b))
                for (const [tx, tz, , r, pine] of cells)
                  if (original || !draft.has(cell(floor(tx), floor(tz))))
                    groups.get(pine ? 'conifer' : 'ridge').list.push(tx, -1, tz, r)
            }
            const right = picture()
            window.drawDraft = real
            for (const [key, cells] of known) chunks.set(key, cells)
            Object.assign(camera, before)
            request()
            const wrong = []
            was.forEach((pixel, k) => pixel !== right[k] && wrong.push([k % canvas.width, floor(k / canvas.width)]))
            return { wrong: wrong.length, at: wrong.slice(0, 3), trees }
          }, look)
          expect(now, said).toMatchObject({ wrong: 0, at: [] })
          if (now.trees) withTrees++
        }
      }
      // A view past the end of the map may show none.
      expect(withTrees, `(SEED=${seed})`).toBeGreaterThan(60)
    })
  })
