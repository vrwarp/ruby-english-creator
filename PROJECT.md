# Project: Ruby English Creator

Architecture notes for the English-with-Chinese-ruby font builder. For usage,
see [README.md](README.md).

## The core problem

Ruby annotation in a font is easy when the base text is Chinese: one hanzi is
one codepoint, so you pre-compose "character + annotation above" into that
codepoint's outline and you are done.

English has no such handle. A word is a _sequence_ of codepoints, and the unit
that needs an annotation is the whole sequence. Nothing in a font can draw
"above the next four characters". So the entire design falls out of one
constraint:

> The annotated form must be a single glyph, and the shaper must be persuaded
> to swap a typed word for it.

That makes the font a large PUA glyph bank plus a large GSUB program. Every
design decision below is downstream of that.

## Pipeline

```
src/gloss-data.ts ──┐
                    ├─► buildGlossPlan()  ─► PUA assignment + gloss-map.json
src/gloss-generated.json ┘        │
                                  ▼
      resources/fonts/*.ttf ─► planWordComponents()  ─► composite-plan.json
                                  │                     (where each character sits)
                                  ▼
                 component glyphs (ASCII + distinct hanzi)
                            SVG font XML ─► svg2ttf ─► build/english-gloss.ttf
                                  │
                                  ▼
                   scripts/build-composites.py (fontTools)
                                  │  word glyph ⇒ refs to components
                                  ▼
                   scripts/inject-gloss-gsub.py (fontTools)
                                  │  GSUB calt: typed word ⇒ word glyph
                                  ▼
                   build/english-gloss.{ttf,woff2}
                                  │
                                  ▼
                   scripts/verify-gloss-shaping.py (HarfBuzz)
```

| Stage          | Code                                                  | Output                         |
| :------------- | :---------------------------------------------------- | :----------------------------- |
| Vocabulary     | `src/gloss-data.ts`, `scripts/generate-gloss-data.py` | word → gloss entries           |
| PUA assignment | `buildGlossPlan()` in `src/gloss.ts`                  | glyph jobs + `gloss-map.json`  |
| Planning       | `planWordComponents()` in `src/gloss.ts`              | character placements per word  |
| Components     | `compileFont()` in `src/compile.ts`                   | component TTF + composite plan |
| Assembly       | `scripts/build-composites.py`                         | word glyphs as composites      |
| Feature wiring | `scripts/inject-gloss-gsub.py`                        | GSUB `calt`, WOFF2             |
| Verification   | `scripts/verify-gloss-shaping.py`                     | pass/fail per shaping case     |

## Coordinate system

Composition happens in "canvas units": y-down, 80 units tall, Latin baseline
at y=64, gloss row starting at y=2. The build scales by 12.5 and flips y into
a 1000-UPM em square with an 800 ascent, so the canvas baseline at 64 lands
exactly on the font baseline at 0.

The English row is drawn at 40 canvas units — half the 80-unit em — rather
than filling the space above the baseline, which is what frees the top of the
em for the 24-unit gloss row. ASCII glyphs are re-drawn at that same reduced
size rather than passed through from the source font; otherwise unglossed
words would tower over glossed ones on the same line.

Each composite's advance is `max(word width, gloss width) + 2 × pad`, with
both rows centered inside it. A short word under a long gloss (`go` / 去)
therefore gets extra sidebearing instead of an overlapping neighbour.

## Why word glyphs are composites

The naive build draws each word as its own outline: 52,342 glyphs, every one
carrying full copies of the letters and hanzi it shows. That is enormously
redundant, because the vocabulary is mostly variations on itself — 13,951 of
the 23,536 generated entries are inflected forms, so "science", "scientist",
"scientists" and "scientific" each redraw the same shapes, and every word
exists twice over for its title-case variant.

So the font is built in two layers:

- **Components**: one glyph per ASCII character and one per distinct hanzi.
  The full dictionary needs 2,922 of them. Hanzi components are drawn at gloss
  size on the shared baseline and parked in supplementary PUA-B while the
  build runs; `build-composites.py` unmaps them once the words reference them.
- **Word glyphs**: TrueType composites, i.e. lists of `(component, dx, dy)`
  records. Nothing is redrawn.

The effect on the full vocabulary:

|               |      Outlines per word | Composites |
| :------------ | ---------------------: | ---------: |
| TTF           |                  54 MB |     8.0 MB |
| WOFF2         |    3.0 MB (unloadable) |     1.4 MB |
| Compose stage | ~15 min, 360 MB of SVG |        4 s |

