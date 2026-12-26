// Which browser features the studio pages use, and since when browsers have them.
//
// compat.spec.cjs asks used() what the sources use now, and refuses whatever compat.json does not
// answer for. To look something new up, fetch MDN's browser-compat-data and write the table again:
//   curl -LO https://unpkg.com/@mdn/browser-compat-data/data.json && node world/compat.mjs data.json
// It refuses a feature that is newer than the oldest browsers named in compat.json (`floor`), unless
// the name is the page's own (`own`) or the page is right without it (`spared`, with the reason).
// `apart`: the page's own names that only interfaces have which no such browser knows.
// `absent`: what those browsers lack of things that share a name with something the page does use,
// `Iterator.map` for `Array.map`. The browser tests run with all of it taken away.
import { execFileSync } from 'node:child_process'
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { transform } from 'esbuild'

const here = fileURLToPath(new URL('.', import.meta.url))
const COMPAT = '__compat'
const TABLE = here + 'compat.json'
const read = (name) => readFileSync(here + name, 'utf8')
const files = (end) => readdirSync(here).filter((name) => name.endsWith(end) && !name.startsWith('Goccha-'))
const SCRIPTS = [
  ...files('.js'),
  'shared/work.mjs',
  'shared/exterior.mjs',
  'shared/building.mjs',
  'shared/game-map.mjs',
]
const MARKUP = files('.html').filter((name) => !/region|inline/.test(name))

export const table = () => JSON.parse(read('compat.json'))
// The versions of `floor` as esbuild names its targets.
const targets = (floor) =>
  Object.entries(floor).map(([browser, version]) => (browser === 'safari_ios' ? 'ios' : browser) + version)

// Syntax that a browser of `floor` cannot read: esbuild rewrites it for that browser, and only it.
export async function newSyntax(floor) {
  const sources = [...SCRIPTS.map((name) => [name, 'js']), ...files('.css').map((name) => [name, 'css'])]
  const found = await Promise.all(
    sources.map(async ([name, loader]) => {
      // Asked for a browser by name, esbuild takes `\p{…}` for unknown to all of them; regexpFeatures looks at it.
      const source = read(name).replaceAll('\\p{', 'p{')
      const [plain, old] = await Promise.all(
        ['esnext', targets(floor)].map((target) => transform(source, { loader, target, logLevel: 'silent' })),
      )
      const lines = plain.code.split('\n')
      const rewritten = old.code.split('\n').find((line, k) => line !== lines[k])
      return rewritten === undefined ? [] : [name + ': ' + rewritten.trim()]
    }),
  )
  return found.flat()
}

// Every name the scripts read or set on an object, and every free name. Most are the page's own;
// which of them a browser gives a meaning to is asked of the browser (compat.spec.cjs) or of MDN.
function namesOf(kinds) {
  const rule = { id: 'names', language: 'js', rule: { any: kinds.map((kind) => ({ kind })) } }
  const out = execFileSync(
    'npx',
    [
      'ast-grep',
      'scan',
      '--inline-rules',
      JSON.stringify(rule),
      '--json=compact',
      ...SCRIPTS.map((name) => here + name),
    ],
    { cwd: here + '..', maxBuffer: 1 << 28, encoding: 'utf8' },
  )
  return new Set(JSON.parse(out).map((match) => match.text))
}

