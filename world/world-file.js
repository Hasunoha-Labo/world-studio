// The files of a world in the #project dialog: goccha.map for the game, goccha.studio for going on here.
// What a world may hold is written in world/shared/game-map.mjs (inlined as GameMapShared).

// What a file that only this page opens calls itself. The game lists every file in the downloads folder that names
// a seed as a map it cannot play; one of another format it leaves alone.
const STUDIO_FORMAT = 'goccha.studio'

// The places of the game a map may cut off, by the names the game tells them by (client/explore/edited_map.gd),
// with how the harder ones are read.
const CUT_OFF_WORDS = {
  general_store: '街の店',
  town_houses: '街の家',
  watchtower: '見張り塔（みはりとう）',
  abandoned_mine: '廃鉱（はいこう）',
  ruins: '遺跡（いせき）',
  'hamlet.fishing': '漁村（ぎょそん）',
  'hamlet.mining': '鉱山集落（こうざんしゅうらく）',
  'hamlet.forestry': '森の集落（しゅうらく）',
  'hamlet.farming': '農村',
  'hamlet.trade': '交易の集落（こうえきのしゅうらく）',
}

// ---- The land as the game has it.
// The game tells of a place that is cut off once for all its doors, and of a hamlet by what it lives on.
function toldSites() {
  const living = (kind) => {
    const [hamlet] = kind.split('.')
    const shop = data.land.sites.find((s) => s.kind.startsWith(hamlet + '.workshop.'))
    return shop ? 'hamlet.' + shop.kind.split('.')[2] : kind
  }
  const told = (kind) =>
    kind.startsWith('hamlet_') ? living(kind) : kind === 'town.house' ? 'town_houses' : kind.replace(/^town\./, '')
  return data.land.sites.map((s) => (s.duty === 'tell' ? Object.assign({}, s, { kind: told(s.kind) }) : s))
}
const FEATURE_STANDING = { House: 2, Fence: 3, Stones: 4, Landmark: 5, Entrance: 6 }
const baseStanding = (i) => FEATURE_STANDING[fixed.get(i)] ?? (trees[i] ? 1 : 0)
const gameLand = wrapLand({
  ...data.land,
  seed: data.seed,
  revision: data.revision,
  width: W,
  height: H,
  sites: toldSites(),
  heightAt: (x, z) => baseHeights[corner(x, z)],
  groundAt: (x, z) => baseCells[cell(x, z)],
  standingAt: (x, z) => baseStanding(cell(x, z)),
})

// ---- The names of a world: its title and its author. They are part of it, on the device, in both files and in every
// step that puts another world in its place.
const NO_NAMES = { title: '', author: '' }
const NAME_ROOM = 200 // as many as the fields take: one that is too long for the game can still be made shorter
let worldNames = NO_NAMES
// The names in something that was kept, or an exception.
function readNames({ title = '', author = '' }) {
  for (const name of [title, author])
    if (typeof name !== 'string' || name.length > NAME_ROOM || cleanMapName(name).removed) throw Error()
  return { title, author }
}

// ---- What the dialog says.
function worldHasRooms() {
  return ROOM_MEASURES ? worldBuildings.length > 0 : [...draft.values()].some((v) => v >= 8 * FLOOR)
}
// The world without its buildings. A tree or stones of the land that made way for one stay away; a house of the land
// that lies under one is no change.
function worldForGameMap() {
  const cells = []
  const gaveWay = (i) => [1, 4].includes(baseStanding(i))
  for (const [i, v] of draft) {
    const part = v >= 8 * FLOOR
    if (!part || v % 8 !== baseCells[i] || gaveWay(i)) cells.push(pos(i).concat(v % 8, part ? 0 : floor(v / 8)))
  }
  if (ROOM_MEASURES)
    for (const i of roomPlan().byCell.keys())
      if (!draft.has(i) && gaveWay(i)) cells.push(pos(i).concat(baseCells[i], 0))
  return {
    version: 4,
    seed: data.seed,
    revision: data.revision,
    heights: Array.from(raised, ([j, h]) => cornerPos(j).concat(h)),
    cells,
    buildings: [],
  }
}

