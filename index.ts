/**
 * English gloss font builder (CLI).
 *
 * Composes every vocabulary word into a single outline — the English word
 * with its Chinese translation drawn above it, ruby-style — parks each
 * composite at a Private Use Area codepoint, and compiles the whole set into
 * a TTF. The composites are unreachable by typing; scripts/inject-gloss-gsub.py
 * then wires them up with GSUB `calt` ligature rules so typing plain English
 * shapes into the glossed forms.
 *
 * The composition and compilation steps live in src/compile.ts, shared with
 * the in-browser creator.
 */
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import yargs from 'yargs'
import { hideBin } from 'yargs/helpers'

import { compileFont } from './src/compile.js'
import { loadFont } from './src/font.js'
import { CURATED_GLOSS_ENTRIES, GLOSS_ENTRIES } from './src/gloss-data.js'

const projectRoot = import.meta.dirname

interface CliArguments {
  fontName?: string
  baseFont?: string
  glossFont?: string
  out?: string
  vocabulary?: 'full' | 'curated'
  limit?: number
}

/**
 * Browsers refuse a WOFF2 whose decompressed font exceeds 30 MB (the woff2
 * decoder's hard ceiling), which the full vocabulary blows past — the TTF
 * still loads, but the WOFF2 is dead on arrival. Roughly 2.1 KB of font per
 * word, so this is the vocabulary size a web-deliverable font can afford.
 */
const WEB_SAFE_WORD_LIMIT = 12000

async function start(args: CliArguments): Promise<void> {
  const fontName = args.fontName ?? 'english-gloss'
  const baseFontPath =
    args.baseFont ??
    path.resolve(projectRoot, 'resources/fonts/PT_Sans-Narrow-Web-Regular.ttf')
  const glossFontPath =
    args.glossFont ??
    path.resolve(projectRoot, 'resources/fonts/DroidSansFallbackFull.ttf')
  const outDir = args.out ?? path.resolve(projectRoot, 'build')

  const baseEngine = loadFont(baseFontPath)
  const glossEngine = loadFont(glossFontPath)
  const vocabulary =
    args.vocabulary === 'curated' ? CURATED_GLOSS_ENTRIES : GLOSS_ENTRIES
  // The vocabulary is ordered most-useful-first (curated entries, then
  // generated ones by corpus frequency), so a prefix is the best font of that
  // size rather than an arbitrary slice.
  const entries = args.limit ? vocabulary.slice(0, args.limit) : vocabulary

  if (entries.length > WEB_SAFE_WORD_LIMIT) {
    console.warn(
      `note: ${entries.length} words exceeds ~${WEB_SAFE_WORD_LIMIT}, so the ` +
        `WOFF2 will be past the 30 MB decompressed limit browsers enforce. ` +
        `The TTF is unaffected; pass --limit ${WEB_SAFE_WORD_LIMIT} for a web build.`,
    )
  }

  console.log(`composing ${entries.length} words; running svg2ttf...`)
  const { ttf, plan, asciiCount } = compileFont(
    entries,
    baseEngine,
    glossEngine,
    { fontName },
  )

  await mkdir(outDir, { recursive: true })
  const ttfPath = path.join(outDir, `${fontName}.ttf`)
  await writeFile(ttfPath, Buffer.from(ttf))
  console.log(
    `wrote: ${ttfPath} (${asciiCount} ASCII + ${plan.jobs.length} composite glyphs)`,
  )

  const mapPath = path.join(outDir, 'gloss-map.json')
  await writeFile(mapPath, JSON.stringify(plan.map, null, 2))
  console.log(`wrote: ${mapPath} (${plan.map.length} words)`)

  const previewPath = path.join(outDir, 'preview.html')
  await writeFile(previewPath, buildPreviewHtml(fontName))
  console.log(`wrote: ${previewPath}`)
  console.log(
    `next: npm run build:gsub  (python3 scripts/inject-gloss-gsub.py ${ttfPath} ${mapPath})`,
  )
}

function buildPreviewHtml(fontName: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${fontName} preview</title>
<style>
  @font-face { font-family: '${fontName}'; src: url('./${fontName}.ttf'); }
  body { font-family: '${fontName}'; font-size: 40px; line-height: 1.6; margin: 2rem; }
  p { margin: 0.5rem 0; }
  h1 { font-family: sans-serif; font-size: 16px; color: #666; font-weight: normal; }
</style>
</head>
<body>
<h1>${fontName} — every glossed word below is a single substituted glyph</h1>
<p>Praise God with joy and singing</p>
<p>Amazing grace, how sweet the sound</p>
<p>The ancient scientists discovered that knowledge requires patience</p>
<p>Although the environment continues changing, communities develop practical solutions</p>
<p>river bank / bank / hot spring / spring / traffic light / movie star</p>
<p>Sunday morning we sing a new song together</p>
<p>lovely clove glovebank (no substitution inside words)</p>
</body>
</html>
`
}

const argv = yargs(hideBin(process.argv))
  .option('fontName', {
    alias: 'n',
    type: 'string',
    description: 'Font name',
  })
  .option('baseFont', {
    type: 'string',
    description: 'Latin base font path',
  })
  .option('glossFont', {
    type: 'string',
    description: 'CJK gloss font path',
  })
  .option('out', {
    type: 'string',
    description: 'Output directory',
  })
  .option('vocabulary', {
    type: 'string',
    choices: ['full', 'curated'] as const,
    default: 'full',
    description:
      'Vocabulary to compile: the full dictionary, or only the curated entries (a fast build for iterating on layout and GSUB rules)',
  })
  .parseSync()

start(argv as CliArguments).catch((err) => {
  console.error(err)
  process.exit(1)
})
