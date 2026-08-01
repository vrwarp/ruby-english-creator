/**
 * Runs scripts/inject-gloss-gsub.py in the browser.
 *
 * The script is inlined at build time and executed by fontTools under Pyodide,
 * unmodified — the browser creator and the command line therefore emit the
 * same GSUB tables from the same source. Pyodide and its wheels come from the
 * jsDelivr CDN on first use (~10 MB, cached by the browser afterwards) rather
 * than being committed to the repository.
 */
import injectGlossGsubSource from '../scripts/inject-gloss-gsub.py?raw'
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

export interface GsubResult {
  ttf: Uint8Array
  /** Absent when brotli is unavailable in the runtime. */
  woff2: Uint8Array | null
  output: string
}

/**
 * Injects `calt` rules into a compiled TTF and returns the font in both
 * formats, exactly as `npm run build:gsub` would on the command line.
 */
export async function injectGsub(
  ttf: Uint8Array,
  glossMap: GlossMapEntry[],
  log: Logger,
): Promise<GsubResult> {
  const pyodide = await prewarm(log)

  pyodide.FS.writeFile('/font.ttf', ttf)
  pyodide.FS.writeFile('/gloss-map.json', JSON.stringify(glossMap))
  pyodide.globals.set('__gloss_gsub_source', injectGlossGsubSource)

  log('building GSUB lookups with fontTools…')
  const output = String(
    pyodide.runPython(`
import io, sys, contextlib

argv = sys.argv
sys.argv = ["inject-gloss-gsub.py", "/font.ttf", "/gloss-map.json", "/out.ttf"]
captured = io.StringIO()
try:
    with contextlib.redirect_stdout(captured), contextlib.redirect_stderr(captured):
        exec(compile(__gloss_gsub_source, "inject-gloss-gsub.py", "exec"),
             {"__name__": "__main__"})
except SystemExit as exit_status:
    if exit_status.code:
        raise
finally:
    sys.argv = argv
captured.getvalue()
`),
  )

  const result: GsubResult = {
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
