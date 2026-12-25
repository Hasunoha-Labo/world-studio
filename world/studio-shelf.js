// The shared shelf: the API of site/worker.mjs, on the page's own origin. A request carries what
// that API reads and nothing else: a work with the pass phrase, a play record, or an author's key.

const shelfHere = location.protocol === 'http:' || location.protocol === 'https:'
// One sentence for each way the shelf can say no: what happened, and what to do next.
const SHELF_WORDS = {
  nowhere: 'ここでは「みんなの棚」を使えません。サイトで開くと、みんなの作品を見たり、自分の作品を出したりできます。',
  offline: '棚から返事がありませんでした。ネットにつながっているかたしかめて、もう一度ためしてね。',
  unsure:
    '棚から返事がとどかず、出せたかどうか分かりませんでした。ネットにつながっているかたしかめて、もう一度おしてね。もう出ていたら、二つ目は出しません。',
  resend:
    '棚から返事がとどかず、記録を送れたかどうか分かりませんでした。もう一度送ると、同じ記録が2つになるかもしれません。',
  twice: 'この作品は、いまほかの画面から棚に出しているところです。そちらの画面を見てね。',
  gone: 'この作品は、ほかの画面でこの端末から消されました。',
  closed: 'いまは棚がお休みで、新しい作品を出せません。作品は消えていないので、また今度出してね。',
  empty: '合言葉を入れてから、もう一度おしてね。',
  code: '合言葉がちがうみたいです。スタッフに聞いて、もう一度入れてね。',
  busy: '今日はもう棚がいっぱいです。あしたまた、ためしてね。',
  unreachable: 'さがすものまで歩いて行けないので、まだ棚に出せません。入口や通り道を作ってから、もう一度出してね。',
  invalid: 'いまの形では棚に受け取ってもらえませんでした。作り直してから、もう一度ためしてね。',
  missing: 'この作品は棚に見つかりませんでした。棚からおろされたのかもしれません。',
  key: 'この作品は、棚に出したときの端末でないと、自分ではおろせません。',
  other: 'うまくいきませんでした。少し待ってから、もう一度ためしてね。',
}
function shelfWords({ problem, goals }) {
  if (problem === 'unreachable' && goals.length)
    return goalWords(goals) + 'まで歩いて行けないので、まだ棚に出せません。入口や通り道を作ってから、もう一度出してね。'
  return SHELF_WORDS[problem]
}

// Returns { json } for an answer that says yes, and otherwise { problem, goals }: a key of SHELF_WORDS,
// and the goals a refused work cannot reach. `json` is always an object: what else an answer may
// hold (nothing, a list, text that is no JSON) is settled here, so no caller meets it.
// Asking again does no harm, except after a POST: a work or a play would be there twice. So a POST
// is never given up here. When its answer takes long, `late` is called and the page goes on waiting.
const PATIENCE = 15000
const SHELF_PLAYS = 50 // the shelf lists this many records of a work, the newest ones
// What is sent may hold a secret, and an `async` function keeps what it was given until it ends: so this one is
// none, and what waits for the answer is not given what was asked.
function shelfCall(method, path, { body, key, late } = {}) {
  if (!shelfHere) return { problem: 'nowhere', goals: [] }
  const asked = fetch('/api/works' + path, {
    method,
    headers: { ...(body && { 'Content-Type': 'application/json' }), ...(key && { Authorization: 'Bearer ' + key }) },
    body: body && JSON.stringify(body),
    credentials: 'omit',
    cache: 'no-store',
    referrerPolicy: 'no-referrer',
    signal: late ? null : AbortSignal.timeout(PATIENCE),
  })
  return shelfAnswer(asked, late)
}
async function shelfAnswer(asked, late) {
  const waiting = late && setTimeout(late, PATIENCE)
  let answer,
    text = ''
  try {
    answer = await asked
    text = await answer.text()
  } catch {
    // No connection, or no answer in time.
    return { problem: 'offline', goals: [] }
  } finally {
    clearTimeout(waiting)
  }
  let json = null
  try {
    json = answer.status === 204 ? {} : JSON.parse(text)
  } catch {
    // An answer came, and it is not the API's: the page of a server in front of it, say.
    json = null
  }
  const shaped = json !== null && typeof json === 'object' && !Array.isArray(json)
  if (answer.ok) return shaped ? { json } : { problem: 'other', goals: [] }
  // The day's allowance is used up: said by the API, or by the network in front of it in its own page.
  if (answer.status === 429) return { problem: 'busy', goals: [] }
  const known = shaped && typeof json.error === 'string' && Object.hasOwn(SHELF_WORDS, json.error)
  const knownGoal = (g) =>
    typeof g === 'string' && (ROOM_MEASURES ? g === 'fire' || catalogPieces.has(g) : GOALS.includes(g))
  const goals = shaped && Array.isArray(json.missing) ? json.missing.filter(knownGoal) : []
  return { problem: known ? json.error : 'other', goals }
}

