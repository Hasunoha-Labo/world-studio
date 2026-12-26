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
  if (ROOM_MEASURES && furnSheetOpen()) {
    const qSheet = furnSheetRect()
    if (qSheet && qSheet.width && qSheet.height) {
      if (phone.matches && width > height) free[2] = min(free[2], qSheet.left - frame.left - 6)
      else {
        let topEdge = qSheet.top
        const modesEl = $('modes')
        if (phone.matches && modesEl && isShown(modesEl)) topEdge = min(topEdge, modesEl.getBoundingClientRect().top)
        free[3] = min(free[3], topEdge - frame.top - 6)
      }
    }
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
  if (ROOM_MEASURES) furnFitTabsMore()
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
// ＋ or ↶, answers as fast as it is pressed, also when another one that came or went has moved it, unless
// it was moved to the place of that press. So does the scene: only a finger that goes on tapping
// where a control or a dialog has made way for it is not heard, and is told. A press that comes too
// early for a control is shown on it (refuse).
// An answer that asks the shelf for what cannot be taken back (FINAL) goes by the presses alone, wherever they
// were: it is heard when it has stood there, and nothing has been pressed, for as long as it takes to read.
const GLANCE = 250, // ms until a control that came with a press can be pressed elsewhere
  READ = 800, // … and at the place of that press, or when it came by itself
  STILL = 400, // someone who goes on tapping has not looked yet,
  LONGEST = 1600, // … but no control stays silent for longer than this (except FINAL)
  REACH = 48 // px: about the width of a finger
const guard = {
  seen: new Map(), // each control on the screen → { box, since, wait, moved }: since when, and since when there
  last: null, // the last press: { x, y, at, made }: when it was heard of, and when a finger last came down
  calm: true, // whether nothing was pressed for READ before it
  bared: -Infinity, // when the scene came to be under the last press, or was moved there by the page
  dialog: false, // whether a dialog was open
  answers: null, // the open question, and where its list stood: { name, top, kept }
  size: '', // of the scene, as `resized` last heard of it
  asked: -Infinity, // when the visitor last did something that may change the screen
  refused: -Infinity,
  press: null, // the press under way: { name, ok }
  sceneEarly: false, // whether it is on the scene, where a control or a dialog was a moment ago
}
const CONTROLS = 'button, a, select',
  FINAL = '[data-final]'
// A control goes by what it says and the screen it is on: a screen that is drawn again has new elements.
const controlName = (node) =>
  node.id || (shown?.name ?? '') + ' ' + (node.getAttribute('aria-label') ?? node.textContent)
const sceneSize = () => canvas.clientWidth + 'x' + canvas.clientHeight
// Takes in where every control is now. `slid`: only because a list was scrolled under the finger, unless the
// screen has got another size, of which `resized` may not have heard yet.
function seeControls(slid = false) {
  const now = performance.now(),
    wait = now - guard.asked < 100 ? GLANCE : READ,
    next = new Map(),
    turned = guard.size !== sceneSize()
  const { last } = guard,
    pressed = ([x, y, w, h]) => last && last.x >= x && last.y >= y && last.x <= x + w && last.y <= y + h
  for (const node of (document.querySelector('dialog[open]') ?? document).querySelectorAll(CONTROLS)) {
    if (node.closest('#pins') || !isShown(node)) continue
    let name = controlName(node)
    while (next.has(name)) name += "'"
    const { left, top, width: w, height: h } = node.getBoundingClientRect(),
      box = [left, top, w, h],
      old = guard.seen.get(name)
    const stayed = old && ((slid && !turned) || old.box.every((v, k) => abs(v - box[k]) < 3))
    next.set(name, { ...(old ?? { since: now, wait }), box, moved: stayed ? old.moved : now })
  }
  const dialog = Boolean(document.querySelector('dialog[open]')),
    gone = [...guard.seen].some(([name, { box, moved }]) => pressed(box) && next.get(name)?.moved !== moved)
  if ((guard.dialog && !dialog) || gone) guard.bared = now
  guard.dialog = dialog
  guard.seen = next
  if (turned) return // what was in view before it counts
  const answers = document.querySelector('dialog[open] .answers'),
    body = answers?.closest('#worksBody, #projectBody'),
    list = body?.getBoundingClientRect(),
    box = answers?.getBoundingClientRect(),
    middle = box && (box.top + box.bottom) / 2
  if (!answers || !(middle > list.top && middle < list.bottom)) {
    guard.answers = null
    return
  }
  const name = controlName(answers.parentElement),
    same = guard.answers?.name === name && body.scrollTop === guard.answers.kept
  guard.answers = {
    name,
    top: same ? guard.answers.top : body.scrollTop,
    kept: same ? guard.answers.kept : null,
  }
}
// The question that was in view stays so when the screen gets another size, or its answers, if there is no
// room for all of it; when there is room again, what was read is back where it was. A field that is typed
// in keeps its place.
function keepQuestion() {
  guard.size = sceneSize()
  const answers = guard.answers && document.querySelector('dialog[open] .answers')
  if (!answers || controlName(answers.parentElement) !== guard.answers.name) return
  if (document.activeElement.matches('textarea, input:not([readonly])')) return
  const body = answers.closest('#worksBody, #projectBody')
  body.scrollTop = guard.answers.top
  for (const node of [answers.parentElement, answers]) node.scrollIntoView({ block: 'nearest' })
  guard.answers.kept = body.scrollTop
}
// The scene was changed under the finger by the page itself: it is looked at first, too.
function sceneChanged() {
  guard.bared = performance.now()
}
function judgePress(e) {
  const now = performance.now(),
    { last } = guard,
    near = last !== null && Math.hypot(e.clientX - last.x, e.clientY - last.y) <= REACH
  guard.last = { x: e.clientX, y: e.clientY, at: now, made: e.timeStamp }
  guard.calm = !last || e.timeStamp - last.made >= READ
  // Every press of a finger that goes on tapping belongs to the one that made the change.
  guard.sceneEarly =
    near && now - last.at < STILL && now - guard.bared < READ && (last.at <= guard.bared || guard.sceneEarly)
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
  const known = guard.seen.get(controlName(node)) ?? name?.[1] ?? { since: now, moved: now, wait: READ }
  const under = near && last.at <= known.moved, // it came under the finger with the last press
    age = now - (under ? known.moved : known.since),
    // The arrows beside what was put down let a second tap through to the scene at first (drawDock).
    wait = node.closest('#nudge') ? 0 : under ? READ : known.wait
  const ok = node.matches(FINAL)
    ? guard.calm && e.timeStamp - known.moved >= READ
    : age >= LONGEST || (age >= wait && now - guard.refused >= (near ? STILL : 0))
  if (!ok) refuse(node, now, max(wait - age, near ? STILL : 0))
  guard.press = { name: controlName(node), ok }
  if (ok && !node.disabled) showPress(node)
}
// The control is pale until it answers.
function refuse(node, now, wait) {
  guard.refused = now
  node.classList.add('notyet')
  const end = () => {
    const left = node.matches(FINAL) && guard.last ? guard.last.made + READ - performance.now() : 0
    if (left > 0) setTimeout(end, left)
    else node.classList.remove('notyet')
  }
  setTimeout(end, wait)
}
// ---- What takes something away, or gives it to others, is asked first, one question at a time. The
// answers stand on one line. The one that does it is narrow and at the end away from the press that asked. So
// a finger that goes on pressing at one place never does it, however slowly. What was deleted can be brought
// back besides (gone, in studio.js). What the shelf was asked for cannot: such an answer is `final` (judgePress).
const farEnd = () => (guard.last?.x > innerWidth / 2 ? 'left' : 'right')
function question({ text = '', yes, run, kind = 'danger', final = false, no = 'やめておく', stay, end = farEnd() }) {
  const stays = el('button', { text: no, onclick: stay, className: 'stay' }),
    does = el('button', { text: yes, onclick: run, className: kind, ...(final && { 'data-final': '' }) })
  const answers = el('div', { className: 'answers' }, ...(end === 'left' ? [does, stays] : [stays, does]))
  return el('div', { className: 'sure' }, text ? el('p', { text }) : null, answers)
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
  // While a finger slides a list, the browser tells of another one that comes down by `touchstart` alone. Every
  // other touch is told of here too, after its `pointerdown` and with the same time: that changes nothing.
  addEventListener('touchstart', (e) => guard.last && (guard.last.made = e.timeStamp), { capture: true, passive: true })
  for (const kind of ['pointerup', 'pointercancel']) addEventListener(kind, endPress, true)
  addEventListener(
    'click',
    (e) => {
      if (!e.isTrusted) return
      const { press } = guard
      guard.press = null
      const node = e.target.closest?.(CONTROLS)
      // Without a press on a control before it: a key, or a screen reader. Or a finger that came down beside the
      // control, or on it before another finger did elsewhere: then the click has a count.
      const early = !press && e.detail > 0 && !guard.calm && node?.matches(FINAL)
      if (early) refuse(node, performance.now(), READ)
      if (early || (node && press && (!press.ok || press.name !== controlName(node)))) {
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
