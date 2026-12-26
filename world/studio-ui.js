// The works dialog and what goes with it. Titles, names and notes are written by other visitors:
// every element here is built with createElement, and text only ever goes in as text.

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag)
  for (const [name, value] of Object.entries(props)) {
    if (name === 'text') node.textContent = value
    else if (name in node) node[name] = value
    else node.setAttribute(name, value)
  }
  node.append(...children.filter(Boolean))
  return node
}
const line = (text, className = '') => el('p', { text, className })
const action = (text, onclick, className = '') => el('button', { text, onclick, className })
// The drawing of a part, as its button in the building palette shows it.
const partIconOf = (o) =>
  $('parts')
    .querySelector('[data-part="' + o + '"] svg')
    .cloneNode(true)
const clock = (ms) => floor(ms / 60000) + '分' + (floor(ms / 1000) % 60) + '秒'
// The key a keyboard calls "done" or "send", pressed to do that. While a word is being chosen the
// same key chooses the word: some browsers report that press after the choosing has ended, as key 229.
const enterKey = (e) => e.key === 'Enter' && !e.isComposing && e.keyCode !== 229

// ---- A work seen from above, and the walks recorded on it.
function drawPlan(canvas, rows, { unit = 8, edge = 0, plays = [] } = {}) {
  canvas.width = (rows[0].length + 2 * edge) * unit
  canvas.height = (rows.length + 2 * edge) * unit
  const c = canvas.getContext('2d')
  c.fillStyle = '#a9cf8c'
  c.fillRect(0, 0, canvas.width, canvas.height)
  rows.forEach((row, r) =>
    [...row].forEach((ch, k) => {
      const box = (color, x0 = 0, z0 = 0, x1 = 1, z1 = 1) => {
        c.fillStyle = color
        c.fillRect((k + edge + x0) * unit, (r + edge + z0) * unit, (x1 - x0) * unit, (z1 - z0) * unit)
      }
      if (ch === '_') return
      box('#d99a62')
      if (ch === '#' || ch === 'w') box('#65412c')
      if (ch === 'w') box('#ffc750', 0.15, 0.35, 0.85, 0.65)
      if (ch === 'd') box('#f6e3b8')
      if (ch === 'b') {
        box('#fff5ce', 0.12, 0.06, 0.88, 0.94)
        box('#23807b', 0.12, 0.4, 0.88, 0.94)
      }
      if (ch === 'c' || ch === 't') {
        const inset = ch === 'c' ? 0 : 0.14
        box('#8b5a35', inset, 0.14, 1 - inset, 0.86)
        box('#e9b877', inset + 0.07, 0.21, 0.93 - inset, 0.79)
      }
      if (ch === 'f') {
        box('#655950', 0.05, 0.05, 0.95, 0.95)
        box('#ff6525', 0.28, 0.28, 0.72, 0.72)
        box('#ffbb31', 0.4, 0.4, 0.6, 0.6)
      }
      if (ch === 'r') {
        box('#ae4730', 0.03, 0, 0.97, 1)
        box('#ffc557', 0.12, 0, 0.2, 1)
        box('#ffc557', 0.8, 0, 0.88, 1)
      }
    }),
  )
  const at = (col, row) => [(col + edge + 0.5) * unit, (row + edge + 0.5) * unit]
  const stroke2 = (width, color) => {
    c.lineWidth = width * unit
    c.strokeStyle = color
    c.stroke()
  }
  c.lineJoin = c.lineCap = 'round'
  for (const play of plays) {
    c.beginPath()
    for (const [col, row] of play.path) c.lineTo(...at(col, row))
    stroke2(0.34, '#ffffffaa')
    stroke2(0.16, '#104446cc')
  }
  for (const play of plays) {
    // Where the walk ended: a dot when every goal was found, a square where the visitor gave up.
    const [x, z] = at(...play.path.at(-1)),
      half = unit * 0.3
    c.beginPath()
    if (play.cleared) c.arc(x, z, half, 0, 2 * PI)
    else c.rect(x - half, z - half, 2 * half, 2 * half)
    c.fillStyle = play.cleared ? '#104446' : '#f08a24'
    c.fill()
    stroke2(0.08, '#fff')
    // A cross where a tap led nowhere.
    for (const [col, row] of play.misses) {
      const [u, v] = at(col, row)
      c.beginPath()
      c.moveTo(u - half, v - half)
      c.lineTo(u + half, v + half)
      c.moveTo(u + half, v - half)
      c.lineTo(u - half, v + half)
      stroke2(0.2, '#fff')
      stroke2(0.11, '#d8431c')
    }
  }
}
const planOf = (work, options) => {
  const canvas = el('canvas', { className: 'plan' })
  if (ROOM_MEASURES) savingDrawPlan(canvas, work, options)
  else drawPlan(canvas, work.rows, options)
  return canvas
}
// A work with the walks on it, and as much ground around it as the walks used.
function walksOf(work, plays) {
  const [w, h] = ROOM_MEASURES ? savingBuildingSize(work.building) : [work.rows[0].length, work.rows.length]
  const edge = plays
    .flatMap((p) => [...p.path, ...p.misses])
    .reduce((far, [col, row]) => max(far, -col, -row, col - w + 1, row - h + 1), 2)
  return planOf(work, { unit: 20, edge: min(edge, STAGE_EDGE), plays })
}

