/**
 * In-browser font creator.
 *
 * Composes and compiles with the project's own modules (src/compile.ts,
 * src/gloss.ts) and injects GSUB with the project's own Python script under
 * Pyodide, so a font built here is the same artifact the CLI produces for the
 * same inputs — just scoped to the words you actually need.
 */
import './style.css'

import { compileFont } from '../src/compile.js'
import { loadFont, type FontEngine } from '../src/font.js'
import {
  DEFAULT_GLOSS_LAYOUT,
  composeWordGlyph,
  type GlossLayout,
  type GlossMapEntry,
} from '../src/gloss.js'
import type { GlossEntry } from '../src/types.js'
import { assembleFont, prewarm } from './gsub.js'

const ASSETS = import.meta.env.BASE_URL
const BASE_FONT_URL = `${ASSETS}fonts/base.ttf`
const GLOSS_FONT_URL = `${ASSETS}fonts/gloss.ttf`
const VOCABULARY_URL = `${ASSETS}vocabulary.json`
const WORSHIP_OVERLAY_URL = `${ASSETS}overlay-worship.json`

const DEFAULT_TEXT =
  'The ancient scientists discovered that knowledge requires patience, and every river bank tells a story.'

/** Layout sliders, in the order they appear in the markup. */
const SLIDERS = [
  'baseFontSize',
  'glossFontSize',
  'glossTop',
  'baselineY',
  'pad',
] as const
type SliderName = (typeof SLIDERS)[number]

const $ = <T extends HTMLElement>(id: string): T =>
  document.getElementById(id) as T

const state = {
  vocabulary: [] as GlossEntry[],
  /** Everyday senses, before any register overlay is applied. */
  plainVocabulary: [] as GlossEntry[],
  worshipOverlay: [] as GlossEntry[],
  byWord: new Map<string, GlossEntry>(),
  baseEngine: null as FontEngine | null,
  glossEngine: null as FontEngine | null,
  layout: { ...DEFAULT_GLOSS_LAYOUT } as GlossLayout,
  curatedOnly: false,
  built: null as {
    name: string
    ttf: Uint8Array
    woff2: Uint8Array | null
    map: GlossMapEntry[]
  } | null,
}

// ---------------------------------------------------------------- logging

function log(message: string, kind: 'info' | 'err' = 'info'): void {
  const line = document.createElement('div')
  if (kind === 'err') line.className = 'err'
  line.textContent = message
  const box = $<HTMLElement>('log')
  box.append(line)
  box.scrollTop = box.scrollHeight
}

function progress(fraction: number | null): void {
  const bar = $<HTMLElement>('compile-bar')
  bar.classList.toggle('hidden', fraction === null)
  const fill = bar.querySelector('i') as HTMLElement
  fill.style.width = fraction === null ? '0%' : `${Math.round(fraction * 100)}%`
}

/** Lets the browser paint between long synchronous stages. */
const yieldToPaint = () =>
  new Promise((resolve) => requestAnimationFrame(resolve))

// ---------------------------------------------------------------- loading

async function fetchBinary(url: string): Promise<ArrayBuffer> {
  const response = await fetch(url)
  if (!response.ok) throw new Error(`${url}: ${response.status}`)
  return response.arrayBuffer()
}

async function loadEngines(): Promise<void> {
  const [base, gloss] = await Promise.all([
    fetchBinary(BASE_FONT_URL),
    fetchBinary(GLOSS_FONT_URL),
  ])
  state.baseEngine = loadFont(base)
  state.glossEngine = loadFont(gloss)
}

async function loadVocabulary(): Promise<void> {
  const [vocabulary, overlay] = await Promise.all(
    [VOCABULARY_URL, WORSHIP_OVERLAY_URL].map(async (url) => {
      const response = await fetch(url)
      if (!response.ok) throw new Error(`${url}: ${response.status}`)
      return (await response.json()) as GlossEntry[]
    }),
  )
  state.plainVocabulary = vocabulary
  state.worshipOverlay = overlay
  applyRegister(false)
}

/**
 * Swaps the vocabulary between the everyday senses and the worship register.
 * Words keep their position, because the vocabulary is ordered
 * most-useful-first and the creator takes prefixes of it.
 */