A word glyph now averages ~107 bytes, so an inflected form costs about as much
as the record listing its letters — which is why the dictionary can afford to
carry every surface form separately (GSUB cannot stem, so it has to).

The size collapse also retired a real constraint: the 54 MB build could not
ship as WOFF2 at all, because browsers refuse to decompress one larger than
30 MB expanded (`Failed to convert WOFF 2.0 font to SFNT`). At 8.0 MB the
whole vocabulary fits comfortably, so there is one font rather than a desktop
build and a cut-down web build.

Three things make this safe rather than clever:

- **One component per character, always.** Text layout in a font is not a
  character-by-character operation: opentype's `stringToGlyphs` applies the
  source font's ligatures, so PT Sans Narrow returns four glyphs for the five
  characters of "flock". Pairing that run with the characters by index shifted
  every letter after the ligature and dropped the last one, silently breaking
  1,218 composites — every word containing `fi` or `fl`. Placement now walks
  characters and looks each one up individually, and `test/gloss.test.ts`
  requires the components of a word to spell it back.
- `planWordComponents` drives both the font and the browser preview —
  `composeWordGlyph` is defined in terms of it — so the two cannot disagree
  about where a letter goes.
- Component offsets are integers in font units, so a component can land up to
  half a unit from where a redrawn outline would have — 0.05% of an em, and
  measured bounding boxes match the reference to within 1 unit.

## PUA allocation

Composites start at **U+E100**, leaving U+E000–U+E0FF free for hand-added
glyphs. Each vocabulary word claims two codepoints (lowercase and title-case),
and each context sense claims two more. At the full ~25.4k-word vocabulary
that is ~51k composites, which overflows the BMP PUA (ends U+F8FF) — the
allocator then jumps to supplementary PUA-A (U+F0000–U+FFFFD) and svg2ttf
emits a format-12 cmap subtable to address it.

Title-case is a separate glyph rather than a case-folding trick because the
composite bakes the whole word into one outline: `Love` and `love` are
different pictures. Fully-uppercase words are not covered — a five-glyph
explosion per word for a case that mostly appears in headings, where the gloss
row is unwanted anyway.

## GSUB rule architecture

Generated by `scripts/inject-gloss-gsub.py`, whose module docstring is the
authoritative description. The essentials:

**Why hand-built tables instead of feaLib.** feaLib compiles every
chained-context rule into its own format-3 subtable. At vocabulary scale that
is tens of thousands of subtables, whose lookup-header offsets alone blow past
OpenType's 16-bit offset arithmetic — both the HarfBuzz repacker and
fontTools' overflow resolution give up ("All candidates overflowed").
Class-based format-2 chained contexts pack hundreds of rules per subtable,
collapsing the vocabulary into a few dozen subtables that compile in seconds.

**Guards are the whole game.** A naive ligature for `love` also fires inside
`clove`, `lovely`, and `glovebank`. Each chunk of the vocabulary therefore
gets one `LigatureSubst` lookup plus a format-2 chained-context lookup that
gates it:

- a **pre-guard** consumes any letter preceded by a letter, so only word-start
  positions are ever considered;
- a **post-guard** per word rejects a match followed by a letter, so `sunday`
  is not read as `sun` + `day`;
- a **mid-sentence guard** per word dispatches into a second, lowercase-only
  ligature lookup when the backtrack reads [space, letter], so a capital in
  the middle of a sentence — which in English is a name — finds no ligature
  and stays plain. Its backtrack counts an already-ligated composite as a
  letter, because by the time `Twin` is considered, `called` is a composite;
- an **apostrophe guard** on words ending in n, because every English 't
  contraction is an n't and `don't` was glossing `don` as 西班牙贵族;
- rules are emitted longest-word-first, and within a class set the first
  matching rule wins, so compounds beat their parts.

Because every word carries its own post-guard, the partition of words into
chunks is arbitrary — correctness does not depend on which chunk holds a
compound.

**Context senses** ("river bank" → 河岸) get a small format-3 lookup that runs
_before_ the default lookups, with the same guards plus one backtrack rule per
context form. The backtrack matches both the raw letters and the context
word's own composite, since by then `river` may already have been ligated.

## Testing

Two halves, because the artifact is half data and half OpenType table:

- **`npm test`** (Vitest, `test/`) covers everything expressible in
  TypeScript: vocabulary invariants (unique lowercase words, pure-Han glosses,
  context words that are themselves vocabulary), PUA allocation and overflow,
  curated-over-generated merge precedence, composition geometry (advance
  covers both rows, gloss ink clears the Latin baseline), and the font engine.
- **`npm run verify:shaping`** covers what only a shaper can answer: does
  HarfBuzz actually produce the composite glyph for this sentence? It asserts
  ligation, both guard directions, compound-beats-parts, title-case, the
  mid-sentence and apostrophe guards (and the month exemption from the
  former), and each context sense.

The shaping check runs against a curated-vocabulary build in CI (the full
build is too slow for a per-PR job); `test/gloss.test.ts` asserts that every
word the check looks up is in fact curated, so the two never drift apart.

## Code layout

```
index.ts                        CLI: parse args, write TTF + gloss-map + preview
src/
  compile.ts                    vocabulary → component TTF + composite plan (shared: CLI + browser)
  font.ts                       minimal opentype.js wrapper (widths + outlines)
  gloss.ts                      layout, composition, PUA assignment, gloss map
  gloss-data.ts                 curated vocabulary + merge with generated
  gloss-generated.json          bulk vocabulary (committed, regenerable)
  types.ts                      GlossEntry / GlossAlternate