// ---- The dialog shows one view at a time. A view is { title, back, body }.
let shown = null
// The view the visitor sees now. A dialog says that it was closed a moment after it was, and an
// answer from the shelf can come in between: it must not open the dialog again.
const onScreen = () => ($('works').open ? shown : null)
// Which screen a view is: drawn again with something added, it is still that screen.
const screenOf = (v) => [v?.name, v?.tab ?? 'mine', v?.source?.kept ?? v?.source?.id ?? null]
// What the page says in answer to the visitor stands at the foot of the dialog, below everything that
// scrolls: it is read without scrolling, and no button moves when it comes. The room it took stays
// its own until another screen is shown, so none moves when it goes either.
// A screen with something to fill in has room for one line from the start: it says something there
// each time what was filled in is not right, and the button that was pressed is not cut off by it.
const ONE_LINE = '38px'
function sayWorks({ text, kind = 'problem', answer } = { text: '' }) {
  const foot = $('worksSay')
  if (answer) text = afterAnswer(foot.textContent, text)
  foot.style.minHeight = foot.offsetHeight + 'px'
  foot.className = kind
  foot.setAttribute('role', kind === 'problem' ? 'alert' : 'status')
  foot.textContent = text
}
// What is typed into a field with `data-secret` is not for the next person at this device. Its value says how long
// it may stay: 'screen', while the visitor is on the screen that asks for it (the pass phrase hangs on the wall, and
// they go to the photo of it and back); 'sight', only while they also look at the page (the admin key).
// A field that has left the page is still held by what was made for it (the answers of its question, a press that
// is remembered), so it is emptied before it goes.
function forgetSecrets(fields = '[data-secret]') {
  for (const field of $('works').querySelectorAll(fields)) field.value = ''
}
const outOfSight = () => forgetSecrets('[data-secret="sight"]')
function showWorks(name, more = {}) {
  const before = screenOf(shown),
    top = $('worksBody').scrollTop
  shown = { ...more, name }
  shown.end ??= farEnd() // of a question on it, which stays there when it is drawn again
  const { title, back = null, body, say } = VIEWS[name](shown)
  $('worksTitle').textContent = title
  $('worksBack').hidden = !back
  $('worksBack').onclick = back
  forgetSecrets()
  $('worksBody').replaceChildren(...body.filter(Boolean))
  if (!$('works').open) openDialog($('works'))
  // The same screen stays where the visitor was reading; another one starts at its top.
  const same = screenOf(shown).every((part, k) => part === before[k])
  if (!same) $('worksSay').replaceChildren()
  if (!same) $('worksSay').style.minHeight = say ? ONE_LINE : ''
  sayWorks(say && { ...say, answer: shown.answer })
  $('worksBody').scrollTop = same ? top : 0
  $('worksBody').querySelector('.sure')?.scrollIntoView({ block: 'nearest' })
}
// ---- What happens later than a press (an answer, a word from another page) opens, closes and changes no
// screen: by then the visitor may be anywhere, and in the middle of something. Only the screen that has been
// waiting for that very answer since the press goes on to what came of it. A screen that shows what has changed
// is drawn again as it stands, where it was read, with the same control in focus.
function redraw(v) {
  const body = $('worksBody'),
    { scrollTop } = body,
    { textContent, className } = $('worksSay'),
    focused = body.contains(document.activeElement) && document.activeElement
  showWorks(v.name, v)
  body.scrollTop = scrollTop
  // What was answered stays; that something is still going on is said for as long as it is (detailView).
  if (!$('worksSay').textContent && className !== 'hint') sayWorks({ text: textContent, kind: className })
  const same = (node) => node.textContent === focused.textContent && node.value === focused.value
  if (focused) [...body.querySelectorAll('button, input')].find(same)?.focus({ preventScroll: true })
}
// Says what came of something that the visitor has gone on from, wherever they are now.
function aside(text, kind = 'problem') {
  if (onScreen()) sayWorks({ text, kind, answer: true })
  else if ($('project').open) $('error').textContent = afterAnswer($('error').textContent, text)
  else tellLater(text)
}
// One answer does not take the place of another that still stands on its line: it is said behind it.
let answered = ''
function afterAnswer(there, text) {
  if (there && there === answered) text = there.includes(text) ? there : there + text
  return (answered = text)
}
// The line for it beside the scene may be taken by what the page says to a press, or covered: by a list, a dialog
// or the map as it was. Then it waits. Once it is there it stays for as long as it takes to read, whatever is
// pressed meanwhile, and goes with the next press. Outside the editor the line is there for this alone.
let untold = '',
  toldSince = Infinity // since when it can be read
const waited = () => (toldSince < Infinity ? untold : '')
function tellLater(text) {
  const before = untold
  if (text.includes(untold)) untold = text
  else if (!untold.includes(text)) untold = untold.replace(/。?$/, '。') + text
  if (untold !== before) toldSince = Infinity // with more on it, it takes its time to be read anew
  notifyEdit('') // what was said before it has been there to be read
}
function tellUntold() {
  const free = Boolean(untold) && !message && !original && !document.querySelector('dialog[open]')
  document.querySelector('main').classList.toggle('told', free && !editing)
  const { display, visibility } = free ? getComputedStyle($('notice')) : {}
  toldSince = display !== 'none' && visibility === 'visible' ? min(toldSince, performance.now()) : Infinity
  if (waited() && !editing) writeSentence(untold)
}
// A press lets go of what has been read. One in a dialog is not about the line behind it.
function heedTold() {
  if (document.querySelector('dialog[open]')) toldSince = Infinity
  if (performance.now() - toldSince < READ) return
  untold = ''
  toldSince = Infinity
  request()
}
// `kept` changed under the screen (another page of the studio, or an answer from the shelf).
function refreshWorks() {
  const v = onScreen(),
    item = v?.source?.kept
  if (v?.name === 'list' && screenOf(v)[1] === 'mine') redraw(v)
  if (!item || !['detail', 'post'].includes(v.name)) return
  // A question that was asked about a work that stands otherwise by now is not the question any more.
  if (v.name === 'detail')
    redraw({ ...v, confirm: kept.includes(item) && v.about === standing(item) ? v.confirm : null })
  // What was typed stays.
  else if (asking.has(item)) return
  else if (item.id && kept.includes(item)) sayWorks({ text: postWords({ item, problem: 'there' }), kind: 'good' })
  if (!kept.includes(item)) sayWorks({ text: SHELF_WORDS.gone })
}
// Kept works the shelf is being asked about, each with what the page says meanwhile, and what became
// of one whose work was not on screen when the answer came. The answer itself is kept with the work
// at once, whatever the visitor is doing by then; only the telling waits for the work to be looked at.
const asking = new Map()
const news = new Map()
function tell(item, told) {
  const v = onScreen()
  if (v?.source?.kept === item && ['detail', 'post'].includes(v.name)) {
    showWorks('detail', { source: v.source, ...told, answer: true })
    // Deleted on another page meanwhile.
    if (!kept.includes(item))
      sayWorks({ text: [...new Set([SHELF_WORDS.gone, told.message ?? told.problem])].join('') })
    return
  }
  if (kept.includes(item)) news.set(item, told)
  refreshWorks()
  // That it was done can be seen at the work. That it was not is said now: it may never be looked at again.
  if (told.problem) aside('「' + item.work.title + '」：' + told.problem)
}
function closeWorks() {
  forgetSecrets() // at once: that it was closed is heard of a moment later
  if ($('works').open) $('works').close()
}
function openWorks() {
  if (stroke || playing) return
  stop()
  if (placing) cancelPlacing()
  readKept()
  showWorks('list')
}
function cancelPlacing() {
  stopPlacing()
  choosePart(0)
}
const card = (source, onclick) =>
  el(
    'button',
    { className: 'card', onclick },
    planOf(source.work),
    el(
      'span',
      {},
      el('strong', { text: source.work.title }),
      el('span', {
        text:
          source.work.author +
          ' さん・' +
          (ROOM_MEASURES ? savingUseWord(savingWorkUse(source.work)) : USE_WORDS[source.work.use]),
      }),
      source.kept?.id && source.played === null
        ? el('span', {
            text: source.kept.back ? '消したあとで棚に出たので、もどってきました' : '棚に出してあります',
            className: 'tag',
          })
        : null,
    ),
  )