const RUB_OUT = '水や置いた物、急な坂を「けしゴム」で消し'
const REFUSAL_WORDS = {
  start_blocked: '出発する場所に立てなくなっています。' + RUB_OUT + 'てね。',
  goods_buried: '出発する場所のそばに落ちている石がうまっています。' + RUB_OUT + 'てね。',
  place_blocked: '野営地（やえいち）など、ゲームで使う場所に立てなくなっています。' + RUB_OUT + 'てね。',
  tomb_cut_off:
    '出発する場所から最初の墓所（ぼしょ）まで歩いて行けなくなっています。' + RUB_OUT + 'て、通り道をあけてね。',
  ground: '車道や歩道は、まだゲームの地図に入れられません。「けしゴム」で消すか、岩はだなど別の地面にぬりなおしてね。',
  cells: '変えたマスが 4,096 マスをこえています。「けしゴム」で少し消してから保存してね。',
  corners: '高さを変えた所が 16,384 か所をこえています。「けしゴム」で少し消してから保存してね。',
  bytes: '地図のデータが大きすぎます（500,000 バイトまで）。変えた所を「けしゴム」で少し消してから保存してね。',
  protected: 'もとからある建物や入口のところは変えられません。「けしゴム」で消してから保存してね。',
  unsupported: '水の上や急な坂には置けない物があります。「けしゴム」で消すか、地面を直してから保存してね。',
}
function refusalWords({ reason, field, detail, kind }) {
  if (reason !== 'name')
    return (
      REFUSAL_WORDS[detail ?? kind ?? reason] ?? 'ゲームの決まりに合わない所があるため、ゲーム用には保存できません。'
    )
  const { length } = checkMapName(worldNames[field])
  const label = field === 'author' ? '作者' : '地図の名前'
  return label + 'は ' + MAX_MAP_NAME + ' 文字までです（いま ' + length + ' 文字）。短くしてから保存してね。'
}
// Whether more than one place has to be put right. A way that is shut opens at any cell of what shuts it, and may be
// shut only because its beginning is.
function moreToMend(refusals) {
  const others = refusals.filter((r) => r.reason !== 'tomb_cut_off'),
    spots = others.flatMap((r) => r.cells)
  const [x0, z0, x1, z1] = boxOf(spots.map(([x, z]) => cell(x, z)))
  return (others.length > 1 && others.some((r) => !r.cells.length)) || max(x1 - x0, z1 - z0) > 9
}

let landEval = null // what the game says of the ground, the heights and the things; typing a name changes none of it
let worldTextShown = '' // what this page last wrote into the field to copy from
let dialogSaid = '' // what the dialog told of the world
let refusedAt = [] // the cells 「その場所を見る」 leads to

function evaluateWorldForDialog(again = true) {
  if (again || !landEval) landEval = toGameMap(worldForGameMap(), { land: gameLand })
  const refusals = [...nameRefusals(worldNames), ...landEval.refusals]
  return {
    refusals,
    text: refusals.length ? null : JSON.stringify({ ...landEval.map, ...worldNames }),
    cutOff: landEval.notices.cutOff,
    hasRooms: worldHasRooms(),
  }
}

function refreshWorldFileDialog(again = false) {
  const { refusals, text, cutOff, hasRooms } = evaluateWorldForDialog(again)
  const ok = text !== null
  for (const [id, name] of [
    ['mapTitle', worldNames.title],
    ['mapAuthor', worldNames.author],
  ]) {
    if ($(id).value !== name) $(id).value = name
    const { length, tooLong } = checkMapName(name)
    $(id + 'Count').textContent = length > 45 ? length + '/' + MAX_MAP_NAME : ''
    $(id + 'Count').classList.toggle('over', tooLong)
  }

  $('mapRooms').hidden = !hasRooms
  $('mapPlays').hidden = hasRooms || !ok

  $('mapRefusal').hidden = ok
  $('mapRefusalText').textContent = ok
    ? ''
    : refusalWords(refusals[0]) + (moreToMend(refusals) ? 'なおす所は、ほかにもあります。' : '')
  // Of a way that is shut the visitor is shown what shuts it, not the place at its far end.
  refusedAt = ok ? [] : (refusals[0].barrier ?? refusals[0].cells)
  $('mapShowSpot').hidden = !refusedAt.length

  $('mapNotice').hidden = !ok || !cutOff.length
  $('mapNoticeText').textContent =
    cutOff.map((kind) => CUT_OFF_WORDS[kind] ?? 'ほかの場所').join('・') +
    'へは歩いて行けなくなっています。このままでもゲームで遊べます。'

  $('save').disabled = !ok
  $('save').textContent = hasRooms ? 'ゲーム用に保存（建物なし）' : ok ? 'ファイルに保存' : 'ゲーム用に保存'
  $('saveStudio').textContent = hasRooms ? '建物ごと保存（つづき用）' : 'つづき用に保存'
  $('saveStudio').hidden = ok && !hasRooms
  dialogSaid = JSON.stringify([worldNames, hasRooms, $('mapRefusalText').textContent, ok && cutOff])

  // What somebody has pasted here is theirs until it is read.
  if ($('json').value === worldTextShown) {
    $('json').value = ok && !hasRooms ? text : design()
    worldTextShown = $('json').value
  }
  return text
}

