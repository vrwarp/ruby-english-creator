# Ruby English Creator

A font builder for English text with Chinese ruby annotations: type ordinary
English, and the font draws the Chinese translation above each word.

```
you type:         I love music

the font draws:        爱   音乐
                  I   love  music
```

Ruby annotation normally runs the other way — a phonetic reading above a
Chinese character. This inverts it: the _base_ text is English and the
_annotation_ is Chinese, so a Chinese reader can follow English text (worship
slides, subtitles, classroom handouts) with the meaning riding above the line.
No markup, no per-word `<ruby>` tags, no runtime — the annotation lives inside
the font file, so it survives anywhere a font does.

The output is a single `.ttf` (plus `.woff2` when Brotli is available). The
glosses appear wherever OpenType contextual alternates (`calt`) are applied —
browsers, most editors and DTP tools, HarfBuzz-based subtitle rendering. In an
application that has contextual alternates switched off, the same text simply
renders as plain English.

**Try it without installing anything:** the
[project site](https://vrwarp.github.io/ruby-english-creator/) has a typing
playground running the pre-built font, and a creator that composes and compiles
a font for your own text in the browser. Pre-generated fonts are committed in
[`examples/`](examples/).

---

## How it works

English words have no codepoint of their own, so the font is built almost
entirely out of GSUB:

1. **Compose.** Every vocabulary word becomes one pre-composed outline — the
   English word on the Latin baseline, its Chinese gloss centered above it —
   and is parked at a Private Use Area codepoint (`src/gloss.ts`). The
   composite's advance widens to fit whichever row is wider, so a four-hanzi
   gloss over a short word never bleeds into its neighbours. Plain ASCII
   glyphs are drawn on the same reduced baseline so unglossed words line up.
2. **Compile.** The composites plus ASCII are packaged as an SVG font and run
   through `svg2ttf` (`index.ts`). At full vocabulary that is ~51k glyphs,
   which overflows the BMP Private Use Area and spills into plane 15 via a
   format-12 cmap.
3. **Wire up GSUB.** `scripts/inject-gloss-gsub.py` generates `calt` ligature
   rules that substitute each typed word with its composite, guarded on both
   sides so `love` never fires inside `clove` or `lovely`, and `sunday` is not
   read as `sun` + `day`.
4. **Verify.** `scripts/verify-gloss-shaping.py` shapes real sentences with
   HarfBuzz and asserts the substitutions actually land.

Polysemous words carry context-triggered senses: `river bank` glosses 河岸
while a standalone `bank` glosses 银行; `hot spring` glosses 温泉 while
`spring came` glosses 春天.

See [PROJECT.md](PROJECT.md) for the GSUB rule architecture and the
constraints behind it.

---

## Requirements

- **Node.js** `>= 22`
- **Python 3** with `pip install -r scripts/requirements.txt`
  (`fonttools` for GSUB injection, `uharfbuzz` for the shaping check).
  Install `brotli` too if you want a `.woff2` alongside the `.ttf`.

## Installation

```bash
npm install
```

Both source fonts are committed, so a fresh clone builds offline. If your
checkout is missing them (sparse clone), run `bash ./test/fetch-fonts.bash`.

---

## Usage

```bash
# 1. Compose the composites and compile the TTF
#    (also emits gloss-map.json + preview.html into build/)
npm run build:font

# 2. Generate and inject the GSUB calt rules
npm run build:gsub

# 3. Shape sample text with HarfBuzz and assert the rules behave
npm run verify:shaping
```

Then open `build/preview.html` in a browser to see the substitutions live.

The full vocabulary is ~51k composite outlines and takes several minutes and
a lot of RAM. While iterating on layout or rules, build the curated subset
instead — it is a few seconds and covers every case the shaping check
exercises:

```bash
npm run build:font -- --vocabulary curated
```

### Build options

| Flag           | Default                | Purpose                                    |
| :------------- | :--------------------- | :----------------------------------------- |
| `--fontName`   | `english-gloss`        | Output font family and filename            |
| `--baseFont`   | PT Sans Narrow Regular | Font the English word is drawn from        |
| `--glossFont`  | Droid Sans Fallback    | Font the Chinese gloss is drawn from       |
| `--out`        | `build/`               | Output directory                           |
| `--vocabulary` | `full`                 | `full` or `curated` (fast iteration build) |
| `--limit`      | —                      | Cap the vocabulary at N words              |

Glyph proportions — gloss size, the gap above the word, side padding — live in
`DEFAULT_GLOSS_LAYOUT` in `src/gloss.ts`.

`--limit` takes a _prefix_ of the vocabulary, which is ordered
most-useful-first, so a capped build keeps the words you are most likely to
type. It exists mainly for web builds: browsers refuse to decompress a WOFF2
larger than 30 MB expanded, and the full vocabulary is 54 MB. The builder
warns when a build crosses that line; the TTF is unaffected.

---

## Vocabulary

~25.5k surface forms in two layers:

- **Curated** (`src/gloss-data.ts`, 815 entries): hand-checked glosses for the
  highest-frequency words plus worship vocabulary, and all polysemy
  alternates. Always wins on conflicts.
- **Generated** (`src/gloss-generated.json`, committed): a 9th-grade reading
  vocabulary distilled from [ECDICT](https://github.com/skywind3000/ECDICT)
  (MIT) — all `zk`/`gk`/`cet4` graded lemmas with a usable pure-Han gloss,
  plus untagged words within corpus-frequency rank 12k (the exam lists omit
  common derivations like "substitution"), expanded with their inflected
  forms. GSUB cannot stem, so every surface form needs its own entry.

Both layers are ordered most-useful-first — curated entries, then generated
ones by corpus frequency — because a size-capped build takes a prefix of them.

Regenerate the bulk layer with:

```bash
npm run generate-data   # auto-downloads the ~66 MB ecdict.csv into data/english/
```

Adding a word by hand means adding an entry to `CURATED_GLOSS_ENTRIES` in
`src/gloss-data.ts`; the authoring rules are documented there and enforced by
`test/gloss.test.ts`. Function words with no stable Chinese equivalent
(the/a/of/will) are deliberately absent — an unglossed word simply renders as
plain English.

---

## The site

`site/` is the published project page: a browser creator and a typing demo,
deployed to GitHub Pages by `.github/workflows/deploy.yml` on every push to
`main`.

```bash
npm run dev:site      # vite dev server on :3000
npm run build:site    # production build into dist-site/
npm run test:site     # playwright smoke tests against the production build
```

`prepare:site` (run automatically by both build commands) stages the source
fonts, the pre-generated web font, and a `vocabulary.json` into
`site/public/`, which is generated and gitignored.

The creator composes and compiles with the same `src/` modules as the CLI, and
injects GSUB by running `scripts/inject-gloss-gsub.py` itself under Pyodide, so
a font built in the browser matches one built on the command line. Pyodide and
its wheels load from jsDelivr by default; set `VITE_PYODIDE_INDEX` at build
time to self-host them instead.

Browser builds are bounded by what a tab can hold — a few thousand words is
comfortable, the full vocabulary is not.

---

## Development & Testing

```bash
npm test              # vitest: dataset validation + glyph composition
npm run test:site     # playwright: the built site in a real browser
npm run lint
npm run format
npx tsc --noEmit && npm run typecheck:site
```

`npm test` covers the TypeScript half (vocabulary invariants, PUA allocation,
composition geometry). The GSUB half is covered by `npm run verify:shaping`,
which needs a built font. `npm run test:site` covers the published site,
including a full in-browser compile. CI runs all three, using the
curated-vocabulary build for the shaping job.

Playwright picks up a Chromium already on the machine if you point
`CHROMIUM_PATH` at it, and routes through `PLAYWRIGHT_PROXY` if the browser
needs a proxy to reach the network.

---

## Third-Party Software Licensing & Attributions

| Software / Resource     | Author / Project                     | License                                                                      | Usage in Project                            |
| :---------------------- | :----------------------------------- | :--------------------------------------------------------------------------- | :------------------------------------------ |
| **opentype.js**         | Frederik De Bleser / opentype.js     | [MIT License](https://github.com/opentypejs/opentype.js/blob/master/LICENSE) | Source font parsing and outline extraction  |
| **svg2ttf**             | Vitaly Puzrin / svg2ttf              | [MIT License](https://github.com/fontello/svg2ttf/blob/master/LICENSE)       | Compiling the SVG font into a TTF binary    |
| **svgpath**             | Vitaly Puzrin / svgpath              | [MIT License](https://github.com/fontello/svgpath/blob/master/LICENSE)       | Scaling composite paths into font units     |
| **fontTools**           | fontTools Contributors               | [MIT License](https://github.com/fonttools/fonttools/blob/main/LICENSE)      | GSUB table construction and WOFF2 export    |
| **uharfbuzz**           | HarfBuzz / uharfbuzz Contributors    | [Apache 2.0](https://github.com/harfbuzz/uharfbuzz/blob/main/LICENSE)        | Shaping verification of the generated rules |
| **ECDICT**              | skywind3000                          | [MIT License](https://github.com/skywind3000/ECDICT/blob/master/LICENSE.txt) | Source corpus for the generated vocabulary  |
| **PT Sans Narrow**      | ParaType                             | [SIL OFL 1.1](https://openfontlicense.org/)                                  | Default base (English) font                 |
| **Droid Sans Fallback** | Google / Android Open Source Project | [Apache 2.0](http://www.apache.org/licenses/LICENSE-2.0)                     | Default gloss (Chinese) font                |

---

## License

Licensed under the [Apache License 2.0](http://choosealicense.com/licenses/apache-2.0/).

## Origin

This project is a fork of
[Ruby Font Creator](https://github.com/edouard-lopez/ruby-font-creator) by
**Édouard Lopez** ([@edouard-lopez](https://github.com/edouard-lopez)) and
**Hugo Lopez** ([@hugolpz](https://github.com/hugolpz)), which builds Chinese
fonts annotated with pinyin. It reuses that project's build scaffolding and
source fonts, and inverts the idea: English base text, Chinese annotation.
Everything specific to pinyin has been removed.
