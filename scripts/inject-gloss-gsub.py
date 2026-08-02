#!/usr/bin/env python3
"""
Inject GSUB calt rules into the English gloss font.

The font is built entirely out of GSUB: every vocabulary word is ligated into
its pre-composed composite glyph (English word + Chinese gloss above), parked
at a PUA codepoint by index.ts.

The GSUB table is built directly with fontTools otTables rather than through
feaLib. feaLib compiles every chained-context rule to its own format-3
(coverage-based) subtable; at ~10k words that is ~20-30k subtables, whose
2-byte lookup-header offsets alone exceed OpenType's 16-bit offset arithmetic
— both the HarfBuzz repacker and fontTools' overflow resolution give up
("All candidates overflowed"). Class-based format-2 chained contexts encode
hundreds of rules per subtable, collapsing the whole vocabulary into a few
dozen subtables that pack trivially (and compile in seconds instead of
minutes).

Rule architecture, per chunk of the vocabulary (chunks keep each subtable's
internal 16-bit offsets comfortable):

* One LigatureSubst lookup (LIG) mapping each chunk word's letter sequences
  (lowercase and title-case) to its composite glyph.
* One ChainContextSubst format-2 lookup gating where LIG may apply. Its
  input ClassDef puts [x X] into one class per letter; backtrack and
  lookahead ClassDefs put every letter into class 1. Each first-letter
  class set holds, in order:
  1. a pre-guard rule (backtrack=[letter], no substitutions): any letter
     preceded by a letter is consumed, so only word-start positions are
     ever considered — "love" cannot fire inside "clove", and start of
     text needs no space matching;
  2. per word, longest first: a post-guard rule (input=word classes,
     lookahead=[letter], no substitutions) rejecting "sunday" ≠ "sun"+…,
     then a dispatch rule applying LIG at position 0. At a position that
     survives its guards LIG can only match the guarded word: any longer
     vocabulary word sharing the prefix would have tripped that word's
     post-guard. A mixed-case sequence ("sUn") dispatches but matches no
     ligature and is a no-op.
  Within a class set the first matching rule wins and guard rules consume
  the position, which is exactly the precedence this layout relies on.
  Any partition of words into chunks is correct: lookups scan positions
  independently and every word carries its own post-guard, so a prefix is
  suppressed in its own lookup regardless of which chunk holds a compound.

* A capital mid-sentence is a name, not a word, so a second (lowercase-only)
  ligature lookup exists per chunk and one extra rule per word dispatches
  into it when the backtrack reads [space, letter]. A title-case sequence
  then finds no ligature and stays plain English — "In one of Twin Falls"
  keeps its place name instead of reading 双胞胎中一人 倒下. Pass
  --no-sentence-case to gloss title-case anywhere, which is what a document
  set in Title Case wants.

* Words with context-triggered senses ("river bank" → 河岸) additionally
  get a small format-3 (coverage-based) lookup that runs BEFORE all the
  default lookups, with its own pre/post guards and one backtrack rule per
  context form (raw letters, and the context word's ligated composites for
  robustness), dispatching into a per-word sense LigatureSubst.

Usage:
    python3 scripts/inject-gloss-gsub.py [--no-sentence-case] \
        <font.ttf> <gloss-map.json> [output.ttf]

If output.ttf is omitted the input font is overwritten.

Requires: pip3 install fonttools
"""

import json
import os
import sys

try:
    from fontTools.ttLib import TTFont, newTable
    from fontTools.ttLib.tables import otTables
    from fontTools.otlLib.builder import buildLigatureSubstSubtable, buildLookup
except ImportError:
    print("Error: fonttools not installed. Run: pip3 install fonttools", file=sys.stderr)
    sys.exit(1)

# Words per merged lookup pair; sized so a format-2 subtable's internal
# 16-bit offsets (class-set offsets + the rule data for each word) stay far
# below the 64 KB limit. Each word costs three or four rules — post-guard,
# mid-sentence guard, dispatch, and an apostrophe guard if it ends in n — so
# this shrank when those guards were added; at 600 the vocabulary overflowed
# with OTLOffsetOverflowError on ChainSubClassSet.
MAX_WORDS_PER_LOOKUP = 300

