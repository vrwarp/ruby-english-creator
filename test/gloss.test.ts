import { readFileSync } from 'node:fs'
import path from 'node:path'
import { beforeAll, describe, expect, test } from 'vitest'
import {
  CURATED_GLOSS_ENTRIES,
  GLOSS_ENTRIES,
  withOverlay,
} from '../src/gloss-data.js'
import { WORSHIP_OVERLAY } from '../src/gloss-overlay-worship.js'
import {
  DEFAULT_GLOSS_LAYOUT,
  GLOSS_BMP_PUA_END,
  GLOSS_PUA_START,
  GLOSS_SUPP_PUA_END,
  GLOSS_SUPP_PUA_START,
  buildGlossPlan,
  composeAsciiGlyph,
  composeWordGlyph,
  glossBaseline,
  planWordComponents,
  titleCase,
} from '../src/gloss.js'
import { FontEngine, loadFont } from '../src/font.js'

const projectRoot = path.resolve(import.meta.dirname, '..')
const fontsDir = path.join(projectRoot, 'resources/fonts')

describe('gloss dataset', () => {
  test('words are unique lowercase ASCII', () => {
    const seen = new Set<string>()
    for (const entry of GLOSS_ENTRIES) {
      expect(entry.word).toMatch(/^[a-z]+$/)
      expect(seen.has(entry.word)).toBe(false)
      seen.add(entry.word)
    }
  })

  test('glosses are Han characters', () => {
    for (const entry of GLOSS_ENTRIES) {
      expect(entry.gloss).toMatch(/^\p{Script=Han}+$/u)
      for (const alt of entry.alternates ?? []) {
        expect(alt.gloss).toMatch(/^\p{Script=Han}+$/u)
      }
    }
  })

  test('inflected forms take the sense of their own part of speech', () => {
    // ECDICT lists senses noun-first, so taking the first line gave verb
    // forms their noun's meaning: "looms" was 织布机, a weaving machine, and
    // "bred" was 种类, a breed. The generator now re-extracts each inflection
    // against the part of speech the inflection necessarily is.
    const glosses = new Map(
      GLOSS_ENTRIES.map((entry) => [entry.word, entry.gloss]),
    )
    const nounSenses: [string, string][] = [
      ['looms', '织布机'],
      ['bred', '种类'],
      ['pastured', '牧场'],
      ['pitched', '程度'],
      ['carries', '进位'],
      ['funding', '基金'],
    ]
    for (const [word, nounSense] of nounSenses) {
      expect(glosses.get(word)).toBeDefined()
      expect(glosses.get(word)).not.toBe(nounSense)
    }
  })

  test('closed-class function words stay unglossed', () => {
    // The font glosses vocabulary, not grammar: a preposition's Chinese
    // equivalent depends on the construction, and a copula's is nothing at
    // all. Both layers of the dictionary have to honour that — the generator
    // reads the same list, so this catches a regeneration that lets them
    // back in as much as it catches a hand-added entry.
    const classes = JSON.parse(
      readFileSync(path.join(projectRoot, 'src/function-words.json'), 'utf-8'),
    ) as Record<string, string[]>
    const functionWords = new Set(
      Object.entries(classes)
        .filter(([name]) => !name.startsWith('_'))
        .flatMap(([, words]) => words),
    )
    expect(functionWords.size).toBeGreaterThan(50)

    const glossed = GLOSS_ENTRIES.filter((entry) =>
      functionWords.has(entry.word),
    )
    expect(glossed.map((entry) => `${entry.word}→${entry.gloss}`)).toEqual([])
  })

  test('curated vocabulary covers every word the shaping check needs', () => {
    // CI shapes a curated-only build (`--vocabulary curated`), so every word
    // verify-gloss-shaping.py looks up in the gloss map must be curated —
    // otherwise the check fails with a KeyError instead of a real verdict.
    const script = readFileSync(
      path.join(projectRoot, 'scripts/verify-gloss-shaping.py'),
      'utf-8',
    )
    const needed = [...script.matchAll(/gloss_map\["([a-z]+)"\]/g)].map(
      (match) => match[1],
    )
    expect(needed.length).toBeGreaterThan(0)
    const curated = new Set(CURATED_GLOSS_ENTRIES.map((entry) => entry.word))
    expect(needed.filter((word) => !curated.has(word))).toEqual([])
  })

  test('the default vocabulary reads words in their everyday sense', () => {
    // This project began as a hymn-sheet tool, and its curated dictionary was
    // a worship register wearing a general dictionary's clothes: rest was
    // 安息, power 能力, judge 审判. That is right for a psalm and wrong for
    // every news article, so the register moved to an opt-in overlay.
    const glosses = new Map(
      GLOSS_ENTRIES.map((entry) => [entry.word, entry.gloss]),
    )
    for (const entry of WORSHIP_OVERLAY) {
      expect(glosses.get(entry.word)).toBeDefined()
      expect(glosses.get(entry.word)).not.toBe(entry.gloss)
    }
  })

  test('the worship overlay re-glosses in place', () => {
    // Vocabulary order decides which words a size-capped build keeps, so an
    // overlay must replace glosses without moving the words.
    const overlaid = withOverlay(GLOSS_ENTRIES, WORSHIP_OVERLAY)
    expect(overlaid.map((entry) => entry.word)).toEqual(
      GLOSS_ENTRIES.map((entry) => entry.word),
    )
    const glosses = new Map(overlaid.map((entry) => [entry.word, entry.gloss]))
    expect(glosses.get('rest')).toBe('安息')
    expect(glosses.get('word')).toBe('话语')
    // Words outside the register keep their everyday sense.
    expect(glosses.get('doctor')).toBe('医生')
  })

  test('causative frames are unwrapped, not glossed', () => {
    // ECDICT spells out a causative English says in one word — 使失望 for
    // "disappoint" — and the frame is noise above the word. Stripping it is
    // also what keeps these verbs in the font at all: rejecting the frame
    // outright dropped a few hundred of them.
    const glosses = new Map(
      GLOSS_ENTRIES.map((entry) => [entry.word, entry.gloss]),
    )
    for (const word of ['disappoint', 'confuse', 'enable', 'frighten']) {
      expect(glosses.get(word)).toBeDefined()
      expect(glosses.get(word)!.startsWith('使')).toBe(false)
    }
    // But a plainly worded sense on the same line still wins: "fix" leads
    // with 使固定 and means 修理.
    expect(glosses.get('fix')).toBe('修理')
  })

  test('always-capitalised words are marked as such', () => {
    // The font reads a mid-sentence capital as a proper name and leaves it
    // plain. Months and weekdays are capitals everywhere, so without the flag
    // "on Sunday" and "in September" would silently lose their gloss.
    const flagged = new Set(
      CURATED_GLOSS_ENTRIES.filter((entry) => entry.capitalised).map(
        (entry) => entry.word,
      ),
    )
    for (const word of [
      'sunday',
      'saturday',
      'january',
      'september',
      'december',
    ]) {
      expect(flagged.has(word)).toBe(true)
    }
    // And nothing that is an ordinary lowercase word carries it.
    expect(flagged.has('bank')).toBe(false)
  })

  test('alternate contexts reference vocabulary words', () => {
    // Context words must be entries themselves so the trigger still matches
    // after the context word has been ligated by its own lookup.
    const words = new Set(GLOSS_ENTRIES.map((entry) => entry.word))
    for (const entry of GLOSS_ENTRIES) {
      for (const alt of entry.alternates ?? []) {
        expect(words.has(alt.before)).toBe(true)
        expect(alt.gloss).not.toBe(entry.gloss)
      }
    }
  })
})

