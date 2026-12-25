// The page reads the map and the shapes with a base64 and a gunzip of its own (viewer.js, bytes and unpack). Node's
// say what they are.
const { test, expect } = require('@playwright/test')
const { createHash } = require('node:crypto')
const { gunzipSync } = require('node:zlib')
const { fileEntry } = require('./studio-kit.cjs')
const world = require('./data.json')

for (const part of ['raw', 'meshes'])
  test(`the page unpacks the ${part} of the world to the byte`, async ({ page }) => {
    await page.goto(fileEntry('Sandbox'))
    const [length, digest] = await page.evaluate(async (name) => {
      const out = unpack(data[name]),
        hash = new Uint8Array(await crypto.subtle.digest('SHA-256', out))
      return [out.length, [...hash].map((b) => b.toString(16).padStart(2, '0')).join('')]
    }, part)
    const right = gunzipSync(Buffer.from(world[part], 'base64'))
    expect(length).toBe(right.length)
    expect(digest).toBe(createHash('sha256').update(right).digest('hex'))
  })

test('the page reads every shape to the byte', async ({ page }) => {
  const shapes = JSON.parse(gunzipSync(Buffer.from(world.meshes, 'base64')))
  await page.goto(fileEntry('Sandbox'))
  const read = await page.evaluate(async (all) => {
    const digests = {}
    for (const [name, text] of Object.entries(all))
      digests[name] = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes(text)))]
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('')
    return digests
  }, shapes)
  const right = Object.entries(shapes).map(([name, text]) => [
    name,
    createHash('sha256').update(Buffer.from(text, 'base64')).digest('hex'),
  ])
  expect(right.length).toBeGreaterThan(0)
  expect(read).toEqual(Object.fromEntries(right))
})
