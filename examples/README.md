# Pre-generated fonts

Example output, committed so the fonts can be used (and the demo page served)
without building anything.

| File                      | Vocabulary   | Size            | For                                          |
| :------------------------ | :----------- | :-------------- | :------------------------------------------- |
| `english-gloss.ttf`       | 25,490 words | 54 MB           | Desktop install, print, video, subtitle burn-in |
| `english-gloss-web.woff2` | 12,000 words | 1.7 MB (24 MB decompressed) | Web pages — this is what the demo page loads |

Both carry the full GSUB `calt` machinery: word ligation, boundary guards, and
context senses.

## Why the web font is smaller

Browsers refuse to decompress a WOFF2 larger than **30 MB expanded**, which
the full vocabulary blows past — it compresses to a perfectly reasonable 3 MB
and then fails to load with `Failed to convert WOFF 2.0 font to SFNT`. The TTF
has no such limit, which is why the full font ships in that format only.

The vocabulary is ordered most-useful-first (curated entries, then generated
ones by corpus frequency), so the 12,000-word web build is a prefix rather
than an arbitrary slice: it keeps the words you are most likely to type.

## Rebuilding them

```bash
# full font (several minutes, wants ~8 GB of RAM)
npm run build:font
npm run build:gsub
cp build/english-gloss.ttf examples/

# web font
npm run build:font -- --limit 12000 --fontName english-gloss-web --out build/web
python3 scripts/inject-gloss-gsub.py build/web/english-gloss-web.ttf build/web/gloss-map.json
cp build/web/english-gloss-web.woff2 examples/
```

`--limit` takes a prefix of the vocabulary; the builder warns when a build is
too large for the WOFF2 ceiling.

## Converting between formats

The formats are interchangeable — nothing is lost either way:

```bash
python3 -c "from fontTools.ttLib import TTFont; f=TTFont('examples/english-gloss.ttf'); f.flavor='woff2'; f.save('english-gloss.woff2')"
python3 -c "from fontTools.ttLib import TTFont; f=TTFont('examples/english-gloss-web.woff2'); f.flavor=None; f.save('english-gloss-web.ttf')"
```

## Licensing

Generated from PT Sans Narrow (SIL OFL 1.1) and Droid Sans Fallback
(Apache-2.0); glosses derive from [ECDICT](https://github.com/skywind3000/ECDICT)
(MIT). Outlines from the source fonts are embedded in the composites, so
redistribution follows those licenses.