LETTER_CLASS = 1  # class of every letter in backtrack/lookahead ClassDefs
APOSTROPHE_CLASS = 2  # lookahead class of ' and ’, to stop "don't" → "don"
APOSTROPHES = ("'", "\u2019")
SPACE_CLASS = 3  # backtrack class of the space, for the mid-sentence guard

# Browsers refuse to decompress a WOFF2 larger than this once expanded.
WOFF2_DECOMPRESSED_LIMIT = 30 * 1024 * 1024


def parse_codepoint(cp: str) -> int:
    return int(cp.replace("U+", ""), 16)


class GlyphResolver:
    def __init__(self, font: TTFont):
        self.cmap = font.getBestCmap()
        self.glyph_id = font.getReverseGlyphMap()
        self.missing = []

    def get(self, cp: int, context: str):
        name = self.cmap.get(cp)
        if name is None:
            self.missing.append(f"U+{cp:04X} ({context})")
        return name

    def for_char(self, char: str, context: str):
        return self.get(ord(char), context)

    def sequence(self, text: str, context: str):
        seq = [self.for_char(char, context) for char in text]
        return None if None in seq else seq

    def sorted_glyphs(self, names):
        return sorted(set(names), key=lambda g: self.glyph_id[g])


def letter_glyphs(res: GlyphResolver):
    """{letter: [glyph names for x and X]} for letters present in the cmap."""
    table = {}
    for cp in range(ord("a"), ord("z") + 1):
        pair = [g for g in (res.cmap.get(cp), res.cmap.get(cp - 0x20)) if g]
        if pair:
            table[chr(cp)] = pair
    return table


def make_coverage(res: GlyphResolver, names):
    cov = otTables.Coverage()
    cov.glyphs = res.sorted_glyphs(names)
    return cov


def make_class_def(mapping):
    cd = otTables.ClassDef()
    cd.classDefs = dict(mapping)
    return cd


def subst_record(sequence_index, lookup_index):
    rec = otTables.SubstLookupRecord()
    rec.SequenceIndex = sequence_index
    rec.LookupListIndex = lookup_index
    return rec


def class_rule(backtrack, input_rest, lookahead, records):
    rule = otTables.ChainSubClassRule()
    rule.Backtrack = list(backtrack)
    rule.BacktrackGlyphCount = len(rule.Backtrack)
    rule.Input = list(input_rest)
    rule.InputGlyphCount = len(rule.Input) + 1  # includes the class-set glyph
    rule.LookAhead = list(lookahead)
    rule.LookAheadGlyphCount = len(rule.LookAhead)
    rule.SubstLookupRecord = list(records)
    rule.SubstCount = len(rule.SubstLookupRecord)
    return rule


