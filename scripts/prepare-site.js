#!/usr/bin/env node
/**
 * Stages the assets the site serves at runtime into site/public/ (gitignored):
 *
 * - the two source fonts the creator composes from
 * - the pre-generated example font the demo page types in
 * - vocabulary.json, the merged word → gloss dictionary the creator looks up
 * - overlay-worship.json, the register overlay the creator can apply on top
 *
 * Run before `vite build site` / `vite site` (wired up as prebuild:site).
 */
import { copyFile, mkdir, writeFile, stat } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const publicDir = path.join(root, 'site/public')

const COPIES = [
  ['resources/fonts/PT_Sans-Narrow-Web-Regular.ttf', 'fonts/base.ttf'],
  ['resources/fonts/DroidSansFallbackFull.ttf', 'fonts/gloss.ttf'],
  ['examples/english-gloss.woff2', 'fonts/english-gloss.woff2'],
]

async function main() {
  const { GLOSS_ENTRIES } = await import('../src/gloss-data.ts')
  const { WORSHIP_OVERLAY } = await import('../src/gloss-overlay-worship.ts')

  await mkdir(path.join(publicDir, 'fonts'), { recursive: true })
  for (const [from, to] of COPIES) {
    const source = path.join(root, from)
    try {
      await stat(source)
    } catch {
      throw new Error(
        `missing site asset: ${from}\n` +
          (from.startsWith('examples/')
            ? 'Build it first — see examples/README.md.'
            : 'Run: bash ./test/fetch-fonts.bash'),
      )
    }
    await copyFile(source, path.join(publicDir, to))
  }

  // The creator only needs word/gloss/alternates, which is what GlossEntry is
  // — write it compactly, it is fetched over the wire.
  const vocabPath = path.join(publicDir, 'vocabulary.json')
  await writeFile(vocabPath, JSON.stringify(GLOSS_ENTRIES))
  const { size } = await stat(vocabPath)
  await writeFile(
    path.join(publicDir, 'overlay-worship.json'),
    JSON.stringify(WORSHIP_OVERLAY),
  )

  console.log(
    `site assets ready: ${COPIES.length} fonts + vocabulary.json ` +
      `(${GLOSS_ENTRIES.length} words, ${Math.round(size / 1024)} KB) ` +
      `+ overlay-worship.json (${WORSHIP_OVERLAY.length} words)`,
  )
}

main().catch((err) => {
  console.error(String(err.message ?? err))
  process.exit(1)
})