// Whether the world is kept here: said when the dialog opens, and whenever that changes while it is open.
function sayKeeps() {
  $('keeps').textContent =
    store && !worldFull
      ? 'つづきはこの端末に自動で残ります。'
      : 'いまは、つづきをこの端末に残せていません。ページを閉じる前に、ファイルに保存してください。'
}

function openWorldFileDialog() {
  if (stroke) return
  ++readGeneration
  sharing = false
  stop()
  sayKeeps()
  $('project').querySelector('details').open = false
  showLeft()
  worldTextShown = $('json').value = ''
  refreshWorldFileDialog(true)
  openDialog($('project'))
}

function nameWorld(e) {
  const input = e.target
  // The question whether all goes says which names go with it.
  if ($('reset').hidden) askProject()
  const { text, removed } = cleanMapName(input.value.slice(0, NAME_ROOM))
  if (removed) {
    const caret = cleanMapName(input.value.slice(0, input.selectionStart ?? undefined)).text.length
    input.value = text
    input.setSelectionRange(caret, caret)
    $('error').textContent = 'ゲームで使えない記号を取りのぞきました。'
  }
  worldNames = { ...worldNames, [input.id === 'mapTitle' ? 'title' : 'author']: text }
  worldChanged()
  refreshWorldFileDialog()
}

function showRefusalSpot() {
  const spots = new Set(refusedAt.map(([x, z]) => cell(x, z))),
    line = $('mapRefusalText').textContent
  $('project').close()
  compare(false)
  bringIntoView(spots)
  notifyEdit(line)
  trace = { cells: spots, came: false }
  drawEditor()
}

