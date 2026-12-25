// What is typed and is not for the next person who holds the phone: the admin key (patrol.js) and the pass
// phrase (postView). Once the screen that asked for it is left, whichever way, nothing in the page leads to it.
// The page itself may go out of sight meanwhile: the key goes then, too. The phrase stays: it hangs on the wall,
// and a visitor goes to the photo of it and back while typing.
// Looked at are every field the page ever made, also those it has taken off the screen, and every text in the
// page's memory. Both secrets are made up here.
const { test, expect } = require('@playwright/test')
const { samples, visitor, leave, comeBack } = require('./studio-kit.cjs')
test.use({ channel: 'chrome', hasTouch: true, isMobile: true })
test.describe.configure({ mode: 'default' })

const KEY = 'made-up-admin-key-0123456789abcdef'
const CODE = 'made-up-pass-phrase-for-tests'
let site
test.beforeAll(async () => {
  const { startSite } = await import('./studio-site.mjs')
  site = await startSite({ POST_CODE: CODE, ADMIN_KEY: KEY })
})
test.afterAll(() => site.close())
test.beforeEach(() => site.empty())

const everyField = (page) =>
  page.addInitScript(() => {
    globalThis.everyField = []
    const make = document.createElement
    document.createElement = function (...how) {
      const node = make.apply(this, how)
      if (node.matches('input')) globalThis.everyField.push(node)
      return node
    }
  })
// Typed as a keyboard or a password app does it: the text comes from outside the page, which never holds it
// but in its field.
async function type(page, field, text) {
  await field.focus()
  await page.keyboard.insertText(text)
  await expect.poll(() => field.evaluate((node) => node.value.length)).toBe(text.length)
}
async function inMemory(page, secret) {
  const cdp = await page.context().newCDPSession(page)
  const parts = []
  cdp.on('HeapProfiler.addHeapSnapshotChunk', ({ chunk }) => parts.push(chunk))
  await cdp.send('HeapProfiler.takeHeapSnapshot', { reportProgress: false })
  await cdp.detach()
  return parts.join('').split(secret).length - 1
}
async function nothingLeadsTo(page, secret, said) {
  const fields = await page.evaluate(() => globalThis.everyField.map((node) => node.value))
  expect(
    fields.filter((value) => value.includes(secret)),
    said + ': in a field',
  ).toEqual([])
  expect(await inMemory(page, secret), said + ': in the memory of the page').toBe(0)
}
// Holds back every answer about one work, or about a new one, until it is let go.
async function heldBack(page) {
  const gate = Promise.withResolvers()
  await page.route('**/api/works**', async (route) => {
    if (route.request().method() !== 'GET') await gate.promise
    await route.fallback()
  })
  return gate.resolve
}
// What takes the visitor elsewhere without a button of the screen: each closes the dialog, or draws another
// screen in it.
const ELSEWHERE = {
  'the key or the gesture for "back"': ({ page }) => page.keyboard.press('Escape'),
  'a play that starts': ({ page }) => page.evaluate(() => startPlay(shown.source)),
  'a work opened by its link': ({ page, id }) => page.evaluate((at) => openLinked(at), id),
}
// What takes the page out of sight and leaves its screen as it is: [away, and back].
const told = (page, event) =>
  page.evaluate((name) => dispatchEvent(new PageTransitionEvent(name, { persisted: true })), event)
const AWAY = {
  'another app, another tab or a locked phone': [leave, comeBack],
  'a page that the browser keeps': [(page) => told(page, 'pagehide'), (page) => told(page, 'pageshow')],
  'both, as when another page is opened': [
    async (page) => {
      await told(page, 'pagehide')
      await leave(page)
    },
    async (page) => {
      await comeBack(page)
      await told(page, 'pageshow')
    },
  ],
}
const KEY_WAYS = {
  やめておく: ({ v }) => v.choose('やめておく'),
  もどる: ({ v }) => v.choose('もどる'),
  ...ELSEWHERE,
  'a yes': async ({ v }) => {
    await v.choose('おろす')
    await expect(v.works.getByRole('status')).toContainText('をおろしました。')
  },
  'a no': async ({ v, page, field }) => {
    await page.keyboard.insertText('x')
    await v.works.locator('.field input').evaluate((node) => node.blur())
    await v.choose('おろす')
    await expect(v.works.getByRole('alert')).toHaveText('鍵がちがいます。')
    await expect(field).toHaveValue('')
  },
  'a no of the page itself': async ({ v, page }) => {
    await page.keyboard.insertText('鍵')
    await v.works.locator('.field input').evaluate((node) => node.blur())
    await v.choose('おろす')
    await expect(v.works.getByRole('alert')).toHaveText('鍵がちがいます。')
  },
  'no answer': async ({ v, page }) => {
    await page.route('**/api/works/*', (route) => route.abort())
    await v.choose('おろす')
    await expect(v.works.getByRole('alert')).toContainText('返事がありませんでした')
  },
  'left before the answer came': async ({ v, page }) => {
    const letGo = await heldBack(page)
    await v.choose('おろす')
    await v.choose('もどる')
    await nothingLeadsTo(page, KEY, 'while the answer is on its way')
    letGo()
    await expect(v.works.getByRole('status')).toContainText('をおろしました。')
  },
}
const CODE_WAYS = {
  もどる: ({ v }) => v.choose('もどる'),
  作品を閉じる: ({ v }) => v.choose('作品を閉じる'),
  ...ELSEWHERE,
  'a yes': async ({ v }) => {
    await v.choose('棚に出す')
    await expect(v.works.getByRole('status')).toContainText('棚に出しました')
  },
  // The phrase stays as it was typed, to be put right; then the screen is left.
  'a no, and back': async ({ v, page }) => {
    await page.keyboard.insertText('x')
    await v.works.locator('.field input').evaluate((node) => node.blur())
    await v.choose('棚に出す')
    await expect(v.works.getByRole('alert')).toContainText('合言葉がちがう')
    await v.choose('もどる')
  },
  'left before the answer came': async ({ v, page }) => {
    const letGo = await heldBack(page)
    await v.choose('棚に出す')
    await v.choose('もどる')
    await nothingLeadsTo(page, CODE, 'while the answer is on its way')
    letGo()
    await expect(v.works.getByRole('status')).toContainText('棚に出しました')
  },
}

