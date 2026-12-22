// The rule of bars.css, on generated screens: no bar lies on another one, on a sentence or on what
// the visitor works on, whatever the size of the screen, the mode, and the way the phone was turned.
const { test, expect } = require('@playwright/test')
const { seed, dice, samples, fileEntry, visitor } = require('./studio-kit.cjs')
test.use({ channel: 'chrome' })

// Phones from 320 × 480 to 430 × 932, both ways up, with what the browser's own bars take away.
// The extremes and the sizes that were reported once are always among them.
const PHONES = [
  [320, 480],
  [375, 553],
  [360, 560],
  [390, 600],
  [390, 844],
  [430, 932],
  [480, 480],
  [568, 280],
  [568, 320],
  [640, 280],
  [640, 360],
  [667, 331],
  [844, 280],
  [932, 430],
]
function phones(n, count) {
  const roll = dice(n)
  const out = [...PHONES]
  for (let k = 0; k < count; k++) {
    const narrow = Math.floor(roll(320, 431)),
      long = Math.floor(roll(Math.max(480, narrow * 1.3), Math.min(932, narrow * 2.2) + 1))
    out.push(
      k % 2
        ? [narrow, Math.max(480, Math.floor(long - roll(0, 120)))]
        : [long < 568 ? 568 : long, Math.floor(roll(280, 431))],
    )
  }
  // Every screen is met after a different one, as when a phone is turned.
  return out
    .map((size) => [roll(), size])
    .toSorted((a, b) => a[0] - b[0])
    .map(([, size]) => size)
}
const LARGE = [
  [700, 481],
  [744, 1133],
  [768, 1024],
  [810, 1010],
  [1024, 600],
  [1024, 768],
  [1180, 700],
  [1280, 640],
  [1280, 800],
  [1366, 768],
  [1920, 1080],
]

// Everything that is wrong with the bars as they are now. `strict`: also that all of a bar is seen.
const wrong = (page, strict = true, finger = true) =>
  page.evaluate(
    ([all, least]) => {
      const out = []
      const nameOf = (node) =>
        node.id || node.getAttribute('aria-label') || node.textContent.trim().slice(0, 10) || node.tagName
      const boxOf = (node) => node.getBoundingClientRect()
      const meet = (a, b) =>
        a.left < b.right - 0.5 && a.right > b.left + 0.5 && a.top < b.bottom - 0.5 && a.bottom > b.top + 0.5
      const inside = (a, b) =>
        a.left > b.left - 1.6 && a.right < b.right + 1.6 && a.top > b.top - 1 && a.bottom < b.bottom + 1
      const shown = (node) => node.getClientRects().length && getComputedStyle(node).visibility === 'visible'
      // On a phone the way back is a bar of its own, and what one of the three buttons has opened
      // (a sheet) lies over the scene until it has been used.
      const alone = getComputedStyle(document.getElementById('steps')).display === 'contents' ? '#undo' : '#notice'
      const cells = [...document.querySelectorAll('main .float, #notice, #status, #note, ' + alone)].filter(shown)
      const onSheet = (node) =>
        sheet && phone.matches && node.matches('aside, #modes, #history, .strip:has(#palette, #parts, #buildingViews)')
      const screen = { left: 0, top: 0, right: innerWidth, bottom: innerHeight }
      const scene = boxOf(document.getElementById('scene'))
      for (const [k, node] of cells.entries()) {
        const box = boxOf(node)
        if (all && !inside(box, screen)) out.push(nameOf(node) + ' leaves the screen')
        if (meet(box, scene) && !node.closest('#west') && !onSheet(node)) out.push(nameOf(node) + ' lies on the scene')
        for (const other of cells.slice(k + 1))
          if (meet(box, boxOf(other))) out.push(nameOf(node) + ' lies on ' + nameOf(other))
      }
      // One step on again stands in the line of the sentence, beside the words, or in the menu.
      const again = document.getElementById('redo')
      if (shown(again) && again.closest('#steps') && meet(boxOf(again), boxOf(document.getElementById('instruction'))))
        out.push('redo lies on the sentence')
      if (!all) return out
      for (const bar of cells) {
        const slide = bar.querySelector('.slide')
        const controls = [...bar.querySelectorAll('button, a, select')].filter(shown)
        for (const [k, node] of controls.entries()) {
          const box = boxOf(node)
          if (least && (box.width < 43.95 || box.height < 43.95))
            out.push(nameOf(node) + ' is ' + [box.width, box.height])
          if (node.id !== 'north' && node.scrollWidth > node.clientWidth + 1) out.push(nameOf(node) + ' is cut')
          for (const other of controls.slice(k + 1))
            if (slide?.contains(node) === slide?.contains(other) && meet(box, boxOf(other)))
              out.push(nameOf(node) + ' lies on ' + nameOf(other))
          if (!slide?.contains(node) && !inside(box, boxOf(bar))) out.push(nameOf(node) + ' leaves its bar')
        }
        if (!slide || !shown(slide)) continue
        // What does not fit is reached with the button at the end, which stays where it is.
        const more = bar.querySelector('.more')
        const reached = new Set()
        const place = () => JSON.stringify(boxOf(more))
        const at = place()
        const kept = [...slide.querySelectorAll('button, select')].filter(shown)
        for (let n = 0; n < 12; n++) {
          for (const node of kept) if (inside(boxOf(node), boxOf(slide))) reached.add(node)
          if (more.hidden) break
          more.click()
          if (place() !== at) out.push('the › of ' + nameOf(slide) + ' moves')
        }
        slide.scrollLeft = 0
        for (const node of kept) if (!reached.has(node)) out.push(nameOf(node) + ' is not reached')
      }
      const side = document.querySelector('aside')
      if (side.scrollHeight > side.clientHeight + 1) out.push('the side bar is cut')
      if (document.querySelector('main.editing') && (scene.width < 200 || scene.height < 120))
        out.push('scene ' + [scene.width, scene.height])
      return out
    },
    [strict, finger],
  )
