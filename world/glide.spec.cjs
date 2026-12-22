// Letting go of the map: it slides on a little, and never further than the finger's last movement
// lets one expect. The fingers are generated, with the times a browser may give their events: every
// few milliseconds, several at one moment, or all of them at once when the finger is lifted.
const { test, expect } = require('@playwright/test')
const { seed, dice, fileEntry, visitor } = require('./studio-kit.cjs')
test.use({ channel: 'chrome', viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })

// Plays pointer events with times of their own on the page, and measures how far the map slides
// after the last finger is up: in pixels, on the ground that was in the middle of the screen.
const letGo = (page, events) =>
  page.evaluate(async (list) => {
    canvas.setPointerCapture = () => null
    for (const { kind, id, x, y, at, bar } of list) {
      const target = bar ? document.getElementById('worksOpen') : canvas
      const event = new PointerEvent('pointer' + kind, {
        pointerId: id,
        pointerType: 'touch',
        isPrimary: id === 11,
        bubbles: true,
        cancelable: true,
        clientX: x,
        clientY: y,
        buttons: kind === 'up' ? 0 : 1,
      })
      Object.defineProperty(event, 'timeStamp', { value: at })
      target.dispatchEvent(event)
    }
    const [x, z] = [camera.x, camera.z],
      [u, v] = project(x, z)
    // Frames come as fast as they can be asked for: only the time they are told counts.
    while (animation) await new Promise((done) => requestAnimationFrame(done))
    const [u2, v2] = project(x, z)
    return [u2 - u, v2 - v]
  }, events)
const steps = (count, make) => Array.from({ length: count }, (_v, k) => make((k + 1) / count, k))

for (let part = 0; part < 3; part++)
  test(`D7: whatever fingers were down and however their times were told, the map slides no further than a flick, part ${part}`, async ({
    page,
  }) => {
    test.setTimeout(120_000)
    const v = visitor(page, true)
    await v.open(fileEntry('Sandbox'))
    await v.press('見まわす')
    const roll = dice(1300 + part)
    for (let n = 0; n < 20; n++) {
      // Every fourth one is a plain flick, which does carry on.
      const flick = n % 4 === 0
      await page.evaluate((k) => {
        Object.assign(camera, { x: 768, z: 757, span: [20, 60, 200][k % 3], a: k, p: [0.6, 1.1, 1.5][k % 3] })
        bounds()
        render()
      }, n)
      // The finger that moves the map: from a place, a way in a time, then a rest before it is lifted.
      const [x, y] = [roll(120, 260), roll(300, 500)]
      const [way, angle] = [flick ? roll(40, 90) : roll(12, 90), roll(0, 7)]
      const time = flick ? roll(8, 60) : roll(8, 400),
        rest = !flick && roll() < 0.4 ? roll(100, 400) : roll(0, 12)
      const told = ['even', 'in pairs', 'at once'][Math.floor(roll(0, 3))]
      const count = Math.floor(roll(2, 14))
      const start = 5000
      const when = (k) =>
        start + { even: k * time, 'in pairs': Math.ceil((k * count) / 2) * ((2 * time) / count), 'at once': time }[told]
      const at = (k) => ({ x: x + Math.cos(angle) * way * k, y: y + Math.sin(angle) * way * k })
      const up = start + time + rest
      const other = ['none', 'on a bar', 'on the scene, lifted first'][Math.floor(roll(0, flick ? 2 : 3))]
      const main = steps(count, (k) => ({ kind: 'move', id: 11, ...at(k), at: when(k) }))
      // A second finger goes its own way at the same moments, and is lifted before the other one, or with it.
      const second = steps(count, (k) => ({ kind: 'move', id: 12, x: x + 40, y: y + 90 + 60 * k, at: when(k) }))
      const events = {
        none: [{ kind: 'down', id: 11, x, y, at: start }, ...main],
        'on a bar': [
          { kind: 'down', id: 12, x: 40, y: 30, at: start - 5, bar: true },
          { kind: 'down', id: 11, x, y, at: start },
          ...main,
          { kind: 'up', id: 12, x: 40, y: 30, at: up, bar: true },
        ],
        'on the scene, lifted first': [
          { kind: 'down', id: 11, x, y, at: start },
          { kind: 'down', id: 12, x: x + 40, y: y + 90, at: start },
          ...main.flatMap((move, k) => [move, second[k]]),
          { kind: 'up', id: 12, x: x + 40, y: y + 150, at: up },
          // A last movement told with the time of the lifting.
          { kind: 'move', id: 11, x: at(1).x + 9, y: at(1).y, at: up },
        ],
      }[other]
      const said = `case ${n}: ${Math.round(way)} px in ${Math.round(time)} ms told ${told}, rested ${Math.round(rest)} ms, other finger ${other} (SEED=${seed})`
      const [dx, dy] = await letGo(page, [...events, { kind: 'up', id: 11, ...at(1), at: up }])
      const far = Math.hypot(dx, dy)
      // What the finger did since it was alone on the scene, in the last tenth of a second.
      const travel = other === 'on the scene, lifted first' ? 9 : way
      expect(far, said).toBeLessThan(3 * travel + 3)
      if (rest >= 100 && travel === way) expect(far, said + ': it rested').toBeLessThan(1)
      if (flick)
        expect(dx * Math.cos(angle) + dy * Math.sin(angle), said + ': a flick carries on its way').toBeGreaterThan(way)
    }
  })
