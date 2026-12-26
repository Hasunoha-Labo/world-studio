// Works on one device, opened from disk: making, keeping, playing and placing them, on a phone
// held both ways and on a desktop. The page has no shelf here, and everything else must work.
const { test, expect } = require('@playwright/test')
const {
  isRoomTest,
  SIZES,
  seed,
  dice,
  rules,
  samples,
  fileEntry,
  visitor,
  fingers,
  fillStorage,
} = require('./studio-kit.cjs')
test.use({ channel: 'chrome' })

const HOSTILE = {
  title: '<img src onerror=a>',
  author: '<b>太字</b>',
  note: '<script>window.hacked=1</script><img src=x onerror="window.hacked=1">',
}
// A reachable generated work, and the number of the case it came from.
async function reachable(n) {
  const { random, work } = await samples()
  const { parseWork, unreachable } = await rules()
  for (let k = n; ; k += 1000) {
    const made = parseWork(JSON.parse(JSON.stringify(work(random(seed + k))))).work
    if (made && !unreachable(made).length) return made
  }
}

for (const [size, screen] of SIZES) {
  test.describe(size, () => {
    test.use(screen)

    test('G: the three modes show where the visitor is, and each leads straight to each', async ({
      page,
      hasTouch,
    }) => {
      const v = visitor(page, hasTouch)
      await v.open(fileEntry('Sandbox'))
      // One tool that only that mode has.
      const TOOL = { 地面: '道', 高さ: '高くする', 建物: isRoomTest && hasTouch ? '布張りの肘掛け椅子' : 'ゆか' }
      const names = Object.keys(TOOL)
      const pressed = () => page.locator('#modes button[aria-pressed="true"]').allTextContents()
      expect(await pressed()).toEqual(['地面'])
      for (const from of names)
        for (const to of names) {
          await v.press(from)
          await v.press(to)
          expect(await pressed(), from + ' → ' + to).toEqual([to])
          for (const mode of names)
            await expect(v.button(TOOL[mode]), from + ' → ' + to).toBeVisible({ visible: mode === to })
          await v.fits(from + ' → ' + to)
        }
      // Entered from the wide view, the editor shows its first mode as the one the visitor is in.
      await v.open(fileEntry('3D'))
      await v.press('つくる')
      expect(await pressed(), 'from the wide view').toEqual(['地面'])
      await v.press('建物')
      await v.press('地図を見る')
      await v.press('つくる')
      expect(await pressed(), 'from the wide view, a second time').toEqual(['地面'])
      // The editor's buttons name the place they lead to nowhere any more.
      await expect(page.getByRole('button', { name: /へ$/ }).filter({ hasNotText: '地図を見る' })).toHaveCount(0)
    })

    test('1, 2: a building becomes a work, stays on the device, and can be played to the end', async ({
      page,
      hasTouch,
    }, info) => {
      test.setTimeout(120_000)
      const v = visitor(page, hasTouch)
      const { parseWork, parsePlay } = await rules()
      const shot = async (name) => {
        await v.frame()
        await page.screenshot({ path: info.outputPath(name + '.png') })
      }
      await v.open(fileEntry('Build'))
      await expect(page.locator('#count')).toHaveText('変えた所 63 マス')
      await v.fits('building')
      await shot('01-building')
      const before = await v.world()
      await v.press('作品')
      await v.fits('works, none yet')
      await shot('02-works-empty')
      await v.choose('＋ いまの建物を作品にする')
      await v.fits('form')
      await shot('03-form')

      // Up to three goals, chosen from what the building holds.
      const chosen = () => v.works.locator('.chips button[aria-pressed="true"]').allTextContents()
      if (isRoomTest) {
        expect(await chosen()).toEqual(['ベッド', '酒場の卓', '丸い敷物'])
        await v.choose('石の暖炉')
        await expect(v.works.getByRole('alert')).toHaveText('さがすものを 1つから 3つ えらんでね。')
        await v.choose('丸い敷物')
        await v.choose('石の暖炉')
        expect(await chosen()).toEqual(['ベッド', '酒場の卓', '石の暖炉'])
      } else {
        expect(await chosen()).toEqual(['受付', 'ベッド', 'テーブル'])
        await v.choose('だんろ')
        await expect(v.works.getByRole('alert')).toHaveText('さがすものを 1つから 3つ えらんでね。')
        await v.choose('受付')
        await v.choose('だんろ')
        expect(await chosen()).toEqual(['ベッド', 'テーブル', 'だんろ'])
      }
      // A work needs a title: the page says so in the visitor's words and keeps what was typed.
      await page.getByLabel('なまえ').fill('みなと')
      await v.choose('この端末に残す')
      await expect(v.works.getByRole('alert')).toHaveText('題名を 1〜20 文字で入れてね。')
      await expect(page.getByLabel('なまえ')).toHaveValue('みなと')
      await v.fits('form, something missing')
      await shot('03b-form-missing')
      await page.getByLabel('題名').fill('灯台の見える宿')
      await expect(v.works.locator('output'), 'the sentence goes once it is being put right').toHaveText('')
      await page.getByLabel('何の建物？').selectOption({ label: '酒場' })
      await page.getByLabel('ひとこと').fill('暖炉のそばがあたたかいよ')
      await v.fits('form, filled')
      await shot('04-form-filled')
      await v.choose('この端末に残す')
      await expect(page.locator('#worksTitle')).toHaveText('灯台の見える宿')
      await expect(v.works.getByRole('status')).toContainText('この端末に残しました')
      await v.fits('one work')
      await shot('05-work')

      const isRoom = await page.evaluate(() => ROOM_MEASURES)
      const rows = await page.evaluate(() => footprint)
      const { work } = isRoom
        ? await page.evaluate(() => ({
            work: savingReadWork({
              format: 'goccha.building',
              version: 2,
              title: '灯台の見える宿',
              author: 'みなと',
              note: '暖炉のそばがあたたかいよ',
              goals: ['bed', 'tavern_table', 'hearth'],
              parent: null,
              building: { ...structuredClone(worldBuildings[0]), at: [0, 0], use: 'tavern' },
            }).work,
          }))
        : parseWork({
            format: 'goccha.building',
            version: 1,
            title: '灯台の見える宿',
            author: 'みなと',
            use: 'tavern',
            note: '暖炉のそばがあたたかいよ',
            rows,
            goals: ['b', 't', 'f'],
          })
      const stored = () => page.evaluate(() => JSON.parse(localStorage.getItem(WORKS_KEY)))
      expect((await stored()).map((item) => item.work)).toEqual([work])
      expect(await v.world(), 'making a work changes nothing in the world').toEqual(before)

      // The same work leaves as a file, and a file is read through the same rules.
      const saving = page.waitForEvent('download')
      await v.choose('ファイルに保存')
      const file = await (await saving).path()
      const fileObj = JSON.parse(require('node:fs').readFileSync(file, 'utf8'))
      if (isRoom) {
        expect(await page.evaluate((raw) => savingReadWork(raw).work, fileObj)).toEqual(work)
      } else {
        expect(parseWork(fileObj)).toEqual({ work })
      }

      // Played as a visitor: outside first, under a roof, then in through the door to each goal.
      await v.choose('あそぶ')
      await expect(page.locator('#playTitle')).toHaveText('灯台の見える宿')
      await expect(page.locator('#playBy')).toHaveText('みなと さん')
      expect(await page.evaluate(() => [playing.roof, indoors(walker.at)])).toEqual([true, false])
      await v.fits('play, outside')
      await shot('06-play-outside')
      await v.hit(page.locator('#playQuit'))
      await expect(page.locator('#worksTitle')).toHaveText('ここでやめる？')
      await v.fits('stop here?')
      await shot('07-stop-here')
      await v.choose('つづける')
      await v.walkIn()
      await v.fits('play, inside')
      await shot('08-play-inside')
      for (let taps = 0; !(await v.towardsGoal()); taps++) expect(taps).toBeLessThan(6)
      await expect(page.locator('#worksTitle')).toHaveText('クリア！')
      await v.fits('result')
      await shot('09-result')
      const play = await page.evaluate(() => playing.result.play)
      if (isRoom) {
        expect(
          await page.evaluate(([p, w]) => parsePlay(p, w), [play, work]),
          'the record is one parsePlay accepts as it is',
        ).toEqual({ play })
      } else {
        expect(parsePlay(play, work), 'the record is one parsePlay accepts as it is').toEqual({ play })
      }
      expect([play.cleared, play.touch, play.goals.length]).toEqual([true, hasTouch, 3])
      const [col, row] = play.path[0]
      expect(col < 0 || row < 0 || col >= rows[0].length || row >= rows.length, 'the walk starts outside').toBe(true)
      await v.choose('おわる')
      expect(await v.world(), 'the play left the world as it was').toEqual(before)
      expect((await stored())[0].plays).toEqual([play])

      // After the browser was closed: the work, its play and the unfinished world are still there.
      await v.saved()
      await page.reload()
      await expect(page.locator('#load')).toBeHidden()
      await expect(page.locator('#count')).toHaveText('変えた所 63 マス')
      expect(await v.world()).toEqual(before)
      await v.press('作品')
      await v.fits('works, one kept')
      await shot('10-works')
      await v.choose('灯台の見える宿 みなと さん・酒場')
      await expect(v.works).toContainText('暖炉のそばがあたたかいよ')
      await v.choose('みんなの歩き方を見る')
      await expect(v.works).toContainText('1 回分の記録・そのうちクリア 1 回')
      await v.fits('walks')
      await shot('11-walks')

      // Put down in the world, turned, and taken back in one step.
      await v.choose('もどる')
      await v.choose('自分のワールドに置く')
      await expect(page.locator('#stampBar')).toBeVisible()
      await v.fits('placing')
      await shot('12-placing')
      await v.press('向きを変える')
      const { site } = await v.roomForStamp()
      await v.putDown(site)
      await expect(page.locator('#count')).toHaveText('変えた所 126 マス')
      await expect(page.locator('#stampBar')).toBeHidden()
      await v.fits('placed')
      await shot('13-placed')
      const placed = await v.world()
      expect(JSON.parse(placed.past).length, 'one step').toBe(JSON.parse(before.past).length + 1)
      await v.press('1つもどす')
      expect({ ...(await v.world()), future: before.future }).toEqual(before)
      await v.press('1つすすめる')
      expect(await v.world()).toEqual(placed)
    })

    test('F: the unfinished world comes back after a reload with its history, whatever was done', async ({
      page,
      hasTouch,
    }) => {
      test.setTimeout(120_000)
      const v = visitor(page, hasTouch)
      const roll = dice(1)
      const pick = (list) => list[Math.floor(roll(0, list.length))]
      await v.open(fileEntry('Sandbox'))
      const TOOLS = {
        地面: ['道', '草地', '岩はだ', '水', '松の木', 'さく'],
        高さ: ['高くする', '低くする'],
        建物: isRoomTest
          ? ['ゆか', 'かべ', 'まど', '入口', 'ベッド', '酒場の卓', '石の暖炉', 'けしゴム']
          : ['ゆか', 'かべ', 'まど', '入口', 'ベッド', 'テーブル', 'だんろ', 'けしゴム'],
      }
      const done = []
      // Fourteen of them, and more when the last ones took everything back.
      const nothing = () => page.evaluate(() => past.length === 0)
      for (let n = 0; n < 14 || (n < 60 && (await nothing())); n++) {
        const mode = pick(Object.keys(TOOLS))
        const what = pick([...TOOLS[mode], '1つもどす', '1つすすめる', ...(mode === '建物' ? ['宿屋の見本'] : [])])
        done.push(mode + ' ' + what)
        await v.press(mode)
        const steps = { '1つもどす': 'past', '1つすすめる': 'future' }[what]
        if (steps && !(await page.evaluate((name) => ({ past, future })[name].length, steps))) continue
        await v.press(what)
        if (TOOLS[mode].includes(what)) await v.pressAt(...(await v.freePoint(roll)))
      }
      const said = `after ${done.join(', ')} (SEED=${seed})`
      const now = await v.world()
      const steps = JSON.parse(now.past).length
      expect(steps, said + ': something was done').toBeGreaterThan(0)
      // What each undo gives, to compare with the same undo after the reload.
      const back = []
      for (let k = 0; k < steps; k++) {
        await v.press('1つもどす')
        back.push(await v.world())
      }
      for (let k = 0; k < steps; k++) await v.press('1つすすめる')
      expect(await v.world(), said).toEqual(now)
      await v.saved()
      // The view is kept when the page is left: here once the flight to what was changed last has ended.
      let last
      await expect
        .poll(async () => {
          const was = JSON.stringify(last)
          await v.frame()
          last = await v.view()
          return JSON.stringify(last) === was
        })
        .toBe(true)
      const view = await v.view()
      await page.reload()
      await expect(page.locator('#load')).toBeHidden()
      expect(await v.world(), said + ': the world and its history').toEqual(now)
      if (isRoomTest) {
        const r3 = (x) => Math.round(x * 1000) / 1000
        const r4 = (x) => Math.round(x * 10000) / 10000
        expect(await v.view(), said + ': the view').toEqual({
          x: r3(view.x),
          z: r3(view.z),
          span: r3(view.span),
          a: r4(view.a),
          p: r4(view.p),
        })
      } else {
        expect(await v.view(), said + ': the view').toEqual(view)
      }
      // The page opens as what it is called, whatever the visitor did last.
      await expect(page.locator('#modes button[aria-pressed="true"]'), said + ': the mode').toHaveText('地面')
      for (let k = 0; k < steps; k++) {
        await v.press('1つもどす')
        expect(await v.world(), said + ': undo ' + (k + 1)).toEqual(back[k])
      }
      // An untouched world leaves nothing behind.
      await page.evaluate(() => replaceDraft(new Map()))
      for (let k = 0; k < 110; k++) await page.evaluate(() => historyStep(true))
      await page.evaluate(() => {
        past.length = future.length = 0
        saveWorld()
      })
      expect(await page.evaluate(() => [totalChanges(), localStorage.getItem(WORLD_KEY)])).toEqual([0, null])
    })

    test('F: a work is put down in one step, and undoing it gives the world back', async ({ page, hasTouch }) => {
      test.setTimeout(120_000)
      const v = visitor(page, hasTouch)
      await v.open(fileEntry('Build'))
      await expect(page.locator('#count')).toHaveText('変えた所 63 マス')
      for (let n = 0; n < 5; n++) {
        const roll = dice(100 + n)
        const work = await reachable(100 + n)
        const turns = Math.floor(roll(0, 4))
        const said = `work ${n}, turned ${turns} times (SEED=${seed})`
        expect(await v.readFile(work), said).toBe('detail')
        const before = await v.world()
        await v.choose('自分のワールドに置く')
        if (await v.button('向きを変える').isVisible()) {
          for (let k = 0; k < turns; k++) await v.press('向きを変える')
        } else {
          expect(await page.evaluate(() => ROOM_MEASURES && (stamp.validTurns?.length ?? 1) <= 1), said).toBe(true)
        }
        const room = await v.roomForStamp(12 + Math.floor(roll(0, 20)))
        expect(room, said + ': there is room for it').not.toBeNull()
        const { site, rows, frame } = room
        await v.putDown(site)
        const after = await v.world()
        expect(JSON.parse(after.past).length, said + ': one step').toBe(JSON.parse(before.past).length + 1)
        expect(
          await page.evaluate(
            ([left, top, w, h]) =>
              Array.from({ length: h }, (_r, r) =>
                Array.from({ length: w }, (_c, c) => partChar[partAt(cell(left + c, top + r))] ?? '_').join(''),
              ),
            frame,
          ),
          said + ': the work stands there as it is',
        ).toEqual(rows)
        expect(await page.evaluate(() => [placing, stamps.at(-1)[5]]), said).toEqual([null, work.title])
        await v.press('1つもどす')
        expect({ ...(await v.world()), future: before.future }, said + ': undone').toEqual(before)
        await v.press('1つすすめる')
        expect(await v.world(), said + ': done again').toEqual(after)
        await v.press('1つもどす')
        await page.evaluate(() => dropWork(kept[0]))
      }
    })

    test('F, 3: whatever happens in a play, leaving it gives the world back', async ({ page, hasTouch }) => {
      test.setTimeout(120_000)
      const v = visitor(page, hasTouch)
      const { random, work: generated } = await samples()
      const { parseWork, parsePlay } = await rules()
      await v.open(fileEntry('Build'))
      await expect(page.locator('#count')).toHaveText('変えた所 63 マス')
      await v.press('1つもどす')
      await v.press('1つすすめる')
      const quit = async () => {
        if (!(await page.evaluate(() => Boolean(playing.result)))) {
          await v.hit(page.locator('#playQuit'))
          await v.choose('やめる')
        }
        await expect(page.locator('#worksTitle')).toHaveText(/^(クリア！|ここまで！)$/)
      }
      for (let n = 0; n < 5; n++) {
        const roll = dice(200 + n)
        // Any work parseWork accepts, also one whose goals cannot be reached.
        // The generator also writes text the rule refuses; take the next case it accepts.
        let work
        for (let k = 200 + n; !work; k += 1000)
          work = parseWork(JSON.parse(JSON.stringify(generated(random(seed + k))))).work
        const mode = ['地面', '高さ', '建物'][n % 3]
        const taps = Math.floor(roll(0, 6))
        const way = Math.floor(roll(0, 3))
        const said = `work ${n} from ${mode}, ${taps} taps, way out ${way} (SEED=${seed})`
        await v.press(mode)
        if (await page.evaluate(() => ROOM_MEASURES && furnSheetOpen())) await v.hit(page.locator('#toolsOpen'))
        const before = { world: await v.world(), view: await v.view(), text: await page.evaluate(() => worldText()) }
        const heading = await page.locator('header strong').textContent()

        await v.play(work)
        expect(await page.evaluate(() => Boolean(playing)), said + ': the play starts').toBe(true)
        await expect(page.locator('#modes'), said).toBeHidden()
        for (let k = 0; k < taps; k++) {
          if (await page.evaluate(() => Boolean(playing.result))) break
          await v.pressAt(...(await v.freePoint(roll)))
          await v.frame()
        }
        await quit()
        const play = await page.evaluate(() => playing.result.play)
        expect(parsePlay(play, work), said + ': the record is one parsePlay accepts as it is').toEqual({ play })
        if (way === 0) await v.choose('おわる')
        if (way === 2) {
          await v.choose('もう一度あそぶ')
          await expect(page.locator('#works')).toBeHidden()
          await quit()
        }
        await v.hit(page.locator('#worksClose'))
        // Closing the result ends the play.
        await page.waitForFunction(() => !playing)

        expect(await page.evaluate(() => [playing, walker, document.querySelector('main.playing')]), said).toEqual([
          null,
          null,
          null,
        ])
        expect(await v.world(), said + ': cells, heights and history').toEqual(before.world)
        expect(await v.view(), said + ': the view').toEqual(before.view)
        expect(await page.evaluate(() => worldText()), said + ': what is kept for the next visit').toBe(before.text)
        await expect(page.locator('#modes button[aria-pressed="true"]'), said + ': the mode').toHaveText(mode)
        await expect(page.locator('header strong'), said).toHaveText(heading)
      }
    })

    test('3: a visitor starts outside under the roof, walks in and finds every goal', async ({ page, hasTouch }) => {
      test.setTimeout(180_000)
      const v = visitor(page, hasTouch)
      const { parsePlay } = await rules()
      await v.open(fileEntry('Sandbox'))
      for (let n = 0; n < 3; n++) {
        const work = await reachable(300 + n)
        const workRows = work.rows ?? work.building.storeys[0].rows
        const said = `work ${n} (SEED=${seed}) ${JSON.stringify(workRows)}`
        const before = await v.world()
        await v.play(work)
        expect(await page.evaluate(() => [playing.roof, indoors(walker.at)]), said + ': outside, roof on').toEqual([
          true,
          false,
        ])
        // Under the roof nothing can be tapped from outside: the tap is recorded as that.
        const goal = await page.evaluate(() => {
          if (ROOM_MEASURES) {
            for (const cl of roomPlan().clusters)
              for (const [i, list] of cl.thingsByCell)
                if (onStage(i) && list.some((e) => goalMatchesPiece(playing.left[0], e.thing.piece))) return i
            return null
          }
          for (const [i, value] of draft)
            if (onStage(i) && partChar[Math.floor(value / 8)] === playing.left[0]) return i
          return null
        })
        const view = await v.view()
        await v.lookDownOn(goal)
        await v.pressCell(goal, 3)
        expect(await page.evaluate(() => playing.misses.map((m) => m[3])), said + ': a tap on the roof').toEqual([1])
        await expect(page.locator('#instruction'), said).toContainText('屋根の下は、外からは見えないよ')
        await page.evaluate((was) => {
          Object.assign(camera, was)
          render()
        }, view)

        await v.walkIn()
        expect(await page.evaluate(() => [playing.roof, indoors(playing.at)]), said + ': inside, roof off').toEqual([
          false,
          true,
        ])
        for (let taps = 0; !(await v.towardsGoal()); taps++) expect(taps, said).toBeLessThan(2 * work.goals.length + 2)
        await expect(page.locator('#worksTitle'), said).toHaveText('クリア！')
        const play = await page.evaluate(() => playing.result.play)
        expect(parsePlay(play, work), said + ': the record is one parsePlay accepts as it is').toEqual({ play })
        expect([play.cleared, play.goals.length, play.misses.length], said).toEqual([true, work.goals.length, 1])
        // The record is in the work's own frame: the walk keeps to cells the rules call walkable,
        // and each goal is found from a cell on or beside one of its pieces.
        if (work.building) {
          const check = await page.evaluate(
            ([w, p]) => {
              const walls = readWalls(w.building.storeys[0].rows, { maxSide: buildingMaxSide(w.building) })
              const things = w.building.storeys[0].things ?? []
              const blocked = new Set()
              const byCell = new Map()
              for (const th of things) {
                const row = catalogPieces.get(th.piece)
                for (const [cx, cz] of row ? pieceCells(row, th.at, th.facing) : [th.at]) {
                  const key = `${cx},${cz}`
                  if (row?.blocks) blocked.add(key)
                  if (!byCell.has(key)) byCell.set(key, [])
                  byCell.get(key).push(th.piece)
                }
              }
              const badStep = p.path.find(
                ([col, row]) => walls.isSolid(col, row) || (walls.covers(col, row) && blocked.has(`${col},${row}`)),
              )
              const badGoal = p.goals.find((found) => {
                const [col, row] = p.path.findLast((step) => step[2] <= found)
                const cands = [
                  [col, row],
                  [col + 1, row],
                  [col - 1, row],
                  [col, row + 1],
                  [col, row - 1],
                ].filter(([nx, nz]) => (nx === col && nz === row) || walls.canCross(col, row, nx, nz))
                return !cands.some(([nx, nz]) =>
                  (byCell.get(`${nx},${nz}`) ?? []).some((pid) => w.goals.some((g) => goalMatchesPiece(g, pid))),
                )
              })
              return { badStep: badStep ?? null, badGoal: badGoal ?? null }
            },
            [work, play],
          )
          expect(check.badStep, said + ': walked unwalkable cell').toBeNull()
          expect(check.badGoal, said + ': goal found away from piece').toBeNull()
        } else {
          const at = (col, row) => work.rows[row]?.[col] ?? '_'
          for (const [col, row] of play.path) expect('.dr_', said + ': walked ' + [col, row]).toContain(at(col, row))
          for (const found of play.goals) {
            const [col, row] = play.path.findLast((step) => step[2] <= found)
            const beside = [at(col + 1, row), at(col - 1, row), at(col, row + 1), at(col, row - 1)]
            expect(
              beside.some((c) => work.goals.includes(c)),
              said + ': a goal found at ' + [col, row],
            ).toBe(true)
          }
        }
        await v.choose('おわる')
        await v.hit(page.locator('#worksClose'))
        expect(await v.world(), said + ': the world afterwards').toEqual(before)
      }
    })

    test('3: whatever is tapped, dragged or pressed in a play, the record is of what was walked, and the play ends by its rules', async ({
      page,
      hasTouch,
    }) => {
      test.setTimeout(240_000)
      const v = visitor(page, hasTouch)
      const { parsePlay, LIMITS } = await rules()
      const touch = hasTouch ? await fingers(page) : null
      await v.open(fileEntry('Sandbox'))
      const before = await v.world()
      const stepTime = await page.evaluate(() => STEP_MS)
      const slide = async (from, to) => {
        if (touch) return touch.drag(from, to, 6)
        await page.mouse.move(...from)
        await page.mouse.down()
        await page.mouse.move(...to, { steps: 6 })
        await page.mouse.up()
      }
      for (let n = 0; n < 4; n++) {
        const roll = dice(350 + n)
        const pick = (list) => list[Math.floor(roll(0, list.length))]
        const work = await reachable(350 + n)
        await v.play(work)
        const start = await page.evaluate(() => inFrame(walker.at))
        const done = []
        const said = () => `work ${n} after ${done.join(', ')} (SEED=${seed}) ${JSON.stringify(work.rows)}`
        // What the play is now: over or not, and what is left to find.
        const now = () => page.evaluate(() => ({ over: Boolean(playing.result), left: playing.left.length }))
        // A cell the visitor would aim for, when it is on the free scene: the door, or the floor by a goal.
        const aim = () =>
          page.evaluate(() => {
            const wanted = []
            for (const [i, value] of draft) {
              if (!onStage(i)) continue
              const part = Math.floor(value / 8)
              if (part === DOOR) wanted.push(i)
              if (partChar[part] === playing.left[0])
                wanted.push(...[i + 1, i - 1, i + W, i - W].filter((side) => walkable(side, true)))
            }
            for (const i of wanted) {
              const [x, z] = pos(i)
              const [u, w] = project(x + 0.5, z + 0.5, elevation(x + 0.5, z + 0.5) + 0.3)
              if (document.elementFromPoint(u, w)?.id === 'gl') return [u, w]
            }
            return null
          })
        if (n === 0) {
          // The view is moved until the middle of the scene is further out than a record can say.
          const outside = () =>
            page.evaluate((reach) => {
              const [left, top, right, low] = freeScene()
              const [x, z] = ground((left + right) / 2, (top + low) / 2)
              return x >= 0 && Math.min(x - playing.ground.x, z - playing.ground.z) < -reach
            }, LIMITS.reach)
          const points = []
          for (let k = 0; k < 12; k++) points.push(await v.freePoint(roll))
          points.sort((a, b) => a[0] + a[1] - b[0] - b[1])
          for (let k = 0; k < 2; k++) if (await page.locator('#minus').isVisible()) await v.hit(page.locator('#minus'))
          for (let k = 0; k < 40 && !(await outside()); k++) await slide(points[0], points.at(-1))
          expect(await outside(), said() + ': the view was moved off the stage').toBe(true)
          await v.pressAt(...(await v.freePoint(roll)))
          done.push('a tap far outside')
        }
        for (let k = 0; k < 12; k++) {
          const state = await now()
          // The play is over only when everything was found: nothing else the visitor did ended it.
          if (state.over) {
            expect(state.left, said() + ': ended by itself').toBe(0)
            break
          }
          const what = pick([
            'smaller',
            'smaller',
            'larger',
            'slide',
            'far',
            'far',
            'keys',
            'keys',
            'aim',
            'aim',
            'aim',
          ])
          done.push(what)
          const button = page.locator(what === 'smaller' ? '#minus' : '#plus')
          if (['smaller', 'larger'].includes(what) && (await button.isVisible())) await v.hit(button)
          if (what === 'slide') await slide(await v.freePoint(roll), await v.freePoint(roll))
          if (what === 'far') await v.pressAt(...(await v.freePoint(roll)))
          if (what === 'aim') {
            const point = await aim()
            if (point) await v.pressAt(...point)
          }
          if (what === 'keys') {
            // A key held down while the visitor is walking: the keyboard repeats it.
            const key = pick(['ArrowUp', 'ArrowLeft', 'ArrowRight', 'ArrowDown'])
            for (let press = 0; press < 40; press++) await page.keyboard.down(key)
            await page.keyboard.up(key)
          }
          await v.frame()
        }
        if (!(await now()).over) {
          await v.hit(page.locator('#playQuit'))
          await v.choose('やめる')
        }
        const { play, left, at } = await page.evaluate(() => ({
          play: playing.result.play,
          left: playing.left.length,
          at: inFrame(playing.at),
        }))
        expect(play, said() + ': there is a record').not.toBeNull()
        expect(parsePlay(play, work), said() + ': the record is one parsePlay accepts as it is').toEqual({ play })
        await expect(page.locator('#worksTitle'), said()).toHaveText(left ? 'ここまで！' : 'クリア！')
        expect(play.cleared, said()).toBe(left === 0)
        // The path is the cells walked, in order: from where the visitor stood to where they stand,
        // each a step from the one before, and no more of them than there was time to walk.
        expect(play.path[0].slice(0, 2), said() + ': the first cell').toEqual(start)
        expect(play.path.at(-1).slice(0, 2), said() + ': the last cell').toEqual(at)
        for (let k = 1; k < play.path.length; k++) {
          const [col, row, ms] = play.path[k],
            [col0, row0, ms0] = play.path[k - 1]
          expect(Math.abs(col - col0) + Math.abs(row - row0), said() + ': step ' + k).toBe(1)
          expect(ms, said() + ': step ' + k).toBeGreaterThanOrEqual(ms0)
        }
        expect((play.path.length - 1) * stepTime, said() + ': cells walked in the time played').toBeLessThanOrEqual(
          play.ms + stepTime,
        )
        await expect(v.works, said()).toContainText('歩いたマス ' + (play.path.length - 1) + '・')
        await v.choose('おわる')
        await v.hit(page.locator('#worksClose'))
        await page.waitForFunction(() => !playing && shown === null)
        expect(await v.world(), said() + ': the world afterwards').toEqual(before)
      }
    })

    test("D: other people's titles, names and notes are shown as text", async ({ page, hasTouch }) => {
      test.setTimeout(120_000)
      const v = visitor(page, hasTouch)
      const { plain } = await samples()
      await v.open(fileEntry('Build'))
      const markup = () =>
        page.evaluate(() => [
          document.querySelectorAll(
            ':is(#works, #playHead, #playGoals, #notice, #stampBar) :is(img, script, b, iframe)',
          ).length,
          globalThis.hacked,
        ])
      const literal = async (where, ...texts) => {
        for (const text of texts) await expect(page.locator(where), where).toContainText(text)
        expect(await markup(), where + ': no element was made of the text').toEqual([0, undefined])
      }
      expect(await v.readFile(plain(HOSTILE))).toBe('detail')
      await literal('#works', HOSTILE.title, HOSTILE.author, HOSTILE.note)
      await v.choose('もどる')
      await literal('#works', HOSTILE.title, HOSTILE.author)
      await v.works.locator('.card').first().click()
      await v.choose('みんなの歩き方を見る')
      await v.choose('もどる')
      await v.choose('あそぶ')
      await literal('#playHead', HOSTILE.title, HOSTILE.author)
      await v.walkIn()
      for (let taps = 0; !(await v.towardsGoal()); taps++) expect(taps).toBeLessThan(6)
      await literal('#works', 'クリア')
      await v.choose('おわる')
      await literal('#works', HOSTILE.title, HOSTILE.note)
      // Placed, and made into a work again: the form names where it came from.
      await v.choose('自分のワールドに置く')
      const { site } = await v.roomForStamp()
      await v.putDown(site)
      await v.press('作品')
      await v.choose('＋ いまの建物を作品にする')
      await literal('#works', '「' + HOSTILE.title + '」をもとにした作品として残ります。')
      await page.getByLabel('題名').fill(HOSTILE.title)
      await page.getByLabel('なまえ').fill(HOSTILE.author)
      await page.getByLabel('ひとこと').fill(HOSTILE.note)
      await v.choose('この端末に残す')
      await literal('#works', HOSTILE.title, HOSTILE.note, '「' + HOSTILE.title + '」をもとに作られました')
      await v.choose('この端末から消す')
      await v.choose('消す')
      await literal('#works', '「' + HOSTILE.title + '」をこの端末から消しました。')
    })
  })
}

