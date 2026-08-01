import opentype from 'opentype.js'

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
   * Advance width of `text` at `fontSize`, in the same units the caller uses
   * for `getPath` — i.e. canvas units, not font units.
   *
   * Kerning defaults to on: composites bake the word's kerned outline into a
   * single glyph, so the measured width has to match the drawn width exactly
   * or the composite is mis-centred inside its advance.
   */
  getWidth(
    text: string,
    options: { fontSize?: number; kerning?: boolean } = {},
  ): number {
    const fontSize = options.fontSize ?? 72
    const kerning = options.kerning ?? true
    const fontScale = (1 / this.font.unitsPerEm) * fontSize

    let width = 0
    const glyphs = this.font.stringToGlyphs(text)
    for (let i = 0; i < glyphs.length; i++) {
      const glyph = glyphs[i]
      if (glyph.advanceWidth) {
        width += glyph.advanceWidth * fontScale
      }
      if (kerning && i < glyphs.length - 1) {
        width += this.font.getKerningValue(glyph, glyphs[i + 1]) * fontScale
      }
    }
    return width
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