// The corners of what is worked on that are not on the free scene: on the ground and at the top of its walls.
const outside = (page, tall = 2) =>
  page.evaluate((up) => {
    const [x0, z0, x1, z1] = subject.box()
    const out = []
    for (const [x, z] of [
      [x0, z0],
      [x1, z0],
      [x0, z1],
      [x1, z1],
    ])
      for (const y of [0, up]) {
        const [u, v] = project(x, z, elevation(x, z) + y),
          [l, t, r, b] = freeScene()
        if (u < l || v < t || u > r || v > b) out.push([x, z, y, Math.round(u), Math.round(v)])
      }
    return out
  }, tall)

// The states of the page, each set up once and then met on every screen.
const STATES = {
  'the wide view': (page) => page.evaluate(() => setEditing(false)),
  地面: (page) => page.evaluate(() => setMode('surface')),
  高さ: (page) => page.evaluate(() => setMode('height')),
  建物: (page) => page.evaluate(() => buildingView('plan')),
  外から見る: (page) => page.evaluate(() => buildingView('outside')),
  歩いてみる: (page) => page.evaluate(() => buildingView('walk')),
  はじめの地図: (page) => page.evaluate(() => compare(true)),
  '道具, 地面': (page) => page.evaluate(() => (setMode('surface'), openSheet('tools'))),
  '道具, 高さ': (page) => page.evaluate(() => (setMode('height'), openSheet('tools'))),
  '道具, 建物': (page) => page.evaluate(() => (buildingView('plan'), openSheet('tools'))),
  見かた: (page) => page.evaluate(() => (buildingView('plan'), openSheet('view'))),
  メニュー: (page) => page.evaluate(() => openSheet('menu')),
  'a tool in the hand, something just put down': async (page) => {
    await page.evaluate(() => {
      buildingView('plan')
      choosePart(BED)
      const [u, v] = centerOf(cell(760, 757))
      beginAim({ offsetX: u, offsetY: v, pointerId: 9, button: 0 })
      endAim({ type: 'pointerup' })
    })
    expect(await page.evaluate(() => canNudge())).toBe(true)
  },
  'one step taken back': (page) =>
    page.evaluate(() => {
      buildingView('plan')
      historyStep(true)
    }),
  'placing a work': (page, work) => page.evaluate((w) => startPlacing({ work: w, id: null }), work),
  'a play': (page, work) =>
    page.evaluate((w) => startPlay({ work: w, id: null, kept: null, played: null, cleared: null }), work),
}
const SENTENCES = ['', '高'.repeat(24), '高'.repeat(48)]
const PHONE = '(max-width: 680px), (max-height: 560px)'
const WIDE_TEXT = '#bars * { letter-spacing: 0.05em }'

