/**
 * Typing demo: loads the pre-generated english-gloss font and hands the user a
 * contenteditable box. Everything visible after that is the font doing the
 * work — no text transformation happens here.
 */
import './style.css'

// Public-dir asset: resolve against the site base, not the JS chunk's URL.
const FONT_URL = `${import.meta.env.BASE_URL}fonts/english-gloss.woff2`

const SAMPLES = [
  'I love music and the mountains',
  'river bank / bank / hot spring / spring',
  'lovely clove sunday someone',
  // The guards, visible: a name mid-sentence stays plain, a month does not,
  // and "don" is not a word here.
  "We don't open the Blue Door on Sunday",
  'The ancient scientists discovered that knowledge requires patience',
]

const DEFAULT_TEXT = 'I love music and the mountains'

const $ = <T extends HTMLElement>(id: string): T =>
  document.getElementById(id) as T

async function loadFont(): Promise<void> {
  const bar = $<HTMLElement>('loading-bar')
  const note = $<HTMLElement>('loading-note')

  const response = await fetch(FONT_URL)
  if (!response.ok) {
    throw new Error(`${response.status} ${response.statusText}`)
  }

  // Stream it so the progress bar is real rather than decorative.
  const total = Number(response.headers.get('content-length')) || 0
  const reader = response.body?.getReader()
  let bytes: Uint8Array

  if (reader) {
    const chunks: Uint8Array[] = []
    let received = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      chunks.push(value)
      received += value.length
      bar.style.width = total
        ? `${Math.round((received / total) * 100)}%`
        : '60%'
    }
    bytes = new Uint8Array(received)
    let offset = 0
    for (const chunk of chunks) {
      bytes.set(chunk, offset)
      offset += chunk.length
    }
  } else {
    bytes = new Uint8Array(await response.arrayBuffer())
  }

  bar.style.width = '100%'
  note.textContent = 'Registering the font…'

  const face = new FontFace('english-gloss', bytes.buffer as ArrayBuffer)
  await face.load()
  document.fonts.add(face)
}

function wireUp(): void {
  const box = $<HTMLElement>('typebox')
  const stat = $<HTMLElement>('stat')
  const toggle = $<HTMLButtonElement>('toggle')

  const updateStat = () => {
    const words = (box.innerText.toLowerCase().match(/[a-z]+/g) ?? []).length
    stat.textContent = `${words} word${words === 1 ? '' : 's'}`
  }

  box.textContent = DEFAULT_TEXT
  updateStat()
  box.addEventListener('input', updateStat)

  // Keep pasted content plain: rich text would drag in its own font stack and
  // the glosses would vanish for reasons that look like a bug.
  box.addEventListener('paste', (event) => {
    event.preventDefault()
    const text = event.clipboardData?.getData('text/plain') ?? ''
    document.execCommand('insertText', false, text)
  })

  toggle.addEventListener('click', () => {
    const plain = box.classList.toggle('plain')
    toggle.textContent = plain ? 'Show with glosses' : 'Show without glosses'
  })

  $<HTMLButtonElement>('clear').addEventListener('click', () => {
    box.textContent = ''
    updateStat()
    box.focus()
  })

  const samples = $<HTMLElement>('samples')
  for (const sample of SAMPLES) {
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'secondary small'
    button.textContent = sample
    button.addEventListener('click', () => {
      box.textContent = sample
      updateStat()
      box.focus()
    })
    samples.append(button)
  }
}

async function main(): Promise<void> {
  try {
    await loadFont()
  } catch (error) {
    const loading = $<HTMLElement>('loading')
    loading.innerHTML = `<strong>Could not load the font.</strong>
      <p class="small muted">${String(error)} — the demo needs
      <code>fonts/english-gloss.woff2</code>, staged by
      <code>npm run prepare:site</code>.</p>`
    return
  }
  $<HTMLElement>('loading').classList.add('hidden')
  $<HTMLElement>('stage').classList.remove('hidden')
  wireUp()
}

void main()
