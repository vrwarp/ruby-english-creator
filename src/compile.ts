import svg2ttf from 'svg2ttf'
import svgpath from 'svgpath'

import type { FontEngine } from './font.js'
import {
  DEFAULT_GLOSS_LAYOUT,
  buildGlossPlan,
  composeAsciiGlyph,
  glossBaseline,
  planWordComponents,
  type GlossLayout,
  type GlossPlan,
} from './gloss.js'
import type { GlossEntry } from './types.js'

/**
 * Vocabulary → component-bank TTF + composite plan. Shared by the CLI
 * (index.ts) and the in-browser creator (site/creator.ts) so both produce the
 * same font from the same inputs.
 *
 * Nothing here emits a word glyph. This stage builds only the *components* —
 * one glyph per ASCII character and one per distinct hanzi — and a plan
 * describing where each word's components sit. scripts/build-composites.py
 * then assembles the word glyphs out of references to them, which is what
 * keeps a 25k-word font from carrying 51k copies of the same outlines.
 */

// Canvas (80 units tall) → 1000 UPM font units, ascent 800 / descent −200;
// the y-flip converts SVG's y-down to font y-up.
export const SCALE = 12.5
export const ASCENT = 800
export const DESCENT = -200

/** ASCII range given a plain (unglossed) glyph at the reduced baseline. */
const ASCII_FIRST = 0x20
const ASCII_LAST = 0x7e

/**
 * Hanzi components are parked in supplementary PUA-B, clear of the composites
 * in the BMP PUA and plane 15. They are build-time scaffolding — the composite
 * builder drops these cmap entries once the word glyphs reference them.
 */
export const COMPONENT_PUA_START = 0x100000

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

/** Canvas x → font units. */
const fontX = (x: number) => Math.round(x * SCALE)
/** Canvas baseline offset → font units (y-up, so the sign flips). */
const fontY = (canvasY: number, layout: GlossLayout) =>
  Math.round((layout.baselineY - canvasY) * SCALE)

/**
 * One word glyph, as component references: `[codepoint, advance, parts]` with
 * each part `[componentCodepoint, dx, dy]` in font units. Encoded as arrays
 * because the full vocabulary is ~400k parts and this crosses a process (and,
 * in the browser, a Pyodide boundary) as JSON.
 */
export type CompositeRecord = [number, number, [number, number, number][]]

export interface CompositePlan {
  unitsPerEm: number
  /** Codepoints of the scaffolding components, to unmap once assembled. */
  componentRange: [number, number]
  composites: CompositeRecord[]
}

export interface BuildOptions {
  fontName: string
  layout?: GlossLayout
  /** Called as composites are planned, for UI progress. */
  onProgress?: (done: number, total: number) => void
}

export interface CompiledFont {
  /** TTF holding only ASCII and hanzi components — no word glyphs yet. */
  ttf: Uint8Array
  /** Word glyphs to assemble, for scripts/build-composites.py. */
  composites: CompositePlan
  /** Word → PUA codepoint map, for scripts/inject-gloss-gsub.py. */
  plan: GlossPlan
  asciiCount: number
  componentCount: number
}

/**
 * Composes the component bank and plans every word glyph.
 *
 * The returned TTF is not usable on its own: the words it describes exist
 * only in `composites` until the Python stage builds them.
 */
export function compileFont(
  entries: GlossEntry[],
  baseEngine: FontEngine,
  glossEngine: FontEngine,
  options: BuildOptions,
): CompiledFont {
  const layout = options.layout ?? DEFAULT_GLOSS_LAYOUT
  const plan = buildGlossPlan(entries)

  // Pass 1: plan every word, collecting the distinct hanzi they draw.
  const hanziCodepoints = new Map<string, number>()
  const composites: CompositeRecord[] = []
  const glossDy = fontY(glossBaseline(glossEngine, layout), layout)

  const total = plan.jobs.length
  for (let i = 0; i < total; i++) {
    const job = plan.jobs[i]
    const { parts, advance } = planWordComponents(
      baseEngine,
      glossEngine,
      job.text,
      job.gloss,
      layout,
    )
    const refs: [number, number, number][] = []
    for (const part of parts) {
      if (part.row === 'base') {
        // Latin components are the plain ASCII glyphs, which already sit on
        // the shared baseline — no extra glyph, no vertical offset.
        refs.push([part.char.codePointAt(0)!, fontX(part.x), 0])
      } else {
        let codepoint = hanziCodepoints.get(part.char)
        if (codepoint === undefined) {
          codepoint = COMPONENT_PUA_START + hanziCodepoints.size
          hanziCodepoints.set(part.char, codepoint)
        }
        refs.push([codepoint, fontX(part.x), glossDy])
      }
    }
    composites.push([
      parseInt(job.codepoint.replace('U+', ''), 16),
      Math.round(advance * SCALE),
      refs,
    ])
    if (options.onProgress && (i % 500 === 0 || i === total - 1)) {
      options.onProgress(i + 1, total)
    }
  }

  // Pass 2: draw the components themselves.
  let glyphsXml = ''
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

  // Hanzi are drawn at gloss size on the shared baseline; each composite
  // lifts them into the gloss row with a single offset.
  for (const [char, codepoint] of hanziCodepoints) {
    const d = glossEngine.font
      .getPath(char, 0, layout.baselineY, layout.glossFontSize)
      .toPathData(2)
    const advance = glossEngine.getWidth(char, {
      fontSize: layout.glossFontSize,
      kerning: false,
    })
    glyphsXml += xmlGlyph(`han${codepoint.toString(16)}`, codepoint, d, advance)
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

  const ttf = svg2ttf(svg, {})

  return {
    ttf: new Uint8Array(ttf.buffer),
    composites: {
      unitsPerEm: 1000,
      componentRange: [
        COMPONENT_PUA_START,
        COMPONENT_PUA_START + Math.max(hanziCodepoints.size, 1) - 1,
      ],
      composites,
    },
    plan,
    asciiCount,
    componentCount: hanziCodepoints.size,
  }
}
