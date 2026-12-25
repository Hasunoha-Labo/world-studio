// The look-through of the shelf by whoever holds the admin key (site/README.md): `?v=patrol`. Nothing on
// the page leads here. Looking asks for no key, since everybody may read what is on the shelf; taking down does.
//
// The key is asked for at each work and is in its field and in the one request, nowhere else: not in a
// variable that stays, not on the device. The password app of the phone keeps it. The field stands in no
// form: a form that is sent by itself would put the key into the address.

const PATROL_KEY = 'goccha.patrol.1' // on the device: when the newest work that was looked at was posted
const PATROL_OLD = 3600000 // ms: a phone keeps a page for days; after this it asks for the list anew
let patrol = null // the list as it was asked for: { at, seen, works, next, loading, problem, top }

function seenUntil() {
  const seen = Number(store?.getItem(PATROL_KEY))
  return Number.isSafeInteger(seen) ? seen : 0
}
async function loadPatrol() {
  patrol ??= { at: Date.now(), seen: seenUntil(), works: [], next: null, top: 0 }
  const asked = patrol
  if (asked.loading) return
  asked.loading = true
  asked.problem = null
  const answer = await shelfList(asked.next, rowSource)
  asked.loading = false
  asked.loaded ||= !answer.problem
  if (answer.problem) asked.problem = answer
  else {
    asked.works.push(...answer.works)
    asked.next = answer.next
  }
  if (patrol === asked && onScreen()?.name === 'patrol') showWorks('patrol')
}
const writtenLines = ({ work, created }) => [
  work.author + ' さん・' + (ROOM_MEASURES ? savingUseWord(savingWorkUse(work)) : USE_WORDS[work.use]),
  new Date(created).toLocaleString('ja-JP', { month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' }),
]
function patrolCard(source) {
  const { work } = source
  const open = () => {
    patrol.top = $('worksBody').scrollTop
    showWorks('patrolWork', { source })
  }
  const [who, date] = writtenLines(source)
  return el(
    'button',
    { className: 'card', onclick: open },
    planOf(work),
    el(
      'span',
      {},
      el('strong', { text: work.title }),
      el('span', { text: who }),
      work.note ? el('span', { text: work.note, className: 'said' }) : null,
      el('span', { text: date }),
    ),
  )
}
function patrolView() {
  const title = '見回り'
  if (!shelfHere) return { title, body: [line(SHELF_WORDS.nowhere, 'hint')] }
  if (!patrol) loadPatrol()
  const { works, next, seen, loading, loaded, problem } = patrol
  const isNew = works.filter((source) => source.created > seen),
    others = works.slice(isNew.length)
  // Whether every new work is in the list: otherwise the ones that are not loaded would count as looked at.
  const whole = loaded && (others.length > 0 || next === null)
  const more = () => {
    loadPatrol()
    showWorks('patrol')
  }
  return {
    title,
    say: problem ? { text: shelfWords(problem) } : undefined,
    body: [
      whole && !isNew.length ? line('新しい作品はありません。') : null,
      ...isNew.map(patrolCard),
      whole && isNew.length && store ? action('ここまで見た', () => seenAll(isNew[0].created), 'main') : null,
      others.length ? line('前に見た作品', 'hint') : null,
      ...others.map(patrolCard),
      loading ? line('読みこんでいます…', 'hint') : null,
      problem ? action('もう一度ためす', more) : null,
      next && !problem && !loading ? action('もっと見る', more) : null,
    ],
  }
}
function seenAll(created) {
  try {
    store.setItem(PATROL_KEY, created)
  } catch {
    sayWorks({ text: 'この端末がいっぱいで、どこまで見たかを残せませんでした。' })
    return
  }
  patrol.seen = created
  showWorks('patrol')
  $('worksBody').scrollTop = 0
}
// Back to the place in the list that a work was opened from.
function backToPatrol() {
  showWorks('patrol')
  $('worksBody').scrollTop = patrol.top
}
function patrolWorkView(v) {
  const { source, confirm, busy, problem } = v,
    { work, parentTitle } = source
  const ask = (more) => showWorks('patrolWork', { source, ...more })
  const field = el('input', {
    type: 'password',
    'data-secret': 'sight',
    autocomplete: 'current-password',
    enterKeyHint: 'done',
    // It only puts the keyboard away: what takes the work down is the answer to the question.
    onkeydown: (e) => {
      if (enterKey(e)) e.target.blur()
    },
  })
  return {
    title: work.title,
    say: busy ? { text: 'おろしています…', kind: 'hint' } : { text: problem ?? '' },
    back: backToPatrol,
    body: [
      el(
        'div',
        { className: 'about' },
        planOf(work, { unit: 16 }),
        el(
          'div',
          {},
          ...writtenLines(source).map((text) => line(text)),
          parentTitle ? line('「' + parentTitle + '」をもとに作られました') : null,
        ),
      ),
      work.note ? line(work.note, 'note') : null,
      confirm || busy ? null : action('棚からおろす', () => ask({ confirm: true }), 'danger'),
      confirm ? el('label', { className: 'field' }, el('span', { text: '鍵' }), field) : null,
      confirm
        ? question({
            text: '「' + work.title + '」（' + work.author + ' さん）を棚からおろす？ もどせるのは、オーナーだけです。',
            yes: 'おろす',
            run: () => takeDown(v, field),
            final: true,
            stay: () => ask(),
            end: v.end,
          })
        : null,
    ],
  }
}
// Takes the key out of its field and asks the shelf with it: null when there is none. It is no `async` function,
// which would keep the key until the answer comes.
function askDown(id, field) {
  const key = field.value.trim()
  field.value = ''
  if (!key) return null
  // Another character cannot go into a header, and no key has one: the browser would refuse to send it, which
  // reads like a lost connection. Not asked with a regular expression: the browser keeps the last text that one
  // was tried on (`RegExp.input`).
  return [...key].every((c) => c >= ' ' && c <= '~')
    ? shelfCall('DELETE', '/' + encodeURIComponent(id), { key })
    : { problem: 'key' }
}
async function takeDown({ source, end }, field) {
  const { id, work } = source,
    name = '「' + work.title + '」',
    asked = askDown(id, field)
  if (!asked) {
    sayWorks({ text: '鍵を入れてから、もう一度おしてください。' })
    return
  }
  showWorks('patrolWork', { source, busy: true })
  const view = shown
  const answer = await asked
  // Asked for again after an answer that was lost, or taken down by its author meanwhile.
  const gone = answer.problem === 'missing'
  if (answer.problem && !gone) {
    const text = answer.problem === 'key' ? '鍵がちがいます。' : shelfWords(answer)
    if (onScreen() === view) showWorks('patrolWork', { source, confirm: true, problem: text, end })
    else aside(name + '：' + text)
    return
  }
  if (patrol) patrol.works = patrol.works.filter((other) => other.id !== id)
  if (onScreen() === view) backToPatrol()
  else if (onScreen()?.name === 'patrol') redraw(onScreen())
  aside(name + (gone ? 'は、もう棚にありません。' : 'をおろしました。'), 'good')
}
function setupPatrol() {
  // The list is all there is on this page: behind it lies the map, where no button leads back to it. So nothing
  // closes it, and what the phone closes by itself (its gesture for "back") comes to the list again.
  $('worksClose').hidden = true
  $('works').addEventListener('close', backToPatrol)
  document.addEventListener('visibilitychange', () => {
    if (document.hidden || !patrol || Date.now() - patrol.at < PATROL_OLD) return
    patrol = null
    if (onScreen()?.name === 'patrol') showWorks('patrol')
  })
  showWorks('patrol')
}
