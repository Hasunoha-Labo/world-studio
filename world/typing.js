// Typing on a small screen. The keyboard of a phone held sideways leaves a strip of the page, or
// nothing at all. In that strip stand the field that is typed in, its name, and what the page
// answered; the rest of the dialog is back as soon as the keyboard is gone.
const STRIP = 220 // px: the page is a strip when no more than this is left of its height
function fitTyping() {
  const { height, offsetTop } = visualViewport,
    field = document.activeElement,
    typing = field.matches('#works :is(input[type="text"]:not([readonly]), input[type="password"])') && height <= STRIP
  $('works').style.setProperty('--seen-top', offsetTop + 'px')
  $('works').style.setProperty('--seen-height', height + 'px')
  const before = document.querySelector('#works .field.typed input')
  for (const label of document.querySelectorAll('#works .field')) label.classList.toggle('typed', label.contains(field))
  const was = $('works').classList.contains('typing')
  $('works').classList.toggle('typing', typing)
  // The whole dialog is back: at the words that were typed.
  if (was && !typing) before?.scrollIntoView({ block: 'nearest' })
  if (!typing) return
  // What is in a field that cannot be seen is marked as a whole: typing then replaces it, and does
  // not go into the middle of words nobody sees.
  const { top, bottom } = field.getBoundingClientRect()
  if ((top < offsetTop - 1 || bottom > offsetTop + height + 1) && !field.dataset.typed) field.select()
}
function wireTyping() {
  for (const kind of ['resize', 'scroll']) visualViewport.addEventListener(kind, fitTyping)
  $('works').addEventListener('focusin', (e) => {
    delete e.target.dataset.typed
    fitTyping()
  })
  $('works').addEventListener('focusout', () => requestAnimationFrame(fitTyping))
  $('works').addEventListener('input', (e) => {
    e.target.dataset.typed = 'yes'
  })
}
