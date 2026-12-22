// The pages keep to what the visitors' browsers have: iOS and iPadOS 16, and Chrome, Edge and
// Firefox of two years ago. compat.json holds what MDN says of every feature in use, and which
// browsers count (`floor`). A feature it does not name is looked up with compat.mjs, which refuses
// one that is too new.
const { test, expect } = require('@playwright/test')
const { pathToFileURL } = require('node:url')
test.use({ channel: 'chrome' })

test('@smoke every browser feature the pages use is one the oldest browsers have', async ({ page }) => {
  const { used, table, tooNew, newSyntax } = await import('./compat.mjs')
  const { floor, own, spared, unlisted, apart, features } = table()
  const browsers = Object.keys(floor)
  const answered = (feature) => {
    if (feature in spared || [...unlisted, ...apart].includes(feature) || own.includes(feature.replace(/^name /, '')))
      return true
    const since = features[feature]?.split(' ')
    return Boolean(since) && !tooNew(Object.fromEntries(browsers.map((b, k) => [b, since[k]])), floor).length
  }
  const { names, words, regexps, css, markup } = used()
  // Which of the names in the scripts mean something to a browser: asked of this one, the newest there is.
  // A page without a script, from disk as the exhibit opens them.
  await page.goto(pathToFileURL(__dirname + '/compat.json').href)
  const known = await page.evaluate(
    ([all, events]) => {
      const platform = new Set()
      const add = (object) => {
        for (const name of Object.getOwnPropertyNames(object)) platform.add(name)
      }
      for (let up = window; up; up = Object.getPrototypeOf(up)) add(up)
      for (const name of Array.from(platform)) {
        const thing = Object.getOwnPropertyDescriptor(window, name)?.value
        if (thing === null || !['function', 'object'].includes(typeof thing) || thing === window) continue
        add(thing)
        if (thing.prototype) add(thing.prototype)
      }
      add(Object.getPrototypeOf(Object.getPrototypeOf([].values())))
      return [
        ...all.filter((name) => platform.has(name)).map((name) => 'name ' + name),
        ...events.filter((name) => platform.has('on' + name)).map((name) => 'event ' + name),
      ]
    },
    [[...names], [...words]],
  )
  expect(known.length, 'names the browser knows').toBeGreaterThan(200)
  const missing = [...known, ...regexps, ...css, ...markup].filter((feature) => !answered(feature))
  expect(missing, 'not in compat.json, or newer than its floor: look it up with world/compat.mjs').toEqual([])
  expect(await newSyntax(floor), 'syntax the oldest browsers cannot read').toEqual([])
})
