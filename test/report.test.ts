import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, test } from 'vitest'

import { report } from '../scripts/gloss-report.js'
import { GLOSS_ENTRIES } from '../src/gloss-data.js'

/**
 * The passages in test/passages/ are the evaluation corpus: eight sets of
 * eight or nine paragraphs each, spanning news, recipes, legal boilerplate,
 * email, fiction, medical advice, sport, science, technical documentation and
 * assembly instructions. They exist because the only way to find out that
 * "medium" glosses as 媒体 and "Stir" as 骚动 is to read a page of English
 * through the font.
 *
 * Every gloss pinned below was wrong at some point and was fixed by hand or
 * by a rule in scripts/generate-gloss-data.py. A regeneration that reverts one
 * fails here rather than silently shipping.
 */
const passagesDir = path.resolve(import.meta.dirname, 'passages')

describe('passage corpus', () => {
  const files = readdirSync(passagesDir).filter((name) => name.endsWith('.txt'))

  test('covers a range of registers', () => {
    expect(files.length).toBeGreaterThanOrEqual(8)
  })

  test('glosses roughly half of running English', () => {
    // The rest is the closed-class grammar the font deliberately leaves plain
    // plus proper nouns, which is the shape of English rather than a gap in
    // the dictionary. A sharp drop means the vocabulary lost something.
    let glossed = 0
    let words = 0
    for (const name of files) {
      const text = readFileSync(path.join(passagesDir, name), 'utf-8')
      for (const token of report(text, { sentenceCase: true })) {
        if (!/^[A-Za-z]+$/.test(token.text)) continue
        words++
        if (token.gloss) glossed++
      }
    }
    expect(words).toBeGreaterThan(1500)
    expect(glossed / words).toBeGreaterThan(0.5)
  })

  test('every character in the corpus has a glyph', () => {
    // A codepoint the font does not cover falls back to another font
    // mid-word, at a different weight and baseline — which is what made
    // "Saturday’s" look broken.
    const missing = new Set<string>()
    for (const name of files) {
      const text = readFileSync(path.join(passagesDir, name), 'utf-8')
      for (const char of text) {
        const cp = char.codePointAt(0)!
        if (char === '\n' || (cp >= 0x20 && cp <= 0x7e)) continue
        missing.add(char)
      }
    }
    // The corpus is deliberately plain ASCII; anything else would need a
    // matching entry in GLOSSABLE_PUNCTUATION.
    expect([...missing]).toEqual([])
  })
})

describe('glosses that were wrong once', () => {
  const glosses = new Map(GLOSS_ENTRIES.map((e) => [e.word, e.gloss]))

  test.each([
    // ECDICT's first sense, which is a dictionary's rather than a page's
    ['natural', '自然的'],
    ['medical', '医疗的'],
    ['current', '目前的'],
    ['fine', '好的'],
    ['specific', '具体的'],
    ['stable', '稳定的'],
    // definitions standing in for words
    ['twin', '双胞胎'],
    ['coach', '教练'],
    ['feature', '特征'],
    // the noun sense of a verb, and vice versa
    ['grow', '生长'],
    ['drop', '下降'],
    ['cook', '烹调'],
    // the everyday sense, not the worship register's
    ['rest', '休息'],
    ['power', '力量'],
    ['judge', '法官'],
    ['serve', '服务'],
    // technical vocabulary read as its 19th-century sense
    ['cache', '缓存'],
    ['file', '文件'],
    ['version', '版本'],
  ])('%s → %s', (word, gloss) => {
    expect(glosses.get(word)).toBe(gloss)
  })

  test('inflections inherit a curated correction', () => {
    // Chinese does not inflect, so fixing "grow" has to fix grew and growing.
    for (const word of ['grew', 'grown', 'growing']) {
      expect(glosses.get(word)).toBe(glosses.get('grow'))
    }
    for (const word of ['dropped', 'drops', 'dropping']) {
      expect(glosses.get(word)).toBe(glosses.get('drop'))
    }
  })

  test('no gloss is a causative frame or a dictionary aside', () => {
    const bad = GLOSS_ENTRIES.filter(
      (entry) =>
        // 使 leading a long token is the frame ECDICT wraps a verb in; at
        // three characters or fewer it is a word — 使用者, 使命.
        (entry.gloss.startsWith('使') && entry.gloss.length >= 4) ||
        entry.gloss.includes('或'),
    )
    expect(bad.map((entry) => `${entry.word}→${entry.gloss}`)).toEqual([])
  })
})