function listView(v) {
  const tab = v.tab ?? 'mine'
  const tabButton = (text, name) =>
    el('button', { text, 'aria-pressed': String(tab === name), onclick: () => showWorks('list', { tab: name }) })
  const tabs = el('div', { className: 'tabs' }, tabButton('じぶんの作品', 'mine'), tabButton('みんなの棚', 'shelf'))
  const text = tab === 'mine' ? v.message : v.problem && shelfWords(v)
  return {
    title: '作品',
    body: [tabs, ...(tab === 'mine' ? mineList() : shelfCards(v))],
    say: text ? { text } : undefined,
  }
}
// A work that was deleted, where it was: a press brings it back.
function goneCard(item) {
  const node = card(keptSource(item), () => {
    const back = bringBack(item)
    showWorks('list', back ? {} : { message: KEEP_WORDS.full })
  })
  node.classList.add('gone')
  node.lastElementChild.querySelector('.tag')?.remove()
  node.lastElementChild.append(el('span', { text: 'もどす', className: 'tag' }))
  return node
}
function mineList() {
  const cards = listed().map((item) =>
    gone.has(item) ? goneCard(item) : card(keptSource(item), () => showWorks('detail', { source: keptSource(item) })),
  )
  return [
    editing ? action('＋ いまの建物を作品にする', makeWork, 'main') : null,
    store ? null : line('このブラウザでは、作品を残しておけません。閉じる前に「ファイルに保存」をしてね。', 'hint'),
    ...cards,
    store && (strange.length || leftNames().some((name) => name.startsWith('goccha.works.')))
      ? line(
          'この端末には、いまの画面では開けない作品が残っています。消えてはいません。' +
            (editing ? named('menu', '保存・読みこみ') + 'から、ファイルに取り出せます。' : ''),
          'hint',
        )
      : null,
    cards.length
      ? null
      : line(
          'まだ作品がありません。' +
            (editing
              ? named('tools', '建物') + 'で建物をつくったら、「いまの建物を作品にする」をおしてね。'
              : '「' + $('studio').textContent + '」で建物をつくると、作品にできます。'),
          'hint',
        ),
    action('ファイルから読む', () => $('workFile').click()),
  ]
}
function shelfCards(v) {
  if (!shelfHere) return [line(SHELF_WORDS.nowhere, 'hint')]
  if (!v.works) loadShelf(v)
  const more = () => {
    v.loading = false
    loadShelf(v, true)
  }
  return [
    // Asked for again, as a link to it would get it: it may have been taken down since.
    ...(v.works ?? []).map((source) => card(source, () => openLinked(source.id, 'shelf'))),
    v.works && !v.works.length && !v.problem ? line('棚には、まだ作品がありません。', 'hint') : null,
    v.problem ? action('もう一度ためす', more) : null,
    !v.works && !v.problem ? line('読みこんでいます…', 'hint') : null,
    v.next && !v.problem ? action('もっと見る', more) : null,
  ]
}
async function loadShelf(v, again = false) {
  if (v.loading) return
  v.loading = true
  const answer = await shelfList(again ? v.next : null)
  if (onScreen() !== v) return
  showWorks('list', {
    ...v,
    loading: false,
    problem: answer.problem ?? null,
    goals: [],
    works: answer.problem ? (v.works ?? []) : [...(v.works ?? []), ...answer.works],
    next: answer.problem ? v.next : answer.next,
  })
}