def build_chunk_lookups(
    res: GlyphResolver,
    letters,
    chunk,
    lig_lookup_index,
    sentence_case=True,
    composites=(),
):
    """Lookups for one vocabulary chunk: (both-cases lig, lowercase-only lig,
    format-2 chain). The lowercase-only lookup is what the mid-sentence guard
    dispatches into; it is None when sentence-case gating is off."""
    letter_class = {letter: i + 1 for i, letter in enumerate(sorted(letters))}

    ligatures = {}
    lower_ligatures = {}
    class_sets = {}  # first-letter class -> [ChainSubClassRule]
    for entry in chunk:  # already sorted longest-first
        word = entry["word"]
        added = False
        for key, text in (("lower", word), ("title", word[0].upper() + word[1:])):
            seq = res.sequence(text, word)
            target = res.get(parse_codepoint(entry[key]), f"{word}.{key}")
            if seq and target:
                ligatures[tuple(seq)] = target
                # The mid-sentence guard dispatches into lower_ligatures, so
                # a title-case form only survives there if the word is
                # capitalised wherever it appears — Sunday, September.
                if key == "lower" or entry.get("capitalised"):
                    lower_ligatures[tuple(seq)] = target
                added = True
        if not added:
            print(f"Warning: skipping '{word}': glyphs missing", file=sys.stderr)
            continue
        classes = [letter_class[char] for char in word]
        rules = class_sets.setdefault(classes[0], [])
        # Post-guard: word followed by another letter never ligates.
        rules.append(class_rule([], classes[1:], [LETTER_CLASS], []))
        if word.endswith("n"):
            # Every English 't contraction is an n't — don't, won't, haven't,
            # shan't — and the letters before the apostrophe are a word the
            # font would happily gloss, so "don't" came out as 西班牙贵族
            # over "don". Guarding the whole apostrophe rather than the
            # two-glyph sequence 't keeps this to one extra rule for the ~8%
            # of words ending in n; the cost is that their possessive goes
            # unglossed ("the man's hat" leaves "man" plain).
            rules.append(class_rule([], classes[1:], [APOSTROPHE_CLASS], []))
        if sentence_case:
            # A capital in the middle of a sentence is a name, not a word:
            # "In one of Twin Falls" is a place, and glossing it read
            # 双胞胎中一人 倒下. Backtrack is closest-first, so [space, letter]
            # means "preceded by a space that is itself preceded by a letter"
            # — mid-sentence. Such a position dispatches into the lowercase-
            # only ligatures, where a title-case sequence simply finds no
            # match and stays plain English.
            rules.append(
                class_rule(
                    [SPACE_CLASS, LETTER_CLASS],
                    classes[1:],
                    [],
                    [subst_record(0, lig_lookup_index + 1)],
                )
            )
        rules.append(
            class_rule([], classes[1:], [], [subst_record(0, lig_lookup_index)])
        )

    subtable = otTables.ChainContextSubst()
    subtable.Format = 2
    all_letter_glyphs = [g for pair in letters.values() for g in pair]
    subtable.Coverage = make_coverage(res, all_letter_glyphs)
    subtable.InputClassDef = make_class_def(
        (g, letter_class[letter])
        for letter, pair in letters.items()
        for g in pair
    )
    any_letter = make_class_def((g, LETTER_CLASS) for g in all_letter_glyphs)
    backtrack_classes = dict(any_letter.classDefs)
    # A word already ligated by an earlier lookup is no longer a run of
    # letters, and the mid-sentence guard has to see it as one: in "a town
    # called Twin Falls", "called" has become a composite by the time "Twin"
    # is considered, so without this its backtrack reads [space, nothing] and
    # the capital glosses as if it opened the sentence.
    backtrack_classes.update((g, LETTER_CLASS) for g in composites)
    space = res.cmap.get(0x20)
    if space:
        backtrack_classes[space] = SPACE_CLASS
    subtable.BacktrackClassDef = make_class_def(backtrack_classes)
    lookahead_classes = dict(any_letter.classDefs)
    for char in APOSTROPHES:
        glyph = res.cmap.get(ord(char))
        if glyph:
            lookahead_classes[glyph] = APOSTROPHE_CLASS
    subtable.LookAheadClassDef = make_class_def(lookahead_classes)

    n_classes = len(letter_class) + 1
    sets = []
    for class_index in range(n_classes):
        rules = class_sets.get(class_index)
        if rules is None:
            sets.append(None)
            continue
        # Pre-guard first: any letter preceded by a letter is consumed, so
        # only word-start positions reach the per-word rules.
        cs = otTables.ChainSubClassSet()
        cs.ChainSubClassRule = [class_rule([LETTER_CLASS], [], [], [])] + rules
        cs.ChainSubClassRuleCount = len(cs.ChainSubClassRule)
        sets.append(cs)
    subtable.ChainSubClassSet = sets
    subtable.ChainSubClassSetCount = len(sets)

    lig = buildLookup([buildLigatureSubstSubtable(ligatures)])
    lower_lig = (
        buildLookup([buildLigatureSubstSubtable(lower_ligatures)])
        if sentence_case
        else None
    )
    chain = buildLookup([subtable])
    return lig, lower_lig, chain


def context_rule(res, backtrack_covs, input_covs, lookahead_covs, records):
    rule = otTables.ChainContextSubst()
    rule.Format = 3
    # Binary order for backtrack coverages is closest-glyph-first.
    rule.BacktrackCoverage = list(backtrack_covs)
    rule.BacktrackGlyphCount = len(rule.BacktrackCoverage)
    rule.InputCoverage = list(input_covs)
    rule.InputGlyphCount = len(rule.InputCoverage)
    rule.LookAheadCoverage = list(lookahead_covs)
    rule.LookAheadGlyphCount = len(rule.LookAheadCoverage)
    rule.SubstLookupRecord = list(records)
    rule.SubstCount = len(rule.SubstLookupRecord)
    return rule


