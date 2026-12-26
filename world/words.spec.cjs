// What the page says has to be true, and said so that a child can read it.
const { test, expect } = require('@playwright/test')
const { readFileSync, readdirSync } = require('node:fs')
const { rules, samples, fileEntry, visitor, fillStorage } = require('./studio-kit.cjs')
test.use({ channel: 'chrome', viewport: { width: 1280, height: 800 } })

// Words of map makers and of builders that a child does not know, and the names that were too much
// alike: only one button takes a step back, and only one has もどす in its name.
const HARD =
  /撤去|復元|原図|設計|俯瞰|広域|全域|起伏|頂点|外観|間取り|地表|高低差|配置|編集|案に戻|元に戻す|巡回|サンドボックス/
const JAPANESE = /[ぁ-んァ-ヶ一-龠]/
test('D8: no sentence of the page has a word for people who make pages', () => {
  const markup = ['page.html', 'sandbox.html', 'studio.html']
  const sentences = [...readdirSync(__dirname).filter((name) => name.endsWith('.js')), ...markup].flatMap((name) => {
    const text = readFileSync(__dirname + '/' + name, 'utf8').replaceAll(/^\s*\/\/.*$/gm, '')
    const parts = name.endsWith('.html') ? text.split(/[<>]/) : text.match(/'(?:[^'\\\n]|\\.)*'/g)
    return parts.filter((part) => JAPANESE.test(part))
  })
  expect(sentences.length).toBeGreaterThan(200)
  const technical =
    /JSON|WebGL|API|URL|シード|サーバ|データベース|エラー|タイムアウト|ネットワーク|ブロック|リクエスト|通信|キャッシュ/
  expect(sentences.filter((text) => technical.test(text))).toEqual([])
  expect(sentences.filter((text) => HARD.test(text))).toEqual([])
})

test('M4: one button alone takes a step back, by its name', async ({ page }) => {
  const v = visitor(page, false)
  await v.open(fileEntry('Build'))
  const names = await page.evaluate(() =>
    [...document.querySelectorAll('button')].map((b) => (b.getAttribute('aria-label') ?? b.textContent).trim()),
  )
  // もどる in the dialogs leads to the screen before. What was thrown away is no step of the building: the
  // button that brings it back is in another window, there only after a deletion, and says what it brings.
  expect(names.filter((name) => /[もど戻]す/.test(name) && /もど|戻/.test(name))).toEqual([
    '↶1つもどす',
    '消したものをもどす',
  ])
  const tools = names.filter((name, k) => name && names.indexOf(name) !== k)
  expect([...new Set(tools)].toSorted(), 'the same name only for the same thing').toEqual(['見まわす'])
})

test('D8: everything a play record holds is named where it is sent', async ({ page }) => {
  const { parsePlay } = await rules()
  const { plain } = await samples()
  const v = visitor(page, false)
  await v.open(fileEntry('Sandbox'))
  const said = await page.evaluate(() => PLAY_WORDS)
  const { play } = parsePlay(
    { v: 1, cleared: false, touch: false, ms: 0, goals: [], path: [[0, 0, 0]], misses: [] },
    plain(),
  )
  // The version is of the format, and says nothing about a visitor.
  const WORDS = {
    cleared: 'クリアしたかどうか',
    touch: '指であそんだかどうか',
    ms: 'かかった時間',
    goals: '見つけた時間',
    path: '歩いた道',
    misses: '行こうとして行けなかった場所',
  }
  expect(Object.keys(play).filter((field) => field !== 'v')).toEqual(Object.keys(WORDS))
  for (const [field, words] of Object.entries(WORDS)) expect(said, field).toContain(words)
})

test('D8: "undo" in a sentence is the button that undoes', async ({ page }) => {
  const { plain } = await samples()
  const v = visitor(page, false)
  await v.open(fileEntry('Build'))
  // The name a person reads on the button, without the arrow drawn above it.
  const named = `「${await page.locator('#undo').evaluate((button) => button.lastChild.textContent)}」`
  await page.evaluate((work) => {
    startPlacing({ work, id: null })
    putStamp()
  }, plain())
  await expect(page.locator('#instruction')).toContainText(named)
  // The dialog of the world's file no longer says it in advance: it is said once a file was read, where the button is.
  await page.evaluate(() => {
    $('files').click()
    // Another world than the one there is: the same one makes no step, and there is nothing to undo.
    $('json').value = JSON.stringify({ ...JSON.parse(design()), title: 'みなとの道' })
    loadDesign()
  })
  await expect(page.locator('#instruction')).toContainText(named)
})

const makes = async (v, page, button) => {
  await page.evaluate(() => {
    placeInn(sampleSite)
    openWorks()
  })
  await v.choose('＋ いまの建物を作品にする')
  await page.getByLabel('題名').fill('みなとの宿')
  await page.getByLabel('なまえ').fill('みなと')
  await v.choose(button)
}
test('D8: a browser that keeps nothing is not said to keep something', async ({ page }) => {
  await page.addInitScript(() => {
    Storage.prototype.getItem = () => {
      throw new DOMException('denied', 'SecurityError')
    }
  })
  const v = visitor(page, false)
  await v.open(fileEntry('Build'))
  await makes(v, page, '作品にする')
  await expect(v.works.getByRole('status')).toHaveText(/このページを閉じると消える/)
  await expect(v.works).not.toContainText('残しました')
  await v.hit(page.locator('#worksClose'))
  await v.press('保存・読みこみ')
  await expect(page.locator('#keeps')).toHaveText(/残せていません/)
})

test('D8: what is said to be kept on the device is, and is said not to be when it has no room', async ({ page }) => {
  const v = visitor(page, false)
  await v.open(fileEntry('Build'))
  await makes(v, page, 'この端末に残す')
  await expect(v.works.getByRole('status')).toHaveText(/この端末に残しました/)
  await v.hit(page.locator('#worksClose'))
  await page.evaluate(() => saveWorld())
  await v.press('保存・読みこみ')
  await expect(page.locator('#keeps')).toHaveText(/つづきはこの端末に自動で残ります/)
  await page.locator('#project').getByRole('button', { name: '閉じる' }).click()
  await fillStorage(page)
  await page.evaluate(() => {
    for (let n = 0; n < 40; n++) {
      setCell(cell(700 + n, 700), addItem(1, 0))
      commit([[cell(700 + n, 700), undefined]])
    }
    saveWorld()
  })
  await v.press('保存・読みこみ')
  await expect(page.locator('#keeps')).toHaveText(/残せていません/)
})

test('D8: records are counted as records, and "the newest" is said when there may be more', async ({ page }) => {
  const { PLAYS_LISTED } = await import('../site/limits.mjs')
  const { plain } = await samples()
  const v = visitor(page, false)
  await v.open(fileEntry('Sandbox'))
  expect(await page.evaluate(() => SHELF_PLAYS)).toBe(PLAYS_LISTED)
  expect(await v.readFile(plain())).toBe('detail')
  for (const [count, words] of [
    [7, '7 回分の記録・そのうちクリア 0 回'],
    [8, '新しいほうから 8 回分の記録'],
  ]) {
    await page.evaluate((n) => {
      const play = { v: 1, cleared: false, touch: false, ms: 5, goals: [], path: [[0, 0, 0]], misses: [] }
      kept[0].plays = Array.from({ length: n }, () => play)
      showWorks('plays', { source: keptSource(kept[0]) })
    }, count)
    await expect(v.works.locator('#worksBody > p').first()).toHaveText(new RegExp('^' + words))
  }
})