scripts/
  generate-gloss-data.py        ECDICT → gloss-generated.json
  build-composites.py           word glyphs from shared components (fontTools; also runs in the browser)
  inject-gloss-gsub.py          GSUB calt construction (fontTools; also runs in the browser)
  verify-gloss-shaping.py       HarfBuzz shaping assertions
  prepare-site.js               stages site assets into site/public/
site/
  index.html + creator.ts       in-browser creator
  demo.html + demo.ts           typing playground on the pre-built font
  gsub.ts                       Pyodide bridge running inject-gloss-gsub.py
  e2e/                          Playwright smoke tests of the built site
examples/                       pre-generated fonts (committed)
resources/fonts/                committed base + gloss fonts
test/                           Vitest suites
```

## The browser creator

The site's creator is not a reimplementation. It imports `src/compile.ts` for
the components and the plan, and executes `scripts/build-composites.py` and
`scripts/inject-gloss-gsub.py` verbatim under Pyodide, so a font built in a tab
is the same artifact the CLI produces for the same inputs. The only thing the
browser changes is scale: it builds the words in your text rather than the
whole dictionary, since GSUB compilation over 25k words is a minute and a half
of CPU no matter where it runs.

Pyodide (~10 MB runtime plus the fontTools and brotli wheels) loads from
jsDelivr rather than being vendored — the upstream project committed a copy for
offline PWA support, which is not a goal here. `VITE_PYODIDE_INDEX` points the
build at a self-hosted copy instead; the e2e tests use it to run hermetically.

## Known limits

- **No stemming.** GSUB matches literal sequences, so every inflected form
  needs its own vocabulary entry. `generate-gloss-data.py` expands ECDICT's
  `exchange` field to cover this, but a word outside the dictionary renders
  unglossed rather than approximately glossed.
- **Multi-word phrases are not glossed as units.** Only single words ligate;
  the context mechanism changes which _sense_ a word gets, not the span.
- **Uppercase and hyphenated forms** fall through to plain English.
- **No word-sense disambiguation.** One glyph per surface form means one fixed
  sense, chosen at build time with no view of the sentence. `pitch` is 程度
  whether you meant the degree or the tent. The `alternates` mechanism is the
  only lever, and it is manual, one collocation at a time. Inflections at
  least get the right part of speech (a past tense is a verb), which is worth
  ~3,900 entries; bare lemmas have no such signal.
- **Register is not modelled.** Generated glosses are everyday Mandarin from a
  general dictionary — `woe` is 悲哀, not the 祸哉 of a Bible translation.
  Curation is the remedy, and it is per-register.
- **Grammar is not glossed, and cannot be.** Closed-class words are excluded
  by policy (`src/function-words.json`) because their Chinese equivalent is a
  property of the construction, not the word. The same limit bites any word
  whose part of speech is ambiguous — GSUB matches letters, so `well` (adverb
  vs. discourse marker vs. water well) gets one gloss or none. Where a content
  sense clearly dominates, the curated layer pins it (`like` → 喜欢); where
  neither dominates, the word is left out.
- **File size.** 7.8 MB is still a large font by normal standards — the glyph
  count is the vocabulary, not the alphabet. Subsetting to the text you
  actually need (what the browser creator does) is the answer when that
  matters.
- **WOFF2 tops out at 30 MB decompressed.** No longer binding at 7.8 MB, but
  it is a hard decoder limit rather than something table hygiene can fix, so
  it caps how far the vocabulary can grow in a web-delivered font. The GSUB
  injector warns if a build crosses it.
- **GSUB compilation is now the slow stage**, ~100 s of the ~2 min full build,
  since composing no longer costs anything worth measuring.
