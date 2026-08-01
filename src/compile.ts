import svg2ttf from 'svg2ttf'
import svgpath from 'svgpath'

import type { FontEngine } from './font.js'
import {
  DEFAULT_GLOSS_LAYOUT,
  buildGlossPlan,
  composeAsciiGlyph,
  composeWordGlyph,
  type GlossLayout,
  type GlossPlan,
} from './gloss.js'
import type { GlossEntry } from './types.js'

/**
 * Vocabulary → TTF. Shared by the CLI (index.ts) and the in-browser creator
 * (site/creator.ts) so both produce byte-identical fonts from the same inputs.
 */

// Canvas (80 units tall) → 1000 UPM font units, ascent 800 / descent −200;
// the y-flip converts SVG's y-down to font y-up.
export const SCALE = 12.5
export const ASCENT = 800
export const DESCENT = -200

/** First and last ASCII codepoints given a plain (unglossed) glyph. */
const ASCII_FIRST = 0x20
const ASCII_LAST = 0x7e

function xmlGlyph(
  name: string,
  codepoint: number,
  dCanvas: string,
  advanceCanvas: number,
): string {
  const scaled = dCanvas
    ? svgpath(dCanvas).scale(SCALE, -SCALE).translate(0, ASCENT).toString()
    : ''
  const advance = Math.round(advanceCanvas * SCALE)
  // svg2ttf requires a d attribute on every <glyph>; blank glyphs (space) get
  // an empty path.
  return `\n  <glyph unicode="&#x${codepoint.toString(16)};" glyph-name="${name}" horiz-adv-x="${advance}" d="${scaled}" />`
}

export interface BuildSvgFontOptions {
  fontName: string
  layout?: GlossLayout
  /** Called as composites are laid out, for UI progress. */
  onProgress?: (done: number, total: number) => void
}

export interface SvgFontResult {
  svg: string
  plan: GlossPlan
  asciiCount: number
}

/**
 * Composes every entry (plus the plain ASCII range) and packages the outlines
 * as an SVG font. The composites land at PUA codepoints and are unreachable
 * until scripts/inject-gloss-gsub.py wires up the GSUB rules.
 */
export function buildSvgFont(
  entries: GlossEntry[],
  baseEngine: FontEngine,
  glossEngine: FontEngine,
  options: BuildSvgFontOptions,
): SvgFontResult {
  const layout = options.layout ?? DEFAULT_GLOSS_LAYOUT
  const plan = buildGlossPlan(entries)
  let glyphsXml = ''

  // Plain ASCII glyphs on the reduced baseline, so unglossed text lines up
  // with the composites.
  let asciiCount = 0
  for (let cp = ASCII_FIRST; cp <= ASCII_LAST; cp++) {
    const char = String.fromCodePoint(cp)
    const { d, advance } = composeAsciiGlyph(baseEngine, char, layout)
    glyphsXml += xmlGlyph(
      `u${cp.toString(16).padStart(4, '0')}`,
      cp,
      cp === ASCII_FIRST ? '' : d,
      advance,
    )
    asciiCount++
  }

  // Word composites at PUA codepoints, reachable only via GSUB.
  const total = plan.jobs.length
  for (let i = 0; i < total; i++) {
    const job = plan.jobs[i]
    const { d, advance } = composeWordGlyph(
      baseEngine,
      glossEngine,
      job.text,
      job.gloss,
      layout,
    )
    const cp = parseInt(job.codepoint.replace('U+', ''), 16)
    glyphsXml += xmlGlyph(`u${cp.toString(16).toUpperCase()}`, cp, d, advance)
    if (options.onProgress && (i % 500 === 0 || i === total - 1)) {
      options.onProgress(i + 1, total)
    }
  }

  const svg = `<?xml version="1.0" standalone="no"?>
<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd" >
<svg xmlns="http://www.w3.org/2000/svg">
<defs>
<font id="${options.fontName}" horiz-adv-x="500">
  <font-face font-family="${options.fontName}" units-per-em="1000" ascent="${ASCENT}" descent="${DESCENT}" />
  <missing-glyph horiz-adv-x="500" />${glyphsXml}
</font>
</defs>
</svg>`

  return { svg, plan, asciiCount }
}

export interface CompiledFont extends SvgFontResult {
  /** TTF binary, without GSUB — inject-gloss-gsub.py adds the rules. */
  ttf: Uint8Array
}

/** Composes the vocabulary and compiles it straight through to a TTF. */
export function compileFont(
  entries: GlossEntry[],
  baseEngine: FontEngine,
  glossEngine: FontEngine,
  options: BuildSvgFontOptions,
): CompiledFont {
  const built = buildSvgFont(entries, baseEngine, glossEngine, options)
  const ttf = svg2ttf(built.svg, {})
  return { ...built, ttf: new Uint8Array(ttf.buffer) }
}