def build_context_lookups(res, letters, entry, by_word, lig_lookup_index):
    """(sense LigatureSubst lookup, format-3 chain lookup) for one word."""
    word = entry["word"]
    all_letter_glyphs = [g for pair in letters.values() for g in pair]
    letter_cov = make_coverage(res, all_letter_glyphs)

    def word_input_covs():
        covs = []
        for index, char in enumerate(word):
            names = list(letters.get(char, []))
            if index > 0:
                # Only the first letter varies by case in title form.
                names = [res.for_char(char, word)]
            if not names or None in names:
                return None
            covs.append(make_coverage(res, names))
        return covs

    input_covs = word_input_covs()
    if input_covs is None:
        return None

    ligatures = {}
    rules = [
        # Post- and pre-guards, mirroring the default lookups.
        context_rule(res, [], input_covs, [letter_cov], []),
        context_rule(res, [letter_cov], input_covs, [], []),
    ]
    space = res.get(0x20, "space")
    for alt in entry.get("alternates") or []:
        targets = {}
        for key, text in (("lower", word), ("title", word[0].upper() + word[1:])):
            seq = res.sequence(text, word)
            target = res.get(
                parse_codepoint(alt[key]), f"{word}.{alt['before']}.{key}"
            )
            if seq and target:
                targets[tuple(seq)] = target
        if not targets or space is None:
            continue
        ligatures.update(targets)

        before = alt["before"]
        backtracks = []
        raw = res.sequence(before, before)
        if raw is not None:
            # Closest-first: space, then the context word's letters reversed;
            # its first letter (farthest) accepts both cases.
            covs = [make_coverage(res, [space])]
            for char in reversed(before[1:]):
                covs.append(make_coverage(res, [res.for_char(char, before)]))
            covs.append(make_coverage(res, letters.get(before[0], raw[:1])))
            backtracks.append(covs)
        ctx_entry = by_word.get(before)
        if ctx_entry is not None:
            lig_forms = [
                res.get(parse_codepoint(ctx_entry[key]), f"{before}.{key}")
                for key in ("lower", "title")
            ]
            lig_forms = [g for g in lig_forms if g]
            if lig_forms:
                backtracks.append(
                    [make_coverage(res, [space]), make_coverage(res, lig_forms)]
                )
        for covs in backtracks:
            rules.append(
                context_rule(
                    res, covs, input_covs, [], [subst_record(0, lig_lookup_index)]
                )
            )

    if not ligatures:
        return None
    lig = buildLookup([buildLigatureSubstSubtable(ligatures)])
    chain = buildLookup(rules)
    return lig, chain