// A work as the works dialog handles it, wherever it came from:
// { work, id, kept, played, cleared, parentTitle }. A work of this device is the one that is kept,
// also when the shelf has shown it (`row`), and its id is the one it has at the moment it is used.
function keptSource(item, row = null) {
  return {
    work: item.work,
    get id() {
      return item.id
    },
    kept: item,
    played: row && count(row.plays),
    cleared: row && count(row.clears),
    parentTitle: item.from,
  }
}
const count = (n) => (Number.isInteger(n) && n >= 0 ? n : 0)
function shelfSource(row) {
  const source = rowSource(row),
    item = source && kept.find((k) => k.id === row.id)
  return item ? keptSource(item, row) : source
}
// A work as the shelf has it, whatever this device keeps.
const SHELF_ROW_KEYS = new Set(['id', 'created', 'plays', 'clears', 'parentTitle'])
function rowSource(row) {
  if (!row || typeof row !== 'object' || Array.isArray(row) || typeof row.id !== 'string') return null
  const workInput = ROOM_MEASURES
    ? Object.fromEntries(Object.entries(row).filter(([k]) => !SHELF_ROW_KEYS.has(k)))
    : row
  const { work } = ROOM_MEASURES ? savingReadWork(workInput) : parseWork(row)
  if (!work) return null
  return {
    work,
    id: row.id,
    created: count(row.created),
    kept: null,
    played: count(row.plays),
    cleared: count(row.clears),
    parentTitle: cleanText(row.parentTitle, LIMITS.title, 1),
  }
}
async function shelfList(before, read = shelfSource) {
  const answer = await shelfCall('GET', before ? '?before=' + encodeURIComponent(before) : '')
  if (answer.problem) return answer
  const { works, next } = answer.json
  if (!Array.isArray(works)) return { problem: 'other', goals: [] }
  return { works: works.map(read).filter(Boolean), next: Number.isInteger(next) ? next : null }
}
async function shelfWork(id) {
  const answer = await shelfCall('GET', '/' + encodeURIComponent(id))
  if (answer.problem) return answer
  const source = shelfSource(answer.json.work)
  return source ? { source } : { problem: 'other', goals: [] }
}
async function shelfPlays(source) {
  const answer = await shelfCall('GET', '/' + encodeURIComponent(source.id) + '/plays')
  if (answer.problem) return answer
  // An answer without the list is no answer: "nobody has played yet" would not be known to be true.
  if (!Array.isArray(answer.json.plays)) return { problem: 'other', goals: [] }
  return { plays: answer.json.plays.map((p) => parsePlay(p, source.work).play).filter(Boolean) }
}

// ---- Putting a kept work on the shelf, once. Returns { item, problem, goals }: the kept work it is
// about, and why it is not newly on the shelf. The problem 'there' says that it is there already,
// 'keyless' that it is and nobody here has its key, 'room' that this device has no room for a key,
// and 'key full' that it went up and its key is only in this page.
//
// One page of a device asks for a work at a time, held by a lock with the work's own name. A page
// without locks (only an address without https has none) still keeps every key it is given.
function postWork(item, code, late) {
  const typed = { code } // the pass phrase is taken out of it when it is sent (shelfCall)
  const ask = (lock) => (lock ? postAlone(item, typed, late) : { item, problem: 'twice', goals: [] })
  if (!navigator.locks) return ask(true)
  return navigator.locks.request('goccha.post ' + JSON.stringify(item.work), { ifAvailable: true }, ask)
}
function sendWork(work, typed, late) {
  const { code } = typed
  typed.code = null
  return shelfCall('POST', '', { body: { work, code }, late })
}
async function postAlone(item, typed, late) {
  const no = (problem, goals = []) => ({ item, problem, goals })
  const alike = () => kept.filter((k) => sameWork(k.work, item.work))
  const there = () => alike().find((k) => k.id)
  readKept()
  if (!kept.includes(item)) return no('gone')
  if (there()) return { ...no('there'), item: there() }
  if (ROOM_MEASURES) {
    const reason = savingPublishRefusal(item.work.building, { goals: item.work.goals })
    if (reason) return { item, problem: 'refused', reason, goals: [] }
  }
  // Asked before, and the answer never came: whether the work is there is seen on the shelf itself.
  if (item.asked) {
    const { id, problem } = await findOnShelf(item.work)
    readKept()
    if (!kept.includes(item)) return no('gone')
    if (there()) return { ...no('there'), item: there() }
    if (problem) return no(problem)
    if (id) {
      const found = posted(item, id, null)
      return { ...no('keyless'), item: found.item }
    }
  }
  // Without room for the key, the work would go up and could not be taken down from here.
  const ask = (whether) => alike().forEach((k) => (k.asked = whether))
  ask(true)
  if (!roomForKey() || !writeKept()) {
    ask(false)
    return no('room')
  }
  const answer = await sendWork(item.work, typed, late)
  const { id, key } = answer.json ?? {}
  if (typeof id === 'string' && typeof key === 'string') {
    const taken = posted(item, id, key)
    return { item: taken.item, problem: taken.saved ? null : 'key full', goals: [] }
  }
  // Only the shelf's own no is one. After anything else the work may be there.
  if ([undefined, 'offline', 'other'].includes(answer.problem)) return no('unsure')
  readKept()
  ask(false)
  writeKept()
  return no(answer.problem, answer.goals)
}
// The id under which the shelf shows a work, or null.
async function findOnShelf(work, before = null) {
  const answer = await shelfCall('GET', before ? '?before=' + before : '')
  if (answer.problem) return answer
  const { works, next } = answer.json
  if (!Array.isArray(works)) return { problem: 'other' }
  const row = works.find((w) => typeof w?.id === 'string' && sameWork(w, work))
  if (row) return { id: row.id }
  return Number.isInteger(next) ? findOnShelf(work, next) : { id: null }
}
