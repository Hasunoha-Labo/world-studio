// Building with a finger, as fingers are: they land beside what was aimed at, they slip before they
// are lifted, they rest, and a second one comes down later than the first. A browser under test has
// no finger; these are drawn from what is known of them (Parhi et al. 2006, Holz and Baudisch 2010).
const { test, expect } = require('@playwright/test')
const { isRoomTest, seed, dice, fileEntry, visitor, fingers } = require('./studio-kit.cjs')
test.use({ channel: 'chrome', hasTouch: true, isMobile: true, actionTimeout: 6000 })

const PX = 0.16 // mm of a phone's screen in one CSS px
// The survey's five sizes: what a phone's browser leaves of its screen.
const PHONES = [[375, 553], [430, 739], [667, 331], [932, 350], [844, 280]] // prettier-ignore
// A number around 0 as errors are spread, `spread` being their standard deviation.
const error = (roll, spread) => Math.sqrt(-2 * Math.log(roll(1e-6, 1))) * Math.cos(2 * Math.PI * roll()) * spread
const LAND = 1.6 / PX, // px: how far beside its aim a finger comes down
  SLIP = 1.4 / PX // px: how far it goes before it is lifted, though it only pressed

// The cells of the world that differ from what `before` says of them.
const changed = (page, before) =>
  page.evaluate((old) => {
    const was = new Map(old),
      cur = new Map(draft)
    if (ROOM_MEASURES) {
      for (const [i, cl] of roomPlan().byCell) {
        const list = cl.thingsByCell.get(i)
        const sig = list ? list.map((e) => e.thing.piece + '@' + e.thing.facing).join(',') : ''
        cur.set(i, String(draft.get(i) ?? '') + '|' + cl.markByCell.get(i) + '|' + sig)
      }
    }
    const out = []
    for (const i of new Set([...cur.keys(), ...was.keys()])) if (cur.get(i) !== was.get(i)) out.push(i)
    return out
  }, before)
const cellsNow = (page) =>
  page.evaluate(() => {
    if (!ROOM_MEASURES) return [...draft]
    const cur = new Map(draft)
    for (const [i, cl] of roomPlan().byCell) {
      const list = cl.thingsByCell.get(i)
      const sig = list ? list.map((e) => e.thing.piece + '@' + e.thing.facing).join(',') : ''
      cur.set(i, String(draft.get(i) ?? '') + '|' + cl.markByCell.get(i) + '|' + sig)
    }
    return [...cur]
  })
const middle = (page, i) =>
  page.evaluate((at) => {
    const [x, z] = pos(at)
    return project(x + 0.5, z + 0.5, elevation(x + 0.5, z + 0.5) + 0.1)
  }, i)