function applyRegister(worship: boolean): void {
  const byWord = new Map(state.worshipOverlay.map((e) => [e.word, e]))
  state.vocabulary = worship
    ? state.plainVocabulary.map((entry) => byWord.get(entry.word) ?? entry)
    : state.plainVocabulary
  state.byWord = new Map(state.vocabulary.map((entry) => [entry.word, entry]))
}

// ---------------------------------------------------------------- selection

function wordsIn(text: string): string[] {
  return [...new Set(text.toLowerCase().match(/[a-z]+/g) ?? [])]
}

/**
 * The entries to compile: those matching the words in the text, plus the
 * context words any alternate sense depends on (a `river bank` rule needs
 * `river`'s own composites to backtrack against).
 */
function selectedEntries(): GlossEntry[] {
  if (state.curatedOnly) return state.vocabulary
  const wanted = new Set<string>()
  for (const word of wordsIn($<HTMLTextAreaElement>('text').value)) {
    const entry = state.byWord.get(word)
    if (!entry) continue
    wanted.add(word)
    for (const alternate of entry.alternates ?? []) wanted.add(alternate.before)
  }
  return state.vocabulary.filter((entry) => wanted.has(entry.word))
}

function refreshSelection(): void {
  if (!state.vocabulary.length) return
  const words = wordsIn($<HTMLTextAreaElement>('text').value)
  const unknown = words.filter((word) => !state.byWord.has(word))
  const entries = selectedEntries()

  $<HTMLElement>('vocab-stat').textContent = state.curatedOnly
    ? `${entries.length} curated words`
    : `${entries.length} of ${words.length} words glossed`
  $<HTMLElement>('vocab-stat').classList.toggle('on', entries.length > 0)

  $<HTMLElement>('unknown-words').textContent =
    state.curatedOnly || !unknown.length
      ? ''
      : `Not in the dictionary, will stay plain English: ${unknown.slice(0, 14).join(', ')}${unknown.length > 14 ? `, +${unknown.length - 14} more` : ''}`

  $<HTMLButtonElement>('compile').disabled = entries.length === 0
}

// ---------------------------------------------------------------- preview

/** Draws a handful of composites as inline SVG at the current layout. */
function refreshPreview(): void {
  const { baseEngine, glossEngine, layout } = state
  const strip = $<HTMLElement>('preview')
  if (!baseEngine || !glossEngine) return

  const entries = selectedEntries().slice(0, 8)
  strip.replaceChildren()
  if (!entries.length) {
    const empty = document.createElement('span')
    empty.className = 'small muted'
    empty.textContent = 'No dictionary words in your text yet.'
    strip.append(empty)
    return
  }

  for (const entry of entries) {
    const { d, advance } = composeWordGlyph(
      baseEngine,
      glossEngine,
      entry.word,
      entry.gloss,
      layout,
    )
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    svg.setAttribute('viewBox', `0 0 ${advance} ${layout.canvasHeight}`)
    svg.setAttribute('role', 'img')
    svg.setAttribute('aria-label', `${entry.word} — ${entry.gloss}`)
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path')
    path.setAttribute('d', d)
    svg.append(path)
    strip.append(svg)
  }
}

// ---------------------------------------------------------------- compiling

function download(bytes: Uint8Array, filename: string, type: string): void {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type }))
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

