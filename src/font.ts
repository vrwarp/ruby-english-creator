import opentype from 'opentype.js'

/** One character and the pen position it is drawn at, in canvas units. */
export interface CharPosition {
  char: string
  x: number
}

/**
 * Minimal outline engine over opentype.js.
 *
 * The builder only ever needs two things from a source font: the advance
 * width of a string (to size and centre a composite) and its outline as SVG
 * path data (`font.getPath(...).toPathData()`). Everything else opentype.js
 * offers is deliberately not wrapped here.
 */
export class FontEngine {
  font: opentype.Font

  constructor(font: opentype.Font) {
    this.font = font
  }

  /**
   * Pen position of each character of `text`, plus the total advance, in the
   * same units the caller uses for `getPath` — i.e. canvas units.
   *
   * This walks characters exactly the way opentype's `getPath` does (draw at
   * the pen, then advance by the glyph width plus any kerning), so a string
   * drawn in one call and the same string assembled character by character
   * land on identical coordinates. The composite builder depends on that:
   * it places one shared component per character and must reproduce what
   * `composeWordGlyph` would have drawn.
   */
  layout(
    text: string,
    options: { fontSize?: number; kerning?: boolean } = {},
  ): { positions: CharPosition[]; width: number } {
    const fontSize = options.fontSize ?? 72
    const kerning = options.kerning ?? true
    const fontScale = (1 / this.font.unitsPerEm) * fontSize

    // One glyph per character, deliberately not `stringToGlyphs`: that applies
    // the source font's ligatures, so "flock" comes back as fl-o-c-k — four
    // glyphs for five characters. The composites place one component per
    // character, and the font's own ASCII glyphs are per-character too, so
    // pairing them positionally with a ligated glyph run mis-places every
    // letter after the ligature and loses the last one entirely.
    const chars = [...text]
    const glyphs = chars.map((char) => this.font.charToGlyph(char))
    const positions: CharPosition[] = []
    let x = 0
    for (let i = 0; i < chars.length; i++) {
      positions.push({ char: chars[i], x })
      x += (glyphs[i].advanceWidth ?? 0) * fontScale
      if (kerning && i < chars.length - 1) {
        x += this.font.getKerningValue(glyphs[i], glyphs[i + 1]) * fontScale
      }
    }
    return { positions, width: x }
  }

  /**
   * Advance width of `text` at `fontSize`, in canvas units.
   *
   * Kerning defaults to on: a composite bakes the word's kerned layout into a
   * single glyph, so the measured width has to match the drawn width exactly
   * or the composite is mis-centred inside its advance.
   */
  getWidth(
    text: string,
    options: { fontSize?: number; kerning?: boolean } = {},
  ): number {
    return this.layout(text, options).width
  }

  /** Distance from the font's ascender to its baseline at `fontSize`. */
  ascenderAt(fontSize: number): number {
    return (this.font.ascender / this.font.unitsPerEm) * fontSize
  }
}

/** Loads a font from a file path (CLI) or an already-read buffer. */
export function loadFont(source: string | ArrayBuffer): FontEngine {
  const font =
    typeof source === 'string'
      ? opentype.loadSync(source)
      : opentype.parse(source)
  return new FontEngine(font)
}