for (const [width, height] of PHONES)
  test.describe(`${width}x${height}`, () => {
    test.use({ viewport: { width, height } })

    test('L1: what is put down ends on the cell that was meant, without an undo', async ({ page }) => {
      test.setTimeout(90_000)
      const v = visitor(page, true)
      await v.open(fileEntry('Build'))
      const hand = await fingers(page),
        roll = dice(3000 + width)
      // The open ground inside the inn and a cell around it, all in view (L5).
      const places = await page.evaluate(() => {
        const [left, top, w, h] = stampFrame(sampleSite),
          out = []
        for (let z = top - 1; z <= top + h; z++)
          for (let x = left - 1; x <= left + w; x++) {
            const c = cell(x, z)
            if (ROOM_MEASURES) {
              if (partAt(c) === FLOOR && suitable(c) && !roomPlan().byCell.get(c)?.thingsByCell.has(c)) out.push(c)
            } else if ([0, FLOOR].includes(partAt(c)) && suitable(c)) {
              out.push(c)
            }
          }
        return out
      })
      let moves = 0
      const COUNT = 14
      // How each press ended: on the cell that was meant, at once or by the arrows; not taken, and told
      // why; or stopped on the way by something that stands there, which is told as well.
      const ends = { 'at once': 0, 'by arrows': 0, 'on a bar': 0, 'not taken': 0, 'an arrow refused': 0 }
      await v.press(isRoomTest ? '酒場の卓' : 'テーブル')
      for (let n = 0; n < COUNT; n++) {
        const [aim] = places.splice(Math.floor(roll(0, places.length)), 1)
        const [x, y] = await middle(page, aim),
          before = await cellsNow(page)
        const down = [x + error(roll, LAND), y + error(roll, LAND)],
          way = roll(0, 2 * Math.PI),
          far = roll(0, SLIP)
        const under = await page.evaluate(([u, w]) => document.elementFromPoint(u, w)?.id, down)
        if (under !== 'gl') {
          ends['on a bar']++
          continue
        }
        await hand.drag(down, [down[0] + Math.cos(way) * far, down[1] + Math.sin(way) * far], 3)
        const said = `${n}, meant ${aim}, landed ${down.map(Math.round)}, slipped ${Math.round(far)} px (SEED=${seed})`
        const first = await changed(page, before)
        expect(first.length, said + ': one thing at most').toBeLessThanOrEqual(1)
        if (!first.length) {
          ends['not taken']++
          const told = await page.evaluate(() => Boolean(message || (ROOM_MEASURES && furnChosenEntry())))
          expect(told, said + ': it is told why not').toBe(true)
          continue
        }
        let [at] = first
        const direct = at === aim
        let arrowHidden = false
        // They look where it stands, and press the arrow that leads on to where they meant it.
        for (let k = 0; at !== aim && k < 8; k++) {
          const [u, w] = await middle(page, at)
          const arrows = { nudgeLeft: [-1, 0], nudgeRight: [1, 0], nudgeUp: [0, -1], nudgeDown: [0, 1] }
          const options = await page.evaluate(
            ([from, ways]) => Object.entries(ways).map(([id, [dx, dy]]) => [id, besideOnScreen(from, dx, dy)]),
            [at, arrows],
          )
          // The view may have moved with the thing: what they meant is where it is now.
          const [mx, my] = await middle(page, aim)
          const score = async ([, to]) => {
            const [a, b] = await middle(page, to)
            return Math.hypot(a - mx, b - my)
          }
          const away = await Promise.all(options.map(score))
          const [id] = options[away.indexOf(Math.min(...away))]
          expect(Math.min(...away), said + ': an arrow leads nearer').toBeLessThan(Math.hypot(u - mx, w - my))
          if (isRoomTest && !(await page.locator('#' + id).isVisible())) {
            const [dx, dy] = arrows[id]
            const reallyShut = await page.evaluate(
              ([adx, ady]) => {
                const e = furnChosenEntry()
                return Boolean(e) && furnMoveTarget(e, adx, ady) === null
              },
              [dx, dy],
            )
            expect(reallyShut, `${said}: hidden arrow ${id} must actually be blocked`).toBe(true)
            arrowHidden = true
            break
          }
          await v.hit(page.locator('#' + id))
          moves++
          const now = await changed(page, before)
          expect(now.length, said + ': still one thing').toBe(1)
          if (now[0] === at)
            break // something stands there: it was told
          ;[at] = now
        }
        const now = await changed(page, before)
        const blocked = now[0] !== aim && (arrowHidden || (await page.evaluate(() => message)))
        ends[blocked ? 'an arrow refused' : direct ? 'at once' : 'by arrows']++
        if (!blocked) expect(now, said).toEqual([aim])
      }
      test.info().annotations.push({
        type: 'L1',
        description: `${width}x${height}: ${JSON.stringify(ends)}, ${moves} arrow presses`,
      })
      expect(ends['at once'] + ends['by arrows'], 'most end where they were meant').toBeGreaterThan(COUNT * 0.5)
      // Each thing with its moves is one step (furniture place + arrow moves fold into one undo step too).
      const steps = await page.evaluate(() => past.length)
      expect(steps).toBeLessThanOrEqual(COUNT + 1)
    })

    test('L1: a line is laid where the finger went, from where it began', async ({ page }) => {
      const v = visitor(page, true)
      await v.open(fileEntry('Sandbox'))
      const hand = await fingers(page),
        roll = dice(3100 + width)
      await v.press('道')
      // An undo brings the view to what it changed; here it is there at once.
      await page.emulateMedia({ reducedMotion: 'reduce' })
      for (let n = 0; n < 4; n++) {
        await page.evaluate(() => {
          for (const i of draft.keys()) setCell(i, undefined)
          render()
        })
        const from = await v.freeLand(roll),
          to = await v.freeLand(roll)
        if (Math.hypot(to[0] - from[0], to[1] - from[1]) < 40) continue
        const ends = await page.evaluate(
          (points) => points.map(([offsetX, offsetY]) => hit({ offsetX, offsetY })),
          [from, to],
        )
        await hand.drag(from, to, 10)
        const told = await page.evaluate(() => message)
        const laid = (await cellsNow(page)).map(([i]) => i),
          said = `from ${from.map(Math.round)} to ${to.map(Math.round)} (SEED=${seed})`
        // Both ends are road now: laid just now, or as the map had it; or they are not to be changed.
        const missing = await page.evaluate(
          (cells) =>
            cells.filter((i) => !locked(i) && allowed(i, valueFor(i)) && (draft.get(i) ?? baseAt(i)) % 8 !== 1),
          ends,
        )
        expect(missing, said + `, laid ${laid.length}, told: ${told}`).toEqual([])
        const steps = await page.evaluate(() => past.length)
        await v.press('1つもどす')
        expect(await cellsNow(page), said + ': one undo takes the whole line').toEqual([])
        expect(await page.evaluate(() => past.length)).toBe(steps - 1)
      }
    })

    test('L1: a press that slips lays one cell, and the arrows lead where they point, however the view is turned', async ({
      page,
    }) => {
      test.setTimeout(120_000)
      const v = visitor(page, true)
      await v.open(fileEntry('Build'))
      const hand = await fingers(page),
        roll = dice(3050 + width)
      const ARROWS = { nudgeLeft: [-1, 0], nudgeRight: [1, 0], nudgeUp: [0, -1], nudgeDown: [0, 1] }
      let laid = 0
      for (let n = 0; n < 9; n++) {
        await v.press(['かべ', 'ゆか', 'まど'][n % 3])
        await page.evaluate(
          ([a, p]) => {
            // Open grass, where everything can stand.
            Object.assign(camera, { x: 735, z: 735, span: 22, a, p })
            bounds()
            render()
          },
          [roll(-3.1, 3.1), roll(0.6, 1.3)],
        )
        // Drawn, before a finger comes down: the page would hear of its lifting late.
        await v.frame()
        const before = await cellsNow(page),
          [x, y] = await v.freeLand(roll),
          way = roll(0, 2 * Math.PI),
          far = roll(6, 11)
        const meant = await page.evaluate(([offsetX, offsetY]) => hit({ offsetX, offsetY }), [x, y])
        await hand.drag([x, y], [x + Math.cos(way) * far, y + Math.sin(way) * far], 4)
        const said = `${n} at ${[x, y].map(Math.round)}, slipped ${Math.round(far)} px (SEED=${seed})`
        if (!(await page.evaluate((i) => suitable(i) || partAt(i) > 0, meant))) continue
        expect(await changed(page, before), said).toEqual([meant])
        laid++
        for (const [id, [dx, dy]] of Object.entries(ARROWS)) {
          const [from] = await changed(page, before)
          await v.hit(page.locator('#' + id))
          const [to] = await changed(page, before)
          if (to === from) continue // something is in the way there, and it was told
          const [[u, w], [k, l]] = [await middle(page, from), await middle(page, to)]
          const along = ((k - u) * dx + (l - w) * dy) / Math.hypot(k - u, l - w)
          expect(along, `${said}: ${id}`).toBeGreaterThan(0.35)
        }
      }
      expect(laid, `some were laid (SEED=${seed})`).toBeGreaterThan(4)
    })

    test('L4: a building that is all in view stays so beside the list of ways to look, at every turn', async ({
      page,
    }) => {
      test.setTimeout(120_000)
      const v = visitor(page, true)
      await v.open(fileEntry('Build'))
      await page.emulateMedia({ reducedMotion: 'reduce' })
      const roll = dice(3800 + width)
      // The four corners of the building on the ground, and what lies on them.
      const hidden = () =>
        page.evaluate(() => {
          const [x0, z0, x1, z1] = boxOf(nearbyFootprint())
          return [[x0, z0], [x1, z0], [x0, z1], [x1, z1]].map(([x, z]) => {
            const [u, w] = project(x, z)
            return document.elementFromPoint(u, w)?.id || 'a bar'
          }).filter((id) => id !== 'gl') // prettier-ignore
        })
      // A turn that needs more room takes it, and gives it back: seen as near as the scene allows, square to
      // the screen, the building is as large as before once it has been turned there and back.
      await v.press('作った所へ')
      await page.evaluate(() => {
        Object.assign(camera, { a: 0, span: 3 })
        showBox(...boxOf(nearbyFootprint()), 4)
        render()
      })
      await v.press('見かた')
      const spans = []
      for (const name of ['', '左', '左', '左', '右', '右', '右']) {
        if (name) await v.press(`視点を${name}に回す`)
        spans.push((await v.view()).span)
      }
      expect(spans[3] / spans[0], `turned (${spans})`).toBeGreaterThan(1.02)
      expect(spans[6] / spans[0], `there and back (${spans})`).toBeCloseTo(1, 2)
      await v.press('見かた')
      for (let n = 0; n < 3; n++) {
        await v.press('作った所へ')
        await v.press('見かた')
        await page.evaluate(
          (a) => {
            camera.a = a
            const [x0, z0, x1, z1] = boxOf(nearbyFootprint())
            showBox(x0, z0, x1, z1, 1.2)
            render()
          },
          roll(-3, 3),
        )
        const before = await v.view()
        expect(await hidden(), 'before').toEqual([])
        await v.press('見かた')
        expect(await hidden(), `opened (SEED=${seed})`).toEqual([])
        // Pressed there and back again, the building is seen as large as it was.
        await v.press('見かた')
        const again = await v.view()
        for (const key of ['x', 'z', 'span']) expect(again[key], 'closed again: ' + key).toBeCloseTo(before[key], 1)
        await v.press('見かた')
        for (let k = 0; k < 9; k++) {
          const name = ['視点を左に回す', '視点を右に回す', 'もっと上から見る', 'もっと横から見る'][
            Math.floor(roll(0, 4))
          ]
          await v.press(name)
          await v.frame()
          expect(await hidden(), `${n}.${k} ${name} (SEED=${seed})`).toEqual([])
        }
        await v.press('見かた')
        await v.frame()
        expect(await hidden(), `closed (SEED=${seed})`).toEqual([])
        expect((await v.view()).span, 'no farther away than before, but for the turn').toBeLessThan(before.span * 1.4)
      }
    })

    test('M2: what a finger took away is not moved on to take something else', async ({ page }) => {
      const v = visitor(page, true)
      await v.open(fileEntry('Build'))
      await v.press(isRoomTest ? '酒場の卓' : 'テーブル')
      const i = await page.evaluate(() => sampleSite + W)
      await v.pressCell(i)
      await expect(page.locator('#nudgeLeft')).toBeVisible()
      await v.press('けしゴム')
      await v.pressCell(i)
      await expect(page.locator('#instruction')).toContainText(
        isRoomTest ? '酒場の卓を消しました' : 'テーブルを消しました',
      )
      await expect(page.locator('#nudgeLeft')).toBeHidden()
    })

    test('L2: a finger that rests, or is the first of two, builds nothing', async ({ page }) => {
      test.setTimeout(60_000)
      await page.clock.install()
      const v = visitor(page, true)
      await v.open(fileEntry('Build'))
      const hand = await fingers(page),
        roll = dice(3200 + width)
      await v.press('かべ')
      const before = await v.world()
      for (let n = 0; n < 12; n++) {
        const [x, y] = await v.freePoint(roll),
          tremble = () => [x + roll(-4, 4), y + roll(-4, 4)],
          said = `${n} at ${Math.round(x)}, ${Math.round(y)} (SEED=${seed})`
        await hand.start([[x, y]])
        if (n % 2) {
          // It rests, trembles, and is lifted; or slides away after the rest.
          await page.clock.runFor(roll(1300, 5000))
          await hand.move([tremble()])
          if (n % 4 === 1) await hand.move([[x + 60, y - 30]])
        } else {
          await page.clock.runFor(roll(0, 600))
          await hand.move([tremble()])
          await hand.start([[x, y], [x + 70, y + 20]]) // prettier-ignore
          await hand.move([[x - 20, y], [x + 95, y + 20]]) // prettier-ignore
        }
        await hand.end()
        expect(await v.world(), said).toEqual(before)
      }
    })

    test('L2: before the first touch it is shown that a finger builds, and how to look round', async ({ page }) => {
      const v = visitor(page, true)
      await v.open(fileEntry('Build'))
      const edge = () => page.evaluate(() => getComputedStyle($('bars'), '::before').borderTopWidth)
      const OF = { かべ: '建物', ベッド: '建物', 道: '地面', 家: '地面', 高くする: '高さ' }
      for (const [tool, mode] of Object.entries(OF)) {
        await v.press(mode)
        await v.press(tool)
        await v.frame()
        const held = page.locator('#held')
        if (isRoomTest && tool === 'ベッド') await expect(held, tool).toHaveAttribute('aria-label', /ベッド/)
        else await expect(held, tool).toHaveText(tool)
        await expect(held, tool).toHaveAttribute('aria-pressed', 'true')
        expect(parseFloat(await edge()), tool + ': the edge of the screen').toBeGreaterThan(2)
        if (isRoomTest && tool === 'ベッド') {
          await expect(page.locator('#instruction'), tool + ': one-line hand prompt').toContainText('ベッド・')
        } else {
          await expect(page.locator('#instruction'), tool + ': how to look round').toContainText('2本指か「見かた」')
        }
        await expect(page.locator('#viewOpen')).toBeInViewport({ ratio: 1 })
        await v.press('見まわす')
        await v.frame()
        await expect(held).toHaveAttribute('aria-pressed', 'false')
        expect(await edge(), tool + ': and not when the finger looks round').toBe('0px')
        // The eraser has a button of its own, beside the tool it was taken up instead of.
        await v.press('けしゴム')
        await v.frame()
        if (isRoomTest && tool === 'ベッド') await expect(held, tool).toHaveAttribute('aria-label', /ベッド/)
        else await expect(held).toHaveText(tool)
        await expect(held).toHaveAttribute('aria-pressed', 'false')
        await expect(page.locator('#eraser')).toHaveAttribute('aria-pressed', 'true')
        expect(parseFloat(await edge()), 'the eraser: the edge of the screen').toBeGreaterThan(2)
        await expect(page.locator('#instruction'), 'the eraser: how to look round').toContainText('2本指か「見かた」')
      }
    })

    const [cx, cy] = [width / 2, height / 2 + 6]
    const inPlace = (page) =>
      page.evaluate(() => {
        Object.assign(camera, { x: pos(sampleSite)[0] + 0.5, z: pos(sampleSite)[1] + 0.5, span: 30, a: -0.32, p: 0.9 })
        bounds()
        render()
      })
    test('L3: two fingers tilt the view when both go up or down, and only then', async ({ page }) => {
      test.setTimeout(60_000)
      const v = visitor(page, true)
      await v.open(fileEntry('Build'))
      const hand = await fingers(page),
        roll = dice(3300 + width)
      for (let n = 0; n < 12; n++) {
        await inPlace(page)
        const from = { x: cx + roll(-30, 30), y: cy + roll(-10, 10), spread: roll(80, 150), angle: roll(-0.5, 0.5) }
        const kind = ['tilt', 'sideways', 'pinch', 'turn'][n % 4],
          way = n % 8 < 4 === width % 2 > 0 ? 1 : -1
        const to = {
          tilt: { ...from, x: from.x + roll(-12, 12), y: from.y + way * roll(45, 80) },
          sideways: { ...from, x: from.x + way * roll(45, 80), y: from.y + roll(-12, 12) },
          pinch: {
            ...from,
            spread: from.spread * (way > 0 ? roll(1.4, 1.8) : roll(0.45, 0.65)),
            y: from.y + roll(-10, 10),
          },
          turn: { ...from, angle: from.angle + way * roll(0.5, 1) },
        }[kind]
        const before = await v.view()
        await hand.two(from, to, 5)
        const after = await v.view(),
          said = `${kind} ${JSON.stringify([from, to])} (SEED=${seed})`
        if (kind === 'tilt') {
          expect((after.p - before.p) * way, said).toBeGreaterThan(0.15)
          for (const key of ['x', 'z', 'span', 'a']) expect(after[key], said + ': ' + key).toBeCloseTo(before[key], 5)
        } else expect(after.p, said + ': the tilt').toBe(before.p)
      }
    })

    test('L3: a finger that goes off beside one that stays spreads the view, and does not tilt it', async ({
      page,
    }) => {
      const v = visitor(page, true)
      await v.open(fileEntry('Build'))
      const hand = await fingers(page),
        roll = dice(3350 + width)
      // The one that stays may drift a little the same way. Up and down, and either finger put down first.
      for (let n = 0; n < 4; n++) {
        await inPlace(page)
        const way = n % 2 ? 1 : -1,
          stays = [cx + roll(-40, 40), cy - way * 20],
          goes = [stays[0] + roll(-20, 20), cy + way * 20]
        const drift = [stays, [stays[0], stays[1] + way * roll(0, 9)]],
          pull = [goes, [goes[0] + roll(-4, 4), goes[1] + way * roll(45, 80)]]
        const before = await v.view()
        await hand.each(...(n < 2 ? [drift, pull] : [pull, drift]), 5)
        const after = await v.view(),
          said = `one pulls: ${JSON.stringify([drift, pull])} (SEED=${seed})`
        expect(after.p, said + ': the tilt').toBe(before.p)
        expect(after.span, said + ': nearer').toBeLessThan(before.span)
      }
    })

    test('L4: pressing alone turns, tilts, moves and comes nearer, and the tool stays in the hand', async ({
      page,
    }) => {
      test.setTimeout(60_000)
      const v = visitor(page, true)
      await v.open(fileEntry('Build'))
      await v.press('ベッド')
      const i = await page.evaluate(() => sampleSite + W)
      await v.pressCell(i)
      const world = await v.world()
      const LOOKS = {
        左に回す: 'a', 右に回す: 'a', もっと上から見る: 'p', もっと横から見る: 'p',
        近づく: 'span', 離れる: 'span', 上へ動く: 'z', 下へ動く: 'z', 左へ動く: 'x', 右へ動く: 'x',
      } // prettier-ignore
      await v.press('見かた')
      for (const [aim, key] of Object.entries(LOOKS)) {
        const name = { 左に回す: '視点を左に回す', 右に回す: '視点を右に回す' }[aim] ?? aim
        const before = await v.view()
        await v.press(name)
        expect((await v.view())[key], name).not.toBe(before[key])
        const box = await v.button(name).boundingBox()
        expect(Math.min(box.width, box.height), name + ': wide enough').toBeGreaterThanOrEqual(44)
      }
      expect(await v.world(), 'nothing was built').toEqual(world)
      if (isRoomTest) await expect(page.locator('#held')).toHaveAttribute('aria-label', /ベッド/)
      else await expect(page.locator('#held')).toHaveText('ベッド')
      await expect(page.locator('#held')).toHaveAttribute('aria-pressed', 'true')
      // What was put down last can still be moved, and is brought back into view.
      await v.press('見かた')
      await v.press('左に1マスずらす')
      if (isRoomTest) {
        const leftAtOrigin = await page.evaluate(
          (at) => (roomPlan().byCell.get(at)?.thingsByCell.get(at) ?? []).some((e) => e.thing.piece === 'bed'),
          i,
        )
        expect(leftAtOrigin).toBe(false)
      } else expect(await page.evaluate((at) => partAt(at), i)).not.toBe(10)
      // However far the view went, one press leads back.
      const roll = dice(3400 + width)
      for (let n = 0; n < 6; n++) {
        await page.evaluate(
          ([a, b, c, d]) => {
            Object.assign(camera, { x: 1500 * a, z: 1400 * b, span: 6 + 900 * c, a: 6 * d, p: 0.2 + 1.3 * a })
            bounds()
            render()
          },
          [roll(), roll(), roll(), roll()],
        )
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await v.press('作った所へ')
        await v.frame()
        const [x, z] = await page.evaluate(() => (ROOM_MEASURES ? furn.lastSpot : pos(placed.track[0])))
        expect(await v.hiddenOf([x + 0.2, z + 0.2, x + 0.8, z + 0.8]), `case ${n} (SEED=${seed})`).toEqual([])
      }
    })

    test('D10: the whole map is two named presses away, wherever the view is and whatever is in the hand', async ({
      page,
    }) => {
      const v = visitor(page, true)
      await v.open(fileEntry('Build'))
      await page.emulateMedia({ reducedMotion: 'reduce' })
      const roll = dice(3700 + width)
      for (const tool of ['かべ', '見まわす', '道', 'かべ', '外から見る', '高くする']) {
        await v.press({ 道: '地面', 高くする: '高さ' }[tool] ?? '建物')
        await v.press(tool)
        await page.evaluate(
          ([a, b, c, d]) => {
            Object.assign(camera, { x: 1500 * a, z: 1400 * b, span: 6 + 900 * c, a: 6 * d, p: 0.2 + 1.3 * c })
            bounds()
            render()
          },
          [roll(), roll(), roll(), roll()],
        )
        await v.press('地図を見る')
        await v.press('地図ぜんぶ')
        await v.frame()
        const said = `${tool} (SEED=${seed})`
        // The town and the four sides of the land are on the screen.
        const seen = await page.evaluate(
          () =>
          [pos(sampleSite), [W / 2, 60], [W / 2, H - 60], [60, H / 2], [W - 60, H / 2]].map(([x, z]) => {
            const [u, t] = project(x, z, 0)
            return u > 0 && t > 0 && u < width && t < height
          }), // prettier-ignore
        )
        expect(seen, said).toEqual([true, true, true, true, true])
        await page.evaluate(() => setEditing(true))
      }
    })

    test('L5: the whole building and the ground around it are in view while building', async ({ page }) => {
      const v = visitor(page, true)
      await v.open(fileEntry('Build'))
      await v.press('かべ')
      await v.frame()
      const frame = await page.evaluate(() => {
        const [left, top, w, h] = stampFrame(sampleSite)
        return [left - 0.9, top - 0.9, left + w + 0.9, top + h + 0.9]
      })
      expect(await v.hiddenOf(frame)).toEqual([])
      // And no farther away than that takes: the cells are as large as the screen allows.
      const filled = await page.evaluate(([l, t, r, b]) => {
        const all = [[l, t], [r, t], [r, b], [l, b]].map(([x, z]) => project(x, z)) // prettier-ignore
        const [xs, ys] = [all.map(([x]) => x), all.map(([, y]) => y)],
          [left, top, right, bottom] = freeScene()
        const share = [(Math.max(...xs) - Math.min(...xs)) / (right - left), (Math.max(...ys) - Math.min(...ys)) / (bottom - top)] // prettier-ignore
        return Math.max(...share)
      }, frame)
      expect(filled, 'of the free scene, the way it is fullest').toBeGreaterThan(0.75)
      await v.fits('building')
      for (const list of ['道具', '見かた', 'メニュー']) {
        await v.press(list)
        await v.fits(list)
        await v.press(list)
      }
    })
  })

