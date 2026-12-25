// Text in a dialog can be made larger with two fingers, up to twice its size. The page itself is
// never zoomed: only the lines of the dialog grow, and break anew in its width. A dialog that is
// closed is as large as before when it opens again.
const LARGEST = 2
let textSize = 1
function sizeText(size) {
  textSize = clamp(size, 1, LARGEST)
  for (const id of ['works', 'project']) $(id).style.setProperty('--text', textSize)
}
// Opens a dialog, its text as large as it always is at first.
function openDialog(dialog) {
  sizeText(1)
  openSheet('')
  dialog.showModal()
  // Without this the browser goes to the first button, the one that closes it, and rings it as if it
  // had been chosen. From here the Tab key leads to that button all the same.
  dialog.focus()
  request() // what is said behind it cannot be read now (tellUntold)
}
function wireReading() {
  for (const [dialog, list] of [
    [$('works'), $('worksBody')],
    [$('project'), $('projectBody')],
  ]) {
    let from = null // { apart, size }: the two fingers as they came down, and the size of the text then
    const spread = ([a, b]) => Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)
    dialog.addEventListener('touchstart', ({ touches }) => {
      from = touches.length === 2 ? { apart: max(spread(touches), 20), size: textSize } : null
    })
    dialog.addEventListener(
      'touchmove',
      (e) => {
        if (!from || e.touches.length !== 2) return
        e.preventDefault()
        // What was between the fingers stays there.
        const [a, b] = e.touches,
          middle = (a.clientY + b.clientY) / 2 - list.getBoundingClientRect().top,
          was = textSize,
          at = list.scrollTop + middle
        sizeText((from.size * spread(e.touches)) / from.apart)
        list.scrollTop = (at * textSize) / was - middle
      },
      { passive: false },
    )
  }
}

// ---- The page itself stays at its size.
function keepPageSize() {
  // An enlarged page could not be made smaller again: two fingers do not do it, and loading the page
  // anew does not. So it goes back by itself when the finger has gone, once for each touch: Safari does
  // so when the size it is at has been the smallest one allowed, and then no longer is.
  const meta = document.querySelector('meta[name="viewport"]'),
    usual = meta.content
  let fresh = true,
    timer = 0
  const mend = () => {
    clearTimeout(timer)
    timer = setTimeout(() => {
      const { scale } = visualViewport
      if (!fresh || scale < 1.01 || document.activeElement.matches('textarea, input:not([readonly])')) return
      fresh = false
      const size = scale * 1.01
      meta.content = `width=device-width,initial-scale=${size},minimum-scale=${size},maximum-scale=${size}`
      setTimeout(() => (meta.content = usual), 60)
    }, 400)
  }
  // It should not come to that. Two quick taps make iOS Safari enlarge the page wherever nothing answers
  // a click: on a button that is switched off, a sentence, a picture. Only where something does it reads
  // `touch-action`, which forbids it (viewer.css). With this the whole page answers clicks.
  document.body.addEventListener('click', mend)
  addEventListener('touchstart', () => (fresh = true), { capture: true, passive: true })
  for (const kind of ['touchend', 'touchcancel', 'focusout']) addEventListener(kind, mend, true)
  visualViewport.addEventListener('resize', mend)
}
