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
_annotation_ is Chinese, so a Chinese reader can follow English text (news,
subtitles, classroom handouts) with the meaning riding above the line.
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

1. **Draw the components.** One glyph per ASCII character and one per distinct
   hanzi — about 2,900 glyphs for the whole dictionary — compiled into a TTF
   via `svg2ttf` (`src/compile.ts`).
2. **Assemble the words.** Every vocabulary word becomes one glyph built from
   _references_ to those components: the English word on the Latin baseline,
   its Chinese gloss centred above (`scripts/build-composites.py`). Nothing is
   redrawn, so "science", "scientist" and "scientists" share every outline they
   have in common. Each word glyph is parked at a Private Use Area codepoint;
   at full vocabulary that is ~51k of them, overflowing the BMP PUA into plane
   15 via a format-12 cmap. The advance widens to fit whichever row is wider,
   so a four-hanzi gloss over a short word never bleeds into its neighbours.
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
# 1. Draw the components, plan the words
#    (emits the TTF, composite-plan.json, gloss-map.json + preview.html)
npm run build:font

# 2. Assemble the word glyphs out of shared components
npm run build:composites

# 3. Generate and inject the GSUB calt rules, emit TTF + WOFF2
npm run build:gsub

# 4. Shape sample text with HarfBuzz and assert the rules behave
npm run verify:shaping
```

Then open `build/preview.html` in a browser to see the substitutions live.

The whole thing takes about two minutes for the full 24,646-word vocabulary,
almost all of it in the GSUB stage. To iterate faster on layout or rules,
build the curated subset — a few seconds, and it covers every case the shaping
check exercises:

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
| `--overlay`    | `none`                 | `worship` re-glosses the register's words  |
| `--limit`      | —                      | Cap the vocabulary at N words              |

Glyph proportions — gloss size, the gap above the word, side padding — live in
`DEFAULT_GLOSS_LAYOUT` in `src/gloss.ts`.

`--limit` takes a _prefix_ of the vocabulary, which is ordered
most-useful-first, so a capped build keeps the words you are most likely to
type.

---

## Vocabulary

~24.6k surface forms in two layers:

- **Curated** (`src/gloss-data.ts`, ~1,100 entries): hand-checked glosses for
  the highest-frequency words, and all polysemy alternates. Always wins on
  conflicts. ECDICT's first sense is a dictionary's first sense, not the
  reading a page of English wants — it leads "natural" with 白痴, "medical"
  with 医生, "current" with 涌流 — and those mistakes cluster in the commonest
  words, so the frequency head is checked by hand.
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
`test/gloss.test.ts`. Inflections inherit a curated correction, because
Chinese does not inflect — fixing `grow` fixes grew, grown and growing.

To see what the font would do to a passage without building one:

```bash
npm run report -- --file some-article.txt
```

It prints the shaped result — which words ligate, which sense each one gets,
which fall through as plain English, and which characters have no glyph at
all. This is how the glosses above were found to be wrong in the first place.

### Registers

Church English is a register, not a vocabulary: its words are ordinary English
words carrying senses a general dictionary does not lead with. "Rest" is 安息,
not 休息; "the Word" is 话语, not 词语; "grace" is 恩典, not 优雅. Glossing a
hymn sheet from the general dictionary produces fluent nonsense, and glossing a
news article from the church one is worse — a story about a judge becomes a
story about judgement day.

So the register is a layer. The default dictionary holds the everyday sense of
each of these words and
[`src/gloss-overlay-worship.ts`](src/gloss-overlay-worship.ts) replaces them:

```bash
npm run build:font -- --overlay worship
```

The creator page has the same switch as a checkbox. Words with no everyday
competitor (jesus, hallelujah, apostle, psalm) are in the main dictionary,
where they do no harm.

### What is deliberately not glossed

The font glosses vocabulary, not grammar. Closed-class words —
articles, prepositions, auxiliaries and copulas, modals, coordinators, verb
particles — are listed in [`src/function-words.json`](src/function-words.json)
and excluded from both layers. Their Chinese equivalent depends on the
construction around them, so a fixed gloss is either **wrong** (`in` is
在 / 过 / 对…来说 by phrase; ECDICT's first sense gives 从事于) or **empty**
(是 over `was` tells a reader nothing, and misleads where Chinese uses no
copula at all). An unglossed word renders as plain English, which is the
correct outcome for a word whose job is structural.

Words that carry meaning stay glossed even when they are short and frequent:
pronouns (他/我们), question words, negation (`not` → 不), demonstratives,
quantifiers, time and frequency adverbs, and subordinators with a stable
equivalent (`because` → 因为).

Two more things stay plain, decided by the shaping rules rather than the
dictionary:

- **A capital in the middle of a sentence**, which in English is a name.
  "In one of Twin Falls busiest commercial areas" glossed the place as
  双胞胎中一人 倒下 — a twin, and a fall. A capital after a full stop still
  glosses, and months and weekdays are exempt (they are capitals everywhere,
  and "on Sunday" is exactly what a reader wants glossed). Build with
  `--no-sentence-case` on the GSUB step for a document set in Title Case.
- **The stem of an n't contraction**: "don't" was glossing its first three
  letters as 西班牙贵族, a Spanish nobleman. The cost is that words ending in
  n lose their possessive gloss — "the man's hat" leaves "man" plain.

### How good are the generated glosses?

The curated layer is hand-checked. The generated layer is dictionary data, and
it is worth being clear about what that can and cannot give you.

**One gloss per surface form, chosen without context.** A word gets a single
picture in the font, so a word with several senses gets whichever one the
dictionary offers — `pitch` is glossed 程度 (degree), not 搭 (to erect), and
nothing about "they shall pitch their tents" can change that. Context
alternates (`river bank` → 河岸) are the escape hatch, and they are curated one
collocation at a time.

**Part of speech is inferred where it can be.** ECDICT lists senses noun-first,
so taking the first one gave every verb form its noun's meaning: `looms` was
织布机, a weaving machine. Inflections now take the sense matching the part of
speech the inflection necessarily is — a past tense is a verb — which corrects
about 3,900 entries. A bare lemma has no such signal, so `pitch` and `pasture`
still lead with their noun.

**Register is not modelled.** The glosses are everyday Mandarin: `trumpet` is
喇叭, not the 号角 a Bible translation would use. For a specific register, curate
the vocabulary that matters to it — that is what `CURATED_GLOSS_ENTRIES` is for,
and curated entries always win.

The honest summary: this is a reading aid that is right about common words and
approximate about rare or polysemous ones. It is not a translation.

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

The creator plans and compiles with the same `src/` modules as the CLI, and
runs `scripts/build-composites.py` and `scripts/inject-gloss-gsub.py`
themselves under Pyodide, so a font built in the browser matches one built on
the command line. Pyodide and its wheels load from jsDelivr by default; set
`VITE_PYODIDE_INDEX` at build time to self-host them instead.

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