// ---- Making a work of the building in view.
const BUILDING_WORDS = {
  none: () => 'まだ建物がありません。' + named('tools', '建物') + 'でゆかやかべを置いてから、もう一度おしてね。',
  far: () => '作品にしたい建物を画面のまん中に映してから、もう一度おしてね。',
  large: () => '建物が大きすぎます。たても横も ' + LIMITS.size + ' マスまでにしてね。',
  ...(ROOM_MEASURES ? { bytes: () => BUILDING_FULL_MSG } : null),
}
const WORK_WORDS = {
  title: '題名を 1〜' + LIMITS.title + ' 文字で入れてね。',
  author: 'なまえを 1〜' + LIMITS.author + ' 文字で入れてね。',
  note: 'ひとことは ' + LIMITS.note + ' 文字までにしてね。',
  use: '何の建物かをえらんでね。',
  rows: 'この建物は作品にできませんでした。たても横も ' + LIMITS.size + ' マスまでの建物にしてね。',
  goals: 'さがすものを 1つから ' + LIMITS.goals + 'つ えらんでね。',
  other: 'うまく作品にできませんでした。もう一度ためしてね。',
}
const KEEP_WORDS = {
  many: 'この端末に残せる作品は ' + KEPT_WORKS + ' こまでです。いらない作品を消してから、もう一度ためしてね。',
  full: 'この端末がいっぱいで、残せませんでした。いらない作品を消してから、もう一度ためしてね。',
  shelf: 'この端末がいっぱいで、棚に出せません。いらない作品を消してから、もう一度ためしてね。',
  key: '棚には出ましたが、この端末がいっぱいで、このページを閉じると自分ではおろせなくなります。いらない作品を消すか、いま「棚からおろす」をおしてね。',
  play: 'この端末がいっぱいで、この記録は残せませんでした。',
}
function makeWork() {
  if (ROOM_MEASURES) {
    savingMakeWork()
    return
  }
  const made = buildingRows()
  const present = made.problem ? [] : [...GOALS].filter((g) => made.rows.some((row) => row.includes(g)))
  const message =
    BUILDING_WORDS[made.problem]?.() ??
    (present.length
      ? null
      : [...GOALS].map(goalWord).join('・') + 'のどれかを置くと、作品にできます。あそぶ人がそれをさがします。')
  if (message) {
    showWorks('list', { message })
    return
  }
  const { found } = reach(made.rows)
  showWorks('form', {
    rows: made.rows,
    present,
    found,
    origin: originOf(made),
    title: '',
    author: kept[0]?.work.author ?? '',
    use: USES[0],
    note: '',
    goals: present.filter((g) => found.has(g)).slice(0, LIMITS.goals),
  })
}
// Help, and no more than that: everything can be typed and sent with the phone as it is held.
const sidewaysHelp = () => line('スマホを縦に持つと、文字を入れる所がもっと広く見えます。', 'hint sideways')
function formView(v) {
  // What was wrong is being put right: the sentence about it goes.
  const heard = () => {
    v.problem = null
    sayWorks()
  }
  const field = (label, control, hint) =>
    el('label', { className: 'field' }, el('span', { text: label }), control, hint ? el('small', { text: hint }) : null)
  const input = (name) =>
    el('input', {
      type: 'text',
      value: v[name],
      // Nothing is offered to fill these in: what a browser knows about its owner is a real name.
      // Safari offers its contact card to any field it takes for a name, and leaves search fields alone.
      name: 'search-' + name,
      autocomplete: 'off',
      enterKeyHint: 'done',
      oninput: (e) => {
        v[name] = e.target.value
        heard()
      },
      // The key the keyboard calls "done" puts the keyboard away.
      onkeydown: (e) => {
        if (enterKey(e)) e.target.blur()
      },
    })
  const useList = ROOM_MEASURES ? savingUses() : USES
  const uses = el(
    'select',
    {
      onchange: (e) => {
        v.use = e.target.value
        heard()
      },
    },
    ...useList.map((use) =>
      el('option', { value: use, text: ROOM_MEASURES ? savingUseWord(use) : USE_WORDS[use], selected: use === v.use }),
    ),
  )
  const toggle = (g) => {
    const on = v.goals.includes(g)
    if (!on && v.goals.length >= LIMITS.goals) v.problem = WORK_WORDS.goals
    else {
      v.goals = v.present.filter((p) => (p === g ? !on : v.goals.includes(p)))
      v.problem = null
    }
    showWorks('form', v)
  }
  return {
    title: '作品にする',
    say: { text: v.problem ?? '' },
    back: () => showWorks('list'),
    body: [
      planOf(ROOM_MEASURES ? { version: 2, building: v.building } : { rows: v.rows }, { unit: 16 }),
      v.origin ? line('「' + v.origin.title + '」をもとにした作品として残ります。', 'hint') : null,
      sidewaysHelp(),
      field('題名', input('title'), LIMITS.title + ' 文字まで'),
      field('なまえ', input('author'), 'ニックネームで。本当の名前は書かないでね。' + LIMITS.author + ' 文字まで'),
      field('何の建物？', uses),
      field('ひとこと', input('note'), '書かなくてもいいよ。' + LIMITS.note + ' 文字まで'),
      el(
        'div',
        { className: 'field' },
        el('span', { text: 'あそぶ人がさがすもの（' + LIMITS.goals + 'つまで）' }),
        el(
          'div',
          { className: 'chips' },
          ...v.present.map((g) =>
            el(
              'button',
              { 'aria-pressed': String(v.goals.includes(g)), onclick: () => toggle(g) },
              ROOM_MEASURES ? furnGoalIcon(g) : partIconOf(legend[g]),
              goalWord(g),
              v.found.has(g) ? null : el('small', { text: 'まだ行けない' }),
            ),
          ),
        ),
      ),
      action(store ? 'この端末に残す' : '作品にする', () => saveForm(v), 'main'),
    ],
  }
}
function saveForm(v) {
  if (ROOM_MEASURES) return savingSaveForm(v)
  const fail = (problem) => showWorks('form', { ...v, problem })
  const draw = (parent) =>
    parseWork({
      format: 'goccha.building',
      version: 1,
      title: v.title,
      author: v.author,
      use: v.use,
      note: v.note,
      rows: v.rows,
      goals: v.goals,
      parent,
    })
  let parsed = draw(v.origin?.id ?? null)
  // An origin that is not on the shelf has no id to name; its title is still kept with the work.
  if (parsed.error === 'parent') parsed = draw(null)
  if (parsed.error) return fail(WORK_WORDS[parsed.error] ?? WORK_WORDS.other)
  const lost = unreachable(parsed.work)
  if (lost.length)
    return fail(goalWords(lost) + 'まで歩いて行けないよ。入口を付けるか、通り道を空けてから、もう一度ためしてね。')
  const { item, problem } = keepWork(parsed.work, v.origin?.title ?? null)
  if (problem) return fail(KEEP_WORDS[problem])
  return showWorks('detail', {
    source: keptSource(item),
    message: store
      ? 'この端末に残しました。あそんで、たしかめてみよう。'
      : '作品ができました。このページを閉じると消えるので、「ファイルに保存」もしてね。',
  })
}

