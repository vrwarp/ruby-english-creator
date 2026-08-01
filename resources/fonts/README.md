# Source fonts

The builder draws every composite from two source fonts: the English word from
the base font, the Chinese gloss above it from the CJK font. Both are committed
so a fresh clone builds without network access; override either at build time
with `--baseFont` / `--glossFont`.

### PT Sans Narrow — default base (English) font

[PT Sans Narrow](https://fonts.google.com/specimen/PT+Sans+Narrow) by
[ParaType](https://www.paratype.com/) (Alexandra Korolkova, Olga Umpeleva, and
Vladimir Yefimov), under the
[SIL Open Font License 1.1](https://openfontlicense.org/). Narrow proportions
keep composite advances close to the width of the gloss above them.

Note: this copy carries an inherited modification from the upstream Ruby Font
Creator project, which injected 3rd-tone (caron) composites `ǎ ǐ ǒ ǔ ǚ` into
the binary with `fonttools`. Those glyphs are unused here and harmless.

### Droid Sans Fallback — default gloss (Chinese) font

[Droid Sans Fallback](https://en.wikipedia.org/wiki/Droid_(typeface)) by
Google / the Android Open Source Project, under the
[Apache License 2.0](http://www.apache.org/licenses/LICENSE-2.0). Broad Han
coverage in a single file, at a size that is reasonable to commit.

`test/fetch-fonts.bash` re-downloads it if the checkout is missing it (e.g. a
sparse clone).
