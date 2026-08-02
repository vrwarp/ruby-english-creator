# Pre-generated fonts

Example output, committed so the fonts can be used (and the demo page served)
without building anything. Both are the full 24,647-word vocabulary with the
complete GSUB machinery: word ligation, boundary guards, and context senses.

| File                  | Size    | For                                             |
| :-------------------- | :------ | :---------------------------------------------- |
| `english-gloss.ttf`   | 8.0 MB  | Desktop install, print, video, subtitle burn-in  |
| `english-gloss.woff2` | 1.4 MB  | Web pages — this is what the demo page loads     |

A font carrying 52,344 glyphs in 8.0 MB is only possible because word glyphs
are TrueType composites: each one references shared component glyphs rather
than carrying its own copy of every letter and hanzi it draws. Built as
independent outlines the same vocabulary came to 54 MB, which also put the
WOFF2 past the 30 MB decompressed ceiling browsers enforce — it compressed
fine and then failed to load. See PROJECT.md for the details.

## Rebuilding them

```bash
npm run build:font        # draw components, plan words
npm run build:composites  # assemble word glyphs from components
npm run build:gsub        # inject GSUB, emit TTF + WOFF2
npm run verify:shaping    # assert the rules behave

cp build/english-gloss.ttf build/english-gloss.woff2 examples/
```

About two minutes end to end, nearly all of it in the GSUB stage.

## Converting between formats

The formats are interchangeable — nothing is lost either way:

```bash
python3 -c "from fontTools.ttLib import TTFont; f=TTFont('examples/english-gloss.ttf'); f.flavor='woff2'; f.save('english-gloss.woff2')"
python3 -c "from fontTools.ttLib import TTFont; f=TTFont('examples/english-gloss.woff2'); f.flavor=None; f.save('english-gloss.ttf')"
```

## Licensing

Generated from PT Sans Narrow (SIL OFL 1.1) and Droid Sans Fallback
(Apache-2.0); glosses derive from [ECDICT](https://github.com/skywind3000/ECDICT)
(MIT). Outlines from the source fonts are embedded in the components, so
redistribution follows those licenses.
