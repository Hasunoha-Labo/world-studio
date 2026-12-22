// The shared text rule (cleanText in world/shared/work.mjs): what the shelf cannot show is refused, and
// what people write is not. Expected answers come from what the characters are, over all of Unicode.
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { cleanText } from '../../world/shared/work.mjs'
import { anyText, random } from './samples.mjs'

const SEED = Number(process.env.SEED ?? Math.floor(Math.random() * 1e9))
const MAX = 40
const accepts = (text) => cleanText(text, MAX, 1) !== null
const show = (text) => `SEED=${SEED} ${[...text].map((c) => 'U+' + c.codePointAt(0).toString(16)).join(' ')}`

// Letters, digits, punctuation and symbols that Unicode does not call ignorable; and everything that has
// nothing to show by itself: spaces, controls, joiners, fillers and combining marks.
const VISIBLE = /^[\p{L}\p{N}\p{P}\p{S}]$/u
const IGNORABLE = /^\p{Default_Ignorable_Code_Point}$/u
const BLANK = /^[\p{Z}\p{Cc}\p{Cf}\p{M}]$/u
const visible = []
const blank = []
const surrogates = []
for (let code = 0; code < 0x110000; code++) {
  const c = String.fromCodePoint(code)
  if (code >= 0xd800 && code < 0xe000) surrogates.push(c)
  else if (IGNORABLE.test(c) || BLANK.test(c)) blank.push(c)
  else if (VISIBLE.test(c)) visible.push(c)
}
const mix = (r, list, max) => Array.from({ length: 1 + r.below(max) }, () => r.pick(list))

describe('text the shelf shows', () => {
  test('one character is accepted exactly when it shows by itself', () => {
    assert.ok(visible.length > 100000 && blank.length > 2000)
    assert.deepEqual(visible.filter((c) => !accepts(c)).map(show), [])
    assert.deepEqual(blank.filter(accepts).map(show), [])
  })

  test('any number of characters that do not show is still nothing to see', () => {
    const r = random(SEED)
    for (let i = 0; i < 20000; i++) {
      const parts = mix(r, blank, 12)
      assert.ok(!accepts(parts.join('')), show(parts.join('')))
      parts.splice(r.below(parts.length + 1), 0, r.pick(visible))
      assert.ok(accepts(parts.join('')), show(parts.join('')))
    }
  })

  test('half of a surrogate pair is refused wherever it is, and whole pairs are not', () => {
    const r = random(SEED)
    for (let i = 0; i < 20000; i++) {
      const parts = mix(r, visible, 12)
      assert.ok(accepts(parts.join('')), show(parts.join('')))
      // Between whole characters a half cannot meet its other half.
      parts.splice(r.below(parts.length + 1), 0, r.pick(surrogates))
      assert.ok(!accepts(parts.join('')), show(parts.join('')))
    }
  })

  test('accepted text survives UTF-8 and a second reading unchanged', () => {
    const r = random(SEED)
    let accepted = 0
    for (let i = 0; i < 20000; i++) {
      const text = cleanText(anyText(r, 12), MAX, 1)
      if (text === null) continue
      accepted++
      assert.equal(Buffer.from(text).toString(), text, show(text))
      assert.equal(cleanText(text, MAX, 1), text, show(text))
    }
    assert.ok(accepted > 1000, `SEED=${SEED} ${accepted}`)
  })

  test('names and titles people write are kept as they are', () => {
    const samples = ['灯台の宿', 'か\u3099っこう', '葛\u{e0100}城', 'ﾊﾟﾝ屋', '〆', 'ー', '❤️', '1️⃣', '🇯🇵', '👍🏽', '🏠🌊']
    samples.push('Jose\u0301', 'Nguyễn Thị', 'हिन्दी', 'ภาษาไทย', 'עִבְרִית', 'العربية', '한국어', 'x̱ʷməθkʷəy̓əm')
    for (const text of samples) assert.equal(cleanText(text, 20, 1), text.normalize('NFC'), show(text))
  })

  test('an empty note is fine; a note of fillers is refused like a title', () => {
    assert.equal(cleanText('', MAX), '')
    assert.equal(cleanText(' \n\u200b', MAX), '')
    assert.equal(cleanText('\u3164', MAX), null)
  })
})