// ---- One work.
function detailView(v) {
  const s = v.source,
    { work } = s,
    // One that another page deleted is a work to look at and to play, and no more than that.
    item = kept.includes(s.kept) ? s.kept : null
  // What the shelf answered while this work was not on screen.
  if (news.has(item)) {
    Object.assign(v, news.get(item))
    news.delete(item)
  }
  const told = v.message ?? v.problem ?? asking.get(item)
  const onShelf = Boolean(item?.id && item.key),
    busy = asking.has(item)
  const stands = !item ? null : item.asked ? 'asked' : item.id && !item.key ? 'keyless' : item.back ? 'back' : null
  const facts = [
    work.author + ' さん・' + (ROOM_MEASURES ? savingUseWord(savingWorkUse(work)) : USE_WORDS[work.use]),
    'さがすもの：' + work.goals.map(goalWord).join('、'),
    s.played === null ? null : '送られた記録 ' + s.played + ' 回分・そのうちクリア ' + s.cleared + ' 回',
    s.parentTitle ? '「' + s.parentTitle + '」をもとに作られました' : null,
  ]
  const link = s.id && shelfHere ? location.origin + location.pathname + '?w=' + encodeURIComponent(s.id) : null
  const linkBox = link
    ? el('input', { type: 'text', readOnly: true, value: link, 'aria-label': 'この作品のリンク' })
    : null
  const copy = () => {
    linkBox.select()
    const copied = (text) =>
      onScreen()?.source === s && onScreen().name === 'detail' && sayWorks({ text, kind: 'good' })
    if (!navigator.clipboard) return copied('リンクをえらびました。長おしや右クリックでコピーしてね。')
    return navigator.clipboard.writeText(link).then(
      () => copied('リンクをコピーしました。'),
      () => copied('リンクをえらびました。長おしや右クリックでコピーしてね。'),
    )
  }
  const ask = (confirm) =>
    showWorks('detail', { ...v, confirm, end: null, about: standing(item), message: null, problem: null })
  const sure = (text, yes, run, final) => question({ text, yes, run, final, stay: () => ask(null), end: v.end })
  return {
    title: work.title,
    say: told ? { text: told, kind: v.message ? 'good' : v.problem ? 'problem' : 'hint' } : undefined,
    back: () => showWorks('list', { tab: s.kept ? 'mine' : 'shelf' }),
    body: [
      el(
        'div',
        { className: 'about' },
        planOf(work, { unit: 16 }),
        el('div', {}, ...facts.filter(Boolean).map((t) => line(t))),
      ),
      work.note ? line(work.note, 'note') : null,
      action('あそぶ', () => startPlay(s), 'main'),
      action('自分のワールドに置く', () => startPlacing(s)),
      action('みんなの歩き方を見る', () => showWorks('plays', { source: s })),
      action('ファイルに保存', () => saveFile(JSON.stringify(work), 'goccha-work.json')),
      // What depends on the shelf comes last: what is above it stays in its place when that changes.
      item && !item.id && shelfHere && !busy
        ? action('みんなの棚に出す', () => showWorks('post', { source: s }))
        : null,
      item && !asking.has(item) && STANDING_WORDS[stands] ? line(STANDING_WORDS[stands], 'hint') : null,
      item && !item.id && !shelfHere ? line(SHELF_WORDS.nowhere, 'hint') : null,
      link ? el('div', { className: 'link' }, linkBox, action('コピー', copy)) : null,
      onShelf && shelfHere && !busy && v.confirm !== 'lower'
        ? action('棚からおろす', () => ask('lower'), 'danger')
        : null,
      v.confirm === 'lower'
        ? sure(
            '棚からおろすと、棚では見られなくなり、送られた記録も消えます。もう自分のワールドに置いた人や、ファイルに保存した人の手もとには残ります。おろす？',
            'おろす',
            () => {
              lowerWork(item)
              showWorks('detail', { source: s })
            },
            true,
          )
        : null,
      // A work cannot be deleted while the shelf is being asked about it: what the question says would
      // not be known to be true.
      item && !busy && v.confirm !== 'drop' ? action('この端末から消す', () => ask('drop'), 'danger') : null,
      v.confirm === 'drop'
        ? sure((item.plays.length ? PLAYS_GO : '') + DROP_WORDS[onShelf ? 'on' : (stands ?? 'here')], '消す', () => {
            if (dropWork(item, v.about)) {
              showWorks('list', {
                message:
                  '「' + work.title + '」をこの端末から消しました。' + (item.id ? 'みんなの棚には残っています。' : ''),
              })
              // What brings it back is seen at once, however long the list is.
              $('worksBody').querySelectorAll('.card')[listed().indexOf(item)]?.scrollIntoView({ block: 'center' })
            } else {
              showWorks('detail', {
                ...v,
                confirm: null,
                problem: '棚のようすが、いま変わりました。もう一度たしかめてね。',
              })
            }
          })
        : null,
    ],
  }
}
async function lowerWork(item) {
  const { id, key } = item
  asking.set(item, '棚からおろしているところです…')
  const answer = await shelfCall('DELETE', '/' + encodeURIComponent(id), { key })
  asking.delete(item)
  // A work that is no longer on the shelf has been lowered already.
  if (answer.problem && answer.problem !== 'missing') {
    tell(item, { problem: shelfWords(answer) })
    return
  }
  lowered(id)
  tell(item, {
    message:
      '棚からおろしました。' +
      (store && kept.includes(item) ? 'この端末には残っています。「みんなの棚に出す」で、また出せます。' : ''),
  })
}
async function readWorkFile(e) {
  const [file] = e.target.files
  e.target.value = ''
  if (!file) return
  const from = String(screenOf(onScreen()))
  const show = (name, more) => {
    if (onScreen() && String(screenOf(onScreen())) === from) showWorks(name, more)
    else if (more.message) aside(more.message)
  }
  let parsed = {}
  let oldLand = false
  try {
    // A work is about 1 KB; anything much larger is some other file.
    if (file.size > 100000) throw Error()
    const raw = JSON.parse(await file.text())
    if (isOtherLand(raw)) {
      oldLand = true
      parsed = { error: 'other_land' }
    } else {
      parsed = ROOM_MEASURES ? savingReadWork(raw) : parseWork(raw)
    }
  } catch {
    parsed = { error: 'shape' }
  }
  if (parsed.error) {
    show('list', {
      message: oldLand
        ? '別の地図でつくったファイルなので、ここでは読めません。'
        : 'このファイルは作品として読めませんでした。「ファイルに保存」で作ったファイルをえらんでね。',
    })
    return
  }
  const { item, problem } = keepWork(parsed.work)
  if (problem) show('list', { message: KEEP_WORDS[problem] })
  else show('detail', { source: keptSource(item) })
}