// ---- Handing a file over.
// Two files of one world lie side by side in the downloads folder: `what` tells the one for this page by its name.
function mapFileName(what) {
  const cleaned = worldNames.title
    .replace(/[\\/:*?"<>|]+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  return ([...cleaned].slice(0, 40).join('') || 'goccha-map') + what + '.json'
}

// On touch devices (iPhone/iPad) offer the share sheet (AirDrop / Save to Files) when supported;
// fall back to a standard file download everywhere else.
async function deliverMapFile(text, name) {
  const files = [new File([text], name, { type: 'application/json' })]
  try {
    if (coarse && navigator.canShare?.({ files })) {
      await navigator.share({ files })
      return
    }
  } catch (err) {
    if (err?.name === 'AbortError') return // closed by the visitor
  }
  saveFile(text, name)
}

// The file is made of the world as it is at the press, which another page may have changed since the dialog was
// opened. Where that is not what the dialog said, the dialog says it anew, and nothing is handed over.
let sharing = false
async function handOver(forStudio) {
  if (sharing) return
  const said = dialogSaid
  compare(false) // from the first map or a walk, where another page's world has to wait, to this one as it is now
  const map = refreshWorldFileDialog(true)
  if (dialogSaid !== said) {
    $('error').textContent = 'ほかの画面で、この世界が変わりました。見なおしてから、もう一度おしてね。'
    return
  }
  const text = forStudio ? JSON.stringify({ format: STUDIO_FORMAT, ...JSON.parse(design()) }) : map
  if (text === null) return
  sharing = true
  try {
    await deliverMapFile(text, mapFileName(forStudio ? '-つづき用' : ''))
  } finally {
    sharing = false
  }
}

// ---- Reading: a file, and what the device kept.
const READ_WORDS = {
  too_large: 'このファイルは大きすぎて読めませんでした',
  damaged: 'ファイルがこわれていて読めませんでした',
  work_file: 'これは建物1つの「作品」ファイルのため、「作品」から開いてください',
  other_program: '別のソフトのファイルのため、この画面では読めませんでした',
  other_land: '前の土地や別の地図でつくったファイルのため開けませんでした',
  version: 'この地図は新しい形のファイルのため、この画面では開けませんでした',
  studio_version: 'ちがう版のスタジオでつくった世界のため、この画面では開けませんでした',
  buildings_unsupported: 'この地図に入っている建物は、この画面ではまだ見せられないため開けませんでした',
  building_invalid: 'この地図に入っている建物の中に、この画面では見せられない部品や形があるため開けませんでした',
  unknown_ground: 'この地図に入っている地面の種類を、この画面では見せられないため開けませんでした',
  unknown_standing: 'この地図に入っている置かれた物を、この画面では見せられないため開けませんでした',
  protected: 'もとからある建物や入口のところを変えている地図のため開けませんでした',
  unsupported: '水の上や急な坂に置けない物が入っている地図のため開けませんでした',
  unknown_part: 'この地図の中に、この画面では読めない内容が入っているため開けませんでした',
  world: 'つくった世界として読めませんでした',
}
const cannotRead = (reason) => ({
  error: (READ_WORDS[reason] ?? READ_WORDS.unknown_part) + '（いまの世界はそのままです）。',
})

// The world in a text, { next, levels, buildings, names, view }, or { error }: why it cannot be opened here.
// A map of the game is made into a design and goes in by the same door as what the device kept, so what can be opened
// today can be opened again tomorrow.
function readDesign(text) {
  const map = fromGameMap(text, {
    land: gameLand,
    allowBuildings: ROOM_MEASURES,
    checkBuildingFn: ROOM_MEASURES ? (b) => savingReadBuilding(b, true) : null,
    limit: ROOM_MEASURES ? DESIGN_V4_LIMIT : MAX_MAP_BYTES,
  })
  if (map.reason === 'not_map') return readStudioDesign(map.other)
  if (!map.ok) return cannotRead(map.reason)
  const { heights, cells, title, author, buildings } = map
  const made = {
    version: ROOM_MEASURES ? 4 : 2,
    seed: data.seed,
    revision: data.revision,
    heights,
    cells,
    title,
    author,
  }
  return { ...readStudioDesign(ROOM_MEASURES ? { ...made, buildings } : made), view: null }
}
const DESIGN_KEYS = ['format', 'version', 'seed', 'revision', 'heights', 'cells', 'camera', 'title', 'author']
if (ROOM_MEASURES) DESIGN_KEYS.push('buildings')
function readStudioDesign(d) {
  if (![undefined, STUDIO_FORMAT].includes(d.format) || d.version === undefined || d.seed === undefined)
    return cannotRead('other_program')
  if (d.seed !== data.seed || d.revision !== data.revision) return cannotRead('other_land')
  if (!(ROOM_MEASURES ? [4] : [1, 2, 3]).includes(d.version)) return cannotRead('studio_version')
  if (!Object.keys(d).every((key) => DESIGN_KEYS.includes(key))) return cannotRead('unknown_part')
  try {
    const heights = d.version === 1 ? [] : d.heights
    if (worldRefusal(gameLand, heights, d.cells, d.version === 3 ? RUG : STONES)) throw Error()
    const levels = new Map(heights.map(([x, z, h]) => [corner(x, z), h])),
      next = new Map(d.cells.map(([x, z, g, o]) => [cell(x, z), addItem(g, o)])),
      buildings = ROOM_MEASURES ? d.buildings.map((b) => savingReadBuilding(b, true)) : []
    if (!buildings.every((b) => b && !savingCellsUnder(b).some(locked))) throw Error()
    if (ROOM_MEASURES && !savingWorldFits(buildings, levels, next)) throw Error()
    // The view never decides whether a world can be read. bounds() brings it where it may be.
    const seen = Array.isArray(d.camera) && d.camera.length === 5 && d.camera.every(Number.isFinite)
    const [x, z, span, a, p] = seen ? d.camera : townView()
    return { next, levels, buildings, names: readNames(d), view: { x, z, span, a: a % (2 * PI), p } }
  } catch {
    return cannotRead('world')
  }
}

function wireWorldFile() {
  for (const id of ['mapTitle', 'mapAuthor']) {
    $(id).oninput = nameWorld
    $(id).onkeydown = (e) => {
      if (enterKey(e)) e.target.blur()
    }
  }
  $('save').onclick = () => handOver(false)
  $('saveStudio').onclick = () => handOver(true)
  $('mapShowSpot').onclick = showRefusalSpot
}
