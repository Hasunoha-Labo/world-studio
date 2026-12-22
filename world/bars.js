// The bars over the scene and the presses on them. bars.css gives every bar a cell of one grid.

// Where the bars and panels lie over the scene: [left, top, right, bottom] each, in canvas pixels.
function bars() {
  const frame = canvas.getBoundingClientRect()
  // On a phone a bar may be taken apart: then each of its buttons is a bar.
  return [...document.querySelectorAll('main .float, #notice, #status, #note')]
    .flatMap((node) => (getComputedStyle(node).display === 'contents' ? Array.from(node.children) : node))
    .filter(isShown)
    .map((node) => node.getBoundingClientRect())
    .filter((q) => q.width && q.height)
    .map((q) => [q.left - frame.left, q.top - frame.top, q.right - frame.left, q.bottom - frame.top])
}
const overlap = ([l, t, r, b], [l2, t2, r2, b2]) => l < r2 && r > l2 && t < b2 && b > t2
// The part of the scene that is kept free of bars: [left, top, right, bottom].
function freeScene() {
  const frame = canvas.getBoundingClientRect(),
    q = $('scene').getBoundingClientRect()
  const free = [q.left - frame.left, q.top - frame.top, q.right - frame.left, q.bottom - frame.top]
  // On a phone the list of ways to look lies over the scene for as long as it is open: beside what is
  // free of it when the phone is held sideways, below it when upright.
  if (sheet === 'view' && phone.matches) {
    const { left, top, width: wide } = document.querySelector('aside').getBoundingClientRect()
    if (wide && width > height) free[2] = min(free[2], left - frame.left - 6)
    else if (wide) free[3] = min(free[3], top - frame.top - 6)
  }
  return free
}
// A line of buttons that is too long for its cell slides, and its `›` moves it on.
function fitBars() {
  for (const more of document.querySelectorAll('.more')) {
    const slide = more.previousElementSibling
    more.hidden = true
    more.hidden = slide.scrollWidth <= slide.clientWidth
  }
}
function slideOn(slide) {
  const { scrollLeft, clientWidth, scrollWidth } = slide
  const end = scrollLeft + clientWidth >= scrollWidth - 1
  // The last button that is only partly seen is the first one of the next part.
  const edge = slide.getBoundingClientRect().right
  const next = [...slide.children].find((node) => node.getBoundingClientRect().right > edge + 0.5)
  slide.scrollLeft =
    end || !next ? 0 : scrollLeft + next.getBoundingClientRect().left - slide.getBoundingClientRect().left
}

// ---- One press, one meaning. When a press changes what is on the screen, the finger that made it
// may come down once more on the same place, or still be there: whatever has come under it has not
// been read yet. So a control answers a press only when it was there, at that place, for a moment
// before the finger came down: a longer one near the last press, or when it came by itself (an
// answer from the shelf, the end of a play). A control that was there before the last press, like
// ＋ or ↶, answers as fast as it is pressed. What takes something away does not rest on this
// (question, below).
const GLANCE = 250, // ms until a control that came with a press can be pressed elsewhere
  READ = 800, // … and at the place of that press, or when it came by itself
  STILL = 400, // someone who goes on tapping has not looked yet,
  LONGEST = 1600, // … but no control stays silent for longer than this
  REACH = 48 // px: about the width of a finger
const guard = {
  seen: new Map(), // each control on the screen → { box, since, wait }
  last: null, // the last press: { x, y, at }
  changed: -Infinity, // when controls last came, went or moved
  asked: -Infinity, // when the visitor last did something that may change the screen
  refused: -Infinity,
  press: null, // the press under way: { name, ok }
  sceneEarly: false, // whether it is on the scene, where a control or a dialog was a moment ago
}
const CONTROLS = 'button, a, select'
// A control goes by what it says and the screen it is on: a screen that is drawn again has new elements.
const controlName = (node) =>
  node.id || (shown?.name ?? '') + ' ' + (node.getAttribute('aria-label') ?? node.textContent)
