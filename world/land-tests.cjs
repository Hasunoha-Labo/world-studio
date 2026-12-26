// The land of world/data.json as a visitor meets it. Every place comes from the data, every "may this be
// changed" and every colour of a house from the game's own answers (world/land-answers.py, world/house-answers.py), so
// another land needs no change here.
const { test, expect } = require('@playwright/test')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const { data, dice, seed, fileEntry, filePath, visitor, cellAt, openField, isRoomTest } = require('./studio-kit.cjs')

const read = (name) => JSON.parse(readFileSync(join(__dirname, name), 'utf8'))
const lock = read('land.lock.json')
const answers = read('../site/test/land-answers.json')
const painted = read('../site/test/house-answers.json')
const catalog = read('kit/exterior.json').catalog
// The land before this one: 土地 7 as the game had it until the town was rebuilt.
const OLD = { seed: 7, revision: 'da491378757b9a17', fingerprint: 'f3235e28b6a1725d' }

const glOK = async (page) => expect(await page.evaluate(() => gl.getError())).toBe(0)
const says = (page) => page.locator('#instruction')
const stand = (page, look) =>
  page.evaluate((c) => {
    stop()
    Object.assign(camera, c)
    bounds()
    render()
  }, look)

// One finger, or the mouse, that goes from one place of the scene to another. WebKit's driver has no finger that moves:
// there the page gets the events of the pointer.
async function drag(page, touch, from, to) {
  if (!touch) {
    await page.mouse.move(...from)
    await page.mouse.down()
    await page.mouse.move(...to, { steps: 6 })
    await page.mouse.up()
    return
  }
  await page.evaluate(
    ([[x0, y0], [x1, y1]]) => {
      canvas.setPointerCapture = Boolean // there is no such pointer to capture
      const send = (type, k) =>
        canvas.dispatchEvent(
          new PointerEvent(type, {
            clientX: x0 + (x1 - x0) * k,
            clientY: y0 + (y1 - y0) * k,
            pointerId: 50,
            pointerType: 'touch',
            bubbles: true,
          }),
        )
      send('pointerdown', 0)
      for (let k = 1; k <= 6; k++) send('pointermove', k / 6)
      send('pointerup', 1)
    },
    [from, to],
  )
}
// Where the middle of a cell is on the screen, on the ground as it is now.
const spotOf = (page, i) =>
  page.evaluate((at) => {
    const [x, z] = pos(at)
    return project(x + 0.5, z + 0.5, elevation(x + 0.5, z + 0.5))
  }, i)
// The world is the same after the page was opened again.
async function opensAgain(page, v, said) {
  const now = await v.world()
  // A world nobody has touched is not kept.
  if (now.cells.length || now.heights.length || now.past !== '[]' || now.future !== '[]') await v.saved()
  await page.reload()
  await expect(page.locator('#load')).toBeHidden()
  expect(await v.world(), said + ': after a reload').toEqual(now)
}
// The places the game keeps free whose height a visitor can change: the start with the goods beside it,
// then the others from the town on.
const keptPlaces = (page) =>
  page.evaluate(() => {
    const [cx, cz] = data.lot
    const far = (i) => Math.hypot(pos(i)[0] - cx, pos(i)[1] - cz)
    const others = [...walkProtected.keys()].filter((i) => {
      const [x, z] = pos(i)
      return min(x, z, W - 1 - x, H - 1 - z) > 9 && corners(i).every((j) => !protectedCorner(j))
    })
    const begin = cell(...data.land.start)
    const goods = new Set(data.land.goods.map((at) => cell(...at)))
    return [begin, ...others.filter((i) => i !== begin && !goods.has(i)).toSorted((a, b) => far(a) - far(b))].map(pos)
  })
const HELD = /ここだけだと急な坂になるので、まわりもなぞって消してね$/