describe('buildGlossPlan()', () => {
  const plan = buildGlossPlan(GLOSS_ENTRIES)

  test('emits one job per composite and one map row per word', () => {
    const expectedJobs = GLOSS_ENTRIES.reduce(
      (sum, entry) => sum + 2 + 2 * (entry.alternates?.length ?? 0),
      0,
    )
    expect(plan.jobs).toHaveLength(expectedJobs)
    expect(plan.map).toHaveLength(GLOSS_ENTRIES.length)
  })

  test('assigns unique PUA codepoints from U+E100', () => {
    const codepoints = plan.jobs.map((job) => job.codepoint)
    expect(new Set(codepoints).size).toBe(codepoints.length)
    let inSupplementary = 0
    for (const codepoint of codepoints) {
      const cp = parseInt(codepoint.replace('U+', ''), 16)
      const inBmpPua = cp >= GLOSS_PUA_START && cp <= GLOSS_BMP_PUA_END
      const inSuppPua = cp >= GLOSS_SUPP_PUA_START && cp <= GLOSS_SUPP_PUA_END
      expect(inBmpPua || inSuppPua).toBe(true)
      if (inSuppPua) inSupplementary++
    }
    // The 9th-grade vocabulary overflows the BMP PUA into plane 15.
    expect(inSupplementary).toBeGreaterThan(0)
  })

  test('generated vocabulary merges under the curated entries', () => {
    expect(GLOSS_ENTRIES.length).toBeGreaterThan(9000)
    // Curated entries come first and keep their hand-checked glosses.
    const merged = new Map(GLOSS_ENTRIES.map((e) => [e.word, e]))
    for (const curated of CURATED_GLOSS_ENTRIES) {
      expect(merged.get(curated.word)).toBe(curated)
    }
  })

  test('map rows carry distinct lower/title composites and alternates', () => {
    const bank = plan.map.find((row) => row.word === 'bank')!
    expect(bank.lower).not.toBe(bank.title)
    expect(bank.alternates).toHaveLength(1)
    expect(bank.alternates[0].before).toBe('river')
    const bankJobs = plan.jobs.filter((job) =>
      [
        bank.lower,
        bank.title,
        bank.alternates[0].lower,
        bank.alternates[0].title,
      ].includes(job.codepoint),
    )
    expect(bankJobs.map((job) => job.text)).toEqual([
      'bank',
      'Bank',
      'bank',
      'Bank',
    ])
    expect(bankJobs.map((job) => job.gloss)).toEqual([
      '银行',
      '银行',
      '河岸',
      '河岸',
    ])
  })

  test('titleCase()', () => {
    expect(titleCase('bank')).toBe('Bank')
    expect(titleCase('hallelujah')).toBe('Hallelujah')
  })
})