// ---- Putting a work on the shelf.
const SHELF_LATE = 'まだ返事がとどきません。とどくまで、このページを開いたままにしておいてね。'
// What the page says of a work whose place on the shelf is not simply yes or no.
const STANDING_WORDS = {
  asked:
    '棚に出したあと、返事がまだとどいていません。もう出ているかもしれません。「みんなの棚に出す」をもう一度おすと、たしかめてから出します。',
  keyless:
    'この作品は棚に出ています。出したときに返事がとどかなかったので、ここからはおろせません。おろしたいときは、スタッフに言ってね。',
  back: 'この端末から消したあとで棚に出たので、棚からおろせるように、ここにもどってきました。',
}
const PLAYS_GO = 'この端末に残した歩いた記録も消えます。'
const DROP_WORDS = {
  here: '消しても、このページを閉じるまではもどせます。消す？',
  on: 'この作品は、棚に出してあります。この端末から消してページを閉じると、棚には残ったまま、自分ではおろせなくなります。おろしたいときは、先に「棚からおろす」をおしてね。それでも消す？',
  asked:
    'この作品は、もう棚に出ているかもしれません。この端末から消してページを閉じると、棚に出ていても、自分ではおろせなくなることがあります。それでも消す？',
  keyless:
    'この作品は、棚に出してあります。この端末から消しても、棚には残ります。このページを閉じるまではもどせます。消す？',
}
// What a visitor is told after asking the shelf to take a work.
const postWords = ({ item, problem, goals, reason }) =>
  problem === 'refused' && reason
    ? reason
    : ({
        null: '棚に出しました！　リンクをわたすと、すぐ開いてもらえます。',
        there: 'この作品は、もう棚に出してあります。',
        keyless: 'この作品は、もう棚に出ていました。',
        room: KEEP_WORDS.shelf,
        'key full': KEEP_WORDS.key,
      }[problem] ?? shelfWords({ item, problem, goals }))
function postView(v) {
  const code = el('input', {
    type: 'text',
    name: 'search-code',
    'data-secret': 'screen',
    autocomplete: 'off',
    autocapitalize: 'off',
    spellcheck: false,
    enterKeyHint: 'send',
  })
  const send = action('棚に出す', () => post(), 'main')
  async function post() {
    const item = v.source.kept
    if (asking.has(item)) return
    // Nothing goes to the shelf on the press alone that led to this button: something was typed since.
    if (!code.value.trim()) {
      sayWorks({ text: SHELF_WORDS.empty })
      return
    }
    asking.set(item, '棚に出しているところです…')
    send.disabled = true
    sayWorks()
    const answer = await postWork(item, code.value, () => {
      asking.set(item, SHELF_LATE)
      if (onScreen() === v) sayWorks({ text: SHELF_LATE })
      else refreshWorks()
    })
    asking.delete(item)
    const text = postWords(answer)
    if (!answer.problem || ['there', 'keyless', 'key full'].includes(answer.problem)) {
      // What became of it is told at the work that is on the shelf, which may be another one of the same.
      const at = answer.item
      if (at !== item && onScreen() === v) showWorks('detail', { source: keptSource(at) })
      tell(at, answer.problem === 'key full' ? { problem: text } : { message: text })
    }
    // Still on this screen: the pass phrase stays as it was typed.
    else if (onScreen() === v && kept.includes(item)) {
      send.disabled = false
      sayWorks({ text })
    } else tell(item, { problem: text })
  }
  // The key the keyboard calls "send" sends.
  code.onkeydown = (e) => {
    if (!enterKey(e) || send.disabled) return
    // The keyboard goes, so that what was typed and what the page answers can be seen.
    code.blur()
    post()
  }
  return {
    title: '棚に出す',
    say: { text: '' },
    back: () => showWorks('detail', { source: v.source }),
    body: [
      line('「' + v.source.work.title + '」を、みんなの棚に出します。'),
      line(
        '棚の作品は、だれでも見て、あそんで、もとにして作りかえられます。題名・なまえ・ひとことも、みんなに見えます。',
        'hint',
      ),
      line(
        store
          ? '自分で棚からおろせるのは、出したときと同じ端末の、同じブラウザからだけです。'
          : 'このブラウザは作品をおぼえておけないので、このページを閉じると、自分では棚からおろせなくなります。',
        'hint',
      ),
      sidewaysHelp(),
      el(
        'label',
        { className: 'field' },
        el('span', { text: '合言葉' }),
        code,
        el('small', { text: 'スタッフに聞いてね。' }),
      ),
      send,
    ],
  }
}