// Takes in where every control is now. `slid`: only because a list was scrolled under the finger.
function seeControls(slid = false) {
  const now = performance.now(),
    wait = now - guard.asked < 100 ? GLANCE : READ,
    next = new Map()
  let same = true
  for (const node of (document.querySelector('dialog[open]') ?? document).querySelectorAll(CONTROLS)) {
    if (node.closest('#pins') || !isShown(node)) continue
    let name = controlName(node)
    while (next.has(name)) name += "'"
    const { left, top, width: w, height: h } = node.getBoundingClientRect(),
      box = [left, top, w, h],
      old = guard.seen.get(name)
    const stayed = old && (slid || old.box.every((v, k) => abs(v - box[k]) < 3))
    if (!stayed) same = false
    next.set(name, stayed ? { ...old, box } : { box, since: now, wait })
  }
  if (!same || next.size !== guard.seen.size) guard.changed = now
  guard.seen = next
}
// The scene was changed under the finger by the page itself: it is looked at first, too.
function sceneChanged() {
  guard.changed = performance.now()
}
function judgePress(e) {
  const now = performance.now(),
    { last } = guard,
    near = last !== null && Math.hypot(e.clientX - last.x, e.clientY - last.y) <= REACH
  guard.last = { x: e.clientX, y: e.clientY, at: now }
  // Every press of a finger that goes on tapping belongs to the one that made the change.
  guard.sceneEarly = near && now - guard.changed < READ && (last.at <= guard.changed || guard.sceneEarly)
  const node = e.target.closest?.(CONTROLS)
  if (!node || node.closest('#pins')) {
    if (guard.sceneEarly) guard.refused = now
    guard.press = null
    return
  }
  const name = [...guard.seen].find(
    ([
      ,
      {
        box: [x, y, w, h],
      },
    ]) => e.clientX >= x - 1 && e.clientY >= y - 1 && e.clientX <= x + w + 1 && e.clientY <= y + h + 1,
  )
  const known = guard.seen.get(controlName(node)) ?? name?.[1] ?? { since: now, wait: READ }
  const age = now - known.since,
    wait = near && last.at <= known.since ? READ : known.wait
  const ok = age >= LONGEST || (age >= wait && now - guard.refused >= (near ? STILL : 0))
  if (!ok) guard.refused = now
  guard.press = { name: controlName(node), ok }
  if (ok && !node.disabled) showPress(node)
}
// ---- What takes something away, or gives it to others, is asked first, and the answer that does it
// is never where the finger was that led to the question. How long a sentence is and how far a list
// is scrolled decides how high an answer stands, so it is kept to the other side: it is narrow and
// at one end of its line, and the answer that changes nothing fills all the rest. `end`: which end,
// settled when the question is asked (otherEnd), not when it is drawn again.
const otherEnd = () => (guard.last?.x > innerWidth / 2 ? 'left' : 'right')
function question({ text = '', yes, run, kind = 'danger', no = 'やめておく', stay, end }) {
  const stays = el('button', { text: no, onclick: stay, className: 'stay' }),
    does = el('button', { text: yes, onclick: run, className: kind })
  return el(
    'div',
    { className: 'sure' },
    text ? el('p', { text }) : null,
    el('div', { className: 'answers' }, ...(end === 'left' ? [does, stays] : [stays, does])),
  )
}

// A press is seen from the moment it is taken until the finger has gone, and for SEEN ms at least:
// on the control, and round it, where the finger does not cover it. A press that does nothing shows
// nothing.
const SEEN = 160
let lit = null // { node, at }
function showPress(node) {
  unlight()
  lit = { node, at: performance.now() }
  node.classList.add('pressed')
}
function unlight() {
  lit?.node.classList.remove('pressed')
  lit = null
}
function endPress() {
  const pressed = lit
  if (pressed) setTimeout(() => pressed === lit && unlight(), max(0, SEEN - (performance.now() - pressed.at)))
}
function wirePresses() {
  addEventListener('pointerdown', judgePress, true)
  for (const kind of ['pointerup', 'pointercancel']) addEventListener(kind, endPress, true)
  addEventListener(
    'click',
    (e) => {
      if (!e.isTrusted) return
      const { press } = guard
      guard.press = null
      const node = e.target.closest?.(CONTROLS)
      // No finger or mouse came before it: a key, or a screen reader.
      if (node && press && (!press.ok || press.name !== controlName(node))) {
        e.preventDefault()
        e.stopImmediatePropagation()
        return
      }
      guard.asked = performance.now()
    },
    true,
  )
  // A key that is held down presses once. Which one is down is kept here: iOS does not say of a key
  // that it repeats.
  let held = ''
  addEventListener(
    'keydown',
    (e) => {
      guard.asked = performance.now()
      if (e.key === held && e.target.closest?.(CONTROLS)) e.preventDefault()
      held = ['Enter', ' '].includes(e.key) ? e.key : ''
    },
    true,
  )
  addEventListener('keyup', () => (held = ''), true)
  addEventListener('blur', () => (held = ''))
  for (const more of document.querySelectorAll('.more')) more.onclick = () => slideOn(more.previousElementSibling)
  // Whatever makes a control come, go or move, in one place. The names on the map are not controls
  // of a bar: they move with the scene.
  const watch = new MutationObserver((changes) => {
    const matters = changes.some(({ type, target, addedNodes, removedNodes }) =>
      type === 'attributes'
        ? !target.closest('#pins, #altitude')
        : [...addedNodes, ...removedNodes].some((node) => node.nodeType === Node.ELEMENT_NODE),
    )
    if (!matters) return
    fitBars()
    watch.takeRecords()
    seeControls()
  })
  watch.observe(document.body, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ['hidden', 'class', 'open'],
  })
  addEventListener('scroll', () => seeControls(true), true)
  fitBars()
  seeControls()
}
