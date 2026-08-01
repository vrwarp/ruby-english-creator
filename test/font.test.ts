import path from 'node:path'
import { beforeAll, describe, expect, test } from 'vitest'
import { FontEngine, loadFont } from '../src/font.js'

const fontsDir = path.resolve(import.meta.dirname, '../resources/fonts')

describe('FontEngine', () => {
  let base: FontEngine
  let gloss: FontEngine

  beforeAll(() => {
    base = loadFont(path.join(fontsDir, 'PT_Sans-Narrow-Web-Regular.ttf'))
    gloss = loadFont(path.join(fontsDir, 'DroidSansFallbackFull.ttf'))
  })

  test('getWidth() scales linearly with font size', () => {
    const small = base.getWidth('worship', { fontSize: 20 })
    const large = base.getWidth('worship', { fontSize: 40 })
    expect(small).toBeGreaterThan(0)
    expect(large / small).toBeCloseTo(2, 5)
  })

  test('getWidth() sums the advances of its characters', () => {
    // Composites are laid out from measured widths, so an unkerned string
    // must measure exactly as wide as its characters do individually.
    const chars = [...'praise']
    const sum = chars.reduce(
      (total, char) => total + base.getWidth(char, { fontSize: 40 }),
      0,
    )
    expect(
      base.getWidth('praise', { fontSize: 40, kerning: false }),
    ).toBeCloseTo(sum, 5)
  })

  test('getWidth() measures Han characters in the gloss font', () => {
    const one = gloss.getWidth('爱', { fontSize: 24 })
    expect(one).toBeGreaterThan(0)
    expect(gloss.getWidth('爱爱爱', { fontSize: 24 })).toBeCloseTo(3 * one, 5)
  })

  test('ascenderAt() converts the ascender into canvas units', () => {
    const size = 24
    expect(gloss.ascenderAt(size)).toBeCloseTo(
      (gloss.font.ascender / gloss.font.unitsPerEm) * size,
      5,
    )
    expect(gloss.ascenderAt(size)).toBeGreaterThan(0)
  })

  test('loadFont() accepts a buffer as well as a path', async () => {
    const { readFile } = await import('node:fs/promises')
    const buffer = await readFile(
      path.join(fontsDir, 'PT_Sans-Narrow-Web-Regular.ttf'),
    )
    const fromBuffer = loadFont(
      buffer.buffer.slice(
        buffer.byteOffset,
        buffer.byteOffset + buffer.byteLength,
      ) as ArrayBuffer,
    )
    expect(fromBuffer.getWidth('grace', { fontSize: 40 })).toBeCloseTo(
      base.getWidth('grace', { fontSize: 40 }),
      5,
    )
  })
})