test('L1: at every turn and tilt each arrow moves a thing the way it points, and is drawn that way', async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 553 })
  await visitor(page, true).open(fileEntry('Build'))
  const found = await page.evaluate(
    (shift) => {
      const wrong = [],
        from = cell(735, 735),
        half = Math.PI / 4
      let worst = 0
      // All the way round and beyond, and close to both sides of each half quarter, where it changes.
      const turns = Array.from({ length: 721 }, (_v, k) => ((k - 360) / 180) * 2 * Math.PI + shift)
      for (let k = -9; k <= 9; k++) turns.push(k * half, k * half - 1e-6, k * half + 1e-6, k * half - 1e-12)
      for (const p of [PITCH_LOW, 0.5, 0.8, 1.03, 1.3, 1.56])
        for (const a of turns) {
          Object.assign(camera, { x: 735, z: 735, span: 22, a, p })
          turnArrows()
          const at = (i) => {
            const [x, z] = pos(i)
            return project(x + 0.5, z + 0.5, 0)
          }
          const [u, v] = at(from)
          const way = ([dx, dy], i) => {
            const [k, l] = at(i),
              far = Math.hypot(k - u, l - v)
            return ((k - u) * dx + (l - v) * dy) / far
          }
          const beside = [from - 1, from + 1, from - W, from + W],
            leads = ARROWS.map(([, dx, dy]) => besideOnScreen(from, dx, dy)),
            said = [a.toFixed(4), p]
          if (new Set(leads).size !== 4) wrong.push([...said, 'two arrows lead to one cell'])
          ARROWS.forEach(([id, dx, dy], k) => {
            const along = way([dx, dy], leads[k])
            worst = Math.max(worst, Math.acos(along))
            if (!(along > 0)) wrong.push([...said, id, 'leads away'])
            if (beside.some((i) => way([dx, dy], i) > along + 1e-6)) wrong.push([...said, id, 'another cell is nearer'])
            if (besideOnScreen(leads[k], -dx, -dy) !== from) wrong.push([...said, id, 'does not lead back'])
            // The drawing: the arrow as it is in the page, turned.
            const turned = parseFloat($(id).firstElementChild.style.transform.slice(7)) + Math.atan2(dy, dx)
            if (way([Math.cos(turned), Math.sin(turned)], leads[k]) < 0.999)
              wrong.push([...said, id, 'is drawn another way'])
          })
        }
      return { wrong: wrong.slice(0, 5), worst: Math.round((worst / Math.PI) * 180) }
    },
    dice(3060)(0, 0.03),
  )
  expect(found.wrong, `SEED=${seed}`).toEqual([])
  test.info().annotations.push({ type: 'L1', description: `at most ${found.worst}° beside left, right, up or down` })
})
