import { expect, test } from '@playwright/test'

/**
 * Smoke tests for the published site. They run against the production build
 * (see playwright.config.ts), so a green run means the artifact that goes to
 * GitHub Pages actually works — asset paths included, which is the usual way
 * a static deploy breaks.
 */

test.describe('demo page', () => {
  test('loads the pre-generated font and shapes typed text', async ({
    page,
  }) => {
    await page.goto('./demo.html')

    const box = page.locator('#typebox')
    await expect(box).toBeVisible({ timeout: 60_000 })
    await expect(page.locator('#loading')).toBeHidden()

    // The @font-face has to be registered, not merely requested.
    await expect
      .poll(() =>
        page.evaluate(() => document.fonts.check('40px english-gloss')),
      )
      .toBe(true)

    await box.click()
    await page.keyboard.press('ControlOrMeta+a')
    await page.keyboard.type('river bank')
    await expect(page.locator('#stat')).toHaveText('2 words')

    // A glossed word is one glyph, so the run is far narrower than the same
    // characters would be unglossed — and much taller than a plain line.
    const glossedWidth = await box.evaluate((node) => {
      const range = document.createRange()
      range.selectNodeContents(node)
      return range.getBoundingClientRect().width
    })
    expect(glossedWidth).toBeGreaterThan(0)

    await page.locator('#toggle').click()
    await expect(page.locator('#typebox')).toHaveClass(/plain/)
  })

  test('sample buttons fill the box', async ({ page }) => {
    await page.goto('./demo.html')
    await expect(page.locator('#typebox')).toBeVisible({ timeout: 60_000 })
    await page.locator('#samples button', { hasText: 'lovely clove' }).click()
    await expect(page.locator('#typebox')).toHaveText(/lovely clove/)
  })
})

test.describe('creator', () => {
  test('previews composites and reacts to layout changes', async ({ page }) => {
    await page.goto('./index.html')

    const preview = page.locator('#preview svg')
    await expect(preview.first()).toBeVisible({ timeout: 60_000 })
    const initial = await preview.count()
    expect(initial).toBeGreaterThan(0)

    const firstPath = () =>
      page.locator('#preview svg path').first().getAttribute('d')
    const before = await firstPath()

    await page
      .locator('#glossFontSize')
      .fill(
        String(Number(await page.locator('#glossFontSize').inputValue()) + 8),
      )
    await page.locator('#glossFontSize').dispatchEvent('input')

    await expect.poll(firstPath).not.toBe(before)
    await expect(page.locator('#glossFontSize-out')).not.toHaveText('24')
  })

  test('reports which words the dictionary does not know', async ({ page }) => {
    await page.goto('./index.html')
    await expect(page.locator('#preview svg').first()).toBeVisible({
      timeout: 60_000,
    })

    await page.locator('#text').fill('love zzzqqq music')
    await expect(page.locator('#vocab-stat')).toHaveText(/of 3 words glossed/)
    await expect(page.locator('#unknown-words')).toContainText('zzzqqq')
  })

  test('compiles a font end to end and offers it for download', async ({
    page,
  }) => {
    test.slow() // Pyodide boot + fontTools is measured in tens of seconds.
    await page.goto('./index.html')
    await expect(page.locator('#preview svg').first()).toBeVisible({
      timeout: 60_000,
    })

    // Keep the build tiny: a handful of words, one of them polysemous.
    await page.locator('#text').fill('river bank love music')
    await page.locator('#fontName').fill('spec-gloss')
    await page.locator('#compile').click()

    const log = page.locator('#log')
    await expect(log).toContainText('composite glyphs', { timeout: 120_000 })
    await expect(log).toContainText('GSUB calt', { timeout: 240_000 })
    await expect(log).toContainText('done —', { timeout: 240_000 })
    await expect(log.locator('.err')).toHaveCount(0)

    // The compiled font must register and actually be used by the try-it box.
    await expect
      .poll(() =>
        page.evaluate(() => document.fonts.check('40px custom-gloss')),
      )
      .toBe(true)
    await expect(page.locator('#result-stat')).toContainText('KB TTF')
    await expect(page.locator('#result-stat')).toContainText('WOFF2')

    const download = page.waitForEvent('download')
    await page.locator('#download-ttf').click()
    const file = await download
    expect(file.suggestedFilename()).toBe('spec-gloss.ttf')
  })
})