async function compile(): Promise<void> {
  const button = $<HTMLButtonElement>('compile')
  const entries = selectedEntries()
  const fontName =
    $<HTMLInputElement>('fontName').value.trim().replace(/\s+/g, '-') ||
    'my-gloss'

  button.disabled = true
  $<HTMLElement>('log').replaceChildren()
  $<HTMLElement>('result').classList.add('hidden')
  progress(0)

  try {
    // Pyodide's boot is the long pole; start it while glyphs compose.
    void prewarm(log).catch(() => {})

    log(`planning ${entries.length} words…`)
    await yieldToPaint()

    const { ttf, plan, composites, asciiCount, componentCount } = compileFont(
      entries,
      state.baseEngine!,
      state.glossEngine!,
      {
        fontName,
        layout: state.layout,
        onProgress: (done, total) => progress(0.7 * (done / total)),
      },
    )
    log(
      `${asciiCount} ASCII + ${componentCount} hanzi components carry ` +
        `${composites.composites.length} word glyphs`,
    )
    progress(0.75)
    await yieldToPaint()

    const injected = await assembleFont(ttf, composites, plan.map, log)
    for (const line of injected.output.split('\n')) {
      if (line.trim()) log(line.trim())
    }
    progress(1)

    state.built = {
      name: fontName,
      ttf: injected.ttf,
      woff2: injected.woff2,
      map: plan.map,
    }

    const face = new FontFace(
      'custom-gloss',
      injected.ttf.buffer as ArrayBuffer,
    )
    await face.load()
    document.fonts.add(face)

    const box = $<HTMLElement>('result-box')
    box.textContent = $<HTMLTextAreaElement>('text').value.slice(0, 220)
    $<HTMLElement>('result-stat').textContent =
      `${Math.round(injected.ttf.length / 1024)} KB TTF` +
      (injected.woff2
        ? ` · ${Math.round(injected.woff2.length / 1024)} KB WOFF2`
        : '')
    $<HTMLButtonElement>('download-woff2').disabled = !injected.woff2
    $<HTMLElement>('result').classList.remove('hidden')
    log('done — type in the box below or download the font.')
  } catch (error) {
    log(String(error), 'err')
    progress(null)
  } finally {
    button.disabled = false
  }
}

// ---------------------------------------------------------------- wiring

function wireLayoutControls(): void {
  const apply = (name: SliderName) => {
    const input = $<HTMLInputElement>(name)
    const value = Number(input.value)
    state.layout = { ...state.layout, [name]: value }
    $<HTMLOutputElement>(`${name}-out`).textContent = String(value)
  }

  for (const name of SLIDERS) {
    const input = $<HTMLInputElement>(name)
    apply(name)
    input.addEventListener('input', () => {
      apply(name)
      refreshPreview()
    })
  }

  $<HTMLButtonElement>('reset-layout').addEventListener('click', () => {
    state.layout = { ...DEFAULT_GLOSS_LAYOUT }
    for (const name of SLIDERS) {
      $<HTMLInputElement>(name).value = String(DEFAULT_GLOSS_LAYOUT[name])
      apply(name)
    }
    refreshPreview()
  })
}

function wireDownloads(): void {
  $<HTMLButtonElement>('download-ttf').addEventListener('click', () => {
    if (state.built)
      download(state.built.ttf, `${state.built.name}.ttf`, 'font/ttf')
  })
  $<HTMLButtonElement>('download-woff2').addEventListener('click', () => {
    if (state.built?.woff2)
      download(state.built.woff2, `${state.built.name}.woff2`, 'font/woff2')
  })
  $<HTMLButtonElement>('download-map').addEventListener('click', () => {
    if (!state.built) return
    download(
      new TextEncoder().encode(JSON.stringify(state.built.map, null, 2)),
      'gloss-map.json',
      'application/json',
    )
  })
}

async function main(): Promise<void> {
  const text = $<HTMLTextAreaElement>('text')
  text.value = DEFAULT_TEXT
  text.addEventListener('input', () => {
    refreshSelection()
    refreshPreview()
  })

  wireLayoutControls()
  wireDownloads()

  $<HTMLButtonElement>('use-curated').addEventListener('click', (event) => {
    state.curatedOnly = !state.curatedOnly
    const button = event.currentTarget as HTMLButtonElement
    button.textContent = state.curatedOnly
      ? 'Back to just my text'
      : 'Use the whole curated list instead'
    refreshSelection()
    refreshPreview()
  })

  $<HTMLInputElement>('use-worship').addEventListener('change', (event) => {
    applyRegister((event.currentTarget as HTMLInputElement).checked)
    refreshSelection()
    refreshPreview()
  })

  $<HTMLButtonElement>('compile').addEventListener(
    'click',
    () => void compile(),
  )

  try {
    await Promise.all([loadEngines(), loadVocabulary()])
  } catch (error) {
    $<HTMLElement>('vocab-stat').textContent = 'failed to load assets'
    log(`${error} — run \`npm run prepare:site\` to stage them.`, 'err')
    return
  }

  refreshSelection()
  refreshPreview()
}

void main()