// ---- How visitors walked through a work.
function playsView(v) {
  const s = v.source
  // Plays kept on this device are at hand; the shelf's are fetched.
  if (!v.plays && !(s.id && shelfHere)) v.plays = playsHere(s)
  if (!v.plays) loadPlays(v)
  const plays = v.plays ?? []
  const one = v.pick === undefined ? null : plays[v.pick]
  const go = (pick) => showWorks('plays', { ...v, pick })
  const step = (by) =>
    go(v.pick === undefined ? (by > 0 ? 0 : plays.length - 1) : (v.pick + by + plays.length) % plays.length)
  const cleared = plays.filter((p) => p.cleared).length
  return {
    title: 'みんなの歩き方',
    back: () => showWorks('detail', { source: s }),
    say: v.problem ? { text: v.problem } : undefined,
    body: [
      // Above what it leads through, which is not of one height.
      plays.length > 1
        ? el(
            'div',
            { className: 'pager' },
            action('‹ まえの記録', () => step(-1)),
            action('ぜんぶ重ねる', () => go(), one ? '' : 'on'),
            action('つぎの記録 ›', () => step(1)),
          )
        : null,
      // The shelf did not answer: what is shown is only what this device has, and it may not be all.
      v.problem && plays.length ? line('この端末にある記録だけを出しています。', 'hint') : null,
      v.unsent ? line('送っていない記録 ' + v.unsent + ' つは、この端末でだけ見えます。', 'hint') : null,
      !v.plays ? line('読みこんでいます…', 'hint') : null,
      v.plays && !plays.length && !v.problem
        ? line(
            'まだ歩いた記録がありません。' +
              (s.id && shelfHere ? 'あそんだ人が記録を送ると' : 'この端末でだれかがあそぶと') +
              '、歩いた道と、行けなくてこまった場所がここに出ます。',
            'hint',
          )
        : null,
      plays.length
        ? line(
            one
              ? v.pick +
                  1 +
                  ' つめの記録：' +
                  (one.cleared ? 'クリア' : 'とちゅうでやめた') +
                  '・' +
                  clock(one.ms) +
                  '・行けなかったタップ ' +
                  one.misses.length +
                  ' 回'
              : (plays.length < (s.id && shelfHere && !v.problem ? SHELF_PLAYS : KEPT_PLAYS) ? '' : '新しいほうから ') +
                  plays.length +
                  ' 回分の記録・そのうちクリア ' +
                  cleared +
                  ' 回',
          )
        : null,
      plays.length ? walksOf(s.work, one ? [one] : plays) : null,
      plays.length
        ? line('線：歩いた道　●：クリアした場所　■：やめた場所　×：行こうとして行けなかった場所', 'hint')
        : null,
    ],
  }
}
async function loadPlays(v) {
  if (v.loading) return
  v.loading = true
  const answer = await shelfPlays(v.source)
  if (onScreen() !== v) return
  // What was not sent is seen here only, and so is one that the shelf never said yes to, when it is not in a
  // list with room for more. One that it took, and is not there, was sent to a place that this work has no
  // more; a full list has gone on without it.
  const local = playsHere(v.source),
    others = answer.problem ? [] : local.filter((play) => !answer.plays.some(samePlay(play))),
    room = answer.plays?.length < SHELF_PLAYS,
    unsent = others.filter((play) => !play.sent || (play.sent === 'asked' && room && !sending.has(playText(play)))),
    earlier = room ? others.filter((play) => play.sent && !unsent.includes(play)) : []
  showWorks('plays', {
    ...v,
    loading: false,
    plays: answer.problem ? local : [...unsent, ...answer.plays, ...earlier],
    unsent: unsent.length,
    problem: answer.problem ? shelfWords(answer) : null,
  })
}

// ---- After a play.
// What a play record holds, and who will see it: every field of it is named here (parsePlay).
const PLAY_WORDS =
  '送るのは、歩いた道、行こうとして行けなかった場所、見つけた時間、かかった時間、クリアしたかどうか、指であそんだかどうかです。なまえは送りません。送った記録は、この作品を開いた人みんなが見られます。'
const PLAY_KEPT = {
  here: 'この記録は、この端末に残しました。',
  page: 'この記録は、このページを閉じると消えます。',
}
function askQuit() {
  if (playing && !playing.result) showWorks('quit')
}
function quitView(v) {
  return {
    title: 'ここでやめる？',
    body: [
      question({
        text: 'まだ ' + goalWords(playing.left) + ' が見つかっていません。',
        yes: 'やめる',
        run: quitPlay,
        no: 'つづける',
        stay: closeWorks,
        end: v.end,
      }),
    ],
  }
}
function resultView(v) {
  const { source, work, result } = playing,
    { play } = result
  const canSend = play && source.id && shelfHere
  // Someone who said by mistake that they stop walks on from where they stood.
  const goOn = () => {
    takeBackEnd()
    closeWorks()
  }
  const again = () => {
    leavePlay()
    startPlay(source)
  }
  const done = () => {
    leavePlay()
    showWorks('detail', { source })
  }
  const ask = (confirm) => showWorks('result', { confirm })
  // It stays where it is once it has done its work: the next button does not come under the finger.
  const send = action(result.sent ? '送りました' : '歩いた記録を棚に送る', () => ask('send'), 'main')
  send.disabled = Boolean(result.sending || result.sent)
  const full = result.kept === 'full' ? { text: KEEP_WORDS.play } : undefined,
    sent = result.sent ? { text: '送りました。この作品の「みんなの歩き方」に出ます。', kind: 'good' } : full
  // Once the record is on the shelf it is not here any more. Its line leaves its room, for the same reason.
  const keptLine = result.kept === 'kept' ? line(PLAY_KEPT[store ? 'here' : 'page'], 'hint') : null
  if (result.sent && !source.kept) keptLine?.style.setProperty('visibility', 'hidden')
  // A play that goes on after its record was sent is told each time that it may be there already.
  const problem = v.problem ?? (playing.doubt && !result.sent && !result.sending ? SHELF_WORDS.resend : null)
  return {
    title: playing.left.length ? 'ここまで！' : 'クリア！',
    say: problem ? { text: problem } : sent,
    body: [
      play
        ? line(
            'かかった時間 ' +
              clock(play.ms) +
              '・歩いたマス ' +
              (play.path.length - 1) +
              '・行けなかったタップ ' +
              play.misses.length +
              ' 回・見つけたもの ' +
              play.goals.length +
              ' / ' +
              work.goals.length,
          )
        : line('今回は、歩いた記録を作れませんでした。'),
      keptLine,
      playing.left.length && play?.ms < LIMITS.ms && !result.sending && !result.sent ? action('つづける', goOn) : null,
      // The question takes the place of the button, and what it is about is read below it all the time.
      canSend && v.confirm !== 'send' ? send : null,
      canSend && v.confirm === 'send'
        ? question({
            yes: '送る',
            run: sendPlay,
            kind: 'main',
            final: true,
            no: '送らない',
            stay: () => ask(null),
            end: v.end,
          })
        : null,
      canSend ? line(PLAY_WORDS, 'hint') : null,
      action('もう一度あそぶ', again, canSend && !result.sent ? '' : 'main'),
      action('おわる', done),
      play ? walksOf(work, [play]) : null,
    ],
  }
}
const sending = new Set() // records that are on their way to the shelf, as text
async function sendPlay() {
  const { source, result } = playing
  const here = () => playing?.result === result && onScreen()?.name === 'result'
  const foot = $('worksSay')
  const show = (problem, answer) => here() && showWorks('result', { problem, answer })
  result.sending = true
  sending.add(playText(result.play))
  noteSent(source, result.play, 'asked')
  show(null)
  const answer = await shelfCall('POST', '/' + encodeURIComponent(source.id) + '/plays', {
    body: { play: result.play },
    late: () => show((foot.textContent === answered ? answered : '') + SHELF_LATE),
  })
  // What was sent is sent, whatever is on screen by now.
  result.sending = false
  sending.delete(playText(result.play))
  result.sent = !answer.problem
  if (result.sent) recordSent(source, result.play)
  if (result.sent && source.played !== null) {
    source.played++
    source.cleared += Number(result.play.cleared)
  }
  // Without the shelf's own no, the record may be there.
  const problem = ['offline', 'other'].includes(answer.problem) ? 'resend' : answer.problem
  if (problem && problem !== 'resend') noteSent(source, result.play, false)
  if (problem === 'resend' && playing?.result === result) playing.doubt = true
  if (here()) {
    foot.textContent = foot.textContent.replace(SHELF_LATE, '')
    show(problem ? shelfWords({ ...answer, problem }) : null, true)
    return
  }
  // The visitor has left the walk. There is no other way to send it: what became of it is said in a word.
  const v = onScreen()
  if (v?.name === 'detail' && v.source === source) redraw(v) // how many were sent is said there
  aside(SENT_WORDS[problem ? (problem === 'resend' ? 'unsure' : 'no') : 'yes'], problem ? 'problem' : 'good')
}
const SENT_WORDS = {
  yes: '歩いた記録を送りました。',
  no: '歩いた記録を送れませんでした。',
  unsure: '歩いた記録を送れたか、分かりませんでした。',
}
const waitView = (v) => ({
  title: '作品',
  say: v.problem ? { text: v.problem } : undefined,
  body: [
    line(v.problem ? 'この作品を開けませんでした。' : '作品を読みこんでいます…', 'hint'),
    action('作品の一覧へ', () => showWorks('list', { tab: v.tab })),
  ],
})
// Opens a work of the shelf by its id: from a link, or from the shelf's list (`tab`: where to go back to).
async function openLinked(id, tab = 'mine') {
  showWorks('wait', { problem: shelfHere ? null : SHELF_WORDS.nowhere, tab })
  if (!shelfHere) return
  const view = shown
  const answer = await shelfWork(id)
  if (onScreen() !== view) return
  if (answer.problem) showWorks('wait', { problem: shelfWords(answer), tab })
  else showWorks('detail', { source: answer.source })
}
const VIEWS = {
  list: listView,
  form: formView,
  detail: detailView,
  post: postView,
  plays: playsView,
  quit: quitView,
  result: resultView,
  wait: waitView,
  patrol: patrolView,
  patrolWork: patrolWorkView,
}