for (const [kind, sizes, screen] of [
  ['phones', phones(700, 26), { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }],
  ['tablets', LARGE.slice(0, 6), { viewport: { width: 768, height: 1024 }, hasTouch: true, isMobile: true }],
  ['desktop', LARGE, { viewport: { width: 1280, height: 800 } }],
])
  test.describe(kind, () => {
    test.use(screen)
    for (const [state, enter] of Object.entries(STATES))
      test(`${state}: every bar has its own place, and nothing is out of reach`, async ({ page, hasTouch }) => {
        test.setTimeout(90_000)
        const v = visitor(page, hasTouch)
        await v.open(fileEntry('Build'))
        const made = await samples()
        const work = made.work(made.random(seed + 701), { title: '灯'.repeat(20), author: 'み'.repeat(12), note: '' })
        await enter(page, work)
        for (const [width, height] of sizes) {
          const at = `${state}, ${width}×${height} (SEED=${seed})`
          await page.setViewportSize({ width, height })
          await v.frame()
          if (await page.evaluate(() => subject !== null))
            expect(await outside(page), at + ': what is worked on is in view').toEqual([])
          // What keeps clear of the bars, such as the number of a height, is told of every one of them.
          expect(
            await page.evaluate(() => {
              const known = bars()
              return [...document.querySelectorAll('#bars button')]
                .filter((node) => isShown(node) && node.getBoundingClientRect().width > 0)
                .filter((node) => {
                  const { left, top, width: w, height: h } = node.getBoundingClientRect(),
                    [x, y] = [left + w / 2, top + h / 2]
                  return !known.some(([l, t, r, b]) => x > l && x < r && y > t && y < b)
                })
                .filter(
                  (node) =>
                    document
                      .elementFromPoint(node.getBoundingClientRect().left + 5, node.getBoundingClientRect().top + 5)
                      ?.closest('button') === node,
                )
                .map((node) => node.id || node.textContent)
            }),
            at + ': bars nobody keeps clear of',
          ).toEqual([])
          for (const said of SENTENCES) {
            await page.evaluate((text) => {
              if (editing) notifyEdit(text)
              render()
            }, said)
            expect(await wrong(page, true, hasTouch), `${at}, ${said.length} letters`).toEqual([])
          }
        }
      })

    test('no arrangement can overlap, also at sizes it is not chosen for and with wider letters', async ({
      page,
      hasTouch,
    }) => {
      test.setTimeout(90_000)
      const v = visitor(page, hasTouch)
      await v.open(fileEntry('Build'))
      await page.evaluate((text) => {
        const sheet = new CSSStyleSheet()
        sheet.replaceSync(text)
        document.adoptedStyleSheets = [sheet]
      }, WIDE_TEXT)
      const conditions = await page.evaluate(() => {
        globalThis.chosen = [...document.styleSheets[0].cssRules].filter((rule) =>
          /(width|height):/.test(rule.media?.mediaText),
        )
        return [...new Set(globalThis.chosen.map((rule) => rule.media.mediaText))]
      })
      expect(conditions.length).toBeGreaterThan(4)
      const roll = dice(702)
      for (const [width, height] of sizes) {
        await page.setViewportSize({ width, height })
        for (let n = 0; n < 4; n++) {
          const on = conditions.filter(() => roll() < 0.5)
          // Two arrangements: the phone's holds from 320 px on, the wide one where a phone ends.
          if (width <= 680 || height <= 560 || on.some((text) => /560px\) and .*landscape/.test(text))) on.push(PHONE)
          await page.evaluate(
            ([texts, view]) => {
              for (const rule of globalThis.chosen) {
                rule.was ??= rule.media.mediaText
                rule.media.mediaText = texts.includes(rule.was) ? 'all' : 'not all'
              }
              buildingView(view)
              fitBars()
            },
            [on, roll() < 0.5 ? 'plan' : 'outside'],
          )
          expect(await wrong(page, false), `${width}×${height} as if ${on.join(' | ')} (SEED=${seed})`).toEqual([])
        }
      }
    })
  })