// The screen that asks for the one or the other, its field about to be typed in.
async function asked(page, secret, [width, height]) {
  const { plain } = await samples()
  const v = visitor(page, true)
  await everyField(page)
  const { json } = await site.call('POST', '/api/works', { work: plain({ title: '宿' }), code: CODE })
  await v.open(site.url + (secret === KEY ? '?v=patrol' : '?v=sandbox'))
  if (secret === KEY) {
    await v.hit(v.works.locator('.card'))
    await v.choose('棚からおろす')
  } else {
    expect(await v.readFile(plain({ title: '家' }))).toBe('detail')
    await v.choose('みんなの棚に出す')
  }
  const field = v.works.locator('.field input')
  await field.focus()
  await page.setViewportSize({ width, height })
  await expect(page.locator('#works.typing')).toHaveCount(height < 220 ? 1 : 0)
  return { v, field, id: json.id }
}

for (const [width, height] of [
  [390, 844],
  // The strip that a keyboard leaves of a phone held sideways (typing.js).
  [844, 200],
  [844, 150],
])
  test.describe(`${width}x${height}`, () => {
    test.use({ viewport: { width, height: 844 } })
    for (const [name, secret, ways] of [
      ['the admin key', KEY, KEY_WAYS],
      ['the pass phrase', CODE, CODE_WAYS],
    ])
      for (const [way, go] of Object.entries(ways))
        test(`${name} goes when its screen is left: ${way}`, async ({ page }) => {
          const { v, field, id } = await asked(page, secret, [width, height])
          await type(page, field, secret)
          const typed = await page.evaluate(() => globalThis.everyField.map((node) => node.value))
          expect(typed.join(), 'the field that was typed in is one of those looked at').toContain(secret)
          // The keyboard goes, and what it covered is there again.
          await field.evaluate((node) => node.blur())
          await go({ v, page, field, id })
          await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => setTimeout(done))))
          await nothingLeadsTo(page, secret, way)
        })

    for (const [way, [away, back]] of Object.entries(AWAY)) {
      test(`the admin key goes when the page is out of sight: ${way}`, async ({ page }) => {
        const { field } = await asked(page, KEY, [width, height])
        await type(page, field, KEY)
        await away(page)
        await nothingLeadsTo(page, KEY, way)
        await back(page)
        await expect(field).toHaveValue('')
      })
      test(`the pass phrase stays when the page is out of sight: ${way}`, async ({ page }) => {
        const { v, field } = await asked(page, CODE, [width, height])
        // To the photo of it and back, in the middle of typing and at its end.
        await type(page, field, CODE.slice(0, 9))
        await away(page)
        await back(page)
        await expect(field).toHaveValue(CODE.slice(0, 9))
        await page.keyboard.insertText(CODE.slice(9))
        await away(page)
        await back(page)
        await expect(field).toHaveValue(CODE)
        await field.evaluate((node) => node.blur())
        await v.choose('もどる')
        await nothingLeadsTo(page, CODE, 'then left')
      })
    }
  })

test('a text that something of the page still holds is found', async ({ page }) => {
  const { plain } = await samples()
  await site.call('POST', '/api/works', { work: plain(), code: CODE })
  const v = visitor(page, true)
  await everyField(page)
  await v.open(site.url + '?v=patrol')
  await v.hit(v.works.locator('.card'))
  await v.choose('棚からおろす')
  const field = v.works.locator('.field input')
  await type(page, field, KEY)
  expect(await inMemory(page, KEY)).toBe(0)
  await page.evaluate(() => (globalThis.held = 'Bearer ' + globalThis.everyField.at(-1).value))
  expect(await inMemory(page, KEY)).toBeGreaterThan(0)
})