// What a regular expression needs, by the names MDN has for it.
const REGEXP = [
  ['lookbehind_assertion', /\(\?<[=!]/],
  ['named_capturing_group', /\(\?<[^=!]/],
  ['unicode_character_class_escape', /\\p\{/i],
  ['modifier', /\(\?[-ims]+:/],
]
const FLAGS = { d: 'hasIndices', s: 'dotAll', v: 'unicodeSets', y: 'sticky' }
const regexpFeatures = (text) => [
  ...REGEXP.filter(([, sign]) => sign.test(text)).map(([name]) => 'regexp ' + name),
  ...Object.keys(FLAGS)
    .filter((flag) => text.slice(text.lastIndexOf('/')).includes(flag))
    .map((flag) => 'regexp ' + FLAGS[flag]),
]

function cssFeatures(source) {
  const css = source.replaceAll(/\/\*[\s\S]*?\*\//g, '')
  const out = new Set()
  for (const [, property, value] of css.matchAll(/([-\w]+)\s*:\s*([^;{}]+)(?=[;}])/g)) {
    if (property.startsWith('--')) continue
    out.add('property ' + property)
    const plain = value.replaceAll(/'[^']*'|url\([^)]*\)/g, ' ')
    for (const [, name] of plain.matchAll(/(?<![-\w#.])(-?[a-z][-a-z]*)(?=\()/g)) out.add('function ' + name)
    for (const [, unit] of plain.matchAll(/(?<![-\w#])[\d.]+([a-z]+)/g)) out.add('unit ' + unit)
    for (const [word] of plain.matchAll(/(?<![-\w#.])-?[a-z][-a-z]*(?![-\w(])/g))
      out.add('value ' + property + ' ' + word)
  }
  for (const [, prelude] of css.matchAll(/([^;{}]+)\{/g)) {
    const at = prelude.match(/@([-a-z]+)/)
    if (at) {
      out.add('at-rule ' + at[1])
      for (const [, feature] of prelude.matchAll(/\(\s*([-a-z]+)/g)) out.add('media ' + feature)
    } else for (const [, name] of prelude.matchAll(/:{1,2}([-a-z]+)/g)) out.add('selector ' + name)
  }
  return out
}

function markupFeatures(source) {
  const out = new Set()
  for (const [, element, rest] of source.matchAll(/<([a-z]+)((?:\s+[-\w:]+(?:="[^"]*")?)*)\s*\/?>/g)) {
    out.add('element ' + element)
    for (const [, name] of rest.matchAll(/([-\w:]+)(?:="[^"]*")?/g))
      if (!/^(aria|data)-/.test(name)) out.add('attribute ' + element + ' ' + name)
  }
  return out
}

export function used() {
  const gather = (names, features) => new Set(names.flatMap((name) => [...features(read(name))]))
  return {
    names: namesOf([
      'property_identifier',
      'identifier',
      'shorthand_property_identifier',
      'shorthand_property_identifier_pattern',
    ]),
    words: new Set([...namesOf(['string_fragment'])].filter((text) => /^[a-z]{3,}$/.test(text))),
    regexps: new Set([...namesOf(['regex'])].flatMap(regexpFeatures)),
    css: gather(files('.css'), cssFeatures),
    markup: gather(MARKUP, markupFeatures),
  }
}

// ---- Looking things up in browser-compat-data.
const newer = (a, b) => {
  const [x, y] = [a, b].map((v) => v.split('.').map(Number))
  return x[0] - y[0] || (x[1] ?? 0) - (y[1] ?? 0)
}
// Since when each browser of `floor` has a feature; null where it does not have it.
function since(node, floor) {
  return Object.fromEntries(
    Object.keys(floor).map((browser) => {
      const said = [node[COMPAT].support[browser] ?? []].flat()
      const whole = said.find((s) => !s.flags && !s.prefix && !s.alternative_name && !s.version_removed)
      const version = whole?.version_added
      return [browser, typeof version === 'string' && version !== 'preview' ? version.replace('≤', '') : null]
    }),
  )
}
export const tooNew = (support, floor) =>
  Object.keys(floor).filter((browser) => !support[browser] || newer(support[browser], floor[browser]) > 0)

function lookUp(data) {
  const at = (path) => path.reduce((node, key) => node?.[key], data)
  // Every feature below `root` whose last name is one of `names`, as [path, node].
  const below = (root, names, depth) => {
    const out = []
    const walk = (node, path, left) => {
      for (const [key, child] of Object.entries(node)) {
        if (key === COMPAT || typeof child !== 'object') continue
        if (names.includes(key) && child[COMPAT]) out.push([[...path, key].join('.'), child])
        if (left > 1) walk(child, [...path, key], left - 1)
      }
    }
    walk(at(root.split('.')), root.split('.'), depth)
    return out
  }
  const one = (...paths) => {
    const found = paths.map((path) => [path.join('.'), at(path)]).find(([, node]) => node?.[COMPAT])
    return found ? [found] : []
  }
  return (feature) => {
    const [kind, a, b] = feature.split(' ')
    if (kind === 'name') {
      const handled = a.startsWith('on') ? below('api', [a.slice(2) + '_event'], 2) : []
      if (handled.length) return handled
      const found = [
        ...below('api', [a, a + '_static'], 2),
        ...below('javascript.builtins', [a, a + '_static'], 3),
        ...one(['javascript', 'functions', a]),
      ]
      // Function.prototype / Object.prototype is ES1, listed under Function.prototype in MDN.
      if (!found.length && a === 'prototype') return one(['javascript', 'builtins', 'Function'])
      // The constants of WebGL are not listed one by one.
      return found.length || !/^[A-Z][A-Z0-9_]+$/.test(a) ? found : one(['api', 'WebGL2RenderingContext'])
    }
    if (kind === 'regexp') return one(['javascript', 'regular_expressions', a], ['javascript', 'builtins', 'RegExp', a])
    if (kind === 'event') return below('api', [a + '_event'], 2)
    if (kind === 'property') return one(['css', 'properties', a])
    if (kind === 'value') return one(['css', 'properties', a, b])
    if (kind === 'function') return below('css.types', [a], 3)
    if (kind === 'unit')
      return /^[dsl]v[hw]$/.test(a)
        ? one(['css', 'types', 'length', 'viewport_percentage_units_dynamic'])
        : below('css.types', [a], 3)
    if (kind === 'at-rule') return one(['css', 'at-rules', a])
    if (kind === 'media') return one(['css', 'at-rules', 'media', a.replace(/^(min|max)-/, '')])
    if (kind === 'selector') return one(['css', 'selectors', a])
    if (kind === 'element') return one(['html', 'elements', a], ['svg', 'elements', a])
    return one(['html', 'elements', a, b], ['html', 'global_attributes', b], ['svg', 'elements', a, b])
  }
}

function write(from) {
  const data = JSON.parse(readFileSync(from, 'utf8'))
  const { __meta: about } = data
  const { floor, own, spared } = table()
  const find = lookUp(data)
  const now = used()
  const old = ([, node]) => !tooNew(since(node, floor), floor).length
  // What only a newer browser has the interface for is reached through that interface's own name.
  const within = ([path]) => {
    const of = path.split('.').slice(0, -1)
    const node = of.reduce((up, key) => up?.[key], data)
    return !node?.[COMPAT] || of.length < 2 || old([path, node])
  }
  const refused = [],
    unlisted = [],
    apart = [],
    asked = new Set(),
    absent = new Set(),
    features = {}
  for (const [feature, mayBeOwn] of [
    ...[...now.names].map((name) => ['name ' + name, true]),
    ...[...now.words].map((name) => ['event ' + name, true]),
    ...[...now.regexps, ...now.css, ...now.markup].map((name) => [name, false]),
  ]) {
    asked.add(feature)
    const found = find(feature)
    if (!found.length) {
      // A name MDN does not know is the page's own. Anything else is listed, so that it is seen.
      if (!mayBeOwn) unlisted.push(feature)
      continue
    }
    const good = found.filter(old)
    for (const entry of found)
      if (!old(entry) && within(entry) && /^(api|javascript)\./.test(entry[0])) absent.add(entry[0])
    if (good.length)
      features[feature] = Object.keys(floor)
        .map((browser) =>
          good.map(([, node]) => since(node, floor)[browser]).reduce((a, b) => (newer(a, b) > 0 ? a : b)),
        )
        .join(' ')
    else if (own.includes(feature.slice(5)) || feature in spared) continue
    else if (!found.some(within)) apart.push(feature)
    else
      refused.push(
        feature + ': ' + found.map(([path, node]) => path + ' ' + JSON.stringify(since(node, floor))).join('; '),
      )
  }
  // A note that no longer says anything goes.
  for (const feature of [...own.map((name) => 'name ' + name), ...Object.keys(spared)]) {
    const found = find(feature)
    if (!asked.has(feature) || !found.length || found.some(old)) refused.push(feature + ': needs no note')
  }
  for (const line of refused) console.error('refused  ' + line)
  if (refused.length) process.exitCode = 1
  const sorted = (object) => Object.fromEntries(Object.entries(object).toSorted(([a], [b]) => (a < b ? -1 : 1)))
  const source = '@mdn/browser-compat-data ' + about.version + ', ' + about.timestamp.slice(0, 10)
  writeFileSync(
    TABLE,
    JSON.stringify(
      {
        source,
        floor,
        own,
        spared,
        unlisted: unlisted.toSorted(),
        apart: apart.toSorted(),
        absent: [...absent].toSorted(),
        features: sorted(features),
      },
      null,
      2,
    ) + '\n',
  )
}
if (process.argv[1] === fileURLToPath(import.meta.url)) write(process.argv[2])