function setupStudio(restored) {
  wireTyping()
  wireReading()
  readKept()
  for (const b of $('modes').querySelectorAll('[data-mode]')) b.onclick = () => setMode(b.dataset.mode)
  syncModes()
  $('worksOpen').onclick = openWorks
  $('worksClose').onclick = closeWorks
  // Closing the dialog after a play ends it; closing the question "stop here?" goes on with it.
  $('works').onclose = () => {
    if ($('works').open) return // opened again since
    shown = null
    forgetSecrets()
    if (playing?.result) leavePlay()
    request() // a walk that has come to its end meanwhile
  }
  $('project').onclose = request // what waited behind it is said (tellUntold)
  $('playQuit').onclick = askQuit
  $('stampPut').onclick = putStamp
  $('stampSee').onclick = seeStamp
  $('stampTurn').onclick = turnStamp
  $('stampCancel').onclick = cancelPlacing
  $('workFile').onchange = readWorkFile
  addEventListener('pagehide', () => {
    outOfSight()
    saveWorld()
  })
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) {
      followWorld()
      return
    }
    outOfSight()
    saveWorld()
  })
  // Another page of the studio on this device wrote: its works are shown, and its world is followed.
  const followWorks = () => {
    followKept()
    refreshWorks()
  }
  addEventListener('storage', (e) => {
    if ([LET_GO, LOWERED].includes(e.key)) given.delete(e.newValue)
    if (e.key === LOWERED) for (const item of gone.keys()) if (item.id === e.newValue) item.id = item.key = null
    if (e.key === WORKS_KEY) mendKeys(e.newValue)
    if (e.key === WORKS_KEY || e.key === null) followWorks()
    if (e.key?.startsWith(WORKS_KEY + LEFT)) refreshWorks()
    if (e.key === WORLD_KEY && e.newValue === null && !worldIn(e.oldValue)) keepWorld()
    else if (e.key === WORLD_KEY || e.key === null) followWorld()
  })
  // A page that comes back whole, and anything the visitor starts to do: on the world as it is kept now.
  addEventListener('pageshow', (e) => {
    if (e.persisted) followWorks()
    followWorld()
  })
  const follow = (e) => {
    // With Ctrl or ⌘ held, the key that comes with it is the same press.
    const goesOn = e.repeat || ((e.ctrlKey || e.metaKey) && !['Control', 'Meta'].includes(e.key))
    if (e.type === 'pointerdown' || !goesOn) pressFollowed = false
    followWorld()
  }
  for (const kind of ['pointerdown', 'keydown']) addEventListener(kind, follow, true)
  // Each page opens as what it is named for: the wide view, the sandbox, building. The world that
  // was kept comes back in all of them; the view it was left with, only where it is being edited.
  if (restored && editing) {
    stop()
    active = ''
    Object.assign(camera, restored)
    bounds()
    notifyEdit('前のつづきから始めます' + shortWords())
  } else if (editing) tellLeft()
  const linked = new URLSearchParams(location.search).get('w')
  if (linked) openLinked(linked)
  if (startView === 'patrol') setupPatrol()
}