describe('glyph composition', () => {
  let baseEngine: FontEngine
  let glossEngine: FontEngine

  beforeAll(() => {
    baseEngine = loadFont(path.join(fontsDir, 'PT_Sans-Narrow-Web-Regular.ttf'))
    glossEngine = loadFont(path.join(fontsDir, 'DroidSansFallbackFull.ttf'))
  })

  test('composite advance covers both the word and the gloss', () => {
    const layout = DEFAULT_GLOSS_LAYOUT
    // Word wider than gloss:
    const hallelujah = composeWordGlyph(
      baseEngine,
      glossEngine,
      'hallelujah',
      '哈利路亚',
      layout,
    )
    // Gloss wider than word:
    const go = composeWordGlyph(baseEngine, glossEngine, 'go', '去', layout)

    for (const composed of [hallelujah, go]) {
      expect(composed.d.length).toBeGreaterThan(0)
      expect(composed.advance).toBeGreaterThan(0)
    }
    const goWordWidth = baseEngine.getWidth('go', {
      fontSize: layout.baseFontSize,
      kerning: true,
    })
    const goGlossWidth = glossEngine.getWidth('去', {
      fontSize: layout.glossFontSize,
      kerning: true,
    })
    expect(go.advance).toBeGreaterThanOrEqual(goWordWidth)
    expect(go.advance).toBeGreaterThanOrEqual(goGlossWidth)
  })

  test('gloss ink sits above the Latin baseline', () => {
    const layout = DEFAULT_GLOSS_LAYOUT
    const glossOnly = glossEngine.font
      .getPath(
        '爱',
        0,
        layout.glossTop + glossEngine.ascenderAt(layout.glossFontSize),
        layout.glossFontSize,
      )
      .getBoundingBox()
    expect(glossOnly.y1).toBeGreaterThanOrEqual(0)
    expect(glossOnly.y2).toBeLessThan(
      layout.baselineY - layout.baseFontSize / 2,
    )
  })

  test('every character of the word gets a component', () => {
    // PT Sans Narrow ligates fi and fl, so opentype's stringToGlyphs returns
    // four glyphs for the five characters of "flock". Pairing that run with
    // the characters by index shifted every letter after the ligature and
    // dropped the last one — "flock" rendered as "floc" — across the 1,218
    // composites containing one of those pairs.
    for (const [word, gloss] of [
      ['flock', '羊群'],
      ['find', '找到'],
      ['first', '第一'],
      ['fly', '飞'],
      ['sacrifice', '牺牲'],
      ['Flock', '羊群'],
      ['love', '爱'],
      ['hallelujah', '哈利路亚'],
    ] as const) {
      const { parts, advance } = planWordComponents(
        baseEngine,
        glossEngine,
        word,
        gloss,
        DEFAULT_GLOSS_LAYOUT,
      )
      const base = parts.filter((part) => part.row === 'base')
      const above = parts.filter((part) => part.row === 'gloss')
      expect(base.map((part) => part.char).join('')).toBe(word)
      expect(above.map((part) => part.char).join('')).toBe(gloss)

      // Positions advance monotonically, and the glyph is wide enough to hold
      // both rows.
      const xs = base.map((part) => part.x)
      expect([...xs].sort((a, b) => a - b)).toEqual(xs)
      expect(advance).toBeGreaterThan(xs[xs.length - 1])
    }
  })

  test('the preview draws what the font is built from', () => {
    // composeWordGlyph feeds the browser preview and planWordComponents feeds
    // the compiled glyph; both must place characters identically or the two
    // disagree about what a word looks like.
    const layout = DEFAULT_GLOSS_LAYOUT
    for (const [word, gloss] of [
      ['flock', '羊群'],
      ['worship', '敬拜'],
      ['go', '去'],
    ] as const) {
      const composed = composeWordGlyph(
        baseEngine,
        glossEngine,
        word,
        gloss,
        layout,
      )
      const planned = planWordComponents(
        baseEngine,
        glossEngine,
        word,
        gloss,
        layout,
      )
      expect(composed.advance).toBe(planned.advance)

      // One drawn contour set per component, in the same order.
      const expected = planned.parts
        .map((part) => {
          const isBase = part.row === 'base'
          const engine = isBase ? baseEngine : glossEngine
          const size = isBase ? layout.baseFontSize : layout.glossFontSize
          const baseline = isBase
            ? layout.baselineY
            : glossBaseline(glossEngine, layout)
          return engine.font
            .getPath(part.char, part.x, baseline, size)
            .toPathData(2)
        })
        .join(' ')
        .trim()
      expect(composed.d).toBe(expected)
    }
  })

  test('ASCII glyphs render on the shared baseline', () => {
    const a = composeAsciiGlyph(baseEngine, 'a')
    expect(a.d.length).toBeGreaterThan(0)
    expect(a.advance).toBeGreaterThan(0)

    const space = composeAsciiGlyph(baseEngine, ' ')
    expect(space.advance).toBeGreaterThan(0)
  })
})