def build_gsub(font: TTFont, gloss_map: list, sentence_case=True):
    res = GlyphResolver(font)
    letters = letter_glyphs(res)
    by_word = {entry["word"]: entry for entry in gloss_map}

    lookups = []
    calt_lookup_indices = []

    # 1. Context-sense lookups run before every default lookup, while the
    #    neighbouring words are still raw letter glyphs.
    n_context = 0
    for entry in gloss_map:
        if not entry.get("alternates"):
            continue
        built = build_context_lookups(res, letters, entry, by_word, len(lookups))
        if built is None:
            continue
        lig, chain = built
        lookups.append(lig)  # index len(lookups)-1 == lig_lookup_index passed
        lookups.append(chain)
        calt_lookup_indices.append(len(lookups) - 1)
        n_context += 1

    # 2. Default ligatures in fixed-size chunks, longest word first.
    composites = set()
    for entry in gloss_map:
        for alt in [entry] + list(entry.get("alternates") or []):
            for key in ("lower", "title"):
                name = res.cmap.get(parse_codepoint(alt[key]))
                if name:
                    composites.add(name)
    sorted_entries = sorted(gloss_map, key=lambda e: (-len(e["word"]), e["word"]))
    for start in range(0, len(sorted_entries), MAX_WORDS_PER_LOOKUP):
        chunk = sorted_entries[start : start + MAX_WORDS_PER_LOOKUP]
        lig, lower_lig, chain = build_chunk_lookups(
            res, letters, chunk, len(lookups), sentence_case, composites
        )
        # The chain's rules address the lig lookups by index, so both go in
        # first and in this order: lig, then the lowercase-only one.
        lookups.append(lig)
        if lower_lig is not None:
            lookups.append(lower_lig)
        lookups.append(chain)
        calt_lookup_indices.append(len(lookups) - 1)

    if res.missing:
        print(
            "Warning: unmapped codepoints: " + ", ".join(sorted(set(res.missing))),
            file=sys.stderr,
        )
    if not calt_lookup_indices:
        return None, 0, 0

    gsub = otTables.GSUB()
    gsub.Version = 0x00010000

    gsub.LookupList = otTables.LookupList()
    gsub.LookupList.Lookup = lookups
    gsub.LookupList.LookupCount = len(lookups)

    feature = otTables.Feature()
    feature.FeatureParams = None
    feature.LookupListIndex = calt_lookup_indices
    feature.LookupCount = len(calt_lookup_indices)
    feature_record = otTables.FeatureRecord()
    feature_record.FeatureTag = "calt"
    feature_record.Feature = feature
    gsub.FeatureList = otTables.FeatureList()
    gsub.FeatureList.FeatureRecord = [feature_record]
    gsub.FeatureList.FeatureCount = 1

    gsub.ScriptList = otTables.ScriptList()
    gsub.ScriptList.ScriptRecord = []
    for tag in ("DFLT", "latn"):
        lang_sys = otTables.DefaultLangSys()
        lang_sys.LookupOrder = None
        lang_sys.ReqFeatureIndex = 0xFFFF
        lang_sys.FeatureIndex = [0]
        lang_sys.FeatureCount = 1
        script = otTables.Script()
        script.DefaultLangSys = lang_sys
        script.LangSysRecord = []
        script.LangSysCount = 0
        record = otTables.ScriptRecord()
        record.ScriptTag = tag
        record.Script = script
        gsub.ScriptList.ScriptRecord.append(record)
    gsub.ScriptList.ScriptCount = len(gsub.ScriptList.ScriptRecord)

    table = newTable("GSUB")
    table.table = gsub
    return table, n_context, len(lookups)


def main() -> None:
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    sentence_case = "--no-sentence-case" not in sys.argv
    if len(args) < 2:
        print(
            f"Usage: {sys.argv[0]} [--no-sentence-case] <font.ttf> "
            "<gloss-map.json> [output.ttf]",
            file=sys.stderr,
        )
        sys.exit(1)

    font_path = args[0]
    map_path = args[1]
    output_path = args[2] if len(args) > 2 else font_path

    with open(map_path, encoding="utf-8") as f:
        gloss_map = json.load(f)

    font = TTFont(font_path)
    if not font.getBestCmap():
        print("Error: no cmap found in font", file=sys.stderr)
        sys.exit(1)

    gsub, n_context, n_lookups = build_gsub(font, gloss_map, sentence_case)
    if gsub is None:
        print("No GSUB rules generated — nothing to inject.", file=sys.stderr)
        sys.exit(0)

    font["GSUB"] = gsub
    font.save(output_path)
    print(
        f"wrote: {output_path} (GSUB calt: {len(gloss_map)} words, "
        f"{n_context} context-sense words, {n_lookups} lookups)"
    )

    try:
        woff2_path = os.path.splitext(output_path)[0] + ".woff2"
        font.flavor = "woff2"
        font.save(woff2_path)
        print(f"wrote: {woff2_path}")
        # Browsers cap a WOFF2 at 30 MB *decompressed* (the woff2 decoder's
        # hard limit), so a big vocabulary yields a file that compresses fine
        # and then fails to load with "Failed to convert WOFF 2.0 font to
        # SFNT". The TTF is unaffected.
        ttf_size = os.path.getsize(output_path)
        if ttf_size > WOFF2_DECOMPRESSED_LIMIT:
            mib = 1024 * 1024
            print(
                f"Warning: {ttf_size / mib:.0f} MB uncompressed exceeds the "
                f"{WOFF2_DECOMPRESSED_LIMIT / mib:.0f} MB WOFF2 decompression "
                "limit browsers enforce — this WOFF2 will not load in a "
                "browser. Rebuild with a smaller --limit for web use.",
                file=sys.stderr,
            )
    except Exception as exc:  # brotli may be unavailable
        print(f"Note: skipped WOFF2 ({exc})", file=sys.stderr)


if __name__ == "__main__":
    main()