test.describe('on any screen', () => {
  test.use({ viewport: { width: 1280, height: 800 } })

  test('A: a file is kept exactly as parseWork reads it, or refused, and is the same after a reload', async ({
    page,
  }) => {
    test.setTimeout(120_000)
    const v = visitor(page, false)
    const { random, work, broken } = await samples()
    const { parseWork } = await rules()
    await v.open(fileEntry('Sandbox'))
    const isRoom = await page.evaluate(() => ROOM_MEASURES)
    const keptText = () => page.evaluate(() => JSON.stringify(kept.map((item) => item.work)))
    const expected = []
    for (let n = 0; n < 40; n++) {
      const r = random(seed + 400 + n)
      const sample = r.chance(0.6) ? work(r) : broken(r, work(r))
      // What the file holds: JSON has no `undefined`, and the page sees the file, not the sample.
      const text = JSON.stringify(sample)
      const said = `file ${n} (SEED=${seed}) ${text}`
      const parsed = JSON.parse(text)
      const read = isRoom ? await page.evaluate((raw) => savingReadWork(raw), parsed) : parseWork(parsed)
      const full = expected.length === 24
      const answer = await v.readFile(sample)
      if (read.work && !full) expected.unshift(read.work)
      expect(answer, said).toBe(read.work && !full ? 'detail' : 'list')
      expect(await keptText(), said).toBe(JSON.stringify(expected))
      if (answer === 'list') await expect(v.works.getByRole('alert'), said).toHaveText(/[。ね]$/)
    }
    expect(expected.length, `some files were works (SEED=${seed})`).toBeGreaterThan(0)
    await page.reload()
    await expect(page.locator('#load')).toBeHidden()
    expect(await keptText(), `after a reload (SEED=${seed})`).toBe(JSON.stringify(expected))
    // What is in device storage is read with the same rules: a changed entry is dropped, not shown.
    await page.evaluate(() => {
      const list = JSON.parse(localStorage.getItem(WORKS_KEY))
      if (ROOM_MEASURES) list[0].work.building.storeys[0].rows = null
      else list[0].work.rows = ['<']
      list[0].plays = [{ v: 1 }]
      list.push({ work: { title: 'x' } }, null, 7)
      localStorage.setItem(WORKS_KEY, JSON.stringify(list))
    })
    await page.reload()
    await expect(page.locator('#load')).toBeHidden()
    expect(await keptText()).toBe(JSON.stringify(expected.slice(1)))
  })

  test('C: every refusal has a sentence of its own, in plain Japanese', async ({ page }) => {
    const v = visitor(page, false)
    const { USES, MISS_KINDS } = await rules()
    await v.open(fileEntry('Sandbox'))
    const words = await page.evaluate(() => ({
      SHELF_WORDS,
      MISS_WORDS,
      WORK_WORDS,
      KEEP_WORDS,
      BUILDING_WORDS: Object.fromEntries(Object.entries(BUILDING_WORDS).map(([name, say]) => [name, say()])),
      USE_WORDS,
    }))
    // What the API can answer that a visitor can cause, and what the network can do.
    for (const refusal of ['closed', 'code', 'busy', 'unreachable', 'invalid', 'missing', 'key', 'offline', 'nowhere'])
      expect(words.SHELF_WORDS[refusal], refusal).toBeTruthy()
    expect(words.MISS_WORDS.length).toBe(MISS_KINDS)
    expect(Object.keys(words.USE_WORDS)).toEqual(USES)
    const sentences = [words.SHELF_WORDS, words.MISS_WORDS, words.WORK_WORDS, words.KEEP_WORDS, words.BUILDING_WORDS]
      .flatMap(Object.values)
      .concat(
        await page.evaluate(() =>
          shelfWords({ problem: 'unreachable', goals: ROOM_MEASURES ? ['bed', 'hearth'] : ['b', 'f'] }),
        ),
      )
    expect(new Set(sentences).size, 'no two refusals share a sentence').toBe(sentences.length)
    for (const sentence of sentences) {
      expect(sentence, 'no code, no English').not.toMatch(/[A-Za-z_]|\d{3}|undefined|null/)
      expect(sentence, 'a whole sentence').toMatch(/[。ね]$/)
    }
    expect(sentences.at(-1)).toContain(
      isRoomTest ? 'ベッドと石の暖炉まで歩いて行けない' : 'ベッドとだんろまで歩いて行けない',
    )
  })

  test('E: opened from disk, the shelf says it is not here and nothing asks the network', async ({ page }) => {
    const v = visitor(page, false)
    const { plain } = await samples()
    const asked = []
    page.on('request', (request) => asked.push(request.url()))
    await v.open(fileEntry('Build') + '?w=abcd1234')
    const nowhere = await page.evaluate(() => SHELF_WORDS.nowhere)
    await expect(v.works).toContainText(nowhere)
    await v.choose('作品の一覧へ')
    await v.choose('みんなの棚')
    await expect(v.works).toContainText(nowhere)
    await v.choose('じぶんの作品')
    expect(await v.readFile(plain())).toBe('detail')
    await expect(v.works).toContainText(nowhere)
    await expect(v.works.getByRole('button', { name: 'みんなの棚に出す' })).toHaveCount(0)
    await v.choose('みんなの歩き方を見る')
    await expect(v.works).toContainText('まだ歩いた記録がありません')
    await v.choose('もどる')
    await v.choose('あそぶ')
    await v.hit(page.locator('#playQuit'))
    await v.choose('やめる')
    await expect(v.works.getByRole('button', { name: '歩いた記録を棚に送る' })).toHaveCount(0)
    await v.choose('おわる')
    expect(
      asked.filter((url) => !/^(file|blob|data):/.test(url)),
      'nothing but the page itself',
    ).toEqual([])
  })

  test('E: a browser that keeps nothing still makes, plays and places works', async ({ page }) => {
    const v = visitor(page, false)
    const { plain } = await samples()
    await page.addInitScript(() => {
      Storage.prototype.getItem = () => {
        throw new DOMException('denied', 'SecurityError')
      }
    })
    await v.open(fileEntry('Build'))
    await v.press('作品')
    await expect(v.works).toContainText('このブラウザでは、作品を残しておけません')
    expect(await v.readFile(plain())).toBe('detail')
    await v.choose('あそぶ')
    await v.walkIn()
    for (let taps = 0; !(await v.towardsGoal()); taps++) expect(taps).toBeLessThan(6)
    await v.choose('おわる')
    await v.choose('みんなの歩き方を見る')
    await expect(v.works).toContainText('1 回分の記録・そのうちクリア 1 回')
  })

  test('C: a device that is full says so, and shows nothing as kept that is not kept', async ({ page }) => {
    test.setTimeout(120_000)
    const v = visitor(page, false)
    const { plain } = await samples()
    await v.open(fileEntry('Build'))
    const words = await page.evaluate(() => KEEP_WORDS)
    const stored = () =>
      page.evaluate(() =>
        JSON.parse(localStorage.getItem(WORKS_KEY) ?? '[]').map((item) => [item.work.title, item.plays.length]),
      )
    const cards = () => v.works.locator('.card strong').allTextContents()
    expect(await v.readFile(plain({ title: 'はじめの宿' }))).toBe('detail')
    const playOnce = async () => {
      await v.choose('あそぶ')
      await v.hit(page.locator('#playQuit'))
      await v.choose('やめる')
    }
    // With room: the play is kept with the work, and the page says so.
    await playOnce()
    await expect(v.works).toContainText('この記録は、この端末に残しました。')
    await v.choose('おわる')
    expect(await stored()).toEqual([['はじめの宿', 1]])

    const makeRoom = await fillStorage(page)
    // A play: the page says the record was not kept, and it is not.
    await playOnce()
    await expect(v.works.getByRole('alert')).toHaveText(words.play)
    await expect(v.works).not.toContainText('残しました')
    await v.choose('おわる')
    await v.choose('みんなの歩き方を見る')
    await expect(v.works).toContainText('1 回分の記録')
    expect(await stored()).toEqual([['はじめの宿', 1]])
    // A work from a file, and one from the form: refused in a sentence, and not in the list.
    expect(await v.readFile(plain({ title: 'ふたつめ' }))).toBe('list')
    await expect(v.works.getByRole('alert')).toHaveText(words.full)
    expect(await cards()).toEqual(['はじめの宿'])
    await v.choose('＋ いまの建物を作品にする')
    await page.getByLabel('題名').fill('みっつめ')
    await page.getByLabel('なまえ').fill('みなと')
    await v.choose('この端末に残す')
    await expect(v.works.getByRole('alert')).toHaveText(words.full)
    await expect(page.getByLabel('題名'), 'what was typed stays').toHaveValue('みっつめ')
    expect(await stored()).toEqual([['はじめの宿', 1]])
    // After a reload the device has what the page said it had.
    await page.reload()
    await expect(page.locator('#load')).toBeHidden()
    await v.press('作品')
    expect(await cards()).toEqual(['はじめの宿'])
    // With room again, the same steps are kept.
    await makeRoom()
    expect(await v.readFile(plain({ title: 'ふたつめ' }))).toBe('detail')
    await playOnce()
    await expect(v.works).toContainText('この記録は、この端末に残しました。')
    expect(await stored()).toEqual([
      ['ふたつめ', 1],
      ['はじめの宿', 1],
    ])
  })

  test('C: a work is said to be built on another only while cells of that other are still in it', async ({ page }) => {
    test.setTimeout(240_000)
    const v = visitor(page, false)
    const { plain } = await samples()
    await v.open(fileEntry('Sandbox'))
    // Whether the form for the building in view names the work it was made from.
    const named = async (said) => {
      await v.press('作品')
      await v.choose('＋ いまの建物を作品にする')
      await expect(page.locator('#worksTitle'), said).toHaveText('作品にする')
      const text = await v.works.textContent()
      await v.hit(page.locator('#worksClose'))
      await page.waitForFunction(() => shown === null)
      return text.includes('「よその宿」をもとにした作品として残ります。')
    }
    // For each part of the work, the button of another part.
    const OTHER = isRoomTest
      ? { '#': 'まど', '.': '丸い敷物', b: 'まど', t: 'まど', d: 'まど' }
      : { '#': 'まど', '.': 'じゅうたん', b: 'テーブル', t: 'ベッド', d: 'まど' }
    for (let n = 0; n < 2; n++) {
      const roll = dice(360 + n)
      expect(await v.readFile(plain({ title: 'よその宿' }))).toBe('detail')
      await v.choose('自分のワールドに置く')
      const { site, rows, frame } = await v.roomForStamp(12 + 9 * n)
      await v.putDown(site)
      const [left, top] = frame
      const cells = await page.evaluate(
        ([x, z, list]) => list.flatMap((row, r) => [...row].map((c, k) => [cell(x + k, z + r), c])),
        [left, top, rows],
      )
      // Cells of the work that the visitor made their own, in the order they did; `at` of them stand.
      const own = []
      let at = 0
      const done = []
      const said = () => `work ${n} after ${done.join(', ')} (SEED=${seed})`
      const retouch = async () => {
        const rest = cells.filter(([k]) => !own.slice(0, at).includes(k))
        const [target, char] = rest[Math.floor(roll(0, rest.length))]
        await v.press(OTHER[char])
        await v.lookDownOn(target)
        await v.pressCell(target)
        own.length = at
        own.push(target)
        at++
        done.push('change ' + char)
      }
      const check = async () => {
        await v.lookDownOn(site)
        expect(await named(said()), said() + ': named as built on the other work').toBe(at < cells.length)
      }
      await check()
      for (let k = 0; k < 8; k++) {
        const what = roll() < 0.5 ? 'change' : roll() < 0.6 ? 'undo' : 'redo'
        if (what === 'change') await retouch()
        if (what === 'undo' && at > 0) {
          await v.press('1つもどす')
          at--
          done.push('undo')
        }
        if (what === 'redo' && at < own.length) {
          await v.press('1つすすめる')
          at++
          done.push('redo')
        }
        if (roll() < 0.4) await check()
      }
      await check()
      // Every cell changed: the building is the visitor's own. One step back, and it is not.
      while (at < cells.length) await retouch()
      await check()
      await v.press('1つもどす')
      at--
      done.push('undo')
      await check()
      await v.press('1つすすめる')
      at++
      done.push('redo')
      await check()
      // The same after the page was closed and opened again.
      await v.saved()
      await page.reload()
      await expect(page.locator('#load')).toBeHidden()
      done.push('reload')
      await v.press('建物')
      await check()
      await v.press('1つもどす')
      at--
      done.push('undo')
      await check()
      // Everything taken away, and a building of the visitor's own made in the same place.
      await v.press('保存・読みこみ')
      await v.press('ぜんぶ消して、はじめの地図にする')
      await v.press('消す')
      done.push('all taken away, own building')
      at = cells.length
      for (const [k, name] of ['ゆか', 'ゆか', 'ベッド'].entries()) {
        const spot = isRoomTest && name === 'ベッド' ? cells[0][0] : cells[k][0]
        await v.press(name)
        await v.lookDownOn(spot)
        await v.pressCell(spot)
      }
      await check()
      await v.press('保存・読みこみ')
      await v.press('ぜんぶ消して、はじめの地図にする')
      await v.press('消す')
      await page.evaluate(() => dropWork(kept[0]))
    }
  })

  test('C: what the page says about the way in is true of the work being played', async ({ page }) => {
    test.setTimeout(120_000)
    const v = visitor(page, false)
    const { plain } = await samples()
    await v.open(fileEntry('Sandbox'))
    // Works with a door, and works that are entered where there is no wall.
    const WORKS = [
      plain(),
      plain({ rows: ['...', '.b.', '...'], goals: ['b'] }),
      plain({ rows: ['####', '#b.#', '#..#', '#.##'], goals: ['b'] }),
      await reachable(370),
      plain({ rows: ['#####', '..t.#', '#####'], goals: ['t'] }),
    ]
    for (const [n, work] of WORKS.entries()) {
      const workRows = work.rows ?? work.building.storeys[0].rows
      const door = workRows.some((row) => row.includes('d'))
      const said = `work ${n} (SEED=${seed}) ${JSON.stringify(workRows)}`
      await v.play(work)
      const line = page.locator('#instruction')
      await expect(line, said).toContainText(door ? '入口から中に入ろう' : 'かべのないところから中に入ろう')
      // A tap on the roof, and one on a wall where there is one.
      const part = await page.evaluate(() => {
        if (ROOM_MEASURES) {
          for (const i of roomPlan().byCell.keys()) if (onStage(i)) return i
          return null
        }
        for (const [i, value] of draft) if (onStage(i) && Math.floor(value / 8)) return i
        return null
      })
      await v.lookDownOn(part)
      await v.pressCell(part, 3)
      await expect(line, said).toContainText(
        '屋根の下は、外からは見えないよ。' + (door ? '入口から入ってみよう。' : 'かべのないところから入ってみよう。'),
      )
      if (!door) await expect(line, said + ': no door is spoken of').not.toContainText('入口')
      await v.hit(page.locator('#playQuit'))
      await v.choose('やめる')
      await v.hit(page.locator('#worksClose'))
      await page.waitForFunction(() => !playing && shown === null)
    }
  })

  test('a work being put down is shown where it will stand, as it will stand', async ({ page }) => {
    test.setTimeout(120_000)
    const v = visitor(page, false)
    const { plain } = await samples()
    await v.open(fileEntry('Build'))
    // What the scene looks like, as a short mark that is the same for the same picture.
    const scene = async () => {
      await v.frame()
      // The picture itself, without the outline and the bars that lie over it.
      const picture = await page.evaluate(() => {
        render()
        return $('gl').toDataURL()
      })
      return require('node:crypto').createHash('sha256').update(picture).digest('hex').slice(0, 16)
    }
    const world = await v.world()
    const view = await v.view()
    const empty = await scene()
    expect(await scene(), 'the scene stands still').toBe(empty)
    // A work that looks different each way it is turned.
    expect(await v.readFile(plain({ rows: ['######', '#b...d', '######'], goals: ['b'] }))).toBe('detail')
    await v.choose('自分のワールドに置く')
    await expect(page.locator('#stampBar')).toBeVisible()
    await expect(page.locator('#instruction')).toContainText('6 × 3')
    const views = [await scene()]
    expect(views[0], 'the work is shown before it is put down').not.toBe(empty)
    for (let turn = 1; turn <= 3; turn++) {
      await v.press('向きを変える')
      views.push(await scene())
    }
    expect(new Set(views).size, 'each way it is turned looks different').toBe(4)
    // A press on the scene moves it there; nothing is put down by that.
    const { site } = await v.roomForStamp()
    await v.lookDownOn(site)
    const there = await scene()
    await v.pressCell(site)
    expect(await scene(), 'moved to where the visitor pressed').not.toBe(there)
    expect(await v.world(), 'nothing is put down yet').toEqual(world)
    // Given up: the world is as it was, and so is the scene, seen from where it was seen.
    await v.press('置くのをやめる')
    expect(await v.world()).toEqual(world)
    await page.evaluate((was) => {
      Object.assign(camera, was)
      render()
    }, view)
    expect(await scene(), 'nothing of it is left on the scene').toBe(empty)
  })

  test('a play that is cleared leaves no call to look for something on the screen', async ({ page }) => {
    const v = visitor(page, false)
    const { plain } = await samples()
    await v.open(fileEntry('Sandbox'))
    await v.play(plain())
    await expect(page.locator('#instruction')).toContainText('入口から中に入ろう')
    await v.walkIn()
    await expect(page.locator('#instruction')).toContainText('をさがそう')
    for (let taps = 0; !(await v.towardsGoal()); taps++) expect(taps).toBeLessThan(6)
    await expect(page.locator('#worksTitle')).toHaveText('クリア！')
    // Behind the result: first what was found, then that all is found. Nothing is left to look for.
    await expect(page.locator('#instruction')).toHaveText('ぜんぶ見つけた！')
    await expect(page.locator('#instruction')).not.toContainText('さがそう')
  })

  test('the key a keyboard calls "done" puts the keyboard away, and not while a word is being chosen', async ({
    page,
  }) => {
    const v = visitor(page, false)
    await v.open(fileEntry('Build'))
    await v.press('作品')
    await v.choose('＋ いまの建物を作品にする')
    for (const name of ['題名', 'なまえ', 'ひとこと']) {
      const field = page.getByLabel(name)
      await field.focus()
      await expect(field, name).toHaveAttribute('enterkeyhint', 'done')
      // While a word is being chosen the key chooses the word. Some browsers send that press as
      // key 229, after the choosing has ended.
      for (const during of [{ isComposing: true }, { keyCode: 229 }]) {
        await field.evaluate(
          (node, more) => node.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, ...more })),
          during,
        )
        await expect(field, name + ' ' + JSON.stringify(during)).toBeFocused()
      }
      await page.keyboard.type('みなと')
      await page.keyboard.press('Enter')
      await expect(field, name).not.toBeFocused()
      await expect(field, name).toHaveValue('みなと')
      await expect(page.locator('#worksTitle'), 'nothing else happens').toHaveText('作品にする')
    }
  })
})
