/**
 * What would the font do to this text?
 *
 * Simulates the shaped result without building a font: which words ligate,
 * which sense each one gets, which fall through as plain English, and which
 * characters have no glyph at all. Reading a passage's report is how you find
 * out that "Twin Falls" glosses as 双胞胎中一人 倒下 before you ship the font.
 *
 *   npm run report -- "In one of Twin Falls busiest commercial areas"
 *   npm run report -- --file test/passages/news.txt
 *
 * The rules mirrored here are the ones scripts/inject-gloss-gsub.py compiles:
 * whole-word match only, lowercase or title-case, context alternates keyed on
 * the preceding word, and (with sentenceCase gating) title-case composites
 * only at a sentence start.
 */
import { readFileSync } from 'node:fs'

import { GLOSS_ENTRIES } from '../src/gloss-data.js'
import { GLOSSABLE_PUNCTUATION } from '../src/compile.js'
import type { GlossEntry } from '../src/types.js'

const byWord = new Map<string, GlossEntry>(
  GLOSS_ENTRIES.map((entry) => [entry.word, entry]),
)

/** Codepoints the font draws: ASCII plus the typographic punctuation. */
const covered = new Set<number>([
  ...Array.from({ length: 0x7e - 0x20 + 1 }, (_, i) => 0x20 + i),
  ...GLOSSABLE_PUNCTUATION,
])

export interface Token {
  text: string
  /** Present when the font substitutes a composite for this word. */
  gloss?: string
  /** Why a word the dictionary knows was still left plain. */
  suppressed?: 'mid-sentence capital' | 'contraction stem'
  known: boolean
}

export function report(
  text: string,
  options: { sentenceCase?: boolean } = {},
): Token[] {
  const pieces = text.match(/[A-Za-z]+|[^A-Za-z]+/g) ?? []
  const tokens: Token[] = []
  let previousWord: string | null = null
  // A capital starts a sentence if nothing but space follows the last . ! ?
  let atSentenceStart = true

  for (const [index, piece] of pieces.entries()) {
    if (!/^[A-Za-z]+$/.test(piece)) {
      if (/[.!?]/.test(piece)) atSentenceStart = true
      else if (/\S/.test(piece) && !/^[)"'\]’”]+$/.test(piece)) {
        atSentenceStart = false
      }
      tokens.push({ text: piece, known: false })
      continue
    }

    const lower = piece.toLowerCase()
    const entry = byWord.get(lower)
    const isCapitalised = piece[0] === piece[0].toUpperCase()
    const token: Token = { text: piece, known: Boolean(entry) }
    // An n before an apostrophe is the stem of an n't contraction, and the
    // font guards the whole apostrophe rather than the two-glyph 't — see
    // scripts/inject-gloss-gsub.py.
    const beforeApostrophe = /^['\u2019]/.test(pieces[index + 1] ?? '')

    if (entry) {
      const alternate = entry.alternates?.find(
        (candidate) => candidate.before === previousWord,
      )
      if (
        options.sentenceCase &&
        isCapitalised &&
        !atSentenceStart &&
        !entry.capitalised
      ) {
        token.suppressed = 'mid-sentence capital'
      } else if (lower.endsWith('n') && beforeApostrophe) {
        token.suppressed = 'contraction stem'
      } else {
        token.gloss = alternate?.gloss ?? entry.gloss
      }
    }

    tokens.push(token)
    previousWord = lower
    atSentenceStart = false
  }
  return tokens
}

function render(tokens: Token[]): string {
  // Two rows, gloss above word, the way the font draws it.
  let top = ''
  let bottom = ''
  for (const token of tokens) {
    const width = Math.max(token.text.length, (token.gloss?.length ?? 0) * 2)
    top += (token.gloss ?? '').padEnd(width - (token.gloss?.length ?? 0) + 1)
    bottom += token.text.padEnd(width + 1 - (token.text.length ? 0 : 0))
  }
  return `${top.trimEnd()}\n${bottom.trimEnd()}`
}

function main(): void {
  const args = process.argv.slice(2)
  const sentenceCase = !args.includes('--no-sentence-case')
  const fileFlag = args.indexOf('--file')
  const text =
    fileFlag >= 0
      ? readFileSync(args[fileFlag + 1], 'utf-8')
      : args.filter((a) => !a.startsWith('--')).join(' ')

  if (!text.trim()) {
    console.error('usage: npm run report -- "text" | --file <path>')
    process.exit(1)
  }

  for (const passage of text.split(/\n\s*\n/)) {
    if (!passage.trim()) continue
    const tokens = report(passage, { sentenceCase })
    console.log(render(tokens))

    const words = tokens.filter((t) => /^[A-Za-z]+$/.test(t.text))
    const glossed = words.filter((t) => t.gloss)
    const suppressed = words.filter((t) => t.suppressed)
    const missing = [...passage].filter(
      (char) => !covered.has(char.codePointAt(0)!) && char !== '\n',
    )
    console.log(
      `\n  ${glossed.length}/${words.length} words glossed` +
        (suppressed.length
          ? `, ${suppressed.length} suppressed (${suppressed.map((t) => `${t.text}: ${t.suppressed}`).join(', ')})`
          : '') +
        (missing.length
          ? `\n  NO GLYPH for: ${[...new Set(missing)].map((c) => `${c} (U+${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')})`).join(', ')}`
          : ''),
    )
    console.log(
      `  glossed: ${glossed.map((t) => `${t.text}→${t.gloss}`).join('  ')}`,
    )
    console.log()
  }
}

if (process.argv[1]?.endsWith('gloss-report.ts')) {
  main()
}
