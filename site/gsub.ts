/**
 * Runs the project's two fontTools stages in the browser: assembling word
 * glyphs from shared components, then injecting the GSUB rules.
 *
 * Both scripts are inlined at build time and executed unmodified under
 * Pyodide, so the browser creator and the command line emit the same font
 * from the same source. Pyodide and its wheels come from the jsDelivr CDN on
 * first use (~10 MB, cached by the browser afterwards) rather than being
 * committed to the repository.
 */
import buildCompositesSource from '../scripts/build-composites.py?raw'
import injectGlossGsubSource from '../scripts/inject-gloss-gsub.py?raw'
import type { CompositePlan } from '../src/compile.js'
import type { GlossMapEntry } from '../src/gloss.js'

const PYODIDE_VERSION = '0.26.4'
/**
 * Where the Pyodide runtime and its wheels come from. Defaults to jsDelivr so
 * nothing large has to live in the repository; set VITE_PYODIDE_INDEX at build
 * time to self-host it instead (air-gapped deploys, and the e2e tests, do
 * exactly that).
 */
const PYODIDE_INDEX =
  import.meta.env.VITE_PYODIDE_INDEX ||
  `https://cdn.jsdelivr.net/pyodide/v${PYODIDE_VERSION}/full/`

type Pyodide = {
  FS: {
    writeFile(path: string, data: Uint8Array | string): void
    readFile(path: string): Uint8Array
  }
  loadPackage(names: string[]): Promise<void>
  runPython(code: string): unknown
  globals: { set(name: string, value: unknown): void }
}

declare global {
  interface Window {
    loadPyodide?: (options: { indexURL: string }) => Promise<Pyodide>
  }
}

export type Logger = (message: string) => void

let pyodidePromise: Promise<Pyodide> | null = null

function loadScript(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script')
    script.src = src
    script.onload = () => resolve()
    script.onerror = () => reject(new Error(`failed to load ${src}`))
    document.head.append(script)
  })
}

async function initPyodide(log: Logger): Promise<Pyodide> {
  if (!window.loadPyodide) {
    log('fetching the Pyodide runtime…')
    await loadScript(`${PYODIDE_INDEX}pyodide.js`)
  }
  const pyodide = await window.loadPyodide!({ indexURL: PYODIDE_INDEX })
  log('loading fontTools and brotli wheels…')
  await pyodide.loadPackage(['fonttools', 'brotli'])
  return pyodide
}

/** Starts the (slow) Pyodide boot early, e.g. while glyphs are composing. */
export function prewarm(log: Logger = () => {}): Promise<Pyodide> {
  pyodidePromise ??= initPyodide(log)
  return pyodidePromise
}

export interface AssembleResult {
  ttf: Uint8Array
  /** Absent when brotli is unavailable in the runtime. */
  woff2: Uint8Array | null
  output: string
}

/** Runs one of the project's scripts as `__main__` with the given argv. */
function runScript(
  pyodide: Pyodide,
  globalName: string,
  source: string,
  argv: string[],
): string {
  pyodide.globals.set(globalName, source)
  return String(
    pyodide.runPython(`
import io, sys, contextlib

_saved_argv = sys.argv
sys.argv = ${JSON.stringify(argv)}
_captured = io.StringIO()
try:
    with contextlib.redirect_stdout(_captured), contextlib.redirect_stderr(_captured):
        exec(compile(${globalName}, ${JSON.stringify(argv[0])}, "exec"),
             {"__name__": "__main__"})
except SystemExit as exit_status:
    if exit_status.code:
        raise
finally:
    sys.argv = _saved_argv
_captured.getvalue()
`),
  )
}

/**
 * Assembles the word glyphs from components and injects the `calt` rules,
 * returning the font in both formats — exactly what
 * `npm run build:composites && npm run build:gsub` produces on the command
 * line, from the same two scripts.
 */
export async function assembleFont(
  ttf: Uint8Array,
  composites: CompositePlan,
  glossMap: GlossMapEntry[],
  log: Logger,
): Promise<AssembleResult> {
  const pyodide = await prewarm(log)

  pyodide.FS.writeFile('/font.ttf', ttf)
  pyodide.FS.writeFile('/composite-plan.json', JSON.stringify(composites))
  pyodide.FS.writeFile('/gloss-map.json', JSON.stringify(glossMap))

  log('assembling word glyphs from shared components…')
  let output = runScript(
    pyodide,
    '__build_composites_source',
    buildCompositesSource,
    ['build-composites.py', '/font.ttf', '/composite-plan.json', '/out.ttf'],
  )

  log('building GSUB lookups with fontTools…')
  output += runScript(pyodide, '__gloss_gsub_source', injectGlossGsubSource, [
    'inject-gloss-gsub.py',
    '/out.ttf',
    '/gloss-map.json',
    '/out.ttf',
  ])

  const result: AssembleResult = {
    ttf: pyodide.FS.readFile('/out.ttf'),
    woff2: null,
    output,
  }
  try {
    result.woff2 = pyodide.FS.readFile('/out.woff2')
  } catch {
    // The script prints its own note when brotli is missing.
  }
  return result
}