module.exports = ({ touch }) => {
  test('the page holds the land of the game: every corner, every cell, start, goods and places', async ({ page }) => {
    const v = visitor(page, touch)
    await v.open(fileEntry('Sandbox'))
    const held = await page.evaluate(() => {
      const kinds = { House: 2, Fence: 3, Stones: 4, Landmark: 5, Entrance: 6 }
      const land = new Uint8Array(baseHeights.length + 2 * W * H)
      land.set(baseHeights)
      land.set(baseCells, baseHeights.length)
      const standing = land.subarray(baseHeights.length + W * H)
      standing.set(trees)
      for (const [i, kind] of fixed) standing[i] = kinds[kind]
      let text = ''
      for (let k = 0; k < land.length; k += 32768) text += String.fromCharCode(...land.subarray(k, k + 32768))
      return { land: btoa(text), about: data.land, seed: data.seed, revision: data.revision, size: data.size }
    })
    const { createHash } = require('node:crypto')
    const sum = createHash('sha256').update(Buffer.from(held.land, 'base64')).digest('hex')
    expect(sum, 'land.bin of the game').toBe(lock.land.land_bin_sha256)
    expect([held.seed, held.revision, held.size]).toEqual([lock.land.seed, lock.land.revision, lock.land.size])
    expect(Object.keys(held.about).toSorted()).toEqual(['facing', 'fingerprint', 'goods', 'sites', 'start'])
    // The game itself computed this fingerprint from what data.json holds, start, goods and places included.
    expect(held.about.fingerprint).toBe(answers.fingerprint)
    expect(held.about.sites.length).toBe(lock.land.sites)
  })

  test('a house is whole from every side, near and far: what a press takes for a house is drawn as one', async ({
    page,
  }) => {
    test.setTimeout(120_000)
    const v = visitor(page, touch)
    await v.open(fileEntry('Sandbox'))
    const roll = dice(8100)
    const houses = data.buildings.map((b) => b.at)
    for (const span of [8, 40, 130, 230])
      for (let side = 0; side < 4; side++) {
        const [x, z] = houses[Math.floor(roll(0, houses.length))]
        const look = { x: x + 2, z: z + 2, span, a: (side * Math.PI) / 2 + roll(-0.7, 0.7), p: roll(0.6, 1.2) }
        const points = Array.from({ length: 1500 }, () => [roll(), roll()])
        const seen = await page.evaluate(
          ([c, spots, storey]) => {
            Object.assign(camera, c)
            bounds()
            const picture = () => {
              render()
              const all = new Uint8Array(canvas.width * canvas.height * 4)
              gl.readPixels(0, 0, canvas.width, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, all)
              return all
            }
            // The same picture with the shadows of the houses, but without the houses.
            const drawn = drawTownHouse
            const full = picture()
            drawTownHouse = (e, chunks, mask) => mask || drawn(e, chunks, mask)
            const bare = picture()
            drawTownHouse = drawn
            render()
            const out = { wall: [0, 0], roof: [0, 0], land: [0, 0] }
            const pressed = (px, py) => {
              const [sx, sy] = [((px + 0.5) * width) / canvas.width, height - ((py + 0.5) * height) / canvas.height]
              const [gx, gz] = ground(sx, sy)
              const low = gx >= 0 && gz >= 0 && gx < W && gz < H ? elevation(gx, gz) : 0
              const house = pickTown(sightLine(sx, sy), low)
              if (!house) return 'land'
              const e = townByCell.get(house.cell)
              const storeys = data.buildings[townEntries.indexOf(e)].storeys.length * storey
              return house.at > e.height * zoomY + storeys + 0.1 ? 'roof' : 'wall'
            }
            // Points round the house in the middle, but none on the edge of what is drawn: half a pixel decides there.
            const [mx, my, reach] = [canvas.width / 2, canvas.height / 2, (14 * canvas.height) / c.span]
            for (const [u, w] of spots) {
              const [px, py] = [floor(mx + (u - 0.5) * reach), floor(my + (w - 0.5) * reach)]
              if (px < 1 || py < 1 || px >= canvas.width - 1 || py >= canvas.height - 1) continue
              const part = pressed(px, py)
              if ([-1, 1].some((d) => pressed(px + d, py) !== part || pressed(px, py + d) !== part)) continue
              const k = 4 * (py * canvas.width + px)
              const other = abs(full[k] - bare[k]) + abs(full[k + 1] - bare[k + 1]) + abs(full[k + 2] - bare[k + 2]) > 8
              out[part][0]++
              if (other === (part !== 'land')) out[part][1]++
            }
            return out
          },
          [look, points, catalog.storey * catalog.unit],
        )
        const said = `span ${span}, side ${side}, ${JSON.stringify(look)} (SEED=${seed}): ${JSON.stringify(seen)}`
        expect(seen.roof[0], said + ': the roof is in view').toBeGreaterThan(10)
        // From afar a wall is a pixel or two high, so it is judged with its roof; the next test looks at walls alone.
        const house = [0, 1].map((k) => seen.roof[k] + seen.wall[k])
        const whole = span < 50 ? [seen.roof, seen.wall] : [house]
        // A few points of a house look like what is behind it: a roof of moss like the grass, and from afar a red roof
        // like the ground of the house, which has the colour of roofs for the views where no house is drawn.
        for (const [all, right] of whole) expect(right, said).toBeGreaterThanOrEqual(all * 0.85 - 2)
        expect(seen.land[1], said + ': no house where there is none').toBeGreaterThanOrEqual(seen.land[0] * 0.97 - 2)
      }
    await glOK(page)
  })

  test('every house stands on all of its outline and is as high as its storeys', async ({ page }) => {
    const v = visitor(page, touch)
    await v.open(fileEntry('Sandbox'))
    const bad = await page.evaluate((storey) => {
      const out = []
      for (const span of [20, 200]) {
        camera.span = span
        for (const b of data.buildings) {
          let highest = 0
          b.storeys[0].rows.forEach((row, dz) => {
            for (let dx = 0; dx < row.length; dx++) {
              if (row[dx] === '_') continue
              const [x, z] = [b.at[0] + dx, b.at[1] + dz]
              const under = b.height * zoomY
              const over = pickTown({ ox: x + 0.5, oz: z + 0.5, vx: 0, vz: 0 }, under)
              if (over?.cell !== cell(x, z)) out.push([span, b.at, 'a hole at', x, z])
              else highest = max(highest, over.at - under)
            }
          })
          if (highest <= b.storeys.length * storey) out.push([span, b.at, 'too low', highest])
          // A look almost level with the ground, at half the height of the first storey, ends at a wall on the edge of
          // the outline from every side.
          const all = townEntries
          townEntries = all.filter(({ at }) => at[0] === b.at[0] && at[1] === b.at[1])
          const [{ cells }] = townEntries
          const mid = pos(cells[cells.length >> 1])
          const low = b.height * zoomY + storey / 2
          for (const k of [0, 1])
            for (const way of [1, -1]) {
              const row = cells.map(pos).filter((at) => at[1 - k] === mid[1 - k])
              const edge = way > 0 ? max(...row.map((at) => at[k])) + 1 : min(...row.map((at) => at[k]))
              const run = [0, 0]
              run[k] = 9 * way
              const from = mid.map((n, c) => n + 0.5 - run[c] * low)
              const wall = pickTown({ ox: from[0], oz: from[1], vx: run[0], vz: run[1] }, low)
              const off = wall && from[k] + run[k] * wall.at - edge
              if (!wall || abs(off) > 0.5) out.push([span, b.at, 'no wall on the side', run, off])
            }
          townEntries = all
        }
      }
      return out
    }, catalog.storey * catalog.unit)
    expect(bad).toEqual([])
  })

  test('every part of a house is turned and placed as the game has it', async ({ page }) => {
    const v = visitor(page, touch)
    await v.open(fileEntry('Sandbox'))
    // The space a house takes was worked out when the land was taken in, from the parts of the game's own kit.
    const bad = await page.evaluate(() =>
      townEntries.flatMap((e) => {
        const [low, high] = [
          [Infinity, Infinity, Infinity],
          [-Infinity, -Infinity, -Infinity],
        ]
        for (const chunk of [TOWN_BODY, TOWN_ROOF]) {
          const { sizes, counts } = townLayOut(e, chunk)
          let q = 0
          counts.forEach((count, f) => {
            const order = f < 2 ? [0, 1, 2] : f === 2 ? [1, 2, 0] : [2, 0, 1] // plane, u, v as x, y, z
            for (const end = q + count * 8; q < end; q += 8) {
              const from = [sizes[q], sizes[q + 1], sizes[q + 2]]
              const size = [0, sizes[q + 3], sizes[q + 4]]
              order.forEach((axis, k) => {
                low[axis] = min(low[axis], from[k])
                high[axis] = max(high[axis], from[k] + size[k])
              })
            }
          })
        }
        const box = [...low, ...high].map((n) => n * data.town.unit)
        return box.some((n, k) => abs(n - e.box[k]) > 1e-6) ? [[e.at, box, e.box]] : []
      }),
    )
    expect(bad).toEqual([])
  })

  test('every house has the colours the game gives it: how much of each, on every side, near and from afar', async ({
    page,
  }) => {
    expect(painted.commit, 'run world/house-answers.py for this land').toBe(lock.commit)
    const v = visitor(page, touch)
    await v.open(fileEntry('Sandbox'))
    // What the page hands to be drawn, in the words of the record.
    const mine = await page.evaluate(() =>
      townEntries.map((e) => {
        const sums = (chunk) => {
          const { sizes, counts } = townLayOut(e, chunk)
          const bytes = new Uint8Array(sizes.buffer)
          const out = {}
          let q = 0
          counts.forEach((count, side) => {
            for (const end = q + count * 8; q < end; q += 8) {
              const [r, g, b, glow] = bytes.subarray(q * 2 + 12, q * 2 + 16)
              const name = [r, g, b].map((n) => n.toString(16).padStart(2, '0')).join('') + (glow ? ' glows' : '')
              out[name] ??= [0, 0, 0, 0, 0]
              out[name][side] += sizes[q + 3] * sizes[q + 4]
            }
          })
          return out
        }
        return { at: e.at, body: sums(TOWN_BODY), roof: sums(TOWN_ROOF), cover: sums(TOWN_COVER), hull: sums(TOWN_HULL) }
      }),
    ) // prettier-ignore
    expect(mine.map(({ at }) => at)).toEqual(painted.houses.map(({ at }) => at))
    const rgb = (name) => [0, 2, 4].map((k) => Number.parseInt(name.slice(k, k + 2), 16))
    for (const [k, { at, body, roof, walls, stack }] of painted.houses.entries()) {
      const said = `the house at ${at}`
      expect(mine[k].body, said).toEqual(body)
      expect(mine[k].roof, said + ', its roof').toEqual(roof)
      // From afar a roof is one colour, that of its tiles together, and the walls and chimneys keep theirs.
      const [far] = Object.keys(mine[k].cover)
      const up = Object.entries(roof).map(([name, sides]) => [rgb(name), sides[2]])
      const all = up.reduce((sum, [, n]) => sum + n, 0)
      for (const c of [0, 1, 2]) {
        const mean = up.reduce((sum, [colour, n]) => sum + colour[c] * n, 0) / all
        expect(Math.abs(rgb(far)[c] - mean), `${said}, its roof from afar: ${far}`).toBeLessThan(17)
      }
      const hull = Object.keys(mine[k].hull)
      expect(hull, said + ', its walls from afar').toEqual(expect.arrayContaining(walls))
      expect([...walls, stack, far], said + ' from afar').toEqual(expect.arrayContaining(hull))
    }
    // And that is what is seen: every point of a house is one of its colours, lighter or darker.
    const roll = dice(8500)
    let looked = 0
    for (let n = 0; n < 6; n++) {
      const house = painted.houses[Math.floor(roll(0, painted.houses.length))]
      const look = { x: house.at[0] + 3, z: house.at[1] + 3, span: 14, a: roll(0, 6.28), p: roll(0.7, 1.3) }
      await stand(page, look)
      const seen = await page.evaluate(([x, z]) => {
        const all = new Uint8Array(canvas.width * canvas.height * 4)
        render()
        gl.readPixels(0, 0, canvas.width, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, all)
        const out = []
        const at = (px, py) => [...all.subarray(4 * (py * canvas.width + px), 4 * (py * canvas.width + px) + 3)]
        for (let py = 5; py < canvas.height - 5; py += 5)
          for (let px = 5; px < canvas.width - 5; px += 5) {
            const hitAt = pickTown(sightLine(((px + 0.5) * width) / canvas.width, height - ((py + 0.5) * height) / canvas.height), 0)
            if (!hitAt || townByCell.get(hitAt.cell).at.join() !== [x, z].join()) continue
            const [colour, ...round] = [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]].map(([u, w]) => at(px + u, py + w))
            // Not on an edge, where two colours are mixed, nor where the light is brighter than a screen can show.
            if (max(...colour) < 255 && round.every((c) => c.every((value, k) => value === colour[k]))) out.push(colour)
          }
        return out
      }, house.at) // prettier-ignore
      const known = Object.keys({ ...house.body, ...house.roof }).map(rgb)
      const sum = (c) => c[0] + c[1] + c[2]
      const fits = (colour) =>
        known.some((c) => c.every((value, k) => Math.abs((value * sum(colour)) / sum(c) - colour[k]) < 3))
      const said = `the house at ${house.at}, ${JSON.stringify(look)} (SEED=${seed})`
      expect(seen.filter((colour) => !fits(colour)).length, said).toBeLessThan(seen.length * 0.03 + 3)
      looked += seen.length
    }
    expect(looked, `points of houses (SEED=${seed})`).toBeGreaterThan(600)
    await glOK(page)
  })

  test('車道 and 歩道 are the town’s own: another ground covers them, and they come back', async ({ page }) => {
    const v = visitor(page, touch)
    await v.open(fileEntry('Sandbox'))
    // A cartway beside a footway, with no house near enough to hide them.
    const [road, walk] = await page.evaluate((share) => {
      const near = (i, r, is) => {
        const [x, z] = pos(i)
        for (let b = z - r; b <= z + r; b++) for (let a = x - r; a <= x + r; a++) if (is(cell(a, b))) return true
        return false
      }
      const all = [...baseCells.keys()].filter((i) => baseCells[i] === 6 && baseCells[i + 1] === 7)
      const open = all.filter((i) => !near(i, 2, (j) => fixed.has(j) || walkProtected.has(j)) && flatness(i) === 0 && flatness(i + 1) === 0)
      const at = open[floor(share * open.length)]
      return [at, at + 1]
    }, dice(8300)()) // prettier-ignore
    const [x, z] = await page.evaluate((i) => pos(i), road)
    await stand(page, { x: x + 1, z: z + 0.5, span: 16, a: 0, p: 1.45 })
    const grounds = () => page.evaluate((list) => list.map((i) => (draft.get(i) ?? baseAt(i)) % 8), [road, walk])
    const colour = (i) =>
      page.evaluate((at) => {
        const [cx, cz] = pos(at)
        render()
        const [sx, sy] = project(cx + 0.5, cz + 0.5)
        const side = 9
        const all = new Uint8Array(side * side * 4)
        const [kx, ky] = [canvas.width / width, canvas.height / height]
        gl.readPixels(
          round(sx * kx) - 4,
          canvas.height - round(sy * ky) - 4,
          side,
          side,
          gl.RGBA,
          gl.UNSIGNED_BYTE,
          all,
        )
        return [0, 1, 2].map((c) => all.reduce((sum, n, k) => sum + (k % 4 === c ? n : 0), 0) / side / side)
      }, i)
    const kerbs = () => page.evaluate(() => (render(), groups.get('kerb').list.length / 4))
    const [dark, light, before] = [await colour(road), await colour(walk), await kerbs()]
    // The footway is the lighter of the two, and neither is as green as grass.
    expect(light[0]).toBeGreaterThan(dark[0] + 20)
    for (const [r, g] of [dark, light]) expect(r - g).toBeGreaterThan(0)

    await v.press('草地')
    for (const i of [road, walk]) await v.pressCell(i, 0)
    expect(await grounds()).toEqual([0, 0])
    for (const i of [road, walk]) {
      const [r, g] = await colour(i)
      expect(g - r, 'as green as grass').toBeGreaterThan(10)
    } // prettier-ignore
    expect(await kerbs(), 'no kerb beside grass').toBeLessThan(before)
    const text = await page.evaluate(() => design())
    await v.saved()
    await page.reload()
    await expect(page.locator('#load')).toBeHidden()
    expect(await grounds(), 'after a reload').toEqual([0, 0])

    await stand(page, { x: x + 1, z: z + 0.5, span: 16, a: 0, p: 1.45 })
    await v.press('けしゴム')
    for (const i of [road, walk]) await v.pressCell(i, 0)
    await expect(says(page)).toContainText('草地を消しました')
    expect((await v.world()).cells, 'nothing is left of the visitor’s').toEqual([])
    expect(await grounds()).toEqual([6, 7])
    const again = [await colour(road), await colour(walk)]
    for (const [k, was] of [dark, light].entries())
      for (const c of [0, 1, 2]) expect(Math.abs(again[k][c] - was[c]), 'the paving looks as before').toBeLessThan(2)
    expect(await kerbs()).toBe(before)
    for (const i of [road, walk]) await v.pressCell(i, 0)
    await expect(says(page)).toHaveText('はじめからある歩道は、消せません')
    await v.press('1つもどす')
    expect(await grounds()).toEqual([6, 0])

    // A fence stands on the paving and leaves it as it was, also in the file and after it is taken away.
    await v.press('さく')
    await v.pressCell(road, 0)
    expect((await v.world()).cells).toContainEqual([road, 6 + 8 * 4])
    const fenced = await page.evaluate(() => design())
    await v.press('保存・読みこみ')
    await page.locator('#project summary').click()
    const field = page.getByLabel('つくった世界の文字')
    await field.fill(text)
    await v.press('はりつけた文字を読む')
    expect(await grounds(), 'from its file').toEqual([0, 0])
    await v.press('保存・読みこみ')
    await page.locator('#project summary').click()
    await field.fill(fenced)
    await v.press('はりつけた文字を読む')
    expect((await v.world()).cells).toContainEqual([road, 6 + 8 * 4])
    await glOK(page)
  })

  test('nobody can lay 車道 or 歩道: no button does, and a file that has it elsewhere is not read', async ({
    page,
  }) => {
    const v = visitor(page, touch)
    await v.open(fileEntry('Sandbox'))
    await page.evaluate(() => editing || $('studio').onclick())
    await expect(page.getByRole('button', { name: /車道|歩道/, includeHidden: true })).toHaveCount(0)
    const [x, z] = openField(3, 3)
    for (const ground of [6, 7]) {
      const { error } = await page.evaluate(
        (row) => {
          const world = JSON.parse(design())
          world.cells.push(row)
          return readDesign(JSON.stringify(world))
        },
        [x, z, ground, 0],
      )
      expect(error).toContain('いまの世界はそのままです')
    }
  })

  test('the small map and the picture of the whole show the streets of the town', async ({ page }) => {
    const v = visitor(page, touch)
    await v.open(fileEntry('3D'))
    const shown = await page.evaluate(async () => {
      const picture = new Image()
      picture.src = data.map
      await picture.decode()
      const board = document.createElement('canvas')
      board.width = picture.width
      board.height = picture.height
      const ink = board.getContext('2d')
      ink.drawImage(picture, 0, 0)
      const mean = (of, kind) => {
        const sum = [0, 0, 0, 0]
        for (let i = 0; i < W * H; i++) {
          if (baseCells[i] !== kind || fixed.has(i) || trees[i]) continue
          const c = of(...pos(i), i)
          for (let k = 0; k < 3; k++) sum[k] += c[k]
          sum[3]++
        }
        return sum.slice(0, 3).map((n) => n / sum[3])
      }
      const all = ink.getImageData(0, 0, board.width, board.height).data
      const small = (x, z) =>
        all.subarray(4 * (floor((z * board.height) / H) * board.width + floor((x * board.width) / W)))
      const far = (_x, _z, i) => baseColor.subarray(4 * i)
      return [small, far].map((of) => [6, 7, 1, 0].map((kind) => mean(of, kind)))
    })
    for (const [cart, foot, road, grass] of shown) {
      // Grey, not the brown of a road nor the green of the land; and the footway the lighter of the two.
      const brown = ([r, , b]) => r - b
      expect(brown(cart)).toBeLessThan(brown(road) / 2)
      expect(brown(foot)).toBeLessThan(brown(road) / 2)
      expect(grass[1] - grass[0]).toBeGreaterThan(cart[1] - cart[0] + 10)
      expect(foot[0]).toBeGreaterThan(cart[0] + 5)
    }
  })

  test('what the game would refuse at a place of its own cannot be made there, and all else can', async ({ page }) => {
    test.setTimeout(120_000)
    expect(answers.fingerprint, 'run world/land-answers.py for this land').toBe(data.land.fingerprint)
    const v = visitor(page, touch)
    await v.open(fileEntry('Sandbox'))
    // One stroke of the tool for each question, taken back again.
    const made = await page.evaluate(({ cells, corners: levels }) => {
      const grounds = { grass: 0, road: 1, dirt: 2, water: 3, rock: 4, stone: 5, cartway: 6, footway: 7 }
      const names = { none: 0, tree: TREE, house: HOUSE, tower: TOWER, fence: FENCE, stones: STONES }
      const press = (i) => {
        beginStroke({ offsetX: 0, offsetY: 0, pointerId: 1, timeStamp: performance.now() }, i)
        endStroke({ pointerId: 1, type: 'pointerup', timeStamp: performance.now() })
      }
      const back = () => {
        while (past.length) historyStep(true)
      }
      setMode('surface')
      return {
        cells: cells.map((row) => {
          const [x, z, g, o] = row.split(' ')
          const i = cell(Number(x), Number(z))
          const want = addItem(grounds[g], names[o])
          const use = (list, code) => {
            const tool = Object.keys(list).find((id) => list[id] === code)
            if (!tool) return
            selectTool(tool)
            press(i)
          }
          if (o === 'none' || grounds[g] !== baseCells[i]) use(groundTools, grounds[g])
          if (o !== 'none') use(objects, names[o])
          const got = (draft.get(i) ?? (locked(i) ? null : baseAt(i))) === want
          back()
          return got
        }),
        corners: levels.map((row) => {
          const [x, z, level] = row.split(' ').map(Number)
          const j = corner(x, z)
          stroke = blankStroke()
          cornerEdit(j, level)
          const got = planHeights[j] === level
          writeHeight(j)
          stroke = null
          return got
        }),
      }
    }, answers)
    const wrong = { allowed: [], refused: [] }
    for (const kind of ['cells', 'corners'])
      answers[kind].forEach((row, k) => {
        const answer = row.split(' ').at(-1)
        const can = made[kind][k]
        if (answer !== 'ok' && can) wrong.allowed.push(row)
        else if (answer === 'ok' && !can) wrong.refused.push(row)
      })
    expect(wrong.allowed, 'the game refuses these').toEqual([])
    expect(wrong.refused, 'the game allows these').toEqual([])
  })

  test('beside a place the game keeps free the eraser leaves no slope: it says what to do, and that works', async ({
    page,
  }) => {
    test.setTimeout(120_000)
    const v = visitor(page, touch)
    await v.open(fileEntry('Sandbox'))
    const [start, camp] = await keptPlaces(page)
    for (const [x, z] of [start, camp]) {
      const said = `beside ${x}, ${z}`
      const look = () => stand(page, { x: x + 0.5, z: z + 0.5, span: 18, a: 0, p: 1.5 })
      await look()
      await v.press('岩はだ')
      for (const k of [-3, -2, -1]) await v.pressCell(cellAt(x + k, z + 4), 0)
      const paved = await v.world()
      await v.press('高さ')
      await v.press('高くする')
      for (let k = 0; k < 3; k++) await v.pressCell(cellAt(x, z), 0)
      const high = await v.world()
      expect(high.heights.length, said).toBeGreaterThan(0)
      await v.press('けしゴム')
      await v.pressCell(cellAt(x + 1, z), 0)
      await expect(says(page), said).toHaveText(HELD)
      expect(await v.world(), said + ': nothing was taken').toEqual(high)
      await opensAgain(page, v, said)
      // What the sentence tells to do.
      await look()
      await v.press('けしゴム')
      await drag(page, touch, await spotOf(page, cellAt(x + 1, z)), await spotOf(page, cellAt(x - 1, z)))
      await expect(says(page), said).toHaveText('高くした所を消しました')
      const { cells, heights } = await v.world()
      expect({ cells, heights }, said + ': all of the hill went').toEqual({ cells: paved.cells, heights: [] })
      await opensAgain(page, v, said)
    }
    await glOK(page)
  })

  test('two places the game keeps free side by side come down together, and not one alone', async ({ page }) => {
    const v = visitor(page, touch)
    await v.open(fileEntry('Sandbox'))
    const [x, z] = data.land.start
    const [gx, gz] = data.land.goods[0]
    expect(Math.abs(gx - x) + Math.abs(gz - z), 'the goods lie beside the start').toBe(1)
    const look = () => stand(page, { x: x + 0.5, z: z + 0.5, span: 18, a: 0, p: 1.5 })
    await v.press('高さ')
    await v.press('高くする')
    await page.evaluate(() => ($('size').value = '3'))
    await look()
    for (let k = 0; k < 3; k++) await v.pressCell(cellAt(x, z), 0)
    const high = await v.world()
    await v.press('けしゴム')
    for (const i of [cellAt(x, z), cellAt(gx, gz)]) {
      await v.pressCell(i, 0)
      await expect(says(page)).toHaveText(HELD)
      expect((await v.world()).heights).toEqual(high.heights)
    }
    // Over both, from two cells before the one to two behind the other.
    const [dx, dz] = [gx - x, gz - z]
    const ends = [cellAt(x - 2 * dx, z - 2 * dz), cellAt(gx + 2 * dx, gz + 2 * dz)]
    await drag(page, touch, ...(await Promise.all(ends.map((i) => spotOf(page, i)))))
    await expect(says(page)).toHaveText('高くした所を消しました')
    const left = await page.evaluate((at) => at.flatMap(corners).filter((j) => raised.has(j)), [cellAt(x, z), cellAt(gx, gz)]) // prettier-ignore
    expect(left).toEqual([])
    await opensAgain(page, v, 'both')
  })

  test('a place the game keeps free that is too steep already can be put right with the eraser', async ({ page }) => {
    const v = visitor(page, touch)
    await v.open(fileEntry('Sandbox'))
    const [, [x, z]] = await keptPlaces(page)
    await v.press('けしゴム')
    // As a file may have it: the west side of the place very high, the east side less.
    await page.evaluate(([a, b]) => {
      for (const c of [b, b + 1]) for (const [d, up] of [[a, 6], [a + 1, 3]]) writeHeight(corner(d, c), baseHeights[corner(d, c)] + up)
    }, [x, z]) // prettier-ignore
    await stand(page, { x: x + 0.5, z: z + 0.5, span: 18, a: 0, p: 1.5 })
    await v.pressCell(cellAt(x + 1, z), 0)
    await expect(says(page), 'steep before and after').toHaveText('高くした所を消しました')
    expect((await v.world()).heights.length).toBe(2)
    await v.pressCell(cellAt(x - 1, z), 0)
    await expect(says(page)).toHaveText('高くした所を消しました')
    expect((await v.world()).heights).toEqual([])
    await opensAgain(page, v, 'put right')
  })

  test('whatever a visitor does beside the places the game keeps free, the world opens again as it was', async ({
    page,
  }) => {
    test.setTimeout(300_000)
    const v = visitor(page, touch)
    await v.open(fileEntry('Sandbox'))
    const roll = dice(8400)
    const pick = (list) => list[Math.floor(roll(0, list.length))]
    const [start, camp, ...others] = await keptPlaces(page)
    const count = { changed: 0, erased: 0, held: 0 }
    for (const [x, z] of [start, camp, pick(others), pick(others)]) {
      const done = []
      const near = () => cellAt(x + Math.floor(roll(-2, 3)), z + Math.floor(roll(-2, 3)))
      const use = async (mode, tool, drawn, i = near()) => {
        if (mode) await v.press(mode)
        await v.press(tool)
        await page.evaluate(([amount, size]) => {
          if (!$('amount').disabled) $('amount').value = amount
          if (!$('size').disabled) $('size').value = size
        }, [pick(['1', '2', '3', '5']), pick(['1', '1', '3'])]) // prettier-ignore
        await stand(page, { x: x + 0.5, z: z + 0.5, span: 18, a: 0, p: 1.5 })
        const to = near()
        done.push(`${tool} ${i}${drawn ? '-' + to : ''}`)
        if (drawn) await drag(page, touch, await spotOf(page, i), await spotOf(page, to))
        else await v.pressCell(i, 0)
      }
      const step = async (name) => {
        const button = page.getByRole('button', { name, exact: true })
        if (!(await button.isVisible()) || (await button.isDisabled())) return
        done.push(name)
        await v.press(name)
      }
      const DOES = [
        () => use('高さ', '高くする', roll() < 0.3, cellAt(x, z)),
        () => use('高さ', pick(['高くする', '低くする']), roll() < 0.4),
        () => use('高さ', pick(['平らにする', '坂道']), true),
        () => use('地面', pick(['道', '草地', '岩はだ', '水', '松の木', '家', 'とう', 'さく', 'とび石']), roll() < 0.4),
        () => use('建物', pick(['ゆか', 'かべ', '宿屋']), false),
        () => step(pick(['1つもどす', '1つもどす', '1つすすめる'])),
        () => step(pick(['左に1マスずらす', '上に1マスずらす', '下に1マスずらす', '右に1マスずらす'])),
      ] // prettier-ignore
      for (let n = 0; n < 12; n++) {
        const before = await v.world()
        const erases = n % 3 === 2
        const i = near()
        const drawn = roll() < 0.3
        if (erases) await use(null, 'けしゴム', drawn, i)
        else await (n === 0 ? DOES[0] : pick(DOES))()
        const said = `beside ${x}, ${z}: ${done.join(', ')} (SEED=${seed})`
        const after = await v.world()
        const same = JSON.stringify([before.cells, before.heights, before.buildings]) === JSON.stringify([after.cells, after.heights, after.buildings]) // prettier-ignore
        if (!same) count.changed++
        if (erases) {
          await v.frame()
          const words = await says(page).textContent()
          expect(/を(、すこしだけ)?消しました/.test(words), said + ': ' + words).toBe(!same)
          if (HELD.test(words)) count.held++
          if (!same) count.erased++
          // What is left of the height that was pressed is not said to be gone.
          const stays = await page.evaluate((at) => corners(at).some((j) => raised.has(j)), i)
          if (!drawn && stays) expect(words, said).not.toMatch(/^(高|低)くした所を消しました/)
        }
        await opensAgain(page, v, said)
      }
    }
    expect(count.changed, JSON.stringify(count)).toBeGreaterThan(16)
    expect(count.erased, JSON.stringify(count)).toBeGreaterThan(3)
    await glOK(page)
  })

  test('what the land has of itself is drawn at the height the game has it, and goes up and down with its ground', async ({
    page,
  }) => {
    const v = visitor(page, touch)
    await v.open(fileEntry('Sandbox'))
    const things = await page.evaluate(() => data.features)
    expect(things.length).toBeGreaterThan(20)
    // The height, in steps, at which the page hands the thing at x, z to be drawn, and that of the ground there.
    const drawn = ([x, z, , key]) =>
      page.evaluate(
        ([a, b, name]) => {
          Object.assign(camera, { x: a + 0.5, z: b + 0.5, span: 20, a: 0, p: 1.2 })
          bounds()
          render()
          const { list } = groups.get(name)
          const at = []
          for (let k = 0; k < list.length; k += 4) if (list[k] === a && list[k + 2] === b) at.push(list[k + 1])
          return at
        },
        [x, z, key],
      )
    const roll = dice(8600)
    let moved = 0
    for (const thing of things) {
      const [x, z, high, key] = thing
      const said = `${key} at ${x}, ${z} (SEED=${seed})`
      expect(await drawn(thing), said).toEqual([high])
      // Stepping stones are the only ones whose ground a visitor can move.
      if (!key.startsWith('Stones')) continue
      const by = Math.floor(roll(1, 4)) * (high > 3 && roll() < 0.5 ? -1 : 1)
      const went = await page.evaluate(([i, steps]) => {
        const four = corners(i)
        if (four.some((j) => protectedCorner(j) || !between(planHeights[j] + steps, 0, HEIGHT_LIMIT))) return false
        stroke = blankStroke()
        for (const j of four) cornerEdit(j, planHeights[j] + steps)
        commit(new Map(), stroke.levels)
        stroke = null
        return true
        function between(value, low, top) {
          return value >= low && value <= top
        }
      }, [cellAt(x, z), by]) // prettier-ignore
      if (!went) continue
      moved++
      expect(await drawn(thing), `${said}, ground moved by ${by}`).toEqual([high + by])
      await page.evaluate(() => historyStep(true))
      expect(await drawn(thing), said + ', taken back').toEqual([high])
    }
    expect(moved).toBeGreaterThan(5)
    await glOK(page)
  })

  test('stepping stones stay where the game keeps a place free: without them it is water', async ({ page }) => {
    const v = visitor(page, touch)
    await v.open(fileEntry('Sandbox'))
    // No such place is on this land; another one may have it.
    const [x, z] = await page.evaluate(() => {
      const i = [...fixed].find(([at, kind]) => kind === 'Stones' && baseCells[at] === 3)[0]
      walkProtected.set(i, 'ここはゲームの中で使う場所なので、ふさげません')
      return pos(i)
    })
    await v.press('けしゴム')
    await stand(page, { x: x + 0.5, z: z + 0.5, span: 12, a: 0, p: 1.5 })
    await v.pressCell(cellAt(x, z), 0)
    await expect(says(page)).toHaveText('ここはゲームの中で使う場所なので、ふさげません')
    expect((await v.world()).cells).toEqual([])
  })

  test('pressing any part of a house means that house: the eraser and every tool say why it stays', async ({
    page,
  }) => {
    test.setTimeout(120_000)
    const v = visitor(page, touch)
    await v.open(fileEntry('Sandbox'))
    const roll = dice(8200)
    let above = 0
    for (let n = 0; n < 16; n++) {
      const [x, z] = data.buildings[Math.floor(roll(0, data.buildings.length))].at
      const [tool, reason] = [
        ['けしゴム', 'はじめからある家は、消せません'],
        ['道', 'もとからある建物と入口は、変えられません'],
        ['家', 'もとからある建物と入口は、変えられません'],
      ][n % 3]
      await v.press(tool)
      await stand(page, { x: x + 2, z: z + 2, span: roll(12, 30), a: roll(0, 6.28), p: roll(0.55, 1.3) })
      // A free point of the scene where the house is, every other time on a part of it that hides other ground.
      const point = await page.evaluate(
        ([at, shares, hangs]) => {
          const e = townByCell.get(at)
          const found = []
          for (let py = 6; py < height; py += 9)
            for (let px = 6; px < width; px += 9) {
              if (document.elementFromPoint(px, py) !== canvas) continue
              const [gx, gz] = ground(px, py)
              const hitAt = pickTown(sightLine(px, py), elevation(gx, gz))
              if (hitAt && townByCell.get(hitAt.cell) === e) found.push([px, py, cell(floor(gx), floor(gz)), e.cells.includes(cell(floor(gx), floor(gz)))])
            }
          const over = hangs ? found.filter(([, , , own]) => !own) : []
          const list = over.length ? over : found
          return list[floor(shares * list.length)]
        },
        [await page.evaluate(([a, b]) => townEntries.find(({ at }) => at[0] === a && at[1] === b).cells[0], [x, z]), roll(), n % 2 === 0],
      ) // prettier-ignore
      if (!point) continue
      if (!point[3]) above++
      await v.pressAt(point[0], point[1])
      const said = `case ${n}: ${tool} on the house at ${x}, ${z}, over cell ${point[2]} (SEED=${seed})`
      await expect(says(page), said).toContainText(reason)
      const world = await v.world()
      expect([world.cells, world.heights], said).toEqual([[], []])
    }
    expect(above, 'presses on a part that hangs over other ground').toBeGreaterThan(2)
  })

  test('what was made on the land before is refused in one sentence, and is not shown as one’s own', async ({
    page,
  }) => {
    const world = {
      version: isRoomTest ? 4 : 2,
      seed: OLD.seed,
      revision: OLD.revision,
      heights: [],
      cells: [[768, 760, 1, 0]],
    }
    const kept = JSON.stringify({ ...world, camera: [768, 760, 42, 0, 0.9], ...(isRoomTest && { buildings: [] }) })
    await page.addInitScript(
      ([old, text]) => {
        if (sessionStorage.getItem('begun')) return
        sessionStorage.setItem('begun', 'yes')
        for (const form of [1, 2]) localStorage.setItem(`goccha.world.${form}.${old.seed}.${old.revision}`, JSON.stringify({ design: text }))
      },
      [OLD, kept],
    ) // prettier-ignore
    const v = visitor(page, touch)
    await v.open(fileEntry('Sandbox'))
    expect((await v.world()).cells).toEqual([])
    const [x, z] = openField(5, 5)
    const here = cellAt(x, z)
    await stand(page, { x: x + 0.5, z: z + 0.5, span: 16, a: 0, p: 1.2 })
    await v.press('岩はだ')
    await v.pressCell(here, 0)
    const mine = (await v.world()).cells
    expect(mine).toEqual([[here, 5]])

    await v.press('保存・読みこみ')
    await page.locator('#project summary').click()
    const land = { seed: OLD.seed, fingerprint: OLD.fingerprint }
    for (const file of [
      { ...world, version: 1 },
      { ...world, version: 2 },
      { ...world, version: 4, buildings: [] },
      { format: 'goccha.map', version: 1, land, heights: [], ground: [[768, 760, 'road']], standing: [], buildings: [] },
    ]) {
      await page.getByLabel('つくった世界の文字').fill(JSON.stringify(file))
      await v.press('はりつけた文字を読む')
      await expect(page.locator('#error')).toHaveText(/別の地図でつくった.*いまの世界はそのままです/)
      expect((await v.world()).cells).toEqual(mine)
    } // prettier-ignore
    await page.locator('#project').getByRole('button', { name: '閉じる' }).click()

    await v.press('作品')
    const work = { format: 'goccha.building', version: 1, title: '古い宿', author: '旅人', use: 'inn', rows: ['###', '#b#', '#d#'], goals: ['b'], place: { seed: OLD.seed, revision: OLD.revision, at: [750, 750] } } // prettier-ignore
    await page.locator('#workFile').setInputFiles({ name: 'work.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(work)) }) // prettier-ignore
    await expect(page.locator('#works')).toContainText('別の地図でつくったファイルなので、ここでは読めません。')
    expect((await v.world()).cells).toEqual(mine)
    await glOK(page)
  })

  test('views, names, the walk and the sample fit the town: nothing begins inside a house or points at nothing', async ({
    page,
  }) => {
    const v = visitor(page, touch)
    await v.open(fileEntry('Build'))
    const fit = await page.evaluate(() => {
      const near = (x, z, r, is) => {
        for (let dz = -r; dz <= r; dz++)
          for (let dx = -r; dx <= r; dx++) if (is(cell(floor(x) + dx, floor(z) + dz))) return true
        return false
      }
      const seen = ([x, z, span, a, p]) => {
        Object.assign(camera, { x, z, span, a, p })
        bounds()
        render()
        return townEntries.filter(({ at, cells }) => {
          const [u, w] = project(at[0], at[1])
          return cells.length && u > 0 && w > 0 && u < width && w < height
        }).length
      }
      const [hx, hz, sx, sz] = data.commute
      const well = data.land.sites.find(({ kind }) => kind === 'plaza_well')
      return {
        walk: pathfind([cell(hx, hz), cell(sx, sz)]).length,
        begins: [cell(hx, hz), cell(sx, sz), sampleSite, cell(...data.land.start)].filter((i) => locked(i)),
        sample: [...draft.keys()].filter((i) => partAt(i)).length || roomPlan().byCell.size,
        lost: data.sites.filter(([x, z]) => !near(x, z, 7, (i) => fixed.has(i))).map(([, , name]) => name),
        square: near(...well.at, 3, (i) => baseCells[i] === 7),
        opening: seen(townView()),
        town: seen(shots.town()),
        stage: stageSite(15),
      }
    })
    expect(fit.walk, 'steps from the home to the shop').toBeGreaterThan(8)
    expect(fit.begins).toEqual([])
    expect(fit.sample).toBeGreaterThan(20)
    expect(fit.lost, 'names with nothing near them').toEqual([])
    expect(fit.square, 'the square is paved').toBe(true)
    expect(fit.opening).toBeGreaterThan(1)
    expect(fit.town).toBeGreaterThan(5)
    expect(fit.stage, 'a play finds a stage near the town').not.toBeNull()
  })

  test('the ground looks as in the game: the same picture near by, the colour of its map from afar', async ({
    page,
  }) => {
    const v = visitor(page, touch)
    await v.open(fileEntry('Sandbox'))
    const { createHash } = require('node:crypto')
    // In the order in which the ground is drawn with them.
    const [ROAD, DIRT, STONE] = [1, 2, 5]
    const names = ['grass', 'road', 'dirt', 'rock', 'stone', 'cartway', 'footway']
    for (const [k, name] of names.entries()) {
      const sum = createHash('sha256')
        .update(Buffer.from(data.tiles[k].split(',')[1], 'base64'))
        .digest('hex')
      expect(sum, `the picture of ${name} above ground`).toBe(answers.looks[name].picture)
    }
    const roll = dice(8700)
    const [x, z] = openField(24, 24).map((n) => n + Math.floor(roll(-3, 4)))
    const paint = async (word, at) => {
      await stand(page, { x: at[0] + 0.5, z: at[1] + 0.5, span: 16, a: 0, p: 1.2 })
      await v.press(word)
      await page.evaluate(() => void ($('size').value = '5'))
      await v.pressCell(cellAt(...at), 0)
      return Array.from({ length: 25 }, (_, k) => cellAt(at[0] - 2 + (k % 5), at[1] - 2 + Math.floor(k / 5)))
    }
    const mine = await paint('岩はだ', [x, z])
    const way = await paint('道', [x + 5, z])
    // And what the land itself has of them, where nothing stands on it and all is level.
    const own = (id) =>
      page.evaluate(
        ([ground, from]) => {
          // Shadows fall to the south-east, less far than the thing that throws them is high.
          const tall = (i) => fixed.has(i) || trees[i] || townByCell.has(i) || (baseCells[i] === ROCK && wildAt(i))
          const alone = (i) => {
            const [cx, cz] = pos(i)
            if (cx < 8 || cz < 5 || cx > W - 2 || cz > H - 2 || flatness(i, baseHeights) !== 0) return false
            for (let b = cz - 5; b <= cz + 1; b++)
              for (let a = cx - 8; a <= cx + 1; a++) {
                const by = max(abs(a - cx), abs(b - cz)) < 2
                if (
                  tall(cell(a, b)) ||
                  (by && (wildAt(cell(a, b)) || (ground === 5 && baseCells[cell(a, b)] !== ground)))
                )
                  return false
              }
            return true
          }
          const free = [...baseCells.keys()].filter((i) => baseCells[i] === ground && alone(i))
          return Array.from({ length: 6 }, (_, k) => free[floor(((k + from) / 6) * free.length)])
        },
        [id, roll()],
      )
    // How far each point of these cells is from the game's picture, in the light that falls on the land here.
    const off = (cells, name) =>
      page.evaluate(
        async ([list, picture, metres, spots]) => {
          const image = new Image()
          image.src = picture
          await image.decode()
          const c = Object.assign(document.createElement('canvas'), { width: image.width, height: image.height })
          const pen = c.getContext('2d', { willReadFrequently: true })
          pen.drawImage(image, 0, 0)
          // In the middle of a point of the picture: on its edge either neighbour may be seen.
          const fine = image.width / metres
          const middles = spots.map((at) => at.map((n) => (floor(n * fine) + 0.5) / fine))
          const points = []
          for (const i of list) {
            const [cx, cz] = pos(i)
            Object.assign(camera, { x: cx + 0.5, z: cz + 0.5, span: 5, a: 0, p: 1.56 })
            bounds()
            render()
            const all = new Uint8Array(canvas.width * canvas.height * 4)
            gl.readPixels(0, 0, canvas.width, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, all)
            for (const [u, w] of middles) {
              const [sx, sy] = project(cx + u, cz + w)
              const k = 4 * ((canvas.height - 1 - floor((sy * canvas.height) / height)) * canvas.width + floor((sx * canvas.width) / width)) // prettier-ignore
              const texel = [cx + u, cz + w].map((n) => floor(((n % metres) / metres) * image.width))
              points.push([[...all.subarray(k, k + 3)], pen.getImageData(...texel, 1, 1).data.slice(0, 3)])
            }
          }
          const sum = (k) => points.reduce((n, pair) => n + pair[k][0] + pair[k][1] + pair[k][2], 0)
          const light = sum(0) / sum(1)
          return points.map(([seen, there]) => max(...seen.map((n, k) => abs(n / light - there[k]))))
        },
        [cells, data.tiles[names.indexOf(name)], answers.looks[name].metres, Array.from({ length: 40 }, () => [roll(0.1, 0.9), roll(0.1, 0.9)])],
      ) // prettier-ignore
    await v.press('見まわす')
    for (const [what, cells, name] of [
      ['岩はだ', mine, 'stone'],
      ['道', way, 'road'],
      ['stone of the land', await own(STONE), 'stone'],
      ['road of the land', await own(ROAD), 'road'],
      ['dirt of the land', await own(DIRT), 'dirt'],
    ]) {
      const far = await off(cells, name)
      const right = far.filter((n) => n < 7).length
      expect(right / far.length, `${what} at ${cells[0]} (SEED=${seed})`).toBeGreaterThan(0.9)
    }

    // From afar the ground has one colour, on the whole map and on the small one too.
    const chart = [0, 2, 4].map((k) => Number.parseInt(answers.looks.stone.map.slice(k, k + 2), 16))
    const like = (seen, said) => {
      const light = seen.reduce((a, b) => a + b) / chart.reduce((a, b) => a + b)
      for (const c of [0, 1, 2]) expect(Math.abs(seen[c] / light - chart[c]), `${said}: ${seen}`).toBeLessThan(6)
    }
    const from = (span, cells) =>
      page.evaluate(
        ([wide, list]) => {
          const sums = [0, 0, 0]
          for (const i of list) {
            const [cx, cz] = pos(i)
            Object.assign(camera, { x: cx + 0.5, z: cz + 0.5, span: wide, a: 0, p: 1.56 })
            render()
            const one = new Uint8Array(4)
            const [sx, sy] = project(cx + 0.5, cz + 0.5)
            gl.readPixels(floor((sx * canvas.width) / width), canvas.height - 1 - floor((sy * canvas.height) / height), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, one) // prettier-ignore
            for (const c of [0, 1, 2]) sums[c] += one[c] / list.length
          }
          return sums
        },
        [span, cells],
      )
    for (const span of [261, roll(261, 420)]) {
      like(await from(span, [cellAt(x, z)]), `岩はだ from ${span} m`)
      like(await from(span, await own(STONE)), `stone of the land from ${span} m`)
    }
    const small = await page.evaluate((ground) => {
      const c = Object.assign(document.createElement('canvas'), { width: W / 2, height: H / 2 })
      const pen = c.getContext('2d', { willReadFrequently: true })
      pen.drawImage(mapImage, 0, 0)
      const all = pen.getImageData(0, 0, W / 2, H / 2).data
      const sums = [0, 0, 0]
      let n = 0
      for (let b = 0; b < H; b += 2)
        for (let a = 0; a < W; a += 2) {
          const four = [cell(a, b), cell(a + 1, b), cell(a, b + 1), cell(a + 1, b + 1)]
          if (four.some((i) => baseCells[i] !== ground || fixed.has(i))) continue
          for (const k of [0, 1, 2]) sums[k] += all[4 * ((b / 2) * (W / 2) + a / 2) + k]
          n++
        }
      return sums.map((sum) => sum / n)
    }, STONE)
    like(small, 'stone on the map')

    // The button shows a part of the same picture, and no word of the page calls it paving.
    expect(await page.locator('#palette [data-tool=paving] image').getAttribute('href')).toBe(data.tiles[4])
    expect(readFileSync(filePath('Sandbox'), 'utf8')).not.toContain('石だたみ')
    await glOK(page)
  })

  // With ROOM_MEASURES a building is drawn by other means (room.js).
  if (!isRoomTest)
    test('a visitor’s building is the same house from every distance, also beside a slope', async ({ page }) => {
      // Small, for where every picture is drawn in software.
      if (!touch) await page.setViewportSize({ width: 560, height: 560 })
      const v = visitor(page, touch)
      await v.open(fileEntry('Sandbox'))
      const roll = dice(8800)
      for (let n = 0; n < 3; n++) {
        const [w, h] = [Math.floor(roll(3, 11)), Math.floor(roll(3, 9))]
        const [x, z] = openField(24, 24)
        const house = {
          left: x - (w >> 1), top: z - (h >> 1), w, h,
          kinds: Array.from({ length: w * h }, () => roll()),
          hill: n % 2 ? Math.floor(roll(3, 7)) : 0,
        } // prettier-ignore
        const look = { a: roll(0, 6.28), p: roll(0.6, 1.2) }
        const spans = [76, roll(76, 150), roll(150, 300), roll(300, 500)]
        const spots = Array.from({ length: 4000 }, () => [roll(-1, 1), roll(-1, 1)])
        const seen = await page.evaluate(
          ([b, c, wide, points]) => {
            const put = (o, i) => setCell(i, addItem(baseCells[i], o))
            const all = Array.from({ length: b.w * b.h }, (_, k) => [k % b.w, floor(k / b.w), b.kinds[k]])
            for (const i of draft.keys()) setCell(i, baseCells[i])
            for (const j of raised.keys()) writeHeight(j, baseHeights[j])
            const level = baseHeights[corner(b.left, b.top)]
            // Behind the house, as the visitor sees it, the land falls away: so it hides nothing of the house.
            const [ux, uz] = abs(sin(c.a)) > abs(cos(c.a)) ? [Math.sign(sin(c.a)), 0] : [0, -Math.sign(cos(c.a))]
            const behind = (px, pz) => ux * (px - b.left - (ux > 0 ? b.w : 0)) + uz * (pz - b.top - (uz > 0 ? b.h : 0))
            if (b.hill)
              for (let pz = b.top - 9; pz <= b.top + b.h + 9; pz++)
                for (let px = b.left - 9; px <= b.left + b.w + 9; px++) {
                  const d = behind(px, pz)
                  if (d > 0 && d < 7) writeHeight(corner(px, pz), max(0, level - min(d, b.hill)))
                }
            stop()
            const picture = (span) => {
              Object.assign(camera, c, { x: b.left + b.w / 2, z: b.top + b.h / 2, span })
              render()
              const pixels = new Uint8Array(canvas.width * canvas.height * 4)
              gl.readPixels(0, 0, canvas.width, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
              return pixels
            }
            const bare = wide.map(picture)
            for (const [dx, dz, kind] of all) {
              const edge = dx === 0 || dz === 0 || dx === b.w - 1 || dz === b.h - 1
              const wall = dz === b.h - 1 && dx === b.w >> 1 ? DOOR : kind < 0.4 ? WINDOW : WALL
              put(edge ? wall : kind < 0.1 ? FIRE : FLOOR, cell(b.left + dx, b.top + dz))
            }
            // The middle colour of a square of the scene, `metres` wide, (u, w) metres from the middle of the picture.
            const colour = (pixels, span, [u, up], metres) => {
              const k = canvas.height / span
              const from = [canvas.width / 2 + (u - metres / 2) * k, canvas.height / 2 + (up - metres / 2) * k].map(round)
              const side = max(1, round(metres * k))
              const sums = [0, 0, 0]
              for (let py = from[1]; py < from[1] + side; py++)
                for (let px = from[0]; px < from[0] + side; px++)
                  for (const m of [0, 1, 2]) sums[m] += pixels[4 * (py * canvas.width + px) + m]
              return sums.map((sum) => sum / side / side)
            }
            // Near by, where every part of it is large: on the house, away from its outline.
            const NEARBY = 30
            const near = picture(NEARBY)
            const pictures = wide.map(picture)
            camera.span = NEARBY
            render()
            const reach = 2 + max(b.w, b.h) * 0.75
            // What a press meets, a quarter of a metre apart.
            const STEP = 0.25
            const met = new Map()
            const onHouse = (q, r) => {
              const key = q + ' ' + r
              if (!met.has(key)) {
                const [sx, sy] = [width / 2 + (q * STEP * height) / NEARBY, height / 2 - (r * STEP * height) / NEARBY]
                met.set(key, pickPart(sx, sy, ...ground(sx, sy)) !== null)
              }
              return met.get(key)
            }
            const limit = (width / height) * NEARBY * 0.5 - 1
            // SwiftShader, which draws where there is no GPU, darkens a roof with the distance: by up to 70 at 600 m,
            // where a GPU keeps its colour to within 10.
            const info = gl.getExtension('WEBGL_debug_renderer_info')
            const software = /SwiftShader/.test(info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : '')
            const out = []
            for (const [k, span] of wide.entries()) {
              const metres = max(0.5, (3 * span) / canvas.height)
              // Points on the house and points beside it, none of them near its outline.
              const sides = { on: [], off: [] }
              const by = Math.ceil(metres / STEP)
              for (const [q, r] of points.map((at) => at.map((part) => round((part * reach) / STEP)))) {
                if (abs(q * STEP) > limit - metres) continue
                const about = [-by, 0, by].flatMap((du) => [-by, 0, by].map((dv) => onHouse(q + du, r + dv)))
                if (about.every(Boolean)) sides.on.push([q * STEP, r * STEP])
                else if (!about.some(Boolean)) sides.off.push([q * STEP, r * STEP])
              }
              const far = pictures[k]
              // The house is the near one made smaller; beside it is the land as it was, or the shadow on it.
              const right = (list, pixels, from, most) =>
                list.filter((at) => {
                  const [one, two] = [colour(pixels, from, at, metres), colour(far, span, at, metres)]
                  return max(...one.map((value, m) => abs(value - two[m]))) < most
                }).length
              out.push([span, sides.on.length, right(sides.on, near, NEARBY, software && span >= 150 ? 90 : 40), sides.off.length, right(sides.off, bare[k], span, 60)])
            }
            // A slope behind the house leaves every point of its roof as it is on level land.
            for (const j of raised.keys()) writeHeight(j, baseHeights[j])
            for (const [k, span] of b.hill ? wide.entries() : []) {
              const flat = picture(span)
              let torn = 0
              for (let m = 0; m < flat.length; m += 4)
                if (flat[m] > flat[m + 1] * 1.4 && max(...[0, 1, 2].map((q) => abs(flat[m + q] - pictures[k][m + q]))) > 40) torn++
              out[k].push(torn)
            }
            return out
          },
          [house, look, spans, spots],
        ) // prettier-ignore
        const said = `${w} x ${h}, slope ${house.hill}, ${JSON.stringify(look)} (SEED=${seed}): ${JSON.stringify(seen)}`
        for (const [span, on, there, off, land, torn = 0] of seen) {
          if (span < 150) expect(on, said).toBeGreaterThan(10)
          expect(there, `the house from ${span} m, ${said}`).toBeGreaterThanOrEqual(on * 0.95 - 1)
          expect(torn, `the roof beside a slope from ${span} m, ${said}`).toBeLessThan(4)
          expect(land, `beside the house from ${span} m, ${said}`).toBeGreaterThanOrEqual(off * 0.97 - 1)
        }
      }
      await glOK(page)
    })

  test('the page for the exhibit is one file', () => {
    const page = readFileSync(filePath('Build'), 'utf8')
    expect(page).not.toMatch(/<script[^>]+src=|<link[^>]+href=(?!"data:)/)
  })
}
