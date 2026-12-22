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
  drawPlan(canvas, work.rows, options)
  return canvas
}
// A work with the walks on it, and as much ground around it as the walks used.
function walksOf(work, plays) {
  const w = work.rows[0].length,
    h = work.rows.length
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
function sayWorks({ text, kind = 'problem' } = { text: '' }) {
  const foot = $('worksSay')
  foot.style.minHeight = foot.offsetHeight + 'px'
  foot.className = kind
  foot.setAttribute('role', kind === 'problem' ? 'alert' : 'status')
  foot.textContent = text
}
function showWorks(name, more = {}) {
  const before = screenOf(shown),
    top = $('worksBody').scrollTop
  shown = { ...more, name }
  const { title, back = null, body, say } = VIEWS[name](shown)
  $('worksTitle').textContent = title
  $('worksBack').hidden = !back
  $('worksBack').onclick = back
  $('worksBody').replaceChildren(...body.filter(Boolean))
  if (!$('works').open) openDialog($('works'))
  // The same screen stays where the visitor was reading; another one starts at its top.
  const same = screenOf(shown).every((part, k) => part === before[k])
  if (!same) $('worksSay').replaceChildren()
  if (!same) $('worksSay').style.minHeight = say ? ONE_LINE : ''
  sayWorks(say)
  $('worksBody').scrollTop = same ? top : 0
  $('worksBody').querySelector('.sure')?.scrollIntoView({ block: 'nearest' })
}
// `kept` changed under the screen (another page of the studio, or an answer from the shelf): a
// screen that was drawn from it is drawn again.
function refreshWorks() {
  const v = onScreen(),
    item = v?.source?.kept
  if (v?.name === 'list' && screenOf(v)[1] === 'mine') showWorks('list', v)
  if (!item || !['detail', 'post'].includes(v.name) || (v.name === 'post' && asking.has(item))) return
  if (!kept.includes(item)) showWorks('list', { message: SHELF_WORDS.gone })
  else if (v.name === 'post') {
    // What was typed stays, for as long as there is something to post.
    if (item.id) showWorks('detail', { source: v.source, message: postWords({ item, problem: 'there' }) })
  }
  // A question that was asked about a work that stands otherwise by now is not the question any more.
  else showWorks('detail', { ...v, confirm: v.about === standing(item) ? v.confirm : null })
}
// Kept works the shelf is being asked about, each with what the page says meanwhile, and what became
// of one whose work was not on screen when the answer came. The answer itself is kept with the work
// at once, whatever the visitor is doing by then; only the telling waits for the work to be looked at.
const asking = new Map()
const news = new Map()
function tell(item, told) {
  const v = onScreen()
  const here = v?.source?.kept === item && ['detail', 'post'].includes(v.name)
  if (!kept.includes(item)) {
    // Deleted on another page meanwhile.
    if (here) showWorks('list', { message: SHELF_WORDS.gone + (told.message ?? '') })
  } else if (here) showWorks('detail', { source: v.source, ...told })
  else {
    news.set(item, told)
    refreshWorks()
  }
}
function closeWorks() {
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
      el('span', { text: source.work.author + ' さん・' + USE_WORDS[source.work.use] }),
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
function mineList() {
  return [
    editing ? action('＋ いまの建物を作品にする', makeWork, 'main') : null,
    store ? null : line('このブラウザでは、作品を残しておけません。閉じる前に「ファイルに保存」をしてね。', 'hint'),
    ...kept.map((item) => card(keptSource(item), () => showWorks('detail', { source: keptSource(item) }))),
    store && (strange.length || !storedWorks())
      ? line(
          'この端末には、いまの画面では開けない作品が残っています。消えてはいません。「保存・読みこみ」から、ファイルに取り出せます。',
          'hint',
        )
      : null,
    kept.length
      ? null
      : line('まだ作品がありません。「建物」で建物をつくったら、「いまの建物を作品にする」をおしてね。', 'hint'),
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
    // The list holds no notes: the work is asked for again, whole, as a link to it would get it.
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
  none: 'まだ建物がありません。「建物」でゆかやかべを置いてから、もう一度おしてね。',
  far: '作品にしたい建物を画面のまん中に映してから、もう一度おしてね。',
  large: '建物が大きすぎます。たても横も ' + LIMITS.size + ' マスまでにしてね。',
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
  const made = buildingRows()
  const present = made.problem ? [] : [...GOALS].filter((g) => made.rows.some((row) => row.includes(g)))
  const message =
    BUILDING_WORDS[made.problem] ??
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
  const uses = el(
    'select',
    {
      onchange: (e) => {
        v.use = e.target.value
        heard()
      },
    },
    ...USES.map((use) => el('option', { value: use, text: USE_WORDS[use], selected: use === v.use })),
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
      planOf({ rows: v.rows }, { unit: 16 }),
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
              partIconOf(legend[g]),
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
    item = s.kept
  // What the shelf answered while this work was not on screen.
  if (news.has(item)) {
    Object.assign(v, news.get(item))
    news.delete(item)
  }
  const told = v.message ?? v.problem ?? asking.get(item)
  const onShelf = Boolean(item?.id && item.key)
  const stands = !item ? null : item.asked ? 'asked' : item.id && !item.key ? 'keyless' : item.back ? 'back' : null
  const facts = [
    work.author + ' さん・' + USE_WORDS[work.use],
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
    const copied = (text) => showWorks('detail', { ...v, confirm: null, message: text })
    if (!navigator.clipboard) return copied('リンクをえらびました。長おしや右クリックでコピーしてね。')
    return navigator.clipboard.writeText(link).then(
      () => copied('リンクをコピーしました。'),
      () => copied('リンクをえらびました。長おしや右クリックでコピーしてね。'),
    )
  }
  const ask = (confirm) =>
    showWorks('detail', { ...v, confirm, end: otherEnd(), about: standing(item), message: null, problem: null })
  const sure = (text, yes, run) => question({ text, yes, run, stay: () => ask(null), end: v.end })
  return {
    title: work.title,
    say: told ? { text: told, kind: v.message ? 'good' : v.problem ? 'problem' : 'hint' } : undefined,
    back: () => showWorks('list', { tab: item ? 'mine' : 'shelf' }),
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
      item && !item.id && shelfHere && !asking.has(item)
        ? action('みんなの棚に出す', () => showWorks('post', { source: s }))
        : null,
      item && !asking.has(item) && STANDING_WORDS[stands] ? line(STANDING_WORDS[stands], 'hint') : null,
      item && !item.id && !shelfHere ? line(SHELF_WORDS.nowhere, 'hint') : null,
      link ? el('div', { className: 'link' }, linkBox, action('コピー', copy)) : null,
      onShelf && shelfHere && !asking.has(item) && v.confirm !== 'lower'
        ? action('棚からおろす', () => ask('lower'), 'danger')
        : null,
      v.confirm === 'lower'
        ? sure(
            '棚からおろすと、棚では見られなくなります。もう自分のワールドに置いた人や、ファイルに保存した人の手もとには残ります。おろす？',
            'おろす',
            () => lowerWork(v),
          )
        : null,
      // A work cannot be deleted while the shelf is being asked about it: what the question says would
      // not be known to be true.
      item && !asking.has(item) && v.confirm !== 'drop'
        ? action('この端末から消す', () => ask('drop'), 'danger')
        : null,
      v.confirm === 'drop'
        ? sure(DROP_WORDS[onShelf ? 'on' : (stands ?? 'here')], '消す', () => {
            if (dropWork(item, v.about))
              showWorks('list', {
                message:
                  '「' +
                  work.title +
                  '」をこの端末から消しました。' +
                  (item.id
                    ? 'みんなの棚には残っていて、そこからまた開けます。'
                    : 'ファイルに保存してあれば、そこからまた読めます。'),
              })
            else {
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
async function lowerWork(v) {
  const item = v.source.kept,
    { id, key } = item
  asking.set(item, '棚からおろしているところです…')
  showWorks('detail', { source: v.source })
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
  const fail = () =>
    showWorks('list', {
      message: 'このファイルは作品として読めませんでした。「ファイルに保存」で作ったファイルをえらんでね。',
    })
  let parsed = {}
  try {
    // A work is about 1 KB; anything much larger is some other file.
    if (file.size > 100000) throw Error()
    parsed = parseWork(JSON.parse(await file.text()))
  } catch {
    parsed = { error: 'shape' }
  }
  if (parsed.error) return fail()
  const { item, problem } = keepWork(parsed.work)
  return problem
    ? showWorks('list', { message: KEEP_WORDS[problem] })
    : showWorks('detail', { source: keptSource(item) })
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
const DROP_WORDS = {
  here: '消すと、もとにもどせません。消す？',
  on: 'この作品は、棚に出してあります。この端末から消すと、棚には残ったまま、自分ではおろせなくなります。おろしたいときは、先に「棚からおろす」をおしてね。それでも消す？',
  asked:
    'この作品は、もう棚に出ているかもしれません。この端末から消すと、棚に出ていても、自分ではおろせなくなることがあります。それでも消す？',
  keyless: 'この作品は、棚に出してあります。この端末から消しても、棚には残ります。消すと、もとにもどせません。消す？',
}
// What a visitor is told after asking the shelf to take a work.
const postWords = ({ item, problem, goals }) =>
  ({
    null: '棚に出しました！　リンクをわたすと、すぐ開いてもらえます。',
    there: 'この作品は、もう棚に出してあります。',
    keyless: 'この作品は、もう棚に出ていました。',
    room: KEEP_WORDS.shelf,
    'key full': KEEP_WORDS.key,
  })[problem] ?? shelfWords({ item, problem, goals })
function postView(v) {
  const code = el('input', {
    type: 'text',
    name: 'search-code',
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
      if (at !== item && onScreen()?.source?.kept === item) showWorks('detail', { source: keptSource(at) })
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
  if (!v.plays && !(s.id && shelfHere)) v.plays = s.kept?.plays ?? []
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
  const local = v.source.kept?.plays ?? []
  const answer = await shelfPlays(v.source)
  if (onScreen() !== v) return
  showWorks('plays', {
    ...v,
    loading: false,
    plays: answer.problem ? local : answer.plays,
    problem: answer.problem ? shelfWords(answer) : null,
  })
}

// ---- After a play.
// What a play record holds, and who will see it: every field of it is named here (parsePlay).
const PLAY_WORDS =
  '送るのは、歩いた道、行こうとして行けなかった場所、見つけた時間、かかった時間、クリアしたかどうか、指であそんだかどうかです。なまえは送りません。送った記録は、この作品を開いた人みんなが見られます。'
function askQuit() {
  if (playing && !playing.result) showWorks('quit', { end: otherEnd() })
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
  const again = () => {
    leavePlay()
    startPlay(source)
  }
  const done = () => {
    leavePlay()
    showWorks('detail', { source })
  }
  const ask = (confirm) => showWorks('result', { confirm, end: otherEnd() })
  // It stays where it is once it has done its work: the next button does not come under the finger.
  const send = action(result.sent ? '送りました' : '歩いた記録を棚に送る', () => ask('send'), 'main')
  send.disabled = Boolean(result.sending || result.sent)
  const full = result.kept === 'full' ? { text: KEEP_WORDS.play } : undefined,
    sent = result.sent ? { text: '送りました。この作品の「みんなの歩き方」に出ます。', kind: 'good' } : full
  return {
    title: playing.left.length ? 'ここまで！' : 'クリア！',
    say: v.problem ? { text: v.problem } : sent,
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
      result.kept === 'kept' && store ? line('この記録は、この端末の作品といっしょに残しました。', 'hint') : null,
      // The question takes the place of the button, and what it is about is read below it all the time.
      canSend && v.confirm !== 'send' ? send : null,
      canSend && v.confirm === 'send'
        ? question({ yes: '送る', run: sendPlay, kind: 'main', no: '送らない', stay: () => ask(null), end: v.end })
        : null,
      canSend ? line(PLAY_WORDS, 'hint') : null,
      action('もう一度あそぶ', again, canSend && !result.sent ? '' : 'main'),
      action('おわる', done),
      play ? walksOf(work, [play]) : null,
    ],
  }
}
async function sendPlay() {
  const { source, result } = playing
  const show = (problem) => {
    if (onScreen()?.name === 'result' && playing?.result === result) showWorks('result', { problem })
  }
  result.sending = true
  show(null)
  const answer = await shelfCall('POST', '/' + encodeURIComponent(source.id) + '/plays', {
    body: { play: result.play },
    late: () => show(SHELF_LATE),
  })
  // What was sent is sent, whatever is on screen by now.
  result.sending = false
  result.sent = !answer.problem
  if (result.sent && source.played !== null) {
    source.played++
    source.cleared += Number(result.play.cleared)
  }
  // Without the shelf's own no, the record may be there.
  const problem = ['offline', 'other'].includes(answer.problem) ? 'resend' : answer.problem
  show(problem ? shelfWords({ ...answer, problem }) : null)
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
}

function setupStudio(restored) {
  wireTyping()
  wireReading()
  readKept()
  for (const b of $('modes').children) b.onclick = () => setMode(b.dataset.mode)
  syncModes()
  $('worksOpen').onclick = openWorks
  $('worksClose').onclick = closeWorks
  // Closing the dialog after a play ends it; closing the question "stop here?" goes on with it.
  $('works').onclose = () => {
    if ($('works').open) return // opened again since
    shown = null
    if (playing?.result) leavePlay()
  }
  $('playQuit').onclick = askQuit
  $('stampPut').onclick = putStamp
  $('stampSee').onclick = seeStamp
  $('stampTurn').onclick = turnStamp
  $('stampCancel').onclick = cancelPlacing
  $('workFile').onchange = readWorkFile
  addEventListener('pagehide', saveWorld)
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) saveWorld()
    else followWorld()
  })
  // Another page of the studio on this device wrote: its works are shown, and its world is followed.
  const followWorks = () => {
    readKept()
    // Another page may have made the room that a key of this one is waiting for.
    if (unsaved.size) writeKept()
    refreshWorks()
  }
  addEventListener('storage', (e) => {
    if (e.key === LET_GO) given.delete(e.newValue)
    if (e.key === WORKS_KEY) mendKeys(e.newValue)
    if (e.key === WORKS_KEY || e.key === null) followWorks()
    if (e.key === WORLD_KEY || e.key === null) followWorld()
  })
  // A page that comes back whole, and anything the visitor starts to do: on the world as it is kept now.
  addEventListener('pageshow', (e) => {
    if (e.persisted) followWorks()
    followWorld()
  })
  for (const kind of ['pointerdown', 'keydown']) addEventListener(kind, followWorld, true)
  // Each page opens as what it is named for: the wide view, the sandbox, building. The world that
  // was kept comes back in all of them; the view it was left with, only where it is being edited.
  if (restored && editing) {
    stop()
    active = ''
    Object.assign(camera, restored)
    bounds()
    notifyEdit('前のつづきから始めます')
  } else if (editing) tellLeft()
  const linked = new URLSearchParams(location.search).get('w')
  if (linked) openLinked(linked)
}
